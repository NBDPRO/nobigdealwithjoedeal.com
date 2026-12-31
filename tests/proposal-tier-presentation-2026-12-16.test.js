/**
 * tests/proposal-tier-presentation-2026-12-16.test.js — the package presenter
 * (Joe, 2026-12-16, Board J-024).
 *
 * A company setting for the order the HOMEOWNER sees the packages in (today's
 * cheapest-first, or top-down: highest tier first) and which priced packages
 * a proposal shows. Engine order (estimate-config.js TIER_ORDER) and every
 * price stay exactly as they are.
 *
 * Proves, on the REAL files run in a vm:
 *   A. tenant-rules.js presentTierKeys / presentTiers: default = input order,
 *      unchanged; top-down = highest first; package choice filters; the
 *      quoted package is always kept; a filter that would empty the list
 *      shows everything; junk keys and settings are ignored.
 *   B. functions/tenant-ops-logic.js proposalTierKeysFor gives the same
 *      answer as the client for every case (server twin).
 *   C. The deal page (close-board.js): default byte-identical; top-down card
 *      order; package choice shows only those packages and only their prices
 *      ride in the data island; prices and the per-package deposit line
 *      (deposit-rule.js) unchanged; no cost / margin on the page.
 *   D. The retail quote (estimate-finalization.js): same three properties,
 *      the selected package kept.
 *   E. The options sheet (document-generator-library.js renderProposalOptions):
 *      same, the quoted package kept.
 *   F. The shared estimate (functions/portal.js getEstimateForView block +
 *      estimate-view.js): the server sends the order and drops hidden
 *      packages; the page prints in that order; without it, as before.
 *   G. Settings → Business rules: the Proposals block renders and collect()
 *      writes proposalOrder / proposalTiers (all ticked = null = all).
 *
 * Dependency-free. Run: node tests/proposal-tier-presentation-2026-12-16.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + String(detail).slice(0, 400) : '')); }
}
function section(t) { console.log('\n' + t); }
const J = (v) => JSON.stringify(v);

const FIVE = ['economy', 'good', 'better', 'best', 'beyond'];
const TOP_DOWN = FIVE.slice().reverse();
// Words a customer page must never print (cost / margin).
const COST_RE = /\b(margin|cost basis|costBasis|our cost|contractor cost|markup)\b/i;

function text(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;|’/g, "'").replace(/&amp;/g, '&').replace(/&middot;/g, '·').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
}
// data-* tier keys in document order.
function tierAttrOrder(html, attr) {
  const re = new RegExp(attr + '="([a-z]+)"', 'g');
  const out = []; let m;
  while ((m = re.exec(html))) if (out.indexOf(m[1]) === -1) out.push(m[1]);
  return out;
}

// ═══ A. the pure presenter ══════════════════════════════════════════════
const TR = require(path.join(ROOT, 'docs/pro/js/tenant-rules.js'));
const TOPS = require(path.join(ROOT, 'functions/tenant-ops-logic.js'));
section('A. tenant-rules.js presentTierKeys');
{
  const P = TR.presentTierKeys;
  ok('exported: presentTierKeys, presentTiers, proposalSettings', typeof P === 'function' && typeof TR.presentTiers === 'function' && typeof TR.proposalSettings === 'function');
  ok('no settings: the keys exactly as given (today\'s order)', J(P(FIVE, null)) === J(FIVE) && J(P(['good', 'better', 'best'], {})) === J(['good', 'better', 'best']));
  ok('standard keeps the input order even if it is not canonical', J(P(['best', 'good'], { order: 'standard' })) === J(['best', 'good']));
  ok('top-down: highest tier first', J(P(FIVE, { order: 'topDown' })) === J(TOP_DOWN));
  ok('top-down of three priced: Elite, Preferred, Standard keys', J(P(['good', 'better', 'best'], { order: 'topDown' })) === J(['best', 'better', 'good']));
  ok('package choice: only those (three of five)', J(P(FIVE, { show: ['good', 'better', 'best'] })) === J(['good', 'better', 'best']));
  ok('package choice + top-down', J(P(FIVE, { order: 'topDown', show: ['economy', 'better', 'beyond'] })) === J(['beyond', 'better', 'economy']));
  ok('the quoted package is always kept', J(P(FIVE, { show: ['good', 'better'] }, 'beyond')) === J(['good', 'better', 'beyond']));
  ok('a chosen package that is not priced does not appear', J(P(['good', 'better'], { show: ['better', 'best'] })) === J(['better']));
  ok('a choice that would show nothing shows every priced package', J(P(['good', 'better'], { show: ['beyond'] })) === J(['good', 'better']));
  ok('junk keys and duplicates dropped', J(P(['good', 'platinum', 'good', 'best'], null)) === J(['good', 'best']));
  ok('unknown order value = standard', J(P(['good', 'best'], { order: 'sideways' })) === J(['good', 'best']));
  ok('empty / non-array input → []', J(P([], { order: 'topDown' })) === '[]' && J(P(null, null)) === '[]');
  ok('the input array is not mutated', (() => { const a = FIVE.slice(); P(a, { order: 'topDown' }); return J(a) === J(FIVE); })());
}

// ═══ B. server twin ════════════════════════════════════════════════════
section('B. functions/tenant-ops-logic.js proposalTierKeysFor = the client answer');
{
  const settingsCases = [
    null, {}, { proposalOrder: 'topDown' }, { proposalOrder: 'standard' }, { proposalOrder: 'nope' },
    { proposalTiers: ['good', 'better', 'best'] }, { proposalTiers: [] }, { proposalTiers: ['beyond'] },
    { proposalOrder: 'topDown', proposalTiers: ['economy', 'best'] }, { proposalTiers: 'good' }, { proposalTiers: ['platinum'] },
  ];
  const keyCases = [FIVE, ['good', 'better', 'best'], ['better'], [], ['best', 'good'], ['good', 'x', 'good']];
  const keeps = [undefined, 'better', 'beyond', 'economy'];
  let same = 0, total = 0; let firstDiff = '';
  settingsCases.forEach((tiers) => keyCases.forEach((keys) => keeps.forEach((keep) => {
    const profile = tiers ? { businessRules: { tiers } } : null;
    const c = TR.presentTierKeys(keys, { order: tiers && tiers.proposalOrder, show: tiers && tiers.proposalTiers }, keep);
    const s = TOPS.proposalTierKeysFor(keys, profile, keep);
    total++;
    if (J(c) === J(s)) same++; else if (!firstDiff) firstDiff = J({ tiers, keys, keep, c, s });
  })));
  ok('client and server agree on all ' + total + ' cases', same === total, firstDiff);
  ok('server settings: default standard / all', J(TOPS.proposalSettingsFor(null)) === J({ order: 'standard', show: null }));
  ok('server settings: read from businessRules.tiers', J(TOPS.proposalSettingsFor({ businessRules: { tiers: { proposalOrder: 'topDown', proposalTiers: ['best', 'good'] } } })) === J({ order: 'topDown', show: ['good', 'best'] }));
}

// ═══ C. the deal page ══════════════════════════════════════════════════
function memLS() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
function loadCB() {
  const win = { addEventListener() {}, _user: null };
  win.window = win;
  const doc = { getElementById: () => null, addEventListener() {}, querySelector: () => null };
  win.document = doc;
  const c = { window: win, document: doc, console: { log() {}, warn() {}, error() {} }, localStorage: memLS(), setTimeout, clearTimeout, navigator: {}, Date, Math, JSON, Intl };
  vm.createContext(c);
  ['docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js', 'docs/pro/js/estimate-config.js', 'docs/pro/js/tenant-rules.js',
    'docs/assets/js/financing-band.js', 'docs/pro/js/deal-packet.js'].forEach((f) => vm.runInContext(read(f), c, { filename: f }));
  win._brand = () => ({ legalName: 'No Big Deal Home Solutions', contact: { phone: '(859) 420-7382' } });
  vm.runInContext(read('docs/pro/js/close-board.js'), c, { filename: 'close-board.js' });
  return { CB: win.CloseBoard, win };
}
const PRICES = { economy: 9680, good: 12100, better: 14520, best: 16940, beyond: 19360 };
section('C. close-board.js — the homeowner\'s deal page');
{
  const { CB, win } = loadCB();
  const tierOf = (p) => ({ price: p, description: '', lineItems: [] });
  const deal = () => ({
    id: 'dr_test01', customerName: 'Pat', address: '1 Test St, Milford, OH 45150', repName: 'Joe', repEmail: 'rep@example.test',
    tiers: Object.fromEntries(FIVE.map((t) => [t, tierOf(PRICES[t])])), packet: 'paperwork',
    expiresAt: '2027-01-01T00:00:00.000Z',
  });
  const island = (html) => { const m = html.match(/<script type="application\/json" id="nbd-deal-data">([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]) : null; };
  const stable = (h) => h.replace(/min="\d{4}-\d{2}-\d{2}"/g, 'min=""');
  win._companyProfile = null;
  const base = CB.generatePageHTML(deal());
  ok('deal page renders (positive control)', /data-deal-tier="better"/.test(base), base.slice(0, 200));
  ok('default: cheapest first, all five packages', J(tierAttrOrder(base, 'data-deal-tier')) === J(FIVE), J(tierAttrOrder(base, 'data-deal-tier')));
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'standard' } } };
  ok('"current order" saved: page byte-identical to no setting', stable(CB.generatePageHTML(deal())) === stable(base));

  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'topDown' } } };
  const td = CB.generatePageHTML(deal());
  ok('top-down: Beyond, Elite, Preferred, Standard, Economy', J(tierAttrOrder(td, 'data-deal-tier')) === J(TOP_DOWN), J(tierAttrOrder(td, 'data-deal-tier')));
  const sortedPrices = (o) => J(Object.keys(o).sort().map((k) => [k, o[k]]));
  ok('top-down: every price unchanged (data island)', sortedPrices(island(td).prices) === sortedPrices(island(base).prices) && sortedPrices(island(td).prices) === sortedPrices(PRICES), J(island(td)));
  ok('top-down: each card keeps its own price', FIVE.every((t) => new RegExp('data-deal-tier="' + t + '">[\\s\\S]*?' + ('$' + PRICES[t].toLocaleString('en-US')).replace(/[$]/g, '\\$')).test(td)));
  const depCount = (h) => (h.match(/class="tier-deposit"/g) || []).length;
  ok('top-down: the deposit line (deposit-rule.js) on every package, same text as today', depCount(td) === 5
    && J((td.match(/class="tier-deposit">[^<]*<strong>[^<]*/g) || []).sort()) === J((base.match(/class="tier-deposit">[^<]*<strong>[^<]*/g) || []).sort()));

  win._companyProfile = { businessRules: { tiers: { proposalTiers: ['good', 'better', 'best'] } } };
  const three = CB.generatePageHTML(deal());
  ok('package choice: only Standard / Preferred / Elite on the page', J(tierAttrOrder(three, 'data-deal-tier')) === J(['good', 'better', 'best']), J(tierAttrOrder(three, 'data-deal-tier')));
  ok('package choice: the hidden packages\' prices are not in the page', J(island(three).prices) === J({ good: 12100, better: 14520, best: 16940 }) && !/\$9,680|\$19,360/.test(three));
  ok('package choice: three deposit lines', depCount(three) === 3);
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'topDown', proposalTiers: ['good', 'better', 'best'] } } };
  ok('package choice + top-down: Elite, Preferred, Standard', J(tierAttrOrder(CB.generatePageHTML(deal()), 'data-deal-tier')) === J(['best', 'better', 'good']));
  win._companyProfile = { businessRules: { tiers: { proposalTiers: ['beyond'] } } };
  const d2 = deal(); delete d2.tiers.beyond;
  ok('a choice with no priced package left shows every priced package', J(tierAttrOrder(CB.generatePageHTML(d2), 'data-deal-tier')) === J(['economy', 'good', 'better', 'best']));
  ok('no cost or margin words on any variant', ![base, td, three].some((h) => COST_RE.test(text(h))));
  ok('no monthly payment figure on the page (no financing set up)', ![base, td, three].some((h) => /\/mo\b|a month for/i.test(text(h))));
  win._companyProfile = null;
}

