// /api/settings (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023).
//
// GET                 periods, their setting sets, and the formula variants (every role: settings.read)
// GET ?set=ID         one setting set in full
// POST { action, ... } changes, each in one transaction with its audit entry (SPEC 3.2: "Setting
//                     changes are in the audit trail"):
//   createPeriod, updatePeriod, newDraft, discardDraft, saveParameters, chooseVariant,
//   setVendorGroup, saveFlagRule, removeFlagRule, previewFlagRule   -> settings.edit (evaluator, Admin)
//   approve                                                          -> settings.approve (Div. Head)
//
// Interim flow while SPEC Q-16 is open: drafts are edited, the Div. Head approves, an approved set
// never changes again (the database refuses it too, migration 0006). A change means a new draft.
import type pg from "pg";
import { requirePermission, type CurrentUser } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { CONDITION_TARGET, checkFlagRule, isListed, type Condition } from "./_lib/settings/flags.js";
import { FORMULA_METRICS, checkParameters, type FormulaMetric } from "./_lib/settings/parameters.js";
import { copyToDraft, createDefaultDraft, loadSet } from "./_lib/settings/store.js";

export const GET = handle(async (request) => {
  await requirePermission(request, "settings.read");
  const db = getPool();
  const setParam = new URL(request.url).searchParams.get("set");
  if (setParam !== null) {
    return json({ set: await loadSet(db, toId(setParam, "set")) });
  }
  const periods = (await db.query(
    `select id, code, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date, trial_round
       from period where deleted_at is null order by code desc`,
  )).rows;
  const sets = (await db.query(
    `select s.id, s.period_id, s.status, s.copied_from_id, s.approved_at, u.name as approved_by, s.updated_at, s.updated_by
       from setting_set s left join app_user u on u.id = s.approved_by
      where s.deleted_at is null order by s.id desc`,
  )).rows;
  const variants = (await db.query(
    `select id, code, metric, name, description from formula_variant where active and deleted_at is null order by metric, id`,
  )).rows;
  return json({
    periods: periods.map((p) => ({
      id: Number(p.id), code: p.code, startDate: p.start_date, endDate: p.end_date, trialRound: p.trial_round,
      sets: sets.filter((s) => s.period_id === p.id).map((s) => ({
        id: Number(s.id), status: s.status, copiedFromId: s.copied_from_id === null ? null : Number(s.copied_from_id),
        approvedAt: s.approved_at, approvedBy: s.approved_by, updatedAt: s.updated_at, updatedBy: s.updated_by,
      })),
    })),
    variants: variants.map((v) => ({ id: Number(v.id), code: v.code, metric: v.metric, name: v.name, description: v.description })),
  });
});

export const POST = handle(async (request) => {
  const body = await readJson(request);
  const action = String(body.action ?? "");
  if (action === "approve") {
    const user = await requirePermission(request, "settings.approve");
    return approve(user, body);
  }
  if (!ACTIONS[action]) throw new HttpError(400, `Unknown action. Use one of: ${[...Object.keys(ACTIONS), "approve"].join(", ")}.`);
  const user = await requirePermission(request, "settings.edit");
  return ACTIONS[action](user, body);
});

type Action = (user: CurrentUser, body: Record<string, unknown>) => Promise<Response>;

