import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { POST as uploads } from "../api/uploads";
import { frozenGroup, frozenScore } from "../api/_lib/runs/switches";
import { checkUrl } from "../api/_lib/sources/fetch";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// User requests of 24 Dec 2026: vendor group switched off still shown on runs; Show / Score per
// supplier; SAP tables written by n8n. All codes and names are made up.

describe("switch lookup (pure)", () => {
  it("a run frozen before the SAP codes finds its group by name; a newer run by id", () => {
    const old = [{ code: "V. Internal Group", name: "V. Internal Group", show: false, score: false }];
    expect(frozenGroup(old, { id: 7, code: "113", name: "V. Internal Group" })).toMatchObject({ score: false });
    expect(frozenGroup(old, { id: 7, code: "113", name: "Internal Group" })).toMatchObject({ score: false }); // "V." prefix dropped
    const recent = [{ vendorGroupId: 7, code: "113", name: "V. Internal Group", show: true, score: false }];
    expect(frozenGroup(recent, { id: 7, code: "999", name: "renamed" })).toMatchObject({ score: false });
    expect(frozenGroup(recent, { id: 8, code: "113", name: "V. Internal Group" })).toBeUndefined();
  });

  it("a supplier's own Score wins over its group's", () => {
    const snap = { vendorGroups: [{ vendorGroupId: 1, code: "101", name: "G", show: true, score: false }], suppliers: [{ supplierId: 5, vendorCode: "V5", show: true, score: true }] };
    expect(frozenScore(snap, 5, { id: 1, code: "101", name: "G" })).toEqual({ score: true, why: null });
    expect(frozenScore(snap, 6, { id: 1, code: "101", name: "G" })).toEqual({ score: false, why: "Vendor group G: Score is switched off" });
    expect(frozenScore({ ...snap, suppliers: [{ supplierId: 6, vendorCode: "V6", show: true, score: false }] }, 6, { id: 1, code: "101", name: "G" }))
      .toEqual({ score: false, why: "Supplier: Score is switched off" });
  });

  it("an SAP table is a data source address; an unknown one is refused", () => {
    expect(checkUrl("sap:vms_po_lines")).toBe("sap:vms_po_lines");
    expect(() => checkUrl("sap:vms_unknown")).toThrow(/not an SAP table/);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("Show / Score switches in runs (/api/runs, /api/settings)", () => {
  let evaluator = "";
  let buyer = "";
  let periodId = 0;
  let po = 0;
  const set = async (body: Record<string, unknown>, who = evaluator) => settings(req("/api/settings", { method: "POST", cookie: who, body }));
  const sid = async (v: string) => Number((await sql("select id from supplier where vendor_code = $1", [v])).rows[0].id);
  const gid = async (name: string) => Number((await sql("select id from vendor_group where name = $1", [name])).rows[0].id);
  const run = async () => {
    const r = await POST(req("/api/runs", { method: "POST", cookie: evaluator, body: { action: "create", periodId } }));
    expect(r.status, await r.clone().text()).toBe(201);
    return (await r.json()).runId as number;
  };
  const detail = async (id: number) => (await GET(req(`/api/runs?run=${id}`, { cookie: evaluator }))).json();

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    buyer = await signIn(AS.buyer);
    // The Internal group still carries its old code (= its name), as before the switch to SAP codes.
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('V. Internal Group', 'V. Internal Group', 't', 't'), ('101', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by) values
               ('VINT', 'PT Internal', (select id from vendor_group where code = 'V. Internal Group'), 't', 't'),
               ('VLOC1', 'PT Local 1', (select id from vendor_group where code = '101'), 't', 't'),
               ('VLOC2', 'PT Local 2', (select id from vendor_group where code = '101'), 't', 't')`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('BOX', 'Box', 't', 't')`);
    for (const v of ["VINT", "VLOC1", "VLOC2"]) {
      po++;
      const id = (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                             select $1, '2027-02-10', id, 'IDR', 'Open', 't', 't' from supplier where vendor_code = $2 returning id`, [`PO-S${po}`, v])).rows[0].id;
      await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
                 select $1, 0, id, 10, 'PCS', 1000, 't', 't' from item where item_code = 'BOX'`, [id]);
    }
    periodId = (await (await set({ action: "createPeriod", code: "2027-H1" })).json()).period.id;
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    p.scope = { poValue: { on: true, minIdr: 1, currency: "sap_idr" }, grpoLines: { on: false, min: 10 } };
    expect((await set({ action: "saveParameters", parameters: p })).status).toBe(200);
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await set({ action: "chooseVariant", metric: "price", variantId: Number(price) });
  });

  it("switching a group off hides it at once in a run made before, even after its code changed", async () => {
    const first = await run();
    expect((await detail(first)).suppliers.map((s: { vendorCode: string }) => s.vendorCode).sort()).toEqual(["VINT", "VLOC1", "VLOC2"]);
    // The groups move to SAP codes, then Purchasing switches Internal off.
    await sql("update vendor_group set code = '113' where name = 'V. Internal Group'");
    expect((await set({ action: "setVendorGroup", vendorGroupId: await gid("V. Internal Group"), show: false, score: false })).status).toBe(200);
    const d = await detail(first);
    expect(d.suppliers.map((s: { vendorCode: string }) => s.vendorCode).sort()).toEqual(["VLOC1", "VLOC2"]);
    expect(d.hiddenSuppliers).toBe(1);
    // The run keeps its scores: Score was on when it was made.
    expect((await sql("select in_scope from supplier_score s join supplier x on x.id = s.supplier_id where s.score_run_id = $1 and x.vendor_code = 'VINT'", [first])).rows[0].in_scope).toBe(true);
    // A new run does not score the group.
    const second = await run();
    const vint = (await sql("select in_scope, scope_reason from supplier_score s join supplier x on x.id = s.supplier_id where s.score_run_id = $1 and x.vendor_code = 'VINT'", [second])).rows[0];
    expect(vint).toEqual({ in_scope: false, scope_reason: "Vendor group V. Internal Group: Score is switched off" });
  });

  it("a supplier's own switches win over its group's; Follow group removes them", async () => {
    expect((await set({ action: "setSupplier", supplierId: await sid("VLOC2"), show: true, score: false }, buyer)).status).toBe(403);
    const r = await set({ action: "setSupplier", supplierId: await sid("VLOC2"), show: true, score: false });
    expect(r.status).toBe(200);
    expect((await r.json()).set.supplierSwitches).toMatchObject([{ vendorCode: "VLOC2", show: true, score: false, groupCode: "101" }]);
    // The Internal supplier is scored on its own although its group is off.
    await set({ action: "setSupplier", supplierId: await sid("VINT"), show: true, score: true });
    const id = await run();
    const rows = (await sql(`select x.vendor_code, s.in_scope, s.scope_reason from supplier_score s join supplier x on x.id = s.supplier_id
                              where s.score_run_id = $1 order by 1`, [id])).rows;
    expect(rows).toEqual([
      { vendor_code: "VINT", in_scope: true, scope_reason: null },
      { vendor_code: "VLOC1", in_scope: true, scope_reason: null },
      { vendor_code: "VLOC2", in_scope: false, scope_reason: "Supplier: Score is switched off" },
    ]);
    const shown = (await detail(id)).suppliers.map((s: { vendorCode: string }) => s.vendorCode).sort();
    expect(shown).toEqual(["VINT", "VLOC1", "VLOC2"]);
    // Show off for one supplier hides it at once; Follow group brings it back.
    await set({ action: "setSupplier", supplierId: await sid("VLOC1"), show: false, score: true });
    expect((await detail(id)).suppliers.map((s: { vendorCode: string }) => s.vendorCode)).not.toContain("VLOC1");
    const reset = await (await set({ action: "setSupplier", supplierId: await sid("VLOC1"), reset: true })).json();
    expect(reset.set.supplierSwitches.map((x: { vendorCode: string }) => x.vendorCode)).toEqual(["VINT", "VLOC2"]);
    expect((await detail(id)).suppliers.map((s: { vendorCode: string }) => s.vendorCode)).toContain("VLOC1");
    // The run's frozen copy holds the supplier switches it was made with.
    const snap = (await sql("select settings_snapshot from score_run where id = $1", [id])).rows[0].settings_snapshot;
    expect(snap.suppliers.map((x: { vendorCode: string }) => x.vendorCode).sort()).toEqual(["VINT", "VLOC2"]);
    expect(snap.vendorGroups.find((g: { code: string }) => g.code === "113")).toMatchObject({ vendorGroupId: await gid("V. Internal Group"), score: false });
    const audit = (await sql("select action, after from audit_log where action like 'settings.supplier.%' order by id")).rows.map((a) => a.action);
    expect(audit).toEqual(["settings.supplier.update", "settings.supplier.update", "settings.supplier.update", "settings.supplier.reset"]);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("SAP tables written by n8n (schema sap, data sources sap:...)", () => {
  let admin = "";
  let evaluator = "";
  const post = (cookie: string, body: Record<string, unknown>) => uploads(req("/api/uploads", { method: "POST", cookie, body }));

  beforeAll(async () => {
    await freshDatabase();
    admin = await signIn(AS.admin);
    evaluator = await signIn(AS.evaluator);
    // What n8n writes: the SAP query aliases as columns.
    await sql(`insert into sap.vms_suppliers (vendor_code, name, vendor_group_code, vendor_group_name, country, sap_active, batch, batch_rows) values
               ('VS1', 'PT Satu', '101', 'V. Local Material', 'ID', 'Y', '2026-12-24T01:00:00Z', 2),
               ('VS2', 'Two Ltd', '102', 'V. Import Material', 'CN', 'Y', '2026-12-24T01:00:00Z', 2)`);
    await sql(`insert into sap.vms_items (item_code, description, inventory_uom, item_group) values ('IT1', 'Resin', 'KG', 'Resin')`);
    await sql(`insert into sap.vms_po_lines (po_doc_entry, line_no, po_no, po_date, vendor_code, currency, po_cancelled, po_status, item_code, qty, uom,
                                             line_total_idr, line_total_foreign, line_status, required_date, eta, eta_rev1, direct_pr_no) values
               (11, 0, '26000011', '2027-01-05', 'VS1', 'IDR', 'N', 'O', 'IT1', 10, 'KG', 1000000, 0, 'O', '2027-01-20', '2027-01-18', null, 'PR-1'),
               (12, 0, '26000012', '2027-01-06', 'VS2', 'USD', 'N', 'C', 'IT1', 10, 'KG', 1600000, 100, 'C', '2027-02-01', '2027-01-25', '2027-01-30', null),
               (13, 0, '26000013', '2027-01-07', 'VS1', 'IDR', 'Y', 'C', 'IT1', 5, 'KG', 500000, 0, 'C', null, null, null, null)`);
    await sql(`insert into sap.vms_mrreg_lines (sap_doc_entry, line_no, mrreg_no, vendor_code, item_code, po_no, po_line_no, uom, qty_reg, open_qty_reg, mrreg_date, mrreg_status)
               values (31, 0, 'MR-31', 'VS2', 'IT1', '26000012', 0, 'KG', 10, 0, '2027-01-31', 'CLOSED')`);
    await sql(`insert into sap.vms_grpo_lines (sap_doc_entry, line_no, grpo_no, grpo_date, vendor_code, qty, grpo_status, uom, po_no, po_line_no, po_doc_entry, mrreg_no)
               values (21, 0, '27000021', '2027-02-01', 'VS2', 10, 'O', 'KG', '26000012', 0, 12, 'MR-31')`);
    await sql(`insert into sap.vms_grpo_returns (return_doc_entry, return_line_no, return_date, grpo_doc_entry, grpo_line_no, return_qty)
               values (41, 0, '2027-02-03', 21, 0, 1.5), (42, 0, '2027-02-05', 21, 0, 0.5)`);
  });

  it("the migration makes one data source per SAP table, mapped one to one", async () => {
    const rows = (await sql("select name, url, mapping from data_source where url like 'sap:%' order by id")).rows;
    expect(rows.map((r) => r.url)).toEqual(["sap:vms_suppliers", "sap:vms_items", "sap:vms_po_lines", "sap:vms_mrreg_lines", "sap:vms_grpo_lines"]);
    expect(rows[2].mapping.po.line_total_idr).toEqual({ field: "line_total_idr" });
  });

  it("Load all SAP tables fills the app's tables in order, with SAP's IDR amount, ETA revisions and returns", async () => {
    expect((await post(evaluator, { action: "sapLoadAll" })).status).toBe(403);
    const r = await post(admin, { action: "sapLoadAll" });
    expect(r.status, await r.clone().text()).toBe(200);
    const out = await r.json();
    expect(out.problems).toEqual([]);
    expect(out.loaded.map((l: { dataType: string; rowsOk: number; rowsError: number }) => [l.dataType, l.rowsOk, l.rowsError]))
      .toEqual([["supplier", 2, 0], ["item", 1, 0], ["po", 3, 0], ["mrreg", 1, 0], ["grpo", 1, 0]]);

    const pos = (await sql(`select o.po_no, o.currency, o.doc_status, l.line_total::float8 as total, l.line_total_idr::float8 as idr,
                                   to_char(l.eta, 'YYYY-MM-DD') as eta, to_char(l.eta_first, 'YYYY-MM-DD') as eta_first, l.line_status, l.pr_no
                              from purchase_order o join po_line l on l.purchase_order_id = o.id order by o.po_no`)).rows;
    expect(pos).toEqual([
      { po_no: "26000011", currency: "IDR", doc_status: "Open", total: 1000000, idr: 1000000, eta: "2027-01-18", eta_first: "2027-01-18", line_status: "Open", pr_no: "PR-1" },
      { po_no: "26000012", currency: "USD", doc_status: "Closed", total: 100, idr: 1600000, eta: "2027-01-30", eta_first: "2027-01-25", line_status: "Closed", pr_no: null },
      { po_no: "26000013", currency: "IDR", doc_status: "Cancelled", total: 500000, idr: 500000, eta: null, eta_first: null, line_status: "Closed", pr_no: null },
    ]);
    expect((await sql("select g.grpo_no, l.qty::float8 as qty, l.returned_qty::float8 as returned, l.mrreg_no from grpo g join grpo_line l on l.grpo_id = g.id")).rows)
      .toEqual([{ grpo_no: "27000021", qty: 10, returned: 2, mrreg_no: "MR-31" }]);
    expect((await sql("select mrreg_no, po_line_id is not null as linked, status from mrreg_line")).rows).toEqual([{ mrreg_no: "MR-31", linked: true, status: "CLOSED" }]);
    expect((await sql("select g.code, g.name from supplier s join vendor_group g on g.id = s.vendor_group_id order by s.vendor_code")).rows)
      .toEqual([{ code: "101", name: "V. Local Material" }, { code: "102", name: "V. Import Material" }]);
    // The SAP table is the original record: no second copy is kept.
    expect(Number((await sql("select count(*) from source_record")).rows[0].count)).toBe(0);
  });

  it("a revised ETA from SAP updates the ETA and keeps SAP's first ETA", async () => {
    await sql("update sap.vms_po_lines set eta_rev2 = '2027-02-04' where po_doc_entry = 12");
    expect((await sql("select loaded_at > now() - interval '1 minute' as fresh from sap.vms_po_lines where po_doc_entry = 12")).rows[0].fresh).toBe(true);
    expect((await post(admin, { action: "sapLoadAll" })).status).toBe(200);
    expect((await sql(`select to_char(eta, 'YYYY-MM-DD') as eta, to_char(eta_first, 'YYYY-MM-DD') as eta_first from po_line l
                         join purchase_order o on o.id = l.purchase_order_id where o.po_no = '26000012'`)).rows[0])
      .toEqual({ eta: "2027-02-04", eta_first: "2027-01-25" });
  });
});
