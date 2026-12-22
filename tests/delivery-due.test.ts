import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { bandPoints, comeDate, dueFor, evaluateDueLine, type DueLineInput } from "../api/_lib/runs/delivery-due";
import { DEFAULT_PARAMETERS, checkParameters, type Parameters } from "../api/_lib/settings/parameters";
import { describeFormula } from "../api/_lib/settings/formula-text";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Release 1.1 slice 17 (user request 22 Dec 2026): Delivery "Due vs actual date", no lead time.
// Local: ETA vs ATA (MRReg). Import: ETD (line, else PO header) vs ATD (Spreadsheet P1).
// Every code, name and number below is made up.

const D = DEFAULT_PARAMETERS.delivery;
const line = (over: Partial<DueLineInput> = {}): DueLineInput => ({
  poLineId: 1, poNo: "P-1", lineNo: 0, itemId: 1, itemCode: "IT", poDate: "2027-01-02", localImport: "Local", qty: 100,
  dates: { required_first: "2027-01-20", required_latest: "2027-01-25", eta_first: "2027-01-10", eta_latest: "2027-01-15", etd_first: null, etd_latest: null },
  etdFromHeader: false, arrivals: [], departures: [], receipts: [], ...over,
});

describe("Delivery rules, Due vs actual date (pure)", () => {
  it("due date: Local first ETA by default, latest when chosen; Import ETD; a missing one is not counted unless the fallback is on", () => {
    expect(dueFor(line(), D)).toMatchObject({ date: "2027-01-10", basis: "ETA in SAP, first" });
    expect(dueFor(line(), { ...D, localDue: "eta_latest" }).date).toBe("2027-01-15");
    const imp = line({ localImport: "Import", etdFromHeader: true, dates: { ...line().dates, etd_first: "2027-01-05", etd_latest: "2027-01-06" } });
    expect(dueFor(imp, D)).toMatchObject({ date: "2027-01-05", basis: "ETD in SAP, first (PO header)" });
    const noEta = line({ dates: { ...line().dates, eta_first: null, eta_latest: null } });
    expect(dueFor(noEta, D)).toMatchObject({ date: null, missing: "No ETA in SAP on the line" });
    expect(dueFor(noEta, { ...D, noDueDate: "required_date" }).date).toBe("2027-01-20");
  });

  it("come date: when the cumulated quantity first reaches 95 %; a delivery without quantity is the whole line", () => {
    const a = [{ doc: "M2", date: "2027-01-12", qty: 50 }, { doc: "M1", date: "2027-01-09", qty: 40 }, { doc: "M3", date: "2027-01-20", qty: 10 }];
    expect(comeDate(a, 100, 95)).toEqual({ date: "2027-01-20", qty: 100 });
    expect(comeDate(a, 100, 90)).toEqual({ date: "2027-01-12", qty: 90 }); // exactly 90 % counts
    expect(comeDate([{ doc: "P1", date: "2027-01-03", qty: null }], 100, 95).date).toBe("2027-01-03");
    expect(comeDate([{ doc: "M", date: null, qty: 100 }], 100, 95).date).toBeNull();
  });

  it("points by band of days late after the tolerance; default 0 days = 100, later = 0", () => {
    expect(bandPoints(0, D)).toBe(100);
    expect(bandPoints(1, D)).toBe(0);
    const bands = { ...D, bands: [{ upToDaysLate: 0, points: 100 }, { upToDaysLate: 7, points: 50 }], laterPoints: 10 };
    expect([bandPoints(3, bands), bandPoints(8, bands)]).toEqual([50, 10]);
  });

  it("a line: on time, late, within the tolerance, not come yet, not come and past due, no due date", () => {
    const run = "2027-03-01";
    const onTime = evaluateDueLine(line({ arrivals: [{ doc: "M1", date: "2027-01-10", qty: 100 }] }), run, D);
    expect(onTime).toMatchObject({ status: "counted", points: 1, detail: { daysLate: 0, linePoints: 100, actualDate: "2027-01-10", actualBasis: "ATA: arrival registered (MRReg)" } });
    const late = evaluateDueLine(line({ arrivals: [{ doc: "M1", date: "2027-01-12", qty: 100 }] }), run, D);
    expect(late).toMatchObject({ status: "counted", points: 0, detail: { daysLate: 2 } });
    expect(evaluateDueLine(line({ arrivals: [{ doc: "M1", date: "2027-01-12", qty: 100 }] }), run, { ...D, toleranceDays: 2 }).points).toBe(1);
    // 80 % arrived before the due date, the rest later: the line has come when 95 % is reached.
    const split = evaluateDueLine(line({ arrivals: [{ doc: "M1", date: "2027-01-08", qty: 80 }, { doc: "M2", date: "2027-01-14", qty: 20 }] }), run, D);
    expect(split.detail).toMatchObject({ actualDate: "2027-01-14", daysLate: 4 });
    expect(evaluateDueLine(line(), "2027-01-10", D)).toMatchObject({ status: "not_counted_yet", detail: { reason: "Not come yet (0% so far); due 2027-01-10" } });
    // Default (interim): not come and past due is "not counted yet", so a feed not loaded (P1) costs nobody points.
    expect(evaluateDueLine(line(), run, D)).toMatchObject({ status: "not_counted_yet", detail: { reason: "Not come by 2027-03-01 (0% so far); past due" } });
    expect(evaluateDueLine(line(), run, { ...D, notArrived: "late" })).toMatchObject({ status: "counted", points: 0, detail: { daysLate: 50 } });
    const noDue = evaluateDueLine(line({ dates: { ...line().dates, eta_first: null, eta_latest: null }, arrivals: [{ doc: "M1", date: "2027-01-10", qty: 100 }] }), run, D);
    expect(noDue).toMatchObject({ status: "not_counted_yet", points: null, detail: { dueDate: null, reason: "No ETA in SAP on the line" } });
  });

  it("an Import line uses ATD from Spreadsheet P1, not the MRReg arrival; the actual date is a setting", () => {
    const imp = line({
      localImport: "Import", dates: { ...line().dates, etd_first: "2027-01-05", etd_latest: "2027-01-05" },
      departures: [{ doc: "BL-1", date: "2027-01-05", qty: null }], arrivals: [{ doc: "M1", date: "2027-02-10", qty: 100 }],
    });
    expect(evaluateDueLine(imp, "2027-03-01", D)).toMatchObject({ points: 1, detail: { actualBasis: "ATD: departure (Spreadsheet P1)", daysLate: 0 } });
    expect(evaluateDueLine(imp, "2027-03-01", { ...D, importActual: "ata" }).detail).toMatchObject({ daysLate: 36 });
  });

  it("slice 18: the formula reads in words with the numbers in force", () => {
    const text = describeFormula("delivery", "DELIVERY_DUE_VS_ACTUAL", { ...DEFAULT_PARAMETERS, delivery: { ...D, localDue: "eta_latest", toleranceDays: 2 } }).join(" ");
    expect(text).toContain("Local lines. Due: ETA in SAP, latest. Came: ATA: arrival registered (MRReg).");
    expect(text).toContain("less 2 days tolerance");
    expect(text).toContain("No lead time is used.");
    expect(describeFormula("price", null, DEFAULT_PARAMETERS)).toEqual(["Not chosen yet (OPEN-1). Must be chosen before a run."]);
  });

  it("settings saved before slice 17 load with the new defaults; bad choices and bands are refused", () => {
    const old = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS)) as Record<string, Record<string, unknown>>;
    for (const k of ["localDue", "importDue", "noDueDate", "localActual", "importActual", "notArrived", "bands", "laterPoints"]) delete old.delivery[k];
    const r = checkParameters(old);
    expect(r.problems).toEqual([]);
    expect(r.value.delivery).toEqual(D);
    const bad = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS)) as Parameters;
    (bad.delivery as unknown as Record<string, unknown>).localDue = "lead_time";
    bad.delivery.bands = [{ upToDaysLate: 5, points: 50 }, { upToDaysLate: 3, points: 80 }];
    const fields = checkParameters(bad).problems.map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(["delivery.localDue", "delivery.bands"]));
  });
});

