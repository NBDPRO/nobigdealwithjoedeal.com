/**
 * customer-merge-careplan-2026-12-25.test.js
 *
 * Joe (2026-12-25, "go with all your recommended answers"): when two customers are merged the
 * Roof Care Plan membership follows onto the kept customer.
 *
 * The bug: `careplans` was not on the merge's re-point list, so careplans/{id}.leadId, the
 * leads/{id}.carePlan mirror (the badge, the 10% member discount, storm priority, the portal
 * "your plan" card) and the yearly inspection reminders stayed with the duplicate that went to
 * Trash. The kept customer's page showed no plan, its invite link said "no longer valid", and
 * once the duplicate left Trash nothing named the plan's customer any more.
 *
 * This suite runs the REAL code over an in-memory Firestore: functions/care-plan.js
 * (handleCheckout makes the plan and the `careplans__<id>` lead a new member's sign-up creates,
 * handleEvent is the Stripe webhook, handleAdmin the billing link), the merge handler
 * (customer-merge.js handleMergeCustomers), the portal view, and onLeadDeleted for the duplicate
 * removed from Trash. Plans are seeded the way care-plan.js writes them, never by hand.
 * Invented people only (555 numbers, example.test emails).
 *
 *   1  the pure rules: what moves (carePlanMoves) and which mirror the kept customer carries (carePlanFill)
 *   2  a member the sign-up made a `careplans__<id>` card for: the merge moves the plan, the mirror, the count
 *   3  who holds a live plan: the kept customer's own mirror wins, two live plans are both kept and reported
 *   4  what never moves: another company's plan, a kept card with no company stamp, another company's merge
 *   5  the Stripe webhook after a merge writes the KEPT customer's mirror (one hop, a chain, the refusals)
 *   6  the yearly inspection reminders: ids preserved, no duplicates, the next year lands on the kept customer
 *   7  everything keyed by the plan: billing link, invite link, member discount, badge, the portal card, sign-up
 *   8  removing the trashed duplicate from Trash does not take the plan with it
 *   9  a merge that stops half-way can be run again (the plan moves inside the closing transaction)
 *  10  two live plans on one customer: one plan's event never takes the other's badge away
 *  11  an invite for a card that already holds a live plan is refused
 *  12  a webhook that read the plan just before the merge moved it
 *  13  "two live plans" is judged on the plan rows, not only on the mirror
 *  14  the contract with PR #3650's name + street sign-up lookup
 *
 * Run: node tests/customer-merge-careplan-2026-12-25.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const Module = require('module');

const FN = path.join(__dirname, '..', 'functions');
const ROOT = path.join(__dirname, '..');
// care-plan.js reads the platform owner's uid when it loads: it is the company the merge runs in below.
process.env.NBD_OWNER_UID = 'ownerUid1';
delete process.env.CARE_PLAN_MODE;

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const J = (v) => JSON.stringify(v);

// ── in-memory Firestore + Storage ───────────────────────────────────────────
const store = new Map();
const put = (p, d) => store.set(p, JSON.parse(JSON.stringify(d)));
const get = (p) => (store.has(p) ? JSON.parse(JSON.stringify(store.get(p))) : undefined);
const list = (prefix) => [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
const snapshot = () => J([...store.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
// Every doc is "created and last written" a second after the epoch: long before any delete event, as the lead-delete sweep needs.
const OLD = { seconds: 1, nanoseconds: 0 };
class Snap {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this.exists = data !== undefined; this._d = data; this.createTime = OLD; this.updateTime = OLD; }
  data() { return this._d === undefined ? undefined : JSON.parse(JSON.stringify(this._d)); }
}
const childNames = (prefix) => { const out = new Set(); for (const p of store.keys()) if (p.startsWith(prefix + '/')) out.add(p.slice(prefix.length + 1).split('/')[0]); return [...out]; };
const sameValue = (a, b) => J(a) === J(b);
// FieldValue.arrayUnion(x) / delete() are markers the write resolves against the stored doc.
const apply = (cur, d) => {
  Object.keys(d).forEach((k) => {
    const v = d[k];
    if (v && Array.isArray(v.__arrayUnion)) {
      const have = Array.isArray(cur[k]) ? cur[k] : [];
      cur[k] = have.concat(v.__arrayUnion.filter((x) => !have.some((y) => sameValue(x, y))));
    } else if (v && v.__delete) delete cur[k];
    else cur[k] = JSON.parse(JSON.stringify(v === undefined ? null : v));
  });
  return cur;
};
const already = () => Object.assign(new Error('6 ALREADY_EXISTS: document already exists'), { code: 6 });
let beforeTxn = null;        // runs once, just before the next transaction opens: what a webhook that lands between the merge's reads and its commit does (section 3)
let failTrailRead = false;   // the merge trail cannot be read (section 5)
let trailReads = 0;          // how many merge-trail queries ran (section 5 pins that an ordinary plan costs none)
let planQueries = 0;         // how many careplans queries ran (section 10 pins that an ordinary plan's webhook reads no other plan)
let planGets = 0;            // how many careplans/{id} documents were read (section 10 pins that an ordinary event reads its plan row once)
class Ref {
  constructor(p) { this.path = p; this.id = p.split('/').pop(); }
  collection(n) { return new Col(this.path + '/' + n); }
  async get() { if (/^careplans\/[^/]+$/.test(this.path)) planGets++; return new Snap(this, store.get(this.path)); }
  set(d, o) { const cur = o && (o.merge || o.mergeFields) ? (store.get(this.path) || {}) : {}; store.set(this.path, apply(cur, d)); return Promise.resolve(); }
  create(d) { if (store.has(this.path)) return Promise.reject(already()); store.set(this.path, apply({}, d)); return Promise.resolve(); }
  update(d) { const cur = store.get(this.path); if (!cur) return Promise.reject(new Error('nodoc ' + this.path)); apply(cur, d); return Promise.resolve(); }
  delete() { store.delete(this.path); return Promise.resolve(); }
  async listCollections() { return childNames(this.path).map((n) => new Col(this.path + '/' + n)); }
}
class Q {
  constructor(col, filters, lim, after) { this.col = col; this.filters = filters; this.lim = lim; this.after = after || null; }
  where(f, op, v) { return new Q(this.col, this.filters.concat([[f, v]]), this.lim, this.after); }
  limit(n) { return new Q(this.col, this.filters, n, this.after); }
  startAfter(snap) { return new Q(this.col, this.filters, this.lim, snap && snap.ref ? snap.ref.path : null); }
  select() { return this; }
  async get() {
    if (this.col.path === 'customer_merges') { trailReads++; if (failTrailRead) throw new Error('trail unreadable'); }
    if (this.col.path === 'careplans') planQueries++;
    const prefix = this.col.path + '/'; const docs = []; let past = !this.after;
    for (const [p, d] of store) {
      if (!p.startsWith(prefix) || p.slice(prefix.length).includes('/')) continue;
      if (!past) { if (p === this.after) past = true; continue; }
      if (this.filters.every(([f, v]) => d[f] === v)) docs.push(new Snap(new Ref(p), d));
    }
    const out = docs.slice(0, this.lim || 1e9);
    return { docs: out, size: out.length, empty: !out.length, forEach: (fn) => out.forEach(fn) };
  }
}
class Col extends Q {
  constructor(p) { super({ path: p }, [], 0); this.path = p; this.col = this; this.id = p.split('/').pop(); }
  doc(id) { return new Ref(this.path + '/' + (id || ('auto' + Math.random().toString(36).slice(2, 10)))); }
  async add(d) { const r = this.doc(); await r.set(d); return r; }
  async listDocuments() { return childNames(this.path).map((n) => new Ref(this.path + '/' + n)); }
}
class GroupQ {
  constructor(name, filters) { this.name = name; this.filters = filters; }
  where(f, op, v) { return new GroupQ(this.name, this.filters.concat([[f, op, v]])); }
  orderBy() { return this; }
  limit() { return this; }
  startAfter() { return this; }
  async get() {
    const docs = [];
    for (const [p, d] of store) {
      const segs = p.split('/');
      if (segs.length < 2 || segs[segs.length - 2] !== this.name) continue;
      if (this.filters.every(([f, op, v]) => (op === '==' ? d[f] === v : Number(d[f]) < (v && v.toMillis ? v.toMillis() : v)))) docs.push(new Snap(new Ref(p), d));
    }
    return { docs, size: docs.length, empty: !docs.length };
  }
}
const db = {
  collection: (n) => new Col(n), doc: (p) => new Ref(p), collectionGroup: (n) => new GroupQ(n, []),
  batch() { const ops = []; return { set: (r, d, o) => ops.push(() => r.set(d, o)), update: (r, d) => ops.push(() => r.update(d)), delete: (r) => ops.push(() => r.delete()), commit: async () => { ops.forEach((f) => f()); } }; },
  async runTransaction(fn) { if (beforeTxn) { const f = beforeTxn; beforeTxn = null; f(); } return fn({ get: (r) => r.get(), update: (r, d) => r.update(d), set: (r, d, o) => r.set(d, o), create: (r, d) => r.create(d) }); },
};
const FV = { serverTimestamp: () => 'TS', arrayUnion: (...xs) => ({ __arrayUnion: xs }), increment: (n) => n, delete: () => ({ __delete: true }) };
const storage = { bucket: () => ({ getFiles: async () => [[]], file: () => ({ delete: async () => {}, exists: async () => [false] }) }) };
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV, Timestamp: { now: () => ({ toMillis: () => Date.now() }), fromMillis: (m) => ({ toMillis: () => m }), fromDate: (d) => ({ toMillis: () => d.getTime() }) } };
  if (req === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async () => { throw new Error('no such user'); } }) };
  if (req === 'firebase-admin/storage') return { getStorage: () => storage };
  if (req === 'firebase-admin/app') return { initializeApp: () => ({}), getApps: () => [{}] };
  return origLoad.apply(this, arguments);
};
// The handlers log every refusal; this suite checks the answers, not the log.
const { logger } = require(require.resolve('firebase-functions/v2', { paths: [FN] }));
['debug', 'log', 'info', 'warn', 'error', 'write'].forEach((k) => { logger[k] = () => {}; });
const shared = require(path.join(FN, 'shared.js'));
shared.callableRateLimit = async () => {};

const MG = require(path.join(FN, 'customer-merge.js'));
const M = require(path.join(FN, 'customer-merge-logic.js'));
const C = require(path.join(FN, 'care-plan-logic.js'));
const CP = require(path.join(FN, 'care-plan.js'));
const X = CP._internal;
const PORTAL = require(path.join(FN, 'portal.js'));
const LAC = require(path.join(FN, 'lead-artifact-cleanup.js'));
const DISCOUNT = require(path.join(ROOT, 'docs', 'pro', 'js', 'care-plan-discount.js'));
const PCARD = require(path.join(FN, 'portal-care-plan.js'));
const express = require(path.join(FN, 'node_modules', 'express'));

// ── the world ────────────────────────────────────────────────────────────────
const OWNER = 'ownerUid1';   // the platform company (NBD_OWNER_UID above), and the owner who runs every merge here
const OTHER = 'otherUid9';   // another company
const REPB = 'repBUid7';     // a second rep of the company
const auth = { uid: OWNER, token: {} };
const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 9, 6, 15, 0, 0);

function reset() {
  store.clear(); X.reset(); failTrailRead = false; trailReads = 0; planQueries = 0; planGets = 0;
  put('companies/' + OWNER, { ownerId: OWNER });
  put('companies/' + OTHER, { ownerId: OTHER });
  put('users/' + OWNER, { email: 'owner@example.test', companyId: OWNER });
}
/** An existing customer card, as the CRM writes one. */
function lead(id, extra) {
  put('leads/' + id, Object.assign({ userId: OWNER, companyId: OWNER, firstName: 'Pat', lastName: 'Doe', email: id.toLowerCase() + '@example.test', phone: '(513) 555-0101', phoneDigits: '5135550101', address: '12 Elm St', stage: 'new' }, extra || {}));
}

