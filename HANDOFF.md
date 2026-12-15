# Handoff: Supplier Evaluation (VMS Release 1)
Written: 15 Dec 2026, 02:30 UTC · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 3, settings and flag rules

## Where we are
Slices 1, 2 and 3 are built and live on production (dummy login until 21 Dec 2026); none is reviewed yet. In the new "Settings" screen, the evaluator creates a period and works on its draft settings:
- weights, grades, scoring tables, scope, price and calendar;
- the formula for each score;
- vendor-group Show / Score switches;
- flag rules.
The Div. Head approves the draft. Approved settings are read-only, and "New draft from this" starts a copy. Every role can read Settings.

## Done this session
- Production on the new Neon project `pch-vm-eval`, with the dummy login; `AUTH_SECRET` was generated and stored by the session (exception in DECISIONS).
- Slice 3 (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023):
  - migration 0006: one draft per period; approval fields; the database refuses any change to approved settings; six built-in formulas;
  - defaults from SPEC 3.3 to 3.7. Grade bands, working week and Price formula stay empty and block approval until the owner decides;
  - each new period gets the rule "SAP return with no NCF" and copies the latest approved settings;
  - flag rules: listed suppliers / items / vendor groups, price change, Delivery or Quality below x, SAP return with no NCF. "Preview matches" counts the PO lines a listed rule catches and names codes that are not loaded yet;
  - every change goes to the audit trail with before and after;
  - snapshot function for runs (slice 4 uses it).
- Tests: 118 automatic tests pass. A local browser walkthrough passed 18 of 18 checks (evaluator edits, Div. Head approves, buyer reads only, audit).

## Not finished
- Slice 3 "done when" checks only take full effect once runs exist (slices 4, 7, 8); see `docs/TEST.md` notes.
- No person has tried slices 1 to 3 on the live link yet.

## Next steps (in order)
1. Owner or Kelvin: on https://pch-vm-eval-gagarin.vercel.app sign in as evaluator, open Settings, create 2027-H1, fill grade bands, working week and Price formula with the agreed values, then approve as Div. Head. Tick slice 3 rows in `docs/TEST.md`.
2. Owner: answer Q-01 (grade bands), OPEN-1 (Price formula), OPEN-2 (working week), Q-26 to Q-29; then Q-20 to Q-25.
3. Reviewers: review the commits on `main` (pull request 1 shows "merged" without review).
4. Account owner: delete the old Neon project `integra-pch-vm`; decide on Neon's automatic preview branches.
5. Build slice 4: scope with AND / OR comparison and out-of-scope list (uses `buildSnapshot` in `api/_lib/settings/store.ts`).

## Decisions made (all in `docs/DECISIONS.md`, 15 Dec 2026)
- Settings approval flow: one draft per period; the Div. Head approves; approved settings are locked (pending owner, Q-26).
- Undecided values stay empty and block approval; no guessed defaults.
- Formulas come only from migrations; Price is not pre-selected (OPEN-1).
- Flag rules store master-data codes as text; unknown codes are accepted with a warning.

## Open questions for the owner
- Q-26: the approval flow, and whether Admin should edit settings.
- Q-27: flag rule details (target per condition, price base, which score).
- Q-28: Show off with Score on.
- Q-29: default points and tables to match the Excel prototype.
- Still open: Q-01, OPEN-1, OPEN-2, Q-02 (company login), Q-17, Q-20 to Q-25, and whether 21 Dec 2026 holds.

## Watch out
- Production runs unreviewed code with a dummy login: anyone with the link can sign in as Admin. Made-up data only. Every push of this branch to `main` publishes to production.
- The repository is public: never commit the Excel prototype, SAP or NCF exports, or any real data file.
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 6.
- Tests wipe the database in TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
