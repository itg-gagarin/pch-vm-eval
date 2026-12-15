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
//
// Slice 4: scope. Slice 5: Delivery. Slice 6: Quality, Responsiveness. Price (slice 7), grades and
// submit / approve / lock (slice 8) are added to the same run later.
import { requirePermission, requireUser } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { can, canSeeRun, type RunStatus } from "./_lib/permissions.js";
import { computeDelivery } from "./_lib/runs/delivery.js";
import { computeNcfScores } from "./_lib/runs/ncf-scores.js";
import { computePrice, type PriceVariant } from "./_lib/runs/price.js";
import { compare, decideScope, loadActivity, loadNonIdrPos, type ScopeRule } from "./_lib/runs/scope.js";
import { buildSnapshot } from "./_lib/settings/store.js";

type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;

export const GET = handle(async (request) => {
  const user = await requireUser(request);
  if (!can(user.role, "runs.read_all") && !can(user.role, "runs.read_locked")) {
    throw new HttpError(403, "Your role does not allow this. Ask the Admin (PMO) if you need access.");
  }
  const db = getPool();
  const runParam = new URL(request.url).searchParams.get("run");

  if (runParam === null) {
    const runs = (await db.query(
      `select r.id, p.code as period, r.period_id, r.version, r.status, r.scope_rule, r.setting_set_id, r.created_at, r.created_by,
              (select count(*) from supplier_score s where s.score_run_id = r.id and s.deleted_at is null)::int as suppliers
         from score_run r join period p on p.id = r.period_id
        where r.deleted_at is null
        order by p.code desc, r.version desc`,
    )).rows.filter((r) => canSeeRun(user.role, r.status as RunStatus));
    // Periods with approved settings: where the evaluator can start a run.
    const periods = can(user.role, "runs.create")
      ? (await db.query(
          `select p.id, p.code, exists (select 1 from setting_set s where s.period_id = p.id and s.status = 'approved' and s.deleted_at is null) as has_approved
             from period p where p.deleted_at is null order by p.code desc`,
        )).rows.map((p) => ({ id: Number(p.id), code: p.code, hasApprovedSettings: p.has_approved }))
      : [];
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
            r.data_cutoff, r.created_at, r.created_by
       from score_run r join period p on p.id = r.period_id
      where r.id = $1 and r.deleted_at is null`,
    [runId],
  )).rows[0];
  // A run a role may not see answers like a run that does not exist.
  if (!run || !canSeeRun(user.role, run.status)) throw new HttpError(404, "This run does not exist.");
  const snapshot = run.settings_snapshot as Snapshot;
  const groups = new Map(snapshot.vendorGroups.map((g) => [g.code, g]));

  // Drill-down: one supplier's lines.
  if (params.get("supplier") !== null) {
    const supplierId = toId(params.get("supplier"), "supplier");
    const lines = (await db.query(
      `select l.metric, l.status, l.points::float8 as points, l.detail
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
    return json({
      run: { id: Number(run.id), period: run.period, version: run.version, status: run.status, scopeRule: run.scope_rule, settings: runSettings(snapshot) },
      supplier,
      lines: lines.map((l) => ({ metric: l.metric, status: l.status, points: l.points, ...l.detail })),
      estimates: estimates.map((e) => ({ itemCode: e.item_code, poCount: e.po_count, medianDays: e.median_days, roundedDays: e.rounded_days })),
    });
  }

  // Every line that is not counted yet (SPEC 4: out-of-scope and data issues), at most 2,000.
  if (params.get("lines") === "not_counted_yet") {
    const lines = (await db.query(
      `select x.id as supplier_id, x.vendor_code, x.name, l.metric, l.detail
         from line_result l join supplier_score s on s.id = l.supplier_score_id join supplier x on x.id = s.supplier_id
        where l.score_run_id = $1 and l.metric = 'delivery' and l.status = 'not_counted_yet' and l.deleted_at is null
        order by x.vendor_code, l.detail->>'poNo', (l.detail->>'lineNo')::int limit 2000`,
      [runId],
    )).rows;
    return json({ lines: lines.map((l) => ({ supplierId: Number(l.supplier_id), vendorCode: l.vendor_code, name: l.name, metric: l.metric, status: "not_counted_yet", points: null, ...l.detail })) });
  }

  // The non-standard price review list (SPEC 3.7, REQ-014), at most 5,000 lines.
  if (params.get("lines") === "non_standard") {
    const lines = (await db.query(
      `select x.id as supplier_id, x.vendor_code, x.name, vg.code as group_code, l.detail
         from line_result l join supplier_score s on s.id = l.supplier_score_id join supplier x on x.id = s.supplier_id
         join vendor_group vg on vg.id = x.vendor_group_id
        where l.score_run_id = $1 and l.metric = 'price' and l.status = 'non_standard' and l.deleted_at is null
        order by l.detail->>'itemCode', l.detail->>'uom', l.detail->>'poDate', l.detail->>'poNo' limit 5000`,
      [runId],
    )).rows.filter((l) => groups.get(l.group_code)?.show ?? true);
    return json({ lines: lines.map((l) => ({ supplierId: Number(l.supplier_id), vendorCode: l.vendor_code, name: l.name, metric: "price", status: "non_standard", points: null, ...l.detail })) });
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
      settings: runSettings(snapshot),
    },
    comparison: compare(rows),
    // Show off: the group's suppliers stay in the counts but are left out of the lists (SPEC 3.3).
    suppliers: rows.filter((r) => r.groupShown),
    hiddenSuppliers: rows.filter((r) => !r.groupShown).length,
    issues: issues.map((i) => ({ type: i.issue_type, table: i.entity_table, entityId: i.entity_id === null ? null : Number(i.entity_id), message: i.message })),
  });
});

