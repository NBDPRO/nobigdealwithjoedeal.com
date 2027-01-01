/**
 * tests/costs-never-reach-customers-2026-12-29.test.js
 *
 * What a job costs the company never reaches the customer. Every estimate,
 * customer, invoice and company record here carries its cost figures (material,
 * labor, markup, overhead, profit, margin, buy prices), each a number that
 * appears nowhere else. The real handlers and the real documents then run, and
 * neither one of those numbers nor a cost-named key may come out.
 *
 *   A. the portal and "See what's included" (portal.js), unsigned, signed, priced
 *      per square, saved lines only, and an older save whose rate was the cost
 *   B. the deal page, its add-on block and its answer (deal-choices.js)
 *   C. the e-sign lines and the signer's view (esign-envelope.js)
 *   D. invoice lines built from an estimate (invoice-from-estimate.js)
 *   E. the quote on screen and the server PDF's data (estimate-finalization.js,
 *      estimate-v2-ui.js)
 *   F. the crew sheet and the supplement packet PDFs (job-paper-pdf.js): not a cost, a homeowner's phone or an office note
 *   G. the check itself: it fails when a cost is let through
 *
 * A new customer page or document belongs in here too.
 * Nothing is sent: no network (global fetch throws).
 * Handler harness copied from tests/portal-signed-views-2026-11-14.test.js.
 *
 * Run: node tests/costs-never-reach-customers-2026-12-29.test.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const Module = require('module');
const { Writable, PassThrough } = require('stream');

const ROOT = path.join(__dirname, '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const fnPath = (rel) => path.join(FUNCTIONS, rel);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const tick = () => new Promise((r) => setImmediate(r));
async function flush(n) { for (let i = 0; i < (n || 20); i++) await tick(); }

// ── World + fake Firestore (equality where() honoured) ───────────────────
let W = null;
function resetWorld(docs) { W = { docs: Object.assign({}, docs || {}), objects: {}, pushes: [], spine: [], seq: 0, now: Date.now() }; }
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
  function query(name, filters) {
    const q = {
      where: (f, op, v) => query(name, filters.concat([[f, op, v]])),
      orderBy: () => q, limit: () => q, select: () => q,
      get: async () => {
        const docs = Object.keys(W.docs)
          .filter((k) => k.startsWith(name + '/') && k.slice(name.length + 1).indexOf('/') === -1)
          .filter((k) => filters.every(([f, op, v]) => op !== '==' || (W.docs[k] || {})[f] === v))
          .map(snap);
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
  'firebase-functions/v2/firestore': { onDocumentCreated: () => ({}), onDocumentWritten: () => ({}), onDocumentUpdated: () => ({}), onDocumentDeleted: () => ({}) },
  'firebase-functions/v2/scheduler': { onSchedule: () => ({}) },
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
let SPINE_ON = true;
const spineStub = {
  recordJobEvent: async (db, args) => { W.spine.push(args); return { moved: true, from: 'inspected', to: 'estimate_sent_cash', markerId: 'm' }; },
};
// The accept path's job-spine hand-off (a no-op here: the stage move is
// tested elsewhere). Set before deal-acceptance.js destructures it.
spineStub.spineAfterDealAccept = async () => ({ moved: false });
const FILE_STUBS = {
  [fnPath('integrations/upstash-ratelimit.js')]: limiter,
  [fnPath('rate-limit.js')]: Object.assign({ rateLimitIpKey: (ip) => ip }, limiter),
  [fnPath('push-functions.js')]: pushStub,
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException: () => {}, ensureInit: () => {}, installRejectionHook: () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG_STUBS, request)) return PKG_STUBS[request];
  if (request === './job-spine' && parent && parent.filename && parent.filename.startsWith(FUNCTIONS)) {
    if (SPINE_ON) return spineStub;
    const e = new Error("Cannot find module './job-spine'"); e.code = 'MODULE_NOT_FOUND'; throw e;
  }
  if (request.charAt(0) === '.') {
    let resolved = null;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch (_) { /* real load reports it */ }
    if (resolved && Object.prototype.hasOwnProperty.call(FILE_STUBS, resolved)) return FILE_STUBS[resolved];
  }
  return realLoad.apply(this, arguments);
};
global.fetch = async () => { throw new Error('no network in this suite'); };


