// /api/users (F-10; REQ-022): the Admin (PMO) lists, adds, changes and removes users.
// Every change writes an audit entry with before and after, in the same transaction.
import { requirePermission } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { ROLES, isRole } from "./_lib/permissions.js";

const COLUMNS = "id, email, name, role, deleted_at is not null as removed, created_at, updated_at, updated_by";

export const GET = handle(async (request) => {
  await requirePermission(request, "users.manage");
  const r = await getPool().query(`select ${COLUMNS} from app_user order by deleted_at is not null, name`);
  return json({ users: r.rows });
});

export const POST = handle(async (request) => {
  const admin = await requirePermission(request, "users.manage");
  const body = await readJson(request);
  const email = String(body.email ?? "").trim().toLowerCase();
  const name = String(body.name ?? "").trim();
  const role = body.role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  if (!name) throw new HttpError(400, "Enter the user's name.");
  if (!isRole(role)) throw new HttpError(400, `Choose a role: ${ROLES.join(", ")}.`);

  const user = await inTransaction(async (client) => {
    const taken = await client.query("select 1 from app_user where email = $1 and deleted_at is null", [email]);
    if (taken.rowCount) throw new HttpError(409, "A user with this email already exists.");
    const r = await client.query(
      `insert into app_user (email, name, role, created_by, updated_by) values ($1, $2, $3, $4, $4) returning ${COLUMNS}`,
      [email, name, role, admin.email],
    );
    await writeAudit(client, admin, { action: "user.create", entity: "app_user", entityId: r.rows[0].id, after: r.rows[0] });
    return r.rows[0];
  });
  return json({ user }, 201);
});

/** Body: { id, name?, role?, removed? }. removed: true removes the user, false restores them. */
export const PATCH = handle(async (request) => {
  const admin = await requirePermission(request, "users.manage");
  const body = await readJson(request);
  const id = Number(body.id);
  if (!Number.isInteger(id)) throw new HttpError(400, "Say which user to change (id).");
  if (body.role !== undefined && !isRole(body.role)) throw new HttpError(400, `Choose a role: ${ROLES.join(", ")}.`);
  if (body.name !== undefined && !String(body.name).trim()) throw new HttpError(400, "The name cannot be empty.");
  if (body.removed !== undefined && typeof body.removed !== "boolean") throw new HttpError(400, "removed must be true or false.");

  const user = await inTransaction(async (client) => {
    const before = (await client.query(`select ${COLUMNS} from app_user where id = $1 for update`, [id])).rows[0];
    if (!before) throw new HttpError(404, "This user does not exist.");

    const name = body.name !== undefined ? String(body.name).trim() : before.name;
    const role = body.role !== undefined ? body.role : before.role;
    const removed = body.removed !== undefined ? body.removed : before.removed;

    if (!removed && before.removed) {
      const taken = await client.query("select 1 from app_user where email = $1 and deleted_at is null and id <> $2", [before.email, id]);
      if (taken.rowCount) throw new HttpError(409, "Another active user already has this email.");
    }
    // Never leave the app without an active Admin, or nobody could manage users any more.
    if (before.role === "admin" && !before.removed && (role !== "admin" || removed)) {
      // Lock all active Admin rows so two Admins cannot remove each other at the same moment.
      const admins = await client.query("select id from app_user where role = 'admin' and deleted_at is null for update");
      if (admins.rowCount === 1) throw new HttpError(409, "This is the last active Admin. Add another Admin first.");
    }

    const r = await client.query(
      `update app_user set name = $2, role = $3,
         deleted_at = case when $4::boolean then coalesce(deleted_at, now()) else null end,
         updated_by = $5
       where id = $1 returning ${COLUMNS}`,
      [id, name, role, removed, admin.email],
    );
    const after = r.rows[0];
    const action = removed && !before.removed ? "user.remove" : !removed && before.removed ? "user.restore" : "user.update";
    await writeAudit(client, admin, { action, entity: "app_user", entityId: id, before, after });
    return after;
  });
  return json({ user });
});
