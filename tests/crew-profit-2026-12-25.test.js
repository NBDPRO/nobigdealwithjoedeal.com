/**
 * tests/crew-profit-2026-12-25.test.js — profit after the crew, under the
 * margin in the estimate builder (J-060, plan idea 5).
 *
 * The owner sells by the square and pays his crew one of two ways: his own
 * crew by the day, a hired crew at flat rates. Pinned here, on made-up rates:
 *   1. the day math: people, half days, the two-person rate, a missing rate;
 *   2. a hired crew's lines: what the estimate says, a typed quantity, the
 *      stacked steep rates, a line with no rate, a flat price;
 *   3. the builder: the figure appears for the owner only, a clean reopen keeps
 *      it, and picking a crew never changes a price;
 *   4. nothing a customer, a crew or a supplier receives carries it.
 *
 * Every figure is made up. Run: node tests/crew-profit-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : ''));
}

const w = world(true);
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'margin-floor.js'), 'utf8'))(w);
const MF = w.NBDMarginFloor, V2 = w.EstimateV2UI;
const LINES = [['base', 'Tear-off and install', 'SQ'], ['load', 'Haul-away load', 'load'], ['steep', 'Steep', 'SQ'], ['story2', 'Two-story', 'SQ'],
  ['layer', 'Each extra layer', 'SQ'], ['deck', 'Decking', 'sheet'], ['chimS', 'Chimney small', 'each'], ['chimL', 'Chimney large', 'each'], ['cut1', 'Cut-up 1', 'SQ'],
  ['steep2', 'Very steep', 'SQ'], ['steep3', 'Extreme steep', 'SQ'], ['story3', 'Three-story', 'SQ'], ['cut2', 'Cut-up 2', 'SQ'], ['boot', 'Pipe boots past the first 4', 'each']];
const DAY = { one: 111, two: 200, oneShort: 71 };
const SUB = { base: 10, load: 50, steep: 2, steep2: 3, steep3: 4, story2: 1, story3: 5, layer: 6, deck: 7, chimS: 20, chimL: 30, cut1: 1, cut2: 2, boot: 9 };
w.NBDCatalogCosts = { SUB_RATE_LINES: LINES, crewDayRates: () => DAY, subRates: () => SUB };
const RATES = { day: DAY, sub: SUB };

// $10,000 before tax. $3,000 material, $2,500 labor on the lines, $400 of it a dumpster.
const EST = { mode: 'cash', total: 10700, tax: 700, hardCost: 5500, context: { sq: 20 }, lines: [
  { code: 'RFG X', name: 'Shingles', quantity: 20, unit: 'SQ', materialTotal: 2700, laborTotal: 2100 },
  { code: 'DSP 20YD', name: 'Dumpster', quantity: 1, unit: 'EA', materialTotal: 300, laborTotal: 400 }] };
const NO_DUMP = Object.assign({}, EST, { hardCost: 4800, lines: [EST.lines[0]] });
const ROOF = { sq: 20, pitch: 6, stories: 1, layers: 1, pipes: 3, chimneys: 1, cutUp: false };
const see = (plan, est, roof, rates) => MF.crewView(est || EST, plan, Object.assign({}, ROOF, roof), rates || RATES);

console.log('\n1. Own crew, by the day');
{
  let v = see({ kind: 'own', people: 3, days: 2 });
  ok('three people for two days are paid the one-person rate each', v.payCents === 66600, v);
  ok('the crew\'s pay replaces the labor on the lines, and the dumpster stays', v.profitCents === 1000000 - (550000 - 210000) - 66600, v);
  ok('profit per crew day is that over two days', v.perDayCents === Math.round(v.profitCents / 2), v);
  ok('a crew of two is paid its own rate', see({ kind: 'own', people: 2, days: 1 }).payCents === 20000);
  v = see({ kind: 'own', people: 1, days: 1.5 });
  ok('a half day is paid the short rate and still counts as a day out', v.payCents === 18200 && v.perDayCents === Math.round(v.profitCents / 2), v);
  ok('with no short rate a half day is paid in full', see({ kind: 'own', people: 1, days: 0.5 }, EST, {}, { day: { one: 111 } }).payCents === 11100);
  ok('no rates, no crew and an uncosted line each say so and show no figure', see({ kind: 'own', people: 2, days: 1 }, EST, {}, {}).state === 'no_day_rates'
    && see({ kind: 'own', people: 2 }).state === 'no_crew' && see({ kind: 'own', people: 2, days: 1 }, Object.assign({ costUnsetCount: 1 }, EST)).state === 'unknown');
  ok('the line names profit per crew day', /Profit per crew day: <strong>\$2,967<\/strong>/.test(MF.crewLineHtml(see({ kind: 'own', people: 3, days: 2 }))), MF.crewLineHtml(see({ kind: 'own', people: 3, days: 2 })));
}

console.log('\n2. A hired crew');
{
  const q = (roof, plan, est) => { const o = {}; see(Object.assign({ kind: 'sub' }, plan), est, roof).sub.rows.forEach((r) => { if (r.qty) o[r.key] = r.qty; }); return o; };
  ok('a plain roof pays the squares with waste, and a dumpster on the estimate means no haul-away load', JSON.stringify(q({})) === '{"base":20}', q({}));
  ok('with no dumpster the crew hauls one load, two at three layers', q({}, {}, NO_DUMP).load === 1 && q({ layers: 3 }, {}, NO_DUMP).load === 2);
  ok('steep rates stack: 8/12, 12/12, 16/12', q({ pitch: 9 }).steep === 20 && !q({ pitch: 9 }).steep2 && q({ pitch: 12 }).steep2 === 20 && !q({ pitch: 12 }).steep3 && q({ pitch: 16 }).steep3 === 20);
  ok('two stories, three stories, extra layers, cut-up and pipes past four follow the roof',
    JSON.stringify(q({ stories: 2, layers: 2, cutUp: true, pipes: 6 })) === '{"base":20,"story2":20,"layer":20,"cut1":20,"boot":2}' && JSON.stringify(q({ stories: 3 })) === '{"base":20,"story3":20}', q({ stories: 2, layers: 2, cutUp: true, pipes: 6 }));
  const deck = Object.assign({}, EST, { lines: EST.lines.concat({ code: 'D', name: 'OSB', subcategory: 'decking', unit: 'SF', quantity: 100, materialTotal: 0, laborTotal: 0 }) });
  ok('decking is counted in sheets', q({}, {}, deck).deck === 4);
  let v = see({ kind: 'sub' }, EST, { pitch: 12, stories: 2 });
  ok('the pay is the lines added up', v.payCents === 20 * (10 + 2 + 3 + 1) * 100, v);
  ok('materials and the dumpster stay on top of it', v.profitCents === 1000000 - (550000 - 210000) - 32000);
  ok('it is profit after the sub, with no per-day figure until days are typed', /^Profit after the sub: <strong>\$6,280<\/strong> \(62\.8%, sub paid \$320\)$/.test(MF.crewLineHtml(v)), MF.crewLineHtml(v));
  ok('days add a per-day figure', /Profit per day: <strong>\$3,140<\/strong>/.test(MF.crewLineHtml(see({ kind: 'sub', days: 2 }, EST, { pitch: 12, stories: 2 }))));
  v = see({ kind: 'sub', qty: { base: 25, load: 1, chimL: 2 } }, EST, { pitch: 8 });
  ok('a typed quantity wins, and the add-ons by the square follow it', v.payCents === (25 * 10 + 50 + 60 + 25 * 2) * 100, v.sub.rows.filter((r) => r.qty));
  ok('a crew paid to haul replaces the dumpster', v.profitCents === 1000000 - (550000 - 210000 - 70000) - v.payCents);
  v = see({ kind: 'sub', flat: 1500, qty: { base: 25 } });
  ok('one flat price for the job wins over the lines', v.payCents === 150000 && v.profitCents === 1000000 - 340000 - 150000, v);
  v = see({ kind: 'sub' }, EST, { stories: 2 }, { sub: { base: 10 } });
  ok('a line with no rate is named, never counted as free', /Not counted, no rate set: Two-story\./.test(MF.crewLineHtml(v)), MF.crewLineHtml(v));
  ok('with no sub rates it asks for them, and a flat price still works', see({ kind: 'sub' }, EST, {}, {}).state === 'no_sub_rates' && see({ kind: 'sub', flat: 900 }, EST, {}, {}).state === 'ok');
  ok('a hired crew by the day uses the day rates and reads as a sub', /^Profit after the sub: .*Profit per day: /.test(MF.crewLineHtml(see({ kind: 'subday', people: 1, days: 1 }))));
}

console.log('\n3. The builder');
{
  const roof = Object.assign({}, { rawSqft: 2000, pitch: 9, waste: 1.15, ridgeLf: 40, eaveLf: 120, rakeLf: 60, pipes: 3, chimneys: 0, stories: 1 });
  const doc = JSON.parse(JSON.stringify(w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', measurements: roof }), {})));
  doc.id = 'made-up'; doc.crewPlan = { kind: 'sub', people: null, days: 2, flat: null, qty: { load: 1 } };
  const T = V2._test;
  const open = (d) => { w._estimates = [JSON.parse(JSON.stringify(d))]; T.rehydrateFromSaved('made-up'); return T.effectiveEstimate(); };
  const est = open(doc);
  const saved = T.buildSavePayload(est, T.getState());
  ok('a reopened estimate keeps its crew, and saving writes it back', JSON.stringify(saved.crewPlan) === JSON.stringify({ kind: 'sub', people: null, days: 2, flat: null, qty: { load: 1 } }), saved.crewPlan);
  const none = Object.assign({}, doc); delete none.crewPlan;
  const est2 = open(none);
  ok('an estimate saved before this reopens with no crew picked, at the same total', T.crewView(est2).state === 'pick' && est2.total === est.total && T.buildSavePayload(est2, T.getState()).crewPlan === null);
  open(doc);
  ok('the crew is measured on the estimate\'s own roof', T.crewView(est).sub.rows.find((r) => r.key === 'steep').qty === est.context.sq, est.context);
  ok('who may see it: the owner and a company admin', MF.canFinalizeUnder('owner') && MF.canFinalizeUnder('company_admin') && !MF.canFinalizeUnder('sales_rep') && !MF.canFinalizeUnder('manager'));
  // Every box and line, drawn for a rep: none.
  const box = { hidden: false, innerHTML: 'x', contains: () => false };
  const real = w.document.getElementById;
  w.document.getElementById = (id) => (id === 'v2crew' ? box : null);
  const claims = w._userClaims;
  w._userClaims = { role: 'sales_rep', companyId: 'c1' }; T.renderCrew(est);
  ok('a rep gets no boxes and no figure', box.hidden === true && box.innerHTML === '', box);
  w._userClaims = { role: 'company_admin', companyId: 'c1' }; T.renderCrew(est);
  ok('the owner gets them', box.hidden === false && /v2crewKind/.test(box.innerHTML));
  w._userClaims = claims; w.document.getElementById = real;
}

console.log('\n4. Nothing that leaves the office carries it');
{
  const { execSync } = require('child_process');
  const ROOT = path.join(__dirname, '..');
  const hits = execSync('git grep -lE "crewPlan|subRates|crewLineHtml" -- docs functions ":!documentation"', { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
  ok('only the builder, the margin file, the private cost book and the owner Job Profit screen (with its server copy, which never sends it) know the crew\'s pay', hits.every((f) => /(estimate-v2-ui|margin-floor|catalog-costs|template-pricing-settings|layouts\/job-stack-logic|functions\/job-stack-logic|functions\/job-commissions-logic)\.js$/.test(f)), hits);
  const est = Object.assign({}, w.JobTemplates.resolveSelection([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', measurements: { rawSqft: 2000 } }).totals, { crewPlan: { kind: 'sub', flat: 98765 } });
  ok('the priced fields a customer signs do not include it', !/98765|crewPlan/.test(JSON.stringify(w.NBDCustomerEstimateRows.signedPriceSnapshot(est))));
  ok('no rate ships in the code', !/\d/.test((fs.readFileSync(path.join(ROOT, 'docs/pro/js/catalog-costs.js'), 'utf8').match(/const SUB_RATE_LINES = \[[\s\S]*?\n  \];/) || ['9'])[0].replace(/'[^']*'/g, '').replace(/\/\/.*/g, '')));
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
process.exit(fails.length ? 1 : 0);
