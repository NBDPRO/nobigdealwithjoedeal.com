# Queued blog posts: where they leaked before their date (2026-11-28)

Follow-up to item 1 of the overlap audit `SEO-OVERLAP-INTERNAL-LINKS-2026-11-28` (PR #3331): Joe answered
"Yes, hide until dated". Fixed in PR #3338. This note supersedes that item's "Not done here" line.

## What leaked

17 posts are queued (POSTS `published` 2026-12-01 to 2027-03-23, all Tuesdays).

| Surface | Before | After |
|---|---|---|
| `docs/sitemap.xml` | **all 17 listed** (build-sitemap.js listed every post file) | date-gated, 0 listed |
| `/search` (Pagefind) | **all 17 indexed**: the deploy indexes exactly the sitemap's pages | follows the sitemap, 0 |
| `docs/feed.xml` | clean (already date-gated) | clean |
| `docs/llms.txt` BLOG region, `llms-full.txt` | clean (date-gated; llms-full follows the sitemap) | clean |
| `/blog` static index | clean (queued posts are JS countdown cards with no link) | clean |
| Related-post lists on live posts | clean | clean |
| Live pages linking a queued post | 3 pages link `/blog/ice-dams-why-your-eaves-freeze` (Dec 1): attic-ventilation, ice-and-water-shield, roof-leak-repair | **unchanged, Joe's call** (below) |

## How a queued post goes live

1. The page and its POSTS entry are on main ahead of time. The post's own URL serves from day one but is not listed anywhere.
2. `.github/workflows/firebase-deploy.yml` runs on every push to main and every **Tuesday at 09:17 UTC**. The scheduled run's
   `due` job (`scripts/verify-live-deploy.js due`) deploys only when a post or project date has passed since the live stamp.
   It reads the same POSTS dates.
3. The deploy regenerates, from the same POSTS dates and the same `scripts/lib/date-gate.mjs` rule: the static blog index,
   `build-sitemap.js --write`, `build-feed.mjs --write`, `build-llms.mjs --write`, then the Pagefind index from the new
   sitemap. Hosting ships them; nothing is committed back to main.
4. So every queued post joins the sitemap, feed, llms lists and search on its Tuesday, and never stays out for good. The committed
   copies lag until someone runs the `--write` commands. The CI dry-run checks accept that lag (an exact earlier day's render),
   so unrelated PRs stay green. `--strict` turns the allowance off.

Guard: `tests/sitemap-future-posts-2026-11-28.test.js` calls the generator rather than pinning source text: today's render
lists no queued post, a 2099 render lists all of them, the post joins on its own day, a copy stamped the day before reads as lag,
and a hand-added URL is still drift. With the filter disabled, 3 of its checks fail.

## For Joe

The three live pages above link the Dec 1 ice-dam post, so a visitor or crawler can reach it 3 days early. There is no
date-gate for links inside pages. The choices: leave it (it goes live Tuesday), or pull the links now and put them back on
Dec 1 (two small PRs, and someone has to remember the second one).
