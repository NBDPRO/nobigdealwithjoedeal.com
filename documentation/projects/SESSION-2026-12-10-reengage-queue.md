# Call Center: a Re-engage queue for leads gone quiet (2026-12-10)

Branch `claude/reengage-queue-f3`. Jo's ask: add a "Re-engage (21+ days quiet)" queue to Call Center Next steps,
listing open leads (not won or lost) whose last activity is N or more days old, where N is a tenant setting that
defaults to 21. Each row shows days quiet, lead source and last touch, and suggests three editable value-touch
templates (a nearby project photo, a relevant testimonial, a seasonal check; never "just checking in"). Reuse the
existing Done / Snooze / Not this / Lost-with-reason actions. Nothing auto-sends.

## Jo's decisions

Asked for: the queue lives on the Next steps tab; N is a tenant setting, default 21; each row shows days quiet, source
and last touch with three editable templates; the existing row actions are reused; nothing sends on its own.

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

- **Rules** (`docs/pro/js/reengage-logic.js`, `window.NBDReengage`): pure, with no DOM and no clock of its own. The
  setting is `companyProfile.reengage = { days }`, a whole number from 7 to 365 (anything else reads as 21). A lead is
  listed when it is open, the user may change it, it has no plan (see the assumptions) and its last touch is N or more
  calendar days back. Freshest first, 25 rows; the Call Center search (name or address) reaches past the 25.
- **Screen** (`docs/pro/js/reengage-queue.js`, `window.NBDReengageQueue`): one section under the Next steps rows, drawn
  from the leads and calls the view already loaded. Viewers get none. A row shows the name, days quiet, stage / town /
  phone, source and last touch, with the buttons Project photo, Testimonial, Seasonal check, Call, ✓ Done, Snooze, Not
  this and Lost…. An empty list says only that it is empty (a quiet lead can still be a Next steps row above it). When
  queue rows follow the view's own "No next steps right now." sentence, one `:has()` rule in `reengage.css` hides it,
  because it would read as false; "Showing the top 60 of N" stays. The view's screen-reader count includes the queue rows.
- **A draft** opens in a text box (600 characters), and the hand-off buttons stay off until every `[bracket]` is filled
  in. "Check and open in Messages" and "Open in Mail" go through `NBDPhoneShare`. A text asks the server first (Do Not
  Text, consent, texting hours), opens the rep's own Messages, and is logged only after the rep says it went out. Before
  Mail opens, the company's unsubscribe register (`email_suppressions`, the one the customer page uses) is read: a hit or
  a failed read stops it. It is looked up under the company claim the server files it under, or the rep's own uid only
  when the company profile in memory is the rep's own; otherwise the company cannot be told and it counts as a failed
  read. When the read returns, the lead's flags and address are checked again (a customer flagged, or whose address
  changed, in between gets no Mail). With no consent and no email the box holds words for a call (no promise of a photo
  or a pasted review, no STOP line), editable, with only a Close button.
- **Editing a draft:** opened from the keyboard, the cursor moves into its box; a tap or a click leaves it on the button,
  so a phone's keyboard does not rise over the draft. Escape is not bound (it would throw away typed words; Close and
  Cancel are there). When the view redraws the screen on an event of its own, the new box gets the cursor and selection
  back. Enter in the days box saves, with the same checks as the Save button.
- **Actions:** ✓ Done writes a 7-day `re_engage` hold and stamps `lastContactedAt`; Not this writes a 30-day hold;
  Snooze takes the view's own path; each has the view's Undo. Lost… is the pipeline's own `moveCard(id, 'lost')`, which
  asks for the reason unless the lead already carries one (no Undo here). An owner or company admin can change N with
  "Change"; it saves through `_saveCompanyProfile`, and only while the profile in memory is that account's own company.
- **Late answers:** a days save or a company profile that lands while the rep is typing in another box does not redraw
  the list under their caret (it is owed, and paid 400 ms after they leave the box). A save that returns after the account
  or company changed draws nothing for the new screen. The days editor and an open draft carry `data-hold-redraw`, the
  marker the lead wait-time branch's regroup honours too.
- **Hook** (`docs/pro/js/call-center-view.js`, three small hunks): the first Next steps render asks the script loader for
  the stylesheet, the rules and the screen file (again if a script did not arrive). No script tag, no bundle entry, no
  boot bytes. With the files absent or the flag off, the Next steps screen is byte for byte what it was.

## Files

- New: `docs/pro/js/reengage-logic.js`, `docs/pro/js/reengage-queue.js`, `docs/pro/css/reengage.css`.
- Edited: `docs/pro/js/call-center-view.js`; version digits in `script-loader.js`, `dashboard.html` and
  `customer.html`; `tests/ci-manifest.json`; `tests/lib/outbound-template-scan.js` (the drafts are customer wording).
- Tests: `tests/reengage-logic-2026-12-10.test.js` (the rules, 317 checks) and `tests/reengage-queue-2026-12-10.test.js`
  (the real view on a fake DOM, 378 checks).

## Review (final round and round 4, 2026-12-11)

Fuzzing, outreach-state, code, browser and claims reviewers read this branch in two last rounds. Each confirmed finding
got a red test commit ahead of its fix (three fix commits also adjusted an assertion they satisfy: the hand-off order,
the name rule and the call words), and the new checks were mutation-tested (17 deliberate breakages of the fix lines,
all caught except one equivalent: the redraw-side focus check repeats the put-back's own). The PR description lists
the rounds. Worth keeping here:

- **A snoozed lead came back a day late.** The view's Snooze writes the day it names as `followUp`, with a hold that ends
  at the start of that day, and the queue read that date as a plan "for today or later". A Snooze's own date (a hold
  with `kind: 'snooze'` whose end day equals the date) now parks nothing once the hold is over, so the lead is back on
  the day the toast names, as in Next steps. Tested across a clock change as well.
