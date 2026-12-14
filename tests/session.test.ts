import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSessionValue, readSessionValue } from "../api/_lib/session";

describe("session cookie", () => {
  const saved = process.env.AUTH_SECRET;
  beforeEach(() => { process.env.AUTH_SECRET = "test-secret-that-is-long-enough-0123456789"; });
  afterEach(() => { process.env.AUTH_SECRET = saved; });

  it("reads back the user id it signed", () => {
    expect(readSessionValue(createSessionValue(42))).toBe(42);
  });

  it("rejects a changed cookie (someone trying another user id)", () => {
    const [, sig] = createSessionValue(42).split(".");
    const forged = Buffer.from(JSON.stringify({ uid: 1, exp: Date.now() + 1e6 })).toString("base64url");
    expect(readSessionValue(`${forged}.${sig}`)).toBeNull();
  });

  it("rejects an expired cookie (after 12 hours)", () => {
    const value = createSessionValue(42, Date.now() - 13 * 3600_000);
    expect(readSessionValue(value)).toBeNull();
  });

  it("rejects a cookie signed with another secret", () => {
    const value = createSessionValue(42);
    process.env.AUTH_SECRET = "a-different-secret-that-is-long-enough-xyz";
    expect(readSessionValue(value)).toBeNull();
  });

  it("refuses to work with a missing or short AUTH_SECRET", () => {
    process.env.AUTH_SECRET = "short";
    expect(() => createSessionValue(1)).toThrow(/AUTH_SECRET/);
  });
});
