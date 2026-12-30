# Roof check report: what was seen, what could not be seen, what we think (flag `roofCheckFindings`), 2026-12-29 (ADD-46)

The Roof Condition Report (the "Start Inspection" builder in the CRM, `inspection-report-engine.js`) is the report a
free roof check ends in: it already had the 21 roof parts. This adds to it. The Roof Health Report is a
photo summary and the public-records Roof Report is made before a visit, so neither was the one to extend.

Off by default, per login: set `roofCheckFindings: true` on `feature_flags/{uid}`. Off, no new file loads and the
report is byte for byte the one it was.

## What it adds

- **Each part** has a fact (what we saw), a limit (what we could not see, and why) and a finding (the condition from the
  engine's own four, plus what we think). They print under separate labels. A part with nothing entered is left out.
- **Ready sentences** per part: one tap fills the two boxes, then edit. Tapping never picks the condition.
- **What we found**, first page after the cover: counts, then Critical and Poor, then Fair, then what could not be seen.
  Counted from the entries. No AI, cost or age.
- **Photos** go beside the part picked for them on the photo step; the rest print at the end.
- AI captions and the AI box are left off this version of the report. A homeowner reads what a person typed.

## Where things are

| What | Where |
|---|---|
| Every word a homeowner reads, the rules for the summary, the starters | `docs/pro/js/roof-check-findings.js` (`WORDS`, `report()`, `STARTERS`) |
| The PDF pages | `functions/print/partials/roofCheckFindings.hbs`, which prints the object `report()` built |
| The company's ready sentences | `companies/{companyId}/docFormats/roof-findings`, category `roofFindings`. No rules change: the team reads, the owner, an admin or a manager writes |

A sentence kept for the team is refused if it says inspection, names a cause (hail, wind, storm), or talks about
insurance, matching, warranties, prices or years. The same words typed on one report are the person's own finding and
print, after the claim-wording filter every report already goes through.

Functions have to deploy with the page: an older `renderPdf` ignores the new part of the request and prints the old PDF.

Test: `tests/roof-check-findings-2026-12-29.test.js` compares the page and the PDF word for word.
