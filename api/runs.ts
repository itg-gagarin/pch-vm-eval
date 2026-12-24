// /api/runs (F-03, later F-04 to F-08; REQ-008, REQ-017, REQ-018).
//
// GET              the runs this role may see, newest first (viewers: locked runs only)
// GET ?run=ID      one run: settings used, AND / OR comparison, suppliers with scope, reason and
//                  scores, data issues
// GET ?run=ID&supplier=SID   drill-down: one supplier's line results (slice 5: Delivery)
// GET ?run=ID&lines=not_counted_yet   every Delivery line of the run that is not counted yet
// POST { action: "create", periodId }              -> runs.create (evaluator)
//      a new draft version for the period, using the period's latest approved settings
// POST { action: "setScopeRule", runId, rule }     -> runs.create, draft runs only
// GET ?run=ID&review=1      every exclusion, flag and note of the run (what the Div. Head checks)
// GET ?dashboard=1[&period=CODE][&run=ID]  a period's run summed up for the Dashboard (slice 13): the
//                           run asked for, else the period's final run, else its newest draft (run-choice.ts)
// GET ?run=ID&report=pch    the PCH report (slice 9, F-09; REQ-020): suppliers in scope, ranked, with
//                           the largest-value item; same visibility as the run (viewers: locked only)
// Slice 8 (F-08, F-11; SPEC 3.8 to 3.10), all on draft runs only unless said otherwise:
// POST exclude { lineId, reason } / restore { lineId }                 -> review.edit (evaluator)
// POST realPriceChange { lineId, on, reason }                          -> review.edit
// POST clearFlag { flagId, note }                                      -> review.edit
// POST addNote { runId, supplierId?, note }                            -> review.edit
// POST submit { runId }      draft -> submitted (no open hold flag)    -> runs.create
// POST sendBack { runId, note }  submitted -> draft (interim, Q-09)    -> runs.approve (Div. Head)
// POST approve { runId }     submitted -> locked; never changes again  -> runs.approve
// POST finalise { runId }    draft -> locked in one step, while the approval flow is off
//                            (user request 16 Dec 2026, "Finalise button")  -> runs.approve (Div. Head, Admin)
//
// Slice 4: scope. Slice 5: Delivery. Slice 6: Quality, Responsiveness. Slice 7: Price.
// Slice 8: total, grade, action, review, submit / approve / lock.
import { requirePermission, requireUser } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { defaultPeriod, pickRun } from "./_lib/run-choice.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { APPROVAL_FLOW, can, canSeeRun, type Permission, type RunStatus } from "./_lib/permissions.js";
import { computeDelivery } from "./_lib/runs/delivery.js";
import { computeDeliveryDue } from "./_lib/runs/delivery-due.js";
import { describeFormula } from "./_lib/settings/formula-text.js";
import { FORMULA_METRICS } from "./_lib/settings/parameters.js";
import { computeNcfScores } from "./_lib/runs/ncf-scores.js";
import { computePrice, type PriceVariant } from "./_lib/runs/price.js";
import { applyFlagRules } from "./_lib/runs/flags-apply.js";
import { rescore } from "./_lib/runs/rescore.js";
import type { CurrentUser } from "./_lib/auth.js";
import type pg from "pg";
import { compare, decideScope, loadActivity, loadNonIdrPos, type ScopeRule } from "./_lib/runs/scope.js";
import { buildSnapshot, freezeForRun } from "./_lib/settings/store.js";
import { frozenScore, loadLiveSwitches, shownNow, type LiveSwitches } from "./_lib/runs/switches.js";

type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;

