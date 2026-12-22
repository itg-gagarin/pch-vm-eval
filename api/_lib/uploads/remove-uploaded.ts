// Remove data loaded from files (user request 22 Dec 2026): "remove data that dummy come from upload,
// we are now connecting all source data thru our API Key". An Admin-only, signed-in step.
//
// What counts as "from a file": a record whose latest load (its import_batch) was a file upload
// (channel 'upload'). A record a data source sent with different values carries that data source's
// batch and stays. A record a data source sent unchanged still shows the file's batch and is removed,
// but the next "Load all" (or the nightly load) brings it back, because only live rows block a new one.
//
// Kept on purpose:
//   * suppliers and vendor groups (the user keeps those);
//   * holidays (they carry no batch: the official SKB calendar the working days need);
//   * NCFs (they come from the NCF platform's API, not from a file);
//   * a record still used by live data that is not removed (for example a PO line a GRPO line from a
//     data source points to), counted as "kept";
//   * score runs: their results stay as scored; a run made on removed data should be run again.
// Nothing is hard-deleted (deleted_at); the counts are audited. preview = true answers the same
// counts and changes nothing (the work is rolled back to a savepoint).
import type pg from "pg";
import { writeAudit } from "../audit.js";
import type { CurrentUser } from "../auth.js";
import { HttpError } from "../http.js";
import { can } from "../permissions.js";

export const REMOVE_UPLOADED_CONFIRM = "REMOVE UPLOADED DATA";
/** In the order they are removed: data that points to other data first. */
export const REMOVABLE = ["grpo", "mrreg", "p1", "po", "lead_time", "item"] as const;
export type Removable = (typeof REMOVABLE)[number];
export type RemoveCounts = Partial<Record<Removable, { removed: number; kept: number }>>;

const fromFile = (t: string) =>
  `${t}.deleted_at is null and exists (select 1 from import_batch b where b.id = ${t}.import_batch_id and b.channel = 'upload')`;

/** Soft-deletes rows of `table` matching `where`; returns how many. */
async function drop(db: pg.ClientBase, table: string, where: string, by: string): Promise<number> {
  return (await db.query(`update ${table} t set deleted_at = now(), updated_by = $1 where ${where}`, [by])).rowCount ?? 0;
}
async function count(db: pg.ClientBase, table: string, where: string): Promise<number> {
  return Number((await db.query(`select count(*)::int as n from ${table} t where ${where}`)).rows[0].n);
}

export async function removeUploaded(db: pg.ClientBase, user: CurrentUser, body: Record<string, unknown>): Promise<{ preview: boolean; counts: RemoveCounts }> {
  if (!can(user.role, "users.manage") || user.apiKeyId) throw new HttpError(403, "Only the Admin, signed in, can remove uploaded data.");
  const types = Array.isArray(body.types) ? body.types.filter((t): t is Removable => (REMOVABLE as readonly string[]).includes(t as string)) : [];
  if (!Array.isArray(body.types) || types.length !== body.types.length) {
    throw new HttpError(400, `Choose the kinds of data to remove: ${REMOVABLE.join(", ")}.`);
  }
  const preview = body.preview === true;
  if (!preview && body.confirm !== REMOVE_UPLOADED_CONFIRM) throw new HttpError(400, `Type ${REMOVE_UPLOADED_CONFIRM} to confirm.`);
  const pick = new Set(types);
  const by = user.email;
  const counts: RemoveCounts = {};

  await db.query("savepoint remove_uploaded");
  try {
    if (pick.has("grpo")) {
      const lines = `${fromFile("t")}`;
      const removed = await drop(db, "grpo_line", lines, by);
      // A receipt header from a file goes when none of its lines is left.
      await drop(db, "grpo", `${fromFile("t")} and not exists (select 1 from grpo_line l where l.grpo_id = t.id and l.deleted_at is null)`, by);
      counts.grpo = { removed, kept: 0 };
    }
    if (pick.has("mrreg")) counts.mrreg = { removed: await drop(db, "mrreg_line", fromFile("t"), by), kept: 0 };
    if (pick.has("p1")) counts.p1 = { removed: await drop(db, "p1_line", fromFile("t"), by), kept: 0 };
    if (pick.has("po")) {
      // A PO line still used by live receipts, MRReg, P1 or NCF lines that stay is kept.
      const used = `(exists (select 1 from grpo_line x where x.po_line_id = t.id and x.deleted_at is null)
                  or exists (select 1 from mrreg_line x where x.po_line_id = t.id and x.deleted_at is null)
                  or exists (select 1 from p1_line x where x.po_line_id = t.id and x.deleted_at is null)
                  or exists (select 1 from ncf_item x where x.po_line_id = t.id and x.deleted_at is null))`;
      const kept = await count(db, "po_line", `${fromFile("t")} and ${used}`);
      const removed = await drop(db, "po_line", `${fromFile("t")} and not ${used}`, by);
      await drop(db, "purchase_order", `${fromFile("t")} and not exists (select 1 from po_line l where l.purchase_order_id = t.id and l.deleted_at is null)
        and not exists (select 1 from p1_line x where x.purchase_order_id = t.id and x.deleted_at is null)`, by);
      counts.po = { removed, kept };
    }
    if (pick.has("lead_time")) counts.lead_time = { removed: await drop(db, "lead_time", fromFile("t"), by), kept: 0 };
    if (pick.has("item")) {
      const used = `(exists (select 1 from po_line x where x.item_id = t.id and x.deleted_at is null)
                  or exists (select 1 from mrreg_line x where x.item_id = t.id and x.deleted_at is null)
                  or exists (select 1 from ncf_item x where x.item_id = t.id and x.deleted_at is null)
                  or exists (select 1 from lead_time x where x.item_id = t.id and x.deleted_at is null))`;
      const kept = await count(db, "item", `${fromFile("t")} and ${used}`);
      const removed = await drop(db, "item", `${fromFile("t")} and not ${used}`, by);
      counts.item = { removed, kept };
    }
    if (preview) {
      await db.query("rollback to savepoint remove_uploaded");
    } else {
      await writeAudit(db, user, { action: "uploads.remove_file_data", entity: "import_batch", entityId: null, after: { types, counts } });
      await db.query("release savepoint remove_uploaded");
    }
  } catch (e) {
    await db.query("rollback to savepoint remove_uploaded").catch(() => undefined);
    throw e;
  }
  return { preview, counts };
}
