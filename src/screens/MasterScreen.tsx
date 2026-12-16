// Master data (user request 15 Dec 2026): read-only lists of everything the uploads loaded, and one
// profile page per supplier (#/master/suppliers/<id>). Codes come from SAP (CLAUDE.md section 6), so
// nothing is edited here: changes come through Upload. Since 16 Dec 2026 the page also holds
// "Upload and preview" (#/master/upload) and, for Admin, "API access" (#/master/api: API keys). Lists page on the server (PO lines and
// receipts run to tens of thousands of rows).
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, KeyRound, Search, Upload } from "lucide-react";
import { UploadScreen } from "./UploadScreen";
import { ApiKeysPanel } from "@/components/api-keys-panel";
import { api } from "../api";
import { can, type Role } from "../../api/_lib/permissions";
import { canOpen } from "../screens";
import { Message, PageHeader, num } from "@/components/page";
import { DataTable } from "@/components/data-table";
import { GradePill, Pill, ScorePill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PillTab, PillTabsList } from "@/components/pill-tabs";
import { Avatar, RunStatusPill, fmt, rp, supplierHref } from "./runs/shared";

type Row = Record<string, unknown> & { id: number };
interface Col { header: string; cell: (r: Row) => ReactNode; align?: "right" }

const mono = (v: unknown) => <span className="font-mono text-xs">{String(v ?? "")}</span>;
const n = (v: unknown, d = 2) => <span className="nums">{v === null || v === undefined ? "–" : fmt(Number(v), d)}</span>;
const date = (v: unknown) => <span className="nums">{v ? String(v) : "–"}</span>;
const supplierLink = (r: Row) => (
  <a href={`#/master/suppliers/${r.supplierId}`} className="block max-w-44 leading-tight hover:underline" title={String(r.name)}>
    <span className="block truncate">{String(r.name)}</span><span className="block font-mono text-xs text-muted-foreground">{String(r.vendorCode)}</span>
  </a>
);

