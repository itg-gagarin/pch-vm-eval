# ERD: Supplier Evaluation (VMS Release 1)
Version: 1.1 (draft) · Date: 14 Dec 2026 · Built from `docs/SPEC.md` (sections 3 and 6) and FD v0.3 section 5.1 · Built in migrations `0003_core_schema.sql` and `0004_schema_optimizations.sql`; changes from v1 are listed in "Changes in v1.1" at the end

This is the database design for the app's own Neon project. Claude Code turns it into migration files; the database is never changed by hand (CLAUDE.md section 6). GitHub shows the diagram below as a picture.

**On every table, not drawn in the diagram:** `id` (bigint, primary key), `created_at`, `updated_at` (UTC), `created_by`, `updated_by` (→ app_user), `deleted_at` (soft delete).

## Overview (tables only)

Access tables (app_user, role, user_role, audit_log), item links, holiday and formula_variant are left out here; they are in the full diagram.

```mermaid
erDiagram
    vendor_group ||--o{ supplier : groups
    supplier ||--o{ purchase_order : ""
    purchase_order ||--|{ po_line : ""
    item ||--o{ po_line : ""
    supplier ||--o{ grpo : ""
    grpo ||--|{ grpo_line : ""
    po_line ||--o{ grpo_line : "received by"
    supplier ||--o{ lead_time : ""
    supplier ||--o{ ncf : ""
    ncf ||--|{ ncf_item : ""
    po_line |o--o{ ncf_item : ""
    period ||--o{ setting_set : ""
    setting_set ||--o{ flag_rule : ""
    setting_set ||--o{ setting_variant : ""
    setting_set ||--o{ vendor_group_setting : ""
    period ||--o{ score_run : versions
    setting_set ||--o{ score_run : "snapshot"
    score_run ||--o{ supplier_score : ""
    supplier ||--o{ supplier_score : ""
    supplier_score ||--o{ line_result : "drill-down"
    score_run ||--o{ line_result : "same run"
    po_line |o--o{ line_result : ""
    ncf |o--o{ line_result : ""
    line_result ||--o| line_exclusion : ""
    score_run ||--o{ flag : ""
    flag_rule |o--o{ flag : ""
    score_run ||--o{ data_issue : ""
    import_batch ||--o{ import_row_error : ""
```

## Full diagram (with columns)

