// Upload and preview (F-01; REQ-001 to REQ-006). Evaluators upload; the log below is for every
// role that may read data. Flow: choose the data type, pick a CSV file, Preview, then Save or Discard.
import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, ListChecks, Save, X } from "lucide-react";
import { api, ApiError } from "../api";
import { LOAD_ORDER, MAX_FILE_CHARS, TEMPLATES, templateHeader, type DataType } from "../../api/_lib/uploads/templates";
import { Message, PageHeader, num, when } from "@/components/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/data-table";
import { Pill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface Report {
  batchId: number;
  status: "preview" | "saved" | "failed" | "discarded";
  dataType: DataType;
  fileName: string;
  delimiter: string;
  numberFormat: "id" | "en";
  missingColumns: string[];
  ignoredColumns: string[];
  rowsTotal: number;
  rowsOk: number;
  rowsError: number;
  tables: Record<string, { new: number; changed: number; unchanged: number }>;
  errors: RowError[];
  errorsTotal: number;
  /** Optional values that could not be read: saved empty, the row is still saved (Release 1.1). */
  warnings?: RowError[];
  warningsTotal?: number;
  /** Slice 19: every problem grouped by column and message (D2, D4); totals of the clean rows (D6); old vs new values (D3). */
  errorGroups?: ProblemGroup[];
  warningGroups?: ProblemGroup[];
  totals?: FileTotals;
  changes?: { key: string; fields: { field: string; old: string | null; new: string | null }[] }[];
  sample: Record<string, string | number | null>[];
}
interface ProblemGroup { column: string | null; message: string; count: number; rows: number[] }
interface FileTotals {
  rows: number; documents: { column: string; distinct: number } | null;
  sums: { column: string; total: number; byCurrency?: Record<string, number> }[];
  dates: { column: string; from: string | null; to: string | null }[];
}
interface RowError { rowNo: number; column: string | null; message: string }
interface LogRow {
  id: string;
  data_type: DataType | "ncf";
  file_name: string | null;
  channel: string;
  status: string;
  rows_total: number;
  rows_ok: number;
  rows_error: number;
  started_at: string;
  created_by: string;
}
type NumberFormat = "auto" | "id" | "en";

const TABLE_LABELS: Record<string, string> = {
  vendor_group: "Vendor groups", supplier: "Suppliers", item: "Items", purchase_order: "POs", po_line: "PO lines",
  mrreg_line: "MRReg lines", grpo: "GRPOs", grpo_line: "GRPO lines", lead_time: "Lead times", holiday: "Holidays",
  p1_line: "Spreadsheet P1 lines (ATD)",
  source_record: "Original records (all fields, kept as sent)",
};

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case "saved": return <Pill tone="good">Saved</Pill>;
    case "failed": return <Pill tone="bad">Rejected</Pill>;
    case "preview": return <Pill tone="warn">Preview (not saved)</Pill>;
    case "discarded": return <Pill tone="neutral">Discarded</Pill>;
    default: return <Pill tone="neutral">{status}</Pill>;
  }
}

