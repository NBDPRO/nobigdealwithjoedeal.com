/**
 * held-tax-corrected-2026-12-31.test.js
 *
 * An estimate or Quick Quote over $25,000 with no clear state is saved with its sales
 * tax to be confirmed (taxToConfirm). Once the address is right it is priced again at
 * the state's flat rate, 6.5% in Ohio and 6% in Kentucky until Joe's CPA confirms
 * (2026-12-31), not the county's rate and not the rate typed before. Only NBD's, only
 * one so marked: every other estimate keeps the tax it has today.
 *
 * Runs the real builder and the real Quick Quote screen. Every name, address and price
 * is made up. Zero deps.
 * Run: node tests/held-tax-corrected-2026-12-31.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const JS = path.join(__dirname, '..', 'docs/pro/js');
const DR = require(path.join(JS, 'deposit-rule.js')), LAW = require(path.join(JS, 'ky-insurance-law.js')), QQ = require(path.join(JS, 'quick-quote-logic.js'));
const t = K.suite('A corrected address: the state\'s sales tax rate on what was waiting for it'), ok = t.ok;
const OH = '1 Test St, Milford, OH 45150', KY = '1 Test St, Covington, KY 41011', MIXED = '1 Test St, Milford, KY 45150', NONE = '1 Test St', IN = '1 Test St, Lawrenceburg, IN 47025';
const HELD_SRC = fs.readFileSync(path.join(JS, 'held-tax.js'), 'utf8');
const addHeld = (w) => { vm.runInNewContext(HELD_SRC, { window: w }); return w; };
const clone = (o) => JSON.parse(JSON.stringify(o));

t.section('The rate');
{
  const H = addHeld({ NBDDepositRule: DR, NBDJurisdiction: LAW }).NBDHeldTax;
  const r = (address, lead) => { const x = H.rateFor(address, lead); return x && x.state + x.rate; };
  ok('6.5% in Ohio, 6% in Kentucky', r(OH) === 'OH0.065' && r(KY) === 'KY0.06', [r(OH), r(KY)]);
  ok('none while the address is not clear, or in another state', r(MIXED) === null && r(NONE) === null && r('') === null && r(OH, { state: 'KY' }) === null && r(IN) === null);
  ok('the state on the customer record is enough', r(NONE, { state: 'OH' }) === 'OH0.065');
  ok('the customer record\'s address counts when the paper has none, and its ZIP too', r('', { address: OH }) === 'OH0.065' && r('1 Test St, Milford, OH', { zip: '41011' }) === null, [r('', { address: OH }), r('1 Test St, Milford, OH', { zip: '41011' })]);
  ok('no rate without the address rules on the page', addHeld({}).NBDHeldTax.rateFor(OH) === null);
  const L = fs.readFileSync(path.join(JS, 'script-loader.js'), 'utf8');
  ok('the estimate builder loads it before itself', L.indexOf("'js/held-tax.js?v=1'") > 0 && L.indexOf("'js/held-tax.js?v=1'") < L.indexOf("'js/estimate-v2-ui.js?v="));
  ok('both copies of the rule are the same file', fs.readFileSync(path.join(JS, 'deposit-rule.js'), 'utf8').replace(/\r/g, '') === fs.readFileSync(path.join(__dirname, '../functions/deposit-rule.js'), 'utf8').replace(/\r/g, ''));
}

t.section('Estimates');
function boot(nbd, stateTax) {
  const w = world(nbd);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({ tierRates: { economy: 300, good: 900, better: 950, best: 1000, beyond: 1100 }, countyTax: { 'hamilton-oh': 0.09 } }, stateTax ? { stateTax } : {}) });
  w._companyProfileLoaded = true; w.NBDJurisdiction = LAW; w.NBDDepositRule = DR;
  return addHeld(w);
}
const doc = (w) => { const T = w.EstimateV2UI._test; return clone(T.buildSavePayload(T.effectiveEstimate(), w.EstimateV2UI.getState())); };
function made(w, address, county, more) {
  const st = w.EstimateV2UI.getState();
  Object.assign(st, { mode: 'per-sq', jobMode: 'cash', tier: 'good', county: county || '', permitNeeded: false, noSalesTax: false, scope: [{ code: 'LAB TO1', overrides: {} }, { code: 'RFG SYN', overrides: {} }], customer: Object.assign({}, st.customer, { address }) }, more);
  Object.assign(st.measurements, { rawSqft: 3000, pitch: 6 });
  return doc(w);
}
function reopen(w, saved, address, lead) {
  w._estimates = [Object.assign({ id: 'e1' }, clone(saved), { addr: address })];
  if (lead) { w._estimates[0].leadId = 'L1'; w._leads = [Object.assign({ id: 'L1' }, lead)]; }
  w.EstimateV2UI._test.rehydrateFromSaved('e1');
  const st = w.EstimateV2UI.getState(); st.customer = Object.assign({}, st.customer, { address });
  return doc(w);
}
const edit = (w, address) => { const st = w.EstimateV2UI.getState(); st.customer = Object.assign({}, st.customer, { address }); st._reopenedClean = false; return doc(w); };
{
  const held = made(boot(true), MIXED, 'hamilton-oh'), plain = made(boot(true), OH, 'hamilton-oh');
  ok('(the made-up job is held with a mixed address, and at the county rate with a clear one)', held.taxToConfirm === true && held.tax === 0 && plain.taxToConfirm !== true && plain.taxRate === 0.09, [held.taxToConfirm, held.tax, plain.taxRate]);
  const oh = reopen(boot(true), held, OH), ky = reopen(boot(true), held, KY);
  ok('corrected to Ohio: 6.5%, not the county\'s', oh.taxRate === 0.065 && oh.taxToConfirm !== true && oh.subtotal === held.subtotal && Math.round(oh.tax * 100) === Math.round(held.subtotal * 6.5), [oh.taxRate, oh.tax]);
  ok('corrected to Kentucky with the old Ohio county still picked: 6%', ky.taxRate === 0.06 && ky.taxToConfirm !== true, ky.taxRate);
  ok('still wrong: still held', reopen(boot(true), held, NONE).taxToConfirm === true && reopen(boot(true), held, MIXED).grandTotal === held.grandTotal);
  const w = boot(true); reopen(w, oh, OH); w.EstimateV2UI.getState()._reopenedClean = false;
  ok('saved again, it keeps that rate when it is opened and edited later', doc(w).taxRate === 0.065 && doc(w).grandTotal === oh.grandTotal);
  ok('a rate the company typed for the state comes first', reopen(boot(true, { OH: 0.05 }), held, OH).taxRate === 0.05);
  const li = made(boot(true), MIXED, 'hamilton-oh', { mode: 'line-item', scope: [{ code: 'RFG 240-GAF-HDZ', overrides: { qty: 120 } }] });
  ok('a line by line estimate as well', li.taxToConfirm === true && reopen(boot(true), li, OH).taxRate === 0.065, li.grandTotal);
}
{
  // Lincoln, 2026-12-31: the state that releases the hold is the state whose rate is charged.
  for (const rates of [null, { OH: 0.065, KY: 0.06 }]) {
    const who = rates ? 'company state rates on: ' : 'company state rates off: ';
    const held = made(boot(true, rates), NONE, 'hamilton-oh', { leadId: null }), heldKy = made(boot(true, rates), NONE, 'kenton-ky');
    ok(who + '(held with no state, a county picked)', held.taxToConfirm === true && heldKy.taxToConfirm === true && held.heldTax === true);
    const ky = reopen(boot(true, rates), held, NONE, { address: KY, state: 'KY', zip: '41011' }), oh = reopen(boot(true, rates), heldKy, NONE, { address: OH, state: 'OH', zip: '45150' });
    ok(who + 'the customer record\'s Kentucky beats the Ohio county still picked, and the other way round', ky.taxRate === 0.06 && ky.taxToConfirm === false && oh.taxRate === 0.065 && oh.taxToConfirm === false, [ky.taxRate, oh.taxRate]);
    ok(who + 'another state is not ours to tax: still held', reopen(boot(true, rates), held, IN).taxToConfirm === true && reopen(boot(true, rates), held, IN).tax === 0);
    const w = boot(true, rates), first = reopen(w, held, OH);
    ok(who + 'corrected, it stays marked', first.taxToConfirm === false && first.heldTax === true && first.taxRate === 0.065);
    const again = boot(true, rates); reopen(again, first, OH);
    const moved = edit(again, KY);
    ok(who + 'corrected to Ohio, saved, then changed to Kentucky: 6%, and its totals follow', moved.taxRate === 0.06 && Math.round(moved.tax * 100) === Math.round(moved.subtotal * 6) && moved.heldTax === true, [moved.taxRate, moved.tax]);
    ok(who + 'then back to an address with no clear state: held again', edit(again, MIXED).taxToConfirm === true && edit(again, OH).taxRate === 0.065);
    const signed = boot(true, rates); ok(who + 'opened and not changed, it keeps what was saved', reopen(signed, first, OH).grandTotal === first.grandTotal);
    const gone = boot(true, rates); delete gone.NBDHeldTax;
    const down = reopen(gone, held, OH);
    ok(who + 'if the rate file did not load, it stays held and is saved held', down.taxToConfirm === true && down.tax === 0 && down.heldTax === true, [down.taxToConfirm, down.taxRate]);
  }
  const held = made(boot(true), MIXED, 'hamilton-oh');
  // Papers made before its price or address changed are out of date (functions/signed-work.js isOutdated).
  const fix = reopen(boot(true), held, OH), w1 = boot(true), same = reopen(w1, Object.assign({}, fix, { heldTaxAt: 5 }), OH);
  ok('a correction is marked with its time', held.heldTaxAt > 0 && fix.heldTaxAt > 0 && fix.heldTaxKey !== held.heldTaxKey, [held.heldTaxKey, fix.heldTaxKey]);
  ok('saved again with the same price and address, the time is left alone', !('heldTaxAt' in same) && !('heldTaxKey' in same), same.heldTaxAt);
  ok('another address at the same price moves it', edit(w1, '2 Test St, Milford, OH 45150').heldTaxAt > 5);
  w1.EstimateV2UI.getState().measurements.rawSqft += 900;
  ok('so does another price', edit(w1, OH).heldTaxAt > 5);
  ok('a name that was only the old address follows the correction, and a typed one stays', held.name === MIXED && (() => { const w = boot(true); w._estimates = [Object.assign({ id: 'e1' }, clone(held), { addr: MIXED })]; w.EstimateV2UI._test.rehydrateFromSaved('e1'); return edit(w, OH).name; })() === OH && reopen(boot(true), Object.assign({}, held, { name: 'Back roof' }), OH).name === 'Back roof', held.name);
}
{
  const plain = made(boot(true), OH, 'hamilton-oh'), w = boot(true); reopen(w, plain, OH); w.EstimateV2UI.getState()._reopenedClean = false;
  ok('and has no such mark', !('heldTaxAt' in plain));
  ok('one that was never held keeps the county rate, new or reopened', doc(w).taxRate === 0.09 && doc(w).grandTotal === plain.grandTotal);
  const off = made(boot(true), MIXED, 'hamilton-oh', { noSalesTax: true });
  ok('"no sales tax" stays at none', off.taxToConfirm !== true && reopen(boot(true), off, OH).tax === 0);
  const theirs = made(boot(false), MIXED, 'hamilton-oh');
  ok('another company\'s held estimate goes back to its own rate', theirs.taxToConfirm === true && reopen(boot(false), theirs, OH).taxRate === 0.09, reopen(boot(false), theirs, OH).taxRate);
}

(async () => {
  t.section('Quick Quotes');
  let loader = null;
  const open = async (address, over, company) => {
    const dom = K.makeDom(), W = { _customerId: 'L1', _currentLead: { firstName: 'Pat', lastName: 'Sample', address, jobType: 'cash' }, _customerPhotos: [], nbdModal: { open() {}, close() {} }, NBDJurisdiction: LAW, NBDDepositRule: DR, NBDQuickQuote: QQ,
      _userClaims: { companyId: company || QQ.NBD_OWNER_UID }, db: {}, collection: () => 'c', getDocs: async () => ({ forEach() {} }) };
    if (loader) W.ScriptLoader = { load: (src) => loader(src, W) }; else addHeld(W);
    vm.runInNewContext(fs.readFileSync(path.join(JS, 'quick-quote.js'), 'utf8'), { window: W, document: dom.document, location: { hostname: 'x' }, console, setTimeout, clearTimeout });
    await W.openQuickQuote(Object.assign({ type: 'quick_quote', id: 'q1', taxToConfirm: true, quickQuote: { lines: [{ text: 'New roof', cents: 3000000 }], options: [], taxOn: true, taxPct: 7 } }, over));
    const $ = (id) => dom.document.getElementById(id);
    return { W, dom, box: $('qqTaxPct'), text: () => ($('qqTotals') || {}).textContent };
  };
  const oh = await open(OH), ky = await open(KY);
  ok('corrected to Ohio: the box and the price say 6.5%, not the 7% typed before', oh.box.value === '6.5' && /\(6\.5%\)\$1,950\.00/.test(oh.text()), [oh.box.value, oh.text()]);
  ok('corrected to Kentucky: 6%', ky.box.value === '6' && /\(6%\)\$1,800\.00/.test(ky.text()), ky.text());
  oh.box.value = '5'; K.fire(oh.dom, oh.box, 'input');
  ok('the rep can still change it', /\(5%\)\$1,500\.00/.test(oh.text()), oh.text());
  const lead = { address: MIXED }, saved = JSON.parse(JSON.stringify(QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'New roof', cents: 3000000 }], options: [], taxOn: true, taxPct: 7, lead, quoteDate: '2026-12-31', number: 'Q1' }))));
  const real = await open(OH, saved);
  ok('the quote as Quick Quote itself saves it while the address is wrong', saved.taxToConfirm === true && saved.grandTotal === 30000 && real.box.value === '6.5' && /\(6\.5%\)\$1,950\.00/.test(real.text()), [saved.taxToConfirm, saved.grandTotal, real.text()]);
  const still = await open(MIXED), never = await open(OH, { taxToConfirm: false }), theirs = await open(OH, null, 'someOtherCompany');
  ok('still wrong: still to be confirmed, with the typed rate kept', still.box.value === '7' && /to be confirmed/.test(still.text()), still.text());
  ok('one that was never held keeps the rate typed', never.box.value === '7' && /\(7%\)/.test(never.text()));
  ok('another company\'s keeps the rate typed', theirs.box.value === '7');
  const off = await open(OH, { quickQuote: { lines: [{ text: 'New roof', cents: 3000000 }], options: [], taxOn: false, taxPct: 7 } });
  ok('a quote with tax off stays off', !/Sales tax/.test(off.text()), off.text());
  const asked = [];
  loader = async (src, W) => { asked.push(src); addHeld(W); };
  const lazy = await open(OH);
  ok('it loads the rate itself when it opens a held one', asked.join() === '/pro/js/held-tax.js?v=1' && lazy.box.value === '6.5', asked);
  await open(OH, { taxToConfirm: false });
  ok('and asks for nothing on any other quote', asked.length === 1, asked);
  loader = async () => { throw new Error('offline'); };
  const down = await open(OH);
  ok('if the rate can not load, the quote does not open at the old rate', !down.box, down.text());
  // The real loader answers the same way when a file does not load (script-loader.js el.onerror).
  const SL = fs.readFileSync(path.join(JS, 'script-loader.js'), 'utf8');
  ok('(the loader resolves on an error)', /el\.onerror = \(\) => \{[\s\S]{0,900}?resolve\(\);\s*\};/.test(SL));
  loader = async () => {};
  const quiet = await open(OH), marked = await open(OH, { taxToConfirm: false, heldTax: 'OH' });
  ok('a file that quietly did not load stops it too, corrected before or not', !quiet.box && !marked.box);
  const other = await open(OH, null, 'someOtherCompany');
  ok('...but never another company\'s quote', other.box.value === '7');
  loader = null;

  t.section('A Quick Quote corrected before');
  const q = { taxToConfirm: false, heldTax: 'OH', quickQuote: { lines: [{ text: 'New roof', cents: 3000000 }], options: [], taxOn: true, taxPct: 6.5 } };
  const same = await open(OH, q), moved = await open(KY, q), typed = await open(OH, Object.assign({}, q, { quickQuote: Object.assign({}, q.quickQuote, { taxPct: 5 }) }));
  ok('its state changed: the new state\'s rate', moved.box.value === '6' && /\(6%\)\$1,800\.00/.test(moved.text()), moved.text());
  ok('its state did not: the saved rate, also one the rep typed', same.box.value === '6.5' && typed.box.value === '5');
  const lost = await open(IN, q), small = await open(NONE, Object.assign({}, q, { quickQuote: Object.assign({}, q.quickQuote, { lines: [{ text: 'New roof', cents: 900000 }] }) }));
  ok('no Ohio or Kentucky address: held, whatever the price', /to be confirmed/.test(lost.text()) && /to be confirmed/.test(small.text()), [lost.text(), small.text()]);
  // Pressing Save: the mark, its state, and when the price or address last changed (held-tax.js stamp).
  const press = async (address, over) => {
    let out = null;
    const o = await open(address, over), toasts = [];
    Object.assign(o.W, { auth: { currentUser: { uid: 'u1' } }, doc: () => ({ id: 'q1' }), serverTimestamp: () => 'now', updateDoc: async (ref, patch) => { out = patch; }, showToast: (m) => toasts.push(m) });
    K.click(o.dom, o.dom.document.getElementById('qqSave'));
    for (let i = 0; i < 20 && !out; i++) await new Promise((r) => setTimeout(r, 5));
    return out || { toasts };
  };
  const was = await press(OH, q), again = await press(OH, Object.assign({}, q, { heldTaxKey: was.heldTaxKey, heldTaxAt: 5 })), next = await press(KY, Object.assign({}, q, { heldTaxKey: was.heldTaxKey, heldTaxAt: 5 })), none = await press(OH, { taxToConfirm: false });
  ok('the mark is saved with NBD\'s quote, with its state and its time', was.heldTax === 'OH' && was.heldTaxAt > 5 && !!was.heldTaxKey, was);
  ok('saved with nothing changed, the time is left alone; a new address moves it', again.heldTax === 'OH' && !('heldTaxAt' in again) && next.heldTax === 'KY' && next.heldTaxAt > 5, [again.heldTaxAt, next.heldTax, next.heldTaxAt]);
  ok('a quote that was never held gets no mark', none.grandTotal > 0 && !('heldTax' in none) && !('heldTaxAt' in none), none);
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