```mermaid
erDiagram
    %% ---------- Access ----------
    app_user ||--o{ user_role : has
    role ||--o{ user_role : grants
    app_user ||--o{ audit_log : "acted in"

    %% ---------- Master data (from SAP) ----------
    vendor_group ||--o{ supplier : groups
    supplier ||--o{ purchase_order : "ordered from"
    purchase_order ||--|{ po_line : contains
    item ||--o{ po_line : "ordered as"
    supplier ||--o{ grpo : delivers
    grpo ||--|{ grpo_line : contains
    po_line ||--o{ grpo_line : "received by"
    supplier ||--o{ lead_time : "agreed with"
    item |o--o{ lead_time : "for item (optional)"

    %% ---------- NCF (from NCF platform API) ----------
    supplier ||--o{ ncf : "raised against"
    ncf ||--|{ ncf_item : lists
    item ||--o{ ncf_item : "rejected item"
    po_line |o--o{ ncf_item : "PO line (optional)"

    %% ---------- Imports ----------
    import_batch ||--o{ import_row_error : "preview errors"

    %% ---------- Settings ----------
    period ||--o{ setting_set : "settings for"
    setting_set ||--o{ vendor_group_setting : "Show / Score"
    vendor_group ||--o{ vendor_group_setting : ""
    setting_set ||--o{ setting_variant : "chosen formulas"
    formula_variant ||--o{ setting_variant : "chosen as"
    setting_set ||--o{ flag_rule : contains

    %% ---------- Scoring ----------
    period ||--o{ score_run : "runs (versions)"
    setting_set ||--o{ score_run : "copied into"
    score_run ||--o{ supplier_score : "one per supplier"
    supplier ||--o{ supplier_score : "scored in"
    item |o--o{ supplier_score : "largest-value item"
    score_run ||--o{ lead_time_estimate : "estimates used"
    supplier_score ||--o{ line_result : "explained by"
    score_run ||--o{ line_result : "same run (lock, purge)"
    po_line |o--o{ line_result : ""
    grpo_line |o--o{ line_result : ""
    ncf |o--o{ line_result : ""
    item |o--o{ line_result : "Quality item rate"
    line_result ||--o| line_exclusion : "excluded by"
    score_run ||--o{ flag : raises
    flag_rule |o--o{ flag : "raised by rule"
    line_result |o--o{ flag : "on line"
    supplier_score |o--o{ flag : "on supplier"
    score_run ||--o{ run_note : has
    score_run ||--o{ data_issue : lists

    app_user {
        text email UK "company login"
        text name
        boolean active
    }
    role {
        text code UK "evaluator, div_head, viewer_buyer, viewer_mgmt, admin"
        text name
    }
    user_role {
        bigint app_user_id FK
        bigint role_id FK
    }
    audit_log {
        text entity_table
        bigint entity_id
        text action "insert, update, soft_delete, submit, approve, lock"
        jsonb before
        jsonb after
        bigint app_user_id FK
        bigint score_run_id FK "when the change belongs to a run"
        timestamptz at
    }
    vendor_group {
        text code UK "SAP group code"
        text name "9 groups"
        text country_type "Import if name contains Import, else Local"
    }
    supplier {
        text vendor_code UK "SAP CardCode"
        text name
        bigint vendor_group_id FK
        bigint import_batch_id FK "last loaded by"
    }
    item {
        text item_code UK "SAP ItemCode"
        text description
        text inventory_uom
        text item_group
        bigint import_batch_id FK
    }
    purchase_order {
        text po_no UK "SAP DocNum"
        integer sap_doc_entry UK
        date po_date
        bigint supplier_id FK
        text currency
        text doc_status "Open, Closed, Cancelled"
        bigint import_batch_id FK
    }
    po_line {
        bigint purchase_order_id FK
        integer line_no "SAP LineNum, UK with PO"
        bigint item_id FK
        numeric qty
        text uom "price key = item + uom"
        numeric line_total "document currency"
        date required_date "PO line delivery / PR required date"
        text line_status "Open, Closed (OPEN-4)"
        bigint import_batch_id FK
    }
    grpo {
        text grpo_no UK
        integer sap_doc_entry UK
        date grpo_date
        bigint supplier_id FK
        bigint import_batch_id FK
    }
    grpo_line {
        bigint grpo_id FK
        integer line_no "UK with GRPO"
        bigint po_line_id FK
        numeric qty
        numeric returned_qty
        bigint import_batch_id FK
    }
    lead_time {
        bigint supplier_id FK
        bigint item_id FK "null = all items of the supplier"
        integer lead_time_days
        date valid_from
        bigint import_batch_id FK
    }
    holiday {
        date day UK
        text name
    }
    ncf {
        text ncf_no UK
        text source_id UK "id in NCF platform"
        text status "VOID is ignored"
        bigint supplier_id FK
        text po_no "as on the NCF"
        timestamptz sent_at
        timestamptz responded_at
        boolean reply_complete "Q-10"
        bigint import_batch_id FK
    }
    ncf_item {
        bigint ncf_id FK
        bigint item_id FK
        bigint po_line_id FK "null when it cannot be matched"
        numeric qty_received
        numeric qty_defect
        numeric qty_return
    }
    import_batch {
        text channel "upload, ncf_api, google_sheet, n8n_sap"
        text data_type "supplier, item, po, grpo, lead_time, holiday, ncf"
        text file_name
        text status "preview, saved, discarded, failed"
        integer rows_total
        integer rows_ok
        integer rows_error
        timestamptz started_at
        timestamptz finished_at
    }
    import_row_error {
        bigint import_batch_id FK
        integer row_no
        text column_name
        text message
    }
    period {
        text code UK "2027-H1"
        date start_date "from code"
        date end_date "from code"
        boolean trial_round "E gets improvement letter only"
    }
    setting_set {
        bigint period_id FK
        text status "draft, approved"
        jsonb parameters "weights, grade bands, points, thresholds, tolerance, price settings, calendar"
    }
    formula_variant {
        text code UK "PRICE_POINTS_DIV_2"
        text metric "delivery, quality, price, responsiveness, total"
        text name
        text description
        boolean active
    }
    setting_variant {
        bigint setting_set_id FK
        text metric "UK with setting_set"
        bigint formula_variant_id FK
    }
    vendor_group_setting {
        bigint setting_set_id FK
        bigint vendor_group_id FK
        boolean show
        boolean score
    }
    flag_rule {
        bigint setting_set_id FK
        text name
        text target "supplier, item, vendor_group, po_line"
        jsonb condition "type + values"
        text action "mark, hold_from_scoring"
        boolean active
    }
    score_run {
        bigint period_id FK
        integer version "UK with period"
        bigint setting_set_id FK
        jsonb settings_snapshot "settings, variants, switches, flag rules at run time"
        text scope_rule "AND, OR"
        text status "draft, submitted, locked"
        text job_status "queued, running, done, failed"
        timestamptz data_cutoff
        bigint submitted_by FK
        timestamptz submitted_at
        bigint approved_by FK
        timestamptz locked_at
    }
    supplier_score {
        bigint score_run_id FK
        bigint supplier_id FK "UK with run"
        numeric po_value
        integer grpo_line_count
        boolean in_scope_and
        boolean in_scope_or
        boolean in_scope "under the run's rule"
        text scope_reason
        numeric delivery "0-100, null = n/a"
        numeric quality
        numeric price
        numeric responsiveness
        jsonb na_reasons
        numeric total
        text grade "A-E"
        text action
        bigint top_item_id FK
        numeric top_item_value
        numeric top_item_share
    }
    lead_time_estimate {
        bigint score_run_id FK
        bigint supplier_id FK
        bigint item_id FK "null = supplier level"
        integer po_count
        numeric median_days
        integer rounded_days "7, 14, 21, 30, 45, 60, 90, 120, 150"
    }
    line_result {
        bigint supplier_score_id FK
        bigint score_run_id FK "same run as its supplier score"
        text metric "delivery, quality, price, responsiveness"
        bigint po_line_id FK
        bigint grpo_line_id FK
        bigint ncf_id FK
        bigint item_id FK
        text status "counted, not_counted_yet, non_standard, excluded, held"
        numeric points
        jsonb detail "due date, qty by due, base price, days, rate"
    }
    line_exclusion {
        bigint line_result_id FK "UK"
        text reason
        bigint excluded_by FK
        timestamptz excluded_at
    }
    flag {
        bigint score_run_id FK
        bigint flag_rule_id FK "null = manual flag"
        bigint line_result_id FK
        bigint supplier_score_id FK
        text flag_type "rule, non_standard_review, real_price_change"
        text status "open, cleared"
        text note
        bigint cleared_by FK
        timestamptz cleared_at
    }
    run_note {
        bigint score_run_id FK
        bigint supplier_id FK "null = whole run"
        text note
    }
    data_issue {
        bigint score_run_id FK
        text issue_type "no_grpo, unknown_code, missing_lead_time, unmatched_ncf"
        text entity_table
        bigint entity_id
        text message
    }
```

