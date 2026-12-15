// NCF records in, from the NCF platform (SPEC 3.5, 3.6; slice 10 sync; Q-34).
//
// There is no NCF file upload for people (SPEC section 2). NCF records arrive as a batch of JSON
// records in the NCF platform's shape, through POST /api/uploads { action: "ncfSync" }. The daily
// sync (GitHub Actions, once Q-34 gives the API details) will send its pages here. Until then, the
// showcase uses this same entry for the masked NCF sheet of the Excel prototype (docs/DECISIONS.md).
//
// Rules:
//   * an NCF is matched by its number; a record already loaded with the same values changes nothing
//     (running the sync twice changes nothing, TEST slice 10);
//   * the supplier and every item must already be in master data (codes come from SAP, CLAUDE.md
//     section 6); a record that does not match is refused with a row error, the others are saved;
//   * dates are calendar days in Jakarta time (Q-19);
//   * a changed NCF keeps its id; its items are replaced (old rows soft-deleted);
//   * a VOID NCF with no sent date (never sent) is not an error: it is counted as void and, if it was
//     loaded before, removed (soft delete). VOID NCFs never count for a score (SPEC 3.5).
import type pg from "pg";

export interface NcfItemIn { itemCode: string; qtyReceived: number; qtyDefect: number; qtyReturn: number }
export interface NcfIn {
  ncfNo: string; sourceId: string | null; status: string; supplierCode: string; poNo: string | null;
  sentAt: string; respondedAt: string | null; replyComplete: boolean | null; items: NcfItemIn[];
}
export interface NcfError { rowNo: number; column: string | null; message: string }

