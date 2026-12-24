// Scope (F-03; REQ-008, SPEC 3.3): which suppliers get a score, under AND and under OR.
//
// Interim choices while the owner decides (docs/DECISIONS.md, 15 Dec 2026):
//   * A PO is in the period by its PO date; a receipt line by its GRPO date (SPEC Q-06).
//   * Cancelled POs do not count. Only IDR POs count towards the PO value; other currencies are
//     listed as data issues until the conversion rule is agreed (SPEC Q-05).
//   * A supplier is listed when it has a PO or a receipt line in the period.
//   * With one test switched off, AND and OR give the same result (only the other test counts).
//   * Score off for the vendor group: out of scope under both rules, with that reason.
import type pg from "pg";
import type { CurrencyRate, Parameters, PoValueCurrency } from "../settings/parameters.js";

export type ScopeRule = "AND" | "OR";

export interface ActivityRow {
  supplierId: number;
  vendorCode: string;
  name: string;
  groupId: number;
  groupCode: string;
  groupName: string;
  poValue: number; // IDR, non-cancelled POs dated in the period
  grpoLines: number; // receipt lines dated in the period
}

export interface ScopeDecision {
  inAnd: boolean;
  inOr: boolean;
  /** Why the supplier fails a test (or is not scored); null when it passes every test that is on. */
  reason: string | null;
}

const rp = (v: number) => `Rp ${Math.round(v).toLocaleString("id-ID")}`;

/** Pure: the scope result for one supplier. */
export function decideScope(
  row: Pick<ActivityRow, "poValue" | "grpoLines" | "groupName">, scope: Parameters["scope"], groupScored: boolean, offReason?: string | null,
): ScopeDecision {
  if (!groupScored) return { inAnd: false, inOr: false, reason: offReason ?? `Vendor group ${row.groupName}: Score is switched off` };
  const results: { pass: boolean; why: string }[] = [];
  if (scope.poValue.on) {
    results.push({
      pass: row.poValue >= scope.poValue.minIdr,
      why: row.poValue === 0 ? "No PO value in the period" : `PO value ${rp(row.poValue)} is below ${rp(scope.poValue.minIdr)}`,
    });
  }
  if (scope.grpoLines.on) {
    results.push({
      pass: row.grpoLines >= scope.grpoLines.min,
      why: row.grpoLines === 0 ? "No receipt (GRPO) lines in the period" : `${row.grpoLines} receipt lines, below ${scope.grpoLines.min}`,
    });
  }
  const failed = results.filter((r) => !r.pass);
  return {
    inAnd: results.length > 0 && failed.length === 0,
    inOr: failed.length < results.length,
    reason: failed.length ? failed.map((f) => f.why).join("; ") : null,
  };
}

/** A foreign-currency line whose amount is already in IDR: it equals the IDR amount SAP gives. */
const ALREADY_IDR = "(l.line_total_idr is not null and l.line_total = l.line_total_idr)";

/** PO value and receipt lines per supplier in the period. One query, grouped in the database. */
export async function loadActivity(
  db: pg.ClientBase, start: string, end: string, currency: PoValueCurrency = "idr_only", rates: CurrencyRate[] = [],
): Promise<ActivityRow[]> {
  // "sap_idr" (slice 19, A6): a PO in another currency counts by the IDR amount SAP gives per line.
  // "own_rate" (22 Dec 2026): by our rate for its currency, else by SAP's IDR amount. A line whose
  // amount equals SAP's IDR amount is already in IDR (the SAP export of 22 Dec 2026 sends "Line Total"
  // in IDR for every PO), so it is not converted a second time.
  const value = currency === "own_rate"
    ? `coalesce(sum(case when upper(o.currency) = 'IDR' then l.line_total
                         when ${ALREADY_IDR} then l.line_total
                         when r.rate is not null then l.line_total * r.rate
                         else l.line_total_idr end), 0)`
    : currency === "sap_idr"
      ? "coalesce(sum(case when upper(o.currency) = 'IDR' then l.line_total else l.line_total_idr end), 0)"
      : "coalesce(sum(l.line_total) filter (where upper(o.currency) = 'IDR'), 0)";
  const r = await db.query(
    `with po as (
       select o.supplier_id, ${value} as value
         from purchase_order o
         join po_line l on l.purchase_order_id = o.id and l.deleted_at is null
         left join unnest($3::text[], $4::numeric[]) as r(cur, rate) on r.cur = upper(o.currency)
        where o.deleted_at is null and o.doc_status <> 'Cancelled' and o.po_date between $1 and $2
        group by o.supplier_id
     ), gr as (
       select g.supplier_id, count(*)::int as lines
         from grpo g
         join grpo_line gl on gl.grpo_id = g.id and gl.deleted_at is null
        where g.deleted_at is null and not is_cancelled(g.status) and g.grpo_date between $1 and $2
        group by g.supplier_id
     )
     select s.id, s.vendor_code, s.name, vg.id as group_id, vg.code as group_code, vg.name as group_name,
            coalesce(po.value, 0)::float8 as po_value, coalesce(gr.lines, 0) as grpo_lines
       from supplier s
       join vendor_group vg on vg.id = s.vendor_group_id
       left join po on po.supplier_id = s.id
       left join gr on gr.supplier_id = s.id
      where s.deleted_at is null and (po.supplier_id is not null or gr.supplier_id is not null)
      order by s.vendor_code`,
    [start, end, rates.map((x) => x.currency), rates.map((x) => x.idrPerUnit)],
  );
  return r.rows.map((x) => ({
    supplierId: Number(x.id), vendorCode: x.vendor_code, name: x.name, groupId: Number(x.group_id), groupCode: x.group_code, groupName: x.group_name,
    poValue: Number(x.po_value), grpoLines: x.grpo_lines,
  }));
}

