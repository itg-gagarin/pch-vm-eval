// Data sources in the database (migration 0012). The key is read here, decrypted, and handed only
// to fetchSource(); nothing in this file returns it to a caller that answers a browser.
import type pg from "pg";
import type { CurrentUser } from "../auth.js";
import { inTransaction, writeAudit } from "../audit.js";
import { getPool } from "../db.js";
import { HttpError } from "../http.js";
import { isDataType, type DataType } from "../uploads/templates.js";
import { checkHeaderName, checkUrl } from "./fetch.js";
import { decryptSecret, encryptSecret, keyHint } from "./crypto.js";
import { checkMapping, type Mapping } from "./mapping.js";

export interface SourceView {
  id: number;
  name: string;
  url: string;
  headerName: string | null;
  hasKey: boolean;
  keyHint: string | null;
  numberFormat: "en" | "id";
  mapping: Partial<Record<DataType, Mapping>>;
  lastFetchedAt: string | null;
  lastResult: string | null;
  /** Fetched and loaded every night (migration 0013). */
  autoFetch: boolean;
  lastAutoAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

const SELECT = `select id, name, url, header_name, key_encrypted is not null as has_key, key_hint, number_format, mapping,
                       last_fetched_at, last_result, auto_fetch, last_auto_at, updated_by, updated_at from data_source`;

const view = (r: Record<string, unknown>): SourceView => ({
  id: Number(r.id), name: String(r.name), url: String(r.url), headerName: (r.header_name as string) ?? null,
  hasKey: Boolean(r.has_key), keyHint: (r.key_hint as string) || null, numberFormat: r.number_format as "en" | "id",
  mapping: (r.mapping ?? {}) as SourceView["mapping"], lastFetchedAt: (r.last_fetched_at as string) ?? null,
  lastResult: (r.last_result as string) ?? null, autoFetch: Boolean(r.auto_fetch), lastAutoAt: (r.last_auto_at as string) ?? null, updatedBy: String(r.updated_by), updatedAt: String(r.updated_at),
});

export async function listSources(): Promise<SourceView[]> {
  return (await getPool().query(`${SELECT} where deleted_at is null order by lower(name)`)).rows.map(view);
}

/** The source and its key in plain text, for a fetch. Throws 404, or 409 when the key cannot be read. */
export async function sourceForFetch(id: unknown): Promise<{ source: SourceView; key: string | null }> {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, "Say which data source: sourceId is missing.");
  const r = (await getPool().query(`${SELECT.replace("from", ", key_encrypted from")} where id = $1 and deleted_at is null`, [n])).rows[0];
  if (!r) throw new HttpError(404, "This data source does not exist.");
  let key: string | null = null;
  if (r.key_encrypted) {
    key = decryptSecret(r.key_encrypted);
    if (key === null) throw new HttpError(409, "The stored key can no longer be read (the app's secret was changed). Edit the source and paste the key again.");
  }
  return { source: view(r), key };
}

export async function recordFetch(id: number, result: string): Promise<void> {
  await getPool().query("update data_source set last_fetched_at = now(), last_result = $2 where id = $1", [id, result.slice(0, 300)]);
}

export async function saveMapping(db: pg.ClientBase, user: CurrentUser, id: number, type: DataType, mapping: Mapping): Promise<void> {
  await db.query(
    "update data_source set mapping = jsonb_set(mapping, array[$2::text], $3::jsonb), updated_by = $4 where id = $1",
    [id, type, JSON.stringify(mapping), user.email],
  );
}

/**
 * Creates or edits a source. The key is replaced only when a new one is sent; "clearKey" removes
 * it. The audit entry records that the key changed, never the key.
 */
