// Runs and scope (F-03; REQ-008; later F-04 to F-08). The evaluator starts a draft run for a period
// with approved settings; the screen shows the AND / OR comparison side by side (SPEC 3.3), the
// suppliers only OR adds, the in-scope list, the out-of-scope list with reasons, and data issues.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Download, Lock, Pencil, Play, Send } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "../api";
import { can, type Role } from "../../api/_lib/permissions";
import { Message, PageHeader, num, when } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Rule = "AND" | "OR";
type Status = "draft" | "submitted" | "locked";
interface RunListItem { id: number; period: string; periodId: number; version: number; status: Status; scopeRule: Rule; suppliers: number; createdAt: string; createdBy: string }
interface PeriodItem { id: number; code: string; hasApprovedSettings: boolean }
interface Side { suppliers: number; poValue: number; poValuePct: number | null }
interface SupplierRow {
  supplierId: number; vendorCode: string; name: string; groupCode: string; groupName: string;
  poValue: number; grpoLines: number; inAnd: boolean; inOr: boolean; inScope: boolean; reason: string | null; groupScored: boolean;
  delivery: number | null; quality: number | null; responsiveness: number | null; price: number | null; priceNonStandard: number;
  deliveryCounted: number; deliveryWaiting: number; naReasons: Record<string, string>;
}
/** One line result of the drill-down (slice 5: Delivery). */
interface DeliveryLine {
  metric: string; status: "counted" | "not_counted_yet"; points: number | null;
  poNo: string; lineNo: number; itemCode: string; poDate: string; requiredDate: string | null;
  leadTimeDays: number | null; leadTimeSource: string; dueDate: string | null;
  qtyOrdered: number; qtyByDue: number | null; pctByDue: number | null; reason?: string;
  vendorCode?: string; name?: string;
}
interface QualityLine { itemCode: string; grpoQty: number; returnQty: number; receivedQty: number; rejectPct: number; pos: number; ncfNos: string[]; supplierRatePct: number }
interface ReplyLine { status: string; points: number | null; ncfNo: string; sentDate: string; replyDate: string | null; workingDays: number | null; reason?: string }
/** One Price line (slice 7): scored against a base, not scored with a reason, or non-standard. */
interface PriceLine {
  status: "counted" | "not_scored" | "non_standard"; points: number | null;
  itemCode: string; uom: string; poNo: string; lineNo: number; poDate: string; qty: number;
  unitPrice?: number; medianPrice?: number; diffFromMedianPct?: number;
  baseMonth?: string; monthsBack?: number; basePrice?: number; baseLines?: number; changePct?: number; allowancePct?: number;
  reason?: string; why?: string; vendorCode?: string; name?: string;
}
interface Estimate { itemCode: string | null; poCount: number; medianDays: number; roundedDays: number }

const SOURCE_LABELS: Record<string, string> = {
  agreed_item: "agreed (item)", agreed_supplier: "agreed (supplier)", estimate_item: "estimate (item)",
  estimate_supplier: "estimate (supplier)", none: "none",
};
const score = (v: number | null) => (v === null ? "n/a" : (Math.round(v * 10) / 10).toLocaleString("id-ID"));

interface RunDetail {
  run: {
    id: number; period: string; version: number; status: Status; jobStatus: string; scopeRule: Rule; settingSetId: number;
    dataCutoff: string | null; createdAt: string; createdBy: string;
    settings: {
      approvedBy: string | null; approvedAt: string | null; scope: { poValue: { on: boolean; minIdr: number }; grpoLines: { on: boolean; min: number } };
      price: { nonStandardPct: number; minStandardPurchasesMoreThan: number; baseLookbackMonths: number; allowancePctPerMonth: number }; priceFormula: string | null;
    };
  };
  comparison: { totalPoValue: number; and: Side; or: Side };
  suppliers: SupplierRow[];
  hiddenSuppliers: number;
  issues: { type: string; table: string | null; entityId: number | null; message: string }[];
}

