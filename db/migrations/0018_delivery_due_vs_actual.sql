-- Release 1.1, slices 17 and 18 (docs/PLAN.md; user request 22 Dec 2026, approved "approve ALL"):
-- Delivery without lead time. Local: due ETA (SAP) vs actual arrival ATA (MRReg). Import: due ETD
-- (SAP, line else PO header) vs actual departure ATD (Spreadsheet P1). Which dates, the fallback
-- for a line without a due date, the tolerance, the 95 % completeness and the points per band are
-- settings (docs/DECISIONS.md, interim answers to SPEC Q-46, Q-47, Q-50, Q-51).
--
-- 1. A new formula variant for Delivery. The Release 1 variant (lead time) becomes inactive: it can
--    no longer be chosen, but runs already made with it keep it in their frozen settings.
-- 2. The general settings switch to the new variant (frozen copies of earlier runs do not change:
--    setting_child_guard refuses changes to them anyway).
-- 3. A new data issue type for lines with no due date.

insert into formula_variant (code, metric, name, description, created_by, updated_by) values
  ('DELIVERY_DUE_VS_ACTUAL', 'delivery', 'Due vs actual date (Local ETA → ATA, Import ETD → ATD)',
   'Each PO line due in the period gets points by how many days late it arrived (Local: ETA vs MRReg arrival; Import: ETD vs Spreadsheet P1 departure; dates chosen in Settings); score = average points of the lines counted. No lead time.',
   'migration 0018', 'migration 0018');

update formula_variant
   set active = false,
       description = description || ' Release 1 formula with lead times; replaced on 22 Dec 2026 by "Due vs actual date". Kept for runs made with it.',
       updated_by = 'migration 0018'
 where code = 'DELIVERY_ON_TIME_COMPLETE';

update setting_variant v
   set formula_variant_id = (select id from formula_variant where code = 'DELIVERY_DUE_VS_ACTUAL' and deleted_at is null),
       updated_by = 'migration 0018'
  from setting_set s
 where s.id = v.setting_set_id and s.period_id is null and s.status = 'draft' and s.deleted_at is null
   and v.metric = 'delivery' and v.deleted_at is null;
insert into setting_variant (setting_set_id, metric, formula_variant_id, created_by, updated_by)
select s.id, 'delivery', f.id, 'migration 0018', 'migration 0018'
  from setting_set s, formula_variant f
 where s.period_id is null and s.status = 'draft' and s.deleted_at is null
   and f.code = 'DELIVERY_DUE_VS_ACTUAL' and f.deleted_at is null
   and not exists (select 1 from setting_variant v where v.setting_set_id = s.id and v.metric = 'delivery' and v.deleted_at is null);

alter table data_issue drop constraint data_issue_issue_type_check;
alter table data_issue add constraint data_issue_issue_type_check check (
  issue_type in ('no_grpo', 'unknown_code', 'missing_lead_time', 'unmatched_ncf', 'currency_not_converted', 'ncf_not_loaded', 'flag_rule_skipped',
                 'missing_due_date'));