export async function upsertSource(user: CurrentUser, body: Record<string, unknown>): Promise<SourceView> {
  const name = String(body.name ?? "").trim();
  if (!name || name.length > 80) throw new HttpError(400, "Name the source (up to 80 characters), for example SAP PO lines (n8n).");
  const url = checkUrl(body.url);
  const numberFormat = body.numberFormat === "id" ? "id" : "en";
  const newKey = typeof body.key === "string" && body.key.trim() ? body.key.trim() : null;
  if (newKey && newKey.length > 2000) throw new HttpError(400, "The key is longer than 2,000 characters.");
  const clearKey = body.clearKey === true;
  const headerName = body.headerName === undefined || body.headerName === null || String(body.headerName).trim() === "" ? null : checkHeaderName(body.headerName);
  const mapping: Record<string, Mapping> = {};
  if (body.mapping !== undefined) {
    if (typeof body.mapping !== "object" || body.mapping === null) throw new HttpError(400, "The field mapping is not valid.");
    for (const [t, m] of Object.entries(body.mapping)) {
      // Lead times stopped being loaded on 22 Dec 2026 (slice 17): a mapping saved before is dropped quietly.
      if (t === "lead_time") continue;
      if (!isDataType(t)) throw new HttpError(400, `"${t}" is not a kind of data the app loads.`);
      mapping[t] = checkMapping(t, m);
    }
  }
  if (body.autoFetch !== undefined && typeof body.autoFetch !== "boolean") throw new HttpError(400, "The nightly fetch must be on or off.");
  const autoFetch = body.autoFetch as boolean | undefined;
  const id = body.id === undefined || body.id === null ? null : Number(body.id);
  if (id !== null && (!Number.isSafeInteger(id) || id <= 0)) throw new HttpError(400, "The source id is not valid.");

  return inTransaction(async (db) => {
    const before = id === null ? null : (await db.query(
      "select id, name, url, header_name, key_encrypted, key_hint, number_format, auto_fetch from data_source where id = $1 and deleted_at is null for update", [id],
    )).rows[0];
    if (id !== null && !before) throw new HttpError(404, "This data source does not exist.");
    const keepKey = !newKey && !clearKey && before?.key_encrypted;
    const encrypted = newKey ? encryptSecret(newKey) : keepKey ? before.key_encrypted : null;
    const hint = newKey ? keyHint(newKey) : keepKey ? before.key_hint : null;
    if (headerName && !encrypted) throw new HttpError(400, `Paste the key to send in ${headerName}, or leave the key name empty for a source that needs no key.`);
    if (!headerName && newKey) throw new HttpError(400, "Say which header carries the key, for example X-API-KEY.");
    const name_taken = (await db.query("select 1 from data_source where lower(name) = lower($1) and deleted_at is null and id <> coalesce($2, 0)", [name, id])).rows[0];
    if (name_taken) throw new HttpError(409, `A data source called ${name} already exists.`);

    let savedId: number;
    if (before) {
      await db.query(
        `update data_source set name = $2, url = $3, header_name = $4, key_encrypted = $5, key_hint = $6, number_format = $7,
                mapping = case when $8::jsonb is null then mapping else mapping || $8::jsonb end, updated_by = $9 where id = $1`,
        [id, name, url, encrypted ? headerName : null, encrypted, encrypted ? hint : null, numberFormat, body.mapping === undefined ? null : JSON.stringify(mapping), user.email],
      );
      savedId = id!;
      if (autoFetch !== undefined && autoFetch !== before.auto_fetch) {
        await db.query("update data_source set auto_fetch = $2, auto_fetch_by = case when $2 then $3::bigint end where id = $1", [id, autoFetch, user.id]);
      }
    } else {
      savedId = Number((await db.query(
        `insert into data_source (name, url, header_name, key_encrypted, key_hint, number_format, mapping, auto_fetch, auto_fetch_by, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 then $9::bigint end, $10, $10) returning id`,
        [name, url, encrypted ? headerName : null, encrypted, encrypted ? hint : null, numberFormat, JSON.stringify(mapping), autoFetch === true, user.id, user.email],
      )).rows[0].id);
    }
    const keyChange = newKey ? (before?.key_encrypted ? "replaced" : "added") : clearKey && before?.key_encrypted ? "removed" : "unchanged";
    await writeAudit(db, user, {
      action: before ? "data_source.update" : "data_source.create", entity: "data_source", entityId: savedId,
      before: before ? { name: before.name, url: before.url, headerName: before.header_name, numberFormat: before.number_format, autoFetch: before.auto_fetch } : undefined,
      after: { name, url, headerName: encrypted ? headerName : null, numberFormat, key: keyChange, autoFetch: autoFetch ?? before?.auto_fetch ?? false },
    });
    return view((await db.query(`${SELECT} where id = $1`, [savedId])).rows[0]);
  });
}

export async function deleteSource(user: CurrentUser, rawId: unknown): Promise<void> {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Say which data source to delete.");
  await inTransaction(async (db) => {
    // The key is wiped, not only hidden: a deleted source keeps no secret.
    const r = (await db.query(
      `update data_source set deleted_at = now(), key_encrypted = null, key_hint = null, header_name = null, updated_by = $2
        where id = $1 and deleted_at is null returning name, url`, [id, user.email],
    )).rows[0];
    if (!r) throw new HttpError(404, "This data source does not exist.");
    await writeAudit(db, user, { action: "data_source.delete", entity: "data_source", entityId: id, before: { name: r.name, url: r.url } });
  });
}
