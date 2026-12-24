// Writes the clean rows of a file into the data tables (F-01; REQ-003, REQ-004).
//
// Every write is an "upsert by key": a new key is added, a known key is updated only if a
// value really changed, and an identical row is left alone. So loading the same file twice
// changes nothing (SPEC 3.1). The counts that come back feed the preview and the upload log.
//
// Optional columns: when the file has no such column, or the cell is empty, the value
// already saved is kept (a SAP DocEntry from a feed is never wiped by a plain upload).
// The one exception is returned_qty: when the file has that column, an empty cell means 0.
import type pg from "pg";
import type { DataType } from "./templates.js";
import type { CheckResult, Row, Value } from "./validate.js";
import { saveRawRecords } from "./raw.js";

export interface TableCount {
  new: number;
  changed: number;
  unchanged: number;
}
export type TableCounts = Record<string, TableCount>;

interface Ctx {
  db: pg.ClientBase;
  batchId: number;
  user: string;
}

/** Writes check.rows (the rows with no error). Call inside a transaction. */
export async function saveRows(db: pg.ClientBase, check: CheckResult, batchId: number, user: string, sourceId: number | null = null): Promise<TableCounts> {
  const ctx: Ctx = { db, batchId, user };
  const rows = check.rows;
  if (rows.length === 0) return {};
  const writers: Record<DataType, () => Promise<TableCounts>> = {
    supplier: () => saveSuppliers(ctx, rows),
    item: () => saveItems(ctx, rows),
    po: () => savePurchaseOrders(ctx, rows, check.presentColumns.includes("eta_original")),
    mrreg: () => saveMrreg(ctx, rows, check.presentColumns),
    grpo: () => saveReceipts(ctx, rows, check.presentColumns.includes("returned_qty")),
    p1: () => saveP1(ctx, rows),
    holiday: () => saveHolidays(ctx, rows),
  };
  const counts = await writers[check.dataType]();
  // The original records next to the clean tables (Release 1.1, A1 and A2).
  if (check.raw && check.raw.size > 0) {
    check.changes = [];
    counts.source_record = await saveRawRecords(db, check.dataType, check.raw, batchId, sourceId, user, check.changes);
  }
  // Refresh the table statistics the database uses to plan its queries. After a big load
  // they are out of date until the background job catches up, and the next upload's checks
  // (for example receipts looking up 15,000 fresh PO lines) can take many times longer.
  const changed = Object.entries(counts).filter(([, c]) => c.new + c.changed > 0).map(([t]) => t);
  // Only a speed-up: if it fails (for example a database login without the right), the save goes on.
  if (changed.length > 0) {
    await db.query("savepoint refresh_stats");
    try {
      await db.query(`analyze ${changed.join(", ")}`);
      await db.query("release savepoint refresh_stats");
    } catch {
      await db.query("rollback to savepoint refresh_stats");
    }
  }
  return counts;
}

const col = (rows: Row[], k: string): Value[] => rows.map((r) => r[k]);

/** One row per document: the first clean row of each (the checks made sure they agree). */
function firstPer(rows: Row[], k: string): Row[] {
  const seen = new Map<Value, Row>();
  for (const r of rows) if (!seen.has(r[k])) seen.set(r[k], r);
  return [...seen.values()];
}

/**
 * Runs an "insert ... on conflict do update ... returning (xmax = 0) as inserted" statement
 * and turns it into counts. Rows that did not change are not returned (the update has a
 * "where ... is distinct from" guard), so unchanged = rows sent - new - changed.
 */
async function upsert(ctx: Ctx, sql: string, params: unknown[], sent: number): Promise<TableCount> {
  const r = await ctx.db.query(
    `with up as (${sql}) select count(*) filter (where inserted)::int as new, count(*) filter (where not inserted)::int as changed from up`,
    params,
  );
  const { new: n, changed } = r.rows[0] as { new: number; changed: number };
  return { new: n, changed, unchanged: sent - n - changed };
}