export const GET = handle(async (request) => {
  const user = await requireUser(request);
  if (!can(user.role, "runs.read_all") && !can(user.role, "runs.read_locked")) {
    throw new HttpError(403, "Your role does not allow this. Ask the Admin (PMO) if you need access.");
  }
  const db = getPool();
  const runParam = new URL(request.url).searchParams.get("run");

  if (new URL(request.url).searchParams.get("dashboard") !== null) return json(await dashboard(user, new URL(request.url).searchParams));
  const coverageParam = new URL(request.url).searchParams.get("coverage");
  if (coverageParam !== null) return json(await coverage(toId(coverageParam, "coverage")));

  if (runParam === null) {
    const runs = (await db.query(
      `select r.id, p.code as period, r.period_id, r.version, r.status, r.scope_rule, r.setting_set_id, r.created_at, r.created_by,
              (select count(*) from supplier_score s where s.score_run_id = r.id and s.deleted_at is null)::int as suppliers
         from score_run r join period p on p.id = r.period_id
        where r.deleted_at is null
        order by p.start_date desc, p.code desc, r.version desc`,
    )).rows.filter((r) => canSeeRun(user.role, r.status as RunStatus));
    // Every period for those who run (settings are general, migration 0011, so a run can start in
    // any of them); for the others, the periods with a run they may see (slice 13: one period picker).
    const periods = await listPeriods(user, runs.map((r) => Number(r.period_id)));
    return json({
      runs: runs.map((r) => ({
        id: Number(r.id), period: r.period, periodId: Number(r.period_id), version: r.version, status: r.status, scopeRule: r.scope_rule,
        settingSetId: Number(r.setting_set_id), suppliers: r.suppliers, createdAt: r.created_at, createdBy: r.created_by,
      })),
      periods,
    });
  }

  const runId = toId(runParam, "run");
  const params = new URL(request.url).searchParams;
  const run = (await db.query(
    `select r.id, p.code as period, r.version, r.status, r.job_status, r.scope_rule, r.setting_set_id, r.settings_snapshot,
            r.data_cutoff, r.created_at, r.created_by, r.submitted_at, su.name as submitted_by, r.locked_at, ap.name as approved_by,
            r.sent_back_at, sb.name as sent_back_by, p.trial_round
       from score_run r join period p on p.id = r.period_id
       left join app_user su on su.id = r.submitted_by left join app_user ap on ap.id = r.approved_by
       left join app_user sb on sb.id = r.sent_back_by
      where r.id = $1 and r.deleted_at is null`,
    [runId],
  )).rows[0];
  // A run a role may not see answers like a run that does not exist.
  if (!run || !canSeeRun(user.role, run.status)) throw new HttpError(404, "This run does not exist.");
  const snapshot = run.settings_snapshot as Snapshot;
  // Show follows the current settings, Score the run's frozen copy (switches.ts).
  const groups: Switches = { snapshot, live: await loadLiveSwitches(db) };

  // Drill-down: one supplier's lines.
  if (params.get("supplier") !== null) {
    const supplierId = toId(params.get("supplier"), "supplier");
    const lines = (await db.query(
      `select l.id, l.metric, l.status, l.points::float8 as points, l.detail,
              (select i.description from item i where i.item_code = l.detail->>'itemCode' and i.deleted_at is null limit 1) as item_name,
              (select jsonb_build_object('reason', e.reason, 'by', u.name, 'at', e.excluded_at)
                 from line_exclusion e join app_user u on u.id = e.excluded_by where e.line_result_id = l.id and e.deleted_at is null) as exclusion,
              (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'type', f.flag_type, 'status', f.status, 'holds', f.holds, 'note', f.note) || f.detail order by f.id), '[]')
                 from flag f where f.line_result_id = l.id and f.deleted_at is null) as flags
         from line_result l join supplier_score s on s.id = l.supplier_score_id
        where l.score_run_id = $1 and s.supplier_id = $2 and l.deleted_at is null
        order by l.metric, l.detail->>'dueDate' nulls first, l.detail->>'sentDate', l.detail->>'itemCode', l.detail->>'poDate', l.detail->>'poNo', (l.detail->>'lineNo')::int`,
      [runId, supplierId],
    )).rows;
    const estimates = (await db.query(
      `select i.item_code, e.po_count, e.median_days::float8 as median_days, e.rounded_days
         from lead_time_estimate e left join item i on i.id = e.item_id
        where e.score_run_id = $1 and e.supplier_id = $2 and e.deleted_at is null order by i.item_code nulls first`,
      [runId, supplierId],
    )).rows;
    // Suppliers of a group with Show off are not listed anywhere, so their page does not open either.
    const supplier = (await supplierRows(runId, groups, supplierId)).find((r) => r.groupShown);
    if (!supplier) throw new HttpError(404, "This supplier is not part of this run.");
    const review = await reviewLists(runId, supplierId);
    const previous = await previousResult(user, run.period, supplierId);
    return json({
      previous,
      run: { id: Number(run.id), period: run.period, version: run.version, status: run.status, scopeRule: run.scope_rule, settings: runSettings(snapshot), trialRound: run.trial_round },
      supplier,
      lines: lines.map((l) => ({ ...l.detail, itemName: l.item_name ?? null, id: Number(l.id), metric: l.metric, status: l.status, points: l.points, exclusion: l.exclusion, flags: l.flags })),
      supplierFlags: review.flags.filter((f) => f.lineId === null),
      notes: review.notes,
      estimates: estimates.map((e) => ({ itemCode: e.item_code, poCount: e.po_count, medianDays: e.median_days, roundedDays: e.rounded_days })),
    });
  }

  // Every line that is not counted yet (SPEC 4: out-of-scope and data issues), at most 2,000.
  if (params.get("lines") === "not_counted_yet") {
    const lines = (await db.query(
      `select x.id as supplier_id, x.vendor_code, x.name, l.metric, l.detail,
              (select i.description from item i where i.item_code = l.detail->>'itemCode' and i.deleted_at is null limit 1) as item_name
         from line_result l join supplier_score s on s.id = l.supplier_score_id join supplier x on x.id = s.supplier_id
        where l.score_run_id = $1 and l.metric = 'delivery' and l.status = 'not_counted_yet' and l.deleted_at is null
        order by x.vendor_code, l.detail->>'poNo', (l.detail->>'lineNo')::int limit 2000`,
      [runId],
    )).rows;
    return json({ lines: lines.map((l) => ({ supplierId: Number(l.supplier_id), vendorCode: l.vendor_code, name: l.name, metric: l.metric, status: "not_counted_yet", points: null, ...l.detail, itemName: l.item_name ?? null })) });
  }

  // The non-standard price review list (SPEC 3.7, REQ-014), at most 5,000 lines.
  if (params.get("lines") === "non_standard") {
    const lines = (await db.query(
      `select l.id, x.id as supplier_id, x.vendor_code, x.name, vg.code as group_code, x.vendor_group_id, l.detail,
              (select i.description from item i where i.item_code = l.detail->>'itemCode' and i.deleted_at is null limit 1) as item_name,
              (select jsonb_build_object('reason', e.reason, 'by', u.name, 'at', e.excluded_at)
                 from line_exclusion e join app_user u on u.id = e.excluded_by where e.line_result_id = l.id and e.deleted_at is null) as exclusion,
              (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'type', f.flag_type, 'status', f.status, 'holds', f.holds, 'note', f.note) || f.detail order by f.id), '[]')
                 from flag f where f.line_result_id = l.id and f.deleted_at is null) as flags
         from line_result l join supplier_score s on s.id = l.supplier_score_id join supplier x on x.id = s.supplier_id
         join vendor_group vg on vg.id = x.vendor_group_id
        where l.score_run_id = $1 and l.metric = 'price' and l.status = 'non_standard' and l.deleted_at is null
        order by l.detail->>'itemCode', l.detail->>'uom', l.detail->>'poDate', l.detail->>'poNo' limit 5000`,
      [runId],
    )).rows.filter((l) => shownNow(groups.live, Number(l.supplier_id), Number(l.vendor_group_id)));
    return json({ lines: lines.map((l) => ({ supplierId: Number(l.supplier_id), vendorCode: l.vendor_code, name: l.name, metric: "price", status: "non_standard", points: null, ...l.detail, itemName: l.item_name ?? null, id: Number(l.id), exclusion: l.exclusion, flags: l.flags })) });
  }

  if (params.get("review") !== null) return json(await reviewLists(runId, null));

  if (params.get("report") === "pch") {
    const start = snapshot.period?.startDate ?? null;
    const end = snapshot.period?.endDate ?? null;
    const rows = (await supplierRows(runId, groups)).filter((r) => r.groupShown && r.inScope);
    const top = await topItems(runId, start, end);
    const flags = new Map((await db.query(
      `select s.supplier_id, count(*) filter (where f.status = 'cleared')::int as cleared
         from flag f join supplier_score s on s.id = f.supplier_score_id
        where f.score_run_id = $1 and f.deleted_at is null and f.flag_type = 'rule' group by s.supplier_id`, [runId],
    )).rows.map((r) => [Number(r.supplier_id), r.cleared as number]));
    const country = new Map((await db.query("select code, country_type from vendor_group where deleted_at is null")).rows.map((g) => [g.code, g.country_type]));
    // Rank: total, highest first; ties by PO value. No total (held by a flag): last, no rank (SPEC Q-40).
    rows.sort((a, z) => (a.total === null) !== (z.total === null) ? (a.total === null ? 1 : -1) : ((z.total ?? 0) - (a.total ?? 0)) || (z.poValue - a.poValue));
    let rank = 0;
    return json({
      run: { id: Number(run.id), period: run.period, version: run.version, status: run.status, scopeRule: run.scope_rule, lockedAt: run.locked_at, approvedBy: run.approved_by, settings: runSettings(snapshot) },
      rows: rows.map((r) => ({
        rank: r.total === null ? null : ++rank, supplierId: r.supplierId, vendorCode: r.vendorCode, name: r.name, groupCode: r.groupCode, groupName: r.groupName,
        countryType: country.get(r.groupCode) ?? null, topItem: top.get(r.supplierId) ?? null, poValue: r.poValue, receipts: r.grpoLines,
        delivery: r.delivery, quality: r.quality, responsiveness: r.responsiveness, price: r.price, total: r.total, grade: r.grade, action: r.action,
        naReasons: r.naReasons, openFlags: r.openFlags, clearedFlags: flags.get(r.supplierId) ?? 0, exclusions: r.exclusions,
      })),
    });
  }

  const rows = await supplierRows(runId, groups);
  const issues = (await db.query(
    `select issue_type, entity_table, entity_id, message from data_issue where score_run_id = $1 and deleted_at is null order by id`,
    [runId],
  )).rows;

  return json({
    run: {
      id: Number(run.id), period: run.period, version: run.version, status: run.status, jobStatus: run.job_status,
      scopeRule: run.scope_rule, settingSetId: Number(run.setting_set_id), dataCutoff: run.data_cutoff,
      createdAt: run.created_at, createdBy: run.created_by,
      submittedAt: run.submitted_at, submittedBy: run.submitted_by, lockedAt: run.locked_at, approvedBy: run.approved_by,
      sentBackAt: run.sent_back_at, sentBackBy: run.sent_back_by, trialRound: run.trial_round,
      settings: runSettings(snapshot),
    },
    review: await reviewCounts(runId),
    comparison: compare(rows),
    // Show off: the group's suppliers stay in the counts but are left out of the lists (SPEC 3.3).
    suppliers: rows.filter((r) => r.groupShown),
    hiddenSuppliers: rows.filter((r) => !r.groupShown).length,
    issues: issues.map((i) => ({ type: i.issue_type, table: i.entity_table, entityId: i.entity_id === null ? null : Number(i.entity_id), message: i.message })),
  });
});

