/**
 * estimate-tax-to-confirm-2026-12-31.test.js
 *
 * Joe 2026-12-31: "Yes to all three" (draft the same tax line for estimates from
 * the estimate builder and for jobs with no state). The sales tax rate goes by
 * the state, so an estimate over $25,000 whose address has no clear state is
 * priced with no tax, says "to be confirmed" wherever its price prints, and
 * cannot be signed or billed until it is saved again with the address right.
 *
 * Runs the real builder, Job Templates, papers and server checks. Rates, names
 * and addresses are made up. Zero deps, no network.
 * Run: node tests/estimate-tax-to-confirm-2026-12-31.test.js
 */
'use strict';
const PW = require('./helpers/portal-world');   // first: it patches Module._load
const fs = require('fs'), path = require('path'), vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), JS = path.join(ROOT, 'docs/pro/js'), FN = path.join(ROOT, 'functions');
const DR = require(path.join(JS, 'deposit-rule.js')), CER = require(path.join(JS, 'customer-estimate-rows.js')), QQ = require(path.join(JS, 'quick-quote-logic.js'));
const HOLD = require(path.join(FN, 'deal-terms-hold.js')), VIEW = require(path.join(FN, 'deposit-plan-view.js'));
const PORTAL = require(PW.fnPath('portal.js'));
const t = K.suite('Over $25,000 with no clear state, an estimate says its sales tax is to be confirmed');
const ok = t.ok;

