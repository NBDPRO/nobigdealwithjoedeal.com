#!/usr/bin/env node
/*
 * portal-link-life-2026-12-29.test.js: one project page link per customer, good until 90 days after the job closes
 * (functions/portal-link-life.js, flag PORTAL_LINK_JOB_LIFE_ENABLED, off). The real portal.js and portal-moments.js
 * handlers run over a fake Firestore. The safety half: a link that no longer opens never comes back, a revoked one
 * stays revoked, a lost customer keeps today's shorter life, nothing already sent ends early, and there is a cap.
 * Every person and link is made up. Run: node tests/portal-link-life-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const { read, suite } = require('./lib/src-kit');
const { ok, section, done } = suite('How long a project page link lasts');
const FN = path.join(__dirname, '..', 'functions'), fn = (f) => path.join(FN, f);
const DAY = 86400000, FLAG = 'PORTAL_LINK_JOB_LIFE_ENABLED';

// ── a small Firestore, and the packages around it ─────────────────────────
let W = { docs: {}, reads: 0, seq: 0, beforeCommit: null };
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const at = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const FieldValue = { serverTimestamp: () => at(Date.now()), increment: (n) => ({ inc: n }), delete: () => ({ del: 1 }), arrayUnion: (...a) => a };
const put = (was, v) => { const o = Object.assign({}, was); Object.keys(v).forEach((k) => { const x = v[k]; if (x && x.inc) o[k] = (Number(o[k]) || 0) + x.inc; else if (x && x.del) delete o[k]; else o[k] = x; }); return o; };
const snap = (p) => ({ exists: !!W.docs[p], id: p.split('/').pop(), ref: ref(p), data: () => (W.docs[p] ? Object.assign({}, W.docs[p]) : undefined) });
function ref(p) {
  return { path: p, id: p.split('/').pop(), get: async () => { W.reads++; return snap(p); }, set: async (v, o) => { W.docs[p] = put(o && o.merge ? W.docs[p] : {}, v); }, create: async (v) => { W.docs[p] = put({}, v); },
    update: async (v) => { if (!W.docs[p]) throw new Error('NOT_FOUND ' + p); W.docs[p] = put(W.docs[p], v); }, delete: async () => { delete W.docs[p]; }, collection: (n) => coll(p + '/' + n) };
}
function query(name, wh) {
  const q = { where: (f, op, v) => query(name, wh.concat([[f, op, v]])), orderBy: () => q, limit: () => q, select: () => q, get: async () => {
    W.reads++;
    const docs = Object.keys(W.docs).filter((k) => k.startsWith(name + '/') && !k.slice(name.length + 1).includes('/') && wh.every(([f, op, v]) => op !== '==' || W.docs[k][f] === v)).map(snap);
    return { empty: !docs.length, size: docs.length, docs, forEach: (f) => docs.forEach(f) };
  } };
  return q;
}
const coll = (name) => Object.assign(query(name, []), { doc: (id) => ref(name + '/' + (id || 'auto' + (++W.seq))), add: async (v) => { const r = ref(name + '/auto' + (++W.seq)); await r.set(v); return r; } });
const DB = { doc: ref, collection: coll,
  batch: () => { const ops = [], b = { set: (r, v, o) => { ops.push(() => r.set(v, o)); return b; }, update: (r, v) => { ops.push(() => r.update(v)); return b; }, delete: (r) => { ops.push(() => r.delete()); return b; }, commit: async () => { for (const f of ops) await f(); } }; return b; },
  runTransaction: async (f) => {
    if (W.beforeCommit) { const go = W.beforeCommit; W.beforeCommit = null; await go(); }   // somebody else got there first
    const w = [], tx = { get: (r) => r.get(), set: (r, v, o) => { w.push(() => r.set(v, o)); return tx; }, create: (r, v) => { w.push(() => r.create(v)); return tx; }, update: (r, v) => { w.push(() => r.update(v)); return tx; }, delete: (r) => { w.push(() => r.delete()); return tx; } };
    const out = await f(tx); for (const x of w) await x(); return out;
  } };
const logger = { info() {}, warn() {}, error() {}, debug() {} }, second = (o, h) => (typeof o === 'function' ? o : h);
const https = { onCall: second, onRequest: second, HttpsError }, param = (name) => ({ name, value: () => '' });
const none = (n) => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : none(n)), apply: () => { throw new Error(n + ' must not be called'); }, construct: () => none(n) });
const PKG = {
  'firebase-functions/v2/https': https, 'firebase-functions/v2': { logger, https }, 'firebase-functions': { logger, https }, 'firebase-functions/logger': logger,
  'firebase-functions/params': { defineSecret: param, defineString: param, defineInt: param, defineBoolean: param },
  'firebase-functions/v2/firestore': { onDocumentCreated: second, onDocumentWritten: second, onDocumentUpdated: second, onDocumentDeleted: second }, 'firebase-functions/v2/scheduler': { onSchedule: second },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp: { fromMillis: at, now: () => at(Date.now()), fromDate: (d) => at(d.getTime()) }, FieldPath: { documentId: () => '__name__' } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({ file: () => ({ delete: async () => {} }) }) }) }, 'firebase-admin/auth': { getAuth: () => ({}) }, 'firebase-admin/messaging': { getMessaging: () => none('messaging') },
  'firebase-admin/app': { getApps: () => [1], initializeApp() {}, getApp: () => ({}) }, 'firebase-admin': { apps: [1], firestore: () => DB }, stripe: none('stripe'), twilio: none('twilio'), resend: { Resend: none('resend') }, sharp: none('sharp'),
};
const limiter = { enforceRateLimit: async () => ({ count: 1 }), httpRateLimit: async () => true, clientIp: () => '203.0.113.9', hashKey: String, rateLimitIpKey: String };
const FILES = { [fn('integrations/upstash-ratelimit.js')]: limiter, [fn('rate-limit.js')]: limiter, [fn('push-functions.js')]: { sendCustomNotification: async () => ({ sent: 0 }) }, [fn('integrations/sentry.js')]: { withSentry: (n, f) => f, captureException() {}, ensureInit() {}, installRejectionHook() {} } };
const load = Module._load;
Module._load = function (r, parent, main) {
  if (PKG[r]) return PKG[r];
  if (r[0] === '.') { let f = null; try { f = Module._resolveFilename(r, parent, main); } catch (_) { /* the real load says so */ } if (f && FILES[f]) return FILES[f]; }
  return load.apply(this, arguments);
};
global.fetch = async () => { throw new Error('no network in this suite'); };
const L = require(fn('portal-link-life.js')), PORTAL = require(fn('portal.js')), MOMENTS = require(fn('portal-moments.js'));

