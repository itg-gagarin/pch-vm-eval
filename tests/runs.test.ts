import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/runs";
import { GET as settingsGet, POST as settings } from "../api/settings";
import { compare, decideScope } from "../api/_lib/runs/scope";
import { DEFAULT_PARAMETERS } from "../api/_lib/settings/parameters";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 4 (F-03; REQ-008, SPEC 3.3). Every code, name and amount below is made up.

const scope = DEFAULT_PARAMETERS.scope; // Rp 50,000,000 and 10 receipt lines, both on

describe("scope rules (pure)", () => {
  it("AND needs both tests, OR either; the reason names each failed test", () => {
    expect(decideScope({ poValue: 60_000_000, grpoLines: 12, groupName: "G" }, scope, true)).toEqual({ inAnd: true, inOr: true, reason: null });
    expect(decideScope({ poValue: 60_000_000, grpoLines: 4, groupName: "G" }, scope, true))
      .toEqual({ inAnd: false, inOr: true, reason: "4 receipt lines, below 10" });
    expect(decideScope({ poValue: 12_500_000, grpoLines: 0, groupName: "G" }, scope, true))
      .toEqual({ inAnd: false, inOr: false, reason: "PO value Rp 12.500.000 is below Rp 50.000.000; No receipt (GRPO) lines in the period" });
  });

  it("the limits themselves pass: exactly Rp 50,000,000 and exactly 10 lines", () => {
    expect(decideScope({ poValue: 50_000_000, grpoLines: 10, groupName: "G" }, scope, true).inAnd).toBe(true);
    expect(decideScope({ poValue: 49_999_999, grpoLines: 9, groupName: "G" }, scope, true).inOr).toBe(false);
  });

  it("with one test switched off, only the other counts, and AND equals OR", () => {
    const poOnly = { ...scope, grpoLines: { on: false, min: 10 } };
    expect(decideScope({ poValue: 60_000_000, grpoLines: 0, groupName: "G" }, poOnly, true)).toEqual({ inAnd: true, inOr: true, reason: null });
    expect(decideScope({ poValue: 1, grpoLines: 50, groupName: "G" }, poOnly, true)).toMatchObject({ inAnd: false, inOr: false });
  });

  it("Score off for the vendor group: out of scope under both rules, with that reason", () => {
    expect(decideScope({ poValue: 900_000_000, grpoLines: 99, groupName: "V. Import Timber" }, scope, false))
      .toEqual({ inAnd: false, inOr: false, reason: "Vendor group V. Import Timber: Score is switched off" });
  });

  it("coverage is measured against the PO value of scored groups", () => {
    const c = compare([
      { poValue: 700, inAnd: true, inOr: true, groupScored: true },
      { poValue: 200, inAnd: false, inOr: true, groupScored: true },
      { poValue: 100, inAnd: false, inOr: false, groupScored: true },
      { poValue: 5000, inAnd: false, inOr: false, groupScored: false },
    ]);
    expect(c).toEqual({ totalPoValue: 1000, and: { suppliers: 1, poValue: 700, poValuePct: 70 }, or: { suppliers: 2, poValue: 900, poValuePct: 90 } });
  });
});

