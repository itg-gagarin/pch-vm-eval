// /api/master (F-01 follow-up; user request 15 Dec 2026): read-only master data screens.
//
// GET ?type=suppliers|items|groups|po|mrreg|grpo|p1|evaluation|lead_times|holidays (evaluation: also &summary=suppliers, &export=1)&q=&group=&filters=&offset=&limit=
//      one page of a list, newest or by code, with a search over codes and names.
//      filters (16 Dec 2026): JSON {"<name>": {"in": ["a","b"]} | {"min": "...", "max": "..."}}, names
//      from the list's own filter set below (any other name is refused, so nothing reaches the SQL
//      except as a parameter). Several values in one filter = any of them; filters together = all.
// GET ?type=<list>&facet=<filter name>&q=&filters=
//      the values of one filter with how many rows carry each, given the other filters (at most 200)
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

/** A filter a list offers: a fixed SQL expression, picked from (values) or bounded (range). */
interface FilterDef {
  label: string; expr: string; kind: "values" | "range"; type?: "date" | "number";
  /** expr is a text[]: a row matches when it holds any picked value; "(empty)" = an empty list. */
  array?: true;
}

interface ListDef {
  /** select ... from ... where <filters>: $1 = search pattern or null, $2 = group code or null. */
  from: string;
  select: string;
  search: string;
  group?: string;
  order: string;
  filters?: Record<string, FilterDef>;
  /** Columns for the Excel download (export=1), when the list offers one; pages of up to EXPORT_LIMIT. */
  exportSelect?: string;
}

// 2,000 evaluation lines come to about 2.2 MB of JSON; Vercel stops a response at 4.5 MB.
const EXPORT_LIMIT = 2000;

