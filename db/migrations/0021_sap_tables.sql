-- SAP tables filled by n8n (user decision 24 Dec 2026, DECISIONS "n8n writes SAP data into the app
-- database"). n8n runs the [VMS-EVAL] SAP Service Layer queries and writes each answer into one table
-- here with "Insert or update" (match on the key columns below). The column names are the query's
-- aliases, so n8n can map them automatically. SAP stays read-only: nothing here goes back to SAP.
--
-- The app does not score from these tables directly: a data source with the address "sap:<table>"
-- reads the feed_* view of each table and loads it into the app's own tables (supplier, item,
-- purchase_order, po_line, mrreg_line, grpo, grpo_line) through the same checks as a file upload,
-- every night and with "Load all". NCF data keeps coming from the NCF platform's API.
--
-- No foreign keys between these tables: n8n fills them in any order, and a GRPO may arrive before
-- its PO. They join on the SAP keys, and every join column has an index.
create schema if not exists sap;
comment on schema sap is 'SAP B1 data written by n8n ([VMS-EVAL] SAP Service Layer queries). Read by the app; never written back to SAP.';

-- Columns every SAP table has besides the query's: n8n's batch stamp and row count, and when the
-- row was last written here.
-- vms_suppliers: OCRD/OCRG/OCTG, suppliers with a PO since 1 Jan 2026.
create table sap.vms_suppliers (
  vendor_code        text primary key,
  name               text,
  vendor_group_code  text,
  vendor_group_name  text,
  country            text,
  payment_terms      text,
  sap_active         text,
  sap_updated        timestamp,
  batch              text,
  batch_rows         integer,
  loaded_at          timestamptz not null default now()
);
create index vms_suppliers_group_idx on sap.vms_suppliers (vendor_group_code);

-- vms_items: OITM/OITB, items on a PO line since 1 Jan 2026.
create table sap.vms_items (
  item_code           text primary key,
  description         text,
  inventory_uom       text,
  item_group          text,
  item_group_code     text,
  sap_lead_time_days  numeric,
  sap_active          text,
  sap_updated         timestamp,
  batch               text,
  batch_rows          integer,
  loaded_at           timestamptz not null default now()
);

-- vms_po_lines_v2: OPOR/POR1 (+ PR links), POs dated from 1 Jul 2025. Key: PO DocEntry + LineNum.
create table sap.vms_po_lines (
  po_doc_entry                    integer not null,
  line_no                         integer not null,
  po_no                           text,
  po_date                         date,
  po_header_delivery_date         date,
  vendor_code                     text,
  currency                        text,
  po_cancelled                    text,
  po_status                       text,
  sap_updated                     timestamp,
  item_code                       text,
  qty                             numeric,
  open_qty                        numeric,
  uom                             text,
  unit_price                      numeric,
  line_total_idr                  numeric,   -- POR1.LineTotal: the line in IDR, as SAP converts it
  line_total_foreign              numeric,   -- POR1.TotalFrgn: the line in the PO currency (0 for IDR POs)
  line_status                     text,
  required_date                   date,      -- POR1.ShipDate
  warehouse                       text,
  etd                             date,      -- U_ST_ETD
  eta                             date,      -- U_ST_ETA, the first ETA
  eta_rev1                        date,
  eta_rev2                        date,
  source_doc_type                 text,
  buyer                           text,
  payment_terms                   text,
  quotation_source_doc_type       text,
  direct_pr_required_date         date,
  direct_pr_no                    text,
  direct_pr_date                  date,
  via_quotation_pr_required_date  date,
  via_quotation_pr_no             text,
  via_quotation_pr_date           date,
  batch                           text,
  batch_rows                      integer,
  loaded_at                       timestamptz not null default now(),
  primary key (po_doc_entry, line_no)
);
create index vms_po_lines_po_no_idx on sap.vms_po_lines (po_no, line_no);
create index vms_po_lines_vendor_idx on sap.vms_po_lines (vendor_code);
create index vms_po_lines_item_idx on sap.vms_po_lines (item_code);
create index vms_po_lines_po_date_idx on sap.vms_po_lines (po_date);

-- vms_mrreg_lines: "@ST_MRREG"/"@ST_MRREGD" with their PO, POs dated from 1 Jul 2025, not cancelled.
create table sap.vms_mrreg_lines (
  sap_doc_entry              integer not null,
  line_no                    integer not null,
  mrreg_no                   text,
  vendor_code                text,
  item_code                  text,
  po_no                      text,
  po_line_no                 integer,
  uom                        text,
  qty_reg                    numeric,
  open_qty_reg               numeric,
  mrreg_date                 date,
  mrreg_status               text,
  confirm_date               date,
  close_date                 date,
  vendor_delivery_note       text,
  vendor_delivery_note_date  date,
  return_1_qty               numeric,
  return_1_reason            text,
  return_2_qty               numeric,
  return_2_reason            text,
  return_3_qty               numeric,
  return_3_reason            text,
  warehouse                  text,
  po_date                    date,
  po_status                  text,
  po_updated                 timestamp,
  batch                      text,
  batch_rows                 integer,
  loaded_at                  timestamptz not null default now(),
  primary key (sap_doc_entry, line_no)
);
create index vms_mrreg_lines_mrreg_no_idx on sap.vms_mrreg_lines (mrreg_no, line_no);
create index vms_mrreg_lines_po_idx on sap.vms_mrreg_lines (po_no, po_line_no);
create index vms_mrreg_lines_vendor_idx on sap.vms_mrreg_lines (vendor_code);
create index vms_mrreg_lines_item_idx on sap.vms_mrreg_lines (item_code);

