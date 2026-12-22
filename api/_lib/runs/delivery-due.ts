// Delivery score, formula "Due vs actual date" (DELIVERY_DUE_VS_ACTUAL; Release 1.1 slice 17,
// user request 22 Dec 2026; REQ-010 changed). No lead time is read.
//
//   Local line:  due = ETA in SAP (first, by default)     actual = arrival registered (MRReg, ATA)
//   Import line: due = ETD in SAP (line, else PO header)  actual = departure (Spreadsheet P1, ATD)
//   Every date is a setting (Parameters.delivery), so changing one needs no new code.
//
//   A line belongs to the period by its due date. It has "come" on the date when the quantity
//   (cumulated over its MRRegs / P1 rows / GRPOs, oldest first) first reaches onTimeQtyPct % of the
//   ordered quantity. Days late = that date − due date; the band table turns days late (after the
//   tolerance) into points 0-100. Score = average points of the lines counted.
//
// Interim answers (docs/DECISIONS.md 22 Dec 2026; owner to confirm SPEC Q-46, Q-47, Q-50):
//   * a line without its due date is "not counted" (setting noDueDate: or the PO line delivery date);
//     a line without any due date is listed when its PO is dated in the period, so it shows up;
//   * a line that has not come by the run date and is past due + tolerance is "not counted yet"
//     (setting notArrived: or counted as late with the days late so far). Default "not counted",
//     because a feed that is not loaded yet (Spreadsheet P1 for Import) would otherwise give 0 points;
//   * a P1 row without a quantity, or one for the whole PO, counts as the full ordered quantity;
//   * GRPO quantity is the good quantity (received − returned); cancelled MRRegs / GRPOs are left out
//     (the evaluation_line view, migration 0017);
//   * days are calendar days; a PO that is Cancelled is left out; ordered quantity 0 is not counted.
// The line's points are stored as a fraction (band points ÷ 100), so the review re-score
// (rescore.ts: average of points × 100) works for both Delivery formulas unchanged.
import type pg from "pg";
import { ACTUAL_DATE_LABELS, DUE_DATE_LABELS, type ActualDate, type DueDate, type Parameters } from "../settings/parameters.js";
import { addDays, daysBetween, type LineResult } from "./delivery.js";

/** One delivery inside a line: an MRReg line, a P1 row or a GRPO line. qty null = the whole line. */
export interface Delivery { doc: string; date: string | null; qty: number | null }

export interface DueLineInput {
  poLineId: number;
  poNo: string;
  lineNo: number;
  itemId: number;
  itemCode: string;
  poDate: string;
  localImport: "Local" | "Import";
  qty: number;
  dates: Record<"required_first" | "required_latest" | "eta_first" | "eta_latest" | "etd_first" | "etd_latest", string | null>;
  etdFromHeader: boolean;
  arrivals: Delivery[];
  departures: Delivery[];
  receipts: Delivery[];
}

/** The line's due date and what it is, by the settings; the fallback when its own date is missing. */
export function dueFor(line: DueLineInput, d: Parameters["delivery"]): { date: string | null; basis: string; missing?: string } {
  const which: DueDate = line.localImport === "Import" ? d.importDue : d.localDue;
  const own = line.dates[which];
  const label = DUE_DATE_LABELS[which] + (which.startsWith("etd") && line.etdFromHeader ? " (PO header)" : "");
  if (own) return { date: own, basis: label };
  if (d.noDueDate === "required_date" && line.dates.required_first) {
    return { date: line.dates.required_first, basis: `${DUE_DATE_LABELS.required_first} (no ${DUE_DATE_LABELS[which].split(",")[0]})` };
  }
  return { date: null, basis: label, missing: `No ${DUE_DATE_LABELS[which].split(",")[0]} on the line` };
}

/** The date the cumulated quantity first reaches pct % of the ordered quantity; null if never. */
export function comeDate(deliveries: Delivery[], ordered: number, pct: number): { date: string | null; qty: number } {
  const dated = deliveries.filter((x) => x.date).sort((a, b) => (a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : 0));
  let sum = 0;
  for (const x of dated) {
    sum += x.qty === null ? ordered : x.qty;
    // Compare without dividing, so 95.0 % is exactly 95.
    if (sum * 100 >= pct * ordered) return { date: x.date, qty: sum };
  }
  return { date: null, qty: sum };
}

