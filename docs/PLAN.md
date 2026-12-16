# Plan: Supplier Evaluation (VMS Release 1)
Draft extracted from PRD v0.3 and FD v0.3 on 14 Dec 2026, for Claude Code to check against `CLAUDE.md` and `docs/SPEC.md` · Approved by: Chandra LIE (owner) on 14 Dec 2026, as relayed in the build session

Approved by the owner on 14 Dec 2026. The cut line and the questions below are still open.

## Slices (each one a user can try within a day or two)
| # | Slice | Screens | Tables | Done-when checks covered | Status |
|---|---|---|---|---|---|
| 0 | Project setup (HOW-WE-WORK step 0, local part): skeleton, migration runner, health check, tests, CI. Accounts (GitHub private repo, Vercel, Neon) still to do by the builder | Placeholder home | schema_migrations | (none) | done locally, 14 Dec 2026 |
| 0b | Database schema from `docs/ERD.md` v1.1 (all tables, keys, lock and insert-only rules; optimizations in migration 0004), built ahead of the slices at the owner's request | (none) | all ERD tables | ERD "Rules the database enforces" | built, in review (pull request 1); Neon `dev` only |
| 1 | Login, roles and audit trail (F-10; REQ-022) | Login, users and roles, audit | app_user (role is a column), audit_log | SPEC 5, slice 1 | built, in review (pull request 1); dummy login until Q-02 is answered |
| 2 | Uploads with preview: supplier, item, PO lines, GRPO, lead times, holidays (F-01; REQ-001 to REQ-004, REQ-006). No NCF upload: NCF comes only from the NCF platform API (user, 15 Dec 2026) | Upload and preview, upload log | vendor_group, supplier, item, purchase_order, po_line, grpo, grpo_line, lead_time, holiday, import_batch, import_row_error | slice 2 | built, in review (pull request 1); CSV only; column names to confirm with Kelvin (Q-20) |
| 3 | Settings, formula variants, vendor-group Show / Score switches, flag rules (F-02, F-03 switches, F-11; REQ-007, REQ-009, REQ-023) | Settings, flag rules | setting_set, formula_variant, vendor_group_setting, flag_rule | slice 3 | built, on production showcase; not yet reviewed. Interim approval flow (Q-16); grade bands, working week and Price formula left empty until the owner decides (Q-01, OPEN-2, OPEN-1) |
| 4 | Scope with AND / OR comparison and out-of-scope list (F-03; REQ-008) | Run (scope part), out-of-scope list | score_run, supplier_score (scope fields) | slice 4 | built, on production showcase; not yet reviewed. Interim rules for currency (Q-05), period dates (Q-06), versions and coverage (Q-30 to Q-32). The out-of-scope list is a tab of the Run screen; data issues so far: non-IDR POs only |
| 5 | Delivery score with lead-time estimate (F-04; REQ-010) | Run, drill-down | line_result | slice 5 | built, on production showcase; not yet reviewed. Interim rules Q-06, Q-07, Q-15, Q-33, OPEN-4. Full-size run (15,800 PO lines) 0.5 s locally; check on Neon |
| 6 | Quality and Responsiveness from NCF (F-05, F-06; REQ-011, REQ-012), plus the daily NCF platform API sync moved here from slice 10 (NCF has no upload, so the scores need the sync) | Run, drill-down, sync log | line_result, ncf, ncf_item, sync_log | slice 6, slice 10 NCF check | scoring built, on production showcase; not yet reviewed. Tested on made-up NCFs only. Interim rules Q-35. **The NCF platform sync is not built**: it needs the NCF API details (Q-34); until then both scores show n/a |
| 7 | Price score and non-standard review list (F-07; REQ-013 to REQ-015) | Run (Price column, Price drill-down, "Non-standard prices" tab with Excel download) | line_result | slice 7 | built, on production showcase; not yet reviewed. Interim rules Q-36 (median window, IDR only, plain average). The review list is read-only: flagging a real price change and excluding lines move to slice 8 with the other exclusions, because each changes a draft run's scores. Full-size local run 1.3 s |
| 8 | Total, grade, exclusions (incl. "real price change" flags from the Price review list), notes, submit, approve and lock, versions, action by grade (F-08, F-11 applied; REQ-016 to REQ-018, REQ-021) | Run, review | score_run, supplier_score, flag | slice 8 | built with the redesign (Dashboard, Master data, step bar, role menus), on production showcase; not yet reviewed. Interim rules SPEC Q-38. Send back is interim (Q-09) |
| 9 | Reports: scorecard with drill-down and PDF; PCH report with Excel export (F-09; REQ-019, REQ-020) | Scorecard, PCH report | (reads) | slice 9 | built 16 Dec 2026, on production showcase; not yet reviewed. Interim rules SPEC Q-40 |
| 10 | Read-only feeds: Google Sheet lead times (NCF API moved to slice 6); SAP via n8n into this app's API (F-01 feeds; PRD 4.1-7) | Sync log | sync_log | slice 10 | planned |
| 11 | Data migration (Jan-Dec 2026 history), H1 2026 recompute against the Excel prototype, restore test | (none) | all | slice 11 | planned |

