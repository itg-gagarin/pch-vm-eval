import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { evaluatePrices, isNonStandard, linePoints, monthsBefore, priceNaReason, priceScore, type PriceLine } from "../api/_lib/runs/price";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 7 (F-07; REQ-013 to REQ-015; SPEC 3.7). All prices and codes are made up.

const P = DEFAULT_PARAMETERS.price; // ±20%, more than 5, 6 months back, 0.5% a month, points 0 / 1 / 2
const START = "2027-01-01";
const END = "2027-06-30";
let next = 1;
function line(item: string, date: string, unit: number, opts: { supplier?: number; qty?: number; uom?: string } = {}): PriceLine {
  const qty = opts.qty ?? 10;
  const id = next++;
  return { poLineId: id, supplierId: opts.supplier ?? 1, itemId: item.charCodeAt(0), itemCode: item, uom: opts.uom ?? "PCS", poNo: `PO-${id}`, lineNo: 0, poDate: date, qty, lineTotal: unit * qty };
}
const byPo = (results: ReturnType<typeof evaluatePrices>, l: PriceLine) => results.find((r) => r.line === l)!;

describe("Price rules (pure)", () => {
  it("exactly 20% from the median is standard; 20.01% either way is non-standard", () => {
    expect(isNonStandard(120, 100, 20)).toBe(false);
    expect(isNonStandard(80, 100, 20)).toBe(false);
    expect(isNonStandard(120.01, 100, 20)).toBe(true);
    expect(isNonStandard(79.99, 100, 20)).toBe(true);
    const lines = [...Array.from({ length: 6 }, () => line("X", "2027-03-05", 100)), line("X", "2027-03-06", 120), line("X", "2027-03-07", 80), line("X", "2027-03-08", 120.01)];
    const r = evaluatePrices(lines, START, END, P);
    expect(byPo(r, lines[6]).status).not.toBe("non_standard");
    expect(byPo(r, lines[7]).status).not.toBe("non_standard");
    expect(byPo(r, lines[8])).toMatchObject({ status: "non_standard", points: null, detail: { medianPrice: 100, diffFromMedianPct: 20.01 } });
  });

  it("the item key is item + UoM: the same item in another UoM has its own median", () => {
    const lines = [...Array.from({ length: 5 }, () => line("U", "2027-02-01", 100)), line("U", "2027-02-02", 1200, { uom: "BOX" })];
    const r = evaluatePrices(lines, START, END, P);
    expect(byPo(r, lines[5]).status).not.toBe("non_standard");
    expect(byPo(r, lines[5]).detail.medianPrice).toBe(1200);
  });

  it("two lines of the same item in the same month never use each other as the base", () => {
    const feb = [line("Y", "2027-02-03", 100), line("Y", "2027-02-20", 104), line("Y", "2027-02-27", 98)];
    const mar = [line("Y", "2027-03-01", 100), line("Y", "2027-03-02", 101), line("Y", "2027-03-03", 99)];
    const r = evaluatePrices([...feb, ...mar], START, END, P);
    for (const l of feb) expect(byPo(r, l)).toMatchObject({ status: "not_scored", detail: { reason: expect.stringMatching(/No standard purchase of this item in the 6 months before/) } });
    // March uses the February average (100.6667), one month back, allowance 0.5%.
    expect(byPo(r, mar[0]).detail).toMatchObject({ baseMonth: "2027-02", monthsBack: 1, basePrice: 100.6667, allowancePct: 0.5 });
    expect(mar.map((l) => byPo(r, l).points)).toEqual([2, 1, 2]); // −0.66% cheaper, +0.33% within, −1.66% cheaper
  });

  it("an item with 5 standard purchases in the period is not scored; with 6 it is (all suppliers together)", () => {
    const five = [line("Z", "2026-12-10", 100), ...[1, 2, 3, 4, 5].map((n) => line("Z", "2027-01-1" + n, 100, { supplier: n }))];
    const r5 = evaluatePrices(five, START, END, P);
    expect(r5.filter((x) => x.status === "counted")).toHaveLength(0);
    expect(r5[0]).toMatchObject({ status: "not_scored", detail: { reason: "Item has 5 standard purchases in the period; more than 5 needed" } });
    const six = [...five, line("Z", "2027-01-16", 100, { supplier: 6 })];
    expect(evaluatePrices(six, START, END, P).filter((x) => x.status === "counted")).toHaveLength(6);
    // A non-standard line does not count as a standard purchase.
    const fivePlusOdd = [...five, line("Z", "2027-01-17", 500)];
    expect(evaluatePrices(fivePlusOdd, START, END, P).filter((x) => x.status === "counted")).toHaveLength(0);
  });

  it("base = nearest earlier month up to 6 back; allowance 0.5% a month; points 0 / 1 / 2", () => {
    // October 2026 is 3 months before January 2027: allowance 1.5%.
    const oct = line("W", "2026-10-15", 100);
    const jan = [101.5, 101.6, 99, 100, 100, 100].map((u, n) => line("W", `2027-01-0${n + 1}`, u));
    const r = evaluatePrices([oct, ...jan], START, END, P);
    expect(r).toHaveLength(6); // the October line is history, not a result
    expect(byPo(r, jan[0]).detail).toMatchObject({ baseMonth: "2026-10", monthsBack: 3, allowancePct: 1.5, changePct: 1.5 });
    expect(jan.map((l) => byPo(r, l).points)).toEqual([1, 0, 2, 1, 1, 1]);
    // 7 months back is too far: July 2026 → February 2027.
    const far = [line("V", "2026-07-20", 100), ...[1, 2, 3, 4, 5, 6].map((n) => line("V", `2027-02-0${n}`, 100))];
    expect(evaluatePrices(far, START, END, P).every((x) => x.status === "not_scored")).toBe(true);
    expect(monthsBefore(START, 6)).toBe("2026-07-01");
  });

  it("points edges: exactly the allowance is within; any drop is cheaper", () => {
    expect(linePoints(0.5, 0.5, P.points)).toBe(1);
    expect(linePoints(0.51, 0.5, P.points)).toBe(0);
    expect(linePoints(0, 0.5, P.points)).toBe(1);
    expect(linePoints(-0.01, 0.5, P.points)).toBe(2);
    // Rounding noise is not a price change (Excel prototype: ROUND(change, 6) on the ratio).
    expect(linePoints(-0.0000016, 0.5, P.points)).toBe(1); // 45,139.8999999 against 45,139.90072
    expect(linePoints(-0.00022, 0.5, P.points)).toBe(2); // 45,139.90 against 45,140.00: a real cent cheaper
    expect(linePoints(0.50004, 0.5, P.points)).toBe(1);
  });

  it("formula variants: points ÷ (2 × lines) gives 50 to prices that never change; within-allowance counts lines at or under the allowance", () => {
    const c = (points: number, changePct: number) => ({ points, detail: { changePct, allowancePct: 0.5 } });
    const lines = [c(2, -1), c(1, 0.2), c(0, 3), c(1, 0)];
    expect(priceScore(lines, "PRICE_POINTS_DIV_2", P)).toBe(50);
    expect(priceScore(lines, "PRICE_WITHIN_ALLOWANCE_100", P)).toBe(75);
    expect(priceScore([c(1, 0), c(1, 0)], "PRICE_POINTS_DIV_2", P)).toBe(50); // OPEN-1
    expect(priceScore([], "PRICE_POINTS_DIV_2", P)).toBeNull();
  });

  it("lines with no quantity or value are shown as not scored; the n/a reason counts why", () => {
    const zero = line("Q", "2027-04-01", 100, { qty: 0 });
    const r = evaluatePrices([zero, line("Q", "2027-04-02", 100)], START, END, P);
    expect(byPo(r, zero)).toMatchObject({ status: "not_scored", detail: { reason: "No quantity or no value on the PO line" } });
    expect(priceNaReason(r)).toBe("No line could be scored: 1 line (item with too few standard purchases), 1 line (no quantity or value)");
    expect(priceNaReason([])).toBe("No IDR PO line in the period");
  });
});

