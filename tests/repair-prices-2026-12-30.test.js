/**
 * tests/repair-prices-2026-12-30.test.js — twelve repairs at one price for the
 * whole job (J-136, docs/pro/js/repair-prices.js).
 *
 *   1. Switch off, or no price saved: every template prices as it did.
 *   2. Switch on: each repair is exactly its saved price, with no markup,
 *      minimum, haul or house-size charge on top, on every screen.
 *   3. Another size, product or typed part price stops and asks. A price typed on
 *      the whole-job line is that job's price.
 *   4. Picked with other jobs, in either order, the total is the same: one trip.
 *   5. The customer's paper shows one priced line. A saved estimate keeps its price.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Run: node tests/repair-prices-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const world = require('./lib/estimate-world.js');
const read = (f) => fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8');
const RP_SRC = read('repair-prices.js'), CP_SRC = read('company-prices.js');
const L = require(path.join(ROOT, 'docs/pro/js/quick-proposal-logic.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const IDS = ['jt_rr_patch_1sq', 'jt_gr_section_replace_20lf', 'jt_gr_clean_1story', 'jt_rr_decking_only', 'jt_rr_pipe_boot_1', 'jt_gr_hanger_resecure',
  'jt_gr_guard_reset', 'jt_lf_skylight_reflash', 'jt_lf_chimney_reflash', 'jt_sf_alum_fascia_wrap', 'jt_vt_ridge_vent_retrofit', 'jt_rr_section_2sq'];
const PRICE = {};
IDS.forEach((id, i) => { PRICE[id] = 5025 + i * 325; });                 // invented, far from any real figure
const key = (id, slot) => 'jt-' + id.replace(/_/g, '') + '-' + slot;
const slug = (id, slot) => 'JT ' + id.replace(/_/g, '').toUpperCase() + '-' + slot;

/** o: { on: the switch, prices, file: false = the feature's file is not there at all, platform } */
function boot(o) {
  o = Object.assign({ on: true, prices: PRICE, file: true }, o);
  const w = world(o.platform), retail = {};
  Object.keys(o.prices || {}).forEach((id) => { retail[key(id, 9001)] = o.prices[id]; });
  w.NBDCatalogCosts = { jobItem: () => null, jobItemKeys: () => [], jobRetail: (k) => (k in retail ? retail[k] : null), jobRetails: () => Object.assign({}, retail) };
  w.NBDFlags = { enabled: (n) => o.on && n === 'repairJobPrices' };
  if (o.file) new Function('window', RP_SRC)(w);   // eslint-disable-line no-new-func
  return w;
}
const res = (w, sel, opts) => w.JobTemplates.resolveSelection(sel, Object.assign({ taxOn: false }, opts));
const total = (w, sel, opts) => res(w, sel, opts).totals.total;
const pick = (id, choices) => ({ templateId: id, itemChoices: choices });
const asks = (r) => r.lines.filter(r2 => r2.costUnset && r2.fixedRetail == null).length > 0;
const line = (w, id, code) => w.JobTemplates.get(id).items.findIndex((i) => code === 'whole' ? i.wholeJob : String(i.code || '').indexOf(code) === 0);
const shape = (r) => JSON.stringify([r.totals, r.minJobCharge, r.warnings, r.printed]);

const W = boot(), OFF = boot({ on: false }), GONE = boot({ file: false }), BARE = boot({ prices: {} });
const ALL = OFF.NBD_JOB_TEMPLATES.map((t) => t.id);

// 1. Off, or nothing saved: as before, for every template.
{
  const opts = [{}, { jobMode: 'insurance' }, { measurements: { rawSqft: 3400, stories: 2, pitch: 9 }, measTyped: { eaveLf: 210, ridgeLf: 55 } }, { taxOn: true }];
  opts.forEach((o, n) => {
    const bad = ALL.filter((id) => shape(res(OFF, id, o)) !== shape(res(GONE, id, o)));
    ok('switch off: every template as before, case ' + n, !bad.length, bad);
    const bad2 = ALL.filter((id) => shape(res(BARE, id, o)) !== shape(res(GONE, id, o)));
    ok('on, no price saved: every template as before, case ' + n, !bad2.length, bad2);
    const bad3 = ALL.filter((id) => IDS.indexOf(id) === -1 && shape(res(W, id, o)) !== shape(res(GONE, id, o)));
    ok('on: every other template as before, case ' + n, !bad3.length, bad3);
  });
  ok('switch off: no line is added to a template', IDS.every((id) => OFF.JobTemplates.get(id).items.length === GONE.JobTemplates.get(id).items.length));
}

