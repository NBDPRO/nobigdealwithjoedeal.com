# Estimates and customers: why they would not link or send, and what changed (2026-12-10)

Branch `claude/estimate-customer-link-1781000016` (base main `535a6aeb2`). Five passes: A1, B1, B2, C1, and a
repair pass (2026-12-11) after three independent reviewers (a replay of the flows, a data-safety read, a gates and
mutation review) tried to break the first four. This note is the record: what the owner reported, what was wrong,
what was decided, what was built per finding id, what was found in review and what happened to each finding, what
was left alone and why, how it was checked, and what could not be checked. Every name, address and number in the
tests and in this note is invented. Nothing was read from or written to production.

## What the owner reported

A solo owner using the iPhone app: "Still have issues with estimates linking to customers, have issues sending
an estimate I just created because it doesn't capture their info or get them linked or something, it seems to
be very buggy."

## What was going wrong (causes found)

1. **"New Estimate" was not new.** The builder kept a pointer to the last saved estimate and the last viewed
   customer. A new estimate for another customer reopened the old estimate, or saved over it, or attached to the
   last customer looked at (NC-01, NC-02, NC-03, NC-05, SAD-01, SAD-02, SP-01, SPV-02). The Draw round trip and
   the autosave draft carried leftovers the same way (NC-11, V-06, V-07, V-08).
2. **The builder never really knew who the estimate was for.** It held a typed name and address and a customer id
   that was sometimes right. The typed email and phone were never put on the customer record, but the server
   sends a signature request only to an email that is on that record, so "send for signature" was refused after
   the owner had typed the email in plain sight (CS-7, SAD-03, SP-04, V-1, V-2, SADV-05, SADV-06). A customer
   that was archived, deleted or not yet loaded in the list looked like "no customer" (CS-1, CS-2, CS-4, SP-13).
3. **Every other place had its own rules.** The Estimates list chip, Assign, Unassign, Duplicate, the job
   templates, the classic builder and the Text button each guessed a customer, or none, in their own way (NC-06,
   NC-07, NC-12, SAD-04, SAD-08, SAD-10, SAD-11, V-01, V-05, V-6, V-7, SP-06).
4. **The messages hid the real reason.** After a refused send the only readable line was the green "Estimate
   saved" toast; the line that said why was 10px and below it. The homeowner link said "Could not create the
   accept link" for every cause, and could be made even when the deal or its page had not reached the server. An
   insurance job whose state could not be read was called "Kentucky", with the Kentucky instructions. The builder
   judged the state by the address typed in the estimate while the server judges by the address saved on the
   customer, so the builder let a send through that the server then refused (SP-08, V-03, V-4, SP-11, SP-12,
   SPV-03, SPV-04, SPV-07).

## The owner's decisions

- **D1.** The app suggests a customer; the owner confirms. It never attaches on its own.
- **D2.** A typed email, phone or address fills a blank on the customer without a question. If the customer has a
  different one, the app asks; the old one is kept as an alternate.
- **D3.** "+ New Estimate" is always a blank estimate.
- **D4.** If there is unsaved work, the app asks. "Start new" keeps the old one as a draft on this device.
- **D5.** The owner and managers can edit, assign, archive and send any estimate. This is a separate PR (it needs
  `firestore.rules` and `functions/`), not in this one.

## Defaults taken without a separate question

1. The Estimates list chip has a third state in plain words; it does not open Assign.
2. Sending for a customer who was deleted is refused with a plain message.
3. Duplicate clears the customer details with the link. After the repair pass that also means the first customer's
   claim details, photos and a name that only repeats them (see "Review findings", F3).
4. Assign carries the customer's email and phone onto the estimate; the customer's name and address win as before.
5. Unassign clears the customer's job value when it came from that estimate (same test archive uses).
6. The classic builder and the job templates use the same suggest-and-confirm card.
7. Assign refuses a signed estimate and one that is out for signature.
8. A co-owner's email typed for a signature request is saved on the customer as an alternate email.
9. Also new: "Keep the one on record" switches the estimate to the customer's value; opening another estimate with
   unsaved work keeps that work as a draft; a kept draft saves as a NEW estimate; kept drafts live on this device
   and are cleared at sign-out; Assign never writes contact details onto a customer.
