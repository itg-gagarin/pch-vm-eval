# Handoff: Supplier Evaluation (VMS Release 1)
Written: 14 Dec 2026 · Branch: claude/modest-fermi-m1dfua · Step: 0 (setup) and 2 (Spec) · Slice: 0, project setup

## Where we are
The starter kit and all filled-in documents (BRIEF, SPEC, PLAN, DECISIONS, TEST) are in this repository. An empty app skeleton runs: `npm run dev` shows a home screen that checks the API and the database. No business screens or tables exist yet. The Vercel project `pch-vm-eval` (team `gagarin`) and the Neon project `integra-pch-vm` (Singapore, branches `main` and `dev`) exist. The first preview link works (behind Vercel login) and the Neon `dev` branch has migration 0001. Production is not deployed yet.

## Done this session
- Copied the technical playbook (CLAUDE.md, HOW-WE-WORK, docs, `/handoff` command, session-start hook) into the repository.
- Built the skeleton: screens (React + TypeScript + Vite), API folder with `GET /api/health`, database migration runner with a first migration (shared `updated_at` trigger), 8 automatic tests, CI on GitHub Actions.
- Checked it runs: type check, tests, build, migrations (twice, second run changed nothing), dev server and home screen all OK on a local PostgreSQL 16.
- Created the Vercel project (linked to the GitHub repository, Node 22) and the Neon project through Vercel. Vercel Preview and Development use the Neon `dev` branch; Production has no database setting yet.
- Every Vercel build now runs the migrations first (`npm run vercel-build`).
- README now explains how to run it. SPEC has 7 new open questions (Q-13 to Q-19). DECISIONS has the skeleton decision, the public-repository exception and one pending item (health endpoint).

## Not finished
- Production: `main` exists and is Vercel's production branch, but nothing is published yet and production has no `DATABASE_URL`. The account owner sets it (CLAUDE.md section 5), pointing at Neon branch `main`.
- Not yet checked at runtime: `GET /api/health` on the preview. Open the preview link (needs a Vercel login in team `gagarin`): the home screen should say "API: up" and "Database: up, 1 migration(s) applied".
- Not yet tested on Vercel: whether Vercel runs `api/health.ts` exactly as written. Check on the first preview link.

## Next steps (in order)
1. DX lead: note the Vercel Hobby plan and the Neon setup (`docs/DECISIONS.md`), and the decision to keep the repository public (`docs/DECISIONS.md`).
2. Owner (Chandra LIE / Kelvin JORGI): answer OPEN-1 to OPEN-4 and Q-01 to Q-19 in `docs/SPEC.md`.
3. DX lead: confirm level 3, the Vercel plan, n8n (OPEN-8), and the health endpoint exception.
4. Open the preview link and confirm the home screen; review and merge pull request 1 (two reviewers, Level 3).
5. Owner approves `docs/PLAN.md`; then build slice 1 (login, roles, audit). Login provider (Q-02) is needed first.

## Decisions made
- Skeleton stack and libraries; Neon through Vercel; migrations run on each Vercel build (see `docs/DECISIONS.md`, 14 Dec 2026).

## Open questions for the owner
- All of SPEC "Open questions". The most urgent new ones: Q-13 (lines never delivered are never penalised), Q-14 (price median window changes results), Q-17 (nobody should delete audit entries).
- Whether 21 Dec 2026 holds (PLAN risks).

## Watch out
- The repository is public by the owner's decision: never commit the Excel prototype, SAP or NCF exports, or any real data file.
- The Vercel token for this cloud environment is a network secret in the "itg" environment settings, not in any file.
- Vercel build log shows two TypeScript messages ("Cannot find type definition file for 'node' / 'vite/client'") while it converts `api/` to JavaScript. The build and the function still complete; clean this up in slice 1 if it persists.
- Tests wipe the database in TEST_DATABASE_URL. Never point it at real data.

## Uncommitted work
- none

## Links
- Preview: https://pch-vm-eval-git-claude-modest-fermi-m1dfua-gagarin.vercel.app (Vercel login needed) · Pull request: https://github.com/itg-gagarin/pch-vm-eval/pull/1