**Proposed cut line for 21 Dec 2026:** slices 1-9 and 11, with data by upload. Slice 10 after go-live, which matches the FD ("upload at go-live; feeds per OPEN-7, OPEN-8"). The owner decides.

**Order:** slices 5, 6 and 7 can be built in parallel once 2 and 3 exist. Slice 8 needs 4-7. Slice 11's recompute is the real test of 4-8 and should start as soon as slice 5 is done, not at the end.

## Risks and free-plan limits
- **Timeline.** [High confidence] Today is 14 Dec 2026 and go-live is 21 Dec 2026: 4 working days to showcase and UAT (18 Dec). `HOW-WE-WORK.md` gates every slice on owner testing and reviewer approval, and Level 3 adds two reviewers, DX lead sign-off and a restore test. Eleven slices do not fit that process in 4 days. The FD's own Go/No-Go (item 3) calls this "very tight". Either move the date, cut scope, or record an exception in `docs/DECISIONS.md`.
- **Unanswered rules block the engine.** OPEN-1 (Price default), OPEN-2 (calendar default), OPEN-3 (Price-only grades), OPEN-4 (which PO status) and Q-01 (grade cut-offs) all change the numbers. The engine can be built with these as settings, but the H1 2026 recompute cannot be signed until they are chosen.
- **Long jobs.** A full run (about 15,000 PO lines, 18,000 receipts, 570 suppliers) must finish under 2 minutes; the FD sends long runs to a GitHub Actions background job. Keep each Vercel request short (preview, start run, poll status).
- **Upload size.** [Medium confidence; needs verification] Vercel Functions limit the request body to about 4.5 MB; the app refuses files over 4 MB with a message to split them. A made-up 15,000-line PO file in the template layout is 1.3 MB and an 18,000-line GRPO file 0.7 MB, so a period fits. Check with the real H1 2026 export: extra columns the template does not use add size.
- **Upload speed.** Local test (slice 2) with 600 suppliers, 3,000 items, 15,000 PO lines and 18,000 receipt lines: each preview and each save under 0.6 s. Neon's smallest compute and the network will be slower; check on the preview link with a full-size file. Without refreshing table statistics after a save, the receipt preview right after a big PO load took 7.6 s, so the app now refreshes them.
- **Neon storage.** [Medium confidence] Each run version stores line results for roughly 35,000 source lines. With several versions per period and 5 years of retention, storage could approach the 1 GB free limit within a few years. Store line results compactly and export locked runs to the project folder (FD section 7); check size after the dry run.
- **Neon compute.** 100 compute-hours a month is ample for a handful of users, provided the daily NCF sync and the GitHub Actions jobs do not keep the database awake all day.
- **Vercel plan terms.** [Medium confidence; needs verification] Vercel's free (Hobby) plan is meant for personal, non-commercial use. The FD notes "terms to verify". The DX lead records the plan choice in `docs/DECISIONS.md` (CLAUDE.md section 3).
- **n8n.** Not in the standard stack: needs a decision record and DX lead approval before slice 10 (CLAUDE.md section 10).
- **No production owner after handover.** The FD lists no IT owner after 5 Feb 2027; the hosting accounts belong to the builder (CLAUDE.md section 4).

- **Vercel Hobby function limit.** [Medium confidence; needs verification] Hobby allows about 12 API functions per deployment. Each file in `api/` is one function (8 after slice 8: runs share `api/runs.ts`; master data is `api/master.ts`). Group endpoints per screen area (one file with GET / POST / PATCH) and switch to a single router file before the count nears the limit.

## Questions for the owner
- Approve the cut line (feeds after go-live)?
- Which date moves, or which slices are cut, if the 4-day window cannot hold the playbook's gates?
- All open questions in `docs/SPEC.md` (OPEN-1 to OPEN-4, OPEN-7, OPEN-8, Q-01 to Q-12).
