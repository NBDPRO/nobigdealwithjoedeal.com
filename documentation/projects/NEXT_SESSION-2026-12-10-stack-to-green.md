# NEXT_SESSION, 2026-12-10: the Dec 9-10 draft stack to green (lane note)

Seven PRs made green and reviewed, a merge train of the stack plus #3440 rehearsed on the final heads, nothing merged, no
production write. This is a lane note, not the live brief: the **Current handoff** pointer in [INDEX](../INDEX.md) names that. What
was done, each PR's conflict recipe, the start-up budget and the open questions are in
[SESSION-2026-12-10-stack-to-green](SESSION-2026-12-10-stack-to-green.md).

**Update 2026-12-14:** #3433, #3424, #3440, #3441, #3448 and #3452 are on `main` now (with #3429, #3445 to #3447, #3451, #3462
and #3466). Four PRs of this lane are left: #3435, #3436, #3427 and #3432, all drafts, rebased on `main` `36b072fba` at 14:10 UTC
(item 1). Two new CRM PRs, #3471 and #3472 (14:23 and 14:26 UTC), overlap them on cache numbers (item 3).

## Do next, in order

1. **Jo reviews and merges, in this order:** #3435 (loader 292), #3436 (293), #3427 (294), #3432 (295). After each merge
   the next PR takes `main`; the 2026-12-14 update in the session note says exactly what that conflicts on (a loader tag
   line for #3436 and #3427, eight files for #3432) and which side to keep. #3422 (296) and #3423 (291, below #3435's 292,
   so it moves if #3435 lands first) are the first session's: each takes a free number above `main`'s when it lands. Do not queue a merge
   between 23:30 and 00:10 UTC. No ceiling is raised: #3435 lowers the dashboard one to 2595 KB.
2. **When a PR's checks show `Install Playwright chromium` failing** with `E: Unable to locate package fonts-unifont`,
   it is a runner fault: wait for the whole run to finish, then re-run only the failed jobs. #3437 adds a guard for it.
3. **Tell the owners of the PRs that collide with this stack** (read 14 Dec, 14:07 UTC). `dashboard-bootstrap.module.js?v=54`:
   #3461 writes it on different bytes than #3435 and #3432 (the one that lands second takes a free number above `main`'s;
   55 to 58 and 60 up are free). #3461 also changes `crm-leads.js` and `numbers-logic.js` and leaves their tags at `main`'s
   10 and 5. `script-loader.js?v=291`: #3423 and #3467 both write it. `workout-coach.js`: `main` serves 65 (#3429), and #3405,
   #3425 and #3428 each write 65 on different bytes; #3412 and #3413 both write 66. `dashboard-api.js?v=`: #3438 writes 12, #3432 writes 14,
   `main` is 11 (a visible conflict whichever lands second). `portal-link-helpers.js?v=`: #3436 writes 6, #3438 writes 5 and
   the new #3471 writes 10, all on different bytes and the same three tag lines; the later one takes the conflict and a number
   above `main`'s (#3436 takes 11 if #3471 lands first). The new #3472 writes loader 306 and `dashboard-actions.js` 34,
   above everything in this lane. Resolved since 11 Dec: `nbd-doc-viewer.js` (#3441 landed at
   14, #3422 writes 15) and `dashboard-actions.js` (#3434 now writes 31). CI cannot catch a number two PRs share: the
   asset-version test's bump-on-change check needs git history, which CI's shallow checkout lacks. Run it locally on the
   second PR after taking `main`, and compare each changed tag line with `main`'s.
4. **The lead-rule follow-up.** The first session said it was restructuring the lead update rule for more headroom under
   Firestore's 1000-expression limit (branch `claude/lead-rule-headroom-1781000014`), starting from #3424's rule. Check
   whether it opened before anyone else edits `firestore.rules` (on 14 Dec there was no such branch on GitHub and no pull
   request); #3424's rule, now on `main`, already fixes booked leads for the solo owner and a company admin.
5. **Walk the phone checks** in the descriptions of #3432, #3427 and #3436 and #3424's (two minutes each, owner login; #3424
   is on `main` already, so its check is now a check of the live site). None has been tried on a phone.
6. **Answer the questions waiting on Jo** (listed per PR in the session note). Each has a conservative default, so
   nothing blocks a merge.

## Rules this session kept (and the next one should)

- The heads in the session note's table were read at 22:46 UTC (#3423's at 23:41). The first session was still pushing (#3433, #3435, #3423
  and #3434 moved while the note was written; #3440 and #3441 opened). Compare each head with its pull request before trusting a
  recipe, and read a "keep the PR's side" resolution per tag line, not per hunk.
- No ceiling raised: the start-up gates pass against #3435's lowered ceilings (2,657,280 B, 199 script tags). New
  weekly and analytics code is lazy, not a new tag.
- A PR that changes `script-loader.js` takes a `?v=` no other open PR uses and above `main`'s, never `main`'s own (the table
  is in #3435's description; `main` took 282 under #3435 on 2026-12-11).
- A merge order is called safe only after the **whole** node bucket has passed on the rehearsed combined tree, not just
  the gates and the start-up budget: a test in #3427 read a rule line #3424 rewrites, and only that run showed it (the
  suite now reads both forms).
- A fix that moves a bug instead of closing it goes to Jo as a question, not a fourth fix.
- A prod script is a dry run unless Jo approves that run in chat. The reseal cost import (#3436) was a dry run only and
  cannot add one key; the one-key path is the Job Templates editor.