/**
 * Switch to SAP vendor group codes (SPEC Q-44, decided by the user 22 Dec 2026).
 * Since migration 0014 a group's code was its SAP name ("V. Expedition"), until SAP's codes came.
 * When a supplier load sends SAP's code ("110") for a group the app knows by name, that group
 * takes the code in place: same group, so its Show / Score switches, its suppliers and past runs
 * stay with it. Flag rules that list the old code (draft settings) follow; the change is audited.
 * After the switch, a row without a code (a file without vendor_group_code) finds its group by
 * name instead of making a name-coded group again. A name shared by several groups is left as sent.
 */
async function adoptSapGroupCodes(ctx: Ctx, rows: Row[]): Promise<Row[]> {
  const named = rows.filter((r) => typeof r.vendor_group_code === "string" && typeof r.vendor_group_name === "string");
  if (named.length === 0) return rows;
  const found = await ctx.db.query(
    `select id, code, name from vendor_group where deleted_at is null and (name = any($1::text[]) or code = any($2::text[]))`,
    [[...new Set(named.map((r) => r.vendor_group_name as string))], [...new Set(named.map((r) => r.vendor_group_code as string))]],
  );
  const groups = found.rows as { id: string; code: string; name: string }[];
  const codes = new Set(groups.map((g) => g.code));
  const onlyByName = (name: string) => {
    const g = groups.filter((x) => x.name === name);
    return g.length === 1 ? g[0] : null;
  };
  const renames = new Map<string, { id: string; from: string; to: string }>(); // by group name
  for (const r of named) {
    const code = r.vendor_group_code as string, name = r.vendor_group_name as string;
    if (code === name || codes.has(code) || renames.has(name)) continue;
    const g = onlyByName(name);
    if (g && g.code === g.name) renames.set(name, { id: g.id, from: g.code, to: code });
  }
  for (const x of renames.values()) {
    await ctx.db.query(`update vendor_group set code = $2, updated_by = $3 where id = $1`, [x.id, x.to, ctx.user]);
    await ctx.db.query(
      `update flag_rule f
          set condition = jsonb_set(f.condition, '{codes}', (
                select jsonb_agg(case when c.v = $1 then $2 else c.v end order by c.o)
                  from jsonb_array_elements_text(f.condition -> 'codes') with ordinality c(v, o))),
              updated_by = $3
        where f.deleted_at is null and f.condition ->> 'type' = 'listed_vendor_groups'
          and not exists (select 1 from setting_set s where s.id = f.setting_set_id and s.status = 'approved')
          and f.condition -> 'codes' ? $1`,
      [x.from, x.to, ctx.user]);
    await ctx.db.query(
      `insert into audit_log (user_email, action, entity, entity_id, before, after, created_by, updated_by)
       values ($1, 'vendor_group.recode', 'vendor_group', $2, jsonb_build_object('code', $3::text), jsonb_build_object('code', $4::text), $1, $1)`,
      [ctx.user, x.id, x.from, x.to]);
    codes.add(x.to);
    for (const g of groups) if (g.id === x.id) g.code = x.to;
  }
  // A row whose code is its group name (no code sent) uses the group's SAP code once it has one.
  return rows.map((r) => {
    if (typeof r.vendor_group_code !== "string" || r.vendor_group_code !== r.vendor_group_name || codes.has(r.vendor_group_code)) return r;
    const g = onlyByName(r.vendor_group_name as string);
    return g ? { ...r, vendor_group_code: g.code } : r;
  });
}

