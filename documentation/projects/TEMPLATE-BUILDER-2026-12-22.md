# Template Builder (2026-12-22, J-055)

Joe asked to build the CRM's templates out in every direction: styling, ready-made
formats to fill in, and uploads. This note is the map of what existed on `main` at
`e6b1ddb`, what the first three pieces do, and how to switch them on.

## What existed (read from the code, not from older notes)

There was no shared template store. Each surface keeps its own wording and its own CSS.

| Surface | Where | What a company could change |
| --- | --- | --- |
| Built-in documents | `document-generator*.js` | Brand only. Wording and layout are in code. |
| PDF Templates | `/pro/pdf-templates`, `functions/pdf-templates.js` | Uploads a PDF and places boxes. Scoped to `ownerUid`, so a teammate can't see it. |
| Job templates | `job-templates*.js` | Forks are per person (`users/{uid}/jobTemplates`), not per company. |
| Estimates | `estimate-finalization.js`, `functions/render-pdf.js` | Five formats pick content, not style. Server PDFs use Barlow, the browser ones Montserrat and Lato. |
| Photo and inspection reports | `photo-report.js`, `inspection-report-engine.js` | Photo report has cover, density and section order, never saved. Inspection colors are fixed for every company. |
| Texts and emails | `templates-library.js`, `email-*.js` | Texts live in one device's `localStorage` (`nbd_templates_v1`). CRM emails are fixed. |
| Company papers | `companies/{id}/companyDocs` | Facts about a paper, no file. |
| Checklists, scripts, stage tasks | several | Fixed lists. |

Small bug found on the way, not fixed here: Settings writes the tagline to the top
level of the company profile, while estimates, server PDFs and the portal read
`brand.tagline`.

## Piece 1: the Template Builder

`/pro/template-builder`, behind the feature flag `templateBuilder` (off).

- Eleven ready-made formats and a blank page (About us came with piece 3; it won't print
  until the company writes its own two parts). A format is filled in as is, or copied and changed.
- A template is a list of blocks: heading, words, boxes to fill in, checklist, table,
  note, photos, signature lines, line, new page.
- Looks: five ready ones, or your own mix of page top, section titles, text size, spacing
  and ink. A look can be saved for the whole company.
- Filling one in: pick a customer, the record's details fill themselves in, then print it,
  save a PDF from the print window, or save it on the customer's Documents tab as a draft.
  Nothing is sent and no link is made.

### Design choices

- **Colors, fonts, logo and contact lines come from the company profile and can't be set
  per template.** The locked palette and the Document Standard hold, and every page matches.
- **No contracts.** A page that reads like one can't be printed or saved
  (`readsLikeContract`). Contracts carry the state cancellation forms and the signing trail,
  which live in Roofing Contract and PDF Templates. Signature lines here are for ink only.
- **Wording that oversteps on insurance claims is stopped** by the filter the report
  writers already use (`claim-wording-filter.js`).
- **Another company never wears NBD's brand.** `window._brand()` returns NBD's full brand
  to a company that never saved a name. `pageBrand()` turns that into a page with no name,
  and the library says to add one.
- **One renderer.** `template-builder-core.js` has no DOM and no network, so the live
  page, the printed page, the saved copy and the tests are the same HTML.

### Where things are

| Piece | File |
| --- | --- |
| Rules and renderer | `docs/pro/js/template-builder-core.js` |
| Ready-made formats | `docs/pro/js/template-builder-formats.js` |
| Word file reader | `docs/pro/js/template-builder-import.js` |
| Screens | `docs/pro/js/template-builder-ui.js` |
| Sign-in, switch, Firebase | `docs/pro/js/template-builder.js` |
| Library row (switch on only) | end of `docs/pro/js/document-generator.js` |
| Who may read and write | `firestore.rules`, `companies/{companyId}/docFormats/{id}` |

Everyone at a company reads its templates. The owner, a company_admin or a manager writes
them. Nobody deletes one; it is archived.

## Piece 2: bring in your own

**A Word file becomes a template.** On the Template Builder's library, "Bring in your own"
takes a `.docx`, reads it in the browser and opens it in the editor. The file is never
uploaded, and nothing is saved until Save.

- Headings, bold, bullets, numbers, tick boxes, tables and page breaks carry over.
- "Name: ____", an underlined gap, Word form fields and drop-downs become fill-in boxes.
  `[Customer Name]`, `{{...}}` and mail merge fields fill from the record when the record
  holds them, and become a box at the top when it doesn't.
- Fonts, colors, pictures, headers and footers are left behind, and the editor says so.
- It is ordinary template data by then, so the rules above still hold: a contract from
  Word is stopped the same way a typed one is.
- No library was added. A `.docx` is a zip of XML; `DecompressionStream` opens it, and
  file and unpacked sizes are capped.
- A PDF stays a PDF: the page points to PDF Templates.

**A PDF template can be shared with the team.** `/pro/pdf-templates` has a "Share with my
team" tick on your own templates, for the company's owner, a company_admin or a manager.
Teammates see it as "From your team" and can only fill copies, for that company's
customers. Its owner alone edits it, opens its PDF, or uses it in place of the Roofing
Contract. This half is not behind `templateBuilder`: nothing changes until someone ticks it.
If the owner leaves the company, their next edit stops the sharing.

