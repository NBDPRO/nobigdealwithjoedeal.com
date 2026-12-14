# Mobile field test 2026-12-10: four iPhone bugs, root causes, fixes, and what is not covered

Source: Jo's live iPhone field test (one report, four bugs, one screenshot). Worked in one draft PR
([#3438](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3438)), one commit per fix. Everything here was
measured by running the code (vm suites, and the real dashboard in headless Chromium at 360x740, 390x844 and 430x932
with CDP safe-area insets), not read from docs. Chromium only: nothing here was run in WebKit or on a real iPhone.
Related: [phone-layout-sweep-2026-11-19](../phone-layout-sweep-2026-11-19/README.md) (its dated 2026-12-10 section
holds the Record-button numbers), the lane handoff
[NEXT_SESSION-2026-12-10-mobile-field-test](../../projects/NEXT_SESSION-2026-12-10-mobile-field-test.md).

| # | Bug | Root cause (one line) | Fix | Live for Jo on merge? |
|---|-----|-----------------------|-----|-----------------------|
| 1 | Previewing a customer's portal counted as the customer viewing it | The server could not tell a preview from a homeowner open | Preview mints a token with a server-held `purpose: 'preview'`; every view-recording write skips it | Yes, once the Cloud Functions deploy |
| 2 | 6+ identical "viewing your..." toasts stacked | Five compounding defects in `buying-intent-strike.js` | One card per customer, capped, remembered for 30 minutes, kept clear of overlays | Yes |
| 3 | Two sync banners at once, with different counts | Two elements, two counters, two refresh cadences | One element (`#nbdSyncBadge`) in two skins, one count read when it is painted | Yes |
| 4 | Record button covers list content on Home | A fixed 56 px circle inside the content lane; padding cannot fix a mid-scroll overlap | Extend the existing bottom-nav Record dock to saved-bar accounts (Jo's phone has one) | **No: dark behind `recordVisitTab`** |

Red-before / green-after, measured on the untouched base commit (`535a6ae`) with each new suite copied in:

| Suite | Assertions | Red on the base commit |
|---|---|---|
| `portal-preview-not-a-view-2026-12-10` | 75 | 34 |
| `buying-intent-strike-one-card-2026-12-10` | 170 | 111 |
| `offline-one-indicator-2026-12-10` | 136 | 99 |
| `visit-recorder-tab-saved-bar-2026-12-10` | 103 | 16, then it crashes at the first dock measurement (there is no dock to measure) |

The last review round (three independent lenses on the pushed head) added small fixes, each with a test that was red first: a rep's
Preview no longer stamps the read receipt on the rep's own messages, and the admin "homeowner opens" tile skips preview tokens (portal);
a lead whose id is a word like `constructor` gets its card, and a cooldown stamp dated in the future no longer silences a customer
(strike); coming back to a locked phone no longer shows "Weak signal" for minutes nobody watched (offline). A review of that round's own code then
found one regression in the strike repair and it is fixed too, with two tests that were red first: the repair now leaves a record alone when
the view it covers is itself ahead of the clock (a clock stepped back a day), because rewriting it let the next prune drop the record and the same
view struck again. A third look found the same loop through the write side: a card dismissed while the clock was stepped back was stamped a day
early, and the next customer's write pruned it. That is fixed too, with three more assertions that were red first (a record is now never stamped
earlier than the view it covers).

## 1. Portal preview counted as a customer view

- **Cause.** `getHomeownerPortalView`, `getEstimateForView` and `recordCustomerEvent` keyed every write (`lastPortalOpenAt`, `viewedAt`, the
  `estimate_viewed` notification and push, the 6 h alert throttle) on the token alone. The client sent only `{token, poll}`, and `?preview=1`
  gated one client-side audit event. So a rep's own look at the portal was a customer view, fired the "viewing your..." card on the rep's own phone,
  and used up the throttle that would have alerted for a real homeowner open.
- **Fix.** The CRM's Preview mints a token with `purpose: 'preview'` (1 day, same use cap). The purpose is held on the token document, where the
  browser cannot opt out; only the exact string `'preview'` counts. A preview open records no view, sends no alert and does not spend the throttle;
  it still spends a use. Reuse of an existing link never hands a preview token to a homeowner (`portal-after-signing`, `deal-acceptance`,
  `portal-moments` filters), the photo-review screen mints its link the same way, and a preview page shows no e-sign link.
- **Also skipped for a preview token** (found in the last review round): the read receipt that `getPortalMessages` stamps on the rep's own unread
  messages ("the homeowner has now seen them"), and the Team Manager's "N homeowner opens" tile, which summed `uses` over every token including the
  rep's own Preview docs.
- **Tests.** `tests/portal-preview-not-a-view-2026-12-10.test.js`: 75 behavioural assertions (real handlers over a fake Firestore, and end to end
  through the real strike code). Three independent reviews (security, completeness, regression and mutation) found the live e-sign link in preview,
  the crowded token-read window (now 500), and a third minter; all fixed.
- **Not covered.** A rep who opens a link they themselves copied or texted is indistinguishable from the customer. A preview URL a rep forwards to a
  customer is untracked for up to 24 h, then answers 410. Deal-room, remote-sign, document-link and report-share URLs opened by hand have no
  preview affordance. Other portal actions taken inside a preview (request a callback, rating, message, photo upload, e-sign) still create real
  records. Stamps written before the fix stay until a real open overwrites them. `portal_tokens` documents are never deleted (a TTL or purge is an
  infrastructure follow-up), and every Preview tap leaves one, so the two link-reuse reads (`deal-acceptance.js`, `portal-moments.js`) now read up to 500
  token documents per lead instead of 20 (an unindexed equality read; it grows with Preview taps until a purge exists). The preview page footer says
  "active for 1 more day" (cosmetic).
- **Needs a deploy.** The change is in `functions/`, so it takes effect when the Cloud Functions deploy, not with hosting alone.

## 2. Six identical "viewing your..." cards

- **Five defects, one storm.** (1) The dedupe key was the estimate id, so one customer with six estimates, plus the portal-open stamp and the alert
  docs the server writes for the same open, drew six cards. (2) Nothing capped how many cards were on screen. (3) The "already struck" memory was
  `sessionStorage` only, so an iOS refocus or a home-screen cold start struck the same views again, while the server throttles the same alert for 30
  minutes. (4) X, Call and View acted on the one tapped card, leaving the rest. (5) The card was a fixed 420 px wide with inline styles, which
  overflows a 390 px phone and ignored the safe area. Bug 1 fed it: the rep's own preview was one of the "views".
- **Fix** (`docs/pro/js/buying-intent-strike.js`, new `docs/pro/css/buying-intent-strike.css`). One card per customer: every estimate, portal and
  notification match for a lead is coalesced, and a newer view of an on-screen customer refreshes the same card. At most one card on a phone and two
  on a wide screen; the rest wait their turn. A customer strikes once per 30-minute cooldown, remembered in `localStorage` key `nbd_bis_v2` (opaque
  lead ids and two timestamps, no names or phones) with an in-memory copy for when storage throws (iOS "Block All Cookies"). Full-width card up to 420
  px with safe-area gutters and 44 px targets. The pure `detectFreshViews` / `pickFreshViewNotifs` code is untouched, and the module's shipped size
  drops from 8,052 to 7,099 bytes.
- **Review fixes worth knowing.** A portal-open alert carries no name or phone (`functions/estimate-view-alert.js`, `doc-link-ping.js`), so the card
  learns both from the lead the rep already has loaded; before, Call was dead on that card. The card sits at `--z-overlay - 1` (9999) and a fresh view
  waits while the command palette or any `nbdModal` is open, instead of covering their controls and burning its 45 seconds unseen. A short landscape
  phone gets one card (the cap query also matches `max-height: 500px`). A fading card is not tappable. The Call label flips black or white against
  the live `--green` (496 theme and mode rows at 4.5:1 or better; the fixed `#04150d` stays as the fallback). The sub line now says "Viewed N min
  ago" for a view of 5 minutes or more, "Call now" only for a fresh one. The last review round added two more: a lead whose own id is a word like
  `constructor` or `toString` gets its card (the memory map inherited those names from `Object.prototype` and read them as "already struck"), and a
  cooldown stamp dated in the future (a device clock that was once wrong) counts from the view it covered instead of silencing the customer until
  the clock catches up. That repair only applies while the covered view is not itself in the future: after a clock stepped back a day, both
  numbers are ahead, the record stays as written, and the view it covers is still not struck twice (the first version of the repair rewrote the
  stamp to the wrong clock reading, the next prune then dropped the record, and the same view struck again). The mirror case is fixed the same way:
  a card dismissed while the clock was stepped back used to be stamped a day earlier than the view it covers, the next customer's write pruned it as
  old, and the same view struck again. A record is now stamped `max(now, view)`, so its stamp is never earlier than its view and the prune horizon
  (6 h + 30 min from the stamp) always outlives the fresh window.
- **Tests.** `tests/buying-intent-strike-one-card-2026-12-10.test.js`: 170 behavioural assertions, a 48-mutant check with no survivors (run on the
  157-assertion version; each later fix has a test that was red first), then an 18-mutant check of the record logic (`ld`, `rec`, the prune
  horizon and the strike test) on the final version: 17 killed, and the survivor (`r[1] <= n` read as `<`) differs only for a view dated the very
  millisecond of "now", where either reading is defensible. Real
  Chromium on the sample dashboard: 390x844 55/55, 360x740 54/54, 430x932 54/54, desktop 1280x800 50/50, tablet 820x1180 and landscape 844x390 54/54
  each, plus the repair proofs (27/27 at four widths, 36/36 landscape and tablet matrix, theme sweep).
- **Not covered.**
  - The alert-health banner (owner/admin) can still cover the card on a phone without a notch, because it does not publish `--nbd-top-chrome`.
  - A card already on screen is not pulled down when an overlay opens (it retires on its own 45 s clock).
  - Nothing here was heard with VoiceOver, and View's accessible name is "Open <name>" with no pause of the 45 s timer on hover or focus.
  - The "waits for overlays" hold knows two signals (the command palette and `nbdModal`); a native dialog would not hold it.
  - The nameless-alert path was exercised with fixtures shaped from the server code, not live Firestore data. Until the lead reaches the cache the
    card says "A customer is viewing your portal" and Call answers "No phone number on this lead".
  - CSS relative colour (the Call label flip) needs Safari 16.4 / Chrome 119 or later; older browsers keep the fixed fallback, which is the old
    behaviour.
  - The memory trusts the device clock, and nothing in the page can tell a wrong clock from elapsed time. A clock set forward by 6.5 h or more
    while a card is dismissed makes that write prune the other customers' records as old, so they strike again once the clock is corrected. A stamp
    written while the clock ran ahead survives a later step back, so a genuinely new view inside that stretch is held back until the inflated
    cooldown ends. A right clock stepped back by less than the age of the view a record covers rewrites that record to the view's time, which
    shortens its cooldown (that rewrite predates this PR). A clock stepped back a day and corrected again, with the card up or already dismissed, no
    longer strikes the same view twice (both pinned above); closing the rest needs a trusted time source.

## 3. Two sync banners with different counts

- **Cause.** `offline-banner.js` drew a full-width orange strip ("Weak signal. 105 changes are saved on this phone...") and
  `offline-sync-status.js` drew its own pill ("115 changes waiting to sync") at the same time. Two elements, each with its own counter and its own
  refresh cadence, so they disagreed and both rendered. iOS has no `navigator.connection`, so "weak" was a guess made in one file and a count made
  in another.
- **Fix.** One element, `#nbdSyncBadge`, one live region, in two skins: the small pill while changes wait on a working link, and a full-width
  strip (`.is-strip`) when the phone is offline or the signal is weak. `offline-banner.js` is deleted (both `<script>` tags too). The mode is
  one function of the clock and the queue: offline, weak (the waiting count has not dropped for 30 s on a phone that says it is online, or
  `navigator.connection` reports 2G or a round trip of 1.5 s or more, which iOS never does), syncing, or none. The number is `pending()` read at the moment the element is painted. The strip publishes its height
  as `--nbd-top-chrome` on `:root` so the strike cards and anything else pinned to the top clear it.
  The clock also starts again when the page comes back after a long time unwatched (a locked phone, another app in front): it measures saves that
  did not move while someone could see them, so minutes in a pocket no longer read as "weak signal" on the first redraw after returning.
- **Tests.** `tests/offline-one-indicator-2026-12-10.test.js`: 136 behavioural assertions (the old weak-signal suite is ported into it), a
  46-mutant check where 43 are killed and 3 are equivalent (run before the last fix, which has its own red-first tests and a 500-sequence model
  check). Real Chromium at 360, 390, 430 and landscape on the customer page: one amber strip,
  appearing about 32 s after the pill, and `--nbd-top-chrome` equal to the strip's height (94 px at 390 with a 47 px inset, 47 px at 360, 106 px at
  430, 32 px in landscape). The two scripts the page loaded (6,374 + 4,018 shipped bytes) are now one of 7,730, so every page that loaded both ships 2,662 bytes less.
- **Not covered.**
  - `offline-manager.js` still owns a separate sticky warning (`#nbd-offline-banner`, z-index 99000, "offline items were lost") that paints over the strip when it appears. The alert-health banners paint over it too. Measured in the last review: on the customer page the sticky warning (102 px) completely covers the strip (94 to 96 px across two runs) until its x is tapped; the owner/admin alert-health banner (48 to 80 px) hides the strip and every header control at 360x740 and in landscape, half-clips the strip's first line on a notched phone, and on a phone without a notch covers the top 16 px of a strike card. The strip itself never overlaps a strike card.
  - While the strip is up, the header controls under it (notifications, profile menu) cannot be tapped, and in pill mode the pill sits over the clock and bell icons. The deleted banner had the same position and z-index, so this is not new, but it now also applies to the "weak" case.
  - `--nbd-top-chrome` is republished on each redraw (the 4 s poll, `resize`, `focus`, `online` / `offline`, a `navigator.connection` `change`, and
    the page becoming visible again), so a change that moves the strip without any of those, a safe-area inset change on its own, waits for the
    next poll, and nothing observes the strip's size.
  - The strip paints `#1a1a1a` on `var(--gold)`, as the old banner did. `theme-system.css` has five light themes under 4.5:1 for that pair (daylight
    2.70, poke-center and chalk-line 2.94, paper 3.54, ink 3.75) and the theme engine has eleven light-mode rows under it (brutalist 1.79 up to
    avatar-air 4.34). On the dashboard, though, `theme-bridge.css` pins `--gold` to the orange accent on `body`: scratch pages built with the
    dashboard's stylesheet order measured 8.10:1 for seven themes in light mode (brutalist, daylight, ink, paper, minimalist, avatar-air,
    nbd-original), and the customer page, which pins `nbd-original`, measured 9.08:1 (5.46:1 in Presentation Mode), in headless Chrome. No page
    found here shows the low case, so nothing was changed for it; a page that put the strip over a static light theme without that bridge would.
  - The e2e spec edit (`tests/e2e/phone-offline-safety.spec.js`) ran green in CI's e2e shard 3 (185 tests) on the pushed head.
  - `#nbd-offline-banner` is also the id of the sticky warning above, so an assertion of "no `#nbd-offline-banner`" false-positives on the customer page.
  - Nothing ran on WebKit.

