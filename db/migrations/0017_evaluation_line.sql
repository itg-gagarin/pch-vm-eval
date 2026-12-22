-- Release 1.1, slice 16 (docs/PLAN.md; improvement list B1, B2, B3, B5): the evaluation line.
-- One row per PO line with every date the scores need, first and latest (PR, required, ETD, ETA,
-- arrival = MRReg, departure = Spreadsheet P1, receipt = GRPO), the totals ordered / registered /
-- received, the list of deliveries inside the line (JSONB), and data-quality flags.
-- Built from the list's tested query (38,298 rows on the SAP export of 22 Dec 2026), extended with
-- the dates of migration 0015 and P1 of migration 0016. A plain view: always current, no storage.
-- Cancelled MRRegs and GRPOs are left out (is_cancelled, migration 0016).
-- Arrivals and departures are matched by PO number and line too, so an MRReg or P1 row loaded
-- before its PO still counts once the PO is loaded.

create view evaluation_line as
with line as (
  select pl.id, pl.line_no, pl.qty, o.id as po_id, o.po_no
    from po_line pl join purchase_order o on o.id = pl.purchase_order_id and o.deleted_at is null
   where pl.deleted_at is null
), arrival_rows as (
  select coalesce(m.po_line_id, l.id) as po_line_id, m.mrreg_no, m.line_no, m.mrreg_date, m.qty_reg, m.status
    from mrreg_line m
    left join line l on m.po_line_id is null and l.po_no = m.po_no and l.line_no = m.po_line_no
   where m.deleted_at is null and not is_cancelled(m.status)
), arrivals as (
  select po_line_id, count(*)::int as n, sum(qty_reg) as qty, min(mrreg_date) as first_date, max(mrreg_date) as last_date,
         jsonb_agg(jsonb_build_object('mrreg', mrreg_no || '/' || line_no, 'date', mrreg_date, 'qty', qty_reg, 'status', status)
                   order by mrreg_date nulls last, mrreg_no, line_no) as detail
    from arrival_rows where po_line_id is not null group by po_line_id
), receipts as (
  select gl.po_line_id, count(*)::int as n, sum(gl.qty) as qty, sum(gl.returned_qty) as returned,
         min(g.grpo_date) as first_date, max(g.grpo_date) as last_date,
         jsonb_agg(jsonb_build_object('grpo', g.grpo_no || '/' || gl.line_no, 'date', g.grpo_date, 'qty', gl.qty, 'returned', gl.returned_qty, 'mrreg', gl.mrreg_no)
                   order by g.grpo_date, g.grpo_no, gl.line_no) as detail
    from grpo_line gl join grpo g on g.id = gl.grpo_id and g.deleted_at is null and not is_cancelled(g.status)
   where gl.deleted_at is null group by gl.po_line_id
), departures as (
  -- P1 rows for the line, or for the whole PO (no line given).
  select l.id as po_line_id, count(*)::int as n, min(p.atd) as first_date, max(p.atd) as last_date,
         jsonb_agg(jsonb_build_object('reference', nullif(p.reference, ''), 'atd', p.atd, 'atdFirst', p.atd_first, 'qty', p.qty, 'wholePo', p.po_line_no is null)
                   order by p.atd) as detail
    from line l join p1_line p on p.po_no = l.po_no and (p.po_line_no = l.line_no or p.po_line_no is null) and p.deleted_at is null
   group by l.id
)
select pl.id as po_line_id, o.po_no, pl.line_no, o.po_date, o.doc_status, pl.line_status,
       s.id as supplier_id, s.vendor_code, s.name as supplier_name, g.code as group_code, g.name as group_name, g.country_type as local_import,
       i.item_code, i.description as item_name, pl.qty as ordered_qty, pl.uom, pl.line_total, o.currency, pl.line_total_idr,
       pl.pr_no, pl.pr_date, pl.pr_required_date,
       pl.required_date_first, pl.required_date,
       coalesce(pl.etd_first, o.etd_header_first) as etd_first, coalesce(pl.etd, o.etd_header) as etd,
       (pl.etd is null and o.etd_header is not null) as etd_from_header,
       pl.eta_first, pl.eta,
       a.first_date as arrival_first, a.last_date as arrival_last, coalesce(a.qty, 0) as arrived_qty, coalesce(a.n, 0) as arrivals,
       d.first_date as atd_first, d.last_date as atd_last, coalesce(d.n, 0) as departures,
       r.first_date as receipt_first, r.last_date as receipt_last, coalesce(r.qty, 0) as received_qty, coalesce(r.returned, 0) as returned_qty,
       coalesce(r.n, 0) as receipts,
       coalesce(a.detail, '[]'::jsonb) as arrival_detail, coalesce(r.detail, '[]'::jsonb) as receipt_detail, coalesce(d.detail, '[]'::jsonb) as departure_detail,
       array_remove(array[
         case when g.country_type = 'Local' and pl.eta is null then 'No ETA (Local)' end,
         case when g.country_type = 'Import' and coalesce(pl.etd, o.etd_header) is null then 'No ETD (Import)' end,
         case when g.country_type = 'Import' and r.n is not null and d.n is null then 'Received, no ATD (Import)' end,
         case when r.n is not null and a.n is null then 'Received without MRReg' end,
         case when a.first_date < o.po_date or r.first_date < o.po_date then 'Arrival before PO date' end,
         case when pl.eta < o.po_date or coalesce(pl.etd, o.etd_header) < o.po_date then 'ETA / ETD before PO date' end,
         case when coalesce(a.qty, 0) > pl.qty then 'Registered more than ordered' end,
         case when coalesce(r.qty, 0) > pl.qty then 'Received more than ordered' end
       ], null) as dq_flags
  from po_line pl
  join purchase_order o on o.id = pl.purchase_order_id and o.deleted_at is null
  join supplier s on s.id = o.supplier_id
  join vendor_group g on g.id = s.vendor_group_id
  join item i on i.id = pl.item_id
  left join arrivals a on a.po_line_id = pl.id
  left join receipts r on r.po_line_id = pl.id
  left join departures d on d.po_line_id = pl.id
 where pl.deleted_at is null;

comment on view evaluation_line is 'One row per PO line with all its dates (first and latest), totals, deliveries and data-quality flags (Release 1.1 slice 16).';
