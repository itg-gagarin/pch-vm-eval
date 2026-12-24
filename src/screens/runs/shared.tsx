// Types and small pieces shared by the Runs screen and the supplier page.
import { Ban, Check, CircleCheck, CircleDashed, CircleX, Clock, Flag, Lock, Pencil, Send, TriangleAlert } from "lucide-react";
import type { LegendItem } from "@/components/legend";
import { APPROVAL_FLOW } from "../../../api/_lib/permissions";
import { Pill, scoreTone, type GradeBands, type Tone } from "@/components/status";
import { qualityScore } from "../../../api/_lib/runs/ncf-scores";
import type { Parameters } from "../../../api/_lib/settings/parameters";

export type Rule = "AND" | "OR";
export type RunStatus = "draft" | "submitted" | "locked";

export interface RunSettings {
  approvedBy: string | null; approvedAt: string | null;
  scope: { poValue: { on: boolean; minIdr: number; currency?: string }; grpoLines: { on: boolean; min: number } };
  currencyRates?: { currency: string; idrPerUnit: number }[];
  delivery: Parameters["delivery"];
  price: Parameters["price"];
  quality: Parameters["quality"];
  responsiveness: Parameters["responsiveness"];
  gradeBands: GradeBands;
  weights: Record<"delivery" | "quality" | "price" | "responsiveness", number>;
  priceFormula: string | null;
  /** The Delivery formula of the run (slice 17): DELIVERY_DUE_VS_ACTUAL, or the Release 1 lead-time one. */
  deliveryFormula?: string | null;
  /** Each score's formula in plain sentences, as frozen in the run (slice 18). */
  formulas?: Record<string, string[]>;
}

export interface SupplierRow {
  supplierId: number; vendorCode: string; name: string; groupCode: string; groupName: string;
  poValue: number; grpoLines: number; inAnd: boolean; inOr: boolean; inScope: boolean; reason: string | null; groupScored: boolean;
  delivery: number | null; quality: number | null; responsiveness: number | null; price: number | null; priceNonStandard: number;
  deliveryCounted: number; deliveryWaiting: number; naReasons: Record<string, string>;
  total: number | null; grade: string | null; action: string | null; openFlags: number; openHolds: number; exclusions: number;
}

/** Review state of one line (slice 8): its exclusion and flags. */
export interface LineReview {
  id: number;
  exclusion: { reason: string; by: string; at: string } | null;
  flags: { id: number; type: string; status: string; holds: boolean; note: string | null; ruleName?: string; condition?: string }[];
}
export interface FlagItem {
  id: number; type: string; status: "open" | "cleared"; holds: boolean; note: string | null; ruleName: string | null; condition: string | null;
  lineId: number | null; metric: string | null; poNo: string | null; lineNo: number | null; itemCode: string | null;
  supplierId: number | null; vendorCode: string; name: string; clearedBy: string | null; clearedAt: string | null; createdAt: string;
}
export interface ExclusionItem { lineId: number; metric: string; poNo: string; lineNo: number; itemCode: string; supplierId: number; vendorCode: string; name: string; reason: string; by: string; at: string }
export interface NoteItem { id: number; note: string; by: string; at: string; supplierId: number | null; vendorCode: string | null; name: string | null }
export interface ReviewLists { exclusions: ExclusionItem[]; flags: FlagItem[]; notes: NoteItem[] }

