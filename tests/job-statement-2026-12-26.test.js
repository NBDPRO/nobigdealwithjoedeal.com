/**
 * job-statement-2026-12-26.test.js (J-056, Joe "Build all four")
 *
 * One page per job: total, paid, left. docs/pro/js/job-statement.js. Pins the
 * money rules on the job shapes the CRM really makes.
 *
 * Run: node tests/job-statement-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const S = require('../docs/pro/js/job-statement.js');
const CER = require('../docs/pro/js/customer-estimate-rows.js');
let pass = 0; let fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got).slice(0, 700))); }
}
const at = (s) => new Date(s + 'T15:00:00Z');
const signedTotalCents = (e) => e.signedCents || null;
function run(d, i) {
  const all = Object.assign({ lead: { changeOrders: d.changeOrders }, jobs: [{ id: 'j1' }], estimates: [], invoices: [], signedTotalCents, changeOrderPlan: CER.changeOrderPlan, changeOrderNote: CER.changeOrderNote }, d);
  const p = S.split(all); const g = p.groups[i || 0];
  g.outside = d.outside;
  return Object.assign(S.build(g, all), { loose: p.loose.length });
}
const pay = (amount, day, method, x) => Object.assign({ amount, at: at(day), method: method || 'check' }, x);
const EST = { id: 'e1', jobId: 'j1', signedCents: 1450000, createdAt: at('2026-10-01') };
const DEP = { id: 'i1', jobId: 'j1', invoiceNumber: 'NBD-0101', status: 'paid', total: 7250, createdAt: at('2026-10-05'), payments: [pay(7250, '2026-10-06')] };
const FINAL = { id: 'i2', jobId: 'j1', invoiceNumber: 'NBD-0102', status: 'partial', total: 7250, balanceDue: 5250, createdAt: at('2026-11-01'), payments: [pay(2000, '2026-11-03', 'zelle')] };

console.log('\n1. Total, paid, left');
let s = run({ estimates: [EST], invoices: [DEP] });
ok('a paid deposit: the total is the signed price, not the deposit', s.totalCents === 1450000 && s.paidCents === 725000 && s.leftCents === 725000 && s.toInvoiceCents === 725000, s);
s = run({ estimates: [EST], invoices: [FINAL, DEP] });
ok('deposit + final invoice add up to the job, oldest first', s.totalCents === 1450000 && s.billedCents === 1450000 && s.paidCents === 925000 && s.leftCents === 525000 && s.toInvoiceCents === 0 && s.invoices[0].label === 'Invoice NBD-0101', s);
s = run({ estimates: [{ id: 'e1', jobId: 'j1', grandTotal: 9999 }], lead: { jobValue: 9999 }, invoices: [DEP] });
ok('no signed price: only what was invoiced, never the draft estimate or job value', s.totalCents === 725000 && !s.signed && s.leftCents === 0, s);
s = run({ estimates: [EST], invoices: [], changeOrders: [{ label: 'Two more sheets', cents: 18000, signed: true }, { label: 'No skylight', cents: -50000, signed: true }] });
ok('change orders add and take off', s.totalCents === 1418000 && s.rows.length === 3, s);
s = run({ estimates: [EST], invoices: [Object.assign({}, DEP, { total: 16000, payments: [] , status: 'sent', balanceDue: 16000 })] });
ok('billed above the signed price: the rows still add up', s.totalCents === 1600000 && s.rows.reduce((a, r) => a + r.cents, 0) === 1600000 && s.rows[1].label === 'Added on your invoices', s);
s = run({ estimates: [EST], invoices: [Object.assign({}, DEP, { payments: [pay(15000, '2026-10-06')] })] });
ok('paid over the total: nothing left, and it says so', s.leftCents === 0 && s.overCents === 50000, s);

console.log('\n2. Payments');
s = run({ estimates: [EST], invoices: [Object.assign({}, DEP, { payments: [pay(7250, '2026-10-06'), pay(-7250, '2026-10-06'), pay(500, '2026-10-09', 'cash')] })] });
ok('a reversed payment prints as neither line', s.payments.length === 1 && s.paidCents === 50000 && s.payments[0].label === 'Cash', s);
s = run({ estimates: [EST], invoices: [Object.assign({}, DEP, { refunds: [{ amount: 250, at: at('2026-10-10') }, { amount: 90, status: 'failed' }] })] });
ok('a refund comes off, a failed one does not', s.paidCents === 700000 && s.payments[1].label === 'Refund to you', s);
s = run({ invoices: [{ id: 'i', status: 'paid', total: 450, createdAt: at('2026-10-05') }] });
ok('an old invoice marked paid with no payment lines counts', s.paidCents === 45000 && s.leftCents === 0, s);
s = run({ invoices: [{ id: 'i', status: 'partial', total: 3500, balanceDue: 0, amountPaid: 3000 }] });
ok('part paid with a wrong zero balance: $500 left', s.leftCents === 50000, s);
s = run({ estimates: [EST], invoices: [Object.assign({}, FINAL, { achPending: { amountCents: 525000 } })] });
ok('a bank payment still clearing is named, not counted', s.pendingCents === 525000 && s.paidCents === 200000, s);
s = run({ invoices: [{ id: 'i', status: 'sent', total: 0.29, payments: [pay(0.1, '2026-10-06'), pay(0.19, '2026-10-07')] }] });
ok('cents stay exact', s.totalCents === 29 && s.paidCents === 29 && s.leftCents === 0, s);

console.log('\n3. What is left out');
s = run({ estimates: [EST], invoices: [DEP, { id: 'd', jobId: 'j1', status: 'draft', total: 7250 }, { id: 'v', jobId: 'j1', status: 'void', total: 800 }, { id: 'x', jobId: 'j1', status: 'sent', total: 900, deleted: true }] });
ok('drafts, voided and deleted invoices; the rep is told about the draft', s.invoices.length === 1 && s.warnings.length === 1 && /1 draft invoice is/.test(s.warnings[0]), s);
s = run({ estimates: [EST], shadowed: { i9: 1 }, invoices: [DEP, { id: 'i9', source: 'external', externalNumber: 'NBD-0101', status: 'paid', total: 7250 }] });
ok('a linked copy of the same invoice counts once', s.billedCents === 725000, s);
s = run({ estimates: [], outside: [{ number: 'QB-7', date: '2026-09-02', amountCents: 50000, paid: true }, { number: 'QB-8', date: '2026-09-09', amountCents: 20000, paid: false }] });
ok('invoices billed outside the CRM count', s.totalCents === 70000 && s.paidCents === 50000 && s.leftCents === 20000, s);

console.log('\n4. The right job');
const two = { jobs: [{ id: 'j1', title: 'Roof' }, { id: 'j2', title: 'Gutters' }], estimates: [EST, { id: 'e2', signedCents: 180000 }], invoices: [DEP, { id: 'g', jobId: 'j2', estimateId: 'e2', status: 'sent', total: 1800 }, { id: 'u', status: 'sent', total: 60 }] };
ok('two jobs: each has its own total', run(two, 0).totalCents === 1450000 && run(two, 1).totalCents === 180000 && run(two, 1).signed);
ok('an invoice tied to no job goes on neither', run(two, 0).loose === 1);
s = run({ estimates: [EST], invoices: [DEP, { id: 'old', status: 'paid', total: 5000, createdAt: at('2025-04-01') }] });
ok('one job: an older paid invoice from before it is not this job\'s', s.paidCents === 725000 && s.loose === 1, s);
s = run({ jobs: [], estimates: [Object.assign({}, EST, { jobId: undefined })], invoices: [Object.assign({}, DEP, { jobId: undefined })] });
ok('a customer with no job records still gets one', s.totalCents === 1450000 && s.paidCents === 725000, s);
s = run({ lead: { primaryEstimateId: 'e1' }, estimates: [EST, { id: 'e3', jobId: 'j1', signedCents: 1600000, createdAt: at('2026-10-09') }] });
ok('two signed estimates: the primary one, never both added, and the rep is told', s.totalCents === 1450000 && /2 signed estimates/.test(s.warnings[0]), s);

console.log('\n5. The page');
const co = { name: 'Ridge & Sons', contact: ['(555) 010-0100', 'hi@ridge.example', ''], primary: '#222222', accent: 'red;}' };
const h = S.html(run({ estimates: [EST], invoices: [FINAL, DEP] }), co, { name: '<b>Pat</b> Example', address: '12 Sample St' }, at('2026-12-26').getTime());
const txt = h.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('total, paid and left on top', /Job total \$14,500\.00 Paid \$9,250\.00 Left \$5,250\.00/.test(txt), txt);
ok('each payment says how, for which invoice and when', /Check for invoice NBD-0101 Oct 6, 2026 \$7,250\.00/.test(txt) && /Zelle for invoice NBD-0102 Nov 3, 2026 \$2,000\.00/.test(txt), txt);
ok('it is a summary, not a bill: no due date, no pay link, no overdue', /not a bill/.test(txt) && !/\bdue\b|overdue|https?:/i.test(txt), txt);
ok('the customer\'s text is escaped and a bad color is ignored', !/<b>Pat/.test(h) && h.indexOf('red;}') === -1);
ok('another company\'s name and color only', /Ridge &amp; Sons/.test(h) && /#222222/.test(h) && !/No Big Deal|nobigdeal/i.test(h));
ok('no database id is ever printed', !/\bi1\b|\bi2\b|\be1\b|\bj1\b/.test(txt), txt);

console.log('\n5b. A company that never typed its name (Lincoln, S-1)');
{
  const { loadInVm } = require('./lib/src-kit');
  const letterhead = (uid) => {
    const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, addEventListener() {} });
    const win = { console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout: () => 0, clearTimeout() {}, URL, Promise, _user: { uid }, auth: { currentUser: { uid } }, _userClaims: { user_id: uid, companyId: uid },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: { hostname: 'x', search: '' }, addEventListener() {}, dispatchEvent() {}, CustomEvent: function () {},
      document: { addEventListener() {}, readyState: 'complete', createElement: el, head: el(), body: el(), documentElement: el(), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] } };
    win.window = win;
    loadInVm(['docs/pro/js/company-profile.js', 'docs/pro/js/job-statement.js'], win);
    return S.html(run({ estimates: [EST], invoices: [DEP] }), win.NBDJobStatement.company(), { name: 'Pat Example' }, at('2026-12-26').getTime());
  };
  const other = letterhead('blank1'), ours = letterhead('1phDvAVXHSg82wDLegAbQFq14Ci1');
  ok('no NBD name, phone or email on its statement', !/No Big Deal|nobigdeal|420-?7382/i.test(other), (other.match(/.{60}(?:No Big Deal|nobigdeal|420-?7382).{40}/i) || [])[0]);
  ok('NBD\'s own statement keeps all three', /No Big Deal/.test(ours) && /info@nobigdeal/.test(ours) && /420-7382/.test(ours));
}

console.log('\n6. On the customer page');
const ui = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-tasks-ui.js'), 'utf8');
ok('the Invoices & Payments panel has the button, and loads the file only on a tap', /data-action="NBDCustomerInvoices\.statement"/.test(ui) && /statement: \(id\) => window\.ScriptLoader\.load\('js\/job-statement\.js\?v=\d+'\)/.test(ui)
  && !/job-statement\.js/.test(fs.readFileSync(path.join(ROOT, 'docs/pro/customer.html'), 'utf8')));
const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/job-statement.js'), 'utf8');
ok('it writes nothing and sends nothing', !/addDoc|setDoc|updateDoc|sendEmail|sendSMS|fetch\(/.test(src));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
