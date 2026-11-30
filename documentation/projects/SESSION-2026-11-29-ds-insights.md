# Session 2026-11-29: Daily Success insights lane (trends card, past reviews, wider search)

Three items from the 2026-11-29 Daily Success audit (expansions 3, 6 and 10), built on branch `claude/ds-insights` from
`origin/main` c6310a5a5. All three are reads of data the tracker already stores: nothing new is collected, synced or sent,
and no server, rules or service-worker file changed. Part of [DAILY-SUCCESS-ROADMAP-2026-10-21](DAILY-SUCCESS-ROADMAP-2026-10-21.md).

## 1. "How I felt" trends card (Dashboard)

Seven ratings were stored and never charted. The card gives each one a row: a small line for the last 30 or 90 days, the
average, and how it moved against the days before.

| Rating | Scale | Where it is read from |
|---|---|---|
| Overall, Energy, Focus | 1 to 10, typed | day-page fields `l-ov`, `l-en`, `l-fo` |
| Body feel | 1 to 3 | evening wrap-up, through `NBDEodUI.load()` |
| Sleep, Soreness, Morning energy | 1 to 3 | morning check-in, through `NBDCheckinUI.load()` |

Files: `js/trends-logic.js` (pure), `js/trends-ui.js`, `css/trends.css`. `checkin-*.js` and `eod-*.js` are untouched.

Rules, all in `trends-logic.js` and all pinned by the suite:

- **A number is charted only if Joe entered it.** `parseRating` reads "7", "7.5", "7/10", "7 out of 10", "Overall: 7/10" and
  "7 - long day" as 7, and reads anything that is not plainly one rating out of ten ("75%", "7/8", "6-7", 0, 11, words) as
  nothing. A skipped wrap-up or check-in carries nothing.
- **Minimums.** A row needs 3 rated days before it gets a line and an average (below that: "Not enough data yet · 2 of 3
  days"). A comparison needs 4 days on each side; "now against before" needs 5 rated days in each period.
- **The chart.** One small chart per rating on a shared time axis (seven overlapping lines on two scales would not read).
  The y scale is the rating's own (1 to 10, or 1 to 3) and is never zoomed. The line is the 7-day average and breaks across a
  gap of more than 7 days; the dots are each day. Inline SVG drawn in code, no text inside it, coloured only from the theme
  variables (`--ac-text`, `--muted`, `--rule`), so it follows all ten skins.
- **Up to three plain sentences**, each carrying the day counts it rests on: floors after good against rough sleep (finished
  days, Mon to Sat), overall after good against rough sleep, the rating that moved most (or "holding steady"), best and
  toughest weekday. When none qualifies the card says "Not enough data yet for comparisons".
- **The floors comparison leaves a sleep floor out.** A rough night misses "Sleep 7+ hrs" by definition, so counting it
  would only say that rough sleep is rough sleep. The card uses the floor-tick prompt's own test for a sleep floor
  (`NBDFloorTick.RULES.sleep`), compares "every other floor", and says the sleep floor is left out. With no other floor
  there is nothing to compare and the sentence is not shown.

Mounting: **one function, `NBDTrendsUI.mountDash()`**. It is triggered by a `MutationObserver` on `#main` (direct children
only) and once at boot. It does not wrap `window.renderDash` and does not re-run it. When the Dashboard card registry lands,
call `NBDTrendsUI.mountDash` from it and delete the observer line in `boot()`. The card sits after the Progress cards
(`.pg-dash`), falling back to the Stats, export, money or review box.

Known limit: the check-in store keeps its last 30 mornings (`NBDCheckin.KEEP`) and the wrap-up its last 120 nights
(`NBDEod.KEEP_DAYS`), so on the 90-day view the three check-in rows can only be 30 days long. The card says so, reading the
numbers from those modules, and the note disappears by itself if the cap is raised (the audit's retention quick win, which
belongs to the lane that owns `checkin-logic.js`).

## 2. Past reviews, hard-thing follow-through, reviews in a row

Each Sunday review has been saved since October (60 weeks are kept) and only the newest was ever read.

- A **Past reviews (N)** button on the review card and in the review sheet opens every saved week, newest first. Each fold
  shows the floors, full days, floor streak, miss tax, weight change, the hard thing and the kept / bailed notes.
- Two numbers, on the card and on top of the list: the **hard-thing follow-through rate** and **reviews in a row**.

Rules, in `review-logic.js` (`pastReviews`, `followThrough`, `reviewRun`, `reviewSunday`):

- The only place a hard thing is ever marked is the NEXT saved review ("last week's hard thing: done / not done"). So the
  verdict on week N's hard thing is week N+1's `lastDone`; the newest one is "open"; one the next review left blank is "not
  marked". The rate is done out of the ones marked either way. Open and unmarked ones are counted and shown, never treated as
  done or as missed. No rate is shown until one has been marked.
- A review counts for its **nearest Sunday**, three days either side. A catch-up on Monday to Wednesday keeps the run; an
  unsaved current week does not break it (the card says it is still open); from Thursday a missed Sunday ends it.
- Numbers a review did not store are shown as unknown, never as zero. The list writes nothing.

The list is a `.wc-ov` sheet like the review itself, so `a11y-ui.js` gives it focus in, a Tab trap, an inert page behind it and
focus back. It opens on top of an open review without closing it (typed text survives); Escape and the back swipe close only
the top sheet. Like the review and coach sheets it is the same dark sheet in every skin; the card's button and line follow the skin.

## 3. Search covers wrap-ups, workouts and weekly reviews

The Go sheet only scanned day-page fields, so "when did I last do Romanian deadlifts" found nothing.

- **Workouts**: one row per matching lift with the LAST day it was done, that day's sets and how many days in all. Every
  word typed has to be in the lift's name or id, in any order ("romanian deadlift", "rdl", "db bench"). Per-lift notes are
  searched too. What counts as "done" is the Workout Coach's own rule (`historyOf` / `lastTime`: finished, not deleted, a
  working set logged); nothing in the coach's files or storage is changed.
