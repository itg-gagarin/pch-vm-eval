// Reading and copying setting sets (F-02, F-03, F-11). Server only.
// Since 16 Dec 2026 (user request, migration 0011) settings are general: one set with no period,
// edited directly, no approval. A run freezes a copy of it into its period (freezeForRun).
import type pg from "pg";
import { HttpError } from "../http.js";
import { DEFAULT_FLAG_RULE, type Condition } from "./flags.js";
import { DEFAULT_PARAMETERS, FORMULA_METRICS, checkParameters, missingForApproval, type FormulaMetric, type Parameters } from "./parameters.js";
import { describeFormula } from "./formula-text.js";
import type { GroupSnap, SupplierSnap } from "../runs/switches.js";

type Db = pg.Pool | pg.PoolClient;

export interface SupplierSwitch {
  supplierId: number; vendorCode: string; name: string; groupCode: string; groupName: string;
  show: boolean; score: boolean; updatedBy: string; updatedAt: string;
}

export interface VendorGroupSwitch {
  vendorGroupId: number;
  code: string;
  name: string;
  countryType: string;
  suppliers: number;
  show: boolean;
  score: boolean;
}

export interface FlagRuleRow {
  id: number;
  name: string;
  target: string;
  condition: Condition;
  action: string;
  active: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface SetDetail {
  id: number;
  status: "draft" | "approved";
  /** null for the general settings; a frozen copy made for a run belongs to that run's period. */
  period: { id: number; code: string; startDate: string; endDate: string; trialRound: boolean } | null;
  parameters: Parameters;
  variants: Partial<Record<FormulaMetric, { id: number; code: string; name: string }>>;
  vendorGroups: VendorGroupSwitch[];
  /** Suppliers with their own Show / Score switch (24 Dec 2026); the others follow their vendor group. */
  supplierSwitches: SupplierSwitch[];
  flagRules: FlagRuleRow[];
  copiedFromId: number | null;
  approvedBy: string | null;
  approvedAt: string | null;
  updatedAt: string;
  updatedBy: string;
  /** Problems in the saved parameters (normally none: saving refuses them). */
  problems: { field: string; message: string }[];
  /** What must still be filled in before approval. */
  missing: string[];
}

/** Everything about one setting set, as the screen and the run snapshot need it. */
export async function loadSet(db: Db, setId: number): Promise<SetDetail> {
  const s = (await db.query(
    `select s.id, s.status, s.parameters, s.copied_from_id, s.approved_at, s.updated_at, s.updated_by,
            u.name as approved_by_name,
            p.id as period_id, p.code, to_char(p.start_date, 'YYYY-MM-DD') as start_date,
            to_char(p.end_date, 'YYYY-MM-DD') as end_date, p.trial_round
       from setting_set s
       left join period p on p.id = s.period_id
       left join app_user u on u.id = s.approved_by
      where s.id = $1 and s.deleted_at is null`,
    [setId],
  )).rows[0];
  if (!s) throw new HttpError(404, "These settings do not exist (or were discarded).");

  const variants = (await db.query(
    `select v.metric, f.id, f.code, f.name from setting_variant v
       join formula_variant f on f.id = v.formula_variant_id
      where v.setting_set_id = $1 and v.deleted_at is null`,
    [setId],
  )).rows;
  const vendorGroups = (await db.query(
    `select g.id, g.code, g.name, g.country_type,
            (select count(*) from supplier x where x.vendor_group_id = g.id and x.deleted_at is null)::int as suppliers,
            coalesce(v.show, true) as show, coalesce(v.score, true) as score
       from vendor_group g
       left join vendor_group_setting v on v.vendor_group_id = g.id and v.setting_set_id = $1 and v.deleted_at is null
      where g.deleted_at is null
      order by g.code`,
    [setId],
  )).rows;
  const supplierSwitches = (await db.query(
    `select v.supplier_id, x.vendor_code, x.name, g.code as group_code, g.name as group_name, v.show, v.score, v.updated_by, v.updated_at
       from supplier_setting v
       join supplier x on x.id = v.supplier_id
       join vendor_group g on g.id = x.vendor_group_id
      where v.setting_set_id = $1 and v.deleted_at is null
      order by x.vendor_code`,
    [setId],
  )).rows;
  const rules = (await db.query(
    `select id, name, target, condition, action, active, updated_at, updated_by
       from flag_rule where setting_set_id = $1 and deleted_at is null order by id`,
    [setId],
  )).rows;

  const { value: parameters, problems } = checkParameters(s.parameters);
  const chosen = Object.fromEntries(variants.map((v) => [v.metric, { id: Number(v.id), code: v.code, name: v.name }]));
  return {
    id: Number(s.id),
    status: s.status,
    period: s.period_id === null ? null : { id: Number(s.period_id), code: s.code, startDate: s.start_date, endDate: s.end_date, trialRound: s.trial_round },
    parameters,
    variants: chosen,
    vendorGroups: vendorGroups.map((g) => ({
      vendorGroupId: Number(g.id), code: g.code, name: g.name, countryType: g.country_type, suppliers: g.suppliers, show: g.show, score: g.score,
    })),
    supplierSwitches: supplierSwitches.map((r) => ({
      supplierId: Number(r.supplier_id), vendorCode: r.vendor_code, name: r.name, groupCode: r.group_code, groupName: r.group_name,
      show: r.show, score: r.score, updatedBy: r.updated_by, updatedAt: r.updated_at,
    })),
    flagRules: rules.map((r) => ({
      id: Number(r.id), name: r.name, target: r.target, condition: r.condition, action: r.action, active: r.active,
      updatedAt: r.updated_at, updatedBy: r.updated_by,
    })),
    copiedFromId: s.copied_from_id === null ? null : Number(s.copied_from_id),
    approvedBy: s.approved_by_name ?? null,
    approvedAt: s.approved_at ?? null,
    updatedAt: s.updated_at,
    updatedBy: s.updated_by,
    problems,
    missing: missingForApproval(parameters, Object.fromEntries(variants.map((v) => [v.metric, v.code]))),
  };
}

/**
 * The settings as a run copies them into score_run.settings_snapshot (SPEC 3.2: "copied into each
 * run and cannot change after the run is locked"). Only approved sets can be copied into a run.
 * Plain JSON, so a later draft edit can never reach a run that already holds it.
 */
export async function buildSnapshot(db: Db, setId: number) {
  const d = await loadSet(db, setId);
  if (d.status !== "approved" || !d.period) throw new HttpError(409, "Only settings frozen for a run can be copied into it.");
  return {
    settingSetId: d.id,
    period: d.period,
    approvedBy: d.approvedBy,
    approvedAt: d.approvedAt,
    parameters: d.parameters,
    variants: Object.fromEntries(FORMULA_METRICS.map((m) => [m, d.variants[m]?.code ?? null])),
    // Each formula in plain sentences, frozen with the run (slice 18): the run shows what it computed.
    formulaText: Object.fromEntries(FORMULA_METRICS.map((m) => [m, describeFormula(m, d.variants[m]?.code, d.parameters)])) as Record<string, string[]>,
    // vendorGroupId since 24 Dec 2026: a run then finds its groups even when a code changes (switches.ts).
    vendorGroups: d.vendorGroups.map((g) => ({ vendorGroupId: g.vendorGroupId, code: g.code, name: g.name, show: g.show, score: g.score })) as GroupSnap[],
    suppliers: d.supplierSwitches.map((x) => ({ supplierId: x.supplierId, vendorCode: x.vendorCode, show: x.show, score: x.score })) as SupplierSnap[],
    flagRules: d.flagRules.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, target: r.target, condition: r.condition, action: r.action })),
  };
}

