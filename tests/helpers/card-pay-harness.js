/**
 * tests/helpers/card-pay-harness.js — runs functions/card-pay.js's real endpoints with
 * a fake Firestore, a fake Stripe and CHARGING_LIVE forced on or off (J-034).
 * load({ live, flag, docs, cards }) → { call(name, body), stripe, db }
 *   docs:  { 'path/to/doc': data }   cards: { pm_id: { funding } }
 */
'use strict';
const Module = require('module');
const path = require('path');

const FN = path.join(__dirname, '..', '..', 'functions');

function fakeDb(docs) {
  const store = new Map(Object.entries(docs || {}));
  const snap = (p) => ({ exists: store.has(p), id: p.split('/').pop(), data: () => (store.has(p) ? JSON.parse(JSON.stringify(store.get(p))) : undefined) });
  const field = (o, f) => f.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  function query(col, filters, lim) {
    return {
      where: (f, op, v) => query(col, filters.concat([[f, op, v]]), lim),
      limit: (n) => query(col, filters, n),
      get: async () => {
        const out = [];
        for (const [p, d] of store) {
          const parts = p.split('/');
          if (parts.slice(0, -1).join('/') !== col) continue;
          const okAll = filters.every(([f, op, v]) => {
            const x = field(d, f);
            if (op === '==') return x === v;
            if (op === 'in') return v.indexOf(x) !== -1;
            if (op === 'array-contains') return Array.isArray(x) && x.indexOf(v) !== -1;
            return false;
          });
          if (okAll) out.push(snap(p));
        }
        const docsOut = out.slice(0, lim || out.length);
        return { empty: docsOut.length === 0, docs: docsOut };
      },
    };
  }
  const coll = (col) => Object.assign(query(col, [], 0), { doc: (id) => docRef(col + '/' + id) });
  function docRef(p) { return { get: async () => snap(p), collection: (c) => coll(p + '/' + c) }; }
  return { doc: docRef, collection: coll, _store: store };
}

function fakeStripe(cards) {
  const intents = new Map();
  let n = 0;
  const calls = [];
  const merge = (pi, upd) => {
    if (upd.amount != null) pi.amount = upd.amount;
    if (upd.payment_method) pi.payment_method = upd.payment_method;
    if (upd.metadata) pi.metadata = Object.assign({}, pi.metadata, upd.metadata);
    if (upd.amount_details && upd.amount_details.surcharge) {
      const s = Object.assign({}, pi.amount_details.surcharge, upd.amount_details.surcharge);
      const c = cards[pi.payment_method];
      if (pi.payment_method) { s.status = c && c.funding === 'credit' ? 'available' : 'unavailable'; s.maximum_amount = Math.floor(pi.amount * 0.03); }
      pi.amount_details = { surcharge: s };
    }
  };
  return {
    calls, intents,
    paymentIntents: {
      create: async (p, o) => {
        calls.push(['create', p, o]);
        const key = o && o.idempotencyKey;
        for (const pi of intents.values()) if (pi._key === key) return JSON.parse(JSON.stringify(pi));
        const pi = { id: 'pi_test' + (++n) + 'abcdefgh', _key: key, amount: p.amount, status: 'requires_payment_method', metadata: p.metadata, amount_details: { surcharge: {} }, client_secret: 'pi_secret_xyz' };
        intents.set(pi.id, pi);
        return JSON.parse(JSON.stringify(pi));
      },
      retrieve: async (id, p, o) => { calls.push(['retrieve', id, o]); return JSON.parse(JSON.stringify(intents.get(id))); },
      update: async (id, upd, o) => {
        calls.push(['update', id, upd, o]);
        const pi = intents.get(id); merge(pi, upd);
        if (pi.payment_method && pi.status === 'requires_payment_method') pi.status = 'requires_confirmation';
        return JSON.parse(JSON.stringify(pi));
      },
      confirm: async (id, p, o) => { calls.push(['confirm', id, p, o]); const pi = intents.get(id); pi.status = 'succeeded'; pi.amount_received = pi.amount; return JSON.parse(JSON.stringify(pi)); },
    },
    paymentMethods: { retrieve: async (id) => (cards[id] ? { id, type: 'card', card: { funding: cards[id].funding } } : null) },
  };
}

let CURRENT = null;
let HOOKED = false;
function installHook() {
  if (HOOKED) return;
  HOOKED = true;
  const origLoad = Module._load;
  const target = path.join(FN, 'card-pay.js');
  const logicPath = path.join(FN, 'card-pay-logic.js');
  Module._load = function (req, parent) {
    const mine = parent && (parent.filename === target || parent.filename === logicPath);
    if (mine && CURRENT && Object.prototype.hasOwnProperty.call(CURRENT.stubs, req)) return CURRENT.stubs[req];
    if (mine && req === './doc-evidence') {
      const DE = origLoad.apply(this, arguments);
      const flag = CURRENT.opts.flag !== false;
      return Object.assign({}, DE, { flagForUid: async () => flag });
    }
    return origLoad.apply(this, arguments);
  };
}

function load(o) {
  const opts = o || {};
  const db = fakeDb(opts.docs);
  const stripe = fakeStripe(opts.cards || {});
  const realCardFee = require(path.join(FN, 'card-fee.js'));
  const fakeCardFee = Object.assign({}, realCardFee, { CHARGING_LIVE: !!opts.live });
  const stubs = {
    'firebase-admin/firestore': { getFirestore: () => { if (!opts.live) throw new Error('Firestore read while switched off'); return db; } },
    'stripe': function Stripe() { return stripe; },
    './integrations/upstash-ratelimit': { httpRateLimit: async () => true },
    './integrations/_shared': { secretValue: () => 'sk_test_' + 'fake' },
    './card-fee': fakeCardFee,
  };
  // The hook stays installed (card-pay.js requires stripe and integrations/_shared lazily, inside
  // handlers); it only ever answers for card-pay.js / card-pay-logic.js, with the latest load's stubs.
  CURRENT = { stubs, opts };
  installHook();
  const target = path.join(FN, 'card-pay.js');
  const logicPath = path.join(FN, 'card-pay-logic.js');
  delete require.cache[target];
  delete require.cache[logicPath];
  const mod = require(target);
  async function call(name, body) {
    const res = { h: {}, statusCode: 200, body: null, setHeader(k, v) { this.h[k] = v; }, getHeader(k) { return this.h[k]; }, removeHeader() {},
      status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; }, on() {} };
    const req = { method: 'POST', headers: { origin: 'https://nobigdealwithjoedeal.com' }, body: body || {}, get(h) { return this.headers[h.toLowerCase()]; }, on() {} };
    await mod[name](req, res);
    await new Promise((r) => setTimeout(r, 5));
    return res;
  }
  return { call, stripe, db };
}

module.exports = { load };
