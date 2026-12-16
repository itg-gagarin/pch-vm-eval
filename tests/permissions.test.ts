import { describe, expect, it } from "vitest";
import { APPROVAL_FLOW, PERMISSIONS, ROLES, can, canSeeRun } from "../api/_lib/permissions";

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

  it("the evaluator and the Admin upload, run and edit the review", () => {
    for (const p of ["data.upload", "runs.create", "review.edit"] as const) {
      expect(ROLES.filter((r) => can(r, p))).toEqual(["evaluator", "admin"]);
    }
  });

  it("the Admin can do everything any role can (user request, 16 Dec 2026)", () => {
    for (const p of PERMISSIONS) expect(can("admin", p), p).toBe(true);
  });

  it("only the Admin manages users and API keys", () => {
    expect(ROLES.filter((r) => can(r, "users.manage"))).toEqual(["admin"]);
    expect(ROLES.filter((r) => can(r, "keys.manage"))).toEqual(["admin"]);
  });

  it("audit: Admin and Div. Head read all, evaluator own, buyers and management none", () => {
    expect(ROLES.filter((r) => can(r, "audit.read_all"))).toEqual(["div_head", "admin"]);
    expect(ROLES.filter((r) => can(r, "audit.read_own"))).toEqual(["evaluator", "admin"]);
  });

  it("viewers and every role can read reports and settings", () => {
    for (const r of ROLES) {
      expect(can(r, "reports.read")).toBe(true);
      expect(can(r, "settings.read")).toBe(true);
    }
  });

  // Slice 1 check "A buyer or management viewer sees only locked runs" holds only with the approval
  // flow on; it is off since 16 Dec 2026 (user request), so viewers see every run.
  it("viewers see every run while the approval flow is off", () => {
    expect(APPROVAL_FLOW).toBe(false);
    for (const r of ["buyer", "management"] as const) {
      expect(canSeeRun(r, "draft")).toBe(true);
      expect(canSeeRun(r, "locked")).toBe(true);
    }
    for (const r of ["evaluator", "div_head", "admin"] as const) {
      expect(canSeeRun(r, "draft")).toBe(true);
      expect(canSeeRun(r, "submitted")).toBe(true);
    }
  });
});
