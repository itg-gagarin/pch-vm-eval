import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { addDays, dueDate, evaluateLine, median, pickAgreed, roundUpLeadTime, type LineInput } from "../api/_lib/runs/delivery";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 5 (F-04; REQ-010, SPEC 3.4). Every code, name and number below is made up.

const D = DEFAULT_PARAMETERS.delivery; // 95%, 0 tolerance days, steps 7 … 150, 3 POs for an item median
const steps = D.leadTimeBucketsDays;

function line(over: Partial<LineInput> = {}): LineInput {
  return {
    poLineId: 1, poNo: "PO-1", lineNo: 0, itemId: 1, itemCode: "IT-1", poDate: "2027-02-01", requiredDate: null,
    docStatus: "Closed", qty: 100, receipts: [{ date: "2027-02-10", goodQty: 100 }], ...over,
  };
}
const agreed = { days: 14, source: "agreed_supplier" as const };

describe("Delivery rules (pure)", () => {
  // SPEC 5, slice 5 check 3.
  it("a lead-time estimate of 16 days is rounded up to 21; exact steps stay; above 150 keeps its own value", () => {
    expect(roundUpLeadTime(16, steps)).toBe(21);
    expect(roundUpLeadTime(14, steps)).toBe(14);
    expect(roundUpLeadTime(0, steps)).toBe(7);
    expect(roundUpLeadTime(30.5, steps)).toBe(45);
    expect(roundUpLeadTime(151.5, steps)).toBe(152); // Q-07
  });

  it("median: middle value, or the mean of the two middle values", () => {
    expect(median([9, 1, 5])).toBe(5);
    expect(median([10, 2, 20, 4])).toBe(7);
    expect(median([])).toBeNull();
  });

  it("due date is the later of the required date and PO date + lead time", () => {
    expect(dueDate("2027-02-01", "2027-02-10", 14)).toBe("2027-02-15");
    expect(dueDate("2027-02-01", "2027-03-01", 14)).toBe("2027-03-01");
    expect(dueDate("2027-02-01", null, 14)).toBe("2027-02-15");
    expect(dueDate("2027-02-01", "2027-02-05", null)).toBe("2027-02-05");
    expect(dueDate("2027-02-01", null, null)).toBeNull();
    expect(addDays("2027-02-20", 14)).toBe("2027-03-06");
  });

  it("the agreed lead time valid on the PO date applies, item-specific before supplier-wide", () => {
    const rows = [
      { itemId: null, days: 30, validFrom: "2026-01-01" },
      { itemId: 7, days: 21, validFrom: "2027-01-01" },
      { itemId: 7, days: 45, validFrom: "2027-06-01" },
    ];
    expect(pickAgreed(rows, 7, "2027-03-01")?.days).toBe(21);
    expect(pickAgreed(rows, 7, "2027-07-01")?.days).toBe(45);
    expect(pickAgreed(rows, 7, "2026-12-01")?.days).toBe(30);
    expect(pickAgreed(rows, 8, "2027-03-01")?.days).toBe(30);
    expect(pickAgreed(rows, 8, "2025-12-01")).toBeNull();
  });

  // SPEC 5, slice 5 check 2.
  it("94% of the quantity by the due date is not on time and complete; 95% is", () => {
    const due = "2027-02-15";
    expect(evaluateLine(line({ receipts: [{ date: "2027-02-15", goodQty: 94 }] }), due, agreed, D).points).toBe(0);
    expect(evaluateLine(line({ receipts: [{ date: "2027-02-15", goodQty: 95 }] }), due, agreed, D).points).toBe(1);
    // Fractions: 95% of 7 = 6.65.
    expect(evaluateLine(line({ qty: 7, receipts: [{ date: "2027-02-01", goodQty: 6.65 }] }), due, agreed, D).points).toBe(1);
  });

  it("only receipts by the due date (plus tolerance) count, net of returns", () => {
    const due = "2027-02-15";
    const late = line({ receipts: [{ date: "2027-02-15", goodQty: 50 }, { date: "2027-02-16", goodQty: 50 }] });
    const r = evaluateLine(late, due, agreed, D);
    expect(r).toMatchObject({ status: "counted", points: 0, detail: { qtyByDue: 50, pctByDue: 50 } });
    expect(evaluateLine(late, due, agreed, { ...D, toleranceDays: 1 }).points).toBe(1);
    // A receipt of 100 with 10 returned is 90 good: below 95%.
    expect(evaluateLine(line({ receipts: [{ date: "2027-02-10", goodQty: 90 }] }), due, agreed, D).points).toBe(0);
  });

  it("a line with no GRPO, or a PO that is not Closed, or no due date is not counted yet, with the reason", () => {
    expect(evaluateLine(line({ receipts: [] }), "2027-02-15", agreed, D)).toMatchObject({ status: "not_counted_yet", points: null, detail: { reason: "No GRPO yet" } });
    expect(evaluateLine(line({ docStatus: "Open" }), "2027-02-15", agreed, D).detail.reason).toBe("PO is Open, not Closed");
    expect(evaluateLine(line(), null, { days: null, source: "none" }, D).detail.reason).toMatch(/No due date/);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("Delivery in a run (/api/runs)", () => {
  let evaluator = "";
  let runId = 0;
  const ids: Record<string, number> = {};

  /** One PO with one line; receipts as [date, qty, returned]. */
  async function po(vendor: string, poNo: string, poDate: string, item: string, qty: number, receipts: [string, number, number?][], o: { required?: string; status?: string } = {}) {
    const p = (await sql(
      `insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
       select $1, $2, id, 'IDR', $3, 't', 't' from supplier where vendor_code = $4 returning id`,
      [poNo, poDate, o.status ?? "Closed", vendor],
    )).rows[0].id;
    const l = (await sql(
      `insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, required_date, created_by, updated_by)
       select $1, 0, id, $2, 'PCS', 10000000, $3, 't', 't' from item where item_code = $4 returning id`,
      [p, qty, o.required ?? null, item],
    )).rows[0].id;
    for (const [n, [date, q, ret]] of receipts.entries()) {
      const g = (await sql(
        `insert into grpo (grpo_no, grpo_date, supplier_id, created_by, updated_by)
         select $1, $2, id, 't', 't' from supplier where vendor_code = $3 returning id`,
        [`GR-${poNo}-${n}`, date, vendor],
      )).rows[0].id;
      await sql(`insert into grpo_line (grpo_id, line_no, po_line_id, qty, returned_qty, created_by, updated_by) values ($1, 0, $2, $3, $4, 't', 't')`, [g, l, q, ret ?? 0]);
    }
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    const divHead = await signIn(AS.divHead);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G10', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v, 'PT ' || v, (select id from vendor_group), 't', 't' from unnest(array['VASIA', 'VEST', 'VNONE']) v`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('GLUE', 'Glue', 't', 't'), ('BOX', 'Box', 't', 't')`);
    for (const r of (await sql("select id, vendor_code from supplier")).rows) ids[r.vendor_code] = Number(r.id);
    for (const r of (await sql("select id, item_code from item")).rows) ids[r.item_code] = Number(r.id);

    // VASIA: agreed lead time 14 days. 14 counted lines due in 2027-H1 (13 here + PO-A18 below),
    // 13 on time; one more line due in the period without any GRPO → "not counted yet" (like the
    // ASIATECH check).
    await sql(`insert into lead_time (supplier_id, item_id, lead_time_days, valid_from, created_by, updated_by) values ($1, null, 14, '2026-01-01', 't', 't')`, [ids.VASIA]);
    for (let n = 1; n <= 13; n++) {
      const poDate = `2027-0${1 + (n % 5)}-0${1 + (n % 9)}`;
      await po("VASIA", `PO-A${n}`, poDate, "GLUE", 100, [[n === 13 ? addDays(poDate, 15) : addDays(poDate, 10), 100]]);
    }
    await po("VASIA", "PO-A15", "2027-03-01", "GLUE", 100, []);
    // A line due after the period (PO date 20 June + 14 days) is not in this period.
    await po("VASIA", "PO-A16", "2027-06-20", "GLUE", 100, [["2027-06-25", 100]]);
    // An Open PO with a receipt: not counted yet.
    await po("VASIA", "PO-A17", "2027-04-01", "GLUE", 100, [["2027-04-05", 100]], { status: "Open" });
    // Required date later than PO date + lead time: the required date is the due date.
    await po("VASIA", "PO-A18", "2027-02-01", "GLUE", 100, [["2027-03-20", 100]], { required: "2027-03-31" });

    // VEST: no agreed lead time. History (2026): BOX received after 10, 16, 20 days on 3 POs → item
    // median 16 → 21 days. GLUE has 1 PO in history → supplier median over all 4 lines = 18 → 21.
    await po("VEST", "PO-E1", "2026-09-01", "BOX", 10, [["2026-09-11", 10]]);
    await po("VEST", "PO-E2", "2026-10-01", "BOX", 10, [["2026-10-17", 10]]);
    await po("VEST", "PO-E3", "2026-11-01", "BOX", 10, [["2026-11-21", 10]]);
    await po("VEST", "PO-E4", "2026-08-01", "GLUE", 10, [["2026-08-29", 10]]);
    // In the period: BOX received on day 21 (on time with 21), GLUE on day 22 (late with 21);
    // returns: 10 received, 1 returned = 90%.
    await po("VEST", "PO-E5", "2027-02-01", "BOX", 10, [["2027-02-22", 10]]);
    await po("VEST", "PO-E6", "2027-02-01", "GLUE", 10, [["2027-02-23", 10]]);
    await po("VEST", "PO-E7", "2027-03-01", "BOX", 10, [["2027-03-05", 10, 1]]);

    // VNONE: no lead time, no receipts before the period, no required date → no due date.
    await po("VNONE", "PO-N1", "2027-05-01", "BOX", 10, []);

    // Settings for 2027-H1, approved.
    const set = (await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "createPeriod", code: "2027-H1" } })).then((r) => r.json())).set;
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    p.scope.poValue.minIdr = 1; // everyone with a PO is in scope
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "saveParameters", setId: set.id, parameters: p } }));
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "chooseVariant", setId: set.id, metric: "price", variantId: Number(price) } }));
    const ok = await settings(req("/api/settings", { method: "POST", cookie: divHead, body: { action: "approve", setId: set.id } }));
    expect(ok.status).toBe(200);
    const run = await POST(req("/api/runs", { method: "POST", cookie: evaluator, body: { action: "create", periodId: set.period.id } }));
    expect(run.status, await run.clone().text()).toBe(201);
    runId = (await run.json()).runId;
  });

  const detail = async () => (await GET(req(`/api/runs?run=${runId}`, { cookie: evaluator }))).json();
  const drill = async (vendor: string) => (await GET(req(`/api/runs?run=${runId}&supplier=${ids[vendor]}`, { cookie: evaluator }))).json();

  // SPEC 5, slice 5 check 1 (made-up twin of the ASIATECH example).
  it("13 of 14 counted lines on time = 92.9; the line with no GRPO is not counted yet", async () => {
    const d = await detail();
    const a = d.suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VASIA");
    expect(a.delivery).toBeCloseTo(92.8571, 3);
    const dr = await drill("VASIA");
    const del = dr.lines.filter((l: { metric: string }) => l.metric === "delivery");
    const byPo = Object.fromEntries(del.map((l: { poNo: string }) => [l.poNo, l]));
    expect(byPo["PO-A15"]).toMatchObject({ status: "not_counted_yet", reason: "No GRPO yet" });
    expect(byPo["PO-A17"]).toMatchObject({ status: "not_counted_yet", reason: "PO is Open, not Closed" });
    expect(byPo["PO-A16"]).toBeUndefined(); // due 4 July 2027: next period
    expect(byPo["PO-A18"]).toMatchObject({ status: "counted", points: 1, dueDate: "2027-03-31", leadTimeSource: "agreed_supplier" });
    expect(byPo["PO-A13"]).toMatchObject({ status: "counted", points: 0, leadTimeDays: 14 });
    expect(a.deliveryCounted).toBe(14);
    expect(a.deliveryWaiting).toBe(2);
  });

  it("estimates: item median with 3 or more POs, else the supplier median, rounded up; stored with the run", async () => {
    const dr = await drill("VEST");
    expect(dr.estimates).toEqual([
      { itemCode: null, poCount: 4, medianDays: 18, roundedDays: 21 },
      { itemCode: "BOX", poCount: 3, medianDays: 16, roundedDays: 21 },
    ]);
    const byPo = Object.fromEntries(dr.lines.filter((l: { metric: string }) => l.metric === "delivery").map((l: { poNo: string }) => [l.poNo, l]));
    expect(byPo["PO-E5"]).toMatchObject({ leadTimeSource: "estimate_item", leadTimeDays: 21, dueDate: "2027-02-22", points: 1 });
    expect(byPo["PO-E6"]).toMatchObject({ leadTimeSource: "estimate_supplier", leadTimeDays: 21, dueDate: "2027-02-22", points: 0 });
    expect(byPo["PO-E7"]).toMatchObject({ points: 0, qtyByDue: 9, pctByDue: 90 }); // return counted off
    const d = await detail();
    expect(d.suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VEST").delivery).toBeCloseTo(33.3333, 3);
  });

  it("no counted line: Delivery is n/a with the reason; lines without a due date are a data issue", async () => {
    const d = await detail();
    const n = d.suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VNONE");
    expect(n.delivery).toBeNull();
    expect(n.naReasons.delivery).toMatch(/No PO line due in the period is counted yet/);
    const issue = d.issues.find((i: { type: string }) => i.type === "missing_lead_time");
    expect(issue.message).toMatch(/^VNONE: 1 PO line\(s\) have no lead time/);
    const list = await (await GET(req(`/api/runs?run=${runId}&lines=not_counted_yet`, { cookie: evaluator }))).json();
    expect(list.lines.map((l: { poNo: string }) => l.poNo).sort()).toEqual(["PO-A15", "PO-A17", "PO-N1"]);
    expect(list.lines.every((l: { status: string; reason: string }) => l.status === "not_counted_yet" && l.reason)).toBe(true);
  });

  it("a buyer cannot read a draft run's lines", async () => {
    const buyer = await signIn(AS.buyer);
    expect((await GET(req(`/api/runs?run=${runId}&supplier=${ids.VASIA}`, { cookie: buyer }))).status).toBe(404);
  });
});
