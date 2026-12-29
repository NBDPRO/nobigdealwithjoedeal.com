/**
 * tests/crew-login-2026-12-29.test.js
 *
 * Crew login, server half (plan item 4.3a): drives the REAL handlers in functions/crew-login.js on a fake Firestore,
 * Auth and Storage. Only the owner or an admin gives one out; the crew sees only the jobs it is on, and only the named
 * fields; taking someone off, or out, or the switch off, works on the very next call.
 * What every OTHER function and rule says to a crew login: tests/crew-login-refusals-2026-12-29.test.js.
 *
 * Zero deps: firebase packages and sharp are stubbed. Run: node tests/crew-login-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' : ' + detail : '')); }
}

// ── fakes ───────────────────────────────────────────────────────────────
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const ts = (ms) => ({ toMillis: () => ms });
const FieldValue = { serverTimestamp: () => ts(Date.now()), arrayRemove: (x) => ({ rm: x }) };
let W;
const patch = (old, v) => { const o = Object.assign({}, old); Object.keys(v).forEach((k) => { o[k] = v[k] && v[k].rm !== undefined ? (o[k] || []).filter((x) => x !== v[k].rm) : v[k]; }); return o; };
const snap = (p) => ({ exists: !!W.docs[p], id: p.split('/').pop(), ref: ref(p), data: () => (W.docs[p] ? Object.assign({}, W.docs[p]) : undefined) });
function ref(p) {
  return {
    path: p, id: p.split('/').pop(),
    get: async () => { if (W.unreadable && p.startsWith(W.unreadable)) throw new Error('unreadable'); return snap(p); },
    set: async (v) => { W.docs[p] = patch({}, v); },
    create: async (v) => { if (W.docs[p]) { const e = new Error('exists'); e.code = 6; throw e; } W.docs[p] = patch({}, v); },
    update: async (v) => { if (!W.docs[p]) throw new Error('missing ' + p); W.docs[p] = patch(W.docs[p], v); },
  };
}
const query = (name, f) => ({
  where: (k, op, v) => query(name, f.concat([[k, op, v]])), limit: () => query(name, f),
  get: async () => {
    const docs = Object.keys(W.docs).filter((k) => k.startsWith(name + '/') && !k.slice(name.length + 1).includes('/')
      && f.every(([a, op, b]) => (op === 'array-contains' ? (W.docs[k][a] || []).includes(b) : W.docs[k][a] === b))).map(snap);
    return { docs, size: docs.length, empty: !docs.length };
  },
});
const DB = {
  doc: ref, collection: (n) => query(n, []),
  runTransaction: async (fn) => { const w = []; const out = await fn({ get: (r) => r.get(), set: (r, v) => w.push(() => r.set(v)), update: (r, v) => w.push(() => r.update(v)) }); for (const x of w) await x(); return out; },
};
const auth = {
  getUser: async (uid) => { const u = W.users[uid]; if (!u) { const e = new Error('nf'); e.code = 'auth/user-not-found'; throw e; } return Object.assign({ uid }, u); },
  setCustomUserClaims: async (uid, c) => { W.users[uid].customClaims = c; },
  revokeRefreshTokens: async (uid) => { W.revoked.push(uid); },
};
const bucket = { name: 'demo-bucket', file: (p) => ({
  save: async (buf, o) => { W.files[p] = { buf, o }; }, delete: async () => { delete W.files[p]; },
  getSignedUrl: async (o) => ['https://signed.example/' + p + '?ends=' + Math.round((o.expires - Date.now()) / 60000)],
}) };
const logger = { info: () => {}, warn: () => {}, error: () => {} };
const sharp = (buf) => { const p = { rotate: () => p, resize: () => p, jpeg: () => p, toBuffer: async () => { W.decodes++; if (!buf.toString('latin1').startsWith('PIC')) throw new Error('unsupported'); return Buffer.from('JPEG:re-encoded'); } }; return p; };
const limiter = { enforceRateLimit: async (ns) => { if (W.limited && ns.includes(W.limited)) { const e = new Error('x'); e.rateLimited = true; throw e; } }, httpRateLimit: async () => true, clientIp: () => '203.0.113.9' };
const STUBS = {
  'firebase-functions/v2/https': { onCall: (o, h) => Object.assign(h, { __opts: o }), onRequest: (o, h) => h, HttpsError },
  'firebase-functions/v2': { logger }, 'firebase-functions/logger': logger,
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue },
  'firebase-admin/auth': { getAuth: () => auth },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  sharp,
};
const LIM = path.join(ROOT, 'functions/integrations/upstash-ratelimit.js');
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  if (request[0] === '.') { let f = null; try { f = Module._resolveFilename(request, parent, isMain); } catch (_) { /* the real load says so */ } if (f === LIM) return limiter; }
  return load.apply(this, arguments);
};
const C = require('../functions/crew-login.js');
const L = require('../functions/crew-login-logic.js');

