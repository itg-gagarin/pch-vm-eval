-- Shared building blocks for every table (CLAUDE.md section 6).
-- No business tables yet: slice 1 (login, roles, audit) adds the first ones in 0002.
--
-- Every table created later must have:
--   id          bigint generated always as identity primary key
--   created_at  timestamptz not null default now()   (UTC)
--   updated_at  timestamptz not null default now()   (UTC)
--   created_by  text not null
--   updated_by  text not null
--   deleted_at  timestamptz                          (soft delete; never hard-delete rows)
-- and this trigger, so updated_at is always correct:
--   create trigger set_updated_at before update on <table>
--     for each row execute function set_updated_at();

set timezone = 'UTC';

create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
