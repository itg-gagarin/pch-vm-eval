-- Release 1.1, slice 12 (docs/PLAN.md; improvement list A1, A2, A3, D1; owner approved 22 Dec 2026):
-- stop losing data.
--   1. source_record: the original record of every row that is loaded, with all its fields (also those
--      no template column uses), one version per change. Personal-data fields (contact person, phone,
--      email, address, tax ID) are dropped before the record is kept (SPEC Q-49, CLAUDE.md section 5).
--   2. The dates the new Delivery rule needs, kept on the PO line with their first value: ETD and ETA
--      (SAP), PR number and dates, and the first required date. "first" never changes once set;
--      the plain column holds the latest value.
--   3. A value an optional column cannot read no longer rejects the row: the row is saved with that
--      value empty and a warning in the upload log (import_row_error.severity).
--   4. Status of MRReg and GRPO documents (cancelled ones leave scoring, slice 14), the MRReg number
--      a GRPO line names, and SAP's own IDR amount of a PO line (A6).

create table source_record (
  id               bigint generated always as identity primary key,
  data_type        text not null check (data_type in ('supplier', 'item', 'po', 'grpo', 'lead_time', 'holiday', 'mrreg', 'p1')),
  record_key       text not null check (length(record_key) between 1 and 300),  -- the template key, e.g. "4500012345|0"
  version          integer not null check (version >= 1),
  record           jsonb not null check (jsonb_typeof(record) = 'object'),
  record_hash      text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  import_batch_id  bigint not null references import_batch (id),
  data_source_id   bigint references data_source (id)
);
select add_standard_columns('source_record');
create unique index source_record_uk on source_record (data_type, record_key, version) where deleted_at is null;
create index source_record_import_batch_id_idx on source_record (import_batch_id);
create index source_record_data_source_id_idx on source_record (data_source_id) where data_source_id is not null;
-- A kept record never changes: a change is a new version.
create trigger source_record_insert_only before update or delete on source_record
  for each row execute function reject_change();

alter table import_row_error add column severity text not null default 'error' check (severity in ('error', 'warning'));

alter table purchase_order
  add column etd_header        date,     -- ETD on the PO header (latest)
  add column etd_header_first  date;

alter table po_line
  add column pr_no               text,
  add column pr_date             date,
  add column pr_required_date    date,
  add column required_date_first date,
  add column etd                 date,  -- ETD on the PO line (latest)
  add column etd_first           date,
  add column eta                 date,  -- ETA on the PO line (latest)
  add column eta_first           date,
  add column line_total_idr      numeric(20,4);  -- SAP's amount in IDR ("PO Line Total (LC)")
update po_line set required_date_first = required_date, updated_by = 'migration 0015'
 where required_date is not null and deleted_at is null;

alter table mrreg_line add column status text;
alter table grpo add column status text;
alter table grpo_line add column mrreg_no text;  -- "MRReg No. on GRPO": the arrival this receipt line books
