/**
 * tests/jt-roof-pricing-2026-12-19.test.js — Joe's locked pricing decisions
 * for job templates (2026-12-19), checked by behaviour:
 *
 *   1. Low-pitch waste: nothing below 1.15 (15%) for a pitch up to 4/12.
 *   2. The ten jt_fr_* roof templates are priced on the per-square tier rates
 *      (one package line at calculatePerSq's subtotal; the scope lines are
 *      included at no price of their own). Insurance keeps line pricing.
 *   3. Small-roof minimum: a company setting, off until set.
 *   4. Company line-item rates win over this device's, and only when set.
 *   5. Crew day-rate floor: off with no rates; one person on repairs, two on
 *      replacements; under the floor, createEstimate refuses unless the owner
 *      said yes (allowBelowFloor).
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/jt-roof-pricing-2026-12-19.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const PRO_JS = path.join(ROOT, 'docs', 'pro', 'js');
const STACK = ['estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
  'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js'];

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

// Invented fixture values (tests only).
const FAKE = { mat: 1, lab: 2, crewOne: 9000, crewTwo: 18000, crewShort: 4000, smallUnder: 20, smallAmount: 99999 };

function boot(book, companyPricing) {
  const win = {}; win.window = win;
  const store = {};
  win.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  if (book) win.NBDCatalogCosts = book;
  if (companyPricing) win._companyProfile = { pricing: companyPricing };
  const el = () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, addEventListener() {}, setAttribute() {} });
  const sb = { window: win, localStorage: win.localStorage, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    document: { createElement: el, addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    navigator: {}, setTimeout, clearTimeout, Date, Math, JSON };
  vm.createContext(sb);
  STACK.forEach((f) => vm.runInContext(fs.readFileSync(path.join(PRO_JS, f), 'utf8'), sb, { filename: f }));
  return win;
}
const book = (crew) => ({ jobItem: () => ({ materialCost: FAKE.mat, laborCost: FAKE.lab }), jobItemKeys: () => [], crewDayRates: () => crew || null });

(async () => {
  // 1. low-pitch waste
  {
    const W = boot(null).EstimateBuilderV2;
    const f = W.wasteFactorForPitch;
    ok('flat, 2/12, 3/12 and 4/12 all take 1.15', [0, 2 / 12, 3 / 12, 4 / 12].every((p) => f(p) === 1.15), [0, 2, 3, 4].map((n) => f(n / 12)));
    ok('nothing under 1.15 anywhere from flat to 14/12', [0, 0.1, 0.25, 0.33, 0.5, 0.75, 1, 14 / 12].every((p) => f(p) >= 1.15));
    ok('steeper pitches are unchanged: 9/12 1.17, 12/12 1.20', f(9 / 12) === 1.17 && f(1) === 1.20);
  }

  // 2. jt_fr_* on the tier rates
  {
    const win = boot(book(null));
    const JT = win.JobTemplates;
    const fr = win.NBD_JOB_TEMPLATES.filter((t) => /^jt_fr_/.test(t.id));
    ok('all eleven jt_fr_* templates are tier-rate priced', fr.length === 11 && fr.every((t) => JT.perSqPriced(t)), fr.map((t) => t.id));
    ok('no other template is tier-rate priced', win.NBD_JOB_TEMPLATES.filter((t) => !/^jt_fr_/.test(t.id)).every((t) => !JT.perSqPriced(t)));
    const r = JT.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }], {});
    const pkg = r.lines.filter((l) => /^JT PKG-/.test(l.code));
    ok('one package line, priced at the per-square subtotal', pkg.length === 1 && r.perSq && pkg[0].fixedRetail === r.perSq.subtotal, pkg.map((l) => l.fixedRetail));
    ok('the package uses the 1.15 waste floor and the template tier', r.perSq && r.perSq.waste === 1.15 && r.perSq.tier === 'better', r.perSq);
    const scope = r.lines.filter((l) => !/^JT PKG-/.test(l.code));
    ok('the scope lines are included in the package at no price of their own', scope.length > 0 && scope.every((l) => l.fixedRetail === 0), scope.map((l) => [l.code, l.fixedRetail]));
    const sub = (id) => JT.resolveSelection([{ templateId: id }], {}).perSq.subtotal;
    ok('good < better < best on the same roof', sub('jt_fr_asphalt_good') < sub('jt_fr_asphalt_better') && sub('jt_fr_asphalt_better') < sub('jt_fr_asphalt_best'));
    const ins = JT.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }], { jobMode: 'insurance' });
    ok('insurance keeps its itemized line prices: no package line', !ins.lines.some((l) => /^JT PKG-/.test(l.code)) && !ins.perSq);
    const CER = require('../functions/customer-estimate-rows.js');
    const shown = CER.buildDisplayRows(JT.buildEstimatePayload(r, {})).filter((x) => !/^(TAX|ADJ)$/.test(x.code) && x.total !== 0);
    ok('homeowner paper: the package is the one priced line, no covered row at $0.00', shown.length === 1 && /^JT PKG-/.test(shown[0].code)
      && !CER.buildDisplayRows(JT.buildEstimatePayload(r, {})).some((x) => x.total === 0 && Number(String(x.qty).replace(/[^\d.]/g, '')) > 0), shown.map((x) => x.code));
    const rep = win.NBD_JOB_TEMPLATES.find((t) => t.jobType === 'repair');
    ok('a repair template gets no package line', !JT.resolveSelection([{ templateId: rep.id }], {}).lines.some((l) => /^JT PKG-/.test(l.code)));
  }

  // 3. small-roof minimum
  {
    const off = boot(null).EstimateBuilderV2;
    const on = boot(null, { smallRoofMinimum: { underSq: FAKE.smallUnder, amount: FAKE.smallAmount } }).EstimateBuilderV2;
    const small = { rawSqft: 1000, pitch: '6/12', tier: 'good' };
    const big = { rawSqft: 3000, pitch: '6/12', tier: 'good' };
    ok('off by default: no small-roof add-on', off.calculatePerSq(small).smallRoofApplied === false);
    const s = on.calculatePerSq(small);
    ok('set: a roof under the square count is raised to the minimum before tax', s.smallRoofApplied === true && s.subtotal >= FAKE.smallAmount, { applied: s.smallRoofApplied, sub: s.subtotal, sq: s.sq });
    ok('set: a roof at or over the square count is untouched', on.calculatePerSq(big).smallRoofApplied === false);
    ok('a half-filled setting stays off', off.smallRoofMinimumOf({ underSq: FAKE.smallUnder, amount: '' }) === null && off.smallRoofMinimumOf({ underSq: null, amount: FAKE.smallAmount }) === null);
  }

  // 4. company line-item rates
  {
    const dev = boot(null).EstimateBuilderV2.lineItemSettings();
    const co = boot(null, { lineItemRates: { materialMarkupPct: 0.4, overheadPct: 0.3, profitPct: 0.2 } }).EstimateBuilderV2.lineItemSettings();
    ok('set: the company rates win', co.materialMarkupPct === 0.4 && co.overheadPct === 0.3 && co.profitPct === 0.2, co);
    const part = boot(null, { lineItemRates: { materialMarkupPct: null, overheadPct: 0.3, profitPct: '' } }).EstimateBuilderV2.lineItemSettings();
    ok('a blank company rate keeps the device value', part.overheadPct === 0.3 && part.materialMarkupPct === dev.materialMarkupPct && part.profitPct === dev.profitPct, part);
  }

  // 5. crew day-rate floor
  {
    const none = boot(book(null)).JobTemplates;
    ok('no crew rates: the check is off', none.dayRateFloor(none.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }], {})).on === false);
    const win = boot(book({ one: FAKE.crewOne, two: FAKE.crewTwo, oneShort: FAKE.crewShort }));
    const JT = win.JobTemplates;
    const rep = win.NBD_JOB_TEMPLATES.find((t) => t.jobType === 'repair');
    const fr = win.NBD_JOB_TEMPLATES.find((t) => t.id === 'jt_fr_asphalt_better');
    ok('one person on a repair, two on a replacement', JT.crewSizeOf(rep) === 1 && JT.crewSizeOf(fr) === 2);
    // Joe, 2026-12-21: these six short installs are one-person jobs; the other four stay two.
    const byId = (id) => win.NBD_JOB_TEMPLATES.find((t) => t.id === id);
    const SOLO = ['jt_gr_downspout_ext_4ea', 'jt_gr_guard_install_50lf', 'jt_gi_downspout_only', 'jt_vt_turbine_vent_install', 'jt_vt_power_attic_fan', 'jt_vt_solar_attic_fan'];
    const PAIR = ['jt_lf_kickout_install', 'jt_gi_partial_run_60', 'jt_vt_bath_fan_termination', 'jt_ex_window_replace_1'];
    ok('Joe\'s six one-person installs count 1 person; the other four short installs stay 2',
      SOLO.every((id) => byId(id) && JT.crewSizeOf(byId(id)) === 1) && PAIR.every((id) => byId(id) && JT.crewSizeOf(byId(id)) === 2),
      SOLO.concat(PAIR).map((id) => id + ':' + (byId(id) ? JT.crewSizeOf(byId(id)) : 'missing')).join(' '));
    ok('only those six templates name their own crew', win.NBD_JOB_TEMPLATES.filter((t) => t.crew != null).map((t) => t.id).sort().join() === SOLO.slice().sort().join());
    ok('durations: hours up to 4 or a half day is a short day; days round up', JT.crewDaysOf({ durationHint: '2-3 hours' }).short === true
      && JT.crewDaysOf({ durationHint: 'Half day' }).short === true && JT.crewDaysOf({ durationHint: '1-2 days' }).days === 2
      && JT.crewDaysOf({ durationHint: '6 hours' }).short === false);
    const r = JT.resolveSelection([{ templateId: fr.id }], {});
    const fl = JT.dayRateFloor(r);
    ok('the crew cost counts against the price at a 50% floor', fl.on && fl.crew === 2 && fl.floorPct === 50 && fl.crewCostCents === FAKE.crewTwo * 100 * fl.days, fl);
    ok('the price needed is cost / (1 - floor)', fl.neededPreTaxCents === Math.ceil(fl.costCents * 2), fl);
    ok('an insurance scope is never checked', JT.dayRateFloor(JT.resolveSelection([{ templateId: fr.id }], { jobMode: 'insurance' })).on === false);
    let refused = null;
    try { await JT.createEstimate([{ templateId: fr.id }], { permit: true }); } catch (e) { refused = e; }
    ok('under the floor: createEstimate refuses and says what reaches it', refused && refused.belowCrewFloor && refused.belowCrewFloor.neededPreTaxCents === fl.neededPreTaxCents, refused && refused.message);
    let past = null;
    try { await JT.createEstimate([{ templateId: fr.id }], { allowBelowFloor: true, permit: true }); } catch (e) { past = e; }
    ok("the owner's yes (allowBelowFloor) gets past the floor check", !(past && past.belowCrewFloor), past && past.message);
  }

  console.log('jt-roof-pricing-2026-12-19: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
