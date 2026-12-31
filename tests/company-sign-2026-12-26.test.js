/**
 * company-sign-2026-12-26.test.js: the rep's side of a document sent by link.
 *   A the company signs its box after the homeowner has (functions/remote-signing.js countersignDocument): only then, only
 *     once, only the company's box, under the signer's own name; the homeowner's copy is kept and nothing else changes.
 *   B a signing link that is out can be cancelled (cancelSignRequest), never after a signature.
 *   C the document's row says what the link is doing, and offers the two buttons only when they apply.
 *   D the page and the server agree on which box is the company's.
 * Run: node tests/company-sign-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : '')); }
}

// ── a Firestore and a bucket the real handlers run against ──
const DEL = { __del: true };
function makeDb(seed) {
  const store = new Map(Object.entries(seed));
  const put = (prev, patch) => {
    const next = JSON.parse(JSON.stringify(prev || {}));
    for (const [k, v] of Object.entries(patch)) {
      const keys = k.split('.');
      let o = next;
      while (keys.length > 1) { const h = keys.shift(); o = o[h] = o[h] || {}; }
      if (v === DEL) delete o[keys[0]]; else o[keys[0]] = v;
    }
    return next;
  };
  const ref = (p) => ({ id: p.split('/').pop(), path: p,
    get: async () => ({ exists: store.has(p), data: () => store.get(p), id: p.split('/').pop() }),
    set: async (v, o) => { store.set(p, put(o && (o.merge || o.mergeFields) ? store.get(p) : {}, v)); },
    update: async (v) => { if (db.failUpdate && db.failUpdate(p, v)) throw new Error('offline'); if (!store.has(p)) throw new Error('NOT_FOUND ' + p); store.set(p, put(store.get(p), v)); } });
  const query = (c, ws) => ({ where: (f, _o, v) => query(c, ws.concat([[f, v]])), limit: () => query(c, ws),
    get: async () => ({ docs: [...store].filter(([k, v]) => k.startsWith(c + '/') && k.split('/').length === 2 && ws.every(([f, x]) => v[f] === x)).map(([k, v]) => ({ id: k.split('/')[1], data: () => v })) }) });
  const db = { doc: ref, collection: (c) => query(c, []), store,
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, v) => r.update(v), set: (r, v, o) => r.set(v, o) }) };
  return db;
}
function makeStorage(files) {
  const m = new Map(Object.entries(files));
  const meta = new Map();
  const gens = new Map();
  const gen = (p) => gens.get(p) || 7; // per object, as the real bucket counts
  const st = { failSave: null, files: m, meta, bucket: () => ({ file: (p) => ({
    getMetadata: async () => [{ generation: gen(p) }],
    download: async () => { if (!m.has(p)) throw new Error('no object ' + p); return [Buffer.from(m.get(p))]; },
    save: async (buf, o) => {
      if (st.failSave && st.failSave(p)) throw new Error('offline');
      if (o.preconditionOpts && o.preconditionOpts.ifGenerationMatch !== gen(p)) throw new Error('precondition');
      m.set(p, buf.toString('utf8')); meta.set(p, o); gens.set(p, gen(p) + 1);
    } }) }) };
  return st;
}
function load(db, storage) {
  class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
  const real = (id) => require(id.charAt(0) === '.' ? path.join(FN, id) : id);
  const stubs = {
    'firebase-functions/v2/https': { onCall: (o, h) => h, onRequest: (o, h) => h, HttpsError },
    'firebase-functions/params': { defineSecret: () => ({ value: () => 'stub' }) },
    'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': { getFirestore: () => db, Timestamp: { fromMillis: (ms) => ({ toMillis: () => ms }) }, FieldValue: { serverTimestamp: () => 'ts', delete: () => DEL } },
    'firebase-admin/storage': { getStorage: () => storage },
    './integrations/upstash-ratelimit': { httpRateLimit: async () => true },
    './shared': { callableRateLimit: async () => {}, assertNotViewer: (t) => { if (t && t.role === 'viewer') throw new HttpsError('permission-denied', 'viewer'); } },
    './estimate-view-alert': { recordEstimateView: async () => {} },
    './integrations/_shared': { secretOr: (_s, d) => d },
    './messaging-controls': {}, './resend-guard': {}, './job-spine': {},
  };
  const run = (file) => { const mod = { exports: {} }; new Function('module', 'exports', 'require', src('functions/' + file))(mod, mod.exports, (id) => stubs[id] || real(id)); return mod.exports; };
  stubs['./signer-stamp'] = run('signer-stamp.js'); // the real one: its switch is off here, so drawing works as it always did
  return run('remote-signing.js');
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const NBD = require(path.join(FN, 'doc-evidence')).NBD_OWNER_UID_FOR_TESTS;
const sha = require(path.join(FN, 'doc-evidence')).sha256Hex;
const box = (role, label, signed) => '<div class="nbd-sig-block" data-nbd-sig="' + role + '" data-label="' + label + '" data-required="true"' + (signed ? ' data-nbd-sig-finalized="1"' : '') + '><div class="nbd-sig-label">' + label + '</div>'
  + (signed ? '<img src="' + PNG + '" class="nbd-sig-img"><div class="nbd-sig-date">Signed December 26, 2026</div>' : '<canvas class="nbd-sig-canvas"></canvas><div class="nbd-sig-controls"><button type="button" data-nbd-sig-action="clear">Clear</button></div>')
  + '</div>';
const html = (o) => '<!DOCTYPE html><html><head></head><body><p>Change order. Total $1,250.00</p>' + box('homeowner', 'Homeowner', o.owner !== false) + box('rep', o.label || 'Authorized Acme Representative', !!o.rep) + '<p>End</p></body></html>';
const P = 'documents/U1/L1/d-1.html';

/** One document of company C (owner uid C) on U1's customer. */
function world(o) {
  o = Object.assign({ tenant: 'C', type: 'change_order' }, o);
  const page = o.html || html(o);
  const db = makeDb(Object.assign({
    'leads/L1': { userId: 'U1', companyId: o.tenant, firstName: 'Dana' }, 'users/U1': { companyId: o.tenant },
    ['companyProfile/' + o.tenant]: { brand: { legalName: 'Acme Roofing' } },
    'leads/L1/documents/d1': Object.assign({ type: o.type, htmlPath: P, status: 'signed', signedAt: 1, companySignOpen: true, signedSha256: sha(page), signatureEvidence: { path: 'remote_link', signedSha256: sha(page) } }, o.row),
  }, o.more));
  const st = makeStorage({ [P]: page });
  const fns = load(db, st);
  const call = async (name, auth, data) => { try { return { v: await fns[name]({ auth: auth && { uid: auth.uid, token: auth }, data: Object.assign({ leadId: 'L1', docId: 'd1' }, data), rawRequest: { get: () => 'Real UA' } }) }; } catch (e) { return { code: e.code, m: e.message }; } };
  return { db, st, page, row: () => db.store.get('leads/L1/documents/d1'), sign: (auth, data) => call('countersignDocument', auth, Object.assign({ png: PNG }, data)), cancel: (auth) => call('cancelSignRequest', auth, {}) };
}
const REP = { uid: 'U1', name: 'Ray <b>Rep</b>', companyId: 'C', role: 'sales_rep' };
const OWNER = { uid: 'C', name: 'Olive Owner', companyId: 'C', role: 'company_admin' };

