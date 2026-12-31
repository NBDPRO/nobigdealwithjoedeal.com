# Commissions on job profit (flag `jobCommissions`), 2026-12-29

Build plan item ADD-10. Ships dark. Builds on the [Job Profit](CRM-LAYOUT-JOB-PROFIT-2026-12-27.md) sheet. The
canvasser share of money collected is unchanged and separate.

| Piece | Where |
| --- | --- |
| Rules, pure | `functions/job-commissions-logic.js` |
| The callable | `functions/job-commissions.js` |
| The sheet on the server | `functions/job-stack-logic.js`, `functions/job-statement.js`: byte-identical copies of the browser's |
| Plans, approvals and lines | `companies/{id}/commission_plans/{uid}`, `companies/{id}/commission_jobs/{leadId}`: server only, no client rule |
| Screen | `docs/pro/js/commissions.js`: Settings > Profile > Commissions |
| Tests | `tests/job-commissions-2026-12-29.test.js` |

## What a person earns

- **Percent of the contract**: of the money collected, up to the approved total.
- **Percent of job profit**: of money collected less every cost and card fee on the sheet. Costs come out first, so a
  part-paid job can earn nothing yet.
- **Flat amount**: once the approved total is collected in full.
- Sales tax is taken out first. Two people can split a job: each gets their share of their own plan.
- Never below zero, and nothing is ever taken back.

## Approving

Only the owner, and only a finished job with no cost missing and an approved total. The figures are kept with the
approval. A later cost or payment shows "Changed since approved" and changes no line. Approving again adds the
difference over what was already paid, on the plan the job was first approved with. A paid line is never changed. "Mark
paid" is a note: no money moves, and no expense is logged.

## What a rep sees

Their own lines with an amount, by month, and nothing else. A percent of profit is shown without the rate or the share,
because either one beside the amount gives the job's profit away. A job that earned nothing isn't shown to them, since a
$0 on a profit plan says the job lost money. Somebody who was told their profit percent out loud can still divide.

## Turning it on

`jobCommissions: true` on the owner's `feature_flags/{uid}`, then on each rep's who should see a statement.