// ── the made-up customer ──────────────────────────────────────────────────
const NOW = Date.now(), ago = (d) => at(NOW - d * DAY), ahead = (d) => at(NOW + d * DAY), left = (t) => Math.round((t.toMillis() - NOW) / DAY);
const tok = (x) => Object.assign({ leadId: 'pat', ownerUid: 'rep', companyId: 'co', mintedAt: ago(10), expiresAt: ahead(20), uses: 3, maxUses: 100 }, x);
const lead = (x) => Object.assign({ userId: 'rep', companyId: 'co', firstName: 'Pat', lastName: 'Example', stage: 'crew_scheduled', stageStartedAt: ago(1) }, x);
const A = 'AAAAAAAAAAAAAAAAAAAAAAAA', B = 'BBBBBBBBBBBBBBBBBBBBBBBB';
const world = (l, tokens) => { W = { docs: { 'leads/pat': l, 'users/rep': { displayName: 'Rep' } }, reads: 0, seq: 0, beforeCommit: null }; Object.keys(tokens || {}).forEach((k) => { W.docs['portal_tokens/' + k] = tokens[k]; }); };
const T = (id) => W.docs['portal_tokens/' + id], links = () => Object.keys(W.docs).filter((k) => k.startsWith('portal_tokens/')).length;
const flag = (v) => { if (v) process.env[FLAG] = 'true'; else delete process.env[FLAG]; };
const ask = (data) => PORTAL.createPortalToken({ auth: { uid: 'rep', token: { companyId: 'co' } }, data: Object.assign({ leadId: 'pat', ttlDays: 30 }, data), rawRequest: { ip: '203.0.113.9', headers: {} } });
const revoke = (data) => PORTAL.revokePortalToken({ auth: { uid: 'rep', token: { companyId: 'co' } }, data, rawRequest: { ip: '203.0.113.9', headers: {} } });
async function openPage(token) {
  const res = { statusCode: 200, set() { return res; }, setHeader() { return res; }, status(c) { res.statusCode = c; return res; }, json(b) { res.body = b; return res; }, send(b) { res.body = b; return res; }, end() { return res; } };
  await PORTAL.getHomeownerPortalView({ method: 'POST', body: { token }, headers: {}, ip: '203.0.113.9', get: () => '' }, res);
  await new Promise((r) => setTimeout(r, 5));
  return res;
}
const move = async (before, after) => { W.docs['leads/pat'] = after; await MOMENTS.portalMomentOnLead({ params: { leadId: 'pat' }, data: { before: { data: () => before }, after: { data: () => after } } }); };