export const POST = handle(async (request) => {
  const user = await requirePermission(request, "runs.create");
  const body = await readJson(request);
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
      const set = (await client.query(
        `select id from setting_set where period_id = $1 and status = 'approved' and deleted_at is null order by approved_at desc, id desc limit 1`,
        [periodId],
      )).rows[0];
      if (!set) throw new HttpError(409, `The settings for ${period.code} are not approved yet. Ask the Div. Head to approve them in Settings first.`);
      const snapshot = await buildSnapshot(client, Number(set.id));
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
      const delivery = await computeDelivery(client, {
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
      await client.query("update score_run set job_status = 'done', updated_by = $2 where id = $1", [id, user.email]);
      await writeAudit(client, user, {
        action: "run.create", entity: "score_run", entityId: id, runId: id,
        after: { period: period.code, version, settingSetId: Number(set.id), scopeRule: rule, ...counts, delivery, ncf, price },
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

  throw new HttpError(400, "Unknown action. Use create or setScopeRule.");
});

/** Writes one supplier_score row per active supplier, and the run's data issues. */
async function computeScope(
  client: import("pg").PoolClient, runId: number, snapshot: Snapshot, rule: ScopeRule, start: string, end: string, by: string,
) {
  const scored = new Map(snapshot.vendorGroups.map((g) => [g.code, g.score]));
  const activity = await loadActivity(client, start, end);
  const decided = activity.map((a) => ({ a, d: decideScope(a, snapshot.parameters.scope, scored.get(a.groupCode) ?? true) }));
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
  const nonIdr = await loadNonIdrPos(client, start, end);
  for (const po of nonIdr) {
    await client.query(
      `insert into data_issue (score_run_id, issue_type, entity_table, entity_id, message, created_by, updated_by)
       values ($1, 'currency_not_converted', 'purchase_order', $2, $3, $4, $4)`,
      [runId, po.id, `PO ${po.poNo} (${po.vendorCode}) is in ${po.currency}: left out of the PO value until the conversion rule is agreed (SPEC Q-05).`, by],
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

type GroupSwitch = { code: string; name: string; show: boolean; score: boolean };
/** One row per supplier of a run (or just one supplier), with its scope and scores. */
async function supplierRows(runId: number, groups: Map<string, GroupSwitch>, supplierId: number | null = null) {
  return (await getPool().query(
    `select s.supplier_id, x.vendor_code, x.name, vg.code as group_code, vg.name as group_name,
            s.po_value::float8 as po_value, s.grpo_line_count, s.in_scope_and, s.in_scope_or, s.in_scope, s.scope_reason,
            s.delivery::float8 as delivery, s.quality::float8 as quality, s.responsiveness::float8 as responsiveness, s.price::float8 as price, s.na_reasons,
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
    const g = groups.get(r.group_code);
    return {
      supplierId: Number(r.supplier_id), vendorCode: r.vendor_code, name: r.name, groupCode: r.group_code, groupName: r.group_name,
      poValue: Number(r.po_value), grpoLines: r.grpo_line_count, inAnd: r.in_scope_and, inOr: r.in_scope_or, inScope: r.in_scope,
      reason: r.scope_reason, groupShown: g?.show ?? true, groupScored: g?.score ?? true,
      delivery: r.delivery, quality: r.quality, responsiveness: r.responsiveness, price: r.price, priceNonStandard: r.price_non_standard, deliveryCounted: r.delivery_counted, deliveryWaiting: r.delivery_waiting, naReasons: r.na_reasons,
    };
  });
}

/** The parts of a run's approved settings the screens show: scope tests, rules, grade bands for colouring. */
function runSettings(snapshot: Snapshot) {
  return {
    approvedBy: snapshot.approvedBy, approvedAt: snapshot.approvedAt, scope: snapshot.parameters.scope,
    delivery: snapshot.parameters.delivery, price: snapshot.parameters.price, quality: snapshot.parameters.quality,
    responsiveness: snapshot.parameters.responsiveness, gradeBands: snapshot.parameters.gradeBands,
    priceFormula: snapshot.variants.price ?? null,
  };
}
