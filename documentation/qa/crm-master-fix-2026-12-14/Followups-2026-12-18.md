# CRM master fix list: follow-ups, 2026-12-18 (J-019)

Two leftovers from the Dec 14 pass that needed no decision from Joe. Draft PR,
not merged. Test: `tests/crm-fix-followups-2026-12-18.test.js` (fails on main
before this change).

## Claim status "Claim Filed" (finding from group 4)

The dashboard's claim status dropdown stores `Claim Filed`. The job-type
check in `docs/pro/js/crm-stages.js` `inferJobType` and its server mirror
`functions/job-spine-logic.js` `jobTypeOf` only knew the older `Filed`, so a
lead whose only insurance sign was "Claim Filed" was not read as an insurance
job. Both now accept `Claim Filed`; `Filed` still works for older records. A
stored job type still wins, as before. Only `Claim Filed` was added, not the
other statuses (Adjuster Scheduled, Supplementing, Paid Out), so no other
lead changes type.

## One open copy per reminder (CRM-007, the rest)

The first pass guarded lead events, promises, quick capture and the
install-day final-invoice task. The three creators it listed as unguarded now
ask `lead-events.js` `findOpenDuplicate` first (an open task with the same
text is the same task):

- Ask Joe `add_reminder`: answers "That reminder is already open for … .
  Nothing added." instead of writing a second copy.
- Dashboard + Add (`tasks.js` `addTask`): a warning toast, and the typed text
  stays in the box. The customer page's Add Task already did this.
- Voicemail action items (`voicemail.js` `writeActionItemTasks`): an item
  already open is skipped.

`lead-events.js` is only in the door-knock bundle, so each loads it on demand
through ScriptLoader. If it can't load, or the read is slow (4 s), the task is
added as before. `tools.js` Quick Add is left alone: it writes the first task
on a lead it has just created, so there is nothing to match.

## Not changed

- `nbd-comms.js` `sendStageNow` delegate is dead code (mentioned, not deleted).
- The before/after report's fallback work description names GAF Timberline
  HDZ when the rep typed nothing (the field is required in the form, so it
  only shows when the form is bypassed). Changing it changes NBD's printed
  default, so it waits for Joe and Lincoln.
- `estimate-v2-ui.js` "prepared by": already tenant-gated on main (NBD keeps
  its literals, another company gets its rep's name). NBD's literal still
  shows jd@; info@ for documents is Joe's Dec 14 rule, left for the group 7
  wording PR (#3474) so the two don't collide.
- The drawing measurement report's address and line names are escaped on the
  group 7 branch (#3474), which owns that function.
