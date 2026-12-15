// /api/master (F-01 follow-up; user request 15 Dec 2026): read-only master data screens.
//
// GET ?type=suppliers|items|groups|po|grpo|lead_times|holidays&q=&group=&offset=&limit=
//      one page of a list, newest or by code, with a search over codes and names
// GET ?type=supplier&id=ID
//      one supplier's profile: details, totals, recent PO lines and receipts, lead times, and its
//      scores in every run this role may see
//
// Everything here comes from the uploads (SAP is the source of every code, CLAUDE.md section 6),
// so nothing is edited on these screens. Permission: data.read (evaluator, Div. Head,
// management, Admin). Buyers have no data access (SPEC section 1).
import { requirePermission } from "./_lib/auth.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json } from "./_lib/http.js";
import { canSeeRun, type RunStatus } from "./_lib/permissions.js";

const MAX_LIMIT = 200;

interface ListDef {
  /** select ... from ... where <filters>: $1 = search pattern or null, $2 = group code or null. */
  from: string;
  select: string;
  search: string;
  group?: string;
  order: string;
}

const LISTS: Record<string, ListDef> = {
  suppliers: {
    select: `x.id, x.vendor_code, x.name, g.code as group_code, g.name as group_name, g.country_type,
             (select count(*) from purchase_order o where o.supplier_id = x.id and o.deleted_at is null)::int as pos,
             (select coalesce(sum(l.line_total), 0) from purchase_order o join po_line l on l.purchase_order_id = o.id
               where o.supplier_id = x.id and o.deleted_at is null and l.deleted_at is null and o.currency = 'IDR')::float8 as po_value_idr,
             (select max(o.po_date) from purchase_order o where o.supplier_id = x.id and o.deleted_at is null) as last_po`,
    from: "supplier x join vendor_group g on g.id = x.vendor_group_id where x.deleted_at is null",
    search: "(x.vendor_code ilike $1 or x.name ilike $1)",
    group: "g.code = $2",
    order: "x.vendor_code",
  },
  items: {
    select: `i.id, i.item_code, i.description, i.inventory_uom, i.item_group,
             (select count(*) from po_line l where l.item_id = i.id and l.deleted_at is null)::int as po_lines`,
    from: "item i where i.deleted_at is null",
    search: "(i.item_code ilike $1 or i.description ilike $1 or i.item_group ilike $1)",
    order: "i.item_code",
  },
  groups: {
    select: `g.id, g.code, g.name, g.country_type,
             (select count(*) from supplier x where x.vendor_group_id = g.id and x.deleted_at is null)::int as suppliers`,
    from: "vendor_group g where g.deleted_at is null",
    search: "(g.code ilike $1 or g.name ilike $1)",
    order: "g.code",
  },
  po: {
    select: `l.id, o.po_no, l.line_no, to_char(o.po_date, 'YYYY-MM-DD') as po_date, x.id as supplier_id, x.vendor_code, x.name,
             i.item_code, l.qty::float8 as qty, l.uom, l.line_total::float8 as line_total, o.currency, o.doc_status,
             to_char(l.required_date, 'YYYY-MM-DD') as required_date,
             (select coalesce(sum(gl.qty), 0) from grpo_line gl where gl.po_line_id = l.id and gl.deleted_at is null)::float8 as received`,
    from: `po_line l join purchase_order o on o.id = l.purchase_order_id join supplier x on x.id = o.supplier_id
           join vendor_group g on g.id = x.vendor_group_id join item i on i.id = l.item_id
           where l.deleted_at is null and o.deleted_at is null`,
    search: "(o.po_no ilike $1 or x.vendor_code ilike $1 or x.name ilike $1 or i.item_code ilike $1)",
    group: "g.code = $2",
    order: "o.po_date desc, o.po_no desc, l.line_no",
  },
  grpo: {
    select: `gl.id, r.grpo_no, gl.line_no, to_char(r.grpo_date, 'YYYY-MM-DD') as grpo_date, x.id as supplier_id, x.vendor_code, x.name,
             o.po_no, l.line_no as po_line_no, i.item_code, gl.qty::float8 as qty, gl.returned_qty::float8 as returned_qty`,
    from: `grpo_line gl join grpo r on r.id = gl.grpo_id join po_line l on l.id = gl.po_line_id
           join purchase_order o on o.id = l.purchase_order_id join supplier x on x.id = r.supplier_id
           join vendor_group g on g.id = x.vendor_group_id join item i on i.id = l.item_id
           where gl.deleted_at is null and r.deleted_at is null`,
    search: "(r.grpo_no ilike $1 or o.po_no ilike $1 or x.vendor_code ilike $1 or x.name ilike $1 or i.item_code ilike $1)",
    group: "g.code = $2",
    order: "r.grpo_date desc, r.grpo_no desc, gl.line_no",
  },
  lead_times: {
    select: `t.id, x.id as supplier_id, x.vendor_code, x.name, i.item_code, t.lead_time_days, to_char(t.valid_from, 'YYYY-MM-DD') as valid_from`,
    from: `lead_time t join supplier x on x.id = t.supplier_id join vendor_group g on g.id = x.vendor_group_id
           left join item i on i.id = t.item_id where t.deleted_at is null`,
    search: "(x.vendor_code ilike $1 or x.name ilike $1 or i.item_code ilike $1)",
    group: "g.code = $2",
    order: "x.vendor_code, i.item_code nulls first, t.valid_from desc",
  },
  holidays: {
    select: "h.id, to_char(h.day, 'YYYY-MM-DD') as day, h.name",
    from: "holiday h where h.deleted_at is null",
    search: "(h.name ilike $1 or to_char(h.day, 'YYYY-MM-DD') like $1)",
    order: "h.day desc",
  },
};

