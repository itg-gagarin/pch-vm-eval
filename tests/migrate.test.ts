import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { migrate } from "../db/migrate";
import { TEST_DATABASE_URL, resetTestDatabase } from "./setup-db";

// CLAUDE.md section 6: structure changes only through migration files.
describe.skipIf(!TEST_DATABASE_URL)("migration runner", () => {
  let client: pg.Client;
  let dir: string;

  beforeAll(async () => {
    await resetTestDatabase();
    client = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    dir = await mkdtemp(path.join(os.tmpdir(), "migrations-"));
  });

  afterAll(async () => {
    await client.end();
    await rm(dir, { recursive: true, force: true });
  });

  it("applies the repository's own migrations", async () => {
    const result = await migrate(client, path.join(__dirname, "..", "db", "migrations"));
    expect(result.applied).toContain("0001_conventions.sql");
  });

  it("applies each file once: a second run changes nothing", async () => {
    await writeFile(path.join(dir, "0001_a.sql"), "create table t_a (id int);");
    expect((await migrate(client, dir)).applied).toEqual(["0001_a.sql"]);
    const again = await migrate(client, dir);
    expect(again.applied).toEqual([]);
    expect(again.skipped).toEqual(["0001_a.sql"]);
  });

  it("rolls back a failing file completely", async () => {
    await writeFile(path.join(dir, "0002_bad.sql"), "create table t_b (id int); select * from no_such_table;");
    await expect(migrate(client, dir)).rejects.toThrow(/0002_bad\.sql failed and was rolled back/);
    const t = await client.query("select to_regclass('public.t_b') as t");
    expect(t.rows[0].t).toBeNull();
    const rec = await client.query("select 1 from schema_migrations where name = '0002_bad.sql'");
    expect(rec.rowCount).toBe(0);
    await rm(path.join(dir, "0002_bad.sql"));
  });

  it("refuses badly named files", async () => {
    await writeFile(path.join(dir, "new table.sql"), "select 1;");
    await expect(migrate(client, dir)).rejects.toThrow(/must look like 0001_name\.sql/);
    await rm(path.join(dir, "new table.sql"));
  });

  it("the updated_at trigger function sets updated_at on update", async () => {
    await client.query(`
      create table t_audit_demo (
        id bigint generated always as identity primary key,
        v text,
        updated_at timestamptz not null default '2000-01-01');
      create trigger set_updated_at before update on t_audit_demo
        for each row execute function set_updated_at();
      insert into t_audit_demo (v) values ('a');
      update t_audit_demo set v = 'b';`);
    const r = await client.query("select updated_at > '2001-01-01' as changed from t_audit_demo");
    expect(r.rows[0].changed).toBe(true);
  });
});