const LISTS: Record<string, { label: string; help: string; cols: Col[]; group?: boolean }> = {
  suppliers: {
    label: "Suppliers", group: true, help: "Every supplier loaded from SAP, with its vendor group, POs and PO value (IDR). Open one for its profile.",
    cols: [
      { header: "Supplier", cell: (r) => (
        <a href={`#/master/suppliers/${r.id}`} className="group flex items-center gap-3">
          <Avatar name={String(r.name)} />
          <span className="leading-tight"><span className="block font-medium group-hover:underline">{String(r.name)}</span><span className="block font-mono text-xs text-muted-foreground">{String(r.vendorCode)}</span></span>
        </a>
      ) },
      { header: "Vendor group", cell: (r) => <>{String(r.groupName)} <Pill tone="neutral" className="ml-1">{String(r.countryType)}</Pill></> },
      { header: "POs", align: "right", cell: (r) => n(r.pos, 0) },
      { header: "PO value (IDR)", align: "right", cell: (r) => <span className="nums">{rp(Number(r.poValueIdr))}</span> },
      { header: "Last PO", cell: (r) => date(r.lastPo ? String(r.lastPo).slice(0, 10) : null) },
    ],
  },
  items: {
    label: "Items", help: "Every item loaded from SAP.",
    cols: [
      { header: "Item code", cell: (r) => mono(r.itemCode) },
      { header: "Description", cell: (r) => String(r.description) },
      { header: "Item group", cell: (r) => String(r.itemGroup ?? "–") },
      { header: "UoM", cell: (r) => String(r.inventoryUom ?? "–") },
      { header: "PO lines", align: "right", cell: (r) => n(r.poLines, 0) },
    ],
  },
  groups: {
    label: "Vendor groups", help: "SAP vendor groups. Import or Local comes from the group name. Show and Score switches are under Settings, Vendor groups.",
    cols: [
      { header: "Code", cell: (r) => mono(r.code) },
      { header: "Name", cell: (r) => String(r.name) },
      { header: "Import / Local", cell: (r) => <Pill tone="neutral">{String(r.countryType)}</Pill> },
      { header: "Suppliers", align: "right", cell: (r) => n(r.suppliers, 0) },
    ],
  },
  po: {
    label: "PO lines", group: true, help: "Purchase order lines, newest first. Received = all GRPO quantity on the line.",
    cols: [
      { header: "PO / line · date", cell: (r) => <span className="leading-tight"><span className="block">{mono(`${r.poNo}/${r.lineNo}`)}</span><span className="block text-xs text-muted-foreground">{date(r.poDate)}</span></span> },
      { header: "Supplier", cell: supplierLink },
      { header: "Item", cell: (r) => mono(r.itemCode) },
      { header: "Qty · received", align: "right", cell: (r) => (
        <span className="leading-tight"><span className="block">{n(r.qty)} <span className="text-xs text-muted-foreground">{String(r.uom)}</span></span><span className="block text-xs text-muted-foreground">received {n(r.received)}</span></span>
      ) },
      { header: "Line total", align: "right", cell: (r) => <span className="nums">{fmt(Number(r.lineTotal))} <span className="text-xs text-muted-foreground">{String(r.currency)}</span></span> },
      { header: "Required", cell: (r) => date(r.requiredDate) },
      { header: "Status", cell: (r) => <Pill tone={r.docStatus === "Closed" ? "good" : r.docStatus === "Cancelled" ? "neutral" : "info"}>{String(r.docStatus)}</Pill> },
    ],
  },
  grpo: {
    label: "Receipts (GRPO)", group: true, help: "Goods receipts, newest first, with quantities returned in SAP.",
    cols: [
      { header: "GRPO / line · date", cell: (r) => <span className="leading-tight"><span className="block">{mono(`${r.grpoNo}/${r.lineNo}`)}</span><span className="block text-xs text-muted-foreground">{date(r.grpoDate)}</span></span> },
      { header: "Supplier", cell: supplierLink },
      { header: "PO / line", cell: (r) => mono(`${r.poNo}/${r.poLineNo}`) },
      { header: "Item", cell: (r) => mono(r.itemCode) },
      { header: "Qty", align: "right", cell: (r) => n(r.qty) },
      { header: "Returned", align: "right", cell: (r) => Number(r.returnedQty) > 0 ? <Pill tone="warn" className="nums">{fmt(Number(r.returnedQty))}</Pill> : n(r.returnedQty) },
    ],
  },
  lead_times: {
    label: "Lead times", group: true, help: "Agreed lead times. No item = the lead time covers all the supplier's items.",
    cols: [
      { header: "Supplier", cell: supplierLink },
      { header: "Item", cell: (r) => (r.itemCode ? mono(r.itemCode) : <span className="text-muted-foreground">All items</span>) },
      { header: "Days", align: "right", cell: (r) => n(r.leadTimeDays, 0) },
      { header: "Valid from", cell: (r) => date(r.validFrom) },
    ],
  },
  holidays: {
    label: "Holidays", help: "Public and company holidays, left out when working days are counted.",
    cols: [
      { header: "Date", cell: (r) => date(r.day) },
      { header: "Name", cell: (r) => String(r.name) },
    ],
  },
};

/** Tabs after the lists (user request 16 Dec 2026): loading data in, by file or by API key. */
const DATA_IN: { id: string; label: string; show: (role: Role) => boolean }[] = [
  { id: "upload", label: "Upload and preview", show: (r) => can(r, "data.upload") || can(r, "data.read") },
  { id: "api", label: "API access", show: (r) => can(r, "keys.manage") },
];

export function MasterScreen({ role, tab, id }: { role: Role; tab: string; id: number | null }) {
  const dataIn = DATA_IN.filter((d) => d.show(role));
  const current = LISTS[tab] || dataIn.some((d) => d.id === tab) ? tab : "suppliers";
  if (current === "suppliers" && id !== null) return <SupplierProfile role={role} id={id} />;
  return (
    <>
      <PageHeader title="Master data"
        description="Everything loaded from SAP, read-only. Codes come from ITG master data; to change a record, load the corrected file under Upload and preview. Systems send data in with an API key." />
      <Tabs value={current} onValueChange={(v) => { window.location.hash = `#/master/${v}`; }} className="gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <PillTabsList className="w-auto">
            {Object.entries(LISTS).map(([k, l]) => <PillTab key={k} value={k}>{l.label}</PillTab>)}
          </PillTabsList>
          {dataIn.length > 0 && <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden />}
          <PillTabsList className="w-auto">
            {dataIn.map((d) => <PillTab key={d.id} value={d.id}>{d.id === "upload" ? <Upload /> : <KeyRound />}{d.label}</PillTab>)}
          </PillTabsList>
        </div>
        <TabsContent value={current}>
          {current === "upload" ? <div className="flex flex-col gap-6"><UploadScreen canUpload={can(role, "data.upload")} embedded /></div>
            : current === "api" ? <ApiKeysPanel />
              : <ServerList key={current} type={current} />}
        </TabsContent>
      </Tabs>
    </>
  );
}