// ═══ D. the retail quote ═══════════════════════════════════════════════
function loadFin() {
  const win = { _brand: () => ({ legalName: 'No Big Deal Home Solutions' }) };
  win.window = win;
  const sb = { window: win, document: { getElementById() { return null; } }, console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Intl, Number, String };
  vm.createContext(sb);
  ['docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js', 'docs/pro/js/estimate-config.js', 'docs/pro/js/tenant-rules.js', 'docs/pro/js/estimate-finalization.js']
    .forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
  return { FIN: win.EstimateFinalization, win };
}
const LABEL_UP = { economy: 'ECONOMY', good: 'STANDARD', better: 'PREFERRED', best: 'ELITE', beyond: 'BEYOND' };
function quoteOrder(html) {
  const t = text(html);
  return FIVE.map((k) => ({ k, i: t.indexOf(LABEL_UP[k] + ' ') })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i).map((x) => x.k);
}
section('D. estimate-finalization.js — the retail quote\'s package cards');
{
  const { FIN, win } = loadFin();
  const EST = { total: 19800, lines: [{ name: 'Shingles', category: 'roofing', quantity: 30, unit: 'SQ' }] };
  const TIERS5 = { economy: { total: 13200 }, good: { total: 16500 }, better: { total: 19800 }, best: { total: 23100 }, beyond: { total: 26400 }, recommended: 'better' };
  // The estimate number is minted per call (Date.now()); everything else is stable.
  const q = () => { const o = FIN.formatRetailQuote(EST, { tiers: JSON.parse(J(TIERS5)) }); return String(o.html || o).replace(/NBD-\d+/g, 'NBD-#'); };
  win._companyProfile = null;
  const base = q();
  ok('quote renders five cards cheapest first (positive control)', J(quoteOrder(base)) === J(FIVE), J(quoteOrder(base)));
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'standard', proposalTiers: null } } };
  ok('"current order" saved: quote byte-identical', q() === base);
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'topDown' } } };
  const td = q();
  ok('top-down: highest package first', J(quoteOrder(td)) === J(TOP_DOWN), J(quoteOrder(td)));
  const amounts = (h) => (text(h).match(/\$[\d,]+(\.\d\d)?/g) || []).sort();
  ok('top-down: the same dollar figures, only moved', J(amounts(td)) === J(amounts(base)));
  win._companyProfile = { businessRules: { tiers: { proposalTiers: ['good', 'best'] } } };
  const pick = q();
  ok('package choice: Standard, Elite + the selected Preferred kept', J(quoteOrder(pick)) === J(['good', 'better', 'best']), J(quoteOrder(pick)));
  ok('package choice: the selected card still marked, Payment Terms still the selected total', /✓ Selected/.test(pick) && /Payment Terms/.test(pick) && /\$19,800/.test(text(pick)));
  ok('package choice: hidden packages\' prices gone', !/\$13,200|\$26,400/.test(text(pick)));
  ok('no cost or margin words', ![base, td, pick].some((h) => COST_RE.test(text(h))));
  win._companyProfile = null;
}

