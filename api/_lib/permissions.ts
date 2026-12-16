// Who may do what (SPEC section 1, from FD 5.2; REQ-022).
// This file is the single source for both the API checks and the screens' menus.
// It has no server-only imports, so the screens can import it too.

export const ROLES = ["evaluator", "div_head", "buyer", "management", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  evaluator: "Purchasing evaluator",
  div_head: "Purchasing Div. Head",
  buyer: "Purchasing viewer (buyer)",
  management: "Management viewer",
  admin: "Admin (PMO)",
};

/** Every action the app checks. Later slices use the ones not yet built. */
export const PERMISSIONS = [
  "data.read", //            see loaded SAP / NCF data and the upload log (F-01)
  "data.upload", //          upload files and run syncs (F-01)
  "settings.read", //        see settings, formulas, vendor groups, flag rules (F-02, F-03, F-11)
  "settings.edit", //        edit settings in draft (F-02)
  "settings.approve", //     approve settings and flag rules (F-02, F-11)
  "runs.read_all", //        see runs in every state (F-08)
  "runs.read_locked", //     see approved and locked runs only (F-08)
  "runs.create", //          start draft runs (F-08)
  "runs.approve", //         approve and lock runs (F-08)
  "review.read", //          see review lists and flags (F-07, F-11)
  "review.edit", //          flag, exclude with reason, add notes (F-07, F-08, F-11)
  "reports.read", //         scorecard and PCH report (F-09); viewers: locked runs only
  "users.manage", //         add users, change roles, remove users (F-10)
  "audit.read_all", //       read every audit entry (F-10)
  "audit.read_own", //       read your own audit entries (F-10)
  "keys.manage", //          make and revoke API keys for systems that send data (Admin)
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, readonly Permission[]> = {
  evaluator: [
    "data.read", "data.upload",
    "settings.read", "settings.edit",
    "runs.read_all", "runs.create",
    "review.read", "review.edit",
    "reports.read",
    "audit.read_own",
  ],
  // Sees everything the evaluator sees, including every exclusion; approves. Does not upload or edit drafts.
  div_head: [
    "data.read",
    "settings.read", "settings.approve",
    "runs.read_all", "runs.approve",
    "review.read",
    "reports.read",
    "audit.read_all",
  ],
  // No access to data load (F-01); reports of locked runs only.
  buyer: ["settings.read", "runs.read_locked", "review.read", "reports.read"],
  // Read access to data; reports of locked runs only.
  management: ["data.read", "settings.read", "runs.read_locked", "review.read", "reports.read"],
  // User request 16 Dec 2026 (docs/DECISIONS.md): the Admin can do everything any role can, and
  // manages API keys. Every action is still in the audit trail under the Admin's name.
  admin: PERMISSIONS,
};

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export type RunStatus = "draft" | "submitted" | "locked";

/**
 * The submit / approve / lock flow for runs (SPEC 3.8, REQ-018). Switched off at the user's request
 * (16 Dec 2026, docs/DECISIONS.md): no step bar or approval buttons, and viewers see every run.
 * The API actions stay, so switching it back on is this one line.
 */
export const APPROVAL_FLOW = false;

/** With the approval flow on, buyers and management see only approved-and-locked runs (SPEC section 1). */
export function canSeeRun(role: Role, status: RunStatus): boolean {
  if (can(role, "runs.read_all")) return true;
  return can(role, "runs.read_locked") && (!APPROVAL_FLOW || status === "locked");
}