/** A Delivery line (slice 5). */
export interface DeliveryLine extends Partial<LineReview> {
  metric: "delivery"; status: "counted" | "not_counted_yet"; points: number | null;
  poNo: string; lineNo: number; itemCode: string; itemName?: string | null; poDate: string; requiredDate: string | null;
  leadTimeDays: number | null; leadTimeSource: string; dueDate: string | null;
  qtyOrdered: number; qtyByDue: number | null; pctByDue: number | null; reason?: string;
  /** The receipts (GRPO lines) behind the line, kept with runs from slice 9 on. */
  receipts?: { grpoNo?: string; date: string; qty?: number; returnedQty?: number; goodQty: number }[];
  /** Formula "Due vs actual date" (slice 17): what the line was due on and when it came. */
  localImport?: "Local" | "Import"; dueBasis?: string; actualBasis?: string; actualDate?: string | null;
  daysLate?: number; linePoints?: number; qtyCome?: number; pctCome?: number | null;
  deliveries?: { doc: string; date: string | null; qty: number | null }[];
  vendorCode?: string; name?: string; supplierId?: number;
}
/** An item with NCF returns (slice 6, Quality). */
export interface QualityLine {
  metric: "quality"; itemCode: string; itemName?: string | null; grpoQty: number; returnQty: number; receivedQty: number; rejectPct: number; pos: number; ncfNos: string[]; supplierRatePct: number;
}
/** One NCF and its reply (slice 6, Responsiveness). */
export interface ReplyLine {
  metric: "responsiveness"; status: "counted" | "not_counted_yet"; points: number | null;
  ncfNo: string; sentDate: string; replyDate: string | null; workingDays: number | null; reason?: string;
}
/** One Price line (slice 7). */
export interface PriceLine extends Partial<LineReview> {
  metric: "price"; status: "counted" | "not_scored" | "non_standard"; points: number | null;
  itemCode: string; uom: string; poNo: string; lineNo: number; poDate: string; qty: number;
  unitPrice?: number; medianPrice?: number; diffFromMedianPct?: number;
  baseMonth?: string; monthsBack?: number; basePrice?: number; baseLines?: number; changePct?: number; allowancePct?: number;
  /** No earlier-month base: full points (24 Dec 2026). */
  noBase?: boolean; baseNote?: string;
  /** PO currency and SAP's rate, for a PO not in IDR; the unit price is in IDR (SAP's amount). */
  currency?: string; sapRate?: number | null;
  reason?: string; why?: string; vendorCode?: string; name?: string; supplierId?: number;
  /** The item's name from master data (not part of the score). */
  itemName?: string | null;
  ifReal?: { points: number; baseMonth: string; basePrice: number; changePct: number; allowancePct: number } | null; ifRealWhy?: string | null;
}
export type AnyLine = DeliveryLine | QualityLine | ReplyLine | PriceLine;
export interface Estimate { itemCode: string | null; poCount: number; medianDays: number; roundedDays: number }

export const SOURCE_LABELS: Record<string, string> = {
  agreed_item: "Agreed (item)", agreed_supplier: "Agreed (supplier)", estimate_item: "Estimate (item)",
  estimate_supplier: "Estimate (supplier)", none: "None",
};
export const METRICS = [
  { id: "delivery", label: "Delivery" }, { id: "quality", label: "Quality" },
  { id: "responsiveness", label: "Responsiveness" }, { id: "price", label: "Price" },
] as const;
export type MetricId = (typeof METRICS)[number]["id"];

export const rp = (v: number) => `Rp ${Math.round(v).toLocaleString("id-ID")}`;
export const fmt = (v: number, digits = 2) => v.toLocaleString("id-ID", { maximumFractionDigits: digits });
export const pct = (v: number | undefined | null) => (v === undefined || v === null ? "–" : `${v > 0 ? "+" : ""}${fmt(v)}%`);
/** "PT Mostbud Sejahtera" → "MS"; company forms and number-only words are skipped; one word gives two letters. */
export function initials(name: string): string {
  const words = name.replace(/^(PT|CV|UD|Tbk)\.?\s+/i, "").split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  if (words.length === 0) return "";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}
export /** A CSV file that opens in Excel (semicolons and decimal commas, for Indonesian Excel). */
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

/** The supplier page (scorecard) in a run; from the Reports menu it lives under #/reports. */
export const supplierHref = (runId: number, supplierId: number, base: "runs" | "reports" = "runs") => `#/${base}/${runId}/supplier/${supplierId}`;

/** The square with a supplier's initials, as in the reference screen. */
export function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return (
    <span aria-hidden className={size === "lg"
      ? "flex size-12 shrink-0 items-center justify-center rounded-xl border bg-card text-base font-semibold text-foreground/80"
      : "flex size-8 shrink-0 items-center justify-center rounded-lg border bg-card text-xs font-semibold text-foreground/70"}>
      {initials(name) || "?"}
    </span>
  );
}

