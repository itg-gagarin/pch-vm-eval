-- Slice 6: Quality and Responsiveness from NCF (F-05, F-06; REQ-011, REQ-012).
-- NCF records come only from the NCF platform API (no upload; user, 15 Dec 2026). Until the sync
-- has delivered anything, a run says so with this data issue instead of scoring 100.
alter table data_issue drop constraint data_issue_issue_type_check;
alter table data_issue add constraint data_issue_issue_type_check check (
  issue_type in ('no_grpo', 'unknown_code', 'missing_lead_time', 'unmatched_ncf', 'currency_not_converted', 'ncf_not_loaded'));