/** Excel saves "CSV UTF-8" as UTF-8 and plain "CSV" in the Windows code page; read both. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function downloadTemplate(type: DataType, delimiter: ";" | ",") {
  const blob = new Blob([templateHeader(type, delimiter)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `template_${type}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function UploadScreen({ canUpload, embedded = false }: { canUpload: boolean; embedded?: boolean }) {
  const [dataType, setDataType] = useState<DataType>("supplier");
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [numberFormat, setNumberFormat] = useState<NumberFormat>("auto");
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [log, setLog] = useState<LogRow[]>([]);
  const [openLog, setOpenLog] = useState<string | null>(null);
  const [logErrors, setLogErrors] = useState<RowError[]>([]);
  const template = TEMPLATES[dataType];

  const loadLog = () => api<{ uploads: LogRow[] }>("/api/uploads").then((r) => setLog(r.uploads)).catch((e: Error) => setError(e.message));
  useEffect(() => { void loadLog(); }, []);

  const reset = () => { setReport(null); setNotice(""); setError(""); };

  const pickFile = async (f: File | undefined) => {
    reset();
    setFile(null);
    if (!f) return;
    const content = await readText(f);
    if (content.length > MAX_FILE_CHARS) {
      setError("The file is larger than 4 MB. Split it (for example by month) and upload the parts one after another.");
      return;
    }
    setFile({ name: f.name, content });
  };

  const send = async (action: "preview" | "save") => {
    if (!file) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = { action, dataType, fileName: file.name, content: file.content, numberFormat, batchId: report?.batchId };
      const r = await api<Report>("/api/uploads", { method: "POST", body });
      setReport(r);
      if (action === "save") setNotice(`Saved ${num(r.rowsOk)} rows as upload #${r.batchId}.`);
    } catch (e) {
      // A rejected file (422) still comes with its full report: show it.
      if (e instanceof ApiError && e.status === 422 && e.body) setReport(e.body as Report);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
      void loadLog();
    }
  };

  const discard = async () => {
    if (!report) return;
    try {
      await api("/api/uploads", { method: "POST", body: { action: "discard", batchId: report.batchId } });
      setReport(null);
      setNotice("Preview discarded. Nothing was saved.");
    } catch (e) {
      setError((e as Error).message);
    }
    void loadLog();
  };

  const showLogErrors = async (id: string) => {
    if (openLog === id) { setOpenLog(null); return; }
    try {
      const r = await api<{ errors: RowError[] }>(`/api/uploads?id=${id}`);
      setLogErrors(r.errors);
      setOpenLog(id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      {!embedded && <PageHeader title="Upload and preview" description="Load SAP data from CSV files. Every file is checked and previewed before anything is saved." />}
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>

      {canUpload && (
        <Card>
          <CardHeader>
            <CardTitle>New upload</CardTitle>
            <CardDescription>Load files in the order of the list: later files look up codes from earlier ones.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="grid gap-2">
                <Label>1. What the file holds</Label>
                <Select value={dataType} onValueChange={(v) => { setDataType(v as DataType); reset(); }}>
                  <SelectTrigger className="w-full" aria-label="Data type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LOAD_ORDER.map((t, i) => <SelectItem key={t} value={t}>{i + 1}. {TEMPLATES[t].label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{template.help}</p>
              </div>
              <div className="grid gap-2">
                <Label>Template</Label>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => downloadTemplate(dataType, ";")}><Download /> Template (Excel Indonesia, ;)</Button>
                  <Button variant="outline" onClick={() => downloadTemplate(dataType, ",")}><Download /> Template (comma)</Button>
                </div>
                <p className="text-xs text-muted-foreground">Column names only. Fill it in Excel, then "Save As &gt; CSV".</p>
              </div>
            </div>

            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="group -ml-2">
                  <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" /> Columns of this file
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <div className="rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>Column</TableHead><TableHead>Needed</TableHead><TableHead>What goes in it</TableHead><TableHead>Example</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {template.columns.map((c) => (
                        <TableRow key={c.name}>
                          <TableCell className="font-mono text-xs">{c.name}</TableCell>
                          <TableCell>{c.required ? <Badge>Required</Badge> : <Badge variant="secondary">Optional</Badge>}</TableCell>
                          <TableCell className="whitespace-normal">{c.help}</TableCell>
                          <TableCell className="text-muted-foreground">{c.example}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Dates: dd/mm/yyyy or yyyy-mm-dd. An empty optional cell keeps the value already saved.</p>
              </CollapsibleContent>
            </Collapsible>

            <div className="grid gap-4 md:grid-cols-[1fr_auto_auto] md:items-end">
              <div className="grid gap-2">
                <Label htmlFor="upload-file">2. CSV file</Label>
                <Input id="upload-file" type="file" accept=".csv,.txt,text/csv" aria-label="CSV file" onChange={(e) => void pickFile(e.target.files?.[0])} />
              </div>
              <div className="grid gap-2">
                <Label>Numbers</Label>
                <Select value={numberFormat} onValueChange={(v) => { setNumberFormat(v as NumberFormat); setReport(null); }}>
                  <SelectTrigger className="w-full md:w-60" aria-label="Number format"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Decide from the file</SelectItem>
                    <SelectItem value="id">Indonesian 1.234,56</SelectItem>
                    <SelectItem value="en">English 1,234.56</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={() => void send("preview")} disabled={!file || busy}>
                <ListChecks /> {busy ? "Working…" : "Preview"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {report && <PreviewReport report={report} busy={busy} onSave={() => void send("save")} onDiscard={() => void discard()} />}

      <Card>
        <CardHeader>
          <CardTitle>Upload log</CardTitle>
          <CardDescription>Every upload, saved or not, newest first.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable dense rows={log} rowKey={(b) => b.id} label="Upload log" empty="No uploads yet."
            search={(b) => `${b.id} ${b.created_by} ${b.file_name ?? b.channel} ${b.data_type} ${b.status}`} searchPlaceholder="Search file, person or data"
            expand={(b) => (openLog === b.id ? <ErrorTable errors={logErrors} /> : null)}
            columns={[
              { id: "id", header: "#", secondary: true, sort: (b) => Number(b.id), cell: (b) => <span className="nums text-muted-foreground">{b.id}</span> },
              // When and who share a column so the log fits the page width.
              { id: "when", header: "When · who", sort: (b) => b.started_at, filter: (b) => b.created_by, filterLabel: "Who", cell: (b) => (
                <span className="leading-tight"><span className="nums block">{when(b.started_at)}</span><span className="block max-w-44 truncate text-xs text-muted-foreground" title={b.created_by}>{b.created_by}</span></span>
              ) },
              { id: "data", header: "Data", sort: (b) => b.data_type, filter: (b) => (b.data_type === "ncf" ? "NCF" : TEMPLATES[b.data_type].label), cell: (b) => (b.data_type === "ncf" ? "NCF" : TEMPLATES[b.data_type].label) },
              { id: "file", header: "File", secondary: true, cell: (b) => <span className="block max-w-44 truncate" title={b.file_name ?? b.channel}>{b.file_name ?? b.channel}</span> },
              { id: "status", header: "Status", sort: (b) => b.status, cell: (b) => <StatusBadge status={b.status} /> },
              { id: "rows", header: "Clean rows", align: "right", sort: (b) => b.rows_ok, cell: (b) => <span className="nums">{num(b.rows_ok)} of {num(b.rows_total)}</span> },
              { id: "errors", header: "Errors", nowrap: true, filter: (b) => (b.rows_error > 0 || b.status === "failed" ? "Has errors" : "None"), cell: (b) => (b.rows_error > 0 || b.status === "failed" ? (
                <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => void showLogErrors(b.id)}>
                  {openLog === b.id ? <ChevronDown /> : <ChevronRight />}
                  {openLog === b.id ? "Hide" : `Show (${num(b.rows_error)} ${b.rows_error === 1 ? "row" : "rows"})`}
                </Button>
              ) : <span className="text-muted-foreground">None</span>) },
            ]} />
        </CardContent>
      </Card>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-tone-good" : tone === "bad" && value > 0 ? "text-tone-bad" : "";
  return (
    <div className="rounded-lg border bg-background p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-semibold tabular-nums ${color}`}>{num(value)}</div>
    </div>
  );
}

/** The checked file or feed: counts, what saving would change, row errors, first clean rows. Also used by data sources. */
export function PreviewReport({ report: r, busy, onSave, onDiscard, fromSource = false, hideActions = false }: { report: Report; busy: boolean; onSave: () => void; onDiscard: () => void; fromSource?: boolean; hideActions?: boolean }) {
  // Sample: required columns and the optional ones the rows fill, so a wide template stays readable.
  const columns = TEMPLATES[r.dataType].columns.filter((c) => c.required || r.sample.some((row) => row[c.name] !== null && row[c.name] !== undefined && row[c.name] !== "")).map((c) => c.name);
  const title = r.status === "saved" ? "Saved" : r.status === "failed" ? (fromSource ? "Rejected" : "File rejected") : "Preview";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileSpreadsheet className="size-4 text-muted-foreground" />
          <span>{title}: {r.fileName}</span>
          <StatusBadge status={r.status} />
        </CardTitle>
        <CardDescription>
          {!fromSource && <>Columns split by <code className="rounded bg-muted px-1">{r.delimiter === "\t" ? "tab" : r.delimiter}</code>; </>}
          Numbers read as {r.numberFormat === "id" ? "Indonesian (1.234,56)" : "English (1,234.56)"}.
          {r.ignoredColumns.length > 0 && <> Columns no template column uses (kept only in the original record; personal-data columns such as phone or email are not kept at all): {r.ignoredColumns.join(", ")}.</>}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {r.missingColumns.length > 0 && (
          <Alert variant="destructive">
            <X />
            <AlertTitle>Missing column{r.missingColumns.length > 1 ? "s" : ""}: {r.missingColumns.join(", ")}</AlertTitle>
            <AlertDescription>{fromSource ? `Map ${r.missingColumns.length > 1 ? "them" : "it"} to a field or a fixed value, then preview again.` : `Nothing can be saved until the header has ${r.missingColumns.length > 1 ? "them" : "it"}.`}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Rows read" value={r.rowsTotal} />
          <Stat label="Clean rows" value={r.rowsOk} tone="good" />
          <Stat label="Rows with errors (not saved)" value={r.rowsError} tone="bad" />
        </div>

        {r.totals && r.totals.rows > 0 && <Totals totals={r.totals} />}

        {Object.keys(r.tables).length > 0 && (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{r.status === "saved" ? "Saved into" : "Saving would change"}</TableHead>
                  <TableHead className="text-right">New</TableHead><TableHead className="text-right">Changed</TableHead><TableHead className="text-right">Unchanged</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Object.entries(r.tables).map(([t, c]) => (
                  <TableRow key={t}>
                    <TableCell>{TABLE_LABELS[t] ?? t}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(c.new)}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(c.changed)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{num(c.unchanged)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {(r.changes?.length ?? 0) > 0 && <Changes changes={r.changes!} saved={r.status === "saved"} />}

        {r.status === "preview" && !hideActions && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={onSave} disabled={busy || r.rowsOk === 0}>
              <Save /> Save {num(r.rowsOk)} clean rows{r.rowsError > 0 ? ` (skip ${num(r.rowsError)} with errors)` : ""}
            </Button>
            <Button variant="outline" onClick={onDiscard} disabled={busy}>Discard</Button>
          </div>
        )}

        {r.errors.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">
              Row errors{r.errorsTotal > r.errors.length ? ` (first ${num(r.errors.length)} of ${num(r.errorsTotal)}; all are in the upload log)` : ""}
            </h3>
            <p className="text-xs text-muted-foreground">{fromSource
              ? "Row numbers count the mapped rows, with the header as row 1, after repeated rows were merged. Fix the data in the other system (or the mapping) and fetch again; rows already saved stay unchanged."
              : "Row numbers are the spreadsheet's: the header is row 1. Fix these rows in the file and upload it again; rows already saved stay unchanged."}</p>
            {r.errorGroups && r.errorGroups.length > 0 && <ProblemGroups groups={r.errorGroups} label="Row errors by kind" />}
            <Collapsible defaultOpen={!r.errorGroups || r.errorGroups.length <= 1 && r.errors.length <= 10}>
              <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="h-7 px-2 text-xs"><ChevronRight /> Every row error, one by one (searchable)</Button></CollapsibleTrigger>
              <CollapsibleContent><div className="mt-2 rounded-lg border"><ErrorTable errors={r.errors} /></div></CollapsibleContent>
            </Collapsible>
          </div>
        )}

        {(r.warnings?.length ?? 0) > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">
              Warnings: values left empty{(r.warningsTotal ?? 0) > r.warnings!.length ? ` (first ${num(r.warnings!.length)} of ${num(r.warningsTotal!)}; all are in the upload log)` : ` (${num(r.warnings!.length)})`}
            </h3>
            <p className="text-xs text-muted-foreground">These rows are saved. Only the value named could not be read (for example a date with year 0202), so it is left empty. The original value stays in the original record.</p>
            {r.warningGroups && r.warningGroups.length > 0 && <ProblemGroups groups={r.warningGroups} label="Warnings by kind" />}
            <Collapsible>
              <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="h-7 px-2 text-xs"><ChevronRight /> Every warning, one by one (searchable)</Button></CollapsibleTrigger>
              <CollapsibleContent><div className="mt-2 rounded-lg border"><ErrorTable errors={r.warnings!} label="Warnings" /></div></CollapsibleContent>
            </Collapsible>
          </div>
        )}

        {r.sample.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">First clean rows, as the app read them</h3>
            <p className="text-xs text-muted-foreground">Check that numbers and dates look right before saving.</p>
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow><TableHead className="px-1.5">Row</TableHead>{columns.map((c) => <TableHead key={c} className="px-1.5 font-mono text-[11px] [overflow-wrap:anywhere]">{c}</TableHead>)}</TableRow>
                </TableHeader>
                <TableBody>
                  {r.sample.map((row) => (
                    <TableRow key={String(row.rowNo)}>
                      <TableCell className="px-1.5 text-xs text-muted-foreground">{row.rowNo}</TableCell>
                      {columns.map((c) => <TableCell key={c} className="px-1.5 text-xs tabular-nums">{row[c] ?? ""}</TableCell>)}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Problems grouped by column and message, biggest first, with a few row numbers each (D2, D4). */
function ProblemGroups({ groups, label }: { groups: ProblemGroup[]; label: string }) {
  return (
    <div className="rounded-lg border">
      <Table aria-label={label}>
        <TableHeader><TableRow><TableHead className="w-20 text-right">Rows</TableHead><TableHead className="w-40">Column</TableHead><TableHead>Problem</TableHead><TableHead className="w-48">For example rows</TableHead></TableRow></TableHeader>
        <TableBody>
          {groups.slice(0, 30).map((g) => (
            <TableRow key={`${g.column}-${g.message}`}>
              <TableCell className="text-right tabular-nums font-medium">{num(g.count)}</TableCell>
              <TableCell className="font-mono text-xs">{g.column ?? "–"}</TableCell>
              <TableCell className="whitespace-normal text-sm">{g.message}</TableCell>
              <TableCell className="text-xs tabular-nums text-muted-foreground">{g.rows.join(", ")}{g.count > g.rows.length ? " …" : ""}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {groups.length > 30 && <p className="px-3 py-2 text-xs text-muted-foreground">{num(groups.length - 30)} more kinds: see every row below or in the upload log.</p>}
    </div>
  );
}

const amount = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 2 });

/** Totals of the clean rows, to hold against SAP before saving (D6). */
function Totals({ totals: t }: { totals: FileTotals }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Totals to compare with SAP</h3>
      <p className="text-xs text-muted-foreground">Clean rows only (rows with errors are left out). If a figure differs from SAP for the same dates, check the file or the feed before saving.</p>
      <div className="grid gap-x-6 gap-y-1 rounded-lg border px-3 py-2 text-sm sm:grid-cols-2">
        <span className="text-muted-foreground">Rows</span><span className="nums">{num(t.rows)}</span>
        {t.documents && <><span className="text-muted-foreground">Different <code className="text-xs">{t.documents.column}</code></span><span className="nums">{num(t.documents.distinct)}</span></>}
        {t.sums.map((x) => (
          <span key={x.column} className="contents">
            <span className="text-muted-foreground">Total <code className="text-xs">{x.column}</code></span>
            <span className="nums">{x.byCurrency ? Object.entries(x.byCurrency).map(([c, v]) => `${c} ${amount(v)}`).join(" · ") : amount(x.total)}</span>
          </span>
        ))}
        {t.dates.map((x) => (
          <span key={x.column} className="contents">
            <span className="text-muted-foreground"><code className="text-xs">{x.column}</code> from – to</span>
            <span className="nums">{x.from} – {x.to}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Old vs new values of the first changed records (D3), from the original records. */
function Changes({ changes, saved }: { changes: NonNullable<Report["changes"]>; saved: boolean }) {
  const rows = changes.flatMap((c) => c.fields.map((f) => ({ key: c.key, ...f })));
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">{saved ? "What changed" : "What saving would change"}: old and new values{changes.length >= 50 ? " (first 50 changed records)" : ""}</h3>
      <p className="text-xs text-muted-foreground">Field by field, as the file or feed sent them, against the version kept before. The old version stays in the original record.</p>
      <DataTable rows={rows} rowKey={(_, i) => i} label="Old and new values" empty="No change." maxHeight="20rem"
        search={(x) => `${x.key} ${x.field} ${x.old ?? ""} ${x.new ?? ""}`} searchPlaceholder="Search changes"
        columns={[
          { id: "k", header: "Record", className: "w-40", cell: (x) => <span className="font-mono text-xs">{x.key}</span> },
          { id: "f", header: "Field", className: "w-48", cell: (x) => <span className="text-xs">{x.field}</span> },
          { id: "o", header: "Old", wrap: true, cell: (x) => <span className="text-xs text-tone-bad">{x.old ?? "(empty)"}</span> },
          { id: "n", header: "New", wrap: true, cell: (x) => <span className="text-xs text-tone-good">{x.new ?? "(empty)"}</span> },
        ]} />
    </div>
  );
}

function ErrorTable({ errors, label = "Row errors" }: { errors: RowError[]; label?: string }) {
  return (
    <DataTable rows={errors} rowKey={(_, i) => i} label={label} empty={`No ${label.toLowerCase()}.`} maxHeight="24rem"
      search={(e) => `${e.rowNo} ${e.column ?? ""} ${e.message}`} searchPlaceholder="Search errors"
      columns={[
        { id: "row", header: "Row", className: "w-16", sort: (e) => e.rowNo, cell: (e) => <span className="nums">{e.rowNo}</span> },
        { id: "col", header: "Column", className: "w-40", sort: (e) => e.column ?? "", cell: (e) => <span className="font-mono text-xs">{e.column ?? ""}</span> },
        { id: "msg", header: "Problem", wrap: true, cell: (e) => e.message },
      ]} />
  );
}
