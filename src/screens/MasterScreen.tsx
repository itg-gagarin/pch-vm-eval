// Master data (user request 15 Dec 2026): read-only lists of everything the uploads loaded, and one
// profile page per supplier (#/master/suppliers/<id>). Codes come from SAP (CLAUDE.md section 6), so
// nothing is edited here: changes come through Upload. Since 16 Dec 2026 the page also holds
// "Upload and preview" (#/master/upload) and, for Admin, "Data sources" (#/master/sources). Lists page on the server (PO lines and
// receipts run to tens of thousands of rows).
import { useEffect, useState, type ReactNode } from "react";
import { ArrowDownToLine, ArrowLeft, ChevronLeft, ChevronRight, CloudDownload, ListFilter, Search, Upload } from "lucide-react";
import { UploadScreen } from "./UploadScreen";
import { DataSourcesPanel } from "@/components/data-sources-panel";
import { api } from "../api";
import { can, type Role } from "../../api/_lib/permissions";
import { canOpen } from "../screens";
import { Message, PageHeader, num } from "@/components/page";
import { DataTable, RangePanel, ValuesPanel } from "@/components/data-table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { GradePill, Pill, ScorePill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PillTab, PillTabsList } from "@/components/pill-tabs";
import { Avatar, RunStatusPill, fmt, rp, saveCsv, supplierHref } from "./runs/shared";

type Row = Record<string, unknown> & { id: number };
interface Col { header: string; cell: (r: Row) => ReactNode; align?: "right"; /** Value to sort and filter on, in the supplier profile tables. */ value?: (r: Row) => string | number | null }

const mono = (v: unknown) => <span className="font-mono text-xs">{String(v ?? "")}</span>;
const n = (v: unknown, d = 2) => <span className="nums">{v === null || v === undefined ? "–" : fmt(Number(v), d)}</span>;
const date = (v: unknown) => <span className="nums">{v ? String(v) : "–"}</span>;
const supplierLink = (r: Row) => (
  <a href={`#/master/suppliers/${r.supplierId}`} className="block max-w-44 leading-tight hover:underline" title={String(r.name)}>
    <span className="block truncate">{String(r.name)}</span><span className="block font-mono text-xs text-muted-foreground">{String(r.vendorCode)}</span>
  </a>
);

