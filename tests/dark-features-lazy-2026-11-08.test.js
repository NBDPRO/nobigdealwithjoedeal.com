/**
 * tests/dark-features-lazy-2026-11-08.test.js — the six flag-gated toolbar
 * features (stale-leads clean-up, lead-source fixer, speed to lead, reputation,
 * the estimate follow-up board and the Follow-ups board) load only when their
 * flag is on (boot-weight lane, 2026-11-08).
 *
 * Before: nine deferred <script> tags on every dashboard boot, about 100 KB
 * shipped, each polling its flag every minute. After: six ScriptLoader bundles
 * and js/dark-features.js, which loads a bundle the first time NBDFlags
 * reports its flag on. Pins:
 *   - the loader runs in a vm with fakes and loads exactly the enabled flags'
 *     bundles, once, on nbd:flags-loaded (and again for a flag turned on later);
 *   - with no ScriptLoader or no flags it does nothing and throws nothing;
 *   - the loader's flag → bundle map matches each feature file's own FLAG;
 *   - the bundles exist in the REAL script-loader.js with the load-bearing
 *     order (estimate board → logic → Follow-ups screen → Thumbtack cards);
 *   - dashboard.html carries the loader tag and none of the nine eager tags,
 *     while the hidden toolbar buttons and late stylesheets are unchanged.
 *
 * Run: node tests/dark-features-lazy-2026-11-08.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  -- ' + String(detail).slice(0, 300) : '')); }
}

const SRC = read('docs/pro/js/dark-features.js');
const FEATURES = {
  photoSoftMetal: ['softmetal', 'docs/pro/js/photo-soft-metal.js'], // 2026-12-29: soft metal and a hand-counted test square on a photo
  tapRoofLines: ['estimatekeep', 'docs/pro/js/estimate-keep.js'], // 2026-12-29: the estimate builder's files stay on the phone (Tap the roof)
  bulkCloseStaleLeads: ['staleleads', 'docs/pro/js/stale-leads-cleanup.js'],
  leadSourceFixer: ['leadsourcefixer', 'docs/pro/js/lead-source-fixer.js'],
  jobClips: ['jobclips', 'docs/pro/js/job-clips.js'], // 2026-12-29: walkthrough videos on a job's Photos tab
  speedToLead: ['speedtolead', 'docs/pro/js/speed-to-lead.js'],
  customerConversation: ['conversation', 'docs/pro/js/conversation-inbox.js'], // 2026-12-29: customers whose last message is from them
  reputationLoop: ['reputation', 'docs/pro/js/reputation.js'],
  callOutcomes: ['calloutcomes', 'docs/pro/js/call-outcomes.js'], // 2026-12-29: one tap on a call says how it went
  reportsPage: ['reportspage', 'docs/pro/js/reports-page.js'], // 2026-12-29: tabs over the Reports page, and saved views
  jobCommissions: ['commissions', 'docs/pro/js/commissions.js'], // 2026-12-29: commissions on an approved job profit sheet
  funnelExplain: ['funnelexplain', 'docs/pro/js/funnel-explain.js'], // 2026-12-29: step to step rates and Explain, on Reports
  estimateFollowBoard: ['estimatefollowboard', 'docs/pro/js/estimate-follow-board.js'],
  jobBoardMonth: ['jobboard30', 'docs/pro/js/job-board-30.js'], // 2026-12-29: the next 30 days of jobs in lanes, and the job card badges
  askJoeDocuments: ['askjoedocs', 'docs/pro/js/ask-joe-docs.js'], // 2026-12-29: the company's own documents Ask Joe can answer from
  reviewReplies: ['reviewreplies', 'docs/pro/js/review-replies.js'], // 2026-12-29: reply drafts and monthly counts on the Reputation screen
  materialOrderSteps: ['materialorders', 'docs/pro/js/material-orders.js'], // 2026-12-29: the materials badge on the board (orders, kits and deliveries on the customer page)
  followUpBoard: ['followupboard', 'docs/pro/js/follow-up-board.js'],
  // 2026-11-18: the materials list at the company's suppliers (live supplier pricing slice 7).
  yardSignCodes: ['signcodes', 'docs/pro/js/yard-sign-codes.js'], // 2026-12-29: a code and a printable QR per yard sign
  supplierPricing: ['supplierpricing', 'docs/pro/js/price-materials.js'], recordVisitTab: ['recordvisittab', 'docs/pro/js/visit-recorder-tab.js'], // recordVisitTab 2026-11-19: the phone Record visit tab
  shareToCrm: ['sharephotos', 'docs/pro/js/share-photos.js'], // 2026-12-29: photos shared from the gallery, and a folder of drone photos
  followUpGuard: ['followupguard', 'docs/pro/js/follow-up-guard.js'], // 2026-12-29: hold a follow-up when the customer answered or got this week's most
  dailyStreaks: ['dailystreak', 'docs/pro/js/daily-streak.js'], // 2026-12-29: work days in a row with every follow-up done on its day
  nearJobsList: ['nearjobs', 'docs/pro/js/near-jobs.js'], // 2026-12-17: Near my jobs (old leads and past customers near a job in production)
  weeklyStartUpdate: ['startupdate', 'docs/pro/js/weekly-start-update.js'], // 2026-12-28: a drafted note for each signed customer waiting to start
  apptReminders: ['apptreminders', 'docs/pro/js/appt-reminders.js'], // 2026-12-17: the Reminders due section of the Follow-up board
  qualifyLeads: ['qualifyleads', 'docs/pro/js/lead-qualify.js'], // 2026-12-21 (J-045): the four first-call questions and the lead sort
  rehashRecap: ['rehashrecap', 'docs/pro/js/unsold-rehash.js'], // 2026-12-17: Rehash and visit recap sections of the Follow-up board
  productLibraryQxo: ['productcatalog', 'docs/pro/js/product-catalog.js'], // 2026-12-26 (J-073): the browse and compare Product Library
  roofCheckPhotos: ['roofcheck', 'docs/pro/js/roof-check-photos.js'], // 2026-12-28: the photos a roof check needs, by slope and part
  jobPhotoLists: ['photolists', 'docs/pro/js/photo-lists-settings.js'], // 2026-12-29: six photo lists, and the company's own version of each
  guidedHouseWalk: ['housewalk', 'docs/pro/js/house-walk.js'], // 2026-12-29: a guided walk around the outside of the house
  quickProposal: ['quickproposal', 'docs/pro/js/quick-proposal.js'], // 2026-12-26 (J-075): what's wrong to the proposal in the customer's email
  tamkoRegistrations: ['tamko', 'docs/pro/js/tamko-load.js'], // 2026-12-28 (J-090): days left to register each TAMKO warranty, and the year's count
  supplierBillCheck: ['supplierbills', 'docs/pro/js/supplier-rebates.js'], // 2026-12-29: the company's own rebate list (the bill check is on the customer page)
  shingleColorCheck: ['shinglecheck', 'docs/pro/js/shingle-color-check.js'], // 2026-12-28: the shingle wrapper photo beside the ordered color
  serviceAreaAndWindows: ['servicearea', 'docs/pro/js/service-area.js'], // 2026-12-29: how far away an online lead is
  subCoverage: ['subcoverage', 'docs/pro/js/sub-coverage.js'], // 2026-12-28: where a sub's insurance falls short of what the company asks
  estimateRecord: ['estimaterecord', 'docs/pro/js/estimate-record.js'], // 2026-12-29: a signed estimate opens locked, and estimates keep a change log
  fasterPhotos: ['photofast', 'docs/pro/js/photo-fast.js'], // 2026-12-29: picks that stay, GPS pill, nearby job, picked photos sorted by place
  savedSignature: ['savedsignature', 'docs/pro/js/saved-signature.js'], // 2026-12-30: your own signature and initials in Settings, one tap to stamp a paper
};

// ── a window with a fake ScriptLoader and NBDFlags ──────────────────────────
function makeWindow(opts) {
  opts = opts || {};
  const listeners = {};
  const loads = [];
  const flags = Object.assign({}, opts.flags || {});
  const w = {
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatch(type) { (listeners[type] || []).forEach((fn) => fn({ type })); },
    loads, flags, listeners,
  };
  if (opts.loader !== false) {
    w.ScriptLoader = { loadBundle(name) { loads.push(name); if (opts.throwOn === name) throw new Error('boom'); return Promise.resolve(); } };
  }
  if (opts.noFlags !== true) {
    w.NBDFlags = { enabled: (n) => !!flags[n], isLoaded: () => !!opts.loaded };
  }
  return w;
}
function run(w) {
  const ctx = { window: w, console };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'dark-features.js' });
  return w;
}

console.log('\nDARK FEATURES: the loader');
{
  const w = run(makeWindow({ flags: { reputationLoop: true, speedToLead: true } }));
  ok('nothing is fetched before the flags arrive', w.loads.length === 0, w.loads);
  ok('it listens for nbd:flags-loaded', Array.isArray(w.listeners['nbd:flags-loaded']) && w.listeners['nbd:flags-loaded'].length === 1);
  w.dispatch('nbd:flags-loaded');
  ok('on nbd:flags-loaded only the enabled flags\' bundles load', w.loads.slice().sort().join() === 'reputation,speedtolead', w.loads);
  w.dispatch('nbd:flags-loaded');
  ok('a second flags load does not fetch them again', w.loads.length === 2, w.loads);
  w.flags.followUpBoard = true;
  w.dispatch('nbd:flags-loaded');
  ok('a flag turned on later loads its bundle on the next flags read', w.loads.slice(2).join() === 'followupboard', w.loads);
  ok('the API is exposed once, with the map', w.NBDDarkFeatures && w.NBDDarkFeatures.__sentinel === 'nbd-dark-features-v1' && typeof w.NBDDarkFeatures.sync === 'function' && Object.keys(w.NBDDarkFeatures.flags).length === Object.keys(FEATURES).length);
}
{
  const w = run(makeWindow({ flags: { bulkCloseStaleLeads: true }, loaded: true }));
  ok('flags already loaded when the file runs: it syncs at once', w.loads.join() === 'staleleads', w.loads);
}
{
  const w = run(makeWindow({ flags: {}, loaded: true }));
  w.dispatch('nbd:flags-loaded');
  ok('every flag off (the default): nothing loads', w.loads.length === 0, w.loads);
}
{
  let threw = false;
  try { const w = run(makeWindow({ loader: false, flags: { reputationLoop: true }, loaded: true })); w.dispatch('nbd:flags-loaded'); } catch (e) { threw = true; }
  ok('no ScriptLoader on the page: nothing happens and nothing throws', !threw);
  let threw2 = false;
  try { const w = run(makeWindow({ noFlags: true })); w.dispatch('nbd:flags-loaded'); ok('no NBDFlags: nothing loads', w.loads.length === 0); } catch (e) { threw2 = true; }
  ok('no NBDFlags on the page: nothing throws', !threw2);
}
{
  const w = run(makeWindow({ flags: { leadSourceFixer: true, reputationLoop: true }, throwOn: 'leadsourcefixer' }));
  w.dispatch('nbd:flags-loaded');
  ok('a loadBundle that throws does not stop the other bundles', w.loads.indexOf('reputation') >= 0, w.loads);
  w.dispatch('nbd:flags-loaded');
  ok('...and that bundle is retried on the next flags read', w.loads.filter((n) => n === 'leadsourcefixer').length === 2, w.loads);
}
{
  const w = run(makeWindow({ flags: { reputationLoop: true } }));
  run(w);
  w.dispatch('nbd:flags-loaded');
  ok('running the file twice registers one listener (sentinel)', w.listeners['nbd:flags-loaded'].length === 1 && w.loads.length === 1, w.loads);
}

console.log('\nDARK FEATURES: the map matches the feature files');
{
  const map = run(makeWindow({})).NBDDarkFeatures.flags;
  Object.keys(FEATURES).forEach((flag) => {
    const [bundle, file] = FEATURES[flag];
    const code = read(file);
    const m = /var FLAG = '([A-Za-z]+)'/.exec(code);
    ok(flag + ' → ' + bundle + ': the feature file gates on that flag', m && m[1] === flag && map[flag] === bundle, m && m[1]);
  });
  const opp = read('docs/pro/js/opp-approval.js');
  ok('the Thumbtack cards keep their own second flag (thumbtackOpportunities) inside the followupboard bundle', /var FLAG = 'thumbtackOpportunities'/.test(opp));
}

console.log('\nDARK FEATURES: the bundles registered on the real script-loader.js');
{
  const ctx = { window: { addEventListener() {} }, document: { querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}), head: { appendChild() {} }, baseURI: 'https://x.test/pro/' }, console, setTimeout, URL };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/js/script-loader.js'), ctx, { filename: 'script-loader.js' });
  const before = Object.keys(ctx.window.ScriptLoader.bundles).length;
  ok('control: script-loader.js itself does not carry the seven bundles (it is a blocking script at its byte ceiling)', !ctx.window.ScriptLoader.bundles.followupboard && !ctx.window.ScriptLoader.bundles.reputation);
  vm.runInContext(SRC, ctx, { filename: 'dark-features.js' });
  const B = ctx.window.ScriptLoader && ctx.window.ScriptLoader.bundles;
  ok('dark-features.js registers exactly one bundle per feature on the real ScriptLoader, like today-home.js registers promise', !!B && Object.keys(B).length === before + Object.keys(FEATURES).length);
  vm.runInContext(SRC, ctx, { filename: 'dark-features.js' });
  ok('running it again adds nothing (sentinel + registered-once guard)', Object.keys(B).length === before + Object.keys(FEATURES).length);
  const base = (s) => String(s).split('?')[0];
  Object.keys(FEATURES).forEach((flag) => {
    const [bundle, file] = FEATURES[flag];
    const list = (B && B[bundle]) || [];
    ok('bundle ' + bundle + ' holds ' + path.basename(file), list.map(base).indexOf('js/' + path.basename(file)) >= 0, list);
  });
  const fub = ((B && B.followupboard) || []).map(base);
  // 2026-12-17: the Touch cadence logic and section (flag leadCadence) join at the end of the bundle.
  const order = ['js/estimate-follow-board.js', 'js/follow-up-board-logic.js', 'js/follow-up-board.js', 'js/opp-approval-logic.js', 'js/opp-approval.js', 'js/lead-cadence-logic.js', 'js/lead-cadence.js'];
  ok('followupboard loads the estimate board, then the logic, then the screen, then the Thumbtack logic and cards, then the touch cadence logic and section, in that order', fub.join() === order.join(), fub);
  // 2026-12-29: conversation brings its own sheet, first, then the logic, then the inbox.
  const cv = (B.conversation || []).map(base);
  ok('conversation loads its sheet, then the logic, then the inbox', cv.join() === 'css/conversation.css,js/conversation-logic.js,js/conversation-inbox.js', cv);
  // 2026-12-26: productcatalog brings its own sheet, first, so a page with the flag off never fetches it.
  const pc = (B.productcatalog || []).map(base);
  ok('productcatalog loads its sheet, then the logic, then the screen', pc.join() === 'css/product-catalog.css,js/product-catalog-logic.js,js/product-catalog.js', pc);
  // 2026-12-26: supplierpricing brings the item pictures' own sheet, for the same reason.
  const sp = (B.supplierpricing || []).map(base);
  ok('supplierpricing loads the materials list, then the item pictures with their one sheet', sp.join() === 'js/price-materials.js,css/item-photos.css,js/item-photos.js,js/item-photos-bulk.js', sp);
  // 2026-12-28: tamko is one short loader (boot budget); it brings the sheet, then the roof lineup and the finished-job rule the screen reads.
  const now = { then(fn) { fn(); return now; } }; // a promise that settles at once, so this stays a plain test
  const lw = { loads: [], NBDFlags: { enabled: (n) => n === 'tamkoRegistrations' }, setTimeout() {}, Promise: { resolve: () => now } };
  lw.ScriptLoader = { load(src) { lw.loads.push(base(src)); return now; } };
  lw.window = lw;
  vm.runInNewContext(read('docs/pro/js/tamko-load.js'), lw);
  const tr = lw.loads;
  ok('tamko-load.js loads its sheet, the lineup, the finished-job rule, the logic, then the screen', tr.join() === 'css/tamko-registrations.css,js/roof-systems.js,js/job-closeout.js,js/tamko-registrations-logic.js,js/tamko-registrations.js', tr);
  const er = (B.estimaterecord || []).map(base);
  ok('estimaterecord loads its sheet, the change order reader, the rules, then the screen', er.join() === 'css/estimate-record.css,js/change-order-paper.js,js/estimate-record-logic.js,js/estimate-record.js', er);
  // A sheet a bundle brings is not also loaded by dashboard.html, so it is never fetched twice (2026-12-30; replaces a hand-kept list of names).
  const sheets = new Set(require('./lib/src-kit').parseTags(read('docs/pro/dashboard.html')).$$('link').map((l) => path.basename(String(l.attrs.href || l.attrs['data-href'] || '').split('?')[0])));
  ok('no bundle brings a sheet that dashboard.html already loads', sheets.size > 20 && Object.keys(FEATURES).every((f) => (B[FEATURES[f][0]] || []).every((s) => !/\.css/.test(s) || !sheets.has(path.basename(base(s))))));
}

console.log('\nDARK FEATURES: dashboard.html');
{
  const dash = read('docs/pro/dashboard.html');
  ok('the loader is a deferred external tag', /<script defer src="js\/dark-features\.js\?v=\d+"><\/script>/.test(dash));
  const eager = ['stale-leads-cleanup', 'lead-source-fixer', 'reputation', 'speed-to-lead', 'estimate-follow-board', 'follow-up-board-logic', 'follow-up-board', 'opp-approval-logic', 'opp-approval']
    .filter((n) => new RegExp('<script[^>]*src="js/' + n + '\\.js').test(dash));
  ok('none of the nine feature files is an eager tag any more', eager.length === 0, eager);
  ok('estimate-followups.js (the Home card the boards read) is still eager', /<script defer src="js\/estimate-followups\.js/.test(dash));
  const btns = ['staleLeadsBtn', 'leadSourceFixerBtn', 'speedToLeadBtn', 'estimateFollowBoardBtn', 'followUpBoardBtn', 'reputationBtn'];
  ok('the six toolbar buttons are still in the page, hidden by default', btns.every((id) => new RegExp('id="' + id + '"[^>]*\\bhidden\\b').test(dash)));
  const sheets = ['stale-leads-cleanup', 'lead-source-fixer', 'reputation', 'speed-to-lead', 'estimate-follow-board', 'follow-up-board'];
  ok('their stylesheets are still linked (late, media="print")', sheets.every((n) => new RegExp('media="print" data-late-css href="css/' + n + '\\.css').test(dash)));
  ok('the loader comes after the blocking script-loader.js (registration needs it); feature-flags.js may land either side, the listener waits', dash.indexOf('js/dark-features.js') > dash.indexOf('js/script-loader.js') && dash.indexOf('js/script-loader.js') > 0);
  ok('script-loader.js is untouched by this lane: no feature bundle inside the blocking file', !/followupboard|staleleads|leadsourcefixer|speedtolead|estimatefollowboard|supplierpricing/.test(read('docs/pro/js/script-loader.js')));
  const manifest = read('tests/ci-manifest.json');
  ok('this suite is in the node bucket', manifest.indexOf('"dark-features-lazy-2026-11-08.test.js"') >= 0);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
