-- Slice 2: uploads with preview (F-01; REQ-001 to REQ-006).
--
-- file_sha256: fingerprint of the file, number format and data type checked at preview.
--   Save is refused if the file sent with "save" is not the one that was previewed.
-- summary: what the preview (and later the save) found, for the upload log:
--   delimiter, number format, ignored columns, and new / changed / unchanged counts per table.
alter table import_batch
  add column file_sha256 text check (file_sha256 ~ '^[0-9a-f]{64}$'),
  add column summary jsonb not null default '{}';

-- The upload log lists the newest batches first.
create index import_batch_started_at_idx on import_batch (started_at desc) where deleted_at is null;