async function saveSuppliers(ctx: Ctx, rows: Row[]): Promise<TableCounts> {
  rows = await adoptSapGroupCodes(ctx, rows);
  const groups = firstPer(rows, "vendor_group_code");
  const vendor_group = await upsert(ctx, `
    insert into vendor_group (code, name, created_by, updated_by)
    select t.code, t.name, $3, $3 from unnest($1::text[], $2::text[]) as t(code, name)
    on conflict (code) where deleted_at is null do update
      set name = excluded.name, updated_by = excluded.updated_by
      where vendor_group.name is distinct from excluded.name
    returning (xmax = 0) as inserted`,
    [col(groups, "vendor_group_code"), col(groups, "vendor_group_name"), ctx.user], groups.length);

  const supplier = await upsert(ctx, `
    insert into supplier (vendor_code, name, vendor_group_id, import_batch_id, created_by, updated_by)
    select t.vendor_code, t.name, g.id, $4, $5, $5
      from unnest($1::text[], $2::text[], $3::text[]) as t(vendor_code, name, group_code)
      join vendor_group g on g.code = t.group_code and g.deleted_at is null
    on conflict (vendor_code) where deleted_at is null do update
      set name = excluded.name, vendor_group_id = excluded.vendor_group_id,
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (supplier.name, supplier.vendor_group_id) is distinct from (excluded.name, excluded.vendor_group_id)
    returning (xmax = 0) as inserted`,
    [col(rows, "vendor_code"), col(rows, "name"), col(rows, "vendor_group_code"), ctx.batchId, ctx.user], rows.length);
  return { vendor_group, supplier };
}

async function saveItems(ctx: Ctx, rows: Row[]): Promise<TableCounts> {
  const item = await upsert(ctx, `
    insert into item (item_code, description, inventory_uom, item_group, import_batch_id, created_by, updated_by)
    select t.item_code, t.description, t.uom, t.grp, $5, $6, $6
      from unnest($1::text[], $2::text[], $3::text[], $4::text[]) as t(item_code, description, uom, grp)
    on conflict (item_code) where deleted_at is null do update
      set description = excluded.description,
          inventory_uom = coalesce(excluded.inventory_uom, item.inventory_uom),
          item_group = coalesce(excluded.item_group, item.item_group),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (item.description, item.inventory_uom, item.item_group)
            is distinct from (excluded.description, coalesce(excluded.inventory_uom, item.inventory_uom), coalesce(excluded.item_group, item.item_group))
    returning (xmax = 0) as inserted`,
    [col(rows, "item_code"), col(rows, "description"), col(rows, "inventory_uom"), col(rows, "item_group"), ctx.batchId, ctx.user], rows.length);
  return { item };
}

