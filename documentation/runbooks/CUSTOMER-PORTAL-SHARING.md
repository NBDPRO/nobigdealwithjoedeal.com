# What a customer can open from their page, and how it stops

2026-12-30 (J-127, J-128). Code: `functions/portal.js`, `functions/portal-files.js`, `functions/portal-share.js`,
`functions/signing-records.js`; the CRM's panel is `docs/pro/js/customer-share-panel.js`.

## The link

A customer has one project page link. Sharing it again hands back the same one, good for 30 more days
(`PORTAL-LINK-LIFE.md`). The panel under the action bar on the customer page says whether it is live and until when, and
**Turn off link** ends it on every copy. A rep's own look, in the CRM's preview or on the real link in a browser signed in
to NBD Pro, is never recorded as the customer's.

## Photos and files

The page is given no Storage address. Each photo, document and signed paper is `/portal-file/<link>/…`, served by
`getPortalFile`, which checks on every load that the link is live and the item is this customer's, this company's and
shared at that moment. Turn the link off, unshare the photo or hide the paper, and the address stops.
A walkthrough video (flag `jobClips`, off) has the same kind of address. Once it is checked, the player is sent to a
Storage link good for half an hour, because a phone asks for a video in pieces.

A photo is never sent as it was stored, because the file a phone wrote can carry the house's GPS position. The stripped copy goes out
when there is one; without one the picture is re-encoded on the way. One that can't be converted (some HEIC files) is
not sent at all: the page shows "This photo isn't ready yet" and the panel tells the rep how many are in that state.

Photos that came in before their record did were left without a stripped copy; `onPhotoRecordCreated`
(`functions/image-pipeline.js`) now joins them. Older ones: `node scripts/backfill-photos-variants.js` (dry run unless `--apply`).

**Still outside this:** a report or generated document opened in the page's viewer is an HTML file that already
contains links to stripped photo copies. Those copies carry no location, but their addresses keep working for whoever
saved them.

## Where the page and the stage disagree

The page reads the job's records (signatures, schedule, invoices, completion) as well as its stage
(`functions/homeowner-progress.js`), so a finished job never offers a visit and an unsigned one is never called signed.
When the two disagree the panel says so in a sentence; it changes no stage by itself.

## Which visit, and which step (2026-12-30, J-135)

- **The visit** picked in the scheduler on the customer page is saved on the customer (`bookingKind`, with the stage it was
  picked at) and the page offers it. A pick made before the estimate stops counting once the job is at the estimate; after
  signing the page offers a call whatever was picked. With no pick the page goes by the job's trades.
- **The step** moves to Estimate once a quote is on the page (a shared estimate, or a shared PDF called a proposal, estimate
  or quote on a job that isn't insurance), even if nobody moved the card. The inspection is ticked only when a visit on the
  calendar has been and gone, and is left out otherwise.
- **The estimate shown** is the signed one, then the one out for signature, then the primary one if it is shared, then the
  newest shared one. The panel says so when the primary one isn't what the customer sees.
