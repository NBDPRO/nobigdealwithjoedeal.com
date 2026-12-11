# Call Center: a Re-engage queue for leads gone quiet (2026-12-10)

Branch `claude/reengage-queue-f3`. Jo's ask: add a "Re-engage (21+ days quiet)" queue to Call Center Next steps,
listing open leads (not won or lost) whose last activity is N or more days old, where N is a tenant setting that
defaults to 21. Each row shows days quiet, lead source and last touch, and suggests three editable value-touch
templates (a nearby project photo, a relevant testimonial, a seasonal check; never "just checking in"). Reuse the
existing Done / Snooze / Not this / Lost-with-reason actions. Nothing auto-sends.

## Jo's decisions

Asked for:

- The queue lives on the Next steps tab. N is a tenant setting, default 21.
- Each row shows days quiet, source and last touch, with three editable templates.
- The existing row actions are reused, and nothing sends on its own.

Assumptions (a headless run, so the safer reading was taken each time; Jo has not confirmed these):

- "Open" means not won, not lost and not an in-production job. "Last activity" is the newest logged call, text,
  contact, reply, customer message, shared file or stage move. It is never the record's `updatedAt`.
- Days are calendar days in the tenant's zone (Eastern by default).
- A lead with a Next step, a follow-up date today or later, a snooze, or a step dismissed in the last 7 / 30 days is
  not in the queue. Do Not Contact leads are counted, not listed.
- "Editable templates" means each suggestion opens as an editable draft. Tenant-stored template wording is a
  follow-up.
- The templates state no job, review, weather or price on their own: the rep fills the brackets. No links.
- Texts are offered only with written texting consent on file (the Call Brief rule); otherwise the email draft, or
  talking points for a call. Today most leads have no recorded consent, so most rows will offer email or a call.
- A hand-off stamps nothing; the rep taps ✓ Done.
- Open in Mail needs a readable unsubscribe register. Mail opens in the rep's own app, where no server can refuse it,
  so a register that cannot be read (offline, a read error) counts as "maybe unsubscribed" and gets no Mail hand-off.
  The text and call routes are unaffected.
- A greeting uses the first name only when it reads as a name. A web-form first name such as a link, a price or a
  digit string gets "Hi," instead.
- On by default; off with `feature_flags/_default.reengageQueue = false`.

## How it works

- **Rules** (`docs/pro/js/reengage-logic.js`, `window.NBDReengage`): pure, with no DOM and no clock of its own.
  - The setting is `companyProfile.reengage = { days }`: a whole number from 7 to 365. Anything else reads as 21.
  - A lead is listed when it is open, the user may change it, it has no plan (see the assumptions) and its last
    touch is N or more calendar days back. Freshest first, 25 rows. The Call Center search (name or address) reaches
    past the 25.
- **Screen** (`docs/pro/js/reengage-queue.js`, `window.NBDReengageQueue`): one section under the Next steps rows,
  drawn from the leads and calls the view already loaded. Viewers get none.
  - A row shows the name, days quiet, stage / town / phone, source and last touch. Its buttons are Project photo,
    Testimonial, Seasonal check, Call, ✓ Done, Snooze, Not this and Lost….
  - A draft opens in a text box (600 characters). The hand-off buttons stay off until every `[bracket]` is filled in.
    "Check and open in Messages" and "Open in Mail" go through `NBDPhoneShare`. For a text it asks the server first
    (Do Not Text, consent, texting hours), opens the rep's own Messages, and logs the text only after the rep says it
    went out ("message sent"). Before Mail opens, the company's unsubscribe register (`email_suppressions`, one
    document per company and address, the one the customer page already uses) is read; a hit, or a read that fails,
    stops it. With no consent and no email the box holds talking points for a call. It is editable like the others
    (the rep fills the brackets in as they talk), with no Messages, Mail or Copy button, only Close.
  - The greeting takes the first name only when it reads as a name (`firstNameOf` in `reengage-logic.js`).
  - Enter in the days box saves, as the Go key of a phone's number pad expects. The same checks as the Save button apply
    (the feature on, not a viewer, the rules loaded, the account unchanged).
  - ✓ Done writes a 7-day `re_engage` hold and stamps `lastContactedAt`. Not this writes a 30-day hold. Snooze takes
    the view's own path. Each has the view's Undo. Lost… is the pipeline's own `moveCard(id, 'lost')`, which asks for
    the reason unless the lead already carries one. It has no Undo here.
  - An owner or company admin can change the number with "Change". It saves through `_saveCompanyProfile`, and only
    while the profile in memory is that account's own company.
  - An empty list says only that it is empty: a quiet lead can still be a Next steps row above it.
  - With queue rows listed and no Next steps row, the view's own "No next steps right now." / "No one matches."
    sentence would read as false above them. The section root carries `rq-some` when it has rows, and one rule in
    `reengage.css` (`.cc-list:not(:has([data-cc-nrow])) > .cc-empty:has(+ .rq-some)`) hides that sentence then. The
    "Showing the top 60 of N" line is a different element and stays. The view's screen-reader count now includes the
    queue rows (`reengageShown`, set by `reengageSection` and added where the view counts what it showed).