async function call(handler, data, token) {
  try {
    const value = await handler({ auth: token ? { uid: token.uid, token } : null, data: data || {}, rawRequest: { ip: '203.0.113.9', headers: {} } });
    return { value };
  } catch (err) { return { err }; }
}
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
  r.bytes = () => Buffer.concat(chunks).toString('utf8');
  const realEnd = r.end.bind(r);
  r.end = (...a) => { try { realEnd(...a); } catch (_) { /* ended */ } return r; };
  return r;
}
function mkReq(o) {
  const h = Object.assign({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1' }, (o && o.headers) || {});
  return Object.assign({ method: 'POST', body: {}, path: '/', headers: h, ip: '203.0.113.9', get: (k) => h[String(k).toLowerCase()] }, o || {});
}

const PORTAL = require(fnPath('portal.js'));
const CHOICES = require(fnPath('deal-choices.js'));
const CER = require(fnPath('customer-estimate-rows.js'));
const INV = require(fnPath('invoice-from-estimate.js'));

// ── The cost figures. None of them is a price, a total or a quantity below. ──
const COST = {
  matTotal: 3187.43, labTotal: 1296.71, matUnit: 159.37, labUnit: 64.83, laborRate: 71.93,
  materialCost: 4273.19, laborCost: 1837.61, hardCost: 6110.87, overhead: 917.53, profit: 1364.29,
  margin: 5539.17, marginPct: 47.31, markupPct: 0.3719, buy: 88.47, lineCost: 213.79, basis: 6419.23, crewDay: 1187.59,
  jobCost: 7293.41, expense: 2748.13,
};
const KEY = /cost|margin|markup|overhead|profit|buyPrice|hardCost|internal(?!Notes?$)|crewPlan|floor(Per|Markup|Profit|Confirm)|commission/i;

/** Every way `v` could carry a cost: the dollars, with or without commas, as cents, or a key named for one. */
function leaks(v) {
  const text = typeof v === 'string' ? v : JSON.stringify(v === undefined ? null : v);
  const flat = text.replace(/(\d),(?=\d{3})/g, '$1');
  const out = [];
  Object.keys(COST).forEach((k) => {
    const n = COST[k];
    [String(n), n.toFixed(2), n >= 1 ? String(Math.round(n * 100)) : null, k === 'markupPct' ? '37.19' : null].filter(Boolean).forEach((s) => {
      if (new RegExp('(^|[^0-9.])' + s.replace('.', '\\.') + '(?![0-9])').test(flat)) out.push(k + '=' + s);
    });
  });
  (function walk(x, at) {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach((y, i) => walk(y, at + '[' + i + ']')); return; }
    Object.keys(x).forEach((k) => { if (KEY.test(k) && x[k] != null) out.push('key ' + at + '.' + k); walk(x[k], at + '.' + k); });
  })(typeof v === 'string' ? null : v, '');
  return Array.from(new Set(out));
}
const clean = (name, v) => { const l = leaks(v); ok(name, l.length === 0, l.slice(0, 6).join(', ')); };

// Rows as the builder saves them: the customer's price beside the cost it came from.
const row = (code, desc, qty, unit, price) => ({
  code, desc, qty: qty.toFixed(2) + unit, rate: '$' + (price / qty).toFixed(2), total: price, retailTotal: price, quantity: qty, unit, category: 'roofing',
  materialTotal: COST.matTotal, laborTotal: COST.labTotal, materialCostPerUnit: COST.matUnit, laborCostPerUnit: COST.labUnit, unitPrice: price / qty,
  buyPrice: COST.buy, unitCost: COST.matUnit, note: null, qtyOverride: null,
});
const ROWS = [row('RFG SHNG', 'Laminated shingles', 20, 'SQ', 11000), row('RFG TEAR', 'Tear-off, one layer', 20, 'SQ', 3000)];
const MONEY = {
  materialCost: COST.materialCost, laborCost: COST.laborCost, materialMarkupPct: COST.markupPct, retailBeforeOHP: 14000,
  overhead: COST.overhead, overheadPct: 0.1, profit: COST.profit, profitPct: 0.1, internalLineItemTotal: COST.basis,
  internal: { materialCost: COST.materialCost, laborCost: COST.laborCost, hardCost: COST.hardCost, margin: COST.margin, marginPct: COST.marginPct },
  lineCosts: [{ code: 'RFG SHNG', cost: COST.lineCost }], crewPlan: { kind: 'own', dayRate: COST.crewDay }, floorPerSq: COST.buy, floorConfirm: { margin: COST.marginPct },
  internalNotes: 'Paid ' + COST.expense.toFixed(2) + ' for the material', costBasis: COST.basis, margin: COST.margin,
};
const est = (over) => Object.assign({
  userId: 'u1', companyId: 'u1', leadId: 'lead-1', sharedWithHomeowner: true, builder: 'v2', method: 'line-item', priceMode: 'line-item', tier: 'better', mode: 'cash',
  name: 'Roof', addr: '1 Main St, Cincinnati, OH 45202', owner: 'Sam Smith', rows: ROWS, ohpInPrices: true, ohpInPricesAmount: 0,
  subtotal: 14000, tax: 0, taxRate: 0, grandTotal: 14000, total: 14000, createdAt: Timestamp.fromMillis(Date.now() - 86400000),
}, MONEY, over || {});
const PER_SQ = est({ priceMode: 'per-sq', method: 'per-sq', prices: { good: 13000, better: 14000, best: 17000 },
  tierRows: { good: { rows: ROWS, materialCost: COST.materialCost } } });
const TIERS_WITH_COSTS = est({ priceMode: 'per-sq', rows: ROWS, prices: { better: { total: 14000, cost: COST.hardCost, margin: COST.margin }, best: { total: 17000, cost: COST.hardCost } } });
const SIGNED = est({ signatureStatus: 'signed', signedPrice: { fields: Object.assign({ grandTotal: 14000, total: 14000, rows: ROWS, tier: 'better' }, MONEY), fingerprint: 'p1-x', totalCents: 1400000, source: 'contract_signed', sourceId: 'c1', from: 'estimate', at: Date.now() } });
const LINES_ONLY = est({ rows: undefined, lineItems: ROWS.map((r) => ({ description: r.desc, quantity: r.quantity, unit: r.unit, rate: r.unitPrice, total: r.total, materialTotal: r.materialTotal, laborTotal: r.laborTotal, cost: COST.lineCost })) });
// An older save: rate and total hold the cost, and the price is worked out from it.
const OLD = est({ rows: [{ code: 'RFG SHNG', desc: 'Laminated shingles', qty: '20.00SQ', rate: '$' + COST.matUnit, total: '$' + (COST.matTotal + COST.labTotal).toFixed(2), quantity: 20, unit: 'SQ', materialTotal: COST.matTotal, laborTotal: COST.labTotal, materialCostPerUnit: COST.matUnit, laborCostPerUnit: COST.labUnit }], ohpInPrices: undefined });

const TOKEN = 'PORTALTOKEN1234567890AB';
function world(e, more) {
  resetWorld(Object.assign({
    'leads/lead-1': { userId: 'u1', companyId: 'u1', firstName: 'Sam', lastName: 'Smith', address: '1 Main St, Cincinnati, OH 45202', stage: 'estimate_sent_cash', jobValue: 14000,
      jobCosts: { material: COST.jobCost, labor: COST.expense }, estimatedCost: COST.jobCost, profit: COST.profit, margin: COST.margin, commission: COST.expense },
    ['portal_tokens/' + TOKEN]: { leadId: 'lead-1', ownerUid: 'u1', companyId: 'u1', expiresAt: Timestamp.fromMillis(Date.now() + 86400000 * 30), uses: 0, maxUses: 100 },
    'users/u1': { displayName: 'Joe Deal' },
    'companyProfile/u1': { brand: { legalName: 'Acme Roofing LLC' }, crewDayRate: COST.crewDay, overheadPct: 0.1, marginTarget: COST.marginPct, materialMarkupPct: COST.markupPct },
    'estimates/e1': e,
    'invoices/i1': { userId: 'u1', companyId: 'u1', leadId: 'lead-1', status: 'sent', number: 'INV-1', total: 7000, balance: 7000, items: [{ description: 'Deposit', qty: 1, rate: 7000, total: 7000, cost: COST.lineCost }], cost: COST.jobCost, profit: COST.profit },
    'expenses/x1': { userId: 'u1', companyId: 'u1', leadId: 'lead-1', amount: COST.expense, vendor: 'Supply house' },
  }, more || {}));
}
async function post(fn, body) { const r = mkRes(); await fn(mkReq({ body }), r); await flush(); return r; }

(async () => {
  console.log('\nA. the portal and "See what\'s included"');
  for (const [name, e, stage] of [['an estimate priced by the line', est()], ['a signed estimate', SIGNED, 'contract_signed'], ['package prices', PER_SQ], ['packages that carry their own cost', TIERS_WITH_COSTS], ['saved lines only', LINES_ONLY], ['an older save whose rate was the cost', OLD]]) {
    world(e);
    if (stage) W.docs['leads/lead-1'].stage = stage;
    const card = await post(PORTAL.getHomeownerPortalView, { token: TOKEN });
    const page = await post(PORTAL.getEstimateForView, { token: TOKEN, estimateId: 'e1' });
    const shown = page.body && page.body.estimate;
    ok(name + ': both pages answer (gate)', card.statusCode === 200 && page.statusCode === 200 && !!shown && (shown.lines.length > 0 || !!shown.tiers), JSON.stringify([card.statusCode, page.statusCode, page.body]).slice(0, 300));
    clean(name + ': nothing on the portal', card.body);
    clean(name + ': nothing on the estimate page', page.body);
  }

  console.log('\nB. the deal page');
  {
    const e = est();
    const out = CHOICES.forLink({ choices: { addOns: [{ id: 'gutterguard', code: 'UPG GG', name: 'Gutter guards', unitCents: 1200, qty: 100, unit: 'LF', cost: COST.lineCost, buyPrice: COST.buy, margin: COST.margin }], colors: {} },
      est: e, lead: { address: '1 Main St, Cincinnati, OH 45202' }, leadId: 'lead-1', estimateId: 'e1', ownerUid: 'u1', deal: { leadId: 'lead-1', estimateId: 'e1' }, tierPrices: { better: 14000 } });
    clean('what is kept on the link for the page to use', out);
    const block = CHOICES.pageBlock({ v: 1, addOns: [{ id: 'a', name: 'Gutter guards', cents: 120000, detail: '', cost: COST.lineCost, buyPrice: COST.buy }], tiers: { better: { combos: { 1: { total: 1520000 } } } } });
    ok('the add-on block is written (gate)', /Gutter guards/.test(block));
    clean('the add-on block names the add-on and its price only', JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/g, '')));
  }

  console.log('\nC. e-sign');
  {
    const src = fs.readFileSync(fnPath('esign-envelope.js'), 'utf8');
    const cut = (name) => { const i = src.indexOf('function ' + name + '('); let d = 0, j = src.indexOf(') {', i) + 2; const s = j; do { if (src[j] === '{') d++; else if (src[j] === '}') d--; j++; } while (d && j < src.length); return i < 0 ? '' : src.slice(i, s) + src.slice(s, j); };
    const lines = new Function('require', cut('estimateLines') + '; return estimateLines;')(() => CER);
    [['by the line', est()], ['packages', PER_SQ], ['saved lines only', LINES_ONLY], ['an older save', OLD]].forEach(([n, e]) => clean('the contract\'s lines, ' + n, lines(e)));
    ok('they do print (gate)', lines(est()).length === 2);
  }

  console.log('\nD. invoice lines');
  [['by the line', est()], ['packages', PER_SQ], ['saved lines only', LINES_ONLY], ['an older save', OLD]].forEach(([n, e]) => {
    const items = INV.buildRowItems(e);
    clean('built from an estimate, ' + n, items);
    clean('the display lines and document lines, ' + n, [CER.buildDisplayRows(e), CER.buildDocLineItems(e)]);
  });
  ok('they do print (gate)', INV.buildRowItems(est()).length > 0 || (INV.buildRowItems(est()).items || []).length > 0);

  console.log('\nE. the quote');
  {
    const built = Object.assign(est(), {
      context: { rawSqft: 2000, adjustedSqft: 2300, sq: 20, waste: 1.15 },
      lines: ROWS.map((r) => ({ code: r.code, name: r.desc, category: r.category, quantity: r.quantity, qty: r.quantity, unit: r.unit, materialCostPerUnit: r.materialCostPerUnit, laborCostPerUnit: r.laborCostPerUnit, materialTotal: r.materialTotal, laborTotal: r.laborTotal, lineTotal: COST.matTotal + COST.labTotal, retailTotal: r.retailTotal, retailPerUnit: r.unitPrice, buyPrice: COST.buy })),
    });
    const win = { NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => ({}), _brand: () => ({}), _isNbdBrandProfile: () => true };
    win.window = win;
    const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
    ['customer-estimate-rows.js', 'estimate-scope-standard.js', 'estimate-finalization.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), ctx));
    const F = win.EstimateFinalization;
    const one = { customer: { name: 'Sam Smith', address: '1 Main St' }, estimate: { number: 'T-1', date: '2026-12-29' }, measurements: { rawSqft: 2000 } };
    const three = Object.assign({}, one, { tiers: { good: { total: 13000, internal: MONEY.internal }, better: { total: 14000, internal: MONEY.internal }, best: { total: 17000, internal: MONEY.internal } } });
    [['formatSingleQuote', one], ['formatRetailQuote', three], ['formatInsuranceScope', one]].forEach(([fn, meta]) => {
      ok(fn + ' is there (gate)', typeof F[fn] === 'function');
      if (typeof F[fn] !== 'function') return;
      const html = F[fn](built, meta).html;
      ok(fn + ' renders (gate)', /Sam Smith/.test(html));
      // The insurance scope has a Labor column on purpose: material carries the markup, labor prints as it is and earns
      // through overhead and profit (Jo, 2026-06-08). That one figure is allowed on that one page, and nothing else is.
      if (fn === 'formatInsuranceScope') { const l = leaks(html); ok(fn + ': its Labor column and no other cost', l.length === 1 && /^labUnit=/.test(l[0]) && /<th[^>]*>Labor<\/th>/.test(html), l.join(', ')); }
      else clean(fn + ': nothing on the page', html);
    });

    const w = {}; w.window = w;
    w.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
    w.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
    vm.runInNewContext(read('docs/pro/js/estimate-v2-ui.js'), {
      window: w, console: { log() {}, warn() {}, error() {} },
      document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
      Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
    }, { filename: 'estimate-v2-ui.js' });
    w.EstimateFinalization = F;
    [['single-quote', one], ['retail-quote', three], ['insurance-scope', one]].forEach(([f, meta]) => {
      const p = JSON.parse(JSON.stringify(w.EstimateV2UI._test.buildEstimatePayload(f, built, meta)));
      clean('the data the server PDF prints, ' + f, p);
    });
  }

  console.log('\nF. the crew sheet and the supplement packet');
  {
    const PAPER = require(fnPath('job-paper-pdf.js'));
    const PRIVATE = { phone: '(513) 555-0142', altPhone: '5135550143', email: 'sam@example.test', notes: 'OFFICE-ONLY note', internalNotes: 'OFFICE-ONLY note', claimNumber: 'CLM-9917', deductible: 1500, insCarrier: 'Example Mutual' };
    const typed = 'Back gate sticks. Call 513-555-0142. We paid ' + COST.expense + ' for it. Cost $' + COST.hardCost + '. Claim CLM-9917.';
    const signed = est({ signatureStatus: 'signed', addr: '1 Main St, Cincinnati, OH 45202', raw: 1739, pl: '6/12', internalNotes: 'OFFICE-ONLY note', claim: { number: 'CLM-9917', deductible: 1500 } });
    signed.signedPrice = { fields: Object.assign({ grandTotal: 14000, rows: ROWS.map((r) => Object.assign({}, r, { note: typed, cost: COST.lineCost })), tier: 'better', mode: 'cash' }, MONEY), totalCents: 1400000, at: Date.now() };
    const item = (over) => Object.assign({ code: 'RFG RIDG', name: 'Ridge cap', unit: 'LF', quantity: 40, materialCostPerUnit: COST.matUnit, laborCostPerUnit: COST.labUnit, lineTotal: COST.lineCost, buyPrice: COST.buy, margin: COST.margin, kind: 'missed', justification: 'Left off the first scope.', reason: 'Left off the first scope.', internalNotes: 'OFFICE-ONLY note', photos: [{ id: 'ph1', url: 'https://files.example/original.jpg?gps=39.1' }] }, over);
    const sup = { leadId: 'lead-1', parentEstimateId: 'e1', userId: 'u1', companyId: 'u1', version: 1, status: 'draft', reason: 'Ridge cap left off', opening: 'These lines cover the ridge cap.', createdAt: '2026-12-29T12:00:00Z', originalTotal: 14000, supplementOverhead: 100, supplementProfit: 100, supplementTotal: 12000,
      supplementMaterial: COST.materialCost, supplementLabor: COST.laborCost, settingsSnapshot: { materialMarkupPct: COST.markupPct }, addedItems: [item()],
      modifiedItems: [Object.assign(item({ originalQuantity: 10, newQuantity: 14, deltaQuantity: 4 }), { originalCode: 'RFG DRPE-AL', name: 'Drip edge', deltaMaterial: COST.matTotal, deltaLabor: COST.labTotal, deltaLineTotal: COST.lineCost })], internalNotes: 'OFFICE-ONLY note', costBasis: COST.basis };
    world(signed, { 'supplements/s1': sup, 'users/u1': { displayName: 'Rae Rep', email: 'sam@example.test', phone: '(513) 555-0142' }, 'leads/lead-1/storm_proofs/w1': Object.assign({ companyId: 'u1', userId: 'u1', provider: 'noaa', lat: 39.1, lng: -84.5, radiusMi: 3, daysBack: 365, hitCount: 2, verifiedAt: Date.UTC(2026, 11, 29), notes: 'OFFICE-ONLY note', strongestHit: { at: '2026-05-01T22:10:00Z', sizeInches: 1.25, lat: 39.12, lng: -84.5, source: 'Public', remark: 'OFFICE-ONLY note' } }, MONEY),
      'photos/ph1': { leadId: 'lead-1', companyId: 'u1', userId: 'u1', location: 'Ridge', description: 'OFFICE-ONLY note', capturedAt: Date.UTC(2026, 4, 2, 18), capturedAtSource: 'exif', originalSha256: 'a'.repeat(64), originalBytes: 9, storagePath: 'photos/u1/original.jpg', cost: COST.expense, geoLocation: { lat: 39.1, lng: -84.5 }, lat: 39.1, lng: -84.5, url: 'https://files.example/original.jpg?gps=39.1', urls: { full: 'https://b1.example/photos/u1/_variants/a_full.webp' } },
      'leads/lead-1/jobs/j1/orders/o1': { status: 'planned', total: COST.expense, notes: 'OFFICE-ONLY note', items: [{ name: 'Starter', qty: 4, unit: 'bundles', price: COST.buy, cost: COST.lineCost }] } });
    Object.assign(W.docs['leads/lead-1'], PRIVATE, { accessNotes: typed, crewSheet: { estimateId: 'e1', jobId: 'j1', work: 'Hand work', notes: typed, crewPay: COST.crewDay } });
    const ctx = { db: makeDb(), bucket: { name: 'b1.example' }, uid: 'u1', token: {}, companyId: 'u1', company: { footerName: 'Acme Roofing LLC', isNbd: false }, mayOpen: async (_d, _t, uid, l) => l.userId === uid, flagOn: async () => true, reencode: async () => Buffer.from(''), HttpsError };
    const crew = (await PAPER.prepare('crewSheet', { leadId: 'lead-1' }, ctx)).payload, packet = (await PAPER.prepare('supplement', { leadId: 'lead-1', supplementId: 's1' }, ctx)).payload;
    ok('both are written (gate)', crew.stages.length > 0 && crew.materials.length === 1 && packet.added.length === 1 && packet.adjusted.length === 1 && packet.photos.length === 1, JSON.stringify([crew.stages.length, crew.materials, packet.photos]));
    ok('the new parts are on the packet too: photo log, storm record, opening words', packet.photoLog.rows.length === 1 && packet.photoLog.rows[0].place === 'Ridge' && !!packet.storm && packet.storm.facts.length > 4 && packet.letter.includes('These lines cover the ridge cap.'), JSON.stringify([packet.photoLog, packet.storm]));
    clean('the crew sheet', crew);
    clean('the supplement packet', packet);
    ok('neither holds an office note, a phone, an email or a photo\'s place or file', !/OFFICE-ONLY|555-?014|555014|sam@|gps|39\.1|original\.jpg/.test(JSON.stringify([crew, packet])));
    ok('the crew sheet holds no price, claim number, carrier or deductible either', !/\$|CLM-9917|Example Mutual|deductible|14,?000/i.test(JSON.stringify(crew)) && /Back gate sticks\./.test(JSON.stringify(crew)), JSON.stringify(crew).slice(0, 300));
  }

  {
    // The supplement writer (supplement-writer.js): what goes to the model, and what comes back to the browser.
    const W2 = require(fnPath('supplement-writer.js'))._test; let asked = null;
    const line = (over) => Object.assign({ name: 'Ridge cap', unit: 'LF', quantity: 40, kind: 'missed', justification: 'Every hip has it. We paid $' + COST.lineCost + ' for it. Call 513-555-0142.', photoIds: ['ph1'], materialCostPerUnit: COST.matUnit, laborCostPerUnit: COST.labUnit, lineTotal: COST.lineCost, buyPrice: COST.buy, margin: COST.margin }, over);
    const out = await W2.draft({ leadId: 'lead-1', estimateId: 'e1', reason: 'Ridge cap left off', lines: [line()] }, { db: makeDb(), auth: { uid: 'u1', token: {} }, apiKey: 'k', mayOpen: async (_d, _t, uid, l) => l.userId === uid, flagOn: async () => true, aiOff: async () => false, HttpsError, log: { info() {}, warn() {} },
      ask: async (o) => { asked = o; return { text: JSON.stringify({ opening: '', lines: [{ line: 1, text: 'The ridge takes 40 LF of cap. Our cost is ' + COST.lineCost + '.' }] }) }; } });
    const sent = JSON.stringify([asked.system, asked.messages]);
    ok('the writer is asked with the line and its photo place (gate)', /Every hip has it\./.test(sent) && /40 LF/.test(sent) && /showing: Ridge/.test(sent), sent.slice(-500));
    clean('what the supplement writer sends the model', { sent });
    clean('what the supplement writer sends back', out);
    ok('the model is not told a name, address, phone, claim number or carrier', !/Sam |Main St|555-?014|sam@|CLM-9917|Example Mutual|OFFICE-ONLY|39\.1/.test(sent));
  }

  console.log('\nG. the check itself');
  ok('a cost as dollars, with a comma, as cents, and as a key are each caught',
    [{ a: 3187.43 }, { a: '$3,187.43' }, { a: 318743 }, { laborCost: 1 }].every((x) => leaks(x).length > 0) && leaks({ grandTotal: 14000, lines: [{ name: 'Tear-off', lineTotal: 3000 }] }).length === 0);
  ok('the raw estimate itself fails it', leaks(est()).length > 20, String(leaks(est()).length));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
