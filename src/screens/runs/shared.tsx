// Types and small pieces shared by the Runs screen and the supplier page.
import { CircleCheck, CircleDashed, CircleX, Clock, Flag, Lock, Pencil, Send } from "lucide-react";
import { Pill, scoreTone, type GradeBands, type Tone } from "@/components/status";
import { qualityScore } from "../../../api/_lib/runs/ncf-scores";
import type { Parameters } from "../../../api/_lib/settings/parameters";

export type Rule = "AND" | "OR";
export type RunStatus = "draft" | "submitted" | "locked";

export interface RunSettings {
  approvedBy: string | null; approvedAt: string | null;
  scope: { poValue: { on: boolean; minIdr: number }; grpoLines: { on: boolean; min: number } };
  delivery: Parameters["delivery"];
  price: Parameters["price"];
  quality: Parameters["quality"];
  responsiveness: Parameters["responsiveness"];
  gradeBands: GradeBands;
  weights: Record<"delivery" | "quality" | "price" | "responsiveness", number>;
  priceFormula: string | null;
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
  poNo: string; lineNo: number; itemCode: string; poDate: string; requiredDate: string | null;
  leadTimeDays: number | null; leadTimeSource: string; dueDate: string | null;
  qtyOrdered: number; qtyByDue: number | null; pctByDue: number | null; reason?: string;
  /** The receipts (GRPO lines) behind the line, kept with runs from slice 9 on. */
  receipts?: { grpoNo?: string; date: string; qty?: number; returnedQty?: number; goodQty: number }[];
  vendorCode?: string; name?: string; supplierId?: number;
}
/** An item with NCF returns (slice 6, Quality). */
export interface QualityLine {
  metric: "quality"; itemCode: string; grpoQty: number; returnQty: number; receivedQty: number; rejectPct: number; pos: number; ncfNos: string[]; supplierRatePct: number;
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
  reason?: string; why?: string; vendorCode?: string; name?: string; supplierId?: number;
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
  if (status === "locked") return <Pill tone="good" icon={<Lock />}>Approved and locked</Pill>;
  if (status === "submitted") return <Pill tone="info" icon={<Send />}>Submitted</Pill>;
  return <Pill tone="warn" icon={<Pencil />}>Draft</Pill>;
}

/** Scope as pills: AND, OR only, or out of scope. */
export function ScopePill({ row, rule }: { row: SupplierRow; rule: Rule }) {
  if (row.inAnd) return <Pill tone="good" icon={<CircleCheck />} title="In scope under AND and under OR">AND + OR</Pill>;
  if (row.inOr) return <Pill tone={rule === "OR" ? "good" : "warn"} icon={rule === "OR" ? <CircleCheck /> : <CircleDashed />}>OR only</Pill>;
  return <Pill tone="neutral" icon={<CircleX />} title={row.reason ?? undefined}>Out of scope</Pill>;
}

export function deliveryTone(l: DeliveryLine): Tone {
  return l.status !== "counted" ? "neutral" : l.points === 1 ? "good" : "bad";
}
export function DeliveryResult({ line }: { line: DeliveryLine }) {
  if (line.status !== "counted") return <Pill tone="neutral" icon={<Clock />} title={line.reason}>Not counted yet</Pill>;
  return line.points === 1 ? <Pill tone="good" icon={<CircleCheck />}>On time and complete</Pill> : <Pill tone="bad" icon={<CircleX />}>Late or short</Pill>;
}

export function ReplyResult({ line, top }: { line: ReplyLine; top: number }) {
  if (line.status !== "counted") return <Pill tone="neutral" icon={<Clock />} title={line.reason}>Not scored yet</Pill>;
  const p = line.points ?? 0;
  const tone: Tone = p === 0 ? "bad" : p / top >= 2 / 3 ? "good" : "warn";
  return <Pill tone={tone} className="nums">{p} of {top} points</Pill>;
}

const WHY_LABEL: Record<string, string> = { few_purchases: "Too few purchases", no_base: "No base price", no_value: "No qty or value" };
export function priceTone(l: PriceLine, p: Parameters["price"]["points"]): Tone {
  if (l.status === "non_standard") return "warn";
  if (l.status !== "counted") return "neutral";
  return l.points === p.above ? "bad" : "good";
}
export function PriceResult({ line, points }: { line: PriceLine; points: Parameters["price"]["points"] }) {
  if (line.status === "non_standard") return <Pill tone="warn" icon={<Flag />} title={line.reason}>Non-standard</Pill>;
  if (line.status !== "counted") return <Pill tone="neutral" title={line.reason}>{WHY_LABEL[line.why ?? ""] ?? "Not scored"}</Pill>;
  const pts = line.points ?? 0;
  const word = pts === points.cheaper && (line.changePct ?? 0) < 0 ? "Cheaper" : pts === points.above ? "Above allowance" : "Within allowance";
  return <Pill tone={pts === points.above ? "bad" : "good"} className="nums">{word} · {pts} pt{pts === 1 ? "" : "s"}</Pill>;
}

/** An item's reject % coloured by the score that rate would get in the run's quality table. */
export function rejectTone(ratePct: number, s: RunSettings): Tone {
  return scoreTone(qualityScore(ratePct, s.quality), s.gradeBands);
}
