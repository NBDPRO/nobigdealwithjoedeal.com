# Edit and find any expense, and a $0 lead spend month (J-094, 2026-12-28)

Two gaps JFK hit in live use of NBD Pro.

## Expenses

Before: the list stopped at the newest 60 with no search, and a saved cost could only be deleted.

- **Find:** one search box (supplier, customer, note, day, amount with or without tax, bank reference), a category and a month or year, over every loaded cost. "Show 60 more" and "Show all". The page still loads the newest 1,000 costs; past that it says so. Code: `filterExpenses` in `docs/pro/js/expenses.js`.
- **Edit:** `docs/pro/js/expense-edit.js`, loaded on the first press. Amount, sales tax, date, supplier, category, job, paid from and note. The app adds sales tax on top of the amount, so the form shows the total before saving.
- **Who:** only the person who logged the cost (the rule in `firestore.rules`). No rule changed. A cash payout opens its own editor.
- **History:** each save adds one `editLog` entry: `{ at, by, what: 'edit', source: 'expenses', note, changes: [{ field, from, to }] }`, 25 at most.
- **Job cost or overhead** is worked out again only when the job or the category changes.
- **Not offered:** turning a cost into a credit, and bringing back a voided cost. A cost changed or voided elsewhere while the form was open is not written over.

## The import still recognises an edited cost

`firstSaved` on the row keeps the payee, day, amount, tax and way of paying it was first saved with. `ledgerRow` and `classify` in `expense-import-logic.js` (both copies) match a file line on those as well as on today's values, and `functions/expense-import.js` also looks a line up by its own row id, so a cost moved to another month is still found. A bank reference still decides on its own, as before.

## Lead spend

An amount of 0 in the billing CSV (Sunday review and Catch up) sets that month to $0. A blank or a word is still skipped. The preview shows the figure each month replaces. The "spent, no leads" weekly alert no longer fires on a $0 month.

Not done: viewing and editing months older than the last three on the Sunday review.

Tests: `expense-edit-zero-spend-2026-12-28.test.js` (rules, server) and `expense-edit-ui-2026-12-28.test.js` (the screens; CI keeps the pictures).
