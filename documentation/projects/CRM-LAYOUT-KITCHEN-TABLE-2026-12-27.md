# Kitchen-Table Presentation layout (2026-12-27, J-078)

The second of the ten new layouts in the all-layouts audit (spec §6.9). The rep picks a saved estimate, looks it over, and turns the screen to the homeowner: photos of their house, the packages with prices, what is included, what is due when, and the signing page. Pick it in Settings > Appearance > Layouts, or from any layout's Menu > Switch layout. Nobody is moved to it.

**At the table:** Choose an estimate, type the name, tap it, check the photos, Start presenting, turn the screen. They tap a package and the total follows. Review and sign opens the signing page. Press and hold Exit to get back.

**A homeowner is looking at it, so:**

| Rule | How it is held |
|---|---|
| Costs, margins, markup, quantities and notes never show | `js/layouts/present-logic.js` `homeownerView()` builds a new object from a short list of fields. The page is drawn from that object only. A field added to an estimate later has no way in. |
| No other customer shows | `<html class="pz-lock">` (rule in `css/layout-system.css`) hides everything in the page but the homeowner's own: the CRM, pop-up messages, search, other layouts. The tab title loses the name too. |
| Not while it loads | The lock is remembered for the tab (`sessionStorage nbd_presenting`: ids only). `shape-preboot.js` puts it on before first paint, and `layout-system.js` applies no other layout until the rep leaves. |
| Not when something fails | No estimate, no signal, a missing script or a crash all show the same plain "One moment" page. It tries again by itself and never falls back to Classic. |
| A homeowner can't wander off | Exit takes a one second hold; the CRM's keys are off. Leaving lands on this customer's setup screen, not a list. |

What the page can't do is stop the phone's own notifications. The setup screen says to turn on Do Not Disturb.

**Same words, same numbers as the estimate page they get by link:**

| Part | Where it comes from |
|---|---|
| Package names, words, warranty sentence | `CloseBoard.homeownerCards()`, new, read off the deal page's own functions |
| Which packages, and their prices | `estimate.prices`, or `NBDAcceptedTier.offerableTierPrices()` for a line-by-line estimate |
| What is due when | `NBDDepositRule.fromEstimate()` |
| What's included | line names only (`NBDCustomerEstimateRows.buildDisplayRows()`), money words left out |
| Optional add-ons | the ones frozen on that signing page when its link was made (`deal.linkedAddOns`), never ones picked since; a link made before 2026-12-27 shows none until it is sent again |

- It never makes a signing page. The estimate's Send step does, after its price and margin checks. With no signing page, or one with other prices or another package, Review and sign does not show, and the setup screen says how to make one.
- Nothing is saved or sent. A package tapped here changes nothing on the estimate; the setup screen shows the last one picked.
- No monthly payment (Joe, 2026-12-02). Job photos only, no supplier product photos (Joe, 2026-11-18).
- Signed, deleted and unpriced estimates are not offered.
- Lincoln's wording for this screen (2026-12-27): a maker's system warranty is "included when the job meets" their requirements, "annual courtesy Roof Check" and never inspection, HailGuard in TAMKO's own claim. The signing page and contracts keep their words. No add-ons on an insurance job, whichever record says it is one. A phone number is offered only when the company has one.
- For the attorney (Lincoln, 2026-12-27): does KRS 367.626 limit the 50% signing deposit shown on a Kentucky cash job? The terms are the ones estimates already print.

Tests: `tests/layout-present-2026-12-27.test.js` (fills every other field with a marker and looks for it); painted checks in `tests/layouts-visual-audit/present.section.js` (every frame of a reload, a blocked script, a pop-up about another customer).

## 2026-12-27, first live check

Every open estimate was run through the homeowner's screen on the live site: no cost figure, no cost word and no other customer's name. One fix: the page is light and our logo has white letters, so only "DEAL" showed. It now uses `nbd-logo-light-bg.png`, as the portal and the PDFs do. Another company's uploaded logo is shown as it is.
