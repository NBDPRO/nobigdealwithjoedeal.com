# Saved signature and initials (flag `savedSignature`), 2026-12-30

A person saves their own signature and initials once, in Settings, Profile. After that they open a paper the homeowner has
signed, read it, and stamp their signature with one tap. Ships dark, per person. Joe OK'd the draft on Dec 30, 2026
(Jobs board J-131; Lincoln's questions are filed under J-130).

## What a user sees

- **Settings, Profile, "Your signature and initials":** two boxes. Draw, Clear, Undo, Save. Later: Show it, Replace, Remove.
- **A paper that waits for the company's signature:** the button in the open paper reads "Stamp my signature" in place of
  "Sign your side". The phone or computer asks for a face, a fingerprint or the device PIN, and the paper is signed.
- Every save and removal puts a line on the bell and in `audit_log`.
- With the switch off, or on a paper that is not on the list, nothing changes: the signature is drawn as before.

## Why it was drawn each time before

`DOCUMENTS-SIGNING-UPGRADES-2026-12-26.md` says a signature is "never stored, offered again or applied automatically". The
reason that matters is that a signature has to be the signer's own act on that paper. It still is here: nothing is stamped
without the person's own check, made for that one paper.

## The rules it keeps

| Rule | How |
| --- | --- |
| Only the person | Every save after the first, every look and every stamp needs a passkey check with the person verified (`functions/passkey-check.js`). Being signed in is not enough: an assistant may work here on the owner's login. A bot's API key has no way in. |
| One paper at a time | The check is bound to one document and to the digest of the page on screen, is used once, and lasts two minutes. |
| What they saw is what they sign | The server compares that digest with the stored copy. A paper that changed is refused. |
| Only their company's box | `countersignDocument` does the signing, with every check a drawn signature gets. The homeowner's copy is kept and everything outside the box is carried over byte for byte. |
| Nobody sees the picture | `signer_stamps/{uid}` is closed to every client in `firestore.rules`, is in no export or log, and is erased with the account. |
| A record | `companySignature` on the paper: who, when, from where, both digests, and `method: 'saved'`, `check: 'passkey'`, `keyMadeAtMs`, `preparedByUid`. |

## Which papers

`SAVED_PAPERS` in `functions/signer-stamp.js`: the homeowner's Roof Condition Report and the Material & Color Selection.
Every other paper is drawn, whatever is added later, until Lincoln or the attorney clears its type. The Certificate of
Completion is off because it says the warranty is active.

## What it does not do

- Contracts, change orders, payment papers, work authorizations, lien waivers, notices, warranty and claim papers.
- Signing in person on the rep's phone, and a paper the homeowner has not signed.
- A PDF made outside NBD Pro. See below.
- Initials: no paper made here has a line for the company's initials yet.
- `nobigdeal-pro.web.app`: a passkey belongs to nobigdealwithjoedeal.com. Drawing works there.

## Known limits

- The check guards the saved picture and the stamp, not the drawing pad. Somebody holding the login can open a paper that is
  already signed, copy the signature out of it and send it as a "drawn" one, on any paper that takes one. That is true of
  every signed paper today, with or without this feature. Closing it means asking for the check on drawn signatures too.
- They can also remove the saved one and set up another with a key of their own, a software one included. `audit_log` keeps a
  line for every save and removal that no browser can delete, and a stamped paper records how old the key was
  (`keyMadeAtMs`). Removing asks for no check on purpose: a lost phone must not lock its owner out.
- The phone's prompt can't name the paper: passkeys show the site only. The paper itself is on the screen behind it.
- The paper's type is the one its row was saved with. A paper is locked once the homeowner signs, but whoever made it chose
  its type.
- In-person signing (2026-10-03) keeps each signer's drawn picture on the customer's record, where the company can read it.
  Not changed here.

## Part 2, not built: a PDF from outside

`functions/esign-stamp.js` already places a signature, initials, a date and text on the pages of an uploaded PDF, and the
page where fields are placed exists (`esign-setup.js`). What is missing: an envelope the company signs alone (today every
envelope is for a homeowner), the same check bound to the PDF's digest, and a rule for what may be stamped, since the server
can't tell a supplement from a contract in an uploaded file.

## Switching it on

1. Lincoln's answer on the papers.
2. Set `savedSignature: true` on `feature_flags/{uid}` for one person (Joe's word first).
3. That person saves their own signature in Settings on the phone they carry. Nobody does it for them.

Tests: `tests/saved-signature-2026-12-30.test.js`.
