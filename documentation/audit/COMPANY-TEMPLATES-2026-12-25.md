# Company job templates: share, undo, owner only (2026-12-25, J-060)

**Before.** An edited job template lived on one login (`users/{uid}/jobTemplates`). Nobody else on the team saw it.

**Now.** Joe: "Only the owner" edits a shared template, everyone else uses it.

- The owner's own copy is the draft. Nobody else sees it until **Share with team** on its card.
- **Share** writes `companies/{companyId}/jobTemplates/{id}`: `{ id, tpl, prev, version, updatedAt, updatedBy }`, and lets
  go of the owner's copy. **Undo last change** swaps `tpl` and `prev`, and pressing it again swaps back. **Stop sharing**
  sets `tpl` to null and keeps the owner's copy.
- The team sees the shared version in place of the built-in one, with Use and Duplicate. Edit is gone for them on that
  template. A teammate's older personal copy of the same template is set aside, not deleted.
- The library asks for changes when it opens, at most every two minutes.
- Costs stay in `catalogCosts/{companyId}`, keyed by the same template id. A cost typed in the editor counts right away
  for the whole company, as before, and the editor says so.

## Rules it follows

- `firestore.rules`: only the owner writes (the uid the company is keyed by, or the one its company doc names). Not a
  company admin. `version` goes up by one, so an out-of-date device is refused instead of overwriting.
- `job-templates.js` `list()` is the one place shared and own templates meet.

## Saved estimates

A saved estimate now rebuilds a template's own lines (`JT ...`) from the saved row, not from the template. Before this, the
first edit after reopening dropped such a line when its template was gone, and a price added to the template later could
reach an old quote. Checked with 1,024 made-up estimates against the code live before this work: none moved, clean,
signed or edited.

## Found in the browser (phone and desktop, made-up data)

- **A lost first tap.** The search box redrew the list on "change", which fires as the box loses focus: between the press
  on a card and its release. The pressed button was gone, so the browser sent no click. Every card button had this after a
  search, on main too. The box now ignores a "change" that brings the same words.
- **An empty first read.** With no connection yet, Firestore answers from the device's empty cache, and the two-minute
  limit then hid the team's templates. That answer, or a failed read, is now asked again up to three times.

Guards: `tests/company-templates-2026-12-25.test.js`, section 29b of `tests/firestore-rules.test.js`.
