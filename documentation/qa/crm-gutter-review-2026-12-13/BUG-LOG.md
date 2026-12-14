# CRM gutter pricing review, 2026-12-13: bug log

Joe's read-only gutter pricing review of the CRM (`docs/pro/`) on 2026-12-13 turned up 7 items (board job J-016). This log records what the code did, what changed and which test covers it. Earlier context: [crm-live-test-2026-12-12](../crm-live-test-2026-12-12/BUG-LOG.md), where P3-2 (Firestore 400s) and P3-3 (a nav click landing on the wrong view) first came up.

Branch `claude/crm-dec13-gutter-review-bugs-sja5dw`, one draft PR. Nothing here sends anything to a customer, writes production data or edits a live customer record. The Dec 10 Glencross Ave estimate is left as it is.

Status key: **fixed**, **partial** (part fixed, the rest named), **not reproduced**.

## Summary

| # | Item | Status |
|---|---|---|
| 1 | Dashboard windows overlap; Job Templates click opened the customer page | fixed (likely cause) |
| 2 | Firestore 400s; "Data not loaded / Retry" flashes on load | partial |
| 3 | Modal Cancel/Close sometimes needs two clicks | fixed (product editor) |
| 4 | "Gutter seam & miter reseal" prices at $0 | fixed; priced at Joe's $75 per spot (2026-12-14) |
| 5 | Job template editor shows no prices | fixed |
| 6 | Pipeline "No leads match" while loading; Estimates header says roofing only | fixed |
| 7 | No library item for removing/resetting existing gutter guards | fixed; priced at Joe's $4 per LF (2026-12-14) |

## Items

### 1. Overlap and the customer page: fixed (likely cause)
- **Cause:** a deep link that waits for leads (`?edit=ID` from the customer page's "Open full editor", `?tab=crm&lead=ID` from the bell or tasks) waits up to 10 s for the lead list, then opens the lead's card or, when the lead isn't in the cache, sends the browser to `/pro/customer.html?id=…`. A slow first read (item 2) makes that wait long. Anything the user clicked meanwhile was overridden: the card opened over the view they chose (the overlap), or the page jumped to the customer page (the Job Templates click). This matches the Dec 12 P3-3 report too.
- **Change:** `dashboard-bootstrap.module.js` `userActedSince()`: once the user clicks, taps or presses a key, the waiting link stands down.
- **Not confirmed in a browser:** no live session here. If it happens again with no deep link in the address bar, the next suspect is the desktop nav between about 769 and 900 px (P3-3).

### 2. Firestore 400s and the banner flash: partial
- **Banner:** the pill showed for the moment between a transient first-read error and `loadLeads`' own automatic retry. It now waits out the 6 s grace while a retry is pending, and still shows at once when retries are used up (`dashboard-load-status-banner.js`).
- **400s:** not changed. They match the forced long-polling channel dropping and reconnecting (diagnosed in the Dec 12 log, P3-2); no writes are lost.

### 3. Two-click Cancel/Close: fixed (product editor)
- **Cause:** a double-click on a product's Edit built two editors with the same id. Cancel removed the first in the page, the hidden one, so the visible one stayed and needed a second click.
- **Change:** `product-library.js` opens one editor at a time and Cancel removes every copy.
- **Same pattern elsewhere, not changed here:** invoice-pipeline (invoice, mark-paid, record-payment), email_system, docgen fill, yard-signs, mobile-nav-customizer build a modal on each open. Worth one sweep later.

### 4. Reseal line at $0: fixed in code, price needed
- **Cause:** the reseal item is a custom template line with no price in the tenant's cost book, so the engine priced it at an explicit 0 (by design, so no public labor rate is guessed). The save went through and the estimate read "10 EA = $0".
- **Change:** `JobTemplates.createEstimate` and the V2 builder's Save refuse lines with no price and name them. A typed $/unit on the line, or a cost-book entry, gets it through. No price was invented.
- **Priced (2026-12-14, Joe approved in chat):** $75 per spot for a regular failure with standard cleanup, as a fixed customer price (`custom.fixedRetail`, the same engine path as catalog MAT DEL: the line plus its O&P share foots to $75). Add-on lines, each its own row, start at 0 and join the estimate once the rep gives them a count: severe failure +$50, extreme cleanup +$35, 2-story height +$25, 3-story height +$50, all per spot. Minimum $350 (was $400). Mobilization, the 2 end caps and the detail hour are still separate lines, as before.

### 5. Template editor prices: fixed
- `job-templates-ui.js` shows each line's price and a total (Better tier, cash, before tax) from the saved cost book, and "—" with a count when a line has no price. `resolveSelection` takes the unsaved draft as `opts.draftTemplate`.

### 6. Pipeline loading text; Estimates header: fixed
- `crm-list-view.js` shows "Loading leads…" (or "Not loaded yet" after an error) until the first read answers. The Estimates header reads "All estimates, every trade".

### 7. Guard remove & reset: fixed in code, price needed
- New `gutters_repair` template `jt_gr_guard_reset` (Gutter Guard / Screen Remove & Reset): trip charge and a 50 LF remove & reset line (first drafted with debris hours, no price and a $400 floor; priced below). Upgrades map it to the existing-gutter repair family, so new guards stay an upsell.
- **Priced (2026-12-14, Joe approved in chat):** $4 per LF to pull, clean under and reinstall, so the separate debris hours line came out. Add-on lines at 0 by default: new guard for a damaged section at $6 mesh, $8 slotted or $12 micro-mesh per LF, extreme cleanup +$2 per LF, 2-story height +$2 per LF. Minimum $350.

## Tests
- `tests/gutter-review-bugs-2026-12-13.test.js`: items 1, 2, 3 and 6.
- `tests/job-templates.test.js`: items 4, 5 and 7 against the real engine.
- `tests/job-template-cost-seed.test.js`: 94 custom items; the 84 earlier cost keys are unchanged, so no tenant cost book is re-keyed.
- `tests/gutter-review-bugs-2026-12-13.test.js` section 4 & 7: every price and add-on above, against the real engine.

## Update 2026-12-14: reseal default

Joe left the call on the reseal template's extra lines to Claude. The $75 per
spot covers the labor and the $350 minimum covers the trip, so the trip charge
(LAB MOB), detail hour (LAB DTL-HR) and end cap (GTR EC) lines now start at 0
as add-on lines and stay off the estimate until someone gives them a count.
They keep their positions in the template, because custom lines are keyed by
index (`JT GR_RESEAL-1`) and saved estimates such as the Dec 10 Glencross Ave
one must still reopen. Default reseal: 10 spots = $750. The engine now skips a
catalog add-on line at 0 the same way it skips a custom one.

## Follow-ups
- These sell prices sit in the shared template library, so every tenant sees NBD's numbers as the default until they type their own $/unit. A per-tenant sell-price book is the proper home (the cost book in `catalogCosts/{companyId}.jtCosts` holds costs, not prices).
- Add-ons are separate qty lines, not true modifiers on a spot. A pricing-tree / modifier system for per-item add-ons is follow-up work.
- Lines priced this way still have no cost basis, so the margin report counts them as uncosted until a cost is set.

## Already failing on main
- `tests/dashboard-boot-budget-2026-10-03.test.js`: "readable blocking bytes 199 KB ≤ 192 KB" fails at `1b8262b` before these changes.
