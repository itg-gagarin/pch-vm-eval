-- General settings and API keys (user request 16 Dec 2026, docs/DECISIONS.md).
--
-- 1. Settings are general, not per period. There is one "general" setting set (period_id is
--    null), edited directly by the evaluator and Admin; there is no approval step. When a run is
--    made, the general settings are copied into a frozen set of that period (status 'approved',
--    approved_by = the person who ran it), exactly as before, so a run still keeps the settings it
--    used and later edits never reach it. Old per-period sets stay as they are (history).
-- 2. API keys let another system (the NCF platform, n8n) send data without a person signing in.
--    Only a SHA-256 hash of each key is stored; the key itself is shown once, when it is made.

alter table setting_set alter column period_id drop not null;
alter table setting_set add constraint setting_set_general_is_draft check (period_id is not null or status = 'draft');
create unique index setting_set_one_general on setting_set ((1)) where period_id is null and deleted_at is null;
-- "One draft per period" no longer means anything: periods only hold frozen copies now.
drop index setting_set_one_draft_per_period;

-- The general settings start as a copy of the latest set (the latest approved one if any).
do $$
declare
  src bigint;
  gen bigint;
begin
  select id into src from setting_set where deleted_at is null
   order by (status = 'approved') desc, coalesce(approved_at, updated_at) desc, id desc limit 1;
  if src is null then
    return; -- a new database: the app makes the general settings from the defaults on first use
  end if;
  insert into setting_set (period_id, status, parameters, copied_from_id, created_by, updated_by)
    select null, 'draft', parameters, id, 'migration 0011', 'migration 0011' from setting_set where id = src
    returning id into gen;
  insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by)
    select gen, metric, formula_variant_id, 'migration 0011', 'migration 0011'
      from setting_variant where setting_set_id = src and deleted_at is null;
  insert into vendor_group_setting (setting_set_id, vendor_group_id, show, score, created_by, updated_by)
    select gen, vendor_group_id, show, score, 'migration 0011', 'migration 0011'
      from vendor_group_setting where setting_set_id = src and deleted_at is null;
  insert into flag_rule (setting_set_id, name, target, condition, action, active, created_by, updated_by)
    select gen, name, target, condition, action, active, 'migration 0011', 'migration 0011'
      from flag_rule where setting_set_id = src and deleted_at is null order by id;
end;
$$;

create table api_key (
  id            bigint generated always as identity primary key,
  name          text not null check (length(trim(name)) > 0),   -- what it is for, e.g. "NCF platform"
  key_prefix    text not null,                                  -- first characters, to recognise a key
  key_hash      text not null,                                  -- SHA-256 of the key, hex
  owner_id      bigint not null references app_user (id),       -- the Admin who made it; audit entries name it
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  revoked_by    text
);
select add_standard_columns('api_key');
create unique index api_key_hash_uk on api_key (key_hash);
create index api_key_owner_id_idx on api_key (owner_id);
