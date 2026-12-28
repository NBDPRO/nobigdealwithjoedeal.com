'use strict';
/**
 * bank-feed.js: bankFeed (flag bankFeed, J-089, 2026-12-28). Reads the owner's business account through a
 * read-only provider, so new charges wait in the same review screen as the cost import.
 *
 *   { action: 'status' }
 *   { action: 'connect', publishableKey? }            opens one bank sign-in for /pro/bank-connect
 *   { action: 'linked' }                              after it: what the bank shared
 *   { action: 'refreshAccounts' }
 *   { action: 'accounts', picks: [{ id, paidFrom }], since }   only these accounts are ever read
 *   { action: 'review', fresh }                       reads what is new (when due) and returns the rows
 *   { action: 'mark', ref, as: 'skipped'|'refund'|'new' }
 *   { action: 'disconnect' }                          lets the bank go at the provider, forgets every waiting line
 *
 * WHO: the platform owner's own login and nobody else (OWNER below), on top of the flag. Not a company_admin,
 * not another company, not the assistants: no Firestore rule opens these collections and no tool reads them.
 *
 * SECRETS: only STRIPE_SECRET_KEY, bound the way every other Stripe function binds it. No bank token exists here: the
 * record holds Stripe's ids for the linked accounts, which open nothing without that key. The one-time client secret
 * of a sign-in goes to the owner's page and is never stored or logged. A log line holds counts only.
 *
 * NOTHING HERE WRITES AN EXPENSE, and nothing here is a payment. A charge becomes a cost only through expenseImport,
 * on the owner's yes, with the bank's reference as externalRef, so it can't be saved twice (expense-import-logic.js).
 * The provider is one file: see bank-provider-stripe.js for what a replacement must export.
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
const bank = require('./bank-provider-stripe');

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_API_VERSION = '2023-10-16'; // pinned, mirrors stripe.js
const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const FLAG_NAME = 'bankFeed';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
const DAY = 86400000;
const EVERY_MS = 30 * 60000;    // opening the screen again inside half an hour asks nothing new
const FRESH_MS = 10000;         // "Check now"

const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const hash = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

let _stripe = null;
/** Null until a real key is set (the deploy's stub is not one). */
function stripeClient(raw) {
  const key = String(raw || '').trim();
  if (!/^(sk|rk)_/.test(key)) return null;
  if (!_stripe) { const Stripe = require('stripe'); _stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2, timeout: 20000 }); }
  return _stripe;
}

const feedRef = (db, cid) => db.doc('bankFeeds/' + cid);
const lines = (db) => db.collection('bankFeedLines');
const lineId = (cid, ref) => cid + '_' + ref.slice(Feed.REF.length);
const feedOf = async (db, cid) => (await feedRef(db, cid).get()).data() || {};

async function zoneOf(db, cid) {
  const p = await db.doc('companyProfile/' + cid).get(), d = (p.exists && p.data()) || {};
  return [d.timezone, d.timeZone].find((z) => typeof z === 'string' && z && Zone.validTimeZone(z)) || Zone.DEFAULT_TZ;
}
// A bank date often comes as midnight UTC, which is the evening before in Cincinnati. That one is read as the date it says.
const bankDay = (ts, tz) => (ts % 86400 === 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : Zone.ymdInZone(ts * 1000, tz));

/** What the screen may know. No balance is here, because none is ever asked for. */
function view(f, ready, provider) {
  const on = f.status === 'on';
  return { ready, connected: on, provider: provider.LABEL, hasKey: !!f.publishableKey, backDays: provider.MAX_BACK_DAYS, accounts: on ? f.accounts || [] : [], picked: on ? f.picked || {} : {},
    since: f.since || '', syncedTo: f.syncedTo || '', lastPullMs: f.lastPullMs || 0, notices: on ? f.notices || [] : [] };
}

