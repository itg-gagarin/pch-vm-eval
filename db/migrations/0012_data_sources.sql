-- 0012: data sources (user request 16 Dec 2026). The app fetches data from another system's
-- address (for example an n8n webhook that reads SAP PO and GRPO lines), with that system's key,
-- the way Postman does. The Admin pastes the address and the key; the key is stored ENCRYPTED
-- (AES-256-GCM, api/_lib/sources/crypto.ts) and never sent back to a browser. This breaks the
-- CLAUDE.md section 5 rule "secrets only in Vercel environment variables": see docs/DECISIONS.md.

create table data_source (
  id               bigint generated always as identity primary key,
  name             text not null check (length(trim(name)) between 1 and 80),
  url              text not null check (url ~ '^https?://'),
  header_name      text,                     -- e.g. X-API-KEY; empty = no key sent
  key_encrypted    text,                     -- v1:<iv>:<tag>:<ciphertext>, base64url; never returned
  key_hint         text,                     -- last 4 characters, so the Admin can tell keys apart
  number_format    text not null default 'en' check (number_format in ('en', 'id')),
  mapping          jsonb not null default '{}'::jsonb,  -- { dataType: { templateColumn: sourceField } }
  last_fetched_at  timestamptz,
  last_result      text,                     -- e.g. "200 OK, 15,250 rows" or the error, for the list
  check ((header_name is null) = (key_encrypted is null))
);
select add_standard_columns('data_source');
create unique index data_source_name_uk on data_source (lower(name)) where deleted_at is null;

-- A batch loaded from a data source says which one.
alter table import_batch drop constraint import_batch_channel_check;
alter table import_batch add constraint import_batch_channel_check
  check (channel in ('upload', 'ncf_api', 'google_sheet', 'n8n_sap', 'data_source'));
alter table import_batch add column data_source_id bigint references data_source (id);
create index import_batch_data_source_id_idx on import_batch (data_source_id) where data_source_id is not null;