## Tables by area

| Area | Tables | Filled by |
|---|---|---|
| Access | app_user, role, user_role, audit_log | Login; Admin; every save (audit) |
| Master data | vendor_group, supplier, item | SAP upload, later n8n |
| Purchasing data | purchase_order, po_line, grpo, grpo_line | SAP upload, later n8n |
| Lead times and calendar | lead_time, holiday | Delivery Google Sheet (or upload); Settings |
| NCF | ncf, ncf_item | NCF platform API daily (export upload as fallback) |
| Imports | import_batch, import_row_error | Every upload and every feed |
| Settings | period, setting_set, formula_variant, setting_variant, vendor_group_setting, flag_rule | Evaluator in Settings; formula variants by the builder |
| Scoring | score_run, supplier_score, lead_time_estimate, line_result, line_exclusion, flag, run_note, data_issue | The scoring engine and the review screens |

## Rules the database enforces
1. **Unique keys** (partial, `WHERE deleted_at IS NULL`): lead_time (supplier, item, valid_from), lead_time_estimate (run, supplier, item), supplier.vendor_code, item.item_code, purchase_order.po_no, po_line (purchase_order_id, line_no), grpo.grpo_no, grpo_line (grpo_id, line_no), ncf.ncf_no, ncf.source_id, period.code, score_run (period_id, version), supplier_score (score_run_id, supplier_id), setting_variant (setting_set_id, metric), formula_variant.code, holiday.day. Imports upsert on these keys, so loading the same rows twice changes nothing (SPEC 3.1).
2. **Every foreign key has an index** (a test checks it). Optional links on `line_result` use partial indexes (only rows where the link is set).
3. **Locked runs never change:** a trigger rejects any update or delete on score_run, supplier_score, line_result, line_exclusion, flag and run_note once the run's status is `locked` (SPEC 3.9).
4. **A line result points at what it explains:** CHECK that at least one of po_line_id, grpo_line_id, ncf_id, item_id is set. Delivery and Price rows use po_line_id; Quality rows use item_id (item rate) or ncf_id; Responsiveness rows use ncf_id.
5. **Allowed values** (status, metric, channel, grade, scope_rule) are CHECK constraints, not free text.
6. **Scores are 0-100** with `numeric(7,4)`; null means n/a, with the reason in `na_reasons`.
7. **audit_log and import_row_error are insert-only:** the app never updates or deletes them.
8. **Settings snapshot:** at each run, the setting_set, chosen variants, vendor-group switches and flag rules are copied into `score_run.settings_snapshot`. Changing settings later never changes an old run.

