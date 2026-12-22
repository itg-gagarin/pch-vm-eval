// Delivery score (F-04; REQ-010, SPEC 3.4).
//
//   Score = PO lines on time and complete ÷ PO lines counted × 100.
//   A line counts when it has at least one GRPO and its PO is Closed; other lines are "not counted yet".
//   Due date = the later of the PO line's required date and PO date + lead time.
//   Lead time: the agreed one (lead-time upload / Delivery sheet); if none, an estimate from past
//   receipts (median per supplier + item with 3 or more POs, else per supplier), rounded UP to a step.
//   On time and complete = good qty received by the due date (+ tolerance) ≥ 95% of the qty ordered.
//
// Interim choices (docs/DECISIONS.md, 15 Dec 2026; questions Q-06, Q-07, Q-15, Q-33, OPEN-4):
//   * a line belongs to the period by its due date; "Closed" is the PO header status;
//   * good qty = received qty minus returned qty, on receipts dated on or before due date + tolerance;
//   * lead times are calendar days; the agreed row valid on the PO date applies, item before supplier;
//   * estimate = days from PO date to the line's first receipt, over PO lines received BEFORE the
//     period starts ("past receipts"; the PRD loads 6 months of history for this). Using the period's
//     own receipts would let a slow supplier lengthen its own lead time and look on time;
//   * a median above the last step keeps its own value, rounded up to whole days;
//   * a line with neither a lead time nor a required date has no due date: not counted, data issue.
import type pg from "pg";
import type { Parameters } from "../settings/parameters.js";

// ---------- pure helpers ----------

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Rounds a median UP to the next step (7, 14, 21, 30 …); above the last step: whole days up (Q-07). */
export function roundUpLeadTime(days: number, steps: number[]): number {
  const step = steps.find((s) => s >= days);
  return step ?? Math.ceil(days);
}

/** Adds calendar days to a yyyy-mm-dd date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export interface AgreedLeadTime { itemId: number | null; days: number; validFrom: string }

/** The agreed lead time for a line: valid on the PO date, item-specific before supplier-wide. */
export function pickAgreed(rows: AgreedLeadTime[], itemId: number, poDate: string): AgreedLeadTime | null {
  const valid = rows.filter((r) => r.validFrom <= poDate).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1));
  return valid.find((r) => r.itemId === itemId) ?? valid.find((r) => r.itemId === null) ?? null;
}

export type LeadTimeSource = "agreed_item" | "agreed_supplier" | "estimate_item" | "estimate_supplier" | "none";

export interface LineInput {
  poLineId: number;
  poNo: string;
  lineNo: number;
  itemId: number;
  itemCode: string;
  poDate: string;
  requiredDate: string | null;
  docStatus: string;
  qty: number;
  receipts: Receipt[];
}

/** One GRPO line behind a PO line; stored with the result so a locked scorecard shows what was scored (slice 9). */
export interface Receipt { grpoNo?: string; date: string; qty?: number; returnedQty?: number; goodQty: number }

export interface LineResult {
  status: "counted" | "not_counted_yet";
  points: number | null; // 1 = on time and complete, 0 = not; null when not counted
  detail: {
    poNo: string; lineNo: number; itemCode: string; poDate: string; requiredDate: string | null;
    leadTimeDays: number | null; leadTimeSource: LeadTimeSource; dueDate: string | null;
    qtyOrdered: number; qtyByDue: number | null; pctByDue: number | null; reason?: string;
    receipts?: Receipt[];
  };
}

/** Due date from the required date and PO date + lead time; null when neither is known. */
export function dueDate(poDate: string, requiredDate: string | null, leadTimeDays: number | null): string | null {
  const byLead = leadTimeDays === null ? null : addDays(poDate, leadTimeDays);
  if (byLead && requiredDate) return byLead > requiredDate ? byLead : requiredDate;
  return byLead ?? requiredDate;
}