async function connect({ db, uid, companyId, provider, io, data }) {
  const ref = feedRef(db, companyId), f = await feedOf(db, companyId), pk = s(data.publishableKey, 300) || f.publishableKey || '';
  if (!/^pk_(live|test)_[A-Za-z0-9]{8,}$/.test(pk)) throw new HttpsError('invalid-argument', 'Paste the publishable key from Stripe. It starts with pk_live_.');
  let holder = await provider.holder(f.holder, companyId, io);
  const keep = (id) => ref.set(Object.assign({ companyId, userId: uid, status: 'off', accounts: [], picked: {}, cursors: {}, since: '', syncedTo: '', lastPullMs: 0, notices: [] }, f, { provider: provider.ID, holder: id }));
  await keep(holder); // before anything can be linked to it
  let open;
  try { open = await provider.start(holder, io); } catch (e) {
    if (!e.missing) throw e; // deleted by hand at the provider: make another
    holder = await provider.holder('', companyId, io, holder); await keep(holder);
    open = await provider.start(holder, io);
  }
  if (open.live !== pk.startsWith('pk_live_')) throw new HttpsError('invalid-argument', open.live ? 'That is the test key. Paste the one that starts with pk_live_.' : 'NBD Pro is on a Stripe test key here, so it needs the pk_test_ key.');
  await ref.update({ publishableKey: pk });
  return { clientSecret: open.clientSecret, publishableKey: pk };
}

/** The list of what the bank shared. must = the owner just came back from the bank, so an empty list is worth saying. */
async function listAccounts({ db, companyId, provider, io }, must) {
  const ref = feedRef(db, companyId), f = await feedOf(db, companyId);
  if (!f.holder || (f.status !== 'on' && !must)) throw new HttpsError('failed-precondition', 'No bank is connected.');
  const list = await provider.accounts(f.holder, io);
  if (must && !list.length) throw new HttpsError('failed-precondition', 'The bank shared no account. Try again, and pick the business account when the bank asks.');
  const has = (o) => Object.fromEntries(Object.entries(o || {}).filter(([id]) => list.some((a) => a.id === id)));
  const picked = has(f.picked), lost = Object.keys(f.picked || {}).length && !Object.keys(picked).length;
  // An account linked again can come back under a new id. It is then picked again, from the last day read.
  await ref.update(Object.assign({ status: 'on', accounts: list, picked, cursors: has(f.cursors) }, lost && f.syncedTo ? { since: f.syncedTo } : {}, must ? { lastPullMs: 0, notices: [], connectedAt: FieldValue.serverTimestamp() } : {}));
  return view(await feedOf(db, companyId), true, provider);
}

async function pickAccounts({ db, companyId, provider, io, data, nowMs, tz }) {
  const ref = feedRef(db, companyId), f = await feedOf(db, companyId);
  if (f.status !== 'on') throw new HttpsError('failed-precondition', 'No bank is connected.');
  const known = new Set((f.accounts || []).map((a) => a.id)), picked = {};
  (Array.isArray(data.picks) ? data.picks.slice(0, 50) : []).forEach((p) => {
    const id = s(p && p.id, 200);
    if (!known.has(id) || !['business_debit_card', 'business_credit_card'].includes(p.paidFrom)) throw new HttpsError('invalid-argument', 'Pick from the accounts listed.');
    picked[id] = p.paidFrom;
  });
  if (!Object.keys(picked).length) throw new HttpsError('invalid-argument', 'Pick at least one account.');
  const today = Zone.ymdInZone(nowMs, tz), since = s(data.since, 10);
  if (L.parseDate(since) !== since || since > today || (since < addDays(today, -provider.MAX_BACK_DAYS) && since !== f.since)) throw new HttpsError('invalid-argument', 'Pick a start date in the last ' + provider.MAX_BACK_DAYS + ' days. The bank goes no further back.');
  // Another start date means reading from the start again. Lines already here are not added twice.
  const cursors = since === f.since ? Object.fromEntries(Object.entries(f.cursors || {}).filter(([id]) => picked[id])) : {};
  await ref.update({ picked, since, cursors, lastPullMs: 0 });
  for (const id of Object.keys(f.picked || {})) if (!picked[id]) await provider.unwatch(id, io).catch(() => {}); // it is not read here either way
  return view(await feedOf(db, companyId), true, provider);
}