/**
 * POs in the period in another currency that are not fully converted, with the message for the run's
 * data issues (Q-05): with "idr_only" every one (left out); with "sap_idr" those with a line without
 * SAP's IDR amount; with "own_rate" those whose currency has no rate (SAP's IDR amount used, or left
 * out where SAP gives none).
 */
export async function loadNonIdrPos(
  db: pg.ClientBase, start: string, end: string, currency: PoValueCurrency = "idr_only", rates: CurrencyRate[] = [],
) {
  const r = await db.query(
    `select o.id, o.po_no, upper(o.currency) as currency, s.vendor_code, sum(l.line_total)::float8 as value,
            bool_or(l.line_total_idr is null) as missing_idr, bool_and(l.line_total_idr is null) as no_idr,
            bool_and(${ALREADY_IDR}) as already_idr, bool_or(${ALREADY_IDR}) as some_already_idr,
            sum(l.line_total) filter (where l.line_total_idr is not null and not ${ALREADY_IDR})::float8 as foreign_with_idr,
            sum(l.line_total_idr) filter (where l.line_total_idr is not null and not ${ALREADY_IDR})::float8 as sap_idr_of_foreign
       from purchase_order o
       join supplier s on s.id = o.supplier_id
       join po_line l on l.purchase_order_id = o.id and l.deleted_at is null
      where o.deleted_at is null and o.doc_status <> 'Cancelled' and o.po_date between $1 and $2 and upper(o.currency) <> 'IDR'
      group by o.id, o.po_no, o.currency, s.vendor_code
      order by o.po_no`,
    [start, end],
  );
  const rate = new Map(rates.map((x) => [x.currency, x.idrPerUnit]));
  const out: { id: number | null; poNo: string; currency: string; vendorCode: string; value: number; message: string }[] = [];
  const alreadyIdr = new Map<string, number>();
  for (const x of r.rows) {
    const po = `PO ${x.po_no} (${x.vendor_code}) is in ${x.currency}`;
    let message: string | null = null;
    if (currency === "idr_only") message = `${po}: left out of the PO value (Settings, Scope: POs in IDR only; SPEC Q-05).`;
    else if (currency === "sap_idr") message = x.missing_idr ? `${po} and has lines without an IDR amount from SAP: those lines are left out of the PO value.` : null;
    else {
      if (x.some_already_idr) alreadyIdr.set(x.currency, (alreadyIdr.get(x.currency) ?? 0) + 1);
      const ours = rate.get(x.currency);
      if (x.already_idr) message = null; // counted in IDR as sent; summed up once per currency below
      else if (ours === undefined) {
        message = x.no_idr ? `${po}, which has no rate in Settings and no IDR amount from SAP: left out of the PO value. Add a ${x.currency} rate in Settings, Scope.`
          : x.missing_idr ? `${po}, which has no rate in Settings: SAP's IDR amount is used where SAP gives one, the other lines are left out. Add a ${x.currency} rate in Settings, Scope.`
          : `${po}, which has no rate in Settings: SAP's IDR amount is used. Add a ${x.currency} rate in Settings, Scope.`;
      } else if (x.foreign_with_idr && x.sap_idr_of_foreign) {
        // Our rate against SAP's own conversion: listed when they differ by more than a quarter.
        const oursIdr = x.foreign_with_idr * ours;
        const ratio = oursIdr / x.sap_idr_of_foreign;
        if (ratio > 1.25 || ratio < 0.8) {
          message = `${po}: at our rate (Rp ${ours.toLocaleString("id-ID")}) it counts Rp ${Math.round(oursIdr).toLocaleString("id-ID")}, SAP gives Rp ${Math.round(x.sap_idr_of_foreign).toLocaleString("id-ID")}. Check the ${x.currency} rate in Settings, Scope.`;
        }
      }
    }
    if (message) out.push({ id: Number(x.id), poNo: x.po_no, currency: x.currency, vendorCode: x.vendor_code, value: Number(x.value), message });
  }
  for (const [cur, n] of alreadyIdr) {
    out.push({
      id: null, poNo: "", currency: cur, vendorCode: "", value: 0,
      // Decision 22 Dec 2026 (Q-54): SAP's IDR amount is the basis; the feed is not asked for the amount in the PO currency.
      message: `${n} PO${n === 1 ? "" : "s"} in ${cur} came with amounts already in IDR (the same as SAP's IDR amount), so they count at SAP's IDR amount and our ${cur} rate is not applied (SPEC Q-54).`,
    });
  }
  return out;
}

export interface ScopeSide {
  suppliers: number;
  poValue: number;
  /** Share of the PO value of all suppliers in scored vendor groups, in %. */
  poValuePct: number | null;
}

export interface Comparison {
  totalPoValue: number;
  and: ScopeSide;
  or: ScopeSide;
}

/** Pure: the AND / OR comparison from a run's supplier rows. */
export function compare(rows: { poValue: number; inAnd: boolean; inOr: boolean; groupScored: boolean }[]): Comparison {
  const total = rows.filter((r) => r.groupScored).reduce((s, r) => s + r.poValue, 0);
  const side = (pick: (r: (typeof rows)[number]) => boolean): ScopeSide => {
    const inRows = rows.filter(pick);
    const value = inRows.reduce((s, r) => s + r.poValue, 0);
    return { suppliers: inRows.length, poValue: value, poValuePct: total > 0 ? Math.round((value / total) * 1000) / 10 : null };
  };
  return { totalPoValue: total, and: side((r) => r.inAnd), or: side((r) => r.inOr) };
}
