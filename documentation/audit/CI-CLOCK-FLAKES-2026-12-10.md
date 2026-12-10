# Two CI failures caused by the clock (2026-12-10)

Two tests failed in CI late on 2026-12-09 (UTC) on pull requests that did not
touch them. Both looked like flakes because a re-run a few minutes later
passed. Neither is random. Each one fails at a fixed time of day, every day.

| # | Test | Fails when | What kind of bug | State |
|---|---|---|---|---|
| 1 | `tests/ds-flow-batch-3-2026-11-09.test.js` (Daily Success flow batch 3) | the run crosses 00:00 UTC (7 pm Eastern in winter) | a bug in the test | fixed on this branch |
| 2 | `tests/e2e/inbox-layout.spec.js` line 126 (Triage Inbox) | the test runs between 23:30 and 24:00 UTC (6:30 to 7 pm Eastern in winter) | product wording that depends on the time of day | not changed, waits on Joe |

CI runs in UTC. That part is inferred, not read from a setting:
`.github/workflows/ci.yml` sets no time zone, `tests/playwright.config.js` sets
no `timezoneId`, and the failure times below fit UTC midnight exactly.

Until both are settled, a PR whose jobs land in those minutes can go red or
"flaky" whatever its diff says. A re-run outside those minutes passes.

Line numbers are for `origin/main` at `535a6aeb2`.

## 1. Daily Success flow batch 3

### What failed

Job 148770386620, "Pro demo zero-network walk (Chromium)", run 48434628753,
attempt 1. From its log:

| UTC time | Log line |
|---|---|
| 2026-12-09 23:59:32.29 | `node ds-flow-batch-3-2026-11-09.test.js` starts |
| 23:59:54.81 | block D4 starts (D1 to D4 all pass) |
| 2026-12-10 00:00:01.28 | block D5 starts |
| 00:00:01.92 | two checks fail. The first prints `{"has":true,"next":true,"open":true,"hero":true,"cards":4}` |
| 00:00:06.92 | `page.click: Timeout 5000ms exceeded` at line 439, exit code 1 |

### Cause (proven)

The test file takes "today" once, when it loads: `const NOW = new Date()` on
line 35, then `TODAY`, `YDAY` and `D3` from it. Every page it opens is seeded
with a saved page dated `TODAY`.

Each `open()` also pins the page clock. It pinned only the hour. The date came
from the wall clock at that later moment: `const t = new Date();
t.setHours(o.hour, 0, 0, 0);` on line 48, and the same pattern on line 653.
Those are the only two places the file makes a page.

So a file that loads before midnight and opens a page after it seeds "today"
as Dec 9 and tells the page it is Dec 10. The page then has no saved page for
its own today, and the Dash Today card correctly says "No page for today yet".
It draws no floors line and no floor buttons in that state
(`docs/pro/daily-success/js/nextup-ui.js` lines 116 to 126; the page's today
is `todayKey()` in `docs/pro/daily-success/js/app.js` line 144). D5 looks for
both and fails.

The product is right. Real users are not affected.

### Evidence from this session

All runs used the global Playwright (1.63.0) with `TZ=UTC`. The repo's pinned
browser is not installed on this machine. The clock was moved inside the test
process only (see "How the midnight runs were made" below).

The file as it is on `origin/main` (a scratch copy with only its two paths
rewired, lines 24 and 25):

| Clock | Result |
|---|---|
| normal | 246 passed, 0 failed |
| file loads 100 ms before midnight, so every page opens the next day | exit 1. Nine checks fail (five in D1, one in D3, one in D4, two in D5), then `page.click` times out at line 439. The two D5 failures and the JSON are the same as in CI. All 21 clock reads on line 48 fell after midnight. |
| file loads 40 s before midnight (the CI shape) | exit 1. D1 to D4 pass. Only the two D5 checks fail, with the same JSON, then the same timeout. D5 was the first block to open a page after midnight (00:00:00.090). The 20 opens before it were before midnight. |

Which block fails first depends on how fast the machine is. On this machine
D5 landed just after midnight with a 40 s lead. That it matched CI block for
block is partly luck. The 100 ms run is the one that does not depend on speed.

### What this branch changes

`tests/ds-flow-batch-3-2026-11-09.test.js`, two lines. Both pins now take
their date from the same `NOW` the seed uses: `new Date()` became
`new Date(NOW)` on lines 48 and 653. No assertion changed. Nothing is skipped.
No product file changed.

