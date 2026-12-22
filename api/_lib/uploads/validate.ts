// Checks an uploaded file row by row (F-01; REQ-002) before anything is saved:
// missing columns, empty or badly written values, duplicates inside the file, and codes
// that are not in the database yet (codes come from SAP; the app never creates its own).
import type pg from "pg";
import { TEMPLATES, normalizeHeader, type Column, type DataType } from "./templates.js";
import { mergeRecords, type RawRecord } from "./raw.js";
import { defaultNumberFormat, parseCsv, parseDate, parseInteger, parseNumber, type Delimiter, type NumberFormat } from "./parse.js";

export type Value = string | number | null;
/** One clean row: column name -> value (text, whole number, plain decimal text, or yyyy-mm-dd). */
export type Row = Record<string, Value> & { rowNo: number };

export interface RowError {
  rowNo: number;
  column: string | null;
  message: string;
}

export interface CheckResult {
  dataType: DataType;
  delimiter: Delimiter;
  numberFormat: NumberFormat;
  /** Required columns not found in the header. If any, nothing in the file can be saved. */
  missingColumns: string[];
  /** Columns in the file the template does not use; they are not read. */
  ignoredColumns: string[];
  /** Optional columns the file has; an optional column the file lacks keeps the saved value. */
  presentColumns: string[];
  rowsTotal: number;
  /** Rows with no error: these are saved. */
  rows: Row[];
  /** Every problem found, in row order. A row may have several. */
  errors: RowError[];
  rowsError: number;
  /**
   * Values an optional column could not read (Release 1.1, A3): the row is saved with that value
   * empty, and the warning is listed. A required column that cannot be read is still an error.
   */
  warnings: RowError[];
  /** The original record of each clean row, by the row's key (A1); null when nothing was kept. */
  raw: Map<string, RawRecord> | null;
}

// SAP B1 writes document status as O / C (open / closed); a cancelled document is a separate flag.
const DOC_STATUS: Record<string, string> = { open: "Open", closed: "Closed", cancelled: "Cancelled", canceled: "Cancelled", o: "Open", c: "Closed" };
const LINE_STATUS: Record<string, string> = { open: "Open", closed: "Closed", o: "Open", c: "Closed" };