export const POST = handle(async (request) => {
  const body = await readJson(request);
  const review = REVIEW_ACTIONS[String(body.action)];
  if (review) {
    const user = await requirePermission(request, review.permission);
    return review.run(user, body);
  }
  const user = await requirePermission(request, "runs.create");
  if (body.action === "create") {
    const periodId = toId(body.periodId, "periodId");
    const runId = await inTransaction(async (client) => {
      // Lock the period so two runs started at once cannot take the same version number.
      const period = (await client.query(
        `select id, code, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date
           from period where id = $1 and deleted_at is null for update`,
        [periodId],
      )).rows[0];
      if (!period) throw new HttpError(404, "This period does not exist.");
      // The general settings, frozen into a copy for this run (migration 0011): later edits never reach it.
      const set = { id: await freezeForRun(client, periodId, user) };
      const snapshot = await buildSnapshot(client, set.id);
      const version = (await client.query(
        "select coalesce(max(version), 0) + 1 as v from score_run where period_id = $1", [periodId],
      )).rows[0].v;
      const rule: ScopeRule = "AND";
      const run = (await client.query(
        `insert into score_run (period_id, version, setting_set_id, settings_snapshot, scope_rule, status, job_status, data_cutoff, created_by, updated_by)
         values ($1, $2, $3, $4, $5, 'draft', 'running', now(), $6, $6) returning id`,
        [periodId, version, set.id, JSON.stringify(snapshot), rule, user.email],
      )).rows[0];
      const id = Number(run.id);

      const counts = await computeScope(client, id, snapshot, rule, period.start_date, period.end_date, user.email);
      // Scores are computed for every supplier in scope under OR (OR includes AND), so flipping
      // the rule never needs a re-run.
      const scored = new Map<number, number>((await client.query(
        "select supplier_id, id from supplier_score where score_run_id = $1 and in_scope_or and deleted_at is null", [id],
      )).rows.map((r) => [Number(r.supplier_id), Number(r.id)]));
      // Delivery by the formula frozen in the run (slice 17): "Due vs actual date", or the Release 1
      // lead-time formula for settings that still hold it.
      const deliveryVariant = snapshot.variants.delivery;
      if (deliveryVariant !== "DELIVERY_DUE_VS_ACTUAL" && deliveryVariant !== "DELIVERY_ON_TIME_COMPLETE") {
        throw new HttpError(409, `The settings have no Delivery formula this release can compute (${deliveryVariant ?? "none"}). Choose one in Settings.`);
      }
      // The run date in Indonesian time (WIB): a line not come by then is judged on it.
      const runDate = (await client.query("select to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as d")).rows[0].d as string;
      const delivery = deliveryVariant === "DELIVERY_DUE_VS_ACTUAL"
        ? await computeDeliveryDue(client, {
          runId: id, start: period.start_date, end: period.end_date, runDate, scored, params: snapshot.parameters.delivery, by: user.email,
        })
        : await computeDelivery(client, {
          runId: id, start: period.start_date, end: period.end_date, scored, params: snapshot.parameters.delivery, by: user.email,
        });
      const ncf = await computeNcfScores(client, {
        runId: id, start: period.start_date, end: period.end_date, scored, params: snapshot.parameters, by: user.email,
      });
      const variant = snapshot.variants.price;
      if (variant !== "PRICE_POINTS_DIV_2" && variant !== "PRICE_WITHIN_ALLOWANCE_100") {
        throw new HttpError(409, `The approved settings have no Price formula this release can compute (${variant ?? "none"}).`);
      }
      const price = await computePrice(client, {
        runId: id, start: period.start_date, end: period.end_date, scored, params: snapshot.parameters.price,
        variant: variant as PriceVariant, by: user.email,
      });
      const flags = await applyFlagRules(client, id, snapshot.flagRules as never, period.start_date, period.end_date, user.email);
      const totals = await rescore(client, rescoreContext(id, snapshot, user.email));
      await client.query("update score_run set job_status = 'done', updated_by = $2 where id = $1", [id, user.email]);
      await writeAudit(client, user, {
        action: "run.create", entity: "score_run", entityId: id, runId: id,
        after: { period: period.code, version, settingSetId: Number(set.id), scopeRule: rule, ...counts, delivery, ncf, price, flags, totals },
      });
      return id;
    });
    return json({ runId }, 201);
  }

  if (body.action === "setScopeRule") {
    const runId = toId(body.runId, "runId");
    const rule = body.rule;
    if (rule !== "AND" && rule !== "OR") throw new HttpError(400, "Choose AND or OR.");
    await inTransaction(async (client) => {
      const run = (await client.query("select id, status, scope_rule from score_run where id = $1 and deleted_at is null for update", [runId])).rows[0];
      if (!run) throw new HttpError(404, "This run does not exist.");
      if (run.status !== "draft") throw new HttpError(409, "Only a draft run can change its scope rule.");
      if (run.scope_rule === rule) return;
      await client.query("update score_run set scope_rule = $2, updated_by = $3 where id = $1", [runId, rule, user.email]);
      const changed = await client.query(
        `update supplier_score set in_scope = case when $2 = 'AND' then in_scope_and else in_scope_or end, updated_by = $3
          where score_run_id = $1 and deleted_at is null and in_scope is distinct from (case when $2 = 'AND' then in_scope_and else in_scope_or end)`,
        [runId, rule, user.email],
      );
      await writeAudit(client, user, {
        action: "run.scope_rule", entity: "score_run", entityId: runId, runId,
        before: { scopeRule: run.scope_rule }, after: { scopeRule: rule, suppliersChanged: changed.rowCount },
      });
    });
    return json({ ok: true });
  }

  throw new HttpError(400, `Unknown action. Use create, setScopeRule, ${Object.keys(REVIEW_ACTIONS).join(", ")}.`);
});

/** Writes one supplier_score row per active supplier, and the run's data issues. */
async function computeScope(
  client: import("pg").PoolClient, runId: number, snapshot: Snapshot, rule: ScopeRule, start: string, end: string, by: string,
) {
  // Runs frozen before slice 19 have no currency choice: they kept Release 1's rule (IDR only).
  const currency = snapshot.parameters.scope.poValue.currency ?? "idr_only";
  const rates = snapshot.parameters.currencyRates ?? [];
  const activity = await loadActivity(client, start, end, currency, rates);
  // Score switches as frozen in the run: the supplier's own, else its vendor group's (switches.ts).
  const decided = activity.map((a) => {
    const sw = frozenScore(snapshot, a.supplierId, { id: a.groupId, code: a.groupCode, name: a.groupName });
    return { a, d: decideScope(a, snapshot.parameters.scope, sw.score, sw.why) };
  });
  if (decided.length) {
    // One insert for every supplier (about 600 a period).
    await client.query(
      `insert into supplier_score (score_run_id, supplier_id, po_value, grpo_line_count, in_scope_and, in_scope_or, in_scope, scope_reason, created_by, updated_by)
       select $1, x.supplier_id, x.po_value, x.grpo_lines, x.in_and, x.in_or, case when $2 = 'AND' then x.in_and else x.in_or end, x.reason, $3, $3
         from unnest($4::bigint[], $5::numeric[], $6::int[], $7::boolean[], $8::boolean[], $9::text[])
              as x(supplier_id, po_value, grpo_lines, in_and, in_or, reason)`,
      [
        runId, rule, by,
        decided.map((x) => x.a.supplierId), decided.map((x) => x.a.poValue), decided.map((x) => x.a.grpoLines),
        decided.map((x) => x.d.inAnd), decided.map((x) => x.d.inOr), decided.map((x) => x.d.reason),
      ],
    );
  }
  const nonIdr = await loadNonIdrPos(client, start, end, currency, rates);
  for (const po of nonIdr) {
    await client.query(
      `insert into data_issue (score_run_id, issue_type, entity_table, entity_id, message, created_by, updated_by)
       values ($1, 'currency_not_converted', 'purchase_order', $2, $3, $4, $4)`, // entity_id null = a summary per currency
      [runId, po.id, po.message, by],
    );
  }
  return {
    suppliers: decided.length,
    inScopeAnd: decided.filter((x) => x.d.inAnd).length,
    inScopeOr: decided.filter((x) => x.d.inOr).length,
    dataIssues: nonIdr.length,
  };
}

