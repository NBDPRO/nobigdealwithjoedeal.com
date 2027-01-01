/**
 * tests/contract-packet-2026-12-29.test.js
 *
 * ADD-05: several papers signed in one sitting from one link (functions/sign-packet.js, flag contractPacket, default OFF).
 * The real createSignPacket / getSignPacket / getSignDocument / submitSignature / cancelSignRequest / createSignRequest run
 * against a stub Firestore and bucket.
 *   A  the rules (pure)
 *   B  making one: the flag, the owner, every paper checked first, all or none
 *   C  signing: one paper at a time, its own copy and digest, never another's; complete only when every required one is
 *   D  ending: turning one off, replacing it, running out: unsigned papers together, signed ones untouched
 *   E  a link to one paper is what it was
 *   F  the page and the picker
 * Synthetic data only. Run: node tests/contract-packet-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const L = require('../functions/sign-packet-logic.js');
const C = require('../docs/pro/js/sign-packet.js');
const Ky = require('../functions/ky-insurance-law.js');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail).slice(0, 700) : '')); }
}

// ── a Firestore and a bucket the real handlers run against ──
const DEL = { __del: true };
const ts = (ms) => ({ toMillis: () => ms, ms });
const clone = (v) => (v && typeof v.toMillis === 'function' ? v : Array.isArray(v) ? v.map(clone) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
function makeDb(seed) {
  const store = new Map(Object.entries(seed));
  let n = 0;
  const put = (prev, patch) => {
    const next = clone(prev || {});
    for (const [k, v] of Object.entries(patch)) {
      const keys = k.split('.'); let o = next;
      while (keys.length > 1) { const h = keys.shift(); o = o[h] = o[h] || {}; }
      if (v === DEL) delete o[keys[0]]; else o[keys[0]] = v;
    }
    return next;
  };
  const ref = (p) => ({ id: p.split('/').pop(), path: p,
    get: async () => ({ exists: store.has(p), data: () => store.get(p), id: p.split('/').pop() }),
    set: async (v, o) => { if (db.failSet && db.failSet(p)) throw new Error('offline'); store.set(p, put(o && (o.merge || o.mergeFields) ? store.get(p) : {}, v)); },
    update: async (v) => { if (!store.has(p)) throw new Error('NOT_FOUND ' + p); store.set(p, put(store.get(p), v)); } });
  const query = (c, ws) => ({ where: (f, _o, v) => query(c, ws.concat([[f, v]])), limit: () => query(c, ws), orderBy: () => query(c, ws),
    add: async (v) => { store.set(c + '/n' + (++n), v); }, doc: (id) => ref(c + '/' + (id || 'n' + (++n))),
    get: async () => ({ docs: [...store].filter(([k, v]) => k.startsWith(c + '/') && k.split('/').length === c.split('/').length + 1 && ws.every(([f, x]) => v[f] === x)).map(([k, v]) => ({ id: k.split('/').pop(), ref: ref(k), data: () => v })) }) });
  const db = { doc: ref, collection: (c) => query(c, []), store, batch: () => { const ops = []; return { set: (r, v, o) => ops.push(() => r.set(v, o)), update: (r, v) => ops.push(() => r.update(v)), commit: async () => { for (const f of ops) await f(); } }; },
    // Writes land only when the function finishes, as in the real one; a read after a write is refused.
    runTransaction: async (fn) => { const w = []; const out = await fn({ get: (r) => { if (w.length) throw new Error('read after write'); return r.get(); }, update: (r, v) => { w.push(() => r.update(v)); }, set: (r, v, o) => { w.push(() => r.set(v, o)); } }); for (const f of w) await f(); return out; } };
  return db;
}
function makeStorage(files) {
  const m = new Map(Object.entries(files)); const st = { files: m, failSave: null };
  st.bucket = () => ({ file: (p) => ({ getMetadata: async () => [{ generation: 1 }], download: async () => { if (!m.has(p)) throw new Error('no object ' + p); return [Buffer.from(m.get(p))]; },
    save: async (buf) => { if (st.failSave && st.failSave(p)) throw new Error('offline'); m.set(p, buf.toString('utf8')); } }) });
  return st;
}
function load(db, storage) {
  class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
  const stubs = {
    'firebase-functions/v2/https': { onCall: (o, h) => h, onRequest: (o, h) => h, HttpsError },
    'firebase-functions/params': { defineSecret: () => ({ value: () => 'stub' }) },
    'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': { getFirestore: () => db, Timestamp: { fromMillis: ts }, FieldValue: { serverTimestamp: () => 'ts', delete: () => DEL } },
    'firebase-admin/storage': { getStorage: () => storage },
    './integrations/upstash-ratelimit': { httpRateLimit: async () => true, clientIpInfo: () => ({ ip: '203.0.113.7', source: 'test' }) },
    './shared': { callableRateLimit: async () => {}, assertNotViewer: (t) => { if (t && t.role === 'viewer') throw new HttpsError('permission-denied', 'viewer'); } },
    './estimate-view-alert': { recordEstimateView: async () => {} },
    './integrations/_shared': { secretOr: (_s, d) => d },
    './messaging-controls': {}, './resend-guard': {},
    './job-spine': { spineAfterRemoteSign: async (_db, info) => { db.spine.push(info.docId); return null; } },
    './esign-io': { retireOtherOffers: async () => ({ envelopes: 0, links: 0 }) },
    './quote-floor': { refusalAtSend: async () => '' },
    './after-signing': { afterSigning: async () => ({ next: ['schedule'] }) },
    './signed-copy-draft': { draftSignedCopy: async () => null, bellText: () => '' },
    './customer-action-push': { pushCustomerAction: async () => {} },
  };
  db.spine = [];
  const cache = {};
  const req = (id) => {
    if (stubs[id]) return stubs[id];
    if (id === './remote-signing' || id === './sign-packet') {
      if (!cache[id]) { const mod = { exports: {} }; cache[id] = mod; new Function('module', 'exports', 'require', src('functions/' + id.slice(2) + '.js'))(mod, mod.exports, req); }
      return cache[id].exports;
    }
    return require(id.charAt(0) === '.' ? path.join(FN, id) : id);
  };
  return { RS: req('./remote-signing'), SPK: req('./sign-packet') };
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const box = (role) => '<div class="nbd-sig-block" data-nbd-sig="' + role + '" data-label="' + role + '" data-required="true"><canvas class="nbd-sig-canvas"></canvas><div class="nbd-sig-controls"><button type="button">Clear</button></div></div>';
const page = (words, b) => '<!DOCTYPE html><html><head></head><body><p>' + words + '</p>' + (b === undefined ? box('homeowner') : b) + '<p>End of ' + words + '</p></body></html>';
/** What the browser sends back: every open pad of the page signed. */
const drawn = (html) => html.replace(/data-required="true"><canvas class="nbd-sig-canvas"><\/canvas>/g, 'data-required="true" data-nbd-sig-finalized="1"><img src="' + PNG + '" class="nbd-sig-img">');
const contract = (words) => page(words + '. Contract price: $1,000', box('homeowner') + Ky.cancelPacketHtml({ sellerName: 'Acme Roofing', sellerAddress: '1 Test St, Sampletown, OH 45000', transactionDate: new Date(2020, 0, 6), state: 'OH' }));

