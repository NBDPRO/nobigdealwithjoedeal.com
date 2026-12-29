# Site look scan, 2026-12-25 (J-064)

Joe asked for a scan of the whole website: headers and footers that match, no logo beside a typed "No Big Deal", one
set of fonts and icons, working links, current posts, even spacing on the Pro pages, and no placeholders or filler.
All 421 pages were opened on a phone and a desktop size (14 sign-in screens were read from code).

## What was wrong on the homeowner site, and what changed

| Found | Now |
|---|---|
| 5 headers. Logo at 38, 50 or 60px, the Book Inspection button at 11 sizes, no orange line on 186 pages, underlined menu on /404 and /search | `nav-standard` (the homepage's menu) on every page, `nav-tool` on tools and guides, logo and phone only on /roof-health-report. Sizes settled in one block at the end of `nbd-nav.css` |
| 14 footers. 240 pages with no logo or links, most with the copyright twice, jd@ on nearly all | One footer: five partials with one body and `nbd-footer.css` (`nf-*` classes). Only the optional first line differs. info@ is the contact email |
| Typed "No Big Deal" beside the logo on /roof-health-report and in two footers | Logo picture alone |
| About 2,900 emoji on 235 pages as icons, up to five different ones for the same service | One line-icon set (`.nbd-ic`), picked by service |
| "Stock Photos In Progress" three times on GAF Timberline, with 28 requests for photos that do not exist | GAF's color names, and a link to GAF's own list |
| "Ready for a Free Estimate?" box below the footer on 12 posts | In the article |
| Unreadable text: flashing repair list, five Pro blog links | Fixed |
| Blog opened on 13 locked cards; on a phone the service areas came before the posts | Readable posts first, one queued post last |
| "45 cities" with 46 town pages; "Services" crumb going to roof replacement; two dead City of Lebanon links | Fixed |

The governance list in `check-chrome-governance.js` no longer excuses any homeowner page.

## The check to rerun

`node scripts/check-site-look.js` reads the committed pages in under a second: header, footer, logo, icons, fonts,
placeholders, empty links and the contact email. CI runs it through `tests/site-look-2026-12-25.test.js`. With
`--links` it also opens every outside link; the weekly **Outbound link check** workflow runs that, because the cloud
sessions cannot reach most outside sites. It replaced lychee, which logged about 46,000 false errors a week.

## Kept on purpose

- `/terms` and `/sms-program` keep jd@ in the text: the texting carrier's registration has that address.
- /roof-health-report keeps a header with no menu, so people finish the form.
- `/sites/**` and `/tools` are other sites with their own look.
- About 350 pages still carry their old inline header and footer CSS. It no longer does anything visible; removing it is
  a separate cleanup.

## Not settled here

- GAF Timberline NS is listed as UL 2218 Class 3. GAF's own NS page does not state a class (its HDZ page does). With Lincoln.
- X, YouTube and TikTok have no posts yet. Joe, 2026-12-25: keep all 11 icons in the footer.
- On a device in light mode Today turns cream while the customer page and the tools stay navy: ThemeEngine gives
  `nbd-original` a light version, and only the dashboard loads the engine. Its own change.
- `/admin/vault`, the older admin copy, keeps its own round "V2" seal. On `/pro/vault` Joe approved the logo swap only
  (2026-12-25), so nothing else on that page changed.

## NBD Pro

Joe, 2026-12-25: "Roof over the name", picked from three styles.

| Found | Now |
|---|---|
| Six versions of the name | One drawn mark, `.nbdp` in `docs/pro/css/nbd-pro-chrome.css`: public pages, sign-in, tools, dashboard, customer page, setup, Daily Success, tool finder. Themes color it through `--nbdp-ink` and `--nbdp-accent` |
| Different menus and footers on the public pages | `nav-pro` and `footer-pro` partials |
| Five page backgrounds and two headline fonts on the public pages | One navy, Barlow Condensed headlines |
| Six tools with six top bars | `nav-pro-tools` partial, titles on the left |
| On a phone the dashboard's "PRO" was cut to "PR", and under the tray button at 320px | The mark steps down at 480px, shows the roof over NBD at 380px, and is hidden under 340px |

`check-site-look.js` reads these 27 screens too.

Two first readings were wrong and are corrected here: the New Estimate button does not wrap on the live site, and the
public pages used two headline fonts, not three. Both came from a test copy that could not load Google Fonts.

## Follow-up, 2026-12-26: NBD Pro menu icons

The side menu, the phone's All Tools menu, the phone's tab bar and its customizer, the What's New button and the OS
layout's app icons were emoji, which draw differently on every device. They are now one outline set in
`docs/pro/css/nav-icons.css`: a menu item names its drawing with `data-ic="home"`, the file holds the drawing as a mask
filled with the row's own color. To add a menu item, reuse a name or add one line there.
`tests/nav-icons-2026-12-26.test.js` fails on an emoji in those menus and on a name with no drawing. The OS layout reads
the name from the side menu (`os/system-logic.js` readNav), so a new item needs no second icon.

Also fixed: at 341 to 410 px wide the header's control button sat over the NBD PRO name. Up to 420 px the name is now the
roof over NBD (`css/os/system.css`).