export function RunStatusPill({ status }: { status: RunStatus }) {
  // While the approval flow is off a locked run is simply "Final" (finalised by the Div. Head or Admin).
  if (status === "locked") return <Pill tone="good" icon={<Lock />} title="Locked: its numbers never change; a correction is a new version">{APPROVAL_FLOW ? "Approved and locked" : "Final"}</Pill>;
  if (status === "submitted") return <Pill tone="info" icon={<Send />}>Submitted</Pill>;
  return <Pill tone="warn" icon={<Pencil />}>Draft</Pill>;
}

/** Scope as pills: AND, OR only, or out of scope. */
export function ScopePill({ row, rule }: { row: SupplierRow; rule: Rule }) {
  if (row.inAnd) return <Pill tone="good" icon={<CircleCheck />} title="In scope under AND and under OR">AND + OR</Pill>;
  if (row.inOr) return <Pill tone={rule === "OR" ? "good" : "warn"} icon={rule === "OR" ? <CircleCheck /> : <CircleDashed />}>OR only</Pill>;
  return <Pill tone="neutral" icon={<CircleX />} title={row.reason ?? undefined}>Out of scope</Pill>;
}

/** The review state of a line in words, for the Review column filter. A line can carry several. */
export function reviewTags(l: Partial<LineReview>): string[] {
  const out: string[] = [];
  if (l.exclusion) out.push("Excluded");
  for (const f of l.flags ?? []) {
    if (f.type === "real_price_change") out.push("Real change");
    else if (f.type === "rule") out.push(f.status === "cleared" ? "Flag cleared" : f.holds ? "Flag holding" : "Flag open");
  }
  return out.length ? [...new Set(out)] : ["Nothing to review"];
}

/** Scope in words, for the column filter. */
export function scopeText(row: SupplierRow): string {
  return row.inAnd ? "AND + OR" : row.inOr ? "OR only" : "Out of scope";
}

/**
 * An item: its name from master data on top, the code (and unit) below. The name is only
 * there to recognise the item; scoring always works on the code.
 */
export function ItemCell({ code, name, uom }: { code: string; name?: string | null; uom?: string }) {
  return (
    <span className="block leading-tight">
      <span className="block text-sm" title={name ?? undefined}>{name || <span className="text-muted-foreground italic">no name in master data</span>}</span>
      <span className="block font-mono text-xs text-muted-foreground">{code}{uom ? <span className="font-sans"> · {uom}</span> : null}</span>
    </span>
  );
}

export function deliveryText(l: DeliveryLine): string {
  if (l.status !== "counted") return "Not counted yet";
  if (l.dueBasis !== undefined) {
    // "Due vs actual date" (slice 17): points per band of days late.
    const late = l.daysLate ?? 0;
    if (l.points === 1) return late > 0 ? `On time (${late} d late, within tolerance)` : "On time";
    return `${late} day${late === 1 ? "" : "s"} late · ${fmt(l.linePoints ?? 0, 0)} pts`;
  }
  return l.points === 1 ? "On time and complete" : "Late or short";
}
export function deliveryTone(l: DeliveryLine): Tone {
  return l.status !== "counted" ? "neutral" : l.points === 1 ? "good" : (l.points ?? 0) > 0 ? "warn" : "bad";
}
export function DeliveryResult({ line }: { line: DeliveryLine }) {
  if (line.status !== "counted") return <Pill tone="neutral" icon={<Clock />} title={line.reason}>{deliveryText(line)}</Pill>;
  const tone = deliveryTone(line);
  return <Pill tone={tone} icon={tone === "good" ? <CircleCheck /> : <CircleX />} title={line.reason}>{deliveryText(line)}</Pill>;
}

export function replyText(line: ReplyLine, top: number): string {
  return line.status !== "counted" ? "Not scored yet" : `${line.points ?? 0} of ${top} points`;
}

export function ReplyResult({ line, top }: { line: ReplyLine; top: number }) {
  if (line.status !== "counted") return <Pill tone="neutral" icon={<Clock />} title={line.reason}>Not scored yet</Pill>;
  const p = line.points ?? 0;
  const tone: Tone = p === 0 ? "bad" : p / top >= 2 / 3 ? "good" : "warn";
  return <Pill tone={tone} className="nums">{p} of {top} points</Pill>;
}