The fixed file, run in place:

| Clock | Result |
|---|---|
| normal | 246 passed, 0 failed |
| file loads 100 ms before midnight | 246 passed, 0 failed |
| file loads 40 s before midnight | 246 passed, 0 failed |

In the two midnight runs the file read the wall clock once, on line 35, and
never again. The process clock was past midnight when each run ended.

Other gates run on the branch: `node scripts/check-js-syntax.js` (2896 files
parsed cleanly), `node scripts/run-test-manifest.js --check` (clean),
`node tests/source-pin-ratchet.test.js` (6 passed, 0 failed).

### Not verified

- A real CI run across 00:00 UTC. The first one after merge is the real proof.
- The suite with the repo's pinned Playwright browser. It is not installed
  here.

One thing to know: after the fix a run that crosses midnight stays on the
load-time date from start to end. That is the point. It also means this file
never tests a real date change. `tests/ds-day-rollover-2026-11-14.test.js` is
the suite for that.

## 2. Triage Inbox reply draft

### What failed

`tests/e2e/inbox-layout.spec.js` line 126 expects the reply box to hold a
draft that matches `/thanks for reaching out|got your message/`. In every
failing attempt at that line the box held a different draft, the same one each
time:

> Hi ZZIBD..., following up on your roof. Is now a good time to talk?

| Job | Run | Test started (UTC) | What happened |
|---|---|---|---|
| 148755144950 | 48430397175, attempt 1 | 2026-12-09 23:36:54 | 3 of 3 attempts failed at line 126 with that draft. Job failed. |
| 148770360284 | 48430397175, attempt 2 | 23:56:26 | Attempts 1 and 2 failed at line 126 with that draft. Attempt 3 got past it and failed at line 146. Job failed. |
| 148770371102 | 48431448065, attempt 2 | 23:56:43 | Attempts 1 and 2 failed at line 126 with that draft. Attempt 3 passed. Job green, reported "1 flaky". |

All three are "Authed E2E (emulators, @shard2)". All are inside 23:30 to 24:00
UTC.

### Cause (proven for line 126)

This one is in product code, `docs/pro/js/layouts/inbox.js`.

- A customer can be on the Triage Inbox list for several reasons at once. The
  reasons are sorted by their reply-by time (line 273). The starter text in
  the reply box is worded after the first one (line 282).
- `suggestFor` (lines 107 to 116) has a sentence for a new lead, a missed
  call, a text or call, and an estimate. Anything else, a follow-up included,
  gets the general sentence on line 115: "following up on your roof. Is now a
  good time to talk?".
- The test's customer has three reasons: a new lead (reply within 30 minutes),
  a text (reply within 2 hours), and a follow-up, because the seeded text
  carries a promise by Jo ("Reply today", spec line 56). A follow-up with no
  dated task is due at the end of the local day, 23:59:59.999 (lines 224 and
  72).
- So in the last 30 minutes of the day the follow-up is the nearest deadline.
  It goes first, and the box gets the general sentence instead of the
  new-lead or got-your-message one.

Pure-logic repro, run in this session against `origin/main` with `TZ=UTC`. It
feeds the spec's seeded rows through the product's own
`groupNeeds`, `buildTodayPlan` and `buildItems`:

| Seeded at (UTC) | Draft matches the spec's pattern? |
|---|---|
| 20:00 | yes |
| 23:29:00 | yes |
| 23:30:30 | no |
| 23:40 | no |
| 23:59:20, drawn at 23:59:50 | no |
| 23:59:40, drawn at 00:00:10 | yes |
| 00:05 next day | yes |
| 22:30, new-lead reason not loaded yet | no |

The last row shows the window is wider when the new-lead reason has not
loaded. A text that arrived after 22:00 has its 2 hour reply-by time after
midnight, so the follow-up comes first.

### Why some attempts passed inside the window (inferred, not proven)

The follow-up reason only exists once Home's attention rows have loaded. That
happens a few seconds after boot (`docs/pro/js/home-attention.js` lines 529
and 624). If the box is read before then, the new-lead draft is still there
and line 126 passes. That would explain the two third attempts that got past
line 126. The trace files could not be downloaded in the recon session, so
this was not confirmed.

### One failure not explained

In job 148770360284 the third attempt failed at line 146: no "Could not save
that" message within 15 s. The recon's reading is that the E key was pressed
before the customer's text was part of the row, so "Done" had nothing to save
and answered with a different message. That is an inference from the code.
It is not proven and nothing here acts on it.

