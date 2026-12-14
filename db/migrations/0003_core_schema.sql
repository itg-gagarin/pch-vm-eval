-- Core schema from docs/ERD.md (draft v1, 14 Dec 2026): master data, purchasing data,
-- NCF, imports, settings and scoring. Access tables (app_user, audit_log) came in 0002.
-- The ERD is still a draft; later changes come as new numbered files, never by hand.
--
-- Conventions (CLAUDE.md section 6, ERD "On every table"):
--   * add_standard_columns() below adds created_at, updated_at, created_by, updated_by,
--     deleted_at and the updated_at trigger to each table.
--   * created_by / updated_by are text (the user's email, or "system:<job>" for feeds),
--     not a link to app_user: feeds (NCF API, n8n) save data with no user behind them.
--   * Unique keys are partial (where deleted_at is null), so a soft-deleted row never
--     blocks a new one, and imports can upsert on them (SPEC 3.1).
--   * Every foreign key gets an index (block at the end; a test keeps this true).

-- ---------- helpers ----------

create function add_standard_columns(t regclass) returns void
language plpgsql as $$
begin
  execute format('alter table %s
      add column created_at timestamptz not null default now(),
      add column updated_at timestamptz not null default now(),
      add column created_by text not null,
      add column updated_by text not null,
      add column deleted_at timestamptz', t);
  execute format('create trigger set_updated_at before update on %s
      for each row execute function set_updated_at()', t);
end;
$$;

-- For insert-only tables (ERD rule 7).
create function reject_change() returns trigger
language plpgsql as $$
begin
  raise exception '% is insert-only: rows cannot be changed or deleted', tg_table_name;
end;
$$;

-- ---------- imports (first, because data tables point at their batch) ----------

create table import_batch (
  id           bigint generated always as identity primary key,
  channel      text not null check (channel in ('upload', 'ncf_api', 'google_sheet', 'n8n_sap')),
  data_type    text not null check (data_type in ('supplier', 'item', 'po', 'grpo', 'lead_time', 'holiday', 'ncf')),
  file_name    text,
  status       text not null default 'preview' check (status in ('preview', 'saved', 'discarded', 'failed')),
  rows_total   integer not null default 0 check (rows_total >= 0),
  rows_ok      integer not null default 0 check (rows_ok >= 0),
  rows_error   integer not null default 0 check (rows_error >= 0),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
select add_standard_columns('import_batch');

create table import_row_error (
  id               bigint generated always as identity primary key,
  import_batch_id  bigint not null references import_batch (id),
  row_no           integer not null check (row_no >= 1),
  column_name      text,
  message          text not null
);
select add_standard_columns('import_row_error');
create trigger import_row_error_insert_only before update or delete on import_row_error
  for each row execute function reject_change();

-- ---------- master data (SAP codes only; never local codes, CLAUDE.md section 6) ----------

create table vendor_group (
  id            bigint generated always as identity primary key,
  code          text not null,
  name          text not null,
  -- SPEC 3.11: Import when the group name contains "Import", otherwise Local.
  country_type  text generated always as (case when name like '%Import%' then 'Import' else 'Local' end) stored
);
select add_standard_columns('vendor_group');
create unique index vendor_group_code_uk on vendor_group (code) where deleted_at is null;

create table supplier (
  id               bigint generated always as identity primary key,
  vendor_code      text not null,             -- SAP CardCode
  name             text not null,
  vendor_group_id  bigint not null references vendor_group (id),
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('supplier');
create unique index supplier_vendor_code_uk on supplier (vendor_code) where deleted_at is null;

create table item (
  id               bigint generated always as identity primary key,
  item_code        text not null,             -- SAP ItemCode
  description      text not null,
  inventory_uom    text,
  item_group       text,
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('item');
create unique index item_item_code_uk on item (item_code) where deleted_at is null;

-- ---------- purchasing data ----------
-- Amounts and quantities are a read-only copy for scoring, always with the SAP key
-- (pending decision: CLAUDE.md section 7, see docs/DECISIONS.md).

create table purchase_order (
  id               bigint generated always as identity primary key,
  po_no            text not null,             -- SAP DocNum
  sap_doc_entry    integer,                   -- SAP DocEntry, when a feed provides it
  po_date          date not null,
  supplier_id      bigint not null references supplier (id),
  currency         text not null,             -- Q-05: conversion rule not agreed
  doc_status       text not null check (doc_status in ('Open', 'Closed', 'Cancelled')),
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('purchase_order');
create unique index purchase_order_po_no_uk on purchase_order (po_no) where deleted_at is null;
create unique index purchase_order_sap_doc_entry_uk on purchase_order (sap_doc_entry) where deleted_at is null and sap_doc_entry is not null;

create table po_line (
  id                 bigint generated always as identity primary key,
  purchase_order_id  bigint not null references purchase_order (id),
  line_no            integer not null check (line_no >= 0),   -- SAP LineNum
  item_id            bigint not null references item (id),
  qty                numeric(18,4) not null check (qty >= 0),
  uom                text not null,                           -- price key = item + uom
  line_total         numeric(20,4) not null,                  -- document currency
  required_date      date,                                    -- PO line delivery / PR required date
  line_status        text check (line_status in ('Open', 'Closed')),  -- OPEN-4
  import_batch_id    bigint references import_batch (id)
);
select add_standard_columns('po_line');
create unique index po_line_uk on po_line (purchase_order_id, line_no) where deleted_at is null;

create table grpo (
  id               bigint generated always as identity primary key,
  grpo_no          text not null,
  sap_doc_entry    integer,
  grpo_date        date not null,
  supplier_id      bigint not null references supplier (id),
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('grpo');
create unique index grpo_grpo_no_uk on grpo (grpo_no) where deleted_at is null;
create unique index grpo_sap_doc_entry_uk on grpo (sap_doc_entry) where deleted_at is null and sap_doc_entry is not null;

create table grpo_line (
  id               bigint generated always as identity primary key,
  grpo_id          bigint not null references grpo (id),
  line_no          integer not null check (line_no >= 0),
  po_line_id       bigint not null references po_line (id),
  qty              numeric(18,4) not null check (qty >= 0),
  returned_qty     numeric(18,4) not null default 0 check (returned_qty >= 0),
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('grpo_line');
create unique index grpo_line_uk on grpo_line (grpo_id, line_no) where deleted_at is null;

-- ---------- lead times and calendar ----------

create table lead_time (
  id               bigint generated always as identity primary key,
  supplier_id      bigint not null references supplier (id),
  item_id          bigint references item (id),     -- null = all items of the supplier
  lead_time_days   integer not null check (lead_time_days > 0),
  valid_from       date not null,
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('lead_time');
-- Not in the ERD's key list: added so the Google Sheet sync can upsert (SPEC 3.1, slice 10).
create unique index lead_time_uk on lead_time (supplier_id, coalesce(item_id, 0), valid_from) where deleted_at is null;

create table holiday (
  id    bigint generated always as identity primary key,
  day   date not null,
  name  text not null
);
select add_standard_columns('holiday');
create unique index holiday_day_uk on holiday (day) where deleted_at is null;

-- ---------- NCF (read from the NCF platform API) ----------

create table ncf (
  id               bigint generated always as identity primary key,
  ncf_no           text not null,
  source_id        text,                            -- id in the NCF platform; null for export uploads
  status           text not null,                   -- VOID is ignored; full list of values not known yet
  supplier_id      bigint not null references supplier (id),
  po_no            text,                            -- as written on the NCF
  sent_at          timestamptz not null,
  responded_at     timestamptz,
  reply_complete   boolean,                         -- Q-10: may not be recorded by the platform
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('ncf');
create unique index ncf_ncf_no_uk on ncf (ncf_no) where deleted_at is null;
create unique index ncf_source_id_uk on ncf (source_id) where deleted_at is null and source_id is not null;

create table ncf_item (
  id            bigint generated always as identity primary key,
  ncf_id        bigint not null references ncf (id),
  item_id       bigint not null references item (id),
  po_line_id    bigint references po_line (id),    -- null when it cannot be matched
  qty_received  numeric(18,4) not null default 0 check (qty_received >= 0),
  qty_defect    numeric(18,4) not null default 0 check (qty_defect >= 0),
  qty_return    numeric(18,4) not null default 0 check (qty_return >= 0)
);
select add_standard_columns('ncf_item');

-- ---------- settings (F-02, F-03, F-11) ----------

create table period (
  id           bigint generated always as identity primary key,
  code         text not null check (code ~ '^[0-9]{4}-H[12]$'),   -- 2027-H1 = Jan-Jun, H2 = Jul-Dec
  start_date   date not null,
  end_date     date not null,
  trial_round  boolean not null default false,                   -- grade E gets an improvement letter only
  check (end_date > start_date)
);
select add_standard_columns('period');
create unique index period_code_uk on period (code) where deleted_at is null;

create table setting_set (
  id          bigint generated always as identity primary key,
  period_id   bigint not null references period (id),
  status      text not null default 'draft' check (status in ('draft', 'approved')),
  parameters  jsonb not null default '{}'   -- weights, grade bands, points, thresholds, tolerance, price, calendar
);
select add_standard_columns('setting_set');

create table formula_variant (
  id           bigint generated always as identity primary key,
  code         text not null,                 -- e.g. PRICE_POINTS_DIV_2
  metric       text not null check (metric in ('delivery', 'quality', 'price', 'responsiveness', 'total')),
  name         text not null,
  description  text,
  active       boolean not null default true,
  unique (id, metric)                         -- lets setting_variant check the metric matches
);
select add_standard_columns('formula_variant');
create unique index formula_variant_code_uk on formula_variant (code) where deleted_at is null;

create table setting_variant (
  id                  bigint generated always as identity primary key,
  setting_set_id      bigint not null references setting_set (id),
  metric              text not null check (metric in ('delivery', 'quality', 'price', 'responsiveness', 'total')),
  formula_variant_id  bigint not null,
  -- The chosen variant must be one for the same metric.
  foreign key (formula_variant_id, metric) references formula_variant (id, metric)
);
select add_standard_columns('setting_variant');
create unique index setting_variant_uk on setting_variant (setting_set_id, metric) where deleted_at is null;

create table vendor_group_setting (
  id               bigint generated always as identity primary key,
  setting_set_id   bigint not null references setting_set (id),
  vendor_group_id  bigint not null references vendor_group (id),
  show             boolean not null default true,   -- appears in lists and reports
  score            boolean not null default true    -- gets a score
);
select add_standard_columns('vendor_group_setting');
create unique index vendor_group_setting_uk on vendor_group_setting (setting_set_id, vendor_group_id) where deleted_at is null;

create table flag_rule (
  id              bigint generated always as identity primary key,
  setting_set_id  bigint not null references setting_set (id),
  name            text not null,
  target          text not null check (target in ('supplier', 'item', 'vendor_group', 'po_line')),
  condition       jsonb not null,                   -- type + values
  action          text not null check (action in ('mark', 'hold_from_scoring')),
  active          boolean not null default true
);
select add_standard_columns('flag_rule');

-- ---------- scoring (F-04 to F-08) ----------

create table score_run (
  id                 bigint generated always as identity primary key,
  period_id          bigint not null references period (id),
  version            integer not null check (version >= 1),
  setting_set_id     bigint not null references setting_set (id),
  settings_snapshot  jsonb not null,               -- settings, variants, switches, flag rules at run time
  scope_rule         text not null check (scope_rule in ('AND', 'OR')),
  status             text not null default 'draft' check (status in ('draft', 'submitted', 'locked')),
  job_status         text not null default 'queued' check (job_status in ('queued', 'running', 'done', 'failed')),
  data_cutoff        timestamptz,
  submitted_by       bigint references app_user (id),
  submitted_at       timestamptz,
  approved_by        bigint references app_user (id),
  locked_at          timestamptz,
  check (status <> 'locked' or (approved_by is not null and locked_at is not null)),
  check (status = 'draft' or (submitted_by is not null and submitted_at is not null))
);
select add_standard_columns('score_run');
create unique index score_run_uk on score_run (period_id, version) where deleted_at is null;

-- Audit entries that belong to a run now point at it (ERD: audit_log.score_run_id).
alter table audit_log add constraint audit_log_run_fk foreign key (run_id) references score_run (id);

create table supplier_score (
  id               bigint generated always as identity primary key,
  score_run_id     bigint not null references score_run (id),
  supplier_id      bigint not null references supplier (id),
  po_value         numeric(20,4) not null default 0,
  grpo_line_count  integer not null default 0 check (grpo_line_count >= 0),
  in_scope_and     boolean not null,
  in_scope_or      boolean not null,
  in_scope         boolean not null,                -- under the run's rule
  scope_reason     text,
  delivery         numeric(7,4) check (delivery between 0 and 100),        -- null = n/a
  quality          numeric(7,4) check (quality between 0 and 100),
  price            numeric(7,4) check (price between 0 and 100),
  responsiveness   numeric(7,4) check (responsiveness between 0 and 100),
  na_reasons       jsonb not null default '{}',
  total            numeric(7,4) check (total between 0 and 100),
  grade            text check (grade in ('A', 'B', 'C', 'D', 'E')),
  action           text,
  top_item_id      bigint references item (id),
  top_item_value   numeric(20,4),
  top_item_share   numeric(7,4) check (top_item_share between 0 and 100)
);
select add_standard_columns('supplier_score');
create unique index supplier_score_uk on supplier_score (score_run_id, supplier_id) where deleted_at is null;

create table lead_time_estimate (
  id             bigint generated always as identity primary key,
  score_run_id   bigint not null references score_run (id),
  supplier_id    bigint not null references supplier (id),
  item_id        bigint references item (id),       -- null = supplier level
  po_count       integer not null check (po_count >= 0),
  median_days    numeric(10,2) not null,
  rounded_days   integer not null check (rounded_days > 0)   -- 7 ... 150; above 150 is Q-07
);
select add_standard_columns('lead_time_estimate');

create table line_result (
  id                 bigint generated always as identity primary key,
  supplier_score_id  bigint not null references supplier_score (id),
  metric             text not null check (metric in ('delivery', 'quality', 'price', 'responsiveness')),
  po_line_id         bigint references po_line (id),
  grpo_line_id       bigint references grpo_line (id),
  ncf_id             bigint references ncf (id),
  item_id            bigint references item (id),
  status             text not null check (status in ('counted', 'not_counted_yet', 'non_standard', 'excluded', 'held')),
  points             numeric(10,4),
  detail             jsonb not null default '{}',   -- due date, qty by due, base price, days, rate
  -- ERD rule 4: a line result points at what it explains.
  check (num_nonnulls(po_line_id, grpo_line_id, ncf_id, item_id) >= 1)
);
select add_standard_columns('line_result');

create table line_exclusion (
  id              bigint generated always as identity primary key,
  line_result_id  bigint not null references line_result (id),
  reason          text not null check (length(trim(reason)) > 0),   -- SPEC 3.9: exclude with a reason
  excluded_by     bigint not null references app_user (id),
  excluded_at     timestamptz not null default now()
);
select add_standard_columns('line_exclusion');
create unique index line_exclusion_uk on line_exclusion (line_result_id) where deleted_at is null;

create table flag (
  id                 bigint generated always as identity primary key,
  score_run_id       bigint not null references score_run (id),
  flag_rule_id       bigint references flag_rule (id),       -- null = manual flag
  line_result_id     bigint references line_result (id),
  supplier_score_id  bigint references supplier_score (id),
  flag_type          text not null check (flag_type in ('rule', 'non_standard_review', 'real_price_change')),
  status             text not null default 'open' check (status in ('open', 'cleared')),
  note               text,
  cleared_by         bigint references app_user (id),
  cleared_at         timestamptz,
  check (num_nonnulls(line_result_id, supplier_score_id) >= 1),
  check (flag_type <> 'rule' or flag_rule_id is not null),
  -- SPEC 3.10: each flag can be cleared with a note.
  check (status <> 'cleared' or (cleared_by is not null and cleared_at is not null and length(trim(coalesce(note, ''))) > 0))
);
select add_standard_columns('flag');

create table run_note (
  id            bigint generated always as identity primary key,
  score_run_id  bigint not null references score_run (id),
  supplier_id   bigint references supplier (id),     -- null = whole run
  note          text not null check (length(trim(note)) > 0)
);
select add_standard_columns('run_note');

create table data_issue (
  id            bigint generated always as identity primary key,
  score_run_id  bigint not null references score_run (id),
  issue_type    text not null check (issue_type in ('no_grpo', 'unknown_code', 'missing_lead_time', 'unmatched_ncf')),
  entity_table  text,
  entity_id     bigint,
  message       text not null
);
select add_standard_columns('data_issue');

-- ---------- ERD rule 3: a locked run never changes (SPEC 3.9) ----------

create function run_is_locked(p_run_id bigint) returns boolean
language sql stable as $$
  select exists (select 1 from score_run where id = p_run_id and status = 'locked');
$$;

create function guard_locked_run() returns trigger
language plpgsql as $$
declare
  r record := coalesce(new, old);
  run_id bigint;
begin
  if tg_table_name = 'score_run' then
    -- The run itself: anything goes until it is locked; after that, nothing.
    if tg_op <> 'INSERT' and old.status = 'locked' then
      raise exception 'Run % is locked and cannot change. Re-run to create a new version.', old.id;
    end if;
    return coalesce(new, old);
  elsif tg_table_name in ('supplier_score', 'flag', 'run_note') then
    run_id := r.score_run_id;
  elsif tg_table_name = 'line_result' then
    select s.score_run_id into run_id from supplier_score s where s.id = r.supplier_score_id;
  elsif tg_table_name = 'line_exclusion' then
    select s.score_run_id into run_id
      from line_result l join supplier_score s on s.id = l.supplier_score_id
     where l.id = r.line_result_id;
  end if;
  if run_is_locked(run_id) then
    raise exception 'Run % is locked and cannot change. Re-run to create a new version.', run_id;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger score_run_locked before update or delete on score_run
  for each row execute function guard_locked_run();
create trigger supplier_score_locked before insert or update or delete on supplier_score
  for each row execute function guard_locked_run();
create trigger line_result_locked before insert or update or delete on line_result
  for each row execute function guard_locked_run();
create trigger line_exclusion_locked before insert or update or delete on line_exclusion
  for each row execute function guard_locked_run();
create trigger flag_locked before insert or update or delete on flag
  for each row execute function guard_locked_run();
create trigger run_note_locked before insert or update or delete on run_note
  for each row execute function guard_locked_run();

-- ---------- ERD rule 2: every foreign key has an index ----------
-- Creates an index for each single-column foreign key that has none yet
-- (named <table>_<column>_idx). tests/schema.test.ts checks it stays true.
do $$
declare
  fk record;
begin
  for fk in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.connamespace = 'public'::regnamespace
       and not exists (
         select 1 from pg_index i
          where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
  loop
    execute format('create index %I on %s (%I)', fk.tbl::text || '_' || fk.col || '_idx', fk.tbl, fk.col);
  end loop;
end;
$$;
