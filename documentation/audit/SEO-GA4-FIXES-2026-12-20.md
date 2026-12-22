# SEO / GA4 fixes from Grok's Dec 20 audit (2026-12-20)

J-038. Joe said "Start on it" (Dec 20, 12:15 PM ET) to fixing the site code from Grok's Sweep 4A report
(`nbd_seo_gsc_ga_audit_2026_12_20.md`, attached in chat; Part 10 of Grok's Rounds 1-4 handoff is the same list).
The report was treated as findings to check, not instructions. Joe's rules won where they differ: no prices,
"Licensed", insurance-claim or adjuster wording in new copy; no new d/b/a or `legalName` lines without his yes;
never "matching"; info@ for company email. No GA4 or Search Console setting was touched, no sitemap submitted.

Out of scope here because another thread owns them (J-037): noindex for future-dated posts, header/footer
unification, the "matched materials" wording on the storm pages.

## What this PR changes

| Area | Change | Files |
|---|---|---|
| GA4 on test machines | `ga-loader.js` fetches gtag.js only on `nobigdealwithjoedeal.com` (and `www.`). It was a block-list (localhost, 127.*) since Dec 3; it is an allow-list now, so `*.web.app`, `*.firebaseapp.com`, preview channels, LAN addresses and `file://` never report. The audit's 46,051 sessions from 127.0.0.1 were mostly before the Dec 3 block (real-looking volume since about Dec 4). | `docs/assets/js/ga-loader.js` |
| Phone clicks | A `tel:` tap now also sends one `phone_click` {`link_location`, `page_path`}. `sms:` taps don't. A repeat tap on the same link within 2 s sends no second one. `contact_tap` (since Nov 26, tel + sms) is unchanged, so old reports keep working. /inspect does the same in its own file, and `contact-tap.js` still stands down there, so no page counts a call twice. The audit said no phone tracking existed; `contact_tap` did exist (3 in 90 days), it just isn't a key event. | `contact-tap.js` (v=2 in the three init scripts), `inspect-analytics.js` |
| NBD Pro pages | GA4 tag on `/pro`, `/pro/pricing`, `/pro/playbook`, `/pro/sandbox`, `/pro/how-to` (`/pro/terms` had it). They are now in `scripts/add-ga4-tag.js` scope, so `--check` keeps them tagged. The CRM app pages stay untagged. | 5 pages, `scripts/add-ga4-tag.js` |
| Pro links | `/pro`, `/pro/pricing` and `/pro/terms` linked How It Works as `/pro/how-to.html`, a redirect hop to the canonical `/pro/how-to`. Now direct. | 3 pages |
| Service schema | `name` added to the 107 `Service` nodes that had only `serviceType` ("Roof Replacement in Florence, KY" where `areaServed` is a City, else the service). | 107 pages |
| BlogPosting schema | `image` (the post's own og:image) on the 18 posts missing it; `dateModified` = `datePublished` on the 12 missing it, the pattern the other posts use. | 18 posts |
| Long titles | 16 hand-written titles over 60 characters lose their " \| NBD" / " \| NBD Blog" tail (all now 53-59). | 16 pages |

`scripts/seo-head-fixes-2026-12-20.js` made the last three (text edits, idempotent, `--check`).
Tests: `tests/seo-ga4-fixes-2026-12-20.test.js` (new), plus `contact-tap`, `speed-fixes` (the Firebase mirror
now reports nothing), `ga4-landing-coverage` and `pro-demo-story` (the sandbox's GA4 pair) updated.

## Google settings for Joe (nothing here was changed)

1. **GA4 key events:** mark `generate_lead` (a saved form lead, counted once per lead) and `phone_click` as key
   events. Don't also mark `lead_submit` (an attempt) or `contact_tap` (it includes texts and fires beside
   `phone_click`), or one lead counts twice. Unmark or leave `close_convert_lead`, `qualify_lead`, `purchase`;
   the site never sends them.
2. **GA4 hostname filter:** add a data filter or report comparison for hostname = `nobigdealwithjoedeal.com`, so
   the old 127.0.0.1 sessions stop skewing 30/90-day totals. Code now stops new ones.
3. **Search Console:** submit `https://nobigdealwithjoedeal.com/sitemap-pro.xml` in the apex property (it is in
   robots.txt but was never submitted). Then request indexing for `/pro/playbook` and `/pro/how-to`.
4. **Request indexing** for the 13 skipped pages only after their content is improved (below).

## Homepage drop (report only)

The homepage `<title>`, meta description, H1 and canonical have not changed since Oct 25
("Cincinnati Roofing, Siding & Storm Repair | Joe Deal NBD"; "The Cincinnati & N. KY roofer who answers his own
phone."). So the Nov 22-Dec 19 drop is not a title or canonical change. What did change on the page in that window:
Dec 3 speed and leak-first work (#3407-#3409), Dec 12 adjuster/insurance link removal (#3457), Dec 13 the Yelp
`sameAs` and social link removed (#3451; Joe made Yelp active again Dec 16, so restoring that `sameAs` line is a
proposal for him), and the winter "Ice, wind or a drip?" section. Impressions held at 145 while position moved
5.6 to 18.9, which fits the page showing for broader non-brand searches; branded impressions also fell 59 to 34.
Worth checking: the Google Business Profile website link, and GSC's query list for the page `/`. The title
doesn't carry "No Big Deal Home Solutions"; adding it is a proposal for Joe, not made here.

## The 13 pages Google skipped (report and proposals)

None has a technical fault: each is 1,071-1,529 words, self-canonical, indexable, in the sitemap, and linked from
its area page plus 6-22 sibling pages. Text overlap with sibling city pages of the same service runs 37-67%.

| Page | Google | Words | Inbound pages | Overlap with siblings |
|---|---|---|---|---|
| /services/roof-repair-batavia-oh | Discovered, not indexed | 1,256 | 10 | 67% |
| /services/roof-repair-west-chester-oh | Crawled, not indexed | 1,319 | 12 | 65% |
| /services/gutter-replacement-erlanger-ky | Crawled, not indexed | 1,071 | 14 | 54% |
| /services/roof-repair-florence-ky | Crawled, not indexed | 1,212 | 13 | 53% |
| /services/roof-repair-fairfield-oh | Crawled, not indexed | 1,132 | 11 | 49% |
| /services/roof-replacement-anderson-township-oh | Discovered, not indexed | 1,264 | 21 | 48% |
| /services/storm-damage-goshen-oh | Crawled, not indexed | 1,529 | 15 | 48% |
| /services/gutter-replacement-cincinnati-oh | Crawled, not indexed | 1,209 | 22 | 46% |
| /services/storm-damage-wilmington-oh | Crawled, not indexed | 1,514 | 7 | 44% |
| /services/roof-replacement-indian-hill-oh | Crawled, not indexed | 1,094 | 14 | 43% |
| /services/roof-replacement-wilmington-oh | Crawled, not indexed | 1,151 | 6 | 41% |
| /services/roof-repair-lebanon-oh | Unknown to Google | 1,131 | 11 | 37% |
| /blog/hail-season-prep-checklist | Crawled, not indexed | 1,371 | 11 | (post) |

"Crawled, not indexed" on near-template city pages is Google's own call on value, so the fix is content and links,
not markup. Proposals (each owes Lincoln, none made here):
1. Add one real local job (photo, street-level detail, what was found) to the highest-overlap pages first:
   Batavia and West Chester roof repair, then Goshen storm damage (Joe's warehouse town).
2. Link each page from the click-earning blog posts on the same service (the GAF/TAMKO comparisons, the pipe boot
   and cost posts), not only from sibling city pages.
3. Wilmington is past Joe's stated 25-mile radius; consider dropping or merging its two pages (his call).
4. Then request indexing in Search Console (Joe).

`/pro/playbook` and `/pro/how-to` are linked only from the footers of `/pro`, `/pro/pricing` and `/pro/terms`
(and `/pro/login`, which is `nofollow`). Proposal: a body link from `/pro` to each, plus the sitemap submission above.

## /areas/ title and description proposals (for Joe and Lincoln; not applied)

46 city pages (the hub and the Northern Kentucky page left as they are). Titles 51-59 characters, descriptions
144-155, unique per city. "Free inspection with photos" and "GAF Certified" are both already said on the site;
the home-age facts come from each page's current description. No prices, no claim wording.
¹ outside Joe's 25-mile radius: his call whether these pages stay at all. Bracketed figures are last-28-day
impressions from the audit.

| Page | Now (title) | Proposed title | Chars | Proposed description | Chars |
|---|---|---|---|---|---|
| `/areas/amelia-oh` | Amelia, OH Roofer \| Roof Repair & Free Estimates \| NBD | Amelia, OH Roofer \| Free Roof Inspection with Photos | 52 | Roof repair and replacement in Amelia, OH, where half the homes date to 1995 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 154 |
| `/areas/anderson-township-oh` | Roofing, Siding & Gutters in Anderson Township, OH \| NBD | Anderson Township, OH Roofer \| Free Inspection with Photos | 58 | Roofing in Anderson Township, OH, where half the homes date to 1976 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 145 |
| `/areas/batavia-oh` (896 impr.) | Roofing, Siding & Gutters in Batavia, OH \| NBD | Batavia, OH Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Batavia, OH, where half the homes date to 1955 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/bethel-oh` | Roofing, Siding & Gutters in Bethel, OH \| NBD | Bethel, OH Roofer \| Free Roof Inspection with Photos | 52 | Roof repair and replacement in Bethel, OH, where half the homes date to 1958 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 154 |
| `/areas/blanchester-oh` | Roofing, Siding & Gutters in Blanchester, OH \| NBD | Blanchester, OH Roofer \| Free Roof Inspection with Photos | 57 | Roof repair and replacement in Blanchester, OH, where half the homes date to 1964 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 152 |
| `/areas/blue-ash-oh` (543 impr.) | Blue Ash, OH Roofer \| Roofing, Siding & Gutters \| NBD | Blue Ash, OH Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Blue Ash, OH, where half the homes date to 1981 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/cincinnati-oh` (616 impr.) | Cincinnati, OH Roofer \| Roofing, Siding & Storm Damage \| NBD | Cincinnati, OH Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Cincinnati, OH, where half the homes date to 1951 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/clarksville-oh` | Roofing, Siding & Gutters in Clarksville, OH \| NBD | Clarksville, OH Roofer \| Free Roof Inspection with Photos | 57 | Roof repair and replacement in Clarksville, OH, where half the homes date to 1960 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 152 |
| `/areas/covington-ky` (1,337 impr.) | Covington, KY Roofer \| Roofing, Siding & Gutters \| NBD | Covington, KY Roofer \| Free Roof Inspection with Photos | 55 | Roof repair and replacement in Covington, KY, where half the homes date to 1947 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 150 |
| `/areas/erlanger-ky` | Erlanger, KY Roofer \| Roofing, Siding & Gutters \| NBD | Erlanger, KY Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Erlanger, KY, where half the homes date to 1976 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/fairfield-oh` (1,096 impr.) | Fairfield, OH Roofer \| Roofing, Siding & Gutters \| NBD | Fairfield, OH Roofer \| Free Roof Inspection with Photos | 55 | Roof repair and replacement in Fairfield, OH, where half the homes date to 1978 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 150 |
| `/areas/fayetteville-oh` | Roofing, Siding & Gutters in Fayetteville, OH \| NBD | Fayetteville, OH Roofer \| Free Roof Inspection with Photos | 58 | Roof repair and replacement in Fayetteville, OH, where half the homes date to 1958 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 153 |
| `/areas/florence-ky` (1,936 impr.) | Roofing, Siding & Gutters in Florence, KY \| NBD | Florence, KY Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Florence, KY, where half the homes date to 1985 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/fort-mitchell-ky` | Fort Mitchell, KY Roofer \| Roof Repair & Replacement \| NBD | Fort Mitchell, KY Roofer \| Free Roof Inspection with Photos | 59 | Roof repair and replacement in Fort Mitchell, KY, where half the homes date to 1971 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 154 |
| `/areas/fort-thomas-ky` | Roofing, Siding & Gutters in Fort Thomas, KY \| NBD | Fort Thomas, KY Roofer \| Free Roof Inspection with Photos | 57 | Roof repair and replacement in Fort Thomas, KY, where half the homes date to 1955 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 152 |
| `/areas/franklin-oh` | Roofing, Siding & Gutters in Franklin, OH \| NBD | Franklin, OH Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Franklin, OH, where half the homes date to 1967 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/georgetown-ky` ¹ | Roofing, Siding & Gutters in Georgetown, KY \| NBD | Georgetown, KY Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Georgetown, KY, where half the homes date to 2001 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/goshen-oh` | Roofing, Siding & Gutters in Goshen, OH \| NBD | Goshen, OH Roofer \| Free Roof Inspection with Photos | 52 | Roof repair and replacement in Goshen, OH, where half the homes date to 1983 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 154 |
| `/areas/independence-ky` | Roofing, Siding & Gutters in Independence, KY \| NBD | Independence, KY Roofer \| Free Roof Inspection with Photos | 58 | Roof repair and replacement in Independence, KY, where half the homes date to 1999 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 153 |
| `/areas/indian-hill-oh` | Indian Hill, OH Roofer \| Roof Repair & Replacement \| NBD | Indian Hill, OH Roofer \| Free Roof Inspection with Photos | 57 | Roof repair and replacement in Indian Hill, OH, where half the homes date to 1974 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 152 |
| `/areas/lebanon-oh` | Lebanon, OH Roofer \| Roofing, Siding & Gutters \| NBD | Lebanon, OH Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Lebanon, OH, where half the homes date to 1986 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/lexington-ky` ¹ | Roofing, Siding & Gutters in Lexington, KY \| NBD | Lexington, KY Roofer \| Free Roof Inspection with Photos | 55 | Roof repair and replacement in Lexington, KY, where half the homes date to 1984 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 150 |
| `/areas/liberty-township-oh` | Roofing, Siding & Gutters in Liberty Township, OH \| NBD | Liberty Township, OH Roofer \| Free Inspection with Photos | 57 | Roofing in Liberty Township, OH, where half the homes date to 2001 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 144 |
| `/areas/loveland-oh` | Loveland, OH Roofer \| Roofing, Siding & Gutters \| NBD | Loveland, OH Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Loveland, OH, where half the homes date to 1985 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/madeira-oh` | Roofing, Siding & Gutters in Madeira, OH \| NBD | Madeira, OH Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Madeira, OH, where half the homes date to 1960 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/maineville-oh` | Roofing, Siding & Gutters in Maineville, OH \| NBD | Maineville, OH Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Maineville, OH, where half the homes date to 2004 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/mason-oh` | Mason, OH Roofer \| Roofing, Siding & Storm Damage \| NBD | Mason, OH Roofer \| Free Roof Inspection with Photos | 51 | Roof repair and replacement in Mason, OH, where half the homes date to 1996 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 153 |
| `/areas/miamisburg-oh` ¹ | Roofing, Siding & Gutters in Miamisburg, OH \| NBD | Miamisburg, OH Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Miamisburg, OH, where half the homes date to 1976 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/milford-oh` (1,358 impr.) | Milford, OH Roofer \| Roofing, Siding & Gutters \| NBD | Milford, OH Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Milford, OH, where half the homes date to 1968 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/monroe-oh` | Roofing, Siding & Gutters in Monroe, OH \| NBD | Monroe, OH Roofer \| Free Roof Inspection with Photos | 52 | Roof repair and replacement in Monroe, OH, where half the homes date to 2001 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 154 |
| `/areas/montgomery-oh` | Montgomery, OH Roofer \| Siding Contractor & Roofing \| NBD | Montgomery, OH Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Montgomery, OH, where half the homes date to 1976 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/mt-orab-oh` | Mt. Orab, OH Roofer \| Roof Repair & Replacement \| NBD | Mt. Orab, OH Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Mt. Orab, OH, where half the homes date to 1994 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/new-richmond-oh` | Roofing, Siding & Gutters in New Richmond, OH \| NBD | New Richmond, OH Roofer \| Free Roof Inspection with Photos | 58 | Roof repair and replacement in New Richmond, OH, where half the homes date to 1986 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 153 |
| `/areas/newport-ky` | Roofing, Siding & Gutters in Newport, KY \| NBD | Newport, KY Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Newport, KY, where half the homes date to 1947 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/newtown-oh` | Roofing, Siding & Gutters in Newtown, OH \| NBD | Newtown, OH Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Newtown, OH, where half the homes date to 1989 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/nicholasville-ky` ¹ | Roofing, Siding & Gutters in Nicholasville, KY \| NBD | Nicholasville, KY Roofer \| Free Roof Inspection with Photos | 59 | Roof repair and replacement in Nicholasville, KY, where half the homes date to 1993 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 154 |
| `/areas/norwood-oh` | Roofing, Siding & Gutters in Norwood, OH \| NBD | Norwood, OH Roofer \| Free Roof Inspection with Photos | 53 | Roof repair and replacement in Norwood, OH, where half the homes date to 1938 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 155 |
| `/areas/richmond-ky` ¹ | Roofing, Siding & Gutters in Richmond, KY \| NBD | Richmond, KY Roofer \| Free Roof Inspection with Photos | 54 | Roof repair and replacement in Richmond, KY, where half the homes date to 1994 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 149 |
| `/areas/sharonville-oh` | Roofing, Siding & Gutters in Sharonville, OH \| NBD | Sharonville, OH Roofer \| Free Roof Inspection with Photos | 57 | Roof repair and replacement in Sharonville, OH, where half the homes date to 1974 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 152 |
| `/areas/springboro-oh` ¹ | Roofing, Siding & Gutters in Springboro, OH \| NBD | Springboro, OH Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Springboro, OH, where half the homes date to 1996 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/sycamore-township-oh` | Roofing, Siding & Gutters in Sycamore Township, OH \| NBD | Sycamore Township, OH Roofer \| Free Inspection with Photos | 58 | Roofing in Sycamore Township, OH, where half the homes date to 1967 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 145 |
| `/areas/union-ky` | Roofing, Siding & Gutters in Union, KY \| NBD | Union, KY Roofer \| Free Roof Inspection with Photos | 51 | Roof repair and replacement in Union, KY, where half the homes date to 2007 or earlier. Joe inspects your roof himself, free, with photos. GAF Certified. | 153 |
| `/areas/versailles-ky` ¹ | Roofing, Siding & Gutters in Versailles, KY \| NBD | Versailles, KY Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Versailles, KY, where half the homes date to 1982 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/west-chester-oh` (1,730 impr.) | West Chester, OH Roofer \| Roofing, Siding & Gutters \| NBD | West Chester, OH Roofer \| Free Roof Inspection with Photos | 58 | Roof repair and replacement in West Chester, OH, where half the homes date to 1988 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 153 |
| `/areas/wilmington-oh` ¹ | Roofing, Siding & Gutters in Wilmington, OH \| NBD | Wilmington, OH Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Wilmington, OH, where half the homes date to 1977 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |
| `/areas/winchester-ky` ¹ | Roofing, Siding & Gutters in Winchester, KY \| NBD | Winchester, KY Roofer \| Free Roof Inspection with Photos | 56 | Roof repair and replacement in Winchester, KY, where half the homes date to 1972 or earlier. Joe inspects it himself, free, with photos. GAF Certified. | 151 |

## Schema and copy for Lincoln and Joe (not changed)

- **`legalName` "No Big Deal Solutions LLC"** on the RoofingContractor node and Person `jobTitle`
  "Owner & Operator, No Big Deal Home Solutions" (353 pages): held for Joe.
- **`areaServed`** lists 46 places, including Lexington-area towns and Miamisburg, Springboro, Wilmington, past the
  25-mile radius Joe set Dec 16: his call.
- **"match" wording in schema/meta**: 156 phrases on 51 pages, nearly all siding or paint colour ("How do you match
  siding color on a repair?", 14 siding FAQs). The shingle ones: `/services/roof-replacement-batavia-oh` FAQ "keeps
  the shingles matched", `/our-work/cincinnati-oh-gutter-shingle-repair-2026` and `/our-work` "matching the field as
  closely as the existing shingle allowed", and the "Color-Matched Wind Repair" project title. For Lincoln.
- **Titles still over 60**: 31 `/our-work` pages (their generator, `scripts/build-projects.mjs`, allows 65 on purpose;
  lowering `TITLE_MAX` to 60 is a follow-up), `/services/wood-siding-repair-fort-mitchell-ky` (68), `/credentials`
  (63), `/areas` (61).
- **`/pro/sandbox`** says "Nothing leaves it" about the sample account; it now carries GA4 page views. The sample data
  still sends nothing, but Lincoln may want to check that line reads true.

## Owes Lincoln

The 46 /areas/ proposals, the 16 shortened titles (search-result wording), the 13-page content proposals, the
"match" list and the sandbox line.
