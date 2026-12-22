// Quality (F-05; REQ-011, SPEC 3.5) and Responsiveness (F-06; REQ-012, SPEC 3.6), both from NCFs.
//
// Quality, per supplier:
//   per item: reject % = rejected ÷ received; rejected = NCF returned qty; received = GRPO qty + NCF
//   returned qty. Supplier rate = Σ(item reject % × POs of the item) ÷ Σ POs; the quality table turns
//   the rate into a score. Goods on GRPO and no NCF → 100. No GRPO in the period → n/a.
// Responsiveness, per supplier:
//   per NCF sent in the period: working days from sent date to the reply → points (3 / 2 / 1 / 0).
//   No reply at period end: 0 once more than 7 working days have passed, otherwise not scored yet.
//   Score = points ÷ (top points × NCFs scored) × 100. GRPO and no NCF → 100. No GRPO → n/a.
// VOID NCFs are ignored by both.
//
// Interim choices (docs/DECISIONS.md, 15 Dec 2026; Q-08, Q-10, Q-19, Q-35):
//   * an NCF is in the period by its sent date (Jakarta time);
//   * "POs of the item" = distinct POs behind the item's GRPO lines dated in the period (at least 1);
//   * GRPO qty = gross received qty of GRPO lines dated in the period;
//   * a reply counts as complete unless the NCF platform says it is not (reply_complete = false);
//     a reply marked not complete scores 0 at once, like the Excel prototype;
//   * NCF records arrive only from the NCF platform API (no upload). While no NCF has ever been
//     loaded, both scores are n/a "NCF data not loaded yet", never a silent 100.
import type pg from "pg";
import type { Parameters } from "../settings/parameters.js";

// ---------- pure helpers ----------

/** Score from the quality table: the first row whose limit the rate does not exceed. */
export function qualityScore(ratePct: number, q: Parameters["quality"]): number {
  const row = q.table.find((r) => ratePct <= r.upToPct + 1e-9);
  return row ? row.score : q.aboveScore;
}

export interface ItemQuality { itemId: number; itemCode: string; grpoQty: number; returnQty: number; pos: number; ncfNos: string[] }

/** Item reject % and the supplier's weighted rate (in %). */
export function qualityRate(items: ItemQuality[]): { items: (ItemQuality & { receivedQty: number; rejectPct: number })[]; ratePct: number } {
  const withPct = items.map((i) => {
    const receivedQty = i.grpoQty + i.returnQty;
    return { ...i, receivedQty, rejectPct: receivedQty > 0 ? (i.returnQty / receivedQty) * 100 : 0 };
  });
  const pos = withPct.reduce((s, i) => s + i.pos, 0);
  const ratePct = pos > 0 ? withPct.reduce((s, i) => s + i.rejectPct * i.pos, 0) / pos : 0;
  return { items: withPct, ratePct };
}

export type WorkingWeek = "mon-fri" | "mon-sat";

