/**
 * tests/measure-plan-gate-2026-12-20.test.js — who may order a roof measure.
 *
 * WHY THIS EXISTS
 * ───────────────
 * requestMeasurement orders on NBD's own Instant Roofer account (and NBD's
 * Solar key). Until 2026-12-20 the only checks were "not a viewer" and 20
 * orders an hour per person, so any member of ANY company, free plan
 * included, could bill NBD's account (Board J-011 flag, closed as J-036).
 * The callable now runs the AI gate's plan rule (functions/ai-gate.js
 * aiEntitlement) before the lead read and any vendor call:
 *   - another company with no subscription, a free plan, a cancelled plan,
 *     or an unconfirmed email → refused, nothing ordered;
 *   - a failed plan read → refused (fail closed);
 *   - a trial (Stripe 'trialing', or an access-code plan inside its
 *     trialEndsAt) → refused too (Joe, 2026-12-20);
 *   - a paid company (active), NBD's own tenant and the
 *     platform admin → past the gate.
 * "Past the gate" is observed with a too-short address: the first check
 * after the gate answers invalid-argument, so the vendor is never reached.
 *
 * Run: node tests/measure-plan-gate-2026-12-20.test.js   (needs functions/ deps)
 */
'use strict';

const path = require('path');
const Module = require('module');

const FUNCTIONS = path.join(__dirname, '..', 'functions');
const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n' + t); }

// A tiny Firestore: doc(path).get() reads `docs`; a path in `broken` throws.
function fakeDb(docs, broken) {
  const reads = [];
  return {
    reads,
    doc(p) {
      return {
        async get() {
          reads.push(p);
          if (broken && broken.indexOf(p) !== -1) throw new Error('read failed');
          const d = docs[p];
          return { exists: d !== undefined, data: () => d };
        }
      };
    },
    collection(n) { throw new Error('no collection access expected before the gate passes: ' + n); }
  };
}

