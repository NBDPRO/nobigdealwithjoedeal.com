/**
 * tests/template-sweep-documents-2026-12-22.test.js
 *
 * Bugs found in the 2026-12-22 template sweep, on the papers made from an
 * estimate: contract, proposal, invoice, receipt, Quick Quote, supplement
 * letter, estimate PDF, signed contract and cancellation notice. Every check
 * runs the shipped code (renderers, payload builders, PDF makers) and reads
 * what it prints. Made-up people, places and prices.
 *
 * Needs functions/ deps (handlebars, pdf-lib); it fails, not skips, without them.
 * Run: node tests/template-sweep-documents-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'docs/pro/js');
const FN = path.join(ROOT, 'functions');
const js = (f) => fs.readFileSync(path.join(JS, f), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); }
}
function section(t) { console.log('\n' + t); }
const cents = (n) => Math.round(Number(n) * 100);
// What a reader sees: no styles, no tags, one space between words.
const text = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const CUSTOMER_ADDR = '1420 Birch Ridge Rd, Cincinnati, OH 45230';
const OAKS = { legalName: 'Oaks Roofing LLC', displayName: 'Oaks Roofing', docPrefix: 'OAK', seal: 'OR', tagline: 'Roofs done right', colors: { primary: '#333333', secondary: '#1A1A1A', accent: '#C2410C' },
  contact: { phone: '(513) 555-0100', email: 'office@oaks.example', website: 'oaks.example', address: '12 Mill St, Goshen, OH 45122', mailingAddress: '12 Mill St, Goshen, OH 45122' } };

// ── The document generator, loaded the way the customer page loads it ──
function docEnv(tenant, without) {
  const nbd = tenant !== 'oaks';
  const uid = nbd ? NBD_UID : 'oaks1';
  const win = { _user: { uid, displayName: nbd ? 'Joe Deal' : 'Pat Oaks' }, _userClaims: { companyId: uid }, addEventListener() {}, removeEventListener() {} };
  win.window = win;
  const node = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const sandbox = { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: node, head: node(), body: node() },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl, location: { hostname: 'x', origin: 'https://example.test' }, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} } };
  vm.createContext(sandbox);
  ['ky-insurance-law.js', 'deposit-rule.js', 'tenant-rules.js', 'company-profile.js', 'estimate-config.js', 'customer-estimate-rows.js', 'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js']
    .filter((f) => f !== without).forEach((f) => vm.runInContext(js(f), sandbox, { filename: f }));
  if (!nbd) {
    win._companyProfile = Object.assign(JSON.parse(JSON.stringify(win._companyProfile || {})), { brand: OAKS });
    win._brand = () => OAKS;
  }
  return { win, dg: win.NBDDocGen, pf: win.DocPreflight };
}

// Fill a document's form from the estimate, the way open() does, then hand it
// to the renderer (screen) and the payload builder (downloaded PDF).
function makeDoc(env, type, est, set) {
  const { pf, dg } = env;
  const lead = { id: 'L1', firstName: 'Margaret', lastName: 'Testworth', address: CUSTOMER_ADDR };
  const ctx = { lead, estimate: est || null, photos: [], overrides: {}, depositDropped: [] };
  const values = {};
  [].concat(...pf.DOC_SCHEMAS[type].sections.map((s) => s.fields)).forEach((f) => { values[f.key] = pf._resolveFieldValue(f, ctx); });
  Object.assign(values, set || {});
  pf._state.estimate = est || null; pf._state.type = type; pf._state.values = values;
  const data = Object.assign({ homeownerName: 'Margaret Testworth', address: CUSTOMER_ADDR, leadId: 'L1' }, JSON.parse(JSON.stringify(values)));
  pf._hydrateDerivedFields(data);
  const copy = () => JSON.parse(JSON.stringify(data));
  const serverType = { invoice: 'invoice', receipt: 'receipt', contract: 'contract' }[type];
  return { values, data, html: dg.getHTML(type, copy()), server: serverType ? dg._buildServerPayload(serverType, copy()) : null };
}

// A saved builder estimate: rows at retail, tax, total rounded UP to $25.
function savedEstimate(rows, taxRate, extra) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const rs = rows.map(([desc, qty, unit, total, code], i) => ({ code: code || 'ROW ' + i, desc, qty: qty.toFixed(2) + ' ' + unit, unit, rate: '$' + r2(qty ? total / qty : total).toFixed(2), total, retailTotal: total }));
  const subtotal = r2(rs.reduce((s, r) => s + r.total, 0));
  const taxAmount = r2(subtotal * taxRate);
  return Object.assign({ id: 'E1', materialMarkupPct: 0.5, overhead: 0, profit: 0, rows: rs, subtotal, taxRate, taxAmount, grandTotal: Math.ceil((cents(subtotal) + cents(taxAmount)) / 2500) * 25, tier: 'good', selectedTier: 'good' }, extra || {});
}
const balanceDue = (html) => { const m = /inv-balance-amount">\$([\d,]+\.\d\d)</.exec(html); return m ? cents(m[1].replace(/,/g, '')) : null; };

// ── Server templates (the downloaded PDF's HTML) ──
let Handlebars = null, RENDER = null;
try {
  Handlebars = require(path.join(FN, 'node_modules/handlebars'));
  RENDER = require(path.join(FN, 'render-pdf.js'));
  RENDER._registerPartialsOnce(); RENDER._registerHelpersOnce();
} catch (e) { ok('functions/ deps load (handlebars, render-pdf.js)', false, e && e.message); }
// The words on the PDF the server would print from this payload.
function serverPaper(name, payload) {
  const print = Handlebars.compile(fs.readFileSync(path.join(FN, 'print/templates', name + '.hbs'), 'utf8'));
  return text(print(Object.assign({}, payload, { company: { name: 'Test Roofing Co', footerName: 'Test Roofing Co', seal: 'TRC', affiliates: [] } })));
}

const nbd = docEnv('nbd');
const oaks = docEnv('oaks');

(async () => {
section('1. Receipt: the downloaded copy shows the money that was paid');
{
  const r = makeDoc(nbd, 'receipt', null, { amountPaid: 1234.56, contractTotal: 32175, workPerformed: 'Replaced the porch roof.', paymentMethod: 'Check', paymentDate: '2026-12-22' });
  ok('payload amount is $1,234.56 (was $0)', cents(r.server.amount) === 123456, r.server.amount);
  ok('balance remaining is $30,940.44', cents(r.server.balanceRemaining) === 3094044, r.server.balanceRemaining);
  ok('the cover states the amount to the cent', r.server.projectMeta.some((m) => m.label === 'Amount' && m.value === '$1,234.56'), r.server.projectMeta);
  ok('the work performed reaches the paper', r.server.appliedTo === 'Replaced the porch roof.', r.server.appliedTo);
  ok('a part payment is not called paid in full', !/in full/.test(r.server.coverTagline));
  const t = serverPaper('receipt', r.server);
  ok('the PDF prints $1,234.56 received and $30,940.44 left', /Amount Received \$1,234\.56/.test(t) && /Balance remaining \$30,940\.44/.test(t) && !/\$0\b/.test(t), t.slice(0, 500));
  const full = makeDoc(nbd, 'receipt', null, { amountPaid: 500, paidInFull: true, workPerformed: 'Gutter repair.', paymentMethod: 'Check' });
}

section('2. Invoice: same total as the quote, whatever the rounding');
{
  for (const sub of [10001, 10005, 10012, 10012.5, 10013, 10024.99, 10025]) {
    const est = savedEstimate([['Roof repair', 1, 'JOB', sub]], 0);
    const d = makeDoc(nbd, 'invoice', est);
    ok('lines of $' + sub + ' on a $10,025 quote bill $10,025.00', est.grandTotal === 10025 && cents(d.server.total) === 1002500 && balanceDue(d.html) === 1002500, { server: d.server.total, client: balanceDue(d.html) });
  }
}

section('3. Invoice: each line keeps the quote\'s amount');
{
  const est = savedEstimate([['Architectural shingles', 22.4, 'SQ', 9871.37], ['Drip edge', 180.5, 'LF', 613.21], ['Starter strip', 180.5, 'LF', 402.94], ['Gutters, 5 inch K-style', 163.25, 'LF', 2005.11]], 0);
  const d = makeDoc(nbd, 'invoice', est);
  ok('odd quantities: line amounts are the quote\'s, not qty × a rounded rate', d.server.lines.map((l) => cents(l.lineTotal)).join() === '987137,61321,40294,200511', d.server.lines.map((l) => l.lineTotal));
  ok('odd quantities: $12,900.00 on both copies (was $12,899.75)', cents(d.server.total) === 1290000 && cents(d.server.balanceDue) === 1290000 && balanceDue(d.html) === 1290000, [d.server.total, balanceDue(d.html)]);
}

// ── The estimate builder, loaded the way the dashboard loads it (harness from estimate-two-copies-2026-12-10) ──
const APP_FILES = ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'company-profile.js', 'tenant-rules.js', 'product-data.js',
  'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'estimate-scope-standard.js', 'form-numbers.js', 'claim-wording-filter.js',
  'estimate-supplement.js', 'estimate-finalization.js', 'estimate-v2-ui.js'];
async function bootBuilder(profile) {
  const byId = {};
  const el = (tag) => { const c = new Set(); return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, checked: false, firstChild: null,
    classList: { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, on) => { if (on === undefined ? !c.has(x) : on) c.add(x); else c.delete(x); } },
    appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, setSelectionRange() {}, remove() {} }; };
  const document = { head: el('head'), body: el('body'), createElement: el, getElementById: (id) => byId[id] || null, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = { localStorage, document, addEventListener() {}, removeEventListener() {} };
  win.window = win;
  const sandbox = { window: win, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: String }, location: { origin: 'https://example.test', hostname: 'x' } };
  vm.createContext(sandbox);
  APP_FILES.forEach((f) => vm.runInContext(js(f), sandbox, { filename: f }));
  if (profile) await win._saveCompanyProfile(profile);
  return { W: win, UI: win.EstimateV2UI, V2: win.EstimateV2UI._test };
}
const NO_CLAIM = { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' };
function fillBuilder(app, edit) {
  const st = app.UI.getState();
  Object.assign(st, { mode: 'per-sq', jobMode: 'cash', tier: 'better', county: '', claim: Object.assign({}, NO_CLAIM), passThru: [], upgrades: [], minJobCharge: null, jobType: null, workKind: null,
    customer: { name: 'Pat Homeowner', address: CUSTOMER_ADDR }, scope: ['LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS', 'RFG DRPE-AL'].map((code) => ({ code })) });
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 4400, pitch: 6, waste: 1.15, ridgeLf: 60, eaveLf: 160, rakeLf: 120, valleyLf: 30, pipes: 3, chimneys: 1 });
  if (edit) edit(st);
}
// One click on a copy button: the on-screen document and what the server was asked to print.
async function clickCopy(app, format) {
  const asked = [], opened = [];
  app.W._functions = {};
  app.W._httpsCallable = (fns, name) => async (arg) => { asked.push(arg); return { data: { ok: true, url: 'https://example.test/e.pdf', filename: arg.filename } }; };
  app.W.NBDDocViewer = { open: (o) => { opened.push(o); } };
  app.W.showToast = () => {};
  await app.UI.finalize(format);
  return { payload: asked[0] ? asked[0].payload : null, viewer: opened[0] || {}, html: (opened[0] && opened[0].html) || '' };
}
const cardDeposits = (html) => [...html.matchAll(/class="tier-deposit"[^>]*>([^<]*)</g)].map((m) => m[1].trim());

section('6. Option cards on screen: the same deposit as the PDF, with no customer linked');
{
  const app = await bootBuilder();
  fillBuilder(app);
  const r = await clickCopy(app, 'retail-quote');
  const pdf = r.payload.tierList.map((t) => t.priceNote);
  const over = r.payload.tierList.filter((t) => t.total > 25000);
  ok('the quote has packages over $25,000 in Ohio', over.length > 0, r.payload.tierList.map((t) => t.total));
  ok('every card shows the PDF\'s deposit', cardDeposits(r.html).join('|') === pdf.join('|'), { screen: cardDeposits(r.html), pdf });
  ok('a package over $25,000 asks at most 10% at signing', over.every((t) => cents(String(t.priceNote).replace(/[^\d.]/g, '')) <= cents(t.total) / 10), over.map((t) => [t.total, t.priceNote]));
  const loan = await bootBuilder();
  fillBuilder(loan, (s) => { s.constructionLoan = true; });
  const l = await clickCopy(loan, 'retail-quote');
  ok('a construction-loan job: screen and PDF still agree', cardDeposits(l.html).join('|') === l.payload.tierList.map((t) => t.priceNote).join('|'), { screen: cardDeposits(l.html), pdf: l.payload.tierList.map((t) => t.priceNote) });
}

section('12. The Internal View never downloads as a customer proposal');
{
  const app = await bootBuilder();
  fillBuilder(app, (s) => { s.mode = 'line-item'; });
  const r = await clickCopy(app, 'internal-view');
  ok('no server PDF is asked for: the download is the INTERNAL copy on screen', r.payload === null && !r.viewer.url && /Eyes Only|Internal Use Only/.test(r.html), r.payload && r.payload.coverSub);
  ok('the customer copy still gets its server PDF', !!(await clickCopy(app, 'retail-quote')).payload);
}

section('7. Supplement letter: priced like the estimate, and it adds up');
{
  const app = await bootBuilder();
  const S = app.W.EstimateSupplement;
  const parent = { id: 'E1', grandTotal: 14000, materialMarkupPct: 0.25, overheadPct: 0.1, profitPct: 0.1, rows: [{ code: 'IWS', desc: 'Ice and water shield', quantity: 6, materialCostPerUnit: 40, laborCostPerUnit: 20 }] };
  const s = S.createSupplement(parent, { reason: 'Rotted decking under the first layer' });
  S.addItem(s, { code: 'DECK', name: 'Decking, 4x8 sheet', unit: 'EA', quantity: 3, materialCost: 100, laborCost: 33.33 });
  S.modifyItemQuantity(s, 'IWS', 9.5, 'The eave is longer than measured');
  const letter = S.formatSupplementLetter(s, { customer: { name: 'Margaret Testworth', address: CUSTOMER_ADDR }, claim: { carrier: 'Test Mutual', number: 'CLM-1', dateOfLoss: '2026-05-01' } });
  const t = text(letter.html);
  ok('material prints at the price ($125.00), never our cost ($100.00)', /\$125\.00 \$33\.33 \$474\.99/.test(t) && !/\$100\.00/.test(t), t.slice(t.indexOf('Decking'), t.indexOf('Decking') + 200));
  ok('the quantity change prints at the price: 3.5 more at $50 + $20 = $245.00', /\$245\.00/.test(t));
  const row = (label) => { const m = new RegExp(label + ' (−?\\$[\\d,]+(?:\\.\\d\\d)?)').exec(t); return m ? cents(m[1].replace('−', '-').replace(/[$,]/g, '')) : null; };
  const parts = ['Supplement — Material', 'Supplement — Labor', 'Supplement — Overhead', 'Supplement — Profit', 'Rounding'].map(row);
  ok('the lines add up to Material + Labor', parts[0] + parts[1] === 47499 + 24500, parts);
  ok('Material + Labor + Overhead + Profit + Rounding = SUPPLEMENT TOTAL', parts.every((c) => c !== null) && parts.reduce((a, b) => a + b, 0) === row('SUPPLEMENT TOTAL') && row('SUPPLEMENT TOTAL') === cents(s.supplementTotal), { parts, total: row('SUPPLEMENT TOTAL') });
  ok('the total itself is unchanged', s.supplementTotal === 875, s.supplementTotal);
}

section('One quote, every paper: contract, invoice (screen and PDF), receipt and proposal agree to the cent');
{
  // Odd quantities, 7% tax, and a round-up of more than half a $25 step.
  const est = savedEstimate([['Architectural shingles', 21.37, 'SQ', 7313.41], ['Drip edge', 183.5, 'LF', 641.07], ['Pipe boot', 3, 'EA', 187.33], ['Gutters, 5 inch K-style', 97.25, 'LF', 1213.77], ['Dumpster, not used', 0, 'EA', 0]], 0.07);
  const price = cents(est.grandTotal);
  const roundUp = price - cents(est.subtotal) - cents(est.taxAmount);
  ok('the quote: $9,355.58 + $654.89 tax + $14.53 round-up = $10,025.00', cents(est.subtotal) === 935558 && cents(est.taxAmount) === 65489 && roundUp === 1453 && price === 1002500, est);
  const amounts = (html, cell) => [...String(html).matchAll(cell)].map((m) => cents(m[1].replace(/,/g, '')));
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  for (const type of ['contract', 'proposal']) {
    const d = makeDoc(nbd, type, est, { projectDescription: 'Replace the roof.' });
    const t = text(d.html);
    const table = /<tbody>([\s\S]*?)<\/tbody>/.exec(d.html.slice(d.html.search(/Itemized|line-items|Unit Price/i)));
    const lines = table ? [...table[1].matchAll(/<tr[\s\S]*?<\/tr>/g)].map((r) => { const c = amounts(r[0], /\$([\d,]+\.\d\d)\s*<\/td>/g); return c[c.length - 1]; }).filter((c) => c != null) : [];
    ok(type + ': its lines, tax and rounding add up to $10,025.00', lines.length >= 6 && sum(lines) === price, { n: lines.length, sum: sum(lines) });
    ok(type + ': it states $10,025.00', t.indexOf('$10,025.00') !== -1);
  }
  const inv = makeDoc(nbd, 'invoice', est);
  const p = inv.server;
  ok('invoice PDF: lines + tax + rounding = total = $10,025.00', sum(p.lines.map((l) => cents(l.lineTotal))) === cents(p.subtotal) && cents(p.subtotal) + cents(p.tax) + cents(p.rounding) === price && cents(p.total) === price && cents(p.balanceDue) === price, { sub: p.subtotal, tax: p.tax, rounding: p.rounding, total: p.total });
  ok('invoice PDF prints Balance Due $10,025', /Balance Due \$10,025(?!\.[1-9])/.test(serverPaper('invoice', p)));
  ok('invoice on screen: Balance Due $10,025.00', balanceDue(inv.html) === price);

  const rc = makeDoc(nbd, 'receipt', est, { amountPaid: est.grandTotal, contractTotal: est.grandTotal, paymentMethod: 'Check', workPerformed: 'Roof replaced.' });
  ok('receipt PDF: $10,025.00 received, $0 left', cents(rc.server.amount) === price && cents(rc.server.contractTotal) === price && rc.server.balanceRemaining === 0);
  ok('receipt on screen: $10,025.00, paid in full', /rct-paid-amount">\$10,025\.00</.test(rc.html) && /PAID IN FULL/.test(rc.html));

  // The signed contract (e-sign) reads the same rows on the server.
  const srvRows = require(path.join(FN, 'customer-estimate-rows.js')).buildDisplayRows(est);
  ok('e-signed contract lines add up to the same $10,025.00', sum(srvRows.map((r) => cents(r.total))) === price, srvRows.map((r) => [r.desc, r.total]));
}

// ── end of sections ──
console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
if (failed) console.log('FAILED:\n  - ' + fails.join('\n  - '));
process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
