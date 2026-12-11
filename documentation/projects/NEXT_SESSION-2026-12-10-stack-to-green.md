# NEXT_SESSION, 2026-12-10: the Dec 9-10 draft stack to green (lane note)

Seven PRs made green and reviewed, a merge train of the stack plus #3440 rehearsed on the final heads, nothing merged, no
production write. This is a lane note, not the live brief: the **Current handoff** pointer in [INDEX](../INDEX.md) names that. What
was done, each PR's conflict recipe, the start-up budget and the open questions are in
[SESSION-2026-12-10-stack-to-green](SESSION-2026-12-10-stack-to-green.md).

## Do next, in order

1. **Jo reviews and merges, in this order** (#3429 is on `main`; the order follows the loader numbers, see the update at the
   top of the session note): #3433, #3435 (283), #3423 (284), #3436 (285), #3424, #3427 (286), #3432 (289), #3422 (296)
   (then #3440, which merges clean after them; #3441, 287, is the first session's and was not rehearsed). Every PR is a
   draft. After each merge the next PR takes `main`; the session note's table says exactly what that conflicts on and which
   side to keep (it is always a cache number or a deliberate change in that PR, with one real conflict in #3422). #3424
   must go before #3427. Do not queue a merge between 23:30 and 00:10 UTC. #3452 (another session's, which raises two
   start-up ceilings pending Jo's OK) goes after #3435, and #3438 (it frees 2,610 B on the customer page) before the PRs
   that add to it: see the 04:35 update in the session note.
2. **When a PR's checks show `Install Playwright chromium` failing** with `E: Unable to locate package fonts-unifont`,
   it is a runner fault: wait for the whole run to finish, then re-run only the failed jobs. #3437 adds a guard for it.
3. **Tell the owners of the PRs that collide with this stack.** `workout-coach.js?v=65` (#3405 takes 66 and #3412 and
   #3413 take 67 or higher once #3429 lands); `dashboard-api.js?v=` (#3438 sets 12; if #3432 lands first it takes 15 or
   higher); `dashboard-main.js?v=7` and `dashboard-actions.js?v=25` (#3434 and #3435 both set them on different bytes, and
   with the same text on both sides git raises no conflict; the first session has already moved #3434 to
   `dashboard-main.js?v=8` and `dashboard-actions.js?v=27`, so check that it still holds when either lands);
   `nbd-doc-viewer.js?v=13` (#3441 and #3422 both set it on different bytes; #3441 takes 14). CI cannot
   catch a number two PRs share: the asset-version test's bump-on-change check needs git history, which CI's shallow
   checkout lacks. Run it locally on the second PR after taking `main`.
4. **The lead-rule follow-up.** The first session said it was restructuring the lead update rule for more headroom under
   Firestore's 1000-expression limit (branch `claude/lead-rule-headroom-1781000014`), starting from #3424's rule. Check
   whether it opened before anyone else edits `firestore.rules`; #3424's rule already fixes booked leads for the solo owner
   and a company admin.
5. **Walk the phone checks** in the descriptions of #3432, #3424, #3427 and #3436 (two minutes each, owner login). None
   has been tried on a phone.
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
