# Roof measurement vendors: cost at 60 to 150+ reports a month (2026-12-09)

Corrected 2026-12-10 after the review of PR #3428. What changed:

1. Google Solar is not the live first pass. The repo says every automatic measure goes to Instant Roofer at about $3 each, and the Solar adapter is built but off. Instant Roofer is now in both tables, and the recommendation says "turn on" Solar, not "keep" it.
2. The SquaresForSales, Roofr and Hover prices were fetched again on 2026-12-10 and the page URLs are under Sources. Roofr's 2-hour plan is $169 a month, not $209. Hover roof-only runs $9 to $69, not "$29 and up". The SquaresForSales free trial is on the monthly plan only.
3. "Wins by 10 to 40 times" did not match the cost table. The ratios are now worked out from the table.

Joe's priorities: #1 price at volume, #2 accuracy and detail; API automation and speed also matter. Volume 60 to 150 reports a month now, scaling past 150.

SquaresForSales, Roofr and Hover prices were read on each vendor's own page on 2026-12-10 (URLs under Sources; prices change; confirm before buying). Instant Roofer prices are the repo's figures from 2026-09-06, not re-verified 2026-12-10, because its site is blocked in the sandbox this was written in.

| Vendor | Plan and price | Per report | API | Accuracy claim | Speed |
|---|---|---|---|---|---|
| SquaresForSales | $50 a month flat, or $499 a year; unlimited; 7-day free trial on the monthly plan only (card required; the annual plan bills at once with no trial) | $0.83 at 60, $0.33 at 150, $0.17 at 300 | no measurement API on the home, plans or product facts pages | vendor says "within about 1%" of EagleView on most homes (their claim, no independent test) | seconds |
| Roofr | free tier $19 a report (24 h); measurement subscription $109 a month (6 h) or $169 a month (2 h) for $13 a report; Essentials $249 a month ($13 a report, plus CRM tools) | $13 plus the subscription | not stated on the pricing page | not stated | 2 to 24 h |
| Hover | pay per project. Roof-only, by roof (simple / average / complex): $29 / $49 / $69 on Starter (no plan fee), $9 / $29 / $49 on Pro ($999 a year), $39 flat on Business ($2,999 a year). Roof plus siding and windows ("Exterior") is $39 to $139 | $9 to $69 roof-only; Pro and Business also carry the yearly fee | "API access" is listed as a plan feature on the pricing page (not tested) | no figure on the pricing page | typical 12 h on Starter, 4 h on Pro and Business; rush delivery is $39 a project on Starter, $19 on Pro and Business |
| Instant Roofer (what the CRM calls today, per the repo) | AI measure $3 each up to 199 a month, $2 from 200 to 999, $1 from 1,000; Human Certified Report $10. Repo figures from 2026-09-06, not re-verified 2026-12-10 | $3 AI measure; $10 human report | yes, already wired into the CRM | none recorded in the repo | AI measure 10 to 20 s; human report about 1 h |

Monthly cost at volume, from the prices above:

| Reports a month | SquaresForSales | Instant Roofer AI measure ($3) | Instant Roofer Human Certified Report ($10) | Roofr ($109 plan) | Roofr free tier |
|---|---|---|---|---|---|
| 60 | $50 | $180 | $600 | $889 | $1,140 |
| 150 | $50 | $450 | $1,500 | $2,059 | $2,850 |
| 300 | $50 | $600 to $799 | $3,000 | $4,009 | $5,700 |

Notes on the cost table:

- At 300 the Instant Roofer AI figure depends on how the $2 tier is billed, which the repo does not say: $600 if all 300 are $2 each, $799 if the first 199 are $3 and the next 101 are $2.
- Roofr's 2-hour plan adds $60 a month to the $109 column. Roofr's pricing page says it sells no bulk report packages.
- Hover is not in the table. Every Hover roof-only price for an average or complex roof ($29 to $69) is above Roofr's $13 a report, before any plan fee.
- The columns are not like for like. An Instant Roofer AI measure runs through the API with nobody touching it and gives area and pitch (no ridge, hip or valley lengths as of the runbook's 2026-09-06 notes). SquaresForSales is a tool a person runs in a browser; its site says the report has squares, pitch and ridge, hip, valley, eave and rake lengths. Roofr reports and the Instant Roofer human report take 1 to 24 hours.

What the CRM measures with today (read from the repo on 2026-12-10; the deployed setting was not checked). The provider switch is `NBD_MEASUREMENT_PROVIDER`. `functions/integrations/_shared.js` defaults it to `instantroofer`, and the repo's `functions/.env.nobigdeal-pro` has no line that sets it. [INSTANTROOFER-SETUP](../runbooks/INSTANTROOFER-SETUP.md) says the same: the variable is not set anywhere, so the code default applies. That means the Auto-measure button, the D2D report order and public estimate leads all go to Instant Roofer. The Google Solar adapter (`functions/integrations/solar-measure.js`, provider values `solar` and `auto`) is built but off. [FIELD-TO-ESTIMATE-RECON-2026-10-22](FIELD-TO-ESTIMATE-RECON-2026-10-22.md) lists it as needing a `SOLAR_API_KEY` and the env value. The same note gives Google's price as the first 10,000 requests a month free, then $10 per 1,000, which is about $0.01 a call (not re-verified 2026-12-10). If the provider was switched in the deployed environment outside the repo, the runbook is the stale one, not this note.

Not verified: EagleView prices (not public on the pages read on 2026-12-09; not fetched on 2026-12-10), RoofV (its site would not render on 2026-12-09; not retried), any measurement API for SquaresForSales, independent accuracy for any vendor, and the Instant Roofer and Google Solar prices (both sites are blocked in the sandbox, so those figures are the repo's). The 60 to 150 volume is Joe's figure and was not checked against invoices.

Recommendation: on price at volume, the $50 flat plan is the cheapest column at every volume in the table. Instant Roofer's AI measure costs 3.6 times as much at 60 a month and 9 times as much at 150 (12 to 16 times at 300). Roofr's $109 plan costs about 18 times as much at 60 and 41 times at 150 (80 times at 300). The flat plan has to earn #2 (accuracy) first: run the 7-day SquaresForSales trial (monthly plan) on about 10 finished jobs where the squares actually installed are known (from the material order), compare, and keep the plan only if the error is small enough for pricing. It cannot replace the automatic first pass unless it has an API, so ask SquaresForSales before counting on automation. For the automatic first pass on every lead, the cheaper move is to turn on Google Solar, which is built but off: create the key, run `scripts/measure-compare.js` on about ten known roofs, and set the provider to `auto` only if the numbers hold. The steps are in the recon note linked above. The compare run makes billed calls, so it needs Joe's OK first. Until then the first pass stays Instant Roofer at about $3 a measure. Use a paid report only for complex or disputed roofs.

## Sources

Fetched 2026-12-10. Quoted figures are as shown on the page.

- SquaresForSales plans page, https://squaresforsales.com/plans : "$50/month", "$499/year billed immediately, no free trial", and on the monthly plan "$0 today" and "No charge for 7 days". Both plans list unlimited roof measurements and unlimited PDF exports.
- SquaresForSales home page, https://squaresforsales.com/ (rendered in a browser): "Only $50/month", "Card required", "Measured in seconds", and "We tested SquaresForSales against EagleView reports and came within about 1% on most homes."
- SquaresForSales product facts page, https://squaresforsales.com/llm-info : the same prices. Reports give squares, pitch, facet count, perimeter, and ridge, hip, valley, eave and rake lengths. No measurement API is mentioned. The one integration named is the LeadSnap quote widget, which can post a lead to a webhook.
- Roofr pricing page, https://roofr.com/pricing : Starter "$0/mo" with "$19 measurement reports delivered in 24 hrs or less". Measure+ "$109/mo" billed monthly on the 6 HOUR setting and "$169/mo" on the 2 HOUR setting, with "$13 measurement reports". Essentials "$249/mo" billed monthly or "$209/mo billed yearly", with "$13 measurement reports delivered in 2 hrs or less". The $209 first written here for the 2-hour plan is the Essentials yearly price; it also shows in the Measure+ card until the page's script runs. Billed yearly, the 6-hour plan is $95 a month. The 2-hour yearly price is unclear: the page markup says $145, but the line under the card read "$109/mo billed yearly", so confirm it before buying. The FAQ says Roofr does not offer bulk measurement packages and prices every report singly.
- Hover pricing page, https://hover.to/pricing : Starter is pay per project with the first 3 projects free, Pro is "$999/year" with "$20 off every project", Business is "$2,999/year" with one flat rate. Roof tab: simple "$29 Starter", "$9 Pro", "$39 Business"; average $49, $29, $39; complex $69, $49, $39. Exterior tab: simple $59, $39, $79; average $99, $79, $79; complex $139, $119, $79. "Expedited delivery (flat rate): $39/project on Starter, $19/project on Pro and Business". The tabs could not be clicked in the sandbox, so the Roof prices were read from the page's HTML and matched to the page's own FAQ example ("A Simple Roof scan that's $29 on Starter is $9 on Pro").
- Instant Roofer: not re-verified 2026-12-10 (www.instantroofer.com is blocked in the sandbox). The figures are from the "Cost model" table in [INSTANTROOFER-SETUP](../runbooks/INSTANTROOFER-SETUP.md), dated 2026-09-06. The vendor's price page is https://www.instantroofer.com/instant-roofer-api/ .
- Google Solar: not re-verified 2026-12-10 (developers.google.com is blocked in the sandbox). The figure is from [FIELD-TO-ESTIMATE-RECON-2026-10-22](FIELD-TO-ESTIMATE-RECON-2026-10-22.md). Google's price page is https://developers.google.com/maps/billing-and-pricing/pricing .
- EagleView and RoofV: not fetched on 2026-12-10.
