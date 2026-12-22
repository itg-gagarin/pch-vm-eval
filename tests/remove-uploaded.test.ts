import { beforeAll, describe, expect, it } from "vitest";
import { POST as uploads } from "../api/uploads";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Removing data loaded from files (user request 22 Dec 2026), now that data sources carry everything.
// All codes and values are made up.
describe.skipIf(!TEST_DATABASE_URL)("remove data loaded from files (POST /api/uploads action removeUploaded)", () => {
  let admin = "", evaluator = "";
  const call = (cookie: string, body: Record<string, unknown>) => uploads(req("/api/uploads", { method: "POST", cookie, body: { action: "removeUploaded", ...body } }));
  const ALL = ["grpo", "mrreg", "p1", "po", "lead_time", "item"];
  const live = async (table: string, col: string) =>
    (await sql(`select ${col} as v from ${table} where deleted_at is null order by 1`)).rows.map((r) => r.v);

  beforeAll(async () => {
    await freshDatabase();
    admin = await signIn(AS.admin);
    evaluator = await signIn(AS.evaluator);
    const batch = async (channel: string, type: string) =>
      (await sql(`insert into import_batch (channel, data_type, status, created_by, updated_by) values ($1, $2, 'saved', 't', 't') returning id`, [channel, type])).rows[0].id;
    const fileSup = await batch("upload", "supplier"), file = await batch("upload", "po"), feed = await batch("data_source", "po");
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G1', 'V. Test', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, import_batch_id, created_by, updated_by) values ('VR1', 'PT Uji', (select id from vendor_group), $1, 't', 't')`, [fileSup]);
    for (const [code, b] of [["IT-FILE", file], ["IT-USED", file], ["IT-FEED", feed]]) {
      await sql(`insert into item (item_code, description, import_batch_id, created_by, updated_by) values ($1, $1, $2, 't', 't')`, [code, b]);
    }
    const po = async (no: string, b: number) => (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, import_batch_id, created_by, updated_by)
      values ($1, '2027-01-05', (select id from supplier), 'IDR', 'Closed', $2, 't', 't') returning id`, [no, b])).rows[0].id;
    const line = async (poId: number, no: number, item: string, b: number) => (await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, import_batch_id, created_by, updated_by)
      values ($1, $2, (select id from item where item_code = $3), 1, 'PCS', 1000, $4, 't', 't') returning id`, [poId, no, item, b])).rows[0].id;
    const poFile = await po("PO-FILE", file), poFeed = await po("PO-FEED", feed);
    const l1 = await line(poFile, 0, "IT-FILE", file); // received only by a file receipt: removed with it
    const l2 = await line(poFile, 1, "IT-FILE", file); // received by a data-source receipt: kept
    await line(poFeed, 0, "IT-USED", feed); // keeps IT-USED although it came from a file
    const grpo = async (no: string, b: number, poLine: number) => {
      const g = (await sql(`insert into grpo (grpo_no, grpo_date, supplier_id, import_batch_id, created_by, updated_by) values ($1, '2027-01-10', (select id from supplier), $2, 't', 't') returning id`, [no, b])).rows[0].id;
      await sql(`insert into grpo_line (grpo_id, line_no, po_line_id, qty, import_batch_id, created_by, updated_by) values ($1, 0, $2, 1, $3, 't', 't')`, [g, poLine, b]);
    };
    await grpo("GR-FILE", file, l1);
    await grpo("GR-FEED", feed, l2);
  });

  it("only the Admin, signed in; kinds must be named; a removal needs the typed confirmation", async () => {
    expect((await call(evaluator, { types: ALL, preview: true })).status).toBe(403);
    expect((await call(admin, { types: ["supplier"], preview: true })).status).toBe(400);
    expect((await call(admin, { types: ALL })).status).toBe(400);
  });

  it("a preview gives the counts and changes nothing", async () => {
    const r = await call(admin, { types: ALL, preview: true });
    expect(r.status).toBe(200);
    expect((await r.json()).counts).toEqual({
      grpo: { removed: 1, kept: 0 }, mrreg: { removed: 0, kept: 0 }, p1: { removed: 0, kept: 0 },
      po: { removed: 1, kept: 1 }, lead_time: { removed: 0, kept: 0 }, item: { removed: 0, kept: 2 },
    });
    expect(await live("grpo", "grpo_no")).toEqual(["GR-FEED", "GR-FILE"]);
    expect(Number((await sql("select count(*) from po_line where deleted_at is null")).rows[0].count)).toBe(3);
  });

  it("removes file data not used by data that stays; keeps suppliers, vendor groups and data-source data; audits", async () => {
    const r = await call(admin, { types: ALL, confirm: "REMOVE UPLOADED DATA" });
    expect(r.status).toBe(200);
    expect(await live("grpo", "grpo_no")).toEqual(["GR-FEED"]);
    expect(await live("purchase_order", "po_no")).toEqual(["PO-FEED", "PO-FILE"]); // PO-FILE keeps its received line
    expect((await sql("select po.po_no, l.line_no from po_line l join purchase_order po on po.id = l.purchase_order_id where l.deleted_at is null order by 1, 2")).rows)
      .toEqual([{ po_no: "PO-FEED", line_no: 0 }, { po_no: "PO-FILE", line_no: 1 }]);
    expect(await live("item", "item_code")).toEqual(["IT-FEED", "IT-FILE", "IT-USED"]); // all still used by live lines
    expect(await live("supplier", "vendor_code")).toEqual(["VR1"]);
    expect(await live("vendor_group", "code")).toEqual(["G1"]);
    const audit = (await sql("select after from audit_log where action = 'uploads.remove_file_data'")).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0].after.counts.po).toEqual({ removed: 1, kept: 1 });
  });

  it("one kind at a time: items go once nothing uses them", async () => {
    await sql("update po_line set deleted_at = now() where id in (select l.id from po_line l join purchase_order po on po.id = l.purchase_order_id where po.po_no = 'PO-FEED')");
    const r = await call(admin, { types: ["item"], confirm: "REMOVE UPLOADED DATA" });
    expect((await r.json()).counts).toEqual({ item: { removed: 1, kept: 1 } }); // IT-USED goes, IT-FILE still on PO-FILE line 1
    expect(await live("item", "item_code")).toEqual(["IT-FEED", "IT-FILE"]);
  });
});
