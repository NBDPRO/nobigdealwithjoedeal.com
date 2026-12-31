# Documents and signing: five upgrades (2026-12-26)

Joe asked what is worth improving in the document system, then picked all five items on the list
("Why don't we do all five?", Dec 26). Two signature-loss bugs found on the way went first, in #3712.
Board job J-077. Every customer in the tests is made up.

## What each one changes

| # | Change | Where |
|---|---|---|
| 2 | The estimate contract opens at reading size on a phone and is signed there. The printed pages are one tap away and are still what is signed and stored. | `esign-reading.js`, `esign-sign.js`, `estimate-esign-pdf.js`, `esign-envelope.js` |
| 1 | After the homeowner signs, the company signs its own box on the same document. | `company-sign.js`, `countersignDocument` in `functions/remote-signing.js` |
| 3 | A change order, invoice or payment agreement previews on the rep's phone as the customer sees it. | `nbd-doc-viewer.js` loads `doc-phone-layout-letterhead.js` |
| 4 | A document's row says what its signing link is doing, and can turn it off. | `customer-documents.js`, `customer-doc-open.js`, `cancelSignRequest` |
| 5 | Box guessing on an uploaded form reads drawn lines and leaves the company's lines alone. | `esign-autodetect.js`, `esign-setup.js` |

They go up as three drafts: 2, then 1 with 3 and 4 (the same files), then 5.

## Rules that must hold

- The company's signature is drawn each time, for one document. It is never stored, offered again or applied
  automatically (Joe). Only the owner's login signs under the name the contracts print; anyone else signs under their own.
  (2026-12-30: with flag `savedSignature`, off, a person can save their own and stamp one paper at a time after their
  own face, fingerprint or PIN check: [SAVED-SIGNATURE-2026-12-30](SAVED-SIGNATURE-2026-12-30.md).)
- `countersignDocument` changes nothing outside the company's box, keeps the homeowner's signed copy beside the new one,
  and refuses when the stored copy is not the one the homeowner signed.
- Cancelling a link keeps its record. A signature that lands first is never cancelled.
- The reading view is drawn from the same calls that draw the PDF, so the words and their order cannot drift apart. If the
  reading data is missing or does not carry every signature box, the printed pages show, as before.

## Box guessing, measured

Scored on blank forms from real roofing paperwork (kept out of the repo). Each set was scored once before the code was
changed for it, which is the honest number for a form the code has never seen.

| Set | Places to sign | Old: right / stray | New, first sight: right / stray | New, after fixing: right / stray |
|---|---|---|---|---|
| 1 (8 forms) | 55 | 23 / 87 | 29 / 2 | 45 / 0 |
| 2 (9 forms) | 51 | 31 / 209 | 34 / 12 | 48 / 0 |
| 3 (5 forms) | 22 | 11 / 94 | 8 / 6 | 22 / 0 |
| All | 128 | 65 / 390 | 71 / 20 | 115 / 0 |

So on a form it has never seen, expect it to find a bit over half of the places and to put almost nothing in the wrong
one; the old version found half and buried them in stray boxes. "Right" means the right place, the right kind and the
right person: a box for the company's line given to the homeowner counts as wrong. The rep still checks every box. Ten of
the thirteen still missed are tiny initials blanks inside NBD's own agreement. A pure scan has no text to read, so its
boxes are placed by hand.

## Left alone on purpose

Link making, the signing record, the send panel and the signing platform itself. A paid service would add a monthly bill
for what the app already does.