/** One PO line's Delivery result. `due` must already be known (the caller decides the period). */
export function evaluateLine(line: LineInput, due: string | null, lead: { days: number | null; source: LeadTimeSource }, d: Parameters["delivery"]): LineResult {
  const base = {
    poNo: line.poNo, lineNo: line.lineNo, itemCode: line.itemCode, poDate: line.poDate, requiredDate: line.requiredDate,
    leadTimeDays: lead.days, leadTimeSource: lead.source, dueDate: due, qtyOrdered: line.qty,
    ...(line.receipts.length ? { receipts: line.receipts } : {}),
  };
  const notCounted = (reason: string): LineResult => ({ status: "not_counted_yet", points: null, detail: { ...base, qtyByDue: null, pctByDue: null, reason } });
  if (due === null) return notCounted("No due date: no lead time and no required date");
  if (line.receipts.length === 0) return notCounted("No GRPO yet");
  if (line.docStatus !== "Closed") return notCounted(`PO is ${line.docStatus}, not Closed`);
  if (!(line.qty > 0)) return notCounted("Ordered quantity is 0");
  const cutoff = addDays(due, d.toleranceDays);
  const byDue = line.receipts.filter((r) => r.date <= cutoff).reduce((s, r) => s + r.goodQty, 0);
  // Compare without dividing, so 95.0% is exactly 95.
  const onTime = byDue * 100 >= d.onTimeQtyPct * line.qty;
  return {
    status: "counted",
    points: onTime ? 1 : 0,
    detail: { ...base, qtyByDue: byDue, pctByDue: Math.round((byDue / line.qty) * 10000) / 100 },
  };
}

// ---------- database ----------

export interface DeliveryContext {
  runId: number;
  start: string;
  end: string;
  /** Suppliers that get a Delivery score (in scope under OR), with their supplier_score id. */
  scored: Map<number, number>;
  params: Parameters["delivery"];
  by: string;
}

/**
 * Computes Delivery for every scored supplier: writes line results, lead-time estimates, the score
 * and the n/a reason, and data issues for lines without a due date. Returns counts for the audit.
 */
