# Handoff: Supplier Evaluation (VMS Release 1)
Written: 14 Dec 2026 · Branch: claude/modest-fermi-m1dfua · Step: 4-5 (build and test) · Slice: 1 and 0b (database schema)

## Where we are
Slice 1 is built and in pull request 1. On the preview link you sign in with a dummy user (one per role, no password). The menu shows only the screens your role may open. The Admin adds users, changes roles and removes or restores users. Every change appears in the Audit trail with before and after. The plan was approved by the owner on 14 Dec 2026. The full database from `docs/ERD.md` v1.1 (migrations 0003 and 0004) is in place on Neon `dev`; no screen uses the new tables yet.

## Done this session
- Setup: starter kit, skeleton, CI, Vercel project `pch-vm-eval` (team `gagarin`), Neon project `integra-pch-vm` (Singapore; branch `dev` for preview, `main` for production), `main` branch, production builds only from `main`.
- Slice 1 (F-10; REQ-022):
  - users and roles: one role per user, from SPEC section 1;
  - add-only audit trail, refused by the database if anyone tries to change or delete it;
  - dummy login, refused in Vercel production;
  - role check on every API (users, audit, uploads);
  - screens: sign-in, home, users and roles, audit trail, and an upload placeholder (evaluators only).
- 49 automatic tests pass. A browser walkthrough on a local copy passed 9 of 9 checks (buyer refused on upload; evaluator sees own audit; Admin edits users; last Admin protected; before / after shown).
- Database from `docs/ERD.md`: 27 new tables with unique keys, allowed values, an index on every link, locked-run protection and insert-only import errors. Then optimized (ERD v1.1, migration 0004): run id on each line result, partial and query-shaped indexes, flags tied to their own run, period dates from the code, extra quantity checks. 22 schema tests. Access tables kept as slice 1 built them (differences listed in DECISIONS).
- Vercel Preview and Development have `AUTH_PROVIDER=dev` and their own `AUTH_SECRET`. Production has neither.

## Not finished
- Slice 1 checks in `docs/TEST.md` need a person to tick them on the preview link.
- "Viewers see only locked runs": the rule is built and tested, but runs only exist from slice 4. Check again then.
- Production: no `DATABASE_URL`, no login. The account owner sets production settings (CLAUDE.md section 5).

## Next steps (in order)
1. Owner or key user: open the preview link, sign in as each role, tick the slice 1 rows in `docs/TEST.md`.
2. Review pull request 1 (Level 3: a second Claude Code session plus the named reviewer), then merge.
3. Owner: answer Q-02 (company login) and Q-17 (audit deletion); answer OPEN-1 to OPEN-4 and Q-01 to Q-19 before the engine slices.
4. Owner: decide the access-table differences from the ERD, the SAP-amounts copy (DECISIONS, pending), and the two questions at the end of `docs/ERD.md` (several locked versions per period; several approved setting sets).
5. Build slice 2 (uploads with preview) on the new tables.

## Decisions made
- Dummy login until Q-02; add-only audit trail (pending Q-17); one role per user; signed session cookie (all in `docs/DECISIONS.md`, 14 Dec 2026).

## Open questions for the owner
- Q-02 company login; Q-17 audit deletion; Q-16 whether Admin edits scoring settings.
- All other SPEC open questions; whether 21 Dec 2026 holds (PLAN risks).

## Watch out
- The dummy login must be gone before go-live. It is refused in production, but the real login has to exist first.
- Vercel Hobby allows about 12 API functions (needs verification); slice 1 uses 5. See PLAN risks.
- The repository is public by the owner's decision: never commit the Excel prototype, SAP or NCF exports, or any real data file.
- The Vercel token for this cloud environment is a network secret in the "itg" environment settings, not in any file.
- Vercel's build log shows two harmless TypeScript messages about type definitions while it converts `api/`.
- Tests wipe the database in TEST_DATABASE_URL. Never point it at real data.

## Uncommitted work
- none

## Links
- Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
