# Counting the whole roof on line-by-line and insurance estimates (2026-12-25, J-060)

The estimate engine (`docs/pro/js/estimate-logic-engine.js`) missed parts of a roof. The rules below come from the
five-order comparison in [SUPPLIER-PRICING-SWEEP-2026-11-09](../projects/SUPPLIER-PRICING-SWEEP-2026-11-09.md).

## Rules, before and after

| Line | Before | Now |
|---|---|---|
| Ridge cap | ridge | ridge + hips (ridge only when the scope has its own hip cap line) |
| Starter | eaves | eaves + rakes |
| Ice & water at the eaves | the larger of 10% of the roof and one 3 ft eave course | the same, plus 3 ft up every valley |
| Step flashing | 1 piece per foot of wall | 1 piece per 5-5/8 in course |
| Cap nails | 40 a square | 100 a square |
| Drip edge | eaves + rakes | the same; rakes only when the scope also carries gutter apron |
| Two-story, 8/12+, 12/12+ labor | on one template, partly off | on every shingle reroof template and builder preset, shown only when the roof needs it |

## Choices made

- **Quantities stay measured.** The November sheet proposed rounding up to whole bundles in the engine. An insurance
  scope bills what is on the roof, so rounding stays in the buy list (`materials-list.js`).
- **Older estimates do not move.** A saved estimate carries `qtyRules`. One with no stamp reopens on version 1, so an
  edit never raises a price the customer already has. Clearing the scope or loading a preset starts on today's rules.
- **`autoCodes`** on a saved estimate lists the height and pitch lines it may need, so a pitch corrected later still
  brings the charge in.
- **Cash roof packages do not move.** They are priced by the square, and already charged for pitch and stories. Their
  internal cost estimate now includes that labor, so the margin shown on a steep roof reads a little lower.

## Left open

- `CUP IWS-E` (ice & water at the eaves, code upgrade) sits on the insurance templates next to `RFG IWS`, which also
  covers the eaves. That bills the eave course twice to a carrier. Which line stays is Joe's call.
- A second eave course for overhangs over 12 in needs an overhang measurement nobody types today.
- `LAB TO1` bills one layer whatever the layer count says; the two-layer template exists for that job.
- The builder has no box for wall length, so step flashing there needs a typed quantity.

Tests: `tests/whole-roof-counts-2026-12-25.test.js`.
