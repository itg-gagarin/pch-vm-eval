import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/uploads";
import { AS, freshDatabase, req, signIn } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 1 check: "A buyer cannot open the upload screen or call the upload API."
describe.skipIf(!TEST_DATABASE_URL)("upload API role check (/api/uploads)", () => {
  beforeAll(freshDatabase);

  it("a buyer cannot call the upload API (403), nor read the upload log", async () => {
    const cookie = await signIn(AS.buyer);
    expect((await POST(req("/api/uploads", { method: "POST", cookie, body: {} }))).status).toBe(403);
    expect((await GET(req("/api/uploads", { cookie }))).status).toBe(403);
  });

  it("management may read but not upload; Div. Head and Admin cannot upload", async () => {
    const m = await signIn(AS.management);
    expect((await GET(req("/api/uploads", { cookie: m }))).status).toBe(501); // allowed; built in slice 2
    expect((await POST(req("/api/uploads", { method: "POST", cookie: m, body: {} }))).status).toBe(403);
    for (const who of [AS.divHead, AS.admin]) {
      const c = await signIn(who);
      expect((await POST(req("/api/uploads", { method: "POST", cookie: c, body: {} }))).status).toBe(403);
    }
  });

  it("the evaluator passes the role check (upload itself comes in slice 2)", async () => {
    const cookie = await signIn(AS.evaluator);
    expect((await POST(req("/api/uploads", { method: "POST", cookie, body: {} }))).status).toBe(501);
  });

  it("nobody signed in: 401", async () => {
    expect((await POST(req("/api/uploads", { method: "POST", body: {} }))).status).toBe(401);
  });
});
