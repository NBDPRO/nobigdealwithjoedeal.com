# Materials list: each brand in its own bundles and rolls (2026-12-25, J-060)

The materials list turns an estimate's squares and feet into what you buy. Until now it used one
coverage for every brand, and it named Gulfeagle as the roofing supplier.

## What changed

| Line | On the estimate | Before | After |
|---|---|---|---|
| TAMKO HailGuard | 28 SQ | 84 bundles | **112 bundles** (4 per square, not 3) |
| TAMKO Moisture Guard, full deck | 28 SQ | 14 rolls | **17 rolls** |
| TAMKO Synthetic Guard | 28 SQ | 3 rolls | **4 rolls** |
| GAF Pro-Start starter | 330 ft | 4 bundles | **3 bundles** |
| GAF TimberTex ridge cap | 110 ft | 5 bundles | **6 bundles** |
| TAMKO Proline hip & ridge | 110 ft | 5 bundles | **4 bundles** |
| Ice & water at eaves (code upgrade line) | 130 ft | 130 LF | **3 rolls** |
| Step flashing | 150 pieces | 150 EA | **2 boxes** |
| Cap nails | 2,800 | 2,800 EA | **2 boxes** |

- **Gulfeagle is off.** The list says "Your roofing distributor", the label `price-materials.js` already
  uses until a company sets its own supplier. The order screen offers ABC Supply, SRS Distribution,
  QXO (Beacon), Modern Builders Supply, Home Depot, Lowe's and Menards. An old order saved with
  another store keeps it. The price history registry keeps Gulfeagle so old prices stay readable.
- **The list waits for the catalog.** The catalog loads with the estimate tools on first use. Opened before
  that, the list called every line "SQ" or "LF" at Home Depot. It now loads the catalog first, and so does
  saving the list into an order.
- No price, cost or total changes. Only what to buy.

## Where the numbers live

Coverage is on the catalog line (`buy`, set in `estimate-catalog-xactimate.js`), so it loads only with the
estimate tools. `materials-list.js`, which every dashboard and customer page downloads, got 1.4 KB smaller.
`product-data.js` had the same wrong HailGuard, Synthetic Guard and Moisture Guard coverage; fixed there too.

## Sources (makers' own sheets, read 2026-12-22 and 2026-12-25)

- GAF 2026 reference guide (resgn100): Pro-Start 120.33 ft, Seal-A-Ridge 25 ft, TimberTex 20 ft per bundle;
  FeltBuster, Tiger Paw, Deck-Armor 10 SQ; WeatherWatch, StormGuard 2 SQ; Timberline lines 3 bundles.
- TAMKO data sheets: HailGuard (Phillipsburg) "Bundles per Sales Square 4", 16 shingles a bundle; StormFighter
  FLEX and Heritage 3; Moisture Guard 1.74 SQ (36 in x 64 ft 6 in); Synthetic Guard and Plus 9.06 SQ;
  Perforated Starter 105 ft; Hip & Ridge 33.3 ft, Proline 33.31 ft.

## Not checked, or left as it was

- TAMKO Titan XT: no TAMKO sheet found with a bundle count. It stays at 3.
- **HailGuard cost per square:** if a cost book worked it out from a bundle price times 3, that cost is a quarter low.
- Boxes of 2,000 cap nails and 100 step flashings are common pack sizes, not one maker's figure.
- Roofing nails stay in squares. Designer lines still say "check the maker".
- Insurance templates carry ice & water at the eaves on two lines (see
  [WHOLE-ROOF-COUNTS](WHOLE-ROOF-COUNTS-2026-12-25.md)), so the list shows both.

Guard: `tests/materials-list-2026-10-02.test.js`.