/** Reads each picked account from where it left off. An account that isn't ready keeps its place for next time. */
async function pull({ db, uid, companyId, provider, io, nowMs, tz, fresh }) {
  const ref = feedRef(db, companyId), f = await feedOf(db, companyId), ids = Object.keys(f.picked || {});
  if (f.status !== 'on' || !ids.length || nowMs - (f.lastPullMs || 0) < (fresh ? FRESH_MS : EVERY_MS)) return;
  const names = Object.fromEntries((f.accounts || []).map((a) => [a.id, a.name])), cursors = Object.assign({}, f.cursors), notices = [], asleep = {};
  let ready = 0, reading = 0;
  for (const id of ids) {
    const r = await provider.transactions(id, { since: Date.parse(addDays(f.since, -1) + 'T00:00:00Z') / 1000, after: cursors[id] || '' }, io);
    asleep[id] = r.state === 'asleep';
    if (r.state === 'ready') { ready++; await store({ db, uid, companyId, provider, accountId: id, list: r.list, since: f.since, tz }); cursors[id] = r.cursor; }
    if (r.state === 'reading') { reading++; notices.push('The bank is still sending charges from ' + names[id] + '. Press Check now in a minute.'); }
    if (r.state === 'failed') notices.push('The last read of ' + names[id] + ' did not work. It is tried again every day.');
    if (r.state === 'asleep') notices.push(names[id] + ' needs you to sign in at the bank again. Press Accounts, then Sign in at the bank.');
    if (r.foreign) notices.push(names[id] + ' has charges that are not in US dollars. They were left out.');
    if (r.unread) notices.push(plural(r.unread, 'charge', 'charges') + ' from ' + names[id] + ' could not be read. Check the account for anything missing.');
  }
  await ref.update(Object.assign({ cursors, notices: notices.slice(0, 5), lastPullMs: reading ? 0 : nowMs, accounts: (f.accounts || []).map((a) => (a.id in asleep ? Object.assign({}, a, { asleep: asleep[a.id] }) : a)) },
    ready === ids.length ? { syncedTo: Zone.ymdInZone(nowMs, tz) } : {}));
}

async function store({ db, uid, companyId, provider, accountId, list, since, tz }) {
  const docs = new Map();
  list.forEach((t) => {
    const ref = Feed.REF + hash([provider.ID, accountId, t.id]), date = bankDay(t.ts, tz);
    if (date >= since) docs.set(lineId(companyId, ref), { companyId, userId: uid, accountId, ref, date, cents: t.cents, text: t.text, void: t.void });
  });
  const list2 = [...docs];
  for (let i = 0; i < list2.length; i += 200) {
    const part = list2.slice(i, i + 200);
    await db.runTransaction(async (tx) => {
      const had = await tx.getAll(...part.map(([id]) => lines(db).doc(id)));
      part.forEach(([id, d], k) => {
        const old = had[k].exists ? had[k].data() : null;
        if (!old) { if (!d.void) tx.set(lines(db).doc(id), Object.assign({ status: 'new', refund: false }, d)); }
        // The bank can correct a line, or take it back, after the fact. What the owner said about it stays.
        else if (old.cents !== d.cents || old.date !== d.date || old.text !== d.text || old.void !== d.void) tx.update(lines(db).doc(id), { cents: d.cents, date: d.date, text: d.text, void: d.void });
      });
    });
  }
}

async function rowsFor({ db, companyId, f }) {
  const get = (field) => db.collection('expenses').where(field, '==', companyId).select('companyId', 'supplier', 'category', 'costType', 'entryType', 'deleted', 'externalRef', 'date').get();
  const [mine, byCo, byUid] = await Promise.all([lines(db).where('companyId', '==', companyId).get(), get('companyId'), get('userId')]);
  const ex = new Map();
  [byCo, byUid].forEach((sn) => sn.docs.forEach((d) => { const e = d.data(); if (!e.companyId || e.companyId === companyId) ex.set(d.id, Object.assign({}, e, { ms: e.date && e.date.toMillis ? e.date.toMillis() : 0 })); }));
  return Feed.review(mine.docs.map((d) => d.data()).filter((d) => d.date >= f.since), { expenses: [...ex.values()], paidFrom: f.picked || {} });
}
async function review(a) {
  const f0 = await feedOf(a.db, a.companyId);
  if (f0.status !== 'on') return view(f0, true, a.provider);
  let problem = '';
  try { await pull(Object.assign({}, a, { fresh: a.data.fresh === true })); }
  catch (e) { if (!e.code) throw e; problem = e.message; } // the lines already here still show, with what went wrong
  const f = await feedOf(a.db, a.companyId);
  const r = await rowsFor({ db: a.db, companyId: a.companyId, f }), v = view(f, true, a.provider);
  v.notices = r.takenBack.slice(0, 5).map((x) => 'The bank took back a charge you saved: ' + x.vendor + ', ' + L.money(Math.abs(x.cents)) + '. Check it in your expenses.').concat(v.notices);
  return Object.assign(v, { problem, waiting: r.rows.length, rows: r.rows.slice(0, L.MAX_ROWS), moneyIn: r.moneyIn.slice(0, 200), moneyInCount: r.moneyIn.length, skipped: r.skipped.slice(0, 100) });
}

