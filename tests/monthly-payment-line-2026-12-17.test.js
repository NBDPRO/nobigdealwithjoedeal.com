#!/usr/bin/env node
/**
 * tests/monthly-payment-line-2026-12-17.test.js
 *
 * Summit #18 (Joe, 2026-12-17): an "as low as $X a month" line on quotes for the
 * company's own finance partner, OFF by default.
 *
 *   A. pure helpers (estimate-scope-standard.js monthlyLine / monthlyNote):
 *      off by default, on + partner + APR + total prints the line and the
 *      lender-sets-the-terms note, no partner / no total / no APR prints nothing,
 *      the company's partner is named (never Acorn for another company), and no
 *      banned promise ("0%", "no catch", "interest-free", "guaranteed",
 *      "pre-approved") can print
 *   B. the on-screen quote (estimate-finalization.js): package cards and a
 *      single-price quote, off is byte-identical to a profile without the field
 *   C. the server PDF payload (estimate-v2-ui.js) and estimate.hbs
 *   D. Settings: the switch is unticked in the page, the lazy settings file
 *      writes true / clears / writes nothing, and the save hands it over
 *
 * Run: node tests/monthly-payment-line-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const { parseTags } = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + String(detail).slice(0, 400) : '')); failed++; }
}
function section(t) { console.log('\n' + t); }
const text = (h) => String(h || '').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
// Never printed: a 0% / no-cost promise, a guarantee, a pre-approval. "0%" is matched as a rate on its own,
// so a real "10% APR" is not mistaken for it.
const BANNED = /(^|[^0-9.])0(\.0+)?%|no catch|interest[- ]free|no interest|guarantee|pre-?approved/i;

const S = require(path.join(ROOT, 'docs/pro/js/estimate-scope-standard.js'));

// NBD's defaults straight from company-profile.js (Acorn, every tier apr 0 = "rate set by the lender").
function nbdDefaults() {
  const win = { addEventListener() {}, dispatchEvent() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: { addEventListener() {}, getElementById: () => null }, CustomEvent: function () {} }));
  try { vm.runInContext(read('docs/pro/js/company-profile.js'), ctx); } catch (e) { /* defaults are set before anything else runs */ }
  return win.NBD_COMPANY_PROFILE_DEFAULTS;
}
const NBD = nbdDefaults();
const APR = [{ months: 60, apr: 9.99 }];
const onAcorn = { financingTiers: APR, showMonthlyPaymentLine: true, financePartner: 'Acorn Finance' };
const onOther = { financingTiers: APR, showMonthlyPaymentLine: true, financePartner: 'Example Lending Co' };

