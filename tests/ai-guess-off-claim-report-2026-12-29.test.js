/**
 * tests/ai-guess-off-claim-report-2026-12-29.test.js: an insurance photo report never prints the AI's guess at what
 * damaged a photo, or how badly, as the contractor's finding.
 *
 * functions/photo-vision.js writes aiSuggestion { damageType, severity, caption } on a photo by itself. A person accepts
 * it with a tap, which writes the photo's own damageType. The report read the suggestion whenever the photo had none of
 * its own, so "Hail" could reach an adjuster with nobody having said so.
 *
 * Zero deps. Runs the real docs/pro/js/photo-report.js. Run: node tests/ai-guess-off-claim-report-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js', f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail))); }
}

async function report(photos, mode, serverDown) {
  const el = () => ({ style: {}, setAttribute() {}, appendChild() {} });
  const w = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, Date, URL, Promise, Intl, navigator: { userAgent: '' }, location: { href: '', origin: 'https://app.example' },
    _user: { uid: 'u1', displayName: 'Sam Rep' }, _leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example Lane, Testville, OH 45000' }], db: {}, _functions: {},
    collection: (_d, ...p) => ({ path: p.join('/') }), doc: (_d, ...p) => ({ path: p.join('/') }), where: () => ({}), query: (c) => c, orderBy: () => ({}), limit: () => ({}),
    getDoc: async () => ({ exists: () => false, data: () => ({}) }), serverTimestamp: () => 0, addDoc: async () => ({ id: 'n1' }), setDoc: async () => {}, updateDoc: async () => {},
    addEventListener() {}, removeEventListener() {}, document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el() },
    toasts: [], opened: [], calls: [],
  };
  w.showToast = (m) => w.toasts.push(m);
  w.NBDDocViewer = { open: (o) => w.opened.push(o) };
  w.getDocs = async (q) => { const docs = (q.path === 'photos' ? photos : []).map((d) => ({ id: d.id, data: () => d, exists: () => true })); return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f) }; };
  w._httpsCallable = (_f, name) => async (a) => { w.calls.push([name, JSON.parse(JSON.stringify(a))]); if (serverDown) throw new Error('down'); return { data: { ok: true, url: 'https://cdn.example/x.pdf', filename: a.filename } }; };
  w.window = w; w.self = w; w.globalThis = w;
  vm.createContext(w);
  ['photo-damage-types.js', 'claim-wording-filter.js', 'photo-report.js'].forEach((f) => vm.runInContext(read(f), w, { filename: f }));
  await w.generatePhotoReport('L1', mode);
  const call = w.calls.find((c) => c[0] === 'renderPdf');
  return { photos: serverDown || !call ? [] : [].concat(...call[1].payload.sections.map((s) => s.photos)), html: serverDown && w.opened[0] ? w.opened[0].html.replace(/<style[\s\S]*?<\/style>/g, '') : '', toasts: w.toasts };
}
const photo = (i, x) => Object.assign({ id: 'p' + i, leadId: 'L1', location: 'Slope ' + i, createdAt: { seconds: 1766000000 + i }, urls: { thumb: `https://cdn.example/${i}t.webp`, med: `https://cdn.example/${i}m.webp`, full: `https://cdn.example/${i}.webp` } }, x);
const guess = { aiSuggestion: { damageType: 'hail', severity: 'severe', caption: 'Hail bruising on three shingles' } };

(async () => {
  console.log('AN INSURANCE REPORT');
  let r = await report([photo(1, guess)], 'adjuster');
  ok('a guess nobody accepted is not printed as the damage', r.photos.length === 1 && r.photos[0].damageType === '' && r.photos[0].severity === '', r.photos[0]);
  ok('nor is the AI caption that names the cause', !/hail/i.test(r.photos[0].caption), r.photos[0].caption);
  ok('the person making the report is told once', r.toasts.filter((t) => /AI/.test(t)).length === 1, r.toasts);
  r = await report([photo(1, guess)], 'adjuster', true);
  ok('the on-screen copy leaves it out too', r.html.length > 500 && !/hail/i.test(r.html) && !/severe/i.test(r.html), (r.html.match(/.{60}(hail|severe).{60}/i) || [r.html.length])[0]);
  r = await report([photo(1, Object.assign({}, guess, { damageType: 'hail', severity: 'moderate', description: 'Counted by hand' }))], 'adjuster');
  ok('what a person picked and typed still prints', /hail/i.test(r.photos[0].damageType) && /moderate/i.test(r.photos[0].severity) && r.photos[0].caption === 'Counted by hand', r.photos[0]);
  ok('and nobody is told anything', !r.toasts.some((t) => /AI/.test(t)), r.toasts);
  r = await report([photo(1, { aiSuggestion: { damageType: 'none', caption: 'Ridge with caps in place' } })], 'adjuster');
  ok('an AI caption that only describes the photo still prints', r.photos[0].caption === 'Ridge with caps in place', r.photos[0].caption);

  console.log('A HOMEOWNER REPORT');
  r = await report([photo(1, { aiSuggestion: { damageType: 'wear', severity: 'minor', caption: 'Worn shingles' } })], 'homeowner');
  ok('is as it was', /worn|wear/i.test(r.photos[0].damageType) && r.photos[0].caption === 'Worn shingles', r.photos[0]);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
