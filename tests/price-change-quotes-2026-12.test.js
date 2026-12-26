/**
 * tests/price-change-quotes-2026-12.test.js
 *
 * Joe, 2026-12-25: "when he approves a new price, his quotes use it". An approved
 * supplier price also goes onto the estimate codes linked to that product
 * (catalogCosts.xactCosts.<code>.materialCost), which is what new quotes price from.
 *
 *   - the rules: the taxed price in the estimate's own unit, by the ratio a person
 *     saved; no ratio, no price; a code another product has is refused
 *   - the store: all lines or none, material only (labor stays), a code with no cost
 *     yet gets one, a cost approved earlier can be put to quotes by itself, one undo
 *     per code, a cost edited since is never overwritten by an undo
 *   - the quotes: with the real builder and templates, a new quote moves and every
 *     saved or signed estimate keeps its total, also after it is reopened and edited
 *   - the screen: what is ticked, what a big change does, no figure without a ratio
 *
 * Every price is synthetic (a multiple of 1111), the supplier is fictional and every
 * SKU starts TEST-. tests/price-fixture-privacy.test.js scans this file.
 *
 * Run: node tests/price-change-quotes-2026-12.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', f), 'utf8');
const L = require(path.join(ROOT, 'functions', 'price-logic.js'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const DAY = 86400000, NOW = Date.now();
const TAX = 780;                                  // 7.8% as basis points: a setting, not a price
const CM = 66660000;                              // the offer's price per catalog unit, before tax
const TAXED = L.applyTaxMicros(CM, TAX);
const TO = L.microsToCents(TAXED);
const PER_LF = L.microsToCents(TAXED / 25);       // derived: one bundle is 25 LF
const HDZ = 'RFG 240-GAF-HDZ', RIDGE = 'RFG RIDG-ARC', HIP = 'RFG HIPC';

const PACK = { purchaseUnit: 'BDL', catalogUnit: 'SQ', num: 1, den: 3, status: 'known', basis: 'owner_entered', verified: true };
const point = { obsId: 'o_1', kind: 'paid', catalogMicros: CM, taxIncluded: false, observedAtMs: NOW - 3 * DAY, validThroughMs: null, compare: true, attested: true };
const ROW = { obsId: 'o_1', kind: 'paid', attested: true, priceType: 'net', delivered: null, compare: true, flags: [], voided: false, priceMicros: 22220000, per: 1, statedUnit: 'BDL', catalogMicros: CM, taxIncluded: false, observedAtMs: NOW - 3 * DAY, validThroughMs: null };
const offerFor = (productId, unit) => ({ id: 'off_1', supplierId: 'other_testco', sku: 'TEST-0001', title: 'TEST item', productId, tiers: ['good'], pack: Object.assign({}, PACK, { catalogUnit: unit }), active: true, latest: { best: point, bestComparable: point } });
const BOOK = { costs: { shingle_001: { cost: { good: 55.55 }, labor: { perUnit: 33.33 } }, flash_007: { cost: { good: 55.55 } } }, xactCosts: { [HDZ]: { materialCost: 88.88, laborCost: 44.44, note: 'kept' }, 'RFG IWS': { materialCost: 11.11, laborCost: 22.22 } } };
const RATIO = { id: 'flash_007', codeRatios: { [RIDGE]: { num: 25, den: 1 } } };

console.log('\nThe rules');
{
  const base = { product: { id: 'shingle_001', unit: 'SQ', pricing: {} }, offer: offerFor('shingle_001', 'SQ'), row: ROW, book: BOOK, taxBps: TAX, nowMs: NOW, links: [] };
  const one = (patch, code, unit) => L.quoteLines(Object.assign({}, base, patch, { codes: [{ code: code || HDZ, unit: unit || 'SQ' }] }))[0];
  ok('same unit: the taxed price, against the company\'s own line cost', one().toCents === TO && one().fromCents === 8888 && one().created === false && one().blocked === null, one());
  ok('no line cost of its own yet: created, with no old figure', one({ book: { costs: BOOK.costs } }).created === true && one({ book: { costs: BOOK.costs } }).fromCents === null);
  ok('a line cost missing its labor counts as none, as the builder reads it', one({ book: { costs: BOOK.costs, xactCosts: { [HDZ]: { materialCost: 88.88 } } } }).created === true);
  ok('already the same in whole cents: no_change', one({ book: { costs: BOOK.costs, xactCosts: { [HDZ]: { materialCost: TO / 100, laborCost: 1.11 } } } }).blocked === 'no_change');   // derived
  const ridge = { product: { id: 'flash_007', unit: 'BDNL', pricing: {} }, offer: offerFor('flash_007', 'BDNL') };
  ok('another unit and no saved ratio: refused, never a guess', one(ridge, RIDGE, 'LF').blocked === 'needs_ratio' && one(ridge, RIDGE, 'LF').toCents === null);
  ok('with 1 bundle = 25 LF the price is a 25th', one(Object.assign({ links: [RATIO] }, ridge), RIDGE, 'LF').toCents === PER_LF, one(Object.assign({ links: [RATIO] }, ridge), RIDGE, 'LF'));
  ok('a code linked to another product: refused', one({}, 'RFG IWS', 'SQ').blocked === 'code_elsewhere');
  ok('a code two products claim: refused', one({ links: [{ id: 'other_001', estimateCodesSet: true, estimateCodes: [HDZ] }] }).blocked === 'code_elsewhere');
  ok('a price that can not update a cost can not reach a quote', one({ row: Object.assign({}, ROW, { kind: 'live_shelf' }) }).blocked === 'not_paperwork' && one({ taxBps: null }).blocked === 'needs_tax_rate');
  ok('the shown customer price is material with the markup plus labor', L.quoteRetailCents(1111, 22.22, 0.25) === Math.round(1111 * 1.25) + 2222);
}

// ── the store against an in-memory Firestore ─────────────────────────
let W;
const FieldValue = { serverTimestamp: () => 'ts', delete: () => ({ __del: true }) };
const merge = (into, v) => { Object.keys(v).forEach((k) => { const x = v[k]; if (x && x.__del) delete into[k]; else if (x && typeof x === 'object' && !Array.isArray(x)) into[k] = merge(Object.assign({}, into[k] || {}), x); else into[k] = x; }); return into; };
function ref(p) {
  const id = p.split('/').pop();
  return { id, path: p, get: async () => ({ exists: W.docs[p] != null, id, ref: ref(p), data: () => (p.indexOf('/priceObservations/') === -1 ? clone(W.docs[p]) : Object.assign(clone(W.docs[p]), { observedAt: { toMillis: () => ROW.observedAtMs } })) }),
    _set: (v, o) => { W.writes.push(p); const cur = clone(W.docs[p] || {}); if (o && o.mergeFields) { o.mergeFields.forEach((k) => { cur[k] = v[k]; }); W.docs[p] = cur; } else W.docs[p] = merge(o && o.merge ? cur : {}, v); },
    _update: (v) => { W.writes.push(p); const d = clone(W.docs[p]); Object.keys(v).forEach((k) => { const parts = k.split('.'); let o = d; parts.slice(0, -1).forEach((x) => { o = o[x] = o[x] || {}; }); if (v[k] && v[k].__del) delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = v[k]; }); W.docs[p] = d; } };
}
const under = (n) => Object.keys(W.docs).filter((p) => p.indexOf(n + '/') === 0 && p.slice(n.length + 1).indexOf('/') === -1);
const col = (n) => ({ doc: (id) => ref(n + '/' + (id || 'auto' + (++W.seq))), get: async () => ({ docs: under(n).map((p) => ({ id: p.split('/').pop(), data: () => clone(W.docs[p]) })) }) });
const DB = { doc: ref, collection: col, runTransaction: async (fn) => {
  const ops = [];
  const out = await fn({ get: (r) => { if (ops.length) throw new Error('a read after a write'); return r.get(); }, set: (r, v, o) => ops.push(() => r._set(v, o)), update: (r, v) => ops.push(() => r._update(v)) });
  ops.forEach((op) => op()); return out;
} };
const STUBS = { 'firebase-functions/v2/https': { HttpsError: Error }, 'firebase-admin/firestore': { FieldValue, Timestamp: {} } };
const realLoad = Module._load;
Module._load = function (request) { return Object.prototype.hasOwnProperty.call(STUBS, request) ? STUBS[request] : realLoad.apply(this, arguments); };
const Store = require(path.join(ROOT, 'functions', 'price-ledger-store.js'));
Module._load = realLoad;

const CO = 'co-a', B = 'priceBook/co-a/', CALLER = { uid: 'u_owner', role: 'owner' };
function world(productId, unit, patch) {
  W = { docs: {}, writes: [], seq: 0 };
  W.docs['catalogCosts/' + CO] = clone(BOOK);
  W.docs['companyProfile/' + CO] = { pricing: { supplierCompare: { purchaseTaxPct: 7.8 } } };
  W.docs[B + 'priceOffers/off_1'] = offerFor(productId, unit);
  W.docs[B + 'priceObservations/o_1'] = Object.assign({ offerId: 'off_1' }, ROW);
  if (patch) patch(W.docs);
}
const book = () => W.docs['catalogCosts/' + CO];
const link = (id) => W.docs[B + 'productLinks/' + id];
const audits = () => under(B + 'priceAudit').map((p) => W.docs[p]);
const approve = (productId, data) => Store.saveOps.approveCost(DB, CO, Object.assign({ productId, offerId: 'off_1', obsId: 'o_1', lines: [] }, data), CALLER, NOW);
const undo = (productId, code, auditId) => Store.saveOps.undoQuoteCost(DB, CO, { productId, code, auditId }, CALLER, NOW + 1000);
const GOOD = [{ tier: 'good', fromCents: 5555, toCents: TO }];
const Q = (patch) => [Object.assign({ code: HDZ, unit: 'SQ', fromCents: 8888, toCents: TO }, patch || {})];

// ── one device: the real cost book file over a stand-in Firestore ────
async function costBook(doc) {
  const store = {};
  const win = { db: {}, _userClaims: { companyId: CO }, __NBD_FS__: { doc: () => ({}), getDoc: async () => ({ exists: () => true, data: () => clone(doc) }) } };
  win.window = win;
  const storage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  vm.runInNewContext(read('catalog-costs.js'), { window: win, localStorage: storage, console: { log() {}, warn() {}, info() {}, error() {} }, setTimeout, Promise, Date, JSON, Math });
  await win.NBDCatalogCosts.hydrate();
  return win.NBDCatalogCosts;
}

(async () => {
  console.log('\nThe store');
  {
    world('shingle_001', 'SQ');
    const r = await approve('shingle_001', { lines: GOOD, quotes: Q() });
    const want = clone(BOOK); want.costs.shingle_001.cost.good = TO / 100; want.xactCosts[HDZ].materialCost = TO / 100;   // derived
    ok('one approval moves the product cost and the quote line together, and nothing else in the book', r.ok === true && JSON.stringify(book()) === JSON.stringify(want), r);
    ok('labor on that line stays', book().xactCosts[HDZ].laborCost === 44.44);
    ok('one audit row names both, with from and to', audits().length === 1 && audits()[0].detail.patch.map((p) => p.path).join('|') === 'costs.shingle_001.cost.good|xactCosts.' + HDZ + '.materialCost' && audits()[0].detail.patch[1].fromDollars === 88.88, audits());
    ok('the answer carries what this device shows at once', r.quoted.length === 1 && r.quoted[0].laborDollars === 44.44 && r.quoted[0].dollars === TO / 100);   // derived
    const u = await undo('shingle_001', HDZ, r.id);
    ok('undo puts the quote line back and leaves the product cost as approved', u.ok === true && book().xactCosts[HDZ].materialCost === 88.88 && book().costs.shingle_001.cost.good === TO / 100, book());   // derived
    ok('undo twice is refused', (await undo('shingle_001', HDZ, r.id)).reason === 'changed');
    ok('the undo of the product cost still works after it', (await Store.saveOps.undoCost(DB, CO, { productId: 'shingle_001', tier: 'good', auditId: r.id }, CALLER, NOW)).ok === true && link('shingle_001').quoted[HDZ].undo === true);
  }
  {
    world('shingle_001', 'SQ', (d) => { d['catalogCosts/' + CO].costs.shingle_001.cost.good = TO / 100; });   // derived
    ok('a cost approved earlier goes into quotes by itself', (await approve('shingle_001', { quotes: Q() })).ok === true && book().xactCosts[HDZ].materialCost === TO / 100);   // derived
  }
  {
    world('shingle_001', 'SQ');
    ok('nothing asked: no_lines', (await approve('shingle_001', {})).reason === 'no_lines' && W.writes.length === 0);
    const stale = await approve('shingle_001', { lines: GOOD, quotes: Q({ fromCents: 7777 }) });
    ok('the line cost changed since the person looked: nothing is written, the product cost included', stale.reason === 'changed' && stale.refused[0].code === HDZ && W.writes.length === 0, stale);
    ok('another new figure than the server builds: changed', (await approve('shingle_001', { quotes: Q({ toCents: TO + 1 }) })).reason === 'changed' && W.writes.length === 0);
    ok('the same code twice: bad_codes', (await approve('shingle_001', { quotes: Q().concat(Q()) })).reason === 'bad_codes');
    ok('a code of another product: refused', (await approve('shingle_001', { quotes: Q({ code: 'RFG IWS', fromCents: 1111 }) })).reason === 'code_elsewhere' && W.writes.length === 0);
    W.docs[B + 'productLinks/other_001'] = { estimateCodesSet: true, estimateCodes: [HDZ] };
    ok('a code another product claims since: refused', (await approve('shingle_001', { quotes: Q() })).reason === 'code_elsewhere' && W.writes.length === 0);
  }
  {
    world('flash_007', 'BDNL');
    const q = [{ code: RIDGE, unit: 'LF', fromCents: null, toCents: PER_LF, laborDollars: 1.11 }];
    ok('per LF against a bundle with no saved ratio: needs_ratio, nothing written', (await approve('flash_007', { quotes: q })).reason === 'needs_ratio' && W.writes.length === 0);
    W.docs[B + 'productLinks/flash_007'] = { codeRatios: RATIO.codeRatios };
    ok('a new line cost without the labor quotes use now: refused', (await approve('flash_007', { quotes: [Object.assign({}, q[0], { laborDollars: undefined })] })).reason === 'changed' && W.writes.length === 0);
    const r = await approve('flash_007', { quotes: q });
    ok('with the ratio the line gets its first own cost, with the labor its quotes use now', r.ok === true && book().xactCosts[RIDGE].materialCost === PER_LF / 100 && book().xactCosts[RIDGE].laborCost === 1.11, book().xactCosts);   // derived
    ok('the saved ratio is kept', link('flash_007').codeRatios[RIDGE].num === 25);
    book().xactCosts[RIDGE].laborCost = 2.22;
    ok('labor typed on it since: undo is refused, so nothing typed is lost', (await undo('flash_007', RIDGE, r.id)).reason === 'changed' && book().xactCosts[RIDGE].laborCost === 2.22);
    book().xactCosts[RIDGE].laborCost = 1.11;
    ok('undo removes the entry it made, and only that one', (await undo('flash_007', RIDGE, r.id)).ok === true && !(RIDGE in book().xactCosts) && HDZ in book().xactCosts);
  }

  console.log('\nThe quotes: the real builder and templates');
  {
    const cc = await costBook(BOOK);
    const w = require('./lib/estimate-world.js')(true);
    w.NBDCatalogCosts = cc;
    const T = w.EstimateV2UI._test;
    const total = (e) => (e.grandTotal != null ? e.grandTotal : e.total);
    const M = { rawSqft: 2400, pitch: 8, stories: 1, waste: 1.15, ridgeLf: 40, hipLf: 60, valleyLf: 40, eaveLf: 180, rakeLf: 60, wallLf: 0, pipes: 3, chimneys: 1, skylights: 0, deckReplacePct: 0.15, tearOffLayers: 1 };
    const quote = (id, jobMode) => clone(w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: id }], { tier: 'better', jobMode, measurements: M }), {}));
    const saved = [];
    w.NBD_JOB_TEMPLATES.forEach((t) => ['cash', 'insurance'].forEach((jm) => { try { saved.push({ id: t.id, jm, doc: Object.assign(quote(t.id, jm), { id: 'made-up', builder: 'v2' }) }); } catch (_) { /* a template that needs a pick */ } }));
    const rate = () => w.NBD_XACT_CATALOG.find(HDZ).materialCost;
    const before = rate();
    cc.noteQuoteCost(HDZ, { materialCost: 111.1, laborCost: 44.44 });
    ok('a new quote line reads the approved cost at once', before === 88.88 && rate() === 111.1 && w.NBD_XACT_CATALOG.find(HDZ).laborCost === 44.44);
    const uses = saved.filter((s) => (s.doc.rows || []).some((r) => r.code === HDZ));
    const moved = uses.filter((s) => total(quote(s.id, s.jm)) !== total(s.doc));
    ok('new quotes with that shingle priced line by line move up (' + moved.length + ' of ' + uses.length + ')', moved.length > 0 && moved.every((s) => total(quote(s.id, s.jm)) > total(s.doc)), uses.map((s) => s.id));
    ok('new quotes without it do not move', saved.filter((s) => uses.indexOf(s) === -1).every((s) => total(quote(s.id, s.jm)) === total(s.doc)));
    const open = (doc) => { w._estimates = [clone(doc)]; if (!T.rehydrateFromSaved('made-up')) throw new Error('not reopened'); return T; };
    const bad = { reopened: [], signed: [], edited: [] };
    saved.forEach((s) => {
      const want = total(s.doc), near = (e) => Math.abs(total(e) - want) < 0.005;
      if (!near(open(s.doc).effectiveEstimate())) bad.reopened.push(s.id);
      if (!near(open(Object.assign({}, s.doc, { signatureStatus: 'signed', signedPrice: { total: want } })).effectiveEstimate())) bad.signed.push(s.id);
      open(s.doc).getState()._reopenedClean = false;
      if (!near(T.effectiveEstimate())) bad.edited.push(s.id);
    });
    // The control: which templates come back to another total once touched, with no price change at all.
    cc.noteQuoteCost(HDZ, { materialCost: 88.88, laborCost: 44.44 });
    const drift = saved.filter((s) => { open(s.doc).getState()._reopenedClean = false; return Math.abs(total(T.effectiveEstimate()) - total(s.doc)) >= 0.005; }).map((s) => s.id);
    ok('all ' + saved.length + ' saved estimates reopen at their old total', saved.length > 150 && bad.reopened.length === 0, bad.reopened);
    ok('all ' + saved.length + ' keep it signed', bad.signed.length === 0, bad.signed);
    ok('reopened and touched, the approved price moves none of them', JSON.stringify(bad.edited) === JSON.stringify(drift), { edited: bad.edited, drift });
  }

  console.log('\nThe screen');
  {
    const w = require('./lib/estimate-world.js')(true);
    const cc = await costBook(BOOK);
    w.NBDCatalogCosts = cc; w.NBDPriceLogic = L; w._companyProfile = { pricing: { supplierCompare: { purchaseTaxPct: 7.8 } } };
    w.NBDPriceLedger = { canSave: () => true, compareSettings: () => ({ taxBps: TAX }) };
    vm.runInNewContext(read('price-offers-ui.js'), { window: w, document: w.document, console, Date, Math, JSON, Object, Promise });
    const UI = w.NBDPriceOffersUI._internal;
    const state = (id, unit, links) => ({ productId: id, product: { id, unit, pricing: { good: {} } }, suppliers: [], links: links || [], link: (links || []).find((l) => l.id === id) || null });
    const panel = (id, unit, links, ticks) => { const s = state(id, unit, links), o = offerFor(id, unit); const built = UI.buildCost(o, ROW, s); s.cost = { offerId: 'off_1', ticks: {}, quoteTicks: ticks || {}, built, row: ROW }; return { built, html: UI.costPanelHtml(o, s) }; };
    const a = panel('shingle_001', 'SQ', [], { [HDZ]: true });
    ok('the panel offers the code the product is linked to, with the old and new cost and customer price', a.built.quotes.length === 1 && a.html.indexOf('value="' + HDZ + '" checked') !== -1 && a.html.indexOf('$88.88') !== -1 && a.html.indexOf('Customer price') !== -1, a.html);
    ok('it says saved, sent and signed estimates keep their prices', a.html.indexOf('Estimates you already saved, sent or had signed keep their prices.') !== -1);
    const ridge = panel('flash_007', 'BDNL', []);
    ok('no ratio: it says what to set, and offers no tick', ridge.built.quotes.every((l) => l.blocked === 'needs_ratio') && ridge.html.indexOf('quoteTick') === -1 && ridge.html.indexOf('under Estimate codes below') !== -1);
    const withRatio = panel('flash_007', 'BDNL', [{ id: 'flash_007', codeRatios: { [RIDGE]: { num: 25, den: 1 } } }]);
    const line = withRatio.built.quotes.find((l) => l.code === RIDGE);
    ok('a line that borrows this cost is named', line.also.indexOf('GAF Seal-A-Ridge Ridge Cap') !== -1 && withRatio.html.indexOf('Also changes: ') !== -1, line.also);
    const big = panel('shingle_001', 'SQ', []);
    cc.noteQuoteCost(HDZ, { materialCost: 11.11, laborCost: 44.44 });
    ok('a change over half asks the person to check it', panel('shingle_001', 'SQ', []).html.indexOf('Big change') !== -1 && big.html.indexOf('Big change') === -1);
    const S = state('shingle_001', 'SQ', [{ id: 'shingle_001', quoted: { [HDZ]: { atMs: NOW, dollars: 11.11, fromDollars: 88.88, auditId: 'a_1', undo: false } } }]);
    ok('an approved line has its Undo while the book holds it', UI.costNotesHtml(S).indexOf('data-prl-action="undoQuote"') !== -1);
    cc.noteQuoteCost(HDZ, { materialCost: 22.22, laborCost: 44.44 });
    ok('and loses it once the cost was changed again', UI.costNotesHtml(S).indexOf('undoQuote') === -1);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
