# iPhone vs Android CRM parity (2026-11-25)

Joe's report: the NBD Pro CRM feels "further along" on his Android phone (installed
Chrome app) than on his iPhone (Safari / home-screen app), cause unknown. This note
records what the diagnosis found, what was fixed, and what is still open.

Everything here was read from the code and checked in **Chromium** phone emulation
(iPhone 13 and Pixel 7 profiles). WebKit was not installed on the session machine,
and emulation is not a real device: safe-area insets (notch, Dynamic Island, home
bar), Safari's share-sheet and picker timing, `sms:` handling, and the installed
app's resume behaviour can only be confirmed on a real iPhone.

**Update, same day:** with Joe's OK, Playwright WebKit (build 2370) was installed in a
separate browsers folder, and the checks re-ran with the iPhone on WebKit and Android
on Chromium. Both match: theme-color, the safe-area caps parse, no input under 16px,
the same Create sheet, and every changed script parses (a broken-script control is
caught). One open question: this Windows WebKit draws the Add Lead dropdowns as
light-grey native boxes even though the CSS gives them a dark background, so it needs a
look on the real iPhone before anything is restyled.

## Not the cause

- No code serves the two phones different builds. Online navigations bypass the
  service worker, `/pro/` pages are `no-store`, and JS/CSS are
  `max-age=0, must-revalidate` (`firebase.json`). A fresh launch gets the same
  build on both.
- No CSS nesting; every `backdrop-filter` carries its `-webkit-` twin;
  `viewport-fit=cover` and the `apple-mobile-web-app-*` tags are present; the
  bottom navs pad for the home indicator; no JS builtins older Safari lacks.

## Causes found, and the fix

| Gap | Cause | Fix |
|---|---|---|
| Features missing on the iPhone for a whole session | `docs/pro/js/feature-flags.js` gave up waiting for sign-in after 10 s and never retried a failed read; 47 files read these flags | waits up to 2 min, retries a failed read, re-reads on foreground (10-min TTL kept) |
| Installed app runs an old build for days | the page only reloaded when `sw.js` bytes changed (rare) | `docs/pro/js/safe-reload.js` compares `window.__NBD_RELEASE` with live `/version.json` on foreground and, once per live build, shows the "New version ready" bar; the reload happens on a tap or the next time the app is left while idle (not on resume itself: an upload or an estimate held in memory is invisible to the busy check) |
| Status bar differs | `theme-color="var(--bg)"` is invalid; Android used the manifest's orange | literal `#0A0C0F` on dashboard and customer pages |
| Text body dropped on some iPhones | 13 `sms:` builders used a bare `?body=`; two %-encoded the number | `?&body=` (the shape `phone-share.js` already used) and plain digits; stored missed-call drafts are upgraded where shown or opened (call center, bell, home strip, push click). The server still writes `?body=` so the call-feed golden fixture stays byte-identical |
| D2D voice memo unplayable on iPhone | blob always labelled `audio/webm`; iPhone records mp4 | uses the recorder's type and a matching file extension |
| Estimate share sheet falls to "copy link" on iPhone | share called after a network save; Safari's tap permission had expired | on `NotAllowedError`, one confirm tap retries the sheet (`customer-bootstrap.module.js`, `job-templates-ui.js`) |
| Camera fallback picker silently not opening | `fallback.click()` after an awaited failure | a confirm tap opens the picker (`photo-engine.js`) |
| Map voice control loops error toasts | `onend` restarted after `not-allowed` / `service-not-allowed` | a refusal switches voice control off (`maps-routing.js`) |
| Page zooms when a field is tapped | inputs with no type, date/time inputs, the bulk-bar selects and `.btn`-styled selects stayed under 16px | `mobile-polish.css` 16px rule extended; emulation finds no text field under 16px on the dashboard |
| Sheets under the clock / Dynamic Island in the installed app | bottom sheets at 88-95vh and centred modals with no top inset (`black-translucent` draws the page under the status bar) | D2D, quick knock, Add Lead, call brief, crew drawer, receipt review and numbers sheets capped at the screen minus the top safe area; `.modal-bg` pads the top inset on phones; Add Lead Save clears the home bar |
| Android-only home-screen shortcuts | `manifest.json` `shortcuts` have no iOS equivalent | "Record a Visit" and "New Estimate" added to the + Create sheet |

Pinned by `tests/iphone-parity-2026-11-25.test.js` (fails on the pre-fix code).

## Still open (not fixed in this pass)

- Centred dialogs at 86-92vh in about a dozen feature stylesheets (canvasser,
  claim-core-view, contact-labels, promise, production, product-library,
  social-studio, visit-recorder, winback-view, sort-customers, theme-bridge
  :65/:137) and the `calc(100vh - Npx)` OS dialogs can still reach under the
  status bar in the installed iPhone app. **Fixed in the follow-up PR (same
  day):** each keeps its height but is capped at the screen minus twice the top
  safe area (a centred box starts at (H - h) / 2); the win-back bottom sheet at
  the screen minus one inset; the how-to modal's `#id` rule too, since it
  outranks `.nhm-inner`; and the customer page's Edit Customer modal. Pinned in
  `tests/iphone-parity-2026-11-25.test.js`; checked on WebKit and Chromium.
- `-webkit-user-select` is missing on long-press targets (older iOS selects text);
  `-webkit-text-size-adjust` only applies at 768px and narrower (landscape).
