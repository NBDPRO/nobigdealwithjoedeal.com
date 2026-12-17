# Real-phone testing with Google Artemis

2026-12-17, J-027. Joe: "we need to start using the Artemis repo for real phone
testing", then "I really do want real phone testing just not if it's an expensive
cost" and "We've been using playwright I'm just trying to get the to the xt level
of testing and QC".

So this is an AI layer **on top of** the Playwright suite, not a replacement for it.
It runs on **Gemini's free tier**, and moving to paid later is one setting. Nothing
is installed on Joe's computer or phones by this PR, and nothing here runs in CI.

## What Artemis is

[google/artemis](https://github.com/google/artemis) is an open-source (Apache-2.0)
tool from Google that lets an AI model drive a real Android phone the way a person
would: it looks at the screen, taps, types and scrolls, from a plain-English
instruction. It connects over ADB (USB debugging) and runs as a Python 3.12+ app
managed with `uv`.

Checked 2026-12-17 on the repo, its README and its config:

- Genuine Google project under the `google` GitHub org, Apache-2.0. Part of its
  agent code is credited to Minitap's mobile-use project (`third_party/mobile_use`).
- **Android only.** iOS is a roadmap item. So the **OnePlus 9** can be driven; the
  **iPhone 13 Pro Max cannot** (iPhone coverage stays with the emulated `mobile-webkit`
  Playwright project).
- Needs one model API key in Artemis's own `.env`. Its default config uses Gemini
  models (Flash for the steps, Robotics-ER for finding where to tap, Flash-Lite for
  step summaries).
- Can install an "Artemis Accessibility Helper" app on the phone. Our runner never
  turns auto-install on; plain `uiautomator` works without it.

## Cost: free tier first

From Google's Gemini API pricing page (read 2026-12-17):

- Gemini Flash and Flash-Lite have a **free tier**: no card, daily request limits
  shown in AI Studio. On the free tier, Google says the content sent "is used to
  improve our products". Runs only ever show the **E2E test account**, so that is
  test data, never customers.
- **Paid** is the same key with billing turned on in its Google project. Flash is
  listed at $0.75 per 1M input tokens and $3.75 per 1M output through Dec 31 2026,
  then $1.50 / $7.50 from Jan 1 2027.
- My estimate for one full run of the 8 active flows (not measured yet; the traces
  log real token use): roughly **$2 a run** on paid Flash now, about $4 from Jan 1,
  so about $10 to $20 a month for weekly runs. Free tier: $0, within its limits.
- Robotics-ER (the tap-finder) is not on the pricing page copy I read, so whether
  the free tier covers it is unconfirmed. The first `artemis doctor` and run will
  show it; if it is paid-only, the runner stops with a plain message, nothing is
  charged without billing on.

The runner's `--tier` flag only changes pacing: `free` (default) waits 30 seconds
between flows and stops cleanly on a rate-limit error; `paid` waits 0. The flag
spends nothing by itself; billing is set in Google's console.

## How the layers fit

| Layer | Runs | What it catches | What it misses |
|---|---|---|---|
| Node unit + contract tests (`tests/*.test.js`) | every PR, CI | money math, markup rules, safety strings | anything on a screen |
| Playwright e2e + visual (`tests/e2e/`, `tests/visual/`) | every PR, CI | broken flows, layout at 412/360/320 px, light and dark, hit-testing, pixel diffs, regressions | real Chrome on Android, the real keyboard, real fonts and touch, the gallery picker, anything a script didn't think to assert |
| **Artemis on the OnePlus 9** (`tests/real-phone/`) | by hand, before a phone-facing release | the keyboard hiding a field or Save, the back button and pull-to-reload, the real photo picker, text too small for a thumb, copy that would confuse a homeowner, totals or dates that don't add up, slow screens, the live site on a real network | exact pixel changes, edge cases nobody described, anything iPhone; it is slow and judged by a model, so it can be wrong |

So Playwright stays the gate. Artemis is the "real person with the phone" pass
that reads the screen and says what looks wrong.

## The flows

`tests/real-phone/flows.json` holds the flows; `tests/real-phone/run-flows.js` runs
them one at a time through `uv run artemis run "<instruction>" --standalone`.

| Flow | Writes data? |
|---|---|
| `signed-in-check`: NBD Pro is open and signed in to the **test account**; stops the run otherwise | no |
| `public-site-phone-fit`: homepage and the free inspection page fit the phone | no |
| `lead-intake`: add `[E2E] Artemis Phone Test` with a 555 test number | yes |
| `customer-page`: the customer page reads well; Call and Text are not tapped | no |
| `phone-navigation`: back button, pull to reload, keyboard over the New Lead form | no |
| `photo-upload`: upload the newest gallery photo to the test lead | yes |
| `estimate-draft`: start an estimate, save as draft, never send | yes |
| `quick-quote`: **off** until PR #3480 merges | n/a |
| `cleanup`: delete only the `[E2E] Artemis Phone Test` lead | yes |

Every instruction is built the same way: the safety rules (`SAFETY_RULES`), the
flow's task, its "Pass when", then the QC checklist (`QC_CHECKLIST`):

1. Anything cut off, overlapping, or scrolling sideways
2. Text or buttons too small to read or tap with a thumb
3. The keyboard covering the field being typed in or the Save button
4. Errors, blank screens, endless spinners, or `undefined`, `NaN`, `[object Object]`
5. A screen slower than about 5 seconds
6. Anything that would confuse a homeowner or a roofer
7. A price, total or date that doesn't add up

The safety rules: stay on nobigdealwithjoedeal.com; never tap Send, Email, Text,
Call, Share, Sign, Pay or a payment link; never type a password or code; only
touch records named `[E2E] …`. `tests/real-phone-flows-2026-12-17.test.js` (CI,
node bucket) fails if a flow drops any of those or the checklist.

## The report

Artemis is asked to answer with JSON: `passed`, `summary`, and `bugs` (each with
`severity` blocker/major/minor, `screen`, `what_happened`, `expected`, `step`). A
flow passes only if Artemis exits 0 **and** says `passed: true`.

Each run writes `tests/real-phone/results/<run>/` (git-ignored):

- `REPORT.md`: one line of totals ("7 of 8 flows passed. 2 bugs: 0 blocker, 1 major,
  1 minor."), the bugs worst first in plain English, and a table of flows with
  links to each flow's `trace.gif` and `recording.mp4`.
- `run.json`, and per flow `result.json` and `artemis-output.log`.

Text from the model is cleaned before it goes in the report: web addresses become
"link removed", and markup characters are dropped. Rebuild a report from a folder
with `node tests/real-phone/build-report.js <run folder>`.

## Privacy

The model sees screenshots of the phone. So runs use **only the E2E test account**
from `tests/e2e/README.md` (Path A: `provisionE2ETestUser`, `e2eTestAccount: true`),
never Joe's real company account, so no customer names, addresses or numbers reach
Google. Use a key made just for Artemis, never the NBD Pro server's secrets.

## Joe's one-time setup (each step waits for his yes)

1. **Gemini key:** in Google AI Studio, create a free API key in a new project
   just for Artemis. Leave billing off; that keeps it on the free tier.
2. **USB debugging on the OnePlus 9:** Settings, About phone, tap Build number 7
   times; then Developer options, turn on USB debugging. Plug into the computer and
   tap Allow.
3. **Artemis on the computer:** `git clone https://github.com/google/artemis`
   next to this repo, then run its `start.bat` (Windows) or `start.sh`. That installs
   ADB, scrcpy, FFmpeg, `uv` and Python 3.12+ if missing.
4. **Key in Artemis's `.env`:** `GEMINI_API_KEY=…` and
   `ARTEMIS_HELPER_AUTO_INSTALL=false`.
5. **Optional helper app:** `uv run artemis helper install` (better screen reading).
6. **Test account on the phone:** create the E2E account (Path A in
   `tests/e2e/README.md`), sign in to it in Chrome on the OnePlus 9 by hand, and
   put one roof photo in the gallery.
7. **Check:** `uv run artemis doctor`.
8. **Run:** see below. Open `REPORT.md` when it finishes.

## Running it

```bash
# see the flows
node tests/real-phone/run-flows.js --list
# print the exact Artemis commands without running anything
node tests/real-phone/run-flows.js --dry-run
# run on the free tier (from this repo, with Artemis cloned next to it)
ARTEMIS_DIR=../artemis NBD_E2E_EMAIL=<test account email> node tests/real-phone/run-flows.js
# a couple of flows (signed-in-check always runs first)
ARTEMIS_DIR=../artemis NBD_E2E_EMAIL=<…> node tests/real-phone/run-flows.js --only customer-page,phone-navigation
# after billing is on for the key's project
ARTEMIS_DIR=../artemis NBD_E2E_EMAIL=<…> node tests/real-phone/run-flows.js --tier paid
```

Other flags: `--profile flash|pro` (default flash; pro is stronger and slower),
`--pause <seconds>` between flows. `ANDROID_SERIAL` picks a phone if more than one
is plugged in. Exit code 0 means every flow passed, 1 means a flow failed or the
run stopped, 2 means setup is missing.

If a run stops part-way (a failed check, a free-tier limit), run `--only cleanup`
to remove the test lead, or call `cleanupE2ETestData`.

## Open questions

- Robotics-ER on the free tier: unconfirmed until the first run.
- The token estimate above is a guess until a real trace logs it.
- The button labels in the flows (New Lead, Upload Photos, New Estimate) are the
  ones in `docs/pro/` today; if they change, update `flows.json`.