## Piece 3: pages in an estimate

Same switch, `templateBuilder`. On the Template Builder, "Pages in your estimates" keeps one
list per company: a line for the cover, the company's own templates, the photos picked on the
estimate, and PDFs shared with the team. Pages can be reordered, switched off or removed. The
estimate itself is always there.

In the estimate builder, "Your pages" shows a tick for each, so one can be left out this time.
They print with the Customer Total copy and the Single Quote.
The builder fetches those two files only where the flag is on (`_loadOwnPages` in
`estimate-v2-ui.js`), so the scripts every page boots with don't grow while it's off.

- **The estimate is not rebuilt.** `renderPdf` renders it from the same payload and the same
  template. When a page goes between its cover and its numbers, it is rendered twice with a
  style that hides one half. `estimate-pages.js` then puts the PDFs in order and numbers them.
- **Nothing asked for, nothing changed.** Without `pages` in the request the render is the
  one it always was, and the test holds the two together.
- **The copy a customer signs never carries them** (`estimate-esign-pdf.js` is untouched), and
  neither do the Internal View, the itemized copy or the claim version.
- **What can't ride along:** a page with signature lines, one that reads like a contract, one
  with wording the claim filter stops, one that still says "Write here", a PDF with boxes to
  fill in or sign. The rep is told which page and why, and gets the estimate without them.
- The server reads the list, templates and PDFs from the company's own records. The browser
  sends only what to leave out, the customer's contact details and photo addresses, and photos
  must be in our own storage.
- With pages on, the document viewer offers the PDF instead of an estimate-only preview.

`functions/template-builder-core.js`, `estimate-pages-core.js` and `claim-wording-filter.js`
are copies of the files in `docs/pro/js`. Change both; `tests/estimate-pages-2026-12-22.test.js`
fails if they differ.

### What a real print showed (2026-12-22)

`tests/estimate-pages-real-pdf-2026-12-22.test.js` runs `renderPdf` on real Handlebars, the
function's own Chromium and real pdf-lib, then reads the PDFs back page by page. It runs in
the E-sign suites job, which keeps the PDFs a week (`estimate-pages-pdf`). First print:

- **Page one held only the letterhead** on every NBD estimate, pages or no pages. The cover
  (`.cover-v2`, 8.4in) was about 10pt taller than the room under the letterhead, so it moved
  to page two whole. A cover with a photo missed by more. Now 7.2in, and a photo takes the
  room that is left. All eight server documents share that cover, so the fix is its own
  PR (#3630), with a test that prints all eight.
- With own pages on, the letterhead printed again on the estimate's first page. Now once.
- A tall phone photo filled most of a page. Photos are now capped at 3.3in (6in when they
  print one to a row).
- The page number sat 7pt above the rest of the footer. Now on its line.

Found on the way:

- The photos picked on an estimate showed in the on-screen preview and never reached the server
  PDF. **Fixed in the same draft**: they print whole after the project total, or on the company's
  own photo page when it has one, never twice. Not behind the switch.
- The Customer Total copy's cover says "three tiers to choose from" when it prints no tiers.
- NBD's letterhead and "Prepared by" still print jd@, not info@ (`render-pdf.js`
  `NBD_DOC_COMPANY`, `estimate-v2-ui.js` `preparedBy`).
- The estimate date that printed a day early was fixed on its own in #3620.

## Switching it on

Set `templateBuilder: true` on `feature_flags/{uid}` for one person, or on
`feature_flags/_default` for everyone. Off again hides the row and closes the page; saved
templates and saved copies stay where they are.

### Tryout (2026-12-27)

Walked start to finish at computer and phone size on the emulators, as a company owner with
made-up customers, against `main` at `ae9da64`. Fixed from it:

- Download PDF from the customer's Documents squashed the letterhead and pushed the words in: that
  PDF is drawn inside the CRM page, whose CSS styles bare `header`, `section` and `footer` tags.
  The page uses plain `div`s now. One column goes by the page's own width, so a PDF made on a
  phone keeps the letter layout. Print was right all along.
- The Library's All and Contracts counts were one short with the row showing.
- Three formats (Final walk-through, Site visit notes, Crew work order) put their last line on a
  second sheet. All of them print on one page now, and a browser test keeps it so.
- Changing the rows that are always in a table, or taking a column out, emptied the other cells.
- A half filled form was dropped without a question, by the page's own button or the phone's Back.
  Back now goes to the list of templates, and asks first when something isn't saved.
- An estimate page that can't print yet (About us before its own words are in, one with
  signature lines) says so on the setup screen, not only when an estimate is printed.
- The customer's Documents tab offered "Share with homeowner" on these pages, but the customer's
  page never lists them (`functions/portal-doc-policy.js`). The button is gone until that is decided.

Still true: a copy saved to a customer can't be reopened in the form to change a word. It is
filled in again.

## Not built yet

Pages on the homeowner's estimate link, one look across every document, shared texts and
emails, packets, company checklists. The ranked plan is kept outside the repo.