10. C1: the address typed on an estimate is saved on a customer who has none, only when a signature is requested
    (not on a plain Save), because the server's Kentucky test reads the customer's address.

## What was built, per id

The first four passes, each with its own suite. A1 `estimate-new-is-new-2026-12-10`, B1
`estimate-customer-link-logic` / `-flow` / `-server-2026-12-10`, B2 `estimate-assign-everywhere-2026-12-10`, C1
`estimate-send-messages-2026-12-10`. The shared code is the new `docs/pro/js/estimate-customer-link.js`.

| Step | Ids | What changed |
|---|---|---|
| A1 | NC-01, NC-02, NC-03, NC-05, NC-10, NC-11, CS-3, CS-5, CS-6, SAD-01, SAD-02, SAD-07, SP-01, SP-02, SP-03, SADV-01, SADV-03, SADV-04, SADV-10, V-3, V-06, V-07, V-08, V-09, SPV-02 | Every "new estimate" entry resets the builder and clears the saved-estimate pin; the last-viewed customer counts only while its card is open; unsaved work is asked about and kept as a draft, never mixed into the next estimate; Save again refuses when the stored customer changed since this builder opened it; the Draw round trip returns to the right estimate; the send box, sign link and co-owner inputs reset. |
| A1 | SPV-01 (partly) | The cause that overwrote an older link is gone. Not fixed: an older link still follows the latest upload for the same deal. That is server and Storage code this job may not touch. |
| B1 | NC-04, NC-08, NC-09, CS-1, CS-2, CS-4, CS-7, CS-9, SAD-03, SAD-05, SAD-06, SP-04, SP-05, SP-13, V-1, V-2, V-02, V-10, SPV-05, SADV-05, SADV-06 | The "Attached to" line; the suggest-and-confirm card (pick, search, or create from what was typed); lookup that waits for the list then reads the one record; archived customers found and labelled; typed email and phone filled on the customer before a signature request; co-owner email saved as an alternate; photos step opens the card. |
| B1 | CS-8 (partly) | Name and address shapes are carried; after the repair pass a customer whose only number is under a mobile, second or alternate key is carried too. Not built: a co-owner prefill (no agreed field on the customer). |
| B2 | NC-06, NC-07, NC-12, SAD-04, SAD-08, SAD-10, V-01, V-6, V-7, SADV-02, SADV-08, SADV-09, SPV-06, SP-06, V-04, SADV-07 | One Assign / Unassign for every list; the chip's third state and "Customer archived"; Duplicate starts blank; job templates ask first and can attach after; the classic builder shows the card instead of guessing from part of an address; the Text link checks a typed number when there is no customer; "Showing 100 of n" and email search in the picker; Assign refuses signed and out-for-signature. |
| B2 | SAD-11, V-05 (partly) | The old customer's job value is cleared on Unassign. The equal-amount question on Save as copy was left in B2 and is fixed in the repair pass (F5). A deal sent before Assign while the Close Board is not loaded stays unattached until it is sent again. |
| C1 | SP-12 | The two status lines under Save and Send for Signature are a class (`v2-status`, 13px) instead of a 10px inline style. Every error set on a status line is also an error toast and the line is scrolled into view; places that already toasted (Kentucky, margin floor, signer choice, tier shingle) are not toasted twice. The save toast says "Estimate saved" (it used to say "Firestore"). |
| C1 | SP-11, SPV-04 (partly) | `getDealAcceptLink` stops before asking the server for a link when the deal did not save or its page did not upload, and says which. The server's answer is named in plain words: no permission, deal not found, no connection, too many links, anything else; an already-accepted deal keeps the server's own sentence. Not fixed: the server would still mint a link for an unreadable page; that is `functions/` code. |
| C1 | SP-08, V-03 | An insurance job whose state cannot be read says "We cannot tell which state this job is in" and what to add (not "Kentucky"); the Kentucky contract button shows only for a real Kentucky job; if the signing rules did not load it says that. E-mail signing stays off in all three (fail closed, unchanged). The gate is re-applied as the address is typed. |
| C1 | V-4 (partly) | The builder judges by the address saved on the customer, as the server does, so it no longer lets through what the server then refuses; the message names the saved address as the thing to fix. A customer with no address gets the typed one saved on the record before a signature request, with a toast (an address-only `{ address, updatedAt }` write, proved in the rules run below). A saved address is never overwritten. An address typed in Kentucky still holds an insurance job back even when the saved one is not Kentucky. Not built: offering "Update the customer's address to this one?" (open question 3). |
| C1 | SPV-03 | Send to homeowner and Sign on this phone, refused because the estimate is out for signature, say what to do instead ("Use Send for Signature to send the signing request again"). The Save button keeps "Save again won't change it". |
| C1 | SPV-07 (partly) | Email on a Close Board deal with no customer goes straight to the mail app with "This deal has no customer, so it cannot be sent from the app. Opening your mail app." Not changed: the "email not on file" answer keeps today's toast, because `nbd-comms.js` is a start-up file. |