## Design choices to confirm
- **Amounts and quantities copied from SAP.** CLAUDE.md section 7 says to store the SAP document key and never a copy of the amounts. Scoring needs PO values, quantities and prices, and a locked run must give the same result years later even if SAP changes. Proposal: keep a read-only copy for scoring, always with the SAP key (`sap_doc_entry`, `line_no`), and never send anything back to SAP. Logged in `docs/DECISIONS.md`.
- **PO header and line.** Both carry a status, because OPEN-4 (document or line "Closed") is not decided. The engine reads whichever the setting says.
- **Currency (Q-05).** `po_line.line_total` is in the document currency. No rupiah column until the conversion rule is agreed.
- **Upload log and sync log are one table** (`import_batch`, with a `channel`), because the FD says feeds are logged the same way as uploads. This replaces `upload_batch` and `sync_log` in the earlier SPEC draft.
- **Users:** login identity comes from the company login (Q-02); app_user only holds email, name and roles. A user can hold more than one role.
- **No suppliers in user tables.** Suppliers never log in.

## Size check (Neon free plan: 1 GB)
[Medium confidence, estimate from FD volumes] Per period: about 15,000 PO lines, 18,000 GRPO lines, 400 NCFs, 570 suppliers, so source data is a few tens of MB per year. The largest table is `line_result`: roughly 35,000 to 50,000 rows per run version. At about 300 bytes a row with indexes, that is around 15 MB per version. Ten versions a year over five years is about 750 MB, close to the limit. Keep only the locked version's line results long term: after a lock, export the draft versions' line results to the project folder and remove them from the database. Soft delete would keep the rows, so this purge is a deliberate exception to note in `docs/DECISIONS.md` if it is needed. Check the real size after the Jul-Dec 2026 dry run.

## Changes in v1.1 (14 Dec 2026, migration 0004)
Reviewed against the volumes in SPEC 3.13 (per period about 15,000 PO lines, 18,000 receipts, 400 NCFs; up to about 50,000 line results per run) and the Neon free plan (1 GB).

| Change | Why |
|---|---|
| `line_result.score_run_id` added, linked together with `supplier_score_id` to `supplier_score (id, score_run_id)` | The locked-run guard no longer runs a join for each of up to 50,000 inserted lines; draft versions can be found and cleared by run (size check below); the review list gets one fitting index |
| `line_result` indexes: (supplier_score_id, metric) for drill-down, (score_run_id, metric, status) for the review list; partial indexes on the four optional links | Measured on 50,000 sample lines: the four link indexes take 1.6 MB instead of 2.4 MB per run version |
| A flag must belong to the same run as the line or supplier score it points at (trigger) | Stops a flag in version 2 pointing at a line of version 1 |
| `period.start_date` and `end_date` are computed from the code (2027-H1 = 1 Jan to 30 Jun; H2 = 1 Jul to 31 Dec) | A code and dates that disagree are no longer possible |
| Checks: GRPO returned qty ≤ received qty; import rows ok + error ≤ total; lead-time estimate rounded ≥ median; one estimate per run, supplier and item | Catches bad loads and engine bugs in the database |
| Indexes shaped to the engine: purchase_order (supplier, po_date) and (po_date); grpo (supplier, grpo_date) and (grpo_date); ncf (supplier, sent_at); po_line (item, uom) | Scope, Delivery, Responsiveness and Price read by supplier and date, and by item + UoM; each replaces a one-column index |
| Every update to a lock-protected row also checks the run it moves away from | A row cannot be moved out of a locked run |

Not changed, on purpose:
- Status and type columns stay as readable text with allowed-value checks, not number codes. Number codes would save a little space but make the data harder to read for the team.
- Access tables (app_user, audit_log) stay as slice 1 built them until the owner decides (see `docs/DECISIONS.md`): one role per user, role codes `buyer` / `management`, audit columns `entity`, `user_id` / `user_email`, `created_at`.
- `created_by` / `updated_by` are text (email or `system:<job>`), not a link to app_user, because feeds save data with no user behind them.

Open, for the owner:
- Can a period have more than one locked version (re-run after lock), and which one is official? Today the database allows several locked versions per period.
- Can a period have more than one approved setting set? Today it can (see SPEC Q-16).

