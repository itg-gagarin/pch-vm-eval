# Handoff: Supplier Evaluation (VMS Release 1)
Written: 15 Dec 2026, 11:20 UTC · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 7, Price (built) + design refresh

## Where we are
Slices 1 to 7 are built (slice 6 without the NCF sync) and live on production (dummy login until 21 Dec 2026); none is reviewed yet. New in slice 4: "Runs and scope" (evaluator runs; Div. Head and Admin read) shows the suppliers in scope under AND and under OR side by side, the suppliers only OR adds, the out-of-scope list with a reason per supplier (downloadable for Excel), and data issues. New in slice 5: a Delivery score per supplier; click a supplier to see each PO line's due date, lead time (agreed or estimated) and result; a "Not counted yet" tab. New in slice 6: Quality and Responsiveness columns and drill-down tabs (NCF-returned items; NCF replies with working days and points). On production they show n/a "NCF data not loaded yet" until the NCF platform sync exists. New in slice 7: Price score and the "Non-standard prices" review list (download for Excel). Design refresh: the look follows the user's reference screen; each supplier has its own page with coloured score tiles, flags, charts and every line. In the new "Settings" screen, the evaluator creates a period and works on its draft settings:
- weights, grades, scoring tables, scope, price and calendar;
- the formula for each score;
- vendor-group Show / Score switches;
- flag rules.
The Div. Head approves the draft. Approved settings are read-only, and "New draft from this" starts a copy. Every role can read Settings.

