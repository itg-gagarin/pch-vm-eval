// Applies the run's flag rules (F-11; REQ-023, SPEC 3.10) when a run is made.
//
// Each rule in the run's settings snapshot is checked against the suppliers the run scores (in
// scope under OR). A match makes an open flag on the supplier or on the line. "Hold from scoring"
// flags keep what they flag out of the scores until the evaluator clears them with a note
// (rescore.ts). Interim readings (SPEC Q-38):
//   * listed items flag every Delivery and Price line of those items;
//   * "price change over x%" flags counted Price lines whose change against the base is above x%;
//   * "Delivery or Quality below x" compares the score the run computed (before exclusions);
//   * "SAP return with no NCF" flags Delivery lines whose receipts were returned in SAP while no NCF
//     names that PO. With no NCF data loaded at all, the rule is skipped and listed as a data issue.
import type pg from "pg";
import type { Condition, FlagAction } from "../settings/flags.js";

export interface SnapshotRule { id: number; name: string; target: string; condition: Condition; action: FlagAction }

export function describeCondition(c: Condition): string {
  switch (c.type) {
    case "listed_suppliers": return `Supplier is one of ${c.codes.join(", ")}`;
    case "listed_items": return `Item is one of ${c.codes.join(", ")}`;
    case "listed_vendor_groups": return `Vendor group is one of ${c.codes.join(", ")}`;
    case "price_change_over": return `Price change above ${c.pct}%`;
    case "metric_below": return `${c.metric === "delivery" ? "Delivery" : "Quality"} below ${c.below}`;
    case "sap_return_no_ncf": return "Returned in SAP with no NCF";
  }
}

export async function applyFlagRules(client: pg.ClientBase, runId: number, rules: SnapshotRule[], start: string, end: string, by: string) {
  const counts: Record<string, number> = {};
  for (const rule of rules) {
    const c = rule.condition;
    const detail = JSON.stringify({ ruleName: rule.name, condition: describeCondition(c), action: rule.action });
    const holds = rule.action === "hold_from_scoring";
    let sql: string | null = null;
    let args: unknown[] = [];
    // Supplier flags: $1 run, $2 rule, $3 detail, $4 holds, $5 by, then the condition's values.
    const supplierFlag = (where: string) =>
      `insert into flag (score_run_id, flag_rule_id, supplier_score_id, flag_type, detail, holds, created_by, updated_by)
       select $1, $2, s.id, 'rule', $3::jsonb, $4, $5, $5
         from supplier_score s join supplier x on x.id = s.supplier_id join vendor_group g on g.id = x.vendor_group_id
        where s.score_run_id = $1 and s.in_scope_or and s.deleted_at is null and ${where}`;
    const lineFlag = (where: string) =>
      `insert into flag (score_run_id, flag_rule_id, line_result_id, supplier_score_id, flag_type, detail, holds, created_by, updated_by)
       select $1, $2, l.id, l.supplier_score_id, 'rule', $3::jsonb, $4, $5, $5
         from line_result l
        where l.score_run_id = $1 and l.deleted_at is null and ${where}`;
    switch (c.type) {
      case "listed_suppliers": sql = supplierFlag("x.vendor_code = any($6::text[])"); args = [c.codes]; break;
      case "listed_vendor_groups": sql = supplierFlag("g.code = any($6::text[])"); args = [c.codes]; break;
      case "metric_below":
        sql = supplierFlag(`s.${c.metric === "delivery" ? "delivery" : "quality"} < $6`); args = [c.below]; break;
      case "listed_items":
        sql = lineFlag("l.metric in ('delivery', 'price') and l.detail->>'itemCode' = any($6::text[])"); args = [c.codes]; break;
      case "price_change_over":
        sql = lineFlag("l.metric = 'price' and l.status = 'counted' and (l.detail->>'changePct')::numeric > $6"); args = [c.pct]; break;
      case "sap_return_no_ncf": {
        const ncf = (await client.query("select 1 from ncf where deleted_at is null limit 1")).rowCount;
        if (!ncf) {
          await client.query(
            `insert into data_issue (score_run_id, issue_type, message, created_by, updated_by) values ($1, 'flag_rule_skipped', $2, $3, $3)`,
            [runId, `Flag rule "${rule.name}" was not checked: no NCF data is loaded yet (NCF platform sync not running).`, by],
          );
          counts[rule.name] = 0;
          continue;
        }
        sql = lineFlag(`l.metric = 'delivery' and exists (
            select 1 from grpo_line gl join grpo g on g.id = gl.grpo_id and not is_cancelled(g.status)
             where gl.po_line_id = l.po_line_id and gl.deleted_at is null and gl.returned_qty > 0 and g.grpo_date between $6 and $7)
          and not exists (
            select 1 from ncf n join po_line pl on pl.id = l.po_line_id join purchase_order o on o.id = pl.purchase_order_id
             where n.deleted_at is null and n.po_no = o.po_no and n.supplier_id = o.supplier_id)`);
        args = [start, end];
        break;
      }
    }
    if (!sql) continue;
    const r = await client.query(sql, [runId, rule.id, detail, holds, by, ...args]);
    counts[rule.name] = r.rowCount ?? 0;
  }
  return counts;
}
