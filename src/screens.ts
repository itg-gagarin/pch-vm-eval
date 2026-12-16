// The app's screens and who may open each one (SPEC section 4).
// Menus show only the screens a role may open; opening one by its address shows "no access".
import { can, type Permission, type Role } from "../api/_lib/permissions";

export interface ScreenInfo {
  id: string;
  title: string;
  permission: Permission | null; // null: every signed-in user
  /** Since 16 Dec 2026 some screens are a part of another page, not a menu item of their own. */
  partOf?: { screen: string; href: string };
}

export const SCREENS: ScreenInfo[] = [
  { id: "home", title: "Dashboard", permission: null },
  { id: "runs", title: "Runs and review", permission: "runs.read_all" }, // SPEC 4: evaluator, Div. Head (and Admin, who reads all runs)
  { id: "reports", title: "Reports", permission: "reports.read" }, // slice 9: every role; viewers see locked runs only
  { id: "settings", title: "Settings", permission: "settings.read" },
  { id: "master", title: "Master data", permission: "data.read" }, // read-only lists from the uploads
  { id: "upload", title: "Upload and preview", permission: "data.upload", partOf: { screen: "master", href: "master/upload" } },
  { id: "users", title: "Users and roles", permission: "users.manage", partOf: { screen: "settings", href: "settings/users" } },
  { id: "audit", title: "Audit trail", permission: null, partOf: { screen: "settings", href: "settings/audit" } }, // checked below: read_all or read_own
];

export function canOpen(role: Role, screenId: string): boolean {
  const screen = SCREENS.find((s) => s.id === screenId);
  if (!screen) return false;
  if (screen.id === "audit") return can(role, "audit.read_all") || can(role, "audit.read_own");
  return screen.permission === null || can(role, screen.permission);
}

/** The menu items of a role: the screens it may open, less those that are part of another page. */
export function screensFor(role: Role): ScreenInfo[] {
  return SCREENS.filter((s) => !s.partOf && canOpen(role, s.id))
    // Roles that see Runs and review get the PCH report as a tab there (user request 16 Dec 2026).
    .filter((s) => s.id !== "reports" || !can(role, "runs.read_all"));
}

/** Old addresses (#/upload, #/users, #/audit) open their place inside the new page. */
export function redirectFor(route: string): string | null {
  const [id, ...rest] = route.split("/");
  const s = SCREENS.find((x) => x.id === id && x.partOf);
  return s?.partOf ? [s.partOf.href, ...rest].join("/") : null;
}

/** The side menu: groups in the order of the work (user request 15 Dec 2026: menus per role). */
export const MENU_GROUPS: { label: string | null; ids: string[] }[] = [
  { label: null, ids: ["home"] },
  { label: "Evaluation", ids: ["runs", "reports"] },
  { label: "Data", ids: ["master"] },
  { label: "Administration", ids: ["settings"] },
];

/** The menu on the left of Settings (user request 16 Dec 2026). */
export const SETTINGS_SECTIONS: { group: string; items: { id: string; label: string; help: string }[] }[] = [
  { group: "Scoring", items: [
    { id: "weights", label: "Weights and grades", help: "The share of each score in the total, and the grade cut-offs." },
    { id: "tables", label: "Scoring tables", help: "How Delivery, Quality and Responsiveness turn into points." },
    { id: "scope", label: "Scope, price, calendar", help: "Which suppliers get a score, the price rules and the working week." },
    { id: "formulas", label: "Formulas", help: "The formula used for each score." },
    { id: "groups", label: "Vendor groups", help: "Which vendor groups are shown and scored." },
    { id: "flags", label: "Flag rules", help: "Rules that flag a line or supplier for review." },
  ] },
  { group: "Administration", items: [
    { id: "users", label: "Users and roles", help: "Who can sign in, and what each person may do. Every change is in the audit trail." },
    { id: "audit", label: "Audit trail", help: "Who changed what, and when." },
  ] },
];
export const SCORING_SECTIONS = SETTINGS_SECTIONS[0]!.items.map((i) => i.id);

/** The Settings sections a role sees: scoring with settings.read; Users and Audit as their screens. */
export function settingsSectionsFor(role: Role) {
  const allowed = (id: string) => (SCORING_SECTIONS.includes(id) ? can(role, "settings.read") : canOpen(role, id));
  return SETTINGS_SECTIONS.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.id)) })).filter((g) => g.items.length > 0);
}
