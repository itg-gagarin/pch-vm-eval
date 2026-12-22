// Field mapping for data sources (migration 0012): which field of the other system's records fills
// which column of an upload template (api/_lib/uploads/templates.ts). The mapped records become
// the same CSV text an upload would carry, so they go through the very same checks, preview and
// save as a file: one set of rules, whatever the channel.
//
// A column is filled from a field ({ field: "Vendor Code" }) or with one fixed value for every row
// ({ fixed: "IDR" }), for a feed that lacks it. Columns left out stay empty.
import { createHash } from "node:crypto";
import { HttpError } from "../http.js";
import { TEMPLATES, type DataType } from "../uploads/templates.js";
import type { SourceRow } from "./fetch.js";
import { isPersonalField } from "../uploads/raw.js";
import { KEYS } from "../uploads/validate.js";

export type ColumnSource = { field: string } | { fixed: string };
export type Mapping = Record<string, ColumnSource>;

/** Checks a mapping sent by the screen; throws a 400 that names the bad column. */
export function checkMapping(type: DataType, raw: unknown): Mapping {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new HttpError(400, "The field mapping is missing.");
  const columns = new Set(TEMPLATES[type].columns.map((c) => c.name));
  const out: Mapping = {};
  for (const [col, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!columns.has(col)) throw new HttpError(400, `"${col}" is not a column of ${TEMPLATES[type].label}.`);
    if (v === null || v === undefined || v === "") continue;
    const src = v as Record<string, unknown>;
    if (typeof src.field === "string" && src.field.length > 0 && src.field.length <= 200) out[col] = { field: src.field };
    else if (typeof src.fixed === "string" && src.fixed.trim().length > 0 && src.fixed.length <= 200) out[col] = { fixed: src.fixed.trim() };
    else throw new HttpError(400, `Column "${col}": choose a field, or type a fixed value (up to 200 characters).`);
  }
  return out;
}

/** "2026-01-31T00:00:00.000Z" and "2026-01-31 00:00:00" become 2026-01-31; other times are left for the checks to refuse. */
function cleanDate(v: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[T ]00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/.exec(v.trim());
  return m ? m[1] : v;
}

const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;

export interface MappedFile {
  content: string;
  /** Fingerprint of the rows as a set, so the same data fetched in another order still matches. */
  sha256: string;
  recordsIn: number;
  repeatsMerged: number;
  emptySkipped: number;
  /** Mapped fields the feed did not have at all (probably renamed in the other system). */
  missingFields: string[];
  /** The source records behind each data row of content, in order (kept as original records, A1). */
  sourceRows: SourceRow[][];
  /** Feed fields no column uses: kept only in the original record (Release 1.1, D1). */
  unmappedFields: string[];
  /** Feed fields with personal data: not kept at all (SPEC Q-49). */
  personalFields: string[];
}

/**
 * Builds the CSV text for one template. Records that map to the very same values are merged into
 * one row (a PO-line feed repeats each supplier on every line); records that map to nothing are
 * skipped. Rows keep the feed's order.
 */
export function toCsv(type: DataType, fields: string[], rows: SourceRow[], mapping: Mapping, numberFormat: "en" | "id"): MappedFile {
  const columns = TEMPLATES[type].columns.filter((c) => mapping[c.name]);
  const known = new Set(fields);
  const missingFields = [...new Set(columns.map((c) => mapping[c.name]).flatMap((s) => ("field" in s && !known.has(s.field) ? [s.field] : [])))];
  const lines: string[] = [];
  const sourceRows: SourceRow[][] = [];
  // Key columns mapped to a feed field (a fixed value never makes a key empty).
  const keyIndex = columns.flatMap((c, i) => (KEYS[type].includes(c.name) && "field" in mapping[c.name] ? [i] : []));
  const seen = new Map<string, number>();
  let repeatsMerged = 0, emptySkipped = 0;
  for (const r of rows) {
    const values = columns.map((c) => {
      const s = mapping[c.name];
      const v = "fixed" in s ? s.fixed : (r[s.field] ?? "");
      return c.kind === "date" ? cleanDate(v) : v;
    });
    if (values.every((v, i) => v.trim() === "" || "fixed" in mapping[columns[i].name])) { emptySkipped++; continue; }
    // A flat export repeats each PO line with its MRReg and GRPO columns empty when nothing arrived
    // yet: a record with every key column empty is not a row of this kind, so it is skipped, not an error.
    if (keyIndex.length > 0 && keyIndex.every((i) => values[i].trim() === "")) { emptySkipped++; continue; }
    const line = values.map(quote).join(",");
    const at = seen.get(line);
    if (at !== undefined) { repeatsMerged++; sourceRows[at].push(r); continue; }
    seen.set(line, lines.length);
    lines.push(line);
    sourceRows.push([r]);
  }
  const used = new Set(columns.map((c) => mapping[c.name]).flatMap((s) => ("field" in s ? [s.field] : [])));
  const personalFields = fields.filter(isPersonalField);
  const unmappedFields = fields.filter((f) => !used.has(f) && !isPersonalField(f));
  const header = columns.map((c) => c.name).join(",");
  const sha256 = createHash("sha256").update(`${type}\n${numberFormat}\n${header}\n${[...lines].sort().join("\n")}`).digest("hex");
  return { content: [header, ...lines].join("\r\n") + "\r\n", sha256, recordsIn: rows.length, repeatsMerged, emptySkipped, missingFields, sourceRows, unmappedFields, personalFields };
}

