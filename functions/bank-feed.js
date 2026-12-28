'use strict';
/**
 * bank-feed.js: bankFeed (flag bankFeed, J-089, 2026-12-28). Reads the owner's business account through a
 * read-only provider, so new charges wait in the same review screen as the cost import.
 *
 *   { action: 'status' }
 *   { action: 'connect', setupToken }                 one-time token -> the key, encrypted; returns the account list
 *   { action: 'accounts', picks: [{ id, paidFrom }], since }   only these accounts are ever read
 *   { action: 'review', fresh }                       reads what is new (when due) and returns the rows
 *   { action: 'mark', ref, as: 'skipped'|'refund'|'new' }
 *   { action: 'disconnect' }                          forgets the key and every waiting line
 *
 * WHO: the platform owner's own login and nobody else (OWNER below), on top of the flag. Not a company_admin,
 * not another company, not the assistants: no Firestore rule opens these collections and no tool reads them.
 *
 * THE KEY: AES-256-GCM under BANK_FEED_KEY (made at random by the deploy, never seen by a person), tied to the
 * company and provider. It sits in bankFeeds/{companyId}/private/key, a subcollection, so an account
 * export can't include it. It never leaves the server and is never logged; a log line holds counts only.
 *
 * NOTHING HERE WRITES AN EXPENSE. A charge becomes a cost only through expenseImport, on the owner's yes, with
 * the bank's reference as externalRef, so it can't be saved twice (expense-import-logic.js).
 * The provider is one file: see bank-provider-simplefin.js for what a replacement must export.
 */
const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const Zone = require('./leaderboard-aggregate-logic');
const L = require('./expense-import-logic');
const Feed = require('./bank-feed-logic');
const simplefin = require('./bank-provider-simplefin');

const BANK_FEED_KEY = defineSecret('BANK_FEED_KEY');
const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const FLAG_NAME = 'bankFeed';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
const DAY = 86400000;
const EVERY_MS = 30 * 60000;    // opening the screen again inside half an hour reads nothing new
const PULLS_A_DAY = 20;         // SimpleFIN switches off a key that asks much more than 24 times a day
const OVERLAP_DAYS = 5;         // banks post late: read the last few days again
const BACK_DAYS = 365;

const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const hash = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

// -- the key, locked and unlocked ----------------------------------------------
function keyBytes(v) { const b = Buffer.from(String(v || '').trim(), 'base64'); return b.length === 32 ? b : null; } // unset or the deploy's stub: null
function lock(key, text, about) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(about));
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function unlock(key, box, about) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'), { authTagLength: 16 });
    d.setAAD(Buffer.from(about)); d.setAuthTag(Buffer.from(box.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8');
  } catch (_) { throw new HttpsError('failed-precondition', 'The saved bank connection can\'t be opened. Disconnect, then connect again.'); }
}
const about = (cid, provider) => 'bankFeed|' + cid + '|' + provider;

const feedRef = (db, cid) => db.doc('bankFeeds/' + cid);
const keyRef = (db, cid) => db.doc('bankFeeds/' + cid + '/private/key');
const lines = (db) => db.collection('bankFeedLines');
const lineId = (cid, ref) => cid + '_' + ref.slice(Feed.REF.length);

async function zoneOf(db, cid) {
  const p = await db.doc('companyProfile/' + cid).get(), d = (p.exists && p.data()) || {};
  return [d.timezone, d.timeZone].find((z) => typeof z === 'string' && z && Zone.validTimeZone(z)) || Zone.DEFAULT_TZ;
}
// A bank date often comes as midnight UTC, which is the evening before in Cincinnati. That one is read as the date it says.
const bankDay = (ts, tz) => (ts % 86400 === 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : Zone.ymdInZone(ts * 1000, tz));

/** What the screen may know. The key is not in here, and neither is a balance: neither is ever stored beside it. */
function view(f, ready) {
  return { ready, connected: f.status === 'on', provider: f.providerLabel || simplefin.LABEL, accounts: f.status === 'on' ? f.accounts || [] : [], picked: f.picked || {},
    since: f.since || '', syncedTo: f.syncedTo || '', lastPullMs: f.lastPullMs || 0, notices: f.notices || [] };
}

