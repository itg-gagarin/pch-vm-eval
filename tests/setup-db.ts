// Test database helper. Tests use TEST_DATABASE_URL (a local database or a Neon test branch),
// never the development or production database.
import pg from "pg";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Drops everything in the public and sap schemas so each test file starts clean. */
export async function resetTestDatabase(): Promise<void> {
  if (!TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query("drop schema if exists sap cascade; drop schema public cascade; create schema public;");
  } finally {
    await client.end();
  }
}
