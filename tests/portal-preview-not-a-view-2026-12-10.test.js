/**
 * tests/portal-preview-not-a-view-2026-12-10.test.js
 *
 * A rep previewing a homeowner's portal link is not the homeowner viewing it.
 * Field test (Jo, iPhone, 2026-12-10): the rep previewed a customer's portal and
 * the app counted it as the customer opening the page and fired its own
 * "viewing your ..." alerts.
 *
 * Every case drives the REAL handlers (functions/portal.js, customer-audit.js,
 * deal-acceptance.js, portal-after-signing.js) over a fake Firestore, and the REAL
 * client code (portal-link-helpers.js, customer-portal.js, dashboard-api.js's
 * minter, buying-intent-strike.js). No regex on source text.
 *
 * The contract:
 *   - createPortalToken({ purpose: 'preview' }) stamps portal_tokens.purpose =
 *     'preview' and a 1-2 day life; anything else mints the ordinary 30-day token.
 *   - opening a preview token (getHomeownerPortalView, getEstimateForView,
 *     recordCustomerEvent) writes NO lead / estimate / audit / metric / alert.
 *   - it still SPENDS the replay budget (portal_tokens.uses / maxUses) exactly as
 *     an ordinary open does, so a preview link cannot be replayed forever.
 *   - an ordinary token on the same lead still records the view and alerts.
 *   - a preview token is never handed to a homeowner as "your portal link", and
 *     the two reads that look for a link to reuse see past a lead's preview docs
 *     (one is left per Preview tap and nothing deletes them).
 *   - a preview never carries the live single-use e-sign link: esign.html marks
 *     the envelope 'viewed' (with the opener's IP) the moment it loads.
 *   - only the rep's Preview affordances ask for a preview token; share, copy,
 *     text and email links stay ordinary (tracked).
 *
 * Run: node tests/portal-preview-not-a-view-2026-12-10.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { Writable, PassThrough } = require('stream');

const ROOT = path.join(__dirname, '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const fnPath = (rel) => path.join(FUNCTIONS, rel);

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const tick = () => new Promise((r) => setImmediate(r));
async function flush(n) { for (let i = 0; i < (n || 20); i++) await tick(); }

// -- fake Firestore (equality where) ----------------------------------------
let W = null;
function resetWorld(docs) { W = { docs: Object.assign({}, docs || {}), objects: {}, pushes: [], seq: 0, now: Date.now() }; }
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const Timestamp = {
  fromMillis: (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000), _ts: true }),
  fromDate: (d) => Timestamp.fromMillis(d.getTime()),
  now: () => Timestamp.fromMillis(Date.now()),
};
const FieldValue = {
  serverTimestamp: () => Timestamp.fromMillis(W.now),
  increment: (n) => ({ __inc: n }),
  arrayUnion: (...a) => ({ __union: a }),
  delete: () => ({ __del: true }),
};
function applyPatch(prev, v) {
  const out = Object.assign({}, prev || {});
  Object.keys(v).forEach((k) => {
    const x = v[k];
    if (x && typeof x === 'object' && '__inc' in x) out[k] = (Number(out[k]) || 0) + x.__inc;
    else if (x && typeof x === 'object' && x.__del) delete out[k];
    else out[k] = x;
  });
  return out;
}
function makeDb() {
  function snap(p) {
    const d = W.docs[p];
    return { exists: d != null, id: p.split('/').pop(), ref: docRef(p), data: () => (d == null ? undefined : Object.assign({}, d)) };
  }
  function docRef(p) {
    return {
      id: p.split('/').pop(), path: p,
      get: async () => snap(p),
      set: async (v, o) => { W.docs[p] = (o && o.merge) ? applyPatch(W.docs[p], v) : applyPatch({}, v); },
      create: async (v) => { if (W.docs[p]) { const e = new Error('already exists'); e.code = 6; throw e; } W.docs[p] = applyPatch({}, v); },
      update: async (v) => {
        if (W.docs[p] == null) { const e = new Error('NOT_FOUND: ' + p); e.code = 5; throw e; }
        W.docs[p] = applyPatch(W.docs[p], v);
      },
      delete: async () => { delete W.docs[p]; },
      collection: (n) => coll(p + '/' + n),
    };
  }
  function query(name, filters, lim) {
    const q = {
      where: (f, op, v) => query(name, filters.concat([[f, op, v]]), lim),
      orderBy: () => q, select: () => q,
      // Only the portal_tokens reads are window-limited here: Firestore's default order is by
      // document id, so a short window can be all one kind of doc. Every other limited read in
      // these handlers is small and is ordered in memory by the handler, so it stays whole.
      limit: (n) => query(name, filters, name === 'portal_tokens' ? n : undefined),
      get: async () => {
        let keys = Object.keys(W.docs)
          .filter((k) => k.startsWith(name + '/') && k.slice(name.length + 1).indexOf('/') === -1)
          .filter((k) => filters.every(([f, op, v]) => op !== '==' || (W.docs[k] || {})[f] === v));
        if (lim != null) keys = keys.sort().slice(0, lim);
        const docs = keys.map(snap);
        return { empty: !docs.length, size: docs.length, docs, forEach: (cb) => docs.forEach(cb) };
      },
    };
    return q;
  }
  function coll(name) {
    return Object.assign(query(name, []), {
      id: name.split('/').pop(), path: name,
      doc: (id) => docRef(name + '/' + (id || ('auto' + (++W.seq)))),
      add: async (v) => { const id = 'auto' + (++W.seq); W.docs[name + '/' + id] = applyPatch({}, v); return docRef(name + '/' + id); },
    });
  }
  return {
    doc: docRef, collection: coll,
    batch: () => {
      const ops = [];
      const b = {
        set: (r, v, o) => { ops.push(() => r.set(v, o)); return b; },
        update: (r, v) => { ops.push(() => r.update(v)); return b; },
        delete: (r) => { ops.push(() => r.delete()); return b; },
        commit: async () => { for (const op of ops) await op(); },
      };
      return b;
    },
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get: (r) => r.get(),
        set: (r, v, o) => { writes.push(() => r.set(v, o)); return tx; },
        create: (r, v) => { writes.push(() => r.create(v)); return tx; },
        update: (r, v) => { writes.push(() => r.update(v)); return tx; },
        delete: (r) => { writes.push(() => r.delete()); return tx; },
      };
      const out = await fn(tx);
      for (const w of writes) await w();
      return out;
    },
  };
}
const DB = makeDb();

const bucket = {
  name: 'demo-bucket',
  file: (p) => ({
    name: p,
    getMetadata: async () => { const o = W.objects[p]; if (!o) { const e = new Error('No such object'); e.code = 404; throw e; } return [Object.assign({ size: String(o.body.length) }, o.meta)]; },
    download: async () => { const o = W.objects[p]; if (!o) { const e = new Error('No such object'); e.code = 404; throw e; } return [Buffer.from(o.body)]; },
    createReadStream: () => { const s = new PassThrough(); const o = W.objects[p]; setImmediate(() => s.end(Buffer.from(o ? o.body : ''))); return s; },
    getSignedUrl: async () => ['https://storage.example.invalid/signed'],
  }),
};

const logger = { info() {}, warn() {}, error() {}, debug() {}, log() {} };
const httpsStub = {
  onCall: (o, h) => (typeof o === 'function' ? o : h),
  onRequest: (o, h) => (typeof o === 'function' ? o : h),
  HttpsError,
};
const secret = (n) => ({ name: n, value: () => '' });
const vendorSpy = (name) => new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : vendorSpy(name + '.' + String(k))),
  apply: () => { throw new Error('vendor ' + name + ' must not be called'); },
  construct: () => vendorSpy(name),
});
const PKG_STUBS = {
  'firebase-functions/v2/https': httpsStub,
  'firebase-functions/v2': { logger, https: httpsStub },
  'firebase-functions': { logger, https: httpsStub, config: () => ({}) },
  'firebase-functions/params': { defineSecret: secret, defineString: secret, defineInt: (n) => ({ name: n, value: () => 0 }), defineBoolean: (n) => ({ name: n, value: () => false }) },
  'firebase-functions/v2/firestore': { onDocumentCreated: (p, h) => h, onDocumentWritten: () => ({}), onDocumentUpdated: () => ({}), onDocumentDeleted: () => ({}) },
  'firebase-functions/v2/scheduler': { onSchedule: () => ({}) },
  './messaging-controls': require(path.join(ROOT, 'tests/lib/messaging-controls-stub')),
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp, FieldPath: { documentId: () => '__name__' } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  'firebase-admin/auth': { getAuth: () => ({}) },
  'firebase-admin/messaging': { getMessaging: () => vendorSpy('messaging') },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}], getApp: () => ({}) },
  'firebase-admin': { initializeApp: () => ({}), apps: [{}], firestore: Object.assign(() => DB, { FieldValue, Timestamp }) },
  stripe: vendorSpy('stripe'), twilio: vendorSpy('twilio'), resend: { Resend: vendorSpy('resend') },
};
const limiter = {
  enforceRateLimit: async () => ({ count: 1 }),
  httpRateLimit: async () => true,
  clientIp: () => '203.0.113.9', hashKey: (k) => String(k), provider: 'firestore', _upstashConfigured: false,
};
const pushStub = { sendCustomNotification: async (uid, title, body, data) => { W.pushes.push({ uid, title, body, data }); return { sent: 1 }; } };
const FILE_STUBS = {
  [fnPath('integrations/upstash-ratelimit.js')]: limiter,
  [fnPath('rate-limit.js')]: Object.assign({ rateLimitIpKey: (ip) => ip }, limiter),
  [fnPath('push-functions.js')]: pushStub,
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException: () => {}, ensureInit: () => {}, installRejectionHook: () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG_STUBS, request)) return PKG_STUBS[request];
  if (request.charAt(0) === '.') {
    let resolved = null;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch (_) { /* the real load reports it */ }
    if (resolved && Object.prototype.hasOwnProperty.call(FILE_STUBS, resolved)) return FILE_STUBS[resolved];
  }
  return realLoad.apply(this, arguments);
};
global.fetch = async () => { throw new Error('no network in this suite'); };

