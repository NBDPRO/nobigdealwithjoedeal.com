'use strict';
/**
 * company-price-boxes-2026-12-26.test.js (J-066, Joe "Build the price boxes")
 *
 * Three prices a company had nowhere to keep:
 *   1. gutters on a home of two stories or more, per foot (Settings > Estimates)
 *   2. LP SmartSide siding, per square      (Job Templates > Company prices)
 *   3. taking old gutters down, per foot    (Job Templates > Company prices)
 * All three ship blank, and so does the smallest total for gutter removal on
 * its own, a fourth box in the same list. Every company figure below is invented.
 *
 *   node tests/company-price-boxes-2026-12-26.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got))); }
}
const FILES = ['estimate-config.js', 'deposit-rule.js', 'estimate-catalog-xactimate.js', 'estimate-labor-catalog.js', 'estimate-logic-engine.js',
  'roof-systems.js', 'estimate-builder-v2.js', 'job-templates-data.js', 'job-templates.js', 'company-prices.js'];
function boot(o) {
  const x = o || {};
  const store = {};
  const win = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, CustomEvent: function () {} };
  if (x.addonPrices) win._companyProfile = { pricing: { addonPrices: x.addonPrices } };
  const retail = x.retail || {}; const cost = x.cost || {};
  win.NBDCatalogCosts = { jobItem: (k) => cost[k] || null, jobRetail: (k) => (k in retail ? retail[k] : null), jobRetails: () => retail, isLoaded: () => true };
  win._userClaims = { role: 'company_admin', companyId: 'c1' };
  win.window = win; win.globalThis = win; win.console = { log() {}, warn() {}, error() {}, info() {} };
  const els = {};
  const mk = () => ({ classList: { add() {}, remove() {}, contains: () => true }, setAttribute() {}, addEventListener() {}, focus() {}, _b: { innerHTML: '' }, querySelector(s) { return s === '.cp-body' ? this._b : null; } });
  win.document = { addEventListener() {}, getElementById: (id) => els[id] || null, querySelector: () => null, readyState: 'complete',
    createElement: mk, body: { appendChild(e) { els[e.id] = e; } } };
  vm.createContext(win);
  FILES.forEach((f) => vm.runInContext(read('docs/pro/js/' + f), win, { filename: f }));
  win._els = els;
  return win;
}
const JOB = { rawSqft: 2000, pitch: '6/12', tier: 'better', mode: 'cash' };
const quote = (addonPrices, extra) => boot({ addonPrices }).EstimateBuilderV2.calculatePerSq(Object.assign({}, JOB, extra));

console.log('\n1. Gutters on two stories');
const ONE = { guttersLf: 10 }, BOTH = { guttersLf: 10, guttersTwoStoryLf: 17 };
const G = { guttersLf: 100 };
ok('blank: a two story home uses the one gutter price, as before', quote(ONE, { ...G, stories: 2 }).addOns.gutters === 1000);
ok('blank by any spelling: null, "" and 0 all mean not set', [null, '', 0].every((v) => quote({ guttersLf: 10, guttersTwoStoryLf: v }, { ...G, stories: 2 }).addOns.gutters === 1000));
ok('set: one story keeps the one story price', quote(BOTH, { ...G, stories: 1 }).addOns.gutters === 1000 && quote(BOTH, G).addOns.gutters === 1000);
ok('set: two stories use the new price', quote(BOTH, { ...G, stories: 2 }).addOns.gutters === 1700);
ok('set: three stories use it too', quote(BOTH, { ...G, stories: 3 }).addOns.gutters === 1700);
{
  const a = quote(ONE, { ...G, stories: 2 }), b = quote(BOTH, { ...G, stories: 2 });
  ok('it replaces the gutter price, never adds to it', Math.round((b.subtotal - a.subtotal) * 100) === 70000, [a.subtotal, b.subtotal]);
  ok('the two story roof charge is the same either way', a.addOns.story === b.addOns.story && a.addOns.story > 0, [a.addOns.story, b.addOns.story]);
}
{
  const n1 = quote(ONE, { stories: 2 }), n2 = quote(BOTH, { stories: 2 });
  ok('a two story roof with no gutters does not move', n1.total === n2.total && n2.addOns.gutters === 0, [n1.total, n2.total]);
}
ok('no price ships with it', !/guttersTwoStoryLf:\s*[\d.]/.test(read('docs/pro/js/estimate-builder-v2.js')) && !('guttersTwoStoryLf' in boot().EstimateBuilderV2.ADDON_PRICES));

console.log('\n2. The Settings box');
const DASH = read('docs/pro/dashboard.html'), BOOTJS = read('docs/pro/js/dashboard-bootstrap.module.js');
const box = (/<input[^>]*id="v2addonGutters2Lf"[^>]*>/.exec(DASH) || [''])[0];
ok('it is on the page once, blank, and says what blank means', DASH.split('id="v2addonGutters2Lf"').length === 2 && !/value=/.test(box) && /placeholder="Same as gutters"/.test(box), box);
ok('it is painted from the company price, and blank when there is none', /addonField\('v2addonGutters2Lf',\s+'guttersTwoStoryLf',\s+null,\s+''\)/.test(BOOTJS));
ok('Save All stores it, and an emptied box clears it', /guttersTwoStoryLf:\s+num\('v2addonGutters2Lf', null\)/.test(BOOTJS));

console.log('\n3. LP siding and gutter removal: one all-in price each');
const bare = boot();
const T = bare.NBD_JOB_TEMPLATES, by = (id) => T.find((t) => t.id === id);
const LP = 'jt_ex_siding_lp_smartside', TEAR = 'jt_gr_tearoff_only';
const CASES = [[LP, 'SQ', 26.4, 1000], [TEAR, 'LF', 150, 3]];
const lineOf = (w, id) => w.JobTemplates.resolveSelection([{ templateId: id }], {}).lines.find((l) => l.unit === (id === LP ? 'SQ' : 'LF'));
CASES.forEach(([id, unit, qty, price]) => {
  const t = by(id);
  const i = t.items.findIndex((x) => x.custom && x.custom.ownPrice);
  const it = t.items[i];
  ok(id + ': one line, sold by the ' + unit, !!it && it.custom.unit === unit && t.items.filter((x) => x.custom && x.custom.ownPrice).length === 1);
  ok(id + ': no figure ships with it', !/materialCost|laborCost|fixedRetail|\$\s?\d/.test(JSON.stringify(t)));
  ok(id + ': with no price set, the line says so', (() => { const l = lineOf(bare, id); return l.costUnset === true && l.fixedRetail == null; })());
  const w = boot({ retail: { [bare.JobTemplates.jtCostKey(id, i)]: price } });
  const l = lineOf(w, id);
  ok(id + ': a new quote charges the company price times the quantity', l.fixedRetail === price && Number(l.quantity != null ? l.quantity : l.qty) === qty, l);
});
ok('gutter removal: nothing else is charged beside it', by(TEAR).items.every((x) => x.optional || (x.custom && x.custom.ownPrice)), by(TEAR).items.map((x) => x.code));
ok('gutter removal keeps the line position the template first shipped with', by(TEAR).items.findIndex((x) => x.custom) === 1);
ok('LP: the crew, trip, trim and delivery are not charged again', !by(LP).items.some((x) => /^(LAB (MOB|DEMOB|CLN)|SFT |MAT DEL)/.test(x.code || '')));
{
  const key = (n) => bare.JobTemplates.jtCostKey('jt_ex_siding_replace_elevation', n);
  const w = boot({ retail: { [key(1)]: 2, [key(2)]: 1 } });
  const ls = w.JobTemplates.resolveSelection([{ templateId: LP }], {}).lines;
  ok('LP: old siding and house wrap use the prices the company already has', ls.find((l) => /^Remove existing siding/.test(l.name)).fixedRetail === 2 && ls.find((l) => /^House wrap/.test(l.name)).fixedRetail === 1);
}

console.log('\n4. The smallest total for gutter removal on its own');
{
  const shipped = by(TEAR).minJobCharge, MIN = bare.JobTemplates.jtCostKey(TEAR, 9000);
  const lineKey = bare.JobTemplates.jtCostKey(TEAR, by(TEAR).items.findIndex((x) => x.custom && x.custom.ownPrice));
  const at = (retail, sel) => boot({ retail }).JobTemplates.resolveSelection(sel || [{ templateId: TEAR }], {});
  ok('blank: the minimum the template ships with stays', shipped > 0 && at({}).minJobCharge === shipped);
  ok('set: the company minimum is used, higher or lower', at({ [MIN]: 480 }).minJobCharge === 480 && at({ [MIN]: 120 }).minJobCharge === 120);
  const total = (min, lf) => at({ [lineKey]: 3, [MIN]: min }, [{ templateId: TEAR, itemChoices: { 0: { include: false }, 1: { qty: lf } } }]).totals.total;
  ok('a short run is billed the minimum', total(500, 50) === 500, total(500, 50));
  ok('a long run is billed by the foot, the minimum adds nothing', total(480, 400) === total(1, 400) && total(480, 400) >= 1200, [total(480, 400), total(1, 400)]);
  ok('it stays off every other template', T.filter((t) => t.ownMin).length === 1 && at({ [MIN]: 480 }, [{ templateId: LP }]).minJobCharge === (by(LP).minJobCharge == null ? null : by(LP).minJobCharge));
  const other = T.find((t) => Number(t.minJobCharge) > 480 && !t.ownMin);
  ok('sold with another job, the larger minimum still counts', at({ [MIN]: 480 }, [{ templateId: TEAR }, { templateId: other.id }]).minJobCharge === other.minJobCharge);
  const w = boot({ retail: { [MIN]: 480 } });
  ok('a copy of the template keeps the company minimum', w.JobTemplates.duplicate(TEAR).minJobCharge === 480 && by(TEAR).minJobCharge === shipped);
  const re = new RegExp((/if \(!\/(\^jt-.*?\$)\/\.test\(k\)\)/.exec(read('docs/pro/js/catalog-costs.js')) || [])[1]);
  ok('the company book saves it like any price, and no template line can share its key', re.test(MIN) && T.every((t) => t.items.length < 9000));
  bare.NBDCompanyPrices.openEditor();
  const html = bare._els.cpOverlay._b.innerHTML;
  ok('its box shows blank, and says what blank means', html.includes('data-cp-key="' + MIN + '" data-cp-initial=""') && html.includes('$' + shipped + ' if you leave it blank') && html.includes('per job'));
}

console.log('\n5. Where the owner finds them');
{
  bare.NBDCompanyPrices.openEditor();
  const html = bare._els.cpOverlay._b.innerHTML;
  const keyOf = (id) => bare.JobTemplates.jtCostKey(id, by(id).items.findIndex((x) => x.custom && x.custom.ownPrice));
  [LP, TEAR].forEach((id) => ok(id + ': its box shows without ticking "Show every line", blank', html.includes('data-cp-key="' + keyOf(id) + '" data-cp-initial=""')));
  ok('other lines with no preset stay behind the tick box', !html.includes('House wrap (whole house)'));
  ok('they are not in the preset list that setup copies', Object.keys(bare.NBDCompanyPrices.presetSnapshot(T)).every((k) => k !== keyOf(LP) && k !== keyOf(TEAR)));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
