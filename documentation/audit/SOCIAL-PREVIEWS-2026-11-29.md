# Social previews and search snippets audit (2026-11-29)

Round 7 quality lane. Scope: the `<head>` share and search metadata on every
public page under `docs/` (skipping `pro/`, `admin/`, `sites/`, `tools/`,
`dev/`, the Google verification stubs, and the five `noindex` pages: 404,
offline, search, careers, and the Joe's-notebook blog post).

344 HTML pages were read; 339 are indexable. Only `<head>` lines changed. No
titles were shortened (49 titles are still over 60 characters, as Jo chose
last round).

## How it was checked

A throwaway Node reader (not committed) parsed each page's `<head>` and checked:

- `<title>` and meta description: present, unique, and 70 to 170 characters
- canonical: exactly one, matching the URL the file is served at. The site
  uses the apex host and `cleanUrls` + `trailingSlash: false`, so
  `docs/x/index.html` is served at `/x` and `docs/x.html` at `/x`.
- og:title, og:description, og:type, og:url (og:url must equal the canonical)
- og:image: an absolute URL on this domain, the file exists under `docs/`,
  and its real pixel size read from the file header
- twitter:card, and twitter:image matching og:image
- the same og/twitter key repeated in one head

## Findings before the fix

| Check | Pages | Result |
|---|---|---|
| `<title>` missing or duplicate | 0 | clean |
| Meta description missing or duplicate | 0 | clean |
| Meta description over 170 chars | 2 | `services/siding-repair-lexington-ky` (175), `services/siding-replacement-lexington-ky` (176) |
| Canonical missing, repeated, or wrong path | 0 | clean (all apex, no trailing slash, matching the sitemap) |
| og:url missing | 1 | `partners.html` |
| og:url different from canonical | 0 | clean |
| og:type missing | 130 | every service×town page: roof-replacement-*, storm-damage-*, roof-repair-*, roof-inspection-*, siding-repair-*, siding-replacement-*, wood-siding-repair-*, gutter-replacement-* |
| Duplicate og:description | 2 | `services/roof-replacement` and `services/storm-damage` both said "Professional roof replacement in Greater Cincinnati…" (storm-damage had copied it) |
| twitter:card missing | 0 | clean (all `summary_large_image`) |
| og:image missing, relative, off-site, or file missing | 0 | clean |
| og:image a `?token=` Storage URL | 0 | clean |
| og:image 1200×630 (1.91:1) | **0 of 339** | no image under `docs/assets/` is wide; see below |
| **Pages sharing the one generic og:image** (`joe-hero.jpg`, 1024×1024 square) | **235 of 339** | 69% of the site |

Other og:image sizes in use before the fix: 800×600 project photos (69
pages), 1600×1200 drone shots (30), 1080×1350 LumaNail pack (3), 640×640 and
438×600 (1 each, two RoofiVent blog posts).

## What changed

1. **og:type added** (`website`) to the 130 service×town pages, just before
   og:title.
2. **og:url added** to `partners.html`.
3. **Duplicate og:description:** `services/storm-damage` og and twitter
   descriptions now describe storm damage, not roof replacement. They use the
   page's own wording ("claim documentation", not a claim-handling promise).
4. **Two long descriptions trimmed** to 152 and 156 characters (the Lexington
   siding pages; same facts, phone number kept).
5. **og:image (and twitter:image) per service family:** each image is a job
   photo that already ships under `docs/assets/images/`. They pass
   `check-image-privacy.js` (the `projects/` folder is pipeline-stripped).
   Only pages still on the generic `joe-hero.jpg` were changed:

| Family | Pages | Image |
|---|---|---|
| roof-replacement + 26 towns | 27 | `drone-hero-crew.jpg` (1600×1200, crew mid-tear-off) |
| storm-damage + 26 towns | 27 | `projects/wind-damage-lifted-shingles-1.jpg` |
| siding-repair / siding-replacement + towns | 30 | `projects/cincinnati-oh-siding-repair-2026-1.jpg` |
| roof-repair + 14 towns (incl. Lexington) | 15 | `projects/loveland-oh-wind-repair-2023-1.jpg` |
| roof-inspection + 14 towns | 15 | `projects/hail-impact-chalk-marked-1.jpg` |
| gutter-replacement + 13 towns | 14 | `projects/cincinnati-oh-gutter-replacement-screens-2026-1.jpg` |
| wood-siding-repair + 9 towns | 10 | `projects/montgomery-oh-siding-rot-repair-2026-1.jpg` |
| gutter-guards, gutter-cleaning, soffit-fascia-repair, interior-repair, emergency-roof-tarping, roof-cleaning-soft-wash, shed-roof-replacement, metal-and-low-slope-roofing, roof-leak-repair | 1 each | the matching project photo (gutter guard, gutter cleaning, soffit, drywall, tarp, soft wash, shed, EPDM, pipe boot) |

`joe-hero.jpg` now heads 88 pages instead of 235: the 47 area/town hubs, the
homepage and about page, the guides, and the policy and tool pages. Joe's face
still fits those pages. After the fix: 0 duplicate titles, 0 duplicate
descriptions, 0 duplicate og:descriptions, 0 missing tags, and 67 distinct
og:images.

## Still open (for Jo)

- **No page has a true 1200×630 share image.** Facebook, LinkedIn and iMessage
  crop the 4:3 photos to about 1.91:1 from the center, and the 800×600 project
  photos are under the 1200 px width those apps prefer. A square image often
  falls back to a small thumbnail. We did not crop or generate anything (out of
  scope for this lane). **What Jo should provide**, one landscape photo per
  family, ideally 1200×630 or larger, with the subject centered:
  1. Roof replacement: a finished roof, drone, front elevation
  2. Storm or hail damage: visible damage, marked or tarped
  3. Roof repair: a patched area or crew at work
  4. Roof inspection: Joe on a roof with a tablet or chalk
  5. Siding, vinyl or fiber cement: a finished wall
  6. Wood siding repair: a replaced board, before and after
  7. Gutters: a new run with downspout
  8. Sitewide default for town hubs and guides: branded Joe + truck + logo
  When those land, run them through `prepare-project-images.mjs` or
  `check-image-privacy.js` and swap the URL in that family's pages.
- Follow-up (same day, Jo's ask): the four meta descriptions that were 161 to
  170 characters are now at or under 160 (gutter-guards 168 → 158,
  metal-and-low-slope-roofing 170 → 160, roof-price-factors 169 → 157,
  skylight-repair-replacement 161 → 152). Same facts; only filler words were
  dropped (and "access" from the price list). Their og/twitter descriptions
  were left alone.
- Follow-up (same day, Jo's ask): the small or portrait product shots are
  replaced with landscape job photos. `blog/the-pipe-boot-fork` (was the
  640×640 RoofiVent pipe-flashing PNG) now uses
  `projects/pipe-boot-gasket-replacement-2026-1.jpg`.
  `blog/why-roofivent-is-on-my-roofs` (was the 438×600 Roto shot) now uses
  `projects/blue-ash-oh-roof-vents-thermal-2026-7.jpg`, the Blue Ash job's
  close-up of two installed Roofivent vents. No landscape LumaNail photo exists,
  so the three pages on the 1080×1350 pack shot
  (`blog/why-i-install-lumanail-on-every-elite-roof`, `services/lumanail`,
  `services/the-nbd-build`) now use `drone-hero-crew.jpg`, the install-day
  crew shot. Every og:image on the site is now 4:3 or square. **Jo could add:**
  a landscape LumaNail photo taken on a roof, to replace the crew shot on
  those three pages.
- Same follow-up: main gained 8 NKY roof-replacement and storm-damage town
  pages (Fort Thomas, Independence, Newport, Union). They got og:type and
  their family image like the rest. The new town hub keeps `joe-hero.jpg`, so
  it now heads 89 pages.
- New town pages made after this PR (the NKY-towns lane is running) still
  copy `joe-hero.jpg` from their template. They should take their family's
  image from the table above.
