import { beforeAll, describe, expect, it } from "vitest";
import { GET as runsGet, POST as runsPost } from "../api/runs";
import { POST as settings } from "../api/settings";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Deleting a period (user request 16 Dec 2026: "for the period where can I delete it").
// Admin only; soft delete of the period and its runs; refused while a run in it is locked.

describe.skipIf(!TEST_DATABASE_URL)("Delete a period (/api/settings deletePeriod)", () => {
  let admin = "", evaluator = "";
  const set = async (body: Record<string, unknown>, cookie = admin) => {
    const r = await settings(req("/api/settings", { method: "POST", cookie, body }));
    return { status: r.status, body: await r.json() };
  };
  const run = async (periodId: number) => {
    const r = await runsPost(req("/api/runs", { method: "POST", cookie: admin, body: { action: "create", periodId } }));
    expect(r.status, await r.clone().text()).toBe(201);
    return (await r.json()).runId as number;
  };

  beforeAll(async () => {
    await freshDatabase();
    admin = await signIn(AS.admin);
    evaluator = await signIn(AS.evaluator);
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    expect((await set({ action: "saveParameters", parameters: p })).status).toBe(200);
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await set({ action: "chooseVariant", metric: "price", variantId: Number(price) });
  });

  it("only the Admin deletes, and only after typing the period code", async () => {
    const id = (await set({ action: "createPeriod", code: "2030-H1" })).body.period.id;
    expect((await set({ action: "deletePeriod", periodId: id, confirm: "2030-H1" }, evaluator)).status).toBe(403);
    const wrong = await set({ action: "deletePeriod", periodId: id, confirm: "2030-H2" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/Type 2030-H1 to confirm/);
    expect((await set({ action: "deletePeriod", periodId: id, confirm: "2030-h1" })).status).toBe(200);
    // the same code can be made again afterwards
    expect((await set({ action: "createPeriod", code: "2030-H1" })).status).toBe(201);
  });

  it("takes its runs with it (soft delete), and records what it removed in the audit trail", async () => {
    const id = (await set({ action: "createPeriod", code: "2031-H1" })).body.period.id;
    const r1 = await run(id), r2 = await run(id);
    const res = await set({ action: "deletePeriod", periodId: id, confirm: "2031-H1" });
    expect(res.body).toMatchObject({ ok: true, code: "2031-H1", runs: 2 });
    const rows = (await sql("select id, deleted_at from score_run where id = any($1::bigint[]) order by id", [[r1, r2]])).rows;
    expect(rows).toHaveLength(2); // still there, only marked deleted
    expect(rows.every((r) => r.deleted_at !== null)).toBe(true);
    const list = await (await runsGet(req("/api/runs", { cookie: admin }))).json();
    expect(list.periods.map((p: { code: string }) => p.code)).not.toContain("2031-H1");
    expect(list.runs.map((r: { id: number }) => r.id)).not.toContain(r1);
    const audit = (await sql("select after from audit_log where action = 'settings.period.delete' and entity_id = $1", [String(id)])).rows[0];
    expect(audit.after.runsDeleted.map((r: { version: number }) => r.version)).toEqual([1, 2]);
  });

  it("refuses while a run in the period is approved and locked", async () => {
    const id = (await set({ action: "createPeriod", code: "2032-H1" })).body.period.id;
    const r = await run(id);
    await sql("update score_run set status = 'locked', submitted_by = (select id from app_user limit 1), submitted_at = now(), approved_by = (select id from app_user limit 1), locked_at = now() where id = $1", [r]);
    const res = await set({ action: "deletePeriod", periodId: id, confirm: "2032-H1" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/final run.*void it first/);
    expect((await sql("select deleted_at from period where id = $1", [id])).rows[0].deleted_at).toBeNull();
  });

  it("Finalise (approval off): Div. Head or Admin lock a draft run in one step; it never changes after", async () => {
    const id = (await set({ action: "createPeriod", code: "2033-H1" })).body.period.id;
    const runId = await run(id);
    const fin = async (cookie: string) => runsPost(req("/api/runs", { method: "POST", cookie, body: { action: "finalise", runId } }));
    expect((await fin(evaluator)).status).toBe(403);
    expect((await fin(await signIn(AS.divHead))).status).toBe(200);
    const row = (await sql("select status, submitted_by, approved_by, locked_at from score_run where id = $1", [runId])).rows[0];
    expect(row.status).toBe("locked");
    expect(row.locked_at).not.toBeNull();
    expect((await fin(admin)).status).toBe(409); // already final
    const rule = await runsPost(req("/api/runs", { method: "POST", cookie: admin, body: { action: "setScopeRule", runId, rule: "OR" } }));
    expect(rule.status).toBe(409);
    expect((await sql("select count(*)::int as n from audit_log where action = 'run.finalise' and run_id = $1", [runId])).rows[0].n).toBe(1);
  });

  it("a period takes any dates and a free name; half-year names still fill their own dates", async () => {
    const q = await set({ action: "createPeriod", code: "2034 Q1", startDate: "2034-01-01", endDate: "2034-03-31" });
    expect(q.status).toBe(201);
    expect(q.body.period).toMatchObject({ code: "2034 Q1", startDate: "2034-01-01", endDate: "2034-03-31" });
    expect((await set({ action: "createPeriod", code: "2034-h2" })).body.period).toMatchObject({ code: "2034-H2", startDate: "2034-07-01", endDate: "2034-12-31" });
    expect((await set({ action: "createPeriod", code: "Bad", startDate: "2034-05-01", endDate: "2034-04-01" })).status).toBe(400);
    expect((await set({ action: "createPeriod", code: "Bad", startDate: "2034-02-30", endDate: "2034-04-01" })).status).toBe(400);
    expect((await set({ action: "createPeriod", code: "No dates" })).status).toBe(400);
    expect((await set({ action: "createPeriod", code: "2034 q1", startDate: "2034-01-01", endDate: "2034-01-31" })).status).toBe(409);
    // Newest first by start date, not by name.
    const list = await (await runsGet(req("/api/runs", { cookie: admin }))).json();
    const codes = list.periods.map((p: { code: string }) => p.code);
    expect(codes.indexOf("2034-H2")).toBeLessThan(codes.indexOf("2034 Q1"));
    expect(list.periods.find((p: { code: string }) => p.code === "2034 Q1")).toMatchObject({ startDate: "2034-01-01", endDate: "2034-03-31" });
  });

  it("coverage says what is loaded for a period's dates", async () => {
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('CG', 'Cov group', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by) values ('CV1', 'PT CV1', (select id from vendor_group where code = 'CG'), 't', 't')`);
    await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
               values ('CPO1', '2035-02-10', (select id from supplier where vendor_code = 'CV1'), 'IDR', 'Open', 't', 't')`);
    const id = (await set({ action: "createPeriod", code: "2035 Feb", startDate: "2035-02-01", endDate: "2035-02-28" })).body.period.id;
    const other = (await set({ action: "createPeriod", code: "2035 Mar", startDate: "2035-03-01", endDate: "2035-03-31" })).body.period.id;
    const cov = async (pid: number) => (await runsGet(req(`/api/runs?coverage=${pid}`, { cookie: admin }))).json();
    expect(await cov(id)).toMatchObject({ pos: 1, receipts: 0, latestPo: "2035-02-10" });
    expect((await cov(other)).pos).toBe(0);
  });

  it("the Admin can void a final run with a reason; then its period can be deleted", async () => {
    const id = (await set({ action: "createPeriod", code: "2036-H1" })).body.period.id;
    const runId = await run(id);
    const post = (cookie: string, body: Record<string, unknown>) => runsPost(req("/api/runs", { method: "POST", cookie, body }));
    expect((await post(admin, { action: "finalise", runId })).status).toBe(200);
    expect((await post(await signIn(AS.divHead), { action: "void", runId, reason: "Finalised before data" })).status).toBe(403);
    expect((await post(admin, { action: "void", runId, reason: "x" })).status).toBe(400);
    // The database still refuses any other change to a final run.
    await expect(sql("update score_run set scope_rule = 'OR' where id = $1", [runId])).rejects.toThrow(/locked/);
    await expect(sql("update score_run set deleted_at = now() where id = $1", [runId])).rejects.toThrow();
    expect((await post(admin, { action: "void", runId, reason: "Finalised before the H1 data was loaded" })).status).toBe(200);
    const row = (await sql("select status, deleted_at, void_reason from score_run where id = $1", [runId])).rows[0];
    expect(row).toMatchObject({ status: "locked", void_reason: "Finalised before the H1 data was loaded" });
    expect(row.deleted_at).not.toBeNull();
    // A voided run cannot be changed or un-voided.
    await expect(sql("update score_run set deleted_at = null, void_reason = null, voided_by = null where id = $1", [runId])).rejects.toThrow(/locked/);
    const list = await (await runsGet(req("/api/runs", { cookie: admin }))).json();
    expect(list.runs.map((r: { id: number }) => r.id)).not.toContain(runId);
    expect((await sql("select after from audit_log where action = 'run.void' and run_id = $1", [runId])).rows[0].after.reason).toMatch(/H1 data/);
    expect((await set({ action: "deletePeriod", periodId: id, confirm: "2036-H1" })).status).toBe(200);
  });
});