function toId(value: unknown, name: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, `Say which one to use (${name}).`);
  return n;
}

type Switches = { snapshot: Snapshot; live: LiveSwitches };
/**
 * One row per supplier of a run (or just one supplier), with its scope and scores. groupShown: listed
 * now (current Show switches); groupScored: scored in this run (frozen Score switches). Both take the
 * supplier's own switch first, then its vendor group's.
 */
async function supplierRows(runId: number, groups: Switches, supplierId: number | null = null) {
  return (await getPool().query(
    `select s.supplier_id, x.vendor_code, x.name, vg.id as group_id, vg.code as group_code, vg.name as group_name, vg.country_type,
            s.po_value::float8 as po_value, s.grpo_line_count, s.in_scope_and, s.in_scope_or, s.in_scope, s.scope_reason,
            s.delivery::float8 as delivery, s.quality::float8 as quality, s.responsiveness::float8 as responsiveness, s.price::float8 as price, s.na_reasons,
            s.total::float8 as total, s.grade, s.action,
            (select count(*) from flag f where f.supplier_score_id = s.id and f.status = 'open' and f.deleted_at is null and f.flag_type = 'rule')::int as open_flags,
            (select count(*) from flag f where f.supplier_score_id = s.id and f.status = 'open' and f.deleted_at is null and f.holds)::int as open_holds,
            (select count(*) from line_exclusion e join line_result l on l.id = e.line_result_id where l.supplier_score_id = s.id and e.deleted_at is null)::int as exclusions,
            (select count(*) from line_result l where l.supplier_score_id = s.id and l.metric = 'delivery' and l.status = 'counted')::int as delivery_counted,
            (select count(*) from line_result l where l.supplier_score_id = s.id and l.metric = 'delivery' and l.status = 'not_counted_yet')::int as delivery_waiting,
            (select count(*) from line_result l where l.supplier_score_id = s.id and l.metric = 'price' and l.status = 'non_standard')::int as price_non_standard
       from supplier_score s
       join supplier x on x.id = s.supplier_id
       join vendor_group vg on vg.id = x.vendor_group_id
      where s.score_run_id = $1 and s.deleted_at is null and ($2::bigint is null or s.supplier_id = $2)
      order by s.po_value desc, x.vendor_code`,
    [runId, supplierId],
  )).rows.map((r) => {
    const sid = Number(r.supplier_id);
    const scored = frozenScore(groups.snapshot, sid, { id: Number(r.group_id), code: r.group_code, name: r.group_name });
    return {
      supplierId: Number(r.supplier_id), vendorCode: r.vendor_code, name: r.name, groupCode: r.group_code, groupName: r.group_name,
      localImport: r.country_type as "Local" | "Import",
      poValue: Number(r.po_value), grpoLines: r.grpo_line_count, inAnd: r.in_scope_and, inOr: r.in_scope_or, inScope: r.in_scope,
      reason: r.scope_reason, groupShown: shownNow(groups.live, sid, Number(r.group_id)), groupScored: scored.score, scoreOffWhy: scored.why,
      delivery: r.delivery, quality: r.quality, responsiveness: r.responsiveness, price: r.price, priceNonStandard: r.price_non_standard, deliveryCounted: r.delivery_counted, deliveryWaiting: r.delivery_waiting, naReasons: r.na_reasons,
      total: r.total as number | null, grade: r.grade as string | null, action: r.action as string | null, openFlags: r.open_flags, openHolds: r.open_holds, exclusions: r.exclusions,
    };
  });
}

/** The parts of a run's approved settings the screens show: scope tests, rules, grade bands for colouring. */
function runSettings(snapshot: Snapshot) {
  return {
    approvedBy: snapshot.approvedBy, approvedAt: snapshot.approvedAt, scope: snapshot.parameters.scope, currencyRates: snapshot.parameters.currencyRates ?? [],
    delivery: snapshot.parameters.delivery, price: snapshot.parameters.price, quality: snapshot.parameters.quality,
    responsiveness: snapshot.parameters.responsiveness, gradeBands: snapshot.parameters.gradeBands, weights: snapshot.parameters.weights,
    priceFormula: snapshot.variants.price ?? null, deliveryFormula: snapshot.variants.delivery ?? null,
    // Runs made before slice 18 have no frozen text: it is written from their frozen settings.
    formulas: (snapshot as { formulaText?: Record<string, string[]> }).formulaText
      ?? Object.fromEntries(FORMULA_METRICS.map((m) => [m, describeFormula(m, snapshot.variants[m], snapshot.parameters)])),
  };
}

// ---------- slice 8: review, submit, approve, lock ----------

function rescoreContext(runId: number, snapshot: Snapshot, by: string, supplierScoreId?: number) {
  return {
    runId, parameters: snapshot.parameters, priceVariant: snapshot.variants.price as PriceVariant,
    trialRound: Boolean(snapshot.period?.trialRound), by, supplierScoreId,
  };
}

/** Locks the run row for a change; refuses unless it is in one of `allowed`. */
async function lockRun(client: pg.PoolClient, runId: number, allowed: RunStatus[]) {
  const run = (await client.query(
    "select id, status, settings_snapshot from score_run where id = $1 and deleted_at is null for update", [runId],
  )).rows[0];
  if (!run) throw new HttpError(404, "This run does not exist.");
  if (!allowed.includes(run.status)) {
    const now = run.status === "locked" ? "approved and locked; re-run to make a new version"
      : run.status === "submitted" ? "submitted to the Div. Head; ask for it to be sent back first" : "still a draft";
    throw new HttpError(409, `This run is ${now}.`);
  }
  return { id: Number(run.id), status: run.status as RunStatus, snapshot: run.settings_snapshot as Snapshot };
}

/** A line result and its run, locked for a review change on a draft run. */
async function lockLine(client: pg.PoolClient, lineId: number) {
  const line = (await client.query(
    `select l.id, l.score_run_id, l.supplier_score_id, l.metric, l.status, l.detail from line_result l where l.id = $1 and l.deleted_at is null`, [lineId],
  )).rows[0];
  if (!line) throw new HttpError(404, "This line does not exist.");
  const run = await lockRun(client, Number(line.score_run_id), ["draft"]);
  return { line, run, ss: Number(line.supplier_score_id) };
}

function text(value: unknown, what: string, max = 1000): string {
  const t = String(value ?? "").trim();
  if (!t) throw new HttpError(400, `Write ${what}.`);
  if (t.length > max) throw new HttpError(400, `Keep ${what} under ${max} characters.`);
  return t;
}

const lineLabel = (d: Record<string, unknown>) => `PO ${d.poNo}/${d.lineNo}${d.itemCode ? ` (${d.itemCode})` : ""}`;

type ReviewAction = { permission: Permission; run: (user: CurrentUser, body: Record<string, unknown>) => Promise<Response> };

