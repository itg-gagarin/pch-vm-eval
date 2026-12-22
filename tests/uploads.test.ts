import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/uploads";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 2 (F-01; REQ-001 to REQ-006). Every code and name below is made up.

type Report = {
  batchId: number;
  status: string;
  rowsTotal: number;
  rowsOk: number;
  rowsError: number;
  missingColumns: string[];
  ignoredColumns: string[];
  numberFormat: string;
  tables: Record<string, { new: number; changed: number; unchanged: number }>;
  errors: { rowNo: number; column: string | null; message: string }[];
  sample: Record<string, unknown>[];
  error?: string;
};

let cookie = "";

async function call(body: Record<string, unknown>, who = cookie): Promise<{ status: number; body: Report }> {
  const res = await POST(req("/api/uploads", { method: "POST", cookie: who, body }));
  return { status: res.status, body: (await res.json()) as Report };
}
const preview = (dataType: string, content: string, numberFormat = "auto", fileName = `${dataType}.csv`) =>
  call({ action: "preview", dataType, content, numberFormat, fileName });
const saveFile = (batchId: number, dataType: string, content: string, numberFormat = "auto") =>
  call({ action: "save", batchId, dataType, content, numberFormat, fileName: `${dataType}.csv` });

/** Preview then save; fails the test if either step does not succeed. */
async function load(dataType: string, content: string): Promise<Report> {
  const p = await preview(dataType, content);
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const s = await saveFile(p.body.batchId, dataType, content);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return s.body;
}

const count = async (table: string) => Number((await sql(`select count(*) from ${table}`)).rows[0].count);

const SUPPLIERS = [
  "vendor_code;name;vendor_group_code;vendor_group_name",
  "VT001;PT Uji Satu;G10;Raw Material Local",
  "VT002;PT Uji Dua;G20;Raw Material Import",
].join("\n");

const ITEMS = ["item_code;description;inventory_uom", "IT-01;Test resin;KG", "IT-02;Test bag;PCS"].join("\n");

// Indonesian Excel style: ";" and 12.500.000,00
const PO = [
  "po_no;line_no;po_date;vendor_code;item_code;qty;uom;line_total;currency;doc_status;sap_doc_entry",
  "PT-9001;0;05/01/2026;VT001;IT-01;1.000;KG;12.500.000,00;IDR;Open;501",
  "PT-9001;1;05/01/2026;VT001;IT-02;250;PCS;1.250.000,50;IDR;Open;501",
  "PT-9002;0;10/01/2026;VT002;IT-01;400,5;KG;3.000,00;usd;closed;",
].join("\n");