- **Greeting and stage.** "undefined", "null", "NaN", "None", "Unknown" and "In-house" in the first-name box now get "Hi,"
  ("Nolan", "Una" and other real names that start the same stay names). A lead with no stamped role and a display-name
  stage ("Closed Won", "In Progress") read as open; the stage as stored is now asked first, then the snake_case form.
- **The unsubscribe register.** The key was `companyId || uid`; with claims loaded as `{}` (what the dashboard leaves
  after a thrown claims read) a company member looked up their own empty register and could open Mail for an address on
  the company's list. Fixed as described under "A draft"; the gate is also re-checked when the read returns.
- **The draft box.** The call box has its own words (the SMS ones promised a photo and a pasted review). The focus ring on
  the message and days boxes was 2.84:1 on the dark panel because the global `:focus-visible` rule in `nbd-mobile.css`
  (plain orange, loaded later) outweighed the page's `:where()` ring. `reengage.css` now names `--ui-focus` for those two
  boxes: 4.92:1 and 4.89:1 on the default dark theme, 16.64:1 on the light one (pixel diff of the focused and blurred box
  in headless Chrome, real stylesheets). The buttons in a row keep the shared ring, as on Next steps rows (2.84:1 on
  dark; not changed here). In Windows high contrast the open draft's button gets a 3 px border, since that mode replaces
  the colours and every button is bold there.

## Before it ships

- **Version numbers and merge order.** This branch changes `call-center-view.js`, so it sets that file's tag to
  `call-center-view.js?v=47` in `script-loader.js` and the loader's own tag to `script-loader.js?v=298` on
  `dashboard.html` and `customer.html`. On 2026-12-14 main is at 295 and 43. A PR that changes a file's bytes needs a
  tag above main's that no other open PR uses, or the new bytes ship under a URL browsers already cached.
  `tests/asset-version-consistency-2026-11-14.test.js` (check 3) catches that, but it reads git history, so CI's shallow
  checkout cannot run it: run it in a full clone before merging. Other open PRs hold `script-loader.js?v=` 289, 291, 296,
  299, 300, 307, 311, 316, 322, 324 and 325, and PRs 3444 and 3473 hold `call-center-view.js?v=46`. The lead wait-time
  branch (`claude/lead-wait-sla-f1`) takes 297 and 45 and this one takes 298 and 47, so land that one first. Trial
  merges on 2026-12-14 (`git merge-tree`) of this branch with it, PR 3444 and PR 3473 conflict on version-tag lines
  only. Whichever PR merges next moves main's numbers: the one after it keeps the higher number on each tag line, raises
  it if it is not above what main then holds, and re-runs the asset-version test.
- **Changing one of the three lazy files later.** Bump its `?v=` in `REENGAGE_FILES` inside `call-center-view.js`, then
  the view's `?v=` in `script-loader.js`, then the loader's `?v=` on `dashboard.html` and `customer.html`.
- Looked at in headless Chrome with the real script loader and stylesheets, in the default dark and the light theme, at
  320 to 1280 px: the count chip reads at 6.1:1 (dark) and 5.1:1 (light), the message box is never cut off (238 px tall
  at 320, 198 px from 360 up) and no row scrolls sideways.
- Not tried on a real phone: the hand-off into Messages and Mail, the iOS keyboard, Safari, the installed app. Not run
  either: a screen reader, and the Firestore rules emulator for saving `reengage.days` (the rules let an owner or
  company admin write the map and do not check its value; a bad stored value reads as 21). The unsubscribe-register
  read is tested against a stub of the document read, not against live data.
- Known limits:
  - The Next steps tab count leaves out queue rows. The empty-sentence rule uses `:has()`; a browser without it keeps the
    view's "nothing here" sentence above queue rows (the rows and every action still work).
  - The section has no loading or failure state: it appears when its three files arrive, and a stylesheet that fails to
    load is not fetched again until a reload. With the files absent the screen is the old one.
  - Opening a second draft discards what was typed in the first. A company profile that lands while the rep is typing in
    another box waits until they leave it. "Last touch" can wrap across two lines on the narrowest phones.
  - The view's Snooze names its day in Eastern time but ends the hold at midnight of that day on the phone's own clock.
    On a phone east of Eastern (an Atlantic-zone phone) that midnight falls on the Eastern day before the one named, so
    the lead keeps the old answer here: back a day later than Next steps shows it, never earlier.
  - Escape does not close an open draft (it would throw away what was typed); Close is the button for that.
  - The kill switch (`feature_flags/_default.reengageQueue = false`) takes the section away and stops its behaviour, but
    the three lazy files are still downloaded. Taking them off the wire too would mean reading the flag before the view
    asks the loader for them.
  - The words for a call are fixed text. Tenant-stored wording for all the drafts is the follow-up named above.
- Found, not fixed here (it is how `main` already behaves, and Re-engage rows share the path):
  - The view's own Snooze counts days as 24-hour blocks from now (`ymdIn` in `call-center-view.js`), so a snooze tapped
    within an hour of midnight, across a clock change, can land a day off.
  - A double tap on ✓ Done, Not this or Snooze writes the hold twice (the same value, and each shows its own Undo toast):
    the shared `holdStep` marks the row busy but does not look at that mark on the way in.
  - At 360 px and under the Snooze picker clips its "Tomorrow" label: `nbd-mobile.css` forces the padding of `.btn-ghost`
    with `!important`.
