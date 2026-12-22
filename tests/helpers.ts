// Shared helpers for API tests: a clean, migrated test database and signed-in requests.
import path from "node:path";
import pg from "pg";
import { migrate } from "../db/migrate";
import { closePool } from "../api/_lib/db";
import { POST as login } from "../api/auth";
import { TEST_DATABASE_URL, resetTestDatabase } from "./setup-db";

export const BASE = "https://app.example.test";

/** Wipes and migrates the test database, and points the app at it with the dummy login on. */
export async function freshDatabase(): Promise<void> {
  await closePool();
  await resetTestDatabase();
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    await migrate(client, path.join(__dirname, "..", "db", "migrations"));
  } finally {
    await client.end();
  }
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.AUTH_SECRET = "test-secret-that-is-long-enough-0123456789";
  process.env.AUTH_PROVIDER = "dev";
  delete process.env.VERCEL_ENV;
}

export function req(pathname: string, init: { method?: string; cookie?: string; body?: unknown } = {}): Request {
  const headers: Record<string, string> = {};
  if (init.cookie) headers.cookie = init.cookie;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  return new Request(BASE + pathname, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

/** Signs in with the dummy login and returns the cookie to send with later requests. */
export async function signIn(email: string): Promise<string> {
  const res = await login(req("/api/auth", { method: "POST", body: { email } }));
  if (res.status !== 200) throw new Error(`sign-in as ${email} failed: ${res.status} ${await res.text()}`);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

export const AS = {
  evaluator: "evaluator@example.test",
  divHead: "divhead@example.test",
  buyer: "buyer@example.test",
  management: "management@example.test",
  admin: "admin@example.test",
};

export async function sql(text: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    return await client.query(text, params);
  } finally {
    await client.end();
  }
}

/**
 * Test-only: the general settings use the Release 1 Delivery formula (lead times), which the
 * screens can no longer choose since slice 17 (migration 0018). Tests of review, reports and the
 * old engine were written with its numbers; runs made with it still compute it.
 */
export async function useReleaseOneDelivery() {
  await sql(`update setting_variant v set formula_variant_id = (select id from formula_variant where code = 'DELIVERY_ON_TIME_COMPLETE')
               from setting_set s where s.id = v.setting_set_id and s.period_id is null and v.metric = 'delivery' and v.deleted_at is null`);
}
