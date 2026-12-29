# Profit after the crew, beside the margin (2026-12-25, J-060)

**Before.** The builder's margin costed labor from the estimate's lines. What a job really pays its crew depends on
who does it, and nothing on the screen said.

**Now.** Under the margin, the owner picks who does the work:

| Pick | The crew is paid | The line says |
|---|---|---|
| My own crew, by the day | people x days at the company's day rates | Profit per crew day |
| Hired crew, flat rates | the lines of the company's sub agreement, or one flat price for the job | Profit after the sub, and per day if days are filled in |
| Hired crew, by the day | people x days (repairs, small jobs) | Profit after the sub, and per day |

The crew's pay stands in for the labor on the estimate's lines. Materials, permits, delivery and a dumpster stay on
top. When the hired crew is paid to haul, its loads replace the dumpster.

## What fills in by itself for a hired crew

- Paid squares are the estimate's squares with waste. Steep, two-story, extra layer and cut-up lines follow the roof
  boxes, and the steep lines stack at 12/12 and 16/12.
- Decking counts in 4 x 8 sheets from the estimate's decking line. Pipe boots count past the first four.
- One haul-away load, two at three layers. None when a dumpster is on the estimate.
- Every quantity can be typed over. A line with a quantity and no rate is named, never counted as free.

## Where the rates live

Settings, Company Profile, Template Job Pricing. Blank by default, per company, in the private cost book
(`catalogCosts/{companyId}`: `crewDayRates`, `subRates`). No rate ships in the code or the tests.

Added 2026-12-27: `buyCosts` in the same book holds what the company really pays per unit for an estimate line's
material, keyed by the line's code. It feeds the margin, the crew day-rate floor and the Internal View, and never a
customer price. `xactCosts` still sets both: the price is that cost times the markup, so correcting it there moves
repair, itemized and insurance prices. A cost typed on a line, or an approved supplier price, wins over `buyCosts`.
There is no screen for it yet. Guard: `tests/estimate-buy-cost-2026-12-27.test.js`.

## Who sees it

The owner and a company admin, the same rule as the margin. The pick is saved on the estimate (`crewPlan`) so it is
there on reopening. It is not part of the signed price and no document, link or portal reads it. It changes no price
and has no target yet.

Guard: `tests/crew-profit-2026-12-25.test.js`.
