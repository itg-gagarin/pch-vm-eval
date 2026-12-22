import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql, useReleaseOneDelivery } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 9 (F-09; REQ-019, REQ-020, SPEC 3.11 and Q-40): the PCH report and the scorecard.
// Every code, name and amount below is made up.

describe.skipIf(!TEST_DATABASE_URL)("Reports: PCH report and scorecard (/api/runs)", () => {
  let evaluator = "", divHead = "", buyer = "";
  let h1Run = 0, h2Run = 0;
  let n = 0;
  const post = (cookie: string, body: Record<string, unknown>) => POST(req("/api/runs", { method: "POST", cookie, body }));
  const get = (path: string, cookie = evaluator) => GET(req(path, { cookie }));
  const set = (cookie: string, body: Record<string, unknown>) => settings(req("/api/settings", { method: "POST", cookie, body }));

  /** One PO line of `value`; with `receivedOn`, one receipt line for all of it. */
  async function poLine(vendor: string, item: string, date: string, value: number, opts: { required?: string; receivedOn?: string; currency?: string; status?: string } = {}) {
    n++;
    const po = (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                           select $1, $2, id, $3, $4, 't', 't' from supplier where vendor_code = $5 returning id`,
    [`PO-P${n}`, date, opts.currency ?? "IDR", opts.status ?? "Closed", vendor])).rows[0].id;
    const line = (await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, required_date, created_by, updated_by)
                             select $1, 0, id, 10, 'PCS', $2, $3, 't', 't' from item where item_code = $4 returning id`,
    [po, value, opts.required ?? null, item])).rows[0].id;
    if (opts.receivedOn) {
      const g = (await sql(`insert into grpo (grpo_no, grpo_date, supplier_id, created_by, updated_by)
                            select $1, $2, id, 't', 't' from supplier where vendor_code = $3 returning id`, [`GR-P${n}`, opts.receivedOn, vendor])).rows[0].id;
      await sql(`insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by) values ($1, 0, $2, 10, 't', 't')`, [g, line]);
    }
  }

  /** Creates the period and runs it with the general settings (scope: any PO value). */
  async function periodRun(code: string) {
    const created = await set(evaluator, { action: "createPeriod", code });
    expect(created.status).toBe(201);
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    p.scope = { poValue: { on: true, minIdr: 1 }, grpoLines: { on: false, min: 10 } };
    expect((await set(evaluator, { action: "saveParameters", parameters: p })).status).toBe(200);
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await set(evaluator, { action: "chooseVariant", metric: "price", variantId: Number(price) });
    await useReleaseOneDelivery(); // numbers below were written for the Release 1 Delivery formula
    const r = await post(evaluator, { action: "create", periodId: (await created.json()).period.id });
    expect(r.status, await r.clone().text()).toBe(201);
    return (await r.json()).runId as number;
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    divHead = await signIn(AS.divHead);
    buyer = await signIn(AS.buyer);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G10', 'V. Local Material', 't', 't'), ('G20', 'V. Import Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v, 'PT ' || v, (select id from vendor_group where code = g), 't', 't'
                 from (values ('VA', 'G10'), ('VB', 'G10'), ('VC', 'G20')) x(v, g)`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('RESIN', 'Resin', 't', 't'), ('GLUE', 'Glue', 't', 't')`);

    // 2027-H1: VA on time. Run, submit, approve: locked (the API keeps the flow, switched off on screen).
    await poLine("VA", "RESIN", "2027-02-01", 1000, { required: "2027-02-20", receivedOn: "2027-02-10" });
    h1Run = await periodRun("2027-H1");
    expect((await post(evaluator, { action: "submit", runId: h1Run })).status).toBe(200);
    expect((await post(divHead, { action: "approve", runId: h1Run, exclusionsSeen: 0 })).status).toBe(200);

    // 2027-H2: VA half late (Delivery 50); VB and VC on time (100, a tie broken by PO value).
    await poLine("VA", "RESIN", "2027-08-02", 3000, { required: "2027-08-20", receivedOn: "2027-08-10" });
    await poLine("VA", "GLUE", "2027-08-03", 1000, { required: "2027-08-20", receivedOn: "2027-09-10" });
    await poLine("VA", "GLUE", "2027-08-04", 9000, { status: "Cancelled" }); // not in the PO value
    await poLine("VA", "GLUE", "2027-08-05", 99999, { currency: "USD" });   // not IDR: not in the PO value (Q-05)
    await poLine("VB", "RESIN", "2027-08-02", 4000, { required: "2027-08-20", receivedOn: "2027-08-10" });
    await poLine("VC", "GLUE", "2027-08-02", 2000, { required: "2027-08-20", receivedOn: "2027-08-10" });
    h2Run = await periodRun("2027-H2");
  });

  it("ranks in-scope suppliers by total, ties by PO value, with group, country type and the largest-value item", async () => {
    const res = await get(`/api/runs?run=${h2Run}&report=pch`);
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.run).toMatchObject({ period: "2027-H2", status: "draft" });
    expect(r.rows.map((x: { vendorCode: string }) => x.vendorCode)).toEqual(["VB", "VC", "VA"]);
    expect(r.rows.map((x: { rank: number }) => x.rank)).toEqual([1, 2, 3]);
    const [vb, vc, va] = r.rows;
    expect(vb.total).toBe(vc.total);
    expect(vb.poValue).toBeGreaterThan(vc.poValue);
    expect(va.total).toBeLessThan(vc.total);
    expect(vc).toMatchObject({ groupName: "V. Import Material", countryType: "Import" });
    expect(va).toMatchObject({ groupName: "V. Local Material", countryType: "Local", poValue: 4000, openFlags: 0, clearedFlags: 0 });
    // Largest-value item: RESIN 3,000 of 4,000 (the cancelled and the USD lines do not count).
    expect(va.topItem).toEqual({ itemCode: "RESIN", description: "Resin", poValue: 3000, sharePct: 75 });
  });

  it("the scorecard shows the period before, preferring its locked version", async () => {
    const va = (await (await get(`/api/runs?run=${h2Run}`)).json()).suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VA");
    // A newer draft of 2027-H1 does not replace the locked one.
    expect((await post(evaluator, { action: "create", periodId: (await sql("select id from period where code = '2027-H1'")).rows[0].id })).status).toBe(201);
    const card = await (await get(`/api/runs?run=${h2Run}&supplier=${va.supplierId}`)).json();
    expect(card.previous).toMatchObject({ period: "2027-H1", version: 1, status: "locked", delivery: 100 });
    // The first period has no period before.
    const first = await (await get(`/api/runs?run=${h1Run}&supplier=${va.supplierId}`)).json();
    expect(first.previous).toBeNull();
  });

  it("each Delivery line keeps the receipts (GRPO lines) behind it", async () => {
    const va = (await (await get(`/api/runs?run=${h2Run}`)).json()).suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VA");
    const card = await (await get(`/api/runs?run=${h2Run}&supplier=${va.supplierId}`)).json();
    const late = card.lines.find((l: { metric: string; itemCode: string; status: string }) => l.metric === "delivery" && l.itemCode === "GLUE" && l.status === "counted");
    expect(late.points).toBe(0);
    expect(late.receipts).toEqual([{ grpoNo: expect.stringMatching(/^GR-P\d+\/0$/), date: "2027-09-10", qty: 10, returnedQty: 0, goodQty: 10 }]);
  });

  it("viewers (buyers) read reports and scorecards; with the approval flow off, of draft runs too", async () => {
    expect((await get(`/api/runs?run=${h2Run}&report=pch`, buyer)).status).toBe(200);
    const locked = await get(`/api/runs?run=${h1Run}&report=pch`, buyer);
    expect(locked.status).toBe(200);
    const va = (await locked.json()).rows[0];
    expect(va).toMatchObject({ vendorCode: "VA", rank: 1 });
    expect((await get(`/api/runs?run=${h1Run}&supplier=${va.supplierId}`, buyer)).status).toBe(200);
  });
});