- **Late answers** (the days save, a company profile landing). Each can arrive after the rep has moved on to typing in
  another box. Then the list is not redrawn under their caret: a debt is noted (`owed`) and paid 400 ms after they
  leave the box (a tap on a button is still arriving at that moment). A save that returns after the account or the
  company changed says nothing and draws nothing for the new screen (`sameAccount()` drops what was open). The days
  editor and an open draft carry `data-hold-redraw`, the marker the lead wait-time branch's regroup honours too, so
  neither branch redraws a list under the other's open box.
- **Hook** (`docs/pro/js/call-center-view.js`, three small hunks): the first Next steps render asks the script loader
  for the stylesheet, the rules and the screen file, and asks again if one of the two scripts did not arrive. There
  is no script tag, no bundle entry and no boot bytes. With the files absent or the flag off, the Next steps
  screen is byte for byte what it was.

## Files

- New: `docs/pro/js/reengage-logic.js`, `docs/pro/js/reengage-queue.js`, `docs/pro/css/reengage.css`.
- Edited: `docs/pro/js/call-center-view.js`; version digits in `script-loader.js`, `dashboard.html` and
  `customer.html`; `tests/ci-manifest.json`; `tests/lib/outbound-template-scan.js` (the drafts are customer wording).
- Tests: `tests/reengage-logic-2026-12-10.test.js` (the rules) and `tests/reengage-queue-2026-12-10.test.js` (the
  real view on a fake DOM).

## Before it ships

- **Version numbers and merge order.** This branch sets `call-center-view.js?v=43` in `script-loader.js` and
  `script-loader.js?v=298` on `dashboard.html` and `customer.html`. Other open PRs already hold `script-loader.js?v=`
  282 to 287, 296 and 299 (PR 3444 holds 299, and `call-center-view.js?v=44`), so the lead wait-time branch
  (`claude/lead-wait-sla-f1`) takes 297 with `call-center-view.js?v=42` and this one takes 298. Land that branch first;
  if this one goes first, the other keeps its own 297 on the page tags and takes 43 or higher for
  `call-center-view.js`. Re-run `tests/asset-version-consistency-2026-11-14.test.js` on whichever merges second. PR
  3444 also edits `call-center-view.js`; its hunks and this branch's three merge without a conflict, only the loader
  tags collide.
- **Changing one of the three lazy files later.** Bump its `?v=` in `REENGAGE_FILES` inside `call-center-view.js`,
  then the view's `?v=` in `script-loader.js`, then the loader's `?v=` on `dashboard.html` and `customer.html`.
- Looked at in headless Chrome at 360, 390, 768, 1024 and 1280 px with the real script loader, on the default theme.
  A second pass built pages from the real renderer and the real stylesheets, in the default dark theme and the light
  one, at 320, 360, 390, 414, 768 and 1100 px, and measured them. The empty-sentence rule hides the sentence only
  when it would be false and leaves "Showing the top 60 of N" alone. The count chip reads at 6.1:1 (dark) and 5.1:1
  (light). The focus ring on the days box and the message box is the page's own (4.9:1 and 16.6:1; the first
  version's plain orange was 2.8:1 on dark). The message box is never cut off (238 px tall at 320, 198 px from 360
  up), no row scrolls sideways, and the row buttons' labels sit centred.
- Not tried on a real phone: the hand-off into Messages and Mail, the iOS keyboard, Safari, the installed app. Not
  run either: a screen reader, and the Firestore rules emulator for saving `reengage.days` (the rules let an owner
  or company admin write the map and do not check its value; a bad stored value reads as 21). The unsubscribe-register
  read is tested against a stub of the document read, not against live data.
- Known limits:
  - The Next steps tab count leaves out queue rows.
  - The empty-sentence rule uses `:has()`. A browser without it keeps the view's "nothing here" sentence above queue
    rows; the rows and every action still work.
  - The section has no loading or failure state: it appears when its three files arrive, and a stylesheet that fails
    to load is not fetched again until a reload. With the files absent the screen is the old one.
  - Opening a second draft discards what was typed in the first.
  - A company profile that lands while the rep is typing in another box waits until they leave it.
  - "Last touch" can wrap a long date across two lines on the narrowest phones. It is a date, not an overflow.
- Found, not fixed here (it is how `main` already behaves): the view's own Snooze counts days as 24-hour blocks from
  now (`ymdIn` in `call-center-view.js`), so a snooze tapped within an hour of midnight, across a clock change, can
  land a day off. Re-engage rows use that same Snooze path.