/** Points 0-100 for days late after the tolerance. */
export function bandPoints(daysLate: number, d: Parameters["delivery"]): number {
  const band = d.bands.find((b) => daysLate <= b.upToDaysLate);
  return band ? band.points : d.laterPoints;
}

/** One PO line's Delivery result on `runDate` (yyyy-mm-dd). */
export function evaluateDueLine(line: DueLineInput, runDate: string, d: Parameters["delivery"]): LineResult {
  const due = dueFor(line, d);
  const which: ActualDate = line.localImport === "Import" ? d.importActual : d.localActual;
  const deliveries = which === "ata" ? line.arrivals : which === "atd" ? line.departures : line.receipts;
  const come = comeDate(deliveries, line.qty, d.onTimeQtyPct);
  const base = {
    poNo: line.poNo, lineNo: line.lineNo, itemCode: line.itemCode, poDate: line.poDate, localImport: line.localImport,
    requiredDate: line.dates.required_latest, dueDate: due.date, dueBasis: due.basis,
    actualBasis: ACTUAL_DATE_LABELS[which], actualDate: come.date, qtyOrdered: line.qty, qtyCome: come.qty,
    pctCome: line.qty > 0 ? Math.round((come.qty / line.qty) * 10000) / 100 : null,
    deliveries: deliveries.map((x) => ({ doc: x.doc, date: x.date, qty: x.qty })),
    // The Release 1 drill-down reads these two; they stay empty here.
    leadTimeDays: null, leadTimeSource: "none" as const,
  };
  const notCounted = (reason: string): LineResult => ({
    status: "not_counted_yet", points: null, detail: { ...base, qtyByDue: null, pctByDue: null, reason } as LineResult["detail"],
  });
  if (due.date === null) return notCounted(due.missing!);
  if (!(line.qty > 0)) return notCounted("Ordered quantity is 0");
  const cutoff = addDays(due.date, d.toleranceDays);
  let daysLate: number, reason: string | undefined;
  if (come.date) {
    daysLate = daysBetween(due.date, come.date);
  } else if (runDate <= cutoff) {
    return notCounted(`Not come yet (${base.pctCome ?? 0}% so far); due ${due.date}`);
  } else if (d.notArrived === "not_counted") {
    return notCounted(`Not come by ${runDate} (${base.pctCome ?? 0}% so far); past due`);
  } else {
    daysLate = daysBetween(due.date, runDate);
    reason = `Not come by ${runDate} (${base.pctCome ?? 0}% so far): counted as ${daysLate} days late`;
  }
  const points = bandPoints(Math.max(0, daysLate - d.toleranceDays), d);
  return {
    status: "counted",
    points: points / 100,
    detail: { ...base, daysLate, linePoints: points, qtyByDue: null, pctByDue: null, ...(reason ? { reason } : {}) } as LineResult["detail"],
  };
}

// ---------- database ----------

export interface DueDeliveryContext {
  runId: number;
  start: string;
  end: string;
  /** The run date (data cut-off), yyyy-mm-dd: lines not come by then are judged on it. */
  runDate: string;
  scored: Map<number, number>;
  params: Parameters["delivery"];
  by: string;
}

const toDeliveries = (rows: Record<string, unknown>[] | null, doc: string, qty: (r: Record<string, unknown>) => number | null): Delivery[] =>
  (rows ?? []).map((r) => ({ doc: String(r[doc] ?? ""), date: r.date ? String(r.date).slice(0, 10) : r.atd ? String(r.atd).slice(0, 10) : null, qty: qty(r) }));

