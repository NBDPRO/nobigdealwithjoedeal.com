# NBD-0388 (Toni Ewi): template $0 line, "(%)" unit, rounding, copies, portal estimate (2026-12-10)

Found while building an $800 estimate from the Gutter Cleaning (Two-Story) and Gutter Reseal templates.

| Symptom | Cause | Status |
| --- | --- | --- |
| "Gutter seam & miter reseal" priced $0 | Custom template items carry no cost in the repo (cost-leak fix, 2026-08-18); the price comes from the tenant book `catalogCosts/{companyId}.jtCosts["jt-jtgrreseal-1"]` (the key builder drops underscores; this note first spelled it `jt-jt_gr_reseal-1`, which is not a key). The app found no entry for it, so the line is an explicit $0 with `costUnset`. The estimate's line editor only edits quantity. | **Open, data.** One item: in Job Templates, edit the Gutter Reseal template, type the material and labor cost on that item and Save (owner or admin; it writes that one key). The whole book: `scripts/import-job-template-costs.js`, which Jo runs (the write flag is `--yes`). See the update at the bottom. Other template keys may be missing too. |
| "Two-Story Labor Adder (%)" shows "12.0 SQ" | Mislabel. `LAB ADR-2S` is a $12 per SQ labor rate and the template quantity is 12 SQ. | Fixed: renamed "(per SQ)". |
| $51.86 tax + $7.28 "Rounding" | Not a bug. Total = subtotal + tax rounded to the nearest $25 (`estimate-rounding-line-2026-09-28`). $740.86 + $51.86 = $792.72, rounded to $800. The missing reseal price is why the subtotal was low. | No change. |
| Two extra unlinked $800 estimates | Duplicate always writes `leadId = null` (by design) and had no in-flight guard, so a double tap wrote two copies. A builder save with no lead attached is unlinked the same way. No path found that creates copies unprompted. | Fixed: Duplicate is one per tap. Re-attach or archive the existing two by hand. |
| Portal shows no estimate at Est. Sent | Deliberate gate: `isSharedEstimate` (`functions/portal.js`) needs `sharedWithHomeowner`, a signature status or `sentAt`. The stage does not count, and `&preview=1` only mutes analytics. | Fixed for reps: Portal preview shows a bar with "Share with homeowner" when the newest estimate is private (`portal-preview-share.js`). The gate is unchanged. |

## Update 2026-12-10: dry run of the cost import

The import was run as a dry run only (no `--yes`). Nothing was written and production was not read.

- **The key.** `jtCostKey()` in `docs/pro/js/job-templates.js` and `jtKey()` in `functions/job-template-cost-logic.js` both build `'jt-' + slug(templateId) + '-' + itemIndex`, and the slug keeps only `a-z`, `0-9` and `-`. Template `jt_gr_reseal`, item 1 ("Gutter seam & miter reseal", per EA) is `jt-jtgrreseal-1`.
- **The script cannot add one key.** It checks a complete book. A file holding only this key fails with 83 errors ("no overlay entry"), one for each other custom item (84 custom items across 107 templates). The book it reads by default is `.local/jt-cost-seed.rotated.json`, which is kept out of the repo.
- **What a real run would write** (the write block at the end of the script): `catalogCosts/{companyId}` gets `jtCosts` set to every entry in the book file, merged per key, plus `jtImportedAt`. It stops when the document already holds `jtCosts` unless `--force` is added, and `--force` overwrites every key the file carries, including costs typed in the app since the file was made.
- **A dry run prints counts, not a diff.** It exits before the Firestore client loads, so it cannot show what the book holds today.
- **One item without the script.** The Job Templates editor shows Material and Labor cost fields on custom items to the owner or a company admin, and Save writes only that item's key (`NBDCatalogCosts.recordJobItems`). An item with no cost shows a "Cost not set" chip there, which is also how to spot other missing keys.
