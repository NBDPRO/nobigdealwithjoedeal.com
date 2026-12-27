/**
 * tests/quick-proposal-2026-12-26.test.js — Quick Proposal (J-075).
 *
 * The picker finds job templates by plain words, the answers size them, and
 * the job template's own paper travels on the quick quote so the phone screen
 * and the emailed PDF are one document. Pins: every id and words swap still
 * fits its template, what common sentences tick, the sizes, the paper (money
 * foots, falls back when it does not, both views), and the ship-dark wiring.
 *
 * Money here is made up; no real rate belongs in this public repo.
 * Zero deps. Run: node tests/quick-proposal-2026-12-26.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

const L = require(path.join(ROOT, 'docs/pro/js/quick-proposal-logic.js'));
const QQ = require(path.join(ROOT, 'functions/quick-quote-logic.js'));

// The starter templates, as the browser loads them.
const sb = { console }; sb.window = sb; sb.globalThis = sb;
vm.createContext(sb);
vm.runInContext(read('docs/pro/js/job-templates-data.js'), sb);
const all = [];
Object.keys(sb).forEach((k) => { const v = sb[k]; (Array.isArray(v) ? v : v && Array.isArray(v.templates) ? v.templates : []).forEach((t) => { if (t && /^jt_/.test(t.id || '')) all.push(t); }); });
const byId = Object.fromEntries(all.map((t) => [t.id, t]));
const template = (id) => byId[id];

console.log('QUICK PROPOSAL — the picker');
ok('the starter templates loaded', all.length > 50, all.length);
ok('every job in the picker is a template', L.JOBS.every((j) => j.id === L.ROOF || byId[j.id]), L.JOBS.filter((j) => j.id !== L.ROOF && !byId[j.id]).map((j) => j.id));
ok('every filter button lists known jobs', L.FILTERS.every((f) => f[1].every((id) => id === L.ROOF || byId[id])));
ok('every words swap is found in its template', L.JOBS.every((j) => j.swap.every((s) => (byId[j.id].description || '').includes(s[0]))),
  L.JOBS.filter((j) => j.swap.some((s) => !(byId[j.id].description || '').includes(s[0]))).map((j) => j.id));
ok('every sized line exists in its template', L.JOBS.every((j) => j.q.every((q) => !q.scale || q.scale.every((i) => (byId[j.id].items || [])[i]))));

const ticks = (s) => L.match(s).ticked.slice().sort().join();
[
  ['Two pipe boots are cracked and the gutters are sagging', 'jt_gr_hanger_resecure,jt_rr_pipe_boot_1'],
  ['pipe boot leak', 'jt_rr_pipe_boot_1'],
  ['needs a new roof', 'new_roof'],
  ['new roof and new gutters with guards', 'jt_gi_k5_seamless_full,new_roof'],
  ['new siding on two sides', 'jt_ex_siding_replace_elevation'],
  ['they want siding on the whole house', 'jt_ex_siding_whole_house'],
  ['LP SmartSide', 'jt_ex_siding_lp_smartside'],
  ['take down the gutters', 'jt_gr_tearoff_only'],
  ['new rubber roof', 'jt_sp_epdm_flat_full'],
  ['the rubber roof is leaking', 'jt_rr_lowslope_patch'],
  ['patch the ceiling', 'jt_in_drywall_leak'],
  ['a few shingles blew off', 'jt_rr_shingle_5'],
  ['tree limb came down', 'jt_se_tree_impact'],
  ['', ''], ['zzz qqq', ''],
].forEach(([s, want]) => ok('"' + s + '" ticks ' + (want || 'nothing'), ticks(s) === want, ticks(s)));
ok('a roof repair never adds a whole roof', !L.match('the roof has a cracked pipe boot').ticked.includes(L.ROOF));
const h = L.heard('two pipe boots and a 24 square steep roof, new roof class 4', ['jt_rr_pipe_boot_1', L.ROOF]);
ok('counts and sizes are heard in the sentence', h.jt_rr_pipe_boot_1.n === 2 && h[L.ROOF].sq === 24 && h[L.ROOF].steep === 1 && h[L.ROOF].pkg === 'best', h);
ok('insurance and financing are heard', L.payHeard('insurance is paying') === 'insurance' && L.payHeard('they want to finance it') === 'finance' && L.payHeard('cash') === '');
ok('a roof with no size cannot be priced yet', L.openQuestions(L.ROOF, {}).map((q) => q.k).join() === 'sq');

console.log('QUICK PROPOSAL — sizes');
const pick = (on, answers) => L.selection({ on, answers: answers || {}, template, gutterPerFoot: 10 });
let s = pick(['jt_rr_pipe_boot_1'], { jt_rr_pipe_boot_1: { n: 2 } });
ok('two boots: boot, shingles and labor double, the visit does not', JSON.stringify(s.picks[0].qty) === '{"1":2,"2":0.2,"3":1}', s.picks[0].qty);
ok('two boots: the words say two, the name drops (Single)', /around two of your roof/.test(s.words.jt_rr_pipe_boot_1.text) && s.words.jt_rr_pipe_boot_1.name === 'Pipe Boot Replacement', s.words);
s = pick(['jt_rr_pipe_boot_1']);
ok('one boot keeps the template quantities and words', !Object.keys(s.picks[0].qty).length && !/\d/.test(s.words.jt_rr_pipe_boot_1.text || ''), s);
s = pick([L.ROOF], { [L.ROOF]: { pkg: 'better', sq: 24, brand: 'tamko' } });
ok('a roof carries its size, package and brand', s.measurements.rawSqft === 2400 && s.tier === 'better' && s.brand === 'tamko' && s.picks[0].id === 'jt_fr_asphalt_better', s);
ok('a picked size is marked estimated, a typed one is not', s.estimated === true && pick([L.ROOF], { [L.ROOF]: { sq: 24, typed: true } }).estimated === false);
const std = pick([L.ROOF], { [L.ROOF]: { pkg: 'good', sq: 20 } }).words.jt_fr_asphalt_good;
ok('Standard never says it is the lowest price (Economy is)', std.text.length > 40 && !/budget/.test(std.text) && /budget/.test(byId.jt_fr_asphalt_good.description), std);
// Joe, 2026-12-27: the roof proposal says the roof size its price rests on.
const sizeOf = (on, answers) => { const x = pick(on, answers).words; return Object.keys(x).map((k) => x[k].size).filter(Boolean); };
ok('a roof carries the size it is priced at, a guess marked as one', JSON.stringify([sizeOf([L.ROOF], { [L.ROOF]: { sq: 22 } }), sizeOf([L.ROOF], { [L.ROOF]: { sq: 24, typed: true } }), sizeOf(['jt_sp_epdm_flat_full'], { jt_sp_epdm_flat_full: { sq: 10 } })])
  === '[[{"sq":22,"guess":true}],[{"sq":24,"guess":false}],[{"sq":10,"guess":true}]]');
ok('siding, gutters and repairs carry no roof size', !sizeOf(['jt_ex_siding_whole_house', 'jt_gi_k5_seamless_full', 'jt_rr_patch_1sq'], { jt_ex_siding_whole_house: { sq: 24 }, jt_gi_k5_seamless_full: { ft: 150 }, jt_rr_patch_1sq: { sq: 2 } }).length);
ok('Economy and Beyond name no brand', !pick([L.ROOF], { [L.ROOF]: { pkg: 'economy', sq: 20 } }).brand && !pick([L.ROOF], { [L.ROOF]: { pkg: 'beyond', sq: 20 } }).brand);
s = pick(['jt_gi_k5_seamless_full'], { jt_gi_k5_seamless_full: { ft: 200, typed: true } });
ok('new gutters use the company per-foot price', JSON.stringify(s.picks[0].flat) === '{"1":10}', s.picks[0]);
ok('a repair-only pick is a repair', L.workOf([byId.jt_rr_pipe_boot_1]).repairOnly === true && L.workOf([byId.jt_fr_asphalt_better]).workType === 'full_replacement');

console.log('QUICK PROPOSAL — the paper: jobs and one total');
const row = (o) => Object.assign({ qty: 1, unit: 'JOB', included: false, laborFor: '' }, o);
const paper = () => ({ totalCents: 97500, tier: '', warranty: 'Written workmanship warranty.', scopes: [
  { id: 'a', name: 'Pipe Boot Replacement (Single)', text: 'We replace the boot.' }, { id: 'b', name: 'Gutter Hanger Re-secure', text: 'We re-secure the gutter.' }],
  rows: [row({ name: 'Mobilization / Setup', cents: 31300 }), row({ name: 'Detail Work', cents: 20700, laborFor: 'a' }), row({ name: 'Detail Work', cents: 35900, laborFor: 'b' }),
    row({ name: 'Ridge cap', cents: 0, included: true })] });
const alone = { a: 72500, b: 55000 };
const lead = { name: 'Test Customer', address: '1 Sample St, Cincinnati, OH 45202', email: 'test@example.com' };
const nbd = { lead, brand: QQ.brandFor(QQ.NBD_OWNER_UID, null), company: QQ.companyFor(QQ.NBD_OWNER_UID, null), number: 'Q1' };
const model = (q) => QQ.buildModel(Object.assign({ lines: q.lines, intro: q.intro, paper: q.paper }, nbd));
const quote = (p, est, al) => L.quoteFrom(p || paper(), {}, QQ, est === true, al || alone);
const q = quote(), html = QQ.renderHtml(model(q)), mail = QQ.buildEmail(model(q));
const sum = (a) => a.reduce((t, l) => t + l.cents, 0);
ok('one line per job, by its plain name', q.lines.map((l) => l.text).join('|') === 'Pipe Boot Replacement|Gutter Hanger Re-secure', q.lines);
ok('the job prices add up to the total, one trip charge spread over both', sum(q.lines) === 97500 && q.lines.every((l) => l.cents % 2500 === 0 && l.cents > 0), q.lines);
ok('jobs that cost the same together as apart keep their own prices', L.splitTotal(127500, [72500, 55000]).join() === '72500,55000');
let splits = 0;
for (let i = 0; i < 4000; i++) {
  const al = Array.from({ length: 1 + (i % 4) }, (_, k) => 2500 * (4 + ((i * 7 + k * 31) % 900))), all1 = al.reduce((x, y) => x + y, 0);
  const total = Math.max(2500 * al.length, Math.round(all1 * (0.55 + (i % 40) / 100)) + (i % 3 ? 0 : i % 97));
  const out = L.splitTotal(total, al);
  if (out.reduce((x, y) => x + y, 0) !== total || !out.every((c) => Number.isInteger(c) && c >= 0)) splits++;
}
ok('any split adds up to the cent, never negative', splits === 0, splits);
ok('the paper: Project Proposal, each job with words and price, one total', /Project Proposal/.test(html) && /We replace the boot/.test(html) && /We re-secure the gutter/.test(html) && q.lines.every((l) => html.includes(QQ.fmtCents(l.cents))) && /<span>Total<\/span><span>\$975\.00/.test(html));
const inside = /Detail Work|Mobilization|labor|Unit Price|Qty|Included|\$313|\$207|\$359/i;
ok('no setup, labor, quantity or unit price on the paper or in the email', !inside.test(html) && !inside.test(mail.text + mail.html), (html + mail.text).match(inside));
ok('the company keeps every line, labor named for its job, footing to the total', /Pipe Boot Replacement labor/.test(JSON.stringify(q.breakdown)) && /Gutter Hanger Re-secure labor/.test(JSON.stringify(q.breakdown)) && !/Detail Work/.test(JSON.stringify(q.breakdown)) && sum(q.breakdown) === 97500, q.breakdown);
const rec = QQ.toEstimateRecord(model(q), { paper: q.paper, breakdown: q.breakdown });
ok('the breakdown is saved on the estimate and never reaches what the customer gets', rec.quickQuote.breakdown.length === 5 && !inside.test(QQ.renderHtml(QQ.buildModel(Object.assign(QQ.inputFromRecord(rec), nbd)))));
ok('the server draws the same page from the saved record', QQ.renderHtml(QQ.buildModel(Object.assign(QQ.inputFromRecord(rec), nbd))) === html);
ok('a later save from the Quick Quote editor keeps the paper and the breakdown', !Object.keys(QQ.updatePatch(QQ.toEstimateRecord(model(q), {}), '')).some((k) => /paper|breakdown/.test(k)));
const edited = JSON.parse(JSON.stringify(q)); edited.lines[0].cents += 100;
ok('a changed price drops the paper for the plain layout', model(edited).paper === null && !/Project Proposal/.test(QQ.renderHtml(model(edited))));
const roof = { totalCents: 1500000, tier: 'Preferred', warranty: '', scopes: [{ id: 'jt_fr_asphalt_better', name: 'Roof', text: 'New roof.' }],
  rows: [row({ name: 'Preferred roof system (25.3 SQ)', cents: 1500000 }), row({ name: 'GAF Timberline HDZ', cents: 0, included: true })] };
ok('a roof says which shingle goes on', /Shingle: GAF Timberline HDZ\./.test(QQ.renderHtml(model(quote(roof)))));
const sized = (sq, guess) => QQ.renderHtml(model(L.quoteFrom(roof, { jt_fr_asphalt_better: { size: { sq, guess } } }, QQ, guess, alone)));
ok('a roof says the size its price is based on, "about" only for a guess', /Roof size this price is based on: about 22 squares \(2,200 square feet\)\./.test(sized(22, true)) && /based on: 24\.5 squares \(2,450 square feet\)\./.test(sized(24.5, false)) && !/Roof size/.test(html));
const low = paper(); low.belowFloor = true; low.floorNote = 'This job is under your 50% margin floor.';
ok('the margin floor never reaches the paper, the email or the saved quote', !/margin floor|belowFloor|floorNote/i.test([QQ.renderHtml(model(quote(low))), JSON.stringify(quote(low)), JSON.stringify(QQ.toEstimateRecord(model(quote(low)), quote(low))), QQ.buildEmail(model(quote(low))).text].join()));
const unset = paper(); unset.rows[1].unset = true;
ok('a line with no price stops the quote', quote(unset) === null);
ok('a job with no price of its own stops the quote', quote(paper(), false, { a: 72500 }) === null);
ok('a guessed size says so, a known one does not', /We measure before we order/.test(QQ.renderHtml(model(quote(paper(), true)))) && !/We measure before/.test(html));
ok('a guessed size says what happens to the price', /send you a revised price, and we will order materials only after you approve/.test(QQ.renderHtml(model(quote(paper(), true)))));
ok('the final-contract sentence sits under the acceptance box, above the signatures', /I accept the work above[\s\S]*sign the final contract\.[\s\S]*Customer signature/.test(html));
const gaf = Object.assign({}, roof, { warranty: 'Written workmanship warranty. GAF System Plus warranty included \u2014 GAF\'s manufacturer warranty.' });
ok('GAF System Plus reads "when the job meets GAF\'s requirements", once', (quote(gaf).paper.warranty.match(/when the job meets GAF's requirements/g) || []).length === 1);
const kyT = model(q).totals;
ok('a Kentucky insurance proposal gets no payment link', ['deposit', 'base', 'withOption'].every((c) => !QQ.paymentLinkPlan(kyT, {}, c, true).ok) && QQ.paymentLinkPlan(kyT, {}, 'base', false).ok);
ok('no job name says Good, Better or Best', L.JOBS.every((j) => !/\b(good|better|best)\b/i.test(j.name || j.label || '')) && !/Good Tier|Better Tier|Best Tier/.test(JSON.stringify(pick([L.ROOF], { [L.ROOF]: { pkg: 'economy', sq: 20 } }).words)), pick([L.ROOF], { [L.ROOF]: { pkg: 'economy', sq: 20 } }).words);
const nasty = paper(); nasty.scopes[0].name = '<img src=x onerror=alert(1)>'; nasty.scopes[1].text = '<b>x</b>';
ok('template words are escaped', !/<img src=x|<b>x<\/b>/.test(QQ.renderHtml(model(quote(nasty)))));
const bad = paper(); bad.scopes[0].text = 'We handle your insurance claim.';
ok('the customer wording check reads the paper too', QQ.scanForbidden(QQ.customerText(model(quote(bad)))).length > 0);
ok('another company never gets NBD\'s logo', !/nobigdeal/i.test(JSON.stringify(QQ.brandFor('other-tenant', { brand: {} }))), QQ.brandFor('other-tenant', { brand: {} }));

// Since 2026-12-26 a template line can follow a measurement (item.follows). The
// real build screen code: the picker's own size must still reach the price.
console.log('QUICK PROPOSAL — the size picked is the size priced');
{
  const w = require('./lib/estimate-world')(true);
  const qtyOf = (on, answers, name) => {
    const p = w.JobTemplatesUI.quickPaper(Object.assign({ jobMode: 'cash' }, L.selection({ on, answers, template: (id) => w.JobTemplates.get(id), gutterPerFoot: 0 })));
    const r = p && p.rows.filter((x) => name.test(x.name))[0];
    return r ? r.qty : null;
  };
  const ROOF = { new_roof: { pkg: 'better', brand: 'gaf', sq: 31 } }, G = 'jt_gr_guard_install_50lf', K = 'jt_gi_k5_seamless_full', M = 'jt_sp_modbit_lowslope';
  ok('100 feet of guard is priced as 100 feet', qtyOf([G], { [G]: { ft: 100 } }, /Gutter Guard/) === 100, qtyOf([G], { [G]: { ft: 100 } }, /Gutter Guard/));
  ok('…also beside a new roof, whose eaves it does not follow', qtyOf(['new_roof', G], Object.assign({ [G]: { ft: 50 } }, ROOF), /Gutter Guard/) === 50, qtyOf(['new_roof', G], Object.assign({ [G]: { ft: 50 } }, ROOF), /Gutter Guard/));
  const g1 = qtyOf([K], { [K]: { ft: 150 } }, /K-Style/), g2 = qtyOf([K], { [K]: { ft: 300 } }, /K-Style/);
  ok('300 feet of gutter is twice 150 feet', g1 > 0 && g2 === 2 * g1, [g1, g2]);
  const t1 = qtyOf([M], { [M]: { sq: 20 } }, /Tear off/), t2 = qtyOf([M], { [M]: { sq: 40 } }, /Tear off/);
  ok('a flat roof\'s tear-off grows with the roof', t1 > 0 && t2 === 2 * t1, [t1, t2]);
  const T = 'jt_gr_tearoff_only', V = 'jt_ex_siding_whole_house', P = 'jt_ex_siding_lp_smartside';
  ok('200 feet of old gutter comes down as 200 feet', qtyOf([T], { [T]: { ft: 200 } }, /haul away old gutters/i) === 200, qtyOf([T], { [T]: { ft: 200 } }, /haul away old gutters/i));
  ok('whole-house siding asks how much siding, not a roof size', [V, P].every((id) => L.openQuestions(id, {}, byId[id]).map((q) => q.label).join() === 'How much siding'));
  const v1 = qtyOf([V], { [V]: { sq: 24 } }, /siding panels/i), v2 = qtyOf([V], { [V]: { sq: 48 } }, /siding panels/i);
  ok('twice the siding is priced as twice the siding', v1 > 0 && v2 === 2 * v1, [v1, v2]);
  const flat = (stories, two) => L.selection({ on: [K], answers: { [K]: { ft: 150, stories } }, template: (id) => w.JobTemplates.get(id), gutterPerFoot: 10, gutterTwoStoryPerFoot: two }).picks[0].flat[1];
  ok('a two-story home uses the company\'s two-story gutter price, when it set one', flat(1, 15) === 10 && flat(2, 15) === 15 && flat(2, 0) === 10);
  // Joe, 2026-12-26: a permit is asked about, and charged only on a yes.
  const roofAt = (permit) => w.JobTemplatesUI.quickPaper(Object.assign({ jobMode: 'cash', permit }, L.selection({ on: [V], answers: { [V]: { sq: 24 } }, template: (id) => w.JobTemplates.get(id), gutterPerFoot: 0 })));
  const none = roofAt(null), no = roofAt(false), yes = roofAt(true);
  ok('a job with a permit line asks, and charges the permit only on a yes', none.permitAsk && no.permitAsk && yes.permitAsk && none.totalCents === no.totalCents && yes.totalCents > no.totalCents, [none.totalCents, no.totalCents, yes.totalCents]);
  ok('two whole houses are never one proposal; a garage beside a house is, at its own size', L.roofsOf(['new_roof', 'jt_fr_garage'], (id) => byId[id]).length === 2 && L.hold(['new_roof', 'jt_fr_garage'], (id) => byId[id], none, true) === '' && L.roofsOf(['new_roof', 'jt_rr_pipe_boot_1', K, 'jt_sp_epdm_flat_full'], (id) => byId[id]).length === 1);
  // Every package and every listed job, drawn the way the screen draws it. Elite and Beyond
  // used to stop here: their warranty line said "inspection" (2026-12-27).
  const drawn = (on, answers) => {
    const s1 = L.selection({ on, answers, template: (id) => w.JobTemplates.get(id), gutterPerFoot: 10 });
    const p = w.JobTemplatesUI.quickPaper(Object.assign({ jobMode: 'cash', permit: false }, s1));
    p.rows.forEach((r) => { r.unset = false; }); if (!(p.totalCents > 0)) p.totalCents = 100000; // no prices in this test world
    const m = model(L.quoteFrom(p, s1.words, QQ, true, Object.fromEntries(p.scopes.map((x) => [x.id, p.totalCents]))));
    return { words: QQ.scanForbidden(QQ.customerText(m)).map((x) => x.word), html: m.paper ? QQ.renderHtml(m) : '' };
  };
  const stopped = [];
  ['economy', 'good', 'better', 'best', 'beyond'].forEach((pkg) => ['gaf', 'tamko'].forEach((brand) => [1, 2].forEach((layers) => {
    const d = drawn([L.ROOF], { [L.ROOF]: { pkg, brand, layers, sq: 22 } });
    if (d.words.length || !/Roof size this price is based on: about 22 squares/.test(d.html)) stopped.push([pkg, brand, layers, d.words]);
  })));
  L.JOBS.filter((j) => j.id !== L.ROOF).forEach((j) => { const d = drawn([j.id], { [j.id]: { ft: 50, sq: 24, n: 1 } }); if (d.words.length || !d.html) stopped.push([j.id, d.words]); });
  ok('every roof package, each brand, and every listed job reaches the proposal; the roofs say their size', stopped.length === 0, stopped);
  ok('Elite keeps its yearly visit, called a Roof Check', /annual courtesy Roof Check included/.test(drawn([L.ROOF], { [L.ROOF]: { pkg: 'best', brand: 'gaf', sq: 22 } }).html));
  // Lincoln, J-075 (2026-12-27): the roof isn't measured yet, so TAMKO Shield is conditional, like System Plus.
  const shield = (pkg) => (drawn([L.ROOF], { [L.ROOF]: { pkg, brand: 'tamko', sq: 22 } }).html.replace(/&#0?39;/g, "'").match(/TAMKO Shield enhanced system warranty included[^\u2014]*/g) || []);
  ok('Preferred and Elite TAMKO say TAMKO Shield holds "when the job meets TAMKO\'s requirements", once each', ['better', 'best'].every((k) => shield(k).length === 1 && shield(k)[0].trim() === "TAMKO Shield enhanced system warranty included when the job meets TAMKO's requirements"), [shield('better'), shield('best')]);
  ok('a small repair never asks about a permit', w.JobTemplatesUI.quickPaper(Object.assign({ jobMode: 'cash' }, L.selection({ on: ['jt_rr_pipe_boot_1'], answers: {}, template: (id) => w.JobTemplates.get(id), gutterPerFoot: 0 }))).permitAsk === false);
  ok('an open permit question, or a second roof, holds the proposal', L.hold([V], (id) => byId[id], none, null) === 'permit' && L.hold([V], (id) => byId[id], none, false) === '' && L.hold([V], (id) => byId[id], none, true) === '' && L.hold(['new_roof', 'jt_fr_compact_home'], (id) => byId[id], none, true) === 'roofs');
}