const PORTAL = require(fnPath('portal.js'));
const AUDIT = require(fnPath('customer-audit.js'));
const DEAL = require(fnPath('deal-acceptance.js'));
const PAS = require(fnPath('portal-after-signing.js'));
const ADMIN = require(fnPath('handlers/admin.js'));
const STRIKE = require(path.join(ROOT, 'docs/pro/js/buying-intent-strike.js'));

function mkRes() {
  const chunks = [];
  const r = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); } });
  r.statusCode = 200; r.headers = {}; r.body = undefined;
  r.set = (k, v) => { r.headers[k] = v; return r; };
  r.setHeader = r.set;
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.destroy = () => r;
  const realEnd = r.end.bind(r);
  r.end = (...a) => { try { realEnd(...a); } catch (_) { /* ended */ } return r; };
  return r;
}
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
function mkReq(o) {
  const h = Object.assign({ 'user-agent': UA }, (o && o.headers) || {});
  return Object.assign({ method: 'POST', body: {}, path: '/', headers: h, ip: '203.0.113.9', get: (k) => h[String(k).toLowerCase()] }, o || {});
}
async function post(handler, body, extra) { const res = mkRes(); await handler(mkReq(Object.assign({ body }, extra || {})), res); await flush(); return res; }

const DAY = 86400000;
const REP = 'u1';
const LEAD = 'lead-1';
const PREVIEW = 'REPPREVIEWTOKEN0000000AB';   // minted by the rep's Preview button
const CUSTOMER = 'CUSTOMERTOKEN00000000ABC';   // the link sent to the homeowner
const tokDoc = (extra) => Object.assign({ leadId: LEAD, ownerUid: REP, companyId: REP, mintedBy: REP, expiresAt: Timestamp.fromMillis(Date.now() + DAY), uses: 0, maxUses: 100 }, extra || {});
const world = (tokens) => resetWorld(Object.assign({
  [`leads/${LEAD}`]: {
    userId: REP, companyId: REP, firstName: 'Tess', lastName: 'Harlow', phone: '5555550142', stage: 'estimate_sent_cash',
    // "something has been sent to this homeowner": opens the alert gate
    lastSharedAt: Timestamp.fromMillis(Date.now() - 3 * DAY), sharedDocId: 'doc-1',
  },
  'users/u1': { displayName: 'Jo' },
  'estimates/est-1': { leadId: LEAD, userId: REP, companyId: REP, sentAt: Timestamp.fromMillis(Date.now() - DAY), createdAt: Timestamp.fromMillis(Date.now() - 2 * DAY), grandTotal: 18400, total: 18400, tier: 'better' },
  'estimates/est-2': { leadId: LEAD, userId: REP, companyId: REP, sharedWithHomeowner: true, createdAt: Timestamp.fromMillis(Date.now() - 3 * DAY), grandTotal: 21000, total: 21000, tier: 'best' },
}, tokens || {
  [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview' }),
  [`portal_tokens/${CUSTOMER}`]: tokDoc({ expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY) }),
}));
const docsUnder = (prefix) => Object.keys(W.docs).filter((k) => k.startsWith(prefix));
const notes = () => docsUnder('notifications/').map((k) => Object.assign({ _id: k.slice('notifications/'.length) }, W.docs[k]));
const leadStamps = () => { const l = W.docs[`leads/${LEAD}`]; return { lastPortalOpenAt: l.lastPortalOpenAt, lastViewedAt: l.lastViewedAt, lastViewedVia: l.lastViewedVia, lastViewAlertAt: l.lastViewAlertAt }; };
const noStamps = (s) => !s.lastPortalOpenAt && !s.lastViewedAt && !s.lastViewedVia && !s.lastViewAlertAt;
const callCreate = (data, who) => PORTAL.createPortalToken({ auth: { uid: (who || REP), token: { companyId: (who || REP) } }, data, rawRequest: { ip: '203.0.113.9', headers: {} } });

