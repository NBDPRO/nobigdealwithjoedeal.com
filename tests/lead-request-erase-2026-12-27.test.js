/**
 * tests/lead-request-erase-2026-12-27.test.js — J-058.
 *
 * THE BUG: permanently deleting a customer deleted the CRM card and left the
 * original website, Thumbtack or Yelp request behind, with the name, phone,
 * email and address. Driven through the REAL onLeadDeleted handler (firebase
 * stubbed at the module loader, Firestore in memory), so the wiring is under
 * test and not only the helper.
 *
 *   A. every kind of request is erased with its card, and what is left holds
 *      no contact detail
 *   B. requests attached to the customer, and those of merged duplicates
 *   C. the same /estimate visit's other docs, only when nobody else shares them
 *   D. guards: another company, another customer, a merge that still holds it,
 *      a card that came back, a request newer than the delete, a reserved id
 *   E. nothing brings it back: a redelivery, a late answer, the update triggers
 *   F. the readers: digest, monthly report
 *   H. the proof of text consent stays, only where they agreed, and only that
 *   G. the read-only count (scripts/audit-orphaned-lead-requests.js)
 *
 * Synthetic data only. No node_modules needed.
 * Run: node tests/lead-request-erase-2026-12-27.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');
const jsonWithoutTimes = require('./lib/json-without-times.js');

const F = (rel) => path.join(__dirname, '..', 'functions', rel);
const NBD = 'nbd-owner-test';
const OTHER = 'other-company';
process.env.NBD_OWNER_UID = NBD;

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? '\n      ' + JSON.stringify(extra) : '')); }
}

// ── in-memory Firestore ─────────────────────────────────────────────────────
const store = new Map(); // path → { d, at }
const ts = (sec) => ({ seconds: sec, nanoseconds: 1 });
const OLD = 1000;
const put = (p, d, at) => store.set(p, { d, at: at || OLD });
const get = (p) => (store.has(p) ? store.get(p).d : undefined);
const snap = (ref) => {
  const r = store.get(ref.path);
  return { ref, id: ref.id, exists: !!r, data: () => (r ? Object.assign({}, r.d) : undefined), createTime: r && ts(r.at), updateTime: r && ts(r.at) };
};
const refOf = (p) => ({
  path: p, id: p.split('/').pop(),
  get: async function () { return snap(this); },
  set: async (d, o) => { store.set(p, { d: o && o.merge ? Object.assign({}, get(p), d) : d, at: store.has(p) ? store.get(p).at : OLD }); },
  update: async (d) => { if (!store.has(p)) throw new Error('nodoc'); Object.assign(store.get(p).d, d); },
  create: async (d) => { if (store.has(p)) { const e = new Error('already exists'); e.code = 6; throw e; } put(p, d); },
  delete: async () => { store.delete(p); },
  collection: (n) => colOf(p + '/' + n),
  listCollections: async () => [...new Set([...store.keys()].filter((k) => k.startsWith(p + '/')).map((k) => k.slice(p.length + 1).split('/')[0]))].map((n) => colOf(p + '/' + n)),
});
let failQuery = '';
let failSet = '';
const colOf = (p, filters, lim) => ({
  path: p, id: p.split('/').pop(),
  doc: (id) => refOf(p + '/' + id),
  where: (f, op, v) => { if (op !== '==') throw new Error('only =='); return colOf(p, (filters || []).concat([[f, v]]), lim); },
  limit: (n) => colOf(p, filters, n),
  startAfter: () => colOf(p, [['__none', 1]]),
  orderBy: () => colOf(p, filters, lim), select: () => colOf(p, filters, lim),
  listDocuments: async () => [...store.keys()].filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')).map(refOf),
  get: async () => {
    if (failQuery === p) throw new Error('unavailable');
    const docs = [...store.keys()].filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'))
      .filter((k) => (filters || []).every(([f, v]) => get(k)[f] === v)).slice(0, lim || 1e9).map((k) => snap(refOf(k)));
    return { docs, size: docs.length, empty: !docs.length };
  },
});
const db = {
  collection: (n) => colOf(n), doc: refOf,
  recursiveDelete: async (r) => { for (const k of [...store.keys()]) if (k === r.path || k.startsWith(r.path + '/')) store.delete(k); },
  batch() { const ops = []; return { delete: (r) => ops.push(() => r.delete()), commit: async () => { for (const f of ops) await f(); } }; },
  // All or nothing, like Firestore: a write that fails takes the others with it.
  runTransaction: async (fn) => {
    const ops = [];
    const out = await fn({ get: (r) => r.get(), set: (r, d) => ops.push([r, d]), update: (r, d) => r.update(d) });
    if (failSet && ops.some(([r]) => r.path.includes(failSet))) throw new Error('unavailable');
    for (const [r, d] of ops) await r.set(d);
    return out;
  },
};
const FieldValue = { serverTimestamp: () => 'TS', delete: () => undefined, arrayUnion: (x) => [x], increment: (n) => n };
const logs = [];
const logger = { info: (m, o) => logs.push([m, o]), warn: (m, o) => logs.push([m, o]), error: (m, o) => logs.push([m, o]) };
const handler = (opts, fn) => fn || opts;
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue, Timestamp: { fromMillis: (m) => m, fromDate: (d) => d } };
  if (req === 'firebase-admin/storage') return { getStorage: () => ({ bucket: () => ({ getFiles: async () => [[]], file: () => ({ delete: async () => {}, getMetadata: async () => [{}] }) }) }) };
  if (req === 'firebase-functions/v2') return { logger };
  if (req === 'firebase-functions/v2/firestore') return { onDocumentDeleted: handler, onDocumentUpdated: handler, onDocumentCreated: handler };
  if (req === 'firebase-functions/params') return { defineSecret: () => ({ value: () => '' }) };
  if (req === 'resend') return { Resend: class {} };
  if (/integrations\/heartbeat$/.test(req)) return { onSchedule: handler };
  return origLoad.apply(this, arguments);
};

const { onLeadDeleted } = require(F('lead-artifact-cleanup.js'));
const EF = require(F('estimate-funnel.js'));
const L = require(F('lead-bridge-logic.js'));
const COUNT = require('../scripts/audit-orphaned-lead-requests.js');

const DELETED_AT = new Date(2000 * 1000 + 5).toISOString(); // seconds: 2000.005, after OLD
async function remove(leadId) {
  const lead = get('leads/' + leadId);
  store.delete('leads/' + leadId);
  await onLeadDeleted({ params: { leadId }, time: DELETED_AT, data: { data: () => lead, updateTime: ts(OLD) } });
}
const card = (o) => Object.assign({ userId: NBD, companyId: NBD, firstName: 'Pat', phone: '5135550101', email: 'pat@example.test' }, o);
const PERSON = { firstName: 'Pat', lastName: 'Doe', name: 'Pat Doe', nomineeName: 'Pat Doe', phone: '5135550101', email: 'Pat@example.test', address: '1 Test St', zip: '45202', story: 'my roof', message: 'my roof', notes: 'my roof', lat: 39.1, lon: -84.5, ip: '192.0.2.1', raw: { customer: { name: 'Pat Doe' } }, tcpaConsent: true, details: 'my roof', link: 'https://example.test/x', someFutureField: 'Pat Doe' };
const request = (o) => Object.assign({}, PERSON, { source: 'web', createdAt: 'T0', utm_source: 'google' }, o);
const ALLOWED = new Set(['companyId', 'source', 'type', 'requestType', 'estimateStage', 'isTest', 'createdAt', 'receivedAt', 'utm_source', 'utm_medium', 'utm_campaign', 'ackEmailSentAt', 'followUpEmailSentAt', 'completedAt', 'recoveryEmailSentAt', 'currentStep', 'active', 'recoveryEmailStatus', 'erasedAt', 'erasedReason']);
const clean = (d) => !!d && !!d.erasedAt && Object.keys(d).every((k) => ALLOWED.has(k)) && !/Pat|555|Test St|roof/i.test(jsonWithoutTimes(d));
const untouched = (d) => !!d && !d.erasedAt && d.phone === PERSON.phone;

(async () => {
  ok('the erased check: a time ending in .555 is not a phone number, a real one still is', clean({ erasedAt: '2026-12-30T02:14:27.555Z' }) && !clean({ erasedAt: '2026-12-30T02:14:27.555Z', source: '5135550101' }) && !clean({ erasedAt: 'at 555' }));
  console.log('A. the request goes with the customer');
  for (const c of Object.keys(L.BRIDGE_KINDS)) {
    store.clear();
    put(`${c}/r1`, request(c === 'storm_alert_subscribers' ? { active: true, concern: 'insurance' } : {}));
    put(`${c}/r2`, request());
    put(`leads/${c}__r1`, card()); put(`leads/${c}__r2`, card());
    await remove(`${c}__r1`);
    ok(`${c}: erased, dates and source kept`, clean(get(`${c}/r1`)) && get(`${c}/r1`).createdAt === 'T0' && get(`${c}/r1`).source === 'web', get(`${c}/r1`));
    ok(`${c}: another customer's request is untouched`, untouched(get(`${c}/r2`)));
    if (c === 'storm_alert_subscribers') ok('a storm signup stops', get(`${c}/r1`).active === false);
  }
  ok('the run is logged with counts only', logs.some(([m, o]) => /swept/.test(m) && o.requestsErased === 1) && !/Pat|555/.test(JSON.stringify(logs)));

  console.log('B. attached requests and merged duplicates');
  store.clear();
  put('leads/typedIn', card());
  put('contact_leads/a', request({ attachedLeadId: 'typedIn' }));
  put('yelp_leads/b', request({ attachedLeadId: 'typedIn', companyId: NBD }));
  put('contact_leads/c', request({ attachedLeadId: 'someoneElse' }));
  // A duplicate merged into this customer and already removed.
  put('customer_merges/m1', { companyId: NBD, keepId: 'typedIn', dupId: 'thumbtack_leads__d', dupUserId: NBD });
  put('thumbtack_leads/d', request());
  await remove('typedIn');
  ok('both attached requests are erased', clean(get('contact_leads/a')) && clean(get('yelp_leads/b')));
  ok('a request attached to someone else is not', untouched(get('contact_leads/c')));
  ok('the removed duplicate\'s request goes too', clean(get('thumbtack_leads/d')));

  console.log('C. the same /estimate visit');
  const visit = () => {
    store.clear();
    put('leads/estimate_leads__e1', card());
    put('estimate_leads/e1', request({ estimateStage: 'completed' }));
    put('estimate_leads/ev1', request({ type: 'estimate_result' }));
    put('estimate_leads/ev2', { type: 'email_estimate_request', email: PERSON.email, firstName: 'Pat', createdAt: 'T1' });
    put('estimate_leads/evOther', request({ type: 'cta_click', companyId: OTHER }));
    put('funnel_abandoned/f1', { email: 'pat@example.test', firstName: 'Pat', phoneNumber: PERSON.phone, address: '1 Test St', funnelId: 'f1', createdAt: 'T0', completedAt: null, recoveryEmailStatus: null });
    put('funnel_abandoned/f2', { email: 'sam@example.test', firstName: 'Sam', recoveryEmailStatus: null });
  };
  visit();
  await remove('estimate_leads__e1');
  ok('result and email-request events are erased, still marked as events', clean(get('estimate_leads/ev1')) && clean(get('estimate_leads/ev2')) && L.isFollowUpEvent('estimate_leads', get('estimate_leads/ev1')));
  ok('saved progress is erased and can never be emailed', clean(get('funnel_abandoned/f1')) && get('funnel_abandoned/f1').recoveryEmailStatus === 'erased');
  ok('another person\'s progress and another company\'s event are untouched', get('funnel_abandoned/f2').firstName === 'Sam' && untouched(get('estimate_leads/evOther')));
  visit();
  put('estimate_leads/e2', request()); put('leads/estimate_leads__e2', card());
  await remove('estimate_leads__e1');
  ok('a second live request with the same phone keeps the shared docs', clean(get('estimate_leads/e1')) && untouched(get('estimate_leads/e2')) && untouched(get('estimate_leads/ev1')) && get('funnel_abandoned/f1').firstName === 'Pat');

  console.log('C2. what the company\'s own doc holds on the customer (2027-01-01)');
  const own = (id, at) => {
    put(`companies/${NBD}/carrierScopes/${id}`, { lines: ['first scope'] }, at);
    put(`companies/${NBD}/carrierScopes/${id}/revisions/r1`, { lines: ['second scope'] }, at);
    put(`companies/${NBD}/orderPrices/${id}_j1`, { leadId: id, lines: [] }, at);
  };
  const left = (id) => [...store.keys()].filter((k) => k.startsWith('companies/') && k.includes('/' + id)).length;
  store.clear();
  put('leads/scoped', card()); own('scoped'); own('scoped2'); put(`companies/${OTHER}/carrierScopes/scoped`, { lines: [] });
  put(`companies/${NBD}`, { ownerId: NBD });
  await remove('scoped');
  ok('the insurer\'s first scope, its revision and the order prices go with the customer', left('scoped2') === 3 && !get(`companies/${NBD}/carrierScopes/scoped`) && !get(`companies/${NBD}/carrierScopes/scoped/revisions/r1`) && !get(`companies/${NBD}/orderPrices/scoped_j1`), [...store.keys()]);
  ok('another company\'s record at the same id, and the company itself, stay', !!get(`companies/${OTHER}/carrierScopes/scoped`) && !!get(`companies/${NBD}`));
  store.clear();
  put('leads/solo', card({ companyId: undefined })); own('solo');
  await remove('solo');
  ok('a card with no company on it: the owner\'s own company is used', left('solo') === 0);
  store.clear();
  put('leads/dup', card({ mergedInto: 'kept', deleted: true })); put('leads/kept', card()); own('dup');
  put('customer_merges/m', { companyId: NBD, keepId: 'kept', dupId: 'dup' });
  await remove('dup');
  ok('a duplicate merged into a living customer keeps them', left('dup') === 3);
  await remove('kept');
  ok('and they go once that customer is deleted too', !get(`companies/${NBD}/carrierScopes/dup`) && !get(`companies/${NBD}/carrierScopes/dup/revisions/r1`), [...store.keys()]);
  store.clear();
  put('leads/back', card()); own('back');
  { const lead = get('leads/back'); await onLeadDeleted({ params: { leadId: 'back' }, time: DELETED_AT, data: { data: () => lead, updateTime: ts(OLD) } }); }
  ok('a card that came back keeps its first scope', !!get(`companies/${NBD}/carrierScopes/back`));

  console.log('D. guards');
  store.clear();
  // Anyone signed in can create a card whose id looks like a web request's.
  put('leads/contact_leads__v', card({ userId: OTHER, companyId: OTHER }));
  put('contact_leads/v', request());
  put('contact_leads/w', request({ companyId: OTHER, attachedLeadId: 'mine' })); put('leads/mine', card());
  await remove('contact_leads__v'); await remove('mine');
  ok('another company\'s card never erases the request', untouched(get('contact_leads/v')) && untouched(get('contact_leads/w')));
  store.clear();
  put('leads/contact_leads__x', card()); put('contact_leads/x', request({ attachedLeadId: 'realCustomer' })); put('leads/realCustomer', card());
  await remove('contact_leads__x');
  ok('a request that belongs to a different customer stays', untouched(get('contact_leads/x')));
  store.clear();
  put('leads/contact_leads__y', card({ mergedInto: 'kept', deleted: true })); put('leads/kept', card());
  put('customer_merges/m', { companyId: NBD, keepId: 'kept', dupId: 'contact_leads__y' }); put('contact_leads/y', request());
  await remove('contact_leads__y');
  ok('a duplicate merged into a living customer keeps its request', untouched(get('contact_leads/y')));
  store.clear();
  put('contact_leads/z', request()); put('leads/contact_leads__z', card());
  { const lead = get('leads/contact_leads__z'); await onLeadDeleted({ params: { leadId: 'contact_leads__z' }, time: DELETED_AT, data: { data: () => lead, updateTime: ts(OLD) } }); }
  ok('a card that came back keeps its request', untouched(get('contact_leads/z')));
  store.clear();
  put('leads/plain', card()); put('contact_leads/late', request({ attachedLeadId: 'plain' }), 3000);
  await remove('plain');
  ok('a request newer than the delete is not touched', untouched(get('contact_leads/late')));
  store.clear();
  put('leads/d2d', card()); put('contact_leads/q', request({ attachedLeadId: 'd2d' }));
  await remove('d2d');
  ok('a reserved id erases nothing', untouched(get('contact_leads/q')));
  store.clear(); logs.length = 0;
  put('leads/contact_leads__f', card()); put('contact_leads/f', request()); failQuery = 'yelp_leads';
  await remove('contact_leads__f'); failQuery = '';
  ok('one unreadable collection does not stop the rest, and is reported', clean(get('contact_leads/f')) && logs.some(([m, o]) => /partial/.test(m) && /yelp_leads/.test(JSON.stringify(o.detail))));

  console.log('E. nothing brings it back');
  store.clear();
  put('leads/thumbtack_leads__t', card()); put('thumbtack_leads/t', request());
  await remove('thumbtack_leads__t');
  let code = 0; try { await refOf('thumbtack_leads/t').create(request()); } catch (e) { code = e.code; }
  ok('a redelivered lead finds the id taken', code === 6 && clean(get('thumbtack_leads/t')));
  store.clear();
  const token = 'a'.repeat(48);
  const started = request({ estimateStage: 'started' });
  put('leads/estimate_leads__s', card()); put('estimate_leads/s', started);
  put('public_lead_photo_grants/' + EF._internal.hashToken(token), { collection: 'estimate_leads', publicId: 's', exp: Date.now() + 1e9, createdAt: 'T' });
  put('public_lead_photo_grants/other', { collection: 'contact_leads', publicId: 's' });
  await remove('estimate_leads__s');
  const up = await EF.applyEstimateUpdate(db, { token, stage: 'completed', data: { firstName: 'Pat', phone: PERSON.phone }, FieldValue, wait: async () => {} });
  ok('the one-time link is gone, so a late answer is refused', !up.ok && clean(get('estimate_leads/s')) && !!get('public_lead_photo_grants/other'), up);
  for (const before of [started, request({ estimateStage: 'completed' })]) {
    const after = clean(get('estimate_leads/s')) && Object.assign({}, get('estimate_leads/s'), { estimateStage: before.estimateStage });
    ok(`the update trigger has nothing to do (${before.estimateStage})`, (await EF.syncCardFromUpdate(db, 's', before, after, { FieldValue, wait: async () => {} })) === 'skipped' && EF.finishAlertPlan(before, after) === null);
  }

  console.log('F. the readers');
  const M = require(F('marketing-report.js'))._test;
  store.clear();
  put('leads/contact_leads__g', card()); put('contact_leads/g', request()); put('contact_leads/h', request());
  const months = () => { const a = M.aggregate({ leadDocsBySource: { contact_leads: [get('contact_leads/g'), get('contact_leads/h')] }, funnelDocs: [], crmDocs: [], stormCount: 0 }); return JSON.stringify([a.totalLeads, a.bySource, a.byUtm]); };
  const was = months();
  await remove('contact_leads__g');
  ok('last month\'s lead counts do not change', clean(get('contact_leads/g')) && months() === was);
  const D = require(F('lead-digest.js'));
  const gather = D.gatherDigestRows || (D._test && D._test.gatherDigestRows);
  // The digest asks for a date range; answer every range with the whole collection.
  const real = db.collection;
  const rows = await gather({ collection: (n) => { const q = { where: () => q, limit: () => q, get: () => real(n).get() }; return q; } }, Date.now());
  ok('the digest lists the living request only', rows.length === 1 && rows[0].name === 'Pat Doe', rows);

  console.log('H. the proof of text consent');
  const proofs = (co) => [...store.keys()].filter((k) => k.startsWith(`companies/${co || NBD}/textConsentProofs/`)).map(get);
  const at = (sec) => ({ toMillis: () => sec * 1000 });
  const V = require(F('tcpa-consent.js'));
  const agreed = (o) => request(Object.assign({ tcpaConsent: true, tcpaConsentAt: at(500), tcpaConsentText: V.ESTIMATE_CONSENT_VERSION, tcpaConsentSource: '/estimate', tcpaConsentIp: '192.0.2.1' }, o));
  const run = async (o, c) => { store.clear(); const col = c || 'estimate_leads'; put(`leads/${col}__p`, card({ phone: '8595550199' })); put(`${col}/p`, agreed(o)); await remove(`${col}__p`); return proofs(); };
  let p = await run();
  ok('kept: the number they typed, the date, the exact words and the page', p.length === 1 && p[0].phone === PERSON.phone && p[0].agreedAt.toMillis() === 500000 && p[0].agreedTo === V.CONSENT_TEXTS[V.ESTIMATE_CONSENT_VERSION] && p[0].page === '/estimate', p);
  ok('and nothing else about them', Object.keys(p[0]).sort().join() === 'agreedAt,agreedTo,keptAt,page,phone,requestedAt,wordingId' && !/Pat|example\.test|Test St|192\.0|estimate_leads__/.test(JSON.stringify(p)), Object.keys(p[0]));
  ok('the request itself is still erased', clean(get('estimate_leads/p')));
  p = await run({ tcpaConsentRenewedAt: at(700) });
  ok('a new number under the same tick is dated from then', p[0].agreedAt.toMillis() === 700000);
  p = await run({ smsConfirmedAt: at(600) }, 'storm_alert_subscribers');
  ok('a storm signup also keeps their YES reply, and stays stopped', p.length === 1 && p[0].repliedYesAt.toMillis() === 600000 && get('storm_alert_subscribers/p').active === false);
  p = await run({ tcpaConsentAt: undefined, tcpaConsentText: undefined });
  ok('an old undated tick says so, with the day it came in', p.length === 1 && p[0].agreedAt === null && p[0].agreedTo === null && p[0].requestedAt === 'T0');
  for (const no of [false, undefined, 'true']) ok(`no proof without a real yes (${no})`, (await run({ tcpaConsent: no })).length === 0 && clean(get('estimate_leads/p')));
  failSet = 'textConsentProofs'; p = await run(); failSet = '';
  ok('if the proof cannot be saved, the request is not erased', p.length === 0 && untouched(get('estimate_leads/p')));
  store.clear();
  put('leads/contact_leads__o', card({ userId: OTHER, companyId: OTHER })); put('contact_leads/o', agreed({ companyId: OTHER }));
  await remove('contact_leads__o');
  ok('it is filed under the company they agreed with', proofs(OTHER).length === 1 && proofs(NBD).length === 0);
  const fs = require('fs');
  const users = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); } else if (/\.(js|html)$/.test(e.name) && /textConsentProofs|text-consent-proof/.test(fs.readFileSync(f, 'utf8'))) users.push(path.basename(f)); } };
  walk(path.join(__dirname, '..', 'functions')); walk(path.join(__dirname, '..', 'docs'));
  ok('nothing else in the app reads it: no list, search, export, alert or text', users.sort().join() === 'lead-artifact-cleanup.js,lead-request-erase.js,text-consent-proof.js', users);

  console.log('G. the read-only count');
  const r = COUNT.classify({
    leads: [{ id: 'contact_leads__1', companyId: NBD }, { id: 'kept', companyId: NBD }, { id: 'typed', companyId: NBD, phone: '(513) 555-0101' }, { id: 'o', companyId: OTHER, email: 'a@example.test' }],
    merges: [{ dupId: 'contact_leads__2', keepId: 'kept' }],
    deletedLeadIds: ['contact_leads__3', 'gone'],
    requests: {
      contact_leads: [
        { id: '1' }, { id: '2' }, { id: '3', phone: '5135550101' }, { id: '4', attachedLeadId: 'gone' }, { id: '5', phone: '15135550101' },
        { id: '6', email: 'a@example.test' }, { id: '7', erasedAt: 'x' }, { id: '8', attachedLeadId: 'kept' },
      ],
      estimate_leads: [{ id: '1', type: 'cta_click' }],
      thumbtack_leads: [{ id: '1', isTest: true }],
      storm_alert_subscribers: [{ id: '1', concern: 'hail' }],
    },
  }, { nbdOwnerUid: NBD });
  ok('each request lands in one bucket', JSON.stringify(r.total) === JSON.stringify({ stored: 11, notLeads: 3, erased: 1, hasCustomer: 3, deleted: 2, matched: 1, unknown: 1 }), r.total);
  ok('the report prints numbers only', !/555|example|gone/.test(COUNT.report(r)));
  const src = require('fs').readFileSync(path.join(__dirname, '..', 'scripts', 'audit-orphaned-lead-requests.js'), 'utf8');
  ok('the count script has no write path', !/:commit|:batchWrite|PATCH|DELETE|firebase-admin/.test(src));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
