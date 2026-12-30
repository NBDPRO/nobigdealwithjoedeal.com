/**
 * tests/permit-line-2026-12-25.test.js
 *
 * WHY: every roof template and preset carries the Ohio permit line, so a
 * Kentucky quote printed "Residential Permit — OH County" (template sweep,
 * J-056). The line now follows the job's address. Neither state makes every
 * reroof need a permit (Ohio RCO 105.1 with its minor-repair exemption;
 * Kentucky KRS 198B.060 leaves single-family homes to the local government),
 * so the line no longer says one is required.
 *
 *   1. RULE       address → Ohio's line, Kentucky's line, or no state named
 *   2. BUILDER    presets, a typed address, a saved estimate
 *   3. TEMPLATES  all 22 templates that carry a permit
 *
 * Run: node tests/permit-line-2026-12-25.test.js
 */
'use strict';

const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('PERMIT LINE BY ADDRESS');

const PRO = path.join(__dirname, '..', 'docs/pro/js');
const FILES = ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'company-profile.js', 'tenant-rules.js', 'product-data.js',
  'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'roof-systems.js', 'estimate-catalog-xactimate.js',
  'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'estimate-scope-standard.js',
  'estimate-supplement.js', 'estimate-finalization.js', 'estimate-v2-ui.js'];
function boot() {
  const el = (tag) => ({ tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild: (c) => c, setAttribute() {}, getAttribute: () => null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], closest: () => null, focus() {}, remove() {} });
  const document = { head: el('head'), body: el('body'), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = { localStorage, document, addEventListener() {}, removeEventListener() {} };
  win.window = win;
  const box = vm.createContext({ window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Date, Math, JSON, Promise, CSS: { escape: String }, location: { origin: 'https://example.test', hostname: 'x' } });
  FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(PRO, f), 'utf8'), box, { filename: f }));
  // This browser holds the company's saved rates (the starters), so no roof quote stops (old-roof-rates-stop-2026-12-29).
  win._companyProfile.pricing.tierRates = Object.assign({}, win.NBD_ESTIMATE_CONFIG.TIER_RATES);
  return win;
}
const OH = '12 Sample St, Goshen, OH 45122', KY = '34 Example Ave, Covington, KY 41011';
const permits = (lines) => (lines || []).filter((l) => /^PRM RES/.test(l.code)).map((l) => l.code + ' | ' + l.name);
const ONLY_KY = 'PRM RES-KY | Residential Building Permit (Kentucky)', ONLY_OH = 'PRM RES-OH | Residential Building Permit (Ohio)', NO_STATE = 'PRM RES-OH | Residential Building Permit';

const W = boot(), CAT = W.NBD_XACT_CATALOG;

section('1. The rule');
{
  const p = (code, addr) => { const r = CAT.permitLine(code, addr); return r && r.code + ' | ' + r.name; };
  ok('an Ohio address keeps Ohio\'s line', p('PRM RES-OH', OH) === ONLY_OH, p('PRM RES-OH', OH));
  ok('a Kentucky address takes Kentucky\'s', p('PRM RES-OH', KY) === ONLY_KY, p('PRM RES-OH', KY));
  ok('and the other way round', p('PRM RES-KY', OH) === ONLY_OH, p('PRM RES-KY', OH));
  ok('a ZIP alone is enough', p('PRM RES-OH', '34 Example Ave 41011') === ONLY_KY, p('PRM RES-OH', '34 Example Ave 41011'));
  for (const [what, addr] of [['no address', ''], ['a street named Kentucky', '100 Kentucky Ave'], ['another state', '5 Main St, Austin, TX 78701'], ['a state and ZIP that disagree', '5 Main St, Newport, OH 41071']]) {
    ok(what + ': no state is named', p('PRM RES-OH', addr) === NO_STATE, p('PRM RES-OH', addr));
  }
  ok('no other line is touched', ['PRM COM', 'PRM HOA', 'RFG IWS', '', undefined].every((c) => CAT.permitLine(c, KY) === null));
  const lines = ['PRM RES-OH', 'PRM RES-KY'].map((c) => CAT.find(c));
  ok('neither line says a permit is required, or names the commercial code', lines.every((l) => /where one is needed/.test(l.reason) && !/required|OBC/i.test(l.reason + JSON.stringify(l.codeRefs))), lines.map((l) => [l.reason, l.codeRefs]));
}

