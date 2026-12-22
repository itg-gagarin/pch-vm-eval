// Original records (Release 1.1 slice 12; improvement list A1, A2): every loaded row is also kept as
// it arrived, with all its fields, so a field no template column uses can still be found later
// (PR dates, confirm and close dates, MRReg returns...). A record that changes gets a new version, so
// the first and the latest value of anything (an ETA, a required date) can both be shown.
//
// Personal data is never kept (SPEC Q-49, CLAUDE.md section 5): fields whose name says contact
// person, phone, email, address or tax ID are dropped before anything is stored. The scores need none.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { DataType } from "./templates.js";

export type RawRecord = Record<string, string | string[]>;

/** One changed record, field by field (D3: old vs new values in the preview). */
export interface ValueChange { key: string; fields: { field: string; old: string | null; new: string | null }[] }

/** How many changed records the preview shows field by field. */
export const CHANGES_SHOWN = 50;

const show = (v: string | string[] | undefined) => (v === undefined ? null : Array.isArray(v) ? v.join(" | ") : v);

/** The fields that differ between two versions of a record. */
export function diffRecords(before: RawRecord, after: RawRecord): ValueChange["fields"] {
  const out: ValueChange["fields"] = [];
  for (const k of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const a = show(before[k]), b = show(after[k]);
    if (a !== b) out.push({ field: k, old: a, new: b });
  }
  return out;
}

/** Field names that hold personal data. Matched on the name, case and punctuation ignored. */
const PERSONAL = /(contact|phone|telp|telephone|mobile|whatsapp|e-?mail|address|alamat|tax|npwp|ktp|\bfax\b|\bhp\b)/i;

export function isPersonalField(name: string): boolean {
  return PERSONAL.test(name);
}

/**
 * One record from one or more source rows that load as the same template row (a flat SAP export
 * repeats a PO line on each of its receipts). Fields with one value keep it; fields whose value
 * differs between the rows keep the distinct values as a list. Empty values and personal fields are left out.
 */
export function mergeRecords(rows: Record<string, string>[]): RawRecord {
  const values = new Map<string, string[]>();
  for (const r of rows) {
    for (const [k, v] of Object.entries(r)) {
      if (isPersonalField(k) || v === undefined || v === null || String(v).trim() === "") continue;
      const list = values.get(k) ?? [];
      if (!list.includes(String(v))) list.push(String(v));
      values.set(k, list);
    }
  }
  const out: RawRecord = {};
  for (const k of [...values.keys()].sort()) {
    const list = values.get(k)!;
    out[k] = list.length === 1 ? list[0] : list;
  }
  return out;
}

const hash = (r: RawRecord) => createHash("sha256").update(JSON.stringify(r)).digest("hex");

/** How many records one statement sends: keeps each round trip small. */
const CHUNK = 2000;

/**
 * Keeps the records of one batch: a key seen for the first time gets version 1, a key whose record
 * differs from its latest version gets the next version, an identical record adds nothing.
 * Call inside the batch's transaction. Returns counts in the same shape as the data tables.
 */
export async function saveRawRecords(
  db: pg.ClientBase, type: DataType, records: Map<string, RawRecord>, batchId: number, sourceId: number | null, user: string,
  /** Filled with the first CHANGES_SHOWN changed records, field by field, when given. */
  changes?: ValueChange[],
): Promise<{ new: number; changed: number; unchanged: number }> {
  const counts = { new: 0, changed: 0, unchanged: 0 };
  const entries = [...records.entries()];
  for (let i = 0; i < entries.length; i += CHUNK) {
    const part = entries.slice(i, i + CHUNK);
    const keys = part.map(([k]) => k);
    const latest = new Map<string, { version: number; hash: string }>();
    const r = await db.query(
      `select distinct on (record_key) record_key, version, record_hash from source_record
        where data_type = $1 and record_key = any($2::text[]) and deleted_at is null
        order by record_key, version desc`, [type, keys]);
    for (const x of r.rows) latest.set(x.record_key, { version: Number(x.version), hash: x.record_hash });
    const add: { key: string; version: number; record: RawRecord; hash: string }[] = [];
    for (const [key, record] of part) {
      const h = hash(record);
      const prev = latest.get(key);
      if (prev?.hash === h) { counts.unchanged++; continue; }
      if (prev) counts.changed++; else counts.new++;
      add.push({ key, version: (prev?.version ?? 0) + 1, record, hash: h });
    }
    if (add.length === 0) continue;
    // Old vs new values of the first changed records (before the new versions are written).
    if (changes && changes.length < CHANGES_SHOWN) {
      const want = add.filter((a) => a.version > 1).slice(0, CHANGES_SHOWN - changes.length);
      if (want.length) {
        const old = await db.query(
          `select s.record_key, s.record from source_record s join unnest($2::text[], $3::int[]) as t(k, v) on s.record_key = t.k and s.version = t.v
            where s.data_type = $1 and s.deleted_at is null`,
          [type, want.map((a) => a.key), want.map((a) => a.version - 1)]);
        const before = new Map<string, RawRecord>(old.rows.map((x) => [x.record_key, x.record]));
        for (const a of want) {
          const b = before.get(a.key);
          if (b) changes.push({ key: a.key, fields: diffRecords(b, a.record) });
        }
      }
    }
    await db.query(
      `insert into source_record (data_type, record_key, version, record, record_hash, import_batch_id, data_source_id, created_by, updated_by)
       select $1, t.k, t.v, t.r, t.h, $6, $7, $8, $8 from unnest($2::text[], $3::int[], $4::jsonb[], $5::text[]) as t(k, v, r, h)`,
      [type, add.map((a) => a.key), add.map((a) => a.version), add.map((a) => JSON.stringify(a.record)), add.map((a) => a.hash), batchId, sourceId, user]);
  }
  return counts;
}
