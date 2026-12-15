// Upload and preview (F-01; REQ-001 to REQ-006). Evaluators upload; the log below is for every
// role that may read data. Flow: choose the data type, pick a CSV file, Preview, then Save or Discard.
import { Fragment, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import {
  LOAD_ORDER, MAX_FILE_CHARS, TEMPLATES, templateHeader, type DataType,
} from "../../api/_lib/uploads/templates";

interface Report {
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
  sample: Record<string, string | number | null>[];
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

const TABLE_LABELS: Record<string, string> = {
  vendor_group: "Vendor groups", supplier: "Suppliers", item: "Items", purchase_order: "POs", po_line: "PO lines",
  grpo: "GRPOs", grpo_line: "GRPO lines", lead_time: "Lead times", holiday: "Holidays",
};
const STATUS_LABELS: Record<string, string> = { preview: "Preview (not saved)", saved: "Saved", failed: "Rejected", discarded: "Discarded" };

function when(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" });
}
const n = (v: number) => v.toLocaleString("id-ID");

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

export function UploadScreen({ canUpload }: { canUpload: boolean }) {
  const [dataType, setDataType] = useState<DataType>("supplier");
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [numberFormat, setNumberFormat] = useState<"auto" | "id" | "en">("auto");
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
      if (action === "save") setNotice(`Saved ${n(r.rowsOk)} rows as upload #${r.batchId}.`);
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
      <h1>Upload and preview</h1>
      {error && <p className="bad">{error}</p>}
      {notice && <p className="good">{notice}</p>}

      {canUpload && (
        <section>
          <h2>1. Choose what the file holds</h2>
          <div className="row">
            <select value={dataType} onChange={(e) => { setDataType(e.target.value as DataType); reset(); }} aria-label="Data type">
              {LOAD_ORDER.map((t, i) => <option key={t} value={t}>{i + 1}. {TEMPLATES[t].label}</option>)}
            </select>
            <button onClick={() => downloadTemplate(dataType, ";")}>Template (Excel Indonesia, ;)</button>
            <button onClick={() => downloadTemplate(dataType, ",")}>Template (comma)</button>
          </div>
          <p className="muted">{template.help} Load files in the order of the list: later files look up codes from earlier ones.</p>
          <details>
            <summary>Columns of this file</summary>
            <table>
              <thead><tr><th>Column</th><th>Needed</th><th>What goes in it</th><th>Example</th></tr></thead>
              <tbody>
                {template.columns.map((c) => (
                  <tr key={c.name}><td><code>{c.name}</code></td><td>{c.required ? "Yes" : "Optional"}</td><td>{c.help}</td><td>{c.example}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="muted">Save the sheet from Excel as CSV. Dates: dd/mm/yyyy or yyyy-mm-dd. An empty optional cell keeps the value already saved.</p>
          </details>

          <h2 style={{ marginTop: 16 }}>2. Pick the file and preview it</h2>
          <div className="row">
            <input type="file" accept=".csv,.txt,text/csv" aria-label="CSV file" onChange={(e) => void pickFile(e.target.files?.[0])} />
            <select value={numberFormat} onChange={(e) => { setNumberFormat(e.target.value as "auto" | "id" | "en"); setReport(null); }} aria-label="Number format">
              <option value="auto">Numbers: decide from the file</option>
              <option value="id">Numbers: Indonesian 1.234,56</option>
              <option value="en">Numbers: English 1,234.56</option>
            </select>
            <button onClick={() => void send("preview")} disabled={!file || busy}>{busy ? "Working..." : "Preview"}</button>
          </div>
        </section>
      )}

      {report && <PreviewReport report={report} busy={busy} onSave={() => void send("save")} onDiscard={() => void discard()} />}

      <section>
        <h2>Upload log</h2>
        <p className="muted">Every upload, saved or not, newest first.</p>
        <table>
          <thead><tr><th>#</th><th>When</th><th>Who</th><th>Data</th><th>File</th><th>Status</th><th>Rows</th><th>Errors</th></tr></thead>
          <tbody>
            {log.map((b) => (
              <Fragment key={b.id}>
                <tr>
                  <td>{b.id}</td>
                  <td>{when(b.started_at)}</td>
                  <td>{b.created_by}</td>
                  <td>{b.data_type === "ncf" ? "NCF" : TEMPLATES[b.data_type].label}</td>
                  <td>{b.file_name ?? b.channel}</td>
                  <td>{STATUS_LABELS[b.status] ?? b.status}</td>
                  <td>{n(b.rows_ok)} of {n(b.rows_total)} clean</td>
                  <td>{b.rows_error > 0 || b.status === "failed"
                    ? <button className="link" onClick={() => void showLogErrors(b.id)}>{openLog === b.id ? "Hide" : `Show (${n(b.rows_error)} ${b.rows_error === 1 ? "row" : "rows"})`}</button>
                    : "None"}</td>
                </tr>
                {openLog === b.id && (
                  <tr className="detail"><td colSpan={8}><ErrorTable errors={logErrors} /></td></tr>
                )}
              </Fragment>
            ))}
            {log.length === 0 && <tr><td colSpan={8} className="muted">No uploads yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

function PreviewReport({ report: r, busy, onSave, onDiscard }: { report: Report; busy: boolean; onSave: () => void; onDiscard: () => void }) {
  const columns = TEMPLATES[r.dataType].columns.map((c) => c.name);
  return (
    <section>
      <h2>
        {r.status === "saved" ? "Saved" : r.status === "failed" ? "File rejected" : "Preview"}: {r.fileName}
      </h2>
      {r.missingColumns.length > 0 && (
        <p className="bad">Missing column{r.missingColumns.length > 1 ? "s" : ""}: {r.missingColumns.join(", ")}. Nothing can be saved until the header has {r.missingColumns.length > 1 ? "them" : "it"}.</p>
      )}
      <p>
        {n(r.rowsTotal)} rows read: <span className="good">{n(r.rowsOk)} clean</span>
        {r.rowsError > 0 && <>, <span className="bad">{n(r.rowsError)} with errors (not saved)</span></>}.
        {" "}Columns split by <code>{r.delimiter === "\t" ? "tab" : r.delimiter}</code>; numbers read as {r.numberFormat === "id" ? "Indonesian (1.234,56)" : "English (1,234.56)"}.
      </p>
      {r.ignoredColumns.length > 0 && <p className="muted">Columns not used: {r.ignoredColumns.join(", ")}.</p>}

      {Object.keys(r.tables).length > 0 && (
        <table className="narrow">
          <thead><tr><th>{r.status === "saved" ? "Saved into" : "Saving would change"}</th><th>New</th><th>Changed</th><th>Unchanged</th></tr></thead>
          <tbody>
            {Object.entries(r.tables).map(([t, c]) => (
              <tr key={t}><td>{TABLE_LABELS[t] ?? t}</td><td>{n(c.new)}</td><td>{n(c.changed)}</td><td>{n(c.unchanged)}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      {r.status === "preview" && (
        <div className="row" style={{ marginTop: 12 }}>
          <button onClick={onSave} disabled={busy || r.rowsOk === 0}>
            Save {n(r.rowsOk)} clean rows{r.rowsError > 0 ? ` (skip ${n(r.rowsError)} with errors)` : ""}
          </button>
          <button onClick={onDiscard} disabled={busy}>Discard</button>
        </div>
      )}

      {r.errors.length > 0 && (
        <>
          <h3>Row errors{r.errorsTotal > r.errors.length ? ` (first ${n(r.errors.length)} of ${n(r.errorsTotal)}; all are in the upload log)` : ""}</h3>
          <p className="muted">Row numbers are the spreadsheet's: the header is row 1. Fix these rows in the file and upload it again; rows already saved stay unchanged.</p>
          <ErrorTable errors={r.errors} />
        </>
      )}

      {r.sample.length > 0 && (
        <>
          <h3>First clean rows, as the app read them</h3>
          <p className="muted">Check that numbers and dates look right before saving.</p>
          <div className="scroll">
            <table>
              <thead><tr><th>Row</th>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {r.sample.map((row) => (
                  <tr key={String(row.rowNo)}><td>{row.rowNo}</td>{columns.map((c) => <td key={c}>{row[c] ?? ""}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function ErrorTable({ errors }: { errors: RowError[] }) {
  return (
    <table>
      <thead><tr><th>Row</th><th>Column</th><th>Problem</th></tr></thead>
      <tbody>
        {errors.map((e, i) => <tr key={i}><td>{e.rowNo}</td><td>{e.column ?? ""}</td><td>{e.message}</td></tr>)}
      </tbody>
    </table>
  );
}
