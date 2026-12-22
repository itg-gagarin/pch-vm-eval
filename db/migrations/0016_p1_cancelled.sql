-- Release 1.1, slices 14 and 15 (docs/PLAN.md; improvement list A4; user's Delivery rule of 22 Dec 2026).
--   1. is_cancelled(status): one place that says which SAP status means "cancelled". Cancelled GRPOs
--      leave the scoring (receipts, scope, Quality, flags); cancelled MRRegs leave the Delivery
--      arrivals of slice 17. SAP B1 marks a cancelled document apart from Open / Closed, so any
--      spelling of cancel / void counts (interim, DECISIONS 22 Dec 2026).
--   2. p1_line: Spreadsheet P1, the actual time of departure (ATD) of Import shipments, which is not
--      in SAP. Columns are interim until the owner sends the real sheet (SPEC Q-48): PO number,
--      PO line (empty = the whole PO), ATD, quantity and a reference (B/L or shipment number).
--      One row per PO line and reference; a corrected ATD keeps the first one (atd_first).

create function is_cancelled(status text) returns boolean
  language sql immutable parallel safe
  as $$ select coalesce(upper(trim(status)) in ('CANCELLED', 'CANCELED', 'CANCEL', 'VOID', 'VOIDED'), false) $$;

alter table import_batch drop constraint import_batch_data_type_check;
alter table import_batch add constraint import_batch_data_type_check
  check (data_type in ('supplier', 'item', 'po', 'grpo', 'lead_time', 'holiday', 'ncf', 'mrreg', 'p1'));

create table p1_line (
  id                 bigint generated always as identity primary key,
  po_no              text not null,               -- as written in the sheet; the PO need not be loaded
  po_line_no         integer check (po_line_no >= 0),  -- empty: the ATD is for every line of the PO
  reference          text not null default '',    -- B/L or shipment number; '' when the sheet has none
  atd                date not null,               -- latest ATD
  atd_first          date not null,               -- first ATD ever loaded for this row
  qty                numeric(18,4) check (qty >= 0),
  vendor_code        text,
  purchase_order_id  bigint references purchase_order (id),  -- set when the PO is loaded
  po_line_id         bigint references po_line (id),         -- set when the PO line is loaded
  import_batch_id    bigint references import_batch (id)
);
select add_standard_columns('p1_line');
create unique index p1_line_uk on p1_line (po_no, coalesce(po_line_no, -1), reference) where deleted_at is null;
create index p1_line_po_line_id_idx on p1_line (po_line_id) where po_line_id is not null;
create index p1_line_purchase_order_id_idx on p1_line (purchase_order_id) where purchase_order_id is not null;
create index p1_line_import_batch_id_idx on p1_line (import_batch_id);