const REP = { uid: 'U1', token: { companyId: 'C', role: 'sales_rep', name: 'Ray' } };
const P = (d) => 'documents/U1/L1/' + d + '.html';
function world(o) {
  o = Object.assign({ flag: true }, o);
  const docs = Object.assign({
    color: { type: 'color_selection', typeName: 'Color selection', html: page('Color: Charcoal') },
    warranty: { type: 'warranty_ack', typeName: 'Warranty acknowledgment', html: page('Warranty terms') },
    change: { type: 'change_order', typeName: 'Change order', html: page('Change order total') },
  }, o.docs);
  const seed = { 'leads/L1': { userId: 'U1', companyId: 'C', firstName: 'Dana', lastName: 'Sample', email: 'dana@example.com' }, 'users/U1': { companyId: 'C' },
    'companyProfile/C': { brand: { legalName: 'Acme Roofing' } }, 'feature_flags/_default': o.flag ? { contractPacket: true } : {} };
  const files = {};
  for (const [id, d] of Object.entries(docs)) { seed['leads/L1/documents/' + id] = Object.assign({ type: d.type, typeName: d.typeName, htmlPath: P(id), status: 'draft' }, d.row); files[P(id)] = d.html; }
  const db = makeDb(seed), st = makeStorage(files), M = load(db, st);
  const call = async (h, auth, data) => { try { return { v: await h({ auth, data, rawRequest: { get: () => 'UA' } }) }; } catch (e) { return { code: e.code, m: e.message }; } };
  const http = async (h, body) => { const r = { status: 200 }; const res = { status: (s) => { r.status = s; return res; }, json: (b) => { r.b = b; }, end: () => {} }; await h({ method: 'POST', body, get: () => 'UA', headers: {} }, res); return r; };
  const w = { db, st, M, tokens: () => [...db.store].filter(([k]) => k.startsWith('doc_sign_tokens/')).map(([k, v]) => Object.assign({ id: k.split('/')[1] }, v)), row: (d) => db.store.get('leads/L1/documents/' + d),
    tok: (d) => w.tokens().filter((t) => t.docId === d).pop(), packets: () => [...db.store].filter(([k]) => k.startsWith('sign_packets/')).map(([, v]) => v), bells: () => [...db.store].filter(([k]) => k.startsWith('notifications/')).map(([, v]) => v),
    make: (papers, auth) => call(M.SPK.createSignPacket, auth === undefined ? REP : auth, { leadId: 'L1', papers }),
    single: (docId, extra) => call(M.RS.createSignRequest, REP, Object.assign({ leadId: 'L1', docId, signerEmail: 'dana@example.com' }, extra)),
    off: (docId) => call(M.RS.cancelSignRequest, REP, { leadId: 'L1', docId }),
    ask: (r) => http(M.SPK.getSignPacket, { packet: (typeof r === 'string' ? r : r.v.signLink).split('packet=').pop() }),
    see: (token) => http(M.RS.getSignDocument, { token }),
    sign: (token, html, extra) => http(M.RS.submitSignature, Object.assign({ token, signedHtml: html }, extra)),
    signPaper: async (p) => { const g = await w.see(p.token); return w.sign(p.token, drawn(g.b.html)); } };
  return w;
}
// ── the signing page itself, sign-page.js + sign-packet-page.js, over a small DOM ──
async function pageRun() {
  const vm = require('vm');
  class N {
    constructor(t) { this.tagName = String(t).toUpperCase(); this.c = []; this.l = {}; this.style = {}; this.a = {}; this.hidden = false; this.disabled = false; this.checked = false; this._t = ''; this.className = ''; this.classList = { add() {}, remove() {}, contains: () => false }; }
    setAttribute(k, v) { this.a[k] = v; } hasAttribute(k) { return k in this.a; } removeAttribute(k) { delete this.a[k]; } focus() {}
    appendChild(x) { x.p = this; this.c.push(x); if (x.src && x.onload) { page.scripts.push(x.src); vm.runInContext(src('docs/pro/' + x.src.split('?')[0]), page.ctx); x.onload(); } return x; }
    replaceChildren(...n) { this.c = []; n.forEach((x) => this.appendChild(x)); }
    addEventListener(e, f, o) { (this.l[e] = this.l[e] || []).push({ f, once: o && o.once }); }
    fire(e) { const l = this.l[e] || []; this.l[e] = l.filter((x) => !x.once); return Promise.all(l.map((x) => x.f({ target: this }))); }
    set textContent(v) { this._t = String(v); this.c = []; } get textContent() { return this._t + this.c.map((x) => x.textContent).join(' '); }
    set innerHTML(v) { this._t = String(v); } get innerHTML() { return this._t; }
    set srcdoc(v) { this.doc = v; page.shown.push(v); } get srcdoc() { return this.doc; }
    querySelector() { return this.c.find((x) => x.className === 'card') || new N('div'); }
    all(f) { return this.c.reduce((o, x) => o.concat(f(x) ? [x] : [], x.all(f)), []); }
  }
  const page = { scripts: [], shown: [], sent: [] };
  const by = {}; const id = (k) => (by[k] = by[k] || new N('div'));
  const stage = new N('div'), bar = new N('div'), head = new N('head');
  const left = { a: 'open', b: 'open' };
  const answer = (fn, b) => {
    if (fn === 'getSignPacket') return Object.values(left).includes('open') ? [200, { papers: [['a', 'Contract'], ['b', 'Warranty']].map(([t, name], i) => Object.assign({ n: i + 1, name, required: true, state: left[t] }, left[t] === 'open' ? { token: 'TOKEN' + t + 'AAAAAAAA' } : {})), companyName: 'Acme', senderName: 'Acme' }] : [410, { reason: 'signed', error: 'x' }];
    if (fn === 'getSignDocument') return [200, { html: '<p>paper ' + b.token[5] + '</p>', docTypeName: 'Doc', companyName: 'Acme', senderName: 'Acme', consent: { required: true, text: 'I agree' } }];
    left[b.token[5]] = 'signed'; return [200, b.token[5] === 'a' ? { ok: true, next: ['schedule'] } : { ok: true, next: [] }];
  };
  const listeners = {};
  const window = { addEventListener: (e, f) => { listeners[e] = f; }, showToast: (m) => { page.toast = m; } };
  const frame = id('spFrame'); frame.contentWindow = { postMessage: () => setImmediate(() => listeners.message({ data: { __nbd_sig: 'finalized', ok: true, html: frame.srcdoc + '<signed>' } })) };
  const document = { readyState: 'complete', head, body: new N('body'), getElementById: id, createElement: (t) => new N(t), querySelector: (s) => (s === '.sp-stage' ? stage : bar), addEventListener() {} };
  page.ctx = vm.createContext({ window, document, console, setTimeout, clearTimeout, setImmediate, URLSearchParams, location: { search: '?packet=PACKETAAAAAAAAAA', hostname: 'x' },
    fetch: async (u, o) => { const fn = u.split('/').pop(), b = JSON.parse(o.body); page.sent.push([fn, b]); const r = answer(fn, b); return { ok: r[0] === 200, status: r[0], json: async () => r[1] }; } });
  const wait = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  vm.runInContext(src('docs/pro/js/after-signing.js'), page.ctx);
  vm.runInContext(src('docs/pro/js/sign-page.js'), page.ctx);
  await wait();
  const panel = stage.c[0], all = bar.c[0], foot = id('spFoot'), submit = id('spSubmit'), box = id('spConsentBox');
  const buttons = () => panel.all((x) => x.tagName === 'BUTTON');
  ok('the page opens on the list, no paper shown', !panel.hidden && /2 papers to sign/.test(panel.textContent) && buttons().length === 2 && page.shown.length === 0 && foot.style.display !== 'flex', panel.textContent);
  buttons()[0].fire('click'); await wait(); await frame.fire('load');
  ok('a paper opens whole, alone, with a way back', panel.hidden && page.shown.length === 1 && /paper a/.test(page.shown[0]) && foot.style.display === 'flex' && all.hidden === false && /Contract \(1 of 2\)/.test(id('spDocName').textContent), id('spDocName').textContent);
  await submit.fire('click'); await wait();
  ok('no signature goes without the consent tick', !page.sent.some((s) => s[0] === 'submitSignature') && /agree to sign electronically/.test(page.toast));
  box.checked = true;
  await submit.fire('click'); await wait();
  const first = page.sent.filter((s) => s[0] === 'submitSignature');
  ok('signed: one submission, for that paper only, then the list again', first.length === 1 && first[0][1].token === 'TOKENaAAAAAAAA' && first[0][1].consent === true && !panel.hidden && buttons().length === 1 && /Signed/.test(panel.textContent) && frame.style.display === 'none' && foot.style.display === 'none', [first, panel.textContent]);
  buttons()[0].fire('click'); await wait(); await frame.fire('load');
  ok('the next paper starts unsigned, the box as the signer left it, Submit ready', /^<p>paper b<\/p>$/.test(page.shown[1]) && box.checked === true && submit.disabled === false && id('spConsent').hidden === false, page.shown[1]);
  await all.fire('click'); await wait();
  ok('back to the list signs nothing', !panel.hidden && page.sent.filter((s) => s[0] === 'submitSignature').length === 1 && buttons().length === 1);
  buttons()[0].fire('click'); await wait(); await frame.fire('load');
  await submit.fire('click'); await wait();
  ok('all signed: done, with the contract\'s next steps', page.sent.filter((s) => s[0] === 'submitSignature').length === 2 && /All done/.test(id('spMsgTitle').textContent) && panel.hidden, id('spMsgTitle').textContent);
  ok('only this kind of link loads the packet page', page.scripts.length === 1 && /sign-packet-page/.test(page.scripts[0]));
}

