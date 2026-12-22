// Upload templates (F-01; REQ-001 to REQ-004): one CSV layout per data type.
// Shared by the API (to check files) and the Upload screen (help text, template download).
//
// The column names are this app's own, chosen so a user can map a SAP export onto them.
// They still need confirming with the key user against real SAP B1 exports (docs/SPEC.md Q-20).
// Change them here only: the checks, the screen and the template download all read this file.

export const DATA_TYPES = ["supplier", "item", "po", "mrreg", "grpo", "p1", "lead_time", "holiday"] as const;
export type DataType = (typeof DATA_TYPES)[number];

export function isDataType(v: unknown): v is DataType {
  return typeof v === "string" && (DATA_TYPES as readonly string[]).includes(v);
}

/** text: any text. int: whole number. number: decimal number. date: a calendar date. */
export type ColumnKind = "text" | "int" | "number" | "date";

export interface Column {
  name: string;
  required: boolean;
  kind: ColumnKind;
  help: string;
  example: string;
}

export interface Template {
  label: string;
  /** Load order and what the file replaces, in plain words. */
  help: string;
  columns: Column[];
}

const col = (name: string, required: boolean, kind: ColumnKind, help: string, example: string): Column => ({
  name, required, kind, help, example,
});

export const TEMPLATES: Record<DataType, Template> = {
  supplier: {
    label: "Suppliers",
    help: "Load first. One row per supplier. Codes come from SAP; the app never creates its own codes.",
    columns: [
      col("vendor_code", true, "text", "SAP vendor code (CardCode)", "V00123"),
      col("name", true, "text", "Supplier name", "PT Contoh Abadi"),
      col("vendor_group_code", false, "text", "SAP vendor group code. Empty: the group name stands in until SAP sends the code (SPEC Q-44)", "101"),
      col("vendor_group_name", true, "text", "SAP vendor group name. A name with \"Import\" makes the group Import, otherwise Local.", "Raw Material Import"),
    ],
  },
  item: {
    label: "Items",
    help: "Load before PO lines. One row per item.",
    columns: [
      col("item_code", true, "text", "SAP item code (ItemCode)", "RM-0001"),
      col("description", true, "text", "Item description", "Resin A 25 kg"),
      col("inventory_uom", false, "text", "Inventory unit of measure", "KG"),
      col("item_group", false, "text", "SAP item group", "Resin"),
    ],
  },
  po: {
    label: "PO lines",
    help: "Load after suppliers and items. One row per PO line; the PO's own fields repeat on each of its lines and must agree.",
    columns: [
      col("po_no", true, "text", "PO number (SAP DocNum)", "4500012345"),
      col("line_no", true, "int", "Line number in the PO (SAP LineNum, may start at 0)", "0"),
      col("po_date", true, "date", "PO date", "05/01/2026"),
      col("vendor_code", true, "text", "Supplier's SAP vendor code; must already be loaded", "V00123"),
      col("item_code", true, "text", "SAP item code; must already be loaded", "RM-0001"),
      col("qty", true, "number", "Ordered quantity", "1.000"),
      col("uom", true, "text", "Unit of measure of the line", "KG"),
      col("line_total", true, "number", "Line amount in the PO currency", "12.500.000,00"),
      col("currency", true, "text", "PO currency, 3 letters", "IDR"),
      col("doc_status", true, "text", "PO status: Open, Closed or Cancelled", "Open"),
      col("line_status", false, "text", "Line status: Open or Closed", "Closed"),
      col("required_date", false, "date", "Delivery date asked on the line", "20/01/2026"),
      col("sap_doc_entry", false, "int", "SAP DocEntry of the PO, if the export has it", "10234"),
      // Release 1.1 (22 Dec 2026): the dates of the new Delivery rule and the PR behind the line.
      col("eta", false, "date", "ETA on the PO line (SAP). The first and the latest value are both kept", "25/01/2026"),
      col("etd", false, "date", "ETD on the PO line (SAP). The first and the latest value are both kept", "10/01/2026"),
      col("etd_header", false, "date", "ETD on the PO header (SAP), used when the line has none", "10/01/2026"),
      col("pr_no", false, "text", "Purchase request number behind the line", "PR-2026-0012"),
      col("pr_date", false, "date", "Purchase request date", "02/01/2026"),
      col("pr_required_date", false, "date", "Date required on the purchase request", "20/01/2026"),
      col("line_total_idr", false, "number", "Line amount in IDR as SAP gives it (PO Line Total (LC))", "12.500.000,00"),
    ],
  },
  mrreg: {
    label: "MRReg lines",
    help: "Material receipt registration (goods registered on arrival, before the GRPO). Load after suppliers and items. One row per MRReg line; the MRReg's own fields repeat on each of its lines and must agree. What the scoring does with MRReg is still open (SPEC Q-43): for now it is kept and shown only.",
    columns: [
      col("mrreg_no", true, "text", "MRReg number (No. MRReg)", "MR-2026-00123"),
      col("line_no", true, "int", "Line number in the MRReg (MRReg Line)", "0"),
      col("vendor_code", true, "text", "Supplier's SAP vendor code; must already be loaded", "V00123"),
      col("item_code", true, "text", "SAP item code (Item No.); must already be loaded", "RM-0001"),
      col("qty_reg", true, "number", "Registered quantity (Qty Reg)", "400"),
      col("open_qty_reg", false, "number", "Registered quantity not yet received by a GRPO (Open Qty Reg)", "0"),
      col("mrreg_date", false, "date", "Registration date", "17/01/2026"),
      col("po_no", false, "text", "PO number on the MRReg (PO No.); the PO need not be loaded", "4500012345"),
      col("po_line_no", false, "int", "PO line number, if the export has it", "0"),
      col("uom", false, "text", "Unit of measure", "KG"),
      col("sap_doc_entry", false, "int", "SAP DocEntry of the MRReg (MRReg Entry)", "30567"),
      col("status", false, "text", "MRReg status in SAP (a cancelled MRReg is left out of scoring)", "CLOSED"),
    ],
  },
  grpo: {
    label: "GRPO receipts",
    help: "Load after the PO lines they receive. One row per receipt line.",
    columns: [
      col("grpo_no", true, "text", "GRPO number (SAP DocNum)", "5000001234"),
      col("line_no", true, "int", "Line number in the GRPO", "0"),
      col("grpo_date", true, "date", "Receipt date", "18/01/2026"),
      col("vendor_code", true, "text", "Supplier's SAP vendor code; must match the PO's supplier", "V00123"),
      col("po_no", true, "text", "PO number this line receives; must already be loaded", "4500012345"),
      col("po_line_no", true, "int", "PO line number this line receives", "0"),
      col("qty", true, "number", "Received quantity", "400"),
      col("returned_qty", false, "number", "Quantity returned to the supplier (empty = 0)", "0"),
      col("sap_doc_entry", false, "int", "SAP DocEntry of the GRPO, if the export has it", "20456"),
      col("status", false, "text", "GRPO status in SAP (a cancelled GRPO is left out of scoring)", "C"),
      col("mrreg_no", false, "text", "MRReg number named on the GRPO line (MRReg No. on GRPO)", "MR-2026-00123"),
    ],
  },
  p1: {
    label: "Spreadsheet P1 (ATD, Import)",
    help: "The actual time of departure (ATD) of Import shipments, kept in Spreadsheet P1 (not in SAP). Load after the PO lines. One row per PO line and shipment; leave the PO line empty when the ATD is for the whole PO. The columns are provisional until the owner confirms the real sheet (SPEC Q-48).",
    columns: [
      col("po_no", true, "text", "PO number (SAP DocNum); the PO need not be loaded yet, it is linked when it is", "4500012345"),
      col("atd", true, "date", "Actual time of departure", "12/01/2026"),
      col("po_line_no", false, "int", "PO line number; empty = every line of the PO", "0"),
      col("reference", false, "text", "B/L or shipment number, to tell several shipments of one PO line apart", "BL-2026-0042"),
      col("qty", false, "number", "Quantity shipped", "400"),
      col("vendor_code", false, "text", "Supplier's SAP vendor code, if the sheet has it", "V00123"),
    ],
  },
  lead_time: {
    label: "Lead times",
    help: "Load after suppliers and items. Leave item_code empty for a lead time that covers all the supplier's items.",
    columns: [
      col("vendor_code", true, "text", "Supplier's SAP vendor code", "V00123"),
      col("item_code", false, "text", "SAP item code, or empty for all items", "RM-0001"),
      col("lead_time_days", true, "int", "Agreed lead time in days, more than 0", "14"),
      col("valid_from", true, "date", "First day this lead time applies", "01/01/2026"),
    ],
  },
  holiday: {
    label: "Holidays",
    help: "Public and company holidays, used to count working days. Load any time.",
    columns: [
      col("date", true, "date", "Holiday date", "01/01/2026"),
      col("name", true, "text", "Holiday name", "Tahun Baru"),
    ],
  },
};

/** The order the screen suggests, because later files look up codes from earlier ones. */
export const LOAD_ORDER: DataType[] = ["supplier", "item", "po", "mrreg", "grpo", "p1", "lead_time", "holiday"];

/** Biggest file accepted, in characters. Vercel refuses request bodies above about 4.5 MB. */
export const MAX_FILE_CHARS = 4_000_000;
/**
 * Data sources are fetched by the server, so the browser's 4.5 MB request limit does not apply. The
 * SAP export of 22 Dec 2026 maps to 6.6 MB of PO lines and 4.7 MB of MRReg lines for one year;
 * 24 MB leaves room for about three years. The fetch itself is capped at 30 MB (sources/fetch.ts).
 */
export const MAX_SOURCE_CHARS = 24_000_000;

/** Header line for the template download: column names only, never sample data. */
export function templateHeader(type: DataType, delimiter: ";" | ","): string {
  return TEMPLATES[type].columns.map((c) => c.name).join(delimiter) + "\r\n";
}

/** Turns a header cell into a column name: "Vendor Code" and "vendor_code" both match. */
export function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s-]+/g, "_");
}
