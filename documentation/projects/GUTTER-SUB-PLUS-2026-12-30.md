# Full gutter jobs at the company's own all-in prices (J-133, 2026-12-30)

Switch: `gutterSubPlusV2` (Firestore feature flag, absent = off). Off: every template and Quick
Proposal quote is what it was. No price, crew rate or margin is written here, in the code, or in the tests.

## What it does when it is on

- **Who hangs it (J-138):** every new gutter job opens on "Pick one": the company's own crew or the hired gutter crew.
  Until somebody picks, nothing is priced, saved or sent. Footage never picks the crew, and there is no default.
  - *Own crew:* the company's own prices, exactly as with the switch off. A size or template the company has no crew
    price for (6-inch, new construction) stops and asks. So does a partial run over 20 ft (`rules.ownRunLf`; Joe,
    2026-12-30, "Stop and ask me"), until somebody types a price a foot on the gutter line. All of its gutter lines count.
    Whole-house templates and the hired crew are not held to it. "Insert into estimate" and Quick Proposal leave a long
    run out and say to price it in Job Templates.
  - *Hired crew:* everything below. A hired job under the company's smallest price gets one line that brings it up to
    that price, "Minimum charge for a small gutter job". Only the hired job's own lines count toward it, and a
    template with a higher minimum keeps its own. No smallest price on file stops and asks. The crew's own smallest
    charge, when it is on file, is the least the job is booked as costing.
- **Which templates:** the ones carrying `gutterSubPlus` in `docs/pro/js/job-templates-data.js`: full K5, K6,
  gutters with guards, new construction, partial run. Repairs, downspout-only, the plan visit and the
  screens the company hangs itself are untouched. Half-round and copper stop and ask.
- **The price:** feet of gutter + feet of downspout + elbows + a guard, each at the company's own price for the
  size the rep picks. Removal, haul-away, corners, end caps, hangers, splash blocks, the trip and the cleanup are
  inside it. A second story adds downspout feet and nothing else.
- **Downspouts:** worked out from the feet of gutter (each template says how many for how many feet), rounded up,
  until the rep types a count. Feet and elbows follow the count until they are typed too.
- **No price on file = "no price", and nothing saves or sends.** It never uses the starter catalog.
- **One line on the customer's paper** (`JT GUTTER-JOB`) with the job total and what is included. Its parts carry the
  crew's rate for the margin and print no price per foot.
- **Two templates picked together**, in either order: a tear-off adds nothing to a new-gutter job; no second trip,
  cleanup or haul-away from another gutter template; two guards, repeated downspouts, or two runs without typed
  feet stop and ask. An unrelated repair keeps its own trip charge.
- **The total is the sum of its lines, to the cent.** A quote with nothing but gutter work priced on it isn't rounded up
  to the next $25 (`onlyGutterJob` in `estimate-logic-engine.js`, so a reopened estimate agrees). With other work on
  the quote it rounds as every quote does.
- **The guard's own warranty** follows it onto the paper, in words checked against the maker's sheets
  (`GUARD.*.warranty`). One guard's line never stands in for the other's, and the older wording in
  `upgrade-library.js` is not used for either.
- The gutter price and the minimum print as the whole prices they are, so the paper has no one-cent "Rounding" line
  (`_set` in `customer-estimate-rows.js`, both copies).
- Insurance scopes and a price typed on one estimate work as they did. So do steel and copper hung by the own crew; the
  hired crew has no price for them, so they stop and ask.

## Where things are

| Piece | File |
|---|---|
| Rules, quantities, combinations | `docs/pro/js/gutter-sub-plus.js` (`plan()`, called once by `resolveSelection`) |
| Private prices and rates | `catalogCosts/{companyId}.gutterSubPlus`, read and written by `docs/pro/js/catalog-costs.js` |
| The screen to type them | Job Templates, Company prices, Full gutter jobs (`docs/pro/js/gutter-sub-plus-settings.js`), owner or admin only |
| Quick Proposal | `docs/pro/js/quick-proposal-logic.js` asks who hangs it first, then size, stories, downspouts, elbows, guard, then uses the same `plan()` |
| Customer rows | `customer-estimate-rows.js` and its copy in `functions/` |
| Tests | `tests/gutter-sub-plus-2026-12-30.test.js` (invented prices) |

## Before it goes on

- Type the smallest price for a job the hired crew hangs, and what the crew charges at least, in the private screen
  (Small jobs). Without the first, every hired job stops.
- Tell the gutter crew: the guard maker's warranty needs its own install instructions, a screw into the fascia every 24 inches.
- **The build screen's boxes.** Typing feet on the gutter line or a downspout count changes the price at once, but the
  boxes for downspout feet, elbows and guard feet keep their starting numbers; the figure beside the box is the priced
  one. The fix is in `job-templates-ui.js`, which #3906 is editing, so it comes after that. Feet typed in Measurements
  move every box today.
- The own crew has no price for 6-inch gutters or new construction. Joe sets them, or those keep asking.
- "Who hangs the gutters?" is the last line of the template on the build screen, because a line added in the middle would
  move the company's saved prices. A better place for it is in `job-templates-ui.js`, after #3906.
- Settled by Joe, 2026-12-30: the 5-inch template starts at 5 downspouts. Its older notes say 6; the screen says it counts 5.

## Known limits

- The line-item builder (V2) has no all-in gutter price, so "Insert into estimate" leaves the hired
  crew's jobs out and says so. The own crew's go in as they do today.
- The switch is read with the other feature flags. On a phone that never got them (offline from the start) it reads
  as off, like every flag, and the old prices show.
- A leaf guard hung by the gutter crew on *existing* gutters is not covered; that stays an upgrade.
- `functions/flags-registry.js` gets its row after #3905, which is editing that file.

## Turning it on

1. Type the prices and rates in the private screen and read them back.
2. Turn the flag on for one login, quote a ZZ Test job, then for the company.
3. To undo, turn the flag off. Saved estimates keep the price they were quoted at either way.
