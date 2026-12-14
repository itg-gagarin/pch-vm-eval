import { beforeAll, describe, expect, it } from "vitest";
import { GET } from "../api/audit";
import { AS, freshDatabase, req, signIn } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

describe.skipIf(!TEST_DATABASE_URL)("reading the audit trail (/api/audit)", () => {
  const cookies: Record<string, string> = {};
  beforeAll(async () => {
    await freshDatabase();
    for (const [k, email] of Object.entries(AS)) cookies[k] = await signIn(email);
  });

  it("Admin and Div. Head read every entry", async () => {
    for (const who of ["admin", "divHead"]) {
      const body = await (await GET(req("/api/audit", { cookie: cookies[who] }))).json();
      expect(body.scope).toBe("all");
      expect(new Set(body.entries.map((e: { user: string }) => e.user)).size).toBeGreaterThan(1);
    }
  });

  it("an evaluator reads only their own entries", async () => {
    const body = await (await GET(req("/api/audit", { cookie: cookies.evaluator }))).json();
    expect(body.scope).toBe("own");
    expect(body.entries.length).toBeGreaterThan(0);
    for (const e of body.entries) expect(e.user).toBe(AS.evaluator);
  });

  it("buyers and management cannot read the audit trail; signed-out users neither", async () => {
    expect((await GET(req("/api/audit", { cookie: cookies.buyer }))).status).toBe(403);
    expect((await GET(req("/api/audit", { cookie: cookies.management }))).status).toBe(403);
    expect((await GET(req("/api/audit"))).status).toBe(401);
  });

  it("pages with limit and before", async () => {
    const first = await (await GET(req("/api/audit?limit=2", { cookie: cookies.admin }))).json();
    expect(first.entries).toHaveLength(2);
    const next = await (await GET(req(`/api/audit?limit=2&before=${first.entries[1].id}`, { cookie: cookies.admin }))).json();
    expect(Number(next.entries[0].id)).toBeLessThan(Number(first.entries[1].id));
  });
});
