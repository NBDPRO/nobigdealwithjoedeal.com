# The estimate check (J-104, 2026-12-29)

Every estimate PDF is read before it opens. When something looks wrong the rep sees a numbered list and picks
"Go back and fix it" or "Open it anyway". It changes no price and no wording.

- **Rules:** `estimateFindings()` in `docs/pro/js/doc-send-checks.js` (twin in `functions/`), the module that already
  checks contracts. Facts in, a list out.
- **Facts and the question:** `docs/pro/js/estimate-check.js`. Each caller loads it when a PDF is made. It is in no
  `ScriptLoader` bundle: those lists are boot bytes, and the dashboard is a few bytes from its blocking ceiling.
- **What the server PDF really printed:** `renderPdf` returns `printed` (text and table rows) for the estimate template.
- **Test:** `tests/estimate-pdf-check-2026-12-29.test.js`, one section per rule, then the real papers.

## What existed before

None of the nine ran on an estimate PDF. Close relatives: the contract send check (blank price, legal name,
placeholders; off unless its flag is on), the Quick Quote word list, `_unpricedRefusal` on save and send, and
`minRoofNote`, which prints the roof size.

## How a right $0 is told from a wrong one

Right: the row prints "Included"; its name says included, optional, free or no charge; or its quantity is 0 (a size
the job does not use). Anything else at $0.00, or a dash in the Line Total column, is flagged.

## What each paper still lacks

These are template gaps, the same on every estimate, so they are said once in a small note and never asked about.
They are listed in `PAPERS` and pinned by the test: fix the template, and the test asks for the entry to go.

| Paper | Lacks |
|---|---|
| Server PDF (Customer Total, Single Quote) | company legal name (#3474, with the attorney) |
| The same copies drawn in the browser (server down) | legal name, final contract sentence |
| Itemized copy and insurance scope | legal name, final contract sentence, roof size behind a minimum price |
| Claim version, plain scope | legal name |
| Customer page, Export PDF | warranty sentence |
| Classic builder, Export PDF | all four: warranty sentence, final contract sentence, legal name, email |

The standard "We pull the roofing permit" sentence also prints on a job marked no permit. A permit *line* on such a
job is asked about; the sentence is a note.

## What it cannot judge

- The price per square on a saved estimate that is reopened: the estimate keeps its prices, not the rate behind them.
  The same goes for a Job Template roof package, which is one lump line. A live per-square quote is checked.
- A permit when nobody answered the permit question.
- Text that is whole in the document but hidden by the page layout.
- The company's own pages added around an estimate (Template Builder).

## Left out on purpose

The e-sign contract and the Quick Quote have their own blocking checks. The Internal View and the build scope are the
company's own copies. A Proposal is itself the contract, so the "sign the final contract" sentence is not expected on it.
