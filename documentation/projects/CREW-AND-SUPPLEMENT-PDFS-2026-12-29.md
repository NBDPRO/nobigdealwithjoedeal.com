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
- **Packet:** our unit costs, markup, margin, internal notes, photo places, captions and file addresses. A line shows its
  amount and not the material and labor split the browser letter prints, because the labor half is what labor costs
  the company. Amounts and totals are the same as the letter's.
- **Homeowner portal:** neither kind can be shared there (`functions/portal-doc-policy.js`).

## Choices made

- The crew sheet leaves out start and delivery dates: a saved PDF can't move when the schedule does. The job sheet text
  under Send to sub still carries them.
- The packet names lines as the supplement does. The plain trade names (`plain-scope.js`) wait on the attorney.
- Spanish prints only where it prints today: a crew with it on, once a fluent speaker has marked the words as read.

Test: `tests/crew-and-supplement-pdfs-2026-12-29.test.js`; both papers are also in `tests/costs-never-reach-customers-2026-12-29.test.js`.
