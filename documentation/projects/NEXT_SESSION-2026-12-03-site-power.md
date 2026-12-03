# NEXT_SESSION, 2026-12-03: site power session (lane note)

The homeowner site (nobigdealwithjoedeal.com), pushed as far as one session could take it. Jo chose all four lanes
(finish the CRO backlog, a fresh conversion review, SEO and AI answers, speed/a11y/mobile) and approved four build
batches. This is a lane note, not the live brief: the **Current handoff** pointer in [INDEX](../INDEX.md) names that.
The previous site lane was [NEXT_SESSION-2026-11-17-site-cro](NEXT_SESSION-2026-11-17-site-cro.md).

## What shipped (one PR per batch)

| PR | Batch | What it does |
|---|---|---|
| #3406 (merged) | CRO leftover | The last five estimate/inspection buttons that pointed at `/#contact` now go to `/inspect`. |
| #3407 | 1. Leak-first `/inspect` | `/inspect` opens with "Water coming in right now?" and tap-to-call / tap-to-text buttons (44 px); the form intro names the four required fields and says the text-message box is optional (the consent sentence itself is pinned by `inspect-short-form` and stays as it is). The roof-leak page's hero second button and step 05 are `tel:`/`sms:`. The homepage booking line says "Book online and choose your time on the next screen". |
| #3408 | 2. Links, markup, `/services` | New `/services` hub (`scripts/build-services-hub-2026-12-03.js`, five groups, BreadcrumbList + ItemList). Nav partials and 31 hrefs / 42 JSON-LD items moved from `/#services` to `/services`; 68 city-page breadcrumbs name the service. `/inspect` schema is a Service (free, plus the optional $150 written report). `areaServed` + `name` on 7 service pages. Homepage gets a Lexington group. `llms.txt` gets a generated "Homeowner guides and checklists" list (`LLMS:GUIDES`). Four blog posts link their guide page. |
| #3410 | 3. Kentucky answers | Storm claim guide: two KY FAQ entries (coverage; deductible rebate and the $100 cap, KRS 367.628). Cost post and NKY hub: the same 2026 per-square prices apply in NKY and Lexington. `llms.txt`: published prices with their source, Goshen base, KY deductible Q&A; the unsourced "lower than franchised companies" line is gone. Roof leak FAQ: what is usually covered and what isn't. Repair warranty split from the NBD Pledge on five repair pages. |
| #3409 | 4. Speed | Service-page heroes load the 51 KB 1600 px `roofing-2.webp` instead of the heavier 800 px variant (the upscaled picture let the hero video's first frame take over the LCP). Homepage gets a 440×952 portrait hero for phones (69 KB). `nbd-nav.js` writes `--nbd-header-h` only on change and throttles scroll work to one per frame. `ga-loader.js` never loads GA on localhost / 127.* / *.localhost. |

## Jo's decisions (2026-12-03)

- **KY pricing:** the 2026 per-square prices ($615–690 Standard, $740–825 Preferred, $860–965 Elite) are the same in
  Greater Cincinnati, NKY and Lexington.
- **Repair warranty:** "Not every repair." The "when it's written on your invoice" condition stays; the pages now add
  "Not every repair gets one, so ask before the work starts" and give the NBD Pledge its own sentence so it doesn't
  read as fine print. The pinned sentence in `homeowner-claims-honesty` is unchanged.

## Merge notes

- **#3407 and #3408 both change the homepage height**, so both re-blessed `landing--mobile-375` on today's main
  ([VISUAL-BASELINE-REBLESS](../runbooks/VISUAL-BASELINE-REBLESS.md)). Whichever merges second needs its mobile
  baseline re-blessed again from its newest CI run. #3409 touches the homepage `<picture>` but not its height.
- #3408 is large (≈350 files, mostly nav/breadcrumb restamps). It also exempts `services/index.html` in
  `check-chrome-governance.js`, the same exemption `areas/index.html` has.
- #3407's branch is checked out in the main checkout, which also holds another session's uncommitted call-center
  work. Its baseline commit was pushed with git plumbing, so the local branch there is one commit behind
  `origin/claude/site-1-leak-first-inspect`; pull before touching it.

## Left on purpose

- **No new Kentucky insurance blog post.** Every Tuesday through 2027-03-23 is queued and each post waits for Jo's
  read in its own PR ([BLOG-SCHEDULE](../runbooks/BLOG-SCHEDULE.md)); the storm claim guide already covers the KY law.
- **No generic cost questions on the 14 KY town pages.** `build-town-pages.mjs` keeps each town's FAQ specific to that
  town; the price answer is on the NKY hub instead.
- **The guide PDF** `docs/guides/pdf/kentucky-ohio-storm-claim-guide.pdf` lacks the two new FAQ entries until it is
  rebuilt with Docs Studio.

## Still open (not built)

1. Re-encode the `/our-work` project photos (the largest remaining image bytes on phones).
2. CSS bundling and long-cache headers for the shared stylesheets.
3. A `/careers` link in the footer partial.
4. The IKO contractor ID, if Jo has one (the credentials list has only GAF and TAMKO).
5. Lexington trip-frequency copy ("scheduled trips": how often, in Jo's words).
6. KY and OH town pages that lead with real roof jobs from `/our-work`, where a town has one.
7. A repair card on the homepage next to replacement, so a small-job visitor sees a path.
8. Carried from 11-17 item 6: the Search Console export, before any blog consolidation or city-page pruning.

## Lessons

- `stamp-page-dates.mjs --write` with no file list restamps all 226 pages to today. Pass the files you changed.
- `build-sitemap.js --write` restamps every `lastmod`; use `--keep-lastmod`.
- In a worktree, the node test bucket needs `functions/node_modules` and `tests/node_modules`. A directory junction to
  the main checkout's copies (both are gitignored) makes the suites that load `functions/` code runnable.
- A speed audit run against `127.0.0.1` sent real page_view hits to GA4 before the `ga-loader.js` host guard.
