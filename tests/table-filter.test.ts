import { describe, expect, it } from "vitest";
import { kindOf, matches, type FilterColumn } from "../src/components/table-filter";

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
});