async function connect({ db, uid, companyId, key, provider, io, data, nowMs }) {
  const ref = feedRef(db, companyId), had = await ref.get();
  if (had.exists && had.data().status === 'on') throw new HttpsError('failed-precondition', 'A bank is already connected. Disconnect it first.');
  const secret = await provider.claim(data.setupToken, io);
  // The token is spent now, so the key is saved before anything else can fail.
  await keyRef(db, companyId).set(Object.assign({ provider: provider.ID, companyId, at: nowMs }, lock(key, secret, about(companyId, provider.ID))));
  const f = { companyId, userId: uid, provider: provider.ID, providerLabel: provider.LABEL, status: 'on', accounts: [], picked: {}, since: (had.exists && had.data().syncedTo) || '', syncedTo: '',
    lastPullMs: 0, pulls: { day: '', n: 0 }, notices: [], connectedAt: FieldValue.serverTimestamp() };
  await ref.set(f);
  return listAccounts({ db, companyId, key, provider, io });
}
async function secretOf(db, companyId, key, provider) {
  const k = await keyRef(db, companyId).get();
  if (!k.exists || k.data().provider !== provider.ID) throw new HttpsError('failed-precondition', 'No bank is connected.');
  return unlock(key, k.data(), about(companyId, provider.ID));
}
async function listAccounts({ db, companyId, key, provider, io }) {
  const r = await provider.accounts(await secretOf(db, companyId, key, provider), io);
  await feedRef(db, companyId).update({ accounts: r.accounts, notices: r.notices });
  return view((await feedRef(db, companyId).get()).data(), true);
}

async function pickAccounts({ db, companyId, data, nowMs, tz }) {
  const ref = feedRef(db, companyId), f = (await ref.get()).data() || {};
  if (f.status !== 'on') throw new HttpsError('failed-precondition', 'No bank is connected.');
  const known = new Set((f.accounts || []).map((a) => a.id)), picked = {};
  (Array.isArray(data.picks) ? data.picks.slice(0, 50) : []).forEach((p) => {
    const id = s(p && p.id, 200);
    if (!known.has(id) || !['business_debit_card', 'business_credit_card'].includes(p.paidFrom)) throw new HttpsError('invalid-argument', 'Pick from the accounts listed.');
    picked[id] = p.paidFrom;
  });
  if (!Object.keys(picked).length) throw new HttpsError('invalid-argument', 'Pick at least one account.');
  const today = Zone.ymdInZone(nowMs, tz), since = s(data.since, 10);
  if (L.parseDate(since) !== since || since > today || since < addDays(today, -BACK_DAYS)) throw new HttpsError('invalid-argument', 'Pick a start date in the last year.');
  // A new account or an earlier start means reading from the start again. Lines already here are not added twice.
  const same = since === f.since && Object.keys(picked).every((id) => f.picked && f.picked[id]);
  await ref.update(Object.assign({ picked, since }, same ? {} : { syncedTo: '', lastPullMs: 0 }));
  return view((await ref.get()).data(), true);
}

/** Books the calls before they are made, so two open screens can't use up the day's allowance twice. */
async function book({ db, companyId, nowMs, tz, fresh, maxDays }) {
  return db.runTransaction(async (tx) => {
    const ref = feedRef(db, companyId), f = (await tx.get(ref)).data() || {};
    if (f.status !== 'on' || !Object.keys(f.picked || {}).length) return null;
    const today = Zone.ymdInZone(nowMs, tz), n = f.pulls && f.pulls.day === today ? f.pulls.n : 0;
    const from = f.syncedTo && addDays(f.syncedTo, -OVERLAP_DAYS) > f.since ? addDays(f.syncedTo, -OVERLAP_DAYS) : f.since;
    const spans = [];
    for (let a = from; a <= today; a = addDays(a, maxDays)) spans.push([a, addDays(a, maxDays)]);
    if (nowMs - (f.lastPullMs || 0) < (fresh ? 60000 : EVERY_MS)) return null;
    if (n + spans.length > PULLS_A_DAY) return { over: true };
    tx.update(ref, { lastPullMs: nowMs, pulls: { day: today, n: n + spans.length } });
    return { spans, today, ids: Object.keys(f.picked) };
  });
}

