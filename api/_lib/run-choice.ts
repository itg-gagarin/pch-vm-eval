// Which run a screen opens for a period (Release 1.1 slice 13, improvement list C2): the final run
// first (the highest final version), else the newest version in any other state, shown as Draft.
// The Dashboard, the PCH report and Runs and review all use this one rule, so they open the same run.
// No server-only imports: the screens use it too.

export interface RunChoiceItem { status: string; version: number }

export function pickRun<T extends RunChoiceItem>(runs: T[]): T | undefined {
  const byVersion = [...runs].sort((a, b) => b.version - a.version);
  return byVersion.find((r) => r.status === "locked") ?? byVersion[0];
}

/**
 * The period a screen opens on when none is asked for: the newest period (by first day) that has a
 * run this person may see; without any run, the newest period. Periods come newest first.
 */
export function defaultPeriod<P extends { id: number }>(periods: P[], runs: { periodId: number }[]): P | undefined {
  return periods.find((p) => runs.some((r) => r.periodId === p.id)) ?? periods[0];
}
