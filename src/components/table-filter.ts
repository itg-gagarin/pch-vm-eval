// The rules of the table column filters (user request 16 Dec 2026), kept apart from the screen
// so they can be tested: which filter a column gets, and whether a row passes it.
import type { ReactNode } from "react";

export type FilterValue = string | number | null | undefined;

/** What the filter rules need to know about a column (DataTable's Column has these too). */
export interface FilterColumn<T> {
  id: string;
  header: ReactNode;
  /** Value used to sort; leave out to make the column unsortable. */
  sort?: (row: T) => string | number | null;
  /**
   * What the column filter works on. Leave out to use the sort value. Return several values
   * for a row that belongs to several (for example a row with two flags). false: no filter.
   */
  filter?: false | ((row: T) => FilterValue | FilterValue[]);
  /** Force the kind of filter; otherwise it is chosen from the values. */
  filterKind?: "values" | "range" | "text";
  /** Plain name of the column for the filter chips, when the header is not plain text. */
  filterLabel?: string;
  /** Order of the values in a "values" filter (values not named come after, A-Z). */
  filterOrder?: string[];
}

/**
 * Score columns (22 Dec 2026): filter by how the score reads, so n/a can be picked too.
 * The cut-offs are the run's grade bands (good from grade B, watch from grade D), as on the pills.
 */
export const SCORE_NA = "n/a (no score)";
export function scoreBand(v: number | null | undefined, bands?: { B: number | null; D: number | null } | null): string {
  if (v === null || v === undefined) return SCORE_NA;
  const good = bands?.B ?? 80, watch = bands?.D ?? 60;
  const n = (x: number) => x.toLocaleString("id-ID");
  return v >= good ? `Good (${n(good)}+)` : v >= watch ? `Watch (${n(watch)} to below ${n(good)})` : `Poor (below ${n(watch)})`;
}
export function scoreBandOrder(bands?: { B: number | null; D: number | null } | null): string[] {
  return [scoreBand(100, bands), scoreBand(bands?.D ?? 60, bands), scoreBand(-1, bands), SCORE_NA];
}

export type ColFilter = { kind: "values"; picked: string[] } | { kind: "range"; min: string; max: string } | { kind: "text"; q: string };
export type Kind = ColFilter["kind"];

const MAX_VALUES = 40; // more distinct values than this → "contains" text filter
export const EMPTY = "(empty)";
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** The filter values of one row for one column, as plain strings ("(empty)" for blanks). */
export function valuesOf<T>(c: FilterColumn<T>, row: T): string[] {
  const get = c.filter || c.sort;
  if (!get) return [];
  const v = get(row);
  const list = Array.isArray(v) ? v : [v];
  const out = list.map((x) => (x === null || x === undefined || x === "" ? EMPTY : String(x)));
  return out.length ? out : [EMPTY];
}

/** Which filter fits a column, judged from its values. null: the column cannot be filtered. */
export function kindOf<T>(c: FilterColumn<T>, rows: T[]): Kind | null {
  if (c.filter === false || (!c.filter && !c.sort)) return null;
  if (c.filterKind) return c.filterKind;
  const get = c.filter || c.sort!;
  const seen = new Set<string>();
  let allNumbers = true, allDates = true, any = false;
  for (const r of rows) {
    const v = get(r);
    for (const x of Array.isArray(v) ? v : [v]) {
      if (x === null || x === undefined || x === "") continue;
      any = true;
      if (typeof x !== "number") allNumbers = false;
      if (typeof x !== "string" || !ISO_DATE.test(x)) allDates = false;
      seen.add(String(x));
    }
  }
  if (!any) return null;
  if (seen.size <= 1 && rows.length > 1) return null; // one value only: nothing to choose
  if (allNumbers && seen.size > 12) return "range";
  if (allDates && seen.size > 12) return "range";
  return seen.size <= MAX_VALUES ? "values" : "text";
}

export function matches<T>(c: FilterColumn<T>, f: ColFilter, row: T): boolean {
  const vals = valuesOf(c, row);
  if (f.kind === "values") return f.picked.length === 0 || vals.some((v) => f.picked.includes(v));
  if (f.kind === "text") {
    const q = f.q.trim().toLowerCase();
    return !q || vals.some((v) => v.toLowerCase().includes(q));
  }
  // range: numbers compare as numbers, dates (ISO text) as text
  return vals.some((v) => {
    if (v === EMPTY) return !f.min && !f.max;
    const num = Number(v);
    const isNum = v.trim() !== "" && !Number.isNaN(num) && !ISO_DATE.test(v);
    const lo = f.min.trim(), hi = f.max.trim();
    if (isNum) return (!lo || num >= Number(lo)) && (!hi || num <= Number(hi));
    return (!lo || v.slice(0, 10) >= lo) && (!hi || v.slice(0, 10) <= hi);
  });
}

export function isActive(f: ColFilter | undefined): boolean {
  if (!f) return false;
  if (f.kind === "values") return f.picked.length > 0;
  if (f.kind === "text") return f.q.trim() !== "";
  return f.min.trim() !== "" || f.max.trim() !== "";
}

/** Plain text of a header, for chips and labels. */
export function headerText<T>(c: FilterColumn<T>): string {
  if (c.filterLabel) return c.filterLabel;
  return typeof c.header === "string" ? c.header : c.id;
}

export function chipText(f: ColFilter): string {
  if (f.kind === "values") return f.picked.length <= 2 ? f.picked.join(", ") : `${f.picked.length} picked`;
  if (f.kind === "text") return `contains "${f.q.trim()}"`;
  if (f.min && f.max) return `${f.min} – ${f.max}`;
  return f.min ? `from ${f.min}` : `up to ${f.max}`;
}

