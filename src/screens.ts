// The app's screens and who may open each one (SPEC section 4).
// Menus show only the screens a role may open; opening one by its address shows "no access".
import { can, type Permission, type Role } from "../api/_lib/permissions";

export interface ScreenInfo {
  id: string;
  title: string;
  permission: Permission | null; // null: every signed-in user
}

export const SCREENS: ScreenInfo[] = [
  { id: "home", title: "Home", permission: null },
  { id: "upload", title: "Upload and preview", permission: "data.upload" },
  { id: "settings", title: "Settings", permission: "settings.read" },
  { id: "runs", title: "Runs and scope", permission: "runs.read_all" }, // SPEC 4: evaluator, Div. Head (and Admin, who reads all runs)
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