(async () => {
  section('The rule');
  const next = (t, l, on) => L.nextLife(tok(t), l, NOW, on !== false), days = (n) => n && Math.round((n.expiresAtMs - NOW) / DAY);
  ok('signed and not closed: 180 days from now', ['contract_signed', 'crew_scheduled', 'install_complete', 'invoiced', 'final_payment', 'warranty_claim', 'service_approved', 'warranty_scheduled'].every((stage) => days(next({}, lead({ stage }))) === 180));
  ok('a company\'s own stage goes by its role', days(next({}, lead({ stage: 'tear off', stageRole: 'job' }))) === 180 && next({}, lead({ stage: 'maybe', stageRole: 'active' })) === null);
  ok('not signed: nothing moves', ['new', 'inspected', 'claim_filed', 'estimate_sent_cash', 'negotiating', 'loan_approved', 'service_quoted'].every((stage) => next({}, lead({ stage })) === null));
  ok('closed: 90 days after it closed, not after it was sold', days(next({}, lead({ stage: 'closed', stageStartedAt: ago(5), closedAt: ago(200) }))) === 85);
  ok('closed long ago: the link keeps the end date it has', next({}, lead({ stage: 'closed', stageStartedAt: ago(300) })) === null);
  ok('closed, and the record does not say when: nothing moves', next({}, lead({ stage: 'closed', stageStartedAt: null })) === null);
  ok('lost, in Trash or archived: a link of today\'s kind is left alone', [{ stage: 'lost' }, { deleted: true }, { archived: true }].every((x) => next({}, lead(x)) === null) && next({}, null) === null);
  const long = { expiresAt: ahead(170), floorAt: ahead(20) };
  ok('...and one that was made longer goes back to its first end date', [{ stage: 'lost' }, { deleted: true }, { archived: true }, { stage: 'x', stageRole: 'lost' }].every((x) => days(next(long, lead(x))) === 20) && days(next({ expiresAt: ahead(170), floorAt: ago(3) }, lead({ stage: 'lost' }))) === -3);
  ok('closing brings 180 back to 90 after the close, never below the first end date', days(next(long, lead({ stage: 'closed', stageStartedAt: at(NOW) }))) === 90 && days(next({ expiresAt: ahead(170), floorAt: ahead(88) }, lead({ stage: 'closed', stageStartedAt: ago(30) }))) === 88);
  const after = next(long, lead({ stage: 'closed', stageStartedAt: at(NOW) }));
  ok('a second job that is lost does not cut the first one\'s 90 days', next({ expiresAt: at(after.expiresAtMs), floorAt: at(after.floorAtMs) }, lead({ stage: 'lost' })) === null);
  ok('two years from the day it was made is the end, whatever the job does', days(next({ mintedAt: ago(700), expiresAt: ahead(10) }, lead())) === 30 && next({ mintedAt: ago(720), expiresAt: ahead(9.9), floorAt: ahead(9.9) }, lead()) === null && days(next({ mintedAt: ago(700), expiresAt: ahead(5) }, lead({ stage: 'closed', stageStartedAt: at(NOW) }))) === 30);
  ok('a link that does not open is never touched: expired, revoked, used up, another company\'s, a preview, no dates', [{ expiresAt: ago(1) }, { revokedAt: ago(1) }, { uses: 100 }, { companyId: 'other' }, { purpose: 'preview' }, { mintedAt: null }, { expiresAt: null }].every((x) => next(x, lead()) === null));
  ok('running low on opens: 100 more, 1,000 at most, and never fewer', next({ uses: 80 }, lead()).maxUses === 180 && next({ uses: 980, maxUses: 1000 }, lead()).maxUses === 1000 && next({}, lead()).maxUses === 100);
  ok('nothing is rewritten for a few days', next({ expiresAt: ahead(176), floorAt: ahead(20) }, lead()) === null);
  ok('flag off: nothing moves out; one already made longer is still brought back', next({}, lead(), false) === null && next(long, lead(), false) === null && days(next(long, lead({ stage: 'lost' }), false)) === 20);

  section('Off: one link, and it lasts the days it was asked for (J-127 item 4, 2026-12-30)');
  flag(false);
  world(lead(), { [A]: tok() });
  let out = await ask();
  ok('asking again gives the link the customer already has, good for 30 days from now', out.token === A && links() === 1 && left(at(out.expiresAt)) === 30 && left(T(A).expiresAt) === 30 && !('floorAt' in T(A)));
  world(lead(), { [A]: tok({ expiresAt: ahead(60) }) });
  out = await ask();
  ok('one already good for longer is never cut short', out.token === A && left(T(A).expiresAt) === 60);
  world(lead(), { [A]: tok({ revokedAt: ago(1), expiresAt: ago(1) }) }); const dead = JSON.stringify(T(A));
  out = await ask();
  ok('one that was turned off stays off: a new link is made', out.token !== A && links() === 2 && JSON.stringify(T(A)) === dead);
  world(lead(), { [A]: tok() });
  await openPage(A);
  ok('opening one counts the open and moves nothing', T(A).uses === 4 && left(T(A).expiresAt) === 20 && !('floorAt' in T(A)));
  W.reads = 0; await move(lead(), lead({ stage: 'closed' }));
  ok('a stage change reads no links', W.reads === 0 && left(T(A).expiresAt) === 20);

  section('On: one link');
  flag(true);
  world(lead(), { [A]: tok(), [B]: tok({ expiresAt: ahead(5) }) });
  out = await ask();
  ok('asking again gives the link the customer already has', out.token === A && links() === 2 && left(at(out.expiresAt)) === 180 && left(T(A).expiresAt) === 180);
  ok('the other one is left as it was', left(T(B).expiresAt) === 5 && !('floorAt' in T(B)));
  world(lead({ stage: 'estimate_sent_cash' }), { [A]: tok({ expiresAt: ahead(4) }) });
  out = await ask();
  ok('not signed yet: the same link, good for the 30 days a new one would have had', out.token === A && left(at(out.expiresAt)) === 30 && left(T(A).floorAt) === 30);
  world(lead(), {});
  out = await ask();
  ok('no link yet: one is made, and lasts with the job from the start', links() === 1 && left(at(out.expiresAt)) === 180 && left(T(out.token).floorAt) === 30);
  for (const [why, t] of [['revoked', { revokedAt: ago(1), expiresAt: ago(1) }], ['expired', { expiresAt: ago(1) }], ['used up', { uses: 100 }], ['made for another rep', { ownerUid: 'someone' }], ['near its two years', { mintedAt: ago(715) }]]) {
    world(lead(), { [A]: tok(t) }); const was = JSON.stringify(T(A));
    out = await ask();
    ok(why + ': a new link, and the old one untouched', out.token !== A && JSON.stringify(T(A)) === was);
  }
  world(lead(), { [A]: tok() });
  out = await ask({ purpose: 'preview' });
  ok('the rep\'s own preview is still a link of its own, one day', out.token !== A && T(out.token).purpose === 'preview' && left(at(out.expiresAt)) === 1 && left(T(A).expiresAt) === 20);
  world(lead(), { [A]: tok() }); W.beforeCommit = () => ref('portal_tokens/' + A).update({ revokedAt: at(NOW), expiresAt: ago(0.01) });
  out = await ask();
  ok('revoked between the look and the write: it stays revoked', out.token !== A && !!T(A).revokedAt && left(T(A).expiresAt) <= 0 && !('floorAt' in T(A)));

  section('On: as the job goes');
  world(lead(), { [A]: tok() });
  let r = await openPage(A);
  ok('opening the page moves the date, and the open still counts', r.statusCode === 200 && left(T(A).expiresAt) === 180 && left(T(A).floorAt) === 20 && T(A).uses === 4, r.statusCode + ' ' + JSON.stringify(r.body).slice(0, 100));
  const closed = lead({ stage: 'closed', stageStartedAt: at(NOW) });
  await move(lead(), closed);
  ok('the job closes: 90 days', left(T(A).expiresAt) === 90 && left(T(A).floorAt) === 90);
  W.reads = 0; await move(closed, Object.assign({}, closed, { notes: 'x' }));
  ok('any other edit reads nothing', W.reads === 0 && left(T(A).expiresAt) === 90);
  await move(lead({ stage: 'negotiating' }), lead({ stage: 'contract_signed' }));
  ok('a job signed on a link sent before the signing: it lasts with the job', left(T(A).expiresAt) === 180);
  world(lead(), { [A]: tok({ expiresAt: ahead(170), floorAt: ahead(20) }), [B]: tok({ expiresAt: ago(1) }) });
  await move(lead(), lead({ stage: 'lost' }));
  ok('lost: back to its first end date; the expired one stays expired', left(T(A).expiresAt) === 20 && left(T(B).expiresAt) === -1);
  world(lead({ stage: 'lost' }), { [A]: tok({ expiresAt: ahead(170), floorAt: ago(3) }) });
  r = await openPage(A);
  ok('lost, and the stage change was missed: the page refuses and the link is over', r.statusCode === 410 && r.body.code === 'expired' && left(T(A).expiresAt) === -3);
  W.docs['leads/pat'] = lead(); r = await openPage(A);
  ok('...and it does not come back with the job', r.statusCode === 410);
  world(lead(), { [A]: tok({ expiresAt: ago(1) }) });
  r = await openPage(A); await move(lead(), lead({ stage: 'install_in_progress' }));
  ok('an expired link on an open job stays expired', r.statusCode === 410 && left(T(A).expiresAt) === -1);
  world(lead(), { [A]: tok({ expiresAt: ahead(170), floorAt: ahead(20) }) });
  await revoke({ leadId: 'pat' }); r = await openPage(A); await move(lead(), lead({ stage: 'install_complete' }));
  ok('revoked: refused, and no stage change brings it back', r.statusCode === 410 && !!T(A).revokedAt && T(A).expiresAt.toMillis() <= Date.now());

  section('Wiring');
  const REG = require(fn('flags-registry.js')), row = REG.FLAGS.find((f) => f.name === FLAG);
  ok('registered, dark, and on in no settings file', row && row.dark === true && REG.stateFor(row.kind, null) === 'OFF' && !read('functions/.env.nobigdeal-pro').includes(FLAG));
  ok('only the word true turns it on', (() => { process.env[FLAG] = 'yes'; const a = L.on(); process.env[FLAG] = 'true'; const b = L.on(); flag(false); return !a && b && !L.on(); })());
  ok('the runbook says what the numbers are', [L.OPEN_DAYS, L.AFTER_CLOSE_DAYS].every((n) => read('documentation/runbooks/PORTAL-LINK-LIFE.md').includes(n + ' days')) && L.CAP_DAYS === 730);
  Module._load = load;
  done();
})().catch((e) => { console.error(e); process.exit(1); });
