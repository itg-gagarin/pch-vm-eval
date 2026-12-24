# Handoff: Supplier Evaluation (VMS Release 1)
Written: 24 Dec 2026 · Branch: claude/modest-fermi-m1dfua · Step: 4-5 (build and test) · Slice: Release 1.1, slice 20 (24 Dec requests)

## Where we are
Release 1.1 slices 12-20 are built, tests pass (284), and they are published to production (https://pch-vm-eval-gagarin.vercel.app, REAL data, behind Vercel sign-in) at the user's instruction. Nothing is reviewed yet. Slice 20 adds SAP tables that n8n fills directly, a database clean-up, the vendor-group Show fix, per-supplier switches, Price without n/a and currency from SAP.

## Done this session (24 Dec)
- **Show / Score fix (Q-57):** old runs looked up group switches by the old code ("V. Internal Group"), not the SAP code (113), so Internal stayed shown. Show now follows the current settings in every run; Score stays frozen per run.
- **Per-supplier Show / Score:** Settings → Vendor groups → Single suppliers (table `supplier_setting`, migration 0020).
- **Price (Q-56):** no "more than 5 purchases" gate; no earlier purchase = full points; any currency at SAP's IDR amount, with currency and SAP rate shown. Local real copy: Price n/a 40 → 0 of 61.
- **Currency:** scope counts every PO at SAP's IDR amount; own-rate table removed from Settings (migration 0020 switches the general settings).
- **SAP tables (Q-55, migration 0021):** schema `sap`, six tables named and shaped like the SAP queries, keys and join indexes, feed views, five "SAP table: …" data sources, "Load all SAP tables" button. README has the n8n table / key list.
- **Clean-up:** `source_record` copies of SAP rows removed (194 MB of 248 MB on production); local copy 306 → 116 MB.
- Rule overrides recorded in DECISIONS (24 Dec rows): n8n writes the app database; hard delete of copies; read-only Neon API use.

## Not finished
- n8n still writes `public.mrreg_line` (screenshot of 24 Dec): it must switch to the `sap.vms_*` tables (README, "SAP tables written by n8n"). Until then the SAP tables are empty and "Load all SAP tables" loads nothing.
- n8n's database login is a full login: make one limited to schema `sap` (Neon console), DECISIONS 24 Dec.
- `neon_auth` schema (Neon Auth feature) left alone; switch the feature off in the Neon console if not used.
- The run "2026-H1 version 1 · Final" keeps the Internal suppliers' scores (Score was on when it ran); they are now hidden. A re-run would leave them out.

## Next steps (in order)
1. User: in n8n, point each Postgres node at its `sap.vms_*` table, "Insert or update", match on the key columns in README; run the workflow.
2. User (Admin): Master data → Data sources → Load all SAP tables; check the upload log for row errors; switch "Every night" on for the five SAP sources; set CRON_SECRET in Vercel so the nightly load runs.
3. User: open the 2026-H1 Final run and the PCH report: Internal Group must be gone. Try Settings → Single suppliers.
4. Owner: confirm Q-55, Q-56, Q-57 and the older Q-46/47/48/50/51/52/53.
5. Second Claude session reviews against CLAUDE.md; two named reviewers approve (Level 3).

## Decisions made (all in docs/DECISIONS.md, 24 Dec rows)
- n8n writes only schema `sap`; the app's tables change only through the app's checks.
- Show is live, Score frozen; switches found by id, code or name.
- Price defaults changed for new runs only; locked runs keep their numbers.

## Open questions for the owner
- Q-55 to Q-57 (new), Q-46, Q-47, Q-48, Q-50, Q-51, Q-52 (the Excel oracle used the old Price rules), Q-53.
- n8n "Insert or update" with two match columns needs verification in the n8n version in use; if it allows only one, a single key column can be added.

## Watch out
- Production dummy login is open until 15 Jan 2027 (`SHOWCASE_DUMMY_LOGIN_UNTIL`).
- CRON_SECRET is not set in Vercel production: no nightly load yet.
- An SAP source reads at most 100,000 rows per table and must load within the 60 s function limit; if PO lines since Jul 2025 grow past that, shorten the n8n date range.
- The supplier data source on production still uses the n8n /webhook-test/ address.
- Keep real exports, the name map, screenshots and the production schema dump out of the (public) repository.

## Uncommitted work
- none

## Links
- Production: https://pch-vm-eval-gagarin.vercel.app · No pull request (user's choice)
