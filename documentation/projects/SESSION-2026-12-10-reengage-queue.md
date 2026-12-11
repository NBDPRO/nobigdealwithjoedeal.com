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
- A lead with a Next step, a follow-up date set for today or later, a snooze, or a step dismissed in the last 7 / 30
  days is not in the queue. The date a Snooze names is where that snooze ends: once its hold is over the lead is back
  on that day, here as in Next steps. Do Not Contact leads are counted, not listed.
- "Editable templates" means each suggestion opens as an editable draft. Tenant-stored template wording is a
  follow-up.
- The templates state no specific job, review, weather event or price on their own: the rep fills the brackets. No
  links.
- Texts are offered only with written texting consent on file (the Call Brief rule); otherwise the email draft, or
  words for a call. Today most leads have no recorded consent, so most rows will offer email or a call.
- A hand-off stamps nothing; the rep taps ✓ Done.
- Open in Mail needs a readable unsubscribe register. Mail opens in the rep's own app, where no server can refuse it,
  so a register that cannot be read (offline, a read error, or a company that cannot be told) counts as "maybe
  unsubscribed" and gets no Mail hand-off. The text and call routes are unaffected.
- A greeting uses the first name unless it is a link, a price, a digit string or a leftover word such as "undefined"
  or "None"; those get "Hi," instead. A placeholder a web form might hold ("Homeowner", "TBD") is not caught: the rep
  edits the draft before it goes out.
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
    stops it. The register is looked up under the company claim the server files it under, or the rep's own uid only
    when the company profile in memory is the rep's own; claims that name no company while another company's profile is
    loaded cannot be told, and count as a failed read. When the read comes back, the lead's address and flags are looked
    at again: a customer who was flagged, or whose address changed, while it was out gets no Mail.
  - With no consent and no email the box holds words for a call: the same greeting, the project and testimonial
    wordings without the promise of a photo or a pasted review (nothing can be attached or pasted into a call), and no
    STOP line. It is editable like the others (the rep fills the brackets in as they talk), with no Messages, Mail or
    Copy button, only Close.
  - Opened from the keyboard, a draft puts the cursor in its box (the box sits after the row's other buttons, and the
    days editor already does this). A tap or a click leaves it on the button, so a phone's keyboard does not rise over the
    draft. Escape is not bound: it would throw away typed words, and Close and Cancel are there. When the view redraws
    the whole screen on an event of its own, the new box gets the cursor back where the rep was (`keepCaret` /
    `putCaret`), and only a box that has the cursor is touched.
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
- Tests: `tests/reengage-logic-2026-12-10.test.js` (the rules, 317 checks) and `tests/reengage-queue-2026-12-10.test.js`
  (the real view on a fake DOM, 378 checks).

## Review (final round, 2026-12-11)

Fuzzing, outreach-state, code, browser and claims reviewers read this branch again. Each confirmed finding has a red
test commit ahead of its fix (three fix commits also adjusted an assertion they satisfy: the hand-off order, the name
rule and the call words):

- **A snoozed lead came back a day late.** The view's Snooze writes the day it names as `followUp`, with a hold that
  ends at the start of that day. The queue read that date as a plan "for today or later", so a lead snoozed to Monday
  stayed out of the queue all of Monday although Next steps showed it back. A Snooze's own date (`kind: 'snooze'`, the
  hold's end day equal to the date) now parks nothing once the hold is over. Tested across a clock change as well.
- **Leftover words in the first-name box.** The greeting turned away links, prices and digit strings but let
  "undefined", "null", "NaN", "None", "Unknown" and "In-house" through ("Hi undefined,"). They get "Hi," now. A real
  name that only starts the same ("Nan", "Nolan", "Noelle", "Una") is still a name.
- **An older lead with no stamped role and a display-name stage** ("Closed Won", "In Progress", "Closed Lost") read as
  open, because the role function only knows the snake_case spelling. It is now asked with the stage as stored first,
  then the snake_case form, and a won, lost or in-production answer from either takes the lead out. A name that cannot
  be decided by its words ("Approved") stays open.

## Review (round 4, 2026-12-11)

