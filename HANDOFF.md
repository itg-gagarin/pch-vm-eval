# Handoff: Supplier Evaluation (VMS Release 1)
Written: 15 Dec 2026, 02:05 UTC · Branch: claude/modest-fermi-m1dfua (also published to `main` = production, by exception) · Step: 4-5 (build and test) · Slice: 2, uploads with preview, plus shadcn restyle

## Where we are
Slices 1 and 2 are built and both sit in pull request 1, which has not been reviewed yet. On the preview link an evaluator opens "Upload and preview" and works through these steps:
- pick the data type and download its template;
- load a CSV file and preview it: every row is checked, and bad rows are listed with their spreadsheet row number;
- save the clean rows, or discard the preview.

The upload log lists every upload, saved or not. Loading the same file twice changes nothing.

## Done this session
- **Production showcase (exception in DECISIONS, chosen by the user):**
  - `main` was fast-forwarded to this branch without review; production build is READY;
  - production shows the dummy login until 21 Dec 2026 (`SHOWCASE_DUMMY_LOGIN_UNTIL`), then it closes by itself;
  - I set `AUTH_PROVIDER=dev` and `SHOWCASE_DUMMY_LOGIN_UNTIL=2026-12-21` for production.
- **Restyle with shadcn/ui** (Radix, Tailwind v4, Nova style), on every screen:
  - side menu, account menu with sign-out, cards, tables and badges;
  - behaviour unchanged; browser checks pass (upload flow 17/17, users and audit actions).
- Slice 2 (F-01; REQ-001 to REQ-006): uploads of suppliers, items, PO lines, GRPO receipts, lead times and holidays.
- The preview checks each row for:
  - missing columns;
  - empty or badly written numbers and dates;
  - unknown vendor or item codes (the app never creates codes);
  - duplicates;
  - PO or GRPO lines that disagree with each other;
  - receipts on another supplier's PO;
  - returns larger than the receipt.
- The preview tries the real save and undoes it, so its new / changed / unchanged counts are exact.
- Save is refused if the file differs from the one previewed.
- Upload log with row errors. Saves, discards and rejected files are written to the audit trail.
- Migration 0005 is applied to Neon `dev` by the preview build.
- Tests: 96 automatic tests pass, CI is green, and a local browser walkthrough passed 17 of 17 checks.
- Volume test, local only, 15,000 PO lines and 18,000 receipts: each preview and each save took under 0.6 s.
- Fixed a slow receipt preview right after a big PO load (7.6 s down to 0.5 s) by refreshing database statistics after each save.
- Pull request 1 title and description now cover slice 2.

## Not finished
- The slice 1 and slice 2 checks in `docs/TEST.md` still need a person to tick them on the preview link.
- Speed with a full-size file has not been checked on Neon itself; only locally.
- NCF export fallback: moved to slice 10, pending the owner's OK.

## Next steps (in order)
0. **Production is not usable yet.** The account owner must add, for Production only:
   - `DATABASE_URL`: in Vercel Storage, connect the Neon store to Production, using the Neon `main` branch, not `dev`;
   - `AUTH_SECRET`: 32+ random characters.

   Then redeploy. The production address is public (Deployment Protection now covers previews only); until the two secrets exist, its health check says "DATABASE_URL is not set".
   Pull request 1 shows "merged": the push to `main` contained all its commits, with no review. Reviewers can review the commits on `main`; new work needs a new pull request.
1. Kelvin: compare the upload columns (Upload screen, "Columns of this file") with the real SAP exports, and send one masked header row per file (Q-20). Adjust `api/_lib/uploads/templates.ts` if needed.
2. Owner or key user: on the preview link, load made-up files in order (suppliers, items, PO lines, GRPO). Tick the slice 1 and 2 rows in `docs/TEST.md`.
3. Review pull request 1 (Level 3: a second Claude Code session plus the named reviewer), then merge.
4. Owner: answer Q-21 to Q-25 (below), Q-02 (company login), Q-17, and OPEN-1 to OPEN-4 / Q-01 before the engine slices.
5. Build slice 3: settings, formula variants, vendor-group Show / Score switches, flag rules.

## Decisions made (all in `docs/DECISIONS.md`, 15 Dec 2026)
- CSV only, no Excel library (pending owner).
- The preview tries the save and undoes it; save checks that it gets the same file.
- An empty optional cell keeps the value already saved (pending owner).
- NCF export moved to slice 10 (pending owner).
- Statistics are refreshed after each save.
- The upload function may run up to 60 s.

## Open questions for the owner
- Q-20 upload column names (Kelvin).
- Q-21 receipts without a PO are refused. Is that right?
- Q-22 month-first dates from English Excel would be misread without warning.
- Q-23 save the clean rows (as now), or refuse the whole file?
- Q-24 lines deleted in SAP are never removed by an upload.
- Q-25 should the Div. Head, management or Admin see the upload log on screen?
- Still open from before: Q-02, Q-16, Q-17, the access-table differences from the ERD, the SAP amounts copy, and whether 21 Dec 2026 holds.

## Watch out
- Production runs unreviewed code with a dummy login: anyone with the link can sign in as Admin once the wall is lifted. Made-up data only. Every push of this branch to `main` publishes to production.
- The dummy login must be replaced before go-live. It is refused in production already.
- The repository is public: never commit the Excel prototype, SAP or NCF exports, or any real data file. Test files must be made up.
- Uploads are capped at 4 MB (Vercel's limit is about 4.5 MB, needs verification). A period's PO file is about 1.3 MB in the template layout.
- Vercel Hobby allows about 12 API functions (needs verification); the app uses 5.
- Vercel's build log shows harmless TypeScript "type definition" messages.
- Tests wipe the database in TEST_DATABASE_URL.
- The Vercel token lives only in the "itg" cloud environment settings.

## Uncommitted work
- none

## Links
- Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
