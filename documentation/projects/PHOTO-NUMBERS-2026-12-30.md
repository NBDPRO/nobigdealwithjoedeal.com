# Photo numbers and one shared set (flag `photoNumbers`), 2026-12-30

Section C7 of J-128. Every photo on a job gets a permanent internal number. A photo shared with anyone outside also gets a
shared number that counts up from 1. There is one shared set per **job**: the customer page, both photo reports, their
link pages, the paid-job packet and the supplement packet all show the same photos with the same numbers. Ships dark.

*Changed the same day after Lincoln's check (FIX): one set per job instead of per customer, a first order somebody can
choose, only the shared set on the customer page, whole captions, no 24-photo cut in the packet, and the supplement packet.*

## What a user sees

- **Photos tab:** "Internal #57" on every photo, and "Shared #7" or a **Share** button. A box finds a photo by either
  number or by file name. The full-size view carries the same line with the file name.
- **Two jobs for one customer:** each job counts from 1. The Photos tab says the job's name beside each number, and the
  customer page shows one job's photos at a time, by name. One report is for one job; a mix is refused.
- **The first order:** "Set the order" puts a job's shared photos in a chosen order, 1, 2, 3, by typing numbers or pasting a
  list of file names. It is offered until a paper is made or the customer opens their page. After that numbers never move.
- **Captions:** the caption on a shared photo (the one written for the homeowner, else the photo's own description) goes
  with it to the customer page, whole, through the same wording rules as the reports.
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

One record per job, written only by the server: `leads/{id}/photoSets/{jobId}` =
`{ v, nextNo, nextShared, usedAt, orders, photos: { [photoId]: { n, s, on, at, off, gone } } }`.
`usedAt` is set by the first paper or the first look by the customer (never by our own preview), and fixes the numbers.

Which job a photo is on: the `jobId` written on it, if this customer has that job; else the job it is already numbered in;
else the customer's current job (`j1` when it has no record yet). So a new current job never moves a numbered photo.

| Record | Holds | Written by |
| --- | --- | --- |
| `photoSets/{jobId}` | every photo's two numbers on that job | server |
| `photoSets/{jobId}/changes/v{N}` | what was shared, taken back, deleted or put in order, when, and who set the order | server |
| `photoPapers/{id}` | what each paper showed, the whole set that day, link and email | server; a person may write only `gaveTo` |

- `functions/photo-numbers.js`: the trigger `photoNumbersOnWrite` and the callable `setPhotoOrder`. `functions/photo-set.js`: `sync()`, and the checks the papers go through.
- `functions/photo-numbers-logic.js` and `docs/pro/js/photo-numbers-logic.js` are the same file twice; a test holds them equal.
- `sync()` runs in one transaction that reads the customer's records and every photo on the customer, so two uploads at one moment
  can't get one number. It works from what is true now, so a late, repeated or lost event does no harm.
- `render-pdf.js holdToSharedSet` replaces the photos the browser sent with the server's own record of the shared set.
  The number, the address and the count are never the browser's.
- Printed copies are the ones the image pipeline made, which carry no camera data. A photo with no such copy yet is left off.

## Decisions

1. **Numbered per job.** This was per customer first. Lincoln's check asked for per job (JFK's working default; Joe can
   change it). The cost: a homeowner with two jobs has two photos called "Photo 1", so the job's name is always shown.
2. **A photo taken back and shared again gets its own number back.** The number is never given to another photo. A paper
   already out then still points at the right picture.
3. **A photo the homeowner sent** is not on their page until someone here shares it, so nobody outside sees a photo the
   others don't. They still see that it was sent.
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

- A photo moved to another job gets new numbers there, and its old number is left empty.
- A caption picked from visit notes for one report (#3883, its own switch, off) prints on that report only, so that report
  can say something the other papers don't. Settle that before both switches are on.
- A caption that the claim wording rules refuse is dropped, on the customer page as on the papers, so a caption can be missing there.
- Marking up a photo keeps its number, and papers that show the clean picture are not listed as out of date.
- A shared photo the homeowner sent prints on papers, but a report's link page leaves it to the PDF, and says so.

## Not covered yet

Photos on an estimate or proposal page, the deal packet, the photo on an invoice, the review-ask photo and the Roof Health
report. They keep choosing photos as before and show no numbers. Lincoln asks that the estimate photos follow the shared
set before anyone outside relies on the numbers; #3905 adds the check that they are shared.

## Turning it on

Each step needs Joe's OK.

1. Merge and deploy (the switch is off).
2. `node scripts/backfill-photo-numbers.js` and read the dry run. Try one customer with `--lead=<the ZZ Test record>`.
3. `node scripts/backfill-photo-numbers.js --apply --yes`.
4. Somebody reads the caption or description of every photo already shared, because it goes outside with the photo from now
   on. Take out notes to ourselves, names, costs and any cause of damage: a caption says the condition only. Reword one the
   claim wording rules would shorten, so every outside view shows the same whole caption.
5. Set `photoNumbers: true` on `feature_flags/_default`. The browser reads `_default` and the signed-in person's own flag,
   and the server reads the company owner's, so a company with a crew needs `_default` or every person's flag set.
6. For a job whose shared photos should start in a chosen order, use "Set the order" straight away, before a paper is made
   or the customer opens their page. For the first customer, compare every number and caption with the list first.

Turned on without step 3, a customer's existing photos are numbered the next time one of them changes or a report is made.

## Tests

`tests/photo-numbers-2026-12-30.test.js` runs both acceptance tests on the server code with made-up photos;
`tests/firestore-rules.photo-numbers.test.js` runs the rules. Not run yet: a try on the ZZ Test record in the live CRM.