(async () => {
  console.log('\nA. the company signs its box');
  {
    const w = world();
    const r = await w.sign(REP);
    const after = w.st.files.get(P);
    ok('signed', r.v && r.v.ok === true, r);
    ok('both boxes are final now', (after.match(/data-nbd-sig-finalized="1"/g) || []).length === 2 && !/<canvas|nbd-sig-controls/.test(after));
    ok('under the signer\'s own name, as words', after.includes('By: Ray &lt;b&gt;Rep&lt;/b&gt;'));
    const cut = (h) => h.slice(0, h.indexOf('<div class="nbd-sig-block" data-nbd-sig="rep"')) + h.slice(h.indexOf('<p>End</p>'));
    ok('everything outside that box is byte for byte the homeowner\'s copy', cut(after) === cut(w.page));
    const row = w.row(), cs = row.companySignature;
    ok('the homeowner\'s own signed copy is kept, locked, and named by the record', w.st.files.get(cs.documentPath) === w.page && cs.documentSha256 === sha(w.page)
      && w.st.meta.get(cs.documentPath).metadata.metadata.signed === 'true' && w.st.meta.get(P).metadata.metadata.signed === 'true');
    ok('the row: who, when, from where, and the new digest', cs.byUid === 'U1' && cs.signedAtMs > 0 && cs.ua === 'Real UA' && row.signedSha256 === sha(after) && cs.signedSha256 === sha(after), cs);
    ok('... the homeowner\'s evidence is untouched, and nothing is left waiting', row.signatureEvidence.signedSha256 === sha(w.page) && !('companySignOpen' in row) && !('companySignaturePending' in row), row);
    ok('the signature is stored nowhere else', ![...w.db.store.values()].some((v) => JSON.stringify(v).includes('data:image')));
    const again = await w.sign(REP);
    ok('once: a second signature is refused and changes nothing', again.code === 'failed-precondition' && w.st.files.get(P) === after, again);
  }
  const refused = async (name, w, auth, data, code) => {
    const r = await w.sign(auth, data);
    ok(name, r.code === code && w.st.files.get(P) === w.page && !w.row().companySignature, r);
  };
  await refused('before the homeowner has signed', world({ owner: false, row: { status: 'sent', signedAt: null, signedSha256: null } }), REP, {}, 'failed-precondition');
  await refused('a row that says signed over a document nobody signed', world({ owner: false }), REP, {}, 'failed-precondition');
  await refused('a stored copy that is not the one the homeowner signed', world({ row: { signedSha256: 'f'.repeat(64) } }), REP, {}, 'failed-precondition');
  await refused('nothing drawn', world(), REP, { png: '' }, 'invalid-argument');
  await refused('a "signature" that is not a picture', world(), REP, { png: 'data:image/png;base64,PHN2Zz48L3N2Zz4=' }, 'invalid-argument');
  await refused('markup in place of a picture', world(), REP, { png: PNG + '" onerror="x' }, 'invalid-argument');
  await refused('nobody signed in', world(), null, {}, 'unauthenticated');
  await refused('a viewer', world(), Object.assign({}, REP, { role: 'viewer' }), {}, 'permission-denied');
  await refused('another company', world(), { uid: 'X', companyId: 'X', role: 'company_admin' }, {}, 'permission-denied');
  await refused('a file outside this customer', world({ row: { htmlPath: 'documents/U1/L2/d-1.html' } }), REP, {}, 'failed-precondition');
  await refused('a contract, by a rep who is not the owner or an admin', world({ type: 'contract' }), REP, {}, 'permission-denied');
  ok('a contract, by the company\'s owner', !!(await world({ type: 'contract' }).sign(OWNER)).v);
  {
    const JOE = { uid: NBD, name: 'Joe', companyId: NBD, role: 'admin' };
    const named = 'Jonathan Deal, Managing Member, No Big Deal Solutions LLC';
    let w = world({ tenant: NBD });
    await w.sign(JOE);
    ok('NBD\'s owner signs as "By: Jonathan Deal, Managing Member"', w.st.files.get(P).includes('By: Jonathan Deal, Managing Member'));
    w = world({ tenant: NBD, label: named });
    await w.sign(JOE);
    ok('... and a box that already names him says it once', (w.st.files.get(P).match(/<div[^>]*>[^<]*Jonathan Deal/g) || []).length === 1);
    w = world({ tenant: NBD, label: named });
    const r = await w.sign({ uid: 'U1', name: 'Ray Rep', companyId: NBD, role: 'company_admin' });
    for (const [name, brand] of [['another company', { legalName: 'Acme Roofing', signerTitle: 'President' }], ['a company with no name set', {}]]) {
      const x = world({ tenant: 'C', more: { 'companyProfile/C': { brand } } });
      await x.sign(OWNER);
      const page = x.st.files.get(P);
      ok(name + ': its owner signs under their own name, with nothing of NBD\'s', page.includes('By: Olive Owner') && !/Jonathan|Managing Member|No Big Deal/.test(page.slice(page.indexOf('data-nbd-sig="rep"'))), page.slice(-400));
    }
    ok('nobody else signs in a box that names him', r.code === 'permission-denied' && w.st.files.get(P) === w.page, r);
  }
  {
    const w = world();
    w.st.failSave = (p) => p === P;
    const r = await w.sign(REP);
    ok('the signed copy could not be saved: said so, the homeowner\'s copy unchanged', r.code === 'unavailable' && w.st.files.get(P) === w.page && !w.row().companySignature, r);
    w.st.failSave = null;
    ok('... and signing again works', !!(await w.sign(REP)).v && !!w.row().companySignature);
  }
  {
    const w = world();
    w.db.failUpdate = (p, v) => 'companySignature' in v;
    const r = await w.sign(REP);
    const once = w.st.files.get(P);
    w.db.failUpdate = null;
    const r2 = await w.sign(REP);
    ok('the record could not be written: the next try finishes it, without a second signature', r.code === 'unavailable' && !!r2.v && w.st.files.get(P) === once && w.row().companySignature.signedSha256 === sha(once), [r, r2]);
  }

  console.log('\nB. cancelling a link');
  const link = (over) => Object.assign({ leadId: 'L1', docId: 'd1', ownerUid: 'U1', status: 'pending' }, over);
  {
    const w = world({ owner: false, row: { status: 'sent', signedAt: null, signedSha256: null, companySignOpen: null, signLink: { state: 'out', madeAtMs: 1 } },
      more: { 'doc_sign_tokens/T1': link(), 'doc_sign_tokens/T2': link({ docId: 'd2' }), 'doc_sign_tokens/T3': link({ status: 'superseded' }) } });
    const r = await w.cancel(REP);
    const T = (n) => w.db.store.get('doc_sign_tokens/' + n);
    ok('this document\'s live link is off, and the record of it stays', r.v && r.v.cancelled === 1 && T('T1').status === 'revoked' && T('T1').revokedBy === 'U1', r);
    ok('... no other link is touched', T('T2').status === 'pending' && T('T3').status === 'superseded');
    ok('... the row says cancelled and is a draft again', w.row().signLink.state === 'cancelled' && w.row().signLink.madeAtMs === 1 && w.row().status === 'draft', w.row());
    ok('another company cannot', (await w.cancel({ uid: 'X', companyId: 'X', role: 'company_admin' })).code === 'permission-denied');
    ok('a viewer cannot', (await w.cancel(Object.assign({}, REP, { role: 'viewer' }))).code === 'permission-denied');
  }
  {
    const w = world({ more: { 'doc_sign_tokens/T1': link({ status: 'signed' }) } });
    const r = await w.cancel(REP);
    ok('a signed document stays signed', r.v && r.v.signed === true && r.v.cancelled === 0 && w.db.store.get('doc_sign_tokens/T1').status === 'signed' && w.row().status === 'signed' && !w.row().signLink, r);
  }

  console.log('\nC. what the row says');
  {
    const now = Date.now(), day = 86400000, last = now - 3 * day;
    const paint = async (rows) => {
      const list = { innerHTML: '' };
      const win = { _customerId: 'L1', db: {}, collection: (...a) => a.slice(1).join('/'), getDocs: async () => ({ docs: rows.map((r, i) => ({ id: 'd' + i, data: () => Object.assign({ type: 'change_order', typeName: 'Change Order', filename: 'a.pdf', htmlPath: P }, r) })) }) };
      Object.assign(win, { window: win, document: { addEventListener() {}, getElementById: (id) => (id === 'docList' ? list : null) }, console, URLSearchParams, setTimeout, addEventListener() {} });
      vm.runInNewContext(src('docs/pro/js/customer-documents.js'), win);
      const api = Object.values(win).find((v) => v && typeof v === 'object' && typeof v.load === 'function');
      await api.load('L1');
      const items = list.innerHTML.split('<div class="doc-item"').slice(1);
      return rows.map((_, i) => items.find((h) => h.includes('data-doc-id="d' + i + '"')) || '');
    };
    const out = { state: 'out', madeAtMs: now, expiresAtMs: now + day, openedAtMs: null };
    const r = await paint([
      { signLink: out }, { signLink: Object.assign({}, out, { openedAtMs: now }) }, { signLink: Object.assign({}, out, { expiresAtMs: now - 1 }) },
      { signLink: Object.assign({}, out, { state: 'cancelled', cancelledAtMs: now }) }, { signLink: Object.assign({}, out, { state: 'replaced' }) },
      { status: 'signed', signedAt: new Date(), companySignOpen: true, signLink: out }, { status: 'signed', signedAt: new Date(), companySignature: { byUid: 'U1', signedAtMs: last }, signLink: out }, { status: 'draft' }, { status: 'sent' },
      { type: 'scope_of_work', status: 'signed', signedAt: new Date(), companySignOpen: true },
    ]);
    const says = (i, re) => re.test(r[i]);
    const cancel = (i) => /data-doc-unlink=/.test(r[i]), cosign = (i) => /data-doc-cosign=/.test(r[i]);
    ok('a link that is out: made, not opened yet, can be cancelled', says(0, /Signing link made .*, not opened yet/) && cancel(0) && !cosign(0), r[0]);
    ok('opened: when, and not signed yet', says(1, /Link opened .*, not signed yet/) && cancel(1));
    ok('expired, cancelled or replaced: says so, nothing to cancel', says(2, /link expired/) && says(3, /link cancelled/) && says(4, /newer contract replaced it/) && ![2, 3, 4].some(cancel));
    ok('signed by the homeowner: your signature is next, with the button, and no link line', says(5, /✓ Signed .*Not in effect yet\. Your signature is next/) && cosign(5) && !cancel(5) && !says(5, /[Ll]ink (made|opened)/));
    ok('only a change order says it is not in effect yet', says(9, /✓ Signed .*Your signature is next/) && !says(9, /in effect/));
    ok('the button is about the link, never the contract', says(0, /Turn off signing link</) && !/>Cancel/.test(r[0]));
    ok('both signed, on the day of the last signature', says(6, /✓ Both signed/) && r[6].includes('Both signed ' + new Date(last).toLocaleDateString()) && !cosign(6) && !cancel(6));
    ok('a document with no link reads as before', !/link/i.test((/doc-date">([^<]*)/.exec(r[7]) || [])[1]) && says(8, /Awaiting signature/) && !cancel(7) && !cosign(7));
  }

  {
    // View, with the server's answer, the loader and the viewer faked around it.
    const open = async (load) => {
      const seen = { opened: null, clicks: [], toasts: [] };
      const strip = { parseFromString: (h) => ({ querySelectorAll: () => [], documentElement: { outerHTML: h.replace(/data-nbd-sig=/g, 'x=') } }) };
      const win = { _functions: {}, _httpsCallable: () => async () => ({ data: { html: html({}), typeName: 'Change Order' } }), NBDDocViewer: { open: (v) => { seen.opened = v; } }, ScriptLoader: { load: async (f) => { if (await load(f)) vm.runInNewContext(src('docs/pro/' + f.split('?')[0]), win); } }, showToast: (m) => seen.toasts.push(m),
        document: { addEventListener: (t, f) => { if (t === 'click') seen.clicks.push(f); }, getElementById: () => null }, console: { log() {}, warn() {}, error() {} }, setTimeout, DOMParser: function () { return strip; } };
      win.window = win;
      vm.runInNewContext(src('docs/pro/js/customer-documents.js'), win);
      Object.assign(win, { _customerId: 'L1', _customerDocs: [{ id: 'd1', signed: true, status: 'signed', docType: 'change_order' }] });
      const btn = { textContent: 'View', getAttribute: (k) => (k === 'data-doc-view' ? 'd1' : null) };
      seen.clicks[0]({ target: { closest: (s) => (s.includes('[data-doc-view]') ? btn : null) }, preventDefault() {} });
      for (let i = 0; i < 20 && !seen.opened; i++) await new Promise((r) => setTimeout(r, 5));
      return seen;
    };
    const s = await open(async (f) => { if (f.startsWith('js/company-sign')) throw new Error('offline'); return 'run'; });
    ok('the signing helper could not load: the signed copy still opens, with no pad', !!s.opened && !s.opened.onSave && !s.opened.action && !/data-nbd-sig=/.test(s.opened.html), s);
  }

  console.log('\nD. one reading of whose box it is');
  {
    const re = (file) => (/(\/\(\^\|\[\^a-z\]\)\(rep\|[^;]*\/i);/.exec(src(file)) || [])[1];
    ok('the page and the server hold the same pattern', !!re('docs/pro/js/company-sign.js') && re('docs/pro/js/company-sign.js') === re('functions/remote-signing.js'), [re('docs/pro/js/company-sign.js'), re('functions/remote-signing.js')]);
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