-- vms_grpo_lines: OPDN/PDN1 copied from a PO (BaseType 22), not cancelled, POs dated from 1 Jul 2025.
create table sap.vms_grpo_lines (
  sap_doc_entry    integer not null,
  line_no          integer not null,
  grpo_no          text,
  grpo_date        date,
  vendor_code      text,
  qty              numeric,
  grpo_status      text,
  uom              text,
  line_total_idr   numeric,
  warehouse        text,
  vendor_ref       text,
  sap_updated      timestamp,
  po_no            text,
  po_line_no       integer,   -- PDN1.BaseLine
  po_doc_entry     integer,   -- PDN1.BaseEntry
  po_date          date,
  po_status        text,
  po_updated       timestamp,
  mrreg_no         text,
  mrreg_doc_entry  integer,
  batch            text,
  batch_rows       integer,
  loaded_at        timestamptz not null default now(),
  primary key (sap_doc_entry, line_no)
);
create index vms_grpo_lines_grpo_no_idx on sap.vms_grpo_lines (grpo_no, line_no);
create index vms_grpo_lines_po_entry_idx on sap.vms_grpo_lines (po_doc_entry, po_line_no);
create index vms_grpo_lines_po_no_idx on sap.vms_grpo_lines (po_no, po_line_no);
create index vms_grpo_lines_vendor_idx on sap.vms_grpo_lines (vendor_code);
create index vms_grpo_lines_mrreg_idx on sap.vms_grpo_lines (mrreg_no);
create index vms_grpo_lines_date_idx on sap.vms_grpo_lines (grpo_date);

-- vms_grpo_returns: ORPD/RPD1 copied from a GRPO (BaseType 20), not cancelled.
create table sap.vms_grpo_returns (
  return_doc_entry  integer not null,
  return_line_no    integer not null,
  return_date       date,
  grpo_doc_entry    integer,
  grpo_line_no      integer,
  return_qty        numeric,
  batch             text,
  batch_rows        integer,
  loaded_at         timestamptz not null default now(),
  primary key (return_doc_entry, return_line_no)
);
create index vms_grpo_returns_grpo_idx on sap.vms_grpo_returns (grpo_doc_entry, grpo_line_no);

-- loaded_at follows every update by n8n, so "when did this row last arrive" is always true.
create function sap.touch_loaded_at() returns trigger language plpgsql as $$
begin
  new.loaded_at := now();
  return new;
end;
$$;
create trigger vms_suppliers_touch before update on sap.vms_suppliers for each row execute function sap.touch_loaded_at();
create trigger vms_items_touch before update on sap.vms_items for each row execute function sap.touch_loaded_at();
create trigger vms_po_lines_touch before update on sap.vms_po_lines for each row execute function sap.touch_loaded_at();
create trigger vms_mrreg_lines_touch before update on sap.vms_mrreg_lines for each row execute function sap.touch_loaded_at();
create trigger vms_grpo_lines_touch before update on sap.vms_grpo_lines for each row execute function sap.touch_loaded_at();
create trigger vms_grpo_returns_touch before update on sap.vms_grpo_returns for each row execute function sap.touch_loaded_at();

-- ---------- The feeds: each SAP table in the shape of the app's upload template ----------
-- Dates as yyyy-mm-dd, numbers with a dot. Ordered by the key, so the same data always gives the same
-- feed (the preview and the save compare a fingerprint).

create view sap.feed_suppliers as
  select vendor_code, name, vendor_group_code, vendor_group_name
    from sap.vms_suppliers order by vendor_code;

create view sap.feed_items as
  select item_code, description, inventory_uom, item_group
    from sap.vms_items order by item_code;

