-- User decision 22 Dec 2026 (SPEC Q-05): every PO counts in the PO value for the scope test, a PO in
-- another currency converted at the rates Purchasing sets in Settings (scope.poValue.currency =
-- "own_rate", parameters.currencyRates). A currency without a rate falls back to SAP's IDR amount.
-- Only the general settings (the draft set without a period) change: runs keep their frozen copy.
-- No rate is filled in here: the rates are Purchasing's to set.
update setting_set
   set parameters = jsonb_set(
         case when parameters ? 'currencyRates' then parameters else parameters || '{"currencyRates": []}'::jsonb end,
         '{scope,poValue,currency}', '"own_rate"', true),
       updated_at = now(), updated_by = 'migration 0019'
 where period_id is null and status = 'draft' and deleted_at is null
   and parameters #> '{scope,poValue}' is not null;