## Review findings and what happened to each (repair pass, 2026-12-11)

Three reviewers read the branch cold. Each finding was reproduced first; a real one got a failing test, then the
smallest fix, then a commit. A finding that did not hold is refuted below with the evidence.

**Fixed, each with a test that failed first**

| Id | Finding | Fix |
|---|---|---|
| F1, SK-02 | A second tap on Save, or on Send for Signature, before the first finished made a second estimate (three taps made three, and three writes to the customer). | Save joins the one already running and returns its estimate; the button reads "Saving…" and is off at once; Send for Signature is busy before the margin question and the signing tab. |
| F2 | A double tap on Save landed on the customer card's first row and picked it. | For half a second after the card opens a finger's tap only looks; a click made by code is not held back. |
| F9 | The second tap of a double tap on a card row opened the estimate preview behind the card. | For half a second after a finger closes the card, a finger's click goes nowhere. |
| F3, DS-1 | Duplicate kept the first customer's claim details and photos, and a name that only repeated them. | `blankDetails` clears them; used by Duplicate. |
| DS-2 | Unassign left the first customer's name, address, claim and photos on the estimate. | Same `blankDetails` for Unassign. |
| DS-3 | Assign wrote the owner and address only for customers this page had loaded; an archived, name-only or address-less customer left the old ones. | `carryDetails` takes them from the customer the card picked and diffs against the stored estimate, so one `updateDoc` with only what changed. |
| DS-4 | Moving or unassigning an estimate whose homeowner link was already sent left the link on the first customer without a word; Unassign left the customer on the open deal. | A plain question first; the open deal follows the new customer, or is cleared on Unassign. |
| F5 (SAD-11) | A new estimate at the same amount as the customer's job value asked "Use this new estimate's $9,400 instead?" while it was already $9,400. | No question when the amounts are equal; the pointer still moves. One condition in `_saveEstimate` (23 bytes in the start-up file). The same wording in `_assignEstimateToLead` is left. |
| F6, CS-8 | A customer whose only number is under mobile, second or alternate came through with a blank phone. | `phoneOf` reads the main number, then those, the same keys the call and label matching already use. The raw aliases the reviewer named (`emailAddress`, `phoneNumber`, `mobile`) are refuted below. |
| F7 | A send stopped by the save (out for signature, signed, moved, changed elsewhere) showed the reason on the save line and a toast, but the line under Send said only "The estimate did not save". | That line carries the same reason plus "Nothing was sent." with no second, vaguer toast. A save with no named reason keeps the old line. |
| DS-6 | A customer picked on the card filled the deductible (which moves the deposit) without a word. | The "Attached to ..." toast adds "Deductible set to $N from the customer record." when it did; one the rep already had is kept and not mentioned. |
| SK-03 | The Draw trip flag in memory never expired and ignored who was signed in. | It carries the user and the time and is held to the same two hours as the saved ticket. |
| SK-08 | If the builder closed while the card was open and "New customer" was tapped, the customer was made and nobody was told. | One line says the customer was added and is not on this estimate. |
| SK-09 | The inline-style ratchet ceiling was left above what the branch removed. | `docs/pro/js` lowered 2076 to 2074. The dashboard ceiling had one spare before this branch and is unchanged. |
| SK-04 | Eight mutants survived every suite: the Draw ticket's two-hour limit and owner check, a second open while the question is up, an untouched call-brief estimate counting as unsaved work, a kept draft opened by a stranger, Esc closing the builder with the card, the Tab trap, an unescaped message on the job-templates success screen. | An assertion for each; every mutant re-applied and killed. |
| SK-01, F10 | This note was missing and four of its sentences were wrong. | Written here. |

