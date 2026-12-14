import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { freshDatabase } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// docs/ERD.md, "Rules the database enforces".
describe.skipIf(!TEST_DATABASE_URL)("database schema (docs/ERD.md)", () => {
  let db: pg.Client;
  const q = (text: string, params: unknown[] = []) => db.query(text, params);
  const by = "test@example.test";

  beforeAll(async () => {
    await freshDatabase();
    db = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await db.connect();
  });
  afterAll(async () => { await db.end(); });

  // Small builders for made-up rows.
  async function vendorGroup(code = "VG1", name = "V. Local Material") {
    return (await q(`insert into vendor_group (code, name, created_by, updated_by) values ($1, $2, $3, $3)
                     on conflict (code) where deleted_at is null do update set name = excluded.name returning *`, [code, name, by])).rows[0];
  }
  async function supplier(code: string) {
    const g = await vendorGroup();
    return (await q(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
                     values ($1, 'PT Contoh', $2, $3, $3) returning *`, [code, g.id, by])).rows[0];
  }
  async function user() {
    return (await q(`insert into app_user (email, name, role, created_by, updated_by)
                     values ('head' || floor(random()*1e9) || '@example.test', 'Head', 'div_head', $1, $1) returning id`, [by])).rows[0].id;
  }
  async function run(periodCode: string, version = 1) {
    const p = (await q(`insert into period (code, start_date, end_date, created_by, updated_by)
                        values ($1, '2027-01-01', '2027-06-30', $2, $2)
                        on conflict (code) where deleted_at is null do update set code = excluded.code returning id`, [periodCode, by])).rows[0].id;
    const s = (await q(`insert into setting_set (period_id, created_by, updated_by) values ($1, $2, $2) returning id`, [p, by])).rows[0].id;
    return (await q(`insert into score_run (period_id, version, setting_set_id, settings_snapshot, scope_rule, created_by, updated_by)
                     values ($1, $2, $3, '{}', 'AND', $4, $4) returning *`, [p, version, s, by])).rows[0];
  }

  it("has every table of the ERD", async () => {
    const expected = [
      "app_user", "audit_log", "vendor_group", "supplier", "item", "purchase_order", "po_line", "grpo", "grpo_line",
      "lead_time", "holiday", "ncf", "ncf_item", "import_batch", "import_row_error", "period", "setting_set",
      "formula_variant", "setting_variant", "vendor_group_setting", "flag_rule", "score_run", "supplier_score",
      "lead_time_estimate", "line_result", "line_exclusion", "flag", "run_note", "data_issue",
    ];
    const r = await q("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'");
    const have = r.rows.map((x) => x.table_name);
    for (const t of expected) expect(have, t).toContain(t);
  });

  it("every table has id, created_at, updated_at, created_by, updated_by, deleted_at (CLAUDE.md section 6)", async () => {
    const r = await q(`select t.table_name, array_agg(c.column_name::text) cols
                         from information_schema.tables t join information_schema.columns c using (table_schema, table_name)
                        where t.table_schema = 'public' and t.table_type = 'BASE TABLE' and t.table_name <> 'schema_migrations'
                        group by t.table_name`);
    for (const row of r.rows) {
      for (const c of ["id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at"]) {
        expect(row.cols, `${row.table_name}.${c}`).toContain(c);
      }
    }
  });

  it("every foreign key has an index (ERD rule 2)", async () => {
    const r = await q(`select c.conrelid::regclass::text tbl, c.conname
                         from pg_constraint c
                        where c.contype = 'f' and c.connamespace = 'public'::regnamespace
                          and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])`);
    expect(r.rows).toEqual([]);
  });

  it("loading the same supplier twice changes nothing (upsert on the key, SPEC 3.1)", async () => {
    const g = await vendorGroup("VG2", "V. Import Timber");
    const load = () => q(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
                          values ('V-0001', 'PT Contoh Lem', $1, $2, $2)
                          on conflict (vendor_code) where deleted_at is null
                          do update set name = excluded.name, vendor_group_id = excluded.vendor_group_id`, [g.id, by]);
    await load();
    const before = (await q("select id, name, vendor_group_id from supplier where vendor_code = 'V-0001'")).rows;
    await load();
    const after = (await q("select id, name, vendor_group_id from supplier where vendor_code = 'V-0001'")).rows;
    expect(after).toEqual(before);
    expect(after).toHaveLength(1);
  });

  it("a soft-deleted supplier does not block a new one with the same code", async () => {
    const s = await supplier("V-0002");
    await q("update supplier set deleted_at = now() where id = $1", [s.id]);
    await expect(supplier("V-0002")).resolves.toBeTruthy();
    await expect(supplier("V-0002")).rejects.toThrow(/duplicate key/);
  });

  it("country type is Import when the vendor group name contains Import, else Local (SPEC 3.11)", async () => {
    expect((await vendorGroup("VG3", "V. Import Timber")).country_type).toBe("Import");
    expect((await vendorGroup("VG4", "V. Local Timber")).country_type).toBe("Local");
  });

  it("allowed values are enforced (ERD rule 5)", async () => {
    await expect(q(`insert into import_batch (channel, data_type, created_by, updated_by) values ('email', 'po', $1, $1)`, [by])).rejects.toThrow(/check constraint/);
    const r = await run("2027-H1", 1);
    await expect(q("update score_run set status = 'archived' where id = $1", [r.id])).rejects.toThrow(/check constraint/);
    await expect(q("update score_run set scope_rule = 'XOR' where id = $1", [r.id])).rejects.toThrow(/check constraint/);
    await expect(q(`insert into period (code, start_date, end_date, created_by, updated_by) values ('2027-Q1', '2027-01-01', '2027-03-31', $1, $1)`, [by])).rejects.toThrow(/check constraint/);
  });

  it("scores are between 0 and 100; null means n/a (ERD rule 6)", async () => {
    const r = await run("2027-H1", 2);
    const s = await supplier("V-0100");
    const insert = (delivery: number | null) => q(
      `insert into supplier_score (score_run_id, supplier_id, in_scope_and, in_scope_or, in_scope, delivery, created_by, updated_by)
       values ($1, $2, true, true, true, $3, $4, $4)`, [r.id, s.id, delivery, by]);
    await expect(insert(100.5)).rejects.toThrow(/check constraint/);
    await expect(insert(null)).resolves.toBeTruthy();
  });

  it("a line result must point at a PO line, GRPO line, NCF or item (ERD rule 4)", async () => {
    const r = await run("2027-H1", 3);
    const s = await supplier("V-0200");
    const ss = (await q(`insert into supplier_score (score_run_id, supplier_id, in_scope_and, in_scope_or, in_scope, created_by, updated_by)
                         values ($1, $2, true, true, true, $3, $3) returning id`, [r.id, s.id, by])).rows[0].id;
    await expect(q(`insert into line_result (supplier_score_id, metric, status, created_by, updated_by)
                    values ($1, 'delivery', 'counted', $2, $2)`, [ss, by])).rejects.toThrow(/check constraint/);
  });

  it("a chosen formula variant must belong to the same metric", async () => {
    const r = await run("2027-H2", 1);
    const v = (await q(`insert into formula_variant (code, metric, name, created_by, updated_by)
                        values ('PRICE_POINTS_DIV_2', 'price', 'Points / (2 x lines)', $1, $1) returning id`, [by])).rows[0].id;
    await expect(q(`insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by)
                    values ($1, 'delivery', $2, $3, $3)`, [r.setting_set_id, v, by])).rejects.toThrow(/foreign key/);
    await expect(q(`insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by)
                    values ($1, 'price', $2, $3, $3)`, [r.setting_set_id, v, by])).resolves.toBeTruthy();
  });

  it("a flag is cleared only with a note, by someone, at a time (SPEC 3.10)", async () => {
    const r = await run("2027-H2", 2);
    const s = await supplier("V-0300");
    const ss = (await q(`insert into supplier_score (score_run_id, supplier_id, in_scope_and, in_scope_or, in_scope, created_by, updated_by)
                         values ($1, $2, true, true, true, $3, $3) returning id`, [r.id, s.id, by])).rows[0].id;
    const f = (await q(`insert into flag (score_run_id, supplier_score_id, flag_type, created_by, updated_by)
                        values ($1, $2, 'non_standard_review', $3, $3) returning id`, [r.id, ss, by])).rows[0].id;
    const u = await user();
    await expect(q("update flag set status = 'cleared', cleared_by = $2, cleared_at = now() where id = $1", [f, u])).rejects.toThrow(/check constraint/);
    await expect(q("update flag set status = 'cleared', cleared_by = $2, cleared_at = now(), note = 'Real price change' where id = $1", [f, u])).resolves.toBeTruthy();
  });

  it("a locked run never changes; a re-run is a new version (ERD rule 3, SPEC 3.9)", async () => {
    const r = await run("2026-H2", 1);
    const s = await supplier("V-0400");
    const ss = (await q(`insert into supplier_score (score_run_id, supplier_id, in_scope_and, in_scope_or, in_scope, delivery, created_by, updated_by)
                         values ($1, $2, true, true, true, 92.9, $3, $3) returning id`, [r.id, s.id, by])).rows[0].id;
    const u = await user();
    await q(`update score_run set status = 'submitted', submitted_by = $2, submitted_at = now() where id = $1`, [r.id, u]);
    await q(`update score_run set status = 'locked', approved_by = $2, locked_at = now() where id = $1`, [r.id, u]);

    const locked = /is locked and cannot change/;
    await expect(q("update score_run set scope_rule = 'OR' where id = $1", [r.id])).rejects.toThrow(locked);
    await expect(q("update score_run set deleted_at = now() where id = $1", [r.id])).rejects.toThrow(locked);
    await expect(q("delete from score_run where id = $1", [r.id])).rejects.toThrow(locked);
    await expect(q("update supplier_score set delivery = 100 where id = $1", [ss])).rejects.toThrow(locked);
    await expect(q("delete from supplier_score where id = $1", [ss])).rejects.toThrow(locked);
    await expect(q(`insert into run_note (score_run_id, note, created_by, updated_by) values ($1, 'late note', $2, $2)`, [r.id, by])).rejects.toThrow(locked);
    await expect(q(`insert into flag (score_run_id, supplier_score_id, flag_type, created_by, updated_by) values ($1, $2, 'non_standard_review', $3, $3)`, [r.id, ss, by])).rejects.toThrow(locked);

    const v2 = await run("2026-H2", 2);
    expect(v2.version).toBe(2);
    await expect(run("2026-H2", 2)).rejects.toThrow(/duplicate key/);
  });

  it("a locked run needs an approver and a lock time", async () => {
    const r = await run("2026-H1", 1);
    await expect(q("update score_run set status = 'locked' where id = $1", [r.id])).rejects.toThrow(/check constraint/);
  });

  it("import row errors are insert-only (ERD rule 7)", async () => {
    const b = (await q(`insert into import_batch (channel, data_type, created_by, updated_by) values ('upload', 'po', $1, $1) returning id`, [by])).rows[0].id;
    const e = (await q(`insert into import_row_error (import_batch_id, row_no, column_name, message, created_by, updated_by)
                        values ($1, 2, 'po_date', 'Bad date', $2, $2) returning id`, [b, by])).rows[0].id;
    await expect(q("update import_row_error set message = 'x' where id = $1", [e])).rejects.toThrow(/insert-only/);
    await expect(q("delete from import_row_error where id = $1", [e])).rejects.toThrow(/insert-only/);
  });

  it("an audit entry can point at the run it belongs to", async () => {
    const r = await run("2028-H1", 1);
    await q(`insert into audit_log (user_email, action, entity, run_id, created_by, updated_by) values ($1, 'run.create', 'score_run', $2, $1, $1)`, [by, r.id]);
    await expect(q(`insert into audit_log (user_email, action, entity, run_id, created_by, updated_by) values ($1, 'x', 'score_run', 999999, $1, $1)`, [by])).rejects.toThrow(/foreign key/);
  });
});
