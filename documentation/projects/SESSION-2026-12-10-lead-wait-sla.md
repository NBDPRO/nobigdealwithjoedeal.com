# Lead wait timer and reply limit (2026-12-10)

Branch `claude/lead-wait-sla-f1`. Jo's ask (Tamko Strong 2026, Phase 2, F1): find when a lead arrived and when
someone first reached them, then show (a) a live wait chip on lead cards, (b) an "Uncontacted > {SLA} min" group in
the Call Center's Next steps, (c) a tenant setting for the limit and business hours (default 15 min, 7:00 AM to
8:00 PM ET, editable) and (d) a pure function for the median first response by confirmed source per Eastern week,
ready for the Weekly tab (PR #3424, now on `main`). In-app only: no text, push or email.

## Jo's decisions

- In-app badge and alerts only. Nothing is sent, and nothing is written to a lead.
- Strict tenant isolation, Eastern time for day and week math, no boot bytes (lazy bundle), failing tests first.

Assumptions (headless run, the safer reading was chosen; Jo to confirm):

- The reply clock counts only minutes inside the tenant's hours, every day of the week. A lead that arrives after
  hours starts counting at opening time. Hours are in the tenant's existing time zone (Eastern unless the company
  profile says otherwise); the zone is not part of the new setting.
- First contact: a first-response stamp (the Speed to lead feature writes it) wins outright, even over earlier
  evidence. Without one it is the earliest of a door knock, a matched call (placed, or inbound and answered), the first
  move out of New, or a logged touch. A missed inbound call or an inbound text is not contact, but the server's
  last-contact stamp from one still counts as contacted (the CRM's existing meaning). A day of texts filed from the
  phone (`phone_text_days`) has no direction, so it is never read as contact; a text the rep logs counts through the
  last-touch stamp, as contacted but untimed.
- A time is shown only when the data pins it. A last-touch stamp later than arrival proves contact, not when, so
  that lead gets no chip and counts as "untimed" in the weekly numbers.
- Imported and sample leads are not timed. A lead made from a call or at the door counts as answered at once. A lead
  marked Do Not Contact is not timed either: no chip, not on the count, not in the group.
- Stamping a permanent first-contact time on the lead (so every answer has an exact number) is a follow-up for Jo to
  OK. The Inbox's and Home strip's own 30-minute "new lead" windows are unchanged.
- On by default; off with `feature_flags/_default.leadWait = false`.

## How it works

- **Logic** (`docs/pro/js/lead-wait-logic.js`, `window.NBDLeadWait`; pure, no clock reads):
  - `config(profile)` sanitises `companyProfile.leadWait = { slaMinutes, openMin, closeMin }`; anything malformed
    falls back to 15 / 420 / 1200 (hours fall back as a pair). The minute math walks the tenant's local days through
    `schedule-window.js`: DST-correct, loops bounded at 400 days.
  - `overdue` skips the same parks Next steps does (snooze, a later follow-up date, a running hold, lost), so the
    sidebar count and the list agree.
  - `medianFirstResponseBySource(o)` takes the Weekly tab's options object and files a lead under the week the tab
    does: the day it entered the pipeline (`promotedAt`, else `createdAt`). The wait itself still runs from `createdAt`.
    Its cohort is timed leads only (archived, Do Not Contact, sample, import and prospect leads are out, and so is a
    repeat customer's new job), so take medians from it and counts from the tab. A lead still waiting never counts as
    zero.
- **Screen** (`docs/pro/js/lead-wait.js`, `window.NBDLeadWaitUI`, `docs/pro/css/lead-wait.css`):
  - Chips on kanban cards, desktop list rows, phone list cards and Next steps rows (never job cards): "Waiting 6 min",
    red once past the limit, "After hours" or "..., paused" outside hours, "Answered in 4 min" for 7 days. Text only;
    viewers see them. A late chip also holds hidden words ", past the limit" for screen readers, and a Next steps row's
    button is described by its chip.
  - A count beside Call Center in the sidebar (`lw-nav`): new leads past the limit, hidden at 0 and for viewers. A
    corner ring on the icon when collapsed; at the right edge when open, or on the phone icon's top corner while the
    Call Center's red count shows (the row has no room for both beside the label).
  - Next steps: a "Reply clock" line, then the late rows under "Uncontacted > N min (n)", longest wait first. The
    minute tick regroups only when the overdue set changed and the rep's hands are off the list (typing, a row or the
    editor open, a recording playing, a `data-hold-redraw` box, or the screen touched in the last 2.5 seconds).
  - The editor (owner, admin, company admin only) saves the whole map through `_saveCompanyProfile` with the usual
    guards and says "Saved." only when the profile really holds the new values.
- **Loading:** `home-strips.js` registers and kicks the `leadwait` bundle; the Call Center asks for it by name. With
  the module absent the Next steps list renders byte-for-byte as before. A lost logic file is asked for again on the
  next draw, and a loader that throws cannot blank the list.

## Files

- New: `docs/pro/js/lead-wait-logic.js`, `docs/pro/js/lead-wait.js`, `docs/pro/css/lead-wait.css`,
  `tests/lead-wait-logic-2026-12-10.test.js`, `tests/lead-wait-ui-2026-12-10.test.js`.
- Edited: `docs/pro/js/home-strips.js` (the kick), `docs/pro/js/call-center-view.js` (one helper and the Next steps
  branch), `docs/pro/js/script-loader.js`, `docs/pro/dashboard.html` and `docs/pro/customer.html` (version bumps
  only), `tests/ci-manifest.json`.

## Review (three rounds, 2026-12-10 and 2026-12-11)

Independent reviewers (time, tenant isolation, outreach, regression, ask-fit, security, code, fuzzing and a real
browser) read this branch. Every confirmed finding has a red test commit ahead of its fix (two fix commits also
adjusted an assertion they satisfy), except two nits written down instead: this note's old wording of first contact
(fixed above) and the stale role after an in-page account switch (a known limit below). The PR description lists what
each round changed. Worth keeping here:

- Time, tenant and outreach: a follow-up date parks a lead by the Call Center's own Eastern day (`todayYmd`), not the
  browser's. Call rows count only for the signed-in account's own uid, so another account on the same page never
  answers a lead. The "nothing is sent" test also watches windows, navigation, links and the clipboard.
- Chip words clear 4.5:1 on all 208 themes (the engine's 207 and the stylesheet's 82 together) in both modes, except
  five light-mode combinations, the themes' own gold and green text tokens: waiting on easter (3.45), sakura (3.69),
  frosted (3.98) and lofi (4.21), answered on ghost (3.87). Measured in Chrome on the real stylesheets on a kanban card,
  a list row, a phone card and a Next steps row (late and paused worst 4.80 and 4.54).
- The sidebar ring never shrinks and, beside the red count, perches on the phone icon's corner. Measured at the four UI
  sizes with 1, 12, 99 and 150 waiting: nothing is cut off, the digits stay inside the ring and the red count is
  untouched.
- A row that carries a chip wraps instead of squeezing the name (Chrome, 320 to 768 px: no name is cut from 360 up and
  nothing scrolls sideways; at 320 only a 32-character name is). Such a row can be 42 to 45 px tall.
- Windows high contrast paints every chip alike and drops box-shadows, which took the late chip's ring, its only cue
  besides colour. It gets a 2 px outline of its own text colour there.
- The clock never draws the list under a rep's hands. `data-hold-redraw` is the marker, and the Re-engage queue's boxes
  set it too.
- `medianFirstResponseBySource` files a promoted prospect by `promotedAt`, as the Weekly tab does.
- `call-center-view.js?v=42` was also held by another open PR (since merged). Two PRs with the same tag on different
  bytes merge with no conflict and ship the new bytes under a cached tag, so this branch uses 45.

## Before it ships

- Look at it in the real dashboard. It was checked in tests and on stand-alone pages in headless Chrome (layout at
  320 to 768 px, contrast, the accessibility tree), not with live Firebase data, a real phone or a screen reader.
- Known limits:
  - Recordings are filed every 30 minutes, so a lead a rep already called can read late, and count in the sidebar,
    until the call row or the server's last-contact stamp lands.
  - The sidebar count comes from the lead list and the group from the rows the Next steps engine returns. Both skip the
    same parked leads, but a late lead for which the engine returns no row is counted in the sidebar and missing from
    the group. A search typed into the Call Center narrows the group, not the count.
  - The row wrap needs `:has()`. A browser without it keeps the old single-line row (long names shorten).
  - In the collapsed sidebar the ring covers the lower part of the phone icon (about 7 px of it), and a count of 100 or
    more loses the ring's left edge there. In the open sidebar beside the red count, 100 or more waiting reaches the
    top of the label's first letter (about 5 px wide and 3 px tall at most), and at the Large UI size even two digits
    touch the top of the label's line box by about 1 px.
  - After an account switch inside an open page, the role that decides who sees the count and the Change button can be
    the previous account's for a few seconds. The Firestore rules decide who may save, so no write goes through for the
    wrong role.
  - The kill switch (`feature_flags/_default.leadWait = false`) hides the chips, the group and the count, and the Call
    Center renders as before, but the three files are still downloaded at boot: the flag is read inside them, and it is
    not known that early.
- Version numbers: this branch sets `script-loader.js?v=297` on `dashboard.html` and `customer.html` and
  `call-center-view.js?v=45` in `script-loader.js`. On 2026-12-14 main is at 295 and 43. A PR that changes a file's
  bytes needs a tag above main's that no other open PR uses, or the new bytes ship under a URL browsers already cached.
  `tests/asset-version-consistency-2026-11-14.test.js` (check 3) catches that, but it reads git history, so CI's shallow
  checkout cannot run it: run it in a full clone before merging. The re-engage branch holds 298 and 47, PR 3444 (the
  email digest) 299 and 46, PR 3473 307 and 46, and other open PRs hold the loader at 289, 291, 296, 300, 311, 316, 322,
  324 and 325. Land this branch first. Trial merges on 2026-12-14 (`git merge-tree`) of it with the re-engage branch,
  PR 3444 and PR 3473 conflict on version-tag lines only. Whichever PR merges next moves main's numbers: the one after
  it keeps the higher number on each tag line, raises it if it is not above what main then holds, and re-runs the
  asset-version test.
- Jo to confirm the assumptions above, in particular hours counting seven days a week.
- Wire `medianFirstResponseBySource` into the Weekly tab, which is now on main (PR #3424): the Weekly section of
  `docs/pro/js/lead-source-fixer.js` builds its options with `weekInput(...)` and calls `NBDWeeklyLogic.weekReport`.
  Hand the same options object to the median function, with the phone-call rows as `calls`; `window.NBDLeadWait` loads
  in the background after start-up, so check that it exists. This PR leaves that file alone.
