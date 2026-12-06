# Call center: AI next step on every call, one shared brain (2026-12-03)

Branch `feat/call-next-step` (worktree `nbd-wt-callnext`). Jo's ask was an overhaul of the call center: AI-suggested best
steps, actions, call-to-actions, nudges and reminders, all wired into the rest of the CRM.

## Jo's decisions

- **One shared brain.** Each customer gets one next step, and the same step shows on the call card, Home / Smart
  Follow-up and the Call Center's Next steps tab.
- **Every call, automatically.** The step comes from the existing `call-center-notes` AI pass (Haiku 4.5). There is no
  new AI call and no new cost line.
- **Actions:** schedule inspection or adjuster meeting, start estimate, follow up on estimate, schedule the job, collect
  payment, review ask, referral ask, order materials, call back, text back.
- **Agent inbox: not yet.**
- **Dashboard boot budget raised 2 KB** (2620 → 2622 KB) for the Smart Follow-up wiring. Jo approved this in chat.

## How it works

- **Server** (`functions/call-center-logic.js`, `call-center.js`):
  - The notes prompt asks for one `next_step`. `sanitizeNextStep` keeps it only if the action is in `NEXT_ACTIONS`.
    `why` is capped at 160 characters, and a `by` date that is not a real date is dropped.
  - Personal calls get none.
  - The step is stored on the `phone_calls` doc as `nextStep`.
  - The lead gets a copy, `callNextStep` (`{action, by, callId, atMs}`, **no why**, because of Q11: viewers read leads,
    not call content). The copy is written only when it is newer than the lead's current copy and the call is not
    handled.
  - Marking the call handled clears the copy; un-handling puts it back. This sync is best-effort and logs
    `call_center_lead_step_sync_failed` on failure.
- **Shared module** `docs/pro/js/next-step-logic.js` (`window.NBDNextStep`):
  - `fromCall`: an open, noted call under 30 days old, whose lead has not moved stage since the call.
  - `fromLeadCopy`: reads the lead's `callNextStep`.
  - `fromLead`: the lead rules, first match wins.
    - Storm: hail of 0.75 in or more within 14 days, and not mid-job → schedule inspection.
    - New lead, never contacted, under 30 days old → call back today.
    - Payment stages → collect payment.
    - Estimate out 5+ days with no contact → follow up.
    - Job done within 60 days and no review asked → ask for a review.
    - Closed 90+ days ago and not reached in 90 days → win-back call.
  - `fromLead` skips leads that are deleted, test data, lost or snoozed. It also skips any lead with a **follow-up date
    still ahead**: Jo already has a plan, so no rule speaks, storm included.
  - `forPerson`: call steps first, then the lead copy, then the rules. Rule steps score 10 lower.
- **Call card**:
  - A "Next step" box shows the why, a due line (late / today / Due Sat) and one button.
  - Call back and Follow up are `tel:` links. Text back is `sms:`, using the drafted reply when there is one.
  - Every other button opens the CRM's own flow: estimate builder, invoice reminder, lead editor, materials list.
  - Schedule inspection and Set adjuster meeting open a date box. Saving writes one `NBDLeadEvents.add` event, then
    marks the call handled.
  - The review ask needs paid in full, not already asked, and a confirm. The referral ask goes through `NBDPhoneShare`
    (consent-checked) and names **no dollar amount** (the Kentucky insurance-job cap).
  - Viewers see none of it.
- **Next steps tab** (Call Center):
  - Lists every customer with a step, most pressing first, top 60, searchable by name or address.
  - Rows backed by a loaded call reuse that call. A rule-only row uses a stand-in id `L:<leadId>`.
  - Saving an appointment from a rule row sets the lead's follow-up to that day (`NBDFollowUpDeck.setFollowUp`), which
    quiets the rules. It does not mark any call handled.
- **Smart Follow-up** (`smart-followup.js`): reads `lead.callNextStep` and shows it as a **call** suggestion.
  `executeSuggestion` auto-sends SMS for non-call actions, so the suggestion is never one.

## Home: tap a Today card to open it (same day, branch `feat/today-card-open`)

Jo's ask: tap a card on Home's Today list and see everything about it right there. Jo's choices:

- **Every card** opens, not just Calls owed.
- **Grow in place**: the card expands in the list; tap it again to close. One card is open at a time.
- **All four kinds of detail** are shown.

What an opened card shows:

- The next step with its one-tap button.
- The customer: stage, address as a Maps link, phone, last contact, follow-up, newest estimate, money owed, notes cut
  at 280 characters, and a link to their page.
- Up to 5 calls, the card's own open calls first. Each shows the way, the time, the length, the **whole** AI summary,
  every promise, Play and the transcript. Any further calls are one link away.

How it is built:

- `today-card-detail.js` and `.css` are a lazy bundle (`todaydetail`) loaded on the first tap. The panel fetches
  `next-step-logic.js` and `next-step-actions.js` itself.
- `today-home.js` keeps only the hook:
  - the open/close state
  - the tap and Enter/Space listeners
  - the `role="button"`, `tabindex` and `aria-expanded` attributes on each card's text
  - the lazy bundle registration
  - carrying the open panel across each repaint; the panel is moved into the new row, so a playing recording keeps
    playing
- `next-step-actions.js` now holds the button code (and its gates) for both the Call Center and Home. Before, it
  lived in `call-center-view.js`.
- Scheduling from Home writes the event and sets the lead's follow-up date. It does not mark the call handled: the
  card's own ✓ Handled does that, and the panel says so.
- The dashboard boot budget went up another 1 KB (2622 → 2623 KB) for the hook, with Jo's OK in chat.
- Test: `tests/today-card-detail-2026-12-03.test.js`. Its new checks were break-tested.


## Call Center UI upgrade (same day, branch `feat/cc-ui-upgrade`, stacked on `feat/today-card-open`)

Why: the session that built the above archived itself before tap-to-open was pushed, and a live walk-through of the
Call Center found the Next steps tab hard to use: customer names were browser-default dark-blue links on black, about
20 filter chips sat above the list (and did nothing on Next steps), the content was a 900 px column even when
maximised, rows were tall, and a step could not be cleared.

Jo's choices:

- **Compact everywhere.** The Nov 20 compact layout is now the default on phone and desktop.
  `callCenterCompact: false` in feature flags brings the full layout back.
- **Every Next steps row gets ✓ Done, Snooze, Not this, and opens in place.**

What changed:

- Desktop: the compact layout runs up to 1240 px with rows in two columns. An opened row, banners and notes span both.
- Tabs: Needs attention, Next steps, All, Needs a next step, then More. The Sort / Filter bar is hidden on Next steps.
- A Next steps row: name and due line, stage / town / phone, the step and why, then the step's button, ✓ Done,
  Snooze ▾ (tomorrow / 3 days / 1 week) and Not this. Tapping it opens the address (Maps), phone, last contact,
  follow-up, notes, a customer-page link and up to 3 calls as full cards, the row's own call first.
- Collapsed call rows show the person's next step as one line.
- **One lead field, `nextStepHold { action, untilMs, kind }`**, read by `next-step-logic.js` (`held`, `holdFor`), so
  Home and the Call Center agree:
  - Done: that action held 7 days, `lastContactedAt` stamped, the open call behind the row marked handled.
  - Not this: that action held 30 days.
  - Snooze: `followUp` set to the date and every step for the person held until then (`action: '*'`).
  - Each has Undo, which writes the prior values back. A held rule step does not promote the next rule.
- Tests: `next-step-logic-2026-12-03` (holds), `call-next-step-card-2026-12-03` (row actions, open in place, compact
  default; break-tested). Suites that test the full layout pin `callCenterCompact: false` in their harness.
- Looked at in a local page at 1440 px and 393 px: two columns on desktop; no sideways scroll on the phone, 44 px+
  buttons.

Still open (Jo's list from the walk-through): many recordings come through SILENT or cut off after the assistant's
greeting; one ranked call queue instead of separate calls owed / promises / next steps; Power Dial; the next step on
the customer page; a missed-call text draft; an end-of-day wrap; unknown-caller matching from the AI summary.

## Files

- Server: `functions/call-center-logic.js`, `functions/call-center.js`.
- Client: `docs/pro/js/next-step-logic.js` (lazy-loaded by the view, not in a bundle), `call-center-view.js`,
  `smart-followup.js`, `docs/pro/css/phone-calls.css`.
- Version bumps: `dashboard.html`, `customer.html`, `script-loader.js`.
- Tests:
  - `call-next-step-2026-12-03` (server)
  - `next-step-logic-2026-12-03` (rules)
  - `call-next-step-card-2026-12-03` (vm screen test: card, buttons, gates, tab)
  - `next-step-wiring-2026-12-03` (Smart Follow-up parity)
  - golden fixture `call-feed-nbd-golden-2026-11-09` regenerated for the new prompt line
  - AI eval `tests/ai-evals/evals.js`
  - boot budget

## Before it ships

- Deploy functions. Nothing happens until the notes pass runs on new calls. Old calls have no `nextStep`, so the rules
  carry the tab until then.
- Watch the first day of `next_step` output in the notes pass. If the model picks `none` too often, or the wrong
  action, the prompt line is in `notesSystemText`.
- Not done, by Jo's call: the agent inbox.
- Not done: the step on the customer page. That page has its own next-action panel, and the shared module is ready for
  it.