// ═══ E. the options sheet ══════════════════════════════════════════════
function loadLib() {
  const brand = { legalName: 'No Big Deal Home Solutions', colors: {}, contact: { mailingAddress: '4400 Test Pike, Cincinnati, OH 45202' } };
  const win = { _brand: () => brand, _leadDoc: null };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const sb = { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: noop, head: noop(), body: noop() },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl };
  vm.createContext(sb);
  ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js', 'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js']
    .forEach((f) => vm.runInContext(read('docs/pro/js/' + f), sb, { filename: f }));
  return { DG: win.NBDDocGen, win };
}
section('E. document-generator-library.js — "Your Roofing Options"');
{
  const { DG, win } = loadLib();
  const data = { homeownerName: 'Pat Test', address: '902 Ridge Rd, Cincinnati, OH 45230', jobType: 'retail', tierPrices: PRICES, selectedTier: 'better' };
  const r = () => DG.renderProposalOptions(JSON.parse(J(data)));
  win._companyProfile = null;
  const base = r();
  ok('options renders five packages cheapest first (positive control)', J(tierAttrOrder(base, 'data-tier')) === J(FIVE), J(tierAttrOrder(base, 'data-tier')));
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'standard' } } };
  ok('"current order" saved: byte-identical', r() === base);
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'topDown' } } };
  const td = r();
  ok('top-down: highest package first', J(tierAttrOrder(td, 'data-tier')) === J(TOP_DOWN), J(tierAttrOrder(td, 'data-tier')));
  const card = (h, t) => text((h.match(new RegExp('data-tier="' + t + '">([\\s\\S]*?)</dl></div>')) || [])[1] || '');
  ok('top-down: every card identical to today (price, warranty, payment line)', FIVE.every((t) => card(td, t) === card(base, t) && card(base, t).length > 0));
  ok('each card still states its deposit-rule.js payment line', FIVE.every((t) => /Payment /.test(card(td, t))));
  win._companyProfile = { businessRules: { tiers: { proposalTiers: ['good', 'best'] } } };
  const pick = r();
  ok('package choice: Standard, Elite + the quoted Preferred kept', J(tierAttrOrder(pick, 'data-tier')) === J(['good', 'better', 'best']), J(tierAttrOrder(pick, 'data-tier')));
  ok('package choice: hidden packages\' prices gone', !/\$9,680|\$19,360/.test(text(pick)));
  ok('no cost or margin words', ![base, td, pick].some((h) => COST_RE.test(text(h))));
  win._companyProfile = null;
}