### Does this reach real users?

Yes, mildly, on the Triage Inbox layout only. A customer who texts, calls or
comes in as a new lead late in the evening, with a follow-up due that day,
gets the general "following up on your roof" starter instead of one that
answers their message. By reading (not run), the same holds at any hour for a
customer who already has an overdue follow-up, because a past due date sorts
before any fresh message. It is a draft. Nothing is sent until Send is
pressed.

### What this branch changes for the inbox

Nothing. `docs/pro/js/layouts/inbox.js`,
`tests/layout-inbox-2026-10-12.test.js` and `tests/e2e/inbox-layout.spec.js`
are untouched. Which wording to keep is Joe's call.

### Waiting on Joe

When a customer has just texted, called or come in as a new lead, and also has
a follow-up due, which starter should the reply box show?

**Option A. Answer their message.** The box says "got your message. When is a
good time to talk?", or "thanks for reaching out about your roof. When is a
good time for a quick call?" for a new lead. "following up on your roof. Is
now a good time to talk?" is used only when a follow-up is the only reason the
customer is on the list. The wording is the same at any hour.

- Size: line 282 of `inbox.js` becomes two lines (pick the first reason that
  is not a follow-up, fall back to today's choice when a follow-up is all
  there is). The order of the list, the timer and the "why" line do not
  change. A stored AI or team draft still wins.
- The E2E stays exactly as written and becomes true at every hour.
- Checked on a scratch copy of `inbox.js` in this session, not on the repo:
  the repro above passes at all eight times. A unit check written for it
  fails on today's code (4 passed, 2 failed) and passes with the change
  (6 passed, 0 failed, in UTC and in America/New_York). Seven suites that
  read or load `inbox.js` pass against the copy: `layout-inbox-2026-10-12`
  81, `inbox-overdue-days-2026-11-07` 9, `speed-to-lead-2026-10-19` 67,
  `call-to-close-viewers-2026-11-09` 94, `crm-layouts-audit-fixes-2026-10-15`
  61, `phone-calls-viewer-hidden-2026-11-09` 29,
  `sms-consent-declined-2026-10-13` 108, all with 0 failed.
- Not checked: the E2E itself. It needs the emulators and only runs in CI.

**Option B. Leave it as it is.** Whichever deadline is nearest picks the
wording. Late in the evening, or when a task is overdue, the box says
"following up on your roof. Is now a good time to talk?" even to someone who
just texted. Then only the test changes: it has to wait for the row's
Follow-up chip so the load order is settled, and expect the sentence the rule
gives for the browser's time of day. That writes the time-of-day rule into
the test.

The recon recommends A. Either way the code change is small. It changes the
words of a draft Joe sees and may send, so it is his decision.

Two shortcuts were looked at and rejected in the recon. Making the test also
accept "following up on your roof" loosens it: that sentence is also what a
row with no reasons at all gets, so a broken list would pass. Pinning the
browser clock in the E2E does not work either, because the seed uses real
server time.

## 3. The five sibling Daily Success suites

The same CI job runs five more Daily Success browser suites that take "today"
when the file loads. None of them pins the page clock at all, so the page
always uses the machine's real date. That is a different defect from flow
batch 3, which had a pin that took the wrong date. There is no pin to correct
with a one-word edit, so none of the five was changed.

Each suite was run in place, unchanged, two ways: with the normal clock, and
with the file loading 100 ms before midnight (Node and the browser moved by
the same offset). The two that passed were also run with midnight 12 s into the
run.

| Suite | Normal clock | Loads 100 ms before midnight | Can it fail at 00:00 UTC? |
|---|---|---|---|
| `ds-dash-registry-2026-11-29` | 55 passed, 0 failed | 52 passed, 3 failed | Yes, shown |
| `ds-flow-batch-2-2026-11-09` | 83 passed, 0 failed | 83 passed, 0 failed (and with midnight 12 s in) | Not seen, and no line found that would |
| `ds-no-kpi-tiles-2026-11-14` | 11 passed, 0 failed | 10 passed, 1 failed | Yes, shown |
| `ds-quick-wins-2026-11-09` | 73 passed, 0 failed | 73 passed, 0 failed (and with midnight 12 s in) | Not seen, and no line found that would |
| `ds-safety-quick-wins-2026-11-29` | 130 passed, 0 failed | 127 passed, 3 failed | Yes, shown |

