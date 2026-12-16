import { beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "../api/keys";
import { POST as uploads } from "../api/uploads";
import { GET as runs } from "../api/runs";
import { GET as audit } from "../api/audit";
import { AS, freshDatabase, req, signIn, sql } from "./helpers";
import { TEST_DATABASE_URL } from "./setup-db";

// API keys (user request 16 Dec 2026, migration 0011): another system sends data with a key.
// All codes and values are made up.

/** A request carrying an API key instead of a session cookie. */
function withKey(path: string, key: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const ncf = (no: string) => ({
  ncfNo: no, status: "CLOSED", supplierCode: "VK1", poNo: "PO-1", sentAt: "2027-02-10", respondedAt: "2027-02-12", replyComplete: "Y",
  items: [{ itemCode: "GLUE", qtyReceived: 100, qtyDefect: 10, qtyReturn: 10 }],
});

describe.skipIf(!TEST_DATABASE_URL)("API keys (/api/keys)", () => {
  let admin = "", evaluator = "";
  let key = "";
  let keyId = 0;

  beforeAll(async () => {
    await freshDatabase();
    admin = await signIn(AS.admin);
    evaluator = await signIn(AS.evaluator);
    await sql(`insert into vendor_group (code, name, created_by, updated_by) values ('G1', 'V. Local Material', 't', 't')`);
    await sql(`insert into supplier (vendor_code, name, vendor_group_id, created_by, updated_by) values ('VK1', 'PT VK1', (select id from vendor_group), 't', 't')`);
    await sql(`insert into item (item_code, description, created_by, updated_by) values ('GLUE', 'Glue', 't', 't')`);
  });

  it("only the Admin makes and lists keys", async () => {
    expect((await GET(req("/api/keys", { cookie: evaluator }))).status).toBe(403);
    expect((await POST(req("/api/keys", { method: "POST", cookie: evaluator, body: { action: "create", name: "x" } }))).status).toBe(403);
    expect((await POST(req("/api/keys", { method: "POST", cookie: admin, body: { action: "create", name: " " } }))).status).toBe(400);
  });

  it("a new key is shown once; the database keeps only its hash; making it is audited", async () => {
    const r = await POST(req("/api/keys", { method: "POST", cookie: admin, body: { action: "create", name: "NCF platform" } }));
    expect(r.status).toBe(201);
    const b = await r.json();
    key = b.key;
    keyId = b.apiKey.id;
    expect(key).toMatch(/^pchvm_[A-Za-z0-9_-]{43}$/);
    expect(b.apiKey).toMatchObject({ name: "NCF platform", prefix: key.slice(0, 12), madeBy: "Dummy Admin", revokedAt: null });
    const stored = (await sql("select key_hash, key_prefix from api_key where id = $1", [keyId])).rows[0];
    expect(stored.key_hash).not.toContain(key.slice(6));
    expect(stored.key_hash).toHaveLength(64);
    const list = await (await GET(req("/api/keys", { cookie: admin }))).json();
    expect(JSON.stringify(list)).not.toContain(key);
    const a = (await sql("select after from audit_log where action = 'api_key.create'")).rows[0].after;
    expect(JSON.stringify(a)).not.toContain(key);
  });

  it("the key sends NCF records and reads the upload log, recorded under the key", async () => {
    const r = await uploads(withKey("/api/uploads", key, { action: "ncfSync", source: "NCF platform", records: [ncf("NK-1")] }));
    expect(r.status, await r.clone().text()).toBe(200);
    expect((await r.json()).tables.ncf.new).toBe(1);
    expect((await sql("select created_by from import_batch order by id desc limit 1")).rows[0].created_by).toBe(`api-key:${keyId}`);
    expect((await sql("select last_used_at from api_key where id = $1", [keyId])).rows[0].last_used_at).not.toBeNull();
  });

  it("the key can do nothing else", async () => {
    expect((await runs(withKey("/api/runs", key))).status).toBe(403);
    expect((await audit(withKey("/api/audit", key))).status).toBe(403);
    expect((await GET(withKey("/api/keys", key))).status).toBe(403);
  });

  it("a wrong or revoked key is refused", async () => {
    expect((await uploads(withKey("/api/uploads", "pchvm_wrong", { action: "ncfSync", records: [] }))).status).toBe(401);
    expect((await POST(req("/api/keys", { method: "POST", cookie: admin, body: { action: "revoke", id: keyId } }))).status).toBe(200);
    expect((await uploads(withKey("/api/uploads", key, { action: "ncfSync", records: [ncf("NK-2")] }))).status).toBe(401);
    expect((await POST(req("/api/keys", { method: "POST", cookie: admin, body: { action: "revoke", id: keyId } }))).status).toBe(409);
    expect((await sql("select count(*)::int as n from audit_log where action = 'api_key.revoke'")).rows[0].n).toBe(1);
  });
});
