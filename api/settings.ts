// /api/settings (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023).
//
// GET                 the general settings, the periods and the formula variants (every role: settings.read)
// GET ?set=ID         one setting set in full (the general one, or a copy frozen for a run)
// POST { action, ... } changes, each in one transaction with its audit entry (SPEC 3.2: "Setting
//                     changes are in the audit trail"):
//   createPeriod, updatePeriod, deletePeriod (Admin), saveParameters, chooseVariant,
//   setVendorGroup, setSupplier, saveFlagRule, removeFlagRule, previewFlagRule   -> settings.edit (evaluator, Admin)
//
// Since 16 Dec 2026 (user request, migration 0011): settings are general, not per period, and
// there is no approval. Changes apply to the next run; each run freezes a copy of the settings it
// used (runs.ts, freezeForRun), which never changes. setId may be left out: it means the general set.
import type pg from "pg";
import { requirePermission, type CurrentUser } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { can } from "./_lib/permissions.js";
import { CONDITION_TARGET, checkFlagRule, isListed, type Condition } from "./_lib/settings/flags.js";
import { FORMULA_METRICS, checkParameters, type FormulaMetric } from "./_lib/settings/parameters.js";
import { generalSetId, loadSet } from "./_lib/settings/store.js";

export const GET = handle(async (request) => {
  const user = await requirePermission(request, "settings.read");
  const db = getPool();
  const setParam = new URL(request.url).searchParams.get("set");
  if (setParam !== null) {
    return json({ set: await loadSet(db, toId(setParam, "set")) });
  }
  const general = await inTransaction((client) => generalSetId(client, user.email));
  const periods = (await db.query(
    `select id, code, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date, trial_round
       from period where deleted_at is null order by start_date desc, code desc`,
  )).rows;
  const sets = (await db.query(
    `select s.id, s.period_id, s.status, s.copied_from_id, s.approved_at, u.name as approved_by, s.updated_at, s.updated_by
       from setting_set s left join app_user u on u.id = s.approved_by
      where s.deleted_at is null order by s.id desc`,
  )).rows;
  const variants = (await db.query(
    `select id, code, metric, name, description from formula_variant where active and deleted_at is null order by metric, id`,
  )).rows;
  // Currencies of the loaded POs other than IDR, so the rate table can say which still need a rate.
  const currencies = (await db.query(
    `select upper(o.currency) as currency, count(distinct o.id)::int as pos, max(o.po_date)::text as latest_po
       from purchase_order o where o.deleted_at is null and o.doc_status <> 'Cancelled' and upper(o.currency) <> 'IDR'
      group by 1 order by 2 desc`,
  )).rows;
  return json({
    general: await loadSet(db, general),
    periods: periods.map((p) => ({
      id: Number(p.id), code: p.code, startDate: p.start_date, endDate: p.end_date, trialRound: p.trial_round,
      sets: sets.filter((s) => s.period_id === p.id).map((s) => ({
        id: Number(s.id), status: s.status, copiedFromId: s.copied_from_id === null ? null : Number(s.copied_from_id),
        approvedAt: s.approved_at, approvedBy: s.approved_by, updatedAt: s.updated_at, updatedBy: s.updated_by,
      })),
    })),
    variants: variants.map((v) => ({ id: Number(v.id), code: v.code, metric: v.metric, name: v.name, description: v.description })),
    currenciesInUse: currencies.map((c) => ({ currency: c.currency, pos: c.pos, latestPo: c.latest_po })),
  });
});

export const POST = handle(async (request) => {
  const body = await readJson(request);
  const action = String(body.action ?? "");
  if (!ACTIONS[action]) throw new HttpError(400, `Unknown action. Use one of: ${Object.keys(ACTIONS).join(", ")}.`);
  const user = await requirePermission(request, "settings.edit");
  return ACTIONS[action](user, body);
});

type Action = (user: CurrentUser, body: Record<string, unknown>) => Promise<Response>;