/** Working days after `from` up to and including `to` (same day = 0). Dates are yyyy-mm-dd. */
export function workingDays(from: string, to: string, week: WorkingWeek, holidays: Set<string>): number {
  if (to <= from) return 0;
  const lastDay = week === "mon-sat" ? 6 : 5;
  let n = 0;
  const d = new Date(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  for (d.setUTCDate(d.getUTCDate() + 1); d.getTime() <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay(); // 0 = Sunday
    if (wd >= 1 && wd <= lastDay && !holidays.has(d.toISOString().slice(0, 10))) n++;
  }
  return n;
}

export interface NcfReply { ncfNo: string; sentDate: string; replyDate: string | null; replyComplete: boolean | null }
export interface ReplyResult {
  status: "counted" | "not_counted_yet";
  points: number | null;
  detail: { ncfNo: string; sentDate: string; replyDate: string | null; workingDays: number | null; reason?: string };
}

/** One NCF's Responsiveness points. `periodEnd` decides whether an open NCF scores 0 yet. */
export function replyPoints(n: NcfReply, periodEnd: string, r: Parameters["responsiveness"], week: WorkingWeek, holidays: Set<string>): ReplyResult {
  const base = { ncfNo: n.ncfNo, sentDate: n.sentDate, replyDate: n.replyDate };
  const replied = n.replyDate !== null && n.replyComplete !== false;
  if (replied) {
    const days = workingDays(n.sentDate, n.replyDate!, week, holidays);
    const row = r.points.find((p) => days <= p.upToDays);
    return { status: "counted", points: row ? row.points : r.slowOrNoReplyPoints, detail: { ...base, workingDays: days } };
  }
  // A reply the NCF platform marks as not complete scores 0 at once, as the Excel prototype does
  // (test oracle, docs/DECISIONS.md 15 Dec 2026): the supplier has answered, and the answer falls short.
  if (n.replyDate !== null) {
    const days = workingDays(n.sentDate, n.replyDate, week, holidays);
    return { status: "counted", points: 0, detail: { ...base, workingDays: days, reason: "Reply not complete (cause, fix or prevention missing)" } };
  }
  const elapsed = workingDays(n.sentDate, periodEnd, week, holidays);
  if (elapsed > r.noReplyZeroAfterDays) {
    return { status: "counted", points: 0, detail: { ...base, workingDays: elapsed, reason: `No reply after ${elapsed} working days` } };
  }
  return { status: "not_counted_yet", points: null, detail: { ...base, workingDays: elapsed, reason: `No reply yet; only ${elapsed} working days by period end` } };
}

// ---------- database ----------

export interface NcfContext {
  runId: number;
  start: string;
  end: string;
  scored: Map<number, number>; // supplier id → supplier_score id
  params: Parameters;
  by: string;
}

export async function computeNcfScores(client: pg.ClientBase, ctx: NcfContext) {
  const supplierIds = [...ctx.scored.keys()];
  const counts = { qualityItems: 0, ncfs: 0, ncfDataLoaded: true };
  if (supplierIds.length === 0) return counts;

  // Has the NCF platform ever delivered anything? If not, both scores are n/a.
  const anyNcf = (await client.query("select exists (select 1 from ncf where deleted_at is null) as any")).rows[0].any as boolean;
  // Suppliers with goods on GRPO in the period.
  const withGrpo = new Set((await client.query(
    `select distinct g.supplier_id from grpo g join grpo_line gl on gl.grpo_id = g.id and gl.deleted_at is null
      where g.deleted_at is null and not is_cancelled(g.status) and g.grpo_date between $2 and $3 and g.supplier_id = any($1)`,
    [supplierIds, ctx.start, ctx.end],
  )).rows.map((r) => Number(r.supplier_id)));

  const setNa = async (metric: "quality" | "responsiveness", ids: number[], scores: (number | null)[], reasons: (string | null)[]) => {
    await client.query(
      `update supplier_score s set ${metric} = x.score,
              na_reasons = case when x.reason is null then s.na_reasons - '${metric}' else s.na_reasons || jsonb_build_object('${metric}', x.reason) end,
              updated_by = $1
         from unnest($2::bigint[], $3::numeric[], $4::text[]) as x(id, score, reason)
        where s.id = x.id`,
      [ctx.by, ids, scores, reasons],
    );
  };

  if (!anyNcf) {
    counts.ncfDataLoaded = false;
    const ids = [...ctx.scored.values()];
    const reasons = [...ctx.scored.keys()].map((s) => (withGrpo.has(s) ? "NCF data not loaded yet (NCF platform sync not running)" : "No GRPO in the period"));
    await setNa("quality", ids, ids.map(() => null), reasons);
    await setNa("responsiveness", ids, ids.map(() => null), reasons);
    await client.query(
      `insert into data_issue (score_run_id, issue_type, entity_table, message, created_by, updated_by)
       values ($1, 'ncf_not_loaded', 'ncf', 'No NCF records are loaded yet, so Quality and Responsiveness are n/a. NCF data comes only from the NCF platform API (SPEC Q-34).', $2, $2)`,
      [ctx.runId, ctx.by],
    );
    return counts;
  }

  // ----- Quality -----
  const grpoItems = (await client.query(
    `select g.supplier_id, l.item_id, i.item_code, sum(gl.qty)::float8 as qty, count(distinct l.purchase_order_id)::int as pos
       from grpo g
       join grpo_line gl on gl.grpo_id = g.id and gl.deleted_at is null
       join po_line l on l.id = gl.po_line_id
       join item i on i.id = l.item_id
      where g.deleted_at is null and not is_cancelled(g.status) and g.grpo_date between $2 and $3 and g.supplier_id = any($1)
      group by g.supplier_id, l.item_id, i.item_code`,
    [supplierIds, ctx.start, ctx.end],
  )).rows;
  const ncfItems = (await client.query(
    `select n.supplier_id, ni.item_id, i.item_code, sum(ni.qty_return)::float8 as ret, array_agg(distinct n.ncf_no order by n.ncf_no) as ncfs
       from ncf n
       join ncf_item ni on ni.ncf_id = n.id and ni.deleted_at is null
       join item i on i.id = ni.item_id
      where n.deleted_at is null and upper(n.status) <> 'VOID' and n.supplier_id = any($1)
        and (n.sent_at at time zone 'Asia/Jakarta')::date between $2 and $3
      group by n.supplier_id, ni.item_id, i.item_code`,
    [supplierIds, ctx.start, ctx.end],
  )).rows;
  const items = new Map<number, Map<number, ItemQuality>>();
  const get = (s: number, itemId: number, code: string) => {
    if (!items.has(s)) items.set(s, new Map());
    const m = items.get(s)!;
    if (!m.has(itemId)) m.set(itemId, { itemId, itemCode: code, grpoQty: 0, returnQty: 0, pos: 0, ncfNos: [] });
    return m.get(itemId)!;
  };
  for (const g of grpoItems) Object.assign(get(Number(g.supplier_id), Number(g.item_id), g.item_code), { grpoQty: Number(g.qty), pos: g.pos });
  for (const n of ncfItems) Object.assign(get(Number(n.supplier_id), Number(n.item_id), n.item_code), { returnQty: Number(n.ret), ncfNos: n.ncfs });

  const qIds: number[] = [], qScores: (number | null)[] = [], qReasons: (string | null)[] = [];
  const qLines: { ss: number; itemId: number; detail: object; points: number }[] = [];
  for (const [supplierId, ssId] of ctx.scored) {
    qIds.push(ssId);
    if (!withGrpo.has(supplierId)) { qScores.push(null); qReasons.push("No GRPO in the period"); continue; }
    const list = [...(items.get(supplierId)?.values() ?? [])].map((i) => ({ ...i, pos: Math.max(1, i.pos) }));
    const { items: rated, ratePct } = qualityRate(list);
    qScores.push(qualityScore(ratePct, ctx.params.quality));
    qReasons.push(null);
    // Line results: only items with an NCF (the others are 0% and would only fill the table).
    for (const i of rated.filter((x) => x.returnQty > 0)) {
      qLines.push({
        ss: ssId, itemId: i.itemId, points: Math.round(i.rejectPct * 10000) / 10000,
        detail: { itemCode: i.itemCode, grpoQty: i.grpoQty, returnQty: i.returnQty, receivedQty: i.receivedQty, rejectPct: Math.round(i.rejectPct * 100) / 100, pos: i.pos, ncfNos: i.ncfNos, supplierRatePct: Math.round(ratePct * 100) / 100 },
      });
    }
  }
  await setNa("quality", qIds, qScores, qReasons);
  if (qLines.length) {
    await client.query(
      `insert into line_result (score_run_id, supplier_score_id, metric, item_id, status, points, detail, created_by, updated_by)
       select $1, x.ss, 'quality', x.it, 'counted', x.pt, x.dt, $2, $2
         from unnest($3::bigint[], $4::bigint[], $5::numeric[], $6::jsonb[]) as x(ss, it, pt, dt)`,
      [ctx.runId, ctx.by, qLines.map((x) => x.ss), qLines.map((x) => x.itemId), qLines.map((x) => x.points), qLines.map((x) => JSON.stringify(x.detail))],
    );
  }
  counts.qualityItems = qLines.length;

  // ----- Responsiveness -----
  const week = ctx.params.calendar.workingWeek ?? "mon-fri"; // approval requires it; fallback only for safety
  const holidays = new Set((await client.query(
    "select to_char(day, 'YYYY-MM-DD') as d from holiday where deleted_at is null",
  )).rows.map((r) => r.d as string));
  const ncfs = (await client.query(
    `select n.id, n.supplier_id, n.ncf_no, to_char(n.sent_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as sent,
            to_char(n.responded_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as replied, n.reply_complete
       from ncf n
      where n.deleted_at is null and upper(n.status) <> 'VOID' and n.supplier_id = any($1)
        and (n.sent_at at time zone 'Asia/Jakarta')::date between $2 and $3
      order by n.sent_at`,
    [supplierIds, ctx.start, ctx.end],
  )).rows;
  const top = Math.max(...ctx.params.responsiveness.points.map((p) => p.points), 1);
  const per = new Map<number, { points: number; scored: number; open: number }>();
  const rLines: { ss: number; ncfId: number; r: ReplyResult }[] = [];
  for (const n of ncfs) {
    const s = Number(n.supplier_id);
    const r = replyPoints({ ncfNo: n.ncf_no, sentDate: n.sent, replyDate: n.replied, replyComplete: n.reply_complete }, ctx.end, ctx.params.responsiveness, week, holidays);
    const p = per.get(s) ?? { points: 0, scored: 0, open: 0 };
    if (r.status === "counted") { p.points += r.points ?? 0; p.scored++; } else p.open++;
    per.set(s, p);
    rLines.push({ ss: ctx.scored.get(s)!, ncfId: Number(n.id), r });
  }
  const rIds: number[] = [], rScores: (number | null)[] = [], rReasons: (string | null)[] = [];
  for (const [supplierId, ssId] of ctx.scored) {
    rIds.push(ssId);
    const p = per.get(supplierId);
    if (!withGrpo.has(supplierId)) { rScores.push(null); rReasons.push("No GRPO in the period"); }
    else if (!p) { rScores.push(100); rReasons.push(null); }
    else if (p.scored === 0) { rScores.push(null); rReasons.push(`${p.open} NCF(s) still open, not scored yet`); }
    else { rScores.push(Math.round((p.points / (top * p.scored)) * 100 * 10000) / 10000); rReasons.push(null); }
  }
  await setNa("responsiveness", rIds, rScores, rReasons);
  if (rLines.length) {
    await client.query(
      `insert into line_result (score_run_id, supplier_score_id, metric, ncf_id, status, points, detail, created_by, updated_by)
       select $1, x.ss, 'responsiveness', x.nc, x.st, x.pt, x.dt, $2, $2
         from unnest($3::bigint[], $4::bigint[], $5::text[], $6::numeric[], $7::jsonb[]) as x(ss, nc, st, pt, dt)`,
      [ctx.runId, ctx.by, rLines.map((x) => x.ss), rLines.map((x) => x.ncfId), rLines.map((x) => x.r.status), rLines.map((x) => x.r.points), rLines.map((x) => JSON.stringify(x.r.detail))],
    );
  }
  counts.ncfs = rLines.length;
  return counts;
}
