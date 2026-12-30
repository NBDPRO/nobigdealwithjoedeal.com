/**
 * tests/claim-stalled-2026-12-17.test.js
 *
 * Game plan row 28 (Joe, 2026-12-17): reset stalled claims with separate
 * documents plus a summary. An insurance job's Claim Details card
 * (docs/pro/js/claim-core.js) gets an internal "Stalled claim" note, built by
 * docs/pro/js/claim-stalled.js, loaded on first use and only with the
 * client flag claimStalledCheck on:
 *   - open claim only (filed / adjuster scheduled / approved / supplementing;
 *     not paid out, denied, no claim, closed, lost or archived);
 *   - stalled = nothing moved for 14+ days, "moved" = the newest of claim
 *     workflow history, lead.claimTiming dates, carrier log entries, a claim
 *     status change, documents added to the lead;
 *   - the note says how many days, the last movement, and lists the reset
 *     packet (photo report, weather / storm date record, detailed estimate,
 *     product availability / repairability note, one-page summary) with
 *     jumps to the page's existing entries;
 *   - documentation only: nothing generated, drafted, sent or written.
 *
 * Synthetic data only. Run: node tests/claim-stalled-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const CORE_PATH = path.join(ROOT, 'docs', 'pro', 'js', 'claim-core.js');
const STALLED_PATH = path.join(ROOT, 'docs', 'pro', 'js', 'claim-stalled.js');
const CSS_PATH = path.join(ROOT, 'docs', 'pro', 'css', 'claim-stalled.css');
const BANNED = /\b(inspection|assessment|matching|licensed)\b/i;

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}
const tick = () => new Promise((r) => setImmediate(r));
const textOf = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function makeWorld(opts) {
  const o = opts || {};
  const els = {};
  const listeners = {};
  function el(id) {
    const e = { id: id || '', innerHTML: '', value: '', disabled: false, textContent: '', className: '', open: true,
      classList: { add() {}, remove() {} }, remove() { if (this.id) delete els[this.id]; },
      scrolled: 0, focused: 0,
      scrollIntoView() { this.scrolled++; }, focus() { this.focused++; } };
    // The card's header row is the first child: the note goes right after it.
    e.insertAdjacentHTML = function () {};
    Object.defineProperty(e, 'firstElementChild', { get() {
      return { insertAdjacentHTML: (pos, html) => {
        const i = e.innerHTML.indexOf('<div class="info-grid');
        e.innerHTML = i === -1 ? e.innerHTML + html : e.innerHTML.slice(0, i) + html + e.innerHTML.slice(i);
      } };
    } });
    e.querySelector = (sel) => {
      if (sel !== '[data-claim-stalled]' || e.innerHTML.indexOf('data-claim-stalled') === -1) return null;
      return { remove() { e.innerHTML = e.innerHTML.replace(/<div class="cst" data-claim-stalled[\s\S]*?<\/ul><\/div>/, ''); } };
    };
    return e;
  }
  const query = {};
  const document = {
    getElementById: (id) => els[id] || null,
    querySelector: (sel) => query[sel] || null,
    createElement: () => el(''),
    body: { appendChild: (e) => { if (e.id) els[e.id] = e; } },
    addEventListener: () => {}
  };
  const writes = [], toasts = [], calls = [], loads = [];
  const flags = Object.assign({}, o.flags || {});
  const window = {
    document,
    db: { name: 'db' },
    doc: (db, col, id) => ({ col, id }),
    updateDoc: async (ref, data) => { writes.push({ ref, data }); },
    showToast: (m, k) => toasts.push([k, m]),
    fetch: () => { calls.push('fetch'); return Promise.resolve(); },
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    dispatch: (ev) => (listeners[ev] || []).forEach((fn) => fn()),
    NBDFlags: { enabled: (n) => !!flags[n] },
    _customerId: 'lead_test_1',
    _companyProfile: { timeZone: 'America/New_York' }
  };
  if (o.today) window.__claimStalledToday = o.today; // test seam: a fixed "today"
  if (o.docs !== undefined) window._customerDocs = o.docs;
  const timers = [];
  const sandbox = { window, document, console, Date, Math, Number, String, Array, Object, JSON, isFinite, isNaN, Promise, Intl,
    setTimeout: (fn) => { timers.push(fn); return timers.length; } };
  const ctx = vm.createContext(sandbox);
  window.ScriptLoader = { load: (url) => {
    loads.push(url);
    if (/claim-stalled\.js/.test(url)) vm.runInContext(fs.readFileSync(STALLED_PATH, 'utf8'), ctx, { filename: 'claim-stalled.js' });
    return Promise.resolve();
  } };
  vm.runInContext(fs.readFileSync(CORE_PATH, 'utf8'), ctx, { filename: 'claim-core.js' });
  if (!o.coreOnly) vm.runInContext(fs.readFileSync(STALLED_PATH, 'utf8'), ctx, { filename: 'claim-stalled.js' });
  return { window, document, els, el, writes, toasts, calls, loads, flags, query, timers };
}

(async () => {
  const W = makeWorld({ today: '2026-12-17' });
  const S = W.window.ClaimStalled;
  const TODAY = '2026-12-17';
  const iso = (ymd) => ymd + 'T15:00:00.000Z';
  const ev = (lead, docs) => S.evaluate(lead, { today: TODAY, docs: docs || [], tz: 'America/New_York' });

  console.log('\n1. the 14-day rule');
  ok('the rule is 14 days', S.STALL_DAYS === 14);
  const filed = (extra) => Object.assign({ claimStatus: 'Claim Filed', stage: 'claim_filed' }, extra || {});
  let r = ev(filed({ claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-12-03') }] }));
  ok('exactly 14 days with nothing moving is stalled', r.stalled === true && r.days === 14, JSON.stringify(r));
  r = ev(filed({ claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-12-04') }] }));
  ok('13 days is not stalled', r.stalled === false && r.days === 13);
  r = ev(filed({ claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-10-01') }] }));
  ok('77 days is stalled and says 77', r.stalled === true && r.days === 77);
  r = ev(filed({}));
  ok('no dated movement at all: no note (it cannot say how long)', r.stalled === false && r.last === null && r.days === null);
  r = ev(filed({ carrierLog: [{ id: 'a', kind: 'submitted', date: '2027-01-05' }], claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-11-01') }] }));
  ok('a movement dated after today is ignored', r.stalled === true && r.last.ymd === '2026-11-01');
  r = ev(filed({ claimHistory: [{ stage: 'claim_filed', timestamp: '2026-12-03T04:30:00.000Z' }] }));
  ok('a moment is read as its company-time-zone day (Dec 3 04:30 UTC is Dec 2 in Ohio)', r.last.ymd === '2026-12-02' && r.days === 15);

  console.log('\n2. what counts as "moved"');
  const old = { claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-10-01') }] };
  r = ev(filed(Object.assign({}, old, { claimHistory: old.claimHistory.concat([{ stage: 'adjuster_visit', completedAt: { seconds: Date.parse(iso('2026-12-10')) / 1000 } }]) })));
  ok('claim workflow history (timestamp or a Firestore completedAt) moves it', r.stalled === false && r.last.source === 'workflow' && /Adjuster visit/.test(r.last.label));
  r = ev(filed(Object.assign({}, old, { claimTiming: { roofCheckDate: '2026-09-20', estimateDeliveredDate: '2026-12-12' } })));
  ok('a claim timing date moves it', r.stalled === false && r.last.source === 'timing' && /Estimate delivered/.test(r.last.label));
  r = ev(filed(Object.assign({}, old, { carrierLog: [{ id: 'cl_a', kind: 'carrier_response', date: '2026-12-11', outcome: '' }] })));
  ok('a carrier log entry moves it', r.stalled === false && r.last.source === 'carrier' && /carrier response/.test(r.last.label));
  r = ev(filed(Object.assign({}, old, { carrierLog: [{ id: 'x', kind: 'gossip', date: '2026-12-11' }, { id: 'y', kind: 'submitted', date: 'not a date' }] })));
  ok('a carrier log entry with an unknown kind or no real date does not count', r.stalled === true && r.last.source === 'workflow');
  r = ev(filed(Object.assign({}, old, { claimStatus: 'Supplementing', claimStatusChangedAtMs: Date.parse(iso('2026-12-09')) })));
  ok('a claim status change moves it', r.stalled === false && r.last.source === 'status' && /Supplementing/.test(r.last.label));
  r = ev(filed(old), [{ name: 'Gutter photos.pdf', date: new Date(iso('2026-12-15')) }]);
  ok('a document added to the lead moves it', r.stalled === false && r.last.source === 'document' && /Gutter photos\.pdf/.test(r.last.label));
  r = ev(filed(old), [{ name: 'Removed.pdf', date: new Date(iso('2026-12-15')), deleted: true }]);
  ok('a deleted document does not count', r.stalled === true);
  r = ev(filed(Object.assign({}, old, { claimTiming: { roofCheckDate: '2026-11-20' }, carrierLog: [{ id: 'a', kind: 'submitted', date: '2026-11-25' }] })),
    [{ name: 'Estimate.pdf', date: new Date(iso('2026-11-28')) }]);
  ok('the newest of all sources wins', r.last.source === 'document' && r.days === 19);
  const E = makeWorld({ coreOnly: true, today: TODAY });
  E.els.clmStatus = E.el('clmStatus'); E.els.clmStatus.value = 'Supplementing';
  E.window._currentLead = { claimStatus: 'Claim Filed' };
  await E.window.saveClaimEdits();
  ok('the claim editor stamps claimStatusChangedAtMs when the status changes',
    E.writes.length === 1 && E.writes[0].data.claimStatus === 'Supplementing' && typeof E.writes[0].data.claimStatusChangedAtMs === 'number');
  await E.window.saveClaimEdits();
  ok('saving again with the same status does not re-stamp it', E.writes.length === 2 && !('claimStatusChangedAtMs' in E.writes[1].data));

  console.log('\n3. the open-claim filter');
  const stale = { claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-09-01') }] };
  ['Claim Filed', 'Adjuster Scheduled', 'Approved', 'Supplementing'].forEach((s) => {
    ok('"' + s + '" is open and can be stalled', ev(Object.assign({ claimStatus: s }, stale)).stalled === true);
  });
  ['Paid Out', 'Denied', 'No Claim'].forEach((s) => {
    ok('"' + s + '" is not checked', ev(Object.assign({ claimStatus: s }, stale)).stalled === false);
  });
  ok('a status read from the workflow stage counts (no claimStatus, stage supplement_filed)',
    ev(Object.assign({ claimStage: 'supplement_filed' }, stale)).stalled === true);
  ok('a closed job is not checked', ev(Object.assign({ claimStatus: 'Approved', stage: 'closed' }, stale)).stalled === false);
  ok('a lost job is not checked', ev(Object.assign({ claimStatus: 'Approved', stage: 'lost' }, stale)).stalled === false
    && ev(Object.assign({ claimStatus: 'Approved', stageRole: 'lost', stage: 'x' }, stale)).stalled === false);
  ok('an archived or deleted lead is not checked',
    ev(Object.assign({ claimStatus: 'Approved', archived: true }, stale)).stalled === false && ev(Object.assign({ claimStatus: 'Approved', deleted: true }, stale)).stalled === false);

  console.log('\n4. the note and its reset packet');
  const docs = [
    { name: 'Roof Photo Report #12', source: 'photo_report', date: new Date(iso('2026-11-02')) },
    { name: 'Storm History Report (5-Yr)', docType: 'storm_history_report', date: new Date(iso('2026-11-03')) },
    { name: 'Proposal / Estimate', docType: 'proposal', date: new Date(iso('2026-11-01')) },
    { name: 'Proposal / Estimate', docType: 'proposal', date: new Date(iso('2026-11-04')) }
  ];
  r = ev(filed(stale), docs);
  ok('the packet has five lines in order', r.packet.map((p) => p.key).join(',') === 'photoReport,weather,estimate,product,summary');
  ok('lines with a matching document in Files say so, with the newest date',
    r.packet[0].onFile && r.packet[1].onFile && r.packet[2].onFile && r.packet[2].onFile.ymd === '2026-11-04');
  ok('lines with nothing on file say so', r.packet[3].onFile === null && r.packet[4].onFile === null);
  const prodDoc = S.packet([{ name: 'Shingle availability and repairability letter', date: '2026-12-01' }, { name: 'Claim reset summary', date: '2026-12-02' }]);
  ok('an availability / repairability note and a summary are recognised by name', prodDoc[3].onFile && prodDoc[4].onFile && prodDoc[4].onFile.ymd === '2026-12-02');
  const html = S.noteHtml(r);
  const txt = textOf(html);
  ok('the note says how many days', /Stalled claim · no movement in 43 days/.test(txt), txt);
  ok('the note says what the last movement was and when', /Last movement: Document added: Proposal \/ Estimate \(Wed, Nov 4\)/.test(txt), txt);
  ok('the note lists every packet line', ['Roof check photo report', 'Weather / storm date record', 'Detailed estimate',
    'Product availability / repairability note', 'One-page summary of what was sent and when'].every((s) => txt.indexOf(s) !== -1));
  ok('the note says separate documents plus a summary, and that nothing is generated or sent',
    /send each piece as its own document, then a one-page summary of what was sent and when/.test(txt) && /nothing here is generated or sent/.test(txt));
  ok('the note has no banned word', !BANNED.test(txt));
  const tags = parseTags(html).all;
  ok('the note has no inline style or on*= handler',
    tags.every((t) => !t.has('style') && Object.keys(t.attrs).every((k) => !/^on/i.test(k))));
  const acts = tags.filter((t) => t.attr('data-action')).map((t) => t.attr('data-action') + ':' + t.attr('data-arg'));
  ok('every link is a jump to the page\'s existing entry, nothing generates',
    acts.length === 5 && acts.every((a) => /^claimStalledGoTo:(photo|storm|estimate|files)$/.test(a)));
  ok('a document name is escaped', /&lt;b&gt;/.test(S.noteHtml(ev(filed(stale), [{ name: '<b>x</b> estimate', date: '2026-11-01' }]))));
  ok('no note when not stalled', S.noteHtml(ev(filed({ claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-12-16') }] }))) === '');

  console.log('\n5. jumping to an entry opens and makes nothing');
  const tile = W.el('tile'); const fold = W.el('docTemplatesFold'); fold.open = false;
  W.els.docTemplatesFold = fold;
  W.query['[data-doc-type="storm_history_report"]'] = tile;
  W.window.claimStalledGoTo('storm');
  ok('Go to Storm History Report opens the Documents fold and scrolls to the tile', fold.open === true && tile.scrolled === 1);
  const photoBtn = W.el('pr'); W.query['[data-action="openPhotoReportPicker"]'] = photoBtn;
  W.window.claimStalledGoTo('photo');
  ok('Go to Photo Report scrolls to the button without opening the picker', photoBtn.scrolled === 1);
  W.window.claimStalledGoTo('estimate');
  ok('a missing section shows an info toast', W.toasts.some((t) => t[0] === 'info'));
  ok('no write, no fetch', W.writes.length === 0 && W.calls.length === 0);

  console.log('\n6. dark behind claimStalledCheck, lazy from the card');
  const staleLead = filed(stale);
  const off = makeWorld({ coreOnly: true, today: TODAY, docs: [] });
  off.els.insurancePanel = off.el('insurancePanel');
  off.window._currentLead = staleLead;
  off.window.ClaimPanel.render('insurancePanel', staleLead);
  for (let i = 0; i < 5; i++) await tick();
  ok('flag off: claim-stalled.js is never fetched and no note shows',
    !off.loads.some((u) => /claim-stalled/.test(u)) && !off.window.ClaimStalled && !/data-claim-stalled/.test(off.els.insurancePanel.innerHTML));
  off.flags.claimStalledCheck = true;
  off.window.dispatch('nbd:flags-loaded');
  for (let i = 0; i < 5; i++) await tick();
  ok('the flag turned on later: the next flags read loads it and paints the note',
    off.loads.filter((u) => u === '/pro/js/claim-stalled.js?v=1').length === 1 && /data-claim-stalled/.test(off.els.insurancePanel.innerHTML));
  ok('the stylesheet loads with it, through ScriptLoader', off.loads.indexOf('/pro/css/claim-stalled.css?v=1') !== -1);
  ok('the note sits under the card header, above the facts grid',
    off.els.insurancePanel.innerHTML.indexOf('data-claim-stalled') < off.els.insurancePanel.innerHTML.indexOf('info-grid')
    && off.els.insurancePanel.innerHTML.indexOf('Insurance Claim Details') < off.els.insurancePanel.innerHTML.indexOf('data-claim-stalled'));
  off.window.ClaimPanel.render('insurancePanel', staleLead);
  off.window.ClaimPanel.render('insurancePanel', staleLead);
  for (let i = 0; i < 5; i++) await tick();
  ok('repainting shows one note and does not fetch again',
    (off.els.insurancePanel.innerHTML.match(/data-claim-stalled/g) || []).length === 1 && off.loads.filter((u) => /claim-stalled\.js/.test(u)).length === 1);
  const fresh = filed({ claimHistory: [{ stage: 'claim_filed', timestamp: iso('2026-12-16') }] });
  off.window._currentLead = fresh;
  off.window.ClaimPanel.render('insurancePanel', fresh);
  for (let i = 0; i < 5; i++) await tick();
  ok('once the claim moves, the note goes away', !/data-claim-stalled/.test(off.els.insurancePanel.innerHTML));

  const phone = makeWorld({ coreOnly: true, today: TODAY, docs: [], flags: { claimStalledCheck: true } });
  phone.els.mJdInsurancePanel = phone.el('mJdInsurancePanel');
  phone.window.ClaimPanel.render('mJdInsurancePanel', staleLead);
  for (let i = 0; i < 5; i++) await tick();
  ok('the dashboard phone copy (no Files list there) gets no note and fetches nothing',
    !phone.loads.some((u) => /claim-stalled/.test(u)) && !/data-claim-stalled/.test(phone.els.mJdInsurancePanel.innerHTML));

  const wait = makeWorld({ coreOnly: true, today: TODAY, flags: { claimStalledCheck: true } });
  wait.els.insurancePanel = wait.el('insurancePanel');
  wait.window._currentLead = staleLead;
  wait.window.ClaimPanel.render('insurancePanel', staleLead);
  for (let i = 0; i < 5; i++) await tick();
  ok('before the Files list loads, it waits instead of deciding', !/data-claim-stalled/.test(wait.els.insurancePanel.innerHTML) && wait.timers.length === 1);
  wait.window._customerDocs = [{ name: 'Estimate.pdf', date: new Date(iso('2026-12-15')) }];
  wait.timers.shift()();
  ok('then decides with the documents (a recent one: not stalled)', !/data-claim-stalled/.test(wait.els.insurancePanel.innerHTML) && wait.timers.length === 0);

  console.log('\n7. wiring and scope');
  const pageScripts = (file) => parseTags(fs.readFileSync(path.join(ROOT, 'docs', 'pro', file), 'utf8')).$$('script').map((t) => t.attr('src') || '');
  const pageLinks = (file) => parseTags(fs.readFileSync(path.join(ROOT, 'docs', 'pro', file), 'utf8')).$$('link').map((t) => t.attr('href') || '');
  ok('no page loads claim-stalled.js or its CSS at boot',
    ['customer.html', 'dashboard.html'].every((f) => pageScripts(f).concat(pageLinks(f)).every((u) => u.indexOf('claim-stalled') === -1)));
  ok('both pages load the bumped claim-core.js',
    ['customer.html', 'dashboard.html'].every((f) => pageScripts(f).indexOf('js/claim-core.js?v=10') !== -1));
  ok('the stylesheet exists and uses the design-system warn token', fs.existsSync(CSS_PATH) && /--ui-warn-text/.test(fs.readFileSync(CSS_PATH, 'utf8')));
  const mod = fs.readFileSync(STALLED_PATH, 'utf8');
  ok('no send, mail, text, draft or write path in the module',
    !/sendSms|sendEmail|mailto:|sms:|fileLeadTextDraft|httpsCallable|updateDoc|setDoc|addDoc|generateCustomerDoc/.test(mod));
  const custFacing = ['portal.js', 'document-generator.js', 'document-generator-templates.js'].map((f) => path.join(ROOT, 'docs', 'pro', 'js', f))
    .concat([path.join(ROOT, 'functions', 'render-pdf.js')]).filter((p) => fs.existsSync(p));
  ok('no customer-facing file reads the stalled note or the status stamp',
    custFacing.every((p) => !/ClaimStalled|claimStatusChangedAtMs/.test(fs.readFileSync(p, 'utf8'))));
  ok('the flag is a client flag, not a server flag',
    !/claimStalledCheck/.test(fs.readFileSync(path.join(ROOT, 'functions', 'flags-registry.js'), 'utf8')));
  ok('the status-change write shape is registered for the rules budget suite',
    /claim-core\.js saveClaimEdits \(stamp when the status changes\)/.test(fs.readFileSync(path.join(ROOT, 'tests', 'lib', 'lead-update-world.js'), 'utf8')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failed:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
