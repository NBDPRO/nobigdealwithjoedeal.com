/**
 * tests/template-sweep-pdfpage-2026-12-22.test.js — the PDF Templates page:
 * what lands on a filled copy, and what the two pages do (docs/pro/js/
 * pdf-templates.js and, for a template, docs/pro/js/esign-setup.js).
 *
 * The real code runs: the real callables (functions/pdf-templates.js) over an
 * in-memory Firestore + Storage, real PDFs through pdf-lib, and the two page
 * modules over a small fake DOM. Fake data only, no network, no browser.
 * Run: node tests/template-sweep-pdfpage-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const kit = require('./lib/doc-evidence-kit');
const { makeDom, fire, click, suite, cssRule } = require('./lib/src-kit');
const PL = require(path.join(FN, 'node_modules', 'pdf-lib'));
const stamp = require(path.join(FN, 'esign-stamp.js'));
const PT = require(path.join(FN, 'pdf-template-logic.js'));
const SHARED = require(path.join(FN, 'shared.js'));

const T = suite('\ntemplate-sweep-pdfpage-2026-12-22 — PDF templates\n');
const ok = T.ok;
const tick = (n) => new Promise((r) => setTimeout(r, n || 0));
const clone = (o) => JSON.parse(JSON.stringify(o));

// ── what a PDF page prints: every text run with its place, size and angle ──
async function runs(bytes, pageIndex) {
  const pdf = await PL.PDFDocument.load(bytes);
  const page = pdf.getPages()[pageIndex || 0];
  const arr = page.node.Contents();
  const streams = arr instanceof PL.PDFArray ? arr.asArray().map((r) => pdf.context.lookup(r)) : [arr];
  const src = streams.map((s) => {
    const raw = Buffer.from(s.getContents());
    try { return zlib.inflateSync(raw).toString('latin1'); } catch (_) { return raw.toString('latin1'); }
  }).join('\n');
  const out = [];
  for (const m of src.matchAll(/BT([\s\S]*?)ET/g)) {
    const size = Number((/\/\S+ ([\d.]+) Tf/.exec(m[1]) || [])[1]);
    const tm = (/([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) Tm/.exec(m[1]) || []).slice(1).map(Number);
    const lines = [...m[1].matchAll(/<([0-9A-Fa-f]*)> Tj/g)].map((h) => new TextDecoder('windows-1252').decode(Buffer.from(h[1], 'hex')));
    out.push({ text: lines.join('\n'), lines: lines.length, size, x: tm[4], y: tm[5], angle: Math.round(Math.atan2(tm[1], tm[0]) * 180 / Math.PI) });
  }
  return { list: out, src, find: (re) => out.find((r) => re.test(r.text)) };
}

async function blankPdf(pages) {
  const d = await PL.PDFDocument.create();
  for (const [w, h, rot] of pages) { const p = d.addPage([w, h]); if (rot) p.setRotation(PL.degrees(rot)); }
  return Buffer.from(await d.save());
}

// ── the real callables over a made-up company ──────────────────────────────
const REP = { uid: 'u1', token: { role: 'company_admin', companyId: 'co-a' } };
const LEADS = {
  'leads/L1': { userId: 'u1', companyId: 'co-a', firstName: 'Robin', lastName: 'Sample', address: '100 Test Rd', city: 'Covington', state: 'KY', zip: '00001' },
  'leads/L2': { userId: 'u1', companyId: 'co-a', firstName: 'Casey', lastName: 'Example', address: '5 Vine St, Sampletown, OH 00002', city: 'Sampletown', state: 'OH', zip: '00002' },
};
function world() {
  const db = kit.makeDb(Object.assign(clone(LEADS), { 'companyProfile/co-a': { brand: { legalName: 'Sample Roofing LLC' }, timezone: 'America/New_York' } }));
  const st = kit.makeStorage();
  const extra = {
    './shared': { callableRateLimit: async () => {}, assertNotViewer: SHARED.assertNotViewer },
    './esign-io': { sha256: (b) => crypto.createHash('sha256').update(b).digest('hex') },
    './card-fee-terms': null,
    'pdf-lib': PL,
  };
  for (const id of ['./esign-stamp', './esign-logic', './pdf-template-logic', './doc-evidence', './ky-insurance-law']) extra[id] = require(path.join(FN, id.slice(2) + '.js'));
  const { fns } = kit.loadHandler('pdf-templates.js', db, st, extra, []);
  const call = async (name, data, who) => clone(await fns[name]({ data, auth: who || REP }));
  return { db, st, call };
}
const box = (id, type, extra) => Object.assign({ id, type, page: 0, x: 72, y: 600, w: 220, h: 18, required: type === 'signature', label: '', role: 'signer' }, extra || {});
async function withTemplate(fields, pages, extra) {
  const W = world();
  const p = 'doc-templates/u1/tpl_test1/template.pdf';
  W.st.files.set(p, await blankPdf(pages || [[612, 792]]));
  await W.call('createPdfTemplate', { templateId: 'tpl_test1', sourcePath: p, title: 'Sample Agreement' });
  await W.call('savePdfTemplate', Object.assign({ templateId: 'tpl_test1', fields: fields.concat([box('sig', 'signature', { y: 100, h: 40 })]) }, extra || {}));
  W.fill = async (leadId, entries) => {
    try {
      const r = await W.call('fillPdfTemplate', { templateId: 'tpl_test1', leadId, entries });
      const env = W.db._get('esign_envelopes/' + r.envelopeId);
      return { env, bytes: W.st.files.get(env.sourcePath), error: '' };
    } catch (e) { return { error: e.message }; }
  };
  return W;
}

// ── a page module over the small fake DOM, calling the real callables ───────
async function openPage(name, W, search, more) {
  const dom = makeDom();
  const { document, El } = dom;
  Object.defineProperty(El.prototype, 'dataset', { configurable: true, get() {
    return new Proxy(this, { get: (n, k) => { const v = n.getAttribute('data-' + String(k)); return v == null ? undefined : v; }, set: (n, k, v) => { n.setAttribute('data-' + String(k), v); return true; } });
  } });
  Object.defineProperty(El.prototype, 'href', { configurable: true, get() { return this.getAttribute('href'); }, set(v) { this.setAttribute('href', v); } });
  // A <select> holds a value only while it has that option.
  const clear = El.prototype._clear;
  El.prototype._clear = function () { clear.call(this); if (this.tagName === 'SELECT') this._v = ''; };
  Object.defineProperty(El.prototype, 'value', { configurable: true,
    get() { return this.tagName === 'SELECT' && !this.children.some((o) => o.attrs && (o._v == null ? o.getAttribute('value') : o._v) === this._v) ? '' : (this._v == null ? '' : this._v); },
    set(v) { this._v = String(v); } });
  const html = fs.readFileSync(path.join(ROOT, 'docs/pro', name + '.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.querySelectorAll('[hidden]').forEach((n) => { n.hidden = true; });
  El.prototype.getContext = () => ({});
  El.prototype.setPointerCapture = () => {};
  const P = { dom, calls: [], fail: {}, win: { listeners: {} }, $: (id) => document.getElementById(id) };
  // The pick of a last day (send-term.js) is its own test; here it stays at 30 days.
  const NBDSendTerm = { field: () => ({ el: document.createElement('div'), ok: () => true, value: () => '' }), ask: async () => ({ validThrough: '' }) };
  const win = Object.assign({ NBDSendTerm,
    document, location: { search: search || '', pathname: '/pro/' + name, href: '' }, crypto: { getRandomValues: (b) => crypto.randomFillSync(b) },
    addEventListener: (t, f) => { (P.win.listeners[t] = P.win.listeners[t] || []).push(f); },
  }, more || {});
  P.window = win;
  const callable = (_f, fn) => async (data) => {
    P.calls.push([fn, clone(data)]);
    if (P.fail[fn]) throw new Error(P.fail[fn]);
    if (fn === 'sendEsignEnvelope') return { data: { link: 'https://example.test/sign/' + data.envelopeId } };
    return { data: await W.call(fn, data) };
  };
  const given = {
    window: win, document, location: win.location, crypto: win.crypto, navigator: {},
    initializeApp: () => ({}), getApps: () => [], initializeAppCheck() {}, ReCaptchaEnterpriseProvider: class {},
    getAuth: () => ({}), onAuthStateChanged: (_a, cb) => { P.booted = Promise.resolve().then(() => cb({ uid: 'u1', getIdTokenResult: async () => ({ claims: REP.token }) })); },
    getStorage: () => ({}), storageRef: (_s, p) => p, uploadBytes: async (p, f) => { W.st.files.set(p, f.bytes); },
    getFunctions: () => ({}), httpsCallable: callable,
    getFirestore: () => ({}), collection: () => ({}), query: () => ({}), where: () => ({}),
    getDocs: async () => ({ docs: W.db._all('leads').map((l) => ({ id: l._id, data: () => l })) }),
    connectEmulatorsIfLocal: async () => {}, emulatorAppCheckIfLocal: async () => false,
    pdfjsLib: win.pdfjsLib || {},
  };
  const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js', name + '.js'), 'utf8').replace(/^import [^;]*;$/gm, '');
  const AsyncFunction = (async () => {}).constructor;
  await new AsyncFunction(...Object.keys(given), src)(...Object.values(given));
  await P.booted;
  P.click = async (n) => { click(dom, n); await tick(5); };
  P.pick = async (id) => { P.$('ptLead').value = id; fire(dom, P.$('ptLead'), 'change'); await tick(); };
  P.type = (id, v) => { P.$(id).value = v; };
  P.status = () => P.$('ptStatus').textContent;
  return P;
}

/** The placement page for the test template; pages render after `delay` ms each. */
async function openPlacement(W, o) {
  const opt = o || {};
  const n = W.db._get('pdfTemplates/tpl_test1').pageCount;
  const page = (i) => ({
    view: [0, 0, 612, 792],
    getViewport: ({ scale }) => ({ width: 612 * scale, height: 792 * scale, convertToViewportPoint: (x, y) => [x * scale, (792 - y) * scale], convertToPdfPoint: (x, y) => [x / scale, 792 - y / scale] }),
    render: () => ({ promise: tick(opt.delay || 0) }),
    getTextContent: async () => ({ items: ((opt.text || [])[i - 1] || []).map((str) => ({ str })) }),
  });
  const P = await openPage('esign-setup', W, '?template=tpl_test1', {
    NBDEsignAutodetect: require(path.join(ROOT, 'docs/pro/js/esign-autodetect.js')),
    pdfjsLib: { GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.resolve({ numPages: n, getPage: async (i) => page(i) }) }) },
  });
  P.status = () => P.$('suStatus').textContent;
  P.pages = () => P.$('suDoc').querySelectorAll('.es-page');
  P.drag = async (target, from, to) => {
    fire(P.dom, target, 'pointerdown', { clientX: from[0], clientY: from[1] });
    fire(P.dom, target, 'pointermove', { clientX: to[0], clientY: to[1] });
    fire(P.dom, target, 'pointerup', { clientX: to[0], clientY: to[1] });
    await tick();
  };
  return P;
}

