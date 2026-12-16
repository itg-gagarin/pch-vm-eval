# Handoff: Supplier Evaluation (VMS Release 1)
Written: 16 Dec 2026 · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 9 Reports, built; then a reorganisation the user asked for (SPEC Q-41)

## Where we are
Slices 1 to 9 are live on https://pch-vm-eval-gagarin.vercel.app (dummy login until 21 Dec 2026); none is reviewed yet. At the user's request the approve-and-lock step is switched off, settings are one general set, Admin can do everything, and systems can send data with an API key. Menu: Dashboard, Runs and review (PCH report is its first tab), Master data (with Upload and preview, and API access), Settings (left menu: scoring, then Users and roles, Audit trail).

## Done this session
- Slice 9 Reports (SPEC Q-40): PCH report, scorecard with period before and receipts, PDF, CSV for Excel.
- Approval flow off (`APPROVAL_FLOW` in `api/_lib/permissions.ts`): no step bar or Submit / Approve; every reader sees every run. API actions and lock triggers kept.
- General settings (migration 0011): one set, edited in place; a run freezes a copy (`freezeForRun`). Production's general set was copied from the approved 2026-H1 set: nothing missing.
- Admin has every permission, plus `keys.manage`.
- API keys (`api/keys.ts`, Master data → API access): shown once, stored as a SHA-256 fingerprint, send-only (uploads, NCF sync), revocable. Sent as `Authorization: Bearer <key>` to `POST /api/uploads`.
- Runs and review: New period button and dialog; PCH report tab.
- One pill-tab style (`src/components/pill-tabs.tsx`); wide tables merge columns and fit 1280 px (measured).
- Tests: 195 pass. Local browser walk (Admin, Buyer) and production read-only check pass, no browser errors.

## Not finished
- Real data loaded on production after it was closed (DECISIONS, 16 Dec): run 6 matches the masked run supplier by supplier.
- Nobody has tried the live link yet; most user rows in TEST.md are open.
- Daily NCF sync job waits for Q-34; it will use an API key.

## Next steps (in order)
1. User: try the new layout as Admin: Runs and review (PCH report tab, New period), Settings menu, Master data → Upload and preview / API access.
2. Owner / DX lead: company login (Q-02) so colleagues can open the app; then remove the dummy login.
3. Owner: confirm SPEC Q-41 (approval off, general settings, Admin all), Q-40, Q-38, OPEN-3, Q-09, Q-13, Q-37, Q-01, OPEN-1, OPEN-2. DX lead: confirm the Level and API keys.
4. Reviewers: be named and review the commits on `main` (Level 3 needs two).
5. Slice 10 (feeds) when Q-34 arrives; slice 11 (H1 2026 recompute, restore test).
6. Account owner: delete the old Neon project `integra-pch-vm`.

## Decisions made (all in `docs/DECISIONS.md`, 16 Dec 2026)
- Approval flow off; general settings with a frozen copy per run; Admin does everything (owner to confirm all three).
- API keys: app-issued, hashed, shown once (DX lead to confirm).
- Menus reorganised; old addresses #/upload, #/users, #/audit redirect.
- Real names not loaded on the public showcase.

## Open questions for the owner
- Q-41, Q-40, Q-38, OPEN-3, Q-09, Q-37, Q-34 NCF API details; Q-01, OPEN-1, OPEN-2, Q-05, Q-06, Q-11, Q-14, Q-20 to Q-36. Whether 21 Dec 2026 holds.

## Watch out
- **Production is behind Vercel Authentication and holds REAL data (16 Dec):** only Vercel team members can open it; API-key systems and automated checks are blocked too (a bypass secret was used once for the reload and revoked). Real run: 2026-H1 run 6. Restore window is only 6 hours (Neon free plan). New Neon preview copies made from production will carry real data.
- Commit ac12f23 added 7 test screenshots by mistake (masked showcase data only; one shows a key from the local test database, already revoked and never valid on production). Removed in c19612b and now ignored, but they stay in the public git history unless history is rewritten (needs the owner's permission to force-push).
- With approval off, buyers and management see draft numbers that can still change (the report says "draft").
- Every push to `main` publishes to the live platform without review (Level 3 needs two reviewers).
- Public repository: never commit the Excel, SAP or NCF exports, real or masked data files, the name map or screenshots.
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 9.
- Local Postgres stops after a container restart: `pg_ctlcluster 16 main start`. Tests wipe TEST_DATABASE_URL.

## Uncommitted work
- none

## Links
- Live: https://pch-vm-eval-gagarin.vercel.app · Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