export const GET = handle(async (request) => {
  const user = await requirePermission(request, "data.read");
  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "";
  const db = getPool();

  if (type === "supplier") {
    const id = Number(url.searchParams.get("id"));
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Say which supplier (id).");
    const s = (await db.query(
      `select x.id, x.vendor_code, x.name, x.created_at, x.updated_at, x.updated_by, g.code as group_code, g.name as group_name, g.country_type
         from supplier x join vendor_group g on g.id = x.vendor_group_id where x.id = $1 and x.deleted_at is null`, [id],
    )).rows[0];
    if (!s) throw new HttpError(404, "This supplier does not exist.");
    const stats = (await db.query(
      `select count(distinct o.id)::int as pos, count(l.id)::int as po_lines,
              coalesce(sum(l.line_total) filter (where o.currency = 'IDR'), 0)::float8 as po_value_idr,
              to_char(min(o.po_date), 'YYYY-MM-DD') as first_po, to_char(max(o.po_date), 'YYYY-MM-DD') as last_po,
              count(distinct l.item_id)::int as items,
              (select count(*) from grpo_line gl join grpo r on r.id = gl.grpo_id where r.supplier_id = $1 and gl.deleted_at is null and r.deleted_at is null)::int as receipts,
              (select coalesce(sum(gl.returned_qty), 0) from grpo_line gl join grpo r on r.id = gl.grpo_id where r.supplier_id = $1 and gl.deleted_at is null)::float8 as returned_qty
         from purchase_order o join po_line l on l.purchase_order_id = o.id
        where o.supplier_id = $1 and o.deleted_at is null and l.deleted_at is null`, [id],
    )).rows[0];
    const list = async (key: "po" | "grpo" | "lead_times", limit: number) => (await db.query(
      `select ${LISTS[key].select} from ${LISTS[key].from} and x.id = $1 order by ${LISTS[key].order} limit ${limit}`, [id],
    )).rows;
    const runs = (await db.query(
      `select r.id as run_id, p.code as period, r.version, r.status, s.in_scope, s.delivery::float8 as delivery, s.quality::float8 as quality,
              s.price::float8 as price, s.responsiveness::float8 as responsiveness, s.total::float8 as total, s.grade, s.action
         from supplier_score s join score_run r on r.id = s.score_run_id join period p on p.id = r.period_id
        where s.supplier_id = $1 and s.deleted_at is null and r.deleted_at is null
        order by p.code desc, r.version desc`, [id],
    )).rows.filter((r) => canSeeRun(user.role, r.status as RunStatus));
    return json({
      supplier: {
        id: Number(s.id), vendorCode: s.vendor_code, name: s.name, groupCode: s.group_code, groupName: s.group_name,
        countryType: s.country_type, updatedAt: s.updated_at, updatedBy: s.updated_by,
      },
      stats: {
        pos: stats.pos, poLines: stats.po_lines, poValueIdr: stats.po_value_idr, firstPo: stats.first_po, lastPo: stats.last_po,
        items: stats.items, receipts: stats.receipts, returnedQty: stats.returned_qty,
      },
      poLines: (await list("po", 500)).map(camel),
      receipts: (await list("grpo", 500)).map(camel),
      leadTimes: (await list("lead_times", 500)).map(camel),
      runs: runs.map((r) => ({ ...camel(r), runId: Number(r.run_id) })),
    });
  }

  const def = LISTS[type];
  if (!def) throw new HttpError(400, `Choose a list: ${Object.keys(LISTS).join(", ")}.`);
  const q = (url.searchParams.get("q") ?? "").trim();
  const group = (url.searchParams.get("group") ?? "").trim();
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
  const where = [q ? def.search : null, group && def.group ? def.group : null].filter(Boolean).map((w) => ` and ${w}`).join("");
  const args = [q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null, group || null];
  // Unused $1 / $2 still need a type, so they are named in a no-op condition.
  const typed = " and ($1::text is null or true) and ($2::text is null or true)";
  const [rows, total] = await Promise.all([
    db.query(`select ${def.select} from ${def.from}${where}${typed} order by ${def.order} limit ${limit} offset ${offset}`, args),
    db.query(`select count(*)::int as n from ${def.from}${where}${typed}`, args),
  ]);
  return json({ type, rows: rows.rows.map(camel), total: total.rows[0].n, offset, limit });
});

/** snake_case column names to camelCase keys; ids as numbers. */
function camel(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => {
    const key = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    return [key, (k === "id" || k.endsWith("_id")) && v !== null ? Number(v) : v];
  }));
}
