'use strict';
/**
 * old-roof-rates-stop-2026-12-29.test.js (J-099, Joe "Yes to all three")
 *
 * A browser that had not read the company's settings priced a roof at the
 * starter rates built into the code, and said nothing. The Classic builder
 * always did. Both now stop and say why. Every rate below is made up and set
 * by this file; none is a company's.
 *
 *   node tests/old-roof-rates-stop-2026-12-29.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got))); }
}

const TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
const OWN = { economy: 1001, good: 1002, better: 1003, best: 1004, beyond: 1005 };
const UNREAD = /saved roof prices have not loaded/, CLASSIC = /older builder does not use your saved roof prices/;
const JS = 'docs/pro/js/';
const BASE = ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js',
  'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js'];

// The company's settings in the three states a browser can hold them in.
const settings = {
  read: () => ({ _companyProfileLoaded: true, _companyProfile: { pricing: { tierRates: Object.assign({}, OWN) } } }),
  readNoRates: () => ({ _companyProfileLoaded: true, _companyProfile: { pricing: { tierRates: {} } } }),
  savedCopy: () => ({ _companyProfileLoaded: false, _companyProfile: { pricing: { tierRates: Object.assign({}, OWN) } } }),
  unread: () => ({ _companyProfileLoaded: false, _companyProfile: { pricing: { tierRates: {} } } }),
};
function boot(profile, files, ids) {
  const nodes = {}, listeners = {}, toasts = [], asked = [];
  const mk = (tag) => {
    const cls = new Set();
    return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false, disabled: false, checked: false, attrs: {}, kids: [],
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); } },
      appendChild(c) { this.kids.push(c); if (c && c.id) nodes[c.id] = c; return c; }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      addEventListener() {}, removeEventListener() {}, insertAdjacentHTML() {}, querySelector: () => null, querySelectorAll: () => [], closest: () => null, focus() {}, remove() {}, scrollIntoView() {} };
  };
  (ids || []).forEach((i) => { nodes[i] = mk(); nodes[i].id = i; });
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const document = { head: mk('head'), body: mk('body'), createElement: mk, getElementById: (i) => nodes[i] || null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  const win = Object.assign({ document, localStorage, addEventListener: (n, f) => { (listeners[n] = listeners[n] || []).push(f); }, showToast: (m, k) => toasts.push([m, k]),
    _user: { uid: 'u1' }, _loadCompanyProfile: async () => {}, _ensureCompanyProfile: async () => { asked.push(1); return false; } }, profile);
  win.window = win;
  const sb = { window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: (f) => f(), Date, Math, JSON, Promise, CSS: { escape: String }, location: { origin: 'https://example.test', search: '' }, showToast: win.showToast };
  vm.createContext(sb);
  files.forEach((f) => vm.runInContext(read(JS + f), sb, { filename: f }));
  return { win, sb, nodes, toasts, asked, listeners, land: (p) => { Object.assign(win, p); (listeners['nbd:company-profile-loaded'] || []).forEach((f) => f()); } };
}
const said = (e) => e.toasts.map((t) => t[0]).join(' | ');

(async () => {
  console.log('THE RULE (estimate-builder-v2.js ratesStop)');
  {
    const stop = (p) => { const B = boot(p, BASE).win.EstimateBuilderV2; return typeof B.ratesStop === 'function' ? B.ratesStop() : null; };
    ok('settings read, with rates: priced', stop(settings.read()) === '');
    ok('settings read, no rates set: a company still gets the starters', stop(settings.readNoRates()) === '');
    ok('not read, but this browser holds the company\'s own saved copy: priced (no signal in the field)', stop(settings.savedCopy()) === '');
    ok('not read and no saved copy: stopped, in plain words', UNREAD.test(stop(settings.unread()) || ''), stop(settings.unread()));
    for (const bad of [null, {}, { pricing: null }, { pricing: { tierRates: null } }, { pricing: { tierRates: { better: 0 } } }, { pricing: { tierRates: { better: 'abc' } } }]) {
      ok('a saved copy of ' + JSON.stringify(bad) + ' holds no rate: stopped', UNREAD.test(stop({ _companyProfileLoaded: false, _companyProfile: bad }) || ''));
    }
    ok('a page with no company settings at all is left alone', stop({ _loadCompanyProfile: undefined }) === '');
    const e = boot(settings.unread(), BASE);
    e.win.EstimateBuilderV2.ratesStop && e.win.EstimateBuilderV2.ratesStop();
    const quiet = e.asked.length;
    e.win.EstimateBuilderV2.ratesStop && e.win.EstimateBuilderV2.ratesStop({ retry: true });
    ok('it asks for the settings again on a button, not on every paint', quiet === 0 && e.asked.length === 1, [quiet, e.asked.length]);
  }

  console.log('THE ESTIMATE BUILDER (estimate-v2-ui.js)');
  const V2 = BASE.concat(['job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'estimate-finalization.js', 'estimate-v2-ui.js']);
  const IDS = ['v2scopeList', 'v2total', 'v2mTotal', 'v2rollup', 'v2saveStatus', 'v2saveBtn', 'v2signStatus', 'v2shareStatus', 'v2deposit', 'estV2Modal', 'v2presentation'];
  const roof = (e, over) => {
    const st = e.win.EstimateV2UI.getState();
    Object.assign(st, { mode: 'per-sq', jobMode: 'cash', tier: 'better', county: '', scope: [{ code: 'RFG SYN' }], customer: { name: 'Test Person', email: 'a@example.test' }, leadId: 'L1' }, over || {});
    st.measurements = Object.assign({}, st.measurements, { rawSqft: 2000, pitch: 6, waste: 1.15 });
    e.saved = [];
    e.win._saveEstimate = async (p) => { e.saved.push(p); return 'est1'; };
    e.shown = [];
    e.win.NBDDocViewer = { open: (d) => e.shown.push(d) };
    e.nodes.estV2Modal.classList.add('open');
    return e;
  };
  const paint = (e) => { e.win.EstimateV2UI.applyImportedMeasurements({}); return { list: e.nodes.v2scopeList.innerHTML, total: e.nodes.v2total.textContent, bar: e.nodes.v2mTotal.textContent }; };
  {
    let e = roof(boot(settings.unread(), V2, IDS)), p = paint(e);
    ok('not read: the screen says why and shows no price', UNREAD.test(p.list) && p.total === '—' && p.bar === '—', [p.total, p.bar, p.list.slice(0, 160)]);
    await e.win.EstimateV2UI.save();
    ok('not read: Save writes nothing and says why', e.saved.length === 0 && UNREAD.test(e.nodes.v2saveStatus.textContent), [e.saved.length, e.nodes.v2saveStatus.textContent]);
    for (const f of ['retail-quote', 'single-quote', 'internal-view']) {
      e.toasts.length = 0; e.win.NBDMarginFloor = undefined;
      await e.win.EstimateV2UI.finalize(f);
      ok('not read: ' + f + ' does not open', e.shown.length === 0 && (UNREAD.test(said(e)) || /owner/.test(said(e))), said(e));
    }
    const v2src = read(JS + 'estimate-v2-ui.js'), at = v2src.indexOf('  function openPresentation()');
    ok('not read: Present stops before it reads a single package price', /_ratesStop\(estimate, true\);\s*if \(ratesOff\) \{[^}]*return; \}/.test(v2src.slice(at, v2src.indexOf('triTierTotals(estimate)', at))));
    const sg = v2src.indexOf('  async function sendForSignature('), ref = v2src.indexOf('  function _unpricedRefusal(');
    ok('not read: Send for signature stops before the customer card (the refusal Save and the deal link share)', /_ratesStop\(estimate, true\)/.test(v2src.slice(ref, ref + 400))
      && v2src.indexOf('_unpricedRefusal(effectiveEstimate())', sg) > sg && v2src.indexOf('_unpricedRefusal(effectiveEstimate())', sg) < v2src.indexOf('_ensureCustomer(', sg));
    ok('not read: Send to homeowner stops too', (await e.win.EstimateV2UI.sendToHomeowner()) === 'failed' && e.saved.length === 0 && UNREAD.test(e.nodes.v2shareStatus.textContent), e.nodes.v2shareStatus.textContent);

    e.toasts.length = 0; e.land(settings.read());
    ok('the settings land: the price comes back on its own, and it says so', !UNREAD.test(e.nodes.v2scopeList.innerHTML) && /^\$[\d,]+/.test(e.nodes.v2total.textContent) && /saved roof prices loaded/.test(said(e)), [e.nodes.v2total.textContent, said(e)]);
    const own = e.win.EstimateBuilderV2.calculatePerSq({ tier: 'better', rawSqft: 2000 }).rate;
    ok('...at the company\'s own rate', own === OWN.better, own);

    e = roof(boot(settings.read(), V2, IDS)); p = paint(e);
    ok('read: nothing on screen changes', !/data-rates-off/.test(p.list) && /^\$[\d,]+/.test(p.total), p.total);
    await e.win.EstimateV2UI.save();
    ok('read: Save works as before', e.saved.length === 1, [e.saved.length, e.nodes.v2saveStatus.textContent]);

    e = roof(boot(settings.unread(), V2, IDS), { mode: 'line-item' }); p = paint(e);
    ok('a line-item quote uses no package rate and is not stopped', !/data-rates-off/.test(p.list) && p.total !== '—', p.total);
    e = roof(boot(settings.unread(), V2, IDS), { jobMode: 'insurance' }); p = paint(e);
    ok('an insurance scope is not stopped', !/data-rates-off/.test(p.list) && p.total !== '—', p.total);

    // Saved with the rates read, reopened in a browser that has not read them.
    const src = roof(boot(settings.read(), V2, IDS)); paint(src); await src.win.EstimateV2UI.save();
    const doc = JSON.parse(JSON.stringify(Object.assign({ id: 'est1' }, src.saved[0])));
    e = roof(boot(settings.unread(), V2, IDS));
    e.win._estimates = [doc];
    e.win.EstimateV2UI._test.rehydrateFromSaved('est1');
    const eff = e.win.EstimateV2UI._test.effectiveEstimate();
    e.land({}); p = { list: e.nodes.v2scopeList.innerHTML, total: e.nodes.v2total.textContent };
    ok('a reopened, unchanged estimate keeps its saved price and is not stopped', eff.total === doc.grandTotal && !/data-rates-off/.test(p.list) && Number(p.total.replace(/[$,]/g, '')) === doc.grandTotal, [eff.total, doc.grandTotal, p.total]);
    e.win.EstimateV2UI.updateMeasurement('rawSqft', 2400);
    p = paint(e);
    ok('...until it is edited, when it would be priced again', UNREAD.test(p.list) && p.total === '—', p.total);
  }

  console.log('JOB TEMPLATES AND THE QUICK PROPOSAL');
  {
    const HOUSE = 'jt_fr_asphalt_better', opts = { taxOn: false, tier: 'better', permit: false, allowUnpriced: true, allowBelowFloor: true, measurements: { rawSqft: 2000, pitch: 6, waste: 1.15 } };
    const tryIt = async (p, id) => {
      const e = boot(p, BASE.concat(['job-templates-data.js', 'job-templates.js'])), saved = [];
      e.win._saveEstimate = async (x) => { saved.push(x); return 'e1'; };
      let err = null;
      try { await e.win.JobTemplates.createEstimate([{ templateId: id }], opts); } catch (x) { err = x; }
      return { err, saved };
    };
    let r = await tryIt(settings.unread(), HOUSE);
    ok('not read: a roof template is refused and nothing is saved', !!r.err && UNREAD.test(r.err.ratesOff || '') && r.saved.length === 0, [r.err && r.err.message, r.saved.length]);
    r = await tryIt(settings.read(), HOUSE);
    ok('read: it saves', !r.err && r.saved.length === 1, r.err && r.err.message);
    r = await tryIt(settings.unread(), 'jt_rr_pipe_boot_1');
    ok('not read: a repair template uses no package rate and still saves', !r.err && r.saved.length === 1, r.err && r.err.message);

    const ui = read(JS + 'job-templates-ui.js'), body = (n) => ui.slice(ui.indexOf('  function ' + n + '('), ui.indexOf('\n  }\n', ui.indexOf('  function ' + n + '(')));
    for (const n of ['goPreview', 'sendViaQuickQuote', 'doCreateEstimate']) ok('the template screen asks before ' + n, /ratesOffNow\(\)/.test(body(n)));
    ok('the refused save shows the reason, not "try again"', /e\.ratesOff \? e\.ratesOff/.test(ui));
    const qp = read(JS + 'quick-proposal.js'), flip = qp.slice(qp.indexOf('async function flip()'), qp.indexOf('S.model = buildModel();'));
    ok('the Quick Proposal stops before it draws the customer\'s paper', /t\.paper\.ratesOff/.test(flip) && /ratesOff:/.test(ui.slice(ui.indexOf('function quickPaper('))));
  }

  console.log('THE CLASSIC BUILDER (estimates.js)');
  {
    const F = { estRawSqft: '2000', estPitch: '1|flat', estWaste: '1', estAddr: '1 Test St', estOwner: 'Test Person' };
    const classic = (p, tier) => {
      const e = boot(p, ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'estimate-builder-v2.js'], ['estReviewBody', 'estTierGrid'].concat(Object.keys(F)));
      Object.keys(F).forEach((k) => { e.nodes[k].value = F[k]; });
      Object.assign(e.sb, { estData: {}, selectedTier: tier || 'better', R: { deckPct: 0.15 }, estCurrentStep: 4, lookupTaxRate: undefined });
      delete e.sb.lookupTaxRate;
      e.shown = []; e.win.NBDDocViewer = { open: (d) => e.shown.push(d) };
      e.saved = []; e.win._saveEstimate = async (x) => { e.saved.push(x); };
      e.win._estLinkedLeadId = 'L1';
      vm.runInContext(read(JS + 'estimates.js'), e.sb, { filename: 'estimates.js' });
      e.sb.cancelEstimate = () => {};
      e.sb.buildReview();
      return e;
    };
    const starters = (e) => Object.assign({}, e.win.NBD_ESTIMATE_CONFIG.TIER_RATES);
    let e = classic(settings.read());
    ok('company rates differ from the ones it knows: the review says so and shows no price', CLASSIC.test(e.nodes.estReviewBody.innerHTML) && !/\$\d/.test(e.nodes.estReviewBody.innerHTML), e.nodes.estReviewBody.innerHTML.slice(0, 200));
    ok('...nor on the package cards', TIERS.every((t) => (e.nodes['price-' + t] || {}).textContent === '—' && (e.nodes['rate-' + t] || {}).hidden === true), TIERS.map((t) => (e.nodes['price-' + t] || {}).textContent));
    await e.sb.saveEstimate(); await e.sb.exportEstimate();
    ok('...and it will not save or print', e.saved.length === 0 && e.shown.length === 0 && CLASSIC.test(said(e)), [e.saved.length, e.shown.length, said(e)]);

    e = classic(settings.unread());
    await e.sb.saveEstimate(); await e.sb.exportEstimate();
    ok('settings not read: it stops for that reason', e.saved.length === 0 && e.shown.length === 0 && UNREAD.test(said(e)) && UNREAD.test(e.nodes.estReviewBody.innerHTML), said(e));

    e.win.EstimateBuilderV2 = undefined; e.sb.buildReview();
    ok('...also when the new builder\'s engine did not load', CLASSIC.test(e.nodes.estReviewBody.innerHTML));

    e = classic(settings.readNoRates());
    ok('a company that set no rates still prices, on the review and the cards', /Estimate Total/.test(e.nodes.estReviewBody.innerHTML) && /^\$/.test(e.nodes['price-better'].textContent) && e.nodes['rate-better'].hidden === false);
    await e.sb.saveEstimate();
    ok('...and still saves', e.saved.length === 1, said(e));
    const same = settings.read(); same._companyProfile.pricing.tierRates = starters(e);
    e = classic(same);
    await e.sb.saveEstimate();
    ok('a company whose saved rates are the ones it knows still saves', e.saved.length === 1, said(e));
    const one = settings.read(); one._companyProfile.pricing.tierRates = { beyond: OWN.beyond };
    e = classic(one, 'better'); const b = classic(one, 'beyond');
    ok('only the package whose rate differs is stopped', /Estimate Total/.test(e.nodes.estReviewBody.innerHTML) && CLASSIC.test(b.nodes.estReviewBody.innerHTML));
    ok('reopening an old one does not then say "review and save"', /showEstStep\(4\);\n\s*if \(window\.classicRatesStop\?\.\(selectedTier\)\) return;/.test(read(JS + 'dashboard-widgets.js')));
  }

  console.log('NO PRICE IN THE WORDS');
  {
    const words = [read(JS + 'estimate-builder-v2.js').match(/RATES_STOP = '(.*)';/), read(JS + 'estimates.js').match(/CLASSIC_RATES_STOP = '(.*)';/)].map((m) => (m ? m[1] : ''));
    ok('neither warning holds a figure', words.every((w) => w && !/\d/.test(w)), words);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(1); });