The lines that prove it:

- **`ds-dash-registry-2026-11-29.test.js`: yes.** Line 37, `ago(n)`, reads
  the wall clock on every call. Line 38 fixes `TODAY` and `YDAY` at load.
  Line 191 seeds pages for `ago(2)`, `ago(1)` and `TODAY`; after midnight
  `ago(1)` is the same date as the load-time `TODAY`. Line 207 ticks floors
  on `TODAY` and line 213 expects today to count. Line 292 opens the page for
  which the page's own clock says `isToday`; there is none, so lines 300 and
  301 find no tile. The three failed checks are lines 213, 300 and 301.
- **`ds-flow-batch-2-2026-11-09.test.js`: not seen to fail.** `TODAY` and
  `YDAY` (lines 29 and 30) are used once, on line 39, to seed two pages.
  Every check reaches a page by position (`switchTo(0)`, `switchTo(1)`,
  `switchTo(-1)`). No check asks which page is today.
- **`ds-no-kpi-tiles-2026-11-14.test.js`: yes.** Line 25 fixes `TODAY` at
  load. Line 57 opens the page whose date equals the page's own `todayKey()`.
  After midnight there is none, the view stays on the Dashboard, and the
  check on line 61 ("the day page still draws its floor score") fails. The
  failure printed "TODAY FRI DEC 11": the view was the Dashboard, showing
  the new day.
- **`ds-quick-wins-2026-11-09.test.js`: not seen to fail.** `TODAY` and
  `YDAY` (lines 31 and 32) are used once, on line 41, to seed two pages.
  Pages are reached by position (`switchTo(0)`, `switchTo(-1)`).
- **`ds-safety-quick-wins-2026-11-29.test.js`: yes.** Line 33 fixes `TODAY`
  at load and line 82 (`todayIdx`) looks that date up. Lines 200 and 249
  compare the page the app itself opened as today with that index. Line 463
  seeds a `TODAY` page with every floor met and line 485 expects the
  Dashboard's "3/3 FLOORS MET" line. After midnight the check found no such
  line in any of the ten skins. The three failed checks are lines 200, 249
  and 485.

Limits of this check: only two positions of midnight were tried (100 ms after
load, and 12 s in for the two that passed). "Not seen to fail" rests on those
runs plus the reading above. It is not a proof for every position.

A fix for the three exposed suites would add a clock pin to each `open()`
that takes its date from one load-time instant, and in `ds-dash-registry`
make `ago()` count back from that same instant. Each needs its own check
that nothing in the suite relies on the page clock moving. Not done here.

Two more suites turned up in a grep for the same pattern. They were not run:
`ds-focus-startup-2026-11-29.test.js` (load-time `TODAY` on line 35, and its
two pins on lines 137 and 138 start from a fresh `new Date()`, the shape flow
batch 3 had) and `ds-phone-fit-2026-11-14.test.js` (load-time `TODAY` on line
43, no pin).

## How the midnight runs were made

A scratch preload script (`node -r`), not committed, did this inside the test
process:

1. Replaced `Date` so that the suite file's first read of the clock returned
   23:59:59.900 local time. After that the clock ran at normal speed. An
   option moved the first read further back (40 s, 12 s) so that midnight
   fell in the middle of the run.
2. Printed every clock read the suite file made, with its line number, so
   the log shows which side of midnight each read fell on.
3. For the sibling suites, which do not pin the page clock, gave every
   browser context the same offset with an init script.
4. Pointed `require('playwright')` at the global install.

The CI job logs were downloaded with `gh api` in the recon session and read
again here. Job details (run, attempt, start time, result) were read with
`gh api` in this session. Trace artifacts could not be downloaded.

## Follow-ups

- Joe: option A or B for the inbox draft (section 2).
- Pin the clock in `ds-dash-registry`, `ds-no-kpi-tiles` and
  `ds-safety-quick-wins` (section 3), and look at `ds-focus-startup` and
  `ds-phone-fit`.
- After merge, look at one run of the flow batch 3 step that crosses 00:00
  UTC.

Related: [SESSION-2026-11-09-ds-flow-batch-3](../projects/SESSION-2026-11-09-ds-flow-batch-3.md)
(the session that added the flow test),
[SHARD2-DEFLAKE-2026-10-04](SHARD2-DEFLAKE-2026-10-04.md) (earlier @shard2
root causes).