const EMPTY = "(empty)";
const GROUP: FilterDef = { label: "Vendor group", expr: "g.name", kind: "values" };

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
    filters: { group: GROUP, country: { label: "Local / Import", expr: "g.country_type", kind: "values" } },
  },
  items: {
    select: `i.id, i.item_code, i.description, i.inventory_uom, i.item_group,
             (select count(*) from po_line l where l.item_id = i.id and l.deleted_at is null)::int as po_lines`,
    from: "item i where i.deleted_at is null",
    search: "(i.item_code ilike $1 or i.description ilike $1 or i.item_group ilike $1)",
    order: "i.item_code",
    filters: { itemGroup: { label: "Item group", expr: "i.item_group", kind: "values" }, uom: { label: "UoM", expr: "i.inventory_uom", kind: "values" } },
  },
  groups: {
    select: `g.id, g.code, g.name, g.country_type,
             (select count(*) from supplier x where x.vendor_group_id = g.id and x.deleted_at is null)::int as suppliers`,
    from: "vendor_group g where g.deleted_at is null",
    search: "(g.code ilike $1 or g.name ilike $1)",
    order: "g.code",
    filters: { country: { label: "Local / Import", expr: "g.country_type", kind: "values" } },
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
    filters: {
      group: GROUP,
      status: { label: "Status", expr: "o.doc_status", kind: "values" },
      currency: { label: "Currency", expr: "o.currency", kind: "values" },
      poDate: { label: "PO date", expr: "o.po_date", kind: "range", type: "date" },
      required: { label: "Required", expr: "l.required_date", kind: "range", type: "date" },
    },
  },
  // MRReg lines (17 Dec 2026, SPEC Q-43): kept and shown; the scoring does not use them yet.
  mrreg: {
    select: `m.id, m.mrreg_no, m.line_no, to_char(m.mrreg_date, 'YYYY-MM-DD') as mrreg_date, x.id as supplier_id, x.vendor_code, x.name,
             i.item_code, i.description as item_name, m.po_no, m.po_line_no, (m.po_line_id is not null) as po_loaded,
             m.qty_reg::float8 as qty_reg, m.open_qty_reg::float8 as open_qty_reg, m.uom`,
    from: `mrreg_line m join supplier x on x.id = m.supplier_id join vendor_group g on g.id = x.vendor_group_id
           join item i on i.id = m.item_id where m.deleted_at is null`,
    search: "(m.mrreg_no ilike $1 or m.po_no ilike $1 or x.vendor_code ilike $1 or x.name ilike $1 or i.item_code ilike $1 or i.description ilike $1)",
    group: "g.code = $2",
    order: "m.mrreg_date desc nulls last, m.mrreg_no desc, m.line_no",
    filters: {
      group: GROUP,
      mrregDate: { label: "MRReg date", expr: "m.mrreg_date", kind: "range", type: "date" },
      open: { label: "Open", expr: "case when m.open_qty_reg is null then 'Not given' when m.open_qty_reg > 0 then 'Still open' else 'Fully received' end", kind: "values" },
      itemGroup: { label: "Item group", expr: "i.item_group", kind: "values" },
    },
  },
  // Evaluation line (slice 16, B1-B6): one row per PO line with all its dates, totals and problems.
  evaluation: {
    select: `e.po_line_id as id, e.po_no, e.line_no, to_char(e.po_date, 'YYYY-MM-DD') as po_date, e.supplier_id, e.vendor_code, e.supplier_name as name,
             e.group_name, e.local_import, e.item_code, e.item_name, e.ordered_qty::float8 as ordered_qty, e.uom,
             e.arrived_qty::float8 as arrived_qty, e.received_qty::float8 as received_qty, e.returned_qty::float8 as returned_qty,
             to_char(e.required_date_first, 'YYYY-MM-DD') as required_date_first, to_char(e.required_date, 'YYYY-MM-DD') as required_date,
             to_char(e.eta_first, 'YYYY-MM-DD') as eta_first, to_char(e.eta, 'YYYY-MM-DD') as eta,
             to_char(e.etd_first, 'YYYY-MM-DD') as etd_first, to_char(e.etd, 'YYYY-MM-DD') as etd, e.etd_from_header,
             to_char(e.arrival_first, 'YYYY-MM-DD') as arrival_first, to_char(e.arrival_last, 'YYYY-MM-DD') as arrival_last, e.arrivals,
             to_char(e.atd_first, 'YYYY-MM-DD') as atd_first, to_char(e.atd_last, 'YYYY-MM-DD') as atd_last,
             to_char(e.receipt_first, 'YYYY-MM-DD') as receipt_first, to_char(e.receipt_last, 'YYYY-MM-DD') as receipt_last, e.receipts,
             e.arrival_detail, e.receipt_detail, e.departure_detail, e.dq_flags`,
    from: `evaluation_line e where true`,
    search: "(e.po_no ilike $1 or e.vendor_code ilike $1 or e.supplier_name ilike $1 or e.item_code ilike $1 or e.item_name ilike $1 or e.pr_no ilike $1)",
    group: "e.group_code = $2",
    order: "e.po_date desc, e.po_no desc, e.line_no",
    filters: {
      group: { label: "Vendor group", expr: "e.group_name", kind: "values" },
      localImport: { label: "Local / Import", expr: "e.local_import", kind: "values" },
      poDate: { label: "PO date", expr: "e.po_date", kind: "range", type: "date" },
      flag: { label: "Data problem", expr: "e.dq_flags", kind: "values", array: true },
      status: { label: "PO line status", expr: "e.line_status", kind: "values" },
    },
    exportSelect: `e.po_no as "PO No.", e.line_no as "PO Line", to_char(e.po_date, 'YYYY-MM-DD') as "PO Date", e.doc_status as "PO Status", e.line_status as "Line Status",
             e.vendor_code as "Vendor Code", e.supplier_name as "Vendor Name", e.group_name as "Vendor Group", e.local_import as "Local / Import",
             e.item_code as "Item No.", e.item_name as "Item Name", e.ordered_qty::float8 as "Ordered Qty", e.uom as "UoM",
             e.line_total::float8 as "Line Total", e.currency as "Currency", e.line_total_idr::float8 as "Line Total (IDR, SAP)",
             e.pr_no as "PR No.", to_char(e.pr_date, 'YYYY-MM-DD') as "PR Date", to_char(e.pr_required_date, 'YYYY-MM-DD') as "PR Required Date",
             to_char(e.required_date_first, 'YYYY-MM-DD') as "Required Date (first)", to_char(e.required_date, 'YYYY-MM-DD') as "Required Date (latest)",
             to_char(e.etd_first, 'YYYY-MM-DD') as "ETD (first)", to_char(e.etd, 'YYYY-MM-DD') as "ETD (latest)", e.etd_from_header as "ETD from PO header",
             to_char(e.eta_first, 'YYYY-MM-DD') as "ETA (first)", to_char(e.eta, 'YYYY-MM-DD') as "ETA (latest)",
             to_char(e.arrival_first, 'YYYY-MM-DD') as "ATA / MRReg (first)", to_char(e.arrival_last, 'YYYY-MM-DD') as "ATA / MRReg (last)",
             e.arrivals as "MRReg lines", e.arrived_qty::float8 as "Registered Qty",
             to_char(e.atd_first, 'YYYY-MM-DD') as "ATD / P1 (first)", to_char(e.atd_last, 'YYYY-MM-DD') as "ATD / P1 (last)",
             to_char(e.receipt_first, 'YYYY-MM-DD') as "GRPO (first)", to_char(e.receipt_last, 'YYYY-MM-DD') as "GRPO (last)",
             e.receipts as "GRPO lines", e.received_qty::float8 as "Received Qty", e.returned_qty::float8 as "Returned Qty",
             array_to_string(e.dq_flags, '; ') as "Data problems",
             (select string_agg((x->>'mrreg') || ' ' || coalesce(x->>'date', '') || ' qty ' || ((x->>'qty')::numeric)::float8, '; ') from jsonb_array_elements(e.arrival_detail) x) as "MRReg deliveries",
             (select string_agg((x->>'grpo') || ' ' || (x->>'date') || ' qty ' || ((x->>'qty')::numeric)::float8, '; ') from jsonb_array_elements(e.receipt_detail) x) as "GRPO deliveries"`,
  },
  // Spreadsheet P1 (slice 15): the PO may not be loaded yet, so the supplier and group can be empty.
  p1: {
    select: `p.id, p.po_no, p.po_line_no, nullif(p.reference, '') as reference, to_char(p.atd, 'YYYY-MM-DD') as atd,
             to_char(p.atd_first, 'YYYY-MM-DD') as atd_first, p.qty::float8 as qty, x.id as supplier_id, x.vendor_code, x.name,
             case when p.po_line_id is not null then 'PO line' when p.purchase_order_id is not null then 'Whole PO' else 'Not loaded' end as linked`,
    from: `p1_line p left join purchase_order o on o.id = p.purchase_order_id left join supplier x on x.id = o.supplier_id
           left join vendor_group g on g.id = x.vendor_group_id where p.deleted_at is null`,
    search: "(p.po_no ilike $1 or p.reference ilike $1 or x.vendor_code ilike $1 or x.name ilike $1)",
    group: "g.code = $2",
    order: "p.atd desc, p.po_no desc, p.po_line_no nulls first",
    filters: {
      group: GROUP,
      atd: { label: "ATD", expr: "p.atd", kind: "range", type: "date" },
      linked: { label: "Matched to", expr: "case when p.po_line_id is not null then 'PO line' when p.purchase_order_id is not null then 'Whole PO' else 'Not loaded' end", kind: "values" },
    },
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
    filters: {
      group: GROUP,
      grpoDate: { label: "GRPO date", expr: "r.grpo_date", kind: "range", type: "date" },
      returned: { label: "Returned", expr: "case when gl.returned_qty > 0 then 'Has a return' else 'No return' end", kind: "values" },
    },
  },
  lead_times: {
    select: `t.id, x.id as supplier_id, x.vendor_code, x.name, i.item_code, t.lead_time_days, to_char(t.valid_from, 'YYYY-MM-DD') as valid_from`,
    from: `lead_time t join supplier x on x.id = t.supplier_id join vendor_group g on g.id = x.vendor_group_id
           left join item i on i.id = t.item_id where t.deleted_at is null`,
    search: "(x.vendor_code ilike $1 or x.name ilike $1 or i.item_code ilike $1)",
    group: "g.code = $2",
    order: "x.vendor_code, i.item_code nulls first, t.valid_from desc",
    filters: {
      group: GROUP,
      covers: { label: "Covers", expr: "case when t.item_id is null then 'All items' else 'One item' end", kind: "values" },
      days: { label: "Days", expr: "t.lead_time_days", kind: "range", type: "number" },
      validFrom: { label: "Valid from", expr: "t.valid_from", kind: "range", type: "date" },
    },
  },
  holidays: {
    select: "h.id, to_char(h.day, 'YYYY-MM-DD') as day, h.name",
    from: "holiday h where h.deleted_at is null",
    search: "(h.name ilike $1 or to_char(h.day, 'YYYY-MM-DD') like $1)",
    order: "h.day desc",
    filters: { day: { label: "Date", expr: "h.day", kind: "range", type: "date" } },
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
        order by p.start_date desc, p.code desc, r.version desc`, [id],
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
  const exporting = url.searchParams.get("export") === "1";
  if (exporting && !def.exportSelect) throw new HttpError(400, "This list has no download.");
  const q = (url.searchParams.get("q") ?? "").trim();
  const group = (url.searchParams.get("group") ?? "").trim();
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const limit = Math.min(exporting ? EXPORT_LIMIT : MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
  const facet = url.searchParams.get("facet");
  const args: unknown[] = [q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null, group || null];
  const conditions = [q ? def.search : null, group && def.group ? def.group : null];
  // Column filters, except the one whose values are being counted (so its other choices stay visible).
  const filters = parseFilters(url.searchParams.get("filters"), def);
  for (const [name, f] of Object.entries(filters)) {
    if (name === facet) continue;
    conditions.push(filterSql(def.filters![name], f, args));
  }
  const where = conditions.filter(Boolean).map((w) => ` and ${w}`).join("");
  // Unused $1 / $2 still need a type, so they are named in a no-op condition.
  const typed = " and ($1::text is null or true) and ($2::text is null or true)";

  // Evaluation data (B5): lines with a data problem per supplier, and per problem, for the same filters.
  if (type === "evaluation" && url.searchParams.get("summary") === "suppliers") {
    const [bySupplier, byFlag] = await Promise.all([
      db.query(`select e.supplier_id, e.vendor_code, e.supplier_name as name, e.group_name, count(*)::int as lines,
                       count(*) filter (where cardinality(e.dq_flags) > 0)::int as with_problem
                  from ${def.from}${where}${typed} group by e.supplier_id, e.vendor_code, e.supplier_name, e.group_name
                 order by with_problem desc, lines desc limit 100`, args),
      db.query(`select f as flag, count(*)::int as n from (select unnest(e.dq_flags) as f from ${def.from}${where}${typed}) t group by f order by n desc`, args),
    ]);
    return json({ suppliers: bySupplier.rows.map(camel), flags: byFlag.rows });
  }

  if (exporting) {
    const r = await db.query(`select ${def.exportSelect} from ${def.from}${where}${typed} order by ${def.order} limit ${limit} offset ${offset}`, args);
    return json({ type, rows: r.rows, offset, limit });
  }

  if (facet !== null) {
    const f = def.filters?.[facet];
    if (!f || f.kind !== "values") throw new HttpError(400, `This list has no "${facet}" filter to list values for.`);
    if (f.array) {
      const values = await db.query(
        `select v, count(*)::int as n from (select unnest(case when cardinality(${f.expr}) = 0 then array['${EMPTY}'] else ${f.expr} end) as v
                from ${def.from}${where}${typed}) t group by v order by n desc limit 200`, args);
      return json({ type, facet, values: values.rows.map((r) => [r.v, r.n]) });
    }
    const values = await db.query(
      `select coalesce((${f.expr})::text, '${EMPTY}') as v, count(*)::int as n from ${def.from}${where}${typed} group by 1 order by 1 limit 200`, args);
    return json({ type, facet, values: values.rows.map((r) => [r.v, r.n]) });
  }

  const [rows, total] = await Promise.all([
    db.query(`select ${def.select} from ${def.from}${where}${typed} order by ${def.order} limit ${limit} offset ${offset}`, args),
    db.query(`select count(*)::int as n from ${def.from}${where}${typed}`, args),
  ]);
  return json({
    type, rows: rows.rows.map(camel), total: total.rows[0].n, offset, limit,
    filters: Object.entries(def.filters ?? {}).map(([name, f]) => ({ name, label: f.label, kind: f.kind, type: f.type ?? null })),
    canExport: !!def.exportSelect,
  });
});

type FilterValue = { in?: string[]; min?: string; max?: string };

/** Reads the filters parameter; refuses names the list does not offer and values of the wrong shape. */
function parseFilters(raw: string | null, def: ListDef): Record<string, FilterValue> {
  if (!raw) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new HttpError(400, "The filters could not be read."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpError(400, "The filters could not be read.");
  const out: Record<string, FilterValue> = {};
  for (const [name, v] of Object.entries(parsed as Record<string, unknown>)) {
    const f = def.filters?.[name];
    if (!f) throw new HttpError(400, `This list cannot be filtered by "${name}".`);
    const val = v as FilterValue;
    if (f.kind === "values") {
      if (!Array.isArray(val?.in) || val.in.some((x) => typeof x !== "string") || val.in.length > 500) throw new HttpError(400, `Pick the ${f.label} values again.`);
      if (val.in.length) out[name] = { in: val.in };
    } else {
      const ok = (x: unknown) => x === undefined || x === "" || (typeof x === "string" && (f.type === "date" ? /^\d{4}-\d{2}-\d{2}$/.test(x) : Number.isFinite(Number(x))));
      if (!ok(val?.min) || !ok(val?.max)) throw new HttpError(400, `Enter the ${f.label} range again (${f.type === "date" ? "dates as YYYY-MM-DD" : "numbers"}).`);
      if (val.min || val.max) out[name] = { min: val.min || undefined, max: val.max || undefined };
    }
  }
  return out;
}

/** One filter as SQL; its values go into args as parameters, never into the text. */
function filterSql(f: FilterDef, v: FilterValue, args: unknown[]): string {
  if (f.kind === "values" && f.array) {
    const picked = v.in ?? [];
    args.push(picked.filter((x) => x !== EMPTY));
    const parts = [`(${f.expr}) && $${args.length}::text[]`];
    if (picked.includes(EMPTY)) parts.push(`cardinality(${f.expr}) = 0`);
    return `(${parts.join(" or ")})`;
  }
  if (f.kind === "values") {
    const picked = v.in ?? [];
    const real = picked.filter((x) => x !== EMPTY);
    args.push(real);
    const parts = [`(${f.expr})::text = any($${args.length}::text[])`];
    if (picked.includes(EMPTY)) parts.push(`(${f.expr}) is null`);
    return `(${parts.join(" or ")})`;
  }
  const cast = f.type === "date" ? "date" : "numeric";
  const parts: string[] = [];
  if (v.min) { args.push(v.min); parts.push(`(${f.expr}) >= $${args.length}::${cast}`); }
  if (v.max) { args.push(v.max); parts.push(`(${f.expr}) <= $${args.length}::${cast}`); }
  return `(${parts.join(" and ")})`;
}

/** snake_case column names to camelCase keys; ids as numbers. */
function camel(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => {
    const key = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    return [key, (k === "id" || k.endsWith("_id")) && v !== null ? Number(v) : v];
  }));
}