// A fake Stripe account (the care-plan suite's shape).
function makeStripe() {
  const s = { sessions: [], subs: new Map(), portalSessions: [] };
  return Object.assign(s, {
    products: { create: async () => ({ id: C.STRIPE_PRODUCT_ID }) },
    checkout: { sessions: { create: async (p) => { const id = 'cs_test_' + String(s.sessions.length + 1).padStart(12, '0'); s.sessions.push(Object.assign({ id }, p)); return { id, url: 'https://checkout.stripe.test/' + id }; } } },
    subscriptions: { retrieve: async (id) => { const x = s.subs.get(id); if (!x) throw new Error('No such subscription: ' + id); return JSON.parse(JSON.stringify(x)); } },
    billingPortal: { configurations: { create: async () => ({ id: 'bpc_1' }) }, sessions: { create: async (p) => { s.portalSessions.push(p); return { url: 'https://billing.stripe.test/p/' + p.customer }; } } },
  });
}
const sub = (id, meta, extra) => Object.assign({
  id, object: 'subscription', status: 'active', customer: 'cus_' + id, metadata: meta, current_period_end: 1820000000, cancel_at_period_end: false,
  items: { data: [{ price: { id: 'price_inline', unit_amount: meta && meta.interval === 'month' ? 1900 : 19900, recurring: { interval: (meta && meta.interval) || 'year' } } }] },
}, extra || {});
const evt = (id, type, object) => ({ id, type, created: 1, data: { object } });
let stripe = makeStripe();
let evtN = 0;
const nextEvt = () => 'evt_' + (++evtN);

/**
 * A member signs up on the public page (the real handleCheckout writes the careplans row and, when no card of theirs matches, the
 * `careplans__<id>` card), then Stripe confirms the payment (the real webhook writes the mirror and the first inspection task).
 * → { carePlanId, leadId, meta, subId }
 */
async function signUp(who, opts) {
  const o = opts || {};
  const body = Object.assign({ interval: 'year', termsAccepted: true, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '513-555-0101', address: '12 Elm St', zip: '45202', tcpaConsent: true }, who || {});
  const r = await X.handleCheckout(db, stripe, body, 'live');
  if (r.status !== 200) throw new Error('sign-up refused: ' + J(r));
  const meta = stripe.sessions[stripe.sessions.length - 1].subscription_data.metadata;
  const subId = 'sub_' + meta.carePlanId;
  stripe.subs.set(subId, sub(subId, meta, o.sub));
  if (o.activate !== false) {
    await X.handleEvent(db, stripe, evt(nextEvt(), 'checkout.session.completed', { id: 'cs_' + subId, object: 'checkout.session', subscription: subId, customer: 'cus_' + subId, metadata: meta }), o.at || T0);
  }
  return { carePlanId: meta.carePlanId, leadId: meta.leadId, meta, subId };
}
/** A Stripe event for a plan, as the webhook receives it (the subscription is re-read from the fake account). */
const stripeEvent = (m, type, nowMs, subPatch) => {
  if (subPatch) stripe.subs.set(m.subId, sub(m.subId, m.meta, subPatch));
  return X.handleEvent(db, stripe, evt(nextEvt(), type, { id: m.subId, subscription: m.subId, metadata: m.meta, subscription_details: { metadata: m.meta } }), nowMs);
};
const merge = (keepId, dupId, dryRun, a) => MG.handleMergeCustomers({ auth: a || auth, data: { keepId, dupId, dryRun: dryRun === true } }, { db, FieldValue: FV });
const tryMerge = async (keepId, dupId, dryRun, a) => { try { return { v: await merge(keepId, dupId, dryRun, a) }; } catch (e) { return { e }; } };
const plan = (id) => get('careplans/' + id);
const mirror = (leadId) => (get('leads/' + leadId) || {}).carePlan;
const tasksOf = (leadId) => list('leads/' + leadId + '/tasks/').filter((k) => /careplan_/.test(k));
const trailRows = () => list('customer_merges/').map((k) => get(k));

