// Price score and non-standard review list (slice 7; F-07; REQ-013, REQ-014, REQ-015; SPEC 3.7).
//
// Per PO line in the period (by PO date, Q-06), for the suppliers in scope under OR:
//   * item key = item + UoM; unit price = line total ÷ qty;
//   * non-standard = more than 20% above or below the item median (all suppliers). Exactly 20% is
//     standard. Non-standard lines go to the review list and are not scored;
//   * an item is scored only with more than N standard purchases in the period (all suppliers);
//     N = 0 since 24 Dec 2026 (no gate: the scope test is the gate, SPEC Q-56);
//   * base price = average unit price of the item's standard lines (all suppliers) in the nearest
//     earlier month that has any, up to 6 months back. The same month is never a base;
//   * allowance = 0.5% × months back; points: above the allowance 0, from 0% to the allowance 1,
//     cheaper than the base 2;
//   * no earlier-month base (the item was only bought in this month): full points since
//     24 Dec 2026 (SPEC Q-56), when the run's settings say so (noBaseFullPoints);
//   * score: the formula variant chosen in the approved settings (OPEN-1).
//
// Interim readings (SPEC Q-36), until the owner confirms:
//   * the median window is the period plus the 6 months before it (Q-14), so a re-run gives the
//     same list even after more history is loaded;
//   * lines of non-cancelled POs take part at SAP's IDR amount (LineTotal), in any currency
//     (decision 24 Dec 2026, Q-05); lines with no quantity or value are shown as not scored;
//   * the base is a plain average of the unit prices of those lines.
import type pg from "pg";
import type { Parameters } from "../settings/parameters.js";
import { median } from "./delivery.js";

export type PriceVariant = "PRICE_POINTS_DIV_2" | "PRICE_WITHIN_ALLOWANCE_100";

export interface PriceLine {
  poLineId: number;
  supplierId: number;
  itemId: number;
  itemCode: string;
  uom: string;
  poNo: string;
  lineNo: number;
  poDate: string; // YYYY-MM-DD
  qty: number;
  lineTotal: number; // IDR (SAP's IDR amount)
  /** PO currency, and SAP's rate (IDR for 1 unit) for a PO in another currency, for the screens. */
  currency?: string;
  sapRate?: number | null;
}

export interface PriceResult {
  line: PriceLine;
  status: "counted" | "not_scored" | "non_standard";
  points: number | null;
  detail: Record<string, unknown>;
}

const EPS = 1e-9;
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
/** Month number, for "months back": 2027-03 → 2027 × 12 + 2. */
export const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const monthLabel = (m: number) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
/** First day of the month `months` before `date`'s month. */
export function monthsBefore(date: string, months: number): string {
  const m = monthIndex(date) - months;
  return `${monthLabel(m)}-01`;
}

/** Non-standard: strictly more than pct% away from the median, either way. Exactly pct% is standard. */
export function isNonStandard(unit: number, med: number, pct: number): boolean {
  return Math.abs(unit - med) * 100 > pct * med * (1 + EPS) + EPS;
}

/**
 * Rounds a % to 4 decimals, half away from zero: the same as the Excel prototype's ROUND(change, 6)
 * on the plain ratio. Without it, two prices equal to the cent can differ by rounding noise
 * (45,139.8999999 against 45,139.9) and score as "cheaper".
 */
export function roundPct(pct: number): number {
  const r = Math.round(Math.abs(pct) * 1e4 + EPS) / 1e4;
  return pct < 0 ? -r : r;
}

/** Points for one line, from its change against the base and its allowance (both in %). */
export function linePoints(changePct: number, allowancePct: number, p: Parameters["price"]["points"]): number {
  const change = roundPct(changePct);
  if (change < 0) return p.cheaper;
  if (change <= roundPct(allowancePct)) return p.within;
  return p.above;
}

/**
 * Classifies and scores every line in the window. `lines` is the whole window (the period and the
 * months before it, all suppliers); results come back only for lines dated in the period.
 */
