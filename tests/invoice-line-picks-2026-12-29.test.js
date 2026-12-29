#!/usr/bin/env node
/**
 * tests/invoice-line-picks-2026-12-29.test.js — an invoice shows only the numbers its quote showed (Joe, 2026-12-29).
 *
 * With line picks on a quote (estimate-line-view.js, flag quoteLineSwitches), an invoice made from it still listed every
 * line's quantity, unit price and total. Now the picks go onto the invoice, and each copy the homeowner gets follows them:
 * the email, the printed page, the filed PDF, the online payment page and the invoice made from Documents. The office's own
 * screen keeps every number. An invoice from a quote with no picks, and every invoice already made, prints as it did.
 *
 * No dollar figure here is a real rate. Zero deps. Run: node tests/invoice-line-picks-2026-12-29.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail).slice(0, 900) : '')); } }
const section = (s) => console.log('\n' + s);
const J = JSON.stringify, copy = (v) => JSON.parse(J(v)), cents = (n) => Math.round(Number(n) * 100);
const strip = (h) => String(h).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const V = require('../docs/pro/js/estimate-line-view.js');
const CER = require('../functions/customer-estimate-rows.js');
const IFE = require('../functions/invoice-from-estimate.js');
const MPL = require('../functions/money-paper-logic.js');
const DRAFT = require('../functions/deposit-draft-logic.js');
const STRIPE = require('../functions/stripe-crm-invoice.js');
global.window = {};
const IP = require('../docs/pro/js/invoice-pipeline.js');

const on = (...k) => ({ qty: k.includes('qty'), unit: k.includes('unit'), line: k.includes('line'), section: k.includes('section') });
// Round made-up numbers: 2 sections, tax and rounding. 2000 + 1000 + 150 = 3150, tax 220.50, rounding 4.50.
const EST = (lineView, extra) => Object.assign({
  leadId: 'L1', userId: 'u1', mode: 'cash', priceMode: 'line-item', prices: null, materialMarkupPct: 0, overhead: 0, profit: 0,
  rows: [
    { code: 'A', desc: 'Shingles', qty: '20.00SQ', unit: 'SQ', category: 'roofing', retailTotal: 2000 },
    { code: 'NO', desc: 'Not on this job', qty: '0.00EA', unit: 'EA', category: 'roofing', retailTotal: 0, total: 0 },
    { code: 'B', desc: 'Tear-off', qty: '20.00SQ', unit: 'SQ', category: 'labor', retailTotal: 1000 },
    { code: 'C', desc: 'Pipe boots', qty: '3.00EA', unit: 'EA', category: 'roofing', retailTotal: 150 },
  ],
  subtotal: 3150, tax: 220.5, taxRate: 0.07, grandTotal: 3375,
}, lineView === undefined ? {} : { lineView }, extra);
const OPT = { estimateValue: CER.estimateValue };
// The invoice doc, as createInvoiceFromEstimate and the server drafts write it.
const invoiceOf = (est, more) => { const t = IFE.invoiceTotalsFromEstimate(est, OPT); return Object.assign({ id: 'i1', invoiceNumber: 'NBD-1', status: 'draft', customerName: 'Dana Test', items: t.items, subtotal: t.subtotal, tax: t.tax, taxRate: t.taxRate, total: t.total, amountPaid: 0, balanceDue: t.total }, t.lineView ? { lineView: t.lineView } : {}, more); };
// Each line's own money, which appears nowhere else on the invoice.
const LINE_MONEY = ['2,000.00', '1,000.00', '150.00'], UNIT_MONEY = ['100.00', '50.00'];
const none = (txt, words) => words.every((w) => !new RegExp('(^|[^\\d,.])\\$' + w.replace('.', '\\.')).test(txt));

section('1. The invoice keeps the picks of its quote');
{
  const plain = IFE.invoiceTotalsFromEstimate(EST(), OPT);
  ok('no picks: no new field, on the invoice or on a line', !('lineView' in plain) && plain.items.every((i) => !('category' in i) && !('unit' in i)), plain.items[0]);
  const t = IFE.invoiceTotalsFromEstimate(EST(on('qty')), OPT);
  ok('picks: saved on the invoice, with the same lines and money', J(t.lineView) === J(on('qty')) && [t.subtotal, t.tax, t.total].join() === [plain.subtotal, plain.tax, plain.total].join()
    && J(t.items.map((i) => [i.description, i.quantity, i.unitPrice, i.total])) === J(plain.items.map((i) => [i.description, i.quantity, i.unitPrice, i.total])), t);
  ok('the browser and the server make the same invoice', J(IP.invoiceTotalsFromEstimate(EST(on('qty', 'section')), OPT)) === J(IFE.invoiceTotalsFromEstimate(EST(on('qty', 'section')), OPT)));
  ok('a package roof and an insurance job never carry picks', !('lineView' in IFE.invoiceTotalsFromEstimate(EST(on('qty'), { priceMode: 'per-sq' }), OPT)) && !('lineView' in IFE.invoiceTotalsFromEstimate(EST(on('qty'), { mode: 'insurance' }), OPT)));
  ok('a quote whose lines did not add up hid their money: so does its invoice', J(IFE.invoiceTotalsFromEstimate(EST(on('qty', 'unit', 'line', 'section'), { subtotal: 9000, grandTotal: 9630, tax: 630 }), OPT).lineView) === J(on('qty')));
  const signed = DRAFT.decideDepositDraft({ leadId: 'L1', event: 'contract_signed', sourceId: 'd1', estimateId: 'E1', nowMs: Date.parse('2026-12-29T15:00:00Z'),
    lead: { userId: 'u1', companyId: 'u1', firstName: 'Dana', lastName: 'Test', address: '1 Sample St, Mason, OH 45040', stage: 'estimate_sent_cash' }, est: EST(on('qty')) });
  ok('the deposit invoice drafted at signing keeps them too', signed.action === 'create' && J(signed.invoice.lineView) === J(on('qty')), signed.reason);
}

section('2. Every mix of picks: the same rows as the quote');
for (let i = 0; i < 16; i++) {
  const v = { qty: !!(i & 1), unit: !!(i & 2), line: !!(i & 4), section: !!(i & 8) }, est = EST(v), inv = invoiceOf(est);
  const quote = V.customerLines(est).rows.filter((r) => r.k !== 'sub' && r.k !== 'foot'), bill = IFE.invoicePickedLines(inv).rows;
  // The quote prints the $0 line it was saved with only by name; neither prints it here.
  ok((V.KEYS.filter((k) => v[k]).join(' + ') || 'all off'), J(bill) === J(quote), { bill, quote });
}
{
  const inv = invoiceOf(EST(on('qty')));
  inv.items.push({ description: 'Change order: skylight', quantity: 1, unitPrice: 640, total: 640, changeOrder: true });
  const r = IFE.invoicePickedLines(inv).rows;
  ok('a change order prints the price it was agreed at', J(r[r.length - 1]) === J({ k: 'line', desc: 'Change order: skylight', amount: '$640.00' }) && r.slice(0, -1).every((x) => !('amount' in x)), r);
  ok('an invoice with no picks has no picked rows', IFE.invoicePickedLines(invoiceOf(EST())) === null);
}

section('3. The email and the printed page');
const saysAdds = /adds up to the total/;
{
  const before = strip(IP.buildInvoiceHtml(invoiceOf(EST()), {}));
  ok('gate: with no picks every line price, unit price and quantity prints, as before', LINE_MONEY.concat(UNIT_MONEY).every((m) => before.includes('$' + m)) && saysAdds.test(before) && / QTY PRICE TOTAL /.test(before), before);
  // The browser file reads the picks from the page.
  const bare = strip(IP.buildInvoiceHtml(invoiceOf(EST(on('qty', 'unit', 'line'))), {}));
  ok('picks: quantity, unit price and line total', LINE_MONEY.concat(UNIT_MONEY).every((m) => bare.includes('$' + m)) && /20 SQ/.test(bare), bare);
  ['email', 'paper'].forEach((kind) => {
    const txt = strip(IP.buildInvoiceHtml(invoiceOf(EST(on('qty'))), kind === 'paper' ? { paper: true } : {}));
    ok(kind + ', quantity only: no line price anywhere, and the money rows stay', none(txt, LINE_MONEY.concat(UNIT_MONEY)) && /20 SQ/.test(txt) && txt.includes('$3,150.00') && txt.includes('$220.50') && txt.includes('$4.50') && txt.includes('$3,375.00') && !/ PRICE /.test(txt), txt);
    ok(kind + ': never says every line adds up when none is priced', !saysAdds.test(txt));
  });
  const sec = strip(IP.buildInvoiceHtml(invoiceOf(EST(on('section'))), {}));
  ok('section totals: the sections and not their lines', sec.includes('Labor — Removal & Installation total $1,000.00') && sec.includes('Roofing Materials total $2,150.00') && none(sec, ['2,000.00', '150.00']) && !/20 SQ/.test(sec), sec);
  const xss = invoiceOf(EST(on('qty'), { rows: [{ code: 'A', desc: '<img src=x onerror=1>', qty: '1', category: 'roofing', retailTotal: 3150 }] }));
  ok('a line\'s name is escaped', !/<img src=x/.test(IP.buildInvoiceHtml(xss, {})));
}

section('4. The filed PDF');
// The template's line table with a stand-in for handlebars: #if (with eq), else, #each, {{a.b}}, {{money x}}.
function hbs(src, root) {
  const tok = src.replace(/\{\{!--[\s\S]*?--\}\}/g, '').split(/(\{\{[^}]+\}\})/), esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const get = (p, ctx) => { const m = /^\(eq (\S+) '(\w+)'\)$/.exec(p); return m ? get(m[1], ctx) === m[2] : p.split('.').reduce((o, k) => (o == null ? o : k === 'this' ? o : o[k]), ctx); };
  let i = 0;
  function run(ctx, live, out) {
    for (; i < tok.length; i++) {
      const t = tok[i], m = /^\{\{(#if|#each|else|\/if|\/each|money)?\s*([^}]*)\}\}$/.exec(t);
      if (!m) { if (live) out.push(t); continue; }
      if (m[1] === '#if') { const yes = !!get(m[2], ctx); i++; run(ctx, live && yes, out); if (tok[i] === '{{else}}') { i++; run(ctx, live && !yes, out); } } else if (m[1] === '#each') {
        const list = live ? get(m[2], ctx) || [] : [], at = ++i;
        if (!list.length) run(ctx, false, out);
        list.forEach((x) => { i = at; run(x, live, out); });
      } else if (m[1]) { if (m[1] === 'money') { if (live) out.push('$' + Number(get(m[2], ctx)).toLocaleString('en-US', { minimumFractionDigits: 2 })); } else return; } else if (live) { const v = get(m[2], ctx); out.push(v == null ? '' : esc(v)); }
    }
  }
  const out = []; run(root, true, out); return out.join('');
}
const TPL = read('functions/print/templates/invoice.hbs'), TABLE = TPL.slice(TPL.indexOf('<table class="estimate-lines">'), TPL.indexOf('</table>') + 8);
{
  const pay = (est) => MPL.invoicePayload(invoiceOf(est), {}, 'NBD-1', Date.parse('2026-12-29T15:00:00Z'), null);
  const before = pay(EST()), txt0 = strip(hbs(TABLE, before));
  ok('gate: with no picks the PDF is what it was', before.picked === null && before.lines.length === 3 && LINE_MONEY.every((m) => txt0.includes('$' + m)) && /Description Qty Unit Rate Amount/.test(txt0) && /^Itemized/.test(before.coverSub), txt0);
  const p = pay(EST(on('qty'))), txt = strip(hbs(TABLE, p));
  ok('quantity only: a hidden price is not in the page, nor in what the page is made from', none(txt, LINE_MONEY.concat(UNIT_MONEY)) && !/"(unitPrice|lineTotal)"/.test(J(p)) && none(J(p).replace(/"/g, ' $'), ['2000', '1000']) && /20 SQ/.test(txt), txt);
  ok('...and Subtotal, Tax, Rounding and Total still print', ['Subtotal $3,150.00', 'Tax $220.50', 'Rounding $4.50', 'Total $3,375.00'].every((w) => txt.includes(w)) && !/^Itemized/.test(p.coverSub), txt);
  const full = strip(hbs(TABLE, pay(EST(on('qty', 'unit', 'line', 'section')))));
  ok('all four: each number and the section totals', LINE_MONEY.concat(UNIT_MONEY, ['2,150.00']).every((m) => full.includes('$' + m)), full);
}

section('5. The online payment page');
{
  const inv = invoiceOf(EST(on('qty'))), one = STRIPE.oneLineCharge('i1', cents(inv.total), cents(inv.tax));
  const items = STRIPE.invoiceItemsFrom(one);
  ok('the work is one line, the sales tax its own, and they add up to the invoice', items.length === 2 && items.reduce((s, i) => s + i.amount, 0) === cents(inv.total) && items[1].amount === cents(inv.tax) && !/Shingles|Tear-off/.test(J(one)), items);
  ok('no tax: one line', J(STRIPE.oneLineCharge('i1', 50000, 0).map((l) => l.price_data.unit_amount)) === '[50000]');
  const src = read('functions/stripe.js'), at = src.indexOf('chargeLineItems === lineItems && invoice.lineView');
  ok('used only when the quote left its line prices out and the whole invoice is charged', at > 0 && /invoice\.lineView\.line !== true/.test(src.slice(at, at + 200)) && at > src.indexOf('Remaining balance after') && at < src.indexOf('const stripe = getStripe();', at));
}

section('6. The invoice made from Documents');
{
  const brand = { legalName: 'Sample Roofing', colors: {}, contact: {} }, win = { _brand: () => brand }; win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const box = { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: noop, head: noop(), body: noop() }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON };
  ['estimate-config.js', 'customer-estimate-rows.js', 'estimate-line-view.js', 'document-generator.js', 'document-generator-templates.js', 'doc-preflight.js'].forEach((f) => vm.runInNewContext(read('docs/pro/js/' + f), box, { filename: f }));
  const pf = win.DocPreflight, dg = win.NBDDocGen, fields = [].concat(...pf.DOC_SCHEMAS.invoice.sections.map((s) => s.fields));
  const make = (est, edit) => {
    const ctx = { lead: { firstName: 'Dana', lastName: 'Test', address: '1 Sample St' }, estimate: est, photos: [], overrides: {}, depositDropped: [] }, values = {};
    fields.forEach((f) => { values[f.key] = pf._resolveFieldValue(f, ctx); });
    pf._state.estimate = est; pf._state.type = 'invoice';
    if (edit) edit(values);
    const data = Object.assign({ homeownerName: 'Dana Test', address: '1 Sample St' }, copy(values));
    pf._hydrateDerivedFields(data);
    const picked = pf._pickedInvoiceLinesFor(est, values.lineItems);
    if (picked) data.customerLines = copy(picked);
    return { html: strip(dg.renderInvoice(copy(data))), server: dg._buildServerPayload('invoice', copy(data)) };
  };
  const before = make(EST());
  ok('gate: with no picks both copies price every line', LINE_MONEY.every((m) => before.html.includes('$' + m)) && before.server.lines.length === 3 && !before.server.picked, before.html);
  const q = make(EST(on('qty')));
  ok('quantity only: no line price in either copy', none(q.html, LINE_MONEY.concat(UNIT_MONEY)) && /20 SQ/.test(q.html) && q.server.lines.length === 0 && !/amount|rate/.test(J(q.server.picked.rows)), q.html);
  ok('...and the same Subtotal, tax and total as before', ['$3,150.00', '$220.50', '$3,375.00'].every((m) => q.html.includes(m)) && q.server.total === before.server.total && q.server.balanceDue === before.server.balanceDue, q.server);
  const e = make(EST(on('line')), (v) => { v.lineItems[0].description = 'Shingles, reworded'; });
  ok('reworded on the form: the same picks on the new words', /Shingles, reworded \$2,000\.00/.test(e.html) && !/20 SQ/.test(e.html), e.html);
}

section('7. The office screen');
{
  const src = read('docs/pro/js/invoice-pipeline.js');
  const from = src.indexOf('async function renderInvoiceDetail'), body = src.slice(from, src.indexOf('\n  function buildInvoiceHtml(', from));
  ok('keeps every number and says what the homeowner\'s copy leaves out', /invoiceDisplayRows\(inv\)/.test(body) && !/invoicePickedLines/.test(body) && /data-ip-line-note/.test(body));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
