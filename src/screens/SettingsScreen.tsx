// Settings (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023).
// Since 16 Dec 2026 (user request): one general set of settings, edited in place by the evaluator
// and Admin, with no approval step. A run copies them when it starts (freezeForRun), so a run keeps
// the values it was scored with. The page has a menu on the left with the scoring sections. Users and
// roles and Audit trail are in the main menu under Administration; API keys live in Master data.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Eye, Pencil, Plus, Save, Trash2, TriangleAlert, X } from "lucide-react";
import { api, ApiError } from "../api";
import { can, type Role } from "../../api/_lib/permissions";
import { ACTUAL_DATE_LABELS, DUE_DATE_LABELS, FORMULA_METRICS, GRADES, METRICS, METRIC_LABELS, type FormulaMetric, type Parameters, PO_VALUE_CURRENCY_LABELS } from "../../api/_lib/settings/parameters";
import { describeFormula } from "../../api/_lib/settings/formula-text";
import {
  ACTION_LABELS, CONDITION_LABELS, CONDITION_TARGET, CONDITION_TYPES, TARGET_LABELS, describeCondition, isListed,
  type Condition, type ConditionType, type FlagAction,
} from "../../api/_lib/settings/flags";
import { Message, PageHeader, num, when } from "@/components/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { settingsSectionsFor } from "../screens";
import { Textarea } from "@/components/ui/textarea";

// ---- what the API sends ----
interface Variant { id: number; code: string; metric: FormulaMetric; name: string; description: string | null }
interface VendorGroup { vendorGroupId: number; code: string; name: string; countryType: string; suppliers: number; show: boolean; score: boolean }
interface SupplierSwitch { supplierId: number; vendorCode: string; name: string; groupCode: string; groupName: string; show: boolean; score: boolean; updatedBy: string; updatedAt: string }
interface FlagRule { id: number; name: string; target: string; condition: Condition; action: FlagAction; active: boolean; updatedAt: string; updatedBy: string }
interface SetDetail {
  id: number; status: "draft" | "approved";
  period: { id: number; code: string; startDate: string; endDate: string; trialRound: boolean } | null;
  parameters: Parameters;
  variants: Partial<Record<FormulaMetric, { id: number; code: string; name: string }>>;
  vendorGroups: VendorGroup[]; supplierSwitches?: SupplierSwitch[]; flagRules: FlagRule[];
  copiedFromId: number | null; approvedBy: string | null; approvedAt: string | null; updatedAt: string; updatedBy: string;
  problems: Problem[]; missing: string[];
}
interface Problem { field: string; message: string }
interface Preview { checkedNow: boolean; message?: string; known?: string[]; unknown?: string[]; poLines?: number; suppliers?: number }

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Sets a value deep inside the parameters, e.g. path "quality.table.2.score". */
function setPath(obj: Parameters, path: string, value: unknown): Parameters {
  const next = clone(obj) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  let at = next as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) at = at[k] as Record<string, unknown>;
  at[keys[keys.length - 1]] = value;
  return next as unknown as Parameters;
}

/** "" stays empty (null) so the check can say what is missing; anything else becomes a number. */
const toNumber = (s: string): number | null => (s.trim() === "" ? null : Number(s.replace(",", ".")));