const pick = (...ids) => ids.map((docId) => ({ docId }));

(async () => {
  console.log('\nA. the rules');
  ok('two to eight different papers, one of them required', L.cleanPapers([{ docId: 'a' }]).error && L.cleanPapers(Array.from({ length: 9 }, (_, i) => ({ docId: 'd' + i }))).error && L.cleanPapers(pick('a', 'a')).error
    && L.cleanPapers([{ docId: '../x' }, { docId: 'b' }]).error && L.cleanPapers([{ docId: 'a', required: false }, { docId: 'b', required: false }]).error && L.cleanPapers(pick('a', 'b')).papers.every((p) => p.required === true));
  const T = (status, extra) => Object.assign({ status, expiresAt: ts(200) }, extra);
  ok('a paper\'s state', L.paperState(T('pending'), {}, 100) === 'open' && L.paperState(T('pending'), {}, 300) === 'closed' && L.paperState(T('signed'), {}, 300) === 'signed' && L.paperState(T('signed', { signedSaveFailed: true }), { signedSaveFailed: true }, 100) === 'unsaved'
    && L.paperState(T('revoked'), {}, 100) === 'closed' && L.paperState(T('pending'), { status: 'signed' }, 100) === 'signed' && L.paperState(null, null, 100) === 'closed');
  const st = (states) => L.stateOf(states.map(([s, required]) => ({ paper: { docId: 'x', token: 't', name: 'n', required }, tok: T(s === 'open' ? 'pending' : s), row: {} })), 100).complete;
  ok('complete only when every required one is signed', st([['signed', true], ['signed', true]]) && st([['signed', true], ['open', false]]) && !st([['signed', true], ['open', true]]) && !st([['signed', true], ['revoked', true]]));

  console.log('\nB. making one');
  {
    const off = world({ flag: false }), r0 = await off.make(pick('color', 'warranty'));
    ok('flag off: refused, nothing made', r0.code === 'failed-precondition' && off.tokens().length === 0 && off.packets().length === 0, r0);
    const w = world();
    ok('not signed in, a viewer, another rep: refused', (await w.make(pick('color', 'warranty'), null)).code === 'unauthenticated' && (await w.make(pick('color', 'warranty'), { uid: 'U1', token: { role: 'viewer' } })).code === 'permission-denied'
      && (await w.make(pick('color', 'warranty'), { uid: 'U9', token: {} })).code === 'permission-denied' && w.tokens().length === 0);
    const r = await w.make([{ docId: 'color' }, { docId: 'warranty' }, { docId: 'change', required: false }]);
    ok('one link', r.v && /^https:\/\/nobigdealwithjoedeal\.com\/pro\/sign\.html\?packet=[A-Z2-9]{24}$/.test(r.v.signLink), r);
    ok('each paper has a link of its own, all ending the same moment, none emailed', w.tokens().length === 3 && new Set(w.tokens().map((t) => t.id)).size === 3 && w.tokens().every((t) => t.status === 'pending' && t.expiresAt.ms === r.v.expiresAt && t.signerEmail === '' && t.deliveryChannel === 'link_only'), w.tokens());
    ok('the answer to the office carries no paper\'s own token', !w.tokens().some((t) => JSON.stringify(r.v).includes(t.id)));
    ok('no document row carries a token either', ['color', 'warranty', 'change'].every((d) => !w.tokens().some((t) => JSON.stringify(w.row(d)).includes(t.id)) && !JSON.stringify(w.row(d)).includes(r.v.signLink.split('=')[1])));
    const g = await w.ask(r);
    ok('the page gets the papers in the office\'s order', g.status === 200 && g.b.papers.map((p) => p.name).join() === 'Color selection,Warranty acknowledgment,Change order' && g.b.papers.map((p) => p.required).join() === 'true,true,false' && g.b.companyName === 'Acme Roofing', g);
    ok('a made-up packet link opens nothing', (await w.ask('ABCDEFGHJKLMNPQRSTUVWXYZ')).status === 404 && (await w.ask('no')).status === 400);
  }
  {
    const w = world({ docs: { signed: { type: 'change_order', typeName: 'Old change order', html: page('x'), row: { status: 'signed', signedAt: 1 } } } });
    const older = (await w.single('color')).v.token;
    const r = await w.make(pick('color', 'signed'));
    ok('one paper that fails stops them all, by name, and no older link is touched', r.code === 'failed-precondition' && /^Old change order: .*already signed.*Nothing was sent\.$/.test(r.m) && w.tokens().length === 1 && w.db.store.get('doc_sign_tokens/' + older).status === 'pending', r);
    const w2 = world({ docs: { plain: { type: 'other', typeName: 'Plain page', html: page('nothing to sign', '') }, ours: { type: 'lien_waiver', typeName: 'Company paper', html: page('ours', box('rep')) } } });
    ok('a paper with no place for the homeowner to sign is refused', /no place for the homeowner to sign/.test((await w2.make(pick('color', 'plain'))).m) && /no place for the homeowner to sign/.test((await w2.make(pick('color', 'ours'))).m) && w2.tokens().length === 0);
    const w3 = world(); w3.db.failSet = (p) => p.startsWith('sign_packets/');
    const r3 = await w3.make(pick('color', 'warranty'));
    ok('a failure half way leaves no live link', r3.code === 'unavailable' && w3.tokens().length === 2 && w3.tokens().every((t) => t.status === 'revoked') && w3.packets().length === 0, r3);
  }

  console.log('\nC. signing');
  {
    const w = world(), r = await w.make([{ docId: 'color' }, { docId: 'warranty' }, { docId: 'change', required: false }]);
    const before = w.st.files.get(P('warranty'));
    let g = await w.ask(r);
    const seen = await w.see(g.b.papers[0].token);
    ok('a paper is shown whole', seen.status === 200 && seen.b.html.includes('Color: Charcoal') && seen.b.html.includes('End of Color') && seen.b.docTypeName === 'Color selection');
    const wrong = await w.sign(g.b.papers[1].token, drawn(seen.b.html));
    ok('one paper\'s signed page is refused for another', wrong.status === 409 || wrong.status === 422, wrong);
    const s1 = await w.signPaper(g.b.papers[0]);
    ok('signing one signs that one alone', s1.status === 200 && s1.b.ok === true && w.row('color').status === 'signed' && w.row('warranty').status === 'draft' && w.st.files.get(P('warranty')) === before && w.tok('warranty').status === 'pending', s1);
    ok('its own digest, evidence and kept original', /^[0-9a-f]{64}$/.test(w.row('color').signedSha256) && w.row('color').signatureEvidence.path === 'remote_link' && w.row('color').signatureEvidence.ua === 'UA' && w.row('color').signatureEvidence.signedSha256 === w.row('color').signedSha256 && w.st.files.has(w.row('color').originalHtmlPath));
    g = await w.ask(r);
    ok('the list says so, and gives no token for a signed paper', g.b.papers[0].state === 'signed' && !('token' in g.b.papers[0]) && g.b.papers[1].state === 'open' && g.b.complete === false && w.packets()[0].status === 'open', g.b);
    ok('a signed paper cannot be signed again', (await w.sign(w.tok('color').id, drawn(seen.b.html))).status === 409);
    await w.signPaper(g.b.papers[1]);
    ok('every required paper signed: complete, and one bell says so', w.packets()[0].status === 'complete' && w.bells().filter((b) => b.type === 'sign_packet_complete').length === 1 && w.bells().filter((b) => b.title === 'Document signed').length === 2, w.bells());
    ok('two signed copies, two digests', w.row('color').signedSha256 !== w.row('warranty').signedSha256);
    g = await w.ask(r);
    ok('the optional one is still there to sign', g.status === 200 && g.b.complete === true && g.b.papers[2].state === 'open', g.b);
    await w.signPaper(g.b.papers[2]);
    g = await w.ask(r);
    ok('all signed: the link says so, once complete is said once', g.status === 410 && g.b.reason === 'signed' && w.bells().filter((b) => b.type === 'sign_packet_complete').length === 1, g);
  }
  {
    const w = world(), r = await w.make(pick('color', 'warranty'));
    let g = await w.ask(r);
    w.st.failSave = (p) => p === P('color');
    const s = await w.signPaper(g.b.papers[0]);
    w.st.failSave = null;
    await w.signPaper(g.b.papers[1]);
    ok('a signature whose copy was not saved does not complete the packet', s.b.saved === false && w.packets()[0].status === 'open' && !w.bells().some((b) => b.type === 'sign_packet_complete'), s);
    g = await w.ask(r);
    ok('... and the page says the signature was received, not that it is recorded', g.status === 410 && g.b.reason === 'signed_unsaved', g);
  }
  {
    // Consent, when the company's flag asks for it: each paper asks and records its own.
    const w = world(); w.db.store.set('feature_flags/_default', { contractPacket: true, docEvidenceFoundation: true });
    const r = await w.make(pick('color', 'warranty')), g = await w.ask(r);
    const p = g.b.papers[1], seen = await w.see(p.token);
    ok('the server asks for the same consent on every paper, and refuses a signature without it', seen.b.consent.required === true && (await w.sign(p.token, drawn(seen.b.html))).status === 422 && w.tok('warranty').status === 'pending');
    await w.sign(p.token, drawn(seen.b.html), { consent: true });
    ok('and keeps the words agreed to with that paper', w.row('warranty').signatureEvidence.consent.agreed === true && w.row('warranty').signatureEvidence.consent.text === seen.b.consent.text);
  }

  {
    // A contract carries its Notice of Right to Cancel: re-dated to the signing day, exactly as on its own link.
    const docs = { contract: { type: 'contract', typeName: 'Contract', html: contract('Contract one') }, contract2: { type: 'contract', typeName: 'Second contract', html: contract('Contract two') } };
    const w = world({ docs });
    ok('two contracts in one link: refused', /one contract/i.test((await w.make(pick('contract', 'contract2'))).m) && w.tokens().length === 0);
    const r = await w.make(pick('contract', 'color')), g = await w.ask(r);
    ok('a contract goes in', r.v && g.b.papers[0].name === 'Contract', r);
    const alone = world({ docs }); const t = (await alone.single('contract')).v.token;
    const both = [await w.see(g.b.papers[0].token), await alone.see(t)];
    ok('it is served word for word as on a link of its own', both[0].b.html === both[1].b.html && Ky.hasCancelPacket(both[0].b.html));
    const s = [await w.sign(g.b.papers[0].token, drawn(both[0].b.html)), await alone.sign(t, drawn(both[1].b.html))];
    const day = (x) => x.replace(/data-nbd-sig-signed-at="[^"]*"/g, '');
    ok('and filed the same: the signed copy, the cancel-by day, the job step', s[0].b.ok && s[1].b.ok && day(w.st.files.get(P('contract'))) === day(alone.st.files.get(P('contract'))) && w.row('contract').cancelBy && w.row('contract').cancelBy === alone.row('contract').cancelBy
      && w.db.spine.join() === 'contract' && w.db.store.get('leads/L1').cancelBy === alone.db.store.get('leads/L1').cancelBy, [s, w.row('contract').cancelBy, alone.row('contract').cancelBy]);
    ok('signing the contract leaves the other papers of its own link open', w.tok('color').status === 'pending' && (await w.ask(r)).b.papers[1].state === 'open');
    const x = world({ docs }), rx = await x.make(pick('contract', 'color'));
    await x.single('contract2');
    ok('a newer contract link closes the packet that held the older contract', (await x.ask(rx)).b.reason === 'superseded' && x.tok('color').status === 'superseded', x.tokens());
    const y = world({ docs }); const oldLink = (await y.single('contract2')).v.token; await y.make(pick('contract', 'color'));
    ok('a packet with a contract closes the customer\'s older contract link, as a single one does', y.db.store.get('doc_sign_tokens/' + oldLink).status === 'superseded');
  }

  console.log('\nD. ending');
  const live = (w) => w.tokens().filter((t) => t.status === 'pending').length;
  {
    const w = world(), r = await w.make(pick('color', 'warranty', 'change')), g = await w.ask(r);
    await w.signPaper(g.b.papers[0]);
    const kept = w.st.files.get(P('color')), row = JSON.stringify(w.row('color'));
    const off = await w.off('change');
    ok('turning off one unsigned paper turns off every unsigned one', off.v && off.v.cancelled === 1 && off.v.packetPapers === 1 && live(w) === 0 && w.tok('warranty').status === 'revoked' && w.row('warranty').signLink.state === 'cancelled', [off, w.tokens()]);
    ok('the signed paper is untouched', w.tok('color').status === 'signed' && w.st.files.get(P('color')) === kept && JSON.stringify(w.row('color')) === row);
    const a = await w.ask(r);
    ok('the link and each paper say cancelled', a.status === 410 && a.b.reason === 'revoked' && (await w.see(g.b.papers[1].token)).b.reason === 'revoked' && (await w.sign(g.b.papers[1].token, drawn(page('Warranty terms')))).status === 410, a);
  }
  {
    const w = world(), r = await w.make(pick('color', 'warranty'));
    const r2 = await w.make(pick('warranty', 'change'));
    ok('a new packet ends the older one, whatever is in it', r2.v.supersededOld === true && (await w.ask(r)).b.reason === 'superseded' && w.tokens().filter((t) => t.docId === 'color').every((t) => t.status === 'superseded') && live(w) === 2 && (await w.ask(r2)).status === 200, w.tokens());
    const w2 = world(); w2.db.store.set('feature_flags/_default', { contractPacket: true, docSignPanelV1: true });
    const q = await w2.make(pick('color', 'warranty'));
    await w2.single('color');
    ok('a new link for one of its papers ends the packet', (await w2.ask(q)).b.reason === 'superseded' && w2.tok('warranty').status === 'superseded' && live(w2) === 1);
  }
  {
    const w = world(), r = await w.make(pick('color', 'warranty')), g = await w.ask(r);
    await w.signPaper(g.b.papers[0]);
    const late = r.v.expiresAt + 1000, now = Date.now;
    Date.now = () => late;
    const a = await w.ask(r), b = await w.see(g.b.papers[1].token);
    Date.now = now;
    ok('run out: the link and the unsigned paper say expired, the signed one stays signed', a.b.reason === 'expired' && b.b.reason === 'expired' && w.row('color').status === 'signed', [a, b]);
  }
  {
    // The customer's portal links are revoked: every pending sign link of the customer goes, a packet's too.
    const w = world(), r = await w.make(pick('color', 'warranty'));
    await w.db.doc('doc_sign_tokens/' + w.tok('color').id).update({ status: 'revoked' });
    ok('a paper closed some other way closes the rest the next time the link is opened', (await w.ask(r)).b.reason === 'revoked' && live(w) === 0 && w.packets()[0].status === 'ended');
  }

  console.log('\nE. a link to one paper');
  {
    const w = world({ flag: false });
    const one = (await w.single('color', { signerName: 'Dana Sample' })).v;
    const t = w.db.store.get('doc_sign_tokens/' + one.token);
    ok('its link, days and row are the ones of before, with no packet on them', /sign\.html\?token=/.test(one.signLink) && !('packetId' in t) && !('deliveryChannel' in t) && t.signerEmail === 'dana@example.com' && [30, 31].includes(Math.round((t.expiresAt.ms - Date.now()) / 86400000)), t);
    const s = await w.sign(one.token, drawn((await w.see(one.token)).b.html));
    ok('it signs as before', s.status === 200 && w.row('color').status === 'signed' && !w.bells().some((b) => b.type === 'sign_packet_complete'), s);
    const again = world({ flag: false }); await again.single('color'); const off = await again.off('color');
    ok('turning it off answers as before', JSON.stringify(Object.keys(off.v)) === JSON.stringify(['ok', 'cancelled', 'signed']), off);
    const RS = w.M.RS;
    ok('nothing new is deployed from remote-signing.js', !Object.keys(RS).includes('_packet') && !Object.keys(w.M.SPK).includes('_packet') && Object.keys(w.M.SPK).join() === 'createSignPacket,getSignPacket');
    // The callable framework passes a second argument; it must never be read as a packet.
    const h = src('functions/remote-signing.js');
    ok('a caller cannot pass itself off as a packet', /\(request\) => signRequest\(request\)\n\);/.test(h) && (await w.single('warranty', { packet: { check: true }, packetId: 'x' })).v.token && !('packetId' in w.tok('warranty')));
  }

  console.log('\nF. the screens');
  {
    const rows = C.choices([{ id: 'a', generated: true, htmlPath: 'x', docType: 'warranty_ack', typeName: 'W', date: new Date(5) }, { id: 'b', generated: true, htmlPath: 'x', docType: 'contract', typeName: 'C', date: new Date(1) },
      { id: 'c', generated: true, htmlPath: 'x', signed: true }, { id: 'd', generated: false, url: 'u' }, { id: 'e', generated: true, htmlPath: null }]);
    ok('the picker offers unsigned papers made here, the contract first, none ticked', rows.map((r) => r.docId).join() === 'b,a' && rows.every((r) => !r.on), rows);
    rows.forEach((r) => { r.on = true; });
    ok('it sends ids and nothing else', JSON.stringify(C.payload('L1', rows)) === JSON.stringify({ leadId: 'L1', papers: [{ docId: 'b', required: true }, { docId: 'a', required: true }] }) && C.payload('L1', rows.slice(0, 1)).error);
    const sp = src('docs/pro/js/sign-page.js'), pp = src('docs/pro/js/sign-packet-page.js');
    ok('an ordinary link never loads the packet page', /var start = packet && !token \? startPacket : load;/.test(sp) && !/sign-packet/.test(src('docs/pro/sign.html')));
    ok('the list signs nothing', !/submitSignature|signedHtml|finalize/.test(pp.replace(/\/\*[\s\S]*?\*\//g, '')));
    ok('the office button only with the flag', /NBDFlags\.enabled\('contractPacket'\)/.test(src('docs/pro/js/customer-documents.js')));
    ok('no client reads or writes a packet', /match \/sign_packets\/\{token\} \{\s*allow read, write: if false;/.test(src('firestore.rules')));
  }

  await pageRun();

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