const rp = (v: number) => `Rp ${num(Math.round(v))}`;

function RunStatusBadge({ status }: { status: Status }) {
  if (status === "locked") return <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700"><Lock /> Approved and locked</Badge>;
  if (status === "submitted") return <Badge variant="outline" className="border-sky-200 bg-sky-50 text-sky-800"><Send /> Submitted</Badge>;
  return <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800"><Pencil /> Draft</Badge>;
}

/** A CSV file that opens in Excel (semicolons and decimal commas, for Indonesian Excel). */
function saveCsv(fileName: string, header: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => {
    const s = typeof v === "number" ? String(v).replace(".", ",") : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(";"), ...rows.map((r) => r.map(cell).join(";"))];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
}

/** The out-of-scope list for Excel. */
function downloadCsv(name: string, rows: SupplierRow[], rule: Rule) {
  saveCsv(`${name}_out_of_scope_${rule}.csv`,
    ["vendor_code", "name", "vendor_group", "po_value_idr", "grpo_lines", "in_scope_and", "in_scope_or", "reason"],
    rows.map((r) => [r.vendorCode, r.name, r.groupName, Math.round(r.poValue), r.grpoLines, r.inAnd ? "yes" : "no", r.inOr ? "yes" : "no", r.reason ?? ""]));
}

/** The non-standard price review list for Excel. */
function downloadNonStandard(name: string, lines: PriceLine[]) {
  saveCsv(`${name}_non_standard_prices.csv`,
    ["vendor_code", "name", "po_no", "line_no", "po_date", "item_code", "uom", "qty", "unit_price", "item_median", "diff_from_median_pct"],
    lines.map((l) => [l.vendorCode ?? "", l.name ?? "", l.poNo, l.lineNo, l.poDate, l.itemCode, l.uom, l.qty, l.unitPrice ?? "", l.medianPrice ?? "", l.diffFromMedianPct ?? ""]));
}