// 2. On: exactly the saved price, whatever the house.
IDS.forEach((id) => {
  const r = res(W, id);
  ok(id + ': exactly the saved price', r.totals.total === PRICE[id] && r.totals.subtotal === PRICE[id] && r.totals.minJobApplied === false, [r.totals.total, r.totals.subtotal]);
  ok(id + ': nothing to ask, no warning', !asks(r) && !r.warnings.length, r.warnings);
  ok(id + ': one line has a price, every other is inside it', r.lines.filter((l) => l.retailTotal > 0).length === 1 && r.lines.filter((l) => l.retailTotal === 0).every((l) => (l.tags || []).indexOf('in-roof-package') !== -1));
  ok(id + ': a big house, its shop minimum and a crew change nothing', total(W, id, { measurements: { rawSqft: 6400, pitch: 10, waste: 1.2, cutUpRoof: true }, minJobCharge: 90000 }) === PRICE[id]);
  const was = res(GONE, id);
  ok(id + ': the cost behind it is still counted', Math.abs(r.totals.hardCost - was.totals.hardCost) < 0.01, [r.totals.hardCost, was.totals.hardCost]);
  ok(id + ': its own lines keep their numbers', W.JobTemplates.get(id).items.slice(0, -1).every((it, i) => it === W.JobTemplates.list().find((t) => t.id === id).items[i]));
  ok(id + ': an insurance estimate keeps its own lines and prices', shape(res(W, id, { jobMode: 'insurance' })) === shape(res(GONE, id, { jobMode: 'insurance' })));
  // Sales tax works as it did: on the price, rounded up to the shop's step.
  const t = res(W, id, { taxOn: true }).totals;
  ok(id + ': sales tax goes on the price', t.tax > 0 && t.total === Math.ceil(Math.round((PRICE[id] + t.tax) * 100) / 2500) * 25, [t.tax, t.total]);
});
ok('the shop\'s markup, overhead and profit do not move it', (() => {
  const w = boot(); w.EstimateBuilderV2.lineItemSettings = () => ({ materialMarkupPct: 0.4, overheadPct: 0.3, profitPct: 0.3, roundTo: 25 });
  return IDS.every((id) => total(w, id) === PRICE[id]);
})());
ok('another company: its own prices, the same way', (() => { const w = boot({ platform: false }); return IDS.every((id) => total(w, id) === PRICE[id]); })());

// 3. Anything else stops and asks.
const OTHER = { jt_rr_patch_1sq: ['RFG 240-', 2], jt_gr_section_replace_20lf: ['GTR 5K', 30], jt_gr_clean_1story: ['DSP DBR-H', 3], jt_rr_decking_only: ['RFG OSB', 160], jt_rr_pipe_boot_1: ['RFG PIPE', 2],
  jt_gr_hanger_resecure: ['GTR HNG', 40], jt_gr_guard_reset: [1, 100], jt_lf_skylight_reflash: ['RFG SKY', 2], jt_lf_chimney_reflash: ['RFG CHIM', 2], jt_sf_alum_fascia_wrap: ['FSC AL', 40],
  jt_vt_ridge_vent_retrofit: ['RFG RIDG-VNT', 60], jt_rr_section_2sq: ['LAB TO', 4] };