/**
 * A first guess at the mapping from field names: "Vendor Code" fills vendor_code, and so on.
 * No guess at all for a template when fewer than half its required columns are found: a PO-line
 * feed should not look like a holiday list because it has a "Vendor Name".
 */
export function guessMapping(type: DataType, fields: string[]): Mapping {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const byNorm = new Map(fields.map((f) => [norm(f), f]));
  const out: Mapping = {};
  for (const c of TEMPLATES[type].columns) {
    const names = SYNONYMS[`${type}.${c.name}`] ?? SYNONYMS[c.name] ?? [];
    const f = byNorm.get(norm(c.name)) ?? names.map((s) => byNorm.get(norm(s))).find(Boolean);
    if (f) out[c.name] = { field: f };
  }
  const required = TEMPLATES[type].columns.filter((c) => c.required);
  const found = required.filter((c) => out[c.name]).length;
  // Small templates (P1: PO number and ATD) need every required column, so a SAP feed with a
  // "PO No." alone is not taken for Spreadsheet P1.
  return (required.length <= 2 ? found === required.length : found * 2 >= required.length) ? out : {};
}

/** SAP and n8n field names seen for each template column (B1 names and the MRReg feed's names); "type.column" for one template only. */
const SYNONYMS: Record<string, string[]> = {
  vendor_code: ["Vendor Code", "CardCode", "Supplier Code"],
  "supplier.name": ["Vendor Name", "CardName", "Supplier Name"],
  item_code: ["Item No.", "Item No", "ItemCode", "Item Code"],
  description: ["Item Description", "Dscription", "ItemName"],
  item_group: ["Item Group", "ItmsGrpNam"],
  inventory_uom: ["InvntryUom", "Inventory UoM"],
  po_no: ["PO No.", "PO No", "PO Number", "DocNum"],
  po_date: ["PO Date", "DocDate"],
  qty: ["Quantity", "Qty"],
  uom: ["UoM", "UomCode", "unitMsr"],
  line_total: ["Line Total", "LineTotal", "Total"],
  currency: ["Currency", "DocCur"],
  required_date: ["Required Date", "ShipDate", "Del. Date"],
  grpo_no: ["GRPO No.", "GRPO No", "GRPO Number"],
  grpo_date: ["GRPO Date"],
  po_line_no: ["PO Line", "PO Line No.", "BaseLine"],
  // The MRReg feed (SPEC Q-43). Its DocNum is the MRReg number, so the PO number is only "PO No.".
  "mrreg.mrreg_no": ["No. MRReg", "MRReg No.", "MRReg No", "MRReg Number"],
  "mrreg.line_no": ["MRReg Line", "MRReg Line No."],
  "mrreg.sap_doc_entry": ["MRReg Entry"],
  "mrreg.po_no": ["PO No.", "PO No", "PO Number"],
  // The SAP export of 22 Dec 2026 (one flat sheet: PO line, MRReg, GRPO). "ATA (MRReg)" equals the
  // MRReg Registration Date on every row of that export, so it is the arrival date (SPEC Q-53).
  "mrreg.mrreg_date": ["ATA (MRReg)", "Registration Date", "MRReg Date", "Reg Date"],
  "mrreg.status": ["MRReg Status"],
  "mrreg.uom": ["MRReg UoM"],
  "mrreg.item_code": ["MRReg Item No.", "Item No."],
  "po.line_no": ["PO Line No.", "LineNum"],
  "po.qty": ["PO Qty", "Quantity", "Qty"],
  "po.uom": ["PO UoM", "UoM", "UomCode"],
  "po.currency": ["PO Currency", "Currency", "DocCur"],
  "po.required_date": ["PO Line Delivery Date", "Required Date", "ShipDate", "Del. Date"],
  doc_status: ["PO Status", "DocStatus"],
  line_status: ["PO Line Status", "LineStatus"],
  eta: ["ETA PO (line)", "ETA"],
  etd: ["ETD PO (line)", "ETD"],
  etd_header: ["ETD PO (header)"],
  pr_no: ["PR No.", "PR No"],
  pr_date: ["PR Date"],
  pr_required_date: ["PR Required Date"],
  line_total_idr: ["PO Line Total (LC)", "Line Total (LC)"],
  "grpo.line_no": ["GRPO Line"],
  "grpo.qty": ["GRPO Qty"],
  "grpo.status": ["GRPO Status"],
  "grpo.mrreg_no": ["MRReg No. on GRPO"],
  "grpo.po_line_no": ["PO Line No.", "PO Line", "BaseLine"],
  "mrreg.po_line_no": ["PO Line No.", "PO Line"],
  "supplier.vendor_group_name": ["Vendor Group", "GroupName"],
  "item.description": ["Item Name", "Item Description", "Dscription", "ItemName"],
  // Spreadsheet P1 (interim names until the owner sends the sheet, SPEC Q-48).
  atd: ["ATD", "ATD (P1)", "Actual Time of Departure", "Actual Departure"],
  reference: ["B/L No.", "BL No", "Bill of Lading", "Shipment No.", "Shipment No", "Reference"],
  "p1.po_line_no": ["PO Line No.", "PO Line"],
  "p1.qty": ["Qty Shipped", "Shipped Qty", "Qty"],
  qty_reg: ["Qty Reg", "Registered Qty"],
  open_qty_reg: ["Open Qty Reg", "Open Qty"],
};