/** A date with its first value when it changed: "ETA 2026-11-20 (first 2026-11-12)". */
function FirstLatest({ label, first, latest }: { label: string; first: unknown; latest: unknown }) {
  if (!latest && !first) return <span className="block text-muted-foreground">{label} –</span>;
  return <span className="block">{label} <span className="nums whitespace-nowrap">{String(latest ?? first)}</span>{!!first && !!latest && first !== latest && <span className="text-muted-foreground"> (first {String(first)})</span>}</span>;
}
/** Each delivery inside a line, for the hover text. */
const deliveries = (detail: unknown, key: "mrreg" | "grpo") =>
  ((detail as Record<string, unknown>[] | null) ?? []).map((d) => `${d[key]}  ${d.date ?? "no date"}  qty ${d.qty}`).join("\n");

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
    label: "Vendor groups", help: "SAP vendor groups. Import or Local comes from the group name. Show and Score switches are under Settings, Vendor groups. Until the SAP group codes are loaded, a group's code is its SAP name (the prototype had names only; 17 Dec 2026).",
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
      { header: "PO / line · date", value: (r) => String(r.poDate ?? ""), cell: (r) => <span className="leading-tight"><span className="block whitespace-nowrap">{mono(`${r.poNo}/${r.lineNo}`)}</span><span className="block text-xs text-muted-foreground">{date(r.poDate)}</span></span> },
      { header: "Supplier", cell: supplierLink },
      { header: "Item", value: (r) => String(r.itemCode), cell: (r) => mono(r.itemCode) },
      { header: "Qty · received", align: "right", cell: (r) => (
        <span className="leading-tight"><span className="block">{n(r.qty)} <span className="text-xs text-muted-foreground">{String(r.uom)}</span></span><span className="block text-xs text-muted-foreground">received {n(r.received)}</span></span>
      ) },
      { header: "Line total", align: "right", value: (r) => Number(r.lineTotal), cell: (r) => <span className="nums">{fmt(Number(r.lineTotal))} <span className="text-xs text-muted-foreground">{String(r.currency)}</span></span> },
      { header: "Required", value: (r) => (r.requiredDate ? String(r.requiredDate) : null), cell: (r) => date(r.requiredDate) },
      { header: "Status", value: (r) => String(r.docStatus), cell: (r) => <Pill tone={r.docStatus === "Closed" ? "good" : r.docStatus === "Cancelled" ? "neutral" : "info"}>{String(r.docStatus)}</Pill> },
    ],
  },
  mrreg: {
    label: "MRReg", group: true, help: "Material receipt registrations (goods registered on arrival, before the GRPO), newest first. Open = registered quantity not yet received by a GRPO. Not used in the scores yet (SPEC Q-43).",
    cols: [
      { header: "MRReg / line · date", value: (r) => String(r.mrregDate ?? ""), cell: (r) => <span className="leading-tight"><span className="block">{mono(`${r.mrregNo}/${r.lineNo}`)}</span><span className="block text-xs text-muted-foreground">{date(r.mrregDate)}</span></span> },
      { header: "Supplier", cell: supplierLink },
      { header: "PO / line", value: (r) => String(r.poNo ?? ""), cell: (r) => r.poNo
        ? <span title={r.poLoaded ? "This PO line is loaded" : "This PO line is not loaded"}>{mono(r.poLineNo === null ? r.poNo : `${r.poNo}/${r.poLineNo}`)}</span>
        : <span className="text-muted-foreground">–</span> },
      { header: "Item", value: (r) => String(r.itemCode), cell: (r) => (
        <span className="block max-w-56 leading-tight" title={String(r.itemName)}><span className="block font-mono text-xs">{String(r.itemCode)}</span><span className="block truncate text-xs text-muted-foreground">{String(r.itemName)}</span></span>
      ) },
      { header: "Qty reg · open", align: "right", value: (r) => Number(r.qtyReg), cell: (r) => (
        <span className="leading-tight"><span className="block">{n(r.qtyReg)} <span className="text-xs text-muted-foreground">{String(r.uom ?? "")}</span></span>
          <span className="block text-xs text-muted-foreground">{r.openQtyReg === null ? "open not given" : Number(r.openQtyReg) > 0 ? <>open {n(r.openQtyReg)}</> : "fully received"}</span></span>
      ) },
    ],
  },
  grpo: {
    label: "Receipts (GRPO)", group: true, help: "Goods receipts, newest first, with quantities returned in SAP.",
    cols: [
      { header: "GRPO / line · date", value: (r) => String(r.grpoDate ?? ""), cell: (r) => <span className="leading-tight"><span className="block">{mono(`${r.grpoNo}/${r.lineNo}`)}</span><span className="block text-xs text-muted-foreground">{date(r.grpoDate)}</span></span> },
      { header: "Supplier", cell: supplierLink },
      { header: "PO / line", value: (r) => String(r.poNo), cell: (r) => mono(`${r.poNo}/${r.poLineNo}`) },
      { header: "Item", value: (r) => String(r.itemCode), cell: (r) => mono(r.itemCode) },
      { header: "Qty", align: "right", value: (r) => Number(r.qty), cell: (r) => n(r.qty) },
      { header: "Returned", align: "right", value: (r) => (Number(r.returnedQty) > 0 ? "Has a return" : "No return"), cell: (r) => Number(r.returnedQty) > 0 ? <Pill tone="warn" className="nums">{fmt(Number(r.returnedQty))}</Pill> : n(r.returnedQty) },
    ],
  },
  evaluation: {
    label: "Evaluation data", group: true,
    help: "One row per PO line with every date the scores use, first and latest: required date, ETA (SAP, Local) or ETD (SAP, Import; from the PO header when the line has none), arrival (MRReg, ATA), departure (Spreadsheet P1, ATD) and receipt (GRPO); the quantities ordered, registered and received; and any data problem. Cancelled MRRegs and GRPOs are left out. Hover a delivery count to see each delivery; the download has them all.",
    cols: [
      { header: "PO / line · date", cell: (r) => <span className="leading-tight"><span className="block whitespace-nowrap">{mono(`${r.poNo}/${r.lineNo}`)}</span><span className="block text-xs text-muted-foreground">{date(r.poDate)}</span></span> },
      { header: "Supplier", cell: (r) => <span className="leading-tight">{supplierLink(r)}<span className="block text-xs text-muted-foreground">{String(r.localImport)}</span></span> },
      { header: "Item", cell: (r) => <span className="block max-w-44 leading-tight" title={String(r.itemName)}><span className="block font-mono text-xs">{String(r.itemCode)}</span><span className="block truncate text-xs text-muted-foreground">{String(r.itemName)}</span></span> },
      { header: "Due (first → latest)", cell: (r) => (
        <span className="block text-xs leading-snug">
          <FirstLatest label="Required" first={r.requiredDateFirst} latest={r.requiredDate} />
          {r.localImport === "Import"
            ? <FirstLatest label={r.etdFromHeader ? "ETD (header)" : "ETD"} first={r.etdFirst} latest={r.etd} />
            : <FirstLatest label="ETA" first={r.etaFirst} latest={r.eta} />}
        </span>
      ) },
      { header: "Actual", cell: (r) => (
        <span className="block text-xs leading-snug">
          {r.localImport === "Import" && <FirstLatest label="ATD" first={r.atdFirst} latest={r.atdLast} />}
          <span className="block" title={deliveries(r.arrivalDetail, "mrreg")}>ATA {r.arrivalFirst ? <>{date(r.arrivalFirst)}{Number(r.arrivals) > 1 && <span className="text-muted-foreground"> +{Number(r.arrivals) - 1}</span>}</> : <span className="text-muted-foreground">–</span>}</span>
          <span className="block" title={deliveries(r.receiptDetail, "grpo")}>GRPO {r.receiptFirst ? <>{date(r.receiptFirst)}{Number(r.receipts) > 1 && <span className="text-muted-foreground"> +{Number(r.receipts) - 1}</span>}</> : <span className="text-muted-foreground">–</span>}</span>
        </span>
      ) },
      { header: "Qty ordered · arrived · received", align: "right", cell: (r) => (
        <span className="leading-tight"><span className="block">{n(r.orderedQty)} <span className="text-xs text-muted-foreground">{String(r.uom)}</span></span>
          <span className="block text-xs text-muted-foreground">{fmt(Number(r.arrivedQty))} · {fmt(Number(r.receivedQty))}{Number(r.returnedQty) > 0 && ` (returned ${fmt(Number(r.returnedQty))})`}</span></span>
      ) },
      { header: "Data problems", cell: (r) => {
        const flags = (r.dqFlags as string[] | null) ?? [];
        return flags.length ? <span className="flex flex-wrap gap-1">{flags.map((f) => <Pill key={f} tone="warn">{f}</Pill>)}</span> : <span className="text-xs text-muted-foreground">None</span>;
      } },
    ],
  },
  p1: {
    label: "Spreadsheet P1", group: true, help: "Actual time of departure (ATD) of Import shipments, from Spreadsheet P1 (not in SAP). Matched to = the PO line it belongs to, the whole PO when the sheet gives no line, or Not loaded when the PO is not in the app yet. When an ATD is corrected the first one is kept too. Columns are provisional (SPEC Q-48).",
    cols: [
      { header: "PO / line", value: (r) => String(r.poNo), cell: (r) => mono(r.poLineNo === null ? `${r.poNo} (whole PO)` : `${r.poNo}/${r.poLineNo}`) },
      { header: "Supplier", cell: (r) => (r.supplierId ? supplierLink(r) : <span className="text-muted-foreground">–</span>) },
      { header: "ATD", value: (r) => String(r.atd ?? ""), cell: (r) => <span className="leading-tight"><span className="block">{date(r.atd)}</span>{r.atdFirst !== r.atd && <span className="block text-xs text-muted-foreground">first {date(r.atdFirst)}</span>}</span> },
      { header: "Reference", value: (r) => String(r.reference ?? ""), cell: (r) => (r.reference ? mono(r.reference) : <span className="text-muted-foreground">–</span>) },
      { header: "Qty", align: "right", value: (r) => (r.qty === null ? null : Number(r.qty)), cell: (r) => (r.qty === null ? <span className="text-muted-foreground">–</span> : n(r.qty)) },
      { header: "Matched to", value: (r) => String(r.linked), cell: (r) => <Pill tone={r.linked === "Not loaded" ? "warn" : "good"}>{String(r.linked)}</Pill> },
    ],
  },
  lead_times: {
    label: "Lead times", group: true, help: "Lead time per supplier (and item), in days. No item = it covers all the supplier's items. The ones loaded so far are the Excel prototype's estimates (\"Lead time estimate (days)\" on Data_PO_Lines), not agreed lead times: the agreed ones are to come from the Delivery spreadsheet (SPEC 3.4, OPEN-7).",
    cols: [
      { header: "Supplier", cell: supplierLink },
      { header: "Item", value: (r) => (r.itemCode ? String(r.itemCode) : "All items"), cell: (r) => (r.itemCode ? mono(r.itemCode) : <span className="text-muted-foreground">All items</span>) },
      { header: "Days", align: "right", value: (r) => Number(r.leadTimeDays), cell: (r) => n(r.leadTimeDays, 0) },
      { header: "Valid from", value: (r) => String(r.validFrom ?? ""), cell: (r) => date(r.validFrom) },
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
  // Data sources (16 Dec 2026): the app fetches from another system with that system's key; the
  // inbound keys made here are inside it, folded away. #/master/api (the old tab) opens it too.
  { id: "sources", label: "Data sources", show: (r) => can(r, "keys.manage") },
];

export function MasterScreen({ role, tab, id }: { role: Role; tab: string; id: number | null }) {
  const dataIn = DATA_IN.filter((d) => d.show(role));
  const asked = tab === "api" ? "sources" : tab;
  const current = LISTS[asked] || dataIn.some((d) => d.id === asked) ? asked : "suppliers";
  if (current === "suppliers" && id !== null) return <SupplierProfile role={role} id={id} />;
  return (
    <>
      <PageHeader title="Master data"
        description="Everything loaded from SAP, read-only. Codes come from ITG master data; to change a record, load the corrected file under Upload and preview, or fetch it from a data source." />
      <Tabs value={current} onValueChange={(v) => { window.location.hash = `#/master/${v}`; }} className="gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <PillTabsList className="w-auto">
            {Object.entries(LISTS).map(([k, l]) => <PillTab key={k} value={k}>{l.label}</PillTab>)}
          </PillTabsList>
          {dataIn.length > 0 && <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden />}
          <PillTabsList className="w-auto">
            {dataIn.map((d) => <PillTab key={d.id} value={d.id}>{d.id === "upload" ? <Upload /> : <CloudDownload />}{d.label}</PillTab>)}
          </PillTabsList>
        </div>
        <TabsContent value={current}>
          {current === "upload" ? <div className="flex flex-col gap-6"><UploadScreen canUpload={can(role, "data.upload")} embedded /></div>
            : current === "sources" ? <DataSourcesPanel />
              : <ServerList key={current} type={current} />}
        </TabsContent>
      </Tabs>
    </>
  );
}

const PAGE = 50;

/** One list, paged, searched and filtered on the server. */
type ServerFilter = { in?: string[]; min?: string; max?: string };
interface FilterMeta { name: string; label: string; kind: "values" | "range"; type: "date" | "number" | null }

function ServerList({ type }: { type: string }) {
  const def = LISTS[type]!;
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Record<string, ServerFilter>>({});
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: Row[]; total: number; filters: FilterMeta[]; canExport?: boolean } | null>(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");

  // Search after a short pause in typing.
  useEffect(() => { const t = setTimeout(() => { setQuery(q.trim()); setOffset(0); }, 300); return () => clearTimeout(t); }, [q]);
  const params = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ type, ...extra });
    if (query) p.set("q", query);
    if (Object.keys(filters).length) p.set("filters", JSON.stringify(filters));
    return p;
  };
  useEffect(() => {
    api<{ rows: Row[]; total: number; filters: FilterMeta[]; canExport?: boolean }>(`/api/master?${params({ offset: String(offset), limit: String(PAGE) })}`)
      .then(setData).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, query, filters, offset]);

  const setFilter = (name: string, f: ServerFilter | null) => {
    setOffset(0);
    setFilters((all) => {
      const next = { ...all };
      if (f && ((f.in && f.in.length) || f.min || f.max)) next[name] = f; else delete next[name];
      return next;
    });
  };
  const total = data?.total ?? 0;
  const active = Object.keys(filters).length;

  /** Excel download of every row that matches the search and filters, fetched in pages of 2,000 (a Vercel response stops at 4.5 MB). */
  async function download() {
    setError("");
    try {
      const rows: Record<string, unknown>[] = [];
      for (let at = 0; at < total; at += 2000) {
        setDownloading(`${num(at)} of ${num(total)}…`);
        const r = await api<{ rows: Record<string, unknown>[] }>(`/api/master?${params({ export: "1", offset: String(at), limit: "2000" })}`);
        rows.push(...r.rows);
      }
      const header = rows.length ? Object.keys(rows[0]!) : [];
      saveCsv(`${def.label.replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.csv`, header,
        rows.map((r) => header.map((h) => { const v = r[h]; return v === null || v === undefined ? "" : typeof v === "number" ? v : String(v); })));
    } catch (e) { setError((e as Error).message); } finally { setDownloading(""); }
  }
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
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search codes and names" className="h-8 pl-8" aria-label={`Search ${def.label}`} />
          </div>
          {/* One button per filter: tick several values, or "Only" for one; dates and numbers take a range. */}
          {data?.filters.map((f) => (
            <ServerFilterButton key={f.name} meta={f} value={filters[f.name]} onChange={(v) => setFilter(f.name, v)}
              loadValues={() => api<{ values: [string, number][] }>(`/api/master?${params({ facet: f.name })}`).then((r) => r.values)} />
          ))}
          {active > 0 && <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => { setFilters({}); setOffset(0); }}>Clear filters</Button>}
          <span className="nums ml-auto text-sm text-muted-foreground">{data ? `${num(total)} record${total === 1 ? "" : "s"}` : "Loading…"}</span>
          {data?.canExport && (
            <Button variant="outline" size="sm" className="h-8" disabled={!!downloading || total === 0} onClick={() => void download()}>
              <ArrowDownToLine /> {downloading ? `Downloading ${downloading}` : "Download (Excel)"}
            </Button>
          )}
        </div>
        {type === "evaluation" && <EvaluationSummary query={params({}).toString()} picked={filters.flag?.in ?? []} onPick={(flag) => setFilter("flag", flag ? { in: [flag] } : null)} />}
        <div className="rounded-lg border bg-card">
          <Table aria-label={def.label}>
            <TableHeader>
              <TableRow>{def.cols.map((c) => <TableHead key={c.header} className={cn("whitespace-normal", c.align === "right" && "text-right")}>{c.header}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {data?.rows.map((r) => (
                <TableRow key={r.id}>{def.cols.map((c) => (
                  // Text wraps inside its cell, so the list never scrolls sideways.
                  <TableCell key={c.header} className={c.align === "right" ? "text-right" : "whitespace-normal [overflow-wrap:anywhere]"}>{c.cell(r)}</TableCell>
                ))}</TableRow>
              ))}
              {data && data.rows.length === 0 && (
                <TableRow><TableCell colSpan={def.cols.length} className="py-8 text-center text-muted-foreground">{active || query ? "No record matches the search or filters." : "Nothing found."}</TableCell></TableRow>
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

/**
 * Data problems of the evaluation lines shown (B5): how many lines have each problem (click one to
 * filter the list), and per supplier how many of its lines have any problem.
 */
function EvaluationSummary({ query, picked, onPick }: { query: string; picked: string[]; onPick: (flag: string | null) => void }) {
  const [s, setS] = useState<{ suppliers: Row[]; flags: { flag: string; n: number }[] } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api<{ suppliers: Row[]; flags: { flag: string; n: number }[] }>(`/api/master?${query}&summary=suppliers`).then(setS).catch(() => setS(null));
  }, [query]);
  if (!s) return null;
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="mr-1 text-muted-foreground">Data problems:</span>
        {s.flags.length === 0 && <span className="text-muted-foreground">none in these lines</span>}
        {s.flags.map((f) => (
          <Button key={f.flag} size="sm" variant={picked.includes(f.flag) ? "default" : "outline"} className="h-7 text-xs"
            onClick={() => onPick(picked.includes(f.flag) ? null : f.flag)}>{f.flag} <span className="nums opacity-70">{num(f.n)}</span></Button>
        ))}
        <Button size="sm" variant="ghost" className="ml-auto h-7 text-xs" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} problems per supplier</Button>
      </div>
      {open && (
        <DataTable rows={s.suppliers} rowKey={(r) => Number(r.supplierId)} label="Problems per supplier" empty="No supplier." maxHeight="20rem"
          search={(r) => `${r.vendorCode} ${r.name} ${r.groupName}`} searchPlaceholder="Search suppliers"
          columns={[
            { id: "s", header: "Supplier", cell: (r) => supplierLink(r) },
            { id: "g", header: "Vendor group", cell: (r) => String(r.groupName), sort: (r) => String(r.groupName) },
            { id: "l", header: "Lines", align: "right", sort: (r) => Number(r.lines), cell: (r) => <span className="nums">{num(Number(r.lines))}</span> },
            { id: "p", header: "With a problem", align: "right", sort: (r) => Number(r.withProblem), cell: (r) => <span className="nums">{num(Number(r.withProblem))} <span className="text-xs text-muted-foreground">({Math.round((Number(r.withProblem) / Math.max(1, Number(r.lines))) * 100)}%)</span></span> },
          ]} />
      )}
    </div>
  );
}

