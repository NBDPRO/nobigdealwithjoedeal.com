# Thursday ↔ CRM, second pass (2026-12-11)

Follows [THURSDAY-CRM-MAP-2026-12-11](THURSDAY-CRM-MAP-2026-12-11.md), which
ranked 15 gaps and fixed the first four. This pass closes gaps 5, 9, 10 and 11
as far as code can. Nothing here changes Bland's agent script, a feature flag or
`firestore.rules`. Tests: `tests/thursday-crm-gaps-2-2026-12-11.test.js`.

## Gap 5 and 10: calls Thursday could not file now owe a call back

Before, an unclear match (several possible customers), an adjuster or supplier
with no customer on file, a job seeker, or a new caller whose filing failed
landed in the Thursday inbox and nowhere else. Their CRM copy
(`phone_calls/thursday_<callId>`) had no `promises` and no `followUpDate`, so
Today's "Calls owed", the "you said you'd" sweep and callWatch never saw them.

Now `buildProjection` (`functions/thursday-projection-logic.js`, `owedCallback`)
gives such a call:

- `followUpDate`: the call's own day in Eastern time;
- one promise `{ who: 'jo', text, due, source: 'thursday' }`, worded
  "Call back Pat", "Call back the supplier (asked for after 3pm)" or
  "Get back to Sam" for a job seeker. The caller's number never goes in the text.

Only an unfiled call (no `leadId`) whose route is `inbox` or `possible_match` and
whose caller type is `new_lead`, `existing_customer`, `adjuster`,
`supplier_sub` or `job_seeker` qualifies. Spam, "Spam? — check", hang-ups,
`log_only` and numbers with capture off owe nothing. Once the call is filed on a
customer the promise and date leave the copy, because the lead's own task takes
over. Promises are not a new lead or task: a call that may be junk should not
make a lead on its own.

`keepPromiseMarks` carries a kept mark (`keptAtMs`, `keptBy`, `keptEvidence`)
across a reprocess by matching the promise text, so a kept promise stays kept
and an unchanged call still writes nothing.

## Gap 11: the customer card shows Thursday calls by number

`docs/pro/js/customer-calls.js` read `thursday_calls` by lead id only. It now
also reads them by `fromDigits` (scoped by `userId`, plus `companyId` for
company roles, as the rules require), shows a call filed on no one with a
"Matched by number" chip, never claims a call filed on a different customer,
and shows each call once. "Yes, it's them" shows on a by-number row only when
this customer is one of Thursday's possible matches (the server refuses
otherwise); "Not them — new lead" stays in the Thursday inbox. If the read
fails, the `phone_calls` copy is shown instead. Still open from gap 11: marking
Thursday rows handled there, and the inline styles.

## Gap 9: failed recording copies are retried

New cron `thursdayRecordingRetry` (every 30 minutes, `integrations/thursday.js`,
heartbeat slug `calls-texts-ingest`) tries again any call from the last 7 days
whose copy failed (`recordingError`, no `recordingPath`), not while it is being
processed, not where retention dropped the audio, at most 20 per run, at least
25 minutes apart, and at most 5 copies in all (`recordingAttempts`,
`recordingTriedAt`). It sends nothing. callWatch adds the problem line
`thursday_no_audio` when a call has used every try. Still open: calls over
25 MB are not copied.

## Still needs Jo (production)

Unchanged from the map: Yelp in Bland's script and in `firestore.rules`, a test
call for emergency transfer and booking, and the SMS plan.
