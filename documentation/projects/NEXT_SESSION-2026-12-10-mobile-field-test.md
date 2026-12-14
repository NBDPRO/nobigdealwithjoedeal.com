# NEXT_SESSION, 2026-12-10: mobile field test fixes (lane note)

Jo's live iPhone field test turned up four bugs. All four are worked in one PR,
[#3438](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3438), one commit per fix. This is a lane note, not the
live brief: the **Current handoff** pointer in [INDEX](../INDEX.md) names that. The full write-up (root causes, measurements,
what is not covered) is [mobile-field-test-2026-12-10](../qa/mobile-field-test-2026-12-10/README.md); this note is what
the next session needs to act on it.

## What shipped (PR #3438)

| Fix | What it does | Reaches Jo's phone |
|---|---|---|
| 1. Portal preview is not a customer view | The CRM's Preview mints a token with a server-held `purpose: 'preview'`; no view stamp, no alert, no throttle spend. | After the Cloud Functions deploy |
| 2. One strike card per customer | One card per customer, 1 on a phone and 2 on a wide screen, 30-minute memory in `localStorage`, clear of the palette and modals. | On the next hosting deploy |
| 3. One sync indicator | `#nbdSyncBadge` is the only notice (pill, or strip when offline or weak); `offline-banner.js` is gone. | On the next hosting deploy |
| 4. Record button off the list | The bottom-nav Record cell now also serves saved-bar accounts. | **Not until the flag is on** (below) |

## What needs Jo

1. **Turn the Record dock on for his phone, if he wants it.** In Firestore set `feature_flags/{his uid}` field `recordVisitTab: true`
   (`feature_flags/_default` widens it to everyone). Agents never write prod, and there is no in-app switch. Until then the round button
   still covers list rows mid-scroll exactly as photographed.
2. **Six cells or four tabs plus Record?** With the dock his saved bar (HOME, CRM, JOB TEMPLATES, D2D, MORE) gains a sixth cell. "JOB TEMPLATES"
   is 70 px of label in a 60 px cell at 390 px (no collision, but tight). The alternative is Record replacing one tab.
3. **A real-iPhone pass.** Everything here was measured in Chromium. Check on the phone: (a) CRM Preview on a customer opens the portal and no
   "viewing your..." card or alert appears; (b) a normal share link opened in a private tab on the phone gives exactly one card and one alert;
   (c) airplane mode with a few saves shows one amber strip (one number), and the pill replaces it when signal returns; (d) with the flag on,
   the Record cell sits in the bar and no round button floats over Home.
4. **Merge as a squash.** The first two portal commits carried the field-test customer's real name and phone number in a test fixture (scrubbed
   in a later commit; the fixtures are fictional now). The branch history still has them and cannot be rewritten from here, so squash-merge and
   delete the branch afterwards.

## Merge notes

- The PR changes `functions/**`, so the push-to-main deploy runs the Cloud Functions step as well as hosting.
- CI: the one real red on the earlier heads was `coach-4-screens-2026-11-30`, which was red on `main` itself; PR 3429 fixed it (merged
  2026-12-11, 01:44 UTC) and this branch has merged that `main`. A second, unrelated red: the `Brand-token visual assertions` job failed once in its
  Playwright install step (`apt` got HTTP 403 from `packages.microsoft.com`, so no test ran) and passed on the heads before and after it. `main` has
  since added an apt pre-check before every Playwright install (PR 3437, `scripts/ci-apt-ready.sh`; its
  [audit note](../audit/CI-APT-SOURCES-2026-12-10.md) names the same `packages.microsoft.com` failures) and this branch has merged it. The unit
  job's log is cut off at the end (`run-test-manifest.js` prints per-suite groups and then exits), but its stderr `FAILED:` line lists every failed
  suite and is complete.
  A second red seen late on 2026-12-10 is not this PR: `tests/e2e/inbox-layout.spec.js:81` (Authed E2E shard 2) fails for any run that reaches
  it between 23:30 and 23:59:59 UTC (the seeded lead's end-of-day "You promised" nudge outranks its web-lead reason, so the draft is the generic
  one; it failed the same way on an unrelated PR at 23:38 UTC and passes after midnight). Re-run the job, or push, outside that window. Shard 3,
  which runs the edited `phone-offline-safety.spec.js`, was green (185 tests).
