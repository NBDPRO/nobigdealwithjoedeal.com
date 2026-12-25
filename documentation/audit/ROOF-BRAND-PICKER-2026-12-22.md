# GAF or TAMKO on templates and estimates — 2026-12-22 (J-059)

Joe: "I don't want templates to be locked to gaf when I also offer Tamko." "Hd is no longer a
GAF line. Only HDZ, UHDZ, and NS." "GAF UHDZ is now class 4. It's my class 4 offer from GAF."

The lineup is in [CLAUDE.md](../../CLAUDE.md) (names) and `docs/pro/js/roof-systems.js` (codes).
Nothing else may hold a lineup. `tests/roof-systems-2026-12-22.test.js` guards it.

## Where a brand was fixed, and what changed

| Place | Was | Now |
|---|---|---|
| Estimate PDF package cards (`estimate-v2-ui.js` tierList) | GAF names and System Plus on every quote, TAMKO ones too | follow the shingle on the job |
| On-screen package cards (`estimate-finalization.js`) | "+ GAF System Plus" always | by maker |
| Deal room cards (`close-board.js`) | GAF System Plus always | by `deal.roofMaker` (set when the deal is made; older deals read as before) |
| Contract warranty line (`tenant-rules.js`) | TAMKO's standard warranty on Titan XT and StormFighter FLEX | TAMKO Shield when three TAMKO accessory groups are on the job |
| 10 full-reroof templates | HD, HDZ or Armorshield; six had no TAMKO option | GAF / TAMKO buttons load the whole system |
| Builder presets | HDZ or Armorshield | the picked maker's system for the tier |
| Catalog | no NS or UHDZ, no GAF-branded parts | added, each priced as the line it replaces (`costLike`) |
| Line pickers, supplement search, template editor | HD, UHD, Armorshield, CS, Camelot II listed | hidden for NBD; HD and UHD for every company |

## Rules worth knowing

- `costLike: 'RFG …'` on a catalog line means "same cost as that line until the company's cost book
  prices this code". No new figure was published. UHDZ borrows Armorshield's (its Class 4 slot in Elite).
- The maker is read off the shingle in the scope. `state.roofBrand` only remembers it on Economy and
  Beyond, where the shingle cannot say.
- A line-item insurance scope moves to another maker only when the rep presses the button; a tier
  change there still moves nothing but the shingle locks.
- Another company keeps Camelot II, Armorshield and the rest, and never prints NBD's System Plus,
  TAMKO Shield, LumaNails or six-nail claims.
- To add IKO: one block in `SYSTEMS`, one in `CARDS`, and its codes in the catalog.

## Maker terms checked on gaf.com and tamko.com, 2026-12-22

- System Plus needs three qualifying GAF accessories. FeltBuster, Tiger Paw and Deck-Armor each
  count; NS, HDZ and UHDZ are eligible.
- TAMKO Shield needs three TAMKO accessories from different groups. Heritage is eligible too; NBD
  does not include it there (Joe's pick). TW Underlayment does not count.
- HailGuard's hail warranty needs Synthetic Guard and Moisture Guard, so Beyond's full deck is
  Moisture Guard. TAMKO's enhanced table lists Proline as HailGuard's ridge.

## Vents (Joe's tier plan, locked)

| Package | What loads |
|---|---|
| Economy | ventilation stays as it is: no vent line |
| Standard, Preferred | two Roofivent Flow attic vents (`RFG VNT-FLOW`) |
| Elite, Beyond | one Roofivent Roto attic turbine (`RFG VNT-ROTO`) |

- Only the vents the plan put there move with the package. A ridge vent the rep picks stays at every
  package, and "Ridge Vent" is a pick on every vent line for a home that already has one.
- **Insurance scopes keep the ridge vent.** The claim pays for what was on the house.
- Vents cost the customer nothing extra: every package price is the same with either. The line-by-line
  total still follows the lines.
- Both new lines borrow the vent they replace (`costLike`). No new figure was published.
- NBD only. Another company keeps the ridge vent.

## Sample prints

`tests/roof-brand-real-pdf-2026-12-22.test.js` prints a GAF quote and a TAMKO quote through
`functions/render-pdf.js` in CI and keeps the PDFs a week (artifact `roof-brand-pdf`).

2026-12-25: both quotes were printed from this branch outside CI and every page was read. Two lines were
wrong and are fixed: the Economy card did not use Joe's words (it does now, on the PDF and the deal page;
other companies keep theirs), and the cover and headline said "three" on a five-package quote (they count now).

## Left open

- The vent counts are the plan's, not a calculation: two Flow or one Roto cover a small attic only
  (Roofivent's own 1:300 charts: 9 Flow for 2,000 sq ft, one 6 in. Roto for 450). The vent line shows
  the rep the attic area its count covers; it never prints. `roofivent-catalog.js` says one Flow per
  300 sq ft, which is more than Roofivent's chart gives; not changed here.
- The Product Library still lists HD and Camelot II, because their price history hangs off them, and
  has no NS or UHDZ entry: those need Joe's prices.
- `docs/services/roof-replacement-indian-hill-oh.html` still names Camelot and Grand Canyon.