section('A. helpers: off by default, lender sets the terms');
{
  ok('NBD defaults loaded (gate)', NBD && NBD.financePartner === 'Acorn Finance' && Array.isArray(NBD.financingTiers));
  ok('NBD defaults carry no switch (off by default)', NBD && !('showMonthlyPaymentLine' in NBD));
  ok('off by default: NBD defaults print nothing', S.monthlyLine(NBD, 18250) === '' && S.monthlyNote(NBD) === '');
  ok('off by default: a real APR alone prints nothing', S.monthlyLine({ financingTiers: APR, financePartner: 'Acorn Finance' }, 18250) === '' && S.monthlyNote({ financingTiers: APR, financePartner: 'Acorn Finance' }) === '');
  ok('switch must be exactly true ("true", 1 do not turn it on)', ['true', 1, 'yes'].every((v) => S.monthlyLine(Object.assign({}, onAcorn, { showMonthlyPaymentLine: v }), 18250) === ''));
  ok('on + NBD\'s Acorn tiers (apr 0): nothing, no APR or term is made up', S.monthlyLine(Object.assign({}, NBD, { showMonthlyPaymentLine: true }), 18250) === '' && S.monthlyNote(Object.assign({}, NBD, { showMonthlyPaymentLine: true })) === '');
  const line = S.monthlyLine(onAcorn, 18250);
  ok('on + partner + APR + total: the line', line === 'As low as $387.67 a month for 60 months at 9.99% APR', line);
  ok('the line is the existing amortization (financeLine), not new math', line === S.financeLine(onAcorn, 18250));
  const note = S.monthlyNote(onAcorn);
  ok('the note says illustrative and that the lender sets rate, term and payment', /illustrative estimate only/i.test(note) && /rate, term and monthly payment are set by the lender/.test(note) && /subject to credit approval/.test(note) && /Not an offer of credit\.$/.test(note), note);
  ok('the note names the partner', /through Acorn Finance:/.test(note), note);
  ok('no partner: nothing', ['', '   ', null, undefined, 42].every((p) => S.monthlyLine(Object.assign({}, onAcorn, { financePartner: p }), 18250) === '' && S.monthlyNote(Object.assign({}, onAcorn, { financePartner: p })) === ''));
  ok('total 0 / missing / junk: nothing', [0, null, undefined, '', 'abc', -500].every((t) => S.monthlyLine(onAcorn, t) === ''));
  ok('another company: its own partner, never Acorn', /Example Lending Co/.test(S.monthlyNote(onOther)) && !/Acorn/.test(S.monthlyNote(onOther) + S.monthlyLine(onOther, 18250)));
  ok('partner name is trimmed', /through Example Lending Co:/.test(S.monthlyNote(Object.assign({}, onOther, { financePartner: '  Example Lending Co  ' }))));
  const all = [];
  [[9.99, 60], [10, 120], [20, 12], [30, 36], [0.01, 1], [39.99, 360]].forEach(([apr, months]) => {
    const p = { financingTiers: [{ months, apr }], showMonthlyPaymentLine: true, financePartner: 'Acorn Finance' };
    [500, 2000, 18250, 99999.99].forEach((t) => all.push(S.monthlyLine(p, t)));
    all.push(S.monthlyNote(p));
  });
  ok('never "0%", "no catch", "interest-free", "guaranteed" or "pre-approved" (any APR, any total)', all.every((s) => s && !BANNED.test(s)), all.find((s) => BANNED.test(s)));
  ok('a 0.001% APR (would print as 0%) is refused', S.monthlyLine({ financingTiers: [{ months: 60, apr: 0.001 }], showMonthlyPaymentLine: true, financePartner: 'Acorn Finance' }, 18250) === '');
  ok('no banned customer words (inspection, assessment)', !/inspection|assessment/i.test(all.join(' ')));
}

