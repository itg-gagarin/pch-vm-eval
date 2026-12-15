-- Slice 7: Price score (F-07; REQ-013 to REQ-015).
-- A Price line can be left out of the score for good, not "yet": the item has 5 or fewer
-- standard purchases in the period, there is no base price in the 6 months before, or the line
-- has no quantity or value. Those lines get the new status 'not_scored', with the reason in detail.
alter table line_result drop constraint line_result_status_check;
alter table line_result add constraint line_result_status_check check (
  status in ('counted', 'not_counted_yet', 'not_scored', 'non_standard', 'excluded', 'held'));