const OH = '1 Test St, Milford, OH 45150', MIXED = '1 Test St, Milford, KY 45150', NONE = '1 Test St';
const NOTE = 'Sales tax: to be confirmed once the address is fixed';
const clone = (o) => JSON.parse(JSON.stringify(o)), cents = (n) => Math.round(Number(n) * 100);
const words = (h) => String(h).replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function page(files) {
  const el = () => ({ style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild(x) { return x; }, setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {} });
  const document = { head: el(), body: el(), createElement: el, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const win = { localStorage, document, _leads: [], _estimates: [] };
  win.window = win;
  const box = { window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, URL, CSS: { escape: String }, location: { origin: 'https://example.test' } };
  vm.createContext(box);
  files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(JS, f + '.js'), 'utf8'), box, { filename: f }));
  win._companyProfile = { pricing: { tierRates: { economy: 300, good: 700, better: 900, best: 1000, beyond: 1100 } } };   // made up
  win._companyProfileLoaded = true;
  return win;
}
const BASE = ['estimate-config', 'ky-insurance-law', 'deposit-rule', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2', 'estimate-catalog-xactimate', 'estimate-logic-engine'];
const W = page(BASE.concat(['job-templates-data', 'job-templates', 'customer-estimate-rows', 'invoice-pipeline', 'upgrade-library', 'upgrade-pricing', 'estimate-scope-standard', 'estimate-finalization', 'estimate-v2-ui']));
const V2 = W.EstimateV2UI._test, FIN = W.EstimateFinalization;
// The PDF the server makes, drawn from its own template.
function downloaded(e, meta) {
  const H = require(path.join(FN, 'node_modules/handlebars')), R = require(path.join(FN, 'render-pdf.js'));
  R._registerPartialsOnce(); R._registerHelpersOnce();
  const tiers = Object.fromEntries(Object.entries(e.prices || {}).map(([k, v]) => [k, { total: v }]));
  return H.compile(fs.readFileSync(path.join(FN, 'print/templates/estimate.hbs'), 'utf8'))(Object.assign({}, V2.buildEstimatePayload('retail-quote', e, Object.assign({}, meta, { tiers })),
    { company: { isNbd: false, footerName: 'Test Co', name: 'Test Co', seal: 'TC', affiliates: [] } }));
}
const row = (code, desc, q, unit) => ({ code, desc, quantity: q, unit, qty: q.toFixed(2) + unit, total: 0, materialCostPerUnit: 300, laborCostPerUnit: 300 });
const SEED = { builder: 'v2', mode: 'cash', priceMode: 'per-sq', tier: 'better', selectedTier: 'better', leadId: 'L1', owner: 'Pat Sample', county: 'hamilton-oh', raw: 2600, wf: 1.17, pl: '6/12', eave: 120, ridge: 40, pipes: 2, stories: 1, tearOffLayers: 1, materialMarkupPct: 0.25,
  rows: [row('RFG 240-GAF-HDZ', 'Shingles', 30, 'SQ'), row('LAB TO1', 'Tear off', 30, 'SQ')] };
const TPL = { id: 'jt_test_flat', name: 'Test job', category: 'repairs', items: [{ custom: { name: 'Work', qty: 1, unit: 'EA' }, flatPrice: 26000 }], measurements: {} };
let n = 0;
function reopen(doc, lead) {
  const d = Object.assign(clone(doc), { id: 'est_' + (++n) });
  W._leads = [Object.assign({ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: d.addr }, lead)];
  W._estimates = [d]; V2.rehydrateFromSaved(d.id);
  return V2.getState();
}
const now = () => V2.effectiveEstimate(), save = () => clone(V2.buildSavePayload(V2.effectiveEstimate(), V2.getState()));
function live(addr, more, lead) { reopen(Object.assign({ addr }, SEED, more), lead)._reopenedClean = false; return now(); }
const held = (e) => e.taxToConfirm === true && !(e.tax > 0) && !(e.taxRate > 0);

t.section('When the builder holds the tax');
const clear = live(OH);
ok('(the made-up job is over $25,000 and taxed)', clear.total > 25000 && clear.tax > 0 && clear.priceMode === 'per-sq', [clear.total, clear.tax]);
for (const [why, addr, lead] of [['a mixed address', MIXED], ['no state', NONE], ['no address', ''], ['another state on the customer record', OH, { state: 'KY' }]]) {
  const e = live(addr, null, lead);
  ok(why + ': no tax in the price, and it is marked', held(e) && cents(e.total) < cents(clear.total) && e.subtotal === clear.subtotal, [e.total, e.tax, e.taxToConfirm]);
  ok('…its payment terms wait too', e.depositPlan.rule === 'address-hold' && e.depositPlan.depositCents === 0);
}
ok('a clear address is priced as before', !clear.taxToConfirm && !('taxToConfirm' in clear) && clear.depositPlan.rule !== 'address-hold');
{
  const small = live(MIXED, { raw: 1500 });
  ok('not at $25,000 or less', small.total <= 25000 && small.tax > 0 && !small.taxToConfirm, [small.total, small.tax]);
  // A few dollars either side of the limit: the tax takes it over, and its terms still wait.
  const TOP = { tier: 'beyond', selectedTier: 'beyond' };
  let e = null, raw = 0;
  for (raw = 1500; raw < 2600; raw += 10) { e = live(MIXED, Object.assign({ raw }, TOP)); if (e.taxToConfirm) break; }
  ok('over only with its tax: held, and its payment terms wait though the price now reads less', e.total <= 25000 && e.depositPlan.rule === 'address-hold' && live(OH, Object.assign({ raw }, TOP)).total > 25000, [raw, e.total]);
  const off = live(MIXED, { noSalesTax: true });
  ok('not with sales tax off', !off.taxToConfirm && !(off.tax > 0));
  ok('not on an insurance job', !live(MIXED, { mode: 'insurance', priceMode: 'line-item' }).taxToConfirm);
  const li = live(MIXED, { priceMode: 'line-item' }), lo = live(OH, { priceMode: 'line-item' });
  ok('a line by line estimate as well', lo.tax > 0 && lo.total > 25000 && held(li) && li.subtotal === lo.subtotal, [lo.total, li.total, li.tax]);
}

t.section('Every package on it is priced the same way');
{
  const e = live(MIXED), prices = W.EstimateV2UI.tierTotals(), good = (live(OH), W.EstimateV2UI.tierTotals());
  ok('per square: no package has the tax in it', Object.keys(good).every((k) => cents(prices[k]) < cents(good[k])) && prices.better === e.total, [prices, good]);
  // A made-up shingle that costs more in each package: the cheaper ones are under $25,000 on their own.
  const cat = W.NBD_XACT_CATALOG, find = cat.find.bind(cat), base = find('RFG 240-TAMKO-TITAN');
  cat.find = (code) => (code === 'TEST TIER' ? Object.assign({}, base, { code, name: 'Test shingle', materialCost: undefined, materialId: 'test_tier', tier: 'any' }) : find(code));
  W.NBD_PRODUCTS = (W.NBD_PRODUCTS || []).concat([{ id: 'test_tier', name: 'Test shingle', unit: 'SQ', pricing: { good: { cost: 60, sell: 0 }, better: { cost: 90, sell: 0 }, best: { cost: 140, sell: 0 } } }]);
  const both = (addr) => { live(addr, { priceMode: 'line-item', raw: 8200 }); V2.getState().scope = [{ code: 'TEST TIER' }, { code: 'RFG SYN-TAMKO' }]; return save(); };
  const doc = both(MIXED), rows = Object.values((doc.tierRows || {}).tiers || {}), was = both(OH), taxed = Object.values((was.tierRows || {}).tiers || {});
  ok('line by line: the other packages\' saved rows too', rows.length > 0 && rows.length === taxed.length && doc.taxToConfirm && taxed.some((x) => x.grandTotal < 25000) && rows.every((x) => !(x.tax > 0)) && taxed.every((x) => x.tax > 0), [doc.grandTotal, was.grandTotal, rows.length, taxed.length]);
}

t.section('One package or option over $25,000 holds the whole estimate');
{
  const raw = 2050, e = live(MIXED, { raw }), doc = save(), clean = (live(OH, { raw }), save());
  ok('(the picked package is under, a dearer one is over)', clean.grandTotal < 25000 && clean.prices.beyond > 25000, clean.prices);
  ok('no tax in any package, and no payment terms on any', held(e) && e.total < clean.grandTotal && e.depositPlan.rule === 'address-hold' && Object.keys(clean.prices).every((k) => doc.prices[k] < clean.prices[k]), [e.total, doc.prices]);
  ok('…the builder says why', /offers a price over \$25,000 and its address/.test(e.depositPlan.repNote), e.depositPlan.repNote);
  const off = live(MIXED, { raw, noSalesTax: true }), offDoc = save();
  ok('with sales tax off its terms wait the same way', !off.taxToConfirm && off.depositPlan.rule === 'address-hold' && off.depositPlan.depositCents === 0);
  ok('…and the saved one reads the same on the server, on the deal page and for a contract', DR.fromEstimate(offDoc, {}).addressHold === true && HOLD.holdOver({ est: offDoc, lead: {}, room: {} }) === 1 && /address/.test(VIEW.noTermsReason(offDoc, {}, cents(offDoc.grandTotal))));
  ok('…until it is signed: then its own price is the only one', !DR.fromEstimate(Object.assign({ signedPrice: { v: 1 } }, offDoc), {}).addressHold);
  ok('a clear address: every package keeps its tax and its terms', clean.tax > 0 && !clean.taxToConfirm && clean.depositPlan.rule !== 'address-hold');
  ok('all of them at $25,000 or less: nothing changes', live(MIXED, { raw: 1500 }).depositPlan.rule !== 'address-hold');
  const line = live(MIXED, { priceMode: 'line-item', raw: 600 }), n0 = line.total, S = V2.getState();
  S.optionalLines = [{ code: 'X1', desc: 'Test add-on', amount: 26000 }];
  const added = now();
  ok('an add-on that takes it over counts too', n0 < 25000 && !line.taxToConfirm && held(added) && added.depositPlan.rule === 'address-hold', [n0, added.total]);
}

t.section('Saved, reopened, corrected');
const HELD = (live(MIXED), save()), GOOD = (live(OH), save());
ok('saved with no tax and the mark, and the rep\'s own tax box as it was', HELD.taxToConfirm === true && HELD.tax === 0 && HELD.noSalesTax === false && GOOD.taxToConfirm === false && GOOD.tax > 0, [HELD.tax, HELD.noSalesTax]);
reopen(HELD); ok('reopened with the address still wrong: as saved', held(now()) && now().total === HELD.grandTotal);
reopen(HELD, { address: OH });
{
  const st = V2.getState(); st.customer = Object.assign({}, st.customer, { address: OH }); st._reopenedClean = true;
  const e = now(); ok('reopened with it right: the tax and the terms are back', !e.taxToConfirm && e.total === GOOD.grandTotal && e.depositPlan.rule !== 'address-hold', [e.total, GOOD.grandTotal]);
}
reopen(GOOD); ok('an estimate saved with its tax reopens as saved', now().total === GOOD.grandTotal && now().tax === GOOD.tax);

t.section('What the customer reads');
{
  const meta = { customer: { name: 'Pat Sample', address: MIXED }, estimate: { number: 'T-1' }, measurements: { rawSqft: 2600 } };
  const pdfOf = (e) => words(downloaded(e, meta));
  const tax = clear.tax.toLocaleString('en-US', { minimumFractionDigits: 2 });
  for (const f of ['formatRetailQuote', 'formatSingleQuote', 'formatInsuranceScope']) {
    const print = (addr) => { const e = live(addr); return words(FIN[f](e, meta).html); };
    const bad = print(MIXED), good = print(OH);
    ok(f + ': says so beside the price, with no tax figure', bad.includes(NOTE) && !/Sales Tax \(/.test(bad) && !bad.includes(tax) && !bad.includes(Math.round(clear.total).toLocaleString('en-US')), bad.slice(0, 700));
    ok('…and reads as before when the address is clear', !/to be confirmed|before sales tax/i.test(good));
  }
  const pdf = pdfOf(live(MIXED));
  ok('the downloaded PDF', pdf.includes(NOTE) && /Project Total before sales tax/.test(pdf), pdf.slice(-600));
  ok('…every other total on it as well', !/incl\. tax/.test(pdf) && /The prices here are before sales tax/.test(pdf) && /Customer Total before sales tax:/.test(pdf) && /incl\. tax/.test(pdfOf(live(OH))), pdf.slice(0, 900));
  const first = (addr) => { const e = live(addr); return words(FIN.formatRetailQuote(e, meta).html) + words(FIN.formatSingleQuote(e, meta).html); };
  ok('the total at the top of the printed quote', /Customer Total before sales tax:/.test(first(MIXED)) || /Your Investment before sales tax/.test(first(MIXED)), first(MIXED).slice(0, 600));
  const opt = { taxToConfirm: true, quoteOptions: [{ n: 1, name: 'A', picked: true, totalCents: 2600000, diffCents: 0 }, { n: 2, name: 'B', picked: false, totalCents: 2700000, diffCents: 100000 }] };
  ok('each option\'s total', FIN.optionRows(opt).rows.every((r) => /^Total before sales tax \$2[67],000/.test(r.value)) && /^Total \$26,000/.test(FIN.optionRows(Object.assign({}, opt, { taxToConfirm: false })).rows[0].value), FIN.optionRows(opt).rows);
  ok('…not on a clear address', !/before sales tax|to be confirmed/.test(pdfOf(live(OH))));
  const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const draw = (doc) => { const p = new jsPDF('p', 'mm', 'letter'); require(path.join(JS, 'customer-estimate-pdf.js')).draw(p, doc, { lead: { firstName: 'Pat' }, brand: { legalName: 'No Big Deal Home Solutions', contact: {} }, rows: CER, quickQuote: QQ, jobs: [] }); return Buffer.from(p.output('arraybuffer')).toString('latin1'); };
  ok('the estimate list\'s PDF', /Total before sales tax: /.test(draw(HELD)) && draw(HELD).includes('Sales tax: to be confirmed') && !/before sales tax/.test(draw(GOOD)));
  ok('…and the options on it', /Total before sales tax \\?\$26,000/.test(draw(Object.assign({}, HELD, { quoteOptions: [{ n: 1, name: 'A', picked: true, totalCents: 2600000 }, { n: 2, name: 'B', totalCents: 2700000 }] }))));
  ok('the words are the Quick Quote\'s own', CER.TAX_TO_CONFIRM === NOTE && QQ.buildModel({ lines: [{ text: 'Roof', price: '30000' }], taxOn: true, taxPct: '7', lead: { address: MIXED } }).totals.taxNote === NOTE);
}

t.section('Nothing to sign on any paper until then');
{
  const LATER = 'There is nothing to sign yet. Once we confirm the property address, we will send you an updated copy to sign.';
  const LINE = /Signature|By signing below|Acceptance|sig-line/i;
  const meta = { customer: { name: 'Pat Sample', address: MIXED }, estimate: { number: 'T-1' }, measurements: { rawSqft: 2600 } };
  ok('the words are the Quick Quote\'s own', DR.SIGN_LATER === LATER && QQ.buildModel({ lines: [{ text: 'Roof', price: '30000' }], lead: { address: NONE } }).signLater === LATER);
  const pdfOf = (e) => downloaded(e, meta);
  const body = (h) => String(h).replace(/<style>[\s\S]*?<\/style>/g, '');
  for (const [why, over] of [['with its tax held', {}], ['with sales tax off, its terms held', { noSalesTax: true }]]) {
    for (const f of ['formatRetailQuote', 'formatSingleQuote', 'formatInsuranceScope']) {
      const bad = body(FIN[f](live(MIXED, over), meta).html), good = body(FIN[f](live(OH, over), meta).html);
      ok(f + ' ' + why, bad.includes(LATER) && !LINE.test(bad) && LINE.test(good) && !good.includes(LATER), words(bad).slice(-900));
    }
    const bad = body(pdfOf(live(MIXED, over))), good = body(pdfOf(live(OH, over)));
    ok('the downloaded PDF ' + why, bad.includes(LATER) && !/By signing below|Homeowner Signature/.test(bad) && /By signing below/.test(good) && !good.includes(LATER));
  }
  // Lincoln, 2026-12-31: an insurance estimate charges no sales tax, so it was never marked and kept its signature lines.
  const KY_TERMS = /Nothing is due at signing/, KYMIX = '1 Test St, Florence, KY 45202', KYOK = '1 Test St, Florence, KY 41042';
  const ins = (addr) => live(addr, { mode: 'insurance', priceMode: 'line-item', raw: 4000 });
  for (const [why, addr] of [['a mixed address', KYMIX], ['no state', NONE]]) {
    const e = ins(addr);
    ok('(an insurance estimate over $25,000, untaxed, ' + why + ')', e.total > 25000 && !e.taxToConfirm && e.depositPlan.rule === 'insurance-ky' && e.depositPlan.depositCents === 0 && /nothing can be signed yet/.test(e.depositPlan.signHold), [e.total, e.depositPlan]);
    for (const f of ['formatRetailQuote', 'formatSingleQuote', 'formatInsuranceScope']) {
      const bad = body(FIN[f](ins(addr), meta).html), good = body(FIN[f](ins(KYOK), meta).html);
      ok(f + ': insurance, ' + why + ': its terms stay and its signature lines go', bad.includes(LATER) && !LINE.test(bad) && KY_TERMS.test(bad) === KY_TERMS.test(good) && LINE.test(good) && !good.includes(LATER), words(bad).slice(-900));
    }
    const bad = body(pdfOf(ins(addr))), good = body(pdfOf(ins(KYOK)));
    ok('the downloaded PDF: the same', bad.includes(LATER) && KY_TERMS.test(bad) && !/By signing below|Homeowner Signature/.test(bad) && /By signing below/.test(good) && !good.includes(LATER));
  }
  const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const draw = (doc) => { const p = new jsPDF('p', 'mm', 'letter'); require(path.join(JS, 'customer-estimate-pdf.js')).draw(p, doc, { lead: { firstName: 'Pat' }, brand: { legalName: 'No Big Deal Home Solutions', contact: {} }, rows: CER, quickQuote: QQ, depositRule: DR, jobs: [] }); return Buffer.from(p.output('arraybuffer')).toString('latin1'); };
  ok('the estimate list\'s PDF', /nothing to sign yet/.test(draw(HELD)) && !/By signing below|Homeowner signature/.test(draw(HELD)) && /Homeowner signature/.test(draw(GOOD)));
  { const doc = (ins(KYMIX), save()), fine = (ins(KYOK), save());
    ok('…an insurance one too', /nothing to sign yet/.test(draw(doc)) && !/By signing below|Homeowner signature/.test(draw(doc)) && /Homeowner signature/.test(draw(fine)));
    ok('…and nothing made from it is signed', /nothing can be signed yet/.test(VIEW.noTermsReason(doc, {}, cents(doc.grandTotal))) && HOLD.holdOver({ est: doc, lead: {}, room: {} }) > 0 && VIEW.noTermsReason(fine, {}, cents(fine.grandTotal)) === '' && HOLD.holdOver({ est: fine, lead: {}, room: {} }) === null); }
  const gen = page(['estimate-config', 'ky-insurance-law', 'deposit-rule', 'customer-estimate-rows', 'document-generator', 'document-generator-templates', 'document-generator-library']).NBDDocGen;
  const prop = (o) => body(gen.renderProposal(Object.assign({ homeownerName: 'Pat Sample', address: MIXED, totalPrice: '$30,000.00' }, o))), opts = (o) => body(gen.renderProposalOptions(Object.assign({ homeownerName: 'Pat Sample', address: MIXED, tierPrices: { good: 24000, better: 30000 } }, o)));
  const held = { taxNote: CER.taxNote(HELD), signLater: LATER };
  ok('the proposal', prop(held).includes(LATER) && !/class="signature-block"/.test(prop(held)) && /TOTAL PROJECT COST BEFORE SALES TAX/.test(prop(held)) && !/nbd-noc-page/.test(prop(held)) && /nbd-noc-page/.test(prop({ address: OH })) && /class="signature-block"/.test(prop({ address: OH })) && !/BEFORE SALES TAX/.test(prop({ address: OH })));
  ok('the package comparison: no initials, and the tax is to be confirmed', opts(held).includes(LATER) && opts(held).includes(NOTE) && !/Initials/.test(opts(held)) && /Initials/.test(opts({ address: OH })) && !/nothing to sign/.test(opts({ address: OH })), words(opts(held)));
}

t.section('Nothing is signed or billed at a price with no tax');
{
  const lead = { address: OH };
  ok('no contract to sign, even once the address is corrected, until it is saved again', /open the estimate and save it again/.test(VIEW.noTermsReason(Object.assign({}, HELD, { addr: OH }), lead, cents(HELD.grandTotal))) && /don’t agree|has no state/.test(VIEW.noTermsReason(HELD, lead, cents(HELD.grandTotal))) && VIEW.noTermsReason(GOOD, lead, cents(GOOD.grandTotal)) === '');
  ok('…on a possible Kentucky insurance job too', /(save it|save the estimate) again/.test(VIEW.noTermsReason(HELD, { address: '1 Test St, Florence, KY 41042', claimNumber: 'TEST-1' }, cents(HELD.grandTotal))));
  ok('a deal page: no package on it, whatever its price', HOLD.holdOver({ est: HELD, lead, room: {} }) === 1 && HOLD.holdOver({ lead, room: { address: OH, depositBasis: { taxToConfirm: true } } }) === 1);
  ok('…nor on the old page once the estimate is right', HOLD.holdOver({ est: GOOD, lead, room: { address: OH }, taxWaiting: true }) === 1 && HOLD.holdOver({ est: GOOD, lead, room: { address: OH } }) === null);
  const plan = DR.fromEstimate(HELD, { lead });
  ok('the deposit is nothing until then', plan.depositCents === 0 && plan.addressHold === true && DR.invoiceDeposit(plan).awaitingAddress === true);
  let msg = ''; try { require(path.join(FN, 'supplement-invoice.js')).planSupplementInvoice({ est: HELD, estimateId: 'E1', bill: [], billed: [] }); } catch (e) { msg = e.message; }
  ok('no invoice from the server', /^No invoice|^Invoice not made\. This estimate was saved with its sales tax/.test(msg), msg);
}

t.section('Job Templates');
{
  const JT = W.JobTemplates, id = 'jt_test_flat';
  const pick = (o) => JT.resolveSelection([{ templateId: id, itemChoices: [{ include: true, flatPrice: 26000 }] }], Object.assign({ draftTemplate: TPL, jobMode: 'cash', county: 'hamilton-oh', taxOn: true, addr: OH }, o));
  const good = pick(), bad = pick({ addr: MIXED });
  ok('(a made-up $26,000 job is taxed)', good.totals.tax > 0 && !good.taxToConfirm, [good.totals.total, good.totals.tax]);
  ok('held the same way, and the rate is kept for a Quick Quote made from it', bad.taxToConfirm === true && bad.totals.tax === 0 && bad.taxOn === true && bad.heldTaxRate === good.totals.taxRate, [bad.totals.tax, bad.heldTaxRate]);
  ok('…not with sales tax off', !pick({ addr: MIXED, taxOn: false }).taxToConfirm);
  const doc = JT.buildEstimatePayload(bad, { addr: MIXED });
  ok('its estimate carries the mark, no tax and no terms', doc.taxToConfirm === true && doc.tax === 0 && doc.taxOn === true && doc.depositPlan.rule === 'address-hold');
  ok('…and one with a clear address does not', !('taxToConfirm' in JT.buildEstimatePayload(good, { addr: OH })));
}

t.section('A Quick Quote with no state');
{
  const m = (address) => QQ.buildModel({ lines: [{ text: 'New roof', price: '30000' }], taxOn: true, taxPct: '7', lead: { firstName: 'Pat', address } });
  const h = words(QQ.renderHtml(m(NONE)));
  ok('the same line, and no tax figure', h.includes(NOTE) && !/2,100\.00|32,100\.00/.test(h) && /Total before sales tax \$30,000\.00/.test(h), h);
  ok('the rep is told why', /has no state.*Sales tax prints as to be confirmed until then\./.test(m(NONE).terms.warning), m(NONE).terms.warning);
}

(async () => {
  t.section('Made and billed from the screens');
  {
    let saved = null; W._saveEstimate = async (p) => { saved = clone(p); return 'x1'; };
    const make = async (o) => { saved = null; await W.JobTemplates.createEstimate([{ templateId: 'jt_test_flat', itemChoices: [{ include: true, flatPrice: 26000 }] }], Object.assign({ draftTemplate: TPL, jobMode: 'cash', county: 'hamilton-oh', taxOn: true }, o)); return saved; };
    const none = await make({}), fine = await make({ addr: OH });
    ok('a job template saved with no customer is held as well', none.taxToConfirm === true && none.tax === 0 && none.depositPlan.rule === 'address-hold' && fine.tax > 0 && !fine.taxToConfirm, [none.tax, fine.tax]);
    W.doc = () => ({}); W.collection = () => ({}); W._db = {}; W.getDoc = async () => ({ exists: () => true, data: () => HELD });
    let msg = ''; try { await W.InvoicePipeline.createInvoiceFromEstimate('e1'); } catch (e) { msg = e.message; }
    ok('Create Invoice says why there is none', /^No invoice made\. This estimate was saved with its sales tax/.test(msg), msg);
  }

  t.section('The customer\'s own pages');
  const TOKEN = 'PORTALTOKEN1234567890AB', CO = 'coA';
  const open = async (doc, name, body) => {
    PW.reset({ 'leads/lead-1': { userId: 'uRep', companyId: CO, stage: 'estimate_sent_cash', firstName: 'Pat', address: doc.addr }, ['companies/' + CO]: { ownerId: 'uOwner' }, 'users/uRep': { displayName: 'Riley Rep', companyId: CO },
      ['portal_tokens/' + TOKEN]: { leadId: 'lead-1', ownerUid: 'uRep', companyId: CO, expiresAt: PW.Timestamp.fromMillis(Date.now() + 864e5), uses: 0, maxUses: 100 },
      'estimates/e1': Object.assign(clone(doc), { leadId: 'lead-1', userId: 'uRep', companyId: CO, sharedWithHomeowner: true, createdAt: PW.Timestamp.now() }) });
    return (await PW.post(PORTAL[name], Object.assign({ token: TOKEN }, body))).body;
  };
  const read = async (doc) => {
    const data = await open(doc, 'getEstimateForView', { estimateId: 'e1' });
    const root = { h: '', set innerHTML(v) { this.h = String(v); }, get innerHTML() { return this.h; }, addEventListener() {}, querySelector: () => null };
    const sb = { document: { getElementById: (id) => (id === 'evRoot' ? root : null), title: '', documentElement: { style: { setProperty() {} } }, body: null, referrer: '' },
      location: { hostname: 'example.test', search: '?token=' + TOKEN + '&estimateId=e1', origin: 'https://example.test' }, history: { length: 1, back() {} }, URLSearchParams, URL, setTimeout,
      console: { log() {}, warn() {}, error() {} }, fetch: async () => ({ ok: true, status: 200, json: async () => data }) };
    sb.window = sb; vm.runInNewContext(fs.readFileSync(path.join(JS, 'estimate-view.js'), 'utf8'), sb);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    return words(root.h);
  };
  const li = (addr) => { live(addr, { priceMode: 'line-item' }); return save(); };
  for (const [name, bad, good] of [['by package', HELD, GOOD], ['line by line', li(MIXED), li(OH)]]) {
    const b = await read(bad), g = await read(good);
    ok('the estimate page, ' + name + ': said once, and the total is before tax', b.split(NOTE).length === 2 && /Project Total before sales tax/.test(b), b);
    ok('…a clear address reads as before', !/before sales tax|to be confirmed/.test(g), g);
  }
  const card = (await open(HELD, 'getHomeownerPortalView')).estimate, fine = (await open(GOOD, 'getHomeownerPortalView')).estimate;
  ok('the card on the customer page carries no total until then', card && card.id === 'e1' && card.grandTotal === null && fine.grandTotal === GOOD.grandTotal, [card, fine]);
  ok('the shared files are the same on both sides', ['deposit-rule', 'customer-estimate-rows', 'quick-quote-logic'].every((f) => fs.readFileSync(path.join(JS, f + '.js')).equals(fs.readFileSync(path.join(FN, f + '.js')))));
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
