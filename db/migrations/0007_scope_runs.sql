-- Slice 4: scope with AND / OR comparison and the out-of-scope list (F-03; REQ-008).
--
-- A PO in another currency than IDR cannot be added to the Rp 50,000,000 scope test until the
-- conversion rule is agreed (SPEC Q-05). Such POs are left out of the PO value and listed as a
-- data issue of the run, so nobody misses them.
alter table data_issue drop constraint data_issue_issue_type_check;
alter table data_issue add constraint data_issue_issue_type_check check (
  issue_type in ('no_grpo', 'unknown_code', 'missing_lead_time', 'unmatched_ncf', 'currency_not_converted'));

-- The run list reads a period's versions newest first; score_run_uk (period_id, version) covers it.
-- The supplier list of a run reads by run; supplier_score_uk (score_run_id, supplier_id) covers it.
