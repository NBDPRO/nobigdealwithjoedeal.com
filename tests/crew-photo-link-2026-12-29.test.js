/**
 * tests/crew-photo-link-2026-12-29.test.js
 *
 * Crew photo link, server half (plan item 4.3b): functions/crew-photo-link.js and its rules. A no-login link lets a crew
 * add photos to ONE job and nothing else, so this drives the REAL handlers on a fake Firestore + Storage and checks what
 * must be refused: wrong token, another job, run out, turned off, closed job, over the caps, wrong type, huge file,
 * switch off. And that no answer the crew gets ever holds the customer's details.
 *
 * Zero deps: firebase packages and sharp are stubbed. Run: node tests/crew-photo-link-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' : ' + detail : '')); }
}

// ── fakes ───────────────────────────────────────────────────────────────
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const ts = (ms) => ({ toMillis: () => ms });
const Timestamp = { fromMillis: ts };
const FieldValue = { serverTimestamp: () => ts(Date.now()), increment: (n) => ({ inc: n }) };
let W;
const patch = (old, v) => { const o = Object.assign({}, old); Object.keys(v).forEach((k) => { o[k] = v[k] && v[k].inc !== undefined ? (Number(o[k]) || 0) + v[k].inc : v[k]; }); return o; };
const snap = (p) => ({ exists: !!W.docs[p], id: p.split('/').pop(), ref: ref(p), data: () => (W.docs[p] ? Object.assign({}, W.docs[p]) : undefined) });
function ref(p) {
  return {
    path: p,
    get: async () => { if (W.unreadable && p.startsWith(W.unreadable)) throw new Error('unreadable'); return snap(p); },
    set: async (v) => { W.docs[p] = patch({}, v); },
    create: async (v) => { if (W.docs[p]) { const e = new Error('exists'); e.code = 6; throw e; } if (W.failCreate) throw new Error('firestore down'); W.docs[p] = patch({}, v); },
    update: async (v) => { if (!W.docs[p]) throw new Error('missing ' + p); W.docs[p] = patch(W.docs[p], v); },
  };
}
const query = (name, f) => ({
  where: (k, op, v) => query(name, f.concat([[k, v]])),
  get: async () => { const docs = Object.keys(W.docs).filter((k) => k.startsWith(name + '/') && f.every(([a, b]) => W.docs[k][a] === b)).map(snap); return { docs, size: docs.length, empty: !docs.length }; },
});
let lock = Promise.resolve();
const DB = {
  doc: ref, collection: (n) => query(n, []),
  // One at a time, as Firestore's own transactions end up.
  runTransaction: (fn) => {
    const go = lock.then(async () => {
      const writes = [], tx = { get: (r) => r.get(), set: (r, v) => { writes.push(() => r.set(v)); }, update: (r, v) => { writes.push(() => r.update(v)); } };
      const out = await fn(tx);
      for (const w of writes) await w();
      return out;
    });
    lock = go.catch(() => {});
    return go;
  },
};
const bucket = { name: 'demo-bucket', file: (p) => ({
  save: async (buf, o) => { if (W.failSave) throw new Error('storage down'); W.files[p] = { buf, o }; },
  delete: async () => { delete W.files[p]; },
}) };
const logs = [];
const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
// Stands in for sharp: "a real picture" is bytes that start with PIC. What comes out is never what went in.
const sharp = (buf) => { const p = { rotate: () => p, resize: () => p, jpeg: () => p, toBuffer: async () => { W.decodes++; if (!buf.toString('latin1').startsWith('PIC')) throw new Error('unsupported'); return Buffer.from('JPEG:re-encoded'); } }; return p; };
const limiter = { httpRateLimit: async (req, res) => { if (W.limited) { res.status(429).json({ error: 'Rate limit' }); return false; } return true; }, enforceRateLimit: async () => ({}) };
const STUBS = {
  'firebase-functions/v2/https': { onCall: (o, h) => Object.assign(h, { __opts: o }), onRequest: (o, h) => Object.assign(h, { __opts: o }), HttpsError },
  'firebase-functions/v2': { logger },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  sharp,
};
const FILES = {
  [path.join(ROOT, 'functions/integrations/upstash-ratelimit.js')]: limiter,
  [path.join(ROOT, 'functions/shared.js')]: {
    callableRateLimit: async () => {},
    assertNotViewer: (t) => { if (t && t.role === 'viewer') throw new HttpsError('permission-denied', 'Your role is view-only'); },
  },
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  if (request[0] === '.') { let f = null; try { f = Module._resolveFilename(request, parent, isMain); } catch (_) { /* the real load says so */ } if (f && FILES[f]) return FILES[f]; }
  return load.apply(this, arguments);
};
const C = require('../functions/crew-photo-link.js');
const L = require('../functions/crew-photo-link-logic.js');