A last wave (outreach-state, fuzz, code and browser lenses, plus a combined-tree check with the lead wait-time branch)
read the hand-off and the draft box again. Each confirmed finding got a red test first, then the fix; the new checks
were mutation-tested (17 deliberate breakages of the fix lines, all caught except one that is equivalent: the redraw-side
focus check repeats the put-back's own).

- **Register key.** The unsubscribe register was looked up under `companyId || uid`. When the claims had loaded as `{}`
  (what the dashboard leaves after a thrown claims read) a company member got their own uid, found an empty register
  and could open Mail for an address on the company's list. With no company claim the uid is now used only when the
  company profile in memory is the rep's own; otherwise the key is unknown and the answer is "cannot check".
- **The lead changing while the register was read.** The gate was checked when the rep tapped. It is checked again when
  the read comes back, against the lead as it is then: flagged (Do Not Contact, an unsubscribe) or an address that moved
  (or went) in between means no Mail. A closed or replaced draft was already handled.
- **Keyboard into the box.** Opening a draft from the keyboard left the cursor on the button, one Tab per button away
  from the box. It now moves into the box. A tap or a click does not, so a phone's keyboard stays down until the rep
  taps the box.
- **Cursor kept across a redraw.** The view redraws the screen on events of its own, which made a new box with the
  cursor at the start of the words, mid-sentence. The place (and a selection) is put back.
- **Focus ring on the two boxes.** The page's ring colour is written with `:where()` and so has no weight; the global
  `:focus-visible` rule in `nbd-mobile.css` (plain orange, loaded later) won, and the ring on the message box and the
  days box was 2.84:1 on the dark panel. `reengage.css` now names the colour for those two boxes (`--ui-focus`). Measured
  again with the real stylesheets in headless Chrome by a pixel diff of the focused and blurred box: 4.92:1 and 4.89:1 on
  the default dark theme, 16.64:1 on the light one. The buttons in a row keep the shared button ring, the same as on
  Next steps rows (2.84:1 on dark; not changed here).
- **Windows high-contrast mode.** The open draft's button is marked by an orange border, orange-tinted words and a bold
  label. That mode replaces the colours, and every button is bold there, so nothing told the open one apart. A 3 px
  border in `forced-colors` does.
- **Words for a call.** The call-only box repeated the SMS words ("Sending a photo...", "sent us this after we
  finished: [paste their review]"), which a rep cannot do on a call. It has its own words now (`call` on each draft).

## Before it ships

- **Version numbers and merge order.** This branch sets `call-center-view.js?v=43` in `script-loader.js` and
  `script-loader.js?v=298` on `dashboard.html` and `customer.html`. Main is at 282 and 42. Other open PRs hold
  `script-loader.js?v=` 283 to 287, 289, 296 and 299 (PR 3444 holds 299, and `call-center-view.js?v=44`), so the lead
  wait-time branch (`claude/lead-wait-sla-f1`) takes 297 with `call-center-view.js?v=45` and this one takes 298 and 43.
  Whichever of the two merges second conflicts on those three tag lines only: keep the higher number on each and
  re-run `tests/asset-version-consistency-2026-11-14.test.js`. PR 3444 also edits `call-center-view.js`; its hunks and
  this branch's three merge without a conflict, only the loader tags collide.
- **Changing one of the three lazy files later.** Bump its `?v=` in `REENGAGE_FILES` inside `call-center-view.js`,
  then the view's `?v=` in `script-loader.js`, then the loader's `?v=` on `dashboard.html` and `customer.html`.
- Looked at in headless Chrome at 360, 390, 768, 1024 and 1280 px with the real script loader, on the default theme.
  A second pass built pages from the real renderer and the real stylesheets, in the default dark theme and the light
  one, at 320, 360, 390, 414, 768 and 1100 px, and measured them. The empty-sentence rule hides the sentence only
  when it would be false and leaves "Showing the top 60 of N" alone. The count chip reads at 6.1:1 (dark) and 5.1:1
  (light). The focus ring on the days box and the message box takes the page's ring colour through a rule of its own
  in `reengage.css` (4.9:1 on dark and 16.6:1 on light, measured on the final stylesheets; round 4 above explains why
  the page's own rule did not reach them). The message box is never cut off (238 px tall at 320, 198 px from 360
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
  - The view's Snooze names its day in Eastern time but ends the hold at midnight of that day on the phone's own clock.
    On a phone east of Eastern (an Atlantic-zone phone) that midnight falls on the Eastern day before the one named,
    so the lead keeps the old answer here: back a day later than Next steps shows it, never earlier.
  - Escape does not close an open draft. It would throw away what was typed; Close is the button for that.
  - The kill switch (`feature_flags/_default.reengageQueue = false`) takes the section away and stops its behaviour,
    but the three lazy files are still downloaded. Taking them off the wire too would mean reading the flag before the
    view asks the loader for them.
  - The words for a call are fixed text. Tenant-stored wording for all the drafts is the follow-up named above.
- Found, not fixed here (it is how `main` already behaves):
  - The view's own Snooze counts days as 24-hour blocks from now (`ymdIn` in `call-center-view.js`), so a snooze tapped
    within an hour of midnight, across a clock change, can land a day off. Re-engage rows use that same Snooze path.
  - A double tap on ✓ Done, Not this or Snooze writes the hold twice (the second write is the same value, and each
    shows its own Undo toast). The write is the shared view's `holdStep`, which marks the row busy but does not look
    at that mark on the way in; plain Next steps rows behave the same.
  - On the narrowest phones (360 px and under) the view's Snooze picker clips its "Tomorrow" label: `nbd-mobile.css`
    forces the padding of `.btn-ghost` with `!important`. The rects are the same on the view's own rows.
