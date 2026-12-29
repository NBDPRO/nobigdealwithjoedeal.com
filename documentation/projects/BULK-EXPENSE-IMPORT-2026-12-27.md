# One-file cost import (flag `bulkExpenseImport`), 2026-12-27 (J-085)

Load a year of business costs from one CSV: overhead with no job, refunds, and no
duplicates. Every row is shown before anything is saved. Ships dark. With the flag off
the older per-row import opens, unchanged. No real cost is in this repo.

## What it does

1. Expenses, **Import costs (CSV)**, pick a file. Up to 500 rows, 1 MB.
2. Every row lands in one of five places:

| Tab | Meaning | Saved? |
|---|---|---|
| Ready | nothing in doubt | yes, on the one button |
| Needs an answer | unknown customer, no job on a job-cost category, no category, unknown payee, a cost type that disagrees | no, until answered here |
| Check these | looks like one already logged, a lead fee already on a customer card, identical charges in the file, a row the file marks for review | only on a yes |
| Already in | same bank reference, or same payee, date, amount and way of paying | no |
| Can't read | bad date, bad amount, a full card number | no |

3. One button, one yes. The server saves every chosen row or none.
4. **Undo** takes a whole import back out of every total. It marks the rows voided
   (`deleted: true` plus an `editLog` line) and deletes nothing.

## Rules that matter

- **An unknown job never becomes overhead.** A row is overhead only when the job cell is blank
  and the category is an overhead one, or when the file or the person says Overhead.
- A blank job on materials, a sub or another job-cost category waits for an answer.
- A negative amount is a refund. It is stored positive with `entryType: 'credit'` (see
  [COST-CREDITS](COST-CREDITS-2026-11-03.md)) and needs `costCredits` on.
- A yes answers one question about one row. If the server finds a new problem with that row,
  the old yes does not cover it, and nothing in the file is saved until the person looks.
- Unresolved rows are not stored. "Download what's left" writes them out in the same columns;
  loading that file later, or the whole file again, adds only what is new.
- A total from the bank includes sales tax; a cost typed by hand may keep the tax apart. Both are
  compared on the total with tax.

## Where the code is

- `functions/expense-import-logic.js` and its byte-identical twin in `docs/pro/js/`: reading,
  sorting, totals. The browser shows the result; the server runs it again.
- `functions/expense-import.js`: `expenseImport` callable (`commit`, `list`, `undo`). Owner or company
  admin only. Reads the live ledger inside the transaction that writes, so two screens saving at
  once can't both win. Row ids are a hash of company and row, so a retry can't add a second copy.
- `docs/pro/js/expense-import.js`, `docs/pro/css/expense-import.css`: the screen. `expenses.js` loads
  them on the first press, so nobody without the flag downloads them.
- `expenseImports/{companyId}_{batchId}`: one record per import, server-only (no Firestore rule opens it),
  covered by account erasure (`functions/integrations/user-owned.js`).

## Where imported rows show up

- Expenses, the Money P&L, Analytics and Month close: yes, like any other cost.
- Job Profit and every margin: job-linked rows only. Overhead rows never reach a job.
- Monday money email: overhead rows change nothing in it. Its lead spend comes from the
  owner's monthly spend setting, not from expenses. Job-linked rows can move a margin.
- Monthly overhead email (the 1st): yes, for the month the cost is dated.
- The Expenses list shows the newest 1,000 costs. Past that, older months need the export.

While here: the monthly overhead email, the customer page's cost line and the lead source
table counted a voided cost. They skip it now.

## Turning it on

Set `bulkExpenseImport: true` on the owner's `feature_flags/{uid}` after the functions deploy. Nothing
is loaded by the flag. To back out, set it to false; past imports stay and the old import returns.

## Tests

`tests/bulk-expense-import-2026-12-27.test.js` (rules and server; also passes on the Firestore
emulator with `FIRESTORE_EMULATOR_HOST` set) and `tests/bulk-expense-import-ui-2026-12-27.test.js` (the
screen in Chromium, pictures kept as the `expense-import-screens` artifact).
