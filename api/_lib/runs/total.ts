// Total, grade and action (F-08; REQ-016, SPEC 3.8 and 3.9). Pure functions: no database here.
//
// Interim readings (docs/SPEC.md Q-38, to confirm with the owner):
//   * Total = Σ(score × weight) ÷ Σ(weights of the scores that have data) (SPEC 3.8). A score that is
//     n/a leaves its weight out; with no score at all there is no total.
//   * A supplier gets a grade whenever it has a total, as the Excel prototype does. OPEN-3 (grade only
//     when Delivery has data) is still open.
//   * Action text by grade from SPEC 3.9; in the trial round grade E gets an improvement letter only.
import type { Metric, Parameters } from "../settings/parameters.js";

export type Grade = "A" | "B" | "C" | "D" | "E";
export type Scores = Record<Metric, number | null>;

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function totalScore(scores: Scores, weights: Parameters["weights"]): number | null {
  let sum = 0, w = 0;
  for (const m of Object.keys(weights) as Metric[]) {
    const v = scores[m];
    if (v === null || v === undefined || weights[m] <= 0) continue;
    sum += v * weights[m];
    w += weights[m];
  }
  return w > 0 ? round4(sum / w) : null;
}

/** Grade from the bands: at or above A's minimum is A, ..., below D's minimum is E. */
export function gradeFor(total: number | null, bands: Parameters["gradeBands"]): Grade | null {
  if (total === null) return null;
  for (const g of ["A", "B", "C", "D"] as const) {
    const min = bands[g];
    if (min !== null && total >= min - 1e-9) return g;
  }
  return "E";
}

export const ACTIONS: Record<Grade, string> = {
  A: "Keep and improve",
  B: "Keep and improve",
  C: "Written warning and corrective action; target grade B",
  D: "Written warning and corrective action; target grade C",
  E: "Recommend removal",
};
export const TRIAL_E_ACTION = "Improvement letter (trial round)";

export function actionFor(grade: Grade | null, trialRound: boolean): string | null {
  if (grade === null) return null;
  if (grade === "E" && trialRound) return TRIAL_E_ACTION;
  return ACTIONS[grade];
}