// ── a made-up company, two customers, one of them with two jobs; and another company ────
const OWNER = 'owner-1', CO = 'owner-1';
const SHEET = 'Roof: 20 SQ with waste\nWork:\n- Tear off, 20 SQ\nNotes: call Pat at 513-555-0100 or pat@example.com, extra is $1,000';
const PRIVATE = ['Sample', '555-0100', 'pat@example.com', '1000', '1,000', 'CLAIM-77', 'POLICY-9', 'Acme Mutual', 'private note', 'est-1', 'ADJ', 'HD Store', 'deductible', 'rep-1'];
function world(flag) {
  W = { files: {}, decodes: 0, revoked: [], docs: {
    'feature_flags/_default': {},
    ['feature_flags/' + OWNER]: { crewLogin: flag !== false },
    ['companies/' + CO]: { ownerId: OWNER, name: 'Test Roofing Co' },
    'companies/co-2': { ownerId: 'owner-2', name: 'Other Co' },
    'feature_flags/owner-2': { crewLogin: true },
    ['companies/' + CO + '/members/rep@example.com']: { status: 'active', role: 'sales_rep' },
    'leads/lead-1': { userId: 'rep-1', companyId: CO, firstName: 'Pat', lastName: 'Sample', phone: '513-555-0100', email: 'pat@example.com', address: '12 Main St, Springfield, OH 45999',
      notes: 'private note', jobValue: 1000, claimNumber: 'CLAIM-77', policyNumber: 'POLICY-9', insCarrier: 'Acme Mutual', adjusterName: 'ADJ', scopeOfWork: 'deductible talk', primaryEstimateId: 'est-1',
      accessNotes: 'Side gate', stage: 'install_in_progress', stageRole: 'job', activeJobId: 'j1', scheduledDate: '2026-12-30', crewSheet: { jobId: 'j1', estimateId: 'est-1', text: SHEET } },
    'leads/lead-1/jobs/j1': { stage: 'install_in_progress', stageRole: 'job' },
    'leads/lead-1/jobs/j1/orders/o1': { store: 'HD Store', status: 'ordered', deliveryDate: '2026-12-29', orderNumber: 'ADJ', items: [{ name: 'Drip edge $1,000', qty: 10, unit: 'EA', price: 1000 }] },
    'leads/lead-1/jobs/j2': { stage: 'job_created', stageRole: 'job', property: { address: '99 Second St, Springfield, OH 45999' } },
    'leads/lead-3': { userId: 'rep-1', companyId: CO, name: 'Lee Example', address: '3 Oak Ct', stage: 'job_created', stageRole: 'job', activeJobId: 'j1' },
    'leads/lead-9': { userId: 'owner-2', companyId: 'co-2', name: 'Kim Elsewhere', address: '5 Other Rd', stage: 'job_created', stageRole: 'job', activeJobId: 'j1' },
    'photos/p1': { leadId: 'lead-1', companyId: CO, userId: 'rep-1', storagePath: 'photos/rep-1/lead-1/a.jpg', urls: { thumb: 'x', full: 'y' }, category: 'Property', phase: 'Before', description: 'private note', url: 'https://x/?token=forever', createdAt: ts(5) },
    'photos/p2': { leadId: 'lead-1', jobId: 'j2', companyId: CO, userId: 'rep-1', storagePath: 'photos/rep-1/lead-1/other-job.jpg', createdAt: ts(4) },
    'photos/p3': { leadId: 'lead-1', companyId: CO, userId: 'rep-1', source: 'homeowner', path: 'homeowner-uploads/x', storagePath: 'photos/rep-1/lead-1/homeowner.jpg', createdAt: ts(3) },
    'photos/p4': { leadId: 'lead-1', companyId: 'co-2', userId: 'owner-2', storagePath: 'photos/owner-2/lead-1/planted.jpg', createdAt: ts(2) },
    'photos/p5': { leadId: 'lead-1', companyId: CO, userId: 'rep-1', storagePath: 'documents/rep-1/lead-1/contract.html', createdAt: ts(1) },
    'photos/p6': { leadId: 'lead-3', companyId: CO, userId: 'rep-1', storagePath: 'photos/rep-1/lead-3/b.jpg', createdAt: ts(1) },
  }, users: {
    [OWNER]: { email: 'owner@example.com', emailVerified: true, customClaims: { companyId: CO, role: 'company_admin' } },
    'mgr-1': { email: 'mgr@example.com', customClaims: { companyId: CO, role: 'manager' } },
    'crew-a': { email: 'mike@example.com', emailVerified: true },
    'crew-b': { email: 'sam@example.com', emailVerified: true },
    'owner-2': { email: 'o2@example.com', emailVerified: true, customClaims: { companyId: 'co-2', role: 'company_admin' } },
  } };
}
const req = (uid, data) => { const u = W.users[uid] || {}; return { auth: uid ? { uid, token: Object.assign({ email: u.email, email_verified: u.emailVerified === true }, u.customClaims) } : null, data }; };
const office = (data, uid) => C.crewLogins(req(uid || OWNER, data));
const crew = (data, uid) => C.crewPortal(req(uid || 'crew-a', data));
const add = (data, uid) => C.crewPhotoAdd(req(uid || 'crew-a', Object.assign({ key: 'lead-1__j1', uploadId: 'a'.repeat(32), phase: 'during', dataUrl: 'data:image/jpeg;base64,' + Buffer.from('PIC one').toString('base64') }, data)));
const code = (p) => p.then(() => 'ok', (e) => e.code || String(e));
const said = (p) => p.then(() => 'ok', (e) => e.message);
/** Invite, join, and put them on lead-1's first job. */
async function crewOn(uid, email, name, leadId) {
  const { login } = await office({ action: 'invite', name: name || 'Mike Crew', email: email || 'mike@example.com', phone: '513-555-0199' });
  await crew({ action: 'join' }, uid);
  await office({ action: 'assign', loginId: login.id, leadId: leadId || 'lead-1', on: true });
  return login.id;
}

