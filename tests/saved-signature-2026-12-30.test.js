/**
 * saved-signature-2026-12-30.test.js: a person's own saved signature (flag savedSignature, OFF).
 *   A passkey-check.js: a check counts only from our site, for this challenge, with the person verified, on their own key.
 *   B signer-stamp.js: saving, looking and removing; the picture never comes back without a check.
 *   C countersignDocument with it: one check, one document, the words that were on screen, only the papers on the list.
 *   D nobody else reads it: the rules deny it, erasure takes it, the export leaves it out.
 *   E the page: off by default, asks for the check on every use, and offers one tap only where the server allows it.
 * Every key is made here at runtime and the signature is a made-up scribble. Run: node tests/saved-signature-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PK = require(path.join(FN, 'passkey-check'));
const DE = require(path.join(FN, 'doc-evidence'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : '')); }
}

// ── a phone: one key, and the answers it gives ──
const SITE = 'nobigdealwithjoedeal.com', ORIGIN = 'https://' + SITE;
const u = (b) => Buffer.from(b).toString('base64url');
const sha = (b) => crypto.createHash('sha256').update(b).digest();
function phone(kind) {
  const pair = kind === 'rsa' ? crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }) : crypto.generateKeyPairSync('ec', { namedCurve: kind || 'prime256v1' });
  const id = crypto.randomBytes(16);
  const answer = (type, challenge, o) => {
    o = Object.assign({ origin: ORIGIN, site: SITE, flags: type === 'webauthn.create' ? 0x4d : 0x05 }, o);
    const clientData = Buffer.from(JSON.stringify({ type: o.type || type, challenge, origin: o.origin, crossOrigin: !!o.cross }));
    const len = Buffer.alloc(2); len.writeUInt16BE(id.length);
    const authData = Buffer.concat([sha(o.site), Buffer.from([o.flags]), Buffer.alloc(4)].concat(type === 'webauthn.create' ? [Buffer.alloc(16), len, id, Buffer.from('cose')] : []));
    return { id: u(id), clientData: u(clientData), authData: u(authData), signature: u(crypto.sign('sha256', Buffer.concat([authData, sha(clientData)]), pair.privateKey)) };
  };
  return {
    make: (challenge, o) => { const a = answer('webauthn.create', challenge, o); delete a.signature; return Object.assign(a, { alg: kind === 'rsa' ? -257 : -7, spki: u(pair.publicKey.export({ type: 'spki', format: 'der' })) }); },
    use: (challenge, o) => answer('webauthn.get', challenge, o),
  };
}

// ── a made-up scribble as a real PNG ──
function png(seed) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const h = Buffer.alloc(4), e = Buffer.alloc(4), body = Buffer.concat([Buffer.from(t), d]); h.writeUInt32BE(d.length); e.writeUInt32BE(crc(body)); return Buffer.concat([h, body, e]); };
  const w = 60, h = 20, head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 0;
  const rows = [];
  for (let y = 0; y < h; y++) { const r = Buffer.alloc(w + 1, 255); r[0] = 0; for (let x = 0; x < w; x++) if (Math.round(10 + 7 * Math.sin((x + seed) / 5)) === y) r[x + 1] = 0; rows.push(r); }
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', require('zlib').deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
const SCRIBBLE = png(0), OTHER = png(9);

// ── a Firestore and a bucket the real handlers run against ──
const DEL = { __del: true };
function makeDb(seed) {
  const store = new Map(Object.entries(seed));
  let n = 0;
  const put = (prev, patch) => { const next = JSON.parse(JSON.stringify(prev || {})); for (const [k, v] of Object.entries(patch)) { if (v === DEL) delete next[k]; else next[k] = v; } return next; };
  const ref = (p) => ({ id: p.split('/').pop(), path: p,
    get: async () => ({ exists: store.has(p), data: () => store.get(p), id: p.split('/').pop() }),
    set: async (v, o) => { store.set(p, put(o && o.merge ? store.get(p) : {}, v)); },
    delete: async () => { store.delete(p); },
    update: async (v) => { if (!store.has(p)) throw new Error('NOT_FOUND ' + p); store.set(p, put(store.get(p), v)); } });
  const query = (c) => ({ where: () => query(c), limit: () => query(c), get: async () => ({ docs: [] }), add: async (v) => { store.set(c + '/n' + (++n), v); } });
  return { doc: ref, collection: query, store,
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, v) => r.update(v), set: (r, v, o) => r.set(v, o), delete: (r) => r.delete() }) };
}
function makeStorage(files) {
  const m = new Map(Object.entries(files)), gens = new Map(), gen = (p) => gens.get(p) || 7;
  return { files: m, bucket: () => ({ file: (p) => ({ getMetadata: async () => [{ generation: gen(p) }],
    download: async () => { if (!m.has(p)) throw new Error('no object'); return [Buffer.from(m.get(p))]; },
    save: async (buf) => { m.set(p, buf.toString('utf8')); gens.set(p, gen(p) + 1); } }) }) };
}
class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const LOGS = [];
function load(file, db, storage, also) {
  const log = (...a) => { LOGS.push(JSON.stringify(a)); };
  const stubs = Object.assign({
    'firebase-functions/v2/https': { onCall: (o, h) => Object.assign(h, { opts: o }), onRequest: (o, h) => h, HttpsError },
    'firebase-functions/params': { defineSecret: () => ({ value: () => 'stub' }) },
    'firebase-functions/v2': { logger: { info: log, warn: log, error: log } },
    'firebase-admin/firestore': { getFirestore: () => db, Timestamp: { fromMillis: (ms) => ({ toMillis: () => ms }) }, FieldValue: { serverTimestamp: () => 'ts', delete: () => DEL } },
    'firebase-admin/storage': { getStorage: () => storage },
    './integrations/upstash-ratelimit': { httpRateLimit: async () => true },
    './shared': { callableRateLimit: async () => {}, assertNotViewer: (t) => { if (t && t.role === 'viewer') throw new HttpsError('permission-denied', 'viewer'); } },
    './estimate-view-alert': { recordEstimateView: async () => {} }, './integrations/_shared': { secretOr: (_s, d) => d },
    './messaging-controls': {}, './resend-guard': {}, './job-spine': {},
  }, also);
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', src('functions/' + file))(mod, mod.exports, (id) => stubs[id] || require(id.charAt(0) === '.' ? path.join(FN, id) : id));
  return mod.exports;
}

const box = (role, label, signed) => '<div class="nbd-sig-block" data-nbd-sig="' + role + '" data-label="' + label + '" data-required="true"' + (signed ? ' data-nbd-sig-finalized="1"' : '') + '><div class="nbd-sig-label">' + label + '</div>'
  + (signed ? '<img src="' + OTHER + '" class="nbd-sig-img"><div class="nbd-sig-date">Signed December 30, 2026</div>' : '<canvas class="nbd-sig-canvas"></canvas>') + '</div>';
const PAGE = '<!DOCTYPE html><html><head></head><body><p>Material choices, 12 Made Up Lane, caf\u00e9</p>' + box('homeowner', 'Homeowner', true) + box('rep', 'Authorized Acme Representative', false) + '<p>End</p></body></html>';
const FILE = (d) => 'documents/U1/L1/' + d + '.html';
const seen = (s) => DE.sha256Hex(s);
const REP = { uid: 'U1', name: 'Ray Rep', companyId: 'C', role: 'sales_rep' };
const BOSS = { uid: 'C', name: 'Olive Owner', companyId: 'C', role: 'company_admin' };
const MATE = { uid: 'U2', name: 'Mo Mate', companyId: 'C', role: 'company_admin' };

function world(o) {
  o = Object.assign({ on: true, type: 'material_selection' }, o);
  const row = (d) => ({ type: o.type, userId: 'U2', htmlPath: FILE(d), status: 'signed', signedAt: 1, companySignOpen: true, signedSha256: seen(PAGE), signatureEvidence: { path: 'remote_link', signedSha256: seen(PAGE) } });
  const db = makeDb({ 'leads/L1': { userId: 'U1', companyId: 'C' }, 'users/U1': { companyId: 'C' }, 'users/U2': { companyId: 'C' }, 'companyProfile/C': { brand: { legalName: 'Acme Roofing' } },
    'leads/L1/documents/d1': row('d1'), 'leads/L1/documents/d2': row('d2'), 'feature_flags/U1': { savedSignature: o.on }, 'feature_flags/C': { savedSignature: o.on }, 'feature_flags/U2': { savedSignature: o.on } });
  const st = makeStorage({ [FILE('d1')]: PAGE, [FILE('d2')]: PAGE });
  const SS = load('signer-stamp.js', db, st), RS = load('remote-signing.js', db, st, { './signer-stamp': SS });
  const run = async (fn, auth, data) => { try { return { v: await fn({ auth: auth && { uid: auth.uid, token: auth }, data, rawRequest: { get: () => 'Real UA' } }) }; } catch (e) { return { code: e.code, m: e.message }; } };
  const w = { db, st, SS, own: (who, data) => run(SS.signerStamp, who, data),
    save: async (who, ph, what, img, bend) => {
      const q = (await w.own(who, { action: 'ask', purpose: 'save', what })).v || {};
      return w.own(who, { action: 'save', what, png: img || SCRIBBLE, proof: q.keyId ? ph.use(q.challenge, bend) : ph.make(q.challenge, bend) });
    },
    ask: async (who, doc, words) => ((await w.own(who, { action: 'ask', purpose: 'stamp', leadId: 'L1', docId: doc || 'd1', seenSha256: seen(words || PAGE) })).v || {}).challenge,
    sign: (who, proof, doc, words) => run(RS.countersignDocument, who, { leadId: 'L1', docId: doc || 'd1', saved: true, seenSha256: seen(words || PAGE), proof }),
    askDraw: async (who, doc, words) => (await w.own(who, { action: 'ask', purpose: 'draw', leadId: 'L1', docId: doc || 'd1', seenSha256: seen(words || PAGE) })).v || {},
    draw: (who, proof, doc, words) => run(RS.countersignDocument, who, Object.assign({ leadId: 'L1', docId: doc || 'd1', png: OTHER }, proof ? { seenSha256: seen(words || PAGE), proof } : {})),
    row: (d) => db.store.get('leads/L1/documents/' + (d || 'd1')), mine: (id) => db.store.get('signer_stamps/' + (id || 'U1')) };
  return w;
}

(async () => {
  console.log('\nA. was the person there?');
  for (const kind of ['prime256v1', 'rsa']) {
    const p = phone(kind), c = PK.newChallenge(), base = { challenge: c, rpId: SITE, origins: [ORIGIN] };
    const made = PK.verifyNewKey(Object.assign(p.make(c), base));
    ok(kind + ': a new key is taken, then its check holds', made.ok && PK.verifyUse(Object.assign(p.use(c), base, { key: made.key })).ok, made);
    const no = (name, over, why, ph) => { const r = PK.verifyUse(Object.assign((ph || p).use(over.challenge || c, over), base, { key: made.key })); ok('  refused: ' + name, r.ok === false && r.reason === why, r); };
    no('present but not verified', { flags: 0x01 }, 'not_verified');
    no('another challenge', { challenge: PK.newChallenge() }, 'challenge');
    no('made on another site', { origin: 'https://nobigdealwithjoedeal.com.evil.test' }, 'origin');
    no('made inside another site\'s frame', { cross: true }, 'origin');
    no('for another domain', { site: 'evil.test' }, 'site');
    no('another person\'s key', {}, 'other_key', phone());
    const swapped = Object.assign(phone().use(c), base, { key: made.key }); swapped.id = made.key.id;
    ok('  refused: their key\'s name on another key\'s signature', PK.verifyUse(swapped).reason === 'signature');
    ok('  refused: a "new key" answer used as a check', PK.verifyUse(Object.assign(p.make(c), { signature: u('x') }, base, { key: made.key })).reason === 'type');
    ok('  refused: a new key made without the person verified', PK.verifyNewKey(Object.assign(p.make(c, { flags: 0x49 }), base)).reason === 'not_verified');
    ok('  refused: a new key that lives on one device alone', PK.verifyNewKey(Object.assign(p.make(c, { flags: 0x45 }), base)).reason === 'one_device');
  }
  ok('a key of a kind we don\'t read is refused', PK.verifyNewKey(Object.assign(phone('secp256k1').make('abc'), { challenge: 'abc', rpId: SITE, origins: [ORIGIN] })).reason === 'key_type');
  ok('rubbish is refused, never thrown', [null, 5, {}, 'x', '=='].every((v) => PK.verifyUse({ id: 'a', clientData: v, authData: v, signature: v, challenge: 'c', rpId: SITE, origins: [ORIGIN], key: { id: 'a', alg: -7, spki: 'x' } }).ok === false));

  console.log('\nB. saving it');
  {
    const w = world(), p = phone();
    let r = await w.save(REP, p, 'signature');
    ok('the first save takes the picture and the key', r.v && r.v.signature.savedAtMs > 0 && r.v.initials === null && w.mine().signature.png === SCRIBBLE && !!w.mine().key, r);
    ok('... answers with dates, never the picture', !JSON.stringify(r).includes('data:image') && !JSON.stringify(await w.own(REP, { action: 'get' })).includes('data:image'));
    ok('... and rings the bell, without the picture', [...w.db.store].some(([k, v]) => k.startsWith('notifications/') && v.userId === 'U1' && /was saved/.test(v.message) && !JSON.stringify(v).includes('data:image')));
    ok('... and leaves a line no browser can clear, saying a new key was set up', [...w.db.store].some(([k, v]) => k.startsWith('audit_log/') && v.kind === 'saved_signature.saved' && v.newKey === true && v.byUid === 'U1'));
    r = await w.save(REP, phone(), 'initials', OTHER);
    ok('initials on a login someone else is holding: refused, nothing kept', r.code === 'permission-denied' && !w.mine().initials, r);
    r = await w.save(REP, p, 'initials', OTHER);
    ok('initials with their own check: kept', r.v && r.v.initials && w.mine().initials.png === OTHER, r);
    r = await w.own(REP, { action: 'show', proof: p.use('nothing-asked') });
    ok('looking without a check asked for: refused', r.code === 'deadline-exceeded', r);
    const q = (await w.own(REP, { action: 'ask', purpose: 'show', what: 'signature' })).v;
    const proof = p.use(q.challenge);
    r = await w.own(REP, { action: 'show', proof });
    ok('looking with their own check: the picture', r.v && r.v.png === SCRIBBLE, r);
    r = await w.own(REP, { action: 'show', proof });
    ok('the same check a second time: refused', r.code === 'deadline-exceeded', r);
    const q2 = (await w.own(REP, { action: 'ask', purpose: 'show', what: 'signature' })).v;
    w.mine().ask.expiresAtMs = Date.now() - 1;
    ok('a check two minutes old: refused', (await w.own(REP, { action: 'show', proof: p.use(q2.challenge) })).code === 'deadline-exceeded');
    const c = await w.ask(REP);
    ok('a check asked for signing does not open the picture', (await w.own(REP, { action: 'show', proof: p.use(c) })).code === 'deadline-exceeded');
    for (const [name, img] of [['nothing drawn', ''], ['markup in place of a picture', SCRIBBLE + '" onerror="x'], ['another kind of file', 'data:image/svg+xml;base64,PHN2Zz4='], ['words called a picture', 'data:image/png;base64,' + Buffer.alloc(200, 65).toString('base64')], ['a huge picture', SCRIBBLE + 'A'.repeat(300 * 1024)]]) {
      const x = await w.own(REP, { action: 'save', what: 'signature', png: img, proof: {} });
      ok('refused: ' + name, x.code === 'invalid-argument' && w.mine().signature.png === SCRIBBLE, x);
    }
    r = await w.own(REP, { action: 'remove', what: 'initials' });
    ok('removing one leaves the other', r.v && r.v.initials === null && !!r.v.signature && !w.mine().initials && !!w.mine().key, r);
    await w.own(REP, { action: 'remove', what: 'signature' });
    ok('removing the last picture leaves the check on, so drawn signatures stay guarded', !w.mine().signature && !!w.mine().key);
  }
  {
    const w = world();
    ok('a viewer is refused, and so is nobody', (await w.own(Object.assign({}, REP, { role: 'viewer' }), { action: 'get' })).code === 'permission-denied' && (await w.own(null, { action: 'get' })).code === 'unauthenticated');
    await w.save(REP, phone(), 'signature');
    const m = await w.own(MATE, { action: 'get' });
    ok('the company\'s own admin sees nothing of a teammate\'s', m.v && m.v.signature === null && m.v.keyId === null, m);
    const off = world({ on: false }), r = await off.save(REP, phone(), 'signature');
    ok('switched off: nothing can be saved, and the page is told', r.code === 'failed-precondition' && off.mine() === undefined && (await off.own(REP, { action: 'get' })).v.on === false, r);
    ok('no switch set at all counts as off', await (async () => { const x = world(); x.db.store.delete('feature_flags/U1'); return (await x.own(REP, { action: 'get' })).v.on === false; })());
    w.db.store.set('feature_flags/U1', { savedSignature: false });
    ok('switched off later: it can still be removed', !!(await w.own(REP, { action: 'remove', what: 'signature' })).v && !w.mine().signature);
  }

  console.log('\nC. one tap on one paper');
  {
    const w = world(), p = phone();
    await w.save(REP, p, 'signature');
    const proof = p.use(await w.ask(REP));
    const r = await w.sign(REP, proof);
    const after = w.st.files.get(FILE('d1'));
    ok('signed, with the saved picture, in the company\'s box', r.v && r.v.ok === true && after.includes(SCRIBBLE) && (after.match(/data-nbd-sig-finalized="1"/g) || []).length === 2, r);
    const cut = (h) => h.slice(0, h.indexOf('<div class="nbd-sig-block" data-nbd-sig="rep"')) + h.slice(h.indexOf('<p>End</p>'));
    ok('everything outside that box is byte for byte what the homeowner signed', cut(after) === cut(PAGE));
    const cs = w.row().companySignature;
    ok('the record: who, when, that it was the saved one with their check, who made the paper, and which words', cs.byUid === 'U1' && cs.signedAtMs > 0 && cs.method === 'saved' && cs.check === 'passkey' && cs.keyMadeAtMs === w.mine().key.madeAtMs && cs.preparedByUid === 'U2' && cs.documentSha256 === seen(PAGE) && cs.stampSha256 === seen(SCRIBBLE), cs);
    ok('the picture is on the person\'s own record and nowhere else in the database', [...w.db.store].filter(([, v]) => JSON.stringify(v).includes('data:image')).map(([k]) => k).join() === 'signer_stamps/U1');
    ok('the same check does not sign a second paper', (await w.sign(REP, proof, 'd2')).code === 'deadline-exceeded' && w.st.files.get(FILE('d2')) === PAGE);
  }
  const refused = async (name, code, how, o) => {
    const w = world(o), p = phone();
    await w.save(REP, p, 'signature');
    const r = await how(w, p);
    ok('refused: ' + name, r.code === code && w.st.files.get(FILE('d1')) === PAGE && w.st.files.get(FILE('d2')) === PAGE && !w.row().companySignature && !w.row('d2').companySignature, r);
  };
  await refused('signed in, with no check at all', 'deadline-exceeded', (w) => w.sign(REP, null));
  await refused('a check asked for, but not answered', 'permission-denied', async (w) => { await w.ask(REP); return w.sign(REP, {}); });
  await refused('answered by a phone that isn\'t theirs', 'permission-denied', async (w) => w.sign(REP, phone().use(await w.ask(REP))));
  await refused('only a tap, with no face, finger or PIN', 'permission-denied', async (w, p) => w.sign(REP, p.use(await w.ask(REP), { flags: 0x01 })));
  await refused('a check for one paper used on another', 'permission-denied', async (w, p) => w.sign(REP, p.use(await w.ask(REP, 'd1')), 'd2'));
  await refused('the paper changed after it was opened', 'failed-precondition', async (w, p) => w.sign(REP, p.use(await w.ask(REP, 'd1', PAGE + ' ')), 'd1', PAGE + ' '));
  await refused('a check for other words than the ones sent', 'permission-denied', async (w, p) => w.sign(REP, p.use(await w.ask(REP, 'd1', 'other words'))));
  await refused('a teammate, with this person\'s phone in hand', 'failed-precondition', async (w, p) => w.sign(MATE, p.use(await w.ask(REP))));
  await refused('a viewer', 'permission-denied', async (w, p) => w.sign(Object.assign({}, REP, { role: 'viewer' }), p.use(await w.ask(REP))));
  await refused('switched off after it was saved', 'failed-precondition', async (w, p) => { const c = await w.ask(REP); w.db.store.set('feature_flags/U1', { savedSignature: false }); return w.sign(REP, p.use(c)); });
  for (const type of ['change_order', 'final_lien_waiver', 'warranty_certificate', 'certificate_of_completion', 'supplement_request', 'scope_of_work', 'invoice', '', 'a_paper_added_later']) {
    await refused('a paper that is not on the list: ' + (type || 'no type'), 'failed-precondition', async (w, p) => w.sign(REP, p.use(await w.ask(REP))), { type });
  }
  await refused('a contract, even by the company\'s owner', 'failed-precondition', async (w) => { const p = phone(); await w.save(BOSS, p, 'signature'); return w.sign(BOSS, p.use(await w.ask(BOSS))); }, { type: 'contract' });
  {
    const w = world({ type: 'change_order', on: false });
    ok('with the switch off, drawing signs as before: no check, and nothing new on the record', !!(await w.draw(REP)).v && !('method' in w.row().companySignature) && !('check' in w.row().companySignature) && w.mine() === undefined);
    const T = src('docs/pro/js/document-generator.js') + src('docs/pro/js/document-generator-templates.js') + src('docs/pro/js/document-generator-library.js');
    ok('every paper on the list is one NBD Pro makes, and none is contract-class', w.SS.SAVED_PAPERS.length > 0 && w.SS.SAVED_PAPERS.every((t) => T.includes(t) && !DE.isContractClass(t)), w.SS.SAVED_PAPERS);
  }

  console.log('\nC2. a signature drawn for the company asks for the same check (Joe, Dec 30)');
  {
    const w = world({ type: 'change_order' }), p = phone();
    let r = await w.draw(REP);
    ok('a copied picture sent with no check: refused, on any paper', r.code === 'failed-precondition' && /face, fingerprint or PIN/.test(r.m) && w.st.files.get(FILE('d1')) === PAGE, r);
    const q = await w.askDraw(REP);
    r = await w.draw(REP, p.make(q.challenge));
    const cs = w.row().companySignature;
    ok('the first drawn one sets the check up on the spot, and signs', q.keyId === null && r.v && r.v.ok && w.st.files.get(FILE('d1')).includes(OTHER) && !!w.mine().key && !w.mine().signature, r);
    ok('... and the record says drawn, checked, and since when', cs.method === 'drawn' && cs.check === 'passkey' && cs.keyMadeAtMs === w.mine().key.madeAtMs && !('stampSha256' in cs), cs);
    r = await w.draw(REP, phone().make((await w.askDraw(REP, 'd2')).challenge), 'd2');
    ok('a second key can\'t be slipped in once there is one', r.code === 'permission-denied' && w.st.files.get(FILE('d2')) === PAGE, r);
    r = await w.draw(REP, p.use(await w.ask(REP, 'd2')), 'd2');
    ok('a check asked for a stamp does not send a drawn one', r.code === 'deadline-exceeded', r);
    r = await w.draw(REP, p.use((await w.askDraw(REP, 'd1')).challenge), 'd2');
    ok('a check for another paper does not either', r.code === 'permission-denied', r);
    r = await w.draw(REP, p.use((await w.askDraw(REP, 'd2', 'old words')).challenge), 'd2', 'old words');
    ok('nor on words that changed', r.code === 'failed-precondition' && /changed/.test(r.m), r);
    r = await w.draw(REP, p.use((await w.askDraw(REP, 'd2')).challenge), 'd2');
    ok('their own check: signed', r.v && r.v.ok, r);
    const x = world(), get = x.db.doc;
    x.db.doc = (path) => (path.startsWith('feature_flags/') ? { get: async () => { throw new Error('offline'); } } : get(path));
    r = await x.draw(REP);
    ok('a switch that can\'t be read is not a switch that is off', r.code === 'unavailable' && x.st.files.get(FILE('d1')) === PAGE, r);
    const one = world();
    r = await one.draw(REP, phone().make((await one.askDraw(REP)).challenge, { flags: 0x45 }));
    ok('set up on a computer that keeps the key to itself: refused, and it says to use the phone', r.code === 'permission-denied' && /phone you carry/.test(r.m) && !one.mine().key, r);
  }
  {
    const at = Date.now(), fresh = (who) => Object.assign({}, who, { auth_time: Math.floor(Date.now() / 1000) - 60 }), old = Object.assign({}, REP, { auth_time: Math.floor(at / 1000) - 3600 });
    const w = world(), p = phone(), now = Date.now;
    ok('nothing set up: nothing to start over', (await w.own(fresh(REP), { action: 'startOver' })).code === 'invalid-argument');
    await w.save(REP, p, 'signature');
    ok('lost phone: not on an old sign-in', (await w.own(old, { action: 'startOver' })).code === 'failed-precondition' && (await w.own(REP, { action: 'startOver' })).code === 'failed-precondition' && !w.mine().reset);
    let r = await w.own(fresh(REP), { action: 'startOver' });
    ok('a fresh one starts a day\'s wait and says so, and the old check still counts', r.v && r.v.startOverAtMs > at + 23 * 3600e3 && !!w.mine().key && (await w.draw(REP)).code === 'failed-precondition' && [...w.db.store.values()].some((v) => v.kind === 'saved_key.clear_asked'), r);
    ok('it can\'t be hurried', (await w.own(fresh(REP), { action: 'startOver' })).code === 'failed-precondition' && !!w.mine().key);
    await w.sign(REP, p.use(await w.ask(REP)));
    ok('one use of the old key stops it', !w.mine().reset && !!w.mine().key && !!w.row().companySignature);
    try {
      await w.own(fresh(REP), { action: 'startOver' });
      Date.now = () => at + 25 * 3600e3;
      r = await w.own(fresh(REP), { action: 'startOver' });
      ok('a day later, on a fresh sign-in, it is cleared', r.v && r.v.keyId === null && w.mine() === undefined, r);
      r = await w.draw(REP, phone().make((await w.askDraw(REP, 'd2')).challenge), 'd2');
      ok('... and a new phone signs', r.v && r.v.ok && !!w.mine().key, r);
      await w.own(fresh(REP), { action: 'startOver' });
      const due = w.mine().reset.dueAtMs, page = async () => (await w.own(fresh(REP), { action: 'get' })).v.startOverAtMs;
      Date.now = () => due + 7 * 86400e3 - 1000;
      const last = await page();
      Date.now = () => due + 7 * 86400e3;
      ok('the week to finish: Settings offers it to the end, then Start over again', last === due && (await page()) === null, last);
      Date.now = () => at + 20 * 86400e3;
      r = await w.own(fresh(REP), { action: 'startOver' });
      ok('left for two weeks, it waits a day again', r.v && r.v.startOverAtMs > Date.now() && !!w.mine().key, r);
    } finally { Date.now = now; }
  }

  console.log('\nD. nobody else reads it');
  {
    const rules = src('firestore.rules');
    const all = rules.split('\n').filter((l) => /signer_stamps/.test(l) && !/^\s*\/\//.test(l));
    ok('the rules name it once and allow nothing, to anyone', all.length === 1 && /allow read, write: if false;/.test(all[0]), all);
    const UO = require(path.join(FN, 'integrations/user-owned'));
    ok('erased with the account, and in no export list', UO.ERASE_ONLY_DOCS.join() === 'signer_stamps' && !UO.OWNER_KEYED_DOCS.includes('signer_stamps') && (src('functions/integrations/compliance.js').match(/of ERASE_ONLY_DOCS/g) || []).length === 1);
    const files = fs.readdirSync(FN).filter((f) => f.endsWith('.js')).filter((f) => /signer_stamps/.test(src('functions/' + f)));
    ok('one server file touches it', files.join() === 'signer-stamp.js', files);
    ok('no log line holds a picture', LOGS.length > 0 && !LOGS.some((l) => l.includes('data:image')));
    ok('the bots\' own door has no way to it', !/signer|countersign/i.test(src('functions/agent-mcp.js')));
    const w = world();
    ok('App Check is on for it', w.SS.signerStamp.opts.enforceAppCheck === true);
  }

  console.log('\nE. the page');
  {
    const page = async (o) => {
      o = Object.assign({ on: true, me: { on: true, signature: { savedAtMs: 1 }, initials: null, keyId: u('k'), papers: ['material_selection'] } }, o);
      const calls = [], toasts = [], asked = [];
      const win = { document: { getElementById: () => null, createElement: () => ({}) }, addEventListener() {}, showToast: (m, k) => toasts.push([m, k]),
        NBDFlags: { enabled: (n) => n === 'savedSignature' && o.on }, _functions: {}, crypto: crypto.webcrypto, atob, btoa,
        _httpsCallable: (_f, name) => async (d) => { calls.push([name, d]); if (d.action === 'get') return { data: o.me }; if (d.action === 'ask') return { data: { challenge: u('c'), rpId: SITE, keyId: u('k') } }; return { data: { ok: true } }; },
        PublicKeyCredential: o.noKey ? undefined : function () {}, navigator: { credentials: { get: async (q) => { asked.push(q.publicKey); if (o.cancel) throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); const b = (s) => new Uint8Array(Buffer.from(s)).buffer; return { rawId: b('k'), response: { signature: b('s'), clientDataJSON: b('d'), authenticatorData: b('a') } }; } } } };
      for (const k of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(win, k, { get() { calls.push([k, {}]); return {}; } });
      win.window = win;
      vm.runInNewContext(src('docs/pro/js/saved-signature.js'), { window: win, TextEncoder, Uint8Array, Date, console });
      let done = 0;
      const act = await win.NBDSavedSignature.actionFor({ leadId: 'L1', docId: 'd1', type: o.type || 'material_selection', html: PAGE, done: () => { done++; } });
      return { win, act, calls, toasts, asked, done: () => done };
    };
    let g = await page();
    ok('offered on a paper the server allows', g.act && g.act.label === '✍️ Stamp my signature');
    ok('... and opening a paper asks nothing of the person and signs nothing', g.asked.length === 0 && g.calls.length === 1 && g.calls[0][1].action === 'get');
    await g.act.run();
    const sent = g.calls.filter((c) => c[0] === 'countersignDocument');
    ok('one tap: one check with the person verified, then one paper, by the digest of the words on screen', g.asked.length === 1 && g.asked[0].userVerification === 'required' && sent.length === 1 && sent[0][1].docId === 'd1' && sent[0][1].saved === true && sent[0][1].seenSha256 === seen(PAGE) && !('png' in sent[0][1]) && g.done() === 1, sent);
    ok('nothing is kept in the browser\'s storage along the way', !g.calls.some((c) => /Storage|indexedDB/.test(c[0])));
    g = await page({ cancel: true });
    await g.act.run();
    ok('the check is closed: nothing signed, and it says so', !g.calls.some((c) => c[0] === 'countersignDocument') && g.done() === 0 && /Nothing was signed/.test(g.toasts[0][0]), g.toasts);
    { // two questions open: the server keeps the newest, so the page must too
      const p = await page({ cancel: true }), pr = p.win.NBDSavedSignature._pure.prove, sig = { purpose: 'save', what: 'signature' }, ini = { purpose: 'save', what: 'initials' };
      for (const q of [sig, sig, ini, sig]) await pr(q, true).catch(() => {});
      ok('a closed check is offered again on the next tap, unless another was asked for since', p.calls.filter((c) => c[1].action === 'ask').map((c) => c[1].what).join() === 'signature,initials,signature', p.calls);
    }
    { // the pad on the customer page: what goes with a drawn one
      const p = await page(), with_ = await p.win.NBDSavedSignature.drawProof({ leadId: 'L1', docId: 'd1', html: PAGE });
      ok('a drawn one goes with a check of its own, for the paper on screen', p.asked.length === 1 && with_.seenSha256 === seen(PAGE) && !!with_.proof.signature && p.calls.some((c) => c[1].purpose === 'draw' && c[1].docId === 'd1'), with_);
    }
    for (const [name, o] of [['switch off', { on: false }], ['nothing saved', { me: { on: true, signature: null, papers: ['material_selection'] } }], ['a paper not on the list', { type: 'contract' }], ['a browser that can\'t check', { noKey: true }], ['the server says off', { me: { on: false, signature: { savedAtMs: 1 }, papers: ['material_selection'] } }]]) {
      g = await page(o);
      ok('drawn as before: ' + name, g.act === null && (o.on !== false || g.calls.length === 0));
    }
    const S = src('docs/pro/js/saved-signature.js'), D = src('docs/pro/js/customer-doc-open.js');
    ok('the digest is of the paper as the server sent it, not of what this page added for reading', /html: data\.html,/.test(D) && !/html: viewHtml, *\n? *done/.test(D));
    const papers = vm.runInNewContext('(' + /PAPERS = (\{[^}]*\})/.exec(S)[1] + ')');
    ok('Settings names every paper on the server\'s list in words', world().SS.SAVED_PAPERS.every((t) => papers[t]), papers);
    const widget = (only) => {
      const heard = [], add = (t) => heard.push(t), win = { NBDSigPadOnly: only, addEventListener: add, document: { readyState: 'complete', addEventListener: add, querySelectorAll: () => [], documentElement: {}, body: {} }, MutationObserver: function () { this.observe = () => {}; } };
      win.window = win; win.parent = win;
      vm.runInNewContext(src('docs/pro/js/signature-widget.js'), win);
      return { heard, pad: typeof win.NBDSignaturePad };
    };
    const inSettings = widget(true), inPaper = widget(undefined);
    ok('Settings gets the pad and none of a document\'s wiring; a document keeps all of it', inSettings.pad === 'function' && inSettings.heard.length === 0 && inPaper.pad === 'undefined' && inPaper.heard.includes('message'), [inSettings, inPaper]);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
