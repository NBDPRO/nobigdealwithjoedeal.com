# Town page quality audit: doorway-page risk (2026-11-29)

Scope: every service×town page under `docs/services/` (`<service>-<town>-<oh|ky>.html`, 130 pages across eight services) and the 45 town area pages under `docs/areas/`. Jo agreed to stop adding town pages and raise the quality of the ones we have, because Google can treat near-duplicate town pages as doorway spam. This note ranks every page by how much of its body is its own, records which local specifics each one shows, and lists the 13 pages whose body copy was rewritten in the same PR.

## Update 2026-11-29 (later): follow-ups #1 and #4 done

The tables further down are the state at the first PR (#3356) and are kept as the baseline. Since then:

- **Follow-up #1, the roof-inspection generator (PR #3360).** `scripts/build-town-pages.mjs` now gives each peer town in an era bucket its own phrasing for the roof-inspection decking, ventilation and flashing notes, the scope intro and the "what do you usually find" FAQ. It adds a "Local to <Town>" checklist item from a sourced `towns.json` fact, and varies the trees/growth/older-home FAQ bodies and the storm card's closing line. Family mean unique went from 25% to 39%, and mean max-pair from 0.39 to 0.30. The generated regions' worst pair went from 0.56 (Anderson Township / Erlanger) to 0.28. `tests/inspection-town-pages-2026-11-28.test.js` now fails if any two pages' generated regions exceed 0.35.
- **Follow-up #4, next hand-written pages (this PR).** Rewritten: the roof-replacement pages for Wilmington, Goshen, Fayetteville and Blanchester, and the storm-damage pages for Loveland, Batavia, Independence and Union. Independence and Union came from the NKY batch (#3342) and had entered the top of the ranking at 21% unique, 0.63 alike.

| Page | Unique | Max pair | Local specifics (of 5) |
|---|---|---|---|
| roof-replacement-goshen-oh | 31% → 47% | 0.32 → 0.25 | 0 → 2 |
| roof-replacement-wilmington-oh | 37% → 44% | 0.37 → 0.31 | 0 → 4 |
| roof-replacement-fayetteville-oh | 38% → 44% | 0.37 → 0.28 | 0 → 4 |
| roof-replacement-blanchester-oh | 40% → 49% | 0.37 → 0.28 | 0 → 3 |
| storm-damage-loveland-oh | 30% → 34% | 0.39 → 0.36 | 2 → 4 |
| storm-damage-batavia-oh | 32% → 39% | 0.32 → 0.30 | 2 → 4 |
| storm-damage-independence-ky | 21% → 39% | 0.63 → 0.41 | 1 → 3 |
| storm-damage-union-ky | 21% → 40% | 0.63 → 0.41 | 1 → 4 |

The same kind of copy came out as in round 1:
- **Adjuster and claim-outcome claims:** "know the adjuster pool personally", "adjuster landscape", "a significant difference in claim outcomes", "insurance-grade damage that initial adjusters missed".
- **Contractor-market comparisons:** "smaller local contractor market", "fewer experienced restoration contractors".
- **"No minimum job size"**, which isn't confirmed anywhere.
- **"Full coverage on both materials and installation"**, now the Pledge's written labor warranty plus manufacturer warranty wording.
- **Era claims the Census contradicts:** Fayetteville was called "1970s–1990s builds" (its median is 1958), and Wilmington "1950s–1970s downtown" (median 1977).
- **A misplaced gust:** the Independence 70 mph gust was near South Fort Mitchell, not "South Independence".
- **A competitor-style FAQ:** Goshen's "Why is Joe the right choice" became "Has Goshen Township had tornado damage?".

Every claim was checked against towns.json or the page's own job data.

- **Follow-up #3, the shared storm FAQs (Jo chose "trim to the hub", 2026-11-29).** Re-measuring showed the copies were concentrated, not spread across every storm page. 54 of the family's 252 FAQ answers were at least 70% shared, mostly on the 5 pages that absorbed the hail pages in the 11-26 merge (Batavia, Cincinnati, Loveland, Mason, West Chester; 12 FAQs each). On those 5, the generic claim-process FAQs are gone from the visible list and the JSON-LD alike: coverage in general, rates, "affects my roof right away", hail size, "my neighbor filed", how to start a claim, claim length, choosing a contractor, and the generic adjuster answer. The town-specific ones stay (3–5 per page), and a closing line links to [the hail damage insurance claim page](../../docs/services/hail-damage-insurance-claim.html). That removed 42 answers. Mason went from 19% to 37% unique, Cincinnati 20% → 38%, West Chester 24% → 34%, Loveland 30% → 40% and Batavia 32% → 44%; every max pair is now 0.28 or less.
- **The two unsourced insurance lines are cut** (Jo, same day). "Within 30 days — Ohio policies have claim windows" became "Your policy sets its own deadline for reporting damage, so check it rather than going by a rule of thumb." The non-renewal line went with the rates FAQ. Both appeared only on those 5 pages.
- The 8 NKY storm pages keep the identical Kentucky "can a contractor waive my deductible?" answer **on purpose**: it is compliance wording.

Still open:
- Area pages (#2).
- Posting jobs in the 87 service pages that show nearest jobs only (#5).
- **TODO for Jo:** the hub's own answer, "Report promptly; most policies give about a year — check yours" (hail-damage-insurance-claim.html, visible and JSON-LD), has no source in the repo either. Confirm or soften it.

Earlier work this builds on: [TOWN-PAGES-LOCAL-DATA-2026-09-27](TOWN-PAGES-LOCAL-DATA-2026-09-27.md) (the de-templating of the area pages and the `towns.json` facts) and [TOWN-TITLE-TEST-2026-11-27](TOWN-TITLE-TEST-2026-11-27.md) (the title test and TOWNDEPTH).

## How it was measured

`node scripts/audit-town-page-overlap.mjs` (read-only; `--json` for raw rows, `--only <service>` for one family). For each page it:

1. takes the text inside `<main>` and drops what is identical on every page by design: the nav partials, the transparency strip, the Google reviews strip, the quick form, the CTA band, and the "nearby cities" and "more services" link grids;
2. masks the page's own town name, county and state ("in Mason" and "in Loveland" count as the same words);
3. splits the rest into 5-word shingles and compares them with every **other page of the same service** (area pages compare with area pages).

Columns:

- **Unique**: share of the page's shingles found on no sibling page. Low means most of the page is said word for word somewhere else.
- **Max pair**: highest 5-gram Jaccard with any single sibling, and which one. The older `town-rr-pages-overlap` test treats 0.46 and up as the doorway pattern.
- **Permit / Housing / Storm / Local fact**: the page shows the permit office from `towns.json`, a Census housing-age figure, a NOAA Storm Events link, and a sourced neighborhood or local fact from `towns.json`.
- **NBD job**: `in-town` means the generated Our Work block shows a job posted in that town for that service; `nearby` means it falls back to the 3 nearest jobs elsewhere (marked with distance).
- **Gen**: the page has generator-owned TOWN* regions (`build-town-pages.mjs`).
- **Sort order (risk)**: `(1 − unique) × 60 + maxPair × 30 + (5 − local specifics) × 2`. It is a ranking aid, not a Google score.

Two caveats. The `nearby` job cards are real content, but the same three cards appear on every sibling that shares the same nearest jobs, so they count as duplicate text (the NKY pages especially). And the "Full Scope" checklists are deliberately the same product list on every page of a service; they cap how unique any page in a family can get.

## Summary by family

Before = `main` at c6310a5a5; after = this PR.

| Family | Pages | Mean unique (before → after) | Worst unique (before → after) | Mean max-pair (before → after) |
|---|---|---|---|---|
| gutter-replacement | 13 | 44% → 51% | 22% → 39% | 0.36 → 0.29 |
| roof-inspection | 14 | 25% → 25% | 16% → 16% | 0.39 → 0.39 |
| roof-repair | 14 | 50% → 53% | 25% → 37% | 0.29 → 0.25 |
| storm-damage | 26 | 47% → 48% | 19% → 29% | 0.25 → 0.24 |
| roof-replacement | 26 | 49% → 50% | 28% → 31% | 0.25 → 0.25 |
| areas | 45 | 30% → 30% | 18% → 18% | 0.25 → 0.25 |
| siding-repair | 14 | 40% → 40% | 33% → 33% | 0.29 → 0.29 |
| siding-replacement | 14 | 40% → 40% | 36% → 36% | 0.30 → 0.30 |
| wood-siding-repair | 9 | 74% → 74% | 64% → 64% | 0.13 → 0.13 |

Read: the **roof-inspection** family (14 pages, mostly generated) is now the worst family, 25% unique on average. The **area pages** average 30%, but every one carries all four local specifics, so they are templated in phrasing more than in facts. Wood-siding-repair is the healthiest family (74%).

## What was wrong on the worst hand-written pages

Beyond the overlap, reading the bottom of the table turned up copy problems, all fixed in the rewrite:

- **Same paragraph twice on one page.** The gutter pages for West Chester, Mason, Cincinnati and Loveland repeated the hero paragraph almost word for word in the "Gutter Replacement in <Town>" box below it.
- **A fact that contradicts the Census.** roof-repair-batavia-oh described Batavia as "a mix of older stock and 1980s–90s builds". The Census year-built table counts 29 of the village's 997 homes from the 1980s and 1990s combined, and 336 from before 1940 (median 1955).
- **A landmark in the wrong town.** gutter-replacement-west-chester-oh's guard FAQ named Cox Arboretum, which is in the Dayton area, not West Chester (visible and in its FAQ JSON-LD).
- **Insurance and adjuster claims outside the claim rules.** "never got the insurance claim attention they deserved", "Clermont County's smaller adjuster pool", "know what local adjusters look for" (Batavia repair); "I know how Hamilton County adjusters operate" (Cincinnati storm); "enough hidden mat damage to justify a claim" (Mason storm); "getting Butler County homeowners into the claim process before the window closes", "so the adjuster sees all of it" (West Chester storm); "experienced with the local adjuster landscape", "Clermont County insurance claims can take longer" (Amelia); "explain what your coverage actually pays" (Mt. Orab).
- **Competitor comparisons.** "The rural market southeast of Cincinnati is underserved by quality roofing contractors", and the Mt. Orab FAQ "Why is it hard to find a good roofer in Mt. Orab?" (answer: local handymen or big metro companies).
- **Unsourced dollar figures.** "A $400 repair caught early is what separates a solid 1980s roof from a $15,000 tear-off" (Loveland repair).
- **Unsourced weather claim.** "Spring events routinely produce 1- to 2-inch hail" (West Chester storm).

## The 13 rewritten pages

Body copy only: the hero paragraph, the town box(es) under the job cards, and the town-specific FAQ answers. The scope checklist, CTA, quick form, link grids, generated Our Work blocks and the `<head>` meta/og tags are untouched. Where a FAQ answer changed, the page's FAQPage JSON-LD answer was changed to the same words, as `tests/faq-schema-sync-2026-10-03.test.js` requires; on Mt. Orab the competitor FAQ became "Do I need a permit to replace my roof in Mt. Orab?". Every new fact comes from `site-src/data/towns.json` (Census Reporter, NOAA Storm Events, the permit office's own page, the sourced town facts) and links to its source on the page. No jobs, reviews, prices or permit fees were added.

| Page | Unique | Max pair | Local specifics (of 5) | Rank before → after |
|---|---|---|---|---|
| gutter-replacement-west-chester-oh | 22% → 44% | 0.60 → 0.38 | 0 → 3 | 1 → 78 |
| gutter-replacement-mason-oh | 22% → 39% | 0.60 → 0.38 | 0 → 2 | 2 → 39 |
| gutter-replacement-cincinnati-oh | 23% → 49% | 0.54 → 0.33 | 1 → 4 | 3 → 129 |
| roof-repair-batavia-oh | 28% → 37% | 0.50 → 0.38 | 0 → 3 | 6 → 42 |
| roof-repair-west-chester-oh | 25% → 39% | 0.50 → 0.38 | 1 → 3 | 7 → 48 |
| storm-damage-mason-oh | 19% → 29% | 0.44 → 0.34 | 2 → 3 | 8 → 22 |
| storm-damage-cincinnati-oh | 20% → 32% | 0.44 → 0.34 | 2 → 3 | 10 → 34 |
| gutter-replacement-loveland-oh | 27% → 39% | 0.51 → 0.37 | 1 → 3 | 11 → 54 |
| roof-repair-mason-oh | 27% → 38% | 0.49 → 0.38 | 1 → 3 | 12 → 45 |
| storm-damage-west-chester-oh | 24% → 30% | 0.33 → 0.31 | 1 → 3 | 15 → 33 |
| roof-replacement-mt-orab-oh | 28% → 42% | 0.32 → 0.26 | 0 → 4 | 16 → 116 |
| roof-repair-loveland-oh | 31% → 39% | 0.46 → 0.36 | 2 → 4 | 20 → 74 |
| roof-replacement-amelia-oh | 31% → 44% | 0.32 → 0.26 | 0 → 4 | 23 → 125 |

Every rewritten page left the top 15. Storm pages moved least: each carries 12 FAQ answers, 10 of them insurance-process answers shared across the family, and those were left alone on purpose (they are the claim-wording-tested ones; rewriting them per town is a separate, slower job).

## Not rewritten, and why (follow-ups)

1. **roof-inspection town pages (generated; 7 of the top 20 before this PR).** erlanger-ky, fort-mitchell-ky, anderson-township-oh, covington-ky, florence-ky, lebanon-oh and fairfield-oh sit at 16–22% unique. The shared text is the generator's own frames: `TOWNSCOPE` ("half of <town>'s homes were built before <year> … most roofs that age are a second or third covering") and `TOWNSVCFAQ` (the NOAA hail and trees answers) render the same sentence when two towns' data lands in the same bucket, and the four NKY pages show the same three nearest job cards. The fix belongs in `scripts/build-town-pages.mjs` (more frames per bucket, or per-town `depth` data), not in hand edits between the markers. It restamps 14 pages and touches `tests/inspection-town-pages-2026-11-28.test.js`, so it should be its own PR.
2. **Area pages.** 18–23% unique, but each has permit, housing, storm and local-fact content plus jobs. Same generator lever as #1, lower priority.
3. **Storm-damage FAQ blocks.** The 10 shared insurance-process answers are the bulk of each storm page. Candidate: trim them to a short block that links to the storm hub, rather than rewriting them per town.
4. **Next hand-written pages by rank** after this PR: roof-replacement-wilmington-oh, roof-replacement-goshen-oh, roof-replacement-fayetteville-oh, roof-replacement-blanchester-oh, storm-damage-loveland-oh, storm-damage-batavia-oh. The small Clinton, Brown and Clermont roof-replacement pages carry no local specifics at all yet.
5. **Nearest-job cards.** 80 of the 130 service pages show nearby jobs only. Posting finished jobs in those towns (per [PUBLISH-PROJECT](../runbooks/PUBLISH-PROJECT.md)) is the change that adds the most unique, real content.

## TODO for Jo (left out of the copy because they are unverified)

- **Mason re-roof permit.** `towns.json` has no written rule; the copy says so and points to the City of Mason Engineering & Building Department. Worth a call to confirm.
- **Brown County roofing permit** (Mt. Orab): the county's listed scope doesn't name roofing, and the copy says that is unconfirmed. Confirm with the Brown County Building Department.
- **Loveland covering-only re-roof**: the city's application only has a "Roofing, structural" box. Confirm whether a shingle-only job needs a permit.
- **Who pulls the permit on NBD jobs.** The copy says the permit "goes into the plan before work starts" and never says NBD files it. If NBD always pulls it, that is a stronger line to add.
- **6-inch gutters on large West Chester homes.** The rewrite keeps the page's existing claim that you usually spec 6-inch gutters there. Confirm that's how you quote them.

## Re-running

```
node scripts/audit-town-page-overlap.mjs                      # ranked markdown table
node scripts/audit-town-page-overlap.mjs --only roof-inspection
```

## Full ranking (before this PR, worst first)

The last column shows the after numbers (unique, max pair, local specifics) for the pages rewritten here.

| # | Page | Words | Unique | Max pair (with) | Permit | Housing | Storm | Local fact | NBD job | Gen | After this PR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | [gutter-replacement/west-chester-oh](../../docs/services/gutter-replacement-west-chester-oh.html) | 837 | 22% | 0.60 (mason-oh) | · | · | · | · | nearby | · | **rewritten: 44%, 0.38, local 0→3** |
| 2 | [gutter-replacement/mason-oh](../../docs/services/gutter-replacement-mason-oh.html) | 842 | 22% | 0.60 (west-chester-oh) | · | · | · | · | nearby | · | **rewritten: 39%, 0.38, local 0→2** |
| 3 | [gutter-replacement/cincinnati-oh](../../docs/services/gutter-replacement-cincinnati-oh.html) | 802 | 23% | 0.54 (west-chester-oh) | · | · | · | · | in-town | · | **rewritten: 49%, 0.33, local 1→4** |
| 4 | [roof-inspection/erlanger-ky](../../docs/services/roof-inspection-erlanger-ky.html) | 1093 | 18% | 0.55 (anderson-township-oh) | · | Y | Y | Y | nearby | Y |  |
| 5 | [roof-inspection/fort-mitchell-ky](../../docs/services/roof-inspection-fort-mitchell-ky.html) | 1068 | 17% | 0.50 (erlanger-ky) | · | Y | Y | Y | nearby | Y |  |
| 6 | [roof-repair/batavia-oh](../../docs/services/roof-repair-batavia-oh.html) | 922 | 28% | 0.50 (west-chester-oh) | · | · | · | · | nearby | · | **rewritten: 37%, 0.38, local 0→3** |
| 7 | [roof-repair/west-chester-oh](../../docs/services/roof-repair-west-chester-oh.html) | 930 | 25% | 0.50 (batavia-oh) | · | · | Y | · | nearby | · | **rewritten: 39%, 0.38, local 1→3** |
| 8 | [storm-damage/mason-oh](../../docs/services/storm-damage-mason-oh.html) | 1104 | 19% | 0.44 (cincinnati-oh) | · | · | Y | · | in-town | · | **rewritten: 29%, 0.34, local 2→3** |
| 9 | [roof-inspection/anderson-township-oh](../../docs/services/roof-inspection-anderson-township-oh.html) | 1138 | 22% | 0.55 (erlanger-ky) | · | Y | Y | Y | nearby | Y |  |
| 10 | [storm-damage/cincinnati-oh](../../docs/services/storm-damage-cincinnati-oh.html) | 1280 | 20% | 0.44 (mason-oh) | · | · | Y | · | in-town | · | **rewritten: 32%, 0.34, local 2→3** |
| 11 | [gutter-replacement/loveland-oh](../../docs/services/gutter-replacement-loveland-oh.html) | 898 | 27% | 0.51 (mason-oh) | · | · | Y | · | nearby | · | **rewritten: 39%, 0.37, local 1→3** |
| 12 | [roof-repair/mason-oh](../../docs/services/roof-repair-mason-oh.html) | 935 | 27% | 0.49 (west-chester-oh) | · | · | Y | · | nearby | · | **rewritten: 38%, 0.38, local 1→3** |
| 13 | [roof-inspection/covington-ky](../../docs/services/roof-inspection-covington-ky.html) | 1110 | 16% | 0.40 (batavia-oh) | · | Y | Y | Y | nearby | Y |  |
| 14 | [roof-inspection/florence-ky](../../docs/services/roof-inspection-florence-ky.html) | 1115 | 20% | 0.44 (erlanger-ky) | · | Y | Y | Y | nearby | Y |  |
| 15 | [storm-damage/west-chester-oh](../../docs/services/storm-damage-west-chester-oh.html) | 1254 | 24% | 0.33 (loveland-oh) | · | · | Y | · | nearby | · | **rewritten: 30%, 0.31, local 1→3** |
| 16 | [roof-replacement/mt-orab-oh](../../docs/services/roof-replacement-mt-orab-oh.html) | 743 | 28% | 0.32 (amelia-oh) | · | · | · | · | nearby | · | **rewritten: 42%, 0.26, local 0→4** |
| 17 | [roof-inspection/lebanon-oh](../../docs/services/roof-inspection-lebanon-oh.html) | 1099 | 21% | 0.36 (loveland-oh) | · | Y | Y | Y | nearby | Y |  |
| 18 | [roof-inspection/fairfield-oh](../../docs/services/roof-inspection-fairfield-oh.html) | 1107 | 22% | 0.38 (fort-mitchell-ky) | · | Y | Y | Y | nearby | Y |  |
| 19 | [areas/liberty-township-oh](../../docs/areas/liberty-township-oh.html) | 1315 | 18% | 0.35 (monroe-oh) | Y | Y | Y | Y | nearby | Y |  |
| 20 | [roof-repair/loveland-oh](../../docs/services/roof-repair-loveland-oh.html) | 809 | 31% | 0.46 (west-chester-oh) | · | · | Y | · | in-town | · | **rewritten: 39%, 0.36, local 2→4** |
| 21 | [areas/fort-mitchell-ky](../../docs/areas/fort-mitchell-ky.html) | 1308 | 18% | 0.34 (erlanger-ky) | Y | Y | Y | Y | nearby | Y |  |
| 22 | [roof-replacement/goshen-oh](../../docs/services/roof-replacement-goshen-oh.html) | 704 | 31% | 0.32 (blanchester-oh) | · | · | · | · | nearby | · |  |
| 23 | [roof-replacement/amelia-oh](../../docs/services/roof-replacement-amelia-oh.html) | 792 | 31% | 0.32 (mt-orab-oh) | · | · | · | · | nearby | · | **rewritten: 44%, 0.26, local 0→4** |
| 24 | [areas/erlanger-ky](../../docs/areas/erlanger-ky.html) | 1388 | 20% | 0.34 (fort-mitchell-ky) | Y | Y | Y | Y | nearby | Y |  |
| 25 | [gutter-replacement/batavia-oh](../../docs/services/gutter-replacement-batavia-oh.html) | 755 | 33% | 0.39 (loveland-oh) | · | · | · | · | in-town | · |  |
| 26 | [storm-damage/loveland-oh](../../docs/services/storm-damage-loveland-oh.html) | 1070 | 30% | 0.39 (mason-oh) | · | · | Y | · | in-town | · |  |
| 27 | [areas/clarksville-oh](../../docs/areas/clarksville-oh.html) | 1257 | 21% | 0.32 (wilmington-oh) | Y | Y | Y | Y | nearby | Y |  |
| 28 | [roof-replacement/wilmington-oh](../../docs/services/roof-replacement-wilmington-oh.html) | 729 | 37% | 0.37 (clarksville-oh) | · | · | · | · | nearby | · |  |
| 29 | [roof-inspection/west-chester-oh](../../docs/services/roof-inspection-west-chester-oh.html) | 1187 | 27% | 0.37 (fairfield-oh) | Y | Y | Y | · | nearby | Y |  |
| 30 | [areas/wilmington-oh](../../docs/areas/wilmington-oh.html) | 1339 | 21% | 0.32 (clarksville-oh) | Y | Y | Y | Y | nearby | Y |  |
| 31 | [areas/mt-orab-oh](../../docs/areas/mt-orab-oh.html) | 1301 | 21% | 0.31 (fayetteville-oh) | Y | Y | Y | Y | nearby | Y |  |
| 32 | [areas/indian-hill-oh](../../docs/areas/indian-hill-oh.html) | 1400 | 18% | 0.25 (anderson-township-oh) | Y | Y | Y | Y | nearby | Y |  |
| 33 | [roof-replacement/fayetteville-oh](../../docs/services/roof-replacement-fayetteville-oh.html) | 712 | 38% | 0.37 (blanchester-oh) | · | · | · | · | nearby | · |  |
| 34 | [areas/fayetteville-oh](../../docs/areas/fayetteville-oh.html) | 1251 | 22% | 0.31 (mt-orab-oh) | Y | Y | Y | Y | nearby | Y |  |
| 35 | [areas/independence-ky](../../docs/areas/independence-ky.html) | 1305 | 21% | 0.27 (fort-mitchell-ky) | Y | Y | Y | Y | nearby | Y |  |
| 36 | [roof-inspection/loveland-oh](../../docs/services/roof-inspection-loveland-oh.html) | 1131 | 27% | 0.36 (lebanon-oh) | Y | Y | Y | · | in-town | Y |  |
| 37 | [roof-replacement/blanchester-oh](../../docs/services/roof-replacement-blanchester-oh.html) | 684 | 40% | 0.37 (fayetteville-oh) | · | · | · | · | nearby | · |  |
| 38 | [areas/blanchester-oh](../../docs/areas/blanchester-oh.html) | 1273 | 23% | 0.28 (goshen-oh) | Y | Y | Y | Y | nearby | Y |  |
| 39 | [storm-damage/batavia-oh](../../docs/services/storm-damage-batavia-oh.html) | 1068 | 32% | 0.32 (west-chester-oh) | · | · | Y | · | in-town | · |  |
| 40 | [roof-repair/cincinnati-oh](../../docs/services/roof-repair-cincinnati-oh.html) | 764 | 35% | 0.39 (loveland-oh) | · | · | Y | · | in-town | · |  |
| 41 | [areas/florence-ky](../../docs/areas/florence-ky.html) | 1494 | 24% | 0.30 (erlanger-ky) | Y | Y | Y | Y | nearby | Y |  |
| 42 | [areas/covington-ky](../../docs/areas/covington-ky.html) | 1868 | 24% | 0.28 (fort-mitchell-ky) | Y | Y | Y | Y | nearby | Y |  |
| 43 | [roof-inspection/batavia-oh](../../docs/services/roof-inspection-batavia-oh.html) | 1170 | 33% | 0.40 (covington-ky) | Y | Y | Y | · | nearby | Y |  |
| 44 | [areas/monroe-oh](../../docs/areas/monroe-oh.html) | 1450 | 28% | 0.35 (liberty-township-oh) | Y | Y | Y | Y | nearby | Y |  |
| 45 | [siding-repair/fort-mitchell-ky](../../docs/services/siding-repair-fort-mitchell-ky.html) | 1293 | 34% | 0.40 (erlanger-ky) | Y | Y | Y | · | nearby | Y |  |
| 46 | [roof-inspection/blue-ash-oh](../../docs/services/roof-inspection-blue-ash-oh.html) | 949 | 27% | 0.33 (loveland-oh) | · | Y | Y | Y | in-town | Y |  |
| 47 | [storm-damage/mt-orab-oh](../../docs/services/storm-damage-mt-orab-oh.html) | 1124 | 34% | 0.27 (amelia-oh) | · | · | Y | · | nearby | · |  |
| 48 | [siding-repair/erlanger-ky](../../docs/services/siding-repair-erlanger-ky.html) | 1367 | 33% | 0.40 (fort-mitchell-ky) | Y | Y | Y | Y | nearby | Y |  |
| 49 | [roof-replacement/clarksville-oh](../../docs/services/roof-replacement-clarksville-oh.html) | 782 | 41% | 0.37 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 50 | [areas/fairfield-oh](../../docs/areas/fairfield-oh.html) | 1284 | 26% | 0.27 (liberty-township-oh) | Y | Y | Y | Y | nearby | Y |  |
| 51 | [roof-inspection/cincinnati-oh](../../docs/services/roof-inspection-cincinnati-oh.html) | 1452 | 33% | 0.32 (covington-ky) | Y | Y | Y | · | nearby | Y |  |
| 52 | [areas/maineville-oh](../../docs/areas/maineville-oh.html) | 1108 | 24% | 0.27 (clarksville-oh) | Y | Y | Y | Y | in-town | Y |  |
| 53 | [roof-replacement/indian-hill-oh](../../docs/services/roof-replacement-indian-hill-oh.html) | 837 | 39% | 0.22 (blue-ash-oh) | · | · | · | · | nearby | · |  |
| 54 | [areas/georgetown-ky](../../docs/areas/georgetown-ky.html) | 1075 | 27% | 0.25 (nicholasville-ky) | Y | Y | Y | Y | none | Y |  |
| 55 | [siding-replacement/fort-mitchell-ky](../../docs/services/siding-replacement-fort-mitchell-ky.html) | 1017 | 36% | 0.34 (erlanger-ky) | Y | Y | Y | · | none | Y |  |
| 56 | [storm-damage/wilmington-oh](../../docs/services/storm-damage-wilmington-oh.html) | 1212 | 40% | 0.27 (clarksville-oh) | · | · | Y | · | nearby | · |  |
| 57 | [areas/goshen-oh](../../docs/areas/goshen-oh.html) | 1448 | 30% | 0.28 (blanchester-oh) | Y | Y | Y | Y | nearby | Y |  |
| 58 | [siding-replacement/blue-ash-oh](../../docs/services/siding-replacement-blue-ash-oh.html) | 928 | 36% | 0.31 (loveland-oh) | Y | Y | Y | · | none | Y |  |
| 59 | [areas/winchester-ky](../../docs/areas/winchester-ky.html) | 1043 | 31% | 0.28 (versailles-ky) | Y | Y | Y | Y | none | Y |  |
| 60 | [siding-repair/anderson-township-oh](../../docs/services/siding-repair-anderson-township-oh.html) | 1314 | 33% | 0.32 (erlanger-ky) | Y | Y | Y | Y | nearby | Y |  |
| 61 | [roof-inspection/lexington-ky](../../docs/services/roof-inspection-lexington-ky.html) | 1211 | 34% | 0.27 (florence-ky) | Y | Y | Y | · | none | Y |  |
| 62 | [areas/anderson-township-oh](../../docs/areas/anderson-township-oh.html) | 1577 | 31% | 0.25 (erlanger-ky) | Y | Y | Y | Y | nearby | Y |  |
| 63 | [areas/nicholasville-ky](../../docs/areas/nicholasville-ky.html) | 1089 | 31% | 0.25 (georgetown-ky) | Y | Y | Y | Y | none | Y |  |
| 64 | [siding-replacement/fairfield-oh](../../docs/services/siding-replacement-fairfield-oh.html) | 942 | 36% | 0.28 (mason-oh) | Y | Y | Y | · | none | Y |  |
| 65 | [areas/richmond-ky](../../docs/areas/richmond-ky.html) | 1088 | 30% | 0.23 (versailles-ky) | Y | Y | Y | Y | none | Y |  |
| 66 | [roof-replacement/monroe-oh](../../docs/services/roof-replacement-monroe-oh.html) | 784 | 46% | 0.36 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 67 | [siding-repair/fairfield-oh](../../docs/services/siding-repair-fairfield-oh.html) | 1278 | 36% | 0.27 (mason-oh) | Y | Y | Y | · | nearby | Y |  |
| 68 | [siding-replacement/west-chester-oh](../../docs/services/siding-replacement-west-chester-oh.html) | 984 | 37% | 0.29 (mason-oh) | Y | Y | Y | · | none | Y |  |
| 69 | [areas/versailles-ky](../../docs/areas/versailles-ky.html) | 1071 | 33% | 0.28 (winchester-ky) | Y | Y | Y | Y | none | Y |  |
| 70 | [gutter-replacement/florence-ky](../../docs/services/gutter-replacement-florence-ky.html) | 844 | 48% | 0.30 (blue-ash-oh) | · | · | · | · | nearby | · |  |
| 71 | [gutter-replacement/fort-mitchell-ky](../../docs/services/gutter-replacement-fort-mitchell-ky.html) | 851 | 47% | 0.29 (blue-ash-oh) | · | · | · | · | nearby | · |  |
| 72 | [areas/lebanon-oh](../../docs/areas/lebanon-oh.html) | 1586 | 32% | 0.24 (wilmington-oh) | Y | Y | Y | Y | nearby | Y |  |
| 73 | [gutter-replacement/blue-ash-oh](../../docs/services/gutter-replacement-blue-ash-oh.html) | 874 | 48% | 0.30 (florence-ky) | · | · | · | · | nearby | · |  |
| 74 | [siding-replacement/erlanger-ky](../../docs/services/siding-replacement-erlanger-ky.html) | 1115 | 37% | 0.34 (fort-mitchell-ky) | Y | Y | Y | Y | none | Y |  |
| 75 | [areas/madeira-oh](../../docs/areas/madeira-oh.html) | 1338 | 29% | 0.24 (fort-mitchell-ky) | Y | Y | Y | Y | in-town | Y |  |
| 76 | [siding-repair/blue-ash-oh](../../docs/services/siding-repair-blue-ash-oh.html) | 1268 | 37% | 0.25 (lebanon-oh) | Y | Y | Y | · | nearby | Y |  |
| 77 | [siding-replacement/lebanon-oh](../../docs/services/siding-replacement-lebanon-oh.html) | 1012 | 40% | 0.32 (loveland-oh) | Y | Y | Y | · | none | Y |  |
| 78 | [areas/springboro-oh](../../docs/areas/springboro-oh.html) | 1604 | 31% | 0.20 (blanchester-oh) | Y | Y | Y | Y | nearby | Y |  |
| 79 | [areas/sharonville-oh](../../docs/areas/sharonville-oh.html) | 1228 | 29% | 0.23 (blue-ash-oh) | Y | Y | Y | Y | in-town | Y |  |
| 80 | [areas/bethel-oh](../../docs/areas/bethel-oh.html) | 1261 | 30% | 0.24 (sycamore-township-oh) | Y | Y | Y | Y | in-town | Y |  |
| 81 | [roof-replacement/anderson-township-oh](../../docs/services/roof-replacement-anderson-township-oh.html) | 993 | 44% | 0.18 (mt-orab-oh) | · | · | · | · | nearby | · |  |
| 82 | [roof-replacement/covington-ky](../../docs/services/roof-replacement-covington-ky.html) | 1043 | 48% | 0.26 (fort-mitchell-ky) | · | · | · | · | nearby | · |  |
| 83 | [siding-repair/mason-oh](../../docs/services/siding-repair-mason-oh.html) | 1295 | 39% | 0.27 (fairfield-oh) | Y | Y | Y | · | nearby | Y |  |
| 84 | [areas/sycamore-township-oh](../../docs/areas/sycamore-township-oh.html) | 1292 | 31% | 0.24 (bethel-oh) | Y | Y | Y | Y | in-town | Y |  |
| 85 | [siding-replacement/anderson-township-oh](../../docs/services/siding-replacement-anderson-township-oh.html) | 975 | 36% | 0.28 (blue-ash-oh) | Y | Y | Y | Y | none | Y |  |
| 86 | [areas/newtown-oh](../../docs/areas/newtown-oh.html) | 1281 | 30% | 0.22 (mt-orab-oh) | Y | Y | Y | Y | in-town | Y |  |
| 87 | [siding-repair/lebanon-oh](../../docs/services/siding-repair-lebanon-oh.html) | 1315 | 41% | 0.29 (loveland-oh) | Y | Y | Y | · | nearby | Y |  |
| 88 | [siding-repair/covington-ky](../../docs/services/siding-repair-covington-ky.html) | 1399 | 37% | 0.27 (fort-mitchell-ky) | Y | Y | Y | Y | nearby | Y |  |
| 89 | [areas/union-ky](../../docs/areas/union-ky.html) | 1256 | 31% | 0.22 (independence-ky) | Y | Y | Y | Y | in-town | Y |  |
| 90 | [storm-damage/amelia-oh](../../docs/services/storm-damage-amelia-oh.html) | 1253 | 46% | 0.27 (mt-orab-oh) | · | · | Y | · | nearby | · |  |
| 91 | [areas/mason-oh](../../docs/areas/mason-oh.html) | 1489 | 34% | 0.28 (monroe-oh) | Y | Y | Y | Y | in-town | Y |  |
| 92 | [siding-replacement/mason-oh](../../docs/services/siding-replacement-mason-oh.html) | 973 | 42% | 0.29 (west-chester-oh) | Y | Y | Y | · | none | Y |  |
| 93 | [siding-replacement/batavia-oh](../../docs/services/siding-replacement-batavia-oh.html) | 974 | 42% | 0.29 (covington-ky) | Y | Y | Y | · | none | Y |  |
| 94 | [siding-replacement/covington-ky](../../docs/services/siding-replacement-covington-ky.html) | 1201 | 39% | 0.29 (batavia-oh) | Y | Y | Y | Y | none | Y |  |
| 95 | [siding-repair/florence-ky](../../docs/services/siding-repair-florence-ky.html) | 1425 | 39% | 0.29 (erlanger-ky) | Y | Y | Y | Y | nearby | Y |  |
| 96 | [roof-replacement/blue-ash-oh](../../docs/services/roof-replacement-blue-ash-oh.html) | 1049 | 46% | 0.22 (indian-hill-oh) | · | · | Y | · | nearby | · |  |
| 97 | [areas/franklin-oh](../../docs/areas/franklin-oh.html) | 1487 | 31% | 0.20 (blanchester-oh) | Y | Y | Y | Y | in-town | Y |  |
| 98 | [gutter-replacement/covington-ky](../../docs/services/gutter-replacement-covington-ky.html) | 829 | 51% | 0.26 (blue-ash-oh) | · | · | · | · | nearby | · |  |
| 99 | [siding-replacement/loveland-oh](../../docs/services/siding-replacement-loveland-oh.html) | 1092 | 41% | 0.32 (lebanon-oh) | Y | Y | Y | Y | none | Y |  |
| 100 | [roof-replacement/erlanger-ky](../../docs/services/roof-replacement-erlanger-ky.html) | 959 | 48% | 0.25 (fort-mitchell-ky) | Y | · | · | · | nearby | · |  |
| 101 | [areas/west-chester-oh](../../docs/areas/west-chester-oh.html) | 1545 | 33% | 0.22 (monroe-oh) | Y | Y | Y | Y | in-town | Y |  |
| 102 | [storm-damage/clarksville-oh](../../docs/services/storm-damage-clarksville-oh.html) | 1171 | 50% | 0.27 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 103 | [areas/batavia-oh](../../docs/areas/batavia-oh.html) | 1664 | 33% | 0.21 (fayetteville-oh) | Y | Y | Y | Y | in-town | Y |  |
| 104 | [roof-repair/fort-mitchell-ky](../../docs/services/roof-repair-fort-mitchell-ky.html) | 929 | 51% | 0.24 (covington-ky) | · | · | · | · | nearby | · |  |
| 105 | [storm-damage/springboro-oh](../../docs/services/storm-damage-springboro-oh.html) | 1141 | 49% | 0.25 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 106 | [roof-inspection/mason-oh](../../docs/services/roof-inspection-mason-oh.html) | 1014 | 40% | 0.27 (west-chester-oh) | Y | Y | Y | · | in-town | Y |  |
| 107 | [areas/new-richmond-oh](../../docs/areas/new-richmond-oh.html) | 1288 | 34% | 0.22 (amelia-oh) | Y | Y | Y | Y | in-town | Y |  |
| 108 | [roof-replacement/lexington-ky](../../docs/services/roof-replacement-lexington-ky.html) | 459 | 51% | 0.22 (mt-orab-oh) | · | · | · | · | none | · |  |
| 109 | [siding-repair/west-chester-oh](../../docs/services/siding-repair-west-chester-oh.html) | 1109 | 40% | 0.25 (mason-oh) | Y | Y | Y | · | in-town | Y |  |
| 110 | [areas/miamisburg-oh](../../docs/areas/miamisburg-oh.html) | 1394 | 34% | 0.21 (clarksville-oh) | Y | Y | Y | Y | in-town | Y |  |
| 111 | [storm-damage/goshen-oh](../../docs/services/storm-damage-goshen-oh.html) | 1207 | 50% | 0.25 (fayetteville-oh) | · | · | Y | · | nearby | · |  |
| 112 | [areas/milford-oh](../../docs/areas/milford-oh.html) | 1744 | 35% | 0.21 (anderson-township-oh) | Y | Y | Y | Y | in-town | Y |  |
| 113 | [storm-damage/indian-hill-oh](../../docs/services/storm-damage-indian-hill-oh.html) | 1190 | 50% | 0.18 (wilmington-oh) | · | · | · | · | nearby | · |  |
| 114 | [roof-replacement/fort-mitchell-ky](../../docs/services/roof-replacement-fort-mitchell-ky.html) | 1025 | 51% | 0.26 (covington-ky) | Y | · | · | · | nearby | · |  |
| 115 | [siding-replacement/florence-ky](../../docs/services/siding-replacement-florence-ky.html) | 1156 | 42% | 0.29 (lexington-ky) | Y | Y | Y | Y | none | Y |  |
| 116 | [roof-replacement/lebanon-oh](../../docs/services/roof-replacement-lebanon-oh.html) | 862 | 51% | 0.26 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 117 | [areas/newport-ky](../../docs/areas/newport-ky.html) | 1367 | 34% | 0.19 (covington-ky) | Y | Y | Y | Y | in-town | Y |  |
| 118 | [roof-replacement/milford-oh](../../docs/services/roof-replacement-milford-oh.html) | 681 | 50% | 0.23 (goshen-oh) | · | · | · | · | in-town | · |  |
| 119 | [roof-replacement/springboro-oh](../../docs/services/roof-replacement-springboro-oh.html) | 736 | 51% | 0.24 (goshen-oh) | · | · | Y | · | nearby | · |  |
| 120 | [roof-repair/fairfield-oh](../../docs/services/roof-repair-fairfield-oh.html) | 840 | 52% | 0.18 (west-chester-oh) | · | · | · | · | nearby | · |  |
| 121 | [siding-repair/loveland-oh](../../docs/services/siding-repair-loveland-oh.html) | 1221 | 40% | 0.29 (lebanon-oh) | Y | Y | Y | Y | in-town | Y |  |
| 122 | [storm-damage/fayetteville-oh](../../docs/services/storm-damage-fayetteville-oh.html) | 1133 | 52% | 0.25 (goshen-oh) | · | · | Y | · | nearby | · |  |
| 123 | [roof-repair/florence-ky](../../docs/services/roof-repair-florence-ky.html) | 926 | 56% | 0.25 (covington-ky) | · | · | · | · | nearby | · |  |
| 124 | [areas/cincinnati-oh](../../docs/areas/cincinnati-oh.html) | 1963 | 40% | 0.27 (covington-ky) | Y | Y | Y | Y | in-town | Y |  |
| 125 | [roof-repair/covington-ky](../../docs/services/roof-repair-covington-ky.html) | 874 | 56% | 0.25 (florence-ky) | · | · | · | · | nearby | · |  |
| 126 | [storm-damage/monroe-oh](../../docs/services/storm-damage-monroe-oh.html) | 1234 | 51% | 0.22 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 127 | [storm-damage/florence-ky](../../docs/services/storm-damage-florence-ky.html) | 1825 | 53% | 0.23 (covington-ky) | · | · | Y | · | nearby | · |  |
| 128 | [areas/blue-ash-oh](../../docs/areas/blue-ash-oh.html) | 1360 | 40% | 0.23 (sharonville-oh) | Y | Y | Y | Y | in-town | Y |  |
| 129 | [storm-damage/covington-ky](../../docs/services/storm-damage-covington-ky.html) | 1913 | 54% | 0.23 (florence-ky) | · | · | Y | · | nearby | · |  |
| 130 | [gutter-replacement/lebanon-oh](../../docs/services/gutter-replacement-lebanon-oh.html) | 928 | 54% | 0.23 (fort-mitchell-ky) | · | · | Y | · | nearby | · |  |
| 131 | [areas/amelia-oh](../../docs/areas/amelia-oh.html) | 1513 | 40% | 0.22 (new-richmond-oh) | Y | Y | Y | Y | in-town | Y |  |
| 132 | [roof-replacement/florence-ky](../../docs/services/roof-replacement-florence-ky.html) | 1087 | 55% | 0.24 (erlanger-ky) | Y | · | · | · | nearby | · |  |
| 133 | [roof-replacement/cincinnati-oh](../../docs/services/roof-replacement-cincinnati-oh.html) | 792 | 51% | 0.22 (covington-ky) | · | · | Y | · | in-town | · |  |
| 134 | [areas/norwood-oh](../../docs/areas/norwood-oh.html) | 1300 | 41% | 0.21 (bethel-oh) | Y | Y | Y | Y | in-town | Y |  |
| 135 | [storm-damage/maineville-oh](../../docs/services/storm-damage-maineville-oh.html) | 1155 | 55% | 0.21 (fayetteville-oh) | · | · | Y | · | nearby | · |  |
| 136 | [areas/montgomery-oh](../../docs/areas/montgomery-oh.html) | 1422 | 41% | 0.20 (indian-hill-oh) | Y | Y | Y | Y | in-town | Y |  |
| 137 | [roof-repair/erlanger-ky](../../docs/services/roof-repair-erlanger-ky.html) | 847 | 59% | 0.22 (anderson-township-oh) | · | · | · | · | nearby | · |  |
| 138 | [storm-damage/milford-oh](../../docs/services/storm-damage-milford-oh.html) | 1021 | 50% | 0.18 (springboro-oh) | · | · | Y | · | in-town | · |  |
| 139 | [areas/loveland-oh](../../docs/areas/loveland-oh.html) | 1674 | 40% | 0.17 (goshen-oh) | Y | Y | Y | Y | in-town | Y |  |
| 140 | [storm-damage/blanchester-oh](../../docs/services/storm-damage-blanchester-oh.html) | 1133 | 55% | 0.20 (goshen-oh) | · | · | Y | · | nearby | · |  |
| 141 | [siding-replacement/lexington-ky](../../docs/services/siding-replacement-lexington-ky.html) | 1175 | 50% | 0.29 (florence-ky) | Y | Y | Y | Y | none | Y |  |
| 142 | [siding-repair/lexington-ky](../../docs/services/siding-repair-lexington-ky.html) | 1202 | 50% | 0.27 (florence-ky) | Y | Y | Y | Y | none | Y |  |
| 143 | [storm-damage/erlanger-ky](../../docs/services/storm-damage-erlanger-ky.html) | 1553 | 54% | 0.22 (fort-mitchell-ky) | Y | · | Y | · | nearby | · |  |
| 144 | [roof-replacement/maineville-oh](../../docs/services/roof-replacement-maineville-oh.html) | 551 | 54% | 0.21 (goshen-oh) | · | · | Y | · | in-town | · |  |
| 145 | [roof-repair/anderson-township-oh](../../docs/services/roof-repair-anderson-township-oh.html) | 897 | 61% | 0.22 (erlanger-ky) | · | · | · | · | nearby | · |  |
| 146 | [storm-damage/fairfield-oh](../../docs/services/storm-damage-fairfield-oh.html) | 1341 | 55% | 0.15 (west-chester-oh) | · | · | Y | · | nearby | · |  |
| 147 | [gutter-replacement/fairfield-oh](../../docs/services/gutter-replacement-fairfield-oh.html) | 795 | 61% | 0.21 (erlanger-ky) | · | · | · | · | nearby | · |  |
| 148 | [siding-repair/batavia-oh](../../docs/services/siding-repair-batavia-oh.html) | 1091 | 49% | 0.23 (covington-ky) | Y | Y | Y | · | in-town | Y |  |
| 149 | [areas/lexington-ky](../../docs/areas/lexington-ky.html) | 1350 | 49% | 0.20 (versailles-ky) | Y | Y | Y | Y | none | Y |  |
| 150 | [gutter-replacement/erlanger-ky](../../docs/services/gutter-replacement-erlanger-ky.html) | 804 | 63% | 0.21 (fairfield-oh) | · | · | · | · | nearby | · |  |
| 151 | [storm-damage/lexington-ky](../../docs/services/storm-damage-lexington-ky.html) | 994 | 60% | 0.20 (mt-orab-oh) | · | · | Y | · | none | · |  |
| 152 | [siding-repair/cincinnati-oh](../../docs/services/siding-repair-cincinnati-oh.html) | 1278 | 49% | 0.25 (covington-ky) | Y | Y | Y | Y | in-town | Y |  |
| 153 | [roof-repair/blue-ash-oh](../../docs/services/roof-repair-blue-ash-oh.html) | 790 | 60% | 0.20 (fort-mitchell-ky) | · | · | · | · | in-town | · |  |
| 154 | [siding-replacement/cincinnati-oh](../../docs/services/siding-replacement-cincinnati-oh.html) | 1150 | 52% | 0.23 (covington-ky) | Y | Y | Y | Y | none | Y |  |
| 155 | [storm-damage/lebanon-oh](../../docs/services/storm-damage-lebanon-oh.html) | 1398 | 60% | 0.18 (wilmington-oh) | · | · | Y | · | nearby | · |  |
| 156 | [roof-replacement/fairfield-oh](../../docs/services/roof-replacement-fairfield-oh.html) | 1005 | 60% | 0.16 (indian-hill-oh) | · | · | Y | · | nearby | · |  |
| 157 | [roof-repair/lebanon-oh](../../docs/services/roof-repair-lebanon-oh.html) | 851 | 64% | 0.16 (mason-oh) | · | · | · | · | nearby | · |  |
| 158 | [storm-damage/fort-mitchell-ky](../../docs/services/storm-damage-fort-mitchell-ky.html) | 1663 | 60% | 0.22 (erlanger-ky) | Y | · | Y | · | nearby | · |  |
| 159 | [gutter-replacement/anderson-township-oh](../../docs/services/gutter-replacement-anderson-township-oh.html) | 879 | 67% | 0.19 (erlanger-ky) | · | · | · | · | nearby | · |  |
| 160 | [storm-damage/anderson-township-oh](../../docs/services/storm-damage-anderson-township-oh.html) | 1637 | 62% | 0.15 (indian-hill-oh) | · | · | Y | · | nearby | · |  |
| 161 | [roof-replacement/west-chester-oh](../../docs/services/roof-replacement-west-chester-oh.html) | 1193 | 60% | 0.21 (blue-ash-oh) | · | Y | Y | Y | nearby | · |  |
| 162 | [storm-damage/blue-ash-oh](../../docs/services/storm-damage-blue-ash-oh.html) | 1634 | 64% | 0.13 (indian-hill-oh) | · | · | Y | · | nearby | · |  |
| 163 | [roof-replacement/mason-oh](../../docs/services/roof-replacement-mason-oh.html) | 1293 | 64% | 0.17 (west-chester-oh) | · | Y | Y | · | nearby | · |  |
| 164 | [wood-siding-repair/covington-ky](../../docs/services/wood-siding-repair-covington-ky.html) | 1011 | 64% | 0.17 (fort-mitchell-ky) | · | Y | · | · | in-town | · |  |
| 165 | [wood-siding-repair/mason-oh](../../docs/services/wood-siding-repair-mason-oh.html) | 1174 | 68% | 0.16 (covington-ky) | · | · | · | · | in-town | · |  |
| 166 | [wood-siding-repair/erlanger-ky](../../docs/services/wood-siding-repair-erlanger-ky.html) | 928 | 65% | 0.18 (fort-mitchell-ky) | Y | Y | · | Y | in-town | · |  |
| 167 | [wood-siding-repair/fort-mitchell-ky](../../docs/services/wood-siding-repair-fort-mitchell-ky.html) | 964 | 67% | 0.18 (erlanger-ky) | Y | Y | · | Y | in-town | · |  |
| 168 | [wood-siding-repair/florence-ky](../../docs/services/wood-siding-repair-florence-ky.html) | 955 | 69% | 0.17 (erlanger-ky) | Y | Y | · | Y | in-town | · |  |
| 169 | [wood-siding-repair/loveland-oh](../../docs/services/wood-siding-repair-loveland-oh.html) | 1305 | 81% | 0.10 (mason-oh) | · | · | · | · | in-town | · |  |
| 170 | [roof-replacement/loveland-oh](../../docs/services/roof-replacement-loveland-oh.html) | 960 | 76% | 0.11 (west-chester-oh) | · | Y | Y | · | in-town | · |  |
| 171 | [roof-replacement/batavia-oh](../../docs/services/roof-replacement-batavia-oh.html) | 1029 | 76% | 0.10 (blanchester-oh) | · | Y | Y | · | in-town | · |  |
| 172 | [wood-siding-repair/cincinnati-oh](../../docs/services/wood-siding-repair-cincinnati-oh.html) | 1317 | 84% | 0.07 (mason-oh) | · | · | · | · | in-town | · |  |
| 173 | [wood-siding-repair/west-chester-oh](../../docs/services/wood-siding-repair-west-chester-oh.html) | 1339 | 83% | 0.08 (mason-oh) | · | · | · | Y | in-town | · |  |
| 174 | [wood-siding-repair/batavia-oh](../../docs/services/wood-siding-repair-batavia-oh.html) | 1370 | 83% | 0.08 (fort-mitchell-ky) | Y | · | Y | · | in-town | · |  |
| 175 | [roof-repair/lexington-ky](../../docs/services/roof-repair-lexington-ky.html) | 788 | 91% | 0.05 (blue-ash-oh) | Y | Y | Y | · | none | · |  |
