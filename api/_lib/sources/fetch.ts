// Fetches rows from a data source (migration 0012): a GET to the address the Admin entered, with
// the source's key in the header the Admin named, as Postman does. The answer must be JSON: a
// list of records, or an object holding one list of records (n8n answers a list).
//
// Safety: only https addresses on the public internet. Addresses on this machine or a private
// network are refused (the check runs on the address the name points to, not only on the name),
// and redirects are not followed, so a source cannot make the app reach inside a network.
// Tests set DATA_SOURCE_ALLOW_LOCAL=1 to fetch from a mock server on this machine.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { HttpError } from "../http.js";
import { getPool } from "../db.js";

export const FETCH_TIMEOUT_MS = 45_000;
/** Biggest answer read, in bytes; a longer feed must be split (for example by month). */
export const MAX_ANSWER_BYTES = 30_000_000;
export const MAX_SOURCE_ROWS = 100_000;

export type SourceRow = Record<string, string>;
export interface Fetched { fields: string[]; rows: SourceRow[]; httpStatus: number }

const localAllowed = () => process.env.DATA_SOURCE_ALLOW_LOCAL === "1" && process.env.VERCEL_ENV === undefined;

/**
 * SAP tables that n8n fills in this database (migration 0021), and the view that gives each one in the
 * shape of an upload template. A data source with the address "sap:<table>" reads that view.
 */
export const SAP_TABLES: Record<string, string> = {
  vms_suppliers: "feed_suppliers",
  vms_items: "feed_items",
  vms_po_lines: "feed_po",
  vms_mrreg_lines: "feed_mrreg",
  vms_grpo_lines: "feed_grpo",
};

export const isSapAddress = (url: string) => url.startsWith("sap:");

/** Checks an address typed by the Admin; returns it cleaned or throws a 400 that says what is wrong. */
export function checkUrl(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (isSapAddress(text)) {
    if (!SAP_TABLES[text.slice(4)]) throw new HttpError(400, `"${text}" is not an SAP table. Use one of: ${Object.keys(SAP_TABLES).map((t) => `sap:${t}`).join(", ")}.`);
    return text;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, "Enter the full address, starting with https://");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localAllowed())) {
    throw new HttpError(400, "The address must start with https:// so the key travels encrypted.");
  }
  if (url.username || url.password) throw new HttpError(400, "Do not put a user name or password in the address: use the key box.");
  if (!localAllowed() && isPrivateHost(url.hostname)) throw new HttpError(400, "This address is on a private network or this machine; the app only fetches from public addresses.");
  if (text.length > 500) throw new HttpError(400, "The address is longer than 500 characters.");
  return url.toString();
}

/** Header names the app sets itself, which a source may not replace. */
const RESERVED = new Set(["host", "content-length", "connection", "cookie", "transfer-encoding", "accept-encoding"]);

export function checkHeaderName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,60}$/.test(name) || RESERVED.has(name.toLowerCase())) {
    throw new HttpError(400, "The key name must be an HTTP header name, for example X-API-KEY or Authorization.");
  }
  return name;
}

function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s.startsWith("::ffff:")) return isPrivateIp(s.slice(7));
    return s === "::" || s === "::1" || s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe8") || s.startsWith("fe9") ||
      s.startsWith("fea") || s.startsWith("feb") || s.startsWith("ff");
  }
  return false;
}

function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || isPrivateIp(h);
}

/** Every address the name points to must be public (a public name can point inside a network). */
async function checkResolved(hostname: string): Promise<void> {
  if (localAllowed()) return;
  let found: { address: string }[];
  try {
    found = await lookup(hostname.replace(/^\[|\]$/g, ""), { all: true });
  } catch {
    throw new HttpError(502, `The name ${hostname} could not be found. Check the address.`);
  }
  if (found.length === 0 || found.some((a) => isPrivateIp(a.address))) {
    throw new HttpError(400, "This address points to a private network; the app only fetches from public addresses.");
  }
}

