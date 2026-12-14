import { describe, expect, it } from "vitest";
import { ROLES, can, canSeeRun } from "../api/_lib/permissions";

// SPEC section 1 (FD 5.2), REQ-022.
describe("role permissions (SPEC section 1)", () => {
  it("buyers have no access to data load (F-01): no upload, no data read", () => {
    expect(can("buyer", "data.upload")).toBe(false);
    expect(can("buyer", "data.read")).toBe(false);
  });

  it("management reads data but cannot upload", () => {
    expect(can("management", "data.read")).toBe(true);
    expect(can("management", "data.upload")).toBe(false);
  });

  it("only the evaluator uploads, runs drafts and edits the review", () => {
    for (const p of ["data.upload", "runs.create", "review.edit"] as const) {
      expect(ROLES.filter((r) => can(r, p))).toEqual(["evaluator"]);
    }
  });

  it("only the Div. Head approves runs and settings", () => {
    expect(ROLES.filter((r) => can(r, "runs.approve"))).toEqual(["div_head"]);
    expect(ROLES.filter((r) => can(r, "settings.approve"))).toEqual(["div_head"]);
  });

  it("only the Admin manages users", () => {
    expect(ROLES.filter((r) => can(r, "users.manage"))).toEqual(["admin"]);
  });

  it("audit: Admin and Div. Head read all, evaluator own, buyers and management none", () => {
    expect(ROLES.filter((r) => can(r, "audit.read_all"))).toEqual(["div_head", "admin"]);
    expect(ROLES.filter((r) => can(r, "audit.read_own"))).toEqual(["evaluator"]);
  });

  it("viewers and every role can read reports and settings", () => {
    for (const r of ROLES) {
      expect(can(r, "reports.read")).toBe(true);
      expect(can(r, "settings.read")).toBe(true);
    }
  });

  // Slice 1 check: "A buyer or management viewer sees only locked runs."
  it("a buyer or management viewer sees only locked runs", () => {
    for (const r of ["buyer", "management"] as const) {
      expect(canSeeRun(r, "draft")).toBe(false);
      expect(canSeeRun(r, "submitted")).toBe(false);
      expect(canSeeRun(r, "locked")).toBe(true);
    }
    for (const r of ["evaluator", "div_head", "admin"] as const) {
      expect(canSeeRun(r, "draft")).toBe(true);
      expect(canSeeRun(r, "submitted")).toBe(true);
    }
  });
});
