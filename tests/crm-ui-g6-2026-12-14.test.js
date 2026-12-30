/**
 * tests/crm-ui-g6-2026-12-14.test.js — CRM master fix, group 6 (P2 UI
 * glitches and friction, CRM-036 to CRM-047), 2026-12-14.
 *
 * Pins, on the real files:
 *   CRM-040  the pipeline Tools button (the menu that holds Bulk select and
 *            Export CSV) has an accessible name that says so and a visible
 *            "Tools" label; the two menu items keep their visible labels.
 *   CRM-041  the real table builder from the lazy leads-csv-export.js: the old 14 columns keep
 *            their order, the new columns carry customer #, CRM id, last
 *            activity, estimate, invoice (void skipped), task, event, photo
 *            and schedule data from the caches handed in, a cache that was
 *            not loaded leaves its count blank (never 0), and no Firestore
 *            read sits in the export file. Boot budget (2026-12-14): the export
 *            file is not a dashboard boot tag; tools.js fetches it on the
 *            first Export CSV through ScriptLoader.load, then runs it.
 *   CRM-037  each one-click close removes every stacked copy of its modal
 *            (email compose, yard-sign placement sheet, document fill form),
 *            and each opener clears old copies first.
 *   CRM-045  the real onboarding-tour.js does not start on the 8 s timeout
 *            or a failed lead read, does not start for an account older than
 *            three days, keeps a per-account flag, and still starts for a
 *            brand-new account with zero leads.
 *   CRM-046  the V2 builder's one valid-through value: blank = 30 days from
 *            the estimate date, a set date gives the PDF's validityDays and
 *            validUntil, the save payload stores the same date, the field is
 *            on the Review step, an expired date blocks customer formats,
 *            and the customer record shows "Valid through".
 *   CRM-047  placeholder addresses ("Address to confirm", TBD, a region with
 *            no street) are flagged on the customer record, and an estimate
 *            whose saved address differs from the record's is surfaced. Both
 *            live in the lazy customer-record-flags.js (not a customer.html
 *            boot tag), fetched when the record header paints.
 *
 * Run: node tests/crm-ui-g6-2026-12-14.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

const T = K.suite('CRM UI group 6 (CRM-036 to CRM-047)');
const ok = T.ok;

// ── CRM-040 ─────────────────────────────────────────────────────────────
T.section('CRM-040: Tools menu (Bulk select, Export CSV) is labelled');
{
  const page = K.parseTags(K.read('docs/pro/dashboard.html'));
  const btn = page.byId('crmToolsBtn');
  ok('the Tools button exists', !!btn && btn.tag === 'button');
  const name = (btn && btn.attr('aria-label')) || '';
  ok('…its accessible name names Bulk select and Export CSV', name.indexOf('Bulk select') >= 0 && name.indexOf('Export CSV') >= 0, name);
  ok('…it says it opens a menu, and which one', btn.attr('aria-haspopup') === 'menu' && btn.attr('aria-controls') === 'crmToolsMenu');
  const lbl = btn.$('span.crm-hdr-btn-label');
  ok('…it has a visible "Tools" label', !!lbl && lbl.text.trim() === 'Tools');
  ok('…and its icon is hidden from screen readers', btn.$('svg') && btn.$('svg').attr('aria-hidden') === 'true');
  const menu = page.byId('crmToolsMenu');
  ok('the menu it opens is a named menu', !!menu && menu.attr('role') === 'menu' && !!menu.attr('aria-label'));
  const bulk = page.byId('bulkModeBtn');
  const csv = page.byId('csvExportBtn');
  ok('Bulk select is in that menu and keeps its visible label', !!bulk && menu.contains(bulk) && /Bulk select/i.test(bulk.text));
  ok('Export CSV is in that menu and keeps its visible label', !!csv && menu.contains(csv) && /Export CSV/i.test(csv.text));
  const css = K.cssRules(K.read('docs/pro/css/kanban-force.css'));
  const rule = K.cssRule(css, '#crmToolsBtn.crm-tools-btn') || {};
  ok('kanban-force.css lets the labelled Tools button grow past the 30px icon box', rule.width === 'auto', JSON.stringify(rule));
}

// ── CRM-041 ─────────────────────────────────────────────────────────────
const csvDone = (() => {
T.section('CRM-041: fuller CSV export from data already loaded');
{
  const block = K.read('docs/pro/js/leads-csv-export.js');
  ok('the export file is found', /window\.NBDLeadsCsv = /.test(block));
  const ctx = { window: {}, showToast() {}, console };
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(block, ctx, { filename: 'leads-csv-export.js' });
  const fn = ctx.window.NBDLeadsCsv.leadsCsvTable;
  const NOW = Date.UTC(2026, 11, 14, 15, 0, 0);
  const at = (iso) => ({ toDate: () => new Date(iso) });
  const leads = [
    { id: 'L1', customerId: 'NBD-0101', firstName: 'Test', lastName: 'One', address: '1 Test St', stage: 'estimate_sent',
      createdAt: at('2026-11-01T12:00:00Z'), updatedAt: at('2026-12-01T12:00:00Z'), lastContactedAt: at('2026-12-10T12:00:00Z'),
      scheduledStart: '2026-12-20', scheduledEndDate: '2026-12-21' },
    { id: 'L2', customerId: 'NBD-0102', firstName: 'Test', lastName: 'Two', createdAt: at('2026-11-02T12:00:00Z') },
  ];
  const estimates = [
    { id: 'E1', leadId: 'L1', name: 'Roof old', grandTotal: 9000, status: 'draft', createdAt: at('2026-11-05T12:00:00Z') },
    { id: 'E2', leadId: 'L1', name: 'Roof new', grandTotal: 10250.5, signatureStatus: 'sent', validThrough: '2027-01-13', createdAt: at('2026-12-02T12:00:00Z') },
    { id: 'E3', leadId: 'L1', name: 'Deleted', grandTotal: 1, deleted: true, createdAt: at('2026-12-09T12:00:00Z') },
  ];
  const invoices = [
    { leadId: 'L1', status: 'sent', total: 5000, createdAt: at('2026-12-03T12:00:00Z') },
    { leadId: 'L1', status: 'void', total: 999, createdAt: at('2026-12-08T12:00:00Z') },
  ];
  const taskCache = { L1: [
    { type: 'task', done: false }, { type: 'task', done: true },
    { type: 'event', done: false, eventAt: at('2026-12-18T15:00:00Z') },
    { type: 'event', done: false, eventAt: at('2026-12-01T15:00:00Z') },
  ] };
  const photoCache = { L1: [{}, {}, {}] };
  const full = fn(leads, { estimates, invoices, taskCache, photoCache, nowMs: NOW });
  const H = full.headers;
  const col = (row, name) => full.rows[row][H.indexOf(name)];
  ok('the first 14 columns are unchanged and in order',
    H.slice(0, 14).join('|') === 'First Name|Last Name|Address|Phone|Email|Stage|Source|Damage Type|Claim Status|Insurance Carrier|Job Value|Follow Up|Notes|Created', H.slice(0, 14));
  ['Customer #', 'CRM ID', 'Last Activity', 'Estimates', 'Latest Estimate', 'Latest Estimate Date', 'Latest Estimate Total',
    'Latest Estimate Status', 'Estimate Valid Through', 'Invoices', 'Latest Invoice Status', 'Latest Invoice Total',
    'Open Tasks', 'Next Event', 'Photos', 'Scheduled Start', 'Scheduled End'].forEach((h) => ok('has column "' + h + '"', H.includes(h)));
  ok('every row has one cell per header', full.rows.every((r) => r.length === H.length));
  ok('Customer # and CRM ID', col(0, 'Customer #') === 'NBD-0101' && col(0, 'CRM ID') === 'L1');
  ok('Last Activity is the newest activity stamp', col(0, 'Last Activity') === new Date('2026-12-10T12:00:00Z').toLocaleDateString(), col(0, 'Last Activity'));
  ok('Estimates counts live estimates only (deleted skipped)', col(0, 'Estimates') === 2, col(0, 'Estimates'));
  ok('the latest estimate is the newest live one', col(0, 'Latest Estimate') === 'Roof new' && col(0, 'Latest Estimate Total') === '10250.50', [col(0, 'Latest Estimate'), col(0, 'Latest Estimate Total')]);
  ok('…with its status and valid-through date', col(0, 'Latest Estimate Status') === 'sent' && col(0, 'Estimate Valid Through') === '2027-01-13');
  ok('Invoices skips a void invoice', col(0, 'Invoices') === 1 && col(0, 'Latest Invoice Status') === 'sent' && col(0, 'Latest Invoice Total') === '5000.00');
  ok('Open Tasks counts open non-event tasks', col(0, 'Open Tasks') === 1, col(0, 'Open Tasks'));
  ok('Next Event is the next upcoming event, not a past one', col(0, 'Next Event') === new Date('2026-12-18T15:00:00Z').toLocaleString(), col(0, 'Next Event'));
  ok('Photos counts a loaded photo bag', col(0, 'Photos') === 3);
  ok('a lead with nothing loaded for it shows 0 estimates and blank tasks/photos', col(1, 'Estimates') === 0 && col(1, 'Open Tasks') === '' && col(1, 'Photos') === '');
  const bare = fn(leads, { nowMs: NOW });
  ok('caches not loaded at all leave the counts blank, never 0',
    bare.rows.every((r) => r[H.indexOf('Estimates')] === '' && r[H.indexOf('Invoices')] === '' && r[H.indexOf('Open Tasks')] === '' && r[H.indexOf('Photos')] === ''));
  // The real exportLeadsCSV end to end: one CSV, the caches read from
  // window, invoices from the cached list, and no Firestore call.
  return (async () => {
    const reads = [];
    const out = {};
    const w = {
      _leads: leads, _estimates: estimates, _taskCache: taskCache, _photoCache: photoCache,
      NBDRevenue: { cached: () => invoices, loadInvoices: () => { reads.push('loadInvoices'); return Promise.resolve(invoices); } },
      getDocs: () => { reads.push('getDocs'); return Promise.resolve({ docs: [] }); },
      getDoc: () => { reads.push('getDoc'); return Promise.resolve({}); },
    };
    w.window = w;
    const ex = {
      window: w, console, setTimeout, Promise,
      showToast: (m) => { out.toast = m; },
      Blob: function (parts) { out.csv = parts.join(''); },
      URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
      document: { createElement: () => ({ click() { out.clicked = true; } }) },
    };
    vm.createContext(ex);
    vm.runInContext(block, ex, { filename: 'leads-csv-export.js' });
    await w.NBDLeadsCsv.exportLeadsCSV();
    const lines = String(out.csv || '').split('\n');
    ok('the real export writes one CSV with the new header row', out.clicked === true && lines[0].indexOf('"Customer #"') < 0 && lines[0].indexOf('Customer #,CRM ID,Last Activity') > 0, lines[0]);
    ok('…a data row carries the CRM id, the latest estimate and the live invoice', /"NBD-0101","L1"/.test(lines[1]) && /"Roof new"/.test(lines[1]) && /"10250\.50"/.test(lines[1]) && /"5000\.00"/.test(lines[1]), lines[1]);
    ok('…with no per-lead Firestore read (cached invoices used)', reads.length === 0, reads.join());
  })();
}
})();

// ── CRM-037 ─────────────────────────────────────────────────────────────
T.section('CRM-037: one click closes the modal on screen');
function stackedDom(id, n) {
  const nodes = [];
  const document = {
    getElementById: (x) => nodes.find((m) => m.id === x) || null,
  };
  for (let i = 0; i < n; i++) {
    const m = { id, remove() { const k = nodes.indexOf(m); if (k >= 0) nodes.splice(k, 1); } };
    nodes.push(m);
  }
  return { document, count: () => nodes.length };
}
{
  const email = K.read('docs/pro/js/email_system.js');
  const ys = K.read('docs/pro/js/yard-signs.js');
  const dg = K.read('docs/pro/js/document-generator.js');
  const cases = [
    ['yard-sign placement sheet (#ysPlaceModal)', 'ysPlaceModal', K.sliceFn(ys, 'removePlaceSheets'), 'removePlaceSheets()'],
    ['document fill form (#docgenFillModal)', 'docgenFillModal', 'var __o = { ' + K.sliceFn(dg, '_removeFillModals') + ' };', '__o._removeFillModals()'],
  ];
  cases.forEach(([label, id, code, call]) => {
    const d = stackedDom(id, 3);
    const ctx = { document: d.document };
    vm.createContext(ctx);
    vm.runInContext(code + '\n' + call + ';', ctx);
    ok(label + ': three stacked copies, one close removes all of them', d.count() === 0, d.count());
  });
  // The real closers, run against three stacked copies.
  const closers = [
    ['closeEmailModal', 'emailModal', 'var _emailAttachment, _emailLeadId, _emailContext;\n' + K.sliceFn(email, 'closeEmailModal'), 'closeEmailModal()'],
    ['closePlace', 'ysPlaceModal', 'var _form = {};\n' + K.sliceFn(ys, 'removePlaceSheets') + '\n' + K.sliceFn(ys, 'closePlace'), 'closePlace()'],
  ];
  closers.forEach(([label, id, code, call]) => {
    const d = stackedDom(id, 2);
    const ctx = { document: d.document, window: {} };
    vm.createContext(ctx);
    vm.runInContext('var closeEmailModal;\n' + code + '\n' + call + ';', ctx);
    ok(label + '(): one call closes both stacked copies', d.count() === 0, d.count());
  });
  ok('openEmailModal closes any open compose window before it builds one',
    /^\s*closeEmailModal\(\);/m.test(K.sliceFn(email, 'openEmailModal')));
}

// ── CRM-045 ─────────────────────────────────────────────────────────────
T.section('CRM-045: the first-run tour is per account and waits for a real answer');
{
  const TOUR = K.read('docs/pro/js/onboarding-tour.js');
  const DONE = 'nbd-onboarding-complete';
  function run(win, store) {
    const m = new Map(Object.entries(store || {}));
    const ls = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    const timers = [];
    const appended = [];
    const doc = {
      readyState: 'complete',
      querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
      createElement: (tag) => ({ tagName: String(tag).toUpperCase(), style: {} }),
      head: { appendChild(el) { appended.push(el); return el; } },
      body: { appendChild(el) { appended.push(el); return el; } },
      addEventListener() {}, removeEventListener() {},
    };
    const w = Object.assign({ addEventListener() {}, removeEventListener() {}, document: doc }, win);
    const ctx = {
      window: w, document: doc, localStorage: ls, console, URL, Date,
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      setInterval: (fn, ms) => { timers.push({ fn, ms, every: true }); return timers.length; },
      clearInterval: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
      requestAnimationFrame: () => 0,
    };
    vm.createContext(ctx);
    vm.runInContext(TOUR, ctx, { filename: 'onboarding-tour.js' });
    // Fire the leads poll up to 81 times (its 8 s ceiling).
    for (let n = 0; n < 82; n++) {
      timers.forEach((t) => { if (t.every && !t.cleared) t.fn(); });
    }
    return { m, timers, started: timers.some((t) => t.ms === 1500) };
  }
  const DAY = 86400000;
  const slow = run({ _leadsLoaded: false, _leads: [] });
  ok('leads never answer (the 8 s ceiling): the tour does not start', !slow.started);
  ok('…and is not marked done, so the next boot decides again', !slow.m.has(DONE));
  const err = run({ _leadsLoaded: true, _leads: [], _loadLeadsLastError: 'permission-denied' });
  ok('the lead read failed: the tour does not start', !err.started && !err.m.has(DONE));
  const old = run({ _leadsLoaded: true, _leads: [], _user: { uid: 'u-old', metadata: { creationTime: new Date(Date.now() - 30 * DAY).toUTCString() } } });
  ok('an account 30 days old with zero leads (new browser, empty filter): no tour', !old.started);
  ok('…and it is marked done for this browser and this account', old.m.get(DONE) === '1' && old.m.get(DONE + ':u-old') === '1');
  const perUser = run({ _leadsLoaded: true, _leads: [], _user: { uid: 'u-1', metadata: { creationTime: new Date().toUTCString() } } }, { [DONE + ':u-1']: '1' });
  ok('this account already finished the tour elsewhere: no tour on a fresh browser', !perUser.started);
  const fresh = run({ _leadsLoaded: true, _leads: [], _user: { uid: 'u-new', metadata: { creationTime: new Date(Date.now() - 3600000).toUTCString() } } });
  ok('a brand-new account with zero leads still gets the tour', fresh.started);
  const noUser = run({ _leadsLoaded: true, _leads: [] });
  ok('no signed-in user object: unchanged behaviour (zero leads starts the tour)', noUser.started);
  const has = run({ _leadsLoaded: true, _leads: [{ id: 'x' }], _user: { uid: 'u-h', metadata: { creationTime: new Date().toUTCString() } } });
  ok('a rep with leads: no tour, marked done for the account too', !has.started && has.m.get(DONE + ':u-h') === '1');
}

// ── CRM-046 ─────────────────────────────────────────────────────────────
T.section('CRM-046: one valid-through value for record and PDF');
{
  const SRC = K.read('docs/pro/js/estimate-v2-ui.js');
  const win = {}; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  const sandbox = {
    window: win, console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  };
  vm.runInNewContext(SRC, sandbox, { filename: 'estimate-v2-ui.js' });
  const X = win.EstimateV2UI._test;
  const VT = X.validThrough;
  ok('the helper is exposed for tests', typeof VT === 'function');
  const blank = VT('', '2026-12-14');
  ok('blank = 30 days from the estimate date', blank.ymd === '2027-01-13' && blank.days === 30 && blank.set === false, JSON.stringify(blank));
  const set = VT('2027-02-01', '2026-12-14');
  ok('a set date gives its own day count', set.ymd === '2027-02-01' && set.days === 49 && set.set === true, JSON.stringify(set));
  ok('…and a long-form label', set.label === 'February 1, 2027', set.label);
  ok('a malformed date is treated as blank', VT('02/01/2027', '2026-12-14').ymd === '2027-01-13');
  ok('a past date gives zero or fewer days (the print gate reads this)', VT('2026-12-14', '2026-12-14').days === 0 && VT('2026-12-01', '2026-12-14').days < 0);

  const est = { method: 'line-item', tier: 'better', mode: 'insurance', context: { sq: 20 }, lines: [], materialCost: 0, laborCost: 0,
    subtotal: 1000, tax: 0, taxRate: 0, total: 1000, minJobApplied: false, prices: null, priceMode: 'line-item', deposit: 0, internal: {} };
  const meta = { customer: { name: 'Test', address: '1 Test St' }, estimate: { date: '2026-12-14', number: 'EST-1', validThrough: VT('2027-02-01', '2026-12-14') } };
  const p = X.buildEstimatePayload('single-quote', est, meta);
  ok('the PDF payload prints validityDays from the set date', p && p.terms && p.terms.validityDays === 49, p && p.terms && p.terms.validityDays);
  ok('…and validUntil from the same date', p.terms.validUntil === 'February 1, 2027', p.terms.validUntil);
  ok('…and the Valid For tile agrees', JSON.stringify(p.projectMeta || p.meta || p).indexOf('49 days') > 0);
  const pBlank = X.buildEstimatePayload('single-quote', est, { customer: meta.customer, estimate: { date: '2026-12-14', number: 'EST-1' } });
  ok('with no date set the PDF still prints 30 days (wording unchanged)', pBlank.terms.validityDays === 30 && pBlank.terms.validUntil === 'January 13, 2027', [pBlank.terms.validityDays, pBlank.terms.validUntil]);

  const st = X.getState();
  st.validThrough = '2027-02-01';
  const saved = X.buildSavePayload(est, Object.assign({}, st, { customer: { address: '1 Test St', name: 'Test' }, claim: {} }));
  ok('the save payload stores the same structured date', saved.validThrough === '2027-02-01', saved.validThrough);
  const savedBlank = X.buildSavePayload(est, Object.assign({}, st, { validThrough: '', customer: { address: '1 Test St', name: 'Test' }, claim: {} }));
  ok('a blank date saves as 30 days from the save day (YYYY-MM-DD)', /^\d{4}-\d{2}-\d{2}$/.test(savedBlank.validThrough), savedBlank.validThrough);
  st.validThrough = '2027-03-03';
  ok('a draft carries the date', X.collectDraft().validThrough === '2027-03-03');
  win._estimates = [{ id: 'E-vt', name: 'Reopen me', validThrough: '2027-04-04', customer: {}, claim: null, scope: [], measurements: {} }];
  let reopened = false;
  try { reopened = X.rehydrateFromSaved('E-vt'); } catch (e) { reopened = 'threw: ' + e.message; }
  ok('a reopened estimate restores the date from its doc', st.validThrough === '2027-04-04', String(reopened) + ' / ' + st.validThrough);
  win._estimates = [{ id: 'E-old', name: 'Old', customer: {}, claim: null, scope: [], measurements: {} }];
  try { X.rehydrateFromSaved('E-old'); } catch (_) { /* reported above */ }
  ok('…and an older estimate without one reopens blank (30-day default)', st.validThrough === '', st.validThrough);
  const field = K.parseTags(SRC).byId('v2validThrough');
  ok('the field is a native date input bound to state.validThrough, with its hint linked',
    !!field && field.attr('type') === 'date' && field.attr('data-state') === 'validThrough' && field.attr('aria-describedby') === 'v2validThroughHint');
  ok('an expired date blocks the customer formats, not the Internal View or the build scope (the print gate)', /const inHouse = format === 'internal-view' \|\| format === 'build-scope';/.test(SRC) && /termProblem = inHouse \? '' : _v2TermProblem\(meta\.estimate\.validThrough\);\s*if \(termProblem\)/.test(SRC));
  const wz = K.loadInVm('docs/pro/js/estimate-v3-wizard.js', { window: { EstimateV2UI: { getState: () => ({}) }, _leads: [] }, console,
    document: { getElementById: () => null } });
  const tags = (wz.window.EstimateV3 && wz.window.EstimateV3._test.TAGS) || [];
  ok('the V3 wizard shows the field on the Review step', tags.some((t) => t[0] === '#v2validThroughField' && t[1] === 'review'), tags.length);

  const FL = K.loadInVm('docs/pro/js/customer-record-flags.js', { addEventListener() {}, setTimeout });
  const ctx = { __f: FL.NBDRecordFlags.estValidThroughHtml };
  const esc = (s) => String(s).replace(/[&<>"']/g, '');
  const future = ctx.__f({ validThrough: '2099-01-01' }, esc);
  const past = ctx.__f({ validThrough: '2001-01-01' }, esc);
  ok('the customer record shows "Valid through" for a dated estimate', /Valid through /.test(future) && !/expired/.test(future), future);
  ok('…and marks an expired one', /\(expired\)/.test(past) && /is-expired/.test(past), past);
  ok('…and shows nothing for an estimate without the field', ctx.__f({}, esc) === '' && ctx.__f({ validThrough: 'soon' }, esc) === '');
}

// ── CRM-047 ─────────────────────────────────────────────────────────────
T.section('CRM-047: placeholder and mismatched addresses are flagged');
{
  const ctx = K.loadInVm('docs/pro/js/customer-record-flags.js', { addEventListener() {}, setTimeout });
  const RF = ctx.NBDRecordFlags;
  ctx.__render = RF.renderAddressFlag;
  const ph = RF.addrIsPlaceholder, flag = RF.addressFlag;
  ['Address to confirm - Greater Cincinnati', 'TBD', 'Greater Cincinnati', 'Cincinnati, OH', 'unknown', 'N/A', 'Northern Kentucky']
    .forEach((a) => ok('placeholder: "' + a + '"', ph(a) === true));
  ['123 Test St, Cincinnati OH 45220', '9 Example Avenue', '4500 Sample Rd, Fort Mitchell, KY']
    .forEach((a) => ok('a real street address is not flagged: "' + a + '"', ph(a) === false));
  ok('a blank address is not flagged (it already shows —)', ph('') === false);
  const p = flag('Address to confirm - Greater Cincinnati', [{ name: 'Roof', addr: '123 Test St, Cincinnati OH 45220' }]);
  ok('placeholder on the record + a real estimate address: flagged with the estimate address', p.kind === 'placeholder' && p.docAddress === '123 Test St, Cincinnati OH 45220' && p.docName === 'Roof', JSON.stringify(p));
  ok('placeholder with no estimate address: still flagged', flag('TBD', []).kind === 'placeholder');
  const mm = flag('123 Test St, Cincinnati OH', [{ name: 'Roof', addr: '125 Test St, Cincinnati OH' }]);
  ok('a different street on an estimate is surfaced as a mismatch', mm.kind === 'mismatch' && mm.docAddress === '125 Test St, Cincinnati OH');
  ok('the same street written differently is not a mismatch', flag('123 Test Street, Cincinnati, OH 45220', [{ addr: '123 Test St., Cincinnati OH' }]).kind === '');
  ok('a deleted estimate is ignored', flag('123 Test St', [{ addr: '9 Other Rd', deleted: true }]).kind === '');
  ok('an estimate with a placeholder address is ignored', flag('123 Test St', [{ addr: 'TBD' }]).kind === '');
  ok('reads the V2 builder\'s addr field and the customer.address shape', flag('123 Test St', [{ customer: { address: '9 Other Rd' } }]).kind === 'mismatch');
  // The real renderer on a tiny DOM: the flag sits right after the address.
  const nodes = {};
  const addrEl = { id: 'customerAddress', insertAdjacentElement(where, el) { nodes[el.id] = el; el.after = where; } };
  ctx.document = {
    getElementById: (id) => (id === 'customerAddress' ? addrEl : nodes[id] || null),
    createElement: () => ({ style: {}, hidden: false }),
  };
  ctx.__render({ address: 'Address to confirm - Greater Cincinnati' }, [{ name: 'Roof', addr: '123 Test St' }]);
  const f1 = nodes.customerAddressFlag;
  ok('the record shows the flag right after the address', !!f1 && f1.after === 'afterend' && f1.hidden === false && /Placeholder address/.test(f1.textContent) && /123 Test St/.test(f1.textContent), f1 && f1.textContent);
  ctx.__render({ address: '123 Test St' }, [{ name: 'Roof', addr: '123 Test Street' }]);
  ok('…and clears it once the address is real and agrees', f1.hidden === true && f1.textContent === '');
}

// ── Boot budget (2026-12-14): the export and the record flags load on demand ──
async function lazyChecks() {
  T.section('Boot budget: the CSV export and the record flags are not boot scripts');
  const srcs = (page) => K.parseTags(K.read(page)).$$('script').map((t) => String(t.attr('src') || '').split('?')[0]);
  const dash = srcs('docs/pro/dashboard.html');
  const cust = srcs('docs/pro/customer.html');
  ok('control: the dashboard boot set is read (tools.js is in it)', dash.includes('js/tools.js'), dash.length);
  ok('leads-csv-export.js is not a dashboard (or customer page) script tag', !dash.concat(cust).some((x) => /leads-csv-export\.js$/.test(x)));
  const tools = K.read('docs/pro/js/tools.js');
  ok('tools.js no longer carries the export code (only the loader)', !/_leadsCsvTable|_csvSafe|_CSV_ACTIVITY_FIELDS/.test(tools));
  // The real tools.js exportLeadsCSV: first tap fetches the file through
  // ScriptLoader.load and runs it; the second tap reuses it.
  const loads = [];
  const out = { csv: [], toast: [] };
  const sb = {
    console, setTimeout, Promise, String, Date,
    showToast: (m, kind) => out.toast.push([m, kind]),
    Blob: function (parts) { out.csv.push(parts.join('')); },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
  };
  sb.window = sb;
  sb._leads = [{ id: 'L1', firstName: 'Test', lastName: 'One', address: '1 Test St' }];
  sb.ScriptLoader = { load(src) { loads.push(src); vm.runInContext(K.read('docs/pro/js/leads-csv-export.js'), sb, { filename: 'leads-csv-export.js' }); return Promise.resolve(); } };
  vm.createContext(sb);
  vm.runInContext(K.sliceFn(tools, 'exportLeadsCSV') + '\nthis.__x = exportLeadsCSV;', sb, { filename: 'tools.js (exportLeadsCSV)' });
  ok('control: nothing is loaded before the first export', loads.length === 0 && !sb.NBDLeadsCsv);
  await sb.__x();
  ok('the first export loads js/leads-csv-export.js once, then writes the CSV', loads.length === 1 && loads[0] === 'js/leads-csv-export.js?v=2' && out.csv.length === 1 && /1 Test St/.test(out.csv[0]), loads);
  await sb.__x();
  ok('…a second export reuses it (no second fetch)', loads.length === 1 && out.csv.length === 2);
  const sb2 = { console, Promise, showToast: (m, kind) => out.toast.push([m, kind]) };
  sb2.window = sb2;
  vm.createContext(sb2);
  vm.runInContext(K.sliceFn(tools, 'exportLeadsCSV') + '\nthis.__x = exportLeadsCSV;', sb2);
  out.toast = [];
  await sb2.__x();
  ok('with no ScriptLoader the export says so instead of throwing', out.toast.length === 1 && out.toast[0][1] === 'error', out.toast);

  ok('customer-record-flags.js is not a customer page (or dashboard) script tag', !cust.concat(dash).some((x) => /customer-record-flags\.js$/.test(x)));
  const cb = K.read('docs/pro/js/customer-bootstrap.module.js');
  ok('the customer module no longer carries the flag code', !/_addressFlag|_estValidThroughHtml|_ADDR_PLACEHOLDER_RE/.test(cb));
  ok('loadCustomerData fetches the flags file on demand and paints',
    /ScriptLoader\?\.load\?\.\('\/pro\/js\/customer-record-flags\.js\?v=1'\)\?\.then\(\(\) => window\.NBDRecordFlags\?\.paint\(\)\)/.test(K.sliceFn(cb, 'loadCustomerData')));
  ok('loadEstimates still announces its render (the flags repaint on it)', /source: 'estimates'/.test(K.sliceFn(cb, 'loadEstimates')));
  // paint() on a tiny estimate list: the valid-through line goes under the
  // row's date, a repaint does not duplicate it, and the address flag draws.
  const mkRow = (id) => {
    const kids = [{ cls: 'cbx-date' }];
    const row = {
      kids,
      getAttribute: (n) => (n === 'data-est-id' ? id : null),
      querySelector: (sel) => kids.find((k) => k.cls.split(' ').includes(sel.slice(1))) || null,
    };
    kids[0].insertAdjacentHTML = (where, html) => {
      const m = /class="([^"]+)"/.exec(html);
      const k = { cls: m ? m[1] : '', html, remove() { kids.splice(kids.indexOf(k), 1); } };
      kids.splice(1, 0, k);
    };
    return row;
  };
  const rows = [mkRow('E1'), mkRow('E2')];
  const listeners = {};
  const timers = [];
  const fnodes = {};
  const addrEl = { insertAdjacentElement(where, el) { fnodes[el.id] = el; } };
  const pc = K.loadInVm('docs/pro/js/customer-record-flags.js', {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    setTimeout: (fn) => timers.push(fn),
    document: {
      getElementById: (id) => (id === 'estimateList' ? { querySelectorAll: () => rows } : id === 'customerAddress' ? addrEl : fnodes[id] || null),
      createElement: () => ({ style: {}, hidden: false }),
    },
  });
  pc._currentLead = { address: 'TBD' };
  pc._customerEstimates = [{ id: 'E1', validThrough: '2099-01-01' }, { id: 'E2' }];
  pc.NBDRecordFlags.paint();
  pc.NBDRecordFlags.paint();
  const vt = (row) => row.kids.filter((k) => /cbx-valid-through/.test(k.cls));
  ok('paint() puts "Valid through" under the dated estimate only, once after two paints',
    vt(rows[0]).length === 1 && /Valid through /.test(vt(rows[0])[0].html) && vt(rows[1]).length === 0, rows.map((r) => r.kids.length));
  ok('…and draws the address flag', !!fnodes.customerAddressFlag && /Placeholder address/.test(fnodes.customerAddressFlag.textContent));
  ok('it repaints on the next tick after loadEstimates announces a render', typeof listeners['nbd:data-refreshed'] === 'function' &&
    (listeners['nbd:data-refreshed']({ detail: { source: 'estimates' } }), timers.length === 1 && timers[0] === pc.NBDRecordFlags.paint) &&
    (listeners['nbd:data-refreshed']({ detail: { source: 'tasks' } }), timers.length === 1));
}

csvDone.then(lazyChecks).then(() => T.done(), (e) => { ok('the async checks finished', false, e && e.stack); T.done(); });
