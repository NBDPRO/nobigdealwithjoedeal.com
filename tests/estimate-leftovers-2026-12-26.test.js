/**
 * tests/estimate-leftovers-2026-12-26.test.js — J-074, the five leftovers from a
 * live test of the estimate builder. Every name, price and job is made up.
 *
 *   1. Two-story downspouts: the template told the rep to add a charge that adds
 *      $0 to a gutter job. Now a line of its own that needs the company's price.
 *   2. "Option 1 or Option 2": every option on the quote with the total it makes,
 *      only the picked one in this total.
 *   3. The discount box says to change the package, not the price.
 *   4. What a flat-price line costs, so the low-margin warning works. On no paper.
 *   5. A homeowner never reads "insurance adjuster" when we ask to book a visit.
 *   6. A repair, service, financed or warranty customer opens on Cash, so the
 *      quote never asks them for an insurance deductible.
 *
 * Needs functions/ deps (handlebars) for the server PDF.
 * Run: node tests/estimate-leftovers-2026-12-26.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const t = K.suite('Options, line costs, two-story downspouts and plain booking words (J-074)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

function builder() {
  const W = world(true);
  const byId = {};
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  const V2 = W.EstimateV2UI;
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  const est = () => V2._test.effectiveEstimate();
  return { W, V2, byId, st: () => V2.getState(), est, save: () => copy(V2._test.buildSavePayload(est(), V2.getState())) };
}
// Reopened from the list, by its id, in a builder that knew nothing of it.
function reopen(b, doc) { b.W._estimates = [copy(doc)]; ok('control: ' + doc.id + ' reopens', b.V2._test.rehydrateFromSaved(doc.id) !== false && b.st().passThru.length > 0); }
const cents = (n) => Math.round(Number(n) * 100);
const A = 'Re-hang the back gutter', B = 'New 6-inch gutter across the back', C = 'New gutter with guards';
const META = { customer: { name: 'Pat Sample', address: '100 Example St' }, estimate: { number: 'T-1' } };

// ── 2. options ─────────────────────────────────────────────────────────────
let optDoc;
{
  const b = builder(), V2 = b.V2;
  V2.addCustomLine({ desc: 'Seal the wall joint', amount: '200' });
  V2.addCustomLine({ desc: A, amount: '400', pick: true });
  ok('a lone option reads like any other line', b.est().lines[1].name === A && !b.est().quoteOptions && cents(b.est().total) === 60000, b.est().lines.map((l) => l.name));
  V2.addCustomLine({ desc: B, amount: '900', pick: true });
  V2.addCustomLine({ desc: C, amount: '1350.50', pick: true });
  let e = b.est();
  ok('only the picked option is in the total', cents(e.total) === 60000 && e.lines.length === 2, [e.total, e.lines.length]);
  ok('the picked line says which option it is', e.lines[1].name === 'Option 1: ' + A, e.lines[1].name);
  ok('each option carries the whole total it makes', JSON.stringify((e.quoteOptions || []).map((o) => [o.n, o.name, o.picked, o.totalCents, o.diffCents]))
    === JSON.stringify([[1, A, true, 60000, 0], [2, B, false, 110000, 50000], [3, C, false, 155050, 95050]]), e.quoteOptions);
  ok('an option is not an add-on: no "total with options" sum', e.totalWithOptions == null && !e.optionalLines, [e.totalWithOptions, e.optionalLines]);

  V2.addCustomLine({ desc: 'Haul away', amount: '75', optional: true });
  e = b.est();
  ok('an optional add-on beside them still adds on its own', cents(e.totalWithOptions) === 67500 && e.quoteOptions.length === 3, e.totalWithOptions);

  // Pick another: the promise made on the paper is the total you get.
  const promised = e.quoteOptions[2].totalCents;
  ok('picking Option 3 puts it in the total', V2.pickOption(b.st().optionalLines.find((o) => o.desc === C).code) === true && cents(b.est().total) === promised, [b.est().total, promised]);
  e = b.est();
  ok('…and the numbers on the options do not move', e.lines[1].name === 'Option 3: ' + C && e.quoteOptions.map((o) => o.name).join() === [A, B, C].join() && e.quoteOptions[0].totalCents === 60000, e.quoteOptions);

  // With sales tax on: the total quoted for an option is still the one you get, to the cent.
  Object.assign(b.st(), { noSalesTax: false, county: 'hamilton-oh' });
  const taxed = b.est();
  const each = taxed.quoteOptions.map((o) => o.totalCents);
  const got = each.map((_, i) => {
    const all = b.st().optionalLines.concat(b.st().passThru).filter((p) => p.option).sort((x, y) => x.option - y.option);
    V2.pickOption(all[i].code);
    return cents(b.est().total);
  });
  ok('taxed: each option\'s total is exactly what picking it charges', taxed.tax > 0 && JSON.stringify(each) === JSON.stringify(got), [each, got]);
  b.st().noSalesTax = true;
  V2.pickOption(b.st().optionalLines.find((o) => o.desc === A).code);

  // Save, reopen, save.
  optDoc = Object.assign({ id: 'e1' }, b.save());
  ok('saved: the total is the picked option\'s, and the rest ride along', cents(optDoc.grandTotal) === 60000 && optDoc.quoteOptions.length === 3 && optDoc.rows.length === 2 && optDoc.rows[1].desc === 'Option 1: ' + A, optDoc.quoteOptions);
  reopen(b, optDoc);
  ok('reopened: the rep\'s own words come back, without the number twice', b.st().passThru[1].desc === A && b.est().lines[1].name === 'Option 1: ' + A, b.st().passThru[1]);
  const again = b.save();
  ok('saved again: the same total, rows and options', cents(again.grandTotal) === 60000 && JSON.stringify([again.quoteOptions, again.optionPicked, again.optionalLines]) === JSON.stringify([optDoc.quoteOptions, optDoc.optionPicked, optDoc.optionalLines]) && again.rows[1].desc === optDoc.rows[1].desc, again.optionPicked);

  // Removing them.
  V2.removeFromScope(b.st().passThru.find((p) => p.option).code);
  ok('removing the picked option puts the next one in its place', cents(b.est().total) === 110000 && b.est().quoteOptions.length === 2 && b.est().lines[1].name === 'Option 1: ' + B, b.est().lines.map((l) => l.name));
  V2.removeOptionalLine(b.st().optionalLines.find((o) => o.option).code);
  const p = b.save();
  ok('one left: a plain line again, and the saved options are cleared', b.est().lines[1].name === B && p.quoteOptions === null && p.rows[1].desc === B, [p.quoteOptions, p.rows[1].desc]);
}
{
  // A catalog job on its minimum charge, rounded to $25: an option moves the total by its own difference.
  const b = builder(), V2 = b.V2;
  V2.loadPreset('small-repair');
  const bare = cents(b.est().total);
  V2.addCustomLine({ desc: A, amount: '400', pick: true });
  V2.addCustomLine({ desc: B, amount: '910.10', pick: true });
  const e = b.est(), two = e.quoteOptions[1].totalCents;
  V2.pickOption(b.st().optionalLines[0].code);
  ok('on a catalog job too, the quoted total is what picking it charges', cents(b.est().total) === two && two > cents(e.total) && cents(e.total) > bare, [two, b.est().total]);
  const none = builder();
  none.V2.loadPreset('small-repair');
  const q = none.save();
  ok('a job with no options and no costs saves its total as before', cents(q.grandTotal) === bare && q.quoteOptions === null && q.optionPicked === null && q.lineCosts.length === 0, [q.grandTotal, bare / 100]);
}

// ── 2. the papers ──────────────────────────────────────────────────────────
{
  const b = builder(), EF = b.W.EstimateFinalization;
  reopen(b, optDoc);
  const est = b.est();
  const SAYS = /priced with Option 1\. If you want another option, tell us before you sign/;
  const html = EF.formatSingleQuote(est, META).html;
  ok('on-screen quote: every option with its total', /Your Options/.test(html) && [A, B, C].every((n, i) => html.indexOf('Option ' + (i + 1) + ': ' + n) !== -1) && /Total \$1,100</.test(html) && /Total \$1,550\.50/.test(html) && SAYS.test(html));
  const cards = EF.optionRows(est, true).rows.map((r) => r.value);
  ok('beside package cards it says the difference, not a total', cards.join('|') === 'In this estimate|$500 more|$950.50 more', cards);
  ok('a quote with nothing to choose prints no options block', !/Your Options/.test(EF.formatSingleQuote(Object.assign({}, est, { quoteOptions: null }), META).html));
  ok('the itemized insurance copy lists none', !/Your Options/.test(EF.formatInsuranceScope(est, META).html));

  let H = null;
  try {
    H = require(path.join(ROOT, 'functions/node_modules/handlebars'));
    const R = require(path.join(ROOT, 'functions/render-pdf.js'));
    R._registerPartialsOnce(); R._registerHelpersOnce();
  } catch (e) { H = null; }
  ok('functions/ deps are here (handlebars, render-pdf.js)', !!H);
  if (H) {
    const make = H.compile(K.read('functions/print/templates/estimate.hbs'));
    const page = (format, e) => K.parseTags('<div id="pdf">' + make(Object.assign({}, b.V2._test.buildEstimatePayload(format, e, META), { company: { isNbd: false, footerName: 'Test Roofing Co', name: 'Test Roofing Co', seal: 'TRC', affiliates: [] } })) + '</div>').$('#pdf').text.replace(/\s+/g, ' ');
    const has = (text, re) => re.test(text);
    const words = page('single-quote', est);
    ok('downloaded PDF: the same options, totals and sentence', [A, B, C].every((n, i) => words.indexOf('Option ' + (i + 1) + ': ' + n) !== -1) && has(words, /Total \$1,550\.50/) && has(words, SAYS), words.slice(0, 600));
    ok('…and nothing of it on a quote with no options, or on the itemized copy', !has(page('single-quote', Object.assign({}, est, { quoteOptions: null })), /Your Options/) && !has(page('insurance-scope', est), /Your Options/));
  }

  const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));
  const CR = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
  const draw = (doc) => {
    const j = new jsPDF('p', 'mm', 'letter');
    PDF.draw(j, doc, { lead: { firstName: 'Pat', lastName: 'Sample' }, brand: { legalName: 'No Big Deal Home Solutions' }, rows: CR });
    return [...Buffer.from(j.output('arraybuffer')).toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1')).join(' ').replace(/\s+/g, ' ');
  };
  const words = draw(optDoc);
  ok('the customer page\'s PDF: the same options and totals', [A, B, C].every((n, i) => words.indexOf('Option ' + (i + 1) + ': ' + n) !== -1) && /Total \$1,100\.00/.test(words) && SAYS.test(words) && /Total: \$600\.00/.test(words), words);
  ok('…and none on an estimate without options', !/Your Options/.test(draw(Object.assign({}, optDoc, { quoteOptions: null }))));
}

// ── 4. what a flat line costs ──────────────────────────────────────────────
{
  const b = builder(), V2 = b.V2, W = b.W;
  W._companyProfile = { pricing: { marginFloor: { on: true, floorPct: 40, targetPct: 50 } } };
  new Function('window', K.read('docs/pro/js/margin-floor.js'))(W);
  const MF = W.NBDMarginFloor;
  ok('control: the margin check is loaded', !!(MF && MF.view));
  V2.addCustomLine({ desc: 'Replace the rake board', amount: '1000' });
  ok('no cost typed: the margin is unknown, never a guess', MF.view(b.est()).known === false);
  V2.addCustomLine({ desc: 'Paint it', amount: '500', cost: '$450.00' });
  ok('one line still blank: still unknown', MF.view(b.est()).known === false);
  const T = V2._test, total = cents(b.est().total);
  ok('a bad cost is refused, a good one is kept', T.applyLineCost(b.st().passThru[0].code, 'abc') === false && T.applyLineCost(b.st().passThru[0].code, '650') === true && b.st().passThru[0].cost === 650, b.st().passThru[0]);
  let v = MF.view(b.est());
  ok('every line costed: $1,500 sold at $1,100 cost is 26.7%', v.known && Math.abs(v.marginPct - 26.6667) < 0.01, v.marginPct);
  ok('…and the low-margin warning now fires', v.state === 'under', v.state);
  ok('a cost never moves the price', cents(b.est().total) === total);

  const doc = Object.assign({ id: 'e2' }, b.save());
  ok('saved apart from the lines a paper prints', doc.lineCosts.length === 2 && !/650|450/.test(JSON.stringify(doc.rows)), [doc.lineCosts, doc.rows]);
  reopen(b, doc);
  v = MF.view(b.est());
  ok('reopened: the costs and the margin are still there', v.known && Math.abs(v.marginPct - 26.6667) < 0.01, v.marginPct);

  // No customer paper, payload or share view may carry it.
  const est = b.est(), payload = JSON.stringify(V2._test.buildEstimatePayload('single-quote', est, META));
  ok('no cost in the quote, the PDF payload or the estimate\'s lines', !/650|450/.test(W.EstimateFinalization.formatRetailQuote(est, META).html.replace(/<style>[\s\S]*?<\/style>/g, '')) && !/650|450|lineCosts/.test(payload) && !/650|450/.test(JSON.stringify(est.lines)), payload.slice(0, 200));
  const readers = [];
  const fs = require('fs');
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).forEach((f) => {
    if (f.name === 'node_modules') return;
    if (f.isDirectory()) return walk(dir + '/' + f.name);
    if (/\.(js|html|hbs)$/.test(f.name) && /\blineCosts\b/.test(K.read(dir + '/' + f.name))) readers.push(dir + '/' + f.name);
  });
  walk('docs/pro'); walk('functions');
  ok('only the builder reads or writes it', readers.join() === 'docs/pro/js/estimate-v2-ui.js', readers);

  // A mixed job: the flat line used to count at its full price, as if it made nothing.
  const m = builder(); m.V2.loadPreset('small-repair');
  m.V2.addCustomLine({ desc: 'Fix the gate', amount: '800' });
  const face = m.est().passThroughCost;
  m.V2._test.applyLineCost(m.st().passThru.find((p) => p.source === 'custom').code, '300');
  ok('on a catalog job the line counts at its cost once you give one', face === 800 && m.est().passThroughCost === 300, [face, m.est().passThroughCost]);
  const saved = Object.assign({ id: 'e3' }, m.save());
  reopen(m, saved);
  m.V2._test.applyLineCost(m.st().passThru.find((p) => p.source === 'custom').code, '350');
  ok('typed on a reopened estimate: the margin sees it and the saved total stays', m.est().passThroughCost === 350 && cents(m.est().total) === cents(saved.grandTotal) && m.save().lineCosts[0].cost === 350, [m.est().passThroughCost, m.est().total, saved.grandTotal]);
}

// ── 1. the two-story downspout ─────────────────────────────────────────────
{
  const W = world(true), JT = W.JobTemplates, ID = 'jt_gr_downspout_replace_2ea';
  const dsp = JT.get(ID), at = dsp.items.length - 1, line = dsp.items[at];
  ok('the template has its own 2-story line, with no price of ours on it', line.adder === true && /2-story/i.test(line.custom.name) && line.custom.fixedRetail == null && line.custom.qty === 0, line);
  ok('its note no longer tells the rep to rely on the roof-square charge', !/add LAB ADR-2S\./.test(dsp.scopeNotes) && /2-story height line/.test(dsp.scopeNotes));
  // The elbow kit has no company price here either, so give it one: this is about the 2-story line.
  const kit = dsp.items.findIndex((i) => i.custom && /elbow/i.test(i.custom.name));
  const res = (ch) => JT.resolveSelection([{ templateId: ID, itemChoices: Object.assign({ [kit]: { unitPriceOverride: 10 } }, ch) }], { jobMode: 'cash', taxOn: false });
  ok('left at 0 it is not on the estimate', !res().lines.some((l) => /2-story/i.test(l.name)));
  const on = res({ [at]: { qty: 40 } }).lines.find((l) => /2-story/i.test(l.name));
  ok('on, with no company price: it says so instead of adding $0', !!on && JT.isUnpriced(on) === true, on);
  const priced = res({ [at]: { qty: 40, unitPriceOverride: 3 } });
  ok('with a price it counts', cents(priced.totals.subtotal) > cents(res().totals.subtotal), [priced.totals.subtotal, res().totals.subtotal]);
}

// ── 5. booking words a homeowner reads ─────────────────────────────────────
{
  const w = {}; w.window = w; w.localStorage = { getItem: () => null };
  K.loadInVm(['docs/pro/js/booking-events.js'], w);
  const o = (w.NBDBooking || w.window.NBDBooking).options({ companyName: 'No Big Deal Home Solutions', rep: {} });
  const adj = o.find((x) => x.kind === 'adjuster');
  ok('the rep\'s picker still says which visit it is', adj.label === 'Insurance Adjuster Meeting');
  ok('no visit type names an adjuster to the homeowner', o.length > 4 && o.every((x) => x.publicLabel && !/adjuster/i.test(x.publicLabel)) && o.find((x) => x.kind === 'inspection').publicLabel === 'Free Roof Inspection', o.map((x) => x.publicLabel));
  ok('the customer page prints that name', /esc\(o\.publicLabel \|\| o\.label\)/.test(K.read('docs/pro/js/portal.js')));
  const ask = /const ASK = \{([\s\S]*?)\};/.exec(K.read('docs/pro/js/customer-bootstrap.module.js'))[1];
  ok('no booking text we send names one either', !/adjuster/i.test(ask.replace(/adjuster:/, '')) && /adjuster:\s+'[^']+'/.test(ask), ask);
}

// ── 6. the customer's job type picks Cash or Insurance ─────────────────────
{
  const KY = '100 Example St, Florence, KY 41042';
  const run = (over) => {
    const b = builder(), W = b.W;
    Object.assign(W._leads[0], over);
    if (over.address) b.st().customer.address = over.address;
    b.V2.setJobMode('insurance');   // what every new estimate starts on
    for (const [id, m] of [['v2jobCash', 'cash'], ['v2jobInsurance', 'insurance']]) W.document.getElementById(id).click = () => b.V2.setJobMode(m);
    K.loadInVm(['docs/pro/js/ky-insurance-law.js', 'docs/pro/js/estimate-v3-wizard.js'], W);
    const T = W.EstimateV3._test;
    T.ui.step = 'job';
    const skipped = T.maybeSkipJob();
    b.V2.addCustomLine({ desc: 'Seal the wall joint', amount: '950' });
    return { skipped, mode: b.st().jobMode, says: b.est().depositPlan.summary };
  };
  for (const jobType of ['repair', 'service', 'finance', 'warranty', 'cash']) {
    const r = run({ jobType });
    ok(jobType + ': opens on Cash and the terms are the cash ones', r.skipped && r.mode === 'cash' && r.says === 'No deposit. The full $950 is due on completion.', r);
  }
  const claim = { insCarrier: 'Sample Mutual', claimNumber: 'S-1' };
  for (const [label, over] of [['insurance job', { jobType: 'insurance' }], ['repair paid by a claim', { jobType: 'service', fundingType: 'insurance_claim' }], ['no type, but a claim on file', claim]]) {
    const r = run(over);
    ok(label + ': still opens on Insurance', r.skipped && r.mode === 'insurance' && /deductible/.test(r.says), r);
  }
  const none = run({});
  ok('no job type and no claim: the step with Cash / Insurance is shown, not skipped', none.skipped === false, none);
  const held = run(Object.assign({ jobType: 'repair', address: KY }, claim));
  ok('a Kentucky customer with a claim on file still owes nothing at signing', /^Nothing is due at signing/.test(held.says), held);
}
t.done();