/** Removes the key from text that is about to be shown, in case the other system echoes it. */
function redact(text: string, key: string | null): string {
  return key && key.length >= 4 ? text.split(key).join("•••") : text;
}

/** Reads an SAP table's feed view: the same answer an n8n webhook would give, without leaving the database. */
async function readSapTable(table: string): Promise<Fetched> {
  const view = SAP_TABLES[table];
  if (!view) throw new HttpError(400, `"sap:${table}" is not an SAP table.`);
  const r = await getPool().query({ text: `select * from sap.${view} limit ${MAX_SOURCE_ROWS + 1}`, rowMode: "array" });
  if (r.rows.length > MAX_SOURCE_ROWS) throw new HttpError(413, `sap.${table} has more than ${MAX_SOURCE_ROWS.toLocaleString("en")} rows. Ask for a shorter date range in the n8n query.`);
  const fields = r.fields.map((f) => f.name);
  const rows = r.rows.map((vals: unknown[]) => Object.fromEntries(fields.map((f, i) => [f, vals[i] === null || vals[i] === undefined ? "" : String(vals[i])])));
  return { fields, rows, httpStatus: 200 };
}

export async function fetchSource(url: string, headerName: string | null, key: string | null): Promise<Fetched> {
  if (isSapAddress(url)) return readSapTable(url.slice(4));
  const target = new URL(url);
  await checkResolved(target.hostname);
  const headers: Record<string, string> = { accept: "application/json" };
  if (headerName && key) headers[headerName] = key;

  let res: Response;
  try {
    res = await fetch(target, { headers, redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (err) {
    const timeout = (err as Error).name === "TimeoutError";
    throw new HttpError(502, timeout
      ? `${target.host} did not answer within ${FETCH_TIMEOUT_MS / 1000} seconds. Try again, or ask for a smaller feed (for example one month).`
      : `Could not reach ${target.host}: ${(err as Error).message}.`);
  }
  if (res.status >= 300 && res.status < 400) {
    throw new HttpError(502, `${target.host} answered with a redirect (${res.status}) to ${res.headers.get("location") ?? "another address"}. Enter that address instead.`);
  }
  const body = redact(await readCapped(res, target.host), key);
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? " The key or the key name is probably wrong." : "";
    throw new HttpError(502, `${target.host} answered ${res.status} ${res.statusText}.${hint} It said: ${body.slice(0, 200) || "(nothing)"}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new HttpError(502, `${target.host} did not answer with JSON. It began with: ${body.slice(0, 120)}`);
  }
  return { ...toRows(parsed, target.host), httpStatus: res.status };
}

async function readCapped(res: Response, host: string): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel();
      throw new HttpError(413, `${host} sent more than ${MAX_ANSWER_BYTES / 1_000_000} MB. Ask for a smaller feed (for example one month at a time).`);
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Turns the JSON answer into rows of text, with the field names in the order they first appear. */
export function toRows(parsed: unknown, host = "The source"): { fields: string[]; rows: SourceRow[] } {
  let list: unknown;
  if (Array.isArray(parsed)) list = parsed;
  else if (isRecord(parsed)) {
    const arrays = Object.values(parsed).filter(Array.isArray);
    if (arrays.length === 1) list = arrays[0];
    else if (arrays.length === 0) list = [parsed];
  }
  if (!Array.isArray(list)) throw new HttpError(502, `${host} answered JSON, but not a list of records.`);
  if (list.length > MAX_SOURCE_ROWS) throw new HttpError(413, `${host} sent ${list.length.toLocaleString("en")} records; the app reads at most ${MAX_SOURCE_ROWS.toLocaleString("en")} at a time.`);
  const fields: string[] = [];
  const seen = new Set<string>();
  const rows = list.map((rec, i) => {
    if (!isRecord(rec)) throw new HttpError(502, `${host} answered a list, but record ${i + 1} is not a record with fields.`);
    const row: SourceRow = {};
    for (const [k, v] of Object.entries(rec)) {
      if (!seen.has(k)) { seen.add(k); fields.push(k); }
      row[k] = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    }
    return row;
  });
  return { fields, rows };
}