const REVIEW_ACTIONS: Record<string, ReviewAction> = {
  /** SPEC 3.9: the evaluator excludes a Delivery or Price line, with a reason. */
  exclude: { permission: "review.edit", async run(user, body) {
    const lineId = toId(body.lineId, "lineId");
    const reason = text(body.reason, "the reason for the exclusion", 500);
    await inTransaction(async (client) => {
      const { line, run, ss } = await lockLine(client, lineId);
      const ok = (line.metric === "delivery" && line.status === "counted") || (line.metric === "price" && ["counted", "non_standard"].includes(line.status));
      if (!ok) throw new HttpError(409, "Only counted Delivery lines and counted or non-standard Price lines can be excluded in this release.");
      const taken = await client.query("select 1 from line_exclusion where line_result_id = $1 and deleted_at is null", [lineId]);
      if (taken.rowCount) throw new HttpError(409, "This line is already excluded.");
      await client.query(
        `insert into line_exclusion (line_result_id, reason, excluded_by, created_by, updated_by) values ($1, $2, $3, $4, $4)`,
        [lineId, reason, user.id, user.email],
      );
      await rescore(client, rescoreContext(run.id, run.snapshot, user.email, ss));
      await writeAudit(client, user, { action: "run.line.exclude", entity: "line_result", entityId: lineId, runId: run.id, after: { line: lineLabel(line.detail), metric: line.metric, reason } });
    });
    return json({ ok: true });
  } },

  restore: { permission: "review.edit", async run(user, body) {
    const lineId = toId(body.lineId, "lineId");
    await inTransaction(async (client) => {
      const { line, run, ss } = await lockLine(client, lineId);
      const e = await client.query(
        "update line_exclusion set deleted_at = now(), updated_by = $2 where line_result_id = $1 and deleted_at is null returning reason", [lineId, user.email],
      );
      if (!e.rowCount) throw new HttpError(409, "This line is not excluded.");
      await rescore(client, rescoreContext(run.id, run.snapshot, user.email, ss));
      await writeAudit(client, user, { action: "run.line.restore", entity: "line_result", entityId: lineId, runId: run.id, before: { reason: e.rows[0].reason }, after: { line: lineLabel(line.detail) } });
    });
    return json({ ok: true });
  } },

  /** SPEC 3.7: a non-standard price the evaluator confirms as a real price change is scored after all. */
  realPriceChange: { permission: "review.edit", async run(user, body) {
    const lineId = toId(body.lineId, "lineId");
    const on = body.on !== false;
    await inTransaction(async (client) => {
      const { line, run, ss } = await lockLine(client, lineId);
      if (line.metric !== "price" || line.status !== "non_standard") throw new HttpError(409, "Only a non-standard price line can be marked as a real price change.");
      const current = await client.query(
        "select id from flag where line_result_id = $1 and flag_type = 'real_price_change' and deleted_at is null", [lineId],
      );
      if (on) {
        if (!line.detail.ifReal) throw new HttpError(409, `This line cannot be scored even as a real price change: ${line.detail.ifRealWhy ?? "no base price"}.`);
        if (current.rowCount) throw new HttpError(409, "This line is already marked as a real price change.");
        const reason = text(body.reason, "why this is a real price change", 500);
        await client.query(
          `insert into flag (score_run_id, line_result_id, supplier_score_id, flag_type, status, note, detail, created_by, updated_by)
           values ($1, $2, $3, 'real_price_change', 'open', $4, $5, $6, $6)`,
          [run.id, lineId, ss, reason, JSON.stringify({ ruleName: "Real price change", condition: "Confirmed by the evaluator", action: "score" }), user.email],
        );
        await writeAudit(client, user, { action: "run.line.real_price_change", entity: "line_result", entityId: lineId, runId: run.id, after: { line: lineLabel(line.detail), reason } });
      } else {
        if (!current.rowCount) throw new HttpError(409, "This line is not marked as a real price change.");
        await client.query("update flag set deleted_at = now(), updated_by = $2 where id = $1", [current.rows[0].id, user.email]);
        await writeAudit(client, user, { action: "run.line.real_price_change_undo", entity: "line_result", entityId: lineId, runId: run.id, after: { line: lineLabel(line.detail) } });
      }
      await rescore(client, rescoreContext(run.id, run.snapshot, user.email, ss));
    });
    return json({ ok: true });
  } },

  /** SPEC 3.10: each flag can be cleared with a note. A cleared hold flag lets its line or supplier be scored. */
  clearFlag: { permission: "review.edit", async run(user, body) {
    const flagId = toId(body.flagId, "flagId");
    const note = text(body.note, "a note on why the flag is cleared", 1000);
    await inTransaction(async (client) => {
      const f = (await client.query(
        "select id, score_run_id, supplier_score_id, status, flag_type, detail from flag where id = $1 and deleted_at is null", [flagId],
      )).rows[0];
      if (!f || f.flag_type !== "rule") throw new HttpError(404, "This flag does not exist.");
      if (f.status !== "open") throw new HttpError(409, "This flag is already cleared.");
      const run = await lockRun(client, Number(f.score_run_id), ["draft"]);
      await client.query(
        "update flag set status = 'cleared', note = $2, cleared_by = $3, cleared_at = now(), updated_by = $4 where id = $1",
        [flagId, note, user.id, user.email],
      );
      await rescore(client, rescoreContext(run.id, run.snapshot, user.email, Number(f.supplier_score_id)));
      await writeAudit(client, user, { action: "run.flag.clear", entity: "flag", entityId: flagId, runId: run.id, after: { rule: f.detail?.ruleName, note } });
    });
    return json({ ok: true });
  } },

  addNote: { permission: "review.edit", async run(user, body) {
    const runId = toId(body.runId, "runId");
    const note = text(body.note, "the note", 2000);
    const supplierId = body.supplierId === undefined || body.supplierId === null ? null : toId(body.supplierId, "supplierId");
    await inTransaction(async (client) => {
      await lockRun(client, runId, ["draft"]);
      const r = await client.query(
        "insert into run_note (score_run_id, supplier_id, note, created_by, updated_by) values ($1, $2, $3, $4, $4) returning id",
        [runId, supplierId, note, user.email],
      );
      await writeAudit(client, user, { action: "run.note.add", entity: "run_note", entityId: r.rows[0].id, runId, after: { supplierId, note } });
    });
    return json({ ok: true });
  } },

  /** Draft -> submitted. Open "hold from scoring" flags must be cleared first. */
  submit: { permission: "runs.create", async run(user, body) {
    const runId = toId(body.runId, "runId");
    await inTransaction(async (client) => {
      await lockRun(client, runId, ["draft"]);
      const holds = (await client.query(
        "select count(*)::int as n from flag where score_run_id = $1 and holds and status = 'open' and deleted_at is null", [runId],
      )).rows[0].n;
      if (holds) throw new HttpError(409, `${holds} "hold from scoring" flag${holds === 1 ? " is" : "s are"} still open. Clear ${holds === 1 ? "it" : "them"} with a note in Review before submitting.`);
      await client.query(
        "update score_run set status = 'submitted', submitted_by = $2, submitted_at = now(), updated_by = $3 where id = $1", [runId, user.id, user.email],
      );
      await writeAudit(client, user, { action: "run.submit", entity: "score_run", entityId: runId, runId, before: { status: "draft" }, after: { status: "submitted" } });
    });
    return json({ ok: true });
  } },

  /** Interim (SPEC Q-09): the Div. Head sends a submitted run back to the evaluator, with a note. */
  sendBack: { permission: "runs.approve", async run(user, body) {
    const runId = toId(body.runId, "runId");
    const note = text(body.note, "what should change", 2000);
    await inTransaction(async (client) => {
      await lockRun(client, runId, ["submitted"]);
      await client.query(
        `update score_run set status = 'draft', submitted_by = null, submitted_at = null, sent_back_by = $2, sent_back_at = now(), updated_by = $3 where id = $1`,
        [runId, user.id, user.email],
      );
      await client.query(
        "insert into run_note (score_run_id, note, created_by, updated_by) values ($1, $2, $3, $3)", [runId, `Sent back: ${note}`, user.email],
      );
      await writeAudit(client, user, { action: "run.send_back", entity: "score_run", entityId: runId, runId, before: { status: "submitted" }, after: { status: "draft", note } });
    });
    return json({ ok: true });
  } },

  /**
   * Draft -> locked in one step (user request 16 Dec 2026: runs were "always draft" once the
   * approval flow was switched off). Only while APPROVAL_FLOW is off; the Div. Head or Admin. Open
   * "hold from scoring" flags must be cleared first, as for submit. The database then keeps the run
   * as it is for good (the lock triggers); a correction is a new run version.
   */
  finalise: { permission: "runs.approve", async run(user, body) {
    if (APPROVAL_FLOW) throw new HttpError(409, "Runs are submitted and approved: use Submit, then Approve.");
    if (user.apiKeyId !== undefined) throw new HttpError(403, "An API key cannot finalise a run.");
    const runId = toId(body.runId, "runId");
    await inTransaction(async (client) => {
      await lockRun(client, runId, ["draft"]);
      const holds = (await client.query(
        "select count(*)::int as n from flag where score_run_id = $1 and holds and status = 'open' and deleted_at is null", [runId],
      )).rows[0].n;
      if (holds) throw new HttpError(409, `${holds} "hold from scoring" flag${holds === 1 ? " is" : "s are"} still open. Clear ${holds === 1 ? "it" : "them"} with a note in Review before finalising.`);
      const counts = await reviewCounts(runId, client);
      await client.query(
        `update score_run set status = 'locked', submitted_by = $2, submitted_at = now(), approved_by = $2, locked_at = now(), updated_by = $3 where id = $1`,
        [runId, user.id, user.email],
      );
      await writeAudit(client, user, { action: "run.finalise", entity: "score_run", entityId: runId, runId, before: { status: "draft" }, after: { status: "locked", ...counts } });
    });
    return json({ ok: true });
  } },

  /**
   * Void a run (user request 16 Dec 2026, migration 0013): Admin only, with a reason. The run leaves
   * every list, the Dashboard and the reports, but stays in the database with who voided it and
   * why; the audit trail keeps the entry. For a final run this is the only change the database
   * allows (guard_locked_run). Used for a run that should not count, e.g. finalised before the
   * period's data was loaded.
   */
  void: { permission: "users.manage", async run(user, body) {
    if (user.apiKeyId !== undefined) throw new HttpError(403, "An API key cannot void a run.");
    const runId = toId(body.runId, "runId");
    const reason = String(body.reason ?? "").trim();
    if (reason.length < 5 || reason.length > 500) throw new HttpError(400, "Say why the run is voided (5 to 500 characters).");
    await inTransaction(async (client) => {
      const run = (await client.query(
        `select r.id, r.status, r.version, p.code from score_run r join period p on p.id = r.period_id where r.id = $1 and r.deleted_at is null for update of r`, [runId],
      )).rows[0];
      if (!run) throw new HttpError(404, "This run does not exist.");
      await client.query(
        "update score_run set deleted_at = now(), voided_by = $2, void_reason = $3, updated_by = $4 where id = $1",
        [runId, user.id, reason, user.email],
      );
      await writeAudit(client, user, {
        action: "run.void", entity: "score_run", entityId: runId, runId,
        before: { status: run.status, period: run.code, version: run.version }, after: { voided: true, reason },
      });
    });
    return json({ ok: true });
  } },

  /**
   * Submitted -> locked (SPEC 3.9). The Div. Head must have seen every exclusion: the screen sends
   * the number it showed, and a different number (something changed meanwhile) is refused.
   */
  approve: { permission: "runs.approve", async run(user, body) {
    const runId = toId(body.runId, "runId");
    await inTransaction(async (client) => {
      await lockRun(client, runId, ["submitted"]);
      const counts = await reviewCounts(runId, client);
      if (Number(body.exclusionsSeen) !== counts.exclusions) {
        throw new HttpError(409, `The run has ${counts.exclusions} exclusion${counts.exclusions === 1 ? "" : "s"}; open the approval again to see them all.`);
      }
      await client.query(
        "update score_run set status = 'locked', approved_by = $2, locked_at = now(), updated_by = $3 where id = $1", [runId, user.id, user.email],
      );
      await writeAudit(client, user, { action: "run.approve", entity: "score_run", entityId: runId, runId, before: { status: "submitted" }, after: { status: "locked", ...counts } });
    });
    return json({ ok: true });
  } },
};

