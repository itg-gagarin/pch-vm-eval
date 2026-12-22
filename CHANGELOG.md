# What's new: Supplier Evaluation (VMS Release 1)
Write each entry in plain words, describing what users will notice.

## Release 1.1 in progress (22 Dec 2026, not yet reviewed)
- **Nothing the feed sends is lost any more.** Every row loaded is also kept as it arrived, with all its fields, including those the app has no column for (confirm date, close date, returns…). When a row changes, the old version is kept too, so a PO line shows its first and its latest ETA. Contact persons, phone numbers, emails, addresses and tax IDs are never kept.
- PO lines now hold the **ETA and ETD from SAP** (first and latest), the ETD on the PO header, the **PR number, PR date and PR required date**, and SAP's own **IDR amount**. MRReg lines and GRPOs keep their SAP status; GRPO lines keep the MRReg number they book.
- **One bad optional value no longer throws a row away**: an ETD with year 0202 is left empty with a warning, and the rest of the line is saved. Warnings are listed in the preview and the upload log.
- **Preview all mapped** (Data sources): one fetch, every kind of data previewed together in load order, so PO lines of a supplier that is new in the same feed pass; **Save all** then saves everything at once, or nothing if the feed changed meanwhile.
- The **nightly load now runs in a fixed order across all sources**: all suppliers first, then items, PO lines, MRReg, GRPO and P1, each source fetched only once. Kinds not reached in time are named and go first the next night.
- **GRPOs cancelled in SAP no longer count** in scope, Delivery, Quality or flags.
- New **Spreadsheet P1** list and upload template (Import shipments' actual departure date, ATD). Each row is matched to its PO line, the whole PO, or shown as "Not loaded" until the PO arrives. The columns are provisional until the real sheet is confirmed.
- **Every period can be opened.** The Dashboard has a period picker (and a version picker when a period has several runs); the choice stays in the address, so a reload or a shared link shows the same thing. Runs and review has one period picker that drives the results, Run and Delete.
- The Dashboard, the PCH report and Runs and review now open **the same run**: the period's final run, or its newest draft if none is final (marked "draft: not final yet").
- A period that has no run yet says so, shows how many POs, MRReg lines, receipts and NCFs are loaded for its dates, and offers a Run button.
- The "How this dashboard works" box is closed until you open it.
- **Dashboard filters and comparison.** Narrow the whole Dashboard to some vendor groups or to Local or Import suppliers; compare with any earlier period, not only the one before; a new **Trend** table shows the same figures for each period. The choice stays in the address, so a link opens the same view.
- A **"?" beside every Dashboard figure** says what it means; the long explanation stays closed until opened.
- **Upload preview is easier to read:** problems are grouped ("Unknown vendor code: 4,000 rows", with example rows) before the full list; **totals to compare with SAP** (rows, documents, amounts per currency, first and last date) come before Save; and when a record changes, its **old and new values** are shown field by field.
- PO lines show **SAP's IDR amount** under an amount in USD or another currency.
- **Data sources: one source per table is now clear.** After Fetch the screen opens the tab the feed carries (for a supplier feed: Suppliers) and says that only that tab needs mapping; the other tabs' "needed" columns are needed only for their own data. It shows which kinds have passed a preview, and "Preview all mapped" / "Load all mapped now" wait until one has. An n8n `/webhook-test/` address is flagged: it works only while the workflow is listening in the n8n editor, so the nightly load would fail.
- **Admin can remove data loaded from files** (Master data → Upload and preview, bottom card). Now that the data sources carry everything, it removes GRPO, MRReg, P1, PO lines, lead times and items whose latest load was a file. Count first, then type REMOVE UPLOADED DATA. Suppliers, vendor groups, holidays, NCFs and data-source data stay; a file record that remaining data still uses is kept and counted. Records are hidden, not erased, and the removal is in the audit trail.
- **Vendor groups switch to SAP's group codes.** When suppliers are saved with SAP's group code ("110"), the group the app knew by its name ("V. Expedition") takes that code: same group, same Show / Score switches and suppliers, no second group. Flag rules that list the group follow. Each switch is in the audit trail. Dashboard links saved before with group codes need the groups picked again.
- **Score columns can be filtered, n/a included.** On the PCH report and the run's supplier list, the Delivery, Quality, Responsiveness and Price filters offer Good / Watch / Poor (the run's grade bands) and "n/a (no score)", each with a count. Before, a score filter was a number range that could not pick n/a.
- **Every PO now counts for the scope, in any currency.** Under Settings, Scope, Purchasing sets a rate per currency (IDR for 1 USD, 1 CNY…); the currencies found in the loaded POs are listed with a button to add each. A currency without a rate counts at the IDR amount SAP gives. Each run keeps the rates it used and lists every PO it could not convert. SAP already gives the amounts of USD and CNY POs in IDR; those count at SAP's IDR amount as sent (decision 22 Dec 2026), and a rate is only used for a line without one.
- **Delivery has a new formula, without lead time.** Local suppliers: due on the ETA in SAP, compared with the arrival registered in MRReg. Import suppliers: due on the ETD in SAP (the PO header's when the line has none), compared with the departure in Spreadsheet P1. A line has come when 95 % of its quantity has come; days late give points by a table in Settings (now: on time = 100, late = 0); Delivery is the average. Lines without an ETA / ETD are listed as not counted, with the reason. Every one of these choices can be changed in Settings without new code. Runs made before keep their old formula and numbers.
- The supplier page shows, per Delivery line, the due date and what it is, the date it came, the days late, and each MRReg / P1 / GRPO behind it.
- **Each formula is written out in words** under Settings, Formulas (and under the Delivery settings), with the numbers in force; every run keeps the wording it was made with.
- **Lead times are gone** from Upload and from Master data, since no score uses them any more.
- New **Evaluation data** tab in Master data: one row per PO line with every date the scores use (required date, ETA or ETD, arrival in MRReg, departure in Spreadsheet P1, GRPO), first and latest, the quantities ordered, registered and received, and the data problems found (for example "No ETA (Local)" or "Received, no ATD (Import)"). Click a problem to see only those lines, open **problems per supplier**, filter by vendor group, Local / Import, PO date or line status, and **download** everything to Excel.
- Data sources: a row of a flat SAP export whose MRReg or GRPO columns are all empty (nothing arrived yet) is now skipped instead of reported as an error. Data sources may now send up to 24 MB per kind (a full year of PO lines is about 7 MB); files uploaded by hand stay at 4 MB.
- The preview of a data source lists the fields that no column uses (kept only in the original record) and the personal-data fields that are not kept at all.

## Showcase update, 15 Dec 2026 (not a release: not yet reviewed)
- **Saved views** (17 Dec): above the PCH report and the run's supplier lists, "Save view" keeps your filters, sort, search and rows per page under a name you choose. Click its chip to get that table back; "Default" clears everything. The "⋯" on a chip saves changes, renames or deletes it. Only you see your views.
- The PCH report's **Vendor group, Local / Import and Grade filters now take several values**: tick as many as you like, or "Only" for one.
- New **MRReg** list in Master data (left of Receipts), with its own upload template and the n8n feed's field names. Shown only; not used in scores yet.
- **Holidays now have their official names** (SKB 3 Menteri 2026 and 2027), "Cuti bersama …" for collective leave.
- **Vendor groups no longer have made-up codes** (SHOW-G01…): until SAP's group codes arrive, the code is the group's SAP name.
- Lead times: Master data now says that the lead times loaded so far are the prototype's estimates, not agreed lead times.
- Runs and review is simpler: the run sits on one slim row with an AND / OR switch that shows what each gives; details, the score chart and Void are under "⋯". The results table now starts near the top.
- **New period now asks for the first and last day** (half-years and the full year are one click). The period picker shows each period's dates.
- Runs and review now says what data is loaded for the chosen period, and warns when no PO dated in it is loaded yet (that is why 2026-H2 came out empty: the POs loaded end on 30 June 2026).
- The Admin can **void** a run (with a reason) that should not count; it disappears from lists and reports but stays in the audit trail. A period can be deleted once its final runs are voided.
- Data sources can be fetched and loaded **every night** (switch on the source), and "Load all mapped now" does the same at once. The nightly load starts once the account owner sets CRON_SECRET in Vercel.
- New **Data sources** tab in Master data (Admin): paste the address and key you got from another system (for example the n8n webhook with SAP PO lines), press Fetch to see what it sends, choose which of its fields fill which column, then preview and save as with a file. The key is stored encrypted and only its last 4 characters are ever shown. The old "Receive data (API keys)" tab is folded inside it as "the other way round".
- Runs no longer stay "Draft" for ever: the Division Head or Admin presses **Finalise** on a run to make it final. A final run cannot be changed. Open hold flags must be cleared first.
- Admin can delete a period, with its runs, from Runs and review (the bin next to the period picker; type the period code to confirm). A period with a locked run cannot be deleted.
- Every list has filters (16 Dec): click the funnel next to a column title. Tick several values, or "Only" for one; numbers and dates take a from / to range. Filters show above the list with "Clear filters". Master data lists have filter buttons above them (vendor group, status, dates…).
- No list scrolls sideways any more: long text wraps in its cell, and on smaller laptop screens a few secondary columns are hidden.
- Item names now show next to item codes on Delivery, Quality and Price lines and on the non-standard price list; Price lines also show the item's median price.
- "What do these mean?" boxes under the lines explain every result and flag badge; the Dashboard has a "How this dashboard works" box.
- Users and roles and Audit trail are back in the left menu under Administration.
- Master data, "Receive data (API keys)" (was "API access") now says plainly that the keys let other systems deliver data into the app.
- Home is now a Dashboard: grades A to E, average per score, the lowest and highest totals, and results by vendor group.
- New "Master data" menu: suppliers, items, vendor groups, PO lines, receipts, lead times and holidays, searchable, with a profile page per supplier.
- Each supplier now has a total, a grade (A to E) and a recommended action.
- The evaluator can exclude a Delivery or Price line with a reason, mark a non-standard price as a real price change, clear flags with a note, add notes, and submit the run.
- The Division Head sees every exclusion before approving and locking a run, and can send it back with a note.
- A step bar on the run shows where it stands and who acts next; greyed-out buttons say why.
- The menu shows only what your role can use. On the showcase, "Switch role" in the account menu lets you try each role.
- Switching AND / OR is now instant, and pages load faster (the server now runs in Singapore, next to the database).
- Quality and Responsiveness now have scores: the dummy NCFs from the Excel are loaded (masked) the way the NCF platform will send them.
- A reply marked incomplete scores 0 points straight away, as in the Excel.
- Pages open faster: each screen loads only when you first open it, and the Dashboard needs one request.
- When you look at a run as Admin (or any role that cannot act), an "Act as Evaluator / Div. Head" button lets you try the next step without signing out.
- New "Reports" menu (16 Dec): the PCH report ranks the suppliers in scope by total, with each one's largest-value item, Local / Import, the four scores, grade and flags. Filter by vendor group, Local / Import or grade, and "Download for Excel".
- Each supplier's scorecard shows the period before next to each score, and "Download PDF" (choose "Save as PDF" in the print window).
- On the scorecard, open a Delivery line to see the receipts (GRPO lines) behind it. Runs made before 16 Dec need a re-run to show them.
- Buyers and management now see the reports of approved runs.
- No approval step for now (16 Dec): no step bar or Submit / Approve buttons; everyone who reads results sees every run.
- Settings are now general (16 Dec): one set for every period, with a menu on the left. Each run keeps a copy of the values it used. Users and roles and the Audit trail are now under Settings.
- New period button on Runs and review. The PCH report is the first tab there.
- Master data now has "Upload and preview" and, for Admin, "API access": make a key for the NCF platform or another system, copy it once, revoke it any time.
- Admin can do everything any role can.
- All tabs use the same rounded style; wide tables fit the screen without scrolling sideways.
- Real data (16 Dec): supplier codes and names and item descriptions are now the real ones from the H1 2026 Excel. The site opens only after Vercel sign-in.

## [version], [date]
- No release yet. First release planned for 21 Dec 2026.
