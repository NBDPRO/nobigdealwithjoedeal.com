# Daily Success: the food log is a list of items (2026-11-29)

Branch `claude/ds-food` (the FOOD lane of the 2026-11-29 Daily Success upgrade run), cut from `origin/main` at
`c6310a5a5`. Audit item: roadmap `bigUpgrades` 9, "Food log as a list of items with one Add button".

## What changed for Joe

- The Food card on a day page is now a list. Each food is its own item: name, amount, calories, protein, carbs, fat.
  Tap an item to edit it, move it to another meal, save it as a favorite or remove it. The x removes it at once and
  Undo appears in its place.
- One **Add food** button opens the add panel: pick the meal, then search or scan, tap a recent food or a favorite, or
  type it in. Every way in adds an item. Search and scan no longer glue the food onto the meal name (which was cut at
  120 characters); the servings go in the item's amount ("2 x 150 g").
- Each meal shows its items and a subtotal. The top of the card shows the day against its targets: calories, protein,
  carbs, fat.
- Up to four favorites stay on the card as one-tap chips. A new automatic **Recent** list sits in the add panel.
- On a phone nothing scrolls sideways (checked at 393, 390 and 360 px), every control is at least 44 px, the fields are
  16 px and the number fields open the number pad.
- The Food (Diet) section still opens by default. Nothing about that setting was touched.

## The stored shape (for backup, restore and sync)

Everything is inside the day page: localStorage **`nbd_dsp_v1`** -> `pages[]` -> `page.data`. The cloud sync
(`users/{uid}/ds_pages/{id}`) and the JSON download already carry `page.data` whole, so there is **no new storage key**
and nothing extra to back up, as long as a page's `data` is copied whole and its values stay strings.

For meal `i` = 0..3 (Breakfast, Lunch, Dinner, Snacks):

| key | holds |
|---|---|
| `diet-m{i}-name` | the item names joined with `" + "` (each once; at most 120 characters, a longer list ends `+ N more`) |
| `diet-m{i}-p`, `-c`, `-f`, `-cal` | the **meal total** of each number, as a string; `''` when no item has that number |
| `diet-m{i}-items` | the list, a **JSON string**; `''` or missing for a meal with no list |

The list: `{"v":1,"s":[name,p,c,f,cal],"i":[{"n":name,"a":amount,"p":..,"c":..,"f":..,"k":calories}, ...]}`.
`s` is the row exactly as it was written with this list. A number an item does not have is left out (blank is not a
typed 0). The five row keys are unchanged from before, so totals, adaptive calories, the weekly review, the Today bar,
the Rings, the food CSV and an **older copy of the app on another device** keep reading meal totals and need to know
nothing about the list. Favorites and targets are unchanged (`nbd_ds_food`, synced as `dsFood`).

### Lossless, lazy upgrade

- A meal with no list is one item with the row's own name and numbers. Nothing is written until that meal is changed,
  and a day that is only looked at gains no key (a meal gets its hidden `diet-m{i}-items` field only once it has a list).
- If `s` no longer matches the row, an older copy changed the row and left the list alone:
  - the row only grew (old name plus `" + X"`, no number went down): the extra is one more item (named `X`, or
    "Added on another device" when the name did not change);
  - the row is empty: the meal is empty;
  - anything else (typed over): the row wins, as one item.
  The meal total shown is always exactly the stored row. The list is rewritten on the next change in that meal.
- A list this copy cannot read (bad JSON, a newer `v`) is ignored and the row is shown as one item.

Rules and their tests: `docs/pro/daily-success/js/food-log-logic.js` (header documents the shape),
`tests/ds-food-items-2026-11-29.test.js`.

## Files

- `js/food-log-logic.js`: the item rules (`makeItem`, `mealItems`, `mealPatch`, `addItem`, `insertItem`, `updateItem`,
  `removeItem`, `moveItem`, `mealTotals`, `itemTotals`, `copyDayItems`, `recentItems`, `favToItem`, `itemToFav`). The old
  row tools (`addToMeal`, `copyDay`) stay.
