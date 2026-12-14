# Company prices: preset default or set your own (2026-12-14)

Not a handoff. Jo, 2026-12-14, on the gutter review follow-up (#3466): "I'd make it
company / tenant specific with a preset default or set your own defaults, on set up",
and "whatever makes the most sense for security / privacy / performance".

## What it does

- Job-template custom lines can carry a fixed customer price per unit
  (`custom.fixedRetail`, added 2026-12-13 for the gutter reseal and guard reset
  templates). That figure is now the **preset**: the shared starting price.
- Each company can set its **own** price for any custom line. It wins over the preset,
  and it can also price a line that ships with no preset at all.
- **Company setup** (`/pro/onboarding.html`, step 3) asks once: "Use the preset
  prices" (the default) or "Set my own prices" (opens the list, filled with the
  presets). Either answer is saved, so a later change to the shared presets never moves
  that company's prices.
- **Later edits**: Job Templates → **Company prices**. Owners and company admins can
  edit; everyone else sees the prices that apply, read only.
- A price typed on one estimate still wins over both.
- Adders (severe failure, extra miters and so on) stay their own lines at their own
  prices.

## Where it lives, and who can see it

- `catalogCosts/{companyId}.jtRetail` (map of line key → dollars) and
  `catalogCosts/{companyId}.priceSetup` (`{ mode: 'preset' | 'own', at }`). Same doc as
  the company's cost book, so **no rules change**: same-company read, owner /
  company-admin / platform-admin write (`firestore.rules`, `match /catalogCosts`).
  `tests/firestore-rules.test.js` 6b now asserts it for these fields too: another
  company can neither read nor write them, a rep reads but cannot write, a viewer
  cannot write, the self-serve owner and the company admin can.
- Line key: `'jt-' + slug(templateId) + '-' + itemIndex`, the same key as the cost book
  (`functions/job-template-cost-logic.js jtKey`). The new test proves the three copies
  (server, `job-templates.js`, `company-prices.js`) agree for every shipped line.
- Performance: no extra read. The prices ride the cost book read the CRM already makes
  at boot, and its per-company device cache. The 198 KB template list loads on the
  setup page only when the owner reaches step 3, and the editor loads on first tap.
- Prices are validated on save and on read: 0 to 100,000, rounded to the cent.

## Saved estimates

- New V2 rows now record the fixed price they were quoted at (`row.fixedRetail`), and a
  reopened estimate pins the line to it. So changing a company price later does not
  move an estimate that was already saved.
- **Known gap**: estimates saved before this change have no `fixedRetail` on their rows.
  Reopening and editing one after the company changes that line's price reprices that
  line. The saved total itself never changes until someone edits and saves.

## NBD's own prices

- Nothing moved. NBD has no `priceSetup` yet, so it keeps following the presets, which
  are still the numbers Jo set on 2026-12-13. Copying them into NBD's own company prices
  is a one-time production write, left for Jo's OK.
- **Update 2026-12-14:** Joe said "Copy after merge". The copy is
  `scripts/copy-preset-prices-to-company.js`, run once after this PR merges and deploys:
  `node scripts/copy-preset-prices-to-company.js --company <NBD companyId>` (dry run, lists the
  lines) then the same with `--yes`. It only fills lines the company has not priced, sets
  `priceSetup: {mode: 'preset'}` only when there is none, never touches `costs`/`jtCosts`,
  and reads every value back. Proved end to end on the Firestore emulator (10 filled, 1
  existing company price kept, product costs untouched, re-run filled 0). It needs prod
  credentials (ADC), which an agent session here does not have.
- **Update 2026-12-14 (later):** Joe has no computer access, so the copy is also one tap in the
  app: Job Templates > Company prices > **Copy preset prices (N)** (owner/admin only; the count
  is the preset lines with no company price). `NBDCompanyPrices.copyPresets` reads the book
  fresh from the server first (`NBDCatalogCosts.readCount()` must go up, so a failed read never
  falls back to the cache), fills only unset lines, sets `priceSetup` to preset only when none,
  then reads again and checks every value. It writes through the same tenant-scoped rules as
  Save, so it works for any company. Tested in section 8 of the suite.

## Also worth knowing

- The template scope notes still say "$75" / "$4". A company that changes those prices
  will see its own price on the line but the old figure in the note.
- Files: `docs/pro/js/company-prices.js` + `docs/pro/css/company-prices.css` (shared
  list, editor), `catalog-costs.js` (store), `job-templates.js` (resolve),
  `estimate-v2-ui.js` (save and reopen), `job-templates-ui.js` (button),
  `pages/onboarding.js` + `onboarding.html` (setup step).
- Tests: [company-prices suite](../../tests/company-prices-2026-12-14.test.js) (node
  bucket) and the rules suite above (emulator).
