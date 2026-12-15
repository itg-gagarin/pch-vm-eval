// Database access for the API functions.
// The connection string comes only from the DATABASE_URL environment variable
// (CLAUDE.md sections 5 and 6): Vercel settings in the cloud, your shell locally.
// Files and folders starting with "_" inside api/ are not published as endpoints by Vercel.
import pg from "pg";

let pool: pg.Pool | undefined;

/**
 * The database connection string. DATABASE_URL first; otherwise DATABASE_URL_DATABASE_URL,
 * the name Vercel gives it when the Neon store is connected under the prefix "DATABASE_URL"
 * (production, 15 Dec 2026). Both come from Vercel settings, never from code.
 */
export function databaseUrl(): string | undefined {
  return process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || undefined;
}

/** Returns the shared connection pool, creating it on first use. */
export function getPool(): pg.Pool {
  const url = databaseUrl();
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Locally, export it in your shell (see README). In Vercel, add it under Project > Settings > Environment Variables.",
    );
  }
  if (!pool) {
    pool = new pg.Pool({
      connectionString: url,
      // Serverless functions are short-lived: keep few connections, and close idle ones quickly.
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return pool;
}

/** Closes the pool (used by tests and scripts so the process can exit). */
export async function closePool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = undefined;
    await p.end();
  }
}

export type DatabaseStatus =
  | { status: "up"; migrationsApplied: number }
  | { status: "down"; reason: string };

/**
 * Checks that the database answers and counts the applied migrations.
 * Never returns the connection string or the raw driver error, which can contain host names.
 */
export async function checkDatabase(): Promise<DatabaseStatus> {
  if (!databaseUrl()) return { status: "down", reason: "DATABASE_URL is not set" };
  try {
    const db = getPool();
    await db.query("select 1");
    const table = await db.query<{ exists: boolean }>(
      "select to_regclass('public.schema_migrations') is not null as exists",
    );
    if (!table.rows[0]?.exists) return { status: "up", migrationsApplied: 0 };
    const count = await db.query<{ n: string }>("select count(*) as n from schema_migrations");
    return { status: "up", migrationsApplied: Number(count.rows[0]?.n ?? 0) };
  } catch {
    return { status: "down", reason: "database did not answer" };
  }
}