const PAGE = 50;

/** One list, paged and searched on the server. */
function ServerList({ type }: { type: string }) {
  const def = LISTS[type]!;
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: Row[]; total: number } | null>(null);
  const [groups, setGroups] = useState<Row[]>([]);
  const [error, setError] = useState("");

  // Search after a short pause in typing.
  useEffect(() => { const t = setTimeout(() => { setQuery(q.trim()); setOffset(0); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { if (def.group) api<{ rows: Row[] }>("/api/master?type=groups&limit=200").then((r) => setGroups(r.rows)).catch(() => undefined); }, [def.group]);
  useEffect(() => {
    const p = new URLSearchParams({ type, offset: String(offset), limit: String(PAGE) });
    if (query) p.set("q", query);
    if (group !== "all") p.set("group", group);
    api<{ rows: Row[]; total: number }>(`/api/master?${p}`).then(setData).catch((e) => setError(e.message));
  }, [type, query, group, offset]);

  const total = data?.total ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{def.label}</CardTitle>
        <CardDescription>{def.help}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Message kind="error">{error}</Message>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search codes and names" className="pl-8" aria-label={`Search ${def.label}`} />
          </div>
          {def.group && (
            <Select value={group} onValueChange={(v) => { setGroup(v); setOffset(0); }}>
              <SelectTrigger className="w-56" aria-label="Vendor group"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All vendor groups</SelectItem>
                {groups.map((g) => <SelectItem key={g.id} value={String(g.code)}>{String(g.name)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <span className="nums ml-auto text-sm text-muted-foreground">{data ? `${num(total)} record${total === 1 ? "" : "s"}` : "Loading…"}</span>
        </div>
        <div className="rounded-lg border bg-card">
          <Table aria-label={def.label}>
            <TableHeader>
              <TableRow>{def.cols.map((c) => <TableHead key={c.header} className={c.align === "right" ? "text-right" : ""}>{c.header}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {data?.rows.map((r) => (
                <TableRow key={r.id}>{def.cols.map((c) => <TableCell key={c.header} className={c.align === "right" ? "text-right" : ""}>{c.cell(r)}</TableCell>)}</TableRow>
              ))}
              {data && data.rows.length === 0 && (
                <TableRow><TableCell colSpan={def.cols.length} className="py-8 text-center text-muted-foreground">Nothing found.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
          <span className="nums">{total === 0 ? "0" : `${num(offset + 1)}–${num(Math.min(offset + PAGE, total))}`} of {num(total)}</span>
          <Button variant="outline" size="icon-sm" aria-label="Previous page" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}><ChevronLeft /></Button>
          <Button variant="outline" size="icon-sm" aria-label="Next page" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}><ChevronRight /></Button>
        </div>
      </CardContent>
    </Card>
  );
}

interface Profile {
  supplier: { id: number; vendorCode: string; name: string; groupCode: string; groupName: string; countryType: string };
  stats: { pos: number; poLines: number; poValueIdr: number; firstPo: string | null; lastPo: string | null; items: number; receipts: number; returnedQty: number };
  poLines: Row[]; receipts: Row[]; leadTimes: Row[];
  runs: { runId: number; period: string; version: number; status: "draft" | "submitted" | "locked"; inScope: boolean; delivery: number | null; quality: number | null; price: number | null; responsiveness: number | null; total: number | null; grade: string | null; action: string | null }[];
}

function SupplierProfile({ role, id }: { role: Role; id: number }) {
  const [p, setP] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { setP(null); api<Profile>(`/api/master?type=supplier&id=${id}`).then(setP).catch((e) => setError(e.message)); window.scrollTo(0, 0); }, [id]);
  const back = <a href="#/master/suppliers" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Suppliers</a>;
  if (error) return <>{back}<Message kind="error">{error}</Message></>;
  if (!p) return <>{back}<p className="py-10 text-center text-sm text-muted-foreground">Loading…</p></>;
  const s = p.supplier;
  const openRuns = canOpen(role, "runs");
  const latest = p.runs[0];
  const table = (key: "po" | "grpo" | "lead_times", rows: Row[], label: string) => (
    <DataTable rows={rows} rowKey={(r) => r.id} label={label} empty="Nothing loaded."
      columns={LISTS[key]!.cols.filter((c) => c.header !== "Supplier").map((c, i) => ({ id: String(i), header: c.header, cell: c.cell, align: c.align }))} />
  );
  return (
    <>
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted-foreground">{back}<span>/</span><span className="text-foreground">{s.name}</span></nav>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={s.name} size="lg" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{s.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="font-mono text-xs">{s.vendorCode}</span><span>·</span><span>{s.groupName}</span><Pill tone="neutral">{s.countryType}</Pill>
            </div>
          </div>
        </div>
        {latest && (
          <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
            <div className="text-right leading-tight">
              <div className="text-xs text-muted-foreground">Latest result · {latest.period} v{latest.version}</div>
              <div className="nums text-xl font-semibold">{latest.total === null ? "n/a" : fmt(latest.total, 1)}</div>
            </div>
            <GradePill grade={latest.grade} size="lg" />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Fact label="PO value (IDR)" value={rp(p.stats.poValueIdr)} sub={`${num(p.stats.pos)} POs · ${num(p.stats.poLines)} lines`} />
        <Fact label="Items bought" value={num(p.stats.items)} sub={p.stats.firstPo ? `${p.stats.firstPo} to ${p.stats.lastPo}` : "No PO"} />
        <Fact label="Receipt lines" value={num(p.stats.receipts)} sub={`${fmt(p.stats.returnedQty)} returned in SAP`} />
        <Fact label="Lead times" value={num(p.leadTimes.length)} sub="agreed, per item or for all items" />
      </div>

      <Tabs defaultValue="scores" className="gap-4">
        <PillTabsList>
          {([["scores", `Scores by run`, p.runs.length], ["po", "PO lines", p.poLines.length], ["grpo", "Receipts", p.receipts.length], ["lt", "Lead times", p.leadTimes.length]] as const).map(([v, l, c]) => (
            <PillTab key={v} value={v} count={c}>{l}</PillTab>
          ))}
        </PillTabsList>
        <TabsContent value="scores">
          <Card><CardContent>
            <DataTable rows={p.runs} rowKey={(r) => r.runId} label="Scores by run" empty="Not in any run your role can see yet."
              columns={[
                { id: "run", header: "Run", cell: (r) => openRuns ? <a className="hover:underline" href={supplierHref(r.runId, s.id)}>{r.period} · version {r.version}</a> : `${r.period} · version ${r.version}` },
                { id: "status", header: "Status", cell: (r) => <RunStatusPill status={r.status} /> },
                { id: "scope", header: "In scope", cell: (r) => <Pill tone={r.inScope ? "good" : "neutral"}>{r.inScope ? "Yes" : "No"}</Pill> },
                { id: "d", header: "Delivery", align: "center", cell: (r) => <ScorePill value={r.delivery} /> },
                { id: "q", header: "Quality", align: "center", cell: (r) => <ScorePill value={r.quality} /> },
                { id: "r", header: "Resp.", align: "center", cell: (r) => <ScorePill value={r.responsiveness} /> },
                { id: "p", header: "Price", align: "center", cell: (r) => <ScorePill value={r.price} /> },
                { id: "t", header: "Total", align: "center", cell: (r) => <ScorePill value={r.total} /> },
                { id: "g", header: "Grade", align: "center", cell: (r) => <GradePill grade={r.grade} /> },
                { id: "a", header: "Action", wrap: true, cell: (r) => <span className="text-muted-foreground">{r.action ?? ""}</span> },
              ]} />
          </CardContent></Card>
        </TabsContent>
        <TabsContent value="po"><Card><CardContent>{table("po", p.poLines, "PO lines")}<p className="mt-2 text-xs text-muted-foreground">The latest 500 lines. All lines: Master data, PO lines, search the vendor code.</p></CardContent></Card></TabsContent>
        <TabsContent value="grpo"><Card><CardContent>{table("grpo", p.receipts, "Receipts")}</CardContent></Card></TabsContent>
        <TabsContent value="lt"><Card><CardContent>{table("lead_times", p.leadTimes, "Lead times")}</CardContent></Card></TabsContent>
      </Tabs>
    </>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="nums text-xl font-semibold tracking-tight">{value}</div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}