export async function computeDelivery(client: pg.ClientBase, ctx: DeliveryContext) {
  const supplierIds = [...ctx.scored.keys()];
  if (supplierIds.length === 0) return { lines: 0, counted: 0, estimates: 0, noDueDate: 0 };

  // Candidate lines: PO lines of scored suppliers that can fall due in the period. A due date is
  // never before the PO date, so POs after the period end cannot; POs more than a year before the
  // period are taken only when their required date is in the period.
  const lines = (await client.query(
    `select l.id, o.supplier_id, o.po_no, l.line_no, l.item_id, i.item_code, to_char(o.po_date, 'YYYY-MM-DD') as po_date,
            to_char(l.required_date, 'YYYY-MM-DD') as required_date, o.doc_status, l.qty::float8 as qty
       from po_line l
       join purchase_order o on o.id = l.purchase_order_id and o.deleted_at is null
       join item i on i.id = l.item_id
      where l.deleted_at is null and o.doc_status <> 'Cancelled' and o.supplier_id = any($1)
        and o.po_date <= $3 and (o.po_date >= $2::date - 366 or l.required_date between $2 and $3)`,
    [supplierIds, ctx.start, ctx.end],
  )).rows;
  const lineIds = lines.map((l) => Number(l.id));
  const receipts = new Map<number, Receipt[]>();
  if (lineIds.length) {
    const r = await client.query(
      `select gl.po_line_id, g.grpo_no || '/' || gl.line_no as grpo_no, to_char(g.grpo_date, 'YYYY-MM-DD') as d,
              gl.qty::float8 as qty, gl.returned_qty::float8 as ret, (gl.qty - gl.returned_qty)::float8 as good
         from grpo_line gl join grpo g on g.id = gl.grpo_id and g.deleted_at is null and not is_cancelled(g.status)
        where gl.deleted_at is null and gl.po_line_id = any($1)
        order by g.grpo_date, g.grpo_no, gl.line_no`,
      [lineIds],
    );
    for (const x of r.rows) {
      const k = Number(x.po_line_id);
      if (!receipts.has(k)) receipts.set(k, []);
      receipts.get(k)!.push({ grpoNo: x.grpo_no, date: x.d, qty: Number(x.qty), returnedQty: Number(x.ret), goodQty: Number(x.good) });
    }
  }

  // Agreed lead times of these suppliers.
  const agreed = new Map<number, AgreedLeadTime[]>();
  for (const x of (await client.query(
    `select supplier_id, item_id, lead_time_days, to_char(valid_from, 'YYYY-MM-DD') as valid_from
       from lead_time where deleted_at is null and supplier_id = any($1)`,
    [supplierIds],
  )).rows) {
    const k = Number(x.supplier_id);
    if (!agreed.has(k)) agreed.set(k, []);
    agreed.get(k)!.push({ itemId: x.item_id === null ? null : Number(x.item_id), days: x.lead_time_days, validFrom: x.valid_from });
  }

  // History for estimates: days from PO date to first receipt, per PO line received before the period.
  const history = (await client.query(
    `select o.supplier_id, l.item_id, o.id as po_id, (min(g.grpo_date) - o.po_date) as days
       from po_line l
       join purchase_order o on o.id = l.purchase_order_id and o.deleted_at is null and o.doc_status <> 'Cancelled'
       join grpo_line gl on gl.po_line_id = l.id and gl.deleted_at is null
       join grpo g on g.id = gl.grpo_id and g.deleted_at is null and not is_cancelled(g.status) and g.grpo_date < $2
      where l.deleted_at is null and o.supplier_id = any($1)
      group by o.supplier_id, l.item_id, o.id, l.id, o.po_date`,
    [supplierIds, ctx.start],
  )).rows;
  const histSupplier = new Map<number, number[]>();
  const histItem = new Map<string, { days: number[]; pos: Set<number> }>();
  for (const h of history) {
    const s = Number(h.supplier_id), key = `${s}:${h.item_id}`, days = Math.max(0, Number(h.days));
    if (!histSupplier.has(s)) histSupplier.set(s, []);
    histSupplier.get(s)!.push(days);
    if (!histItem.has(key)) histItem.set(key, { days: [], pos: new Set() });
    histItem.get(key)!.days.push(days);
    histItem.get(key)!.pos.add(Number(h.po_id));
  }
  const estimates = new Map<string, { supplierId: number; itemId: number | null; poCount: number; median: number; rounded: number }>();
  const estimate = (supplierId: number, itemId: number): { days: number; source: LeadTimeSource } | null => {
    const item = histItem.get(`${supplierId}:${itemId}`);
    if (item && item.pos.size >= ctx.params.minPosForItemMedian) {
      const key = `${supplierId}:${itemId}`;
      if (!estimates.has(key)) {
        const m = median(item.days)!;
        estimates.set(key, { supplierId, itemId, poCount: item.pos.size, median: m, rounded: roundUpLeadTime(m, ctx.params.leadTimeBucketsDays) });
      }
      return { days: estimates.get(key)!.rounded, source: "estimate_item" };
    }
    const all = histSupplier.get(supplierId);
    if (!all || all.length === 0) return null;
    const key = `${supplierId}:`;
    if (!estimates.has(key)) {
      const m = median(all)!;
      const pos = new Set(history.filter((h) => Number(h.supplier_id) === supplierId).map((h) => Number(h.po_id))).size;
      estimates.set(key, { supplierId, itemId: null, poCount: pos, median: m, rounded: roundUpLeadTime(m, ctx.params.leadTimeBucketsDays) });
    }
    return { days: estimates.get(key)!.rounded, source: "estimate_supplier" };
  };

  // Evaluate every candidate line; keep those due in the period.
  const results: { supplierId: number; poLineId: number; itemId: number; r: LineResult }[] = [];
  for (const l of lines) {
    const supplierId = Number(l.supplier_id), itemId = Number(l.item_id);
    const a = pickAgreed(agreed.get(supplierId) ?? [], itemId, l.po_date);
    const lead = a
      ? { days: a.days, source: (a.itemId === null ? "agreed_supplier" : "agreed_item") as LeadTimeSource }
      : estimate(supplierId, itemId) ?? { days: null, source: "none" as LeadTimeSource };
    const due = dueDate(l.po_date, l.required_date, lead.days);
    // Lines with no due date at all are kept when the PO is dated in the period, so they show up.
    const inPeriod = due === null ? l.po_date >= ctx.start && l.po_date <= ctx.end : due >= ctx.start && due <= ctx.end;
    if (!inPeriod) continue;
    const input: LineInput = {
      poLineId: Number(l.id), poNo: l.po_no, lineNo: l.line_no, itemId, itemCode: l.item_code, poDate: l.po_date,
      requiredDate: l.required_date, docStatus: l.doc_status, qty: Number(l.qty), receipts: receipts.get(Number(l.id)) ?? [],
    };
    results.push({ supplierId, poLineId: input.poLineId, itemId, r: evaluateLine(input, due, lead, ctx.params) });
  }

  // Write line results in one statement.
  if (results.length) {
    await client.query(
      `insert into line_result (score_run_id, supplier_score_id, metric, po_line_id, item_id, status, points, detail, created_by, updated_by)
       select $1, x.ss, 'delivery', x.pl, x.it, x.st, x.pt, x.dt, $2, $2
         from unnest($3::bigint[], $4::bigint[], $5::bigint[], $6::text[], $7::numeric[], $8::jsonb[]) as x(ss, pl, it, st, pt, dt)`,
      [
        ctx.runId, ctx.by,
        results.map((x) => ctx.scored.get(x.supplierId)), results.map((x) => x.poLineId), results.map((x) => x.itemId),
        results.map((x) => x.r.status), results.map((x) => x.r.points), results.map((x) => JSON.stringify(x.r.detail)),
      ],
    );
  }
  // Lead-time estimates used by this run.
  const est = [...estimates.values()];
  if (est.length) {
    await client.query(
      `insert into lead_time_estimate (score_run_id, supplier_id, item_id, po_count, median_days, rounded_days, created_by, updated_by)
       select $1, x.s, x.i, x.c, x.m, x.r, $2, $2
         from unnest($3::bigint[], $4::bigint[], $5::int[], $6::numeric[], $7::int[]) as x(s, i, c, m, r)`,
      [ctx.runId, ctx.by, est.map((e) => e.supplierId), est.map((e) => e.itemId), est.map((e) => e.poCount), est.map((e) => e.median), est.map((e) => e.rounded)],
    );
  }

  // Score per supplier, or n/a with the reason.
  const per = new Map<number, { counted: number; good: number; waiting: number; noDue: number }>();
  for (const x of results) {
    const p = per.get(x.supplierId) ?? { counted: 0, good: 0, waiting: 0, noDue: 0 };
    if (x.r.status === "counted") { p.counted++; p.good += x.r.points ?? 0; } else p.waiting++;
    if (x.r.detail.dueDate === null) p.noDue++;
    per.set(x.supplierId, p);
  }
  const ids: number[] = [], scores: (number | null)[] = [], reasons: (string | null)[] = [];
  for (const [supplierId, ssId] of ctx.scored) {
    const p = per.get(supplierId);
    ids.push(ssId);
    if (p && p.counted > 0) {
      scores.push(Math.round((p.good / p.counted) * 100 * 10000) / 10000);
      reasons.push(null);
    } else {
      scores.push(null);
      reasons.push(p ? `No PO line due in the period is counted yet (${p.waiting} waiting for a GRPO or a Closed PO)` : "No PO line due in the period");
    }
  }
  await client.query(
    `update supplier_score s set delivery = x.score,
            na_reasons = case when x.reason is null then s.na_reasons - 'delivery' else s.na_reasons || jsonb_build_object('delivery', x.reason) end,
            updated_by = $1
       from unnest($2::bigint[], $3::numeric[], $4::text[]) as x(id, score, reason)
      where s.id = x.id`,
    [ctx.by, ids, scores, reasons],
  );

  // One data issue per supplier with lines that have no due date.
  let noDueDate = 0;
  for (const [supplierId, p] of per) {
    if (p.noDue === 0) continue;
    noDueDate += p.noDue;
    await client.query(
      `insert into data_issue (score_run_id, issue_type, entity_table, entity_id, message, created_by, updated_by)
       select $1, 'missing_lead_time', 'supplier', $2, vendor_code || ': ' || $3 || ' PO line(s) have no lead time and no required date, so no due date. Add a lead time.', $4, $4
         from supplier where id = $2`,
      [ctx.runId, supplierId, p.noDue, ctx.by],
    );
  }
  return { lines: results.length, counted: results.filter((x) => x.r.status === "counted").length, estimates: est.length, noDueDate };
}
