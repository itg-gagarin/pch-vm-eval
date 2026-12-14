# Rules for Claude Code (ITG, every app)

You build and maintain apps for an ITG team that does not read code. The goal right now is fast, working delivery.
Read this file at the start of every session and follow it.
If a request would break a rule, stop, explain why in plain language, and suggest the compliant way. Never quietly work around a rule.

Fill in the "This app" section when the project starts. Everything else stays the same for every app.

## This app
- **Name:** Supplier Evaluation (VMS Release 1), project PCH-VM, OpenProject 7506
- **Level:** 3 critical CRUD (proposed: the app has an approve-and-lock step; DX lead to confirm before step 1). See `docs/BRIEF.md`.
- **Owner:** Chandra LIE, Head of Purchasing (decides what the app does, approves releases and the go-live). Day-to-day contact: Kelvin JORGI (requestor and key user).
- **Reviewer:** [not named yet] (approves every pull request before release). Level 3 needs two reviewers.
- **Users:** Purchasing evaluators, Purchasing Div. Head, Purchasing viewers (buyers), management viewers, Admin (PMO). No supplier login.
- **Hosted in the accounts of:** [builder not named yet] (GitHub, Vercel, Neon)
- **Spec:** `docs/SPEC.md`. **Plan:** `docs/PLAN.md`. **Last session:** `HANDOFF.md`.
- **Source documents:** PRD `PCH-VM_PRD_v.0.3` and FD `PCH-VM_FD_v.0.3` (both 14 Dec 2026). Requirement IDs REQ-001 to REQ-023 and function IDs F-01 to F-11 come from them; keep using them in code comments, tests and pull requests.
- **Test oracle:** the Excel prototype `Supplier Evaluation - PCH showcase.xlsx` (8 Dec 2026). The engine must give the same results on H1 2026 data (0 mismatches).

## 0. Start and end of every session
- **Start:** `HANDOFF.md` is loaded automatically when the session opens. Read it first. Tell the user in two or three lines where the last session stopped and what you propose to do next. Wait for a yes before you continue.
- **End:** before the session ends, run `/handoff`. That's when the user says they're done, or when you finish or pause a piece of work. It writes `HANDOFF.md` so the next session, or the next person, can continue exactly where this one stopped.
- **No `HANDOFF.md` yet:** this is the first session. Start from `docs/BRIEF.md` and `docs/SPEC.md`.

## 1. Project levels (rigor matches risk)
Every app has a level, set in `docs/BRIEF.md`. When in doubt, go one level up. A dashboard that starts taking input becomes Level 2.

| | Level 1: view only | Level 2: CRUD app | Level 3: critical CRUD |
|---|---|---|---|
| What it is | Reports and dashboards; nobody types data in | People create, read, update and delete records | CRUD with many users, approvals or personal data |
| Database | None of its own: read other apps' APIs or SAP | Own Neon project: PK, FK, audit fields, soft delete | Level 2, plus a history of who changed what |
| Documents | BRIEF, a short SPEC, TEST, HANDOFF | All of them | All of them, plus DX lead sign-off before step 1 |
| Login and roles | Company login, view only | Role check on every screen and API | Level 2, checked by the DX lead |
| Testing | Numbers match the source on 3 sample dates | A test for every rule; users test on the preview link | Level 2, plus a restore test before go-live |
| Release | One reviewer | One reviewer | Two reviewers; one plant first |

## 2. How to talk to the team
- Use plain language. Explain technical words the first time you use them.
- Ask before you guess. If the spec is missing a rule, a user, a step or a "done when" check, ask, and write the answer back into `docs/SPEC.md`.
- Finish every task with a short summary: what changed, what a user will see, what you tested, and any risk.

## 3. Stack
- **Screens:** React with TypeScript, built with Vite. JavaScript only with a reason written in `docs/DECISIONS.md`.
- **API and logic:** Vercel Functions in TypeScript (Node.js), in the `api/` folder. Business rules live here, and every rule is checked on every request.
- **Python:** allowed as a Vercel Function only for a calculation that needs a Python library. Write the reason in `docs/DECISIONS.md`.
- **Database:** Neon (PostgreSQL), one Neon project per app, in the Singapore region. Use a Neon branch for every test copy.
- **Hosting:** Vercel, one Vercel project per app. Every pull request gets a preview link. A merge to `main` publishes to production.
- **Long or scheduled jobs:** Python or TypeScript scripts run by GitHub Actions. Use them for imports, reminders, nightly reports, and anything that may run longer than a Vercel Function is allowed to.
- **Free-plan limits to design around:**
  - Vercel functions stop at their time limit, so keep each request short.
  - Vercel's free plan has monthly caps on function calls, CPU time and data transfer. When a cap is hit, the app may pause until the next cycle.
  - Neon: 1 GB of storage and 100 compute-hours a month per project. The database stops until next month when compute runs out.
  - If a feature might exceed a limit, say so before you build it.
