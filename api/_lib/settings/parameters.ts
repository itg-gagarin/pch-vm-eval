// The editable scoring settings of one setting set (F-02; REQ-007), with their defaults from
// docs/SPEC.md section 3 and the checks a value must pass. Shared by the API and the Settings screen.
//
// Values that the spec has not decided yet start empty (null) and must be filled before the
// Div. Head can approve: grade bands (Q-01) and the working week (OPEN-2). No guessing.

export const METRICS = ["delivery", "quality", "price", "responsiveness"] as const;
export type Metric = (typeof METRICS)[number];
export const FORMULA_METRICS = ["delivery", "quality", "price", "responsiveness", "total"] as const;
export type FormulaMetric = (typeof FORMULA_METRICS)[number];
export const GRADES = ["A", "B", "C", "D"] as const; // below D's minimum = E

export const METRIC_LABELS: Record<FormulaMetric, string> = {
  delivery: "Delivery", quality: "Quality", price: "Price", responsiveness: "Responsiveness", total: "Total",
};

export interface Parameters {
  /** Weight of each score in the total, in % (SPEC 3.8). Must add up to 100. */
  weights: Record<Metric, number>;
  /** Lowest total for each grade; a total below D's minimum is E. Q-01: not decided. */
  gradeBands: Record<(typeof GRADES)[number], number | null>;
  /** Scope tests (SPEC 3.3). */
  scope: { poValue: { on: boolean; minIdr: number }; grpoLines: { on: boolean; min: number } };
  /** Delivery (SPEC 3.4). */
  delivery: { onTimeQtyPct: number; toleranceDays: number; leadTimeBucketsDays: number[]; minPosForItemMedian: number };
  /** Quality table (SPEC 3.5): reject % up to `upToPct` gives `score`; above the last row gives `aboveScore`. */
  quality: { table: { upToPct: number; score: number }[]; aboveScore: number };
  /** Responsiveness (SPEC 3.6): reply within `upToDays` working days gives `points`. */
  responsiveness: { points: { upToDays: number; points: number }[]; slowOrNoReplyPoints: number; noReplyZeroAfterDays: number };
  /** Price (SPEC 3.7). */
  price: {
    nonStandardPct: number;
    /** An item is scored only with MORE than this many standard purchases in the period. */
    minStandardPurchasesMoreThan: number;
    baseLookbackMonths: number;
    allowancePctPerMonth: number;
    points: { above: number; within: number; cheaper: number };
  };
  /** Working-day calendar (SPEC 3.6). OPEN-2: Mon-Fri or Mon-Sat, not decided. Holidays come from the holiday upload. */
  calendar: { workingWeek: "mon-fri" | "mon-sat" | null };
}

export const DEFAULT_PARAMETERS: Parameters = {
  weights: { delivery: 35, quality: 35, price: 20, responsiveness: 10 },
  gradeBands: { A: null, B: null, C: null, D: null },
  scope: { poValue: { on: true, minIdr: 50_000_000 }, grpoLines: { on: true, min: 10 } },
  delivery: { onTimeQtyPct: 95, toleranceDays: 0, leadTimeBucketsDays: [7, 14, 21, 30, 45, 60, 90, 120, 150], minPosForItemMedian: 3 },
  quality: {
    table: [
      { upToPct: 0.5, score: 100 }, { upToPct: 1, score: 90 }, { upToPct: 2, score: 80 }, { upToPct: 5, score: 70 },
      { upToPct: 10, score: 60 }, { upToPct: 20, score: 50 }, { upToPct: 30, score: 30 },
    ],
    aboveScore: 0,
  },
  responsiveness: { points: [{ upToDays: 2, points: 3 }, { upToDays: 4, points: 2 }, { upToDays: 7, points: 1 }], slowOrNoReplyPoints: 0, noReplyZeroAfterDays: 7 },
  price: { nonStandardPct: 20, minStandardPurchasesMoreThan: 5, baseLookbackMonths: 6, allowancePctPerMonth: 0.5, points: { above: 0, within: 1, cheaper: 2 } },
  calendar: { workingWeek: null },
};