- Kanban drag is HTML5 drag-and-drop only (`crm-pipeline.js`); on touch, moves go
  through the long-press menu or the list view on both phones. **Fixed in a
  follow-up (same day, Joe's pick):** `kanban-touch-drag.js`. On any touch screen
  showing the Board, hold a card ~0.3 s to lift it, drag it to another column
  and let go (the same `moveCard(…, { isDrag: true })` a desktop drop uses).
  Let go without moving and the 0.5 s card menu opens as before. The board
  auto-scrolls at the edges. A touched card is non-draggable for that touch, so
  both phones get the same gesture. Checked with real TouchEvents on WebKit and
  Chromium.
- iPad reports itself as a Mac, so the `/Mobi|Android/` share gate in
  `customer-bootstrap.module.js` skips the share sheet there.

## Update 2026-12-10: the scrolled page under the clock

Joe's report: in the installed iPhone app, page content slides under the clock and
battery once you scroll. Analytics, Catch up and Schedule were named.

**The gap the 11-25 pass left.** That pass fixed sheets and dialogs. It did not look at
the page itself after a scroll. On a phone the whole document scrolls. The dark top bar
is the only thing that pads for the top inset, and it is not pinned, so it scrolls away.
The installed app draws the page under a see-through status bar (`black-translucent`),
so after any scroll the page's own content sits under the clock. Every screen does
this, Home and CRM included. They only look right at the very top.

**The fix** is three rules in the phone block of `docs/pro/css/dashboard-app.css`
("SAFE AREA INSETS"), each built on `env(safe-area-inset-top)`, so each is 0px in a
browser tab, on Android and anywhere without a notch:

- `html::after` is a fixed strip exactly as tall as the top inset, in the top bar's
  base colour `#0A0C0F`. It takes no taps (`pointer-events:none`).
- `html` gets `scroll-padding-top` of the same height, so `scrollIntoView` and anchor
  jumps stop below the strip and not behind it.
- The Deleted and Archived drawers get `padding-top` of the same height. They open from
  the very top of the screen and sit under the strip. Their title and close button
  were under the clock before, and the strip would have hidden them.

The strip is at `z-index:1700`. That is over the top bar (1000), the map controls
(1001) and the two drawers (1500), and under everything that pads for the inset itself:
the full-screen layouts (1800), the bottom tabs (1900), the More menu (2001), sheets
and modals. Fullscreen board has a button at the top with z-index 1000, but its toggle
is hidden on phones.

Pinned by `tests/phone-status-bar-2026-12-10.test.js`: 16 passed and 12 failed before
the fix, 28 passed after. Seven one-rule mutations of the fix each turn it red.

**What was verified, and how.** Chromium 158 on the sample account (`/pro/explore`), at
390x844. The notch was simulated with CDP `Emulation.setSafeAreaInsetsOverride` (59px
top, 34px bottom). The installed-app CSS was applied by rewriting the
`@media (display-mode: standalone)` rules in place, because Chromium does not emulate
`display-mode`.

- With the inset, the 59px under the clock is one solid colour after scrolling on
  Home, Analytics, Catch up, Schedule and CRM. Before, it held 220 to 1001 colours.
- With no inset, 33 screenshot pairs are byte-identical with and without the change:
  a phone browser tab, a 1280x800 desktop, and a phone with the installed-app rules
  and a 0px inset; five screens at two scroll offsets each, plus the open drawer.
- The other layouts, with the inset: Field, Crew, Focus, Mission and Inbox are
  pixel-identical. Island, Bento and OS change only inside the 59px zone. The More
  menu is pixel-identical.

**Not verified.** Nothing ran on a real iPhone or on WebKit. Worth a look on the phone:
scroll Schedule and Analytics, open CRM > Tools > Deleted leads, and type in a field low
on a long screen (iOS can move fixed things while the keyboard is up).

**Known look changes, only with a top inset.**

- At the top of the page in light mode the strip is `#0A0C0F` and the bar row under it
  renders `rgb(18,20,23)`, 8 levels lighter. In dark mode the two differ by 0 to 2.
- With a wallpaper skin or the liveops theme the top bar is see-through. The zone above
  it is now solid dark, no longer frosted. The clock reads better on it.
- A `scroll-margin-top` adds to the new scroll padding. `.cc-card.cc-focus` (72px)
  lands 72px plus the inset down in the installed app.

**Still open.**

- ~~Switching screens keeps the last screen's scroll position, so a screen can open
  part-way down with its title behind the strip.~~ **Decided 2026-12-10 (Jo: "Yes, open
  at the top") and done:** `goTo()` in `dashboard-actions.js` scrolls the page to the top
  when the open screen changes. Back/forward and the boot route (`skipHash`) and a tap on
  the screen already open are left alone. An in-page link to another screen
  (`<a href="#/schedule">`: Home's "Plan Jobs", the Money close-out list, the
  breadcrumb) reaches the app as a `hashchange`, the same event Back causes, so
  `dashboard-main.js` marks a clicked link's hash and scrolls to the top when that hash
  is the one that changed. Sections 3 and 4 of
  `tests/phone-status-bar-2026-12-10.test.js` check it.
- A new bar pinned to the top of a phone screen must sit at
  `top: env(safe-area-inset-top)`, or it will be behind the strip.
- Not covered: the customer page (it pins its own header), Daily Success and the
  Workout app.
