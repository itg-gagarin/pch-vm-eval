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
import type { Parameters, PoValueCurrency } from "../settings/parameters.js";

export type ScopeRule = "AND" | "OR";

export interface ActivityRow {
  supplierId: number;
  vendorCode: string;
  name: string;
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
export function decideScope(row: Pick<ActivityRow, "poValue" | "grpoLines" | "groupName">, scope: Parameters["scope"], groupScored: boolean): ScopeDecision {
  if (!groupScored) return { inAnd: false, inOr: false, reason: `Vendor group ${row.groupName}: Score is switched off` };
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

/** PO value and receipt lines per supplier in the period. One query, grouped in the database. */
export async function loadActivity(db: pg.ClientBase, start: string, end: string, currency: PoValueCurrency = "idr_only"): Promise<ActivityRow[]> {
  // "sap_idr" (slice 19, A6): a PO in another currency counts by the IDR amount SAP gives per line.
  const value = currency === "sap_idr"
    ? "coalesce(sum(case when o.currency = 'IDR' then l.line_total else l.line_total_idr end), 0)"
    : "coalesce(sum(l.line_total) filter (where o.currency = 'IDR'), 0)";
  const r = await db.query(
    `with po as (
       select o.supplier_id, ${value} as value
         from purchase_order o
         join po_line l on l.purchase_order_id = o.id and l.deleted_at is null
        where o.deleted_at is null and o.doc_status <> 'Cancelled' and o.po_date between $1 and $2
        group by o.supplier_id
     ), gr as (
       select g.supplier_id, count(*)::int as lines
         from grpo g
         join grpo_line gl on gl.grpo_id = g.id and gl.deleted_at is null
        where g.deleted_at is null and not is_cancelled(g.status) and g.grpo_date between $1 and $2
        group by g.supplier_id
     )
     select s.id, s.vendor_code, s.name, vg.code as group_code, vg.name as group_name,
            coalesce(po.value, 0)::float8 as po_value, coalesce(gr.lines, 0) as grpo_lines
       from supplier s
       join vendor_group vg on vg.id = s.vendor_group_id
       left join po on po.supplier_id = s.id
       left join gr on gr.supplier_id = s.id
      where s.deleted_at is null and (po.supplier_id is not null or gr.supplier_id is not null)
      order by s.vendor_code`,
    [start, end],
  );
  return r.rows.map((x) => ({
    supplierId: Number(x.id), vendorCode: x.vendor_code, name: x.name, groupCode: x.group_code, groupName: x.group_name,
    poValue: Number(x.po_value), grpoLines: x.grpo_lines,
  }));
}

/**
 * POs in the period in another currency: left out of the PO value (Q-05). With "sap_idr" only those
 * with a line that has no IDR amount from SAP (that line is left out).
 */
export async function loadNonIdrPos(db: pg.ClientBase, start: string, end: string, currency: PoValueCurrency = "idr_only") {
  const r = await db.query(
    `select o.id, o.po_no, o.currency, s.vendor_code, sum(l.line_total)::float8 as value
       from purchase_order o
       join supplier s on s.id = o.supplier_id
       join po_line l on l.purchase_order_id = o.id and l.deleted_at is null
      where o.deleted_at is null and o.doc_status <> 'Cancelled' and o.po_date between $1 and $2 and o.currency <> 'IDR'
      group by o.id, o.po_no, o.currency, s.vendor_code
      ${currency === "sap_idr" ? "having bool_or(l.line_total_idr is null)" : ""}
      order by o.po_no`,
    [start, end],
  );
  return r.rows.map((x) => ({ id: Number(x.id), poNo: x.po_no as string, currency: x.currency as string, vendorCode: x.vendor_code as string, value: Number(x.value) }));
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
