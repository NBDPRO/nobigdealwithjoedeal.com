/**
 * tests/deposit-rule.test.js — ONE deposit rule, and every surface prints it.
 *
 * Jo's rule (2026-09-25; threshold edge 2026-12-17): cash $2,000 or less no
 * deposit; cash over $2,000 50% before work begins in Ohio (Joe, 2026-12-27) or
 * balance on completion; insurance the agreement's
 * schedule since 2026-12-27 (it was the deductible + the ACV payment), the
 * deductible the homeowner's own and never waived / reduced. Before this suite the app answered five
 * ways at once: V2's on-screen Retail Quote fell back to 50/50, the server
 * Retail Quote PDF hard-coded "25% at contract signing", invoices defaulted to
 * 50%, insurance quotes printed $0, the contract said "Fifty percent (50%)",
 * and Job Templates saved no deposit (so a $555 repair invoiced a 50% one).
 *
 * TABLE-DRIVEN, THROUGH THE REAL CODE. Every case below is run through:
 *   A. RULE          docs/pro/js/deposit-rule.js compute()
 *   B. V2 BUILDER    the real estimate-v2-ui.js: a saved doc rehydrated and
 *                    re-stamped by effectiveEstimate() (live claim fields)
 *   C. ON-SCREEN     the real estimate-finalization.js Retail / Single Quote
 *   D. SERVER PDF    V2's real _buildEstimatePayload, compiled through the
 *                    REAL functions/print/templates/estimate.hbs + helpers
 *   E. SAVE          V2's real _buildSavePayload (deposit + depositPlan)
 *   F. INVOICE       the real invoice-pipeline.js createInvoiceFromEstimate
 *   G. PORTAL        functions/deposit-plan-view.js on the saved doc, then the
 *                    real estimate-view.js render and portal.js's card snippet
 *   H. CONTRACT      the real doc-preflight.js → document-generator.js server
 *                    payload, compiled through the REAL contract.hbs
 *   I. CLOSE BOARD   the real close-board.js deal page
 *   J. JOB TEMPLATES the real job-templates.js payload
 *   K. ENGINE        estimate-builder-v2.js calcDeposit (classic delegates here)
 * The expected figures are written out by hand — never computed by the rule —
 * so a broken rule reddens every surface at once.
 *
 * Needs functions/ deps (handlebars) like estimate-v2-payload.test.js; fails,
 * not skips, without them.
 *
 * Run: node tests/deposit-rule.test.js   (DEPOSIT_VERBOSE=1 for ✓ lines)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; if (process.env.DEPOSIT_VERBOSE) console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : '')); }
}
function section(name) { console.log('\n' + name); }
const cents = (d) => Math.round(Number(String(d).replace(/[$,]/g, '')) * 100);
const stripTags = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'")
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ════════════════════════════════════════════════════════════════════
// Sandbox — the minimal fake DOM the upgrades / honest-paperwork suites use.
// ════════════════════════════════════════════════════════════════════
function makeSandbox(extraWin) {
  const byId = {};
  const listeners = {};
  function el(tag) {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, firstChild: null,
      classList: {
        add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); },
        toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      focus() {}, setSelectionRange() {}, remove() {},
    };
  }
  const document = {
    head: el('head'), body: el('body'), createElement: el,
    getElementById(id) {
      if (byId[id]) return byId[id];
      const e = el('div'); e.id = id; byId[id] = e; return e;
    },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
  };
  const store = {};
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; },
  };
  const win = Object.assign({ localStorage, document }, extraWin || {});
  win.window = win;
  const sandbox = {
    window: win, document, localStorage, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test', pathname: '/pro/dashboard' },
    URL, URLSearchParams,
  };
  vm.createContext(sandbox);
  return { win, sandbox, byId, listeners };
}
function load(env, rel) {
  vm.runInContext(read(rel), env.sandbox, { filename: path.basename(rel) });
}

// The real dashboard load order for these files (deposit-rule.js is eager
// right after estimate-config.js; the rest ride the `estimates` bundle).
const STACK = [
  'docs/pro/js/estimate-config.js',
  'docs/pro/js/deposit-rule.js',
  // ky-insurance-law.js is eager beside deposit-rule.js on both pages
  // (2026-09-27): the rule asks it which jobs get the Kentucky hold.
  'docs/pro/js/ky-insurance-law.js',
  'docs/pro/js/product-data.js',
  'docs/pro/js/roofivent-catalog.js',
  'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js',
  'docs/pro/js/estimate-catalog-xactimate.js',
  'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/job-templates-data.js',
  'docs/pro/js/job-templates.js',
  'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/invoice-pipeline.js',
  'docs/pro/js/estimate-finalization.js',
  'docs/pro/js/estimate-v2-ui.js',
];
const APP = makeSandbox();
STACK.forEach((f) => load(APP, f));
const W = APP.win;
const R = W.NBDDepositRule;
const CFG = W.NBD_ESTIMATE_CONFIG;
const V2 = W.EstimateV2UI && W.EstimateV2UI._test;
const FIN = W.EstimateFinalization;
const IP = W.InvoicePipeline;
const JT = W.JobTemplates;
const ENGINE = W.EstimateBuilderV2;
if (!R || !CFG || !V2 || !FIN || !IP || !JT || !ENGINE) {
  console.log('FATAL: stack did not load', { R: !!R, CFG: !!CFG, V2: !!V2, FIN: !!FIN, IP: !!IP, JT: !!JT, ENGINE: !!ENGINE });
  process.exit(1);
}

// Doc pre-flight + generator on their own page-shaped sandbox (docgen bundle).
const DOCS = makeSandbox({ _brand: () => ({ legalName: 'No Big Deal Home Solutions', colors: {}, contact: {} }) });
['docs/pro/js/estimate-config.js', 'docs/pro/js/deposit-rule.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/document-generator.js', 'docs/pro/js/document-generator-templates.js', 'docs/pro/js/doc-preflight.js']
  .forEach((f) => load(DOCS, f));
DOCS.win.showToast = () => {};

// The REAL server templates + helpers.
const Handlebars = require(path.join(ROOT, 'functions/node_modules/handlebars'));
const RENDER = require(path.join(ROOT, 'functions/render-pdf.js'));
RENDER._registerPartialsOnce();
RENDER._registerHelpersOnce();
const ESTIMATE_HBS = Handlebars.compile(read('functions/print/templates/estimate.hbs'));
const CONTRACT_HBS = Handlebars.compile(read('functions/print/templates/contract.hbs'));
const { safeDepositPlan } = require(path.join(ROOT, 'functions/deposit-plan-view.js'));

// ════════════════════════════════════════════════════════════════════
// The table. Figures written out by hand.
// ════════════════════════════════════════════════════════════════════
// Insurance cases use a $2,000 deductible, never $2,500: the docs below are
// pre-rule (no depositPlan stamp), and an unstamped doc carrying exactly
// $2,500 is the retired V2 placeholder (section 7) — review fix 2026-09-25.
const CASES = [
  { name: 'cash $1,999.99', mode: 'cash', total: 1999.99, ohio: true,
    dep: 0, bal: 199999, label: 'Due before work begins', value: 'No deposit',
    summary: 'No deposit. The full $1,999.99 is due on completion.',
    rows: [['Payment in full', 'On completion', '$1,999.99']] },
  // Exactly $2,000.00 is paid in full at completion; the 50% deposit is only
  // OVER $2,000 (Joe, 2026-12-14 / 12-17). This pin read 50% until then.
  { name: 'cash $2,000.00', mode: 'cash', total: 2000, ohio: true,
    dep: 0, bal: 200000, label: 'Due before work begins', value: 'No deposit',
    summary: 'No deposit. The full $2,000 is due on completion.',
    rows: [['Payment in full', 'On completion', '$2,000']] },
  { name: 'cash $2,000.01', mode: 'cash', total: 2000.01, ohio: true,
    dep: 100001, bal: 100000, label: 'Due before work begins', value: '$1,000.01',
    summary: '50% deposit of $1,000.01 due before work begins; balance of $1,000 due on completion.',
    rows: [['50% deposit', 'Before work begins', '$1,000.01'], ['Balance', 'On completion', '$1,000']] },
  // J-110 (2026-12-30): half, to the cent. It read $1,025 on the nearest-$25 step, $12.50 over half.
  { name: 'cash $2,025.00 (an odd $25 step)', mode: 'cash', total: 2025, ohio: true,
    dep: 101250, bal: 101250, label: 'Due before work begins', value: '$1,012.50',
    summary: '50% deposit of $1,012.50 due before work begins; balance of $1,012.50 due on completion.',
    rows: [['50% deposit', 'Before work begins', '$1,012.50'], ['Balance', 'On completion', '$1,012.50']] },
  { name: 'cash $6,988.13', mode: 'cash', total: 6988.13, ohio: true,
    dep: 349407, bal: 349406, label: 'Due before work begins', value: '$3,494.07',
    summary: '50% deposit of $3,494.07 due before work begins; balance of $3,494.06 due on completion.',
    rows: [['50% deposit', 'Before work begins', '$3,494.07'], ['Balance', 'On completion', '$3,494.06']] },
  // Ohio insurance (Joe, 2026-12-27): the signed agreement's one schedule. The
  // deductible and the ACV are on file or not; the payments do not move.
  { name: 'insurance, deductible only (ACV not known yet)', mode: 'insurance', total: 12000, deductible: 2000,
    dep: 600000, bal: 600000, label: 'Due before work begins', value: '$6,000',
    summary: '50% of the contract price, $6,000, is due before work begins, and the balance of $6,000 is due when the work is complete. ' +
      'Your $2,000 insurance deductible is your responsibility.',
    rows: [['50% of the contract price', 'Before work begins', '$6,000'], ['Balance', 'When the work is complete', '$6,000']] },
  { name: 'insurance, deductible + ACV', mode: 'insurance', total: 15000, deductible: 2000, acv: 10500,
    dep: 750000, bal: 750000, label: 'Due before work begins', value: '$7,500',
    summary: '50% of the contract price, $7,500, is due before work begins, and the balance of $7,500 is due when the work is complete. ' +
      'Your $2,000 insurance deductible is your responsibility.',
    rows: [['50% of the contract price', 'Before work begins', '$7,500'], ['Balance', 'When the work is complete', '$7,500']] },
  { name: 'insurance $1,800, deductible above the job total', mode: 'insurance', total: 1800, deductible: 2000,
    dep: 0, bal: 180000, label: 'Due when the work is complete', value: '$1,800',
    summary: 'The full contract price of $1,800 is due when the work is complete. Your $2,000 insurance deductible is your responsibility.',
    rows: [['Full contract price', 'When the work is complete', '$1,800']] },
  { name: 'insurance $2,000.00 (the edge: nothing before work)', mode: 'insurance', total: 2000, deductible: 1000,
    dep: 0, bal: 200000, label: 'Due when the work is complete', value: '$2,000',
    summary: 'The full contract price of $2,000 is due when the work is complete. Your $1,000 insurance deductible is your responsibility.',
    rows: [['Full contract price', 'When the work is complete', '$2,000']] },
  { name: 'insurance, deductible blank + ACV blank', mode: 'insurance', total: 12000, deductible: null, acv: '',
    dep: 600000, bal: 600000, label: 'Due before work begins', value: '$6,000',
    summary: '50% of the contract price, $6,000, is due before work begins, and the balance of $6,000 is due when the work is complete. ' +
      'Your insurance deductible is your responsibility.',
    rows: [['50% of the contract price', 'Before work begins', '$6,000'], ['Balance', 'When the work is complete', '$6,000']] },
  { name: 'insurance, deductible 0 (a cleared field) + ACV given', mode: 'insurance', total: 12000, deductible: 0, acv: 9000,
    dep: 600000, bal: 600000, label: 'Due before work begins', value: '$6,000',
    summary: '50% of the contract price, $6,000, is due before work begins, and the balance of $6,000 is due when the work is complete. ' +
      'Your insurance deductible is your responsibility.',
    rows: [['50% of the contract price', 'Before work begins', '$6,000'], ['Balance', 'When the work is complete', '$6,000']] },
  // ── Ohio ORC 4722.04 (Jo, 2026-10-11): property in Ohio + contract at or
  // above $25,000 → 10% at signing, the next payment when materials are
  // delivered / work begins, the balance on completion. The address the doc
  // carries is OH_ADDR; every surface below must print the same stages.
  { name: 'Ohio cash $27,432.18 (10% cap, $25 step down)', mode: 'cash', total: 27432.18, ohio: true,
    dep: 272500, bal: 2470718, label: 'Due before work begins', value: '$2,725',
    cb: ['Due before work begins', '$2,725'],
    summary: '10% deposit of $2,725 due before work begins; $10,975 due when your materials are delivered or work begins; balance of $13,732.18 due on completion.',
    rows: [['10% deposit', 'Before work begins', '$2,725'], ['Second payment', 'When your materials are delivered or work begins', '$10,975'],
      ['Balance', 'On completion', '$13,732.18']] },
  // ORC 4722.01(C): the cap reaches contracts "for an amount exceeding"
  // $25,000 (legal cross-check 2026-10-16), so exactly $25,000.00 keeps the
  // ordinary 50% rule on every surface.
  { name: 'Ohio cash $25,000.00 (boundary is NOT covered: 4722.01(C) "exceeding")', mode: 'cash', total: 25000, ohio: true,
    dep: 1250000, bal: 1250000, label: 'Due before work begins', value: '$12,500',
    cb: ['Due before work begins', '$12,500'],
    summary: '50% deposit of $12,500 due before work begins; balance of $12,500 due on completion.',
    rows: [['50% deposit', 'Before work begins', '$12,500'], ['Balance', 'On completion', '$12,500']] },
  { name: 'Ohio cash $25,100 (just over the line: covered)', mode: 'cash', total: 25100, ohio: true,
    dep: 250000, bal: 2260000, label: 'Due before work begins', value: '$2,500',
    cb: ['Due before work begins', '$2,500'],
    summary: '10% deposit of $2,500 due before work begins; $10,050 due when your materials are delivered or work begins; balance of $12,550 due on completion.',
    rows: [['10% deposit', 'Before work begins', '$2,500'], ['Second payment', 'When your materials are delivered or work begins', '$10,050'],
      ['Balance', 'On completion', '$12,550']] },
  { name: 'Ohio cash $30,000 + $4,000 special-order materials', mode: 'cash', total: 30000, ohio: true, specialOrder: 4000,
    dep: 600000, bal: 2400000, label: 'Due before work begins', value: '$6,000',
    cb: ['Due before work begins', '$6,000'],
    summary: '10% deposit of $3,000 due before work begins, plus $3,000 for your special-order materials; $9,000 due when your materials are delivered or work begins; balance of $15,000 due on completion.',
    rows: [['10% deposit', 'Before work begins', '$3,000'], ['Special-order materials (75% of $4,000)', 'Before work begins', '$3,000'],
      ['Second payment', 'When your materials are delivered or work begins', '$9,000'], ['Balance', 'On completion', '$15,000']] },
  { name: 'Ohio insurance $30,000, $5,000 deductible (10% before work begins)', mode: 'insurance', total: 30000, deductible: 5000, acv: 24000, ohio: true,
    dep: 300000, bal: 2700000, label: 'Due before work begins', value: '$3,000',
    summary: '10% of the contract price, $3,000, is due before work begins. $12,000 is due when your materials are delivered or work begins, and the balance of $15,000 is due when the work is complete. Your $5,000 insurance deductible is your responsibility.',
    rows: [['10% of the contract price', 'Before work begins', '$3,000'],
      ['Second payment', 'When your materials are delivered or work begins', '$12,000'],
      ['Balance', 'When the work is complete', '$15,000']] },
];
const OH_ADDR = '1 Elm St, Cincinnati, OH 45202';

// A saved V2 doc (post-sweep shape: retail rows + the O&P ladder inputs) for
// a case. One retail line at the full price, no tax, so the saved grandTotal
// IS the case total to the cent.
function savedDocFor(c, id) {
  return {
    id, builder: 'v2', estimateVersion: 'v2', method: 'line-item', tier: 'better',
    mode: c.mode, priceMode: 'line-item', leadId: 'lead_' + id,
    addr: '1 Elm St, Cincinnati, OH 45202', owner: 'Jane Smith',
    customerEmail: 'jane@example.test', customerPhone: '5135550100',
    claim: c.mode === 'insurance'
      ? { carrier: 'State Farm', number: 'CLM-1', adjuster: '', dateOfLoss: '', deductible: c.deductible == null ? null : c.deductible,
        acv: (c.acv === '' || c.acv == null) ? null : c.acv, recoverableDepreciation: null, policyNumber: '' }
      : null,
    rows: [{ code: 'GUT K5', desc: 'Seamless 5" K-style gutter', qty: '100.00LF', rate: '$' + (c.total / 100).toFixed(2),
      total: c.total, retailTotal: c.total, quantity: 100, unit: 'LF', category: 'gutters',
      materialTotal: null, laborTotal: null, materialCostPerUnit: null, laborCostPerUnit: null, unitPrice: c.total / 100 }],
    grandTotal: c.total, subtotal: c.total, tax: 0, taxRate: 0,
    materialMarkupPct: 0.25, retailBeforeOHP: c.total, overhead: 0, overheadPct: 0, profit: 0, profitPct: 0,
    materialCost: 0, laborCost: 0, internal: { margin: 0, marginPct: 0 },
    // Ohio ORC 4722.04 input the V2 builder saves with the estimate (2026-10-11).
    specialOrderAmount: c.specialOrder || null,
    // Deliberately STALE: the old engine's 50/50 answer. Nothing may print it.
    deposit: Math.round(c.total * 0.5 / 25) * 25,
  };
}

// Readers for rendered output.
function quoteRows(html) {
  const out = [];
  const re = /<tr>\s*<td><strong>([^<]*?) — ([^<]*?)<\/strong><\/td>\s*<td class="num"><strong>([^<]*)<\/strong><\/td>\s*<\/tr>/g;
  let m;
  while ((m = re.exec(html))) out.push([stripTags(m[1]), stripTags(m[2]), stripTags(m[3])]);
  return out;
}
function contractRows(html) {
  const out = [];
  const re = /<tr class="avoid-break">\s*<td><strong>([^<]*)<\/strong><\/td>\s*<td>([^<]*)<\/td>\s*<td class="num money"><strong>([^<]*)<\/strong><\/td>/g;
  let m;
  while ((m = re.exec(html))) out.push([stripTags(m[1]), stripTags(m[2]), stripTags(m[3])]);
  return out;
}
const sameRows = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// estimate-view.js, run for real against a stubbed getEstimateForView.
async function renderEstimateView(estimatePayload) {
  const root = {
    _h: '', set innerHTML(v) { this._h = String(v); }, get innerHTML() { return this._h; },
    addEventListener() {}, querySelector() { return null; },
  };
  const sb = {
    document: { getElementById: (id) => (id === 'evRoot' ? root : null), title: '',
      documentElement: { style: { setProperty() {} } }, body: null, referrer: '' },
    location: { hostname: 'example.test', search: '?token=abcdefghij1234&estimateId=est1', origin: 'https://example.test' },
    history: { length: 1, back() {} },
    URLSearchParams, URL, JSON, Math, Number, String, Promise, setTimeout,
    console: { log() {}, warn() {}, error() {} },
    fetch: () => Promise.resolve({ ok: true, status: 200,
      json: () => Promise.resolve({ estimate: estimatePayload, company: null }) }),
  };
  sb.window = sb;
  vm.runInNewContext(read('docs/pro/js/estimate-view.js'), sb, { filename: 'estimate-view.js' });
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  return root.innerHTML;
}

// portal.js's estimate-card deposit block, lifted and run (the file boots a
// live portal; the block is one expression inside renderView).
const PORTAL_SRC = read('docs/pro/js/portal.js').replace(/\r\n/g, '\n');
const portalBlockM = PORTAL_SRC.match(/\n(\s*)\(\(e\.depositPlan && e\.depositPlan\.summary\)\n[\s\S]*?\n\s*: ''\) \+\n/);
const portalBlock = (() => {
  if (!portalBlockM) return null;
  const expr = portalBlockM[0].trim().replace(/ \+$/, '');
  // 2026-10-07: once money has landed the line reads "Paid so far" from
  // view.paid (portal-after-signing-2026-10-07.test.js runs that); here
  // nothing is paid, so it is the deposit rule's own words.
  const helpers = ['paidSoFarCents', 'fmtCents'].map((n) => {
    const m = PORTAL_SRC.match(new RegExp('\\n  function ' + n + '\\([\\s\\S]*?\\n  \\}\\n'));
    return m ? m[0] : '';
  }).join('\n');
  const ctx = { esc, view: { paid: null } };
  vm.createContext(ctx);
  vm.runInContext(helpers + '\nthis.__card = function (e) { return ' + expr + '; };', ctx);
  return ctx.__card;
})();

// The contract, through doc pre-flight exactly as a rep generates it.
async function contractFor(savedDoc, lead, editDeposit) {
  const w = DOCS.win;
  w._leadDoc = Object.assign({ firstName: 'Jane', lastName: 'Smith', address: '1 Elm St, Cincinnati, OH 45202',
    phone: '5135550100', email: 'jane@example.test', scopeOfWork: 'Gutters as quoted.' }, lead || {});
  w._currentLead = w._leadDoc;
  w._customerEstimates = [savedDoc];
  let captured = null;
  const real = w.NBDDocGen.generate;
  w.NBDDocGen.generate = (t, data) => { captured = data; };
  try {
    w.DocPreflight.open('contract', null);
    const st = w.DocPreflight._state;
    if (editDeposit != null) st.values.depositAmount = String(editDeposit);
    if (st.open) { st.softAck = true; await w.DocPreflight.submit(); }
  } finally { w.NBDDocGen.generate = real; }
  if (!captured) return null;
  const payload = w.NBDDocGen._buildServerPayload('contract', Object.assign({}, captured));
  const html = CONTRACT_HBS(Object.assign({ company: { footerName: 'NBD Co' } }, payload));
  return { data: captured, payload, html };
}

// Doc pre-flight driven the way a rep drives it, for the review fixes
// (2026-09-25): open() → edits (straight into state, or through the REAL
// input handler bound on the modal root) → submit(), with the Firestore write
// captured, so a SECOND document for the same lead can reload exactly what
// the first one saved (lead.docOverrides), as the next open() on that lead
// does. Returns the generator data, the server payload, the rendered HTML
// (contract.hbs for a contract, the real Payment Agreement template for
// one), the persisted overrides and the deposit note — both as first
// rendered and as the input handler last rewrote it.
async function preflight(type, savedDoc, lead, steps) {
  const w = DOCS.win;
  w._leadDoc = Object.assign({ firstName: 'Jane', lastName: 'Smith', address: '1 Elm St, Cincinnati, OH 45202',
    phone: '5135550100', email: 'jane@example.test', scopeOfWork: 'Gutters as quoted.' }, lead || {});
  w._currentLead = w._leadDoc;
  w._customerEstimates = savedDoc ? [savedDoc] : [];
  let captured = null, written = null;
  const real = w.NBDDocGen.generate;
  w.NBDDocGen.generate = (t, data) => { captured = data; };
  Object.assign(w, { db: {}, doc: () => ({}), updateDoc: async (_r, u) => { written = u; }, serverTimestamp: () => 'ts' });
  // The modal root: records the handlers bindModalEvents attaches and hands
  // back stub inputs + the note element, so the real handler can be driven.
  const inputs = {}; const note = { innerHTML: '' }; const handlers = {};
  const stubInput = (key) => (inputs[key] = inputs[key] || { value: undefined, type: 'text', key,
    hasAttribute: (a) => a === 'data-field', getAttribute: (a) => (a === 'data-field' ? key : null) });
  DOCS.byId.docPreflightModal = {
    id: 'docPreflightModal', remove() {}, removeEventListener() {},
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
    querySelector(sel) {
      if (sel === '[data-dpf-deposit-note]') return note;
      const m = /^\[data-field="([^"]+)"\]$/.exec(sel);
      return m ? stubInput(m[1]) : null;
    },
    querySelectorAll() { return []; },
  };
  // The rendered modal HTML (renderModal writes it into a created wrapper).
  const origCreate = w.document.createElement;
  let modalHtml = '';
  w.document.createElement = (tag) => {
    const e = origCreate(tag);
    let h = '';
    Object.defineProperty(e, 'innerHTML', { get() { return h; }, set(v) { h = String(v); if (/dpf-overlay/.test(h)) modalHtml = h; } });
    return e;
  };
  const type_ = (key, value, inputType) => {
    const el = stubInput(key); el.value = String(value); el.type = inputType || 'number';
    (handlers.input || []).forEach((fn) => fn({ target: el }));
  };
  let st = null;
  try {
    w.DocPreflight.open(type, 'lead_1');
    st = w.DocPreflight._state;
    const openedHtml = modalHtml;
    const opened = { values: JSON.parse(JSON.stringify(st.values || {})), noteHtml: openedHtml };
    if (typeof steps === 'function') await steps({ st, type: type_, inputs, note });
    if (st.open) { st.softAck = true; await w.DocPreflight.submit(); }
    const out = { opened, data: captured, written, saved: written && written['docOverrides.' + type], note: note.innerHTML, stayedOpen: !!st.open };
    if (captured && type === 'contract') {
      out.payload = w.NBDDocGen._buildServerPayload('contract', Object.assign({}, captured));
      out.html = CONTRACT_HBS(Object.assign({ company: { footerName: 'NBD Co' } }, out.payload));
    }
    if (captured && type === 'payment_agreement') out.html = w.NBDDocGen.renderPaymentAgreement(Object.assign({}, captured));
    return out;
  } finally {
    if (st && st.open) w.DocPreflight.close();
    w.NBDDocGen.generate = real;
    w.document.createElement = origCreate;
    delete DOCS.byId.docPreflightModal;
    ['db', 'doc', 'updateDoc', 'serverTimestamp'].forEach((k) => { delete w[k]; });
  }
}
// The Payment Agreement template's schedule rows: [label, amount, due].
function agreementRows(html) {
  const out = [];
  const re = /<tr><td><strong>\d+\. ([^<]*)<\/strong><\/td><td class="right">([^<]*)<\/td><td>([^<]*)<\/td>/g;
  let m;
  while ((m = re.exec(html))) out.push([stripTags(m[1]), stripTags(m[2]), stripTags(m[3])]);
  return out;
}
// A minimal saved estimate for the pre-flight rounds (one retail line).
function pfDoc(total, mode, claim, extra) {
  return Object.assign({ id: 'pf_' + total + '_' + mode, builder: 'v2', mode, tier: 'better', priceMode: 'line-item', leadId: 'lead_1',
    grandTotal: total, total, claim: claim || null,
    rows: [{ code: 'X', desc: 'Work', qty: '1EA', rate: '$' + total, total, retailTotal: total, quantity: 1, unit: 'EA', unitPrice: total }],
    subtotal: total, tax: 0, taxRate: 0 }, extra || {});
}

// The Close Board deal page (the real close-board.js; its Firestore import()
// is routed to a stub the way the close-board suites do it).
function closeBoardPage(price, mode, deductible, ohio) {
  const raw = read('docs/pro/js/close-board.js').replace(/\bimport\(/g, '__testImport(');
  const mk = () => ({ _h: '', get innerHTML() { return this._h; }, set innerHTML(v) { this._h = String(v); },
    get textContent() { return this._h; },
    set textContent(v) { this._h = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
    style: {}, dataset: {}, querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} } });
  const els = {}; const store = {};
  const sb = {
    console: { log() {}, info() {}, warn() {}, error() {} }, JSON, Math, Date, Number, String, Array, Object, RegExp,
    Boolean, Error, Promise, Set, Map, isNaN, parseFloat, parseInt, encodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || mk()), createElement: mk, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    navigator: {},
    __testImport: async () => ({ doc: () => ({}), collection: () => ({}), where: () => ({}), query: () => ({}),
      setDoc: () => Promise.resolve(), deleteDoc: () => Promise.resolve(), getDocs: () => Promise.resolve({ empty: true, size: 0, forEach() {} }) }),
  };
  sb.window = sb; sb.addEventListener = () => {}; sb.showToast = () => {}; sb.open = () => null;
  sb._db = null; sb._user = { uid: 'u1' }; sb._userClaims = { companyId: 'c1' };
  sb.getLineItems = () => [];
  vm.createContext(sb);
  vm.runInContext(read('docs/pro/js/deposit-rule.js'), sb, { filename: 'deposit-rule.js' });
  vm.runInContext(raw, sb, { filename: 'close-board.js' });
  const estData = { prices: { good: price, better: price, best: price } };
  if (ohio && ohio.specialOrder) estData.depositBasis = { mode: mode, specialOrderAmount: ohio.specialOrder, addr: ohio.address };
  const deal = sb.CloseBoard.createFromEstimate(estData,
    { name: 'Jane Smith', address: ohio ? ohio.address : '1 Elm St', insuranceCarrier: mode === 'insurance' ? 'State Farm' : '', deductible: deductible || 0 });
  return sb.CloseBoard.generatePageHTML(deal) || '';
}

(async function main() {
  // ══════════════════════════════════════════════════════════════════
  section('0. ONE SOURCE — thresholds live in NBD_ESTIMATE_CONFIG, the rule module carries the same defaults');
  // ══════════════════════════════════════════════════════════════════
  {
    ok('found portal.js\'s estimate-card deposit block (if it moved, update the extractor — do NOT delete the check)', typeof portalBlock === 'function');
    ok('estimate-config.js carries DEPOSIT_RULE', !!(CFG.DEPOSIT_RULE && CFG.DEPOSIT_RULE.CASH_NO_DEPOSIT_UNDER_CENTS));
    ok('the rule module\'s DEFAULTS equal the config (customer.html loads no config)',
      JSON.stringify(R.DEFAULTS) === JSON.stringify(Object.assign({}, CFG.DEPOSIT_RULE)),
      JSON.stringify(R.DEFAULTS) + ' vs ' + JSON.stringify(CFG.DEPOSIT_RULE));
    ok('defaults are Joe\'s rule: $2,000 or less none, over it 50% to the cent (never over half, J-110)',
      CFG.DEPOSIT_RULE.CASH_NO_DEPOSIT_UNDER_CENTS === 200000 && CFG.DEPOSIT_RULE.CASH_DEPOSIT_PCT === 50
        && CFG.DEPOSIT_RULE.CASH_DEPOSIT_ROUND_TO_CENTS === 1);
    // The loaded config is what the rule reads: a tenant raising the
    // threshold changes the answer (proves the number is not baked in).
    const tenant = makeSandbox({ NBD_ESTIMATE_CONFIG: { DEPOSIT_RULE: { CASH_NO_DEPOSIT_UNDER_CENTS: 300000, CASH_DEPOSIT_PCT: 40, CASH_DEPOSIT_ROUND_TO_CENTS: 100 } } });
    load(tenant, 'docs/pro/js/deposit-rule.js');
    const t1 = tenant.win.NBDDepositRule.compute({ total: 2500, mode: 'cash' });
    const t2 = tenant.win.NBDDepositRule.compute({ total: 5000, mode: 'cash' });
    ok('a tenant config is honored: $2,500 is under a $3,000 threshold → no deposit', t1.depositCents === 0 && t1.rule === 'cash-none');
    ok('…and its 40% applies above it ($5,000 → $2,000)', t2.depositCents === 200000 && /^40% deposit of \$2,000/.test(t2.summary), t2.summary);
    // company-profile.js's payment-terms defaults ARE the rule's statement,
    // with and without the rule loaded (its literal fallback must match).
    const withRule = makeSandbox(); load(withRule, 'docs/pro/js/deposit-rule.js'); load(withRule, 'docs/pro/js/company-profile.js');
    const noRule = makeSandbox(); load(noRule, 'docs/pro/js/company-profile.js');
    const d1 = withRule.win.NBD_COMPANY_PROFILE_DEFAULTS || {}, d2 = noRule.win.NBD_COMPANY_PROFILE_DEFAULTS || {};
    ok('company profile paymentTermsContract default === the rule\'s policyText()', d1.paymentTermsContract === R.policyText(), d1.paymentTermsContract);
    ok('…and its no-rule fallback literal is the same sentence', d2.paymentTermsContract === R.policyText(), d2.paymentTermsContract);
    ok('proposal terms default is the same statement (no "Insurance assignments accepted." since the AOB was retired)', d1.paymentTermsProposal === R.policyText());
    ok('no "Fifty percent" / flat 50% default left in the company profile',
      !/Fifty percent|50% deposit due upon/i.test(String(d1.paymentTermsContract) + String(d1.paymentTermsProposal)));
    ok('policy text never implies a waived / reduced deductible (it says the opposite)',
      /never waived or reduced/.test(R.policyText()) && !/waive (?:it|your)|we (?:cover|pay) (?:the|your) deductible/i.test(R.policyText()));
  }

  // ══════════════════════════════════════════════════════════════════
  section('1. THE TABLE — every surface agrees, to the cent');
  // ══════════════════════════════════════════════════════════════════
  let seq = 0;
  for (const c of CASES) {
    const tag = '[' + c.name + '] ';
    const totalC = Math.round(c.total * 100);

    // A. RULE
    const planIn = { total: c.total, mode: c.mode, deductible: c.deductible, acv: c.acv };
    if (c.ohio) planIn.address = OH_ADDR;
    if (c.specialOrder) planIn.specialOrder = c.specialOrder;
    const plan = R.compute(planIn);
    ok(tag + 'A rule: deposit ' + c.dep + '¢, balance ' + c.bal + '¢', plan.depositCents === c.dep && plan.balanceCents === c.bal,
      plan.depositCents + ' / ' + plan.balanceCents);
    ok(tag + 'A rule: deposit + balance === total exactly', plan.depositCents + plan.balanceCents === totalC);
    ok(tag + 'A rule: label / value', plan.label === c.label && plan.valueText === c.value, plan.label + ' / ' + plan.valueText);
    ok(tag + 'A rule: summary', plan.summary === c.summary, plan.summary);
    ok(tag + 'A rule: stages', sameRows(plan.rows.map((r) => [r.label, r.due, r.amountText]), c.rows), JSON.stringify(plan.rows.map((r) => [r.label, r.due, r.amountText])));
    ok(tag + 'A rule: needsDeductible flag', !!plan.needsDeductible === !!c.needsDeductible);

    // B. V2 — a saved doc (carrying a STALE 50/50 deposit) reopened; the
    // clean-reopen replay is re-stamped from the rule + the live claim.
    const doc = savedDocFor(c, 'est_' + (++seq));
    W._estimates = [JSON.parse(JSON.stringify(doc))];
    V2.rehydrateFromSaved(doc.id);
    const st = V2.getState();
    const est = V2.effectiveEstimate();
    ok(tag + 'B V2: reopened on the saved total', !!est && cents(est.total) === totalC, est && est.total);
    ok(tag + 'B V2: stamped plan = the rule (not the stale saved 50/50)',
      !!(est && est.depositPlan) && est.depositPlan.depositCents === c.dep && cents(est.deposit) === c.dep
        && est.depositPlan.summary === c.summary, est && JSON.stringify(est.depositPlan && est.depositPlan.summary));

    // C. ON-SCREEN Retail Quote + Single Quote (the rep's preview / BoldSign body)
    const meta = { customer: { name: 'Jane Smith', address: '1 Elm St' }, claim: st.claim,
      estimate: { number: 'EST-' + seq, date: '2026-09-25', preparedBy: 'Joe' } };
    const rq = FIN.formatEstimate(est, 'retail-quote', meta);
    const sq = FIN.formatEstimate(est, 'single-quote', meta);
    ok(tag + 'C on-screen quote: deposit/balance', cents(rq.deposit) === c.dep && cents(rq.balance) === c.bal, rq.deposit + ' / ' + rq.balance);
    ok(tag + 'C on-screen quote: stages printed', sameRows(quoteRows(rq.html), c.rows), JSON.stringify(quoteRows(rq.html)));
    ok(tag + 'C on-screen quote: the rule\'s sentence printed', stripTags(rq.html).indexOf(c.summary) !== -1);
    ok(tag + 'C on-screen quote: PROJECT TOTAL is the total', new RegExp('PROJECT TOTAL</strong></td>\\s*<td class="num"><strong>'
      + FIN.fmtMoneyBig(c.total).replace(/[$.]/g, '\\$&') + '<').test(rq.html));
    ok(tag + 'C single quote: same stages + sentence', sameRows(quoteRows(sq.html), c.rows) && stripTags(sq.html).indexOf(c.summary) !== -1);
    ok(tag + 'C on-screen quote: no old "Deposit (NN% — Upon signing)" label', !/Deposit \(\d+% — Upon signing\)/.test(rq.html));

    // D. SERVER Retail Quote PDF — the real payload through the real template.
    const pay = V2.buildEstimatePayload('retail-quote', est, meta);
    const pdf = ESTIMATE_HBS(Object.assign({ company: { footerName: 'NBD Co', seal: 'Estimate' } }, pay));
    const kv = /<div class="kv-label">([^<]*)<\/div>\s*<div class="kv-value">([^<]*)<\/div>/.exec(pdf);
    ok(tag + 'D server PDF: payload deposit === rule', !!pay.terms.deposit && cents(pay.terms.deposit.amount) === c.dep
      && cents(pay.terms.deposit.balance) === c.bal && pay.terms.deposit.summary === c.summary);
    ok(tag + 'D server PDF: first Terms row is "' + c.label + ': ' + c.value + '"', !!kv && stripTags(kv[1]) === c.label && stripTags(kv[2]) === c.value,
      kv && (kv[1] + ' / ' + kv[2]));
    ok(tag + 'D server PDF: prints the rule\'s sentence', stripTags(pdf).indexOf('Payment terms: ' + c.summary) !== -1);
    ok(tag + 'D server PDF: no hard-coded "25%" / "% at contract signing"', !/25%|% at contract signing/.test(pdf));

    // E. SAVE
    const saved = V2.buildSavePayload(est, st);
    ok(tag + 'E save: deposit + depositPlan are the rule', cents(saved.deposit) === c.dep && !!saved.depositPlan
      && saved.depositPlan.depositCents === c.dep && saved.depositPlan.balanceCents === c.bal && saved.depositPlan.summary === c.summary);
    ok(tag + 'E save: stored plan carries no rep-only note', saved.depositPlan && !('repNote' in saved.depositPlan));
    const savedDoc = Object.assign({ id: doc.id, leadId: doc.leadId }, saved);

    // F. INVOICE — from the saved doc (the lead carries no deductible), and
    // from the same estimate as it was saved BEFORE the rule: no stamp, a
    // stale 50/50 `deposit`. The invoice must ask the rule either way (the
    // fresh doc's `deposit` already equals the rule, so only the pre-rule doc
    // can tell "asked the rule" from "trusted the saved number").
    let captured = null;
    let invSource = savedDoc;
    // Signed in (2026-11-14, Finding 5): invoice creation now refuses when it
    // cannot read the job's supplements, and a signed-out caller cannot.
    Object.assign(W, {
      _user: { uid: 'u1' }, _userClaims: {},
      _db: {}, doc: () => ({}), collection: () => ({}), _leads: [],
      getDoc: async () => ({ exists: () => true, data: () => JSON.parse(JSON.stringify(invSource)) }),
      addDoc: async (_c, data) => { captured = data; return { id: 'inv_' + seq }; },
      getDocs: async () => ({ empty: true, size: 0, forEach() {}, docs: [] }), query: () => ({}), where: () => ({}),
    });
    let invErr = null;
    invSource = doc;
    try { await IP.createInvoiceFromEstimate(doc.id); } catch (e) { invErr = e; }
    ok(tag + 'F invoice (pre-rule doc, stale deposit ' + doc.deposit + '): depositAmount === rule', !invErr && !!captured
      && cents(captured.depositAmount) === c.dep && captured.terms === 'Net 7. ' + c.summary, captured && captured.depositAmount);
    captured = null; invErr = null; invSource = savedDoc;
    try { await IP.createInvoiceFromEstimate(doc.id); } catch (e) { invErr = e; }
    ok(tag + 'F invoice: created', !!captured && !invErr, invErr && invErr.message);
    if (captured) {
      ok(tag + 'F invoice: depositAmount === rule', cents(captured.depositAmount) === c.dep, captured.depositAmount);
      ok(tag + 'F invoice: total unchanged, balanceDue = full total', cents(captured.total) === totalC && cents(captured.balanceDue) === totalC);
      ok(tag + 'F invoice: terms carry the rule\'s sentence', captured.terms === 'Net 7. ' + c.summary && captured.depositTerms === c.summary, captured.terms);
      const invHtml = IP.buildInvoiceHtml(Object.assign({ invoiceNumber: 'INV-' + seq, customerName: 'Jane', customerAddress: '1 Elm St', items: [] }, captured));
      ok(tag + 'F invoice HTML: prints the terms sentence', stripTags(invHtml).indexOf(c.summary) !== -1);
    }

    // G. PORTAL / estimate-view — the saved stamp, validated server-side.
    const view = safeDepositPlan(savedDoc);
    ok(tag + 'G portal: server whitelists the stamp', !!view && view.depositCents === c.dep && view.balanceCents === c.bal && view.summary === c.summary,
      JSON.stringify(view));
    ok(tag + 'G portal: nothing rep-only crosses (no repNote / override detail)', !!view && !('repNote' in view) && !('override' in view));
    const evHtml = await renderEstimateView({ grandTotal: c.total, total: c.total, lines: [], depositPlan: view, owner: 'Jane', addr: '1 Elm St' });
    ok(tag + 'G estimate-view: prints the sentence', stripTags(evHtml).indexOf(c.summary) !== -1, stripTags(evHtml).slice(0, 200));
    const evRows = [];
    const evRe = /<li class="ev-line"><span class="ev-line-name">([^<]*)<\/span><span class="ev-line-qty">([^<]*)<\/span><span class="ev-line-amt">([^<]*)<\/span><\/li>/g;
    let em; while ((em = evRe.exec(evHtml))) evRows.push([stripTags(em[1]), stripTags(em[2]), stripTags(em[3])]);
    ok(tag + 'G estimate-view: prints the same stages', sameRows(evRows, c.rows), JSON.stringify(evRows));
    const card = portalBlock ? portalBlock({ depositPlan: view }) : '';
    ok(tag + 'G portal card: label, value and sentence', stripTags(card) === stripTags(esc(c.label) + ' ' + esc(c.value) + ' ' + esc(c.summary)), stripTags(card));

    // H. CONTRACT — doc pre-flight → server payload → contract.hbs.
    const k = await contractFor(savedDoc, null, null);
    ok(tag + 'H contract: generated', !!(k && k.html));
    if (k) {
      ok(tag + 'H contract: pre-flight Deposit Amount prefilled from the rule', cents(k.data.depositAmount) === c.dep, k.data.depositAmount);
      ok(tag + 'H contract: Payment Schedule table = the rule\'s stages', sameRows(contractRows(k.html), c.rows), JSON.stringify(contractRows(k.html)));
      ok(tag + 'H contract: Payment Terms paragraph = the rule\'s sentence', k.payload.paymentTerms === c.summary, k.payload.paymentTerms);
      ok(tag + 'H contract: no "Fifty percent" literal', !/Fifty percent|50% due upon contract execution/.test(k.html));
    }

    // I. CLOSE BOARD — every tier card at this price says the same.
    const cb = closeBoardPage(c.total, c.mode, c.deductible, c.ohio ? { address: OH_ADDR, specialOrder: c.specialOrder || 0 } : null);
    const cbLines = cb.match(/<div class="tier-deposit">[^\n]*?<\/div>/g) || [];
    const cbWant = (c.cb || [c.label, c.value]).join(': ');
    ok(tag + 'I close board: each tier card prints "' + cbWant + '"',
      cbLines.length === 3 && cbLines.every((l) => stripTags(l) === cbWant), cbLines.map(stripTags).join(' | '));
    if (c.mode === 'insurance') {
      ok(tag + 'I close board: insurance box uses the rule\'s terms, not "you typically only pay your deductible"',
        stripTags(cb).indexOf('we provide our estimate and documentation. ' + plan.terms) !== -1 && !/typically only pay your deductible/.test(cb),
        (stripTags(cb).match(/we provide our estimate and documentation\.[^|]{0,160}/) || [''])[0]);
    }

    // J. JOB TEMPLATES payload (cash / insurance, no claim fields of its own).
    const jt = JT.buildEstimatePayload({ totals: { total: c.total, mode: c.mode, lines: [] }, measurements: {} }, { owner: 'Jane', addr: '1 Elm St, Cincinnati, OH 45202' });
    const jtPlan = R.compute({ total: c.total, mode: c.mode, address: '1 Elm St, Cincinnati, OH 45202' });
    ok(tag + 'J job templates: saves the rule\'s deposit (no deductible on a template)',
      !!jt && cents(jt.deposit) === jtPlan.depositCents && !!jt.depositPlan && jt.depositPlan.summary === jtPlan.summary);

    // K. ENGINE adapter (classic calcDeposit delegates here).
    const engOpts = { deductible: c.deductible, acv: c.acv };
    if (c.ohio) engOpts.address = OH_ADDR;
    if (c.specialOrder) engOpts.specialOrder = c.specialOrder;
    const eng = ENGINE.calcDeposit(c.total, c.mode, engOpts);
    ok(tag + 'K engine calcDeposit: amount/remainder', cents(eng.amount) === c.dep && cents(eng.remainder) === c.bal, eng.amount + ' / ' + eng.remainder);

    // Legal copy guard — every insurance string.
    if (c.mode === 'insurance') {
      const all = [plan.summary, plan.terms, plan.label, plan.valueText].concat(plan.rows.map((r) => r.label + ' ' + r.due + ' ' + r.amountText)).join(' | ');
      ok(tag + 'legal: nothing implies the deductible is waived, reduced, rebated or absorbed',
        !/waiv|reduc|rebat|absorb|no deposit|\$0 deductible|deductible of \$0|free/i.test(all), all);
      ok(tag + 'legal: the deductible is always named as the homeowner\'s', /deductible/i.test(plan.summary));
    }
  }

  // ══════════════════════════════════════════════════════════════════
  section('2. ZERO / BLANK TOTALS — nothing is invented');
  // ══════════════════════════════════════════════════════════════════
  for (const blank of [0, '', null, undefined, 'abc', -50]) {
    const p = R.compute({ total: blank, mode: 'cash' });
    ok('total ' + JSON.stringify(blank) + ' → no plan to print (rule "none", 0/0, no rows, no sentence)',
      p.rule === 'none' && p.depositCents === 0 && p.balanceCents === 0 && p.rows.length === 0 && p.summary === '' && R.toStored(p) === null);
  }
  {
    const e0 = { total: 0, lines: [], mode: 'cash' };
    const rq0 = FIN.formatEstimate(e0, 'retail-quote', { customer: {}, estimate: {} });
    ok('a $0 quote prints no deposit stages and no sentence (PROJECT TOTAL only)', quoteRows(rq0.html).length === 0 && !/deposit-terms/.test(rq0.html));
    const pay0 = V2.buildEstimatePayload('retail-quote', e0, { customer: {}, estimate: {} });
    ok('a $0 server payload carries no deposit term', pay0.terms.deposit === null);
    ok('portal refuses a stamp whose total no longer matches the estimate (stale after an edit)',
      safeDepositPlan({ grandTotal: 5000, depositPlan: R.toStored(R.compute({ total: 4000, mode: 'cash' })) }) === null);
    ok('portal refuses a stamp whose cents do not foot', safeDepositPlan({ grandTotal: 4000,
      depositPlan: { totalCents: 400000, depositCents: 200000, balanceCents: 100000, summary: 'x' } }) === null);
    ok('portal: no stamp → null (older estimates print nothing, as before)', safeDepositPlan({ grandTotal: 4000 }) === null);
  }

  // ══════════════════════════════════════════════════════════════════
  section('3. REP OVERRIDE — kept working, and labelled');
  // ══════════════════════════════════════════════════════════════════
  {
    const o = R.compute({ total: 10000, mode: 'cash', overridePct: 25 });
    ok('classic "Override %" 25% on $10,000 → $2,500, kind "override"', o.depositCents === 250000 && o.kind === 'override');
    ok('…labelled for the rep with what the rule would ask', o.repNote === 'Rep override — the deposit rule would ask $5,000.', o.repNote);
    ok('…and the customer sentence states the override honestly', o.summary === '25% deposit of $2,500 due before work begins; balance of $7,500 due on completion.', o.summary);
    const same = R.compute({ total: 10000, mode: 'cash', overridePct: 50 });
    ok('an "override" equal to the rule is not an override', same.kind === 'cash-percent' && !same.repNote);
    // On the contract's schedule the deposit is not the deductible: an override
    // is the rep's figure, and the deductible sentence prints either way.
    const sched = R.compute({ total: 12000, mode: 'insurance', deductible: 2500, overrideAmount: 1000 });
    ok('insurance override on the contract schedule: $1,000, labelled, the deductible still the homeowner\'s',
      sched.depositCents === 100000 && sched.kind === 'override' && /schedule would ask \$6,000/.test(sched.repNote)
        && sched.summary === 'A deposit of $1,000 is due before work begins, and the balance of $11,000 is due when the work is complete. Your $2,500 insurance deductible is your responsibility.', sched.summary);
    const schedZero = R.compute({ total: 12000, mode: 'insurance', overridePct: 0 });
    ok('a $0 override on a claim never says "No deposit"', schedZero.depositCents === 0 && !/no deposit/i.test(schedZero.summary + schedZero.valueText + schedZero.terms));
    // The terms before 2026-12-27 (an old estimate, a company without the schedule).
    const OLD = { priorInsuranceTerms: true };
    const low = R.compute({ ...OLD, total: 12000, mode: 'insurance', deductible: 2500, overrideAmount: 1000 });
    ok('older terms: insurance override below the deductible is raised to it (never reduced)', low.depositCents === 250000 && /raised to the \$2,500 deductible/.test(low.repNote), low.repNote);
    const hi = R.compute({ ...OLD, total: 12000, mode: 'insurance', deductible: 2500, overrideAmount: 5000 });
    ok('insurance override above the deductible is honored and says it includes the deductible',
      hi.depositCents === 500000 && /includes your \$2,500 deductible/.test(hi.summary));
    const zeroIns = R.compute({ ...OLD, total: 12000, mode: 'insurance', overridePct: 0 });
    ok('a $0 override on a claim with no deductible entered is ignored (never "No deposit" on a claim)',
      zeroIns.kind === 'insurance' && zeroIns.needsDeductible && !/no deposit/i.test(zeroIns.summary));
    // Classic estimates persist depositPctOverride; the invoice honors it.
    const classic = { grandTotal: 10000, mode: 'cash', depositPctOverride: 30, deposit: { pct: 30, amount: 3000, remainder: 7000 } };
    const cp = R.fromEstimate(classic);
    ok('fromEstimate honors a saved classic depositPctOverride (30% → $3,000)', cp.depositCents === 300000 && cp.kind === 'override');
    // A stored plan's AMOUNT is never trusted — only its override.
    const stale = { grandTotal: 1500, mode: 'cash', deposit: 750, depositPlan: { totalCents: 150000, depositCents: 75000, override: null } };
    ok('a stale saved deposit ($750 on a $1,500 cash job) is recomputed → $0', R.fromEstimate(stale).depositCents === 0);
    // The lead's deductible fills in when the estimate carries none (invoice path).
    const leadDed = R.fromEstimate({ grandTotal: 12000, mode: 'insurance' }, { lead: { deductibleOrOwedByHO: '1500', address: '1 Elm St, Cincinnati, OH 45202' } });
    ok('fromEstimate: the lead\'s deductible fills in for an estimate with none', leadDed.depositCents === 600000 && leadDed.deductibleCents === 150000 && /Your \$1,500 insurance deductible/.test(leadDed.summary));
    // Doc pre-flight: a rep-edited Deposit Amount flows into the contract.
    // By name, not index: the $2,000.00 / $2,000.01 edge rows (2026-12-17) moved it off CASES[2].
    const c6 = CASES.find((x) => x.name === 'cash $6,988.13');
    const d6 = Object.assign({ id: 'est_ovr', leadId: 'lead_ovr' }, V2.buildSavePayload(
      (W._estimates = [savedDocFor(c6, 'est_ovr')], V2.rehydrateFromSaved('est_ovr'), V2.effectiveEstimate()), V2.getState()));
    const k = await contractFor(d6, null, '2000.00');
    ok('contract: an edited Deposit Amount ($2,000) becomes the schedule', !!k && sameRows(contractRows(k.html),
      [['Deposit', 'Before work begins', '$2,000'], ['Balance', 'On completion', '$4,988.13']]), k && JSON.stringify(contractRows(k.html)));
    ok('contract: …and the untouched terms paragraph follows it (no stale "$3,500")',
      !!k && k.payload.paymentTerms === 'Deposit of $2,000 due before work begins; balance of $4,988.13 due on completion.', k && k.payload.paymentTerms);
    // Pre-rule prefills persisted as per-doc overrides are retired, not revived.
    const PF = DOCS.win.DocPreflight;
    const retiredSched = PF._resolveFieldValue({ key: 'paymentSchedule', source: 'computed.depositTerms' },
      { lead: {}, estimate: { grandTotal: 1500, mode: 'cash' },
        overrides: { paymentSchedule: '50% due upon contract execution; remaining balance due upon substantial completion.' } });
    ok('pre-flight: the retired 50% literal saved as an override does not come back', retiredSched === 'No deposit. The full $1,500 is due on completion.', retiredSched);
    const retiredAmt = PF._resolveFieldValue({ key: 'depositAmount', source: 'computed.depositAmount' },
      { lead: {}, estimate: { grandTotal: 1500, mode: 'cash' }, overrides: { depositAmount: '750.00' } });
    ok('pre-flight: the retired jobValue × 0.5 saved as an override does not come back', retiredAmt === '0.00', retiredAmt);
    // A rep's figure is kept only with the basis it was set against (review
    // fix 2026-09-25) — see section 6 for the full save / reload round trip.
    const basis1500 = { totalCents: 150000, mode: 'cash', deductibleCents: null, acvCents: null };
    const keptAmt = PF._resolveFieldValue({ key: 'depositAmount', source: 'computed.depositAmount' },
      { lead: {}, estimate: { grandTotal: 1500, mode: 'cash' }, overrides: { depositAmount: '400.00', depositBasis: basis1500 } });
    ok('pre-flight: a figure a rep typed, saved against this same price, still wins', keptAmt === '400.00', keptAmt);
    const dropped = [];
    const unbased = PF._resolveFieldValue({ key: 'depositAmount', label: 'Deposit Amount', source: 'computed.depositAmount' },
      { lead: {}, estimate: { grandTotal: 1500, mode: 'cash' }, overrides: { depositAmount: '400.00' }, depositDropped: dropped });
    ok('pre-flight: the same figure saved with no basis (before this fix) gives way to the rule', unbased === '0.00', unbased);
    ok('…and is named for the rep\'s note, not dropped silently', dropped.length === 1 && dropped[0].value === '400.00' && dropped[0].label === 'Deposit Amount',
      JSON.stringify(dropped));
    // Ohio ORC 4722.04 (2026-10-11): the payment agreement's Payment 1 is the
    // capped signing amount and Payment 2 the delivery / start payment.
    const f1 = { key: 'payment1Amount', source: 'computed.depositPayment1' }, f2 = { key: 'payment2Amount', source: 'computed.depositPayment2' };
    const ohCash = { lead: {}, estimate: { grandTotal: 30000, mode: 'cash', addr: OH_ADDR } };
    ok('pre-flight Ohio cash $30,000: Payment 1 $3,000.00, Payment 2 $12,000.00 (due on delivery / start)',
      PF._resolveFieldValue(f1, ohCash) === '3000.00' && PF._resolveFieldValue(f2, ohCash) === '12000.00',
      PF._resolveFieldValue(f1, ohCash) + ' / ' + PF._resolveFieldValue(f2, ohCash));
    const ohIns = { lead: {}, estimate: { grandTotal: 30000, mode: 'insurance', addr: OH_ADDR, claim: { deductible: 5000, acv: 24000 } } };
    ok('pre-flight Ohio insurance $30,000: Payment 1 $3,000.00, Payment 2 $12,000.00, like a cash job',
      PF._resolveFieldValue(f1, ohIns) === '3000.00' && PF._resolveFieldValue(f2, ohIns) === '12000.00',
      PF._resolveFieldValue(f1, ohIns) + ' / ' + PF._resolveFieldValue(f2, ohIns));
    const ohInsSmall = { lead: {}, estimate: { grandTotal: 12000, mode: 'insurance', addr: OH_ADDR, claim: { deductible: 1000, acv: 9000 } } };
    ok('pre-flight Ohio insurance $12,000: Payment 1 is 50% ($6,000.00), no Payment 2',
      PF._resolveFieldValue(f1, ohInsSmall) === '6000.00' && PF._resolveFieldValue(f2, ohInsSmall) === '');
  }

  // ══════════════════════════════════════════════════════════════════
  section('4. V2 BUILDER — the claim block feeds the deposit; no phantom deductible');
  // ══════════════════════════════════════════════════════════════════
  {
    const src = read('docs/pro/js/estimate-v2-ui.js');
    ok('V2 claim block has an ACV input bound to claim.acv', /id="v2claimAcv" data-claim="acv"/.test(src));
    ok('V2 state default deductible is null, not a $2,500 placeholder',
      /claim: \{ carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null,/.test(src)
        && !/deductible: 2500/.test(src.replace(/\/\/[^\n]*/g, '')));
    // A reopened insurance doc with no deductible → the builder still names it
    // as the homeowner's and tells the rep; it never prints "$2,500".
    const noDed = savedDocFor({ mode: 'insurance', total: 9000, deductible: null }, 'est_nd');
    noDed.claim = null;
    W._estimates = [noDed];
    V2.rehydrateFromSaved('est_nd');
    const e = V2.effectiveEstimate();
    const ep = (e && e.depositPlan) || {};
    ok('reopened claim with no deductible: plan names the deductible, no number invented',
      ep.rule === 'insurance-schedule' && /Your insurance deductible is your responsibility/.test(String(ep.summary)) && !/\$2,500/.test(String(ep.summary)));
    ok('…and the rep sees why', /No deductible entered/.test(String(ep.repNote)));
  }

  // ══════════════════════════════════════════════════════════════════
  section('5. RETIRED LITERALS — none of the five old answers survives in code');
  // ══════════════════════════════════════════════════════════════════
  {
    const code = (p) => read(p).replace(/\r\n/g, '\n').replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    ok('V2 server payload has no hard-coded depositPct', !/depositPct:\s*25/.test(code('docs/pro/js/estimate-v2-ui.js')));
    ok('V2 has no inline "insurance 0 / cash 50%" deposit', !/estimate\.deposit\s*=\s*\(state\.jobMode === 'insurance'\)/.test(code('docs/pro/js/estimate-v2-ui.js')));
    ok('estimate.hbs prints no "% at contract signing"', !/% at contract signing/.test(read('functions/print/templates/estimate.hbs').replace(/\{\{!--[\s\S]*?--\}\}/g, '')));
    ok('the on-screen quote has no 50/50 fallback', !/estimate\.total \* 0\.5/.test(code('docs/pro/js/estimate-finalization.js')));
    ok('the invoice has no "total * 0.5" fallback and no "50% deposit due upon scheduling"',
      !/total \* 0\.5/.test(code('docs/pro/js/invoice-pipeline.js')) && !/50% deposit due upon scheduling/.test(code('docs/pro/js/invoice-pipeline.js')));
    ok('the contract payload has no "Fifty percent" default', !/Fifty percent/.test(code('docs/pro/js/document-generator.js')));
    ok('doc pre-flight has no jobValue × 0.5 deposit and no 50% literal default',
      !/\(jv \* 0\.5\)\.toFixed\(2\) : ''/.test(code('docs/pro/js/doc-preflight.js'))
        && !/literal:50% due upon contract execution/.test(code('docs/pro/js/doc-preflight.js')));
    ok('the blank contract template in the Document Library prints the rule, not "50% due at material delivery"',
      !/50% due at material delivery/.test(code('docs/pro/js/dashboard-ui.js')) && /\{\{PAYMENT_TERMS\}\}/.test(code('docs/pro/js/dashboard-ui.js')));
    ok('the rep training script no longer teaches "Zero deposit"', !/Zero deposit/.test(code('docs/pro/js/sales-training-engine.js')));
    ok('the insurance playbook no longer says "50/50 deposit structure"', !/50\/50 deposit structure/.test(code('docs/pro/js/decision-engine.js')));
    ok('both CRM pages load deposit-rule.js', /<script defer src="js\/deposit-rule\.js\?v=\d+"><\/script>/.test(read('docs/pro/dashboard.html'))
      && /<script defer src="js\/deposit-rule\.js\?v=\d+"><\/script>/.test(read('docs/pro/customer.html')));
    const dash = read('docs/pro/dashboard.html');
    ok('dashboard.html: deposit-rule.js loads after estimate-config.js and before company-profile.js',
      dash.indexOf('js/estimate-config.js') < dash.indexOf('js/deposit-rule.js') && dash.indexOf('js/deposit-rule.js') < dash.indexOf('js/company-profile.js'));
    const cust = read('docs/pro/customer.html');
    ok('customer.html: deposit-rule.js loads before company-profile.js', cust.indexOf('js/deposit-rule.js') > 0 && cust.indexOf('js/deposit-rule.js') < cust.indexOf('js/company-profile.js'));
  }

  // ══════════════════════════════════════════════════════════════════
  section('6. PRE-FLIGHT — the deposit follows the price, and only a rep\'s own edit is ever saved (review fixes)');
  // ══════════════════════════════════════════════════════════════════
  {
    const CASH10K = pfDoc(10000, 'cash');
    const agrees = (k) => !!k && !!k.data && !!k.data.depositPlan && k.payload.paymentTerms === k.data.depositPlan.summary
      && sameRows(contractRows(k.html), k.data.depositPlan.rows.map((r) => [r.label, r.due, r.amountCents != null ? R.fmtCents(r.amountCents) : r.amountText]));

    // (a) The rep edits the Contract Price and leaves Deposit Amount alone.
    const a = await preflight('contract', CASH10K, { jobValue: 10000 }, ({ st }) => { st.values.totalPrice = 9000; });
    ok('(a) opened with the rule\'s prefill for the form\'s price ($10,000 → 5000.00)', a.opened.values.depositAmount === '5000.00', a.opened.values.depositAmount);
    ok('(a) price edited to $9,000, deposit untouched → the table is the RULE at $9,000 ($4,500 / $4,500)',
      !!a.html && sameRows(contractRows(a.html), [['50% deposit', 'Before work begins', '$4,500'], ['Balance', 'On completion', '$4,500']]), a.html && JSON.stringify(contractRows(a.html)));
    ok('(a) …the paragraph says the same', !!a.payload && a.payload.paymentTerms === '50% deposit of $4,500 due before work begins; balance of $4,500 due on completion.', a.payload && a.payload.paymentTerms);
    ok('(a) …and it is the rule, not a silent "rep override"', !!a.data && a.data.depositPlan.kind === 'cash-percent' && a.data.depositAmount === '4500.00', a.data && a.data.depositPlan.kind);
    ok('(a) nothing deposit-related is saved as a per-doc override (prefills are not the rep\'s)', !!a.saved
      && !('depositAmount' in a.saved) && !('paymentSchedule' in a.saved) && !('depositBasis' in a.saved), a.saved && Object.keys(a.saved).join(','));

    // The same edit through the REAL input handler: the deposit field and the
    // untouched sentence follow the price live, and the note restates it.
    const snap = {};
    const live = await preflight('contract', CASH10K, { jobValue: 10000 }, ({ type, inputs, note }) => {
      type('totalPrice', '9000');
      snap.afterPrice = { dep: inputs.depositAmount && inputs.depositAmount.value, sched: inputs.paymentSchedule && inputs.paymentSchedule.value, note: note.innerHTML };
      type('depositAmount', '3000');
      snap.afterDep = { sched: inputs.paymentSchedule && inputs.paymentSchedule.value, note: note.innerHTML };
      type('totalPrice', '12000');
      snap.afterPrice2 = { dep: inputs.depositAmount && inputs.depositAmount.value, note: note.innerHTML };
    });
    Object.assign(live, snap);
    ok('live: typing the price moves the untouched Deposit Amount input (→ 4500.00)', live.afterPrice.dep === '4500.00', live.afterPrice.dep);
    ok('live: …and the untouched terms sentence', live.afterPrice.sched === '50% deposit of $4,500 due before work begins; balance of $4,500 due on completion.', live.afterPrice.sched);
    ok('live: the note restates the plan, no override', /Due before work begins: \$4,500/.test(stripTags(live.afterPrice.note)) && !/Rep override/.test(live.afterPrice.note), stripTags(live.afterPrice.note));
    ok('live: a typed deposit is labelled as a rep override with the rule\'s own figure',
      /Rep override — the deposit rule would ask \$4,500\./.test(stripTags(live.afterDep.note)), stripTags(live.afterDep.note));
    ok('live: …and the untouched sentence follows the override', live.afterDep.sched === 'Deposit of $3,000 due before work begins; balance of $6,000 due on completion.', live.afterDep.sched);
    ok('live: a later price change leaves the rep\'s deposit alone, and the note re-states the rule at the new price',
      live.afterPrice2.dep === '3000' && /Rep override — the deposit rule would ask \$6,000\./.test(stripTags(live.afterPrice2.note)),
      live.afterPrice2.dep + ' / ' + stripTags(live.afterPrice2.note));
    ok('live: the contract prints the override, table and paragraph agreeing ($3,000 / $9,000)', agrees(live)
      && sameRows(contractRows(live.html), [['Deposit', 'Before work begins', '$3,000'], ['Balance', 'On completion', '$9,000']]), live.html && JSON.stringify(contractRows(live.html)));
    ok('live: the rep\'s figure IS saved — with the basis it was set against', !!live.saved && Number(live.saved.depositAmount) === 3000
      && JSON.stringify(live.saved.depositBasis) === JSON.stringify({ totalCents: 1200000, mode: 'cash', deductibleCents: null, acvCents: null })
      && !('paymentSchedule' in live.saved), live.saved && JSON.stringify(live.saved));

    // (b) The next contract for the same lead reloads what the last one saved.
    const again = await preflight('contract', pfDoc(12000, 'cash'), { jobValue: 12000, docOverrides: { contract: live.saved } });
    ok('reload, same price + mode + claim: the rep\'s override comes back, labelled', again.opened.values.depositAmount === 3000
      && /Rep override — the deposit rule would ask \$6,000\./.test(stripTags(again.opened.noteHtml)), again.opened.values.depositAmount + ' / ' + stripTags(again.opened.noteHtml).slice(-160));
    ok('reload: …its untouched sentence states the override before the rep touches anything',
      again.opened.values.paymentSchedule === 'Deposit of $3,000 due before work begins; balance of $9,000 due on completion.', again.opened.values.paymentSchedule);
    ok('reload: …and prints with table and paragraph agreeing', agrees(again) && again.data.depositPlan.kind === 'override');
    const moved = Object.assign({}, live.saved, { totalPrice: 15000 });
    const m2 = await preflight('contract', pfDoc(15000, 'cash'), { jobValue: 15000, docOverrides: { contract: moved } });
    ok('reload after the price moved: the saved override gives way to the rule ($7,500)', !!m2.data && m2.data.depositPlan.kind === 'cash-percent'
      && sameRows(contractRows(m2.html), [['50% deposit', 'Before work begins', '$7,500'], ['Balance', 'On completion', '$7,500']]) && agrees(m2), m2.html && JSON.stringify(contractRows(m2.html)));
    ok('…and the rep is told what was not carried over', /Not carried over from the last one: Deposit Amount “3000”/.test(stripTags(m2.opened.noteHtml)), stripTags(m2.opened.noteHtml));
    const toIns = await preflight('contract', pfDoc(12000, 'insurance', { deductible: 1000, acv: null }), { jobValue: 12000, docOverrides: { contract: live.saved } });
    ok('reload after the job became an insurance claim: the cash override is dropped, the contract schedule stands',
      !!toIns.data && toIns.data.depositPlan.rule === 'insurance-schedule' && sameRows(contractRows(toIns.html), [['50% of the contract price', 'Before work begins', '$6,000'],
        ['Balance', 'When the work is complete', '$6,000']]) && agrees(toIns), toIns.html && JSON.stringify(contractRows(toIns.html)));

    // The reviewers' exact rounds: what a contract saved under the unfixed
    // pre-flight (every prefill, no basis) must not bring back.
    const legacy = { totalPrice: 10000, depositAmount: '5000.00', paymentSchedule: '50% deposit of $5,000 due at signing; balance of $5,000 due on completion.' };
    for (const [price, rows] of [
      [12500, [['50% deposit', 'Before work begins', '$6,250'], ['Balance', 'On completion', '$6,250']]],
      [12000, [['50% deposit', 'Before work begins', '$6,000'], ['Balance', 'On completion', '$6,000']]],
      [1800, [['Payment in full', 'On completion', '$1,800']]],
    ]) {
      const k = await preflight('contract', pfDoc(price, 'cash'), { jobValue: price, docOverrides: { contract: Object.assign({}, legacy, { totalPrice: price }) } });
      ok('stale saved prefills, price now ' + R.fmtCents(price * 100) + ': table = the rule', !!k.html && sameRows(contractRows(k.html), rows), k.html && JSON.stringify(contractRows(k.html)));
      ok('stale saved prefills, price now ' + R.fmtCents(price * 100) + ': the paragraph agrees with the table (no "$5,000 … $5,000")', agrees(k) && !/\$5,000/.test(k.payload.paymentTerms), k.payload && k.payload.paymentTerms);
    }
    const i1 = await preflight('contract', pfDoc(15000, 'insurance', { deductible: null, acv: null }), { jobValue: 15000 });
    ok('insurance, no deductible yet: nothing deposit-related saved', !!i1.saved && !('depositAmount' in i1.saved) && !('paymentSchedule' in i1.saved));
    const i2 = await preflight('contract', pfDoc(15000, 'insurance', { deductible: 2000, acv: 10500 }),
      { jobValue: 15000, docOverrides: { contract: Object.assign({}, i1.saved, { depositAmount: '0.00', paymentSchedule: i1.data.paymentSchedule }) } });
    ok('insurance, deductible + ACV entered later: the same schedule, table and paragraph agreeing',
      !!i2.html && sameRows(contractRows(i2.html), [['50% of the contract price', 'Before work begins', '$7,500'],
        ['Balance', 'When the work is complete', '$7,500']]) && agrees(i2),
      i2.html && JSON.stringify(contractRows(i2.html)) + ' | ' + (i2.payload && i2.payload.paymentTerms));
    // A rep's OWN wording is kept, and the note warns it prints as written.
    const words = await preflight('contract', CASH10K, { jobValue: 10000 }, ({ type }) => { type('paymentSchedule', 'Half down, half on the last day.', 'textarea'); });
    ok('a rep-typed terms sentence prints as written and is saved with its basis', !!words.payload && words.payload.paymentTerms === 'Half down, half on the last day.'
      && words.saved && words.saved.paymentSchedule === 'Half down, half on the last day.' && !!words.saved.depositBasis);
    ok('…and the note says it is the rep\'s own wording', /your own wording and prints as written/.test(stripTags(words.note)), stripTags(words.note));
    // A claim with no deductible: the note says so.
    ok('insurance, no deductible: the pre-flight note tells the rep', /No deductible entered/.test(stripTags(i1.opened.noteHtml)), stripTags(i1.opened.noteHtml));
  }

  // ══════════════════════════════════════════════════════════════════
  section('7. THE OLD $2,500 PLACEHOLDER DEDUCTIBLE — never printed as the homeowner\'s (review fix)');
  // ══════════════════════════════════════════════════════════════════
  {
    // V2 saved claim.deductible 2500 on every doc before the rule (its state
    // default). The reviewer's reproduction, through the real invoice path.
    const legacyV2 = { id: 'est_legacy', builder: 'v2', mode: 'insurance', tier: 'better', leadId: 'lead_legacy', grandTotal: 14000, addr: '1 Elm St, Cincinnati, OH 45202',
      claim: { carrier: 'State Farm', deductible: 2500, acv: null }, deposit: 0,
      rows: [{ code: 'X', desc: 'Roof', total: 14000, retailTotal: 14000, quantity: 1, unit: 'EA' }], subtotal: 14000, tax: 0, taxRate: 0 };
    let cap = null;
    Object.assign(W, {
      _db: {}, doc: () => ({}), collection: () => ({}), _leads: [{ id: 'lead_legacy', firstName: 'Jane', lastName: 'Smith', deductibleOrOwedByHO: 1000 }],
      getDoc: async () => ({ exists: () => true, id: 'est_legacy', data: () => JSON.parse(JSON.stringify(legacyV2)) }),
      addDoc: async (_c, data) => { cap = data; return { id: 'inv_legacy' }; },
      getDocs: async () => ({ empty: true, size: 0, forEach() {}, docs: [] }), query: () => ({}), where: () => ({}),
    });
    const leadDed = R.fromEstimate(legacyV2, { lead: { deductibleOrOwedByHO: 1000 } });
    ok('placeholder + the lead records $1,000: the paper names the lead\'s $1,000', leadDed.deductibleCents === 100000 && /Your \$1,000 insurance deductible/.test(leadDed.summary), leadDed.summary);
    ok('…and the rep is told why', /old \$2,500 placeholder deductible, so the customer record’s \$1,000 deductible is used/.test(leadDed.repNote), leadDed.repNote);
    const noLead = R.fromEstimate(legacyV2, {});
    ok('placeholder, nothing on the lead: treated as not entered — no "$2,500" anywhere', noLead.deductibleCents === null
      && !/2,500/.test(noLead.summary + noLead.valueText + JSON.stringify(noLead.rows)), noLead.summary);
    ok('…with a rep warning naming the placeholder', /old \$2,500 placeholder deductible, which nobody confirmed/.test(noLead.repNote), noLead.repNote);
    const stamped = Object.assign({}, legacyV2, { depositPlan: R.toStored(R.compute({ total: 14000, mode: 'insurance', deductible: 2500 })) });
    ok('a doc saved UNDER the rule (stamped) with a real $2,500 deductible keeps it', R.fromEstimate(stamped, { lead: { deductibleOrOwedByHO: 1000 } }).deductibleCents === 250000);
    ok('a live V2 claim of $2,500 (the rep typing it now) is trusted', R.fromEstimate(legacyV2, { claim: { deductible: 2500 } }).deductibleCents === 250000);
    ok('hasLegacyPlaceholderDeductible: only unstamped + exactly $2,500', R.hasLegacyPlaceholderDeductible(legacyV2) && !R.hasLegacyPlaceholderDeductible(stamped)
      && !R.hasLegacyPlaceholderDeductible(Object.assign({}, legacyV2, { claim: { deductible: 2400 } })));

    // Through the real createInvoiceFromEstimate (the lead lookup is by id).
    let invErr = null;
    try { await IP.createInvoiceFromEstimate('est_legacy'); } catch (e) { invErr = e; }
    ok('invoice from the reviewer\'s legacy doc: no "$2,500 deductible"', !invErr && !!cap && !/2,500/.test(String(cap.terms)), (invErr && invErr.message) || (cap && cap.terms));
    if (cap) {
      ok('invoice: 50% ($7,000), naming the lead\'s $1,000 deductible (window._leads carries it)', cents(cap.depositAmount) === 700000
        && cap.terms === 'Net 7. 50% of the contract price, $7,000, is due before work begins, and the balance of $7,000 is due when the work is complete. Your $1,000 insurance deductible is your responsibility.',
        cap.depositAmount + ' | ' + cap.terms);
      ok('invoice: the rep-only note is stored for the invoice view', /old \$2,500 placeholder/.test(String(cap.depositRepNote)), cap.depositRepNote);
      const invHtml = IP.buildInvoiceHtml(Object.assign({ invoiceNumber: 'INV-L', customerName: 'Jane', customerAddress: '1 Elm St', items: [] }, cap));
      ok('invoice: the customer\'s invoice never prints the rep note', !/placeholder|customer record/.test(stripTags(invHtml)));
    }
    // A deposit typed on the contract (2026-12-27): the invoice asks for the same.
    // The saved form is the one the real contract pre-flight writes, and all of
    // what it was typed against has to hold (Lincoln's F1 and F2).
    const form = (await preflight('contract', legacyV2, { jobValue: 14000, deductibleOrOwedByHO: 1000 }, ({ type }) => type('depositAmount', 1000))).saved;
    const typedInv = async (basis) => {
      cap = null; W._leads[0].docOverrides = { contract: Object.assign({}, form, { depositBasis: Object.assign({}, form.depositBasis, basis) }) };
      try { await IP.createInvoiceFromEstimate('est_legacy'); } finally { delete W._leads[0].docOverrides; }
      return cap || {};
    };
    const ti = await typedInv({});
    ok('a $1,000 deposit typed on the contract is the invoice\'s too, in its amount and its terms', cents(ti.depositAmount) === 100000
      && ti.terms === 'Net 7. A deposit of $1,000 is due before work begins, and the balance of $13,000 is due when the work is complete. Your $1,000 insurance deductible is your responsibility.', ti.depositAmount + ' | ' + ti.terms);
    const NORMAL = 'Net 7. 50% of the contract price, $7,000, is due before work begins, and the balance of $7,000 is due when the work is complete. Your $1,000 insurance deductible is your responsibility.';
    const stale = [['typed on a cash job', { mode: 'cash' }], ['typed with another deductible', { deductibleCents: 50000 }], ['typed with other insurer figures', { acvCents: 900000 }], ['typed on the old insurance schedule', { rule: undefined }]];
    for (const [what, basis] of stale) {
      const r = await typedInv(basis);
      ok('…' + what + ', same total: the estimate\'s deposit and terms stand, and the rep is told', cents(r.depositAmount) === 700000 && r.terms === NORMAL
        && String(r.depositRepNote).startsWith('The saved contract deposit was entered for a different price, job type or claim. Check the deposit before you send it.'), r.depositAmount + ' | ' + r.depositRepNote);
    }
    const moved = await typedInv({ totalCents: 1300000 });
    ok('…typed at another total: the same, and the rep is told', cents(moved.depositAmount) === 700000 && moved.terms === NORMAL
      && String(moved.depositRepNote).startsWith('The saved contract has a different deposit, entered at another price. Check the deposit before you send it.'), moved.depositAmount + ' | ' + moved.depositRepNote);

    // Through the contract pre-flight (the lead carries the real deductible).
    const k = await preflight('contract', legacyV2, { jobValue: 14000, deductibleOrOwedByHO: 1000 });
    ok('contract from the legacy doc: deposit prefill is 50%, $7,000', k.opened.values.depositAmount === '7000.00', k.opened.values.depositAmount);
    ok('…the contract names $1,000, never $2,500', !!k.html && sameRows(contractRows(k.html).slice(0, 1), [['50% of the contract price', 'Before work begins', '$7,000']]) && /\$1,000 insurance deductible/.test(stripTags(k.html)) && !/2,500/.test(stripTags(k.html)),
      k.html && JSON.stringify(contractRows(k.html)));
    ok('…and the pre-flight note says why', /old \$2,500 placeholder/.test(stripTags(k.opened.noteHtml)), stripTags(k.opened.noteHtml));

    // V2 reopening the legacy doc: the placeholder is not entered, so a
    // re-save cannot launder it into a confirmed "$2,500 deductible".
    // (savedDocFor: the full pre-rule V2 shape — no stamp, claim.deductible 2500.)
    const legacyFull = savedDocFor({ mode: 'insurance', total: 14000, deductible: 2500 }, 'est_legacy_v2');
    legacyFull.leadId = null;
    W._estimates = [JSON.parse(JSON.stringify(legacyFull))];
    V2.rehydrateFromSaved('est_legacy_v2');
    const reopened = V2.getState();
    const ep = (V2.effectiveEstimate() || {}).depositPlan || {};
    ok('V2 reopen of a legacy doc: the $2,500 placeholder comes back as NOT entered', reopened.claim.deductible === null, String(reopened.claim.deductible));
    ok('…so the builder names the deductible without inventing a number', ep.deductibleCents == null && !/2,500/.test(String(ep.summary)),
      JSON.stringify({ mode: reopened.jobMode, total: ep.totalCents, summary: ep.summary }));
    const stampedV2 = Object.assign({}, legacyFull, { id: 'est_stamped_v2', depositPlan: stamped.depositPlan });
    W._estimates = [JSON.parse(JSON.stringify(stampedV2))];
    V2.rehydrateFromSaved('est_stamped_v2');
    ok('V2 reopen of a doc saved under the rule keeps its real $2,500', V2.getState().claim.deductible === 2500);
  }

  // ══════════════════════════════════════════════════════════════════
  section('8. PAYMENT AGREEMENT — the deposit, any second payment, the balance last; it foots');
  // ══════════════════════════════════════════════════════════════════
  {
    // The company's day (America/New_York by default), as the documents now date
    // themselves; the runner's own clock is UTC and turns over hours earlier.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const ins = await preflight('payment_agreement', pfDoc(15000, 'insurance', { deductible: 2000, acv: 10500 }), { jobValue: 15000 });
    ok('insurance + ACV: 1. Deposit $7,500 before work begins · 2. Balance $7,500 when the work is complete',
      !!ins.html && sameRows(agreementRows(ins.html), [['Deposit', '$7,500.00', 'Before work begins'],
        ['Balance', '$7,500.00', 'When the work is complete']]), ins.html && JSON.stringify(agreementRows(ins.html)));
    ok('…and no "does not match the contract amount" warning', !!ins.html && !/does not match the contract amount/.test(ins.html));
    const insNoAcv = await preflight('payment_agreement', pfDoc(12000, 'insurance', { deductible: 2000, acv: null }), { jobValue: 12000 });
    ok('insurance, ACV unknown: the same 50% / 50%',
      !!insNoAcv.html && sameRows(agreementRows(insNoAcv.html), [['Deposit', '$6,000.00', 'Before work begins'],
        ['Balance', '$6,000.00', 'When the work is complete']]), insNoAcv.html && JSON.stringify(agreementRows(insNoAcv.html)));
    const small = await preflight('payment_agreement', pfDoc(1500, 'cash'), { jobValue: 1500 });
    ok('cash under $2,000: no "Deposit $0.00 Pending" row — one payment of $1,500 on completion',
      !!small.html && sameRows(agreementRows(small.html), [['Balance', '$1,500.00', 'Upon project completion']]) && !/\$0\.00/.test(agreementRows(small.html).join('|')),
      small.html && JSON.stringify(agreementRows(small.html)));
    const cash = await preflight('payment_agreement', pfDoc(10000, 'cash'), { jobValue: 10000 });
    ok('cash $10,000: Deposit $5,000 then Balance $5,000, footing to the total', !!cash.html && sameRows(agreementRows(cash.html),
      [['Deposit', '$5,000.00', 'Before work begins'], ['Balance', '$5,000.00', 'Upon project completion']]) && !/does not match the contract amount/.test(cash.html),
      cash.html && JSON.stringify(agreementRows(cash.html)));
    // Lincoln's F3 (2026-12-27): every agreement used to save its prefilled
    // Payment 1 Date, and the next one for the same lead printed it.
    const due1 = (r) => agreementRows(r.html || '')[0] && agreementRows(r.html)[0][2];
    const KY1 = { jobValue: 10000, address: '1 Main St, Covington, KY 41011' };
    ok('an untouched Payment 1 Date is not saved', !!cash.saved && !('payment1Date' in cash.saved), JSON.stringify(cash.saved));
    const again = await preflight('payment_agreement', pfDoc(10000, 'cash'), { jobValue: 10000, docOverrides: { payment_agreement: { payment1Date: '2026-01-05' } } });
    ok('an old prefilled date saved before this fix never prints: "Before work begins"', due1(again) === 'Before work begins' && again.opened.values.payment1Date === today, due1(again));
    const paForm = cash.opened.noteHtml;
    ok('the form\'s help points to the deposit note below it', paForm.indexOf('If the note below says') > 0 && paForm.indexOf('what the note below says') > 0
      && paForm.lastIndexOf('note below') < paForm.indexOf('data-dpf-deposit-note'));
    const typed = await preflight('payment_agreement', pfDoc(10000, 'cash'), { jobValue: 10000 }, ({ type }) => type('payment1Date', '2027-02-03', 'date'));
    ok('a date the rep enters prints, and is saved as entered', due1(typed) === '2027-02-03' && typed.saved.payment1DateEntered === true && typed.saved.payment1Date === '2027-02-03', due1(typed));
    const reloaded = await preflight('payment_agreement', pfDoc(10000, 'cash'), { jobValue: 10000, docOverrides: { payment_agreement: typed.saved } });
    ok('…and the next agreement keeps it', due1(reloaded) === '2027-02-03' && reloaded.saved.payment1DateEntered === true, due1(reloaded));
    const todayTyped = await preflight('payment_agreement', pfDoc(10000, 'cash'), { jobValue: 10000 }, ({ type }) => type('payment1Date', today, 'date'));
    ok('…today\'s date too, when the rep enters it', due1(todayTyped) === today, due1(todayTyped));
    const kyCash = await preflight('payment_agreement', Object.assign(pfDoc(10000, 'cash'), { addr: KY1.address }), KY1);
    ok('Kentucky cash: "Before work begins" as well', due1(kyCash) === 'Before work begins', due1(kyCash));
    const oldTerms = Object.assign(pfDoc(10000, 'cash'), { payTerms: 'prior' });
    const legacy1 = await preflight('payment_agreement', oldTerms, { jobValue: 10000, docOverrides: { payment_agreement: { payment1Date: '2026-01-05' } } });
    ok('an estimate on the older terms: its saved date prints as before', due1(legacy1) === '2026-01-05', due1(legacy1));
    const typedDep = await preflight('contract', pfDoc(12000, 'insurance', { deductible: 2000, acv: null }), { jobValue: 12000 }, ({ type }) => type('depositAmount', 1000));
    ok('a typed deposit on an Ohio insurance job is on the contract the customer signs: $1,000 before work begins, $11,000 when the work is complete',
      !!typedDep.payload && JSON.stringify(typedDep.payload.paymentSchedule.map((r) => [r.stage, r.amount, r.dueDescription])) === JSON.stringify([['Deposit', 1000, 'Before work begins'], ['Balance', 11000, 'When the work is complete']])
        && typedDep.payload.paymentTerms === 'A deposit of $1,000 is due before work begins, and the balance of $11,000 is due when the work is complete. Your $2,000 insurance deductible is your responsibility.',
      typedDep.payload && JSON.stringify([typedDep.payload.paymentSchedule, typedDep.payload.paymentTerms]));
    ok('…and the contract hands its typed deposit and total on, for the deposit invoice', !!typedDep.data && typedDep.data.depositPlan.override.amountCents === 100000 && typedDep.data.depositPlan.totalCents === 1200000,
      typedDep.data && JSON.stringify(typedDep.data.depositPlan.override));
    const noDed = await preflight('payment_agreement', pfDoc(12000, 'insurance', { deductible: null, acv: null }), { jobValue: 12000 });
    ok('insurance, no deductible entered: Payment 1 is still 50%, and the agreement is made',
      noDed.opened.values.payment1Amount === '6000.00' && !!noDed.data, JSON.stringify(noDed.opened.values.payment1Amount));
  }

  // ══════════════════════════════════════════════════════════════════
  section('9. TIER CARDS — each card states its own deposit (review fix)');
  // ══════════════════════════════════════════════════════════════════
  {
    const est = { total: 12300, mode: 'cash', lines: [], addr: OH_ADDR, depositPlan: R.compute({ total: 12300, mode: 'cash', address: OH_ADDR }) };
    const tiers = { good: { total: 1900 }, better: { total: 12300 }, best: { total: 15900 }, recommended: 'better' };
    const meta = { customer: { name: 'Jane', address: OH_ADDR }, estimate: { number: 'EST-T' }, tiers };
    const pay = V2.buildEstimatePayload('retail-quote', est, meta);
    const notes = (pay.tierList || []).map((t) => t.priceNote);
    ok('server PDF tier cards: $1,900 → no deposit, $12,300 → $6,150, $15,900 → $7,950',
      JSON.stringify(notes) === JSON.stringify(['Due before work begins: No deposit', 'Due before work begins: $6,150', 'Due before work begins: $7,950']), JSON.stringify(notes));
    const pdf = ESTIMATE_HBS(Object.assign({ company: { footerName: 'NBD Co', seal: 'Estimate' } }, pay));
    const printed = (pdf.match(/<div class="tier-price-note">([^<]*)<\/div>/g) || []).map(stripTags);
    ok('…and estimate.hbs prints them under each price', JSON.stringify(printed) === JSON.stringify(notes), JSON.stringify(printed));
    const rq = FIN.formatEstimate(est, 'retail-quote', meta);
    const onScreen = (rq.html.match(/<div class="tier-deposit"[^>]*>([^<]*)<\/div>/g) || []).map(stripTags);
    ok('on-screen Retail Quote tier cards say the same', JSON.stringify(onScreen) === JSON.stringify(notes), JSON.stringify(onScreen));
  }

  // ══════════════════════════════════════════════════════════════════
  section('10. JOB TEMPLATES + SANDBOX DEMO — the lead\'s deductible, and the demo quotes the rule');
  // ══════════════════════════════════════════════════════════════════
  {
    const jt = JT.buildEstimatePayload({ totals: { total: 9000, mode: 'insurance', lines: [] }, measurements: {} }, { owner: 'Jane', deductible: 1000, addr: '1 Elm St, Cincinnati, OH 45202' });
    ok('a Job Template insurance estimate saves the lead\'s deductible in its plan (portal = invoice)', !!jt && !!jt.depositPlan
      && jt.depositPlan.depositCents === 450000 && /Your \$1,000 insurance deductible/.test(jt.depositPlan.summary), jt && jt.depositPlan && jt.depositPlan.summary);
    const ui = read('docs/pro/js/job-templates-ui.js').replace(/\r\n/g, '\n');
    ok('the build screen passes the selected lead\'s deductible (deductibleOrOwedByHO)', /opts\.deductible = Number\(leadDed\)/.test(ui) && /lead\.deductibleOrOwedByHO/.test(ui));

    // sandbox.html's guided demo (2026-10-06, replaced the drag-the-pipeline
    // sandbox), run for real with the Kentucky law + the rule loaded first.
    const sb = { console: { log() {}, warn() {}, error() {} } };
    sb.window = sb;
    vm.createContext(sb);
    let demoErr = null;
    let ky = '', cash = '';
    try {
      vm.runInContext(read('docs/pro/js/ky-insurance-law.js'), sb, { filename: 'ky-insurance-law.js' });
      vm.runInContext(read('docs/pro/js/deposit-rule.js'), sb, { filename: 'deposit-rule.js' });
      vm.runInContext(read('docs/pro/js/sandbox-story.js'), sb, { filename: 'sandbox-story.js' });
      const D = sb.NBDProDemo;
      const st = D.freshState();
      ky = stripTags(D.renderScreen('sign', st));
      st.mode = 'retail';
      cash = stripTags(D.renderScreen('sign', st));
    } catch (e) { demoErr = e; }
    ok('sandbox demo, Kentucky insurance job: the rule\'s "Nothing is due at signing" and the deductible after the decision + window',
      !demoErr && /Nothing is due at signing/.test(ky) && /After your insurer’s written coverage decision and the 5-business-day cancellation window/.test(ky)
      && !/Due at signing/.test(ky), (demoErr && demoErr.message) || ky.slice(0, 300));
    ok('sandbox demo, retail job: the rule\'s deposit ($17,160 → "Due at signing: $8,580"), not a hard-coded figure',
      !demoErr && /Due at signing: \$8,580/.test(cash) && /50% deposit/.test(cash), (demoErr && demoErr.message) || cash.slice(0, 300));
    const sbHtml = read('docs/pro/sandbox.html');
    ok('sandbox.html loads ky-insurance-law.js and deposit-rule.js (deferred) before the demo', /<script defer src="\/pro\/js\/deposit-rule\.js\?v=\d+"><\/script>/.test(sbHtml)
      && sbHtml.indexOf('js/ky-insurance-law.js') < sbHtml.indexOf('js/sandbox-story.js')
      && sbHtml.indexOf('js/deposit-rule.js') < sbHtml.indexOf('js/sandbox-story.js'));
  }

  // ══════════════════════════════════════════════════════════════════
  section('11. KENTUCKY INSURANCE — nothing at signing (Jo, 2026-09-27; KRS 367.626)');
  // ══════════════════════════════════════════════════════════════════
  {
    const KY = '100 Kentucky Ave, Fort Thomas, KY 41075';
    const OHA = '1 Elm St, Cincinnati, OH 45202';
    const WHEN = 'After your insurer’s written coverage decision and the 5-business-day cancellation window';
    const k1 = R.compute({ total: 15000, mode: 'insurance', deductible: 2000, acv: 10500, address: KY });
    ok('KY insurance, deductible + ACV: $0 at signing', k1.depositCents === 0 && k1.balanceCents === 1500000 && k1.kyHold === true, JSON.stringify(k1.rows));
    ok('…the deductible and the ACV payment are due after the decision + window (amounts shown), the balance on completion',
      sameRows(k1.rows.map((r) => [r.label, r.due, r.amountText]), [
        ['Your deductible', WHEN, '$2,000'],
        ['Insurance ACV payment (your carrier’s first check)', WHEN, '$8,500'],
        ['Balance', 'On completion', '$4,500']]), JSON.stringify(k1.rows));
    ok('…the rows foot to the total', k1.rows.reduce((s, r) => s + (r.amountCents || 0), 0) === 1500000);
    ok('…"Nothing is due at signing" leads the summary; valueText $0', /^Nothing is due at signing\./.test(k1.summary) && k1.valueText === '$0', k1.summary);
    ok('…the rep note names KRS 367.626 and the emergency exception', /KRS 367\.626\)/.test(k1.repNote) && /367\.626\(3\)/.test(k1.repNote), k1.repNote);
    const k2 = R.compute({ total: 15000, mode: 'insurance', address: KY });
    ok('KY insurance, no deductible entered: still $0, the deductible still owed (later)', k2.depositCents === 0 && k2.needsDeductible === true
      && k2.rows[0].due === WHEN && k2.rows[0].amountText === 'Per your policy', JSON.stringify(k2.rows));
    const k3 = R.compute({ total: 1500, mode: 'insurance', deductible: 2000, address: KY });
    ok('KY insurance at or below the deductible: $0 now, the job total after the window', k3.depositCents === 0
      && sameRows(k3.rows.map((r) => [r.label, r.due, r.amountText]), [['Job total (at or below your deductible)', WHEN, '$1,500']]));
    const k4 = R.compute({ total: 15000, mode: 'insurance', deductible: 2000, overrideAmount: 5000, address: KY });
    ok('a rep override cannot raise a KY insurance deposit above $0', k4.depositCents === 0 && /override ignored/i.test(k4.repNote), k4.repNote);
    ok('KY by ZIP alone holds too', R.compute({ total: 15000, mode: 'insurance', deductible: 2000, address: '7 Elm St, Florence 41042' }).depositCents === 0);
    ok('insurance with NO readable state is held (fail closed, same as the contract)', R.compute({ total: 15000, mode: 'insurance', deductible: 2000, address: '' }).depositCents === 0);
    const oh = R.compute({ total: 15000, mode: 'insurance', deductible: 2000, acv: 10500, address: OHA });
    ok('OHIO insurance: the contract\'s 50% before work begins, no hold', oh.depositCents === 750000 && !oh.kyHold, oh.summary);
    ok('KY CASH: still 50%, due before work begins as the Kentucky agreement says (2026-12-27)', (() => { const p = R.compute({ total: 15000, mode: 'cash', address: KY });
      return p.depositCents === 750000 && p.summary === '50% deposit of $7,500 due before work begins; balance of $7,500 due on completion.'; })());
    ok('a caller that passes no location at all is not held (legacy)', R.compute({ total: 15000, mode: 'insurance', deductible: 2000 }).depositCents === 750000);
    ok('a stamped jurisdiction can force the hold', R.compute({ total: 15000, mode: 'insurance', deductible: 2000, jurisdiction: { kyInsurance: true } }).depositCents === 0);
    const fe = R.fromEstimate({ grandTotal: 12000, mode: 'insurance', claim: { deductible: 1000 } }, { lead: { address: KY } });
    ok('fromEstimate: a KY lead holds the invoice / contract deposit', fe.depositCents === 0 && fe.kyHold === true);
    const fe2 = R.fromEstimate({ grandTotal: 12000, mode: 'insurance', addr: KY, claim: { deductible: 1000 } }, {});
    ok('fromEstimate: a KY estimate address holds it too', fe2.depositCents === 0);
    const stored = R.toStored(k1);
    const { safeDepositPlan: sdp } = require(path.join(ROOT, 'functions/deposit-plan-view.js'));
    const viewed = sdp({ grandTotal: 15000, depositPlan: stored });
    ok('the stored KY plan passes the portal / estimate-view whitelist ($0 + balance = total)', !!viewed && viewed.depositCents === 0
      && viewed.balanceCents === 1500000 && viewed.rows[0].due === WHEN, JSON.stringify(viewed));
    ok('policyText (contract boilerplate) states the Kentucky rule', /Kentucky insurance claims: nothing is due at signing/.test(R.policyText()));

    // The real invoice path for a KY lead: depositAmount 0, the hold flagged.
    let capKy = null;
    const kyEst = { id: 'est_ky', builder: 'v2', mode: 'insurance', tier: 'better', leadId: 'lead_ky', grandTotal: 14000, addr: KY,
      claim: { carrier: 'State Farm', deductible: 1000, acv: 9000 }, depositPlan: R.toStored(R.compute({ total: 14000, mode: 'insurance', deductible: 1000, acv: 9000, address: KY })),
      rows: [{ code: 'X', desc: 'Roof', total: 14000, retailTotal: 14000, quantity: 1, unit: 'EA' }], subtotal: 14000, tax: 0, taxRate: 0 };
    Object.assign(W, {
      _db: {}, doc: () => ({}), collection: () => ({}), _leads: [{ id: 'lead_ky', firstName: 'Jane', lastName: 'Smith', address: KY, jobType: 'insurance' }],
      getDoc: async () => ({ exists: () => true, id: 'est_ky', data: () => JSON.parse(JSON.stringify(kyEst)) }),
      addDoc: async (_c, data) => { capKy = data; return { id: 'inv_ky' }; },
      getDocs: async () => ({ empty: true, size: 0, forEach() {}, docs: [] }), query: () => ({}), where: () => ({}),
    });
    let kyErr = null;
    try { await IP.createInvoiceFromEstimate('est_ky'); } catch (e) { kyErr = e; }
    // 2026-10-07 (money audit H2): the invoice asks the deductible + first
    // check ($1,000 + $8,000) first — due after the insurer's decision + 5
    // business days, which the server-side hold enforces. depositAmount 0
    // made the released link charge the whole $14,000.
    ok('KY invoice: depositAmount = deductible + first check ($9,000), kyInsuranceHold set (the pay link is withheld server-side)', !kyErr && !!capKy
      && Number(capKy.depositAmount) === 9000 && capKy.kyInsuranceHold === true && capKy.emergencyServices === false && capKy.awaitingCarrierNumbers === false,
      (kyErr && kyErr.message) || (capKy && JSON.stringify({ d: capKy.depositAmount, h: capKy.kyInsuranceHold })));
    ok('KY invoice terms say nothing is due at signing', !!capKy && /Nothing is due at signing/.test(String(capKy.terms)), capKy && capKy.terms);
  }

  // ══════════════════════════════════════════════════════════════════
  section('12. KENTUCKY — the LEAD\'s claim decides too, not just the estimate mode (2026-10-03)');
  // ══════════════════════════════════════════════════════════════════
  // The contract (document-generator _jurisdiction → ky-insurance-law
  // isInsurance) calls any lead with a claim number / carrier / jobType
  // 'insurance' an insurance job and prints the KY notices. deposit-rule.js
  // used to look at est.mode only, so the same KY lead priced in cash mode
  // printed those notices AND a 50% deposit at signing (KRS 367.626).
  {
    const KY = '100 Kentucky Ave, Fort Thomas, KY 41075';
    const OHA = '1 Elm St, Cincinnati, OH 45202';
    const J = W.NBDJurisdiction;
    const kyClaimLead = { id: 'lead_kyc', firstName: 'Kay', lastName: 'Why', address: KY, claimNumber: 'CLM-77' };
    ok('precondition: the contract side calls this lead a KY insurance job', !!J && J.classifyLead(kyClaimLead).kyInsurance === true);

    const a = R.compute({ total: 15000, mode: 'cash', address: KY, lead: kyClaimLead });
    ok('KY lead with a claim number, priced in CASH mode: $0 at signing', a.depositCents === 0 && a.kyHold === true, a.summary);
    ok('…a carrier alone on the lead counts', R.compute({ total: 15000, mode: 'cash', address: KY, lead: { address: KY, insCarrier: 'State Farm' } }).depositCents === 0);
    ok('…jobType "insurance" on the lead counts (per-square mode)', R.compute({ total: 15000, mode: 'per-sq', address: KY, lead: { address: KY, jobType: 'insurance' } }).depositCents === 0);
    ok('…the lead\'s own address is used when the caller passed none', R.compute({ total: 15000, mode: 'cash', lead: kyClaimLead }).depositCents === 0);
    ok('…a rep override still cannot raise it', R.compute({ total: 15000, mode: 'cash', address: KY, lead: kyClaimLead, overridePct: 30 }).depositCents === 0);
    const oh = R.compute({ total: 15000, mode: 'cash', address: OHA, lead: { address: OHA, claimNumber: 'CLM-1' } });
    ok('OHIO lead with a claim, cash mode: 50%, not held', oh.depositCents === 750000 && !oh.kyHold, oh.summary);
    const ret = R.compute({ total: 15000, mode: 'cash', address: KY, lead: { address: KY, jobType: 'cash', claimNumber: '', insCarrier: 'none' } });
    ok('KY RETAIL lead (no claim, cash job): 50%, not held', ret.depositCents === 750000 && !ret.kyHold, ret.summary);
    ok('no lead passed: cash mode unchanged (legacy callers)', R.compute({ total: 15000, mode: 'cash', address: KY }).depositCents === 750000);

    const fe = R.fromEstimate({ grandTotal: 12000, mode: 'cash', addr: KY }, { lead: kyClaimLead });
    ok('fromEstimate (invoice + contract pre-flight path): cash estimate, KY claim lead → $0', fe.depositCents === 0 && fe.kyHold === true, fe.summary);
    const feOh = R.fromEstimate({ grandTotal: 12000, mode: 'cash', addr: OHA }, { lead: { address: OHA, claimNumber: 'CLM-1' } });
    ok('fromEstimate: OH claim lead, cash estimate → 50% unchanged', feOh.depositCents === 600000, feOh.summary);
    // The Itemized estimate copy (estimate-finalization.js) calls a job an insurance job by this answer, so the
    // contract it relies on is pinned: a Cash estimate on a Kentucky claim lead is the insurance-ky plan in
    // insurance mode, and the same estimate on an Ohio claim lead is a plain cash split.
    ok('fromEstimate: a Cash estimate on a KY claim lead is the insurance-ky plan (kyHold, mode insurance)', fe.rule === 'insurance-ky' && fe.mode === 'insurance' && fe.kyHold === true, JSON.stringify([fe.rule, fe.mode, fe.kyHold]));
    ok('fromEstimate: the same Cash estimate on an OH claim lead is cash-percent, not held', feOh.rule === 'cash-percent' && feOh.mode === 'cash' && feOh.kyHold !== true, JSON.stringify([feOh.rule, feOh.mode, feOh.kyHold]));

    // The builder + on-screen quote, for real: a cash-mode V2 estimate linked
    // to the KY claim lead.
    const prevLeads = W._leads;
    const c = { mode: 'cash', total: 12000 };
    const doc = Object.assign(savedDocFor(c, 'est_kyc'), { addr: KY, leadId: 'lead_kyc' });
    W._leads = [kyClaimLead];
    W._estimates = [JSON.parse(JSON.stringify(doc))];
    V2.rehydrateFromSaved('est_kyc');
    const st = V2.getState();
    const est = V2.effectiveEstimate();
    ok('V2 builder stamp: cash-mode estimate on a KY claim lead → $0 at signing', !!(est && est.depositPlan)
      && est.depositPlan.depositCents === 0 && cents(est.deposit) === 0, est && est.depositPlan && est.depositPlan.summary);
    const meta = { customer: { name: 'Kay Why', address: KY, leadId: 'lead_kyc' }, claim: st.claim,
      estimate: { number: 'EST-KYC', date: '2026-10-03', preparedBy: 'Joe' } };
    const rq = FIN.formatEstimate(est, 'retail-quote', meta);
    ok('on-screen Retail Quote: $0 deposit, "Nothing is due at signing"', cents(rq.deposit) === 0
      && /Nothing is due at signing/.test(stripTags(rq.html)), rq.deposit);
    // A plan stamped BEFORE the claim reached the lead (no hold) must not print.
    const stale = R.compute({ total: 12000, mode: 'cash', address: KY });
    const rqStale = FIN.formatEstimate(Object.assign({}, est, { depositPlan: stale, deposit: stale.depositCents / 100 }), 'retail-quote', meta);
    ok('on-screen Retail Quote: a stale non-KY stamp is replaced by the held plan', cents(rqStale.deposit) === 0, rqStale.deposit);
    const rqNoLead = FIN.formatEstimate(Object.assign({}, est, { depositPlan: stale, deposit: stale.depositCents / 100 }), 'retail-quote',
      Object.assign({}, meta, { customer: { name: 'Kay Why', address: KY } }));
    ok('…positive control: with no linked lead the builder\'s stamp is still printed as-is', cents(rqNoLead.deposit) === 600000, rqNoLead.deposit);
    W._leads = prevLeads;
  }

  // ══════════════════════════════════════════════════════════════════
  section('13. KENTUCKY — the lead reaches the classic builder, Job Templates and the Close Board (2026-10-03)');
  // ══════════════════════════════════════════════════════════════════
  // Same law as section 12: a KY lead with a claim on file is an insurance
  // job even when priced in cash mode; nothing may be due at signing.
  {
    const KY = '100 Kentucky Ave, Fort Thomas, KY 41075';
    const OHA = '1 Elm St, Cincinnati, OH 45202';
    const kyClaimLead = { id: 'lead_kyc2', firstName: 'Kay', lastName: 'Why', address: KY, claimNumber: 'CLM-88' };
    const ohClaimLead = { id: 'lead_ohc2', firstName: 'Oh', lastName: 'Io', address: OHA, claimNumber: 'CLM-89' };
    const prevLeads = W._leads, prevLinked = W._estLinkedLeadId;

    // K. the engine adapter forwards the lead
    const eng = ENGINE.calcDeposit(15000, 'cash', { lead: kyClaimLead });
    ok('engine calcDeposit forwards the lead: cash mode + KY claim lead → $0', eng.amount === 0 && !!eng.plan && eng.plan.kyHold === true, JSON.stringify(eng.plan && eng.plan.summary));
    ok('…OH claim lead unchanged (50%)', ENGINE.calcDeposit(15000, 'cash', { lead: ohClaimLead }).amount === 7500);

    // Classic builder (estimates.js): calcDeposit + the linked-lead lookup the review uses.
    load(APP, 'docs/pro/js/estimates.js');
    ok('classic estimates.js loaded (window.calcDeposit + global _estLinkedLead)', typeof W.calcDeposit === 'function' && typeof APP.sandbox._estLinkedLead === 'function');
    const ESTL = (typeof APP.sandbox._estLinkedLead === 'function') ? APP.sandbox._estLinkedLead : () => null;
    W._leads = [kyClaimLead, ohClaimLead];
    W._estLinkedLeadId = 'lead_kyc2';
    const linked = ESTL();
    ok('classic: the linked lead is found by window._estLinkedLeadId', !!linked && linked.id === 'lead_kyc2');
    const cl = W.calcDeposit(15000, 'cash', null, null, linked);
    ok('classic calcDeposit: cash mode on a KY claim lead → $0 at signing', cl.amount === 0 && cl.remainder === 15000, JSON.stringify(cl.plan && cl.plan.summary));
    W._estLinkedLeadId = 'lead_ohc2';
    ok('classic calcDeposit: OH claim lead → 50% unchanged', W.calcDeposit(15000, 'cash', null, null, ESTL()).amount === 7500);
    W._estLinkedLeadId = null;
    ok('classic calcDeposit: no linked lead → 50% unchanged', W.calcDeposit(15000, 'cash', null, null, ESTL()).amount === 7500);
    const estSrc = read('docs/pro/js/estimates.js');
    ok('classic review passes the linked lead to calcDeposit', /calcDeposit\(grandTotal, d\.mode, d\.depositPctOverride, insuranceFields, _estLinkedLead\(\)\)/.test(estSrc));

    // Job Templates: depositStamp via buildEstimatePayload, lead by meta.leadId.
    const jtKy = JT.buildEstimatePayload({ totals: { total: 15000, mode: 'cash', lines: [] }, measurements: {} },
      { owner: 'Kay Why', addr: KY, leadId: 'lead_kyc2' });
    ok('Job Templates: cash template on a KY claim lead → deposit $0, held plan', Number(jtKy.deposit) === 0
      && !!jtKy.depositPlan && jtKy.depositPlan.rule === 'insurance-ky', JSON.stringify(jtKy.depositPlan && jtKy.depositPlan.summary));
    const jtOh = JT.buildEstimatePayload({ totals: { total: 15000, mode: 'cash', lines: [] }, measurements: {} },
      { owner: 'Oh Io', addr: OHA, leadId: 'lead_ohc2' });
    ok('Job Templates: OH claim lead → 50% unchanged', Number(jtOh.deposit) === 7500, jtOh.deposit);
    W._leads = prevLeads; W._estLinkedLeadId = prevLinked;

    // Close Board: a deal with a claim NUMBER but no carrier. Its mode was
    // 'cash' (insuranceClaim follows the carrier) while the KY notices printed.
    function cbPage(leadData) {
      const raw = read('docs/pro/js/close-board.js').replace(/\bimport\(/g, '__testImport(');
      const mk = () => ({ _h: '', get innerHTML() { return this._h; }, set innerHTML(v) { this._h = String(v); },
        style: {}, dataset: {}, querySelector: () => null, querySelectorAll: () => [],
        addEventListener() {}, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} } });
      const store = {};
      const sb = {
        console: { log() {}, info() {}, warn() {}, error() {} }, JSON, Math, Date, Number, String, Array, Object, RegExp,
        Boolean, Error, Promise, Set, Map, isNaN, parseFloat, parseInt, encodeURIComponent, Intl,
        setTimeout: () => 0, clearTimeout: () => {},
        localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
        document: { getElementById: () => mk(), createElement: mk, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
        navigator: {},
        __testImport: async () => ({ doc: () => ({}), collection: () => ({}), where: () => ({}), query: () => ({}),
          setDoc: () => Promise.resolve(), deleteDoc: () => Promise.resolve(), getDocs: () => Promise.resolve({ empty: true, size: 0, forEach() {} }) }),
      };
      sb.window = sb; sb.addEventListener = () => {}; sb.showToast = () => {}; sb.open = () => null;
      sb._db = null; sb._user = { uid: 'u1' }; sb._userClaims = { companyId: 'c1' };
      sb._companyProfile = { brand: { contact: { mailingAddress: '123 Main St, Goshen, OH 45122', email: 'x@nbd.test' } } };
      sb.getLineItems = () => [];
      vm.createContext(sb);
      vm.runInContext(read('docs/pro/js/deposit-rule.js'), sb, { filename: 'deposit-rule.js' });
      vm.runInContext(read('docs/pro/js/ky-insurance-law.js'), sb, { filename: 'ky-insurance-law.js' });
      vm.runInContext(raw, sb, { filename: 'close-board.js' });
      const deal = sb.CloseBoard.createFromEstimate({ prices: { good: 15000, better: 15000, best: 15000 } }, leadData);
      return sb.CloseBoard.generatePageHTML(deal) || '';
    }
    const kyHtml = cbPage({ id: 'lead_kyc2', firstName: 'Kay', lastName: 'Why', address: KY, claimNumber: 'CLM-88' });
    ok('precondition: the KY claim deal page prints the KRS 367.624 notices', /NOTICE OF CANCELLATION/.test(kyHtml));
    ok('Close Board: KY deal with a claim number (no carrier) → "Due at signing: $0" on every tier',
      (kyHtml.match(/class="tier-deposit">Due at signing: <strong>\$0<\/strong>/g) || []).length >= 3
        && !/Due at signing: <strong>\$7,500/.test(kyHtml) && !/50% deposit/.test(kyHtml),
      (kyHtml.match(/class="tier-deposit">[^<]*<strong>[^<]*/g) || []).join(' | '));
    const ohHtml = cbPage({ id: 'lead_ohc2', firstName: 'Oh', lastName: 'Io', address: OHA, claimNumber: 'CLM-89' });
    ok('…positive control: OH deal with a claim number → 50%, not held', /class="tier-deposit">[^<]*<strong>\$7,500<\/strong>/.test(ohHtml),
      (ohHtml.match(/class="tier-deposit">[^<]*<strong>[^<]*/g) || []).join(' | '));
  }

  // ══════════════════════════════════════════════════════════════════
  section('14. OVER $25,000 WITH NO CLEAR STATE — no payment terms on any paper (Joe, 2026-12-31)');
  // ══════════════════════════════════════════════════════════════════
  // The deposit was 50% with, at most, a note to the rep: over Ohio's 10% (ORC
  // 4722.04) if the job is in Ohio. No stand-in 10%: nothing until the address is right.
  {
    const OHA = '1 Elm St, Dayton, OH 45402', KYA = '1 Elm St, Florence, KY 41042', SAYS = 'Payment terms will be added once we confirm the property address.';
    const money = /\$15,000|50%|10%|due before work begins|due at signing|on completion/i;
    const LEADS = [{ address: '1 Elm St' }, { address: OHA, state: 'KY' }, { address: OHA, state: 'Kentucky' }, { address: '1 Elm St, Dayton, OH 41042' }, { address: '1 Elm St, Florence, KY 45402' },
      { address: KYA, state: 'OH' }, { address: OHA, state: 'IN' }, { address: '1 Elm St', state: 'KY', zip: '45402' }, { address: OHA }, { address: OHA, state: 'Ohio' }, { address: KYA, state: 'KY' }, { address: '1 Elm St', zip: '45402' }, { address: '1 Elm St, Austin, TX 78701' }];
    const planOf = (lead, total, o) => R.fromEstimate(Object.assign({ grandTotal: total || 30000, mode: 'cash', addr: lead.address }, o), { lead });
    const holds = (p) => p.rule === 'address-hold' && p.addressHold === true && p.depositCents === 0 && p.rows.length === 0 && p.summary === SAYS && p.terms === SAYS;
    ok('no state, or Ohio beside another state: held. A clear one is not', LEADS.map((l) => holds(planOf(l))).join() === 'true,true,true,true,true,true,true,true,false,false,false,false,false', LEADS.map((l) => planOf(l).rule).join());
    const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
    ok('Quick Quote holds exactly the same jobs', LEADS.every((l) => (QQ.buildModel({ lines: [{ text: 'Roof', price: '30000' }], lead: l }).terms.kind === 'unclear') === holds(planOf(l))));
    ok('$25,000.00 is as before; a cent more is held', planOf(LEADS[0], 25000).depositCents === 1250000 && holds(planOf(LEADS[0], 25000.01)));
    ok('a typed deposit does not bring terms back, and is kept for when the address is right', holds(planOf(LEADS[0], 30000, { depositPctOverride: 5 })) && planOf({ address: KYA }, 30000, { depositPlan: R.toStored(planOf(LEADS[0], 30000, { depositPctOverride: 5 })) }).depositCents === 150000);
    ok('a country or stray punctuation after the address changes nothing', [', USA', ', U.S.A.', ', US', ', U.S.', ', United States', ', United States of America', ', America', ',', ';', '!', '..', ', USA,', ', U.S.A.;', ' (USA)', ', United States of America,'].every((end) => {
      const plan = (address, lead) => R.fromEstimate({ mode: 'cash', grandTotal: 30000 }, { address: address + end, lead: lead || {} });
      return plan('1 Elm St, Florence, Ohio 41042').addressHold === true && plan('1 Elm St, Florence, Ohio', { zip: '41042' }).addressHold === true
        && plan('1 Elm St, Dayton, Ohio 45402').depositCents === 300000 && plan('1 Elm St, Florence, Kentucky 41042').depositCents === 1500000
        && plan('1 Elm St, Florence, Kentucky', { zip: '45202', claimNumber: 'CLM-1' }).depositCents === 0 && plan('1 Elm St, Florence, Kentucky', { zip: '45202', claimNumber: 'CLM-1' }).kyHold === true;
    }));
    ok('the rep is told what to fix', /has no state/.test(planOf(LEADS[0]).repNote) && /don’t agree on the state/.test(planOf(LEADS[1]).repNote) && !/ORC|10%/.test(planOf(LEADS[1]).repNote));
    ok('a job that may be Kentucky insurance keeps "Nothing is due at signing"', LEADS.slice(0, 2).every((l) => /^Nothing is due at signing\./.test(planOf(Object.assign({ claimNumber: 'CLM-1' }, l)).summary)));
    ok('…and nothing is signed on it: the plan says why, in both twins', [R, require(path.join(ROOT, 'functions/deposit-rule.js'))].every((X) => LEADS.every((l, i) => {
      const p = X.fromEstimate({ grandTotal: 30000, mode: 'insurance', addr: l.address }, { lead: l }), clear = i > 7;
      return !!p.signHold === !clear && (clear || p.repNote.indexOf(p.signHold) === 0) && (!p.kyHold || (p.rule === 'insurance-ky' && p.depositCents === 0 && p.rows.length === 3));
    })));
    ok('…at $25,000.00 it is as before', !R.fromEstimate({ grandTotal: 25000, mode: 'insurance', addr: '1 Elm St' }, { lead: LEADS[0] }).signHold);
    ok('Ohio beside Indiana on an insurance job is held', holds(planOf({ address: OHA, state: 'IN' }, 30000, { mode: 'insurance' })));
    ok('a caller that passes no location at all is as before', R.compute({ total: 30000, mode: 'cash' }).depositCents === 1500000);
    const stored = R.toStored(planOf(LEADS[0]));
    const { safeDepositPlan: sdp, noTermsReason } = require(path.join(ROOT, 'functions/deposit-plan-view.js'));

    // Papers a homeowner reads.
    const seen = await renderEstimateView({ id: 'e', number: 'E', name: 'Roof', grandTotal: 30000, subtotal: 30000, tax: 0, depositPlan: sdp({ grandTotal: 30000, depositPlan: stored }), rows: [] });
    ok('customer page: the sentence and no amount', stripTags(seen).includes(SAYS) && !money.test(stripTags(seen).split('Payment terms').slice(1).join('')), stripTags(seen).slice(-300));
    const card = stripTags(portalBlock({ depositPlan: sdp({ grandTotal: 30000, depositPlan: stored }) }));
    ok('portal card: the same', card.includes(SAYS) && !money.test(card), card);
    const deal = closeBoardPage(30000, 'cash', 0, { address: '1 Elm St' });
    const dealLines = (deal.match(/<div class="tier-deposit">[^\n]*?<\/div>/g) || []).map(stripTags);
    ok('deal page: every package says it, none asks for money', dealLines.length >= 3 && dealLines.every((l) => l === 'Payment terms: Added once we confirm the property address'), dealLines.join(' | '));
    ok('…positive control: a clear Ohio address asks 10%', /<strong>\$3,000<\/strong>/.test(closeBoardPage(30000, 'cash', 0, { address: OHA })));
    const big = (addr) => Object.assign(savedDocFor({ mode: 'cash', total: 30000 }, 'est_nostate'), { addr });
    const prev = [W._leads, W._estimates];
    W._leads = [{ id: 'lead_est_nostate', firstName: 'No', lastName: 'State', address: '1 Elm St' }];
    W._estimates = [JSON.parse(JSON.stringify(big('1 Elm St')))];
    V2.rehydrateFromSaved('est_nostate');
    const est = V2.effectiveEstimate();
    const rq = FIN.formatEstimate(est, 'retail-quote', { customer: { name: 'No State', address: '1 Elm St', leadId: 'lead_est_nostate' }, estimate: { number: 'E', date: '2026-12-31', preparedBy: 'Joe' } });
    ok('Build Estimate: the quote prints the total and the sentence, with no payment rows', holds(est.depositPlan) && quoteRows(rq.html).length === 0 && /PROJECT TOTAL/.test(rq.html) && stripTags(rq.html).includes(SAYS) && !/50% deposit|\$15,000/.test(stripTags(rq.html)), est.depositPlan && est.depositPlan.rule);
    const jt = JT.buildEstimatePayload({ totals: { total: 30000, mode: 'cash', lines: [] }, measurements: {} }, { owner: 'No State', addr: '1 Elm St' });
    ok('Job Templates: the saved estimate is held', jt.depositPlan.rule === 'address-hold' && Number(jt.deposit) === 0);

    // Papers a homeowner signs.
    const L0 = { address: '1 Elm St', zip: '', state: '' };
    for (const type of ['contract', 'payment_agreement']) {
      const said = []; const was = DOCS.sandbox.showToast;
      DOCS.sandbox.showToast = DOCS.win.showToast = (m) => said.push(String(m));
      const r = await preflight(type, big('1 Elm St'), L0);
      DOCS.sandbox.showToast = DOCS.win.showToast = was;
      ok(type + ': not made, and the rep is told why', r.data === null && r.stayedOpen === true && said.some((x) => /no payment terms print/.test(x)), said.join(' | '));
    }
    for (const [why, est] of [['insurance', Object.assign(big('1 Elm St'), { mode: 'insurance' })], ['insurance, only a package over', Object.assign(big('1 Elm St'), { mode: 'insurance', total: 20000, grandTotal: 20000, prices: { good: 20000, best: 30000 } })]]) for (const type of ['contract', 'work_authorization']) {
      const said = []; const was = DOCS.sandbox.showToast;
      DOCS.sandbox.showToast = DOCS.win.showToast = (m) => said.push(String(m));
      const r = await preflight(type, est, L0, ({ st }) => { if (type === 'work_authorization') st.values.authorizedBy = 'Pat Sample'; });
      DOCS.sandbox.showToast = DOCS.win.showToast = was;
      ok(why + ', ' + type + ': not made either', r.data === null && r.stayedOpen === true && said.some((x) => /nothing can be signed yet/.test(x)), said.join(' | '));
    }
    for (const type of ['proposal', 'proposal_options']) for (const addr of ['1 Elm St', '1 Elm St, Florence, KY 45202']) {
      const co = DOCS.win._companyProfile; DOCS.sandbox._companyProfile = DOCS.win._companyProfile = { brand: { contact: { mailingAddress: '123 Main St, Goshen, OH 45122' } } };
      const said = []; const was = DOCS.sandbox.showToast; DOCS.sandbox.showToast = DOCS.win.showToast = (m) => said.push(String(m));
      const r = await preflight(type, Object.assign(big(addr), { mode: 'insurance' }), { address: addr, zip: '', state: '' });
      DOCS.sandbox.showToast = DOCS.win.showToast = was;
      DOCS.sandbox._companyProfile = DOCS.win._companyProfile = co;
      ok('insurance, ' + type + ', ' + addr + ': made, with nothing to sign on it', !!r.data && r.data.signLater === R.SIGN_LATER, [r.data, said]);
    }
    ok('…fix the address on the form and it is made, at Ohio\'s 10%', await (async () => {
      const r = await preflight('contract', big('1 Elm St'), L0, ({ st }) => { st.values.address = OHA; });
      return !!r.data && r.data.depositPlan.depositCents === 300000 && /\$3,000/.test(r.html);
    })());
    const lead1 = { address: '1 Elm St' };
    ok('e-sign: refused, also for an estimate saved with the old 50%', /no payment terms print/.test(noTermsReason({ grandTotal: 30000, mode: 'cash', addr: '1 Elm St', depositPlan: { rule: 'cash-percent' } }, lead1, 3000000)) &&
      noTermsReason({ grandTotal: 30000, mode: 'cash', addr: OHA }, { address: OHA }, 3000000) === '' && noTermsReason({ grandTotal: 9000, mode: 'cash', addr: '1 Elm St' }, lead1, 900000) === '');
    ok('e-sign: address fixed but the estimate not saved again: refused, and it says so', /save it again/.test(noTermsReason({ grandTotal: 30000, mode: 'cash', addr: OHA, depositPlan: stored }, { address: OHA }, 3000000)));

    // Invoices.
    let cap = null;
    const invEst = Object.assign(big('1 Elm St'), { leadId: 'lead_est_nostate' });
    Object.assign(W, { _db: {}, doc: () => ({}), collection: () => ({}), getDoc: async () => ({ exists: () => true, id: 'est_nostate', data: () => JSON.parse(JSON.stringify(invEst)) }),
      addDoc: async (_c, data) => { cap = data; return { id: 'inv_ns' }; }, getDocs: async () => ({ empty: true, size: 0, forEach() {}, docs: [] }), query: () => ({}), where: () => ({}) });
    let err = null;
    try { await IP.createInvoiceFromEstimate('est_nostate'); } catch (e) { err = e; }
    ok('invoice: a draft that bills nothing, with no "Net 7"', !err && !!cap && Number(cap.depositAmount) === 0 && cap.awaitingCarrierNumbers === true && cap.awaitingAddress === true && cap.terms === SAYS && R.chargeDueNow(cap).chargeCents === 0, (err && err.message) || (cap && cap.terms));
    ok('…it cannot be sent, and the reason is the address', !!cap && /has no state/.test(IP.sendHeldReason(cap)) && /Create Invoice again/.test(IP.sendHeldReason(cap)));
    [W._leads, W._estimates] = prev;
    const IC = require(path.join(ROOT, 'functions/invoice-charge.js'));
    const bal = IC.portalBalanceCard(cap || {}, 'https://pay.example.test/x', null);
    ok('the portal shows nothing due and no pay link, for the address', bal.amountCents === 0 && bal.stripePaymentLink === null && bal.kind === 'awaiting' && bal.address === true, JSON.stringify(bal));
    // The customer page's own lines for each, run from portal.js.
    const from = PORTAL_SRC.indexOf('const steps = scheduled'), to = PORTAL_SRC.indexOf('\n          ];', from) + 13;
    const linesFor = (card) => vm.runInNewContext(PORTAL_SRC.slice(from, to) + '\nsteps.join(" ")', { bal: card, scheduled: false, held: false, next: '', esc });
    const ins = IC.portalBalanceCard({ total: 30000, balanceDue: 30000, awaitingCarrierNumbers: true }, '', null);
    ok('…and says so in words, while an insurance invoice keeps its own', linesFor(bal) === 'We are confirming your property address. Your payment terms will be added once we do.' && /carrier/.test(linesFor(ins)) && !/address/.test(linesFor(ins)), linesFor(bal) + ' | ' + linesFor(ins));
    const DDL = require(path.join(ROOT, 'functions/deposit-draft-logic.js'));
    const dd = DDL.decideDepositDraft({ leadId: 'L1', event: 'deal_accepted', sourceId: 'd', estimateId: 'E1', nowMs: 1, lead: { userId: 'u1', companyId: 'u1', stage: 'contract_signed', address: '1 Elm St' },
      est: { leadId: 'L1', userId: 'u1', mode: 'cash', addr: '1 Elm St', grandTotal: 30000, subtotal: 30000, tax: 0, taxRate: 0, rows: [{ desc: 'Roof', total: 30000, retailTotal: 30000, quantity: 1, unit: 'EA' }] } });
    ok('no deposit invoice is drafted on signing', dd.action === 'skip' && dd.reason === 'address_not_clear', dd.reason);
    const RTB = require(path.join(ROOT, 'docs/pro/js/ready-to-build.js'));
    const row = RTB.evaluate({ stage: 'contract_signed', jobValue: 30000, address: '1 Elm St' }, { estimates: [], collectedCents: 0, orders: [], nowMs: 1 }).rows.filter((x) => x.key === 'deposit')[0];
    ok('Ready to build asks for the address, never "None due"', row.state === 'todo' && /address/.test(row.hint), JSON.stringify(row));
  }

  console.log('\n──────────────────────────────────────────────────');
  console.log(passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILURES: ' + fails.length); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error('deposit-rule test crashed:', e && (e.stack || e.message)); process.exit(1); });
