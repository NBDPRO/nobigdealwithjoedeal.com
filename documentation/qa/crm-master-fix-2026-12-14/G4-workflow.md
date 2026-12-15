# CRM master fix list, group 4: workflow (2026-12-14)

Items CRM-023 to CRM-034 from the 2026-12-14 CRM master fix prompt. Each one
was checked against `main` at 31627ca, along with the fixes already merged in
#3462 (Dec 12 live test, [BUG-LOG](../crm-live-test-2026-12-12/BUG-LOG.md)) and
#3452 (Dec 10 live test,
[LIVE-TEST-FIXES](../LIVE-TEST-FIXES-2026-12-11.md)), and their tests were
re-run. One real defect was left, in CRM-028, and it is fixed here.

Branch: `claude/project-thread-1f9ib8-g4`. Test:
[crm-master-fix-g4-2026-12-14.test.js](../../../tests/crm-master-fix-g4-2026-12-14.test.js).

| ID | Status | Notes |
|---|---|---|
| CRM-023 | Already fixed (#3462), partly | The header stage badge opens Edit Info at its "Pipeline stage" field. Saving runs the same move as the board (required fields, the Closed question). The milestone strip is still read-only, as #3462 left it. The acceptance test (change the stage from the record, see it on the board) passes. |
| CRM-024 | Already fixed (#3462), another way | Both buttons ran the same save and now both read "Save lead". A second tap while saving shows "Still saving…", so one save makes one lead. The other lists (claim, supplement, loan status) never moved the stage; they now say "(doesn't move the pipeline stage)", and the stage list is "Pipeline stage". The two buttons are still there (see For Joe). |
| CRM-025 | Already fixed (#3462) | Stage, job address, completion date and invoice date are on the Add job sheet. `add-job-stage-address-dates-2026-12-12` passes. |
| CRM-026 | Already fixed (#3462) | The service board has Final Payment, and the new Invoiced stage sits before it. `invoiced-stage-2026-12-12` passes. |
| CRM-027 | Already fixed (#3462) | The card text is stable (no 10-minute AI cache) and `{portalUrl}` is filled in. `crm-no-auto-send-2026-12-12` passes. |
| CRM-028 | Fixed here (rest by #3462, #3452) | The reply box is separate and asks first (#3462). The AI SMS/Email buttons open a review sheet (#3452). Still open: `PortalLinkHelpers.smsForLead` / `emailForLead` sent the portal link through Twilio / Resend at once, and with 0 or 1 templates the rep never saw the words. The Smart follow-up briefing's SMS / Email buttons and the command palette use them. Now every platform send shows the name, the number or address, and the exact words, and sends only on a yes. With no dialog available, nothing is sent. The `sms:` / `mailto:` handoff asks nothing, because it opens the rep's own app. |
| CRM-029 | Already fixed (#3462) | Stage emails are drafts, and the toasts say "Draft ready. Nothing was sent." |
| CRM-030 | Already fixed (#3452) | Archived / Deleted time out after 10 s into a retryable error, and an empty list resolves. |
| CRM-031 | Already fixed (#3452) | `sentry-init.js` dedupes, caps at 20 events per load, and turns client reports off. |
| CRM-032 | Already fixed (#3452) | `customer-live-fixes.js` finds the carrier, claim # and deductible in the notes and fills only blank fields, on a tap. Two different carriers are flagged, not guessed. |
| CRM-033 | Already fixed (#3452) | The `analyze-v4` prompt gets the carrier on file as data, and the lead gets `callCarrierConflict` when they differ. |
| CRM-034 | Already fixed (#3452) | A closed service job offers Reopen or "Start a roof / insurance job" (history kept), with a warning for a missing street or email. |

## Findings, not changed

- `crm-stages.js` `inferJobType` reads `claimStatus === 'Filed'`, but the
  dropdown's value is `'Claim Filed'`. So a lead with only "Claim Filed" set is
  not inferred as insurance there. The server mirror (`jobTypeOf`, checked for
  parity by `job-spine-2026-10-03`) has the same check, and the two would
  change together. It is small: the Insurance tab already catches leads with
  no job type.
- `nbd-comms.js` still has the `data-nc-action="sendStageNow"` delegate. No
  markup uses it, and `sendStageEmail` is now draft-only. Kept: removing
  unrelated dead code is out of scope.

## For Joe

- On the record page and the board, the portal-link text and email now show
  a "Send this text to … ? It goes out now." dialog with the full message. Tap
  OK to send, or Cancel to send nothing.
- CRM-024: Add Lead still has two "Save lead" buttons that do the same
  thing. Say if you want one removed.