- Asset versions moved: `offline-sync-status.js?v=2`, `offline-sync.css?v=2`, `buying-intent-strike.js?v=4`, `visit-recorder-tab.js?v=2` through
  `dark-features.js?v=21` (`main` is at 19 and draft PR 3461 takes 20 on other bytes; one number on two PRs merges with no conflict and ships
  new bytes under a cached tag, so this PR takes 21), `dashboard-api.js?v=15` (11 on `main` before; this PR took 12 and PR 3432 took 14, so the merge
  of `main` at `4b0d2f4` conflicted on that tag and on its two pins in `tests/chibi-2026-10-25.test.js`; 15 is used by no other open PR), plus the
  portal files. A new
  `css/buying-intent-strike.css?v=1` link sits after `css/materials-list.css` in `dashboard.html`. Do not put a new `<link>` within three lines of
  `css/offline-sync.css`: another patch's context window overlaps and a plain `git apply` fails (`--3way` hides it).
- `inline-style-ratchet`: `docs/pro/js` ceiling lowered 2076 to 2071. Boot budget: shipped script bytes went down. Exact figures from the test's
  own measure (pinned esbuild): the base commit had 514 B of headroom on the dashboard (2,685,438 B of 2,685,952) and 1,948 B on the customer page
  (1,416,292 B of 1,418,240), both pages at their script-tag ceilings (200/200 and 128/128). This PR takes 3,573 B off the dashboard's boot scripts and
  2,610 B off the customer page's (base commit against this branch, before any later `main` change) and one boot tag off each (199/200 and 127/128).
  With `main` at `4b0d2f4` merged in (two other PRs have since taken the `analytics-kpi.js` and `data-import.js` tags off `dashboard.html`, and PR 3432
  added 2,704 B to the dashboard's boot scripts and 98 B to the customer page's), the totals are 2,645,003 B (12,277 B of headroom, 197 of 199 tags)
  and 1,364,756 B (55,532 B, 126 of 128 tags); other PRs move those. This PR's own cut measures the same against that `main`: 3,573 B and 2,610 B.
  No ceiling was touched.

## Left on purpose

- Forwarded preview URLs, other token surfaces and in-preview actions (portal), the alert-health banner and sticky offline warning stacking, the
  strike card's no-preemption and accessibility details, the Record cell's rough edges: all listed in the QA note's follow-ups.
- `scripts/run-test-manifest.js` FLOORS (stale by 34 on the disk count with `main` at `236562c`; a warning only, never edited per PR) and the
  pre-existing slack of one `style=` literal on
  `dashboard.html`.
- Kanban full screen on a phone with the flag on leaves no Record control, and references to the deleted `offline-banner.js` remain in a CSS comment
  and a few old notes (all listed in the QA note's follow-ups).

## Lessons

- A screenshot's real customer name and phone must not become a test fixture. `no-personal-data-in-repo` only catches formatted phones, so a bare
  ten-digit string and a real name get through it; use fictional values from the first draft.
- Full-screen layouts draw their own `role=status` `[data-lk-sync]` chip, so a count of "sync notices on screen" has to exclude it.
- In Playwright, call CDP `Emulation.setSafeAreaInsetsOverride` before `setViewportSize`, and watch a `tel:` tap through
  `Page.frameRequestedNavigation` (it is not a network request or a console message).
- `document.fonts.addEventListener('loadingdone')` re-measures label fit after web fonts land; a one-shot `document.fonts.ready` does not.
- The boot-budget test prints KB-rounded numbers; measure exact bytes before deciding there is room.
- `functions/node_modules` is an untracked symlink: never `git add -A` here, name the files.