export function RunScreen({ role }: { role: Role }) {
  const mayRun = can(role, "runs.create");
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [periods, setPeriods] = useState<PeriodItem[]>([]);
  const [periodId, setPeriodId] = useState<string>("");
  const [runId, setRunId] = useState<number | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [openSupplier, setOpenSupplier] = useState<SupplierRow | null>(null);
  const [waiting, setWaiting] = useState<DeliveryLine[] | null>(null);
  const [nonStandard, setNonStandard] = useState<PriceLine[] | null>(null);

  async function loadList(select?: number) {
    const r = await api<{ runs: RunListItem[]; periods: PeriodItem[] }>("/api/runs");
    setRuns(r.runs);
    setPeriods(r.periods);
    setPeriodId((p) => p || String(r.periods.find((x) => x.hasApprovedSettings)?.id ?? ""));
    setRunId(select ?? runId ?? r.runs[0]?.id ?? null);
  }
  useEffect(() => { loadList().catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (runId === null) { setDetail(null); return; }
    setWaiting(null);
    setNonStandard(null);
    api<RunDetail>(`/api/runs?run=${runId}`).then(setDetail).catch((e) => setError(e.message));
  }, [runId]);

  async function startRun() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await api<{ runId: number }>("/api/runs", { method: "POST", body: { action: "create", periodId: Number(periodId) } });
      await loadList(r.runId);
      setNotice("Run finished: scope and the four scores (Delivery, Quality, Responsiveness, Price) are computed. Total and grade follow in the next release.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setRule(rule: Rule) {
    if (!detail || detail.run.scopeRule === rule) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api("/api/runs", { method: "POST", body: { action: "setScopeRule", runId: detail.run.id, rule } });
      setDetail(await api<RunDetail>(`/api/runs?run=${detail.run.id}`));
      await loadList(detail.run.id);
      setNotice(`Scope rule set to ${rule}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const lists = useMemo(() => {
    const s = detail?.suppliers ?? [];
    return {
      onlyOr: s.filter((x) => x.inOr && !x.inAnd),
      inScope: s.filter((x) => x.inScope),
      out: s.filter((x) => !x.inScope),
      waitingCount: s.reduce((n, x) => n + (x.deliveryWaiting ?? 0), 0),
      nonStandardCount: s.reduce((n, x) => n + (x.priceNonStandard ?? 0), 0),
    };
  }, [detail]);

  const periodChoice = periods.find((p) => String(p.id) === periodId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Runs and scope"
        description="A run scores one period with its approved settings. Scope decides which suppliers get a score: PO value and receipt lines, combined with AND or OR."
        actions={mayRun && (
          <>
            <Select value={periodId} onValueChange={setPeriodId}>
              <SelectTrigger aria-label="Period to run" className="w-48"><SelectValue placeholder="Choose a period" /></SelectTrigger>
              <SelectContent>
                {periods.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)} disabled={!p.hasApprovedSettings}>
                    {p.code}{p.hasApprovedSettings ? "" : " (settings not approved)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button disabled={busy || !periodChoice?.hasApprovedSettings} onClick={() => void startRun()}><Play /> {busy ? "Running…" : "Run"}</Button>
          </>
        )}
      />
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>
      {mayRun && periods.length > 0 && !periods.some((p) => p.hasApprovedSettings) && (
        <p className="text-sm text-muted-foreground">No period has approved settings yet. The Div. Head approves them in Settings; then a run can start.</p>
      )}

      {runs.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No runs yet</CardTitle>
            <CardDescription>{mayRun ? "Choose a period with approved settings and press Run." : "The evaluator has not run a period yet."}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="run-select">Run</Label>
              <Select value={runId === null ? "" : String(runId)} onValueChange={(v) => setRunId(Number(v))}>
                <SelectTrigger id="run-select" aria-label="Run" className="w-64"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>
                  {runs.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>{r.period} · version {r.version} · {r.status === "draft" ? "Draft" : r.status === "locked" ? "Locked" : "Submitted"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {detail && (
              <>
                <div className="space-y-1.5"><div className="text-sm font-medium">Status</div><RunStatusBadge status={detail.run.status} /></div>
                <div className="space-y-0.5 text-sm">
                  <div className="font-medium">Run by {detail.run.createdBy}, {when(detail.run.createdAt)}</div>
                  <div className="text-muted-foreground">
                    Settings #{detail.run.settingSetId}, approved by {detail.run.settings.approvedBy ?? "?"}
                    {detail.run.settings.approvedAt ? `, ${when(detail.run.settings.approvedAt)}` : ""}
                  </div>
                </div>
                <div className="ml-auto space-y-1.5">
                  <div className="text-sm font-medium" id="rule-label">Scope rule</div>
                  <div className="inline-flex rounded-md border p-0.5" role="group" aria-labelledby="rule-label">
                    {(["AND", "OR"] as const).map((r) => (
                      <Button key={r} size="sm" variant={detail.run.scopeRule === r ? "default" : "ghost"} aria-pressed={detail.run.scopeRule === r}
                        disabled={busy || !mayRun || detail.run.status !== "draft"} onClick={() => void setRule(r)} className="w-16">
                        {r}
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {detail && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {(["AND", "OR"] as const).map((r) => {
              const side = r === "AND" ? detail.comparison.and : detail.comparison.or;
              const chosen = detail.run.scopeRule === r;
              const s = detail.run.settings.scope;
              const tests = [s.poValue.on && `PO value ≥ ${rp(s.poValue.minIdr)}`, s.grpoLines.on && `receipt lines ≥ ${s.grpoLines.min}`].filter(Boolean);
              return (
                <Card key={r} className={chosen ? "ring-2 ring-primary" : ""} data-rule={r}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      {r === "AND" ? "AND: both tests" : "OR: either test"}
                      {chosen && <Badge>Used for this run</Badge>}
                    </CardTitle>
                    <CardDescription>{tests.join(r === "AND" ? " and " : " or ")}</CardDescription>
                  </CardHeader>
                  <CardContent className="grid grid-cols-3 gap-4">
                    <Stat label="Suppliers in scope" value={num(side.suppliers)} />
                    <Stat label="PO value covered" value={side.poValuePct === null ? "–" : `${side.poValuePct.toLocaleString("id-ID")}%`} sub={rp(side.poValue)} />
                    <Stat label="Grade counts" value="–" sub="after scoring (later release)" />
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            PO value covered is measured against {rp(detail.comparison.totalPoValue)}: IDR POs dated in {detail.run.period}, of suppliers in vendor groups with Score on.
            {detail.hiddenSuppliers > 0 && ` ${detail.hiddenSuppliers} suppliers of groups with Show off are counted but not listed.`}
          </p>

          <Tabs defaultValue="in" onValueChange={(v) => {
            if (v === "waiting" && waiting === null) {
              api<{ lines: DeliveryLine[] }>(`/api/runs?run=${detail.run.id}&lines=not_counted_yet`).then((r) => setWaiting(r.lines)).catch((e) => setError(e.message));
            }
            if (v === "nonStandard" && nonStandard === null) {
              api<{ lines: PriceLine[] }>(`/api/runs?run=${detail.run.id}&lines=non_standard`).then((r) => setNonStandard(r.lines)).catch((e) => setError(e.message));
            }
          }}>
            <TabsList className="flex h-auto flex-wrap">
              <TabsTrigger value="in">In scope ({lists.inScope.length})</TabsTrigger>
              <TabsTrigger value="onlyOr">Only OR adds ({lists.onlyOr.length})</TabsTrigger>
              <TabsTrigger value="out">Out of scope ({lists.out.length})</TabsTrigger>
              <TabsTrigger value="waiting">Not counted yet ({num(lists.waitingCount)})</TabsTrigger>
              <TabsTrigger value="nonStandard">Non-standard prices ({num(lists.nonStandardCount)})</TabsTrigger>
              <TabsTrigger value="issues">Data issues ({detail.issues.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="onlyOr">
              <SupplierTable onOpen={setOpenSupplier} rows={lists.onlyOr} empty="OR adds no supplier to AND." caption="Suppliers that pass one test but not both: in scope under OR only." />
            </TabsContent>
            <TabsContent value="in">
              <SupplierTable onOpen={setOpenSupplier} rows={lists.inScope} empty="No supplier is in scope under this rule." caption={`In scope under ${detail.run.scopeRule}.`} />
            </TabsContent>
            <TabsContent value="out">
              <SupplierTable onOpen={setOpenSupplier} rows={lists.out} empty="Every listed supplier is in scope." caption={`Not scored under ${detail.run.scopeRule}, with the reason.`}
                action={<Button variant="outline" size="sm" disabled={lists.out.length === 0} onClick={() => downloadCsv(`${detail.run.period}_v${detail.run.version}`, lists.out, detail.run.scopeRule)}><Download /> Download for Excel</Button>} />
            </TabsContent>
            <TabsContent value="waiting">
              <Card>
                <CardHeader>
                  <CardTitle>Lines not counted yet</CardTitle>
                  <CardDescription>
                    PO lines due in the period that do not count for Delivery yet: no GRPO, the PO is not Closed, or there is no due date (SPEC 3.4). Run again after loading new data.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {waiting === null ? <p className="text-sm text-muted-foreground">Loading…</p> : waiting.length === 0 ? <p className="text-sm text-muted-foreground">Every line due in the period is counted.</p> : (
                    <LineTable lines={waiting} withSupplier />
                  )}
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="nonStandard">
              <Card>
                <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1.5">
                    <CardTitle>Non-standard price review list</CardTitle>
                    <CardDescription>
                      PO lines in the period with a unit price more than {detail.run.settings.price.nonStandardPct}% above or below the item median (item + UoM, all suppliers,
                      {" "}the period and the {detail.run.settings.price.baseLookbackMonths} months before). They are not scored. Flagging a real price change and excluding lines come in the next release.
                    </CardDescription>
                  </div>
                  <Button variant="outline" size="sm" disabled={!nonStandard?.length} onClick={() => downloadNonStandard(`${detail.run.period}_v${detail.run.version}`, nonStandard ?? [])}><Download /> Download for Excel</Button>
                </CardHeader>
                <CardContent>
                  {nonStandard === null ? <p className="text-sm text-muted-foreground">Loading…</p> : nonStandard.length === 0 ? <p className="text-sm text-muted-foreground">No non-standard price in this run.</p> : (
                    <PriceTable lines={nonStandard} withSupplier />
                  )}
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="issues">
              <Card>
                <CardHeader>
                  <CardTitle>Data issues</CardTitle>
                  <CardDescription>Data the run could not use. Fix the source and run again.</CardDescription>
                </CardHeader>
                <CardContent>
                  {detail.issues.length === 0 ? <p className="text-sm text-muted-foreground">No data issues.</p> : (
                    <ul className="list-disc space-y-1 pl-5 text-sm">{detail.issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
      {openSupplier && detail && <SupplierDialog runId={detail.run.id} supplier={openSupplier} priceRules={detail.run.settings.price} onClose={() => setOpenSupplier(null)} />}
    </div>
  );
}

/** Drill-down: one supplier's lines per score, and the lead-time estimates the run used. */
function SupplierDialog({ runId, supplier, priceRules, onClose }: { runId: number; supplier: SupplierRow; priceRules: RunDetail["run"]["settings"]["price"]; onClose: () => void }) {
  type Line = DeliveryLine & QualityLine & ReplyLine;
  const [data, setData] = useState<{ lines: Line[]; estimates: Estimate[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ lines: Line[]; estimates: Estimate[] }>(`/api/runs?run=${runId}&supplier=${supplier.supplierId}`).then(setData).catch((e) => setError(e.message));
  }, [runId, supplier.supplierId]);
  const delivery = data?.lines.filter((l) => l.metric === "delivery") ?? [];
  const quality = data?.lines.filter((l) => l.metric === "quality") ?? [];
  const replies = data?.lines.filter((l) => l.metric === "responsiveness") ?? [];
  const prices = (data?.lines.filter((l) => l.metric === "price") ?? []) as unknown as PriceLine[];
  const priceCounted = prices.filter((p) => p.status === "counted");
  const good = delivery.filter((l) => l.points === 1).length;
  const na = (metric: string) => supplier.naReasons[metric] ?? (supplier.inOr ? "" : "Not in scope");
  const repliesScored = replies.filter((r) => r.status === "counted");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{supplier.name} <span className="font-mono text-sm font-normal text-muted-foreground">{supplier.vendorCode}</span></DialogTitle>
          <DialogDescription>{supplier.groupName} · PO value {rp(supplier.poValue)} · {num(supplier.grpoLines)} receipt lines</DialogDescription>
        </DialogHeader>
        <Message kind="error">{error}</Message>
        <div className="grid gap-4 sm:grid-cols-4">
          <Stat label="Delivery" value={score(supplier.delivery)}
            sub={supplier.delivery === null ? na("delivery") : `${good} of ${supplier.deliveryCounted} lines on time and complete${supplier.deliveryWaiting ? `; ${supplier.deliveryWaiting} not counted yet` : ""}`} />
          <Stat label="Quality" value={score(supplier.quality)}
            sub={supplier.quality === null ? na("quality") : quality.length ? `weighted reject rate ${num(quality[0].supplierRatePct)}%` : "goods received, no NCF"} />
          <Stat label="Responsiveness" value={score(supplier.responsiveness)}
            sub={supplier.responsiveness === null ? na("responsiveness") : replies.length ? `${repliesScored.reduce((n, r) => n + (r.points ?? 0), 0)} points over ${repliesScored.length} NCFs` : "goods received, no NCF"} />
          <Stat label="Price" value={score(supplier.price)}
            sub={supplier.price === null ? na("price") : `${priceCounted.reduce((n, p) => n + (p.points ?? 0), 0)} points over ${priceCounted.length} lines${supplier.priceNonStandard ? `; ${supplier.priceNonStandard} non-standard` : ""}`} />
        </div>
        {data === null ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <Tabs defaultValue="delivery">
            <TabsList>
              <TabsTrigger value="delivery">Delivery ({delivery.length})</TabsTrigger>
              <TabsTrigger value="quality">Quality ({quality.length})</TabsTrigger>
              <TabsTrigger value="responsiveness">Responsiveness ({replies.length})</TabsTrigger>
              <TabsTrigger value="price">Price ({prices.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="delivery" className="space-y-3">
              {data.estimates.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Lead-time estimates used: </span>
                  {data.estimates.map((e) => `${e.itemCode ?? "all items"}: median ${num(e.medianDays)} days over ${e.poCount} POs → ${e.roundedDays} days`).join(" · ")}
                </p>
              )}
              {delivery.length === 0 ? <p className="text-sm text-muted-foreground">No Delivery lines for this supplier in this run.</p> : <LineTable lines={delivery} />}
            </TabsContent>
            <TabsContent value="quality">
              {quality.length === 0 ? <p className="text-sm text-muted-foreground">No item with an NCF return in the period.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead><TableHead className="text-right">GRPO qty</TableHead><TableHead className="text-right">Returned (NCF)</TableHead>
                      <TableHead className="text-right">Received</TableHead><TableHead className="text-right">Reject %</TableHead><TableHead className="text-right">POs</TableHead><TableHead>NCFs</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {quality.map((q) => (
                      <TableRow key={q.itemCode}>
                        <TableCell className="font-mono text-xs">{q.itemCode}</TableCell>
                        <TableCell className="text-right tabular-nums">{num(q.grpoQty)}</TableCell>
                        <TableCell className="text-right tabular-nums">{num(q.returnQty)}</TableCell>
                        <TableCell className="text-right tabular-nums">{num(q.receivedQty)}</TableCell>
                        <TableCell className="text-right tabular-nums">{num(q.rejectPct)}%</TableCell>
                        <TableCell className="text-right tabular-nums">{q.pos}</TableCell>
                        <TableCell className="text-xs">{q.ncfNos.join(", ")}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <p className="mt-2 text-xs text-muted-foreground">Items received without an NCF count as 0% and are not listed. Reject % = returned ÷ (GRPO qty + returned); the supplier rate weighs each item by its POs.</p>
            </TabsContent>
            <TabsContent value="responsiveness">
              {replies.length === 0 ? <p className="text-sm text-muted-foreground">No NCF sent to this supplier in the period.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>NCF</TableHead><TableHead>Sent</TableHead><TableHead>Reply</TableHead><TableHead className="text-right">Working days</TableHead><TableHead className="text-right">Points</TableHead><TableHead>Note</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {replies.map((r) => (
                      <TableRow key={r.ncfNo}>
                        <TableCell className="font-mono text-xs">{r.ncfNo}</TableCell>
                        <TableCell className="tabular-nums">{r.sentDate}</TableCell>
                        <TableCell className="tabular-nums">{r.replyDate ?? "–"}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.workingDays ?? "–"}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.status === "counted" ? r.points : "not scored yet"}</TableCell>
                        <TableCell className="text-sm whitespace-normal text-muted-foreground">{r.reason ?? ""}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </TabsContent>
            <TabsContent value="price">
              {prices.length === 0 ? <p className="text-sm text-muted-foreground">No IDR PO line in the period.</p> : <PriceTable lines={prices} />}
              <p className="mt-2 text-xs text-muted-foreground">Base price = average of the item's standard lines (all suppliers) in the nearest earlier month, up to {priceRules.baseLookbackMonths} months back; allowance = {num(priceRules.allowancePctPerMonth)}% per month back. Points per line as set in Settings (default: above the allowance 0, within 1, cheaper 2). Hover a result for the reason.</p>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}

const WHY_LABEL: Record<string, string> = { non_standard: "Non-standard", few_purchases: "Too few purchases", no_base: "No base price", no_value: "No qty or value" };
/** Price lines: unit price against the item median, then (supplier view) against the base month. */
function PriceTable({ lines, withSupplier = false }: { lines: PriceLine[]; withSupplier?: boolean }) {
  const pct = (v?: number) => (v === undefined ? "–" : `${v > 0 ? "+" : ""}${num(v)}%`);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {withSupplier && <TableHead>Supplier</TableHead>}
          <TableHead>PO</TableHead><TableHead>PO date</TableHead><TableHead>Item</TableHead>
          {withSupplier && <TableHead className="text-right">Qty</TableHead>}
          <TableHead className="text-right">Unit price</TableHead><TableHead className="text-right">Item median</TableHead><TableHead className="text-right">vs median</TableHead>
          {!withSupplier && <><TableHead className="text-right">Base price</TableHead><TableHead className="text-right">Change</TableHead><TableHead className="text-right">Allowance</TableHead><TableHead>Result</TableHead></>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((l) => (
          <TableRow key={`${l.poNo}-${l.lineNo}`}>
            {withSupplier && <TableCell><span className="font-mono text-xs">{l.vendorCode}</span> {l.name}</TableCell>}
            <TableCell className="font-mono text-xs">{l.poNo}/{l.lineNo}</TableCell>
            <TableCell className="tabular-nums">{l.poDate}</TableCell>
            <TableCell><span className="font-mono text-xs">{l.itemCode}</span> <span className="text-muted-foreground">{l.uom}</span></TableCell>
            {withSupplier && <TableCell className="text-right tabular-nums">{num(l.qty)}</TableCell>}
            <TableCell className="text-right tabular-nums">{l.unitPrice === undefined ? "–" : num(l.unitPrice)}</TableCell>
            <TableCell className="text-right tabular-nums">{l.medianPrice === undefined ? "–" : num(l.medianPrice)}</TableCell>
            <TableCell className={`text-right tabular-nums ${l.status === "non_standard" ? "font-medium text-amber-700" : ""}`}>{pct(l.diffFromMedianPct)}</TableCell>
            {!withSupplier && <>
              <TableCell className="text-right tabular-nums" title={l.baseMonth ? `Average of ${l.baseLines} standard lines in ${l.baseMonth}` : undefined}>
                {l.baseMonth ? <>{num(l.basePrice!)} <span className="text-xs text-muted-foreground">{l.baseMonth}</span></> : "–"}
              </TableCell>
              <TableCell className="text-right tabular-nums">{pct(l.changePct)}</TableCell>
              <TableCell className="text-right tabular-nums">{l.allowancePct === undefined ? "–" : `${num(l.allowancePct)}%`}</TableCell>
              <TableCell title={l.reason} className={l.status === "counted" ? "tabular-nums" : "text-muted-foreground"}>
                {l.status === "counted" ? `${l.points} pt${l.points === 1 ? "" : "s"}` : WHY_LABEL[l.why ?? ""] ?? "Not scored"}
              </TableCell>
            </>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function LineTable({ lines, withSupplier = false }: { lines: DeliveryLine[]; withSupplier?: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {withSupplier && <TableHead>Vendor</TableHead>}
          <TableHead>PO</TableHead><TableHead>Item</TableHead><TableHead>PO date</TableHead><TableHead>Required</TableHead>
          <TableHead>Lead time</TableHead><TableHead>Due</TableHead>
          <TableHead className="text-right">Ordered</TableHead><TableHead className="text-right">By due</TableHead><TableHead>Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((l, i) => (
          <TableRow key={i}>
            {withSupplier && <TableCell className="font-mono text-xs" title={l.name}>{l.vendorCode}</TableCell>}
            <TableCell className="whitespace-nowrap">{l.poNo} <span className="text-muted-foreground">/{l.lineNo}</span></TableCell>
            <TableCell className="font-mono text-xs">{l.itemCode}</TableCell>
            <TableCell className="tabular-nums">{l.poDate}</TableCell>
            <TableCell className="tabular-nums">{l.requiredDate ?? "–"}</TableCell>
            <TableCell className="whitespace-nowrap">{l.leadTimeDays === null ? "–" : `${l.leadTimeDays} d`} <span className="text-xs text-muted-foreground">{SOURCE_LABELS[l.leadTimeSource] ?? l.leadTimeSource}</span></TableCell>
            <TableCell className="tabular-nums">{l.dueDate ?? "–"}</TableCell>
            <TableCell className="text-right tabular-nums">{num(l.qtyOrdered)}</TableCell>
            <TableCell className="text-right tabular-nums">{l.qtyByDue === null ? "–" : `${num(l.qtyByDue)} (${num(l.pctByDue ?? 0)}%)`}</TableCell>
            <TableCell className="whitespace-normal">
              {l.status === "not_counted_yet"
                ? <span className="text-amber-800">Not counted yet: {l.reason}</span>
                : l.points === 1 ? <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">On time and complete</Badge>
                : <Badge variant="outline" className="border-red-200 bg-red-50 text-red-700">Late or short</Badge>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted-foreground tabular-nums">{sub}</div>}
    </div>
  );
}

function YesNo({ v }: { v: boolean }) {
  return v ? <span className="text-emerald-700">Yes</span> : <span className="text-muted-foreground">No</span>;
}

function SupplierTable({ rows, empty, caption, action, onOpen }: { rows: SupplierRow[]; empty: string; caption: string; action?: ReactNode; onOpen: (r: SupplierRow) => void }) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardDescription>{caption}</CardDescription>
        {action}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead><TableHead>Name</TableHead><TableHead>Vendor group</TableHead>
                <TableHead className="text-right">PO value</TableHead><TableHead className="text-right">Receipt lines</TableHead>
                <TableHead>AND</TableHead><TableHead>OR</TableHead><TableHead className="text-right">Delivery</TableHead><TableHead className="text-right">Quality</TableHead><TableHead className="text-right">Resp.</TableHead><TableHead className="text-right">Price</TableHead><TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.supplierId}>
                  <TableCell className="font-mono text-xs">{r.vendorCode}</TableCell>
                  <TableCell>
                    <button type="button" className="text-left underline-offset-4 hover:underline" onClick={() => onOpen(r)}>{r.name}</button>
                  </TableCell>
                  <TableCell>{r.groupName}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.poValue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.grpoLines)}</TableCell>
                  <TableCell><YesNo v={r.inAnd} /></TableCell>
                  <TableCell><YesNo v={r.inOr} /></TableCell>
                  <TableCell className="text-right tabular-nums" title={r.delivery === null ? r.naReasons?.delivery : `${r.deliveryCounted} lines counted`}>
                    {r.inOr ? score(r.delivery) : ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums" title={r.quality === null ? r.naReasons?.quality : undefined}>{r.inOr ? score(r.quality) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums" title={r.responsiveness === null ? r.naReasons?.responsiveness : undefined}>{r.inOr ? score(r.responsiveness) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums" title={r.price === null ? r.naReasons?.price : r.priceNonStandard ? `${r.priceNonStandard} non-standard lines not scored` : undefined}>{r.inOr ? score(r.price) : ""}</TableCell>
                  <TableCell className="max-w-sm text-sm whitespace-normal text-muted-foreground">{r.reason ?? ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
