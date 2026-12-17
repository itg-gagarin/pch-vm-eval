-- User request 17 Dec 2026 (docs/DECISIONS.md):
--   1. Holidays: the prototype gave dates only, so they were saved as "Holiday (from the prototype)".
--      They now carry the official names from the SKB 3 Menteri on national holidays and
--      collective leave (cuti bersama) for 2026 and 2027, as published on setneg.go.id.
--      Only rows still named "Holiday (from the prototype)" are renamed; a date not in the list
--      keeps its name.
--   2. Vendor groups: the codes SHOW-G01..G09 were made up when the prototype was loaded (the
--      Excel has group names only). That broke "never invent local codes" (CLAUDE.md section 6).
--      Until the SAP vendor group codes arrive, the code is the SAP group name itself. Flag rules
--      in the general (editable) settings that list those codes follow; frozen copies inside
--      past runs keep what they used.
--   3. saved_view: a person's named views of a table (filters, sort, search).
--   4. mrreg_line: material receipt registration lines (MRReg), loaded like the other data.
--      What the scoring does with them is still open (docs/SPEC.md Q-43); for now they are only kept and shown.

-- ---------- 1. holiday names ----------
with official (day, name) as (values
  -- 2026: SKB No. 1497/2/5 Tahun 2025 (19 Sep 2025)
  ('2026-01-01'::date, 'Tahun Baru 2026 Masehi'),
  ('2026-01-16', 'Isra Mikraj Nabi Muhammad saw.'),
  ('2026-02-16', 'Cuti bersama Tahun Baru Imlek 2577 Kongzili'),
  ('2026-02-17', 'Tahun Baru Imlek 2577 Kongzili'),
  ('2026-03-18', 'Cuti bersama Hari Suci Nyepi (Tahun Baru Saka 1948)'),
  ('2026-03-19', 'Hari Suci Nyepi (Tahun Baru Saka 1948)'),
  ('2026-03-20', 'Cuti bersama Idulfitri 1447 H'),
  ('2026-03-21', 'Idulfitri 1447 H'),
  ('2026-03-22', 'Idulfitri 1447 H'),
  ('2026-03-23', 'Cuti bersama Idulfitri 1447 H'),
  ('2026-03-24', 'Cuti bersama Idulfitri 1447 H'),
  ('2026-04-03', 'Wafat Yesus Kristus'),
  ('2026-04-05', 'Kebangkitan Yesus Kristus (Paskah)'),
  ('2026-05-01', 'Hari Buruh Internasional'),
  ('2026-05-14', 'Kenaikan Yesus Kristus'),
  ('2026-05-15', 'Cuti bersama Kenaikan Yesus Kristus'),
  ('2026-05-27', 'Iduladha 1447 H'),
  ('2026-05-28', 'Cuti bersama Iduladha 1447 H'),
  ('2026-05-31', 'Hari Raya Waisak 2570 BE'),
  ('2026-06-01', 'Hari Lahir Pancasila'),
  ('2026-06-16', '1 Muharam Tahun Baru Islam 1448 H'),
  ('2026-08-17', 'Proklamasi Kemerdekaan'),
  ('2026-08-25', 'Maulid Nabi Muhammad saw.'),
  ('2026-12-24', 'Cuti bersama Kelahiran Yesus Kristus'),
  ('2026-12-25', 'Kelahiran Yesus Kristus'),
  -- 2027: SKB No. 1205/3/2 Tahun 2026 (15 Sep 2026)
  ('2027-01-01', 'Tahun Baru 2027 Masehi'),
  ('2027-01-05', 'Isra Mikraj Nabi Muhammad saw.'),
  ('2027-02-05', 'Cuti bersama Tahun Baru Imlek 2578 Kongzili'),
  ('2027-02-06', 'Tahun Baru Imlek 2578 Kongzili'),
  ('2027-03-08', 'Hari Suci Nyepi (Tahun Baru Saka 1949)'),
  ('2027-03-09', 'Cuti bersama Idulfitri 1448 H'),
  ('2027-03-10', 'Idulfitri 1448 H'),
  ('2027-03-11', 'Idulfitri 1448 H'),
  ('2027-03-12', 'Cuti bersama Idulfitri 1448 H'),
  ('2027-03-15', 'Cuti bersama Idulfitri 1448 H'),
  ('2027-03-25', 'Cuti bersama Wafat Yesus Kristus'),
  ('2027-03-26', 'Wafat Yesus Kristus'),
  ('2027-03-28', 'Kebangkitan Yesus Kristus (Paskah)'),
  ('2027-05-01', 'Hari Buruh Internasional'),
  ('2027-05-06', 'Kenaikan Yesus Kristus'),
  ('2027-05-17', 'Iduladha 1448 H'),
  ('2027-05-18', 'Cuti bersama Iduladha 1448 H'),
  ('2027-05-19', 'Cuti bersama Hari Raya Waisak 2571 BE'),
  ('2027-05-20', 'Hari Raya Waisak 2571 BE'),
  ('2027-06-01', 'Hari Lahir Pancasila'),
  ('2027-06-06', '1 Muharam Tahun Baru Islam 1449 H'),
  ('2027-08-15', 'Maulid Nabi Muhammad saw.'),
  ('2027-08-17', 'Proklamasi Kemerdekaan'),
  ('2027-12-24', 'Cuti bersama Kelahiran Yesus Kristus'),
  ('2027-12-25', 'Kelahiran Yesus Kristus'),
  ('2027-12-26', 'Isra Mikraj Nabi Muhammad saw.')
), renamed as (
  update holiday h set name = o.name, updated_by = 'migration 0014'
    from official o
   where h.day = o.day and h.deleted_at is null and h.name = 'Holiday (from the prototype)'
  returning h.id
)
insert into audit_log (user_email, action, entity, after, created_by, updated_by)
  select 'migration 0014', 'holiday.rename', 'holiday',
         jsonb_build_object('renamed', count(*), 'source', 'SKB 3 Menteri 2026 and 2027 (setneg.go.id)'),
         'migration 0014', 'migration 0014'
    from renamed having count(*) > 0;

