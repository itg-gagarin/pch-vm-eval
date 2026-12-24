// One supplier's page in a run (#/runs/<run>/supplier/<supplier>): a summary first (the four scores,
// what needs attention, scope tests, two charts), then every line behind each score (F-04 to F-07;
// SPEC 3.4 to 3.7). The same roles that see the run see this page. Slice 8 (SPEC 3.8 to 3.10): the
// total, grade and action; on a draft run the evaluator excludes or restores lines (with a reason),
// marks real price changes, clears this supplier's flags and adds notes. Everyone else reads.
// Slice 9 (F-09; REQ-019, SPEC 3.11): the same page is the supplier scorecard under Reports
// (#/reports/<run>/supplier/<id>, read only, every role that sees the run): the period before next
// to each score, the receipts behind each Delivery line, and "Download PDF" (the browser's print
// window, Save as PDF; SPEC Q-40). Print hides the menus, buttons and the line tables.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Ban, Check, ChevronDown, ChevronRight, Download, CircleCheck, CircleX, Clock, Database, Flag, MessageSquarePlus, MessageSquareReply, PackageCheck, ShieldCheck, Tag, TriangleAlert, Undo2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { api } from "../api";
import { Message, when } from "@/components/page";
import { can, type Role } from "../../api/_lib/permissions";
import { canOpen } from "../screens";
import { ReasonDialog } from "@/components/reason-dialog";
import { DataTable } from "@/components/data-table";
import { Legend } from "@/components/legend";
import { GradePill, Pill, TONE_BAR, TONE_WORD, scoreTone, type Tone } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PillTab, PillTabsList } from "@/components/pill-tabs";
import {
  Avatar, DeliveryResult, ItemCell, deliveryLegend, lineReviewLegend, priceLegend, PriceResult, ReplyResult, deliveryText, priceText, replyText, reviewTags, RunStatusPill, SOURCE_LABELS, ScopePill, fmt, pct, rejectTone, rp,
  type AnyLine, type DeliveryLine, type Estimate, type FlagItem, type MetricId, type NoteItem, type PriceLine, type QualityLine, type ReplyLine,
  type Rule, type RunSettings, type RunStatus, type SupplierRow,
} from "./runs/shared";

interface PageData {
  run: { id: number; period: string; version: number; status: RunStatus; scopeRule: Rule; settings: RunSettings; trialRound: boolean };
  supplier: SupplierRow;
  lines: AnyLine[];
  supplierFlags: FlagItem[];
  notes: NoteItem[];
  estimates: Estimate[];
  /** The supplier's result in the period before (slice 9), the locked version if there is one. */
  previous: Previous | null;
}
interface Previous {
  runId: number; period: string; version: number; status: RunStatus; inScope: boolean;
  delivery: number | null; quality: number | null; responsiveness: number | null; price: number | null;
  total: number | null; grade: string | null; action: string | null;
}

