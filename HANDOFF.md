# Handoff: Supplier Evaluation (VMS Release 1)
Written: 16 Dec 2026 · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 9 Reports, built

## Where we are
Slices 1 to 9 are built and live on https://pch-vm-eval-gagarin.vercel.app (dummy login until 21 Dec 2026); none is reviewed yet. NCF data reaches the app through the NCF sync entry (dummy NCFs from the Excel are loaded). A new "Reports" menu has the PCH report (ranked, filters, "Download for Excel") and a scorecard per supplier (period before, receipts behind each Delivery line, "Download PDF"). Use run **2026-H1 version 4** on production: it is the first run that keeps receipts per Delivery line.

## Done this session
- **Slice 9 (F-09; REQ-019, REQ-020):** PCH report API (`GET /api/runs?run=ID&report=pch`), Reports screen, scorecard under `#/reports/<run>/supplier/<id>` (read only), period before on the scorecard, receipts stored with each Delivery line, print-to-PDF A4 layout, CSV for Excel. Interim rules written as SPEC Q-40.
- ASIATECH check passes on the masked copy: Local; top item = the "392 NS D2" glue item code, 48.96% of its PO value.
- Production: deploy 5449758 READY; new run 2026-H1 version 4 (draft): 116 in scope, A17 B46 C31 D12 E10, same report as local (0 differences). Report 0.6 s (API), screen 3.5 s cold from a US test machine; no browser errors.
- Earlier this session: NCF sync entry plus 355 masked dummy NCFs; incomplete reply = 0; faster screens; "Act as Evaluator / Div. Head" on runs; Q-39 answered (no NCF → 100).
- Tests: 190 automatic tests pass (new `tests/reports.test.ts`). Local browser walk as Admin and Buyer: report, filters, CSV, scorecard, receipts, PDF.

## Not finished
- Nobody has tried slices 1 to 9 on the live link yet; most user rows in TEST.md are open.
- Production has no approved run, so Buyer and Management see "No report yet" until the Div. Head approves one (try: Admin → Runs and review → version 4 → Act as Evaluator → Submit → Act as Div. Head → Approve).
- The "period before" can only be seen with two periods of data; the showcase has H1 2026 only.
- Daily NCF sync job waits for Q-34.

## Next steps (in order)
1. User: test as Admin: Reports → version 4, filters, "Download for Excel", open a supplier, open a Delivery line, "Download PDF". Then approve version 4 (via Act as) and check Reports as Buyer and Management.
2. Owner: confirm SPEC Q-40 (report rules), Q-38 (slice 8), OPEN-3, Q-09, Q-13, Q-37, the masked showcase data, Q-01 / OPEN-1 / OPEN-2.
3. Reviewers: be named and review the commits on `main` (Level 3 needs two).
4. Slice 10 (read-only feeds) when Q-34 (NCF API) and the feed details arrive; slice 11 (H1 2026 recompute, restore test).
5. Account owner: delete the old Neon project `integra-pch-vm`.

## Decisions made (all in `docs/DECISIONS.md`)
- PDF = browser print window ("Save as PDF"), no library; the page lays itself out at A4 width first; charts no longer animate.
- Excel = CSV (semicolons, decimal commas), no .xlsx library.
- New Reports menu for every role; viewers see locked runs only; reviewing stays under Runs and review.
- Receipts kept with each Delivery line in the run (a locked scorecard never changes).
- Q-39: no NCF → Responsiveness 100 (user, 15 Dec 2026; owner to confirm).

## Open questions for the owner
- Q-40 report rules; Q-38; OPEN-3; Q-09; Q-37; Q-34 NCF API details; Q-01, OPEN-1, OPEN-2, Q-05, Q-06, Q-11, Q-14, Q-20 to Q-36.
- Whether 21 Dec 2026 holds.

## Watch out
- Production holds masked real data (real amounts and item codes remain). Remove or replace it when the showcase ends.
- Production runs unreviewed code with a dummy login: anyone with the link can sign in as any role. Every push of this branch to `main` publishes.
- Public repository: never commit the Excel, SAP or NCF exports, masked files or the name map (they are only in the temporary session scratchpad).
- Runs made before 16 Dec (versions 1 to 3) show "made before receipts were kept" when a Delivery line is opened.
- PDF has the summary, scores, flags, notes and charts, not the line tables (they are in the app).
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 8.
- First page after a quiet spell takes 1-2 s (function and Neon wake up); no keep-warm (Neon free compute hours).
- Tests wipe the database in TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