## 4. Record button over Home content

- **It is not missing padding.** `#nbd-vr-fab` (`visit-recorder-launcher.js` + `visit-recorder.css`) is a `position: fixed` 56 px circle at x 16-72
  (the red unfiled badge overhangs to x 76), inside the content lane (Home text starts at x ~41, cards at x 24). On phones the document is the scroller,
  so every row scrolls under a fixed circle at some scroll position.
- **Padding already works where padding can work.** `visit-recorder.css` reserves 80 + 74 + safe-area px under every `.view-scroll`: measured
  end-of-list clearance is about 138 px (390x844), 104 px (360x740) and 138 px (430x932). What Jo photographed is the stationary mid-scroll state. Over a
  40 px-step scroll sweep (flag off, saved bar, 42 calls owed; re-measured in the final review) the circle's box overlaps a Call / Maps / Handled
  button at about 91% of positions at 390x844 (92% at 360x740, 91% at 430x932), covers at least a quarter of one at about 24% (390x844), and a tap
  aimed at a button or a line of text would land on the circle at about 6% (390x844). Over the glyphs of ordinary text (not button labels) the circle
  overlaps at about 5% (4% at 360 and 430). An earlier draft quoted a "text overlap" of 79 to 95%; that came from a harness that counted the
  label glyphs inside those buttons with box rectangles, two later runs did not reproduce it, and it is withdrawn. The same overlap exists on every
  phone view, not only Home.