/**
 * The largest-value item of each supplier in the period (SPEC 3.11, Q-40): highest IDR PO value on
 * its PO lines dated in the period (not cancelled), with its share of the supplier's PO value.
 */
async function topItems(runId: number, start: string | null, end: string | null) {
  const out = new Map<number, { itemCode: string; description: string; poValue: number; sharePct: number | null }>();
  if (!start || !end) return out;
  const r = await getPool().query(
    `with v as (
       select o.supplier_id, l.item_id, sum(l.line_total)::float8 as value
         from po_line l join purchase_order o on o.id = l.purchase_order_id
        where l.deleted_at is null and o.deleted_at is null and o.doc_status <> 'Cancelled' and o.currency = 'IDR'
          and o.po_date between $2 and $3
          and o.supplier_id in (select supplier_id from supplier_score where score_run_id = $1 and in_scope and deleted_at is null)
        group by o.supplier_id, l.item_id),
     ranked as (select v.*, sum(value) over (partition by supplier_id) as total,
                       row_number() over (partition by supplier_id order by value desc, item_id) as n from v)
     select r.supplier_id, i.item_code, i.description, r.value, r.total from ranked r join item i on i.id = r.item_id where r.n = 1`,
    [runId, start, end],
  );
  for (const x of r.rows) {
    out.set(Number(x.supplier_id), {
      itemCode: x.item_code, description: x.description, poValue: Number(x.value),
      sharePct: Number(x.total) > 0 ? Math.round((Number(x.value) / Number(x.total)) * 10000) / 100 : null,
    });
  }
  return out;
}

/**
 * The supplier's result in the period before (SPEC 3.11, Q-40): the latest locked version of that
 * period if there is one, else the latest run this role may see.
 */
async function previousResult(user: CurrentUser, period: string, supplierId: number) {
  const r = (await getPool().query(
    `select r.id, p.code as period, r.version, r.status, s.in_scope, s.delivery::float8 as delivery, s.quality::float8 as quality,
            s.responsiveness::float8 as responsiveness, s.price::float8 as price, s.total::float8 as total, s.grade, s.action
       from score_run r join period p on p.id = r.period_id
       join supplier_score s on s.score_run_id = r.id and s.supplier_id = $2 and s.deleted_at is null
      where r.deleted_at is null and r.job_status = 'done'
        -- The period before = the one with runs that starts latest before this one starts (periods have any dates, migration 0013).
        and p.id = (select p2.id from period p2 join score_run r2 on r2.period_id = p2.id and r2.deleted_at is null
                     where p2.deleted_at is null and p2.start_date < (select p3.start_date from period p3 where p3.code = $1 and p3.deleted_at is null)
                     order by p2.start_date desc, p2.id desc limit 1)
      order by (r.status = 'locked') desc, r.version desc`,
    [period, supplierId],
  )).rows.filter((x) => canSeeRun(user.role, x.status as RunStatus))[0];
  if (!r) return null;
  return {
    runId: Number(r.id), period: r.period, version: r.version, status: r.status, inScope: r.in_scope,
    delivery: r.delivery, quality: r.quality, responsiveness: r.responsiveness, price: r.price, total: r.total, grade: r.grade, action: r.action,
  };
}