describe.skipIf(!TEST_DATABASE_URL)("Price in a run (/api/runs)", () => {
  let evaluator = "";
  let buyer = "";
  let periodId = 0;
  let po = 0;

  async function poLine(vendor: string, date: string, item: string, unit: number, currency = "IDR") {
    po++;
    const id = (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                           select $1, $2, id, $3, 'Open', 't', 't' from supplier where vendor_code = $4 returning id`, [`PO-P${po}`, date, currency, vendor])).rows[0].id;
    await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
               select $1, 0, id, 10, 'PCS', $2, 't', 't' from item where item_code = $3`, [id, unit * 10, item]);
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    buyer = await signIn(AS.buyer);
    const divHead = await signIn(AS.divHead);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G10', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v, 'PT ' || v, (select id from vendor_group), 't', 't' from unnest(array['VCHEAP', 'VDEAR', 'VFEW']) v`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('RESIN', 'Resin', 't', 't'), ('TAPE', 'Tape', 't', 't')`);
    // RESIN: base month December 2026 at 1,000 (two suppliers), then 8 lines in February 2027.
    await poLine("VCHEAP", "2026-12-05", "RESIN", 1000);
    await poLine("VDEAR", "2026-12-06", "RESIN", 1000);
    for (const u of [990, 980, 1000, 995]) await poLine("VCHEAP", "2027-02-10", "RESIN", u); // cheaper ×3, equal ×1 → 7 of 8 points
    for (const u of [1050, 1030, 1020, 1100]) await poLine("VDEAR", "2027-02-11", "RESIN", u); // above the 1% allowance → 0
    await poLine("VDEAR", "2027-02-12", "RESIN", 1500); // 50% above the median: non-standard
    await poLine("VDEAR", "2027-02-13", "RESIN", 9999, "USD"); // other currency: not compared (Q-05)
    // VFEW buys TAPE only, 2 lines: too few standard purchases.
    await poLine("VFEW", "2027-03-01", "TAPE", 50);
    await poLine("VFEW", "2027-03-02", "TAPE", 50);

    const set = (await (await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "createPeriod", code: "2027-H1" } }))).json()).set;
    periodId = set.period.id;
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    p.scope = { poValue: { on: true, minIdr: 1 }, grpoLines: { on: false, min: 10 } };
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "saveParameters", setId: set.id, parameters: p } }));
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "chooseVariant", setId: set.id, metric: "price", variantId: Number(price) } }));
    expect((await settings(req("/api/settings", { method: "POST", cookie: divHead, body: { action: "approve", setId: set.id } }))).status).toBe(200);
  });

  it("scores Price per supplier, lists non-standard lines for review and explains every n/a", async () => {
    const r = await POST(req("/api/runs", { method: "POST", cookie: evaluator, body: { action: "create", periodId } }));
    expect(r.status, await r.clone().text()).toBe(201);
    const id = (await r.json()).runId;
    const d = await (await GET(req(`/api/runs?run=${id}`, { cookie: evaluator }))).json();
    const by = (v: string) => d.suppliers.find((s: { vendorCode: string }) => s.vendorCode === v);
    expect(by("VCHEAP").price).toBe(87.5); // 7 points ÷ (2 × 4)
    expect(by("VDEAR")).toMatchObject({ price: 0, priceNonStandard: 1 });
    expect(by("VFEW").price).toBeNull();
    expect(by("VFEW").naReasons.price).toBe("No line could be scored: 2 lines (item with too few standard purchases)");

    const list = await (await GET(req(`/api/runs?run=${id}&lines=non_standard`, { cookie: evaluator }))).json();
    expect(list.lines).toHaveLength(1);
    expect(list.lines[0]).toMatchObject({ vendorCode: "VDEAR", itemCode: "RESIN", unitPrice: 1500, medianPrice: 1000, diffFromMedianPct: 50 });

    const drill = await (await GET(req(`/api/runs?run=${id}&supplier=${by("VCHEAP").supplierId}`, { cookie: evaluator }))).json();
    const prices = drill.lines.filter((l: { metric: string }) => l.metric === "price");
    expect(prices).toHaveLength(4);
    expect(prices[0]).toMatchObject({ status: "counted", baseMonth: "2026-12", monthsBack: 2, basePrice: 1000, allowancePct: 1 });
    // The supplier page gets the run, its settings (grade bands for the colours) and the supplier's own row.
    expect(drill.supplier).toMatchObject({ vendorCode: "VCHEAP", price: 87.5, priceNonStandard: 0 });
    expect(drill.run).toMatchObject({ id, period: "2027-H1", status: "draft", settings: { gradeBands: { A: 90, B: 80, C: 70, D: 60 } } });
    expect((await GET(req(`/api/runs?run=${id}&supplier=999999`, { cookie: evaluator }))).status).toBe(404);

    // A buyer sees locked runs only: the review list of a draft run answers "does not exist".
    expect((await GET(req(`/api/runs?run=${id}&lines=non_standard`, { cookie: buyer }))).status).toBe(404);
  });
});
