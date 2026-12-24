// Show and Score switches (SPEC 3.3, REQ-009), for vendor groups and, since 24 Dec 2026, for single
// suppliers. A supplier's own switch wins over its group's; with none set, the group's applies.
//
// - Score decides who is scored. It is frozen with the run (settings snapshot), so a locked run
//   never changes when the settings do.
// - Show only decides who is listed. It follows the CURRENT settings (user decision 24 Dec 2026:
//   "even in the setting internal already off it still shown on the runs"), so switching a group or
//   a supplier off hides it at once in every run, locked ones included. Its scores are kept.
//
// Runs frozen before 23 Dec 2026 name vendor groups by their old code (the group name); the groups
// then moved to SAP codes ("V. Internal Group" became "113"). Their switches are found by id, then
// by code, then by name, so an old run still finds its group.
import type pg from "pg";

export interface GroupSnap { vendorGroupId?: number; code: string; name: string; show: boolean; score: boolean }
export interface SupplierSnap { supplierId: number; vendorCode: string; show: boolean; score: boolean }
export interface GroupRef { id: number; code: string; name: string }

const norm = (s: string) => s.toLowerCase().replace(/^[a-z]\.\s*/, "").replace(/[^a-z0-9]/g, "");

/** The frozen switch of a vendor group in a run's snapshot: by id, else by code, else by name. */
export function frozenGroup(list: GroupSnap[], g: GroupRef): GroupSnap | undefined {
  return list.find((x) => x.vendorGroupId === g.id)
    ?? list.find((x) => x.vendorGroupId === undefined && x.code === g.code)
    ?? list.find((x) => x.vendorGroupId === undefined && norm(x.name) === norm(g.name));
}

/** Is the supplier scored in this run (frozen settings)? With the reason when it is not. */
export function frozenScore(
  snap: { vendorGroups: GroupSnap[]; suppliers?: SupplierSnap[] }, supplierId: number, g: GroupRef,
): { score: boolean; why: string | null } {
  const own = snap.suppliers?.find((s) => s.supplierId === supplierId);
  if (own) return { score: own.score, why: own.score ? null : "Supplier: Score is switched off" };
  const group = frozenGroup(snap.vendorGroups, g);
  const score = group?.score ?? true;
  return { score, why: score ? null : `Vendor group ${g.name}: Score is switched off` };
}

/** The switches in the current general settings: what is shown now. */
export interface LiveSwitches {
  groups: Map<number, { show: boolean; score: boolean }>;
  suppliers: Map<number, { show: boolean; score: boolean }>;
}

export async function loadLiveSwitches(db: pg.ClientBase | pg.Pool): Promise<LiveSwitches> {
  const set = (await db.query("select id from setting_set where period_id is null and deleted_at is null")).rows[0];
  if (!set) return { groups: new Map(), suppliers: new Map() };
  const [g, s] = await Promise.all([
    db.query("select vendor_group_id, show, score from vendor_group_setting where setting_set_id = $1 and deleted_at is null", [set.id]),
    db.query("select supplier_id, show, score from supplier_setting where setting_set_id = $1 and deleted_at is null", [set.id]),
  ]);
  return {
    groups: new Map(g.rows.map((r) => [Number(r.vendor_group_id), { show: r.show, score: r.score }])),
    suppliers: new Map(s.rows.map((r) => [Number(r.supplier_id), { show: r.show, score: r.score }])),
  };
}

/** Is the supplier listed now? Its own switch, else its group's, else yes. */
export function shownNow(live: LiveSwitches, supplierId: number, vendorGroupId: number): boolean {
  return live.suppliers.get(supplierId)?.show ?? live.groups.get(vendorGroupId)?.show ?? true;
}