export async function checkFile(
  db: pg.ClientBase,
  dataType: DataType,
  content: string,
  numberFormat: NumberFormat | "auto",
  /** For a data source: the source records behind each data row of content, in order (row 2 = [0]). */
  sourceRows?: Record<string, string>[][],
): Promise<CheckResult> {
  const csv = parseCsv(content);
  const format = numberFormat === "auto" ? defaultNumberFormat(csv.delimiter) : numberFormat;
  const template = TEMPLATES[dataType];
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const result: CheckResult = {
    dataType, delimiter: csv.delimiter, numberFormat: format,
    missingColumns: [], ignoredColumns: [], presentColumns: [],
    rowsTotal: csv.records.length, rows: [], errors, rowsError: 0, warnings, raw: null,
  };

  // ---- 1. Header: every required column present, each column once ----
  const position = new Map<string, number>();
  csv.header.forEach((h, i) => {
    const name = normalizeHeader(h);
    if (!name) return;
    if (position.has(name)) errors.push({ rowNo: 1, column: name, message: `Column "${name}" appears twice in the header.` });
    else position.set(name, i);
  });
  const known = new Set(template.columns.map((c) => c.name));
  result.ignoredColumns = [...position.keys()].filter((n) => !known.has(n));
  result.missingColumns = template.columns.filter((c) => c.required && !position.has(c.name)).map((c) => c.name);
  result.presentColumns = template.columns.filter((c) => !c.required && position.has(c.name)).map((c) => c.name);
  if (result.missingColumns.length > 0 || errors.length > 0 || csv.records.length === 0) {
    for (const name of result.missingColumns) {
      errors.push({ rowNo: 1, column: name, message: `Required column "${name}" is missing from the header (row 1).` });
    }
    if (csv.records.length === 0 && errors.length === 0) errors.push({ rowNo: 1, column: null, message: "The file has no data rows under the header." });
    result.rowsError = result.rowsTotal;
    return result;
  }

  // ---- 2. Each cell: required values present and written correctly ----
  const parsed: Row[] = [];
  for (const rec of csv.records) {
    const row = { rowNo: rec.rowNo } as Row;
    if (rec.cells.length > csv.header.length) {
      errors.push({
        rowNo: rec.rowNo, column: null,
        message: `The row has ${rec.cells.length} cells but the header has ${csv.header.length}. A value probably contains the delimiter "${show(csv.delimiter)}" without quotes.`,
      });
    }
    for (const c of template.columns) {
      const i = position.get(c.name);
      const raw = i === undefined ? "" : (rec.cells[i] ?? "").trim();
      row[c.name] = readCell(c, raw, format, rec.rowNo, errors, warnings);
    }
    checkRowRules(dataType, row, errors);
    parsed.push(row);
  }

  // ---- 3. Across rows: duplicates and documents whose lines disagree ----
  checkDuplicates(dataType, parsed, errors);
  checkHeaders(dataType, parsed, errors);

  // ---- 4. Against the database: codes and documents that must already be loaded ----
  await checkAgainstDatabase(db, dataType, parsed, errors);

  errors.sort((a, b) => a.rowNo - b.rowNo);
  const bad = new Set(errors.map((e) => e.rowNo));
  result.rows = parsed.filter((r) => !bad.has(r.rowNo));
  result.rowsError = parsed.length - result.rows.length;
  warnings.sort((a, b) => a.rowNo - b.rowNo);

  // ---- 5. The original record of each clean row (A1): every field, not only the template's ----
  const cellsOf = new Map(csv.records.map((r) => [r.rowNo, r.cells]));
  result.raw = new Map();
  for (const row of result.rows) {
    const key = rowKey(dataType, row);
    const from = sourceRows
      ? sourceRows[row.rowNo - 2] ?? []
      : [Object.fromEntries(csv.header.map((h, i) => [h.trim(), (cellsOf.get(row.rowNo)?.[i] ?? "").trim()]))];
    const record = mergeRecords(from);
    const before = result.raw.get(key);
    // Two clean rows never share a key (duplicates are errors), except lead times for "all items".
    result.raw.set(key, before ? mergeRecords([flat(before), flat(record)]) : record);
  }
  return result;
}

function show(d: Delimiter): string {
  return d === "\t" ? "tab" : d;
}

/** The key of a row as text, e.g. "4500012345|0": the same fields as the duplicate check. */
export function rowKey(type: DataType, row: Row): string {
  return KEYS[type].map((k) => (row[k] === null ? "" : String(row[k]))).join("|");
}

/** A kept record with lists turned back into single text, to merge two of them again. */
function flat(r: RawRecord): Record<string, string> {
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.join(" | ") : v]));
}

function readCell(c: Column, raw: string, format: NumberFormat, rowNo: number, errors: RowError[], warnings: RowError[]): Value {
  if (raw === "") {
    if (c.required) errors.push({ rowNo, column: c.name, message: `"${c.name}" is empty.` });
    return null;
  }
  // An optional value that cannot be read is left empty with a warning; the row is still saved (A3).
  if (!c.required) {
    const into: RowError[] = [];
    const v = readCell({ ...c, required: true }, raw, format, rowNo, into, warnings);
    if (into.length > 0) warnings.push({ rowNo, column: c.name, message: `${into[0].message} The value is left empty; the rest of the row is saved.` });
    return into.length > 0 ? null : v;
  }
  const fmt = format === "id" ? "Indonesian (1.234,56)" : "English (1,234.56)";
  switch (c.kind) {
    case "text":
      return raw;
    case "int": {
      const v = parseInteger(raw, format);
      if (v === null) errors.push({ rowNo, column: c.name, message: `"${raw}" is not a whole number in ${fmt} format.` });
      return v;
    }
    case "number": {
      const v = parseNumber(raw, format);
      if (v === null) errors.push({ rowNo, column: c.name, message: `"${raw}" is not a number in ${fmt} format. Check the number format setting.` });
      return v;
    }
    case "date": {
      const v = parseDate(raw);
      if (v === null) errors.push({ rowNo, column: c.name, message: `"${raw}" is not a valid date. Use dd/mm/yyyy or yyyy-mm-dd.` });
      return v;
    }
  }
}

