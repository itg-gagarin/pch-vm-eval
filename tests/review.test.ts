import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { POST as settings } from "../api/settings";
import { actionFor, gradeFor, totalScore } from "../api/_lib/runs/total";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql, useReleaseOneDelivery } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 8 (F-08, F-11; REQ-016 to REQ-019, REQ-023; SPEC 3.8 to 3.10). All codes and values are made up.

const W = DEFAULT_PARAMETERS.weights; // 35 / 35 / 20 / 10
const BANDS = { A: 90, B: 80, C: 70, D: 60 };

describe("Total, grade and action (pure)", () => {
  it("Responsiveness n/a: the total is shared over the other weights", () => {
    // (80 × 35 + 100 × 35 + 50 × 20) ÷ 90
    expect(totalScore({ delivery: 80, quality: 100, price: 50, responsiveness: null }, W)).toBe(81.1111);
    expect(totalScore({ delivery: 80, quality: 100, price: 50, responsiveness: 100 }, W)).toBe(83);
    expect(totalScore({ delivery: null, quality: null, price: null, responsiveness: null }, W)).toBeNull();
  });

  it("grades from the bands: the minimum belongs to the grade; below D is E", () => {
    expect(gradeFor(90, BANDS)).toBe("A");
    expect(gradeFor(89.9999, BANDS)).toBe("B");
    expect(gradeFor(60, BANDS)).toBe("D");
    expect(gradeFor(59.99, BANDS)).toBe("E");
    expect(gradeFor(null, BANDS)).toBeNull();
  });

  it("action by grade; in the trial round grade E gets an improvement letter", () => {
    expect(actionFor("A", false)).toBe("Keep and improve");
    expect(actionFor("C", false)).toMatch(/target grade B/);
    expect(actionFor("E", false)).toBe("Recommend removal");
    expect(actionFor("E", true)).toBe("Improvement letter (trial round)");
    expect(actionFor("D", true)).toMatch(/target grade C/);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("Review, submit, approve and lock (/api/runs)", () => {
  let evaluator = "", divHead = "", buyer = "";
  let periodId = 0;
  let po = 0;
  let runId = 0;
  const post = (cookie: string, body: Record<string, unknown>) => POST(req("/api/runs", { method: "POST", cookie, body }));
  const detail = async (id = runId) => (await GET(req(`/api/runs?run=${id}`, { cookie: evaluator }))).json();
  const row = (d: { suppliers: { vendorCode: string }[] }, v: string) => d.suppliers.find((s) => s.vendorCode === v) as unknown as Record<string, unknown> & { supplierId: number };

  /** One Closed PO line with one receipt; `late` puts the receipt after the required date. */
  async function poLine(vendor: string, date: string, unit: number, opts: { required?: string; receivedOn?: string } = {}) {
    po++;
    const id = (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                           select $1, $2, id, 'IDR', 'Closed', 't', 't' from supplier where vendor_code = $3 returning id`, [`PO-R${po}`, date, vendor])).rows[0].id;
    const line = (await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, required_date, created_by, updated_by)
               select $1, 0, id, 10, 'PCS', $2, $3, 't', 't' from item where item_code = 'RESIN' returning id`, [id, unit * 10, opts.required ?? null])).rows[0].id;
    if (opts.receivedOn) {
      const g = (await sql(`insert into grpo (grpo_no, grpo_date, supplier_id, created_by, updated_by)
                            select $1, $2, id, 't', 't' from supplier where vendor_code = $3 returning id`, [`GR-R${po}`, opts.receivedOn, vendor])).rows[0].id;
      await sql(`insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by) values ($1, 0, $2, 10, 't', 't')`, [g, line]);
    }
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    divHead = await signIn(AS.divHead);
    buyer = await signIn(AS.buyer);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G10', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v, 'PT ' || v, (select id from vendor_group), 't', 't' from unnest(array['VA', 'VB']) v`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('RESIN', 'Resin', 't', 't')`);
    // Base month December 2026 at 1,000.
    await poLine("VA", "2026-12-05", 1000);
    await poLine("VB", "2026-12-06", 1000);
    // VA: 4 lines in February, prices 990 / 980 / 1000 / 995 (7 of 8 points = 87.5); 3 on time, 1 late (Delivery 75).
    for (const [u, rec] of [[990, "2027-02-15"], [980, "2027-02-15"], [1000, "2027-02-15"], [995, "2027-03-05"]] as const) {
      await poLine("VA", "2027-02-10", u, { required: "2027-02-20", receivedOn: rec });
    }
    // VB: 4 lines above the allowance (Price 0), all late (Delivery 0), plus one non-standard line 30% under the median.
    for (const u of [1050, 1030, 1020, 1100]) await poLine("VB", "2027-02-11", u, { required: "2027-02-20", receivedOn: "2027-03-10" });
    await poLine("VB", "2027-02-12", 700);

    const set = (await (await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "createPeriod", code: "2027-H1" } }))).json());
    periodId = set.period.id;
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = BANDS;
    p.calendar.workingWeek = "mon-fri";
    p.scope = { poValue: { on: true, minIdr: 1 }, grpoLines: { on: false, min: 10 } };
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "saveParameters", parameters: p } }));
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "chooseVariant", metric: "price", variantId: Number(price) } }));
    await useReleaseOneDelivery(); // numbers below were written for the Release 1 Delivery formula
    const rule = await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: {
      action: "saveFlagRule",
      rule: { name: "Watch VB", condition: { type: "listed_suppliers", codes: ["VB"] }, action: "hold_from_scoring", active: true },
    } }));
    expect(rule.status, await rule.clone().text()).toBeLessThan(300);

    const r = await post(evaluator, { action: "create", periodId });
    expect(r.status, await r.clone().text()).toBe(201);
    runId = (await r.json()).runId;
  });

  it("total over the weights with data (Quality and Responsiveness n/a), grade and action", async () => {
    const va = row(await detail(), "VA");
    expect(va).toMatchObject({ delivery: 75, price: 87.5, quality: null, responsiveness: null });
    expect(va.total).toBe(79.5455); // (75 × 35 + 87.5 × 20) ÷ 55
    expect(va).toMatchObject({ grade: "C", action: "Written warning and corrective action; target grade B" });
  });

  it("a hold flag keeps the supplier out of the total and blocks submit until it is cleared with a note", async () => {
    let vb = row(await detail(), "VB");
    expect(vb).toMatchObject({ total: null, grade: null, openHolds: 1 });
    expect((vb.naReasons as Record<string, string>).total).toMatch(/Watch VB/);
    const blocked = await post(evaluator, { action: "submit", runId });
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error).toMatch(/hold from scoring/);
    // Finalise (approval off, 16 Dec 2026) waits for the same thing
    const noFinal = await post(divHead, { action: "finalise", runId });
    expect(noFinal.status).toBe(409);
    expect((await noFinal.json()).error).toMatch(/hold from scoring/);

    const review = await (await GET(req(`/api/runs?run=${runId}&review=1`, { cookie: evaluator }))).json();
    const flag = review.flags.find((f: { ruleName: string }) => f.ruleName === "Watch VB");
    expect(flag).toMatchObject({ vendorCode: "VB", holds: true, status: "open", condition: "Supplier is one of VB" });
    expect((await post(evaluator, { action: "clearFlag", flagId: flag.id, note: "" })).status).toBe(400);
    expect((await post(divHead, { action: "clearFlag", flagId: flag.id, note: "ok" })).status).toBe(403);
    expect((await post(evaluator, { action: "clearFlag", flagId: flag.id, note: "Checked with the buyer: prices agreed." })).status).toBe(200);
    vb = row(await detail(), "VB");
    expect(vb).toMatchObject({ delivery: 0, price: 0, total: 0, grade: "E", action: "Recommend removal", openHolds: 0 });
  });

  it("excluding a line with a reason re-scores the supplier; restoring puts it back", async () => {
    const va = row(await detail(), "VA");
    const drill = await (await GET(req(`/api/runs?run=${runId}&supplier=${va.supplierId}`, { cookie: evaluator }))).json();
    const late = drill.lines.find((l: { metric: string; points: number }) => l.metric === "delivery" && l.points === 0);
    expect((await post(evaluator, { action: "exclude", lineId: late.id, reason: " " })).status).toBe(400);
    expect((await post(evaluator, { action: "exclude", lineId: late.id, reason: "Supplier closed for a flood (letter on file)" })).status).toBe(200);
    expect(row(await detail(), "VA")).toMatchObject({ delivery: 100, total: 95.4545, grade: "A", exclusions: 1 });
    expect((await post(evaluator, { action: "exclude", lineId: late.id, reason: "again" })).status).toBe(409);
    expect((await post(evaluator, { action: "restore", lineId: late.id })).status).toBe(200);
    expect(row(await detail(), "VA")).toMatchObject({ delivery: 75, grade: "C", exclusions: 0 });
    // Excluded again for the approval test below.
    expect((await post(evaluator, { action: "exclude", lineId: late.id, reason: "Supplier closed for a flood (letter on file)" })).status).toBe(200);
  });

  it("a non-standard price marked as a real price change is scored against its base", async () => {
    const vb = row(await detail(), "VB");
    const drill = await (await GET(req(`/api/runs?run=${runId}&supplier=${vb.supplierId}`, { cookie: evaluator }))).json();
    const ns = drill.lines.find((l: { metric: string; status: string }) => l.metric === "price" && l.status === "non_standard");
    expect(ns.ifReal).toMatchObject({ points: 2, baseMonth: "2026-12", changePct: -30 });
    expect((await post(evaluator, { action: "realPriceChange", lineId: ns.id, on: true, reason: "New contract price from March" })).status).toBe(200);
    expect(row(await detail(), "VB").price).toBe(20); // 2 points ÷ (2 × 5 lines)
    expect((await post(evaluator, { action: "realPriceChange", lineId: ns.id, on: false })).status).toBe(200);
    expect(row(await detail(), "VB").price).toBe(0);
  });

  it("the Div. Head sees every exclusion and reason before approving; a locked run never changes; a re-run is version 2", async () => {
    expect((await post(evaluator, { action: "addNote", runId, note: "H1 review done with Kelvin." })).status).toBe(200);
    expect((await post(divHead, { action: "approve", runId, exclusionsSeen: 1 })).status).toBe(409); // still a draft
    expect((await post(evaluator, { action: "submit", runId })).status).toBe(200);
    expect((await post(evaluator, { action: "exclude", lineId: 1, reason: "x" })).status).not.toBe(200); // submitted: no more changes
    expect((await post(evaluator, { action: "approve", runId, exclusionsSeen: 1 })).status).toBe(403);

    const review = await (await GET(req(`/api/runs?run=${runId}&review=1`, { cookie: divHead }))).json();
    expect(review.exclusions).toHaveLength(1);
    expect(review.exclusions[0]).toMatchObject({ vendorCode: "VA", metric: "delivery", reason: "Supplier closed for a flood (letter on file)", by: expect.any(String) });
    expect(review.notes[0].note).toBe("H1 review done with Kelvin.");
    expect((await post(divHead, { action: "approve", runId, exclusionsSeen: 0 })).status).toBe(409); // did not see them all
    expect((await post(divHead, { action: "approve", runId, exclusionsSeen: 1 })).status).toBe(200);

    const d = await detail();
    expect(d.run).toMatchObject({ status: "locked", approvedBy: expect.any(String) });
    expect((await post(evaluator, { action: "addNote", runId, note: "late" })).status).toBe(409);
    expect((await post(evaluator, { action: "setScopeRule", runId, rule: "OR" })).status).toBe(409);
    await expect(sql("update supplier_score set total = 1 where score_run_id = $1", [runId])).rejects.toThrow(/locked/);
    // The buyer now sees the locked run.
    expect((await GET(req(`/api/runs?run=${runId}`, { cookie: buyer }))).status).toBe(200);

    const again = await post(evaluator, { action: "create", periodId });
    const v2 = await detail((await again.json()).runId);
    expect(v2.run).toMatchObject({ version: 2, status: "draft" });
  });

  it("send back (interim) returns a submitted run to draft with a note", async () => {
    const id = (await (await GET(req("/api/runs", { cookie: evaluator }))).json()).runs.find((r: { version: number }) => r.version === 2).id;
    const vb = row(await detail(id), "VB");
    const flag = (await (await GET(req(`/api/runs?run=${id}&review=1`, { cookie: evaluator }))).json()).flags.find((f: { vendorCode: string }) => f.vendorCode === "VB");
    await post(evaluator, { action: "clearFlag", flagId: flag.id, note: "Reviewed." });
    expect(vb).toBeTruthy();
    expect((await post(evaluator, { action: "submit", runId: id })).status).toBe(200);
    expect((await post(divHead, { action: "sendBack", runId: id, note: "" })).status).toBe(400);
    expect((await post(divHead, { action: "sendBack", runId: id, note: "Check VB's prices again." })).status).toBe(200);
    const d = await detail(id);
    expect(d.run).toMatchObject({ status: "draft", sentBackBy: expect.any(String) });
  });

  it("in the trial round, grade E gets an improvement letter", async () => {
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "updatePeriod", periodId, trialRound: true } }));
    const id = (await (await post(evaluator, { action: "create", periodId })).json()).runId;
    const flag = (await (await GET(req(`/api/runs?run=${id}&review=1`, { cookie: evaluator }))).json()).flags.find((f: { vendorCode: string }) => f.vendorCode === "VB");
    await post(evaluator, { action: "clearFlag", flagId: flag.id, note: "Reviewed." });
    expect(row(await detail(id), "VB")).toMatchObject({ grade: "E", action: "Improvement letter (trial round)" });
  });

  it("the dashboard opens the period's final run first (slice 13, C2), else its newest draft", async () => {
    const d = await (await GET(req("/api/runs?dashboard=1", { cookie: evaluator }))).json();
    expect(d.run).toMatchObject({ period: "2027-H1", version: 1, status: "locked" });
    const v3 = await (await GET(req("/api/runs?dashboard=1&period=2027-H1&run=" + d.periods[0].runs.find((r: { version: number }) => r.version === 3).id, { cookie: evaluator }))).json();
    expect(v3.run).toMatchObject({ version: 3, status: "draft" });
    expect(v3.grades.E).toBe(1);
    const b = await (await GET(req("/api/runs?dashboard=1", { cookie: buyer }))).json();
    expect(b.run).toMatchObject({ version: 1 }); // approval flow off (16 Dec 2026): buyers get the same rule
  });

  it("slice 13: the Dashboard opens any period and run from the address; a period without a run says so, with its data", async () => {
    const all = (await (await GET(req("/api/runs", { cookie: evaluator }))).json()).runs as { id: number; version: number; status: string }[];
    const v1 = all.find((r) => r.version === 1)!;
    const d1 = await (await GET(req(`/api/runs?dashboard=1&run=${v1.id}`, { cookie: evaluator }))).json();
    expect(d1.run).toMatchObject({ id: v1.id, version: 1 });
    expect(d1.period.code).toBe("2027-H1");
    expect(d1.periods.find((p: { code: string }) => p.code === "2027-H1").runs.length).toBe(all.length);
    await settings(req("/api/settings", { method: "POST", cookie: evaluator, body: { action: "createPeriod", code: "2027-H2" } }));
    const empty = await (await GET(req("/api/runs?dashboard=1&period=2027-H2", { cookie: evaluator }))).json();
    expect(empty.run).toBeNull();
    expect(empty.period.code).toBe("2027-H2");
    expect(empty.coverage).toMatchObject({ pos: 0, receipts: 0, arrivals: 0, ncfs: 0 });
    // Without a period asked, the newest period WITH a run opens, not the empty newer one.
    expect((await (await GET(req("/api/runs?dashboard=1", { cookie: evaluator }))).json()).period.code).toBe("2027-H1");
    // A buyer sees only periods with a run, and an unknown period is a clear 404.
    const b = await (await GET(req("/api/runs?dashboard=1", { cookie: buyer }))).json();
    expect(b.periods.map((p: { code: string }) => p.code)).toEqual(["2027-H1"]);
    const missing = await GET(req("/api/runs?dashboard=1&period=2027-H2", { cookie: buyer }));
    expect(missing.status).toBe(404);
  });

  it("slice 19 (C5, C6): Dashboard filters by vendor group and Local / Import, compares with a chosen period, and gives a trend", async () => {
    const dash = async (q: string) => (await GET(req(`/api/runs?dashboard=1${q}`, { cookie: evaluator }))).json();
    const all = await dash("");
    expect(all.inScope).toBeGreaterThan(0);
    expect(all.filters).toMatchObject({ groups: [], localImport: null, groupOptions: [{ code: "G10", name: "V. Local Material", localImport: "Local" }] });
    // Local = everything here (the one group has no "Import" in its name); Import = nobody.
    expect((await dash("&li=Local")).inScope).toBe(all.inScope);
    const imp = await dash("&li=Import");
    expect(imp).toMatchObject({ inScope: 0, avgTotal: null, filters: { localImport: "Import" } });
    expect(imp.worst).toEqual([]);
    expect((await dash("&groups=G10")).avgTotal).toBe(all.avgTotal);
    expect((await dash("&groups=NOPE")).inScope).toBe(0);
    expect((await GET(req("/api/runs?dashboard=1&li=Elsewhere", { cookie: evaluator }))).status).toBe(400);
    // Compare with a chosen period: it must have a run; 2027-H2 has none.
    const cmp = await dash("&compare=2027-H1");
    expect(cmp.previous).toMatchObject({ run: { period: "2027-H1" }, chosen: true });
    expect(cmp.previous.metrics).toEqual(cmp.metrics);
    expect((await GET(req("/api/runs?dashboard=1&compare=2027-H2", { cookie: evaluator }))).status).toBe(404);
    // Trend: one row per period with a run, oldest first; here only 2027-H1, the run shown.
    expect(all.trend).toHaveLength(1);
    expect(all.trend[0]).toMatchObject({ period: "2027-H1", runId: all.run.id, avgTotal: all.avgTotal, inScope: all.inScope });
    expect((await dash("&li=Import")).trend[0]).toMatchObject({ inScope: 0, avgTotal: null });
  });
});
