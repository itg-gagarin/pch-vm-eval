import { describe, expect, it } from "vitest";
import { defaultPeriod, pickRun } from "../api/_lib/run-choice";

// Release 1.1 slice 13 (improvement list C2): one rule for which run a screen opens.
describe("run choice", () => {
  it("the final run first (highest final version), else the newest version", () => {
    expect(pickRun([{ version: 3, status: "draft" }, { version: 2, status: "locked" }, { version: 1, status: "locked" }])?.version).toBe(2);
    expect(pickRun([{ version: 1, status: "draft" }, { version: 2, status: "submitted" }])?.version).toBe(2);
    expect(pickRun([])).toBeUndefined();
  });
  it("the default period is the newest one with a run; without runs, the newest", () => {
    const periods = [{ id: 3 }, { id: 2 }, { id: 1 }];
    expect(defaultPeriod(periods, [{ periodId: 2 }, { periodId: 1 }])?.id).toBe(2);
    expect(defaultPeriod(periods, [])?.id).toBe(3);
    expect(defaultPeriod([], [])).toBeUndefined();
  });
});
