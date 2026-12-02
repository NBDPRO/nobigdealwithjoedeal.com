#!/usr/bin/env node
/**
 * tests/deal-room-no-monthly-payment-2026-12-02.test.js
 *
 * Reg Z 12 CFR 1026.24(d), Joe 2026-12-02 ("Drop it for now"): no monthly
 * payment figure may be shown unless the APR, terms and down payment are shown
 * too. The deal room cannot show the APR, so it prints NO "$X/mo" at all.
 *
 *   A. a freshly generated deal page (close-board.js) has no "/mo" payment,
 *      no "Estimated payment" line, no APR; "Check my rate" still works
 *   B. the homeowner script (deal-room.js) offers Pay in Full only, even for a
 *      page whose data island still carries the old Acorn band
 *   C. deal pages uploaded BEFORE this change carry the line baked into their
 *      stored HTML: getDealRoom's stripDealRoomHtml cuts it when serving
 *
 * Run: node tests/deal-room-no-monthly-payment-2026-12-02.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + String(detail).slice(0, 400) : '')); failed++; }
}
// A monthly payment shown to a homeowner: "/mo", "a month", "per month", or the
// old "Estimated payment" label.
const PAYMENT = /\/mo\b|\b(a|per) month\b|Estimated payment/i;

function loadCB() {
  const win = { addEventListener() {}, _user: null };
  win.window = win;
  const doc = { getElementById: () => null, addEventListener() {}, querySelector: () => null };
  win.document = doc;
  const c = { window: win, document: doc, console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout, clearTimeout, navigator: {}, Date, Math, JSON };
  vm.createContext(c);
  vm.runInContext(read('docs/pro/js/estimate-config.js'), c);
  vm.runInContext(read('docs/assets/js/financing-band.js'), c);
  win._brand = () => ({ legalName: 'No Big Deal Home Solutions', contact: { phone: '(859) 420-7382', email: 'info@example.test' } });
  vm.runInContext(read('docs/pro/js/close-board.js'), c);
  return win.CloseBoard;
}
const tierOf = (p) => ({ price: p, description: '', lineItems: [] });
const DEAL = { id: 'd1', customerName: 'Pat', address: '1 Test St, Milford, OH 45150', repName: 'Joe', repEmail: 'jd@example.test', repPhone: '(859) 420-7382',
  tiers: { good: tierOf(11000), better: tierOf(13000), best: tierOf(15000) } };

console.log('A. a generated deal page prints no monthly payment');
{
  const html = loadCB().generatePageHTML(DEAL);
  const visible = html.replace(/<script type="application\/json" id="nbd-deal-data">[\s\S]*?<\/script>/, '').replace(/<style>[\s\S]*?<\/style>/g, '');
  ok('positive control: the page renders the three tier prices', /\$11,000\.00/.test(visible) && /\$13,000\.00/.test(visible) && /\$15,000\.00/.test(visible));
  ok('no "/mo", "a month", "per month" or "Estimated payment" anywhere in the page text', !PAYMENT.test(visible), (visible.match(/.{0,50}(\/mo\b|Estimated payment).{0,30}/i) || [''])[0]);
  ok('no tier-monthly markup', html.indexOf('tier-monthly') === -1);
  ok('no APR or specific rate printed', !/\d+(\.\d+)?\s*%/.test(visible) && !/11\.49|19\.99/.test(visible));
  ok('"Check my rate" is still there (a financing mention with no amount)', /data-deal-action="checkRate">Check my rate<\/a>/.test(html));
  const island = JSON.parse(/<script type="application\/json" id="nbd-deal-data">([\s\S]*?)<\/script>/.exec(html)[1]);
  ok('the data island carries no APR band', !island.band && !island.rates);
}

console.log('\nB. deal-room.js offers Pay in Full only');
{
  function row(islandObj, tier) {
    const els = { financeOpts: { innerHTML: '' }, submitBtn: { disabled: true } };
    let clickH = null;
    const doc = {
      getElementById: (i) => (i === 'nbd-deal-data' ? { textContent: JSON.stringify(islandObj) } : (els[i] || null)),
      querySelectorAll: () => [], querySelector: () => null,
      addEventListener: (ev, fn) => { if (ev === 'click') clickH = fn; }, visibilityState: 'visible',
    };
    const c = { window: { addEventListener() {} }, document: doc, navigator: {}, Math, JSON, Number, String, parseInt };
    vm.createContext(c);
    vm.runInContext(read('docs/pro/deal-room.js'), c);
    clickH({ target: { closest: (sel) => (sel === '[data-deal-tier]' ? { dataset: { dealTier: tier } } : null) } });
    return els.financeOpts.innerHTML;
  }
  const withBand = row({ prices: { better: 13000 }, band: { aprLo: 0.1149, aprHi: 0.1999, months: 60, lender: 'Acorn Finance' } }, 'better');
  ok('positive control: the Pay in Full row renders with the price', /Pay in Full/.test(withBand) && /\$13,000/.test(withBand), withBand);
  ok('a page whose island still has the old band prints no payment', !PAYMENT.test(withBand), withBand);
  const noBand = row({ prices: { better: 13000 } }, 'better');
  ok('no band: still no payment', !PAYMENT.test(noBand) && /Pay in Full/.test(noBand), noBand);
  ok('no APR or rate in the row', !/%/.test(withBand));
}

console.log('\nC. getDealRoom cuts the line from already-uploaded pages');
{
  const src = read('functions/deal-acceptance.js');
  const m = /function stripDealRoomHtml\(html\) \{[\s\S]*?\n\}/.exec(src);
  ok('stripDealRoomHtml found in functions/deal-acceptance.js', !!m);
  const strip = m ? vm.runInNewContext('(' + m[0].replace(/^function stripDealRoomHtml/, 'function') + ')') : (h) => h;
  const OLD = '<div class="tier-price">$13,000.00</div>\n'
    + '      <div class="tier-monthly">Estimated payment: $218–$299/mo with financing*</div><div class="tier-monthly-note">Estimated payment; actual rate, APR and term are set by the lender after approval</div>\n'
    + '      <div class="tier-desc">Better</div>';
  const out = strip(OLD);
  ok('positive control: the stored line has a payment before the strip', PAYMENT.test(OLD));
  ok('the "$X/mo" line and its label are gone after the strip', !PAYMENT.test(out) && out.indexOf('tier-monthly') === -1, out);
  ok('the tier price and description around it are untouched', out.indexOf('$13,000.00') !== -1 && out.indexOf('<div class="tier-desc">Better</div>') !== -1);
  ok('meta refresh / base are still stripped (existing behaviour)', strip('<meta http-equiv="refresh" content="0;url=x"><base href="x"><p>hi</p>') === '<p>hi</p>');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
