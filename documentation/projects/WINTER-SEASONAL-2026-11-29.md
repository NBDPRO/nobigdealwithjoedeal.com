# Winter seasonal pass (2026-11-29)

Round 7 quality lane: make the site's winter needs (active leaks, slow leaks,
ice dams) easy to find from December through February. Branch
`claude/winter-seasonal-0916ea`.

## What was already there (checked before building anything)

- **The seasonal announcement-bar slide is live.** `scripts/seasonal-ann-slide.js --season=winter`
  (#3287, 2026-11-26) puts one tagged slide (`data-nbd-season-ann="winter"`) in the
  `.ann-bar` of every homeowner page. It links to `/services/emergency-roof-tarping` only.
  On phones `nbd-nav.css` shows that slide alone, and #3345 keeps it one line from first
  paint. It is clean, so it was not rebuilt. The dead script #3326 removed was an old
  extracted copy of the rotator, not this mechanism.
- **The homepage hero already has a leak block** (`.hx-leak`, 2026-10-17): "Water coming in?
  Call or text Joe, 24/7", tel link only.
- Neither one links to roof leak repair or the ice-dam guide, so a small homepage section
  was added for those three paths plus the call button.

## What this PR changed

1. **Homepage `#winter` section** (`docs/index.html`, right after the hero): eyebrow
   "Winter roof trouble", H2 "Ice, wind or a drip? Start here.", three link rows
   (emergency tarping, roof leak repair, the ice-dam guide) and a
   "Call or text Joe: (859) 420-7382" button with "I answer leaks 24/7." Uses the homepage's
   own `.eyebrow`, `.sec-title`, `.btn-primary` and tokens; no new colour or font, no JS.
   Checked at 375 px and 1280 px (Playwright): no sideways scroll, every link at least 48 px tall.
2. **Cross-links** (only the missing ones):
   - tarping → ice-dam guide (the "Not a storm?" line)
   - chimney leak → ice-dam guide (after the causes, "water that shows up only as snow melts")
   - ice-dam guide → roof leak repair and the chimney page (new paragraph in "After It Melts")
   - `/services/storm-damage` → ice-dam guide, roof leak repair, chimney page (new paragraph
     after "I handle roof, siding, and gutter storm damage")
   - Already present and left alone: tarping ↔ leak repair ↔ chimney, leak repair → ice-dam
     guide, ice-dam guide → tarping, storm-damage → tarping.
   - Town pages untouched (the town-audit lane owns their copy).
3. **Emergency tarping copy** (`docs/services/emergency-roof-tarping.html`): the insurance FAQ
   said mitigation is "routinely part of the claim" and the photos make the cost "easy for your
   adjuster to see and approve". That leans on a claim outcome. Now: "often part of the claim …
   Your policy and your adjuster decide what gets paid. I photograph everything before and after
   so your adjuster can see what was done and why." Visible FAQ and FAQPage JSON-LD changed
   together (same text); the matching body sentence got the same hedge.
4. Restamped `Last updated` / `dateModified` to 2026-11-29 on the three service pages edited
   (`node scripts/stamp-page-dates.mjs --write --date=2026-11-29 …`).

## Autumn wording check

No stale autumn or leaf-season wording on evergreen pages. What turned up, and why it stayed:

- "Autumn Brown" on the TAMKO page is a shingle colour name.
- `/blog/can-you-replace-a-roof-in-winter` says "leaked this fall": dated post, still true.
- `/guides/home-care-warranty-card` has a season-by-season checklist (fall row included):
  evergreen on purpose.
- The links to `/blog/gutters-after-leaf-season` (soffit post, snow post, late-winter post)
  stay as they are: that post is scheduled for Dec 15.

## Answered: next-morning promise cut (Jo, 2026-11-29)

The tarping page (hero, FAQ visible + JSON-LD, include list), the roof-leak-repair FAQ
(visible + JSON-LD) and `/blog/roof-leak-after-winter-storm-what-to-do` promised a
"next morning" response when same-day wasn't possible. Jo: "cut the next-morning promise, keep
24/7 wording". All five now say only what he approved on 2026-10-17
([SESSION-2026-10-17-leak-path-hours-nav](SESSION-2026-10-17-leak-path-hours-nav.md)): leaks
answered 24/7, same-day tarping when daylight and weather allow. No "next morning" is left in
homeowner pages (the remaining hits are contractor-side `docs/pro/` text about other things).

## Questions for Jo (all three answered 2026-11-29)

1. *(answered above)*
2. **Hours in schema vs 24/7.** The shared org schema (`schema-entity` partial) lists
   `openingHoursSpecification` Mon–Sat 07:00–18:00, while the pages say leaks are answered 24/7
   and tarping runs "7 days". Both are true if office hours and leak calls differ, but Google
   reads only the schema. Add a note, or leave it?
3. *(answered: Jo, 2026-11-29)* The tarping trust-bar badge "Mitigation Duty, Handled" now reads
   **"Stops Further Damage"** (the line under it, "Your policy expects you to act fast", stays), so "handled"
   no longer sits next to insurance talk.

Jo also said to **leave the schema hours** (question 2) as they are.

## March removal (do this in the first week of March 2027)

1. Homepage: in `docs/index.html` delete
   - the CSS block from `/* WINTER CALLOUT (2026-11-29, remove in March)` through
     `/* /WINTER CALLOUT CSS */`, and
   - the markup from `<!-- WINTER CALLOUT (2026-11-29, remove in March)` through
     `<!-- /WINTER CALLOUT -->` (the `<section id="winter">`).
   Nothing else references `#winter` or the `hw-` classes (`grep -n "hw-\|#winter" docs/index.html`
   should come back empty afterwards).
2. Announcement bar: `node scripts/seasonal-ann-slide.js --off`, then
   `node scripts/seasonal-ann-slide.js --check`.
3. Keep the cross-links: they are year-round content (leaks and ice dams are always related).
4. Run the pre-push gates from `CLAUDE.md`, open a PR.
