# Crew sheets with Spanish under the English (2026-12-25, J-060)

Joe: "Yes, add Spanish". Builds on [the crew sheet from the signed estimate](SIGNED-PAPERWORK-2026-12-25.md).

- **Switch per crew:** Sub roster, Edit, "Job sheets in Spanish too" (`subs/{id}.spanish`). Off by default.
- **English always shows.** `docs/pro/js/crew-spanish.js` puts the Spanish under each line it knows. Headings carry both.
- **Nothing is guessed.** A work or material line must match a known catalog name from start to end. Typed lines, access
  notes and crew notes stay as typed, and the office sees which lines have no Spanish. About 4 of 5 lines across the job
  templates have Spanish, and every line of a full asphalt roof does.
- **The words are unchecked.** Until someone fluent has read them and the company marks that in Settings, Company
  Profile, "Crew sheets in Spanish" (`companyProfile.crewSpanish`), the Spanish only shows on screen and the crew is
  sent English alone.
- **Changing a word takes the mark off.** Raise `VERSION` with any change. The test pins the words to it.

Guard: `tests/crew-spanish-2026-12-25.test.js`.
