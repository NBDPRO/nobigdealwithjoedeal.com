#!/usr/bin/env node
/**
 * tests/quote-line-switches-2026-12-29.test.js — four picks for what the homeowner sees on each line of a quote:
 * quantity, unit price, line total, section total (ADD-03b, flag quoteLineSwitches, docs/pro/js/estimate-line-view.js).
 *
 * One estimate is built in the real builder and goes through every paper's own code: the Customer Total copy, its PDF
 * payload and template, the saved estimate, the estimate link, the deal page, the e-sign contract, the contract and
 * proposal made from Documents, and the customer page's PDF. A number that is off must be in none of them, whatever is
 * left must add up, and with nothing picked each paper is what it always was.
 *
 * No dollar figure here is a real rate. Zero deps (pdf-lib and handlebars are stood in for below).
 * Run: node tests/quote-line-switches-2026-12-29.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), Module = require('module');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const V = require('../docs/pro/js/estimate-line-view.js');
const CER = require('../functions/customer-estimate-rows.js');
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail).slice(0, 700) : '')); } }
const section = (s) => console.log('\n' + s);
const J = (v) => JSON.stringify(v), copy = (v) => JSON.parse(J(v));
const on = (...k) => ({ qty: k.includes('qty'), unit: k.includes('unit'), line: k.includes('line'), section: k.includes('section') });
const usd = (c) => V.money(c);
// These read what a paper printed, never a source file.
const has = (printed, word) => String(printed).indexOf(word) !== -1, like = (re, printed) => re.test(String(printed));

// A saved estimate with round made-up numbers: 2 sections, tax and rounding.
const EST = (lineView, extra) => Object.assign({
  mode: 'cash', priceMode: 'line-item', prices: null, materialMarkupPct: 0, overhead: 0, profit: 0,
  rows: [
    { code: 'A', desc: 'Shingles', qty: '20.00SQ', unit: 'SQ', category: 'roofing', retailTotal: 2000 },
    { code: 'NO', desc: 'Not on this job', qty: '0.00EA', unit: 'EA', category: 'roofing', retailTotal: 0, total: 0 },
    { code: 'B', desc: 'Tear-off', qty: '20.00SQ', unit: 'SQ', category: 'labor', retailTotal: 1000 },
    { code: 'C', desc: 'Pipe boots', qty: '3.00EA', unit: 'EA', category: 'roofing', retailTotal: 150 },
  ],
  subtotal: 3150, tax: 220.5, taxRate: 0.07, grandTotal: 3375,
}, lineView === undefined ? {} : { lineView }, extra);
const rowsOf = (est) => V.customerLines(est).rows;
const sumOf = (rows, k) => rows.filter((r) => r.k === k).reduce((s, r) => s + r.cents, 0);

section('1. The rules');
{
  ok('the server copy is the browser file, byte for byte', read('functions/estimate-line-view.js') === read('docs/pro/js/estimate-line-view.js'));
  const src = read('docs/pro/js/estimate-finalization.js'), cat = src.slice(src.indexOf('const CAT_ORDER = ['), src.indexOf('];', src.indexOf('const CAT_ORDER = [')));
  ok('sections are the Itemized copy\'s headings, in its order', J([...cat.matchAll(/key: '([^']+)',\s*label: '([^']+)'/g)].map((m) => [m[1], m[2]])) === J(V.SECTIONS));
  ok('nothing picked, or junk: null, so every paper prints as before', [undefined, null, false, 'yes', [], 7].every((v) => V.customerLines(EST(v)) === null));
  ok('a package roof is never by line, whatever is saved on it', V.customerLines(EST(on('qty', 'line'), { priceMode: 'per-sq' })) === null && V.customerLines(EST(on('qty', 'line'), { prices: { good: 1 } })) === null);
  ok('an insurance job keeps its own scope, a claim customer priced in Cash too', V.customerLines(EST(on('line'), { mode: 'insurance' })) === null && V.customerLines(EST(on('line'), { depositPlan: { rule: 'insurance-ky' } })) === null);
  const all = [];
  for (let i = 0; i < 16; i++) all.push({ qty: !!(i & 1), unit: !!(i & 2), line: !!(i & 4), section: !!(i & 8) });
  ok('unit price only beside quantity and line total: two of the three never show without it being meant', all.every((v) => V.clean(v).unit === (v.unit && v.qty && v.line)));
  all.forEach((v) => {
    const p = V.customerLines(EST(v)), rows = p.rows, lines = rows.filter((r) => r.k === 'line'), name = V.KEYS.filter((k) => v[k]).join(' + ') || 'all off', c = V.clean(v);
    const good = lines.length === 3 && lines.every((r) => ('qty' in r) === c.qty && ('rate' in r) === c.unit && ('amount' in r) === c.line && ('cents' in r) === c.line)
      && rows.some((r) => r.k === 'section') === c.section && sumOf(rows, 'sub') + sumOf(rows, 'foot') === 337500
      && (!c.line || sumOf(rows, 'line') === sumOf(rows, 'sub')) && (!c.section || sumOf(rows, 'section') === sumOf(rows, 'sub'));
    ok(name + ': only those numbers, tax and rounding always, and it adds up to the price', good, rows);
  });
  const sec = rowsOf(EST(on('section')));
  ok('section totals: a heading, its lines, its total, in the Itemized copy\'s order', J(sec.map((r) => r.k + ':' + r.desc)) === J(['head:Labor — Removal & Installation', 'line:Tear-off', 'section:Labor — Removal & Installation total', 'head:Roofing Materials', 'line:Shingles', 'line:Pipe boots', 'section:Roofing Materials total', 'sub:Subtotal', 'foot:Sales tax (7%)', 'foot:Rounding']), sec);
  ok('one section only: no section total (it is the subtotal)', V.customerLines(EST(on('section', 'line'), { rows: EST().rows.map((r) => Object.assign({}, r, { category: 'roofing' })) })).show.section === false);
  const off = V.customerLines(EST(on('qty', 'unit', 'line', 'section'), { subtotal: 9000, grandTotal: 9630, tax: 630 }));
  ok('lines that do not add up to the price: no line, unit or section money; quantity, tax and subtotal stay', off.show.qty && !off.show.line && !off.show.unit && !off.show.section && sumOf(off.rows, 'sub') + sumOf(off.rows, 'foot') === 963000, off);
  const ohp = V.customerLines(EST(on('line', 'section'), { overhead: 315, profit: 315, subtotal: 3780, tax: 0, grandTotal: 3780 }));
  ok('overhead and profit stay inside the lines, never a row', sumOf(ohp.rows, 'line') === 378000 && !/overhead|profit/i.test(J(ohp.rows)));
}

section('2. Signing');
{
  const est = EST(on('qty')), plain = EST();
  ok('a pick is not a price: the same version with and without it', CER.pricedFingerprint(est) === CER.pricedFingerprint(plain) && CER.pricedFingerprint(EST(null)) === CER.pricedFingerprint(plain));
  const signed = Object.assign(copy(est), { signedPrice: { fields: CER.signedPriceSnapshot(est), fingerprint: CER.pricedFingerprint(est) } });
  signed.lineView = on('qty', 'unit', 'line');
  ok('changed after signing: the signed copy keeps what was signed, and nothing asks for a new signature', J(CER.signedView(signed).lineView) === J(on('qty')) && !CER.hasUnsignedChanges(signed));
  const old = Object.assign(copy(plain), { signedPrice: { fields: CER.signedPriceSnapshot(plain) }, lineView: on('qty') });
  ok('signed before there were picks: its papers stay as they were', !('lineView' in CER.signedPriceSnapshot(plain)) && V.customerLines(CER.signedView(old)) === null);
}

// ── The builder, with a job priced by line ─────────────────────────────────────────────────────
const els = {};
function builder(flag, o) {
  const w = world(true), get = w.document.getElementById;
  w.document.getElementById = (id) => get(id) || (/^v2(lineView|lv)/.test(id) ? (els[id] = els[id] || Object.assign(w.document.createElement(), { id })) : null);
  new Function('window', read('docs/pro/js/estimate-line-view.js'))(w);
  w.NBDFlags = { enabled: (n) => flag && n === 'quoteLineSwitches' };
  const T = w.EstimateV2UI._test, st = T.getState();
  st.customer = { name: 'Dana Test', address: '1 Sample St, Mason, OH 45040', phone: '', email: '' };
  const d = copy(w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: 'jt_lf_chimney_reflash' }, { templateId: 'jt_rr_pipe_boot_1' }], { jobMode: 'cash' }), { owner: 'Dana Test', addr: st.customer.address }));
  d.id = 'e1'; if (o && 'lineView' in o) d.lineView = o.lineView;
  w._estimates = [d]; T.rehydrateFromSaved('e1'); st._reopenedClean = false;
  return { w, T, st, est: () => T.effectiveEstimate() };
}
const META = (picked) => ({ customer: { name: 'Dana Test', address: '1 Sample St, Mason, OH 45040' }, estimate: { number: 'T-1', date: '2026-12-29', preparedBy: 'Rep', validThrough: { ymd: '2027-01-28', label: 'January 28, 2027', days: 30 } }, customerLines: picked });
const strip = (h) => String(h).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

section('3. The builder: switched off, on, and what it saves');
const B = builder(true);
{
  const off = builder(false);
  off.T.setLineView('pick', false);
  ok('flag off: the box is not there and nothing is picked', els.v2lineView.hidden === true && off.T.buildSavePayload(off.est(), off.st).lineView === null);
}
{
  const { T, st, est, w } = B;
  ok('an estimate saved before reopens unpicked, and saves null', st.lineView === false && T.buildSavePayload(est(), st).lineView === null && T.customerLinesOf(est()) === null);
  T.setLineView('pick', true);
  ok('switched on for this estimate: starts from what the link and contract print today', J(st.lineView) === J(V.START) && els.v2lineView.hidden === false && els.v2lvBoxes.hidden === false && els['v2lv-qty'].checked && els['v2lv-line'].checked && !els['v2lv-unit'].disabled);
  T.setLineView('line', false);
  ok('line total off: unit price cannot be ticked', els['v2lv-unit'].disabled === true && els['v2lv-unit'].checked === false);
  T.setLineView('unit', true);
  ok('...and is not saved even if it is', J(T.buildSavePayload(est(), st).lineView) === J(on('qty')));
  T.setLineView('unit', false); T.setLineView('pick', false);
  ok('switched off again: saved as null', T.buildSavePayload(est(), st).lineView === null);
  // The company's own start, for a new estimate only.
  w._companyProfile = { businessRules: { estimateLines: { qty: true } } };
  st.lineView = null;
  ok('a new estimate starts from the company\'s picks (Settings, Business rules)', J(T.buildSavePayload(est(), st).lineView) === J(on('qty')));
  w.NBDFlags.enabled = () => false;
  ok('...not with the flag off', T.buildSavePayload(est(), st).lineView === null);
  st.lineView = on('line');
  ok('an estimate that has picks keeps them with the flag off', J(T.buildSavePayload(est(), st).lineView) === J(on('line')));
  w.NBDFlags.enabled = (n) => n === 'quoteLineSwitches';
  st.jobMode = 'insurance'; T.setLineView('line', true);
  ok('insurance: not offered, not saved', els.v2lineView.hidden === true && T.buildSavePayload(Object.assign({}, est(), { mode: 'insurance' }), st).lineView === null);
  st.jobMode = 'cash';
  ok('a package price: saved as null', T.buildSavePayload(Object.assign({}, est(), { priceMode: 'per-sq' }), st).lineView === null);
  w._companyProfile = undefined; st.lineView = false;
}

section('4. Every paper from one estimate');
const est0 = B.est(), saved = (lv) => { B.st.lineView = lv; const d = copy(B.T.buildSavePayload(B.est(), B.st)); d.id = 'e1'; return d; };
const EF = B.w.EstimateFinalization, P = (m) => copy(B.T.buildEstimatePayload('retail-quote', est0, m));
const base = saved(false), priced = CER.buildDisplayRows(base);
ok('gate: the job has several priced lines in at least two sections, and tax or rounding', priced.length >= 4 && new Set(base.rows.map((r) => r.category)).size > 1 && priced.some((r) => r.code === 'TAX' || r.code === 'ADJ'), priced);
// Money that belongs to single lines and appears nowhere else on the estimate.
const lineCents = priced.filter((r) => r.code !== 'TAX' && r.code !== 'ADJ' && r.total > 0).map((r) => Math.round(r.total * 100));
const forms = (c) => [usd(c), usd(c).replace(/\.00$/, ''), String(c / 100)];

// The template's line block with a stand-in for handlebars: #if / else / #each, {{a.b}}, {{money x}}, @root and this.
function hbs(src, root) {
  const tok = src.replace(/\{\{!--[\s\S]*?--\}\}/g, '').split(/(\{\{[^}]+\}\})/), esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const get = (p, ctx) => p.split('.').reduce((o, k) => (o == null ? o : k === 'this' ? o : k === '@root' ? root : o[k]), ctx);
  let i = 0;
  function run(ctx, live, out) {
    for (; i < tok.length; i++) {
      const t = tok[i], m = /^\{\{(#if|#each|else|\/if|\/each|money)?\s*([^}]*)\}\}$/.exec(t);
      if (!m) { if (live) out.push(t); continue; }
      if (m[1] === '#if') { const v = get(m[2], ctx), yes = !!v && v !== 0; i++; run(ctx, live && yes, out); if (tok[i] === '{{else}}') { i++; run(ctx, live && !yes, out); } } else if (m[1] === '#each') {
        const list = live ? get(m[2], ctx) || [] : [], at = ++i;
        if (!list.length) run(ctx, false, out);
        list.forEach((x) => { i = at; run(x, live, out); });
      } else if (m[1]) { if (m[1] === 'money') { if (live) out.push('$' + get(m[2], ctx)); } else return; } else if (live) { const v = get(m[2], ctx); out.push(v == null ? '' : esc(v)); }
    }
  }
  const out = []; run(root, true, out); return out.join('');
}
const TPL = read('functions/print/templates/estimate.hbs'), BLOCK = TPL.slice(TPL.indexOf('{{#if lineTable}}'), TPL.indexOf('{{!-- ─────────── 5. HEADLINE TOTAL'));

// pdf-lib, standing in: keeps the words each page was given.
const drawn = [];
const font = { widthOfTextAtSize: (t, s) => String(t).length * s * 0.5 };
const page = () => ({ drawText: (t) => drawn.push(String(t)), drawLine() {}, drawRectangle() {}, getWidth: () => 612 });
const fakePdf = { StandardFonts: {}, rgb: () => 0, PDFDocument: { create: async () => { const pages = []; return { setTitle() {}, setProducer() {}, embedFont: async () => font, addPage: () => { const p = page(); pages.push(p); return p; }, getPages: () => pages, save: async () => new Uint8Array() }; } } };
const load = Module._load;
Module._load = function (r) { return r === 'pdf-lib' ? fakePdf : load.apply(this, arguments); };
const { buildEstimateContractPdf } = require('../functions/estimate-esign-pdf.js');
const ENV = read('functions/esign-envelope.js');
const estimateLines = new Function('require', ENV.slice(ENV.indexOf('function estimateLines('), ENV.indexOf('exports.sendEstimateEnvelope')) + 'return estimateLines;')((m) => require(path.join('../functions', m)));
async function contract(est) {
  const picked = V.customerLines(est); drawn.length = 0;
  const r = await buildEstimateContractPdf({ companyName: 'Test Co', title: 'Roofing Contract', customer: { name: 'Dana Test' }, lines: estimateLines(est, picked), lineCols: picked ? { qty: picked.show.qty, amount: picked.amounts } : null,
    totalCents: Math.round(est.grandTotal * 100), depositPlan: est.depositPlan, signers: [{ id: 's1', name: 'Dana Test' }] });
  return { text: drawn.join(' | '), rows: r.readable.filter((b) => b.k === 'row'), head: r.readable.find((b) => b.k === 'rowhead') };
}

// The estimate link: portal.js's own mapping, lifted.
const POR = read('functions/portal.js'), at = POR.indexOf('    const displayRows = buildDisplayRows(priced);'), LINK = POR.slice(at, POR.indexOf('    let safeTiers = null;', at));
const L0 = POR.indexOf('      lines:       picked'), LINES = POR.slice(L0, POR.indexOf('      tierName:    priced.tierName', L0));
const PEND = /lines: (safeEstimate\.lines\.filter[^\n]+),\n/.exec(POR)[1];
const link = (est) => new Function('priced', 'buildDisplayRows', 'buildDocLineItems', 'packageAddOns', 'require', LINK + 'return {' + LINES + '};')(est, CER.buildDisplayRows, CER.buildDocLineItems, CER.packageAddOns, (m) => require(path.join('../functions', m)));
function linkPage(e) {
  const root = { innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const c = { document: { getElementById: () => root, title: '', documentElement: { style: {} } }, location: { hostname: 'x.test', search: '?token=t&estimateId=e1', origin: '' }, URLSearchParams, URL, setTimeout: () => 0, clearTimeout() {}, history: { length: 1 },
    fetch: () => ({ then: (a) => { const r = a({ ok: true, json: () => ({ then: (f) => f({ estimate: e, company: null }) }) }); return { then: (g) => { g(r); return { catch() {} }; } }; } }) };
  c.window = c; vm.runInNewContext(read('docs/pro/js/estimate-view.js'), c);
  return root.innerHTML;
}

// The deal page.
const CB = (() => {
  const c = { document: { getElementById: () => null, addEventListener() {}, querySelector: () => null }, console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout, clearTimeout, navigator: {}, addEventListener() {} };
  c.window = c; vm.createContext(c);
  ['docs/pro/js/estimate-config.js', 'docs/assets/js/financing-band.js'].forEach((f) => vm.runInContext(read(f), c));
  c._brand = () => ({ legalName: 'No Big Deal Home Solutions' }); c._isNbdPlatformTenant = () => true; c._user = { uid: 'U1' }; c.NBDCustomerEstimateRows = CER;
  vm.runInContext(read('docs/pro/js/close-board.js'), c);
  return c.CloseBoard;
})();
const dealPage = (scopeLines, names) => CB.generatePageHTML(CB.createFromEstimate({ prices: { good: est0.total }, scopeLines, scopeSummary: names || [], jobType: { workKind: 'repair', tierApplies: false, priceMode: 'line-item' } }, { id: 'L1', firstName: 'Dana', lastName: 'Test', address: '9 Elm St, Milford, OH 45150' })).replace(/deal_[A-Za-z0-9_]+/g, 'ID');

// The customer page's PDF.
const CPDF = require('../docs/pro/js/customer-estimate-pdf.js');
function customerPdf(est, lineView) {
  const words = [], pdf = { internal: { pageSize: { getWidth: () => 216 } }, text: (t) => words.push(String(t)), splitTextToSize: (t) => [String(t)], getNumberOfPages: () => 1 };
  ['setFont', 'setFontSize', 'setTextColor', 'setFillColor', 'setDrawColor', 'rect', 'line', 'addPage', 'setPage'].forEach((k) => { pdf[k] = () => {}; });
  CPDF.draw(pdf, est, { rows: CER, lineView, now: new Date(2026, 11, 29) });
  return words;
}

// The contract and proposal made from Documents.
const H = require('./helpers/clause-v1-harness');
const docs = H.docs({});
H.load(docs, 'docs/pro/js/estimate-line-view.js');
const doc = (method, est, extra) => {
  const W = docs.win, items = extra && extra.items || W.NBDCustomerEstimateRows.buildDocLineItems(est), price = '$' + est.grandTotal;
  const data = { lineItems: copy(items), totalPrice: price };
  W.DocPreflight._hydrateDerivedFields(data);
  const picked = W.DocPreflight._pickedLinesFor(est, items, extra && extra.price || price);
  if (picked) data.customerLines = picked;
  return strip(H.render(docs, method, H.VARIANTS.oh_cash, Object.assign(data, { contractPrice: price })));
};

(async () => {
  const PAPERS = {
    'the Customer Total copy': async (d, p) => strip(EF.formatEstimate(est0, 'retail-quote', META(p)).html),
    'its PDF (payload and template)': async (d, p) => { const pay = P(META(p)); return J([pay.lineTable || pay.lines, pay.total]) + strip(hbs(BLOCK, pay)); },
    'the estimate link (JSON and page)': async (d) => { const l = link(d); return J(l) + strip(linkPage(Object.assign({ grandTotal: d.grandTotal }, l))); },
    'the deal page': async (d, p) => strip(p && p.numbers ? dealPage(p.rows) : dealPage(null, B.T.scopeNames(est0, false))),
    'the e-sign contract': async (d) => { const c = await contract(d); return c.text + J(c.rows); },
    'the contract from Documents': async (d) => doc('renderContract', d),
    'the proposal from Documents': async (d) => doc('renderProposal', d),
    'the customer page\'s PDF': async (d) => customerPdf(d, V).join(' | '),
  };
  const words = lineCents.map((c) => usd(c));
  for (const [name, make] of Object.entries(PAPERS)) {
    const run = async (lv) => { const d = saved(lv), p = lv ? B.T.customerLinesOf(B.est()) : null; return make(d, p); };
    const qty = await run(on('qty')), line = await run(on('line')), all = await run(on('qty', 'unit', 'line', 'section')), sec = await run(on('section')), none = await run(on());
    // A one-line section's total is that line's price, so those lines are left out of the check for section totals.
    const inSection = B.st.lineView = on('section'), secCents = B.T.customerLinesOf(B.est()).rows.filter((r) => r.k === 'section' || r.k === 'sub' || r.k === 'foot').map((r) => r.cents);
    const own = lineCents.filter((c) => !secCents.includes(c) && c !== Math.round(est0.total * 100));
    const leak = (t, list) => list.filter((c) => forms(c).some((f) => has(t, f.startsWith('$') ? f : '"lineTotal":' + f + ',')) || has(t, '"cents":' + c));
    ok(name + ': quantity only, no line\'s price anywhere in it', own.length > 0 && !leak(qty, own).length && like(/\b1 (EA|JOB|ea)\b|\d (SQ|LF|EA|HR|JOB)/i, qty), leak(qty, own));
    ok(name + ': section totals only, still no line\'s price', !leak(sec, own).length && inSection.section, leak(sec, own));
    ok(name + ': all off, names and no numbers beside them', !leak(none, own).length && none.includes(priced[0].desc.slice(0, 20)));
    ok(name + ': line totals show every line\'s price', words.every((x) => line.includes(x) || line.includes(x.replace(/\.00$/, '')) || line.includes(x.replace(/,/g, ''))), words);
    ok(name + ': the total shows whatever is off', [qty, sec, none, line, all].every((t) => has(t.replace(/,/g, ''), String(est0.total))));
  }
  B.st.lineView = false;

  section('5. The same rows on each');
  const lv = on('qty', 'unit', 'line', 'section'), d = saved(lv), rows = V.customerLines(d).rows;
  ok('the builder\'s own copy is the saved estimate\'s rows', J(B.T.customerLinesOf(B.est()).rows) === J(rows));
  ok('the PDF payload', J(P(META(V.customerLines(d))).lineTable.rows.map((r) => [r.desc, r.qty, r.rate, r.amount])) === J(rows.map((r) => [r.desc, r.qty || '', r.rate || '', r.amount || ''])));
  ok('the link', J(link(d).lines.map((l) => [l.name, l.quantity || '', l.unitPrice || '', l.lineTotal])) === J(rows.map((r) => [r.desc, r.qty || '', r.rate || '', r.cents == null ? null : r.cents / 100])));
  ok('the contract', J((await contract(d)).rows.map((r) => r.a.replace('-', '−'))) === J(rows.map((r) => r.amount || '')));
  const c1 = await contract(saved(on())), c2 = await contract(saved(on('qty'))), c0 = await contract(base);
  ok('the contract drops a heading with its column, and never the price or the payment terms', c2.head.cells[1] === 'Qty' && c1.head.cells[1] === '' && [c0, c1, c2].every((c) => has(c.text, 'Contract price: ' + usd(Math.round(est0.total * 100))) && has(c.text, 'PAYMENT TERMS')));
  const pend = new Function('safeEstimate', 'return ' + PEND)(link(d));
  ok('a link whose price is not confirmed yet still carries no amount', pend.length > 0 && pend.every((l) => l.lineTotal === null && !('unitPrice' in l)));
  const its = docs.win.NBDCustomerEstimateRows.buildDocLineItems(d);
  const more = its.concat([{ description: 'Added on this form', qty: 1, unit: 'ea', rate: 77, total: 77 }]);
  ok('a line added on the Documents form that does not add up to its price: no line money', !has(doc('renderContract', d, { items: more }), '$77.00') && has(doc('renderContract', d, { items: more }), 'Added on this form'));
  ok('...and it prints once the price on the form does', has(doc('renderContract', d, { items: more, price: '$' + (d.grandTotal + 77) }), '$77.00'));
  ok('a page that could not load the reader prints no lines, never the hidden numbers', !lineCents.some((c) => customerPdf(saved(on('qty')), null).some((t) => t === CPDF.money(c) && c !== Math.round(est0.total * 100))));

  section('6. Nothing picked: as before');
  const plain = strip(EF.formatEstimate(est0, 'retail-quote', META(null)).html);
  ok('the Customer Total copy is the list of names, and all four off is that same page', EF.formatEstimate(est0, 'retail-quote', META(null)).html === EF.formatEstimate(est0, 'retail-quote', META(V.customerLines(saved(on())))).html && !like(/line-pick/, plain));
  B.st.lineView = false;
  ok('the PDF payload has no new key', !('lineTable' in P(META(null))) && J(P(META(null))) === J(P(META(undefined))));
  ok('Single Quote and the Itemized copy take no notice', ['single-quote', 'insurance-scope'].every((f) => EF.formatEstimate(est0, f, META(null)).html === EF.formatEstimate(est0, f, META(V.customerLines(d))).html));
  ok('the contract\'s lines', J(estimateLines(base, null)) === J(estimateLines(Object.assign({}, base, { lineView: null }), V.customerLines(base))) && c0.head.cells.join() === 'Description,Qty,Amount' && c0.rows.every((r) => r.a));
  ok('the link\'s lines', !('linesPicked' in link(base)) && link(base).lines.every((l) => Object.keys(l).join() === 'name,quantity,unit,lineTotal'));
  ok('the deal page', dealPage(undefined, ['Tear-off']) === dealPage(null, ['Tear-off']) && !has(dealPage(null, ['Tear-off']), 'scope-nums'));
  B.st.lineView = lv;
  const one = B.T.dealScopeOf(est0, { good: est0.total }), two = B.T.dealScopeOf(est0, { good: est0.total, better: est0.total + 500 }), other = B.T.dealScopeOf(est0, { better: est0.total + 500 });
  ok('the deal page shows the picked numbers for one price; several packages, or a price that is not this estimate\'s: names only', J(one.scopeLines) === J(rows) && two.scopeLines === null && other.scopeLines === null && two.scopeSummary.length > 1);

  section('7. Settings');
  {
    const w = world(true), host = { innerHTML: '', setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [], querySelector: () => null };
    const paint = (flag) => { const c = { NBDTenantRules: w.NBDTenantRules, NBDFlags: { enabled: () => flag }, _companyProfileLoaded: true, _companyProfile: { businessRules: { estimateLines: on('qty') } }, _user: { uid: 'u' }, addEventListener() {}, document: { getElementById: (i) => (i === 'tenantRulesPanel' ? host : null), addEventListener() {} }, setTimeout: () => 0 }; c.window = c; vm.runInNewContext(read('docs/pro/js/tenant-rules-settings.js'), c); return host.innerHTML; };
    ok('the box is there only with the flag on, with what is saved ticked', !has(paint(false), 'tenantRulesLines') && ['line-pick" checked', 'line-qty" checked', 'line-line">'].every((x) => has(paint(true), 'data-tr="' + x)));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
