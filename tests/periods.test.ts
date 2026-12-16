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
    expect(res.body.error).toMatch(/locked/);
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
});
