#!/usr/bin/env node
/**
 * Template sweep, Customer Report (2026-12-22): the real report code in a vm
 * with a made-up customer. Nothing the office wrote for itself may print.
 *
 * Run: node tests/template-sweep-reports-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0;
let failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : '')); }
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── Client kit: a window with a fake Firestore, a captured renderPdf ──
function clientWindow(over) {
  const w = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, Date, URL, Promise, Intl,
    _user: { uid: 'u1', displayName: 'Sam Rep', email: 'sam@example.com' }, _leads: [], db: {}, _functions: {},
    docs: {}, calls: [], opened: [], writes: [], toasts: [], failRender: false,
    collection: (_d, ...p) => ({ path: p.join('/') }), doc: (_d, ...p) => ({ path: p.join('/') }), where: () => ({}), query: (c) => c, orderBy: () => ({}), limit: () => ({}),
    getDoc: async () => ({ exists: () => false, data: () => ({}) }), serverTimestamp: () => 0,
    addDoc: async (c, v) => { w.writes.push([c.path, v]); return { id: 'n1' }; }, setDoc: async () => {}, updateDoc: async () => {},
    showToast: (m) => w.toasts.push(m), addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: { userAgent: '' }, location: { href: '', origin: 'https://app.example' },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: { appendChild() {} }, readyState: 'complete' },
    NBDDocViewer: { open: (o) => w.opened.push(o) },
  };
  w.getDocs = async (q) => { const docs = (w.docs[q.path] || []).map((d) => ({ id: d.id, data: () => d, exists: () => true })); return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f) }; };
  w._httpsCallable = (_f, name) => async (a) => { w.calls.push([name, JSON.parse(JSON.stringify(a))]); if (w.failRender) throw new Error('render down'); return { data: { ok: true, url: 'https://cdn.example/x.pdf', filename: a.filename } }; };
  w.window = w; w.self = w; w.globalThis = w;
  Object.assign(w, over || {});
  return vm.createContext(w);
}
const load = (w, ...files) => files.forEach((f) => vm.runInContext(read('docs/pro/js/' + f), w, { filename: f }));
const LEAD = { id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example Lane, Testville, OH 45000' };

const cutFrom = (src, a, z) => { const i = src.indexOf(a); const j = src.indexOf(z, i); return i < 0 || j < 0 ? '' : src.slice(i, j + z.length); };

async function customerReport(over, legal) {
  const boot = read('docs/pro/js/customer-bootstrap.module.js').replace(/\r\n/g, '\n');
  const at = (ms) => ({ toDate: () => new Date(ms), toMillis: () => ms });
  const T = Date.UTC(2026, 10, 6, 15);
  const est = [
    { id: 'E1', name: 'Standard roof', grandTotal: 1234.5, signatureStatus: 'signed', createdAt: at(T) },
    { id: 'E2', title: 'Gutters', total: 600, signatureStatus: 'signed', createdAt: at(T) },
    { id: 'E3', title: 'Not priced yet', signatureStatus: 'signed', createdAt: at(T) },
  ];
  const w = clientWindow(Object.assign({
    _customerId: 'L1', _customerEstimates: est, auth: { currentUser: { uid: 'u1' } }, stageLabel: (k) => k,
    _currentLead: Object.assign({ stage: 'contacted', source: 'Website', createdAt: new Date(T), stageHistory: [{ from: 'new', to: 'contacted' }] }, LEAD),
    docs: {
      estimates: est,
      'leads/L1/tasks': [{ id: 't1', title: 'SECRET todo title', dueDate: '2026-11-09', createdAt: at(T) }, { id: 't2', type: 'event', title: 'SECRET appointment', notes: 'SECRET gate code', eventAt: '2026-11-10T15:00:00Z', createdAt: at(T) }],
      notes: [{ id: 'n1', leadId: 'L1', text: 'SECRET margin note', createdBy: 'Sam', createdAt: at(T) }],
      communications: [{ id: 'c1', leadId: 'L1', userId: 'u1', type: 'call', direction: 'outbound', content: 'SECRET left a message', createdAt: at(T) }],
      activity: [
        { id: 'cube-1', label: 'You called', summary: 'SECRET call summary', promises: [{ who: 'jo', text: 'SECRET promise' }], durationSec: 90, createdAt: at(T) },
        { id: 'away-1', type: 'away_handback', summary: 'SECRET hand-back', label: 'SECRET hand-back', createdAt: at(T) },
        { id: 'memo1', type: 'voice_memo', transcript: 'SECRET memo', createdAt: at(T) },
      ],
      photos: [{ id: 'p1', category: 'Roof', uploadedAt: at(T) }],
    },
  }, over));
  load(w, 'customer-estimate-rows.js', 'call-timeline.js', 'company-profile.js', 'document-generator.js');
  if (legal) { const mine = w._legal; w._legal = () => Object.assign({}, mine(), legal); }
  w.NBDCallTimeline.activityDocs = async () => w.getDocs({ path: 'activity' });
  vm.runInContext('const _photoQueryScopes = () => []; const _cbNotify = (m) => window.toasts.push(m);'
    + 'const _getEstimateDocsForLead = async () => (await window.getDocs({ path: "estimates" })).docs;'
    + 'const _stageHistoryRow = () => ({ time: new Date(' + T + '), timeKnown: true, desc: "You · dragged on the board" });'
    + 'async function _overlayCallText(_l, docs) { return docs; }\n'
    + cutFrom(boot, 'const _REPORT_STAGES', '\n}\n') + cutFrom(boot, 'function _reportSignedEstimates', '\n}\n')
    + cutFrom(boot, 'window.exportCustomerPDF = async', '\n};\n') + cutFrom(boot, 'async function _gatherTimelineForReport', '\n}\n')
    + cutFrom(boot, 'function _reportEstimatePrice', '\n}\n') + cutFrom(boot, 'function _sortReportTimeline', '\n}\n') + cutFrom(boot, 'async function _gatherNotesForReport', '\n}\n'), w);
  let sent = null;
  w.NBDDocGen.generate = async (type, data) => { sent = [type, data]; };
  await w.exportCustomerPDF();
  if (!sent) throw new Error('no report: ' + w.toasts.join(' | '));
  return w.NBDDocGen.getHTML(sent[0], sent[1]);
}
const words = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('Customer Report: nothing internal, real prices (reports #16)', async () => {
  const html = await customerReport();
  const text = words(html);
  ok('no note, to-do, appointment, call summary, promise or voice memo prints', !/SECRET/.test(html), (text.match(/.{0,30}SECRET.{0,40}/g) || []).join(' | '));
  ok('what the customer may see still does: stage, photo, call and estimate lines', /Stage: new → contacted/.test(text) && /Photo uploaded/.test(text) && /Phone call/.test(text) && /Estimate created/.test(text), text.slice(0, 900));
  ok('an estimate saved with a grand total prints it, to the cent', /Standard roof [^$]*\$1,234\.50/.test(text), (text.match(/Standard roof.{0,60}/) || [])[0]);
  ok('one saved with a total prints it, and only the unpriced one says Draft', /Gutters [^$]*\$600/.test(text) && /Not priced yet [A-Za-z]{3} \d+, \d{4} Draft/.test(text), (text.match(/Gutters.{0,120}/) || [])[0]);
  ok('the timeline shows the same prices', /Estimate created \$1,234\.50/.test(text) && /Estimate created \$600/.test(text));
  ok('the tagline and company name print once-escaped', !/&amp;(#39|amp|quot|lt);/.test(html), (html.match(/.{0,30}&amp;(#39|amp|quot|lt);.{0,30}/) || [])[0]);
  const other = await customerReport(null, { businessName: 'Ridge & Sons <img src=x>' });
  ok('a company name with & and markup in it prints as text, escaped once', other.includes('Ridge &amp; Sons &lt;img src=x&gt;') && !/<img src=x/.test(other) && !/&amp;amp;/.test(other), (other.match(/.{0,20}Ridge.{0,60}/) || [])[0]);
});

// ── run ──────────────────────────────────────────────────────────────
(async () => {
  for (const [name, fn] of tests) {
    console.log('\n' + name);
    try { await fn(); } catch (e) { ok(name + ' ran', false, e && e.stack || e); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