(async () => {
  T.section('A LINE THAT IS SHRUNK TO FIT STAYS ON ONE LINE');
  {
    // 160pt wide: the address has to shrink, and used to print its zip 24pt lower, over the next line.
    const W = await withTemplate([box('addr', 'text', { fill: 'property_address', w: 160 }), box('n', 'text', { fill: 'homeowner_name', y: 560 })]);
    const r = await W.fill('L1', { homeownerName: 'Robin Sample' });
    const a = (await runs(r.bytes)).find(/Test Rd/);
    ok('the address prints whole, on one line', a && a.text === '100 Test Rd, Covington, KY 00001' && a.lines === 1, JSON.stringify(a));
  }

  T.section('A TURNED PAGE (/Rotate) READS UPRIGHT');
  {
    // The same box as the reader sees it, 230 x 34, in the points of a page turned by `rot`.
    const seen = (rot) => (rot === 90 ? { x: 200, y: 120, w: 34, h: 230 } : rot === 270 ? { x: 200, y: 400, w: 34, h: 230 } : { x: 120, y: 500, w: 230, h: 34 });
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    for (const rot of [0, 90, 180, 270]) {
      const W = await withTemplate([
        Object.assign(box('n', 'text', { fill: 'homeowner_name' }), seen(rot)),
        Object.assign(box('s', 'text', { fill: 'custom_paragraph', label: 'Scope of work', page: 1 }), seen(rot)),
      ], [[612, 792, rot], [612, 792, rot]]);
      const r = await W.fill('L1', { homeownerName: 'Robin Sample', custom: { s: 'Tear off to the deck.\nReplace shingles on every slope.' } });
      ok('/Rotate ' + rot + ': the copy is made', !r.error, r.error);
      if (r.error) continue;
      const n = (await runs(r.bytes, 0)).find(/Robin/);
      const p = (await runs(r.bytes, 1)).list;
      ok('/Rotate ' + rot + ': the name turns with the page, at full size, on one line', (n.angle + 360) % 360 === rot && n.size === 14 && n.text === 'Robin Sample', JSON.stringify(n));
      ok('/Rotate ' + rot + ': the paragraph too', p.length === 2 && p.every((l) => l.angle === n.angle && l.size === p[0].size && l.size >= 9), JSON.stringify(p));
      const b = seen(rot);
      ok('/Rotate ' + rot + ': both start inside the box', [n].concat(p).every((l) => l.x >= b.x && l.x <= b.x + b.w && l.y >= b.y && l.y <= b.y + b.h), JSON.stringify([n].concat(p)));
      const out = await stamp.stampPdf(await blankPdf([[612, 792, rot]]), [Object.assign(box('g', 'signature'), b)], { g: { png: PNG } });
      const src = (await runs(out.bytes)).src;
      const turn = [...src.matchAll(/([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) [-\d.e]+ [-\d.e]+ cm/g)].map((m) => Math.round(Math.atan2(Number(m[2]), Number(m[1])) * 180 / Math.PI)).reduce((x, y) => x + y, 0);
      ok('/Rotate ' + rot + ': the signature turns with the page', (turn + 360) % 360 === rot, 'turned ' + turn);
    }
  }

  T.section('LETTERS THE PDF FONT DOES NOT HAVE');
  {
    const W = await withTemplate([box('n', 'text', { fill: 'homeowner_name' }), box('s', 'text', { fill: 'custom_paragraph', label: 'Scope of work', y: 400, h: 90 })]);
    let r = await W.fill('L1', { homeownerName: 'Łukasz Kőszegi', custom: { s: '• Tear off – all slopes…\n• 5″ gutter, “K” style™' } });
    let p = await runs(r.bytes);
    ok('a name keeps every letter, plain where the font has no accented one', p.list.some((x) => x.text === 'Lukasz Koszegi'), JSON.stringify(p.list.map((x) => x.text)));
    ok('bullets and dots in a scope of work are printed', p.list.some((x) => x.text === '• Tear off - all slopes…') && p.list.some((x) => x.text === '• 5" gutter, "K" style™'), JSON.stringify(p.list.map((x) => x.text)));
    r = await W.fill('L1', { homeownerName: 'José Núñez'.normalize('NFD') });
    p = await runs(r.bytes);
    ok('an accent typed as its own character is kept', p.list.some((x) => x.text === 'José Núñez'), JSON.stringify(p.list.map((x) => x.text)));
    r = await W.fill('L1', { homeownerName: 'Иван Петров' });
    ok('a name the font cannot print at all is refused, never left blank on the copy', /^The homeowner name has letters this PDF can't print\./.test(r.error), r.error || 'a copy was made');
    r = await W.fill('L1', { homeownerName: 'Robin Sample', custom: { s: 'Replace the roof \u{1F44D}' } });
    ok('an emoji is still just left out', !r.error && (await runs(r.bytes)).list.some((x) => x.text.trim() === 'Replace the roof'), r.error);
  }

  T.section('A LINE TOO LONG FOR ITS BOX');
  {
    const W = await withTemplate([
      box('n', 'text', { fill: 'homeowner_name', w: 160 }), box('l', 'text', { fill: 'custom_text', label: 'Shingle color', w: 160, y: 560 }),
    ]);
    const long = 'Robin Sample and Casey Example, trustees of the Sample Family Living Trust, dated the first of January, and their successors in trust';
    let r = await W.fill('L1', { homeownerName: long });
    ok('a name that cannot fit is refused, as a paragraph is', r.error === 'The homeowner name is too long for its box on the template.', r.error || JSON.stringify((await runs(r.bytes)).list));
    r = await W.fill('L1', { homeownerName: 'Robin Sample', custom: { l: long } });
    ok('…and a typed box by the name the rep gave it', r.error === 'The Shingle color is too long for its box on the template.', r.error);
    r = await W.fill('L1', { homeownerName: 'Robin Sample and Casey Example-Sampleton' });
    ok('a long name that still fits is only made smaller', !r.error && (await runs(r.bytes)).list.some((x) => x.lines === 1 && x.size < 10), r.error);
  }

  T.section('THE PROPERTY ADDRESS');
  {
    const cases = [
      ['street, city, state and zip in their own boxes', { address: '100 Test Rd', city: 'Covington', state: 'KY', zip: '00001' }, '100 Test Rd, Covington, KY 00001'],
      ['a street named after the city', { address: '12 Newport Ave', city: 'Newport', state: 'KY', zip: '00001' }, '12 Newport Ave, Newport, KY 00001'],
      ['a street that is only the city\'s name', { address: '65 Hamilton', city: 'Hamilton', state: 'OH', zip: '00002' }, '65 Hamilton, Hamilton, OH 00002'],
      ['one line that already has it all', { address: '5 Vine St, Sampletown, OH 00002', city: 'Sampletown', state: 'OH', zip: '00002' }, '5 Vine St, Sampletown, OH 00002'],
      ['one line with no commas', { address: '5 Vine St Sampletown OH 00002', city: 'Sampletown', state: 'OH', zip: '00002' }, '5 Vine St Sampletown OH 00002'],
      ['one line with the city but no state', { address: '5 Vine St, Sampletown', city: 'Sampletown', state: 'OH', zip: '00002' }, '5 Vine St, Sampletown, OH 00002'],
      ['one line and no other boxes', { address: '5 Vine St, Sampletown, OH' }, '5 Vine St, Sampletown, OH'],
      ['a city with regex characters', { address: '5 Vine St', city: 'St. Test (West)', state: 'OH' }, '5 Vine St, St. Test (West), OH'],
      ['one line with only the state in its own box', { address: '5 Vine St, Sampletown, OH', state: 'OH' }, '5 Vine St, Sampletown, OH'],
      ['nothing on the record', {}, ''],
    ];
    for (const [name, lead, want] of cases) ok(name, PT.propertyAddress(lead) === want, PT.propertyAddress(lead));
  }

  T.section('THE FILL FORM: THE ADDRESS IT OFFERS');
  {
    const W = await withTemplate([box('n', 'text', { fill: 'homeowner_name' }), box('a', 'text', { fill: 'property_address', w: 260, y: 560 })]);
    const P = await openPage('pdf-templates', W, '?use=tpl_test1');
    await P.pick('L1');
    ok('the address box has the city, state and zip', P.$('ptAddress').value === '100 Test Rd, Covington, KY 00001', P.$('ptAddress').value);
    await P.pick('L2');
    ok('an address saved on one line is not doubled', P.$('ptAddress').value === '5 Vine St, Sampletown, OH 00002', P.$('ptAddress').value);
    P.type('ptHomeowner', 'Casey Example');
    await P.click(P.$('ptMake')); await tick(200);
    const env = W.db._all('esign_envelopes')[0];
    ok('…and that is what the copy prints', !!env && !!(await runs(W.st.files.get(env.sourcePath))).list.find((x) => x.text === '5 Vine St, Sampletown, OH 00002'), P.status());
  }

  T.section('THE FILL FORM: ONE CUSTOMER AT A TIME');
  {
    const W = await withTemplate([box('n', 'text', { fill: 'homeowner_name' }), box('a', 'text', { fill: 'property_address', w: 260, y: 560 }), box('p', 'text', { fill: 'contract_price', y: 520 })]);
    const P = await openPage('pdf-templates', W, '?use=tpl_test1');
    await P.pick('L1');
    await P.click(P.$('ptUseRecordName'));
    ok('the record\'s name fills the homeowner box', P.$('ptHomeowner').value === 'Robin Sample');
    P.type('ptPrice', '9000');
    await P.pick('L2');
    ok('another customer picked: the first one\'s record name goes', P.$('ptHomeowner').value === '', P.$('ptHomeowner').value);
    ok('…and what the rep typed stays', P.$('ptPrice').value === '9000');
    await P.pick('L1');
    P.type('ptHomeowner', 'Robin Typed');
    P.type('ptAddress', '1 Typed Ln, Sampletown, OH 00002');
    await P.click(P.$('ptMake')); await tick(200);
    ok('a copy is made for the first customer', P.$('ptResult').hidden === false && /Robin Typed/.test(P.$('ptResultText').textContent), P.status());
    await P.pick('L2');
    ok('after a copy, another customer starts clean: no name, price or address of the first', P.$('ptHomeowner').value === '' && P.$('ptPrice').value === '' && P.$('ptAddress').value === '5 Vine St, Sampletown, OH 00002',
      [P.$('ptHomeowner').value, P.$('ptPrice').value, P.$('ptAddress').value].join(' | '));
    ok('…and the first customer\'s copy and link are put away', P.$('ptResult').hidden === true);
    await P.pick('L1');
    P.type('ptHomeowner', 'Robin Typed'); P.type('ptPrice', '9000');
    await P.click(P.$('ptMake')); await tick(200);
    P.type('ptPrice', 'nine');
    await P.click(P.$('ptMake')); await tick(50);
    ok('a copy that could not be made does not leave the last one on screen', P.$('ptResult').hidden === true && /not an amount/.test(P.status()), P.status());
    await P.click(P.$('ptMakeLink'));
    ok('…so no link can go out for the wrong copy', !P.calls.some((c) => c[0] === 'sendEsignEnvelope'));
    await P.pick('L2');
    ok('…and the next customer still starts clean', P.$('ptHomeowner').value === '' && P.$('ptPrice').value === '', P.$('ptHomeowner').value);
    await P.pick('L1');
    P.type('ptLeadSearch', 'robin'); fire(P.dom, P.$('ptLeadSearch'), 'input');
    ok('typing in the search keeps the picked customer picked', P.$('ptLead').value === 'L1', JSON.stringify(P.$('ptLead').value));
  }

  T.section('YOUR TEMPLATES: SAVING WHEN THE NETWORK DROPS');
  {
    const W = await withTemplate([]);
    const P = await openPage('pdf-templates', W);
    const sig = () => P.$('ptSig_tpl_test1');
    const checks = () => P.$('ptList').querySelectorAll('input').filter((i) => i.type === 'checkbox');
    const saveBtn = () => P.$('ptList').querySelectorAll('button').find((b) => b.textContent === 'Save signature line');
    const flip = async (i) => { checks()[i].checked = !checks()[i].checked; fire(P.dom, checks()[i], 'change'); await tick(20); };
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e.message);
    process.on('unhandledRejection', onUnhandled);
    sig().value = 'by Test Signer, Managing Member';
    await flip(1);
    ok('ticking a box keeps a signature line typed but not saved yet', sig().value === 'by Test Signer, Managing Member', JSON.stringify(sig().value));
    ok('…and saves only the tick', W.db._get('pdfTemplates/tpl_test1').cancelFormsIncluded === true && !W.db._get('pdfTemplates/tpl_test1').signatory);
    await P.click(saveBtn()); await tick(20);
    ok('the signature line saves', W.db._get('pdfTemplates/tpl_test1').signatory === 'by Test Signer, Managing Member' && P.status() === 'Signature line saved.', P.status());
    P.fail = { savePdfTemplate: 'No connection', listPdfTemplates: 'No connection' };
    await flip(1);
    ok('a tick that did not save goes back, and says why', checks()[1].checked === true && P.status() === 'No connection', checks()[1].checked + ' ' + P.status());
    P.fail = { listPdfTemplates: 'No connection' };
    await flip(1);
    ok('a tick that did save says so even when the list cannot reload', checks()[1].checked === false && P.status() === 'Saved.' && W.db._get('pdfTemplates/tpl_test1').cancelFormsIncluded === false, P.status());
    await tick(20);
    process.off('unhandledRejection', onUnhandled);
    ok('no error is left unhandled', unhandled.length === 0, unhandled.join());
  }

  T.section('THE BACK LINK AND THE UPLOAD LINE');
  {
    const css = ['esign', 'pdf-templates'].map((n) => fs.readFileSync(path.join(ROOT, 'docs/pro/css', n + '.css'), 'utf8')).join('\n');
    ok('"Back to the CRM" is not white on the white bar', cssRule(css, '.es-bar').background === '#fff' && cssRule(css, '.pt-back').color !== '#fff', cssRule(css, '.pt-back').color);
    const W = world();
    const P = await openPage('pdf-templates', W);
    P.$('ptFile').files = [{ name: 'One page.pdf', type: 'application/pdf', size: 10, bytes: await blankPdf([[612, 792]]) }];
    fire(P.dom, P.$('ptFile'), 'change'); await tick(50);
    ok('one page is "1 page"', P.status() === 'Template added (1 page). Next, place its fields.', P.status());
  }

  T.section('PLACING BOXES: A CONTRACT WITH ITS OWN CANCELLATION FORMS');
  {
    const form = ['Notice of', 'Cancellation', 'I hereby cancel this transaction.'];
    let P = await openPlacement(await withTemplate([], [[612, 792], [612, 792]], { fields: [] }), { text: [form, form] });
    ok('a new template with both forms in its text starts ticked, so no second dated set is added at signing', P.$('suCancelForms').checked === true);
    await P.click(P.$('suSave')); await tick(20);
    ok('…and Save template keeps it', P.calls.some((c) => c[0] === 'savePdfTemplate' && c[1].cancelFormsIncluded === true), JSON.stringify(P.calls));
    P = await openPlacement(await withTemplate([], [[612, 792], [612, 792]], { fields: [] }), { text: [['Roofing Agreement'], form] });
    ok('a PDF without the two forms starts unticked', P.$('suCancelForms').checked === false);
    P = await openPlacement(await withTemplate([], [[612, 792], [612, 792]]), { text: [form, form] });
    ok('a template already placed and saved keeps what the rep chose', P.$('suCancelForms').checked === false);
  }

  T.section('PLACING BOXES: ZOOMING TWICE');
  {
    const W = await withTemplate([], Array(6).fill([612, 792]), { fields: [box('s', 'signature', { page: 4, h: 40 })] });
    const P = await openPlacement(W, { delay: 60 });
    await P.click(P.$('suZoomIn')); await tick(150);            // the first redraw is under way
    await P.click(P.$('suZoomIn')); await tick(900);
    const at = P.pages().findIndex((p) => p.querySelector('.su-field'));
    ok('zooming twice quickly leaves each page once', P.pages().length === 6, P.pages().length + ' pages');
    ok('…and the box on its own page', at === 4, 'page ' + (at + 1));
  }

  T.section('PLACING BOXES: THE EDGE OF THE PAGE');
  {
    const W = await withTemplate([], Array(6).fill([612, 792]), { fields: [box('s', 'signature', { page: 4, h: 40 })] });
    const P = await openPlacement(W);
    const pw = 336, ph = 792 * 336 / 612;                        // the page on this screen, in px
    const node = () => P.pages()[4].querySelector('.su-field');
    await P.drag(node(), [100, 100], [-900, -900]);
    let f = P.window.__peekFields()[0];
    ok('a box dragged past the edge stops at the edge of the page', f.x >= -0.01 && f.y + f.h <= 792.01, JSON.stringify(f));
    await P.drag(node(), [100, 100], [2000, 3000]);
    f = P.window.__peekFields()[0];
    ok('…on every side', f.x + f.w <= 612.01 && f.y >= -0.01 && f.w === 220 && f.h === 40, JSON.stringify(f));
    await P.drag(node().querySelector('.su-grip'), [100, 100], [3000, 3000]);
    f = P.window.__peekFields()[0];
    ok('a box cannot be stretched off the page', f.x + f.w <= 612.01 && f.y >= -0.01, JSON.stringify(f));
    await P.drag(P.pages()[1].querySelector('.su-page-hit'), [pw - 4, ph - 4], [pw - 4, ph - 4]);
    f = P.window.__peekFields()[1];
    ok('a tap in the corner puts the whole box on the page', f && f.page === 1 && f.x + f.w <= 612.01 && f.y >= -0.01, JSON.stringify(f));
  }

  T.section('PLACING BOXES: LEAVING BEFORE SAVING');
  {
    const W = await withTemplate([], Array(6).fill([612, 792]), { fields: [box('s', 'signature', { page: 4, h: 40 })] });
    const P = await openPlacement(W);
    const leave = () => { const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; (P.win.listeners.beforeunload || []).forEach((f) => f(e)); return e.defaultPrevented; };
    ok('leaving with nothing changed is not stopped', leave() === false);
    await P.drag(P.pages()[1].querySelector('.su-page-hit'), [100, 100], [100, 100]);
    ok('leaving with boxes not saved asks first', leave() === true);
    P.fail = { savePdfTemplate: 'No connection' };
    await P.click(P.$('suSave')); await tick(20);
    ok('…still, when the save failed', leave() === true && P.status() === 'No connection', P.status());
    P.fail = {};
    await P.click(P.$('suSave')); await tick(20);
    ok('…and not once it is saved', leave() === false && W.db._get('pdfTemplates/tpl_test1').fields.length === 2, P.status());
  }

  T.section('PLACING BOXES ON A PHONE');
  {
    const css = ['esign', 'esign-setup'].map((n) => fs.readFileSync(path.join(ROOT, 'docs/pro/css', n + '.css'), 'utf8')).join('\n');
    // A swipe the page may scroll with ends the box being drawn (pointercancel); a tap still places one.
    ok('a swipe scrolls to the other pages', /pan-y/.test(cssRule(css, '.su-work .es-scroll')['touch-action']), cssRule(css, '.su-work .es-scroll')['touch-action']);
    ok('…but not one that moves or stretches a box', (cssRule(css, '.su-field') || {})['touch-action'] === 'none');
    const tools = Object.assign({}, cssRule(css, '.su-tools'), cssRule(css, '.su-tools', { media: 'max-width:560px' }));
    ok('the box buttons take part of the screen and scroll', /auto|scroll/.test(tools['overflow-y'] || '') && parseInt(tools['max-height'], 10) <= 35, JSON.stringify(tools));
    const P = await openPlacement(await withTemplate([], [[612, 792]], { fields: [] }));
    const hit = P.pages()[0].querySelector('.su-page-hit');
    fire(P.dom, hit, 'pointerdown', { clientX: 100, clientY: 300 });
    fire(P.dom, hit, 'pointermove', { clientX: 100, clientY: 290 });
    fire(P.dom, hit, 'pointercancel', { clientX: 100, clientY: 280 });
    ok('a swipe leaves no box and no outline behind', P.window.__peekFields().length === 0 && P.pages()[0].querySelectorAll('.su-ghost').length === 0);
    await P.drag(hit, [150, 200], [150, 200]);
    ok('a tap places one', P.window.__peekFields().length === 1);
  }

  T.section('A PDF THAT ALREADY HAS FILLABLE FIELDS');
  {
    const W = await withTemplate([box('n', 'text', { fill: 'homeowner_name' })]);
    const d = await PL.PDFDocument.create();
    const page = d.addPage([612, 792]);
    const own = d.getForm().createTextField('Printed name');
    own.setText('Printed on the form');
    own.addToPage(page, { x: 72, y: 596, width: 220, height: 26, backgroundColor: PL.rgb(1, 1, 1) });
    W.st.files.set('doc-templates/u1/tpl_test1/template.pdf', Buffer.from(await d.save()));
    const r = await W.fill('L1', { homeownerName: 'Robin Sample' });
    const out = await PL.PDFDocument.load(r.bytes);
    const p = await runs(r.bytes);
    ok('the PDF\'s own field cannot cover the name: it is part of the page, under it', out.getForm().getFields().length === 0 && !((out.getPages()[0].node.Annots() || { size: () => 0 }).size()), out.getForm().getFields().length + ' fields left');
    ok('…drawn before the name', p.src.search(/\/FlatWidget\S* Do/) >= 0 && p.src.search(/\/FlatWidget\S* Do/) < p.src.lastIndexOf('BT') && !!p.find(/^Robin Sample$/), p.src.slice(0, 300));
  }

  //#SECTIONS
  T.done();
})().catch((e) => { console.error(e); process.exit(1); });