export const MAX_NCF_RECORDS = 1000;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function day(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).slice(0, 10);
  if (!DATE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) return "bad";
  return s;
}
function qty(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(String(v ?? "0").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function yesNo(v: unknown): boolean | null {
  if (v === true || v === false) return v;
  const s = String(v ?? "").trim().toUpperCase();
  if (["Y", "YES", "TRUE", "1"].includes(s)) return true;
  if (["N", "NO", "FALSE", "0"].includes(s)) return false;
  return null;
}
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Check the shape of each record (no database needed). Returns the clean records and row errors. */
export function checkNcfRecords(raw: unknown): { records: (NcfIn & { rowNo: number })[]; errors: NcfError[]; voided: string[] } {
  if (!Array.isArray(raw)) return { records: [], errors: [{ rowNo: 0, column: "records", message: "records must be a list of NCFs." }], voided: [] };
  const records: (NcfIn & { rowNo: number })[] = [];
  const voided: string[] = [];
  const errors: NcfError[] = [];
  const seen = new Set<string>();
  raw.forEach((r: Record<string, unknown>, i) => {
    const rowNo = i + 1;
    const err = (column: string | null, message: string) => errors.push({ rowNo, column, message });
    const before = errors.length;
    const ncfNo = text(r?.ncfNo);
    if (!ncfNo) err("ncfNo", "The NCF number is missing.");
    else if (seen.has(ncfNo)) err("ncfNo", `NCF ${ncfNo} appears twice in this batch.`);
    const status = text(r?.status).toUpperCase();
    if (!status) err("status", "The NCF status is missing.");
    const supplierCode = text(r?.supplierCode);
    if (!supplierCode) err("supplierCode", "The supplier code is missing.");
    const sentAt = day(r?.sentAt);
    if (ncfNo && status === "VOID" && !sentAt && !seen.has(ncfNo)) { seen.add(ncfNo); voided.push(ncfNo); return; }
    if (!sentAt || sentAt === "bad") err("sentAt", "The sent date is missing or not a date (yyyy-mm-dd).");
    const respondedAt = day(r?.respondedAt);
    if (respondedAt === "bad") err("respondedAt", "The reply date is not a date (yyyy-mm-dd).");
    else if (respondedAt && sentAt && sentAt !== "bad" && respondedAt < sentAt) err("respondedAt", "The reply date is before the sent date.");
    const itemsRaw = Array.isArray(r?.items) ? (r.items as Record<string, unknown>[]) : [];
    const items: NcfItemIn[] = [];
    itemsRaw.forEach((it, j) => {
      const itemCode = text(it?.itemCode);
      const q = { qtyReceived: qty(it?.qtyReceived), qtyDefect: qty(it?.qtyDefect), qtyReturn: qty(it?.qtyReturn) };
      if (!itemCode) err(`items[${j + 1}].itemCode`, "The item code is missing.");
      for (const [k, v] of Object.entries(q)) if (v === null) err(`items[${j + 1}].${k}`, "Quantities must be numbers of 0 or more.");
      items.push({ itemCode, qtyReceived: q.qtyReceived ?? 0, qtyDefect: q.qtyDefect ?? 0, qtyReturn: q.qtyReturn ?? 0 });
    });
    if (errors.length > before) return;
    seen.add(ncfNo);
    records.push({
      rowNo, ncfNo, sourceId: text(r?.sourceId) || null, status, supplierCode, poNo: text(r?.poNo) || null,
      sentAt: sentAt!, respondedAt: respondedAt && respondedAt !== "bad" ? respondedAt : null, replyComplete: yesNo(r?.replyComplete), items,
    });
  });
  return { records, errors, voided };
}

/** Jakarta midnight of a calendar day, so "at time zone 'Asia/Jakarta'" gives the same day back. */
const jakarta = (d: string | null) => (d ? `${d}T00:00:00+07:00` : null);
const itemsKey = (items: { itemCode: string; qtyReceived: number; qtyDefect: number; qtyReturn: number }[]) =>
  items.map((i) => `${i.itemCode}|${+i.qtyReceived}|${+i.qtyDefect}|${+i.qtyReturn}`).sort().join(";");

/** Write the clean records (inside the caller's transaction). Codes that do not match master data become row errors. */
export async function saveNcfRecords(db: pg.ClientBase, records: (NcfIn & { rowNo: number })[], batchId: number, by: string, voided: string[] = []) {
  const errors: NcfError[] = [];
  const counts = { new: 0, changed: 0, unchanged: 0, void: voided.length, items: 0 };
  if (voided.length) {
    const gone = await db.query("update ncf set deleted_at = now(), updated_by = $2 where ncf_no = any($1) and deleted_at is null returning id", [voided, by]);
    if (gone.rowCount) await db.query("update ncf_item set deleted_at = now(), updated_by = $2 where ncf_id = any($1) and deleted_at is null", [gone.rows.map((r) => r.id), by]);
  }
  if (records.length === 0) return { counts, errors };
  const suppliers = new Map((await db.query(
    "select id, vendor_code from supplier where deleted_at is null and vendor_code = any($1)", [[...new Set(records.map((r) => r.supplierCode))]],
  )).rows.map((r) => [r.vendor_code as string, Number(r.id)]));
  const items = new Map((await db.query(
    "select id, item_code from item where deleted_at is null and item_code = any($1)", [[...new Set(records.flatMap((r) => r.items.map((i) => i.itemCode)))]],
  )).rows.map((r) => [r.item_code as string, Number(r.id)]));
  const existing = new Map((await db.query(
    `select n.id, n.ncf_no, n.source_id, n.status, n.supplier_id, n.po_no, to_char(n.sent_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as sent,
            to_char(n.responded_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as replied, n.reply_complete,
            coalesce((select string_agg(i.item_code || '|' || ni.qty_received::float8 || '|' || ni.qty_defect::float8 || '|' || ni.qty_return::float8, ';' order by 1)
                        from ncf_item ni join item i on i.id = ni.item_id where ni.ncf_id = n.id and ni.deleted_at is null), '') as items
       from ncf n where n.deleted_at is null and n.ncf_no = any($1)`,
    [records.map((r) => r.ncfNo)],
  )).rows.map((r) => [r.ncf_no as string, r]));

  for (const r of records) {
    const supplierId = suppliers.get(r.supplierCode);
    if (!supplierId) { errors.push({ rowNo: r.rowNo, column: "supplierCode", message: `Supplier ${r.supplierCode} is not in master data. Load the supplier first.` }); continue; }
    const missing = r.items.filter((i) => !items.has(i.itemCode)).map((i) => i.itemCode);
    if (missing.length) { errors.push({ rowNo: r.rowNo, column: "items", message: `Item ${missing.join(", ")} is not in master data. Load the item first.` }); continue; }
    const old = existing.get(r.ncfNo);
    const key = itemsKey(r.items);
    if (old) {
      // Compare item lists in the same text form the query builds (codes sorted, numbers as plain numbers).
      const oldKey = String(old.items).split(";").filter(Boolean).sort().join(";");
      const same = old.status === r.status && Number(old.supplier_id) === supplierId && (old.po_no ?? null) === r.poNo && old.sent === r.sentAt
        && (old.replied ?? null) === r.respondedAt && (old.reply_complete ?? null) === r.replyComplete && (old.source_id ?? null) === r.sourceId && oldKey === key;
      if (same) { counts.unchanged++; continue; }
      await db.query(
        `update ncf set status = $2, supplier_id = $3, po_no = $4, sent_at = $5, responded_at = $6, reply_complete = $7, source_id = $8,
                import_batch_id = $9, updated_by = $10 where id = $1`,
        [old.id, r.status, supplierId, r.poNo, jakarta(r.sentAt), jakarta(r.respondedAt), r.replyComplete, r.sourceId, batchId, by],
      );
      await db.query("update ncf_item set deleted_at = now(), updated_by = $2 where ncf_id = $1 and deleted_at is null", [old.id, by]);
      await insertItems(db, Number(old.id), r.items, items, by);
      counts.changed++;
    } else {
      const n = await db.query(
        `insert into ncf (ncf_no, source_id, status, supplier_id, po_no, sent_at, responded_at, reply_complete, import_batch_id, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) returning id`,
        [r.ncfNo, r.sourceId, r.status, supplierId, r.poNo, jakarta(r.sentAt), jakarta(r.respondedAt), r.replyComplete, batchId, by],
      );
      await insertItems(db, Number(n.rows[0].id), r.items, items, by);
      counts.new++;
    }
    counts.items += r.items.length;
  }
  return { counts, errors };
}

async function insertItems(db: pg.ClientBase, ncfId: number, list: NcfItemIn[], ids: Map<string, number>, by: string) {
  if (list.length === 0) return;
  await db.query(
    `insert into ncf_item (ncf_id, item_id, qty_received, qty_defect, qty_return, created_by, updated_by)
     select $1, x.item, x.rec, x.def, x.ret, $6, $6 from unnest($2::bigint[], $3::numeric[], $4::numeric[], $5::numeric[]) as x(item, rec, def, ret)`,
    [ncfId, list.map((i) => ids.get(i.itemCode)!), list.map((i) => i.qtyReceived), list.map((i) => i.qtyDefect), list.map((i) => i.qtyReturn), by],
  );
}