- **The fix already existed, and never reached Jo's phone.** 2026-11-19 (Jo's call): `visit-recorder-tab.js` puts a Record cell in the bottom nav and the
  round button goes away. It is dark behind the Firestore flag `recordVisitTab`, and it refused every account with a saved nav bar. Jo's phone has a saved
  bar (HOME, CRM, JOB TEMPLATES, D2D, MORE), so even with the flag on the shipped code declined and the overlap numbers were identical.
- **Change.** The dock now also serves a saved bar: every saved tab stays (Ask Joe too), one Record cell goes in before More, behind a layout gate
  matching the launcher's (Classic, Bento, or no layout stamped). It follows `layoutchange` and customizer repaints. While docked the round button is
  invisible, `tabindex="-1"` and `aria-hidden`, and it comes back at 769 px and wider. A label-fit guard keeps the Record label from touching its
  neighbours (re-measured on width change and when fonts finish loading). Enter and Space work, and the long-press protections match the round button's.
  Still dark. **This is dark on merge: nothing changes on Jo's phone until the flag is set**, and the padding or inset Jo's report asked for was
  deliberately not added (the end-of-list clearance above already works; no padding can fix a mid-scroll overlap).
- **What changed for accounts that never saved a bar** (also dark): the same file now applies the layout gate to the default-bar path too (the Record
  cell is no longer drawn in Island, Field, Focus, Inbox, Mission, Crew and OS, where the nav is hidden), and the cell gained keyboard access
  (`tabindex=0`, Enter and Space), the hidden round button's `tabindex` and `aria-hidden`, and the long-press guard. These are inseparable from the
  saved-bar cell in `visit-recorder-tab.js` but they are more than the report asked for, so Jo can accept or strip them. Tests: `tests/visit-recorder-tab-saved-bar-2026-12-10.test.js` (103 assertions, 73 of 74 mutants killed);
  `visit-recorder-tab-2026-11-19` case C is flipped on purpose (a saved bar used to be a refusal).
