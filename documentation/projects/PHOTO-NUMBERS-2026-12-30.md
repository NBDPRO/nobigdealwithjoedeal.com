# Photo numbers and one shared set (flag `photoNumbers`), 2026-12-30

Section C7 of J-128. Every photo on a customer gets a permanent internal number. A photo shared with anyone outside also
gets a shared number that counts up from 1. There is one shared set per customer: the customer page, both photo reports,
their link pages and the paid-job packet all show the same photos with the same numbers. Ships dark.

## What a user sees

- **Photos tab:** "Internal #57" on every photo, and "Shared #7" or a **Share** button. A box finds a photo by either
  number or by file name. The full-size view carries the same line with the file name.
- **Sharing:** Share means shared with everyone outside, from one photo or a whole selection. Taking a photo back asks
  first and says how many papers already show it.
- **Reports:** a report prints the shared photos, or some of them. If a picked photo isn't shared yet, the page offers to
  share it first; on no, no report is made. So no paper can carry a set of its own. With nothing shared yet it says so and
  stops; it never offers to share every photo there is.
- **Links already out:** a photo taken back leaves the report's link page and downloads at once. The PDF behind the link
  can't change, and the Photos tab says so before you stop sharing.
- **Reports made before the switch:** a new link to one is refused with "Make it again", because it can show photos that
  were never shared. A link that was already out stays as it was.
- **On the paper:** "Photo 7" under each photo, and one line: "Shared photos 3, 5 and 9 of 33. The full shared set is
  photos 1 to 33."
- **After a change:** the Photos tab lists the papers made before the shared photos last changed, what each one shows
  that is no longer shared, what was shared since, and who has it.
- **Customer page:** "Selected project photos", lowest number first, the number on each tile. No internal number, no file
  name and no count of all photos.
- With the switch off nothing is numbered, read or refused, and the pages load nothing new.

## Where the numbers live

One record per customer, written only by the server: `leads/{id}/photoSets/{id}` =
`{ v, nextNo, nextShared, photos: { [photoId]: { n, s, on, at, off, gone } } }`.

| Record | Holds | Written by |
| --- | --- | --- |
| `photoSets/{id}` | every photo's two numbers | server |
| `photoSets/{id}/changes/v{N}` | what was shared, taken back or deleted, and when | server |
| `photoPapers/{id}` | what each paper showed, the whole set that day, link and email | server; a person may write only `gaveTo` |

- `functions/photo-numbers.js`: the trigger `photoNumbersOnWrite`. `functions/photo-set.js`: `sync()`, and the checks the papers go through.
- `functions/photo-numbers-logic.js` and `docs/pro/js/photo-numbers-logic.js` are the same file twice; a test holds them equal.
- `sync()` runs in one transaction that reads the record and every photo on the customer, so two uploads at one moment
  can't get one number. It works from what is true now, so a late, repeated or lost event does no harm.
- `render-pdf.js holdToSharedSet` replaces the photos the browser sent with the server's own record of the shared set.
  The number, the address and the count are never the browser's.
- Printed copies are the ones the image pipeline made, which carry no camera data. A photo with no such copy yet is left off.

## Decisions

1. **Numbered per customer record, not per job row.** The customer page, reports and photos all hang on the customer. Two
   jobs with their own counts would put two different "Photo 1" in front of one homeowner.
2. **A photo taken back and shared again gets its own number back.** The number is never given to another photo. A paper
   already out then still points at the right picture.
3. **A photo the homeowner sent** stays on their own page, unnumbered, and joins the shared set only when someone here shares it.
4. **Insurance papers list the full shared set in words** and don't link the customer page, because that page also opens
   the customer's money and papers.
5. **Who has a paper** is known for links and emails made in NBD Pro. For a PDF sent another way the tab says there is no
   record, with a button to write down who got it.

6. **An owner or manager can share a teammate's photo** (new line in `firestore.rules`, the three sharing fields only).
   Without it a manager could not make a report from a rep's photos.

## The strongest objections (rule i, from a session that did no work on this)

1. **One pile for everyone takes away choosing by audience.** A photo can't go to the insurer without also being on the
   homeowner's page. Rests on: Joe's own rule for this job, "I want all external parties to get the same shared data."
2. **A missing number shows that something was taken back,** and the log of who got what has no end date. Rests on: "photos
   1 to 4 and 6 to 33" on a paper; `changes` and `photoPapers`.
3. **A report no longer follows the order the photos were dragged into.** With the switch on they print in number order,
   and the customer page is in number order, not Before, During, After. Rests on: `stampReport`, and `numbered` in `portal.js`.

## Known limits

- Merging two customers renumbers the duplicate's photos. Its older papers are listed as "made before two customers were merged".
- Marking up a photo keeps its number, and papers that show the clean picture are not listed as out of date.
- A shared photo the homeowner sent prints on papers, but a report's link page leaves it to the PDF, and says so.

## Not covered yet

Photos on an estimate or proposal page, the photo on an invoice, the review-ask photo, the Roof Health report and the
supplement packet's photo log (#3878, not in `main` when this was written). They keep choosing photos as before.

## Turning it on

Each step needs Joe's OK.

1. Merge and deploy (the switch is off).
2. `node scripts/backfill-photo-numbers.js` and read the dry run. Try one customer with `--lead=<the ZZ Test record>`.
3. `node scripts/backfill-photo-numbers.js --apply --yes`.
4. Set `photoNumbers: true` on `feature_flags/_default`. The browser reads `_default` and the signed-in person's own flag,
   and the server reads the company owner's, so a company with a crew needs `_default` or every person's flag set.

Turned on without step 3, a customer's existing photos are numbered the next time one of them changes or a report is made.

## Tests

`tests/photo-numbers-2026-12-30.test.js` runs both acceptance tests on the server code with made-up photos;
`tests/firestore-rules.photo-numbers.test.js` runs the rules. Not run yet: a try on the ZZ Test record in the live CRM.
