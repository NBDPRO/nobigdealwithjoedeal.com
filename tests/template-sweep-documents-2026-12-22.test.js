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

section('5. Quick Quote: the deposit follows deposit-rule.js and the company\'s own rule');
{
  const QQ = require(path.join(JS, 'quick-quote-logic.js'));
  const SRV = require(path.join(FN, 'quick-quote.js'));
  ok('both copies are the same file', js('quick-quote-logic.js') === fs.readFileSync(path.join(FN, 'quick-quote-logic.js'), 'utf8'));
  const quote = (total, o) => QQ.buildModel(Object.assign({ company: QQ.companyFor(QQ.NBD_OWNER_UID), lines: [{ text: 'Roof replacement', price: String(total) }], lead: { firstName: 'Margaret', address: CUSTOMER_ADDR } }, o || {}));
  const oh = quote(30000);
  ok('Ohio $30,000: 10% at signing, then delivery, then the balance (was 50%)', oh.terms.depositCents === 300000
    && oh.terms.text === '10% deposit ($3,000.00) to schedule the work. $12,000.00 is due when your materials are delivered or work begins. The balance ($15,000.00) is due at completion.', oh.terms);
  ok('the PDF prints the 10% and no 50%', /10% deposit \(\$3,000\.00\)/.test(QQ.renderHtml(oh)) && !/50% deposit/.test(QQ.renderHtml(oh)));
  const link = QQ.paymentLinkPlan(oh.totals, oh.terms);
  ok('a deposit card link asks for the same $3,000', link.ok && link.choice === 'deposit' && link.amountCents === 300000, link);
  ok('Ohio $25,000 exactly: unchanged, exact 50%', quote(25000).terms.text === '50% deposit ($12,500.00) to schedule the work. The balance ($12,500.00) is due at completion.');
  ok('NBD\'s deposit stays an exact half, not rounded to $25', quote(5333.33).terms.depositCents === 266667, quote(5333.33).terms);
  ok('Kentucky $30,000: unchanged, 50%', quote(30000, { lead: { address: '88 River Rd, Covington, KY 41011' } }).terms.depositCents === 1500000);
  const opt = quote(24500, { options: [{ text: 'New gutters', price: '1850' }] });
  ok('an option that takes an Ohio job over $25,000 drops its deposit to 10%', /^50% deposit \(\$12,250\.00\)/.test(opt.terms.text) && /the deposit is 10% of the new total\.$/.test(opt.terms.text), opt.terms.text);
  // Joe, 2026-12-30: no payment terms print until the state is filled in (it printed 50% with a warning).
  ok('no state on a $30,000 job: no terms print, and the rep is told why', ((x) => x.terms.text === '' && /has no state/.test(x.terms.warning))(quote(30000, { lead: { address: '1420 Birch Ridge Rd' } })));

  // A saved quote's default terms follow its price; the rep's own words stay.
  const old = { lines: [{ text: 'Roof', cents: 3000000 }], options: [], baseTotalCents: 3000000, termsText: '50% deposit ($15,000.00) to schedule the work. The balance ($15,000.00) is due at completion.' };
  const again = (qq) => QQ.buildModel(Object.assign(QQ.inputFromRecord({ quickQuote: qq }), { lead: { address: CUSTOMER_ADDR } })).terms.text;
  ok('a quote saved with the old 50% default now prints the 10% terms', /^10% deposit/.test(again(old)), again(old));
  const OWN = 'Half when the dumpster lands, half at the end.';
  ok('the rep\'s own wording is kept', again(Object.assign({}, old, { lines: [{ text: 'Roof', cents: 2500000 }], termsText: OWN })) === OWN);
  ok('…but not in Ohio over $25,000, where half is more than the 10% allowed (2026-12-30)', /^10% deposit/.test(again(Object.assign({}, old, { termsText: OWN }))));
  ok('a new record says its terms are the default', QQ.toEstimateRecord(oh).quickQuote.termsDefault === true && QQ.toEstimateRecord(quote(20000, { termsText: 'My words.' })).quickQuote.termsDefault === false);

  // A card link was made for one deposit: a new percentage drops it, the same one keeps it.
  const at = (pct) => QQ.toEstimateRecord(quote(9000, { depositConfig: { CASH_DEPOSIT_PCT: pct } }));
  ok('a changed deposit percentage drops the card link made for the old one', QQ.moneyKey(at(30)) !== QQ.moneyKey(at(40)) && QQ.moneyKey(at(30)) === QQ.moneyKey(at(30)), QQ.moneyKey(at(30)));

  // Another company, through the real server endpoint: its saved rule, or none.
  const preview = async (profile) => {
    const docs = { 'estimates/q1': Object.assign({ userId: 'u1', companyId: 'oaks1', leadId: 'L1' }, QQ.toEstimateRecord(quote(10000))),
      'leads/L1': { userId: 'u1', companyId: 'oaks1', firstName: 'Margaret', address: CUSTOMER_ADDR, email: 'm@example.com' }, 'companyProfile/oaks1': profile };
    let html = '';
    const r = await SRV.handle({ db: { collection: () => ({ get: async () => ({ docs: [] }) }), doc: (p) => ({ get: async () => ({ exists: !!docs[p], data: () => docs[p] }) }) }, bucket: null, env: {}, logger: { info() {}, warn() {}, error() {} }, now: () => Date.UTC(2026, 11, 22),
      SendGuard: { callerCanAccessLead: () => true }, KyLaw: require(path.join(FN, 'ky-insurance-law.js')), stripeKey: () => '', renderPdf: async (h) => { html = h; return Buffer.from('x'); }, tenantSender: async () => null },
    { uid: 'u1', companyId: 'oaks1', role: 'company_admin' }, { action: 'preview', quoteId: 'q1' });
    return { terms: r.terms, html: text(html) };
  };
  const none = await preview({ brand: OAKS });
  ok('another company with no deposit rule: no deposit, no NBD card fee', none.terms.text === 'Payment in full ($10,000.00) is due at completion.' && !/card processing fee|Zelle/.test(none.html), none);
  const own = await preview({ brand: OAKS, businessRules: { deposit: { noDepositUnderCents: 100000, depositPct: 30, roundToCents: 2500 } } });
  ok('another company with a 30% rule: 30%', own.terms.depositCents === 300000 && /^30% deposit \(\$3,000\.00\)/.test(own.terms.text), own.terms);
}