- **To turn it on for Jo's phone** (agents never write prod): in Firestore set `feature_flags/{jo's uid}` field `recordVisitTab: true`
  (`feature_flags/_default` widens it to everyone). Then reload the CRM on the phone. There is no in-app switch: `prod-flags-panel.js` shows
  environment flags and is read-only.
- **Product questions for Jo.** Is a six-cell bar OK for saved-bar reps (measured: the "JOB TEMPLATES" label is 70.3 px wide in a 59.7 px cell at 390 px,
  5.3 px overflow per side, no collision with neighbours), or should Record replace one of his four tabs?
- **Not covered.** Flag-off accounts and desktop (769 px and wider) keep the round button, so the overlap stays there by design. The Record cell is
  3.5 px taller than its neighbours; the light-theme and reduced-motion recording cue is unstyled; `deadNavTaps` in the e2e specs will flag
  `#mni-record`; the bar reflows from five to six cells when the lazy bundle lands. These are listed in the dated section of the phone-layout
  sweep. Kanban full screen on a phone with the flag on hides the bottom nav (`kanban-force.css`) while `visit-recorder.css` has already hidden the
  round button, so no Record control shows there (derived from the CSS, not driven in a browser; it already applies to default-bar accounts with the
  flag on, and saved-bar accounts are newly exposed to it). Not measured on a real iPhone (Chromium with emulated safe-area insets).

