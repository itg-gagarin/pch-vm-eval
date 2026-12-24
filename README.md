# Supplier Evaluation (VMS Release 1)
Claude Code keeps this file current.

- **What it does:** loads supplier, PO, GRPO and lead-time data by upload and NCF data from the NCF platform API, scores every in-scope supplier on Delivery, Quality, Price and Responsiveness every 6 months, and produces a locked, traceable grade A-E and the PCH report.
- **Project:** PCH-VM (OpenProject 7506) · PRD and FD v0.3, 14 Dec 2026
- **Level:** 3 (proposed) · **Owner:** Chandra LIE (Head of Purchasing) · **Key user:** Kelvin JORGI · **Reviewer:** [not named yet]
- **Hosted in the accounts of:** GitHub user `itg-gagarin` (repository `pch-vm-eval`, public: see DECISIONS); Vercel team `gagarin` (project `pch-vm-eval`, Hobby plan); Neon organization "Vercel: gagarin", created and billed through Vercel. Builder not named yet
- **Live at:** https://pch-vm-eval-gagarin.vercel.app (production showcase: dummy login until 15 Jan 2027, real data behind Vercel sign-in; see `docs/DECISIONS.md`) · **Database:** Neon project `pch-vm-eval` (Singapore, PostgreSQL 18), created by Vercel's Neon connection on 15 Dec 2026. Branch `main` = production, branch `dev` = preview link and local development. The earlier project `integra-pch-vm` is retired (made-up test data only) and is to be deleted by the account owner.
- **Production builds only come from `main`:** the Vercel project's "Ignored Build Step" skips any production build from another branch
- **Database changes on deploy:** every Vercel build runs the migrations first (`npm run vercel-build`) against that environment's `DATABASE_URL`, and skips them when none is set
- **How to run it on your computer:** see below.
- **Sign-in:** dummy login (made-up users, one per role) on preview and local copies only; the company login (SPEC Q-02) replaces it before go-live
- **Scheduled jobs (planned):** NCF platform sync daily; Delivery Google Sheet sync on change; SAP data written by n8n into schema `sap` (24 Dec 2026), loaded nightly by the app; long scoring runs as background jobs.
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

Open http://localhost:5173 and sign in with a dummy user (one per role). The menu: Dashboard, Runs and review, Master data, Settings, Users and roles, Audit trail (buyers and management get Reports instead of Runs and review). Admin can do everything any role can. The Dashboard has a period picker, vendor group and Local / Import filters, "Compare with" and a trend, with a "?" beside each figure. "Master data" lists everything loaded (read-only) with a profile page per supplier; its "Upload and preview" tab loads CSV files in the order of the list (suppliers, items, PO lines, MRReg, GRPO, Spreadsheet P1, holidays; made-up data only; the preview groups problems, shows totals to compare with SAP and old vs new values), and its "Data sources" tab (Admin) fetches data from other systems with their keys (and, folded inside, makes the keys other systems use to send data in). "Settings" holds the general scoring settings (one set for every period; a menu on the left). Every list has filters: the funnel next to a column title (tick several values or "Only" one; from / to for numbers and dates); master data lists have filter buttons above them. Lists never scroll sideways: text wraps, and on screens under 1280 pixels a few secondary columns hide. "Runs and review": New period, choose the period, Run. A run copies the general settings (each formula also in words), computes scope (AND and OR), the four scores (Delivery: due date vs the date the goods came, Local ETA vs MRReg arrival, Import ETD vs Spreadsheet P1 departure; no lead time), the total, grade and action, and applies the flag rules. The first tab is the PCH report (ranked, largest-value item, filters, "Download for Excel"); the other tabs are the review lists (exclude lines with a reason, mark real price changes, clear flags with a note). Click a supplier for its scorecard: the four scores, the period before, flags, notes, every line behind each score (receipts behind each Delivery line) and "Download PDF". The approve-and-lock step is switched off for now (SPEC Q-41). While the dummy login is on, the account menu has "Switch role (showcase)".