/** Computes Delivery for every scored supplier with the "Due vs actual date" formula. */
export async function computeDeliveryDue(client: pg.ClientBase, ctx: DueDeliveryContext) {
  const supplierIds = [...ctx.scored.keys()];
  if (supplierIds.length === 0) return { lines: 0, counted: 0, noDueDate: 0 };

  // Candidate lines from the evaluation line (migration 0017). A due date is never long before the
  // PO date, so POs after the period end cannot fall due in it; older POs only with a date in it.
  const rows = (await client.query(
    `select e.po_line_id, e.supplier_id, e.po_no, e.line_no, l.item_id, e.item_code, to_char(e.po_date, 'YYYY-MM-DD') as po_date,
            e.local_import, e.ordered_qty::float8 as qty, e.etd_from_header,
            to_char(e.required_date_first, 'YYYY-MM-DD') as required_first, to_char(e.required_date, 'YYYY-MM-DD') as required_latest,
            to_char(e.eta_first, 'YYYY-MM-DD') as eta_first, to_char(e.eta, 'YYYY-MM-DD') as eta_latest,
            to_char(e.etd_first, 'YYYY-MM-DD') as etd_first, to_char(e.etd, 'YYYY-MM-DD') as etd_latest,
            e.arrival_detail, e.departure_detail, e.receipt_detail
       from evaluation_line e join po_line l on l.id = e.po_line_id
      where e.supplier_id = any($1) and e.doc_status <> 'Cancelled' and e.po_date <= $3
        and (e.po_date >= $2::date - 366 or greatest(e.required_date, e.eta, e.etd, e.eta_first, e.etd_first, e.required_date_first) >= $2)`,
    [supplierIds, ctx.start, ctx.end],
  )).rows;

  const results: { supplierId: number; poLineId: number; itemId: number; r: LineResult }[] = [];
  for (const x of rows) {
    const line: DueLineInput = {
      poLineId: Number(x.po_line_id), poNo: x.po_no, lineNo: x.line_no, itemId: Number(x.item_id), itemCode: x.item_code, poDate: x.po_date,
      localImport: x.local_import === "Import" ? "Import" : "Local", qty: Number(x.qty), etdFromHeader: Boolean(x.etd_from_header),
      dates: { required_first: x.required_first, required_latest: x.required_latest, eta_first: x.eta_first, eta_latest: x.eta_latest, etd_first: x.etd_first, etd_latest: x.etd_latest },
      arrivals: toDeliveries(x.arrival_detail, "mrreg", (r) => Number(r.qty)),
      departures: toDeliveries(x.departure_detail, "reference", (r) => (r.qty === null || r.qty === undefined || r.wholePo ? null : Number(r.qty)))
        .map((dep, i) => ({ ...dep, doc: dep.doc || (x.departure_detail[i]?.wholePo ? "P1 (whole PO)" : "P1") })),
      receipts: toDeliveries(x.receipt_detail, "grpo", (r) => Number(r.qty) - Number(r.returned ?? 0)),
    };
    const r = evaluateDueLine(line, ctx.runDate, ctx.params);
    const due = r.detail.dueDate;
    const inPeriod = due === null ? line.poDate >= ctx.start && line.poDate <= ctx.end : due >= ctx.start && due <= ctx.end;
    if (!inPeriod) continue;
    results.push({ supplierId: Number(x.supplier_id), poLineId: line.poLineId, itemId: line.itemId, r });
  }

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

  // Score per supplier (average points), or n/a with the reason.
  const per = new Map<number, { counted: number; points: number; waiting: number; noDue: number }>();
  for (const x of results) {
    const p = per.get(x.supplierId) ?? { counted: 0, points: 0, waiting: 0, noDue: 0 };
    if (x.r.status === "counted") { p.counted++; p.points += x.r.points ?? 0; } else p.waiting++;
    if (x.r.detail.dueDate === null) p.noDue++;
    per.set(x.supplierId, p);
  }
  const ids: number[] = [], scores: (number | null)[] = [], reasons: (string | null)[] = [];
  for (const [supplierId, ssId] of ctx.scored) {
    const p = per.get(supplierId);
    ids.push(ssId);
    if (p && p.counted > 0) {
      scores.push(Math.round((p.points / p.counted) * 100 * 10000) / 10000);
      reasons.push(null);
    } else if (p && p.noDue === p.waiting && p.noDue > 0) {
      scores.push(null);
      reasons.push(`No line counted: ${p.noDue} PO line(s) have no due date (no ETA for Local, no ETD for Import)`);
    } else {
      scores.push(null);
      reasons.push(p ? `No PO line due in the period is counted yet (${p.waiting} not come yet or without a due date)` : "No PO line due in the period");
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
       select $1, 'missing_due_date', 'supplier', $2,
              vendor_code || ': ' || $3 || ' PO line(s) dated in the period have no due date (ETA for Local, ETD for Import) and are not counted. Ask Purchasing to fill it in SAP, or choose a fallback in Settings.', $4, $4
         from supplier where id = $2`,
      [ctx.runId, supplierId, p.noDue, ctx.by],
    );
  }
  return { lines: results.length, counted: results.filter((x) => x.r.status === "counted").length, noDueDate };
}