section('5b. Quick Quote screen: the rep sees the same terms');
{
  const { makeDom } = require('./lib/src-kit');
  const open = async (env, lead, rec) => {
    const dom = makeDom();
    const W = env.win;
    W._customerId = 'L1'; W._currentLead = lead; W._customerPhotos = []; W.nbdModal = { open() {}, close() {} }; W.db = {}; W.collection = () => 'jobs'; W.getDocs = async () => ({ forEach() {} }); W.NBDJurisdiction = require(path.join(JS, 'ky-insurance-law.js')); delete W.openQuickQuote; delete W.NBDQuickQuote;
    const sb = { window: W, document: dom.document, location: { hostname: 'x' }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout };
    ['quick-quote-logic.js', 'quick-quote.js'].forEach((f) => vm.runInNewContext(js(f), sb, { filename: f }));
    await W.openQuickQuote(rec);
    return dom.document.getElementById('qqBody').textContent + ' TERMS:' + dom.document.getElementById('qqTerms').value;
  };
  const rec = (cents) => ({ type: 'quick_quote', quickQuote: { lines: [{ text: 'Roof replacement', cents }], options: [] } });
  const lead = { firstName: 'Margaret', address: CUSTOMER_ADDR };
  const n = await open(docEnv('nbd'), lead, rec(3000000));
  ok('NBD, Ohio $30,000: Deposit to schedule $3,000.00', /Deposit to schedule ?\$3,000\.00/.test(n) && /TERMS:10% deposit/.test(n), n.slice(-300));
  const o = await open(docEnv('oaks'), lead, rec(1000000));
  ok('another company, no rule set: payment in full at completion', /TERMS:Payment in full \(\$10,000\.00\) is due at completion\.$/.test(o), o.slice(-300));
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

// ── The estimate builder, loaded the way the dashboard loads it (harness from estimate-two-copies-2026-12-10) ──
const APP_FILES = ['estimate-config.js', 'ky-insurance-law.js', 'deposit-rule.js', 'company-profile.js', 'tenant-rules.js', 'product-data.js',
  'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'roof-systems.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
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
  // This browser holds the company's saved rates (the starters), so no roof quote stops (old-roof-rates-stop-2026-12-29).
  win._companyProfile.pricing.tierRates = Object.assign({}, win.NBD_ESTIMATE_CONFIG.TIER_RATES);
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

section('11. "Packages to show" and their order apply to the PDF too');
{
  const app = await bootBuilder({ businessRules: { tiers: { proposalTiers: ['good', 'better', 'best'], proposalOrder: 'topDown' } } });
  fillBuilder(app);
  const names = (await clickCopy(app, 'retail-quote')).payload.tierList.map((t) => t.name);
  const label = (k) => app.W.NBD_ESTIMATE_CONFIG.tierLabel(k);
  ok('three chosen packages, highest first (was all five)', names.join() === ['best', 'better', 'good'].map(label).join(), names);
  const all = await bootBuilder();
  fillBuilder(all);
  ok('no setting: all five, cheapest first, as before', (await clickCopy(all, 'retail-quote')).payload.tierList.map((t) => t.name).join() === ['economy', 'good', 'better', 'best', 'beyond'].map(label).join());
  fillBuilder(app, (s) => { s.tier = 'beyond'; });
  ok('the quoted package always prints, even when it is not one of them', (await clickCopy(app, 'retail-quote')).payload.tierList.some((t) => t.name === label('beyond')));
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

section('20. Dates on the server papers are written out, on the right day');
{
  const wasTz = process.env.TZ;
  for (const tz of ['America/New_York', 'Pacific/Honolulu', 'Pacific/Auckland']) {
    process.env.TZ = tz;
    const inv = makeDoc(nbd, 'invoice', savedEstimate([['Repair', 1, 'JOB', 500]], 0), { invoiceDate: '2026-12-22', dueDate: '2026-12-29' }).server;
    ok(tz + ': invoice December 22, due December 29', serverPaper('invoice', inv).indexOf('Due December 29, 2026') !== -1 && inv.projectMeta.map((m) => m.value).join().indexOf('December 22, 2026') === 0 && !/\d{4}-\d{2}-\d{2}/.test(serverPaper('invoice', inv)), inv.projectMeta);
    const ct = makeDoc(nbd, 'contract', savedEstimate([['Repair', 1, 'JOB', 5000]], 0), { contractDate: '2026-12-22', startDate: '2027-01-04', estimatedCompletion: '2027-01-08', projectDescription: 'Repair.' }).server;
    ok(tz + ': contract start January 4', ct.contract.startDate === 'January 4, 2027' && ct.projectMeta.some((m) => m.label === 'Start' && m.value === 'January 4, 2027') && ct.transactionDate === '2026-12-22', ct.contract);
    const rc = makeDoc(nbd, 'receipt', null, { amountPaid: 500, paymentDate: '2026-12-22', workPerformed: 'Repair.' });
    ok(tz + ': receipt December 22 on both copies', rc.server.payment.date === 'December 22, 2026' && /Date Paid: December 22, 2026/.test(text(rc.html)), rc.server.payment);
  }
  if (wasTz === undefined) delete process.env.TZ; else process.env.TZ = wasTz;
  const app = await bootBuilder();
  const S = app.W.EstimateSupplement;
  const s = S.createSupplement({ id: 'E1', grandTotal: 1000, rows: [] }, { reason: 'x' });
  S.addItem(s, { code: 'A', name: 'Item', quantity: 1, laborCost: 10 });
  ok('supplement letter: Date of Loss May 1, 2026', /Date of Loss May 1, 2026/.test(text(S.formatSupplementLetter(s, { claim: { dateOfLoss: '2026-05-01' } }).html)));
}

section('14. Itemized scope: no "Joe\'s preferred" on a carrier\'s paper');
{
  const app = await bootBuilder();
  const nail = app.W.NBD_XACT_CATALOG.find('RFG NAIL-LUMA');
  ok('the fastener keeps its reason, without Joe\'s name', /^LumaNails engineered ring-shank fasteners/.test(nail.reason));
  fillBuilder(app, (s) => { s.mode = 'line-item'; s.jobMode = 'insurance'; s.scope = [{ code: 'RFG 240-GAF-HDZ' }, { code: 'RFG NAIL-LUMA' }]; s.claim = Object.assign({}, NO_CLAIM, { carrier: 'Test Mutual', number: 'CLM-1', deductible: 1000 }); });
  const t = text((await clickCopy(app, 'insurance-scope')).html);
  ok('the printed scope names the fastener and not Joe\'s preference', /LumaNails/.test(t) && !/Joe's preferred|Best-tier/.test(t));
}

section('15. Names keep every letter on signed contracts and cancel notices');
{
  const EP = require(path.join(FN, 'estimate-esign-pdf.js')), CN = require(path.join(FN, 'cancel-notice-pdf.js')), ST = require(path.join(FN, 'esign-stamp.js'));
  const { PDFDocument, StandardFonts } = require(path.join(FN, 'node_modules/pdf-lib'));
  const zlib = require('zlib');
  // The words on a pdf-lib page: every text string in its content streams.
  const pdfText = (bytes) => { const b = Buffer.from(bytes); let out = ''; let i = 0;
    while ((i = b.indexOf('stream', i)) !== -1) { let s = i + 6; if (b[s] === 13) s++; if (b[s] === 10) s++; const e = b.indexOf('endstream', s); if (e === -1) break;
      let c = b.subarray(s, e); try { c = zlib.inflateSync(c); } catch (_) { /* plain */ }
      out += (c.toString('latin1').match(/<([0-9A-Fa-f]+)>\s*Tj/g) || []).map((h) => Buffer.from(h.slice(1, h.indexOf('>')), 'hex').toString('latin1')).join(' ') + ' '; i = e + 9; }
    return out; };
  const doc = async () => { const d = await PDFDocument.create(); await d.embedFont(StandardFonts.Helvetica); d.addPage([612, 792]); return d.save(); };
  const who = 'Nguyễn Thị Hương & Björn Łukasz-Đặng';
  const contract = await EP.buildEstimateContractPdf({ companyName: 'Test Roofing Co', sellerAddress: '12 Mill St, Goshen, OH 45122', state: 'KY', title: 'Roofing Contract', preparedDate: 'December 22, 2026',
    customer: { name: who, address: '88 River Rd, Covington, KY 41011' }, lines: [{ name: 'Repair', quantity: '1 JOB', lineTotalCents: 50000 }], totalCents: 50000, signers: [{ id: 's0', name: who }] });
  const ct = pdfText(contract.bytes);
  ok('contract: "Nguyen Thi Huong" (was "Nguyn Th Hng"), and ö stays ö', ct.indexOf('Nguyen Thi Huong & Björn Lukasz-Dang') !== -1, (/Ngu[^<]{0,60}/.exec(ct) || [ct.slice(0, 200)])[0]);
  const notice = await CN.appendCancelNotice(await doc(), { transactionDate: Date.UTC(2026, 11, 22, 17), sellerName: 'Test Roofing Co', sellerAddress: '12 Mill St, Goshen, OH 45122', homeownerName: who, propertyAddress: '88 River Rd, Covington, KY 41011', state: 'KY' });
  ok('cancel notice: the same', pdfText(notice.bytes).indexOf('Nguyen Thi Huong & Björn Lukasz-Dang') !== -1);
  ok('signature certificate: the same', ST.winAnsiSafe('Hương “Ana” Ķīlis — é') === 'Huong "Ana" Kilis - é', ST.winAnsiSafe('Hương “Ana” Ķīlis — é'));
  ok('a letter with no Latin form is seen, not lost', ST.winAnsiSafe('李 Wei') === '? Wei');
}

section('32. A real person or street called Sample gets a cancel notice; a placeholder still does not');
{
  const CN = require(path.join(FN, 'cancel-notice-pdf.js'));
  const base = { homeownerName: 'Margaret Testworth', propertyAddress: CUSTOMER_ADDR, transactionDate: '2026-12-22' };
  const server = (o) => CN.cancelNoticeBlockers(Object.assign({}, base, o)).join();
  const screen = (o) => { const d = Object.assign({}, base, o); return nbd.dg.cancelNoticeBlockers({ homeownerName: d.homeownerName, address: d.propertyAddress, contractDate: d.transactionDate }, 'America/New_York').join(); };
  for (const [what, o] of [['Robin Sample', { homeownerName: 'Robin Sample' }], ['1420 Sample Ridge Rd', { propertyAddress: '1420 Sample Ridge Rd, Cincinnati, OH 45230' }], ['88 SAMPLE ST', { propertyAddress: '88 SAMPLE ST, COVINGTON, KY 41011' }]]) {
    ok(what + ' is real: made on both', server(o) === '' && screen(o) === '', [server(o), screen(o)]);
  }
  for (const [what, o, field] of [['SAMPLE CUSTOMER', { homeownerName: 'SAMPLE CUSTOMER' }, 'homeownerName'], ['Sample Homeowner', { homeownerName: 'Sample Homeowner' }, 'homeownerName'], ['Sample', { homeownerName: 'Sample' }, 'homeownerName'], ['Jane Doe (SAMPLE)', { homeownerName: 'Jane Doe (SAMPLE)' }, 'homeownerName'],
    ['123 Sample St', { propertyAddress: '123 Sample St' }, 'propertyAddress'], ['Sample Address', { propertyAddress: 'Sample Address' }, 'propertyAddress'], ['[Property Address]', { propertyAddress: '[Property Address]' }, 'propertyAddress'], ['a blank', { homeownerName: ' ' }, 'homeownerName']]) {
    ok(what + ' is still refused on both', server(o) === field && screen(o) === field, [server(o), screen(o)]);
  }
}

section('JT3. GAF System Plus prints only on a GAF shingle roof');
{
  const app = await bootBuilder();
  const J = app.W.JobTemplates;
  const estOf = (id) => {
    const tpl = J.get(id);
    const res = J.resolveSelection([{ templateId: id }], { tier: 'better', measurements: Object.assign({ rawSqft: 2400, pitch: 6, waste: 1.15, ridgeLf: 48, eaveLf: 110, rakeLf: 80, pipes: 3, chimneys: 1, stories: 1, tearOffLayers: 1 }, tpl.measurements || {}), taxOn: false });
    return JSON.parse(JSON.stringify(Object.assign({ id: 'E1' }, J.buildEstimatePayload(res, {}))));
  };
  const swap = (est, code, desc) => { est.rows.forEach((r) => { if (/^RFG 240-GAF/.test(r.code)) { r.code = code; r.desc = desc; r.name = desc; } }); return est; };
  const noConfig = docEnv('nbd', 'estimate-config.js');   // customer.html's fallback wording
  const papers = (env, est) => { const c = makeDoc(env, 'contract', est, { projectDescription: 'Replace the roof.', warrantyTier: 'better' }), p = makeDoc(env, 'proposal', est, { projectDescription: 'Replace the roof.', warrantyTier: 'better' });
    return [text(c.html), text(p.html), String(c.server.warranty)]; };
  const cases = [['TPO', estOf('jt_sp_tpo_flat_full')], ['modified bitumen', estOf('jt_sp_modbit_lowslope')], ['standing seam', estOf('jt_sp_standing_seam_full')], ['screw-down metal', estOf('jt_sp_exposed_fastener_metal')], ['cedar shake', estOf('jt_sp_cedar_shake_replacement')],
    ['Owens Corning', swap(estOf('jt_fr_asphalt_better'), 'RFG 240-OC-DUR', 'Owens Corning Duration')], ['IKO', swap(estOf('jt_fr_asphalt_better'), 'RFG 240-IKO', 'IKO Cambridge Architectural')], ['TAMKO', swap(estOf('jt_fr_asphalt_better'), 'RFG 240-TAMKO-HERITAGE', 'TAMKO Heritage')],
    ['a metal line typed by hand', { id: 'E2', grandTotal: 9000, lineItems: [{ description: 'Standing seam metal roof', quantity: 1, amount: 9000 }] }]];
  for (const [what, est] of cases) {
    const all = [].concat(papers(nbd, est), papers(noConfig, est));
    ok(what + ': contract, proposal and PDF promise the 10 years labor and no GAF warranty', all.every((t) => /10-year written workmanship/.test(t) && !/System Plus/.test(t)), (all.find((t) => /System Plus/.test(t)) || '').replace(/^.*?(.{80}System Plus.{80}).*$/, '$1'));
  }
  const gaf = papers(nbd, estOf('jt_fr_asphalt_better')).concat(papers(noConfig, estOf('jt_fr_asphalt_better')).slice(2), papers(nbd, estOf('jt_fr_storm_claim')));
  ok('GAF shingles: unchanged, System Plus stays', gaf.every((t) => /GAF System Plus warranty included — GAF's manufacturer warranty on the GAF shingles and qualifying GAF accessories \(GAF terms apply\)/.test(t)));
  ok('an estimate whose lines name no roof: unchanged', papers(nbd, { id: 'E3', priceMode: 'per-sq', prices: { better: 12000 }, selectedTier: 'better', grandTotal: 12000, rows: [] }).every((t) => /System Plus/.test(t)));

  // The certificate's short line (customer page): the real block, lifted.
  const cb = js('customer-bootstrap.module.js').replace(/\r\n/g, '\n');
  const block = cb.slice(cb.indexOf('  const _tierKey = _jobW ?'), cb.indexOf('\n\n  // Accent is a literal here'));
  const blurb = (rows) => vm.runInNewContext('(() => {' + block + '\nreturn warrantyBlurb; })()', { window: nbd.win, _jobW: null, _jw: null, est: { tier: 'best', rows } });
  ok('Elite certificate on IKO: no GAF System Plus', blurb([{ code: 'RFG 240-IKO', desc: 'IKO Cambridge Architectural' }]) === '20-year labor warranty · fully transferable + annual inspection', blurb([{ code: 'RFG 240-IKO' }]));
  ok('Elite certificate on GAF: unchanged', / \+ GAF System Plus$/.test(blurb([{ code: 'RFG 240-GAF-HDZ', desc: 'GAF Timberline HDZ' }])));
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
    ok(type + ': its lines, tax and rounding add up to $10,025.00', lines.length === 6 && sum(lines) === price, { n: lines.length, sum: sum(lines) });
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