## Follow-ups noticed, not done (none of them is in this PR)

- Portal: a TTL or purge for `portal_tokens`; a preview affordance for the deal-room, remote-sign, document and report URLs; preview-safe handling of the
  callback, rating, message, photo and e-sign actions.
- The notification bell still lists one item per estimate for the same viewing customer (Wave 95), and `FRESH_WINDOW_MS` (6 h) is a generous
  definition of "viewing now".
- Strike card: publish `--nbd-top-chrome` from the alert-health banner; preempt a stale card when an overlay opens; give View a label-in-name
  accessible name and pause the 45 s timer on hover and focus.
- Offline: let `offline-manager.js`'s sticky warning and the alert-health banners stack with the strip (`alert-health-banner.js` also ignores the
  safe-area top inset, so its text sits under the notch); observe the strip's size instead of polling; check the strip's contrast on any page that
  shows it over a static light theme without the dashboard's `--gold` bridge (section 3).
- `.view-scroll`'s 80 px bottom padding double-counts the nav that `body` padding already reserves: about 110 px of dead space after the last row
  (`visit-recorder.css`).
- Portal: the admin tile now skips preview tokens, but the `portal_tokens` purge above would also stop the 500-document link-reuse reads from growing.
- Record dock: kanban full screen on a phone leaves no Record control once the flag is on (see section 4); the cell, the long-press guard and the
  hidden round button's `tabindex` / `aria-hidden` are all still dark.
