import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { qualityRate, qualityScore, replyPoints, workingDays } from "../api/_lib/runs/ncf-scores";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 6 (F-05, F-06; REQ-011, REQ-012, SPEC 3.5, 3.6). NCF records here are made up and written
// straight into the tables; in the app they come only from the NCF platform API (Q-34).

const Q = DEFAULT_PARAMETERS.quality;
const R = DEFAULT_PARAMETERS.responsiveness; // 2 → 3, 4 → 2, 7 → 1, else 0; no reply 0 after 7
const none = new Set<string>();

describe("Quality and Responsiveness rules (pure)", () => {
  it("quality table: each limit belongs to its own row", () => {
    expect([0, 0.5, 0.51, 1, 2, 5, 10, 15.2, 20, 30, 30.01].map((r) => qualityScore(r, Q))).toEqual([100, 100, 90, 90, 80, 70, 60, 50, 50, 30, 0]);
  });

  it("weighted rate: glue 450 of 1,900 (23.7%) on 9 of 14 POs → 15.2% → 50 (made-up twin of ASIATECH)", () => {
    const r = qualityRate([
      { itemId: 1, itemCode: "GLUE", grpoQty: 1450, returnQty: 450, pos: 9, ncfNos: ["N1"] },
      { itemId: 2, itemCode: "BOX", grpoQty: 800, returnQty: 0, pos: 5, ncfNos: [] },
    ]);
    expect(r.items[0].receivedQty).toBe(1900);
    expect(r.items[0].rejectPct).toBeCloseTo(23.684, 2);
    expect(r.ratePct).toBeCloseTo(15.226, 2);
    expect(qualityScore(r.ratePct, Q)).toBe(50);
  });

  it("working days skip weekends and holidays; Mon-Sat counts Saturdays", () => {
    // Fri 5 Feb 2027 → Tue 9 Feb: Mon 8, Tue 9 = 2 (Mon-Fri); + Sat 6 = 3 (Mon-Sat).
    expect(workingDays("2027-02-05", "2027-02-09", "mon-fri", none)).toBe(2);
    expect(workingDays("2027-02-05", "2027-02-09", "mon-sat", none)).toBe(3);
    expect(workingDays("2027-02-05", "2027-02-09", "mon-fri", new Set(["2027-02-08"]))).toBe(1);
    expect(workingDays("2027-02-05", "2027-02-05", "mon-fri", none)).toBe(0);
  });

  it("reply points: 0-2 days → 3, over 2-4 → 2, over 4-7 → 1, over 7 → 0", () => {
    const at = (reply: string) => replyPoints({ ncfNo: "N", sentDate: "2027-02-01", replyDate: reply, replyComplete: null }, "2027-06-30", R, "mon-fri", none).points;
    // Mon 1 Feb 2027: Wed 3 = 2 days, Fri 5 = 4, Wed 10 = 7, Thu 11 = 8.
    expect([at("2027-02-01"), at("2027-02-03"), at("2027-02-04"), at("2027-02-05"), at("2027-02-08"), at("2027-02-10"), at("2027-02-11")]).toEqual([3, 3, 2, 2, 1, 1, 0]);
  });

  it("no reply: 0 once more than 7 working days passed by period end, otherwise not scored yet", () => {
    const open = (sent: string) => replyPoints({ ncfNo: "N", sentDate: sent, replyDate: null, replyComplete: null }, "2027-06-30", R, "mon-fri", none);
    expect(open("2027-06-01")).toMatchObject({ status: "counted", points: 0 });
    expect(open("2027-06-25")).toMatchObject({ status: "not_counted_yet", points: null }); // Fri → Wed 30 Jun = 3 days
    // A reply marked not complete scores 0 at once, even near period end (as the Excel prototype does).
    expect(replyPoints({ ncfNo: "N", sentDate: "2027-06-01", replyDate: "2027-06-02", replyComplete: false }, "2027-06-30", R, "mon-fri", none))
      .toMatchObject({ status: "counted", points: 0, detail: { reason: expect.stringMatching(/Reply not complete/) } });
    expect(replyPoints({ ncfNo: "N", sentDate: "2027-06-28", replyDate: "2027-07-05", replyComplete: false }, "2027-06-30", R, "mon-fri", none))
      .toMatchObject({ status: "counted", points: 0 });
  });
});

