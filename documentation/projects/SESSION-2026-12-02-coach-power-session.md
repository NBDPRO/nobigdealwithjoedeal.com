# Session 2026-12-02: Workout Coach power session

Joe asked for the coach to be pushed as far as it goes: pictures, charts, a better feel in the gym, an AI coach. He chose all four
lanes, public-domain exercise photos, and one pull request per batch (the coach-4 / coach-5 pattern).

| Batch | Branch | What |
|---|---|---|
| coach-6 | `claude/coach-6-exercise-visuals` | demo photos, how-to steps, muscle maps (this note's section 1) |
| coach-7 | `claude/coach-7-charts-pr` | progress charts and PR moments |
| coach-8 | to come | live-workout feel (rest ring, haptics, sounds, voice) |
| coach-9 | to come | AI coach through `claudeProxy` |

## Free resources researched (verified 2026-12-02)

Kept here so the next batch does not repeat the search. Marked **V** if the page, repo or URL was opened and read.

| Resource | License | Verdict |
|---|---|---|
| yuhonas/free-exercise-db **V** | The Unlicense (public domain) | **Used.** 876 exercises, 2 photos each, steps, muscles. About 1 MB of JSON. Some entries thin or null |
| body-muscles (vulovix) **V** | Apache-2.0 | Not used: the hand-drawn map in `coach-media-logic.js` needs no dependency. Keep as the upgrade if 9 groups is not enough |
| uPlot 1.6.32 **V** | MIT | Candidate for batch 7 charts (tiny, fast). Must be vendored: the CSP blocks CDNs |
| canvas-confetti 1.9.4 **V** | ISC | Candidate for batch 7 PR moment. Use `useWorker: false` under the CSP |
| Lucide **V** | ISC (some Feather MIT) | Inline the SVGs used; keep both notices |
| MediaPipe Pose Landmarker **V** | Apache-2.0 | Opt-in rep counter experiment only. Lite model 5.8 MB, needs `wasm-unsafe-eval`; model licence not confirmed |
| Unsplash, Pexels, Pixabay, Coverr **V** | each own terms | Download and self-host. Pixabay API forbids permanent hotlinking; Unsplash API requires hotlinking with credit |
| wger data, ExerciseDB media, Liftosaur code | AGPL or per-entry CC | **Do not copy.** Ideas only |
| ApexCharts | non-standard | Avoid until its licence is read |

## 1. coach-6: exercise visuals

- **Photos and steps.** `scripts/build-exercise-media.js` matches 64 of the coach's 68 lifts BY HAND to free-exercise-db entries
  (no fuzzy matching, so a lift never shows another movement's photo), downscales to 560 px, writes
  `docs/pro/daily-success/img/ex/<id>-0|1.jpg` (3.1 MB) and `js/exercise-media-data.js`. Left without a photo: Landmine Press,
  Cable Lateral Raise, Machine Lateral Raise, Spanish Squat. Re-run with `--write` to rebuild.
- **In the logger.** A 64 px start/finish flip beside each lift's name; a tap opens both photos, the muscles it trains on a body
  figure, its level and the first eight steps. Reduced motion stops the flip. A lift with no photo draws as before.
- **On the card.** The "Hard sets, last 7 days" block gets a front-and-back body map shaded by the week's sets per group
  (none, low, building, plenty).
- **Code.** `coach-media-logic.js` (pure; `mediaFor`, `groupsOf`, `heatLevels`, `bodySvg`), classes only, no inline style.
  `workout-coach.js` 52 to 53, `workout-coach.css` 39 to 40, both pages load the data and the logic before the coach.
- **Tests.** `tests/coach-media-2026-12-02.test.js` (29 checks; in `ci-manifest.json`).
- **Not done.** Not checked on a real iPhone. The photos are not in the service worker's offline cache yet, so a lift's photo needs
  a connection the first time. Credit to free-exercise-db is in the script header; consider a line on the settings screen.

## 2. coach-7: charts and PR moments

- **No chart library.** The coach already draws its strength curve as plain SVG; uPlot and the others were researched (above) and not
  needed. Native SVG and CSS keep to the CSP and the "native before a library" rule.
- **Progress screen.** A 12-week consistency map (one cell a day shaded by hard sets), workouts, this week against the goal, and a
  streak. The curve gains a fill under the line and a ringed dot on every point that set a new best.
- **Streak.** Weeks in a row with at least the goal's lifting workouts (Coach settings' workouts a week, else 2). A week still in
  progress never breaks it. The card shows it from 2 weeks.
- **PR moment.** Ticking a working set that beats a best (`NBDCoach.livePR`, the same rule as the PR badge) shows a burst and a line,
  says it aloud for screen readers, and chimes and buzzes if the rest alert allows. CSS places every piece (no inline style);
  reduced motion keeps the line only.
- **Code and tests.** `coach-viz-logic.js` (pure), `workout-coach.js` 54, `workout-coach.css` 41;
  `tests/coach-viz-2026-12-02.test.js` (30 checks, in the manifest). Looked at in a local browser with seeded history; not on an iPhone.
