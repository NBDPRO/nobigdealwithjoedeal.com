/**
 * tests/estimate-itemized-no-ohp-2026-12-31.test.js — J-146 (item 16). Every
 * name, price and job is made up.
 *
 * A homeowner's itemized copy printed "Line Item Total (before O&P)",
 * "Overhead (10%)" and "Profit (10%)" beside dashes on a flat-price estimate
 * that has none, and the real figures on every other cash estimate. Overhead
 * and profit are the company's own (Joe, 2026-12-14): the copy carries them in
 * the line prices, to the same Subtotal, tax and total. An insurance scope and
 * the claim version keep the rows.
 *
 * Zero deps. Run: node tests/estimate-itemized-no-ohp-2026-12-31.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('No overhead or profit row on a homeowner\'s itemized copy (J-146)');
const ok = t.ok;
const ROWS = /overhead|profit|O&P|industry standard/i;

function builder(mode) {
  const W = world(true), byId = {};
  W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  W.EstimateV2UI.open({ leadId: 'L1' });
  W.EstimateV2UI.setJobMode(mode);
  return { W, V2: W.EstimateV2UI, est: () => W.EstimateV2UI._test.effectiveEstimate(), EF: W.EstimateFinalization };
}
const META = { customer: { name: 'Pat Sample', address: '100 Example St, Dayton, OH 45402' }, estimate: { number: 'T-1', date: '2026-12-31' } };
const cents = (s) => Math.round(Number(String(s).replace(/[$,]/g, '')) * 100);
const lastMoney = (s) => { const m = s.match(/\$[\d,.]+/g); return m ? cents(m[m.length - 1]) : null; };
const paper = (html) => {
  const doc = K.parseTags(html);
  const rows = doc.$$('tr').map((r) => r.text.replace(/\s+/g, ' ').trim());
  const of = (label) => { const r = rows.find((x) => x.indexOf(label) === 0); return r ? lastMoney(r) : null; };
  // A line's row has a code; its last figure is the line total.
  const lines = html.split('<tr').filter((r) => /<td class="code">[^<]/.test(r)).map((r) => lastMoney(r.split('</tr>')[0].split('<td').pop())).filter((c) => c != null);
  return { text: doc.$('body').text.replace(/\s+/g, ' '), of, lines };
};
const sum = (a) => a.reduce((x, y) => x + y, 0);

// ── flat prices only: the estimate has no overhead or profit at all ────────
{
  const b = builder('cash');
  b.V2.getState().noSalesTax = true;   // the rep's tick: these amounts are the prices as typed
  b.V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
  const p = paper(b.EF.formatEstimate(b.est(), 'insurance-scope', META).html);
  ok('a flat-price estimate says nothing about overhead or profit', !ROWS.test(p.text), p.text.match(ROWS));
  ok('…and still adds up', p.of('Line Item Total') === 340000 && p.of('Subtotal') === 340000 && p.of('ESTIMATE TOTAL') === 340000);
  b.V2.setJobMode('insurance');
  const i = paper(b.EF.formatEstimate(b.est(), 'insurance-scope', META).html);
  ok('priced as an insurance job it claims no 10% it never charged', !/Overhead \(|Profit \(|calculated at/.test(i.text), i.text.match(/.{20}Overhead.{40}/));
}
// ── a catalog job, with overhead and profit in its price ───────────────────
{
  const b = builder('cash');
  b.V2.loadPreset('small-repair');
  const e = b.est(), before = JSON.stringify(e);
  const p = paper(b.EF.formatEstimate(e, 'insurance-scope', META).html);
  ok('control: this estimate does carry overhead and profit', e.overhead > 0 && e.profit > 0);
  ok('a cash copy prints no overhead or profit row, and no sentence', !ROWS.test(p.text), p.text.match(ROWS));
  ok('its lines add up to the same Subtotal, to the cent', p.lines.length > 1 && sum(p.lines) === Math.round(e.subtotal * 100)
    && p.of('Line Item Total') === p.of('Subtotal') && p.of('Subtotal') === Math.round(e.subtotal * 100), [sum(p.lines), p.of('Subtotal'), e.subtotal]);
  ok('the total and the tax do not move', p.of('ESTIMATE TOTAL') === Math.round(e.total * 100) && p.of('Sales Tax') === Math.round(e.tax * 100), [p.of('ESTIMATE TOTAL'), e.total]);
  ok('the estimate itself is not changed by printing it', JSON.stringify(e) === before);

  b.V2.addCustomLine({ desc: 'Haul away', amount: '75' });
  const f = paper(b.EF.formatEstimate(b.est(), 'insurance-scope', META).html);
  ok('a flat price beside them prints as typed, and the lines still foot', f.lines.indexOf(7500) !== -1 && sum(f.lines) === f.of('Subtotal'), [f.lines, f.of('Subtotal')]);

  const scope = b.EF.formatEstimate(Object.assign({}, e, { mode: 'insurance' }), 'insurance-scope', META).html;
  ok('an insurance scope keeps its overhead and profit rows', /Overhead \(10%\)/.test(scope) && /Profit \(10%\)/.test(scope) && /calculated at 10%/.test(scope));
  const claim = b.EF.formatEstimate(e, 'claim-version', META).html;
  ok('so does the claim version, whatever the job', /Overhead \(10%\)/.test(claim) && /Line Item Total \(before O&amp;P\)/.test(claim));
}
t.done();
