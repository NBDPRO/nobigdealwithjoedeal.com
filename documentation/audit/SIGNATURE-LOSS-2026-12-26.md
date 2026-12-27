# Signatures that could be lost (2026-12-26)

Found while testing the document and signing system end to end on a local copy with a made-up customer.

## 1. A saved document, opened again, threw the signature away

Customer page, Files, View on an unsigned contract. The pads worked and both people could sign, but the viewer had been
opened with nothing behind Save (`customer-documents.js` `viewGeneratedDoc`): "No save handler wired for this document".
Nothing was stored and the row stayed `draft`. There was also no Send for Signature on a reopened document.

A signed document had the same live pad for whoever had not signed (the company, after a signing link). Ink there was
thrown away too, and Download PDF and Print stopped with "Required signatures missing: rep".

Now: `NBDDocGen.storedDocHooks()` gives a reopened, unsigned document the same save, consent and send as a new one, on
the same record. A save that could not reach Storage is not stamped signed; Save tries again with what was drawn. A
signed document opens with no live pad, so it prints and downloads.

## 2. A phone turned after the page opened cut the signature off, or saved it blank

`signature-widget.js` sized its drawing surface once, at load (358px wide upright, 716px turned). After a turn the ink no
longer followed the finger and everything past the old width was missing from the picture. A signature drawn in the right
half was saved blank, as signed. The pad now re-fits and keeps the ink, and a pad with no ink on it is not a signature.
Documents already sent load the pad from the site, so open links get the fix too.

The PDF signing page (`esign-sign.js`: estimate contracts and uploaded PDFs) had the same fault when the phone was turned
with the signature sheet open. Fixed the same way.

## 3. A false warning after an in-person signing

Sign in person, Save, then Download PDF: the signed copy was filed a second time over the locked one. That failed, and the
failure told the rep to give the homeowner a new Notice of Cancellation and flagged the customer (`cancelPacketStale`).
One signed copy is filed per document now.

## 4. A copy signed by a link was not locked in Storage

An in-person signing tags the stored file `signed: 'true'`, and `storage.rules` then refuses any overwrite. A copy signed
by a link had no tag, so the rep's page, still open on the same document, could save an in-person copy over it. The
SHA-256 on the row would have shown the change; the signed copy itself would be gone. `submitSignature` now sets the tag on
the signed copy and on the original kept beside it. Copies signed by a link before this have no tag.

## How to look for it in real records

- 1: nothing was written, so there is no trace beyond a document still in `draft` or `sent` that somebody remembers signing.
- 2: signed documents whose signature picture is empty or stops at its right edge (`documents/{uid}/{leadId}/*.html`,
  `leads/{id}/signatures/{role}`). Not checked: it needs a read of production.
- 3: leads with `cancelPacketStale: true` whose signed contract carries the signing day's own cancel-by date.

Tests: `tests/signature-kept-2026-12-26.test.js`, `tests/e2e/phone-inperson-sign.spec.js`.
