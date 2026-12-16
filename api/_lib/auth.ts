// Who is calling? Every API endpoint except /api/health and /api/auth calls requireUser
// or requirePermission (REQ-022: role check on every API call).
import { createHash } from "node:crypto";
import type pg from "pg";
import { getPool } from "./db.js";
import { HttpError } from "./http.js";
import { can, isRole, type Permission, type Role } from "./permissions.js";
import { SESSION_COOKIE, getCookie, readSessionValue } from "./session.js";

export interface CurrentUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** Set when a system calls with an API key instead of a person signing in. */
  apiKeyId?: number;
}

/** What an API key may do: send data and read the upload log, nothing else. */
const API_KEY_PERMISSIONS: readonly Permission[] = ["data.upload", "data.read"];
export const API_KEY_PREFIX = "pchvm_";

/** SHA-256 of a key, as stored in api_key.key_hash. */
export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * The caller of an "Authorization: Bearer pchvm_..." request (migration 0011). Actions are recorded
 * under the Admin who made the key, with the key named in the email column ("api-key:<id>").
 * A revoked, removed or unknown key, or a key whose Admin was removed, counts as signed out.
 */
async function apiKeyUser(request: Request, db: pg.Pool | pg.PoolClient): Promise<CurrentUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  if (!m || !m[1]!.startsWith(API_KEY_PREFIX)) return null;
  const r = (await db.query(
    `update api_key k set last_used_at = now()
       from app_user u
      where k.key_hash = $1 and k.revoked_at is null and k.deleted_at is null and u.id = k.owner_id and u.deleted_at is null
      returning k.id, k.name, k.owner_id`,
    [hashApiKey(m[1]!)],
  )).rows[0];
  if (!r) return null;
  return { id: Number(r.owner_id), email: `api-key:${r.id}`, name: `API key "${r.name}"`, role: "evaluator", apiKeyId: Number(r.id) };
}

/** True when the request carries an API key header (whether or not it is valid). */
function hasApiKeyHeader(request: Request): boolean {
  return /^Bearer\s+/i.test(request.headers.get("authorization") ?? "");
}

/** Loads the signed-in user, or null. Removed users count as signed out. */
export async function getCurrentUser(request: Request, db: pg.Pool | pg.PoolClient = getPool()): Promise<CurrentUser | null> {
  if (hasApiKeyHeader(request)) return apiKeyUser(request, db);
  const userId = readSessionValue(getCookie(request, SESSION_COOKIE));
  if (userId === null) return null;
  const r = await db.query(
    "select id, email, name, role from app_user where id = $1 and deleted_at is null",
    [userId],
  );
  const row = r.rows[0];
  if (!row || !isRole(row.role)) return null;
  return { id: Number(row.id), email: row.email, name: row.name, role: row.role };
}

export async function requireUser(request: Request, allowApiKey = false): Promise<CurrentUser> {
  const user = await getCurrentUser(request);
  if (!user) throw new HttpError(401, hasApiKeyHeader(request) ? "This API key is not valid (unknown or revoked)." : "Please sign in.");
  if (user.apiKeyId !== undefined && !allowApiKey) throw new HttpError(403, "An API key can only send data (uploads and the NCF sync).");
  return user;
}

export async function requirePermission(request: Request, permission: Permission): Promise<CurrentUser> {
  const user = await requireUser(request, API_KEY_PERMISSIONS.includes(permission));
  if (!can(user.role, permission)) {
    throw new HttpError(403, "Your role does not allow this. Ask the Admin (PMO) if you need access.");
  }
  return user;
}

// ---- Development login (dummy users; SPEC Q-02 still open) ----

/**
 * The dummy login works only when AUTH_PROVIDER is "dev" AND the app is not running
 * in Vercel production. Both must hold, so a wrong setting alone cannot open it in production.
 *
 * Exception (docs/DECISIONS.md, 15 Dec 2026): production may show the dummy login for the
 * showcase while SHOWCASE_DUMMY_LOGIN_UNTIL holds a date (yyyy-mm-dd) that has not passed yet.
 * After that date it closes by itself, whatever the other settings say.
 */
export function devLoginEnabled(now: Date = new Date()): boolean {
  if (process.env.AUTH_PROVIDER !== "dev") return false;
  if (process.env.VERCEL_ENV !== "production") return true;
  return showcaseUntil(now) !== null;
}

/** The last day of the production showcase, or null when there is none (or it has passed). */
export function showcaseUntil(now: Date = new Date()): string | null {
  if (process.env.VERCEL_ENV !== "production") return null;
  const until = (process.env.SHOWCASE_DUMMY_LOGIN_UNTIL ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return null;
  // Open up to the end of that day, Jakarta time (UTC+7).
  const end = Date.parse(`${until}T23:59:59+07:00`);
  return Number.isNaN(end) || now.getTime() > end ? null : until;
}

/** Made-up users, one per role, created on first use of the dummy login. Never real people. */
export const DUMMY_USERS: ReadonlyArray<{ email: string; name: string; role: Role }> = [
  { email: "evaluator@example.test", name: "Dummy Evaluator", role: "evaluator" },
  { email: "divhead@example.test", name: "Dummy Div. Head", role: "div_head" },
  { email: "buyer@example.test", name: "Dummy Buyer", role: "buyer" },
  { email: "management@example.test", name: "Dummy Management", role: "management" },
  { email: "admin@example.test", name: "Dummy Admin", role: "admin" },
];
