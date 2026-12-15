// Re-scores a run after review changes (F-08; SPEC 3.8, 3.9, 3.10), and on every new run.
//
// Delivery and Price are worked out again from their line results, leaving out:
//   * lines the evaluator excluded (with a reason), and
//   * lines held by an open "hold from scoring" flag;
// and adding non-standard price lines the evaluator marked as a real price change (scored against
// their base price, worked out when the run was made). Quality and Responsiveness keep the values
// the run computed: their lines cannot be excluded in this release (SPEC Q-38).
// Then total, grade and action follow (total.ts). A supplier held by an open hold flag has no total.
import type pg from "pg";
import type { Parameters } from "../settings/parameters.js";
import { priceNaReason, priceScore, type PriceVariant } from "./price.js";
import { actionFor, gradeFor, totalScore, type Grade } from "./total.js";

export interface RescoreContext {
  runId: number;
  parameters: Parameters;
  priceVariant: PriceVariant;
  trialRound: boolean;
  by: string;
  /** Only this supplier_score; all of the run's when left out. */
  supplierScoreId?: number;
}

interface LineRow {
  ss: number;
  metric: "delivery" | "price";
  status: string;
  points: number | null;
  detail: Record<string, unknown>;
  excluded: boolean;
  held: boolean;
  real: boolean;
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export async function rescore(client: pg.ClientBase, ctx: RescoreContext): Promise<{ suppliers: number; graded: number }> {
  const one = ctx.supplierScoreId ?? null;
  const scores = (await client.query(
    `select s.id, s.delivery::float8 as delivery, s.quality::float8 as quality, s.price::float8 as price,
            s.responsiveness::float8 as responsiveness, s.na_reasons,
            (select f.detail->>'ruleName' from flag f
              where f.supplier_score_id = s.id and f.line_result_id is null and f.holds and f.status = 'open' and f.deleted_at is null
              order by f.id limit 1) as held_by
       from supplier_score s
      where s.score_run_id = $1 and s.in_scope_or and s.deleted_at is null and ($2::bigint is null or s.id = $2)`,
    [ctx.runId, one],
  )).rows;
  if (scores.length === 0) return { suppliers: 0, graded: 0 };

  const lines = (await client.query(
    `select l.supplier_score_id as ss, l.metric, l.status, l.points::float8 as points, l.detail,
            exists (select 1 from line_exclusion e where e.line_result_id = l.id and e.deleted_at is null) as excluded,
            exists (select 1 from flag f where f.line_result_id = l.id and f.holds and f.status = 'open' and f.deleted_at is null) as held,
            exists (select 1 from flag f where f.line_result_id = l.id and f.flag_type = 'real_price_change' and f.status = 'open' and f.deleted_at is null) as real
       from line_result l
      where l.score_run_id = $1 and l.metric in ('delivery', 'price') and l.deleted_at is null
        and ($2::bigint is null or l.supplier_score_id = $2)`,
    [ctx.runId, one],
  )).rows as LineRow[];
  const bySs = new Map<number, LineRow[]>();
  for (const l of lines) {
    const k = Number(l.ss);
    if (!bySs.has(k)) bySs.set(k, []);
    bySs.get(k)!.push(l);
  }

  const out = { id: [] as number[], delivery: [] as (number | null)[], price: [] as (number | null)[], total: [] as (number | null)[],
    grade: [] as (string | null)[], action: [] as (string | null)[], reasons: [] as string[] };
  let graded = 0;
  for (const s of scores) {
    const id = Number(s.id);
    const mine = bySs.get(id) ?? [];
    const reasons: Record<string, string> = { ...(s.na_reasons ?? {}) };
    delete reasons.total;

    // Delivery: only when the run counted lines at all; otherwise keep its own value and reason.
    let delivery: number | null = s.delivery;
    const dCounted = mine.filter((l) => l.metric === "delivery" && l.status === "counted");
    if (dCounted.length) {
      const kept = dCounted.filter((l) => !l.excluded && !l.held);
      if (kept.length) {
        delivery = round4((kept.reduce((n, l) => n + Number(l.points ?? 0), 0) / kept.length) * 100);
        delete reasons.delivery;
      } else {
        delivery = null;
        reasons.delivery = `All ${plural(dCounted.length, "counted line")} are excluded or held`;
      }
    }

    // Price: counted lines plus real price changes, less exclusions and holds.
    const pLines = mine.filter((l) => l.metric === "price");
    const candidates = pLines.filter((l) => l.status === "counted" || (l.status === "non_standard" && l.real && l.detail.ifReal));
    const kept = candidates.filter((l) => !l.excluded && !l.held).map((l) => l.status === "counted"
      ? { points: Number(l.points), detail: l.detail }
      : { points: Number((l.detail.ifReal as { points: number }).points), detail: l.detail.ifReal as Record<string, unknown> });
    const price = priceScore(kept, ctx.priceVariant, ctx.parameters.price);
    if (price !== null) delete reasons.price;
    else if (candidates.length) reasons.price = `All ${plural(candidates.length, "scored line")} are excluded or held`;
    else reasons.price = priceNaReason(pLines);

    let total: number | null = null, grade: Grade | null = null, action: string | null = null;
    if (s.held_by) {
      reasons.total = `Held by flag "${s.held_by}" until the flag is cleared`;
    } else {
      total = totalScore({ delivery, quality: s.quality, price, responsiveness: s.responsiveness }, ctx.parameters.weights);
      grade = gradeFor(total, ctx.parameters.gradeBands);
      action = actionFor(grade, ctx.trialRound);
      if (total === null) reasons.total = "No score has data";
      else graded++;
    }
    out.id.push(id); out.delivery.push(delivery); out.price.push(price); out.total.push(total);
    out.grade.push(grade); out.action.push(action); out.reasons.push(JSON.stringify(reasons));
  }
  await client.query(
    `update supplier_score s set delivery = x.delivery, price = x.price, total = x.total, grade = x.grade, action = x.action,
            na_reasons = x.reasons, updated_by = $1
       from unnest($2::bigint[], $3::numeric[], $4::numeric[], $5::numeric[], $6::text[], $7::text[], $8::jsonb[])
            as x(id, delivery, price, total, grade, action, reasons)
      where s.id = x.id`,
    [ctx.by, out.id, out.delivery, out.price, out.total, out.grade, out.action, out.reasons],
  );
  return { suppliers: scores.length, graded };
}