-- ---------- 2. vendor group codes made up by the prototype load ----------
create temporary table vg_rename on commit drop as
  select id, code as old_code, name as new_code from vendor_group where code like 'SHOW-G%' and deleted_at is null;

update vendor_group g set code = r.new_code, updated_by = 'migration 0014'
  from vg_rename r where g.id = r.id;

update flag_rule f
   set condition = jsonb_set(f.condition, '{codes}', (
         select jsonb_agg(coalesce(r.new_code, c.v) order by c.o)
           from jsonb_array_elements_text(f.condition -> 'codes') with ordinality c(v, o)
           left join vg_rename r on r.old_code = c.v)),
       updated_by = 'migration 0014'
 where f.deleted_at is null
   and f.condition ->> 'type' = 'listed_vendor_groups'
   and not exists (select 1 from setting_set s where s.id = f.setting_set_id and s.status = 'approved')
   and exists (select 1 from jsonb_array_elements_text(f.condition -> 'codes') c(v) join vg_rename r on r.old_code = c.v);

insert into audit_log (user_email, action, entity, entity_id, before, after, created_by, updated_by)
  select 'migration 0014', 'vendor_group.recode', 'vendor_group', id::text,
         jsonb_build_object('code', old_code), jsonb_build_object('code', new_code),
         'migration 0014', 'migration 0014'
    from vg_rename;

-- ---------- 3. saved views ----------
create table saved_view (
  id       bigint generated always as identity primary key,
  user_id  bigint not null references app_user (id),
  -- which table the view is for, e.g. "runs.pch"
  screen   text not null check (screen ~ '^[a-z0-9_.-]{1,40}$'),
  name     text not null check (length(trim(name)) between 1 and 60),
  -- filters, sort, search, page size and the table's own toolbar filters
  state    jsonb not null check (jsonb_typeof(state) = 'object' and length(state::text) <= 20000)
);
select add_standard_columns('saved_view');
create unique index saved_view_name_uk on saved_view (user_id, screen, lower(name)) where deleted_at is null;
create index saved_view_user_id_idx on saved_view (user_id, screen);

-- ---------- 4. MRReg lines ----------
alter table import_batch drop constraint import_batch_data_type_check;
alter table import_batch add constraint import_batch_data_type_check
  check (data_type in ('supplier', 'item', 'po', 'grpo', 'lead_time', 'holiday', 'ncf', 'mrreg'));

create table mrreg_line (
  id               bigint generated always as identity primary key,
  mrreg_no         text not null,                    -- No. MRReg
  line_no          integer not null check (line_no >= 0),
  sap_doc_entry    integer,                          -- MRReg Entry
  mrreg_date       date,
  supplier_id      bigint not null references supplier (id),
  item_id          bigint not null references item (id),
  po_no            text,                             -- as written on the MRReg; the PO need not be loaded
  po_line_no       integer check (po_line_no >= 0),
  po_line_id       bigint references po_line (id),   -- set when that PO line is loaded
  qty_reg          numeric(18,4) not null check (qty_reg >= 0),
  open_qty_reg     numeric(18,4) check (open_qty_reg >= 0),
  uom              text,
  import_batch_id  bigint references import_batch (id)
);
select add_standard_columns('mrreg_line');
create unique index mrreg_line_uk on mrreg_line (mrreg_no, line_no) where deleted_at is null;
create index mrreg_line_supplier_id_idx on mrreg_line (supplier_id);
create index mrreg_line_item_id_idx on mrreg_line (item_id);
create index mrreg_line_po_line_id_idx on mrreg_line (po_line_id) where po_line_id is not null;
create index mrreg_line_import_batch_id_idx on mrreg_line (import_batch_id);
create index mrreg_line_date_idx on mrreg_line (mrreg_date);
