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
  /**
   * poValue.currency (slice 19, A6; user decision 22 Dec 2026, Q-05): "idr_only" = only POs in IDR
   * count (Release 1); "sap_idr" = every PO counts, a PO in another currency by the IDR amount SAP
   * gives on its lines (PO Line Total (LC)); "own_rate" (default) = every PO counts, converted at the
   * rates in currencyRates; a currency without a rate falls back to SAP's IDR amount (listed), and a
   * line with neither is left out (listed).
   */
  scope: { poValue: { on: boolean; minIdr: number; currency: PoValueCurrency }; grpoLines: { on: boolean; min: number } };
  /** IDR for 1 unit of each foreign currency, set by Purchasing (user request 22 Dec 2026). Frozen per run. */
  currencyRates: CurrencyRate[];
  /**
   * Delivery (SPEC 3.4; Release 1.1 slice 17). Formula "Due vs actual date": which date a line is due
   * and which date it really came, per Local / Import; the points per band of days late. The last
   * two fields belong to the Release 1 formula (lead times) and are kept only for runs made with it.
   */
  delivery: {
    onTimeQtyPct: number;
    toleranceDays: number;
    localDue: DueDate;
    importDue: DueDate;
    /** A line without its due date (Q-46): left out ("not counted"), or due on the PO line delivery date. */
    noDueDate: "not_counted" | "required_date";
    localActual: ActualDate;
    importActual: ActualDate;
    /** A line past its due date (+ tolerance) that has not arrived by the run: counted as late, or not counted yet. */
    notArrived: "late" | "not_counted";
    /** Points for a line by days late (after the tolerance): the first band whose limit it meets; later = laterPoints. */
    bands: { upToDaysLate: number; points: number }[];
    laterPoints: number;
    leadTimeBucketsDays: number[];
    minPosForItemMedian: number;
  };
  /** Quality table (SPEC 3.5): reject % up to `upToPct` gives `score`; above the last row gives `aboveScore`. */
  quality: { table: { upToPct: number; score: number }[]; aboveScore: number };
  /** Responsiveness (SPEC 3.6): reply within `upToDays` working days gives `points`. */
  responsiveness: { points: { upToDays: number; points: number }[]; slowOrNoReplyPoints: number; noReplyZeroAfterDays: number };
  /** Price (SPEC 3.7). */
  price: {
    nonStandardPct: number;
    /** An item is scored only with MORE than this many standard purchases in the period. 0 = no gate (24 Dec 2026). */
    minStandardPurchasesMoreThan: number;
    /**
     * A standard line with no earlier-month base gets full points (decision 24 Dec 2026, SPEC Q-56).
     * Runs frozen before have no such key: there such a line stays not scored ("no base").
     */
    noBaseFullPoints?: boolean;
    baseLookbackMonths: number;
    allowancePctPerMonth: number;
    points: { above: number; within: number; cheaper: number };
  };
  /** Working-day calendar (SPEC 3.6). OPEN-2: Mon-Fri or Mon-Sat, not decided. Holidays come from the holiday upload. */
  calendar: { workingWeek: "mon-fri" | "mon-sat" | null };
}

/** Which date a line is due on (slice 17, B4). ETD falls back to the PO header's when the line has none (Q-50). */
/** Which POs count in a supplier's PO value for the scope test (slice 19, A6). */
export const PO_VALUE_CURRENCIES = ["own_rate", "sap_idr", "idr_only"] as const;
export type PoValueCurrency = (typeof PO_VALUE_CURRENCIES)[number];
export const PO_VALUE_CURRENCY_LABELS: Record<PoValueCurrency, string> = {
  own_rate: "All POs, converted at our rates",
  sap_idr: "All POs, at the IDR amount SAP gives",
  idr_only: "POs in IDR only (Release 1)",
};
export interface CurrencyRate { currency: string; idrPerUnit: number }

