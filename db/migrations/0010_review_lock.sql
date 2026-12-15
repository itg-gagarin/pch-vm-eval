-- Slice 8: total, grade, action, exclusions, flags, notes, submit / approve / lock (F-08, F-11;
-- REQ-016 to REQ-019, REQ-023).
--
-- 1. A flag keeps what it says (rule name, condition, action) so it reads the same after the rule changes.
alter table flag add column detail jsonb not null default '{}';
-- A hold flag keeps its line or supplier out of the scores until it is cleared (SPEC 3.10).
alter table flag add column holds boolean not null default false;
create index flag_run_idx on flag (score_run_id) where deleted_at is null;
create index line_exclusion_line_idx on line_exclusion (line_result_id) where deleted_at is null;

-- 2. A flag rule that could not be checked is a data issue of the run (for example "SAP return
--    with no NCF" while no NCF data is loaded).
alter table data_issue drop constraint data_issue_issue_type_check;
alter table data_issue add constraint data_issue_issue_type_check check (
  issue_type in ('no_grpo', 'unknown_code', 'missing_lead_time', 'unmatched_ncf', 'currency_not_converted', 'ncf_not_loaded', 'flag_rule_skipped'));

-- 3. Who sent a run back, and when (interim send-back, SPEC Q-09).
alter table score_run add column sent_back_by bigint references app_user (id);
alter table score_run add column sent_back_at timestamptz;
create index score_run_sent_back_by_idx on score_run (sent_back_by) where sent_back_by is not null;

-- 4. Fix: the lock guard (0004) read old.score_run_id on every UPDATE, which line_exclusion does
--    not have, so restoring an exclusion (a soft delete is an UPDATE) failed. Same rules, nested ifs.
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
  if tg_op = 'UPDATE' and tg_table_name in ('supplier_score', 'line_result', 'flag', 'run_note') then
    if old.score_run_id is distinct from new.score_run_id and run_is_locked(old.score_run_id) then
      raise exception 'Run % is locked and cannot change. Re-run to create a new version.', old.score_run_id;
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
