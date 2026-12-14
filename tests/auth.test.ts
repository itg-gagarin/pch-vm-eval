import { beforeAll, describe, expect, it } from "vitest";
import { DELETE, GET, POST } from "../api/auth";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

describe.skipIf(!TEST_DATABASE_URL)("dummy login (/api/auth)", () => {
  beforeAll(freshDatabase);

  it("is refused in Vercel production even when AUTH_PROVIDER is dev", async () => {
    process.env.VERCEL_ENV = "production";
    try {
      const res = await POST(req("/api/auth", { method: "POST", body: { email: AS.admin } }));
      expect(res.status).toBe(403);
      const me = await (await GET(req("/api/auth"))).json();
      expect(me.login).toEqual({ provider: "none", dummyUsers: [] });
    } finally {
      delete process.env.VERCEL_ENV;
    }
  });

  it("is refused when AUTH_PROVIDER is not dev", async () => {
    process.env.AUTH_PROVIDER = "";
    try {
      expect((await POST(req("/api/auth", { method: "POST", body: { email: AS.admin } }))).status).toBe(403);
    } finally {
      process.env.AUTH_PROVIDER = "dev";
    }
  });

  it("signs in as a dummy user, creating it once, and logs both in the audit trail", async () => {
    const cookie = await signIn(AS.evaluator);
    await signIn(AS.evaluator);
    const me = await (await GET(req("/api/auth", { cookie }))).json();
    expect(me.user).toMatchObject({ email: AS.evaluator, role: "evaluator" });
    expect((await sql("select count(*)::int n from app_user where email = $1", [AS.evaluator])).rows[0].n).toBe(1);
    const actions = (await sql("select action from audit_log where entity_id = $1 order by id", [String(me.user.id)])).rows.map((r) => r.action);
    expect(actions).toEqual(["user.create", "auth.login", "auth.login"]);
  });

  it("says nobody is signed in without a cookie, or with a forged one", async () => {
    expect((await (await GET(req("/api/auth"))).json()).user).toBeNull();
    expect((await (await GET(req("/api/auth", { cookie: "pchvm_session=abc.def" }))).json()).user).toBeNull();
  });

  it("an unknown email cannot sign in", async () => {
    const res = await POST(req("/api/auth", { method: "POST", body: { email: "nobody@example.test" } }));
    expect(res.status).toBe(403);
  });

  it("a removed user is signed out at once and cannot sign in again", async () => {
    const cookie = await signIn(AS.management);
    await sql("update app_user set deleted_at = now() where email = $1", [AS.management]);
    expect((await (await GET(req("/api/auth", { cookie }))).json()).user).toBeNull();
    expect((await POST(req("/api/auth", { method: "POST", body: { email: AS.management } }))).status).toBe(403);
  });

  it("sign-in must be sent as JSON", async () => {
    const res = await POST(new Request("https://app.example.test/api/auth", { method: "POST", body: "email=x" }));
    expect(res.status).toBe(415);
  });

  it("sign-out clears the cookie; cookies are HttpOnly, SameSite and Secure", async () => {
    const res = await DELETE(req("/api/auth", { method: "DELETE" }));
    expect(res.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    const login = await POST(req("/api/auth", { method: "POST", body: { email: AS.buyer } }));
    expect(login.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax; Secure/);
  });
});
