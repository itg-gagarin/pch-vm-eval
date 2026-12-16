import { beforeAll, describe, expect, it } from "vitest";
import { GET } from "../api/master";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Master data lists: column filters on the server (user request 16 Dec 2026: "on each table we want
// filtering, multiple and single"). Every code and name below is made up.

describe.skipIf(!TEST_DATABASE_URL)("Master data filters (/api/master)", () => {
  let evaluator = "";
  const get = (q: Record<string, string>) => GET(req(`/api/master?${new URLSearchParams(q)}`, { cookie: evaluator }));
  const list = async (type: string, filters: unknown) => {
    const r = await get({ type, filters: JSON.stringify(filters) });
    expect(r.status, await r.clone().text()).toBe(200);
    return (await r.json()) as { rows: Record<string, unknown>[]; total: number; filters: { name: string; kind: string }[] };
  };

  beforeAll(async () => {
    await freshDatabase();
    evaluator = await signIn(AS.evaluator);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G10', 'V. Local Material', 't', 't'), ('G20', 'V. Import Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by)
               select v, 'PT ' || v, (select id from vendor_group where code = g), 't', 't'
                 from (values ('VA', 'G10'), ('VB', 'G10'), ('VC', 'G20')) x(v, g)`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('RESIN', 'Resin', 't', 't')`);
    // three POs: VA open in January, VB closed in February, VC cancelled in March
    for (const [no, v, date, status] of [["PO-1", "VA", "2026-01-10", "Open"], ["PO-2", "VB", "2026-02-10", "Closed"], ["PO-3", "VC", "2026-03-10", "Cancelled"]]) {
      const po = (await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by)
                             select $1, $2, id, 'IDR', $3, 't', 't' from supplier where vendor_code = $4 returning id`, [no, date, status, v])).rows[0].id;
      await sql(`insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, created_by, updated_by)
                 select $1, 0, id, 1, 'PCS', 100, 't', 't' from item where item_code = 'RESIN'`, [po]);
    }
  });

  it("lists the filters a list offers", async () => {
    const r = await list("po", {});
    expect(r.total).toBe(3);
    expect(r.filters.map((f) => f.name)).toEqual(["group", "status", "currency", "poDate", "required"]);
  });

  it("several values in one filter mean any of them; one value is a single choice", async () => {
    expect((await list("po", { status: { in: ["Open", "Closed"] } })).total).toBe(2);
    expect((await list("po", { status: { in: ["Cancelled"] } })).rows.map((r) => r.poNo)).toEqual(["PO-3"]);
  });

  it("filters on different columns all apply together; dates take a range", async () => {
    expect((await list("po", { group: { in: ["V. Local Material"] }, poDate: { min: "2026-02-01" } })).rows.map((r) => r.poNo)).toEqual(["PO-2"]);
    expect((await list("po", { poDate: { min: "2026-01-01", max: "2026-02-28" } })).total).toBe(2);
  });

  it("counts each value of a filter, given the other filters but not its own", async () => {
    const r = await get({ type: "po", facet: "status", filters: JSON.stringify({ status: { in: ["Open"] }, group: { in: ["V. Local Material"] } }) });
    expect(r.status).toBe(200);
    expect((await r.json()).values).toEqual([["Closed", 1], ["Open", 1]]);
  });

  it("refuses a filter the list does not offer, and badly shaped values", async () => {
    expect((await get({ type: "po", filters: JSON.stringify({ "o.po_no; drop table x": { in: ["1"] } }) })).status).toBe(400);
    expect((await get({ type: "po", filters: JSON.stringify({ poDate: { min: "yesterday" } }) })).status).toBe(400);
    expect((await get({ type: "po", filters: "{not json" })).status).toBe(400);
    expect((await get({ type: "po", facet: "poDate" })).status).toBe(400);
  });

  it("a picked value with quotes reaches the database only as a parameter", async () => {
    expect((await list("po", { status: { in: ["Open' or '1'='1"] } })).total).toBe(0);
  });
});