const ACTIONS: Record<string, Action> = {
  /**
   * A new period. Any start and end date (user request 16 Dec 2026, migration 0013); the name is
   * free (e.g. "2027-H1" or "2027 Q1"). A half-year name with no dates gets that half-year's dates.
   * The scope limits stay as set in Settings whatever the length (user's choice, 16 Dec 2026).
   * It holds runs only: settings are general (migration 0011).
   */
  async createPeriod(user, body) {
    let code = String(body.code ?? "").trim();
    if (!code || code.length > 40) throw new HttpError(400, "Name the period (up to 40 characters), for example 2027-H1.");
    const half = /^(\d{4})-H([12])$/i.exec(code);
    if (half) code = code.toUpperCase();
    let startDate = typeof body.startDate === "string" ? body.startDate : "";
    let endDate = typeof body.endDate === "string" ? body.endDate : "";
    if (!startDate && !endDate && half) {
      startDate = `${half[1]}-${half[2] === "1" ? "01-01" : "07-01"}`;
      endDate = `${half[1]}-${half[2] === "1" ? "06-30" : "12-31"}`;
    }
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) throw new HttpError(400, "Choose the first and the last day of the period.");
    if (endDate < startDate) throw new HttpError(400, "The last day must be on or after the first day.");
    if (startDate < "2020-01-01" || endDate > "2100-12-31") throw new HttpError(400, "The dates must be between 2020 and 2100.");
    if ((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 > 731) throw new HttpError(400, "A period can be at most two years long.");
    const trialRound = body.trialRound === undefined ? false : body.trialRound;
    if (typeof trialRound !== "boolean") throw new HttpError(400, "Trial round must be on or off.");
    const period = await inTransaction(async (client) => {
      const taken = await client.query("select 1 from period where lower(code) = lower($1) and deleted_at is null", [code]);
      if (taken.rowCount) throw new HttpError(409, `Period ${code} already exists.`);
      const p = (await client.query(
        `insert into period (code, start_date, end_date, trial_round, created_by, updated_by) values ($1, $2, $3, $4, $5, $5)
         returning id, code, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date, trial_round`,
        [code, startDate, endDate, trialRound, user.email],
      )).rows[0];
      await writeAudit(client, user, { action: "settings.period.create", entity: "period", entityId: p.id, after: p });
      return p;
    });
    return json({ period: { id: Number(period.id), code: period.code, startDate: period.start_date, endDate: period.end_date, trialRound: period.trial_round } }, 201);
  },

  /** The trial-round switch (SPEC 3.9: in the trial round grade E gets an improvement letter only). */
  async updatePeriod(user, body) {
    const periodId = toId(body.periodId, "periodId");
    if (typeof body.trialRound !== "boolean") throw new HttpError(400, "Trial round must be on or off.");
    await inTransaction(async (client) => {
      const before = (await client.query("select id, code, trial_round from period where id = $1 and deleted_at is null for update", [periodId])).rows[0];
      if (!before) throw new HttpError(404, "This period does not exist.");
      const after = (await client.query(
        "update period set trial_round = $2, updated_by = $3 where id = $1 returning id, code, trial_round",
        [periodId, body.trialRound, user.email],
      )).rows[0];
      await writeAudit(client, user, { action: "settings.period.update", entity: "period", entityId: periodId, before, after });
    });
    return json({ ok: true });
  },

  /**
   * Delete a period (user request 16 Dec 2026: "where can I delete it"). Admin only, signed in.
   * Soft delete (CLAUDE.md section 6): the period and its runs get deleted_at and leave every list;
   * nothing is erased, and the audit trail keeps what was removed. A locked run never changes, so
   * a period with one is refused. The person types the period code to confirm.
   */
  async deletePeriod(user, body) {
    if (!can(user.role, "users.manage") || user.apiKeyId !== undefined) throw new HttpError(403, "Only the Admin, signed in, can delete a period.");
    const periodId = toId(body.periodId, "periodId");
    const removed = await inTransaction(async (client) => {
      const p = (await client.query("select id, code, trial_round from period where id = $1 and deleted_at is null for update", [periodId])).rows[0];
      if (!p) throw new HttpError(404, "This period does not exist.");
      if (String(body.confirm ?? "").trim().toUpperCase() !== String(p.code).toUpperCase()) throw new HttpError(400, `Type ${p.code} to confirm.`);
      const runs = (await client.query(
        "select id, version, status from score_run where period_id = $1 and deleted_at is null order by version", [periodId],
      )).rows;
      const locked = runs.filter((r) => r.status === "locked");
      if (locked.length) {
        throw new HttpError(409, `${p.code} has ${locked.length === 1 ? "a final run" : `${locked.length} final runs`} (version ${locked.map((r) => r.version).join(", ")}). A final run never changes: void it first (open the run, Void), then delete the period.`);
      }
      await client.query("update score_run set deleted_at = now(), updated_by = $2 where period_id = $1 and deleted_at is null", [periodId, user.email]);
      await client.query("update period set deleted_at = now(), updated_by = $2 where id = $1", [periodId, user.email]);
      const after = { runsDeleted: runs.map((r) => ({ id: Number(r.id), version: r.version, status: r.status })) };
      await writeAudit(client, user, { action: "settings.period.delete", entity: "period", entityId: periodId, before: p, after });
      return { code: p.code as string, runs: runs.length };
    });
    return json({ ok: true, ...removed });
  },

  async saveParameters(user, body) {
    const setId = await targetSet(body);
    const { value, problems } = checkParameters(body.parameters);
    if (problems.length) return json({ error: "Some values need fixing. Nothing was saved.", problems }, 422);
    await inTransaction(async (client) => {
      const before = await lockGeneral(client, setId);
      await client.query("update setting_set set parameters = $2, updated_by = $3 where id = $1", [setId, JSON.stringify(value), user.email]);
      await writeAudit(client, user, { action: "settings.parameters.save", entity: "setting_set", entityId: setId, before: before.parameters, after: value });
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  /** Choose the formula variant for one metric (SPEC 3.2, OPEN-9: chosen from a built-in list). */
  async chooseVariant(user, body) {
    const setId = await targetSet(body);
    const metric = body.metric as FormulaMetric;
    if (!(FORMULA_METRICS as readonly string[]).includes(String(metric))) throw new HttpError(400, `Choose a metric: ${FORMULA_METRICS.join(", ")}.`);
    const variantId = toId(body.variantId, "variantId");
    await inTransaction(async (client) => {
      await lockGeneral(client, setId);
      const v = (await client.query(
        "select id, code from formula_variant where id = $1 and metric = $2 and active and deleted_at is null", [variantId, metric],
      )).rows[0];
      if (!v) throw new HttpError(400, "This formula is not available for this metric.");
      const before = (await client.query(
        `select f.code from setting_variant s join formula_variant f on f.id = s.formula_variant_id
          where s.setting_set_id = $1 and s.metric = $2 and s.deleted_at is null`, [setId, metric],
      )).rows[0];
      await client.query(
        `insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by) values ($1, $2, $3, $4, $4)
         on conflict (setting_set_id, metric) where deleted_at is null
         do update set formula_variant_id = excluded.formula_variant_id, updated_by = excluded.updated_by`,
        [setId, metric, variantId, user.email],
      );
      await writeAudit(client, user, {
        action: "settings.variant.choose", entity: "setting_set", entityId: setId,
        before: { metric, variant: before?.code ?? null }, after: { metric, variant: v.code },
      });
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  /** Show and Score switches for one vendor group (SPEC 3.3, REQ-009). Default: both on. */
  async setVendorGroup(user, body) {
    const setId = await targetSet(body);
    const groupId = toId(body.vendorGroupId, "vendorGroupId");
    if (typeof body.show !== "boolean" || typeof body.score !== "boolean") throw new HttpError(400, "Show and Score must each be on or off.");
    await inTransaction(async (client) => {
      await lockGeneral(client, setId);
      const g = (await client.query("select id, code from vendor_group where id = $1 and deleted_at is null", [groupId])).rows[0];
      if (!g) throw new HttpError(404, "This vendor group does not exist.");
      const before = (await client.query(
        "select show, score from vendor_group_setting where setting_set_id = $1 and vendor_group_id = $2 and deleted_at is null", [setId, groupId],
      )).rows[0] ?? { show: true, score: true };
      await client.query(
        `insert into vendor_group_setting (setting_set_id, vendor_group_id, show, score, created_by, updated_by) values ($1, $2, $3, $4, $5, $5)
         on conflict (setting_set_id, vendor_group_id) where deleted_at is null
         do update set show = excluded.show, score = excluded.score, updated_by = excluded.updated_by`,
        [setId, groupId, body.show, body.score, user.email],
      );
      await writeAudit(client, user, {
        action: "settings.vendor_group.update", entity: "setting_set", entityId: setId,
        before: { vendorGroup: g.code, ...before }, after: { vendorGroup: g.code, show: body.show, score: body.score },
      });
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  /**
   * Show and Score switches for one supplier (user request 24 Dec 2026). They win over the supplier's
   * vendor group. "reset": true removes them, so the supplier follows its group again.
   */
  async setSupplier(user, body) {
    const setId = await targetSet(body);
    const supplierId = toId(body.supplierId, "supplierId");
    const reset = body.reset === true;
    if (!reset && (typeof body.show !== "boolean" || typeof body.score !== "boolean")) throw new HttpError(400, "Show and Score must each be on or off.");
    await inTransaction(async (client) => {
      await lockGeneral(client, setId);
      const x = (await client.query("select id, vendor_code from supplier where id = $1 and deleted_at is null", [supplierId])).rows[0];
      if (!x) throw new HttpError(404, "This supplier does not exist.");
      const before = (await client.query(
        "select show, score from supplier_setting where setting_set_id = $1 and supplier_id = $2 and deleted_at is null", [setId, supplierId],
      )).rows[0] ?? null;
      if (reset) {
        await client.query(
          "update supplier_setting set deleted_at = now(), updated_by = $3 where setting_set_id = $1 and supplier_id = $2 and deleted_at is null",
          [setId, supplierId, user.email],
        );
      } else {
        await client.query(
          `insert into supplier_setting (setting_set_id, supplier_id, show, score, created_by, updated_by) values ($1, $2, $3, $4, $5, $5)
           on conflict (setting_set_id, supplier_id) where deleted_at is null
           do update set show = excluded.show, score = excluded.score, updated_by = excluded.updated_by`,
          [setId, supplierId, body.show, body.score, user.email],
        );
      }
      await writeAudit(client, user, {
        action: reset ? "settings.supplier.reset" : "settings.supplier.update", entity: "setting_set", entityId: setId,
        before: { supplier: x.vendor_code, ...(before ?? { followsGroup: true }) },
        after: reset ? { supplier: x.vendor_code, followsGroup: true } : { supplier: x.vendor_code, show: body.show, score: body.score },
      });
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  /** Add a flag rule (no id) or change one (id). What it flags follows from the condition type. */
  async saveFlagRule(user, body) {
    const setId = await targetSet(body);
    // Body: { action: "saveFlagRule", setId, id?, rule: { name, condition, action, active } }.
    const { rule, problem } = checkFlagRule((body.rule ?? {}) as Record<string, unknown>);
    if (!rule) throw new HttpError(400, problem!);
    const target = CONDITION_TARGET[rule.condition.type];
    await inTransaction(async (client) => {
      await lockGeneral(client, setId);
      if (body.id === undefined || body.id === null) {
        const after = (await client.query(
          `insert into flag_rule (setting_set_id, name, target, condition, action, active, created_by, updated_by)
           values ($1, $2, $3, $4, $5, $6, $7, $7) returning id, name, target, condition, action, active`,
          [setId, rule.name, target, JSON.stringify(rule.condition), rule.action, rule.active, user.email],
        )).rows[0];
        await writeAudit(client, user, { action: "settings.flag_rule.create", entity: "flag_rule", entityId: after.id, after });
      } else {
        const id = toId(body.id, "id");
        const before = (await client.query(
          "select id, name, target, condition, action, active from flag_rule where id = $1 and setting_set_id = $2 and deleted_at is null for update",
          [id, setId],
        )).rows[0];
        if (!before) throw new HttpError(404, "This flag rule does not exist in these settings.");
        const after = (await client.query(
          `update flag_rule set name = $2, target = $3, condition = $4, action = $5, active = $6, updated_by = $7
           where id = $1 returning id, name, target, condition, action, active`,
          [id, rule.name, target, JSON.stringify(rule.condition), rule.action, rule.active, user.email],
        )).rows[0];
        await writeAudit(client, user, { action: "settings.flag_rule.update", entity: "flag_rule", entityId: id, before, after });
      }
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  async removeFlagRule(user, body) {
    const setId = await targetSet(body);
    const id = toId(body.id, "id");
    await inTransaction(async (client) => {
      await lockGeneral(client, setId);
      const before = (await client.query(
        "select id, name, target, condition, action, active from flag_rule where id = $1 and setting_set_id = $2 and deleted_at is null for update",
        [id, setId],
      )).rows[0];
      if (!before) throw new HttpError(404, "This flag rule does not exist in these settings.");
      await client.query("update flag_rule set deleted_at = now(), updated_by = $2 where id = $1", [id, user.email]);
      await writeAudit(client, user, { action: "settings.flag_rule.remove", entity: "flag_rule", entityId: id, before });
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  /** What a listed rule would catch in the set's period, before saving it. Changes nothing. */
  async previewFlagRule(_user, body) {
    const setId = await targetSet(body);
    const { rule, problem } = checkFlagRule({ name: "preview", action: "mark", condition: body.condition });
    if (!rule) throw new HttpError(400, problem!);
    const db = getPool();
    const d = await loadSet(db, setId);
    // The general settings have no period: preview over the latest period (or this half-year).
    const p = d.period ?? (await db.query(
      `select to_char(start_date, 'YYYY-MM-DD') as "startDate", to_char(end_date, 'YYYY-MM-DD') as "endDate"
         from period where deleted_at is null order by start_date desc, code desc limit 1`,
    )).rows[0] ?? halfYear(new Date());
    return json({ preview: await previewListed(db, rule.condition, p.startDate, p.endDate) });
  },
};

// ---- helpers ----

function toId(value: unknown, name: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, `Say which one to use (${name}).`);
  return n;
}

/** The set a change is for: the one named, or else the general settings. */
async function targetSet(body: Record<string, unknown>): Promise<number> {
  if (body.setId !== undefined && body.setId !== null) return toId(body.setId, "setId");
  return inTransaction((client) => generalSetId(client, "system"));
}

/** Locks the general settings for this change. Copies frozen for a run (or old sets) are refused. */
async function lockGeneral(client: pg.PoolClient, setId: number) {
  const s = (await client.query(
    "select id, period_id, status, parameters from setting_set where id = $1 and deleted_at is null for update", [setId],
  )).rows[0];
  if (!s) throw new HttpError(404, "These settings do not exist.");
  if (s.period_id !== null || s.status !== "draft") throw new HttpError(409, "These are the settings a run used; they can no longer change. Edit the general settings instead.");
  return s;
}

/** Jan-Jun or Jul-Dec of the given day. */
function halfYear(d: Date) {
  const y = d.getUTCFullYear();
  return d.getUTCMonth() < 6 ? { startDate: `${y}-01-01`, endDate: `${y}-06-30` } : { startDate: `${y}-07-01`, endDate: `${y}-12-31` };
}

/** For listed rules: which codes are known, and how many PO lines of the period they match. */
async function previewListed(db: pg.Pool, c: Condition, start: string, end: string) {
  if (!isListed(c.type)) {
    return { checkedNow: false, message: "This condition needs scores or NCF data, so it is checked when a run is made." };
  }
  const codes = (c as { codes: string[] }).codes;
  const known = {
    listed_suppliers: "select vendor_code as code from supplier where vendor_code = any($1) and deleted_at is null",
    listed_items: "select item_code as code from item where item_code = any($1) and deleted_at is null",
    listed_vendor_groups: "select code from vendor_group where code = any($1) and deleted_at is null",
  }[c.type];
  const found = new Set((await db.query(known, [codes])).rows.map((r) => r.code as string));
  const match = {
    listed_suppliers: "s.vendor_code = any($1)",
    listed_items: "i.item_code = any($1)",
    listed_vendor_groups: "g.code = any($1)",
  }[c.type];
  const lines = (await db.query(
    `select count(*)::int as lines, count(distinct s.id)::int as suppliers
       from po_line l
       join purchase_order o on o.id = l.purchase_order_id and o.deleted_at is null
       join supplier s on s.id = o.supplier_id
       join vendor_group g on g.id = s.vendor_group_id
       join item i on i.id = l.item_id
      where l.deleted_at is null and o.po_date between $2 and $3 and ${match}`,
    [codes, start, end],
  )).rows[0];
  return {
    checkedNow: true,
    known: codes.filter((x) => found.has(x)),
    unknown: codes.filter((x) => !found.has(x)),
    poLines: lines.lines,
    suppliers: lines.suppliers,
  };
}


/** yyyy-mm-dd and a real calendar day. */
function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
