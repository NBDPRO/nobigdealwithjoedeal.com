/**
 * tests/estimate-pdf-check-2026-12-29.test.js: the estimate check (J-104).
 *
 * WHY: a quote could go out with a $0.00 line, a description cut short, a price per square that is not the
 * company's own, a permit line on a no-permit job, or a cost the customer should not see. Nothing read the
 * finished paper. Now every estimate PDF is read before it opens and the rep is asked about what it finds.
 *
 *   1-9. ONE RULE EACH    the wrong thing is flagged, the right version of it is not
 *   10.  REAL PAPERS      the real builder, the real server template and the real jsPDF export, all clean: no question.
 *                         What each paper's template still lacks is pinned here, so a fixed template fails this suite
 *                         until its entry in PAPERS (docs/pro/js/estimate-check.js) is taken out.
 *   11.  THE QUESTION     go back keeps the PDF closed, open it anyway opens it, and a broken check never blocks
 *   12.  NO FALSE ALARMS  every name in the catalogs and templates passes
 *
 * Every customer, job and RATE here is made up. Needs functions/ deps (handlebars).
 * Run: node tests/estimate-pdf-check-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('ESTIMATE PDF CHECK');

const ROOT = path.join(__dirname, '..'), PRO = path.join(ROOT, 'docs/pro/js');
const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const C = require(path.join(PRO, 'doc-send-checks.js'));
const codes = (l) => l.map((f) => f.code).join();
const find = (f) => C.estimateFindings(f);
const row = (desc, qty, total) => ({ desc, qty, total, cells: 6 });

// ── 1-9. the rules ─────────────────────────────────────────────────────────
section('1. A line at $0.00');
{
  const html = (cells) => '<table><tr><th>Code</th><th>Description</th></tr><tr>' + cells.map((c) => '<td class="num">' + c + '</td>').join('') + '</tr></table>';
  const line = (name, qty, total) => find({ html: html(['X1', '<strong>' + name + '</strong><div class="reason">Why it is here.</div>', qty, '$1.00', '$2.00', total]) });
  const f = line('Ridge vent', '40 LF', '<strong>$0.00</strong>');
  ok('a $0.00 line is flagged by its name', codes(f) === 'zeroLine' && /"Ridge vent" shows \$0\.00/.test(f[0].message), f);
  ok('a zero the Itemized copy prints as a dash is flagged too', codes(line('Ridge vent', '40 LF', '<strong>—</strong>')) === 'zeroLine');
  ok('right: the row says Included', codes(line('Ridge vent', '40 LF', '<strong>Included</strong>')) === '');
  ok('right: the name says included, optional or no charge', ['Final cleanup, included', 'Optional skylight', 'Magnet sweep at no charge'].every((n) => codes(line(n, '1 EA', '$0.00')) === ''));
  ok('right: a size the job does not use prints 0 EA', codes(line('Dumpster, 20 yard', '0 EA', '<strong>—</strong>')) === '');
  ok('a priced line, a credit and a subtotal row are left alone', codes(line('Ridge vent', '40 LF', '$320.00')) === '' && codes(line('Member savings', '1 EA', '−$25.00')) === ''
    && codes(find({ html: html(['', '<strong>Roofing Subtotal</strong>', '', '<strong>—</strong>']) })) === '');
}
section('2. A cut-off description');
{
  const full = 'Remove and replace the rotted fascia board on the garage';
  const cut = (d, name) => codes(find({ text: '', rows: [row(d, 1, '$10.00')], lines: [{ name: name || d }] })) === 'cutOff';
  ok('it stops short of the saved description', cut('Remove and replace the rotted fas', full));
  ok('it ends in dots, an open bracket, a comma or a joining word', cut('Remove and replace the...') && cut('Shingles (Class 4, tested') && cut('Tear off, haul away,') && cut('Install new flashing and'));
  ok('right: the whole description', !cut(full, full));
  ok('right: a bracketed catalog note dropped on purpose', !cut('TAMKO HailGuard', 'TAMKO HailGuard (Class 4, tested beyond)'));
  ok('right: one line\'s name starts another\'s', codes(find({ text: '', rows: [row('Drip edge', 1, '$9.00')], lines: [{ name: 'Drip edge' }, { name: 'Drip edge at the rakes' }] })) === '');
}
section('3. The locked sentences');
{
  const P = C.LOCKED.pledge, F = C.LOCKED.finalContract, needs = { pledge: true, finalContract: true };
  ok('they are the approved words', P === 'Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate.'
    && F === 'Work will begin only after the homeowner and the contractor sign the final contract.');
  const W = {}; vm.runInNewContext(K.read('docs/pro/js/estimate-config.js'), { window: W, console });
  ok('…and the app prints the same warranty sentence', W.NBD_ESTIMATE_CONFIG.ESTIMATE_WARRANTY === P);
  ok('both printed: nothing flagged', codes(find({ html: '<p>' + P + '</p><p>' + F.replace(' the final', '\n   the <b>final</b>') + '</p>', needs })) === '');
  ok('both missing: both flagged, with the words to print', codes(find({ html: '<p>Thanks</p>', needs })) === 'pledge,finalContract' && find({ text: '', needs })[0].message.indexOf(P) !== -1);
  ok('one word changed is flagged', codes(find({ html: P.replace('clearly ', '') + F.replace('only after', 'after'), needs })) === 'pledge,finalContract');
  ok('a paper that needs neither is not asked for them', codes(find({ text: 'Thanks' })) === '');
}
section('4. The word "matching"');
{
  const f = find({ text: 'Repair the slope with matching shingles from stock.' });
  ok('flagged, with the words around it', codes(f) === 'matching' && /with matching shingles/.test(f[0].message), f);
  ok('"compatible" and "repairable" are fine', codes(find({ text: 'Compatible shingles are available and the slope is repairable.' })) === '');
}
section('5. The price per square against the company\'s saved prices');
{
  const rates = (used, saved, loaded) => ({ text: '', rates: { loaded: loaded !== false, rows: [{ label: 'Preferred', used, saved }] } });
  const f = find(rates(111, 122));
  ok('a different price is flagged, both shown, nothing changed', codes(f) === 'tierRate' && /Preferred is priced at \$111 a square\. Your saved price is \$122\. Nothing was changed\./.test(f[0].message), f);
  ok('the same price is not, as a number or as typed text', codes(find(rates(122, 122))) === '' && codes(find(rates(122, '122.00'))) === '');
  ok('no saved price: nothing to compare', codes(find(rates(111, undefined))) === '' && codes(find(rates(111, ''))) === '');
  ok('saved prices not loaded: said, never passed as fine', codes(find(rates(111, 111, false))) === 'ratesNotLoaded');
  ok('no rate or price is written in the check itself', !/\$\s?\d{3,}|\b\d{3,4}\s*(?:a|per)\s*square/i.test(K.stripJsComments(K.read('docs/pro/js/doc-send-checks.js') + K.read('docs/pro/js/estimate-check.js'))));
}
section('6. A permit on a job marked "no permit"');
{
  const f = (permitNeeded, name, text) => codes(find({ text: text || '', permitNeeded, rows: [row(name || 'Residential Building Permit (Ohio)', 1, '$90.00')] }));
  ok('the permit line is flagged', f(false) === 'permitLine');
  ok('the standard permit sentence is flagged', f(false, 'Shingles', 'Permit: We pull the roofing permit where one is required') === 'permitWording');
  ok('right: a permit is pulled, or nobody has answered yet', f(true) === '' && f(null) === '');
}
section('7. Who the estimate is from');
{
  const needs = { entity: 'Example Roofing Solutions LLC', email: 'office@example.test' };
  ok('both printed', codes(find({ text: 'EXAMPLE Roofing Solutions LLC · office@example.test', needs })) === '');
  ok('both missing', codes(find({ text: 'Example Roofing', needs })) === 'entity,email');
}
section('8. A cost the customer should not see');
{
  const word = (t) => codes(find({ text: t }));
  ok('cost and margin words are flagged', ['Our cost: $900', 'Material cost', 'Labor costs 400', 'Markup 25%', 'Gross profit', 'Profit margin', 'Supplier price', "Dealer's price", 'Crew pay', 'Cost basis'].every((t) => word(t) === 'costWord'), '');
  ok('words customers are meant to see are not', ['Unit Price', 'Labor', 'Overhead (10%)', 'Profit (10%)', 'Replacement Cost Value', 'Total project cost', 'Estimate Total', 'labor and materials'].every((t) => word(t) === ''), '');
  const lines = [{ name: 'Shingles', costCents: 100000, priceCents: 125000 }];
  const at = (total) => codes(find({ text: '', rows: [row('Shingles', 10, total)], lines }));
  ok('a line printed at our cost is flagged', at('$1,000.00') === 'costShown');
  ok('…at its price it is not', at('$1,250.00') === '');
  ok('a line sold at cost on purpose is not', codes(find({ text: '', rows: [row('Permit fee', 1, '$90.00')], lines: [{ name: 'Permit fee', costCents: 9000, priceCents: 9000 }] })) === '');
}
section('9. The minimum without the roof size');
{
  const roofMin = { sq: 15, sqft: 1100 };
  ok('flagged when the size is not printed', codes(find({ text: 'Total $5', roofMin })) === 'roofSize' && codes(find({ text: 'Minimum pricing applies: priced at 15 roofing squares.' })) === 'roofSize');
  ok('right: the size is printed', codes(find({ text: 'Minimum pricing applies: priced at 15 roofing squares. Roof size used for this estimate: 1,100 square feet before waste.', roofMin })) === '');
  ok('no minimum: nothing to say', codes(find({ text: 'Total $5', roofMin: null })) === '');
}

// ── the app, loaded the way the dashboard loads it ─────────────────────────
const FILES = ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'company-profile.js', 'tenant-rules.js', 'product-data.js', 'roofivent-catalog.js',
  'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'roof-systems.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js',
  'job-templates.js', 'customer-estimate-rows.js', 'estimate-scope-standard.js', 'form-numbers.js', 'estimate-finalization.js', 'estimate-v2-ui.js',
  'plain-scope.js', 'estimate-line-view.js', 'customer-estimate-pdf.js', 'document-generator.js', 'doc-send-checks.js', 'estimate-check.js'].filter((f) => fs.existsSync(path.join(PRO, f)));
const RATES = { economy: 111, good: 222, better: 333, best: 444, beyond: 555 };   // made up
const CLAIM = { carrier: 'Sample Mutual', number: 'CLM-1', adjuster: 'Alex Sample', dateOfLoss: '2026-05-01', deductible: 1000, acv: null, recoverableDepreciation: null, policyNumber: '' };
const NO_CLAIM = { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' };
const REROOF = ['LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS', 'RFG STRT', 'RFG DRPE-AL', 'RFG RIDG-ARC', 'RFG PIPE-LD', 'DSP 20YD', 'PRM RES-OH', 'LAB CLN-M'];

function boot(tenant) {
  const byId = {};
  const el = (tag) => ({ tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, options: [], children: [],
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild: (c) => { if (c && c.id) byId[c.id] = c; return c; }, setAttribute() {}, getAttribute: () => null, addEventListener() {},
    removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], closest: () => null, focus() {}, remove() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true });
  const document = { head: el('head'), body: el('body'), createElement: el, getElementById: (id) => byId[id] || null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = { localStorage, document, addEventListener() {}, removeEventListener() {}, _leads: [], _estimates: [] };
  win.window = win;
  const uid = tenant || OWNER;
  win._user = { uid, displayName: 'Sam Rep' }; win._userClaims = { companyId: uid, user_id: uid };
  const box = vm.createContext({ window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Date, Math, JSON, Promise, Intl, URL, CSS: { escape: String }, location: { origin: 'https://example.test', hostname: 'x' }, showToast: (m, k) => win.showToast(m, k) });
  FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(PRO, f), 'utf8'), box, { filename: f }));
  win._companyProfile.pricing = Object.assign({}, win._companyProfile.pricing, { tierRates: Object.assign({}, RATES) });
  win._companyProfileLoaded = true;
  const app = { W: win, UI: win.EstimateV2UI, T: win.EstimateV2UI._test, toasts: [], asked: [], opened: [], answer: true, server: 'new', served: null };
  win.showToast = (m, k) => app.toasts.push(k + ': ' + m);
  win.nbdConfirm = async (m, o) => { app.asked.push({ m, o }); return app.answer; };
  win.NBDDocViewer = { open: (o) => app.opened.push(o) };
  win._functions = {};
  win._httpsCallable = () => async (arg) => {
    if (app.server === 'down') throw new Error('down');
    const { html } = await RENDER.buildDocHtml(arg.template, JSON.parse(JSON.stringify(arg.payload)), OWNER);
    app.served = html;
    return { data: Object.assign({ ok: true, url: 'https://example.test/e.pdf', filename: arg.filename }, app.server === 'old' ? {} : { printed: RENDER.printedOf(html) }) };
  };
  return app;
}
function fill(app, edit) {
  const st = app.UI.getState();
  Object.assign(st, { mode: 'per-sq', jobMode: 'cash', tier: 'better', county: '', _reopenedClean: false, _reopenedDoc: null, passThru: [], upgrades: [], minJobCharge: null, permitNeeded: true, floorPerSq: null });
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 2850, pitch: 6, waste: 1.15, ridgeLf: 60, eaveLf: 160, rakeLf: 120, valleyLf: 30, pipes: 3, chimneys: 1 });
  st.scope = REROOF.map((code) => ({ code }));
  st.customer = { name: 'Pat Sample', address: '100 Example St, Cincinnati, OH 45202', phone: '555-0100', email: 'pat@example.test' };
  st.claim = Object.assign({}, NO_CLAIM);
  if (edit) edit(st);
  Object.assign(app, { toasts: [], asked: [], opened: [], answer: true, server: 'new', served: null });
  return st;
}
const lineItem = (st) => { st.mode = 'line-item'; };
const insurance = (st) => { st.mode = 'line-item'; st.jobMode = 'insurance'; st.claim = Object.assign({}, CLAIM); };

// The real server renderer, with no Firestore behind it (it prints the platform company then).
const realLoad = Module._load;
Module._load = function (q) { return q === 'firebase-admin/firestore' ? { getFirestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) }), FieldValue: {} } : realLoad.apply(this, arguments); };
const RENDER = require(path.join(ROOT, 'functions/render-pdf.js'));
const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));

(async () => {
  section('10. The real papers, clean');
  const app = boot();
  const make = async (format, edit, server) => {
    fill(app, edit); app.server = server || 'new';
    await app.UI.finalize(format);
    return app;
  };
  // What a paper really lacks, whatever PAPERS says: run the rules with nothing marked as known.
  const lacks = (o) => { const f = app.W.NBDEstimateCheck.factsOf(o); return codes(find(Object.assign({}, f, { known: [] }))); };
  const knownOf = (p) => app.W.NBDEstimateCheck.PAPERS[p].known.filter((k) => !/^(permitWording|roofSize)$/.test(k)).join();

  for (const [what, format, edit] of [['Customer Total, by the square', 'retail-quote', null], ['Customer Total, line by line', 'retail-quote', lineItem], ['Single Quote', 'single-quote', null]]) {
    await make(format, edit);
    ok('server PDF, ' + what + ': opens with no question', app.opened.length === 1 && app.opened[0].url && app.asked.length === 0, app.asked.map((a) => a.m).concat(app.toasts));
    const got = lacks({ paper: 'server', server: RENDER.printedOf(app.served), estimate: app.T.effectiveEstimate() });
    ok('…and lacks exactly what is listed for it: ' + (got || 'nothing'), got === knownOf('server'), got);
  }
  {
    await make('retail-quote', lineItem);
    ok('control: the line-by-line copy prints its lines, so they are really read', RENDER.printedOf(app.served).rows.filter((x) => /Ridge|Magnetic Nail Sweep/.test(x.desc)).length >= 2, RENDER.printedOf(app.served).rows);
  }
  for (const [what, format, edit, paper] of [['Customer Total drawn in the browser', 'retail-quote', null, 'quote'], ['Itemized copy, cash', 'insurance-scope', lineItem, 'itemized'], ['Itemized copy, by the square', 'insurance-scope', null, 'itemized'],
    ['Insurance scope', 'insurance-scope', insurance, 'itemized'], ['Claim version', 'claim-version', insurance, 'scope']]) {
    await make(format, edit, 'down');
    ok(what + ': opens with no question', app.opened.length === 1 && app.opened[0].html && app.asked.length === 0, app.asked.map((a) => a.m).concat(app.toasts));
    const got = app.opened[0] ? lacks({ paper, html: app.opened[0].html, estimate: app.T.effectiveEstimate() }) : 'not opened';
    ok('…and lacks exactly what is listed for it: ' + (got || 'nothing'), got === knownOf(paper), got);
  }
  {
    fill(app); app.server = 'old';
    await app.UI.finalize('retail-quote');
    ok('a server that sends no text back: the PDF is not judged on the screen copy\'s sentences', app.opened.length === 1 && app.asked.length === 0, app.asked);
  }
  {
    // The minimum: a small roof billed at the company's floor.
    app.W._companyProfile.pricing.minHouseSq = 15;
    const small = (st) => { st.measurements.rawSqft = 900; };
    for (const server of ['new', 'down']) {
      await make('retail-quote', small, server);
      ok('a small roof billed at the minimum prints its roof size (' + (server === 'new' ? 'server PDF' : 'browser copy') + ')', app.T.effectiveEstimate().roofMin.sq === 15 && app.opened.length === 1 && app.asked.length === 0, app.asked);
    }
    await make('insurance-scope', small);
    ok('the Itemized copy has no place for that size yet: said in a note, not asked', app.opened.length === 1 && app.asked.length === 0 && /roof size behind the minimum price/.test(app.toasts.join()), app.toasts);
    await make('insurance-scope', small);
    ok('…and the note is said once, not on every PDF', !/does not have/.test(app.toasts.join()), app.toasts);
    delete app.W._companyProfile.pricing.minHouseSq;
  }

  // The customer page's Export PDF: the real function, the real jsPDF.
  const exportFn = K.sliceFn(K.read('docs/pro/js/customer-bootstrap.module.js'), 'exportCustomerEstimate', { unique: true });
  const saved = [];
  const LEAD = { firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Cincinnati, OH 45202' };
  const customerExport = async (est) => {
    Object.assign(app, { toasts: [], asked: [] }); saved.length = 0;
    app.W.jspdf = { jsPDF: function (a, b, c) { const pdf = new jsPDF(a, b, c); pdf.save = (n) => saved.push(n); return pdf; } };
    app.W._customerEstimates = [est]; app.W._currentLead = LEAD;
    await vm.runInNewContext('(' + exportFn.replace(/^[^=]*=\s*/, '') + ')', { window: app.W, showToast: app.W.showToast, console, String })(est.id);
    return app;
  };
  const LOGGED = (items) => ({ id: 'est000001', title: 'Garage fascia repair', estimateNumber: 'T-1', estimateDate: '2026-12-29', tier: 'good', amount: 640, lineItems: items });
  {
    await customerExport(LOGGED([{ description: 'Replace the garage fascia board', qty: 1, amount: 640 }]));
    ok('customer page export, clean: saved with no question', saved.length === 1 && app.asked.length === 0, app.asked.concat(app.toasts));
    ok('…and the one thing it lacks is said in a note', /does not have the warranty sentence yet/.test(app.toasts.join()), app.toasts);
    app.answer = false;
    await customerExport(LOGGED([{ description: 'Replace the garage fascia board', qty: 1, amount: 640 }, { description: 'Haul away, bag and', qty: 1, amount: 0 }]));
    ok('customer page export with a $0.00 line cut short: asked, and going back saves nothing', saved.length === 0 && app.asked.length === 1 && /shows \$0\.00/.test(app.asked[0].m) && /looks cut off/.test(app.asked[0].m), app.asked);
    app.answer = true;
    // The rep picked what each line shows (estimate-line-view.js): only what prints is read.
    const PICKED = (lineView) => ({ id: 'est000002', title: 'Garage repair', estimateNumber: 'T-2', estimateDate: '2026-12-29', grandTotal: 640, lineView,
      rows: [{ code: 'A', desc: 'Replace the garage fascia board', qty: '1 EA', rate: '$640.00', total: 640, category: 'exterior' }, { code: 'B', desc: 'Haul away the old board', qty: '1 EA', rate: '$0.00', total: 0, category: 'disposal' }] });
    await customerExport(PICKED({ qty: true, unit: false, line: true, section: false }));
    ok('customer page export, line prices showing: a $0.00 line is asked about', app.asked.length === 1 && /"Haul away the old board" shows \$0\.00/.test(app.asked[0].m), app.asked.concat(app.toasts));
    await customerExport(PICKED({ qty: true, unit: false, line: false, section: false }));
    ok('customer page export, line prices switched off: nothing prints $0.00, so no question', saved.length === 1 && app.asked.length === 0, app.asked.concat(app.toasts));
  }

  // The classic builder's Export PDF: the real function and its own rows.
  let classic;
  {
    const src = K.read('docs/pro/js/estimates.js');
    const run = classic = async (rate, over) => {
      Object.assign(app, { toasts: [], asked: [], opened: [] });
      const box = { window: app.W, showToast: app.W.showToast, console, document: {}, selectedTier: 'better', TIER_RATES: { better: rate }, ROUND_TO_CENTS: 2500, tierLabel: () => 'Preferred',
        _toCents: (n) => Math.round(Number(n) * 100), _fromCents: (n) => n / 100, getLineItems: () => [],
        classicRatesStop: () => '',   // the stop before it (old-roof-rates-stop-2026-12-29.test.js), let through so the check itself is what answers
        estData: Object.assign({ grandTotal: 6660, sq: 20, addr: '100 Example St', owner: 'Pat Sample', mode: 'insurance', rows: [{ code: 'RFG SYS', desc: 'Preferred · turnkey per-square price', qty: '20.00 SQ', rate: '$' + rate + '/SQ', total: 6660 }] }, over) };
      await vm.runInNewContext('(' + K.sliceFn(src, 'exportEstimate') + ')', box)();
      return app;
    };
    await run(RATES.better);
    ok('classic export, clean: opens with no question', app.opened.length === 1 && app.asked.length === 0, app.asked.map((a) => a.m));
    const got = lacks({ paper: 'classic', html: app.opened[0].html, estimate: {} });
    ok('…and lacks exactly what is listed for it: ' + got, got === knownOf('classic'), got);
    await run(RATES.better - 40);
    ok('classic export at a rate that is not the saved one: asked', app.asked.length === 1 && /Preferred is priced at \$293 a square\. Your saved price is \$333/.test(app.asked[0].m), app.asked);
  }

  // The Proposal document.
  let proposal;
  {
    const G = app.W.NBDDocGen;
    const make2 = proposal = async (over) => {
      Object.assign(app, { toasts: [], asked: [], opened: [] });
      await G.generate('proposal', Object.assign({ homeownerName: 'Pat Sample', address: LEAD.address, totalPrice: 6660, warrantyTier: 'better', scopeItems: ['Remove the old roof'], lineItems: [{ description: 'Preferred roof', qty: 1, unit: 'JOB', unitPrice: 6660, total: 6660 }] }, over));
    };
    await make2();
    ok('proposal, clean: opens with no question', app.opened.length === 1 && app.asked.length === 0, app.asked.map((a) => a.m).concat(app.toasts));
    await make2({ lineItems: [{ description: 'Preferred roof', qty: 1, unit: 'JOB', unitPrice: 6660, total: 6660 }, { description: 'Skylight flashing', qty: 1, unit: 'EA', unitPrice: 0, total: 0 }] });
    ok('proposal with a $0.00 line: asked', app.asked.length === 1 && /"Skylight flashing" shows \$0\.00/.test(app.asked[0].m), app.asked);
    await make2({ _isBlankPreview: true, lineItems: [], totalPrice: '' });
    ok('a blank template preview is not checked', app.asked.length === 0);
  }

  section('11. The question, on made-up quotes that are wrong');
  const wrong = async (what, format, edit, re, server) => {
    fill(app, edit); app.answer = false; app.server = server || 'new';
    await app.UI.finalize(format);
    ok(what + ': asked, and going back keeps the PDF closed', app.asked.length === 1 && re.test(app.asked[0].m) && app.opened.length === 0, app.asked.map((a) => a.m).concat(app.toasts));
    if (process.env.SHOW && app.asked[0]) console.log(app.asked[0].m.replace(/^/gm, '      | '));
    fill(app, edit); app.server = server || 'new';
    await app.UI.finalize(format);
    ok('…and opening it anyway opens it', app.opened.length === 1, app.toasts);
  };
  const named = (name, price) => (st) => { app.UI.addCustomLine({ desc: name, amount: String(price) }); lineItem(st); };
  await wrong('the word "matching" in a line, server PDF', 'retail-quote', named('Install matching shingles on the rear slope', 500), /The word "matching"/);
  await wrong('a description cut short', 'retail-quote', named('Take down the old gutter and', 500), /looks cut off/);
  await wrong('a cost word in a line', 'insurance-scope', named('Skylight, supplier price plus labor', 500), /cost or margin/);
  await wrong('a permit line on a no-permit job', 'insurance-scope', (st) => { lineItem(st); st.permitNeeded = false; }, /^One thing to check on this estimate:\n\n1\. "Residential Building Permit \(Ohio\)" is on this estimate, but the job is marked as needing no permit/);
  {
    // The builder prices from the company's rates; one lost to a stale copy is what this looks for.
    const real = app.W.EstimateBuilderV2.calculateAllTiers;
    app.W.EstimateBuilderV2.calculateAllTiers = function () { const r = real.apply(this, arguments); r.better = Object.assign({}, r.better, { rate: 300 }); return r; };
    await wrong('a package priced off the saved rate', 'retail-quote', null, /Preferred is priced at \$300 a square\. Your saved price is \$333/);
    app.W.EstimateBuilderV2.calculateAllTiers = real;
    app.W._companyProfileLoaded = false;
    await wrong('saved prices not loaded', 'retail-quote', null, /saved prices have not loaded/);
    app.W._companyProfileLoaded = true;
    fill(app, (st) => { st.floorPerSq = { perSq: 25, fromTier: 'better' }; });
    await app.UI.finalize('retail-quote');
    ok('a raise the rep put on this estimate on purpose is not a wrong rate', app.opened.length === 1 && app.asked.length === 0, app.asked);
  }
  {
    // If the app's own dialog did not load there is only the browser's OK and Cancel: the question says what each does.
    const mine = app.W.nbdConfirm, said = [];
    app.W.nbdConfirm = undefined; app.W.confirm = (m) => { said.push(m); return false; };
    fill(app, named('Matching shingles', 5)); await app.UI.finalize('retail-quote');
    ok('without the app dialog: the browser box explains OK and Cancel, and Cancel keeps the PDF closed', said.length === 1 && /OK opens it anyway\. Cancel goes back so you can fix it\.$/.test(said[0]) && app.opened.length === 0, said);
    app.W.nbdConfirm = mine;
  }
  ok('the buttons say what they do', (fill(app, named('Matching shingles', 5)), await app.UI.finalize('retail-quote'), app.asked[0].o.confirmText === 'Open it anyway' && app.asked[0].o.cancelText === 'Go back and fix it'), app.asked);
  // Seen in a real browser: eight findings pushed both buttons off the screen, so the list scrolls inside the box.
  ok('a long list scrolls, so both buttons stay on the screen', /\.sa-msg\{[^}]*max-height:\d+vh;overflow:auto\}/.test(K.read('docs/pro/js/standalone-compat.js')));
  {
    fill(app, lineItem);
    await app.UI.finalize('internal-view');
    ok('the company\'s own Internal View is never checked', app.asked.length === 0 && app.opened.length === 1, app.toasts);
    const keep = app.W.NBDDocSendChecks;
    app.W.NBDDocSendChecks = null;
    fill(app); await app.UI.finalize('retail-quote');
    ok('a check that cannot run says so and does not hold the PDF', app.opened.length === 1 && /was not checked/.test(app.toasts.join()), app.toasts);
    app.W.NBDDocSendChecks = keep;
    const list = Array.from({ length: 11 }, (_, i) => row('Item ' + i, 1, '$0.00'));
    Object.assign(app, { asked: [] });
    await app.W.NBDEstimateCheck.clear({ paper: 'scope', text: 'No Big Deal Solutions LLC info@nobigdealwithjoedeal.com', rows: list });
    ok('a long list is cut at eight, with the count', /^11 things to check/.test(app.asked[0].m) && /And 3 more\.$/.test(app.asked[0].m), app.asked);
  }
  {
    const oak = boot('someOtherCompany');
    const f = oak.W.NBDEstimateCheck.factsOf({ paper: 'server', server: { text: '', rows: [] }, estimate: {} });
    ok('another company is never held to NBD\'s warranty sentence, name or email', f.needs.pledge === false && f.needs.entity === '' && f.needs.email === '', f.needs);
  }

  section('12. The check loads when a PDF is made, not with the page');
  {
    // The bundle lists are boot bytes, and the dashboard sits at its blocking-byte ceiling (dashboard-boot-budget).
    ok('it is in no bundle list', !/estimate-check/.test(K.read('docs/pro/js/script-loader.js')));
    const keep = app.W.NBDEstimateCheck, bad = { lineItems: [{ description: 'Skylight flashing', qty: 1, unit: 'EA', unitPrice: 0, total: 0 }] };
    const ways = {
      'the builder': async () => { fill(app, named('Matching shingles', 5)); app.answer = false; await app.UI.finalize('retail-quote'); },
      'the classic builder': async () => { app.answer = false; await classic(RATES.better - 40); },
      'the proposal': async () => { app.answer = false; await proposal(bad); },
    };
    for (const [who, go] of Object.entries(ways)) {
      const got = [];
      app.W.NBDEstimateCheck = undefined;
      app.W.ScriptLoader = { load: async (src) => { got.push(src); app.W.NBDEstimateCheck = keep; } };
      await go();
      ok(who + ' loads it on first use, then asks', got.join() === '/pro/js/estimate-check.js?v=1' && app.asked.length === 1 && app.opened.length === 0, [got, app.asked, app.toasts]);
      app.W.NBDEstimateCheck = undefined;
      const told = [];
      for (const load of [async () => {}, async () => { throw new Error('offline'); }]) {     // the real loader resolves on a failed fetch
        app.W.ScriptLoader = { load };
        await go();
        told.push(app.opened.length === 1 && /was not checked/.test(app.toasts.join()));
      }
      ok('…and when it cannot load, the PDF opens and the rep is told it was not checked', told.join() === 'true,true', app.toasts);
    }
    app.W.NBDEstimateCheck = keep; app.W.ScriptLoader = undefined; app.answer = true;
  }

  section('13. No false alarms');
  {
    const names = new Set(), seen = new Set();
    (function walk(v, d) {
      if (!v || typeof v !== 'object' || d > 7 || seen.has(v)) return;
      seen.add(v);
      Object.keys(v).forEach((k) => { if (/^(name|desc|description)$/.test(k) && typeof v[k] === 'string') names.add(v[k].trim()); else walk(v[k], d + 1); });
    })([app.W.NBD_XACT_CATALOG, app.W.EstimateBuilderV2.CATALOG, app.W.NBD_JOB_TEMPLATES, app.W.NBD_PRODUCTS], 0);
    const bad = [...names].filter((n) => find({ text: n, rows: [row(n, 1, '$5.00')], lines: [{ name: n }] }).length);
    ok(names.size + ' catalog and template names, none flagged', names.size > 500 && bad.length === 0, bad);
  }
  ok('the server reads with the same rules the screen does', K.read('functions/doc-send-checks.js') === K.read('docs/pro/js/doc-send-checks.js'));
  done();
})();
