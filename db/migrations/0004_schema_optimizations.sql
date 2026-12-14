-- Schema optimizations to docs/ERD.md v1 (14 Dec 2026). Recorded in docs/ERD.md, "Changes in v1.1".
-- Tables are still empty, so columns can be reshaped safely; the backfill steps are there
-- so this file also works on a copy that already holds data.

-- ---------- 1. line_result carries its run ----------
-- Why: the lock guard ran a join for every inserted line (up to ~50,000 per run); the review
-- list ("price lines of this run that are non-standard") had no fitting index; and removing a
-- draft version's lines (ERD size check) needs a quick way to find them by run.
alter table line_result add column score_run_id bigint;
update line_result l set score_run_id = s.score_run_id from supplier_score s where s.id = l.supplier_score_id;
alter table line_result alter column score_run_id set not null;

-- The run must be the one of its supplier score: one two-column link replaces the old one.
alter table supplier_score add constraint supplier_score_id_run_uk unique (id, score_run_id);
alter table line_result drop constraint line_result_supplier_score_id_fkey;
alter table line_result add constraint line_result_supplier_score_run_fk
  foreign key (supplier_score_id, score_run_id) references supplier_score (id, score_run_id);

-- Indexes shaped to how the screens read lines (drill-down and review list).
drop index line_result_supplier_score_id_idx;
create index line_result_score_metric_idx on line_result (supplier_score_id, metric);
create index line_result_run_metric_status_idx on line_result (score_run_id, metric, status);

-- Optional links: index only the rows that have them. Most rows leave three of the four empty,
-- and a full index stores an entry for every row (storage: Neon free plan, 1 GB).
drop index line_result_po_line_id_idx, line_result_grpo_line_id_idx, line_result_ncf_id_idx, line_result_item_id_idx;
create index line_result_po_line_id_idx   on line_result (po_line_id)   where po_line_id is not null;
create index line_result_grpo_line_id_idx on line_result (grpo_line_id) where grpo_line_id is not null;
create index line_result_ncf_id_idx       on line_result (ncf_id)       where ncf_id is not null;
create index line_result_item_id_idx      on line_result (item_id)      where item_id is not null;

-- The lock guard now reads the run straight from the row.
create or replace function guard_locked_run() returns trigger
language plpgsql as $$
declare
  r record := coalesce(new, old);
  run_id bigint;
begin
  if tg_table_name = 'score_run' then
    if tg_op <> 'INSERT' and old.status = 'locked' then
      raise exception 'Run % is locked and cannot change. Re-run to create a new version.', old.id;
    end if;
    return coalesce(new, old);
  elsif tg_table_name in ('supplier_score', 'line_result', 'flag', 'run_note') then
    run_id := r.score_run_id;
  elsif tg_table_name = 'line_exclusion' then
    select l.score_run_id into run_id from line_result l where l.id = r.line_result_id;
  end if;
  if run_is_locked(run_id) then
    raise exception 'Run % is locked and cannot change. Re-run to create a new version.', run_id;
  end if;
  -- An update must not move a row out of a locked run either.
  if tg_op = 'UPDATE' and tg_table_name in ('supplier_score', 'line_result', 'flag', 'run_note')
     and old.score_run_id is distinct from new.score_run_id and run_is_locked(old.score_run_id) then
    raise exception 'Run % is locked and cannot change. Re-run to create a new version.', old.score_run_id;
  end if;
  return coalesce(new, old);
end;
$$;

-- ---------- 2. a flag belongs to the same run as what it flags ----------
-- Flags are few, so a check on save is cheaper than another unique index on line_result.
create function flag_same_run() returns trigger
language plpgsql as $$
begin
  if new.line_result_id is not null and not exists (
       select 1 from line_result where id = new.line_result_id and score_run_id = new.score_run_id) then
    raise exception 'The flagged line belongs to another run';
  end if;
  if new.supplier_score_id is not null and not exists (
       select 1 from supplier_score where id = new.supplier_score_id and score_run_id = new.score_run_id) then
    raise exception 'The flagged supplier score belongs to another run';
  end if;
  return new;
end;
$$;
create trigger flag_same_run before insert or update on flag
  for each row execute function flag_same_run();

-- ---------- 3. period dates come from the code ----------
-- 2027-H1 = 1 Jan to 30 Jun 2027; 2027-H2 = 1 Jul to 31 Dec 2027 (SPEC 3.2). Typing the
-- dates separately allowed a code and dates that disagree.
alter table period drop constraint period_check;
alter table period drop column start_date, drop column end_date;
alter table period
  add column start_date date generated always as (
    make_date(substr(code, 1, 4)::int, case when substr(code, 7, 1) = '1' then 1 else 7 end, 1)) stored,
  add column end_date date generated always as (
    case when substr(code, 7, 1) = '1' then make_date(substr(code, 1, 4)::int, 6, 30)
         else make_date(substr(code, 1, 4)::int, 12, 31) end) stored;

-- ---------- 4. small integrity checks ----------
alter table grpo_line add constraint grpo_line_returned_le_qty check (returned_qty <= qty);
alter table import_batch add constraint import_batch_rows_add_up check (rows_ok + rows_error <= rows_total);
-- Estimates are rounded UP (SPEC 3.4), so the rounded value is never below the median.
alter table lead_time_estimate add constraint lead_time_estimate_rounded_up check (rounded_days >= median_days);
-- One estimate per run, supplier and item (null item = supplier level). Covers the run link too.
create unique index lead_time_estimate_uk on lead_time_estimate (score_run_id, supplier_id, coalesce(item_id, 0)) where deleted_at is null;
drop index lead_time_estimate_score_run_id_idx;

-- ---------- 5. indexes shaped to the scoring questions ----------
-- Each replaces a single-column index on the same first column, so links stay indexed (ERD rule 2).
-- Scope and Delivery: a supplier's POs in a period.
drop index purchase_order_supplier_id_idx;
create index purchase_order_supplier_date_idx on purchase_order (supplier_id, po_date);
create index purchase_order_po_date_idx on purchase_order (po_date);
-- Scope (receipt lines in the period) and Delivery (received by the due date).
drop index grpo_supplier_id_idx;
create index grpo_supplier_date_idx on grpo (supplier_id, grpo_date);
create index grpo_grpo_date_idx on grpo (grpo_date);
-- Responsiveness: a supplier's NCFs sent in a period.
drop index ncf_supplier_id_idx;
create index ncf_supplier_sent_idx on ncf (supplier_id, sent_at);
-- Price: the item key is item code + UoM (SPEC 3.7).
drop index po_line_item_id_idx;
create index po_line_item_uom_idx on po_line (item_id, uom);