// ═══ F. the shared estimate (server block + page) ══════════════════════
async function sectionF() {
section('F. getEstimateForView + estimate-view.js — the shared estimate link');
  const portalSrc = read('functions/portal.js');
  const fnAt = portalSrc.indexOf('exports.getEstimateForView');
  const start = portalSrc.indexOf('// Full white-label (2026-07-19): the renderer hardcoded', fnAt);
  const end = portalSrc.indexOf('res.status(200).json({ estimate: safeEstimate, company })', start);
  const slice = (fnAt >= 0 && start > fnAt && end > start) ? portalSrc.slice(start, end) : null;
  ok('getEstimateForView tenant block found', !!slice);
  const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
  const run = async (profile, tiers, tier) => {
    const db = { doc(p) { return { get: async () => {
      if (p.startsWith('leads/')) return { exists: true, data: () => ({ companyId: NBD_UID }) };
      if (p.startsWith('companyProfile/')) return { exists: !!profile, data: () => profile };
      return { exists: false, data: () => undefined };
    } }; } };
    const safeEstimate = { tier, tiers: tiers ? JSON.parse(J(tiers)) : null };
    const sb = { db, tok: { leadId: 'L1', ownerUid: NBD_UID }, tokLead: { companyId: NBD_UID }, PORTAL_NBD_OWNER_UID: NBD_UID,
      PORTAL_TIERS: FIVE, logger: { warn() {} }, String, RegExp, safeEstimate, est: {}, estSnap: { id: 'e1' }, estimatePageNextStep: async () => null,
      require: (m) => (m === './tenant-ops-logic' ? TOPS : (() => { throw new Error('unexpected require ' + m); })()) };
    await vm.runInNewContext('(async () => {\n' + slice + '\n})()', sb, { filename: 'portal-getEstimateForView-tiers.js' });
    return safeEstimate;
  };
  const T5 = Object.fromEntries(FIVE.map((k) => [k, { grandTotal: PRICES[k] }]));
  {
    if (slice) {
      let e = await run(null, T5, 'better');
      ok('no profile: every tier, cheapest first, totals unchanged', J(e.tierOrder) === J(FIVE) && J(e.tiers) === J(T5), J(e));
      e = await run({ businessRules: { tiers: { proposalOrder: 'topDown' } } }, T5, 'better');
      ok('top-down: tierOrder highest first, totals unchanged', J(e.tierOrder) === J(TOP_DOWN) && FIVE.every((k) => e.tiers[k].grandTotal === PRICES[k]), J(e));
      e = await run({ businessRules: { tiers: { proposalTiers: ['good', 'best'] } } }, T5, 'better');
      ok('package choice: only good / best + the selected better are sent', J(e.tierOrder) === J(['good', 'better', 'best']) && J(Object.keys(e.tiers)) === J(['good', 'better', 'best']), J(e));
      e = await run({ businessRules: { tiers: { proposalOrder: 'topDown' } } }, null, null);
      ok('no tier cards: nothing added', e.tiers === null && e.tierOrder === undefined, J(e));
    }

    // The page.
    function renderPage(estimate) {
      let html = '';
      const root = { set innerHTML(v) { html = v; }, get innerHTML() { return html; }, querySelector() { return null; }, addEventListener() {} };
      const doc = { getElementById: (id) => (id === 'evRoot' ? root : null), addEventListener() {}, documentElement: { style: { setProperty() {} } }, body: null, title: '' };
      const win = { location: { hostname: 'example.test', search: '?token=tok_1&estimateId=est_1' } };
      win.window = win;
      const fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ estimate, company: { name: '', isNbd: true } }) });
      const sb = { window: win, document: doc, location: win.location, URLSearchParams, fetch, history: { back() {} }, console: { log() {}, warn() {}, error() {} }, Promise, Date, Math, JSON, Intl, Number, String };
      vm.createContext(sb);
      vm.runInContext(read('docs/pro/js/estimate-view.js'), sb, { filename: 'estimate-view.js' });
      return new Promise((r) => setTimeout(() => r(html), 20));
    }
    const evOrder = (h) => { const t = text(h); return ['Economy', 'Standard', 'Preferred', 'Elite', 'Beyond'].map((l, i) => ({ k: FIVE[i], i: t.indexOf(l + ' $') })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i).map((x) => x.k); };
    const est = (extra) => Object.assign({ tier: 'better', total: 14520, tiers: T5, lines: [] }, extra || {});
    const legacy = await renderPage(est());
    ok('page without tierOrder: cheapest first, as before (positive control)', J(evOrder(legacy)) === J(FIVE), J(evOrder(legacy)) + ' ' + text(legacy).slice(0, 300));
    const td = await renderPage(est({ tierOrder: TOP_DOWN }));
    ok('page with the server\'s top-down order: highest first', J(evOrder(td)) === J(TOP_DOWN), J(evOrder(td)));
    const three = await renderPage(est({ tierOrder: ['good', 'better', 'best'], tiers: { good: T5.good, better: T5.better, best: T5.best } }));
    ok('page with three sent: only those three', J(evOrder(three)) === J(['good', 'better', 'best']), J(evOrder(three)));
    const junk = await renderPage(est({ tierOrder: ['platinum'] }));
    ok('a junk tierOrder falls back to cheapest first', J(evOrder(junk)) === J(FIVE), J(evOrder(junk)));
    ok('no cost or margin words on the page', ![legacy, td, three].some((h) => COST_RE.test(text(h))));
  }
}

