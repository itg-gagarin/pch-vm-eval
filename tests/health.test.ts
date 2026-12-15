import { afterEach, describe, expect, it } from "vitest";
import { GET } from "../api/health";
import { closePool } from "../api/_lib/db";
import { TEST_DATABASE_URL } from "./setup-db";

describe("GET /api/health", () => {
  const saved = process.env.DATABASE_URL;
  afterEach(async () => {
    await closePool();
    process.env.DATABASE_URL = saved;
  });

  it("answers 503 and says why when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, database: { status: "down", reason: "DATABASE_URL is not set" } });
  });

  it("does not leak the connection string or driver error when the database is unreachable", async () => {
    process.env.DATABASE_URL = "postgres://someone:secret-value@127.0.0.1:1/nowhere";
    const res = await GET();
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(text).not.toContain("secret-value");
    expect(text).not.toContain("127.0.0.1");
  });

  it.skipIf(!TEST_DATABASE_URL)("answers 200 when the database is up", async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ ok: true, database: { status: "up" } });
  });

  it.skipIf(!TEST_DATABASE_URL)("uses DATABASE_URL_DATABASE_URL (Vercel's name for a connected Neon store) when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;
    process.env.DATABASE_URL_DATABASE_URL = TEST_DATABASE_URL;
    try {
      const res = await GET();
      expect(res.status).toBe(200);
    } finally {
      delete process.env.DATABASE_URL_DATABASE_URL;
    }
  });
});
