/**
 * tests/estimate-buy-cost-2026-12-27.test.js: what the company really pays for a
 * line's material (catalogCosts.buyCosts) reaches the margin and never a price.
 *
 * One saved cost used to do two jobs: the margin, and the customer's price (cost
 * times markup) on repairs, itemized quotes and insurance scopes. So a company could
 * not correct a cost without moving its prices. Pinned here, on made-up costs:
 *   1. with a paid cost on every line of the catalog, no template's price, line,
 *      tax or saved row moves, at any package, cash or insurance;
 *   2. the margin, the crew day-rate floor and the Internal View book the paid cost;
 *   3. a cost typed or replayed on the line, or an approved supplier price, wins;
 *   4. the book: a bad value never lands, a clear removes the entry.
 *
 * Every figure is made up. Run: node tests/estimate-buy-cost-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' (' + JSON.stringify(detail) + ')' : ''));
}
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', f), 'utf8');

(async () => {
  const w = world(true);
  const DOC = { version: 1, xactCosts: {}, buyCosts: {}, crewDayRates: { one: 111, two: 200 } };
  const GONE = {};
  w.db = {}; w._userClaims = { companyId: 'co' };
  w.__NBD_FS__ = {
    doc: () => ({}), deleteField: () => GONE, getDoc: async () => ({ exists: () => true, data: () => JSON.parse(JSON.stringify(DOC)) }),
    setDoc: async () => { throw new Error('not expected'); },
    updateDoc: async (_r, paths) => Object.keys(paths).forEach((p) => {
      const [f, k] = [p.slice(0, p.indexOf('.')), p.slice(p.indexOf('.') + 1)];
      if (paths[p] === GONE) delete DOC[f][k]; else DOC[f][k] = paths[p];
    }),
  };
  new Function('window', 'localStorage', src('catalog-costs.js'))(w, w.localStorage);
  new Function('window', src('margin-floor.js'))(w);
  const CC = w.NBDCatalogCosts, X = w.NBD_XACT_CATALOG, JT = w.JobTemplates, MF = w.NBDMarginFloor, L = w.EstimateLogic;
  await CC.hydrate();

  const TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
  const roofs = JT.list().filter((t) => t.tierPriced).map((t) => t.id);
  const each = (fn) => {
    const out = {};
    JT.list().forEach((t) => ['cash', 'insurance'].forEach((jobMode) => (t.tierPriced ? TIERS : ['better']).forEach((tier) => {
      let r; try { r = JT.resolveSelection([{ templateId: t.id }], { tier, jobMode, measurements: { rawSqft: 2310, pitch: 6 } }); } catch (e) { r = { error: String(e.message) }; }
      out[[t.id, jobMode, tier].join('/')] = fn(r);
    })));
    return out;
  };
  // Everything on the estimate except the three figures the paid cost is for.
  const priceSide = (r) => JSON.stringify(r, (k, v) => (['hardCost', 'internal', 'buyCostPerUnit', 'margin', 'marginPct'].includes(k) ? undefined : v));
  const costSide = (r) => (r.totals ? r.totals.hardCost : null);

  console.log('\n1. No customer price moves');
  const before = each(priceSide), beforeCost = each(costSide);
  const paid = {};
  X.items.forEach((i, n) => { if (Number(i.materialCost) > 0) paid[i.code] = Math.round(i.materialCost * (n % 2 ? 0.4 : 1.7) * 100) / 100; });
  ok('the paid costs save', await CC.recordBuyCosts(paid) === true && Object.keys(DOC.buyCosts).length === Object.keys(paid).length, Object.keys(paid).length);
  const after = each(priceSide), afterCost = each(costSide);
  const moved = Object.keys(before).filter((k) => before[k] !== after[k]);
  ok('every template prices, prints and saves the same, at every package, cash and insurance', moved.length === 0 && Object.keys(before).length > 200, moved.slice(0, 5));
  const costMoved = Object.keys(beforeCost).filter((k) => beforeCost[k] !== afterCost[k]).length;
  ok('while the cost behind them did move', costMoved > 100, costMoved);

  console.log('\n2. The margin books what is paid');
  const roof = () => JT.resolveSelection([{ templateId: roofs[0] }], { tier: 'better', jobMode: 'cash', measurements: { rawSqft: 2310, pitch: 6 } });
  const r = roof(), t = r.totals;
  const want = r.lines.reduce((s, l) => s + l.quantity * ((l.buyCostPerUnit != null ? l.buyCostPerUnit : l.materialCostPerUnit) + l.laborCostPerUnit), 0);
  ok('hard cost is the paid material plus the labor', Math.abs(t.hardCost - want) < 0.01 && Math.abs(t.internal.hardCost - want) < 0.01 && t.internal.materialCost !== t.materialCost, [t.hardCost, want]);
  ok('margin is the total less that', Math.abs(t.internal.margin - (t.total - want)) < 0.01);
  ok('the margin line under the estimate reads it', MF.jobFromEstimate(t).costCents === Math.round(want * 100));
  const fl = JT.dayRateFloor(r);
  ok('so does the crew day-rate floor', fl.on === true && fl.costCents === Math.round(t.internal.materialCost * 100) + Math.max(Math.round(t.laborCost * 100), fl.crewCostCents), fl);
  const lines = MF.costBuildup(Object.assign({}, t, { lines: r.lines }));
  ok('the cost rows still add up to it', lines.rows.reduce((s, x) => s + (x.cents || 0), 0) === lines.costCents && lines.costCents === Math.round(want * 100), lines);

  const saved = MF.costBuildup({ mode: 'cash', total: t.total, tax: t.tax, materialCost: t.materialCost, laborCost: t.laborCost, hardCost: t.internal.hardCost, internal: t.internal,
    lines: r.lines.map((l) => ({ code: l.code, name: l.name, category: l.category, subcategory: l.subcategory, quantity: l.quantity, unit: l.unit, materialTotal: l.materialTotal, laborTotal: l.laborTotal })) });
  ok('and on a reopened estimate, whose rows keep only the cost its price is built on', saved.rows.reduce((s, x) => s + (x.cents || 0), 0) === saved.costCents && saved.costCents === lines.costCents, saved);

  console.log('\n3. What wins over it');
  const code = 'RFG 240-GAF-HDZ', M = { rawSqft: 2310, pitch: 6 };
  const one = (item) => L.resolveEstimate([item], M, { tier: 'better', mode: 'cash', countyTax: {} });
  const basis = X.byCode[code].materialCost;
  ok('the line carries it beside the cost its price is built on', X.find(code).buyCost === paid[code] && X.find(code).materialCost === basis && one(X.find(code)).lines[0].buyCostPerUnit === paid[code]);
  const typed = one(Object.assign({}, X.find(code), { materialCost: basis + 1 }));
  ok('a cost typed on the line, or replayed from a saved estimate, is the cost', typed.lines[0].buyCostPerUnit === undefined && typed.hardCost === typed.materialCost + typed.laborCost);
  CC.noteQuoteCost(code, { materialCost: 91, laborCost: 60 });
  ok('an approved supplier price is newer, so it sets both', X.find(code).materialCost === 91 && X.find(code).buyCost === undefined);
  CC.noteQuoteCost(code, null);
  const like = X.items.find((i) => i.costLike && paid[i.costLike]);
  await CC.recordBuyCosts({ [like.code]: null });
  ok('a line priced like another follows what that one costs', X.find(like.code).buyCost === paid[like.costLike], like.code);

  console.log('\n4. The book');
  await CC.recordBuyCosts({ [code]: null });
  ok('a clear removes it, and the line is back to one cost', !(code in DOC.buyCosts) && X.find(code).buyCost === undefined && one(X.find(code)).lines[0].buyCostPerUnit === undefined);
  ok('a zero, a negative, a word and an odd code are refused', await CC.recordBuyCosts({ [code]: 0, 'RFG SYN': -4, 'RFG IWS': 'x', 'a.b': 5 }) === false && !('a.b' in DOC.buyCosts));
  DOC.buyCosts = { [code]: 'junk' }; await CC.hydrate({ force: true });
  ok('a corrupted value never prices or costs a line', X.find(code).buyCost === undefined);
  const clean = each(costSide);
  ok('a company with none is exactly as before', Object.keys(beforeCost).every((k) => clean[k] === beforeCost[k]));

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