const WHY_LABEL: Record<string, string> = { few_purchases: "Too few purchases", no_base: "No base price", no_value: "No qty or value" };
/** The Price result in words (also what the column filter offers). */
export function priceText(line: PriceLine, points: Parameters["price"]["points"]): string {
  if (line.status === "non_standard") return "Non-standard";
  if (line.status !== "counted") return WHY_LABEL[line.why ?? ""] ?? "Not scored";
  const pts = line.points ?? 0;
  return pts === points.cheaper && (line.changePct ?? 0) < 0 ? "Cheaper" : pts === points.above ? "Above allowance" : "Within allowance";
}
export function priceTone(l: PriceLine, p: Parameters["price"]["points"]): Tone {
  if (l.status === "non_standard") return "warn";
  if (l.status !== "counted") return "neutral";
  return l.points === p.above ? "bad" : "good";
}
export function PriceResult({ line, points }: { line: PriceLine; points: Parameters["price"]["points"] }) {
  if (line.status === "non_standard") return <Pill tone="warn" icon={<Flag />} title={line.reason}>Non-standard</Pill>;
  if (line.status !== "counted") return <Pill tone="neutral" title={line.reason}>{priceText(line, points)}</Pill>;
  const pts = line.points ?? 0;
  const word = priceText(line, points);
  return <Pill tone={pts === points.above ? "bad" : "good"} className="nums">{word} · {pts} pt{pts === 1 ? "" : "s"}</Pill>;
}

/** An item's reject % coloured by the score that rate would get in the run's quality table. */
export function rejectTone(ratePct: number, s: RunSettings): Tone {
  return scoreTone(qualityScore(ratePct, s.quality), s.gradeBands);
}

// ---- Keys for the "What do these mean?" boxes (user request 16 Dec 2026) ----

/** Where flags come from, said once for every key below. */
const FLAG_ORIGIN = "Flags are raised by the flag rules in Settings, Flag rules, when a run is made (for example \"reject % above 10\"). They ask a person to look; they do not change a score unless the rule is set to hold.";

/** The Review column of a Delivery or Price line. */
export function lineReviewLegend(): LegendItem[] {
  return [
    { term: <Pill tone="info" icon={<Flag />}>Flag</Pill>, text: <>{FLAG_ORIGIN} A blue flag is only for checking: the line still counts.</> },
    { term: <Pill tone="bad" icon={<Flag />}>Held</Pill>, text: "A flag rule set to \"hold from scoring\" matched. The line stays out of the score until the evaluator clears the flag with a note (under Runs and review, Review)." },
    { term: <Pill tone="good" icon={<Check />}>Cleared</Pill>, text: "Someone checked the flag and cleared it with a note (hover for the note). The line counts normally." },
    { term: <Pill tone="neutral" icon={<Ban />}>Excluded</Pill>, text: "The evaluator left the line out of the score on purpose, with a reason (hover to read it). Restore puts it back." },
    { term: <Pill tone="info" icon={<Check />}>Real change</Pill>, text: "Only on a non-standard price: the evaluator confirmed the price really changed, so the line is scored against its base price after all." },
  ];
}

/** The Price results, with the values from the run's own settings. */
export function priceLegend(p: Parameters["price"]): LegendItem[] {
  return [
    { term: <Pill tone="warn" icon={<Flag />}>Non-standard</Pill>, text: <>The unit price is more than {p.nonStandardPct}% above or below the <span className="font-medium text-foreground">median</span> (middle) price of the same item, in the same unit, bought from all suppliers in the period. It is <span className="font-medium text-foreground">not scored</span>: usually the item code covers different goods (a catch-all, service or fixed-asset code), or the price or unit was keyed in wrongly. Nothing has to be done. If the price change is real, the evaluator can press Real change to score it.</> },
    { term: <Pill tone="neutral">Too few purchases</Pill>, text: <>The item was bought at a standard price {p.minStandardPurchasesMoreThan} time{p.minStandardPurchasesMoreThan === 1 ? "" : "s"} or fewer in the period: too few to compare fairly. Not scored.</> },
    { term: <Pill tone="neutral">No base price</Pill>, text: <>No standard purchase of the item in the {p.baseLookbackMonths} months before, so there is nothing to compare with. Not scored.</> },
    { term: <Pill tone="good">Cheaper · {p.points.cheaper} pts</Pill>, text: <>Lower than the base price. The base price is the average standard price of the item (all suppliers) in the nearest earlier month.</> },
    { term: <Pill tone="good">Within allowance · {p.points.within} pts</Pill>, text: <>Higher than the base price, but by no more than the allowance: {p.allowancePctPerMonth}% for each month between the base month and this PO.</> },
    { term: <Pill tone="bad">Above allowance · {p.points.above} pts</Pill>, text: "Higher than the base price by more than the allowance." },
    { term: <span className="text-xs font-medium">vs median</span>, text: "How far this price is from the item's median price; the median itself is shown under it." },
  ];
}