(async () => {
  console.log('A. who hands one out, and the switch');
  world();
  ok('a manager, a rep, a viewer and a crew login cannot', (await Promise.all(['manager', 'sales_rep', 'viewer', 'crew'].map((role) => code(C.crewLogins({ auth: { uid: 'mgr-1', token: { role, companyId: CO } }, data: { action: 'invite', name: 'X', email: 'x@example.com' } }))))).every((c) => c === 'permission-denied'));
  ok('nobody signed in: no', await code(C.crewLogins({ auth: null, data: { action: 'list' } })) === 'unauthenticated');
  ok('nothing was made by any of those', !Object.keys(W.docs).some((k) => k.startsWith('crew_')));
  world(false);
  ok('switch off: no invite', await said(office({ action: 'invite', name: 'Mike', email: 'mike@example.com' })) === 'Crew logins are switched off.');
  world();
  W.docs['feature_flags/mgr-9'] = { crewLogin: true }; W.docs['feature_flags/' + OWNER] = {};
  W.users['mgr-9'] = { email: 'admin2@example.com', emailVerified: true, customClaims: { companyId: CO, role: 'company_admin' } };
  ok('the switch is the owner\'s: on for one admin alone is still off', await code(office({ action: 'invite', name: 'Mike', email: 'mike@example.com' }, 'mgr-9')) === 'failed-precondition');
  world(); W.unreadable = 'feature_flags';
  ok('a switch that cannot be read is "try again", never yes', await code(office({ action: 'invite', name: 'Mike', email: 'mike@example.com' })) === 'unavailable');
  world();
  ok('an email already on the team, or the owner\'s own, is refused', await code(office({ action: 'invite', name: 'R', email: 'rep@example.com' })) === 'failed-precondition' && await code(office({ action: 'invite', name: 'R', email: 'owner@example.com' })) === 'failed-precondition');
  ok('no name or a bad email is refused', await code(office({ action: 'invite', name: ' ', email: 'a@example.com' })) === 'invalid-argument' && await code(office({ action: 'invite', name: 'A', email: 'a@b' })) === 'invalid-argument');
  const inv = await office({ action: 'invite', name: 'Mike <b>Crew</b>', email: ' Mike@Example.com ' });
  ok('an invite is one record of the company\'s, and no team member', inv.login.status === 'invited' && inv.login.email === 'mike@example.com' && !/[<>]/.test(inv.login.name)
    && W.docs['crew_logins/' + inv.login.id].companyId === CO && !W.docs['companies/' + CO + '/members/mike@example.com']);
  const again = await office({ action: 'invite', name: 'Mike', email: 'mike@example.com' });
  ok('inviting them again is the same login', again.login.id === inv.login.id && Object.keys(W.docs).filter((k) => k.startsWith('crew_logins/')).length === 1);

  console.log('B. joining');
  W.users['crew-a'].emailVerified = false;
  ok('the email must be confirmed first', (await crew({ action: 'join' })).reason === 'verify_email' && !W.users['crew-a'].customClaims);
  W.users['crew-a'].emailVerified = true;
  ok('someone nobody invited gets nothing', (await crew({ action: 'join' }, 'crew-b')).reason === 'no_invite');
  ok('they join', (await crew({ action: 'join' })).joined === true);
  const claims = W.users['crew-a'].customClaims;
  ok('the token says crew and NO companyId', claims.role === 'crew' && claims.crewCompanyId === CO && !('companyId' in claims), JSON.stringify(claims));
  ok('joining again changes nothing', (await crew({ action: 'join' })).joined === true);
  for (const [what, c, more] of [['a team member', { companyId: 'co-2', role: 'sales_rep' }], ['the platform admin', { role: 'admin' }], ['the owner claim', { owner: true }], ['an access-code login', { role: 'member' }], ['someone with their own company', {}, 'companies/crew-b'], ['someone with their own customers', {}, 'leads/own']]) {
    world(); W.users['crew-b'].customClaims = c; if (more) W.docs[more] = { ownerId: 'crew-b', userId: 'crew-b' };
    await office({ action: 'invite', name: 'Sam', email: 'sam@example.com' });
    ok(what + ' is never turned into a crew login', (await crew({ action: 'join' }, 'crew-b')).reason === 'other_account' && JSON.stringify(W.users['crew-b'].customClaims) === JSON.stringify(c));
  }
  world();
  await office({ action: 'invite', name: 'Sam', email: 'sam@example.com' }); await office({ action: 'invite', name: 'Sam', email: 'sam@example.com' }, 'owner-2');
  ok('two companies invited them: neither wins by chance', (await crew({ action: 'join' }, 'crew-b')).reason === 'two_invites' && !W.users['crew-b'].customClaims);
  world();
  const old = await office({ action: 'invite', name: 'Sam', email: 'sam@example.com' });
  W.docs['crew_logins/' + old.login.id].invitedAt = ts(Date.now() - 31 * 86400000);
  ok('an invite runs out after 30 days', (await crew({ action: 'join' }, 'crew-b')).reason === 'no_invite' && (await office({ action: 'list' })).logins[0].status === 'expired');

  console.log('C. what they see');
  world();
  const id = await crewOn('crew-a');
  const list = await crew({ action: 'jobs' });
  ok('only the job they are on', list.jobs.length === 1 && list.jobs[0].key === 'lead-1__j1' && list.company === 'Test Roofing Co');
  ok('first name and one letter, the address and the day', list.jobs[0].customer === 'Pat S.' && list.jobs[0].address === '12 Main St, Springfield, OH 45999' && list.jobs[0].start === '2026-12-30');
  ok('a list row holds these fields and no others', Object.keys(list.jobs[0]).sort().join() === 'address,customer,end,key,start,time,week');
  const job = await crew({ action: 'job', key: 'lead-1__j1' });
  ok('the job holds these fields and no others', Object.keys(job.job).sort().join() === 'access,address,customer,delivery,end,key,materials,sheet,start,time,week' && Object.keys(job).sort().join() === 'job,more,photos');
  ok('the crew sheet is there', /Tear off, 20 SQ/.test(job.job.sheet) && job.job.access === 'Side gate' && job.job.delivery === '2026-12-29');
  ok('materials by name and count', JSON.stringify(job.job.materials) === JSON.stringify([{ name: 'Drip edge ', qty: 10, unit: 'EA' }]) || job.job.materials[0].name.trim() === 'Drip edge', JSON.stringify(job.job.materials));
  const all = JSON.stringify([list, job, await crew({ action: 'photo', key: 'lead-1__j1', photoId: 'p1' })]);
  PRIVATE.filter((x) => x !== 'rep-1').forEach((x) => ok('no answer holds "' + x + '"', !all.includes(x), all.slice(Math.max(0, all.indexOf(x) - 60), all.indexOf(x) + 40)));
  ok('no answer holds a picture link that lasts', !/token=/.test(all) && /ends=15/.test(all));
  ok('this job\'s photos only: not the other job\'s, the homeowner\'s, another company\'s, or a paper', job.photos.map((p) => p.id).join() === 'p1');
  ok('a photo row holds these fields and no others', Object.keys(job.photos[0]).sort().join() === 'at,id,mine,phase,thumb');
  W.docs['leads/lead-1'].crewSheet.jobId = 'j2';
  const bare = await crew({ action: 'job', key: 'lead-1__j1' });
  ok('no saved crew sheet: none is shown, and no estimate or scope stands in', bare.job.sheet === '' && bare.job.access === '' && !/deductible/.test(JSON.stringify(bare)));
  W.docs['leads/lead-1'].firstName = '513-555-0100'; W.docs['leads/lead-1'].lastName = '';
  ok('a phone number typed as the name is not shown', (await crew({ action: 'jobs' })).jobs[0].customer === 'Customer');

  console.log('D. what they cannot open');
  world(); await crewOn('crew-a'); await crewOn('crew-b', 'sam@example.com', 'Sam Other', 'lead-3');
  ok('a job they are not on', await code(crew({ action: 'job', key: 'lead-3__j1' })) === 'not-found' && await code(crew({ action: 'photo', key: 'lead-3__j1', photoId: 'p6' })) === 'not-found');
  ok('the same customer\'s other job', await code(crew({ action: 'job', key: 'lead-1__j2' })) === 'not-found');
  ok('a photo of another job through their own job', (await Promise.all(['p2', 'p3', 'p4', 'p5', 'p6', 'nope', '../x', '']).then((l) => Promise.all(l.map((p) => code(crew({ action: 'photo', key: 'lead-1__j1', photoId: p })))))).every((c) => c === 'not-found'));
  ok('odd keys', (await Promise.all(['', null, 'lead-1', '../crew_logins/x', { a: 1 }].map((k) => code(crew({ action: 'job', key: k }))))).every((c) => c === 'not-found'));
  W.docs['crew_job_access/lead-9__j1'] = { companyId: CO, leadId: 'lead-9', jobId: 'j1', loginIds: [L.loginId(CO, 'mike@example.com')] };
  ok('another company\'s customer, even with a row that says so', await code(crew({ action: 'job', key: 'lead-9__j1' })) === 'not-found');
  ok('the office cannot put them on another company\'s job', await code(office({ action: 'assign', loginId: L.loginId(CO, 'mike@example.com'), leadId: 'lead-9', on: true })) === 'not-found');
  ok('another company\'s admin cannot use or remove this login', await code(office({ action: 'assign', loginId: L.loginId(CO, 'mike@example.com'), leadId: 'lead-9', on: true }, 'owner-2')) === 'not-found' && await code(office({ action: 'remove', loginId: L.loginId(CO, 'mike@example.com') }, 'owner-2')) === 'not-found');
  for (const [what, f] of [['closed', (l) => { l.stage = 'closed'; l.stageRole = 'won'; }], ['lost', (l) => { l.stageRole = 'lost'; l.stage = 'lost'; }], ['in the trash', (l) => { l.deleted = true; }], ['moved to another company', (l) => { l.companyId = 'co-2'; }]]) {
    world(); await crewOn('crew-a'); f(W.docs['leads/lead-1']);
    ok('a job that is ' + what + ' is gone at once', (await crew({ action: 'jobs' })).jobs.length === 0 && await code(crew({ action: 'job', key: 'lead-1__j1' })) === 'not-found' && await code(add()) === 'not-found');
  }
  ok('an owner, a rep or a stranger is not a crew login', (await Promise.all([code(crew({ action: 'jobs' }, OWNER)), code(crew({ action: 'jobs' }, 'mgr-1')), code(crew({ action: 'jobs' }, 'crew-b')), code(add({}, OWNER))])).every((c) => c === 'permission-denied'));

  console.log('E. cut off at once');
  world(); const m = await crewOn('crew-a');
  const stale = req('crew-a', { action: 'jobs' });       // the token they already hold
  await office({ action: 'assign', loginId: m, leadId: 'lead-1', on: false });
  ok('off the job: the same token opens nothing', (await C.crewPortal(stale)).jobs.length === 0 && await code(crew({ action: 'job', key: 'lead-1__j1' })) === 'not-found' && await code(add()) === 'not-found');
  await office({ action: 'assign', loginId: m, leadId: 'lead-1', on: true });
  ok('and back on', (await C.crewPortal(stale)).jobs.length === 1);
  await office({ action: 'remove', loginId: m });
  ok('removed: the token they hold is refused', await code(C.crewPortal(stale)) === 'permission-denied');
  ok('the account keeps role crew, loses the company, and is signed out', JSON.stringify(W.users['crew-a'].customClaims) === '{"role":"crew"}' && W.revoked.includes('crew-a'));
  ok('they are off every job and off the list', W.docs['crew_job_access/lead-1__j1'].loginIds.length === 0 && (await office({ action: 'list' })).logins.length === 0);
  ok('they cannot join back in on the old invite', (await crew({ action: 'join' })).reason === 'no_invite');
  await office({ action: 'invite', name: 'Mike', email: 'mike@example.com' });
  ok('asked back: they join again, with no old jobs', (await crew({ action: 'join' })).joined === true && (await crew({ action: 'jobs' })).jobs.length === 0);
  world(); const n = await crewOn('crew-a'); W.docs['feature_flags/' + OWNER].crewLogin = false;
  ok('switch off: a login gets nothing', await code(crew({ action: 'jobs' })) === 'failed-precondition' && await code(crew({ action: 'job', key: 'lead-1__j1' })) === 'failed-precondition' && await code(add()) === 'failed-precondition');
  ok('switch off: nobody can be put on a job', await code(office({ action: 'assign', loginId: n, leadId: 'lead-3', on: true })) === 'failed-precondition');
  ok('switch off: taking off a job and removing still work', (await office({ action: 'assign', loginId: n, leadId: 'lead-1', on: false })).on === false && (await office({ action: 'remove', loginId: n })).removed === true);

  console.log('F. photos');
  world(); const p = await crewOn('crew-a');
  const r = await add();
  const rec = W.docs['photos/' + r.photoId];
  ok('it lands in the job\'s own folder, with who took it', rec.leadId === 'lead-1' && rec.jobId === 'j1' && rec.userId === 'rep-1' && rec.companyId === CO && rec.source === 'crew_login' && rec.crewName === 'Mike Crew' && rec.crewLoginId === p && rec.storagePath.startsWith('photos/rep-1/lead-1/'));
  ok('not shared with the homeowner', rec.sharedWithHomeowner === false && rec.phase === 'During');
  ok('what is stored is the re-made picture', W.files[rec.storagePath].buf.toString() === 'JPEG:re-encoded');
  await add();
  ok('the same photo sent twice is filed once', Object.keys(W.files).length === 1);
  ok('they see it, marked as theirs', (await crew({ action: 'job', key: 'lead-1__j1' })).photos.some((x) => x.id === r.photoId && x.mine));
  ok('not a picture, a wrong type, too big, no phase: refused', (await Promise.all([{ uploadId: 'b'.repeat(32), dataUrl: 'data:image/jpeg;base64,' + Buffer.from('<html>').toString('base64') }, { uploadId: 'b'.repeat(32), dataUrl: 'data:text/html;base64,AAAA' }, { uploadId: 'b'.repeat(32), dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(8 * 1024 * 1024 + 60) }, { phase: 'constructor' }, { uploadId: 'x' }].map((x) => code(add(x))))).every((c) => c === 'invalid-argument') && Object.keys(W.files).length === 1);
  const d0 = W.decodes;
  ok('a photo for a job they are not on costs no decode', await code(add({ key: 'lead-3__j1', uploadId: 'c'.repeat(32) })) === 'not-found' && W.decodes === d0);
  W.limited = 'day';
  ok('the day\'s limit holds', await code(add({ uploadId: 'd'.repeat(32) })) === 'resource-exhausted');
  ok('there is no way to delete or change a photo here', (await Promise.all(['delete', 'edit', 'update', 'remove', ''].map((a) => code(crew({ action: a, key: 'lead-1__j1', photoId: r.photoId }))))).every((c) => c === 'invalid-argument'));

  console.log('G. the words filter');
  ok('prices, phones and emails come out; sizes and counts stay', L.scrub('Ridge 45 LF, 24 in. metal, 7/16 OSB, 2x4, $45.50 each, 1,200 dollars, (513) 555-0100, 5135550100, a.b@example.com', 500).replace(/\s+/g, ' ') === 'Ridge 45 LF, 24 in. metal, 7/16 OSB, 2x4, each, , , , ');
  ok('the page and the functions name the same actions', (() => { const s = fs.readFileSync(path.join(ROOT, 'docs/pro/js/pages/crew.js'), 'utf8'); return ['join', 'jobs', 'job', 'photo'].every((a) => s.includes("'" + a + "'")) && s.includes("'crewPhotoAdd'"); })());

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
