# Spec: Supplier Evaluation (VMS Release 1)
Owner: Chandra LIE · Version: 1 (draft, extracted from PRD v0.3 and FD v0.3) · Date: 14 Dec 2026

Requirement IDs (REQ-xxx) are from the PRD section 6. Function IDs (F-xx) are from the FD section 2. Open items OPEN-1 to OPEN-9 are from the FD section 4. Questions added during this extraction are numbered Q-01 onwards in "Open questions".

## 1. Users and roles
From FD 5.2 (draft in Explore, final in Realize). C = create, R = read, U = update, D = delete, A = approve.

| Role | Who | Can see | Can edit / approve |
|---|---|---|---|
| Purchasing evaluator | Kelvin JORGI and the Purchasing evaluators | Data, settings, runs (all states), review lists, flags, reports, own audit entries | Uploads and syncs (C R U); settings and formulas in draft (C R U); scoring runs (C R); review and flags (C R U); runs in draft, notes (C R U) |
| Purchasing Div. Head | Chandra LIE | Everything the evaluator sees, incl. every exclusion | Approves settings, flags and runs (A); approves and locks runs |
| Purchasing viewer (buyers) | Buyers | Settings (R), scoring (R), review and flags (R), reports of **locked runs only** | Nothing |
| Management viewer | Management | Data (R), settings (R), scoring (R), review and flags (R), reports of **locked runs only** | Nothing |
| Admin (PMO) | PMO | Data (R), all runs (R), reports | Settings and formulas (C R U); users, roles and audit (C R U D) |

Notes:
- Buyers have no access to F-01 (data load and feeds); management has read access. Users and audit (F-10): evaluator reads own entries; Div. Head reads; buyers and management none.
- Login is the company login (provider to confirm, Q-02). Role check on every screen and every API call (REQ-022). No supplier login.

## 2. Steps, in ITG's own words
TO-BE flow from FD section 3.
1. **Data preparation.** The evaluator uploads SAP data (supplier, PO lines with PO status, GRPO receipts), the holiday list and, until the sync works, the Delivery spreadsheet. Every file is shown as a preview with its row errors before it is saved. NCF records come from the NCF platform API every day. Later, SAP and MIS data come in by read-only feed instead of the monthly upload.
2. **Scoring run.** The evaluator opens the period (usually Jan-Jun or Jul-Dec; any dates since 16 Dec 2026), checks the settings, flips the AND / OR scope switch to compare, and runs a draft: scope, 4 scores, total, grade.
3. **Review.** The evaluator works through the non-standard price list and the flags, excludes invalid lines with a reason, adds notes, and submits the run.
4. **Approve, lock and report.** The Purchasing Div. Head sees every exclusion, approves and locks the run. The PCH report and scorecards are downloaded, and Purchasing takes the action that goes with each grade.

## 3. Rules