/** A line the evaluator can exclude: a counted Delivery line, or a counted or non-standard Price line. */
type ReviewLine = DeliveryLine | PriceLine;
/** Item column filter: name and code together, so either can be picked or typed. */
const itemFilter = (l: { itemCode: string; itemName?: string | null }) => `${l.itemName ?? "(no name)"} · ${l.itemCode}`;
const excludable = (l: ReviewLine) => l.status === "counted" || (l.metric === "price" && l.status === "non_standard");
const lineName = (l: ReviewLine) => `PO ${l.poNo}/${l.lineNo}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

export function SupplierScreen({ role, runId, supplierId, base = "runs" }: { role: Role; runId: number; supplierId: number; base?: "runs" | "reports" }) {
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [excluding, setExcluding] = useState<ReviewLine | null>(null);
  const [marking, setMarking] = useState<PriceLine | null>(null);
  const [clearing, setClearing] = useState<FlagItem | null>(null);
  const [noting, setNoting] = useState(false);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  useEffect(() => {
    setData(null);
    api<PageData>(`/api/runs?run=${runId}&supplier=${supplierId}`).then(setData).catch((e) => setError(e.message));
    window.scrollTo(0, 0);
  }, [runId, supplierId]);

  /** Every review action, then the page reloads: the scores, total and grade are recomputed on the server. */
  async function act(body: Record<string, unknown>, message: string) {
    setError(""); setNotice("");
    await api("/api/runs", { method: "POST", body });
    setData(await api<PageData>(`/api/runs?run=${runId}&supplier=${supplierId}`));
    setNotice(message);
  }
  const quiet = (body: Record<string, unknown>, message: string) => act(body, message).catch((e) => setError((e as Error).message));

  const parts = useMemo(() => {
    const lines = data?.lines ?? [];
    return {
      delivery: lines.filter((l): l is DeliveryLine => l.metric === "delivery"),
      quality: lines.filter((l): l is QualityLine => l.metric === "quality"),
      replies: lines.filter((l): l is ReplyLine => l.metric === "responsiveness"),
      prices: lines.filter((l): l is PriceLine => l.metric === "price"),
    };
  }, [data]);

  const backHref = `#/${base}/${runId}`;
  const backLabel = base === "reports" ? "PCH report" : "Runs and review";
  const back = <a href={backHref} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground print:hidden"><ArrowLeft className="size-4" /> {backLabel}</a>;
  if (error) return <>{back}<Message kind="error">{error}</Message></>;
  if (!data) return <>{back}<p className="py-10 text-center text-sm text-muted-foreground">Loading…</p></>;

  const { run, supplier: s } = data;
  const st = run.settings;
  const top = Math.max(...st.responsiveness.points.map((p) => p.points), 1);
  const on = parts.delivery.filter((l) => l.status === "counted" && l.points === 1).length;
  const late = parts.delivery.filter((l) => l.status === "counted" && l.points !== 1).length;
  const priceCounted = parts.prices.filter((p) => p.status === "counted");
  const repliesScored = parts.replies.filter((r) => r.status === "counted");
  const na = (m: MetricId) => s.naReasons?.[m] ?? (s.inOr ? "" : "Not in scope");
  const rate = parts.quality[0]?.supplierRatePct;
  // Reviewing happens under Runs and review; the scorecard under Reports only reads.
  const mayReview = base === "runs" && can(role, "review.edit") && run.status === "draft";
  const reviewWhy = mayReview ? "" : run.status !== "draft" ? "The run is no longer a draft." : base === "reports" ? "Open the run under Runs and review." : "Only the evaluator reviews lines.";
  const prev = data.previous;
  const lineKey = (l: DeliveryLine) => `${l.poNo}-${l.lineNo}`;
  const toggle = (k: string) => setOpened((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  /** The review cell of a Delivery or Price line: its exclusion and flags, and the evaluator's buttons. */
  const reviewCell = (l: ReviewLine) => {
    const real = l.flags?.find((f) => f.type === "real_price_change");
    const ruleFlags = l.flags?.filter((f) => f.type === "rule") ?? [];
    return (
      <div className="flex flex-wrap items-center gap-1">
        {l.exclusion && <Pill tone="neutral" icon={<Ban />} title={`${l.exclusion.reason} (${l.exclusion.by}, ${when(l.exclusion.at)})`}>Excluded</Pill>}
        {ruleFlags.map((f) => <Pill key={f.id} tone={f.status === "cleared" ? "good" : f.holds ? "bad" : "info"} icon={f.status === "cleared" ? <Check /> : <Flag />}
          title={`${f.ruleName ?? "Flag"}: ${f.condition ?? ""}${f.note ? ` · cleared: ${f.note}` : ""}`}>{f.status === "cleared" ? "Cleared" : f.holds ? "Held" : "Flag"}</Pill>)}
        {real && <Pill tone="info" icon={<Check />} title={real.note ?? undefined}>Real change</Pill>}
        {mayReview && l.id !== undefined && excludable(l) && (l.exclusion
          ? <Button variant="outline" size="xs" onClick={() => void quiet({ action: "restore", lineId: l.id }, `${lineName(l)} is counted again.`)}><Undo2 /> Restore</Button>
          : <Button variant="outline" size="xs" onClick={() => setExcluding(l)}>Exclude</Button>)}
        {mayReview && l.metric === "price" && l.status === "non_standard" && !l.exclusion && (real
          ? <Button variant="outline" size="xs" onClick={() => void quiet({ action: "realPriceChange", lineId: l.id, on: false }, `${lineName(l)} is back on the review list, not scored.`)}><Undo2 /> Undo real</Button>
          : <Button variant="outline" size="xs" disabled={!l.ifReal} title={l.ifReal ? `Would score ${l.ifReal.points} points against ${fmt(l.ifReal.basePrice)} (${l.ifReal.baseMonth})` : l.ifRealWhy ?? "No base price"} onClick={() => setMarking(l)}>Real change</Button>)}
      </div>
    );
  };

  return (
    <>
      {/* Where am I: breadcrumb back to the run */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground print:hidden">
        {back}
        <span>/</span>
        <a href={backHref} className="hover:text-foreground">{run.period} · version {run.version}</a>
        <span>/</span>
        <span className="text-foreground">{s.name}</span>
      </nav>

      {/* Printed copy only: what this page is and when it was printed */}
      <div className="hidden text-xs text-muted-foreground print:block">
        Supplier scorecard · Supplier Evaluation (PCH-VM) · {run.period} version {run.version} ({run.status === "locked" ? "approved and locked" : `${run.status}, not approved`}) · printed {new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" })}
      </div>

      {/* Who */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={s.name} size="lg" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{s.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="font-mono text-xs">{s.vendorCode}</span>
              <span>·</span>
              <span>{s.groupName}</span>
              <span>·</span>
              <ScopePill row={s} rule={run.scopeRule} />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RunStatusPill status={run.status} />
          <span className="flex flex-wrap items-center gap-3 print:hidden">
            {canOpen(role, "master") && <Button variant="outline" className="bg-card" asChild><a href={`#/master/suppliers/${s.supplierId}`}><Database /> Supplier profile</a></Button>}
            <Button variant="outline" className="bg-card" onClick={printPdf} title="Opens the print window: choose Save as PDF"><Download /> Download PDF</Button>
            <Button variant="outline" className="bg-card" asChild><a href={backHref}><ArrowLeft /> {base === "reports" ? "Back to the report" : "Back to the run"}</a></Button>
          </span>
        </div>
      </div>
      <Message kind="success">{notice}</Message>

      {/* The result: total, grade and action (slice 8) */}
      <Card data-testid="result">
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-3">
          <div className="flex items-center gap-4">
            <GradePill grade={s.grade} size="lg" title={s.action ?? undefined} />
            <div className="leading-tight">
              <div className="text-sm text-muted-foreground">Total ({run.period})</div>
              <div className="nums text-3xl font-semibold tracking-tight">{s.total === null ? "n/a" : fmt(s.total, 1)}</div>
            </div>
          </div>
          <div className="min-w-60 flex-1 space-y-1 text-sm">
            <div className="text-muted-foreground">Recommended action{run.trialRound ? " (trial round)" : ""}</div>
            <div className="font-medium">{s.action ?? (s.naReasons?.total ?? (s.inScope ? "No total yet" : "Not in scope: no grade"))}</div>
          </div>
          <PreviousResult prev={prev} total={s.total} />
          <div className="text-xs text-muted-foreground">
            Weights: {(["delivery", "quality", "responsiveness", "price"] as const).map((m) => `${m[0]!.toUpperCase()}${m.slice(1)} ${st.weights[m]}`).join(" · ")}.
            <br />Scores with no data are left out of the total.
          </div>
        </CardContent>
      </Card>

      {/* The four scores */}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <ScoreTile label="Delivery" icon={<PackageCheck />} value={s.delivery} prev={prev ? { period: prev.period, value: prev.delivery } : null} st={st} reason={na("delivery")}
          sub={`${on} of ${s.deliveryCounted} lines on time (full points)${s.deliveryWaiting ? ` · ${s.deliveryWaiting} not counted yet` : ""}`} />
        <ScoreTile label="Quality" icon={<ShieldCheck />} value={s.quality} prev={prev ? { period: prev.period, value: prev.quality } : null} st={st} reason={na("quality")}
          sub={rate !== undefined ? `Weighted reject rate ${fmt(rate)}%` : "Goods received, no NCF return"} />
        <ScoreTile label="Responsiveness" icon={<MessageSquareReply />} value={s.responsiveness} prev={prev ? { period: prev.period, value: prev.responsiveness } : null} st={st} reason={na("responsiveness")}
          sub={repliesScored.length ? `${repliesScored.reduce((n, r) => n + (r.points ?? 0), 0)} of ${top * repliesScored.length} points over ${repliesScored.length} NCFs` : "Goods received, no NCF"} />
        <ScoreTile label="Price" icon={<Tag />} value={s.price} prev={prev ? { period: prev.period, value: prev.price } : null} st={st} reason={na("price")}
          sub={`${priceCounted.reduce((n, p) => n + (p.points ?? 0), 0)} points over ${priceCounted.length} lines${s.priceNonStandard ? ` · ${s.priceNonStandard} non-standard` : ""}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Attention s={s} late={late} replies={parts.replies} prices={parts.prices} />
        <ScopeFacts s={s} st={st} rule={run.scopeRule} />
        <Card>
          <CardHeader>
            <CardTitle>Price lines by result</CardTitle>
            <CardDescription>{parts.prices.length} PO lines in the period</CardDescription>
          </CardHeader>
          <CardContent><PriceChart prices={parts.prices} st={st} /></CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Supplier flags ({data.supplierFlags.length})</CardTitle>
            <CardDescription>Raised by the flag rules in Settings. A hold keeps the total and grade out until it is cleared with a note.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.supplierFlags.length === 0 ? <p className="text-sm text-muted-foreground">No supplier flag.</p> : (
              <ul className="divide-y text-sm">
                {data.supplierFlags.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2 py-2">
                    <Pill tone={f.status === "cleared" ? "good" : f.holds ? "bad" : "info"} icon={f.status === "cleared" ? <Check /> : f.holds ? <Ban /> : <Flag />}>
                      {f.status === "cleared" ? "Cleared" : f.holds ? "Open · holds" : "Open"}
                    </Pill>
                    <span className="font-medium">{f.ruleName}</span>
                    <span className="text-muted-foreground">{f.condition}</span>
                    {f.note && <span className="w-full text-xs text-muted-foreground">“{f.note}” — {f.clearedBy}</span>}
                    {f.status === "open" && mayReview && <Button variant="outline" size="sm" className="ml-auto bg-card" onClick={() => setClearing(f)}>Clear…</Button>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle>Notes ({data.notes.length})</CardTitle>
              <CardDescription>On this supplier and on the whole run.</CardDescription>
            </div>
            {mayReview && <Button variant="outline" size="sm" className="bg-card" onClick={() => setNoting(true)}><MessageSquarePlus /> Add note</Button>}
          </CardHeader>
          <CardContent>
            {data.notes.length === 0 ? <p className="text-sm text-muted-foreground">No notes yet.</p> : (
              <ul className="divide-y text-sm">
                {data.notes.map((n) => <li key={n.id} className="py-2"><div>{n.note}</div><div className="text-xs text-muted-foreground">{n.by}, {when(n.at)}{n.supplierId ? "" : " · whole run"}</div></li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Delivery by due month</CardTitle>
          <CardDescription>Share of counted lines on time (full points), per month of the due date. Lines not counted yet are left out.</CardDescription>
        </CardHeader>
        <CardContent><DeliveryChart lines={parts.delivery} /></CardContent>
      </Card>

      {/* Every line behind the scores */}
      <p className="hidden text-xs text-muted-foreground print:block">The line-by-line detail behind each score is in the app (this scorecard's Delivery, Quality, Responsiveness and Price tabs).</p>
      <Tabs defaultValue="delivery" className="gap-4 print:hidden">
        <PillTabsList>
          {([["delivery", "Delivery", parts.delivery.length], ["quality", "Quality", parts.quality.length], ["responsiveness", "Responsiveness", parts.replies.length], ["price", "Price", parts.prices.length]] as const).map(([v, label, n]) => (
            <PillTab key={v} value={v} count={n}>{label}</PillTab>
          ))}
        </PillTabsList>
        <TabsContent value="delivery">
          <Card>
            <CardContent className="space-y-4">
              {data.estimates.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Lead-time estimates used:</span>
                  {data.estimates.map((e) => (
                    <Pill key={e.itemCode ?? "all"} tone="info" className="nums" title={`Median ${fmt(e.medianDays)} days over ${e.poCount} POs, rounded up`}>
                      {e.itemCode ?? "All items"}: {e.roundedDays} days
                    </Pill>
                  ))}
                </div>
              )}
              {st.deliveryFormula === "DELIVERY_DUE_VS_ACTUAL" ? (
              <DataTable dense rows={parts.delivery} rowKey={lineKey} label="Delivery lines" empty="No Delivery line in this run."
                search={(l) => `${l.poNo} ${l.itemCode} ${l.itemName ?? ""}`} searchPlaceholder="Search PO or item"
                expand={(l) => (opened.has(lineKey(l)) ? <Deliveries line={l} /> : null)}
                columns={[
                  { id: "po", header: "PO / line", sort: (l) => l.poNo, cell: (l) => (
                    <button type="button" className="inline-flex items-center gap-1 font-mono text-xs hover:underline" aria-expanded={opened.has(lineKey(l))}
                      title="Show the deliveries behind this line" onClick={() => toggle(lineKey(l))}>
                      {opened.has(lineKey(l)) ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}{l.poNo}/{l.lineNo}
                    </button>) },
                  { id: "item", header: "Item", sort: (l) => l.itemCode, filter: itemFilter, cell: (l) => <ItemCell code={l.itemCode} name={l.itemName} /> },
                  { id: "li", header: "Local / Import", secondary: true, filter: (l) => l.localImport ?? "", cell: (l) => <span className="text-xs">{l.localImport}</span> },
                  { id: "due", header: "Due", sort: (l) => l.dueDate, cell: (l) => <span className="nums leading-tight">{l.dueDate ?? "–"}<span className="block text-xs text-muted-foreground">{l.dueBasis}</span></span> },
                  { id: "came", header: "Came", sort: (l) => l.actualDate ?? null, cell: (l) => <span className="nums leading-tight">{l.actualDate ?? "–"}<span className="block text-xs text-muted-foreground">{l.actualBasis?.split(":")[0]} · {fmt(l.pctCome ?? 0, 1)}% of {fmt(l.qtyOrdered)}</span></span> },
                  { id: "late", header: "Days late", align: "right", sort: (l) => l.daysLate ?? null, cell: (l) => <span className="nums">{l.daysLate === undefined ? "–" : l.daysLate}</span> },
                  { id: "result", header: "Result", sort: (l) => (l.status === "counted" ? l.points ?? 0 : -1), filter: deliveryText, cell: (l) => <DeliveryResult line={l} /> },
                  { id: "review", header: "Review", sort: (l) => (l.exclusion ? 1 : 0), filter: reviewTags, cell: reviewCell },
                ]} rowClassName={(l) => (l.exclusion ? "opacity-60" : "")} />
              ) : (
              <DataTable dense rows={parts.delivery} rowKey={lineKey} label="Delivery lines" empty="No Delivery line in this run."
                search={(l) => `${l.poNo} ${l.itemCode} ${l.itemName ?? ""}`} searchPlaceholder="Search PO or item"
                expand={(l) => (opened.has(lineKey(l)) ? <Receipts line={l} /> : null)}
                columns={[
                  { id: "po", header: "PO / line", sort: (l) => l.poNo, cell: (l) => (
                    <button type="button" className="inline-flex items-center gap-1 font-mono text-xs hover:underline" aria-expanded={opened.has(lineKey(l))}
                      title="Show the receipts (GRPO lines) behind this line" onClick={() => toggle(lineKey(l))}>
                      {opened.has(lineKey(l)) ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}{l.poNo}/{l.lineNo}
                    </button>) },
                  { id: "item", header: "Item", sort: (l) => l.itemCode, filter: itemFilter, cell: (l) => <ItemCell code={l.itemCode} name={l.itemName} /> },
                  { id: "poDate", header: "PO date", sort: (l) => l.poDate, cell: (l) => <span className="nums">{l.poDate}</span> },
                  { id: "lead", header: "Lead time", secondary: true, sort: (l) => l.leadTimeDays, cell: (l) => <span className="nums leading-tight">{l.leadTimeDays === null ? "–" : `${l.leadTimeDays} days`}<span className="block text-xs text-muted-foreground">{SOURCE_LABELS[l.leadTimeSource] ?? ""}</span></span> },
                  { id: "due", header: "Due", sort: (l) => l.dueDate, cell: (l) => <span className="nums">{l.dueDate ?? "–"}</span> },
                  { id: "qty", header: "Ordered", secondary: true, align: "right", sort: (l) => l.qtyOrdered, cell: (l) => <span className="nums">{fmt(l.qtyOrdered)}</span> },
                  { id: "byDue", header: "By due date", align: "right", sort: (l) => l.pctByDue, cell: (l) => <span className="nums">{l.qtyByDue === null ? "–" : `${fmt(l.qtyByDue)} (${fmt(l.pctByDue ?? 0, 1)}%)`}</span> },
                  { id: "result", header: "Result", sort: (l) => (l.status === "counted" ? l.points ?? 0 : -1), filter: deliveryText, cell: (l) => <DeliveryResult line={l} /> },
                  { id: "review", header: "Review", sort: (l) => (l.exclusion ? 1 : 0), filter: reviewTags, cell: reviewCell },
                ]} rowClassName={(l) => (l.exclusion ? "opacity-60" : "")} />
              )}
              <p className="text-xs text-muted-foreground">Open a PO line to see the {st.deliveryFormula === "DELIVERY_DUE_VS_ACTUAL" ? "deliveries (MRReg, P1 or GRPO) behind it" : "receipts (GRPO lines) behind it"}.{reviewWhy && ` Excluding lines: ${reviewWhy}`}</p>
              <Legend items={[...deliveryLegend(st.delivery, st.deliveryFormula), ...lineReviewLegend()]} />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="quality">
          <Card>
            <CardContent className="space-y-3">
              <DataTable rows={parts.quality} rowKey={(q) => q.itemCode} label="Quality items" empty="No item with an NCF return in the period."
                columns={[
                  { id: "item", header: "Item", sort: (q) => q.itemCode, filter: itemFilter, cell: (q) => <ItemCell code={q.itemCode} name={q.itemName} /> },
                  { id: "grpo", header: "GRPO qty", align: "right", sort: (q) => q.grpoQty, cell: (q) => <span className="nums">{fmt(q.grpoQty)}</span> },
                  { id: "ret", header: "Returned (NCF)", align: "right", sort: (q) => q.returnQty, cell: (q) => <span className="nums">{fmt(q.returnQty)}</span> },
                  { id: "rec", header: "Received", align: "right", sort: (q) => q.receivedQty, cell: (q) => <span className="nums">{fmt(q.receivedQty)}</span> },
                  { id: "rej", header: "Reject %", align: "right", sort: (q) => q.rejectPct, cell: (q) => <Pill tone={rejectTone(q.rejectPct, st)} className="nums">{fmt(q.rejectPct)}%</Pill> },
                  { id: "pos", header: "POs", align: "right", sort: (q) => q.pos, cell: (q) => <span className="nums">{q.pos}</span> },
                  { id: "ncf", header: "NCFs", wrap: true, cell: (q) => <span className="font-mono text-xs">{q.ncfNos.join(", ")}</span> },
                ]} />
              <p className="text-xs text-muted-foreground">Items received without an NCF count as 0% and are not listed. Reject % = returned ÷ (GRPO qty + returned); the supplier rate weighs each item by its POs. The colour is the score that rate would get in the quality table.</p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="responsiveness">
          <Card>
            <CardContent>
              <DataTable rows={parts.replies} rowKey={(r) => r.ncfNo} label="NCF replies" empty="No NCF sent to this supplier in the period."
                columns={[
                  { id: "ncf", header: "NCF", sort: (r) => r.ncfNo, cell: (r) => <span className="font-mono text-xs">{r.ncfNo}</span> },
                  { id: "sent", header: "Sent", sort: (r) => r.sentDate, cell: (r) => <span className="nums">{r.sentDate}</span> },
                  { id: "reply", header: "Reply", sort: (r) => r.replyDate, cell: (r) => <span className="nums">{r.replyDate ?? "–"}</span> },
                  { id: "days", header: "Working days", align: "right", sort: (r) => r.workingDays, cell: (r) => <span className="nums">{r.workingDays ?? "–"}</span> },
                  { id: "pts", header: "Result", sort: (r) => r.points, filter: (r) => replyText(r, top), cell: (r) => <ReplyResult line={r} top={top} /> },
                  { id: "note", header: "Note", wrap: true, cell: (r) => <span className="text-muted-foreground">{r.reason ?? ""}</span> },
                ]} />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="price">
          <Card>
            <CardContent className="space-y-3">
              <DataTable dense rows={parts.prices} rowKey={(l) => `${l.poNo}-${l.lineNo}`} label="Price lines" empty="No PO line in the period."
                search={(l) => `${l.poNo} ${l.itemCode} ${l.itemName ?? ""}`} searchPlaceholder="Search PO or item"
                columns={[
                  { id: "po", header: "PO / line · date", sort: (l) => l.poDate, cell: (l) => <span className="leading-tight"><span className="font-mono text-xs">{l.poNo}/{l.lineNo}</span><span className="nums block text-xs text-muted-foreground">{l.poDate}</span></span> },
                  { id: "item", header: "Item", sort: (l) => l.itemCode, filter: itemFilter, cell: (l) => <ItemCell code={l.itemCode} name={l.itemName} uom={l.uom} /> },
                  { id: "unit", header: "Unit price", align: "right", sort: (l) => l.unitPrice ?? null, cell: (l) => <span className="nums leading-tight">{l.unitPrice === undefined ? "–" : fmt(l.unitPrice)}{l.currency && <span className="block text-xs text-muted-foreground" title="The unit price is in IDR, at the amount SAP gives">{l.currency}{l.sapRate ? ` · SAP rate ${fmt(l.sapRate)}` : ""}</span>}</span> },
                  { id: "median", header: "vs median", align: "right", sort: (l) => l.diffFromMedianPct ?? null, cell: (l) => <span className="nums leading-tight"><span className={l.status === "non_standard" ? "font-medium text-tone-warn" : ""}>{pct(l.diffFromMedianPct)}</span>{l.medianPrice !== undefined && <span className="block text-xs text-muted-foreground">median {fmt(l.medianPrice)}</span>}</span> },
                  { id: "base", header: "Base price", secondary: true, align: "right", sort: (l) => l.basePrice ?? null, cell: (l) => l.noBase ? <span className="text-xs text-muted-foreground" title={l.baseNote}>None before: full points</span> : l.baseMonth ? <span className="nums" title={`Average of ${l.baseLines} standard lines`}>{fmt(l.basePrice!)} <span className="text-xs text-muted-foreground">{monthLabel(l.baseMonth)}</span></span> : <span className="text-muted-foreground">–</span> },
                  { id: "change", header: "Change / allowed", align: "right", sort: (l) => l.changePct ?? null, cell: (l) => <span className="nums leading-tight">{pct(l.changePct)}<span className="block text-xs text-muted-foreground">{l.allowancePct === undefined ? "" : `allowed ${fmt(l.allowancePct)}%`}</span></span> },
                  { id: "result", header: "Result", sort: (l) => (l.status === "counted" ? l.points ?? 0 : -1), filter: (l) => priceText(l, st.price.points), cell: (l) => <PriceResult line={l} points={st.price.points} /> },
                  { id: "review", header: "Review", sort: (l) => (l.exclusion ? 1 : 0), filter: reviewTags, cell: reviewCell },
                ]} rowClassName={(l) => (l.exclusion ? "opacity-60" : "")} />
              <p className="text-xs text-muted-foreground">
                Base price = average of the item's standard lines (all suppliers) in the nearest earlier month, up to {st.price.baseLookbackMonths} months back; allowance = {fmt(st.price.allowancePctPerMonth)}% per month back.
                Points per line as set in Settings: above the allowance {st.price.points.above}, within {st.price.points.within}, cheaper {st.price.points.cheaper}. Hover a grey or amber result for the reason.
              </p>
              <Legend items={[...priceLegend(st.price), ...lineReviewLegend()]} />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ReasonDialog open={excluding !== null} onOpenChange={(v) => { if (!v) setExcluding(null); }} title="Exclude the line" confirm="Exclude"
        description={excluding && `${lineName(excluding)} (${excluding.itemCode}) leaves the ${excluding.metric === "delivery" ? "Delivery" : "Price"} score. The exclusion and its reason are kept with the run and in the audit trail.`}
        label="Reason (kept with the run and in the audit trail)"
        onConfirm={(reason) => act({ action: "exclude", lineId: excluding!.id, reason }, `${lineName(excluding!)} excluded; the scores are recomputed.`)} />
      <ReasonDialog open={marking !== null} onOpenChange={(v) => { if (!v) setMarking(null); }} title="Mark as a real price change" confirm="Mark and score"
        description={marking?.ifReal && `${lineName(marking)} will be scored against its base price ${fmt(marking.ifReal.basePrice)} (${marking.ifReal.baseMonth}): change ${fmt(marking.ifReal.changePct)}%, allowance ${fmt(marking.ifReal.allowancePct)}%, ${marking.ifReal.points} points.`}
        label="Why is this a real price change?"
        onConfirm={(reason) => act({ action: "realPriceChange", lineId: marking!.id, on: true, reason }, `${lineName(marking!)} marked as a real price change and scored.`)} />
      <ReasonDialog open={clearing !== null} onOpenChange={(v) => { if (!v) setClearing(null); }} title="Clear the flag" confirm="Clear flag"
        description={clearing && `${clearing.ruleName ?? "Flag"}: ${clearing.condition ?? ""}.${clearing.holds ? " The supplier gets its total and grade again." : ""}`}
        label="Why is it cleared?"
        onConfirm={(note) => act({ action: "clearFlag", flagId: clearing!.id, note }, "Flag cleared; the scores are recomputed.")} />
      <ReasonDialog open={noting} onOpenChange={setNoting} title={`Add a note on ${s.name}`} confirm="Add note" label="Note"
        onConfirm={(note) => act({ action: "addNote", runId, supplierId: s.supplierId, note }, "Note added.")} />
    </>
  );
}

/**
 * "Download PDF": lays the page out at A4 width first, so the charts measure themselves for paper,
 * then opens the browser's print window (Save as PDF). No PDF library (SPEC Q-40).
 */
function printPdf() {
  const html = document.documentElement;
  html.classList.add("printing");
  window.dispatchEvent(new Event("resize"));
  window.setTimeout(() => {
    window.print();
    html.classList.remove("printing");
    window.dispatchEvent(new Event("resize"));
  }, 400);
}

/** The receipts behind one Delivery line: what came in, when, and what counted by the due date. */
/** The deliveries behind a line under "Due vs actual date": MRReg arrivals, P1 departures or GRPO receipts. */
function Deliveries({ line }: { line: DeliveryLine }) {
  const rows = line.deliveries ?? [];
  if (rows.length === 0) return <p className="text-xs text-muted-foreground">Nothing has come yet ({line.actualBasis}).</p>;
  return (
    <div className="space-y-2">
      <table className="text-xs" aria-label={`Deliveries of PO ${line.poNo}/${line.lineNo}`}>
        <thead className="text-muted-foreground">
          <tr><th className="pr-6 text-left font-medium">Document</th><th className="pr-6 text-left font-medium">Date</th><th className="text-right font-medium">Quantity</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.doc}-${i}`}>
              <td className="pr-6 font-mono">{r.doc || "–"}</td>
              <td className={`nums pr-6 ${line.dueDate && r.date && r.date > line.dueDate ? "text-tone-bad" : ""}`}>{r.date ?? "no date"}</td>
              <td className="nums text-right">{r.qty === null ? "whole line" : fmt(r.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">{line.actualBasis}. Due {line.dueDate ?? "–"} ({line.dueBasis}); a date in red is after it. The line came when {fmt(line.qtyOrdered)} × the completeness % in Settings was reached{line.actualDate ? `: ${line.actualDate}` : ""}.</p>
    </div>
  );
}

function Receipts({ line }: { line: DeliveryLine }) {
  if (!line.receipts) return <p className="text-xs text-muted-foreground">This run was made before receipts were kept with each line. A new run shows them.</p>;
  if (line.receipts.length === 0) return <p className="text-xs text-muted-foreground">No receipt (GRPO) yet.</p>;
  const cutoff = line.dueDate;
  return (
    <div className="space-y-2">
      <table className="text-xs" aria-label={`Receipts of PO ${line.poNo}/${line.lineNo}`}>
        <thead className="text-muted-foreground">
          <tr><th className="pr-6 text-left font-medium">GRPO / line</th><th className="pr-6 text-left font-medium">Date</th><th className="pr-6 text-right font-medium">Received</th><th className="pr-6 text-right font-medium">Returned</th><th className="text-right font-medium">Good</th></tr>
        </thead>
        <tbody>
          {line.receipts.map((r, i) => (
            <tr key={`${r.grpoNo ?? ""}-${i}`}>
              <td className="pr-6 font-mono">{r.grpoNo ?? "–"}</td>
              <td className={`nums pr-6 ${cutoff && r.date > cutoff ? "text-tone-bad" : ""}`}>{r.date}</td>
              <td className="nums pr-6 text-right">{r.qty === undefined ? "–" : fmt(r.qty)}</td>
              <td className="nums pr-6 text-right">{r.returnedQty ? fmt(r.returnedQty) : "–"}</td>
              <td className="nums text-right">{fmt(r.goodQty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">Due {line.dueDate ?? "–"}; a date in red is after the due date (the tolerance in Settings still applies). Good = received minus returned.</p>
    </div>
  );
}

/** One score: the number in ink, its state as a pill, and a thin bar in the state's colour. */
function ScoreTile({ label, icon, value, prev, st, sub, reason }: { label: string; icon: ReactNode; value: number | null; prev: { period: string; value: number | null } | null; st: RunSettings; sub: string; reason: string }) {
  const tone = scoreTone(value, st.gradeBands);
  return (
    <Card data-score={label}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{label}</span>
          <span className="[&_svg]:size-4">{icon}</span>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="nums text-2xl font-semibold tracking-tight md:text-3xl">{value === null ? "n/a" : fmt(value, 1)}</span>
          <Pill tone={tone}>{value === null ? "No score" : TONE_WORD[tone]}</Pill>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          {value !== null && <div className={`h-full rounded-full ${TONE_BAR[tone]}`} style={{ width: `${Math.max(2, value)}%` }} />}
        </div>
        <p className="text-xs text-muted-foreground">{value === null ? reason : sub}</p>
        {prev && <p className="nums text-xs text-muted-foreground">{prev.period}: {prev.value === null ? "n/a" : fmt(prev.value, 1)}{value !== null && prev.value !== null && <Change now={value} before={prev.value} />}</p>}
      </CardContent>
    </Card>
  );
}

/** The change from the period before, in points: green up, red down. */
function Change({ now, before }: { now: number; before: number }) {
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return <span> · no change</span>;
  return <span className={d > 0 ? "text-tone-good" : "text-tone-bad"}> · {d > 0 ? "+" : ""}{fmt(d, 1)}</span>;
}

/** The total and grade of the period before (slice 9, SPEC 3.11); its locked version when there is one. */
function PreviousResult({ prev, total }: { prev: Previous | null; total: number | null }) {
  return (
    <div className="space-y-1 text-sm" data-testid="previous">
      <div className="text-muted-foreground">Period before</div>
      {prev === null ? <div className="text-muted-foreground">No earlier run</div> : (
        <div className="flex flex-wrap items-center gap-2">
          <GradePill grade={prev.grade} title={prev.action ?? undefined} />
          <span className="nums font-medium">{prev.total === null ? "n/a" : fmt(prev.total, 1)}</span>
          {total !== null && prev.total !== null && <span className="nums text-xs"><Change now={total} before={prev.total} /></span>}
          <span className="text-xs text-muted-foreground">{prev.period} v{prev.version}{prev.status === "locked" ? "" : ` (${prev.status})`}{prev.inScope ? "" : " · not in scope"}</span>
        </div>
      )}
    </div>
  );
}

/** Flags: what a reviewer should look at first, each in the colour of its state. */
function Attention({ s, late, replies, prices }: { s: SupplierRow; late: number; replies: ReplyLine[]; prices: PriceLine[] }) {
  const open = replies.filter((r) => r.status !== "counted").length;
  const noReply = replies.filter((r) => r.status === "counted" && r.points === 0).length;
  const items: { tone: Tone; icon: ReactNode; text: string }[] = [];
  if (late) items.push({ tone: "bad", icon: <CircleX />, text: `${late} Delivery line${late === 1 ? "" : "s"} late or short (less than full points)` });
  if (noReply) items.push({ tone: "bad", icon: <MessageSquareReply />, text: `${noReply} NCF${noReply === 1 ? "" : "s"} with no or a slow reply (0 points)` });
  if (s.priceNonStandard) items.push({ tone: "warn", icon: <Flag />, text: `${s.priceNonStandard} non-standard price line${s.priceNonStandard === 1 ? "" : "s"} on the review list` });
  const above = prices.filter((p) => p.status === "counted" && (p.changePct ?? 0) > (p.allowancePct ?? 0)).length;
  if (above) items.push({ tone: "warn", icon: <Tag />, text: `${above} price line${above === 1 ? "" : "s"} above the allowance` });
  if (s.deliveryWaiting) items.push({ tone: "neutral", icon: <Clock />, text: `${s.deliveryWaiting} Delivery line${s.deliveryWaiting === 1 ? "" : "s"} not counted yet` });
  if (open) items.push({ tone: "neutral", icon: <Clock />, text: `${open} NCF${open === 1 ? "" : "s"} still open` });
  for (const [m, reason] of Object.entries(s.naReasons ?? {})) items.push({ tone: "neutral", icon: <TriangleAlert />, text: `${m[0]!.toUpperCase()}${m.slice(1)} n/a: ${reason}` });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Needs attention</CardTitle>
        <CardDescription>Red first, then amber, then grey.</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <Pill tone="good" icon={<CircleCheck />}>Nothing needs attention</Pill>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((i, n) => (
              <li key={n} className="flex items-start gap-2 text-sm">
                <Pill tone={i.tone} icon={i.icon} className="mt-0.5 px-1.5"><span className="sr-only">{TONE_WORD[i.tone]}</span></Pill>
                <span>{i.text}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ScopeFacts({ s, st, rule }: { s: SupplierRow; st: RunSettings; rule: Rule }) {
  const tests = [
    st.scope.poValue.on && { label: `PO value ≥ ${rp(st.scope.poValue.minIdr)}`, value: rp(s.poValue), pass: s.poValue >= st.scope.poValue.minIdr },
    st.scope.grpoLines.on && { label: `Receipt lines ≥ ${st.scope.grpoLines.min}`, value: s.grpoLines.toLocaleString("id-ID"), pass: s.grpoLines >= st.scope.grpoLines.min },
  ].filter((t): t is { label: string; value: string; pass: boolean } => !!t);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scope</CardTitle>
        <CardDescription>This run uses {rule}: {rule === "AND" ? "both tests" : "either test"}.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {tests.map((t) => (
          <div key={t.label} className="flex items-center justify-between gap-3 text-sm">
            <div>
              <div className="text-muted-foreground">{t.label}</div>
              <div className="nums font-medium">{t.value}</div>
            </div>
            <Pill tone={t.pass ? "good" : "bad"} icon={t.pass ? <CircleCheck /> : <CircleX />}>{t.pass ? "Pass" : "Fail"}</Pill>
          </div>
        ))}
        {!s.groupScored && <Pill tone="neutral">Vendor group with Score off</Pill>}
        {s.reason && !s.inScope && <p className="text-sm text-muted-foreground">{s.reason}</p>}
      </CardContent>
    </Card>
  );
}

/** Dark tooltip with white text (chart rule). */
function InkTooltip({ active, payload, render }: { active?: boolean; payload?: { payload: Record<string, unknown> }[]; render: (row: Record<string, unknown>) => ReactNode }) {
  if (!active || !payload?.length) return null;
  return <div className="rounded-md bg-foreground px-3 py-2 text-xs text-background shadow-lg">{render(payload[0]!.payload)}</div>;
}

/** Single series, one colour (chart rule): share of counted lines on time per due month. */
function DeliveryChart({ lines }: { lines: DeliveryLine[] }) {
  const rows = useMemo(() => {
    const m = new Map<string, { on: number; n: number }>();
    for (const l of lines) {
      if (l.status !== "counted" || !l.dueDate) continue;
      const k = l.dueDate.slice(0, 7);
      const r = m.get(k) ?? { on: 0, n: 0 };
      r.n++; if (l.points === 1) r.on++;
      m.set(k, r);
    }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([k, r]) => ({ month: monthLabel(k), pct: Math.round((r.on / r.n) * 1000) / 10, on: r.on, n: r.n }));
  }, [lines]);
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No counted Delivery line yet.</p>;
  const config = { pct: { label: "On time", color: "var(--chart-1)" } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-56 w-full">
      <BarChart data={rows} margin={{ left: 0, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: "#64748b", fontSize: 12 }} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} width={40} tick={{ fill: "#64748b", fontSize: 12 }} />
        <ChartTooltip cursor={{ fill: "var(--muted)" }} content={<InkTooltip render={(r) => <><div className="font-medium">{String(r.month)}</div><div>{String(r.on)} of {String(r.n)} lines on time ({fmt(Number(r.pct), 1)}%)</div></>} />} />
        <Bar dataKey="pct" fill="var(--color-pct)" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
      </BarChart>
    </ChartContainer>
  );
}

/** Categories coloured by what they mean: cheaper and within good, above red, non-standard amber, not scored grey. */
function PriceChart({ prices, st }: { prices: PriceLine[]; st: RunSettings }) {
  const p = st.price.points;
  const cats = [
    { key: "cheaper", label: "Cheaper", color: "var(--chart-1)", n: prices.filter((l) => l.status === "counted" && (l.changePct ?? 0) < 0).length },
    { key: "within", label: "Within", color: "var(--chart-2)", n: prices.filter((l) => l.status === "counted" && (l.changePct ?? 0) >= 0 && l.points !== p.above).length },
    { key: "above", label: "Above", color: "var(--chart-4)", n: prices.filter((l) => l.status === "counted" && l.points === p.above && (l.changePct ?? 0) >= 0).length },
    { key: "nonStandard", label: "Non-standard", color: "var(--chart-3)", n: prices.filter((l) => l.status === "non_standard").length },
    { key: "notScored", label: "Not scored", color: "var(--chart-5)", n: prices.filter((l) => l.status === "not_scored").length },
  ];
  if (prices.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No IDR PO line in the period.</p>;
  const config = Object.fromEntries(cats.map((c) => [c.key, { label: c.label, color: c.color }])) satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-48 w-full">
      <BarChart data={cats} layout="vertical" margin={{ left: 8, right: 24 }}>
        <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
        <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "#64748b", fontSize: 12 }} />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={92} tick={{ fill: "#64748b", fontSize: 12 }} />
        <ChartTooltip cursor={{ fill: "var(--muted)" }} content={<InkTooltip render={(r) => <>{String(r.label)}: {String(r.n)} line{r.n === 1 ? "" : "s"}</>} />} />
        <Bar dataKey="n" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
          {cats.map((c) => <Cell key={c.key} fill={c.color} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
