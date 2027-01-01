/**
 * tests/repair-prices-2026-12-30.test.js — twelve repairs at one price for the
 * whole job (J-136, docs/pro/js/repair-prices.js).
 *
 *   1. Switch off, or no price saved: every template prices as it did.
 *   2. Switch on: each repair is exactly its saved price, with no markup,
 *      minimum, haul or house-size charge on top, on every screen.
 *   3. Another size, product or typed part price stops and asks. A price typed on
 *      the whole-job line is that job's price.
 *   3b. With a price for each extra saved: a bigger job is the price plus its
 *      extras. A smaller one still stops and asks.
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

const MORE = {};
IDS.forEach((id, i) => { MORE[id] = 35 + i * 13; });                      // invented too

/** o: { on: the switch, prices, more: the price of each extra, file: false = the feature's file is not there at all, platform } */
function boot(o) {
  o = Object.assign({ on: true, prices: PRICE, file: true }, o);
  const w = world(o.platform), retail = {};
  Object.keys(o.prices || {}).forEach((id) => { retail[key(id, 9001)] = o.prices[id]; });
  Object.keys(o.more || {}).forEach((id) => { retail[key(id, 9002)] = o.more[id]; });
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
const EVERY = OFF.NBD_JOB_TEMPLATES.map((t) => t.id);
// A new skylight and the two roof checks act on their own rules while the switch is on: job-prices-more-2026-12-31.test.js.
const ALL = EVERY.filter((id) => ['jt_lf_skylight_replace_curb', 'jt_se_storm_inspection', 'jt_mt_roof_certification'].indexOf(id) === -1);

// 1. Off, or nothing saved: as before, for every template.
{
  const opts = [{}, { jobMode: 'insurance' }, { measurements: { rawSqft: 3400, stories: 2, pitch: 9 }, measTyped: { eaveLf: 210, ridgeLf: 55 } }, { taxOn: true }];
  opts.forEach((o, n) => {
    const bad = EVERY.filter((id) => shape(res(OFF, id, o)) !== shape(res(GONE, id, o)));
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

// 3b. A price for each extra: bigger jobs only.
{
  const M = boot({ more: MORE }), up25 = (n) => Math.ceil(Math.round(n * 100) / 2500) * 25;
  const opts = [{}, { jobMode: 'insurance' }, { taxOn: true }];
  // The rep's hint on the whole-job line says what a bigger job does. Nothing else may differ.
  const bare = (r) => shape(r).replace(/One price for the whole job[^"]*/g, '');
  opts.forEach((o, n) => {
    ok('extras saved: the job at its own size and every other template as without them, case ' + n, ALL.every((id) => bare(res(M, id, o)) === bare(res(W, id, o))));
    ok('extras saved, switch off or no job price: as before, case ' + n, ALL.every((id) => shape(res(boot({ on: false, more: MORE }), id, o)) === shape(res(GONE, id, o)) && shape(res(boot({ prices: {}, more: MORE }), id, o)) === shape(res(GONE, id, o))));
  });
  // [line that sizes it, a bigger size, extras in it, a smaller size, past the biggest]
  const BIG = { jt_rr_patch_1sq: ['RFG 240-', 3, 2, 0.5], jt_gr_section_replace_20lf: ['GTR 5K', 47, 27, 10], jt_gr_clean_1story: ['whole', 2, 1, 0.5, 3], jt_rr_decking_only: ['RFG OSB', 480, 5, 160],
    jt_rr_pipe_boot_1: ['RFG PIPE', 2, 1, 0.5, 3], jt_gr_hanger_resecure: ['GTR HNG', 40, 20, 10], jt_gr_guard_reset: [1, 120, 70, 25], jt_lf_skylight_reflash: ['RFG SKY', 2, 1, 0.5, 3],
    jt_lf_chimney_reflash: ['RFG CHIM', 2, 1, 0.5, 3], jt_sf_alum_fascia_wrap: ['FSC AL', 120, 40, 40], jt_vt_ridge_vent_retrofit: ['RFG RIDG-VNT', 60, 20, 20], jt_rr_section_2sq: ['LAB TO', 4, 2, 1] };
  const at = (id) => typeof BIG[id][0] === 'number' ? BIG[id][0] : line(M, id, BIG[id][0]), sized = (id, q) => pick(id, { [at(id)]: { include: true, qty: q } });
  const WANT = {};
  IDS.forEach((id) => {
    const b = BIG[id], r = res(M, sized(id, b[1])), want = WANT[id] = up25(PRICE[id] + b[2] * MORE[id]);
    ok(id + ': a bigger job is its price plus the extras', r.totals.total === want && r.totals.subtotal === want && !asks(r) && !r.warnings.length, [r.totals.total, want, r.warnings]);
    const rows = M.NBDCustomerEstimateRows.buildDisplayRows(M.JobTemplates.buildEstimatePayload(r, { name: 'ZZ Test' }));
    ok(id + ': the customer sees one line, with the size', rows.length === 1 && rows[0].total === want && /: \d+ \w/.test(rows[0].desc), rows);
    const small = res(M, sized(id, b[3]));
    ok(id + ': a smaller job stops and asks', asks(small) && small.warnings.some((x) => /^Price needed.*smaller than/.test(x)), small.warnings);
    if (b[4]) ok(id + ': past the biggest size it asks', asks(res(M, sized(id, b[4]))));
    const typed = res(M, pick(id, { [at(id)]: { include: true, qty: b[1] }, [line(M, id, 'whole')]: { include: true, qty: id === 'jt_gr_clean_1story' ? 2 : 1, unitPriceOverride: 7777 } }));
    ok(id + ': a price typed for the bigger job wins', typed.totals.subtotal === 7777, typed.totals.subtotal);
    // The work inside grows with the job, the trip, haul and cleanup do not.
    const all = {}, usual = res(GONE, id).lines.map((l) => l.code); GONE.JobTemplates.get(id).items.forEach((it, i) => { if (it.code && usual.indexOf(it.code) !== -1 && !/^(LAB MOB|LAB CLN-M|DSP HAUL)$/.test(it.code)) all[i] = { include: true, qty: Math.round(it.qty * (b[1] / (id === 'jt_gr_clean_1story' ? 1 : (M.JobTemplates.get(id).items[at(id)].qty || 50))) * 100) / 100 }; });
    if (id !== 'jt_gr_guard_reset') ok(id + ': the cost behind a bigger job is a bigger job\'s', Math.abs(r.totals.hardCost - res(GONE, pick(id, all)).totals.hardCost) < 0.02, [r.totals.hardCost, res(GONE, pick(id, all)).totals.hardCost]);
  });
  let bad = [];
  IDS.forEach((a, i) => IDS.slice(i + 1).forEach((b) => [[a, b], [b, a]].forEach((o) => { const t = total(M, o.map((id) => sized(id, BIG[id][1]))); if (t !== WANT[a] + WANT[b]) bad.push([o, t, WANT[a] + WANT[b]]); })));
  ok('two bigger jobs, in either order: the two prices, added', !bad.length, bad.slice(0, 3));
  const D = 'jt_rr_decking_only', P = 'jt_rr_patch_1sq', G = 'jt_gr_section_replace_20lf';
  ok('part of a sheet is a whole sheet', total(M, sized(D, 330)) === up25(PRICE[D] + MORE[D]));
  ok('part of a square is that part', total(M, sized(P, 1.5)) === up25(PRICE[P] + MORE[P] / 2));
  ok('the shop\'s own step is the one it rounds up to', (() => { const w = boot({ more: MORE }), was = w.EstimateBuilderV2.lineItemSettings; w.EstimateBuilderV2.lineItemSettings = () => Object.assign({}, was ? was() : {}, { roundTo: 50 }); const r = res(w, sized(P, 3)); return r.totals.subtotal === Math.ceil((PRICE[P] + 2 * MORE[P]) / 50) * 50; })());
  const plus = (id, more, o) => res(M, pick(id, Object.assign({ [at(id)]: { include: true, qty: BIG[id][1] } }, more)), o);
  ok('bigger and copper, a second layer, a part off or a typed part price: asks', asks(plus(G, { [at(G)]: { include: true, qty: 47, brandCode: 'GTR 5K-CU' } })) && asks(plus(P, {}, { measurements: { tearOffLayers: 2 } })) &&
    asks(plus(P, { [line(M, P, 'LAB TO')]: { include: false } })) && asks(plus(P, { [line(M, P, 'LAB TO')]: { include: true, unitPriceOverride: 90 } })));
  ok('a line that grew more than the job, or shrank, asks', asks(plus(P, { [line(M, P, 'LAB TO')]: { include: true, qty: 4 } })) && asks(plus(P, { [line(M, P, 'LAB TO')]: { include: true, qty: 0.5 } })) && !asks(plus(P, { [line(M, P, 'LAB TO')]: { include: true, qty: 3 } })));
  ok('more labor on a job of the usual size still asks', asks(res(M, pick(P, { [line(M, P, 'LAB TO')]: { include: true, qty: 2 } }))));
  const t = res(M, sized(P, 3), { taxOn: true }).totals;
  ok('sales tax on a bigger job goes on its price', t.tax > 0 && t.subtotal === WANT[P] && t.total === up25(WANT[P] + t.tax), t);
  let got = null; M.EstimateV2UI.addScopeEntries = (e) => { got = e; return {}; };
  const lost = IDS.filter((id) => { M.JobTemplates.insertIntoV2(sized(id, BIG[id][1]), {}); return got.length !== 1 || got[0].savedCost.fixedRetail !== WANT[id] || got[0].savedCost.costUnset && id !== 'jt_gr_guard_reset'; });
  ok('the builder takes a bigger job at the same price', !lost.length, lost);
  const sel = L.selection({ on: ['jt_rr_pipe_boot_1'], answers: { jt_rr_pipe_boot_1: { n: 2 } }, template: (x) => M.JobTemplates.get(x) });
  const q = M.JobTemplatesUI.quickPaper({ picks: sel.picks, measurements: sel.measurements, tier: sel.tier, brand: sel.brand, jobMode: 'cash', minJobCharge: 90000 });
  ok('Quick Proposal prices two pipe boots', q.totalCents === WANT.jt_rr_pipe_boot_1 * 100 && !q.rows.some((r) => r.unset), [q.totalCents, WANT.jt_rr_pipe_boot_1]);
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
  // Beside another job, only the repair's own parts leave the paper. The other job's
  // included work stays, as it prints with the switch off, saved and reopened too.
  const T2 = 'jt_gr_tearoff_only', PATCH = 'jt_rr_patch_1sq', HAUL = /haul away old gutters/i;
  const paper = (doc) => W.NBDCustomerEstimateRows.buildDisplayRows(JSON.parse(JSON.stringify(doc)));
  const save = (w, sel) => w.JobTemplates.buildEstimatePayload(res(w, sel), { name: 'ZZ Test' });
  const zero = (doc) => paper(doc).filter((r) => r.total === 0).map((r) => r.code + r.desc).sort();
  [[PATCH, T2], [T2, PATCH]].forEach((sel, n) => {
    const doc = save(W, sel), rows = paper(doc);
    ok('patch and gutter tear-off: the haul-away line stays on the paper, case ' + n, rows.some((r) => HAUL.test(r.desc)) && rows.filter((r) => r.code === slug(PATCH, 9001)).length === 1, rows);
    ok('and no part of the patch is printed at $0.00, case ' + n, JSON.stringify(zero(doc)) === JSON.stringify(zero(save(GONE, T2))), [zero(doc), zero(save(GONE, T2))]);
    // Reopened in the builder and saved again, then reopened, edited and saved.
    const later = boot({ on: false, prices: {} }), T = later.EstimateV2UI._test;
    const reopen = (d) => { later._estimates = [Object.assign({ id: 'zz-mix' }, JSON.parse(JSON.stringify(d)))]; T.rehydrateFromSaved('zz-mix'); };
    const saveIt = () => T.buildSavePayload(T.effectiveEstimate(), T.getState());
    reopen(doc);
    const same1 = saveIt();
    ok('reopened and saved with no change: the same paper, case ' + n, JSON.stringify(paper(same1)) === JSON.stringify(rows), [paper(same1), rows]);
    reopen(same1);
    later.EstimateV2UI.updateMeasurement('ridgeLf', 77);
    const again = saveIt();
    ok('then edited: the repair keeps its price, case ' + n, paper(again).some((r) => r.code === slug(PATCH, 9001) && r.total === PRICE[PATCH]), paper(again));
    ok('reopened, edited and saved again: the same lines at $0.00, case ' + n, JSON.stringify(zero(again)) === JSON.stringify(zero(doc)), [zero(again), zero(doc)]);
  });
  // Every other template beside each repair: what it lists at $0.00 on its own, it still lists.
  const lost = [];
  ALL.filter((id) => IDS.indexOf(id) === -1).forEach((other) => {
    const own = zero(save(GONE, other));
    IDS.forEach((id) => { const both = zero(save(W, [id, other])); if (JSON.stringify(own) !== JSON.stringify(both)) lost.push([id, other, own.length, both.length]); });
  });
  ok('beside any other template, its own included lines stay and the repair\'s parts do not show', !lost.length, [lost.length, lost.slice(0, 5)]);
  // Overhead and profit are spread over the lines, to the cent. The repair still prints at its price, and the paper adds up.
  const cents = [];
  ALL.filter((id) => IDS.indexOf(id) === -1).forEach((other) => ['jt_rr_patch_1sq', 'jt_rr_pipe_boot_1', 'jt_gr_clean_1story'].forEach((id) => {
    const doc = save(W, [id, other]), rows = paper(doc), l = rows.find((r) => r.code === slug(id, 9001));
    if (l.total !== PRICE[id] || l.rate !== '$' + PRICE[id].toFixed(2) || Math.round(rows.reduce((s, r) => s + r.total, 0) * 100) !== Math.round(doc.grandTotal * 100)) cents.push([id, other, l.total, PRICE[id], doc.grandTotal]);
  }));
  ok('beside any other template, the repair prints at exactly its price and the paper adds up', !cents.length, [cents.length, cents.slice(0, 4)]);
  const two = paper(save(W, [PATCH, 'jt_rr_pipe_boot_1']));
  ok('two repairs: two lines', two.length === 2 && two.every((r) => r.total > 0), two);
}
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
  ok('builder off: the same lines as before', EVERY.every((id) => JSON.stringify(into(OFF, id)) === JSON.stringify(into(GONE, id))));
  const mix = into(W, ['jt_rr_pipe_boot_1', 'jt_lf_step_flashing_20lf']).map((e) => e.code);
  ok('builder: the trip inside the job price is not added again', mix.indexOf('LAB MOB') === -1 && mix.indexOf('LAB CLN-M') === -1 && mix.indexOf(slug('jt_rr_pipe_boot_1', 9001)) !== -1, mix);

  // A copy or an edited template never stores the whole-job line.
  const w = boot(), copy = w.JobTemplates.duplicate('jt_rr_pipe_boot_1'), kept = w.JobTemplates.saveCustom(w.JobTemplates.get('jt_rr_patch_1sq'));
  ok('a copy and an edited template keep only their own lines', copy.items.every((i) => !i.wholeJob) && kept.items.every((i) => !i.wholeJob) && total(w, copy.id) === total(GONE, 'jt_rr_pipe_boot_1'));
  ok('the edited template still sells at its price', total(w, 'jt_rr_patch_1sq') === PRICE.jt_rr_patch_1sq);

  // Company prices: a box for each, only with the switch on.
  const boxes = (win) => { new Function('window', 'document', CP_SRC)(win, win.document); return win.NBDCompanyPrices.linesFrom(win.JobTemplates.list()).filter((l) => /-900[12]$/.test(l.key) && IDS.some((id) => l.key.indexOf(key(id, 900)) === 0)); };   // eslint-disable-line no-new-func
  const on = boxes(boot());
  ok('Company prices has a box for the job and one for each extra, on each of the twelve', on.length === 24 && IDS.every((id) => [9001, 9002].every((n) => on.some((l) => l.key === key(id, n) && l.preset === null))), on.length);
  ok('and none with the switch off', boxes(boot({ on: false })).length === 0);
}
ok('no price ships in the file', !/\$\s*\d|\b\d{3,}\b/.test(RP_SRC.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(/900[123]|size: 320|\b240\b|0\.005|\b100\b/g, '')));

console.log('\nrepair-prices: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