section('2. The estimate builder');
{
  const UI = W.EstimateV2UI, st = UI.getState();
  const now = () => permits(UI._test.effectiveEstimate().lines);
  st.jobMode = 'cash';
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 2200, pitch: 6, waste: 1.15, ridgeLf: 40, eaveLf: 120, rakeLf: 90 });
  UI.loadPreset('standard-reroof');
  ok('a preset with no customer names no state', now().join() === NO_STATE, now());
  st.customer.address = KY;
  ok('a Kentucky address typed later: one Kentucky line', now().join() === ONLY_KY, now());
  ok('the scope itself moved, so the line can still be edited or removed', st.scope.filter((s) => /^PRM RES/.test(s.code)).map((s) => s.code).join() === 'PRM RES-KY');
  st.scope.push({ code: 'PRM RES-OH' });
  ok('the Ohio line added by hand on that job does not print twice', now().join() === ONLY_KY, now());
  st.customer.address = OH;
  ok('corrected to Ohio: one Ohio line', now().join() === ONLY_OH, now());
  st.scope = st.scope.map((s) => (/^PRM RES/.test(s.code) ? { code: 'PRM RES-OH', overrides: { qty: 2 } } : s));
  st.customer.address = KY;
  const l = UI._test.effectiveEstimate().lines.find((x) => /^PRM RES/.test(x.code));
  ok('a typed quantity stays with the line', l.code === 'PRM RES-KY' && l.quantity === 2, [l.code, l.quantity]);
  st.scope = st.scope.map((s) => (/^PRM RES/.test(s.code) ? { code: 'PRM RES-OH', savedCost: { materialCost: 11, laborCost: 7 } } : s));
  const saved = UI._test.effectiveEstimate().lines.find((x) => /^PRM RES/.test(x.code));
  ok('a saved Kentucky estimate keeps the cost it was quoted at and no longer says Ohio', saved.code === 'PRM RES-OH' && saved.name === 'Residential Building Permit' && saved.unitCost === 18, [saved.code, saved.name, saved.unitCost]);
}

section('3. Every job template');
{
  const JT = W.NBDJobTemplates || W.JobTemplates;
  const withPermit = W.NBD_JOB_TEMPLATES.filter((t) => t.items.some((i) => i.code === 'PRM RES-OH'));
  const got = (t, addr) => permits(JT.resolveSelection([{ templateId: t.id, itemChoices: t.items.map(() => ({ include: true })) }], { tier: 'better', jobMode: 'cash', addr }).lines).join();
  ok('22 templates carry a permit line', withPermit.length === 22, withPermit.length);
  ok('Kentucky job: Kentucky\'s line on all of them', withPermit.every((t) => got(t, KY) === ONLY_KY), withPermit.filter((t) => got(t, KY) !== ONLY_KY).map((t) => t.id + ' ' + got(t, KY)));
  ok('Ohio job: Ohio\'s line on all of them', withPermit.every((t) => got(t, OH) === ONLY_OH));
  ok('no customer yet: no state named', withPermit.every((t) => got(t, '') === NO_STATE));
  const two = JT.resolveSelection(withPermit.slice(0, 2).map((t) => ({ templateId: t.id })), { tier: 'better', jobMode: 'cash', addr: KY });
  ok('two templates on one Kentucky job: one permit', permits(two.lines).length === 1, permits(two.lines));
}

