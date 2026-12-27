# Item photos on products and templates (J-079, 2026-12-26)

Joe asked for "item photos inside products and templates in the CRM as well", then "stock photos
of every item". This is the screens and the way in. **No supplier picture is in this repo, and
none ever goes in it.** Everything sits behind `supplierPricing` (off by default).

Photo storage came with [LIVE-SUPPLIER-PRICING-PHOTOS-2026-11-18](LIVE-SUPPLIER-PRICING-PHOTOS-2026-11-18.md)
and is reused as it is: private to one company, written only by the server, re-encoded, at most
640 px, read with `getBlob`, never a public link. No rule changed.

## Where a picture shows

| Screen | What is there |
|---|---|
| Product library: cards, list and drawer | The photo (as before), or a drawing of that kind of item in place of one plain box |
| Estimate builder, item picker | A square beside every item |
| Job templates, template cards | Up to four of the template's materials |
| Job templates, build screen and editor | A square beside every line |

"Templates" was read as the job templates and their lines. Document templates (contracts, letters)
hold no items, so nothing was added there.

An item with no photo shows a drawing made for this app (about 50 kinds, `ART` in `item-photos.js`),
so no spot is ever empty. A line finds its photo through the company's own code link. Where that is
left blank because several brands would fit, `PICTURE_OF` names a product of the same kind, for the
picture only and never for a price.

## Adding photos

- **One at a time**: the product's Stores & prices sheet, as before. A large phone photo is now made
  smaller on the device before it is sent.
- **Many at once**: "Add photos" in the product library, owner and admins. Each file is matched by
  its name: item number, maker's number, barcode or product id, then the product's exact name. Only
  a sure match is ticked. A guess, a tie and a product that already has a photo wait for a person.
  Nothing is saved until Save is pressed, and it can be stopped.
- The server's limit went from 20 to 1,000 photos an hour per person, so a whole library fits.

## Not built: photos on customer estimates

Joe decided on 2026-11-18: "Inside the CRM only, never on a customer document".
`tests/price-ledger-photos-2026-11.test.js` guards it. Changing it is his call, and it needs a
source that allows customer use, which neither supplier site below gives.

## Where photos may come from (terms read 2026-12-26)

| Source | What its terms say | Use here |
|---|---|---|
| QXO site | No automated copying of the site, no copying of its content; a spoken OK does not change the terms | Joe confirmed he has written permission (his word, 2026-12-26 9:09 PM ET; the letter itself is not on file here). Read at a normal pace from public pages, one main photo per item |
| ABC Supply site | No automated or manual copying without prior written consent | Same written permission, same time. Its public site has no item pages: they sit behind a customer sign-in, so nothing was taken |
| TAMKO contractor gallery | Contractors may use pictures to promote TAMKO products, after registering and accepting terms | Joe's own step; his company only |
| GAF, IKO, Owens Corning, CertainTeed, Oatey, SRS | Written permission needed | No |
| Home Depot | Terms could not be read | No |
| Unsplash, CC0 | Free to use, no credit needed | Yes, for plain parts |
| Pexels, Pixabay | Free, with limits on brands and on passing a picture on unchanged | Case by case |
| Joe's own phone photos | His | Yes, best for parts he stocks |

A supplier's picture goes only into the account of the company that has the OK, never a library
other companies see.

## Still owed

- A copy of the written permission for the file.
- Labor, permits, dump fees and the like keep a drawing: there is no product to photograph.

## Loaded and live (2026-12-27)

- #3731 is live. With Joe's yes, 301 photos went into his company's account only (137 library products,
  164 from the supplier price file), all still there after a reload. Prices, names and costs unchanged.
- 290 of the 591 products have none: Roofivent, SRS and ABC-only items have no source he may use, and
  labor has nothing to photograph.
- Two things seen live and fixed right after: the "Add photos" button was missing when the page opened
  straight on Products, and a first read that came too early left Job Templates on drawings until the
  next load. Eight more template parts (synthetic underlayment, high-temp ice shield, gutter apron and
  the like) borrow a picture of the same kind of part: 293 of 499 material lines, from 260.

## Files

`docs/pro/js/item-photos.js`, `docs/pro/js/item-photos-bulk.js`, `docs/pro/css/item-photos.css`,
small changes in `price-ledger.js`, `product-catalog.js`, `dark-features.js` and
`functions/price-ledger.js`. Test: `tests/item-photos-2026-12-26.test.js`.

The squares are added after a screen draws, so `job-templates-ui.js` and `estimate-v2-ui.js`, which
several open drafts edit, are not touched.