IDS.forEach((id) => {
  const at = typeof OTHER[id][0] === 'number' ? OTHER[id][0] : line(W, id, OTHER[id][0]), whole = line(W, id, 'whole');
  const other = { [at]: { include: true, qty: OTHER[id][1] } }, r = res(W, pick(id, other));
  ok(id + ': another size stops and asks', asks(r) && r.warnings.some((x) => /^Price needed/.test(x)), r.warnings);
  const typed = res(W, pick(id, Object.assign({ [whole]: { include: true, unitPriceOverride: 7777 } }, other)));
  ok(id + ': the price typed for that size is the price', typed.totals.total === 7800 && typed.totals.subtotal === 7777 && !asks(typed), [typed.totals.subtotal, typed.totals.total]);
  const lines = res(W, pick(id, Object.assign({ [whole]: { include: false } }, other))), before = res(GONE, pick(id, other));
  ok(id + ': unticked, the job is priced by its lines as before', lines.totals.total === before.totals.total, [lines.totals.total, before.totals.total]);
});
{
  const name = (id, at, qty) => res(W, pick(id, { [line(W, id, at)]: { include: true, qty }, [line(W, id, 'whole')]: { include: true, unitPriceOverride: 500 } })).lines.find((l) => l.code === slug(id, 9001)).name;
  ok('the customer\'s line says the size that was priced', name('jt_gr_section_replace_20lf', 'GTR 5K', 30) === 'Gutter Section Replacement: 30 ft of gutter' &&
    name('jt_rr_decking_only', 'RFG OSB', 160) === 'Roof Decking Replacement Only: 5 sheets of roof decking' && name('jt_rr_pipe_boot_1', 'RFG PIPE', 2) === 'Pipe Boot Replacement: 2 pipe boots', name('jt_rr_decking_only', 'RFG OSB', 160));
  ok('a measured size asks too', asks(res(W, 'jt_sf_alum_fascia_wrap', { measTyped: { eaveLf: 120 } })) && !asks(res(W, 'jt_sf_alum_fascia_wrap', { measTyped: { eaveLf: 80 } })));
  ok('one-story cleaning on a two-story house asks', asks(res(W, 'jt_gr_clean_1story', { measurements: { stories: 2 } })) && !asks(res(W, 'jt_rr_pipe_boot_1', { measurements: { stories: 2 } })));
  const G = 'jt_gr_section_replace_20lf', g = line(W, G, 'GTR 5K'), F = 'jt_sf_alum_fascia_wrap', P = 'jt_rr_patch_1sq', s = line(W, P, 'RFG 240-');
  ok('copper, 6-inch gutter and wider fascia ask', ['GTR 5K-CU', 'GTR 6K-AL'].every((c) => asks(res(W, pick(G, { [g]: { include: true, brandCode: c } })))) && asks(res(W, pick(F, { 1: { include: true, brandCode: 'FSC AL-10' } }))));
  ok('another maker\'s shingle is the same job', ['RFG 240-TAMKO-HERITAGE', 'RFG 240-OC-DUR'].every((c) => total(W, pick(P, { [s]: { include: true, brandCode: c } })) === PRICE[P]));
  ok('a price typed on a part asks for the whole job\'s price', asks(res(W, pick(P, { [s]: { include: true, unitPriceOverride: 300 } }))));
  ok('a second layer of old shingles asks', asks(res(W, P, { measurements: { tearOffLayers: 2 } })));
  ok('a part taken off asks', asks(res(W, pick(P, { [s]: { include: false } }))));
  // Extras go on top at their own price.
  const miter = line(W, G, 'GTR MITR'), up = res(W, pick(G, { [miter]: { include: true } }));
  const own = (() => { const a = res(GONE, pick(G, { [miter]: { include: true } })).totals.subtotal, b = res(GONE, G).totals.subtotal; return a - b; })();
  ok('an extra the rep ticks goes on top at its own price, and says so', Math.abs(up.totals.subtotal - PRICE[G] - own) < 0.02 && /on top/.test(up.warnings.join()), [up.totals.subtotal, own, up.warnings]);
  const R = 'jt_gr_guard_reset', ad = res(W, pick(R, { 5: { include: true, qty: 10 } }));
  ok('a guard-reset add-on keeps its own price', Math.abs(ad.totals.subtotal - PRICE[R] - 20) < 0.02, ad.totals.subtotal);
}

