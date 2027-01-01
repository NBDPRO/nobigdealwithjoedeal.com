# How long a customer's project page link lasts

2026-12-29. `functions/portal-link-life.js`. **Shipped off.**

## Today (off)

A customer has one link (since 2026-12-30, J-127 item 4; before that every tap made another one). Sharing or copying it
again hands back the same link, good for 30 days (90 at most) from that tap and never less than it already had. It opens
100 times. A job that runs longer than that with nobody sharing the link again leaves the customer with a dead one.
"Turn off link" on the customer page ends it; the next share makes a new one.

## On

The same one link, and it lasts with the job:

| The job | The link ends |
|---|---|
| Signed, not closed | 180 days from now. Every time the customer opens the page, and every stage change, the 180 starts again |
| Closed | 90 days after it closed, or on its first end date when that is later |
| Lost, in Trash or archived | On its first end date, as today |
| Not signed yet | As today |

- **The cap: two years** from the day the link was made. A link needs no login, so one on a job nobody ever closes must
  not live for good. After that the next tap makes a new link.
- **Opens:** 100 more when a link runs low, 1,000 at most.
- **Never:** a link that has expired, was revoked or ran out of opens does not come back. A link already sent does not
  end earlier than it would today. A rep's own preview is still a separate one-day link.
- **Links made before** it was switched on join in the first time they are opened, or at the next stage change. The
  extra ones a customer already holds keep working until their own end dates.
- **A signed job with no stage change and no visit for 180 days** loses its link. The next tap makes a new one.

"Closed" is the day the job reached the Closed stage (`stageStartedAt`), not `closedAt`, which is the day it was sold.

## Turning it on

Set `PORTAL_LINK_JOB_LIFE_ENABLED=true` in `functions/.env.nobigdeal-pro` and deploy the functions. Joe's decision.

## Turning it off

Remove the line and deploy. Links already made longer keep their dates (180 days ahead at most); a lost customer's is
still brought back when the page is opened. New taps make 30-day links again.

## What it does to a link

Two fields on `portal_tokens/{token}`: `expiresAt`, still the only end date anything checks, and `floorAt`, the date it
may not go below. Nothing about who can open a link changes (`functions/portal-authz.js`).