async function mark({ db, companyId, data }) {
  const ref = s(data.ref, 80);
  if (!/^bank:[0-9a-f]{32}$/.test(ref) || !['skipped', 'refund', 'new'].includes(data.as)) throw new HttpsError('invalid-argument', 'Which line?');
  const d = lines(db).doc(lineId(companyId, ref)), had = await d.get();
  if (!had.exists || had.data().companyId !== companyId) throw new HttpsError('not-found', 'That line was not found.');
  await d.update({ status: data.as === 'skipped' ? 'skipped' : 'new', refund: data.as === 'refund' });
  return { marked: data.as };
}

async function disconnect({ db, companyId, provider, io }) {
  const ref = feedRef(db, companyId), f = await feedOf(db, companyId);
  // Reading stops here first, whatever the provider answers. The holder's id stays, so a later connect finds the same one.
  if (f.companyId) await ref.update({ status: 'off', accounts: [], picked: {}, cursors: {}, notices: [], since: f.status === 'on' ? f.syncedTo || '' : f.since || '', syncedTo: '', lastPullMs: 0, disconnectedAt: FieldValue.serverTimestamp() });
  const mine = await lines(db).where('companyId', '==', companyId).get();
  for (let i = 0; i < mine.docs.length; i += 400) { const b = db.batch(); mine.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref)); await b.commit(); }
  const end = await provider.revoke(f.holder || '', (f.accounts || []).map((a) => a.id), io);
  return { disconnected: true, revoked: end.revoked === true, steps: end.steps, cleared: mine.docs.length };
}

/** Every dependency is injected so the test drives it with fakes. */
async function run({ db, uid, companyId, data, provider = bank, io, nowMs = Date.now() }) {
  const a = { db, uid, companyId, data, provider, io, nowMs }, ready = !!io.stripe;
  if (data.action === 'status') return view(await feedOf(db, companyId), ready, provider);
  if (data.action === 'disconnect') return disconnect(a);
  if (!ready) throw new HttpsError('failed-precondition', 'Stripe is not set up on the server yet.');
  a.tz = await zoneOf(db, companyId);
  if (data.action === 'connect') return connect(a);
  if (data.action === 'linked') return listAccounts(a, true);
  if (data.action === 'refreshAccounts') return listAccounts(a, false);
  if (data.action === 'accounts') return pickAccounts(a);
  if (data.action === 'review') return review(a);
  if (data.action === 'mark') return mark(a);
  throw new HttpsError('invalid-argument', 'Unknown action');
}

exports.bankFeed = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, secrets: [STRIPE_SECRET_KEY], timeoutSeconds: 180, memory: '512MiB', maxInstances: 2 },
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
      const out = await run({ db, uid, companyId, data, io: { stripe: stripeClient(process.env.STRIPE_SECRET_KEY) } });
      if (data.action !== 'status') logger.info('bank_feed', { action: s(data.action, 20), waiting: out.waiting || 0, accounts: (out.accounts || []).length, problem: !!out.problem });
      return out;
    } catch (e) {
      if (e instanceof bank.ProviderError) throw new HttpsError(e.code, e.message);
      if (e instanceof HttpsError) throw e;
      logger.error('bank_feed_failed', { action: s(data.action, 20), kind: e && e.name });
      throw new HttpsError('internal', 'The bank feed hit a problem. Nothing was saved or changed in your costs.');
    }
  }
);
exports._test = { run, stripeClient, bankDay, OWNER, FLAG_NAME };