export function evaluatePrices(lines: PriceLine[], start: string, end: string, p: Parameters["price"]): PriceResult[] {
  const key = (l: PriceLine) => `${l.itemId}|${l.uom}`;
  const valid = lines.filter((l) => l.qty > 0 && l.lineTotal > 0);
  const unit = new Map<PriceLine, number>(valid.map((l) => [l, l.lineTotal / l.qty]));

  // Median per item key over the window.
  const byKey = new Map<string, number[]>();
  for (const l of valid) {
    const list = byKey.get(key(l)) ?? [];
    list.push(unit.get(l)!);
    byKey.set(key(l), list);
  }
  const medians = new Map([...byKey].map(([k, v]) => [k, median(v)!]));

  // Standard lines: per key and month (for the base), and per key in the period (for "more than 5").
  const standard = new Set<PriceLine>();
  const monthSums = new Map<string, { sum: number; n: number }>();
  const periodStandard = new Map<string, number>();
  for (const l of valid) {
    if (isNonStandard(unit.get(l)!, medians.get(key(l))!, p.nonStandardPct)) continue;
    standard.add(l);
    const mk = `${key(l)}|${monthIndex(l.poDate)}`;
    const s = monthSums.get(mk) ?? { sum: 0, n: 0 };
    s.sum += unit.get(l)!; s.n++;
    monthSums.set(mk, s);
    if (l.poDate >= start && l.poDate <= end) periodStandard.set(key(l), (periodStandard.get(key(l)) ?? 0) + 1);
  }

  const top = Math.max(p.points.above, p.points.within, p.points.cheaper, 1);
  const out: PriceResult[] = [];
  for (const l of lines) {
    if (l.poDate < start || l.poDate > end) continue;
    const base = {
      itemCode: l.itemCode, uom: l.uom, poNo: l.poNo, lineNo: l.lineNo, poDate: l.poDate, qty: l.qty,
      ...(l.currency && l.currency !== "IDR" ? { currency: l.currency, sapRate: l.sapRate ?? null } : {}),
    };
    if (!unit.has(l)) {
      out.push({ line: l, status: "not_scored", points: null, detail: { ...base, why: "no_value", reason: "No quantity or no value on the PO line" } });
      continue;
    }
    const u = unit.get(l)!;
    const med = medians.get(key(l))!;
    const priced = { ...base, unitPrice: round(u), medianPrice: round(med), diffFromMedianPct: round(((u - med) / med) * 100, 2) };
    // Scoring against the base: used for standard lines, and kept ready for a non-standard line in
    // case the evaluator marks it as a real price change (slice 8, SPEC 3.7).
    const count = periodStandard.get(key(l)) ?? 0;
    const scoreAgainstBase = (): { why: string; reason: string } | { points: number; detail: Record<string, unknown> } => {
      if (p.minStandardPurchasesMoreThan > 0 && count <= p.minStandardPurchasesMoreThan) {
        return { why: "few_purchases", reason: `Item has ${count} standard purchases in the period; more than ${p.minStandardPurchasesMoreThan} needed` };
      }
      const m = monthIndex(l.poDate);
      let found: { monthsBack: number; price: number; lines: number } | null = null;
      for (let k = 1; k <= p.baseLookbackMonths && !found; k++) {
        const s = monthSums.get(`${key(l)}|${m - k}`);
        if (s) found = { monthsBack: k, price: s.sum / s.n, lines: s.n };
      }
      if (!found && p.noBaseFullPoints) {
        // Only bought in this month (or not in the months before): full points (SPEC Q-56).
        return { points: top, detail: { noBase: true, changePct: 0, allowancePct: 0, baseNote: `No purchase in the ${p.baseLookbackMonths} months before: full points` } };
      }
      if (!found) return { why: "no_base", reason: `No standard purchase of this item in the ${p.baseLookbackMonths} months before` };
      const change = ((u - found.price) / found.price) * 100;
      const allowance = found.monthsBack * p.allowancePctPerMonth;
      return {
        points: linePoints(change, allowance, p.points),
        detail: {
          baseMonth: monthLabel(m - found.monthsBack), monthsBack: found.monthsBack, basePrice: round(found.price),
          baseLines: found.lines, changePct: roundPct(change), allowancePct: roundPct(allowance),
        },
      };
    };
    const scored = scoreAgainstBase();
    if (!standard.has(l)) {
      const ifReal = "points" in scored ? { points: scored.points, ...scored.detail } : null;
      out.push({
        line: l, status: "non_standard", points: null,
        detail: {
          ...priced, why: "non_standard", reason: `More than ${p.nonStandardPct}% ${u > med ? "above" : "below"} the item median: on the review list`,
          ifReal, ifRealWhy: "points" in scored ? null : scored.reason,
        },
      });
      continue;
    }
    if (!("points" in scored)) {
      out.push({ line: l, status: "not_scored", points: null, detail: { ...priced, why: scored.why, reason: scored.reason } });
      continue;
    }
    out.push({ line: l, status: "counted", points: scored.points, detail: { ...priced, ...scored.detail } });
  }
  return out;
}

/** One supplier's Price score from its counted lines, by the chosen formula variant. */
export function priceScore(counted: { points: number; detail: Record<string, unknown> }[], variant: PriceVariant, p: Parameters["price"]): number | null {
  if (counted.length === 0) return null;
  if (variant === "PRICE_WITHIN_ALLOWANCE_100") {
    const ok = counted.filter((c) => roundPct(c.detail.changePct as number) <= roundPct(c.detail.allowancePct as number)).length;
    return round((ok / counted.length) * 100);
  }
  const top = Math.max(p.points.above, p.points.within, p.points.cheaper, 1);
  return round((counted.reduce((n, c) => n + c.points, 0) / (top * counted.length)) * 100);
}

