# Daily Success, PLAN lane (2026-11-29): persistent goals, money history, weight import

Branch `claude/ds-plan` (worktree `nbd-wt-dsp`), three commits on top of `c6310a5a5`. Built from the 2026-11-29 audit's
expansions 4, 5 and 8. Nothing is pushed, merged or deployed. Other Daily Success lanes built in parallel; the join step
merges them. Earlier context: [DAILY-SUCCESS-ROADMAP-2026-10-21](DAILY-SUCCESS-ROADMAP-2026-10-21.md),
[DAILY-SUCCESS-SUNDAY-TARGETS-2026-10-23](DAILY-SUCCESS-SUNDAY-TARGETS-2026-10-23.md).

## What shipped

### 1. Persistent goals and a first-of-month review

- This month's Big 3, the 90-day vision and the long-term why used to be five fields on one day's page. They now live
  in one store and every day shows them.
- `js/goals-logic.js` (pure): carry forward (a month with no Big 3 of its own shows the latest earlier one), the
  90-day clock (a wording fix keeps it, "start again" restarts it), the review being due from the 1st until it is saved,
  and a month roll-up from what the tracker already keeps (days logged, full floor days over workdays, workouts, weight
  first to last, weekly reviews and their hard things, wins).
- Old page values are taken in without loss. Pages are never rewritten. A hand edit is never replaced by a page value.
  Older wording still sitting on a page is listed in the Goals sheet ("Earlier wording on your day pages").
