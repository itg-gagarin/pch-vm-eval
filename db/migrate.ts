// Applies the SQL files in db/migrations in name order, once each.
// CLAUDE.md section 6: the database structure changes only through these files, never by hand.
// Each file runs inside a transaction together with its record in schema_migrations,
// so a failing file leaves nothing half-applied.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/** Migration files must be named like 0001_short_name.sql. */
const FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;

export async function migrate(client: pg.ClientBase, dir: string): Promise<MigrationResult> {
  await client.query(`
    create table if not exists schema_migrations (
      name       text primary key,
      applied_at timestamptz not null default now()
    )`);

  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const badNames = files.filter((f) => !FILE_PATTERN.test(f));
  if (badNames.length > 0) {
    throw new Error(`Migration file names must look like 0001_name.sql. Rename: ${badNames.join(", ")}`);
  }

  const done = new Set(
    (await client.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );

  const result: MigrationResult = { applied: [], skipped: [] };
  for (const file of files) {
    if (done.has(file)) {
      result.skipped.push(file);
      continue;
    }
    const sql = await readFile(path.join(dir, file), "utf8");
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      result.applied.push(file);
    } catch (err) {
      await client.query("rollback");
      throw new Error(`Migration ${file} failed and was rolled back: ${(err as Error).message}`);
    }
  }
  return result;
}