async function savePurchaseOrders(ctx: Ctx, rows: Row[], hasEtaOriginal = false): Promise<TableCounts> {
  const docs = firstPer(rows, "po_no");
  // etd_header: latest in etd_header, the first value ever seen in etd_header_first (Release 1.1, A2).
  const purchase_order = await upsert(ctx, `
    insert into purchase_order (po_no, sap_doc_entry, po_date, supplier_id, currency, doc_status, etd_header, etd_header_first, import_batch_id, created_by, updated_by)
    select t.po_no, t.doc_entry, t.po_date, s.id, t.currency, t.doc_status, t.etd_header, t.etd_header, $8, $9, $9
      from unnest($1::text[], $2::int[], $3::date[], $4::text[], $5::text[], $6::text[], $7::date[])
           as t(po_no, doc_entry, po_date, vendor_code, currency, doc_status, etd_header)
      join supplier s on s.vendor_code = t.vendor_code and s.deleted_at is null
    on conflict (po_no) where deleted_at is null do update
      set sap_doc_entry = coalesce(excluded.sap_doc_entry, purchase_order.sap_doc_entry),
          po_date = excluded.po_date, supplier_id = excluded.supplier_id,
          currency = excluded.currency, doc_status = excluded.doc_status,
          etd_header = coalesce(excluded.etd_header, purchase_order.etd_header),
          etd_header_first = coalesce(purchase_order.etd_header_first, excluded.etd_header),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (purchase_order.sap_doc_entry, purchase_order.po_date, purchase_order.supplier_id, purchase_order.currency, purchase_order.doc_status,
             purchase_order.etd_header, purchase_order.etd_header_first)
            is distinct from
            (coalesce(excluded.sap_doc_entry, purchase_order.sap_doc_entry), excluded.po_date, excluded.supplier_id, excluded.currency, excluded.doc_status,
             coalesce(excluded.etd_header, purchase_order.etd_header), coalesce(purchase_order.etd_header_first, excluded.etd_header))
    returning (xmax = 0) as inserted`,
    [col(docs, "po_no"), col(docs, "sap_doc_entry"), col(docs, "po_date"), col(docs, "vendor_code"), col(docs, "currency"), col(docs, "doc_status"),
      col(docs, "etd_header"), ctx.batchId, ctx.user],
    docs.length);

  // The original ETA: SAP's first ETA when the feed has it (SAP tables, migration 0021), else the
  // first ETA ever loaded here.
  const etaFirst = hasEtaOriginal
    ? "coalesce(excluded.eta_first, po_line.eta_first)"
    : "coalesce(po_line.eta_first, excluded.eta)";
  // Optional values: an empty cell keeps the saved value. Dates with a "first" column keep the first
  // value ever loaded there and the latest in the plain column (A2), so a revised ETA keeps its original.
  const po_line = await upsert(ctx, `
    insert into po_line (purchase_order_id, line_no, item_id, qty, uom, line_total, required_date, required_date_first, line_status,
                         eta, eta_first, etd, etd_first, pr_no, pr_date, pr_required_date, line_total_idr, import_batch_id, created_by, updated_by)
    select po.id, t.line_no, i.id, t.qty, t.uom, t.line_total, t.required_date, t.required_date, t.line_status,
           t.eta, coalesce(t.eta_original, t.eta), t.etd, t.etd, t.pr_no, t.pr_date, t.pr_required_date, t.line_total_idr, $15, $16, $16
      from unnest($1::text[], $2::int[], $3::text[], $4::numeric[], $5::text[], $6::numeric[], $7::date[], $8::text[],
                  $9::date[], $10::date[], $11::text[], $12::date[], $13::date[], $14::numeric[], $17::date[])
           as t(po_no, line_no, item_code, qty, uom, line_total, required_date, line_status, eta, etd, pr_no, pr_date, pr_required_date, line_total_idr, eta_original)
      join purchase_order po on po.po_no = t.po_no and po.deleted_at is null
      join item i on i.item_code = t.item_code and i.deleted_at is null
    on conflict (purchase_order_id, line_no) where deleted_at is null do update
      set item_id = excluded.item_id, qty = excluded.qty, uom = excluded.uom, line_total = excluded.line_total,
          required_date = coalesce(excluded.required_date, po_line.required_date),
          required_date_first = coalesce(po_line.required_date_first, excluded.required_date),
          line_status = coalesce(excluded.line_status, po_line.line_status),
          eta = coalesce(excluded.eta, po_line.eta), eta_first = ${etaFirst},
          etd = coalesce(excluded.etd, po_line.etd), etd_first = coalesce(po_line.etd_first, excluded.etd),
          pr_no = coalesce(excluded.pr_no, po_line.pr_no), pr_date = coalesce(excluded.pr_date, po_line.pr_date),
          pr_required_date = coalesce(excluded.pr_required_date, po_line.pr_required_date),
          line_total_idr = coalesce(excluded.line_total_idr, po_line.line_total_idr),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (po_line.item_id, po_line.qty, po_line.uom, po_line.line_total, po_line.required_date, po_line.required_date_first, po_line.line_status,
             po_line.eta, po_line.eta_first, po_line.etd, po_line.etd_first, po_line.pr_no, po_line.pr_date, po_line.pr_required_date, po_line.line_total_idr)
            is distinct from
            (excluded.item_id, excluded.qty, excluded.uom, excluded.line_total,
             coalesce(excluded.required_date, po_line.required_date), coalesce(po_line.required_date_first, excluded.required_date),
             coalesce(excluded.line_status, po_line.line_status),
             coalesce(excluded.eta, po_line.eta), ${etaFirst},
             coalesce(excluded.etd, po_line.etd), coalesce(po_line.etd_first, excluded.etd),
             coalesce(excluded.pr_no, po_line.pr_no), coalesce(excluded.pr_date, po_line.pr_date),
             coalesce(excluded.pr_required_date, po_line.pr_required_date), coalesce(excluded.line_total_idr, po_line.line_total_idr))
    returning (xmax = 0) as inserted`,
    [col(rows, "po_no"), col(rows, "line_no"), col(rows, "item_code"), col(rows, "qty"), col(rows, "uom"),
      col(rows, "line_total"), col(rows, "required_date"), col(rows, "line_status"),
      col(rows, "eta"), col(rows, "etd"), col(rows, "pr_no"), col(rows, "pr_date"), col(rows, "pr_required_date"), col(rows, "line_total_idr"),
      ctx.batchId, ctx.user, col(rows, "eta_original")],
    rows.length);
  return { purchase_order, po_line };
}

