// /api/keys: API keys for systems that send data without a person signing in (the NCF platform,
// n8n). User request 16 Dec 2026; migration 0011. Admin only (keys.manage).
//
// GET                          the keys: name, first characters, who made it, last used, revoked
// POST { action: "create", name }   makes a key and returns it ONCE; only its SHA-256 hash is kept
// POST { action: "revoke", id }     the key stops working at once
//
// A system sends the key as "Authorization: Bearer <key>" to POST /api/uploads (uploads and
// action ncfSync). A key can do nothing else (api/_lib/auth.ts).
import { randomBytes } from "node:crypto";
import { API_KEY_PREFIX, hashApiKey, requirePermission } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";

const COLUMNS = `k.id, k.name, k.key_prefix as prefix, u.name as made_by, k.created_at, k.last_used_at, k.revoked_at, k.revoked_by`;

export const GET = handle(async (request) => {
  await requirePermission(request, "keys.manage");
  const r = await getPool().query(
    `select ${COLUMNS} from api_key k join app_user u on u.id = k.owner_id where k.deleted_at is null order by k.revoked_at is not null, k.id desc`,
  );
  return json({ keys: r.rows.map(row), usage: { endpoint: "/api/uploads", header: "Authorization: Bearer <key>" } });
});

export const POST = handle(async (request) => {
  const admin = await requirePermission(request, "keys.manage");
  const body = await readJson(request);
  if (body.action === "create") {
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) throw new HttpError(400, "Name the key after the system that will use it (up to 80 characters), for example NCF platform.");
    // 32 random bytes: the key cannot be guessed. Shown once; the database keeps only its hash.
    const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
    const made = await inTransaction(async (client) => {
      const r = (await client.query(
        `insert into api_key (name, key_prefix, key_hash, owner_id, created_by, updated_by) values ($1, $2, $3, $4, $5, $5) returning id`,
        [name, key.slice(0, 12), hashApiKey(key), admin.id, admin.email],
      )).rows[0];
      await writeAudit(client, admin, { action: "api_key.create", entity: "api_key", entityId: r.id, after: { id: Number(r.id), name, prefix: key.slice(0, 12) } });
      return (await client.query(`select ${COLUMNS} from api_key k join app_user u on u.id = k.owner_id where k.id = $1`, [r.id])).rows[0];
    });
    return json({ key, apiKey: row(made) }, 201);
  }
  if (body.action === "revoke") {
    const id = Number(body.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Say which key to revoke.");
    await inTransaction(async (client) => {
      const before = (await client.query("select id, name, revoked_at from api_key where id = $1 and deleted_at is null for update", [id])).rows[0];
      if (!before) throw new HttpError(404, "This key does not exist.");
      if (before.revoked_at) throw new HttpError(409, "This key is already revoked.");
      await client.query("update api_key set revoked_at = now(), revoked_by = $2, updated_by = $2 where id = $1", [id, admin.email]);
      await writeAudit(client, admin, { action: "api_key.revoke", entity: "api_key", entityId: id, before: { id, name: before.name } });
    });
    return json({ ok: true });
  }
  throw new HttpError(400, "Unknown action. Use create or revoke.");
});

function row(r: Record<string, unknown>) {
  return {
    id: Number(r.id), name: r.name, prefix: r.prefix, madeBy: r.made_by, createdAt: r.created_at,
    lastUsedAt: r.last_used_at, revokedAt: r.revoked_at, revokedBy: r.revoked_by,
  };
}
