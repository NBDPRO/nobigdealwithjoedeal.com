# Analytics file off the start-up path (2026-12-10)

> **Update 2026-12-10 (later):** this work now ships inside the Analytics branch (PR #3432). There `analytics-kpi.js` is
> `?v=23` and `script-loader.js` is `?v=295`. The customer page is 1,367,366 B, with 52,922 B of room (2026-12-14). The
> "short empty gap" described under "What a person can notice" is gone: `goTo('board')` shows "Loading analytics…"
> while the file loads, and says it could not load if the download fails. The current figures are in
> [SESSION-2026-12-09-analytics-drilldown](SESSION-2026-12-09-analytics-drilldown.md).

Branch `claude/analytics-lazy-load-1781000013`. The ask: stop loading `docs/pro/js/analytics-kpi.js` when the CRM
dashboard starts, and load it the first time the Analytics & Leaderboard view opens. The Analytics view has to look and
work as it did.

## Follow-up (2026-12-10): warm the bundle when idle

`dashboard-main.js` (deferred, `?v=` 6 to 7) now asks ScriptLoader for the `analytics` bundle once, after the page has
loaded and gone idle (`requestIdleCallback`, 5 s at most), unless the device is offline or has Data Saver on, so a
device that has been online once has the file for an offline first open; the ceiling is untouched, the cost is 462 B
shipped (2,646,226 to 2,646,688 B, leaving 10,592 B under the 2,657,280 B ceiling, 7,060 B once the three open chains
land). `tests/analytics-warm-up-2026-12-10.test.js` covers it, and on the sample account the file is requested about
150 ms after the load event with Analytics never opened, opening Analytics adds no second request, and it still opens
offline afterwards.

## What moved

- `docs/pro/dashboard.html` no longer has a `<script>` tag for `js/analytics-kpi.js`. A comment marks the spot.
- `docs/pro/js/script-loader.js` has a new bundle, `analytics`, that holds `js/analytics-kpi.js?v=15`. Two views ask
  for it: `board` (Analytics & Leaderboard) and `dash` (Dashboard).
- `docs/pro/js/dashboard-actions.js`, `goTo('board')`: the Analytics render and the two cards that mount inside it (AI
  texting, adjuster tactics) run once the bundle is in. The leaderboard still paints at once. The leads-refresh
  listener in the same file did not need a change. It already skips the render while the module is missing.
- `docs/pro/js/dashboard-bootstrap.module.js`, the KPI-row step of `loadLeads()`: it waits for the bundle before it
  paints, and only while `#kpiRow` is on the page.
- `?v=` bumps (today's numbers; the updates at the end say how they moved): `script-loader.js` 281 to 292 (in
  `dashboard.html` and `customer.html`), `dashboard-actions.js` 24 to 28, `dashboard-bootstrap.module.js` 51 to 54,
  `dashboard-main.js` 6 to 7. `analytics-kpi.js` itself did not change in this branch. It stays at main's 15, and the
  number now lives in the bundle entry in `script-loader.js`.

## The file does two jobs

The brief treated the file as the Analytics view only. It is more than that. The same file also:

- paints the KPI row at the top of the Dashboard view (`renderKPIRow`, `#kpiRow`),
- registers the "Doors Verified" card that is added to that row,
- owns the click handler for every `data-ak-action` card,
- exports `computeKPIs`, which one browser test reads straight after sign-in.

Taking the tag away and changing nothing else would have left the Dashboard view's KPI row empty. That is why the
Dashboard view asks for the bundle too, and why the leads-load step waits for it. A normal start lands on Home. Home
has no KPI row, so a normal start does not download the file.

`tests/e2e/pipeline-value-per-job.spec.js` waited for `window.computeKPIs` right after sign-in. It now asks ScriptLoader
for the bundle inside that same wait. What it asserts is unchanged.

## Numbers

Measured by the boot-budget gate with the deploy's own minifier (pinned esbuild 0.28.2).

| | Before (main `535a6aeb2`) | After |
|---|---|---|
| Dashboard start-up scripts, shipped | 2,685,438 B | 2,646,226 B |
| Dashboard local script tags | 200 | 199 |
| Dashboard blocking scripts, shipped | 88,406 B | 88,484 B |
| Customer page scripts, shipped | 1,416,292 B | 1,416,370 B |

- Start-up is 39,212 B lighter. `analytics-kpi.js` is 39,491 B shipped. Three start-up files grew by 279 B between
  them: `script-loader.js` +78 B, `dashboard-actions.js` +25 B, `dashboard-bootstrap.module.js` +176 B.
- The 78 B in `script-loader.js` also lands on the dashboard's blocking line and on the customer page, because both
  load that file. Room left after this change: dashboard blocking 1,628 B (ceiling 90,112 B), customer page 1,870 B
  (ceiling 1,418,240 B). Those two ceiling lines were not edited here.
- The deploy joins start-up scripts into a few files. On main this file sat in the 119-file group. That group now
  has 118 files, and the file ships under its own URL. `node scripts/concat-shipped.js --check --bundles` reports no
  refusal.

## The new ceiling

In `tests/dashboard-boot-budget-2026-10-03.test.js`:

- `SHIPPED_CEILING.localBytes` went from 2623 KB to 2595 KB. The sizing:
  - 2,646,226 B measured,
  - plus 3,532 B for the three PR chains open today (1,121 + 1,237 + 1,174 B, counted with `analytics-kpi.js` off the
    start-up path),
  - plus about 7 KB of ordinary headroom,
  - rounded up to a whole KB: 2595 KB, which is 2,657,280 B. That leaves 7,522 B once the three chains land.
- `CEILING.localScripts` went down by one (200 to 199), on its own dated line. The two earlier lowerings in that file
  did the same when tags left the page ("the ceiling follows so the gate still bites").
- No other ceiling was touched.

The 1,121 B and 1,237 B figures came with the brief and were not measured again here. The 1,174 B figure was measured
here on the Analytics drill-down branch (commit `21e8fe3a3`): `dashboard-api.js` +924 B and `crm.js` +250 B. That
branch also grows `analytics-kpi.js` by 10,853 B, which no longer counts at start-up.

## What a person can notice

The numbers and the layout of the Analytics view are the same. Two things are different, both on the first use only.

- **A short empty gap on the first open.** On main the view showed "Loading analytics data..." the moment it opened,
  because the module was already there to draw it. Now the space above the leaderboard is empty until the file
  lands, and then the view fills in. The file is 39,491 B shipped, about 10 KB over the wire (10,109 B brotli, 11,343 B
  gzip). On the local sample server it was in after 77 ms. It was not timed on a slow connection. Every later open in
  the same session draws at once, as before. The other lazy views (Storm, Money, Expenses and the rest) also draw
  only once their bundle is in.
- **With no signal, before the first online open.** See "Not checked" below.

## Checked

All of this ran on the final code.

- **The new test, failing first.** `tests/analytics-lazy-load-2026-12-10.test.js` runs the real loader, the real
  `goTo`, the real KPI-row step and the real `analytics-kpi.js` in one fake page. Its fake network hands the file
  over late, or fails it. On the unpatched page it failed: 17 passed, 17 failed, exit 1. With the change: 34 passed.
- **The lowered gate bites.** On the unpatched page the boot-budget gate fails two lines: `local script tags: 200 ≤
  199` and `shipped local script bytes: 2622 KB ≤ 2595 KB`. With the change: 36 passed.
- **The real page on the sample account, at 1280x800 and 390x844.** 28 checks, all pass:
  - a cold start lands on Home and never asks for the file, and a leads reload on Home does not ask for it either;
  - opening Analytics loads it once, and the view fills in: number tiles, AI texting card, adjuster card, leaderboard;
  - a leads reload while Analytics is open draws it again with the same numbers and no second download;
  - leaving and coming back does not load it again and is not blank;
  - offline in the same session, after one online visit, Analytics still opens filled;
  - a cold open of `#/board` fills the view, with one script tag for the file;
  - a cold open of `#/dash` paints the KPI row, and a tap on the Active Pipeline card opens the Pipeline;
  - no page errors.
- **Same HTML before and after.** Opening Analytics from Home gives the same `#analyticsContainer` HTML (13,335
  characters), the same leaderboard and the same box, at both sizes. A cold `#/board` gives the same HTML at 1280. At
  390 one line of the AI texting card differed in one run (see "Left as it is"). On the Dashboard view the first five
  KPI cards are the same, after a cold `#/dash` and after going in from Home.
- **Suites.** `node scripts/run-test-manifest.js --bucket node`: 1311 of 1312. The one failure is
  `coach-4-screens-2026-11-30`, which fails on main too and has nothing to do with this change.
  `node tests/smoke.test.js`: 4449 passed. `--bucket smoke`: 75 of 75. The 41 suites that name the file, its
  exports or the board view also ran one by one and pass.
- **Gates.** `check-js-syntax`, `check-inline-html-scripts`, `asset-version-consistency`,
  `inline-style-ratchet`, `source-pin-ratchet`, `run-test-manifest --check`, `check-site-integrity`,
  `check-vault-index`.
- **Sample-account browser suites.** The pinned browser is not installed in this sandbox, so these ran with the
  sandbox's own Playwright: the zero-network walk (126 passed), `crm-dashboard-sample-render` (21),
  `crm-sample-boot-render` (24), `crm-home-boot-layout-shift` (17), `crm-overlay-keyboard` (102),
  `crm-layouts-render` (49), `layouts-visual-audit` (95).
- **The build the deploy ships.** A scratch copy of this tree was minified and joined the way the deploy does it
  (`minify-shipped.js --write`, then `concat-shipped.js --write --bundles`, on the copy only). In that copy the page
  has no tag for the file, no joined file holds the module, and the file ships at 39,491 B under its own URL. The
  same 28 real-page checks pass on it.
- **The open Analytics branch's copy of the file** was dropped into this tree for one run of the new test: 34 passed.

## Not checked

- **Offline on the real service worker.** The sample account's worker does not cache, and the real page needs a
  sign-in, so this was read, not run. `docs/pro/sw.js` caches a script the first time it is fetched. On main the file
  came down with the start-up scripts, so one online start was enough. Now the first fetch happens the first time
  Analytics or the Dashboard view opens online. Before that, with no signal, Analytics shows the leaderboard and the
  two cards without the number tiles, and the Dashboard KPI row stays empty. Opening the view again once back online
  loads the file (a failed download is retried on the next ask).
- **The two signed-in browser specs** that touch this code need the emulators and the pinned browser, which this
  sandbox does not have: `tests/e2e/pipeline-value-per-job.spec.js` (edited, see above; its new wait was run by hand
  on the sample account and settled in under a second with one script tag) and
  `tests/e2e/dashboard-actions-audit.spec.js` (not edited; it opens every view before it taps the KPI cards, so the
  file is loaded by then).
- **`tests/firestore-rules.test.js`** needs the Firestore emulator and was not run. This change does not touch rules.

## Left as it is

Three things already happen on main. This change does not fix them. The last two are races, and it shifts their timing.

- **Opening the Dashboard view from inside the app leaves the KPI row empty until the next leads load.** `goTo('dash')`
  refreshes the other tiles but never calls `renderKPIRow`. A cold open of `#/dash` paints the row, on main and here.
- **The "Doors Verified" card often disappears a moment after it is drawn.** `renderKPIRow` repaints the row when the
  invoices finish loading (`analytics-kpi.js`, the `loadInvoices().then` line), and that repaint drops the cards that
  were appended after the first paint (Doors Verified, and the margin card when there is one). On a cold `#/dash` the
  card was gone at the end in 7 of 8 runs on main and in 2 of 8 runs with this change. The order of the paints is the
  same in both (first render, jobs load, leads-load step). Only the timing moved by a few milliseconds. The first five
  cards are the same every time.
- **On a cold open of `#/board`, the AI texting card can end on one of two lines.** The card is drawn when the view
  opens and again when the leads land. Around that same moment the page gets its handle for calling the server
  (`window._functions`). If the handle is not there yet at the last draw, the card says "No AI reply drafts yet". If
  it is, the card calls the server. The sample account cannot reach the server, so there the card says "Couldn't
  load AI texting stats". Both endings were seen on both builds: the second one in 1 of 20 cold opens on main and in
  4 of 16 with this change. That is a small sample, so "more often" is not proven. Opening Analytics from Home ends
  on the second line on both builds. With a real sign-in, the first ending means the card says "No AI reply drafts
  yet" until the next draw even when there are drafts. That was not checked on a real account.

## For the open Analytics branches

The Analytics drill-down chain (seen at `21e8fe3a3`) edits the tag this change removed, and adds a Leaderboard click
that calls into the module. After this change is on main, that chain needs:

1. **`docs/pro/dashboard.html`:** the `analytics-kpi.js?v=14` to `?v=18` edit conflicts with the removed tag. Keep the
   comment, with no tag. Their other edits on that page stay (`crm.js` 39, `dashboard-api.js` 12).
2. **`docs/pro/js/script-loader.js`:** put the new number in the bundle entry instead: `'js/analytics-kpi.js?v=18'`
   under `analytics`. Their `money-dashboard.js?v=16` edit stays.
3. **`script-loader.js?v=`:** this change writes 283. A branch that writes 283 too merges without a word, but its
   `script-loader.js` is a different file, so it needs its own number. Bump it to the next free number in
   `dashboard.html` and `customer.html`: one above what main has when it lands, and not a number another open
   pull request already uses.
4. **`docs/pro/js/dashboard-api.js`, the rep-row click in `renderLeaderboard()`:** the leaderboard paints before the
   module may have arrived, and their handler returns early when `window.AnalyticsKPI` is missing, so an early tap
   would do nothing. Look up the row and its data first, call `ev.preventDefault()` in the same tick, then open the
   sheet at once if the module is there, or after `window.ScriptLoader.loadBundle('analytics')` if it is not:

   ```js
   const open = (ev) => {
     const row = ev.target.closest && ev.target.closest('[data-lb-rep]');
     if (!row) return;
     const k = 'rep:' + row.getAttribute('data-lb-rep');
     const d = window._lbDrill && window._lbDrill[k];
     if (!d) return;
     ev.preventDefault();
     const show = () => { const AK = window.AnalyticsKPI; if (AK && AK.openDrillData) AK.openDrillData(k, d); };
     if (window.AnalyticsKPI) show();
     else if (window.ScriptLoader) window.ScriptLoader.loadBundle('analytics').then(show);
   };
   ```

   `loadBundle` shares the download that `goTo('board')` already started, and asks again after a failed one.
5. **Checks to run again:** `node tests/asset-version-consistency-2026-11-14.test.js`,
   `node tests/dashboard-boot-budget-2026-10-03.test.js` (their start-up growth is the 1,174 B the ceiling already
   allows for), `node tests/analytics-lazy-load-2026-12-10.test.js` (it runs the real `analytics-kpi.js`),
   `node tests/analytics-drilldown-2026-12-09.test.js` and `node tests/smoke.test.js`.

Nothing else in that chain reads the module from outside the file.

## Update 2026-12-11: the loader number is 283, not 282

The contract-defaults change (#3445) reached main with `script-loader.js?v=282` before this change did, and the
Thursday change (#3446) edited the same file under that number. Both sides writing 282 on different loader files is
the case git merges without a word, so this branch merged main in and writes 283 in `dashboard.html` and
`customer.html`. The loader file is main's plus this change's `analytics` entry. The other tags are as they were:
`analytics-kpi.js?v=14`, `dashboard-actions.js?v=25`, `dashboard-bootstrap.module.js?v=52`.

## Update 2026-12-14: main moved on, so the numbers moved again

`main` reached `31627cae9` while this change sat in draft, and its loader tag there is `script-loader.js?v=290`, above the 283
this branch carried. Jo merged #3424 and #3452 and the Dec 11 to 13 fixes in the meantime. This branch merged main in. It now
writes:

- `script-loader.js?v=292` in `dashboard.html` and `customer.html`. 292 is unused by every open change (main is 290; the open
  ones sit at 291 and 296 to 299, and the rest of this stack takes 293 to 295).
- `dashboard-actions.js?v=28` (main 27, this branch 25; both changed the file) and `dashboard-bootstrap.module.js?v=54` (main 53,
  this branch 52; both changed it). A number neither side served, as the Dec 11 update asks.
- `dashboard-main.js?v=7`. Only this branch changed that file, and main is still on 6.
- `dashboard-widgets.js?v=14` and `dashboard-ui.js?v=16` are main's numbers: this change did not touch those files.
- The `analytics` bundle entry in `script-loader.js` reads `js/analytics-kpi.js?v=15`. Main fixed that file (#3462) and moved
  its number from 14 to 15; this change still does not touch its bytes, so the entry takes main's number. The tag stays out
  of `dashboard.html`.

Start-up bytes on the merged tree, measured with the pinned esbuild: dashboard shipped local 2,645,872 B (main
2,684,653 B, so 38,781 B less), dashboard blocking 89,669 B (main 89,591 B, +78 B, ceiling 90,112 B, 443 B of room),
customer shipped local 1,367,268 B (main 1,367,190 B, +78 B, because the customer page loads the same loader). No ceiling
is raised. The dashboard `localBytes` line goes down from main's 2625 KB to 2595 KB, which leaves 11,408 B.