// the portal view, through the real handler
const app = express(); app.use(express.json());
app.post('/portalview', (req, res) => PORTAL.getHomeownerPortalView(req, res));
let srv, port;
async function portalView(token) {
  const r = await fetch('http://127.0.0.1:' + port + '/portalview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: J({ token }) });
  let json = null; try { json = await r.json(); } catch (_) { /* not json */ }
  return { code: r.status, json };
}

async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { failed++; console.log('  ✗ the section stopped on an error: ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e)); }
}

(async () => {
  srv = http.createServer(app); await new Promise((r) => srv.listen(0, r)); port = srv.address().port;

  // ══════════════════════════════════════════════════════════════════════════
  await section('1. the pure rules', async () => {
    ok('careplans is on the merge\'s re-point list', M.REPOINT_COLLECTIONS.indexOf('careplans') !== -1);
    const row = { companyId: OWNER, leadId: 'dupL', status: 'active' };
    const keepOk = { id: 'keepL', companyId: OWNER, userId: OWNER };
    ok('carePlanMoves: a plan of the company the merge runs in, onto a kept card that names that company', M.carePlanMoves(row, keepOk, OWNER) === true);
    ok('...never another company\'s plan', M.carePlanMoves(Object.assign({}, row, { companyId: OTHER }), keepOk, OWNER) === false);
    ok('...never a plan that names no company (a userId alone is not the platform tenant)', M.carePlanMoves({ userId: OWNER, leadId: 'dupL', status: 'active' }, keepOk, OWNER) === false);
    ok('...never onto a kept card with no companyId of its own (the webhook would not mirror onto it)', M.carePlanMoves(row, { id: 'keepL', userId: OWNER }, OWNER) === false);
    ok('...never onto a kept card of another company', M.carePlanMoves(row, { id: 'keepL', companyId: OTHER }, OWNER) === false);
    ok('...nothing at all (no row, no card) is a no, not a crash', M.carePlanMoves(null, keepOk, OWNER) === false && M.carePlanMoves(row, null, OWNER) === false);

    const live = (id, extra) => ({ id, data: Object.assign({ status: 'active', interval: 'year', activatedAt: '2026-10-06T15:00:00.000Z', activatedAtMs: T0, currentPeriodEnd: '2027-10-06T00:00:00.000Z', cancelAtPeriodEnd: false }, extra || {}) });
    const mirrorOf = (p) => C.leadMirror(p.id, p.data);
    let f = M.carePlanFill({ id: 'keepL' }, [live('cpA')]);
    ok('fill: the kept card has no plan, the duplicate\'s live plan gives it the mirror the webhook would write', J(f.patch.carePlan) === J(mirrorOf(live('cpA'))) && f.mirror === 'filled' && f.twoLive === false, J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: mirrorOf(live('cpK', { status: 'cancelled' })) }, [live('cpA')]);
    ok('fill: the kept card\'s own plan is over, the duplicate\'s live plan replaces the mirror', f.patch.carePlan && f.patch.carePlan.carePlanId === 'cpA' && f.mirror === 'filled' && f.twoLive === false, J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: mirrorOf(live('cpK', { status: 'past_due' })) }, [live('cpA')]);
    ok('fill: the kept card\'s own live mirror (past_due counts) wins, nothing is written, and it is reported as two live plans', !('carePlan' in f.patch) && f.mirror === 'kept' && f.twoLive === true, J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: mirrorOf(live('cpK')) }, [live('cpA', { status: 'cancelled' })]);
    ok('fill: the duplicate\'s plan is over: the kept card\'s mirror is left alone and nothing is reported', !('carePlan' in f.patch) && f.mirror === 'none' && f.twoLive === false, J(f));
    f = M.carePlanFill({ id: 'keepL' }, [live('cpA', { status: 'cancelled' }), live('cpB', { status: 'pending' })]);
    ok('fill: no live plan moved: no mirror is written, the card keeps what it had', !('carePlan' in f.patch) && f.mirror === 'none', J(f));
    f = M.carePlanFill({ id: 'keepL' }, []);
    ok('fill: no plan moved at all is a no-op', !('carePlan' in f.patch) && f.mirror === 'none' && f.twoLive === false, J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: { carePlanId: 'cpK', status: 'active', member: false } }, [live('cpA')]);
    ok('fill: a mirror that says active but is not flagged a member is not "live" (the badge reads member)', f.mirror === 'filled' && f.twoLive === false, J(f));
    f = M.carePlanFill({ id: 'keepL' }, [live('cpOld', { activatedAtMs: T0 }), live('cpNew', { activatedAtMs: T0 + DAY })]);
    ok('fill: two live plans both on the duplicate: the newer one is the mirror, whatever the order the rows came in', f.patch.carePlan && f.patch.carePlan.carePlanId === 'cpNew', J(f));
    ok('fill: the patch is a mirror only (never a plan row, never a status the row does not have)', Object.keys(f.patch).join() === 'carePlan');
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('2. a member the sign-up made a card for: the merge moves the plan', async () => {
    reset();
    lead('keepL', { email: 'keepl@example.test' });
    // Pat is already a customer under another email, phone and street, so the sign-up cannot match them and makes a `careplans__<id>` card.
    const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
    ok('premise: the sign-up made its own card, the plan names it and the mirror is on it', m.leadId === 'careplans__' + m.carePlanId && plan(m.carePlanId).leadId === m.leadId && mirror(m.leadId).member === true && mirror(m.leadId).carePlanId === m.carePlanId);
    ok('premise: the kept customer has no plan', !mirror('keepL') && list('careplans/').length === 1);
    const before = plan(m.carePlanId);
    const dupMirror = mirror(m.leadId);

    const snap0 = snapshot();
    const pre = await merge('keepL', m.leadId, true);
    ok('the preview counts the plan as one linked item and says nothing was written', pre.dryRun === true && pre.repointed.careplans === 1 && snapshot() === snap0, J(pre));
    ok('the preview says the kept customer would take the plan\'s mirror', pre.carePlan && pre.carePlan.moved === 1 && pre.carePlan.left === 0 && pre.carePlan.mirror === 'filled' && pre.carePlan.twoLive === false, J(pre.carePlan));

    const r = await merge('keepL', m.leadId);
    ok('the merge ran', r.ok === true && r.dryRun === false && r.repointed.careplans === 1, J(r));
    const after = plan(m.carePlanId);
    ok('the plan row now names the kept customer and where it came from', after.leadId === 'keepL' && after.mergedFromLeadId === m.leadId, J(after));
    const rest = (p) => { const o = Object.assign({}, p); delete o.leadId; delete o.mergedFromLeadId; return o; };
    ok('...and nothing else on it changed (its owner and company fields, Stripe ids, status, dates, member fields, disclosure)', J(rest(after)) === J(rest(before)), J(rest(after)));
    ok('...it gets no new owner or company: it keeps the userId and companyId it had (visibility is unchanged)', after.userId === before.userId && after.companyId === OWNER);
    ok('the kept customer now carries the plan\'s mirror, byte for byte what the webhook wrote on the card', J(mirror('keepL')) === J(dupMirror) && mirror('keepL').member === true, J(mirror('keepL')));
    ok('the duplicate was trashed and marked as the merge always does', get('leads/' + m.leadId).deleted === true && get('leads/' + m.leadId).mergedInto === 'keepL');
    const trail = trailRows();
    ok('the trail row counts the plan and says how the mirror was settled', trail.length === 1 && trail[0].repointed.careplans === 1 && trail[0].carePlan && trail[0].carePlan.moved === 1 && trail[0].carePlan.mirror === 'filled' && trail[0].carePlan.twoLive === false, J(trail));
    ok('the result says the same', r.carePlan && r.carePlan.moved === 1 && r.carePlan.mirror === 'filled' && r.carePlan.twoLive === false, J(r.carePlan));
    ok('the plan is still exactly one row, and it is still a member by the rule every benefit reads', list('careplans/').length === 1 && C.isMemberStatus(after.status));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('3. who holds a live plan', async () => {
    // an existing customer (rep B\'s card) joins; the owner keeps the other card
    reset();
    lead('keepL', { email: 'keepl@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { userId: REPB, email: 'pat@example.test' });
    const a = await signUp({ email: 'pat@example.test' });
    ok('premise: the sign-up linked Pat\'s existing card (no new card), the plan and mirror sit on it', a.leadId === 'dupL' && plan(a.carePlanId).leadId === 'dupL' && mirror('dupL').member === true);
    const r = await merge('keepL', 'dupL');
    ok('an existing duplicate\'s plan moves too: the row, the mirror, one linked item', plan(a.carePlanId).leadId === 'keepL' && mirror('keepL').carePlanId === a.carePlanId && r.repointed.careplans === 1, J(r));
    ok('the plan keeps rep B\'s userId (the merge never rewrites an owner field)', plan(a.carePlanId).userId === REPB, plan(a.carePlanId).userId);

    // the kept customer's own live mirror wins, both plans are kept, and a person is told
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const k = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    const d = await signUp({ email: 'd@example.test', phone: '513-555-0101' }, { at: T0 + 3 * DAY });
    ok('premise: two customers, each with a live plan and its own mirror', k.leadId === 'keepL' && d.leadId === 'dupL' && mirror('keepL').carePlanId === k.carePlanId && mirror('dupL').carePlanId === d.carePlanId);
    const keptMirror = J(mirror('keepL'));
    const pre = await merge('keepL', 'dupL', true);
    ok('the preview already says two live plans', pre.carePlan && pre.carePlan.twoLive === true && pre.carePlan.mirror === 'kept' && pre.carePlan.moved === 1, J(pre.carePlan));
    const both = await merge('keepL', 'dupL');
    ok('both plan rows survive, each exactly once, both on the kept customer (never deleted, never merged into one)', list('careplans/').length === 2 && plan(k.carePlanId).leadId === 'keepL' && plan(d.carePlanId).leadId === 'keepL' && plan(d.carePlanId).mergedFromLeadId === 'dupL' && !plan(k.carePlanId).mergedFromLeadId, J([plan(k.carePlanId), plan(d.carePlanId)]));
    ok('the kept customer\'s own mirror is left exactly as it was', J(mirror('keepL')) === keptMirror, J(mirror('keepL')));
    ok('the merge result says "two live plans"', both.carePlan && both.carePlan.twoLive === true && both.carePlan.mirror === 'kept' && both.carePlan.moved === 1, J(both.carePlan));
    ok('...and so does the trail row, where a person can look', trailRows().length === 1 && trailRows()[0].carePlan && trailRows()[0].carePlan.twoLive === true, J(trailRows()));

    // the kept customer's own plan is over: the duplicate's live plan gives it the badge
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const k2 = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    await stripeEvent(k2, 'customer.subscription.deleted', T0 + 40 * DAY, { status: 'canceled', canceled_at: 1800000000 });
    const d2 = await signUp({ email: 'd@example.test', phone: '513-555-0101' }, { at: T0 + 50 * DAY });
    ok('premise: the kept card shows an ended plan, the duplicate a live one', mirror('keepL').member === false && mirror('keepL').status === 'cancelled' && mirror('dupL').member === true);
    const r2 = await merge('keepL', 'dupL');
    ok('the live plan\'s mirror replaces the ended one on the kept card, and it is not "two live plans"', mirror('keepL').carePlanId === d2.carePlanId && mirror('keepL').member === true && r2.carePlan.mirror === 'filled' && r2.carePlan.twoLive === false, J(r2.carePlan));

    // the duplicate's plan is over: the kept customer's mirror is not touched
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const k3 = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    const d3 = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    await stripeEvent(d3, 'customer.subscription.deleted', T0 + 40 * DAY, { status: 'canceled', canceled_at: 1800000000 });
    const keptMirror3 = J(mirror('keepL'));
    const r3 = await merge('keepL', 'dupL');
    ok('an ended plan on the duplicate still moves (it is the customer\'s history), the live mirror on the kept card is untouched, nothing is reported', plan(d3.carePlanId).leadId === 'keepL' && J(mirror('keepL')) === keptMirror3 && r3.carePlan.mirror === 'none' && r3.carePlan.twoLive === false && r3.repointed.careplans === 1, J(r3.carePlan));
    ok('...and the kept card did not take an ended plan\'s mirror (only a live plan gives a badge)', mirror('keepL').carePlanId === k3.carePlanId);

    // the commit settles the mirror on what is stored NOW: a webhook that lands after the merge read the plans (and after the rows were re-pointed) is seen
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const d5 = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    ok('premise: the preview reads the plan as live', (await merge('keepL', 'dupL', true)).carePlan.mirror === 'filled');
    beforeTxn = () => { const row = get('careplans/' + d5.carePlanId); row.status = 'cancelled'; put('careplans/' + d5.carePlanId, row); };
    const r5 = await merge('keepL', 'dupL');
    ok('the plan was cancelled in that moment: the kept customer is NOT given a member badge for it, and the trail says no live plan moved', !mirror('keepL') && r5.carePlan.mirror === 'none' && trailRows()[0].carePlan.mirror === 'none', J(r5.carePlan));
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const d6 = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    // the webhook writes the plan row and the mirror together (a mirror without its row is not a state production reaches)
    beforeTxn = () => {
      put('careplans/cpLate', { companyId: OWNER, userId: OWNER, leadId: 'keepL', status: 'active', interval: 'month', activatedAtMs: T0 });
      put('leads/keepL', Object.assign(get('leads/keepL'), { carePlan: C.leadMirror('cpLate', { status: 'active', interval: 'month' }) }));
    };
    const r6 = await merge('keepL', 'dupL');
    ok('the kept customer\'s own plan went live in that moment: its mirror wins and the merge says two live plans', mirror('keepL').carePlanId === 'cpLate' && r6.carePlan.twoLive === true && r6.carePlan.mirror === 'kept' && plan(d6.carePlanId).leadId === 'keepL', J(r6.carePlan));

    // a plan that is still pending (an invite Jo sent, not paid yet) moves too
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const inv = await X.handleAdmin(db, null, { action: 'invite', leadId: 'dupL' }, 'live', T0);
    const r4 = await merge('keepL', 'dupL');
    ok('a pending invite\'s plan row moves, and with no live plan no mirror is written', plan(inv.carePlanId).leadId === 'keepL' && plan(inv.carePlanId).status === 'pending' && !mirror('keepL') && r4.carePlan.moved === 1 && r4.carePlan.mirror === 'none', J(r4.carePlan));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('4. what never moves', async () => {
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const a = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    // another company's row that happens to name the same lead id, and a row of this platform with no company stamp
    put('careplans/foreignPlan', { companyId: OTHER, userId: OTHER, leadId: 'dupL', status: 'active', memberName: 'Sam Roe' });
    put('careplans/noCompany', { userId: OWNER, leadId: 'dupL', status: 'active', memberName: 'Unstamped' });
    const f0 = get('careplans/foreignPlan'), n0 = get('careplans/noCompany');
    const r = await merge('keepL', 'dupL');
    ok('the company\'s own plan moved', plan(a.carePlanId).leadId === 'keepL' && r.repointed.careplans === 1, J(r.repointed));
    ok('another company\'s row with the same lead id never moves, byte for byte', J(plan('foreignPlan')) === J(f0), J(plan('foreignPlan')));
    ok('a row with no company stamp never moves either', J(plan('noCompany')) === J(n0), J(plan('noCompany')));
    ok('neither is counted as moved or left', r.carePlan.moved === 1 && r.carePlan.left === 0, J(r.carePlan));

    // the kept card has a userId but no companyId: the plan stays where it is and says so
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    put('leads/keepL', { userId: OWNER, firstName: 'Kay', lastName: 'Kent', email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102' });   // no companyId
    lead('dupL', { email: 'd@example.test' });
    const b = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    const planBefore = J(plan(b.carePlanId));
    const dupMirrorBefore = J(mirror('dupL'));
    const rb = await merge('keepL', 'dupL');
    ok('the merge itself still runs (the kept card is in the company by its userId)', rb.ok === true && get('leads/dupL').mergedInto === 'keepL');
    ok('the plan stays on the duplicate, unchanged, and the kept card takes no mirror', J(plan(b.carePlanId)) === planBefore && !mirror('keepL') && J(mirror('dupL')) === dupMirrorBefore, J(plan(b.carePlanId)));
    ok('it is counted as left, not moved, so a person can see it', rb.carePlan && rb.carePlan.left === 1 && rb.carePlan.moved === 0 && rb.carePlan.mirror === 'none' && !rb.repointed.careplans, J(rb));

    // a merge run by ANOTHER company: it only reaches its own rows
    reset();
    put('leads/oKeep', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe' });
    put('leads/oDup', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe' });
    put('careplans/platformPlan', { companyId: OWNER, userId: OWNER, leadId: 'oDup', status: 'active' });
    put('leads/oDup', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe', carePlan: { carePlanId: 'platformPlan', status: 'active', member: true } });
    const p0 = J(plan('platformPlan'));
    const ro = await merge('oKeep', 'oDup', false, { uid: OTHER, token: {} });
    ok('another company\'s merge never moves the platform\'s plan (and writes no care-plan counts)', J(plan('platformPlan')) === p0 && !ro.repointed.careplans && !('carePlan' in ro) && !mirror('oKeep'), J(ro));

    // no plan at all: the ordinary merge is unchanged
    reset();
    lead('keepL'); lead('dupL', { email: 'd@example.test' });
    const rn = await merge('keepL', 'dupL');
    ok('a merge with no Care Plan anywhere reports no plan and writes none', rn.ok === true && !('carePlan' in rn) && !('careplans' in rn.repointed) && !('carePlan' in trailRows()[0]) && !mirror('keepL'), J(rn));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('5. the Stripe webhook after a merge', async () => {
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd', userId: REPB });
    const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
    await merge('keepL', m.leadId);
    ok('premise: Stripe\'s metadata still names the card the plan was sold on, the plan now sits on the kept one', m.meta.leadId === m.leadId && plan(m.carePlanId).leadId === 'keepL');
    const dupMirror = J(mirror(m.leadId));

    const reads0 = trailReads;
    let out = await stripeEvent(m, 'customer.subscription.updated', T0 + 5 * DAY, { cancel_at_period_end: true });
    ok('an event after the merge is applied (not skipped as a mismatch)', out.skipped === undefined && out.status === 'active' && plan(m.carePlanId).cancelAtPeriodEnd === true, J(out));
    ok('it writes the KEPT customer\'s mirror', mirror('keepL').endsAt && mirror('keepL').renewsAt === null && mirror('keepL').carePlanId === m.carePlanId, J(mirror('keepL')));
    ok('...and leaves the trashed duplicate\'s mirror exactly as the merge found it', J(mirror(m.leadId)) === dupMirror);
    ok('one hop costs no merge-trail read (the plan row\'s own stamp vouches for it)', trailReads === reads0);
    ok('...and the plan keeps pointing at the kept customer', plan(m.carePlanId).leadId === 'keepL');
    out = await stripeEvent(m, 'customer.subscription.deleted', T0 + 40 * DAY, { status: 'canceled', canceled_at: 1800000000 });
    ok('the cancellation ends the kept customer\'s membership (the discount stops there)', mirror('keepL').member === false && mirror('keepL').status === 'cancelled' && plan(m.carePlanId).status === 'cancelled');
    ok('the same event delivered twice changes nothing more (Stripe re-read)', (await stripeEvent(m, 'customer.subscription.updated', T0 + 41 * DAY)).status === 'cancelled' && mirror('keepL').status === 'cancelled');
    failTrailRead = true;
    out = await stripeEvent(m, 'invoice.paid', T0 + 42 * DAY);
    ok('...even with the merge trail unreadable: a one-hop plan needs no trail', out.skipped === undefined, J(out));
    failTrailRead = false;

    // a member who pays AFTER the merge, on the checkout session the sign-up opened before it
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const pend = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' }, { activate: false });
    ok('premise: the plan is pending (nothing paid yet), no mirror, no reminder', plan(pend.carePlanId).status === 'pending' && !mirror(pend.leadId) && !tasksOf(pend.leadId).length);
    const rp = await merge('keepL', pend.leadId);
    ok('the pending plan moves with the merge and writes no mirror', plan(pend.carePlanId).leadId === 'keepL' && !mirror('keepL') && rp.carePlan.mirror === 'none' && rp.carePlan.moved === 1, J(rp.carePlan));
    const paid = await X.handleEvent(db, stripe, evt(nextEvt(), 'checkout.session.completed', { id: 'cs_after', object: 'checkout.session', subscription: pend.subId, customer: 'cus_after', metadata: pend.meta }), T0 + DAY);
    const alert = get('email_queue/careplan-joined-' + pend.carePlanId);
    ok('the payment makes the member ON THE KEPT CUSTOMER: mirror, first-visit reminder, and the one alert to Jo points at the kept customer', paid.becameMember === true && mirror('keepL').member === true && !mirror(pend.leadId) && tasksOf('keepL').length === 1 && !tasksOf(pend.leadId).length && !!alert && alert.bodyPlain.indexOf('customer.html?id=keepL') !== -1, J([paid, alert && alert.bodyPlain]));

    // a chain: A -> B -> C; Stripe's metadata names A, the plan row's stamp only B
    reset();
    lead('cL', { email: 'c@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '5 Birch Ln' });
    lead('bL', { email: 'b@example.test', phone: '(513) 555-0104', phoneDigits: '5135550104', address: '6 Birch Ln' });
    const ch = await signUp({ email: 'a@example.test', phone: '513-555-0105', address: '7 Birch Ln', firstName: 'Ann', lastName: 'Arden' });
    const aId = ch.leadId;
    await merge('bL', aId);
    await merge('cL', 'bL');
    ok('premise: after two merges the plan sits on C, its stamp names B, and Stripe\'s metadata still names A', plan(ch.carePlanId).leadId === 'cL' && plan(ch.carePlanId).mergedFromLeadId === 'bL' && ch.meta.leadId === aId, J(plan(ch.carePlanId)));
    ok('premise: the kept card of the last merge carries the mirror', mirror('cL').carePlanId === ch.carePlanId && mirror('cL').member === true);
    const r0 = trailReads;
    out = await stripeEvent(ch, 'customer.subscription.updated', T0 + 5 * DAY, { cancel_at_period_end: true });
    ok('a plan merged twice still updates the final kept customer (the merge trail vouches for the chain)', out.skipped === undefined && mirror('cL').endsAt && plan(ch.carePlanId).cancelAtPeriodEnd === true, J(out));
    ok('...the trail was read to prove it', trailReads > r0);
    failTrailRead = true;
    let threw = null;
    try { await stripeEvent(ch, 'customer.subscription.updated', T0 + 6 * DAY); } catch (e) { threw = e; }
    ok('an unreadable trail makes the webhook fail (Stripe retries), it never skips the event as a mismatch', !!threw, threw ? threw.message : 'no error');
    failTrailRead = false;
    // the trail rows are the proof: another company's, or none, prove nothing
    const rows = list('customer_merges/');
    const saved = rows.map((k) => [k, get(k)]);
    rows.forEach((k) => store.delete(k));
    out = await stripeEvent(ch, 'customer.subscription.updated', T0 + 7 * DAY);
    ok('no trail row for the chain: the event is skipped as a mismatch, nothing is written', out.skipped === 'plan_mismatch', J(out));
    saved.forEach(([k, v]) => put(k, Object.assign({}, v, { companyId: OTHER })));
    out = await stripeEvent(ch, 'customer.subscription.updated', T0 + 7 * DAY);
    ok('a trail written by another company proves nothing: still a mismatch', out.skipped === 'plan_mismatch', J(out));
    saved.forEach(([k, v]) => put(k, v));

    // the ordinary mismatch is still refused: a plan whose metadata names a card it was never on
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('otherL', { email: 'o@example.test', phone: '(513) 555-0106', phoneDigits: '5135550106', address: '8 Cedar Ct' });
    const o = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    const forged = Object.assign({}, o, { meta: Object.assign({}, o.meta, { leadId: 'otherL' }) });
    const before = snapshot();
    out = await stripeEvent(forged, 'customer.subscription.updated', T0 + 5 * DAY, { cancel_at_period_end: true });
    ok('an un-merged plan whose Stripe metadata names another card is still skipped, with no write', out.skipped === 'plan_mismatch' && snapshot() === before, J(out));
    const t0 = trailReads;
    out = await stripeEvent(o, 'customer.subscription.updated', T0 + 6 * DAY, {});   // {} puts the account\'s subscription back to its own metadata
    ok('an ordinary plan\'s webhook never reads the merge trail', out.skipped === undefined && trailReads === t0, J(out));
    // a card that was merged into ANOTHER card is no proof for this plan
    put('customer_merges/m1', { companyId: OWNER, keepId: 'someoneElse', dupId: 'otherL' });
    out = await stripeEvent(forged, 'customer.subscription.updated', T0 + 7 * DAY, {});
    ok('a trail row that sends the named card somewhere else does not vouch for the plan', out.skipped === 'plan_mismatch', J(out));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('6. the yearly inspection reminders', async () => {
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd', userId: REPB });
    const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
    const y1 = 'careplan_' + m.carePlanId + '_y1', y2 = 'careplan_' + m.carePlanId + '_y2';
    ok('premise: the first-visit reminder is on the sign-up\'s card', !!get('leads/' + m.leadId + '/tasks/' + y1) && tasksOf(m.leadId).length === 1);
    const t = get('leads/' + m.leadId + '/tasks/' + y1);
    await merge('keepL', m.leadId);
    ok('the reminder is copied to the kept customer under the SAME id', !!get('leads/keepL/tasks/' + y1) && tasksOf('keepL').length === 1, J(tasksOf('keepL')));
    ok('...with its content untouched (title, due date, plan id, done flag) and a note of where it came from', ['title', 'dueDate', 'carePlanId', 'done', 'source'].every((k) => J(get('leads/keepL/tasks/' + y1)[k]) === J(t[k])) && get('leads/keepL/tasks/' + y1).mergedFromLeadId === m.leadId);
    ok('...and no renamed second copy (no m_<dup>_ id)', list('leads/keepL/tasks/').every((k) => !/\/m_/.test(k)));
    await stripeEvent(m, 'invoice.paid', T0 + 10 * DAY);
    ok('a renewal in the first year adds no second copy of the first-visit reminder', tasksOf('keepL').length === 1 && tasksOf(m.leadId).length === 1, J(tasksOf('keepL')));
    const out = await stripeEvent(m, 'invoice.paid', T0 + 366 * DAY);
    ok('the year-two reminder is created on the KEPT customer, once', out.task === y2 && !!get('leads/keepL/tasks/' + y2) && !get('leads/' + m.leadId + '/tasks/' + y2) && tasksOf('keepL').length === 2, J([out.task, tasksOf('keepL')]));
    ok('...for the kept customer\'s rep', get('leads/keepL/tasks/' + y2).userId === REPB && get('leads/keepL/tasks/' + y2).leadId === 'keepL', J(get('leads/keepL/tasks/' + y2)));
    await stripeEvent(m, 'invoice.paid', T0 + 367 * DAY);
    ok('the same renewal again changes nothing', tasksOf('keepL').length === 2);
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('7. everything keyed by the plan keeps working', async () => {
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
    put('portal_tokens/PORTALTOKEN1234567', { leadId: m.leadId, ownerUid: OWNER, companyId: OWNER, maxUses: 100, uses: 0 });
    const inv = await X.handleAdmin(db, null, { action: 'invite', leadId: 'keepL' }, 'live', Date.now());
    ok('premise: before the merge a pending invite for the kept customer exists next to the sign-up\'s plan', !!plan(inv.carePlanId) && plan(inv.carePlanId).status === 'pending');
    await merge('keepL', m.leadId);

    // the customer page: badge, discount, billing link
    const kept = get('leads/keepL');
    ok('the member discount on a repair estimate and its pay link reads the kept customer\'s mirror', DISCOUNT.isMember(kept) === true);
    // The customer page's badge: the real care-plan-crm.js in a bare window (its once-a-second timer never runs).
    const win = {}; win.window = win;
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'care-plan-crm.js'), 'utf8'), vm.createContext({
      window: win, document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }, setInterval: () => 0, clearInterval() {}, console,
    }), { filename: 'care-plan-crm.js' });
    ok('the member badge on the kept customer\'s page', win.NBDCarePlan.isMember(kept) === true && /Care Plan/.test(win.NBDCarePlan.badgeHtml(kept)), win.NBDCarePlan.badgeHtml(kept));
    ok('...and the badge builder shows no badge for a card without the mirror (the control)', win.NBDCarePlan.badgeHtml({ carePlan: null }) === '');
    const billing = await X.handleAdmin(db, stripe, { action: 'portal', carePlanId: kept.carePlan.carePlanId }, 'live');
    ok('the "billing link" button on the kept customer\'s page works (the mirror names the plan, the plan still has its Stripe customer)', /^https:\/\/billing\.stripe\.test\/p\/cus_/.test(billing.url) && stripe.portalSessions.length === 1, J(billing));
    ok('the Care Plan members list links each plan to its customer: this one now to the kept customer', plan(m.carePlanId).leadId === 'keepL');
    ok('the Stripe ledger keys a plan\'s payments by the plan id, which did not change', plan(m.carePlanId).stripeSubscriptionId === 'sub_' + m.carePlanId && plan(m.carePlanId).stripeCustomerId === 'cus_sub_' + m.carePlanId);

    // the homeowner portal: a portal link the merge moved shows the plan card of the kept customer
    const pre = await portalView('PORTALTOKEN1234567');
    ok('the homeowner\'s moved portal link opens and shows the member\'s plan card', pre.code === 200 && pre.json && pre.json.carePlan && pre.json.carePlan.kind === 'member' && pre.json.carePlan.interval === 'year', J([pre.code, pre.json && pre.json.carePlan, pre.json && pre.json.error]));
    ok('the card builder reads the same mirror', PCARD.carePlanCard(kept, 'walkthrough', { mode: 'off' }).kind === 'member');

    // the invite link Jo sent for the kept customer: the card now holds a live plan, so the old link must not open a second subscription
    const sessions0 = stripe.sessions.length;
    const redeem = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, invite: new URL(inv.url).searchParams.get('invite') }, 'live');
    ok('the invite Jo sent the kept customer is refused now that the card holds a live plan (409 already_member, no second Stripe session)', plan(inv.carePlanId).leadId === 'keepL' && redeem.status === 409 && redeem.body.error === 'already_member' && stripe.sessions.length === sessions0, J([redeem, stripe.sessions.length - sessions0]));

    // a second sign-up from the same person after the merge: the one-membership guard finds the plan on the kept card
    const again = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, firstName: 'Patricia', lastName: 'Doe', email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd', zip: '45202', tcpaConsent: true }, 'live');
    ok('signing up again with the kept card\'s email is refused: already a member', again.status === 409 && again.body.error === 'already_member', J(again));
    const addr = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, firstName: 'Patricia', lastName: 'Doe', email: 'brandnew@example.test', phone: '513-555-0199', address: '3 Pine Rd', zip: '45202', tcpaConsent: true }, 'live');
    ok('...and so is a sign-up with a new email and phone at the kept card\'s address (the shared duplicate check lands on the kept card)', addr.status === 409 && addr.body.error === 'already_member', J(addr));
    ok('the Care Plan admin cannot invite a customer who already holds the plan', await (async () => { try { await X.handleAdmin(db, null, { action: 'invite', leadId: 'keepL' }, 'live', Date.now()); return false; } catch (e) { return /already-exists/.test(String(e.code) + String(e.message)); } })());
    ok('the trashed duplicate is not a customer a sign-up can attach to', get('leads/' + m.leadId).deleted === true);

    // the invite link of a plan that moved is redeemable on the kept customer (it was "no longer valid" while the duplicate was in Trash)
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const inv2 = await X.handleAdmin(db, null, { action: 'invite', leadId: 'dupL' }, 'live', Date.now());
    const token = new URL(inv2.url).searchParams.get('invite');
    await merge('keepL', 'dupL');
    const co = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, invite: token }, 'live');
    ok('an invite Jo sent to the duplicate opens checkout for the kept customer', co.status === 200 && stripe.sessions[stripe.sessions.length - 1].subscription_data.metadata.leadId === 'keepL' && stripe.sessions[stripe.sessions.length - 1].subscription_data.metadata.carePlanId === inv2.carePlanId, J(co));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('8. removing the trashed duplicate from Trash', async () => {
    const removeFromTrash = async (leadId) => {
      const data = store.get('leads/' + leadId); store.delete('leads/' + leadId);
      await LAC.onLeadDeleted.run({ params: { leadId }, data: { data: () => data } });
    };
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
    await merge('keepL', m.leadId);
    const y1 = 'careplan_' + m.carePlanId + '_y1';
    const planBefore = J(plan(m.carePlanId)), mirrorBefore = J(mirror('keepL'));
    await removeFromTrash(m.leadId);
    ok('the plan row is still there, unchanged, and names the kept customer', plan(m.carePlanId).leadId === 'keepL' && J(plan(m.carePlanId)) === planBefore, J(plan(m.carePlanId)));
    ok('the kept customer keeps its mirror', J(mirror('keepL')) === mirrorBefore);
    ok('the reminder copied to the kept customer stays; the duplicate\'s own copy goes with the duplicate', !!get('leads/keepL/tasks/' + y1) && !get('leads/' + m.leadId + '/tasks/' + y1));
    const out = await stripeEvent(m, 'customer.subscription.updated', T0 + 5 * DAY, { cancel_at_period_end: true });
    ok('a webhook after the duplicate is gone still lands on the kept customer', out.skipped === undefined && mirror('keepL').endsAt && plan(m.carePlanId).cancelAtPeriodEnd === true, J(out));
    // the same delete on a plan that was never moved (pre-existing behaviour): the sweep never touched a plan row either
    reset();
    lead('dupL', { email: 'd@example.test' });
    const s = await signUp({ email: 'd@example.test' });
    await removeFromTrash('dupL');
    ok('control: a customer removed from Trash without a merge leaves its plan row alone (the sweep never touched plans)', !!plan(s.carePlanId), J(list('careplans/')));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('9. a merge that stops half-way can be run again', async () => {
    // The plan row moves in the SAME transaction as the trash mark and the mirror: a closing transaction that fails leaves the plan where it was.
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const d = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    const y1 = 'careplan_' + d.carePlanId + '_y1';
    const realTx = db.runTransaction;
    let tries = 0;
    db.runTransaction = async (fn) => { if (++tries === 1) throw Object.assign(new Error('aborted: too much contention'), { code: 10 }); return realTx.call(db, fn); };
    const first = await tryMerge('keepL', 'dupL');
    db.runTransaction = realTx;
    ok('premise: the closing transaction failed, so the duplicate is still live and was not trashed', !!first.e && get('leads/dupL').deleted !== true && !get('leads/dupL').mergedInto, first.e ? first.e.message : 'no error');
    ok('the plan row still names the duplicate and carries no merge stamp (it moves with the trash mark, never before it)', plan(d.carePlanId).leadId === 'dupL' && !plan(d.carePlanId).mergedFromLeadId, J(plan(d.carePlanId)));
    ok('...and the kept customer has no mirror yet', !mirror('keepL'));
    const dry = await merge('keepL', 'dupL', true);
    ok('the preview of the second run still sees the plan on the duplicate and says what the merge will do', dry.repointed.careplans === 1 && dry.carePlan && dry.carePlan.moved === 1 && dry.carePlan.mirror === 'filled', J(dry));
    const second = await merge('keepL', 'dupL');
    ok('the second run moves the plan, writes the mirror and trashes the duplicate', plan(d.carePlanId).leadId === 'keepL' && plan(d.carePlanId).mergedFromLeadId === 'dupL' && mirror('keepL').carePlanId === d.carePlanId && mirror('keepL').member === true && get('leads/dupL').mergedInto === 'keepL', J(second.carePlan));
    ok('the answer and the trail row both carry the Care Plan block', second.carePlan && second.carePlan.moved === 1 && second.carePlan.mirror === 'filled' && trailRows().length === 1 && trailRows()[0].carePlan && trailRows()[0].carePlan.moved === 1, J(trailRows()));
    ok('the first-visit reminder was copied by the failed run and is NOT copied a second time (same id, no m_<dup>_ twin)', !!get('leads/keepL/tasks/' + y1) && tasksOf('keepL').length === 1 && list('leads/keepL/tasks/').every((k) => !/\/m_/.test(k)), J(list('leads/keepL/tasks/')));
    ok('...and the duplicate\'s own copy of the reminder is still there to be swept with the duplicate', !!get('leads/dupL/tasks/' + y1));

    // only a Care Plan reminder is recognised by its id: any other task that collides is still copied under a prefixed id
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    put('leads/keepL/tasks/plain1', { title: 'Call back', leadId: 'keepL', done: false });
    put('leads/dupL/tasks/plain1', { title: 'Send the photos', leadId: 'dupL', done: false });
    await merge('keepL', 'dupL');
    ok('a task whose id collides is NOT taken for a reminder: both survive, the copy under a prefixed id', get('leads/keepL/tasks/plain1').title === 'Call back' && get('leads/keepL/tasks/m_dupL_plain1').title === 'Send the photos', J(list('leads/keepL/tasks/')));

    // a plan that changed hands between the preview and the commit is skipped, and the answer says what really moved
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const g = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    beforeTxn = () => { store.delete('careplans/' + g.carePlanId); };
    const rg = await merge('keepL', 'dupL');
    ok('a plan row that is gone at commit is skipped: nothing moved, no mirror, no Care Plan block, and the merge itself still completes', rg.ok === true && !('careplans' in rg.repointed) && !('carePlan' in rg) && !mirror('keepL') && get('leads/dupL').mergedInto === 'keepL', J(rg));
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('otherKeep', { email: 'o@example.test', phone: '(513) 555-0106', phoneDigits: '5135550106', address: '8 Cedar Ct' });
    lead('dupL', { email: 'd@example.test' });
    const h = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    beforeTxn = () => { const row = get('careplans/' + h.carePlanId); row.leadId = 'otherKeep'; row.mergedFromLeadId = 'dupX'; put('careplans/' + h.carePlanId, row); };
    const rh = await merge('keepL', 'dupL');
    ok('a plan another merge moved away in that moment is left where it is, and is not counted or given a mirror', plan(h.carePlanId).leadId === 'otherKeep' && plan(h.carePlanId).mergedFromLeadId === 'dupX' && !mirror('keepL') && !('careplans' in rh.repointed) && !('carePlan' in rh), J(rh));
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    const q = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    beforeTxn = () => { const kl = get('leads/keepL'); delete kl.companyId; put('leads/keepL', kl); };
    const rq = await merge('keepL', 'dupL');
    ok('the kept card lost its company stamp in that moment: the plan stays on the duplicate (the webhook would never mirror onto it) and the merge still completes', plan(q.carePlanId).leadId === 'dupL' && !mirror('keepL') && !('careplans' in rq.repointed) && get('leads/dupL').mergedInto === 'keepL', J(rq));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('10. two live plans on one customer: a plan\'s event never takes the other\'s badge away', async () => {
    const twoLive = async () => {
      reset();
      lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
      lead('dupL', { email: 'd@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '9 Birch Ln' });
      const k = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' }, { at: T0 });
      const d = await signUp({ email: 'd@example.test', phone: '513-555-0103', address: '9 Birch Ln' }, { at: T0 + DAY });
      const r = await merge('keepL', 'dupL');
      return { k, d, r };
    };
    let w = await twoLive();
    ok('premise: both plans are live on the kept customer and the merge said so', w.r.carePlan.twoLive === true && plan(w.k.carePlanId).leadId === 'keepL' && plan(w.d.carePlanId).leadId === 'keepL' && mirror('keepL').carePlanId === w.k.carePlanId);
    await stripeEvent(w.d, 'invoice.paid', T0 + 2 * DAY);
    ok('a renewal of the moved plan does not take the mirror (and the billing link) over from the kept customer\'s own plan', mirror('keepL').carePlanId === w.k.carePlanId && mirror('keepL').member === true, J(mirror('keepL')));
    await stripeEvent(w.d, 'customer.subscription.deleted', T0 + 3 * DAY, { status: 'canceled', canceled_at: 1810000000 });
    ok('the moved plan is cancelled while the other is live: the kept customer keeps the badge, the discount and the storm priority', plan(w.d.carePlanId).status === 'cancelled' && plan(w.k.carePlanId).status === 'active' && mirror('keepL').carePlanId === w.k.carePlanId && mirror('keepL').member === true && mirror('keepL').status === 'active', J(mirror('keepL')));
    planQueries = 0;
    await stripeEvent(w.k, 'customer.subscription.updated', T0 + 4 * DAY, { cancel_at_period_end: true });
    ok('the live plan\'s own event runs no plan query (the mirror names it, and it is a member)', planQueries === 0, 'queries: ' + planQueries);
    ok('the live plan\'s own event still updates its mirror (it is the plan the mirror names)', mirror('keepL').carePlanId === w.k.carePlanId && mirror('keepL').endsAt && mirror('keepL').member === true, J(mirror('keepL')));
    await stripeEvent(w.k, 'customer.subscription.deleted', T0 + 40 * DAY, { status: 'canceled', canceled_at: 1810000000 });
    ok('when the last live plan ends the mirror says so', mirror('keepL').member === false && mirror('keepL').status === 'cancelled', J(mirror('keepL')));

    // the plan the mirror names ends while the other is still live: the mirror moves to the live one
    w = await twoLive();
    await stripeEvent(w.k, 'customer.subscription.deleted', T0 + 3 * DAY, { status: 'canceled', canceled_at: 1810000000 });
    ok('the mirror\'s own plan ends while the moved plan is live: the mirror becomes the live plan\'s (the member is not unbadged)', mirror('keepL').carePlanId === w.d.carePlanId && mirror('keepL').member === true && mirror('keepL').status === 'active' && plan(w.k.carePlanId).status === 'cancelled', J(mirror('keepL')));
    await stripeEvent(w.d, 'customer.subscription.deleted', T0 + 4 * DAY, { status: 'canceled', canceled_at: 1810000001 });
    ok('...and ends with the last plan', mirror('keepL').member === false && mirror('keepL').carePlanId === w.d.carePlanId, J(mirror('keepL')));

    // a mirror that names a plan which is no longer live does not hold the badge against a live plan
    w = await twoLive();
    const row = plan(w.k.carePlanId); row.status = 'cancelled'; put('careplans/' + w.k.carePlanId, row);   // ended in Stripe, its own event not seen yet: the mirror still says live
    await stripeEvent(w.d, 'invoice.paid', T0 + 5 * DAY);
    ok('a stale mirror (its plan row has ended) is replaced by the live plan\'s event', mirror('keepL').carePlanId === w.d.carePlanId && mirror('keepL').member === true, J(mirror('keepL')));

    // a mirror that names a live plan of ANOTHER customer or company does not hold this customer's badge
    for (const [label, other] of [['another customer\'s', { companyId: OWNER, leadId: 'someoneElse' }], ['another company\'s', { companyId: OTHER, leadId: 'keepL' }]]) {
      w = await twoLive();
      put('careplans/foreignLive', Object.assign({ userId: OWNER, status: 'active', interval: 'year', activatedAtMs: T0 }, other));
      const kl = get('leads/keepL'); kl.carePlan = C.leadMirror('foreignLive', { status: 'active', interval: 'year' }); put('leads/keepL', kl);
      await stripeEvent(w.d, 'customer.subscription.deleted', T0 + 3 * DAY, { status: 'canceled', canceled_at: 1810000000 });
      ok('a mirror that names a live plan of ' + label + ' is not believed: this customer\'s own live plan takes the mirror', mirror('keepL').carePlanId === w.k.carePlanId && mirror('keepL').member === true, J(mirror('keepL')));
    }

    // an ordinary plan costs nothing extra
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const o = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    planQueries = 0; planGets = 0;
    await stripeEvent(o, 'customer.subscription.updated', T0 + DAY, { cancel_at_period_end: true });
    await stripeEvent(o, 'customer.subscription.deleted', T0 + 40 * DAY, { status: 'canceled', canceled_at: 1810000000 });
    ok('an ordinary plan\'s events (a customer no merge was made into) read no other plan row: same reads as before', planQueries === 0 && planGets === 2 && mirror('keepL').member === false && mirror('keepL').status === 'cancelled', 'queries: ' + planQueries + ', plan reads: ' + planGets);
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('11. an invite for a card that holds a live plan', async () => {
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '9 Birch Ln' });
    const inv = await X.handleAdmin(db, null, { action: 'invite', leadId: 'keepL' }, 'live', Date.now());   // Jo invited the KEPT card; it has not paid
    const token = new URL(inv.url).searchParams.get('invite');
    const d = await signUp({ email: 'd@example.test', phone: '513-555-0103', address: '9 Birch Ln' });   // the duplicate pays for a plan
    const r = await merge('keepL', 'dupL');
    ok('premise: the kept customer holds the moved live plan and a pending invite row, and the merge reported no second live plan', r.carePlan.mirror === 'filled' && r.carePlan.twoLive === false && plan(inv.carePlanId).status === 'pending' && plan(d.carePlanId).leadId === 'keepL' && !!plan(inv.carePlanId).inviteTokenHash);
    const s0 = stripe.sessions.length, rows0 = list('careplans/').length;
    const co = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, invite: token }, 'live');
    ok('redeeming that invite is refused: the customer is already a member (409), no Stripe session is opened', co.status === 409 && co.body.error === 'already_member' && stripe.sessions.length === s0 && list('careplans/').length === rows0, J(co));

    // the other way round: the duplicate holds the pending invite, the kept customer the live plan
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '9 Birch Ln' });
    const k = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    const inv2 = await X.handleAdmin(db, null, { action: 'invite', leadId: 'dupL' }, 'live', Date.now());
    const token2 = new URL(inv2.url).searchParams.get('invite');
    await merge('keepL', 'dupL');
    const s1 = stripe.sessions.length;
    const co2 = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, invite: token2 }, 'live');
    ok('an invite that moved onto a card with a live plan is refused too', plan(inv2.carePlanId).leadId === 'keepL' && plan(k.carePlanId).leadId === 'keepL' && co2.status === 409 && co2.body.error === 'already_member' && stripe.sessions.length === s1, J(co2));

    // no merge involved: the customer signed up on the public page with another email than the card's, so Jo's invite row is still pending
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const inv3 = await X.handleAdmin(db, null, { action: 'invite', leadId: 'keepL' }, 'live', Date.now());
    const token3 = new URL(inv3.url).searchParams.get('invite');
    const own = await signUp({ email: 'other@example.test', phone: '513-555-0102', address: '3 Pine Rd' });
    ok('premise: the public sign-up landed on the invited card and made its own plan', own.leadId === 'keepL' && own.carePlanId !== inv3.carePlanId && mirror('keepL').member === true && plan(inv3.carePlanId).status === 'pending');
    const co3 = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, invite: token3 }, 'live');
    ok('no merge needed for the hole: the old invite on a member\'s card is refused', co3.status === 409 && co3.body.error === 'already_member', J(co3));

    // control: an invite on a card with no live plan still opens checkout
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const inv4 = await X.handleAdmin(db, null, { action: 'invite', leadId: 'keepL' }, 'live', Date.now());
    const co4 = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, invite: new URL(inv4.url).searchParams.get('invite') }, 'live');
    ok('control: an invite for a card with no live plan opens checkout as before', co4.status === 200 && /^https:\/\/checkout\.stripe\.test\//.test(co4.body.url), J(co4));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('12. a webhook that reads the plan just before the merge moves it', async () => {
    const race = async (hookPath, hookKind) => {
      reset();
      lead('keepL', { firstName: 'Robert', lastName: 'Smith', email: 'bob@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
      const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
      // The merge runs once, right before the webhook's own first write to the path: the webhook has already read the plan row.
      const proto = Ref.prototype, orig = proto[hookKind]; let fired = false;
      proto[hookKind] = function (d, o) {
        if (!fired && this.path === hookPath(m)) { fired = true; proto[hookKind] = orig; return merge('keepL', m.leadId).then(() => orig.call(this, d, o)); }
        return orig.call(this, d, o);
      };
      try { await stripeEvent(m, 'customer.subscription.deleted', T0 + 5 * DAY, { status: 'canceled', canceled_at: 1810000000 }); } finally { proto[hookKind] = orig; }
      return m;
    };
    let m = await race((x) => 'careplans/' + x.carePlanId, 'set');
    ok('the cancellation lands on the plan row, which the merge had just moved to the kept customer', plan(m.carePlanId).status === 'cancelled' && plan(m.carePlanId).leadId === 'keepL', J(plan(m.carePlanId)));
    ok('the KEPT customer\'s mirror says cancelled (the webhook followed the plan to where the merge put it)', mirror('keepL') && mirror('keepL').status === 'cancelled' && mirror('keepL').member === false, J(mirror('keepL')));
    ok('...so the kept customer does not keep a member badge or discount for a cancelled plan', DISCOUNT.isMember(get('leads/keepL')) === false);
    // the merge lands after the webhook read both the plan and the lead, before its mirror write
    m = await race((x) => 'leads/' + x.leadId, 'update');
    ok('the merge lands between the webhook\'s reads and its mirror write: the plan is cancelled, so the kept customer is given no badge', plan(m.carePlanId).status === 'cancelled' && plan(m.carePlanId).leadId === 'keepL' && !(mirror('keepL') && mirror('keepL').member), J(mirror('keepL')));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('13. "two live plans" is judged on the plan rows, not only on the mirror', async () => {
    const own = (id, extra) => ({ id, data: Object.assign({ companyId: OWNER, status: 'active', interval: 'year', activatedAt: '2026-10-06T15:00:00.000Z', activatedAtMs: T0 }, extra || {}) });
    const liveMoved = own('cpMoved', { activatedAtMs: T0 + DAY });
    let f = M.carePlanFill({ id: 'keepL', carePlan: C.leadMirror('cpGone', { status: 'active' }) }, [liveMoved], [own('cpGone', { status: 'cancelled' })]);
    ok('fill: the kept mirror says live but the plan it names has ended: the moved live plan gives the badge, and it is not "two live plans"', f.mirror === 'filled' && f.twoLive === false && f.patch.carePlan.carePlanId === 'cpMoved', J(f));
    f = M.carePlanFill({ id: 'keepL' }, [liveMoved], [own('cpOwn')]);
    ok('fill: the kept customer holds a live plan row but has no mirror: two live plans, and the mirror is rebuilt from its own live row', f.mirror === 'rebuilt' && f.twoLive === true && f.patch.carePlan.carePlanId === 'cpOwn' && f.patch.carePlan.member === true, J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: C.leadMirror('cpOwn', { status: 'active' }) }, [liveMoved], [own('cpOwn')]);
    ok('fill: the kept mirror names its own live row: left exactly as it is, two live plans', f.mirror === 'kept' && f.twoLive === true && !('carePlan' in f.patch), J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: C.leadMirror('cpGone', { status: 'active' }) }, [liveMoved], [own('cpGone', { status: 'cancelled' }), own('cpOwn')]);
    ok('fill: the kept mirror claims live but names an ended plan while another own plan is live: two live plans, rebuilt from the live one', f.mirror === 'rebuilt' && f.twoLive === true && f.patch.carePlan.carePlanId === 'cpOwn', J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: C.leadMirror('cpOwn', { status: 'active' }) }, [liveMoved], []);
    ok('fill: the rows given and none of them live: the mirror\'s claim is not believed', f.mirror === 'filled' && f.twoLive === false, J(f));
    f = M.carePlanFill({ id: 'keepL', carePlan: C.leadMirror('cpOwn', { status: 'active' }) }, [liveMoved]);
    ok('fill: rows not given (the old call): the mirror is trusted as before', f.mirror === 'kept' && f.twoLive === true, J(f));

    // through the real merge: a stale mirror
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '9 Birch Ln' });
    const p1 = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' }, { at: T0 });
    const p2 = await signUp({ email: 'd@example.test', phone: '513-555-0103', address: '9 Birch Ln' }, { at: T0 + DAY });
    const row = plan(p1.carePlanId); row.status = 'cancelled'; put('careplans/' + p1.carePlanId, row);   // ended, its mirror write was lost: the mirror still says live
    const pre = await merge('keepL', 'dupL', true);
    ok('the preview judges it on the rows too: the moved live plan fills the mirror, no "two live plans"', pre.carePlan.mirror === 'filled' && pre.carePlan.twoLive === false, J(pre.carePlan));
    const r = await merge('keepL', 'dupL');
    ok('the merge gives the kept customer the live plan\'s mirror (not the ended plan\'s), and does not report two live plans', mirror('keepL').carePlanId === p2.carePlanId && mirror('keepL').member === true && r.carePlan.mirror === 'filled' && r.carePlan.twoLive === false, J(r.carePlan));

    // another company's live row that happens to name the kept card's id is not the kept customer's plan
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test' });
    put('careplans/foreignLive', { companyId: OTHER, userId: OTHER, leadId: 'keepL', status: 'active', interval: 'year', activatedAtMs: T0 });
    const pf = await signUp({ email: 'd@example.test', phone: '513-555-0101' });
    const rf = await merge('keepL', 'dupL');
    ok('another company\'s live row naming the kept card does not make "two live plans": the moved plan fills the mirror', rf.carePlan.mirror === 'filled' && rf.carePlan.twoLive === false && mirror('keepL').carePlanId === pf.carePlanId && plan('foreignLive').leadId === 'keepL', J(rf.carePlan));

    // through the real merge: the kept customer's live row has no mirror
    reset();
    lead('keepL', { email: 'k@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    lead('dupL', { email: 'd@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '9 Birch Ln' });
    const q1 = await signUp({ email: 'k@example.test', phone: '513-555-0102', address: '3 Pine Rd' }, { at: T0 });
    const q2 = await signUp({ email: 'd@example.test', phone: '513-555-0103', address: '9 Birch Ln' }, { at: T0 + DAY });
    const kl = get('leads/keepL'); delete kl.carePlan; put('leads/keepL', kl);
    const r2 = await merge('keepL', 'dupL');
    ok('two live rows on the kept customer and no mirror: reported as two live plans, the mirror rebuilt from the kept customer\'s own row', r2.carePlan.twoLive === true && r2.carePlan.mirror === 'rebuilt' && mirror('keepL').carePlanId === q1.carePlanId && plan(q2.carePlanId).leadId === 'keepL', J([r2.carePlan, mirror('keepL')]));
    ok('...and the trail row says the same', trailRows().length === 1 && trailRows()[0].carePlan.twoLive === true && trailRows()[0].carePlan.mirror === 'rebuilt', J(trailRows()));
  });

  // ══════════════════════════════════════════════════════════════════════════
  await section('14. next to the name + street sign-up lookup (PR #3650)', async () => {
    // PR #3650 (claude/care-plan-archived-match-179777742216594) finds a returning member by full name + street, also through a merged-away card
    // the merge trail vouches for, and asks memberPlanFor about THAT card. It was written when a merge left the plan on the trashed duplicate. Now the
    // plan sits on the kept card, so the lookup must follow the trail one step further. The branch is not in this tree: the contract is pinned for
    // whichever PR lands second. Its marker is NAME_STREET_MAX_CARDS, exported by that PR's care-plan.js.
    const lookupPresent = typeof X.NAME_STREET_MAX_CARDS === 'number';
    reset();
    lead('keepL', { firstName: 'Robert', lastName: 'Smith', email: 'bob@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', address: '3 Pine Rd' });
    const m = await signUp({ firstName: 'Patricia', lastName: 'Doe', email: 'patricia@example.test', phone: '513-555-0188', address: '98 Oak Ave', zip: '45209' });
    await merge('keepL', m.leadId);
    const again = { interval: 'year', termsAccepted: true, firstName: 'Patricia', lastName: 'Doe', email: 'patricia2@example.test', phone: '513-555-0199', address: '98 Oak Ave', zip: '45209', tcpaConsent: true };
    const rows0 = list('careplans/').length;
    const out = await X.handleCheckout(db, stripe, again, 'live');
    if (lookupPresent) {
      ok('name + street lookup in the tree: the returning member signs up again as the merged-away card (new email and phone) and is refused 409, no second plan', out.status === 409 && out.body.error === 'already_member' && list('careplans/').length === rows0, J(out) + ' | fix: memberCardByNameStreet must also ask memberPlanFor about the card x.mergedInto (the plan now sits there), following the trail to the end of a chain');
    } else {
      ok('no name + street lookup in the tree: nothing here finds a different-looking returning member (unchanged by this change); the moved plan stays on the kept customer', plan(m.carePlanId).leadId === 'keepL' && mirror('keepL').carePlanId === m.carePlanId && mirror('keepL').member === true);
    }
    if (lookupPresent) {
      // a chain: the member's card was merged into B, and B into C
      reset();
      lead('cL', { firstName: 'Cora', lastName: 'Cole', email: 'c@example.test', phone: '(513) 555-0103', phoneDigits: '5135550103', address: '5 Birch Ln' });
      lead('bL', { firstName: 'Bob', lastName: 'Best', email: 'b@example.test', phone: '(513) 555-0104', phoneDigits: '5135550104', address: '6 Birch Ln' });
      const ch = await signUp({ firstName: 'Ann', lastName: 'Arden', email: 'a@example.test', phone: '513-555-0105', address: '7 Birch Ln', zip: '45209' });
      await merge('bL', ch.leadId);
      await merge('cL', 'bL');
      const n0 = list('careplans/').length;
      const o2 = await X.handleCheckout(db, stripe, { interval: 'year', termsAccepted: true, firstName: 'Ann', lastName: 'Arden', email: 'a2@example.test', phone: '513-555-0106', address: '7 Birch Ln', zip: '45209', tcpaConsent: true }, 'live');
      ok('name + street lookup in the tree: a plan merged twice (A into B into C) is still found from A', o2.status === 409 && o2.body.error === 'already_member' && list('careplans/').length === n0, J(o2));
    }
  });

  srv.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('suite crashed:', e); process.exit(1); });