/** Rules for one row on its own: allowed values, ranges. */
function checkRowRules(type: DataType, row: Row, errors: RowError[]): void {
  const err = (column: string, message: string) => errors.push({ rowNo: row.rowNo, column, message });
  const num = (k: string) => (row[k] === null ? null : Number(row[k]));

  if (type === "po") {
    const s = row.doc_status;
    if (typeof s === "string") {
      const v = DOC_STATUS[s.toLowerCase()];
      if (v) row.doc_status = v;
      else err("doc_status", `"${s}" is not a PO status. Use Open, Closed or Cancelled.`);
    }
    const ls = row.line_status;
    if (typeof ls === "string") {
      const v = LINE_STATUS[ls.toLowerCase()];
      if (v) row.line_status = v;
      else err("line_status", `"${ls}" is not a line status. Use Open or Closed, or leave it empty.`);
    }
    if (typeof row.currency === "string") {
      row.currency = row.currency.toUpperCase();
      if (!/^[A-Z]{3}$/.test(row.currency)) err("currency", `"${row.currency}" is not a 3-letter currency code such as IDR or USD.`);
    }
    if ((num("qty") ?? 0) < 0) err("qty", "The quantity cannot be below 0.");
  }
  if (type === "grpo") {
    if ((num("qty") ?? 0) < 0) err("qty", "The quantity cannot be below 0.");
    if ((num("returned_qty") ?? 0) < 0) err("returned_qty", "The returned quantity cannot be below 0.");
    const q = num("qty"), r = num("returned_qty");
    if (q !== null && r !== null && r > q) err("returned_qty", "The returned quantity is more than the received quantity.");
    if (row.returned_qty === null) row.returned_qty = "0";
  }
  if (type === "supplier" && row.vendor_group_code === null && typeof row.vendor_group_name === "string") {
    // No SAP group code yet (SPEC Q-44): the SAP group name stands in, as since migration 0014.
    row.vendor_group_code = row.vendor_group_name;
  }
  if (type === "mrreg") {
    if ((num("qty_reg") ?? 0) < 0) err("qty_reg", "The registered quantity cannot be below 0.");
    if ((num("open_qty_reg") ?? 0) < 0) err("open_qty_reg", "The open quantity cannot be below 0.");
    const q = num("qty_reg"), o = num("open_qty_reg");
    if (q !== null && o !== null && o > q) err("open_qty_reg", "The open quantity is more than the registered quantity.");
  }
  if (type === "p1") {
    if ((num("qty") ?? 0) < 0) err("qty", "The quantity cannot be below 0.");
    if (row.reference === null) row.reference = "";
  }
  if (type === "po" || type === "grpo" || type === "mrreg" || type === "p1") {
    for (const k of ["line_no", "po_line_no", "sap_doc_entry"]) {
      if (k in row && typeof row[k] === "number" && (row[k] as number) < 0) err(k, `"${k}" cannot be below 0.`);
    }
  }
  if (type === "lead_time" && typeof row.lead_time_days === "number" && row.lead_time_days <= 0) {
    err("lead_time_days", "The lead time must be at least 1 day.");
  }
}

