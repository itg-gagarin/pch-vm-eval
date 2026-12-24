// Data sources (user request 16 Dec 2026: "I got the API key from the other platform and put it
// into this platform to receive the data … look how Postman works"). The Admin pastes another
// system's address and key; the app fetches from it, shows what came back, and the Admin maps its
// fields to the app's templates. Then the usual preview and save, with every check of a file upload.
// The key is stored encrypted on the server and never comes back to the browser (DECISIONS, 16 Dec 2026).
import { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, CircleCheck, CloudDownload, KeyRound, MoonStar, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "../api";
import { LOAD_ORDER, TEMPLATES, type DataType } from "../../api/_lib/uploads/templates";
import { PreviewReport, type Report } from "../screens/UploadScreen";
import { ApiKeysPanel } from "@/components/api-keys-panel";
import { Message, num, when } from "@/components/page";
import { DataTable } from "@/components/data-table";
import { PillTab, PillTabsList } from "@/components/pill-tabs";
import { Pill } from "@/components/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";

type ColumnSource = { field: string } | { fixed: string };
type Mapping = Record<string, ColumnSource>;
interface Source {
  id: number; name: string; url: string; headerName: string | null; hasKey: boolean; keyHint: string | null;
  numberFormat: "en" | "id"; mapping: Partial<Record<DataType, Mapping>>; lastFetchedAt: string | null; lastResult: string | null;
  autoFetch: boolean; lastAutoAt: string | null; updatedBy: string; updatedAt: string;
}
interface Fetched { sourceId: number; fields: string[]; recordsTotal: number; seconds: number; sample: Record<string, string>[]; guesses: Record<DataType, Mapping> }
type SourceReport = Report & { mapping?: { recordsIn: number; repeatsMerged: number; emptySkipped: number; missingFields: string[]; unmappedFields?: string[]; personalFields?: string[] } };

const NONE = "none", FIXED = "fixed";

export function DataSourcesPanel() {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [editing, setEditing] = useState<Source | "new" | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = () => api<{ sources: Source[] }>("/api/keys").then((r) => setSources(r.sources)).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, []);

  async function remove(s: Source) {
    if (!confirm(`Delete the data source "${s.name}"? Its stored key is wiped. Data already loaded from it stays.`)) return;
    setError(""); setNotice("");
    try {
      await api("/api/keys", { method: "POST", body: { action: "sourceDelete", id: s.id } });
      if (openId === s.id) setOpenId(null);
      setNotice(`Data source "${s.name}" deleted; its key is wiped.`);
      await load();
    } catch (e) { setError((e as Error).message); }
  }

  const open = sources?.find((s) => s.id === openId) ?? null;
  const sapSources = (sources ?? []).filter((s) => s.url.startsWith("sap:"));
  const [sapBusy, setSapBusy] = useState(false);
  // Every SAP table in one go, in load order (suppliers, items, PO lines, MRReg, GRPO).
  async function loadSap() {
    setError(""); setNotice(""); setSapBusy(true);
    try {
      const r = await api<{ loaded: { dataType: DataType; rowsOk: number; rowsError: number }[]; problems: { error: string }[]; leftForTomorrow: unknown[] }>("/api/uploads", { method: "POST", body: { action: "sapLoadAll" } });
      const text = r.loaded.map((l) => `${TEMPLATES[l.dataType].label} ${l.rowsOk.toLocaleString("en")}${l.rowsError ? ` (${l.rowsError.toLocaleString("en")} with errors, see the upload log)` : ""}`).join(", ");
      if (r.problems.length) setError(r.problems.map((p) => p.error).join(" "));
      setNotice(`SAP tables loaded: ${text || "nothing"}.${r.leftForTomorrow.length ? " Some tables were not reached in time: press again." : ""}`);
      await load();
    } catch (e) { setError((e as Error).message); } finally { setSapBusy(false); }
  }
  return (
    <div className="space-y-4">
      <Alert>
        <ArrowDownToLine />
        <AlertTitle>The app fetches data from other systems, like Postman</AlertTitle>
        <AlertDescription>
          <p>Paste the address and the key you got from the other system (for example the n8n webhook that reads SAP PO and GRPO lines). Press Fetch to see what it sends,
            choose which of its fields fill which column, then preview and save as with a file. Nothing is ever written back to that system or to SAP.</p>
          <p className="mt-1">The key is stored encrypted and is never shown again, only its last 4 characters. To change it, paste the new one.</p>
        </AlertDescription>
      </Alert>
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>

      {sapSources.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="space-y-1.5">
              <CardTitle>SAP tables (written by n8n)</CardTitle>
              <CardDescription>
                n8n runs the [VMS-EVAL] SAP Service Layer queries and writes the answers into the SAP tables of this app's database (schema sap). This loads them into the app,
                with the same checks as a file, in order: suppliers, items, PO lines, MRReg, GRPO. Switch "Every night" on per source to load them every night.
              </CardDescription>
            </div>
            <Button onClick={() => void loadSap()} disabled={sapBusy}><CloudDownload /> {sapBusy ? "Loading…" : "Load all SAP tables"}</Button>
          </CardHeader>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div className="space-y-1.5">
            <CardTitle>Data sources</CardTitle>
            <CardDescription>One per address. Open a source to fetch it and load its data.</CardDescription>
          </div>
          <Button onClick={() => { setEditing("new"); setNotice(""); }}><Plus /> Add data source</Button>
        </CardHeader>
        <CardContent>
          {sources === null ? <p className="py-4 text-sm text-muted-foreground">Loading…</p> : (
            <DataTable dense rows={sources} rowKey={(s) => s.id} label="Data sources" empty="No data source yet. Add the address and key from the other system."
              columns={[
                { id: "name", header: "Source", cell: (s) => <button className="text-left font-medium underline-offset-4 hover:underline" onClick={() => setOpenId(s.id)}>{s.name}</button> },
                { id: "url", header: "Address", filter: false, wrap: true, cell: (s) => <span className="leading-tight"><span className="block font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{s.url.startsWith("sap:") ? <>SAP table <span className="font-semibold text-foreground">{s.url.slice(4)}</span></> : <><span className="font-semibold text-foreground">GET</span> {s.url}</>}</span>
                  {isN8nTestUrl(s.url) && <Pill tone="warn" className="mt-1" title="n8n test address: answers only while the workflow is listening in the n8n editor. Use the /webhook/ address of the active workflow."><TriangleAlert className="size-3.5" /> Test address</Pill>}</span> },
                { id: "key", header: "Key", nowrap: true, filter: (s) => (s.hasKey ? "Stored" : "None"), cell: (s) => s.hasKey
                  ? <span className="inline-flex items-center gap-1 text-xs"><KeyRound className="size-3.5 text-muted-foreground" /><span className="font-mono">{s.headerName}</span> <span className="text-muted-foreground">…{s.keyHint || "••••"}</span></span>
                  : <span className="text-xs text-muted-foreground">none</span> },
                { id: "auto", header: "Every night", filter: (s) => (s.autoFetch ? "On" : "Off"), cell: (s) => s.autoFetch
                  ? <Pill tone="good" title={s.lastAutoAt ? `Last nightly load ${when(s.lastAutoAt)}` : "Not run yet: about 02:00 Jakarta time"}><MoonStar className="size-3.5" /> On</Pill>
                  : <span className="text-xs text-muted-foreground">Off</span> },
                { id: "last", header: "Last fetch", filter: false, cell: (s) => s.lastFetchedAt
                  ? <span className="leading-tight"><span className={`block text-xs ${s.lastResult?.startsWith("Failed") ? "text-tone-bad" : ""}`}>{s.lastResult}</span><span className="block text-xs text-muted-foreground">{when(s.lastFetchedAt)}</span></span>
                  : <span className="text-xs text-muted-foreground">never</span> },
                { id: "act", header: <span className="sr-only">Actions</span>, nowrap: true, filter: false, cell: (s) => (
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant={openId === s.id ? "default" : "outline"} onClick={() => setOpenId(s.id)}><CloudDownload /> Open</Button>
                    <Button size="icon" variant="ghost" title="Edit address or key" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}><Pencil /></Button>
                    <Button size="icon" variant="ghost" title="Delete" aria-label={`Delete ${s.name}`} onClick={() => void remove(s)}><Trash2 /></Button>
                  </span>
                ) },
              ]} />
          )}
        </CardContent>
      </Card>

      {editing && (
        <SourceForm key={editing === "new" ? "new" : editing.id} source={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(s, created) => { setEditing(null); setNotice(`Data source "${s.name}" ${created ? "added" : "saved"}.`); setOpenId(s.id); void load(); }} />
      )}

      {open && <SourceWorkbench key={open.id} source={open} onChanged={() => void load()} />}

      <Collapsible className="rounded-xl border bg-card">
        <CollapsibleTrigger className="w-full px-6 py-4 text-left text-sm font-medium">
          Other way round: a system sends data into this app with a key made here (inbound keys) ▸
        </CollapsibleTrigger>
        <CollapsibleContent className="px-6 pb-6"><ApiKeysPanel /></CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** Add or edit a source: the request line as in Postman (GET + address), the key name and the key. */
function SourceForm({ source, onCancel, onSaved }: { source: Source | null; onCancel: () => void; onSaved: (s: Source, created: boolean) => void }) {
  const [name, setName] = useState(source?.name ?? "");
  const [url, setUrl] = useState(source?.url ?? "");
  const [headerName, setHeaderName] = useState(source?.headerName ?? "X-API-KEY");
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [numberFormat, setNumberFormat] = useState<"en" | "id">(source?.numberFormat ?? "en");
  const [autoFetch, setAutoFetch] = useState(source?.autoFetch ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true); setError("");
    try {
      const noKey = clearKey || (!key.trim() && !source?.hasKey);
      const r = await api<{ source: Source }>("/api/keys", {
        method: "POST",
        body: { action: "sourceSave", id: source?.id, name, url, headerName: noKey ? "" : headerName, key: key.trim() || undefined, clearKey, numberFormat, autoFetch },
      });
      setKey("");
      onSaved(r.source, !source);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{source ? `Edit ${source.name}` : "Add a data source"}</CardTitle>
        <CardDescription>Copy these from the other system, as you would into Postman: the address, the key name (Postman: Authorization, type API Key, "Key") and the key ("Value"), sent in the header.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Message kind="error">{error}</Message>
          <div className="space-y-1.5">
            <Label htmlFor="src-name">Name</Label>
            <Input id="src-name" className="max-w-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="SAP PO lines (n8n)" maxLength={80} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="src-url">Address</Label>
            <div className="flex items-center gap-2">
              <span className="rounded-md border bg-muted px-2.5 py-1.5 font-mono text-xs font-semibold">GET</span>
              <Input id="src-url" className="font-mono text-xs" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://n8n.example.com/webhook/…" />
            </div>
            <p className="text-xs text-muted-foreground">Must start with https://. Do not put the key in the address: use the key box below.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="src-header">Key name (header)</Label>
              <Input id="src-header" className="font-mono text-xs" value={headerName} onChange={(e) => setHeaderName(e.target.value)} placeholder="X-API-KEY" disabled={clearKey} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="src-key">Key (value)</Label>
              <Input id="src-key" type="password" className="font-mono text-xs" value={key} onChange={(e) => setKey(e.target.value)} disabled={clearKey} autoComplete="new-password"
                placeholder={source?.hasKey ? `Stored, ends …${source.keyHint || "••••"}. Paste a new key to replace it.` : "Paste the key from the other system"} />
              {source?.hasKey && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} /> This source needs no key: remove the stored one
                </label>
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Numbers sent as text are written</Label>
            <Select value={numberFormat} onValueChange={(v) => setNumberFormat(v as "en" | "id")}>
              <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English: 1,234.56 (usual for JSON)</SelectItem>
                <SelectItem value="id">Indonesian: 1.234,56</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-start gap-2">
            <Switch id="src-auto" checked={autoFetch} onCheckedChange={setAutoFetch} />
            <div className="space-y-0.5">
              <Label htmlFor="src-auto">Fetch and load every night (about 02:00 Jakarta time)</Label>
              <p className="text-xs text-muted-foreground">Loads every kind of data whose mapping passed a preview, in load order, with the same checks: clean rows are saved, rows with errors are skipped and listed in the upload log.
                It runs in your name; it stops if you are no longer Admin. Fetch, preview and save by hand still work.</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !name.trim() || !url.trim()}>Save</Button>
            <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** One source opened: Fetch, see what came back, map fields per template, preview, save. */
function SourceWorkbench({ source, onChanged }: { source: Source; onChanged: () => void }) {
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const [type, setType] = useState<DataType>("supplier");
  const [mappings, setMappings] = useState<Partial<Record<DataType, Mapping>>>({});
  const [report, setReport] = useState<SourceReport | null>(null);
  const [busy, setBusy] = useState<"" | "fetch" | "preview" | "save" | "all" | "previewAll" | "saveAll">("");
  const [allReports, setAllReports] = useState<SourceReport[] | null>(null);
  const [openKind, setOpenKind] = useState<DataType | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function fetchNow() {
    setBusy("fetch"); setError(""); setNotice(""); setReport(null);
    try {
      const r = await api<Fetched>("/api/uploads", { method: "POST", body: { action: "sourceFetch", sourceId: source.id } });
      setFetched(r);
      // Start from the mapping saved on the source; otherwise from the guess by field names.
      const start = Object.fromEntries(LOAD_ORDER.map((t) => [t, source.mapping[t] && Object.keys(source.mapping[t]!).length ? source.mapping[t] : r.guesses[t]])) as Partial<Record<DataType, Mapping>>;
      setMappings(start);
      // Open the tab this feed seems to carry (22 Dec 2026): one source per table is the usual case.
      const first = LOAD_ORDER.find((t) => Object.keys(start[t] ?? {}).length > 0);
      if (first) setType(first);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); onChanged(); }
  }

  async function preview() {
    setBusy("preview"); setError(""); setNotice(""); setReport(null);
    try {
      setReport(await api<SourceReport>("/api/uploads", { method: "POST", body: { action: "sourcePreview", sourceId: source.id, dataType: type, mapping: mappings[type] ?? {} } }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && e.body) setReport(e.body as SourceReport);
      else setError((e as Error).message);
    } finally { setBusy(""); onChanged(); }
  }

  async function save() {
    if (!report) return;
    setBusy("save"); setError("");
    try {
      const r = await api<SourceReport>("/api/uploads", { method: "POST", body: { action: "sourceLoad", sourceId: source.id, batchId: report.batchId } });
      setReport(r);
      setNotice(`${TEMPLATES[r.dataType].label}: ${num(r.rowsOk)} rows saved from ${source.name}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); onChanged(); }
  }

  /**
   * Preview all (Release 1.1, D5): one fetch, every mapped kind previewed together in load order, so
   * PO lines of a supplier that is new in the same feed pass. Then Save all saves them in one go.
   */
  async function previewAll() {
    setBusy("previewAll"); setError(""); setNotice(""); setReport(null); setAllReports(null); setOpenKind(null);
    try {
      const r = await api<{ recordsTotal: number; kinds: SourceReport[] }>("/api/uploads", { method: "POST", body: { action: "sourcePreviewAll", sourceId: source.id } });
      setAllReports(r.kinds);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); onChanged(); }
  }
  async function saveAll() {
    if (!allReports) return;
    const ids = allReports.filter((k) => k.status === "preview").map((k) => k.batchId);
    setBusy("saveAll"); setError("");
    try {
      const r = await api<{ kinds: SourceReport[] }>("/api/uploads", { method: "POST", body: { action: "sourceSaveAll", sourceId: source.id, batchIds: ids } });
      setAllReports(r.kinds);
      setNotice(`Saved from ${source.name}: ${r.kinds.map((k) => `${TEMPLATES[k.dataType].label} ${num(k.rowsOk)}`).join(", ")}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); onChanged(); }
  }

  /** What the nightly load does, now: one fetch, every kind of data whose mapping passed a preview. */
  async function loadAll() {
    const kinds = LOAD_ORDER.filter((t) => source.mapping[t] && Object.keys(source.mapping[t]!).length);
    if (!kinds.length) { setError("No mapping has passed a preview yet: preview at least one kind of data first."); return; }
    if (!confirm(`Fetch ${source.name} and save ${kinds.map((t) => TEMPLATES[t].label).join(", ")} now? Rows with errors are skipped and listed in the upload log.`)) return;
    setBusy("all"); setError(""); setNotice(""); setReport(null);
    try {
      const r = await api<{ loaded: { dataType: DataType; rowsOk: number; rowsError: number }[]; problems: { error: string }[] }>("/api/uploads", { method: "POST", body: { action: "sourceLoadAll", sourceId: source.id } });
      if (r.problems.length) setError(r.problems.map((p) => p.error).join("; "));
      else setNotice(`Saved: ${r.loaded.map((l) => `${TEMPLATES[l.dataType].label} ${num(l.rowsOk)}${l.rowsError ? ` (${num(l.rowsError)} with errors, see the upload log)` : ""}`).join(", ")}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); onChanged(); }
  }

  async function discard() {
    if (!report) return;
    try {
      await api("/api/uploads", { method: "POST", body: { action: "discard", batchId: report.batchId } });
      setReport(null);
      setNotice("Preview discarded. Nothing was saved.");
    } catch (e) { setError((e as Error).message); }
  }

  const mapping = mappings[type] ?? {};
  const setColumn = (col: string, v: ColumnSource | null) => {
    setReport(null);
    setMappings((m) => {
      const next = { ...(m[type] ?? {}) };
      if (v) next[col] = v; else delete next[col];
      return { ...m, [type]: next };
    });
  };
  const mappedCount = (t: DataType) => Object.keys(mappings[t] ?? {}).length;
  // Kinds whose mapping passed a preview: what "Load all" and the nightly load use.
  const passed = LOAD_ORDER.filter((t) => source.mapping[t] && Object.keys(source.mapping[t]!).length);
  const noneYet = "Nothing has passed a preview yet. Map the tab this feed carries, press its Preview button, then Save.";

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2"><CloudDownload className="size-4 text-muted-foreground" />{source.name}</CardTitle>
          <CardDescription className="font-mono text-xs [overflow-wrap:anywhere]">{source.url.startsWith("sap:") ? `SAP table sap.${source.url.slice(4)} (written by n8n)` : `GET ${source.url}`}{source.hasKey && <> · {source.headerName}: …{source.keyHint || "••••"}</>}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void previewAll()} disabled={busy !== "" || passed.length === 0} title={passed.length ? "Fetch once and preview every kind of data whose mapping passed a preview, together, in load order; then save them all at once" : noneYet}>
            {busy === "previewAll" ? "Previewing…" : "Preview all mapped"}
          </Button>
          <Button variant="outline" onClick={() => void loadAll()} disabled={busy !== "" || passed.length === 0} title={passed.length ? "Fetch once and save every kind of data whose mapping passed a preview, without a preview (what the nightly load does)" : noneYet}>
            {busy === "all" ? "Loading…" : "Load all mapped now"}
          </Button>
          <Button onClick={() => void fetchNow()} disabled={busy !== ""}><CloudDownload /> {busy === "fetch" ? "Fetching…" : fetched ? "Fetch again" : "Fetch"}</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <N8nTestUrlWarning url={source.url} />
        <Message kind="error">{error}</Message>
        <Message kind="success">{notice}</Message>
        {allReports && (
          <div className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{allReports.every((k) => k.status === "saved") ? "Saved together" : "Preview of everything mapped, from one fetch"}</h3>
              {allReports.some((k) => k.status === "preview") && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void saveAll()} disabled={busy !== ""}>{busy === "saveAll" ? "Saving…" : `Save all (${allReports.filter((k) => k.status === "preview").length} kinds)`}</Button>
                  <Button size="sm" variant="outline" onClick={() => setAllReports(null)} disabled={busy !== ""}>Close</Button>
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground">Each kind is checked as if the ones above it were already saved. Save all saves every kind in one go, or nothing if the feed changed meanwhile. Rows with errors are skipped and listed.</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead><TableHead className="text-right">Clean rows</TableHead><TableHead className="text-right">With errors</TableHead>
                  <TableHead className="text-right">Warnings</TableHead><TableHead className="text-right">New</TableHead><TableHead className="text-right">Changed</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {allReports.map((k) => {
                  const main = Object.entries(k.tables).filter(([t]) => t !== "source_record").at(-1)?.[1];
                  return (
                    <TableRow key={k.dataType}>
                      <TableCell>{TEMPLATES[k.dataType].label}{k.status === "failed" && <Pill tone="bad" className="ml-2">Rejected</Pill>}{k.status === "saved" && <Pill tone="good" className="ml-2">Saved</Pill>}</TableCell>
                      <TableCell className="text-right tabular-nums">{num(k.rowsOk)}</TableCell>
                      <TableCell className="text-right tabular-nums">{k.rowsError ? <span className="text-destructive">{num(k.rowsError)}</span> : 0}</TableCell>
                      <TableCell className="text-right tabular-nums">{num(k.warningsTotal ?? 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{main ? num(main.new) : "–"}</TableCell>
                      <TableCell className="text-right tabular-nums">{main ? num(main.changed) : "–"}</TableCell>
                      <TableCell className="text-right"><Button size="sm" variant="ghost" onClick={() => setOpenKind(openKind === k.dataType ? null : k.dataType)}>{openKind === k.dataType ? "Hide" : "Details"}</Button></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {openKind && (() => {
              const k = allReports.find((x) => x.dataType === openKind)!;
              return <PreviewReport report={k} busy fromSource hideActions onSave={() => undefined} onDiscard={() => undefined} />;
            })()}
          </div>
        )}
        {!fetched && !error && !allReports && <p className="text-sm text-muted-foreground">Press Fetch to call the address with the key and see what it sends, or Preview all mapped to check everything already mapped together.</p>}

        {fetched && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Pill tone="good"><CircleCheck className="size-3.5" /> 200 OK</Pill>
              <span><span className="font-medium">{num(fetched.recordsTotal)}</span> records, <span className="font-medium">{fetched.fields.length}</span> fields, {fetched.seconds} s</span>
            </div>
            <SampleRecords fetched={fetched} />

            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-medium">Fill the app's columns from these fields</h3>
                <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">One source per table is fine:</span> map only the tab this feed carries and leave the other tabs as they are.
                  A <span className="text-tone-bad">*</span> marks a column needed for that tab's data only. One feed can also fill several tabs (a PO-line feed also carries its suppliers and items; repeated rows are merged).
                  Load suppliers and items before PO lines, and PO lines before GRPO receipts, because later data looks up codes from earlier data.</p>
                <p className="mt-1 text-xs">{passed.length
                  ? <>Passed a preview, used by "Load all" and the nightly load: <span className="font-medium">{passed.map((t) => TEMPLATES[t].label).join(", ")}</span>.</>
                  : <span className="text-tone-warn">{noneYet}</span>}</p>
              </div>
              <Tabs value={type} onValueChange={(v) => { setType(v as DataType); setReport(null); }}>
                <PillTabsList className="w-auto flex-wrap">
                  {LOAD_ORDER.map((t, i) => (
                    <PillTab key={t} value={t}>{i + 1}. {TEMPLATES[t].label}{mappedCount(t) > 0 && <Badge variant="secondary" className="ml-1 px-1.5">{mappedCount(t)}</Badge>}</PillTab>
                  ))}
                </PillTabsList>
              </Tabs>
              <MappingTable type={type} fields={fetched.fields} first={fetched.sample[0]} mapping={mapping} onChange={setColumn} />
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void preview()} disabled={busy !== "" || Object.keys(mapping).length === 0}>{busy === "preview" ? "Fetching and checking…" : `Preview ${TEMPLATES[type].label.toLowerCase()}`}</Button>
                <span className="text-xs text-muted-foreground">Fetches again, applies the mapping and runs every check of a file upload. Nothing is saved yet. A mapping whose preview passes is remembered, and used by "Load all" and the nightly load.</span>
              </div>
            </div>
          </>
        )}

        {report?.mapping && (
          <p className="text-sm text-muted-foreground">
            {num(report.mapping.recordsIn)} records fetched{report.mapping.repeatsMerged > 0 && <>; {num(report.mapping.repeatsMerged)} repeated rows merged</>}
            {report.mapping.emptySkipped > 0 && <>; {num(report.mapping.emptySkipped)} records with none of the mapped fields skipped</>}.
            {report.mapping.missingFields.length > 0 && <span className="text-tone-warn"> <TriangleAlert className="inline size-3.5" /> Not in the feed any more: {report.mapping.missingFields.join(", ")}.</span>}
            {(report.mapping.unmappedFields?.length ?? 0) > 0 && <span className="block mt-1">Fields kept only in the original record (no column uses them): {report.mapping.unmappedFields!.join(", ")}.</span>}
            {(report.mapping.personalFields?.length ?? 0) > 0 && <span className="block mt-1">Personal-data fields, not kept at all: {report.mapping.personalFields!.join(", ")}.</span>}
          </p>
        )}
        {report && <PreviewReport report={report} busy={busy !== ""} onSave={() => void save()} onDiscard={() => void discard()} fromSource />}
      </CardContent>
    </Card>
  );
}

/**
 * n8n's test address (/webhook-test/) answers only while someone has the workflow open and listening
 * in the n8n editor, so the nightly load fails with 404. The production address (/webhook/) works
 * whenever the workflow is active. (22 Dec 2026)
 */
export function isN8nTestUrl(url: string): boolean {
  return /\/webhook-test\//i.test(url);
}
function N8nTestUrlWarning({ url }: { url: string }) {
  if (!isN8nTestUrl(url)) return null;
  return (
    <Message kind="warn">
      This is an n8n <span className="font-mono">/webhook-test/</span> address: it answers only while the workflow is open in n8n and listening for a test call, so the nightly load gets "404 not registered".
      In n8n, switch the workflow to Active and use its production address (the same with <span className="font-mono">/webhook/</span>), then edit this source.
    </Message>
  );
}

/** The first records, turned on their side (fields down, records across), so no table scrolls sideways. */
function SampleRecords({ fetched }: { fetched: Fetched }) {
  const shown = fetched.sample.slice(0, 3);
  return (
    <Collapsible defaultOpen className="rounded-lg border">
      <CollapsibleTrigger className="w-full px-3 py-2 text-left text-sm font-medium">What came back: the first {shown.length} records ▸</CollapsibleTrigger>
      <CollapsibleContent>
        <div className="max-h-80 overflow-y-auto border-t">
          <Table>
            <TableHeader>
              <TableRow><TableHead className="w-48">Field</TableHead>{shown.map((_, i) => <TableHead key={i}>Record {i + 1}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {fetched.fields.map((f) => (
                <TableRow key={f}>
                  <TableCell className="font-mono text-xs">{f}</TableCell>
                  {shown.map((r, i) => <TableCell key={i} className="text-xs">{r[f] ?? ""}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One row per template column: which field fills it (or a fixed value), and what record 1 gives. */
function MappingTable({ type, fields, first, mapping, onChange }: {
  type: DataType; fields: string[]; first: Record<string, string> | undefined; mapping: Mapping; onChange: (col: string, v: ColumnSource | null) => void;
}) {
  const sorted = useMemo(() => [...fields].sort((a, b) => a.localeCompare(b)), [fields]);
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow><TableHead className="w-56">App column</TableHead><TableHead className="w-72">Filled from</TableHead><TableHead>Record 1 gives</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {TEMPLATES[type].columns.map((c) => {
            const src = mapping[c.name];
            const value = !src ? NONE : "fixed" in src ? FIXED : `f:${src.field}`;
            const example = !src ? "" : "fixed" in src ? src.fixed : (first?.[src.field] ?? "");
            return (
              <TableRow key={c.name}>
                <TableCell>
                  <span className="block font-mono text-xs">{c.name}{c.required ? <span className="text-tone-bad"> *</span> : <span className="text-muted-foreground"> (optional)</span>}</span>
                  <span className="block text-xs text-muted-foreground">{c.help}</span>
                </TableCell>
                <TableCell>
                  <div className="space-y-1.5">
                    <Select value={value} onValueChange={(v) => onChange(c.name, v === NONE ? null : v === FIXED ? { fixed: "fixed" in (src ?? {}) ? (src as { fixed: string }).fixed : "" } : { field: v.slice(2) })}>
                      <SelectTrigger className="w-full" aria-label={`Fill ${c.name} from`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>{c.required ? `Not mapped (needed for ${TEMPLATES[type].label})` : "Leave empty"}</SelectItem>
                        <SelectItem value={FIXED}>Same value for every row…</SelectItem>
                        {sorted.map((f) => <SelectItem key={f} value={`f:${f}`}>{f}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {src && "fixed" in src && (
                      <Input className="h-8 text-xs" value={src.fixed} placeholder={`for example ${c.example}`} aria-label={`Fixed value for ${c.name}`}
                        onChange={(e) => onChange(c.name, { fixed: e.target.value })} />
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-xs">{src && "field" in src && !fields.includes(src.field)
                  ? <span className="text-tone-warn">field "{src.field}" not in this feed</span>
                  : example || <span className="text-muted-foreground">{src ? "(empty)" : ""}</span>}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