export function SettingsScreen({ role, section }: { role: Role; section: string }) {
  const groups = settingsSectionsFor(role);
  const all = groups.flatMap((g) => g.items);
  const current = all.find((i) => i.id === section) ?? all[0]!;
  return (
    <div className="space-y-6">
      <PageHeader title="Settings"
        description="General settings: one set for every period. Each new run copies them, so a finished run keeps the values it was scored with." />
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <nav aria-label="Settings menu" className="flex shrink-0 flex-col gap-5 lg:sticky lg:top-6 lg:w-56">
          {groups.map((g) => (
            <div key={g.group} className="flex flex-col gap-0.5">
              <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g.group}</div>
              {g.items.map((i) => (
                <a key={i.id} href={`#/settings/${i.id}`} aria-current={i.id === current.id ? "page" : undefined}
                  className={cn("rounded-md px-3 py-1.5 text-sm text-foreground/75 transition-colors hover:bg-muted hover:text-foreground",
                    i.id === current.id && "bg-card font-medium text-foreground shadow-xs ring-1 ring-border")}>
                  {i.label}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0 flex-1 space-y-4">
          <div className="space-y-1 border-b pb-4">
            <h2 className="text-lg font-semibold tracking-tight">{current.label}</h2>
            <p className="text-sm text-muted-foreground">{current.help}</p>
          </div>
          <ScoringSettings role={role} section={current.id} />
        </div>
      </div>
    </div>
  );
}

/** The general scoring settings: one set, edited in place (no approval since 16 Dec 2026). */
function ScoringSettings({ role, section }: { role: Role; section: string }) {
  const mayEdit = can(role, "settings.edit");

  const [variants, setVariants] = useState<Variant[]>([]);
  const [detail, setDetail] = useState<SetDetail | null>(null);
  const [form, setForm] = useState<Parameters | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [ruleEdit, setRuleEdit] = useState<FlagRule | "new" | null>(null);

  const editable = mayEdit && detail?.status === "draft";
  const dirty = useMemo(() => {
    if (!detail || !form) return false;
    return JSON.stringify(form) !== JSON.stringify(detail.parameters);
  }, [detail, form]);

  function show(d: SetDetail) {
    setDetail(d);
    setForm(clone(d.parameters));
    setProblems([]);
  }

  useEffect(() => {
    api<{ general: SetDetail; variants: Variant[] }>("/api/settings")
      .then((r) => { setVariants(r.variants); show(r.general); })
      .catch((e) => setError(e.message));
  }, []);
  // A new section starts without the last section's messages.
  useEffect(() => { setNotice(""); setError(""); }, [section]);

  /** Runs one change; shows the result or the error. Returns false when it failed. */
  async function act(body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await api<{ set?: SetDetail }>("/api/settings", { method: "POST", body });
      if (r.set) show(r.set);
      setNotice(done);
      return true;
    } catch (e) {
      const err = e as ApiError;
      setError(err.message);
      const p = (err.body as { problems?: Problem[] } | null)?.problems;
      if (p) setProblems(p);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const problemFor = (prefix: string) => problems.filter((p) => p.field === prefix || p.field.startsWith(prefix + ".")).map((p) => p.message);
  const field = (path: string) => ({ problems: problems.filter((p) => p.field === path).map((p) => p.message) });
  const change = (path: string, value: unknown) => form && setForm(setPath(form, path, value));

  if (!detail || !form) return error ? <Message kind="error">{error}</Message> : <p className="py-6 text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Last change by {detail.updatedBy}, {when(detail.updatedAt)}.{!mayEdit && " Your role can read these settings, not change them."}
      </p>
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>
      {detail.missing.length > 0 && (
        <Alert className="border-tone-warn-border bg-tone-warn-bg text-tone-warn">
          <TriangleAlert className="text-tone-warn" />
          <AlertTitle>A run needs these filled in first</AlertTitle>
          <AlertDescription className="text-tone-warn">
            <ul className="list-disc pl-5">{detail.missing.map((m) => <li key={m}>{m}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}

        <Tabs value={section}>
          {/* ---------- Weights and grades ---------- */}
          <TabsContent value="weights" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Weights</CardTitle>
                <CardDescription>
                  The share of each score in the total, in %. They must add up to 100. A score with no data (n/a) gives its weight to the others (SPEC 3.8).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {METRICS.map((m) => (
                    <NumberField key={m} id={`w-${m}`} label={METRIC_LABELS[m]} suffix="%" value={form.weights[m]} disabled={!editable}
                      onChange={(v) => change(`weights.${m}`, v)} {...field(`weights.${m}`)} />
                  ))}
                </div>
                <WeightTotal weights={form.weights} />
                <FieldProblems messages={problems.filter((p) => p.field === "weights").map((p) => p.message)} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Grade bands</CardTitle>
                <CardDescription>
                  The lowest total for each grade. A total below D's minimum is grade E. The cut-offs still need the owner's confirmation (SPEC Q-01); a run needs all four.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                  {GRADES.map((g) => (
                    <NumberField key={g} id={`grade-${g}`} label={`Grade ${g} from`} value={form.gradeBands[g]} disabled={!editable}
                      onChange={(v) => change(`gradeBands.${g}`, v)} placeholder="not set" {...field(`gradeBands.${g}`)} />
                  ))}
                  <div className="space-y-1.5">
                    <Label>Grade E</Label>
                    <div className="flex h-9 items-center text-sm text-muted-foreground">below D</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------- Scoring tables ---------- */}
          <TabsContent value="tables" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Delivery</CardTitle>
                <CardDescription>
                  Which date a PO line is due and which date it really came, for Local and Import suppliers (Local / Import comes from the vendor group name), and the points by days late. No lead time is used.
                  Interim choices until the owner confirms SPEC Q-46, Q-47 and Q-50.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <ChoiceField id="d-ldue" label="Local: due on" value={form.delivery.localDue} disabled={!editable} onChange={(v) => change("delivery.localDue", v)}
                    options={(["eta_first", "eta_latest", "required_first", "required_latest"] as const).map((k) => [k, DUE_DATE_LABELS[k]])} {...field("delivery.localDue")} />
                  <ChoiceField id="d-lact" label="Local: came on" value={form.delivery.localActual} disabled={!editable} onChange={(v) => change("delivery.localActual", v)}
                    options={(["ata", "grpo"] as const).map((k) => [k, ACTUAL_DATE_LABELS[k]])} {...field("delivery.localActual")} />
                  <ChoiceField id="d-idue" label="Import: due on" value={form.delivery.importDue} disabled={!editable} onChange={(v) => change("delivery.importDue", v)}
                    options={(["etd_first", "etd_latest", "required_first", "required_latest"] as const).map((k) => [k, DUE_DATE_LABELS[k] + (k.startsWith("etd") ? " (line, else PO header)" : "")])} {...field("delivery.importDue")} />
                  <ChoiceField id="d-iact" label="Import: came on" value={form.delivery.importActual} disabled={!editable} onChange={(v) => change("delivery.importActual", v)}
                    options={(["atd", "ata", "grpo"] as const).map((k) => [k, ACTUAL_DATE_LABELS[k]])} {...field("delivery.importActual")} />
                  <ChoiceField id="d-nodue" label="A line without that due date" value={form.delivery.noDueDate} disabled={!editable} onChange={(v) => change("delivery.noDueDate", v)}
                    options={[["not_counted", "Not counted (listed as a data problem)"], ["required_date", "Due on the PO line delivery date instead"]]} {...field("delivery.noDueDate")} />
                  <ChoiceField id="d-notcome" label="Past due and not come by the run date" value={form.delivery.notArrived} disabled={!editable} onChange={(v) => change("delivery.notArrived", v)}
                    options={[["late", "Counted as late, days late so far"], ["not_counted", "Not counted yet"]]} {...field("delivery.notArrived")} />
                  <NumberField id="d-qty" label="Came when this share of the ordered quantity has come" suffix="%" value={form.delivery.onTimeQtyPct} disabled={!editable}
                    onChange={(v) => change("delivery.onTimeQtyPct", v)} {...field("delivery.onTimeQtyPct")} />
                  <NumberField id="d-tol" label="Tolerance" suffix="days" value={form.delivery.toleranceDays} disabled={!editable}
                    onChange={(v) => change("delivery.toleranceDays", v)} {...field("delivery.toleranceDays")} />
                </div>
                <div className="space-y-2">
                  <Label>Points by days late (after the tolerance)</Label>
                  <RowsTable
                    headers={["Up to … days late", "Points (0-100)"]}
                    rows={form.delivery.bands.map((b) => [b.upToDaysLate, b.points])}
                    disabled={!editable}
                    onChange={(i, col, v) => change(`delivery.bands.${i}.${col === 0 ? "upToDaysLate" : "points"}`, v)}
                    onAdd={() => change("delivery.bands", [...form.delivery.bands, { upToDaysLate: null, points: null }])}
                    onRemove={(i) => change("delivery.bands", form.delivery.bands.filter((_, j) => j !== i))}
                    label="delivery band"
                  />
                  <div className="max-w-xs">
                    <NumberField id="d-later" label="Points when later than the last row" value={form.delivery.laterPoints} disabled={!editable}
                      onChange={(v) => change("delivery.laterPoints", v)} {...field("delivery.laterPoints")} />
                  </div>
                  <FieldProblems messages={problemFor("delivery.bands")} />
                </div>
                <FormulaText lines={describeFormula("delivery", detail.variants.delivery?.code, form)} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Quality table</CardTitle>
                <CardDescription>Reject % of an item turns into a score: up to the limit in a row gives that row's score (SPEC 3.5).</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <RowsTable
                  headers={["Reject % up to", "Score"]}
                  rows={form.quality.table.map((r) => [r.upToPct, r.score])}
                  disabled={!editable}
                  onChange={(i, col, v) => change(`quality.table.${i}.${col === 0 ? "upToPct" : "score"}`, v)}
                  onAdd={() => change("quality.table", [...form.quality.table, { upToPct: null, score: null }])}
                  onRemove={(i) => change("quality.table", form.quality.table.filter((_, j) => j !== i))}
                  label="quality row"
                />
                <div className="max-w-xs">
                  <NumberField id="q-above" label="Score above the last row" value={form.quality.aboveScore} disabled={!editable}
                    onChange={(v) => change("quality.aboveScore", v)} {...field("quality.aboveScore")} />
                </div>
                <FieldProblems messages={problemFor("quality.table")} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Responsiveness points</CardTitle>
                <CardDescription>Points for a reply to an NCF within so many working days (SPEC 3.6).</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <RowsTable
                  headers={["Reply within (working days)", "Points"]}
                  rows={form.responsiveness.points.map((r) => [r.upToDays, r.points])}
                  disabled={!editable}
                  onChange={(i, col, v) => change(`responsiveness.points.${i}.${col === 0 ? "upToDays" : "points"}`, v)}
                  onAdd={() => change("responsiveness.points", [...form.responsiveness.points, { upToDays: null, points: null }])}
                  onRemove={(i) => change("responsiveness.points", form.responsiveness.points.filter((_, j) => j !== i))}
                  label="responsiveness row"
                />
                <div className="grid max-w-xl gap-4 sm:grid-cols-2">
                  <NumberField id="r-slow" label="Points for a slower reply" value={form.responsiveness.slowOrNoReplyPoints} disabled={!editable}
                    onChange={(v) => change("responsiveness.slowOrNoReplyPoints", v)} {...field("responsiveness.slowOrNoReplyPoints")} />
                  <NumberField id="r-none" label="No reply counts as 0 after" suffix="days" value={form.responsiveness.noReplyZeroAfterDays} disabled={!editable}
                    onChange={(v) => change("responsiveness.noReplyZeroAfterDays", v)} {...field("responsiveness.noReplyZeroAfterDays")} />
                </div>
                <FieldProblems messages={problemFor("responsiveness.points")} />
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------- Scope, price, calendar ---------- */}
          <TabsContent value="scope" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Scope tests</CardTitle>
                <CardDescription>Which suppliers get a score. AND or OR is chosen on the run screen (SPEC 3.3).</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-6 sm:grid-cols-2">
                <div className="space-y-3">
                  <SwitchRow id="s-po" label="PO value in the period" checked={form.scope.poValue.on} disabled={!editable} onChange={(v) => change("scope.poValue.on", v)} />
                  <NumberField id="s-po-min" label="At least (Rp)" value={form.scope.poValue.minIdr} disabled={!editable || !form.scope.poValue.on}
                    onChange={(v) => change("scope.poValue.minIdr", v)} hint={form.scope.poValue.minIdr ? `Rp ${num(form.scope.poValue.minIdr)}` : undefined} {...field("scope.poValue.minIdr")} />
                  {/* Decision 24 Dec 2026 (SPEC Q-05): currency follows SAP. Every PO counts at the IDR amount SAP gives per line. */}
                  <p className="text-xs text-muted-foreground">
                    Every PO counts, in any currency, at the IDR amount SAP gives per line (LineTotal). A PO in USD, CNY… is converted by SAP at its own rate; the app keeps no rates.
                    {form.scope.poValue.currency && form.scope.poValue.currency !== "sap_idr" && <> These settings still say "{PO_VALUE_CURRENCY_LABELS[form.scope.poValue.currency]}": <button type="button" className="underline" disabled={!editable} onClick={() => change("scope.poValue.currency", "sap_idr")}>switch to SAP's IDR amount</button>.</>}
                  </p>
                </div>
                <div className="space-y-3">
                  <SwitchRow id="s-grpo" label="GRPO receipt lines in the period" checked={form.scope.grpoLines.on} disabled={!editable} onChange={(v) => change("scope.grpoLines.on", v)} />
                  <NumberField id="s-grpo-min" label="At least (lines)" value={form.scope.grpoLines.min} disabled={!editable || !form.scope.grpoLines.on}
                    onChange={(v) => change("scope.grpoLines.min", v)} {...field("scope.grpoLines.min")} />
                </div>
                <div className="sm:col-span-2"><FieldProblems messages={problems.filter((p) => p.field === "scope").map((p) => p.message)} /></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Price</CardTitle>
                <CardDescription>Which purchases count and how a price change gets points (SPEC 3.7).</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <NumberField id="p-ns" label="Non-standard when the quantity differs by more than" suffix="%" value={form.price.nonStandardPct} disabled={!editable}
                  onChange={(v) => change("price.nonStandardPct", v)} {...field("price.nonStandardPct")} />
                {form.price.minStandardPurchasesMoreThan > 0 && (
                  <NumberField id="p-min" label="Score an item with more than … standard purchases (0 = no limit)" value={form.price.minStandardPurchasesMoreThan} disabled={!editable}
                    onChange={(v) => change("price.minStandardPurchasesMoreThan", v)} {...field("price.minStandardPurchasesMoreThan")} />
                )}
                <NumberField id="p-look" label="Base price looks back" suffix="months" value={form.price.baseLookbackMonths} disabled={!editable}
                  onChange={(v) => change("price.baseLookbackMonths", v)} {...field("price.baseLookbackMonths")} />
                <NumberField id="p-allow" label="Allowance per month" suffix="%" value={form.price.allowancePctPerMonth} disabled={!editable}
                  onChange={(v) => change("price.allowancePctPerMonth", v)} {...field("price.allowancePctPerMonth")} />
                <NumberField id="p-above" label="Points: above the allowance" value={form.price.points.above} disabled={!editable}
                  onChange={(v) => change("price.points.above", v)} {...field("price.points.above")} />
                <NumberField id="p-within" label="Points: within the allowance" value={form.price.points.within} disabled={!editable}
                  onChange={(v) => change("price.points.within", v)} {...field("price.points.within")} />
                <NumberField id="p-cheaper" label="Points: cheaper than the base" value={form.price.points.cheaper} disabled={!editable}
                  onChange={(v) => change("price.points.cheaper", v)} {...field("price.points.cheaper")} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Working-day calendar</CardTitle>
                <CardDescription>Used to count reply days. Holidays come from the holiday upload. Mon-Fri or Mon-Sat is not decided yet (OPEN-2).</CardDescription>
              </CardHeader>
              <CardContent className="max-w-xs space-y-1.5">
                <Label htmlFor="cal-week">Working week</Label>
                <Select value={form.calendar.workingWeek ?? ""} disabled={!editable} onValueChange={(v) => change("calendar.workingWeek", v)}>
                  <SelectTrigger id="cal-week" aria-label="Working week" className="w-full"><SelectValue placeholder="Not chosen" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mon-fri">Monday to Friday</SelectItem>
                    <SelectItem value="mon-sat">Monday to Saturday</SelectItem>
                  </SelectContent>
                </Select>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------- Formulas ---------- */}
          <TabsContent value="formulas">
            <Card>
              <CardHeader>
                <CardTitle>Formulas</CardTitle>
                <CardDescription>
                  Each score uses one formula from the built-in list, with the numbers set on the other Settings pages; below each, the formula in words with today's numbers. A run freezes both, so later edits change the next run only.
                  A new (dedicated) formula for a score is added by the app builder after a change request, without changing the others (OPEN-9, SPEC Q-51).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {FORMULA_METRICS.map((m) => {
                  const options = variants.filter((v) => v.metric === m);
                  const chosen = detail.variants[m];
                  const desc = options.find((v) => v.id === chosen?.id)?.description;
                  return (
                    <div key={m} className="grid gap-2 border-b pb-4 last:border-0 last:pb-0 sm:grid-cols-[10rem_1fr]">
                      <Label htmlFor={`v-${m}`} className="pt-2">{METRIC_LABELS[m]}</Label>
                      <div className="space-y-1.5">
                        <Select value={chosen ? String(chosen.id) : ""} disabled={!editable || busy}
                          onValueChange={(v) => void act({ action: "chooseVariant", metric: m, variantId: Number(v) }, `${METRIC_LABELS[m]} formula saved.`)}>
                          <SelectTrigger id={`v-${m}`} aria-label={`${METRIC_LABELS[m]} formula`} className="w-full max-w-md"><SelectValue placeholder="Not chosen" /></SelectTrigger>
                          <SelectContent>{options.map((v) => <SelectItem key={v.id} value={String(v.id)}>{v.name}</SelectItem>)}</SelectContent>
                        </Select>
                        <p className="text-sm text-muted-foreground">{desc ?? (m === "price" ? "Not decided yet (OPEN-1). Must be chosen before a run." : "")}</p>
                        {chosen && <FormulaText lines={describeFormula(m, chosen.code, form)} />}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------- Vendor groups ---------- */}
          <TabsContent value="groups">
            <Card>
              <CardHeader>
                <CardTitle>Vendor groups</CardTitle>
                <CardDescription>
                  Show: the group appears in lists and reports. Score: its suppliers get a score. Both are on by default (SPEC 3.3). Groups come from the supplier upload.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {detail.vendorGroups.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No vendor groups yet. Upload the supplier file first.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Local / Import</TableHead><TableHead className="text-right">Suppliers</TableHead><TableHead>Show</TableHead><TableHead>Score</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {detail.vendorGroups.map((g) => (
                        <TableRow key={g.vendorGroupId}>
                          <TableCell className="font-mono text-xs">{g.code}</TableCell>
                          <TableCell>{g.name}</TableCell>
                          <TableCell>{g.countryType}</TableCell>
                          <TableCell className="text-right tabular-nums">{num(g.suppliers)}</TableCell>
                          {(["show", "score"] as const).map((k) => (
                            <TableCell key={k}>
                              <Switch aria-label={`${k === "show" ? "Show" : "Score"} ${g.name}`} checked={g[k]} disabled={!editable || busy}
                                onCheckedChange={(v) => void act({ action: "setVendorGroup", vendorGroupId: g.vendorGroupId, show: k === "show" ? v : g.show, score: k === "score" ? v : g.score },
                                  `${g.name}: ${k === "show" ? "Show" : "Score"} ${v ? "on" : "off"}.`)} />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <SupplierSwitches switches={detail.supplierSwitches ?? []} groups={detail.vendorGroups} editable={editable} busy={busy}
              onSet={(x, show, score) => void act({ action: "setSupplier", supplierId: x.supplierId, show, score }, `${x.vendorCode}: Show ${show ? "on" : "off"}, Score ${score ? "on" : "off"}.`)}
              onReset={(x) => void act({ action: "setSupplier", supplierId: x.supplierId, reset: true }, `${x.vendorCode} follows its vendor group again.`)} />
          </TabsContent>

          {/* ---------- Flag rules ---------- */}
          <TabsContent value="flags">
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                <div className="space-y-1.5">
                  <CardTitle>Flag rules</CardTitle>
                  <CardDescription>Flags show on the review list, scorecard and PCH report. Inactive rules are kept but not used in runs (SPEC 3.10).</CardDescription>
                </div>
                {editable && <Button size="sm" onClick={() => setRuleEdit("new")}><Plus /> Add rule</Button>}
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Name</TableHead><TableHead>Flags</TableHead><TableHead>Condition</TableHead><TableHead>Action</TableHead><TableHead>Active</TableHead>{editable && <TableHead />}</TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.flagRules.map((r) => (
                      <TableRow key={r.id} className={r.active ? "" : "text-muted-foreground"}>
                        <TableCell className="font-medium">{r.name}</TableCell>
                        <TableCell>{TARGET_LABELS[r.target as keyof typeof TARGET_LABELS] ?? r.target}</TableCell>
                        <TableCell className="max-w-xs truncate" title={describeCondition(r.condition)}>{describeCondition(r.condition)}</TableCell>
                        <TableCell>{r.action === "hold_from_scoring" ? <Badge variant="outline" className="border-tone-warn-border bg-tone-warn-bg text-tone-warn">Hold from scoring</Badge> : "Mark"}</TableCell>
                        <TableCell>{r.active ? "Yes" : "No"}</TableCell>
                        {editable && (
                          <TableCell className="text-right whitespace-nowrap">
                            <Button variant="ghost" size="icon-sm" aria-label={`Edit ${r.name}`} onClick={() => setRuleEdit(r)}><Pencil /></Button>
                            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.name}`} disabled={busy} onClick={() => {
                              if (confirm(`Remove the rule "${r.name}"?`)) void act({ action: "removeFlagRule", id: r.id }, `Rule "${r.name}" removed.`);
                            }}><Trash2 /></Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                    {detail.flagRules.length === 0 && (
                      <TableRow><TableCell colSpan={6} className="text-muted-foreground">No flag rules.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          {editable && (
            <div className="sticky bottom-0 z-10 -mx-1 flex items-center justify-end gap-3 border-t bg-background/95 px-1 py-3 backdrop-blur">
              {dirty ? <span className="text-sm text-tone-warn">Unsaved changes in the values</span> : <span className="text-sm text-muted-foreground">Values saved</span>}
              <Button variant="outline" disabled={!dirty || busy} onClick={() => show(detail)}><X /> Undo changes</Button>
              <Button disabled={!dirty || busy} onClick={() => void act({ action: "saveParameters", parameters: form }, "Values saved.")}>
                <Save /> Save values
              </Button>
            </div>
          )}
        </Tabs>

      {ruleEdit !== null && detail && (
        <FlagRuleDialog
          rule={ruleEdit === "new" ? null : ruleEdit}
          busy={busy}
          onClose={() => setRuleEdit(null)}
          onSave={async (body, name) => {
            const ok = await act({ action: "saveFlagRule", ...body }, `Rule "${name}" saved.`);
            if (ok) setRuleEdit(null);
          }}
        />
      )}
    </div>
  );
}

// ---- small pieces ----

/** A formula in plain sentences, with the numbers in force (slice 18). */
function FormulaText({ lines }: { lines: string[] }) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
      <p className="mb-1 text-xs font-medium text-muted-foreground">The formula with these settings</p>
      <ul className="list-disc space-y-0.5 pl-5">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
    </div>
  );
}

/** A choice from a short list, with its problems. */
function ChoiceField({ id, label, value, options, disabled, onChange, problems }: {
  id: string; label: string; value: string; options: (readonly [string, string])[]; disabled: boolean; onChange: (v: string) => void; problems: string[];
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label={label} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
      </Select>
      <FieldProblems messages={problems} />
    </div>
  );
}

function FieldProblems({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return <p className="text-sm text-destructive">{[...new Set(messages)].join(" ")}</p>;
}

function NumberField(props: {
  id: string; label: string; value: number | null; onChange: (v: number | null) => void;
  disabled?: boolean; suffix?: string; placeholder?: string; hint?: string; problems?: string[];
}) {
  const invalid = (props.problems?.length ?? 0) > 0;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <div className="flex items-center gap-2">
        <Input id={props.id} inputMode="decimal" value={props.value ?? ""} placeholder={props.placeholder} disabled={props.disabled}
          aria-invalid={invalid || undefined} className="tabular-nums"
          onChange={(e) => props.onChange(toNumber(e.target.value))} />
        {props.suffix && <span className="text-sm text-muted-foreground">{props.suffix}</span>}
      </div>
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
      <FieldProblems messages={props.problems ?? []} />
    </div>
  );
}

function WeightTotal({ weights }: { weights: Record<string, number | null> }) {
  const sum = Object.values(weights).reduce<number>((s, v) => s + (typeof v === "number" && Number.isFinite(v) ? v : 0), 0);
  const ok = sum === 100;
  return (
    <p className={`text-sm ${ok ? "text-muted-foreground" : "font-medium text-destructive"}`}>
      Total: {sum}% {ok ? "" : "(must be 100%)"}
    </p>
  );
}

function SwitchRow({ id, label, checked, disabled, onChange }: { id: string; label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

function RowsTable(props: {
  headers: [string, string]; rows: (number | null)[][]; disabled: boolean; label: string;
  onChange: (row: number, col: number, v: number | null) => void; onAdd: () => void; onRemove: (row: number) => void;
}) {
  return (
    <div className="max-w-md">
      <Table>
        <TableHeader>
          <TableRow><TableHead>{props.headers[0]}</TableHead><TableHead>{props.headers[1]}</TableHead>{!props.disabled && <TableHead />}</TableRow>
        </TableHeader>
        <TableBody>
          {props.rows.map((r, i) => (
            <TableRow key={i}>
              {r.map((v, col) => (
                <TableCell key={col} className="py-1">
                  <Input aria-label={`${props.headers[col]}, row ${i + 1}`} inputMode="decimal" className="h-8 tabular-nums" value={v ?? ""} disabled={props.disabled}
                    onChange={(e) => props.onChange(i, col, toNumber(e.target.value))} />
                </TableCell>
              ))}
              {!props.disabled && (
                <TableCell className="w-10 py-1">
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${props.label} ${i + 1}`} onClick={() => props.onRemove(i)}><X /></Button>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!props.disabled && <Button variant="outline" size="sm" className="mt-2" onClick={props.onAdd}><Plus /> Add row</Button>}
    </div>
  );
}

function FlagRuleDialog({ rule, busy, onClose, onSave }: {
  rule: FlagRule | null; busy: boolean; onClose: () => void;
  onSave: (body: Record<string, unknown>, name: string) => void;
}) {
  const c = rule?.condition;
  const [name, setName] = useState(rule?.name ?? "");
  const [type, setType] = useState<ConditionType>(c?.type ?? "listed_suppliers");
  const [codes, setCodes] = useState(c && "codes" in c ? c.codes.join("\n") : "");
  const [pct, setPct] = useState(c?.type === "price_change_over" ? String(c.pct) : "");
  const [metric, setMetric] = useState<"delivery" | "quality">(c?.type === "metric_below" ? c.metric : "delivery");
  const [below, setBelow] = useState(c?.type === "metric_below" ? String(c.below) : "");
  const [action, setAction] = useState<FlagAction>(rule?.action ?? "mark");
  const [active, setActive] = useState(rule?.active ?? true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState("");

  function condition(): Record<string, unknown> {
    if (isListed(type)) return { type, codes };
    if (type === "price_change_over") return { type, pct: toNumber(pct) };
    if (type === "metric_below") return { type, metric, below: toNumber(below) };
    return { type };
  }

  async function runPreview() {
    setPreview(null); setPreviewError("");
    try {
      const r = await api<{ preview: Preview }>("/api/settings", { method: "POST", body: { action: "previewFlagRule", condition: condition() } });
      setPreview(r.preview);
    } catch (e) {
      setPreviewError((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rule ? "Edit flag rule" : "Add flag rule"}</DialogTitle>
          <DialogDescription>What the rule flags follows from the condition. Condition types are still to confirm in WOZ S2.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="fr-name">Name</Label>
            <Input id="fr-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fr-type">Condition</Label>
            <Select value={type} onValueChange={(v) => { setType(v as ConditionType); setPreview(null); }}>
              <SelectTrigger id="fr-type" aria-label="Condition" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{CONDITION_TYPES.map((t) => <SelectItem key={t} value={t}>{CONDITION_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Flags: {TARGET_LABELS[CONDITION_TARGET[type]]}</p>
          </div>
          {isListed(type) && (
            <div className="space-y-1.5">
              <Label htmlFor="fr-codes">{type === "listed_suppliers" ? "Vendor codes" : type === "listed_items" ? "Item codes" : "Vendor group codes"}</Label>
              <Textarea id="fr-codes" rows={4} value={codes} onChange={(e) => { setCodes(e.target.value); setPreview(null); }} placeholder="One per line, or separated by commas" className="font-mono text-sm" />
            </div>
          )}
          {type === "price_change_over" && (
            <NumberField id="fr-pct" label="Price change over" suffix="%" value={toNumber(pct)} onChange={(v) => setPct(v === null ? "" : String(v))} />
          )}
          {type === "metric_below" && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="fr-metric">Score</Label>
                <Select value={metric} onValueChange={(v) => setMetric(v as "delivery" | "quality")}>
                  <SelectTrigger id="fr-metric" aria-label="Score" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="delivery">Delivery</SelectItem><SelectItem value="quality">Quality</SelectItem></SelectContent>
                </Select>
              </div>
              <NumberField id="fr-below" label="Below" value={toNumber(below)} onChange={(v) => setBelow(v === null ? "" : String(v))} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fr-action">Action</Label>
            <Select value={action} onValueChange={(v) => setAction(v as FlagAction)}>
              <SelectTrigger id="fr-action" aria-label="Action" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(ACTION_LABELS) as FlagAction[]).map((a) => <SelectItem key={a} value={a}>{ACTION_LABELS[a]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <SwitchRow id="fr-active" label="Active (used in runs)" checked={active} onChange={setActive} />

          <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
            <Button variant="outline" size="sm" onClick={() => void runPreview()}><Eye /> Preview matches</Button>
            {previewError && <p className="text-destructive">{previewError}</p>}
            {preview && (preview.checkedNow ? (
              <PreviewText preview={preview} />
            ) : <p className="text-muted-foreground">{preview.message}</p>)}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={() => onSave({ id: rule?.id ?? null, rule: { name, action, active, condition: condition() } }, name)}><Save /> Save rule</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PreviewText({ preview }: { preview: Preview }): ReactNode {
  return (
    <div className="space-y-1">
      <p>Matches <strong>{num(preview.poLines ?? 0)}</strong> PO lines from <strong>{num(preview.suppliers ?? 0)}</strong> suppliers in this period.</p>
      {(preview.unknown?.length ?? 0) > 0 && (
        <p className="text-tone-warn">Not loaded yet (check the code or upload the master data): {preview.unknown!.join(", ")}</p>
      )}
    </div>
  );
}

/**
 * Show and Score for single suppliers (user request 24 Dec 2026). A supplier's own switches win over
 * its vendor group's; "Follow group" removes them. Show applies at once to every run; Score to runs
 * made from now on.
 */
function SupplierSwitches({ switches, groups, editable, busy, onSet, onReset }: {
  switches: SupplierSwitch[]; groups: VendorGroup[]; editable: boolean; busy: boolean;
  onSet: (x: { supplierId: number; vendorCode: string }, show: boolean, score: boolean) => void;
  onReset: (x: { supplierId: number; vendorCode: string }) => void;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: number; vendorCode: string; name: string; groupCode: string; groupName: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setFound(null); return; }
    const t = setTimeout(() => {
      api<{ rows: { id: number; vendorCode: string; name: string; groupCode: string; groupName: string }[] }>(`/api/master?type=suppliers&q=${encodeURIComponent(text)}&limit=20`)
        .then((r) => { setFound(r.rows); setError(null); }).catch((e) => setError((e as Error).message));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const groupOf = (code: string) => groups.find((g) => g.code === code);
  const own = new Map(switches.map((x) => [x.supplierId, x]));
  const rows = [
    ...switches.map((x) => ({ supplierId: x.supplierId, vendorCode: x.vendorCode, name: x.name, groupCode: x.groupCode, groupName: x.groupName })),
    ...(found ?? []).filter((f) => !own.has(Number(f.id))).map((f) => ({ supplierId: Number(f.id), vendorCode: f.vendorCode, name: f.name, groupCode: f.groupCode, groupName: f.groupName })),
  ];
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Single suppliers</CardTitle>
        <CardDescription>
          A supplier's own Show and Score win over its vendor group's. Show applies at once, in every run; Score applies to runs made from now on.
          "Follow group" removes the supplier's own switches.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input aria-label="Find a supplier" placeholder="Find a supplier by vendor code or name (2 letters or more)" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-md" />
        {error && <Message kind="error">{error}</Message>}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{q.trim().length >= 2 && found ? "No supplier found." : "No supplier has its own switches. Every supplier follows its vendor group."}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Vendor code</TableHead><TableHead>Name</TableHead><TableHead>Vendor group</TableHead><TableHead>Show</TableHead><TableHead>Score</TableHead><TableHead /></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((x) => {
                const mine = own.get(x.supplierId);
                const g = groupOf(x.groupCode);
                const show = mine?.show ?? g?.show ?? true;
                const score = mine?.score ?? g?.score ?? true;
                return (
                  <TableRow key={x.supplierId}>
                    <TableCell className="font-mono text-xs">{x.vendorCode}</TableCell>
                    <TableCell>{x.name}</TableCell>
                    <TableCell className="text-sm">{x.groupName} <span className="text-xs text-muted-foreground">({x.groupCode})</span></TableCell>
                    {(["show", "score"] as const).map((k) => (
                      <TableCell key={k}>
                        <Switch aria-label={`${k === "show" ? "Show" : "Score"} ${x.vendorCode}`} checked={k === "show" ? show : score} disabled={!editable || busy}
                          onCheckedChange={(v) => onSet(x, k === "show" ? v : show, k === "score" ? v : score)} />
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      {mine
                        ? <Button size="xs" variant="outline" disabled={!editable || busy} onClick={() => onReset(x)}>Follow group</Button>
                        : <span className="text-xs text-muted-foreground">Follows group</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