section('4. The quote asks before it charges one (Joe, 2026-12-26)');
(async () => {
  const JT = W.NBDJobTemplates || W.JobTemplates;
  const all = W.NBD_JOB_TEMPLATES.filter((t) => t.items.some((i) => i.code === 'PRM RES-OH'));
  const pick = (t) => [{ templateId: t.id, itemChoices: t.items.map(() => ({ include: true })) }];
  const run = (t, permit, extra) => JT.resolveSelection(pick(t), Object.assign({ tier: 'better', jobMode: 'cash', addr: OH }, permit === undefined ? {} : { permit }, extra));
  const bad = (f) => all.filter((t) => !f(t)).map((t) => t.id);
  ok('all 21 ask', !bad((t) => run(t, null).permitAsk === true && run(t, null).permitNeeded === null).length, bad((t) => run(t, null).permitAsk));
  ok('no permit line until it is a yes, and the same line as before on a yes', !bad((t) => !permits(run(t, null).lines).length && !permits(run(t, false).lines).length && permits(run(t, true).lines).join() === ONLY_OH && run(t, true).totals.total === run(t).totals.total).length);
  const pkgs = all.filter((t) => t.pricing === 'tierRates');
  const roof = pkgs.find((t) => t.id === 'jt_fr_asphalt_better');
  const big = { measurements: { rawSqft: 3000 }, county: 'hamilton-oh' };
  const fee = W.EstimateBuilderV2.PERMIT_COSTS['hamilton-oh'].cost;
  const yes = run(roof, true, big).perSq, no = run(roof, false, big).perSq;
  ok('a roof package drops the county fee that rides inside its price', pkgs.length === 11 && Math.abs(yes.subtotal - no.subtotal - fee) < 0.005, [yes.subtotal, no.subtotal, fee]);
  const plain = W.NBD_JOB_TEMPLATES.find((t) => !t.items.some((i) => i.code === 'PRM RES-OH') && t.pricing !== 'tierRates' && !t.items.some((i) => i.optional));
  ok('a job with no permit in it is not asked', plain && run(plain, null).permitAsk === false && run(plain, null).permitNeeded === null);

  const saved = [];
  W._saveEstimate = async (p) => { saved.push(p); return 'e' + saved.length; };
  const save = async (permit) => { try { await JT.createEstimate(pick(roof), { tier: 'better', jobMode: 'cash', addr: OH, permit, allowUnpriced: true, allowBelowFloor: true }); return 'saved'; } catch (e) { return e.permitUnanswered ? 'asked' : String(e.message); } };
  ok('not answered: it is not saved', await save(null) === 'asked' && await save(undefined) === 'asked' && !saved.length);
  const did = [await save(true), await save(false)];
  ok('answered: saved with the answer', did.join() === 'saved,saved' && saved[0].permitNeeded === true && saved[1].permitNeeded === false, did);
  await JT.createEstimate(pick(plain), { jobMode: 'cash', permit: null, allowUnpriced: true, allowBelowFloor: true });
  ok('a job with no permit saves nothing about one', saved.length === 3 && !('permitNeeded' in saved[2]));

  const UI = W.EstimateV2UI, st = UI.getState();
  Object.assign(st, { scope: [{ code: 'PRM RES-OH' }], permitNeeded: null, mode: 'per-sq', jobMode: 'cash', county: 'hamilton-oh' });
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 3000, pitch: 6 });
  const price = () => UI._test.effectiveEstimate().subtotal;
  JT.insertIntoV2(pick(roof), { permit: false });
  const without = price();
  ok('put into an open estimate on a no: the permit line goes, the answer stays', !st.scope.some((s) => /^PRM RES/.test(s.code)) && st.permitNeeded === false && UI._test.buildSavePayload(UI._test.effectiveEstimate(), st).permitNeeded === false);
  JT.insertIntoV2(pick(roof), { permit: true });
  ok('on a yes: one permit line, and the per-square price carries the county fee', st.scope.filter((s) => /^PRM RES/.test(s.code)).length === 1 && UI._test.effectiveEstimate().priceMode === 'per-sq' && Math.abs(price() - without - fee) < 0.005, [without, price(), fee]);
  done();
})().catch((e) => { console.log('  ✗ crashed: ' + e.stack); process.exit(1); });
