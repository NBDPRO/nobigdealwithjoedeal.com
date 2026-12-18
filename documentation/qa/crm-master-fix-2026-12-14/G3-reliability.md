# CRM master fix list, group 3: reliability and navigation (2026-12-14)

Items CRM-017 to CRM-022 from the 2026-12-14 CRM master fix prompt. Each
diagnosis in the prompt was treated as a guess and checked against the code on
`main` at 31627ca (after #3452, #3462 and #3466). There was no browser in the
sandbox and the live site was out of reach, so every status below comes from
reading and running the code. The items marked "manual check" need a look on
Joe's phone or desktop.

Branch: `claude/project-thread-1f9ib8-g3`. Test:
[crm-master-fix-g3-2026-12-14.test.js](../../../tests/crm-master-fix-g3-2026-12-14.test.js).

| ID | Status | What changed / what was found |
|---|---|---|
| CRM-017 | Fixed (rest done by #3462, #3466) | After the 6 s grace the load pill said "Data not loaded" even when the read had not failed and was still on its way. It now says "Still loading…" and keeps Retry. "Data not loaded" stays for a read that came back with an error, or when the retries ran out. Settings uses the same pill, so it gets the same fix. |
| CRM-018 | Partly fixed | The jump to `/pro/login` is most likely CRM-020's session-only sign-in (below). Nothing on the customer page sends you to login when it is slow: its guard runs only after Firebase has loaded the saved session. The listener audit found no duplicate listeners and none left running. Not reproduced: the Listen/Write channel 400s and the 7–15 s customer loads. One finding, no change made: the dashboard forces long polling (`nbd-auth.js`), but the customer page uses plain `getFirestore` and has no read timeout. That file belongs to group 1. |
| CRM-019 | Already fixed (#3452) | `docs/pro/nosw.txt` ships `off`. The service-worker bootstrap and the offline manager both fetch it with `no-store`. |
| CRM-020 | Fixed | `login.js` keeps the sign-in in the browser (`browserLocalPersistence`) only when "Remember me" is ticked. Unticked, it keeps it for that one tab (`browserSessionPersistence`), and a new tab does not get it, including "Open customer" links that open with `noopener`. So the second tab landed on login. The box is now ticked by default. |
| CRM-021 | Not reproduced; manual check | The NBD OS window manager brings every window it opens to the front, and `goTo` writes the hash with its echo guard. No code path was found that opens `#/settings` on the first Pipeline click, or that leaves Pipeline behind Settings. Suspects for a check in a real browser: the classic nav between 769 and 900 px wide, which #3462 and #3466 also named. |
| CRM-022 | Fixed and labeled | The All tab counted hidden prospects but the header did not. A job type outside the five tracks (e.g. `replacement`) was counted in no tab. One helper (`_pipelineCounts`) now counts the header and every tab, so All matches the header. The header adds "N snoozed (hidden)", and its hover text says what each number counts. The 399 vs 363 that Joe saw cannot come from a single render, because both numbers come from the same list. It was most likely read at two different moments. |

## For Joe

- Remember me now starts ticked. On a shared computer, untick it before you
  sign in. To fix the tabs you already have open, sign in once with the box
  ticked.
- CRM-021: please try the first Pipeline click on a narrow window (about 800 px
  wide) and on your phone, and note any time Pipeline opens behind Settings.

## Other findings (not changed)

- `userActedSince()` in `dashboard-bootstrap.module.js` listens with
  `once: true`, so an event a script fires (not a person) removes the listener
  without setting the flag. A later real click is then missed.
- `?templates=` deep links call `goTo('crm')` 500 ms after load without the
  `userActedSince` check that `?edit=` and `?tab=crm&lead=` have.

## Overlaps

`crm-pipeline.js` is also edited by group 1 (`_moveJobCard`). The two edits are
far apart in the file. `dashboard.html` `?v=` lines: banner 7 → 10,
crm-pipeline 61 → 64.