console.log('QUICK PROPOSAL — the screen');
/** quick-proposal.js on a stand-in page: tap(action, value), html(selector), and what took the focus. */
function screen(role, floorNote) {
  const nodes = {}, on = {}, focused = [], boxes = [];
  const node = (sel) => (nodes[sel] = nodes[sel] || { innerHTML: '', hidden: false, scrollTop: 0, srcdoc: '', querySelector: (x) => node(sel + ' ' + x), focus() { focused.push(sel); }, addEventListener(t, f) { on[t] = f; }, setAttribute() {}, remove() {} });
  const root = node('root');
  root.querySelector = node;
  const body = { appendChild() {}, style: {} };
  const document = { body, createElement: () => root, querySelector: () => null, querySelectorAll: () => [] };
  const p = Object.assign(paper(), { totalCents: 72500, scopes: [{ id: 'jt_rr_pipe_boot_1', name: 'Pipe Boot', text: 'We replace the boot.' }], rows: [row({ name: 'Boot', cents: 72500 })], belowFloor: !!floorNote, floorNote, permitAsk: false });
  const win = { document, NBDQuickProposal: L, NBDQuickQuote: QQ, JobTemplates: { get: template, search: () => [] }, JobTemplatesUI: { quickPaper: () => p },
    ScriptLoader: { loadBundle: async () => {}, load: async () => {} }, addEventListener() {}, _leads: [], _user: { uid: 'u1' }, collection: () => ({}), doc: () => ({ id: 'e1' }),
    nbdConfirm: async (m) => { boxes.push(m); return true; }, NBDMarginFloor: { callerRole: () => role, canFinalizeUnder: (r) => r === 'owner' }, _saveLead: () => new Promise(() => {}) };
  new Function('window', 'document', 'location', 'MutationObserver', 'console', read('docs/pro/js/quick-proposal.js'))(win, document, { hostname: 'example.test' }, class { observe() {} }, { warn() {} });
  const later = () => new Promise((r) => setTimeout(r, 5));
  return { boxes, focused, html: (sel) => nodes[sel] ? nodes[sel].innerHTML + nodes[sel].srcdoc : '', open: async () => { win.openQuickProposal(); await later(); },
    tap: async (a, v) => { on.click({ target: { closest: () => ({ getAttribute: (k) => (k === 'data-qp' ? a : v) }) } }); await later(); },
    type: (k, v) => on.input({ target: { id: '', value: v, hasAttribute: (x) => x === 'data-qp-cust', getAttribute: () => k } }) };
}
async function screens() {
  const NOTE = 'This job is under your 50% margin floor.';
  const walk = async (role, note) => { const x = screen(role, note); await x.open(); await x.tap('pick', 'jt_rr_pipe_boot_1'); x.jobs = x.html('#qpFoot'); await x.tap('customer'); x.customer = x.html('#qpFoot'); x.type('name', 'Test Person'); await x.tap('show'); return x; };
  const x = await walk('owner', NOTE);
  ok('under the floor: one quiet line under the jobs, and no box to answer', x.jobs.includes(NOTE) && x.boxes.length === 0, [x.jobs, x.boxes]);
  ok('the proposal shows, and the floor is nowhere on that side', /Project Proposal/.test(x.html('#qpPaper')) && !(x.html('#qpPaper') + x.html('#qpFoot') + x.customer).includes('margin floor'), x.html('#qpFoot'));
  ok('the name box takes the typing as the customer step opens', x.focused[x.focused.length - 1] === '#qp_name', x.focused);
  const rep = await walk('sales_rep', NOTE);
  ok('someone who may not go under the floor is still refused', /under your company&#39;s floor/.test(rep.html('#qpFoot')) && !rep.html('#qpPaper'), rep.html('#qpFoot'));
  ok('a price over the floor says nothing', !/floor/.test((await walk('owner', '')).jobs));
  const kit = require('./lib/src-kit');
  const desc = kit.cssRule(read('docs/pro/css/quick-proposal.css'), '.qp-desc');
  ok('a job\'s words are never cut short', !!desc && !desc.overflow && !Object.keys(desc).some((k) => /clamp/.test(k)), desc);
}

console.log('QUICK PROPOSAL — ships off');
const dark = read('docs/pro/js/dark-features.js'), dash = read('docs/pro/dashboard.html');
ok('loaded only by the dark-features switch', /quickProposal/.test(dark) && /quick-proposal\.js/.test(dark) && !/quick-proposal/.test(dash));
ok('the screen checks the switch and the viewer role before drawing its button', /NBDFlags\.enabled\(FLAG\)/.test(read('docs/pro/js/quick-proposal.js')) && /isViewer\(\)/.test(read('docs/pro/js/quick-proposal.js')));

screens().catch((e) => ok('the screen ran', false, e && e.stack)).then(() => {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
});