// 4. With other jobs, in either order.
{
  const HOUSE = { measurements: { rawSqft: 2000, pitch: 6, waste: 1.15, ridgeLf: 40, eaveLf: 120, rakeLf: 60, hipLf: 0, valleyLf: 20, wallLf: 0, pipes: 3, chimneys: 1, skylights: 0, stories: 1, tearOffLayers: 1, deckReplacePct: 0.15, cutUpRoof: false } }, both = (a, b) => [res(W, [a, b], HOUSE), res(W, [b, a], HOUSE)];
  let bad = [];
  IDS.forEach((a, i) => IDS.slice(i + 1).forEach((b) => { const r = both(a, b); if (r[0].totals.total !== PRICE[a] + PRICE[b] || r[1].totals.total !== PRICE[a] + PRICE[b]) bad.push([a, b, r[0].totals.total, r[1].totals.total]); }));
  ok('two of the twelve: the two prices, added', !bad.length, bad.slice(0, 3));
  bad = [];
  const VISIT = /^(LAB (MOB|DEMOB|CLN-M|PHOTO|WALK)|DSP HAUL|MAT DEL|PRM)/;
  ALL.filter((id) => IDS.indexOf(id) === -1).forEach((other) => ['jt_rr_pipe_boot_1', 'jt_gr_section_replace_20lf', 'jt_rr_section_2sq'].forEach((id) => {
    const r = both(id, other), t = r.map((x) => Math.round(x.totals.subtotal * 100));
    if (Math.abs(t[0] - t[1]) > 2) { bad.push(['order', id, other, t]); return; }
    // Beside it, a job pays for its own work and nothing twice: between its lines without the visit, and its whole price.
    const alone = res(GONE, other, HOUSE), own = alone.lines.filter((l) => !VISIT.test(l.code)).reduce((s, l) => s + l.retailTotal, 0) * 1.2;
    if (t[0] / 100 < PRICE[id] + own - 1 || t[0] / 100 > PRICE[id] + alone.totals.subtotal + 1) bad.push(['amount', id, other, t[0] / 100, PRICE[id] + own, PRICE[id] + alone.totals.subtotal]);
  }));
  ok('with every other template, in either order: the same total, nothing billed twice or lost', !bad.length, [bad.length, bad.slice(0, 4)]);
  const step = 'jt_lf_step_flashing_20lf', r = res(W, ['jt_rr_pipe_boot_1', step]);
  ok('the trip is on the estimate once, inside the job price', r.lines.filter((l) => l.code === 'LAB MOB').length === 1 && r.lines.find((l) => l.code === 'LAB MOB').retailTotal === 0);
  ok('the other job\'s haul, which this one does not include, is still charged', r.lines.filter((l) => l.code === 'DSP HAUL').every((l) => l.retailTotal > 0));
}