// estimate-finalization.js in a vm, with the profile _legal() would return.
function loadFin(profile) {
  const win = { NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => profile, _brand: () => ({}), _isNbdBrandProfile: () => true };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
  ['estimate-scope-standard.js', 'estimate-finalization.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), ctx));
  return ctx.window.EstimateFinalization;
}
const est = { lines: [{ name: 'Tear-off', category: 'tearoff', qty: 1, unit: 'SQ', matCost: 0, labCost: 100 }], total: 18250 };
const fmT = { customer: { name: 'Pat Homeowner', address: '1 Main St' }, measurements: { rawSqft: 2850 }, estimate: { number: 'T-1', date: '2026-12-09' },
  tiers: { good: { total: 15000 }, better: { total: 18250 }, best: { total: 22000 } } };
const fm1 = Object.assign({}, fmT, { tiers: null });
const ren = (h) => typeof h === 'string' && h.length > 500 && /Pat Homeowner/.test(h);

section('B. on-screen quote');
{
  const base = { financingTiers: APR, financePartner: 'Acorn Finance' };
  const offT = loadFin(base).formatRetailQuote(est, fmT).html;
  const offT2 = loadFin(Object.assign({}, base, { showMonthlyPaymentLine: false })).formatRetailQuote(est, fmT).html;
  ok('package quote renders (gate)', ren(offT));
  ok('off: package cards print no payment and no note', !/As low as|Not an offer of credit|illustrative/i.test(text(offT)));
  ok('off (false) is byte-identical to the field absent', offT === offT2);
  const onT = loadFin(Object.assign({}, base, { showMonthlyPaymentLine: true })).formatRetailQuote(est, fmT).html;
  ok('on: every package card shows its own line, the note prints once', (text(onT).match(/As low as/g) || []).length === 3 && (text(onT).match(/Not an offer of credit/g) || []).length === 1 && /set by the lender/.test(text(onT)));
  ok('on: the package quote prints no second line under PROJECT TOTAL', !/class="total-pay"/.test(onT));

  const off1 = loadFin(base).formatSingleQuote(est, fm1).html;
  const off1b = loadFin(Object.assign({}, base, { showMonthlyPaymentLine: false })).formatSingleQuote(est, fm1).html;
  ok('single-price quote renders (gate)', ren(off1) && /PROJECT TOTAL/.test(off1));
  ok('off: single-price quote prints no payment and is byte-identical to the field absent', !/As low as|Not an offer of credit/.test(text(off1)) && off1 === off1b);
  const on1 = loadFin(Object.assign({}, base, { showMonthlyPaymentLine: true })).formatSingleQuote(est, fm1).html;
  const t1 = text(on1);
  ok('on: single-price quote shows the line under PROJECT TOTAL, with the note', /PROJECT TOTAL[\s\S]*As low as \$387\.67 a month for 60 months at 9\.99% APR Monthly payment shown is an illustrative estimate only\. Financing is through Acorn Finance/.test(t1), t1.slice(t1.indexOf('PROJECT TOTAL'), t1.indexOf('PROJECT TOTAL') + 400));
  ok('on: no inline style attribute on the new line (classes only)', /<p class="total-pay">/.test(on1) && /<p class="total-pay-note">/.test(on1));
  const noPartner = loadFin({ financingTiers: APR, financePartner: '', showMonthlyPaymentLine: true }).formatSingleQuote(est, fm1).html;
  ok('on + no partner: nothing', !/As low as|Not an offer of credit/.test(text(noPartner)));
  const zero = loadFin(Object.assign({}, base, { showMonthlyPaymentLine: true })).formatSingleQuote(Object.assign({}, est, { total: 0 }), fm1).html;
  ok('on + total 0: nothing', !/As low as|Not an offer of credit/.test(text(zero)));
  const other = loadFin({ financingTiers: APR, financePartner: 'Example Lending Co', showMonthlyPaymentLine: true }).formatSingleQuote(est, fm1).html;
  ok('another company: its partner, not Acorn', /Financing is through Example Lending Co/.test(text(other)) && !/Acorn/.test(text(other)));
  ok('the switch on: nothing banned anywhere on the quote', !BANNED.test(text(onT)) && !BANNED.test(t1), (text(onT) + t1).match(BANNED));
  const fin = loadFin(Object.assign({}, base, { showMonthlyPaymentLine: true }));
  // Joe, 2026-12-29 ("Keep it off"): never on an insurance quote, a Kentucky claim priced in Cash included.
  const ins = Object.assign({}, est, { mode: 'insurance' });
  const KY_EST = Object.assign({}, est, { mode: 'cash', depositPlan: { rule: 'insurance-ky', kyHold: true, totalCents: 1825000 } });
  const fin0 = () => loadFin(Object.assign({}, base, { showMonthlyPaymentLine: true }));
  const insT = fin0().formatRetailQuote(ins, fmT).html, ins1 = fin0().formatSingleQuote(ins, fm1).html;
  ok('on, insurance: no line and no note, on either quote', ren(insT) && ren(ins1) && !/As low as|Not an offer of credit/.test(text(insT) + text(ins1)));
  ok('on, a claim held for Kentucky but priced in Cash: nothing', fin0().financeFor(18250, KY_EST, fm1) === '');
  ok('on, cash: still there when the estimate says so', fin0().financeFor(18250, Object.assign({}, est, { mode: 'cash' }), fm1) !== '');
  ok('financeFor / financeNote follow the switch', fin.financeFor(18250) === S.monthlyLine(onAcorn, 18250) && fin.financeNote() === S.monthlyNote(onAcorn)
    && loadFin(base).financeFor(18250) === '' && loadFin(base).financeNote() === '');
}

section('C. server PDF payload + estimate.hbs');
{
  const SRC = read('docs/pro/js/estimate-v2-ui.js');
  const win = {}; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  vm.runInNewContext(SRC, {
    window: win, console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  }, { filename: 'estimate-v2-ui.js' });
  const T = win.EstimateV2UI._test;
  const e = { method: 'line-item', tier: 'better', mode: 'retail', lines: [], subtotal: 18250, tax: 0, total: 18250, priceMode: 'line-item', internal: {} };
  const m1 = { customer: { name: 'Jane', address: '1 Main St' }, estimate: { date: '2026-12-17', number: 'EST-1' } };
  const mT = Object.assign({}, m1, { tiers: { good: { total: 15000 }, better: { total: 16500 }, best: { total: 18500 } } });
  win.EstimateFinalization = loadFin({ financingTiers: APR, financePartner: 'Acorn Finance' });
  const offS = T.buildEstimatePayload('single-quote', e, m1), offT = T.buildEstimatePayload('retail-quote', e, mT);
  ok('off: no total line, no card lines, no note', offS.totalPayLine === null && offS.financeNote === null && offT.totalPayLine === null && offT.tierList.every((t) => t.payLine === null) && offT.financeNote === null);
  win.EstimateFinalization = loadFin(onAcorn);
  const onS = T.buildEstimatePayload('single-quote', e, m1), onT = T.buildEstimatePayload('retail-quote', e, mT);
  ok('on, single price: the line under the total and the note', onS.totalPayLine === S.monthlyLine(onAcorn, 18250) && onS.financeNote === S.monthlyNote(onAcorn), JSON.stringify([onS.totalPayLine, onS.financeNote]));
  ok('on, packages: each card its own line, no total line, the note once', onT.totalPayLine === null && onT.tierList.every((t) => /^As low as /.test(t.payLine)) && onT.financeNote === S.monthlyNote(onAcorn));
  const eI = Object.assign({}, e, { mode: 'insurance' });
  const iS = T.buildEstimatePayload('single-quote', eI, m1), iT = T.buildEstimatePayload('retail-quote', eI, mT);
  ok('on, insurance: nothing in the payload', iS.totalPayLine === null && iS.financeNote === null && iT.financeNote === null && (iT.tierList || []).every((t) => !t.payLine), JSON.stringify([iS.totalPayLine, iT.financeNote]));
  win.EstimateFinalization = loadFin(Object.assign({}, onAcorn, { financePartner: '' }));
  const np = T.buildEstimatePayload('single-quote', e, m1);
  ok('on + no partner: nothing in the payload', np.totalPayLine === null && np.financeNote === null);
  win.EstimateFinalization = loadFin(onAcorn);
  const z = T.buildEstimatePayload('single-quote', Object.assign({}, e, { total: 0, subtotal: 0 }), m1);
  ok('on + total 0: nothing in the payload', z.totalPayLine === null && z.financeNote === null);
  // A template wording scan (no Handlebars here without functions/ deps): the Project Total block prints the line and
  // the note behind {{#if totalPayLine}}, escaped (double braces).
  const hbs = read('functions/print/templates/estimate.hbs');
  const totalBlock = hbs.slice(hbs.indexOf('5. HEADLINE TOTAL'), hbs.indexOf('5b. WHAT IS'));
  ok('estimate.hbs prints totalPayLine and the note in the Project Total block, gated and escaped',
    /\{\{#if totalPayLine\}\}\s*<div class="total-validity">\{\{totalPayLine\}\}<\/div>\s*\{\{#if financeNote\}\}<div class="total-validity">\{\{financeNote\}\}<\/div>\{\{\/if\}\}\s*\{\{\/if\}\}/.test(totalBlock), totalBlock);
}

section('D. Settings switch');
{
  // The switch is built by the lazy settings file, not written in dashboard.html (the page is at its boot budget).
  const page = parseTags(read('docs/pro/dashboard.html'));
  ok('dashboard.html carries no markup for the switch (the settings file builds it)', !page.byId('cp_showMonthlyPaymentLine'));
  const badgeTag = page.byId('cp_tier2_badge');
  let panel = badgeTag; while (panel && !(panel.tag === 'div' && panel.classes.includes('panel'))) panel = panel.parent;
  const panelTitle = panel && panel.$('.panel-title');
  ok('the tier 2 row it is built after sits in the Financing panel, beside the partner name', !!panelTitle && panelTitle.text.trim() === 'Financing' && !!panel.$('#cp_financePartner'));
  {
    // A tiny fake DOM: the Financing block holds the tier 2 row, whose last field holds the badge box.
    const mk = (tag) => ({ tag, children: [], parentNode: null, className: '', id: '', type: '', checked: false, textContent: '',
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      insertBefore(c, ref) { c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; },
      get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.children.indexOf(this); return p.children[i + 1] || null; } });
    const block = mk('div'), row = block.appendChild(mk('div')), field = row.appendChild(mk('div')), badge = field.appendChild(mk('input'));
    badge.id = 'cp_tier2_badge';
    const after = block.appendChild(mk('div'));
    const find = (n, id) => { if (n.id === id) return n; for (const c of n.children || []) { const f = find(c, id); if (f) return f; } return null; };
    const fdoc = { getElementById: (id) => find(block, id), addEventListener() {},
      createElement: (t) => mk(t), createTextNode: (t) => ({ tag: '#text', textContent: t }) };
    const fwin = { _companyProfile: {}, _companyProfileLoaded: false, addEventListener() {} }; fwin.window = fwin;
    vm.runInNewContext(read('docs/pro/js/estimate-scope-settings.js'), { window: fwin, document: fdoc, console: { log() {}, warn() {}, error() {} } });
    const built = find(block, 'cp_showMonthlyPaymentLine');
    ok('the settings file builds the switch as an unticked checkbox', !!built && built.tag === 'input' && built.type === 'checkbox' && built.checked === false && built.className === 'ac-orange');
    const wrap = built && built.parentNode && built.parentNode.parentNode;
    ok('it goes right after the tier 2 row, before what followed it', !!wrap && wrap.className === 'sf' && block.children.indexOf(wrap) === block.children.indexOf(row) + 1 && block.children.indexOf(after) === block.children.indexOf(wrap) + 1);
    fwin._estimateScopeEnsureMonthlyBox(); fwin._estimateScopeFill({ showMonthlyPaymentLine: true });
    ok('built once, however often the form fills', block.children.filter((c) => c === wrap).length === 1 && block.children.length === 3 && built.checked === true);
    var builtHint = wrap ? [wrap.children[0].children[1].textContent, wrap.children[1].textContent].join(' ') : '';
  }
  ok('the save hands the lazy file\'s answer over as companyProfile.showMonthlyPaymentLine', /if \(typeof scopeRes\.monthlyLine === 'boolean'\) overrides\.showMonthlyPaymentLine = scopeRes\.monthlyLine;/.test(read('docs/pro/js/dashboard-bootstrap.module.js')));
  ok('no feature flag added for it', !/showMonthlyPaymentLine|monthlyPaymentLine/.test(read('functions/flags-registry.js')));

  // The lazy settings file over a tiny fake page.
  const els = {};
  const el = (id, props) => (els[id] = Object.assign({ id, value: '', checked: false }, props || {}));
  ['cp_scope_sweepPasses', 'cp_scope_extraLayer', 'cp_scope_fascia', 'cp_scope_notIncluded'].forEach((id) => el(id));
  el('cp_showMonthlyPaymentLine');
  const win = { _companyProfile: {}, _companyProfileLoaded: false, addEventListener() {} };
  win.window = win;
  const doc = { getElementById: (id) => els[id] || null, addEventListener() {} };
  vm.runInNewContext(read('docs/pro/js/estimate-scope-settings.js'), { window: win, document: doc, console: { log() {}, warn() {}, error() {} } });
  const F = win._monthlyLineFromForm;
  ok('ticked writes true', F(true, undefined, false) === true && F(true, true, true) === true);
  ok('unticked, never stored: writes nothing', F(false, undefined, true) === undefined && F(false, false, true) === undefined);
  ok('unticked after the server copy showed, stored true: writes false', F(false, true, true) === false);
  ok('unticked before the server copy showed: writes nothing (not shown yet)', F(false, true, false) === undefined);
  win._estimateScopeFill({ showMonthlyPaymentLine: true });
  ok('fill ticks it for a stored true', els.cp_showMonthlyPaymentLine.checked === true);
  win._estimateScopeFill({});
  ok('fill unticks it for a company that never set it', els.cp_showMonthlyPaymentLine.checked === false);
  els.cp_showMonthlyPaymentLine.checked = true;
  ok('Save while ticked reads true', win._estimateScopeRead().monthlyLine === true);
  els.cp_showMonthlyPaymentLine.checked = false;
  ok('Save while unticked and never stored reads nothing', win._estimateScopeRead().monthlyLine === undefined);
  const hint = builtHint.replace(/\s+/g, ' ');
  ok('the settings hint says the lender sets the terms, with no rate or promise', /lender sets the actual rate, term and payment/.test(hint) && /Off unless you tick it/.test(hint) && !BANNED.test(hint), hint);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
