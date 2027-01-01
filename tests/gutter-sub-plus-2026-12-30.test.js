/**
 * tests/gutter-sub-plus-2026-12-30.test.js — full gutter jobs at the company's
 * own all-in prices (J-133), behind the switch gutterSubPlusV2.
 *
 *   Off: every template, pair of templates and Quick Proposal quote is what it was.
 *   On:  feet of gutter + feet of downspout + elbows + a guard, by the size the
 *        rep picks. Removal, haul-away, corners and the visit are inside it.
 *        No double charge in either order. No price = stop and ask, never $0.
 *
 * Every dollar figure here is an INVENTED test value, never a real price or rate.
 * Zero deps. Run: node tests/gutter-sub-plus-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const PRO_JS = path.join(ROOT, 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(PRO_JS, f), 'utf8');
const world = require('./lib/estimate-world');
const QP = require(path.join(PRO_JS, 'quick-proposal-logic.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

// Invented: 5-inch things 11, 6-inch things 13, guards 6 and 9; the crew takes 4, 5, 2 and 3.
const SELL = { gutter5Lf: 11, downspout23Lf: 11, elbow23Each: 11, gutter6Lf: 13, downspout34Lf: 13, elbow34Each: 13, trexLf: 6, doubleProLf: 9, jobMin: 1 };
const COST = { gutter5Lf: 4, downspout23Lf: 4, elbow23Each: 4, gutter6Lf: 5, downspout34Lf: 5, elbow34Each: 5, trexLf: 2, doubleProLf: 3 };
const OLD = { addonPrices: { guttersLf: 7, guttersTwoStoryLf: 9, downspoutEach: 111 }, upgradePrices: { leafblaster_pro_micromesh: { cents: 500, enabled: true } } };
const BOOK = () => ({ sell: Object.assign({}, SELL), cost: Object.assign({}, COST), rules: {} });
function boot(on, book, over) {
  const w = world(true);
  w.NBDFlags = { enabled: (n) => on && n === 'gutterSubPlusV2' };
  w._companyProfile = { pricing: OLD };
  w.NBDCatalogCosts = Object.assign({ jobItem: () => null, jobItemKeys: () => [], crewDayRates: () => null, gutterSubPlus: () => book || BOOK() }, over || {});
  return w;
}
const K5 = 'jt_gi_k5_seamless_full', K6 = 'jt_gi_k6_oversize', PACK = 'jt_gi_gutters_guards_package', PART = 'jt_gi_partial_run_60', NEW = 'jt_gi_new_construction';
const FULL = [K5, K6, PACK, NEW];
// The hired crew hangs every job here unless a test says otherwise ({ who: OWN } or { who: NOBODY }).
const HIRED = { brandCode: 'JT GUTTER-HIRED' }, OWN = { brandCode: 'JT GUTTER-OWN' }, NOBODY = { brandCode: null };
// What the build screen sends: a line that follows a measurement sends a quantity only when it was typed.
function entry(w, id, set) {
  const JT = w.JobTemplates, t = JT.get(id);
  return { templateId: id, itemChoices: t.items.map((it, i) => Object.assign({ index: i, include: JT.startsIncluded(t, it), qty: it.follows ? null : (it.custom ? it.custom.qty : it.qty),
    brandCode: it.code || null, unitPriceOverride: null }, it.gsp === 'who' ? HIRED : {}, (set && (set[it.gsp] || set[it.code])) || {})) };
}
const at = (feet, stories) => ({ measurements: { eaveLf: feet, stories }, measTyped: { eaveLf: feet, stories } });
const go = (w, sel, o) => w.JobTemplates.resolveSelection(Array.isArray(sel) ? sel : [sel], Object.assign({ taxOn: false }, o || {}));
const sub = (r) => r.totals.subtotal;
const unset = (r) => r.lines.filter((l) => l.costUnset && l.fixedRetail == null).map((l) => l.name);
const job = (r) => r.lines.filter((l) => /^JT GUTTER-JOB/.test(l.code));
const SIX = { 'GTR 5K-AL': { brandCode: 'GTR 6K-AL' }, 'GTR DSP23-AL': { brandCode: 'GTR DSP34-AL' } };

// ── 1. off: nothing moves ─────────────────────────────────────────────────
{
  const off = boot(false), none = boot(false);
  delete none.NBDGutterSubPlus;
  const shape = (r) => JSON.stringify([r.totals.total, r.lines.map((l) => [l.code, l.name, l.quantity, l.retailTotal, l.laborTotal]), r.warnings, r.printed]);
  const ids = off.JobTemplates.list().map((t) => t.id), gut = ids.filter((i) => /^jt_g[ir]_/.test(i)).concat('jt_rr_pipe_boot_1', 'jt_fr_asphalt_better');
  let bad = [];
  ids.forEach((id) => [undefined, 2].forEach((st) => {
    const o = Object.assign({ permit: false }, st ? at(200, st) : {});
    if (shape(go(off, { templateId: id }, o)) !== shape(go(none, { templateId: id }, o))) bad.push(id);
  }));
  gut.forEach((a) => gut.forEach((b) => { if (a !== b && shape(go(off, [{ templateId: a }, { templateId: b }], { permit: false })) !== shape(go(none, [{ templateId: a }, { templateId: b }], { permit: false }))) bad.push(a + '+' + b); }));
  ok('1 off: every template and every gutter pair is the same with the file loaded', !bad.length, bad.slice(0, 5));
  ok('1 off: the templates show the lines they ship with', FULL.every((id) => !off.JobTemplates.get(id).items.some((i) => i.gsp || i.gspWas)));
  ok('1 off: today\'s company prices still price the 5-inch job', go(off, entry(off, K5), at(150, 1)).totals.total === Math.ceil((150 * 7 + 5 * 111) / 25) * 25);
  QP.useSubPlus(() => null);
  ok('1 off: Quick Proposal asks what it asked', QP.questionsFor(K5).map((q) => q.k).join() === 'ft,stories,guards' && !QP.questionsFor(K6).length);
}

// ── the sums ──────────────────────────────────────────────────────────────
const w = boot(true);
{
  // [feet, stories, drops, downspout feet, elbows]
  [[60, 1, 2, 24, 6], [60, 2, 2, 40, 6], [150, 1, 5, 60, 15], [150, 2, 5, 100, 15], [200, 1, 7, 84, 21], [200, 2, 7, 140, 21]].forEach(([ft, st, d, lf, el]) => {
    const five = (ft + lf + el) * 11, six = (ft + lf + el) * 13;
    const r = go(w, entry(w, K5), at(ft, st)), s = go(w, entry(w, K6), at(ft, st));
    ok('5-inch ' + ft + ' ft, ' + st + ' story', sub(r) === Math.max(five, 1000) && !unset(r).length, [sub(r), five]);   // the template's own minimum is a line
    ok('6-inch ' + ft + ' ft, ' + st + ' story', sub(s) === Math.max(six, 1200) && !unset(s).length, [sub(s), six]);
    ok('T-Rex on ' + ft + ' ft, ' + st + ' story', sub(go(w, entry(w, K5, { trex: { include: true } }), at(ft, st))) === five + ft * 6);
    ok('Double Pro on ' + ft + ' ft, ' + st + ' story', sub(go(w, entry(w, K6, { doublePro: { include: true } }), at(ft, st))) === six + ft * 9);
    ok('3 K5 switched to 6-inch prices every part at 6-inch, ' + ft + ' ft ' + st, sub(go(w, entry(w, K5, SIX), at(ft, st))) === six);
  });
  const r = go(w, entry(w, K5, SIX), at(150, 1));
  ok('3 the paper says 6-inch, not 5-inch', /6-inch/.test(r.printed[K5].description) && !/5-inch/.test(r.printed[K5].description) && /New 6-inch/.test(job(r)[0].name), r.printed);
  ok('3 one size of gutter and the other of downspout: each at its own', sub(go(w, entry(w, K5, { 'GTR DSP23-AL': SIX['GTR DSP23-AL'] }), at(150, 1))) === 150 * 11 + 75 * 13);
  // The approved prices, to the cent: no step up to the next $25, unless other work is on the quote.
  { const t = (sel, o) => go(w, sel, Object.assign({ taxOn: false }, o)).totals, big = entry(w, K6, { count: { qty: 4 }, 'GTR DSP34-AL': { qty: 120 }, elbows: { qty: 12 } });
    ok('4 a full gutter job is the sum of its lines, not rounded up', t(big, at(180, 1)).total === (180 + 120 + 12) * 13 && t([entry(w, K5), entry(w, 'jt_gr_tearoff_only')], at(61, 1)).total === (61 + 36 + 9) * 11, [t(big, at(180, 1)).total, t([entry(w, K5), entry(w, 'jt_gr_tearoff_only')], at(61, 1)).total]);
    const e = w.JobTemplates.buildEstimatePayload(go(w, big, Object.assign({ taxOn: false }, at(180, 1))), { name: 'ZZ Test' });
    ok('4 and its paper has no Rounding line', !/Rounding/.test(JSON.stringify(w.NBDCustomerEstimateRows.buildDisplayRows(e))) && e.grandTotal === 4056);
    ok('4 with other work on the quote it rounds as every quote does', t([big, entry(w, 'jt_rr_pipe_boot_1')], at(180, 1)).total % 25 === 0); }
  ok('4 new construction, two stories, no old gutters to remove', sub(go(w, entry(w, NEW, { 'DSP HAUL': { include: false } }))) === (160 + 120 + 18) * 11 && !/removal/.test(job(go(w, entry(w, NEW, { 'DSP HAUL': { include: false } })))[0].name));
  ok('steel and copper by the own crew keep their own lines', ['GTR 5K-ST', 'GTR 5K-CU'].every((c) => {
    const pick = { 'GTR 5K-AL': { brandCode: c }, who: OWN }, off = boot(false);
    return go(w, entry(w, K5, pick), at(150, 1)).totals.total === go(off, entry(off, K5, pick), at(150, 1)).totals.total;
  }));
  const ins = Object.assign({ jobMode: 'insurance' }, at(150, 1)), off = boot(false);
  ok('an insurance scope keeps its itemized lines', FULL.every((id) => go(w, entry(w, id), { jobMode: 'insurance' }).totals.total === go(off, entry(off, id), { jobMode: 'insurance' }).totals.total)
    && !job(go(w, entry(w, K5), ins)).length, FULL.map((id) => [go(w, entry(w, id), { jobMode: 'insurance' }).totals.total, go(off, entry(off, id), { jobMode: 'insurance' }).totals.total]));
}

// ── 5. drops, stories, typed counts ───────────────────────────────────────
{
  const q = (set, st) => { const r = go(w, entry(w, K5, set), at(150, st || 1)); const n = (c) => (r.lines.find((l) => c.test(l.code)) || {}).quantity; return [n(/^GTR DSP/), n(/-9101$/), sub(r)]; };
  ok('5 two downspouts, then five', JSON.stringify([q({ count: { qty: 2 } }).slice(0, 2), q({ count: { qty: 5 } }).slice(0, 2)]) === '[[24,6],[60,15]]', q({ count: { qty: 2 } }));
  ok('5 a second story lengthens the downspouts and moves no price per foot', q({}, 2)[0] === 100 && q({}, 2)[2] - q({}, 1)[2] === 40 * 11);
  ok('5 part of the house two stories', q({ count: { qty: 5 }, tall: { qty: 2 } })[0] === 3 * 12 + 2 * 20);
  ok('5 typed downspout feet and elbows stay typed when the count moves', JSON.stringify(q({ count: { qty: 8 }, elbows: { qty: 4 }, 'GTR DSP23-AL': { qty: 33 } }).slice(0, 2)) === '[33,4]');
  ok('5 three stories: the feet have to be typed', /three-story/.test(unset(go(w, entry(w, K5), at(150, 3))).join()) && !unset(go(w, entry(w, K5, { 'GTR DSP23-AL': { qty: 140 } }), at(150, 3))).length);
  const own = boot(true, Object.assign(BOOK(), { rules: { lfPerDrop1: 10, elbowsPerDrop: 2 } }));
  ok('5 the company\'s own feet and elbows per downspout', sub(go(own, entry(own, K5), at(150, 1))) === (150 + 50 + 10) * 11);
}

// ── 6. two templates, either order ────────────────────────────────────────
{
  const both = (a, b, o) => { const x = go(w, [a, b], o), y = go(w, [b, a], o); return { same: x.totals.total === y.totals.total && JSON.stringify(unset(x).sort()) === JSON.stringify(unset(y).sort()), r: x, y }; };
  const o = at(150, 1), base = go(w, entry(w, K5), o).totals.total;
  let t = both(entry(w, K5), entry(w, 'jt_gr_tearoff_only'), o);
  ok('6 tear-off with new gutters adds nothing', t.same && t.r.totals.total === base && !unset(t.r).length, [t.r.totals.total, base, unset(t.r)]);
  const offW = boot(false), alone = (x) => go(x, entry(x, 'jt_gr_tearoff_only'));
  ok('6 tear-off alone is what it was', alone(w).totals.total === alone(offW).totals.total && unset(alone(w)).length === unset(alone(offW)).length);
  t = both(entry(w, K5), entry(w, 'jt_gr_guard_install_50lf'), o);
  ok('6 a guard job on new gutters: no second trip, cleanup or haul-away', t.same && !t.r.lines.some((l) => /^(LAB MOB|LAB CLN-M|DSP HAUL)$/.test(l.code)) && !unset(t.r).length, t.r.lines.map((l) => l.code));
  t = both(entry(w, K5, { trex: { include: true } }), entry(w, 'jt_gr_guard_install_50lf'), o);
  ok('6 two guards on one gutter stops', t.same && /guards picked twice/.test(unset(t.r).join()), unset(t.r));
  ok('6 T-Rex and Double Pro both ticked stops, and split by feet is fine', /guards picked twice/.test(unset(go(w, entry(w, K5, { trex: { include: true }, doublePro: { include: true } }), o)).join())
    && sub(go(w, entry(w, K5, { trex: { include: true, qty: 100 }, doublePro: { include: true, qty: 50 } }), o)) === (150 + 60 + 15) * 11 + 100 * 6 + 50 * 9);
  const pack = go(w, entry(w, PACK), o), packT = go(w, entry(w, PACK, { trex: { include: true } }), o);
  ok('6 the guards package keeps the company\'s own mesh price, and a T-Rex takes its place', sub(pack) === (150 + 60 + 15) * 11 + 150 * 5 && sub(packT) === (150 + 60 + 15) * 11 + 150 * 6 && !unset(packT).length, [sub(pack), sub(packT)]);
  ['jt_gi_downspout_only', 'jt_gr_downspout_replace_2ea'].forEach((id) => { t = both(entry(w, K5), entry(w, id), o); ok('6 downspouts twice stops: ' + id, t.same && /Downspouts picked twice/.test(unset(t.r).join()), unset(t.r)); });
  t = both(entry(w, K5), entry(w, NEW), o);
  ok('6 two gutter runs stop until the feet are typed on both', t.same && /each run/.test(unset(t.r).join()));
  t = both(entry(w, K5, { 'GTR 5K-AL': { qty: 100 } }), entry(w, NEW, { 'GTR 5K-AL': { qty: 40 } }), o);
  ok('6 typed on both: two lines, both charged', t.same && !unset(t.r).length && job(t.r).length === 2 && sub(t.r) === (100 + 48 + 12 + 40 + 24 + 6) * 11, [sub(t.r), unset(t.r)]);
  t = both(entry(w, K5, { 'RFG GAPR': { include: true } }), entry(w, 'jt_lf_drip_edge_eave_40lf'), o);
  ok('6 metal at the roof edge is billed once', t.same && !t.r.lines.some((l) => l.code === 'RFG GAPR') && t.r.warnings.some((x) => /apron is left off/.test(x)));
  ok('6 the apron alone is still its own extra', go(w, entry(w, K5, { 'RFG GAPR': { include: true } }), o).totals.total > base);
  t = both(entry(w, K5), entry(w, 'jt_rr_pipe_boot_1'), o);
  ok('6 an unrelated repair still pays for its own trip', t.same && t.r.lines.some((l) => l.code === 'LAB MOB' && l.retailTotal > 0) && t.r.totals.total > base);
  t = both(entry(w, 'jt_fr_asphalt_better'), entry(w, K5), Object.assign({ permit: false }, o));
  ok('6 a roof and gutters: both prices, in either order', t.same && job(t.r).length === 1 && t.r.lines.some((l) => /^JT PKG-/.test(l.code) && l.retailTotal > 0));
}

// ── 7 and 14. what the customer reads ─────────────────────────────────────
{
  const r = go(w, entry(w, K5, { trex: { include: true } }), at(150, 1)), JT = w.JobTemplates;
  const est = JT.buildEstimatePayload(r, { name: 'ZZ Test' }), rows = w.NBDCustomerEstimateRows.buildDisplayRows(est);
  ok('7 the saved paper is one gutter line that adds up', rows.filter((x) => x.code !== 'ADJ').length === 1 && Math.round(rows.reduce((s, x) => s + x.total * 100, 0)) === Math.round(est.grandTotal * 100), rows);
  ok('7 it says what is included', /Included: removal and haul-away of the old gutters, corners, end caps, hangers, splash blocks and cleanup\./.test(rows[0].desc), rows[0].desc);
  // The maker's warranty, in the words Lincoln cleared, only for the guard on the job.
  ok('7 a T-Rex carries its own warranty, never the other one', /25 years against clogging, prorated: 100% through year 10, 50% after year 10 through year 20, and 10% after year 20 through year 25\. Clogging caused by conifers, such as pine needles, and the gutter itself are not covered\./.test(rows[0].desc) && !/Double Pro|limited lifetime/.test(rows[0].desc), rows[0].desc);
  { const n = (set) => job(go(w, entry(w, K5, set), at(150, 1)))[0].name;
    ok('7 a Double Pro carries its own', /limited lifetime warranty to the owner at the time it is installed, on manufacturing, sturdiness and clogging, including in coniferous areas/.test(n({ doublePro: { include: true } })) && !/T-Rex|prorated/.test(n({ doublePro: { include: true } })));
    ok('7 no guard or the company\'s own mesh: no Alu-Rex warranty', !/Alu-Rex|warranty/i.test(n({}) + job(go(w, entry(w, PACK), at(150, 1)))[0].name)); }
  ok('the guards package makes no maintenance-free promise', /so the new gutters need less cleaning\./.test(w.JobTemplates.get(PACK).description) && !/maintenance-free/i.test(w.JobTemplates.get(PACK).description));
  ok('7 nothing prints at $0', !rows.some((x) => x.total === 0));
  ok('14 no price per foot on it', rows.every((x) => !/LF/.test(x.qty) && ['$11.00', '$6.00', '$4.00', '$2.00'].indexOf(x.rate) === -1), rows);
  ok('7 the parts say Included on the build screen', r.lines.filter((l) => !/^JT GUTTER-JOB/.test(l.code)).every((l) => l.retailTotal === 0 && l.tags.indexOf('in-roof-package') !== -1));
  ok('7 the crew\'s rate is the only cost, with no materials on it', r.totals.materialCost === 0 && r.totals.laborCost === (150 + 60 + 15) * 4 + 150 * 2, [r.totals.materialCost, r.totals.laborCost]);
  ok('7 the notes on who hangs it are for the rep only', /WHO HANGS IT/.test(JT.get(K5).scopeNotes) && !/hired|own crew|who hangs/i.test(JSON.stringify([rows, est.rows, est.name, est.scopeNotes])));
  ok('7 a small job still meets the template\'s own minimum', go(w, entry(w, K5, { 'GTR 5K-AL': { qty: 5 }, count: { qty: 1 } }), at(5, 1)).totals.total === w.JobTemplates.get(K5).minJobCharge);
  const server = require(path.join(ROOT, 'functions', 'customer-estimate-rows.js'));
  ok('14 the server prints the same rows', JSON.stringify(server.buildDisplayRows(est)) === JSON.stringify(rows));
  ok('9 the company sends no crew of its own on it', JT.dayRateFloor(r).on === false);
}

// ── 8 and 12. no price stops ──────────────────────────────────────────────
(async () => {
  const save = async (win, sel, o) => { win._saveEstimate = async () => 'saved'; try { return await win.JobTemplates.createEstimate(sel, Object.assign({ taxOn: false }, o)); } catch (e) { return e.unpricedLines || String(e); } };
  const bare = boot(true, { sell: {}, cost: {}, rules: {} });
  for (const id of FULL) { const r = await save(bare, [entry(bare, id)], at(150, 1)); ok('12 nothing on file: ' + id + ' will not save', Array.isArray(r) && r.length, r); }
  ok('12 nothing falls back to starter prices', FULL.every((id) => { const r = go(bare, entry(bare, id), at(150, 1)); return !r.lines.some((l) => l.retailTotal > 0); }));
  ok('12 the drain adapter stops', Array.isArray(await save(w, [entry(w, K5, { adapter: { include: true } })], at(150, 1))));
  ok('12 half-round and copper stop', Array.isArray(await save(w, [entry(w, 'jt_gi_half_round')], {})) && Array.isArray(await save(w, [entry(w, 'jt_gi_copper_accent')], {})));
  ok('a priced job saves', await save(w, [entry(w, K5)], at(150, 1)) === 'saved');
  for (const t of w.JobTemplates.list().filter((x) => /^jt_gr_/.test(x.id) || x.id === 'jt_gi_downspout_only' || x.id === 'jt_mt_gutter_plan_visit')) {
    const e = entry(w, t.id), names = unset(go(w, e, {}));
    if (!names.length) continue;
    const got = await save(w, [e], {});
    ok('8 no price, no save: ' + t.id, JSON.stringify(got) === JSON.stringify(names), got);
  }

  // ── 9, 10, 13. the two sets of prices never meet ─────────────────────────
  const off = boot(false);
  ok('9 repairs, downspout-only and screens are what they were', w.JobTemplates.list().filter((t) => !t.gutterSubPlus && !/half_round|copper/.test(t.id)).every((t) => go(w, entry(w, t.id), { permit: false }).totals.total === go(off, entry(off, t.id), { permit: false }).totals.total));
  const box = {}, FS = { doc: () => 'ref', setDoc: async (r, d) => { Object.assign(box, d); }, getDoc: async () => ({ exists: () => true, data: () => JSON.parse(JSON.stringify(box)) }), deleteField: () => '__del',
    updateDoc: async (r, p) => { Object.keys(p).forEach((k) => { const [m, id] = [k.slice(0, k.indexOf('.')), k.slice(k.indexOf('.') + 1)]; box[m] = box[m] || {}; if (p[k] === '__del') delete box[m][id]; else box[m][id] = p[k]; }); } };
  const cw = { db: {}, __NBD_FS__: FS, _resolveCompanyKey: async () => 'zz', localStorage: { getItem: () => null, setItem() {} } };
  cw.window = cw;
  box.jtRetail = { 'jt-jtgrreseal-1': 77 }; box.jtCosts = { 'jt-jtgrreseal-1': { materialCost: 1, laborCost: 2 } };
  vm.runInNewContext(read('catalog-costs.js'), { window: cw, localStorage: cw.localStorage, console: { log() {}, warn() {}, info() {}, error() {} }, Promise, Object, JSON, Date });
  await cw.NBDCatalogCosts.hydrate();
  const C = cw.NBDCatalogCosts;
  await C.recordGutterSubPlus({ sell: { gutter5Lf: 11, trexLf: 6 }, cost: { gutter5Lf: 4 }, rules: { lfPerDrop1: 10 }, notes: { source: 'ZZ sheet' } });
  await C.recordGutterSubPlus({ sell: { gutter5Lf: 12 } });
  ok('10 saving one box keeps the others', JSON.stringify(C.gutterSubPlus()) === JSON.stringify({ sell: { gutter5Lf: 12, trexLf: 6 }, cost: { gutter5Lf: 4 }, rules: { lfPerDrop1: 10 }, targets: {}, notes: { source: 'ZZ sheet' } }), C.gutterSubPlus());
  ok('10 and leaves the repair prices alone', box.jtRetail['jt-jtgrreseal-1'] === 77 && C.jobRetail('jt-jtgrreseal-1') === 77);
  await C.recordJobRetails({ 'jt-jtgrreseal-1': 78 });
  ok('10 a repair price leaves the full-job prices alone', C.gutterSubPlus().sell.gutter5Lf === 12 && C.jobRetail('jt-jtgrreseal-1') === 78);
  await C.recordGutterSubPlus({ sell: { trexLf: null } });
  ok('10 clearing a box clears only it', C.gutterSubPlus().sell.trexLf === undefined && box.gutterSubPlus.trexLf === undefined && C.gutterSubPlus().sell.gutter5Lf === 12);
  const plain = off.JobTemplates.get.bind(off.JobTemplates);
  ok('13 the lines a template ships with keep their places', FULL.every((id) => plain(id).items.every((it, i) => { const d = w.JobTemplates.get(id).items[i]; return d.code === it.code; })));
  const kept = w.JobTemplates.saveCustom(w.JobTemplates.get(K5));
  ok('13 a saved copy holds none of the added lines', !kept.items.some((i) => i.gsp || i.gspWas) && kept.items.length === plain(K5).items.length && kept.items[2].qty === 72 && kept.scopeNotes === plain(K5).scopeNotes, kept.items.length);
  w.JobTemplates.remove(K5);

  // ── 2. Quick Proposal and Job Templates agree ────────────────────────────
  const G = w.NBDGutterSubPlus, tplOf = (id) => w.JobTemplates.get(id);
  QP.useSubPlus(() => G);
  const quick = (id, a) => { const s = QP.selection({ on: [id], answers: { [id]: Object.assign({ who: 'hired' }, a) }, template: tplOf }); return { s, p: G.withPicks(s.gutters, () => w.JobTemplatesUI.quickPaper({ picks: s.picks, measurements: s.measurements, jobMode: 'cash' })) }; };
  const cents = (e, o) => Math.round(go(w, e, o).totals.total * 100);
  [[60, 1], [150, 2], [200, 1]].forEach(([ft, st]) => {
    ok('2 5-inch agrees, ' + ft, quick(K5, { ft, stories: st }).p.totalCents === cents(entry(w, K5), at(ft, st)), [quick(K5, { ft, stories: st }).p.totalCents, cents(entry(w, K5), at(ft, st))]);
    ok('2 6-inch agrees, ' + ft, quick(K5, { ft, stories: st, size: 6 }).p.totalCents === cents(entry(w, K6), at(ft, st)) && quick(K6, { ft, stories: st }).p.totalCents === cents(entry(w, K6), at(ft, st)));
    ok('2 T-Rex agrees, ' + ft, quick(K5, { ft, stories: st, size: 6, guards: 'trex' }).p.totalCents === cents(entry(w, K6, { trex: { include: true } }), at(ft, st)));
    ok('2 mesh on 6-inch agrees, ' + ft, quick(K5, { ft, stories: st, size: 6, guards: 1 }).p.totalCents === cents(entry(w, PACK, SIX), at(ft, st)));
    ok('2 new construction agrees, ' + ft, quick(NEW, { ft, stories: st }).p.totalCents === cents(entry(w, NEW), at(ft, st)));
  });
  ok('2 its own count of downspouts and elbows', quick(K5, { ft: 150, stories: 1, drops: 8, elb: 2 }).p.totalCents === cents(entry(w, K5, { count: { qty: 8 }, elbows: { qty: 16 } }), at(150, 1)));
  const sx = quick(K5, { ft: 150, stories: 1, size: 6, guards: 1 }).s.words[PACK];
  ok('2 its words follow the size', /6-inch|K6/.test(sx.name + sx.text) && !/5-inch/.test(sx.text) || !/inch/.test(sx.name + sx.text), sx);
  const qn = QP.selection({ on: [K5], answers: { [K5]: { who: 'hired', ft: 150, stories: 1 } }, template: (id) => tplOf(id) });
  const bareP = (() => { const g2 = bare.NBDGutterSubPlus; QP.useSubPlus(() => g2); return g2.withPicks(qn.gutters, () => bare.JobTemplatesUI.quickPaper({ picks: qn.picks, jobMode: 'cash' })); })();
  ok('8 Quick Proposal: no price, no quote', bareP.rows.some((x) => x.unset) && QP.quoteFrom(bareP, qn.words, {}, false, {}) === null);
  QP.useSubPlus(() => null);

  // ── reopened, and the screens around it ──────────────────────────────────
  // Reopened after the switch went off and the prices changed, then edited: still the price it was quoted at.
  const before = go(w, entry(w, K5, { trex: { include: true } }), Object.assign({ taxOn: false }, at(151, 1)));
  const doc = Object.assign(w.JobTemplates.buildEstimatePayload(before, { name: 'ZZ Test' }), { id: 'est_zz' });
  const w2 = boot(false, { sell: {}, cost: {} }), T = w2.EstimateV2UI._test;
  w2._estimates = [doc];
  T.rehydrateFromSaved('est_zz');
  T.getState()._reopenedClean = false;
  const est = T.effectiveEstimate();
  ok('a saved estimate keeps its price, its line and its margin', Math.abs(est.total - doc.grandTotal) < 0.01 && est.lines.some((l) => l.code === 'JT GUTTER-JOB' && l.name === before.lines[0].name)
    && Math.abs(est.laborCost - before.totals.laborCost) < 0.01, [est.total, doc.grandTotal, est.laborCost, before.totals.laborCost, est.lines.map((l) => l.code)]);
  const insIn = (win) => JSON.stringify(win.JobTemplates.insertIntoV2([entry(win, K5)], Object.assign({ jobMode: 'insurance' }, at(200, 2))).entries);
  ok('an insurance scope goes to the builder as before', insIn(boot(true)) === insIn(boot(false)), [insIn(boot(true)), insIn(boot(false))]);

  const res = w.JobTemplates.insertIntoV2([entry(w, K5), entry(w, 'jt_rr_pipe_boot_1')], {});
  ok('the line-item builder will not take it at starter prices', res.warnings.some((x) => /say who hangs it and price it in Job Templates/.test(x)) && !JSON.stringify(res.entries || []).match(/GTR/));
  const offers = w.JobTemplates.upgradeOffers(go(w, entry(w, K5), at(150, 1)), {}).map((x) => x.id);
  ok('the old one-price Alu-Rex upgrade is not offered beside the two guards', offers.indexOf('alurex') === -1);
  {
    // The two guards in the Upgrades list, for new gutters the company's own crew hangs (2026-12-31).
    const U = (win) => { ['upgrade-library.js', 'upgrade-pricing.js'].forEach((f) => new Function('window', read(f))(win)); return win.NBDUpgrades; };   // eslint-disable-line no-new-func
    const TWO = ['alurex_trex', 'alurex_double_pro'], CLEAN = 'jt_gr_clean_1story', own = (win) => go(win, entry(win, K5, { who: OWN }), at(150, 1));
    const list = (win, r) => { const m = {}; win.JobTemplates.upgradeOffers(r, {}).forEach((x) => { m[x.id] = x; }); return m; };
    const on2 = boot(true), off2 = boot(false), none2 = boot(true, { sell: { gutter5Lf: 11 }, cost: {}, rules: {} });
    [on2, off2, none2].forEach(U);
    const a = list(on2, own(on2));
    ok('upgrades: both guards at the company\'s own prices, in place of the one-price guard', !a.alurex && a.alurex_trex.unitCents === SELL.trexLf * 100 && a.alurex_double_pro.unitCents === SELL.doubleProLf * 100 && TWO.every((i) => a[i].state === 'available' && a[i].qty === 150 && !a[i].picked), a);
    const G = on2.NBDGutterSubPlus.GUARD;
    ok('upgrades: each guard has its own name and warranty words, whole', a.alurex_trex.name === G.trex.name && a.alurex_trex.warrantyLine === G.trex.warranty && a.alurex_double_pro.name === G.doublePro.name && a.alurex_double_pro.warrantyLine === G.doublePro.warranty);
    const r = own(on2), pay = on2.JobTemplates.buildEstimatePayload(r, { name: 'ZZ Test' });
    TWO.forEach((id, n) => {
      const up = on2.JobTemplates.applyUpgrades(pay, r, { picks: [id] }), row = (up.payload.rows || []).find((x) => x.upgradeId === id);
      ok('upgrades: ' + id + ' is priced at its feet and saved with its warranty', !up.errors.length && row && row.retailTotal === 150 * [SELL.trexLf, SELL.doubleProLf][n] && row.upgradeWarranty === [G.trex, G.doublePro][n].warranty, up.errors);
    });
    ok('upgrades: only one guard on a gutter', on2.JobTemplates.applyUpgrades(pay, r, { picks: TWO }).errors.length > 0 && on2.JobTemplates.applyUpgrades(pay, r, { picks: ['alurex_trex', 'amerimax_lockin_mesh'] }).errors.length > 0);
    ok('upgrades: the old one cannot be picked on new gutters any more', on2.JobTemplates.applyUpgrades(pay, r, { picks: ['alurex'] }).errors.length > 0);
    const b = list(none2, own(none2));
    ok('upgrades: a guard with no price of its own asks for one, never the old price', !b.alurex && TWO.every((i) => b[i].state === 'needs_price' && b[i].unitCents === null) && none2.JobTemplates.applyUpgrades(none2.JobTemplates.buildEstimatePayload(own(none2), {}), own(none2), { picks: ['alurex_trex'] }).errors.length > 0, b);
    ok('upgrades: a hired crew\'s job keeps the guards on its own lines only', TWO.concat('alurex').every((i) => !list(on2, go(on2, entry(on2, K5), at(150, 1)))[i]));
    {
      // The same rule where the pick is saved, and on a deal page (docs/pro/js/deal-choices.js). Our own crew's job still takes them.
      const HIRED = TWO.concat('alurex', 'downspout_3x4_step_up'), DEAL = require('../docs/pro/js/deal-choices.js'), U2 = on2.NBDUpgrades;
      const h = go(on2, entry(on2, K5), at(150, 1)), hp = on2.JobTemplates.buildEstimatePayload(h, { name: 'ZZ Test' });
      const mp = pay, deal = (e) => DEAL.libraryOffers(JSON.parse(JSON.stringify(e)), U2).map((o) => o.id);
      ok('upgrades: a hired job refuses a guard at the save too, and its price stays', HIRED.every((id) => { const x = on2.JobTemplates.applyUpgrades(hp, h, { picks: [id], quantities: { [id]: 150 } }); return x.errors.length > 0 && x.payload === hp; }));
      ok('upgrades: a hired job offers none of them on a deal page', !deal(hp).some((id) => HIRED.indexOf(id) !== -1), deal(hp));
      ok('upgrades: and none can be priced there', HIRED.every((id) => DEAL.libraryAddOn(JSON.parse(JSON.stringify(hp)), { id, qty: 150 }, 150, U2) === null));
      ok('upgrades: our own crew\'s job still offers both on a deal page', TWO.every((id) => deal(mp).indexOf(id) !== -1 && DEAL.libraryAddOn(JSON.parse(JSON.stringify(mp)), { id, qty: 150 }, 150, U2).cents > 0), deal(mp));
      ok('upgrades: a hired job beside our own keeps them off', !deal({ sourceTemplates: [K5], rows: (mp.rows || []).concat(hp.rows) }).some((id) => HIRED.indexOf(id) !== -1));
    }
    ok('upgrades: existing gutters keep the guard made for them', list(on2, go(on2, CLEAN)).alurex.unitCents === list(off2, go(off2, CLEAN)).alurex.unitCents && TWO.every((i) => !list(on2, go(on2, CLEAN))[i]));
    ok('upgrades: switch off, the list is as it was', JSON.stringify(list(off2, go(off2, { templateId: K5 }))) === (() => { const g = boot(false); U(g); delete g.NBDGutterSubPlus; return JSON.stringify(list(g, go(g, { templateId: K5 }))); })() && !!list(off2, go(off2, { templateId: K5 })).alurex);
    on2._companyProfile = { pricing: Object.assign({}, OLD, { upgradePrices: { alurex: { cents: 700, enabled: true, installerName: 'Acme Gutter Co' } } }) };
    const c = list(on2, own(on2));
    ok('upgrades: the saved installer name is used, and the old saved price is not', TWO.every((i) => /Acme Gutter Co/.test(c[i].installerLine)) && c.alurex_trex.unitCents === SELL.trexLf * 100);
    on2._companyProfile = { pricing: Object.assign({}, OLD, { upgradePrices: { alurex: { cents: null, enabled: false } } }) };
    ok('upgrades: Alu-Rex turned off in Settings turns both off', TWO.every((i) => list(on2, own(on2))[i].state === 'hidden'));
    const kept = require('../functions/deal-choices.js').cleanChoices({ addOns: [{ id: 'alurex_trex', code: 'UPG LG-TRX', name: G.trex.name, warranty: G.trex.warranty, qty: 10, unit: 'LF', unitCents: 600, cents: 6000 }] });
    ok('the deal page keeps the whole T-Rex warranty, limits included', kept.addOns[0].warranty === G.trex.warranty, kept);
  }
  vm.runInNewContext(read('company-prices.js'), { window: w, document: w.document, console });
  ok('the repair price list leaves the added lines out', !w.NBDCompanyPrices.linesFrom(w.JobTemplates.list()).some((l) => /-910\d$/.test(l.key)));

  // ── what a fresh review found (each was a real miss) ─────────────────────
  {
    const o = at(150, 1), nm = (r) => job(r)[0].name;
    // A copy saved before this existed has no mark of its own.
    const old = JSON.parse(JSON.stringify(off.JobTemplates.get(K5)));
    delete old.gutterSubPlus;
    const c = boot(true), mine = c.JobTemplates.saveCustom(Object.assign({}, old, { id: 'jt_custom_zz', name: 'ZZ gutters', basedOn: K5 }));
    const again = c.JobTemplates.saveCustom(Object.assign(JSON.parse(JSON.stringify(old)), { id: 'jt_custom_zz2', name: 'ZZ gutters 2', basedOn: mine.id }));
    c.JobTemplates.saveCustom(JSON.parse(JSON.stringify(old)));
    ok('an old copy, a copy of it and an edited K5 all price the new way', [mine.id, again.id, K5].every((id) => sub(go(c, entry(c, id), o)) === 225 * 11), [mine.id, again.id, K5].map((id) => sub(go(c, entry(c, id), o))));
    const hr = JSON.parse(JSON.stringify(off.JobTemplates.get('jt_gi_half_round')));
    c.JobTemplates.saveCustom(Object.assign({}, hr, { id: 'jt_custom_hr', name: 'ZZ hr', basedOn: 'jt_gi_half_round' }));
    c.JobTemplates.saveCustom(Object.assign({}, hr, { id: 'jt_custom_hr2', name: 'ZZ hr2', basedOn: 'jt_custom_hr' }));
    ok('a copy of a copy of half-round stops too', unset(go(c, entry(c, 'jt_custom_hr2'), {})).length >= 3);
    const bald = JSON.parse(JSON.stringify(old)); bald.items = bald.items.filter((it) => it.code !== 'GTR DSP23-AL');
    c.JobTemplates.saveCustom(Object.assign(bald, { id: 'jt_custom_bald', name: 'ZZ no spouts', basedOn: K5 }));
    ok('a copy with no downspout line sells none, at the company\'s price', sub(go(c, entry(c, 'jt_custom_bald'), o)) === 150 * 11 && !/downspout|elbow/.test(nm(go(c, entry(c, 'jt_custom_bald'), o))));
    // The editor keeps what was changed and nothing else.
    const d = JSON.parse(JSON.stringify(c.JobTemplates.get(PACK)));
    d.scopeNotes = 'ZZ mine. ' + d.scopeNotes; d.items[2].qty = 90; d.items[1].code = 'GTR 5K-CU'; delete d.items[1].follows; delete d.items[1].brandOptions;
    const k = c.JobTemplates.saveCustom(d), ship = off.JobTemplates.get(PACK);
    ok('an edit in the template editor stays', k.scopeNotes === 'ZZ mine. ' + ship.scopeNotes && k.items[2].qty === 90 && k.items[1].code === 'GTR 5K-CU' && !k.items[1].follows && !k.items[1].brandOptions && !/gsp/.test(JSON.stringify(k)), [k.scopeNotes.slice(0, 30), k.items[1], k.items[2]]);

    // The customer's line names only what it charges.
    const noDs = go(w, entry(w, K5, { 'GTR DSP23-AL': { include: false } }), o), noEl = go(w, entry(w, K5, { elbows: { include: false } }), o);
    ok('downspouts unticked: not charged, not promised', sub(noDs) === 150 * 11 && !/downspout|elbow/.test(nm(noDs)), nm(noDs));
    ok('elbows unticked: not charged, not promised', sub(noEl) === 210 * 11 && !/elbow/.test(nm(noEl)) && /5 downspouts/.test(nm(noEl)));
    const own = go(w, entry(w, K5, { 'GTR 5K-AL': { unitPriceOverride: 20 } }), o);
    ok('a price typed on the gutter prints the gutter once', !/ft of gutter/.test(nm(own)) && own.lines.some((l) => l.code === 'GTR 5K-AL' && l.retailTotal > 0));
    ok('a new house has no old gutters to remove', !/removal/.test(nm(go(w, entry(w, NEW), {}))));
    ok('0 feet of gutter stops', /Feet of new gutter/.test(unset(go(w, entry(w, K5, { 'GTR 5K-AL': { qty: 0 } }), o)).join()));

    // Work the rep asked for is never dropped in silence.
    const carp = (x) => go(w, [entry(w, K5), entry(w, 'jt_gr_tearoff_only', { 'LAB CARP': { include: true, qty: 4, unitPriceOverride: x } })], o);
    ok('carpentry ticked on the tear-off still counts', sub(carp(null)) > 225 * 11 && Math.abs(sub(carp(50)) - 225 * 11 - 4 * 50 * 1.2) < 0.02 && carp(50).lines.filter((l) => l.costUnset).length === 0, sub(carp(50)));
    ['GTR 5K-ST', 'GTR 5K-CU'].forEach((c2) => ok('a guard ticked on ' + c2 + ' stops', /T-Rex/.test(unset(go(w, entry(w, K5, { 'GTR 5K-AL': { brandCode: c2 }, trex: { include: true }, who: OWN }), o)).join())));
    ok('a guard ticked on an insurance scope stops', /T-Rex/.test(unset(go(w, entry(w, K5, { trex: { include: true } }), Object.assign({ jobMode: 'insurance' }, o))).join()));
    QP.useSubPlus(() => G);
    ok('2 Quick Proposal: gutters and guards with a T-Rex', quick(PACK, { ft: 150, stories: 1, guards: 'trex' }).p.totalCents === cents(entry(w, PACK, { trex: { include: true } }), o));
    QP.useSubPlus(() => null);
  }

  // ── J-138: your own crew or the hired gutter crew, on every job ──────────
  {
    const ALL = FULL.concat(PART), A = (x) => at(x, 1), min = (r) => r.lines.filter((l) => l.code === 'JT GUTTER-MIN');
    const off2 = boot(false), tot = (win, e, o) => go(win, e, o).totals.total;
    for (const id of ALL) {
      const none = go(w, entry(w, id, { who: NOBODY }), A(150)), names = unset(none);
      ok('16 nobody picked: ' + id + ' stops and prices nothing', names.length === 1 && /^Who hangs the gutters/.test(names[0]) && !(none.totals.total > 0), [names, none.totals.total]);
      ok('16 and will not save: ' + id, Array.isArray(await save(w, [entry(w, id, { who: NOBODY })], A(150))));
      ok('16 a pick that is not on the list is no pick: ' + id, /^Who hangs/.test(unset(go(w, entry(w, id, { who: { brandCode: 'ZZ' } }), A(150))).join()));
    }
    ok('16 the pick is one list on the build screen, opening on nothing', ALL.every((id) => { const t = w.JobTemplates.get(id).items, r = t[t.length - 1]; return r.gsp === 'who' && r.slot === 9107 && r.brandOptions[0].code === '' && r.brandOptions.length === 3; }));
    // The own crew: today's price to the cent, wherever the company has one.
    [K5, PACK, PART].forEach((id) => [[60, 1], [150, 1], [150, 2], [220, 2]].forEach(([ft, st]) => {
      const a = go(w, entry(w, id, { who: OWN }), at(ft, st)), b = go(off2, entry(off2, id), at(ft, st));
      ok('17 own crew = today: ' + id + ' ' + ft + ' ft ' + st, a.totals.total === b.totals.total && JSON.stringify(a.lines) === JSON.stringify(b.lines) && !unset(a).length, [a.totals.total, b.totals.total]);
    }));
    [K6, NEW].forEach((id) => ok('17 own crew, no price of the company\'s: ' + id + ' stops', unset(go(w, entry(w, id, { who: OWN }), A(150))).length === 2));
    ok('17 own crew on a size the template never sold stops', unset(go(w, entry(w, K5, Object.assign({ who: OWN }, SIX)), A(150))).length === 2);
    ok('17 a price typed on those lines clears it', !unset(go(w, entry(w, K6, { who: OWN, 'GTR 6K-AL': { unitPriceOverride: 20 }, 'GTR DSP34-AL': { unitPriceOverride: 20 } }), A(150))).length);
    ok('17 own crew is a crew of the company\'s', !go(w, entry(w, K5, { who: OWN }), A(150)).gutterSubPlus);
    ok('17 own crew goes to the line-item builder as today', JSON.stringify(w.JobTemplates.insertIntoV2([entry(w, PART, { who: OWN })], {}).entries) === JSON.stringify(off2.JobTemplates.insertIntoV2([entry(off2, PART)], {}).entries)
      && [NOBODY, HIRED].every((who) => !(w.JobTemplates.insertIntoV2([entry(w, PART, { who })], {}).entries || []).length) && !(w.JobTemplates.insertIntoV2([entry(w, K6, { who: OWN })], {}).entries || []).length);

    // The hired crew's smallest price. Invented: 1,700 to the customer, 640 to the crew.
    const b = BOOK(); b.sell.jobMin = 1700; b.cost.jobMin = 640;
    const m = boot(true, b), big = (150 + 60 + 15) * 11;
    ok('18 a partial run by the hired crew sells at the all-in prices', sub(go(w, entry(w, PART, { 'GTR 5K-AL': { qty: 60 } }), {})) === (60 + 24 + 6) * 11, sub(go(w, entry(w, PART), {})));
    ALL.forEach((id) => {
      const r = go(m, entry(m, id, { 'GTR 5K-AL': { qty: 20 }, 'GTR 6K-AL': { qty: 20 } }), {}), e = m.JobTemplates.buildEstimatePayload(r, { name: 'ZZ Test' }), rows = m.NBDCustomerEstimateRows.buildDisplayRows(e);
      ok('18 a small job is exactly the smallest price: ' + id, r.totals.total === (id === PACK ? r.totals.total : 1700) && r.totals.total >= 1700 && min(r).length === (sub(r) > 1700 ? 0 : 1), [r.totals.total, min(r)]);
      ok('18 and its paper adds up line by line: ' + id, Math.round(rows.reduce((s, x) => s + x.total * 100, 0)) === Math.round(e.grandTotal * 100) && !rows.some((x) => x.code === 'ADJ' || x.total === 0) && !/hired|sub.?contract|own crew/i.test(JSON.stringify(rows)), rows);
    });
    ok('18 at or over it nothing is added', !min(go(m, entry(m, K5), A(150))).length && sub(go(m, entry(m, K5), A(150))) === big);
    { const t = boot(true, Object.assign(BOOK(), { sell: Object.assign({}, SELL, { jobMin: big }) })); ok('18 exactly at it: no line', !min(go(t, entry(t, K5), A(150))).length && sub(go(t, entry(t, K5), A(150))) === big); }
    { const lo = boot(true, Object.assign(BOOK(), { sell: Object.assign({}, SELL, { jobMin: 1070.5 }) })), g = (id, c) => sub(go(lo, entry(lo, id, { [c]: { qty: 10 } }), {}));
      ok('18 a template with a higher minimum keeps it', g(K6, 'GTR 6K-AL') === 1200 && g(K5, 'GTR 5K-AL') === 1070.5, [g(K6, 'GTR 6K-AL'), g(K5, 'GTR 5K-AL')]); }
    { const small = entry(m, PART, { 'GTR 5K-AL': { qty: 20 } }), boot1 = entry(m, 'jt_rr_pipe_boot_1'), x = go(m, [small, boot1], {}), y = go(m, [boot1, small], {});
      ok('18 other work on the quote does not count toward it, in either order', min(x).length === 1 && min(y).length === 1 && Math.abs(min(x)[0].fixedRetail - (1700 - (20 + 12 + 3) * 11)) < 0.01 && x.totals.total === y.totals.total && x.totals.total > 1700, [min(x), x.totals.total, y.totals.total]);
      const two = go(m, [small, entry(m, K5, { 'GTR 5K-AL': { qty: 30 } })], {});
      ok('18 two hired jobs on one quote: one visit, one smallest price', min(two).length === 1 && sub(two) === 1700, [sub(two), min(two)]);
      const ap = go(m, entry(m, K5, { 'GTR 5K-AL': { qty: 20 }, 'RFG GAPR': { include: true } }), {});
      ok('18 an extra on the same job counts toward it', Math.abs(sub(ap) - 1700) < 0.02, sub(ap)); }
    { const none = Object.assign(BOOK(), { sell: Object.assign({}, SELL) }); delete none.sell.jobMin; const t = boot(true, none);
      ok('18 no smallest price on file stops', /Smallest price for a job/.test(unset(go(t, entry(t, K5), A(150))).join()) && Array.isArray(await save(t, [entry(t, K5)], A(150)))); }
    ok('19 the crew\'s own smallest charge is the cost of a small job', go(m, entry(m, PART, { 'GTR 5K-AL': { qty: 20 } }), {}).totals.laborCost === 640 && go(m, entry(m, K5), A(150)).totals.laborCost === (150 + 60 + 15) * 4, go(m, entry(m, PART, { 'GTR 5K-AL': { qty: 20 } }), {}).totals.laborCost);
    ok('20 steel or copper by the hired crew stops', ['GTR 5K-ST', 'GTR 5K-CU'].every((c) => unset(go(w, entry(w, K5, { 'GTR 5K-AL': { brandCode: c } }), A(150))).length));

    // An estimate with the line on it, reopened with the switch off and edited, keeps it.
    const small = go(m, entry(m, PART, { 'GTR 5K-AL': { qty: 20 } }), {}), d = Object.assign(m.JobTemplates.buildEstimatePayload(small, { name: 'ZZ Test' }), { id: 'est_min' }), off3 = boot(false, { sell: {}, cost: {} });
    off3._estimates = [d]; off3.EstimateV2UI._test.rehydrateFromSaved('est_min'); off3.EstimateV2UI._test.getState()._reopenedClean = false;
    ok('21 a saved small job keeps its price when the switch goes off', off3.EstimateV2UI._test.effectiveEstimate().total === 1700, off3.EstimateV2UI._test.effectiveEstimate().total);

    // Quick Proposal asks first, guesses nothing, and agrees with Job Templates.
    QP.useSubPlus(() => G);
    ok('22 Quick Proposal asks who hangs it first and waits', ALL.every((id) => QP.questionsFor(id, tplOf(id), {})[0].k === 'who' && QP.openQuestions(id, { ft: 150, stories: 1 }, tplOf(id)).map((q) => q.k).join() === 'who'));
    ok('22 feet heard before the pick are kept', QP.heard('new gutters 150 ft two story', [K5])[K5].ft === 150);
    ok('22 an unanswered one is never priced', quick(K5, { who: '', ft: 150, stories: 1 }).p.rows.some((x) => x.unset));
    [[60, 1], [150, 2]].forEach(([ft, st]) => [0, 1].forEach((guards) => {
      QP.useSubPlus(() => null);
      const p = { on: [K5], answers: { [K5]: { ft, stories: st, guards } }, gutterPerFoot: 7, gutterTwoStoryPerFoot: 9, downspoutEach: 111, guardPerFoot: 5 };
      const s0 = QP.selection(Object.assign({ template: (id) => off2.JobTemplates.get(id) }, p)), c0 = off2.JobTemplatesUI.quickPaper({ picks: s0.picks, jobMode: 'cash' }).totalCents;
      QP.useSubPlus(() => G);
      const s1 = QP.selection(Object.assign({ template: tplOf }, p, { answers: { [K5]: { who: 'own', ft, stories: st, guards, size: 6, drops: 9 } } })), c1 = G.withPicks(s1.gutters, () => w.JobTemplatesUI.quickPaper({ picks: s1.picks, jobMode: 'cash' })).totalCents;
      ok('22 own crew in Quick Proposal = today, ' + ft + ' ' + guards, c0 > 0 && c0 === c1, [c0, c1]);
    }));
    ok('22 a partial run by the own crew = today', quick(PART, { who: 'own' }).p.totalCents === Math.round(tot(off2, entry(off2, PART), {}) * 100), [quick(PART, { who: 'own' }).p.totalCents, tot(off2, entry(off2, PART), {})]);
    ok('22 a partial run by the hired crew agrees', quick(PART, { ft: 60, stories: 1 }).p.totalCents === cents(entry(w, PART), at(60, 1)), [quick(PART, { ft: 60, stories: 1 }).p.totalCents, cents(entry(w, PART), at(60, 1))]);
    ok('22 six-inch or new construction by the own crew: no price', [K6, NEW].every((id) => quick(id, { who: 'own', ft: 150, stories: 1 }).p.rows.some((x) => x.unset)));
    QP.useSubPlus(() => null);
    ok('22 with the switch off a partial run asks what it asked', JSON.stringify(QP.questionsFor(PART, off2.JobTemplates.get(PART))) === JSON.stringify(QP.questionsFor(PART, off2.JobTemplates.get(PART), {})) && !QP.questionsFor(PART, off2.JobTemplates.get(PART)).some((q) => q.k === 'who'));
  }

  // ── the private price list ────────────────────────────────────────────────
  w._userClaims = { role: 'company_admin' };
  w.NBDCatalogCosts.GUTTER_LINES = C.GUTTER_LINES;
  w.NBDCatalogCosts.gutterSubPlus = () => ({ sell: { gutter5Lf: 11 }, cost: { gutter5Lf: 4, soffitLaborLf: 4 }, rules: {}, targets: { netPct: 40, leadPct: 15, overheadPct: 5 }, notes: { source: '<b>ZZ</b>' } });
  vm.runInNewContext(read('gutter-sub-plus-settings.js'), { window: w, document: w.document });
  const SET = w.NBDGutterSubPlusSettings;
  ok('11 the lowest price keeps the profit asked for, in whole dollars', SET.floorFor(4, { netPct: 40, leadPct: 15, overheadPct: 5 }) === 10 && SET.floorFor(4, { netPct: 40 }) === null && SET.floorFor(4, { netPct: 60, leadPct: 30, overheadPct: 20 }) === null);
  const html = SET.bodyHtml();
  ok('the owner sees every line, twice: what is charged and what is paid', C.GUTTER_LINES.every((l) => html.includes('data-gsp="sell|' + l[0] + '"') && html.includes('data-gsp="cost|' + l[0] + '"')) && /Lowest price for your profit: \$10/.test(html) && !/<b>ZZ/.test(html));
  ok('11 wrap and soffit labor say the material is on top', /per foot, plus your own material/.test(html));
  ok('no inline handlers in it', !/\son[a-z]+=/.test(html));
  w._userClaims = { role: 'sales_rep', companyId: 'other' };
  ok('a rep sees no figure on it', !/data-gsp=/.test(SET.bodyHtml()) && !/\$/.test(SET.bodyHtml()));

  // ── no figure of the company's in the public files ───────────────────────
  const files = ['gutter-sub-plus.js', 'gutter-sub-plus-settings.js'].map(read).join('\n').replace('prorated: 100% through year 10', 'prorated through year 10');
  ok('14 no price or rate in the files', !/\$\s?[1-9]|(sell|cost|price|rate)\w*['"]?\s*[:=]\s*\d*[1-9]/i.test(files), (files.match(/\$\s?[1-9].{0,30}|(sell|cost|price|rate)\w*['"]?\s*[:=]\s*\d*[1-9].{0,20}/i) || [])[0]);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