describe.skipIf(!TEST_DATABASE_URL)("Quality and Responsiveness in a run (/api/runs)", () => {
  let evaluator = "";
  let periodId = 0;

  async function receipt(vendor: string, poNo: string, item: string, qty: number, date = "2027-02-01") {
    const po = (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                           select $1, $2, id, 'IDR', 'Closed', 't', 't' from supplier where vendor_code = $3 returning id`, [poNo, date, vendor])).rows[0].id;
    const line = (await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
                             select $1, 0, id, $2, 'PCS', 10000000, 't', 't' from item where item_code = $3 returning id`, [po, qty, item])).rows[0].id;
    const gr = (await sql(`insert into grpo (grpo_no, grpo_date, supplier_id, created_by, updated_by)
                           select $1, $2, id, 't', 't' from supplier where vendor_code = $3 returning id`, [`GR-${poNo}`, date, vendor])).rows[0].id;
    await sql(`insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by) values ($1, 0, $2, $3, 't', 't')`, [gr, line, qty]);
  }
  async function ncf(vendor: string, no: string, sent: string, replied: string | null, items: [string, number][], status = "CLOSED") {
    const id = (await sql(`insert into ncf (ncf_no, source_id, status, supplier_id, sent_at, responded_at, created_by, updated_by)
                           select $1, $1, $2, id, ($3 || ' 09:00+07')::timestamptz, ($4 || ' 10:00+07')::timestamptz, 'system:ncf-test', 'system:ncf-test'
                             from supplier where vendor_code = $5 returning id`, [no, status, sent, replied, vendor])).rows[0].id;
    for (const [item, ret] of items) {
      await sql(`insert into ncf_item (ncf_id, item_id, qty_return, created_by, updated_by) select $1, id, $2, 't', 't' from item where item_code = $3`, [id, ret, item]);
    }
  }
  async function run() {
    const r = await POST(req("/api/runs", { method: "POST", cookie: evaluator, body: { action: "create", periodId } }));
    expect(r.status, await r.clone().text()).toBe(201);
    const id = (await r.json()).runId;
    const d = await (await GET(req(`/api/runs?run=${id}`, { cookie: evaluator }))).json();
    return { id, d, by: (v: string) => d.suppliers.find((s: { vendorCode: string }) => s.vendorCode === v) };
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    const divHead = await signIn(AS.divHead);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G10', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v, 'PT ' || v, (select id from vendor_group), 't', 't' from unnest(array['VASIA', 'VKOH', 'VNOGR', 'VRESP']) v`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('GLUE', 'Glue', 't', 't'), ('BOX', 'Box', 't', 't')`);
    // VASIA: glue on 9 POs (1,450 received in total), box on 5 POs.
    for (let n = 1; n <= 9; n++) await receipt("VASIA", `PO-AG${n}`, "GLUE", n === 1 ? 250 : 150);
    for (let n = 1; n <= 5; n++) await receipt("VASIA", `PO-AB${n}`, "BOX", 160);
    // VKOH: receipts, no NCF. VNOGR: a PO but no receipt in the period. VRESP: receipts and NCFs.
    await receipt("VKOH", "PO-K1", "BOX", 100);
    await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
               select 'PO-N1', '2027-03-01', id, 'IDR', 'Open', 't', 't' from supplier where vendor_code = 'VNOGR'`);
    await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
               select o.id, 0, i.id, 10, 'PCS', 90000000, 't', 't' from purchase_order o, item i where o.po_no = 'PO-N1' and i.item_code = 'BOX'`);
    await receipt("VRESP", "PO-R1", "BOX", 100);

    const set = (await (await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "createPeriod", code: "2027-H1" } }))).json()).set;
    periodId = set.period.id;
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    p.scope = { poValue: { on: true, minIdr: 1 }, grpoLines: { on: false, min: 10 } }; // every supplier with a PO
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "saveParameters", setId: set.id, parameters: p } }));
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "chooseVariant", setId: set.id, metric: "price", variantId: Number(price) } }));
    expect((await settings(req("/api/settings", { method: "POST", cookie: divHead, body: { action: "approve", setId: set.id } }))).status).toBe(200);
  });

  it("while no NCF has been loaded, Quality and Responsiveness are n/a with the reason, not 100", async () => {
    const { d, by } = await run();
    expect(by("VKOH")).toMatchObject({ quality: null, responsiveness: null });
    expect(by("VKOH").naReasons.quality).toMatch(/NCF data not loaded yet/);
    expect(d.issues.some((i: { type: string }) => i.type === "ncf_not_loaded")).toBe(true);
  });

  it("with NCF data: made-up twin of ASIATECH Quality = 50; a supplier with receipts and no NCF gets 100 and 100", async () => {
    await ncf("VASIA", "NCF-A1", "2027-02-10", "2027-02-11", [["GLUE", 300]]);
    await ncf("VASIA", "NCF-A2", "2027-03-10", "2027-03-11", [["GLUE", 150]]);
    const { id, by } = await run();
    expect(by("VASIA").quality).toBe(50);
    expect(by("VKOH")).toMatchObject({ quality: 100, responsiveness: 100 });
    const drill = await (await GET(req(`/api/runs?run=${id}&supplier=${by("VASIA").supplierId}`, { cookie: evaluator }))).json();
    const q = drill.lines.filter((l: { metric: string }) => l.metric === "quality");
    expect(q).toEqual([expect.objectContaining({ itemCode: "GLUE", grpoQty: 1450, returnQty: 450, receivedQty: 1900, rejectPct: 23.68, pos: 9, supplierRatePct: 15.23, ncfNos: ["NCF-A1", "NCF-A2"] })]);
  });

  it("a supplier with no GRPO in the period shows n/a for both", async () => {
    const { by } = await run();
    expect(by("VNOGR")).toMatchObject({ quality: null, responsiveness: null });
    expect(by("VNOGR").naReasons).toMatchObject({ quality: "No GRPO in the period", responsiveness: "No GRPO in the period" });
  });

  it("Responsiveness: points per NCF ÷ (3 × NCFs scored); open NCFs too young are not scored", async () => {
    await ncf("VRESP", "NCF-R1", "2027-02-01", "2027-02-03", [["BOX", 1]]); // 2 days → 3
    await ncf("VRESP", "NCF-R2", "2027-02-01", "2027-02-05", [["BOX", 1]]); // 4 days → 2
    await ncf("VRESP", "NCF-R3", "2027-03-01", null, [["BOX", 1]]);         // no reply, > 7 days → 0
    await ncf("VRESP", "NCF-R4", "2027-06-28", null, [["BOX", 1]]);         // 2 days to 30 Jun → not scored
    const { id, by } = await run();
    expect(by("VRESP").responsiveness).toBeCloseTo((5 / 9) * 100, 3);
    const drill = await (await GET(req(`/api/runs?run=${id}&supplier=${by("VRESP").supplierId}`, { cookie: evaluator }))).json();
    const r = Object.fromEntries(drill.lines.filter((l: { metric: string }) => l.metric === "responsiveness").map((l: { ncfNo: string }) => [l.ncfNo, l]));
    expect(r["NCF-R1"]).toMatchObject({ points: 3, workingDays: 2 });
    expect(r["NCF-R3"]).toMatchObject({ status: "counted", points: 0 });
    expect(r["NCF-R4"]).toMatchObject({ status: "not_counted_yet", points: null });
  });

  it("a VOID NCF changes nothing", async () => {
    const before = await run();
    await ncf("VASIA", "NCF-VOID", "2027-02-15", null, [["GLUE", 1000]], "VOID");
    await ncf("VKOH", "NCF-VOID2", "2027-02-15", null, [["BOX", 100]], "Void");
    const after = await run();
    for (const v of ["VASIA", "VKOH", "VRESP"]) {
      expect([after.by(v).quality, after.by(v).responsiveness]).toEqual([before.by(v).quality, before.by(v).responsiveness]);
    }
  });

  it("an NCF sent outside the period does not count", async () => {
    await ncf("VKOH", "NCF-OLD", "2026-12-20", null, [["BOX", 100]]);
    const { by } = await run();
    expect(by("VKOH")).toMatchObject({ quality: 100, responsiveness: 100 });
  });
});