// ═══ G. Settings → Business rules → Proposals ═══════════════════════════
// A tiny DOM over the panel's own markup: inputs/textareas parsed from the
// HTML the editor writes, with the two selector shapes collect() uses.
function mkHost() {
  const host = { attrs: {}, _html: '', els: [] };
  Object.defineProperty(host, 'innerHTML', {
    get() { return this._html; },
    set(v) {
      this._html = v;
      this.els = [];
      const re = /<(input|textarea)\b([^>]*)>/g; let m;
      while ((m = re.exec(v))) {
        const attrs = {}; const ar = /([a-zA-Z-]+)(?:="([^"]*)")?/g; let a;
        while ((a = ar.exec(m[2]))) attrs[a[1]] = a[2] == null ? '' : a[2];
        this.els.push({ tag: m[1], attrs, checked: 'checked' in attrs, value: attrs.value || '', disabled: false,
          getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } });
      }
    },
  });
  const match = (el, sel) => {
    const tag = (sel.match(/^([a-z]+)/) || [])[1];
    if (tag && el.tag !== tag) return false;
    const conds = sel.match(/\[([a-z-]+)="([^"]*)"\]/g) || [];
    return conds.every((c) => { const [, k, v] = c.match(/\[([a-z-]+)="([^"]*)"\]/); return el.attrs[k] === v; });
  };
  host.setAttribute = (k, v) => { host.attrs[k] = String(v); };
  host.removeAttribute = (k) => { delete host.attrs[k]; };
  host.getAttribute = (k) => (k in host.attrs ? host.attrs[k] : null);
  host.querySelectorAll = (sel) => (sel === 'input, textarea' ? host.els : host.els.filter((e) => match(e, sel)));
  host.querySelector = (sel) => (sel === '.tr-actions' ? { innerHTML: '' } : (host.els.find((e) => match(e, sel)) || null));
  return host;
}
function sectionG() {
  section('G. Settings → Business rules: the Proposals block');
  const host = mkHost();
  // Signed in as the platform owner (NBD: all five packages offered).
  const win = { _user: { uid: '1phDvAVXHSg82wDLegAbQFq14Ci1' }, _userClaims: {}, _companyProfileLoaded: true, addEventListener() {} };
  win.window = win;
  const sb = { window: win, document: { getElementById: (id) => (id === 'tenantRulesPanel' ? host : null), addEventListener() {} }, setTimeout() {}, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sb);
  ['docs/pro/js/estimate-config.js', 'docs/pro/js/tenant-rules.js'].forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
  vm.runInContext(read('docs/pro/js/tenant-rules-settings.js'), sb, { filename: 'tenant-rules-settings.js' });
  const S = win.NBDTenantRulesSettings;
  win._companyProfile = null;
  S.render();
  ok('panel renders with a Proposals block', host.getAttribute('data-state') === 'ready' && /id="tenantRulesProposal"/.test(host.innerHTML) && />Proposals</.test(host.innerHTML));
  const radios = host.querySelectorAll('input[data-tr="proposalOrder"]');
  ok('two order choices; "current order" chosen by default', radios.length === 2 && radios.find((r) => r.checked).value === 'standard');
  const boxes = host.querySelectorAll('input[data-tr="proposalShow"]');
  ok('a show box per package, all ticked by default', boxes.length === 5 && boxes.every((b) => b.checked));
  let out = S.collect();
  ok('default collect: proposalOrder standard, proposalTiers null (= all)', out && out.rules && out.rules.tiers.proposalOrder === 'standard' && out.rules.tiers.proposalTiers === null, J(out && out.rules && out.rules.tiers));
  ok('collect still writes the rest of the rules (enabled / deposit)', J(out.rules.tiers.enabled) === J(FIVE) && !!out.rules.deposit, J(out.rules.tiers.enabled));
  radios.forEach((r) => { r.checked = r.value === 'topDown'; });
  boxes.forEach((b) => { b.checked = ['good', 'better', 'best'].indexOf(b.getAttribute('data-tier')) !== -1; });
  out = S.collect();
  ok('top-down + three packages collected', out.rules.tiers.proposalOrder === 'topDown' && J(out.rules.tiers.proposalTiers) === J(['good', 'better', 'best']), J(out.rules.tiers));
  boxes.forEach((b) => { b.checked = false; });
  out = S.collect();
  ok('no package ticked: refused with a message', !!(out && out.error) && /at least one package/i.test(out.error));
  // A saved setting paints back.
  win._companyProfile = { businessRules: { tiers: { proposalOrder: 'topDown', proposalTiers: ['better', 'best'] } } };
  S.render();
  const r2 = host.querySelectorAll('input[data-tr="proposalOrder"]');
  const b2 = host.querySelectorAll('input[data-tr="proposalShow"]');
  ok('saved settings paint back (top-down, two ticked)', r2.find((r) => r.checked).value === 'topDown'
    && J(b2.filter((b) => b.checked).map((b) => b.getAttribute('data-tier'))) === J(['better', 'best']));
  ok('the editor has no inline handlers or style attributes (CSP)', !/\son[a-z]+=|style="/i.test(host.innerHTML));
}

(async () => {
  try { await sectionF(); } catch (e) { ok('section F ran', false, e && e.stack); }
  try { sectionG(); } catch (e) { ok('section G ran', false, e && e.stack); }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) console.log('FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(failed ? 1 : 0);
})();