**Not fixed, with reasons**

- **F4.** After "New customer" on the card, the app's older "Possible duplicate" prompt can still appear once. Real but
  low: nothing is lost, and the prompt is also the app's name-based duplicate guard, which the card does not
  cover. Any fix needs a change to `_saveLead` or `lead-dedup.js`, both start-up files. See open question 7.
- **DS-5.** A co-owner email typed for a signature request is saved on the customer without asking. This is the
  default taken (item 8 above): the rep typed it himself, it is saved only as an alternate, and a toast says so.
- **F8.** A reopened estimate's stored email, typed over, asks "Save on the customer?". Deliberate: an untouched
  stored email is asked about, never written silently, because it may be left over from another customer.
- **DS-7.** Only inconsistent records are affected; not changed.
- **DS-8.** `sessionStorage` is per tab and the ticket is checked against the user; a change to `nbd-auth.js` (start-up)
  is not justified.
- **F6, the raw aliases.** `emailAddress`, `phoneNumber` and `mobile` are never stored: the CSV importer
  (`data-import.js`) maps them to `phone` and `email` on the way in, and no writer anywhere stores them. A
  co-owner prefill still needs an agreed field.
- **SK-08b.** A permission-denied read of a customer is "could not be loaded", not "deleted". Calling it deleted
  would block a send for a customer who exists.
- **SK-06, SK-07, SK-10.** Reported only: merge-order hazards with other branches; the boot headroom; one
  sms-outbox timing test that is slow on a busy machine.
- **Parked or D5, as before:** SP-07, SP-09, CS-10, CS-11; V-11, V-5, SAD-09, SP-10.

## Parked or not fixed, and why

- **SP-07, CS-10, CS-11.** Parked by the owner.
- **SP-09.** `docs/pro/js/nbd-doc-viewer.js` belongs to another PR.
- **V-11, V-5, SAD-09, SP-10.** These are D5 (anyone with the right role can edit, assign, archive and send any
  estimate): a separate PR, because it needs `firestore.rules` and `functions/`.
- **Needs server code this job may not touch:** the older-link-follows-the-latest-upload part of SPV-01; the server
  minting a link for an unreadable page (SPV-04); the server rule "a signature email must be on the customer
  record" stays as it is. The reviewers also read that the server binds the customer into the accept link when it
  is made, from code this job may not touch; the client now asks before moving an estimate whose link was sent.
- **Needs a start-up file** (the boot budget was not raised): the "email not on file" text in `nbd-comms.js`
  (SPV-07). The Save as copy question (SAD-11) fit in 23 bytes and was fixed.
- **Offline.** A write to the customer never settles without signal; `applyContact` gives up after 8 seconds and
  the queued write may land later. The older "Save hangs at Saving..." when offline is not fixed here.

## How it was checked

- **New suites** (each failing first, then green, registered in the node bucket of `tests/ci-manifest.json`): A1,
  B1 and B2 as listed above; C1 `estimate-send-messages-2026-12-10.test.js` loads the real builder, the real link
  module and the real `close-board.js` in a `vm` with a fake Firestore, and uses the server's own Kentucky
  classifier (`functions/ky-insurance-law.js`) as the fake server. The repair pass added its tests to those suites
  (none of them holds more than five source pins).
