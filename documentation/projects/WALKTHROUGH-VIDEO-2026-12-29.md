# Walkthrough videos on a job (2026-12-29)

Off. Flag `jobClips`. On a job's Photos tab a person records a 1 to 3 minute video or adds one from the phone. The
server makes the copies people watch; the customer sees a video only when a person marks that one.

## Switches

- On for one person: `feature_flags/{uid}.jobClips = true`. For everyone: `feature_flags/_default.jobClips = true`.
  The browser and the server read the same flag; an unreadable flag is off.
- Stop at once, for everyone, the customer's page included: `feature_flags/global.jobClipsDisabled = true`
  (read again within a minute).
- Before the first switch-on: deploy the Storage rules, the Firestore rules and the indexes (`clips.sweepAtMs`), and
  check that the bucket answers `GET` from the site's address (`cors.json`), or Take a still hides itself.

## How it works

1. The phone keeps the video in a database of its own (`docs/pro/js/job-clip-store.js`) when it has room. The photo
   queue is not used: it holds 80 MB in all and its drain uploads what it finds as a photo. With no room the screen
   says that closing the app loses the video, and offers to save it to the phone.
2. `jobClip` `start` gives an upload place, `photos/{uid}/{leadId}/clips/{clipId}/original`, and writes
   `leads/{leadId}/clips/{clipId}`. Only the server writes that record. A lost signal pauses the upload and it goes on
   from its place. After the app was closed it starts again from the beginning (the browser forgets the place).
3. `onPhotoUploaded` (already listening on `photos/`) queues it; `jobClipWorker` converts: `play.mp4` (720p, sound),
   `silent.mp4` (no sound track), `voice.m4a`, `poster.jpg`. Metadata is stripped and the finished files are read back
   to check there is no place on them and no sound on the silent one. A failure is written on the video and nothing
   runs again by itself; Try again works up to three conversions in all.
4. Show the customer copies the silent file to a new name. The customer's page gets our own address for it,
   `/portal-file/<link>/clip/<id>/v` (and `/p` for the picture; `functions/portal-files.js`, 2026-12-31), which checks
   the link, the company, the mark and the switch on every load and then sends the player to a Storage link good for
   half an hour. Turning it off deletes that copy, so links already opened stop working too.
5. Draft a note from the voice sends `voice.m4a` to `transcribeVoiceMemo`, without a job id so that it saves nothing.
   The words land in a box; Save note writes an ordinary note.
6. Take a still copies the frame on the screen and saves it with the job's photos, the usual way. It is 720p.

## Limits

3 minutes (5 seconds of grace), 300 MB, 30 videos a job, 40 new ones a person a day, two conversions at a time,
nine minutes each. The original is kept, private, with its location: no client can read it (Storage rules).

## Deleting

Photos have no Trash of their own; videos do, because a walk on a roof cannot be taken again. Delete hides a video
from the customer at once and keeps it 30 days (`sweepAtMs`, swept inside `reelCleanup`). Everything sits in the job's
photo folder on purpose: removing a customer for good, closing an account, moving a removed member's files and the
storage export already cover `photos/`, and the lead sweep walks every subcollection.

## Not built

The desktop customer page (`customer.html`) has its own photo grid and no video card yet.
