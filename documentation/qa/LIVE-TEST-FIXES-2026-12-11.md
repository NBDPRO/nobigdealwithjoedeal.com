# Live-test fixes — 2026-12-11

Source: Jo's Dec 10 live test (NBD-0133, NBD-0256, NBD-0223). Code, UI and test fixes only; no live Firestore data was touched.

## Fixed
| # | Problem | Fix |
|---|---------|-----|
| 1 | `HEAD /pro/nosw.txt` 404 on every load | `docs/pro/nosw.txt` ships `off`; the three probes use GET and treat only a body starting `kill` as a kill ([README-killswitch](../../docs/pro/README-killswitch.md)) |
| 2 | Sentry 429s | `sentry-init.js`: dedupe by error, 20 events per page load, pageload traces once per tab per 5 min, client reports off |
| 3 | "0 customers" flash | dashboard sub-line says "Loading customers…" until leads land |
| 4 | Archived / Deleted stuck on Loading | 10 s timeout into a retryable error; empty resolves to the empty state |
| 5 | Checklist 0/11 on closed jobs | header "Closed ✓", rows folded |
| 6 | AI SMS/Email send at once | review-and-edit sheet (`send-confirm.js`), fails closed |
| 7 | Claim facts buried in notes | `customer-live-fixes.js` finds carrier / claim # / deductible, fills only blanks on a tap; two carriers flagged, never guessed |
| 8 | Duplicate overdue tasks | server voice consumer skips tasks matching an open one; customer-page add refuses an exact open duplicate; closed jobs offer "Close N reminders" |
| 9 | Carrier mix-ups in call summaries | prompt `analyze-v4` gets the carrier on file as fenced data, must name only what was said, flags differences; lead gets `callCarrierConflict` |
| 10 | Closed service job | card: reopen, start a roof / insurance job (history kept), missing street / email warning |
| 11 | Estimates detached | finds the user's own estimates with no `leadId` matching the name or street; "Attach to this customer" |
| 12 | Invoice math | voided hidden behind a toggle; Owed = sent only; drafts shown apart |
| 13 | Secondary contact | decision-maker row with call / text (calls logged) |
| 14 | `?v=` collisions | all bumped assets use 60, above every number in the open PRs |

## Needs Jo
- Boot budget raised: dashboard 2623 to 2625 KB, customer 1385 to 1387 KB (`dashboard-boot-budget` test), pending Jo's OK.
- "Reopen job" targets: service goes to `install_complete`, warranty to `warranty_repaired`, everything else to `final_payment`.
- Sentry policy (cap, once-per-5-min pageload) and `nosw.txt` semantics.
- Orphan-estimate heuristic (name or street match, own estimates only).
- Task dedupe covers the voice consumer and the customer-page add only; smart-follow-up, promise, quick-capture and lead-event creators are not deduped.
- Secondary contact is edited through a small inline form on the card, not the Edit Customer modal.
