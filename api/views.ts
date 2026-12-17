// /api/views (user request 17 Dec 2026): a person's saved views of a table. A view is a name plus
// what the table showed: search, sort, column filters, rows per page and the table's own toolbar
// filters (for example the PCH report's vendor groups). Views belong to the person who saved them:
// nobody else sees, changes or deletes them, the Admin included.
//
// GET    ?screen=<table>                     the signed-in person's views of that table
// POST   { screen, name, state }             save a new view (201)
// POST   { id, name?, state? }               rename a view and/or replace what it shows
// DELETE ?id=<view>                          delete a view (soft delete)
//
// Any signed-in person may use it; an API key may not (views are for people on screens).
import { requireUser } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";

/** How many views one person may keep per table: enough for real use, small enough to show as chips. */
export const MAX_VIEWS = 30;
const MAX_STATE_CHARS = 20_000;
const SCREEN = /^[a-z0-9_.-]{1,40}$/;

function readScreen(v: unknown): string {
  if (typeof v !== "string" || !SCREEN.test(v)) throw new HttpError(400, "Say which table the view is for.");
  return v;
}
function readName(v: unknown): string {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (name.length < 1 || name.length > 60) throw new HttpError(400, "Give the view a name of 1 to 60 characters.");
  return name;
}
function readState(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "The view's filters could not be read.");
  if (JSON.stringify(v).length > MAX_STATE_CHARS) throw new HttpError(400, "This view holds too many filters to save. Remove some and try again.");
  return v as Record<string, unknown>;
}

const COLUMNS = "id, screen, name, state, updated_at";
const out = (r: Record<string, unknown>) => ({ id: Number(r.id), screen: r.screen, name: r.name, state: r.state, updatedAt: r.updated_at });

export const GET = handle(async (request) => {
  const user = await requireUser(request);
  const screen = readScreen(new URL(request.url).searchParams.get("screen"));
  const r = await getPool().query(
    `select ${COLUMNS} from saved_view where user_id = $1 and screen = $2 and deleted_at is null order by created_at, id`, [user.id, screen]);
  return json({ views: r.rows.map(out) });
});

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);

  // Change an existing view.
  if (body.id !== undefined) {
    const id = Number(body.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Say which view to change.");
    const name = body.name === undefined ? null : readName(body.name);
    const state = body.state === undefined ? null : readState(body.state);
    if (name === null && state === null) throw new HttpError(400, "Give a new name or new filters for the view.");
    const view = await inTransaction(async (db) => {
      const before = (await db.query(`select ${COLUMNS} from saved_view where id = $1 and user_id = $2 and deleted_at is null for update`, [id, user.id])).rows[0];
      if (!before) throw new HttpError(404, "This view does not exist, or it is not yours.");
      if (name !== null) await nameFree(db, user.id, before.screen, name, id);
      const r = await db.query(
        `update saved_view set name = coalesce($3, name), state = coalesce($4::jsonb, state), updated_by = $5
          where id = $1 and user_id = $2 returning ${COLUMNS}`,
        [id, user.id, name, state === null ? null : JSON.stringify(state), user.email]);
      await writeAudit(db, user, { action: "view.update", entity: "saved_view", entityId: id, before: { name: before.name }, after: { name: r.rows[0].name, stateChanged: state !== null } });
      return r.rows[0];
    });
    return json({ view: out(view) });
  }

  const screen = readScreen(body.screen);
  const name = readName(body.name);
  const state = readState(body.state);
  const view = await inTransaction(async (db) => {
    const n = (await db.query("select count(*)::int as n from saved_view where user_id = $1 and screen = $2 and deleted_at is null", [user.id, screen])).rows[0].n;
    if (n >= MAX_VIEWS) throw new HttpError(409, `You already have ${MAX_VIEWS} views of this table. Delete one first.`);
    await nameFree(db, user.id, screen, name, null);
    const r = await db.query(
      `insert into saved_view (user_id, screen, name, state, created_by, updated_by) values ($1, $2, $3, $4, $5, $5) returning ${COLUMNS}`,
      [user.id, screen, name, JSON.stringify(state), user.email]);
    await writeAudit(db, user, { action: "view.create", entity: "saved_view", entityId: r.rows[0].id, after: { screen, name } });
    return r.rows[0];
  });
  return json({ view: out(view) }, 201);
});

export const DELETE = handle(async (request) => {
  const user = await requireUser(request);
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Say which view to delete.");
  await inTransaction(async (db) => {
    const r = await db.query(
      "update saved_view set deleted_at = now(), updated_by = $3 where id = $1 and user_id = $2 and deleted_at is null returning screen, name",
      [id, user.id, user.email]);
    if (!r.rowCount) throw new HttpError(404, "This view does not exist, or it is not yours.");
    await writeAudit(db, user, { action: "view.delete", entity: "saved_view", entityId: id, before: r.rows[0] });
  });
  return json({ deleted: id });
});

async function nameFree(db: { query: (q: string, p: unknown[]) => Promise<{ rowCount: number | null }> }, userId: number, screen: string, name: string, exceptId: number | null) {
  const r = await db.query(
    "select 1 from saved_view where user_id = $1 and screen = $2 and lower(name) = lower($3) and deleted_at is null and id is distinct from $4",
    [userId, screen, name, exceptId]);
  if (r.rowCount) throw new HttpError(409, `You already have a view named "${name}". Choose another name.`);
}
