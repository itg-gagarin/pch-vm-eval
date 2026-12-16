// Ending the masked showcase (user request 16 Dec 2026: "treat this as a live prod platform",
// "Reload real data"; docs/DECISIONS.md). A one-off, Admin-only step, used once the real data has
// been uploaded over the masked copy:
//   * the real uploads already moved every PO, receipt and NCF to the real supplier codes (the
//     uploads match POs, receipts and NCFs by their own numbers and update the supplier);
//   * this step then soft-deletes what is left of the masked copy: the "SHOW-" suppliers, their
//     lead times, and the runs scored on them. Nothing is hard-deleted; every count is audited.
// It refuses while any masked supplier still holds a PO, receipt or NCF (load the real data first),
// when a run to remove is locked, and once the dummy login is off (it is for the showcase only).
// Vendor groups keep their SHOW-G codes: the Excel has group names only, and the Show / Score
// switches in Settings are tied to those codes. Real SAP group codes come with the SAP feed (slice 10).
import type pg from "pg";
import { devLoginEnabled, type CurrentUser } from "../auth.js";
import { writeAudit } from "../audit.js";
import { HttpError } from "../http.js";
import { can } from "../permissions.js";

export const END_SHOWCASE_CONFIRM = "END SHOWCASE";
const MASKED = `select id from supplier where vendor_code like 'SHOW-%' and deleted_at is null`;

export async function endShowcase(db: pg.PoolClient, user: CurrentUser, confirm: unknown) {
  if (!can(user.role, "users.manage") || user.apiKeyId) throw new HttpError(403, "Only the Admin, signed in, can end the showcase.");
  if (!devLoginEnabled()) throw new HttpError(409, "The showcase is already over: this step is no longer available.");
  if (confirm !== END_SHOWCASE_CONFIRM) throw new HttpError(400, `Type ${END_SHOWCASE_CONFIRM} to confirm.`);

  const left = (await db.query(
    `select (select count(*) from purchase_order where deleted_at is null and supplier_id in (${MASKED}))::int as pos,
            (select count(*) from grpo where deleted_at is null and supplier_id in (${MASKED}))::int as receipts,
            (select count(*) from ncf where deleted_at is null and supplier_id in (${MASKED}))::int as ncfs`,
  )).rows[0];
  if (left.pos + left.receipts + left.ncfs > 0) {
    throw new HttpError(409, `Load the real data first: ${left.pos} POs, ${left.receipts} receipts and ${left.ncfs} NCFs still belong to masked suppliers.`);
  }
  const runFilter = `deleted_at is null and id in (select score_run_id from supplier_score where supplier_id in (select id from supplier where vendor_code like 'SHOW-%'))`;
  const locked = (await db.query(`select count(*)::int as n from score_run where status = 'locked' and ${runFilter}`)).rows[0].n;
  if (locked > 0) throw new HttpError(409, `${locked} locked run(s) were scored on the masked data; a locked run never changes.`);

  const runs = (await db.query(`update score_run set deleted_at = now(), updated_by = $1 where ${runFilter} returning id`, [user.email])).rows.map((r) => Number(r.id));
  const leadTimes = (await db.query(`update lead_time set deleted_at = now(), updated_by = $1 where deleted_at is null and supplier_id in (${MASKED}) returning id`, [user.email])).rowCount ?? 0;
  const suppliers = (await db.query(`update supplier set deleted_at = now(), updated_by = $1 where id in (${MASKED}) returning id`, [user.email])).rowCount ?? 0;
  const counts = { suppliers, leadTimes, runs: runs.length, runIds: runs };
  await writeAudit(db, user, { action: "showcase.end", entity: "supplier", entityId: null, after: counts });
  return counts;
}