async function pull({ db, uid, companyId, key, provider, io, nowMs, tz, fresh }) {
  const b = await book({ db, companyId, nowMs, tz, fresh, maxDays: provider.MAX_DAYS });
  if (!b) return 0;
  if (b.over) { await feedRef(db, companyId).update({ notices: ['The bank has been checked enough for today. New charges come in tomorrow.'] }); return 0; }
  const secret = await secretOf(db, companyId, key, provider), notices = new Set();
  let complete = true, added = 0;
  for (const [a, z] of b.spans) {
    const r = await provider.transactions(secret, { ids: b.ids, from: Date.parse(a + 'T00:00:00Z') / 1000, to: Date.parse(z + 'T00:00:00Z') / 1000 }, io);
    r.notices.forEach((n) => notices.add(n));
    if (!r.complete) complete = false;
    added += await store({ db, uid, companyId, provider, list: r.transactions, since: a, tz });
  }
  // A bank that answered with an error may have left lines out, so the next read starts from the same day.
  await feedRef(db, companyId).update(Object.assign({ notices: [...notices].slice(0, 5) }, complete ? { syncedTo: b.today } : {}));
  return added;
}

async function store({ db, uid, companyId, provider, list, since, tz }) {
  const docs = new Map();
  list.forEach((t) => {
    const ref = Feed.REF + hash([provider.ID, t.accountId, t.id]), date = bankDay(t.ts, tz);
    if (date >= since) docs.set(lineId(companyId, ref), { companyId, userId: uid, accountId: t.accountId, ref, date, cents: t.cents, text: t.text });
  });
  const all = [...docs];
  let added = 0;
  for (let i = 0; i < all.length; i += 200) {
    const part = all.slice(i, i + 200);
    added += await db.runTransaction(async (tx) => {
      const had = await tx.getAll(...part.map(([id]) => lines(db).doc(id)));
      let n = 0;
      part.forEach(([id, d], k) => {
        const old = had[k].exists ? had[k].data() : null;
        if (!old) { n++; tx.set(lines(db).doc(id), Object.assign({ status: 'new', refund: false }, d)); }
        // The bank can correct a line after the fact. What the owner said about it stays.
        else if (old.cents !== d.cents || old.date !== d.date || old.text !== d.text) tx.update(lines(db).doc(id), { cents: d.cents, date: d.date, text: d.text });
      });
      return n;
    });
  }
  return added;
}

async function rowsFor({ db, companyId, f }) {
  const get = (field) => db.collection('expenses').where(field, '==', companyId).select('companyId', 'supplier', 'category', 'costType', 'entryType', 'deleted', 'externalRef', 'date').get();
  const [mine, byCo, byUid] = await Promise.all([lines(db).where('companyId', '==', companyId).get(), get('companyId'), get('userId')]);
  const ex = new Map();
  [byCo, byUid].forEach((sn) => sn.docs.forEach((d) => { const e = d.data(); if (!e.companyId || e.companyId === companyId) ex.set(d.id, Object.assign({}, e, { ms: e.date && e.date.toMillis ? e.date.toMillis() : 0 })); }));
  return Feed.review(mine.docs.map((d) => d.data()).filter((d) => d.date >= f.since), { expenses: [...ex.values()], paidFrom: f.picked || {} });
}
async function review(a) {
  const f0 = (await feedRef(a.db, a.companyId).get()).data() || {};
  if (f0.status !== 'on') return view(f0, true);
  let problem = '';
  try { await pull(Object.assign({}, a, { fresh: a.data.fresh === true })); }
  catch (e) { if (!e.code) throw e; problem = e.message; } // the lines already here still show, with what went wrong
  const f = (await feedRef(a.db, a.companyId).get()).data();
  const r = await rowsFor({ db: a.db, companyId: a.companyId, f });
  return Object.assign(view(f, true), { problem, waiting: r.rows.length, rows: r.rows.slice(0, L.MAX_ROWS), moneyIn: r.moneyIn.slice(0, 200), moneyInCount: r.moneyIn.length, skipped: r.skipped.slice(0, 100) });
}

