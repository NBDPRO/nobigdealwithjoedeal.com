# Crew photo link (flag `crewPhotoLink`), 2026-12-29

Plan item 4.3b: a link the office hands to a crew, no login, to add photos to one job and nothing else. Ships off.

## What it does

| Piece | Where |
| --- | --- |
| Make one, copy it, see when it runs out, turn it off, replace it | Customer page, under Production: `docs/pro/js/crew-photo-link.js` |
| The page the crew opens | `/pro/crew-photos#<token>`: `docs/pro/crew-photos.html`, `js/pages/crew-photos.js`, `css/crew-photos.css` |
| Server | `functions/crew-photo-link.js` (`crewPhotoLink` callable, `crewPhotoUpload` via `/api/crew-photos`), rules in `crew-photo-link-logic.js` |
| The link's record | `crew_photo_links/{sha256 of the token}`, closed to every browser |
| Tests | `tests/crew-photo-link-2026-12-29.test.js` (server), `tests/crew-photo-link-page-2026-12-29.test.js` (screens), `tests/firestore-rules.photo-exif-fields.test.js` (emulator) |

- Copy only. Nothing is texted, emailed or shared by the app.
- One link per job at a time; making a new one turns the old one off. It lasts 1, 7, 14 (default) or 30 days, and stops
  when the job is closed or lost, or the customer is in the trash. Work after the install still takes photos.
- 200 photos per link, 100 per day, one at a time, 8 MB each, jpeg / png / webp.
- The crew sees the company's name, the street line of the job's address, and the photos picked on that phone. No city,
  customer name, phone, price, note, document or other photo is ever in an answer.
- A photo lands as `source: 'crew_link'` with `crewName`, `crewLinkId`, `jobId`, its phase, and
  `sharedWithHomeowner: false`. Both galleries tag it "Crew". `firestore.rules` lets no browser write that source.

## Choices worth knowing

- **Only a hash of the token is kept** (the homeowner's link keeps the token itself). So a lost link is replaced, not
  looked up. The token sits after the `#`, which browsers send to no server and in no referrer.
- **Photos go to the job's own folder**, `photos/{rep}/{customer}/`, not a new one, so the image pipeline, delete, export
  and erasure rules already cover them. Each is decoded and written again (`photo-reencode.js`), which drops location data.
- App Check cannot be sent by a no-login page, as on the homeowner upload. The token, the per-IP limit and the caps are
  the gate, and the link, switch, customer and job are read again on every photo.
- The switch is read for the login that made the link. Off = that person's links refuse.
- English only. `crew-spanish.js` knows job sheet lines, not this page's words, and its words are still unchecked.

## Turning it on

`crewPhotoLink: true` on one login's `feature_flags/{uid}`. The two functions, the rules and the hosting rewrite deploy
with the PR; with the flag off no link can be made.
