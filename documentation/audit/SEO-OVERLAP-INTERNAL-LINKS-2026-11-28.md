# SEO overlap + internal-link audit: Round 4 pages (2026-11-28)

Scope: the pages added or refreshed on 2026-11-28 (roof leak repair, roof leaking around chimney,
flashing repair, attic ventilation, the ice-dam winter guide, /repair-or-replace, About, Lexington
roof repair + roof inspection, the 12 NKY siding town pages) checked for keyword cannibalization
against older pages, plus an inbound-link count for every URL in `docs/sitemap.xml`.

Method: titles, meta descriptions and H1s read from each page; inbound links counted by a scan of
every `docs/**/*.html` href (excluding `docs/pro`), one count per linking page, self-links ignored.

## Overlap pairs and the call on each

| Pair | Intent split | Call |
|---|---|---|
| `/services/roof-repair` (hub) vs `/services/roof-leak-repair` | Hub = every repair type ("Roof Repair in Greater Cincinnati & NKY"). Leak page = the symptom ("Roof Leak Repair", "Roof Leaking? Find the Source"). | **Differentiated already.** Titles and H1s don't collide; the hub links the leak page twice. No change. |
| `/services/roof-leaking-around-chimney` vs `/services/flashing-repair` | Symptom ("Roof Leaking Around Chimney?") vs the fix ("Chimney & Skylight Flashing Repair"). Both lanes kept to their own words on purpose. | **Differentiated.** The gap was links: **neither page linked the other.** Added both ways. |
| `/repair-or-replace` (tool) vs `/blog/signs-your-roof-needs-replacement-vs-repair` | Tool = "should I repair or replace my roof?" quick check. Post = "signs" guide (69 inbound links from town pages). | **Differentiated** (tool vs guide titles). The tool linked the post, but the post didn't link the tool. Added. |
| `/services/roof-leak-repair` vs `/blog/roof-leak-after-winter-storm-what-to-do` (publishes 2026-12-22) | Both open with "what to do in the first hour". The post is winter-storm and tarp specific. | **Keep both.** The post now links the leak page from "find where the water actually got in", so the evergreen page is the one the post points to. Live pages still don't link the post (it's not out yet). |
| `/services/attic-ventilation` vs `/blog/ice-dams-why-your-eaves-freeze` (+ `/blog/frost-in-attic-leak-or-condensation`, 2027-01-05) | The ventilation title names "Ice Dams and Attic Frost" as symptoms. The post owns "ice dams". | **Low risk, no change.** "Attic ventilation" leads the title, and the two pages already link each other. Re-check in Search Console after January: if the ventilation page starts showing for "ice dams" queries ahead of the post, take "Ice Dams" out of its title. |
| `/services/roof-repair-lexington-ky` / `roof-inspection-lexington-ky` vs `/areas/lexington-ky` | Service-in-town vs the town hub ("Roofing, Siding & Gutters in Lexington, KY"). Same pattern as every other town. | **Differentiated.** The hub and both sibling Lexington pages link both. No change. |
| NKY siding town pages vs `/services/siding-repair` / `siding-replacement` / `wood-siding-repair` hubs | Town-specific (Covington historic overlay, Florence Main Street) vs region-wide. | **Differentiated.** Each town page gets 9 inbound links (hub, area page, sibling towns). The NKY hub didn't link them, so it now does. |
| `/services/roofivent` vs `/services/attic-ventilation` | Product page vs problem page. | No title overlap. Roofivent didn't link the ventilation page, so it now does. |

Nothing was consolidated, canonicalized or deleted.

## Links added (this PR)

- `services/roof-leak-repair.html`: flashing cause card → `/services/flashing-repair`; ice-dam card → `/services/attic-ventilation`; "repair or more" section → `/repair-or-replace`.
- `services/roof-leaking-around-chimney.html`: "The first three are roof work" → `/services/flashing-repair`.
- `services/flashing-repair.html`: signs section → `/services/roof-leaking-around-chimney`.
- `services/roofivent/index.html`: "what your attic … actually need" → `/services/attic-ventilation`.
- `blog/signs-your-roof-needs-replacement-vs-repair.html`: Ventilation checklist item → `/services/attic-ventilation`; "What I Tell People" → `/repair-or-replace`.
- `blog/roof-leak-after-winter-storm-what-to-do.html`: "After the Tarp" → `/services/roof-leak-repair` (link only, wording unchanged).
- `areas/northern-kentucky.html`: one line under the services grid → the four NKY siding repair pages.

The pages with stamps were restamped 2026-11-28 (`stamp-page-dates.mjs`). No title, H1 or meta changed,
so no title restamp, and nothing was edited inside a generator-owned marker region.

## Inbound counts for the Round 4 pages (after this PR)

roof-leak-repair 5 · roof-leaking-around-chimney 4 · flashing-repair 5 · attic-ventilation 6 ·
repair-or-replace 5 · roof-repair-lexington-ky 5 · roof-inspection-lexington-ky 5 ·
ice-dams-why-your-eaves-freeze 9 · NKY siding pages 9–10 each · about 300+ (footer).
Every one of them links out to `/inspect` (3–8 links each).

## Orphans (sitemap URLs with no inbound internal link)

None among the live pages. The only zero-inbound sitemap URLs are **queued blog posts dated in the future**:
buying-a-house-what-to-know-about-the-roof (2027-03-02), flat-roof-sections-on-houses (03-23),
shed-and-garage-roofs (03-09), snow-and-icicles-on-your-roof (2026-12-29), soffit-and-fascia-roof-edge
(02-16), steep-roof-replacement-newtown (03-16), was-my-house-hit-by-hail (02-09),
winter-wind-lifted-shingles (01-12). Their links are hidden on purpose until each date.

## For Joe

1. **Queued posts are already in `sitemap.xml`** (lastmod 2026-11-28), so Google can crawl and index them
   before their publish date even though nothing on the site links them. If the rule is "not reachable
   before its date", `build-sitemap.js` should skip posts dated in the future. That's a separate change. Not done here.
2. Attic ventilation title "Ice Dams" wording: keep for now and re-check in Search Console in late January (see the table).