describe.skipIf(!TEST_DATABASE_URL)("Delivery Due vs actual date in a run (/api/runs)", () => {
  let evaluator = "";
  let runId = 0;
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('GL', 'V. Local Material', 't', 't'), ('GI', 'V. Import Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v.c, 'PT ' || v.c, g.id, 't', 't' from (values ('VLOC', 'GL'), ('VIMP', 'GI'), ('VNODATE', 'GL')) v(c, grp) join vendor_group g on g.code = v.grp`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('IT', 'Item', 't', 't')`);
    for (const r of (await sql("select id, vendor_code from supplier")).rows) ids[r.vendor_code] = Number(r.id);
    // A lead time is loaded but must not be read by the new formula.
    await sql(`insert into lead_time (supplier_id, item_id, lead_time_days, valid_from, created_by, updated_by) values ($1, null, 1, '2026-01-01', 't', 't')`, [ids.VLOC]);

    const po = async (vendor: string, no: string, date: string, l: { eta?: string; etd?: string; etdHeader?: string; required?: string }) => {
      await sql(`with o as (insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, etd_header, etd_header_first, created_by, updated_by)
                            values ($1, $2, $3, 'IDR', 'Closed', $6, $6, 't', 't') returning id)
                 insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, eta, eta_first, etd, etd_first, required_date, required_date_first, created_by, updated_by)
                 select o.id, 0, (select id from item), 100, 'PCS', 1000000, $4, $4, $5, $5, $7, $7, 't', 't' from o`,
        [no, date, ids[vendor], l.eta ?? null, l.etd ?? null, l.etdHeader ?? null, l.required ?? null]);
    };
    const mrreg = async (no: string, poNo: string, date: string, qty: number, status = "CLOSED") =>
      sql(`insert into mrreg_line (mrreg_no, line_no, mrreg_date, supplier_id, item_id, po_no, po_line_no, po_line_id, qty_reg, status, created_by, updated_by)
           select $1, 0, $3, o.supplier_id, l.item_id, o.po_no, 0, l.id, $4, $5, 't', 't'
             from purchase_order o join po_line l on l.purchase_order_id = o.id where o.po_no = $2`, [no, poNo, date, qty, status]);
    const grpo = async (no: string, poNo: string, date: string) =>
      sql(`with g as (insert into grpo (grpo_no, grpo_date, supplier_id, created_by, updated_by)
                      select $1, $3, supplier_id, 't', 't' from purchase_order where po_no = $2 returning id)
           insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by)
           select g.id, 0, l.id, 100, 't', 't' from g, po_line l join purchase_order o on o.id = l.purchase_order_id where o.po_no = $2`, [no, poNo, date]);

    // VLOC (Local): 4 lines due in 2027-H1 by ETA. L1 on time, L2 two days late, L3 on time only
    // because a cancelled MRReg is ignored (it would have been earlier anyway), L4 not counted: no ETA.
    await po("VLOC", "L1", "2027-01-05", { eta: "2027-02-01" }); await mrreg("M1", "L1", "2027-02-01", 100); await grpo("G1", "L1", "2027-02-02");
    await po("VLOC", "L2", "2027-01-05", { eta: "2027-02-01" }); await mrreg("M2", "L2", "2027-02-03", 100);
    await po("VLOC", "L3", "2027-01-05", { eta: "2027-03-01" }); await mrreg("M3X", "L3", "2027-02-20", 100, "Cancelled"); await mrreg("M3", "L3", "2027-03-01", 100);
    await po("VLOC", "L4", "2027-02-05", { required: "2027-03-15" }); await mrreg("M4", "L4", "2027-03-10", 100);
    // VIMP (Import): ETD only on the header (line has none); P1 says departed 2 days after; MRReg much later.
    await po("VIMP", "I1", "2027-01-05", { etdHeader: "2027-02-10" });
    await sql(`insert into p1_line (po_no, po_line_no, reference, atd, atd_first, created_by, updated_by) values ('I1', null, 'BL-9', '2027-02-10', '2027-02-10', 't', 't')`);
    await mrreg("M9", "I1", "2027-03-20", 100);
    // VNODATE: a line with no ETA at all.
    await po("VNODATE", "N1", "2027-02-05", { required: "2027-03-01" });

    const set = (await (await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "createPeriod", code: "2027-H1" } }))).json());
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    p.scope.poValue.minIdr = 1;
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "saveParameters", parameters: p } }));
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "chooseVariant", metric: "price", variantId: Number(price) } }));
    const run = await POST(req("/api/runs", { method: "POST", cookie: evaluator, body: { action: "create", periodId: set.period.id } }));
    expect(run.status, await run.clone().text()).toBe(201);
    runId = (await run.json()).runId;
  });

  const detail = async () => (await GET(req(`/api/runs?run=${runId}`, { cookie: evaluator }))).json();
  const drill = async (vendor: string) => (await GET(req(`/api/runs?run=${runId}&supplier=${ids[vendor]}`, { cookie: evaluator }))).json();

  it("the run uses the new formula: Local 2 of 3 counted lines on time = 66.7; the line without ETA is not counted; no lead time read", async () => {
    const snap = (await sql("select settings_snapshot->'variants'->>'delivery' as v from score_run where id = $1", [runId])).rows[0].v;
    expect(snap).toBe("DELIVERY_DUE_VS_ACTUAL");
    // The formula in words is frozen with the run (slice 18).
    const frozen = (await sql("select settings_snapshot->'formulaText'->'delivery' as t from score_run where id = $1", [runId])).rows[0].t;
    expect((await detail()).run.settings.formulas.delivery).toEqual(frozen);
    const loc = (await detail()).suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VLOC");
    expect(loc.delivery).toBeCloseTo(66.6667, 3);
    const lines = (await drill("VLOC")).lines.filter((l: { metric: string }) => l.metric === "delivery");
    const by = Object.fromEntries(lines.map((l: { poNo: string }) => [l.poNo, l]));
    expect(by.L1).toMatchObject({ status: "counted", dueDate: "2027-02-01", actualDate: "2027-02-01", daysLate: 0, linePoints: 100, dueBasis: "ETA in SAP, first" });
    expect(by.L2).toMatchObject({ status: "counted", daysLate: 2, linePoints: 0 });
    expect(by.L3).toMatchObject({ actualDate: "2027-03-01", daysLate: 0, deliveries: [{ doc: "M3/0", date: "2027-03-01", qty: 100 }] });
    expect(by.L4).toMatchObject({ status: "not_counted_yet", dueDate: null, reason: "No ETA in SAP on the line" });
    expect((await sql("select count(*)::int as n from lead_time_estimate where score_run_id = $1", [runId])).rows[0].n).toBe(0);
  });

  it("Import scores ETD from the PO header against the P1 departure, not the arrival", async () => {
    const imp = (await detail()).suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VIMP");
    expect(imp.delivery).toBe(100);
    const l = (await drill("VIMP")).lines.find((x: { metric: string }) => x.metric === "delivery");
    expect(l).toMatchObject({ localImport: "Import", dueBasis: "ETD in SAP, first (PO header)", actualBasis: "ATD: departure (Spreadsheet P1)", actualDate: "2027-02-10" });
  });

  it("a supplier with no due date anywhere: Delivery n/a with the reason, and a data issue", async () => {
    const s = (await detail()).suppliers.find((x: { vendorCode: string }) => x.vendorCode === "VNODATE");
    expect(s.delivery).toBeNull();
    expect(s.naReasons.delivery).toMatch(/1 PO line\(s\) have no due date/);
    const issues = (await sql("select message from data_issue where score_run_id = $1 and issue_type = 'missing_due_date' order by message", [runId])).rows;
    expect(issues.map((i) => i.message.split(":")[0])).toEqual(["VLOC", "VNODATE"]);
  });

  it("switching the fallback to the PO line delivery date (a setting, no code) counts those lines in the next run only", async () => {
    const before = (await detail()).suppliers.find((x: { vendorCode: string }) => x.vendorCode === "VLOC").delivery;
    const general = (await sql("select parameters from setting_set where period_id is null and deleted_at is null")).rows[0].parameters;
    general.delivery.noDueDate = "required_date";
    const saved = await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "saveParameters", parameters: general } }));
    expect(saved.status).toBe(200);
    const periodId = (await sql("select period_id from score_run where id = $1", [runId])).rows[0].period_id;
    const run2 = (await (await POST(req("/api/runs", { method: "POST", cookie: evaluator, body: { action: "create", periodId: Number(periodId) } }))).json()).runId;
    const d2 = await (await GET(req(`/api/runs?run=${run2}`, { cookie: evaluator }))).json();
    // L4 is now due 2027-03-15 and arrived 03-10: on time → 3 of 4.
    expect(d2.suppliers.find((x: { vendorCode: string }) => x.vendorCode === "VLOC").delivery).toBe(75);
    expect((await detail()).suppliers.find((x: { vendorCode: string }) => x.vendorCode === "VLOC").delivery).toBe(before);
  });
});