- References to the deleted `offline-banner.js` that were left as they were (history or a comment, nothing runs them): the comment in
  `docs/pro/css/dashboard-app.css` ("offline-banner exists to EXPLAIN the toasts"), row VW-307 in `overnight/crm/inventory/views.md`,
  `documentation/projects/SESSION-2026-11-14-wave1-field-daily.md`, `documentation/archive/WAVES.md`, and the harmless `NBDOfflineBanner` name in a
  not-on-window list in `tests/smoke/dashboard.test.js`.
- `scripts/run-test-manifest.js` FLOORS is stale (by 34 on the disk count with `main` at `236562c`; a warning only; never edit FLOORS per PR).
- `docs/pro/dashboard.html` is one inline `style=` literal under its ratchet ceiling (816 against 817); that slack predates this PR.
- `coach-4-screens-2026-11-30` was red on `main` until PR 3429 fixed it (merged 2026-12-11, 01:44 UTC); not touched here.
- `tests/e2e/inbox-layout.spec.js:81` ("thanks for reaching out|got your message") is a time-of-day failure that is not in this PR: for a run that
  reaches it between 23:30 and 23:59:59 UTC, `buildItems` in `docs/pro/js/layouts/inbox.js` ranks the seeded lead's "You promised" nudge
  (due at the end of the day) above its web-lead reason (due 30 minutes after creation), so the draft is the generic "following up on your roof"
  line. Reproduced against the untouched base logic (09:00 to 23:29 passes, 23:31 to 23:59 fails); it failed the same way on this PR and on an
  unrelated one at 23:33 and 23:38 UTC, and passes again after midnight. A fix is to give the seeded person one deterministic primary reason or
  to pin the clock in the spec.
- A real-iPhone pass of all four fixes (the Record dock once the flag is on), and VoiceOver on the strike card and the sync strip.
