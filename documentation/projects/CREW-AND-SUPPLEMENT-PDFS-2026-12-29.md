# Crew sheet PDF and supplement packet PDF (2026-12-29)

Two more PDFs from one job, made on the server. Switched off: flag `crewSupplementPdfs`, per login
(`feature_flags/{uid}`), checked in the browser and again in `renderPdf`.

## What a user sees with the switch on

A "Job PDFs" panel on the customer page, right under "From the signed estimate":

- **Crew sheet PDF**, once an estimate is signed.
- **Supplement #N packet PDF**, one for each saved supplement.

Each opens in the viewer and is kept in the customer's Documents. Nobody is sent anything. If the server can't make
one, the page the browser has always printed opens instead and the panel says so. If the server refuses, its reason
shows and nothing opens.

## How it is built

| Piece | File |
|---|---|
| Who may, which records, photos, filing | `functions/job-paper-pdf.js` |
| What the crew sheet says | `functions/crew-sheet-pdf.js` |
| What the packet says | `functions/supplement-packet.js` |
| What it says about each photo and the storm record | `functions/supplement-evidence.js` |
| Drawing | `functions/print/templates/crewSheet.hbs`, `supplement.hbs` and their `.css` |
| The panel | `docs/pro/js/job-pdfs.js`, loaded by `production.js` |

No new Cloud Function: `renderPdf` takes the templates `crewSheet` and `supplement` with `job: { leadId, estimateId | supplementId }`.
A `payload` sent with them is thrown away.

**The crew sheet runs the browser's own code.** `build-scope.js` was split into `describe()` (what the page says) and
`format()` (the HTML, unchanged). The server runs `describe()` from byte-identical copies in `functions/`:
`plain-scope.js`, `build-scope.js`, `roof-systems.js`, `crew-spanish.js`, plus `functions/data/crew-catalog.json` (each
code's kind and code sections). After changing one of the browser files, or adding a catalog code, run:

```bash
node scripts/sync-crew-sheet.js
```

The test fails until you do.

## What never goes on them

- **Both:** each module builds its payload from named fields only, so a new field on a record stays off the paper.
- **Crew sheet:** prices, costs, margin, homeowner phone and email, claim number, deductible, the office's lines (permits,
  steep and height charges). Typed words (access, crew notes, line notes) lose money, contacts and any sentence about
  price, payment, the claim or the insurer, and the rep is told how many were left off.
- **Packet:** our unit costs, markup, margin, internal notes, photo captions, GPS positions, fingerprints and file addresses. A line shows its
  amount and not the material and labor split the browser letter prints, because the labor half is what labor costs
  the company. Amounts and totals are the same as the letter's.
- **Homeowner portal:** neither kind can be shared there (`functions/portal-doc-policy.js`).

## Photos by place, the photo log and the storm record (same day)

- **Photos** print grouped by the place saved with each one (what the person picked, else a place tag they put on it; a
  guess is never used), in the order of a walk around the house. Numbers run straight through, so "See photos 4 and 7"
  points at the right pictures.
- **Photo log** at the back: number, place, date and time taken, who added it, and whether the original file is kept.
  An upload date is never shown as the day a photo was taken: it says "Date not recorded". The record holds who added a
  photo, not who held the camera, so the column is "Added by". "Kept" needs the fingerprint on the record
  (`photo-original.js`) and a file of that same size in storage now.
- **Storm record** prints only when the server saved one on the customer (`leads/{id}/storm_proofs`, the Storm Proof
  button). What a rep attached by hand (`stormEvents`) is not one. One from before Dec 28, 2026 on the NOAA feed is left
  out ([HAIL-MARKS-2026-12-27](../audit/HAIL-MARKS-2026-12-27.md)) and the rep is told. It never says what caused damage.

## The supplement writer (same day, its own switch)

Flag `supplementWriter`, off, per login. In the supplement window each line gets a box for its own words, the letter gets
a box for an opening, and "Draft the words" fills them for the person to change. Nothing is saved until they press Save
Supplement. The opening prints under the greeting on both the browser's letter and the packet.

| Piece | File |
|---|---|
| The boxes and the button | `docs/pro/js/supplement-writer.js`, loaded by `supplement-ui.js` only with the flag on |
| Who may ask, the photos' places, the fallback | `functions/supplement-writer.js` (callable `supplementDraft`) |
| The prompt and every check | `functions/supplement-writer-logic.js` |
| Model, gate, spend | `ai-models.js` route `supplement-draft`, `ai-client.js`, `ai-gate.js`, `ai-spend.js` |

The model gets the line's name, quantity, picked reason, typed note, code section and photo places, fenced as data. It
gets no price, cost, homeowner name, address, claim number or carrier. Code drops any sentence with a figure, unit,
cause, place, maker, code section or photo the line doesn't have, any word about the policy, coverage, payment, approval
or the claim, and anything the claim wording filter takes out. With no AI, or nothing left, the letter prints the reasons
the person picked, as it always has. Before switching it on, run the eval:
`node tests/ai-evals/run-evals.js --routes supplement-draft` (live, costs a few cents).

## Choices made

- The crew sheet leaves out start and delivery dates: a saved PDF can't move when the schedule does. The job sheet text
  under Send to sub still carries them.
- The packet names lines as the supplement does. The plain trade names (`plain-scope.js`) wait on the attorney.
- Spanish prints only where it prints today: a crew with it on, once a fluent speaker has marked the words as read.

Tests: `tests/crew-and-supplement-pdfs-2026-12-29.test.js`, `tests/supplement-photo-log-and-writer-2026-12-29.test.js`; both papers are also in `tests/costs-never-reach-customers-2026-12-29.test.js`.
