// Runs and review (F-03 to F-08, F-11; REQ-008 to REQ-018). The evaluator (or Admin) starts a run
// for a period; the run copies the general settings. Since 16 Dec 2026 (user request) there is a
// New period button here, the PCH report is the first tab, and the submit / approve step bar is off
// (APPROVAL_FLOW in api/_lib/permissions.ts). The screen shows
// the AND / OR comparison side by side (SPEC 3.3), how the scores and grades spread over the
// suppliers in scope, and lists: in scope, only OR adds, out of scope, Delivery lines not counted
// yet, the non-standard price review list, the review (flags, exclusions, notes) and data issues.
// Slice 8: the evaluator submits; the Div. Head approves and locks, or sends back with a note.
// Each supplier opens its own page (#/runs/<run>/supplier/<supplier>).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Ban, Check, Download, Flag, Loader2, Lock, MessageSquarePlus, Play, Plus, RotateCcw, Send, Trash2, TriangleAlert, Undo2, UserRoundCog } from "lucide-react";
import { api } from "../api";
import { APPROVAL_FLOW, can, type Role } from "../../api/_lib/permissions";
import { PillTab, PillTabsList } from "@/components/pill-tabs";
import { DeletePeriodDialog, NewPeriodDialog, nextPeriodCode } from "@/components/new-period-dialog";
import { PchReport } from "./ReportsScreen";
import { Message, PageHeader, num, when } from "@/components/page";
import { Legend } from "@/components/legend";
import { DataTable, type Column } from "@/components/data-table";
import { GRADE_TONE, GradePill, Pill, ScorePill, TONE_BAR, TONE_WORD, scoreTone, type Tone } from "@/components/status";
import { ReasonDialog } from "@/components/reason-dialog";
import { StepBar, Why, type ReviewCounts } from "@/components/workflow";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  Avatar, DeliveryResult, ItemCell, METRICS, priceLegend, supplierReviewLegend, deliveryText, scopeText, RunStatusPill, ScopePill, fmt, rp, supplierHref,
  type DeliveryLine, type FlagItem, type PriceLine, type ReviewLists, type Rule, type RunSettings, type RunStatus, type SupplierRow,
  saveCsv,
} from "./runs/shared";

interface RunListItem { id: number; period: string; periodId: number; version: number; status: RunStatus; scopeRule: Rule; suppliers: number; createdAt: string; createdBy: string }
interface PeriodItem { id: number; code: string; trialRound: boolean; startDate: string; endDate: string }
interface Coverage { pos: number; receipts: number; ncfs: number; latestPo: string | null; latestReceipt: string | null }
interface Side { suppliers: number; poValue: number; poValuePct: number | null }
interface RunDetail {
  run: {
    id: number; period: string; version: number; status: RunStatus; jobStatus: string; scopeRule: Rule; settingSetId: number;
    dataCutoff: string | null; createdAt: string; createdBy: string; settings: RunSettings;
    submittedAt: string | null; submittedBy: string | null; lockedAt: string | null; approvedBy: string | null;
    sentBackAt: string | null; sentBackBy: string | null; trialRound: boolean;
  };
  review: ReviewCounts;
  comparison: { totalPoValue: number; and: Side; or: Side };
  suppliers: SupplierRow[];
  hiddenSuppliers: number;
  issues: { type: string; table: string | null; entityId: number | null; message: string }[];
}

// The tab chosen last, so coming back from a supplier page lands on the same list.
let lastTab = "report";