/** A filter button above a master data list, with its panel. Values and counts come from the server. */
function ServerFilterButton({ meta, value, onChange, loadValues }: {
  meta: FilterMeta; value: ServerFilter | undefined; onChange: (v: ServerFilter | null) => void; loadValues: () => Promise<[string, number][]>;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<[string, number][] | null>(null);
  useEffect(() => {
    if (!open || meta.kind !== "values") return;
    setOptions(null);
    loadValues().then(setOptions).catch(() => setOptions([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const picked = value?.in ?? [];
  const summary = meta.kind === "values"
    ? (picked.length === 0 ? "" : picked.length <= 2 ? picked.join(", ") : `${picked.length} picked`)
    : value?.min && value?.max ? `${value.min} – ${value.max}` : value?.min ? `from ${value.min}` : value?.max ? `up to ${value.max}` : "";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn("h-8 max-w-72 bg-card", summary && "border-primary/50 text-primary")}>
          <ListFilter /> <span className="truncate">{meta.label}{summary && `: ${summary}`}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0">
        <div className="border-b px-3 py-2 text-xs font-medium">Filter: {meta.label}</div>
        {meta.kind === "values"
          ? (options === null ? <p className="px-3 py-3 text-xs text-muted-foreground">Loading…</p>
            : <ValuesPanel options={options} picked={picked} onChange={(next) => onChange(next.length ? { in: next } : null)} />)
          : <RangePanel type={meta.type === "date" ? "date" : "number"} lo="" hi="" min={value?.min ?? ""} max={value?.max ?? ""}
              onChange={(min, max) => onChange({ min, max })} onClear={() => onChange(null)} />}
      </PopoverContent>
    </Popover>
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
      columns={LISTS[key]!.cols.filter((c) => c.header !== "Supplier").map((c, i) => ({ id: String(i), header: c.header, cell: c.cell, align: c.align, sort: c.value }))} />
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
                { id: "run", header: "Run", filter: (r) => r.period, filterLabel: "Period", cell: (r) => openRuns ? <a className="hover:underline" href={supplierHref(r.runId, s.id)}>{r.period} · version {r.version}</a> : `${r.period} · version ${r.version}` },
                { id: "status", header: "Status", secondary: true, filter: (r) => r.status, cell: (r) => <RunStatusPill status={r.status} /> },
                { id: "scope", header: "In scope", filter: (r) => (r.inScope ? "Yes" : "No"), cell: (r) => <Pill tone={r.inScope ? "good" : "neutral"}>{r.inScope ? "Yes" : "No"}</Pill> },
                { id: "d", header: "Delivery", align: "center", cell: (r) => <ScorePill value={r.delivery} /> },
                { id: "q", header: "Quality", align: "center", cell: (r) => <ScorePill value={r.quality} /> },
                { id: "r", header: "Resp.", align: "center", cell: (r) => <ScorePill value={r.responsiveness} /> },
                { id: "p", header: "Price", align: "center", cell: (r) => <ScorePill value={r.price} /> },
                { id: "t", header: "Total", align: "center", cell: (r) => <ScorePill value={r.total} /> },
                { id: "g", header: "Grade", align: "center", filter: (r) => r.grade ?? "No grade", cell: (r) => <GradePill grade={r.grade} /> },
                { id: "a", header: "Action", secondary: true, cell: (r) => <span className="text-muted-foreground">{r.action ?? ""}</span> },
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