const ACTIONS: Record<string, Action> = {
  /** A new period, with a draft copied from the latest approved settings, or the defaults if none. */
  async createPeriod(user, body) {
    const code = String(body.code ?? "").trim().toUpperCase();
    const m = /^(\d{4})-H([12])$/.exec(code);
    if (!m || Number(m[1]) < 2020 || Number(m[1]) > 2100) throw new HttpError(400, "Write the period as year-H1 (Jan-Jun) or year-H2 (Jul-Dec), for example 2027-H1.");
    const trialRound = body.trialRound === undefined ? false : body.trialRound;
    if (typeof trialRound !== "boolean") throw new HttpError(400, "Trial round must be on or off.");

    const setId = await inTransaction(async (client) => {
      const taken = await client.query("select 1 from period where code = $1 and deleted_at is null", [code]);
      if (taken.rowCount) throw new HttpError(409, `Period ${code} already exists.`);
      const p = (await client.query(
        // start_date and end_date are worked out by the database from the code (migration 0004).
        `insert into period (code, trial_round, created_by, updated_by) values ($1, $2, $3, $3)
         returning id, code, start_date, end_date, trial_round`,
        [code, trialRound, user.email],
      )).rows[0];
      const latest = (await client.query(
        `select id from setting_set where status = 'approved' and deleted_at is null order by approved_at desc, id desc limit 1`,
      )).rows[0];
      const id = latest ? await copyToDraft(client, Number(latest.id), Number(p.id), user.email) : await createDefaultDraft(client, Number(p.id), user.email);
      await writeAudit(client, user, { action: "settings.period.create", entity: "period", entityId: p.id, after: { ...p, draftSetId: id, copiedFromSetId: latest ? Number(latest.id) : null } });
      return id;
    });
    return json({ set: await loadSet(getPool(), setId) }, 201);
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

  /** A new draft copied from any set (normally an approved one), in the same period. */
  async newDraft(user, body) {
    const fromId = toId(body.fromSetId, "fromSetId");
    const setId = await inTransaction(async (client) => {
      const from = (await client.query("select id, period_id from setting_set where id = $1 and deleted_at is null", [fromId])).rows[0];
      if (!from) throw new HttpError(404, "The settings to copy do not exist.");
      await refuseSecondDraft(client, Number(from.period_id));
      const id = await copyToDraft(client, fromId, Number(from.period_id), user.email);
      await writeAudit(client, user, { action: "settings.draft.create", entity: "setting_set", entityId: id, after: { id, copiedFromId: fromId } });
      return id;
    });
    return json({ set: await loadSet(getPool(), setId) }, 201);
  },

  async discardDraft(user, body) {
    const setId = toId(body.setId, "setId");
    await inTransaction(async (client) => {
      const before = await lockDraft(client, setId);
      await client.query("update setting_set set deleted_at = now(), updated_by = $2 where id = $1", [setId, user.email]);
      await writeAudit(client, user, { action: "settings.draft.discard", entity: "setting_set", entityId: setId, before });
    });
    return json({ ok: true });
  },

  async saveParameters(user, body) {
    const setId = toId(body.setId, "setId");
    const { value, problems } = checkParameters(body.parameters);
    if (problems.length) return json({ error: "Some values need fixing. Nothing was saved.", problems }, 422);
    await inTransaction(async (client) => {
      const before = await lockDraft(client, setId);
      await client.query("update setting_set set parameters = $2, updated_by = $3 where id = $1", [setId, JSON.stringify(value), user.email]);
      await writeAudit(client, user, { action: "settings.parameters.save", entity: "setting_set", entityId: setId, before: before.parameters, after: value });
    });
    return json({ set: await loadSet(getPool(), setId) });
  },

  /** Choose the formula variant for one metric (SPEC 3.2, OPEN-9: chosen from a built-in list). */
  async chooseVariant(user, body) {
    const setId = toId(body.setId, "setId");
    const metric = body.metric as FormulaMetric;
    if (!(FORMULA_METRICS as readonly string[]).includes(String(metric))) throw new HttpError(400, `Choose a metric: ${FORMULA_METRICS.join(", ")}.`);
    const variantId = toId(body.variantId, "variantId");
    await inTransaction(async (client) => {
      await lockDraft(client, setId);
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
    const setId = toId(body.setId, "setId");
    const groupId = toId(body.vendorGroupId, "vendorGroupId");
    if (typeof body.show !== "boolean" || typeof body.score !== "boolean") throw new HttpError(400, "Show and Score must each be on or off.");
    await inTransaction(async (client) => {
      await lockDraft(client, setId);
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

  /** Add a flag rule (no id) or change one (id). What it flags follows from the condition type. */
  async saveFlagRule(user, body) {
    const setId = toId(body.setId, "setId");
    // Body: { action: "saveFlagRule", setId, id?, rule: { name, condition, action, active } }.
    const { rule, problem } = checkFlagRule((body.rule ?? {}) as Record<string, unknown>);
    if (!rule) throw new HttpError(400, problem!);
    const target = CONDITION_TARGET[rule.condition.type];
    await inTransaction(async (client) => {
      await lockDraft(client, setId);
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
    const setId = toId(body.setId, "setId");
    const id = toId(body.id, "id");
    await inTransaction(async (client) => {
      await lockDraft(client, setId);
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
    const setId = toId(body.setId, "setId");
    const { rule, problem } = checkFlagRule({ name: "preview", action: "mark", condition: body.condition });
    if (!rule) throw new HttpError(400, problem!);
    const db = getPool();
    const d = await loadSet(db, setId);
    return json({ preview: await previewListed(db, rule.condition, d.period.startDate, d.period.endDate) });
  },
};

/** The Div. Head approves a complete draft. From then on it never changes. */
async function approve(user: CurrentUser, body: Record<string, unknown>): Promise<Response> {
  const setId = toId(body.setId, "setId");
  await inTransaction(async (client) => {
    await lockDraft(client, setId);
    const d = await loadSet(client, setId);
    if (d.problems.length) throw new HttpError(409, `These settings have values to fix first: ${d.problems.map((p) => p.message).join(" ")}`);
    if (d.missing.length) throw new HttpError(409, `Fill these in before approving: ${d.missing.join("; ")}.`);
    await client.query(
      "update setting_set set status = 'approved', approved_by = $2, approved_at = now(), updated_by = $3 where id = $1",
      [setId, user.id, user.email],
    );
    await writeAudit(client, user, {
      action: "settings.approve", entity: "setting_set", entityId: setId,
      before: { status: "draft" },
      after: { status: "approved", period: d.period.code, parameters: d.parameters, variants: d.variants, vendorGroups: d.vendorGroups.filter((g) => !g.show || !g.score), flagRules: d.flagRules },
    });
  });
  return json({ set: await loadSet(getPool(), setId) });
}

// ---- helpers ----

function toId(value: unknown, name: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, `Say which one to use (${name}).`);
  return n;
}

/** Locks a draft for this change. Approved or discarded sets are refused with a clear message. */
async function lockDraft(client: pg.PoolClient, setId: number) {
  const s = (await client.query(
    "select id, period_id, status, parameters from setting_set where id = $1 and deleted_at is null for update", [setId],
  )).rows[0];
  if (!s) throw new HttpError(404, "These settings do not exist (or were discarded).");
  if (s.status !== "draft") throw new HttpError(409, "These settings are approved and can no longer change. Start a new draft from them.");
  return s;
}

async function refuseSecondDraft(client: pg.PoolClient, periodId: number) {
  const d = await client.query("select id from setting_set where period_id = $1 and status = 'draft' and deleted_at is null", [periodId]);
  if (d.rowCount) throw new HttpError(409, "This period already has a draft. Edit that draft, or discard it first.");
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

