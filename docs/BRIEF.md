# Brief: Supplier Evaluation (VMS Release 1)
Owner: Chandra LIE (Head of Purchasing) · Requestor and key user: Kelvin JORGI · Date: 14 Dec 2026 · Level: 3 critical CRUD (proposed, DX lead to confirm)

Extracted from PRD `PCH-VM_PRD_v.0.3` (sections 2, 3, 4, 7, 9) and FD `PCH-VM_FD_v.0.3` (sections 1, 3). Project PCH-VM, OpenProject 7506, PMO tier Small, no budget.

## The problem
Every 6 months the Purchasing evaluators score suppliers by hand with 0/5/7/9 marks.
- Scores depend on who does the scoring, cannot be compared between suppliers or periods, and cannot be traced back to data.
- Supplier lists and purchase data are pulled from SAP reports by hand; there is no fixed rule for which suppliers are scored.
- NCFs (non-conformity forms) were on paper, so complaint and reply dates were not recorded and Quality and Responsiveness could not be measured.
- The approved result is filed on paper with no trace from a grade back to the deliveries or complaints behind it, so it is hard to explain to a supplier.

Source request: BRD Evaluasi Supplier Draft 01 (27 Oct 2026), which asks for automatic scoring on Delivery, Quality, Price and Responsiveness from SAP data and NCF records.

## Who uses it
| Role | What they need from the app |
|---|---|
| Purchasing evaluator | Load the data, preview uploads, set the period's parameters, run drafts, compare the AND / OR scope rule, review non-standard prices and flags, exclude invalid lines with a reason, add notes, submit for approval |
| Purchasing Div. Head | See every exclusion, approve and lock a run, read all reports |
| Purchasing viewer (buyers) | Read reports of locked runs |
| Management viewer | Read reports of locked runs |
| Admin (PMO) | Manage users and roles, read the audit trail, maintain settings |

No supplier logs in. Purchasing sends scorecards and letters to suppliers outside the app (PDF download).

## What changes when it works
From PRD section 3:
1. Every in-scope supplier gets 4 scores (or n/a with a reason), a total and a grade A-E per period: 100% within 10 working days after the data upload.
2. Every score is traceable: a hand check of 3 suppliers from score to source lines passes. (No numeric target in the PRD.)
3. The scored suppliers cover most of the spend: share of PO value of in-scope suppliers. (No numeric target in the PRD.)
4. Less manual work: data export to a draft run takes at most 1 working day (baseline to be measured at the 17 Dec 2026 showcase).

Acceptance (PRD section 11): the H1 2026 recompute has 0 mismatches with the Excel prototype; UAT signed.

## Key dates (PRD section 10, FD section 11)
- Showcase 17 Dec 2026; SIT, training, UAT, mock migration and go-live decision 18 Dec 2026 (proposed).
- Go-live 21 Dec 2026. Hypercare to 4 Jan 2027; support to 4 Feb 2027; handover 5 Feb 2027.
- Dry run on Jul-Dec 2026 data, then the first real period Jan-Jun 2027 (trial round), scored and locked in July 2027.

## Why Level 3 (proposed)
`CLAUDE.md` section 1 puts "CRUD with approvals" at Level 3. This app has an approve-and-lock step (F-08) and several roles. Consequences: DX lead sign-off before step 1, a history of who changed what (already required by REQ-022), two reviewers per release, and a restore test before go-live. The DX lead may decide Level 2 is enough; record that in `docs/DECISIONS.md`.

## Out of scope
From PRD 4.2:
- Writing anything to SAP. SAP B1 stays read-only.
- Vendor selection and new supplier onboarding (Release 1 charter).
- Sending scorecards or letters to suppliers from the system. The system gives a downloadable PDF; Purchasing sends it.
- Building the NCF platform itself (this app only reads it).
- A free-text formula editor (FD OPEN-9: formulas are chosen from built-in variants; a new variant needs a change request).

## Related systems
| System | How this app uses it | At go-live |
|---|---|---|
| SAP B1 | Supplier master, PO lines with status, GRPO receipts. Read-only | Monthly Excel/CSV upload; later a read-only pull (Service Layer via n8n, see DECISIONS) |
| NCF platform | NCF header and items, sent and reply dates, reply complete. Read-only API, daily | API, with NCF export upload as fallback |
| Delivery spreadsheet (Google Sheet, Purchasing) | Agreed lead time per supplier and item. Read-only sync | Upload until the sync works |
| MIS | Direction not agreed (see SPEC open questions) | Later release |
| Excel prototype `Supplier Evaluation - PCH showcase.xlsx` | Replaced by this app; kept as the test oracle | Used for the H1 2026 recompute |
