# Crew sheet and material order from the signed estimate (2026-12-25, J-060)

**Before.** After a customer signed, the crew's scope was typed by hand and a material order was started from the
main estimate as it stood that day, signed or not. The order form had no way to change a line.

**Now.** On the customer page, under Production, a job signed on or after Dec 26 2026 gets a "From the signed
estimate" panel with two forms that are already filled in. Every box can be changed. Nothing is saved until Save, and
nothing is ordered or sent by itself. Jobs signed earlier keep their screen as it was.

- **Crew sheet:** squares with waste, pitch, stories, layers, shingle, color, the work line by line, access, notes.
  Saved on the lead as `crewSheet`; the job sheet under Send to sub then uses it as the scope. No prices, margin,
  crew pay or payment details.
- **Material order:** each brand in the bundles and rolls it is bought in (`materials-list.js`), one supplier for the
  order, and a supplier box on every line. Saves as planned, one order per supplier, marked `signedEstimateId`.

## Rules it follows

- It reads the estimate as signed (`signedView`), never later changes. The roof's measurements are not part of what
  was signed, so they are left blank when the estimate has moved since.
- A newer signature says so and offers Fill in again. It never rewrites a saved form by itself.
- The supplier starts as the company's own: Settings, Company Profile, Material supplier
  (`companyProfile.materialSupplier`). Blank until set. No supplier is fixed in the code.
- TAMKO HailGuard on a supplier other than ABC Supply stops the save until someone types a supplier on that line,
  another one or the same one. The reason is the site's own post
  (`docs/blog/why-wont-roofing-suppliers-sell-to-homeowners.html`, Aug 2026): one national distributor then. Check
  it again if TAMKO opens it up; the list is `LIMITED` in `signed-paperwork.js`.

## Where Gulfeagle still shows

Not a default anywhere. The supplier price book keeps it as one pickable supplier name (`price-book.js`,
`price-logic.js` and its server copy), so saved prices still read. The materials list dropped the name in #3657.

Guard: `tests/signed-paperwork-2026-12-25.test.js`.