**Fetching data from another system (Data sources)**: Admin → Master data → Data sources → Add data source: the address (https only), the key name (header, e.g. X-API-KEY) and the key, as in Postman. Fetch shows what came back; choose the field for each column (or one fixed value), preview, save. The key is stored encrypted with a key derived from AUTH_SECRET (changing AUTH_SECRET means pasting the keys again) and never shown again; see docs/DECISIONS.md (exception to the secrets rule, DX lead to confirm). Tests use a mock server on this machine: `DATA_SOURCE_ALLOW_LOCAL=1` lets the app fetch from http://127.0.0.1 outside Vercel only. "Every night" on a source: Vercel Cron (vercel.json, 02:17 Jakarta) calls `GET /api/uploads?cron=sources` with `CRON_SECRET`, which the account owner sets in Vercel; without it the nightly load does nothing.

**Periods** have any first and last day (New period on Runs and review); the dates decide which POs, receipts and NCFs a run counts. The Runs screen shows what is loaded for the chosen period. The Admin can void a run (with a reason); a period with final runs can be deleted once they are voided.

**Saved views** (17 Dec 2026): a table gets a "Views" chip row with `views={{ screen: "<name>" }}` on `DataTable` (`src/components/saved-views.tsx`); a table with its own toolbar filters passes them as `extra` / `onExtra` so a view keeps them too (see the PCH report). Views are stored per person in `saved_view` through `api/views.ts`. The app now has 10 API functions; Vercel's Hobby plan allows 12.

**MRReg** (17 Dec 2026): upload template "MRReg lines" (`mrreg`), Master data → MRReg. Kept and shown only; not used in scores (SPEC Q-43).

**SAP tables written by n8n** (since 24 Dec 2026, DECISIONS): n8n runs the six [VMS-EVAL] SAP Service Layer queries and writes each answer with the Postgres node, "Insert or update", into the app's database, schema `sap`:

| SAP query | Table | Match on (key) |
|---|---|---|
| vms_suppliers | `sap.vms_suppliers` | `vendor_code` |
| vms_items | `sap.vms_items` | `item_code` |
| vms_po_lines_v2 | `sap.vms_po_lines` | `po_doc_entry` + `line_no` |
| vms_mrreg_lines | `sap.vms_mrreg_lines` | `sap_doc_entry` + `line_no` |
| vms_grpo_lines | `sap.vms_grpo_lines` | `sap_doc_entry` + `line_no` |
| vms_grpo_returns | `sap.vms_grpo_returns` | `return_doc_entry` + `return_line_no` |

The columns are the query's aliases (plus n8n's `batch` and `batch_rows`), so "Map automatically" works. Never write the app's own tables in schema `public` (for example `public.mrreg_line`): they need the app's ids and checks. The tables join on the SAP keys (indexes on vendor, item, PO number and line, PO DocEntry and line, MRReg number, GRPO DocEntry and line); they have no foreign keys, so n8n can fill them in any order. Master data → Data sources → **Load all SAP tables** loads them into the app (suppliers, items, PO lines, MRReg, GRPO, with returns summed per GRPO line), or switch "Every night" on per "SAP table" source. NCF data keeps coming from the NCF platform's API.

**Receiving data with an API key** (the app receives data from the NCF platform, n8n, an SAP export job): Admin makes a key under Master data → Data sources → "Other way round". While production is behind Vercel Authentication, outside systems cannot reach it. It is shown once; store it in the sending system's secret settings, never in code or chat. The system sends `POST /api/uploads` with the header `Authorization: Bearer <key>` and a JSON body: `{ "action": "ncfSync", "records": [...] }` for NCF records, or `{ "action": "preview", "dataType": "po", "fileName": "po.csv", "content": "<CSV text>" }` then `{ "action": "save", "batchId": <id> }` for SAP CSV data. A key can only send data; revoke it in the same tab.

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
