# Session 2026-11-30: Workout Coach waves 4 and 5, the Daily Success join gaps, and the two visual passes

The next wave after [the 2026-11-29 join](SESSION-2026-11-29-small-apps-join.md), built for Joe one batch at a time. Joe had not
done his iPhone pass yet, so nothing here was checked on a real iPhone (section 7). Each batch:
- was reviewed by one sceptical reviewer agent;
- had every real finding fixed, each with a check that fails without the fix (mutation-checked);
- shipped as its own pull request through the merge queue.

| Batch | Branch | PR |
|---|---|---|
| coach-4: lighter week, cardio, sharing, deep links, CSV import | `claude/coach-4` | #3375 (merged, deployed) |
| coach-5: his own split days, rotations and gym profiles | `claude/coach-5` | #3377 |
| The four Daily Success join gaps | `claude/ds-join-gaps` | #3378 |
| ds-visual: surface tokens, Light / Warm Paper panels | `claude/ds-visual` | #3376 |
| coach-visual: the coach's token sheet (with this note) | `claude/coach-visual` | #3379 |

`main` moved under the batches: #3374 (another session's coach work: stall volume, RPE-gated sets, "by feel" line) landed
first. Each branch then merged `main`; the history was never rewritten (the repo blocks force pushes).
- **The trap.** Both sides had moved `workout-coach.css` to the same `?v=36` with different contents, and git merged that
  silently.
- **The fix.** Every later branch takes the next number: css 37 for coach-4, 38 for coach-5, 39 for coach-visual;
  `workout-coach.js` 51 for coach-4, 52 for coach-5.

## 1. coach-4 (#3375)

- **Fatigue and a deload week** (`coach-fatigue-logic.js`):
  - The card says when the last weeks look like too much, and offers a lighter week or "not now".
  - A started workout can undo the trim.
  - After the week, a lift whose newest session was a deload one takes its target from the sessions before the deload.
- **Cardio** (`coach-cardio-logic.js`):
  - Run, walk, bike, row, swim, stairs, intervals, a plank hold, or other. Minutes, seconds and an optional distance.
  - Saved as a workout with split `cardio`.
  - History has a Cardio filter. Body-weight lifts count his body weight (the nearest weigh-in within 30 days).
- **Share**: the share sheet first, then the clipboard, then a box to copy from.
- **Import**:
  - A CSV from another app, with a column picker for unknown files and questions for lift names it isn't sure of.
  - Nothing is stored until the import has been checked.
  - Workouts deleted on this device stay out.
- **Deep links**: `#log`, `#history` and `#progress`, plus home-screen shortcuts in the Workout manifest.
- A settings save keeps keys it doesn't know, so an older copy can't wipe a newer feature's settings.
- CI caught one a11y gap: the import's Yes chip needed `aria-pressed`.

## 2. coach-5 (#3377)

- **His own split days**: named days with slots (a movement, a lift or "coach picks", a rep range, sets, an anchor). A day
  the equipment in use can't fill gets a warning.
- **His own rotations**:
  - An order of built-in and own days; a saved rotation is put in use.
  - Names must be unique, and removing a day says which rotations go with it.
- **Gym profiles**: equipment and plates per gym, with chips on the card when there are two or more.
- Stored as `program` inside the one synced `nbd_ds_coach` document. The built-in rotation he had is kept.

## 3. The Daily Success join gaps (#3378)

1. **Restore keeps this device's deletes.**
   - A restore goes through the coach's own restore, so a workout deleted here whose delete hasn't synced
     (`nbd_ds_workouts_tomb`) stays deleted.
   - The fallback merge keeps those deletes out too.
2. **Imported weigh-ins are in the download.** They're in the weight list and CSV; a typed one wins its day. Both use the
   weight trend's 60-700 lb range.
3. **Focus redraws after a goals save.** After a restore it redraws only if the plan changed.
4. **The Workout backup carries its stamps.** The Workout app's Full backup has the sync stamps, and Daily Success's restore
   reads that file.

## 4. ds-visual (#3376): the scoped slice Joe chose

Joe was asked about the scope (the audit called this a large job). He chose the scoped slice over the full primitives pass.
- **Surface tokens on `:root`**: `--ui-panel`, `--ui-panel-2`, `--ui-panel-line`, `--ui-panel-ring`, `--ui-muted-on-panel`,
  `--ui-ok` and `--ui-banner`.
  - They cover the day page's dark panels, the dashboard week strip and the onboarding banner.
  - They hold the old fixed values, so the dark skins are unchanged (the Default before and after shots are identical).
- **Light and Warm Paper** put those panels on their own bar colour and the banner on their tab-bar colour, instead of
  near-black slabs on a light page. Every on-dark ink reads at least 4.5:1 there.
- **The week glance** is built from classes instead of inline styles, and its heading no longer changes font after a floor
  tap.
- **From the review**: a part-met day uses the on-dark orange, and the empty circles use a light ring.
- **For Joe's eye**:
  - On Paper, the panel's muted labels keep their blue-grey.
  - The full primitives pass (card, button, input and chip across all 12 skins) is still open.
- **Screenshots**: `documentation/qa/ds-visual-2026-11-30/`.

## 5. coach-visual (#3379, with this note)

- **A five-step type scale** on `:root` (`--wc-fs-1..5` = 12/13/14/16/22px) that every font size in `workout-coach.css` reads.
  - Nothing is under 12px, and the logbook layout's label meets the floor too.
  - The lines a lifter reads mid-set (target, last time, previous set, plates) are 13px.
- **One button base**: `:where(#wcCard, #wcOverlay) .btn` makes every coach button a 44px target at 13px.
  - The review caught a first version that outweighed the 14px buttons, and that also reached every Daily Success card.
  - The final version applies only to the coach and loses to the one-class button rules.
- **One chip**: the food and progress cards share one chip rule.
- **Screenshots**: `documentation/qa/coach-visual-2026-11-30/`.

## 6. Known and not fixed

- The share text's pounds leave out body weight on body-weight lifts.
- A delete that already synced from another device isn't known here, so re-importing or restoring an old file can bring that
  workout back.
- After an import question is answered, focus goes to the top of the screen.
- If two devices edit the program at once, the newer whole settings document wins.
- An import can file a workout under a day that isn't in the rotation in use.
- A copy of the page cached from before coach-4 could still save settings without the program.
- A live custom-theme preview started from Light or Paper with a light surface colour also lightens the panels.

## 7. Not checked on a real iPhone

Screenshots were taken at 393 and 360 wide in Chromium only (no WebKit). These were not checked on a phone:
- the share sheet and the clipboard fallback;
- the CSV file picker;
- the cardio date box and number pads;
- the home-screen shortcuts (`#log`, `#history`, `#progress`);
- the deload banner, the gym chips and the new type sizes at real phone text sizes;
- the Light and Warm Paper panels on a real screen;
- everything still open from [the 2026-11-29 join's list](SESSION-2026-11-29-small-apps-join.md).
