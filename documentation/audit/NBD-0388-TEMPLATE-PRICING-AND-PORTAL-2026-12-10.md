# NBD-0388 (Toni Ewi): template $0 line, "(%)" unit, rounding, copies, portal estimate (2026-12-10)

Found while building an $800 estimate from the Gutter Cleaning (Two-Story) and Gutter Reseal templates.

| Symptom | Cause | Status |
| --- | --- | --- |
| "Gutter seam & miter reseal" priced $0 | Custom template items carry no cost in the repo (cost-leak fix, 2026-08-18); the price comes from the tenant book `catalogCosts/{companyId}.jtCosts["jt-jt_gr_reseal-1"]`. NBD's book has no entry, so the line is an explicit $0 with `costUnset`. The editor only edits quantity. | **Open, data:** add the key with `scripts/import-job-template-costs.js` (dry run first; `--apply` needs Jo). Other template keys may be missing too. |
| "Two-Story Labor Adder (%)" shows "12.0 SQ" | Mislabel. `LAB ADR-2S` is a $12 per SQ labor rate and the template quantity is 12 SQ. | Fixed: renamed "(per SQ)". |
| $51.86 tax + $7.28 "Rounding" | Not a bug. Total = subtotal + tax rounded to the nearest $25 (`estimate-rounding-line-2026-09-28`). $740.86 + $51.86 = $792.72, rounded to $800. The missing reseal price is why the subtotal was low. | No change. |
| Two extra unlinked $800 estimates | Duplicate always writes `leadId = null` (by design) and had no in-flight guard, so a double tap wrote two copies. A builder save with no lead attached is unlinked the same way. No path found that creates copies unprompted. | Fixed: Duplicate is one per tap. Re-attach or archive the existing two by hand. |
| Portal shows no estimate at Est. Sent | Deliberate gate: `isSharedEstimate` (`functions/portal.js`) needs `sharedWithHomeowner`, a signature status or `sentAt`. The stage does not count, and `&preview=1` only mutes analytics. | Fixed for reps: Portal preview shows a bar with "Share with homeowner" when the newest estimate is private (`portal-preview-share.js`). The gate is unchanged. |