- `js/goals-ui.js` + `css/goals.css`:
  - Day page: the Goals section shows a read-only view (month's Big 3, vision with its day count, why) and an Edit
    button. The page's own Sunday Review box stays.
  - Dashboard: a Goals card right under the floor streak. From the 1st it leads with "Review October, set November".
  - Sheets: "Goals" (step through months, edit the vision and the why) and "<Month> review" (hit / partly / missed per
    line, what happened, one line on the month, next month's Big 3).
- No edit to `app.js`. One `MutationObserver` on `#main` calls `mountDay()` / `mountDash()` after a render. Nothing wraps
  or re-runs `renderDash` or `renderPage`.

### 2. Money tab: dated balances, due days, payday checklist

- Saving a changed balance adds a dated point instead of only overwriting the number: per card, total card debt and the
  emergency fund. One point per day (the day's last save wins). The balances a plan already held become the first
  points, dated the day the plan was last saved (its sync stamp).
- The card says "down $350 since Nov 12". The new "Payday & balances" sheet charts the total and puts the plan's
  estimate next to the real pace, measured between two dated balances at least 14 days apart.
- Bills and cards take an optional due day (1 to 31). What is due in the next 7 days shows on the card and in the
  sheet. A 31 in a short month is its last day. A card with no balance owes no minimum. In the sheet each due payment
  is a "paid" tick for that due date (`paid`, `markPaid`): once ticked it leaves the card and Next-Up until next month.
- The plan's own lines are a payday tick list, saved on each tick. "Start the next paycheck" logs the old list and
  clears it, and asks once more while ticks are in progress.
- The plan's numbers did not move: `plan()` and `boardView()` are byte-identical with and without the new fields.

### 3. Paste-or-pick weight CSV import

- `js/weight-import-logic.js` (pure): reads comma, semicolon, tab or pipe files and plain typed lists; finds the date
  and the weight column by name or by content; pounds or kilograms from the column name, the cells, a unit column, a
  `#Units` line, the owner's own typed weights, or the size of the numbers (and says when it is a guess).
- A dry run first: rows to add, rows to update, rows skipped with the reason and the row as it was in the file.
- Imported weights go to their own store and are never written onto a day page, so a typed weight cannot be
  overwritten. `weightSeries()` in `tracker-history-logic.js` reads both and the typed one wins, so the trend, the goal
  bar, the Sunday weigh-in rule, the stats tile and the calorie estimate all see the imported history.
- `js/weight-import-ui.js` + `css/weight-import.css`: the "Bring in weights" sheet, opened from the Weight card. Two
  toggles fix a wrong guess (lb / kg, month-first / day-first). "Remove imported weights" asks twice.

## Stored data

| Key | New? | Shape | Synced / exported today |
|---|---|---|---|
| `nbd_ds_goals` | new | `{ v: 1, vision: { text, dk, at }, why: { text, at }, months: { 'YYYY-MM': { big3: { fin, phys, pers }, at, review: null or { marks: { fin, phys, pers }, note, at } } } }`; `at` 0 = taken from old pages, never hand edited | no (device only until the join) |
| `nbd_ds_weights` | new | a plain map `{ 'YYYY-MM-DD': lbs }` (60 to 700, one decimal, newest 3660 days) | no (device only until the join) |
| `nbd_ds_money` | existing, extended | adds `bills[].dueDay`, `cards[].dueDay`, `cards[].hist: [{ d, c }]`, `hist: { debt: [{ d, c }], fund: [{ d, c }] }`, `payday: { dk, done: [line keys], log: [{ d, n, of }] }`, `paid: ["card:Chase:2026-12-03", ...]` (kind:name:due date, newest 60, marks for due dates over 40 days old dropped on the next mark) | yes, already (`dsMoney`, and the JSON download) |

## For the join step (the main lane's files, not edited here)

- `ds-firebase-sync.js`, the `SETTINGS` table, two lines:
  - `{ key: 'nbd_ds_goals', field: 'dsGoals' },`
  - `{ key: 'nbd_ds_weights', field: 'dsWeights', firstMerge: 'map' },`
- `js/export-logic.js`, the `KEYS` table, two lines (and the JSON body that reads them):
  - `goals: 'nbd_ds_goals',`
  - `importedWeights: 'nbd_ds_weights',` The weight CSV there is built from pages only; it should also read this map
    (typed wins), or imported weigh-ins are missing from the download.
- Until those lines exist, both new stores are wiped by sign-out like every other `nbd_` key that is not synced.
- Dashboard mounts to move into the card registry: `NBDGoalsUI.mountDash` (new, no wrap), and the existing
  `mountDash` in `money-ui.js` (its old `renderDash` wrap was left as it was). The day-page mount is
  `NBDGoalsUI.mountDay`.
- `scripts/run-test-manifest.js` FLOORS is stale by the three new node suites (a warning, not a failure).
- Next-Up and a payment due today or tomorrow: the rule is in `onething-logic.js` (`nextUp` takes `opt.due`, kind `due`,
  tested in `ds-money-history-2026-11-29`). `nextup-ui.js` (main lane) needs two lines to show it:
  - in `context()`: `try { if (isToday && window.NBDMoney) o.due = window.NBDMoney.dueSoon(readJson('nbd_ds_money', {}), tk, 1).map((d) => ({ name: d.name, kind: d.kind, amount: window.NBDMoney.fmt(d.cents), inDays: d.inDays, paid: d.paid })); } catch (_) { /* optional */ }`
  - in `run()`: `if (kind === 'due') { if (window.NBDMoneyUI && window.NBDMoneyUI.openTrack) window.NBDMoneyUI.openTrack(); return; }`

## Second review (same day, after the two fix commits)

- The two fixes (`65353248d` the payday tick keeps the starting balance, `8972641cf` removing a card is not a payment)
  were re-checked against the code and hold.
- One regression of `8972641cf` fixed: a card taken out in the same save as a new card put in (a balance transfer to a
  new card with the old one closed, or a row deleted and typed again) read as "up $3,000". In that rebuild a card new
  in the same save now counts as owed from the first dated day, so it nets out (`debtSeries(cards, fromStart)`).
  That trade-off (new debt in that save not shown as a rise) was replaced in the third review, below.

## Third review (same day)

- `8d04b7580`: a card taken out while it still owed money no longer rebuilds the stored total from the cards that are
  left (that erased the paydown already recorded on the closed card, and the payoff of any card paid off and removed
  earlier). The stored total is kept and rebased: the closed card's part is taken out of the stored days, except the
  share of its balance that an undated card (new, or one that sat at $0) took up in the same save, which carries the old
  card's history on. Anything beyond the closed balance is new debt from today, so closing Chase ($3,000) and adding a
  $9,000 payment plan reads "up $4,000". Save hands `stampHistory` the stored plan (third argument) so only the cards
  really removed are subtracted. A partial transfer keeps that share of the old card's history.
- The Next-Up "due" item can now be finished: tick the payment paid under Payday & balances (see Stored data); the
  join line above passes `paid` through, and `nextUp` drops a paid row, so the day reaches "that's everything".

## Tests

- New, all in the node bucket of `tests/ci-manifest.json`:
  `ds-goals-2026-11-29` (119 checks), `ds-money-history-2026-11-29` (137), `ds-weight-import-2026-11-29` (167).
  Tables for the pure rules, then each screen module run in a `vm` through its real handlers.
- Mutation checks (break a guard, confirm the suite goes red, restore): goals 11 of 11, money 21 of 21, weight import
  27 of 27 killed. Three weight checks were tightened after a first pass let one mutant through.
- A real-browser pass (Chromium with the iPhone 14 Pro profile, 360 px, 1280 px; default dark and NBD Light): 146
  checks for goals, 120 for money, 92 for the import, all passing, with screenshots looked at. That script is scratch,
  not a committed suite: a Playwright suite needs a workflow step, which is outside this lane.

## Not verified, and known limits

- WebKit did not launch on this machine (the installed build does not match the Playwright version), so the iPhone
  checks ran in Chromium. The installed home-screen app was not tested. Joe's real iPhone look is still needed.
- Sheets are the tool's standard dark sheet in every skin (same as the coach, the review and money). Cards and the day
  view follow the skin.
- Search hits on old goal text still open the right page but no longer flash a field, because the five goal fields
  are gone from the page.
- Dates in an imported file are taken as written (no time-zone shift). A file whose dates have no year is not read.
- Another device still running a cached older copy of the tracker would drop the new money fields if the plan is
  saved there (the plan is one synced document, newest wins).
- Next-Up does not show a due payment yet: the rule is done (see the join step above), the two lines it needs are in
  `nextup-ui.js`, a main-lane file.
- The Finance Board snapshot (`boardView`) is unchanged, so the bot does not see the debt trend yet. That needs a
  field there plus a pass-through in `functions/agent-mcp-logic.js`.
