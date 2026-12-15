import { beforeAll, describe, expect, it } from "vitest";
import { POST } from "../api/uploads";
import { checkNcfRecords } from "../api/_lib/ncf/sync";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// NCF records from the NCF platform (slice 10 sync entry; SPEC 3.5, 3.6). All codes and values are made up.

const ncf = (no: string, over: Record<string, unknown> = {}) => ({
  ncfNo: no, status: "CLOSED", supplierCode: "VN1", poNo: "PO-1", sentAt: "2027-02-10", respondedAt: "2027-02-12", replyComplete: "Y",
  items: [{ itemCode: "GLUE", qtyReceived: 100, qtyDefect: 10, qtyReturn: 10 }], ...over,
});

describe("NCF records: shape checks (pure)", () => {
  it("refuses missing numbers, bad dates, a reply before sending, negative quantities and duplicates", () => {
    const { records, errors } = checkNcfRecords([
      ncf("N-1"),
      ncf(""),
      ncf("N-3", { sentAt: "10/02/2027" }),
      ncf("N-4", { respondedAt: "2027-02-01" }),
      ncf("N-5", { items: [{ itemCode: "GLUE", qtyReceived: 1, qtyDefect: 0, qtyReturn: -1 }] }),
      ncf("N-1"),
    ]);
    expect(records.map((r) => r.ncfNo)).toEqual(["N-1"]);
    expect(errors.map((e) => e.rowNo)).toEqual([2, 3, 4, 5, 6]);
    expect(records[0]!.replyComplete).toBe(true);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("NCF sync entry (/api/uploads action ncfSync)", () => {
  let evaluator = "", buyer = "";
  const send = (cookie: string, records: unknown[]) => POST(req("/api/uploads", { method: "POST", cookie, body: { action: "ncfSync", source: "test", records } }));

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    buyer = await signIn(AS.buyer);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G1', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by) values ('VN1', 'PT VN1', (select id from vendor_group), 't', 't')`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('GLUE', 'Glue', 't', 't')`);
  });

  it("only roles that load data may send NCF records", async () => {
    expect((await send(buyer, [ncf("N-1")])).status).toBe(403);
  });

  it("saves good records, refuses unknown codes with a row error, and logs the batch", async () => {
    const r = await send(evaluator, [ncf("N-1"), ncf("N-2", { supplierCode: "NOPE" }), ncf("N-3", { items: [{ itemCode: "X", qtyReceived: 1, qtyDefect: 0, qtyReturn: 0 }] })]);
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.tables.ncf).toEqual({ new: 1, changed: 0, unchanged: 0, void: 0 });
    expect(b.errors.map((e: { rowNo: number }) => e.rowNo)).toEqual([2, 3]);
    const row = (await sql(`select to_char(sent_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as d, reply_complete from ncf where ncf_no = 'N-1'`)).rows[0];
    expect(row).toEqual({ d: "2027-02-10", reply_complete: true });
    expect((await sql(`select channel, data_type, rows_ok, rows_error from import_batch where id = $1`, [b.batchId])).rows[0])
      .toEqual({ channel: "ncf_api", data_type: "ncf", rows_ok: 1, rows_error: 2 });
  });

  it("sending the same NCF twice changes nothing; a changed NCF is updated and its items replaced", async () => {
    expect((await (await send(evaluator, [ncf("N-1")])).json()).tables.ncf).toEqual({ new: 0, changed: 0, unchanged: 1, void: 0 });
    const changed = ncf("N-1", { respondedAt: "2027-02-20", items: [{ itemCode: "GLUE", qtyReceived: 100, qtyDefect: 20, qtyReturn: 20 }] });
    expect((await (await send(evaluator, [changed])).json()).tables.ncf).toEqual({ new: 0, changed: 1, unchanged: 0, void: 0 });
    const items = (await sql(`select qty_return::float8 as r from ncf_item ni join ncf n on n.id = ni.ncf_id where n.ncf_no = 'N-1' and ni.deleted_at is null`)).rows;
    expect(items).toEqual([{ r: 20 }]);
    expect((await (await send(evaluator, [changed])).json()).tables.ncf).toEqual({ new: 0, changed: 0, unchanged: 1, void: 0 });
  });

  it("a VOID NCF that was never sent is counted as void, not an error, and removes an earlier copy", async () => {
    const b = await (await send(evaluator, [{ ncfNo: "N-1", status: "VOID", supplierCode: "VN1", sentAt: null, items: [] }])).json();
    expect(b.tables.ncf).toEqual({ new: 0, changed: 0, unchanged: 0, void: 1 });
    expect(b.errorsTotal).toBe(0);
    expect((await sql(`select count(*)::int as n from ncf where ncf_no = 'N-1' and deleted_at is null`)).rows[0].n).toBe(0);
  });
});