-- PO lines. line_total is in the PO currency (TotalFrgn; LineTotal for an IDR PO); line_total_idr
-- is SAP's IDR amount, which the scope test and Price use (Q-05, decision 24 Dec 2026).
-- ETA: the latest revision is the ETA, the first ETA (U_ST_ETA) is kept as the original.
create view sap.feed_po as
  select po_no, line_no, to_char(po_date, 'YYYY-MM-DD') as po_date, vendor_code, item_code, qty, uom,
         case when upper(coalesce(currency, 'IDR')) = 'IDR' then line_total_idr
              else coalesce(nullif(line_total_foreign, 0), line_total_idr) end as line_total,
         coalesce(nullif(upper(currency), ''), 'IDR') as currency,
         case when upper(coalesce(po_cancelled, '')) in ('Y', 'YES', 'TRUE', 'CANCELLED', 'CANCELED') then 'Cancelled'
              when upper(coalesce(po_status, '')) in ('C', 'CLOSED') then 'Closed' else 'Open' end as doc_status,
         case upper(coalesce(line_status, '')) when 'C' then 'Closed' when 'CLOSED' then 'Closed' when 'O' then 'Open' when 'OPEN' then 'Open' end as line_status,
         to_char(required_date, 'YYYY-MM-DD') as required_date,
         po_doc_entry as sap_doc_entry,
         to_char(coalesce(eta_rev2, eta_rev1, eta), 'YYYY-MM-DD') as eta,
         to_char(eta, 'YYYY-MM-DD') as eta_original,
         to_char(etd, 'YYYY-MM-DD') as etd,
         coalesce(direct_pr_no, via_quotation_pr_no) as pr_no,
         to_char(coalesce(direct_pr_date, via_quotation_pr_date), 'YYYY-MM-DD') as pr_date,
         to_char(coalesce(direct_pr_required_date, via_quotation_pr_required_date), 'YYYY-MM-DD') as pr_required_date,
         line_total_idr
    from sap.vms_po_lines
   where po_no is not null
   order by po_no, line_no;

create view sap.feed_mrreg as
  select mrreg_no, line_no, vendor_code, item_code, qty_reg, open_qty_reg, to_char(mrreg_date, 'YYYY-MM-DD') as mrreg_date,
         po_no, po_line_no, uom, sap_doc_entry, mrreg_status as status
    from sap.vms_mrreg_lines
   where mrreg_no is not null
   order by mrreg_no, line_no;

-- GRPO lines with their returns (goods returns copied from the GRPO line), summed per line.
create view sap.feed_grpo as
  select g.grpo_no, g.line_no, to_char(g.grpo_date, 'YYYY-MM-DD') as grpo_date, g.vendor_code, g.po_no, g.po_line_no, g.qty,
         coalesce(r.returned, 0) as returned_qty, g.sap_doc_entry, g.grpo_status as status, g.mrreg_no
    from sap.vms_grpo_lines g
    left join (select grpo_doc_entry, grpo_line_no, sum(return_qty) as returned
                 from sap.vms_grpo_returns group by grpo_doc_entry, grpo_line_no) r
      on r.grpo_doc_entry = g.sap_doc_entry and r.grpo_line_no = g.line_no
   where g.grpo_no is not null
   order by g.grpo_no, g.line_no;

-- One data source per SAP table, ready to use: the mapping is one to one (the feed's columns are the
-- template's). The nightly load stays off until the Admin switches it on (it acts in their name).
-- Written short as {"column": "field"}; stored as the app's mapping, {"column": {"field": "field"}}.
insert into data_source (name, url, number_format, mapping, created_by, updated_by)
select v.name, v.url, 'en',
       (select jsonb_object_agg(k.key, (select jsonb_object_agg(c.key, jsonb_build_object('field', c.value)) from jsonb_each_text(k.value) c))
          from jsonb_each(v.mapping::jsonb) k),
       'migration 0021', 'migration 0021'
  from (values
    ('SAP table: suppliers', 'sap:vms_suppliers',
     '{"supplier": {"vendor_code": "vendor_code", "name": "name", "vendor_group_code": "vendor_group_code", "vendor_group_name": "vendor_group_name"}}'),
    ('SAP table: items', 'sap:vms_items',
     '{"item": {"item_code": "item_code", "description": "description", "inventory_uom": "inventory_uom", "item_group": "item_group"}}'),
    ('SAP table: PO lines', 'sap:vms_po_lines',
     '{"po": {"po_no": "po_no", "line_no": "line_no", "po_date": "po_date", "vendor_code": "vendor_code", "item_code": "item_code", "qty": "qty", "uom": "uom", "line_total": "line_total", "currency": "currency", "doc_status": "doc_status", "line_status": "line_status", "required_date": "required_date", "sap_doc_entry": "sap_doc_entry", "eta": "eta", "eta_original": "eta_original", "etd": "etd", "pr_no": "pr_no", "pr_date": "pr_date", "pr_required_date": "pr_required_date", "line_total_idr": "line_total_idr"}}'),
    ('SAP table: MRReg lines', 'sap:vms_mrreg_lines',
     '{"mrreg": {"mrreg_no": "mrreg_no", "line_no": "line_no", "vendor_code": "vendor_code", "item_code": "item_code", "qty_reg": "qty_reg", "open_qty_reg": "open_qty_reg", "mrreg_date": "mrreg_date", "po_no": "po_no", "po_line_no": "po_line_no", "uom": "uom", "sap_doc_entry": "sap_doc_entry", "status": "status"}}'),
    ('SAP table: GRPO lines', 'sap:vms_grpo_lines',
     '{"grpo": {"grpo_no": "grpo_no", "line_no": "line_no", "grpo_date": "grpo_date", "vendor_code": "vendor_code", "po_no": "po_no", "po_line_no": "po_line_no", "qty": "qty", "returned_qty": "returned_qty", "sap_doc_entry": "sap_doc_entry", "status": "status", "mrreg_no": "mrreg_no"}}')
  ) as v(name, url, mapping)
 where not exists (select 1 from data_source d where lower(d.name) = lower(v.name) and d.deleted_at is null);
