# Design polish check: 17 tips (2026-12-14)

Joe sent the "17 Design Polish Tips to Give Claude (Before you publish)" list
(Charles Liu) and asked what the public site and NBD Pro miss. This is a
static read of the repo (no browser was available in the session), public
site first, NBD Pro second. Fixes landed in one draft PR on branch
`claude/project-thread-ja9h2t`; everything else is a recommendation.

| # | Tip | Verdict | Evidence |
|---|-----|---------|----------|
| 1 | Fewer alignment lines | Partial | Subjective; needs a visual pass at 375 and 1280. Not changed. |
| 2 | Meta tags + preview image | Pass (site) / gap (Pro links) | All indexable public pages carry og:title, og:image, twitter:card. Pro landing, pricing and blog posts too. Customer link pages (portal, estimate-view, sign) have none. |
| 3 | 24 fps or more | Pass | Hero videos 29.97 fps, welcome video 30 fps, Pro overlays capped at 30 fps (`docs/pro/js/theme-overlays.js:474`). |
| 4 | All shades the same hue | Partial | Warm neutrals (#f5f3ef, #e8e5e0) sit beside cool greys (#5d6673, #4b5563). Brand look, so not changed. |
| 5 | Buttons on one line | Not checked live | Needs a browser at 360/375. |
| 6 | Eased gradients | Partial, fixed one | Desktop service-hero scrim was a 3-stop linear fade; now eased (`docs/assets/css/service-revamp.css`). Homepage scrim is the same shape but `docs/index.html` is in open PRs. |
| 7 | Slashed zeros in code | Pass | DM Mono's default zero is marked; public mono falls back to SF Mono / Menlo. |
| 8 | Fade overlaps as a group | Not found | No stacked element fades that would show the seam. |
| 9 | Highlights stick out | Pass | Pro pricing "For a crew" card has an orange border and pill (`docs/pro/pricing.html:45`). |
| 10 | Use my design system | Pass | `DESIGN.md` plus CI contracts; the old orange only appears in a comment. |
| 11 | Keep the focus ring | Partial, fixed four | Global two-tone ring in `nbd-mobile.css`. Inputs that killed it now get a ring: storm-alerts fields, visualizer select and notes, guide email form. `roof-check.html` is in an open PR. Pro has about 120 `outline:none` on inputs (orange border only). |
| 12 | Nothing scrolls sideways | Likely pass | CI phone-fit spec at 412 and 360; body `overflow-x:clip`. Not tested live at 375. |
| 13 | No thin small text | Partial | Light weights only on FAQ "+" glyphs. Many labels under 11px (homepage logo subline 8px, footer badges, mobile CTA labels). Layout risk, not changed. |
| 14 | Urgency in words | Mostly pass | Status dots carry labels. Pro kanban stage-age pill shows only "14d" plus colour (`docs/pro/js/crm-pipeline.js:1184`). |
| 15 | Full screens in svh | Partial, fixed four | `100svh` added after the `100vh` fallback: body, project modal (two sizes), estimate step. Pro has about 25 more `100vh` uses. |
| 16 | Tint shadows on colour | Gap | About 950 pure-black shadows on public pages (mostly per-page inline copies). Not changed. |
| 17 | Hang the quote marks | Gap, fixed | `hanging-punctuation:first` on blockquotes and `.pullquote` (`nbd-mobile.css`). Safari only, ignored elsewhere. |

## Recommendations not applied

- Per-company link preview (og:image, title) on Pro customer link pages, rendered server-side so each roofer gets their own.
- Homepage and roof-check fixes (eased scrim, focus ring) once the open PRs on those files merge.
- Pro inputs: one shared `:focus-visible` ring that beats the many `outline:none` rules.
- Kanban stage-age pill: add a word ("stale", "overdue") next to the colour.
- Move remaining Pro `100vh` to `100svh` with fallback.
- Navy-tinted shadows (`rgba(18,34,61,x)`) in place of black, done as one shared-CSS pass.
- A text-size floor of 11px on phone for public labels, checked page by page.
- A unified neutral grey scale (all warm or all cool).
