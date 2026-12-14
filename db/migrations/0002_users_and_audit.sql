-- Slice 1 (F-10; REQ-022): users, roles and the audit trail.

-- One role per user. The five roles and what each may do are in SPEC section 1
-- and in api/_lib/permissions.ts.
create table app_user (
  id          bigint generated always as identity primary key,
  email       text not null check (email = lower(email) and email like '%@%'),
  name        text not null check (length(trim(name)) > 0),
  role        text not null check (role in ('evaluator', 'div_head', 'buyer', 'management', 'admin')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  text not null,
  updated_by  text not null,
  deleted_at  timestamptz          -- set = user removed (soft delete); cleared = restored
);
-- An email can belong to only one active user. Removed users keep their rows for the audit trail.
create unique index app_user_email_active on app_user (email) where deleted_at is null;
create trigger set_updated_at before update on app_user
  for each row execute function set_updated_at();

-- Audit trail: who did what, when, with the record before and after (REQ-022).
-- Add-only: entries are never updated or deleted (pending owner answer to SPEC Q-17).
create table audit_log (
  id          bigint generated always as identity primary key,
  user_id     bigint references app_user (id),
  user_email  text not null,       -- kept as written at the time, even if the user changes later
  action      text not null,       -- for example user.create, user.update, auth.login
  entity      text not null,       -- table or object the action was on
  entity_id   text,
  run_id      bigint,              -- set once score runs exist (slice 4), so entries stay with their run
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  text not null,
  updated_by  text not null,
  deleted_at  timestamptz          -- present for the table convention; the trigger below keeps it empty
);
create index audit_log_user on audit_log (user_id, created_at desc);
create index audit_log_entity on audit_log (entity, entity_id);

create function audit_log_is_add_only() returns trigger
language plpgsql as $$
begin
  raise exception 'The audit trail cannot be changed or deleted';
end;
$$;
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_is_add_only();
