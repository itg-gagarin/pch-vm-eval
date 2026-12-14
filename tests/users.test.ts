import { beforeAll, describe, expect, it } from "vitest";
import { GET, PATCH, POST } from "../api/users";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

describe.skipIf(!TEST_DATABASE_URL)("users and roles (/api/users)", () => {
  let admin = "";
  beforeAll(async () => {
    await freshDatabase();
    admin = await signIn(AS.admin);
  });

  it("only the Admin may list or change users", async () => {
    for (const who of [AS.evaluator, AS.divHead, AS.buyer, AS.management]) {
      const cookie = await signIn(who);
      expect((await GET(req("/api/users", { cookie }))).status).toBe(403);
      expect((await POST(req("/api/users", { method: "POST", cookie, body: { email: "x@example.test", name: "X", role: "buyer" } }))).status).toBe(403);
    }
    expect((await GET(req("/api/users"))).status).toBe(401);
  });

  // Slice 1 check: "Every save writes an audit entry with user, time, before and after."
  it("every save writes an audit entry with user, time, before and after", async () => {
    const created = await POST(req("/api/users", { method: "POST", cookie: admin, body: { email: "New.Buyer@Example.test", name: "New Buyer", role: "buyer" } }));
    expect(created.status).toBe(201);
    const { user } = await created.json();
    expect(user.email).toBe("new.buyer@example.test");

    const changed = await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id: user.id, role: "management" } }));
    expect(changed.status).toBe(200);
    const removed = await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id: user.id, removed: true } }));
    expect((await removed.json()).user.removed).toBe(true);

    const entries = (await sql(
      "select user_email, created_at, action, before, after from audit_log where entity = 'app_user' and entity_id = $1 order by id",
      [String(user.id)],
    )).rows;
    expect(entries.map((e) => e.action)).toEqual(["user.create", "user.update", "user.remove"]);
    for (const e of entries) {
      expect(e.user_email).toBe(AS.admin);
      expect(e.created_at).toBeInstanceOf(Date);
      expect(e.after).not.toBeNull();
    }
    expect(entries[0].before).toBeNull();
    expect(entries[1].before.role).toBe("buyer");
    expect(entries[1].after.role).toBe("management");
    expect(entries[2].before.removed).toBe(false);
    expect(entries[2].after.removed).toBe(true);
  });

  it("a removed user is kept (soft delete) and can be restored", async () => {
    const id = (await sql("select id from app_user where email = 'new.buyer@example.test'")).rows[0].id;
    const res = await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id: Number(id), removed: false } }));
    expect((await res.json()).user.removed).toBe(false);
  });

  it("refuses a duplicate email, a bad email and an unknown role", async () => {
    const dup = await POST(req("/api/users", { method: "POST", cookie: admin, body: { email: AS.buyer, name: "B", role: "buyer" } }));
    expect(dup.status).toBe(409);
    const bad = await POST(req("/api/users", { method: "POST", cookie: admin, body: { email: "no-at-sign", name: "B", role: "buyer" } }));
    expect(bad.status).toBe(400);
    const role = await POST(req("/api/users", { method: "POST", cookie: admin, body: { email: "r@example.test", name: "R", role: "supplier" } }));
    expect(role.status).toBe(400);
  });

  it("never removes or demotes the last active Admin", async () => {
    const id = Number((await sql("select id from app_user where email = $1", [AS.admin])).rows[0].id);
    const demote = await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id, role: "buyer" } }));
    expect(demote.status).toBe(409);
    const remove = await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id, removed: true } }));
    expect(remove.status).toBe(409);
  });

  it("a role change applies at once, without signing in again", async () => {
    const cookie = await signIn(AS.evaluator);
    const id = Number((await sql("select id from app_user where email = $1", [AS.evaluator])).rows[0].id);
    await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id, role: "admin" } }));
    expect((await GET(req("/api/users", { cookie }))).status).toBe(200);
    await PATCH(req("/api/users", { method: "PATCH", cookie: admin, body: { id, role: "evaluator" } }));
    expect((await GET(req("/api/users", { cookie }))).status).toBe(403);
  });

  it("the audit trail cannot be changed or deleted, even directly in the database", async () => {
    await expect(sql("update audit_log set action = 'x'")).rejects.toThrow(/cannot be changed or deleted/);
    await expect(sql("delete from audit_log")).rejects.toThrow(/cannot be changed or deleted/);
  });
});
