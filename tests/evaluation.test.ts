import { beforeAll, describe, expect, it } from "vitest";
import { GET } from "../api/master";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Release 1.1 slice 16 (improvement list B1-B6): the evaluation line, one row per PO line with all
// its dates, totals, deliveries and data problems. Every code and name below is made up.

describe.skipIf(!TEST_DATABASE_URL)("evaluation line (view evaluation_line, Master data 'Evaluation data')", () => {
  let viewer = "";
  const list = async (extra: Record<string, string> = {}) =>
    (await GET(req(`/api/master?${new URLSearchParams({ type: "evaluation", ...extra })}`, { cookie: viewer }))).json();

  beforeAll(async () => {
    await freshDatabase();
    viewer = await signIn(AS.management);
    // Buyers have no Master data access (SPEC section 1); management and the evaluator do.
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('GL', 'V. Local Material', 't', 't'), ('GI', 'V. Import Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v.c, v.n, g.id, 't', 't' from (values ('VL', 'PT Lokal', 'GL'), ('VI', 'Import Co', 'GI')) v(c, n, grp) join vendor_group g on g.code = v.grp`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('IT-1', 'Resin', 't', 't')`);
    await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, etd_header, etd_header_first, created_by, updated_by)
               select v.po, v.d::date, s.id, 'IDR', 'Open', v.etd::date, v.etd::date, 't', 't'
                 from (values ('PL-1', '2026-11-01', 'VL', null), ('PI-1', '2026-10-01', 'VI', '2026-10-20')) v(po, d, vc, etd) join supplier s on s.vendor_code = v.vc`);
    // Local line: ETA revised (first 11-10, latest 11-15); Import line: no line ETD (header used); a second Local line with no ETA.
    await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, eta, eta_first, required_date, required_date_first, created_by, updated_by)
               select o.id, v.ln, (select id from item), v.q, 'KG', 1000, v.eta::date, v.eta1::date, null, null, 't', 't'
                 from (values ('PL-1', 0, 100, '2026-11-15', '2026-11-10'), ('PL-1', 1, 50, null, null), ('PI-1', 0, 200, null, null)) v(po, ln, q, eta, eta1)
                 join purchase_order o on o.po_no = v.po`);
    // Arrivals: two MRRegs on PL-1/0 (60 + 50 = more than the 100 ordered), one cancelled (left out);
    // one MRReg for PL-1/1 loaded before its PO (po_line_id empty), matched by PO number and line.
    await sql(`insert into mrreg_line (mrreg_no, line_no, mrreg_date, supplier_id, item_id, po_no, po_line_no, po_line_id, qty_reg, status, created_by, updated_by)
               select v.mr, 0, v.d::date, (select id from supplier where vendor_code = 'VL'), (select id from item), v.po, v.ln,
                      case when v.link then (select l.id from po_line l join purchase_order o on o.id = l.purchase_order_id where o.po_no = v.po and l.line_no = v.ln) end,
                      v.q, v.st, 't', 't'
                 from (values ('MR-1', '2026-11-14', 'PL-1', 0, true, 60, 'CLOSED'), ('MR-2', '2026-11-16', 'PL-1', 0, true, 50, 'CLOSED'),
                              ('MR-X', '2026-11-13', 'PL-1', 0, true, 999, 'Cancelled'), ('MR-3', '2026-10-30', 'PL-1', 1, false, 50, 'CLOSED')) v(mr, d, po, ln, link, q, st)`);
    // Receipt: GRPO on the Import line, no P1 yet -> "Received, no ATD (Import)".
    await sql(`with g as (insert into grpo (grpo_no, grpo_date, supplier_id, status, created_by, updated_by)
                          select 'GR-1', '2026-11-20', id, 'C', 't', 't' from supplier where vendor_code = 'VI' returning id)
               insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by)
               select g.id, 0, l.id, 200, 't', 't' from g, po_line l join purchase_order o on o.id = l.purchase_order_id where o.po_no = 'PI-1'`);
  });

  it("one row per PO line; first and latest dates; ETD falls back to the PO header; deliveries listed, cancelled MRReg left out", async () => {
    expect((await sql("select count(*)::int as n from evaluation_line")).rows[0].n).toBe((await sql("select count(*)::int as n from po_line")).rows[0].n);
    const rows = Object.fromEntries((await sql(`select po_no || '/' || line_no as k, * from evaluation_line`)).rows.map((r) => [r.k, r]));
    const l0 = rows["PL-1/0"];
    expect(l0.local_import).toBe("Local");
    expect(l0.eta_first.toISOString().slice(0, 10)).toBe("2026-11-10");
    expect(l0.eta.toISOString().slice(0, 10)).toBe("2026-11-15");
    expect(Number(l0.arrived_qty)).toBe(110);
    expect(l0.arrivals).toBe(2);
    expect(l0.arrival_detail.map((d: { mrreg: string }) => d.mrreg)).toEqual(["MR-1/0", "MR-2/0"]);
    expect(l0.dq_flags).toEqual(["Registered more than ordered"]);
    // MRReg loaded before its PO: still counted for the line.
    expect(rows["PL-1/1"].arrivals).toBe(1);
    expect(rows["PL-1/1"].dq_flags).toEqual(["No ETA (Local)", "Arrival before PO date"]);
    const imp = rows["PI-1/0"];
    expect(imp).toMatchObject({ local_import: "Import", etd_from_header: true, receipts: 1 });
    expect(imp.etd.toISOString().slice(0, 10)).toBe("2026-10-20");
    expect(imp.dq_flags).toEqual(["Received, no ATD (Import)", "Received without MRReg"]);
  });

  it("a P1 row for the whole PO gives the Import line its ATD and clears that problem", async () => {
    await sql(`insert into p1_line (po_no, po_line_no, reference, atd, atd_first, created_by, updated_by) values ('PI-1', null, '', '2026-10-25', '2026-10-25', 't', 't')`);
    const r = (await sql("select atd_first::text, departures, dq_flags from evaluation_line where po_no = 'PI-1'")).rows[0];
    expect(r).toMatchObject({ atd_first: "2026-10-25", departures: 1, dq_flags: ["Received without MRReg"] });
  });

  it("the list filters by data problem (any picked, or none), counts problems per supplier, and downloads every column", async () => {
    const all = await list();
    expect(all.total).toBe(3);
    expect(all.canExport).toBe(true);
    const noEta = await list({ filters: JSON.stringify({ flag: { in: ["No ETA (Local)"] } }) });
    expect(noEta.rows.map((r: { poNo: string; lineNo: number }) => `${r.poNo}/${r.lineNo}`)).toEqual(["PL-1/1"]);
    const facet = await list({ facet: "flag" });
    expect(Object.fromEntries(facet.values)).toMatchObject({ "No ETA (Local)": 1, "Registered more than ordered": 1, "Received without MRReg": 1 });
    const summary = await list({ summary: "suppliers" });
    expect(summary.suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VL")).toMatchObject({ lines: 2, withProblem: 2 });
    const local = await list({ filters: JSON.stringify({ localImport: { in: ["Import"] } }), export: "1", limit: "2000" });
    expect(local.rows).toHaveLength(1);
    expect(local.rows[0]).toMatchObject({ "PO No.": "PI-1", "ETD (latest)": "2026-10-20", "ETD from PO header": true, "ATD / P1 (first)": "2026-10-25", "GRPO deliveries": "GR-1/0 2026-11-20 qty 200" });
  });
});
