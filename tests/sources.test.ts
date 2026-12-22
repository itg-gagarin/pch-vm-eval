import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as keys, POST as keysPost } from "../api/keys";
import { GET as uploadsGet } from "../api/uploads";
import { POST as uploads } from "../api/uploads";
import { decryptSecret, encryptSecret } from "../api/_lib/sources/crypto";
import { checkUrl, toRows } from "../api/_lib/sources/fetch";
import { guessMapping, toCsv } from "../api/_lib/sources/mapping";
import { mergeRecords } from "../api/_lib/uploads/raw";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// Data sources (user request 16 Dec 2026, migration 0012): the app fetches records from another
// system (an n8n webhook) with that system's key, like Postman. A mock server on this machine
// stands in for n8n. All codes, names and keys are made up.

const KEY = "made-up-key-0123456789-wxyz";
let feed: Record<string, unknown>[] = [];

/** PO-line records the way the n8n feed names its fields; each supplier and item repeats per line. */
const line = (po: string, ln: number, vendor: string, item: string, total: number) => ({
  "PO No.": po, "Line": ln, "Vendor Code": vendor, "Vendor Name": `PT ${vendor}`, "Item No.": item, "Item Description": `Item ${item}`,
  "PO Date": "2027-01-05T00:00:00.000Z", "Qty": 10, "UoM": "PCS", "Line Total": total, "Currency": "IDR", "Status": "Closed", "Extra": { a: 1 },
});

