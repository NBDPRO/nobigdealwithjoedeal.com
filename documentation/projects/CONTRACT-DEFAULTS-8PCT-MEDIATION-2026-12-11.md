# Contract defaults: 8% simple interest and mediation first (2026-12-11)

Not a handoff. Sprint 1 (Dec 10 to Jan 8) item: the shipped legacy contract defaults still said what the Nov 18
attorney packet decided against. This change moves them to the decided wording. docClauseSetV1 stays OFF until
LegalShield review 1 comes back; nothing here touches the clause set or its flag.

## What changed

| Where | Before | After |
|---|---|---|
| `company-profile.js` `latePaymentChargeText` (all tenants' default) | `1.5% monthly finance charge` | `simple interest rate of 8% per year (not compounded)` |
| `document-generator-templates.js` invoice and Payment Agreement fallbacks | same 1.5% text | same 8% text |
| `doc-preflight.js` payment-schedule Terms literal | `Late payments subject to 1.5% monthly finance charge.` | `Late payments subject to simple interest at 8% per year (not compounded).` |
| `company-profile.js` `disputeResolutionClause` (NBD) | negotiation, then "mediation or binding arbitration under Kentucky law" | negotiation, then mediation before suit (mediator's fee shared), court only to protect a deadline, record or enforce a lien, or small claims; "Kentucky law governs this agreement." |
| `company-profile.js` `_NEUTRAL_LEGAL.disputeResolutionClause` (other tenants) | same, "under the laws of the state in which the work is performed" | same new text, that state's law governs |
| `dashboard.html` Settings placeholder | 1.5% text | 8% text |

Wording follows the attorney packet (`tests/fixtures/attorney-packet-2026-11-18.md`): LATE-1 (8% simple, plain
"interest", never "finance charge") and DISP-3 (mediation first, then courts, no arbitration). Cache keys bumped:
`company-profile.js` v15, `script-loader.js` v282, `document-generator-templates.js` v34, `doc-preflight.js` v30.

## Tests

Goldens re-recorded on purpose: `invoice-late-line-golden.json` (`invoice.default`, `pa.default` only) and
`clause-set-v1-golden.json` (the six `contract.*` hashes only; proposals, work authorizations and the e-sign PDFs are
unchanged). `invoice-late-line-v1` 46/46, `clause-set-v1` 271/271. `dashboard-boot-budget` and
`esign-signature-reachable` fail the same way on `main` before this change.

## Not done here, open

- A saved Company Profile override wins over these defaults. If Settings, Company Profile, Legal Text holds the old
  1.5% or arbitration text, it still prints. Check and clear it in production before the next contract goes out.
- The invoice still says "Accounts past 30 days may be subject to ..." while the decided clause says 15 days. With
  docClauseSetV1 on, the invoice prints the LATE-4 pointer line instead, so this ends at the flag flip.
- "Kentucky law governs" stays on NBD's Ohio jobs (it was "under Kentucky law" before). A question for review 1.
- Yelp: the lead-source pickers in `dashboard.html` still list Yelp. Removing an option blanks any lead already
  stored as Yelp and the next save overwrites it (see the comment above `qaSource`), so it needs its own change with
  an alias in `lead-source-roi.js` and friends, not a one-line delete.
- The feature turn-ons in Sprint 1 (Thursday 0.7.0, office planner, missed-call text, speed-to-lead, lien clock) are
  production switches (Firestore `feature_flags`, `agent_settings`, `messaging_controls`, and the Bland promote),
  not repo changes. See [NEXT_SESSION-2026-11-26-bots-roadmap](NEXT_SESSION-2026-11-26-bots-roadmap.md).