// ── a made-up company with one customer and two jobs ────────────────────
const REP = 'rep-1', CO = 'co-1';
const PRIVATE = ['Pat', 'Sample', '513-555-0100', 'pat@example.com', 'Springfield', '45999', 'Gate code', '4321', '1000', 'CLAIM-77', 'Second St'];
function world() {
  W = { files: {}, decodes: 0, docs: {
    'feature_flags/_default': {},
    ['feature_flags/' + REP]: { crewPhotoLink: true },
    ['companyProfile/' + CO]: { brand: { displayName: 'Test Roofing Co' } },
    'leads/lead-1': { userId: REP, companyId: CO, firstName: 'Pat', lastName: 'Sample', phone: '513-555-0100', email: 'pat@example.com', address: '12 Main St, Springfield, OH 45999', accessNotes: 'Gate code 4321', jobValue: 1000, claimNumber: 'CLAIM-77', stage: 'install_in_progress', stageRole: 'job', activeJobId: 'j1' },
    'leads/lead-1/jobs/j1': { stage: 'install_in_progress', stageRole: 'job', property: { address: '12 Main St, Springfield, OH 45999' } },
    'leads/lead-1/jobs/j2': { stage: 'job_created', stageRole: 'job', property: { address: '99 Second St, Springfield, OH 45999' } },
    'leads/lead-2': { userId: 'rep-2', companyId: 'co-2', address: '5 Other Rd, Elsewhere', stage: 'job_created', stageRole: 'job', activeJobId: 'j1' },
  } };
}
const who = (uid, token) => ({ uid: uid || REP, token: token || { companyId: CO } });
const call = (data, auth) => C.crewPhotoLink({ auth: auth === null ? null : auth || who(), data: Object.assign({ leadId: 'lead-1' }, data) });
const code = (p) => p.then(() => 'ok', (e) => e.code || String(e));
async function post(body, method) {
  const res = { statusCode: 200, headers: {}, body: null, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await C.crewPhotoUpload({ method: method || 'POST', body, headers: {} }, res);
  bodies.push(JSON.stringify(res.body));
  return res;
}
const bodies = [];
const img = (type, text) => 'data:image/' + (type || 'jpeg') + ';base64,' + Buffer.from(text || 'PIC of a roof').toString('base64');
let seq = 0;
const upId = () => crypto.createHash('md5').update('u' + (++seq)).digest('hex');
const upload = (token, more) => post(Object.assign({ action: 'upload', token, uploadId: upId(), phase: 'before', dataUrl: img() }, more));
const photos = () => Object.keys(W.docs).filter((k) => k.startsWith('photos/')).map((k) => W.docs[k]);
const linkOf = (token) => W.docs['crew_photo_links/' + L.sha256(token)];

(async () => {
  console.log('the office makes a link');
  world();
  let made = await call({ action: 'create', crewName: ' Mike <b>crew</b> ', days: 7 });
  const T = made.token;
  ok('a long random token, answered once', /^[A-Z2-9]{24}$/.test(T));
  ok('only its hash is stored', !!linkOf(T) && !JSON.stringify(W.docs).includes(T));
  ok('nothing logged holds it', !JSON.stringify(logs).includes(T));
  ok('seven days, one job, the crew named without markup', Math.abs(L.ms(linkOf(T).expiresAt) - Date.now() - 7 * L.DAY_MS) < 5000 && linkOf(T).jobId === 'j1' && linkOf(T).crewName === 'Mike b crew /b');
  let st = await call({ action: 'status' });
  ok('status says it is on and never gives the link back', st.link.state === 'on' && st.link.photoCount === 0 && !JSON.stringify(st).includes(T) && !JSON.stringify(st).includes(L.sha256(T)));
  await call({ action: 'create', crewName: 'Other', days: 999 });
  ok('an odd length falls back to 14 days', Math.abs((await call({ action: 'status' })).link.expiresAt - Date.now() - 14 * L.DAY_MS) < 5000);
  ok('a new link turns the old one off', (await post({ action: 'open', token: T })).body.code === 'off');
  const forJ2 = await call({ action: 'create', crewName: 'Siding crew', jobId: 'j2' });
  ok('a link for another job leaves this job\'s link on', (await call({ action: 'status' })).link.state === 'on' && forJ2.jobId === 'j2');
  ok('no crew name: refused', await code(call({ action: 'create', crewName: '  ' })) === 'invalid-argument');
  ok('no such job: refused', await code(call({ action: 'create', crewName: 'x', jobId: 'nope' })) === 'failed-precondition');

  console.log('who may');
  ok('signed out', await code(call({ action: 'create', crewName: 'x' }, null)) === 'unauthenticated');
  ok('a viewer', await code(call({ action: 'status' }, who(REP, { companyId: CO, role: 'viewer' }))) === 'permission-denied');
  ok('another company', await code(call({ action: 'create', crewName: 'x' }, who('rep-2', { companyId: 'co-2', role: 'company_admin' }))) === 'permission-denied');
  ok('a teammate who is not the owner or an admin', await code(call({ action: 'create', crewName: 'x' }, who('rep-9', { companyId: CO, role: 'sales_rep' }))) === 'permission-denied');
  W.docs['feature_flags/boss'] = { crewPhotoLink: true };
  ok('the company admin may', await code(call({ action: 'create', crewName: 'x' }, who('boss', { companyId: CO, role: 'company_admin' }))) === 'ok');
  ok('App Check is on the office side', C.crewPhotoLink.__opts.enforceAppCheck === true);

  console.log('the switch');
  world();
  const S = (await call({ action: 'create', crewName: 'Mike' })).token;
  W.docs['feature_flags/' + REP] = {};
  ok('off: no link can be made', await code(call({ action: 'create', crewName: 'x' })) === 'failed-precondition');
  ok('off: a link already out refuses, saying nothing', (await post({ action: 'open', token: S })).body.code === 'ended' && (await upload(S)).statusCode === 410 && photos().length === 0);
  ok('off: it can still be turned off for good', (await call({ action: 'revoke' })).revoked === 1);
  world();
  const S2 = (await call({ action: 'create', crewName: 'Mike' })).token;
  W.unreadable = 'feature_flags/';
  ok('a switch that cannot be read is never a yes', (await upload(S2)).statusCode === 500 && photos().length === 0);
  world(); W.docs['feature_flags/' + REP] = { crewPhotoLink: 'true' };
  ok('only a real true is on', await code(call({ action: 'create', crewName: 'x' })) === 'failed-precondition');

  console.log('the crew opens it');
  world();
  const G = (await call({ action: 'create', crewName: 'Mike' })).token;
  let r = await post({ action: 'open', token: G });
  ok('company, street, end date, photos left, and not one field more', r.statusCode === 200 && r.body.company === 'Test Roofing Co' && r.body.street === '12 Main St' && r.body.left === 100
    && Object.keys(r.body).sort().join() === 'company,expiresAt,left,notice,ok,street', JSON.stringify(r.body));
  ok('never cached', r.headers['Cache-Control'] === 'no-store');
  ok('GET is refused, so a token never rides in a URL', (await post({}, 'GET')).statusCode === 405);
  ok('a phone number or email typed in the address box is not shown', L.streetOf({ address: 'call 513-555-0100' }) === '' && L.streetOf({ address: 'pat@example.com' }) === '' && L.streetOf({ address: '7 Elm Ave (Pat Sample)' }) === '7 Elm Ave');

  console.log('the crew adds photos');
  r = await upload(G, { phase: 'after', leadId: 'lead-2', jobId: 'j2', crewName: 'Someone else', userId: 'rep-2', source: 'homeowner', sharedWithHomeowner: true });
  const p = photos()[0];
  ok('one photo, on the link\'s own job, whatever else the body names', r.statusCode === 200 && photos().length === 1 && p.leadId === 'lead-1' && p.jobId === 'j1' && p.userId === REP && p.companyId === CO);
  ok('marked as the crew\'s, by name, not shared with the homeowner', p.source === 'crew_link' && p.crewName === 'Mike' && p.sharedWithHomeowner === false && p.phase === 'After');
  ok('the answer is only "ok" and how many are left', JSON.stringify(r.body) === '{"ok":true,"left":99}');
  const f = Object.keys(W.files)[0];
  ok('filed in the job\'s own photo folder, so the image pipeline sees it', /^photos\/rep-1\/lead-1\/crew_[a-f0-9]{32}_[a-f0-9]{8}\.jpg$/.test(f) && p.storagePath === f && p.url.includes(encodeURIComponent(f)));
  ok('stored re-encoded, never the bytes that were sent', W.files[f].buf.toString() === 'JPEG:re-encoded' && W.files[f].o.contentType === 'image/jpeg');
  ok('with the fingerprint of the file as stored', p.originalSha256 === crypto.createHash('sha256').update('JPEG:re-encoded').digest('hex') && p.originalBytes === 15);
  ok('it carries every date the galleries sort by', !!p.createdAt && !!p.uploadedAt);
  const again = upId();
  await upload(G, { uploadId: again }); r = await upload(G, { uploadId: again });
  ok('a retry of the same photo adds nothing and costs nothing', r.statusCode === 200 && photos().length === 2 && linkOf(G).photoCount === 2);
  const twin = upId();
  await Promise.all([upload(G, { uploadId: twin }), upload(G, { uploadId: twin })]);
  ok('even sent twice at the same moment', photos().length === 3 && Object.keys(W.files).length === 3 && linkOf(G).photoCount === 3, photos().length + '/' + Object.keys(W.files).length + '/' + linkOf(G).photoCount);
  W.failSave = true;
  ok('storage down: "try again", no record, the slot comes back', (await upload(G)).body.code === 'retry' && photos().length === 3 && linkOf(G).photoCount === 3);
  W.failSave = false; W.failCreate = true;
  ok('record not written: the file goes too', (await upload(G)).statusCode === 500 && Object.keys(W.files).length === 3 && linkOf(G).photoCount === 3);
  W.failCreate = false;

  console.log('what it refuses');
  const n = photos().length;
  for (const [name, token, status] of [['a made-up token', 'ABCDEFGHJKLMNPQRSTUVWXYZ', 404], ['a path in the token', '../leads/lead-1', 404], ['no token', undefined, 404], ['the stored hash used as a token', L.sha256(G), 404]]) {
    r = await post({ action: 'open', token });
    ok(name, r.statusCode === status && r.body.code === 'unknown');
  }
  W.decodes = 0;
  ok('wrong type: pdf, svg, heic, gif', (await Promise.all(['data:application/pdf;base64,AAAA', img('svg+xml'), img('heic'), img('gif'), 'hello', 7].map((d) => upload(G, { dataUrl: d })))).every((x) => x.statusCode === 400 && x.body.code === 'not_photo') && W.decodes === 0);
  ok('a script named as a jpeg', (await upload(G, { dataUrl: img('jpeg', '<script>') })).body.code === 'not_photo');
  ok('a huge file, before it is decoded', (W.decodes = 0, (await upload(G, { dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(8 * 1024 * 1024 + 100) })).statusCode === 413) && W.decodes === 0);
  ok('no phase, a phase that is an object key, no upload id', (await Promise.all([{ phase: '' }, { phase: 'constructor' }, { uploadId: 'x' }, { uploadId: '../../a' }].map((m) => upload(G, m)))).every((x) => x.statusCode === 400));
  W.limited = true;
  ok('the per-address limit answers first', (await upload(G)).statusCode === 429);
  W.limited = false;
  ok('none of those left a photo or a file', photos().length === n && Object.keys(W.files).length === n);

  console.log('when the link is over');
  const dead = async (name, change, want) => {
    world();
    const t = (await call({ action: 'create', crewName: 'Mike' })).token;
    await change(t);
    const o = await post({ action: 'open', token: t }), u = await upload(t);
    ok(name, o.statusCode === 410 && o.body.code === want && u.statusCode === 410 && u.body.code === want && photos().length === 0 && W.decodes === 0
      && Object.keys(o.body).sort().join() === 'code,error', o.statusCode + ' ' + JSON.stringify(o.body));
  };
  await dead('turned off', () => call({ action: 'revoke' }), 'off');
  await dead('run out', (t) => { linkOf(t).expiresAt = ts(Date.now() - 1); }, 'expired');
  await dead('no end date on record reads as run out', (t) => { linkOf(t).expiresAt = null; }, 'expired');
  await dead('job closed', () => { Object.assign(W.docs['leads/lead-1'], { stage: 'closed', stageRole: 'won' }); }, 'ended');
  await dead('job lost', () => { Object.assign(W.docs['leads/lead-1'], { stage: 'lost', stageRole: 'lost' }); }, 'ended');
  await dead('customer in the trash', () => { W.docs['leads/lead-1'].deleted = true; }, 'ended');
  await dead('customer gone', () => { delete W.docs['leads/lead-1']; }, 'ended');
  await dead('another company now holds that customer id', () => { W.docs['leads/lead-1'] = Object.assign({}, W.docs['leads/lead-2']); }, 'ended');
  world();
  const old = (await call({ action: 'create', crewName: 'Mike' })).token;
  Object.assign(W.docs['leads/lead-1'], { activeJobId: 'j2', stage: 'job_created' });
  W.docs['leads/lead-1/jobs/j1'].stage = 'closed';
  ok('the customer moved on to a new job: the old job\'s link stops, it never slides over', (await upload(old)).body.code === 'ended' && photos().length === 0);
  world();
  const second = (await call({ action: 'create', crewName: 'Mike', jobId: 'j2' })).token;
  r = await post({ action: 'open', token: second });
  ok('a link for the second job shows that job\'s street and files there', r.body.street === '99 Second St' && (await upload(second)).statusCode === 200 && photos()[0].jobId === 'j2');
  bodies.pop(); bodies.pop(); // that street is the right answer there, not a leak
  ok('a closed job takes no new link', (Object.assign(W.docs['leads/lead-1'], { stage: 'closed', stageRole: 'won' }), await code(call({ action: 'create', crewName: 'x' }))) === 'failed-precondition');
  ok('work after the install still takes photos', ['install_complete', 'final_photos', 'invoiced'].every((s) => !L.jobClosed({ stage: s, stageRole: 'won' })));

  console.log('caps');
  world();
  const K = (await call({ action: 'create', crewName: 'Mike' })).token;
  Object.assign(linkOf(K), { photoCount: 99, dayCount: 99, day: L.dayOf(Date.now()) });
  const both = await Promise.all([upload(K), upload(K)]);
  ok('100 a day, even for two sent at once', both.filter((x) => x.statusCode === 200).length === 1 && both.some((x) => x.body.code === 'today') && photos().length === 1);
  linkOf(K).day = '2000-01-01';
  ok('a new day starts over', (await upload(K)).body.left === 99 && linkOf(K).dayCount === 1);
  Object.assign(linkOf(K), { photoCount: 200 });
  r = await upload(K);
  ok('200 for the link, then it says to ask for a new one', r.statusCode === 429 && r.body.code === 'full' && (await post({ action: 'open', token: K })).body.notice === L.REFUSE.full.error);

  console.log('nothing leaks');
  // The link's end time is a long number that changes every run, so it can hold "4321" or "1000" by chance: leave it out.
  const noTime = (b) => String(b || '').replace(/"expiresAt":\d+/g, '');
  const leaked = bodies.filter((b) => PRIVATE.some((x) => noTime(b).includes(x)) || /https?:|photos\/|rep-1|lead-1|co-1/.test(b || ''));
  ok('not one of ' + bodies.length + ' answers holds a customer detail, a link to a photo or an id', bodies.length > 40 && !leaked.length, leaked[0]);
  ok('nor does any log line hold a token', ![T, S, S2, G, old, second, K].some((t) => JSON.stringify(logs).includes(t)));

  console.log('wired up');
  const rules = read('firestore.rules');
  const ph = rules.slice(rules.indexOf('match /photos/{photoId}'), rules.indexOf('ALERT OUTBOX'));
  ok('rules: no browser may file a photo as the crew\'s', /allow create[\s\S]*get\('source', ''\) != 'crew_link'/.test(ph) && L.SOURCE === 'crew_link');
  ok('rules: nor turn one into it, or rename the crew', /didNotChange\(\[[^\]]*'source'[^\]]*'crewName', 'crewLinkId'[^\]]*\]\)/.test(ph));
  ok('rules: the links are closed to every browser', /match \/crew_photo_links\/\{tokenHash\} \{\s*allow read, write: if false;/.test(rules));
  const fb = JSON.parse(read('firebase.json')).hosting;
  const rw = fb.rewrites.find((x) => x.source === '/api/crew-photos');
  ok('hosting: /api/crew-photos goes to crewPhotoUpload', rw && rw.function.functionId === 'crewPhotoUpload');
  const eff = require('./lib/hosting-headers').effectiveHeaders(fb, '/pro/crew-photos'), H = (k) => (eff.get(k) || {}).value || '';
  ok('the page: noindex, no referrer, no cache', /noindex/.test(H('x-robots-tag')) && H('referrer-policy') === 'no-referrer' && /no-store/.test(H('cache-control')));
  ok('the page: talks to and loads from this site only', !/https?:/.test(H('content-security-policy')) && /connect-src 'self';/.test(H('content-security-policy')) && /script-src-attr 'none'/.test(H('content-security-policy')));
  const map = JSON.parse(read('functions/function-map.json')), idx = read('functions/index.js'), cat = read('functions/FUNCTIONS_INDEX.md');
  ok('both functions are exported, mapped and catalogued', ['crewPhotoLink', 'crewPhotoUpload'].every((x) => map[x] === './crew-photo-link' && idx.includes('exports.' + x + ' = ') && cat.includes('`' + x + '`')));
  ok('a deleted customer takes its links with it', /LEAD_TOKEN_COLLECTIONS = \[[^\]]*'crew_photo_links'/.test(read('functions/lead-artifact-cleanup.js')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
