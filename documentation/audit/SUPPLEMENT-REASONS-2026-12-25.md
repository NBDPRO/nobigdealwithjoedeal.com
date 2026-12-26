# Supplement letter: a true reason for each line (2026-12-25, J-060)

**Before.** The letter told the adjuster that every line was "discovered" during the work and was "not visible" at
the first inspection. It also promised photos and code sections for each line. That is not true of a ridge cap the
first scope simply left off. And every drip edge line cited Ohio code R905.2.8.5 as requiring it.

**Now.** The rep picks why each line is on the supplement, and the letter prints that sentence with the line:

| Pick | What the adjuster reads |
|---|---|
| Left off the first scope | This is part of the repair and is not on the original scope. |
| Found during the work | Found during the work. It could not be seen at the first inspection. |
| More of it than the scope has | The measured quantity is more than the original scope has. |
| Building code | The building code section cited here calls for it. |
| Price changed | The price changed after the original scope was written. |

- The preview and the save stop until every line has a pick, and say which line is missing one.
- A code section prints only on a "Building code" line, and only the one for the state the house is in. If none is
  on file for that state, the screen says to pick another reason.
- Photos are mentioned only when some are attached.
- A supplement saved before this prints with no claim about why.

## Drip edge

Ohio's section 905.2.8.5 reads, in full, "Refer to Sections 903.1 and 905.1", which send you to the shingle maker's
instructions (rule 4101:8-9-01, read 2026-12-25). So the Ohio cite is off the drip edge, rake metal and gutter apron
lines. The Kentucky and model code cites stay, in line with the public drip edge page. The code-upgrade line is now
"Drip Edge (Where Local Code Requires It)", and the Roof Rep game says the same.

## Open, for Lincoln or the attorney

- The wording above, before this goes live.
- **"OBC" on 100+ other catalog lines.** OBC is Ohio's commercial code. Houses fall under the Residential Code of
  Ohio. Only the drip edge section was read against the state's text here.
- The Kentucky roof chapter itself was not readable, so the "KRC" cites are unchecked beyond what the public page says.

Guard: `tests/supplement-reasons-2026-12-25.test.js`, plus `supplement-letter-claim-wording-2026-10-18`.

## Update 2026-12-25 (later): Kentucky, read at the source

- **Drip edge is required in Kentucky.** 2018 Kentucky Residential Code, third edition (August 2024, dhbc.ky.gov), R905.2.8.5: "A drip edge shall be
  provided at eaves and gables of shingle roofs." The Kentucky half of the drip edge line stands.
- **Ice & water at the eaves is not** (the state's Formal Interpretation 2021-1; see
  [WHOLE-ROOF-COUNTS-2026-12-25](WHOLE-ROOF-COUNTS-2026-12-25.md)). The items no longer cite a Kentucky section, so
  "Building code" is refused for them at a Kentucky address.
- The other Kentucky cites in the catalog are still unchecked.

## Update 2026-12-26: Lincoln's check

- The letter no longer says "priced at industry-standard rates": nobody can show that to an adjuster, and the terms
  already say how it is priced.
- On an insurance scope each line cites only the code of the state the house is in, and the code summary lists only
  lines that state has a section for. So drip edge is in Kentucky's summary and not in Ohio's. The change itself is in
  `estimate-finalization.js`, in the ice and water change (#3661).
- Left for its own change: "OBC" on 118 lines should read "RCO" (Residential Code of Ohio).
- For the attorney: whether a Kentucky supplement letter may go from the contractor straight to the adjuster.