async function saveReceipts(ctx: Ctx, rows: Row[], hasReturnedQty: boolean): Promise<TableCounts> {
  const docs = firstPer(rows, "grpo_no");
  const grpo = await upsert(ctx, `
    insert into grpo (grpo_no, sap_doc_entry, grpo_date, supplier_id, status, import_batch_id, created_by, updated_by)
    select t.grpo_no, t.doc_entry, t.grpo_date, s.id, t.status, $6, $7, $7
      from unnest($1::text[], $2::int[], $3::date[], $4::text[], $5::text[]) as t(grpo_no, doc_entry, grpo_date, vendor_code, status)
      join supplier s on s.vendor_code = t.vendor_code and s.deleted_at is null
    on conflict (grpo_no) where deleted_at is null do update
      set sap_doc_entry = coalesce(excluded.sap_doc_entry, grpo.sap_doc_entry),
          grpo_date = excluded.grpo_date, supplier_id = excluded.supplier_id,
          status = coalesce(excluded.status, grpo.status),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (grpo.sap_doc_entry, grpo.grpo_date, grpo.supplier_id, grpo.status)
            is distinct from (coalesce(excluded.sap_doc_entry, grpo.sap_doc_entry), excluded.grpo_date, excluded.supplier_id,
                              coalesce(excluded.status, grpo.status))
    returning (xmax = 0) as inserted`,
    [col(docs, "grpo_no"), col(docs, "sap_doc_entry"), col(docs, "grpo_date"), col(docs, "vendor_code"), col(docs, "status"), ctx.batchId, ctx.user],
    docs.length);

  // $7 = does the file have a returned_qty column? If not, keep the returned quantity already saved.
  const grpo_line = await upsert(ctx, `
    insert into grpo_line (grpo_id, line_no, po_line_id, qty, returned_qty, mrreg_no, import_batch_id, created_by, updated_by)
    select g.id, t.line_no, pl.id, t.qty, t.returned_qty, t.mrreg_no, $8, $9, $9
      from unnest($1::text[], $2::int[], $3::text[], $4::int[], $5::numeric[], $6::numeric[], $10::text[])
           as t(grpo_no, line_no, po_no, po_line_no, qty, returned_qty, mrreg_no)
      join grpo g on g.grpo_no = t.grpo_no and g.deleted_at is null
      join purchase_order po on po.po_no = t.po_no and po.deleted_at is null
      join po_line pl on pl.purchase_order_id = po.id and pl.line_no = t.po_line_no and pl.deleted_at is null
    on conflict (grpo_id, line_no) where deleted_at is null do update
      set po_line_id = excluded.po_line_id, qty = excluded.qty,
          returned_qty = case when $7::boolean then excluded.returned_qty else grpo_line.returned_qty end,
          mrreg_no = coalesce(excluded.mrreg_no, grpo_line.mrreg_no),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (grpo_line.po_line_id, grpo_line.qty, grpo_line.returned_qty, grpo_line.mrreg_no)
            is distinct from
            (excluded.po_line_id, excluded.qty, case when $7::boolean then excluded.returned_qty else grpo_line.returned_qty end,
             coalesce(excluded.mrreg_no, grpo_line.mrreg_no))
    returning (xmax = 0) as inserted`,
    [col(rows, "grpo_no"), col(rows, "line_no"), col(rows, "po_no"), col(rows, "po_line_no"), col(rows, "qty"),
      col(rows, "returned_qty"), hasReturnedQty, ctx.batchId, ctx.user, col(rows, "mrreg_no")],
    rows.length);
  return { grpo, grpo_line };
}

