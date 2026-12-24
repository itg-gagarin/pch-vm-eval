-- User decisions of 24 Dec 2026 (SPEC 3.3, 3.7, Q-05, Q-55, Q-56, Q-57; DECISIONS 24 Dec 2026).

-- 1. Show and Score switches per supplier, next to the vendor-group switches. A supplier's own
--    switch wins over its group's; a supplier without a row follows its group.
create table supplier_setting (
  id               bigint generated always as identity primary key,
  setting_set_id   bigint not null references setting_set (id),
  supplier_id      bigint not null references supplier (id),
  show             boolean not null default true,   -- appears in lists and reports
  score            boolean not null default true    -- gets a score
);
select add_standard_columns('supplier_setting');
create unique index supplier_setting_uk on supplier_setting (setting_set_id, supplier_id) where deleted_at is null;
create index supplier_setting_supplier_id_idx on supplier_setting (supplier_id);
-- Like the vendor-group switches: nothing changes inside settings frozen for a run.
create trigger supplier_setting_guard before insert or update or delete on supplier_setting
  for each row execute function setting_child_guard();

-- 2. Currency follows SAP (Q-05, decision 24 Dec 2026: "PO value and Price"): the PO value for the
--    scope test counts every PO at the IDR amount SAP gives per line. Our own rate table is no longer
--    used for new runs; runs already made keep their frozen copy.
-- 3. Price (Q-56, decision 24 Dec 2026): no "more than 5 standard purchases" gate; the scope test
--    (PO value and/or receipt lines) is the gate. A line with no earlier-month base gets full points.
-- Only the general settings (the draft set without a period) change.
update setting_set
   set parameters = jsonb_set(jsonb_set(
         jsonb_set(parameters, '{scope,poValue,currency}', '"sap_idr"', true),
         '{price,minStandardPurchasesMoreThan}', '0', true),
         '{price,noBaseFullPoints}', 'true', true),
       updated_at = now(), updated_by = 'migration 0020'
 where period_id is null and status = 'draft' and deleted_at is null
   and parameters #> '{scope,poValue}' is not null and parameters ? 'price';

-- 4. A data source can also read a table that n8n fills in the database (migration 0021): its
--    address is "sap:<table>" instead of an https address.
alter table data_source drop constraint data_source_url_check;
alter table data_source add constraint data_source_url_check check (url ~ '^https?://' or url ~ '^sap:[a-z_]+$');

-- 5. Clean-up (decision 24 Dec 2026, "cleanup those redundant"): the original-record copies of SAP
--    data (items, PO lines, MRReg, GRPO) took about 80% of the database. From now on the SAP tables
--    of migration 0021 are the original records, so these copies go. Supplier, holiday and P1 copies
--    (still loaded from files) stay. TRUNCATE gives the space back at once; the table is insert-only
--    (rows are never updated or deleted one by one), so the kept rows are copied out and back.
create temporary table keep_source_record on commit drop as
  select * from source_record where data_type not in ('item', 'po', 'grpo', 'mrreg', 'lead_time');
truncate source_record;
insert into source_record overriding system value select * from keep_source_record;
