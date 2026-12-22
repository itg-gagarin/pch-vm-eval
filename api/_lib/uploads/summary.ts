// Upload preview summaries (Release 1.1 slice 19; improvement list D2, D4, D6):
//   * problems grouped by column and message, biggest group first, with a few row numbers each, so
//     4,000 errors read as "mrreg_no is empty: 4,004 rows" instead of a long list;
//   * totals of the clean rows (rows, documents, quantities and amounts, date range) to hold against
//     the same figures in SAP before saving.
import type { RowError } from "./validate.js";
import { TEMPLATES, type DataType } from "./templates.js";

export interface ProblemGroup { column: string | null; message: string; count: number; rows: number[] }

/** A message with its values taken out, so the same problem on many rows groups together. */
export function problemPattern(message: string): string {
  return message
    .replace(/"[^"]*"/g, "\"…\"")                // quoted values
    .replace(/\b(PO|GRPO|MRReg|line|row)\s+[\w./-]*\d[\w./-]*/gi, "$1 …") // document numbers
    .replace(/\b\d[\d.,/-]*\b/g, "…");          // other numbers and dates
}

export function groupProblems(errors: RowError[], sampleRows = 5): ProblemGroup[] {
  const groups = new Map<string, ProblemGroup>();
  for (const e of errors) {
    const message = problemPattern(e.message);
    const key = `${e.column ?? ""}\u0000${message}`;
    const g = groups.get(key) ?? { column: e.column, message, count: 0, rows: [] };
    g.count++;
    if (g.rows.length < sampleRows) g.rows.push(e.rowNo);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || (a.column ?? "").localeCompare(b.column ?? ""));
}

/** The document number of each kind: the count of distinct values is a figure SAP also shows. */
const DOC_COLUMN: Partial<Record<DataType, string>> = {
  supplier: "vendor_code", item: "item_code", po: "po_no", mrreg: "mrreg_no", grpo: "grpo_no", p1: "po_no",
};

export interface FileTotals {
  rows: number;
  documents: { column: string; distinct: number } | null;
  sums: { column: string; total: number; byCurrency?: Record<string, number> }[];
  dates: { column: string; from: string | null; to: string | null }[];
}

/** Totals of the clean rows, by the template's column types. Amounts in a document currency are split by currency. */
export function fileTotals(type: DataType, rows: Record<string, unknown>[]): FileTotals {
  const cols = TEMPLATES[type].columns;
  const doc = DOC_COLUMN[type];
  const sums: FileTotals["sums"] = [];
  for (const c of cols.filter((x) => x.kind === "number")) {
    let total = 0, any = false;
    const byCurrency: Record<string, number> = {};
    for (const r of rows) {
      // Numbers are kept as exact text ("12500000.00") after the check.
      const v = typeof r[c.name] === "number" ? (r[c.name] as number) : typeof r[c.name] === "string" && r[c.name] !== "" ? Number(r[c.name]) : NaN;
      if (!Number.isFinite(v)) continue;
      any = true; total += v;
      if (c.name === "line_total" && typeof r.currency === "string") byCurrency[r.currency] = (byCurrency[r.currency] ?? 0) + v;
    }
    if (!any) continue;
    const round = (n: number) => Math.round(n * 100) / 100;
    sums.push({ column: c.name, total: round(total), ...(Object.keys(byCurrency).length > 1 ? { byCurrency: Object.fromEntries(Object.entries(byCurrency).map(([k, v]) => [k, round(v)])) } : {}) });
  }
  const dates: FileTotals["dates"] = [];
  for (const c of cols.filter((x) => x.kind === "date")) {
    let from: string | null = null, to: string | null = null;
    for (const r of rows) {
      const v = r[c.name];
      if (typeof v !== "string" || !v) continue;
      if (from === null || v < from) from = v;
      if (to === null || v > to) to = v;
    }
    if (from !== null) dates.push({ column: c.name, from, to });
  }
  return {
    rows: rows.length,
    documents: doc ? { column: doc, distinct: new Set(rows.map((r) => r[doc]).filter((v) => v !== null && v !== undefined)).size } : null,
    sums,
    dates,
  };
}
