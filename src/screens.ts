// The app's screens and who may open each one (SPEC section 4).
// Menus show only the screens a role may open; opening one by its address shows "no access".
import { can, type Permission, type Role } from "../api/_lib/permissions";

export interface ScreenInfo {
  id: string;
  title: string;
  permission: Permission | null; // null: every signed-in user
}

export const SCREENS: ScreenInfo[] = [
  { id: "home", title: "Dashboard", permission: null },
  { id: "runs", title: "Runs and review", permission: "runs.read_all" }, // SPEC 4: evaluator, Div. Head (and Admin, who reads all runs)
  { id: "reports", title: "Reports", permission: "reports.read" }, // slice 9: every role; viewers see locked runs only
  { id: "settings", title: "Settings", permission: "settings.read" },
  { id: "master", title: "Master data", permission: "data.read" }, // read-only lists from the uploads
  { id: "upload", title: "Upload and preview", permission: "data.upload" },
  { id: "users", title: "Users and roles", permission: "users.manage" },
  { id: "audit", title: "Audit trail", permission: null }, // checked below: read_all or read_own
];

export function canOpen(role: Role, screenId: string): boolean {
  const screen = SCREENS.find((s) => s.id === screenId);
  if (!screen) return false;
  if (screen.id === "audit") return can(role, "audit.read_all") || can(role, "audit.read_own");
  return screen.permission === null || can(role, screen.permission);
}

export function screensFor(role: Role): ScreenInfo[] {
  return SCREENS.filter((s) => canOpen(role, s.id));
}

/** The side menu: groups in the order of the work (user request 15 Dec 2026: menus per role). */
export const MENU_GROUPS: { label: string | null; ids: string[] }[] = [
  { label: null, ids: ["home"] },
  { label: "Evaluation", ids: ["runs", "reports", "settings"] },
  { label: "Data", ids: ["master", "upload"] },
  { label: "Administration", ids: ["users", "audit"] },
];