/** The fields that identify a row; the same key twice in one file is an error on every copy. */
export const KEYS: Record<DataType, string[]> = {
  supplier: ["vendor_code"],
  item: ["item_code"],
  po: ["po_no", "line_no"],
  mrreg: ["mrreg_no", "line_no"],
  grpo: ["grpo_no", "line_no"],
  p1: ["po_no", "po_line_no", "reference"],
  lead_time: ["vendor_code", "item_code", "valid_from"],
  holiday: ["date"],
};

function checkDuplicates(type: DataType, rows: Row[], errors: RowError[]): void {
  const seen = new Map<string, number[]>();
  for (const r of rows) {
    const parts = KEYS[type].map((k) => r[k]);
    // A key with a required part missing is already an error; item_code may be empty on purpose.
    if (parts.some((p, i) => p === null && !(type === "lead_time" && KEYS[type][i] === "item_code"))) continue;
    const key = JSON.stringify(parts);
    seen.set(key, [...(seen.get(key) ?? []), r.rowNo]);
  }
  const label = KEYS[type].join(" + ");
  for (const rowNos of seen.values()) {
    if (rowNos.length < 2) continue;
    for (const rowNo of rowNos) {
      const others = rowNos.filter((n) => n !== rowNo).join(", ");
      errors.push({ rowNo, column: KEYS[type][0], message: `Same ${label} as row ${others}. Keep one row per ${label}.` });
    }
  }
}

/** Fields of the document (PO, GRPO) or group that repeat on every line and must agree. */
const SHARED: Partial<Record<DataType, { by: string; label: string; fields: string[] }>> = {
  po: { by: "po_no", label: "PO", fields: ["po_date", "vendor_code", "currency", "doc_status", "sap_doc_entry", "etd_header"] },
  grpo: { by: "grpo_no", label: "GRPO", fields: ["grpo_date", "vendor_code", "sap_doc_entry", "status"] },
  mrreg: { by: "mrreg_no", label: "MRReg", fields: ["mrreg_date", "vendor_code", "sap_doc_entry"] },
  supplier: { by: "vendor_group_code", label: "Vendor group", fields: ["vendor_group_name"] },
};

function checkHeaders(type: DataType, rows: Row[], errors: RowError[]): void {
  const rule = SHARED[type];
  if (!rule) return;
  const groups = new Map<Value, Row[]>();
  for (const r of rows) {
    if (r[rule.by] === null) continue;
    groups.set(r[rule.by], [...(groups.get(r[rule.by]) ?? []), r]);
  }
  for (const [doc, lines] of groups) {
    const differ = rule.fields.filter((f) => new Set(lines.map((l) => l[f]).filter((v) => v !== null)).size > 1);
    if (differ.length === 0) continue;
    for (const l of lines) {
      errors.push({
        rowNo: l.rowNo, column: differ[0],
        message: `${rule.label} ${doc} has different ${differ.join(", ")} on its rows (${lines.map((x) => x.rowNo).join(", ")}). They must be the same on every row.`,
      });
    }
  }
  // The same SAP DocEntry on two different documents.
  if (type === "po" || type === "grpo" || type === "mrreg") {
    const owner = new Map<number, Set<Value>>();
    for (const r of rows) {
      if (typeof r.sap_doc_entry !== "number") continue;
      owner.set(r.sap_doc_entry, (owner.get(r.sap_doc_entry) ?? new Set()).add(r[rule.by]));
    }
    for (const r of rows) {
      const docs = typeof r.sap_doc_entry === "number" ? owner.get(r.sap_doc_entry) : undefined;
      if (docs && docs.size > 1) {
        errors.push({ rowNo: r.rowNo, column: "sap_doc_entry", message: `SAP DocEntry ${r.sap_doc_entry} is given for more than one ${rule.label} (${[...docs].join(", ")}).` });
      }
    }
  }
}

const distinct = (rows: Row[], k: string): string[] =>
  [...new Set(rows.map((r) => r[k]).filter((v): v is string => typeof v === "string"))];

