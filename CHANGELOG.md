# What's new: Supplier Evaluation (VMS Release 1)
Write each entry in plain words, describing what users will notice.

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
