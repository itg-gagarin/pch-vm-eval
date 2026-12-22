import { describe, expect, it } from "vitest";
import { SCORE_NA, kindOf, matches, scoreBand, scoreBandOrder, type FilterColumn } from "../src/components/table-filter";

// The table column filters (user request 16 Dec 2026): which filter a column offers, and which rows pass.
interface Row { name: string; grade: string | null; total: number; date: string; flags: string[] }
const rows: Row[] = Array.from({ length: 50 }, (_, i) => ({
  name: `PT Supplier ${i}`, grade: i % 5 === 4 ? null : "ABCD"[i % 5]!, total: i * 2, date: `2026-0${(i % 6) + 1}-1${i % 9}`, flags: i % 2 ? ["Open flag", "Excluded"] : [],
}));
const col = (c: Partial<FilterColumn<Row>>): FilterColumn<Row> => ({ id: "x", header: "X", ...c });

describe("table column filters", () => {
  it("a short list of words gets a tick list; many numbers or dates a range; long free text 'contains'", () => {
    expect(kindOf(col({ sort: (r) => r.grade }), rows)).toBe("values");
    expect(kindOf(col({ sort: (r) => r.total }), rows)).toBe("range");
    expect(kindOf(col({ sort: (r) => r.date }), rows)).toBe("range");
    expect(kindOf(col({ sort: (r) => r.name }), rows)).toBe("text");
  });

  it("no filter when there is nothing to choose: no value, one value only, or switched off", () => {
    expect(kindOf(col({}), rows)).toBeNull();
    expect(kindOf(col({ sort: () => "same" }), rows)).toBeNull();
    expect(kindOf(col({ sort: (r) => r.grade, filter: false }), rows)).toBeNull();
  });

  it("ticks inside one column mean any of them; an empty value can be picked as (empty)", () => {
    const c = col({ sort: (r) => r.grade });
    expect(rows.filter((r) => matches(c, { kind: "values", picked: ["A", "B"] }, r))).toHaveLength(20);
    expect(rows.filter((r) => matches(c, { kind: "values", picked: ["(empty)"] }, r))).toHaveLength(10);
  });

  it("a row with several values (two flags) passes when any of them is picked", () => {
    const c = col({ filter: (r) => r.flags.length ? r.flags : "Nothing to review" });
    expect(rows.filter((r) => matches(c, { kind: "values", picked: ["Excluded"] }, r))).toHaveLength(25);
    expect(rows.filter((r) => matches(c, { kind: "values", picked: ["Nothing to review"] }, r))).toHaveLength(25);
  });

  it("ranges include both ends, for numbers and for dates", () => {
    const n = col({ sort: (r) => r.total });
    expect(rows.filter((r) => matches(n, { kind: "range", min: "10", max: "20" }, r)).map((r) => r.total)).toEqual([10, 12, 14, 16, 18, 20]);
    const d = col({ sort: (r) => r.date });
    expect(rows.filter((r) => matches(d, { kind: "range", min: "2026-06-01", max: "" }, r)).every((r) => r.date >= "2026-06-01")).toBe(true);
  });

  it("'contains' ignores upper and lower case", () => {
    const c = col({ sort: (r) => r.name });
    expect(rows.filter((r) => matches(c, { kind: "text", q: "supplier 4" }, r)).map((r) => r.name)).toEqual(["PT Supplier 4", ...Array.from({ length: 10 }, (_, i) => `PT Supplier ${40 + i}`)]);
  });

  it("score columns (22 Dec 2026): filter by band from the run's grade bands, n/a can be picked", () => {
    const bands = { B: 80, D: 60 };
    expect([100, 80, 79.9, 60, 59.9, null].map((v) => scoreBand(v, bands))).toEqual([
      "Good (80+)", "Good (80+)", "Watch (60 to below 80)", "Watch (60 to below 80)", "Poor (below 60)", SCORE_NA]);
    expect(scoreBand(75, { B: 70, D: 50 })).toBe("Good (70+)");
    expect(scoreBandOrder(bands)).toEqual(["Good (80+)", "Watch (60 to below 80)", "Poor (below 60)", SCORE_NA]);
    const price = [100, null, 60, null, 33.3];
    const c: FilterColumn<number | null> = { id: "p", header: "Price", sort: (v) => v, filter: (v) => scoreBand(v, bands), filterKind: "values" };
    expect(kindOf(c, price)).toBe("values");
    expect(price.filter((v) => matches(c, { kind: "values", picked: [SCORE_NA] }, v))).toEqual([null, null]);
    expect(price.filter((v) => matches(c, { kind: "values", picked: ["Good (80+)", "Poor (below 60)"] }, v))).toEqual([100, 33.3]);
  });
});
