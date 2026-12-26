# QuickMeasure import: back in the builder and on Job Templates (2026-12-25, J-060)

**Before.** The app could read a GAF QuickMeasure PDF, but the only button sat in the classic builder, which is
hidden. The import also dropped the report's recommended waste and its flashing lengths.

**Now.** "Import a QuickMeasure PDF" is on the builder's Measure step, next to Auto-measure, on the dashboard and
the customer page, and in the Job Templates measurements panel. It fills the area, pitch, eave, rake, ridge, hip,
valley and wall lengths, the pipe count and the recommended waste. The numbers show first and nothing is applied
until the rep taps "Use these measurements".

## The waste rule

Joe's rules, together: always use the report's recommended waste (2026-09-30); 15% is the floor (2026-12-19); a
typed waste prices the package only when it is above the pitch's own (2026-12-21, J-052). So the estimate prices
the **higher** of the report's waste and the pitch's own, and the screen says which one and why.

| Roof | Pitch's own | Report says | Priced at |
|---|---|---|---|
| 8/12 | 17% | 22% | 22% |
| 8/12 | 17% | 11% | 17% |
| 8/12, cut-up ticked | 20% | 22% | 22% (the 3% is not added on top) |

- It holds through a pitch change, a save and a reopen (`reportWaste` on the saved estimate).
- A drawing or an address measure done afterwards replaces the report, its waste included.
- An address measure now sets the waste for its own pitch. It used to change the pitch and leave the old waste, so
  line-by-line quantities on a steep roof came up a little short.

## Also

- A "Wall LF" box in the builder. Step flashing counts from it, and nothing on that screen could set it.
- The reader is `docs/pro/js/quickmeasure-import.js`, loaded on the first tap. `tools.js` and `dashboard.html`
  each lost their copy, so every dashboard visit downloads about 17 KB less before compression.
- A report read for one estimate never lands on another one opened meanwhile.

## Not done

- Per-slope pitches in the report. The estimate still takes one pitch.
- Not tried on a real report on the live site. The reading itself is the same as before.

Guard: `tests/quickmeasure-import-2026-12-25.test.js`.