describe.skipIf(!TEST_DATABASE_URL)("upload API (/api/uploads)", () => {
  beforeAll(async () => {
    await freshDatabase();
    cookie = await signIn(AS.evaluator);
  });

  describe("who may use it", () => {
    it("a buyer can neither upload nor read the log", async () => {
      const b = await signIn(AS.buyer);
      expect((await call({ action: "preview" }, b)).status).toBe(403);
      expect((await GET(req("/api/uploads", { cookie: b }))).status).toBe(403);
    });

    it("management and Div. Head can read the log but not upload (the Admin can, since 16 Dec 2026)", async () => {
      for (const who of [AS.management, AS.divHead]) {
        const c = await signIn(who);
        expect((await GET(req("/api/uploads", { cookie: c }))).status).toBe(200);
        expect((await call({ action: "preview" }, c)).status).toBe(403);
      }
    });

    it("nobody signed in: 401", async () => {
      expect((await call({ action: "preview" }, "")).status).toBe(401);
    });
  });

  it("done when: a file with a missing column is rejected in the preview, with the column named", async () => {
    const r = await preview("supplier", "vendor_code;name;vendor_group_code\nVT009;PT X;G10");
    expect(r.status).toBe(422);
    expect(r.body.status).toBe("failed");
    expect(r.body.missingColumns).toEqual(["vendor_group_name"]);
    expect(r.body.errors[0].message).toContain('"vendor_group_name"');
    expect(await count("supplier")).toBe(0);
  });

  it("a preview changes no data, and shows exactly what a save would do", async () => {
    const p = await preview("supplier", SUPPLIERS);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ status: "preview", rowsTotal: 2, rowsOk: 2, rowsError: 0 });
    expect(p.body.tables.supplier).toEqual({ new: 2, changed: 0, unchanged: 0 });
    expect(p.body.tables.vendor_group).toEqual({ new: 2, changed: 0, unchanged: 0 });
    expect(await count("supplier")).toBe(0);
    expect(await count("vendor_group")).toBe(0);

    const s = await saveFile(p.body.batchId, "supplier", SUPPLIERS);
    expect(s.status).toBe(200);
    expect(s.body.tables.supplier).toEqual({ new: 2, changed: 0, unchanged: 0 });
    const groups = await sql("select code, country_type from vendor_group order by code");
    expect(groups.rows).toEqual([{ code: "G10", country_type: "Local" }, { code: "G20", country_type: "Import" }]);
  });

  it("save is refused for a file that differs from the preview (409), and for a closed preview", async () => {
    const p = await preview("item", ITEMS);
    const changed = await saveFile(p.body.batchId, "item", ITEMS + "\nIT-03;Sneaked in;KG");
    expect(changed.status).toBe(409);
    expect(await count("item")).toBe(0);
    const other = await saveFile(p.body.batchId, "item", ITEMS, "en");
    expect(other.status).toBe(409); // number format changed
    expect((await saveFile(p.body.batchId, "item", ITEMS)).status).toBe(200);
    expect((await saveFile(p.body.batchId, "item", ITEMS)).status).toBe(409); // already saved
    expect(await count("item")).toBe(2);
  });

  it("reads Indonesian numbers and day-first dates, and normalises status and currency", async () => {
    const r = await load("po", PO);
    expect(r.numberFormat).toBe("id");
    expect(r.tables.purchase_order).toEqual({ new: 2, changed: 0, unchanged: 0 });
    expect(r.tables.po_line).toEqual({ new: 3, changed: 0, unchanged: 0 });
    const lines = await sql(
      `select po.po_no, po.po_date::text, po.currency, po.doc_status, po.sap_doc_entry, pl.line_no, pl.qty::text, pl.line_total::text
         from po_line pl join purchase_order po on po.id = pl.purchase_order_id order by po.po_no, pl.line_no`,
    );
    expect(lines.rows[0]).toMatchObject({ po_no: "PT-9001", po_date: "2026-01-05", qty: "1000.0000", line_total: "12500000.0000", sap_doc_entry: 501 });
    expect(lines.rows[2]).toMatchObject({ po_no: "PT-9002", currency: "USD", doc_status: "Closed", qty: "400.5000", sap_doc_entry: null });
  });

  it("done when: loading the same PO file twice leaves the row count and values unchanged", async () => {
    const snapshot = () => sql("select po_line.*, purchase_order.updated_at as po_updated from po_line join purchase_order on purchase_order.id = purchase_order_id order by po_line.id");
    const before = await snapshot();
    const r = await load("po", PO);
    expect(r.tables.po_line).toEqual({ new: 0, changed: 0, unchanged: 3 });
    expect(r.tables.purchase_order).toEqual({ new: 0, changed: 0, unchanged: 2 });
    const after = await snapshot();
    expect(after.rows).toEqual(before.rows); // same rows, same values, not even updated_at moved
  });

  it("a changed value is updated in place, and an empty optional cell keeps the saved SAP DocEntry", async () => {
    const changed = PO.replace("12.500.000,00", "13.000.000,00").replace(/;501$/gm, ";");
    const r = await load("po", changed);
    expect(r.tables.po_line).toEqual({ new: 0, changed: 1, unchanged: 2 });
    const row = await sql("select line_total::text, sap_doc_entry from po_line join purchase_order po on po.id = purchase_order_id where po_no = 'PT-9001' and line_no = 0");
    expect(row.rows[0]).toEqual({ line_total: "13000000.0000", sap_doc_entry: 501 });
    expect(await count("po_line")).toBe(3);
  });

  it("done when: rows with an unknown vendor code or a bad date are listed in the preview and not saved", async () => {
    const file = [
      "po_no;line_no;po_date;vendor_code;item_code;qty;uom;line_total;currency;doc_status",
      "PT-9100;0;12/02/2026;VT001;IT-01;10;KG;100,00;IDR;Open",
      "PT-9101;0;12/02/2026;NOPE-1;IT-01;10;KG;100,00;IDR;Open",
      "PT-9102;0;31/02/2026;VT001;IT-01;10;KG;100,00;IDR;Open",
      "PT-9103;0;12/02/2026;VT001;IT-99;12.5;KG;100,00;IDR;Maybe",
    ].join("\n");
    const p = await preview("po", file);
    expect(p.body).toMatchObject({ rowsTotal: 4, rowsOk: 1, rowsError: 3 });
    const at = (row: number) => p.body.errors.filter((e) => e.rowNo === row).map((e) => `${e.column}: ${e.message}`);
    expect(at(3).join()).toContain('vendor_code: Unknown vendor code "NOPE-1"');
    expect(at(4).join()).toContain('po_date: "31/02/2026" is not a valid date');
    expect(at(5)).toHaveLength(3); // number written the English way, unknown item and a bad status: all listed
    await saveFile(p.body.batchId, "po", file);
    const saved = await sql("select po_no from purchase_order where po_no like 'PT-91%' order by po_no");
    expect(saved.rows.map((x) => x.po_no)).toEqual(["PT-9100"]);
    const stored = await sql("select row_no, column_name from import_row_error where import_batch_id = $1 order by row_no, id", [p.body.batchId]);
    expect(stored.rows.map((x) => x.row_no)).toEqual([3, 4, 5, 5, 5]);
  });

  it("duplicate keys and PO lines that disagree on the PO's own fields are errors on every row concerned", async () => {
    const file = [
      "po_no;line_no;po_date;vendor_code;item_code;qty;uom;line_total;currency;doc_status",
      "PT-9200;0;12/02/2026;VT001;IT-01;10;KG;100;IDR;Open",
      "PT-9200;0;12/02/2026;VT001;IT-02;10;PCS;100;IDR;Open",
      "PT-9201;0;12/02/2026;VT001;IT-01;10;KG;100;IDR;Open",
      "PT-9201;1;13/02/2026;VT002;IT-01;10;KG;100;IDR;Open",
      "PT-9202;0;12/02/2026;VT001;IT-01;10;KG;100;IDR;Open",
    ].join("\n");
    const p = await preview("po", file);
    expect(p.body.rowsOk).toBe(1);
    expect(p.body.errors.find((e) => e.rowNo === 2)?.message).toContain("Same po_no + line_no as row 3");
    expect(p.body.errors.find((e) => e.rowNo === 4)?.message).toContain("PO PT-9201 has different po_date, vendor_code");
    await call({ action: "discard", batchId: p.body.batchId });
  });

  it("a missing column with the wrong file type, extra columns and a file with only bad rows", async () => {
    const wrong = await preview("grpo", PO);
    expect(wrong.status).toBe(422);
    expect(wrong.body.missingColumns).toContain("grpo_no");
    const extra = await preview("holiday", "date;name;remarks\n01/01/2026;Tahun Baru;x");
    expect(extra.body.ignoredColumns).toEqual(["remarks"]);
    const allBad = await preview("holiday", "date;name\n32/01/2026;Bad day");
    expect(allBad.status).toBe(422);
    expect(allBad.body.rowsOk).toBe(0);
  });

  describe("receipts, lead times and holidays", () => {
    const GRPO = [
      "grpo_no,line_no,grpo_date,vendor_code,po_no,po_line_no,qty,returned_qty",
      "GT-7001,0,2026-01-20,VT001,PT-9001,0,400,10",
      "GT-7001,1,2026-01-20,VT001,PT-9001,1,250,",
      "GT-7002,0,2026-01-21,VT001,PT-9002,0,400.5,0",
      "GT-7003,0,2026-01-22,VT001,PT-9001,7,5,0",
      "GT-7004,0,2026-01-22,VT001,PT-9001,0,5,6",
    ].join("\n");

    it("checks the PO line exists, belongs to the same supplier, and returns are not more than receipts", async () => {
      const p = await preview("grpo", GRPO);
      expect(p.body.numberFormat).toBe("en");
      expect(p.body.rowsOk).toBe(2);
      const msg = (row: number) => p.body.errors.filter((e) => e.rowNo === row).map((e) => e.message).join(" | ");
      expect(msg(4)).toContain("PO PT-9002 belongs to supplier VT002, not VT001");
      expect(msg(5)).toContain("PO PT-9001 line 7 is not loaded");
      expect(msg(6)).toContain("returned quantity is more than the received quantity");
      const s = await saveFile(p.body.batchId, "grpo", GRPO);
      expect(s.body.tables).toEqual({ grpo: { new: 1, changed: 0, unchanged: 0 }, grpo_line: { new: 2, changed: 0, unchanged: 0 }, source_record: { new: 2, changed: 0, unchanged: 0 } });
      const lines = await sql("select line_no, returned_qty::text from grpo_line order by line_no");
      expect(lines.rows).toEqual([{ line_no: 0, returned_qty: "10.0000" }, { line_no: 1, returned_qty: "0.0000" }]);
    });

    it("a receipt file without a returned_qty column keeps the returned quantities already saved", async () => {
      const file = "grpo_no,line_no,grpo_date,vendor_code,po_no,po_line_no,qty\nGT-7001,0,2026-01-20,VT001,PT-9001,0,400";
      const r = await load("grpo", file);
      expect(r.tables.grpo_line).toEqual({ new: 0, changed: 0, unchanged: 1 });
      expect((await sql("select returned_qty::text from grpo_line where line_no = 0")).rows[0].returned_qty).toBe("10.0000");
    });

    it("lead times are no longer a file type (slice 17: Delivery reads no lead time)", async () => {
      const r = await preview("lead_time", "vendor_code;item_code;lead_time_days;valid_from\nVT001;;14;01/01/2026");
      expect(r.status).toBe(400);
    });

    it("holidays", async () => {
      const r = await load("holiday", "date;name\n01/01/2026;Tahun Baru\n2026-03-20;Hari Raya");
      expect(r.tables.holiday).toEqual({ new: 2, changed: 0, unchanged: 0 });
    });

    it("MRReg lines (17 Dec 2026): codes must be loaded, the PO need not be, a loaded PO line is linked, open qty kept when the file lacks it", async () => {
      const file = [
        "mrreg_no;line_no;vendor_code;item_code;qty_reg;open_qty_reg;po_no;po_line_no;sap_doc_entry;mrreg_date",
        "MR-01;0;VT001;IT-01;400;100;PT-9001;0;9001;17/01/2026",
        "MR-01;1;VT001;IT-02;50;0;PT-NOT-LOADED;0;9001;17/01/2026",
        "MR-02;0;NOPE-1;IT-01;10;0;;;;18/01/2026",
        "MR-03;0;VT002;IT-01;10;20;;;;18/01/2026",
      ].join("\n");
      const p = await preview("mrreg", file);
      expect(p.status).toBe(200);
      expect(p.body.rowsOk).toBe(2);
      expect(p.body.errors.map((e) => [e.rowNo, e.column])).toEqual([[4, "vendor_code"], [5, "open_qty_reg"]]);
      const s = await saveFile(p.body.batchId, "mrreg", file);
      expect(s.body.tables.mrreg_line).toEqual({ new: 2, changed: 0, unchanged: 0 });
      const rows = await sql(`select mrreg_no, line_no, po_no, po_line_id is not null as linked, open_qty_reg::text, sap_doc_entry
                                from mrreg_line order by mrreg_no, line_no`);
      expect(rows.rows).toEqual([
        { mrreg_no: "MR-01", line_no: 0, po_no: "PT-9001", linked: true, open_qty_reg: "100.0000", sap_doc_entry: 9001 },
        { mrreg_no: "MR-01", line_no: 1, po_no: "PT-NOT-LOADED", linked: false, open_qty_reg: "0.0000", sap_doc_entry: 9001 },
      ]);
      // A later file without the open quantity changes the registered qty and keeps the open one.
      const r = await load("mrreg", "mrreg_no;line_no;vendor_code;item_code;qty_reg\nMR-01;0;VT001;IT-01;450");
      expect(r.tables.mrreg_line).toEqual({ new: 0, changed: 1, unchanged: 0 });
      expect((await sql("select qty_reg::text, open_qty_reg::text, po_no from mrreg_line where mrreg_no = 'MR-01' and line_no = 0")).rows[0])
        .toEqual({ qty_reg: "450.0000", open_qty_reg: "100.0000", po_no: "PT-9001" });
    });
  });

  describe("Release 1.1 slice 12: original records, first and latest dates, warnings", () => {
    const head = "po_no;line_no;po_date;vendor_code;item_code;qty;uom;line_total;currency;doc_status;eta;etd;etd_header;pr_no;pr_date;required_date;line_total_idr;Confirm Date;Contact Person;Phone";
    it("A1: every column of the file is kept as the original record, personal columns dropped; the same file adds no new version", async () => {
      const file = [head, "PT-7001;0;05/01/2026;VT001;IT-01;10;KG;1.000,00;IDR;Open;20/01/2026;;12/01/2026;PR-1;02/01/2026;25/01/2026;1.000,00;06/01/2026;Made Up Person;0800-000"].join("\n");
      const r = await load("po", file);
      expect(r.tables.source_record).toEqual({ new: 1, changed: 0, unchanged: 0 });
      const rec = (await sql("select record_key, version, record from source_record where data_type = 'po' and record_key = 'PT-7001|0'")).rows;
      expect(rec).toHaveLength(1);
      expect(rec[0].version).toBe(1);
      expect(rec[0].record["Confirm Date"]).toBe("06/01/2026");
      expect(rec[0].record.eta).toBe("20/01/2026");
      expect(Object.keys(rec[0].record).some((k) => /contact|phone/i.test(k))).toBe(false);
      const again = await load("po", file);
      expect(again.tables.source_record).toEqual({ new: 0, changed: 0, unchanged: 1 });
    });

    it("A2: a revised ETA keeps the first one; the original record gets version 2", async () => {
      const file = [head, "PT-7001;0;05/01/2026;VT001;IT-01;10;KG;1.000,00;IDR;Open;28/01/2026;15/01/2026;;;;30/01/2026;;06/01/2026;;"].join("\n");
      const r = await load("po", file);
      expect(r.tables.po_line).toEqual({ new: 0, changed: 1, unchanged: 0 });
      expect(r.tables.source_record).toEqual({ new: 0, changed: 1, unchanged: 0 });
      const line = (await sql(`select eta::text, eta_first::text, etd::text, etd_first::text, required_date::text, required_date_first::text,
                                      pr_no, pr_date::text, line_total_idr::text, po.etd_header::text, po.etd_header_first::text
                                 from po_line pl join purchase_order po on po.id = pl.purchase_order_id where po.po_no = 'PT-7001'`)).rows[0];
      expect(line).toEqual({
        eta: "2026-01-28", eta_first: "2026-01-20", etd: "2026-01-15", etd_first: "2026-01-15",
        required_date: "2026-01-30", required_date_first: "2026-01-25",
        pr_no: "PR-1", pr_date: "2026-01-02", line_total_idr: "1000.0000", etd_header: "2026-01-12", etd_header_first: "2026-01-12",
      });
      expect((await sql("select max(version)::int as v from source_record where record_key = 'PT-7001|0'")).rows[0].v).toBe(2);
      // Slice 19 (D3): the preview and the save list the old and new value of each changed field.
      const changes = (r as unknown as { changes: { key: string; fields: { field: string; old: string; new: string }[] }[] }).changes;
      expect(changes).toHaveLength(1);
      expect(changes[0].key).toBe("PT-7001|0");
      expect(changes[0].fields).toEqual(expect.arrayContaining([{ field: "eta", old: "20/01/2026", new: "28/01/2026" }]));
    });

    it("slice 19 (D2, D6): problems grouped by kind, biggest first; totals of the clean rows to compare with SAP", async () => {
      const file = [
        "po_no;line_no;po_date;vendor_code;item_code;qty;uom;line_total;currency;doc_status",
        "PG-1;0;05/01/2026;VT001;IT-01;10;KG;1.000,00;IDR;Open",
        "PG-1;1;05/01/2026;VT001;IT-02;5;PCS;500,00;IDR;Open",
        "PG-2;0;09/01/2026;VT002;IT-01;2;KG;30,00;USD;Open",
        "PG-3;0;09/01/2026;VX-1;IT-01;2;KG;30,00;IDR;Open",
        "PG-4;0;09/01/2026;VX-2;IT-01;2;KG;30,00;IDR;Open",
        "PG-5;0;09/01/2026;VT001;IT-01;2;;30,00;IDR;Open",
      ].join("\n");
      const p = (await preview("po", file)).body as unknown as {
        errorGroups: { column: string; message: string; count: number; rows: number[] }[];
        totals: { rows: number; documents: { distinct: number }; sums: { column: string; total: number; byCurrency?: Record<string, number> }[]; dates: { column: string; from: string; to: string }[] };
      };
      expect(p.errorGroups[0]).toMatchObject({ column: "vendor_code", count: 2, rows: [5, 6] });
      expect(p.errorGroups[1]).toMatchObject({ column: "uom", count: 1, rows: [7] });
      expect(p.totals).toMatchObject({ rows: 3, documents: { distinct: 2 } });
      expect(p.totals.sums.find((x) => x.column === "line_total")).toMatchObject({ total: 1530, byCurrency: { IDR: 1500, USD: 30 } });
      expect(p.totals.dates.find((x) => x.column === "po_date")).toEqual({ column: "po_date", from: "2026-01-05", to: "2026-01-09" });
    });

    it("A3: an unreadable optional date (year 0202) saves the row with a warning; a required one is still an error", async () => {
      const file = [head,
        "PT-7002;0;05/01/2026;VT001;IT-01;10;KG;1.000,00;IDR;Open;20/01/0202;;;;;;;;;",
        "PT-7003;0;05/01/0202;VT001;IT-01;10;KG;1.000,00;IDR;Open;;;;;;;;;;"].join("\n");
      const p = await call({ action: "preview", dataType: "po", content: file, numberFormat: "auto", fileName: "po.csv" });
      const body = p.body as Report & { warnings: { rowNo: number; column: string }[]; warningsTotal: number };
      expect(body.rowsOk).toBe(1);
      expect(body.errors.map((e) => [e.rowNo, e.column])).toEqual([[3, "po_date"]]);
      expect(body.warnings.map((e) => [e.rowNo, e.column])).toEqual([[2, "eta"]]);
      const stored = await sql("select row_no, column_name, severity from import_row_error where import_batch_id = $1 order by row_no", [body.batchId]);
      expect(stored.rows).toEqual([{ row_no: 2, column_name: "eta", severity: "warning" }, { row_no: 3, column_name: "po_date", severity: "error" }]);
      const s = await saveFile(body.batchId, "po", file);
      expect(s.status).toBe(200);
      expect((await sql("select eta from po_line pl join purchase_order po on po.id = pl.purchase_order_id where po.po_no = 'PT-7002'")).rows[0].eta).toBeNull();
      // The unreadable value is still in the original record.
      expect((await sql("select record->>'eta' as eta from source_record where record_key = 'PT-7002|0'")).rows[0].eta).toBe("20/01/0202");
    });

    it("slice 15: Spreadsheet P1 rows link to the PO line, the whole PO, or wait for the PO; a corrected ATD keeps the first", async () => {
      const file = ["po_no;po_line_no;atd;reference;qty", "PT-7001;0;12/01/2026;BL-1;10", "PT-7001;;13/01/2026;;", "PT-NOT-YET;0;14/01/2026;;", "PT-7001;0;15/01/2026;BL-1;5"].join("\n");
      const p = await call({ action: "preview", dataType: "p1", content: file, numberFormat: "auto", fileName: "p1.csv" });
      // The same PO line and reference twice in one file is an error on both rows.
      expect(p.body.errors.map((e) => e.rowNo).sort()).toEqual([2, 5]);
      const ok = ["po_no;po_line_no;atd;reference;qty", "PT-7001;0;12/01/2026;BL-1;10", "PT-7001;;13/01/2026;;", "PT-NOT-YET;0;14/01/2026;;"].join("\n");
      expect((await load("p1", ok)).tables.p1_line).toEqual({ new: 3, changed: 0, unchanged: 0 });
      const rows = (await sql(`select po_no, po_line_no, reference, po_line_id is not null as line, purchase_order_id is not null as po from p1_line order by po_no, po_line_no nulls first`)).rows;
      expect(rows).toEqual([
        { po_no: "PT-7001", po_line_no: null, reference: "", line: false, po: true },
        { po_no: "PT-7001", po_line_no: 0, reference: "BL-1", line: true, po: true },
        { po_no: "PT-NOT-YET", po_line_no: 0, reference: "", line: false, po: false },
      ]);
      await load("p1", "po_no;po_line_no;atd;reference\nPT-7001;0;16/01/2026;BL-1");
      expect((await sql("select atd::text, atd_first::text, qty::text from p1_line where reference = 'BL-1'")).rows[0]).toEqual({ atd: "2026-01-16", atd_first: "2026-01-12", qty: "10.0000" });
    });

    it("SAP O / C status letters read as Open / Closed", async () => {
      const r = await load("po", ["po_no;line_no;po_date;vendor_code;item_code;qty;uom;line_total;currency;doc_status;line_status",
        "PT-7004;0;05/01/2026;VT001;IT-01;10;KG;1.000,00;IDR;C;O"].join("\n"));
      expect(r.tables.po_line.new).toBe(1);
      expect((await sql("select doc_status, line_status from po_line pl join purchase_order po on po.id = pl.purchase_order_id where po.po_no = 'PT-7004'")).rows[0])
        .toEqual({ doc_status: "Closed", line_status: "Open" });
    });
  });

  it("done when: every upload appears in the upload log, saved or not, with its errors", async () => {
    const res = await GET(req("/api/uploads", { cookie }));
    const log = (await res.json()) as { uploads: { id: string; status: string; data_type: string; created_by: string; rows_error: number }[] };
    const batches = Number((await sql("select count(*) from import_batch")).rows[0].count);
    expect(log.uploads).toHaveLength(batches);
    expect(new Set(log.uploads.map((u) => u.status))).toEqual(new Set(["failed", "preview", "saved", "discarded"]));
    expect(log.uploads.every((u) => u.created_by === AS.evaluator)).toBe(true);

    const failed = log.uploads.find((u) => u.status === "failed")!;
    const detail = await (await GET(req(`/api/uploads?id=${failed.id}`, { cookie }))).json();
    expect(detail.errors.length).toBeGreaterThan(0);
  });

  it("every save and discard writes an audit entry", async () => {
    const a = await sql("select action, count(*)::int as n from audit_log where entity = 'import_batch' group by action order by action");
    const by = Object.fromEntries(a.rows.map((r) => [r.action, r.n]));
    const saved = Number((await sql("select count(*) from import_batch where status = 'saved'")).rows[0].count);
    expect(by["upload.save"]).toBe(saved);
    expect(by["upload.discard"]).toBe(1);
    expect(by["upload.failed"]).toBeGreaterThan(0);
  });

  it("only an open preview of your own can be discarded", async () => {
    const saved = (await sql("select id from import_batch where status = 'saved' limit 1")).rows[0].id;
    expect((await call({ action: "discard", batchId: Number(saved) })).status).toBe(409);
    expect((await call({ action: "explode" })).status).toBe(400);
  });

  it("22 Dec 2026 (Q-44, switch to SAP codes): a group known by its name takes SAP's code in place; rules and later files follow", async () => {
    // Groups loaded without a code use their name as the code (as on production since migration 0014).
    await load("supplier", "vendor_code;name;vendor_group_name\nVQ001;PT Uji Q Satu;V. Test Expedition");
    const g = (await sql("select id from vendor_group where code = 'V. Test Expedition' and deleted_at is null")).rows;
    expect(g).toHaveLength(1);
    // A flag rule in the general settings lists the group by its old code.
    const set = (await sql("select id from setting_set where period_id is null and deleted_at is null order by id limit 1")).rows[0]?.id
      ?? (await sql("insert into setting_set (period_id, created_by, updated_by) values (null, 't', 't') returning id")).rows[0].id;
    await sql(`insert into flag_rule (setting_set_id, name, target, condition, action, created_by, updated_by)
               values ($1, 'Test group rule', 'vendor_group', '{"type":"listed_vendor_groups","codes":["V. Test Expedition","OTHER"]}', 'mark', 't', 't')`, [set]);

    // A preview shows the change but saves nothing.
    const content = "vendor_code;name;vendor_group_code;vendor_group_name\nVQ001;PT Uji Q Satu;910;V. Test Expedition\nVQ002;PT Uji Q Dua;910;V. Test Expedition\nVQ003;PT Uji Q Tiga;920;V. Test Brand New";
    const p = await preview("supplier", content);
    expect(p.body.tables.vendor_group).toEqual({ new: 1, changed: 0, unchanged: 1 });
    expect((await sql("select code from vendor_group where id = $1", [g[0].id])).rows[0].code).toBe("V. Test Expedition");

    const s = await saveFile(p.body.batchId, "supplier", content);
    expect(s.status).toBe(200);
    const groups = await sql("select id, code, name from vendor_group where name like 'V. Test %' and deleted_at is null order by name");
    expect(groups.rows.map((x) => [x.code, x.name])).toEqual([["920", "V. Test Brand New"], ["910", "V. Test Expedition"]]);
    expect(groups.rows[1].id).toBe(g[0].id); // the same group, recoded in place
    const sup = await sql("select s.vendor_code, g.code from supplier s join vendor_group g on g.id = s.vendor_group_id where s.vendor_code like 'VQ%' order by 1");
    expect(sup.rows).toEqual([{ vendor_code: "VQ001", code: "910" }, { vendor_code: "VQ002", code: "910" }, { vendor_code: "VQ003", code: "920" }]);
    const rule = await sql("select condition -> 'codes' as codes from flag_rule where name = 'Test group rule'");
    expect(rule.rows[0].codes).toEqual(["910", "OTHER"]);
    const audit = await sql("select before, after from audit_log where action = 'vendor_group.recode' and entity_id = $1", [String(g[0].id)]);
    expect(audit.rows).toEqual([{ before: { code: "V. Test Expedition" }, after: { code: "910" } }]);

    // A file without the code afterwards finds the group by name: no name-coded group comes back.
    const later = await load("supplier", "vendor_code;name;vendor_group_name\nVQ004;PT Uji Q Empat;V. Test Expedition");
    expect(later.tables.vendor_group).toEqual({ new: 0, changed: 0, unchanged: 1 });
    expect((await sql("select g.code from supplier s join vendor_group g on g.id = s.vendor_group_id where s.vendor_code = 'VQ004'")).rows[0].code).toBe("910");
    expect(Number((await sql("select count(*) from vendor_group where name = 'V. Test Expedition' and deleted_at is null")).rows[0].count)).toBe(1);
  });
});
