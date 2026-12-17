# Handoff: Supplier Evaluation (VMS Release 1)
Written: 17 Dec 2026 · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: changes the user asked for after slice 9 (SPEC Q-41 to Q-45)

## Where we are
Slices 1 to 9 plus the user's changes are live on https://pch-vm-eval-gagarin.vercel.app, behind Vercel Authentication, with REAL data (2026-H1); none is reviewed yet. Approval is off: Finalise (Div. Head, Admin) makes a run final; Admin can void a run. Latest deploy: 2a7c369, READY, migration 0014 applied.

## Done in the last sessions (16-17 Dec)
- Finalise; Data sources (paste another system's key, map fields, preview, save; nightly fetch via Vercel Cron); periods with any dates and a "data loaded" check; void; simpler Runs screen.
- 17 Dec: **saved views** (chip row above the PCH report and the run's supplier lists; personal; `saved_view`, `api/views.ts`, `src/components/saved-views.tsx`); PCH report filters take several values; **MRReg** master data (table, upload template, Master data tab left of Receipts, n8n field names; not scored); **holiday names** from the SKB 3 Menteri 2026/2027; **vendor group codes** SHOW-G01..09 (invented, rule breach) replaced by the SAP group names.
- Tests: 236 pass. Local browser check of saved views and filters passed (1280 px, no errors).

## Not finished
- Nobody has tried the 17 Dec changes on production yet (I cannot open it: Vercel sign-in).
- CRON_SECRET not set in Vercel, so the nightly fetch does nothing yet (account owner sets it).
- MRReg is only stored and shown; its use in scoring waits for Q-43.

## Next steps (in order)
1. User: on production, check Master data (Holidays named, Vendor groups codes = names, MRReg tab) and try saved views as Admin.
2. Owner: answer Q-45 (keep the prototype's estimated lead times, or remove them?) and Q-44 (SAP vendor group codes in the feed), Q-43 (what MRReg is for).
3. Account owner: set CRON_SECRET in Vercel production (or say no to the nightly fetch).
4. DX lead: confirm the two exceptions (pasted data-source keys; Vercel Cron) and the Level.
5. Owner: Q-42 (Price on catch-all codes), Q-41, Q-40, Q-38, OPEN-3, Q-09, Q-13, Q-37, Q-01, OPEN-1, OPEN-2, SPEC 3.2 period change.
6. Reviewers: be named and review the commits on `main` (Level 3 needs two).
7. Slice 10 (feeds) and 11 (H1 2026 recompute, restore test).

## Decisions made (all in `docs/DECISIONS.md`)
- 17 Dec: vendor group code = SAP name until SAP codes arrive; holiday names from the official SKB; personal saved views; multi-select report filters; MRReg as its own data.
- 16 Dec: Finalise; data-source keys pasted and encrypted (exception, DX lead pending); any period dates, limits fixed; void; Vercel Cron nightly fetch (exception, DX lead pending).

## Open questions for the owner
- Q-45 lead times, Q-44 vendor group codes, Q-43 MRReg, Q-42 Price codes; Q-41, Q-40, Q-38, OPEN-3, Q-09, Q-37, Q-34; Q-01, OPEN-1, OPEN-2, Q-02, Q-05, Q-06, Q-11, Q-14, Q-20 to Q-36.
- Should saved views be shareable with the whole team?

## Watch out
- **Lead times in the database are the Excel prototype's estimates** (start date 1 Jan 2025 made up), not agreed ones (Q-45). Master data says so.
- When the SAP supplier feed brings real group codes, suppliers move to new groups: set the Show / Score switches again (Q-44).
- 2027-12-26 holiday name (second Isra Mikraj, 1449 H) taken from setneg.go.id, SKB PDF not read: medium confidence.
- **Production holds REAL data behind Vercel Authentication.** Restore window only 6 hours (Neon free plan). Neon preview copies carry real data.
- Every push to `main` publishes without review (Level 3 needs two reviewers).
- Public repository: never commit the Excel, exports, data files, the name map or screenshots.
- API functions: 10; Vercel Hobby allows 12.
- The 17 Dec build log shows "TS2688: Cannot find type definition file for 'node' / 'vite/client'" per function; the deploy is READY. Older logs were cut off, so whether it is new is not known.
- Local Postgres stops after a container restart: `pg_ctlcluster 16 main start`. Tests wipe TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
