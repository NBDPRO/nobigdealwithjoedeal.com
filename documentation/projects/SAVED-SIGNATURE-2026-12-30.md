# Saved signature and initials (flag `savedSignature`), 2026-12-30

A person saves their own signature and initials once, in Settings, Profile. After that they open a paper the homeowner has
signed, read it, and stamp their signature with one tap. Ships dark, per person. Joe OK'd the draft on Dec 30, 2026
(Jobs board J-131; Lincoln's questions are filed under J-130).

## What a user sees

- **Settings, Profile, "Your signature and initials":** two boxes. Draw, Clear, Undo, Save. Later: Show it, Replace, Remove.
- **A paper that waits for the company's signature:** the button in the open paper reads "Stamp my signature" in place of
  "Sign your side". The phone or computer asks for a face, a fingerprint or the device PIN, and the paper is signed.
- Every save and removal puts a line on the bell and in `audit_log`.
- **On any other paper sent by link, once the homeowner has signed:** the company's signature is drawn as before, and Save
  asks for the same check (Joe, Dec 30: "Add the check"). The first one sets the check up on the spot.
- The homeowner's signing does not change.
- With the switch off nothing changes at all.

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

## Nobody gets locked out

- **New phone:** only a passkey that the phone's own account keeps is accepted (iCloud Keychain, Google Password Manager). It
  comes back when its owner signs in to that account.
- **A computer with no face or fingerprint check:** the browser shows a code to scan, and the phone answers. A key that one computer
  keeps to itself is refused, because it would be lost with it.
- **Phone and account both gone:** Settings, Profile, "Start over". It needs a sign-in from the last 10 minutes and starts a day's
  wait; nothing is cleared yet. After the day, another fresh sign-in and "Finish starting over" clear the saved signature and the
  key, and a new phone sets them up. Not finished within a week, it has to be started again. Using the old key once stops it.
- **Meanwhile:** sign in person, or on paper and upload it. An admin can also turn the switch off for that person.

## Which papers

These lines are about the saved picture. A drawn signature goes on any paper, as before, with the check.


`SAVED_PAPERS` in `functions/signer-stamp.js`: the homeowner's Roof Condition Report and the Material & Color Selection.
Every other paper is drawn, whatever is added later, until Lincoln or the attorney clears its type. The Certificate of
Completion is off because it says the warranty is active.

## What it does not do

- Contracts, change orders, payment papers, work authorizations, lien waivers, notices, warranty and claim papers.
- Signing in person on the rep's phone, and a paper the homeowner has not signed. The browser makes that copy, so the server
  has nothing to hold a check against.
- A PDF made outside NBD Pro. See below.
- Initials: no paper made here has a line for the company's initials yet.
- `nobigdeal-pro.web.app`: a passkey belongs to nobigdealwithjoedeal.com, so with the switch on the company signs there.

## Known limits

- A signed paper shows its signature to anyone who can open it. A picture copied from one can't be sent back on a paper signed by
  link, because drawn ones ask for the check too. In-person signing is still open to it (see above).
- The nightly backup (`functions/firestore-backup.js`) copies every collection and is kept for 30 days, so a saved signature can
  stay in backups for about 30 days after it is removed or the account is erased.
- Whoever signs in first after the switch goes on sets the check up, so its owner should do it the same day.
- A bot that also knows the password could start over and wait out the day. `audit_log` keeps a line no browser can delete for
  each save, removal and start-over, and a signed paper records how old the key was (`keyMadeAtMs`).
- A password manager that holds the passkey and is open in a bot's browser could answer the check. Keep it on the phone.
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

## Lincoln's answer (Dec 30, 2:20 PM ET)

The two papers above are OK for the design. Invoices and supplements stay off. Contracts, change orders, liens, notices and the
Certificate of Completion are on hold for Ohio counsel. Never an automatic stamp, a bulk stamp, or one put on by an assistant.
Lincoln rechecks storage and who can sign once the draft PR exists.

Recheck of draft PR #3937 (Dec 31): FIX, one line. The words under "Lost your phone?" said the signature clears by itself after a
day; it takes a second tap. Fixed, with the lines around it. The backup limit above and a rules test were asked for and are in.

## Switching it on

1. Lincoln's recheck of the draft PR.
2. Set `savedSignature: true` on `feature_flags/{uid}` for one person (Joe's word first).
3. The same day, that person saves their own signature in Settings on the phone they carry. Nobody does it for them.

Tests: `tests/saved-signature-2026-12-30.test.js`.