/** Counts for the review step bar and the approval. */
async function reviewCounts(runId: number, db: pg.ClientBase | pg.Pool = getPool()) {
  const r = (await db.query(
    `select (select count(*) from line_exclusion e join line_result l on l.id = e.line_result_id where l.score_run_id = $1 and e.deleted_at is null)::int as exclusions,
            (select count(*) from flag where score_run_id = $1 and flag_type = 'rule' and status = 'open' and deleted_at is null)::int as open_flags,
            (select count(*) from flag where score_run_id = $1 and flag_type = 'rule' and holds and status = 'open' and deleted_at is null)::int as open_holds,
            (select count(*) from flag where score_run_id = $1 and flag_type = 'rule' and status = 'cleared' and deleted_at is null)::int as cleared_flags,
            (select count(*) from flag where score_run_id = $1 and flag_type = 'real_price_change' and deleted_at is null)::int as real_price_changes,
            (select count(*) from run_note where score_run_id = $1 and deleted_at is null)::int as notes`,
    [runId],
  )).rows[0];
  return {
    exclusions: r.exclusions, openFlags: r.open_flags, openHolds: r.open_holds, clearedFlags: r.cleared_flags,
    realPriceChanges: r.real_price_changes, notes: r.notes,
  };
}

/** Every exclusion, flag and note of a run (or of one supplier in it). */
async function reviewLists(runId: number, supplierId: number | null) {
  const db = getPool();
  const exclusions = (await db.query(
    `select l.id as line_id, l.metric, l.detail, x.id as supplier_id, x.vendor_code, x.name, e.reason, u.name as by, e.excluded_at
       from line_exclusion e join line_result l on l.id = e.line_result_id join supplier_score s on s.id = l.supplier_score_id
       join supplier x on x.id = s.supplier_id join app_user u on u.id = e.excluded_by
      where l.score_run_id = $1 and e.deleted_at is null and ($2::bigint is null or s.supplier_id = $2)
      order by x.vendor_code, l.metric, e.excluded_at`,
    [runId, supplierId],
  )).rows;
  const flags = (await db.query(
    `select f.id, f.flag_type, f.status, f.holds, f.note, f.detail, f.line_result_id, f.cleared_at, cu.name as cleared_by, f.created_by, f.created_at,
            l.metric, l.detail as line, x.id as supplier_id, x.vendor_code, x.name
       from flag f join supplier_score s on s.id = f.supplier_score_id join supplier x on x.id = s.supplier_id
       left join line_result l on l.id = f.line_result_id left join app_user cu on cu.id = f.cleared_by
      where f.score_run_id = $1 and f.deleted_at is null and ($2::bigint is null or s.supplier_id = $2)
      order by f.status desc, f.holds desc, x.vendor_code, f.id`,
    [runId, supplierId],
  )).rows;
  const notes = (await db.query(
    `select n.id, n.note, n.created_by, n.created_at, x.id as supplier_id, x.vendor_code, x.name
       from run_note n left join supplier x on x.id = n.supplier_id
      where n.score_run_id = $1 and n.deleted_at is null and ($2::bigint is null or n.supplier_id = $2 or n.supplier_id is null)
      order by n.created_at desc`,
    [runId, supplierId],
  )).rows;
  const sup = (r: { supplier_id: unknown; vendor_code: string; name: string }) =>
    ({ supplierId: r.supplier_id === null ? null : Number(r.supplier_id), vendorCode: r.vendor_code, name: r.name });
  return {
    exclusions: exclusions.map((e) => ({
      lineId: Number(e.line_id), metric: e.metric, poNo: e.detail.poNo, lineNo: e.detail.lineNo, itemCode: e.detail.itemCode,
      ...sup(e), reason: e.reason, by: e.by, at: e.excluded_at,
    })),
    flags: flags.map((f) => ({
      id: Number(f.id), type: f.flag_type, status: f.status, holds: f.holds, note: f.note,
      ruleName: f.detail?.ruleName ?? null, condition: f.detail?.condition ?? null,
      lineId: f.line_result_id === null ? null : Number(f.line_result_id), metric: f.metric,
      poNo: f.line?.poNo ?? null, lineNo: f.line?.lineNo ?? null, itemCode: f.line?.itemCode ?? null,
      ...sup(f), clearedBy: f.cleared_by, clearedAt: f.cleared_at, createdAt: f.created_at,
    })),
    notes: notes.map((n) => ({ id: Number(n.id), note: n.note, by: n.created_by, at: n.created_at, ...sup(n) })),
  };
}

/** Periods newest first: every period for those who run, else only those with a run the person may see. */
async function listPeriods(user: CurrentUser, withRuns: number[]) {
  const all = (await getPool().query(
    `select id, code, trial_round, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date
       from period where deleted_at is null order by start_date desc, code desc`)).rows
    .map((p) => ({ id: Number(p.id), code: p.code as string, trialRound: p.trial_round as boolean, startDate: p.start_date as string, endDate: p.end_date as string }));
  return can(user.role, "runs.create") ? all : all.filter((p) => withRuns.includes(p.id));
}

/** How many periods the Dashboard trend shows (slice 19, C5). */
const TREND_PERIODS = 6;

/**
 * The Dashboard (Home): one period's run, summed up (slice 13, C1, C2, C4). The period and run come
 * from the address; without them, the newest period with a run, and in a period its final run first,
 * else its newest draft. A period without a run answers run: null with the data loaded for it.
 */
