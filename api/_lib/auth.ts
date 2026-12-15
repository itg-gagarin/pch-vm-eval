// Who is calling? Every API endpoint except /api/health and /api/auth calls requireUser
// or requirePermission (REQ-022: role check on every API call).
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
}

/** Loads the signed-in user, or null. Removed users count as signed out. */
export async function getCurrentUser(request: Request, db: pg.Pool | pg.PoolClient = getPool()): Promise<CurrentUser | null> {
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

export async function requireUser(request: Request): Promise<CurrentUser> {
  const user = await getCurrentUser(request);
  if (!user) throw new HttpError(401, "Please sign in.");
  return user;
}

export async function requirePermission(request: Request, permission: Permission): Promise<CurrentUser> {
  const user = await requireUser(request);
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
