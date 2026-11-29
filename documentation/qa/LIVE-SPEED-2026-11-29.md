# Live phone speed after the hero-video change, 2026-11-29

A measurement only. No site code changed. This checks production after
[PR #3345](https://github.com/NBDPRO/nobigdealwithjoedeal.com/pull/3345) (one-line winter bar + lighter phone hero
video cut) deployed. The before numbers come from
[PAGE-SPEED-PASS-2026-11-28](../audit/PAGE-SPEED-PASS-2026-11-28.md).

## Method

- Lighthouse **13.6.0** (installed in a scratch folder, not the repo) against `https://nobigdealwithjoedeal.com`, on
  2026-11-29, Chrome 158 headless.
- Phone profile: mobile form factor, **375×812** at 2× DPR, Lighthouse's default simulated throttling (slow 4G,
  150 ms RTT, 1.6 Mbps, 4× CPU slowdown).
- **3 runs per page.** The table shows the **median of each metric on its own** (it is not one "median run").
- Pages: the homepage, `/inspect`, and `/areas/milford-oh`. Milford is a town page that gets the
  `neighborhood-pond-flyover` loop from `site-src/data/hero-video.json` (`^areas/…-(oh|ky)`), and it is in the 11-28
  baseline too.
- Live HTML checked first: the homepage and Milford both reference the new hashed phone cuts
  (`topdown-install-spin-720x1280.135a67a4ce.av1.webm`, `neighborhood-pond-flyover-720x1280.697e390fff.av1.webm`).
  So #3345 is live.
- **TBT stands in for INP.** A lab run has no real taps, so there is no INP. Max potential FID is listed per run below.
- "Video start" is the time the hero video request went out, from Lighthouse's network log. The log records real
  (unthrottled) timings, so it is compared with the real `load` event from the same run.
- Tooling notes for next time:
  - Lighthouse 13.6 also hit `NO_NAVSTART` here: one run each on /inspect and Milford, then about six retries in a
    row. A few minutes later it worked again with no change.
  - The keyless PageSpeed Insights API returned **429 (daily quota)** all morning, so PSI was not a fallback.

## Results: production, 2026-11-29 (median of 3)

| Page | Perf | FCP | LCP | TBT | CLS | Transfer | Requests | Hero video | Video request vs `load` |
|---|---|---|---|---|---|---|---|---|---|
| Homepage | 84 | 1.7 s | 2.5 s (2,537 ms) | 474 ms | 0.011 | 1,148 KB | 44 | 624 KB (AV1) | +55 ms after load (1,125 vs 1,070 ms) |
| /inspect | 99 | 1.6 s | 1.6 s | 76 ms | 0 | 227 KB | 28 | none | n/a |
| /areas/milford-oh | 96 | 1.8 s | 2.1 s | 143 ms | 0 | 1,073 KB | 35 | 546 KB (AV1) | +45 ms after load (930 vs 885 ms) |

Per run (perf / LCP / TBT / CLS / KB / requests / max potential FID):

- Homepage: 79 / 2,945 / 562 / 0.011 / 1,328 / 46 / 676 · 90 / 2,482 / 312 / 0.011 / 1,148 / 44 / 547 ·
  84 / 2,537 / 474 / 0.011 / 1,148 / 44 / 520. Run 1 also pulled 182 KB of third-party bytes (Analytics). The other
  two runs pulled 3 KB.
- /inspect: 99 / 1,564 / 20 / 0 / 227 / 28 / 393 · 99 / 1,568 / 76 / 0 / 227 / 28 / 592 · 97 / 1,034 / 188 / 0 / 227 /
  28 / 357.
- Milford: 83 / 1,990 / 603 / 0 / 1,074 / 35 / 478 · 97 / 2,107 / 98 / 0 / 1,073 / 35 / 867 · 96 / 2,147 / 143 / 0 /
  1,073 / 35 / 807.

The hero video was the same file at the same size in every run. On both pages it is the single biggest request.

## Before vs after

The before numbers are production on 2026-11-28 from the
[11-28 note](../audit/PAGE-SPEED-PASS-2026-11-28.md). They were taken at **390×844**, with **2 runs**, and the table
there shows the *lower-scoring* run, not a median. Its request counts were not recorded. So the two sets of numbers
are close but not exactly the same setup. Bytes and video size can be compared fairly. The timings only show
direction.

| Page | Transfer before → after | Phone video before → after | LCP before → after | CLS before → after | TBT before (range) → after (median) |
|---|---|---|---|---|---|
| Homepage | 1,433 → **1,148 KB** (−20%) | 904 → **624 KB** | 2.3 → 2.5 s | 0 (that sample) → 0.011 | 125–719 → 474 ms |
| /inspect | 227 → 227 KB | none | 1.0 → 1.6 s (runs: 1.0–1.6 s) | 0 → 0 | 183–279 → 76 ms |
| /areas/milford-oh | 1,560 → **1,073 KB** (−31%) | 1,042 → **546 KB** | 2.3 → 2.1 s | 0–0.127 → **0** | 188–212 → 143 ms |

What changed:

