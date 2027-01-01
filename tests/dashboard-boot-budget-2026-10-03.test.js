/**
 * tests/dashboard-boot-budget-2026-10-03.test.js — a ratchet on what the CRM
 * dashboard loads at boot (audit 2026-10-03: ~4 MB of first-party JS over 178
 * script tags, 28 of them render-blocking, and nothing watching it grow).
 *
 * Counts every LOCAL <script src> in docs/pro/dashboard.html (lazy
 * ScriptLoader bundles aren't in the HTML, so they don't count — that's the
 * point of lazy-loading). Blocking = no defer, no async, not a module, and
 * NOT inside a <template>: view templates (tpl-view-settings, ...) are inert
 * markup until _hydrateViewTemplate swaps their <script>s into the live view
 * (an async=false dynamic insert), so they are not parser- or render-blocking.
 * CAVEAT, not "free": deep links (#/settings, ?settings=billing&connect=return,
 * ?est=, ?lead=, command-palette / agent-bots goTo('settings')) hydrate Settings
 * (~130 KB of template scripts) DURING boot and delay window load. They count
 * toward localScripts / localBytes, are bounded by their own ceiling
 * (templateScripts / templateBytes), and the "template-deferred" console line
 * below is the disclosure. The set of template scripts is pinned by name, so
 * a new one is a conscious change.
 * HTML is read with a small tokenizer (comments, raw-text bodies and quoted
 * attribute values are skipped; defer/async are attribute NAMES), not regexes
 * over the raw string.
 * Sizes are measured LF-only (CR bytes dropped) so a CRLF checkout and CI's LF
 * checkout agree to the byte.
 *
 * The blocking-script ceiling is strict: a new feature must load deferred or
 * lazily. The byte ceilings have a little headroom so ordinary work isn't
 * blocked, but steady growth trips the gate. Raising a ceiling is fine when
 * it's deliberate: change the number below in the same PR and say why.
 *
 * Run: node tests/dashboard-boot-budget-2026-10-03.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const PRO = path.join(__dirname, '..', 'docs', 'pro');
const CEILING = {
  blockingScripts: 22,          // measured 20 (2026-10-12, <template> scripts excluded; was 28 on 2026-10-03) — never grow. ONE deliberate raise 2026-10-06: demo-mode.js (Pro demo phase 2) must run before every other script so the sample account's guard + network tripwire exist first; on the real page it returns on line one (~9 KB)
  // 2026-10-12 (boot-weight lane): measured 170 KB LF once the 133 KB of <template>-inert
  // Settings/Draw/Estimate tab scripts stopped being counted as blocking (they were never
  // render-blocking; see measure()). Ceiling LOWERED 300 -> 192 KB so the gate still bites: ~22 KB
  // of real headroom, not 133 KB of slack. Was 300 KB measured 278 KB on 2026-10-03.
  blockingBytes: 192 * 1024,
  localScripts: 196,            // measured 178; deliberate raises 2026-10-05: + client-error-reporter.js (#2140, must run at boot to catch boot errors) + the offline sync badge (#2145) = 193 [+1 on merge: both PRs' boot tags, measured]; 2026-10-06 + storm-time.js (review R4-6-1: the one UTC→Eastern storm-date reader dol-fill + the D2D storm layer need at boot, 1.9 KB) = 195; +1 2026-10-07 demo-mode.js (Pro demo phase 2, #2294) = 196
  localBytes: 4.62 * 1024 * 1024, // deliberate raise 2026-10-12 (+0.02 MB): promise capture's Today rows + plan lanes in today-home.js / today-plan.js (~17 KB, deferred; the promise bundle itself is lazy, registered from today-home.js so blockingBytes does not move). (union of two deliberate raises, both 2026-10-11:4.4 + 0.05 + 0.15 MB.) deliberate raise 2026-10-11 (Ohio ORC 4722.04 cap: deposit-rule.js + the builder / invoice / deal-room / pre-flight wiring ~19 KB; LF bytes 4497 -> 4516 KB against the old 4506 KB) ALSO: deliberate raise 2026-10-11: per-theme My Skin backgrounds (my-skin.js 17 -> 49 KB, my-skin-logic.js 7 -> 22 KB: two-layer painter, IndexedDB cache, per-theme panel; all deferred, so blockingBytes is unchanged)
  htmlBytes: 520 * 1024,        // measured 477 KB
  templateScripts: 9,           // 2026-10-12: scripts inside <template> (hydrate with their view); also pinned by name below
  templateBytes: 136 * 1024,    // measured 130 KB LF
};
// +3 KB, deliberate (2026-12-19, Joe's locked template pricing): the Settings "Template Job Pricing" panel
// (small-roof minimum, company line-item rates, crew day rates) is markup in dashboard.html, no script. Main sat
// at 532478 of 532480 B; this PR measures ~535100, so the ceiling keeps ~0.4 KB of slack.
CEILING.htmlBytes += 3 * 1024;
// The <template>-contained script set, pinned by name: adding to it is a conscious change (edit here).
const KNOWN_TEMPLATE_SCRIPTS = [
  'js/dashboard-accessory-panel-init.js', 'js/dashboard-billing-tab.js', 'js/dashboard-connect-tab.js',
  'js/dashboard-custom-theme.js', 'js/dashboard-hotkey-toggles.js', 'js/dashboard-insurance-overlay-toggle.js',
  'js/dashboard-sidebar-customizer.js', 'js/dashboard-team-tab.js', 'js/pipeline-builder.js',
];
// +1 local tag, deliberate (2026-10-05, #2155): js/photo-cache.js (window.NBDPhotoCache).
// It REPLACES the boot-time read of every photos doc, and its consumers (job-detail hero,
// Photos tab, photo hub, inspection report) read window.NBDPhotoCache
// synchronously behind a guard — lazy-loading it would turn a missing helper into silent
// "no photos" (page-scoped-helper rule). Kept as its own line so the other PRs that raise
// localScripts on the line above merge without a conflict.
CEILING.localScripts += 1;
// +1 local tag, deliberate (2026-10-13, phone quick wins re-slice of #2316): js/keyboard-viewport.js
// (2.9 KB). It keeps every open sheet above the iPhone keyboard (Record payment's Save sat under
// it); it must be listening before the first sheet opens, so it cannot be lazy. Own line.
CEILING.localScripts += 1;
// +1 local tag, deliberate (2026-10-11, C5): js/pipeline-rich-cards.js (window.NBDPipelineRich).
// crm-pipeline.js buildCard reads it synchronously when the board is in the rich density, and
// renderLeads paints the board strip through it — lazy-loading would paint the first board
// without the strip. Defer, no boot-time reads. Own line so parallel PRs raising the
// ceiling above merge without a conflict.
CEILING.localScripts += 1;
// +1 local tag, deliberate (2026-10-25, characters): js/chibi.js, the vector avatar the Home game card
// draws through (game-sprite.js reads window.NBDChibi synchronously when it draws; a lazy load would
// paint the pixel fallback first and the vector second). Defer, no boot-time reads. Own line.
CEILING.localScripts += 1;
// -8 local tags, deliberate (2026-11-08, boot-weight lane): the six flag-gated toolbar features (stale-leads clean-up,
// lead-source fixer, speed to lead, reputation, the estimate follow-up board, the Follow-ups board + Thumbtack cards:
// nine tags) became ScriptLoader bundles that js/dark-features.js (one new tag) loads only when NBDFlags says the
// flag is on. Measured 215 -> 207; the ceiling follows so the gate still bites.
CEILING.localScripts -= 8;
// -7 local tags, deliberate (2026-11-08 evening, boot-weight lane batch 3): boot files that paint nothing at boot
// became ScriptLoader bundles loaded on first use: my-skin-logic.js + my-skin.js (a small deferred my-skin-boot.js
// in their place), maps-customers.js, schedule-planner.js, ask-joe-actions.js, onboarding-tour.js,
// kanban-context-menu.js and sort-customers.js (triggers in the CRM power-session audit note). Measured
// 207 -> 200; the ceiling follows.
CEILING.localScripts -= 7;
// -1 local tag, deliberate (2026-12-10, boot weight): js/analytics-kpi.js became the ScriptLoader 'analytics' bundle,
// loaded when the Analytics & Leaderboard view or the Dashboard view opens. Measured 200 -> 199; the ceiling follows
// so the gate still bites.
CEILING.localScripts -= 1;
// +8 KB, deliberate (2026-10-25, characters wave 2): chibi.js 28 -> 36 KB (jointed limbs, pose cross-fades,
// secondary motion, emotes, three poses). Deferred; blockingBytes does not move. Own line.
CEILING.localBytes += 8 * 1024;
CEILING.localBytes += 30 * 1024;   // pipeline-rich-cards.js = 26.5 KB (LF), + ~1 KB of hooks in crm-pipeline.js / dashboard-ui.js
// +1 local tag / +24 KB, deliberate (2026-10-11, layout system D0): js/layout-system.js — the
// layout registry + LayoutEngine in ONE deferred file (the preboot half rides inside the existing
// blocking shape-preboot.js, so blockingScripts does not move). It must be on every dashboard
// load: even a Classic rep needs the company default / lock read and the layoutchange event.
// Per-layout code and CSS (Field App, Focus, ...) load lazily only for the active layout.
CEILING.localScripts += 1;
CEILING.localBytes += 24 * 1024;
// +15 KB, deliberate (2026-10-13, Today UX walk PR-B; 10 -> 15 on the restack, main had absorbed ~5 KB of other PRs' bytes): no new script. The cold-boot "checking"
// state (collected-revenue.js, home-attention.js, today-home.js), the keyed handled set, the
// 6 s Undo on every Today action and the hold-then-collapse are ~14.7 KB of deferred code in
// files already loaded; promise-ui.js (lazy) and the CSS are not counted here. Own line.
CEILING.localBytes += 15 * 1024;
// +1 local tag, deliberate (2026-10-11, CRM style integration E1): js/pixel-mode.js (Pixel Mode loader, ~3 KB).
// Deferred; on boot it reads one settings doc and stops. The skin/Crew/dialog code (pixel-mode-core.js), its CSS, the
// fonts and the logic module are fetched only when the person turned something on or the Settings card scrolls into
// view, and Pixel World (E2) is lazy-loaded from the core, so this is the only boot tag. (An earlier version shipped the
// whole 18 KB inline and pushed true LF bytes past the localBytes ceiling; the loader split is why it does not.)
CEILING.localScripts += 1;
// +1 local tag / +18 KB, deliberate (2026-10-13, visit recorder PR 1): js/visit-recorder-launcher.js
// (19.6 KB LF incl. comments, deferred, no boot-time reads). It owns only the ENTRY
// POINTS: the Home Record bar, the delegated Record button, today's appointment-row button, the
// deep link and the "is a recording still on this phone?" check (a localStorage counter, so
// IndexedDB is not opened on a normal boot). The recorder, its IndexedDB store, the screens and the
// stylesheet (visit-recorder*.js, css/visit-recorder.css, ~52 KB) are fetched ~4 s after the page
// settles (requestIdleCallback), so a recording started with no signal does not need the network
// to load its own code; none of it is on the boot path, so blockingScripts does not move. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 18 * 1024;
// +1 KB, deliberate (2026-10-14, SMS declined-consent policy, #2443): no new script tag. The consent-declined
// banner is customer.html-only; the ~1.2 KB that reaches the dashboard is deferred sms-outbox.js / nbd-comms.js /
// inbox.js hooks. Measured on main + #2450 + this PR: 4938704 B vs a 4938629 B ceiling (main alone 4935209 of 4936581,
// #2450 +2 KB line, this PR +1232 B), so the combined tree sat 75 B over; +1 KB restores ~0.9 KB headroom.
CEILING.localBytes += 1 * 1024;
// +3 KB, deliberate (2026-10-14, visit capture PR 2): the recorder launcher grows ~1 KB (the
// "unfiled capture" entry + attach hand-off) and visit-unfiled-today.js (~6 KB, deferred, loaded on
// the same idle schedule as the recorder, never on the boot path) is the Today "unfiled visit" row.
// Measured 4820 KB on the restack onto main (main alone: 4817 of 4818); ceiling keeps the same ~1 KB of slack.
CEILING.localBytes += 3 * 1024;
// +2 KB, deliberate (2026-10-14, send-email bound to a draft, #2450): no new script, no new tag. doc-drafts-ui.js
// (+~90 lines: the bound-send confirm + stale/ambiguous handling) and nbd-comms.js (+43 lines: the draftId
// hand-off) are deferred code that only runs when a draft is opened or sent. Main alone sat at 4820 of 4821 KB after
// #2449 (visit capture PR 2) consumed the last of the headroom, so this PR measures 4822 and the ceiling keeps ~1 KB.
CEILING.localBytes += 2 * 1024;
// +2 KB, deliberate (2026-10-16, layouts extras: storm strip + app badge): no new script, no new tag.
// home-attention.js (deferred, already on the page) sets the installed app's badge to the Needs-you count
// (+~1.2 KB: badgeCount + setAppBadge/clearAppBadge, a no-op where unsupported); script-loader.js registers
// the lazy 'homestrips' and 'stormstrip' bundles and today-home.js kicks them (+~0.8 KB); Field's old cached
// storm line went away (-0.3 KB, field.js is lazy anyway). Main + this stack measures 4845 of 4844 KB.
CEILING.localBytes += 2 * 1024;
// +2 KB, deliberate (2026-10-16, layouts extras: button size per layout + layout usage): no new script, no new
// tag. layout-system.js (deferred) learns density per layout (+~1.3 KB: cleanDensity, densityFor, applying it on
// every layout switch, saving it); shape-preboot.js stamps it before paint (+~0.3 KB); script-loader.js registers
// the lazy 'layoutusage' bundle (+~0.2 KB). Measured 4847 of 4846 KB.
CEILING.localBytes += 2 * 1024;
// +3 KB, deliberate (2026-10-16, layouts extras: review velocity): no new script, no new tag. home-attention.js
// (deferred) adds the reviews-in-30-days count and the "Draft a review ask" sms: draft to the Needs-you chip
// (+~2.2 KB: reviewVelocity, reviewAskBody, the chip markup); numbers-data.js says whether the Google read
// answered (+~0.3 KB); review-engine.js exports its review link (+~0.1 KB). Field's wrap-up is in the lazy
// field.js. Measured 4850 of 4848 KB.
CEILING.localBytes += 3 * 1024;
// +5 KB, deliberate (2026-10-15, siding warranty by package, #2463 + its follow-up): no new script tag.
// The siding kind + package table in estimate-config.js and customer-estimate-rows.js (both deferred),
// the Package row in job-templates-ui.js, the signed-package lock and the certificate's signed view in
// doc-preflight.js. Main sat at 4823 of 4824 KB; this PR measures 4828, so the ceiling keeps ~1 KB of slack.
CEILING.localBytes += 5 * 1024;
// +6 KB, deliberate (2026-10-15, CRM layouts + Home + Record visit, Joe's phone pass): no new script, no new tag.
// layout-system.js (+~2 KB: the fallback-to-Classic path and its toast, the DOMContentLoaded boot), the recorder
// launcher (+~1.5 KB: Record bar only in Classic/Bento, the room it reserves, one label), today-home.js (+~1.3 KB:
// the big-day headline, the plain old-calls line) and standalone-compat.js (+~0.5 KB) are deferred code already on
// the page; pixel-mode.js shrank ~1.4 KB (no layout seam). The launcher also gained the "Recent visits" entry
// beside Record (+~1.5 KB, delegated, lazy-loads the recorder like Record). Measured 4834 KB on main + #2463
// (ceiling 4829 before this line); the ceiling keeps ~1 KB of slack. The layout files themselves are lazy and not counted here.
CEILING.localBytes += 6 * 1024;
// +1 KB, deliberate (2026-10-15, speed-to-lead missed-call reply, #2470): no new script, no new tag. notif-bell.js
// (deferred, already on the page) gains the "Text back" link for a missed call's prefilled sms: draft (+~0.7 KB:
// one shape-check regex, the smsHref field, the link markup). call-center-view.js is lazy and not counted here.
// Main sat at 4834 of 4835 KB; this PR measures 4835, so the ceiling keeps ~1 KB of slack.
CEILING.localBytes += 1 * 1024;
// +6 KB, deliberate (2026-10-15, CRM layouts audit fixes): no new script, no new tag. phone-share.js gains the one
// delegated "ok to text?" hold for <a href="sms:" data-ps-check> drafts (+~1.9 KB, D16); layout-system.js fails
// closed and retries when the settings read fails with no cache (+~2.4 KB, D14); dashboard-state.js loads the theme
// engine at boot when the phone prefers light (+~0.9 KB, D21). All deferred code already on the page. Main sat at
// 4836 of 4836 KB; this PR measures 4841, so the ceiling keeps ~1 KB of slack.
CEILING.localBytes += 6 * 1024;
// +2 KB, deliberate (2026-10-15, layouts N1 + N2: Next stop and Cash cards): no new script, no new tag. Both
// cards are lazy ScriptLoader bundles ('nextstop', 'cashcard'); what counts here is their registration in
// script-loader.js (+~1 KB of bundle lists and comments), today-home.js exposing its appointment rows and
// kicking the bundles (+~0.6 KB) and the Settings goal panel's markup lives in dashboard.html (html, not
// scripts). Main sat at 4842 of 4842 KB with the Next stop card; this PR measures 4843.
CEILING.localBytes += 2 * 1024;
// +3 KB, deliberate (2026-10-16, Revenue tile goal = the Cash card's rule): no new script, no new tag. widgets.js
// (deferred, already on the page) drops the assumed $50k goal and gains the "Set a goal" link to Settings >
// Profile plus the nbd:monthly-goal repaint (+~2.2 KB). Main sat at 4851 of 4851 KB; this PR measures 4853,
// so the ceiling keeps ~1 KB of slack.
CEILING.localBytes += 3 * 1024;
// +3 KB, deliberate (2026-10-16, warranty locks): no new script, no new tag. warranty-cert.js (deferred,
// lazy with the Docs view) reads the lead's estimate for the certificate's tier / package / job-type years
// (+~4 KB LF); customer-estimate-rows.js locks repairWarranty at signing (+~1 KB). Measured 4855 of 4854 KB,
// so the ceiling keeps ~2 KB of slack.
CEILING.localBytes += 3 * 1024;
// +1 local tag / +26 KB, deliberate (2026-10-19, bulk close stale leads): js/stale-leads-cleanup.js (deferred, flag
// bulkCloseStaleLeads, absent = off). No boot-time reads; with the flag off it only keeps the toolbar button hidden. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 26 * 1024;
// +1 local tag, deliberate (2026-10-19, Messaging Control Center): js/messaging-nav.js (deferred, ~1 KB, flag
// messagingControlCenter, absent = off). It only un-hides two menu entries for owner/admin; the view itself is the lazy
// 'messaging' ScriptLoader bundle. No boot-time reads. Own lines.
CEILING.localScripts += 1;
CEILING.localBytes += 2 * 1024;
// +1 local tag / +16 KB, deliberate (2026-10-19, Where customers came from): js/lead-source-fixer.js (deferred, flag
// leadSourceFixer, absent = off). No boot-time reads: invoices and spend load only when the modal opens. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 16 * 1024;
// +1 local tag / +20 KB, deliberate (2026-10-19, Reputation): js/reputation.js (deferred, flag reputationLoop, absent = off).
// No boot-time reads; with the flag off it only keeps the toolbar button hidden. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 20 * 1024;
// +1 local tag / +16 KB, deliberate (2026-10-19, speed to lead): js/speed-to-lead.js (deferred, flag speedToLead,
// absent = off). No boot-time reads; with the flag off it only keeps the toolbar button hidden. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 16 * 1024;
// +1 local tag / +16 KB, deliberate (2026-10-19, estimate follow-up board): js/estimate-follow-board.js (deferred, flag
// estimateFollowBoard, absent = off). No boot-time reads; with the flag off it only keeps the toolbar button hidden. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 16 * 1024;
// +1 local tag, deliberate (2026-10-26, CRM overlay keyboard): js/overlay-a11y.js (window.nbdOverlay, ~9 KB readable / ~3 KB
// shipped). Deferred, no boot-time reads: it adds one keydown listener and does nothing until a dialog calls attach(). The
// dialogs that call it open on a user action, but the call must exist by then, so it cannot ride a lazy bundle. Own line.
CEILING.localScripts += 1;
// +2 local tags / +25 KB, deliberate (2026-11-03, Follow-up board): js/follow-up-board-logic.js (~10 KB) and js/follow-up-board.js
// (~14 KB), both deferred, flag followUpBoard, absent = off. No boot-time reads; with the flag off the screen file only keeps the
// toolbar button hidden. Own line.
CEILING.localScripts += 2;
CEILING.localBytes += 25 * 1024;
// +2 local tags / +18 KB, deliberate (2026-11-04, Thumbtack Opportunities approval cards inside the Follow-up board): js/opp-approval-logic.js (~10 KB)
// and js/opp-approval.js (~8 KB), both deferred, flag thumbtackOpportunities (feature_flags, absent = off, dark). No boot-time reads or
// writes: with the flag off the module only answers '' to the board. Own line.
CEILING.localScripts += 2;
CEILING.localBytes += 18 * 1024;
// +1 local tag / +3 KB, deliberate (2026-11-06, boot CSS): js/late-css.js (~2.6 KB readable), deferred. It turns the 41 data-late-css
// preload links back into stylesheets after boot, which takes their ~1,700 rules out of every boot restyle. It must be on the page
// before the first tap or goTo(), so it cannot ride a lazy bundle. Own line.
CEILING.localScripts += 1;
CEILING.localBytes += 3 * 1024;

// ── SHIPPED BYTES (2026-10-16, deploy-time minify) ─────────────────────────
// Since the deploy minifies docs/pro with esbuild (scripts/minify-shipped.js:
// whitespace + syntax only, no renaming), the readable bytes above are not
// what a phone downloads. The BYTE gates now measure the minified bytes that
// ship: each local script is run through the same minifySource() the deploy
// uses. The readable-source numbers above (CEILING.blockingBytes /
// localBytes / templateBytes, and the += history) are still measured and
// printed so growth stays visible, but they no longer fail the test. Raise
// a SHIPPED ceiling below, in the same PR and with a reason, the same way.
//   measured 2026-10-16 on main e1433a7e (202 boot scripts):
//     local    4854 KB readable -> 2654 KB shipped (gzip 1557 -> 856 KB, brotli 1321 -> 743 KB)
//     blocking  175 KB readable ->   78 KB shipped
//     template  130 KB readable ->   69 KB shipped
// (keepNames' __name() calls cost ~150 KB raw of that; they are what keeps fn.name right.)
// Ceilings keep ~5% headroom over that, so steady growth still trips them.
// The script COUNT ceilings above are unchanged and still enforced.
// esbuild must be the pinned version: `node scripts/minify-shipped.js --install`.
// Without it the shipped gates fail under CI (process.env.CI) and are skipped
// with a warning on a laptop, where the readable gates are enforced instead.
// deliberate raise 2026-11-15 (one raise for the queued wave-1 PRs, Jo's merge plan): instead of each PR
// raising these lines (they collided), the open PRs that change shipped page bytes were trial-merged onto
// main aa25f45b5 together and measured once: #3046-#3049 #3051 #3053-#3057 #3059-#3064 #3067 #3076-#3079
// #3081 #3082 #3085 #3086 #3090 #3092 #3093 #3095 #3096 (#3094 skipped: a code conflict with #3062 in
// layouts/field.js; it adds 0 B). Shipped: dashboard blocking 87020 -> 87687 B (only #3061 safe-reload.js,
// +667 B), dashboard local 2631350 -> 2668932 B (+37582 B), customer local 1379419 -> 1398983 B (+19564 B).
// Each ceiling is the combined value rounded up to the next KB plus 2 KB. Each listed PR should drop its own
// per-PR raise on rebase.
const SHIPPED_CEILING = {
  blockingBytes: 88 * 1024,   // deliberate raise 2026-11-15 (85 -> 88 KB): the wave-1 single raise above; measured 87687 B combined (#3061's safe-reload.js is the only blocking growth). ALSO deliberate raise 2026-11-05 (84 -> 85 KB): script-loader.js gains the joined-bundle path (Phase 2b, #2850: joinedSteps + the pending gates + the per-file fallback) and the deploy's js/_bundle-map tag; that ~1 KB is what lets a lazy bundle arrive as one joined file instead of many. ALSO deliberate raise 2026-10-24 (82 -> 84 KB): demo-mode.js is the dashboard's first, synchronous script and now routes the sample account's tool pages (window.open + tracker remap, SANDBOX_TOOLS, insurance-topic hiding); measured 84093 B shipped
  localBytes: 2595 * 1024, // deliberate LOWERING 2026-12-14 (2625 -> 2595 KB; first written 2026-12-10 as 2623 -> 2595, main took 2625 in between with #3452): analytics-kpi.js left the boot path. It is the ScriptLoader 'analytics' bundle now and loads when the Analytics & Leaderboard view or the Dashboard view opens (measured on main 31627cae9: 2684653 -> 2645872 B shipped, 38781 B less). Sized as the measured 2645872 B plus about 11 KB, as a whole-KB ceiling: 2657280 B, which leaves 11408 B. Earlier: deliberate raise 2026-12-11 (2623 -> 2625 KB, PENDING Jo's OK, flagged in the PR): the Dec 10 live-test fixes touch boot-loaded files (sentry-init dedupe/cap, crm-pipeline loading gate, crm-portal-bridge drawer retry, customer-checklist closed state + lazy hook, the nosw GET probe); measured 2687311 B, 1359 B over. Everything bulky (send-confirm, customer-live-fixes) loads lazily. Earlier: deliberate raise 2026-12-03 (2622 -> 2623 KB, Jo OK in chat): tap a Today card on Home to open it in place; the boot-loaded today-home.js gains only the open/close state, the tap and Enter/Space listeners, the keyboard-button attributes and the lazy bundle registration (+891 B shipped; measured 2685438 B, 510 B over); the panel, its CSS and the next-step files load on the first tap. Earlier: deliberate raise 2026-12-03 (2620 -> 2622 KB, Jo OK in chat): the call next step in boot-loaded smart-followup.js (callStepOf + the action labels, so the board pill, the customer page panel and Home show what the last call said to do next; measured 2684401 B, 1521 B over). Earlier: deliberate raise 2026-11-25 (2619 -> 2620 KB, Joe OK in chat): the Quinn gate (roadmap step 8, #3246) in boot-loaded agent-inbox.js — the "Not checked by Quinn" badge and the one extra confirm before a send (about 0.5 KB shipped; main had 204 B of room; measured 2682194 B). Earlier: deliberate raise 2026-11-19 (2616 -> 2619 KB, Joe OK in chat): sub rate card, parseRates + rateLine in production-logic.js and the rates box in production.js (about 1.2 KB shipped; measured 2617 KB). Earlier: deliberate raise 2026-11-19 (2613 -> 2616 KB, Joe OK in chat): sub roster paste-a-list add, parseSubList in production-logic.js + the preview panel in production.js (about 2 KB shipped; main had 184 B of room; measured 2615 KB). Earlier: deliberate raise 2026-11-18 (2612 -> 2613 KB): nbd-doc-viewer.js opens the sign-link panel under flag docSignPanelV1 (about 0.5 KB shipped: the flag check and a lazy loader call; the panel, QR encoder and text check all load on first use; main sat on the ceiling). Earlier: deliberate raise 2026-11-18 (2611 -> 2612 KB): the clause set v1 paymentTerms defaults in boot-loaded company-profile.js (about 0.4 KB shipped; main sat on the ceiling; the clause files themselves load lazily with the docgen bundle). Earlier: deliberate raise 2026-11-17 (2609 -> 2611 KB): the Estimate Margin Floor setting, read and painted by the Company Settings form in dashboard-bootstrap.module.js (about 0.7 KB shipped; main sat on the ceiling). Earlier: deliberate raise 2026-11-15 (2570 -> 2609 KB): the wave-1 single raise above; measured 2668932 B (2606.4 KB) combined, +37582 B over main. Earlier: deliberate LOWERING 2026-11-08 evening (2748 -> 2570 KB): boot-weight batch 3 moved seven more boot files to first-use ScriptLoader bundles (measured 2741 -> 2563 KB shipped). The same ~7 KB of headroom as the first lowering, which still covers the two held drafts (#2994 ~0.5 KB, #3008 ~0.7 KB). Earlier: deliberate LOWERING 2026-11-08 (2864 -> 2748 KB): the six flag-gated toolbar features left the boot path (js/dark-features.js loads them lazily; measured 2858 -> 2741 KB). About 7 KB of headroom on purpose: enough for the two held drafts that were waiting on the budget (#2994 ~0.5 KB, #3008 ~0.7 KB) plus ordinary work, not enough to drift. Earlier: deliberate raise 2026-11-07 (2856 -> 2864 KB): NBD OS (#2989) adds the dark-layout flag gate, the lazy system-layer loader and the 'os' registry entry to boot-loaded layout-system.js (+5 KB readable) and NotifBell.items() to notif-bell.js (+1.7 KB); the system layer and the OS layout themselves load lazily behind osSystemLayer / osLayout (measured 2858 KB). Earlier: 2026-11-04 (2840 -> 2856 KB): Thumbtack Opportunities approval cards, opp-approval-logic.js + opp-approval.js, deferred, flag thumbtackOpportunities (measured 2848 KB). Earlier: 2026-11-03 (2820 -> 2840 KB) (2820 -> 2840 KB): Follow-up board, follow-up-board-logic.js + follow-up-board.js, deferred, flag followUpBoard (measured 2818 -> 2835 KB). Earlier: 2026-10-26 (2816 -> 2820 KB): overlay-a11y.js (the crm-5 dialog contract, deferred) plus the Home boot hold (#2760) measured 2817 KB when the two overnight PRs met; the earlier raises: 2026-10-25 (2790 -> 2798 KB): chibi.js wave 2 (jointed limbs, pose cross-fades, emotes), deferred; (2798 -> 2804 KB, later the same day): characters wave 11, the Roof Rep looks on the dashboard; (2804 -> 2816 KB, same day): character waves 12-17 (builds, gaze, pop-in, cold breath, eye colour, two poses) grew chibi.js from 47 to 56 KB and game-sprite.js by 0.4 KB, all deferred; measured 2804 of 2804 before the raise leaderboards (team-names.js avatars, the Leaderboard view and the widget), ~3 KB minified, all deferred
  templateBytes: 73 * 1024,
};
// +10 KB shipped local, deliberate (2026-12-15, #3484 duplicate customers + NBD-0181): the new
// customer-match-client.js (the one duplicate check Add Lead, CSV import and payment backfill ask before
// saving) plus Find duplicates' merge in dup-review.js, the server check in lead-dedup.js, the job label in
// crm-pipeline.js and Remove duplicate in invoice-pipeline.js. All deferred, so blockingBytes does not move.
// Measured 2588 -> 2598 KB shipped against main 76bcb35. Own line.
SHIPPED_CEILING.localBytes += 10 * 1024;
// +2 KB shipped local, deliberate (2026-12-18, Joe: "Raise both limits"): #3480 Quick Quote and the NBD-9417
// quote fixes (the O&P spread across rows in cents, junk-estimate filter) measured 2,668,776 B, 1,256 B over 2605 KB.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +2 KB more, deliberate (2026-12-19, Joe: "Raise them"): main grew 2,123 B after the raise above; #3480 merged
// with main measures 2,670,901 B, 1,333 B over 2607 KB.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +3 KB more, deliberate (2026-12-19, Joe: "Raise it 3 KB"): four more PRs merged to main (#3539, #3494, #3524,
// #3525) and #3480 measured 2,672,325 B, 709 B over 2609 KB; the extra 2 KB leaves room for the next merges.
SHIPPED_CEILING.localBytes += 3 * 1024;
// +3 KB shipped local, deliberate (2026-12-19, Joe OK in chat: "Raise it 3 KB"): the Stronger Summit pair
// #3495 (package order: boot-loaded tenant-rules.js / estimate-view.js / estimate-finalization.js) and #3532
// (claim timing: the lazy loader in boot-loaded claim-core.js). Measured with the pinned esbuild against main
// 44a1785e8: main 2666656 B, #3495 +1303 B, #3532 +801 B, #3519 +592 B, #3524 +85 B. Own line, so the #3480 raise
// merges beside it.
SHIPPED_CEILING.localBytes += 3 * 1024;
// +1 KB shipped local, deliberate (2026-12-20, Joe: "Raise dashboard 1,024 B, Customer 256 B"): the waiting sweep PRs each fit alone but
// not together. Main 2,675,976 B + #3506 +948 B + #3507 +330 B + #3510 +902 B = 2,678,156 B, 396 B over; the rest leaves room for the
// Upgrade-buttons-hidden-from-reps fix. Own line.
SHIPPED_CEILING.localBytes += 1 * 1024;
// +1 KB shipped local more, deliberate (2026-12-20, Joe: "Raise the limit"): after #3503, #3507, #3508, #3509, #3510, #3514
// and #3540 landed, the calendar fix (#3506, +948 B) measured 2,679,371 B, 587 B over the raise above. Own line.
SHIPPED_CEILING.localBytes += 1 * 1024;
// +256 B shipped local, deliberate (2026-12-20, Joe: "Raise both"): #3562 Warranty applies + Repair job type measured
// 2,679,818 B, 10 B over (main 2,679,371 B had 437 B of room). Own line.
SHIPPED_CEILING.localBytes += 256;
// +653 B shipped local, deliberate (2026-12-21, Joe: "Yes" to raising it by exactly what #3543 adds): template job pricing
// (#3543) adds the Template Job Pricing settings hooks in boot-loaded dashboard-bootstrap.module.js and the roof-package
// rows in customer-estimate-rows.js. Measured with the pinned esbuild: main 996bf0b70 2,679,851 B, #3543 2,680,504 B
// (+653 B, 440 B over). Own line.
SHIPPED_CEILING.localBytes += 653;
// +1691 B shipped local, deliberate (2026-12-21, Joe: "Raise for all", "Measure exactly"): #3576 SWP-007, neutral Company Profile defaults for
// other companies (dashboard-bootstrap.module.js) and Lincoln's item 1 (company-profile.js: a signed-in company with no legal name gets
// no NBD document defaults). Measured with the pinned esbuild: main de82378b5 2,680,504 B -> 2,682,195 B (+1,691 B). Own line.
SHIPPED_CEILING.localBytes += 1691;
// +168 B shipped local, deliberate (2026-12-25, Joe: "Raise for all" 2026-12-21, "Raise both" 2026-12-22 for sweep fixes): #3576, Lincoln's
// Dec 25 item 1 (documents of a company with no legal name print none of NBD's details; notPlatform read by every renderer).
// Measured with the pinned esbuild: main e2bb90909 2,699,957 B -> 2,701,943 B (+1,986 B, 168 B over the line above). Own line.
SHIPPED_CEILING.localBytes += 168;
// +1447 B shipped local, deliberate (2026-12-21, Joe: "Raise for all", "Measure exactly"): #3572 SWP-006, the Estimate Settings Save gate in dashboard-bootstrap.module.js.
// Measured with the pinned esbuild: main 2,679,851 B -> 2,681,298 B (+1447 B). Own line.
SHIPPED_CEILING.localBytes += 1447;
// +1 KB shipped local, deliberate (2026-12-21, Joe: "Raise it and add #3601"): #3605 keeps a lead with a signed
// document in the Deleted bin (the signed-document check in boot-loaded dashboard-bootstrap.module.js and its toast
// in crm-portal-bridge.js). Measured with the pinned esbuild: main b869d0b56 2,680,640 B, #3605 2,680,831 B (+191 B,
// 114 B over). The rest leaves room for the next sweep merges. Own line.
SHIPPED_CEILING.localBytes += 1 * 1024;
// +2 KB shipped local, deliberate (2026-12-21, Joe: "Raise them"): #3566 STOP line + email footer helpers in
// templates-library.js and portal-link-helpers.js, about 1 KB minified, with main at its ceiling. Own line.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +2 KB shipped local, deliberate (2026-12-20, Joe: "Raise it 2 KB"): #3554, Grok's Dec 20 CRM QA P1 fixes, grows boot-loaded
// dashboard files: ai.js (Ask Joe waits for the loaded pipeline), dashboard-ui.js (the typed-address merge) and the load
// banner's grace (about 2.2 KB readable, less shipped). Own line.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +2 KB shipped local, deliberate (2026-12-21, Joe: "Raise for all"): #3574 Call Center promise and label sheets
// (J-043). today-home.js, today-plan.js and tenant-account-ui.js grow; main 2,679,851 B -> 2,681,789 B (+1,938),
// 1,725 B over. call-settings.js rides the lazy bundles. Own line.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +9.5 KB shipped local, deliberate (2026-12-21, Joe: "Raise it"): J-041 #3564 adds the Funding / Work Type / Trades /
// Loss Cause fields (job-classification.js plus the crm-stages, stage-gate-sheet, crm-leads, ky-insurance-law and
// export changes). Measured with the pinned esbuild against main f82b511: main 2,680,615 B (102 B of room), #3564
// 2,690,229 B (+9,614 B), 9,512 B over. Own line.
SHIPPED_CEILING.localBytes += 9 * 1024 + 512;
// +2.75 KB shipped local, deliberate (2026-12-22, customer portal sweep, invoices): the message names the amount the pay link
// charges (deposit-rule.js chargeDueNow, moved here from the server), honest portal-link copy and the failed-bank-payment
// note (invoice-pipeline.js). 2,676 B over with the pinned esbuild. Own line.
SHIPPED_CEILING.localBytes += 2 * 1024 + 768;
// +6 KB shipped local, deliberate (2026-12-22, Joe: "Raise both"): the template sweep fixes (J-056, #3628 and its
// money and privacy half), measured 2,704,760 B against 2,699,060 B. Own line.
SHIPPED_CEILING.localBytes += 6 * 1024;
// +4.5 KB shipped local, deliberate (2026-12-22, customer portal sweep, a pay link for every unpaid invoice): the rule for
// "no working link", the plain-words refusal and the Send Invoice choice (invoice-pipeline.js). 2,706,081 B, 4,461 B over
// with the pinned esbuild. Own line.
SHIPPED_CEILING.localBytes += 4 * 1024 + 512;
// +0.25 KB dashboard, +0.75 KB customer page, deliberate (2026-12-22, customer portal sweep, documents): the Share button and
// its rule on generated documents (customer-documents.js, dashboard-actions.js). 56 B and 533 B over with the pinned esbuild. Own line.
SHIPPED_CEILING.localBytes += 256;
// +2.5 KB shipped local, deliberate (2026-12-29, Joe OK'd merging #3859): J-122 claim checkpoint. The two claim-date
// fields and the hold on the surfaces that log adjuster contact (crm-stages.js, claim-core.js, stage-gate-sheet.js); the
// supplement log and the Reports list load lazily. 2,386 B over with the pinned esbuild. Own line.
SHIPPED_CEILING.localBytes += 2 * 1024 + 512;
// +1 KB shipped local, deliberate (2026-12-26, flat-price estimates save): the save drops no field silently and never sends
// Firestore an undefined (dashboard-bootstrap.module.js), and the shared reader knows an estimate with no roof package
// (customer-estimate-rows.js). +870 B by a whitespace-only minify of base and branch. Own line.
SHIPPED_CEILING.localBytes += 1024;
// +1 KB shipped local, deliberate (2026-12-26, small CRM fixes): the job value question's own buttons and the pipeline name
// on a doubled stage (dashboard-bootstrap.module.js, standalone-compat.js). +0.8 KB by a whitespace-only minify. Own line.
SHIPPED_CEILING.localBytes += 1024 * 1;
// +4 KB shipped local, deliberate (2026-12-27, Joe: "Yes do both", to raising the limit by about 4 KB): #3755, the payment
// terms NBD's signed agreements state (deposit-rule.js) and a typed deposit on the invoice. 3,438 B over, pinned esbuild. Own line.
SHIPPED_CEILING.localBytes += 4 * 1024;
// +2 KB shipped local, deliberate (2026-12-27, needs Joe's OK with the merge): #3760, the customers saved on the device show
// first, and Edit waits for the server's copy (dashboard-bootstrap.module.js, crm-portal-bridge.js). 1,423 B over in CI. Own line.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +2 KB shipped, deliberate (2026-12-28, line item audit #3779; Joe's OK to merge it covers this): a paid job is not billed
// again (invoice-pipeline.js) and a new copy of an estimate is not hidden (customer-estimate-rows.js). Own line.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +6 KB shipped, deliberate (2026-12-28, needs Joe's OK with the merge): #3790, signed change orders on new invoices. The
// rule both the invoice and the statement read (customer-estimate-rows.js), its bill lines (invoice-pipeline.js) and the
// Catch up screen's "Signed by both". CI measured 5,333 B over. Own line.
SHIPPED_CEILING.localBytes += 6 * 1024;
// +1 KB shipped local, deliberate (2026-12-28, needs Joe's OK with the merge): #3778, a tab stuck behind another NBD Pro tab
// takes their shared connection over (nbd-auth.js, dashboard-bootstrap.module.js). 488 B over in CI. Own line.
SHIPPED_CEILING.localBytes += 1 * 1024;
// +3 KB dashboard, deliberate (2026-12-29, Joe's OK that day): #3824, the same rows plus their invoice lines in
// invoice-pipeline.js. CI measured 2,474 B over. Own line.
SHIPPED_CEILING.localBytes += 3 * 1024;
// +2 KB dashboard, deliberate (2026-12-31, Joe OK in chat 4:30 PM ET: "Raise both limits"): #3926, lead texts with the real company name
// (smart-followup.js, nbd-comms.js), and the drafts stacked behind it. CI measured 51 B to spare for #3926 before
// #3915 and #3946 merged and used it. Own line.
SHIPPED_CEILING.localBytes += 2 * 1024;
// +4 KB dashboard, deliberate (2026-12-29, Joe's OK that day): #3833, invoices show only the line numbers their quote
// showed (invoice-pipeline.js, the same rule the server uses). CI measured 3,459 B over. Own line.
SHIPPED_CEILING.localBytes += 4 * 1024;
// +0.75 KB shipped, deliberate (2026-12-28, Joe OK'd merging #3804): the last day of a quote and its link. The window itself
// (send-term.js) loads with the builder, not at boot. CI measured 266 B over. Own line.
SHIPPED_CEILING.localBytes += 768;
// +3 KB dashboard, deliberate (2026-12-31, Joe OK in chat 9:57 AM ET: "Yes, that's right"): #3972, no payment terms over $25,000 until the
// address is right (deposit-rule.js, invoice-pipeline.js). CI measured 838 B over, and #3926 merges ahead of it with
// about 1.7 KB of its own. Own line.
SHIPPED_CEILING.localBytes += 3 * 1024;
// +1 KB dashboard, deliberate (2026-12-31, Joe OK in chat 1:10 PM ET: "Raise it 1 KB"): #3980, sales tax to be confirmed on estimates over
// $25,000 with no clear state (deposit-rule.js, customer-estimate-rows.js, invoice-pipeline.js). About 0.5 KB after a trim, with
// #3926 merging ahead of it. Own line.
SHIPPED_CEILING.localBytes += 1024;

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

// Size with CR bytes dropped, so CRLF-checkout numbers equal CI's LF numbers.
function lfSize(file) {
  const b = fs.readFileSync(file);
  let n = 0;
  for (let i = 0; i < b.length; i++) if (b[i] !== 13) n++;
  return n;
}
// Minimal HTML tag tokenizer. Skips comments (even ones opened inside text), <!doctype>,
// raw-text bodies (script/style/textarea/title) and quoted attribute values, so a stray
// "<template>" or "<!--" inside an attribute or a JS string cannot desync the scan.
// Attributes land in a null-prototype map (first occurrence wins, names lower-cased).
function tokenizeTags(html) {
  const tags = [];
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) { const e = html.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    const c = html[lt + 1] || '';
    if (c === '!' || c === '?') { const e = html.indexOf('>', lt); i = e < 0 ? n : e + 1; continue; }
    if (!/[A-Za-z\/]/.test(c)) { i = lt + 1; continue; }
    let j = lt + 1;
    const closing = html[j] === '/';
    if (closing) j++;
    const ns = j;
    while (j < n && !/[\s\/>]/.test(html[j])) j++;
    const name = html.slice(ns, j).toLowerCase();
    const attrs = Object.create(null);
    while (j < n && html[j] !== '>') {
      if (/[\s\/]/.test(html[j])) { j++; continue; }
      const as = j;
      while (j < n && !/[\s=\/>]/.test(html[j])) j++;
      const an = html.slice(as, j).toLowerCase();
      while (j < n && /\s/.test(html[j])) j++;
      let val = '';
      if (html[j] === '=') {
        j++;
        while (j < n && /\s/.test(html[j])) j++;
        if (html[j] === '"' || html[j] === "'") {
          const q = html[j];
          const e = html.indexOf(q, j + 1);
          val = html.slice(j + 1, e < 0 ? n : e);
          j = e < 0 ? n : e + 1;
        } else {
          const vs = j;
          while (j < n && !/[\s>]/.test(html[j])) j++;
          val = html.slice(vs, j);
        }
      }
      if (an && !(an in attrs)) attrs[an] = val;
    }
    i = j + 1;
    tags.push({ name, closing, attrs, index: lt });
    if (!closing && /^(script|style|textarea|title)$/.test(name)) {
      const re = new RegExp('</' + name + '[\\s>/]', 'ig');
      re.lastIndex = i;
      const m = re.exec(html);
      i = m ? m.index : n;
    }
  }
  return tags;
}
// The deploy's own minifier (null when the pinned esbuild is not installed).
const MINIFY = require('../scripts/minify-shipped.js');
let ESBUILD = null, ESBUILD_ERR = '';
try { ESBUILD = MINIFY.loadEsbuild(); } catch (e) { ESBUILD_ERR = e.message; }
// Bytes the deploy actually serves for this file: minified when the deploy minifies it.
function shippedSize(file) {
  const rel = path.relative(path.join(__dirname, '..', 'docs'), file).replace(/\\/g, '/');
  const src = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  if (!MINIFY.shouldMinify(rel)) return Buffer.byteLength(src);
  return Buffer.byteLength(MINIFY.minifySource(ESBUILD, src, rel, false).code);
}
function measure(html, root) {
  const out = {
    htmlBytes: Buffer.byteLength(html.replace(/\r/g, '')), localScripts: 0, localBytes: 0, blockingScripts: 0, blockingBytes: 0,
    templateBlockingScripts: 0, templateBlockingBytes: 0, templateFiles: [], tplDepthAtEof: 0, strayTemplateClose: 0, missing: [],
    shippedLocalBytes: 0, shippedBlockingBytes: 0, shippedTemplateBytes: 0,
  };
  let tplDepth = 0;
  for (const t of tokenizeTags(html)) {
    if (t.name === 'template') {
      if (!t.closing) tplDepth++;
      else if (tplDepth > 0) tplDepth--;
      else out.strayTemplateClose++;
      continue;
    }
    if (t.name !== 'script' || t.closing) continue;
    const src = t.attrs.src;
    if (!src || /^(https?:)?\/\//i.test(src)) continue;
    const rel = src.split('?')[0];
    const file = path.join(root, rel.replace(/^\/pro\//, ''));
    if (!fs.existsSync(file)) { out.missing.push(src); continue; }
    const n = lfSize(file);
    const s = ESBUILD ? shippedSize(file) : 0;
    out.localScripts++; out.localBytes += n; out.shippedLocalBytes += s;
    const blocking = !('defer' in t.attrs) && !('async' in t.attrs) && String(t.attrs.type || '').toLowerCase() !== 'module';
    if (blocking && tplDepth > 0) { out.templateBlockingScripts++; out.templateBlockingBytes += n; out.shippedTemplateBytes += s; out.templateFiles.push(rel); }
    else if (blocking) { out.blockingScripts++; out.blockingBytes += n; out.shippedBlockingBytes += s; }
  }
  out.tplDepthAtEof = tplDepth;
  return out;
}
// +1 KB dashboard.html, deliberate (2026-12-20, Joe: "Add both" on #3562): the lead modal's Warranty applies
// checkbox and a Repair option in the three job-type selects (about 0.5 KB; main sat 15 B under 520 KB). Own line.
CEILING.htmlBytes += 1 * 1024;
console.log('\nDASHBOARD BOOT BUDGET');
const m = measure(fs.readFileSync(path.join(PRO, 'dashboard.html'), 'utf8'), PRO);
const kb = (n) => Math.round(n / 1024) + ' KB';
const spare = (got, ceil) => ' (' + (ceil - got) + ' B to spare)'; // whole KB hides which side of the line a page is on
// Readable-source byte gates: enforced only when the shipped gates cannot run (laptop without esbuild).
const SHIPPED_GATES = !!ESBUILD;
function srcBytes(name, got, ceil) {
  if (SHIPPED_GATES) console.log('  · readable ' + name + ': ' + kb(got) + ' (history ceiling ' + kb(ceil) + ', informational: the shipped gate below is enforced)');
  else ok('readable ' + name + ': ' + kb(got) + ' ≤ ' + kb(ceil), got <= ceil);
}
ok('every local script tag resolves to a file', m.missing.length === 0, m.missing.join(', '));
ok('blocking scripts: ' + m.blockingScripts + ' ≤ ' + CEILING.blockingScripts + ' (new code loads deferred or lazily)', m.blockingScripts <= CEILING.blockingScripts);
srcBytes('blocking bytes', m.blockingBytes, CEILING.blockingBytes);
console.log('  · template-deferred (not parser-blocking; hydrate with their view, ON BOOT for deep links like #/settings): ' + m.templateBlockingScripts + ' scripts, ' + kb(m.templateBlockingBytes));
ok('template-deferred scripts: ' + m.templateBlockingScripts + ' ≤ ' + CEILING.templateScripts, m.templateBlockingScripts <= CEILING.templateScripts);
srcBytes('template-deferred bytes', m.templateBlockingBytes, CEILING.templateBytes);
ok('<template> tags balance to depth 0 at EOF, no stray </template> (else every later script is misfiled)', m.tplDepthAtEof === 0 && m.strayTemplateClose === 0,
  'depth ' + m.tplDepthAtEof + ', stray closes ' + m.strayTemplateClose);
ok('template-deferred set is exactly the known set (a new template script is a conscious change)',
  JSON.stringify(m.templateFiles.slice().sort()) === JSON.stringify(KNOWN_TEMPLATE_SCRIPTS.slice().sort()),
  'got: ' + m.templateFiles.slice().sort().join(', '));
ok('local script tags: ' + m.localScripts + ' ≤ ' + CEILING.localScripts, m.localScripts <= CEILING.localScripts);
srcBytes('local script bytes', m.localBytes, CEILING.localBytes);
ok('dashboard.html: ' + kb(m.htmlBytes) + ' ≤ ' + kb(CEILING.htmlBytes), m.htmlBytes <= CEILING.htmlBytes);

console.log('\nSHIPPED (minified at deploy, scripts/minify-shipped.js)');
if (!SHIPPED_GATES) {
  const why = 'esbuild ' + MINIFY.ESBUILD_VERSION + ' not available' + (ESBUILD_ERR ? ' (' + ESBUILD_ERR + ')' : '') + ': run node scripts/minify-shipped.js --install';
  if (process.env.CI) ok('shipped-byte gates can run (pinned esbuild installed)', false, why);
  else console.log('  ! SKIPPED: ' + why + ' (the readable gates above were enforced instead)');
} else {
  ok('shipped blocking bytes: ' + kb(m.shippedBlockingBytes) + ' ≤ ' + kb(SHIPPED_CEILING.blockingBytes) + spare(m.shippedBlockingBytes, SHIPPED_CEILING.blockingBytes), m.shippedBlockingBytes <= SHIPPED_CEILING.blockingBytes);
  ok('shipped template-deferred bytes: ' + kb(m.shippedTemplateBytes) + ' ≤ ' + kb(SHIPPED_CEILING.templateBytes), m.shippedTemplateBytes <= SHIPPED_CEILING.templateBytes);
  ok('shipped local script bytes: ' + kb(m.shippedLocalBytes) + ' ≤ ' + kb(SHIPPED_CEILING.localBytes) + spare(m.shippedLocalBytes, SHIPPED_CEILING.localBytes), m.shippedLocalBytes <= SHIPPED_CEILING.localBytes);
  // Controls: the shipped measure really is the minified output, and minifying keeps what the CRM relies on.
  ok('control: shipped bytes are the minified bytes (well under the readable bytes)', m.shippedLocalBytes > 0 && m.shippedLocalBytes < m.localBytes * 0.8,
    kb(m.shippedLocalBytes) + ' vs ' + kb(m.localBytes));
  // A fixed probe (not a real file), evaluated after minifying: every .name the CRM can observe.
  const probe = "'use strict';\nfunction debounce(fn){ return fn.name; } // crm-leads.js keys timers on fn.name\n" +
    "const w = {};\nw.saveNote = function saveNote() {};\nconst a = function b() {};\nconst o = { x: function b() {} };\nclass Klass { m() { return Klass; } }\n" +
    "const PROBE = [debounce(function save() {}), w.saveNote.name, a.name, o.x.name, Klass.name, typeof debounce];\n";
  const WANT = 'save,saveNote,b,b,Klass,function';
  const run = (code) => { try { return new Function(code + '\nreturn PROBE.join();')(); } catch (e) { return String(e); } };
  const out = MINIFY.minifySource(ESBUILD, probe, 'pro/js/probe.js', false).code;
  ok('control: minified code keeps every function and class .name (keepNames) and the top-level names', run(out) === WANT, run(out) + ' :: ' + out);
  ok('control: no class static {} block in the output (a syntax error before Safari 16.4)', !/static\s*\{/.test(out), out);
  // The same probe without keepNames really loses names, so the check above can fail.
  const bare = ESBUILD.transformSync(probe, Object.assign({}, MINIFY.OPTIONS, { loader: 'js', keepNames: false })).code;
  ok('control: without keepNames esbuild drops names (the reason keepNames is on)', run(bare) !== WANT, run(bare));
}

// The customer page (2026-11-08): the same measure over docs/pro/customer.html, which had no gate at all while
// the dashboard's was tightened (measured 132 local tags, 1 blocking, 1503 KB shipped, 189 KB of HTML). Ceilings
// sit just above that so growth trips them; lower them in the PR that moves something off this page's boot.
// LOWERED the same day (boot-weight batch 4): the Job done hand-off, the supplement engine and the photo report
// builder load on first use; measured 129 local tags, 1362 KB shipped (2479 KB readable), 190 KB of HTML.
// LOWERED again (batch 4b): customer-jobs.js split (the Add job sheet loads on first use) and numbers-logic.js
// loads only for a card the Numbers panel shows; measured 128 local tags, 1340 KB shipped (2444 KB readable).
// RAISED 2026-11-09 by 1 KB (Jo: "Raise 1 KB, merge both" for the parked boot PRs, "Ship it" for #2981): the
// tenant stage emails (#2981) and the Q11 task call text put the page 222 B over 1346 KB; measured 1347 KB shipped.
// RAISED 2026-11-14 by 1 KB (Jo, via the conductor): the signed-price review warnings — the customer page's
// failed-share toast (#3052) and the unlocked-price viewer toast (#3055) — measured 1,379,547 B together. A
// per-PR raise: drop it on rebase once the conductor's single raise lands.
// deliberate raise 2026-11-15: the conductor's single raise for the queued wave-1 PRs (the same trial merge as
// SHIPPED_CEILING above, #3094 skipped). Shipped local 1379419 -> 1398983 B (1366.2 KB): 1348 -> 1369 KB. The
// readable local history ceiling was already exceeded on main (2516548 B vs 2455 KB) and measures 2548540 B
// (2488.8 KB) combined: 2455 -> 2491 KB. Rounded up to the next KB plus 2 KB. Each listed PR should drop its own
// per-PR raise on rebase.
// deliberate raise 2026-11-18 (attic acknowledgment, phase 3): attic-panel.js, attic-ack.js, attic-ack-text.js (lazy docgen group,
// dark behind docAtticAckV1) + the signature widget's tick controls: shipped local 1370 -> 1385 KB.
// deliberate raise 2026-12-11 (1385 -> 1387 KB, PENDING Jo's OK): the live-test fixes in boot-loaded sentry-init, customer-checklist, offline-manager.
// deliberate raise 2026-12-17 (Joe: "Raise to 197 KB"): customer.html htmlBytes 196 -> 197 KB. Main's lead-status
// work and Quick Quote (#3480) each fit alone; merged they measure 201,386 B, 682 B over 196 KB.
// deliberate raise 2026-12-20 (Joe: "Raise dashboard 1,024 B, Customer 256 B"): customer shipped local +256 B more (1,436,416 B). Main
// 1,435,459 B + the calendar fix (#3506) +288 B + the reschedule fix (#3507) +552 B = 1,436,299 B, 139 B over the 512 B raise below.
// deliberate raise 2026-12-20 (Joe: "Raise it by 512 bytes"): customer shipped local 1402 KB -> 1402 KB + 512 B (1,436,160 B). The
// lost-job check production-logic.js needs for the calendar fix (#3506) adds 288 B; main sat 189 B under the old limit, so it measured 99 B over.
// deliberate raise 2026-12-19 (Joe: "Yes to both"): customer shipped local 1399 -> 1402 KB. #3495, #3536 and #3544 merged
// to main and #3480 measured 1,433,324 B, 748 B over 1399 KB; the extra 2 KB leaves room for the next merges.
// deliberate raise 2026-12-19 (Joe: "Raise them"): customer shipped local 1395 -> 1399 KB; main grew after the 12-18 raise and
// #3480 merged with main measures 1,432,021 B, 3,541 B over 1395 KB.
// deliberate raise 2026-12-18 (Joe: "Raise both limits"): customer shipped local 1387 -> 1395 KB. #3480 Quick Quote and the
// NBD-9417 quote fixes measured 1,427,934 B, 7,646 B over 1387 KB.
const CUSTOMER_CEILING = { localScripts: 128, blockingScripts: 1, htmlBytes: 197 * 1024,
  localBytes: 2491 * 1024, blockingBytes: 29 * 1024, shippedLocalBytes: 1402 * 1024 + 768, shippedBlockingBytes: 16 * 1024 };
// +1 KB shipped, deliberate (2026-11-18, evidence and clause foundation): company-profile.js carries the three legal-entity
// defaults (entityName, dbaName, signerTitle), ~0.4 KB minified. No new tag; doc-send-checks.js rides the lazy docgen bundle. Own line.
// +3 KB shipped, deliberate (2026-12-20, Joe: "Merge both and raise the limit"): Grok's Dec 20 CRM QA fixes. #3553
// (+ New invoice on the customer page), #3554 (P1s: the typed-address merge, the company-day dates, the Edit Info
// discard guard, the attic gate button) and #3555 (draft estimate share guard) all grow boot-loaded customer page
// files; one raise for the three, landing with the first to merge. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 3 * 1024;
// +512 B shipped, deliberate (2026-12-20, Joe: "Raise both"): #3562 warranty gate, Warranty applies and Repair job type
// measured 1,436,675 B, 259 B over (main 1,436,299 B had 117 B of room). Own line.
CUSTOMER_CEILING.shippedLocalBytes += 512;
// +0.5 KB shipped, deliberate (2026-12-22, customer portal sweep, invoices): deposit-rule.js chargeDueNow and the
// "nothing is due yet" half of the overdue rule (ky-insurance-law.js). 419 B over with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 512;
// +512 B shipped, deliberate (2026-12-22, customer portal sweep, a pay link for every unpaid invoice): Open invoice on an
// unpaid row (customer-tasks-ui.js). 365 B over with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 512;
// +512 B customer.html, deliberate (2026-12-21, Joe: "Raise for all"): #3573 SWP-034/035, the tab-bar scroll cue and the
// phone Void spacing CSS, 202,108 B vs the 201,728 B ceiling (380 B over; main had 341 B of room). Own line.
CUSTOMER_CEILING.htmlBytes += 512;
// +681 B shipped, deliberate (2026-12-25, Joe: "Raise for all" 2026-12-21, "Raise both" 2026-12-22 for sweep fixes): #3576, Lincoln's Dec 25
// item 1 on the customer page (notPlatform in its renderers). Pinned esbuild: main e2bb90909 1,463,247 B -> 1,463,977 B (+730 B). Own line.
CUSTOMER_CEILING.shippedLocalBytes += 681;
// +7 B shipped, deliberate (2026-12-26, Joe: "Raise for all" 2026-12-21, "Raise both" 2026-12-22 for sweep fixes): #3576, Lincoln's Dec 26
// rows (the neutral secure-link sentence in customer-documents.js / doc-link-copy.js). Pinned esbuild: main 2f0db6728 1,466,551 B ->
// 1,468,336 B (+1,785 B; the line above and main's spare cover all but 7 B). Own line.
CUSTOMER_CEILING.shippedLocalBytes += 7;
// +738 B shipped, deliberate (2026-12-26, Joe: "Raise for all" 2026-12-21, "Raise both" 2026-12-22 for sweep fixes): #3576, Lincoln's Dec 26
// recheck-2 fixes 1-6 (no NBD Pledge, seal, prefix or name on an unnamed company's papers) plus main's own growth. Pinned esbuild:
// main e6b5bb29e 1,467,289 B (359 B spare) -> 1,469,074 B (+1,785 B; the two lines above and the spare cover all but 738 B). Own line.
CUSTOMER_CEILING.shippedLocalBytes += 738;
// +3 B shipped, deliberate (2026-12-26, same OKs as above): #3576 merged with main 9731ae00d, whose cache numbers moved again.
// Pinned esbuild: main 1,467,292 B (356 B spare) -> 1,469,077 B (+1,785 B, as before; the lines above cover all but 3 B). Own line.
CUSTOMER_CEILING.shippedLocalBytes += 3;
// +512 B shipped, deliberate (2026-12-21, Joe: "Yes to all three"): #3555, the share-link files on the customer page,
// about +844 B shipped with the pinned esbuild; main had 707 B of room. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 512;
// +2 KB shipped, deliberate (2026-12-21, Joe: "Raise them"): #3566 STOP line + email footer helpers
// (templates-library.js, portal-link-helpers.js, customer-gallery-share.js), about 1 KB minified. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 2 * 1024;
// +1.75 KB shipped, deliberate (2026-12-21, Joe: "Raise and merge all 3"): #3554, Grok's Dec 20 CRM QA P1 fixes, on the
// customer page (the company-day dates and the typed-address merge). Measured with the pinned esbuild against main
// 1,441,470 B: +1,613 B. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 1024 + 768;
// +8.25 KB shipped, deliberate (Joe: "Raise for all" 2026-12-21 for 6 KB, then "Raise and merge all 3" 2026-12-21 for
// 8.25 KB once later merges used the room): #3574 Call Center promise sheet (J-043). promise-logic.js and promise-ui.js
// load at boot here (new chips, due times, the when-chip row, draft text); +8,353 B with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 8 * 1024 + 256;
// +1 tag, deliberate (2026-12-20, J-041; Joe OK'd the raise 2026-12-21, "Raise it"): job-classification.js (deferred) carries
// the Funding / Work Type / Trades lists the customer page's stage-gate sheet now asks for. Own line.
CUSTOMER_CEILING.localScripts += 1;
// +10.25 KB shipped, deliberate (Joe: "Raise it" 2026-12-21 for 7.75 KB, "Yes to all three" for 9.5 KB, then "Raise and
// merge all 3" for 10.25 KB once later merges used the room): the same J-041 #3564 files on the customer page, +10,336 B
// shipped with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 10 * 1024 + 256;
// +0.5 KB customer page, deliberate (2026-12-22, customer portal sweep, questions on a quote): the thread names the quote a
// question is about, and says when the customer has no project page. 338 B over with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 512;
// +0.75 KB customer page, deliberate (2026-12-22, customer portal sweep, documents): see the dashboard line. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 768;
// +2 KB shipped, deliberate (2026-12-22, Joe: "Raise both"): the template sweep fixes (J-056, #3628 and its money
// and privacy half), measured 1,464,874 B against 1,463,296 B. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 2 * 1024;
// +2.75 KB shipped local, deliberate (2026-12-29, Joe OK'd merging #3859): J-122 claim checkpoint, the same files as
// the dashboard raise above. 2,566 B over with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 2 * 1024 + 768;
// +4 KB customer page, deliberate (2026-12-27, Joe: "Yes do both"): #3755, see the dashboard line. 3,774 B over. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 4 * 1024;
// +1.5 KB shipped, deliberate (2026-12-28, line item audit #3779; Joe's OK to merge it covers this): Call and Text buttons
// follow a phone edit (customer-edit-modal.js) and a new copy is not hidden (customer-estimate-rows.js). Own line.
CUSTOMER_CEILING.shippedLocalBytes += 1024 + 512;
// +2.5 KB shipped, deliberate (2026-12-28, needs Joe's OK with the merge): #3790, see the dashboard line. CI measured
// 2,241 B over. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 2 * 1024 + 512;
// +0.25 KB customer page, deliberate (2026-12-28, needs Joe's OK with the merge): #3803, one line in production.js that
// fetches js/sub-coverage.js where flag subCoverage is on. 74 B over with the pinned esbuild. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 256;
// +384 B customer page, deliberate (2026-12-29, needs Joe's OK with the merge): the crew photo link, one line in
// production.js that fetches js/crew-photo-link.js where flag crewPhotoLink is on, and the Crew tag on a photo tile.
// Not measured (no esbuild where it was written); lower it to what CI reports. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 384;
// +3 KB customer page, deliberate (2026-12-29, Joe's OK that day): #3824, add-ons on a package quote. customer-estimate-rows.js
// carries their rows on every customer paper. CI measured 2,064 B over. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 3 * 1024;
// +4 KB shipped, deliberate (2026-12-29, #3807): the customer page's claim-wording filter now also catches
// a matching argument (claim-wording-filter.js). CI measured 2,623 B
// over for the first version; Lincoln's stricter word list adds the rest. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 4 * 1024;
// +6 KB customer page, deliberate (2026-12-31, Joe OK in chat 4:30 PM ET: "Raise both limits"): #3926 (3.3 KB: the lien clock and lead
// texts), #3972, #3979 and #3980 (deposit-rule.js, customer-estimate-rows.js) and #3865 together. Own line.
CUSTOMER_CEILING.shippedLocalBytes += 6 * 1024;
// +1 KB customer page, deliberate (2026-12-28, Joe OK'd merging #3804): the last day of a quote and its link. 545 B over.
// Own line.
CUSTOMER_CEILING.shippedLocalBytes += 1024;
console.log('\nCUSTOMER PAGE BOOT BUDGET (docs/pro/customer.html)');
const cm = measure(fs.readFileSync(path.join(PRO, 'customer.html'), 'utf8'), PRO);
ok('customer: every local script tag resolves to a file', cm.missing.length === 0, cm.missing.join(', '));
ok('customer: <template> tags balance to depth 0 at EOF', cm.tplDepthAtEof === 0 && cm.strayTemplateClose === 0);
ok('customer: blocking scripts: ' + cm.blockingScripts + ' ≤ ' + CUSTOMER_CEILING.blockingScripts, cm.blockingScripts <= CUSTOMER_CEILING.blockingScripts);
ok('customer: local script tags: ' + cm.localScripts + ' ≤ ' + CUSTOMER_CEILING.localScripts, cm.localScripts <= CUSTOMER_CEILING.localScripts);
ok('customer: customer.html: ' + kb(cm.htmlBytes) + ' ≤ ' + kb(CUSTOMER_CEILING.htmlBytes), cm.htmlBytes <= CUSTOMER_CEILING.htmlBytes);
srcBytes('customer blocking bytes', cm.blockingBytes, CUSTOMER_CEILING.blockingBytes);
srcBytes('customer local script bytes', cm.localBytes, CUSTOMER_CEILING.localBytes);
if (SHIPPED_GATES) {
  ok('customer: shipped blocking bytes: ' + kb(cm.shippedBlockingBytes) + ' ≤ ' + kb(CUSTOMER_CEILING.shippedBlockingBytes), cm.shippedBlockingBytes <= CUSTOMER_CEILING.shippedBlockingBytes);
  ok('customer: shipped local script bytes: ' + kb(cm.shippedLocalBytes) + ' ≤ ' + kb(CUSTOMER_CEILING.shippedLocalBytes) + spare(cm.shippedLocalBytes, CUSTOMER_CEILING.shippedLocalBytes), cm.shippedLocalBytes <= CUSTOMER_CEILING.shippedLocalBytes);
}

// Positive controls: the counter must see what it claims to count.
const ctl = measure('<script src="js/a.js"></script><script defer src="js/a.js"></script><script type="module" src="js/a.js"></script><!-- <script src="js/a.js"></script> --><script src="https://x.test/b.js"></script>', path.join(__dirname));
ok('control: counts local tags, skips CDN + commented-out tags, splits blocking from deferred/module',
  ctl.blockingScripts === 0 && ctl.missing.length === 3 && ctl.localScripts === 0);
const real = measure('<script src="dashboard-boot-budget-2026-10-03.test.js"></script><script defer src="dashboard-boot-budget-2026-10-03.test.js"></script>', __dirname);
ok('control: a blocking tag and a deferred tag are told apart', real.localScripts === 2 && real.blockingScripts === 1);
const tplCtl = measure('<script src="dashboard-boot-budget-2026-10-03.test.js"></script><template id="a"><div><template><script src="dashboard-boot-budget-2026-10-03.test.js"></script></template><script src="dashboard-boot-budget-2026-10-03.test.js"></script></div></template><script src="dashboard-boot-budget-2026-10-03.test.js"></script>', __dirname);
ok('control: <template>-contained blocking tags (nested too) are not boot-blocking, but still count as local scripts; tags after the template block again',
  tplCtl.localScripts === 4 && tplCtl.blockingScripts === 2 && tplCtl.templateBlockingScripts === 2 && tplCtl.blockingBytes === tplCtl.templateBlockingBytes);
ok('control: the real page really has template-deferred scripts (the exclusion is exercised)', m.templateBlockingScripts >= 5);
// Tokenizer controls: each of these desynced the previous regex scan (or hid a tag from it).
const T = 'dashboard-boot-budget-2026-10-03.test.js';
const c1 = measure('<div title="<template>"></div><script src="' + T + '"></script>', __dirname);
ok('control: a "<template>" inside an attribute value does not swallow later scripts', c1.blockingScripts === 1 && c1.tplDepthAtEof === 0);
const c2 = measure('<script>var s = "<template>";</script><script src="' + T + '"></script>', __dirname);
ok('control: "<template>" inside an inline script body is ignored', c2.blockingScripts === 1 && c2.tplDepthAtEof === 0);
const c3 = measure('<script src="' + T + '" data-async-note="1" id="async-loader"></script><script src="' + T + '?mode=defer"></script>', __dirname);
ok('control: "async"/"defer" inside another attribute or the src query do not make a script non-blocking', c3.blockingScripts === 2);
const c4 = measure("<script src='" + T + "'></script><script src=" + T + "></script><script defer src=" + T + "></script><script async src='" + T + "'></script>", __dirname);
ok('control: single-quoted and unquoted src are seen; bare defer/async attributes still make them non-blocking',
  c4.localScripts === 4 && c4.blockingScripts === 2);
const c5 = measure('<div title="<!--"></div><script src="' + T + '"></script>', __dirname);
ok('control: "<!--" inside an attribute does not swallow later tags', c5.blockingScripts === 1);
const c6 = measure('<template><script src="' + T + '"></script>', __dirname);
ok('control: an unclosed <template> is detected (depth != 0 at EOF)', c6.tplDepthAtEof === 1);

// ── BOOT READS (2026-10-04) ────────────────────────────────────────────────
// Bytes are half the boot cost; Firestore reads are the other half. The boot
// read path is loadLeads + the post-auth tail it triggers (loadPins,
// loadZones). Every collection read there must be BOUNDED (limit(...)) — the
// one deliberate exception is that leads page through the WHOLE book (500 a
// page, the kanban must be complete), which carries limit(_PAGE) per page.
//   measured 2026-10-03 (before): 3 unbounded boot reads — photos (every doc
//     in scope, own + company), pins, zones;
//   measured 2026-10-04 (after):  0 — photos load per lead on demand
//     (js/photo-cache.js), pins capped to the newest PIN_CAP, zones to ZONE_CAP.
// The runtime twin is tests/e2e/boot-weight.spec.js "boot reads", which
// counts the queries the SDK actually starts. Ceiling: never grow.
console.log('\nDASHBOARD BOOT READS');
const UNBOUNDED_BOOT_READS_CEILING = 0;
function bootReadCalls(src) {
  const fnBody = (name, endMarker) => {
    const a = src.indexOf('async function ' + name + '(');
    if (a < 0) return '';
    const b = src.indexOf(endMarker, a);
    return src.slice(a, b < 0 ? a + 20000 : b);
  };
  const bodies = [
    fnBody('loadLeads', 'window._loadLeads = loadLeads'),
    fnBody('loadPins', 'async function _savePin'),
    fnBody('loadZones', 'window.loadZones = loadZones'),
  ].map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''));
  const calls = [];
  for (const body of bodies) {
    for (const m of body.matchAll(/getDocs\(\s*query\(\s*collection\(\s*db\s*,\s*'([\w-]+)'([^;]*)/g)) {
      calls.push({ coll: m[1], bounded: /\blimit\(/.test(m[2]) });
    }
  }
  return { found: bodies.every(Boolean), calls };
}
const br = bootReadCalls(fs.readFileSync(path.join(PRO, 'js', 'dashboard-bootstrap.module.js'), 'utf8'));
const unbounded = br.calls.filter((c) => !c.bounded);
ok('found loadLeads / loadPins / loadZones', br.found);
ok('boot read calls located (' + br.calls.length + ')', br.calls.length >= 3);
ok('unbounded boot reads: ' + unbounded.length + ' ≤ ' + UNBOUNDED_BOOT_READS_CEILING + ' (was 3: photos, pins, zones)',
  unbounded.length <= UNBOUNDED_BOOT_READS_CEILING, unbounded.map((c) => c.coll).join(', '));
ok('no photos read anywhere on the boot path', !br.calls.some((c) => c.coll === 'photos'));
const ctlReads = bootReadCalls("async function loadLeads() { await getDocs(query(collection(db,'photos'), s)); }\nwindow._loadLeads = loadLeads\nasync function loadPins() { getDocs(query(collection(db,'pins'), s, limit(5))); }\nasync function _savePin\nasync function loadZones() {}\nwindow.loadZones = loadZones");
ok('control: an unbounded read is counted, a limit()ed one is not', ctlReads.calls.length === 2 && ctlReads.calls.filter((c) => !c.bounded).length === 1);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
