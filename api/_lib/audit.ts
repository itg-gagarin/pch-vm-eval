// Writes one audit trail entry (REQ-022): who, when, what, before and after.
// Call it with the same database client as the change, inside the same transaction,
// so a change is never saved without its audit entry (and the other way round).
import type pg from "pg";
import { getPool } from "./db.js";

export interface AuditActor {
  id: number | null; // null for the system (for example the dummy login creating its users)
  email: string;
}

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | number | null;
  runId?: number | null;
  before?: unknown;
  after?: unknown;
}

export async function writeAudit(client: pg.ClientBase, actor: AuditActor, entry: AuditEntry): Promise<void> {
  await client.query(
    `insert into audit_log (user_id, user_email, action, entity, entity_id, run_id, before, after, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $2, $2)`,
    [
      actor.id,
      actor.email,
      entry.action,
      entry.entity,
      entry.entityId == null ? null : String(entry.entityId),
      entry.runId ?? null,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
    ],
  );
}

/** Runs fn inside one transaction: everything is saved, or nothing is. */
export async function inTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
