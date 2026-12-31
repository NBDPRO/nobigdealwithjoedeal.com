/**
 * tests/estimate-two-copies-2026-12-10.test.js
 *
 * The two copies an estimate produces ("Itemized copy" and "Customer Total copy"), checked the way the app makes
 * them: the real builder state, the real pricing engines, the real finalize() click, the real server template with
 * the real render-pdf.js helpers. No hand-made estimate shapes: every estimate here comes out of the builder.
 *
 *   A. Customer Total copy: no price on any line, on screen and in the server PDF. The Itemized copy keeps them.
 *   B. Insurance additions: only on an insurance job, fed by fields the app really has, never a row of dashes.
 *   C. The Itemized copy of a cash job is not titled or worded as an insurance scope.
 *   D. The Itemized copy's Financial Summary adds up on every pricing path.
 *   E. Quantities: the Itemized copy does not call a waste-padded order quantity "measured", and "measured" is
 *      said only when a measurement report is attached (owner, 2026-12-15).
 *   F. A roof replacement that is not shingles gets the full scope block in words that fit the roof.
 *   G. The downloaded PDF keeps Acceptance, the badges and the closing band on one page (the print rules).
 *   H. No document names a "package table": that sentence was removed from the underlayment line (owner, 2026-12-15).
 *   I. "(measured)" on the first scope line only when a measurement report is attached: a typed area, a template default
 *      and a hand edit after the report print plain; the report's own area survives save, reopen and finalize.
 *   J. A Kentucky claim lead priced in Cash: both copies follow the job (insurance wording and the deposit rule).
 *
 * Checks read the PARSED documents (elements and their text), not the source files.
 * Needs functions/ deps (handlebars); it fails, not skips, without them.
 *
 * Run: node tests/estimate-two-copies-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags, cssRule } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const fileText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 400) : '')); }
}
function section(t) { console.log('\n' + t); }
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// ── The app, loaded the way the dashboard loads it ─────────────────────
const APP_FILES = ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'company-profile.js', 'tenant-rules.js', 'product-data.js',
  'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'estimate-scope-standard.js', 'form-numbers.js',
  'estimate-finalization.js', 'estimate-v2-ui.js'];

function makeWindow() {
  const byId = {}, made = [];
  function el(tag) {
    const classes = new Set();
    const node = { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, disabled: false, firstChild: null, checked: false,
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, setSelectionRange() {}, remove() {} };
    made.push(node);
    return node;
  }
  const document = { head: el('head'), body: el('body'), createElement: el, getElementById(id) { return byId[id] || null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
  const win = { localStorage, document, addEventListener() {}, removeEventListener() {} };
  win.window = win;
  const sandbox = { window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test', hostname: 'x' } };
  vm.createContext(sandbox);
  return { win, sandbox, made };
}

async function boot(profile) {
  const env = makeWindow();
  APP_FILES.forEach((f) => vm.runInContext(fileText('docs/pro/js/' + f), env.sandbox, { filename: f }));
  if (profile) await env.win._saveCompanyProfile(profile);
  // This browser holds the company's saved rates (the starters), so no roof quote stops (old-roof-rates-stop-2026-12-29).
  env.win._companyProfile.pricing.tierRates = Object.assign({}, env.win.NBD_ESTIMATE_CONFIG.TIER_RATES);
  return { W: env.win, UI: env.win.EstimateV2UI, V2: env.win.EstimateV2UI._test, EF: env.win.EstimateFinalization, made: env.made };
}

// A storm-claim reroof, the builder's default flow: these are catalog codes, the builder prices them.
const REROOF = ['LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS', 'RFG STRT', 'RFG DRPE-AL', 'RFG RIDG-ARC', 'RFG VLY-W', 'RFG PIPE-LD', 'RFG CHIM-STD',
  'RFG STPF-AL', 'RFG RIDG-VNT', 'RFG NAIL-LUMA', 'DSP 20YD', 'PRM RES-OH', 'LAB MOB', 'LAB DEMOB', 'LAB CLN-M', 'LAB PHOTO', 'LAB WALK', 'CUP IWS-E', 'CUP KICK'];
const NO_CLAIM = { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' };

// Put the builder in a known state, the way a rep's clicks would.
function fill(app, edit) {
  const st = app.UI.getState();
  st._reopenedClean = false; st._reopenedDoc = null; st.jobType = null; st.workKind = null;
  st.mode = 'line-item'; st.jobMode = 'insurance'; st.tier = 'better'; st.county = '';
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 2850, pitch: 6, waste: 1.15, ridgeLf: 60, eaveLf: 160, rakeLf: 120, valleyLf: 30, pipes: 3, chimneys: 1 });
  // The dumpster is typed at 0: the builder sizes one left alone to the roof (2026-12-28).
  st.scope = REROOF.map((code) => (code === 'DSP 20YD' ? { code, overrides: { qty: 0 } } : { code })); st.passThru = []; st.upgrades = []; st.minJobCharge = null;
  st.customer = { name: 'Pat Homeowner', address: '1 Main St, Cincinnati OH', phone: '555-0100', email: 'pat@example.test' };
  st.claim = { carrier: 'State Farm', number: 'CLM-1', adjuster: 'Alex Adjuster', dateOfLoss: '2026-05-01', deductible: 1000, acv: null, recoverableDepreciation: null, policyNumber: 'POL-7' };
  if (edit) edit(st);
  return st;
}
const asInsurance = null;
const asCashLineItem = (st) => { st.jobMode = 'cash'; st.claim = Object.assign({}, NO_CLAIM); };
const asCashPerSquare = (st) => { st.mode = 'per-sq'; st.jobMode = 'cash'; st.claim = Object.assign({}, NO_CLAIM); };

// One click on a copy button: what the viewer was handed and what the server was asked to print.
// serverDown: the renderPdf call fails, so the click falls back to the on-screen document in the viewer.
async function click(app, format, serverDown) {
  const asked = [], opened = [];
  app.W._functions = {};
  app.W._httpsCallable = (fns, name) => async (arg) => { asked.push({ name, arg }); if (serverDown) throw new Error('renderPdf is down');
    return { data: { ok: true, url: 'https://example.test/estimate.pdf', filename: arg.filename } }; };
  app.W.NBDDocViewer = { open: (o) => { opened.push(o); } };
  app.W.showToast = () => {};
  await app.UI.finalize(format);
  const call = asked[0] || null;
  return { estimate: app.V2.effectiveEstimate(), server: call ? call.arg : null, payload: call ? call.arg.payload : null, viewer: opened[0] || null,
    screen: opened[0] && opened[0].html ? parseTags(opened[0].html) : null };
}

// The server PDF body: the real template and helpers.
let Handlebars = null, RENDER = null;
try {
  try { Handlebars = require(path.join(ROOT, 'functions/node_modules/handlebars')); } catch (_) { Handlebars = require('handlebars'); }
  RENDER = require(path.join(ROOT, 'functions/render-pdf.js'));
  RENDER._registerPartialsOnce();
  RENDER._registerHelpersOnce();
} catch (e) { ok('functions/ deps load (handlebars, render-pdf.js)', false, e && e.message); }
const COMPANY = { isNbd: false, footerName: 'Test Roofing Co', name: 'Test Roofing Co', seal: 'TRC', affiliates: [] };
const serverDoc = (payload) => parseTags('<div id="pdf">' + Handlebars.compile(fileText('functions/print/templates/estimate.hbs'))(Object.assign({}, payload, { company: COMPANY })) + '</div>');

// A lead as the CRM stores it (lead form in crm-leads.js): Damage Type and, when the paperwork preflight asked, roof age.
const LEAD = { id: 'L1', firstName: 'Pat', lastName: 'Homeowner', address: '1 Main St, Cincinnati OH', damageType: 'Roof - Hail', roofAge: 14,
  insCarrier: 'State Farm', claimNumber: 'CLM-1', policyNumber: 'POL-7', dateOfLoss: '2026-05-01', adjusterName: 'Alex Adjuster', deductibleOrOwedByHO: 1000 };
// What prefillFromLead() leaves in the builder when the estimate is opened from that lead: the link, and the lead's
// claim fields in the claim box. It does this on a cash job too.
const fromLead = (st) => { st.customer.leadId = LEAD.id;
  st.claim = Object.assign({}, NO_CLAIM, { carrier: LEAD.insCarrier, number: LEAD.claimNumber, policyNumber: LEAD.policyNumber, dateOfLoss: LEAD.dateOfLoss, adjuster: LEAD.adjusterName, deductible: LEAD.deductibleOrOwedByHO }); };

// A measurement report entering the builder the way Auto-measure does it: applyMeasurementResult is the one place a vendor
// report is applied, and it stamps the report's own area (measurements.reportSqft). Returns false when the test seam
// does not expose it, so a missing seam fails its own gate instead of crashing the run.
function applyReport(app, m, meta) {
  if (typeof app.V2.applyMeasurementResult !== 'function') { app.UI.getState().measurements.rawSqft = m.rawSqft; return false; }
  app.V2.applyMeasurementResult(m, meta || {});
  return true;
}

const money = /\$\s?\d/;
const cellTexts = (scope, sel) => (scope ? scope.$$(sel) : []).map((c) => flat(c.text));
// A line the estimate carries at nothing: quantity 0 and no price of any kind.
const lineAtZero = (l) => l.quantity === 0 && !l.lineTotal && !l.retailTotal && !l.materialTotal && !l.laborTotal;
// Reading an Itemized copy: its labelled fields, its headings, every piece of text a reader sees, its summary rows.
const fieldsOf = (doc) => doc.$$('.field').map((x) => ({ label: flat((x.$('label') || {}).text), value: flat((x.$('.v') || {}).text) }));
const headings = (doc) => cellTexts(doc, 'h2');
const wordsOf = (doc) => cellTexts(doc, 'title, h2, label, .v, .badge, .doc-title, .doc-total-lbl, th, td, .cat-hdr, .sig-line, .terms, p, li').join(' \n ');
const cents = (t) => { const m = /(\d[\d,]*(?:\.\d+)?)/.exec(String(t)); if (!m) return null; const c = Math.round(parseFloat(m[1].replace(/,/g, '')) * 100); return /[−(-]/.test(String(t).replace(m[1], '')) ? -c : c; };
// The summary table's rows are the ones whose label cell spans five columns.
const summaryOf = (doc) => doc.$$('tr').map((tr) => { const tds = tr.$$('td'); return (tds.length === 2 && tds[0].attrs.colspan === '5') ? { label: flat(tds[0].text), value: flat(tds[1].text), grand: /grand-row/.test(tr.attrs.class || '') } : null; }).filter(Boolean);
const INSURANCE_WORDS = /insurance scope|insurance restoration|\bRCV\b|replacement cost|claim information|claim number|net claim|damage observed|xactimate|\binsured\b|\bcarrier\b|\badjuster\b|date of loss|deductible|depreciation|actual cash value|repair estimate|pre-loss|insurer/i;
// Does the money on an Itemized copy add up? Returns '' when it does, else what does not.
function footing(doc, est) {
  const rows = summaryOf(doc), find = (re) => rows.find((r) => re.test(r.label));
  const sub = find(/^Subtotal$/), tax = find(/^Sales Tax/), adj = find(/^(Rounding|Minimum Job Charge Adjustment)$/), grand = rows.find((r) => r.grand);
  if (!sub || !grand) return 'no Subtotal or no total row: ' + rows.map((r) => r.label).join(' | ');
  const c = (r) => (r ? cents(r.value) : 0);
  const bad = [];
  if (c(sub) + c(tax) + c(adj) !== c(grand)) bad.push('Subtotal ' + sub.value + ' + tax ' + (tax ? tax.value : '0') + ' + adjustment ' + (adj ? adj.value : '0') + ' is not the total ' + grand.value);
  if (c(grand) !== Math.round(est.total * 100)) bad.push('total row ' + grand.value + ' is not the estimate total ' + est.total);
  const lit = find(/^Line Item Total/), oh = find(/^Overhead/), pr = find(/^Profit/);
  const lineTotals = doc.$$('tbody tr').filter((tr) => !/cat-subtotal|grand-row/.test(tr.attrs.class || '') && tr.$$('td').length === 6).map((tr) => cents(flat(tr.$$('td')[5].text)));
  if (lit) {
    if (c(lit) + c(oh) + c(pr) !== c(sub)) bad.push('Line Item Total ' + lit.value + ' + Overhead ' + (oh && oh.value) + ' + Profit ' + (pr && pr.value) + ' is not the Subtotal ' + sub.value);
    const sum = lineTotals.reduce((a, b) => a + (b || 0), 0);
    if (Math.abs(sum - c(lit)) > lineTotals.length) bad.push('the printed line totals add to ' + (sum / 100) + ', not the Line Item Total ' + lit.value);
  } else if (lineTotals.some((v) => v !== null) || oh || pr) {
    bad.push('line prices or an O&P row print with no Line Item Total to add them to');
  }
  return bad.join('; ');
}

const dollars = (n) => { const c = Math.round(Number(n) * 100); return '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: c % 100 ? 2 : 0 }); };

(async () => {
  if (!Handlebars || !RENDER) { console.log('\n' + passed + ' passed, ' + failed + ' failed'); process.exit(1); }

  // ════════════════════════════════════════════════════════════════════
  section('A. Customer Total copy: no price on any line (screen and server PDF)');
  // ════════════════════════════════════════════════════════════════════
  for (const [label, edit] of [['insurance, priced by line', asInsurance], ['cash, priced by line', asCashLineItem]]) {
    const app = await boot({});
    fill(app, edit);
    const cust = await click(app, 'retail-quote');
    const est = cust.estimate;
    // The engine keeps a line the job has none of: step flashing on a roof with no wall, a dumpster size that does
    // not fit. Quantity 0, no price. That is not work included, so this copy (names only, no quantity) leaves it out.
    const atZero = est.lines.filter(lineAtZero), zeroNames = atZero.map((l) => l.name);
    const names = Array.from(new Set(est.lines.filter((l) => !lineAtZero(l)).map((l) => l.name)));
    ok(label + ': the click asked the server for the estimate PDF (gate)', !!cust.server && cust.server.template === 'estimate' && est.priceMode === 'line-item' && names.length > 10 && est.total > 5000,
      JSON.stringify([cust.server && cust.server.template, est.priceMode, names.length, est.total]));
    ok(label + ': the estimate carries lines at quantity 0 with no price, step flashing and a dumpster (gate)', ['RFG STPF-AL', 'DSP 20YD'].every((c) => atZero.some((l) => l.code === c)) && !zeroNames.some((n) => names.includes(n)),
      atZero.map((l) => l.code + ' ' + l.quantity).join(' | '));
    const lines = (cust.payload && cust.payload.lines) || [];
    ok(label + ': payload lists the work (gate for the negatives below)', lines.length === names.length && names.every((n) => lines.some((l) => l.description === n)), lines.length + ' of ' + names.length);
    ok(label + ': payload: a line at quantity 0 is not named as work included', !lines.some((l) => zeroNames.includes(l.description)), lines.map((l) => l.description).filter((d) => zeroNames.includes(d)).join(' | '));
    ok(label + ': payload: the Line Items tile counts the work, not the lines at zero', (cust.payload.stats.find((s) => s.label === 'Line Items') || {}).value === String(est.lines.length - atZero.length),
      JSON.stringify(cust.payload.stats.find((s) => s.label === 'Line Items')) + ' for ' + est.lines.length + ' lines, ' + atZero.length + ' at zero');
    const carriesPrice = lines.filter((l) => ['unitPrice', 'lineTotal', 'quantity', 'unit', 'code'].some((k) => k in l));
    ok(label + ': payload: no line carries a unit price, a line total, a quantity or a code', carriesPrice.length === 0, JSON.stringify(carriesPrice[0]));
    ok(label + ': payload: no Overhead & Profit row', !lines.some((l) => /overhead|profit/i.test(l.description)), lines.map((l) => l.description).filter((d) => /overhead|profit/i.test(d)).join(' | '));
    ok(label + ': payload: does not ask for line pricing, and the summary does not promise an itemized breakdown', cust.payload && cust.payload.linePricing !== true && !/itemized breakdown/i.test(cust.payload.summary.body), cust.payload && cust.payload.summary.body);

    const pdf = serverDoc(cust.payload);
    const table = pdf.$('table.estimate-lines');
    const rows = table ? table.$$('tbody tr') : [];
    ok(label + ': server PDF rendered with the scope list (gate)', /Pat Homeowner/.test(pdf.$('#pdf').text) && rows.length === names.length, rows.length + ' rows');
    const heads = cellTexts(table, 'thead th');
    ok(label + ': server PDF: no Qty, Unit, Unit Price or Line Total column', heads.length > 0 && !heads.some((h) => /qty|unit|price|total|code/i.test(h)), heads.join(' | '));
    const bodyCells = cellTexts(table, 'tbody td');
    ok(label + ': server PDF: no money on any scope row', bodyCells.length >= names.length && !bodyCells.some((t) => money.test(t)), bodyCells.filter((t) => money.test(t)).slice(0, 3).join(' | '));
    ok(label + ': server PDF: no Overhead & Profit row anywhere', !/overhead\s*(&|and)\s*profit/i.test(pdf.$('#pdf').text));
    ok(label + ': server PDF: every scope line is still named', names.every((n) => bodyCells.some((t) => t.indexOf(n) === 0)), names.filter((n) => !bodyCells.some((t) => t.indexOf(n) === 0)).join(' | '));
    ok(label + ': server PDF: a line at quantity 0 is not named', !zeroNames.some((n) => bodyCells.some((t) => t.indexOf(n) === 0)), zeroNames.filter((n) => bodyCells.some((t) => t.indexOf(n) === 0)).join(' | '));
    ok(label + ': server PDF: the Project Total and the Customer Total are the estimate total', flat(pdf.$('.total-amount').text) === dollars(est.total) && flat(pdf.$('.scope-box-total').text) === 'Customer Total: ' + dollars(est.total),
      flat(pdf.$('.total-amount').text) + ' | ' + flat(pdf.$('.scope-box-total') && pdf.$('.scope-box-total').text));
    const foot = cellTexts(table, 'tfoot td.totals-label');
    ok(label + ': server PDF: the subtotal still prints under the list', foot.indexOf('Subtotal') === 0, foot.join(' | '));

    const screen = cust.screen;
    const screenHeads = cellTexts(screen, 'th');
    const items = cellTexts(screen, 'li');
    ok(label + ': on-screen copy rendered and lists the work (gate)', !!screen && /Pat Homeowner/.test(screen.html) && names.every((n) => items.some((t) => t.indexOf(n) > -1)));
    ok(label + ': on-screen copy: no price column, no money on a scope line, no Overhead or Profit', !screenHeads.some((h) => /price|line total|material|labor|qty/i.test(h)) && !items.some((t) => money.test(t)) && !/overhead|profit/i.test(flat(screen.$('body').text)),
      screenHeads.join(' | '));
    ok(label + ': on-screen copy: a line at quantity 0 is not named', !zeroNames.some((n) => items.some((t) => t.indexOf(n) > -1)), zeroNames.filter((n) => items.some((t) => t.indexOf(n) > -1)).join(' | '));

    // The Itemized copy of the same estimate keeps every price.
    const item = await click(app, 'insurance-scope');
    const itemHeads = cellTexts(item.screen, 'th');
    const itemMoney = cellTexts(item.screen, 'td.num').filter((t) => money.test(t));
    ok(label + ': Itemized copy still shows Qty, Material, Labor and Line Total for every line', ['Qty', 'Material', 'Labor', 'Line Total'].every((h) => itemHeads.includes(h)) && itemMoney.length > names.length,
      itemHeads.join(' | ') + ' / ' + itemMoney.length + ' money cells');
    // A homeowner's cash copy carries overhead and profit in the line prices (2026-12-31); the insurer's copy keeps the two rows.
    const said = item.screen.$('body').text, both = /Overhead \(\d+%\)/.test(said) && /Profit \(\d+%\)/.test(said);
    ok(label + (edit ? ': Itemized copy names no overhead or profit, and prints the same total' : ': Itemized copy still shows overhead and profit, and the same total'),
      (edit ? !/overhead|profit|O&P/i.test(said) : both) && flat(item.screen.$('.doc-total-val').text) === dollars(est.total));
    const itemRows = item.screen.$$('tbody tr').map((tr) => tr.$$('td').map((td) => flat(td.text))).filter((tds) => tds.length === 6);
    ok(label + ': Itemized copy keeps the lines at zero, each with its 0 quantity beside it', atZero.every((l) => itemRows.some((tds) => tds[0] === l.code && /^0(\.0+)? /.test(tds[2]))),
      atZero.map((l) => (itemRows.find((tds) => tds[0] === l.code) || []).slice(0, 3).join(' / ')).join(' | '));
  }

  // When the server PDF cannot be made, the same click opens the on-screen copy instead. Its window title and its
  // download name must not call the Customer Total copy a "Retail Quote", the name the button no longer has.
  for (const [label, edit] of [['insurance, priced by line', asInsurance], ['cash, per square', asCashPerSquare]]) {
    const app = await boot({});
    fill(app, edit);
    const up = await click(app, 'retail-quote');
    const down = await click(app, 'retail-quote', true);
    ok(label + ': server PDF down: the click still opens the on-screen copy, with no PDF link (gate)', !!down.server && !!down.viewer && !down.viewer.url && !!down.screen && /Pat Homeowner/.test(down.screen.html) && !!up.viewer.url,
      JSON.stringify([!!down.server, down.viewer && down.viewer.url, up.viewer && up.viewer.url]));
    const chrome = [down.viewer.title, down.viewer.filename].join(' | ');
    ok(label + ': server PDF down: the title and the file name do not say Retail Quote', !/retail/i.test(chrome), chrome);
    ok(label + ': server PDF down: the title is the one the working path shows, Project Estimate', down.viewer.title.indexOf('Project Estimate') === 0 && up.viewer.title.indexOf('Project Estimate') === 0 && /^Project-Estimate-\d{4}-\d{2}-\d{2}\.pdf$/.test(down.viewer.filename), chrome + ' || ' + up.viewer.title);
  }

  // The template is the second lock: it prints a price only when the payload says this copy is itemized.
  {
    const app = await boot({});
    fill(app, asCashLineItem);
    // The Internal View itself opens on-screen only (2026-12-22); its payload is still the one itemized one.
    const internal = { payload: app.V2.buildEstimatePayload('internal-view', app.V2.effectiveEstimate(), { customer: app.UI.getState().customer, estimate: { number: 'E-1', date: '2026-12-22', preparedBy: 'Joe Deal' } }) };
    const priced = (internal.payload && internal.payload.lines) || [];
    ok('itemized payload (the Internal View) still carries unit prices, line totals and the O&P row (gate)', internal.payload && internal.payload.linePricing === true && priced.length > 10
      && priced.every((l) => typeof l.unitPrice === 'number' && typeof l.lineTotal === 'number') && priced.some((l) => /^Overhead & Profit/.test(l.description)));
    const pricedDoc = serverDoc(internal.payload);
    ok('...and the server PDF prints them for that copy', cellTexts(pricedDoc.$('table.estimate-lines'), 'thead th').join('|') === 'Code|Description|Qty|Unit|Unit Price|Line Total'
      && cellTexts(pricedDoc.$('table.estimate-lines'), 'tbody td.money').filter((t) => money.test(t)).length >= priced.length);
    // A browser tab that still runs the old script sends priced lines for the Customer Total copy and no flag.
    const stale = Object.assign({}, internal.payload); delete stale.linePricing;
    const staleDoc = serverDoc(stale);
    const staleCells = cellTexts(staleDoc.$('table.estimate-lines'), 'tbody td');
    ok('a payload with priced lines but no itemized flag prints the names and no prices', staleCells.length >= 10 && !staleCells.some((t) => money.test(t))
      && !cellTexts(staleDoc.$('table.estimate-lines'), 'thead th').some((h) => /price|total|qty/i.test(h)), staleCells.filter((t) => money.test(t)).slice(0, 3).join(' | '));
  }

  // A per-square estimate prices by package: the Customer Total copy shows the packages and still no line prices.
  {
    const app = await boot({});
    fill(app, asCashPerSquare);
    const cust = await click(app, 'retail-quote');
    ok('per-square: priced by package (gate)', cust.estimate.priceMode === 'per-sq' && cust.payload && Array.isArray(cust.payload.tierList) && cust.payload.tierList.length === 5);
    const pdf = serverDoc(cust.payload);
    ok('per-square: server PDF shows the five packages and no line table', pdf.$$('.tier-card').length === 5 && pdf.$('table.estimate-lines') === null && !/unit price|line total|overhead/i.test(pdf.$('#pdf').text));
    ok('per-square: on-screen copy shows no money on a scope line', cellTexts(cust.screen, 'li').length > 10 && !cellTexts(cust.screen, 'li').some((t) => money.test(t)));
    const zeroNames = cust.estimate.lines.filter(lineAtZero).map((l) => l.name);
    ok('per-square: on-screen copy does not name a line at quantity 0', zeroNames.length >= 2 && !zeroNames.some((n) => cellTexts(cust.screen, 'li').some((t) => t.indexOf(n) > -1)),
      zeroNames.length + ' at zero; named: ' + zeroNames.filter((n) => cellTexts(cust.screen, 'li').some((t) => t.indexOf(n) > -1)).join(' | '));
  }

  // A roof template carries every dumpster size and the engine keeps the ones the job does not use at quantity 0.
  // Saved, reopened and printed, the Customer Total copy names the work only.
  {
    const app = await boot({});
    const JT = app.W.JobTemplates;
    const saved = JT.buildEstimatePayload(JT.resolveSelection([{ templateId: 'jt_sp_designer_shingle_full' }], { jobMode: 'cash' }), { addr: '1 Main St, Cincinnati OH', owner: 'Pat Homeowner' });
    saved.id = 'est_zero_lines';
    app.W._estimates = [saved];
    app.V2.rehydrateFromSaved(saved.id);
    const cust = await click(app, 'retail-quote');
    const est = cust.estimate, atZero = est.lines.filter(lineAtZero), zeroNames = atZero.map((l) => l.name);
    const work = Array.from(new Set(est.lines.filter((l) => !lineAtZero(l)).map((l) => l.name)));
    ok('reopened roof template: priced by line, with dumpster sizes it does not use at quantity 0 (gate)', saved.builder === 'template' && est.priceMode === 'line-item' && est.total > 5000 && work.length > 10
      && atZero.filter((l) => /^DSP /.test(l.code)).length >= 2 && !zeroNames.some((n) => work.includes(n)), atZero.map((l) => l.code + ' ' + l.quantity).join(' | '));
    const pdfRows = cellTexts(serverDoc(cust.payload).$('table.estimate-lines'), 'tbody td');
    const items = cellTexts(cust.screen, 'li');
    ok('reopened roof template: the PDF names the work and no line at quantity 0', pdfRows.length === work.length && work.every((n) => pdfRows.some((t) => t.indexOf(n) === 0)) && !zeroNames.some((n) => pdfRows.some((t) => t.indexOf(n) === 0)),
      pdfRows.length + ' rows for ' + work.length + ' lines of work; named at zero: ' + zeroNames.filter((n) => pdfRows.some((t) => t.indexOf(n) === 0)).join(' | '));
    ok('reopened roof template: the on-screen copy names the work and no line at quantity 0', work.every((n) => items.some((t) => t.indexOf(n) > -1)) && !zeroNames.some((n) => items.some((t) => t.indexOf(n) > -1)),
      zeroNames.filter((n) => items.some((t) => t.indexOf(n) > -1)).join(' | '));
  }

  // ════════════════════════════════════════════════════════════════════
  section('B. Insurance additions: only on an insurance job, from fields the app really has');
  // ════════════════════════════════════════════════════════════════════
  const ADDITION_LABELS = ['Cause of loss', 'Damage type', 'Claimed amount', 'Roof age', 'Policy notes'];
  const additions = (doc) => fieldsOf(doc).filter((x) => ADDITION_LABELS.includes(x.label));
  {
    // An insurance job opened from a lead: the lead has a Damage Type and a roof age.
    const app = await boot({});
    fill(app, fromLead);
    app.W._leads = [LEAD];
    const item = await click(app, 'insurance-scope');
    ok('insurance job: the Itemized copy rendered as an insurance scope (gate)', !!item.screen && item.estimate.mode === 'insurance' && headings(item.screen).includes('Claim Information'));
    const rows = additions(item.screen);
    ok('insurance job: the "Repair Estimate" block prints', headings(item.screen).includes('Repair Estimate'), headings(item.screen).join(' | '));
    ok('insurance job: it prints what the lead has: damage type and roof age', rows.some((r) => r.label === 'Damage type' && r.value === 'Roof - Hail') && rows.some((r) => r.label === 'Roof age' && r.value === '14 years'), JSON.stringify(rows));
    ok('insurance job: no row prints without a value (no dashes)', rows.length > 0 && rows.every((r) => r.value && !/^[—–-]+$/.test(r.value)), JSON.stringify(rows));
    ok('insurance job: nothing the app does not collect is printed (cause of loss, claimed amount, policy notes)', !rows.some((r) => /Cause of loss|Claimed amount|Policy notes/.test(r.label)), JSON.stringify(rows));
    const cust = await click(app, 'retail-quote');
    ok('insurance job: the block stays off the Customer Total copy', !!cust.screen && !headings(cust.screen).includes('Repair Estimate'));
  }
  {
    // An insurance job with no date of loss yet and no lead: still an insurance job.
    const app = await boot({});
    fill(app, (st) => { st.claim = Object.assign({}, NO_CLAIM, { carrier: 'State Farm' }); });
    const item = await click(app, 'insurance-scope');
    ok('insurance job, no date of loss: the block still prints (it follows the job, not one field)', item.estimate.mode === 'insurance' && headings(item.screen).includes('Repair Estimate'), headings(item.screen).join(' | '));
    ok('insurance job, no date of loss: and it prints no empty rows', additions(item.screen).length === 0, JSON.stringify(additions(item.screen)));
  }
  {
    // A cash job opened from a lead that has claim details on file.
    const app = await boot({});
    fill(app, (st) => { st.jobMode = 'cash'; fromLead(st); });
    app.W._leads = [LEAD];
    const item = await click(app, 'insurance-scope');
    ok('cash job from a lead with a date of loss: rendered, and the claim box really holds the date (gate)', !!item.screen && item.estimate.mode === 'cash' && app.UI.getState().claim.dateOfLoss === '2026-05-01');
    ok('cash job: no "Repair Estimate" block and no insurance rows', !headings(item.screen).includes('Repair Estimate') && additions(item.screen).length === 0, headings(item.screen).join(' | ') + ' / ' + JSON.stringify(additions(item.screen)));
  }

  // ════════════════════════════════════════════════════════════════════
  section('C. The Itemized copy of a cash job is not an insurance scope');
  // ════════════════════════════════════════════════════════════════════
  {
    const app = await boot({});
    // The lead's carrier, claim number, date of loss and deductible sit in the claim box. The scope is the same
    // reroof without its one insurance line ("Photo Documentation (Insurance)"): a line's own name is the rep's choice.
    fill(app, (st) => { st.jobMode = 'cash'; fromLead(st); st.scope = REROOF.filter((c) => c !== 'LAB PHOTO').map((code) => ({ code })); });
    app.W._leads = [LEAD];
    const item = await click(app, 'insurance-scope');
    const est = item.estimate, doc = item.screen;
    ok('cash job: the Itemized copy rendered for the customer (gate)', !!doc && est.mode === 'cash' && est.priceMode === 'line-item' && est.lines.length >= REROOF.length - 1 && /Pat Homeowner/.test(wordsOf(doc)));
    const hit = INSURANCE_WORDS.exec(wordsOf(doc));
    ok('cash job: no insurance wording anywhere in the document', !hit, hit && hit[0]);
    const chrome = [item.viewer.title, item.viewer.filename].join(' | ');
    ok('cash job: the viewer title and the file name do not say insurance', !/insurance/i.test(chrome) && /itemized/i.test(chrome), chrome);
    const fields = fieldsOf(doc);
    ok('cash job: it names the customer, the property and who prepared it', ['Customer', 'Property Address', 'Prepared By'].every((l) => fields.some((x) => x.label === l && x.value && x.value !== '—')), JSON.stringify(fields));
    ok('cash job: it is still the itemized copy: every line with quantity, material, labor and line total', ['Qty', 'Material', 'Labor', 'Line Total'].every((h) => cellTexts(doc, 'th').includes(h)) && cellTexts(doc, 'td.num').filter((t) => money.test(t)).length > est.lines.length);
    ok('cash job: the header total and the summary total are the estimate total', flat(doc.$('.doc-total-val').text) === dollars(est.total) && footing(doc, est) === '', footing(doc, est));
    ok('cash job: the customer signs as the customer', cellTexts(doc, '.sig-line').some((t) => /^Customer \/ Property Owner/.test(t)), cellTexts(doc, '.sig-line').join(' | '));
  }
  {
    // The insurance job keeps its insurance scope.
    const app = await boot({});
    fill(app, asInsurance);
    const item = await click(app, 'insurance-scope');
    const doc = item.screen, rows = summaryOf(doc);
    ok('insurance job: still titled Insurance Scope, with Claim Information, RCV and the net claim', flat(doc.$('.doc-title').text) === 'Insurance Scope' && headings(doc).includes('Claim Information')
      && rows.some((r) => r.grand && /RCV/.test(r.label)) && rows.some((r) => r.label === 'NET CLAIM') && /insurance scope/i.test(item.viewer.title), rows.map((r) => r.label).join(' | '));
  }

  // ════════════════════════════════════════════════════════════════════
  section('D. The Itemized copy adds up on every pricing path');
  // ════════════════════════════════════════════════════════════════════
  const FEE = { code: 'SVC MEASURE-RPT', desc: 'Aerial measurement report', amount: 75, source: 'measurement' };
  const UPGRADE = { code: 'UPG LG-AR', desc: 'Upgrade: gutter guard', quantity: 145, unit: 'LF', unitPrice: 12.5, retailTotal: 1812.5, upgradeCents: 181250, category: 'Upgrades', upgrade: true };
  // The delivery line is the one catalog line with a fixed customer price: $150 a job with overhead and profit in it,
  // so its row is $125 at the default 10% + 10%. It is not its cost plus the material markup.
  const withDelivery = (st) => { st.scope = st.scope.concat([{ code: 'MAT DEL' }]); };
  const deliveryAt125 = (e) => e.lines.some((l) => l.code === 'MAT DEL' && l.fixedRetail === 150 && Math.abs(l.retailTotal - 125) < 1e-9 && l.materialTotal === 275);
  const PATHS = [
    // label, the pricing path it must land on, the builder edit, and proof the edit really reached the price
    ['insurance, by line', 'line-item', null, (e) => e.mode === 'insurance'],
    ['insurance, by line, with a pass-through fee', 'line-item', (st) => { st.passThru = [FEE]; }, (e) => e.lines.some((l) => l.code === FEE.code && l.lineTotal === 75)],
    ['insurance, with the per-square switch on (prices by line)', 'line-item', (st) => { st.mode = 'per-sq'; }, (e) => e.mode === 'insurance'],
    ['cash, by line', 'line-item', asCashLineItem, (e) => e.mode === 'cash'],
    ['cash, by line, with a pass-through fee', 'line-item', (st) => { asCashLineItem(st); st.passThru = [FEE]; }, (e) => e.lines.some((l) => l.code === FEE.code && l.lineTotal === 75)],
    ['insurance, by line, with the fixed-price delivery line', 'line-item', withDelivery, (e) => e.mode === 'insurance' && deliveryAt125(e)],
    ['cash, by line, with the fixed-price delivery line', 'line-item', (st) => { asCashLineItem(st); withDelivery(st); }, (e) => e.mode === 'cash' && deliveryAt125(e)],
    ['cash, by line, with an upgrade', 'line-item', (st) => { asCashLineItem(st); st.upgrades = [UPGRADE]; }, (e) => e.upgradeCents === 181250 && e.lines.some((l) => l.code === UPGRADE.code)],
    ['cash, by line, small job lifted to the job minimum', 'line-item', (st) => { asCashLineItem(st); st.scope = [{ code: 'RFG PIPE-LD' }]; st.minJobCharge = 2500; }, (e) => e.minJobApplied === true && e.total === 2500],
    ['cash, per square (economy)', 'per-sq', (st) => { asCashPerSquare(st); st.tier = 'economy'; }, (e) => e.tier === 'economy'],
    ['cash, per square (better)', 'per-sq', asCashPerSquare, (e) => e.tier === 'better'],
    ['cash, per square (beyond)', 'per-sq', (st) => { asCashPerSquare(st); st.tier = 'beyond'; }, (e) => e.tier === 'beyond'],
    ['cash, per square, with a pass-through fee', 'per-sq', (st) => { asCashPerSquare(st); st.passThru = [FEE]; }, (e) => e.lines.some((l) => l.code === FEE.code && l.lineTotal === 75)],
    ['cash, per square, small roof lifted to the job minimum', 'per-sq', (st) => { asCashPerSquare(st); st.measurements.rawSqft = 150; }, (e) => e.minJobApplied === true && e.total === 2500],
  ];
  for (const [label, priceMode, edit, proof] of PATHS) {
    const app = await boot({});
    fill(app, edit);
    const item = await click(app, 'insurance-scope');
    const est = item.estimate, doc = item.screen;
    const names = Array.from(new Set(est.lines.map((l) => l.name)));
    const said = cellTexts(doc, 'td');
    ok(label + ': rendered on the expected pricing path, and every line is listed (gate)', !!doc && est.priceMode === priceMode && proof(est) && est.total > 0 && names.length > 0 && names.every((n) => said.some((t) => t.indexOf(n) === 0)),
      est.priceMode + ' / tier ' + est.tier + ' / total ' + est.total + ' / min job ' + est.minJobApplied + ' / ' + names.filter((n) => !said.some((t) => t.indexOf(n) === 0)).join(' | '));
    ok(label + ': the money adds up to the total', footing(doc, est) === '', footing(doc, est));
    ok(label + ': the header total is the estimate total', flat(doc.$('.doc-total-val').text) === dollars(est.total), flat(doc.$('.doc-total-val').text) + ' vs ' + dollars(est.total));
  }
  {
    // Per square: the price is the package, so the copy says so and still lists every line with its quantity.
    const app = await boot({});
    fill(app, asCashPerSquare);
    const item = await click(app, 'insurance-scope');
    const doc = item.screen, heads = cellTexts(doc, 'th');
    ok('per square: lines keep their code and quantity; no per-line price is printed', heads.includes('Qty') && heads.includes('Code') && !heads.some((h) => /material|labor|line total/i.test(h))
      && !doc.$$('tbody tr').some((tr) => tr.$$('td').length !== 2 && tr.$$('td').some((td) => money.test(td.text)) && !tr.$$('td')[0].attrs.colspan), heads.join(' | '));
    ok('per square: the summary starts from the package price, not from an overhead and profit ladder', !summaryOf(doc).some((r) => /Line Item Total|Overhead|Profit/.test(r.label)) && summaryOf(doc).some((r) => r.label === 'Subtotal'), summaryOf(doc).map((r) => r.label).join(' | '));
    ok('per square: the copy says the price is set by the package', /priced (by|per) (the )?(package|square)/i.test(wordsOf(doc)));
  }
  {
    // The delivery row itself: one price across the row, and it is the row the summary was built on.
    const app = await boot({});
    fill(app, (st) => { asCashLineItem(st); withDelivery(st); });
    const item = await click(app, 'insurance-scope');
    const row = item.screen.$$('tbody tr').map((tr) => tr.$$('td')).find((tds) => tds.length === 6 && /^Material Delivery/.test(flat(tds[1].text)));
    // $125.00 plus its share of the 20% overhead and profit, which a cash copy carries in its lines (2026-12-31).
    ok('built by line: the delivery row prints its $125.00 price with overhead and profit in it, not its cost marked up', deliveryAt125(item.estimate) && !!row && flat(row[3].text) === '$150.00' && flat(row[5].text) === '$150.00',
      row ? row.map((td) => flat(td.text)).join(' | ') : 'no delivery row');
  }
  // Every roof-replacement template carries that delivery line. A template estimate is saved, then reopened in the
  // builder, and a reopened estimate replays its saved rows: the Itemized copy of one has to add up as well.
  for (const [label, id] of [['asphalt reroof template', 'jt_fr_asphalt_good'], ['standing seam metal template', 'jt_sp_standing_seam_full'], ['TPO flat roof template', 'jt_sp_tpo_flat_full']]) {
    const app = await boot({});
    const JT = app.W.JobTemplates;
    const saved = JT.buildEstimatePayload(JT.resolveSelection([{ templateId: id }], { jobMode: 'cash' }), { addr: '1 Main St, Cincinnati OH', owner: 'Pat Homeowner' });
    saved.id = 'est_' + id;
    app.W._estimates = [saved];
    app.V2.rehydrateFromSaved(saved.id);
    const item = await click(app, 'insurance-scope');
    const est = item.estimate, doc = item.screen;
    const row = doc ? doc.$$('tbody tr').map((tr) => tr.$$('td')).find((tds) => tds.length === 6 && /^Material Delivery/.test(flat(tds[1].text))) : null;
    // The jt_fr_* roofs are priced on the per-square tier rates (Joe 2026-12-19): one package row carries the price
    // and the delivery line is included in it, printed "Included".
    const pkgRoof = /^jt_fr_/.test(id);
    ok(label + ': reopened from its saved rows, priced by line, with the delivery line on it (gate)', saved.builder === 'template' && est.priceMode === 'line-item' && est.total > 5000
      && est.lines.some((l) => l.code === 'MAT DEL' && Math.abs(l.retailTotal - (pkgRoof ? 0 : 125)) < 1e-9 && l.materialTotal === 275) && !!row, est.priceMode + ' / total ' + est.total);
    ok(label + ': the money adds up to the total', footing(doc, est) === '', footing(doc, est));
    if (pkgRoof) ok(label + ': the delivery row prints "Included" in the package', !!row && flat(row[3].text) === '—' && flat(row[5].text) === 'Included', row ? row.map((td) => flat(td.text)).join(' | ') : 'no delivery row');
    else ok(label + ': the delivery row prints its $125.00 price with overhead and profit in it', !!row && flat(row[3].text) === '$150.00' && flat(row[5].text) === '$150.00', row ? row.map((td) => flat(td.text)).join(' | ') : 'no delivery row');
  }

  // ════════════════════════════════════════════════════════════════════
  section('E. Quantities: an order quantity is not called measured, and "measured" needs a report');
  // ════════════════════════════════════════════════════════════════════
  // The harness types 2850 sq ft into the builder: no measurement report is attached. Then a report is applied.
  for (const [label, edit] of [['insurance', asInsurance], ['cash', asCashLineItem]]) {
    const app = await boot({});
    fill(app, edit);
    const item = await click(app, 'insurance-scope');
    const est = item.estimate, doc = item.screen, words = wordsOf(doc);
    const tearOff = doc.$$('tbody tr').map((tr) => tr.$$('td')).find((tds) => tds.length === 6 && /^Tear Off/.test(flat(tds[1].text)));
    // The roof measures 28.5 squares. On a cash copy the tear-off line carries the 15% waste factor: 32.78 squares.
    // On an insurance scope it is the squares measured (Joe, 2026-12-28), and the note says so.
    const ins = label === 'insurance';
    ok(label + (ins ? ': the tear-off line prints the squares without waste, 28.5 SQ, and the note says so' : ': the tear-off line prints the order quantity, 32.78 SQ, not the measured 28.5 (gate)'), /modified bitumen, is counted on the squares without waste/.test(words) === ins && est.context.rawSqft === 2850 && est.context.waste === 1.15 && !!tearOff && (ins ? /^28\.50? SQ$/ : /^32\.78 SQ$/).test(flat(tearOff[2].text)), tearOff && flat(tearOff[2].text));
    ok(label + ': nothing on the copy calls its quantities measured', !/measured quantit/i.test(words), (/[^.]*measured quantit[^.]*/i.exec(words) || [''])[0]);
    ok(label + ': no report attached (the area was typed): it states the roof area used and that roof-area quantities include the waste factor', /Roof area used for this estimate: 28\.5 squares/.test(words) && /include 15% for waste/.test(words), (/[^.\n]*roof area[^\n]*/i.exec(words) || ['(no such sentence)'])[0]);
    ok(label + ': ...and calls the area measured nowhere: not "Measured roof area", not "(measured)"', !/Measured roof area|\(measured\)/i.test(words), (/[^.\n]*measured[^\n]*/i.exec(words) || [''])[0]);
  }
  for (const [label, edit] of [['insurance', asInsurance], ['cash', asCashLineItem]]) {
    const app = await boot({});
    fill(app, edit);
    const seam = applyReport(app, { rawSqft: 2850, pitch: '6/12' });
    ok(label + ': a measurement report can be applied through the builder\'s test seam (gate)', seam === true && app.UI.getState().measurements.reportSqft === 2850 && app.UI.getState().measurements.rawSqft === 2850, JSON.stringify([seam, app.UI.getState().measurements.reportSqft]));
    const item = await click(app, 'insurance-scope');
    const words = wordsOf(item.screen);
    ok(label + ': a report is attached: it states the measured roof area and the waste factor', /Measured roof area: 28\.5 squares/.test(words) && /include 15% for waste/.test(words) && !/Roof area used for this estimate/.test(words), (/[^.\n]*roof area[^\n]*/i.exec(words) || ['(no such sentence)'])[0]);
    ok(label + ': ...and still calls no order quantity measured', !/measured quantit/i.test(words));
  }
  {
    // No roof measurement: nothing is claimed.
    const app = await boot({});
    fill(app, (st) => { asCashLineItem(st); st.measurements.rawSqft = 0; st.scope = [{ code: 'RFG PIPE-LD' }]; });
    const item = await click(app, 'insurance-scope');
    ok('no roof measurement: no measured-area sentence is printed', !!item.screen && !/Measured roof area/.test(wordsOf(item.screen)));
  }
  {
    // The builder's own button says what the copy holds.
    const app = await boot({});
    await app.UI.open({});
    const host = app.made.find((n) => /data-arg="insurance-scope"/.test(n.innerHTML));
    const btn = host ? parseTags('<div>' + host.innerHTML + '</div>').$('button[data-arg="insurance-scope"]') : null;
    ok('the Itemized copy button is on the builder (gate)', !!btn && /Itemized copy/.test(btn.text));
    ok('its hint does not promise measured quantities', !!btn && !!btn.attrs.title && !/measured/i.test(btn.attrs.title), btn && btn.attrs.title);
  }

  // ════════════════════════════════════════════════════════════════════
  section('F. A roof that is not shingles: the full scope block, in words that fit the roof');
  // ════════════════════════════════════════════════════════════════════
  // The scope block as a reader sees it, on screen (.scope-cover) and in the server PDF (.scope-box).
  const scopeBlockOf = (doc) => ({ cover: flat((doc.$('.scope-cover') || doc.$('.scope-box') || {}).text), lines: cellTexts(doc, '.scope-list li') });
  const SHINGLE_TALK = /shingle|starter|nailing pattern|^Nailing:/i;
  // A job-template estimate the way the app makes one: the template library prices and saves it, the Estimates
  // list reopens it in the builder, and the rep clicks the Customer Total copy.
  async function templateCopy(id) {
    const app = await boot({});
    const JT = app.W.JobTemplates;
    const saved = JT.buildEstimatePayload(JT.resolveSelection([{ templateId: id }], { jobMode: 'cash' }), { addr: '1 Main St, Cincinnati OH', owner: 'Pat Homeowner' });
    saved.id = 'est_' + id;
    app.W._estimates = [saved];
    app.V2.rehydrateFromSaved(saved.id);
    const cust = await click(app, 'retail-quote');
    return { saved, est: cust.estimate, screen: scopeBlockOf(cust.screen), pdf: scopeBlockOf(serverDoc(cust.payload)) };
  }
  for (const [label, id] of [['standing seam metal', 'jt_sp_standing_seam_full'], ['screw-down metal', 'jt_sp_exposed_fastener_metal'], ['TPO flat roof', 'jt_sp_tpo_flat_full'],
    ['modified bitumen low slope', 'jt_sp_modbit_lowslope'], ['cedar shake', 'jt_sp_cedar_shake_replacement']]) {
    const t = await templateCopy(id);
    ok(label + ': a real roof-replacement template, reopened and printed with the full block (gate)', t.saved.builder === 'template' && t.saved.sourceTemplates.join() === id && t.saved.warrantyKind === 'roof'
      && t.est.total > 5000 && t.screen.lines.length >= 10 && t.pdf.lines.length >= 10 && /roof replacement/i.test(t.screen.cover), JSON.stringify([t.saved.warrantyKind, t.est.total, t.screen.lines.length, t.pdf.lines.length]));
    const bad = [t.screen.cover].concat(t.screen.lines, [t.pdf.cover], t.pdf.lines).filter((x) => SHINGLE_TALK.test(x));
    ok(label + ': no shingle wording in the scope block, on screen or in the PDF', bad.length === 0, bad.map((x) => x.slice(0, 90)).join(' || '));
    ok(label + ': it still says how the roofing is fastened, what goes under it and what is replaced', ['Fastening:', 'Underlayment', 'Flashings'].every((w) => t.screen.lines.some((l) => l.indexOf(w) === 0)) && /product color/.test(t.screen.cover),
      t.screen.lines.map((l) => l.split(':')[0]).join(' | '));
    ok(label + ': screen and PDF print the same block', t.screen.lines.join('|') === t.pdf.lines.join('|') && t.pdf.cover.indexOf(t.screen.cover.split(' Customer Total')[0]) === 0);
  }
  for (const [label, id] of [['asphalt reroof', 'jt_fr_asphalt_better'], ['designer shingle', 'jt_sp_designer_shingle_full']]) {
    const t = await templateCopy(id);
    ok(label + ': a shingle roof keeps the shingle wording', t.saved.warrantyKind === 'roof' && t.screen.lines.some((l) => /^Nailing: Shingles are fastened/.test(l)) && /shingle color/.test(t.screen.cover)
      && t.screen.lines.some((l) => /^Flashings, vents, pipe boots, ridge and starter:/.test(l)) && t.screen.lines.join('|') === t.pdf.lines.join('|'), t.screen.lines.map((l) => l.split(':')[0]).join(' | '));
  }
  {
    // The same rule for an estimate built line by line in the builder: a standing seam scope, then the shingle reroof.
    const app = await boot({});
    fill(app, (st) => { asCashLineItem(st); st.scope = ['LAB TO1', 'RFG METAL-SS24', 'RFG SYN', 'RFG IWS', 'RFG DRPE-AL', 'DSP 20YD', 'LAB CLN-M'].map((code) => ({ code })); });
    const metal = await click(app, 'retail-quote');
    const mb = scopeBlockOf(metal.screen), mp = scopeBlockOf(serverDoc(metal.payload));
    ok('built by line, standing seam: priced with a metal line and no shingle line (gate)', metal.estimate.lines.some((l) => l.code === 'RFG METAL-SS24' && l.lineTotal > 0) && mb.lines.length >= 10);
    ok('built by line, standing seam: no shingle wording, on screen or in the PDF', ![mb.cover, mp.cover].concat(mb.lines, mp.lines).some((x) => SHINGLE_TALK.test(x)), mb.lines.filter((x) => SHINGLE_TALK.test(x)).join(' || ') + ' ' + mb.cover);
    fill(app, asCashLineItem);
    const shingle = scopeBlockOf((await click(app, 'retail-quote')).screen);
    ok('built by line, shingle reroof: the shingle wording stays', shingle.lines.some((l) => /^Nailing: Shingles are fastened/.test(l)) && /shingle color/.test(shingle.cover));
  }

  // ════════════════════════════════════════════════════════════════════
  section('G. Downloaded PDF: Acceptance, the badges and the closing band stay on one page');
  // ════════════════════════════════════════════════════════════════════
  // The estimate PDF ended on a page that held only the closing band (or the badges and the band) whenever the
  // page before filled up at the badges. What keeps the three together is a set of print rules, and only a
  // browser can show the pages they make: that was checked by printing 20 real estimates on the renderer's own
  // Chromium build (session note, 2026-12-10: 7 ended on a band-only page before, none after). What is checked
  // here is the rules themselves, read as parsed declarations from the document render-pdf.js builds: they are
  // on the estimate, on all three blocks, and on no other document type.
  {
    const app = await boot({});
    fill(app, asCashPerSquare);
    const call = (await click(app, 'retail-quote')).server;
    const built = await RENDER.buildDocHtml(call.template, call.payload, null);
    const page = parseTags(built.html);
    const sheet = page.$$('style').map((s) => s.text).join('\n');
    const rule = (sel) => cssRule(sheet, sel) || {};
    const at = (sel) => (page.$(sel) || {}).start;
    ok('the estimate PDF is built by render-pdf.js and ends with Acceptance, then the closing band (gate)', call.template === 'estimate' && at('.sig-block') > 0 && at('.doc-band-bottom') > at('.sig-block') && sheet.length > 10000,
      JSON.stringify([call.template, at('.sig-block'), at('.doc-band-bottom'), sheet.length]));
    ok('Acceptance may not be the last block on a page', rule('.sig-block')['break-after'] === 'avoid' && rule('.sig-block')['break-inside'] === 'avoid', JSON.stringify(rule('.sig-block')));
    ok('the badge row stays whole, with Acceptance above it and the band below it', ['break-before', 'break-after', 'break-inside'].every((p) => rule('.affiliates')[p] === 'avoid'), JSON.stringify(rule('.affiliates')));
    ok('the closing band may not start a page', rule('.doc-band-bottom')['break-before'] === 'avoid' && rule('.doc-band-bottom')['break-inside'] === 'avoid', JSON.stringify(rule('.doc-band-bottom')));
    // The band sits after </main>. Chromium only honours the rules above between blocks that are siblings.
    ok('<main> makes no box of its own, so the three blocks are siblings when the page is laid out', rule('main').display === 'contents', JSON.stringify(rule('main')));
    const others = Object.keys(RENDER.TEMPLATES).filter((k) => k !== 'estimate');
    const touched = others.filter((k) => { const css = RENDER._loadTemplateCss(k); return ['main', '.sig-block', '.affiliates', '.doc-band-bottom'].some((sel) => { const r = cssRule(css, sel) || {}; return r.display || Object.keys(r).some((p) => /^break-/.test(p)); }); });
    ok('no other document type gets these rules', others.length >= 7 && touched.length === 0, others.join(',') + ' | touched: ' + touched.join(','));
  }

  // ════════════════════════════════════════════════════════════════════
  section('H. No document names a package table: the sentence was removed from the underlayment line');
  // ════════════════════════════════════════════════════════════════════
  // "The product for your package is named in the package table." used to be added to the underlayment line on the one
  // copy that shows package cards (the Customer Total copy of a per-square cash estimate). The owner removed it
  // (2026-12-15), so every copy, with or without package cards, carries the standard underlayment sentence alone.
  {
    const UNDER = 'Underlayment and ice and water barrier: Underlayment is installed over the full deck, with ice and water barrier at the eaves, valleys and other vulnerable areas.';
    const underlay = (doc) => cellTexts(doc, '.scope-list li').find((t) => /^Underlayment/.test(t)) || '';
    const POINTER = /package table|named in the package/i;
    async function copyOf(edit, format, templateId) {
      const app = await boot({});
      if (templateId) {
        const JT = app.W.JobTemplates;
        const saved = JT.buildEstimatePayload(JT.resolveSelection([{ templateId }], { jobMode: 'cash' }), { addr: '1 Main St, Cincinnati OH', owner: 'Pat Homeowner' });
        saved.id = 'est_pkg_' + templateId;
        app.W._estimates = [saved];
        app.V2.rehydrateFromSaved(saved.id);
      } else fill(app, edit);
      const c = await click(app, format);
      const pdf = serverDoc(c.payload);
      const labels = app.W.NBD_ESTIMATE_CONFIG.TIER_ORDER.map((k) => app.W.NBD_ESTIMATE_CONFIG.tierLabel(k).toUpperCase());
      const body = flat(c.screen.$('body').text);
      return { est: c.estimate, screenCards: labels.filter((l) => body.indexOf(l + ' ') > -1).length, pdfCards: pdf.$$('.tier-card').length, screen: underlay(c.screen), pdf: underlay(pdf),
        screenAll: flat(c.screen.$('body').text), pdfAll: flat(pdf.$('#pdf').text) };
    }
    for (const [label, edit, format, templateId] of [['insurance, by line', asInsurance, 'retail-quote'], ['cash, by line', asCashLineItem, 'retail-quote'],
      ['cash, per square, single price', asCashPerSquare, 'single-quote'], ['cash, by line, single price', asCashLineItem, 'single-quote'], ['asphalt reroof template', null, 'retail-quote', 'jt_fr_asphalt_better']]) {
      const d = await copyOf(edit, format, templateId);
      ok(label + ': the copy has the scope block and no package cards (gate)', d.screenCards === 0 && d.pdfCards === 0 && /^Underlayment and ice and water barrier: Underlayment is installed/.test(d.screen) && d.pdf === d.screen,
        JSON.stringify([d.screenCards, d.pdfCards, d.screen.slice(0, 60), d.pdf.slice(0, 60)]));
      ok(label + ': the underlayment line is the standard sentence alone, on screen and in the PDF', d.screen === UNDER && d.pdf === UNDER, d.screen + ' || ' + d.pdf);
      ok(label + ': nothing on it points at a package table, on screen or in the PDF', !POINTER.test(d.screenAll) && !POINTER.test(d.pdfAll), (POINTER.test(d.screenAll) ? 'screen: ' + d.screen : '') + (POINTER.test(d.pdfAll) ? ' pdf: ' + d.pdf : ''));
    }
    const pk = await copyOf(asCashPerSquare, 'retail-quote');
    ok('cash, per square: the Customer Total copy shows the five packages, on screen and in the PDF (gate)', pk.est.priceMode === 'per-sq' && pk.screenCards === 5 && pk.pdfCards === 5, JSON.stringify([pk.screenCards, pk.pdfCards]));
    ok('cash, per square, five package cards: the underlayment line is the standard sentence alone, on screen and in the PDF', pk.screen === UNDER && pk.pdf === UNDER, pk.screen + ' || ' + pk.pdf);
    ok('cash, per square, five package cards: no package-table sentence anywhere on screen or in the PDF', !POINTER.test(pk.screenAll) && !POINTER.test(pk.pdfAll), (POINTER.test(pk.screenAll) ? 'screen: ' + pk.screen : '') + (POINTER.test(pk.pdfAll) ? ' pdf: ' + pk.pdf : ''));
  }

  // ════════════════════════════════════════════════════════════════════
  section('I. "(measured)" only when a measurement report is attached');
  // ════════════════════════════════════════════════════════════════════
  // The first scope bullet read "Measured quantity: N-square roof replacement (measured)." on every estimate, including
  // one whose area was typed or came from a template's 2,000 sq ft default. Now: with a report (the area on the estimate
  // is still the area the report returned) it says so; without one it says "Quantity: N-square roof replacement."
  {
    const FORM_STAMP = /NBD-2\d\d|Form NBD/, PRO_WORD = /\bPRO\b/;
    const firstBullet = (doc) => cellTexts(doc, '.scope-list li')[0] || '';
    const quantityOf = (payload) => (payload && payload.scope && payload.scope.included && payload.scope.included[0]) || {};
    // One click's three views of the scope: the first bullet on screen and in the server PDF, and the payload the PDF is built from.
    async function views(app, format) {
      const c = await click(app, format || 'retail-quote');
      const q = quantityOf(c.payload);
      return { c, screen: firstBullet(c.screen), pdf: firstBullet(serverDoc(c.payload)), payloadLabel: q.label, payloadText: q.text,
        scopeText: [c.payload.scope.oneLine].concat(c.payload.scope.included.map((l) => l.label + ' ' + l.text)).join(' | ') + ' | ' + cellTexts(c.screen, '.scope-list li').join(' | ') };
    }
    const PLAIN = (n) => ({ screen: 'Quantity: ' + n + '-square roof replacement.', label: 'Quantity', text: n + '-square roof replacement.' });
    const MEASURED = (n) => ({ screen: 'Measured quantity: ' + n + '-square roof replacement (measured).', label: 'Measured quantity', text: n + '-square roof replacement (measured).' });
    const is = (v, want) => v.screen === want.screen && v.pdf === want.screen && v.payloadLabel === want.label && v.payloadText === want.text;
    const shows = (v) => [v.screen, v.pdf, v.payloadLabel, v.payloadText].join(' || ');

    // 1. A job template that holds its 2,000 sq ft default, reopened: no report was ever attached.
    {
      const app = await boot({});
      const JT = app.W.JobTemplates;
      const saved = JT.buildEstimatePayload(JT.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }], { jobMode: 'cash' }), { addr: '1 Main St, Cincinnati OH', owner: 'Pat Homeowner' });
      saved.id = 'est_default_area';
      app.W._estimates = [saved];
      app.V2.rehydrateFromSaved(saved.id);
      const v = await views(app);
      ok('a reopened template estimate holding the 2,000 sq ft default (gate)', saved.raw === 2000 && saved.reportSqft === undefined && app.UI.getState().measurements.rawSqft === 2000 && v.c.estimate.total > 5000, JSON.stringify([saved.raw, saved.reportSqft]));
      ok('...says "Quantity: 20-square roof replacement." on screen, in the PDF and in the PDF payload: no "Measured quantity", no "(measured)"', is(v, PLAIN(20)), shows(v));
      ok('...and the Itemized-style copy of it never says "Measured roof area"', !/Measured roof area|\(measured\)/i.test(wordsOf((await click(app, 'insurance-scope')).screen)));
    }

    // 2. A report enters the builder (Auto-measure), the estimate is saved, reopened and finalized; then a rep edit.
    {
      const app = await boot({});
      fill(app, asCashLineItem);
      const seam = applyReport(app, { rawSqft: 2850, pitch: '6/12' });
      ok('a report is applied through the builder\'s test seam and stamps its own area (gate)', seam === true && app.UI.getState().measurements.reportSqft === 2850, String(seam));
      const first = await views(app);
      ok('with the report attached: "Measured quantity: 28.5-square roof replacement (measured)." on screen, in the PDF and in the PDF payload', is(first, MEASURED(28.5)), shows(first));
      // Save it the way the Save button does, then reopen it from the saved document.
      const saved = app.V2.buildSavePayload(first.c.estimate, app.UI.getState());
      saved.id = 'est_report_chain';
      ok('the saved document carries the report\'s area beside the typed one (gate)', saved.raw === 2850 && saved.reportSqft === 2850, JSON.stringify([saved.raw, saved.reportSqft]));
      app.W._estimates = [saved];
      ok('reopened from the saved document (gate)', app.V2.rehydrateFromSaved(saved.id) === true && app.UI.getState().measurements.rawSqft === 2850 && app.UI.getState().measurements.reportSqft === 2850);
      const reopened = await views(app);
      ok('reopened and finalized, still attached: "Measured quantity ... (measured)." on screen, in the PDF and in the payload', is(reopened, MEASURED(28.5)), shows(reopened));
      const item = await click(app, 'insurance-scope');
      ok('...and the Itemized copy of the reopened estimate says "Measured roof area: 28.5 squares"', /Measured roof area: 28\.5 squares/.test(wordsOf(item.screen)));
      // The rep types a different area: the report no longer backs the number.
      app.UI.updateMeasurement('rawSqft', 3100);
      const edited = await views(app);
      ok('the rep then types 3,100 sq ft: "Quantity: 31-square roof replacement." everywhere, no "(measured)"', is(edited, PLAIN(31)), shows(edited));
      ok('...and so does its Itemized copy: "Roof area used for this estimate: 31 squares"', /Roof area used for this estimate: 31 squares/.test(wordsOf((await click(app, 'insurance-scope')).screen)) && !/Measured roof area/.test(wordsOf((await click(app, 'insurance-scope')).screen)));
      // Typing the report's own number back is the report's number again.
      app.UI.updateMeasurement('rawSqft', 2850);
      ok('the rep types the report\'s own area back: it is the report\'s number again', is(await views(app), MEASURED(28.5)));
      // A second report (a re-measure) replaces the stamp with its own area.
      applyReport(app, { rawSqft: 3000, pitch: '6/12' });
      ok('a second report replaces the first: the new area, measured', is(await views(app), MEASURED(30)));
    }

    // 2b. A report is attached, then the rep's own tool changes the area: none of them is a report, so none may stamp
    // reportSqft. The first bullet is read on screen, in the server PDF and in the PDF payload, every time.
    {
      const withReport = async (edit) => {
        const app = await boot({});
        fill(app, (st) => { asCashLineItem(st); if (edit) edit(st); });
        const seam = applyReport(app, { rawSqft: 2850, pitch: '6/12' });
        return { app, seam };
      };
      // The harness has no global EstimateBuilderV2, and the draw tool reads it as a bare name: null it around the call.
      const drawTool = (app, imp) => {
        const had = app.W.EstimateBuilderV2;
        app.W.EstimateBuilderV2 = null;
        try { app.UI.applyImportedMeasurements(imp); } finally { app.W.EstimateBuilderV2 = had; }
      };

      // The rep's own draw tool (maps-routing importToEstimate / Quick Measure): applyImportedMeasurements.
      {
        const { app, seam } = await withReport();
        ok('draw tool: a report is attached first (gate)', seam === true && is(await views(app), MEASURED(28.5)));
        drawTool(app, { rawSqft: 3300, pitch: 6 });
        const m = app.UI.getState().measurements;
        const v = await views(app);
        ok('draw tool: the drawn area replaces the report\'s and the report\'s stamp is left alone (gate)', m.rawSqft === 3300 && m.reportSqft === 2850, JSON.stringify([m.rawSqft, m.reportSqft]));
        ok('draw tool: the first bullet is plain "Quantity: 33-square roof replacement." on screen, in the PDF and in the payload, no "Measured quantity", no "(measured)"',
          is(v, PLAIN(33)) && !/Measured quantity|\(measured\)/.test([v.screen, v.pdf, v.payloadLabel, v.payloadText].join(' ')), shows(v));
        ok('draw tool: its Itemized copy says "Roof area used for this estimate: 33 squares"', /Roof area used for this estimate: 33 squares/.test(wordsOf((await click(app, 'insurance-scope')).screen)));
      }

      // A repair preset (loadPreset 'small-repair' sets a 200 sq ft area of its own).
      {
        const { app } = await withReport();
        app.UI.loadPreset('small-repair');
        const m = app.UI.getState().measurements;
        const v = await views(app);
        ok('repair preset: it sets its own 200 sq ft area and leaves the report\'s stamp alone (gate)', m.rawSqft === 200 && m.reportSqft === 2850, JSON.stringify([m.rawSqft, m.reportSqft]));
        // A repair estimate carries the short scope block (no quantity line), so its Customer Total copy has nothing to
        // call measured; the area shows on the Itemized copy's order-quantity note, which is where a stamp would show.
        ok('repair preset: the short scope block has no quantity line, so nothing on screen, in the PDF or in the payload says "(measured)"', v.c.payload.scope.included.length === 0 && !/Measured quantity|\(measured\)/.test(v.scopeText + ' ' + wordsOf(v.c.screen)), v.scopeText);
        const item = wordsOf((await click(app, 'insurance-scope')).screen);
        ok('repair preset: its Itemized copy says "Roof area used for this estimate: 2 squares", not "Measured roof area"', /Roof area used for this estimate: 2 squares/.test(item) && !/Measured roof area/.test(item), (/(Measured roof area|Roof area used)[^.]*\./.exec(item) || ['no area note'])[0]);
      }
      // A preset that keeps the area (full redeck) keeps whatever backs it: a typed area stays plain, a report's stays measured.
      {
        const typed = await boot({});
        fill(typed, asCashLineItem);
        typed.UI.loadPreset('full-redeck');
        const tv = await views(typed);
        ok('full-redeck preset over a typed area (no report): the area is untouched and the first bullet stays plain (gate: 28.5 squares)', typed.UI.getState().measurements.rawSqft === 2850 && is(tv, PLAIN(28.5)), shows(tv));
        const { app } = await withReport();
        app.UI.loadPreset('full-redeck');
        const rv = await views(app);
        ok('full-redeck preset over a report\'s area: the area is untouched and the report still backs it', app.UI.getState().measurements.rawSqft === 2850 && is(rv, MEASURED(28.5)), shows(rv));
      }

      // Live template insertion (job-templates.js insertIntoV2 -> addScopeEntries): a template's own area lands only on an empty scope.
      {
        const { app, seam } = await withReport((st) => { st.scope = []; });
        const JT = app.W.JobTemplates;
        const res = JT.insertIntoV2([{ templateId: 'jt_fr_compact_home' }], {});
        const m = app.UI.getState().measurements;
        ok('template insertion: a template with its own 1,200 sq ft area goes into an empty scope after a report (gate)', seam === true && res && res.added > 0 && m.rawSqft === 1200 && m.reportSqft === 2850, JSON.stringify([res && res.added, m.rawSqft, m.reportSqft]));
        const v = await views(app);
        ok('template insertion: the first bullet is plain "Quantity: 12-square roof replacement." on screen, in the PDF and in the payload', is(v, PLAIN(12)), shows(v));
      }
      {
        // A template with no area of its own leaves the report's area alone, so the report still backs it.
        const { app, seam } = await withReport((st) => { st.scope = []; });
        const res = app.W.JobTemplates.insertIntoV2([{ templateId: 'jt_fr_asphalt_better' }], {});
        const m = app.UI.getState().measurements;
        const v = await views(app);
        ok('template insertion: a template with no area of its own keeps the report\'s area, still measured (gate: lines were added)', seam === true && res && res.added > 0 && m.rawSqft === 2850 && is(v, MEASURED(28.5)), shows(v) + ' ' + JSON.stringify([res && res.added, m.rawSqft, m.reportSqft]));
      }
      {
        // The common case: a typed area and NO report at all, an empty scope, then a template with no area of its own. The area
        // stays the typed one and nothing may stamp it as a report's (a stamp here prints "(measured)" on a number the rep typed).
        const app = await boot({}); fill(app, (st) => { asCashLineItem(st); st.scope = []; });
        const res = app.W.JobTemplates.insertIntoV2([{ templateId: 'jt_fr_asphalt_better' }], {});
        const m = app.UI.getState().measurements;
        const v = await views(app);
        ok('template insertion over a typed area (no report): lines are added, the typed area stays and no report stamp appears (gate)', res && res.added > 0 && m.rawSqft === 2850 && !(Number(m.reportSqft) > 0), JSON.stringify([res && res.added, m.rawSqft, m.reportSqft]));
        ok('template insertion over a typed area (no report): the first bullet is plain "Quantity: 28.5-square roof replacement." on screen, in the PDF and in the payload', is(v, PLAIN(28.5)), shows(v));
      }
    }

    // 2c. Joe, 2026-12-15: any measure counts. An Instant Roofer AI or Solar measure has no document, but it is still a
    // measurement of this roof, so it is "a measurement report" for the quantity line: the same applyMeasurementResult call,
    // the result's own passThruHasDocument (true or false) changes nothing about the claim.
    {
      const AI = { provider: 'instantroofer', reportType: 'ai', passThruEligible: true, passThruHasDocument: false };
      const HUMAN = { provider: 'instantroofer', reportType: 'human', passThruEligible: true, passThruHasDocument: true };
      const ai = await boot({}); fill(ai, asCashLineItem);
      const aiSeam = applyReport(ai, { rawSqft: 2850, pitch: '6/12' }, AI);
      const va = await views(ai);
      ok('an AI measure with no document applies its area and stamps it as the report area (gate)', aiSeam === true && ai.UI.getState().measurements.rawSqft === 2850 && ai.UI.getState().measurements.reportSqft === 2850, JSON.stringify(ai.UI.getState().measurements));
      ok('an AI measure with no document: "Measured quantity: 28.5-square roof replacement (measured)." on screen, in the PDF and in the payload', is(va, MEASURED(28.5)), shows(va));
      ok('...and its Itemized copy says "Measured roof area: 28.5 squares"', /Measured roof area: 28\.5 squares/.test(wordsOf((await click(ai, 'insurance-scope')).screen)));
      const hu = await boot({}); fill(hu, asCashLineItem);
      applyReport(hu, { rawSqft: 2850, pitch: '6/12' }, HUMAN);
      const vh = await views(hu);
      ok('a result that has a document (the human certified report): "Measured quantity ... (measured)." everywhere', is(vh, MEASURED(28.5)), shows(vh));
      // A later AI measure replaces the area the human report backed and stamps its own: the claim is about the new number.
      applyReport(hu, { rawSqft: 3100, pitch: '6/12' }, AI);
      const vr = await views(hu);
      ok('an AI measure after a human report replaces its area and its stamp: "Measured quantity: 31-square roof replacement (measured)." everywhere', hu.UI.getState().measurements.rawSqft === 3100 && hu.UI.getState().measurements.reportSqft === 3100 && is(vr, MEASURED(31)), shows(vr));
    }

    // 3. An estimate saved before the stamp existed, and a draft/reopen with a typed area.
    {
      const app = await boot({});
      fill(app, asCashLineItem);
      const est = (await click(app, 'retail-quote')).estimate;
      const saved = app.V2.buildSavePayload(est, app.UI.getState());
      saved.id = 'est_before_stamp';
      delete saved.reportSqft;
      app.W._estimates = [saved];
      app.V2.rehydrateFromSaved(saved.id);
      const v = await views(app);
      ok('an estimate saved before the report stamp existed reopens with no claim: "Quantity: 28.5-square roof replacement."', app.UI.getState().measurements.reportSqft === 0 && is(v, PLAIN(28.5)), shows(v));
    }

    // 4. The money does not move, and the words around it do not change.
    {
      const typed = await boot({}); fill(typed, asCashLineItem);
      const reported = await boot({}); fill(reported, asCashLineItem); applyReport(reported, { rawSqft: 2850, pitch: '6/12' });
      const a = await views(typed), b = await views(reported);
      // The report adds its pass-through fee line, so totals differ by that fee; the scope text differs in the first bullet only.
      const restOf = (doc) => cellTexts(doc, '.scope-list li').slice(1).join('|');
      ok('typed or reported, the scope list below the first bullet is the same, on screen', restOf(a.c.screen) === restOf(b.c.screen) && restOf(a.c.screen).length > 400);
      ok('...and on the cover the sentence is the same "28.5-square roof replacement at ..." with no "(measured)"', flat((a.c.screen.$('.scope-cover') || {}).text).indexOf('28.5-square roof replacement at 1 Main St') > -1
        && flat((b.c.screen.$('.scope-cover') || {}).text).indexOf('28.5-square roof replacement at 1 Main St') > -1 && !/\(measured\)/.test(flat((b.c.screen.$('.scope-cover') || {}).text)));
      // Form numbers are untouched by this change: no NBD-2xx stamp and no "PRO" appears in the scope text of either copy.
      ok('the scope text of both copies names no NBD-2xx form number and never the word PRO', a.scopeText.length > 500 && b.scopeText.length > 500 && ![a, b].some((v) => FORM_STAMP.test(v.scopeText) || PRO_WORD.test(v.scopeText)),
        (FORM_STAMP.exec(a.scopeText + b.scopeText) || PRO_WORD.exec(a.scopeText + b.scopeText) || [''])[0]);
    }
  }

  // ════════════════════════════════════════════════════════════════════
  section('J. A Kentucky claim lead priced in Cash: both copies follow the job (Joe, 2026-12-15)');
  // ════════════════════════════════════════════════════════════════════
  // A Kentucky lead with a claim on file is an insurance job for the deposit rule even when the rep priced it in
  // Cash mode: Payment Terms say nothing is due at signing and the deductible is due after the insurer's decision
  // and the cancellation window. The Itemized copy follows that same answer, so both copies read the one job. The
  // price does not follow it: the estimate stays a Cash estimate (sales tax, rounding, job minimum, per square).
  {
    const KY = '100 Kentucky Ave, Fort Thomas, KY 41075', OH = '1 Main St, Cincinnati, OH 45202';
    const NO_PHOTO = REROOF.filter((c) => c !== 'LAB PHOTO');   // that line's own name says "Insurance"
    const NO_CLAIM_LEAD = { insCarrier: '', claimNumber: '', deductibleOrOwedByHO: null, dateOfLoss: '', policyNumber: '', adjusterName: '' };
    const payText = (doc) => flat(((doc.$$('.deposit-terms') || [])[0] || {}).text);
    const titleOf = (doc) => flat((doc.$('.doc-title') || {}).text);
    const NOTHING_DUE = /Nothing is due at signing/;
    // Both copies of one estimate, opened from a lead at this address: what the rep's clicks on Customer Total and
    // on Itemized hand to the viewer.
    async function copiesFor(addr, leadExtra, o) {
      o = o || {};
      const lead = Object.assign({}, LEAD, { address: addr }, leadExtra || {});
      const app = await boot({});
      fill(app, (st) => {
        st.jobMode = o.jobMode || 'cash'; st.mode = o.perSq ? 'per-sq' : 'line-item'; st.scope = NO_PHOTO.map((code) => ({ code }));
        st.customer.address = addr; st.customer.leadId = lead.id;
        st.claim = Object.assign({}, NO_CLAIM, { carrier: lead.insCarrier, number: lead.claimNumber, policyNumber: lead.policyNumber, dateOfLoss: lead.dateOfLoss, adjuster: lead.adjusterName, deductible: lead.deductibleOrOwedByHO });
      });
      app.W._leads = [lead];
      const cust = await click(app, 'retail-quote'), item = await click(app, 'insurance-scope');
      return { cust, item, est: item.estimate, plan: item.estimate.depositPlan, doc: item.screen, custDoc: cust.screen };
    }

    for (const [label, perSq] of [['priced by line', false], ['priced per square', true]]) {
      const L = 'Kentucky claim lead, Cash, ' + label + ': ';
      const c = await copiesFor(KY, {}, { perSq });
      const { est, plan, doc, custDoc, cust, item } = c;
      ok(L + 'a Cash estimate that the deposit rule holds: $0 at signing (gate)', !!doc && !!custDoc && est.mode === 'cash' && est.priceMode === (perSq ? 'per-sq' : 'line-item')
        && !!plan && plan.rule === 'insurance-ky' && plan.mode === 'insurance' && plan.depositCents === 0, JSON.stringify([est.mode, est.priceMode, plan && plan.rule, plan && plan.depositCents]));
      ok(L + 'Customer Total copy: nothing due at signing, the deductible after the insurer decides (gate)', NOTHING_DUE.test(payText(custDoc)) && /\$1,000 deductible/.test(payText(custDoc)), payText(custDoc));
      ok(L + 'Customer Total server PDF: $0 due at signing, the summary names the deductible (gate)', !!cust.payload && cust.payload.terms.deposit.valueText === '$0' && /deductible/.test(cust.payload.terms.deposit.summary),
        JSON.stringify(cust.payload && cust.payload.terms.deposit));
      if (perSq) ok(L + 'Customer Total copy: every package card says Due at signing: $0 (gate)', custDoc.$$('.tier-deposit').length === 5 && custDoc.$$('.tier-deposit').every((t) => /Due at signing: \$0/.test(flat(t.text))),
        custDoc.$$('.tier-deposit').map((t) => flat(t.text)).join(' | '));

      ok(L + 'Itemized copy: titled Insurance Scope, badge Insurance Restoration Scope', titleOf(doc) === 'Insurance Scope' && flat((doc.$('.badge') || {}).text) === 'Insurance Restoration Scope',
        titleOf(doc) + ' / ' + flat((doc.$('.badge') || {}).text));
      ok(L + 'Itemized copy: Claim Information and Repair Estimate, no Property & Customer', headings(doc).includes('Claim Information') && headings(doc).includes('Repair Estimate') && !headings(doc).includes('Property & Customer'), headings(doc).join(' | '));
      const fields = fieldsOf(doc), val = (l) => (fields.find((x) => x.label === l) || {}).value;
      ok(L + 'Itemized copy: names the carrier, the claim number and the $1,000 deductible', val('Carrier') === 'State Farm' && val('Claim Number') === 'CLM-1' && val('Deductible') === '$1,000', JSON.stringify(fields));
      ok(L + 'Itemized copy: the Repair Estimate block has the lead\'s damage type and roof age', val('Damage type') === 'Roof - Hail' && val('Roof age') === '14 years', JSON.stringify(additions(doc)));
      const rows = summaryOf(doc), rcv = rows.find((r) => /RCV/.test(r.label)), less = rows.find((r) => r.label === 'Less: Deductible'), net = rows.find((r) => r.label === 'NET CLAIM');
      ok(L + 'Itemized copy: RCV, Less: Deductible $1,000 and NET CLAIM rows', !!rcv && !!less && !!net && Math.abs(cents(less.value)) === 100000 && cents(net.value) === Math.round(est.total * 100) - 100000, rows.map((r) => r.label + ' ' + r.value).join(' | '));
      ok(L + 'Itemized copy: the customer signs as the Insured', cellTexts(doc, '.sig-line').some((t) => /^Insured \/ Property Owner/.test(t)), cellTexts(doc, '.sig-line').join(' | '));
      ok(L + 'Itemized copy: the viewer title and file name say Insurance Scope', /^Insurance Scope/.test(item.viewer.title) && /Insurance-Scope/.test(item.viewer.filename), item.viewer.title + ' | ' + item.viewer.filename);
      ok(L + 'the two copies agree: the insurance wording is on Customer Total and on Itemized', INSURANCE_WORDS.test(payText(custDoc)) && INSURANCE_WORDS.test(wordsOf(doc)), wordsOf(doc).slice(0, 160));

      // The wording follows the job. The price follows the builder: nothing below changes with the lead's claim.
      const plain = await copiesFor(KY, NO_CLAIM_LEAD, { perSq });
      ok(L + 'price is untouched: the same estimate for a Kentucky lead with no claim has the same total (gate)', plain.est.mode === 'cash' && plain.est.total === est.total && plain.est.priceMode === est.priceMode, plain.est.total + ' vs ' + est.total);
      ok(L + 'price is untouched: still a Cash estimate, and the header total is the estimate total (gate)', est.mode === 'cash' && flat(doc.$('.doc-total-val').text) === dollars(est.total), flat(doc.$('.doc-total-val').text) + ' / ' + dollars(est.total));
      ok(L + 'price is untouched: the RCV row is that same total', !!rcv && cents(rcv.value) === Math.round(est.total * 100), rcv && rcv.value);
      ok(L + 'price is untouched: the Cash sales tax and rounding still print and the money foots', perSq ? footing(doc, est) === '' : (est.taxRate > 0 && rows.some((r) => /^Sales Tax/.test(r.label)) && footing(doc, est) === ''), footing(doc, est));
    }

    // Guards: what must NOT turn into an insurance scope, and what already was one.
    const CASES = [
      ['Kentucky lead with no claim, Cash', KY, NO_CLAIM_LEAD, 'cash', false],
      ['Kentucky lead typed cash, no claim, Cash', KY, Object.assign({ jobType: 'cash' }, NO_CLAIM_LEAD), 'cash', false],
      ['Ohio lead with a claim, Cash', OH, {}, 'cash', false],
      ['Kentucky lead with only a deductible and a claim status (no carrier, no claim number), Cash', KY, { insCarrier: '', claimNumber: '', claimStatus: 'Filed' }, 'cash', false],
      ['Kentucky claim lead, Insurance mode', KY, {}, 'insurance', true],
      ['Kentucky lead typed insurance with no claim number or carrier, Cash', KY, { jobType: 'insurance', insCarrier: '', claimNumber: '' }, 'cash', true]
    ];
    for (const [label, addr, extra, jobMode, insuranceJob] of CASES) {
      const c = await copiesFor(addr, extra, { jobMode });
      ok(label + ': Customer Total copy is the ' + (insuranceJob ? 'insurance payment terms' : '50% deposit') + ' (gate)', !!c.doc && (insuranceJob ? NOTHING_DUE.test(payText(c.custDoc)) : /50% deposit/.test(payText(c.custDoc))), payText(c.custDoc));
      ok(label + ': Itemized copy ' + (insuranceJob ? 'is' : 'is not') + ' an insurance scope, the same answer', (titleOf(c.doc) === 'Insurance Scope') === insuranceJob && /^Insurance Scope/.test(c.item.viewer.title) === insuranceJob, titleOf(c.doc) + ' | ' + c.item.viewer.title);
      if (!insuranceJob) ok(label + ': no insurance word anywhere on the Itemized copy', !INSURANCE_WORDS.test(wordsOf(c.doc)), (INSURANCE_WORDS.exec(wordsOf(c.doc)) || [])[0]);
    }

    {
      // A claim lead whose state cannot be read. The deposit rule fails closed (nothing due at signing), so the
      // Itemized copy does the same: the two copies never disagree.
      const c = await copiesFor('12 Main St', {}, {});
      ok('claim lead with no readable state, Cash: the deposit rule holds it, nothing due at signing (gate)', !!c.doc && NOTHING_DUE.test(payText(c.custDoc)), payText(c.custDoc));
      ok('claim lead with no readable state, Cash: the Itemized copy is an insurance scope exactly when the Customer Total copy says nothing is due', (titleOf(c.doc) === 'Insurance Scope') === NOTHING_DUE.test(payText(c.custDoc)), titleOf(c.doc) + ' / ' + payText(c.custDoc).slice(0, 80));
    }

    {
      // The deposit rule file not loaded: the Itemized copy cannot ask it, so it falls back to the estimate's own
      // mode, or to the plan the builder stamped on the estimate. It never throws.
      const env = makeWindow();
      APP_FILES.filter((f) => f !== 'deposit-rule.js').forEach((f) => vm.runInContext(fileText('docs/pro/js/' + f), env.sandbox, { filename: f }));
      const EF = env.win.EstimateFinalization;
      const meta = { customer: { name: 'Pat', address: KY, leadId: 'L1' }, claim: {}, estimate: { number: 'T', date: '2026-12-15' } };
      let threw = null, r = null, stamped = null;
      try {
        r = EF.formatInsuranceScope({ mode: 'cash', lines: [], total: 1000 }, meta);
        stamped = EF.formatInsuranceScope({ mode: 'cash', lines: [], total: 1000 }, Object.assign({}, meta, { depositPlan: { rule: 'insurance-ky', kyHold: true, mode: 'insurance', depositCents: 0, totalCents: 100000 } }));
      } catch (e) { threw = e; }
      ok('deposit rule not loaded: the Itemized copy does not throw and keeps the cash wording', !threw && !!r && r.title === 'Itemized Estimate', threw && threw.message);
      ok('deposit rule not loaded: a stamped Kentucky hold plan still makes it an insurance scope', !threw && !!stamped && /^Insurance Scope/.test(stamped.title), threw ? threw.message : (stamped && stamped.title));
    }

    {
      // The plan the estimate CARRIES is not always the one the builder would stamp today. Both formatters are called
      // here with the real builder estimate and a stored plan put on it by hand, the way a saved or older estimate
      // arrives: (a) a stamp made before the claim existed, with the claim lead now linked; (b) a stored Kentucky plan,
      // which keeps its rule but not kyHold (deposit-rule.js toStored), with no lead loaded; (c) the Ohio opposite.
      async function copiesWithStamp(addr, stampOf, lead) {
        const app = await boot({});
        const R = app.W.NBDDepositRule;
        const st = fill(app, (s) => { s.jobMode = 'cash'; s.mode = 'line-item'; s.scope = NO_PHOTO.map((code) => ({ code })); s.customer.address = addr;
          s.customer.leadId = lead ? lead.id : null; s.claim = Object.assign({}, NO_CLAIM); });
        app.W._leads = lead ? [lead] : [];
        const est = app.V2.effectiveEstimate();
        const stamp = stampOf(R, est);
        const carried = Object.assign({}, est, { depositPlan: stamp });
        const meta = { customer: st.customer, claim: st.claim, measurements: st.measurements, photos: [], estimate: { number: 'T-1', date: '2026-12-15', preparedBy: 'Test' } };
        const item = app.EF.formatEstimate(carried, 'insurance-scope', meta), cust = app.EF.formatEstimate(carried, 'retail-quote', meta);
        return { stamp, est, item, cust, itemDoc: parseTags(item.html), custDoc: parseTags(cust.html) };
      }
      const stored = (mode, addr) => (R, est) => R.toStored(R.compute({ total: est.total, mode, address: addr }));
      const claimLead = Object.assign({}, LEAD, { address: KY });

      const a = await copiesWithStamp(KY, stored('cash', OH), claimLead);
      ok('stale stamp: the estimate carries an Ohio Cash stamp (50%), the linked lead is a Kentucky claim lead (gate)', !!a.stamp && a.stamp.rule !== 'insurance-ky' && a.stamp.depositCents > 0 && a.est.mode === 'cash', JSON.stringify([a.stamp && a.stamp.rule, a.stamp && a.stamp.depositCents, a.est.mode]));
      ok('stale stamp + Kentucky claim lead in the pipeline: Customer Total says nothing is due at signing (the lead wins over the stamp)', NOTHING_DUE.test(payText(a.custDoc)), payText(a.custDoc));
      ok('stale stamp + Kentucky claim lead in the pipeline: the Itemized copy is titled Insurance Scope, the same answer', titleOf(a.itemDoc) === 'Insurance Scope' && a.item.title === 'Insurance Scope', titleOf(a.itemDoc) + ' | ' + a.item.title);

      const b = await copiesWithStamp(KY, stored('insurance', KY), null);
      ok('stored Kentucky plan: it keeps its rule and loses kyHold (gate)', !!b.stamp && b.stamp.rule === 'insurance-ky' && b.stamp.kyHold === undefined && b.stamp.depositCents === 0 && b.est.mode === 'cash', JSON.stringify([b.stamp && b.stamp.rule, b.stamp && b.stamp.kyHold, b.est.mode]));
      ok('stored Kentucky plan, no lead loaded: Customer Total says nothing is due at signing', NOTHING_DUE.test(payText(b.custDoc)), payText(b.custDoc));
      ok('stored Kentucky plan, no lead loaded: the Itemized copy is titled Insurance Scope (the rule, not kyHold, is what it reads)', titleOf(b.itemDoc) === 'Insurance Scope' && b.item.title === 'Insurance Scope', titleOf(b.itemDoc) + ' | ' + b.item.title);

      const c = await copiesWithStamp(OH, stored('cash', OH), null);
      ok('Ohio Cash stamp, no lead: Customer Total keeps the 50% deposit (gate)', /50% deposit/.test(payText(c.custDoc)), payText(c.custDoc));
      ok('Ohio Cash stamp, no lead: the Itemized copy stays an Estimate, no insurance word', titleOf(c.itemDoc) !== 'Insurance Scope' && c.item.title === 'Itemized Estimate' && !INSURANCE_WORDS.test(wordsOf(c.itemDoc)), titleOf(c.itemDoc) + ' | ' + c.item.title + ' | ' + (INSURANCE_WORDS.exec(wordsOf(c.itemDoc)) || [])[0]);
    }
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