describe.skipIf(!TEST_DATABASE_URL)("runs and scope (/api/runs)", () => {
  let evaluator = "";
  let divHead = "";
  let periodId = 0;
  let runId = 0;

  const post = async (body: Record<string, unknown>, cookie = evaluator) => {
    const res = await POST(req("/api/runs", { method: "POST", cookie, body }));
    return { status: res.status, body: await res.json() };
  };
  const setAction = async (body: Record<string, unknown>, cookie = evaluator) => {
    const res = await settings(req("/api/settings", { method: "POST", cookie, body }));
    return { status: res.status, body: await res.json() };
  };
  const detail = async (id: number, cookie = evaluator) => GET(req(`/api/runs?run=${id}`, { cookie }));

  /** Adds a PO dated `date` with one line worth `value`, and `receipts` GRPO lines dated `grDate`. */
  async function purchase(vendor: string, poNo: string, date: string, value: number, receipts = 0, grDate = date, currency = "IDR", status = "Closed") {
    const po = (await sql(
      `insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
       select $1, $2, id, $3, $4, 't', 't' from supplier where vendor_code = $5 returning id`,
      [poNo, date, currency, status, vendor],
    )).rows[0].id;
    const line = (await sql(
      `insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
       select $1, 0, id, 100, 'PCS', $2, 't', 't' from item limit 1 returning id`,
      [po, value],
    )).rows[0].id;
    if (receipts > 0) {
      const gr = (await sql(
        `insert into grpo (grpo_no, grpo_date, supplier_id, created_by, updated_by)
         select $1, $2, id, 't', 't' from supplier where vendor_code = $3 returning id`,
        [`GR-${poNo}`, grDate, vendor],
      )).rows[0].id;
      await sql(
        `insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by)
         select $1, n, $2, 1, 't', 't' from generate_series(0, $3 - 1) n`,
        [gr, line, receipts],
      );
    }
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    divHead = await signIn(AS.divHead);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values
                 ('G10', 'V. Local Material', 't', 't'), ('G90', 'V. Import Timber', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v.code, v.name, g.id, 't', 't' from (values
                 ('VA', 'PT Alpha', 'G10'), ('VB', 'PT Beta', 'G10'), ('VC', 'PT Gamma', 'G10'),
                 ('VD', 'PT Delta', 'G10'), ('VT', 'PT Timber', 'G90'), ('VQ', 'PT Quiet', 'G10')) v(code, name, grp)
               join vendor_group g on g.code = v.grp`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('IT-1', 'Item', 't', 't')`);
    // 2027-H1 = Jan to Jun 2027.
    await purchase("VA", "PO-A1", "2027-02-01", 80_000_000, 12);                // AND and OR
    await purchase("VB", "PO-B1", "2027-03-01", 60_000_000, 3);                 // OR only (few receipts)
    await purchase("VC", "PO-C1", "2027-04-01", 5_000_000, 15);                 // OR only (small value)
    await purchase("VD", "PO-D1", "2027-05-01", 10_000_000, 2);                 // out of scope
    await purchase("VD", "PO-D2", "2027-05-02", 99_000_000, 0, "2027-05-02", "USD"); // USD: not counted (Q-05)
    await purchase("VD", "PO-D3", "2027-05-03", 99_000_000, 0, "2027-05-03", "IDR", "Cancelled"); // cancelled: not counted
    // Release 1.1 A4: a GRPO cancelled in SAP is left out of scoring (5 more lines for VD, not counted).
    await sql(`with g as (insert into grpo (grpo_no, grpo_date, supplier_id, status, created_by, updated_by)
                          select 'GR-D1-CANCELLED', '2027-05-04', id, 'Cancelled', 't', 't' from supplier where vendor_code = 'VD' returning id)
               insert into grpo_line (grpo_id, line_no, po_line_id, qty, created_by, updated_by)
               select g.id, n, l.id, 1, 't', 't' from g, generate_series(0, 4) n,
                      po_line l join purchase_order o on o.id = l.purchase_order_id where o.po_no = 'PO-D1'`);
    await purchase("VT", "PO-T1", "2027-02-10", 500_000_000, 20);               // Score off below
    await purchase("VQ", "PO-Q1", "2026-12-20", 70_000_000, 11, "2027-01-05");  // PO before the period; receipts inside
  });

  it("refuses a run until the general settings are filled in, and only the evaluator and Admin run", async () => {
    const created = await setAction({ action: "createPeriod", code: "2027-H1" });
    expect(created.status).toBe(201);
    periodId = created.body.period.id;
    const r = await post({ action: "create", periodId });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Fill these in under Settings/);
    expect(await sql("select count(*)::int as n from score_run")).toMatchObject({ rows: [{ n: 0 }] });

    // Fill in the general settings with test values for the open decisions, and Score off for G90.
    const setId = (await (await settingsGet(req("/api/settings", { cookie: evaluator }))).json()).general.id;
    const p = JSON.parse(JSON.stringify(DEFAULT_PARAMETERS));
    p.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
    p.calendar.workingWeek = "mon-fri";
    expect((await setAction({ action: "saveParameters", setId, parameters: p })).status).toBe(200);
    const price = (await sql("select id from formula_variant where code = 'PRICE_POINTS_DIV_2'")).rows[0].id;
    await setAction({ action: "chooseVariant", setId, metric: "price", variantId: Number(price) });
    const g90 = (await sql("select id from vendor_group where code = 'G90'")).rows[0].id;
    await setAction({ action: "setVendorGroup", setId, vendorGroupId: Number(g90), show: true, score: false });

    // No approval step any more (16 Dec 2026); the Admin can do what any role can.
    for (const who of [AS.divHead, AS.buyer, AS.management]) {
      expect((await post({ action: "create", periodId }, await signIn(who))).status).toBe(403);
    }
  });

  it("a run computes scope for every supplier with activity in the period", async () => {
    const r = await post({ action: "create", periodId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    runId = r.body.runId;
    const res = await detail(runId);
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.run).toMatchObject({ period: "2027-H1", version: 1, status: "draft", jobStatus: "done", scopeRule: "AND" });
    const by = Object.fromEntries(d.suppliers.map((s: { vendorCode: string }) => [s.vendorCode, s]));
    expect(Object.keys(by).sort()).toEqual(["VA", "VB", "VC", "VD", "VQ", "VT"]);
    expect(by.VA).toMatchObject({ poValue: 80_000_000, grpoLines: 12, inAnd: true, inOr: true, inScope: true, reason: null });
    expect(by.VB).toMatchObject({ inAnd: false, inOr: true, inScope: false, reason: "3 receipt lines, below 10" });
    expect(by.VC).toMatchObject({ inAnd: false, inOr: true, reason: "PO value Rp 5.000.000 is below Rp 50.000.000" });
    // USD and cancelled POs are not in the PO value.
    expect(by.VD).toMatchObject({ poValue: 10_000_000, grpoLines: 2, inAnd: false, inOr: false }); // the cancelled GRPO's 5 lines are not counted
    // PO dated before the period: no PO value; its receipts in the period still count.
    expect(by.VQ).toMatchObject({ poValue: 0, grpoLines: 11, inAnd: false, inOr: true, reason: "No PO value in the period" });
    expect(by.VT).toMatchObject({ inAnd: false, inOr: false, reason: "Vendor group V. Import Timber: Score is switched off" });
  });

  // SPEC 5, slice 4 checks (on made-up data; the H1 2026 numbers need the real data, see TEST.md).
  it("the comparison shows suppliers and PO value covered under AND and OR", async () => {
    const d = await (await detail(runId)).json();
    // Scored groups' PO value: 80 + 60 + 5 + 10 + 0 million = 155 million.
    expect(d.comparison).toEqual({
      totalPoValue: 155_000_000,
      and: { suppliers: 1, poValue: 80_000_000, poValuePct: 51.6 },
      or: { suppliers: 4, poValue: 145_000_000, poValuePct: 93.5 },
    });
    const onlyOr = d.suppliers.filter((s: { inAnd: boolean; inOr: boolean }) => s.inOr && !s.inAnd).map((s: { vendorCode: string }) => s.vendorCode).sort();
    expect(onlyOr).toEqual(["VB", "VC", "VQ"]);
  });

  it("every out-of-scope supplier has a reason", async () => {
    const d = await (await detail(runId)).json();
    for (const rule of ["AND", "OR"] as const) {
      const out = d.suppliers.filter((s: { inAnd: boolean; inOr: boolean }) => !(rule === "AND" ? s.inAnd : s.inOr));
      expect(out.length).toBeGreaterThan(0);
      for (const s of out) expect(s.reason, s.vendorCode).toMatch(/\S/);
    }
  });

  it("non-IDR POs are listed as data issues of the run (Q-05)", async () => {
    const d = await (await detail(runId)).json();
    const currency = d.issues.filter((i: { type: string }) => i.type === "currency_not_converted");
    expect(currency).toHaveLength(1);
    expect(currency[0]).toMatchObject({ table: "purchase_order" });
    expect(currency[0].message).toMatch(/PO-D2 \(VD\) is in USD/);
  });

  it("flipping AND / OR changes who is in scope, is audited, and only works on drafts", async () => {
    expect((await post({ action: "setScopeRule", runId, rule: "XOR" })).status).toBe(400);
    expect((await post({ action: "setScopeRule", runId, rule: "OR" })).status).toBe(200);
    const d = await (await detail(runId)).json();
    expect(d.run.scopeRule).toBe("OR");
    expect(d.suppliers.filter((s: { inScope: boolean }) => s.inScope).length).toBe(4);
    const a = (await sql("select before, after from audit_log where action = 'run.scope_rule'")).rows[0];
    expect(a.before).toEqual({ scopeRule: "AND" });
    expect(a.after).toEqual({ scopeRule: "OR", suppliersChanged: 3 });

    await sql("update score_run set status = 'submitted', submitted_by = (select id from app_user limit 1), submitted_at = now() where id = $1", [runId]);
    expect((await post({ action: "setScopeRule", runId, rule: "AND" })).status).toBe(409);
    await sql("update score_run set status = 'draft', submitted_by = null, submitted_at = null where id = $1", [runId]);
  });

  it("the run keeps the settings it used: later settings changes do not reach it", async () => {
    const before = await (await detail(runId)).json();
    const general = (await (await settingsGet(req("/api/settings", { cookie: evaluator }))).json()).general;
    const p = general.parameters;
    p.scope.poValue.minIdr = 1;
    expect((await setAction({ action: "saveParameters", parameters: p })).status).toBe(200);
    // The run's own frozen copy refuses changes.
    const frozen = (await sql("select setting_set_id from score_run where id = $1", [runId])).rows[0].setting_set_id;
    expect((await setAction({ action: "saveParameters", setId: Number(frozen), parameters: p })).status).toBe(409);
    const after = await (await detail(runId)).json();
    expect(after.suppliers).toEqual(before.suppliers);
    expect(after.run.settings.scope.poValue.minIdr).toBe(50_000_000);
  });

  it("a second run is version 2; the run log is audited", async () => {
    const r = await post({ action: "create", periodId });
    expect(r.status).toBe(201);
    const list = await (await GET(req("/api/runs", { cookie: evaluator }))).json();
    expect(list.runs.map((x: { version: number }) => x.version)).toEqual([2, 1]);
    expect(list.periods).toEqual([{ id: periodId, code: "2027-H1", trialRound: false, startDate: "2027-01-01", endDate: "2027-06-30" }]);
    const audit = (await sql("select after from audit_log where action = 'run.create' order by id")).rows;
    expect(audit).toHaveLength(2);
    expect(audit[0].after).toMatchObject({ period: "2027-H1", version: 1, suppliers: 6, inScopeAnd: 1, inScopeOr: 4, dataIssues: 1 });
    expect(audit[0].after.delivery).toMatchObject({ lines: expect.any(Number) });
  });

  it("approval flow off (16 Dec 2026): viewers see every run, read only, and cannot start one", async () => {
    const buyer = await signIn(AS.buyer);
    const list = await (await GET(req("/api/runs", { cookie: buyer }))).json();
    expect(list.runs).toHaveLength(2);
    // Slice 13: viewers get the periods that have a run they may see (one period picker), never an empty one.
    expect(list.periods.map((p: { code: string }) => p.code)).toEqual(["2027-H1"]);
    expect((await detail(runId, buyer)).status).toBe(200);
    expect((await detail(runId, divHead)).status).toBe(200);
    expect((await GET(req("/api/runs"))).status).toBe(401);
  });

  it("a locked run cannot change its scope rule, even in the database", async () => {
    const user = (await sql("select id from app_user where email = $1", [AS.divHead])).rows[0].id;
    await sql(`update score_run set status = 'locked', submitted_by = $2, submitted_at = now(), approved_by = $2, locked_at = now() where id = $1`, [runId, user]);
    expect((await post({ action: "setScopeRule", runId, rule: "AND" })).status).toBe(409);
    await expect(sql("update supplier_score set in_scope = false where score_run_id = $1", [runId])).rejects.toThrow(/locked/);
    const buyer = await signIn(AS.buyer);
    expect((await detail(runId, buyer)).status).toBe(200);
  });

  it("slice 19 (A6): \"All POs, at the IDR amount SAP gives\" counts a USD PO by its IDR amount; a line without one stays out and listed", async () => {
    await sql(`update po_line set line_total_idr = 1500000000 where purchase_order_id = (select id from purchase_order where po_no = 'PO-D2')`);
    await purchase("VD", "PO-D4", "2027-05-04", 7_000, 0, "2027-05-04", "CNY"); // no IDR amount: left out
    const general = (await (await settingsGet(req("/api/settings", { cookie: evaluator }))).json()).general;
    const p = general.parameters;
    expect(p.scope.poValue.currency).toBe("own_rate"); // default since 22 Dec 2026 (user decision, Q-05)
    p.scope.poValue.minIdr = 50_000_000;
    p.scope.poValue.currency = "sap_idr";
    expect((await setAction({ action: "saveParameters", parameters: p })).status).toBe(200);
    expect((await setAction({ action: "saveParameters", parameters: { ...p, scope: { ...p.scope, poValue: { ...p.scope.poValue, currency: "EUR" } } } })).status).toBe(422); // settings problems answer 422
    const id = (await post({ action: "create", periodId })).body.runId;
    const d = await (await detail(id)).json();
    const vd = d.suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VD");
    expect(vd).toMatchObject({ poValue: 1_510_000_000, inAnd: false, inOr: true }); // 10 M IDR + 1.5 bn from the USD PO
    const issues = d.issues.filter((i: { type: string }) => i.type === "currency_not_converted");
    expect(issues.map((i: { message: string }) => i.message)).toEqual([expect.stringMatching(/PO-D4 \(VD\) is in CNY and has lines without an IDR amount/)]);
    // The earlier run keeps Release 1's rule (frozen settings).
    expect((await (await detail(runId)).json()).suppliers.find((s: { vendorCode: string }) => s.vendorCode === "VD").poValue).toBe(10_000_000);
  });

  it("22 Dec 2026 (Q-05): \"converted at our rates\" uses the rate set per currency; without one, SAP's IDR amount (listed); amounts already in IDR are not converted twice", async () => {
    const p = (await (await settingsGet(req("/api/settings", { cookie: evaluator }))).json()).general.parameters;
    p.scope.poValue.currency = "own_rate";
    // Bad rates are refused with the row named.
    for (const bad of [[{ currency: "IDR", idrPerUnit: 1 }], [{ currency: "USD", idrPerUnit: 2 }, { currency: "usd", idrPerUnit: 3 }], [{ currency: "USD", idrPerUnit: 0 }], [{ currency: "DOLLAR", idrPerUnit: 1 }]]) {
      const r = await setAction({ action: "saveParameters", parameters: { ...p, currencyRates: bad } });
      expect(r.status, JSON.stringify(bad)).toBe(422);
      expect(JSON.stringify(r.body)).toMatch(/currencyRates\./);
    }
    const vd = (d: { suppliers: { vendorCode: string; poValue: number }[] }) => d.suppliers.find((s) => s.vendorCode === "VD")!.poValue;
    const issues = (d: { issues: { type: string; message: string }[] }) => d.issues.filter((i) => i.type === "currency_not_converted").map((i) => i.message);
    // Made-up rates. PO-D2: 99,000,000 USD, SAP gives Rp 1.5 bn; at 15 it counts Rp 1,485,000,000 (close to SAP: not listed).
    // PO-D4: 7,000 CNY, no CNY rate and no SAP amount: left out and listed.
    expect((await setAction({ action: "saveParameters", parameters: { ...p, currencyRates: [{ currency: "usd", idrPerUnit: 15 }] } })).status).toBe(200);
    const saved = (await (await settingsGet(req("/api/settings", { cookie: evaluator }))).json());
    expect(saved.general.parameters.currencyRates).toEqual([{ currency: "USD", idrPerUnit: 15 }]);
    expect(saved.currenciesInUse.map((c: { currency: string }) => c.currency).sort()).toEqual(["CNY", "USD"]);
    const d1 = await (await detail((await post({ action: "create", periodId })).body.runId)).json();
    expect(vd(d1)).toBe(10_000_000 + 1_485_000_000);
    expect(d1.run.settings.currencyRates).toEqual([{ currency: "USD", idrPerUnit: 15 }]);
    expect(issues(d1)).toEqual([expect.stringMatching(/PO-D4 \(VD\) is in CNY, which has no rate in Settings and no IDR amount from SAP: left out/)]);
    // CNY with SAP's IDR amount but no rate: SAP's amount is used, and listed.
    await sql(`update po_line set line_total_idr = 30000000 where purchase_order_id = (select id from purchase_order where po_no = 'PO-D4')`);
    const d2 = await (await detail((await post({ action: "create", periodId })).body.runId)).json();
    expect(vd(d2)).toBe(10_000_000 + 1_485_000_000 + 30_000_000);
    expect(issues(d2)).toEqual([expect.stringMatching(/PO-D4 .*no rate in Settings: SAP's IDR amount is used/)]);
    // A USD PO whose amount is already in IDR (equal to SAP's): counted as sent, not × 15; summed up once.
    await purchase("VD", "PO-D5", "2027-05-05", 50_000_000, 0, "2027-05-05", "USD");
    await sql(`update po_line set line_total_idr = line_total where purchase_order_id = (select id from purchase_order where po_no = 'PO-D5')`);
    // With a CNY rate our rate wins over SAP's amount (7,000 × 4,000 = 28 M, close to SAP's 30 M: not listed).
    expect((await setAction({ action: "saveParameters", parameters: { ...p, currencyRates: [{ currency: "USD", idrPerUnit: 15 }, { currency: "CNY", idrPerUnit: 4000 }] } })).status).toBe(200);
    const d3 = await (await detail((await post({ action: "create", periodId })).body.runId)).json();
    expect(vd(d3)).toBe(10_000_000 + 1_485_000_000 + 28_000_000 + 50_000_000);
    expect(issues(d3)).toEqual([expect.stringMatching(/^1 PO in USD came with amounts already in IDR .* our USD rate is not applied/)]);
    // A rate far from SAP's own conversion is listed (USD at 2: Rp 198 M against SAP's Rp 1.5 bn).
    expect((await setAction({ action: "saveParameters", parameters: { ...p, currencyRates: [{ currency: "USD", idrPerUnit: 2 }, { currency: "CNY", idrPerUnit: 4000 }] } })).status).toBe(200);
    const d4 = await (await detail((await post({ action: "create", periodId })).body.runId)).json();
    expect(issues(d4)).toContainEqual(expect.stringMatching(/PO-D2 \(VD\) is in USD: at our rate \(Rp 2\) it counts Rp 198\.000\.000, SAP gives Rp 1\.500\.000\.000/));
    // The earlier runs keep their rates.
    expect(vd(await (await detail(d1.run.id)).json())).toBe(1_495_000_000);
  });
});
