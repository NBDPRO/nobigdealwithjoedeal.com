/**
 * tests/company-prices-2026-12-14.test.js — each company sets its own
 * job-template prices (Jo, 2026-12-14: "company / tenant specific with a
 * preset default or set your own defaults, on set up").
 *
 *   1. catalog-costs.js keeps the company's prices in its own tenant book
 *      (catalogCosts/{companyId}.jtRetail): validated, cleared with
 *      deleteField, read only from the signed-in company's doc and cached per
 *      company.
 *   2. job-templates.js prices a line at the company's price, else the
 *      preset, and adders stay their own lines at their own prices.
 *   3. A saved estimate keeps the price it was quoted at: the row records its
 *      fixed price and a reopen pins the line to it.
 *   4. company-prices.js (shared by setup and the Job Templates editor): one
 *      key per line that matches the cost book's key, safe HTML, strict price
 *      parsing.
 *   5. The setup wizard asks, defaults to the presets, checks typed prices
 *      before it writes anything, and saves before onboarded:true.
 *   6. Job Templates has a Company prices button that loads the editor on
 *      first tap.
 *   7. scripts/copy-preset-prices-to-company.js: its dry run lists exactly the
 *      setup preset snapshot, and it refuses a missing or malformed company.
 *   8. Company prices' "Copy preset prices" (the one-tap version of 7, for a
 *      phone): reads fresh, fills only unset lines, keeps the company's own
 *      prices and costs, and checks every value on the server afterwards.
 *
 * Prices in this file are invented test values. Zero deps.
 * Run: node tests/company-prices-2026-12-14.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('COMPANY PRICES — preset default or set your own, per company (2026-12-14)');
const { ok, section } = T;

const ROOT = K.ROOT;
const PRO_JS = path.join(ROOT, 'docs', 'pro', 'js');
const COSTS_SRC = K.read('docs/pro/js/catalog-costs.js');
const CP_SRC = K.read('docs/pro/js/company-prices.js');
const JT_SRC = K.read('docs/pro/js/job-templates.js');
const V2UI_SRC = K.read('docs/pro/js/estimate-v2-ui.js');
const UI_SRC = K.read('docs/pro/js/job-templates-ui.js');
const OB_SRC = K.lf(K.read('docs/pro/js/pages/onboarding.js'));
const OB_HTML = K.read('docs/pro/onboarding.html');
const { jtKey: SERVER_JT_KEY } = require(path.join(ROOT, 'functions', 'job-template-cost-logic.js'));

const j = (v) => JSON.stringify(v);

// ── a Firestore stub with the semantics catalog-costs.js relies on ─────────
const DELETE = { __delete: true };
function makeFirestore(docs) {
  const st = { readPaths: [], writes: 0, deny: false, failRead: false };
  const guard = () => { if (st.deny) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; } };
  const deepMerge = (a, b) => {
    const out = Object.assign({}, a);
    Object.keys(b).forEach((k) => {
      const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
      out[k] = (isMap(out[k]) && isMap(b[k])) ? deepMerge(out[k], b[k]) : b[k];
    });
    return out;
  };
  return {
    st,
    doc: (db, col, id) => ({ __path: col + '/' + id }),
    deleteField: () => DELETE,
    getDoc: async (ref) => {
      st.readPaths.push(ref.__path);
      if (st.failRead) { const e = new Error('offline'); e.code = 'unavailable'; throw e; }
      const d = docs[ref.__path];
      return { exists: () => !!d, data: () => (d ? JSON.parse(JSON.stringify(d)) : null) };
    },
    setDoc: async (ref, data, o) => {
      guard(); st.writes++;
      const prev = (o && o.merge && docs[ref.__path]) || {};
      docs[ref.__path] = JSON.parse(JSON.stringify(deepMerge(prev, data)));
    },
    updateDoc: async (ref, paths) => {
      guard();
      if (!docs[ref.__path]) { const e = new Error('No document to update'); e.code = 'not-found'; throw e; }
      st.writes++;
      const next = JSON.parse(JSON.stringify(docs[ref.__path]));
      Object.keys(paths).forEach((p) => {
        const parts = p.split('.');
        let cur = next;
        for (let i = 0; i < parts.length - 1; i++) { cur[parts[i]] = cur[parts[i]] || {}; cur = cur[parts[i]]; }
        const last = parts[parts.length - 1];
        if (paths[p] === DELETE) delete cur[last];
        else cur[last] = JSON.parse(JSON.stringify(paths[p]));
      });
      docs[ref.__path] = next;
    },
  };
}

function makeStorage(seed) {
  const m = new Map(Object.entries(seed || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _map: m };
}

function bootCosts(opts) {
  const o = opts || {};
  const docs = o.docs || {};
  const fsStub = makeFirestore(docs);
  const win = { _userClaims: { companyId: o.tenant || 'co-a' }, db: {}, __NBD_FS__: fsStub };
  win.window = win;
  const storage = o.storage || makeStorage();
  const sb = { window: win, localStorage: storage, console: { log() {}, warn() {}, error() {}, info() {} },
    document: { addEventListener() {}, getElementById: () => null }, Date, Math, JSON, Object, isFinite, setTimeout, navigator: {} };
  vm.createContext(sb);
  vm.runInContext(COSTS_SRC, sb, { filename: 'catalog-costs.js' });
  return { win, docs, fsStub, storage, CC: win.NBDCatalogCosts };
}

// ── the real estimate stack, for pricing ────────────────────────────────────
const STACK = [
  'estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js',
  'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js',
];
function loadStack(book) {
  const win = {};
  win.window = win;
  const ls = makeStorage();
  win.localStorage = ls;
  const sb = { window: win, localStorage: ls, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    document: { createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, addEventListener() {}, setAttribute() {} }),
      addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    navigator: {}, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON };
  if (book) win.NBDCatalogCosts = book;
  vm.createContext(sb);
  STACK.forEach((f) => {
    const p = path.join(PRO_JS, f);
    if (!fs.existsSync(p)) return;
    vm.runInContext(fs.readFileSync(p, 'utf8'), sb, { filename: f });
  });
  return win;
}

const RESEAL_KEY = 'jt-jtgrreseal-1';      // "Gutter seam & miter reseal", preset 75 EA
const SEVERE_KEY = 'jt-jtgrreseal-4';      // its "severe failure" adder, preset 50 EA

(async () => {
  section('1. the company book holds the company\'s prices, and only its own');
  {
    const a = bootCosts({ tenant: 'co-a', docs: { 'catalogCosts/co-a': { version: 1, jtCosts: {} } } });
    await a.CC.hydrate();
    ok('a company with no prices set: jobRetail is null, jobRetails is empty, no setup answer',
      a.CC.jobRetail(RESEAL_KEY) === null && j(a.CC.jobRetails()) === '{}' && a.CC.priceSetup() === null);
    ok('the boot read went to the signed-in company\'s own doc and no other',
      a.fsStub.st.readPaths.length > 0 && a.fsStub.st.readPaths.every((p) => p === 'catalogCosts/co-a'), j(a.fsStub.st.readPaths));

    const saved = await a.CC.recordJobRetails({ [RESEAL_KEY]: 80, [SEVERE_KEY]: '55.555', 'jt-bad key-1': 9, 'jt-jtgrreseal-5': -1, 'jt-jtgrreseal-6': 250000, 'jt-jtgrreseal-7': true }, { setupMode: 'own' });
    const stored = a.docs['catalogCosts/co-a'];
    ok('a save writes the valid prices, rounded to the cent', saved === true && stored.jtRetail[RESEAL_KEY] === 80 && stored.jtRetail[SEVERE_KEY] === 55.56, j(stored.jtRetail));
    ok('a bad key, a negative price, one over $100,000 and a true/false are all refused',
      Object.keys(stored.jtRetail).length === 2, j(stored.jtRetail));
    ok('the setup answer is recorded with the save', stored.priceSetup && stored.priceSetup.mode === 'own' && /^\d{4}-\d\d-\d\dT/.test(stored.priceSetup.at), j(stored.priceSetup));
    ok('the cost map on the same doc is untouched', stored.jtCosts && typeof stored.jtCosts === 'object' && stored.version === 1);
    ok('the getters read the new prices at once', a.CC.jobRetail(RESEAL_KEY) === 80 && a.CC.priceSetup().mode === 'own');

    const cleared = await a.CC.recordJobRetails({ [SEVERE_KEY]: null });
    ok('null clears a price, so the line follows the preset again', cleared === true && !(SEVERE_KEY in a.docs['catalogCosts/co-a'].jtRetail) && a.CC.jobRetail(SEVERE_KEY) === null,
      j(a.docs['catalogCosts/co-a'].jtRetail));
    ok('nothing valid to save: resolves false and writes nothing', await a.CC.recordJobRetails({ 'nope': 5 }) === false);

    const cacheRaw = a.storage.getItem('nbd_catalog_costs:co-a');
    ok('the device cache is per company and carries the prices', !!cacheRaw && JSON.parse(cacheRaw).jtRetail[RESEAL_KEY] === 80);

    a.fsStub.st.deny = true;
    ok('a refused write (a rep, by the rules) resolves false', await a.CC.recordJobRetails({ [RESEAL_KEY]: 99 }) === false && a.CC.jobRetail(RESEAL_KEY) === 80);

    // A fresh company with no doc at all: the first save creates it.
    const n = bootCosts({ tenant: 'co-new', docs: {} });
    await n.CC.hydrate();
    const first = await n.CC.recordJobRetails({ [RESEAL_KEY]: 70, [SEVERE_KEY]: null }, { setupMode: 'preset' });
    const nd = n.docs['catalogCosts/co-new'];
    ok('the first save creates the company\'s own doc (no null written into it)',
      first === true && nd && nd.version === 1 && nd.jtRetail[RESEAL_KEY] === 70 && !(SEVERE_KEY in nd.jtRetail) && nd.priceSetup.mode === 'preset', j(nd));
    ok('it never wrote another company\'s doc', Object.keys(n.docs).join() === 'catalogCosts/co-new');

    // Another company signed in on the same device sees none of co-a's prices.
    const b = bootCosts({ tenant: 'co-b', storage: a.storage, docs: { 'catalogCosts/co-b': { version: 1, jtCosts: {} } } });
    await b.CC.hydrate();
    ok('another company on the same device reads its own doc and none of these prices',
      b.CC.jobRetail(RESEAL_KEY) === null && b.fsStub.st.readPaths.every((p) => p === 'catalogCosts/co-b'));

    const bad = bootCosts({ tenant: 'co-c', docs: { 'catalogCosts/co-c': { jtRetail: { [RESEAL_KEY]: 'abc', [SEVERE_KEY]: -4, 'jt-jtgrreseal-5': 12 } } } });
    await bad.CC.hydrate();
    ok('a damaged stored value is ignored, a good one still reads',
      bad.CC.jobRetail(RESEAL_KEY) === null && bad.CC.jobRetail(SEVERE_KEY) === null && bad.CC.jobRetail('jt-jtgrreseal-5') === 12 && j(bad.CC.jobRetails()) === j({ 'jt-jtgrreseal-5': 12 }));
  }

  section('2. a line prices at the company\'s price, else the preset');
  {
    const retail = { [RESEAL_KEY]: 80 };
    const book = { jobItem: () => null, jobItemKeys: () => [], jobRetail: (k) => (k in retail ? retail[k] : null), hydrate: () => Promise.resolve(null) };
    const W = loadStack(book);
    const P = loadStack(null);
    const res = W.JobTemplates.resolveSelection([{ templateId: 'jt_gr_reseal', itemChoices: { 4: { qty: 2 } } }], { tier: 'better', jobMode: 'cash' });
    const pre = P.JobTemplates.resolveSelection([{ templateId: 'jt_gr_reseal', itemChoices: { 4: { qty: 2 } } }], { tier: 'better', jobMode: 'cash' });
    const line = (r, name) => (r.lines || []).find((l) => l && l.name === name);
    const r1 = line(res, 'Gutter seam & miter reseal');
    const s1 = line(res, 'Reseal add-on: severe failure');
    const p1 = line(pre, 'Gutter seam & miter reseal');
    ok('the company\'s $80 wins over the $75 preset', r1 && r1.fixedRetail === 80, r1 && j(r1.fixedRetail));
    ok('a company with no price keeps the preset', p1 && p1.fixedRetail === 75);
    ok('an adder the company did not price keeps its own preset, as its own line', s1 && s1.fixedRetail === 50 && s1 !== r1);
    const ohp = (r) => (r.totals && r.totals.lines || []).find((l) => l.name === 'Gutter seam & miter reseal');
    const lineRetail = (r) => { const l = ohp(r); return l ? Math.round(l.retailTotal * 100) : null; };
    ok('the engine prices the reseal line off the company price (80/75 of the preset line)',
      lineRetail(res) != null && lineRetail(pre) != null && Math.abs(lineRetail(res) * 75 - lineRetail(pre) * 80) <= 75 * 2, j([lineRetail(res), lineRetail(pre)]));

    // A company can price a line that ships with no preset.
    let noPreset = null;
    (W.NBD_JOB_TEMPLATES || []).some((t) => (t.items || []).some((it, i) => {
      if (it && it.custom && it.custom.name && it.custom.fixedRetail == null && !it.adder) { noPreset = { t, i, name: it.custom.name }; return true; }
      return false;
    }));
    const npKey = noPreset && W.JobTemplates.jtCostKey(noPreset.t.id, noPreset.i);
    retail[npKey] = 42;
    const W2 = loadStack(book);
    const npRes = noPreset && W2.JobTemplates.resolveSelection([{ templateId: noPreset.t.id }], { tier: 'better', jobMode: 'cash' });
    const npLine = npRes && line(npRes, noPreset.name);
    ok('a line with no preset can be priced by the company, and is then priced', npLine && npLine.fixedRetail === 42 && W2.JobTemplates.isUnpriced(npLine) === false,
      npLine ? j([npLine.fixedRetail, npLine.costUnset]) : 'no line');

    // A price typed on one estimate still wins over the company price.
    const typed = W.JobTemplates.resolveSelection([{ templateId: 'jt_gr_reseal', itemChoices: { 1: { unitPriceOverride: 90 } } }], { tier: 'better', jobMode: 'cash' });
    const t1 = line(typed, 'Gutter seam & miter reseal');
    ok('a price typed on the estimate still wins over the company price', t1 && t1.fixedRetail == null, t1 && j(t1.fixedRetail));

    section('3. a saved estimate keeps the price it was quoted at');
    const payload = W.JobTemplates.buildEstimatePayload(res, { name: 'Company price probe' });
    const rRow = payload.rows.find((r) => r.desc === 'Gutter seam & miter reseal');
    ok('the saved row records the fixed price it was quoted at', rRow && rRow.fixedRetail === 80, rRow && j(rRow));
    const plain = W.JobTemplates.buildEstimatePayload(W.JobTemplates.resolveSelection([{ templateId: 'jt_rr_pipe_boot_1' }], { tier: 'better', jobMode: 'cash' }) || {}, {});
    const plainRows = (plain && plain.rows) || [];
    ok('a row with no fixed price keeps its exact shape (no new key)',
      plainRows.length > 0 && plainRows.every((r) => !('fixedRetail' in r)), j(plainRows.map((r) => Object.keys(r).length)));

    const tagSrc = K.sliceFn(V2UI_SRC, '_fixedRetailTagOf');
    const withSrc = K.sliceFn(V2UI_SRC, '_withSavedRetail');
    const costSrc = K.sliceFn(V2UI_SRC, 'withSavedCost');
    const ctx = vm.createContext({ Number, Object });
    vm.runInContext(tagSrc + '\n' + withSrc + '\n' + costSrc + '\nthis.w = _withSavedRetail; this.c = withSavedCost; this.t = _fixedRetailTagOf;', ctx);
    const reopened = ctx.w(rRow, { materialCost: 0, laborCost: 0 });
    const live = { code: rRow.code, fixedRetail: 95, materialCost: 0, laborCost: 0 };
    ok('reopen pins the line to the saved price, not today\'s company price',
      reopened.fixedRetail === 80 && ctx.c(live, { savedCost: reopened }).fixedRetail === 80 && live.fixedRetail === 95);
    ok('a legacy row with no saved price and no cost basis stays null (falls to the catalog as before)', ctx.w({ code: 'X' }, null) === null);
    ok('a row with a cost basis and no price keeps just its cost basis', j(ctx.w({ code: 'X' }, { materialCost: 1, laborCost: 2 })) === j({ materialCost: 1, laborCost: 2 }));
    ok('a damaged saved price is ignored', j(ctx.t({ fixedRetail: 'abc' })) === '{}' && j(ctx.t({ fixedRetail: -1 })) === '{}' && j(ctx.t({ fixedRetail: 0 })) === j({ fixedRetail: 0 }));
    ok('the V2 save and the reopen both use it',
      /_memberDiscountTagOf\(line\), _fixedRetailTagOf\(line\)\);/.test(V2UI_SRC) && /savedCost: _withSavedRetail\(r, /.test(V2UI_SRC));
  }

  section('4. the shared price helper');
  {
    const win = {};
    win.window = win;
    const sb = { window: win, document: { getElementById: () => null }, console, Number, Math, Object, String, Array, isFinite };
    vm.createContext(sb);
    vm.runInContext(K.read('docs/pro/js/job-templates-data.js'), sb, { filename: 'job-templates-data.js' });
    vm.runInContext(CP_SRC, sb, { filename: 'company-prices.js' });
    const CP = win.NBDCompanyPrices;
    const TPLS = win.NBD_JOB_TEMPLATES;
    const all = CP.linesFrom(TPLS).filter((l) => !l.floor);   // a job's smallest total is not a line (company-price-boxes-2026-12-26)
    const mism = all.filter((l) => {
      const t = TPLS.find((x) => x.id === l.templateId);
      const i = t.items.findIndex((it, ix) => CP.jtKey(t.id, ix) === l.key);
      return l.key !== SERVER_JT_KEY(l.templateId, i);
    });
    ok('every custom line\'s key matches the cost book\'s key (' + all.length + ' lines)', all.length > 50 && mism.length === 0, j(mism.slice(0, 3)));
    const JW = loadStack(null);
    const clientMism = all.filter((l) => {
      const t = TPLS.find((x) => x.id === l.templateId);
      return !t.items.some((it, ix) => JW.JobTemplates.jtCostKey(t.id, ix) === l.key);
    });
    ok('…and job-templates.js jtCostKey', clientMism.length === 0);
    const presets = CP.linesFrom(TPLS, { presetOnly: true });
    const expected = [];
    TPLS.forEach((t) => (t.items || []).forEach((it, i) => { if (it && it.custom && it.custom.fixedRetail != null) expected.push(SERVER_JT_KEY(t.id, i)); }));
    ok('setup lists exactly the lines that ship with a preset price', j(presets.map((l) => l.key)) === j(expected) && presets.length > 0, presets.length);
    const snap = CP.presetSnapshot(TPLS);
    ok('the presets snapshot is each line\'s preset', snap[RESEAL_KEY] === 75 && snap[SEVERE_KEY] === 50 && Object.keys(snap).length === expected.length);
    ok('adders are marked as add-ons', presets.find((l) => l.key === SEVERE_KEY).adder === true && presets.find((l) => l.key === RESEAL_KEY).adder === false);

    const P = CP.parsePrice;
    ok('prices parse: "75", "$1,250.50", " 12.5 ", ".5", blank = no price',
      P('75').value === 75 && P('$1,250.50').value === 1250.5 && P(' 12.5 ').value === 12.5 && P('.5').value === 0.5 && P('').ok && P('').value === null);
    ok('non-prices are refused: negative, letters, 3 decimals, over $100,000, "1e3"',
      !P('-5').ok && !P('abc').ok && !P('1.234').ok && !P('100001').ok && !P('1e3').ok);

    const evil = [{ key: 'jt-x-0', templateId: 'x', templateName: '<img src=x onerror=1>', name: '"><script>alert(1)</script>', unit: 'EA', preset: 5, adder: false }];
    const html = CP.listHtml(evil, { 'jt-x-0': 5 });
    ok('the list escapes names (no tag from template text survives)', !/<script|<img/i.test(html) && /&lt;script&gt;/.test(html));
    ok('no inline handlers or inline styles in the editor or list', !/<[^>]*\son[a-z]+\s*=/i.test(html) && !/<[^>]*style=/.test(html));
    const ro = CP.listHtml(evil, {}, { editable: false });
    ok('read-only list (a rep) shows the price that applies, with no inputs', !/<input/.test(ro) && /\$5 each/.test(ro));

    // readList over fake inputs
    const mk = (key, value, initial) => {
      const attrs = { 'data-cp-key': key, 'data-cp-initial': initial };
      return { id: 'cp-' + key, value, getAttribute: (n) => attrs[n], setAttribute: (n, v) => { attrs[n] = v; }, removeAttribute: (n) => { delete attrs[n]; }, attrs };
    };
    const ins = [mk('jt-a-1', '80', '75'), mk('jt-a-2', '50', '50'), mk('jt-a-3', '', '35')];
    const root = { querySelectorAll: () => ins };
    const r = CP.readList(root);
    ok('readList: values, only the changed boxes, blank = cleared', r.ok && j(r.values) === j({ 'jt-a-1': 80, 'jt-a-2': 50, 'jt-a-3': null }) && j(r.changed) === j({ 'jt-a-1': 80, 'jt-a-3': null }), j(r));
    const badIns = [mk('jt-a-1', 'ten', '75')];
    const rb = CP.readList({ querySelectorAll: () => badIns });
    ok('readList flags a box that is not a price', !rb.ok && rb.bad.length === 1 && badIns[0].attrs['aria-invalid'] === 'true');

    win._userClaims = { companyId: 'u1', role: 'sales_rep' };
    win.auth = { currentUser: { uid: 'u9' } };
    const rep = CP.canEdit();
    win._userClaims = { companyId: 'u9', role: 'company_admin' };
    const adm = CP.canEdit();
    win._userClaims = { companyId: 'u9', role: 'viewer' };
    const vw = CP.canEdit();
    ok('editing is offered to the owner or an admin, not a rep or a viewer', rep === false && adm === true && vw === false);
  }

  section('5. company setup asks, defaults to the presets, and saves safely');
  {
    const page = K.parseTags(OB_HTML);
    const setupBox = page.byId('cpSetup');
    ok('step 3 has a prices section, under the review list', !!setupBox && setupBox.classes.includes('cp-setup') && !!page.byId('reviewList') && page.byId('reviewList').start < setupBox.start);
    ok('the page loads the prices stylesheet and no template list up front',
      page.$$('link').some((l) => l.attr('href') === 'css/company-prices.css?v=1') &&
      !page.$$('script').some((s) => /job-templates-data|company-prices/.test(s.attr('src') || '')));

    // Run the setup step's own functions against a small fake page.
    const PRICE_FNS = ['loadScriptOnce', 'priceTools', 'loadPriceTools', 'loadPriceState', 'priceMode', 'renderPrices', 'pricesToSave', 'savePrices', 'renderReview'];
    const fnSrc = PRICE_FNS.map((n) => K.sliceFn(OB_SRC, n)).join('\n');
    function bootSetup(o) {
      const loaded = [];
      const els = {};
      const mkBox = (id) => {
        const el = { id, innerHTML: '', hidden: false, listeners: [], addEventListener(t, fn) { this.listeners.push(fn); } };
        els[id] = el;
        return el;
      };
      mkBox('cpSetup'); mkBox('reviewList');
      let radio = 'preset';
      const writes = [];
      const win = {};
      const ctx = {
        window: win, console: { warn() {}, log() {} }, Date, Promise, Object, Array, String, Number, Math, JSON, isFinite,
        state: { claims: { companyId: o.companyId || 'co-new' }, user: { uid: 'u1' }, prices: { already: false, readFailed: false, rendered: false, loading: null } },
        db: {}, doc: (db, c, id) => c + '/' + id,
        getDoc: async (ref) => { if (o.readThrows) throw new Error('offline'); const d = (o.docs || {})[ref]; return { exists: () => !!d, data: () => d }; },
        setDoc: async (ref, data, opt) => { if (o.writeThrows) throw new Error('offline'); writes.push({ ref, data, opt }); },
        $: (id) => els[id] || null,
        val: () => '', esc: (s) => String(s),
      };
      ctx.document = {
        createElement: () => ({}),
        head: { appendChild: (el) => {
          loaded.push(el.src);
          const file = path.join(ROOT, 'docs', 'pro', el.src.replace(/\?.*$/, ''));
          if (!fs.existsSync(file)) { el.onerror(); return; }
          vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: el.src });
          el.onload();
        } },
        querySelector: (sel) => (sel === 'input[name="cpMode"]:checked' ? { value: radio } : null),
      };
      win.window = win;
      win.document = ctx.document;
      vm.createContext(ctx);
      vm.runInContext(fnSrc, ctx, { filename: 'onboarding.js (price step)' });
      return { ctx, els, loaded, writes, pick: (v) => { radio = v; } };
    }
    const tick = () => new Promise((r) => setTimeout(r, 0));

    const s = bootSetup({});
    await s.ctx.loadPriceState();
    s.ctx.renderReview();
    await s.ctx.loadPriceTools();
    await tick();
    const doc3 = K.parseTags(s.els.cpSetup.innerHTML);
    const radios = doc3.$$('input').filter((i) => i.attr('name') === 'cpMode');
    ok('reaching the review step shows the choice, loading the template list only then',
      radios.length === 2 && s.loaded.join() === 'js/job-templates-data.js?v=24,js/company-prices.js?v=3', j(s.loaded));
    ok('"Use the preset prices" is picked by default; the price list starts hidden',
      radios[0].attr('value') === 'preset' && radios[0].has('checked') && radios[1].attr('value') === 'own' && !radios[1].has('checked') &&
      !!doc3.byId('cpSetupList') && doc3.byId('cpSetupList').has('hidden'));
    const boxes = doc3.$$('input').filter((i) => i.has('data-cp-key'));
    const resealBox = boxes.find((b) => b.attr('data-cp-key') === RESEAL_KEY);
    ok('the list holds each preset line, filled with its preset', boxes.length > 0 && !!resealBox && resealBox.attr('value') === '75', resealBox && j(resealBox.attrs));

    const plan = s.ctx.pricesToSave();
    ok('finishing on the presets saves a copy of them (so a later preset change never moves this company)',
      plan && plan.mode === 'preset' && plan.values[RESEAL_KEY] === 75 && plan.values[SEVERE_KEY] === 50, plan && j(Object.keys(plan.values).length));

    s.pick('own');
    s.els.cpSetupList = { hidden: true };
    s.els.cpSetup.listeners.forEach((fn) => fn({ target: { name: 'cpMode' } }));
    ok('"Set my own prices" opens the list', s.els.cpSetupList.hidden === false);
    const mkIn = (key, value, initial) => {
      const a = { 'data-cp-key': key, 'data-cp-initial': initial };
      return { id: 'cp-' + key, value, getAttribute: (n) => a[n], setAttribute: (n, v) => { a[n] = v; }, removeAttribute: (n) => { delete a[n]; } };
    };
    s.els.cpSetupList.querySelectorAll = () => [mkIn(RESEAL_KEY, '$80', '75'), mkIn(SEVERE_KEY, '', '50')];
    const own = s.ctx.pricesToSave();
    ok('typed prices are saved; a box left blank keeps following the preset', own && own.mode === 'own' && j(own.values) === j({ [RESEAL_KEY]: 80 }), j(own));
    s.els.cpSetupList.querySelectorAll = () => [mkIn(RESEAL_KEY, 'eighty', '75')];
    const badPlan = s.ctx.pricesToSave();
    ok('a typed price that is not a price stops Finish with a plain message', !!badPlan && /^Fix the highlighted prices/.test(badPlan.error || ''));

    ok('savePrices writes the company\'s own cost book doc, merged, with the answer',
      await s.ctx.savePrices('co-new', own) === true && s.writes.length === 1 && s.writes[0].ref === 'catalogCosts/co-new' &&
      s.writes[0].data.jtRetail[RESEAL_KEY] === 80 && s.writes[0].data.priceSetup.mode === 'own' && s.writes[0].opt.merge === true);
    ok('no plan, or a plan with an error: writes nothing',
      await s.ctx.savePrices('co-new', null) === true && await s.ctx.savePrices('co-new', badPlan) === true && s.writes.length === 1);
    const f = bootSetup({ writeThrows: true });
    ok('a failed write: presets go on (they apply anyway), typed prices hold the owner on the page to retry',
      await f.ctx.savePrices('k', { mode: 'preset', values: {} }) === true && await f.ctx.savePrices('k', { mode: 'own', values: {} }) === false);

    const a = bootSetup({ companyId: 'co-a', docs: { 'catalogCosts/co-a': { priceSetup: { mode: 'own' }, jtRetail: { [RESEAL_KEY]: 90 } } } });
    await a.ctx.loadPriceState();
    await a.ctx.renderPrices();
    ok('a company that already set its prices is not asked again, and nothing is rewritten',
      a.ctx.state.prices.already === true && a.loaded.length === 0 && /already set/.test(a.els.cpSetup.innerHTML) && a.ctx.pricesToSave() === null);
    const r = bootSetup({ readThrows: true });
    await r.ctx.loadPriceState();
    await r.ctx.renderPrices();
    ok('an unreadable cost book still offers the choice, but "use the presets" then writes nothing',
      r.ctx.state.prices.readFailed === true && r.ctx.state.prices.rendered === true && r.ctx.pricesToSave() === null);

    const fin = K.sliceFn(OB_SRC, 'finish');
    const iCheck = fin.indexOf('const pricePlan = pricesToSave();');
    const iErr = fin.indexOf('if (pricePlan && pricePlan.error)');
    const iProfile = fin.indexOf("await setDoc(doc(db, 'companyProfile'");
    const iProv = fin.indexOf('const ok = await ensureProvisioned');
    const iSave = fin.indexOf('await savePrices(companyKey, pricePlan)');
    const iOnb = fin.indexOf('onboarded: true');
    ok('Finish checks typed prices before it writes anything', iCheck > 0 && iErr > iCheck && iErr < iProfile);
    ok('prices save after the company exists and before onboarded:true', iProv > 0 && iSave > iProv && iOnb > iSave);
  }

  section('6. the Job Templates editor');
  {
    ok('Job Templates shows a Company prices button', /data-jt-action="company-prices">Company prices<\/button>/.test(UI_SRC));
    ok('the button opens the editor', /case 'company-prices': openCompanyPrices\(\); break;/.test(UI_SRC));
    const ocpCtx = vm.createContext({ console: { warn() {} }, Promise, window: {} });
    const opened = [];
    const loads = [];
    ocpCtx.window.ScriptLoader = { load: (p) => { loads.push(p); if (/\.js/.test(p)) ocpCtx.window.NBDCompanyPrices = { openEditor: () => opened.push(1) }; return Promise.resolve(); } };
    vm.runInContext(K.sliceFn(UI_SRC, 'openCompanyPrices') + '\nthis.o = openCompanyPrices;', ocpCtx);
    ocpCtx.o();
    await new Promise((res) => setTimeout(res, 0));
    ok('first tap loads the stylesheet, then the editor, then opens it',
      j(loads) === j(['/pro/css/company-prices.css?v=1', '/pro/js/company-prices.js?v=3']) && opened.length === 1 &&
      loads.every((p) => fs.existsSync(path.join(ROOT, 'docs', p.replace(/\?.*$/, '')))));
    ocpCtx.o();
    ok('later taps open it without loading again', loads.length === 2 && opened.length === 2);
  }

  section('7. the one-time copy script (dry run only: it never reaches Firestore)');
  {
    const { spawnSync } = require('child_process');
    const SCRIPT = path.join(ROOT, 'scripts', 'copy-preset-prices-to-company.js');
    const run = (args) => spawnSync(process.execPath, [SCRIPT].concat(args), { encoding: 'utf8' });
    const win = {};
    win.window = win;
    const sb = { window: win, Date, Math, JSON, Set, Map, Object, Number, String, isFinite, console: { log() {}, warn() {}, info() {} } };
    ['job-templates-data.js', 'company-prices.js'].forEach((f) => vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, f), 'utf8'), sb));
    const want = win.NBDCompanyPrices.presetSnapshot(win.NBD_JOB_TEMPLATES);
    const dry = run(['--company', 'testCo']);
    const listed = {};
    dry.stdout.split('\n').forEach((l) => { const m = l.match(/^\s+(jt-[a-z0-9-]+-\d+) = \$(\S+)$/); if (m) listed[m[1]] = Number(m[2]); });
    ok('a dry run lists exactly what "Use the preset prices" saves', dry.status === 0 && Object.keys(want).length > 0 && j(listed) === j(Object.keys(want).sort().reduce((o, k) => { o[k] = want[k]; return o; }, {})));
    ok('a dry run says it wrote nothing', dry.stdout.indexOf('DRY RUN') >= 0);
    ok('it needs a company', run([]).status === 2);
    ok('a flag is never taken as the company', run(['--company', '--yes']).status === 2);
    ok('a path is never taken as the company', run(['--company', 'a/b']).status === 2);
  }

  section('8. "Copy preset prices" in the editor (one tap, from a phone)');
  {
    const w = {};
    w.window = w;
    const sb = { window: w, document: { getElementById: () => null }, console, Number, Math, Object, String, Array, isFinite, Date, Promise };
    vm.createContext(sb);
    vm.runInContext(K.read('docs/pro/js/job-templates-data.js'), sb, { filename: 'job-templates-data.js' });
    vm.runInContext(CP_SRC, sb, { filename: 'company-prices.js' });
    const CP = w.NBDCompanyPrices;
    const TPLS = w.NBD_JOB_TEMPLATES;
    const snap = CP.presetSnapshot(TPLS);
    const n = Object.keys(snap).length;

    // Another device already set one price; this device's cache has none of it.
    const c = bootCosts({ tenant: 'co-a', docs: { 'catalogCosts/co-a': { version: 1, costs: { 'sku-1': { material: 3 } }, jtCosts: { [RESEAL_KEY]: { material: 1, labor: 2 } }, jtRetail: {} } } });
    await c.CC.hydrate();
    c.docs['catalogCosts/co-a'].jtRetail = { [RESEAL_KEY]: 99 };
    const before = j({ costs: c.docs['catalogCosts/co-a'].costs, jtCosts: c.docs['catalogCosts/co-a'].jtCosts });
    const r1 = await CP.copyPresets(c.CC, TPLS);
    const doc1 = c.docs['catalogCosts/co-a'];
    ok('it fills every preset line the company has not priced', r1.ok === true && r1.filled === n - 1 && r1.kept === 1, j(r1));
    ok('a price set on another device since this one loaded is kept (it reads fresh first)', doc1.jtRetail[RESEAL_KEY] === 99);
    ok('the filled prices are exactly the presets', Object.keys(snap).filter((k) => k !== RESEAL_KEY).every((k) => doc1.jtRetail[k] === snap[k]));
    ok('costs and job-template costs are untouched', j({ costs: doc1.costs, jtCosts: doc1.jtCosts }) === before);
    ok('a company setup never asked is recorded as "preset"', doc1.priceSetup && doc1.priceSetup.mode === 'preset');
    const writes = c.fsStub.st.writes;
    const r2 = await CP.copyPresets(c.CC, TPLS);
    ok('a second tap changes nothing', r2.ok && r2.filled === 0 && c.fsStub.st.writes === writes, j(r2));

    const own = bootCosts({ tenant: 'co-b', docs: { 'catalogCosts/co-b': { version: 1, jtRetail: { [RESEAL_KEY]: 70 }, priceSetup: { mode: 'own', at: '2026-12-01T00:00:00.000Z' } } } });
    await CP.copyPresets(own.CC, TPLS);
    ok('a setup answer the company already gave is left as it is', own.docs['catalogCosts/co-b'].priceSetup.mode === 'own' && own.docs['catalogCosts/co-b'].jtRetail[RESEAL_KEY] === 70);

    const off = bootCosts({ tenant: 'co-c', docs: { 'catalogCosts/co-c': { version: 1 } } });
    await off.CC.hydrate();
    off.fsStub.st.failRead = true;
    const r3 = await CP.copyPresets(off.CC, TPLS);
    ok('when the fresh read fails, nothing is written (the cache is never trusted for this)', r3.ok === false && r3.reason === 'read' && off.fsStub.st.writes === 0, j(r3));

    const rep = bootCosts({ tenant: 'co-d', docs: { 'catalogCosts/co-d': { version: 1 } } });
    rep.fsStub.st.deny = true;
    const r4 = await CP.copyPresets(rep.CC, TPLS);
    ok('a refused write (a rep, or the rules) says it could not copy', r4.ok === false && r4.reason === 'write' && !rep.docs['catalogCosts/co-d'].jtRetail, j(r4));

    const lossy = bootCosts({ tenant: 'co-e', docs: { 'catalogCosts/co-e': { version: 1 } } });
    const realGet = lossy.fsStub.getDoc;
    let reads = 0;
    lossy.fsStub.getDoc = async (ref) => { const d = await realGet(ref); if (++reads >= 2) { const v = d.data() || {}; delete (v.jtRetail || {})[RESEAL_KEY]; return { exists: () => true, data: () => v }; } return d; };
    const r5 = await CP.copyPresets(lossy.CC, TPLS);
    ok('a value that does not read back from the server is reported, not called done', r5.ok === false && r5.reason === 'verify', j(r5));

    ok('unsetPresets counts what the button would fill', Object.keys(CP.unsetPresets(TPLS, { [RESEAL_KEY]: 1 })).length === n - 1 && Object.keys(CP.unsetPresets(TPLS, snap)).length === 0);
    ok('the editor offers the button and wires it', CP_SRC.indexOf('data-cp-action="copy-presets"') > 0 && CP_SRC.indexOf("a === 'copy-presets') copyNow()") > 0);
  }

  T.done();
})().catch((e) => { console.log('FATAL', e && e.stack); process.exitCode = 1; });