/** Variants that are the only choice for their metric are chosen for a new period; the rest stay open. */
async function onlyChoiceVariants(db: Db): Promise<{ id: number; metric: string }[]> {
  const r = await db.query(
    `select min(id) as id, metric from formula_variant where active and deleted_at is null
      group by metric having count(*) = 1`,
  );
  return r.rows.map((x) => ({ id: Number(x.id), metric: x.metric }));
}

/** A new draft with the default values (SPEC 3.2 to 3.10) and the default flag rule. */
export async function createDefaultDraft(client: pg.PoolClient, periodId: number | null, by: string): Promise<number> {
  const id = Number((await client.query(
    `insert into setting_set (period_id, status, parameters, created_by, updated_by) values ($1, 'draft', $2, $3, $3) returning id`,
    [periodId, JSON.stringify(DEFAULT_PARAMETERS), by],
  )).rows[0].id);
  for (const v of await onlyChoiceVariants(client)) {
    await client.query(
      `insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by) values ($1, $2, $3, $4, $4)`,
      [id, v.metric, v.id, by],
    );
  }
  await client.query(
    `insert into flag_rule (setting_set_id, name, target, condition, action, active, created_by, updated_by)
     values ($1, $2, 'po_line', $3, $4, true, $5, $5)`,
    [id, DEFAULT_FLAG_RULE.name, JSON.stringify(DEFAULT_FLAG_RULE.condition), DEFAULT_FLAG_RULE.action, by],
  );
  return id;
}

