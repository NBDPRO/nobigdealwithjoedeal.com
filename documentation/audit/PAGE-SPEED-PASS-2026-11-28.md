# Page-speed pass, 2026-11-28 (marketing site, phone)

Follow-up to [PERF-AUDIT-2026-11-04](PERF-AUDIT-2026-11-04.md). Seven homeowner pages were measured against
production, the two biggest real problems were fixed, and the rest was left alone on purpose (see "Checked, not
changed").

## Method

- Lighthouse **13.6.0**, mobile (simulated slow 4G, 4× CPU, 390×844), two runs per page; the table shows the run
  with the lower performance score (`scripts/overnight-lh.mjs`). Install it outside the repo:
  `npm install --prefix <dir> lighthouse@13`.
- **Lighthouse 12.6 (the 11-04 version) no longer works here**: every run against Chrome 158 failed with
  `NO_NAVSTART`. Use 13.x.
- In Git Bash, prefix the run with `MSYS_NO_PATHCONV=1`. Without it, a `--pages /,…` argument starting with `/` is
  rewritten to `C:/Program Files/Git/…`.
- Shifts were traced with a Playwright `layout-shift` observer (sources' before/after rects) and a per-frame sample of
  the bar's height, same throttling.

## Before: production, 2026-11-28 (main at 0a8d6eb9 when measured)

| Page | Perf | FCP | LCP | TBT | CLS (worst of 2) | Weight |
|---|---|---|---|---|---|---|
| Homepage | 96 / 80 | 1.7 s | 2.3 s | 125–719 ms | 0 | 1,433 KB |
| /inspect | 97 / 94 | 1.0 s | 1.0 s | 183–279 ms | 0 | 227 KB |
| /areas/northern-kentucky (NKY hub) | 95 / 93 | 1.3 s | 1.9 s | 1–268 ms | **0.127** | 1,333 KB |
| /areas/milford-oh | 94 / 91 | 1.3 s | 2.3 s | 188–212 ms | **0.127** | 1,560 KB |
| /areas/covington-ky | 95 / 92 | 1.2 s | 2.2 s | 174–198 ms | **0.127** | 1,600 KB |
| /services/roof-leak-repair | 94 / 93 | 1.3 s | 1.7 s | 105–130 ms | **0.131** | 1,184 KB |
| /services/roof-leaking-around-chimney | 94 / 94 | 1.4 s | 2.0 s | 118–258 ms | **0.131** | 1,183 KB |

LCP is under 2.5 s everywhere and the LCP images are already preloaded. Fonts are self-hosted with `font-display: swap`
and preloads. JS is deferred and GA loads late. What stood out:

1. **CLS 0.13 on every page with the winter announcement slide** (Lighthouse caught it on 5 of 7 pages, intermittently).
2. **The hero background video is the biggest item on every page that has one**: 0.9–1.05 MB of the 1.2–1.6 MB.

## Fix 1: the winter announcement bar jumped (CLS 0.13 → ~0)

On phones the bar shows only the seasonal slide (`nbd-nav.css`, 2026-11-26 exception). The HTML ships the slide's
**long** text, which wraps to 2–3 lines on a 390 px phone. The bar is 52–67 px tall at first paint. The deferred
`ann-bar.js` swaps in `data-short` at DOMContentLoaded, the bar drops to 40 px, and the hero and everything below it
jump up 12–27 px. Chrome counts that as 0.125–0.131 of CLS. Some runs flag it `hadRecentInput`, which is why Lighthouse
only caught it some of the time. On town pages the same swap also reflowed the hero, a second 0.09 shift
(`.cred-strip`).

**Fix:** at ≤600 px (the same breakpoint as the JS swap) the seasonal slide is `white-space: nowrap; overflow:
hidden; text-overflow: ellipsis; min-width: 0`. The bar is 40 px from first paint. The long text is clipped for the
moment before the swap, and then the short text fits on one line. The settled bar is unchanged. One rule in
`docs/assets/css/nbd-nav.css`. Guarded in `tests/seasonal-ann-slide-2026-11-26.test.js`: the CSS declarations, plus
running `ann-bar.js` to confirm it swaps on the same query. Both checks fail on the old CSS.

**Local A/B** (this worktree served by `scripts/overnight-serve.mjs`, same Lighthouse settings, 2 runs per page,
the old and new `nbd-nav.css` swapped in place):

| Page | CLS before (2 runs) | CLS after (2 runs) |
|---|---|---|
| Homepage | 0.125 / 0.125 | 0.001 / 0.000 |
| NKY hub | 0.127 / 0.127 | 0.000 / 0.000 |
| Milford | 0.000 / 0.000 | 0.001 / 0.001 |
| Covington | 0.000 / 0.127 | 0.000 / 0.001 |
| Roof leak repair | 0.131 / 0.000 | 0.000 / 0.000 |
| Leaking around chimney | 0.131 / 0.131 | 0.001 / 0.000 |
| /inspect (no seasonal bar) | 0 / 0 | 0 / 0 |

The leftover 0.001 is the text swap moving the slide's icon a few pixels sideways.

## Fix 2: lighter phone cut of the hero video (Joe asked for it in this session)

`hero-video.js` already holds the loop until after `load` plus an idle slot, and skips it on reduced-motion,
Save-Data and 2g/3g, so it never touched LCP. But every phone on 4G or Wi-Fi still downloaded the portrait cut,
about 1 MB per page view. The portrait variants (720×1280) were re-encoded from the committed H.264 portraits. The
frame, duration and loop are the same, there's no audio and no metadata (`-map_metadata -1`, bitexact):

- AV1 (Chrome, Android, recent iPhones): SVT-AV1 VBR about 380 kbps (was 560–710 kbps).
- H.264 (older iPhones and the fallback): two-pass, about 480 kbps (was 670–980 kbps).

| Clip (pages) | AV1 portrait | MP4 portrait |
|---|---|---|
| topdown-install-spin (homepage) | 926 → 634 KB | 1,395 → 824 KB |
| neighborhood-pond-flyover (46 town/area pages) | 1,067 → 554 KB | 1,475 → 750 KB |
| snow-orbit-2026 (29 storm/leak/tarping pages) | 978 → 554 KB | 1,378 → 737 KB |
| shingle-reveal-pullback (24 pages) | 665 → 413 KB | 1,146 → 616 KB |
| crew-treeline-hover (27 pages) | 330 KB, **kept** (already under target) | 735 → 518 KB |

A 1:1 frame comparison of the pond clip shows slightly softer grass texture, with houses, cars and edges intact. That
is fine for a background loop under the hero overlay. Desktop and landscape cuts (720p, 1080p) are unchanged.
Imported with `node scripts/hero-video.mjs --import` (new hashed names; the immutable cache stays safe), restamped
127 pages, `--check` clean, and the `tests/hero-video.test.js` byte scan is green. All five clips played in a phone
viewport: AV1 through the page, and each new MP4 decoded on its own. The 1216:1215 sample aspect ratio on three
clips is inherited from the original encodes. It doesn't show, because the hero is `object-fit: cover`.

## After (local, both fixes, 1 run)

Same local server and settings as the A/B above, so compare these with the local "before" run, not with production.
The local server is plain HTTP/1.1 and gets no Analytics, so its LCP runs about 0.5 s higher and its weight about
0.1 MB lower than live, on both sides.

| Page | Weight local before → after | CLS before → after | Perf after | LCP after | TBT after |
|---|---|---|---|---|---|
| Homepage | 1,336 → **1,052 KB** | 0.125 → 0.001 | 94 | 3.1 s (before 2.9–3.1 s) | 0 ms |
| /inspect | 145 → 145 KB | 0 → 0 | 100 | 1.1 s | 77 ms |
| NKY hub | 1,276 → **776 KB** | 0.127 → 0.001 | 95 | 2.8 s | 0 ms |
| Milford | 1,473 → **972 KB** | 0–0.127 → 0.001 | 93 | 3.1 s | 0 ms |
| Covington | 1,514 → **1,013 KB** | 0–0.127 → 0.001 | 96 | 2.6 s | 0 ms |
| Roof leak repair | 1,140 → **726 KB** | 0.131 → 0.001 | 97 | 2.4 s | 0 ms |
| Leaking around chimney | 1,139 → **725 KB** | 0.131 → 0.001 | 96 | 2.6 s | 0 ms |

The phone loop now weighs 619 KB on the homepage (was 904) and 541 KB on town and storm pages (was 1,042 / 955).
A phone visit to a town or service page is about 33–39% lighter, and a homepage visit about 21% lighter. LCP and FCP
don't move, because the loop already started after load.

Production numbers can only be taken after the deploy. Re-run the "Before" command against the live site once this
PR is live.

## Checked, not changed

- **Project-card photos** (Lighthouse "image delivery", 48–109 KB on the homepage and town pages): the cards already
  use `srcset`/`sizes` and get the 640 px copy for an 80vw slot at the test's 1.75× DPR. The estimated savings are
  recompression, not oversizing. Not worth re-cutting the photos.
- **Homepage TBT** varies 125–719 ms between runs. It's style and layout on a 100 KB page with large inline CSS, not
  one script. No single fix.
- **Thursday welcome-video poster** (38 KB, far below the fold): `poster=` is fetched eagerly. Lazy-loading it needs
  JS and changes a pinned block (`tests/home-welcome-video-2026-10-05.test.js`), for a small gain.
- **Cache lifetime** on `/assets/{css,js}` is 1 day (unversioned file names). Lighthouse flags it, but it's deliberate.
- **Render-blocking CSS** on /inspect (four small sheets): FCP is already 1.0 s.
