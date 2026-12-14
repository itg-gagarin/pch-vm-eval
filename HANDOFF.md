# Handoff: Supplier Evaluation (VMS Release 1)
Written: 14 Dec 2026 · Branch: claude/modest-fermi-m1dfua · Step: 0 (setup) and 2 (Spec) · Slice: 0, project setup

## Where we are
The starter kit and all filled-in documents (BRIEF, SPEC, PLAN, DECISIONS, TEST) are in this repository. An empty app skeleton runs: `npm run dev` shows a home screen that checks the API and the database. No business screens or tables exist yet. Nothing is deployed: there is no Vercel project or Neon project yet.

## Done this session
- Copied the technical playbook (CLAUDE.md, HOW-WE-WORK, docs, `/handoff` command, session-start hook) into the repository.
- Built the skeleton: screens (React + TypeScript + Vite), API folder with `GET /api/health`, database migration runner with a first migration (shared `updated_at` trigger), 8 automatic tests, CI on GitHub Actions.
- Checked it runs: type check, tests, build, migrations (twice, second run changed nothing), dev server and home screen all OK on a local PostgreSQL 16.
- README now explains how to run it. SPEC has 7 new open questions (Q-13 to Q-19). DECISIONS has the skeleton decision, the public-repository exception and one pending item (health endpoint).

## Not finished
- HOW-WE-WORK step 0, account part: private GitHub repository, Vercel project, Neon project (Singapore), DATABASE_URL in Vercel. Only the builder can do this.
- Not yet tested on Vercel: whether Vercel runs `api/health.ts` exactly as written. Check on the first preview link.

## Next steps (in order)
1. DX lead: note the decision to keep the repository public (`docs/DECISIONS.md`).
2. Owner (Chandra LIE / Kelvin JORGI): answer OPEN-1 to OPEN-4 and Q-01 to Q-19 in `docs/SPEC.md`.
3. DX lead: confirm level 3, the Vercel plan, n8n (OPEN-8), and the health endpoint exception.
4. Builder: create the Vercel and Neon projects; open a pull request to get the first preview link.
5. Owner approves `docs/PLAN.md`; then build slice 1 (login, roles, audit). Login provider (Q-02) is needed first.

## Decisions made
- Skeleton stack and libraries (see `docs/DECISIONS.md`, 14 Dec 2026).

## Open questions for the owner
- All of SPEC "Open questions". The most urgent new ones: Q-13 (lines never delivered are never penalised), Q-14 (price median window changes results), Q-17 (nobody should delete audit entries).
- Whether 21 Dec 2026 holds (PLAN risks).

## Watch out
- The repository is public by the owner's decision: never commit the Excel prototype, SAP or NCF exports, or any real data file.
- Tests wipe the database in TEST_DATABASE_URL. Never point it at real data.

## Uncommitted work
- none

## Links
- Preview: none yet · Pull request: none yet
