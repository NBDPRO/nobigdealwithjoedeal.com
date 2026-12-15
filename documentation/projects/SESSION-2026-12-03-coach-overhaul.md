# Session 2026-12-03: Workout Coach overhaul (coach-10 to coach-18)

Joe asked for a complete overhaul of the Workout Coach. He wanted:
- a new look
- extremely interactive
- fully customisable down to each exercise (times, reps and sets)
- every workout and every exercise to feel complete

The scoping answers:
- **Look:** both a dark and a light look, with a toggle.
- **Customise:** all four (each set on its own, rest and timers, tempo / RPE / notes, his own exercises).
- **Complete:** all four (warm-up and cool-down, a full exercise page, a finish summary, a guided live mode).
- **Delivery:** rebuild in batches, then "do every single batch in order".

The decisions are in memory note `workout-coach-overhaul-decisions-2026-12-03` (not in the repo). This note covers what shipped and how.

The batches are stacked PRs, each based on the one before. They sit on top of coach-9 ([#3396](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3396)), which follows the [12-02 power session](SESSION-2026-12-02-coach-power-session.md). Merge them in order.

| Batch | PR | Branch | What |
|---|---|---|---|
| 1 coach-10 | [#3397](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3397) | `claude/coach-10-set-model` | each lift's own prescription: per-set type / reps / weight / rest, tempo, RPE / RIR, a note |
| 2 coach-11 | [#3398](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3398) | `claude/coach-11-rx-editor` | the lift plan editor for all of the above |
| 3 coach-12 | [#3399](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3399) | `claude/coach-12-timers` | workout clocks and timed sets: holds, EMOM, AMRAP, intervals, Tabata |
| 4 coach-13 | [#3400](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3400) | `claude/coach-13-custom` | his own lifts in full: muscles, how-to steps, a link, a photo |
| 5 coach-14 | [#3401](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3401) | `claude/coach-14-warmup` | a warm-up before every workout and a cool-down after, each move his to change |
| 6 coach-15 | [#3402](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3402) | `claude/coach-15-expage` | every lift has its own page: how-to, his numbers, the curve, recent sets, notes, other options |
| 7 coach-16 | [#3403](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3403) | `claude/coach-16-guided` | Guide me: the workout one set at a time, with the rest and what comes next |
| 8 coach-17 | [#3404](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3404) | `claude/coach-17-summary` | the finish screen: against last time, hard sets per muscle, the warm-up / cool-down line, a share card (canvas PNG) |
| 9 coach-18 | [#3405](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3405) | `claude/coach-18-theme` | Dark and Light looks, picked in settings under "Look" |

## How it is built

- **New pure-logic modules** live in `docs/pro/daily-success/js/`:
  - `coach-exercise-logic.js` (the exercise page)
  - `coach-guide-logic.js` (the guided order)
  - `coach-summary-logic.js` (the finish screen and the share card)
  - Each sets `window.NBDCoachX` and `module.exports`. They load after `coach-flow-logic.js` on both pages (`/pro/daily-success/`, `/pro/workout/`).
- **The screen** is `workout-coach.js`. It reaches each module through an accessor:
  - `XP` = `NBDCoachExercise`
  - `GD` = `NBDCoachGuide`
  - `SM` = `NBDCoachSummary`
  - A missing module turns its feature off. It never throws.
- **The looks (coach-18):**
  - Every overlay colour in `workout-coach.css` reads a `--wc-*` token. Each token's fallback is the old dark literal, so Dark is unchanged.
  - `.wc-light` on `#wcOverlay` swaps in the brand light set: the wash `#F6F7F8`, navy ink and text, and `#A14A22` for accent text.
  - The overlay background stays a literal `#0A0C0F`, because three skin-sweep suites read it as a plain hex. The light block sets its own background.
  - The pages' `:root .wc-ov .btn-ghost` on-dark rule needs a stronger light override; without it the ghost buttons were pale grey on the wash. This only showed up in a rendered preview.
  - The tracker-history overlay (`#thOverlay`) also uses `.wc-ov`. It stays dark.
- **Tests:** one suite per batch, each registered in `tests/ci-manifest.json` after `coach-flow`, and each mutation-checked:
  - `coach-exercise-page-2026-12-03` (44)
  - `coach-guided-2026-12-03` (40)
  - `coach-summary-card-2026-12-03` (40)
  - `coach-theme-2026-12-03` (33)
  - Earlier batches have their own suites, named in their PRs.

## Gotchas found (worth knowing next time)

- **Duplicate function names in the coach closure are silent.**
  - What happened: a new `cardHtml` (the share card) replaced the dashboard's `cardHtml` and broke 10 suites.
  - The fix: it is now `shareCardHtml`, and `coach-summary-card` guards every top-level function name in `workout-coach.js` against duplicates.
- **`.wc-card` is the dashboard card class.**
  - What happened: coach-17 first styled the share card with a bare `.wc-card` rule (a centred flex column). That also restyled the dashboard card, and CI's phone-fit check caught every Daily Success layout scrolling sideways (473 px at 320).
  - The fix: the share card is now `figure.wc-share-card`, and `coach-summary-card` checks that `.wc-card` keeps its one rule.
- **The pro demo needs words for every new callable.** coach-9's `workoutCoachRead` failed `pro-demo-callable-words` until it got a WOULD line in `docs/pro/demo-sdk/firebase-functions.js`.
- **A theme can't be fully judged from tests alone.** The contrast maths passed while the page's own ghost-button rule still painted pale text. Render it and look.
- **The Write tool turns `\uXXXX` in a file's text into the literal character.**
  - This affects block-edit FIND text that copies escaped source.
  - Escape it after writing, or copy the literal characters.
- **Stacked squash merges.**
  - What happened: #3395 (coach-8) landed as a squash, so main's history no longer contained coach-8's commits and #3396 showed conflicts on main.
  - The checks that made the fix safe: the squash tree was identical to the coach-8 tip, and that tip was already inside coach-9.
  - The fix: merge main into coach-9 with `git merge -s ours`, which keeps coach-9's tree. The recipe is in memory note `stacked-pr-squash-recipe` (not in the repo).

## Left to do

- The iPhone pass for all nine batches. In particular:
  - Light in daylight
  - Guide me one-handed
  - The share card on a real phone (the canvas drawing has never been seen on a device)
  - Share-sheet support
- Merge in order: #3396, then #3397 → #3405. Each PR's diff only shows its own batch.