## Done this session
- **Masked showcase data (user's choice, DECISIONS):** production now holds the Excel prototype's H1 2026 data with supplier names, vendor codes, group codes and item descriptions masked ("Showcase Supplier 0001", SHOW-0001). Loaded through the Upload API; period 2026-H1 approved with the Excel's parameters; run 2026-H1 version 1 (116 in scope under AND, 239 under OR). Quality and Responsiveness n/a (no NCF). Masked files, name map and scripts are in the session scratchpad only, never in the repository.
- **Comparison with the Excel (test oracle), H1 2026:** scope, PO value, supplier lists and Price: 0 mismatches. Delivery: 37 suppliers differ, 35 explained by Q-13 (the Excel counts never-delivered lines as failed), the rest by 2 refused receipts (Q-37). Quality/Responsiveness not compared (need NCF).
- Price fix: change rounded like the Excel (ROUND(change, 6)); before, equal prices could score "cheaper" through rounding noise.
- Production on the new Neon project `pch-vm-eval`, with the dummy login; `AUTH_SECRET` was generated and stored by the session (exception in DECISIONS).
- Slice 3 (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023):
  - migration 0006: one draft per period; approval fields; the database refuses any change to approved settings; six built-in formulas;
  - defaults from SPEC 3.3 to 3.7. Grade bands, working week and Price formula stay empty and block approval until the owner decides;
  - each new period gets the rule "SAP return with no NCF" and copies the latest approved settings;
  - flag rules: listed suppliers / items / vendor groups, price change, Delivery or Quality below x, SAP return with no NCF. "Preview matches" counts the PO lines a listed rule catches and names codes that are not loaded yet;
  - every change goes to the audit trail with before and after;
  - snapshot function for runs (slice 4 uses it).
- Slice 4 (F-03; REQ-008): migration 0007; each run is a new version per period using the latest approved settings (copied into the run); AND / OR can be flipped on a draft run only; viewers see locked runs only; non-IDR POs are listed as data issues (Q-05).
- Slice 5 (F-04; REQ-010): Delivery from due dates, agreed or estimated lead times (estimates from receipts before the period), 95% rule, "not counted yet" lines, data issues for lines with no due date. No migration.
- Slice 6 (F-05, F-06; REQ-011, REQ-012): migration 0008 (new data issue "NCF not loaded"); Quality from returned ÷ (GRPO + returned), weighed by POs; Responsiveness from working days to reply (holidays excluded); VOID NCFs ignored; open NCFs not scored until 7 working days pass. Tested on made-up NCFs only.
- Slice 7 (F-07; REQ-013 to REQ-015): migration 0009 (line status "not scored"); ±20% from the item median → review list; more than 5 standard purchases; base = nearest earlier month up to 6 back; allowance 0.5%/month; both Price formulas built. Full-size local run 1.3 s.
- Design refresh (user request): theme from the reference screen; table rules (frozen header, 10/20/50 pages, sort, search) on every long list; supplier page #/runs/<run>/supplier/<supplier>; Recharts added via shadcn chart (lazy-loaded).
- Tests: 168 automatic tests pass (156 before slice 7). Local browser checks: slice 3 18/18, slice 4 11/11, slice 5 4/4, slice 6 5/5. Production deploy c9c0ebf READY, 8 migrations applied. Full-size local run (15,800 PO lines): 0.5 s.

## Not finished
- Slice 3 "done when" checks only take full effect once scores and locking exist (slices 7, 8); see `docs/TEST.md` notes.
- Slice 4 and 5 references (H1 2026: AND 119 / OR 254; ASIATECH 92.9) cannot be checked without the real data (Q-11).
- Run time on Neon not measured yet (only locally).
- Slice 6: the NCF platform API sync is not built (needs Q-34). Until then Quality and Responsiveness are n/a on real data. Working days follow the working week chosen in the approved settings (OPEN-2 still open).
- No person has tried slices 1 to 3 on the live link yet.

## Next steps (in order)
0a. Owner: decide Q-13 (count never-delivered lines as late, as the Excel does?) and Q-37; confirm the masked showcase data (DECISIONS).
0. Owner: review the new look and the supplier page on the live link; say if the font should change (kept Geist).
1. Owner or Kelvin: on https://pch-vm-eval-gagarin.vercel.app sign in as evaluator, open Settings, create 2027-H1, fill grade bands, working week and Price formula with the agreed values, then approve as Div. Head. Load made-up files (Upload), then Runs and scope → Run. Tick slice 3 to 5 rows in `docs/TEST.md`.
2. Owner: answer Q-01 (grade bands), OPEN-1 (Price formula), OPEN-2 (working week), Q-26 to Q-33, Q-05 (currency), Q-06 (period dates); then Q-20 to Q-25.
3. Reviewers: review the commits on `main` (pull request 1 shows "merged" without review).
4. Account owner: delete the old Neon project `integra-pch-vm`; decide on Neon's automatic preview branches.
5. Build slice 8 (total, grade, exclusions incl. real-price-change flags, submit, approve, lock). When Q-34 arrives: build the NCF platform sync (daily GitHub Actions job or Vercel function; key in Vercel / GitHub secrets only; log in sync_log). 

## Decisions made (all in `docs/DECISIONS.md`, 15 Dec 2026)
- Settings approval flow: one draft per period; the Div. Head approves; approved settings are locked (pending owner, Q-26).
- Undecided values stay empty and block approval; no guessed defaults.
- Formulas come only from migrations; Price is not pre-selected (OPEN-1).
- Flag rules store master-data codes as text; unknown codes are accepted with a warning.
- Scope: PO date / GRPO date, cancelled POs out, IDR only (others listed as data issues); each run a new version (pending owner).
- Quality and Responsiveness: NCF by sent date, received = GRPO + returned, no reply 0 after 7 working days; n/a (never 100) until NCF data is loaded (pending owner, Q-35).
- Delivery: due-date period basis, header Closed, good qty = received − returned, estimates from receipts before the period (pending owner, Q-33).

## Open questions for the owner
- Q-26: the approval flow, and whether Admin should edit settings.
- Q-27: flag rule details (target per condition, price base, which score).
- Q-28: Show off with Score on.
- Q-29: default points and tables to match the Excel prototype.
- Q-34 NCF platform API details (documentation or a sample response, address, sign-in, paging, status values).
- Q-33 Delivery; Q-35 Quality and Responsiveness; Q-36 Price (median window, IDR only, plain average); OPEN-1 (stable prices score 50 under the default formula, visible on the dev data).
- Q-30 draft re-runs; Q-31 coverage base and default AND; Q-32 out-of-scope list as Run tabs, CSV download.
- Still open: Q-01, OPEN-1, OPEN-2, Q-02 (company login), Q-17, Q-20 to Q-25, and whether 21 Dec 2026 holds.

## Watch out
- Production run on the full H1 2026 data takes about 17.5 s (local 1.3 s): close to free-plan function limits; slice 8 adds work to the run.
- Production now holds masked real data: real amounts and item codes remain. Remove or replace it when the showcase ends (21 Dec 2026).
- Production runs unreviewed code with a dummy login: anyone with the link can sign in as Admin. Every push of this branch to `main` publishes to production.
- The repository is public: never commit the Excel prototype, SAP or NCF exports, or any real data file.
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 7.
- Local dev database holds 4 made-up NCFs (NCF-T-001 to 004, created_by system:ncf-test) for the slice 6 check; local only.
- Tests wipe the database in TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