async function existing(db: pg.ClientBase, table: "supplier" | "item", column: "vendor_code" | "item_code", codes: string[]): Promise<Set<string>> {
  if (codes.length === 0) return new Set();
  const r = await db.query(`select ${column} as code from ${table} where deleted_at is null and ${column} = any($1::text[])`, [codes]);
  return new Set(r.rows.map((x) => x.code as string));
}

async function checkAgainstDatabase(db: pg.ClientBase, type: DataType, rows: Row[], errors: RowError[]): Promise<void> {
  const unknown = async (table: "supplier" | "item", column: "vendor_code" | "item_code", what: string, loadFirst: string) => {
    const found = await existing(db, table, column, distinct(rows, column));
    for (const r of rows) {
      const code = r[column];
      if (typeof code === "string" && !found.has(code)) {
        errors.push({ rowNo: r.rowNo, column, message: `Unknown ${what} "${code}". Load it with the ${loadFirst} file first; the app never creates codes.` });
      }
    }
  };

  if (type === "po" || type === "grpo" || type === "lead_time" || type === "mrreg") await unknown("supplier", "vendor_code", "vendor code", "Suppliers");
  if (type === "po" || type === "lead_time" || type === "mrreg") await unknown("item", "item_code", "item code", "Items");

  if (type === "po" || type === "grpo" || type === "mrreg") {
    // A DocEntry already saved on another document. An MRReg keeps its DocEntry on each line.
    const table = type === "po" ? "purchase_order" : type === "grpo" ? "grpo" : "mrreg_line";
    const no = type === "po" ? "po_no" : type === "grpo" ? "grpo_no" : "mrreg_no";
    const what = type === "po" ? "PO" : type === "grpo" ? "GRPO" : "MRReg";
    const entries = [...new Set(rows.map((r) => r.sap_doc_entry).filter((v): v is number => typeof v === "number"))];
    if (entries.length > 0) {
      const r = await db.query(`select sap_doc_entry, ${no} as doc from ${table} where deleted_at is null and sap_doc_entry = any($1::int[])`, [entries]);
      const savedOn = new Map(r.rows.map((x) => [Number(x.sap_doc_entry), x.doc as string]));
      for (const row of rows) {
        const doc = typeof row.sap_doc_entry === "number" ? savedOn.get(row.sap_doc_entry) : undefined;
        if (doc !== undefined && doc !== row[no]) {
          errors.push({ rowNo: row.rowNo, column: "sap_doc_entry", message: `SAP DocEntry ${row.sap_doc_entry} is already saved for ${what} ${doc}.` });
        }
      }
    }
  }

  if (type === "grpo") {
    // The PO line each receipt line receives must be loaded, and belong to the same supplier.
    const poNos = distinct(rows, "po_no");
    const lines = new Map<string, string>();
    if (poNos.length > 0) {
      const r = await db.query(
        `select po.po_no, pl.line_no, s.vendor_code
           from po_line pl
           join purchase_order po on po.id = pl.purchase_order_id and po.deleted_at is null
           join supplier s on s.id = po.supplier_id
          where pl.deleted_at is null and po.po_no = any($1::text[])`,
        [poNos],
      );
      for (const x of r.rows) lines.set(`${x.po_no}|${x.line_no}`, x.vendor_code);
    }
    for (const row of rows) {
      if (typeof row.po_no !== "string" || typeof row.po_line_no !== "number") continue;
      const vendor = lines.get(`${row.po_no}|${row.po_line_no}`);
      if (vendor === undefined) {
        errors.push({ rowNo: row.rowNo, column: "po_line_no", message: `PO ${row.po_no} line ${row.po_line_no} is not loaded. Load the PO lines file first.` });
      } else if (typeof row.vendor_code === "string" && vendor !== row.vendor_code) {
        errors.push({ rowNo: row.rowNo, column: "vendor_code", message: `PO ${row.po_no} belongs to supplier ${vendor}, not ${row.vendor_code}.` });
      }
    }
  }
}