async function dashboard(user: CurrentUser, params: URLSearchParams) {
  const db = getPool();
  const all = (await db.query(
    `select r.id, p.code as period, r.period_id, p.start_date::text as period_start, r.version, r.status, r.scope_rule, r.settings_snapshot, r.created_at, r.locked_at
       from score_run r join period p on p.id = r.period_id
      where r.deleted_at is null and r.job_status = 'done'
      order by p.start_date desc, p.code desc, r.version desc`,
  )).rows.filter((r) => canSeeRun(user.role, r.status));
  const periods = await listPeriods(user, all.map((r) => Number(r.period_id)));
  const runsOf = (periodId: number) => all.filter((r) => Number(r.period_id) === periodId);
  const periodList = periods.map((p) => ({ ...p, runs: runsOf(p.id).map((r) => ({ id: Number(r.id), version: r.version, status: r.status })) }));

  const askedRun = params.get("run") ? all.find((r) => String(r.id) === params.get("run")) : undefined;
  const askedPeriod = params.get("period");
  const period = askedRun ? periodList.find((p) => p.id === Number(askedRun.period_id))
    : askedPeriod ? periodList.find((p) => p.code === askedPeriod)
    : defaultPeriod(periodList, all.map((r) => ({ periodId: Number(r.period_id) })));
  if (askedPeriod && !period && !askedRun) throw new HttpError(404, `Period ${askedPeriod} does not exist, or has no run you may see.`);
  if (!period) return { run: null, period: null, periods: periodList };
  const latest = askedRun ?? pickRun(runsOf(period.id));
  if (!latest) {
    return { run: null, period, periods: periodList, coverage: can(user.role, "runs.create") ? await coverage(period.id) : null };
  }
  const runs = all;
  // Slice 19 (C6): filters by vendor group and Local / Import, kept in the address like the period.
  const groupFilter = (params.get("groups") ?? "").split(",").map((g) => g.trim()).filter(Boolean);
  const liParam = params.get("li");
  if (liParam && liParam !== "Local" && liParam !== "Import") throw new HttpError(400, "Local / Import must be Local or Import.");
  const keep = (x: { groupCode: string; localImport: string }) =>
    (groupFilter.length === 0 || groupFilter.includes(x.groupCode)) && (!liParam || x.localImport === liParam);
  // The vendor groups of the chosen run, for the filter (before the filter is applied).
  let groupOptions: { code: string; name: string; localImport: string; suppliers: number }[] = [];
  const live = await loadLiveSwitches(getPool());
  const summary = async (r: typeof latest, withOptions = false) => {
    const snap = r.settings_snapshot as Snapshot;
    const rows = await supplierRows(Number(r.id), { snapshot: snap, live });
    if (withOptions) {
      const m = new Map<string, { code: string; name: string; localImport: string; suppliers: number }>();
      for (const x of rows.filter((y) => y.groupShown && y.inScope)) {
        const g = m.get(x.groupCode) ?? { code: x.groupCode, name: x.groupName, localImport: x.localImport, suppliers: 0 };
        g.suppliers++; m.set(x.groupCode, g);
      }
      groupOptions = [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    const shown = rows.filter((x) => x.groupShown && keep(x));
    const inScope = shown.filter((x) => x.inScope);
    const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };
    const grades = { A: 0, B: 0, C: 0, D: 0, E: 0 } as Record<string, number>;
    for (const x of inScope) if (x.grade) grades[x.grade]++;
    const scoredPo = rows.filter((x) => x.groupScored).reduce((n, x) => n + x.poValue, 0);
    const coveredPo = inScope.reduce((n, x) => n + x.poValue, 0);
    const groups = new Map<string, { name: string; n: number; totals: number[] }>();
    for (const x of inScope) {
      const g = groups.get(x.groupCode) ?? { name: x.groupName, n: 0, totals: [] as number[] };
      g.n++; if (x.total !== null) g.totals.push(x.total);
      groups.set(x.groupCode, g);
    }
    return {
      run: { id: Number(r.id), period: r.period, version: r.version, status: r.status, scopeRule: r.scope_rule, createdAt: r.created_at, lockedAt: r.locked_at, gradeBands: snap.parameters.gradeBands },
      suppliers: shown.length, inScope: inScope.length, graded: inScope.filter((x) => x.grade).length,
      avgTotal: avg(inScope.map((x) => x.total)),
      metrics: { delivery: avg(inScope.map((x) => x.delivery)), quality: avg(inScope.map((x) => x.quality)), price: avg(inScope.map((x) => x.price)), responsiveness: avg(inScope.map((x) => x.responsiveness)) },
      grades, poCovered: coveredPo, poCoveredPct: scoredPo ? Math.round((coveredPo / scoredPo) * 1000) / 10 : null,
      openFlags: inScope.reduce((n, x) => n + x.openFlags, 0), exclusions: inScope.reduce((n, x) => n + x.exclusions, 0),
      byGroup: [...groups].map(([code, g]) => ({ code, name: g.name, suppliers: g.n, avgTotal: avg(g.totals) })).sort((a, b) => b.suppliers - a.suppliers),
      ranked: inScope.filter((x) => x.total !== null).sort((a, b) => (a.total! - b.total!))
        .map((x) => ({ supplierId: x.supplierId, vendorCode: x.vendorCode, name: x.name, groupName: x.groupName, poValue: x.poValue, total: x.total, grade: x.grade, action: x.action, delivery: x.delivery, price: x.price })),
    };
  };
  // The period to compare with (C5): the one asked for, else the period before (same rule: final
  // first, else newest draft), for the change in average total, grades and each score.
  const askedCompare = params.get("compare");
  const comparePeriod = askedCompare ? periodList.find((p) => p.code === askedCompare && p.runs.length > 0) : undefined;
  if (askedCompare && !comparePeriod) throw new HttpError(404, `Period ${askedCompare} has no run you may see to compare with.`);
  const prevPeriod = comparePeriod ? undefined : runs.find((r) => r.period_start < latest.period_start);
  const prevRun = comparePeriod ? pickRun(runsOf(comparePeriod.id)) : prevPeriod ? pickRun(runsOf(Number(prevPeriod.period_id))) : undefined;
  // Trend (C5): the run of each period up to the one shown, oldest first, at most TREND_PERIODS.
  const trendRuns = periodList.filter((p) => p.runs.length > 0 && p.startDate <= String(latest.period_start))
    .slice(0, TREND_PERIODS).reverse()
    .map((p) => (p.id === Number(latest.period_id) ? latest : pickRun(runsOf(p.id))))
    .filter((r): r is typeof latest => !!r);
  // In parallel: the run shown, the one compared, the trend, and the review counts for the step bar
  // (so the Dashboard needs one request, not a second one for the whole run).
  const [now, prev, trend, review] = await Promise.all([
    summary(latest, true),
    prevRun ? summary(prevRun) : Promise.resolve(null),
    Promise.all(trendRuns.map(async (r) => (r === latest ? null : summary(r)))),
    can(user.role, "runs.read_all") ? reviewCounts(Number(latest.id)) : Promise.resolve(null),
  ]);
  return {
    ...now,
    review,
    worst: now.ranked.slice(0, 8),
    best: now.ranked.slice(-8).reverse(),
    ranked: undefined,
    previous: prev ? { run: prev.run, avgTotal: prev.avgTotal, grades: prev.grades, inScope: prev.inScope, metrics: prev.metrics, chosen: !!comparePeriod } : null,
    trend: trendRuns.map((r, i) => {
      const t = trend[i] ?? now;
      return { period: r.period, version: r.version, status: r.status, runId: Number(r.id), avgTotal: t.avgTotal, metrics: t.metrics, inScope: t.inScope, grades: t.grades };
    }),
    filters: { groups: groupFilter, localImport: liParam ?? null, groupOptions },
    runsAvailable: runs.length,
    period,
    periods: periodList,
  };
}

/**
 * What data is loaded for a period (user request 16 Dec 2026: "why is it not showing anything"):
 * POs and receipts dated inside its dates, and the newest dates loaded at all, so the screen can say
 * "no PO dated in this period is loaded yet" before anyone runs or finalises it.
 */
async function coverage(periodId: number) {
  const r = (await getPool().query(
    `with p as (select start_date, end_date from period where id = $1 and deleted_at is null)
     select (select count(*) from purchase_order o, p where o.deleted_at is null and o.doc_status <> 'Cancelled' and o.po_date between p.start_date and p.end_date)::int as pos,
            (select count(*) from grpo g, p where g.deleted_at is null and g.grpo_date between p.start_date and p.end_date)::int as receipts,
            (select count(*) from mrreg_line m, p where m.deleted_at is null and m.mrreg_date between p.start_date and p.end_date)::int as arrivals,
            (select count(*) from ncf n, p where n.deleted_at is null and n.sent_at::date between p.start_date and p.end_date)::int as ncfs,
            (select max(po_date)::text from purchase_order where deleted_at is null) as latest_po,
            (select max(grpo_date)::text from grpo where deleted_at is null) as latest_receipt,
            exists (select 1 from p) as found`,
    [periodId],
  )).rows[0];
  if (!r.found) throw new HttpError(404, "This period does not exist.");
  return { pos: r.pos, receipts: r.receipts, arrivals: r.arrivals, ncfs: r.ncfs, latestPo: r.latest_po, latestReceipt: r.latest_receipt };
}
