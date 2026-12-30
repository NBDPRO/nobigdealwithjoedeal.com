#!/usr/bin/env node
/*
 * run-test-manifest.js — manifest-driven suite runner + orphan tripwire.
 *
 * Why: ci.yml hand-listed suites, and 35 of them — including every money/
 * pricing suite BIG_ROCKS calls "the canonical reference" for Rock 2 — were
 * never listed, so they existed without ever gating a merge (found in the
 * 2026-08-07 stability audit). Hand-listing reproduces the failure mode this
 * fixes, so the manifest is the single registry:
 *
 *   tests/ci-manifest.json buckets:
 *     node                — RUNNABLE. unit-suite-manifest job.
 *     smoke               — RUNNABLE. smoke-tests job. Object-valued:
 *                           each suite carries its step documentation.
 *     emulator            — run as individual emulators:exec steps in ci.yml
 *     wired-individually  — suites a workflow runs by name (unchanged)
 *     quarantined         — known-red, skipped, dated reason required
 *   Current sizes are not repeated here — they rot (this header said 44
 *   node suites while the bucket held 96). FLOORS below is the one copy,
 *   and --check prints the live counts.
 *
 * COMPLETENESS: every tests/*.test.js on disk must appear in exactly one
 * bucket, else exit 1. Adding a test file without classifying it fails CI —
 * a new suite can never be silently orphaned again.
 *
 * 2026-08-23: the smoke-tests job's 65 hand-written `node tests/X.test.js`
 * steps collapsed into one `--bucket smoke` invocation, because a red step
 * aborted the job and hid the other 64 results. Two consequences drove most
 * of the hardening below:
 *   - One aggregated step is now the single point where 65 suites can be
 *     de-gated by a one-line JSON edit, so the workflow-presence check had to
 *     stop being "the suite name appears somewhere in YAML" (satisfiable by a
 *     COMMENT) and become "the step that runs the bucket exists, is not
 *     neutered, and the bucket has not shrunk" — see checkRunnableWiring().
 *   - Aggregating means a suite can now fail without the job stopping, so the
 *     runner must not be able to report green while running fewer suites than
 *     it classified. Hence the ran/queued reconciliation and the output scan.
 *
 * Run: node scripts/run-test-manifest.js                  (completeness + node bucket)
 *      node scripts/run-test-manifest.js --bucket smoke   (completeness + smoke bucket)
 *      node scripts/run-test-manifest.js --check          (completeness only, fast)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TESTS = path.join(ROOT, 'tests');
const manifest = JSON.parse(fs.readFileSync(path.join(TESTS, 'ci-manifest.json'), 'utf8'));

// Buckets this script executes. Anything else is a classification-only bucket.
const RUNNABLE = ['node', 'smoke'];

// Ratchet. A bucket may grow but never silently shrink: these floors are the
// measured sizes at the last deliberate raise. They live in the script rather
// than the manifest on purpose — a one-line JSON edit must not be able to
// lower the bar it is being measured against.
//
// SET these to the counts --check prints, in the same commit that adds a
// suite. SET, not increment: a +1 for the suite you personally added is the
// exact bug this line has already shipped three times. The slack between a
// floor and the real count IS the number of suites that can be deleted (file
// plus manifest entry) with this check still green, so a floor is worth only
// what the last person to touch it actually measured.
//   2026-09-03  e0eb64b6, the last commit where the floors equalled reality
//               (51/65/130).
//   2026-09-03..06  three edits raised them to 52, then 53, then 54 — one per
//               suite the author happened to be adding — while the real node
//               count was already 66, then 73, then 75. Maintenance-shaped,
//               and it bought nothing.
//   2026-09-07  31 suite-adding commits after e0eb64b6, the floors still read
//               54/65/133 against a real 96/65/179: 42 node and 46 disk of
//               slack, a quarter of the node bucket deletable while green.
//               Measured, not assumed — deleting a node suite outright still
//               exited 0. Raised to the true counts at 5a43d2c4, and each
//               floor break-tested by removing a suite and watching THAT
//               bucket's line go red.
//               The n > floor branch below landed in the same change.
//
// Why these stay literal instead of being derived from the manifest: a floor
// computed from the live manifest always equals the count it is compared
// against, so "n < floor" could never be true and the ratchet would be
// structurally incapable of failing — the silently-green gate this file
// exists to prevent. The number has to be committed by a human to be a bar at
// all. The staleness that costs is handled from the other side instead: the
// ratchet below fails when n > floor too, so adding a suite reddens this
// check until the floor moves with it in the same commit. That is the point,
// not a nuisance — the error prints the exact literal to paste, and this
// 2026-09-07 entry should be the last of its kind.

//   2026-09-08  four portal branches each raised these; this is the value
//               MEASURED after all of them landed, not any one branch's
//               delta added to another's.
//   2026-09-08  the nav branch (tests/nav-contract.test.js) then collided with
//               those portal branches TWICE in one afternoon, exactly the way
//               this ledger warns about: both sides had raised the literal and
//               git could not reconcile them. Resolved both times by
//               re-measuring the MERGED tree. Note the second collision landed
//               both sides on the SAME literal by coincidence — which is the
//               strongest argument for measuring rather than reasoning, since
//               a matching number is not evidence the count is right.
//   2026-09-08  +2 from the photo-report lane (#1483). MEASURED on the merged
//               tree, not 101+2 by arithmetic — same rule as above.
//   2026-09-08  nav + photo-report merged. FOURTH collision on this line in
//               one afternoon; every one was two branches raising it
//               independently. MEASURED on the merged tree via --check, which
//               prints the literal to paste — the only reliable way to set it
//               when `main` moves this often.
//   2026-09-08  104/65/187 after portal-completion-truth landed on top of the
//               photo-report suites. SET from what --check printed against the
//               CURRENT main — an earlier measurement on a stale base said 102
//               and would have left slack the moment this rebased.
//   2026-09-08  FIFTH collision, and the one that proves the rule: both sides
//               of this rebase carried the SAME literal (104/65/187), so the
//               numbers did not conflict and only the comments did. Merging
//               them anyway would have shipped a stale floor — the merged
//               tree measures 105/188. A matching number is not evidence.
//   2026-09-08  SIXTH collision, session-revocation lane. Same story: both
//               sides had raised it. Re-measured on the merged tree rather
//               than adding this branch's +1 to main's figure.
//   2026-09-08  SEVENTH collision, renderPdf lane (+2 smoke suites), landing
//               on top of the session-revocation raise above. Both sides had
//               moved the literal again. MEASURED on the merged tree via
//               --check; neither side's number was adjusted by hand.
//   2026-09-08  107/67/192 after portal-scheduled-date landed. MEASURED from
//               --check on this branch's merged base, not 106+1.
//   2026-09-08  NINTH collision, pdf-renders retention lane
//               (tests/pdf-render-retention.test.js). This branch rebased
//               FOUR times in one evening and hit this line every time; the
//               entries it wrote called themselves SEVENTH and then EIGHTH
//               before other lanes took those slots while it sat unmerged, so
//               the ordinal here is the only part that was ever guesswork.
//               MEASURED on the merged tree each time. Twice the danger was
//               not the node count but SMOKE: this lane adds no smoke suite,
//               and a +1 on its own figure would have carried a stale 65 back
//               over main's 67. If you take one thing from nine entries: this
//               line is a serialisation point for every lane that adds a test
//               file, so re-measure after the rebase and merge promptly.
//   2026-09-13  109/67/194, Cal.com phone lane
//               (tests/calcom-webhook-payload.test.js). MEASURED via --check
//               on a branch cut from origin/main at 9496f859. PR #1534
//               (favicons) raises this line to the SAME literal from the same
//               base — a matching number is not agreement: whichever merges
//               second must re-measure (expect 110/67/195 with both).
//   2026-09-13  109/67/194, favicon lane (tests/favicon-contract.test.js).
//               MEASURED via --check on a branch cut from origin/main at
//               9496f859. Open PRs #1518 and #1499 also add node suites; if
//               either merges first, re-measure the merged tree.
//   2026-09-13  MERGED TREE (favicon branch + #1535): both sides carried the
//               SAME literal 109/67/194, so git merged the number without a
//               conflict and only these comments collided — the exact case the
//               entries above warn about. Set from --check on the merged tree.
//   2026-09-13  110/67/195, Cal.com lead-alert lane
//               (tests/lead-alert-calcom.test.js). MEASURED via --check on a
//               branch cut from origin/main at 954e7331 — main already held
//               109/67/194. The same literal as #1534's expected pair-total is
//               a coincidence of +1s, not a merge of the two: #1534 and #1539
//               both move this line too, so whichever lands after this one
//               re-measures.
//   2026-09-13  MERGED TREE again (favicon branch + #1537 + #1540): both sides
//               carried 110/67/195 — the same literal a second time in one day.
//               Set from --check on this merged tree, not from either side.
//   2026-09-13  110/67/195, lead-form phone lane
//               (tests/lead-form-phone-contract.test.js). MEASURED via --check
//               on a branch cut from origin/main at 954e7331 (#1535). PR #1534
//               also lands at 110/67/195 from a different base — the same
//               literal again, so whichever merges second re-measures (111/67/196).
//   2026-09-13  MERGED TREE (lead-form branch + #1534): main held 111/67/196,
//               this branch 110/67/195; the literal below is what --check
//               printed on the merged tree.
//   2026-09-13  push Call-phone lane (tests/push-lead-call-phone.test.js).
//               Rebased THREE times: onto 5ec2021b (#1540), e9555d35 (#1534),
//               then f02d6111 (#1539). Every time main had independently raised
//               this line to the exact literal the branch carried — 110/67/195,
//               111/67/196, 112/67/197 — so only the comments conflicted.
//               RE-MEASURED via --check on the final rebased tree each time;
//               the last one printed 113/67/198.
//   2026-09-13  113/67/199, appointments-cleanup lane
//               (tests/lead-artifact-cleanup.integration.test.js). node/smoke
//               unchanged — this is a 'wired-individually' emulator suite, so
//               only disk moves. MEASURED via --check on a branch cut from
//               origin/main at d7506665 (#1543).
//   2026-09-13  google-reviews lane (tests/google-reviews-not-configured.test.js),
//               rebased onto main at d7506665 after sitting unmerged since
//               09-08 — every intervening lane above had already raised this
//               line without this branch. RE-MEASURED via --check on the
//               final rebased tree rather than adding this lane's +1 to
//               113/67/198; smoke stays 67, this lane adds no smoke suite.
//   2026-09-13  MERGED TREE (appointments-cleanup lane + google-reviews lane):
//               both cut from d7506665 and both raised this line independently
//               — appointments-cleanup added a disk-only 'wired-individually'
//               suite, google-reviews added a 'node' suite. Neither side's
//               number was carried forward by arithmetic; re-measured via
//               --check on the rebased tree.
//   2026-09-15  main gained one 'node' suite since the last bump (found by
//               `--check` failing red on an unrelated PR — this fix carries
//               no product change, just re-measures the tripwire on main's
//               current tree, same class of drift as the entry above).
//   2026-09-15  128/67/214 → 129/67/215, tests/render-pdf-brand-mark-square.test.js
//               (the render-pdf logo-crop hotfix — a live bug where every
//               server-rendered PDF's brand mark was illegible since #1570).
//   2026-09-15  EIGHTH collision, same story as the ones above: the
//               paperwork-filing lane independently raised 128/67/214 to the
//               SAME 129/67/215 literal as the render-pdf hotfix above (both
//               added exactly one node suite from the same base) — a
//               matching number that is, per the 2026-09-08 entry's own
//               warning, not evidence it's still correct once REBASED onto
//               the other side's commit. Re-measured on the merged tree via
//               --check: 130/67/216.
//   2026-09-15  NINTH collision: the Kanban filter unification lane
//               (tests/kanban-filter-unification.test.js) independently
//               raised the SAME 129/67/215 base to 130/67/216 as the
//               EIGHTH entry above — again a matching literal that is not
//               evidence, since this rebase stacks BOTH lanes' new suites
//               onto the same merged tree. Re-measured via --check:
//               131/67/217.
//   2026-09-15  131/67/217 → 132/67/218, tests/warranty-claim.test.js (the
//               Warranty Claim lane — the third and final piece of the
//               original three-lane CRM streamlining ask, after Collections
//               and Paperwork Filing).
//   2026-09-15  132/67/218 → 133/67/219, tests/customer-audit-integrity.test.js
//               (the forgeable customerAuditEvents resourceId fix + the
//               document_view coverage gap in the customer audit trail).

//   2026-09-15  TENTH collision: the photo-report-sharing lane (#1499,
//               unmerged since 2026-09-08) rebased onto this tree adds one
//               more node suite (tests/photo-report-sharing.test.js) on top
//               of 132/67/218. Re-measured via --check on the merged tree
//               rather than adding this lane's own stale +1 by hand.
//   2026-09-15  ELEVENTH collision: the health-digest usage-signals fix
//               rebased on top of the photo-report-sharing lane adds one
//               smoke suite (tests/health-digest-usage-signals.test.js).
//               Neither side's literal alone was right for the merged tree
//               (133/67/219 missed the new smoke suite; 132/68/219 missed
//               the new node suite) — re-measured via --check on the
//               rebased tree per this ledger's own rule.
//   2026-09-15  TWELFTH collision: the customer-audit-integrity lane
//               (forgeable resourceId fix + document_view coverage) adds
//               one node suite on top of 133/68/220. Re-measured via
//               --check on the merged tree.
//   2026-09-15  THIRTEENTH collision: the createCompany admin-claim-guard
//               lane independently adds one node suite from the SAME
//               133/68/220 base as the customer-audit lane above — both
//               landed on the literal 134/68/221 by coincidence, which is
//               not evidence either alone was right for a tree carrying
//               both. Re-measured via --check on the merged tree: both
//               suites present pushes this to 135/68/222. Both now merged.
//   2026-09-15  FOURTEENTH collision: the funnel-recovery hardening lane
//               (double-send stamp-before-send, per-email throttle,
//               unsubscribe link, heartbeat fix) independently adds one
//               node suite from the original 133/68/220 base. Re-measured
//               via --check on this tree (both lanes above already merged
//               into main + this lane's own suite): 136/68/223. Merged.
//   2026-09-15  FIFTEENTH collision: the adjuster-board cross-tenant
//               cache-leak lane (tests/analytics-card-cache-account-switch.
//               test.js + tests/adjuster-board-handler-tenancy.test.js, both
//               pure-Node) independently adds two node suites from the
//               original 133/68/220 base. Re-measured via --check on this
//               tree (three lanes above already merged + these two new
//               suites): 138/68/225. Merged.
//   2026-09-15  SIXTEENTH collision: the anniversary-touch stage-roles lane
//               independently adds one node suite from the SAME original
//               133/68/220 base as the adjuster-board lane above. Re-
//               measured via --check on this tree (four lanes above
//               already merged + this one); landed on 154/68/242 by the
//               same base the esign lane below also started from — see
//               SEVENTEENTH for why that coincidence wasn't trusted.
//   2026-09-17  SEVENTEENTH collision: the esign rotation/optional-fields/
//               revoked-message lane (tests/esign-envelope-guards.test.js,
//               new; tests/esign-setup-placement.test.js, modified) was
//               merged and re-measured against main BEFORE anniversary-touch
//               (SIXTEENTH) landed, and both independently produced the
//               literal 154/68/242 from the same 153/68/241 base — a
//               matching number that is not evidence, per this ledger's own
//               rule. Re-measured via --check on the tree with BOTH lanes
//               merged (this esign lane's own suite + anniversary-touch's):
//   2026-09-18  fail-open FO-1 comms lane adds two node suites
//               (tests/d2d-followup-sms-optout.test.js,
//               tests/portal-share-no-double-send.test.js) on a 157/68/246
//               origin/main base. SET from --check on this tree; parallel
//               fail-open lanes branch from the same base, so re-measure on
//               the merged tree rather than trusting this literal.
//   2026-09-18  157/68/246 → 158/68/247, tests/unloaded-cache-gates.test.js
//               (fail-open FO-4: sample data / CSV import / seat picker acting
//               on an unloaded cache). MEASURED via --check on a branch cut
//               from origin/main; sibling fail-open lanes cut the same day
//               also move this line — whichever merges second re-measures.
//   2026-09-18  FO-2 destructive-false-success lane adds one node suite
//               (tests/failopen-destructive-false-success-2026-09-18.test.js)
//               on a 157/68/246 main. MEASURED via --check on this tree; if
//               a sibling fail-open lane lands first, re-measure the merged
//               tree rather than adding +1 to its literal.
//   2026-09-18  157/68/246 → 160/68/249, fail-open FO-3 lane (unhydrated
//               companyProfile writes): tests/pipeline-builder-hydration,
//               map-views-hydration, lead-trades-unknown. MEASURED via --check
//               on a branch cut from origin/main at 4007bbbd. Sibling FO lanes
//               cut from the same base will collide here — whichever merges
//               second re-measures the merged tree, per the entries above.
//   2026-09-18  157/68/246 → 158/68/247, SMS opt-out send-order lane
//               (tests/sms-send-optout-order.test.js, node). MEASURED via
//               --check on a branch cut from origin/main; other fail-open
//               lanes are open in parallel, so whichever merges second
//               re-measures the merged tree rather than adding +1.
//   2026-09-18  157/68/246 → 158/68/247, tests/strip-redundant-inline-css.test.js
//               (inline-CSS dedup slice 3a). MEASURED via --check on a branch
//               cut from origin/main at 4007bbbd. Other slice-3 CSS lanes are
//               open in parallel; whichever merges second re-measures.
//   2026-09-18  166/68/255 → 167/68/256, tests/leads-loaded-account-switch.test.js
//               (_leadsLoaded reset on a same-tab account switch; follow-up to
//               #1661/#1665). RE-MEASURED via --check on 2026-09-20 after
//               rebasing onto origin/main at 91705d78 (main alone: 166/68/255;
//               with this suite: 167/68/256), so these are the merged-tree
//               numbers, not a +1 carried over from the original cut.
//   2026-09-20  167/68/256 -> 168/68/257, tests/xactimate-human-readable.test.js
//               (Xactimate was JSON-LD-only on index.html and absent from
//               storm-damage.html). MEASURED via --check on a branch cut from
//               origin/main at 2d9deef5. PRs #1684 and #1685 each add one node
//               suite from the same base -- whichever merges last re-measures.
//   2026-09-20  168/68/257 → 169/68/258, tests/google-reviews-static-hooks.test.js
//               (homepage #reviews summary row hydrates from the live payload
//               instead of hardcoding 5.0/★★★★★). NINTH collision on this line
//               — and the THIRD where both sides carried the IDENTICAL literal
//               so only the comments conflicted, which is exactly why this
//               ledger says a matching number is not evidence. This branch and
//               #1686 both read 168/68/257 against different bases; #1686
//               landed first, so taking either side verbatim would have
//               shipped a floor one short. RE-MEASURED via --check after
//               rebasing onto origin/main at 7ec3e34b (main alone: 168/68/257;
//               with this suite: 169/68/258). #1685 still adds one more node
//               suite and will have to re-measure again on top of this.
//   2026-09-20  169/68/258 → 170/68/259, tests/homeowner-wall-links.test.js
//               (homepage photo wall links each card to its project page).
//               TENTH collision on this line, and the third in a single
//               session: #1686, #1684 and this branch were all cut from
//               2d9deef5 and all three independently read 168/68/257. Each
//               merge moved main, so the only correct number was the one
//               measured AFTER the previous merge — which is the whole point
//               of the ledger above. RE-MEASURED via --check after rebasing
//               onto origin/main at bb8d79b7 (main alone: 169/68/258; with
//               this suite: 170/68/259).
//   2026-09-20  170/68/259 -> 171/68/260, tests/careers-posting-parked.test.js
//               (the roofing-helper job posting was taken down; this pins that
//               the page stays reachable but advertises no employment terms).
//               MEASURED via --check on a branch cut from origin/main at
//               1b3a1398, with no sibling lane open on this line.
//   2026-09-21  171/68/260 -> 173/68/262, the Close Board lane: its own
//               per-uid storage suite (rebased from an older base) plus
//               tests/close-board-deferred-auth-repaint.test.js. TWELFTH
//               collision on this line; the branch carried a stale literal
//               from before this session, so main's ledger was kept and the
//               merged tree RE-MEASURED via --check after rebasing onto
//               origin/main at dd978b84. PRs #1688 and #1689 are open and
//               each read their own figure from a different base -- whoever
//               merges last re-measures rather than adding a delta.
//   2026-09-21  173/68/262 -> 174/68/263, tests/subcontracting-honesty.test.js.
//               THIRTEENTH collision. RE-MEASURED via --check after rebasing
//               onto origin/main once #1690 landed.
//   2026-09-21  FIFTEENTH collision on this line, and the fifth in one
//               session. RE-MEASURED after #1688 landed: 175/68/264.
//   2026-09-21  SIXTEENTH collision. The SMS outbox lane adds two node suites
//               (sms-outbox-client, sms-outbox-server). RE-MEASURED after the
//               nine PRs that landed ahead of it today: 177/68/266.
//   2026-09-25  182/68/271 -> 183/68/272, tests/upgrade-pricing.test.js
//               (Upgrades & Add-ons pricing core). MEASURED via --check on a
//               branch cut from origin/main at df8bca1f. Sibling upgrade lanes
//               are open the same day — whoever merges last re-measures.
//   2026-09-25  183/68/272 -> 184/68/273, tests/job-template-honest-paperwork.test.js
//               (Upgrades slice 0), the sibling that merged second.
//               RE-MEASURED via --check after rebasing onto #1756.
//   2026-09-25  184/68/273 -> 185/68/274, tests/estimate-gutter-source.test.js
//               (one gutter footage per job, Draw-tool decision 2), merged
//               third. RE-MEASURED via --check after rebasing onto #1758.
//   2026-09-25  185/68/274 -> 186/68/275, tests/draw-geom.test.js (draw lane
//               L1, the Drawing Tool's pure geometry module), merged fourth.
//               RE-MEASURED via --check after rebasing onto #1760.
//   2026-09-25  186/68/275 -> 187/68/276, tests/upgrade-price-settings.test.js
//               (Upgrades stage 2, lane "prices": Settings → Upgrade prices).
//               First cut from 66b2724a; RE-MEASURED via --check after
//               rebasing onto 99b84861 (#1761, which followed #1760). The
//               stage-2 card lane is open the same day — whoever merges last
//               re-measures rather than adding a delta.
//   2026-09-25  187/68/276 -> 188/68/277, tests/upgrades-builder-card.test.js
//               (Upgrades stage 2, lane "card"). RE-MEASURED via --check after
//               rebasing onto 7933ce35 (#1762, lane "prices", merged first).
//   2026-09-25  188/68/277 -> 189/68/278, tests/deposit-rule.test.js (the one
//               deposit rule, every surface). MEASURED via --check on a branch
//               cut from origin/main at 918af3d8 (#1763); RE-MEASURED on
//               9d4c82bc (#1764) with the review fixes — unchanged; whoever
//               merges last re-measures.
//   2026-09-25  189/68/278 -> 190/68/279, tests/draw-reticle-css-scope.test.js
//               (the Draw crosshair's stylesheet stays inert with its beta
//               switch off, #1766). MEASURED via --check after rebasing onto
//               322ccbc7 (#1773); whoever merges last re-measures.
//   2026-09-25  190/68/279 -> 191/68/280, tests/role-gate.test.js (the
//               viewer role is read-only client-side, #1776). MEASURED via
//               --check after rebasing onto 4ede37e7 (#1766); whoever
//               merges last re-measures.
//   2026-09-25  191/68/280 -> 192/68/282, tests/collection-group-paths.test.js
//               (node) + tests/invite-claim-path.integration.test.js
//               (emulator; disk only). MEASURED via --check on dda2597c
//               (#1776); whoever merges last re-measures.
//   2026-09-26  192/68/282 -> 193/68/284, tests/thursday-logic.test.js
//               (node; Thursday / Bland call pipeline) + tests/thursday-
//               pipeline.integration.test.js (emulator; disk only). MEASURED
//               via --check on a0515d8e (#1781); whoever merges last re-measures.
//   2026-09-26  193/68/284 -> 194/68/285, tests/thursday-ui-wiring.test.js
//               (node; Calls section, source selects, CSP media-src, widget gate).
//   2026-09-27  200/69/292 -> 202/69/294, tests/google-reviews-momentum.test.js
//               + tests/google-reviews-momentum-widget.test.js (node; "N new
//               reviews this month" from Google's count history). Stacked on
//               #1814's 200/69/292; MEASURED via --check; whoever merges last
//               re-measures.
//   2026-09-27  202/69/294 -> 204/69/296, tests/ky-insurance-contracts.test.js
//               + tests/ky-claims-wording-scan.test.js (node; Kentucky
//               insurance-job contracts, #1801). MEASURED via --check.
//   2026-09-27  204/69/296 -> 205/69/297, tests/lead-alert-thumbtack.test.js
//               (node; Thumbtack leads page Joe, #1784). MEASURED via --check.
//   2026-09-27  205/69/297 -> 206/69/298, tests/voice-intel-anthropic-key.test.js
//               (node; Voice Intel read an unregistered secret name, #1786).
//               MEASURED via --check.
//   2026-09-27  206/69/298 -> 207/69/299, tests/lead-task-writer-shape.test.js
//               (node; voicemail + Quick Add task shape, #1785). MEASURED via --check.
//   2026-09-27  207/69/299 -> 208/69/300, tests/viewer-callables.test.js
//               (Cloud Functions refuse a viewer's writes / sends / mints,
//               and every exported callable carries a verdict, #1780).
//               MEASURED via --check.
//   2026-09-27  208/69/300 -> 209/69/301, tests/check-js-syntax.test.js
//               (node; syntax gate page scan + per-file grammar, #1782).
//               MEASURED via --check.
//   2026-09-28  209/69/301 -> 209/70/302, tests/invoice-markpaid-stage.test.js
//               (smoke; full payment never moves a lead backward). MEASURED via --check.
//   2026-09-28  209/70/302 -> 209/71/303, tests/followup-local-day.test.js
//               (smoke; follow-up dates are local days). MEASURED via --check.
//   2026-10-06  420/72/516 -> 421/72/517, tests/pro-demo-wave2-2026-10-06.test.js
//               (node; Pro demo wave 2 seed, previews, docgen fixes). MEASURED via --check.
//   2026-11-09  952/74/1081 -> 954/74/1083, tests/merge-catalog-costs-2026-11-09.test.js
//               and tests/supplier-sweep-data-fixes-2026-11-09.test.js (node; per-SKU
//               cost-book merge tool, Berkshire bundles/sq). MEASURED via --check.
//   2026-11-09  954/74/1083 -> 969/74/1100, the 15 NBD OS P1 node suites (board, desk board,
//               phone drag, widgets, Smart Stack, urgency, frecency, company home, Daily
//               Success app/goals/doors, Shutdown, wallpapers) and 2 P1 emulator rules
//               suites (os-company-home, os-daily-goals). MEASURED via --check.
//   2026-11-09  969/74/1100 -> 976/74/1108, Call to Close P0 + P0b node suites (call-brief
//               logic, eval, callable, promise slot, sheet, buttons, viewer-hidden) and the
//               call-briefs emulator rules suite. MEASURED via --check.
//   2026-11-09  976/74/1108 -> 991/74/1125, NBD OS P2 joins Call to Close P0 on this branch:
//               the P2 node suites (Activities, runner, peek, Welcome Recap, drive-off, Coach
//               AI line, team board/aggregate/time zone, goals editor, P1 follow-ups,
//               integration) and the os-coach-ai and os-team emulator suites. MEASURED via --check.
//   2026-11-09  991/74/1125 -> 999/74/1134, Call to Close P1 joins NBD OS P2 on this branch:
//               transcribe now, segment confidence, estimate prefill + repair quick quote,
//               said vs proposal, one-tap stage moves, follow-up draft, auto-brief, rescue
//               queue, objections, and the call-brief-settings emulator suite. MEASURED via --check.
//   2026-11-09  1002/74/1137 -> 1010/74/1147, Call to Close P2 joins the sell-price change on this branch:
//               walkthrough briefs, split-call merge, retention sweep, multi-tenant feed, decision-maker
//               map + P1 leftovers (node suites) and their emulator rules suites. MEASURED via --check.
//   2026-11-09  1010/74/1147 -> 1014/74/1152, Jo's follow-ups join Call to Close P2 on this branch:
//               viewer close-out, Designer template lines, eval kit, leaderboard on, prod switches and
//               token mode (node suites) and the call-content-viewers rules suite. MEASURED via --check.
//   2026-11-09  1014/74/1152 -> 1025/74/1163, NBD OS P3 joins Jo's follow-ups on this branch: Pocket,
//               Knock block, privacy lock, tenant wallpaper palette, KPI tiles + Copy my setup, Nearby and
//               the P3 integration suite. MEASURED via --check.
//   2026-11-09  1025/74/1163 -> 1036/74/1175, one integration PR: the Q11 task-summary backfill, task call
//               text, Thursday lead notes, voicemail source + retag backfill and voicemail-viewers rules suite;
//               the carried drafts #3008, #2994, #2981, #2941 and #2942. MEASURED
//               via --check.
//   2026-11-09  1036/74/1175 -> 1042/74/1183, plan step 1 in one PR: the credentials fix-now suite
//               (credentials-surfaces), install-completed-at + photo-exif-capture (node) with the
//               install-completed-at / photo-exif-fields rules suites, and the scheduled deploy, date-gated
//               checks and LLMS:BLOG region suites. MEASURED via --check.
//   2026-11-09  1042/74/1183 -> 1043/74/1184, the catalog 20% price floor suite
//               (catalog-price-floor-2026-11-09; Jo OK'd the before/after list). MEASURED via --check.
//   2026-11-09  1043/74/1184 -> 1044/74/1185, the Q11 call-text backfill suite
//               (q11-call-text-backfill, node), same PR as the price floor. MEASURED via --check.
//   2026-11-09  1044/74/1185 -> 1045/74/1186, the job-photo matcher suite (match-job-photos, node;
//               plan §1 steps 1-2). MEASURED via --check.
//   2026-11-09  1044/74/1185 -> 1045/74/1186, Social Studio consented-jobs-first + the "New blog post"
//               type (social-consent-blog-2026-11-09, node). MEASURED via --check.
//   2026-11-09  three content-plan lanes in one PR (consent draft, photo matcher, social/blog). MEASURED via --check.
//   2026-11-09  1048/74/1192 -> 1048/74/1193, the Daily Success flow batch 3 suite (ds-flow-batch-3, wired-individually). MEASURED via --check.
//   2026-11-17  1117/74/1270 -> 1127/74/1281, the supplier price ledger slice 1: three node suites (price-logic-2026-11,
//               price-ledger-server-2026-11, price-fixture-privacy) and one wired-individually (firestore-rules.price-ledger).
//               The floor was already stale by 7 node / 7 disk on main before this PR. MEASURED via --check.
//   2026-11-17  1127/74/1281 -> 1129/74/1283 after merging main (#3127 added two node suites). MEASURED via --check.
//   2026-11-17  1149/74/1303 -> 1151/74/1305: supplier pricing slice 3 adds price-import-2026-11 and price-change-2026-11 (node). MEASURED via --check.
//   2026-11-17  1151/74/1305 -> 1154/74/1308: supplier pricing slice 4 adds price-change-approve-2026-11 and price-change-devices-2026-11 (node); the floor was already stale by 1 on main. MEASURED via --check.
//   2026-11-18  1154/74/1308 -> 1156/74/1311: supplier pricing product photos add price-ledger-photos-2026-11 (node) and storage-rules.product-photos (wired-individually); the floor was already stale by 1 node on main. MEASURED via --check.
//   2026-11-18  1156/74/1311 -> 1158/74/1313: supplier pricing slice 7 adds price-logic-materials-2026-11 (node), after merging main (#3164, #3166; main was stale by 1). MEASURED via --check.
//   2026-11-18  -> 1161/74/1316: supplier pricing slice 9 adds price-import-doc-read-2026-11 (node); main was stale by the suites other PRs added. MEASURED via --check.
//   2026-11-19  1177/75/1336 -> 1182/75/1342: phase 5 templates add phase5-templates-2026-11-19 and phase5-templates-server-2026-11-19 (node); main was stale by 3. MEASURED via --check.
//   2026-11-19  -> 1189/75/1351: sub job board rules add firestore-rules.sub-jobs (wired-individually, own CI step); disk was stale by 1. MEASURED via --check.
//   2026-11-19  1189/75/1351 -> 1191/75/1353: sub job board adds sub-job-board-2026-11-19 and sub-job-board-ui-2026-11-19 (node). MEASURED via --check.
//   2026-11-19  -> 1192/75/1354: in-tab dialogs add nbd-dialog-2026-11-19 (node), after merging main. MEASURED via --check.
//   2026-11-19  1192/75/1354 -> 1194/75/1356: labor-hours estimator logic adds labor-hours-2026-11-19 (node); main was stale by 1 (#3222 added a suite without raising the floor). MEASURED via --check.
//   2026-11-19  1194/75/1356 -> 1195/75/1357: labor book fix adds labor-op-merge-2026-11-19 (node). MEASURED via --check.
//   2026-11-19  1195/75/1357 -> 1197/75/1359: labor hours editor adds labor-book-2026-11-19 and labor-book-ui-2026-11-19 (node). MEASURED via --check.
//   2026-11-20  1197/75/1359 -> 1199/75/1361: recordings Bin PR 1 adds recordings-bin-logic and recordings-bin-server (node). MEASURED via --check.
//   2026-11-19  1199/75/1361 -> 1200/75/1362: book time per job type adds job-hours-2026-11-20 (node). MEASURED via --check.
//   2026-11-20  1200/75/1362 -> 1202/75/1364: call center compact view adds two node suites. MEASURED via --check.
//   2026-11-28  1244/75/1409 -> 1247/75/1412: FAQ double-toggle fix adds faq-single-toggle-2026-11-28 (node); main was stale by 2. MEASURED via --check.
//   2026-11-28  1247/75/1412 -> 1248/75/1413: announcement-bar fix adds ann-bar-single-rotator-2026-11-28 (node). MEASURED via --check.
//   2026-11-28  1248/75/1413 -> 1249/75/1414: merging main brought one more node suite. MEASURED via --check.
//   2026-11-28  1249/75/1414 -> 1251/75/1416: merging main brought two more node suites. MEASURED via --check.
//   2026-11-28  1251/75/1416 -> 1252/75/1417: stranger-shard flake (#3303) re-merged onto main; its site-publish-panel-stale-read-2026-11-27 (node) on top. MEASURED via --check.
//   2026-12-10  1283/75/1451 -> 1312/75/1480: the installed-app link fix adds standalone-compat-relative-links-2026-12-10 (node); main was stale by 28. MEASURED via --check.
//   2026-12-10  1312/75/1480 -> 1313/75/1481: the file hand-off (share sheet in the installed iPhone app) adds file-handoff-2026-12-10 (node). MEASURED via --check.
//   2026-12-10  1313/75/1481 -> 1314/75/1482: the installed iPhone app's file patch adds standalone-compat-file-windows-2026-12-10 (node). MEASURED via --check.
//   2026-12-10  1314/75/1482 -> 1315/75/1483: the document viewer's signature-wait fix adds doc-viewer-installed-pdf-2026-12-10 (node). MEASURED via --check.
//   2026-12-10  1315/75/1483 -> 1315/75/1484: the installed iPhone app's Share PDF / Preview PDF walk adds installed-iphone-file-handoff-2026-12-10 (a browser suite, wired individually in ci.yml: disk only). MEASURED via --check.
//   2026-12-10  1315/75/1484 -> 1316/75/1485: the installed iPhone app's "View" on a filed PDF adds installed-iphone-open-buttons-2026-12-10 (node). MEASURED via --check.
//   2026-12-14  1317/75/1486 -> 1318/75/1487: the apt guard adds ci-apt-ready-2026-12-10 (node), merged onto main. MEASURED via --check.
const FLOORS = { node: 1441, smoke: 76, disk: 1621 };
//   2026-11-27  1239/75/1404 -> 1244/75/1409: #3145 merged onto main adds sweep-leftovers-2026-11-17 and sw-sweep-lows-2026-11-17 (node); main was stale by 3. MEASURED via --check.
//   2026-11-27  1244/75/1409 -> 1248/75/1413: stranger-shard flake adds site-publish-panel-stale-read-2026-11-27 (node), merged onto main's three newer suites. MEASURED via --check.
//   2026-11-26  1235/75/1400 -> 1239/75/1404: storm-tips email adds storm-tips-email-2026-11-26 (node); main already held three more than its floor. MEASURED via --check.
//   2026-11-20  1202/75/1364 -> 1203/75/1365: bottom-edge queue adds bottom-edge-queue-2026-11-19 (node). MEASURED via --check.
//   2026-11-25  1204/75/1366 -> 1205/75/1368 (rebased onto the ai-fence suite; +1 node, +1 emulator): inbox dedupe_key adds agent-inbox-dedupe-2026-11-22 (node). MEASURED via --check.
//   2026-11-25  1205/75/1368 -> 1208/75/1371: AI spend breaker adds ai-spend-breaker + ai-gate-entry-points + one more node suite (step 12). MEASURED via --check.
//   2026-11-25  1208/75/1371 -> 1212/75/1375: AI client + model registry adds ai-client-registry-2026-11-25 (node, step 15); the base was stale by 3 (main's suites since step 12). MEASURED via --check.
//   2026-11-25  1212/75/1375 -> 1213/75/1376: one call record adds thursday-one-call-record-2026-11-25 (node, step 17C). MEASURED via --check.
//   2026-11-25  1205/75/1368 -> 1207/75/1371 (main already held one more node suite than the floor): the Quinn gate adds quinn-gate-2026-11-25 (node) + quinn-gate.integration (emulator). MEASURED via --check.
//   2026-11-25  1210/75/1374 -> 1212/75/1376: the bot door (roadmap 9b + 10) adds agent-door-hardening-2026-11-25 + thursday-kill-switch-2026-11-25 (node). MEASURED via --check.
//   2026-11-25  1212/75/1376 -> 1213/75/1378: the office planner (roadmap 17B) adds office-planner-2026-11-25 (node) + office-planner.integration (emulator). MEASURED via --check.
//   2026-11-25  1205/75/1368 -> 1208/75/1371: AI spend breaker adds ai-spend-breaker + ai-gate-entry-points + one more node suite (step 12). MEASURED via --check.
//   2026-11-25  1208/75/1371 -> 1211/75/1374: server mail feed adds mail-feed-2026-11-25 (node); the floor had gone 2 stale on main. MEASURED via --check.
//   2026-11-25  1205/75/1368 -> 1207/75/1370: one notify path (roadmap step 13) adds owner-notify-one-path-2026-11-25 (node); +1 node already on main above the old floor. MEASURED via --check.
//   2026-11-17  (#3145, merged onto main 2026-11-27), the sweep follow-ups that merged since (#3128-#3138 suites) plus this PR's
//               sweep-leftovers suite, on a branch rebased onto #3137. MEASURED via --check.

// ── Argument parsing ───────────────────────────────────────────────
const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
let bucketArg = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--bucket') bucketArg = argv[i + 1] || '';
  else if (argv[i].startsWith('--bucket=')) bucketArg = argv[i].slice('--bucket='.length);
}
const die = (msg) => { console.error(msg); process.exit(1); };

// A workflow passing both flags would silently run nothing: --check exits
// before the run loop. Make the combination an error, not a no-op.
if (CHECK_ONLY && bucketArg !== null) {
  die('ARG ERROR: --check and --bucket are mutually exclusive (--check would exit before running the bucket).');
}
// A typo'd bucket would resolve to [] and exit 0 — green over zero suites.
if (bucketArg !== null && !RUNNABLE.includes(bucketArg)) {
  die('ARG ERROR: --bucket ' + JSON.stringify(bucketArg) + ' is not runnable. Runnable buckets: ' + RUNNABLE.join(', '));
}
const RUN_BUCKET = bucketArg === null ? 'node' : bucketArg;

// ── Bucket normalisation ───────────────────────────────────────────
// node + wired-individually are arrays; smoke, emulator and quarantined are
// objects (a suite's value carries its docs / npm script / quarantine reason).
const namesOf = (v) => (Array.isArray(v) ? v : Object.keys(v || {}));
const buckets = {
  node: namesOf(manifest.node),
  smoke: namesOf(manifest.smoke),
  emulator: namesOf(manifest.emulator),
  'wired-individually': namesOf(manifest['wired-individually']),
  quarantined: namesOf(manifest.quarantined),
};

// ── Completeness tripwire ──────────────────────────────────────────
const disk = fs.readdirSync(TESTS).filter((f) => f.endsWith('.test.js')).sort();
const seen = new Map();
for (const [bucket, files] of Object.entries(buckets)) {
  for (const f of files) {
    if (seen.has(f)) die('MANIFEST ERROR: ' + f + ' appears in both "' + seen.get(f) + '" and "' + bucket + '"');
    seen.set(f, bucket);
    if (!disk.includes(f)) die('MANIFEST ERROR: ' + f + ' is listed under "' + bucket + '" but does not exist on disk');
  }
}
const unlisted = disk.filter((f) => !seen.has(f));
if (unlisted.length) {
  console.error('MANIFEST ERROR: test file(s) not classified in tests/ci-manifest.json:');
  for (const f of unlisted) console.error('  - ' + f);
  console.error('Add each to a bucket (node / smoke / emulator / wired-individually / quarantined).');
  process.exit(1);
}

// ── Subdirectory + workflow coverage (2026-08-10 audit) ────────────
// The scan above is top-level *.test.js only, and the buckets are
// self-attesting — both gaps re-open the exact orphaning class this file
// exists to close. Five extra checks:
//
//   (a) every tests/smoke/*.test.js must be required by tests/smoke.test.js;
//   (b) every tests/e2e/*.spec.js must be listed in tests/e2e/authed-specs.txt,
//       named by another tests/package.json script or an executable workflow
//       line, or carry an entry in UNWIRED_SPECS below whose reason is DATED
//       (YYYY-MM-DD) — an undated exemption is how a spec goes dark forever;
//   (c) every spec in tests/e2e/authed-specs.txt must exist, appear once, and
//       carry at least one @tag that some ci.yml PLAYWRIGHT_GREP selects — and
//       the test:e2e:authed:emu script must actually run that file's runner;
//   (d) every 'wired-individually' / 'emulator' suite name must appear on an
//       EXECUTABLE (non-comment) workflow line, and every runnable bucket must
//       have a live, un-neutered step invoking it;
//   (e) every suite in the smoke bucket must carry non-empty documentation.
const UNWIRED_SPECS = {
  'screenshot-demo.spec.js': 'manual demo-capture tool — deliberately unwired (2026-08-07 audit)',
  // A DIFFERENTIAL harness, not an assertion suite: it records typeof
  // window[name] + a source-hash for a name list and writes a JSON file. It
  // proves nothing on its own — the signal is diffing a run from BEFORE a
  // globals refactor against one from AFTER, which no single CI job can do
  // (one job, one tree). Wiring it into a shard would just produce a snapshot
  // nobody compares. Run it by hand around a globals change; the invocation is
  // in its header and in the T3-A slice-1 session note (2026-08-31).
  'globals-surface-snapshot.spec.js': 'manual before/after differential harness for globals refactors — a single unattended run has nothing to compare against (2026-08-31, Tranche 3 T3-A slice 1)',
};
const problems = [];
const readIf = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
const smokeAgg = readIf(path.join(TESTS, 'smoke.test.js'));
for (const f of fs.readdirSync(path.join(TESTS, 'smoke')).filter((f) => f.endsWith('.test.js')).sort()) {
  if (!smokeAgg.includes('smoke/' + f)) problems.push('tests/smoke/' + f + ' is not required by tests/smoke.test.js — it runs nowhere');
}
const wfDir = path.join(ROOT, '.github', 'workflows');
const wfFiles = fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f));
const wfText = wfFiles.map((f) => readIf(path.join(wfDir, f))).join('\n');
// (d) haystack: executable lines only. A YAML COMMENT mentioning a suite name
// must not satisfy "this suite is wired" — measured 2026-08-23, exactly that
// would have kept catalog-cost-privacy.test.js green over a step that no
// longer ran it.
const wfExec = wfText.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
const pkgJson = readIf(path.join(TESTS, 'package.json'));
// (c) source of truth for the shard tags. ci.yml sets
//   PLAYWRIGHT_GREP: ${{ matrix.shard }}
// — an unquoted expression, not a literal — so until 2026-10-03 the only
// extractor here (quoted PLAYWRIGHT_GREP literals) found NOTHING, and the
// `&& shardTags.length` guard below turned (c) into a silent skip. Two specs
// (boot-weight, tenant-filename-prefix) sat in the authed-emu list with no
// shard tag, never run by any CI shard, while this check printed "clean".
// So: read every `shard:` matrix list (flow `[...]` or block `- x` form,
// comments ignored), keep the quoted-literal path for any future step that
// greps a literal, and FAIL — never skip — when nothing is found.
function shardTagsFrom(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  const stripComment = (s) => s.replace(/\s+#.*$/, '');
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*#/.test(lines[i])) continue;
    const m = lines[i].match(/^(\s*)shard:\s*(.*)$/);
    if (!m) continue;
    let body = stripComment(m[2]);
    if (body.trim().startsWith('[')) {
      while (!body.includes(']') && i + 1 < lines.length) body += ' ' + stripComment(lines[++i]);
    } else if (body.trim() === '') {
      const indent = m[1].length;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (/^\s*(#.*)?$/.test(next)) { i++; continue; }
        const item = next.match(/^(\s*)-\s+(.*)$/);
        if (!item || item[1].length < indent) break;
        body += ' ' + stripComment(item[2]);
        i++;
      }
    }
    out.push(...(body.match(/@[a-z0-9_-]+/gi) || []));
  }
  return out;
}
const greps = [...wfText.matchAll(/PLAYWRIGHT_GREP[^'"\n]*['"]([^'"]+)['"]/g)].map((m) => m[1]);
const shardTags = [...new Set([
  ...shardTagsFrom(wfText),
  ...greps.flatMap((g) => g.match(/@[a-z0-9_-]+/gi) || []),
])];
const hasTag = (src, t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9_-])', 'i').test(src);
// The authed-emu spec list moved out of the one-line npm script into
// tests/e2e/authed-specs.txt (2026-10-04, one spec per line — parallel PRs
// that each appended to the single line conflicted every time). Read it with
// the RUNNER's own parser so this gate and what CI executes cannot disagree,
// and assert the npm script still invokes that runner: a list nobody runs is
// the same orphan class this file exists to close.
let authedScript = '';
try { authedScript = (JSON.parse(pkgJson).scripts || {})['test:e2e:authed:emu'] || ''; } catch (_) { authedScript = ''; }
let authedSpecList = [];
try { authedSpecList = require(path.join(TESTS, 'e2e', 'fixtures', 'run-authed-specs.js')).readAuthedSpecs(); } catch (e) {
  problems.push('could not read tests/e2e/authed-specs.txt via tests/e2e/fixtures/run-authed-specs.js: ' + (e && e.message));
}
const authedSpecs = new Set(authedSpecList);
const authedList = { includes: (f) => authedSpecs.has(f) };
if (!/run-authed-specs\.js/.test(authedScript)) {
  problems.push('tests/package.json "test:e2e:authed:emu" no longer runs e2e/fixtures/run-authed-specs.js — tests/e2e/authed-specs.txt would gate nothing');
}
{
  const dup = authedSpecList.filter((s, i) => authedSpecList.indexOf(s) !== i);
  if (dup.length) problems.push('tests/e2e/authed-specs.txt lists ' + [...new Set(dup)].join(', ') + ' more than once (the runner refuses duplicates)');
  for (const s of authedSpecList) if (!/^[\w.-]+\.spec\.js$/.test(s)) problems.push('tests/e2e/authed-specs.txt line "' + s + '" is not a bare *.spec.js file name');
}
for (const [f, why] of Object.entries(UNWIRED_SPECS)) {
  if (!/\b20\d\d-\d\d-\d\d\b/.test(why)) problems.push('UNWIRED_SPECS["' + f + '"] has no dated reason (YYYY-MM-DD) — say when and why it was parked');
  if (!fs.existsSync(path.join(TESTS, 'e2e', f))) problems.push('UNWIRED_SPECS names ' + f + ' but tests/e2e/' + f + ' does not exist — drop the stale exemption');
  if (authedSpecs.has(f)) problems.push(f + ' is both in tests/e2e/authed-specs.txt and UNWIRED_SPECS — pick one');
}
if (!shardTags.length) {
  problems.push('no CI shard tags found — no `shard:` matrix list and no quoted PLAYWRIGHT_GREP literal in .github/workflows/. Check (c) cannot run; fix the extractor in scripts/run-test-manifest.js rather than letting it skip');
}
if (!authedSpecs.size) {
  problems.push('tests/e2e/authed-specs.txt lists no spec — check (c) cannot run');
}
for (const f of authedSpecs) {
  if (!fs.existsSync(path.join(TESTS, 'e2e', f))) problems.push('tests/e2e/authed-specs.txt names ' + f + ' but tests/e2e/' + f + ' does not exist');
}
for (const f of fs.readdirSync(path.join(TESTS, 'e2e')).filter((f) => f.endsWith('.spec.js')).sort()) {
  if (UNWIRED_SPECS[f]) continue;
  if (!authedSpecs.has(f) && !pkgJson.includes(f) && !wfExec.includes(f)) {
    problems.push('tests/e2e/' + f + ' is not in tests/e2e/authed-specs.txt, no other tests/package.json script and no executable workflow line — it runs nowhere (add it to authed-specs.txt with a shard tag, or to UNWIRED_SPECS with a dated reason)');
    continue;
  }
  if (authedList.includes(f)) {
    const src = readIf(path.join(TESTS, 'e2e', f));
    if (!shardTags.some((t) => hasTag(src, t))) {
      problems.push('tests/e2e/' + f + ' is in the authed-emu file list but carries none of the CI shard tags (' + shardTags.join(' ') + ') — no shard\'s grep ever selects it');
    }
  }
}
for (const f of [...buckets['wired-individually'], ...buckets.emulator]) {
  if (!wfExec.includes(f)) problems.push(f + ' is classified "' + seen.get(f) + '" but appears on no executable workflow line — the classification is self-attesting and the suite gates nothing');
}

// (d) continued — a runnable bucket is wired by ONE step, so that step is now
// load-bearing for every suite in it. Assert it exists and still fails the job.
function checkRunnableWiring(bucket) {
  const needle = new RegExp('run-test-manifest\\.js[^\\r\\n]*--bucket[= ]' + bucket + '\\b');
  for (const file of wfFiles) {
    const lines = readIf(path.join(wfDir, file)).split(/\r?\n/);
    const idx = lines.findIndex((l) => !/^\s*#/.test(l) && needle.test(l));
    if (idx === -1) continue;
    // Walk back to the owning "- name:" and forward to the next step at the
    // same indent, then assert nothing in the block neuters the exit code.
    let s = idx;
    while (s > 0 && !/^\s*-\s+name:/.test(lines[s])) s--;
    const indent = (lines[s].match(/^(\s*)-\s+name:/) || ['', ''])[1];
    let e = s + 1;
    while (e < lines.length
           && !new RegExp('^' + indent + '-\\s+name:').test(lines[e])
           && !new RegExp('^' + indent.slice(0, -2) + '\\S').test(lines[e])) e++;
    const block = lines.slice(s, e).filter((l) => !/^\s*#/.test(l)).join('\n');
    const n = buckets[bucket].length;
    if (/^\s*if:/m.test(block)) problems.push('the --bucket ' + bucket + ' step in ' + file + ' carries an "if:" — ' + n + ' suites would stop gating whenever it evaluates false');
    if (/continue-on-error:\s*true/.test(block)) problems.push('the --bucket ' + bucket + ' step in ' + file + ' is continue-on-error: true — ' + n + ' suites would stop gating merges');
    if (/\|\|\s*true/.test(block)) problems.push('the --bucket ' + bucket + ' step in ' + file + ' swallows its exit code with "|| true" — ' + n + ' suites would stop gating merges');
    return;
  }
  problems.push('no workflow has an executable step running "run-test-manifest.js --bucket ' + bucket + '" — all ' + buckets[bucket].length + ' suites in that bucket gate nothing');
}
for (const b of RUNNABLE) checkRunnableWiring(b);

// (e) documentation is a gated asset. The 23 KB of rationale that used to sit
// above each ci.yml step is the reason a reader can tell what a red suite
// protects; migrating it into the manifest only helps if it cannot rot away.
for (const [f, doc] of Object.entries(manifest.smoke || {})) {
  const lines = Array.isArray(doc) ? doc.filter((l) => String(l).trim()) : [];
  if (!lines.length) problems.push(f + ' is in the smoke bucket with no documentation — record why it gates merges (migrated verbatim from its former ci.yml comment)');
}

// Ratchet, both directions. UNDER the floor means suites were deleted. OVER
// it means the floor is stale — and the gap is exactly how many suites gate
// nothing, so it has to fail on the PR that opens it rather than sit quiet
// for 31 commits the way it did up to 2026-09-07.
//
// 2026-10-04: OVER is now a warning, not a failure. With GitHub's merge queue
// (ruleset 24456328) every PR that added a suite had to edit this one FLOORS
// line, so any two such PRs conflicted textually when the queue stacked them
// and the later one was dropped as UNMERGEABLE (#2139/#2142/#2160 that day).
// UNDER — a suite deleted — still fails everywhere. Raise the floors in a
// batch from main when the warning shows; the gap it prints is how many
// suites are only protected by the manifest's own orphan tripwire meanwhile.
const drifted = [];
const warnings = [];
for (const [b, floor] of Object.entries(FLOORS)) {
  const n = b === 'disk' ? disk.length : buckets[b].length;
  if (n < floor) problems.push(b + ' holds ' + n + ' suites but the gating floor is ' + floor + ' — suites were removed. Raise the floor deliberately in scripts/run-test-manifest.js if this is intended.');
  else if (n > floor) {
    drifted.push(b);
    warnings.push(b + ' holds ' + n + ' suites but the floor is still ' + floor
      + ' — the floor is stale by ' + (n - floor) + '. That many suites gate nothing: they could be'
      + ' deleted, file and manifest entry both, with this check green. SET the floor to ' + n + '.');
  }
}
if (drifted.length) {
  // Print the whole literal, not a delta: "+1 for the suite I added" is the
  // mistake that produced floors of 52/53/54 against real counts of 66/73/75.
  warnings.push('fix: replace the FLOORS line in scripts/run-test-manifest.js with  const FLOORS = { '
    + Object.keys(FLOORS).map((b) => b + ': ' + (b === 'disk' ? disk.length : buckets[b].length)).join(', ')
    + ' };');
}
if (warnings.length) {
  // A ::warning:: annotation shows on the run summary without failing it.
  // No "N failed"-shaped text here: the manifest runner's log scan reads it.
  for (const w of warnings) console.log((process.env.GITHUB_ACTIONS ? '::warning::' : 'WARNING: ') + 'floor stale: ' + w);
}

if (problems.length) {
  console.error('MANIFEST ERROR: coverage tripwire(s):');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}

console.log('manifest: ' + disk.length + ' suites classified — node:' + buckets.node.length
  + ' smoke:' + buckets.smoke.length + ' emulator:' + buckets.emulator.length
  + ' wired-individually:' + buckets['wired-individually'].length
  + ' quarantined:' + buckets.quarantined.length + '; smoke/e2e/workflow coverage clean');
for (const [f, reason] of Object.entries(manifest.quarantined || {})) {
  console.log('  QUARANTINED ' + f + ' — ' + reason);
}
if (CHECK_ONLY) process.exit(0);

// ── Run the requested bucket ───────────────────────────────────────
const queue = buckets[RUN_BUCKET];
// Green over zero suites is the failure mode this whole file exists to stop.
if (!queue.length) die('RUNNER ERROR: bucket "' + RUN_BUCKET + '" is empty — refusing to report success over zero suites.');

const PER_SUITE_TIMEOUT_MS = 60000;    // slowest measured suite is 18.7s
// CI: the job cap is 14 min (ci.yml 'Unit suites (manifest)'), so fail with a report at 13, not a kill.
// A local run has no job cap, and a Windows machine spawns ~1,100 node processes much
// slower than CI (2026-11-17: 762 of 1,050 suites in 8 min, none hanging), so
// it gets 40 min. NBD_TEST_BUDGET_MIN overrides either.
const BUCKET_BUDGET_MS = (Number(process.env.NBD_TEST_BUDGET_MIN) > 0
  ? Number(process.env.NBD_TEST_BUDGET_MIN)
  : (process.env.GITHUB_ACTIONS ? 13 : 40)) * 60000;   // Raised from 8 min 2026-11-18: normal runs took ~6.5 min and one queue run timed out at 8.9 min as suites were added; from 11 on 2026-12-26 (1,534 suites, two runs stopped 4 and 9 short)
// The node bucket runs three suites at a time (2026-12-30): 1,667 suites one after another took 10 to 13 min, and a slow
// runner ran out of the 13 with four left. The suites share nothing (own process, own temp folder), and
// scripts/audit/run-node-parallel.js has run them six at a time since 2026-11-06. The other buckets stay one at a time:
// emulator suites share one database. NBD_TEST_JOBS overrides.
const JOBS = Number(process.env.NBD_TEST_JOBS) > 0 ? Math.floor(Number(process.env.NBD_TEST_JOBS))
  : (RUN_BUCKET === 'node' ? Math.max(1, Math.min(3, require('os').cpus().length)) : 1);

const gh = !!process.env.GITHUB_ACTIONS;
const results = [];
const started = Date.now();
let budgetExhausted = false;

// A suite that prints failures but exits 0 would be invisible. Cheap belt to
// the exit-code braces: scan captured output for a failure summary.
function outputLooksFailed(out) {
  const m = /\b(\d+)\s+fail(?:ed|ures?)\b/i.exec(out);
  if (m && Number(m[1]) > 0) return 'output reports "' + m[0] + '"';
  const line = /^[ \t]*(FAIL\b|not ok\b|AssertionError\b|✗)/m.exec(out);
  if (line) return 'output contains a failure marker (' + line[1] + ')';
  return null;
}

// One suite in its own process. Resolves with what it printed and how it ended; never rejects.
function runSuite(f) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TESTS, f)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    const outs = [], errs = [];
    let timedOut = false;
    child.stdout.on('data', (d) => outs.push(d));
    child.stderr.on('data', (d) => errs.push(d));
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, PER_SUITE_TIMEOUT_MS);
    let late = null;
    const end = (status, signal, error) => {
      clearTimeout(timer);
      clearTimeout(late);
      resolve({ status, signal, error, timedOut, out: Buffer.concat(outs).toString() + Buffer.concat(errs).toString() });
    };
    child.on('error', (e) => end(null, null, e));
    child.on('close', (status, signal) => end(status, signal, null));
    // Something the suite started can keep its output open after it has gone: don't wait on that for ever.
    child.on('exit', (status, signal) => { late = setTimeout(() => end(status, signal, null), 5000); });
  });
}

async function runNext(list) {
  while (list.length) {
    if (Date.now() - started > BUCKET_BUDGET_MS) { budgetExhausted = true; return; }
    const f = list.shift();
    const t0 = Date.now();
    const res = await runSuite(f);
    const secs = (Date.now() - t0) / 1000;
    let why = null;
    if (res.status !== 0) {
      // A timeout and a failed start both arrive as status=null; naming them turns an
      // unreadable empty-output red into a diagnosis.
      why = (res.timedOut ? 'ETIMEDOUT after ' + PER_SUITE_TIMEOUT_MS / 1000 + 's' : res.error ? (res.error.code || res.error.message) : 'exit ' + res.status)
        + (res.signal ? ' (signal ' + res.signal + ')' : '');
    } else {
      why = outputLooksFailed(res.out);
    }
    results.push({ f: f, ok: !why, why: why, secs: secs, out: res.out });
    // Printed whole once it is done, so two suites' lines never mix.
    if (gh) {
      console.log('::group::' + (why ? '✗' : '✓') + ' tests/' + f + ' (' + secs.toFixed(1) + 's)' + (why ? ' — ' + why : ''));
      if (res.out) console.log(res.out.trimEnd());
      console.log('::endgroup::');
    } else {
      console.log((why ? '  ✗' : '  ✓') + ' ' + f + ' (' + secs.toFixed(1) + 's)' + (why ? ' — ' + why : ''));
      if (why) console.error(res.out.split('\n').slice(-25).join('\n'));
    }
  }
}

(async () => {
const waiting = queue.slice();
await Promise.all(Array.from({ length: JOBS }, () => runNext(waiting)));
results.sort((a, b) => queue.indexOf(a.f) - queue.indexOf(b.f));

const failures = results.filter((r) => !r.ok);

// Reconciliation: the runner must never report on fewer suites than it queued.
if (!budgetExhausted && results.length !== queue.length) {
  die('RUNNER ERROR: queued ' + queue.length + ' suites but produced ' + results.length + ' results — refusing to report a partial run as complete.');
}

if (gh) {
  for (const r of failures) {
    const first = (r.out.split('\n').find((l) => /FAIL|not ok|AssertionError|✗|Error/.test(l)) || r.why || 'failed').trim().slice(0, 300);
    console.log('::error file=tests/' + r.f + '::' + first.replace(/\r/g, ''));
  }
  const sum = process.env.GITHUB_STEP_SUMMARY;
  if (sum) {
    const rows = results.map((r) => '| `' + r.f + '` | ' + (r.ok ? '✅ pass' : '❌ **fail**') + ' | ' + r.secs.toFixed(1) + ' |').join('\n');
    fs.appendFileSync(sum,
      '\n### Bucket `' + RUN_BUCKET + '` — ' + (results.length - failures.length) + '/' + results.length + ' passed\n\n'
      + '| suite | verdict | secs |\n|---|---|---|\n' + rows + '\n'
      + (failures.length ? '\n**Failed:** ' + failures.map((r) => '`' + r.f + '`').join(', ') + '\n' : '')
      + (budgetExhausted ? '\n> ⚠️ wall-clock budget exhausted after ' + results.length + '/' + queue.length + ' suites\n' : ''), 'utf8');
  }
}

console.log('\n' + (results.length - failures.length) + '/' + results.length + ' ' + RUN_BUCKET
  + ' suites passed (' + ((Date.now() - started) / 1000).toFixed(1) + 's' + (JOBS > 1 ? ', ' + JOBS + ' at a time' : '') + ')');
if (budgetExhausted) die('RUNNER ERROR: wall-clock budget (' + (BUCKET_BUDGET_MS / 1000) + 's) exhausted after ' + results.length + '/' + queue.length + ' suites — a suite may be hanging, or this machine is slow (raise NBD_TEST_BUDGET_MIN).');
// GitHub's log loses queued stdout when die() exits, so the reason rides on the one line that survives.
if (failures.length) die('FAILED: ' + failures.map((r) => {
  const said = r.out.split('\n').filter((l) => /^\s*(FAILED:|✗|not ok)/.test(l)).pop();
  return r.f + (said ? ' (' + said.trim().slice(0, 400) + ')' : '');
}).join(', '));
})();
