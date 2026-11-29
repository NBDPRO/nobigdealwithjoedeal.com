# Session 2026-11-29: Daily Success Focus view and faster start-up (MAIN lane, batch 3)

Branch `claude/ds-upgrade` (worktree `nbd-wt-ds`). Audit file items: roadmap.bigUpgrades 3 (slim the day page) and 5 (start-up).
Commits: `8888db903` Focus, `206ff0e8e` cloud loader.

## A. Focus, an opt-in day view

Joe's day page stays exactly as it is. Focus is a ninth layout in Appearance -> Layouts (`layout-logic.js`), so it uses the
same picker, storage key (`nbd_ds_layout`) and per-device rule as the other eight. Classic stays the default.

What Focus shows on a day page (`js/focus-ui.js`, `css/focus.css`):

- Morning: the check-in card, one card with the page's own non-negotiable and Top 3 fields, a closed "Your plan" line
  (read-only), and the Floor Score card.
- Log the day: the Diet section, the Workout Coach and weigh-in cards from Fitness, a Money plan button.
- Evening: the wrap-up card.
- "Show the full page" shows everything else. A search hit inside a hidden section turns it on.

How it stays safe:

- The non-negotiable and Top 3 are the same input nodes moved into the morning card, never copied, so the page still has one
  field per key (`ms-nonneg`, `l-p1..3`) and `collectPage` saves them as before.
- Nothing else is removed; hidden sections keep their values and save unchanged.
- The blocks are CSS `order` on the day page's flex column. Cards that other modules mount again later (check-in, wrap-up)
  keep their slot.
- Every rule in `css/focus.css` is scoped to `[data-ui="focus"] .fc-on`. `.fc-on` is set only by `arrange()`.
- Switching layout while a day page is open saves the fields and draws the page again. Checked: Classic -> Focus -> Classic
  keeps every field.
- `app.js` has two small hooks: `NBDFocusUI.arrange(wrap,p)` in `renderPage` (before the notes boxes are sized) and
  `NBDFocusUI.reveal(el)` in `jumpToField`.

The plan accessor for the join step:

- `NBDFocusUI.readPlan(dk)` in `focus-ui.js` is the only place Focus reads the Big 3, the 90-day vision and the why.
- Today it reads the newest filled-in copy from the day pages' Goals fields, and adds "from Nov 20" when that copy is older.
- When the PLAN lane's persistent goals land, point this one function at them.

Checked in Chromium at 393x852 (dark default), 360 (Paper) and 1280x800 (Light). There were no page errors and no sideways
scroll. Focus buttons are 44 px, the moved fields are 16 px, and typing saves. On a phone, the seeded test page was 3463 px
tall in Focus and 5978 px in Classic. Not checked: WebKit (not installed on this laptop) and a real iPhone.

Known limits:

- Focus arranges day pages only. The Dashboard is unchanged.
- The Diet section is shown whole, legacy meal table included. The food cards write into that table, and the FOOD lane is
  reworking it.

## B. Faster start-up without a build step

- `js/cloud-loader.js` (rules in `js/cloud-loader-logic.js`) replaces the two module tags, `js/auth-init.js` and
  `ds-firebase-sync.js?v=13`.
- It imports them, auth first and the sync after the deferred scripts, only when Firebase Auth's session record is on the
  device or the sample account is on.
  - The record is `firebase:authUser:*` in IndexedDB `firebaseLocalStorageDb`, or in localStorage / sessionStorage.
  - It never creates that database.
  - Anything it cannot read counts as "load".
- With no session it sends the same "signed out" events the sync used to send, so the menu's sign-in item and the chip work
  as before.
- It checks again on `visibilitychange` and `pageshow`, so a sign-in in another tab is picked up.
- The Apple Health card starts only after the loader has loaded.
- The App Check key script is now `defer` (still before the loader).
- The sync files are untouched.

Measured on a cold load, signed out, with `scripts/overnight-serve.mjs` on port 21100. Headless Chromium 393x852, service
worker blocked, Google Fonts aborted, median of 7 runs. The laptop was busy, so the timings are indicative:

| | before (3e9c4266c) | after (206ff0e8e) |
|---|---|---|
| requests | 110 | 105 |
| transfer (gzip) | 546 KB | 339 KB |
| decoded | 1681 KB | 897 KB |
| Firebase requests / decoded | 9 / 803 KB | 0 / 0 |
| first contentful paint | 420 ms | 232 ms |
| DOMContentLoaded | 959 ms | 493 ms |
| load | 1036 ms | 499 ms |

"After" includes the three new Focus files (+3 requests, about 5 KB). Behaviour was checked in Chromium for four cases:

- Signed out: nothing is fetched, the sign-in item shows, and no auth database is created.
- A session record in IndexedDB: both modules load.
- A session record in localStorage: both modules load.
- A session that appears later: the modules load on the next visibility change.

## For Joe (needs a decision)

- A concatenation / bundling step is not built. With Firebase gone from a signed-out launch, 105 requests remain:
  - about 85 scripts and 18 stylesheets;
  - each one is revalidated on launch (`firebase.json`: max-age=0, must-revalidate);
  - three or four bundles would remove most of those round trips.
  - It changes CI and what ships, so it is your call.
- The Google Fonts stylesheet (five families) is still render-blocking. Dropping DM Sans / Montserrat changes the look of some
  cards.
- Should Focus become the default some day? Today it is opt-in only.

## Notes for the join step

- `ds-firebase-sync.js` line 2 still says it is "loaded at the bottom of index.html". It is now imported by
  `js/cloud-loader.js`, and its `?v=` lives there.
- Any new `?v=` bump of the sync file goes in `cloud-loader.js`, not `index.html`.
- `tests/ds-workout-installable-2026-11-16.test.js` reads the loader's imports for its shared-version check.
- Version strings changed: `layout-logic.js?v=5`, `health-shortcut-ui.js?v=3`. New: `focus-logic.js?v=1`,
  `focus-ui.js?v=1`, `focus.css?v=1`, `cloud-loader-logic.js?v=1`, `cloud-loader.js?v=1`.

## Review after the network outage (same day)

- Re-checked both parts against the batch in the current code. Focus is the ninth entry in the existing layout list, Classic
  stays the default, and the plan is read only through `NBDFocusUI.readPlan`. The cloud loader is unchanged.
- Fixed (`ec3916c5d`): Quick Jump's weigh destination, its section chips and Next Up open sections through `openSection`, and
  only search hits asked Focus to show a hidden section. In Focus, "weigh" focused a weight field that was hidden. `openSection`
  now calls `NBDFocusUI.reveal(card)` first; outside Focus that does nothing.
- New Chromium suite `tests/ds-focus-startup-2026-11-29.test.js` (30 checks, wired individually with a ci.yml step). It covers block
  order, one field per key, saving, Focus -> Classic -> Focus, no dead ends, 393/360/1280 widths, signed-out start-up (no Firebase
  fetched, no auth database) and a session record loading auth then sync. Against the tree before the fix it fails only the weigh check.
- Screenshots looked at again: Focus at 393x852 and 1280x800 (dark). The morning check-in card shows only at the hours its own
  rule allows, the same as in Classic.
- Not checked: WebKit and a real iPhone.
