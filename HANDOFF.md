# Handoff: Supplier Evaluation (VMS Release 1)
Written: 15 Dec 2026 · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 8 + redesign, built; NCF dummy data loaded

## Where we are
Slices 1 to 8 are built (slice 6 without the NCF sync) and live on https://pch-vm-eval-gagarin.vercel.app (dummy login until 21 Dec 2026); none is reviewed yet. Home is now a Dashboard of the latest run; "Master data" lists everything loaded with a page per supplier; "Runs and review" has a step bar (Data → Settings → Run → Review → Submit → Approve and lock) that says who acts next. Each supplier has a total, grade and action. The evaluator excludes lines with a reason, marks real price changes, clears flags with a note and submits; the Div. Head checks every exclusion and approves and locks, or sends back. "Switch role (showcase)" in the account menu lets anyone try each role.

## Done this session
- **NCF dummy data now on production:** the Excel's Data_NCF sheet (355 NCFs, masked) sent through the new NCF sync entry (the same entry the NCF platform sync will use; no upload screen). Run **2026-H1 version 3** has all four scores: A17 B46 C31 D12 E10, average 79.1. Resending changes nothing.
- Excel comparison now also covers Quality (115/116 match; the 1 is a SAP return with no NCF, flagged as agreed) and Responsiveness (all suppliers with NCFs match after "incomplete reply = 0"; 59 differ only by the no-NCF rule, SPEC Q-39).
- Faster: screens load on first use (first download 415 kB, was 540); Dashboard needs one request. Live from a US test machine: first page about 2 s, then 0.8 s per page; from Indonesia it should be less (not measured).
- Admin-first testing: on a run, Admin sees "Act as Evaluator / Div. Head (showcase)" to do the next step without signing out.
- Masked copy of the Excel H1 2026 data on production (user's choice; DECISIONS). Compared with the Excel: scope, PO value, Price, total and grade formula 0 mismatches; Delivery differs only by Q-13 and 2 refused receipts (Q-37).
- Q-13 answered by the user: a never-delivered line is not counted (owner to confirm).
- Speed: functions moved to Singapore (sin1). Full run 17.5 s → 3.9 s; pages 0.4-0.8 s from a US test machine.
- Slice 8 (F-08, F-11; REQ-016 to REQ-018, REQ-021): migration 0010; total / grade / action; flag rules applied on each run; exclude / restore, real price change, clear flag, notes; submit (blocked by open hold flags), send back (interim Q-09), approve and lock. Interim rules written as SPEC Q-38.
- Redesign (user request): Dashboard, Master data (`api/master.ts`, 8th API function), grouped role menus, step bar, reasons on greyed-out buttons, instant AND/OR switch.
- Production: deploy e68cf88 READY, 10 migrations; new run 2026-H1 version 2 (draft): 116 in scope, grades A10 B14 C38 D31 E23, average 68.8, same as local.
- Tests: 180 automatic tests pass. Local browser walkthrough (evaluator and Div. Head: exclude, submit, approve dialog, send back) with no errors; production screens load with no errors.

## Not finished
- Nobody has tried slices 1 to 8 on the live link yet; TEST.md rows for slices 3 to 7 and the user rows of slice 8 are still open.
- NCF platform sync not built (needs Q-34): Quality and Responsiveness show n/a, so totals use Delivery and Price only.
- Run 2026-H1 version 1 on production has no totals (made before slice 8); version 2 is the one to use.

## Next steps (in order)
1. User: test the live link as Admin first (Dashboard, Master data, Runs and review → version 3, Settings, Users, Audit), then "Act as Evaluator" (exclude a line, submit) and "Act as Div. Head" (approve and lock, or send back). Then Buyer and Management see the run only once it is locked.
2. Owner: confirm SPEC Q-38 (slice 8 rules), OPEN-3 (grade with few scores), Q-09 (send back), Q-13, Q-37, the masked showcase data, and Q-01 / OPEN-1 / OPEN-2.
3. Reviewers: be named and review the commits on `main` (Level 3 needs two).
4. When Q-34 arrives: build the NCF platform sync. Then slice 9 (reports and PDF scorecard).
5. Account owner: delete the old Neon project `integra-pch-vm`.

## Decisions made (all in `docs/DECISIONS.md`, 15 Dec 2026)
- Masked showcase data on production (breaks section 6 for SHOW codes; until 21 Dec 2026).
- Price change rounded like the Excel; functions in Singapore; Q-13 = not counted.
- Redesign: Dashboard, read-only Master data, role menus, step bar, showcase role switch; AND/OR switch flips at once.
- Slice 8 interim rules = SPEC Q-38 (pending owner).

## Open questions for the owner
- Q-39 Responsiveness with no NCF: 100 (SPEC, WOZ) or n/a (Excel)? 13 grades depend on it.
- Q-38 slice 8 rules; OPEN-3; Q-09 send back; Q-37 receipts returning more than received.
- Q-34 NCF platform API details; Q-01, OPEN-1, OPEN-2, Q-05, Q-06, Q-11, Q-14, Q-20 to Q-36.
- Whether 21 Dec 2026 holds.

## Watch out
- Production holds masked real data (real amounts and item codes remain). Remove or replace it when the showcase ends.
- Production runs unreviewed code with a dummy login: anyone with the link can sign in as any role. Every push of this branch to `main` publishes.
- Public repository: never commit the Excel, SAP or NCF exports, masked files or the name map (they are only in the session scratchpad, which is temporary).
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 8.
- The first page after a quiet spell takes 1-2 s while the function and Neon wake up; a keep-warm ping would exceed Neon's free compute hours, so it was not added.
- The masked files (incl. ncf.json) and the name map live only in the temporary session scratchpad.
- The main screen bundle is 540 kB (build warning); fine for now, split it if pages get slow.
- Tests wipe the database in TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
