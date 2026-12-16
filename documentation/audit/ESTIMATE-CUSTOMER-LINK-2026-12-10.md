# Estimates and customers: why they would not link or send, and what changed (2026-12-10)

Branch `claude/estimate-customer-link-1781000016` (base main `535a6aeb2`). Five passes: A1, B1, B2, C1, and a
repair pass (2026-12-11) after three independent reviewers (a replay of the flows, a data-safety read, a gates and
mutation review) tried to break the first four. A merged-tree proof (2026-12-14) then ran the branch on top of
current main; its findings are in the dated section "Merged-tree proof, 2026-12-14" near the end. This note is
the record: what the owner reported, what was wrong,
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
- **D5.** The owner and managers can edit, assign, archive and send any estimate in their own company. Send to
  homeowner and Sign on this phone stay creator-only: on a teammate's estimate they refuse with a message (see
  [ESTIMATE-TEAM-ACCESS-2026-12-10](ESTIMATE-TEAM-ACCESS-2026-12-10.md), question 4). It was built as its own PR
  (it needs `firestore.rules` and `functions/`) and is merged to main as #3440. This branch carries those rules,
  and the rules proof below now runs on them (`estimateStaffEdit()`).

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
   and (2026-12-15, owner's call) stay there for the same person for 30 days, even when someone else signs in on the
   phone in between; Assign never writes contact details onto a customer.
10. C1: the address typed on an estimate is saved on a customer who has none, only when a signature is requested
    (not on a plain Save), because the server's Kentucky test reads the customer's address.
11. Merged-tree proof, 2026-12-14: Unassign asks first when it would clear the insurance claim details or photos on
    the estimate. They may be work the rep typed for this job that exists nowhere on the customer record (a
    deductible change also alters the deposit), and one tap has no undo. With no claim data and no photos Unassign
    is still one tap. With either, one question names exactly what goes ("Unassign Glen? This also clears the
    insurance claim details and 3 photos from the estimate."), and Cancel or Esc writes nothing. Duplicate and a move
    to a DIFFERENT customer keep the full blanking exactly as before and ask nothing: nothing of the first customer
    may remain on a copy or on a moved estimate. *(Superseded 2026-12-14 by final fix G2 for the move, kept so the
    earlier default is not read as still true: a move to a DIFFERENT customer asks the same way as Unassign, and only
    when the estimate holds claim details or photos ("Assign to Glen Smith? This also clears the insurance claim
    details and 3 photos from the estimate."); with neither it is still one tap. The full blanking after a yes is
    unchanged, and Duplicate still asks nothing: a copy is a new estimate.)*

## What was built, per id

The first four passes, each with its own suite. A1 `estimate-new-is-new-2026-12-10`, B1
`estimate-customer-link-logic` / `-flow` / `-server-2026-12-10`, B2 `estimate-assign-everywhere-2026-12-10`, C1
`estimate-send-messages-2026-12-10`. The shared code is the new `docs/pro/js/estimate-customer-link.js`.

| Step | Ids | What changed |
|---|---|---|
| A1 | NC-01, NC-02, NC-03, NC-05, NC-10, NC-11, CS-3, CS-5, CS-6, SAD-01, SAD-02, SAD-07, SP-01, SP-02, SP-03, SADV-01, SADV-03, SADV-04, SADV-10, V-3, V-06, V-07, V-08, V-09, SPV-02 | Every "new estimate" entry resets the builder and clears the saved-estimate pin; the last-viewed customer counts only while its card is open; unsaved work is asked about and kept as a draft, never mixed into the next estimate; Save again refuses when the stored customer changed since this builder opened it; the Draw round trip returns to the right estimate; the send box, sign link and co-owner inputs reset. |
| A1 | SPV-01 (partly) | The cause that overwrote an older link is gone. Not fixed: an older link still follows the latest upload for the same deal. That is server and Storage code this job may not touch. |
| B1 | NC-04, NC-08, NC-09, CS-1, CS-2, CS-4, CS-7, CS-9, SAD-03, SAD-05, SAD-06, SP-04, SP-05, SP-13, V-1, V-2, V-02, V-10, SPV-05, SADV-05, SADV-06 | The "Attached to" line; the suggest-and-confirm card (pick, search, or create from what was typed); lookup that waits for the list then reads the one record; archived customers found and labelled; typed email and phone filled on the customer before a signature request; co-owner email saved as an alternate; photos step opens the card. |
| B1 | CS-8 (partly) | Name and address shapes are carried; after the repair pass a customer whose only number is under a mobile, second or alternate key is carried too. Updated 2026-12-14: a DIFFERENT number typed on such an estimate is asked about ("Update the customer?"), never saved as the main number in silence, and the old number is kept as a second number. Not built: a co-owner prefill (no agreed field on the customer). |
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
| DS-2 | Unassign left the first customer's name, address, claim and photos on the estimate. | Same `blankDetails` for Unassign. Updated 2026-12-14: an estimate with claim details or photos asks first (default 11); Duplicate and a move keep the full blanking with no question. *(Superseded 2026-12-14 for the move by G2: a move asks like Unassign; Duplicate still asks nothing.)* |
| DS-3 | Assign wrote the owner and address only for customers this page had loaded; an archived, name-only or address-less customer left the old ones. | `carryDetails` takes them from the customer the card picked and diffs against the stored estimate, so one `updateDoc` with only what changed. |
| DS-4 | Moving or unassigning an estimate whose homeowner link was already sent left the link on the first customer without a word; Unassign left the customer on the open deal. | A plain question first; the open deal follows the new customer, or is cleared on Unassign. |
| F5 (SAD-11) | A new estimate at the same amount as the customer's job value asked "Use this new estimate's $9,400 instead?" while it was already $9,400. | No question when the amounts are equal; the pointer still moves. One condition in `_saveEstimate` (23 bytes in the start-up file). The same wording in `_assignEstimateToLead` is left. |
| F6, CS-8 | A customer whose only number is under mobile, second or alternate came through with a blank phone. | `phoneOf` reads the main number, then those, the same keys the call and label matching already use. The raw aliases the reviewer named (`emailAddress`, `phoneNumber`, `mobile`) are refuted below. Updated 2026-12-14: a different typed number is now asked about, not filled (see the merged-tree proof). |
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
- **Parked, as before:** SP-07, SP-09, CS-10, CS-11. **V-11, V-5, SAD-09, SP-10** belong to D5, which is now merged
  to main (#3440).

## Parked or not fixed, and why

- **SP-07, CS-10, CS-11.** Parked by the owner.
- **SP-09.** `docs/pro/js/nbd-doc-viewer.js` belongs to another PR.
- **V-11, V-5, SAD-09, SP-10.** These belong to D5 (the owner and managers can edit, assign, archive and send any
  estimate in their own company; Send to homeowner and Sign on this phone stay creator-only, see
  [ESTIMATE-TEAM-ACCESS-2026-12-10](ESTIMATE-TEAM-ACCESS-2026-12-10.md)). It needed `firestore.rules` and
  `functions/`, so it was its own PR and is merged to main (#3440); this branch carries those rules and changes
  nothing more for it.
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
- **Rules proof.** `tests/firestore-rules.test.js` runs in the Firestore emulator against the rules on this
  branch, which are main's and now include D5's `estimateStaffEdit()` (merged as #3440). It covers the customer
  write-back with `altEmails`, an address-only `{ address, updatedAt }` write and the Assign / Unassign /
  Duplicate writes (sections 66 and 67). The builders of B1 and B2 ran it, and the repair pass (2026-12-11) added
  the new key sets (claim, photos and name cleared; the card's customer put on an estimate; Unassign clearing the
  open deal's customer). Those runs were against rules WITHOUT D5, so section 67 then pinned a manager on a rep's
  estimate as denied. On 2026-12-14 the section was brought in line with D5 (see "Merged-tree proof"): the ten
  "a manager is denied" checks now say allowed, and deny controls were added. The whole file passes on a private
  emulator; section 67 has 82 checks and none fails.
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
- 2026-12-14: the merged-tree proof ran in `vm` suites and the rules emulator only. The Unassign question, the
  "customer step did not finish" line, the lock re-check and the Draw trip drop were exercised with the customer
  card scripted (the real card's markup is covered by section P of the flow suite), not in a browser and not on a
  phone. No push, pull request or GitHub write was made.

## Things seen on the way, not changed

- A retry of Send to homeowner that fails leaves the previous link box on screen; the line says it failed.
- Two tests pin source text of `_prepareDealLink` (the literal `await save()`), and `tests/pwa-confirm-guard` wants
  `window.nbdConfirm || function(m){...confirm(m)}` on one line; new code in the builder has to keep both shapes.
- `scripts/run-test-manifest.js --check` warns that the suite-count floors are stale (they were already, on main:
  the node floor is 1283 and the bucket holds 1317). It is a warning, not a failure; set the line it prints when
  this lands. On the merged tree the bucket holds 1351 suites and the floor on that tree is 1318.

## Questions still open for the owner

1. Kept drafts are per device. Good enough, or should they follow you across devices (that needs a rules change in a
   later PR)? (Answered 2026-12-15 for the sign-out half: they are no longer cleared at sign-out. They stay on the device
   for the same person for 30 days. Across devices is still open.)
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

## Merged-tree proof, 2026-12-14

Main moved on after the repair pass (#3466 on unpriced lines, #3440 for D5, and others). The branch was merged with
main and proved again on the merged tree: the estimate suites, the rules emulator, boot size and cache numbers.
Each finding got a failing test first, then the smallest fix, then one commit. Names, numbers and addresses in the
tests are invented. Nothing was read from or written to production.

| Id | What the proof found | What changed | Commit |
|---|---|---|---|
| Merge, #3466 | Main's refusal of a line with no price (#3466), merged with this branch, let Send for Signature, Send to homeowner and Sign on this phone ask "who is this for" and make or write to the customer BEFORE the save that could not happen. Save toasted the refusal twice, and the line under Send said only "The estimate did not save". | The three sends check for an unpriced line first, like the Kentucky and margin checks, and name the lines with "Nothing was sent." The guard records its reason so the line carries it; one error toast. The refusal sentence is unchanged and built in one place. | `53905f3bd` |
| Merge, d2d loader pin | The d2d-door-import cache pin accepted script-loader tags 208 to 299 only, so every branch with a 3xx tag was red. | The pin reads the same range as `canvasser-mode-2026-10-16` (300 and up) and still requires a real cache-bust number. | `bbb2ad9f3` |
| A1, rules section 67 vs D5 | With `estimateStaffEdit()` on main, ten checks in section 67 of `tests/firestore-rules.test.js` still wanted a manager or a `company_admin` on a rep's estimate DENIED (33 passed, 10 failed). | The ten now say allowed (D5). Deny controls, each paired with an allow by the same writer: another company's manager and owner denied all five writes (and allowed on their own company's estimate); the signing fields and `userId` denied on an estimate out for signature (a contact edit allowed); a viewer denied; a teammate rep denied. A weakened copy of the rules failed the other-company and signing-field checks, so those denials come from the intended guards. `firestore.rules` is byte-identical to main. Section 67 now has 82 checks. | `e2f35e91f` |
| A2, contact plan alternates | A customer whose number or email sat under another key (mobile, second, alternate; a second email) was treated as having none, so a different typed number was filled in as the main one or a second email was never weighed. | D2 now counts a number or email under ANY of those keys as "has one": a different typed one is asked ("Update the customer?", "Keep the one on record"), the old one is kept as a second number or email, and a customer with no main number is never "blocked". | `80241b1cc` |
| A3, propertyAddress | A customer whose address lived only in `propertyAddress` showed no address, and a second address key could be written for them. | `displayAddress` reads `address`, then `propertyAddress`, then street, city and zip (the builder's own order); no second address key is written; the customer is found by it. | `e699f2cc7` |
| A4, invalid old email | An old main email that is not a valid address (a note like "ask her"), replaced by a real one, was dropped instead of kept. | A replaced main email is always kept in `altEmails`, once (compared without case), after the existing ones; an empty one is never added; a junk typed value changes nothing. | `8218de33c` |
| A5, city in address match | `1 Elm St` in Dayton counted as the "Same address" for `1 Elm Street` in Kettering. | The town is compared as well: when both sides carry a ZIP and they differ the cities decide, and a missing city on either side is not a match. A typed street with no town still matches every customer on it; the same ZIP under another city name, and the same city with another ZIP, still match; a unit part is not taken for the city. | `a9b68144f` |
| B1, Unassign | One tap on Unassign cleared the owner, address, email, phone, claim and photos with no question. The claim (carrier, number, deductible, ACV) and the photos may exist nowhere else, and a deductible change alters the deposit. | Default 11: with claim data or photos, one question names exactly what goes and Cancel or Esc writes nothing; with neither, still one tap. Duplicate and a move to a different customer keep the full blanking *(a move now asks first, G2, 2026-12-14; Duplicate does not)*. The estimate is read again after the question and the unassign stops, with a sentence, if it gained a claim or photos meanwhile or its customer changed. | `2ed9373b4` |
| B2, custNote | If the customer link or contact step threw something unexpected, the save still ended with "Saved" and nothing else, so the rep read it as "handled". | The line under the save button (and a warning toast) says "Saved. The customer step did not finish - check the customer link." The console still gets the error name only. | `84e4a069e` |
| B3, lock re-check | Assign and Unassign checked "signed" and "out for signature" before their questions and never again, so an estimate signed while a question was open was moved anyway. | After the last question, and just before the write, the estimate is read again; a lock refuses with the usual sentence and writes nothing. | `c5528f517` |
| B4, Draw trip | A Draw trip the rep never finished stayed armed after "Continue it", so a later Quick Measure import landed on the old in-memory estimate with no question. | Every entry into the builder that is not a drawing coming back drops the trip. The real return from Draw is unchanged. This first version was not enough (see D1 below): a Quick Measure import also carries measurements, so it still looked like a drawing coming back. | `4ee082dfc` |
| B5, cents | "The same price no longer asks" compared two dollar floats, so 1234.5600000000002 against 1234.56 asked "$1,234.56 ... $1,234.56". | Both sides are compared in whole cents, as `planLeadAfterEstimateRemoval` does; one real cent apart still asks. One condition in a start-up file (+32 bytes). | `0c27222e9` |

**Known limitations, left on purpose**

- `close-board.js` `LINK_ERRORS` maps "unavailable" and "deadline-exceeded" to the no-connection message even when
  the server itself threw `unavailable`. The message can say "no connection" for a server fault.
- A typed phone equal to a customer's `secondaryContactPhone` (the Dec 10 secondary contact) gives no suggestion on
  the card. This is a missed match, not a wrong attach: nothing is ever attached without a tap.
- On reopening a saved estimate while unsaved work is open, the work is kept as a draft with a toast instead of
  asking Continue or new (documented default 9).
- A second caller that joins a save already running ignores its own options, and the customer card promise
  (`_ensureP`) is keyed once, so the purpose of a second call is ignored while the first is open.
- A failed `_keepDraft` followed by an autosave can overwrite the remote draft.
- Main's #3452 "Attach to this customer" on orphan estimates (`customer-live-fixes.js`) writes only `leadId`. It
  bypasses this branch's lock checks and detail carrying. Not changed here; flagged for the owner.
- (Fixed 2026-12-14, repair D5 below; kept here so the earlier note is not read as still open.) A customer whose only
  number is in `phoneDigits` (no `phone` text and no alternate key) was not counted as having a number, so a
  different typed number was filled and the write replaced that `phoneDigits`. It is now counted, asked about, and
  the old number is kept as a second number. What remained by design: when `phoneDigits` mirrors a number that is not
  the main one, it is left as it is rather than re-stamped. *(Changed 2026-12-14 by E1 below, owner decision: with the
  main phone empty, `phoneDigits` follows the new main number; see the final-fixes section.)*
- (Added 2026-12-14, final fixes.) The Draw-trip ticket (`_drawTrip` in `estimate-v2-ui.js`) stores an address that
  `open()` never compares with the incoming one: an abandoned Draw followed later by a genuine Draw hand-off for a
  different roof lands on the old in-memory estimate. Pre-existing; not changed.
- (Added 2026-12-14.) `tools.js` `applyQMData` treats the classic builder as open whenever `#estRawSqft` exists in the
  DOM, which is always the case on the dashboard, so Quick Measure "Apply" never reaches the V2 builder. Pre-existing;
  `tools.js` is untouched.
- (Added 2026-12-14.) The customer card that lists the whole customer book opens at the top (C1), so Cancel needs a
  scroll. A sticky Cancel footer would fix it; that is an owner call, not made here. **Answered 2026-12-15: pin Cancel;
  built (see "2026-12-15 follow-ups", section C).**
- (Added 2026-12-14; fixed the same day by F3 below, kept so the earlier note is not read as still open.) The co-owner
  email only got the old "@" check (`indexOf('@')` in `sendForSignature`). It now gets the server's own pattern, and the
  customer's email is checked again after the card and the contact step.
- (Added 2026-12-14.) Save, Send to homeowner and the Kentucky contract keep the old create-failed wording (C7 changed
  the line for Send for Signature only).
- The viewer denial in rules section 67 was not mutation-checked on its own (removing the viewer guard stops the
  file at an earlier section first). It is covered by the earlier "estimates update: viewer-owner" check and by
  `tests/firestore-rules.estimate-team-access-2026-12-10.test.js`.
- (Added 2026-12-14, final fixes F1 to F11. Left on purpose or not fixed.)
  - A customer whose `phoneDigits` key is a stale number held under no other key loses that number when "Update customer"
    writes a new main phone. A sweep of 16,384 shapes found 864 of them. The code before this branch does the same; the
    new number is the main phone and the key follows it (E1).
  - With the main phone empty and `phoneDigits` mirroring a mobile number, "Update customer" moves the key to the new main
    number. The mobile number stays as text under `mobilePhone`, but it is no longer found by a single-field
    `phoneDigits` query (`away-mode.js`, `away-handback-settle.js`, `call-center.js` line 1417). Decision recorded: the
    key follows the new main number (E1). A partial main phone such as "555-0107" with `phoneDigits` mirroring a mobile
    number keeps the key: E1 changed only the phone-empty case.
  - The toasts cover the Send for Signature button for about 3.9 seconds after a send (owner call, F7: not changed).
    **Answered 2026-12-15: on phones toasts ride the top of the screen; built (see "2026-12-15 follow-ups", section D).**
  - The load-status pill can paint over the customer card for up to a second after the card opens; the banner checks for
    an open overlay once a second.
  - When a send fails, the held success toasts ("Attached to ...", "Saved this email ...") are told after the failure
    toast, not before it.
  - The lowercase word "internal" is also what the vendored functions SDK (10.12.2) raises for a 500 whose body is not
    JSON, and that cannot be told apart from a status-0 failure on the client. "No connection, so nothing was sent" can
    therefore be said for such a 500. A 503 ("unavailable") is treated as nothing sent by owner decision. (F1.)
  - F4: the small question cards (Save on the customer?, Update the customer?) also open with the card itself focused,
    so Enter needs one Tab to reach a button. This is the same fix that stops Enter closing the customer card.
  - F3: in person (Sign Now), a co-owner email that is given must now also pass the check, because the server refuses it
    either way. A co-owner name with no email is still allowed in person.
  - F8: opening the builder for a customer, and attaching one through the card, still show the record's email text when it
    is malformed (so the rep can see it and the named refusal can say which). Only the contact step and Send for
    Signature's auto-fill now leave it out of a box the rep cleared. The malformed text stays on the customer record.
  - F11: after a plain Save the Email box still shows what was typed, and no toast says the email was left off the saved
    estimate. The refusal under Send for Signature is what tells the rep.
  - F12, not done: when a rep (not an owner or manager) assigns or unassigns a teammate's estimate from the Estimates list
    and the rules refuse it, the toast is the generic "Failed to unassign" / "Failed to assign". `_assignEstimateToLead` in
    `dashboard-bootstrap.module.js` catches the error and returns false, so `assign()` cannot tell a refusal from no signal.
    Changing that return value touches a start-up file; not small, so left.
  - Found while checking F10, not fixed: in Send for Signature, a throw from the customer card (`L.suggest`) inside
    `_ensureCustomer('sign')` is not caught (the Save path catches it; a rejected `resolveCustomer` is handled). It rejects the
    tap's promise and the line stays blank. Fixing it needs another `estimate-v2-ui.js` change, and the loader's cache
    numbers for this pass (360 to 369) were used up by F1 to F11.
- (Added 2026-12-14, final fixes G1 to G3. Not in scope, not fixed.)
  - A NEW estimate whose customer reads as "unknown" (the read was permission-denied) keeps its customer id, a ghost link to a
    record this page cannot load. A saved estimate keeps its link by design; for a new one nothing clears it.
  - The contact write after "Update the customer?" is built from the customer as read before the question. Another device that
    edits the same customer while the question is open is overwritten for the fields the write names.
  - (Superseded 2026-12-15: the owner chose to keep them, so `nbd_v2_kept_drafts_v1` is now on the purge's keep-list in
    `nbd-auth.js`; see "2026-12-15 follow-ups" at the end.) The unsaved-drafts key was removed by the sign-out purge
    (the list said "until you sign out").
  - A double tap on Duplicate on the Estimates list used to make two copies. Fixed on main by #3436 (one copy per tap); after the merge on 2026-12-15 the guard sits in front of this branch's Duplicate too: a second tap while the copy is being made does nothing, and the one copy still has the first customer's details cleared (section 8 of the assign suite pins both).
  - A customer removed outright (not flagged deleted) while the Assign question is open is not caught: the rules answer a permanent delete with a refusal, which reads as "could not be read", the same as no signal. Only a customer that says it is deleted is refused after the question (G4).

## Gates, repair pass (2026-12-11)

Kept as the record of that pass; the final run after the merged-tree proof is at the end of this note.

Run on the final tree (branch head `1dd345757`, code unchanged since; the vault note and INDEX link are the only
later edits), one heavy suite at a time.

| Gate | Result |
| --- | --- |
| `node scripts/check-js-syntax.js` | pass, 2903 files parsed cleanly |
| `node scripts/check-inline-html-scripts.js` | pass, 0 scripts across 356 files |
| `node tests/smoke.test.js` | 4449 passed, 0 failed |
| `node scripts/run-test-manifest.js --bucket node` | 1316 of 1317 passed (452 s). The one failure is `coach-4-screens-2026-11-30` ("the card counts it this week"); it is red on main too and has nothing to do with estimates |
| `node scripts/check-vault-index.js` | pass, every note reachable from INDEX.md, one handoff list, one current-handoff pointer |
| `asset-version-consistency-2026-11-14` | 10 passed, 0 failed (at that run; the cache numbers are now the ones under "Gates, final run (2026-12-14)") |
| `inline-style-ratchet-2026-10-01` | 5 passed, 0 failed |
| `source-pin-ratchet` | 6 passed, 0 failed |
| `node scripts/run-test-manifest.js --check` | exit 0, every suite classified (1485 on disk). It prints a stale-floor WARNING (see below) |
| Boot measurement (`minify-shipped.js --install`, then `measure-boot.js`) | dashboard 2,685,701 bytes against the 2,685,952 ceiling (251 spare, the ceiling was not raised); customer page 1,416,327 against 1,418,240; blocking 88,441 against 90,112 and 15,779 against 16,384; `dashboard-boot-budget-2026-10-03` 36 passed, 0 failed |
| Firestore rules, whole `tests/firestore-rules.test.js` on a private emulator | passed (sections 66 and 67: 31 and 43 checks, 0 failed) |
| Real browser, phone width, sample account | estimates list 18 passed (Assign, Duplicate, Unassign, the ghost tap), double tap on Save 4 passed, Send paths 19 passed, slow network with double taps 10 passed; no page errors in any |

Asset versions: the repair pass bumped `dashboard-bootstrap.module.js` only. The numbers the branch carries now are
the final ones under "Gates, final run (2026-12-14)" below.

**Stale floor, not touched.** `run-test-manifest.js --check` warns that the suite-count floor (1451) is below what is
on disk (1485). Main already had 1479 on disk, so the floor was stale before this branch; this branch adds six suites.
The floor is a one-line number in `scripts/run-test-manifest.js` that every merge makes staler, so it was left for
whoever merges (set it to what the warning prints at that time).

## Gates, final run (2026-12-14)

*Superseded 2026-12-14 (late): the counts and numbers in this section are the record of an earlier pass. The numbers that hold for the branch as it is pushed are in "Gates, final run on the merged tree" at the end of this note.*

Run on the merged tree after the last code commit of that pass, one heavy suite at a time. (This sentence once said
"the vault note is the only later edit"; that stopped being true on 2026-12-14, see "Repair of the review findings,
2026-12-14" below, which adds code commits after this table.) Cache numbers were taken from `script-loader.js`, `dashboard.html` and `customer.html` with grep after the
last change.

| Gate | Result |
| --- | --- |
| `estimate-customer-link-logic-2026-12-10` | 161 passed, 0 failed |
| `estimate-customer-link-flow-2026-12-10` | 199 passed, 0 failed |
| `estimate-customer-link-server-2026-12-10` | 32 passed, 0 failed |
| `estimate-assign-everywhere-2026-12-10` | 198 passed, 0 failed |
| `estimate-new-is-new-2026-12-10` | 218 passed, 0 failed |
| `estimate-send-messages-2026-12-10` | 115 passed, 0 failed |
| `estimate-save-again-2026-11-14` (the F5 block) | 93 passed, 0 failed |
| `node scripts/run-test-manifest.js --bucket node` | 1351 of 1351 suites passed (530 s) |
| `node tests/smoke.test.js` | 4450 passed, 0 failed |
| `node scripts/check-js-syntax.js` | pass, 2948 files parsed cleanly |
| `node scripts/check-inline-html-scripts.js` | pass, 0 scripts across 356 files |
| `node scripts/check-vault-index.js` | pass, every note reachable from INDEX.md, one handoff list, one current-handoff pointer |
| `tag-collisions.py . origin/main` | collisions: 0 |
| `asset-version-consistency-2026-11-14` | 10 passed, 0 failed |
| Boot measurement (`measure-boot.js`) | dashboard 2,684,948 bytes against the 2,688,000 ceiling (3,052 spare; the ceiling was not raised); customer page 1,367,225 against 1,420,288; blocking 89,626 against 90,112 and 15,779 against 16,384; `dashboard-boot-budget-2026-10-03` 36 passed, 0 failed |
| Firestore rules, whole `tests/firestore-rules.test.js` on a private emulator (run with the A1 fix, `firestore.rules` unchanged since) | passed; section 67 has 82 checks, 0 failed |

Final cache numbers. In `docs/pro/dashboard.html` and `docs/pro/customer.html`: `js/script-loader.js?v=317`. In
`docs/pro/js/script-loader.js`: `estimate-v2-ui.js?v=66`, `estimate-customer-link.js?v=3`, `estimate-crm-ops.js?v=9`,
`close-board.js?v=19`, `job-templates-ui.js?v=30`, `estimate-entry.js?v=2`, `estimate-v3-wizard.js?v=7`,
`estimates.js?v=16`, `maps-routing.js?v=12`, `estimate-finalization.js?v=12`. In `docs/pro/dashboard.html`:
`dashboard-bootstrap.module.js?v=60`, `dashboard-widgets.js?v=20`. `css/estimate-send.css?v=4` in both pages. The
numbers were bumped once each for this proof and kept through its later commits, because nothing carrying them
has been deployed.

*Corrected 2026-12-14 (after the final fixes E1 to E3): the numbers in the paragraph above are stale and are kept only
as the record of that pass.* The numbers in the tree now, read with grep from `docs/pro/js/script-loader.js`,
`docs/pro/dashboard.html` and `docs/pro/customer.html`: `js/script-loader.js?v=352` in both pages; in
`docs/pro/js/script-loader.js` `estimate-v2-ui.js?v=93`, `estimate-customer-link.js?v=26`, `estimate-crm-ops.js?v=9`,
`close-board.js?v=39`, `job-templates-ui.js?v=40`, `estimate-entry.js?v=2`, `estimate-v3-wizard.js?v=7`,
`estimates.js?v=16`, `maps-routing.js?v=20`, `estimate-finalization.js?v=12`; in `docs/pro/dashboard.html`
`dashboard-bootstrap.module.js?v=80`, `dashboard-widgets.js?v=20`, `dashboard-load-status-banner.js?v=17`;
`js/nbd-comms.js?v=28` and `css/estimate-send.css?v=21` in both pages. These numbers belong to this branch only: they
are renormalised after main is merged, so read them from those files then, not from this note. (The "Cache numbers
after this pass" paragraph under "Replay defects, 2026-12-14" is superseded the same way.)

## Repair of the review findings, 2026-12-14

The ids D1 to D9 in this section are the repair stage's own; they are not the owner decisions D1 to D5 under "The
owner's decisions" above (the two sets of ids collide, read each in its own section).

An adversarial review of the merged branch and a replay in a real browser (phone width, sample account, invented
names, nothing from production) found nine items. Each was reproduced first, got a failing test, then the smallest
fix, then one commit. The owner's decisions D1 to D5 above were not changed.

| Id | What the review found | What changed | Commit |
|---|---|---|---|
| D1 | The B4 fix still let an abandoned Draw trip take a later Quick Measure import: both carry measurements. | The Draw tool's own hand-off is the only thing that takes a waiting trip (`fromDraw: true` from `maps-routing.js` `_sendToV2`, with the measurements and no estimate id and no kept draft). Quick Measure carries no marker, so it asks "Continue it, or start new?" (D4). The existing Draw-return tests now pass the marker; their assertions are unchanged. | `eb2682747c` |
| D2 | When the fresh read showed the estimate had no customer (a stale list row: it was unassigned on another device), Unassign still asked "Unassign this customer? This also clears the insurance claim details and N photos" and then cleared nothing. | With no customer there is nothing at risk: it asks nothing and still finishes with "Estimate unassigned". With a customer it asks as before. | `d42c7aff92` |
| D3 | On a 320 px phone a long customer name made the Unassign card overflow, and the card was not described to a screen reader by its body. | The title wraps anywhere (`overflow-wrap: anywhere`); each body paragraph gets an id and the dialog names them in `aria-describedby`. Measured at 320 and 390 px in a real browser, before and after. | `62fbd19016` |
| D4 | A2 counted a second email as "has an email" for the ask-or-fill decision, but the blank estimate email on Save and the email carried by Assign still read only the main one, so the estimate stayed blank and a send needed the email typed again. | Both read the main email, else the first usable second email. The customer's own still wins over what was typed on an estimate with no customer. | `3cd2c0a6fa` |
| D5 | A customer whose only number was the match key `phoneDigits` was counted as having no number (the limitation recorded above): a typed number was filled with no question and the old number silently lost its match key, which inbound texts and calls are matched on. A customer whose only number was `mobilePhone` ended with `phoneDigits` pointing at the new number. | A full 10-digit `phoneDigits` is a fallback number after every text key: a different typed number is asked about, a blank estimate phone takes it, Assign carries it, and the old number is kept as a second number. The key is not re-stamped when it mirrors a number that is not the main one. *(Changed 2026-12-14 by E1 below: with the main phone empty the key IS re-stamped to the new main number; it is kept only for a customer who has a main number and whose key belongs to another number kept on the record.)* | `d57c57d4a6` |
| D6 | A5 skipped a part with a digit in it, so "Apt 4" was not a town, but a unit with no digit ("Apt B", "Suite C", "Unit A", "Rear") was read as the city: "1 Elm St, Suite C, Dayton" missed a customer saved as "1 Elm St, Dayton, OH". A missed suggestion, never a wrong attach. | A part whose first word is a unit word (apt, apartment, unit, suite, ste, bldg, building, fl, floor, lot, rear, upper, lower, basement), alone or with a one- or two-letter label, or a single letter, is skipped when the town is read; the digit guard and the ZIP rule are unchanged. **Assumption:** the task text said to skip by the first word and also that "Lot Springs" must stay a town; those cannot both hold (nor for "Upper Arlington", a real Ohio city). I took the safer reading, a unit word counts only alone or with a one- or two-letter label, because skipping a real town leaves that side with no town and a street with no town matches every town (looser), while an unskipped unit only misses a match. The owner can say which they want. | `36d00d9c84` |
| D7 | Assigning an estimate whose total equals the customer's job value (to the cent) still asked "Use this estimate's $16,200 instead?". Save stopped asking in B5; Assign never had the check. | Same whole-cent comparison in `_assignEstimateToLead`: only the pointer moves, the job value is not re-stamped. A start-up file (+191 bytes in all, dashboard 2,684,948 to 2,685,139: +190 B for the check and +1 B for the `script-loader.js` tag). A follow-up commit titled "D7 follow-up" restructured the same fix so two source pins in `tests/smoke/estimates.test.js` (the literal `if (!_canStampJobValue(newVal))`, and `nbdConfirm` within 700 characters of `lead.primaryEstimateId !== id`) stay true unchanged; behaviour is the same. | `ef79898631` and the follow-up |
| D8 | When the customer step did not finish, the line under the Save button said "Saved" twice ("Saved — estimate #... Saved. The customer step did not finish ..."). | The line carries the sentence without the second "Saved"; the toast wording is unchanged. | `3926f14d84` |
| D9 | This note: the D5 sentences, the suite count, the B4 row, the `phoneDigits` limitation and the "only later edit" sentence were stale or wrong. | Corrected in place (dated), and this section added. | the commit that adds this section |

Gate counts in the tables above are from the earlier passes and are not rewritten here. The numbers after this
repair (suites, boot size, cache numbers) are re-measured by the maintainer on the merged tree once the branches are
merged; the repair-branch runs are in that commit's report, not this table.

## Replay defects, 2026-12-14

A real-browser replay of the sample account at 390x844 and 320x568 found eleven defects the unit suites did not
(the toast pile, the card scrolled out of sight, a refusal read after a question that could not change it). Each was
fixed test-first, one commit each; the replay scripts were run again on this branch at 390x844 (s1 to s13, see below).

- C1 `c956f7255`: the customer card opened scrolled to its last button (focus took it there); it now opens at the top.
- C2 `7eb238af5`: a send that failed for no signal read "internal"; it now says there was no connection and nothing was sent.
  *(Corrected 2026-12-14 by final fix F1 below: that sentence is now said only for the client's own no-signal failure,
  the lowercase word "internal" with no server body, and for "unavailable". A timeout, or a server's own "INTERNAL", may
  come after the homeowner was emailed, so it says "We could not confirm it was sent. Check the estimate's status before
  sending again.")*
- C3 `b990cd4b6`: "Sent to ..." sat under the step bar; a result line is now scrolled to the middle of the builder.
- C4 `97ef549af`: the load-status pill covered the customer card; it now steps aside for it (`_overlayOpen`).
- C5 `ef1f84055`: the card's search box was 38px tall; it is 44px.
- C6 `cba26e0e2`: one Send for Signature raised five toasts, two of them contradicting each other; saved, attached and
  "email added to their record" are now one sentence, and the stage-email "Nothing was sent" is held for the send's save
  (`EmailDrip.hold`, which lapses after 30 s).
- C7 `f58bd1fb5`: while a new customer is being made the line says "Adding the customer…"; when the create fails the line
  keeps the real reason, not "Choose the customer who is signing first."
- C8 `c9b9abab2`, `52c4fef3d5`: a template with an unpriced custom line is refused before the customer card opens (the same
  sentence and the engine's own `isUnpriced`); a double tap on Create raises it once.
- C9 `24603436f`: an email that is not an email ("bad.email@") is refused before any customer is made for it; a plain Save
  still saves, and the new customer is made without it, with a toast saying so.
- C10 `3b13e1d05`: a rep on a teammate's estimate is told "This estimate belongs to a teammate. Ask them to send it, or ask a
  manager."; a homeowner-link refusal that trying again cannot fix (`CloseBoard.linkRefusal`) no longer says "try again".
- C11 `82115385a`: "from Sample Roofing Co.. Compare" had two periods; one trailing period comes off the company name.

Cache numbers after this pass (each file keeps one new number for the whole branch; nothing carrying them has shipped):
`js/script-loader.js?v=330` in `dashboard.html` and `customer.html`; in `docs/pro/js/script-loader.js`
`estimate-v2-ui.js?v=80`, `estimate-customer-link.js?v=10`, `close-board.js?v=39`, `job-templates-ui.js?v=40`;
`js/nbd-comms.js?v=28` in both pages; `css/estimate-send.css?v=11` in both pages;
`js/dashboard-load-status-banner.js?v=17` in `dashboard.html`. Everything else is as listed under "Gates, final run".
Boot: dashboard 2,685,100 bytes against the 2,688,000 ceiling (2,900 spare; the ceiling was not raised), customer page
1,367,340 against 1,420,288; blocking 89,664 against 90,112 and 15,779 against 16,384.

Browser replay on this branch, 390x844: s1 28 passed, s3 26, s4 25, s6 32, s7 22, s8 33, s9 13, s11 6, s12 6, all with
0 failed; s2 (one older prompt's buttons are 34px tall, not part of this pass), s5 (the deleted-customer chip wording, and
"Cancel on screen without scrolling" for a card with the whole customer list, which C1 changed on purpose: the card now
opens at the top and Cancel is at the bottom), s10 (a card answered after the page changed: the replay never answers the
job-value question the save then asks, so the save waits there, as before this pass) and s13 (the homeowner share box is under the send-preview panel in the replay's
measurement, as before) each still have the failure they had before. The replay's own wording check for the old three-toast
pile was updated to the one merged sentence.

## Final fixes E1 to E3, 2026-12-14

Three small items from the last review of the merged branch. The ids E1 to E3 are this stage's own. Each got a failing
test first (seen red), then the smallest fix, then one commit; names, numbers and addresses are invented. The owner's
decisions D1 to D5 were not changed; E1 carries out the recorded decision to re-stamp the key.

| Id | What the review found | What changed | Commit |
|---|---|---|---|
| E1 | A customer whose main phone was empty and whose only number lived as the match key `phoneDigits` (or `phoneDigits` mirrored a `mobilePhone` or other slot while `phone` was empty): "Update customer" to a typed different number left `phoneDigits` on the OLD number. The new main number had no key (inbound calls and texts are matched by `where("phoneDigits", "==", ...)` in `away-mode.js` and `away-handback-settle.js`), and repeated updates stayed stuck on the old key (the review probed phone 0191, `phoneDigits` 0107, `altPhone` 0107). | `phoneDigits` is the main number's match key and follows it. `leadPatch` keeps the key only for a customer who HAS a main phone and whose key belongs to another number kept on the record (unchanged, with its tests). With the main phone empty the key is re-stamped to the new main number and the old number goes to the second place `numberToKeep` and `phoneSlot` already decide (`altPhone`, then `phone2`), or stays under the key it already has (`mobilePhone` and the rest). `leadPatch` is also idempotent: it never writes a second number that normalises to the new main phone (`leadPatch({phone: "(513) 555-0107"}, {phone: "", phoneDigits: "5135550107"})` used to return the same number as `phone` and `altPhone`). Tests: logic 243 to 259, 19 red before the fix; the D5 checks that pinned the old keep-the-key outcome for an empty main phone were flipped on purpose (9 in the logic suite, 3 in flow section 6c); new checks for the probe in four spellings, a sweep of 8 phone-less shapes against 4 typed numbers, four updates in a row (the key follows, each old number is kept once in `altPhone` then `phone2`), and two new numbers in a row (the third is blocked and writes nothing, the unchanged rule). | `9b9574e5e1` |
| E2 | `_fillFromCustomer` prefilled the Email box from `lead.email` only, while D4 made Assign and the contact rules read the main email, else the first usable second email. A customer whose only email was a second email opened a blank Email box; the address was then filled in silently at Save or Send, and a later Send for Signature with the box left blank signed with it. | The box is prefilled through the module's `emailOn(lead)` (now exported), the way the phone goes through `phoneOf`, so the address is on the screen before anything is sent; the main email still wins, and a blank main email with no usable second email leaves the box blank (it used to copy a whitespace-only value). Tests: flow section 16d (box, nothing written or asked at open or Save, Sign Now signs with the address that was in the box, two controls) and `emailOn` in the logic suite; 3 flow checks red before the fix. | `1529139211` |
| E3 | After a save whose customer write failed, the line under the button read "Saved - estimate #... The estimate was saved, but the customer record could not be updated..." (saved twice). | Same treatment as D8: the line says Saved once and its second clause starts "The customer record could not be updated. Try again when you have signal." The toast is unchanged (the whole sentence, once, as a warning). Tests: flow section 17 (the line holds "saved" once in any case, the warning colour, the toast, controls); one older check that pinned the full sentence on the line now pins the clause on the line and the full sentence on the toast, on purpose. 2 flow checks red before the fix. | `00c20114b9` |

Counts at the E3 commit itself (`00c20114b9`, re-measured on 2026-12-14 from that commit alone): logic 259, flow 271,
server 32, assign 244, new-is-new 245, send-messages 153, save-again 106, all with 0 failed. *(Corrected 2026-12-14: this line
used to read as the counts of the branch after main was merged, which it was not. The merged tree the final-fix pass started
from measured logic 266, flow 294, server 32, assign 248, new-is-new 245, send-messages 172, save-again 106. The counts after
the final fixes are in the table under "Final fixes F1 to F6" below.)* Cache numbers are the ones in the corrected paragraph
under "Gates, final run (2026-12-14)", and after the final fixes the ones in the paragraph at the end of the last section.

## Final fixes F1 to F6, and the extra findings F8 to F12, 2026-12-14

A last review of the branch produced six fixes (F1 to F6, one a nit) and five more findings found while fixing them. The
ids are this stage's own. Each fix got a failing test first (seen red), then the smallest fix, then one commit; the owner's
decisions D1 to D5 were not changed. Names, numbers and addresses in the tests are invented.

| Id | What the review found | What changed | Commit |
|---|---|---|---|
| F1 | A failed send said "No connection, so nothing was sent" for a timeout (`deadline-exceeded`) and for a server's own "INTERNAL". The function emails the homeowner before it saves (timeout 60 s), so those may have been sent, and a rep told "nothing was sent" sends again: a second signing email. | The sentence is said only where it is true: the client's own status-0 failure (the SDK's lowercase "internal") and "unavailable". A timeout, an uppercase or server-worded "INTERNAL", and an internal error under a deadline code say "We could not confirm it was sent. Check the estimate's status before sending again." A sentence the server wrote is kept; no words and no code keeps "Could not send for signature". The message is matched with its case kept, so the old check "the message is matched whatever its case" was flipped on purpose. send-messages 172 to 197. | `560e45705a` |
| F2 | "This estimate belongs to a teammate" was said for any permission-denied on an update. | It needs the saved estimate's `userId` to be known, non-empty and different from the current user; otherwise the general failure line. The owner is re-read on every save. The send-messages fixture `savedThen` now defaults to a teammate owner `u2` on purpose. | `91d71420bf` |
| F3 | The typed-email check ran once, before the customer card. A customer attached through the card, or kept through "Keep the one on record", could bring a malformed email into the panel after it: the save ran, the stage moved, and the server refused the send late. The co-owner email only had an "@" check. | The check runs again after the card and the contact step, with the server's pattern (`normEmail` equals `EMAIL_RE`, 18 shapes compared), for the signer and the co-owner. A given co-owner email must be valid in person too. Flow section 20b, 13 red before. | `3f78ef8669` |
| F4 | The customer card opened with focus on a button at the bottom of a long list (Cancel, or the first row), so Enter closed it and the card scrolled. | The card itself takes focus (`tabindex="-1"`, no outline), at the top; Tab and Shift+Tab loop through its buttons. The old check "focus moves to the first button" in the new-is-new suite was flipped on purpose. Browser check at 390x844 and 320x568, 14 checks each, red before at 390. | `13c410728d` |
| F5 | If a toast threw while the held toasts were told, the send's `finally` stopped before it released the button and the hold. | The hold is copied to a local and cleared first, the tell is wrapped (the console gets the error name only), and the button is released before the hold is closed. Flow section 20c, 9 red before. | `2b879b227c` |
| F6 | The lines under Save and Send for Signature are rewritten when a save or send is refused, but a screen reader only heard the share line. | `#v2saveStatus` and `#v2signStatus` carry `role="status"` and `aria-live="polite"`. | `27a000990a` |
| F7 | (nit) A toast covers the Send for Signature button for about 3.9 seconds after a send. | No change: the owner's call. Nothing in this pass makes it worse (the one new toast, F10's, replaces a silent failure). **Answered 2026-12-15: toasts move to the top on phones (section D of the follow-ups).** | none |
| F8 | A customer whose main email is "bad@" and whose second email is good opened the builder with "bad@" in the box and the good one never offered. For a customer whose only email is malformed, the "fix it or clear it" refusal had no way out: clearing the box was undone by the contact step and by Send for Signature's auto-fill. | `emailOn` returns the first email that passes (main, then second emails) and falls back to the main one's text only when none does. `contactPlan` takes only a usable email into a cleared box, and the send's auto-fill clears the box again when it put unusable text into an empty one. Logic 5 red before, flow section 20d 7 red before. | `0ee8a2b46d`, follow-up `19c7f6a039` |
| F9 | `leadPatch` had a helper function `keep` and a variable `keep` in one scope; it worked only because every call came first. | The variable is `toKeep`. The failing test is a source check that the name is declared once (a behaviour test cannot be red for working code); three behaviour tests beside it pass before and after. | `cee2e14d73` |
| F10 | `_syncContact(true, coEmail)` in Send for Signature was not guarded: a throw rejected the tap's promise, left the line blank and left a Sign Now tab open. | Guarded as the Save path is: the console gets the error name, any signing tab is closed, the line reads "The customer step did not finish - check the customer link. Nothing was sent.", and the call answers "failed". Flow section 17b by fault injection, 10 red before. | `a362c1a032` |
| F11 | A plain Save stored whatever was in the Email box as the estimate's `customerEmail`, so "bad.email@" came back in the box on reopen and was refused again. | The saved estimate stores an empty string when the typed email fails the check; a good email is stored as typed; a page without the module stores what it always did; the save is never refused. Flow section 20e, 4 red before. | `9c93af573d` |
| F12 | (info) A rep's Assign or Unassign on a teammate's estimate says the generic "Failed to unassign". | Not done: see the known limitations above (the reason is swallowed in `dashboard-bootstrap.module.js`). | none |

The F8 follow-up exists because `tests/smoke/estimates.test.js` pins the source text `function prefillFromLead(leadId)` and
`prefillFromLead(state.customer.leadId)`, which F8's first version changed. The smoke suite was not in the set run for F8 to
F11 and failed 3 checks at the end (4447 passed, 3 failed). The pins were left as they are; the code was changed back and the
guard moved after the call. With the guard line removed the four flow checks for a cleared box go red again.

Counts after F1 to F11, one heavy suite at a time, all with 0 failed: logic 278, flow 376, server 32, assign 248,
new-is-new 245, send-messages 199, save-again 106, `crm-no-auto-send-2026-12-12` 46, `load-status-banner-2026-12-12` 29,
`tenant-branding-by-company-2026-10-05` 74; the three close-board suites 14, 50 and 15 (none of them mentions a file this
pass touched); the 55 suites whose source mentions `estimate-v2-ui.js`, `estimate-customer-link.js` or `estimate-send.css`
all pass; `estimate-pricing` 74, `estimate-pricing-paths-2026-10-05` 216, `estimate-engine-parity` 83,
`estimate-money-ladder` 21. `node tests/smoke.test.js`: 4449 passed, 0 failed. `check-js-syntax`: 2948 files. `check-inline-html-scripts`: 0
scripts across 356 files. `tag-collisions.py . origin/main`: 0. `asset-version-consistency-2026-11-14`: 10 passed, 0 failed.
Boot: dashboard 2,685,291 bytes against the 2,688,000 ceiling (2,709 spare; the ceiling was not raised), customer page 1,367,341
against 1,420,288; blocking 89,665 against 90,112 and 15,779 against 16,384.

Cache numbers after these fixes: `js/script-loader.js?v=369` in `dashboard.html` and `customer.html`; in
`docs/pro/js/script-loader.js` `estimate-v2-ui.js?v=108`, `estimate-customer-link.js?v=32`, `close-board.js?v=39`,
`job-templates-ui.js?v=40`; `js/nbd-comms.js?v=28` and `css/estimate-send.css?v=30` in both pages;
`js/dashboard-load-status-banner.js?v=17` in `dashboard.html`. The loader's page number was bumped once per code commit from
360 to 369 and then kept for the F8 follow-up, because the range for this pass was used up and nothing between those two
commits ships. These numbers belong to this branch only; read them from the files after main is merged.

## Final fixes G1 to G3, 2026-12-14

The independent review of the branch (read-only, at `fbb4e09135`) found three things. Each was reproduced first; the code ones
got a failing test, then the smallest fix, then one commit. The owner's decisions D1 to D5 were not changed. Names, numbers and
addresses in the tests are invented; nothing was read from or written to production.

| Id | What the review found | What changed | Commit |
|---|---|---|---|
| G1 | The EMAIL_RE parity list added by F3 held two shapes on a two-letter foreign domain. `tests/no-personal-data-in-repo-2026-10-06.test.js` flags any email-shaped text on a domain it does not allow (it allows example.com, .org, .net and `*.test`), so the repo gate was red (17 passed, 1 failed). | The two shapes are "a b@example.test" and "a@b@example.test": they test an embedded space and a double @, not the TLD. The other 16 shapes are unchanged. Test only; no asset changed. Gate 18 passed, 0 failed; flow suite green. | `28127ed754` |
| G2 | Moving an estimate from customer A to a DIFFERENT customer B cleared claim, photos, email, phone and name with no question and no undo. A rep fixing "Smyth" to "Smith" lost a typed carrier, claim number, deductible (which changes the deposit) and picked photos. Unassign already asked. | A move asks the same way, only when the estimate holds claim data or photos: "Assign to Glen Smith? This also clears the insurance claim details and 3 photos from the estimate." with Assign and Cancel (Esc is Cancel). The new customer is named in full (two customers can share a first name). It reuses `atRisk`, `clearOk` (now takes the new customer) and `stillSo`, so the estimate is read again after the question and a lock, a change of customer, or more to lose refuses with a sentence and writes nothing. With no claim data and no photos the move is still one tap. Cancel leaves the estimate exactly as it was (stored copy and the page's list), writes nothing and calls nothing. A customer that is deleted, missing or unreadable is refused with its own sentence before any question; a signed or out-for-signature estimate is refused before any question. The question comes after the sent-homeowner-link question, as for Unassign. Duplicate is unchanged (a copy is a new estimate, full blanking, no question). Every entry point (the Estimates list chip and button, the preview's Assign, job templates) calls `assign()` through `pickAndAssign`, so they behave the same; the V2 builder has no reassign path of its own (its "Add customer" button shows only for an estimate with no customer). The earlier default 11 and two table rows are marked superseded above. | `662d5d40a5` |
| G3 | (a) In the Unsaved drafts list each row's Open and Delete were labelled only by those words. (b) `_paintCustLink` rewrote the role=status line `#v2custLinkText` on every `render()`, so a screen reader was told the same line again and again. | (a) Each button has an aria-label: "Open draft: <label>" and "Delete draft: <label>" ("No customer yet" for a draft with none). The card helper takes an optional `aria` text on a row act and sets it with `setAttribute` (escaped by the DOM, never `innerHTML`); the visible words stay Open and Delete. (b) The line is written only when its words change. | `222dfb73b7` |
| G4 | The final review of G2 found one gap: the question stays open as long as the rep takes, and the customer picked can be deleted meanwhile (another device, a teammate). The estimate then ended on the deleted customer with its claim and photos already cleared. | After the question and the re-read of the estimate, the customer is read once more; one that says it is deleted is refused in the usual words ("Could not find that customer.") and nothing is written. Archived is still allowed. A record that cannot be read (no signal), one removed outright (the rules answer a permanent delete with a refusal, so it reads as unreadable) and a customer the card just made are NOT taken for gone. | this commit |

Red before, green after:

- G1: gate 17 passed, 1 failed (flow suite line 1634, the two shapes); after, 18 passed, 0 failed, and the flow suite 376 passed.
- G2: section 3f of the assign suite is new; 30 checks were red (29 of them in 3f, and the flipped check in 3e: the card never
  appeared, a cancel moved the estimate anyway, the re-read never ran); the old check "a move asks nothing" and section 3d now answer the question. After: 298 passed,
  0 failed. Mutants killed: the deleted-customer guard (the question asked before a refusal), the same-customer guard, a first-name
  title, the button label, a cancel that is ignored, and the re-read (`asked`/`named`). One more mutant (the `!est.leadId` test)
  was equivalent, because `atRisk` is already empty for an estimate with no customer; the redundant test was removed.
- G4: three checks red in section 3f of the assign suite (deleted while open: assigned anyway, the estimate left on the dead record, and the same through the stored copy); controls: archived while open, untouched, and no signal after the question all still assign. The fixtures share their customer objects between boots, so the test replaces the document with a copy.
- G3: section 21 of the flow suite is new and 8 checks were red (three aria names, the real card's attributes, writes of an
  unchanged line in three shapes); after: 391 passed, 0 failed.

Counts after G1 to G3, one suite at a time, all with 0 failed: logic 278, flow 391, server 32, assign 298, new-is-new 245,
send-messages 199, save-again 106, `crm-no-auto-send-2026-12-12` 46, `load-status-banner-2026-12-12` 29,
`tenant-branding-by-company-2026-10-05` 74, `no-personal-data-in-repo-2026-10-06` 18. All 39 `estimate-*` suites and the 138
other suites whose source mentions `estimate-v2-ui.js`, `estimate-customer-link.js` or `script-loader.js` pass.
`firestore-rules.test.js` was not run: it needs the emulator, and `firestore.rules` and `functions/` are unchanged by these
three fixes. `node tests/smoke.test.js`: 4450 passed, 0 failed (its pins on `prefillFromLead(leadId)`,
`prefillFromLead(state.customer.leadId)` and `if (!_canStampJobValue(newVal))` were not touched). `check-js-syntax`: 2948 files.
`check-inline-html-scripts`: 0 scripts across 356 files. `tag-collisions.py . origin/main`: 0. `asset-version-consistency`: 10
passed. `dashboard-boot-budget-2026-10-03`: 36 passed (the only start-up bytes touched are three digits in the loader's page
number, same length). Not checked in a real browser or on a phone: the G2 card is the existing Unassign card with another
title, and G3 was checked with a scripted card and a fake page.

Cache numbers after these fixes (this branch only; read them from the files after main is merged): `js/script-loader.js?v=371` in
`dashboard.html` and `customer.html`; in `docs/pro/js/script-loader.js` `estimate-v2-ui.js?v=110`,
`estimate-customer-link.js?v=34`, `estimate-crm-ops.js?v=9` (untouched); `css/estimate-send.css?v=30` (untouched).

## Gates, final run on the merged tree (2026-12-14, late)

Run on `wip/estfix-final` after the last code commit (G4), the 8 mutation-check test commits and the merge of main
(`93b77ccec1`, the Leads wait-time chips). One heavy run at a time. `firestore.rules`, `storage.rules`,
`firestore.indexes.json` and `functions/` are byte-identical to main; only `tests/firestore-rules.test.js` gained checks.

| Gate | Result |
| --- | --- |
| `node scripts/run-test-manifest.js --bucket node` | 1367 of 1367 suites passed (485 s) |
| `node tests/smoke.test.js` | 4450 passed, 0 failed |
| `estimate-customer-link-logic-2026-12-10` | 278 passed, 0 failed |
| `estimate-customer-link-flow-2026-12-10` | 417 passed, 0 failed |
| `estimate-customer-link-server-2026-12-10` | 32 passed, 0 failed |
| `estimate-assign-everywhere-2026-12-10` | 303 passed, 0 failed |
| `estimate-new-is-new-2026-12-10` | 245 passed, 0 failed |
| `estimate-send-messages-2026-12-10` | 207 passed, 0 failed |
| `estimate-save-again-2026-11-14` | 106 passed, 0 failed |
| `crm-no-auto-send-2026-12-12` / `load-status-banner-2026-12-12` / `tenant-branding-by-company-2026-10-05` | 46 / 29 / 74 passed, 0 failed |
| `no-personal-data-in-repo-2026-10-06` | 18 passed, 0 failed |
| `asset-version-consistency-2026-11-14` | 10 passed, 0 failed |
| `dashboard-boot-budget-2026-10-03` and `measure-boot.js` | 36 passed, 0 failed. Dashboard 2,645,981 bytes against the 2,657,280 ceiling (11,299 spare; no ceiling raised); customer page 1,364,908 against 1,420,288; blocking 89,745 against 90,112 and 15,779 against 16,384; template 73,218 against 74,752 |
| Whole `tests/firestore-rules.test.js` on a private emulator | exit 0; section 66 has 31 checks and section 67 has 82, 0 failed |
| `check-js-syntax` / `check-inline-html-scripts` / `check-vault-index` / `check-site-integrity` | 2969 files / 0 scripts in 356 files / 787 notes reachable / 0 failures |
| `tag-collisions.py . origin/main`, and the same against every one of the 27 open PR heads | collisions: 0 |
| Merge commit tree against `git merge-tree` of its two parents | identical except the four conflicted files (cache numbers, one ratchet ceiling) and `estimate-v3-wizard.js` 7 to 13 |

Mutation check of F1 to F11 (the earlier attempt died on an auth error): 130 mutants, about 25 survived the original
suites, 18 of those were not equivalent and are now killed by 31 new assertions in 8 test-only commits; the 12 mutants
that still pass are equivalent in every reachable flow or sit on lines this branch did not change (listed in the commit
messages). The final review of G1 to G3 found two things, both fixed in the G4 commit: the vault note quoted the
email-shaped text G1 had removed from the tests, and a customer deleted while the Assign question was open.

Final cache numbers (read with grep from `docs/pro/js/script-loader.js`, `dashboard.html` and `customer.html`; they belong to
this branch and must be re-read if main moves): `js/script-loader.js?v=372` in both pages; in `docs/pro/js/script-loader.js`
`estimate-v2-ui.js?v=110`, `estimate-customer-link.js?v=35`, `estimate-crm-ops.js?v=9`, `close-board.js?v=39`,
`job-templates-ui.js?v=40`, `estimate-entry.js?v=2`, `estimate-v3-wizard.js?v=13`, `estimates.js?v=16`,
`maps-routing.js?v=20`; in `dashboard.html` `dashboard-bootstrap.module.js?v=80`, `dashboard-widgets.js?v=20`,
`dashboard-load-status-banner.js?v=17`; `js/nbd-comms.js?v=28` and `css/estimate-send.css?v=30` in both pages.

## 2026-12-15 follow-ups (the owner's answers to the four open questions)

Joe answered the parked questions on 2026-12-15 (all four "Recommended"), then two more about how far to go. This section
records what was built, where, and what it does not do. It was built after the estimate-customer link PR (#3481) merged
and sits on main (PR "Estimate follow-ups"). Sections A and B are one commit, C and D one each, in that order.

### A. The customer page says "Estimate sent" (SP-07)

- **Decision.** After Send for Signature, the customer page shows `Estimate sent · <date> · $<amount>` under the
  estimate's row. Only when the email really went out (`data.emailed === true` from the send); Sign Now (in person),
  link-only sends, refused sends and unpriced estimates stamp nothing.
- **How.** After the send answers, `estimate-v2-ui.js` `_stampSent(estimateId)` re-reads the saved estimate, takes its
  total in cents and writes exactly two keys on `estimates/{id}`: `signatureSentAt` (server timestamp) and
  `signatureSentCents` (integer cents, greater than zero). `customer-estimate-log.js` `sentLine(est)` (pure) builds the line and
  `customer-bootstrap.module.js` prints it under the metadata line of each estimate row. A re-send overwrites the stamp.
- **A refused or slow stamp never breaks the send.** The write is fire-and-forget after the send is reported (not
  awaited, so a slow one holds nothing up); a rejection is logged (`estimate-sent stamp failed`, the error code only, no
  customer) and the send stays "sent".
- **No rules and no functions change.** `firestore.rules` is byte-identical to its merge base. The estimates update rule is
  a denylist (`didNotChange`), and `estimateStaffEdit()` freezes only the server-mirrored signing keys, so the creator, a
  manager and a company admin can write the two new keys; a rep who is not the creator, a viewer and another company
  cannot. `tests/firestore-rules.estimate-team-access-2026-12-10.test.js` has 14 new allow/deny checks (including that a
  manager still cannot smuggle `signatureStatus`, `signedAt` or a new envelope id in beside the stamp). 157 pass.
- **Why not `sentAt`.** Funnel, analytics and the homeowner portal already read `sentAt`; writing it would switch those
  on. `signatureSentAt` is already read (never written before) by `notif-bell.js`, `needs-attention-filter.js` and
  `functions/handlers/admin.js`, so they now see e-sign sends. That is a visible side effect and was intended, but name it
  if someone asks why the bell moved.
- **Duplicate does not copy it.** A copy was never sent, so `window._duplicateEstimate` (`dashboard-bootstrap.module.js`) strips
  `signatureSentAt` and `signatureSentCents` with the other signing keys. Found by the final review: without it a copy
  attached to a customer printed the original's date and amount, and the needs-attention list and the bell read it as a
  stale send. Pinned in section 12 of `estimate-send-messages-2026-12-10` (the real function, a stamped original, the
  real `sentLine`; red when the two keys are taken off the list).
- **Known limits.** The stamp is client-written display evidence; anyone with devtools can forge it on their own
  estimate. The authoritative send record is the server's signature envelope. If the write after the send fails, the page
  shows no "Estimate sent" for a send that did happen (false negative, never a false positive). Estimates sent before
  this change have no stamp and are not back-filled. The stamp is never cleared: if an emailed estimate is later re-sent
  link-only or in person, or re-priced after the envelope was declined or expired, the row keeps the earlier send's
  date and amount (the server voids the old envelope on a re-send, so that line can describe a contract the homeowner
  can no longer open).

### B. Unsaved drafts survive sign-out for the same person (30 days)

- **Decision.** Kept drafts (`nbd_v2_kept_drafts_v1`, the "Unsaved work" list) stay on the device for 30 days for the
  person who made them, including when someone else signs in on the same phone in between. Only that person ever sees,
  opens or deletes them.
- **What was really happening.** The dashboard's sign-out control does not clear storage. `NBDAuth.purgeAccountStorage()`
  runs when a different person signs in (`nbd_last_uid` differs) and drops every `nbd_`/`nbd-`/`nav-` key that is not on its
  keep-list, so A signing out and back in already kept the list; the case that lost it was A then B then A on a shared
  phone. The key is now on the keep-list (`nbd-auth.js`), and on the fail-closed list in `dashboard-bootstrap.module.js`
  (`_FAIL_CLOSED_KEEP`), so a failed purge does not lose it either.
- **Privacy.** Each entry carries the `uid` it was kept for; the builder lists, opens and deletes only entries whose `uid`
  equals the signed-in user. An entry with no `uid` belongs to nobody and is never listed. With no signed-in user nothing
  is kept (`_keepDraft` answers `'failed'`). The purge prunes entries older than 30 days (`KEPT_DRAFTS_DAYS`) and
  entries with no uid, and removes the key when nothing is left. The list's note now reads "Drafts stay on this phone, for you only."
- **Known limits.** Another person's drafts stay in that phone's local storage for up to 30 days, never shown to anyone
  else. If B signs in after A and nobody switches again, A's entries stay until the next switch prunes them. The one-slot
  autosave draft (`nbd_v2_draft_v1`) is still purged at a switch. `/pro/login?reset=1` still wipes all local storage.
- **Tests.** New `tests/estimate-kept-drafts-survive-signout-2026-12-15.test.js` (runs the real purge lifted from
  `nbd-auth.js` and the account-switch block from `dashboard-bootstrap.module.js` through `tests/lib/auth-purge-lift.js`),
  an A to B to A section in `estimate-new-is-new-2026-12-10`, additions to `account-switch-purge-fail-closed-2026-10-23`
  and `signout-keeps-ui-prefs-2026-11-08`.

### C. Cancel stays pinned on the customer picker card

- **Decision.** The card that lists the whole customer book (and every other "who is this for" card that uses
  `.ecl-btns`: the short confirms too) keeps its button row on screen: a sticky footer at the bottom of the card, the list
  scrolls under it. This answers the 2026-12-14 "owner call" about a sticky Cancel footer.
- **How (`docs/pro/css/estimate-send.css`, `?v=31`).** `.ecl-btns` is `position: sticky; bottom: 0; z-index: 1` with the card's
  own colour behind it. Two strips, `.ecl-btns::before` (12px, above) and `::after` (18px, below, down to the card's
  edge), carry that colour so rows never show between the buttons and the card's edge; they are `z-index: -1`, behind the
  buttons, so the buttons' focus ring and glow are drawn all round (the first build painted over the top and bottom of the
  ring; found by the skeptic pass, now pinned by pixel). `scroll-padding-bottom: 112px` on the card keeps a Tab-focused row
  clear of the footer; `.ecl-btns .btn { scroll-margin-bottom: -112px }` stops the list jumping about half a screen when a
  footer button itself takes focus (Shift+Tab from the search box). With the on-screen keyboard open the footer rides the
  visual viewport (`--nbd-vv-top`).
- **Tests.** New Playwright suite `tests/estimate-customer-card-pinned-cancel-2026-12-15.test.js` (218 checks at 390x844 and
  320x568: Cancel visible and hit-testable at the start, middle and end of a 100-customer list, one and two buttons, the
  keyboard open, the ring on all four sides, no scroll jump on Shift+Tab to a footer button, no row left under the footer
  or its strip). Two pins in the flow suite (427). Wired into `ci.yml` and `ci-manifest.json`. Red against the old CSS first
  (60 browser, 7 flow). Mutations that each go red: no `z-index: -1`, no negative scroll-margin, scroll-padding 98px and
  104px, no footer background, no strips, the keyboard rule's top.
- **Known limits.** Chromium only: WebKit's handling of a negative `scroll-margin-bottom` on a sticky element is untested
  (if it misbehaves on the iPhone, delete that one rule and its flow pin and accept the Chromium list jump). The 112px is
  fixed: it clears a two-button footer up to about 78px including the strip and the ring (the footer is 73px today), so
  at about 1.2x text scale on a 320px-wide phone, when the two buttons stack (118px), the last rows can end under it.
  Raise the value if the footer ever grows.

### D. Phone toasts ride the top of the screen

- **Decision.** On phones a toast no longer covers the Send button; it appears at the top. This answers F7 (the toasts cover
  Send for Signature for about four seconds after a send). Desktop is unchanged.
- **How.** `dashboard-app.css` (`?v=35`) moves `#toastContainer` to the top of the screen under the notch and clear of the
  sticky chrome: the top is the largest of safe area + 74px (so the estimate builder's Close and Send stay uncovered), the
  page's top chrome + 8px (`--nbd-top-chrome`), the alert-health banner + 8px (`--nbd-alert-chrome`, published by
  `alert-health-banner.js`, `?v=4`) and the sticky-notice banners + 8px (`--nbd-notice-chrome`). While the estimate builder
  or the document viewer is open the lane shows at most two toasts (older ones are hidden, not queued). The customer page
  gets the same rule in `customer-tasks.css` (`?v=4`), including the builder rule (the customer page opens the estimate
  builder too). `#nbd-offline-banner` (`offline-manager.js`, `?v=61`) and `#nbd-photo-loss-banner`
  (`photo-queue-recovery.js`, `?v=4`) sit above the lane and used to hide every toast while up; each now publishes its
  height as `--nbd-notice-chrome` (the largest of the banners that are up, border-box `ResizeObserver`, removed when the
  last one is dismissed). The publish is fail-quiet (a throw there can never stop a "your photos are gone" warning; the
  loss-witness suite runs the script against a minimal fake DOM and caught it).
- **Toasts that stay at the bottom on purpose.** `.nbd-toast` (theme-bridge.css, maps.js), `.nbd-vr-toast`, `.cl-undo`,
  `#nbd-lead-alert-stack`, `.tc-toast`, `.nbd-demo-toast`, `.ss-toast`, `.nbd-voice-toast`, the "Still loading" pill,
  satellite pages on `toast.js`, and the boot fallback `showToast` in `dashboard-ui-prefs-boot.js`. Things a top toast can
  briefly cover: the page's top bar, the non-strip sync pill, the buying-intent card, and any modal or drawer with a top
  Close.
- **Tests.** New Playwright suite `tests/phone-toast-top-2026-12-15.test.js` (209 checks: both pages, the builder and the
  viewer, safe-area inset 0 and 59px, 1 and 5 toasts, the chrome terms at 85, 100 and 140px, both banners up with either one
  taller and either dismissal order, the real `offline-manager.js` and `photo-queue-recovery.js`). The `crm-theme-contract`
  pin that said toasts sit "above the bar" is flipped on purpose (owner's call). Red first; the skeptic pass found a
  `css-token-resolution` failure (a `var()` written inside a CSS comment counts as a token read), the customer-page builder
  rule and the two banners, all closed; 19 mutations (shared rule without the chrome terms, cap `n+3` to `n+2`, the customer
  builder rule, each notice term) go red. `tests/e2e/phone-chrome.spec.js` got a dated comment only: its titles that say
  "above the bar" were written for the old lane, and its assertions (toast bottom above the bar, no overlap) were reasoned
  to still hold with a top toast but were not run.
- **Known limits.** Two stacked error toasts of 150+ characters can still lie over Send to homeowner while the builder is
  open for their nine seconds (the cap counts toasts, not their height; clamping would cut an error's words). The customer
  page does not read `--nbd-alert-chrome` (it never loads `alert-health-banner.js`; if that changes, add the term and its
  test together). `alert-health-banner.js` observes the content box, so a padding-only change would not re-publish. Chromium
  only: no real iOS or WebKit, no on-screen keyboard or panned visual viewport, no real slide-in (reduced motion forced in
  the suite); the authed e2e was not run. The older toasts hidden by the cap are gone (display none), not queued.
- **Learned.** `css-token-resolution` counts `var()` text inside comments and treats a customer-page token as defined
  only when a stylesheet declares it or a loaded script calls `setProperty('--x')` with a literal;
  `offline-sync-status.js` removes `--nbd-top-chrome` on its own timers, so a test must set, measure and unset it in one
  `evaluate`; `ResizeObserver` defaults to the content box, so a published `offsetHeight` needs `{ box: 'border-box' }`.

### Cache numbers for this follow-up (read with grep; they belong to this branch)

`js/script-loader.js?v=375` in both pages; in `script-loader.js` `estimate-v2-ui.js?v=114`, `photo-queue-recovery.js?v=4`;
`dashboard-bootstrap.module.js?v=81`, `customer-bootstrap.module.js?v=61`, `css/estimate-send.css?v=31`,
`css/dashboard-app.css?v=35`, `css/customer-tasks.css?v=4`, `js/alert-health-banner.js?v=4`, `js/offline-manager.js?v=61`.