- **Wrap-ups** (win, tomorrow's non-negotiable) through `NBDEodUI.load()`; **weekly reviews** (hard thing, kept, bailed)
  through the new read-only `NBDReviewUI.weeks()`.
- Each row is tagged with its source. Five of a kind, then "Show all N".
- Where a hit goes: a workout opens the coach's own history screen with that session unfolded (by pressing the coach's
  `hist-open` / `hist-toggle` actions; with no coach screen it falls back to that day's page); a wrap-up opens that day's page
  at the wrap-up card; a review opens Past reviews at that week. "Past reviews" is also a place in the Go list.
- **Debounce**: `debouncer()` in `quickjump-logic.js`. The first key after a pause paints at once; a burst paints once more
  120 ms after it stops. Enter and the arrow keys paint anything held back first, so they always act on what was typed.

## Tests

| Suite | Checks | What it holds |
|---|---|---|
| `tests/ds-trends-2026-11-29.test.js` | 73 | rating parser table, ranges and minimums, the chart's scale and gaps, every observation against a hand count, reads through the owners, the single mount function |
| `tests/ds-past-reviews-2026-11-29.test.js` | 42 | nearest-Sunday table, verdict pairing, rate, run table, the card and the list over a fake DOM, stacking over an open review |
| `tests/ds-search-sources-2026-11-29.test.js` | 68 | each source's hits, the lift matcher table, the debouncer on a hand-fired clock, the real sheet over a fake DOM with the real coach logic, where each hit goes |

All three are in the `node` bucket and use `tests/lib/src-kit.js` for page and stylesheet questions (0 source-text pins).
Every rule above was mutation-checked: the code was broken on purpose and the suite went red. The existing browser suites
(`ds-flow-batch-3`, `ds-flow-batch-2`, `ds-phone-fit`, `ds-layouts-phone-fit`) were run locally against the changed sheet.
Rendered and looked at in Chromium at 393x852, 360 wide and 1280x800 in dark and light skins.

Versions: `review.css` v3, `review-logic.js` v7, `review-ui.js` v12, `quickjump-logic.js` v2, `quickjump-ui.js` v2; new
`trends-logic.js` v1, `trends-ui.js` v1, `trends.css` v1.

## Not verified, and open

- Not seen on a real iPhone or in WebKit (WebKit is not installed on this machine); Chromium only.
- Not checked in the installed home-screen app. None of the three adds a `display-mode: standalone` rule.
- The workout hit depends on the coach keeping its `hist-open` / `hist-toggle` actions. If they are renamed the hit still
  shows the date and sets and falls back to the day page; the suite's stand-in will not notice the rename, so re-check it
  when the coach lane merges.
- For Joe to decide: whether the day ratings should become taps (1 to 10) instead of typed text. Typed text is why the card
  has to read "7/10" and skip "6-7"; the card works either way.
