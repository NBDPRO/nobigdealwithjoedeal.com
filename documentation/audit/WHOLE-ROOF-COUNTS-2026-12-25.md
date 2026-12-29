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

- `LAB TO1` bills one layer whatever the layer count says; the two-layer template exists for that job.
- The builder has no box for wall length, so step flashing there needs a typed quantity.

## Update 2026-12-25 (later): ice & water at the eaves is one line

Joe, 2026-12-25: "Take it off." `CUP IWS-E` (code upgrade, by the foot) sat on three insurance templates and three
builder presets next to a line that already covers the eaves. It is off all six; the catalog item stays for the wind
section repair, where it is the only one.

Taking it off alone would have left most roofs short of the code. Ohio's residential code (905.1.2) runs the barrier
from the eave edge to 24 in inside the exterior wall line, measured up the slope. One 3 ft course reaches that only with
about 8 in of overhang at 6/12, or 6 in at 8/12. So the line that stays now counts whole 3 ft courses from a new
**Eave overhang** box (builder and Job Templates). Blank counts one course, as before. Valleys still count once.

**A blank overhang is said out loud.** On an insurance estimate the builder puts a line under the ice & water item, and
Job Templates puts it beside Create, asking for the overhang (`eaveIceNote` in `estimate-logic-engine.js`). It blocks
nothing and never prints on the customer's paper.

### Kentucky does not require it

Kentucky houses need **no** ice barrier at the eaves, so the Ohio depth is not a code item in Northern Kentucky.

- The state's Department of Housing, Buildings and Construction, Division of Building Code Enforcement, **Formal
  Interpretation 2021-1** on the 2018 Kentucky Residential Code: "Are ice guards (ice barriers) required under the roof
  covering at the eaves of the roof assemblies in residential structures?" Answer: "No". The state replaced the model
  code's Table R301.2(1) and left ice damming out on purpose. A roofing maker's own instructions still have to be
  followed. Read from the code officials' association copy (caak.org, uploaded August 2025); the state's page points to
  its interpretations but the file itself was not opened there.
- The code in force, the 2018 Kentucky Residential Code, **third edition, August 2024** (dhbc.ky.gov), still has that
  table with no ice barrier entry, and its only roof amendment is drip edge (R905.2.8.5).
- Not checked: whether a Northern Kentucky city or county adds its own rule, and what GAF or TAMKO asks for there.

What changed for it: a Kentucky address gets its own note (one row, not a code item); the ice & water items no longer
cite "KRC R905.1.2" or say Northern Kentucky requires it; a Kentucky insurance scope no longer stamps CODE on a line that
has no Kentucky section; the storm template's description says "at the eaves and valleys" in place of "code-required".

Totals on the made-up roofs, insurance mode, catalog costs, no company book:

| Template | Roof | Both lines | One line, no overhang typed | One line, 12 in overhang |
|---|---|---|---|---|
| Damage photos (storm) | gable 6/12 | 15,725 | 14,175 | 14,625 |
| | hip 8/12 | 23,350 | 20,125 | 21,075 |
| | two-story 10/12 | 29,100 | 25,700 | 26,725 |
| Hail Impact-Rated | gable 6/12 | 19,000 | 17,450 | 17,925 |
| | hip 8/12 | 28,875 | 25,650 | 26,600 |
| | two-story 10/12 | 35,550 | 32,150 | 33,175 |
| TAMKO HailGuard (whole deck) | gable 6/12 | 21,975 | 20,450 | 20,450 |
| | hip 8/12 | 32,075 | 28,825 | 28,825 |
| | two-story 10/12 | 39,525 | 36,125 | 36,125 |

A saved estimate keeps the lines it was saved with.

Tests: `tests/whole-roof-counts-2026-12-25.test.js`.

## Update 2026-12-26: a scope cites one state's code (Lincoln's check)

A Kentucky insurance scope still printed "Required at the eaves by Ohio's residential code" under the eave ice & water,
and listed it in the code summary with the Ohio section. Now (`estimate-finalization.js`):

- each line prints the code section of the house's own state and no other; with no state in the address, all of them;
- the "Building Code Justification Summary" lists only lines that state has a section for;
- on a Kentucky scope the eave ice & water line says "Ice and water shield at the eaves and valleys."

Lincoln read Ohio's 905.1.2 and Table 301.2(1) (required statewide) and Kentucky's Formal Interpretation 2021-1 (not
required) at the source. Two live website pages still say otherwise and are a separate change.