- **Rules proof.** `tests/firestore-rules.test.js` runs in the Firestore emulator against today's unchanged
  `firestore.rules`, including the customer write-back with `altEmails`, an address-only `{ address, updatedAt }`
  write and the Assign / Unassign / Duplicate writes (sections 66 and 67). The builders of B1 and B2 ran it. The
  repair pass added the new key sets (claim, photos and name cleared; the card's customer put on an estimate;
  Unassign clearing the open deal's customer) and ran the whole file once more on a private emulator: it passed,
  66 with 31 checks and 67 with 43, no failures.
- **Existing tests that were edited** (so a reviewer can read the diffs; each was moved or tightened, none dropped without a check that replaces it):
  `tests/estimate-hub-controls.test.js` and `tests/smoke/dashboard.test.js` (the pins on where
  `_assignEstimateToLead` is called: Assign now goes through the customer card, so the one guarded call site
  moved from `estimate-crm-ops.js` to `estimate-customer-link.js`, with the same "guarded with `typeof`, never
  straight off the registry" rule, and a behaviour check for the customer page's shape);
  `tests/tenant-branding-by-company-2026-10-05.test.js` (the pinned `maps-routing.js` cache-bust, 11 to 12);
  `tests/estimate-send-track-2026-10-03.test.js` and `tests/failopen-destructive-false-success-2026-09-18.test.js`
  (their harness now has Storage: a link is made only after the deal's page reached Storage, and a signed-in rep
  always has it; no assertion changed); `tests/estimate-save-again-2026-11-14.test.js` (the harness can record a
  question; new equal-amount cases); `tests/inline-style-ratchet-2026-10-01.test.js` (the ceiling, lowered);
  `tests/firestore-rules.test.js` (sections 66 and 67 added; the repair pass extended 67). Inside this branch's own
  suites, a few assertions written in B2, A1 and C1 were changed on purpose by the repair pass because the
  behaviour changed: Assign now writes the card's customer's name and address (it used to leave them), Unassign now
  clears the open deal's customer (it used to leave the deal alone), the line under Send carries the named reason
  plus "Nothing was sent." (two pins, in the send-messages and new-is-new suites).
- **Mutation pass.** The reviewers applied 60 one-line mutants to the new code; eight survived, and each is now
  killed (see SK-04).
- **Real browser at phone width** (390 by 844, touch, the sample account at `/pro/explore` served by
  `tests/lib/demo-hosting-server.js`): the Save line (13px, no inline font size, one "Estimate saved" toast); the two
  out-for-signature refusals and the Save button's own sentence; the signing note for no state, an Ohio address
  typed, a Kentucky address typed, and a saved address with no state; the homeowner link control and its failure
  sentences; the Close Board email for a deal with no customer. The repair pass looked again at the customer card,
  a double tap, Duplicate and Unassign. No page errors.
- **Gates.** The numbers are in the "Gates, final run" section at the end of this note.

## What could NOT be checked

- Nothing ran on a real iPhone. The browser pass is a phone-sized desktop browser with touch, not iOS Safari (no
  safe-area insets, no native share sheet, no real keyboard). The half-second tap guards are judged by the
  event's `isTrusted` flag and a fake timer in tests; only a real finger on a real phone shows whether half a
  second feels right.
- Nothing ran against production or against real customer data. The sample account has no server: its Firestore,
  Storage and callable answers are in the page.
- No real signal was lost. "The deal did not save" and "the page did not upload" were provoked by taking the
  page's own `_db` and `_storage` away; the server's answers (no permission, no connection, too many links) were
  thrown from a wrapped callable. A real flaky connection, a real e-mail being sent, a real Storage rule refusing
  an upload and a real `createDealAcceptToken` run were not exercised.
- The out-for-signature state in the browser was set by writing `signatureStatus: 'sent'` into the sample account's
  estimate, not by a real signature request.
- The Close Board email was checked up to the call into `NBDComms.sendEmail` (the arguments and the toast); the
  mail app hand-off itself does nothing in a headless browser.

## Things seen on the way, not changed

- A retry of Send to homeowner that fails leaves the previous link box on screen; the line says it failed.
- Two tests pin source text of `_prepareDealLink` (the literal `await save()`), and `tests/pwa-confirm-guard` wants
  `window.nbdConfirm || function(m){...confirm(m)}` on one line; new code in the builder has to keep both shapes.
- `scripts/run-test-manifest.js --check` warns that the suite-count floors are stale (they were already, on main:
  the node floor is 1283 and the bucket holds 1317). It is a warning, not a failure; set the line it prints when
  this lands.

## Questions still open for the owner

1. Kept drafts are per device and cleared at sign-out. Good enough, or should they follow you across devices (that
   needs a rules change in a later PR)?
2. A kept draft made from a saved estimate saves as a NEW estimate when reopened. OK?
3. Kentucky: when the customer's saved address has no state but the typed one does, should the app offer "Update the
   customer's address to this one?" Today it only says what to fix.
4. "Keep the one on record" changes the estimate's email or phone to the customer's. OK, or should the estimate be
   allowed to keep a different one (it then cannot be used for signing)?
5. Should a co-owner's name and email live on the customer so they prefill next time?
6. While an estimate is out for signature, should the owner still be able to text the compare-and-accept link, or
   only the signing link? Today the homeowner link is refused with a clear sentence.
7. After "New customer" on the card, should the older "Possible duplicate" prompt be skipped for that one save
   (needs a small change in a start-up file), or kept as the name-based safety net it also is?
8. A co-owner's email typed for a signature request is saved on the customer as a second email without asking
   (default 8). Fine, or ask first?

## Gates, final run (repair pass, 2026-12-11)

Run on the final tree (branch head `1dd345757`, code unchanged since; the vault note and INDEX link are the only
later edits), one heavy suite at a time.

| Gate | Result |
| --- | --- |
| `node scripts/check-js-syntax.js` | pass, 2903 files parsed cleanly |
| `node scripts/check-inline-html-scripts.js` | pass, 0 scripts across 356 files |
| `node tests/smoke.test.js` | 4449 passed, 0 failed |
| `node scripts/run-test-manifest.js --bucket node` | 1316 of 1317 passed (452 s). The one failure is `coach-4-screens-2026-11-30` ("the card counts it this week"); it is red on main too and has nothing to do with estimates |
| `node scripts/check-vault-index.js` | pass, every note reachable from INDEX.md, one handoff list, one current-handoff pointer |
| `asset-version-consistency-2026-11-14` | 10 passed, 0 failed (`script-loader.js?v=288` in both places) |
| `inline-style-ratchet-2026-10-01` | 5 passed, 0 failed |
| `source-pin-ratchet` | 6 passed, 0 failed |
| `node scripts/run-test-manifest.js --check` | exit 0, every suite classified (1485 on disk). It prints a stale-floor WARNING (see below) |
| Boot measurement (`minify-shipped.js --install`, then `measure-boot.js`) | dashboard 2,685,701 bytes against the 2,685,952 ceiling (251 spare, the ceiling was not raised); customer page 1,416,327 against 1,418,240; blocking 88,441 against 90,112 and 15,779 against 16,384; `dashboard-boot-budget-2026-10-03` 36 passed, 0 failed |
| Firestore rules, whole `tests/firestore-rules.test.js` on a private emulator | passed (sections 66 and 67: 31 and 43 checks, 0 failed) |
| Real browser, phone width, sample account | estimates list 18 passed (Assign, Duplicate, Unassign, the ghost tap), double tap on Save 4 passed, Send paths 19 passed, slow network with double taps 10 passed; no page errors in any |

Asset versions after the repair pass: `script-loader.js?v=288`, `dashboard-bootstrap.module.js?v=52` (the only file
bumped by the repair pass), `estimate-v2-ui.js?v=50`, `estimate-customer-link.js?v=1`, `estimate-crm-ops.js?v=4`,
`close-board.js?v=19`, `job-templates-ui.js?v=20`, `dashboard-widgets.js?v=14`, `estimate-send.css?v=4`.

**Stale floor, not touched.** `run-test-manifest.js --check` warns that the suite-count floor (1451) is below what is
on disk (1485). Main already had 1479 on disk, so the floor was stale before this branch; this branch adds six suites.
The floor is a one-line number in `scripts/run-test-manifest.js` that every merge makes staler, so it was left for
whoever merges (set it to what the warning prints at that time).
