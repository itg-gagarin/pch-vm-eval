# Test log: Supplier Evaluation (VMS Release 1)
Test on the preview link, with made-up data only. Exception pending: the H1 2026 recompute checks use real SAP data (see `docs/DECISIONS.md`).

Checks are copied from `docs/SPEC.md` section 5. Expected results marked "WOZ" were confirmed by users in the FD section 9 demos (Dec 2026).

| Slice | Check (from SPEC.md) | Result (pass/fail) | Tested by | Date | Notes |
|---|---|---|---|---|---|
| 1 | A buyer cannot open the upload screen or call the upload API | | | | Automatic tests pass (uploads, screens). Local browser check passes (slice 2) |
| 1 | A buyer or management viewer sees only locked runs | | | | Rule built and tested; runs appear in slice 4, check again then |
| 1 | Every save writes an audit entry with user, time, before and after | | | | Automatic test passes (users). Try on preview: Admin changes a role, then Audit trail → Before / after |
| 2 | A file with a missing column is rejected in the preview, with the column named | | | | WOZ S2 (17 Dec, planned). Automatic test and local browser check pass. Try: PO lines file without `doc_status` → "File rejected", "Missing column: doc_status" |
| 2 | Rows with an unknown vendor code or a bad date are listed and not saved | | | | Automatic test and local browser check pass. Try: a PO line with vendor `NOPE-1` and one dated 31/02/2026 → both listed with their row number; Save keeps the others only | |
| 2 | Loading the same PO file twice changes nothing | | | | Automatic test (row count, values and update times identical) and local browser check pass. Try: preview the same file again → PO lines all "Unchanged" | |
| 2 | Every upload appears in the upload log | | | | Automatic test and local browser check pass: saved, rejected, discarded and open previews all listed, with their row errors | |
| 3 | Changing draft settings does not change a locked run | | | | WOZ S2 (17 Dec, planned). Built so far: approved settings cannot change (app and database refuse it; automatic test), a run copies them as a snapshot (automatic test). Locked runs arrive in slice 8; check again then. Try: approve, then New draft from this, change a weight → the approved version still shows the old value |
| 3 | Score off for a vendor group removes it from scoring; Show keeps it in lists | | | | WOZ: accepted with changes. Switches built, saved and audited (automatic test, local browser check). Their effect on scoring arrives with runs (slice 4); check again then |
| 3 | A "listed supplier" flag rule marks that supplier's lines | | | | WOZ S2 (17 Dec, planned). Rule saved; Preview matches shows how many PO lines of the period it catches and which codes are not loaded (automatic test, local browser check). Flags on lines arrive with runs (slices 7 and 8) |
| 4 | H1 2026, all groups: AND = 119 suppliers (73.1%); OR = 254 (97.6%) | | | | WOZ: accepted with changes. Cannot be checked yet: needs the real H1 2026 data (Q-11; the repository is public, so never in tests). Rules tested on made-up data (exact limits, switched-off tests, Score off, cancelled and USD POs, PO before the period). If the numbers differ, check Q-05 (currency) and Q-06 (date basis) first |
| 4 | The comparison lists the suppliers only OR adds | | | | Automatic test and local browser check pass. Try: Runs and scope → Run → tab "Only OR adds" |
| 4 | Every out-of-scope supplier has a reason | | | | Automatic test (AND and OR) and local browser check pass (231 rows, all with a reason; Download for Excel works) |
| 5 | ASIATECH: line with no GRPO not counted; Delivery = 13 of 14 = 92.9 | | | | WOZ: accepted with changes. Made-up twin passes (automatic test: 13 of 14 = 92.9, line without GRPO "not counted yet"). The real ASIATECH check needs H1 2026 data (Q-11). Try: Runs and scope → click a supplier → Delivery lines |
| 5 | 94% of qty by the due date fails; 95% passes | | | | Automatic test passes (also 95% of 7 = 6.65) |
| 5 | A 16-day lead-time estimate is rounded up to 21 | | | | Automatic tests pass (rule and in a run: item median 16 → 21). Drill-down shows the estimates used |
| 6 | ASIATECH Quality = 50 | | | | WOZ: accepted. Made-up twin passes (automatic test: glue 450 returned of 1,900 received = 23.68% on 9 of 14 POs, supplier rate 15.23% → 50). The real check needs H1 2026 data and the NCF sync (Q-11, Q-34) |
| 6 | KOHLER (on GRPO, no NCF): Quality 100, Responsiveness 100 | | | | WOZ: accepted. Automatic test passes (made-up twin) |
| 6 | No GRPO in period: Quality and Responsiveness n/a | | | | Automatic test passes |
| 6 | A VOID NCF changes nothing | | | | Automatic test passes |
| 6 | Replies in 2 / 4 / 7 working days give 3 / 2 / 1 points; no reply after more than 7 working days gives 0; an NCF still open at period end within 7 working days is not scored yet | | | | Automatic tests pass (5 of 9 points; Responsiveness 55.6). Try: Runs and scope → click a supplier → Responsiveness tab |
| 6 | Until the NCF sync has loaded data, Quality and Responsiveness show n/a "NCF data not loaded yet" and the run lists a data issue | | | | Automatic test passes. This is what production shows today |
| 7 | Exactly +20% from the median is standard; 20.01% goes to the review list | | | | WOZ: accepted with changes. Automatic tests pass (±20% standard, ±20.01% non-standard; review list API). Try: Runs and scope → Non-standard prices |
| 7 | Same-month lines never use each other as the base | | | | WOZ: accepted with changes. Automatic test passes (3 February lines get no base; March lines use the February average) |
| 7 | Item with 5 standard purchases not scored; 6 scored | | | | Automatic test passes (counted over all suppliers; a non-standard line does not count) |
| 7 | Base = nearest earlier month up to 6 back; allowance 0.5% a month; points 0 / 1 / 2; the chosen Price formula is used | | | | Automatic tests pass (3 months back → 1.5%; 7 months back → no base; 50 vs 75 for the two formulas). Try: click a supplier → Price tab |
| 7 | H1 2026 reference: 1,411 non-standard lines, Price average 41.3, 84 of 119 below 60 | | | | Needs the real H1 2026 data (Q-11) and the Excel median window (Q-14, Q-36) |
| 8 | Total with Responsiveness n/a uses the other weights only | pass (automated) | Claude | 15 Dec 2026 | tests/review.test.ts: 81.1111. H1 2026 total and grade against the Excel scores: 0 mismatches over 116 suppliers |
| 8 | A locked run cannot be edited; a re-run creates version 2 | pass (automated) | Claude | 15 Dec 2026 | tests/review.test.ts |
| 8 | Div. Head sees every exclusion and reason before approving | pass (automated + local browser) | Claude | 15 Dec 2026 | Approval refused if the exclusion count changed; dialog lists each exclusion with reason, who and when. Users to test on the link |
| 8 | Jan-Jun 2027 trial round: grade E shows "improvement letter" | pass (automated) | Claude | 15 Dec 2026 | tests/review.test.ts |
| 8 | Excluding a line recomputes the supplier's score, total and grade; restoring undoes it | pass (automated + local browser) | Claude | 15 Dec 2026 | VA: 79.5 C → 95.5 A → back |
| 8 | An open "hold from scoring" flag blocks Submit; clearing it with a note gives the total back | pass (automated) | Claude | 15 Dec 2026 | |
| 8 | Send back returns a submitted run to draft with a note (interim, Q-09) | pass (automated + local browser) | Claude | 15 Dec 2026 | |
| 8 | Each role sees only its menus; the step bar says who acts next; greyed buttons say why | pass (local browser) | Claude | 15 Dec 2026 | Evaluator and Div. Head walked through. Users to test on the link |
| 8 | AND / OR switch on a draft run answers in under a second | pass (local browser) | Claude | 15 Dec 2026 | 0.16 s locally; production to check |
| 8 | Master data lists page and search on the server; a supplier profile shows POs, receipts, lead times and scores by run | pass (local browser) | Claude | 15 Dec 2026 | |
| 9 | ASIATECH on the PCH report: Local; top item glue 392 NS D2 at 49% | pass (masked copy, local) | Claude | 16 Dec 2026 | Local; top item = the 392 NS D2 glue item code at 48.96% of its PO value. Masked: check by item code, names are masked. Automatic twin: tests/reports.test.ts (75%, cancelled and USD lines left out) |
| 9 | PCH report ranks in-scope suppliers by total (ties by PO value); filters by vendor group, Local / Import, grade | pass (automated + local browser) | Claude | 16 Dec 2026 | 116 suppliers, order checked; Import filter 14 rows |
| 9 | Each score drills down to its PO, GRPO and NCF lines | pass (automated + local browser) | Claude | 16 Dec 2026 | Delivery: open a PO line for its receipts (GRPO lines, kept with the run). Runs made before 16 Dec show "made before receipts were kept": re-run |
| 9 | Scorecard shows the period before (locked version first) | pass (automated) | Claude | 16 Dec 2026 | Showcase has one period only, so it shows "No earlier run" |
| 9 | Scorecard downloads as PDF; PCH report exports to Excel | pass (local browser) | Claude | 16 Dec 2026 | PDF: 2 A4 pages (summary, scores, flags, notes, charts; no line tables). Excel: CSV, keeps the filters. Users to try in their own browser |
| 9 | Buyers and management see Reports with locked runs only; no review buttons | pass (automated + local browser) | Claude | 16 Dec 2026 | A draft run's report answers "This run does not exist" to a buyer |
| 10 | Daily NCF sync loads new NCFs; a second run changes nothing | partly: entry built (automated + 355 dummy NCFs: second send 0 changed) | Claude | 15 Dec 2026 | The daily job waits for Q-34 |
| 10 | A change in the Delivery Google Sheet appears after the next sync | | | | |
| 10 | n8n batch without a valid API key is refused; a valid one lands in the upload tables | | | | |
| 9+ | Settings are general: no period or version picker, edits save in place, a run copies them and the copy can never change (database refuses) | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/settings.test.ts, tests/runs.test.ts |
| 9+ | New period from Runs and review; Run works for any period (no approval needed) | pass (local browser) | Claude | 16 Dec 2026 | Suggests the half-year after the latest |
| 9+ | API key: made by Admin, shown once; it can send uploads, cannot read runs (403); a wrong or revoked key gets 401 | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/keys.test.ts |
| 9+ | Admin opens every page and does every action | pass (automated) | Claude | 16 Dec 2026 | tests/permissions.test.ts |
| 9+ | No table scrolls sideways at a 1280-pixel screen: PCH report, in-scope list, master data lists, upload log, users, audit trail, API keys | pass (local browser) | Claude | 16 Dec 2026 | Measured table width = box width |
| 9+ | Column filters: several ticks = any of them, "Only" = one, ranges include both ends, filters on different columns apply together, Clear filters resets | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/table-filter.test.ts; In scope 116 → 63 (grades A, B) → 43 (+ Review: Non-standard prices) → 116 |
| 9+ | Master data filters run in the database; unknown filter names and bad values refused (400); values only as parameters | pass (automated) | Claude | 16 Dec 2026 | tests/master.test.ts |
| 9+ | No table scrolls sideways at 1280 and at 1024 pixels (29 tables: runs, scorecard, reports, master data, profile, upload, users, audit, API keys, Dashboard) | pass (local browser) | Claude | 16 Dec 2026 | Measured table width = box width |
| 9+ | Users and roles and Audit trail in the main menu; #/settings/users and #/settings/audit open them | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/screens.test.ts |
| 9+ | Delete a period: Admin only, type the code, its runs go too (soft delete, audited), refused with a locked run | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/periods.test.ts |
| 9+ | Finalise: Div. Head or Admin makes a draft run final in one step; evaluator and API keys refused; refused with an open hold flag; a final run cannot be changed; audited | pass (automated) | Claude | 16 Dec 2026 | tests/periods.test.ts, tests/review.test.ts |
| 9+ | Data sources: Admin only (evaluator and API keys refused); key stored encrypted, never in any answer, log or audit entry, even when the other system echoes it; only public https addresses, no redirects; fetch shows fields and records; mapping (fields or fixed values) → preview with the upload checks → save; save refused if the feed changed; required column unmapped → rejected; secret changed → "paste the key again"; delete wipes the key | pass (automated + local browser with a mock feed, 1280 and 1024 px, no sideways scroll) | Claude | 16 Dec 2026 | tests/sources.test.ts. Not tried against the real n8n address (its key never goes into chat or tests): the Admin tries it on production |
| 9+ | Period with any dates: free name, first/last day, half-year names fill their dates, refused when the last day is before the first or the date does not exist, duplicate names refused, sorted by first day | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/periods.test.ts, tests/schema.test.ts |
| 9+ | Coverage: the Runs screen shows POs / receipts / NCFs loaded for the chosen period's dates and warns when no PO is loaded (2026-H2 on the masked copy: 0 POs, 1,119 receipts) | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/periods.test.ts |
| 9+ | Void: Admin only, reason required; database refuses any other change to a final run and refuses an un-void; voided run leaves lists; period deletable afterwards; audited | pass (automated + local browser) | Claude | 16 Dec 2026 | tests/periods.test.ts |
| 9+ | Nightly fetch: refused without CRON_SECRET (503) or with a wrong one (401); loads every mapping that passed a preview, in load order, in the Admin's name; stops when that person is no longer Admin; "Load all mapped now" by hand | pass (automated + local browser with a mock feed) | Claude | 16 Dec 2026 | tests/sources.test.ts. Not yet seen running on Vercel: check the upload log the morning after CRON_SECRET is set |
| 10 | Every sync appears in the sync log | partly (each batch is in the upload log as "NCF platform") | Claude | 15 Dec 2026 | |
| 11 | H1 2026 recompute: 0 mismatches against the Excel prototype | not yet (masked copy, 15 Dec 2026): scope, PO value, Price 0 mismatches; Quality 1 (Q-39, flagged); Responsiveness 59, all the no-NCF rule (Q-39, answered: keep 100, accepted difference); Delivery: Q-13 and Q-37 | Claude | 15 Dec 2026 | PRD deliverable 2 |
| 11 | Database restore test passes | | | | Level 3 |

UAT exit (FD section 14): no open Critical or High defect, pass rate at least 95%, Medium only with an approved workaround.
