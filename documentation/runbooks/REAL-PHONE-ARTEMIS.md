# Real-phone testing with Google Artemis

2026-12-17, J-027. Joe: "we need to start using the Artemis repo for real phone testing".

This is a setup plan plus a small runner. Nothing is installed on Joe's computer
or phones by this PR, and nothing here runs in CI.

## What Artemis is

[google/artemis](https://github.com/google/artemis) is an open-source (Apache-2.0)
tool from Google that lets an AI model drive a real Android phone the way a person
would: it looks at the screen, taps, types and scrolls, from a plain-English
instruction. It connects over ADB (USB debugging) and runs as a Python 3.12+ app
managed with `uv`. It also ships an MCP server, so Claude Code can call it directly.

Checked 2026-12-17 on the repo page and its README:

- Genuine Google project under the `google` GitHub org, Apache-2.0, actively worked
  on. Part of its agent code is credited to Minitap's mobile-use project
  (`third_party/mobile_use`, also Apache-2.0).
- **Android only.** iOS is listed as a roadmap item, not a feature. So the
  **OnePlus 9** can be driven; the **iPhone 13 Pro Max cannot** (iPhone coverage
  stays with the emulated-phone Playwright suites in `tests/e2e/phone-*.spec.js`).
- Needs one LLM API key in Artemis's own `.env` (Gemini, OpenAI, Anthropic,
  OpenRouter or xAI). Every run is billed by that provider.
- Installs an "Artemis Accessibility Helper" app on the phone for reading the
  screen layout (optional; plain `uiautomator` works without it).

## How it fits NBD Pro's tests

| Layer | What it proves | Where |
|---|---|---|
| Node unit + contract tests | logic, money math, markup rules | `tests/*.test.js` (CI) |
| Playwright e2e, emulated phones | flows at phone sizes, every PR | `tests/e2e/` (CI) |
| **Artemis on the OnePlus 9** | the real phone: real Chrome, real keyboard, real photo picker, real touch | `tests/real-phone/` (by hand) |

Artemis is slow and costs a little per run, so it is a by-hand check before a
phone-facing release, not a CI gate.

## The flows

`tests/real-phone/flows.json` holds the flows; `tests/real-phone/run-flows.js` runs
them one at a time through `uv run artemis run "<instruction>"`.

| Flow | Writes data? |
|---|---|
| `signed-in-check`: NBD Pro is open and signed in to the **test account**; stops the run otherwise | no |
| `public-site-phone-fit`: homepage and the free inspection page fit the phone | no |
| `lead-intake`: add `[E2E] Artemis Phone Test` with a 555 test number | yes |
| `customer-page`: the customer page reads well; Call and Text are not tapped | no |
| `photo-upload`: upload the newest gallery photo to the test lead | yes |
| `estimate-draft`: start an estimate, save as draft, never send | yes |
| `quick-quote`: **off** until PR #3480 merges | n/a |
| `cleanup`: delete only the `[E2E] Artemis Phone Test` lead | yes |

Every instruction starts with the same safety rules (`SAFETY_RULES` in
`run-flows.js`): stay on nobigdealwithjoedeal.com; never tap Send, Email, Text,
Call, Share, Sign, Pay or a payment link; never type a password or code; only
touch records named `[E2E] …`. `tests/real-phone-flows-2026-12-17.test.js` (CI,
node bucket) fails if a flow drops any of those.

## Privacy

The model sees screenshots of the phone. So runs use **only the E2E test account**
from `tests/e2e/README.md` (Path A: `provisionE2ETestUser`, `e2eTestAccount: true`),
never Joe's real company account, so no customer names, addresses or numbers reach
the model provider. Use a separate, spend-capped API key for Artemis, not the
NBD Pro server's `ANTHROPIC_API_KEY` secret. Results land in
`tests/real-phone/results/`, which is git-ignored.

## Joe's one-time setup (each step waits for his yes)

1. On his computer: `git clone https://github.com/google/artemis`, then run its
   `start.bat` (Windows) or `start.sh`. That installs ADB, scrcpy, FFmpeg, `uv`
   and Python 3.12+ if missing.
2. On the OnePlus 9: Settings, About phone, tap Build number 7 times; then
   Developer options, turn on USB debugging. Plug in and allow the computer.
3. Pick a model provider and put one key in Artemis's `.env` (for example
   `GEMINI_API_KEY=…`). Set `ARTEMIS_HELPER_AUTO_INSTALL=false` so nothing is
   installed on the phone without asking. Check with `uv run artemis doctor`.
4. Optional: `uv run artemis helper install` for the Accessibility Helper.
5. Create the E2E test account (Path A in `tests/e2e/README.md`) and sign in to it
   in Chrome on the OnePlus 9 by hand. Put one roof photo in the phone's gallery.
6. Optional: `uv run artemis mcp --install claude` to let Claude Code drive it.

## Running it

```bash
# see the flows
node tests/real-phone/run-flows.js --list
# print the exact Artemis commands without running anything
node tests/real-phone/run-flows.js --dry-run
# run (from this repo, with Artemis cloned next to it)
ARTEMIS_DIR=../artemis NBD_E2E_EMAIL=<test account email> node tests/real-phone/run-flows.js
# just a couple of flows (signed-in-check always runs first)
ARTEMIS_DIR=../artemis NBD_E2E_EMAIL=<…> node tests/real-phone/run-flows.js --only customer-page,photo-upload
```

`--profile pro` uses the stronger, slower model profile. Exit code 0 means every
flow passed, 1 means a flow failed, 2 means setup is missing. If a run stops
part-way, run `--only cleanup` to remove the test lead, or call
`cleanupE2ETestData`.

## Open questions

- Artemis documents no machine-readable result, so pass/fail comes from its exit
  status. If that proves unreliable, switch the runner to the `artemis-client`
  Python SDK, which returns `succeeded` and a trace id.
- The button labels in the flows (New Lead, Upload Photos, New Estimate) are the
  ones in `docs/pro/` today; if they change, update `flows.json`.
