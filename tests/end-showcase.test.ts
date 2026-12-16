import { beforeAll, describe, expect, it } from "vitest";
import { POST as uploads } from "../api/uploads";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Ending the masked showcase (16 Dec 2026): after the real data is uploaded over the masked copy,
// the Admin removes what is left of it. All codes and values are made up.
describe.skipIf(!TEST_DATABASE_URL)("end showcase (POST /api/uploads action endShowcase)", () => {
  let admin = "", evaluator = "";
  const end = (cookie: string, confirm = "END SHOWCASE") => uploads(req("/api/uploads", { method: "POST", cookie, body: { action: "endShowcase", confirm } }));

  beforeAll(async () => {
    await freshDatabase();
    admin = await signIn(AS.admin);
    evaluator = await signIn(AS.evaluator);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('SHOW-G01', 'V. Local Material', 't', 't')`);
    for (const code of ["SHOW-0001", "REAL-1"]) {
      await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by) values ($1, $1, (select id from vendor_group), 't', 't')`, [code]);
    }
    await sql(`insert into lead_time (supplier_id, lead_time_days, valid_from, created_by, updated_by) values ((select id from supplier where vendor_code = 'SHOW-0001'), 7, '2025-01-01', 't', 't')`);
    await sql(`insert into purchase_order (po_no, po_date, supplier_id, currency, doc_status, created_by, updated_by) values ('PO-1', '2027-01-05', (select id from supplier where vendor_code = 'SHOW-0001'), 'IDR', 'Closed', 't', 't')`);
  });

  it("only the Admin, with the typed confirmation", async () => {
    expect((await end(evaluator)).status).toBe(403);
    expect((await end(admin, "yes")).status).toBe(400);
  });

  it("refuses while a masked supplier still holds a PO", async () => {
    const r = await end(admin);
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/1 POs, 0 receipts and 0 NCFs/);
  });

  it("after the real upload moved the PO: soft-deletes the masked supplier and its lead time, keeps the rest, audits", async () => {
    await sql(`update purchase_order set supplier_id = (select id from supplier where vendor_code = 'REAL-1')`);
    const r = await end(admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ suppliers: 1, leadTimes: 1, runs: 0 });
    const live = (await sql(`select vendor_code from supplier where deleted_at is null order by 1`)).rows.map((x) => x.vendor_code);
    expect(live).toEqual(["REAL-1"]);
    expect((await sql(`select count(*)::int as n from supplier where deleted_at is not null`)).rows[0].n).toBe(1);
    expect((await sql(`select count(*)::int as n from vendor_group where deleted_at is null`)).rows[0].n).toBe(1);
    expect((await sql(`select after from audit_log where action = 'showcase.end'`)).rows[0].after).toMatchObject({ suppliers: 1, leadTimes: 1 });
  });
});
