/**
 * tests/estimate-builder-p4a-2026-12-14.test.js — J-021 P4 part A, from the
 * Dec 14 live quote test on CRM record NBD-9417.
 *
 *   A. Job Templates from the customer page: the dashboard deep link waits
 *      for the customer to be loaded before it opens the picker, and the
 *      picker says who the quote is for.
 *   B. Estimate from the customer page: the header's Estimate action opens
 *      Quick Quote; the full builder opened from a customer (?lead=) waits
 *      for the customer, so it opens prefilled and linked.
 *   C. The V2 builder (real engines, vm sandbox): custom text lines at a flat
 *      price, optional add-ons kept out of the total, overhead & profit and
 *      sales tax opt-in (off for a new custom estimate, unchanged otherwise),
 *      saved and reopened; a draft restores only for the same customer and
 *      the same estimate.
 *   D. The step layer: the header (Full editor toggle) stays above the
 *      Jump to sheet.
 *
 * Zero deps. Run: node tests/estimate-builder-p4a-2026-12-14.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); }
}
function section(t) { console.log('\n' + t); }
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));

const K = require('./lib/src-kit');
const BOOT = read('docs/pro/js/dashboard-bootstrap.module.js');
const CUSTOMER_PAGE = K.parseTags(read('docs/pro/customer.html'));

// The dashboard's ?query deep-link chain, run for real: from `const urlParams` to the
// ?tasks= branch (closed off), with the real leadDeepLinkId and stubs for the rest.
const DL_START = BOOT.indexOf('const urlParams = new URLSearchParams(window.location.search);');
const DL_END = BOOT.indexOf('} else if (tasksId) {', DL_START);
const DEEP_LINKS = DL_START >= 0 && DL_END > DL_START ? BOOT.slice(DL_START, DL_END) + '}\n' : '';
const LEAD_DEEP_LINK_ID = K.sliceFn(BOOT, 'leadDeepLinkId', { unique: true }) || '';
function runDeepLink(search) {
  const log = [];
  let release = null;
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const ctx = K.loadInVm(['deep-links'], {
    console: { log() {}, warn() {}, error() {} }, URLSearchParams,
    location: { search, hash: '' }, history: { replaceState() {} },
    setTimeout: (f) => { f(); return 0; },   // the 500 ms start delay fires at once; the wait is the gate below
    _whenLeadReady: (id) => { log.push('wait ' + id); return new Promise((r) => { release = () => { log.push('ready ' + id); r(true); }; }); },
    goTo: (v) => log.push('goTo ' + v), showToast() {}, loadEstimates: async () => {}, viewEstimate: (id) => log.push('view ' + id),
    getDoc: async () => ({ exists: () => false }), doc: () => ({}), db: {}, editLead() {}, startNewEstimate: () => log.push('legacy'),
    userActedSince: () => () => false, document: { getElementById: () => null },
    openJobTemplatesForLead: (id) => log.push('templates ' + id),
    openEstimateV2Builder: (o) => log.push('builder ' + JSON.stringify(o)),
  }, { src: { 'deep-links': LEAD_DEEP_LINK_ID + '\n(function () {\n' + DEEP_LINKS + '\n})();' } });
  return { ctx, log, flush, release: async () => { if (release) release(); await flush(); } };
}

(async () => {
  // ════════════════════════════════════════════════════════════════════
  section('A/B. dashboard deep links wait for the customer');
  // ════════════════════════════════════════════════════════════════════
  const fnM = K.sliceFn(BOOT, '_whenLeadReady', { unique: true });
  ok('dashboard-bootstrap defines _whenLeadReady(id, maxMs)', !!fnM);
  ok('control: the deep-link chain and leadDeepLinkId are found', DEEP_LINKS.length > 2000 && LEAD_DEEP_LINK_ID.length > 50, { dl: DEEP_LINKS.length, ld: LEAD_DEEP_LINK_ID.length });
  {
    const r = runDeepLink('?templates=1&lead=L9');
    await r.flush();
    const before = r.log.slice();
    await r.release();
    ok('templates branch waits for the lead before openJobTemplatesForLead',
      before.join() === 'wait L9' && r.log.join() === 'wait L9,ready L9,goTo crm,templates L9', { before, after: r.log });
  }
  {
    const r = runDeepLink('?lead=L9');
    await r.flush();
    const before = r.log.slice();
    await r.release();
    ok('new-estimate branch waits for the lead before opening the builder with { leadId }',
      before.indexOf('wait L9') !== -1 && !before.some((l) => /^builder/.test(l))
      && r.log[r.log.length - 1] === 'builder {"leadId":"L9"}' && r.log.indexOf('ready L9') < r.log.length - 1, { before, after: r.log });
    const e = runDeepLink('?est=E1');
    await e.flush();
    ok('…a bare ?est= reopens that estimate with no lead wait', e.log.indexOf('view E1') !== -1 && !e.log.some((l) => /^wait/.test(l)), e.log);
  }
  if (fnM) {
    const box = { window: { _leads: [], _leadsLoaded: false }, setTimeout, Date, Promise };
    vm.createContext(box);
    vm.runInContext(fnM + '\nthis._whenLeadReady = _whenLeadReady;', box);
    const W = box.window;
    let t0 = Date.now();
    const p1 = box._whenLeadReady('L9', 3000);
    setTimeout(() => { W._leads = [{ id: 'L9' }]; }, 200);
    const r1 = await p1;
    ok('resolves true once the lead shows up in window._leads', r1 === true && Date.now() - t0 < 1500, Date.now() - t0);
    W._leads = []; W._leadsLoaded = true;
    t0 = Date.now();
    const r2 = await box._whenLeadReady('L404', 3000);
    ok('resolves false at once when the leads finished loading without it', r2 === false && Date.now() - t0 < 400, Date.now() - t0);
    W._leadsLoaded = false;
    t0 = Date.now();
    const r3 = await box._whenLeadReady('L404', 300);
    ok('gives up after maxMs (never hangs the deep link)', r3 === false && Date.now() - t0 >= 280 && Date.now() - t0 < 1200, Date.now() - t0);
  }

  section('B. the customer header Estimate action opens Quick Quote');
  const roofRow = CUSTOMER_PAGE.byId('roofActionRow');
  const estBtns = roofRow ? roofRow.$$('button[data-roof=estimate]') : [];
  const estAction = estBtns.length === 1 ? estBtns[0].attrs['data-action'] : null;
  ok('the roof-day Estimate button calls openQuickQuote', estAction === 'openQuickQuote', estBtns.map((b) => b.attrs));
  ok('…and no longer leaves for the dashboard builder', estBtns.length === 1 && !Object.values(estBtns[0].attrs).some((v) => /_openInDashboardEstimate/.test(String(v))));
  const buildBtns = CUSTOMER_PAGE.$$('.est-head-actions button[data-action=_openInDashboardEstimate]').filter((b) => /Build Estimate/.test(b.text));
  ok('Build Estimate in the Estimates panel still opens the full builder', buildBtns.length === 1, buildBtns.length);

  // ════════════════════════════════════════════════════════════════════
  section('A. the templates picker says who the quote is for');
  // ════════════════════════════════════════════════════════════════════
  {
    const ids = {};
    const listeners = {};
    function el(tag) {
      const classes = new Set();
      return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
        classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
        appendChild(ch) { if (ch && ch.id) ids[ch.id] = ch; return ch; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
        querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {} };
    }
    const KNOWN = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal', 'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard'];
    const document = { head: el('head'), body: el('body'), createElement: el,
      getElementById(id) { if (ids[id]) return ids[id]; if (KNOWN.indexOf(id) === -1) return null; const e = el('div'); e.id = id; ids[id] = e; return e; },
      querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }, removeEventListener() {} };
    const store = {};
    const localStorage = { getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
    const win = { localStorage, document };
    win.window = win;
    const sb = { window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
      setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test' } };
    vm.createContext(sb);
    ['docs/pro/js/estimate-config.js', 'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js', 'docs/pro/js/estimate-labor-catalog.js',
      'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
      'docs/pro/js/job-templates-data.js', 'docs/pro/js/job-templates.js', 'docs/pro/js/customer-estimate-rows.js', 'docs/pro/js/job-templates-ui.js']
      .forEach((f) => vm.runInContext(read(f), sb, { filename: path.basename(f) }));
    const UI = win.JobTemplatesUI;
    win._leads = [{ id: 'NBD-9417', firstName: 'Pat <b>', lastName: 'Lee' }];
    UI.openPicker({ leadId: 'NBD-9417' });
    const lbl = ids.jtStepLbl ? ids.jtStepLbl.innerHTML : '';
    ok('openPicker({ leadId }) names the customer in the picker header', /For Pat &lt;b&gt; Lee/.test(lbl), lbl);
    ok('…escaped (no raw markup from the record)', !/Pat <b>/.test(lbl));
    ok('…and keeps the step trail', /Pick/.test(lbl) && /Configure/.test(lbl));
    UI.closeModal();
    UI.openPicker({});
    ok('a plain open (no customer) shows no "For" line', !/For /.test(ids.jtStepLbl.innerHTML), ids.jtStepLbl.innerHTML);
    UI.closeModal();
    win._leads = [];
    UI.openPicker({ leadId: 'NOT-LOADED' });
    ok('a customer not loaded yet shows no "For" line (and no crash)', !/For /.test(ids.jtStepLbl.innerHTML), ids.jtStepLbl.innerHTML);
    UI.closeModal();
  }

  // ════════════════════════════════════════════════════════════════════
  section('C. the V2 builder: custom lines, optional add-ons, O&P and tax opt-in, drafts');
  // ════════════════════════════════════════════════════════════════════
  const byId = {};
  function vel(tag) {
    const classes = new Set();
    return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, disabled: false, hidden: false,
      firstChild: null, checked: false, parentNode: null, options: [], children: [],
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
      appendChild(ch) { this.children.push(ch); if (ch && ch.id) byId[ch.id] = ch; return ch; }, replaceChildren() { this.children = []; },
      setAttribute() {}, getAttribute() { return null; }, removeAttribute() {}, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, insertBefore(n) { return n; },
      focus() {}, setSelectionRange() {}, remove() {}, after() {}, contains() { return true; } };
  }
  const vdoc = { head: vel('head'), body: vel('body'), createElement: vel,
    getElementById(id) { if (!byId[id]) { byId[id] = vel('div'); byId[id].id = id; } return byId[id]; },
    querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const vstore = {};
  const vls = { getItem(k) { return Object.prototype.hasOwnProperty.call(vstore, k) ? vstore[k] : null; }, setItem(k, v) { vstore[k] = String(v); }, removeItem(k) { delete vstore[k]; } };
  const toasts = [];
  const W = { localStorage: vls, sessionStorage: vls, document: vdoc, location: { origin: 'https://example.test', pathname: '/pro/dashboard.html', search: '', hash: '' }, innerWidth: 1280 };
  W.window = W;
  const vsb = { window: W, document: vdoc, localStorage: vls, sessionStorage: vls, location: W.location, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) }, URLSearchParams, Event: function (t) { this.type = t; } };
  vm.createContext(vsb);
  ['docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js', 'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js',
    'docs/pro/js/estimate-labor-catalog.js', 'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
    'docs/pro/js/care-plan-discount.js', 'docs/pro/js/job-templates-data.js', 'docs/pro/js/job-templates.js', 'docs/pro/js/customer-estimate-rows.js',
    'docs/pro/js/estimate-finalization.js', 'docs/pro/js/estimate-v2-ui.js']
    .forEach((f) => vm.runInContext(read(f), vsb, { filename: path.basename(f) }));
  // Bare globals the builder reads (EstimateBuilderV2 …) resolve to window's.
  Object.keys(W).forEach((k) => { if (!(k in vsb)) Object.defineProperty(vsb, k, { get() { return W[k]; } }); });
  W.showToast = (m) => { toasts.push(String(m)); };
  const V2 = W.EstimateV2UI;
  const st = () => V2.getState();
  const est = () => V2._test.effectiveEstimate();
  const DRAFT_KEY = 'nbd_v2_draft_v1';
  ok('builder exposes addCustomLine / removeOptionalLine / setOptIn', !!(V2 && typeof V2.addCustomLine === 'function' && typeof V2.removeOptionalLine === 'function' && typeof V2.setOptIn === 'function'));
  if (V2 && typeof V2.addCustomLine === 'function') {
    W._leads = [{ id: 'NBD-9417', firstName: 'Pat', lastName: 'Lee', address: '1 Elm St, Dayton, OH 45402', email: 'pat@example.test' }];
    V2.open({ leadId: 'NBD-9417' });
    ok('opened from a customer: name and address prefilled, estimate linked', st().customer.name === 'Pat Lee' && st().customer.address === '1 Elm St, Dayton, OH 45402' && st().customer.leadId === 'NBD-9417', st().customer);
    V2.setJobMode('cash');
    ok('a fresh estimate leaves O&P and tax at the shop/engine default (null)', st().ohpOn === null && st().taxOn === null);
    ok('a blank description is refused', V2.addCustomLine({ desc: '  ', amount: '100' }) === false && st().passThru.length === 0);
    ok('a zero or bad price is refused', V2.addCustomLine({ desc: 'X', amount: '0' }) === false && V2.addCustomLine({ desc: 'X', amount: 'abc' }) === false);
    ok('a custom line is added', V2.addCustomLine({ desc: 'Remove and replace damaged decking at the garage leak', amount: '650' }) === true);
    V2.addCustomLine({ desc: 'Underlayment and shingles over the repair', amount: '$480.00' });
    V2.addCustomLine({ desc: 'Seal and flash the wall joint', amount: '220.10' });
    V2.addCustomLine({ desc: 'New gutter run on the garage', amount: '375', optional: true });
    ok('first custom line on a new estimate turns O&P and tax off', st().ohpOn === false && st().taxOn === false);
    const custom = st().passThru.filter((p) => p.source === 'custom');
    ok('base lines ride the flat-fee list with their own codes', custom.length === 3 && custom.every((p) => /^SVC CUSTOM-\d+$/.test(p.code)) && new Set(custom.map((p) => p.code)).size === 3, custom);
    ok('the optional add-on is kept apart', st().optionalLines.length === 1 && st().optionalLines[0].desc === 'New gutter run on the garage' && st().optionalLines[0].amount === 375, st().optionalLines);
    let e = est();
    ok('total = the three flat prices, exactly (no O&P, no tax, no rounding)', e && Math.round(e.total * 100) === 135010 && Math.round((e.tax || 0) * 100) === 0, e && { total: e.total, tax: e.tax });
    ok('the option is listed but left out of the total', e.optionalLines && e.optionalLines.length === 1 && e.optionalCents === 37500 && Math.round(e.totalWithOptions * 100) === 172510, e && { o: e.optionalLines, c: e.optionalCents, t: e.totalWithOptions });
    ok('the base lines print on the estimate (name = the rep\'s words, price at face)', e.lines.filter((l) => l.source === 'custom').map((l) => l.name + '=' + l.retailTotal).join('|') === 'Remove and replace damaged decking at the garage leak=650|Underlayment and shingles over the repair=480|Seal and flash the wall joint=220.1');
    ok('the deposit is figured on the base total', e.depositPlan && e.depositPlan.totalCents === 135010, e.depositPlan);
    // Tax opt-in.
    V2.setOptIn('taxOn', true);
    e = est();
    const rate = Number(e.taxRate) || 0;
    ok('tax opt-in taxes the flat lines at the job\'s rate', st().taxOn === true && rate > 0 && Math.round(e.tax * 100) === Math.round(135010 * rate) && Math.round(e.total * 100) === 135010 + Math.round(135010 * rate), { rate, tax: e.tax, total: e.total });
    ok('…and the option\'s "total with option" includes its tax', Math.round(e.totalWithOptions * 100) === Math.round(e.total * 100) + 37500 + Math.round(37500 * rate), e.totalWithOptions);
    V2.setOptIn('taxOn', false);
    ok('tax off again → back to the exact flat total', Math.round(est().total * 100) === 135010);
    // Save payload + reopen.
    const payload = V2._test.buildSavePayload(est(), st());
    ok('save keeps the option, the opt-in choices and the lead', payload.optionalLines && payload.optionalLines.length === 1 && payload.optionalLines[0].amount === 375 && payload.ohpOn === false && payload.taxOn === false && payload.leadId === 'NBD-9417', { o: payload.optionalLines, ohp: payload.ohpOn, tax: payload.taxOn });
    ok('saved grand total is the base total', Math.round(payload.grandTotal * 100) === 135010, payload.grandTotal);
    // Remove the option.
    ok('removeOptionalLine drops it', V2.removeOptionalLine(st().optionalLines[0].code) === true && st().optionalLines.length === 0 && (est().optionalLines || []).length === 0);

    section('C. O&P opt-in leaves existing catalog pricing alone');
    V2.open({ leadId: 'L-cat' });   // another customer → a new estimate
    W._leads.push({ id: 'L-cat', firstName: 'Sam', lastName: 'Ray', address: '3 Oak St' });
    V2.open({ leadId: 'L-cat' });
    V2.setJobMode('cash');
    V2.loadPreset('small-repair');
    let c = est();
    ok('a catalog estimate still carries the shop O&P (ohpOn null)', st().ohpOn === null && c && (c.overhead + c.profit) > 0, c && { o: c.overhead, p: c.profit });
    const withOhp = c.total;
    ok('adding a custom line to a catalog estimate does NOT switch O&P or tax off', V2.addCustomLine({ desc: 'Haul away', amount: '75' }) === true && st().ohpOn === null && st().taxOn === null);
    V2.setOptIn('ohpOn', false);
    c = est();
    ok('O&P unticked → no overhead, no profit', c.overhead === 0 && c.profit === 0, { o: c.overhead, p: c.profit });
    V2.setOptIn('ohpOn', true);
    // The custom line is taxed like the rest of this taxed estimate.
    ok('O&P ticked again → the same price as before (+ the $75 line and its tax)', Math.round(est().total * 100) === Math.round(withOhp * 100) + 7500 + Math.round(7500 * est().taxRate), { now: est().total, was: withOhp, rate: est().taxRate });
    const taxed = est();
    V2.setOptIn('taxOn', false);
    c = est();
    // (This small repair sits on the shop's minimum job charge, so its total stays the minimum.)
    ok('tax unticked on a catalog estimate → no sales tax', taxed.tax > 0 && c.tax === 0 && c.total <= taxed.total, { was: taxed.tax, now: c.tax, t0: taxed.total, t1: c.total });
    V2.setOptIn('taxOn', true);
    ok('tax ticked again → the shop rate is back', est().tax === taxed.tax && est().total === taxed.total, { tax: est().tax, total: est().total, taxRate: est().taxRate, was: taxed.taxRate, min: est().minJobApplied });

    section('C. a draft restores only for the same customer and estimate');
    await tick(500);   // the 400 ms autosave
    const d = JSON.parse(vstore[DRAFT_KEY] || 'null');
    ok('the draft records the customer it belongs to', d && d.leadId === 'L-cat' && d.estimateId === null, d && { leadId: d.leadId, estimateId: d.estimateId });
    toasts.length = 0;
    V2.close();
    V2.open({});   // a fresh "new estimate" with no customer
    await tick(50);
    ok('a fresh estimate with no customer does not restore another customer\'s draft', !toasts.some((t) => /Restored unsaved draft/.test(t)) && !(st().customer && st().customer.leadId) && st().scope.length === 0 && st().passThru.length === 0, { toasts, c: st().customer, n: st().scope.length });
    // A lead-less draft still restores into a lead-less open.
    V2.close();
    vstore[DRAFT_KEY] = JSON.stringify({ mode: 'line-item', tier: 'better', jobMode: 'cash', county: '', scope: [], customer: { name: 'Walk-in', address: '', phone: '', email: '' },
      passThru: [{ code: 'SVC CUSTOM-1', desc: 'Patch', amount: 90, source: 'custom' }], optionalLines: [], ohpOn: false, taxOn: false, leadId: null, estimateId: null, savedAt: Date.now() });
    toasts.length = 0;
    V2.open({});
    await tick(50);
    ok('a draft with no customer and no saved estimate still restores (accidental close)', toasts.some((t) => /Restored unsaved draft/.test(t)) && st().passThru.length === 1 && st().customer.name === 'Walk-in', { toasts, pt: st().passThru });
    // A draft of a saved estimate does not restore into a new one.
    V2.close();
    vstore[DRAFT_KEY] = JSON.stringify({ mode: 'line-item', jobMode: 'cash', scope: [], customer: { name: 'Old', address: '', phone: '', email: '' }, passThru: [], leadId: null, estimateId: 'est_123', savedAt: Date.now() });
    toasts.length = 0;
    V2.open({});
    await tick(50);
    ok('a draft of a saved estimate does not restore into a new estimate', !toasts.some((t) => /Restored unsaved draft/.test(t)) && st().customer.name !== 'Old', { toasts, n: st().customer.name });
    // The map hand-off (open({ importMeasurements })) still resumes the draft it left.
    V2.close();
    vstore[DRAFT_KEY] = JSON.stringify({ mode: 'line-item', jobMode: 'cash', scope: [], customer: { name: 'Map', address: '9 Map St', phone: '', email: '', leadId: 'L-map' }, passThru: [], leadId: 'L-map', estimateId: null, savedAt: Date.now() });
    V2.open({ importMeasurements: { rawSqft: 2000 } });
    await tick(50);
    ok('Draw it → import still resumes the estimate it left for the map', st().customer.name === 'Map' && st().measurements.rawSqft === 2000, { n: st().customer.name, sq: st().measurements.rawSqft });
  }

  // ════════════════════════════════════════════════════════════════════
  section('D. the Full editor toggle stays above the Jump to sheet');
  // ════════════════════════════════════════════════════════════════════
  // The stylesheet the wizard injects: the real injectCss, run with a document that keeps what it made.
  const V3_FILE = 'docs/pro/js/estimate-v3-wizard.js';
  const INJECT_CSS = K.sliceFn(read(V3_FILE), 'injectCss', { unique: true }) || '';
  const madeStyles = [];
  const cssDoc = { getElementById: () => null, head: { appendChild: (n) => madeStyles.push(n) }, createElement: (t) => ({ tagName: t, id: '', textContent: '' }) };
  K.loadInVm(['inject-css'], { document: cssDoc }, { src: { 'inject-css': INJECT_CSS + '\ninjectCss();' } });
  const v3css = madeStyles.length === 1 ? K.cssRules(madeStyles[0].textContent) : [];
  const zOf = (sel) => { const r = K.cssRule(v3css, sel); return r ? { r, z: Number(r['z-index']) } : { r: null, z: NaN }; };
  const sheet = zOf('#estV2Modal .v3-sheet');
  const hdr = zOf('#estV2Modal.v3-on .v2-hdr');
  const head = zOf('#estV2Modal.v3-on .v3-head');
  ok('control: injectCss ran and made one stylesheet with the sheet rule', v3css.length > 20 && sheet.z > 0, { styles: madeStyles.length, rules: v3css.length, sheet: sheet.r });
  ok('the step-mode header is positioned with a z-index above the sheet', !!hdr.r && hdr.r.position === 'relative' && hdr.z > sheet.z, { hdr: hdr.r, sheetZ: sheet.z });
  ok('the sticky step head stays below the sheet', head.z < sheet.z, { head: head.r, sheetZ: sheet.z });
  // The step map, read from the loaded wizard's own test seam.
  const V3ctx = K.loadInVm(V3_FILE, { document: { getElementById: () => null, addEventListener() {}, querySelector: () => null }, console });
  const customTag = ((V3ctx.EstimateV3 && V3ctx.EstimateV3._test.TAGS) || []).find((t) => t[0] === '#v2customLines');
  const customSteps = customTag ? String(customTag[1]).split(/\s+/) : [];
  ok('custom lines block is shown on the step layer (items/scope/review)', ['scope', 'items', 'review'].every((s) => customSteps.indexOf(s) !== -1), customTag);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