describe.skipIf(!TEST_DATABASE_URL)("Data sources (fetch from another system with its key)", () => {
  let server: Server;
  let base = "";
  let admin = "", evaluator = "";
  let sourceId = 0;
  const post = (cookie: string, body: unknown) => uploads(req("/api/uploads", { method: "POST", cookie, body }));
  const savePost = (cookie: string, body: unknown) => keysPost(req("/api/keys", { method: "POST", cookie, body }));

  beforeAll(async () => {
    await freshDatabase();
    process.env.DATA_SOURCE_ALLOW_LOCAL = "1";
    admin = await signIn(AS.admin);
    evaluator = await signIn(AS.evaluator);
    feed = [line("PO-1", 0, "VK1", "GLUE", 1000), line("PO-1", 1, "VK1", "TAPE", 500), line("PO-2", 0, "VK2", "GLUE", 1200)];
    server = createServer((rq, rs) => {
      if (rq.url === "/redirect") { rs.writeHead(302, { location: "http://10.0.0.1/" }).end(); return; }
      if (rq.headers["x-api-key"] !== KEY) {
        // A badly behaved system that echoes the key it got: the app must not show it.
        rs.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ message: `bad key ${rq.headers["x-api-key"]}` }));
        return;
      }
      if (rq.url === "/text") { rs.writeHead(200).end("<html>login</html>"); return; }
      rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(feed));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    delete process.env.DATA_SOURCE_ALLOW_LOCAL;
    await new Promise((r) => server.close(r));
  });

  it("the key is encrypted, can be read back only with the same secret, and any change is detected", () => {
    const stored = encryptSecret(KEY);
    expect(stored).not.toContain(KEY);
    expect(decryptSecret(stored)).toBe(KEY);
    const parts = stored.split(":");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(decryptSecret(parts.join(":"))).toBeNull();
  });

  it("only https addresses on the public internet are accepted", () => {
    expect(() => checkUrl("ftp://example.com/x")).toThrow(/https/);
    delete process.env.DATA_SOURCE_ALLOW_LOCAL;
    try {
      expect(() => checkUrl("http://example.com/x")).toThrow(/https/);
      expect(() => checkUrl("https://127.0.0.1/x")).toThrow(/private/);
      expect(() => checkUrl("https://192.168.1.5/x")).toThrow(/private/);
      expect(() => checkUrl("https://localhost/x")).toThrow(/private/);
      expect(() => checkUrl("https://user:pw@example.com/x")).toThrow(/key box/);
      expect(checkUrl(" https://n8n.example.com/webhook/po-line ")).toBe("https://n8n.example.com/webhook/po-line");
    } finally {
      process.env.DATA_SOURCE_ALLOW_LOCAL = "1";
    }
  });

  it("reads a list, or an object holding one list; nested values become text", () => {
    expect(toRows([{ a: 1, b: null }, { c: true }])).toEqual({ fields: ["a", "b", "c"], rows: [{ a: "1", b: "" }, { c: "true" }] });
    expect(toRows({ data: [{ a: "x" }], count: 1 }).rows).toEqual([{ a: "x" }]);
    expect(() => toRows("hello")).toThrow(/not a list/);
  });

  it("mapping merges repeated rows, skips empty ones, cleans midnight dates, and fingerprints the set", () => {
    const rows = [{ v: "A", d: "2027-01-05T00:00:00.000Z" }, { v: "A", d: "2027-01-05T00:00:00.000Z" }, { v: "", d: "" }, { v: "B", d: "2027-01-06 00:00:00" }];
    const m = toCsv("holiday", ["v", "d"], rows, { name: { field: "v" }, date: { field: "d" } }, "en");
    expect(m.content).toBe('date,name\r\n"2027-01-05","A"\r\n"2027-01-06","B"\r\n');
    expect(m).toMatchObject({ recordsIn: 4, repeatsMerged: 1, emptySkipped: 1, missingFields: [] });
    const reversed = toCsv("holiday", ["v", "d"], [...rows].reverse(), { name: { field: "v" }, date: { field: "d" } }, "en");
    expect(reversed.sha256).toBe(m.sha256);
  });

  it("a flat export row with every key column empty (a PO line with no MRReg yet) is skipped, not an error", () => {
    // The SAP export of 22 Dec 2026 repeats each PO line; 4,004 had empty MRReg columns and came out as errors.
    const rows = [{ mr: "MR-1", ln: "0", d: "2027-01-05", po: "P-1", it: "I-1", q: "5" }, { mr: "", ln: "", d: "", po: "P-2", it: "I-2", q: "" }];
    const m = toCsv("mrreg", ["mr", "ln", "d", "po", "it", "q"], rows,
      { mrreg_no: { field: "mr" }, line_no: { field: "ln" }, mrreg_date: { field: "d" }, po_no: { field: "po" }, item_code: { field: "it" }, qty_reg: { field: "q" } }, "en");
    expect(m.content.trim().split("\r\n")).toHaveLength(2);
    expect(m.emptySkipped).toBe(1);
  });

  it("the MRReg feed's own field names map onto the MRReg template; its PO number is not taken for the MRReg number", () => {
    const fields = ["MRReg Entry", "No. MRReg", "MRReg Line", "Vendor Name", "Vendor Code", "PO No.", "Item No.", "Item Group", "Item Description", "Qty Reg", "Open Qty Reg"];
    expect(guessMapping("mrreg", fields)).toEqual({
      mrreg_no: { field: "No. MRReg" }, line_no: { field: "MRReg Line" }, vendor_code: { field: "Vendor Code" },
      item_code: { field: "Item No." }, qty_reg: { field: "Qty Reg" }, open_qty_reg: { field: "Open Qty Reg" },
      po_no: { field: "PO No." }, sap_doc_entry: { field: "MRReg Entry" },
    });
  });

  it("only the Admin saves sources; the key is never sent back, stored in clear or audited", async () => {
    expect((await savePost(evaluator, { action: "sourceSave", name: "x", url: base })).status).toBe(403);
    const missingKey = await savePost(admin, { action: "sourceSave", name: "SAP PO lines", url: `${base}/feed`, headerName: "X-API-KEY" });
    expect(missingKey.status).toBe(400);
    const r = await savePost(admin, { action: "sourceSave", name: "SAP PO lines", url: `${base}/feed`, headerName: "X-API-KEY", key: KEY });
    expect(r.status).toBe(201);
    const text = await r.text();
    expect(text).not.toContain(KEY);
    const { source } = JSON.parse(text);
    sourceId = source.id;
    expect(source).toMatchObject({ name: "SAP PO lines", headerName: "X-API-KEY", hasKey: true, keyHint: "wxyz" });
    expect(await (await keys(req("/api/keys", { cookie: admin }))).text()).not.toContain(KEY);
    const stored = (await sql("select key_encrypted from data_source where id = $1", [sourceId])).rows[0].key_encrypted;
    expect(stored).not.toContain(KEY);
    expect(JSON.stringify((await sql("select before, after from audit_log where entity = 'data_source'")).rows)).not.toContain(KEY);
    // Editing without a new key keeps the stored one.
    const edit = await (await savePost(admin, { action: "sourceSave", id: sourceId, name: "SAP PO lines", url: `${base}/feed`, headerName: "X-API-KEY" })).json();
    expect(edit.source).toMatchObject({ hasKey: true, keyHint: "wxyz" });
    expect((await sql("select after from audit_log where action = 'data_source.update'")).rows[0].after.key).toBe("unchanged");
  });

  it("fetch shows the fields, the first records and a first mapping guess; only for the Admin", async () => {
    expect((await post(evaluator, { action: "sourceFetch", sourceId })).status).toBe(403);
    const r = await post(admin, { action: "sourceFetch", sourceId });
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.recordsTotal).toBe(3);
    expect(b.fields).toContain("Vendor Code");
    expect(b.sample[0].Extra).toBe('{"a":1}');
    expect(b.guesses.supplier).toEqual({ vendor_code: { field: "Vendor Code" }, name: { field: "Vendor Name" } });
    expect(b.guesses.holiday).toEqual({});
    expect(b.guesses.grpo).toEqual({});
    expect(b.guesses.po).toMatchObject({ po_no: { field: "PO No." }, item_code: { field: "Item No." }, line_total: { field: "Line Total" } });
    expect((await sql("select last_result from data_source where id = $1", [sourceId])).rows[0].last_result).toBe("200 OK, 3 records");
  });

  it("a wrong key is reported without showing the key, even when the other system echoes it", async () => {
    const other = await (await savePost(admin, { action: "sourceSave", name: "Wrong key", url: `${base}/feed`, headerName: "X-API-KEY", key: "wrong-key-0123456789" })).json();
    const r = await post(admin, { action: "sourceFetch", sourceId: other.source.id });
    expect(r.status).toBe(502);
    const text = await r.text();
    expect(text).toMatch(/401.*key or the key name/);
    expect(text).not.toContain("wrong-key-0123456789");
    const redirect = await (await savePost(admin, { action: "sourceSave", name: "Redirect", url: `${base}/redirect` })).json();
    expect(await (await post(admin, { action: "sourceFetch", sourceId: redirect.source.id })).text()).toMatch(/redirect \(302\)/);
  });

  it("suppliers, items and PO lines load from the feed through the same checks as a file", async () => {
    const supplierMap = {
      vendor_code: { field: "Vendor Code" }, name: { field: "Vendor Name" },
      vendor_group_code: { fixed: "G1" }, vendor_group_name: { fixed: "Local Material" },
    };
    const p = await post(admin, { action: "sourcePreview", sourceId, dataType: "supplier", mapping: supplierMap });
    expect(p.status).toBe(200);
    const pv = await p.json();
    expect(pv).toMatchObject({ status: "preview", rowsOk: 2, rowsError: 0, mapping: { recordsIn: 3, repeatsMerged: 1 } });
    expect((await post(evaluator, { action: "sourceLoad", sourceId, batchId: pv.batchId })).status).toBe(403);
    const s = await post(admin, { action: "sourceLoad", sourceId, batchId: pv.batchId });
    expect(s.status).toBe(200);
    expect((await sql("select count(*)::int as n from supplier")).rows[0].n).toBe(2);
    const batch = (await sql("select channel, data_source_id, status, file_name from import_batch where id = $1", [pv.batchId])).rows[0];
    expect(batch).toMatchObject({ channel: "data_source", data_source_id: String(sourceId), status: "saved", file_name: "SAP PO lines · Suppliers" });
    // The mapping is kept on the source for next time.
    expect((await sql("select mapping from data_source where id = $1", [sourceId])).rows[0].mapping.supplier).toEqual(supplierMap);

    const items = await (await post(admin, { action: "sourcePreview", sourceId, dataType: "item", mapping: { item_code: { field: "Item No." }, description: { field: "Item Description" }, inventory_uom: { field: "UoM" } } })).json();
    expect(items.rowsOk).toBe(2);
    expect((await post(admin, { action: "sourceLoad", sourceId, batchId: items.batchId })).status).toBe(200);

    const poMap = {
      po_no: { field: "PO No." }, line_no: { field: "Line" }, po_date: { field: "PO Date" }, vendor_code: { field: "Vendor Code" },
      item_code: { field: "Item No." }, qty: { field: "Qty" }, uom: { field: "UoM" }, line_total: { field: "Line Total" },
      currency: { field: "Currency" }, doc_status: { field: "Status" },
    };
    const po = await (await post(admin, { action: "sourcePreview", sourceId, dataType: "po", mapping: poMap })).json();
    expect(po).toMatchObject({ status: "preview", rowsOk: 3, rowsError: 0 });
    // The feed changes between the preview and the load: the load is refused, nothing is saved.
    feed = [...feed, line("PO-3", 0, "VK2", "TAPE", 900)];
    const changed = await post(admin, { action: "sourceLoad", sourceId, batchId: po.batchId });
    expect(changed.status).toBe(409);
    expect(await changed.text()).toMatch(/different data/);
    // Same records in another order still match.
    feed = feed.slice(0, 3).reverse();
    expect((await post(admin, { action: "sourceLoad", sourceId, batchId: po.batchId })).status).toBe(200);
    expect((await sql("select count(*)::int as n from po_line")).rows[0].n).toBe(3);
    expect((await sql("select po_date::text as d from purchase_order where po_no = 'PO-1'")).rows[0].d).toBe("2027-01-05");
  });

  it("Release 1.1 A1: the supplier's original record merges its feed rows, lists differing values, and drops personal fields", () => {
    const fields = ["Vendor Code", "Vendor Name", "PO No.", "Contact Person", "Phone", "Vendor Tax ID", "Vendor City"];
    const rows = [
      { "Vendor Code": "VX1", "Vendor Name": "PT Contoh", "PO No.": "P-1", "Contact Person": "Made Up", Phone: "0800", "Vendor Tax ID": "00.000", "Vendor City": "Jakarta" },
      { "Vendor Code": "VX1", "Vendor Name": "PT Contoh", "PO No.": "P-2", "Contact Person": "Made Up", Phone: "0800", "Vendor Tax ID": "00.000", "Vendor City": "Jakarta" },
    ];
    const m = toCsv("supplier", fields, rows, { vendor_code: { field: "Vendor Code" }, name: { field: "Vendor Name" }, vendor_group_name: { fixed: "G" } }, "en");
    expect(m.sourceRows).toHaveLength(1);
    expect(m.sourceRows[0]).toHaveLength(2);
    expect(m.personalFields).toEqual(["Contact Person", "Phone", "Vendor Tax ID"]);
    expect(m.unmappedFields).toEqual(["PO No.", "Vendor City"]);
    expect(mergeRecords(m.sourceRows[0])).toEqual({ "PO No.": ["P-1", "P-2"], "Vendor City": "Jakarta", "Vendor Code": "VX1", "Vendor Name": "PT Contoh" });
  });

  it("a required column left unmapped fails the preview with the usual message", async () => {
    const r = await post(admin, { action: "sourcePreview", sourceId, dataType: "supplier", mapping: { vendor_code: { field: "Vendor Code" } } });
    expect(r.status).toBe(422);
    expect((await r.json()).missingColumns).toEqual(["name", "vendor_group_name"]);
    expect((await post(admin, { action: "sourcePreview", sourceId, dataType: "supplier", mapping: { nope: { field: "x" } } })).status).toBe(400);
  });

  it("after the app's secret changes the key cannot be read: the Admin is told to paste it again", async () => {
    const before = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "another-secret-that-is-long-enough-987654321";
    try {
      const r = await post(admin, { action: "sourceFetch", sourceId });
      // The session cookie is signed with the old secret too, so the request is refused at sign-in.
      expect([401, 409]).toContain(r.status);
      const { sourceForFetch } = await import("../api/_lib/sources/store");
      await expect(sourceForFetch(sourceId)).rejects.toThrow(/paste the key again/);
    } finally {
      process.env.AUTH_SECRET = before;
    }
  });

  it("Release 1.1 D5: preview all from one fetch passes PO lines of a supplier new in the same feed; save all saves everything or nothing", async () => {
    feed = [...feed, line("PO-9", 0, "VK9", "NEWITEM", 300)];
    const before = (await sql("select count(*)::int as n from supplier")).rows[0].n;
    expect((await post(evaluator, { action: "sourcePreviewAll", sourceId })).status).toBe(403);
    const pv = await (await post(admin, { action: "sourcePreviewAll", sourceId })).json();
    expect(pv.kinds.map((k: { dataType: string }) => k.dataType)).toEqual(["supplier", "item", "po"]);
    const po = pv.kinds.find((k: { dataType: string }) => k.dataType === "po");
    expect(po).toMatchObject({ status: "preview", rowsError: 0 });
    expect(po.tables.po_line.new).toBe(1); // PO-9 of the new supplier VK9
    // The preview changed nothing.
    expect((await sql("select count(*)::int as n from supplier")).rows[0].n).toBe(before);
    expect((await sql("select count(*)::int as n from source_record where data_type = 'supplier' and record_key = 'VK9'")).rows[0].n).toBe(0);
    const ids = pv.kinds.map((k: { batchId: number }) => k.batchId);
    // The feed changes before the save: nothing at all is saved.
    feed = [...feed, line("PO-10", 0, "VK9", "NEWITEM", 50)];
    const refused = await post(admin, { action: "sourceSaveAll", sourceId, batchIds: ids });
    expect(refused.status).toBe(409);
    expect((await sql("select count(*)::int as n from supplier")).rows[0].n).toBe(before);
    feed = feed.filter((r) => r["PO No."] !== "PO-10");
    const saved = await (await post(admin, { action: "sourceSaveAll", sourceId, batchIds: ids })).json();
    expect(saved.kinds.map((k: { status: string }) => k.status)).toEqual(["saved", "saved", "saved"]);
    expect((await sql("select count(*)::int as n from supplier")).rows[0].n).toBe(before + 1);
    expect((await sql("select count(*)::int as n from po_line l join purchase_order o on o.id = l.purchase_order_id where o.po_no = 'PO-9'")).rows[0].n).toBe(1);
    // A second save of the same previews is refused.
    expect((await post(admin, { action: "sourceSaveAll", sourceId, batchIds: ids })).status).toBe(409);
    feed = feed.filter((r) => r["PO No."] !== "PO-9");
  });

  it("nightly fetch: only the scheduler with CRON_SECRET; loads every mapped kind in the name of the Admin who switched it on", async () => {
    const cron = (auth?: string) => uploadsGet(new Request("https://app.example.test/api/uploads?cron=sources", { headers: auth ? { authorization: auth } : {} }));
    delete process.env.CRON_SECRET;
    expect((await cron("Bearer whatever")).status).toBe(503);
    process.env.CRON_SECRET = "made-up-cron-secret-0123456789";
    try {
      expect((await cron()).status).toBe(401);
      expect((await cron("Bearer wrong-secret-0123456789xx")).status).toBe(401);
      // Off: nothing is fetched.
      expect(await (await cron("Bearer made-up-cron-secret-0123456789")).json()).toMatchObject({ sources: 0 });
      // Switched on; the feed has a new PO line meanwhile.
      const on = await (await savePost(admin, { action: "sourceSave", id: sourceId, name: "SAP PO lines", url: `${base}/feed`, headerName: "X-API-KEY", autoFetch: true })).json();
      expect(on.source.autoFetch).toBe(true);
      feed = [...feed, line("PO-4", 0, "VK1", "GLUE", 700)];
      const r = await (await cron("Bearer made-up-cron-secret-0123456789")).json();
      expect(r).toMatchObject({ sources: 1, leftForTomorrow: [], problems: [] });
      expect(r.loaded.map((l: { dataType: string }) => l.dataType)).toEqual(["supplier", "item", "po"]);
      expect((await sql("select count(*)::int as n from po_line")).rows[0].n).toBe(5); // 4 in the feed + PO-9 saved by "save all" above
      const batch = (await sql("select created_by, file_name, status from import_batch order by id desc limit 1")).rows[0];
      expect(batch).toMatchObject({ created_by: AS.admin, file_name: "SAP PO lines · PO lines (nightly)", status: "saved" });
      expect((await sql("select last_result from data_source where id = $1", [sourceId])).rows[0].last_result).toMatch(/^Nightly: 4 records; saved Suppliers 2, Items 2, PO lines 4$/);
      // Loading all by hand does the same, in the name of the Admin pressing the button.
      expect((await post(evaluator, { action: "sourceLoadAll", sourceId })).status).toBe(403);
      const all = await post(admin, { action: "sourceLoadAll", sourceId });
      expect(all.status).toBe(200);
      // Once the Admin who switched it on is no longer Admin, the nightly load stops.
      await sql("update app_user set role = 'evaluator' where email = $1", [AS.admin]);
      const stopped = await (await cron("Bearer made-up-cron-secret-0123456789")).json();
      expect(stopped.problems[0].error).toBe("no admin");
      expect(stopped.loaded).toEqual([]);
      await sql("update app_user set role = 'admin' where email = $1", [AS.admin]);
    } finally {
      delete process.env.CRON_SECRET;
    }
  });

  it("deleting a source wipes its key", async () => {
    expect((await savePost(admin, { action: "sourceDelete", id: sourceId })).status).toBe(200);
    const row = (await sql("select key_encrypted, header_name, deleted_at from data_source where id = $1", [sourceId])).rows[0];
    expect(row.key_encrypted).toBeNull();
    expect(row.deleted_at).not.toBeNull();
    expect((await post(admin, { action: "sourceFetch", sourceId })).status).toBe(404);
  });
});
