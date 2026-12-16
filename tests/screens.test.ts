import { describe, expect, it } from "vitest";
import { canOpen, redirectFor, screensFor, settingsSectionsFor } from "../src/screens";

// Slice 1 check: "A buyer cannot open the upload screen" (the API side is in uploads.test.ts).
describe("screens per role (SPEC section 4)", () => {
  it("a buyer cannot open the upload screen, and it is not in their menu", () => {
    expect(canOpen("buyer", "upload")).toBe(false);
    expect(screensFor("buyer").map((s) => s.id)).not.toContain("upload");
  });

  it("the evaluator and Admin open the upload screen", () => {
    expect(canOpen("evaluator", "upload")).toBe(true);
    expect(canOpen("admin", "upload")).toBe(true);
    for (const r of ["div_head", "buyer", "management"] as const) expect(canOpen(r, "upload")).toBe(false);
  });

  it("only the Admin opens users and roles", () => {
    expect(canOpen("admin", "users")).toBe(true);
    for (const r of ["evaluator", "div_head", "buyer", "management"] as const) expect(canOpen(r, "users")).toBe(false);
  });

  it("audit screen: Admin, Div. Head, evaluator yes; buyer and management no", () => {
    expect(["admin", "div_head", "evaluator"].every((r) => canOpen(r as never, "audit"))).toBe(true);
    expect(canOpen("buyer", "audit")).toBe(false);
    expect(canOpen("management", "audit")).toBe(false);
  });

  it("every role opens settings (read); editing and approving are checked by the API", () => {
    for (const r of ["evaluator", "div_head", "buyer", "management", "admin"] as const) expect(canOpen(r, "settings")).toBe(true);
  });

  it("runs: evaluator, Div. Head and Admin; buyers and management see locked runs in reports only", () => {
    for (const r of ["evaluator", "div_head", "admin"] as const) expect(canOpen(r, "runs")).toBe(true);
    for (const r of ["buyer", "management"] as const) expect(canOpen(r, "runs")).toBe(false);
  });

  it("master data: every role with data access (evaluator, Div. Head, management, Admin); not buyers", () => {
    for (const r of ["evaluator", "div_head", "management", "admin"] as const) expect(canOpen(r, "master")).toBe(true);
    expect(canOpen("buyer", "master")).toBe(false);
  });

  it("reports (slice 9): every role opens them; the API shows viewers locked runs only", () => {
    for (const r of ["evaluator", "div_head", "buyer", "management", "admin"] as const) expect(canOpen(r, "reports")).toBe(true);
    expect(screensFor("buyer").map((s) => s.id)).toEqual(["home", "reports", "settings"]);
  });

  it("menus (16 Dec 2026): Upload sits in Master data, Users and Audit in Settings; old addresses still work", () => {
    expect(screensFor("admin").map((s) => s.id)).toEqual(["home", "runs", "settings", "master"]);
    expect(screensFor("evaluator").map((s) => s.id)).toEqual(["home", "runs", "settings", "master"]);
    expect(screensFor("management").map((s) => s.id)).toEqual(["home", "reports", "settings", "master"]);
    expect(redirectFor("upload")).toBe("master/upload");
    expect(redirectFor("users")).toBe("settings/users");
    expect(redirectFor("audit")).toBe("settings/audit");
    expect(redirectFor("runs/4")).toBeNull();
  });

  it("Settings menu: Admin sees scoring, users and audit; the evaluator scoring and its own audit; buyers scoring only", () => {
    const ids = (r: Parameters<typeof settingsSectionsFor>[0]) => settingsSectionsFor(r).flatMap((g) => g.items.map((i) => i.id));
    expect(ids("admin")).toEqual(["weights", "tables", "scope", "formulas", "groups", "flags", "users", "audit"]);
    expect(ids("evaluator")).toEqual(["weights", "tables", "scope", "formulas", "groups", "flags", "audit"]);
    expect(ids("buyer")).toEqual(["weights", "tables", "scope", "formulas", "groups", "flags"]);
  });

  it("an unknown screen address opens nothing", () => {
    expect(canOpen("admin", "settings-hack")).toBe(false);
  });
});
