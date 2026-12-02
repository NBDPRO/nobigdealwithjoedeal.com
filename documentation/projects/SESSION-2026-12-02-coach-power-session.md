# Session 2026-12-02: Workout Coach power session

Joe asked for the coach to be pushed as far as it goes: pictures, charts, a better feel in the gym, an AI coach. He chose all four
lanes, public-domain exercise photos, and one pull request per batch (the coach-4 / coach-5 pattern).

| Batch | Branch | What |
|---|---|---|
| coach-6 | `claude/coach-6-exercise-visuals` | demo photos, how-to steps, muscle maps (this note's section 1) |
| coach-7 | `claude/coach-7-charts-pr` | progress charts and PR moments |
| coach-8 | `claude/coach-8-live-feel` | live-workout feel (rest ring, haptics, sounds, voice) |
| coach-9 | `claude/coach-9-ai-coach` | AI coach: a tap-to-ask read of your own log (this note's section 4) |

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

## 3. coach-8: live-workout feel

The coach already had a rest timer with +30 s, a rest bar, a sound and buzz alert, a screen wake lock and a readiness check-in, so this
batch adds only what was missing at the rack:

- **Rest ring.** A ring beside the rest line drains as the rest runs and turns green at "Go". Drawn by SVG attributes (pathLength 100),
  so no inline style; reduced motion stops the animation. Every rest keeps its total, including a restored one and +30 s.
- **Weight steppers.** On the set he is on (the first unticked working set of the first lift that still has one): minus and plus the
  lift's own plate step (5 lb when it has none) and "Last 160" to copy last time's weight. The weight starts from what is typed, then
  the target, then last time. Never below 0.
- **Voice cues (off until turned on).** Coach settings, "Voice cues". Speaks "Rest over" with the next lift, and the PR line, using the
  browser's own voice; nothing is sent anywhere. Best effort: iPhone needs a tap earlier in the session.
- **Left out on purpose.** A buzz on every tick: `coach-previous-rest` pins the exact vibrate calls, and iPhone has no vibration anyway.
- **Code and tests.** All in `workout-coach.js` 55 and `workout-coach.css` 42; `tests/coach-live-2026-12-02.test.js` (22 checks,
  three deliberate breaks each failed it). Looked at in a local browser; not on an iPhone, and the voice was not heard.

## 4. coach-9: the AI coach

**Choice made without asking, so say if it is wrong.** The ask was "an AI coach through the existing `claudeProxy`". The proxy needs the
browser to hold an ID token and send a prompt, and the workout page has neither `claude-proxy.js` nor a registered prompt. The repo's
own pattern for "AI on counted facts" is the `coachLine` callable (server-built prompt, number post-check, caps), so this batch is a
sibling callable, **`workoutCoachRead`**, not a change to `claudeProxy`. The other reading (a chat box on `claudeProxy`) was left out:
free text from the lifter into a billed model is the bigger risk, and a read on a tap is the part that reads the real history.

- **What he sees.** Progress screen, under the 12-week map: "Coach's read" with an "Ask the coach" button (from 3 finished workouts).
  Two or three plain sentences on what is going well and the one thing to change, in a panel with the brand bar. "Ask again" for a new one.
  The card says what leaves the phone. A no is a plain line (paid plan and a confirmed email needed, today's 5 used, offline, signed out).
- **What leaves the phone.** Counts only (`coach-ai-logic.js factsFrom`): workouts in 12 weeks, this week, goal, streak, days idle; up to six
  lifts as name, workouts, best and latest estimated max in whole pounds, workouts flat; hard sets per muscle group, this week and the week
  before. No notes, dates, body weight or photos.
- **Server (`functions/workout-coach-read.js`, `-logic.js`).** App Check and not-ghost; the AI kill switch, then the one gate (`aiGate`: verified
  email, paid plan, daily spend breaker); then **5 reads a user and 40 a company a day** (`workout_coach_read_quota`, 7-day TTL, Admin SDK
  only). The prompt is written on the server. Lift names are plain characters only and ride inside an `<untrusted_lifts>` fence; a name with a
  newline or a tag is dropped. The model is Haiku 4.5 at temperature 0.3, 260 tokens. **The answer is post-checked** with the same check as
  the OS Coach's focus line: every digit and number word must be a number the facts hold (the 10 to 20 weekly-set range included), or no
  read is shown ("checked"). Spend is recorded as `workout-coach-read`. No cache: each tap is a fresh read, which is what the cap is for.
- **Registered in.** `index.js`, `function-map.json`, `FUNCTIONS_INDEX.md`, `ai-models.js` (a raw-fetch row, which `ai-client-registry` demands of
  every Anthropic call site), `firestore.rules` (quota collection closed to clients), `firestore.indexes.json` (TTL on `expireAt`), and
  `viewer-callables` as `read-paid`.
- **Tests.** `tests/workout-coach-read-2026-12-02.test.js` (41 checks: clean-up, prompt, parse and number check, the callable with a fake model
  and fake Firestore, wiring) and `tests/coach-ai-2026-12-02.test.js` (28 checks: the counts against the real coach logic, the server's own
  clean-up accepting them, the wiring). Both in the manifest. `ai-client-registry`, `ai-gate-entry-points`, `ai-disabled-coverage` and
  `viewer-callables` pass with the new callable. `workout-coach.js` 56, `workout-coach.css` 43, `coach-ai-logic.js?v=1` on both pages.
- **Not done or not seen.** No real model answer was read: the card was driven offline in a local browser (the failure line, the busy
  state) and the answer panel styled with sample text. `firestore-rules.os-coach-ai` needs the emulator and was not run. Not deployed, so the
  callable does not exist in production until this merges and Functions deploy. Not on an iPhone. A free-plan account sees the button and
  gets the "paid plans" line; hiding it needs a plan check on the client that does not exist yet.
- **Left out on purpose.** A free-text chat (cost and injection surface), a stored history of reads (nothing to read it back), and a plan
  builder (the coach's own program logic already builds sessions; asking a model to write sets would need the same number check per set).
