# Step to step rates and the Explain button on Reports (2026-12-29)

Switch: `funnelExplain` (feature_flags, off). Off = nothing is fetched and the charts are as they were.

**Rates.** Under the conversion funnel: how many leads got to each step, how many went on, and the percent, from the
funnel's own five numbers. "By pipeline stage" answers the same for each stage from the move log on the customer card
(`leads.stageHistory`). Moves made before the log was kept are not in it; the screen says so.

**Explain.** On the funnel, this period against last, weekly money, why we lose and packages sold. One press, one call
through `claudeProxy` (its AI switch, plan check, rate limit and spend cap). The page sends the chart's labels and
numbers and a prompt id; the instructions are `functions/ai-prompts.js` `explain-chart`. Charts that print a customer
or a typed-in lead source have no button.

**The check.** `checkAnswer` in `docs/pro/js/funnel-explain.js`: a number, or a number said in words, that was not sent
means the answer is not shown; a plain sentence built from the same chart is. It can't tell a right number put beside
the wrong label.

**Test:** `tests/funnel-explain-2026-12-29.test.js`.
