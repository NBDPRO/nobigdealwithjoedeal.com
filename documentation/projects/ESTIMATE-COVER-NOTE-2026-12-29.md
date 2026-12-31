# A cover note on the estimate (switch `estimateCoverNote`), 2026-12-29

Ships off. On a cash estimate, "Write a cover note" drafts three to five friendly sentences to the homeowner. The person
reads it, changes it and taps "Use this note"; then it prints at the top of the estimate, its PDF, the deal page and the
shared estimate page, and is saved with the estimate.

| Piece | Where |
| --- | --- |
| What a note may never say, the plain note, the prompt | `functions/estimate-cover-note-logic.js` |
| The callable (draft, check) | `functions/estimate-cover-note.js` |
| The panel in the builder | `docs/pro/js/estimate-cover-note.js`, fetched only with the switch on or for an estimate that has a note |
| Keeping, saving and printing it | `docs/pro/js/estimate-v2-ui.js` (`_coverNoteText`), `estimate-finalization.js`, `close-board.js`, `functions/print/templates/estimate.hbs`, `functions/portal.js` |
| The lock | `firestore.rules` `coverNoteOk`, `functions/deal-acceptance.js` (`coverNoteSentId`) |
| Tests | `tests/estimate-cover-note-2026-12-29.test.js`, `tests/firestore-rules.test.js` 29f |

- The estimate owns every price. The ask carries a first name, the company, the one-line scope, package names and work
  lines; the server drops any line with money or warranty words before the model sees it.
- Refused in a draft or in the person's own words: money, percent, payment or discount words, warranty or guarantee
  words, insurance or claim words (the existing filters), a day, date or length of time, a link, and any number that is
  not on the estimate. A refused draft is replaced by the plain note.
- A note prints only on the estimate it was approved for. If the scope or packages change it comes off until it is read
  and approved again. A Single Quote leaves off a note that names packages.
- Signed, out for signature, emailed, shared or on a deal link: the note is locked. "Save as copy" starts a new one.
  A PDF the person downloads and sends themselves leaves no mark, so it does not lock the note.
- No note on an insurance estimate, or for a customer with a claim on file. The signed contract does not carry it.
