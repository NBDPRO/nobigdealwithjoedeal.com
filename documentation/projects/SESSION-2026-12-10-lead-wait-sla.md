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
- First contact is the earliest of: a first-response stamp, a door knock, a matched call (placed, or inbound and
  answered), the first move out of New, or a logged touch. A missed inbound call or an inbound text is not contact,
  but the server's last-contact stamp from one still counts as contacted (the CRM's existing meaning).
- A time is shown only when the data pins it. A last-touch stamp later than arrival proves contact, not when, so
  that lead gets no chip and counts as "untimed" in the weekly numbers.
- Imported and sample leads are not timed. A lead made from a call or at the door counts as answered at once.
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
    for 7 days. Text only, no clicks. Viewers see chips.
  - A count beside Call Center in the sidebar (`lw-nav`, its own element): new leads past the limit. Hidden at 0, for
    viewers and in the collapsed sidebar.
  - Next steps: a "Reply clock" line, then the late rows under "Uncontacted > N min (n)", longest wait first, then
    the usual list. The minute tick regroups only when the overdue set changed and nobody is typing, a row is open,
    the editor is open or a recording is playing.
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

## Before it ships

- Look at it in the real dashboard (it was checked in tests and a stand-alone page, not with live Firebase data).
- Known limit: recordings are filed every 30 minutes, so a lead a rep already called can read late, and count in the
  sidebar, until the call row or the server's last-contact stamp lands.
- Jo to confirm the assumptions above, in particular hours counting seven days a week.
- Wire `medianFirstResponseBySource` into the Weekly tab once PR #3424 lands.