/** A new draft in `periodId` holding a copy of set `fromId`: parameters, formulas, switches and flag rules. */
export async function copyToDraft(client: pg.PoolClient, fromId: number, periodId: number | null, by: string): Promise<number> {
  const id = Number((await client.query(
    `insert into setting_set (period_id, status, parameters, copied_from_id, created_by, updated_by)
     select $2, 'draft', parameters, id, $3, $3 from setting_set where id = $1 and deleted_at is null
     returning id`,
    [fromId, periodId, by],
  )).rows[0]?.id);
  if (!id) throw new HttpError(404, "The settings to copy do not exist.");
  await client.query(
    `insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by)
     select $2, metric, formula_variant_id, $3, $3 from setting_variant where setting_set_id = $1 and deleted_at is null`,
    [fromId, id, by],
  );
  await client.query(
    `insert into vendor_group_setting (setting_set_id, vendor_group_id, show, score, created_by, updated_by)
     select $2, vendor_group_id, show, score, $3, $3 from vendor_group_setting where setting_set_id = $1 and deleted_at is null`,
    [fromId, id, by],
  );
  await client.query(
    `insert into supplier_setting (setting_set_id, supplier_id, show, score, created_by, updated_by)
     select $2, supplier_id, show, score, $3, $3 from supplier_setting where setting_set_id = $1 and deleted_at is null`,
    [fromId, id, by],
  );
  await client.query(
    `insert into flag_rule (setting_set_id, name, target, condition, action, active, created_by, updated_by)
     select $2, name, target, condition, action, active, $3, $3 from flag_rule where setting_set_id = $1 and deleted_at is null order by id`,
    [fromId, id, by],
  );
  return id;
}

/** The general settings' id; made from the defaults the first time (a new database). */
export async function generalSetId(client: pg.PoolClient, by: string): Promise<number> {
  const found = (await client.query("select id from setting_set where period_id is null and deleted_at is null")).rows[0];
  if (found) return Number(found.id);
  // Two first requests at once: the unique index lets only one through; the other reads it.
  await client.query("lock table setting_set in share row exclusive mode");
  const again = (await client.query("select id from setting_set where period_id is null and deleted_at is null")).rows[0];
  return again ? Number(again.id) : createDefaultDraft(client, null, by);
}

/**
 * Freezes the general settings for a run of `periodId`: a copy in that period, marked approved by
 * the person running it, which nothing can change any more (migration 0006). Refuses settings
 * with values missing or wrong, naming them, so a run never uses half-filled settings.
 */
export async function freezeForRun(client: pg.PoolClient, periodId: number, user: { id: number; email: string }): Promise<number> {
  const general = await generalSetId(client, user.email);
  const d = await loadSet(client, general);
  if (d.problems.length) throw new HttpError(409, `Settings have values to fix first: ${d.problems.map((p) => p.message).join(" ")}`);
  if (d.missing.length) throw new HttpError(409, `Fill these in under Settings before running: ${d.missing.join("; ")}.`);
  const id = await copyToDraft(client, general, periodId, user.email);
  await client.query(
    "update setting_set set status = 'approved', approved_by = $2, approved_at = now(), updated_by = $3 where id = $1",
    [id, user.id, user.email],
  );
  return id;
}