(async () => {
  // ========================================================================
  console.log('\n1. createPortalToken: the rep\'s Preview mints a preview-purpose token');
  // ========================================================================
  world({});
  let out = await callCreate({ leadId: LEAD, purpose: 'preview', ttlDays: 1 });
  let doc = W.docs[`portal_tokens/${out.token}`];
  ok('purpose "preview" is stored on the token', doc && doc.purpose === 'preview', JSON.stringify(doc));
  ok('...it lives one day, not the 30 an ordinary link gets', doc && Math.abs(doc.expiresAt.toMillis() - Date.now() - DAY) < 60000, doc && String((doc.expiresAt.toMillis() - Date.now()) / DAY));
  out = await callCreate({ leadId: LEAD, purpose: 'preview', ttlDays: 30 });
  doc = W.docs[`portal_tokens/${out.token}`];
  ok('a preview token asked for 30 days is still one day (a rep-only affordance has no reason to outlive it)', doc.purpose === 'preview' && Math.abs(doc.expiresAt.toMillis() - Date.now() - DAY) < 60000);
  out = await callCreate({ leadId: LEAD, ttlDays: 30 });
  doc = W.docs[`portal_tokens/${out.token}`];
  ok('no purpose: the ordinary link, 30 days, no purpose field (every share path stays tracked)', doc && doc.purpose === undefined && Math.round((doc.expiresAt.toMillis() - Date.now()) / DAY) === 30, JSON.stringify(doc));
  out = await callCreate({ leadId: LEAD, ttlDays: 30, purpose: 'anything-else' });
  doc = W.docs[`portal_tokens/${out.token}`];
  ok('an unknown purpose is not a preview token', doc && doc.purpose === undefined);
  out = await callCreate({ leadId: LEAD, purpose: 'preview', ttlDays: 1 });
  doc = W.docs[`portal_tokens/${out.token}`];
  ok('a preview token carries the same tenant keys and use budget as any other (replay cap intact)', doc.ownerUid === REP && doc.companyId === REP && doc.mintedBy === REP && doc.uses === 0 && doc.maxUses === 100);
  let refused = null;
  try { await callCreate({ leadId: LEAD, purpose: 'preview', ttlDays: 1 }, 'other-rep'); } catch (e) { refused = e; }
  ok('another rep still cannot mint (preview or not) on a lead that is not theirs', refused && refused.code === 'permission-denied', refused && refused.code);
  // Only the exact string 'preview' is the opt-out of tracking, whatever else a client sends.
  const hostile = [['"Preview"', 'Preview'], ['" preview"', ' preview'], ['"preview "', 'preview '], ['"preview" + NUL', 'preview\u0000'], ['"PREVIEW"', 'PREVIEW'],
    ['["preview"]', ['preview']], ['an object whose toString() is "preview"', { toString: () => 'preview' }], ['true', true], ['1', 1]];
  for (const [label, p] of hostile) {
    let m = null; try { m = await callCreate({ leadId: LEAD, ttlDays: 30, purpose: p }); } catch (_) { m = null; }
    doc = m && W.docs[`portal_tokens/${m.token}`];
    ok('purpose ' + label + ' is not a preview token: refused, or an ordinary tracked 30-day link', !m || (doc && doc.purpose === undefined && Math.round((doc.expiresAt.toMillis() - Date.now()) / DAY) === 30), JSON.stringify(doc));
  }
  for (const t of [90, -5, 0, NaN, '30', undefined, null]) {
    let m = null; try { m = await callCreate({ leadId: LEAD, purpose: 'preview', ttlDays: t }); } catch (_) { m = null; }
    doc = m && W.docs[`portal_tokens/${m.token}`];
    ok('a preview token asked for ttlDays ' + String(t) + ' is one day', doc && doc.purpose === 'preview' && Math.abs(doc.expiresAt.toMillis() - Date.now() - DAY) < 60000, JSON.stringify(doc));
  }

  // ========================================================================
  console.log('\n2. getHomeownerPortalView: opening a preview token records no customer view');
  // ========================================================================
  world();
  let r = await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: false });
  let tok = W.docs[`portal_tokens/${PREVIEW}`];
  ok('the preview still renders the full homeowner view (200)', r.statusCode === 200 && r.body && r.body.estimate, r.statusCode + ' ' + JSON.stringify(r.body).slice(0, 80));
  ok('no lead.lastPortalOpenAt / lastViewedAt / lastViewedVia / lastViewAlertAt', noStamps(leadStamps()), JSON.stringify(leadStamps()));
  ok('no estimate_viewed notification and no push to the rep', notes().length === 0 && W.pushes.length === 0, JSON.stringify(notes()) + ' pushes=' + W.pushes.length);
  ok('the open still spends one use of the replay budget', tok.uses === 1 && !!tok.lastOpenAt && !!tok.lastSeenAt, JSON.stringify(tok));
  // control: the SAME lead, the homeowner's own token
  world();
  r = await post(PORTAL.getHomeownerPortalView, { token: CUSTOMER, poll: false });
  ok('CONTROL: the homeowner\'s ordinary token on the same lead stamps the lead', r.statusCode === 200 && !!leadStamps().lastPortalOpenAt && leadStamps().lastViewedVia === 'portal');
  ok('CONTROL: ...and raises the one estimate_viewed alert + push', notes().length === 1 && notes()[0].type === 'estimate_viewed' && W.pushes.length === 1);
  // the replay budget binds a preview token exactly as it binds any other
  world({ [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', uses: 99 }) });
  r = await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: false });
  const r2 = await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: false });
  ok('replay cap: the 100th open of a preview token is served, the 101st is refused (429), as for an ordinary token',
    r.statusCode === 200 && W.docs[`portal_tokens/${PREVIEW}`].uses === 100 && r2.statusCode === 429, r.statusCode + '/' + r2.statusCode);
  ok('...and neither recorded a customer view', noStamps(leadStamps()) && notes().length === 0);
  // polls: still free inside the session, still no stamps
  world();
  await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: false });
  W.now += 30000;
  r = await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: true });
  ok('a poll inside the preview session is free and writes no stamp', r.statusCode === 200 && W.docs[`portal_tokens/${PREVIEW}`].uses === 1 && noStamps(leadStamps()));

  // ========================================================================
  console.log('\n3. getEstimateForView: the "See what\'s included" tab opened from a preview');
  // ========================================================================
  world();
  r = await post(PORTAL.getEstimateForView, { token: PREVIEW, estimateId: 'est-1' });
  let est = W.docs['estimates/est-1'];
  ok('the scope page still renders for the preview (200 + estimate)', r.statusCode === 200 && r.body && r.body.estimate);
  ok('estimate.viewedAt / lastViewedAt / viewCount / lastViewedVia are NOT stamped', !est.viewedAt && !est.lastViewedAt && !est.viewCount && !est.lastViewedVia, JSON.stringify(Object.keys(est)));
  ok('no "Homeowner viewed estimate" activity row on the lead', docsUnder(`leads/${LEAD}/activity/`).length === 0);
  world();
  r = await post(PORTAL.getEstimateForView, { token: CUSTOMER, estimateId: 'est-1' });
  est = W.docs['estimates/est-1'];
  ok('CONTROL: the homeowner\'s token stamps viewedAt + viewCount and writes the activity row', r.statusCode === 200 && !!est.viewedAt && est.viewCount === 1 && docsUnder(`leads/${LEAD}/activity/`).length === 1);

  // ========================================================================
  console.log('\n4. recordCustomerEvent: the audit trail and metrics');
  // ========================================================================
  world();
  const evs = [];
  // Every event the endpoint accepts, taken from its own allowlists so a new type cannot slip past.
  const everyEvent = [...AUDIT._test.ALLOWED_TYPES].map((type) => ({ type, resourceId: 'r1' }))
    .concat([{ type: 'm_open' }], [...AUDIT._test.METRIC_ACTIONS].map((kind) => ({ type: 'm_action', kind })));
  for (const b of everyEvent) {
    evs.push((await post(AUDIT.recordCustomerEvent, Object.assign({ token: PREVIEW }, b))).statusCode);
  }
  ok('a preview token\'s events (all ' + everyEvent.length + ' kinds the endpoint accepts) are taken quietly (204) so the page behaves the same', evs.length === everyEvent.length && evs.every((s) => s === 204), evs.join());
  ok('...but nothing is written: no customerAuditEvents row, no portal_metrics counter', docsUnder('customerAuditEvents/').length === 0 && docsUnder('portal_metrics/').length === 0);
  r = await post(AUDIT.recordCustomerEvent, { token: PREVIEW, type: 'bogus' });
  ok('a malformed event is still a 400 (validation runs before the preview check)', r.statusCode === 400);
  resetWorld({ [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', expiresAt: Timestamp.fromMillis(Date.now() - 1000) }) });
  r = await post(AUDIT.recordCustomerEvent, { token: PREVIEW, type: 'portal_open' });
  ok('an expired preview token is still 410 (the link checks run first)', r.statusCode === 410);
  resetWorld({ [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', uses: 100 }) });
  r = await post(AUDIT.recordCustomerEvent, { token: PREVIEW, type: 'portal_open' });
  ok('...and a preview token past its use budget is 410 too', r.statusCode === 410);
  world();
  await post(AUDIT.recordCustomerEvent, { token: CUSTOMER, type: 'portal_open' });
  await post(AUDIT.recordCustomerEvent, { token: CUSTOMER, type: 'm_open' });
  ok('CONTROL: the homeowner\'s token still writes the audit row and the day counter', docsUnder('customerAuditEvents/').length === 1 && docsUnder('portal_metrics/').length === 1);

  // ========================================================================
  console.log('\n5. what the rep\'s own phone would have struck on, after a full preview');
  // ========================================================================
  world();
  await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: false });
  await post(PORTAL.getEstimateForView, { token: PREVIEW, estimateId: 'est-1' });
  await post(AUDIT.recordCustomerEvent, { token: PREVIEW, type: 'estimate_view', resourceId: 'est-1' });
  const leadsNow = [Object.assign({ id: LEAD }, W.docs[`leads/${LEAD}`])];
  const estsNow = ['est-1', 'est-2'].map((id) => Object.assign({ id }, W.docs['estimates/' + id]));
  // The readers skip a stamp that is not strictly in the past, and the fake's server timestamps are the
  // world's own "now": read a second later so a genuinely fresh view could never hide in the same millisecond.
  const later = Date.now() + 1000;
  ok('buying-intent-strike detectFreshViews (estimate.viewedAt / lead.lastPortalOpenAt) finds nothing', STRIKE.detectFreshViews(estsNow, leadsNow, later).length === 0);
  ok('...and pickFreshViewNotifs (the notifications feed) finds nothing', STRIKE.pickFreshViewNotifs(notes(), later).length === 0 && !W.docs[`notifications/fv_${REP}_${LEAD}`]);
  world();
  await post(PORTAL.getHomeownerPortalView, { token: CUSTOMER, poll: false });
  await post(PORTAL.getEstimateForView, { token: CUSTOMER, estimateId: 'est-1' });
  ok('CONTROL: after the homeowner\'s own open the same readers do find the view (so the empty result above is not blindness)',
    STRIKE.detectFreshViews(['est-1', 'est-2'].map((id) => Object.assign({ id }, W.docs['estimates/' + id])), [Object.assign({ id: LEAD }, W.docs[`leads/${LEAD}`])], later).length >= 1
    && STRIKE.pickFreshViewNotifs(notes(), later).length >= 1);

  // ========================================================================
  console.log('\n6. a preview token is never offered to the homeowner as "your portal link"');
  // ========================================================================
  const now = Date.now();
  const rows = [
    { id: 'PREVIEWLONGLIVED000000AA', leadId: LEAD, ownerUid: REP, purpose: 'preview', expiresAtMs: now + 40 * DAY, uses: 0, maxUses: 100 },
    { id: 'CUSTOMERLINK0000000000AA', leadId: LEAD, ownerUid: REP, expiresAtMs: now + 10 * DAY, uses: 1, maxUses: 100 },
  ];
  ok('portalUrlFor skips the preview token even when it outlives the ordinary one', PAS.portalUrlFor(rows, LEAD, REP, now) === 'https://nobigdealwithjoedeal.com/pro/portal.html?token=CUSTOMERLINK0000000000AA');
  ok('...and with only a preview token on file there is no link to hand out', PAS.portalUrlFor(rows.slice(0, 1), LEAD, REP, now) === null);
  // the real deal-room refusal page builds those rows from Firestore
  const dealWorld = (tokens) => {
    resetWorld(Object.assign({
      'leads/lead-1': { userId: REP, companyId: REP, firstName: 'Sam', lastName: 'Smith', stage: 'final_payment' },
      'estimates/est-1': { userId: REP, companyId: REP, leadId: LEAD, grandTotal: 13675, subtotal: 13675, tax: 0, signatureStatus: 'signed', signatureProvider: 'nbd-esign' },
      'deal_accept_tokens/DEALTOKEN1234567890ABCD': { dealId: 'deal-123456', leadId: LEAD, ownerUid: REP, companyId: REP, status: 'pending', htmlPath: 'deal_rooms/u1/deal-123456.html', estimateId: 'est-1', expiresAt: Timestamp.fromMillis(Date.now() + DAY) },
      'deal_rooms/deal-123456': { userId: REP, companyId: REP, leadId: LEAD, estimateId: 'est-1', status: 'viewed', customerName: 'Sam Smith', viewCount: 1 },
    }, tokens));
    W.objects['deal_rooms/u1/deal-123456.html'] = { meta: { contentType: 'text/html' }, body: '<html><head></head><body>deal</body></html>' };
  };
  const openDeal = async () => { const res = mkRes(); await DEAL.getDealRoom(mkReq({ method: 'GET', path: '/deal/DEALTOKEN1234567890ABCD' }), res); await flush(); return String(res.body); };
  dealWorld({ [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', expiresAt: Timestamp.fromMillis(Date.now() + 40 * DAY) }) });
  let page = await openDeal();
  ok('already-signed deal page: a lone live preview token is NOT linked to the homeowner', !/portal\.html\?token=/.test(page) && /Your rep can send you a link/.test(page), page.slice(-300));
  dealWorld({ [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', expiresAt: Timestamp.fromMillis(Date.now() + 40 * DAY) }), [`portal_tokens/${CUSTOMER}`]: tokDoc({ expiresAt: Timestamp.fromMillis(Date.now() + 10 * DAY) }) });
  page = await openDeal();
  ok('...with an ordinary token also on file, that one is linked', page.indexOf('portal.html?token=' + CUSTOMER) > 0 && page.indexOf(PREVIEW) === -1, page.slice(-300));
  // Every Preview tap leaves a doc, nothing deletes them, and both reuse reads are unindexed equality reads in
  // document-id order: a short window can be all previews and hide the homeowner's real link.
  const LIVE = 'ZZZZZZZZORDINARYTOKEN000AA';   // sorts after every preview id: the unlucky draw
  const crowd = (n) => {
    const t = {};
    for (let i = 0; i < n; i++) t[`portal_tokens/AAAAAAAA${1000 + i}PREVIEWTOKEN`] = tokDoc({ purpose: 'preview', expiresAt: Timestamp.fromMillis(Date.now() + 20 * 3600e3) });
    t[`portal_tokens/${LIVE}`] = tokDoc({ expiresAt: Timestamp.fromMillis(Date.now() + 25 * DAY) });
    return t;
  };
  dealWorld(crowd(30));
  page = await openDeal();
  ok('already-signed deal page: 30 preview docs ahead of the live link in id order do not hide it', page.indexOf('portal.html?token=' + LIVE) > 0, page.slice(-300));
  // the key-moment emails' own reuse read (portal-moments.js portalLinkFor, not exported: compile the file with one extra export)
  const pmPath = fnPath('portal-moments.js');
  const pmMod = new Module(pmPath, module); pmMod.filename = pmPath; pmMod.paths = Module._nodeModulePaths(path.dirname(pmPath));
  pmMod._compile(fs.readFileSync(pmPath, 'utf8') + '\nmodule.exports.__portalLinkFor = portalLinkFor;\n', pmPath);
  const portalLinkFor = pmMod.exports.__portalLinkFor;
  const momentLead = { userId: REP, companyId: REP };
  resetWorld(Object.assign({ [`leads/${LEAD}`]: momentLead }, crowd(30)));
  let docsBefore = docsUnder('portal_tokens/').length;
  let momentUrl = await portalLinkFor(DB, LEAD, momentLead);
  ok('moment email link: 30 preview docs ahead of the live link do not hide it (it is reused, nothing is minted)', /token=ZZZZZZZZORDINARYTOKEN000AA$/.test(momentUrl) && docsUnder('portal_tokens/').length === docsBefore, momentUrl);
  resetWorld({ [`leads/${LEAD}`]: momentLead, [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', expiresAt: Timestamp.fromMillis(Date.now() + 40 * DAY) }) });
  momentUrl = await portalLinkFor(DB, LEAD, momentLead);
  const mintedNow = docsUnder('portal_tokens/').filter((k) => k !== `portal_tokens/${PREVIEW}`);
  const mintedDoc = mintedNow.length === 1 ? W.docs[mintedNow[0]] : null;
  ok('moment email link: a lone live preview token is never reused; a fresh ORDINARY 30-day token is minted for the homeowner',
    mintedNow.length === 1 && momentUrl.indexOf(PREVIEW) === -1 && momentUrl.endsWith('token=' + mintedNow[0].slice('portal_tokens/'.length)) && mintedDoc.purpose === undefined && Math.round((mintedDoc.expiresAt.toMillis() - Date.now()) / DAY) === 30, momentUrl);

  // ========================================================================
  console.log('\n7. client: only the rep\'s Preview asks for a preview token');
  // ========================================================================
  const nullEl = () => {
    const p = new Proxy(function () {}, {
      get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === 'style' || k === 'dataset' ? {} : p),
      apply: () => p, set: () => true, construct: () => p,
    });
    return p;
  };
  function loadHelpers(extra) {
    const calls = [];
    const win = Object.assign({
      showToast() {}, _leads: [{ id: 'L1', firstName: 'Sam' }], navigator: { clipboard: { writeText: async () => {} } },
      document: { createElement: nullEl, getElementById: () => null, body: { appendChild() {}, removeChild() {} }, addEventListener() {}, removeEventListener() {}, execCommand: () => true },
      location: { origin: 'https://example.test' }, setTimeout: () => 0, clearTimeout() {}, addEventListener() {}, removeEventListener() {},
      open() {}, console,
      _mintPortalUrl: async (id, purpose) => { calls.push({ id, purpose }); return 'https://example.test/pro/portal.html?token=T' + calls.length; },
    }, extra);
    win.window = win;
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/portal-link-helpers.js'), 'utf8'), vm.createContext(win));
    return { win, calls };
  }
  let h = loadHelpers();
  await h.win.PortalLinkHelpers.previewForLead('L1');
  ok('previewForLead asks the page\'s minter for a PREVIEW token', h.calls.length === 1 && h.calls[0].purpose === 'preview', JSON.stringify(h.calls));
  h = loadHelpers();
  await h.win.PortalLinkHelpers.copyForLead('L1');
  await h.win.PortalLinkHelpers.resolveUrl('L1');
  ok('copyForLead / resolveUrl (the share paths) ask for an ordinary token', h.calls.length === 2 && h.calls.every((c) => !c.purpose), JSON.stringify(h.calls));
  h = loadHelpers();
  await h.win.PortalLinkHelpers.smsForLead({ id: 'L1', firstName: 'Sam', phone: '5555550100' });
  const smsCalls = h.calls.slice();
  h = loadHelpers();
  await h.win.PortalLinkHelpers.emailForLead({ id: 'L1', firstName: 'Sam', email: 'sam@example.test' });
  ok('smsForLead and emailForLead (the text / email a link to the homeowner paths) each mint one ORDINARY token',
    smsCalls.length === 1 && !smsCalls[0].purpose && h.calls.length === 1 && !h.calls[0].purpose, JSON.stringify([smsCalls, h.calls]));
  h = loadHelpers({ CustomerPortal: { mintUrl: async (id, purpose) => { h.calls.push({ id, purpose, via: 'CustomerPortal' }); return 'https://example.test/pro/portal.html?token=CP'; } } });
  await h.win.PortalLinkHelpers.previewForLead('L1');
  ok('on customer.html the page\'s own minter (CustomerPortal.mintUrl) receives the same preview request', h.calls.length === 1 && h.calls[0].via === 'CustomerPortal' && h.calls[0].purpose === 'preview', JSON.stringify(h.calls));

  // the two page minters, against a fake callable
  const IMPORT = "import('/assets/vendor/firebase/10.12.2/firebase-functions.js')";
  function fnSrc(rel, start, end) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
    const a = src.indexOf(start); const b = src.indexOf(end, a);
    return a >= 0 && b > a ? src.slice(a, b) : null;
  }
  function fakeCallable(sent) {
    return Promise.resolve({ getFunctions: () => ({}), httpsCallable: (fns, name) => async (data) => { sent.push({ name, data }); return { data: { token: 'MINTEDTOKEN123' } }; } });
  }
  const dashSrc = fnSrc('docs/pro/js/dashboard-api.js', 'window._mintPortalUrl = async function', '\n};\n');
  ok('found dashboard-api.js _mintPortalUrl and its dynamic import', !!dashSrc && dashSrc.split(IMPORT).length === 2);
  if (dashSrc) {
    const sent = [];
    const ctx = vm.createContext({ window: {}, location: { origin: 'https://example.test' }, __imp: () => fakeCallable(sent) });
    vm.runInContext(dashSrc.replace(IMPORT, '__imp()') + '\n};', ctx);
    const mint = ctx.window._mintPortalUrl;
    await mint('L1');
    await mint('L1', 'preview');
    ok('dashboard minter: no purpose -> createPortalToken {leadId, ttlDays: 30}, nothing marked', sent[0] && sent[0].name === 'createPortalToken' && sent[0].data.leadId === 'L1' && sent[0].data.ttlDays === 30 && !sent[0].data.purpose, JSON.stringify(sent[0]));
    ok('dashboard minter: \'preview\' -> createPortalToken with purpose "preview"', sent[1] && sent[1].data.purpose === 'preview', JSON.stringify(sent[1]));
  }
  const cpSrc = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-portal.js'), 'utf8');
  ok('found customer-portal.js and its dynamic import', cpSrc.split(IMPORT).length === 2);
  {
    const sent = [], opened = [];
    const ctx = vm.createContext({ window: { open: (u, t, f) => opened.push([u, t, f]), _user: { uid: REP }, _leads: [] }, location: { origin: 'https://example.test' }, console, __imp: () => fakeCallable(sent) });
    vm.runInContext(cpSrc.replace(IMPORT, '__imp()'), ctx);
    const CP = ctx.window.CustomerPortal;
    await CP.mintUrl('L1');
    await CP.preview('L1');
    ok('customer-portal minter: no purpose -> an ordinary token', sent[0] && sent[0].data.ttlDays === 30 && !sent[0].data.purpose, JSON.stringify(sent[0]));
    ok('the eye button (CustomerPortal.preview) mints a PREVIEW token and opens it tagged ?preview=1', sent[1] && sent[1].data.purpose === 'preview' && opened.length === 1 && /[?&]preview=1/.test(opened[0][0]) && /token=MINTEDTOKEN123/.test(opened[0][0]), JSON.stringify([sent[1], opened]));
    // every other path here that mints a link for the homeowner stays an ordinary, tracked token
    ctx.window._leads.push({ id: 'L1', firstName: 'Sam', lastName: 'Harlow', phone: '5555550100', email: 'sam@example.test' });
    ctx.window.location = {};
    sent.length = 0;
    await CP.generate('L1'); await CP.shareSMS('L1'); await CP.shareEmail('L1');
    ok('CustomerPortal generate / shareSMS / shareEmail each mint one ORDINARY token', sent.length === 3 && sent.every((s) => s.name === 'createPortalToken' && !s.data.purpose), JSON.stringify(sent));
  }
  // ...and nothing else on the client asks a minter for a preview token (a share button that did would hand the homeowner a
  // one-day link that records no view). Every docs/pro page and script is scanned for the call shapes that carry a purpose.
  const walkFiles = (dir, acc) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walkFiles(p, acc); else if (/\.(js|html)$/.test(e.name)) acc.push(p); } return acc; };
  const askers = walkFiles(path.join(ROOT, 'docs/pro'), [])
    .filter((p) => /\b(?:_mintPortalUrl|mintTokenUrl|mintUrl|resolveUrl)\s*\([^()]*,\s*['"]preview['"]/.test(fs.readFileSync(p, 'utf8')))
    .map((p) => path.relative(ROOT, p).split(path.sep).join('/')).sort();
  ok('the only client code that asks a minter for a preview token is the two Preview affordances (portal-link-helpers.js, customer-portal.js)',
    JSON.stringify(askers) === JSON.stringify(['docs/pro/js/customer-portal.js', 'docs/pro/js/portal-link-helpers.js']), JSON.stringify(askers));
  // photo-review.html keeps its own copy of the page minter; it must forward the purpose like dashboard-api.js's does.
  const prSrc = fnSrc('docs/pro/js/pages/photo-review.js', 'window._mintPortalUrl = async function', '\n};\n');
  ok('found photo-review.js _mintPortalUrl', !!prSrc);
  if (prSrc) {
    const sent = [];
    const ctx = vm.createContext({ window: {}, location: { origin: 'https://example.test' }, fns: {}, httpsCallable: (fns, name) => async (data) => { sent.push({ name, data }); return { data: { token: 'MINTEDTOKEN123' } }; } });
    vm.runInContext(prSrc + '\n};', ctx);
    await ctx.window._mintPortalUrl('L1');
    await ctx.window._mintPortalUrl('L1', 'preview');
    ok('photo-review minter: no purpose -> an ordinary token; \'preview\' -> a preview token (it no longer drops the purpose)', sent.length === 2 && !sent[0].data.purpose && sent[1].data.purpose === 'preview' && sent[0].data.ttlDays === 30, JSON.stringify(sent));
  }

  // ========================================================================
  console.log('\n8. the live e-sign link: the homeowner is handed it, a preview is not');
  // ========================================================================
  // esign.html marks the envelope 'viewed' (status, viewedAt, the opener's IP in the audit trail, and the estimate's
  // signatureStatus) the moment it loads, and the signing certificate prints that as the signer's first view. A rep's tap
  // on "Review & sign" inside their own preview would write that evidence, so the preview never carries the link.
  const ENVELOPE = 'env123456', SIGN_TOKEN = 'ESIGNTOKEN000000000AB';
  const signWorld = () => {
    world();
    W.docs[`esign_envelopes/${ENVELOPE}`] = { ownerUid: REP, leadId: LEAD, estimateId: 'est-1', status: 'sent', title: 'Contract', signers: [{ id: 'signer', name: 'Tess', email: 'tess@example.test', status: 'pending' }], fields: [], pages: [] };
    W.docs[`esign_tokens/${SIGN_TOKEN}`] = { envelopeId: ENVELOPE, ownerUid: REP, leadId: LEAD, signerId: 'signer', status: 'pending', expiresAt: Timestamp.fromMillis(Date.now() + 5 * DAY) };
    Object.assign(W.docs['estimates/est-1'], { signatureProvider: 'nbd-esign', signatureEnvelopeId: ENVELOPE, signatureStatus: 'sent' });
  };
  signWorld();
  r = await post(PORTAL.getHomeownerPortalView, { token: CUSTOMER, poll: false });
  const liveLink = 'https://nobigdealwithjoedeal.com/pro/esign.html?t=' + SIGN_TOKEN;
  ok('CONTROL: the homeowner\'s token is handed the live single-use signing link', r.statusCode === 200 && r.body.estimate && r.body.estimate.signUrl === liveLink, JSON.stringify(r.body && r.body.estimate && r.body.estimate.signUrl));
  signWorld();
  r = await post(PORTAL.getHomeownerPortalView, { token: PREVIEW, poll: false });
  ok('a rep\'s preview of the same estimate is handed no signing link anywhere in the view', r.statusCode === 200 && r.body.estimate && !r.body.estimate.signUrl && JSON.stringify(r.body).indexOf('esign.html') === -1 && JSON.stringify(r.body).indexOf(SIGN_TOKEN) === -1, JSON.stringify(r.body && r.body.estimate && r.body.estimate.signUrl));
  ok('...the page still shows that a signature is awaited (its card falls back to "Check your email")', r.body.estimate.signatureStatus === 'sent', JSON.stringify(r.body.estimate && r.body.estimate.signatureStatus));
  ok('...and nothing about the envelope changed', W.docs[`esign_envelopes/${ENVELOPE}`].status === 'sent' && !W.docs[`esign_envelopes/${ENVELOPE}`].viewedAt && W.docs[`esign_tokens/${SIGN_TOKEN}`].status === 'pending');

  // ========================================================================
  console.log('\n9. what else counts a homeowner: the read receipt on the rep\'s messages, and the admin "homeowner opens" tile');
  // ========================================================================
  // getPortalMessages stamps readByRecipient on the rep's unread messages ("the homeowner is now seeing them"), and the
  // preview page loads that same thread on mount. The rep is not the homeowner.
  const MSG = `leads/${LEAD}/portal_messages/m1`;
  const unreadRepMsg = () => ({ source: 'rep', text: 'We can start Monday.', readByRecipient: false, createdAt: Timestamp.fromMillis(Date.now() - 3600e3) });
  world(); W.docs[MSG] = unreadRepMsg();
  r = await post(PORTAL.getPortalMessages, { token: PREVIEW });
  ok('a preview still lists the thread (200, one message)', r.statusCode === 200 && r.body && r.body.messages.length === 1, String(r.statusCode));
  ok('...and does not mark the rep\'s own message "read by the homeowner"', W.docs[MSG].readByRecipient === false, JSON.stringify(W.docs[MSG]));
  world(); W.docs[MSG] = unreadRepMsg();
  r = await post(PORTAL.getPortalMessages, { token: CUSTOMER });
  ok('CONTROL: the homeowner\'s own token does stamp the read receipt', r.statusCode === 200 && W.docs[MSG].readByRecipient === true, JSON.stringify(W.docs[MSG]));
  // The Team Manager tile: "N homeowner opens" is the sum of portal_tokens.uses over the month's links.
  const asAdmin = () => ADMIN.getAdminAnalytics({ auth: { uid: 'admin-1', token: { role: 'admin' } }, data: {} });
  const mintedAt = Timestamp.fromMillis(Date.now() - DAY);
  const homeownerLink = tokDoc({ uses: 2, mintedAt, expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY) });
  world({ [`portal_tokens/${CUSTOMER}`]: homeownerLink });
  let stats = await asAdmin();
  ok('CONTROL: one homeowner link opened twice reads 1 link, 2 opens', stats.portal.linksMinted30d === 1 && stats.portal.portalViews30d === 2, JSON.stringify(stats.portal));
  world({ [`portal_tokens/${CUSTOMER}`]: homeownerLink, [`portal_tokens/${PREVIEW}`]: tokDoc({ purpose: 'preview', uses: 4, mintedAt }) });
  stats = await asAdmin();
  ok('a rep\'s own Preview doc and its 4 opens are neither a link sent nor homeowner opens: the tile still reads 1 link, 2 opens', stats.portal.linksMinted30d === 1 && stats.portal.portalViews30d === 2, JSON.stringify(stats.portal));

  // ========================================================================
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
