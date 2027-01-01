/**
 * tests/package-add-ons-2026-12-29.test.js — add-ons a homeowner ticks on the
 * deal page, on a PER-SQUARE package.
 *
 * Until this date they were refused: the paper printed one line and the builder
 * dropped an accepted add-on on its next save. One rule, checked on the real
 * files: the total the page showed is the total on every surface, in cents, and
 * on paper the package, each add-on and the add-ons' tax add up to it.
 *
 *   A. the estimate is made by the real builder (estimate-v2-ui.js, per square)
 *   B. link → page → accept, on the estimate's own package and on another one
 *   C. the papers: rows, contract lines, estimate page, on-screen and PDF quote,
 *      invoice (both copies), deposit draft; no internal cost row on any
 *   D. reopened in the builder: as saved, edited, another package, insurance
 *   E. no accepted add-on: every paper is what it was
 *   F. who is still refused
 *
 * Rates are made up. Zero deps, zero network.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const kit = require('./lib/doc-evidence-kit');
const DC = require(path.join(FN, 'deal-choices.js'));
const DAT = require(path.join(FN, 'deal-accepted-tier.js'));
const SP = require(path.join(FN, 'signed-price.js'));
const CER = require(path.join(FN, 'customer-estimate-rows.js'));
const IFE = require(path.join(FN, 'invoice-from-estimate.js'));
const IP = require(path.join(ROOT, 'docs/pro/js/invoice-pipeline.js'));
const DDL = require(path.join(FN, 'deposit-draft-logic.js'));
const REP = require(path.join(ROOT, 'docs/pro/js/deal-choices.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 900) : '')); }
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const c = (n) => Math.round(Number(n) * 100);
const sum = (rows, k) => rows.reduce((s, r) => s + c(r[k]), 0);
const usd = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });

// ── the real builder in a small stand-in page ─────────────────────────────
function builder() {
  const el = () => ({ style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild(x) { return x; }, setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {} });
  const document = { head: el(), body: el(), createElement: el, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
  const win = { localStorage, document, _leads: [], _estimates: [] };
  win.window = win;
  const box = { window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, URL, CSS: { escape: String }, location: { origin: 'https://example.test' } };
  vm.createContext(box);
  ['estimate-config', 'deposit-rule', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2', 'estimate-catalog-xactimate', 'estimate-logic-engine',
    'customer-estimate-rows', 'invoice-pipeline', 'upgrade-library', 'upgrade-pricing', 'estimate-finalization', 'estimate-v2-ui']
    .forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), box, { filename: f }));
  // Made-up round rates, by square.
  win._companyProfile = { pricing: { tierRates: { economy: 300, good: 400, better: 500, best: 600, beyond: 700 } } };
  const V2 = win.EstimateV2UI._test;
  let n = 0;
  return {
    win, V2, FIN: win.EstimateFinalization,
    reopen(doc) { const d = clone(doc); d.id = 'est_' + (++n); win._estimates = [d]; V2.rehydrateFromSaved(d.id); return V2.getState(); },
    save() { return clone(V2.buildSavePayload(V2.effectiveEstimate(), V2.getState())); },
  };
}
const B = builder();
const row = (code, desc, q, unit) => ({ code, desc, quantity: q, unit, qty: q.toFixed(2) + unit, total: 0, materialCostPerUnit: 11, laborCostPerUnit: 13 });
const SEED = { builder: 'v2', mode: 'cash', priceMode: 'per-sq', tier: 'better', selectedTier: 'better', leadId: 'L1', owner: 'Dana Test', addr: '9 Elm St, Milford, OH 45150', county: 'hamilton-oh',
  raw: 2400, wf: 1.17, pl: '6/12', eave: 120, ridge: 40, pipes: 2, stories: 1, tearOffLayers: 1, materialMarkupPct: 0.25,
  rows: [row('RFG 240-GAF-HDZ', 'Shingles', 28, 'SQ'), row('LAB TO1', 'Tear off', 28, 'SQ')] };
function made(more) {
  const st = B.reopen(Object.assign(clone(SEED), more || {}));
  st._reopenedClean = false;
  return Object.assign(B.save(), { userId: 'U1', companyId: 'U1', leadId: 'L1' });
}

// ── the real deal handlers ────────────────────────────────────────────────
const LEAD = { userId: 'U1', companyId: 'U1', firstName: 'Dana', address: '9 Elm St, Milford, OH 45150', state: 'OH', primaryEstimateId: 'E1' };
const ADD = [
  { id: 'own_sky', name: 'New skylight', cents: 90000 },
  { id: 'own_kit', name: 'Gutters and guards', detail: 'New gutters with mesh guards, front and back.', cents: 333333 },   // a bundle: one name, one price
  { id: 'guard_a', code: 'UPG GG-A', name: 'Mesh gutter guard', cents: 140000, qty: 140, unit: 'LF', unitCents: 1000, group: 'leaf' },
];
const PAGE = 'deal_rooms/U1/deal0001.html';
const SIG = 'data:image/png;base64,' + 'A'.repeat(400);
const REAL = ['./job-spine-logic', './deal-packet-logic', './lead-artifact-paths', './await-briefly', './portal-after-signing', './signed-work', './two-option-gate', './signed-price', './deal-choices',
  './customer-estimate-rows', './doc-send-checks', './deal-view-logic', './estimate-send-logic', './esign-logic', './deal-date-request', './cancel-window', './deposit-rule',
  './ky-insurance-law', './doc-evidence', './cancel-notice-pdf', './doc-link-logic', './deal-accepted-tier'];
function shop(est) {
  const tiers = {};
  Object.keys(est.prices).forEach((t) => { tiers[t] = { price: est.prices[t] }; });
  const db = kit.makeDb({
    'leads/L1': clone(LEAD), 'estimates/E1': clone(est),
    'deal_rooms/deal0001': { userId: 'U1', companyId: 'U1', leadId: 'L1', estimateId: 'E1', status: 'sent', customerName: 'Dana Test', address: LEAD.address, tiers, choices: { v: 1, addOns: clone(ADD) } },
    'companyProfile/U1': { brand: { legalName: 'Acme Roofing LLC' }, businessRules: { deposit: { noDepositUnderCents: 0, depositPct: 40, roundToCents: 100 } } },
  });
  const spine = [];
  const { fns } = kit.loadHandler('deal-acceptance.js', db, kit.makeStorage({ [PAGE]: '<html><head></head><body><div class="tier-cards"></div></body></html>' }), {
    './thursday-video-gate': { isNbdTenant: () => false, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' },
    './attic-gate': {}, './customer-action-push': { pushCustomerAction: async () => {} },
    './job-spine': { spineAfterDealAccept: async (d, info) => {
      const plan = SP.planSignedStamp({ leadId: 'L1', lead: db._get('leads/L1'), est: db._get('estimates/E1'), estimateId: 'E1', event: 'deal_accepted', sourceId: 'deal_' + info.dealId, nowMs: 1 });
      if (plan.signedPrice) db._store.get('estimates/E1').signedPrice = plan.signedPrice;
      spine.push(plan); return {};
    } },
  }, REAL);
  const res = () => ({ code: 0, body: null, status(n) { this.code = n; return this; }, set() { return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } });
  return {
    db, spine, est: () => clone(db._get('estimates/E1')),
    mint: () => fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { dealId: 'deal0001' } }),
    open: async (t) => { const r = res(); await fns.getDealRoom({ method: 'GET', path: '/deal/' + t, get: () => 'Mozilla/5.0 Safari' }, r); return JSON.parse(/id="nbd-deal-choices">([^<]*)</.exec(String(r.body))[1]); },
    accept: async (t, body) => { const r = res(); await fns.submitDealAcceptance({ method: 'POST', body: Object.assign({ token: t, tier: 'better', signature: SIG, consent: true }, body), get: () => 'Mozilla/5.0 Safari' }, r); return r; },
  };
}
const bitsOf = (page, ids) => page.addOns.reduce((n, a, i) => (ids.includes(a.id) ? n | (1 << i) : n), 0);
async function accepted(est, tier, ids) {
  const s = shop(est);
  const link = await s.mint();
  const page = await s.open(link.token);
  const shown = page.tiers[tier].combos[bitsOf(page, ids)];
  const r = await s.accept(link.token, { tier, addOns: ids, shownTotalCents: shown.total });
  return { s, r, shown, link, page, est: s.est() };
}
// esign-envelope.js estimateLines and scopeNoteOf, run as they are.
const ENV = (() => {
  const src = read('functions/esign-envelope.js');
  const fn = (name) => { const at = src.indexOf('function ' + name + '('); return src.slice(at, src.indexOf('\n}\n', at) + 2); };
  return new Function('require', fn('estimateLines') + fn('scopeNoteOf') + 'return { estimateLines, scopeNoteOf };')((p) => require(path.join(FN, p)));
})();
const COST_WORDS = /Shingles|Tear off/;

(async () => {
  console.log('\nA. the estimate, made by the real builder');
  const plain = made();
  ok('it is a per-square package with every package\'s price, one total and internal rows', plain.priceMode === 'per-sq' && plain.prices.better === plain.grandTotal && plain.prices.best > plain.prices.better
    && plain.taxRate > 0 && plain.rows.length >= 2 && !plain.minJobApplied, [plain.priceMode, plain.prices, plain.taxRate]);

  console.log('\nB. link, page, accept');
  const cases = [];
  for (const [tier, ids] of [['better', ['own_sky']], ['better', ['own_sky', 'own_kit', 'guard_a']], ['best', ['own_kit']], ['economy', ['guard_a', 'own_kit']]]) {
    const x = await accepted(plain, tier, ids);
    const cents = ADD.filter((a) => ids.includes(a.id)).reduce((n, a) => n + a.cents, 0);
    const tax = DC.taxOn(cents, plain.taxRate), want = c(plain.prices[tier]) + cents + tax;
    const e = x.est, lead = x.s.db._get('leads/L1'), room = x.s.db._get('deal_rooms/deal0001');
    const say = tier + ' + ' + ids.join('+') + ': ';
    ok(say + 'the page, the acceptance, the estimate, the job value and the signed price are one number', x.r.code === 200 && x.shown.total === want && c(room.acceptedPrice) === want && c(e.grandTotal) === want
      && c(lead.jobValue) === want && x.s.spine[0].action === 'stamp' && x.s.spine[0].signedPrice.totalCents === want, [x.r.body, want, x.shown, e.grandTotal, lead.jobValue, x.s.spine[0].reason]);
    ok(say + 'the estimate is at that package, and every package carries the add-ons', e.tier === tier && e.selectedTier === tier && e.acceptedTierApplied === true
      && Object.keys(plain.prices).every((t) => c(e.prices[t]) === c(plain.prices[t]) + cents + tax) && e.rows.length === plain.rows.length + ids.length && e.upgradeCents === cents && e.upgradeTaxCents === tax, [e.tier, e.prices]);
    ok(say + 'the deposit is the one the page showed', x.shown.due === require(path.join(FN, 'deposit-rule.js')).fmtCents(c(e.deposit)) && e.depositPlan.totalCents === want, [x.shown, e.deposit]);
    ok(say + 'nobody is told to add them by hand', x.s.db._all('notifications').length === 1);
    cases.push({ say, tier, ids, cents, tax, want, e });
  }
  {
    const s = shop(plain), link = await s.mint(), page = await s.open(link.token);
    ok('the link says all three can be picked', link.choices.addOns === 3 && link.choices.blocked === null, link.choices);
    const good = page.tiers.better.combos[1].total;
    const off = await s.accept(link.token, { addOns: ['own_sky'], shownTotalCents: good + 1 });
    s.db._store.get('estimates/E1').prices.best += 1;
    const moved = await s.accept(link.token, { addOns: ['own_sky'], shownTotalCents: good });
    ok('a cent off, or a price changed since the link was made, is refused and nothing is written', off.code === 409 && moved.code === 409 && moved.body.code === 'choices_changed' && s.est().rows.length === plain.rows.length, [off.body, moved.body]);
  }
  {
    const one = await accepted(plain, 'better', ['own_sky']);
    const w = clone(one.est); delete w.signedPrice; delete w.acceptedTier; delete w.acceptedPrice;
    const again = DC.forLink({ est: w, lead: LEAD, leadId: 'L1', estimateId: 'E1', ownerUid: 'U1', deal: {}, tierPrices: w.prices, choices: { addOns: ADD } }).choicesV1;
    const both = await accepted(plain, 'better', ['own_sky', 'own_kit']);
    ok('a later round comes to what both together would have, and the first is not offered twice', again.addOns.map((a) => a.id).join() === 'own_kit,guard_a' && again.tiers.better.combos[1].total === both.shown.total, [again.addOns.length, both.shown.total]);
  }

  console.log('\nC. the papers');
  for (const k of cases) {
    const { e, want, cents, tax, say } = k;
    const names = ADD.filter((a) => k.ids.includes(a.id)).map((a) => 'Upgrade — ' + a.name);
    const pack = want - cents - tax;
    const rows = CER.buildDisplayRows(e);
    ok(say + 'the package keeps its own price, each add-on is a line, their tax is named, and it all adds up', c(rows[0].total) === pack && pack === c(plain.prices[k.tier]) && /^Roofing system — \w+ tier \(sales tax included\)$/.test(rows[0].desc)
      && rows.slice(1, -1).map((r) => r.desc).join('|') === names.join('|') && /^Sales tax on upgrades \(7\.8%\)$/.test(rows[rows.length - 1].desc) && sum(rows, 'total') === want, rows);
    const doc = CER.buildDocLineItems(e);
    ok(say + 'the document lines are the same', sum(doc, 'total') === want && doc.map((r) => r.description).join('|') === rows.map((r) => r.desc).join('|') && doc.every((r) => r.code !== 'TAX'), doc);
    const con = ENV.estimateLines(e);
    ok(say + 'so are the contract\'s, which still points at the estimate', con.reduce((n, l) => n + l.lineTotalCents, 0) === want && con.length === rows.length && /^The Elite package, complete as described in your estimate\.$/.test(ENV.scopeNoteOf(e, 'Elite')), con);
    const inv = IFE.invoiceTotalsFromEstimate(e, { estimateValue: CER.estimateValue });
    const was = IFE.invoiceTotalsFromEstimate(Object.assign(clone(plain), { grandTotal: plain.prices[k.tier], tier: k.tier, selectedTier: k.tier }), { estimateValue: CER.estimateValue });
    ok(say + 'the invoice bills it: same total, the package line as it bills alone, tax for both', c(inv.total) === want && sum(inv.items, 'total') === c(inv.subtotal) && c(inv.subtotal) + c(inv.tax) === want
      && c(inv.items[0].total) === c(was.items[0].total) && c(inv.tax) === c(was.tax) + tax && inv.items.slice(1).map((i) => i.description).join('|') === names.join('|'), inv);
    ok(say + 'the browser\'s copy of the invoice is the same', JSON.stringify(IP.invoiceTotalsFromEstimate(e, { estimateValue: CER.estimateValue })) === JSON.stringify(inv));
    const draft = DDL.decideDepositDraft({ leadId: 'L1', event: 'deal_accepted', lead: Object.assign({ id: 'L1' }, LEAD), est: e, estimateId: 'E1', deal: { estimateId: 'E1', leadId: 'L1', acceptedTier: k.tier, acceptedPrice: want / 100 }, existingInvoices: [], nowMs: 1 });
    ok(say + 'the deposit draft made at signing carries the same lines and total', draft.action === 'create' && c(draft.invoice.total) === want && names.every((n) => draft.invoice.items.some((i) => i.description === n)), draft.reason || draft.invoice.items);
    const shown = IFE.invoiceDisplayRows(Object.assign({}, inv, { status: 'sent' }));
    ok(say + 'and it reads as lines, subtotal, tax, total with no rounding row', !shown.some((r) => r.kind === 'adjustment') && c(shown[shown.length - 1].amount) === want, shown);
    ok(say + 'no internal cost row is on any of them', ![rows, doc, con, inv.items].some((l) => COST_WORDS.test(JSON.stringify(l))));

    B.reopen(e);
    const live = B.V2.effectiveEstimate();
    const meta = { customer: { name: 'Dana Test', address: LEAD.address }, estimate: { number: 'EST-1', date: '2026-12-29' } };
    for (const format of ['retail-quote', 'single-quote']) {
      const html = B.FIN.formatEstimate(live, format, meta).html;
      const at = html.slice(html.indexOf('<h2>Your Price</h2>'), html.indexOf('<h2>Payment Terms</h2>'));
      ok(say + format + ' prints the same lines and total', rows.every((r) => at.includes('<td>' + r.desc + '</td>') && at.includes(usd(c(r.total)))) && at.includes('PROJECT TOTAL') && at.includes(usd(want)), at.slice(0, 600));
    }
    const item = B.FIN.formatEstimate(live, 'insurance-scope', meta).html.split('Financial Summary')[1];
    const nums = [...item.matchAll(/<strong>([^<]*)<\/strong><\/td><td class="num"><strong>([^<]*)</g)].map((m) => [m[1], c(m[2].replace(/[$,]/g, '').replace('−', '-'))]);
    const by = Object.fromEntries(nums);
    const lead = nums.slice(0, 1 + names.length).reduce((n, r) => n + r[1], 0);
    ok(say + 'the itemized copy prices each add-on, and adds up', lead === by.Subtotal && names.every((n) => n in by) && nums.slice(1 + names.length, -1).reduce((n, r) => n + r[1], 0) === want && by['ESTIMATE TOTAL'] === want, nums);
  }
  {
    const pdf = read('functions/print/templates/estimate.hbs');
    ok('the PDF quote prints the rows it is handed, only when it is handed some', /\{\{#if priceRows\.length\}\}[\s\S]*\{\{this\.name\}\}[\s\S]*\{\{this\.value\}\}/.test(pdf) && /_EF\.packagePriceRows\(estimate\)/.test(read('docs/pro/js/estimate-v2-ui.js')));
    const k = cases[0], min = Object.assign(clone(k.e), { roofMin: { sq: 20, sqft: 1200 } });
    ok('the minimum-size note stays on the package line', /Minimum pricing applies/.test(CER.buildDocLineItems(min)[0].description) && !/Minimum pricing/.test(CER.buildDocLineItems(min)[1].description));
    const html = estimatePage({ grandTotal: k.e.grandTotal, tier: 'better', tiers: { better: { grandTotal: k.e.grandTotal } }, included: ['Shingles'], lines: [], priceLines: CER.buildDisplayRows(k.e).map((r) => ({ name: r.desc, quantity: r.qty || null, lineTotal: r.total })) });
    ok('the homeowner\'s estimate page lists them under the packages', /Your price/.test(html) && /Upgrade — New skylight/.test(html) && /Sales tax on upgrades/.test(html) && html.indexOf('Your price') < html.indexOf('Project Total'), html.slice(0, 200));
    ok('…and a page with none prints nothing new', !/Your price/.test(estimatePage({ grandTotal: 10, tier: 'better', tiers: { better: { grandTotal: 10 } }, included: ['Shingles'], lines: [] })));
  }

  console.log('\nD. reopened in the builder');
  for (const k of cases) {
    const { e, say } = k;
    let st = B.reopen(e);
    const asIs = B.save();
    ok(say + 'saved again untouched, it is the same estimate', c(asIs.grandTotal) === k.want && JSON.stringify(CER.buildDisplayRows(asIs)) === JSON.stringify(CER.buildDisplayRows(e)) && asIs.upgradeTaxCents === k.tax && JSON.stringify(asIs.prices) === JSON.stringify(e.prices), [asIs.grandTotal, k.want]);
    st._reopenedClean = false;
    const live = B.V2.effectiveEstimate(), edited = B.save();
    ok(say + 'priced again live, it is still the total they signed for, on every package', c(live.total) === k.want && !live.upgradesOffReason && Object.keys(e.prices).every((t) => c(edited.prices[t]) === c(e.prices[t])) && live.lines.filter((l) => l.upgrade).length === k.ids.length, [live.total, k.want / 100, live.upgradesOffReason]);
    ok(say + '…and so are its papers', JSON.stringify(CER.buildDisplayRows(edited)) === JSON.stringify(CER.buildDisplayRows(e)));
    st.measurements.hasChimneyFlash = true;
    const more = B.save(), base = (() => { const u = st.upgrades; st.upgrades = []; const b = B.save(); st.upgrades = u; return b; })();
    ok(say + 'an edit moves the package and leaves the add-ons', c(more.grandTotal) > k.want && c(more.grandTotal) === c(base.grandTotal) + k.cents + k.tax && sum(CER.buildDisplayRows(more), 'total') === c(more.grandTotal)
      && c(CER.buildDisplayRows(more)[0].total) === c(base.grandTotal), [more.grandTotal, base.grandTotal]);
    const billed = CER.signedView(Object.assign(clone(more), { signedPrice: e.signedPrice }));
    ok(say + '…while the bill stays at the lines and total they signed', c(IFE.invoiceTotalsFromEstimate(billed, {}).total) === k.want && JSON.stringify(CER.buildDisplayRows(billed)) === JSON.stringify(CER.buildDisplayRows(e)));
    st = B.reopen(more); st._reopenedClean = false;
    ok(say + 'and a second edit still has them', c(B.save().grandTotal) === c(more.grandTotal));
  }
  {
    const k = cases[1], st = B.reopen(k.e);
    st._reopenedClean = false; st.jobMode = 'insurance';
    const ins = B.save();
    ok('switched to an insurance job, no add-on is in it', !ins.rows.some((r) => r.upgrade) && ins.upgradeCents === 0);
    st.jobMode = 'cash';
    st.upgrades = st.upgrades.concat([Object.assign(clone(st.upgrades[0]), { code: 'UPG REP', upgradeId: 'rep', pickedOnline: undefined })]);
    const mix = B.V2.effectiveEstimate();
    ok('one the rep picked, not the homeowner, is still left out and still said', c(mix.total) === k.want && /per-SQ quote prints no line items/.test(mix.upgradesOffReason) && mix.lines.filter((l) => l.upgrade).length === k.ids.length, [mix.total, mix.upgradesOffReason]);
  }

  console.log('\nE. no accepted add-on: nothing changes');
  {
    const s = shop(plain), link = await s.mint();
    const r = await s.accept(link.token, {});
    const e = s.est();
    ok('accepting the package alone is as before', r.code === 200 && e.grandTotal === plain.grandTotal && JSON.stringify(e.rows) === JSON.stringify(plain.rows) && JSON.stringify(e.prices) === JSON.stringify(plain.prices) && !('acceptedAddOns' in e) && !('upgradeCents' in e));
    ok('one line at the whole price, no lines on the contract or the estimate page, one line on the bill', CER.buildDisplayRows(e).length === 0 && ENV.estimateLines(e).length === 0 && ENV.scopeNoteOf(e, 'Preferred') === ''
      && CER.buildDocLineItems(e).length === 1 && CER.buildDocLineItems(e)[0].description === 'Roofing system — Preferred tier' && c(CER.buildDocLineItems(e)[0].total) === c(plain.grandTotal) && IFE.invoiceTotalsFromEstimate(e, {}).items.length === 1);
    const stray = Object.assign(clone(plain), { rows: plain.rows.concat([{ code: 'UPG OLD', desc: 'Old upgrade', upgrade: true, upgradeCents: 5000, total: 50 }]) });
    ok('an upgrade row nobody accepted online is not a customer line', CER.packageAddOns(stray) === null && CER.buildDisplayRows(stray).length === 0);
    ok('a row that would take the whole price is never printed as one', CER.packageAddOns(Object.assign(clone(cases[0].e), { grandTotal: 100 })) === null);
    B.reopen(plain);
    const html = B.FIN.formatEstimate(B.V2.effectiveEstimate(), 'retail-quote', { customer: {}, estimate: { number: 'E', date: '2026-12-29' } }).html;
    ok('the quote gains no section, and a re-save no keys', !/Your Price/.test(html) && !('upgradeCents' in B.save()) && !JSON.stringify(B.save()).includes('pickedOnline'));
  }

  console.log('\nF. still refused');
  {
    const why = (est, o) => DC.forLink(Object.assign({ est, lead: LEAD, leadId: 'L1', estimateId: 'E1', ownerUid: 'U1', deal: {}, tierPrices: est.prices || { better: est.grandTotal }, choices: { addOns: ADD } }, o)).report.blocked;
    ok('an insurance job', why(plain, { lead: Object.assign({}, LEAD, { claimNumber: '7' }) }) === 'insurance');
    ok('a package held at the job minimum', why(Object.assign(clone(plain), { minJobApplied: true })) === 'job_minimum');
    const low = Object.assign(clone(plain), { minJobCharge: plain.prices.economy });
    const t = DC.forLink({ est: low, lead: LEAD, leadId: 'L1', estimateId: 'E1', ownerUid: 'U1', deal: {}, tierPrices: low.prices, choices: { addOns: ADD } }).choicesV1.tiers;
    ok('…and another package that sits exactly at it, while the rest take them', !t.economy && !!t.better.combos && !!t.best.combos, Object.keys(t));
    ok('a roof billed at the minimum squares is not refused: that minimum is the package\'s alone', why(Object.assign(clone(plain), { roofMin: { sq: 20, sqft: 1200 } })) === null);
    const old = clone(plain); delete old.priceMode;
    ok('a classic per-square estimate, on both sides alike', why(old) === 'per_sq' && REP.blockedFor({}, old) === 'per_sq' && REP.blockedFor({}, plain) === null);
    ok('a deal price that is not the estimate\'s own', why(plain, { tierPrices: { better: plain.grandTotal + 1 } }) === 'job_minimum');
    const pend = Object.assign(clone(plain), { acceptedTier: 'best', acceptedPrice: 1, acceptedAddOns: DC.cleanChoices({ addOns: ADD }).addOns });
    const use = (p) => DAT.planUseAcceptedTier({ lead: LEAD, estimate: Object.assign(pend, { acceptedPrice: p }), estimateId: 'E1', now: 1 });
    const right = (() => { const f = DC.fold(DC.estimateAtTier(plain, 'best'), pend.acceptedAddOns, { lead: LEAD }); return f.totalCents / 100; })();
    ok('"Use it" never swaps in the package without the add-ons they signed for', use(plain.prices.best).reason === 'price-moved' && use(right).reason === 'applied' && c(use(right).estimate.grandTotal) === c(right) && use(right).estimate.rows.length === plain.rows.length + 3);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed\n');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/** estimate-view.js's own body builder, over the payload the portal sends. */
function estimatePage(est) {
  const host = { innerHTML: '' };
  const el = () => ({ style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, addEventListener() {}, appendChild() {}, set innerHTML(v) { host.innerHTML += v; }, get innerHTML() { return ''; }, textContent: '', querySelector: () => null, querySelectorAll: () => [] });
  const document = { readyState: 'complete', title: '', documentElement: el(), body: el(), head: el(), getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el, addEventListener() {} };
  const src = read('docs/pro/js/estimate-view.js');
  const box = { document, location: { search: '', pathname: '/', hash: '', href: '' }, URLSearchParams, URL, console: { log() {}, warn() {}, error() {} }, fetch: () => new Promise(() => {}), setTimeout: () => 0, clearTimeout() {}, navigator: {}, history: {} };
  box.window = box; box.addEventListener = () => {};
  vm.createContext(box);
  vm.runInContext(src.replace('function tierLabel(', 'window.__draw = renderEstimate;\n  function tierLabel('), box);
  box.__draw(est, { isNbd: true, name: 'X' });
  return host.innerHTML;
}
