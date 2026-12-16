# Supplier Evaluation (VMS Release 1)
Claude Code keeps this file current.

- **What it does:** loads supplier, PO, GRPO and lead-time data by upload and NCF data from the NCF platform API, scores every in-scope supplier on Delivery, Quality, Price and Responsiveness every 6 months, and produces a locked, traceable grade A-E and the PCH report.
- **Project:** PCH-VM (OpenProject 7506) · PRD and FD v0.3, 14 Dec 2026
- **Level:** 3 (proposed) · **Owner:** Chandra LIE (Head of Purchasing) · **Key user:** Kelvin JORGI · **Reviewer:** [not named yet]
- **Hosted in the accounts of:** GitHub user `itg-gagarin` (repository `pch-vm-eval`, public: see DECISIONS); Vercel team `gagarin` (project `pch-vm-eval`, Hobby plan); Neon organization "Vercel: gagarin", created and billed through Vercel. Builder not named yet
- **Live at:** https://pch-vm-eval-gagarin.vercel.app (production showcase: dummy login until 21 Dec 2026, made-up data only; see `docs/DECISIONS.md`) · **Database:** Neon project `pch-vm-eval` (Singapore, PostgreSQL 18), created by Vercel's Neon connection on 15 Dec 2026. Branch `main` = production, branch `dev` = preview link and local development. The earlier project `integra-pch-vm` is retired (made-up test data only) and is to be deleted by the account owner.
- **Production builds only come from `main`:** the Vercel project's "Ignored Build Step" skips any production build from another branch
- **Database changes on deploy:** every Vercel build runs the migrations first (`npm run vercel-build`) against that environment's `DATABASE_URL`, and skips them when none is set
- **How to run it on your computer:** see below.
- **Sign-in:** dummy login (made-up users, one per role) on preview and local copies only; the company login (SPEC Q-02) replaces it before go-live
- **Scheduled jobs (planned):** NCF platform sync daily; Delivery Google Sheet sync on change; SAP pull monthly (via n8n, pending approval); long scoring runs as background jobs. All on GitHub Actions.
- **Secrets it needs:** see `.env.example` (names only)
- **Last session:** see `HANDOFF.md`

## Run it on your computer
Needs Node.js 22 (see `.nvmrc`) and PostgreSQL 16, or a Neon test branch (never production).

```bash
npm ci
```

```bash
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/pchvm_dev
```

```bash
export AUTH_PROVIDER=dev AUTH_SECRET="$(openssl rand -base64 48)"
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

Open http://localhost:5173 and sign in with a dummy user (one per role). Admin manages users under "Users and roles"; every change appears in "Audit trail". The evaluator loads data under "Upload and preview": CSV files, in the order of the list (suppliers, items, PO lines, GRPO, lead times, holidays). Use made-up data only. The home page is a Dashboard of the latest run your role may see. "Master data" lists everything loaded (read-only) with a profile page per supplier. Scoring settings are under "Settings": the evaluator creates a period (a draft), edits it, and the Div. Head approves it. Then "Runs and review" → Run computes scope (AND and OR), the four scores, the total, grade and action, and applies the flag rules. A step bar shows where the run stands and who acts next. The evaluator reviews (excludes lines with a reason, marks real price changes, clears flags with a note) and submits; the Div. Head checks every exclusion and approves and locks it, or sends it back. Click a supplier to open its own page: total and grade, the four scores, what needs attention, flags, notes, and every line behind each score. "Reports" has the PCH report of a run (ranked, with the largest-value item, filters and "Download for Excel") and each supplier's scorecard (the period before, receipts behind each Delivery line, "Download PDF"); buyers and management see locked runs only. While the dummy login is on, the account menu has "Switch role (showcase)". NCF records arrive through the NCF sync entry (`POST /api/uploads`, action `ncfSync`); the daily job waits for the NCF API details (Q-34). `npm run dev` serves both the screens (`src/`) and the API functions (`api/`) the way Vercel will.

Checks, the same ones the CI runs on every pull request:

```bash
export TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/pchvm_test
```

```bash
npm run check
```

Tests that need a database are skipped when `TEST_DATABASE_URL` is not set. The test database is wiped on every run, so never point it at data you want to keep.

## Where things are
| Folder | What is in it |
|---|---|
| `src/` | Screens (React + TypeScript, built by Vite) |
| `src/components/ui/` | shadcn/ui components (buttons, cards, tables, menus). Add more with `npx shadcn@latest add <name>` |
| `api/` | API functions (Vercel Functions). Files starting with `_` are helpers, not endpoints |
| `api/_lib/settings/` | Settings values and their checks (`parameters.ts`), flag rule types (`flags.ts`), reading and copying setting sets (`store.ts`). Defaults live in `parameters.ts` only |
| `api/_lib/uploads/` | Upload templates (column names), CSV reading, row checks and the save. Change column names in `templates.ts` only |
| `db/migrations/` | Database structure, one numbered SQL file per change (`npm run db:migrate`) |
| `scripts/` | Command-line jobs (migrations now; feeds and long runs later, run by GitHub Actions) |
| `tests/` | Automatic tests (`npm test`) |
| `docs/` | BRIEF, SPEC, PLAN, DECISIONS, TEST, ERD (database design, with diagram) |