export const DUE_DATES = ["eta_first", "eta_latest", "etd_first", "etd_latest", "required_first", "required_latest"] as const;
export type DueDate = (typeof DUE_DATES)[number];
export const DUE_DATE_LABELS: Record<DueDate, string> = {
  eta_first: "ETA in SAP, first", eta_latest: "ETA in SAP, latest", etd_first: "ETD in SAP, first", etd_latest: "ETD in SAP, latest",
  required_first: "PO line delivery date, first", required_latest: "PO line delivery date, latest",
};
/** Which date a line really came on: arrival registered (MRReg), departure (Spreadsheet P1), or receipt (GRPO). */
export const ACTUAL_DATES = ["ata", "atd", "grpo"] as const;
export type ActualDate = (typeof ACTUAL_DATES)[number];
export const ACTUAL_DATE_LABELS: Record<ActualDate, string> = {
  ata: "ATA: arrival registered (MRReg)", atd: "ATD: departure (Spreadsheet P1)", grpo: "Receipt (GRPO, good qty)",
};

export const DEFAULT_PARAMETERS: Parameters = {
  weights: { delivery: 35, quality: 35, price: 20, responsiveness: 10 },
  gradeBands: { A: null, B: null, C: null, D: null },
  scope: { poValue: { on: true, minIdr: 50_000_000, currency: "own_rate" }, grpoLines: { on: true, min: 10 } },
  currencyRates: [],
  delivery: {
    onTimeQtyPct: 95, toleranceDays: 0,
    localDue: "eta_first", importDue: "etd_first", noDueDate: "not_counted",
    localActual: "ata", importActual: "atd", notArrived: "not_counted",
    bands: [{ upToDaysLate: 0, points: 100 }], laterPoints: 0,
    leadTimeBucketsDays: [7, 14, 21, 30, 45, 60, 90, 120, 150], minPosForItemMedian: 3,
  },
  quality: {
    table: [
      { upToPct: 0.5, score: 100 }, { upToPct: 1, score: 90 }, { upToPct: 2, score: 80 }, { upToPct: 5, score: 70 },
      { upToPct: 10, score: 60 }, { upToPct: 20, score: 50 }, { upToPct: 30, score: 30 },
    ],
    aboveScore: 0,
  },
  responsiveness: { points: [{ upToDays: 2, points: 3 }, { upToDays: 4, points: 2 }, { upToDays: 7, points: 1 }], slowOrNoReplyPoints: 0, noReplyZeroAfterDays: 7 },
  price: { nonStandardPct: 20, minStandardPurchasesMoreThan: 0, noBaseFullPoints: true, baseLookbackMonths: 6, allowancePctPerMonth: 0.5, points: { above: 0, within: 1, cheaper: 2 } },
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
    poValue: {
      on: bool("scope.poValue.on", s.poValue?.on), minIdr: num("scope.poValue.minIdr", s.poValue?.minIdr, 0, 1e15),
      // Settings saved before slice 19 have no currency choice: the default (own rates).
      currency: s.poValue?.currency === undefined ? DEFAULT_PARAMETERS.scope.poValue.currency
        : (PO_VALUE_CURRENCIES as readonly string[]).includes(s.poValue.currency) ? s.poValue.currency
        : (bad("scope.poValue.currency", "Choose which POs count in the PO value."), DEFAULT_PARAMETERS.scope.poValue.currency),
    },
    grpoLines: { on: bool("scope.grpoLines.on", s.grpoLines?.on), min: num("scope.grpoLines.min", s.grpoLines?.min, 0, 1e6, { int: true }) },
  };
  if (!scope.poValue.on && !scope.grpoLines.on) bad("scope", "Switch on at least one scope test.");

  // Delivery. Settings saved before slice 17 have none of the new fields: they take the defaults
  // (a frozen run of Release 1 never reads them), so old sets still load without problems.
  const d = (p.delivery ?? {}) as Partial<Parameters["delivery"]>;
  const D = DEFAULT_PARAMETERS.delivery;
  const pick = <T extends string>(field: string, v: unknown, allowed: readonly T[], fallback: T): T => {
    if (v === undefined) return fallback;
    if (!allowed.includes(v as T)) { bad(field, `Choose one of: ${allowed.join(", ")}.`); return fallback; }
    return v as T;
  };
  const buckets = Array.isArray(d.leadTimeBucketsDays) ? d.leadTimeBucketsDays : D.leadTimeBucketsDays;
  const bandRows = Array.isArray(d.bands) ? d.bands : D.bands;
  const delivery: Parameters["delivery"] = {
    onTimeQtyPct: num("delivery.onTimeQtyPct", d.onTimeQtyPct, 1, 100),
    toleranceDays: num("delivery.toleranceDays", d.toleranceDays, 0, 60, { int: true }),
    localDue: pick("delivery.localDue", d.localDue, DUE_DATES, D.localDue),
    importDue: pick("delivery.importDue", d.importDue, DUE_DATES, D.importDue),
    noDueDate: pick("delivery.noDueDate", d.noDueDate, ["not_counted", "required_date"] as const, D.noDueDate),
    localActual: pick("delivery.localActual", d.localActual, ACTUAL_DATES, D.localActual),
    importActual: pick("delivery.importActual", d.importActual, ACTUAL_DATES, D.importActual),
    notArrived: pick("delivery.notArrived", d.notArrived, ["late", "not_counted"] as const, D.notArrived),
    bands: bandRows.map((b, i) => ({
      upToDaysLate: num(`delivery.bands.${i}.upToDaysLate`, b?.upToDaysLate, 0, 365, { int: true }),
      points: num(`delivery.bands.${i}.points`, b?.points, 0, 100),
    })),
    laterPoints: d.laterPoints === undefined ? D.laterPoints : num("delivery.laterPoints", d.laterPoints, 0, 100),
    leadTimeBucketsDays: buckets.map((b, i) => num(`delivery.leadTimeBucketsDays.${i}`, b, 1, 999, { int: true })),
    minPosForItemMedian: d.minPosForItemMedian === undefined ? D.minPosForItemMedian : num("delivery.minPosForItemMedian", d.minPosForItemMedian, 1, 100, { int: true }),
  };
  if (bandRows.length === 0) bad("delivery.bands", "Give at least one band.");
  if (delivery.bands.some((b, i, a) => i > 0 && b.upToDaysLate <= a[i - 1].upToDaysLate)) bad("delivery.bands", "Days-late limits must go up row by row.");
  if (delivery.bands.some((b, i, a) => i > 0 && b.points > a[i - 1].points)) bad("delivery.bands", "A later delivery cannot give more points.");
  if (delivery.bands.length && delivery.laterPoints > delivery.bands[delivery.bands.length - 1].points) bad("delivery.laterPoints", "Later than the last band cannot give more points than it.");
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
    noBaseFullPoints: pr.noBaseFullPoints === undefined ? true : bool("price.noBaseFullPoints", pr.noBaseFullPoints),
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

  // Currency rates: a 3-letter code (not IDR), each once, and IDR for 1 unit above 0.
  const rateRows = p.currencyRates === undefined ? [] : Array.isArray(p.currencyRates) ? p.currencyRates : (bad("currencyRates", "The currency rates are not a list."), []);
  const seen = new Set<string>();
  const currencyRates: CurrencyRate[] = rateRows.map((r, i) => {
    const code = typeof r?.currency === "string" ? r.currency.trim().toUpperCase() : "";
    if (!/^[A-Z]{3}$/.test(code)) bad(`currencyRates.${i}.currency`, "Use the 3-letter currency code, for example USD.");
    else if (code === "IDR") bad(`currencyRates.${i}.currency`, "IDR needs no rate.");
    else if (seen.has(code)) bad(`currencyRates.${i}.currency`, `${code} is listed twice.`);
    seen.add(code);
    const idrPerUnit = num(`currencyRates.${i}.idrPerUnit`, r?.idrPerUnit, 0, 10_000_000);
    if (isNum(r?.idrPerUnit) && r.idrPerUnit <= 0) bad(`currencyRates.${i}.idrPerUnit`, "The rate must be above 0.");
    return { currency: code, idrPerUnit };
  });

  return { value: { weights, gradeBands, scope, currencyRates, delivery, quality, responsiveness, price, calendar }, problems };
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
