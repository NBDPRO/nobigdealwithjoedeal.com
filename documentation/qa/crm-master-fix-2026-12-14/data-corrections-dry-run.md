# Data corrections for 22 CRM records: dry run for Joe's OK (2026-12-14)

Section 4 of the CRM master fix list (2026-12-14, JFK's list from the Dec 13-14
sweep) names 22 rows of customer records whose data needs correcting. Nothing is
applied: this is the dry run Joe approves from. Branch
`claude/project-thread-1f9ib8-data`.

## What was built

- `scripts/data-corrections-2026-12-14.js`. A manifest of the 22 rows (30
  records: row 13 has eight, row 22 two duplicate candidates), each field with
  its current value, proposed value and kind:
  SET (a proposed change), LOG (add a missing invoice / estimate / payment),
  JOE DECIDES (a decision, no change proposed) and CHECK (verify only).
  - **Dry run by default; no apply path.** `--apply` / `--write` are refused,
    with or without `--approved` (CLAUDE.md rule f). Approved rows get a separate,
    reviewed change that re-reads each current value before writing.
  - **Live mode (default)** reads with Application Default Credentials, the same
    way `scripts/agent-keys-health.js` does: for each NBD number, the lead
    (`leads` where `customerId` == the number, NBD's company only), its invoices,
    estimates and open tasks. All reads go through a read-only wrapper with no
    write methods on it.
  - **`--offline`** uses the fix list's "Current" column and says so on line 2:
    "offline: current values are from JFK's fix list (Dec 13-14), not read from
    Firestore; run on Joe's PC with ADC for live values".
  - The fix list's part C (stale leads and reminders) is Joe's call and is not
    included.
- `tests/data-corrections-dry-run-2026-12-14.test.js` (node bucket, 18 checks): the
  default run makes no writes against a stub db whose every write method records
  the call; `--apply` is refused in four spellings and never touches the db; the
  read-only wrapper has no write method; all 22 rows are present; decision rows
  are JOE DECIDES; the manifest holds no phone number or email.
- Output: [data-corrections-dry-run-output.txt](data-corrections-dry-run-output.txt)
  (offline mode). Totals: 22 rows, 30 records, 55 field lines: SET 12, LOG 16,
  JOE DECIDES 21, CHECK 6.

## Privacy choice

This repo is public. The committed manifest and output name customers by
initials and NBD number only, the house style of the audit notes. Document
numbers that carry a surname (invoice and estimate numbers) and the two
addresses show as placeholders. Live mode prints the real names and numbers it
reads to Joe's terminal only. Offline, `--private <file>` (default
`.local/data-corrections-2026-12-14.private.json`, gitignored) fills them in from
a local file. No phone number or email is read or printed.

## Rows that wait on Joe

Every row needs Joe's OK. The ones that are his decision, not a proposal:

| Row | Record | Joe decides |
|---|---|---|
| 1 | NBD-0267 | the true stage (Closed if paid in full and the job is done); close the "Paid in full - not closed" task after |
| 2 | NBD-0328 | confirm the $500 balance is not paid |
| 3 | NBD-0323 | was the $1,250 collected (Closed) or not (keep Final Payment); which reminders to clear |
| 4 | NBD-0345 | actual stage: Installing, Install Done or Final Payment |
| 8 | NBD-0181 | which of the two records to keep |
| 9 | NBD-0223 | whether the second property is lost |
| 11 | NBD-0254 | $900 or $999 |
| 13 | 8 records | Lost vs follow-up for each |
| 14 | NBD-0263 | was it quoted |
| 17 | NBD-0133 | house number 133 or 135 |
| 20 | NBD-0184 | actual stage (job value comes from the Drive estimate, not in the fix list) |
| 21 | NBD-0017 | the surname |
| 22 | NBD-0230 and the Tyler pair | duplicates: check only, no merge |

Unverified per the fix list's own notes: rows 6, 7, 8 ($2,400), 15.

## Not done

- No live read: this sandbox has no Firestore credentials. The live run (on
  Joe's PC: `node scripts/data-corrections-2026-12-14.js`) shows the real current
  values, so Joe can compare them with the fix list before approving.
- No writes, and no apply code.