export interface Problem {
  field: string;
  message: string;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Checks a full parameters object. Returns the cleaned object (only known fields) and every problem.
 * Problems mean nothing is saved.
 */
export function checkParameters(input: unknown): { value: Parameters; problems: Problem[] } {
  const problems: Problem[] = [];
  const p = (input ?? {}) as Partial<Parameters> & Record<string, unknown>;
  const bad = (field: string, message: string) => problems.push({ field, message });
  const num = (field: string, v: unknown, min: number, max: number, opts: { int?: boolean } = {}): number => {
    if (!isNum(v)) { bad(field, "Enter a number."); return min; }
    if (opts.int && !Number.isInteger(v)) bad(field, "Enter a whole number.");
    if (v < min || v > max) bad(field, `Must be between ${min} and ${max}.`);
    return v;
  };
  const bool = (field: string, v: unknown): boolean => {
    if (typeof v !== "boolean") bad(field, "Must be on or off.");
    return v === true;
  };

  // Weights
  const w = (p.weights ?? {}) as Record<string, unknown>;
  const weights = Object.fromEntries(METRICS.map((m) => [m, num(`weights.${m}`, w[m], 0, 100, { int: true })])) as Parameters["weights"];
  const sum = METRICS.reduce((s, m) => s + weights[m], 0);
  if (problems.every((x) => !x.field.startsWith("weights")) && sum !== 100) bad("weights", `The weights add up to ${sum}; they must add up to 100.`);

  // Grade bands: empty allowed (Q-01), but if filled they must step down A > B > C > D.
  const g = (p.gradeBands ?? {}) as Record<string, unknown>;
  const gradeBands = Object.fromEntries(GRADES.map((k) => {
    const v = g[k];
    return [k, v === null || v === undefined || v === "" ? null : num(`gradeBands.${k}`, v, 0, 100)];
  })) as Parameters["gradeBands"];
  const filled = GRADES.filter((k) => gradeBands[k] !== null);
  for (let i = 1; i < filled.length; i++) {
    if ((gradeBands[filled[i]] as number) >= (gradeBands[filled[i - 1]] as number)) {
      bad(`gradeBands.${filled[i]}`, `Grade ${filled[i]}'s minimum must be lower than grade ${filled[i - 1]}'s.`);
    }
  }

  // Scope
  const s = (p.scope ?? {}) as Partial<Parameters["scope"]>;
  const scope: Parameters["scope"] = {
    poValue: { on: bool("scope.poValue.on", s.poValue?.on), minIdr: num("scope.poValue.minIdr", s.poValue?.minIdr, 0, 1e15) },
    grpoLines: { on: bool("scope.grpoLines.on", s.grpoLines?.on), min: num("scope.grpoLines.min", s.grpoLines?.min, 0, 1e6, { int: true }) },
  };
  if (!scope.poValue.on && !scope.grpoLines.on) bad("scope", "Switch on at least one scope test.");

  // Delivery
  const d = (p.delivery ?? {}) as Partial<Parameters["delivery"]>;
  const buckets = Array.isArray(d.leadTimeBucketsDays) ? d.leadTimeBucketsDays : [];
  const delivery: Parameters["delivery"] = {
    onTimeQtyPct: num("delivery.onTimeQtyPct", d.onTimeQtyPct, 1, 100),
    toleranceDays: num("delivery.toleranceDays", d.toleranceDays, 0, 60, { int: true }),
    leadTimeBucketsDays: buckets.map((b, i) => num(`delivery.leadTimeBucketsDays.${i}`, b, 1, 999, { int: true })),
    minPosForItemMedian: num("delivery.minPosForItemMedian", d.minPosForItemMedian, 1, 100, { int: true }),
  };
  if (buckets.length === 0) bad("delivery.leadTimeBucketsDays", "Give at least one lead-time step.");
  if (delivery.leadTimeBucketsDays.some((b, i, a) => i > 0 && b <= a[i - 1])) bad("delivery.leadTimeBucketsDays", "Lead-time steps must go up.");

  // Quality table
  const q = (p.quality ?? {}) as Partial<Parameters["quality"]>;
  const qRows = Array.isArray(q.table) ? q.table : [];
  const quality: Parameters["quality"] = {
    table: qRows.map((r, i) => ({ upToPct: num(`quality.table.${i}.upToPct`, r?.upToPct, 0, 100), score: num(`quality.table.${i}.score`, r?.score, 0, 100) })),
    aboveScore: num("quality.aboveScore", q.aboveScore, 0, 100),
  };
  if (qRows.length === 0) bad("quality.table", "Give at least one row.");
  if (quality.table.some((r, i, a) => i > 0 && r.upToPct <= a[i - 1].upToPct)) bad("quality.table", "Reject % limits must go up row by row.");
  if (quality.table.some((r, i, a) => i > 0 && r.score > a[i - 1].score)) bad("quality.table", "A higher reject % cannot give a higher score.");

  // Responsiveness
  const r = (p.responsiveness ?? {}) as Partial<Parameters["responsiveness"]>;
  const rRows = Array.isArray(r.points) ? r.points : [];
  const responsiveness: Parameters["responsiveness"] = {
    points: rRows.map((x, i) => ({ upToDays: num(`responsiveness.points.${i}.upToDays`, x?.upToDays, 0, 365), points: num(`responsiveness.points.${i}.points`, x?.points, 0, 10, { int: true }) })),
    slowOrNoReplyPoints: num("responsiveness.slowOrNoReplyPoints", r.slowOrNoReplyPoints, 0, 10, { int: true }),
    noReplyZeroAfterDays: num("responsiveness.noReplyZeroAfterDays", r.noReplyZeroAfterDays, 1, 365, { int: true }),
  };
  if (rRows.length === 0) bad("responsiveness.points", "Give at least one row.");
  if (responsiveness.points.some((x, i, a) => i > 0 && x.upToDays <= a[i - 1].upToDays)) bad("responsiveness.points", "Day limits must go up row by row.");

  // Price
  const pr = (p.price ?? {}) as Partial<Parameters["price"]>;
  const price: Parameters["price"] = {
    nonStandardPct: num("price.nonStandardPct", pr.nonStandardPct, 1, 100),
    minStandardPurchasesMoreThan: num("price.minStandardPurchasesMoreThan", pr.minStandardPurchasesMoreThan, 0, 1000, { int: true }),
    baseLookbackMonths: num("price.baseLookbackMonths", pr.baseLookbackMonths, 1, 24, { int: true }),
    allowancePctPerMonth: num("price.allowancePctPerMonth", pr.allowancePctPerMonth, 0, 10),
    points: {
      above: num("price.points.above", pr.points?.above, 0, 10, { int: true }),
      within: num("price.points.within", pr.points?.within, 0, 10, { int: true }),
      cheaper: num("price.points.cheaper", pr.points?.cheaper, 0, 10, { int: true }),
    },
  };

  // Calendar
  const wk = (p.calendar as Partial<Parameters["calendar"]> | undefined)?.workingWeek ?? null;
  if (wk !== null && wk !== "mon-fri" && wk !== "mon-sat") bad("calendar.workingWeek", "Choose Mon-Fri or Mon-Sat.");
  const calendar: Parameters["calendar"] = { workingWeek: wk === "mon-fri" || wk === "mon-sat" ? wk : null };

  return { value: { weights, gradeBands, scope, delivery, quality, responsiveness, price, calendar }, problems };
}

/** What still has to be filled in before the Div. Head can approve (open owner decisions). */
export function missingForApproval(params: Parameters, chosenVariants: Partial<Record<FormulaMetric, string>>): string[] {
  const missing: string[] = [];
  if (GRADES.some((g) => params.gradeBands[g] === null)) missing.push("Grade bands A to D (SPEC Q-01)");
  if (params.calendar.workingWeek === null) missing.push("Working week, Mon-Fri or Mon-Sat (OPEN-2)");
  for (const m of FORMULA_METRICS) {
    if (!chosenVariants[m]) missing.push(`${METRIC_LABELS[m]} formula${m === "price" ? " (OPEN-1)" : ""}`);
  }
  return missing;
}
