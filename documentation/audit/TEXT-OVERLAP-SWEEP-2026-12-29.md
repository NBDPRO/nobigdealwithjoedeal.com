# Overlapping and cut-off text in NBD Pro: sweep, Dec 29 2026

Joe's screenshot: Settings > Bots & API > Make a bot, tool descriptions printed over each other.

## Causes

1. **Scrolling column lists squash before they scroll.** `display:flex; flex-direction:column` with a height
   limit shrinks its rows first. A row refuses to go below its own text, unless it sets a `min-height` (the 44px
   touch size counts) or `overflow:hidden`. Cure: `<list> > * { flex-shrink: 0; }`. Same bug as the Kanban cards.
2. **The public site's phone sheet reaches the desktop layout.** `/assets/css/nbd-mobile.css` pads every
   `<section>` 5% a side with `!important`; desktop windows and widgets are sections, so each lost a tenth of
   its width.
3. **Phone width.** Button rows with no `flex-wrap`, `1fr` columns that can't go below their content
   (`minmax(0, 1fr)` can), and a `<pre>` that never wrapped.

## Guard

`tests/scrolling-lists-never-squash-2026-12-29.test.js`: a new scrolling column list needs the guard line or a
reason in `REVIEWED`. It also checks that every bot tool has a plain name.

## Checked

Real browser, sample account (`/pro/explore`, invented data, every flag on). Classic layout at 360, 390, 768,
1280 and 1440; desktop layout at 1280, 1536 and 1920; nine other layouts at 1440, five at 390; customer page at
390 and 1280. Light theme: main screens at 390 and 1536, settings at 1440. Overlap, clipping and overflow were
measured from the text boxes, then looked at.

## Not checked

A live account with real records, Safari, and part of the click-every-button pass (door-to-door, drawing and
training on a phone; reports, products and job templates on a computer).

## Seen, left alone

The Calendar "today" button is dark on dark while disabled.