1. **The phone video cut is live and doing its job.** It is about 280 KB lighter on the homepage and about 500 KB
   lighter on the town page. A phone visit to Milford is about 31% lighter, and a homepage visit about 20% lighter.
   This matches the 11-28 local estimate (21% and 33–39%).
2. **The hero video still waits for `load`.** Its request goes out 45–55 ms after the load event (the 11-28 note:
   `hero-video.js` waits for `load` plus an idle slot). It does not compete with the LCP image.
3. **The winter-bar CLS fix holds on the town page:** 0 in all 3 runs, where it was 0.127 on some runs before.

## Findings

- **No regression traced to #3345.** The video starts after `load`, so it can't move LCP or FCP, and transfer bytes
  went down.
- **Homepage CLS 0.011 in all 3 runs: small, below the 0.1 "good" line, worth a look later.** Lighthouse attributes
  it to `section#home > p.hx-cap` (the hero caption), and in run 1 also to `a.hx-leak` (0.004). The 11-28 local
  after-run measured 0.001 at 390 px. This run was at 375 px, so the caption may wrap differently at that width. Not
  investigated or fixed here. It's for a separate change if anyone wants it at 0.
- **Homepage LCP median is 2,537 ms, 37 ms over the 2.5 s "good" line.** One run was 2,482 ms. The 11-28 sample was
  2.3 s at 390 px. That is within the run-to-run spread of the homepage (TBT 312–562 ms in the same 3 runs), and the
  video isn't a cause because it loads after `load`. Watch it in Search Console field data rather than act on one lab
  set.
- **/inspect LCP 1.6 s vs 1.0 s before.** Two runs at 1.56 s and one at 1.03 s, with the same page weight (227 KB)
  as before, and #3345 doesn't touch /inspect. Run-to-run noise in simulated throttling, not a change.
- Homepage TBT (312–562 ms) stays the open item from the 11-28 note: style and layout work on a large page with big
  inline CSS, not one script.

## Raw data

The Lighthouse JSON reports (9 runs) were kept in the session scratch folder, not in git (each is about 1 MB).

## Update 2026-11-29 (later the same day): the homepage shifts, traced and fixed

Lighthouse's simulated runs get the preloaded fonts before first paint, so they mostly miss what a real slow phone
sees. A Playwright run of the live homepage at 414 px on throttled 4G (150 ms, 1.6 Mbps) with a `layout-shift`
observer found **CLS about 0.13**, from four separate causes:

| Cause | What moved | CLS (414 px, 4G) | Fix |
|---|---|---|---|
| The Google rating chip is revealed when the live rating arrives | The credentials list grows 2 → 3 rows; the Book button and leak box drop 28 px | 0.105 | Chip moved last in the list, its slot kept (invisible) from first paint: `docs/index.html` |
| Montserrat replaces the fallback | The credentials list re-wraps (2 vs 3 rows at 414–430, 320); the storm line re-wraps at some widths | (in the 0.105 event) | Matched local fallbacks (Arial / Roboto with `size-adjust`) for `.hx-storm` and `.hx-proof` |
| Bebas Neue replaces the fallback | The h1 loses a line (165 → 124 px); everything below it moves up 41 px | 0.012 | Matched fallbacks for the h1, and its width written as `7.28em` (`ch` followed the fallback's "0"; see the limits below) |
| The loop starts playing | The hero caption narrows for the pause button and re-wraps | 0.011 | The room is kept from first paint: `hero-video.css` (#3358) |

After both fixes, local at 360/375/390/414/430 px on throttled 4G with the fonts held back 2 s past first paint and
the chip revealed at 3.3 s: the storm line, credentials, Book button and leak box do not move. What's left is the
caption (fixed in #3358 on its own branch) and 1–2 px glyph nudges (0.002–0.004).

Limits, stated plainly:

- The size-adjust values were tuned on Windows Arial and Roboto Regular, which are the same fonts iOS and Android
  ship. **Roboto Bold** isn't installed on the tuning machine: its 119% is the middle of the window measured with
  Roboto Regular emboldened, so it's unverified on a real Android phone.
- The h1 fallback window is narrow (Arial 68–69%, Roboto 70–71%) because Bebas switches from 4 lines to 3 between 350
  and 355 px.
- **The h1 width took three tries.** Linux and Android hinting draw Bebas about 0.7% wider than Windows, and not
  quite in proportion to font size. On Linux, `main`'s own `18ch` heading is 4 lines at 375 px but 3 at 768.
  - `7.2em` (exactly `18ch` on Windows) and then `7.25em` both gave 4 lines at 768 px on Linux CI; the visual job
    caught both.
  - The first line, "The Cincinnati & N. KY", must fit: 7.19em on Windows, about 7.24em on Linux.
  - "who answers his own" must not fit: 7.31em on Windows.
  - `7.28em` sits in the overlap and gives 3 lines on both platforms. Side effect: Linux and Android phones at 375 px
    now get 3 lines where `main` had 4.
- The storm line's paragraph has many wrap points: within 320–600 px a few widths still differ by 4–5 px (under a
  line).
- At 601–700 px the announcement bar (site-wide nav) re-wraps on its own font swap. It's out of this phone fix.
