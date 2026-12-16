# Handoff: Supplier Evaluation (VMS Release 1)
Written: 16 Dec 2026 · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 9 Reports, built; then changes the user asked for (SPEC Q-41)

## Where we are
Slices 1 to 9 are live on https://pch-vm-eval-gagarin.vercel.app, behind Vercel Authentication, with REAL data (run 6, 2026-H1); none is reviewed yet. Approve-and-lock is off, settings are one general set, Admin can do everything. Menu: Dashboard, Runs and review (PCH report first tab), Master data (Upload and preview, Receive data (API keys)), Settings (scoring only), Users and roles, Audit trail.

## Done this session
- Production closed (Vercel Authentication), masked showcase ended, real data loaded and 2026-H1 run again (run 6, identical to the masked run supplier by supplier).
- Every list has column filters (several values, "Only" one, from / to ranges, "contains"); master data lists filter in the database (`api/master.ts`, fixed filter list per list). Logic in `src/components/table-filter.ts`.
- No list scrolls sideways: text wraps; `secondary` columns hide under 1280 px. 29 tables measured at 1280 and 1024 px.
- Item names next to item codes (read from item master data, not stored in runs); item median under "vs median".
- "What do these mean?" boxes (results and flags) and "How this dashboard works" (`src/components/legend.tsx`).
- Users and roles, Audit trail back in the main menu; #/settings/users and #/settings/audit redirect.
- API keys tab renamed "Receive data (API keys)", worded from the app's side.
- Price check against the Excel 3_Price: same results line by line; odd prices come from catch-all, service and fixed-asset item codes and the missing UoM (SPEC Q-42).
- Tests: 210 pass.

## Not finished
- Nobody has tried the live link yet; most user rows in TEST.md are open.
- Daily NCF sync job waits for Q-34; it will use an API key, but outside systems cannot reach production while Vercel Authentication is on.

## Next steps (in order)
1. User: try filters, item names and the explanation boxes as Admin.
2. Owner: answer Q-42 (leave catch-all / service / fixed-asset codes out of Price; real UoM from SAP).
3. Owner / DX lead: company login (Q-02), then remove the dummy login and Vercel Authentication.
4. Owner: confirm Q-41, Q-40, Q-38, OPEN-3, Q-09, Q-13, Q-37, Q-01, OPEN-1, OPEN-2. DX lead: Level and API keys.
5. Reviewers: be named and review the commits on `main` (Level 3 needs two).
6. Slice 10 (feeds) when Q-34 arrives; slice 11 (H1 2026 recompute, restore test).
7. Account owner: delete the old Neon project `integra-pch-vm`.

## Decisions made (all in `docs/DECISIONS.md`, 16 Dec 2026)
- Approval off; general settings frozen per run; Admin does everything (owner to confirm).
- API keys: app-issued, hashed, shown once, receive-only (DX lead to confirm).
- Production behind Vercel Authentication; real data loaded.
- Users and Audit in the main menu; filters on every list; no sideways scroll; item names; explanation boxes.

## Open questions for the owner
- Q-42, Q-41, Q-40, Q-38, OPEN-3, Q-09, Q-37, Q-34 NCF API details; Q-01, OPEN-1, OPEN-2, Q-02, Q-05, Q-06, Q-11, Q-14, Q-20 to Q-36.
- Did "API access is for the platform to receive data" mean pulling from the NCF platform with an NCF key? Not built; such a key would live in Vercel env vars.

## Watch out
- **Production holds REAL data behind Vercel Authentication:** only Vercel team members can open it; API-key systems and automated checks are blocked (a bypass secret was used once for the reload and revoked). Restore window is only 6 hours (Neon free plan). New Neon preview copies from production carry real data.
- Commit ac12f23 added 7 test screenshots (masked data only) that stay in the public git history unless rewritten (needs owner's permission).
- With approval off, buyers and management see draft numbers that can still change.
- Every push to `main` publishes to the live platform without review (Level 3 needs two reviewers).
- Public repository: never commit the Excel, exports, data files, the name map or screenshots (save them to the scratchpad).
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 9.
- Local Postgres stops after a container restart: `pg_ctlcluster 16 main start`. Tests wipe TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
