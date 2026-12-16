-- 0013 (user request 16 Dec 2026, after a Final run of 2026-H2 came out empty):
--   1. A period has any start and end date the person chooses (was: Jan-Jun or Jul-Dec, worked
--      out from the code). The code becomes a free name; existing periods keep their dates.
--   2. The Admin can void a final (locked) run, with a reason: it leaves every list but stays in
--      the database and the audit trail. Nothing else about a locked run can change.
--   3. A data source can be fetched automatically every night (Vercel Cron, api/uploads.ts).

-- ---------- 1. period dates ----------
alter table period alter column start_date drop expression;
alter table period alter column end_date drop expression;
alter table period alter column start_date set not null;
alter table period alter column end_date set not null;
alter table period add constraint period_dates_check check (end_date >= start_date);
alter table period drop constraint period_code_check;
alter table period add constraint period_code_check check (length(trim(code)) between 1 and 40);
create index period_start_date_idx on period (start_date) where deleted_at is null;

-- ---------- 2. void a final run ----------
alter table score_run add column voided_by bigint references app_user (id);
alter table score_run add column void_reason text;
alter table score_run add constraint score_run_void_check
  check ((voided_by is null) = (void_reason is null) and (void_reason is null or deleted_at is not null));
create index score_run_voided_by_idx on score_run (voided_by) where voided_by is not null;

-- Same guard as 0010, with one exception: a locked run may be voided, i.e. only deleted_at,
-- voided_by, void_reason, updated_by and updated_at change, once.
create or replace function guard_locked_run() returns trigger
language plpgsql as $$
declare
  r record := coalesce(new, old);
  run_id bigint;
  void_fields text[] := array['deleted_at', 'voided_by', 'void_reason', 'updated_by', 'updated_at'];
begin
  if tg_table_name = 'score_run' then
    if tg_op <> 'INSERT' and old.status = 'locked' then
      if tg_op = 'UPDATE' and old.deleted_at is null and new.deleted_at is not null and new.void_reason is not null
         and (to_jsonb(new) - void_fields) = (to_jsonb(old) - void_fields) then
        return new;
      end if;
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
  if tg_op = 'UPDATE' and tg_table_name in ('supplier_score', 'line_result', 'flag', 'run_note') then
    if old.score_run_id is distinct from new.score_run_id and run_is_locked(old.score_run_id) then
      raise exception 'Run % is locked and cannot change. Re-run to create a new version.', old.score_run_id;
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

-- ---------- 3. nightly fetch of data sources ----------
alter table data_source add column auto_fetch boolean not null default false;
alter table data_source add column auto_fetch_by bigint references app_user (id);  -- the Admin who switched it on; the nightly load acts in their name
alter table data_source add column last_auto_at timestamptz;
alter table data_source add constraint data_source_auto_check check (not auto_fetch or auto_fetch_by is not null);
create index data_source_auto_fetch_by_idx on data_source (auto_fetch_by) where auto_fetch_by is not null;
