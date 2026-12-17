import { beforeAll, describe, expect, it } from "vitest";
import { DELETE, GET, POST } from "../api/views";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Saved views of a table (user request 17 Dec 2026): personal, named, renamed, replaced, deleted.

const STATE = { q: "", sort: { id: "total", dir: "desc" }, filters: { total: { kind: "values", picked: ["A"] } }, size: 20, extra: { groups: ["V. Local Production"] } };

describe.skipIf(!TEST_DATABASE_URL)("saved views (/api/views)", () => {
  let evaluator = "", viewer = "";
  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    viewer = await signIn(AS.buyer);
  });
  const list = async (cookie: string, screen = "pch-report") =>
    (await (await GET(req(`/api/views?screen=${screen}`, { cookie }))).json()) as { views: { id: number; name: string; state: unknown }[] };
  const save = (cookie: string, body: Record<string, unknown>) => POST(req("/api/views", { method: "POST", cookie, body }));

  it("needs a signed-in person", async () => {
    expect((await GET(req("/api/views?screen=pch-report"))).status).toBe(401);
  });

  it("saves a named view that only its owner sees, every role may", async () => {
    const r = await save(evaluator, { screen: "pch-report", name: "  Local   grade A ", state: STATE });
    expect(r.status).toBe(201);
    const { view } = (await r.json()) as { view: { id: number; name: string; state: unknown } };
    expect(view.name).toBe("Local grade A");
    expect(view.state).toEqual(STATE);
    expect((await list(evaluator)).views.map((v) => v.name)).toEqual(["Local grade A"]);
    expect((await list(viewer)).views).toEqual([]);
    expect((await list(evaluator, "run-suppliers")).views).toEqual([]);
    expect((await save(viewer, { screen: "pch-report", name: "Mine", state: {} })).status).toBe(201);
  });

  it("refuses a second view with the same name (any letter case), a bad name, screen or state", async () => {
    expect((await save(evaluator, { screen: "pch-report", name: "LOCAL GRADE A", state: STATE })).status).toBe(409);
    expect((await save(evaluator, { screen: "pch-report", name: " ", state: STATE })).status).toBe(400);
    expect((await save(evaluator, { screen: "pch-report", name: "x".repeat(61), state: STATE })).status).toBe(400);
    expect((await save(evaluator, { screen: "PCH REPORT!", name: "A", state: STATE })).status).toBe(400);
    expect((await save(evaluator, { screen: "pch-report", name: "A", state: [1] })).status).toBe(400);
    expect((await save(evaluator, { screen: "pch-report", name: "A", state: { q: "x".repeat(20_001) } })).status).toBe(400);
  });

  it("renames and replaces its own view; another person's view cannot be touched", async () => {
    const id = (await list(evaluator)).views[0].id;
    const r = await save(evaluator, { id, name: "Local A", state: { ...STATE, size: 50 } });
    expect(r.status).toBe(200);
    expect((await list(evaluator)).views[0]).toMatchObject({ name: "Local A", state: { size: 50 } });
    expect((await save(viewer, { id, name: "Hijack" })).status).toBe(404);
    expect((await DELETE(req(`/api/views?id=${id}`, { method: "DELETE", cookie: viewer }))).status).toBe(404);
    expect((await list(evaluator)).views[0].name).toBe("Local A");
  });

  it("deletes softly, audited, and the name is free again", async () => {
    const id = (await list(evaluator)).views[0].id;
    expect((await DELETE(req(`/api/views?id=${id}`, { method: "DELETE", cookie: evaluator }))).status).toBe(200);
    expect((await list(evaluator)).views).toEqual([]);
    expect((await sql("select deleted_at is not null as gone from saved_view where id = $1", [id])).rows[0].gone).toBe(true);
    expect((await save(evaluator, { screen: "pch-report", name: "Local A", state: STATE })).status).toBe(201);
    const actions = (await sql("select action from audit_log where entity = 'saved_view' order by id")).rows.map((r) => r.action);
    expect(actions).toEqual(["view.create", "view.create", "view.update", "view.delete", "view.create"]);
  });
});