(async () => {
  const origLoad = Module._load;
  let handler = null;
  let db = fakeDb({});
  const vendorCalls = [];
  class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
  Module._load = function (request) {
    if (request === 'firebase-functions/v2/https') {
      return {
        // The measurement callable is the one that binds the Instant Roofer key
        // (handlers/geocode.js, loaded first, has its own onCall).
        onCall: (o, h) => { if (o && Array.isArray(o.secrets) && o.secrets.some((x) => x && x.name === 'INSTANTROOFER_API_KEY') && h) handler = { opts: o, fn: h }; return { __handler: h }; },
        onRequest: () => ({}), HttpsError
      };
    }
    if (request === 'firebase-admin/firestore') {
      return {
        getFirestore: () => db,
        Timestamp: { fromMillis: (ms) => ({ toMillis: () => ms }), now: () => ({ toMillis: () => Date.now() }) },
        FieldValue: { serverTimestamp: () => ({ __fv: 'ts' }), increment: (n) => ({ __fv: 'inc', n }) }
      };
    }
    if (request === './upstash-ratelimit') return { enforceRateLimit: async () => ({ count: 1 }) };
    return origLoad.apply(this, arguments);
  };
  const origFetch = global.fetch;
  global.fetch = async (url) => { vendorCalls.push(String(url)); throw new Error('no vendor call expected'); };
  const measPath = require.resolve(path.join(FUNCTIONS, 'integrations', 'measurement.js'));
  const saved = require.cache[measPath];
  delete require.cache[measPath];
  delete process.env.NBD_OWNER_UID;

  const call = async (auth, data, docs, broken) => {
    db = fakeDb(docs || {}, broken);
    try { return { res: await handler.fn({ auth, data }), db }; } catch (e) { return { err: e, db }; }
  };
  const caller = (uid, claims) => ({ uid, token: Object.assign({ email_verified: true }, claims || {}) });
  // Too short for the address check that runs right after the gate.
  const SHORT = { address: 'abc' };
  const passedGate = (o) => !!(o.err && o.err.code === 'invalid-argument');
  const refused = (o, code) => !!(o.err && o.err.code === (code || 'permission-denied'));

  try {
    require(measPath);
    section('requestMeasurement — plan gate before any order');
    ok('callable captured', !!handler);

    let o = await call(caller('rep1', { companyId: 'coFree' }), SHORT, {});
    ok('another company with no subscription → refused, nothing ordered', refused(o) && vendorCalls.length === 0, o.err && o.err.code);
    ok('...with the measure wording (owner can upgrade)', o.err && /Roof measurements are part of the paid NBD Pro plans/.test(o.err.message), o.err && o.err.message);
    ok('...billing is keyed to the company, not the rep', o.db.reads.indexOf('subscriptions/coFree') !== -1, JSON.stringify(o.db.reads));
    ok('...and the lead is never read', !o.db.reads.some((p) => p.startsWith('leads/')));

    o = await call(caller('rep1', { companyId: 'coFree' }), { address: '123 Main St, Cincinnati OH', leadId: 'lead-1' },
      { 'subscriptions/coFree': { plan: 'free', status: 'active' }, 'leads/lead-1': { companyId: 'coFree' } });
    ok('free plan → refused before the lead read', refused(o) && !o.db.reads.some((p) => p.startsWith('leads/')));

    o = await call(caller('rep1', { companyId: 'coGone' }), SHORT, { 'subscriptions/coGone': { plan: 'growth', status: 'canceled' } });
    ok('cancelled paid plan → refused', refused(o));

    o = await call(caller('own1', { companyId: 'coPaid', email_verified: false }), SHORT, { 'subscriptions/coPaid': { plan: 'growth', status: 'active' } });
    ok('paid company, unconfirmed email → refused with the confirm-email line', refused(o) && /Confirm your email/.test(o.err.message), o.err && o.err.message);

    o = await call(caller('rep2', { companyId: 'coPaid' }), SHORT, {}, ['subscriptions/coPaid']);
    ok('plan read fails → unavailable (fail closed)', refused(o, 'unavailable'), o.err && o.err.code);

    o = await call(caller('rep2', { companyId: 'coPaid' }), SHORT, { 'subscriptions/coPaid': { plan: 'growth', status: 'active' } });
    ok('paid company (active) → past the gate', passedGate(o), o.err && o.err.code + ' ' + o.err.message);
    o = await call(caller('rep2', { companyId: 'coTrial' }), SHORT, { 'subscriptions/coTrial': { plan: 'team', status: 'trialing' } });
    ok('paid plan on a Stripe trial → refused with the trial line (Joe, 2026-12-20)', refused(o) && /not part of the free trial/.test(o.err.message), o.err && o.err.code + ' ' + o.err.message);
    const ts = (ms) => ({ toMillis: () => ms });
    o = await call(caller('rep2', { companyId: 'coCode' }), SHORT, { 'subscriptions/coCode': { plan: 'growth', status: 'active', source: 'access_code', trialEndsAt: ts(Date.now() + 86400000) } });
    ok('access-code plan inside its trial → refused', refused(o) && /free trial/.test(o.err.message), o.err && o.err.code);
    o = await call(caller('rep2', { companyId: 'coComp' }), SHORT, { 'subscriptions/coComp': { plan: 'growth', status: 'active', source: 'access_code' } });
    ok('access-code plan with no trial end (a full grant) → past the gate', passedGate(o), o.err && o.err.code);
    o = await call(caller('rep2', { companyId: 'coLapsed' }), SHORT, { 'subscriptions/coLapsed': { plan: 'growth', status: 'active', source: 'access_code', trialEndsAt: ts(Date.now() - 86400000) } });
    ok('access-code trial that has ended (reads as free) → refused as no plan', refused(o) && /paid NBD Pro plans/.test(o.err.message), o.err && o.err.message);

    o = await call(caller(NBD_UID, { companyId: NBD_UID }), SHORT, { ['subscriptions/' + NBD_UID]: { plan: 'growth', status: 'trialing' } });
    ok('NBD\'s own tenant is never held by the trial rule', passedGate(o), o.err && o.err.code);
    o = await call(caller(NBD_UID, { companyId: NBD_UID }), SHORT, {});
    ok('NBD\'s own tenant with no subscription doc → past the gate', passedGate(o), o.err && o.err.code);
    o = await call(caller('nbdRep', { companyId: NBD_UID }), SHORT, {}, ['subscriptions/' + NBD_UID]);
    ok('an NBD rep while the plan read fails → still past the gate (NBD never locks itself out)', passedGate(o), o.err && o.err.code);
    o = await call(caller('ops', { role: 'admin' }), SHORT, {});
    ok('platform admin → past the gate', passedGate(o), o.err && o.err.code);

    o = await call(caller('v1', { companyId: 'coPaid', role: 'viewer' }), SHORT, { 'subscriptions/coPaid': { plan: 'growth', status: 'active' } });
    ok('a viewer is still refused first (read-only), on a paid plan too', refused(o) && o.db.reads.length === 0, JSON.stringify(o.db.reads));

    ok('no vendor call was made in any case', vendorCalls.length === 0, vendorCalls.join(', '));
  } catch (e) {
    ok('suite ran', false, e && e.stack);
  } finally {
    Module._load = origLoad;
    global.fetch = origFetch;
    if (saved) require.cache[measPath] = saved; else delete require.cache[measPath];
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})();
