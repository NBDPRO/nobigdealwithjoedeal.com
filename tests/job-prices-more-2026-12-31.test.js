/**
 * tests/job-prices-more-2026-12-31.test.js — a new skylight and two roof checks at
 * the company's own price for the whole job (J-136, docs/pro/js/repair-prices.js).
 *
 *   1. Switch off: everything prices as it did.
 *   2. New skylight: the job's price plus the company's rate on what the skylight
 *      costs it, on one customer line, cash and insurance. No cost typed, or a price
 *      missing: it stops and asks, and never goes back to its lines.
 *   3. A roof check is free with nothing saved and nothing to untick: no minimum, no
 *      crew floor, and it never takes another job's trip or minimum with it, in any
 *      order. Only a third party the rep ticks pays, and never on insurance work.
 *   4. A full roof beside a skylight job does not charge that skylight's flashing again.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Run: node tests/job-prices-more-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const world = require('./lib/estimate-world.js');
const read = (f) => fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8');
const RP_SRC = read('repair-prices.js'), CP_SRC = read('company-prices.js'), MF_SRC = read('margin-floor.js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const SKY = 'jt_lf_skylight_replace_curb', STORM = 'jt_se_storm_inspection', CERT = 'jt_mt_roof_certification', FREE = [STORM, CERT];
const key = (id, slot) => 'jt-' + id.replace(/_/g, '') + '-' + slot;
const code = (id) => 'JT ' + id.replace(/_/g, '').toUpperCase() + '-9001';
const BASE = 5050, RATE = 3, PATCH = 'jt_rr_patch_1sq', REFLASH = 'jt_lf_skylight_reflash', CHIM = 'jt_lf_chimney_reflash';
const ALL_ON = { [key(SKY, 9001)]: BASE, [key(SKY, 9003)]: RATE };

function boot(o) {
  o = Object.assign({ on: true, prices: ALL_ON, costs: {} }, o);
  const w = world(o.platform);
  w.NBDCatalogCosts = { jobItem: (k) => o.costs[k] || null, jobItemKeys: () => Object.keys(o.costs), jobRetail: (k) => (k in o.prices ? o.prices[k] : null), jobRetails: () => Object.assign({}, o.prices) };
  w.NBDFlags = { enabled: (n) => o.on && n === 'repairJobPrices' };
  if (o.file !== false) new Function('window', RP_SRC)(w);   // eslint-disable-line no-new-func
  return w;
}
const res = (w, sel, opts) => w.JobTemplates.resolveSelection(sel, Object.assign({ taxOn: false }, opts));
const total = (w, sel, opts) => res(w, sel, opts).totals.total;
const pick = (id, choices) => ({ templateId: id, itemChoices: choices });
const asks = (r) => r.lines.some((l) => l.costUnset && l.fixedRetail == null);
const shape = (r) => JSON.stringify([r.totals, r.minJobCharge, r.warnings, r.printed]);
const paper = (w, sel, opts) => w.NBDCustomerEstimateRows.buildDisplayRows(JSON.parse(JSON.stringify(w.JobTemplates.buildEstimatePayload(res(w, sel, opts), { name: 'ZZ Test' }))));
const up25 = (n) => Math.ceil(Math.round(n * 100) / 2500) * 25;

const W = boot(), GONE = boot({ file: false }), OFF = boot({ on: false }), BARE = boot({ prices: {} });
const ALL = GONE.NBD_JOB_TEMPLATES.map((t) => t.id);
const sky = (cost, more) => pick(SKY, Object.assign({ 1: { include: true, unitCost: cost } }, more));

const MINE = [SKY].concat(FREE);

// 1. Off.
[{}, { jobMode: 'insurance' }, { taxOn: true }].forEach((o, n) => {
  ok('switch off: every template as before, case ' + n, ALL.every((id) => shape(res(OFF, id, o)) === shape(res(GONE, id, o))));
  ok('nothing saved: every other template as before, case ' + n, ALL.every((id) => MINE.indexOf(id) !== -1 || shape(res(BARE, id, o)) === shape(res(GONE, id, o))));
  ok('on: every other template as before, case ' + n, ALL.every((id) => id === SKY || FREE.indexOf(id) !== -1 || shape(res(W, id, o)) === shape(res(GONE, id, o))));
});
[{ [key(SKY, 9001)]: BASE }, { [key(SKY, 9003)]: RATE }, { [key(SKY, 9001)]: BASE, [key(SKY, 9003)]: 0 }, { [key(SKY, 9001)]: 0, [key(SKY, 9003)]: RATE }].forEach((prices, n) => {
  ['cash', 'insurance'].forEach((jobMode) => {
    const w = boot({ prices }), r = res(w, sky(400), { jobMode });
    ok('a new skylight with only one of its two prices asks, never the old price, case ' + n + ' ' + jobMode, asks(r) && r.totals.total === 0 && r.warnings.some((x) => /save both its prices in Company prices/.test(x)), [r.totals.total, r.warnings]);
  });
});
ok('nothing saved at all: it asks too', asks(res(BARE, sky(400))));
ok('0 saved for a repair is no price: as before', shape(res(boot({ prices: { [key(PATCH, 9001)]: 0 } }), PATCH)) === shape(res(GONE, PATCH)));
ok('the shipped templates are not touched', W.JobTemplates.list().every((t) => t.items.every((i) => !i.unitCost && !i.wholeJob)) && W.JobTemplates.get(SKY).items[1].unitCost === true);

// 2. New skylight.
{
  const r = res(W, sky(400));
  ok('the job\'s price plus the rate on the cost', r.totals.total === up25(BASE + RATE * 400) && r.totals.subtotal === up25(BASE + RATE * 400) && !r.totals.minJobApplied, r.totals.total);
  ok('an odd cost rounds up to the shop\'s step', total(W, sky(413.37)) === up25(BASE + RATE * 413.37));
  ok('nothing to ask, no warning', !asks(r) && !r.warnings.length, r.warnings);
  ok('the skylight\'s cost counts in the margin, once', r.lines.filter((l) => l.materialTotal === 400).length === 1 &&
    Math.abs(r.totals.hardCost - 400 - res(GONE, SKY).totals.hardCost) < 0.01, [r.totals.hardCost, res(GONE, SKY).totals.hardCost]);
  const rows = paper(W, sky(400));
  ok('the customer sees one price and never the cost', rows.length === 1 && rows[0].code === code(SKY) && rows[0].total === r.totals.total && !/400|cost/i.test(JSON.stringify(rows)), rows);
  const none = res(W, SKY);
  ok('no cost typed: it stops and says so', asks(none) && none.warnings.some((x) => /^Price needed for Skylight Replacement: type what the new skylight costs you/.test(x)), none.warnings);
  ok('a cost of 0 is no cost', asks(res(W, sky(0))));
  const whole = W.JobTemplates.get(SKY).items.findIndex((i) => i.wholeJob);
  ok('a price typed for the whole job is the price', total(W, pick(SKY, { [whole]: { include: true, unitPriceOverride: 7775 } })) === 7775);
  ok('two skylights stop and ask', asks(res(W, sky(400, { 1: { include: true, qty: 2, unitCost: 400 } }))));
  ok('unticking changes nothing: it never goes back to its lines', total(W, sky(400, { [whole]: { include: false } })) === r.totals.total && asks(res(W, pick(SKY, { [whole]: { include: false } }))));
  const ins = res(W, sky(400), { jobMode: 'insurance' });
  ok('an insurance estimate carries the same one line at the same price', ins.totals.total === r.totals.total && JSON.stringify(paper(W, sky(400), { jobMode: 'insurance' }).map((x) => [x.code, x.total])) === JSON.stringify([[code(SKY), r.totals.total]]), [ins.totals, paper(W, sky(400), { jobMode: 'insurance' })]);
  ok('and asks the same way', asks(res(W, SKY, { jobMode: 'insurance' })));
  ok('the part\'s own line gone from the template: it asks', (() => { const w = boot(), t = JSON.parse(JSON.stringify(GONE.JobTemplates.get(SKY))); t.items.splice(1, 1); t.items.forEach((i, n) => { i.slot = n ? n + 1 : 0; }); w.JobTemplates.saveCustom(t); return asks(res(w, SKY)); })());
  const saved = boot({ costs: { [key(SKY, 1)]: { materialCost: 250, laborCost: 0 } } });
  ok('the company\'s saved cost is used until the rep types one', total(saved, SKY) === up25(BASE + RATE * 250) && total(saved, sky(400)) === up25(BASE + RATE * 400), total(saved, SKY));
  ok('a big house and a minimum change nothing', total(W, sky(400), { measurements: { rawSqft: 6400, pitch: 10, stories: 2 }, minJobCharge: 90000 }) === r.totals.total);
  const carp = W.JobTemplates.get(SKY).items.findIndex((i) => i.code === 'LAB CARP');
  ok('curb carpentry the rep ticks goes on top', total(W, sky(400, { [carp]: { include: true } })) > r.totals.total);
  ok('another company, its own prices, the same way', total(boot({ platform: false }), sky(400)) === r.totals.total);
  const t = W.JobTemplates.saveCustom(W.JobTemplates.get(SKY));
  ok('a template saved from the editor keeps only its own lines', t.items.every((i) => !i.unitCost && !i.wholeJob));
}

// 3. Roof checks, free.
FREE.forEach((id) => {
  [{}, { jobMode: 'insurance' }, { taxOn: true }, { minJobCharge: 9000 }].forEach((o, n) => {
    const r = res(W, id, o);
    ok(id + ': no charge, case ' + n, r.totals.total === 0 && r.totals.subtotal === 0 && r.totals.tax === 0 && !r.totals.minJobApplied && !asks(r) && !r.warnings.length, [r.totals.total, r.warnings]);
  });
  const rows = paper(W, id);
  ok(id + ': one line that says free', rows.length === 1 && / \(free\)$/.test(rows[0].desc) && rows[0].total === 0, rows);
  const items = W.JobTemplates.get(id).items, whole = items.findIndex((i) => i.wholeJob), hr = items.findIndex((i) => i.code === 'LAB DTL-HR'), photo = items.findIndex((i) => i.code === 'LAB PHOTO');
  ok(id + ': more hours or a part taken off is still no charge', total(W, pick(id, { [hr]: { include: true, qty: 5 }, [photo]: { include: false } })) === 0);
  const paidFor = boot({ prices: { [key(id, 9001)]: 875 } }), zero = boot({ prices: { [key(id, 9001)]: 0 } });
  ok(id + ': free whatever is saved, 0 or a price', total(zero, id) === 0 && total(paidFor, id) === 0 && !res(paidFor, id).warnings.length);
  ok(id + ': unticking its last line never brings the lines\' prices back', [W, paidFor].every((w) => total(w, pick(id, { [whole]: { include: false } })) === 0));
  [{ [whole]: { include: true, unitPriceOverride: 875 } }, { [hr]: { include: true, unitPriceOverride: 90 } }].forEach((ch, n) => {
    const r = res(W, pick(id, ch));
    ok(id + ': a price typed without saying who pays stays free and says so, case ' + n, r.totals.total === 0 && !asks(r) && r.warnings.some((x) => /stays free.*third party/.test(x)), [r.totals.total, r.warnings]);
  });
  const third = (more) => pick(id, { [whole]: Object.assign({ include: true, thirdParty: true }, more) });
  ok(id + ': a third party pays the typed price, or the saved one, and the line no longer says free', [res(W, third({ unitPriceOverride: 875 })), res(paidFor, third())].every((r) => r.totals.total === 875 && !/\(free\)/.test(JSON.stringify(r.lines))) && total(paidFor, third({ unitPriceOverride: 925 })) === 925);
  ok(id + ': a third party and no price: it asks', asks(res(W, third())) && asks(res(zero, third())));
  const ins = res(paidFor, third({ unitPriceOverride: 875 }), { jobMode: 'insurance' });
  ok(id + ': never charged on an insurance estimate', ins.totals.total === 0 && ins.warnings.some((x) => /stays free on an insurance estimate/.test(x)) && !/investor|third party/i.test(JSON.stringify(paper(paidFor, third(), { jobMode: 'insurance' }))), ins.warnings);

  // Beside another job it adds nothing and takes nothing, whichever is picked first.
  const bad = [];
  ALL.filter((x) => x !== SKY && FREE.indexOf(x) === -1).forEach((other) => {
    const own = res(GONE, other);
    [[id, other], [other, id]].forEach((sel) => ['cash', 'insurance'].forEach((jobMode) => {
      const o = { jobMode, measurements: Object.assign({}, own.measurements) }, r = res(W, sel, o), alone = res(GONE, other, o);
      if (r.totals.total !== alone.totals.total || r.minJobCharge !== alone.minJobCharge) bad.push([sel, r.totals.total, alone.totals.total, r.minJobCharge, alone.minJobCharge, jobMode]);
    }));
  });
  ok(id + ': beside any other template, the other job\'s total and minimum stand', !bad.length, [bad.length, bad.slice(0, 4)]);
});
ok('both checks together: free', total(W, FREE) === 0);
{
  // The home-sale check promises a photo report, not a letter, on everything new made while the switch is on.
  const t = W.JobTemplates.get(CERT), doc = JSON.stringify(W.JobTemplates.buildEstimatePayload(res(W, CERT), { name: 'ZZ Test' })), words = JSON.stringify([t.name, t.description, t.scopeNotes, t.items]);
  ok('the home-sale check is sold as a written photo report', t.name === 'Real Estate Roof Check & Written Photo Report' && /free written photo report/.test(t.description) && paper(W, CERT)[0].desc === t.name + ' (free)', paper(W, CERT));
  ok('nothing in it promises a letter or a remaining life', !/letter|signed|remaining-life/i.test(words + doc), (words + doc).match(/.{30}(letter|signed|remaining-life).{20}/i));
  ok('same template, same lines underneath, and the old words with the switch off', t.id === CERT && t.items.filter((i) => !i.wholeJob).length === OFF.JobTemplates.get(CERT).items.length && OFF.JobTemplates.get(CERT).name === GONE.JobTemplates.get(CERT).name);
}
{
  const RP = boot({ prices: Object.assign({ [key(PATCH, 9001)]: 5325 }, ALL_ON) });
  ok('a new skylight beside a whole-job repair: both prices, either order', [[sky(400), PATCH], [PATCH, sky(400)]].every((s) => total(RP, s) === 5325 + up25(BASE + RATE * 400)));
  ok('beside a whole-job repair: the repair\'s price', [[STORM, PATCH], [PATCH, STORM]].every((s) => total(RP, s) === 5325));
  const hc = (s) => res(RP, s).lines.filter((l) => l.code === 'LAB MOB').length;
  ok('and the trip is there once', hc([STORM, PATCH]) === 1 && hc([PATCH, STORM]) === 1);
  // The repair's trip is inside its price. The check never makes a third job's trip free.
  const third = 'jt_lf_step_flashing_20lf';
  ok('a check beside an itemized job leaves the trip charged', [[STORM, third], [third, STORM]].every((s) => res(W, s).lines.some((l) => l.code === 'LAB MOB' && l.retailTotal > 0)));

  // The crew day-rate floor: a check at no charge is not refused, and a paid job beside it is judged as on its own.
  const F = boot(); new Function('window', MF_SRC)(F);   // eslint-disable-line no-new-func
  F._companyProfile = { pricing: { crewDayRates: { one: 999, two: 1999 }, marginFloor: { floorPct: 40 } } };
  const floor = (s) => F.JobTemplates.dayRateFloor(res(F, s));
  ok('no crew floor on a check at no charge', floor(STORM).on === false && floor(FREE).on === false, floor(STORM));
  ok('the job beside it keeps its own floor', JSON.stringify([floor([STORM, third]).crewCostCents, floor([STORM, third]).on]) === JSON.stringify([floor(third).crewCostCents, floor(third).on]), [floor([STORM, third]), floor(third)]);
  const doc = W.JobTemplates.buildEstimatePayload(res(W, STORM), { name: 'ZZ Test' });
  ok('it saves at 0 with no deposit', doc.grandTotal === 0 && !(doc.deposit > 0), [doc.grandTotal, doc.deposit]);
}

// 4. With a full roof.
{
  const ROOF = ALL.find((id) => (GONE.JobTemplates.get(id) || {}).pricing === 'tierRates' && !GONE.JobTemplates.get(id).smallBuilding);
  const m = { rawSqft: 2400, pitch: 6, stories: 1, skylights: 1, chimneys: 1 };
  const P = boot({ prices: Object.assign({ [key(REFLASH, 9001)]: 5150, [key(CHIM, 9001)]: 5250 }, ALL_ON) });
  const retail = (sel, mm) => res(P, sel, { measurements: Object.assign({}, m, mm) }).totals.subtotal;
  const none = retail(ROOF, { skylights: 0 }), one = retail(ROOF);
  ok('the roof charges for a skylight\'s flashing on its own', one > none, [one, none]);
  const job = up25(BASE + RATE * 400);
  [[ROOF, sky(400)], [sky(400), ROOF]].forEach((s, n) => ok('beside a new skylight it does not charge it again, order ' + n, Math.abs(retail(s) - none - job) < 0.02, [retail(s), none + job]));
  ok('another skylight on the same roof is still charged', Math.abs(retail([ROOF, sky(400)], { skylights: 2 }) - one - job) < 0.02);
  ok('a skylight reflash beside a roof, the same', Math.abs(retail([ROOF, REFLASH]) - none - 5150) < 0.02);
  ok('a chimney reflash beside a roof, the same', Math.abs(retail([ROOF, CHIM]) - retail(ROOF, { chimneys: 0 }) - 5250) < 0.02);
  ok('the measurements keep the real count', res(P, [ROOF, sky(400)], { measurements: m }).measurements.skylights === 1);
  ok('switch off: as before', shape(res(OFF, [ROOF, SKY], { measurements: m })) === shape(res(GONE, [ROOF, SKY], { measurements: m })));
}

// The build screen: the rep types what the skylight costs, and the total follows.
{
  const w = boot(), UI = w.JobTemplatesUI;
  w.input({ dataset: { jtAction: 'toggle-select', id: SKY }, checked: true });
  UI.openPreconfirm();
  ok('build screen: it asks until the cost is typed', asks(UI._resolved()));
  w.input({ dataset: { jtAction: 'item-cost', tid: SKY, idx: '1' }, value: '400' });
  ok('build screen: the typed cost prices the job', UI._resolved().totals.total === up25(BASE + RATE * 400), UI._resolved().totals.total);
  w.input({ dataset: { jtAction: 'item-cost', tid: SKY, idx: '1' }, value: '' });
  ok('build screen: cleared, it asks again', asks(UI._resolved()));
  const v = boot(), VI = v.JobTemplatesUI, k = String(v.JobTemplates.get(STORM).items.findIndex((i) => i.wholeJob));
  v.input({ dataset: { jtAction: 'toggle-select', id: STORM }, checked: true });
  VI.openPreconfirm();
  ok('build screen: a roof check opens free', VI._resolved().totals.total === 0 && !asks(VI._resolved()));
  v.input({ dataset: { jtAction: 'item-price', tid: STORM, idx: k }, value: '875' });
  ok('build screen: a typed price alone charges nobody', VI._resolved().totals.total === 0);
  v.input({ dataset: { jtAction: 'item-third-party', tid: STORM, idx: k }, checked: true });
  ok('build screen: ticked as a third party, it charges that price', VI._resolved().totals.total === 875);
  v.input({ dataset: { jtAction: 'item-third-party', tid: STORM, idx: k }, checked: false });
  ok('build screen: unticked, free again', VI._resolved().totals.total === 0);
}

// The estimate builder, the build screen and Company prices.
{
  const into = (w, sel) => { let got = null; const was = w.EstimateV2UI.addScopeEntries; w.EstimateV2UI.addScopeEntries = (e, mm, o) => { got = { e, min: o.minJobCharge }; return {}; }; w.JobTemplates.insertIntoV2(sel, {}); w.EstimateV2UI.addScopeEntries = was; return got; };
  const a = into(W, sky(400)), b = into(W, STORM);
  ok('the builder takes the skylight as one line with its price and cost', a.e.length === 1 && a.e[0].savedCost.fixedRetail === up25(BASE + RATE * 400) && Math.abs(a.e[0].savedCost.materialCost + a.e[0].savedCost.laborCost - res(W, sky(400)).totals.hardCost) < 0.02, a);
  ok('and a check at no charge with no minimum', b.e.length === 1 && b.e[0].savedCost.fixedRetail === 0 && b.min == null, b);
  const later = boot({ on: false, prices: {} }), T = later.EstimateV2UI._test;
  [[sky(400), up25(BASE + RATE * 400)], [STORM, 0]].forEach(([sel, want]) => {
    later._estimates = [Object.assign({ id: 'zz' }, JSON.parse(JSON.stringify(W.JobTemplates.buildEstimatePayload(res(W, sel), { name: 'ZZ Test' }))))];
    T.rehydrateFromSaved('zz');
    ok('reopened in the builder with the switch off: the saved price (' + want + ')', T.effectiveEstimate().total === want, T.effectiveEstimate().total);
  });
  const boxes = (w) => { new Function('window', 'document', CP_SRC)(w, w.document); return w.NBDCompanyPrices.linesFrom(w.JobTemplates.list()).filter((l) => [SKY].concat(FREE).indexOf(l.templateId) !== -1 && /-900\d$/.test(l.key)); };   // eslint-disable-line no-new-func
  const on = boxes(boot());
  ok('Company prices: two boxes for the skylight, one for each check, no starting price', on.map((l) => l.key).sort().join() === [key(CERT, 9001), key(SKY, 9001), key(SKY, 9003), key(STORM, 9001)].sort().join() && on.every((l) => l.preset === null), on);
  ok('and none with the switch off', boxes(boot({ on: false })).length === 0);
}

console.log('\njob-prices-more: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
