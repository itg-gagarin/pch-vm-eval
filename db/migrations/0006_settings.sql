-- Slice 3: settings, formula variants, vendor-group switches, flag rules (F-02, F-03, F-11;
-- REQ-007, REQ-009, REQ-023).
--
-- Interim approval flow (SPEC Q-16 still open, docs/DECISIONS.md):
--   * a period has at most one draft setting set; the evaluator (and Admin) edit it;
--   * the Div. Head approves it; an approved set and everything in it can no longer change;
--   * to change approved settings, start a new draft from them (copied_from_id records where from).
-- Runs (slice 4 onwards) copy a set into score_run.settings_snapshot, so a later edit never
-- reaches a locked run.

alter table setting_set
  add column approved_by     bigint references app_user (id),
  add column approved_at     timestamptz,
  add column copied_from_id  bigint references setting_set (id),
  add constraint setting_set_approved_has_who check (status <> 'approved' or (approved_by is not null and approved_at is not null));
create index setting_set_approved_by_idx on setting_set (approved_by);
create index setting_set_copied_from_id_idx on setting_set (copied_from_id);

-- One draft per period at a time.
create unique index setting_set_one_draft_per_period on setting_set (period_id) where status = 'draft' and deleted_at is null;

-- An approved set never changes (no edits, no going back to draft).
create function setting_set_freeze() returns trigger
language plpgsql as $$
begin
  if old.status = 'approved' then
    raise exception 'setting set % is approved and cannot be changed; start a new draft from it', old.id;
  end if;
  return new;
end;
$$;
create trigger setting_set_freeze before update or delete on setting_set
  for each row execute function setting_set_freeze();

-- Nothing inside an approved set changes either: chosen formulas, vendor-group switches, flag rules.
create function setting_child_guard() returns trigger
language plpgsql as $$
declare
  set_id bigint := case when tg_op = 'DELETE' then old.setting_set_id else new.setting_set_id end;
begin
  if exists (select 1 from setting_set where id = set_id and status = 'approved')
     or (tg_op = 'UPDATE' and exists (select 1 from setting_set where id = old.setting_set_id and status = 'approved')) then
    raise exception '% belongs to an approved setting set and cannot be changed', tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger setting_variant_guard before insert or update or delete on setting_variant
  for each row execute function setting_child_guard();
create trigger vendor_group_setting_guard before insert or update or delete on vendor_group_setting
  for each row execute function setting_child_guard();
create trigger flag_rule_guard before insert or update or delete on flag_rule
  for each row execute function setting_child_guard();

-- Flag rule conditions: the five types in SPEC 3.10 (to confirm in WOZ S2).
alter table flag_rule add constraint flag_rule_condition_type check (
  condition->>'type' in ('listed_suppliers', 'listed_items', 'listed_vendor_groups', 'price_change_over', 'metric_below', 'sap_return_no_ncf'));

-- The built-in formula variants (SPEC 3.2, OPEN-9). New variants come as new migration files
-- after a change request; they are never typed into the database by hand.
insert into formula_variant (code, metric, name, description, created_by, updated_by) values
  ('DELIVERY_ON_TIME_COMPLETE', 'delivery', 'On time and complete',
   'Lines on time and complete ÷ lines due in the period × 100 (SPEC 3.4).', 'system:migration', 'system:migration'),
  ('QUALITY_WEIGHTED_REJECT_TABLE', 'quality', 'Weighted reject rate, quality table',
   'Reject % per item, weighted by the item''s POs, turned into a score with the quality table (SPEC 3.5).', 'system:migration', 'system:migration'),
  ('RESPONSIVENESS_POINTS_DIV_3', 'responsiveness', 'Reply points ÷ 3',
   'Points ÷ (3 × NCFs scored) × 100 (SPEC 3.6).', 'system:migration', 'system:migration'),
  ('PRICE_POINTS_DIV_2', 'price', 'Points ÷ (2 × lines)',
   'Points ÷ (2 × lines scored) × 100. A supplier whose prices never change gets 50 (OPEN-1).', 'system:migration', 'system:migration'),
  ('PRICE_WITHIN_ALLOWANCE_100', 'price', 'Within allowance = 100',
   'A line within the allowance or cheaper than the base scores 100, a line above it 0; score = average. Wording to confirm (OPEN-1).', 'system:migration', 'system:migration'),
  ('TOTAL_WEIGHTED_NA_SHARED', 'total', 'Weighted, n/a shared',
   'Σ(score × weight) ÷ Σ(weights of the scores that have data): an n/a score gives its weight to the others (SPEC 3.8).', 'system:migration', 'system:migration');