async function mark({ db, companyId, data }) {
  const ref = s(data.ref, 80);
  if (!/^bank:[0-9a-f]{32}$/.test(ref) || !['skipped', 'refund', 'new'].includes(data.as)) throw new HttpsError('invalid-argument', 'Which line?');
  const d = lines(db).doc(lineId(companyId, ref)), had = await d.get();
  if (!had.exists || had.data().companyId !== companyId) throw new HttpsError('not-found', 'That line was not found.');
  await d.update({ status: data.as === 'skipped' ? 'skipped' : 'new', refund: data.as === 'refund' });
  return { marked: data.as };
}

async function disconnect({ db, companyId, key, provider, io }) {
  let end = { revoked: false, steps: [] };
  // The provider is told first, while the key still opens. Whatever it answers, the key is forgotten here.
  try { end = await provider.revoke(key && await secretOf(db, companyId, key, provider), io); }
  catch (_) { end = await provider.revoke(null, io).catch(() => end); }
  await keyRef(db, companyId).delete();
  const ref = feedRef(db, companyId);
  if ((await ref.get()).exists) await ref.update({ status: 'off', accounts: [], picked: {}, notices: [], disconnectedAt: FieldValue.serverTimestamp() });
  const mine = await lines(db).where('companyId', '==', companyId).get();
  for (let i = 0; i < mine.docs.length; i += 400) { const b = db.batch(); mine.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref)); await b.commit(); }
  return { disconnected: true, revoked: end.revoked === true, steps: end.steps, cleared: mine.docs.length };
}

/** Every dependency is injected so the test drives it with fakes. */
async function run({ db, uid, companyId, data, rawKey, provider = simplefin, io, nowMs = Date.now() }) {
  const key = keyBytes(rawKey), a = { db, uid, companyId, data, key, provider, io, nowMs };
  if (data.action === 'status') { const f = await feedRef(db, companyId).get(); return view((f.exists && f.data()) || {}, !!key); }
  if (data.action === 'disconnect') return disconnect(a);
  if (!key) throw new HttpsError('failed-precondition', 'The bank feed is not set up on the server yet.');
  a.tz = await zoneOf(db, companyId);
  if (data.action === 'connect') return connect(a);
  if (data.action === 'refreshAccounts') return listAccounts(a);
  if (data.action === 'accounts') return pickAccounts(a);
  if (data.action === 'review') return review(a);
  if (data.action === 'mark') return mark(a);
  throw new HttpsError('invalid-argument', 'Unknown action');
}

exports.bankFeed = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, secrets: [BANK_FEED_KEY], timeoutSeconds: 180, memory: '512MiB', maxInstances: 2 },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(request.auth.token);
    const companyId = String((request.auth.token || {}).companyId || uid);
    if (uid !== OWNER || companyId !== OWNER) throw new HttpsError('permission-denied', 'Only the owner can open the bank feed.');
    await callableRateLimit(request, 'bankFeed', 30, 60_000);
    const db = getFirestore();
    if (!(await require('./doc-evidence').flagForUid(db, uid, { flag: FLAG_NAME }))) throw new HttpsError('failed-precondition', 'The bank feed is not turned on yet.');
    const data = request.data && typeof request.data === 'object' ? request.data : {};
    try {
      const out = await run({ db, uid, companyId, data, rawKey: process.env.BANK_FEED_KEY });
      if (data.action !== 'status') logger.info('bank_feed', { action: s(data.action, 20), waiting: out.waiting || 0, accounts: (out.accounts || []).length, problem: !!out.problem });
      return out;
    } catch (e) {
      if (e instanceof simplefin.ProviderError) throw new HttpsError(e.code, e.message);
      if (e instanceof HttpsError) throw e;
      logger.error('bank_feed_failed', { action: s(data.action, 20), kind: e && e.name });
      throw new HttpsError('internal', 'The bank feed hit a problem. Nothing was saved or changed in your costs.');
    }
  }
);
exports._test = { run, lock, unlock, keyBytes, bankDay, OWNER, FLAG_NAME };
