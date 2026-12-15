import { beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { GET, POST } from "../api/settings";
import { buildSnapshot } from "../api/_lib/settings/store";
import { DEFAULT_PARAMETERS, checkParameters, missingForApproval, type Parameters } from "../api/_lib/settings/parameters";
import { checkFlagRule } from "../api/_lib/settings/flags";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Slice 3 (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023). Every code below is made up.

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Values the owner has not decided yet (Q-01, OPEN-2), filled with test values only. */
function complete(p: Parameters = DEFAULT_PARAMETERS): Parameters {
  const c = clone(p);
  c.gradeBands = { A: 90, B: 80, C: 70, D: 60 };
  c.calendar.workingWeek = "mon-fri";
  return c;
}

describe("settings values (pure checks)", () => {
  it("the defaults are valid, with weights 35/35/20/10 adding up to 100", () => {
    expect(checkParameters(DEFAULT_PARAMETERS).problems).toEqual([]);
    expect(DEFAULT_PARAMETERS.weights).toEqual({ delivery: 35, quality: 35, price: 20, responsiveness: 10 });
  });

  it("weights must add up to 100", () => {
    const p = clone(DEFAULT_PARAMETERS);
    p.weights.price = 25;
    expect(checkParameters(p).problems).toEqual([{ field: "weights", message: "The weights add up to 105; they must add up to 100." }]);
  });

  it("grade bands may be empty, but when filled must step down from A to D", () => {
    const p = clone(DEFAULT_PARAMETERS);
    p.gradeBands = { A: 80, B: 85, C: null, D: 50 };
    expect(checkParameters(p).problems.map((x) => x.field)).toEqual(["gradeBands.B"]);
  });

  it("refuses tables that do not go up, scores above 100 and both scope tests off", () => {
    const p = clone(DEFAULT_PARAMETERS);
    p.quality.table[1].upToPct = 0.2;
    p.quality.aboveScore = 120;
    p.responsiveness.points[2].upToDays = 3;
    p.scope.poValue.on = false;
    p.scope.grpoLines.on = false;
    const fields = checkParameters(p).problems.map((x) => x.field);
    expect(fields).toEqual(expect.arrayContaining(["quality.table", "quality.aboveScore", "responsiveness.points", "scope"]));
  });

  it("drops unknown fields, so nothing unexpected is stored", () => {
    const { value } = checkParameters({ ...clone(DEFAULT_PARAMETERS), extra: "x" });
    expect(value).not.toHaveProperty("extra");
  });

  it("open owner decisions block approval: grade bands (Q-01), working week (OPEN-2), price formula (OPEN-1)", () => {
    const missing = missingForApproval(DEFAULT_PARAMETERS, { delivery: "D", quality: "Q", responsiveness: "R", total: "T" });
    expect(missing).toEqual(["Grade bands A to D (SPEC Q-01)", "Working week, Mon-Fri or Mon-Sat (OPEN-2)", "Price formula (OPEN-1)"]);
    expect(missingForApproval(complete(), { delivery: "D", quality: "Q", price: "P", responsiveness: "R", total: "T" })).toEqual([]);
  });

  it("flag rules: a name, an action and a valid condition are needed; codes are cleaned", () => {
    expect(checkFlagRule({ name: "", action: "mark", condition: { type: "sap_return_no_ncf" } }).problem).toMatch(/name/);
    expect(checkFlagRule({ name: "x", action: "delete", condition: { type: "sap_return_no_ncf" } }).problem).toMatch(/only mark/);
    expect(checkFlagRule({ name: "x", action: "mark", condition: { type: "anything" } }).problem).toMatch(/condition type/);
    expect(checkFlagRule({ name: "x", action: "mark", condition: { type: "price_change_over", pct: 0 } }).problem).toMatch(/price change/);
    expect(checkFlagRule({ name: "x", action: "mark", condition: { type: "metric_below", metric: "price", below: 50 } }).problem).toMatch(/Delivery or Quality/);
    const ok = checkFlagRule({ name: " Watch ", action: "hold_from_scoring", condition: { type: "listed_suppliers", codes: "VT001, VT002\nVT001" } });
    expect(ok.rule).toEqual({ name: "Watch", action: "hold_from_scoring", active: true, condition: { type: "listed_suppliers", codes: ["VT001", "VT002"] } });
  });
});

describe.skipIf(!TEST_DATABASE_URL)("settings (/api/settings)", () => {
  let evaluator = "";
  let divHead = "";
  let admin = "";
  let setId = 0;

  async function post(body: Record<string, unknown>, who = evaluator) {
    const res = await POST(req("/api/settings", { method: "POST", cookie: who, body }));
    return { status: res.status, body: await res.json() };
  }
  async function detail(id: number, who = evaluator) {
    const res = await GET(req(`/api/settings?set=${id}`, { cookie: who }));
    return (await res.json()).set;
  }
  async function variantId(code: string): Promise<number> {
    return Number((await sql("select id from formula_variant where code = $1", [code])).rows[0].id);
  }

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    divHead = await signIn(AS.divHead);
    admin = await signIn(AS.admin);
    // Made-up master data and one PO in 2027-H1.
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values
                 ('G10', 'V. Local Material', 't', 't'), ('G20', 'V. Import Timber', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
                 select 'VT001', 'PT Uji Satu', id, 't', 't' from vendor_group where code = 'G10'`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('IT-1', 'Item satu', 't', 't')`);
    await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                 select 'PO-1', '2027-02-01', id, 'IDR', 'Open', 't', 't' from supplier where vendor_code = 'VT001'`);
    await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
                 select o.id, n, i.id, 10, 'PCS', 1000, 't', 't' from purchase_order o, item i, generate_series(0, 2) n`);
  });

  it("every role can read settings; only the evaluator and Admin edit; only the Div. Head approves", async () => {
    for (const who of [AS.buyer, AS.management, AS.divHead]) {
      const cookie = await signIn(who);
      expect((await GET(req("/api/settings", { cookie }))).status).toBe(200);
      expect((await post({ action: "createPeriod", code: "2027-H1" }, cookie)).status).toBe(403);
    }
    expect((await GET(req("/api/settings"))).status).toBe(401);
    expect((await post({ action: "approve", setId: 1 }, evaluator)).status).toBe(403);
    expect((await post({ action: "approve", setId: 1 }, admin)).status).toBe(403);
  });

  it("the built-in formula variants are listed (OPEN-9: chosen from a list, no free text)", async () => {
    const body = await (await GET(req("/api/settings", { cookie: evaluator }))).json();
    const codes = body.variants.map((v: { code: string }) => v.code);
    expect(codes).toEqual(expect.arrayContaining(["DELIVERY_ON_TIME_COMPLETE", "PRICE_POINTS_DIV_2", "PRICE_WITHIN_ALLOWANCE_100", "TOTAL_WEIGHTED_NA_SHARED"]));
  });

  it("a new period starts as a draft with the defaults, the only-choice formulas and the default flag rule", async () => {
    const bad = await post({ action: "createPeriod", code: "2027-H3" });
    expect(bad.status).toBe(400);
    const r = await post({ action: "createPeriod", code: "2027-h1", trialRound: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const set = r.body.set;
    setId = set.id;
    expect(set.status).toBe("draft");
    expect(set.period).toEqual({ id: expect.any(Number), code: "2027-H1", startDate: "2027-01-01", endDate: "2027-06-30", trialRound: true });
    expect(set.parameters).toEqual(DEFAULT_PARAMETERS);
    expect(Object.keys(set.variants).sort()).toEqual(["delivery", "quality", "responsiveness", "total"]); // price: OPEN-1
    expect(set.flagRules).toHaveLength(1);
    expect(set.flagRules[0]).toMatchObject({ name: "SAP return with no NCF", target: "po_line", action: "mark", active: true });
    // All vendor groups default to Show and Score on (SPEC 3.3).
    expect(set.vendorGroups.map((g: { code: string; show: boolean; score: boolean }) => [g.code, g.show, g.score])).toEqual([["G10", true, true], ["G20", true, true]]);
    expect((await post({ action: "createPeriod", code: "2027-H1" })).status).toBe(409);
  });

  it("refuses invalid values and saves nothing", async () => {
    const p = clone(DEFAULT_PARAMETERS);
    p.weights.delivery = 50;
    const r = await post({ action: "saveParameters", setId, parameters: p });
    expect(r.status).toBe(422);
    expect(r.body.problems[0].field).toBe("weights");
    expect((await detail(setId)).parameters.weights.delivery).toBe(35);
  });

  it("cannot approve while owner decisions are open, and says what is missing", async () => {
    const r = await post({ action: "approve", setId }, divHead);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Grade bands.*Working week.*Price formula/);
  });

  it("the evaluator edits the draft: values, formulas, vendor groups and flag rules; each change is audited", async () => {
    expect((await post({ action: "saveParameters", setId, parameters: complete() })).status).toBe(200);
    // A variant for another metric is refused.
    expect((await post({ action: "chooseVariant", setId, metric: "price", variantId: await variantId("DELIVERY_ON_TIME_COMPLETE") })).status).toBe(400);
    expect((await post({ action: "chooseVariant", setId, metric: "price", variantId: await variantId("PRICE_POINTS_DIV_2") })).status).toBe(200);
    const g20 = Number((await sql("select id from vendor_group where code = 'G20'")).rows[0].id);
    const vg = await post({ action: "setVendorGroup", setId, vendorGroupId: g20, show: true, score: false });
    expect(vg.body.set.vendorGroups.find((g: { code: string }) => g.code === "G20")).toMatchObject({ show: true, score: false });

    const rule = await post({ action: "saveFlagRule", setId, rule: { name: "Watch list", action: "hold_from_scoring", condition: { type: "listed_suppliers", codes: ["VT001", "VT999"] } } });
    expect(rule.status, JSON.stringify(rule.body)).toBe(200);
    const saved = rule.body.set.flagRules.find((r: { name: string }) => r.name === "Watch list");
    expect(saved.target).toBe("supplier"); // follows from the condition type
    const changed = await post({ action: "saveFlagRule", setId, id: saved.id, rule: { name: "Watch list", action: "mark", active: false, condition: saved.condition } });
    expect(changed.body.set.flagRules.find((r: { id: number }) => r.id === saved.id)).toMatchObject({ action: "mark", active: false });

    const actions = (await sql("select action, user_email, before, after from audit_log where action like 'settings.%' order by id")).rows;
    expect(actions.map((a) => a.action)).toEqual([
      "settings.period.create", "settings.parameters.save", "settings.variant.choose", "settings.vendor_group.update",
      "settings.flag_rule.create", "settings.flag_rule.update",
    ]);
    expect(actions.every((a) => a.user_email === AS.evaluator)).toBe(true);
    expect(actions[1].before.gradeBands.A).toBeNull();
    expect(actions[1].after.gradeBands.A).toBe(90);
    expect(actions[3].before).toMatchObject({ vendorGroup: "G20", score: true });
    expect(actions[3].after).toMatchObject({ vendorGroup: "G20", score: false });
  });

  it("previews a listed rule: known and unknown codes, and the PO lines it would catch", async () => {
    const r = await post({ action: "previewFlagRule", setId, condition: { type: "listed_suppliers", codes: ["VT001", "VT999"] } });
    expect(r.body.preview).toEqual({ checkedNow: true, known: ["VT001"], unknown: ["VT999"], poLines: 3, suppliers: 1 });
    const later = await post({ action: "previewFlagRule", setId, condition: { type: "metric_below", metric: "quality", below: 60 } });
    expect(later.body.preview.checkedNow).toBe(false);
    expect((await post({ action: "previewFlagRule", setId, condition: { type: "listed_suppliers", codes: ["VT001"] } }, await signIn(AS.buyer))).status).toBe(403);
  });

  it("a flag rule can be removed from a draft (kept in the database, audited)", async () => {
    const r = await post({ action: "saveFlagRule", setId, rule: { name: "Temp", action: "mark", condition: { type: "price_change_over", pct: 30 } } });
    const id = r.body.set.flagRules.find((x: { name: string }) => x.name === "Temp").id;
    const removed = await post({ action: "removeFlagRule", setId, id });
    expect(removed.body.set.flagRules.map((x: { name: string }) => x.name)).not.toContain("Temp");
    expect((await sql("select deleted_at from flag_rule where id = $1", [id])).rows[0].deleted_at).not.toBeNull();
    expect((await sql("select count(*)::int as n from audit_log where action = 'settings.flag_rule.remove'")).rows[0].n).toBe(1);
    expect((await post({ action: "removeFlagRule", setId, id })).status).toBe(404);
  });

  it("the Div. Head approves; then nothing in the set can change, through the app or the database", async () => {
    const r = await post({ action: "approve", setId }, divHead);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.set).toMatchObject({ status: "approved", approvedBy: expect.any(String) });

    expect((await post({ action: "saveParameters", setId, parameters: complete() })).status).toBe(409);
    expect((await post({ action: "discardDraft", setId })).status).toBe(409);
    expect((await post({ action: "approve", setId }, divHead)).status).toBe(409);

    await expect(sql("update setting_set set parameters = '{}' where id = $1", [setId])).rejects.toThrow(/approved/);
    await expect(sql("update setting_set set status = 'draft' where id = $1", [setId])).rejects.toThrow(/approved/);
    await expect(sql("update flag_rule set active = true where setting_set_id = $1", [setId])).rejects.toThrow(/approved/);
    await expect(sql("delete from setting_variant where setting_set_id = $1", [setId])).rejects.toThrow(/approved/);
    await expect(sql(`insert into vendor_group_setting (setting_set_id, vendor_group_id, created_by, updated_by)
                      select $1, id, 't', 't' from vendor_group where code = 'G10'`, [setId])).rejects.toThrow(/approved/);
    const audit = (await sql("select user_email, after from audit_log where action = 'settings.approve'")).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0].user_email).toBe(AS.divHead);
  });

  it("the run snapshot is a plain copy of the approved settings, and only approved settings can be used", async () => {
    const db = new pg.Pool({ connectionString: TEST_DATABASE_URL });
    try {
      const snap = await buildSnapshot(db, setId);
      expect(snap.period.code).toBe("2027-H1");
      expect(snap.period.trialRound).toBe(true);
      expect(snap.variants.price).toBe("PRICE_POINTS_DIV_2");
      expect(snap.vendorGroups.find((g) => g.code === "G20")).toEqual({ code: "G20", name: "V. Import Timber", show: true, score: false });
      // Inactive rules are not copied into a run.
      expect(snap.flagRules.map((r) => r.name)).toEqual(["SAP return with no NCF"]);

      // A new draft from it, edited, leaves the snapshot and the approved set as they were.
      const draft = await post({ action: "newDraft", fromSetId: setId });
      expect(draft.status).toBe(201);
      expect(draft.body.set).toMatchObject({ status: "draft", copiedFromId: setId });
      expect(draft.body.set.flagRules).toHaveLength(2);
      const p = complete();
      p.weights = { delivery: 40, quality: 30, price: 20, responsiveness: 10 };
      expect((await post({ action: "saveParameters", setId: draft.body.set.id, parameters: p })).status).toBe(200);
      expect((await buildSnapshot(db, setId)).parameters.weights.delivery).toBe(35);
      expect(snap.parameters.weights.delivery).toBe(35);

      // Only one draft per period.
      expect((await post({ action: "newDraft", fromSetId: setId })).status).toBe(409);
      await expect(buildSnapshot(db, draft.body.set.id)).rejects.toThrow(/Only approved/);

      // Discard the draft; a new one can then be made.
      expect((await post({ action: "discardDraft", setId: draft.body.set.id })).status).toBe(200);
      expect((await post({ action: "newDraft", fromSetId: setId })).status).toBe(201);
    } finally {
      await db.end();
    }
  });

  it("a new period copies the latest approved settings", async () => {
    const r = await post({ action: "createPeriod", code: "2027-H2" }, admin);
    expect(r.status).toBe(201);
    expect(r.body.set.copiedFromId).toBe(setId);
    expect(r.body.set.parameters.gradeBands).toEqual({ A: 90, B: 80, C: 70, D: 60 });
    expect(r.body.set.period.trialRound).toBe(false);
  });

  it("the trial-round switch is changed and audited", async () => {
    const list = await (await GET(req("/api/settings", { cookie: evaluator }))).json();
    const h1 = list.periods.find((p: { code: string }) => p.code === "2027-H1");
    expect(h1.sets.map((s: { status: string }) => s.status).sort()).toEqual(["approved", "draft"]);
    expect((await post({ action: "updatePeriod", periodId: h1.id, trialRound: false })).status).toBe(200);
    const a = (await sql("select before, after from audit_log where action = 'settings.period.update'")).rows[0];
    expect([a.before.trial_round, a.after.trial_round]).toEqual([true, false]);
  });
});
