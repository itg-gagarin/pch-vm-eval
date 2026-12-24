// Readable formulas (Release 1.1 slice 18, SPEC Q-51 interim): each score's formula is the chosen
// variant plus its settings, frozen in every run. This turns that definition into plain sentences,
// so Settings and each run show exactly what was computed, with the numbers in force.
// A new formula (a "dedicated formula" per score, user request 22 Dec 2026) is a new variant: a
// migration, its code, and a case here; the other scores do not change.
import { ACTUAL_DATE_LABELS, DUE_DATE_LABELS, type FormulaMetric, type Parameters } from "./parameters.js";

const fmt = (n: number) => String(Math.round(n * 100) / 100);

export function describeFormula(metric: FormulaMetric, code: string | null | undefined, p: Parameters): string[] {
  switch (code) {
    case "DELIVERY_DUE_VS_ACTUAL": {
      const d = p.delivery;
      const bands = d.bands.map((b) => `up to ${b.upToDaysLate} day${b.upToDaysLate === 1 ? "" : "s"} late: ${fmt(b.points)} points`).join("; ");
      return [
        `Local lines. Due: ${DUE_DATE_LABELS[d.localDue]}. Came: ${ACTUAL_DATE_LABELS[d.localActual]}.`,
        `Import lines. Due: ${DUE_DATE_LABELS[d.importDue]}${d.importDue.startsWith("etd") ? " (PO header when the line has none)" : ""}. Came: ${ACTUAL_DATE_LABELS[d.importActual]}.`,
        d.noDueDate === "required_date"
          ? "A line without that due date is due on its PO line delivery date instead."
          : "A line without that due date is not counted, and listed as a data problem.",
        `A line has come when ${fmt(d.onTimeQtyPct)}% of the ordered quantity has come (added up over its deliveries).`,
        `Days late = come date − due date${d.toleranceDays ? `, less ${d.toleranceDays} day${d.toleranceDays === 1 ? "" : "s"} tolerance` : ""}. Points: ${bands}; later: ${fmt(d.laterPoints)} points.`,
        d.notArrived === "late"
          ? "A line not come by the run date and past its due date counts as late, with the days late so far."
          : "A line not come by the run date is not counted yet.",
        "A line belongs to the period by its due date. Delivery = average points of the lines counted. No lead time is used.",
      ];
    }
    case "DELIVERY_ON_TIME_COMPLETE": {
      const d = p.delivery;
      return [
        "Release 1 formula. Due date = the later of the PO line's required date and PO date + lead time (agreed, else estimated from past receipts).",
        `A line is on time and complete when ${fmt(d.onTimeQtyPct)}% of its quantity was received (GRPO, good qty) by the due date + ${d.toleranceDays} days; it counts once it has a GRPO and its PO is Closed.`,
        "Delivery = lines on time and complete ÷ lines counted × 100.",
      ];
    }
    case "QUALITY_WEIGHTED_REJECT_TABLE": {
      const q = p.quality;
      const rows = q.table.map((r) => `up to ${fmt(r.upToPct)}%: ${fmt(r.score)}`).join("; ");
      return [
        "Reject % per item = NCF returned quantity ÷ (GRPO quantity + NCF returned quantity); supplier rate = items' reject % weighted by their POs. Goods received and no NCF: 100.",
        `Score by reject %: ${rows}; above: ${fmt(q.aboveScore)}.`,
      ];
    }
    case "RESPONSIVENESS_POINTS_DIV_3": {
      const r = p.responsiveness;
      const rows = r.points.map((x) => `within ${fmt(x.upToDays)} working days: ${x.points}`).join("; ");
      return [
        `Points per NCF reply: ${rows}; slower or no reply: ${r.slowOrNoReplyPoints} (no reply counts as 0 after ${r.noReplyZeroAfterDays} days).`,
        `Responsiveness = points ÷ (${Math.max(...r.points.map((x) => x.points), 1)} × NCFs scored) × 100.`,
      ];
    }
    case "PRICE_POINTS_DIV_2":
    case "PRICE_WITHIN_ALLOWANCE_100": {
      const pr = p.price;
      const base = `Unit price per PO line; a price more than ${fmt(pr.nonStandardPct)}% above or below the item's median is non-standard (review list, not scored); ${pr.minStandardPurchasesMoreThan > 0 ? `an item needs more than ${pr.minStandardPurchasesMoreThan} standard purchases. ` : ""}Base = average standard price in the nearest earlier month with purchases, up to ${pr.baseLookbackMonths} months back; allowance ${fmt(pr.allowancePctPerMonth)}% per month back.${pr.noBaseFullPoints ? " A line with no purchase in those months gets full points." : ""} Amounts are SAP's IDR amounts, in any PO currency.`;
      return code === "PRICE_POINTS_DIV_2"
        ? [base, `Points per line: above the allowance ${pr.points.above}, within ${pr.points.within}, cheaper ${pr.points.cheaper}.`, "Price = points ÷ (2 × lines scored) × 100."]
        : [base, "A line within the allowance or cheaper scores 100, above it 0. Price = average."];
    }
    case "TOTAL_WEIGHTED_NA_SHARED": {
      const w = p.weights;
      return [`Total = Σ(score × weight) ÷ Σ(weights of the scores with data). Weights: Delivery ${w.delivery}%, Quality ${w.quality}%, Price ${w.price}%, Responsiveness ${w.responsiveness}%.`];
    }
    default:
      return code ? [`Formula ${code}.`] : [metric === "price" ? "Not chosen yet (OPEN-1). Must be chosen before a run." : "Not chosen yet."];
  }
}