/**
 * MRReg lines. The PO is kept as written (po_no, po_line_no); po_line_id links it when that PO
 * line is loaded. Optional columns the file lacks keep the saved value (see the top of this file).
 */
async function saveMrreg(ctx: Ctx, rows: Row[], present: string[]): Promise<TableCounts> {
  // $12: the optional columns the file has. An optional column it lacks keeps the saved value.
  const mrreg_line = await upsert(ctx, `
    insert into mrreg_line (mrreg_no, line_no, sap_doc_entry, mrreg_date, supplier_id, item_id, po_no, po_line_no, po_line_id,
                            qty_reg, open_qty_reg, uom, status, import_batch_id, created_by, updated_by)
    select t.mrreg_no, t.line_no, t.doc_entry, t.mrreg_date, s.id, i.id, t.po_no, t.po_line_no, pl.id,
           t.qty_reg, t.open_qty_reg, t.uom, t.status, $13, $14, $14
      from unnest($1::text[], $2::int[], $3::int[], $4::date[], $5::text[], $6::text[], $7::text[], $8::int[],
                  $9::numeric[], $10::numeric[], $11::text[], $15::text[])
           as t(mrreg_no, line_no, doc_entry, mrreg_date, vendor_code, item_code, po_no, po_line_no, qty_reg, open_qty_reg, uom, status)
      join supplier s on s.vendor_code = t.vendor_code and s.deleted_at is null
      join item i on i.item_code = t.item_code and i.deleted_at is null
      left join purchase_order po on po.po_no = t.po_no and po.deleted_at is null
      left join po_line pl on pl.purchase_order_id = po.id and pl.line_no = t.po_line_no and pl.deleted_at is null
    on conflict (mrreg_no, line_no) where deleted_at is null do update
      set sap_doc_entry = coalesce(excluded.sap_doc_entry, mrreg_line.sap_doc_entry),
          mrreg_date = coalesce(excluded.mrreg_date, mrreg_line.mrreg_date),
          supplier_id = excluded.supplier_id, item_id = excluded.item_id,
          po_no = case when 'po_no' = any($12::text[]) then excluded.po_no else mrreg_line.po_no end,
          po_line_no = case when 'po_line_no' = any($12::text[]) then excluded.po_line_no else mrreg_line.po_line_no end,
          po_line_id = coalesce(excluded.po_line_id, mrreg_line.po_line_id),
          qty_reg = excluded.qty_reg,
          open_qty_reg = case when 'open_qty_reg' = any($12::text[]) then excluded.open_qty_reg else mrreg_line.open_qty_reg end,
          uom = coalesce(excluded.uom, mrreg_line.uom), status = coalesce(excluded.status, mrreg_line.status),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (mrreg_line.sap_doc_entry, mrreg_line.mrreg_date, mrreg_line.supplier_id, mrreg_line.item_id, mrreg_line.po_no,
             mrreg_line.po_line_no, mrreg_line.po_line_id, mrreg_line.qty_reg, mrreg_line.open_qty_reg, mrreg_line.uom, mrreg_line.status)
            is distinct from
            (coalesce(excluded.sap_doc_entry, mrreg_line.sap_doc_entry), coalesce(excluded.mrreg_date, mrreg_line.mrreg_date),
             excluded.supplier_id, excluded.item_id,
             case when 'po_no' = any($12::text[]) then excluded.po_no else mrreg_line.po_no end,
             case when 'po_line_no' = any($12::text[]) then excluded.po_line_no else mrreg_line.po_line_no end,
             coalesce(excluded.po_line_id, mrreg_line.po_line_id), excluded.qty_reg,
             case when 'open_qty_reg' = any($12::text[]) then excluded.open_qty_reg else mrreg_line.open_qty_reg end,
             coalesce(excluded.uom, mrreg_line.uom), coalesce(excluded.status, mrreg_line.status))
    returning (xmax = 0) as inserted`,
    [col(rows, "mrreg_no"), col(rows, "line_no"), col(rows, "sap_doc_entry"), col(rows, "mrreg_date"), col(rows, "vendor_code"),
      col(rows, "item_code"), col(rows, "po_no"), col(rows, "po_line_no"), col(rows, "qty_reg"), col(rows, "open_qty_reg"),
      col(rows, "uom"), present, ctx.batchId, ctx.user, col(rows, "status")],
    rows.length);
  return { mrreg_line };
}