- `js/food-log.js`: the card (rewritten). `js/food-search-logic.js`: `toItem`. `js/food-search-ui.js`: now the search /
  scan block inside the add panel; it no longer hooks the Diet section itself. `js/adaptive-calories-ui.js`: the
  maintenance card sits under the food card. `css/food-log.css`: new.
- `index.html`: one `<link>` for `css/food-log.css?v=1` after `flow-batch-3.css`; `?v=` bumps on the five changed food
  scripts. **No edit in `js/app.js` and none to the page's markup in `index.html`** (only its stylesheet and script lists).

## How it sits on MAIN's markup (for the join)

- `app.js`'s `buildDietSection` is still wrapped the way it was (`window.buildDietSection`). The wrapper now returns
  `<div class="fl-host" id="flHost">card</div><!--fl-slot-->` + the original section + `<div id="flStore" hidden>`.
- The original five-column meal table (`.tbl-wrap`) and the macro pills (`.macro-summary`, `#ms-*`) stay in the page and
  are hidden by `css/food-log.css` (`.fl-host ~ .tbl-wrap, .fl-host ~ .macro-summary`). They are still the stored
  totals: `calcMacros()`, `collectPage()`, the Today bar and the Rings read them. If the rules script fails to load there
  is no `.fl-host`, so the old table shows and works.
- If MAIN stops drawing a `diet-m{i}-*` field, the wrapper adds a hidden one for it, so saving keeps working.
- The Today bar's calories / protein buttons (`tbGo` in `app.js`) land on `#fsQuery`. `food-log.js` listens for that
  click in the capture phase and opens the add panel first, so the field exists. If the Today bar changes, the tap falls
  back to scrolling to the card.
- Quick jump clicks `[data-fl-action="add"][data-i]`; favorite chips with that attribute are always on the card.
- Page search: `diet-m{i}-items` is a string in `page.data`, so `quickjump-logic.js` `searchNotes` and `app.js`
  `doSearch` can match text inside the JSON and show it raw. Suggested at the join: add `diet-m\d+-items$` to the `SKIP`
  pattern in `quickjump-logic.js` (INSIGHTS) and skip the same key in `doSearch` (MAIN).
- No Dashboard card was added.

## Checked

- `node tests/ds-food-items-2026-11-29.test.js`: 81 checks (data upgrade, stored shape, an older copy editing the row,
  totals, list tools, search to item, adaptive calories and export). 13 mutations of the rules each fail the suite (three of
  them only after a missing check was added).
- `tests/ds-phone-fit-2026-11-14.test.js` section 5 (`foodListChecks`, real Chromium, 390 and 360 px): add, edit, move,
  remove, undo, search to item, old rows, the stored shape, a reload, fit and tap targets, a page-search hit landing on the meal (26 checks; 10 mutations of
  `food-log.js` and `food-log.css` fail it). It lives in that suite because
  a new Chromium suite needs its own step in `.github/workflows/ci.yml`, which is outside this lane; the function is
  self-contained so it can be lifted into its own suite.
- Screenshots looked at: 393x852, 360x760 and 1280x800, NBD Default (dark) and NBD Light: the list, the add panel, the
  editor, Undo, the targets panel. Text contrast measured in all ten skins in those five states: clean after the
  favorites x was moved off dark red.

## Not done / open

- Not looked at on a real iPhone or in WebKit (WebKit is not installed on this machine; Chromium only). The numeric
  keyboards and the camera scan need a look on the phone.
- At **320 px** the page scrolls sideways by 8 px once the day passes 999 calories: the sticky Today bar's last button
  runs off the edge (`button.tb-i`, 286 to 328 px). It happens with the food card's code blocked too, so it is older
  than this change and it is MAIN's (the Today bar). The food card itself fits at 320.
- `FLOORS` in `scripts/run-test-manifest.js` was left alone (one new node suite): `--check` only warns; set it at the join.
- An item has no servings multiplier after it is added (edit the numbers), and there is no per-item time.