/** Why a supplier has no Price score, from its lines in the period. */
export function priceNaReason(results: { detail: Record<string, unknown> }[]): string {
  if (results.length === 0) return "No PO line in the period";
  const n = (why: string) => results.filter((r) => r.detail.why === why).length;
  const lines = (c: number) => `${c} line${c === 1 ? "" : "s"}`;
  const parts = ([
    ["non_standard", "non-standard, on the review list"],
    ["few_purchases", "item with too few standard purchases"],
    ["no_base", "no base price"],
    ["no_value", "no quantity or value"],
  ] as const).filter(([why]) => n(why) > 0).map(([why, text]) => `${lines(n(why))} (${text})`);
  return `No line could be scored: ${parts.join(", ")}`;
}

export interface PriceContext {
  runId: number;
  start: string;
  end: string;
  scored: Map<number, number>; // supplier id → supplier_score id
  params: Parameters["price"];
  variant: PriceVariant;
  by: string;
}

export async function computePrice(client: pg.ClientBase, ctx: PriceContext) {
  const counts = { lines: 0, counted: 0, nonStandard: 0, notScored: 0 };
  if (ctx.scored.size === 0) return counts;
  const windowStart = monthsBefore(ctx.start, ctx.params.baseLookbackMonths);
  const rows = (await client.query(
    `select l.id, o.supplier_id, l.item_id, i.item_code, l.uom, o.po_no, l.line_no, to_char(o.po_date, 'YYYY-MM-DD') as po_date,
            l.qty::float8 as qty, upper(o.currency) as currency,
            -- SAP's IDR amount in any currency (decision 24 Dec 2026); an IDR PO without it uses its own amount.
            coalesce(l.line_total_idr, case when upper(o.currency) = 'IDR' then l.line_total end, 0)::float8 as line_total,
            case when upper(o.currency) <> 'IDR' and l.line_total_idr is not null and l.line_total > 0 and l.line_total <> l.line_total_idr
                 then (l.line_total_idr / l.line_total)::float8 end as sap_rate
       from po_line l
       join purchase_order o on o.id = l.purchase_order_id
       join item i on i.id = l.item_id
      where l.deleted_at is null and o.deleted_at is null and o.doc_status <> 'Cancelled'
        and o.po_date between $1 and $2`,
    [windowStart, ctx.end],
  )).rows;
  const lines: PriceLine[] = rows.map((r) => ({
    poLineId: Number(r.id), supplierId: Number(r.supplier_id), itemId: Number(r.item_id), itemCode: r.item_code, uom: r.uom,
    poNo: r.po_no, lineNo: r.line_no, poDate: r.po_date, qty: r.qty, lineTotal: r.line_total,
    currency: r.currency, sapRate: r.sap_rate === null ? null : round(r.sap_rate, 6),
  }));
  const results = evaluatePrices(lines, ctx.start, ctx.end, ctx.params).filter((r) => ctx.scored.has(r.line.supplierId));

  const per = new Map<number, PriceResult[]>();
  for (const r of results) {
    const list = per.get(r.line.supplierId) ?? [];
    list.push(r);
    per.set(r.line.supplierId, list);
  }
  const ids: number[] = [], scores: (number | null)[] = [], reasons: (string | null)[] = [];
  for (const [supplierId, ssId] of ctx.scored) {
    const mine = per.get(supplierId) ?? [];
    const counted = mine.filter((r) => r.status === "counted").map((r) => ({ points: r.points!, detail: r.detail }));
    const score = priceScore(counted, ctx.variant, ctx.params);
    ids.push(ssId); scores.push(score); reasons.push(score === null ? priceNaReason(mine) : null);
  }
  await client.query(
    `update supplier_score s set price = x.score,
            na_reasons = case when x.reason is null then s.na_reasons - 'price' else s.na_reasons || jsonb_build_object('price', x.reason) end,
            updated_by = $1
       from unnest($2::bigint[], $3::numeric[], $4::text[]) as x(id, score, reason)
      where s.id = x.id`,
    [ctx.by, ids, scores, reasons],
  );
  if (results.length) {
    await client.query(
      `insert into line_result (score_run_id, supplier_score_id, metric, po_line_id, item_id, status, points, detail, created_by, updated_by)
       select $1, x.ss, 'price', x.pl, x.it, x.st, x.pt, x.dt, $2, $2
         from unnest($3::bigint[], $4::bigint[], $5::bigint[], $6::text[], $7::numeric[], $8::jsonb[]) as x(ss, pl, it, st, pt, dt)`,
      [ctx.runId, ctx.by, results.map((r) => ctx.scored.get(r.line.supplierId)), results.map((r) => r.line.poLineId),
        results.map((r) => r.line.itemId), results.map((r) => r.status), results.map((r) => r.points), results.map((r) => JSON.stringify(r.detail))],
    );
  }
  counts.lines = results.length;
  counts.counted = results.filter((r) => r.status === "counted").length;
  counts.nonStandard = results.filter((r) => r.status === "non_standard").length;
  counts.notScored = results.filter((r) => r.status === "not_scored").length;
  return counts;
}