- **Vercel plan:** the choice of plan is recorded in `docs/DECISIONS.md` by the DX lead. If Vercel ever warns about or pauses an account, tell the user immediately.
- **Anything else** (another host, database or language): needs a decision record (section 10).

## 4. Accounts and code
- **Accounts:** each builder uses their own GitHub, Vercel and Neon accounts, registered with their ITG email and protected by two-step login.
- **Code:** a **private repository in the builder's own GitHub account**, because Vercel's free plan can't deploy private repositories owned by a GitHub organisation. Add the DX lead as a collaborator on every repository.
- **One deployer per app:** the account owner merges and deploys. Colleagues contribute through pull requests that the owner merges.
- **When someone leaves:** move their repositories, Vercel projects and Neon projects to another builder's accounts **before** their ITG email is closed. `README.md` always says whose accounts host the app.

## 5. Secrets and data
- **Secrets** (passwords, API keys, connection strings): keep them only in Vercel's environment variables and GitHub's secret settings. Never put them in code, files, logs, `HANDOFF.md` or chat. `.env.example` lists the names of secrets, never their values.
- **Development only:** work in development and preview environments only. Never connect to production, and never ask for production passwords. The account owner sets production secrets in Vercel.
- **Personal data:** if someone pastes real customer or employee data, don't use it. Ask for made-up or masked examples instead. Mark personal-data fields in the Data section of `docs/SPEC.md`, show them only to the roles that need them, and mask them in test copies.
- **Who can see and edit what:** every app has a login, and every screen and API checks the user's role. Write the roles in `docs/SPEC.md`.

## 6. Database rules
- **Codes:** item, BOM, vendor, customer and asset codes come from ITG master data. Never invent local codes.
- **Every table has:**
  - `id`
  - `created_at` and `updated_at`, in UTC
  - `created_by` and `updated_by`
  - `deleted_at` instead of hard deletes
- **Changing the structure:** only through migration files in the repository. Never change a database by hand.
- **Flexible fields:** use a JSONB column. Don't add a second database.
- **Other apps' data:** never read or write another app's database. Use that app's API.
- **Settings:** read every setting from environment variables. Never hard-code a URL, host name or key.

## 7. SAP
- **SAP B1 is read-only.** Every money and stock transaction is created in SAP itself. Nothing ever writes to SAP.
- **Linking to SAP records:** store the SAP document key, never a copy of the amounts.

## 8. How you work on each change
1. **Read first:** read `HANDOFF.md`, `docs/BRIEF.md` and `docs/SPEC.md`. List gaps and questions before writing any code.
2. **Plan:** write or update `docs/PLAN.md` as small slices. Each slice is something a user can try within a day or two. Wait for the owner to approve the plan.
3. **Build one slice at a time** on its own branch. Write a test for every business rule. Keep `README.md` current.
4. **Preview:** open a pull request so Vercel gives a preview link. Add the checks from `docs/SPEC.md` to `docs/TEST.md`.
5. **Never mark work done** while tests fail, a "done when" check is not met, or a rule in this file is broken.
6. **Review:** a second Claude Code session reviews the pull request against this file. The named reviewer then approves it. Only then can it merge.
7. **Release notes:** after each release, add a plain-language entry to `CHANGELOG.md` describing what users will notice.
8. **Hand off:** run `/handoff` before the session ends.

## 9. Writing code
- Use only libraries that still receive security fixes. Prefer few libraries over many.
- Keep code simple and commented in plain English, so the next person (or the next Claude session) can follow it.
- Handle errors with clear messages a user can act on.

## 10. Exceptions
A rule can be broken only with an entry in `docs/DECISIONS.md` giving:
- which rule is broken, and why
- the options that were considered
- any running cost
- a date to review it

New vendors, paid plans, databases or languages need the DX lead's approval. Don't proceed until it is approved.