export function RunScreen({ role, initialRunId = null, actAs }: { role: Role; initialRunId?: number | null; actAs?: (role: Role) => void }) {
  const mayRun = can(role, "runs.create");
  const [ruleBusy, setRuleBusy] = useState<Rule | null>(null);
  const [review, setReview] = useState<ReviewLists | null>(null);
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [periods, setPeriods] = useState<PeriodItem[]>([]);
  const [periodId, setPeriodId] = useState<string>("");
  const [runId, setRunId] = useState<number | null>(initialRunId);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState(lastTab);
  const [waiting, setWaiting] = useState<DeliveryLine[] | null>(null);
  const [nonStandard, setNonStandard] = useState<PriceLine[] | null>(null);
  const [newPeriod, setNewPeriod] = useState<string | null>(null);
  const [periodError, setPeriodError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [finalising, setFinalising] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [coverage, setCoverage] = useState<Coverage | null>(null);

  async function loadList(select?: number) {
    const r = await api<{ runs: RunListItem[]; periods: PeriodItem[] }>("/api/runs");
    setRuns(r.runs);
    setPeriods(r.periods);
    // The newest period without a run yet, else the newest period.
    const newest = r.periods; // newest first by first day (server order)
    setPeriodId((p) => p || String((newest.find((x) => !r.runs.some((run) => run.periodId === x.id)) ?? newest[0])?.id ?? ""));
    setRunId((cur) => select ?? (cur !== null && r.runs.some((x) => x.id === cur) ? cur : r.runs[0]?.id ?? null));
  }
  useEffect(() => { loadList().catch((e) => setError(e.message)); }, []);
  // What data is loaded for the chosen period's dates (user request 16 Dec 2026: "why is it not showing anything").
  useEffect(() => {
    setCoverage(null);
    if (!periodId || !mayRun) return;
    api<Coverage>(`/api/runs?coverage=${periodId}`).then(setCoverage).catch(() => setCoverage(null));
  }, [periodId, runs]);
  useEffect(() => {
    if (runId === null) { setDetail(null); return; }
    // Keep the address in step, so a link or "back" returns to this run.
    if (window.location.hash !== `#/runs/${runId}`) window.history.replaceState(null, "", `#/runs/${runId}`);
    setWaiting(null);
    setNonStandard(null);
    setReview(null);
    api<RunDetail>(`/api/runs?run=${runId}`).then(setDetail).catch((e) => setError(e.message));
  }, [runId]);

  /** After a review action: reload the run (totals, counts) and drop the lists so they load again. */
  async function reload(message?: string) {
    if (!detail) return;
    setError("");
    const d = await api<RunDetail>(`/api/runs?run=${detail.run.id}`);
    setDetail(d);
    setReview(null); setNonStandard(null);
    if (message) setNotice(message);
    loadList(detail.run.id).catch(() => undefined);
  }
  // The long lists load only when their tab opens.
  useEffect(() => {
    lastTab = tab;
    if (!detail) return;
    if (tab === "waiting" && waiting === null) {
      api<{ lines: DeliveryLine[] }>(`/api/runs?run=${detail.run.id}&lines=not_counted_yet`).then((r) => setWaiting(r.lines)).catch((e) => setError(e.message));
    }
    if (tab === "nonStandard" && nonStandard === null) {
      api<{ lines: PriceLine[] }>(`/api/runs?run=${detail.run.id}&lines=non_standard`).then((r) => setNonStandard(r.lines)).catch((e) => setError(e.message));
    }
    if (tab === "review" && review === null) {
      api<ReviewLists>(`/api/runs?run=${detail.run.id}&review=1`).then(setReview).catch((e) => setError(e.message));
    }
  }, [tab, detail, waiting, nonStandard, review]);

  async function startRun() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await api<{ runId: number }>("/api/runs", { method: "POST", body: { action: "create", periodId: Number(periodId) } });
      await loadList(r.runId);
      setNotice(APPROVAL_FLOW
        ? "Run finished: scope, the four scores, the total, the grade and the action are computed, and the flag rules are applied. Next: review, then submit."
        : "Run finished: scope, the four scores, the total, the grade and the action are computed, and the flag rules are applied. The PCH report is ready.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // AND / OR: the screen switches at once (every supplier already carries both answers), then the
  // server saves it; if the save fails the screen switches back and says why.
  async function setRule(rule: Rule) {
    if (!detail || detail.run.scopeRule === rule || ruleBusy) return;
    const before = detail;
    const flip = (d: RunDetail): RunDetail => ({
      ...d, run: { ...d.run, scopeRule: rule }, suppliers: d.suppliers.map((x) => ({ ...x, inScope: rule === "AND" ? x.inAnd : x.inOr })),
    });
    setDetail(flip(detail));
    setRuleBusy(rule); setError(""); setNotice("");
    try {
      await api("/api/runs", { method: "POST", body: { action: "setScopeRule", runId: detail.run.id, rule } });
      setNotice(`Scope rule set to ${rule}: ${num(rule === "AND" ? before.comparison.and.suppliers : before.comparison.or.suppliers)} suppliers in scope.`);
      loadList(detail.run.id).catch(() => undefined);
    } catch (e) {
      setDetail(before);
      setError((e as Error).message);
    } finally {
      setRuleBusy(null);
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
  const ruleWhy = !detail ? "" : !mayRun ? "Only the evaluator and Admin can change the scope rule." : detail.run.status !== "draft" ? (APPROVAL_FLOW ? "The rule is fixed once the run is submitted." : "The rule is fixed once the run is final.") : "";
  const mayReview = !!detail && can(role, "review.edit") && detail.run.status === "draft";
  const go = (r: SupplierRow) => { if (detail) window.location.hash = supplierHref(detail.run.id, r.supplierId); };

  return (
    <>
      <PageHeader
        title="Runs and review"
        description="A run scores one period with the general settings (Settings), and keeps a copy of them. Scope decides which suppliers get a score: PO value and receipt lines, combined with AND or OR. Run again after loading new data: each run is a new version."
        actions={mayRun && (
          <>
            <Button variant="outline" size="lg" className="bg-card px-4" onClick={() => { setPeriodError(""); setNewPeriod(nextPeriodCode(periods.map((p) => p.code))); }}><Plus /> New period</Button>
            <Select value={periodId} onValueChange={setPeriodId}>
              <SelectTrigger aria-label="Period to run" className="w-48 bg-card"><SelectValue placeholder="Choose a period" /></SelectTrigger>
              <SelectContent>
                {periods.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.code}{p.trialRound ? " (trial round)" : ""}
                    <span className="ml-2 text-xs text-muted-foreground">{dateRange(p.startDate, p.endDate)}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {/* Admin only: delete the chosen period (and its runs), after typing its code. */}
            {can(role, "users.manage") && (
              <Button variant="outline" size="icon-lg" className="bg-card text-destructive hover:text-destructive" disabled={busy || !periodChoice}
                aria-label={`Delete period ${periodChoice?.code ?? ""}`} title={periodChoice ? `Delete period ${periodChoice.code}` : "Choose a period"}
                onClick={() => { setPeriodError(""); setDeleting(true); }}><Trash2 /></Button>
            )}
            <Button size="lg" className="px-4" disabled={busy || !periodChoice} onClick={() => void startRun()}><Play /> {busy ? "Running…" : "Run"}</Button>
          </>
        )}
      />
      {finalising && detail && (
        <Dialog open onOpenChange={(o) => !o && setFinalising(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Finalise {detail.run.period} · version {detail.run.version}</DialogTitle>
              <DialogDescription>
                The run becomes final: its scores, grades, exclusions and scope rule ({detail.run.scopeRule}) are locked for good, and the period can no longer be deleted.
                To correct anything afterwards, run the period again: that makes a new version.
              </DialogDescription>
            </DialogHeader>
            <ul className="space-y-1 text-sm">
              <li>{num(detail.review.exclusions)} excluded line{detail.review.exclusions === 1 ? "" : "s"}, {num(detail.review.openFlags)} open flag{detail.review.openFlags === 1 ? "" : "s"}{detail.review.openHolds ? `, of which ${num(detail.review.openHolds)} hold the score` : ""}.</li>
              {detail.review.openHolds > 0 && <li className="text-destructive">Clear the hold flags in Review first: a run with an open hold flag cannot be finalised.</li>}
            </ul>
            <DialogFooter>
              <Button variant="outline" onClick={() => setFinalising(false)}>Cancel</Button>
              <Button disabled={busy || detail.review.openHolds > 0} onClick={async () => {
                setBusy(true); setError("");
                try {
                  await api("/api/runs", { method: "POST", body: { action: "finalise", runId: detail.run.id } });
                  setFinalising(false);
                  await reload(`${detail.run.period} version ${detail.run.version} is final.`);
                } catch (e) { setFinalising(false); setError((e as Error).message); } finally { setBusy(false); }
              }}><Lock /> Finalise</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {deleting && periodChoice && (
        <DeletePeriodDialog code={periodChoice.code} runs={runs.filter((r) => r.periodId === periodChoice.id).length} busy={busy} error={periodError}
          onClose={() => setDeleting(false)}
          onDelete={async (confirm) => {
            setBusy(true); setPeriodError("");
            try {
              const r = await api<{ code: string; runs: number }>("/api/settings", { method: "POST", body: { action: "deletePeriod", periodId: periodChoice.id, confirm } });
              setDeleting(false);
              setPeriodId("");
              if (detail && runs.some((x) => x.id === detail.run.id && x.periodId === periodChoice.id)) setRunId(null);
              await loadList();
              setNotice(`Period ${r.code} deleted${r.runs ? `, with its ${r.runs === 1 ? "run" : `${r.runs} runs`}` : ""}.`);
            } catch (e) { setPeriodError((e as Error).message); } finally { setBusy(false); }
          }} />
      )}
      {newPeriod !== null && (
        <NewPeriodDialog initial={newPeriod} busy={busy} error={periodError} onClose={() => setNewPeriod(null)}
          onCreate={async (code, startDate, endDate, trialRound) => {
            setBusy(true); setPeriodError("");
            try {
              const r = await api<{ period: { id: number; code: string } }>("/api/settings", { method: "POST", body: { action: "createPeriod", code, startDate, endDate, trialRound } });
              await loadList();
              setPeriodId(String(r.period.id));
              setNewPeriod(null);
              setNotice(`Period ${r.period.code} created. Choose Run to score it with the general settings.`);
            } catch (e) { setPeriodError((e as Error).message); } finally { setBusy(false); }
          }} />
      )}
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>
      {mayRun && periodChoice && coverage && <CoverageLine period={periodChoice} c={coverage} />}
      {voiding && detail && (
        <ReasonDialog open onOpenChange={(v) => { if (!v) setVoiding(false); }}
          title={`Void ${detail.run.period} · version ${detail.run.version}`} confirm="Void the run" label="Why is this run voided?"
          description="The run leaves every list, the Dashboard and the reports. It is not erased: the database keeps it with your reason, and the audit trail shows who voided it. This cannot be undone; run the period again for a new version."
          onConfirm={async (reason) => {
            await api("/api/runs", { method: "POST", body: { action: "void", runId: detail.run.id, reason } });
            setVoiding(false);
            setRunId(null);
            await loadList();
            setNotice(`${detail.run.period} version ${detail.run.version} voided.`);
          }} />
      )}

      {runs.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No runs yet</CardTitle>
            <CardDescription>{mayRun ? (periods.length ? "Choose a period and press Run." : "Start with New period, then press Run.") : "The evaluator has not run a period yet."}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-4">
            <Select value={runId === null ? "" : String(runId)} onValueChange={(v) => setRunId(Number(v))}>
              <SelectTrigger aria-label="Run" className="w-64"><SelectValue placeholder="Choose a run" /></SelectTrigger>
              <SelectContent>
                {runs.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>{r.period} · version {r.version} · {r.status === "draft" ? "Draft" : r.status === "locked" ? (APPROVAL_FLOW ? "Locked" : "Final") : "Submitted"}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {detail && (
              <>
                <RunStatusPill status={detail.run.status} />
                {/* Approval off (Q-41): the Div. Head or Admin finalise a draft run in one step. */}
                {!APPROVAL_FLOW && detail.run.status === "draft" && can(role, "runs.approve") && (
                  <Button size="sm" onClick={() => setFinalising(true)}><Lock /> Finalise</Button>
                )}
                {/* Admin: void a run that should not count (16 Dec 2026), e.g. finalised before its data was loaded. */}
                {can(role, "users.manage") && (
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setVoiding(true)}><Ban /> Void</Button>
                )}
                <div className="text-sm leading-relaxed">
                  <div>Run by <span className="font-medium">{detail.run.createdBy}</span>, {when(detail.run.createdAt)}</div>
                  <div className="text-muted-foreground">
                    Settings copied when the run started (#{detail.run.settingSetId}){detail.run.trialRound ? " · trial round" : ""}
                  </div>
                </div>
                <div className="ml-auto flex flex-col items-end gap-1">
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-muted-foreground" id="rule-label">Scope rule</span>
                    <div className="inline-flex rounded-lg border bg-muted p-0.5" role="group" aria-labelledby="rule-label" title={ruleWhy || undefined}>
                      {(["AND", "OR"] as const).map((r) => (
                        <Button key={r} size="sm" variant={detail.run.scopeRule === r ? "default" : "ghost"} aria-pressed={detail.run.scopeRule === r}
                          disabled={!!ruleWhy || ruleBusy !== null} onClick={() => void setRule(r)} className="w-16">
                          {ruleBusy === r ? <Loader2 className="animate-spin" /> : r}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <Why>{ruleWhy}</Why>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {detail && (
        <>
          {APPROVAL_FLOW && <Workflow detail={detail} role={role} onDone={reload} onError={setError} actAs={actAs} />}

          <div className="grid gap-4 lg:grid-cols-2">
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
                      {chosen && <Pill tone="good">Used for this run</Pill>}
                    </CardTitle>
                    <CardDescription>{tests.join(r === "AND" ? " and " : " or ")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <Stat label="Suppliers in scope" value={num(side.suppliers)} />
                      <Stat label="PO value covered" value={side.poValuePct === null ? "–" : `${side.poValuePct.toLocaleString("id-ID")}%`} sub={rp(side.poValue)} />
                    </div>
                    <GradeCounts rows={detail.suppliers.filter((x) => (r === "AND" ? x.inAnd : x.inOr))} />
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <p className="-mt-2 text-sm text-muted-foreground">
            PO value covered is measured against {rp(detail.comparison.totalPoValue)}: IDR POs dated in {detail.run.period}, of suppliers in vendor groups with Score on.
            {detail.hiddenSuppliers > 0 && ` ${detail.hiddenSuppliers} suppliers of groups with Show off are counted but not listed.`}
          </p>

          <ScoreSpread rows={lists.inScope} settings={detail.run.settings} rule={detail.run.scopeRule} />

          <Tabs value={tab} onValueChange={setTab} className="gap-4">
            <PillTabsList>
              <PillTab value="report">PCH report</PillTab>
              <Chip value="in" label="In scope" count={lists.inScope.length} />
              <Chip value="onlyOr" label="Only OR adds" count={lists.onlyOr.length} />
              <Chip value="out" label="Out of scope" count={lists.out.length} />
              <Chip value="waiting" label="Not counted yet" count={lists.waitingCount} />
              <Chip value="nonStandard" label="Non-standard prices" count={lists.nonStandardCount} warn={lists.nonStandardCount > 0} />
              <Chip value="review" label="Review" count={detail.review.openFlags + detail.review.exclusions + detail.review.realPriceChanges} warn={detail.review.openHolds > 0} />
              <Chip value="issues" label="Data issues" count={detail.issues.length} warn={detail.issues.length > 0} />
            </PillTabsList>
            <TabsContent value="report">
              {/* key: the report reloads after a review change (scores, flags) or a new run */}
              <PchReport key={`${detail.run.id}-${detail.run.scopeRule}-${detail.review.openFlags}-${detail.review.exclusions}-${detail.review.realPriceChanges}`} runId={detail.run.id} base="runs" />
            </TabsContent>
            <TabsContent value="in">
              <SupplierTable rows={lists.inScope} detail={detail} onOpen={go} empty="No supplier is in scope under this rule."
                caption={`Suppliers in scope under ${detail.run.scopeRule}. Click a supplier for its page. Colours: good at or above grade B, watch from grade D, poor below grade D.`} />
            </TabsContent>
            <TabsContent value="onlyOr">
              <SupplierTable rows={lists.onlyOr} detail={detail} onOpen={go} empty="OR adds no supplier to AND." caption="Suppliers that pass one test but not both: in scope under OR only." />
            </TabsContent>
            <TabsContent value="out">
              <SupplierTable rows={lists.out} detail={detail} onOpen={go} out empty="Every listed supplier is in scope." caption={`Not scored under ${detail.run.scopeRule}, with the reason.`}
                toolbar={<Button variant="outline" size="sm" className="bg-card" disabled={lists.out.length === 0}
                  onClick={() => saveCsv(`${detail.run.period}_v${detail.run.version}_out_of_scope_${detail.run.scopeRule}.csv`,
                    ["vendor_code", "name", "vendor_group", "po_value_idr", "grpo_lines", "in_scope_and", "in_scope_or", "reason"],
                    lists.out.map((r) => [r.vendorCode, r.name, r.groupName, Math.round(r.poValue), r.grpoLines, r.inAnd ? "yes" : "no", r.inOr ? "yes" : "no", r.reason ?? ""]))}>
                  <Download /> Download for Excel</Button>} />
            </TabsContent>
            <TabsContent value="waiting">
              <Section title="Lines not counted yet" description="PO lines due in the period that do not count for Delivery yet: no GRPO, the PO is not Closed, or there is no due date (SPEC 3.4). Run again after loading new data.">
                {waiting === null ? <Loading /> : <WaitingTable lines={waiting} runId={detail.run.id} />}
              </Section>
            </TabsContent>
            <TabsContent value="nonStandard">
              <Section title="Non-standard price review list"
                description={`PO lines in the period with a unit price more than ${detail.run.settings.price.nonStandardPct}% above or below the item median (item + UoM, all suppliers, the period and the ${detail.run.settings.price.baseLookbackMonths} months before). They are not scored, unless the evaluator marks the line a real price change: then it is scored against its base price like any other line.`}>
                {nonStandard === null ? <Loading /> : <NonStandardTable settings={detail.run.settings} lines={nonStandard} runId={detail.run.id} mayReview={mayReview} onDone={reload} onError={setError}
                  onDownload={() => saveCsv(`${detail.run.period}_v${detail.run.version}_non_standard_prices.csv`,
                    ["vendor_code", "name", "po_no", "line_no", "po_date", "item_code", "uom", "qty", "unit_price", "item_median", "diff_from_median_pct"],
                    nonStandard.map((l) => [l.vendorCode ?? "", l.name ?? "", l.poNo, l.lineNo, l.poDate, l.itemCode, l.uom, l.qty, l.unitPrice ?? "", l.medianPrice ?? "", l.diffFromMedianPct ?? ""]))} />}
              </Section>
            </TabsContent>
            <TabsContent value="review">
              {review === null ? <Card><CardContent><Loading /></CardContent></Card>
                : <ReviewPanel lists={review} detail={detail} mayReview={mayReview} onDone={reload} onError={setError} />}
            </TabsContent>
            <TabsContent value="issues">
              <Section title="Data issues" description="Data the run could not use. Fix the source and run again.">
                <DataTable rows={detail.issues} rowKey={(_, i) => i} label="Data issues" empty="No data issues."
                  search={(i) => `${i.type} ${i.message}`} searchPlaceholder="Search issues"
                  columns={[
                    { id: "type", header: "Type", cell: (i) => <Pill tone="warn" icon={<TriangleAlert />}>{i.type.replaceAll("_", " ")}</Pill>, sort: (i) => i.type },
                    { id: "message", header: "What happened", cell: (i) => i.message, wrap: true },
                  ]} />
              </Section>
            </TabsContent>
          </Tabs>
        </>
      )}
    </>
  );
}

function Loading() {
  return <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>;
}

/** A list tab with its count (the app-wide pill style); amber count when something needs a look. */
function Chip({ value, label, count, warn = false }: { value: string; label: string; count: number; warn?: boolean }) {
  return <PillTab value={value} count={count.toLocaleString("id-ID")} warn={warn}>{label}</PillTab>;
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="nums text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className="nums text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** How each score spreads over the suppliers in scope: good / watch / poor / n/a, as one stacked bar per score. */
function ScoreSpread({ rows, settings, rule }: { rows: SupplierRow[]; settings: RunSettings; rule: Rule }) {
  if (rows.length === 0) return null;
  const tones: Tone[] = ["good", "warn", "bad", "neutral"];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scores across the {num(rows.length)} suppliers in scope ({rule})</CardTitle>
        <CardDescription>
          Good at or above grade B ({settings.gradeBands.B ?? 80}), watch from grade D ({settings.gradeBands.D ?? 60}), poor below; n/a has no data yet. Total = the scores weighted by the settings, over the scores that have data.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        {[...METRICS, { id: "total", label: "Total" } as const].map((m) => {
          const counts = Object.fromEntries(tones.map((t) => [t, 0])) as Record<Tone, number>;
          for (const r of rows) counts[scoreTone(r[m.id], settings.gradeBands)]++;
          const scored = rows.map((r) => r[m.id]).filter((v): v is number => v !== null);
          const avg = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;
          return (
            <div key={m.id} className="space-y-2" data-metric={m.id}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">{m.label}</span>
                <span className="nums text-xs text-muted-foreground">average {avg === null ? "n/a" : fmt(avg, 1)}</span>
              </div>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img"
                aria-label={tones.map((t) => `${counts[t]} ${TONE_WORD[t]}`).join(", ")}>
                {tones.map((t) => counts[t] > 0 && (
                  <div key={t} className={TONE_BAR[t]} style={{ width: `${(counts[t] / rows.length) * 100}%` }} title={`${counts[t]} ${TONE_WORD[t]}`} />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {tones.map((t) => (
                  <span key={t} className="nums inline-flex items-center gap-1.5">
                    <span className={`size-2 rounded-full ${TONE_BAR[t]}`} />{TONE_WORD[t]} {counts[t]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

/** What a supplier row has waiting for review, in words, for the Review column filter. */
function supplierReviewTags(r: SupplierRow): string[] {
  const out: string[] = [];
  if (r.openHolds > 0) out.push("Held flag");
  if (r.openFlags - r.openHolds > 0) out.push("Open flag");
  if (r.exclusions > 0) out.push("Excluded lines");
  if (r.priceNonStandard > 0) out.push("Non-standard prices");
  if (r.deliveryWaiting > 0) out.push("Lines waiting");
  return out.length ? out : ["Nothing to review"];
}

function SupplierTable({ rows, detail, onOpen, empty, caption, toolbar, out = false }: {
  rows: SupplierRow[]; detail: RunDetail; onOpen: (r: SupplierRow) => void; empty: string; caption: string; toolbar?: ReactNode; out?: boolean;
}) {
  const bands = detail.run.settings.gradeBands;
  const scoreCols: Column<SupplierRow>[] = METRICS.map((m) => ({
    id: m.id, header: m.id === "responsiveness" ? "Resp." : m.id === "delivery" ? "Deliv." : m.label, align: "center" as const, sort: (r: SupplierRow) => r[m.id],
    cell: (r: SupplierRow) => (r.inOr ? <ScorePill value={r[m.id]} bands={bands} reason={r.naReasons?.[m.id]} /> : null),
  }));
  const columns: Column<SupplierRow>[] = [
    {
      id: "supplier", header: "Supplier · group", sort: (r) => r.name, filter: (r) => r.groupName, filterLabel: "Group",
      cell: (r) => (
        <a href={supplierHref(detail.run.id, r.supplierId)} className="group flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
          <Avatar name={r.name} />
          <span className="min-w-0 leading-tight">
            <span className="line-clamp-2 block max-w-44 font-medium group-hover:underline" title={r.name}>{r.name}</span>
            <span className="line-clamp-2 block max-w-44 text-xs text-muted-foreground" title={r.groupName}><span className="font-mono">{r.vendorCode}</span> · {r.groupName.replace(/^V\. /, "")}</span>
          </span>
        </a>
      ),
    },
    // PO value with the receipt lines under it: one column instead of two, so the table fits the page.
    { id: "po", header: "PO value · receipts", secondary: true, align: "right", sort: (r) => r.poValue, cell: (r) => (
      <span className="leading-tight">
        <span className="nums block">{rp(r.poValue)}</span>
        <span className="nums block text-xs text-muted-foreground">{num(r.grpoLines)} receipt lines</span>
      </span>
    ) },
    { id: "scope", header: "Scope", secondary: !out, filter: scopeText, nowrap: true, cell: (r) => <ScopePill row={r} rule={detail.run.scopeRule} /> },
    ...(out
      ? [{ id: "reason", header: "Reason", wrap: true, cell: (r: SupplierRow) => <span className="text-muted-foreground">{r.reason ?? ""}</span> }]
      : [...scoreCols, {
        id: "total", header: "Total · grade", align: "right" as const, sort: (r: SupplierRow) => r.total, filter: (r: SupplierRow) => r.grade, filterLabel: "Grade",
        cell: (r: SupplierRow) => (r.inOr ? (
          <span className="inline-flex items-center justify-end gap-1.5">
            <ScorePill value={r.total} bands={bands} reason={r.naReasons?.total} />
            <GradePill grade={r.grade} title={r.action ?? r.naReasons?.total} />
          </span>) : null),
      }, {
        id: "flags", header: "Review", sort: (r: SupplierRow) => r.openFlags * 1000 + r.priceNonStandard + r.exclusions, filter: supplierReviewTags,
        cell: (r: SupplierRow) => (
          <div className="flex max-w-36 flex-wrap gap-1">
            {r.openHolds > 0 && <Pill tone="bad" icon={<Ban />} title={`${r.openHolds} "hold from scoring" flag(s) open: no total until cleared`} className="nums">{r.openHolds} hold</Pill>}
            {r.openFlags - r.openHolds > 0 && <Pill tone="info" icon={<Flag />} title={`${r.openFlags - r.openHolds} open flag(s) to check`} className="nums">{r.openFlags - r.openHolds}</Pill>}
            {r.exclusions > 0 && <Pill tone="neutral" title={`${r.exclusions} line(s) excluded with a reason`} className="nums">{r.exclusions} excl.</Pill>}
            {r.priceNonStandard > 0 && <Pill tone="warn" icon={<TriangleAlert />} title={`${r.priceNonStandard} non-standard price lines on the review list`} className="nums">{r.priceNonStandard}</Pill>}
            {r.deliveryWaiting > 0 && <Pill tone="neutral" title={`${r.deliveryWaiting} Delivery lines not counted yet`} className="nums">{r.deliveryWaiting} waiting</Pill>}
          </div>
        ),
      }]),
  ];
  return (
    <Card>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{caption}</p>
        <DataTable dense rows={rows} columns={columns} rowKey={(r) => r.supplierId} empty={empty} label={caption} toolbar={toolbar} onRowClick={onOpen}
          search={(r) => `${r.name} ${r.vendorCode} ${r.groupName}`} searchPlaceholder="Search supplier, code or group" />
        {!out && <Legend title="What do the Review badges mean?" items={supplierReviewLegend()} />}
      </CardContent>
    </Card>
  );
}

function WaitingTable({ lines, runId }: { lines: DeliveryLine[]; runId: number }) {
  return (
    <DataTable rows={lines} rowKey={(l) => `${l.poNo}-${l.lineNo}`} label="Lines not counted yet" empty="Every line due in the period is counted."
      search={(l) => `${l.vendorCode} ${l.name} ${l.poNo} ${l.itemCode} ${l.itemName ?? ""}`} searchPlaceholder="Search supplier, PO or item"
      columns={[
        { id: "supplier", header: "Supplier", sort: (l) => l.name ?? "", cell: (l) => (
          <a className="hover:underline" href={supplierHref(runId, l.supplierId!)}><span className="font-mono text-xs text-muted-foreground">{l.vendorCode}</span> {l.name}</a>
        ) },
        { id: "po", header: "PO / line", sort: (l) => l.poNo, cell: (l) => <span className="font-mono text-xs">{l.poNo}/{l.lineNo}</span> },
        { id: "item", header: "Item", sort: (l) => l.itemCode, filter: (l) => `${l.itemName ?? "(no name)"} · ${l.itemCode}`, cell: (l) => <ItemCell code={l.itemCode} name={l.itemName} /> },
        { id: "due", header: "Due", sort: (l) => l.dueDate, cell: (l) => <span className="nums">{l.dueDate ?? "–"}</span> },
        { id: "result", header: "Result", filter: deliveryText, cell: (l) => <DeliveryResult line={l} /> },
        { id: "reason", header: "Why", filter: (l) => l.reason?.replace(/^Not counted yet: /, "") ?? null, cell: (l) => <span className="text-muted-foreground">{l.reason?.replace(/^Not counted yet: /, "") ?? ""}</span> },
      ]} />
  );
}

function NonStandardTable({ lines, runId, onDownload, mayReview, onDone, onError, settings }: {
  settings: RunSettings; lines: PriceLine[]; runId: number; onDownload: () => void; mayReview: boolean; onDone: (m?: string) => Promise<void>; onError: (m: string) => void;
}) {
  const [marking, setMarking] = useState<PriceLine | null>(null);
  const real = (l: PriceLine) => l.flags?.some((f) => f.type === "real_price_change") ?? false;
  async function undo(l: PriceLine) {
    try {
      await api("/api/runs", { method: "POST", body: { action: "realPriceChange", lineId: l.id, on: false } });
      await onDone(`PO ${l.poNo}/${l.lineNo} is back on the review list, not scored.`);
    } catch (e) { onError((e as Error).message); }
  }
  return (
    <>
    <ReasonDialog open={marking !== null} onOpenChange={(v) => { if (!v) setMarking(null); }}
      title="Mark as a real price change" confirm="Mark and score"
      description={marking && (marking.ifReal
        ? `PO ${marking.poNo}/${marking.lineNo} will be scored against its base price ${fmt(marking.ifReal.basePrice)} (${marking.ifReal.baseMonth}): change ${fmt(marking.ifReal.changePct)}%, allowance ${fmt(marking.ifReal.allowancePct)}%, ${marking.ifReal.points} points.`
        : `PO ${marking.poNo}/${marking.lineNo} has no base price to score against${marking.ifRealWhy ? `: ${marking.ifRealWhy}` : ""}. It stays unscored.`)}
      label="Why is this a real price change? (kept in the audit trail)"
      onConfirm={async (reason) => {
        await api("/api/runs", { method: "POST", body: { action: "realPriceChange", lineId: marking!.id, on: true, reason } });
        await onDone(`PO ${marking!.poNo}/${marking!.lineNo} marked as a real price change and scored.`);
      }} />
    <div className="mb-3"><Legend title="What is a non-standard price?" items={priceLegend(settings.price).slice(0, 1).concat([
      { term: <span className="text-xs font-medium">Mark real</span>, text: "If the evaluator knows the price really changed (not a different product under the same code), Mark real scores the line against its base price. Undo puts it back." },
    ])} /></div>
    {!mayReview && <p className="mb-2 text-xs text-muted-foreground">Only the evaluator can mark a real price change, on a draft run.</p>}

    <DataTable rows={lines} rowKey={(l) => `${l.poNo}-${l.lineNo}`} label="Non-standard prices" empty="No non-standard price in this run."
      search={(l) => `${l.vendorCode} ${l.name} ${l.poNo} ${l.itemCode} ${l.itemName ?? ""}`} searchPlaceholder="Search supplier, PO or item"
      toolbar={<Button variant="outline" size="sm" className="bg-card" disabled={lines.length === 0} onClick={onDownload}><Download /> Download for Excel</Button>}
      columns={[
        { id: "supplier", header: "Supplier", sort: (l) => l.name ?? "", cell: (l) => (
          <a className="hover:underline" href={supplierHref(runId, l.supplierId!)}><span className="font-mono text-xs text-muted-foreground">{l.vendorCode}</span> {l.name}</a>
        ) },
        { id: "po", header: "PO / line · date", sort: (l) => l.poDate, cell: (l) => <span className="leading-tight"><span className="block font-mono text-xs">{l.poNo}/{l.lineNo}</span><span className="nums block text-xs text-muted-foreground">{l.poDate}</span></span> },
        { id: "item", header: "Item", sort: (l) => l.itemCode, filter: (l) => `${l.itemName ?? "(no name)"} · ${l.itemCode}`, cell: (l) => <ItemCell code={l.itemCode} name={l.itemName} uom={l.uom} /> },
        { id: "qty", header: "Qty", align: "right", sort: (l) => l.qty, cell: (l) => <span className="nums">{fmt(l.qty)}</span> },
        { id: "unit", header: "Unit price", align: "right", sort: (l) => l.unitPrice ?? null, cell: (l) => <span className="nums">{l.unitPrice === undefined ? "–" : fmt(l.unitPrice)}</span> },
        // How far from the item's median, with the median itself under it.
        { id: "diff", header: "vs item median", align: "right", sort: (l) => Math.abs(l.diffFromMedianPct ?? 0), filter: (l) => l.diffFromMedianPct ?? null, cell: (l) => (
          <span className="leading-tight">
            <Pill tone="warn" icon={<Flag />} className="nums">{l.diffFromMedianPct === undefined ? "–" : `${l.diffFromMedianPct > 0 ? "+" : ""}${fmt(l.diffFromMedianPct)}%`}</Pill>
            <span className="nums block text-xs text-muted-foreground">median {l.medianPrice === undefined ? "–" : fmt(l.medianPrice)}</span>
          </span>
        ) },
        { id: "real", header: "Real price change?", sort: (l) => (real(l) ? 1 : 0), filter: (l) => (real(l) ? "Marked real, scored" : l.ifReal ? "Not marked" : "No base price"), cell: (l) => real(l)
          ? <div className="flex items-center gap-1"><Pill tone="info" icon={<Check />} title={l.flags?.find((f) => f.type === "real_price_change")?.note ?? undefined}>Scored{l.ifReal ? ` · ${l.ifReal.points} pts` : ""}</Pill>
              {mayReview && <Button variant="ghost" size="icon-sm" aria-label={`Undo real price change on ${l.poNo}/${l.lineNo}`} title="Undo" onClick={() => void undo(l)}><Undo2 /></Button>}</div>
          : mayReview && l.id !== undefined
            ? <Button variant="outline" size="sm" className="bg-card" disabled={!l.ifReal} title={l.ifReal ? undefined : l.ifRealWhy ?? "No base price"} onClick={() => setMarking(l)}>Mark real</Button>
            : <span className="text-xs text-muted-foreground">{l.ifReal ? "No" : "No base"}</span> },
      ]} />
    </>
  );
}

/** Grade counts A to E for a set of suppliers (n/a = no total yet, e.g. held by a flag). */
function GradeCounts({ rows }: { rows: SupplierRow[] }) {
  const c: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, "n/a": 0 };
  for (const r of rows) c[r.grade ?? "n/a"]!++;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Grades">
      {Object.entries(c).map(([g, n]) => (
        <span key={g} className="nums inline-flex items-center gap-1 rounded-md border bg-card px-1.5 py-0.5">
          <span className={`size-2 rounded-full ${TONE_BAR[GRADE_TONE[g] ?? "neutral"]}`} />{g} {n}
        </span>
      ))}
    </div>
  );
}

/** Where the run stands, who acts next, and that person's buttons (SPEC 3.9). */
function Workflow({ detail, role, onDone, onError, actAs }: {
  detail: RunDetail; role: Role; onDone: (m?: string) => Promise<void>; onError: (m: string) => void; actAs?: (role: Role) => void;
}) {
  const { run, review } = detail;
  const [busy, setBusy] = useState(false);
  const [sendBack, setSendBack] = useState(false);
  const [approve, setApprove] = useState(false);
  const isEvaluator = can(role, "runs.create");
  const isHead = can(role, "runs.approve");
  async function submit() {
    setBusy(true);
    try {
      await api("/api/runs", { method: "POST", body: { action: "submit", runId: run.id } });
      await onDone("Submitted. The Div. Head can now approve and lock it, or send it back.");
    } catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  }
  const submitWhy = review.openHolds ? `Clear the ${review.openHolds} "hold from scoring" flag${review.openHolds === 1 ? "" : "s"} in Review first.` : "";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Where this run stands</CardTitle>
        <CardDescription>
          {run.status === "locked" && `Approved and locked by ${run.approvedBy ?? "?"}${run.lockedAt ? `, ${when(run.lockedAt)}` : ""}. Submitted by ${run.submittedBy ?? "?"}.`}
          {run.status === "submitted" && `Submitted by ${run.submittedBy ?? "?"}${run.submittedAt ? `, ${when(run.submittedAt)}` : ""}.`}
          {run.status === "draft" && (run.sentBackBy
            ? `Sent back by ${run.sentBackBy}${run.sentBackAt ? `, ${when(run.sentBackAt)}` : ""}: see the note in Review.`
            : "Draft: the evaluator can still change the rule, exclude lines and clear flags.")}
          {run.trialRound && " Trial round: grade E gets an improvement letter, not removal."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <StepBar status={run.status} review={review} role={role} />
        {(run.status === "draft" && isEvaluator) && (
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy || !!submitWhy} onClick={() => void submit()}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Submit for approval</Button>
            <Why>{submitWhy || `${review.exclusions} exclusion${review.exclusions === 1 ? "" : "s"}, ${review.openFlags} open flag${review.openFlags === 1 ? "" : "s"}: the Div. Head sees them all before approving.`}</Why>
          </div>
        )}
        {(run.status === "submitted" && isHead) && (
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => setApprove(true)}><Lock /> Approve and lock…</Button>
            <Button variant="outline" className="bg-card" onClick={() => setSendBack(true)}><RotateCcw /> Send back…</Button>
          </div>
        )}
        {run.status === "draft" && !isEvaluator && (
          <div className="flex flex-wrap items-center gap-3">
            <Why>Only the evaluator can review and submit a draft.</Why>
            {actAs && <Button variant="outline" size="sm" className="bg-card" onClick={() => actAs("evaluator")}><UserRoundCog /> Act as Evaluator (showcase)</Button>}
          </div>
        )}
        {run.status === "submitted" && !isHead && (
          <div className="flex flex-wrap items-center gap-3">
            <Why>Only the Div. Head can approve, lock or send back.</Why>
            {actAs && <Button variant="outline" size="sm" className="bg-card" onClick={() => actAs("div_head")}><UserRoundCog /> Act as Div. Head (showcase)</Button>}
          </div>
        )}
      </CardContent>
      <ReasonDialog open={sendBack} onOpenChange={setSendBack} title="Send back to the evaluator" confirm="Send back"
        description="The run goes back to draft. The note is kept with the run and in the audit trail."
        label="What should change?"
        onConfirm={async (note) => {
          await api("/api/runs", { method: "POST", body: { action: "sendBack", runId: run.id, note } });
          await onDone("Sent back to the evaluator as a draft.");
        }} />
      {approve && <ApproveDialog detail={detail} onClose={() => setApprove(false)} onDone={onDone} />}
    </Card>
  );
}

/** The approval: every exclusion with its reason, the flags and the notes, then Approve and lock. */
function ApproveDialog({ detail, onClose, onDone }: { detail: RunDetail; onClose: () => void; onDone: (m?: string) => Promise<void> }) {
  const [lists, setLists] = useState<ReviewLists | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api<ReviewLists>(`/api/runs?run=${detail.run.id}&review=1`).then(setLists).catch((e) => setError(e.message)); }, [detail.run.id]);
  async function go() {
    if (!lists) return;
    setBusy(true); setError("");
    try {
      await api("/api/runs", { method: "POST", body: { action: "approve", runId: detail.run.id, exclusionsSeen: lists.exclusions.length } });
      onClose();
      await onDone(`${detail.run.period} version ${detail.run.version} is approved and locked. Buyers and management can now see it.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const graded = detail.suppliers.filter((x) => x.inScope);
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Approve and lock {detail.run.period} · version {detail.run.version}</DialogTitle>
          <DialogDescription>Once locked, the run never changes. A correction needs a new run (a new version).</DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!lists ? <Loading /> : (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span>{num(graded.length)} suppliers in scope ({detail.run.scopeRule})</span>
              <GradeCounts rows={graded} />
            </div>
            <div className="space-y-2">
              <div className="font-medium">Exclusions ({lists.exclusions.length})</div>
              {lists.exclusions.length === 0 ? <p className="text-muted-foreground">No line is excluded.</p> : (
                <ul className="divide-y rounded-lg border">
                  {lists.exclusions.map((e) => (
                    <li key={e.lineId} className="px-3 py-2">
                      <div><span className="font-mono text-xs">{e.vendorCode}</span> {e.name} · {e.metric} · PO {e.poNo}/{e.lineNo} · <span className="font-mono text-xs">{e.itemCode}</span></div>
                      <div className="text-muted-foreground">“{e.reason}” — {e.by}, {when(e.at)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="space-y-1">
              <div className="font-medium">Flags</div>
              <p className="text-muted-foreground">
                {lists.flags.filter((f) => f.status === "open").length} open, {lists.flags.filter((f) => f.status === "cleared").length} cleared with a note,
                {" "}{lists.flags.filter((f) => f.type === "real_price_change").length} real price changes. Details in the Review tab.
              </p>
            </div>
            {lists.notes.length > 0 && (
              <div className="space-y-1">
                <div className="font-medium">Notes ({lists.notes.length})</div>
                <ul className="space-y-1 text-muted-foreground">{lists.notes.slice(0, 5).map((n) => <li key={n.id}>“{n.note}” — {n.by}</li>)}</ul>
              </div>
            )}
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
              <span>I have checked every exclusion and flag above.</span>
            </label>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!lists || !checked || busy} onClick={() => void go()}>{busy ? <Loader2 className="animate-spin" /> : <Lock />} Approve and lock</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The Review tab: flags (clear with a note), exclusions (restore), notes (add). */
function ReviewPanel({ lists, detail, mayReview, onDone, onError }: {
  lists: ReviewLists; detail: RunDetail; mayReview: boolean; onDone: (m?: string) => Promise<void>; onError: (m: string) => void;
}) {
  const [clearing, setClearing] = useState<FlagItem | null>(null);
  const [noting, setNoting] = useState(false);
  const runId = detail.run.id;
  const ruleFlags = lists.flags.filter((f) => f.type === "rule");
  const realChanges = lists.flags.filter((f) => f.type === "real_price_change");
  async function restore(lineId: number, label: string) {
    try {
      await api("/api/runs", { method: "POST", body: { action: "restore", lineId } });
      await onDone(`${label} is counted again; the scores are recomputed.`);
    } catch (e) { onError((e as Error).message); }
  }
  const where = (f: { supplierId: number | null; vendorCode: string | null; name: string | null }) => f.supplierId
    ? <a className="hover:underline" href={supplierHref(runId, f.supplierId)}><span className="font-mono text-xs text-muted-foreground">{f.vendorCode}</span> {f.name}</a>
    : <span className="text-muted-foreground">Whole run</span>;
  return (
    <div className="space-y-4">
      {!mayReview && <p className="text-sm text-muted-foreground">Read only: {detail.run.status === "draft" ? "only the evaluator changes the review." : "the run is no longer a draft."}</p>}
      <Section title={`Flags (${ruleFlags.length})`}
        description={`Raised by the flag rules in Settings when the run was made. A "hold from scoring" flag keeps the supplier's total and grade (or the line) out until it is cleared with a note; submit waits for it. Other flags are for checking.`}>
        <DataTable rows={ruleFlags} rowKey={(f) => f.id} label="Flags" empty="No flag rule matched in this run."
          search={(f) => `${f.vendorCode} ${f.name} ${f.ruleName} ${f.poNo ?? ""}`} searchPlaceholder="Search supplier, rule or PO"
          columns={[
            { id: "status", header: "Status", sort: (f) => (f.status === "open" ? 0 : 1), filter: (f) => (f.status === "open" ? (f.holds ? "Open · holds" : "Open") : "Cleared"), nowrap: true, cell: (f) => f.status === "open"
              ? <Pill tone={f.holds ? "bad" : "info"} icon={f.holds ? <Ban /> : <Flag />}>{f.holds ? "Open · holds" : "Open"}</Pill>
              : <Pill tone="good" icon={<Check />} title={`${f.clearedBy ?? ""}${f.clearedAt ? `, ${when(f.clearedAt)}` : ""}`}>Cleared</Pill> },
            { id: "supplier", header: "Supplier", sort: (f) => f.name, cell: where },
            { id: "rule", header: "Rule", filter: (f) => f.ruleName, cell: (f) => <span><span className="font-medium">{f.ruleName}</span> <span className="text-muted-foreground">{f.condition}</span></span> },
            { id: "line", header: "Line", filter: (f) => f.metric ?? "supplier", filterLabel: "Score part", cell: (f) => f.poNo ? <span className="font-mono text-xs">{f.metric} · {f.poNo}/{f.lineNo}</span> : <span className="text-xs text-muted-foreground">Supplier</span> },
            { id: "note", header: "Note", wrap: true, cell: (f) => <span className="text-muted-foreground">{f.note ?? ""}</span> },
            { id: "act", header: <span className="sr-only">Action</span>, cell: (f) => f.status === "open" && mayReview
              ? <Button variant="outline" size="sm" className="bg-card" onClick={() => setClearing(f)}>Clear…</Button> : null },
          ]} />
      </Section>
      <Section title={`Excluded lines (${lists.exclusions.length})`} description="Lines left out of Delivery or Price, each with a reason. Exclude a line from the supplier's page. The Div. Head sees every one before approving.">
        <DataTable rows={lists.exclusions} rowKey={(e) => e.lineId} label="Excluded lines" empty="No line is excluded."
          columns={[
            { id: "supplier", header: "Supplier", sort: (e) => e.name, cell: (e) => where(e) },
            { id: "line", header: "Line", filter: (e) => e.metric, filterLabel: "Score part", cell: (e) => <span className="font-mono text-xs">{e.metric} · {e.poNo}/{e.lineNo} · {e.itemCode}</span> },
            { id: "reason", header: "Reason", wrap: true, cell: (e) => e.reason },
            { id: "by", header: "By", sort: (e) => e.at, filter: (e) => e.by, cell: (e) => <span className="text-muted-foreground">{e.by}, {when(e.at)}</span> },
            { id: "act", header: <span className="sr-only">Action</span>, cell: (e) => mayReview
              ? <Button variant="outline" size="sm" className="bg-card" onClick={() => void restore(e.lineId, `PO ${e.poNo}/${e.lineNo}`)}><Undo2 /> Restore</Button> : null },
          ]} />
      </Section>
      {realChanges.length > 0 && (
        <Section title={`Real price changes (${realChanges.length})`} description="Non-standard price lines the evaluator confirmed as real; they are scored against their base price.">
          <ul className="divide-y rounded-lg border text-sm">
            {realChanges.map((f) => <li key={f.id} className="px-3 py-2">{where(f)} · <span className="font-mono text-xs">PO {f.poNo}/{f.lineNo} · {f.itemCode}</span> <span className="text-muted-foreground">“{f.note}”</span></li>)}
          </ul>
        </Section>
      )}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1.5">
            <CardTitle>Notes ({lists.notes.length})</CardTitle>
            <CardDescription>Comments on the run, kept with it. Send-back notes appear here too.</CardDescription>
          </div>
          {mayReview && <Button variant="outline" size="sm" className="bg-card" onClick={() => setNoting(true)}><MessageSquarePlus /> Add note</Button>}
        </CardHeader>
        <CardContent>
          {lists.notes.length === 0 ? <p className="text-sm text-muted-foreground">No notes yet.</p> : (
            <ul className="divide-y text-sm">
              {lists.notes.map((n) => (
                <li key={n.id} className="py-2">
                  <div>{n.note}</div>
                  <div className="text-xs text-muted-foreground">{n.by}, {when(n.at)}{n.name ? ` · ${n.vendorCode} ${n.name}` : ""}</div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <ReasonDialog open={clearing !== null} onOpenChange={(v) => { if (!v) setClearing(null); }} title="Clear the flag" confirm="Clear flag"
        description={clearing && `${clearing.ruleName ?? "Flag"} on ${clearing.vendorCode} ${clearing.name}${clearing.poNo ? `, PO ${clearing.poNo}/${clearing.lineNo}` : ""}.${clearing.holds ? " The supplier gets its total and grade again." : ""}`}
        label="Why is it cleared? (kept in the audit trail)"
        onConfirm={async (note) => {
          await api("/api/runs", { method: "POST", body: { action: "clearFlag", flagId: clearing!.id, note } });
          await onDone("Flag cleared; the scores are recomputed.");
        }} />
      <ReasonDialog open={noting} onOpenChange={setNoting} title="Add a note to the run" confirm="Add note" label="Note"
        onConfirm={async (note) => {
          await api("/api/runs", { method: "POST", body: { action: "addNote", runId, note } });
          await onDone("Note added.");
        }} />
    </div>
  );
}

/** 1 Jul – 31 Dec 2026 */
function dateRange(start: string, end: string): string {
  const f = (d: string, year: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  return `${f(start, start.slice(0, 4) !== end.slice(0, 4))} – ${f(end, true)}`;
}
const day = (d: string | null) => (d ? dateRange(d, d).split(" – ")[1] : "none");

/** What is loaded for the chosen period's dates, so an empty run is explained before it is made. */
function CoverageLine({ period, c }: { period: PeriodItem; c: Coverage }) {
  const noPo = c.pos === 0;
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${noPo ? "border-tone-warn-border bg-tone-warn-bg text-tone-warn" : "bg-card"}`}>
      {noPo ? <TriangleAlert className="mt-0.5 size-4 shrink-0" /> : <Check className="mt-0.5 size-4 shrink-0 text-tone-good" />}
      <div className="space-y-0.5">
        <div>
          Period to run: <span className="font-medium">{period.code}</span> counts data dated <span className="font-medium">{dateRange(period.startDate, period.endDate)}</span>.
          {" "}Loaded for these dates: <span className="font-medium">{num(c.pos)}</span> PO{c.pos === 1 ? "" : "s"}, <span className="font-medium">{num(c.receipts)}</span> receipt{c.receipts === 1 ? "" : "s"}, <span className="font-medium">{num(c.ncfs)}</span> NCF{c.ncfs === 1 ? "" : "s"}.
        </div>
        <div className={noPo ? "" : "text-muted-foreground"}>
          {noPo
            ? <>No PO dated in this period is loaded yet (newest PO loaded: {day(c.latestPo)}), so PO value is Rp 0 and the AND rule puts no supplier in scope. Load the period's PO lines first (Master data → Upload and preview or Data sources), then run.</>
            : <>Newest loaded: PO {day(c.latestPo)}, receipt {day(c.latestReceipt)}. Data loaded after a run does not change it: run again for a new version, and finalise once the period's data is complete.</>}
        </div>
      </div>
    </div>
  );
}
