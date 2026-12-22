# Handoff: Supplier Evaluation (VMS Release 1)
Written: 22 Dec 2026 · Branch: claude/modest-fermi-m1dfua · Step: 4-5 (build and test) · Slice: Release 1.1, slices 12-19 all built

## Where we are
All Release 1.1 slices (12-19) are built and their tests pass (264). Production (https://pch-vm-eval-gagarin.vercel.app, REAL data) runs slice 16 (commit ae01221, migration 0017). **Slices 17-19 (commit 187453e) are on the branch and its Vercel preview only** (pch-vm-eval-nh052ds13-gagarin.vercel.app, behind Vercel sign-in, own preview database; migration 0018 applied there). Publishing them to `main` (production) was stopped by a safety check, because 0018 switches the general Delivery formula: it waits for the user's go-ahead. Nothing is reviewed yet.

## Done this session (22 Dec)
- Slice 12-16 (already on production): original records and versions, warnings instead of rejecting rows, cancelled MRReg/GRPO left out, one nightly load in a fixed order, Spreadsheet P1, period/run picker, Evaluation data tab with flags and download.
- Slice 17: Delivery "Due vs actual date". Local: first ETA vs MRReg arrival. Import: first ETD (line, else header) vs P1 departure. 95 % cumulative, days-late bands, no lead time. Every choice is a setting. The old lead-time formula is inactive (old runs keep it). Lead times removed from upload and Master data.
- Slice 18: each formula written out in words (Settings, Formulas), frozen per run.
- Slice 19: Dashboard filters (vendor group, Local/Import), compare with any period, trend, "?" per figure; upload preview groups problems, shows totals to compare with SAP and old vs new values; SAP IDR amount on PO lines; scope setting "Which POs count" (default IDR only).
- Checked on a local copy of the real SAP export (personal columns removed, never committed).

## Not finished
- Production still has slice 16; slices 17-19 need the go-ahead to publish to `main`.
- After publishing: production runs made earlier keep the old Delivery formula; new runs use the new one. 2026-H1 has almost no ETA/ETD in SAP, so its Delivery would be n/a under the new formula.
- No Spreadsheet P1 is loaded, so no Import line can be counted yet.

## Next steps (in order)
1. User: say yes or no to publishing commit 187453e to `main` (production). Then check that the build log says "Applied 1 migration(s): 0018".
2. User/owner: on the Settings, Scope card, choose "Which POs count". With "IDR only", 0 of 43 Import suppliers reach scope (Nov-Dec 2026 copy); with "All POs", 8 do (Q-05).
3. Owner: confirm the interim Delivery choices Q-46, Q-47, Q-50 and the formula approach Q-51 (docs/DECISIONS.md, 22 Dec rows).
4. Load a real Spreadsheet P1 and confirm its columns (Q-48).
5. Second Claude session reviews against CLAUDE.md; a named reviewer approves (two for Level 3).

## Decisions made (all in docs/DECISIONS.md)
- Delivery default for "not come by the run date, past due" = not counted (a missing feed must not cost points).
- Formulas editable = chosen formula + its settings + its text, frozen per run; no free-text formula editor.
- Scope can count non-IDR POs at SAP's IDR amount; default unchanged until the owner chooses.
- Dashboard trend: at most 6 periods, computed per request.

## Open questions for the owner
- Q-05 (which POs count), Q-46, Q-47, Q-48, Q-50, Q-51, Q-52, Q-53 (SPEC section 7).
- How SAP spells a cancelled MRReg/GRPO status (the app accepts the common spellings).
- The SAP export has no line total in the PO currency, only the IDR amount.

## Watch out
- The build log shows TS2688 warnings (type files); harmless, the build passes.
- CRON_SECRET is not set in Vercel production, so the nightly fetch does nothing yet.
- Price compares IDR lines only, so Import suppliers have no Price score.
- Keep real exports, the name map and screenshots out of the (public) repository.

## Uncommitted work
- none

## Links
- Production: https://pch-vm-eval-gagarin.vercel.app · Preview of 187453e: https://pch-vm-eval-nh052ds13-gagarin.vercel.app · No pull request (user's choice)