// 5. Paper, saved estimates and the other screens.
IDS.forEach((id) => {
  const r = res(W, id), p = W.JobTemplates.buildEstimatePayload(r, { name: 'ZZ Test' });
  const rows = W.NBDCustomerEstimateRows.buildDisplayRows(p);
  ok(id + ': the customer sees one line at the price', p.grandTotal === PRICE[id] && rows.length === 1 && rows[0].total === PRICE[id] && rows[0].desc === W.JobTemplates.get(id).name, rows);
  // Saved, then reopened after the switch is off and the price is gone.
  const later = boot({ on: false, prices: {} }), saved = JSON.parse(JSON.stringify(p));
  ok(id + ': a saved estimate keeps its price', later.NBDCustomerEstimateRows.buildDisplayRows(saved)[0].total === PRICE[id] && saved.rows.some((x) => x.code === slug(id, 9001) && x.fixedRetail === PRICE[id]));
});
{
  // Quick Proposal, with the answers it opens on.
  const quick = (w, id, a) => {
    const sel = L.selection({ on: [id], answers: { [id]: a || {} }, template: (x) => w.JobTemplates.get(x) });
    return w.JobTemplatesUI.quickPaper({ picks: sel.picks, measurements: sel.measurements, tier: sel.tier, brand: sel.brand, jobMode: 'cash', minJobCharge: 90000 });
  };
  const known = IDS.filter((id) => L.JOBS.some((j) => j.id === id));
  const bad = known.filter((id) => { const p = quick(W, id); return p.totalCents !== PRICE[id] * 100 || p.rows.some((r) => r.unset); });
  ok('Quick Proposal gives the same prices (' + known.length + ' repairs)', known.length >= 10 && !bad.length, bad);
  ok('Quick Proposal: two pipe boots needs a price', quick(W, 'jt_rr_pipe_boot_1', { n: 2 }).rows.some((r) => r.unset));
  ok('Quick Proposal off: as before', known.every((id) => quick(OFF, id).totalCents === quick(GONE, id).totalCents));

  // The estimate builder takes it as one priced line.
  const into = (w, sel) => { let got = null; const was = w.EstimateV2UI.addScopeEntries; w.EstimateV2UI.addScopeEntries = (e) => { got = e; return {}; }; w.JobTemplates.insertIntoV2(sel, {}); w.EstimateV2UI.addScopeEntries = was; return got; };
  IDS.forEach((id) => {
    const e = into(W, id), cost = res(W, id).totals;
    ok(id + ': goes into the builder as one line with its price and cost', e.length === 1 && e[0].code === slug(id, 9001) && e[0].savedCost.fixedRetail === PRICE[id] && Math.abs(e[0].savedCost.materialCost + e[0].savedCost.laborCost - cost.hardCost) < 0.02, e);
    const item = Object.assign({}, W.NBD_XACT_CATALOG.find(e[0].code), e[0].savedCost, { qtyOverride: 1 });
    ok(id + ': and prices there at the same total', W.EstimateLogic.resolveEstimate([item], {}, { countyTax: {}, fallbackTaxRate: 0 }).total === PRICE[id]);
  });
  // Reopened in the builder with the switch off and the price gone, and edited there: the price it was saved at.
  const later = boot({ on: false, prices: {} }), T = later.EstimateV2UI._test;
  const moved = IDS.filter((id) => {
    later._estimates = [Object.assign({ id: 'zz-' + id }, JSON.parse(JSON.stringify(W.JobTemplates.buildEstimatePayload(res(W, id), { name: 'ZZ Test' }))))];
    T.rehydrateFromSaved('zz-' + id);
    const first = T.effectiveEstimate().total;
    later.EstimateV2UI.updateMeasurement('ridgeLf', 77);
    return first !== PRICE[id] || T.effectiveEstimate().subtotal !== PRICE[id];
  });
  ok('a saved estimate reopened and edited in the builder keeps its price', !moved.length, moved);
  ok('builder off: the same lines as before', ALL.every((id) => JSON.stringify(into(OFF, id)) === JSON.stringify(into(GONE, id))));
  const mix = into(W, ['jt_rr_pipe_boot_1', 'jt_lf_step_flashing_20lf']).map((e) => e.code);
  ok('builder: the trip inside the job price is not added again', mix.indexOf('LAB MOB') === -1 && mix.indexOf('LAB CLN-M') === -1 && mix.indexOf(slug('jt_rr_pipe_boot_1', 9001)) !== -1, mix);

  // A copy or an edited template never stores the whole-job line.
  const w = boot(), copy = w.JobTemplates.duplicate('jt_rr_pipe_boot_1'), kept = w.JobTemplates.saveCustom(w.JobTemplates.get('jt_rr_patch_1sq'));
  ok('a copy and an edited template keep only their own lines', copy.items.every((i) => !i.wholeJob) && kept.items.every((i) => !i.wholeJob) && total(w, copy.id) === total(GONE, 'jt_rr_pipe_boot_1'));
  ok('the edited template still sells at its price', total(w, 'jt_rr_patch_1sq') === PRICE.jt_rr_patch_1sq);

  // Company prices: a box for each, only with the switch on.
  const boxes = (win) => { new Function('window', 'document', CP_SRC)(win, win.document); return win.NBDCompanyPrices.linesFrom(win.JobTemplates.list()).filter((l) => /-9001$/.test(l.key)); };   // eslint-disable-line no-new-func
  const on = boxes(boot());
  ok('Company prices has one box for each of the twelve', on.length === 12 && IDS.every((id) => on.some((l) => l.key === key(id, 9001) && l.preset === null)), on.length);
  ok('and none with the switch off', boxes(boot({ on: false })).length === 0);
}
ok('no price ships in the file', !/\$\s*\d|\b\d{3,}\b/.test(RP_SRC.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(/9001|size: 320|\b240\b|0\.005|\b100\b/g, '')));

console.log('\nrepair-prices: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