/** The Delivery results. */
export function deliveryLegend(d: Parameters["delivery"], formula?: string | null): LegendItem[] {
  if (formula === "DELIVERY_DUE_VS_ACTUAL") {
    const top = d.bands[0];
    return [
      { term: <Pill tone="good" icon={<CircleCheck />}>On time</Pill>, text: <>{d.onTimeQtyPct}% of the ordered quantity came by the due date{d.toleranceDays ? ` plus ${d.toleranceDays} days` : ""}. Local: due on the ETA, came on the arrival registered in MRReg (ATA). Import: due on the ETD, came on the departure in Spreadsheet P1 (ATD). {top ? `${fmt(top.points, 0)} points.` : ""}</> },
      { term: <Pill tone="bad" icon={<CircleX />}>3 days late · 0 pts</Pill>, text: <>Came later than that; the points per band of days late are set in Settings (later than the last band: {fmt(d.laterPoints, 0)} points).{d.notArrived === "late" ? " A line past its due date that has not come by the run date counts as late so far." : ""}</> },
      { term: <Pill tone="neutral" icon={<Clock />}>Not counted yet</Pill>, text: <>No due date on the line (no ETA for Local, no ETD for Import), or not come yet{d.notArrived === "late" ? " and still within its due date" : ""}. Hover for the reason. No lead time is used.</> },
    ];
  }
  return [
    { term: <Pill tone="good" icon={<CircleCheck />}>On time and complete</Pill>, text: <>At least {d.onTimeQtyPct}% of the ordered quantity was received by the due date{d.toleranceDays ? ` (plus ${d.toleranceDays} days)` : ""}. The due date is the PO date plus the lead time, or the required date on the PO if that is later. 1 point.</> },
    { term: <Pill tone="bad" icon={<CircleX />}>Late or short</Pill>, text: "Less than that was received by the due date. 0 points." },
    { term: <Pill tone="neutral" icon={<Clock />}>Not counted yet</Pill>, text: "The line cannot be judged yet: for example the due date is after the end of the period, or there is no lead time and no required date. Hover for the reason." },
  ];
}

/** The Review column of the supplier list in a run. */
export function supplierReviewLegend(): LegendItem[] {
  return [
    { term: <Pill tone="bad" icon={<Ban />}>1 hold</Pill>, text: <>{FLAG_ORIGIN} A hold flag keeps the supplier&apos;s total and grade empty until the evaluator clears it with a note.</> },
    { term: <Pill tone="info" icon={<Flag />}>2</Pill>, text: "Open flags to check. They do not change the score." },
    { term: <Pill tone="neutral">1 excl.</Pill>, text: "Lines the evaluator left out of the score, each with a reason." },
    { term: <Pill tone="warn" icon={<TriangleAlert />}>3</Pill>, text: "Non-standard price lines: prices far from the item's median, not scored. See the Non-standard prices tab." },
    { term: <Pill tone="neutral">4 waiting</Pill>, text: "Delivery lines not counted yet (no due date on the line, or not come yet and still within its due date)." },
  ];
}

/** The Flags column of the PCH report. */
export function reportFlagLegend(): LegendItem[] {
  return [
    { term: <Pill tone="warn" icon={<Flag />}>1</Pill>, text: <>{FLAG_ORIGIN} Amber: flags still open.</> },
    { term: <Pill tone="good">1 ✓</Pill>, text: "Flags someone checked and cleared with a note." },
    { term: <span className="text-xs">no rank, total n/a</span>, text: "A hold flag is open: the supplier gets no total or grade until it is cleared." },
  ];
}
