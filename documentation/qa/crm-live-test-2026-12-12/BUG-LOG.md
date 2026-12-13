# CRM live test, 2026-12-12: bug log

Joe's live test of the CRM (`docs/pro/`) on 2026-12-12 turned up 19 items. This log records, for each one, what the code actually does, whether it reproduced, what changed and which test covers it. The brief came from a bot. It was treated as a hypothesis, and where the code disagreed with it, this log says so with the reason.

The live test's 20th item, the six failing bot connectors (TASK 2), has its own section at the end of this log; that fix shipped separately in #3460.

Branch `claude/project-thread-ofpyjh`, one draft PR. Nothing here sends anything to a customer, and nothing writes production data.

Status key: **fixed**, **partial** (part fixed, the rest named), **not reproduced** (the code path doesn't do what was described; the likely real cause is given).

## Summary

| # | Item | Status |
|---|---|---|
| P1-1 | Add Lead "Notes" doesn't save | fixed |
| P1-2 | "+ Add job" makes the older job vanish from the board | fixed |
| P1-3 | Changing job type resets the stage to New Lead | partial (not reproduced as described) |
| P1-4 | Address autocomplete overrides a typed city | fixed |
| P1-5 | Moving a Closed customer back reopens the old job | fixed |
| P2-1 | "Reply to the homeowner" sits with the internal notes, no confirm | fixed |
| P2-2 | "Stage email ready" / "Building Before & After" toasts read as auto-send | fixed |
| P2-3 | Suggested email text changes between loads, raw `{portalUrl}` | fixed |
| P2-4 | "Won, no invoice yet" fires when invoiced outside the CRM | fixed |
| P2-5 | No stage control on the record page | partial |
| P2-6 | Add job dialog: no stage, invoice date, completion date, address | fixed |
| P2-7 | Service pipeline has no Final Payment stage | fixed |
| P2-8 | Add Lead: two save buttons, several stage dropdowns | fixed |
| P2-9 | Add Lead placeholders look like real values | fixed |
| P3-1 | "Data not loaded" + Retry on first load; "0 customers" | fixed |
| P3-2 | Firestore Listen/Write 400s; 404 on /pro/nosw.txt | not reproduced (diagnosed) |
| P3-3 | Small window: first Pipeline click opened Settings | not reproduced |
| P3-4 | "Last activity" sort oldest-first; follow-ups banner too tall | fixed |
| P3-5 | "Turn on appointment reminders" after every stage change | fixed |

Totals: **15 fixed, 2 partial, 2 not reproduced.**

Update 2026-12-12 (later): Joe went with the suggested answers to decisions 1 to 5 below. That moved P1-2 and P2-7 to fixed and turned the portal moment emails into drafts.

## P1: data loss or wrong data

### P1-1 Add Lead "Notes" doesn't save: fixed
- **Cause:** the Add Lead form's notes box was read into a field the save never wrote, so the note was dropped. A double tap could also start a second save.
- **Change:** `crm-leads.js` writes the form's note to the lead's notes (and the timeline), and a second tap while saving shows "Still saving…".
- **Test:** `tests/lead-form-notes-timeline-2026-12-12.test.js`.

### P1-2 "+ Add job" switches the record and hides the older job: fixed
- **What the code does:** each lead has one *active* job (`lead.activeJobId`, set only by the server in `functions/jobs-mirror.js`). A new job becomes active only once the current one is closed **and** paid in full. That promotion is working as designed, so the header and the lead's own card follow the newest job.
- **The real bug:** `cardsFor` in `docs/pro/js/jobs-store.js` drew a card only for *open* jobs other than the active one, so a closed, paid job (Joe's $450 one) lost its card the moment the new job was promoted.
- **Change:** `cardsFor` returns a card for every job, each with its own stage.
- **Follow-up (decision 2):** opening a job's card now shows that job in the record header. The board card and the card modal pass the card's job id, and the customer page opens with `?job=<id>`. When that job isn't the active one, the header shows its stage, name and value with a "Viewing <job>" note, the job list highlights it, and the header stage button is hidden so a move can't land on the active job by mistake (`customer-jobs.js` `focusJob` / `applyFocus`).
- **Limit:** Edit Info still edits the active job; a non-active job is moved from its own board card.
- **Test:** `tests/jobs-stage1-2026-09-30.test.js` (J3 expectations updated: two cards), `tests/jobs-stages-live-test-2026-12-12.test.js`, `tests/job-focus-2026-12-12.test.js`.

### P1-3 Changing job type resets the stage: partial (not reproduced as described)
- **What the code does:** `changeLeadType` in `crm-pipeline.js` never writes `stage`. I disagree with the brief's diagnosis here.
- **Likely real causes:** (a) the new type's board has no column for the current stage, so `resolveColumn` shows the card in the nearest column, which can be the first one and looks like a reset; (b) changing type from a *second job's* card retyped the active job instead of that job.
- **Change:** the card menu passes its own job id, and `changeLeadType` updates that job. The success toast now says where the card shows on the new board when the stage has no column there.
- **Test:** `tests/jobs-stages-live-test-2026-12-12.test.js` (`_typeChangeStageNote`).

### P1-4 Address autocomplete overrode a typed city: fixed
- **Cause:** picking a suggestion replaced the whole address, city included, with the geocoder's place name ("Greenhills, OH" for a Cincinnati 45218 street). Arrow keys also committed a pick.
- **Change:** `dashboard-ui.js` parses what was typed (`_parseTypedAddress`) and keeps a typed city, state and ZIP over the suggestion's (`_mergeTypedAddress`). Arrow keys only highlight.
- **Test:** `tests/address-autocomplete-keeps-typed-city-2026-12-12.test.js`.

### P1-5 Moving a Closed customer back reopens the old job: fixed
- **Change:** a move out of Closed into an earlier working stage now asks first: "Start a NEW job at <stage>?" (the closed job keeps its card) or, on No, "Reopen the closed job instead?". Cancelling both cancels the move. This covers the board, a job's own card and the record page's stage control. Moves into a warranty stage or Lost are unchanged.
- **Caveat:** the new job gets its own card at the chosen stage, but the server only makes it the *active* job once the closed one is marked paid in full.
- **Code:** `NBDJobs.isReopenMove` / `startNewJobAt` (`jobs-store.js`), `moveCard` / `_moveJobCard` (`crm-pipeline.js`), `progressStage` (`customer-bootstrap.module.js`).
- **Test:** `tests/jobs-stages-live-test-2026-12-12.test.js`.

## P2: safety and UX

### P2-1 Homeowner reply box next to internal notes: fixed
- **Change:** on the record page and the phone job view, the homeowner message box is its own section with a "Goes to the homeowner" heading, apart from the internal notes, and sending asks "Send this to <name>'s portal? They'll see it." first (`confirmPortalReply` in `customer-realtime.module.js`).
- **Test:** `tests/crm-no-auto-send-2026-12-12.test.js`.

### P2-2 Stage move toasts read as auto-send: fixed
- **What the code does:** the stage email path already opened a review draft for most stages. Crew Scheduled was draft-only by a special list, and the toasts didn't say so.
- **Change:** every stage email is a draft now (`nbd-comms.js`), and the toasts say "Draft ready. Nothing was sent." The Before & After toast (`photo-report.js`) says the report is a draft for review.
- **Test:** `tests/crm-no-auto-send-2026-12-12.test.js`; `tests/production-flow-2026-10-04.test.js` updated to match.
- **Follow-up (decision 1):** the server's portal "moment" emails (`functions/portal-moments.js`) used to go out on their own when `PORTAL_MOMENT_EMAILS_ENABLED` was on. They now land as drafts in Docs to review (`leads/{id}/doc_drafts/pmoment_<claim>`) and go out only when someone sends the draft (`doc-draft-send.js`, which now accepts these kinds through `sendableKind` in `doc-drafts-logic.js`).
- **Test:** `tests/portal-moments-2026-11-04.test.js`, `tests/send-bound-to-draft-2026-10-13.test.js`, `tests/messaging-senders-guarded-2026-10-19.test.js` updated.

### P2-3 Suggested email changes between loads; raw `{portalUrl}`: fixed
- **Cause:** the AI draft was regenerated on every load, and the template keeps a literal `{portalUrl}` until send on purpose (making a portal link is a write).
- **Change:** `smart-followup.js` caches the draft for 24 hours per lead, so it stays put. The card shows "[portal link]" in place of the token, and the real link is filled in only after the send is confirmed. If no link can be made, nothing is sent. `customer-smart-followup-panel.js` confirms before any send.
- **Test:** `tests/crm-no-auto-send-2026-12-12.test.js`.

### P2-4 "Won, no invoice yet" when invoiced outside the CRM: fixed
- **Change:** Edit Info has a "Billed outside the CRM" block (invoice #, date, amount; amount stored in cents as `externalInvoice: { number, date, amountCents }`). The Add job sheet takes an invoice date. The board's won-without-invoice check skips a job marked this way, and its toast points to the new field. `externalInvoice` is a job field, so it follows the active job (JOB_FIELDS in `functions/jobs-logic.js`, `jobs-store.js`, `today-plan.js`).
- **Code:** `docs/pro/js/customer-stage-invoice.js` (new), `customer-edit-modal.js`, `crm-pipeline.js` (`_externallyInvoiced`).
- **Test:** `tests/data-integrity-guards-2026-10-03.test.js` (new case), `tests/jobs-stages-live-test-2026-12-12.test.js`.

### P2-5 No stage control on the record page: partial
- **Change:** the header stage badge is a button that opens Edit Info at a new "Pipeline stage" field. Saving a new stage runs the same move as the board (`progressStage`), with its required-field checks and the Closed question from P1-5.
- **Left as is:** the milestone strip is still read-only.

### P2-6 Add job dialog fields: fixed
- **Change:** the sheet has Stage (the job type's own stages, rebuilt when the type changes), Job address (prefilled, with the customer's other properties as suggestions), Completion date and Invoice date. Bad dates and stages are refused with a message.
- **Test:** `tests/add-job-stage-address-dates-2026-12-12.test.js`.

### P2-7 Service pipeline Final Payment stage: fixed
- **Change:** the service board shows the existing Final Payment stage between Install Complete and Closed (`VIEW_SERVICE` in `crm-stages.js`). It already counts as paid for review asks.
- **Follow-up (decision 3):** a new **Invoiced** stage (`invoiced`, "Invoice out, awaiting payment") sits before Final Payment on the service and jobs boards. Like Collections, it counts as won but never as paid, so review asks, closeout and the paid-in-full rule still wait for Final Payment. Its actions are the existing log-only "Send Payment Reminder" (it records the reminder and sends nothing) and "Paid in Full". The server mirrors match (`stage-roles.js`, `job-spine-logic.js`, `homeowner-progress.js`, `doc-link-logic.js`, `storm-outreach-logic.js`, `paid-in-full.js`, kept byte-identical with `review-engine.js`).
- **Test:** `tests/invoiced-stage-2026-12-12.test.js`; stage-list pins updated in `crm-stages-roles`, `dashboard-stage-tiles-2026-10-03`, `kanban-filter-unification` and others.

### P2-8 Add Lead: two save buttons, several stage dropdowns: fixed
- **What the code does:** both buttons already ran the same save, and the other dropdowns (claim, supplement and loan status) never moved the stage, which is why picking one "did nothing".
- **Change:** both buttons read "Save lead". The stage list is labelled "Pipeline stage", and the claim, supplement and loan status lists say "(doesn't move the pipeline stage)".

### P2-9 Add Lead placeholders look like real values: fixed
- **Change:** the number placeholders (12500, 51.96, 18500, 1500, 15000) now describe the field instead ("Total job price", "What this lead cost you", "Homeowner's deductible" and so on).

## P3: reliability and polish

### P3-1 "Data not loaded" + Retry on first load; "0 customers": fixed
- **Causes:** (1) a failed first attempt left `_loadLeadsLastError` set after a good retry; (2) a board painted from the device cache never counted as loaded; (3) Retry came back live while the load was still running; (4) the fade-out removed whichever pill was current, so a rebuilt pill could vanish and the faded one stayed tappable at opacity 0 (the "detached" Retry); (5) the header wrote 0 counts before any data arrived.
- **Change:** each is fixed in `dashboard-bootstrap.module.js`, `dashboard-load-status-banner.js` and `crm-pipeline.js`. The header reads "Loading…" (or "Not loaded yet" after an error).
- **Test:** `tests/load-status-banner-2026-12-12.test.js`.

### P3-2 Firestore 400s; 404 on /pro/nosw.txt: not reproduced (diagnosed)
- **Firestore:** the Listen/Write 400s match the forced long-polling transport dropping a channel. They come back on their own and lose no writes. I couldn't reproduce them without a live session, so nothing changed.
- **nosw.txt:** the 404 is by design. It is the service-worker kill switch probe: the file is absent unless the worker needs switching off. Creating it would turn the worker off.

### P3-3 Small window: Pipeline click opened Settings: not reproduced
- I couldn't reproduce it from the nav code, and it needs a real browser at Joe's window size to check. The likeliest cause is the desktop nav between about 769 and 900 px, where the buttons sit close together; that's noted for Joe as a possible layout pass.

### P3-4 "Last activity" sort; follow-ups banner: fixed
- **Change:** the list sorts newest-first, and an old saved oldest-first choice is moved over once (`crm-list-view.js`). The follow-ups strip starts collapsed to one line (`crm-pipeline.js`).
- **Test:** `tests/crm-list-sort-newest-first-2026-12-12.test.js`, `tests/followups-collapsed-2026-12-12.test.js`.

### P3-5 "Turn on appointment reminders" after every stage change: fixed
- **Change:** "Not now" snoozes the prompt and it has a "Don't ask again" (`push-registration.js`).
- **Test:** `tests/push-optin-dismiss-2026-12-12.test.js`.

## Decisions for Joe

Decided 2026-12-12 (Joe: "Go with your picks"):

1. **Portal moment emails:** switched to drafts (P2-2).
2. **Record header:** shows the job you opened (P1-2).
3. **"Invoiced, awaiting payment":** added as a real stage (P2-7).
4. **New job after Closed** still becomes active only once the closed job is paid in full. Kept.
5. **24-hour cache** on the AI follow-up draft: kept.

Still open:

6. Smaller items found on the way: claim status "Filed" vs "Claim Filed" don't match; portal-link sends from `PortalLinkHelpers` have no confirm; a dead `sendStageNow` delegate; nav layout between 769 and 900 px.

## Startup size (boot budget)

The fixes added about 13.4 KB of minified code to the dashboard's startup scripts and 5.8 KB to the customer page's. Both pages were already within a few hundred bytes of their ceilings in `tests/dashboard-boot-budget-2026-10-03.test.js`, so the shipped-byte gates failed. The ceilings stay as they are. Two files that do nothing before a tap now load on first use instead:

- **Dashboard:** `data-import.js` (the CSV importer, about 18 KB shipped) is the lazy `leadimport` bundle. A `window.openLeadImport` stub in `dashboard-actions.js` loads it on the first Import tap, then calls it.
- **Customer page:** `photo-editor.js` (about 60 KB shipped) loads on the first photo tap. A `window.NBDPhotoEditor` stand-in in `customer-photo-report-lazy.js` loads it, then forwards the call.

With esbuild 0.28.2: dashboard 2619 KB of 2623 KB, customer page 1332 KB of 1385 KB. Test: `tests/boot-weight-import-editor-2026-12-12.test.js`; `tests/smoke/photo-damage-canon.test.js` now checks the editor loads on demand.

## Test runs

- `node scripts/check-js-syntax.js`: pass.
- `node scripts/run-test-manifest.js --bucket node`: see the PR description for the counts against `main`. After the decision follow-ups, no suite fails here that passes on `main`. Most failures in this sandbox are `Cannot find module` because `functions/` dependencies aren't installed; they fail the same way on `main`.
- `node tests/smoke.test.js`: see the PR description.

## Bot connectors (TASK 2)

**Report:** six of the eight house-bot CRM connectors (Chief of Staff, Marcus, Frank, Quinn, Theo, Tucker) fail with `MCP error -32000: Connection closed` after OAuth discovery. Dana and Priya work. `/api/mcp` takes only a static `Authorization: Bearer nbdk_…` key and has no OAuth. With no key it answered 401 with no `WWW-Authenticate` header, and `/.well-known/oauth-*` returned the HTML 404 page.

### Step 1: the read-only check

**Not run against production from this session.** The cloud session has no Firestore credentials (no ADC, no service account), and none were added, so `agent_keys`, `agent_settings` and `feature_flags/global` could not be read here. The PR adds [`scripts/agent-keys-health.js`](../../../scripts/agent-keys-health.js), a read-only check that writes nothing (there is no `--apply`) and never prints a key, a key prefix or a full hash. Run it on the PC with ADC:

```
node scripts/agent-keys-health.js
```

Per house bot it shows each key's `active`, `createdBy` (shortened), whether `keyCreatorAllowed` still passes, platform / label, `createdAt`, `lastUsedAt`, `revokedAt`, and whether any key would connect; then the company switch, `paused`, `pausedPlatforms`, `pausedBots` and `feature_flags/global.agentMcpDisabled`.

**What the repo's own records already say (unverified against prod until the script runs):**

- [BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22](../../audit/BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22.md), progress 2026-11-25: "The six Grok office-twin keys were revoked on 2026-11-25, with Joe's approval." The six office bots are exactly CoS, Marcus, Tucker, Quinn, Frank and Theo. "The six Claude bot keys are untouched." Dana and Priya are the Grok content team, whose keys were not revoked.
- `tests/agent-door-hardening-2026-11-25.test.js` §F pins the same fact: a revoked key gets a 401.
- [NEXT_SESSION-2026-10-02-part4](../../projects/NEXT_SESSION-2026-10-02-part4.md): the Grok Bot app's built-in remote connector can't attach a key; its working path is an `mcp-remote` wrapper that adds the Bearer header.

**Diagnosis (code-verified):** "Connection closed after OAuth discovery" is what `mcp-remote` does after a **401**: it starts OAuth discovery, finds none, and exits, so the host reports the stdio server as closed. Nothing else in the door produces that pattern:

- The kill switches can't. `pausedBots`, `pausedPlatforms`, `paused` and `agentMcpDisabled` are checked only on `tools/call` (`functions/agent-mcp.js` handleRpc) and answer a 200 with a tool error; `initialize` and `tools/list` still work.
- The company switch (`agent_settings.enabled === false`) answers 403, the plan gate 402, and a creator-check outage 503. None is a 401.
- A 401 comes only from: no key or a malformed header, a key that is not in `agent_keys`, `active !== true`, a creator who fails `keyCreatorAllowed` (disabled, viewer, or moved company), or a bot / scope mismatch.

So the six connectors are presenting keys that the door refuses, most likely the six Grok office-twin keys revoked on 2026-11-25. If the script shows those six connectors' keys active and allowed, the next suspect is a connector config that sends no header (the Windows `mcp-remote` space bug: write `Authorization:Bearer ${CRM_KEY}` with no space after the colon, as the Bots & API page's example does). The missing `WWW-Authenticate` header and the HTML 404 did not cause the failure; they only made it look like an OAuth problem.

### Step 2: the server change (draft PR)

| Item | Status | What changed |
|---|---|---|
| `WWW-Authenticate: Bearer realm="nbd-crm"` on 401 | fixed | Every 401 from `/api/mcp` carries it. When a key was sent and refused it adds `error="invalid_token"` (RFC 6750 §3.1), so the client log says the key was rejected, not that OAuth is missing. |
| JSON 404 for `/.well-known/oauth-*` | fixed | `firebase.json` rewrites `/.well-known/oauth-*` and `/.well-known/oauth-*/**` to `crmMcp`, which answers `404 {"error":"not_found", …}` with a line saying to send the bot key as a Bearer header. It reads no key, and works with the env kill switch on. `/.well-known/atproto-did` keeps its own rule. Takes effect on the next deploy after merge. |
| Tests | fixed | `tests/agent-mcp-auth-challenge-2026-12-12.test.js` (node bucket): both 401 forms, all 8 house bots get 200 and exactly their role tools from `tools/list`, the four discovery paths, the rewrites, and no OAuth endpoints. 12 of its 29 checks fail on the old code. |
| No OAuth server | as asked | None built. |
| "All 8 connectors load" | not reproduced here | Needs the connector-side change below, then a live check after the merge and deploy. |

### What Joe changes on his side

Each failing connector must send a key that is active today, as the header `Authorization: Bearer <key>`. For the six office bots: in Settings → Bots & API, make a new key for each one (platform Grok, label e.g. "Grok office"), and paste it into that connector's own key secret, keeping each bot's unique server name and secret name. With `mcp-remote` the arg is `--header` then `Authorization:Bearer ${CRM_KEY}` (no space after the colon), with `CRM_KEY` in the connector's env. Or, if the Grok office twins stay retired as decided on 2026-11-25, remove those six connectors from the Grok app; the office team runs as the Claude routines, whose keys are untouched.
