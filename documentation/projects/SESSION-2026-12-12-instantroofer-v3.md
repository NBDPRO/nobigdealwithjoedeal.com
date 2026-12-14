# Session 2026-12-12 — Instant Roofer Measurement API v3

Joe asked (2026-12-12) to make sure Instant Roofer is "set up and fully
integrated", since he had just paid the monthly balance and "they even have an API".

## What already existed (recon)

The integration has been live since 2026-09-06: AI measure, Human Certified
Report webhook, web-lead auto-measure, auto-order on appointment, D2D order,
the $75 pass-through line. See [INSTANTROOFER-SETUP](../runbooks/INSTANTROOFER-SETUP.md)
and [SESSION-2026-09-06-instantroofer-adapter](SESSION-2026-09-06-instantroofer-adapter.md).
The open gap that cost reps time on every estimate: the AI measure returned
area and pitch but **no line lengths**, so eave / rake / ridge / hip / valley
were typed by hand.

## What v3 adds (read from instantroofer.com/api-instruction, 2026-12-12)

- `POST /v3`, same bearer key. Lat/lng required; `resultOptions` is rejected;
  satellite photo on by default (we send `imagery.satellite:false`).
- `measurements.edges.{eaves,rakes,ridges,hips,valleys,headwalls,sidewalls}`,
  each `{lengthFt, confidence}`; 0 = looked, none found; null = model did not run.
  Bands low / medium / high; hips, headwalls, sidewalls are never high.
- `stories` and `roofHeight` become objects with their own confidence;
  `wastePercent` is an integer percent; top-level `confidence.band`.
- No outline image and no townhome / commercial classifier on v3.

## What changed

- `functions/integrations/instantroofer-logic.js`: v3 endpoint, `apiVersionFor`
  (human / outline / env pin → legacy), v3 request body, edge normalizer,
  `edgeLinearFeet` that fills only medium/high lengths and lists the rest in
  `edgesHeldLow`, band-label confidence, `stories.count`, `wastePercent`.
- `functions/integrations/measurement.js`: posts to the chosen version; one retry
  on `/v2` after `403 MEASURE_API_VERSION_NOT_ENABLED`; strips a v3 satellite blob.
- `functions/integrations/solar-measure.js`: the new keys as null (shape parity).
- `docs/pro/js/estimate-v2-ui.js`: the status line lists the lengths that filled
  and names any held back for low confidence. `applyMeasurementResult` already
  mapped the LF fields.
- Tests: `instantroofer-measurement` (v3 fixture, routing, fallback),
  `field-photos-server` (web-lead body is now the v3 shape), and the new
  `instantroofer-v3-estimate-e2e-2026-12-12` (reply → builder → engine quantities).

## Decisions and why

- Low-confidence lengths are not auto-filled: starter, drip edge and the I&W
  eave band price off them, and a wrong low-band guess would be quoted silently.
- Legacy stays for human reports and outline requests rather than being retired:
  the vendor says legacy endpoints are unchanged with no retirement implied.

## Open

- A live test needs this deployed (merge → deploy) and costs one AI measure on
  the Measurement API account (the runbook's cost table lists $3 at 0–199/mo,
  billed weekly). Joe believes his plan is $50/mo with unlimited reports; check
  which account that covers before the first live call.
- Lead intake from Instant Roofer has no native API (Zapier "New Lead" only); not built.
- `tests/dashboard-boot-budget-2026-10-03` fails on main before this change too.