### 3.1 Data load, preview and feeds (F-01; REQ-001 to REQ-006)
- Uploads: Supplier, PO lines (with PO status), GRPO receipts, Delivery spreadsheet (lead times), holidays. **No NCF upload:** NCF records come only from the NCF platform API (confirmed by the user, 15 Dec 2026). They enter through one sync entry (JSON records in the platform's shape, logged as an "NCF platform" batch); there is no NCF upload screen. Until the sync runs (Q-34), the showcase holds the Excel prototype's dummy NCF sheet, masked, sent through that same entry.
- Every file is shown as a **preview with row errors** before saving: missing columns, unknown codes, bad dates.
- Saved rows go in as **one batch**. Loading the same rows again changes nothing (upsert by key).
- Key of a PO line = PO no. + line no. Keep the SAP DocEntry when a feed provides it.
- Every upload and every sync is logged (source, rows, errors, user, time).
- Feeds are read-only and write into the **same tables** as the uploads:
  - NCF platform: API, daily.
  - Delivery spreadsheet (Google Sheet): automatic sync, lead time per supplier and item.
  - SAP B1 (Service Layer, through n8n, see DECISIONS) and MIS: replace the monthly upload once connected.
- Codes (vendor, item) come from SAP. Never create local codes.

### 3.2 Settings, parameters and formulas (F-02; REQ-007)
- Period: any first and last day, chosen when the period is made (changed 16 Dec 2026, DECISIONS); Jan-Jun and Jul-Dec are the usual choice. The scope limits are the same whatever the length.
- Every metric is a setting Purchasing can edit: weights (default 35/35/20/10), grade bands, points, score bands (quality table, response days), thresholds, tolerance, price settings, working-day calendar.
- Formulas are **chosen from a list of variants built into the system** (for example Price conversion: points ÷ (2 × lines), or within-allowance = 100). A new variant is added by the builder after a change request and then becomes selectable. No free-text formula editor (OPEN-9).
- Settings are **copied into each run** and cannot change after the run is locked.
- Setting changes are in the audit trail.

### 3.3 Scope and vendor groups (F-03; REQ-008, REQ-009)
- Two tests: (a) PO value in the period ≥ Rp 50,000,000; (b) GRPO receipt lines in the period ≥ 10.
- Each test can be switched on or off; the two are combined with AND or OR.
- The AND / OR switch on the run screen shows both results side by side: suppliers, PO value covered, grade counts, and the suppliers only OR adds. The rule chosen at approval is saved with the run.
- Out-of-scope suppliers are listed with the reason.
- **Which POs count in the PO value** (Settings, Scope; user decision 22 Dec 2026, Q-05): **every PO** (default "All POs, converted at our rates"). A PO in another currency is converted at the rate Purchasing sets per currency (IDR for 1 unit, Settings, Scope, Currency rates); each run keeps the rates it was made with. A currency without a rate counts at the IDR amount SAP gives (PO Line Total (LC)); a line with neither is left out. A line whose amount already equals SAP's IDR amount is in IDR already and is not converted again. Each case is listed in the run's data issues, and so is a rate that gives more than 25 % away from SAP's own IDR amount. Other choices: "All POs, at the IDR amount SAP gives", "POs in IDR only" (Release 1).
- Finding on the SAP export of 22 Dec 2026 (Nov-Dec 2026): with "IDR only" none of the 43 Import suppliers is in scope; with all POs 8 are. In that export the amount of every USD, CNY and EUR line is already in IDR (equal to SAP's IDR amount), so they count at SAP's IDR amount and our rates are not applied to them (Q-54, user decision: keep SAP's IDR amount).
- Vendor groups: each of the 9 groups has two switches, **Show** (appears in lists and reports) and **Score** (gets a score). Default: all on, including V. Local Timber and V. Import Timber.
- **Since 24 Dec 2026 (user request, Q-57):** single suppliers have the same two switches (Settings, Vendor groups, "Single suppliers"). A supplier's own switch wins over its group's; "Follow group" removes it. **Score** is frozen with each run (a locked run never changes). **Show** follows the current settings: switching a group or a supplier off hides it at once in every run, locked ones included, and the PCH report ranks without it; its scores are kept. Runs made before the switch to SAP group codes find their groups by name.
- **Which POs count, since 24 Dec 2026 (user decision, Q-05):** every PO, in any currency, at the IDR amount SAP gives per line (LineTotal). The app keeps no rates; the own-rate table is gone from Settings (runs made with it keep their copy).
- Reference, H1 2026, all groups: AND = 119 suppliers, 73.1% of PO value; OR = 254 suppliers, 97.6%.

### 3.4 Delivery score (F-04; REQ-010)
**Since 22 Dec 2026 (Release 1.1 slice 17, formula "Due vs actual date", DELIVERY_DUE_VS_ACTUAL; user request, owner to confirm Q-46, Q-47, Q-50):** no lead time anywhere. Every choice below is a setting (Settings, Scoring tables, Delivery); the defaults are the interim answers in docs/DECISIONS.md.
- Local / Import comes from the vendor group name ("Import" in the name = Import).
- **Local:** due = ETA on the PO line in SAP (default the first ETA; option latest, or the PO line delivery date); came = arrival registered in MRReg (ATA; option GRPO).
- **Import:** due = ETD on the PO line, else on the PO header (Q-50; default first; option latest, or the PO line delivery date); came = departure in Spreadsheet P1 (ATD; option MRReg arrival or GRPO). A P1 row without quantity, or for the whole PO, counts as the full line.
- A line has **come** on the date its quantity, added up over its deliveries oldest first, first reaches 95 % of the quantity ordered. Cancelled MRRegs and GRPOs are left out; GRPO counts the good quantity (received − returned).
- **Days late** = came − due (calendar days). After the tolerance (default 0 days) the band table gives the points (default: up to 0 days late = 100, later = 0).
- A line belongs to the period by its due date. **Delivery = average points of the lines counted.**
- **Not counted** (listed with the reason): no due date (default; option: use the PO line delivery date) — such lines show when their PO is dated in the period, and each supplier with any gets a data issue; not come yet (default even when past due, so a feed not loaded yet costs no points; option: count as late with the days so far); ordered quantity 0; PO Cancelled.
- Each run freezes the formula, its settings and the formula in words; later edits change the next run only (slice 18).
- On the SAP export of 22 Dec 2026 (local copy, Nov-Dec 2026): 1,910 Local lines came and were counted (average 57.8 points), 2,519 Local and 170 Import lines had no ETA / ETD; no Spreadsheet P1 is loaded yet, so no Import line can be counted.

**Release 1 rule (formula DELIVERY_ON_TIME_COMPLETE; inactive since 22 Dec 2026, kept only for runs made with it):**
- Score = PO lines on time and complete ÷ PO lines due in the period × 100.
- A line counts only when it has **at least one GRPO and its PO is Closed** in SAP. Other lines are listed as "not counted yet".
- Due date = the later of (a) the PO line delivery date (PR required date) and (b) PO date + lead time.
- Lead time: from the Delivery spreadsheet. If none: estimate from past receipts = median per supplier + item where there are 3 or more POs, otherwise per supplier, **rounded up** to 7 / 14 / 21 / 30 / 45 / 60 / 90 / 120 / 150 days.
- On time and complete = good qty received by the due date ≥ 95% of qty ordered. No tolerance days.
- Example: ASIATECH H1 2026 = 13 of 14 = 92.9, if both POs are Closed.

### 3.5 Quality score (F-05; REQ-011)
- Per item code: reject % = rejected qty ÷ received qty. Rejected = NCF returned qty. Received = GRPO qty + NCF rejected qty.
- Supplier rate = Σ(item reject % × POs of the item) ÷ Σ POs.
- Score table (default, editable): ≤0.5% → 100; ≤1% → 90; ≤2% → 80; ≤5% → 70; ≤10% → 60; ≤20% → 50; ≤30% → 30; >30% → 0.
- Goods on GRPO in the period and no NCF → 100. No GRPO → n/a.
- VOID NCFs are ignored.
- Control (OPEN-5, agreed): a default flag rule "SAP return with no NCF" (see 3.10).
- Example: ASIATECH low-temp glue 450 of 1,900 rejected (23.7%); weighted rate 15.2% → 50.

### 3.6 Responsiveness score (F-06; REQ-012)
- Per NCF sent in the period: working days from sent date to a complete reply (cause, fix, prevention).
- Points (default, editable): 0-2 days → 3; over 2-4 → 2; over 4-7 → 1; over 7 or no reply → 0.
- An NCF without a reply at period end scores 0 once 7 working days have passed; otherwise it is not scored in this run.
- Score = points ÷ (3 × NCFs scored) × 100.
- Goods on GRPO and no NCF → 100. No GRPO → n/a.
- Working-day calendar is a setting (Mon-Fri or Mon-Sat, plus holidays). Default still to choose (OPEN-2).

### 3.7 Price score and non-standard review (F-07; REQ-013, REQ-014, REQ-015)
- Item key = item code + UoM. Unit price = line total ÷ qty.
- **Non-standard:** unit price more than 20% above or more than 20% below the item median (all suppliers, all loaded months). Exactly ±20% is standard. Non-standard lines go to the review list; the evaluator flags each one before it is excluded.
- A "real price change" flag on a non-standard line: the line is scored against the base like any line (OPEN-6, agreed).
- ~~An item is scored only if it has more than 5 standard purchases in the period.~~ **Since 24 Dec 2026 (user decision, Q-56): no such gate.** The scope test (PO value Rp 50,000,000 and/or 10 receipt lines) is the gate; every in-scope supplier with a PO line in the period gets a Price score.
- **No base (Q-56):** a standard line with no standard purchase of the item in the 6 months before (only bought in this month) gets **full points** (2 of 2; 100 in either variant). Runs frozen before keep "not scored, no base".
- **Currency (Q-05, 24 Dec 2026):** every PO line takes part at SAP's IDR amount (LineTotal), in any PO currency; the supplier page shows the PO currency and SAP's rate (IDR amount ÷ amount in the PO currency). A line without an IDR amount is "no value".
- Base price = average unit price of the item, all suppliers, in the **nearest earlier month** with standard lines, up to 6 months back. Lines of the same day or the same month are never a base for each other.
- Allowance = 0.5% × months back.
- Points per line: above the allowance → 0; from 0% to the allowance → 1; cheaper than the base → 2.
- Score = points ÷ (2 × lines scored) × 100 (formula variant selectable, 3.2). Default variant must be chosen before the first run (OPEN-1).
- Reference: H1 2026 has 1,411 non-standard lines; Price average 41.3; 84 of 119 in-scope suppliers below 60.

### 3.8 Total and grade (F-08; REQ-016)
- Total = Σ(score × weight) ÷ Σ(weights of the scores that have data). A score of n/a gives its weight to the others pro rata.
- Grade A-E from the grade bands (setting). Band cut-offs: see Q-01.
- Proposal under OPEN-3: grade only when Delivery has data; otherwise "not enough data". Not yet decided.

### 3.9 Run, review, approve and lock (F-08; REQ-017, REQ-018, REQ-021)
- 16 Dec 2026 (Q-41, owner to confirm): the approve-and-lock step is switched off for now; runs stay drafts and every role that reads runs sees them.
- The evaluator runs drafts, adds notes and excludes invalid lines with a reason. The Purchasing Div. Head sees every exclusion.
- A locked run never changes. A re-run creates a new version.
- Action by grade (Pedoman Rev 07):
  - A / B: keep and improve.
  - C: written warning + corrective action, target B.
  - D: written warning + corrective action, target C.
  - E: removal.
- Trial round Jan-Jun 2027: grade E gets an improvement letter only (trial flag setting).

### 3.10 Flag rules (F-11; REQ-023)
- The evaluator creates flag rules in Settings with: name; what to flag (supplier, item, vendor group, PO line); condition; action.
- Condition types (to confirm in WOZ S2): listed suppliers, listed items, price change over x%, Delivery or Quality below x, no NCF but SAP return.
- Action: either only mark the line, or also hold it from scoring until reviewed.
- Flags show on the review list, scorecard and PCH report. Each flag can be cleared with a note.
- Flag rules are saved with the run like other settings.
- Default rule at go-live: "SAP return with no NCF" (OPEN-5).

### 3.11 Reports (F-09; REQ-019, REQ-020)
- **Supplier scorecard:** drill-down from each score to the PO, GRPO and NCF lines behind it; the previous period; the action for the grade; PDF download.
- **PCH report:** rank, supplier, vendor code, vendor group, country type, largest-value item in the period (code, name, PO value, share of the supplier's PO value), PO value, receipts, 4 scores, total, grade, action. Filters; Excel export.
  - Country type = Import when the vendor group name contains "Import", otherwise Local.
- Also at go-live: non-standard price review list (screen, Excel), out-of-scope and data issue list (screen, Excel). Other reports can be added later.

### 3.12 Users and audit trail (F-10; REQ-022)
- Company login; role check on every screen and API.
- Audit trail of uploads, syncs, setting changes, flags, exclusions and approvals: who, when, before and after. Kept with each run.

### 3.13 Non-functional (FD section 7)
- Business hours availability; daily database backup with point-in-time restore; each locked run also exported to the project folder.
- Volume per period: about 15,000 PO lines, 18,000 receipts, 400 NCFs, 570 suppliers.
- Upload preview under 30 seconds; a full run under 2 minutes. Long runs go to a background job (GitHub Actions).
- Secrets only in hosting settings; feeds read-only; SAP stays read-only.
- English labels as in the scoring rules; Rupiah and dates in Indonesian format; laptop browser. Bahasa labels if PCH asks.
- Locked results kept at least 5 years (to confirm).

## 4. Screens
From FD section 10 (Vercel preview screens) and the PRD section 8 reports.

| Screen | Who uses it | What it shows | What they can do |
|---|---|---|---|
| Upload and preview | Evaluator | File preview with row errors; upload and sync log | Upload Supplier, PO lines, GRPO, lead times, holidays; save a clean batch |
| Settings | Evaluator (draft), Div. Head (approve), Admin | Period, weights, bands, points, thresholds, tolerance, price settings, calendar, formula variants, vendor-group Show / Score switches | Edit and save settings; choose formula variants |
| Flag rules | Evaluator, Div. Head | List of flag rules and their conditions | Create, edit and switch off flag rules |
| Run | Evaluator, Div. Head | Scope result, AND / OR comparison side by side, 4 scores, total, grade per supplier; run state and version | Run a draft; flip AND / OR; submit; approve and lock (Div. Head) |
| Review and flags | Evaluator, Div. Head | Non-standard price list, flagged lines, exclusions with reasons | Flag lines; exclude with reason; clear a flag with a note; add notes |
| Out-of-scope and data issues | Evaluator | Suppliers not scored and why; "not counted yet" lines; upload errors | Read; Excel export |
| Supplier scorecard | All roles (viewers: locked runs only) | 4 scores with drill-down, total, grade, action, previous period | Download PDF |
| PCH report | All roles (viewers: locked runs only) | Ranking with all PCH columns | Filter; Excel export |
| Users and audit | Admin (full), Div. Head (read), evaluator (own) | Users, roles, audit trail | Manage users and roles (Admin) |

## 5. Done when (yes / no checks per slice)
Built from the FD WOZ results (section 9) and the PRD acceptance criteria. Slice numbers refer to `docs/PLAN.md`.

**Slice 1: Login, roles, audit**
- [ ] A buyer cannot open the upload screen or call the upload API.
- [ ] A buyer or management viewer sees only locked runs.
- [ ] Every save writes an audit entry with user, time, before and after.

**Slice 2: Uploads with preview**
- [ ] A file with a missing column is rejected in the preview, with the column named.
- [ ] Rows with an unknown vendor code or a bad date are listed in the preview and not saved.
- [ ] Loading the same PO file twice leaves the row count and values unchanged.
- [ ] Every upload appears in the upload log.

**Slice 3: Settings, vendor groups, flag rules**
- [ ] Changing a weight or band in draft settings does not change a locked run.
- [ ] Switching Score off for a vendor group removes its suppliers from scoring but keeps them in lists while Show is on.
- [ ] A flag rule "listed supplier" marks that supplier's lines on the review list.

**Slice 4: Scope and AND / OR**
- [ ] On H1 2026 data, all groups: AND = 119 suppliers (73.1% of PO value); OR = 254 suppliers (97.6%).
- [ ] The comparison lists the suppliers only OR adds.
- [ ] Every out-of-scope supplier has a reason.

**Slice 5: Delivery**
- [ ] ASIATECH H1 2026: the line with no GRPO is "not counted yet"; Delivery = 13 of 14 = 92.9 (both POs Closed).
- [ ] A line with 94% of qty by the due date is not on time and complete; 95% is.
- [ ] A lead-time estimate of 16 days is rounded up to 21.

**Slice 6: Quality and Responsiveness**
- [ ] ASIATECH Quality = 50 (glue 450 of 1,900 rejected, weighted rate 15.2%).
- [ ] KOHLER (goods on GRPO, no NCF): Quality 100, Responsiveness 100.
- [ ] A supplier with no GRPO in the period shows n/a for both.
- [ ] A VOID NCF changes nothing.

**Slice 7: Price and non-standard review**
- [ ] A line exactly 20% above the item median is standard; 20.01% is non-standard and on the review list.
- [ ] Two lines of the same item in the same month never use each other as the base.
- [ ] An item with 5 standard purchases in the period is not scored; with 6 it is.

**Slice 8: Total, grade, run, lock**
- [ ] A supplier with Responsiveness n/a has its total computed over the other weights only.
- [ ] A locked run cannot be edited by any role; a re-run creates version 2.
- [ ] The Div. Head sees every exclusion and its reason before approving.
- [ ] In the Jan-Jun 2027 trial round, grade E shows "improvement letter".

**Slice 9: Reports**
- [ ] ASIATECH on the PCH report: country type Local; top item glue 392 NS D2 at 49% of its PO value.
- [ ] Each score on the scorecard drills down to its PO, GRPO and NCF lines.
- [ ] The scorecard downloads as PDF; the PCH report exports to Excel.

**Slice 10: Read-only feeds**
- [ ] The daily NCF sync loads new NCFs, and running it twice changes nothing.
- [ ] A change in the Delivery Google Sheet appears in lead_time after the next sync.
- [ ] A SAP batch sent by n8n without a valid API key is refused; a valid one lands in the same tables as the upload.
- [ ] Every sync appears in the sync log with rows and errors.

**Slice 11: Migration and recompute**
- [ ] H1 2026 recompute: 0 mismatches against the Excel prototype.
- [ ] Database restore test passes (Level 3).

## 6. Data
Use made-up examples only. Claude Code adds `id`, `created_at`, `updated_at`, `created_by`, `updated_by` and `deleted_at` to every table. Types below are proposals; confirm against the upload templates. No field holds personal data except user records (name, email) in the login and audit tables.

### Tables
From FD 5.1. **The database design is now `docs/ERD.md`** (draft v1, 14 Dec 2026), built in migration `0003_core_schema.sql`. Where this table and the ERD differ, the ERD wins: for example `upload_batch` and `sync_log` are one table, `import_batch`, and PO lines are split into `purchase_order` and `po_line`.

| Table | Field | Meaning | Type | Required | Example | Personal data? |
|---|---|---|---|---|---|---|
| supplier | vendor_code | Vendor code from SAP | text | yes | V-0001 | no |
| | name | Supplier name | text | yes | PT Contoh Lem | no |
| | vendor_group | One of the 9 SAP vendor groups | text | yes | V. Local Material | no |
| | country_type | Import if vendor_group contains "Import", else Local (derived) | text | yes | Local | no |
| item | item_code | Item code from SAP | text | yes | ITM-1001 | no |
| | description | Item name | text | yes | Glue low temp | no |
| | uom | Unit of measure | text | yes | KG | no |
| | item_group | SAP item group | text | no | Glue | no |
| po_line | po_no, line_no | Key of a PO line | text, integer | yes | 260000001, 0 | no |
| | po_date | PO date | date | yes | 2026-02-03 | no |
| | po_status | Open / Closed (header or line: OPEN-4) | text | yes | Closed | no |
| | vendor_code, item_code | Links to supplier and item | text | yes | V-0001, ITM-1001 | no |
| | qty | Qty ordered | numeric | yes | 100 | no |
| | line_total | Line value | numeric | yes | 12,500,000 | no |
| | currency | Currency | text | yes | IDR | no |
| | required_date | PO line delivery / PR required date | date | no | 2026-02-20 | no |
| | sap_doc_entry | SAP DocEntry, when a feed provides it | integer | no | 4521 | no |
| grpo_receipt | grpo_no, grpo_date | GRPO document and date | text, date | yes | 270000010, 2026-02-18 | no |
| | po_no, line_no | PO line received | text, integer | yes | 260000001, 0 | no |
| | qty, returned_qty | Qty received and returned | numeric | yes | 95, 0 | no |
| lead_time | vendor_code, item_code | Supplier, and item (optional). Unused since 22 Dec 2026 (slice 17): no upload, no list, not read by the scoring; the table and its rows are kept | text | vendor yes, item no | V-0001, ITM-1001 | no |
| | lead_time_days, valid_from | Agreed lead time and start date | integer, date | yes | 21, 2026-01-01 | no |
| ncf | ncf_no, status | NCF number and status (VOID ignored) | text | yes | DUMMY-001/I/2027, CLOSED | no |
| | vendor_code, po_no | Supplier and PO | text | yes | V-0001, 260000001 | no |
| | sent_at, responded_at | Sent and reply dates | timestamp | sent yes | 2027-01-10 | no |
| | reply_complete | Reply has cause, fix and prevention | boolean | yes | true | no |
| ncf_item | item_code, qty_received, qty_defect, qty_return | Items on the NCF | text, numeric | yes | ITM-1001, 1900, 450, 450 | no |
| vendor_group_setting | vendor_group, show, score | Show / Score switches | text, boolean | yes | V. Import Timber, true, true | no |
| holiday | date, name | Non-working days; names as in the SKB 3 Menteri (libur nasional, "Cuti bersama …" for collective leave) | date, text | yes | 2027-01-01, Tahun Baru 2027 Masehi | no |
| mrreg_line | mrreg_no, line_no, sap_doc_entry, mrreg_date | Material receipt registration line (17 Dec 2026, Q-43): key, MRReg Entry, date | text, integer, integer, date | key yes | MR-2026-00123, 0 | no |
| | vendor_code, item_code, po_no, po_line_no | Supplier and item (must be loaded); the PO as written (need not be loaded; linked when it is) | text | supplier, item yes | V-0001, ITM-1001, 260000001 | no |
| | qty_reg, open_qty_reg, uom | Registered quantity, quantity not yet received by a GRPO | numeric, text | qty_reg yes | 400, 0, KG | no |
| source_record | data type, key, version, record (JSONB), hash, batch, source | The original record of every loaded row, all fields, one version per change (22 Dec 2026, A1, A2). Personal-data fields are dropped before saving (Q-49) | text, integer, jsonb | yes | po, "4500012345\|0", 2 | no (personal fields never stored) |
| po_line (added 22 Dec 2026) | eta, eta_first, etd, etd_first, required_date_first, pr_no, pr_date, pr_required_date, line_total_idr; purchase_order.etd_header, etd_header_first | Dates of the new Delivery rule, first and latest value; the PR behind the line; SAP's IDR amount | date, text, numeric | no | 2026-11-20 | no |
| evaluation_line (view, not a table) | po_line_id, po_no, line_no, dates first and latest (required, ETD, ETA, ATA, ATD, GRPO), ordered / arrived / received / returned qty, arrival_detail, receipt_detail, departure_detail, dq_flags | Built from po_line, mrreg_line, grpo_line and p1_line (slice 16, B1-B5): one row per PO line, cancelled MRReg / GRPO left out. Data problems: No ETA (Local), No ETD (Import), Received no ATD (Import), Received without MRReg, Arrival before PO date, ETA / ETD before PO date, Registered / Received more than ordered | dates, numeric, jsonb, text[] | n/a | 260013656, 1, 2027-01-13 | no |
| p1_line | po_no, po_line_no, reference, atd, atd_first, qty, vendor_code | Spreadsheet P1 (22 Dec 2026, provisional, Q-48): ATD of Import shipments; linked to purchase_order / po_line when loaded | text, integer, date, numeric | po_no, atd yes | 4500012345, 0, BL-2026-0042, 2026-01-12 | no |
| saved_view | user, screen, name, state (JSONB) | A person's named view of a table: search, sort, filters, rows per page (17 Dec 2026) | text, jsonb | yes | pch-report, "Local, grade C and below" | no (belongs to a user; only they see it) |
| setting_set | period, parameters (JSONB), chosen variants | Settings of a period; copied into each run | text, jsonb | yes | 2027-H1 | no |
| formula_variant | code, name, description | Built-in formula variants | text | yes | PRICE_POINTS_DIV_2 | no |
| flag_rule | name, target, condition (JSONB), action | Flag rules | text, jsonb | yes | SAP return no NCF | no |
| score_run | period, version, status, approved_by, locked_at, settings snapshot (JSONB) | One scoring run | text, integer, jsonb | yes | 2027-H1 v1 Draft | approved_by = user |
| supplier_score | run, vendor_code, 4 scores, total, grade, action | Result per supplier | numeric, text | yes | 92.9, 50, n/a, 100, 64.8, D | no |
| line_result | run, source line, counted / excluded, reason, points | Line behind each score (drill-down) | text, numeric | yes | counted | no |
| flag | run, line, rule, note, cleared_by | Flags raised in a run | text | yes | | cleared_by = user |
| upload_batch | source, rows, errors, user, time | Upload log | text, integer, jsonb | yes | PO lines, 15,250 rows | user |
| sync_log | source, rows, errors, time | Feed log | text, integer, jsonb | yes | NCF API, 12 rows | no |
| audit_log | action, before, after, user, time | Audit trail | text, jsonb | yes | setting change | user |

### Where data comes from
| Data | Source |
|---|---|
| Supplier, item, PO lines, GRPO receipts | SAP B1 (read-only): upload at go-live, later Service Layer via n8n into this app's API |
| NCF and NCF items | NCF platform API (read-only, daily). No file upload |
| Agreed lead times | Delivery spreadsheet (Google Sheet, Purchasing): sync, or upload until the sync works |
| Holidays, vendor-group switches, settings, formula variants, flag rules | This app (Settings) |
| Runs, scores, flags, logs | This app |
| MIS data | MIS, later release (direction to confirm, Q-04) |

Opening data (PRD 9.2): PO lines and GRPO receipts from 6 months before the first scored period (price base and lead-time estimate need history): Jan-Dec 2026 for the dry run, then monthly. NCF records from the NCF platform go-live.

### Statuses
| Status | Meaning | Who moves it to the next status |
|---|---|---|
| Draft | Run computed; evaluator can re-run, flag, exclude and add notes | Evaluator submits |
| Submitted | Waiting for the Div. Head | Div. Head approves (or sends back: Q-09) |
| Approved and locked | Never changes; viewers can see it; re-run makes a new version | Nobody (a new version starts as Draft) |

## Open questions
From the FD (status as written in FD v0.3):
- **OPEN-1 (Price formula default):** points ÷ (2 × lines) gives 50 to a supplier whose prices never change. PCH chooses the default variant before the first run. **Not decided.**
- **OPEN-2 (Working days):** Mon-Fri or Mon-Sat. Answer: make it a selectable setting. **Default still to choose.**
- **OPEN-3 (OR rule, Price-only grades):** under OR, a supplier with PO value but no GRPO is graded on Price alone (NAPIER PINE Rp 4.4 bn → 33.3 = E; 19 suppliers in H1 2026). Proposal: grade only when Delivery has data. **No answer.**
- **OPEN-4 (PO status):** document or line "Closed"? Answer: all SAP columns will be imported. **Still need: which status counts.**
- **OPEN-5 (no NCF = 100):** answered: default flag rule "SAP return with no NCF".
- **OPEN-6 ("real price change" flag):** answered: scored against the base like any line.
- **OPEN-7 (Delivery spreadsheet):** answered: Google Sheet. **Still need:** file owner, column list, and how this app gets read access.
- **OPEN-8 (SAP and MIS feeds):** answered: n8n queries SAP and sends the data to this app with an API key. **Needs a decision record and DX lead approval** (n8n is not in the standard stack), and n8n must call this app's API, not write to the database directly (CLAUDE.md sections 3, 6, 10).
- **OPEN-9 (editable formulas):** answered: selectable formula variants.

Added during extraction:
- **Q-01 Grade bands:** the PRD and FD name grade bands A-E but give no cut-offs. Copy the default values from the BRD / Excel prototype Parameters tab into section 3.8.
- **Q-02 Company login:** which provider (Google Workspace, Microsoft Entra ID, other)? *Interim (14 Dec 2026): a dummy development login is used until this is answered; it is refused in production (DECISIONS).*
- **Q-03 People:** builder, reviewer(s), PMO Manager, DX lead and the handover owner are not named.
- **Q-04 MIS direction:** PRD 9.1 says Supplier Evaluation → MIS (locked results); FD section 6 says MIS → Supplier Evaluation (master and transaction data). Which one?
- **Q-05 Currency:** PO lines carry a currency. How are non-IDR lines converted for the Rp 50,000,000 scope test, PO value and the PCH report? Is Price compared only within one currency? **Since 22 Dec 2026 (slice 19):** SAP gives the IDR amount per PO line, and the scope test can use it (Settings, Scope, "Which POs count"). **Answered 22 Dec 2026 (user):** every PO counts, converted at rates Purchasing sets in Settings (see 3.3). Price still compares IDR lines only. **Changed 24 Dec 2026 (user): "currency should follow SAP"** — PO value and Price both use SAP's IDR amount for every currency; no own rates.
- **Q-55 SAP data written by n8n into the database (24 Dec 2026, user decision: "overwrite the rules").** n8n runs the six [VMS-EVAL] SAP Service Layer queries and writes each answer into a table of schema `sap` (`vms_suppliers`, `vms_items`, `vms_po_lines` for the v2 PO query, `vms_mrreg_lines`, `vms_grpo_lines`, `vms_grpo_returns`), columns = the query aliases, key = SAP DocEntry + line. Data sources "SAP table: …" (address `sap:<table>`) load them into the app with the checks of a file upload; "Load all SAP tables" or the nightly load. GRPO returns are summed per GRPO line into its returned quantity. The ETA is the latest revision (ETA rev 2, rev 1, ETA); SAP's first ETA is kept as the original. NCF keeps coming from the NCF platform's API. See DECISIONS 24 Dec 2026 and README "SAP tables".
- **Q-56 Price without n/a (24 Dec 2026, user):** "we have a threshold of value 50mil and/or 10 transaction … possibility of having no price is impossible". Answered as in 3.7: no purchase-count gate, full points without a base. Still n/a: a supplier in scope with no PO line in the period (in scope by receipts only), or whose every line is non-standard (on the review list).
- **Q-57 Show switches on runs (24 Dec 2026, user):** "even in the setting internal already off it still shown on the runs". Cause: runs look up the group switches they froze by group code, and the codes changed to SAP codes ("V. Internal Group" → "113") after the runs were made; an unknown code counted as on. Fixed as in 3.3 (Show live, lookup by id, code or name).
- **Q-54 Amount in the PO currency (22 Dec 2026):** the SAP export sends "Line Total" in IDR for every PO, also those in USD, CNY or EUR. **Answered 22 Dec 2026 (user): keep SAP's IDR amount.** The feed is not asked for the amount in the PO currency; foreign POs count at SAP's IDR amount. Our rates apply only to a line that has no IDR amount from SAP.
- **Q-06 Period date basis:** which date puts a line in the period for each test: PO date for PO value, GRPO date for receipt lines, due date for Delivery, PO date for Price?
- **Q-07 Lead-time estimate above 150 days:** what if the median is over 150 days: keep the actual value or cap at 150?
- **Q-08 "POs of the item" in Quality:** count of distinct POs of that supplier and item in the period?
- **Q-09 Send back:** can the Div. Head return a Submitted run to Draft, or only approve?
- **Q-10 reply_complete:** does the NCF platform API actually record whether a reply is complete? (The Dec 2026 prototype review found completeness was not recorded.)
- **Q-11 Test data:** the acceptance checks use real H1 2026 SAP data (supplier names and values). The playbook says previews use made-up data. Decide whether real business data may be loaded on a Neon test branch, or use a masked copy. See DECISIONS.
- **Q-12 Retention:** 5 years of locked runs (to confirm) against Neon's free 1 GB storage. See PLAN risks.

Added during the setup review (14 Dec 2026, CLAUDE.md section 8 step 1):
- **Q-13 Lines never delivered:** a Delivery line counts only with at least one GRPO and a Closed PO (3.4). A line far past its due date with no GRPO stays "not counted yet" forever, so a supplier that never delivers is not penalised on Delivery (and under OPEN-3 may get no grade at all). Should an overdue line with no GRPO count as late after a set number of days, or at period end? **Finding 15 Dec 2026 (H1 2026 comparison):** the Excel prototype counts such lines as failed ("Not arrived", 533 lines); this is the only rule difference left on Delivery (35 suppliers in scope differ; all others match). Matching the Excel means counting a line with no GRPO as late once it is due in the period. **Answered 15 Dec 2026 (user, build session): no.** A line with no GRPO is not counted (stays "not counted yet"), as SPEC 3.4 says. This is a deliberate difference from the Excel prototype; the H1 2026 acceptance comparison excludes those lines. Owner (Chandra LIE) to confirm.
- **Q-14 Price median window:** the non-standard test uses the median over "all loaded months" (3.7). The review list then depends on how much history was loaded when the run started, so a re-run after loading more months can classify lines differently, and the H1 2026 recompute only matches Excel if the same months are loaded. Fix the window (for example the period plus the 6 months before)?
- **Q-15 Lead-time days:** is "PO date + lead time" (3.4) in calendar days or working days? Which `lead_time` row applies when several exist: the latest `valid_from` on or before the PO date?
- **Q-16 Approving settings and flags** (16 Dec 2026: settings are general with no approval, see Q-41): the role table says the Div. Head approves settings and flags, but no settings status (draft / approved) or flow is described, and Admin can also create and update settings. Do settings need their own approval, or is approving the run (which copies the settings) enough? Should Admin edit scoring settings at all?
- **Q-17 Deleting audit entries:** the role table gives Admin D (delete) on audit. A Level 3 app needs an unbroken history of who changed what. Proposal: nobody deletes audit entries; Admin only manages users and roles.
- **Q-18 Example in the Data section:** the `supplier_score` example "92.9, 50, n/a, 100, 64.8, D" does not add up. With default weights 35/35/20/10, the total is 75.0 if Price is n/a, or 77.8 if Responsiveness is n/a. Do not build a test from it; replace it with a worked example once Q-01 gives the grade bands.
- **Q-19 Which NCFs belong to a period:** for Quality and Responsiveness, is an NCF in the period by its sent date, or by the GRPO date of the goods it covers? (Extends Q-06.)
- **Q-20 Upload columns (slice 2):** the upload templates use this app's own column names (see the Upload screen, "Columns of this file", or `api/_lib/uploads/templates.ts`). Kelvin to compare them with the real SAP B1 exports and send one masked header row per file (supplier, item, PO lines, GRPO, lead times, holidays). Do the PO and GRPO exports include DocEntry?
- **Q-21 Receipts without a PO:** SAP allows a GRPO with no base PO. The database needs a PO line for every receipt line, so such lines are refused as row errors. Should they be loaded, and do they count anywhere?
- **Q-22 Date format in exports:** the app reads dates day first (31/01/2026) or as 2026-01-31. A file saved from an English-language Excel writes month first: 05/01/2026 would be read as 5 January instead of 1 May, without an error (13/01 and above are caught). Are all exports made on Indonesian-language Excel, or can SAP export ISO dates?
- **Q-23 Saving a file with some bad rows:** now the clean rows are saved and the rows with errors are skipped (SPEC 3.1: "listed in the preview and not saved"). The other choice is to refuse the whole file until every row is clean. Which one? With the current choice, a PO with one bad line has its other lines saved.
- **Q-24 Lines removed in SAP:** an upload adds and changes rows but never removes one. If a PO line is deleted in SAP after it was loaded, it stays in the app. Can that happen in practice, and should a full-period upload remove lines that are missing from it?
- **Q-25 Who sees the upload log:** the screen table (section 4) gives the Upload screen to the evaluator only, so that is how it is built. The API also lets the Div. Head, management and Admin read the log. Should they see it on a screen (for example inside "Out-of-scope and data issues")?

Added while building slice 3 (15 Dec 2026):
- **Q-26 Settings approval flow** (replaced 16 Dec 2026 by general settings, Q-41; kept for the record): built as: one draft per period; the evaluator or Admin edits it; the Div. Head approves; approved settings never change (the database refuses it); a change means "New draft from this". A new period copies the latest approved settings. Is this the flow PCH wants, and should Admin keep edit rights?
- **Q-27 Flag rule details:** (a) what a rule flags follows from its condition (listed suppliers → supplier, listed items → item, listed vendor groups → vendor group, price change and SAP return → PO line, Delivery/Quality below → supplier). "Listed vendor groups" was added because the rule target list has vendor group but no condition for it. (b) For "price change over x%", is x measured against the base price of SPEC 3.7? (c) Is "Delivery or Quality below x" checked on the supplier's score in the same run? Confirm in WOZ S2.
- **Q-28 Show off but Score on:** the two vendor-group switches are independent as SPEC 3.3 says. A group with Show off and Score on would get scores nobody sees in lists. Should Score be switched off automatically when Show is off?
- **Q-30 Draft re-runs:** each Run makes a new version (1, 2, 3 …) and older drafts stay readable. Should a new run replace the previous draft instead? (ERD size check: line results of old drafts will need clearing once scores are stored.)
- **Q-31 Coverage % and default rule:** "PO value covered" is measured against the IDR PO value of all suppliers in vendor groups with Score on. A new run starts with AND. Is that the base and default the Excel prototype uses (73.1% / 97.6% reference)?
- **Q-32 Out-of-scope screen:** SPEC section 4 has a separate "Out-of-scope and data issues" screen for the evaluator. It is built as tabs of the Run screen, which the Div. Head and Admin can also open. Is that fine? The download is a CSV file that opens in Excel, not an .xlsx file.
- **Q-33 Delivery details (interim, slice 5):** (a) good qty = received minus returned, on receipts dated on or before the due date + tolerance; (b) "Closed" = PO header status (OPEN-4); (c) a line is in the period by its due date (Q-06); (d) lead-time estimate = median days from PO date to the line's first receipt, over receipts before the period starts; (e) with no agreed lead time and no receipt history, the required date alone is the due date, and with neither the line is "not counted yet" and a data issue. Do these match the Excel prototype?
- **Q-34 NCF platform API (blocks slice 6 on real data):** needed from the NCF platform team: the API documentation or one sample response (made-up or masked), the base address, how this app signs in (API key or token; the key goes into Vercel settings, never into code or chat), how to ask for NCFs changed since a date, paging, the full list of status values, and whether a reply's completeness is recorded (Q-10). Also: which field holds the SAP vendor code, item code and PO number, so NCFs can be matched to suppliers, items and PO lines.
- **Q-35 Quality and Responsiveness details (interim, slice 6):** (a) an NCF is in the period by its sent date, Jakarta time (Q-19); (b) received qty = GRPO qty in the period + qty returned on NCFs in the period; (c) "POs of the item" = distinct POs behind that item's receipts in the period, at least 1 (Q-08); (d) the supplier's reject rate weighs each item by its POs, items with no NCF count as 0%; (e) a reply counts as complete unless the NCF platform says it is not (Q-10); (f) no reply: 0 points once more than 7 working days have passed by period end, otherwise not scored yet; all NCFs still open → n/a; (g) VOID NCFs are ignored. Do these match the Excel prototype?
- **Q-36 Price details (interim, slice 7):** (a) the median for the ±20% test uses the item's lines (item + UoM, all suppliers) in the period and the 6 months before it, not "all loaded months" (Q-14), so a re-run gives the same review list after more history is loaded; (b) a line is in the period by PO date (Q-06); only IDR lines of non-cancelled POs take part (Q-05); (c) base price = plain average of the unit prices of the standard lines in the base month (not weighted by quantity); (d) "more than 5 standard purchases" counts standard PO lines of all suppliers in the period; (e) lines with no quantity or no value are shown as not scored; (f) the points divisor is the highest point value (2 by default). Do these match the Excel prototype? Which months did the Excel median use for H1 2026? **Finding 15 Dec 2026:** with these rules and the Excel's rounding (change rounded to 6 decimals of the ratio), Price matches the Excel for all 116 suppliers in scope (0 mismatches).
- **Q-37 Receipts that return more than they receive (found 15 Dec 2026):** 2 receipt lines in the H1 2026 data have a returned qty larger than the GRPO qty. The upload refuses them as row errors, so 2 suppliers show one receipt fewer than the Excel, and one Delivery line differs. Are these SAP data errors to fix in SAP, or should the app accept them (net received below 0)?
- **Q-38 Slice 8 interim rules (built 15 Dec 2026, owner to confirm):** (1) Total = sum of score × weight over the scores that have data, divided by the sum of those weights (Responsiveness n/a uses the other three). (2) A grade is given whenever a total exists, even with one score only (OPEN-3 still open). (3) Actions: A and B "Keep and improve"; C "Written warning and corrective action; target grade B"; D the same with target grade C; E "Recommend removal"; E in the trial round "Improvement letter (trial round)". (4) Lines can be excluded only on Delivery (counted lines) and Price (counted or non-standard lines); Quality and Responsiveness keep the run's values. (5) A "hold from scoring" flag keeps the supplier's total, grade and action empty (or the line out of scoring) until it is cleared with a note; Submit is refused while one is open. (6) A non-standard price line marked "real price change" is scored against its base like a standard line. (7) Send back (Q-09 interim): the Div. Head returns a submitted run to draft with a note. (8) The Div. Head's approval is refused if the number of exclusions changed since the approval dialog opened. (9) The flag rule "SAP return without NCF" is skipped with a data issue while no NCF data is loaded.
- **Q-39 Responsiveness when a supplier had no NCF (found 15 Dec 2026):** SPEC 3.6 and the WOZ-accepted KOHLER check say goods on GRPO and no NCF → Responsiveness 100. The Excel prototype gives n/a instead (its total then uses the other three weights). On H1 2026 this affects 59 of the 116 suppliers in scope; with the Excel rule 13 grades would change (mostly one grade down). **Answered by the user, 15 Dec 2026: keep 100 as in SPEC 3.6** (owner to confirm). The Excel's n/a is a known, accepted difference in the H1 2026 comparison. Related finding: one supplier (SHOW-0246) has a SAP return with no NCF; the Excel lowers its Quality to 60, the app keeps 100 and raises the agreed flag "SAP return with no NCF" instead (OPEN-5).
- **Q-40 Slice 9 reports, interim rules (built 16 Dec 2026, owner to confirm):** (1) The PCH report lists the suppliers in scope of the chosen run, ranked by total (highest first; ties by PO value); suppliers with no total yet (held by a flag) come last without a rank. (2) "Largest-value item" = the item with the highest IDR PO value on the supplier's PO lines dated in the period (not cancelled); share = that value ÷ the supplier's PO value. (3) The "previous period" on a scorecard is the latest run of the period before, the latest locked version if there is one (viewers: locked only). (4) PDF: the scorecard has a print layout; "Download PDF" opens the browser's print window, where "Save as PDF" makes the file (no PDF library, no server work). (5) Excel: the PCH report downloads as a CSV file that opens in Excel (semicolons and decimal commas, like the other downloads), not .xlsx: no new library. (6) Buyers and management open the PCH report and scorecards from a new "Reports" menu (locked runs only); the evaluator, Div. Head and Admin see every run there. (7) The GRPO lines behind each Delivery line are stored with the run, so a locked scorecard keeps showing the receipts it was scored on. (8) Flags: the report shows each supplier's open and cleared flag counts.
- **Q-41 Approval off, general settings, Admin does everything (built 16 Dec 2026 at the user's request, owner to confirm):** (1) Runs have no submit / approve / lock step for now; every role that reads runs sees every run, drafts included (REQ-017, REQ-018 on hold). (2) Settings are one general set, edited in place by the evaluator and Admin with no approval; each run keeps a frozen copy of the values it used (answers Q-16 and Q-26). (3) Admin can do everything every role can, and makes API keys for the systems that send data. Does PCH accept these for go-live, and does the Level stay 3? See docs/DECISIONS.md, 16 Dec 2026.
- **Q-42 Price on catch-all, service and fixed-asset item codes (raised 16 Dec 2026):** the user found Price results "not reasonable". Checked against the Excel prototype (3_Price): the app gives the same median, the same % from median and the same results line by line, so the engine is not wrong. The odd results come from item codes that cover different goods: catch-all codes (for example RH.001.0000.0000.00001 "Sample Accesories", 119 lines from Rp 3,182 to Rp 2,458,719), service codes (JS.*) and fixed-asset codes (FA.*, for example "PERALATAN PABRIK"); and from the Excel having no unit of measure (every line loaded as "UNIT"). 1,411 of 15,250 lines in 2026-H1 are non-standard; they are not scored, so they do not lower anyone's Price score, but they fill the review list. Proposal: (1) leave service, catch-all and fixed-asset codes out of Price (a list of code patterns in Settings, for example JS.*, FA.*, codes ending in 0000.0000.*); (2) take the real unit of measure from the SAP feed. Does PCH agree, and which code patterns?
- **Q-43 The n8n MRReg feed (raised 16 Dec 2026):** the Admin can now fetch it under Master data → Data sources. Fields seen in the user's screenshot: MRReg Entry, No. MRReg, MRReg Line, Vendor Name, Vendor Code, PO No., Item No., Item Group, Item Description, Qty Reg, Open Qty Reg, and more (cut off). To load PO lines the app needs, per line: PO number and **PO line number** (is "MRReg Line" the PO line, or the line of the MR register?), **PO date**, quantity, unit of measure, **line total and currency**, and the PO status. To load GRPO receipts: GRPO number, line, date, quantity, returned quantity, and the PO number and PO line each receipt line receives. For suppliers: the **vendor group code and name** (needed for Local / Import). Questions: (1) what is "MRReg" (material request register?) and is one record one PO line? (2) can the feed add the missing fields above, or is there a separate PO feed and GRPO feed? (3) does "Qty Reg" mean the ordered quantity? (4) can the feed take a date range (e.g. ?from=2026-01-01&to=2026-06-30), so one fetch stays small? Until answered, the mapping is chosen by the Admin on screen and every row is checked as for a file. **17 Dec 2026: MRReg is now its own kind of data** (Master data → MRReg, left of Receipts; upload template "MRReg lines"; the feed's field names are recognised). It is kept and shown only; the scoring does not use it until PCH says what it is for (for example: arrival date for Delivery instead of the GRPO date?). Fields after "Open Qty Reg" in the feed are still unknown.
- **Q-44 SAP vendor group codes (raised 17 Dec 2026):** the Excel prototype has group names only, and its load gave them made-up codes SHOW-G01 to G09, which broke "never invent local codes". Since migration 0014 the code is the SAP group name (e.g. "V. Local Production") until the real SAP GroupCode arrives with the supplier feed. When it does, loading suppliers with the real codes moves them to new groups; the Show / Score switches of the old ones must then be set again on the new groups. Can the n8n supplier feed carry GroupCode and GroupName? **22 Dec 2026:** the supplier feed (vms-suppliers) now sends `vendor_group_code` (e.g. "110") and `vendor_group_name`. **Answered 22 Dec 2026 (user): switch to SAP codes.** On a supplier save, a group the app knows by its name takes SAP's code in place (same group: its Show / Score switches, suppliers and past runs stay with it); flag rules in the editable settings that list the old code follow; each switch is in the audit trail. A file without the code afterwards finds the group by name. A group name the app does not know gets SAP's code. Not followed: Dashboard links saved with the old codes (`groups=`), and runs made before keep the codes they were scored with.
- **Q-45 Lead times now loaded are estimates (raised 17 Dec 2026):** the lead times in Master data came from the Excel prototype's "Lead time estimate (days)" column (Data_PO_Lines), with a made-up start date 1 Jan 2025, not from the Delivery spreadsheet (OPEN-7). The app treats them as agreed lead times, so it does not estimate from receipts (3.4). They were loaded so the engine matches the Excel on H1 2026. Keep them until the Delivery spreadsheet is connected, or remove them so the app estimates from receipts itself? Who owns the Delivery spreadsheet, and which columns does it have?
- **Q-45 answered (user, 22 Dec 2026): no lead time.** The estimated lead times leave the scoring in Release 1.1 slice 17; the table stays (no hard delete) but nothing reads it.
- **Q-46 PO lines with no ETA or ETD (22 Dec 2026):** in the SAP export of 22 Dec 2026, ETA (PO line) is empty on every Local line dated Jan-Oct 2026 (49% filled in Nov, 65% in Dec); ETD is empty on every Import line Jan-Sep (6 of 253 in Oct, 144 of 338 in Nov, 157 of 180 in Dec). What happens to a line without one? (a) "not counted" (then 2026-H1 has no Delivery score and suppliers are scored on the other three); (b) fall back to the PO line delivery date; (c) use the new rule only for periods from 2027-H1 and keep the current rule for 2026.
- **Q-47 What is "on time" (22 Dec 2026):** ATA on or before ETA (no tolerance), or within N days? Points per day late (bands), or on time / not on time? Must the quantity also be complete (now: received ≥ 95% of ordered)? Several ETAs over time: the first ETA (the promise) or the latest? Several arrivals on one PO line (3,373 Local lines in 2026 have more than one ATA): the first, the last, or each delivery scored on its own quantity?
- **Q-48 Spreadsheet P1 (22 Dec 2026):** who owns it, where is it (Google Sheet, Excel on a share), which columns, and does each row carry the PO number and PO line number? Is ATD the departure from the supplier's port? Does it cover every Import PO line?
- **Q-49 Personal data in the SAP feed (22 Dec 2026):** the export carries Contact Person, Phone, Email, Vendor Address and Vendor Tax ID. The scores need none of them. Proposal: drop them when a record arrives, so the kept original record (improvement A1) holds no personal data. Agree?
- **Q-50 Import ETD: line or header (22 Dec 2026):** the feed has ETD on the PO line and on the PO header. Use the line, and the header when the line is empty?
- **Q-51 "Editable formula" (22 Dec 2026):** who edits, and how far? (a) Evaluator / Admin in Settings: choose the inputs (which dates), the points per band and how lines add up, from what the app offers (safe, testable; a new kind of formula still needs a builder); (b) a formula typed as text (for example `IF(ATA<=ETA,100,0)`) checked by the app (more freedom; every change can move scores and needs a test run first). Recommendation: (a) now, (b) only if (a) is too narrow.
- **Q-52 Test oracle (22 Dec 2026):** CLAUDE.md asks for 0 mismatches against the Excel prototype on H1 2026. The new Delivery rule differs from the prototype and has no ETA / ETD for H1 2026. Narrow the oracle to scope, Quality, Responsiveness and Price?
- **Q-53 Arrival date (from the improvement list, 22 Dec 2026):** for Local the user chose ATA = MRReg. Which MRReg date: "Registration Date", "MRReg Create Date" or "Confirm Date"? Is "ATA (MRReg)" in the export one of these?
- **Q-29 Responsiveness "no reply":** the defaults are 3 / 2 / 1 points for a reply within 2 / 4 / 7 working days, 0 otherwise, and no reply counts as 0 after 7 days. Kelvin to confirm these match the Excel prototype Parameters tab, together with the quality table and price points (Q-01 asks the same for grade bands).
