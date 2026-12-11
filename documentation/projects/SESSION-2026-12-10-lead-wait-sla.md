# Lead wait timer and reply limit (2026-12-10)

Branch `claude/lead-wait-sla-f1`. Jo's ask (Tamko Strong 2026, Phase 2, F1): find when a lead arrived and when
someone first reached them, then show (a) a live wait chip on lead cards, (b) an "Uncontacted > {SLA} min" group in
the Call Center's Next steps, (c) a tenant setting for the limit and business hours (default 15 min, 7:00 AM to
8:00 PM ET, editable) and (d) a pure function for the median first response by confirmed source per Eastern week,
ready for the Weekly tab in PR #3424. In-app only: no text, push or email.

## Jo's decisions

- In-app badge and alerts only. Nothing is sent, and nothing is written to a lead.
- Strict tenant isolation, Eastern time for day and week math, no boot bytes (lazy bundle), failing tests first.

Assumptions (headless run, the safer reading was chosen; Jo to confirm):

- The reply clock counts only minutes inside the tenant's hours, every day of the week. A lead that arrives after
  hours starts counting at opening time.
- Hours are in the tenant's existing time zone (Eastern unless the company profile says otherwise). The zone is not
  part of the new setting.
- First contact: a first-response stamp (the Speed to lead feature writes it) wins outright, even over earlier
  evidence. Without one it is the earliest of a door knock, a matched call (placed, or inbound and answered), the first
  move out of New, or a logged touch. A missed inbound call or an inbound text is not contact, but the server's
  last-contact stamp from one still counts as contacted (the CRM's existing meaning).
- A time is shown only when the data pins it. A last-touch stamp later than arrival proves contact, not when, so
  that lead gets no chip and counts as "untimed" in the weekly numbers.
- Imported and sample leads are not timed. A lead made from a call or at the door counts as answered at once. A lead
  marked Do Not Contact is not timed either: no chip, not on the count, not in the group.
- Stamping a permanent first-contact time on the lead (so every answer has an exact number) is a follow-up for Jo to
  OK.
- On by default; off with `feature_flags/_default.leadWait = false`.
- The Inbox's and Home strip's own 30-minute "new lead" windows are unchanged.

## How it works

- **Logic** (`docs/pro/js/lead-wait-logic.js`, `window.NBDLeadWait`, pure, no clock reads):
  - `config(profile)` sanitises `companyProfile.leadWait = { slaMinutes, openMin, closeMin }`; anything malformed
    falls back to 15 / 420 / 1200 (hours fall back as a pair).
  - `businessMs`, `dueMs`, `isOpenAt` walk the tenant's local days through `schedule-window.js`, DST-correct, with
    cached formatters and bounded loops (400 days).
  - `firstContact`, `status`, `chip`, `overdue`. Overdue skips the same parks Next steps does (snooze, a later
    follow-up date, a running hold, lost), so the sidebar count and the list agree.
  - `medianFirstResponseBySource(o)` takes the same options object as the Weekly tab's week report. Its cohort is
    timed leads only (imports and samples are out), and a lead still waiting never counts as zero.
- **Screen** (`docs/pro/js/lead-wait.js`, `window.NBDLeadWaitUI`, plus `docs/pro/css/lead-wait.css`):
  - Chips on kanban cards, desktop list rows, phone list cards and Next steps rows (never on job cards):
    "Waiting 6 min", red once past the limit, "After hours" or "..., paused" outside hours, "Answered in 4 min"
    for 7 days. Text only, no clicks. Viewers see chips. A late chip also holds a hidden ", past the limit" (`.lw-sr`)
    for screen readers, and a Next steps row's button is described by its chip (`aria-describedby`).
  - A count beside Call Center in the sidebar (`lw-nav`, its own element): new leads past the limit. Hidden at 0 and
    for viewers. In the collapsed sidebar it is a small ring in the bottom corner of the icon (the Call Center's own
    count has the top corner), as the repo's other rail counts are.
  - Next steps: a "Reply clock" line, then the late rows under "Uncontacted > N min (n)", longest wait first, then
    the usual list. The minute tick regroups only when the overdue set changed and nobody is typing, a row is open,
    the editor is open, a recording is playing, a box or draft is marked `data-hold-redraw`, or the rep's hands were
    on the screen in the last 2.5 seconds.
  - The editor (owner, admin, company admin only) saves the whole map through `_saveCompanyProfile` with the usual
    guards (profile loaded, same company key at open and at save, claims loaded) and says "Saved." only when the
    profile really holds the new values.
- **Loading:** `home-strips.js` registers and kicks the `leadwait` bundle; the Call Center asks for it by name. With
  the module absent the Next steps list renders byte-for-byte as before.

## Files

- New: `docs/pro/js/lead-wait-logic.js`, `docs/pro/js/lead-wait.js`, `docs/pro/css/lead-wait.css`,
  `tests/lead-wait-logic-2026-12-10.test.js`, `tests/lead-wait-ui-2026-12-10.test.js`.
- Edited: `docs/pro/js/home-strips.js` (the kick), `docs/pro/js/call-center-view.js` (one helper and the Next steps
  branch), `docs/pro/js/script-loader.js`, `docs/pro/dashboard.html` and `docs/pro/customer.html` (version bumps
  only), `tests/ci-manifest.json`.

## Review (two rounds on 2026-12-10 and 2026-12-11)

Independent reviewers (time, tenant isolation, outreach, regression, ask-fit and security lenses) read this branch. Every
confirmed finding was fixed test first (a red test commit, then the fix), except two nits that are written down instead:
this note's old wording of first contact (fixed above) and the stale role after an in-page account switch (a known limit
below). What changed because of them:

- **Time:** a follow-up date parks a lead by the Call Center's own Eastern day (its `todayYmd`), not the browser's.
- **Tenant:** call rows count only for the signed-in account's own uid, so another account on the same page never
  answers a lead.
- **Outreach:** Do Not Contact leads are not timed. The "nothing is sent" test also watches windows, navigation, links
  and the clipboard.
- **Hands on the screen:** the clock never draws the Call Center's list under a rep's hands (2.5 s quiet period, and
  `data-hold-redraw`, which the Re-engage queue's boxes set too). A save that lands late does not draw over a box the rep
  has moved on to.
- **Loading:** a lost logic file is asked for again on the next draw, and a loader that throws cannot blank the list
  (the same bytes as `main` draw instead).
- **Next steps list:** the "Everyone with a next step" note prints only when rows follow it (it was orphaned once 60 late
  leads filled the cap).
- **Chip layout:** a row that carries a chip wraps instead of squeezing the name ("Jennifer Tho..." at 360 px). Measured
  in Chrome at 320 to 768 px: no name is cut from 360 up and nothing scrolls sideways; at 320 only a 32-character name is.
  A row with a chip can be 42 to 45 px tall when the chip or the due label drops to a second line.
- **Chip colour:** the plain and the paused chip words mix the theme's muted colour half-way to its text colour. They
  clear 4.5:1 on all 82 themes across the five surfaces a chip sits on (worst 4.79; it was 2.89). The other three states
  keep the repo's own `--ui-*-text` tokens: on the default dark kanban card "Answered" measures 4.47:1 and late 4.50:1,
  and a few novelty themes (easter, ghost, gameboy-dmg) are under 4.5:1 for waiting, answered or late. Left as the
  tokens' own behaviour.
- **Collapsed sidebar:** the count used to vanish there while the repo shows its other counts there on purpose. It is
  now a corner ring (box 16 px tall, no overlap with the Call Center badge on either theme).
- **Screen readers:** a late chip read the same as a waiting one and the chip was invisible inside a Next steps row's
  button (an `aria-label` stands in for what is inside a button). Now: hidden words for a late chip, no `aria-label` on
  a bare span, and the button described by its chip. Chrome's accessibility tree gives "Open Lee Late" the description
  "Waiting 42 min, past the limit".

## Before it ships

- Look at it in the real dashboard. It was checked in tests and on stand-alone pages in headless Chrome (layout at
  320 to 768 px, contrast, the accessibility tree), not with live Firebase data, a real phone or a screen reader.
- Known limit: recordings are filed every 30 minutes, so a lead a rep already called can read late, and count in the
  sidebar, until the call row or the server's last-contact stamp lands.
- Known limit: the sidebar count comes from the lead list and the group from the rows the Next steps engine returns.
  Both skip the same parked leads, but a late lead for which the engine returns no row is counted in the sidebar and
  missing from the group. A search typed into the Call Center narrows the group, not the count.
- Known limit: the row wrap needs `:has()`. A browser without it keeps the old single-line row (long names shorten).
  In the collapsed sidebar the ring sits beside the phone icon and can touch its edge by a few pixels, depending on
  the platform's emoji font.
- Known limit: after an account switch inside an open page, the role that decides who sees the count and the Change
  button can be the previous account's for a few seconds. The Firestore rules decide who may save, so no write goes
  through for the wrong role.
- Jo to confirm the assumptions above, in particular hours counting seven days a week.
- Wire `medianFirstResponseBySource` into the Weekly tab once PR #3424 lands.
