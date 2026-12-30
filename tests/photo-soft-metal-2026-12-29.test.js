/**
 * photo-soft-metal-2026-12-29.test.js: soft metal and a hand-counted test square on a photo (flag photoSoftMetal, off).
 *
 *   1. The AI never counts hits: the server drops any sentence that does, on both photo AI doors, flag or no flag.
 *   2. With the flag on for that login the AI may suggest the metal part and that marks can be seen. Nothing else.
 *   3. The form: only a person's own whole number, saved with who and when.
 *   4. The photo report prints both in an insurance report only.
 *
 * The real files run; firebase and the network are stubbed here. The save rules are in
 * tests/firestore-rules.photo-exif-fields.test.js (needs the emulator).
 * Run: node tests/photo-soft-metal-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { read, suite, makeDom, fire, click, ROOT, sliceFn } = require('./lib/src-kit');
const { ok, section, done } = suite('Soft metal and test square on a photo');
const FN = path.join(ROOT, 'functions');

// ── stubs ──────────────────────────────────────────────────────────────
const pass = (a, b) => b || a, quiet = { info() {}, warn() {}, error() {} };
let store = {};
const ref = (p) => ({ path: p, get: async () => ({ exists: !!store[p], data: () => store[p] }), update: async (v) => { store[p] = Object.assign({}, store[p], v); } });
const db = { doc: ref, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
  runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, v) => { store[r.path] = v; }, update: (r, v) => { store[r.path] = Object.assign({}, store[r.path], v); } }) };
const STUBS = {
  'firebase-functions/v2/https': { onRequest: pass, onCall: pass, HttpsError: Error },
  'firebase-functions/v2/firestore': { onDocumentCreated: pass },
  'firebase-functions/params': { defineSecret: () => ({ value: () => 'k' }) },
  'firebase-functions/v2': { logger: quiet },
  'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'now', delete: () => null, increment: (n) => n }, Timestamp: { fromMillis: (n) => n } },
  'firebase-admin/auth': { getAuth: () => ({ verifyIdToken: async () => ({ uid: 'u1' }) }) },
  'firebase-admin/storage': { getStorage: () => ({}) },
  './integrations/sentry': { withSentry: (n, f) => f },
  './shared': { callableRateLimit: async () => {}, assertNotViewer() {} }, '../shared': { requireAuth() {}, viewOnlyRefusal: () => null },
  './_shared': { CORS_ORIGINS: [] },
  '../integrations/upstash-ratelimit': { enforceRateLimit: async () => {}, httpRateLimit: async () => true },
  '../integrations/killswitch': { isAiDisabled: async () => false },
  './ai-gate': { PLATFORM_UID: 'nbd' }, '../ai-gate': { aiGate: async () => ({ ok: true, companyId: 'c1' }) },
};
['./ai-spend', '../ai-spend'].forEach((k) => { STUBS[k] = { recordAiSpend: async () => {}, rowFromAnthropic: () => ({}) }; });
const realLoad = Module._load;
Module._load = function (req, parent) {
  const mine = parent && /[\\/]functions[\\/](handlers[\\/]photo|photo-vision)\.js$/.test(parent.filename || '');
  return mine && STUBS[req] ? STUBS[req] : realLoad.apply(this, arguments);
};
const answer = (o) => ({ ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(8), json: async () => ({ content: [{ type: 'text', text: JSON.stringify(o) }], usage: {} }) });

const SAFE = require(path.join(FN, 'photo-caption-safety.js'));
const PV = require(path.join(FN, 'photo-vision.js'))._test;
const PHOTO = require(path.join(FN, 'handlers', 'photo.js'));
const UI = require(path.join(ROOT, 'docs/pro/js/photo-soft-metal.js'));

async function classify(raw, flags, url) {
  const calls = [];
  store = Object.assign({ 'photos/p1': { userId: 'u1', leadId: 'L1', url: url || 'https://dl.example/a.jpg' } }, flags || {});
  const run = () => PV.classifyPhoto({ db, photoRef: ref('photos/p1'), photo: store['photos/p1'], uid: 'u1', billingKey: 'c1', apiKey: 'k',
    fetchImpl: async (u, init) => { calls.push(JSON.parse(init.body)); return answer(raw); } });
  const out = await run();
  return { s: out.suggestion, system: calls[0] && calls[0].system, run };
}
const RAW = (o) => Object.assign({ phase: 'Before', damageType: 'hail', severity: 'moderate', caption: 'Granule loss on the slope.', confidence: 0.8 }, o);

// ── the browser file on a small page ─────────────────────────────────────
let dom;
function page(o) {
  o = o || {};
  dom = makeDom();
  const writes = [], document = dom.document;
  const w = { document, NBDFlags: { enabled: (n) => n === 'photoSoftMetal' && o.flag !== false }, _user: { uid: 'u1', displayName: o.name === undefined ? 'Sam Rep' : o.name }, _userClaims: { role: o.role || '' }, db: {},
    doc: (x, c, id) => c + '/' + id, serverTimestamp: () => 'SERVER', updateDoc: async (r, v) => { if (o.fail) throw new Error('denied'); writes.push([r, v]); } };
  const ctx = { window: w, setTimeout, clearTimeout, console };
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/js/photo-soft-metal.js'), ctx);
  const box = document.createElement('div');
  document.body.appendChild(box);
  return { w, box, writes };
}
const type = (box, f, v) => { const el = box.querySelector('[data-smx-f="' + f + '"]'); el.value = v; fire(dom, el, 'input'); };
const tick = (box, id, on) => { const el = box.querySelector('[data-smx-seen="' + id + '"]'); el.checked = on !== false; fire(dom, el, 'input'); };
const press = async (box, what) => { click(dom, box.querySelector('[data-smx="' + what + '"]')); await new Promise((r) => setTimeout(r, 0)); };

// ── the photo report ─────────────────────────────────────────────────────
const AT = Date.UTC(2026, 11, 29, 17);
const NOTED = { id: 'a', phase: 'before', url: 'https://dl.example/a.jpg', createdAt: { toMillis: () => AT },
  softMetal: { part: 'gutter', seen: ['dents', 'scrapes'], by: 'u1', byName: 'Sam Rep', at: { toMillis: () => AT } },
  testSquare: { marks: 7, slope: 'Front <b>', widthFt: 10, heightFt: 10, by: 'u1', byName: 'Sam Rep', at: { toMillis: () => AT } } };
async function report(mode, flag, server) {
  const got = { payload: null, html: '', loads: [] };
  const w = { _user: { uid: 'u1', displayName: 'Rep' }, _leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Example', address: '100 Example Lane' }], db: {}, document: { createElement() {}, documentElement: {} },
    where() {}, query() {}, collection() {}, getDocs: async () => ({ docs: [{ id: 'a', data: () => Object.assign({}, NOTED) }] }), NBDDocViewer: { open: (o) => { got.html = o.html || ''; } }, open() {},
    NBDFlags: { enabled: (n) => flag && n === 'photoSoftMetal' }, _functions: {},
    _httpsCallable: () => async (r) => { if (!server) throw new Error('down'); got.payload = r.payload; return { data: { ok: true, url: 'https://files.example/r.pdf', filename: 'r.pdf' } }; } };
  const ctx = { window: w, showToast() {}, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout };
  vm.createContext(ctx);
  const run = (f) => vm.runInContext(read('docs/pro/js/' + f), ctx);
  w.ScriptLoader = { load: async (src) => { got.loads.push(src); if (/photo-soft-metal\.js/.test(src)) run('photo-soft-metal.js'); } };
  ['photo-damage-types.js', 'claim-wording-filter.js', 'photo-report.js'].forEach(run);
  await w.generatePhotoReport('L1', mode, {});
  return got;
}

(async () => {
  section('1. The AI never counts hits');
  const COUNTS = ['12 hail hits on the north slope.', 'Approximately 8 to 10 impact marks visible.', 'A dozen dents on the vent cap.', 'Dozens of small round dents.', 'Hits: 12', 'Marks (9) in chalk.',
    'Hit count is 14.', 'Counted 9 in this area.', '8 per square on the back slope.', 'Ten or more bruises visible.', 'twenty-two strikes', '3 of the hits are circled.', 'One large dent in the gutter.', '10+ hits per test square',
    'There are 7 visible hail strikes', '11 were counted.', '8-10 hits', 'at least fifteen hail marks', '1,200 hits'];
  const FINE = ['Hail bruising visible on the third course, north slope.', 'Finished install — ridge cap closed clean, gutters reattached.', 'Dents visible on the gutter.', '2 vents with dents.', 'Two gutters show dents near the corner.',
    '3-tab shingle impact marks visible.', 'Replace 2-3 damaged shingles', '10 by 10 test square marked in chalk.', '10 ft of gutter with scrapes.', 'Impact marks on 2 vents.', 'Multiple dents on the vent cap.'];
  const missed = COUNTS.filter((s) => SAFE.withoutHitCounts(s) !== ''), lost = FINE.filter((s) => SAFE.withoutHitCounts(s) !== s);
  ok('every way of saying a number of hits is dropped', !missed.length, missed.join(' | '));
  ok('a caption with no count is left exactly as it was', !lost.length, lost.join(' | '));
  ok('only that sentence goes; the rest stays', SAFE.withoutHitCounts('Granule loss on the slope. Approx. 12 hits visible. Chalk line at 1.5 in. from the edge.') === 'Granule loss on the slope. Chalk line at 1.5 in. from the edge.');
  ok('odd input never throws', SAFE.withoutHitCounts(null) === '' && SAFE.withoutHitCounts('') === '');
  let r = await classify(RAW({ caption: 'Granule loss on the slope. 12 hits visible.' }));
  ok('new photo caption: the count never reaches the photo, flag off', r.s.caption === 'Granule loss on the slope.' && store['photos/p1'].aiSuggestion.caption === r.s.caption, JSON.stringify(r.s));
  ok('a count past the 200 character cut leaves no stray number', PV.sanitizeSuggestion({ caption: 'Slope. ' + 'x'.repeat(188) + ' 12 hits here' }).caption === 'Slope.');
  const cacheKey = Object.keys(store).find((k) => /^visionCache\//.test(k));
  store[cacheKey].suggestion.caption = 'Hail marks. 9 hits.';
  r = await r.run();
  ok('a caption cached before this is cleaned on the way out', r.cached === true && r.suggestion.caption === 'Hail marks.');
  store = { 'photos/p1': { userId: 'u1', url: 'https://storage.googleapis.com/b/a.jpg' } };
  const realFetch = global.fetch; let sent = null;
  global.fetch = async () => answer({ damageDetected: true, severity: 'minor', materials: [], observations: ['12 hits on the slope', 'Granule loss'], recommendations: ['Mark the 12 hits in chalk', 'Replace 2-3 damaged shingles'], confidence: 'high' });
  await PHOTO.analyzeRoofPhoto({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { photoId: 'p1' } }, { status() { return this; }, json(v) { sent = v; } });
  global.fetch = realFetch;
  ok('the longer AI look at a photo drops counts too', sent && sent.analysis && sent.analysis.observations.join() === 'Granule loss' && sent.analysis.recommendations.join() === 'Replace 2-3 damaged shingles'
    && store['photos/p1'].aiAnalysis.observations.join() === 'Granule loss', JSON.stringify(sent));

  section('2. The AI suggests, for a login with the flag on');
  const METAL = RAW({ caption: 'Hail hits on the gutter, about an inch wide.', softMetalPart: 'gutter', marksVisible: true });
  const off = await classify(METAL), on = await classify(METAL, { 'feature_flags/u1': { photoSoftMetal: true } });
  ok('flag off: the question to the AI and its answer are what they were', !/softMetalPart/.test(off.system) && !('softMetal' in off.s) && off.s.damageType === 'hail' && off.s.caption === METAL.caption);
  ok('flag on: the part and that marks are visible', /softMetalPart/.test(on.system) && on.system.indexOf(off.system) === 0 && JSON.stringify(on.s.softMetal) === '{"part":"gutter","marks":true}');
  ok('no cause, count or size comes with it', on.s.caption === '' && on.s.damageType === null && on.s.severity === null);
  ok('somebody else\'s flag does nothing', !('softMetal' in (await classify(METAL, { 'feature_flags/u2': { photoSoftMetal: true } })).s));
  ok('it never writes the person\'s fields', !('softMetal' in store['photos/p1']) && !('testSquare' in store['photos/p1']));
  const S = (o) => PV.sanitizeSuggestion(RAW(o), { softMetal: true });
  ok('a part that is not on the list is no suggestion', !('softMetal' in S({ softMetalPart: 'hail hit' })) && S({ softMetalPart: 'hail hit' }).caption !== '');
  ok('only true means marks; a number or a word does not', S({ softMetalPart: 'gutter', marksVisible: 12 }).softMetal.marks === false && S({ softMetalPart: 'gutter', marksVisible: '12 dents' }).softMetal.marks === false);
  ok('a finished gutter keeps its caption', S({ softMetalPart: 'gutter', marksVisible: false, damageType: 'none', caption: 'New gutter hung on the back.' }).caption === 'New gutter hung on the back.');
  ok('the cached copy reads the same', JSON.stringify(PV.sanitizeSuggestion(on.s, { softMetal: true })) === JSON.stringify(on.s));
  const rules = read('firestore.rules'), metalRule = sliceFn(rules, 'softMetalOk') || '';
  ok('server, browser and save rules name the same parts', UI.PARTS.map((p) => p[0]).join() === [...PV.METAL_PARTS].join() && UI.PARTS.every((p) => metalRule.indexOf("'" + p[0] + "'") > 0) && UI.SEEN.every((p) => metalRule.indexOf("'" + p[0] + "'") > 0));

  section('3. The form');
  ok('a whole number and nothing else', UI.whole('7', 0, 999) === 7 && UI.whole(' 0 ', 0, 999) === 0 && ['', '7.5', '-1', 'seven', '1e2', '1000', '7 hits', null].every((v) => UI.whole(v, 0, 999) === null));
  const photo = () => ({ id: 'p1', userId: 'u1', leadId: 'L1', aiSuggestion: { caption: '', softMetal: { part: 'vent_cap', marks: true, count: 12 } } });
  let P = page({ flag: false });
  P.w.NBDSoftMetal.mount(P.box, photo());
  ok('flag off: nothing is drawn', P.box.children.length === 0);
  P = page();
  const ph = photo();
  P.w.NBDSoftMetal.mount(P.box, ph);
  ok('the suggestion says what it is and fills in nothing', /AI suggestion: Vent cap, marks visible\. Check the photo yourself\./.test(P.box.textContent) && !P.box.querySelector('option[selected]') && !/12/.test(P.box.textContent) && P.writes.length === 0);
  ok('the count starts empty, the square at 10 by 10', P.box.querySelector('[data-smx-f="marks"]').getAttribute('value') === '' && P.box.querySelector('[data-smx-f="width"]').getAttribute('value') === '10' && P.box.querySelector('[data-smx-f="height"]').getAttribute('value') === '10');
  await press(P.box, 'use');
  ok('Use it fills the form and saves nothing', !!P.box.querySelector('option[value="vent_cap"][selected]') && P.writes.length === 0 && !P.box.querySelector('[data-smx="use"]'));
  await press(P.box, 'metal');
  ok('it cannot save until the person says what they see', P.writes.length === 0 && /Pick what you see on it\./.test(P.box.textContent));
  tick(P.box, 'nothing'); tick(P.box, 'dents');
  ok('a mark clears "Nothing seen"', P.box.querySelector('[data-smx-seen="nothing"]').checked === false);
  type(P.box, 'marks', '7');
  await press(P.box, 'metal');
  ok('soft metal saves with who and the server\'s time', JSON.stringify(P.writes) === JSON.stringify([['photos/p1', { softMetal: { part: 'vent_cap', seen: ['dents'], by: 'u1', byName: 'Sam Rep', at: 'SERVER' } }]]), JSON.stringify(P.writes));
  ok('a count typed and not saved yet is still there', P.box.querySelector('[data-smx-f="marks"]').getAttribute('value') === '7' && /Not saved yet\./.test(P.box.textContent));
  await press(P.box, 'square');
  ok('no slope: it says so and saves nothing', P.writes.length === 1 && /Say which slope the square is on\./.test(P.box.textContent));
  type(P.box, 'slope', 'Front');
  await press(P.box, 'square');
  ok('the count saves with the slope, the size, who and when', JSON.stringify(P.writes[1]) === JSON.stringify(['photos/p1', { testSquare: { marks: 7, slope: 'Front', widthFt: 10, heightFt: 10, by: 'u1', byName: 'Sam Rep', at: 'SERVER' } }]), JSON.stringify(P.writes[1]));
  ok('and shows who counted', /Counted by Sam Rep on /.test(P.box.textContent) && ph.testSquare.marks === 7);
  await press(P.box, 'square-off');
  ok('Remove clears it', P.writes[2][1].testSquare === null && !/Counted by/.test(P.box.textContent));
  P = page(); P.w.NBDSoftMetal.mount(P.box, photo());
  await press(P.box, 'ignore');
  ok('Ignore takes the suggestion away and writes nothing', !/AI suggestion/.test(P.box.textContent) && P.writes.length === 0);
  for (const [label, o] of [['nobody\'s name to put on it', { name: '' }], ['a save that is refused', { fail: true }]]) {
    P = page(o); const mine = photo(); P.w.NBDSoftMetal.mount(P.box, mine);
    type(P.box, 'marks', '3'); type(P.box, 'slope', 'Back');
    await press(P.box, 'square');
    ok(label + ': it is not saved, and it says so', !P.writes.length && !mine.testSquare && /(Add your name in Settings first|Not saved: denied)/.test(P.box.textContent) && P.box.querySelector('[data-smx-f="marks"]').getAttribute('value') === '3');
  }
  P = page({ role: 'viewer' }); P.w.NBDSoftMetal.mount(P.box, Object.assign(photo(), NOTED));
  ok('a viewer reads it and has no buttons', /7 marks counted/.test(P.box.textContent) && !P.box.querySelector('button'));
  P = page(); P.w.NBDSoftMetal.mount(P.box, Object.assign(photo(), { userId: 'u2' }));
  ok('somebody else\'s photo with nothing on it: nothing is drawn', !P.box.querySelector('button') && !P.box.textContent);

  section('4. The photo report');
  const DAY = new Date(AT).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const LINES = ['Soft metal: Gutter. Seen: dents, scrapes.', 'Test square: 7 marks counted. Slope: Front <b>. Square: 10 ft by 10 ft.', 'Counted by Sam Rep on ' + DAY];
  let g = await report('adjuster', true, true);
  const cell = (x) => x.payload.sections[0].photos[0];
  ok('insurance report: both, and who counted', JSON.stringify(cell(g).factLines) === JSON.stringify(LINES), JSON.stringify(cell(g).factLines));
  g = await report('homeowner', true, true);
  ok('homeowner report: neither', !/Soft metal|Test square|Counted by/.test(JSON.stringify(g.payload)) && !g.loads.length);
  g = await report('adjuster', false, true);
  ok('flag off: the report is what it was', !('factLines' in cell(g)) && !/Soft metal|Counted by/.test(JSON.stringify(g.payload)) && !g.loads.length);
  g = await report('adjuster', true, false);
  ok('the report made on the phone prints them too, escaped', g.html.indexOf('<div class="ph-scale">' + LINES[2] + '</div>') > 0 && g.html.indexOf('Slope: Front &lt;b&gt;.') > 0 && g.html.indexOf('Front <b>') < 0);
  g = await report('homeowner', true, false);
  ok('and not on a homeowner\'s', g.html.length > 1000 && !/Soft metal|Test square:|Counted by/.test(g.html));
  ok('the PDF template prints them in adjuster mode only', /\{\{#if \(eq \.\.\/\.\.\/mode "adjuster"\)\}\}\{\{#each this\.factLines\}\}/.test(read('functions/print/templates/photoReport.hbs')));
  ok('nothing seen says what was looked for', UI.metalLine({ part: 'ac_fins', seen: ['nothing'] }) === 'Soft metal: AC fins. No dents, scrapes or spatter marks seen.');
  ok('a count with no name on it never prints', UI.squareLines({ marks: 7, slope: 'Front' }).length === 0 && UI.squareLines({ marks: '7', byName: 'Sam' }).length === 0);
  ok('one mark is one mark', /^Test square: 1 mark counted\. /.test(UI.squareLines({ marks: 1, slope: 'Back', byName: 'Sam' })[0]));
  done();
})().catch((e) => { console.error(e); process.exit(1); });