/**
 * Spreadsheet P1 (slice 15): the ATD of Import shipments. The PO and line are linked when loaded
 * (and again at each load, so a P1 loaded before its PO links later). A corrected ATD keeps the first.
 */
async function saveP1(ctx: Ctx, rows: Row[]): Promise<TableCounts> {
  const p1_line = await upsert(ctx, `
    insert into p1_line (po_no, po_line_no, reference, atd, atd_first, qty, vendor_code, purchase_order_id, po_line_id, import_batch_id, created_by, updated_by)
    select t.po_no, t.po_line_no, coalesce(t.reference, ''), t.atd, t.atd, t.qty, t.vendor_code, po.id, pl.id, $7, $8, $8
      from unnest($1::text[], $2::int[], $3::text[], $4::date[], $5::numeric[], $6::text[]) as t(po_no, po_line_no, reference, atd, qty, vendor_code)
      left join purchase_order po on po.po_no = t.po_no and po.deleted_at is null
      left join po_line pl on pl.purchase_order_id = po.id and pl.line_no = t.po_line_no and pl.deleted_at is null
    on conflict (po_no, coalesce(po_line_no, -1), reference) where deleted_at is null do update
      set atd = excluded.atd, atd_first = coalesce(p1_line.atd_first, excluded.atd),
          qty = coalesce(excluded.qty, p1_line.qty), vendor_code = coalesce(excluded.vendor_code, p1_line.vendor_code),
          purchase_order_id = coalesce(excluded.purchase_order_id, p1_line.purchase_order_id),
          po_line_id = coalesce(excluded.po_line_id, p1_line.po_line_id),
          import_batch_id = excluded.import_batch_id, updated_by = excluded.updated_by
      where (p1_line.atd, p1_line.qty, p1_line.vendor_code, p1_line.purchase_order_id, p1_line.po_line_id)
            is distinct from (excluded.atd, coalesce(excluded.qty, p1_line.qty), coalesce(excluded.vendor_code, p1_line.vendor_code),
                              coalesce(excluded.purchase_order_id, p1_line.purchase_order_id), coalesce(excluded.po_line_id, p1_line.po_line_id))
    returning (xmax = 0) as inserted`,
    [col(rows, "po_no"), col(rows, "po_line_no"), col(rows, "reference"), col(rows, "atd"), col(rows, "qty"), col(rows, "vendor_code"), ctx.batchId, ctx.user],
    rows.length);
  return { p1_line };
}

async function saveHolidays(ctx: Ctx, rows: Row[]): Promise<TableCounts> {
  const holiday = await upsert(ctx, `
    insert into holiday (day, name, created_by, updated_by)
    select t.day, t.name, $3, $3 from unnest($1::date[], $2::text[]) as t(day, name)
    on conflict (day) where deleted_at is null do update
      set name = excluded.name, updated_by = excluded.updated_by
      where holiday.name is distinct from excluded.name
    returning (xmax = 0) as inserted`,
    [col(rows, "date"), col(rows, "name"), ctx.user], rows.length);
  return { holiday };
}
