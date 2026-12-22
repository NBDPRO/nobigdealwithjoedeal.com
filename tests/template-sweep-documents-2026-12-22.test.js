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
function docEnv(tenant) {
  const nbd = tenant !== 'oaks';
  const uid = nbd ? NBD_UID : 'oaks1';
  const win = { _user: { uid, displayName: nbd ? 'Joe Deal' : 'Pat Oaks' }, _userClaims: { companyId: uid }, addEventListener() {}, removeEventListener() {} };
  win.window = win;
  const node = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const sandbox = { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: node, head: node(), body: node() },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl, location: { hostname: 'x', origin: 'https://example.test' }, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} } };
  vm.createContext(sandbox);
  ['ky-insurance-law.js', 'deposit-rule.js', 'tenant-rules.js', 'company-profile.js', 'estimate-config.js', 'customer-estimate-rows.js', 'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js']
    .forEach((f) => vm.runInContext(js(f), sandbox, { filename: f }));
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
  ok('"settles the job in full" says so on the cover', full.server.coverTagline === 'Paid<br>in full.' && /PAID IN FULL/.test(full.html));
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

section('9. The letterhead carries the company\'s address, never the customer\'s');
for (const [who, env] of [['NBD', nbd], ['another company', oaks]]) {
  const head = text(env.dg.renderHeader({ address: CUSTOMER_ADDR }));
  ok(who + ': the customer\'s address is not in the letterhead', head.indexOf('Birch Ridge') === -1, head);
}
ok('another company: its own address is', text(oaks.dg.renderHeader({ address: CUSTOMER_ADDR })).indexOf('12 Mill St, Goshen, OH 45122') !== -1);

section('10. A quantity-0 item with no price is not included work');
{
  const est = savedEstimate([['Architectural shingles', 22.4, 'SQ', 9871.37], ['Step flashing', 0, 'EA', 0], ['Haul away (included)', 1, 'JOB', 0]], 0);
  for (const type of ['contract', 'proposal', 'invoice']) {
    const t = text(makeDoc(nbd, type, est, { projectDescription: 'Replace the roof.' }).html);
    ok(type + ': no "Step flashing" line, and a real $0 included line stays', t.indexOf('Step flashing') === -1 && t.indexOf('Haul away (included)') !== -1);
  }
  const srv = require(path.join(FN, 'customer-estimate-rows.js'));
  ok('server copy agrees', srv.buildDisplayRows(est).every((r) => r.desc !== 'Step flashing') && srv.buildDisplayRows(est).some((r) => r.desc === 'Haul away (included)'));
  const classic = { id: 'C', lineItems: [{ description: 'Roof repair', quantity: 1, amount: 480 }, { description: 'Dumpster', quantity: 0, unitPrice: 400, amount: 0 }] };
  ok('classic estimate: same rule', srv.buildDocLineItems(classic).map((l) => l.description).join() === 'Roof repair', srv.buildDocLineItems(classic));
}

section('13. Quick Quote: another company\'s name is on it');
{
  const QQ = require(path.join(JS, 'quick-quote-logic.js'));
  const co = QQ.companyFor('oaks1', { brand: OAKS });
  const html = QQ.renderHtml(QQ.buildModel({ company: co, lines: [{ text: 'Repair', price: '500' }], lead: { address: CUSTOMER_ADDR } }));
  ok('header and contractor signature line say Oaks Roofing LLC (were blank)', /class="co-name">Oaks Roofing LLC</.test(html) && /class="sig"><div>Oaks Roofing LLC</.test(html));
  const un = QQ.companyFor('new1', { brand: { legalName: 'No Big Deal Home Solutions', contact: { phone: '(859) 420-7382' } } });
  ok('a company that has not set its name never prints NBD\'s', un.name === '' && un.phone === '', un);
  ok('NBD\'s own header is unchanged', QQ.companyFor(QQ.NBD_OWNER_UID).name === 'No Big Deal Solutions LLC' && QQ.companyFor(QQ.NBD_OWNER_UID).signoff === 'Joe Deal, Owner');
}

section('23. Quick Quote: the chosen valid-through date reaches the estimate link and the proposal');
{
  const QQ = require(path.join(JS, 'quick-quote-logic.js'));
  const rec = QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'Repair', price: '500' }], quoteDate: '2026-12-22', validThrough: '2027-02-15', lead: { address: CUSTOMER_ADDR } }));
  ok('saved as validThrough, the name they read', rec.validThrough === '2027-02-15', rec.validThrough);
  const t = text(makeDoc(nbd, 'proposal', Object.assign({ id: 'E1' }, rec), { projectDescription: 'Repair.' }).html);
  ok('the proposal made from it says February 15, 2027', /February 15, 2027/.test(t));
}

// ── end of sections ──
console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
if (failed) console.log('FAILED:\n  - ' + fails.join('\n  - '));
process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
