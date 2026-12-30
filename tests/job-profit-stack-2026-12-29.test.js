/**
 * tests/job-profit-stack-2026-12-29.test.js — one job as a money stack on the
 * Job Profit screen (flag jobProfitStack, off).
 *
 *   1. the approved total: what the server bills the job from, and never less
 *      than its invoices; what isn't approved is listed and left out
 *   2. collected, still owed: the money pages' own figures
 *   3. costs, what is missing, card fees: only what is on record, never guessed
 *   4. what's left, so far and when all of it is in; unknown is said
 *   5. crew days: a count, checked, at the company's own rates or not priced
 *   6. the screen: off = nothing new; on = rows that open to their records;
 *      nobody but the owner's login reads or writes anything
 *
 * Every name and figure here is made up.
 * Run: node tests/job-profit-stack-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const kit = require('./lib/src-kit');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 900) : '')); }
}

// The CRM's own money files, run for real in one small page.
const NOW = new Date(2026, 11, 28, 9, 0).getTime(), DAY = 86400000;
class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
const money = { console: { log() {}, warn() {}, error() {} }, Date: Clock, addEventListener() {}, setTimeout, clearTimeout, document: { addEventListener() {} } };
money.window = money;
vm.createContext(money);
['customer-estimate-rows', 'invoice-pipeline', 'collected-revenue', 'external-invoice', 'job-statement', 'job-cost-audit-logic', 'margin-floor', 'layouts/profit-logic', 'layouts/job-stack-logic']
  .forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), money, { filename: f }));
const L = money.NBDJobStackLogic, P = money.NBDJobProfitLogic, A = money.NBDJobCostAudit, MF = money.NBDMarginFloor, R = money.NBDCustomerEstimateRows, RV = money.NBDRevenue, IP = money.InvoicePipeline;
const X = { A, MF, R, IP, JS: money.NBDJobStatement, RV, GROUPS: P.GROUPS, pickEstimate: P.pickEstimate };

const TS = (n) => ({ toMillis: () => n, toDate: () => new Date(n) });
const at = (days) => TS(NOW - days * DAY);
const line = (code, mat, lab) => ({ code, name: code, quantity: 1, materialTotal: mat, laborTotal: lab });
/** $10,000, planned 3,000 materials and 2,000 labor. signed = the price both sides agreed. */
function EST(id, o) {
  const e = Object.assign({ id, name: 'Sample roof', leadId: 'A', companyId: 'u1', userId: 'u1', total: 10000, tax: 0, hardCost: 5000, createdAt: at(60), lines: [line('AAA', 3000, 0), line('BBB', 0, 2000)] }, o);
  if (o && o.unsigned) { delete e.unsigned; return e; }
  e.signedPrice = { at: NOW - 50 * DAY, fields: R.signedPriceSnapshot(e), totalCents: Math.round(e.total * 100) };
  return e;
}
const SUP = (id, dollars, o) => Object.assign({ id, leadId: 'A', parentEstimateId: 'e1', companyId: 'u1', userId: 'u1', version: 1, status: 'approved', supplementTotal: dollars, reason: 'Decking', approvedBy: 'u1', approvedAt: at(10), approvalEvidence: { note: 'Carrier letter on file' } }, o);
const INV = (id, dollars, o) => Object.assign({ id, leadId: 'A', companyId: 'u1', invoiceNumber: id.toUpperCase(), status: 'sent', total: dollars, balanceDue: dollars, createdAt: at(40), estimateId: 'e1' }, o);
const PAID = (id, dollars, o) => INV(id, dollars, Object.assign({ status: 'paid', balanceDue: 0, payments: [{ amount: dollars, at: at(30), method: 'check' }] }, o));
const EXP = (category, dollars, o) => Object.assign({ id: category + dollars, leadId: 'A', category, amountCents: dollars * 100, costType: 'direct', date: '2026-12-20', supplier: 'Sample Supply' }, o);
const BILLS = [EXP('materials', 3000), EXP('subcontractor', 2500)];
const LEAD = { id: 'A', name: 'Sample A', role: 'job', activeJobId: 'j1' };
const CO = (dollars, o) => Object.assign({ label: 'Extra vent', cents: dollars * 100, at: NOW - 5 * DAY, signed: true }, o);
/** One job through the screen's own row rules, then the stack. */
function job(o) {
  const lead = Object.assign({}, LEAD, o.lead), invs = o.invoices || [], ests = o.estimates || [EST('e1')], costs = o.costs || [];
  const got = RV.collectedByLead(invs, 0, 8.64e15), owed = invs.reduce((n, i) => n + Math.round(RV.owedDollarsOf(i) * 100), 0);
  const D = { A, MF, rows: R, settings: null, leads: [lead], estimates: ests, costs: { A: costs }, collected: { A: Math.round((got.A || 0) * 100) }, owed: { A: owed }, lastPaid: {}, roleOf: (l) => l.role, nameOf: (l) => l.name };
  const row = P.jobsOf(D)[0];
  const has = (k, d) => (k in o ? o[k] : d);
  const d = { row, lead, jobs: has('jobs', [{ id: 'j1' }]), estimates: ests, invoices: invs, supplements: has('supplements', []), costs, ledger: has('ledger', []), crewDays: has('crewDays', []), rates: has('rates', null), companyId: 'u1', shadowed: money.NBDExternalInvoice.shadowedExternalIds(invs) };
  return Object.assign(L.build(d, X), { row, d });
}
const cell = (m, k) => (m.rows.filter((r) => r.key === k)[0] || {}).cents;

console.log('\n1. the approved total');
{
  const s = job({ lead: { changeOrders: [CO(400), CO(900, { label: 'Not agreed', signed: false })] }, supplements: [SUP('s1', 1500), SUP('s2', 800, { version: 2, status: 'partial', submission: { approvedAmount: 600 } }), SUP('s3', 700, { version: 3, status: 'submitted' }),
    SUP('s4', 500, { version: 4, approvedBy: '' }), SUP('s5', 900, { version: 5, deleted: true }), SUP('s6', 300, { version: 6, parentEstimateId: 'old' })] });
  const m = s.money;
  ok('signed estimate + approved change orders + approved supplements', cell(m, 'signed') === 1000000 && cell(m, 'change') === 40000 && cell(m, 'supplement') === 210000 && m.totalCents === 1250000, JSON.stringify(m.rows));
  const left = m.rows.filter((r) => r.key === 'supplement')[0].left, co = m.rows.filter((r) => r.key === 'change')[0].left;
  ok('what isn\'t approved is listed with its reason and left out; a deleted one is not listed', left.map((x) => x.id).sort().join() === 's3,s4,s6' && left.every((x) => x.why) && co.length === 1 && co[0].label === 'Not agreed' && /in writing/.test(co[0].why), JSON.stringify(left));

  const SI = require(path.join(ROOT, 'functions/supplement-invoice.js'));
  const est = EST('e1'), lead = Object.assign({}, LEAD, { changeOrders: [CO(400)] }), sup = SUP('s1', 1500);
  const c = SI.classifySupplements([sup], { companyId: 'u1', nowMs: NOW, liveInvoiceIds: new Set() });
  const plan = SI.planSupplementInvoice({ est, estimateId: 'e1', lead, leadId: 'A', jobId: 'j1', companyId: 'u1', uid: 'u1', bill: c.bill, billed: c.billed, billedInvoices: [], invoices: [], jobs: [{ id: 'j1' }], nowMs: NOW });
  const mine = job({ lead, estimates: [est], supplements: [sup] }).money;
  ok('to the cent what the server invoices the same job for', !c.refuse && plan.action === 'create' && Math.round(plan.doc.total * 100) === mine.totalCents && mine.totalCents === 1190000, c.refuse + ' ' + (plan.doc && plan.doc.total) + ' ' + mine.totalCents);

  const dep = PAID('i1', 5000, { jobId: 'j1' }), fin = INV('i2', 6500, { jobId: 'j1', supplementTotal: 1500 });
  const b = job({ invoices: [dep, fin], supplements: [SUP('s1', 1500, { invoicedInvoiceId: 'i2', approvedAt: null })] }).money;
  ok('once billed: a deposit and the final invoice add up to it, and nothing is counted twice', b.totalCents === 1150000 && b.billedCents === 1150000 && b.notInvoicedCents === 0 && cell(b, 'billed') === undefined, JSON.stringify(b.rows));
  const over = job({ invoices: [INV('i1', 10700, { jobId: 'j1' })] }).money;
  ok('the invoices bill more than the signed papers: they win, on a line of its own', over.totalCents === 1070000 && cell(over, 'billed') === 70000);
  const v = job({ invoices: [INV('i1', 12000, { jobId: 'j1', status: 'void', balanceDue: 0, amountPaid: 0 }), INV('i2', 13000, { jobId: 'j1', status: 'draft' }), INV('i3', 14000, { jobId: 'j1', deleted: true })] }).money;
  ok('voided, deleted and draft invoices are not in it; a draft is said', v.totalCents === 1000000 && v.billedCents === 0 && v.invoices.length === 2 && v.invoices.every((i) => i.why) && v.notes.length === 1 && /draft/.test(v.notes[0]), JSON.stringify(v.invoices));
  const copy = job({ estimates: [], invoices: [INV('i1', 4000, { invoiceNumber: 'N-7' }), INV('x1', 4000, { source: 'external', invoiceNumber: '', externalNumber: 'N-7' })] }).money;
  ok('a second copy of one invoice counts once', copy.totalCents === 400000 && copy.owedCents === 400000, JSON.stringify(copy.rows));
  const un = job({ estimates: [EST('e1', { unsigned: true })], invoices: [PAID('i1', 5000, { jobId: 'j1' })] }).money;
  ok('no signed estimate: the invoices are the total, and the unsigned price is not used', un.totalCents === 500000 && un.rows.length === 1 && un.rows[0].key === 'billed');
  const paper = job({ estimates: [EST('e1', { unsigned: true, status: 'signed' })] }).money;
  ok('marked signed with no stamped price: the price saved on it, and the record says so', paper.totalCents === 1000000 && /price saved/.test(paper.rows[0].items[0].note));
  ok('nothing signed and nothing invoiced: no total, not $0', job({ estimates: [] }).money.totalCents === null && job({ estimates: [] }).money.why === 'nothing');
  ok('the supplements or the jobs didn\'t load: no total', job({ supplements: null }).money.why === 'load' && job({ supplements: null }).money.totalCents === null && job({ jobs: null }).money.totalCents === null);
  const two = job({ jobs: [{ id: 'j1' }, { id: 'j2' }], estimates: [EST('e1', { jobId: 'j1' }), EST('e2', { jobId: 'j2', total: 3000 })], lead: { changeOrders: [CO(400)] } }).money;
  ok('two jobs: both signed estimates; a change order nobody can place is said once and left out', two.totalCents === 1300000 && two.rows[0].items.length === 2 && two.rows[1].cents === 0 && two.rows[1].left.length === 1 && /more than one job/.test(two.rows[1].left[0].why), JSON.stringify(two.rows));
}

console.log('\n2. collected and still owed');
{
  const inv = [PAID('i1', 5000, { jobId: 'j1' }), INV('i2', 3000, { jobId: 'j1' })];
  const m = job({ invoices: inv }).money;
  ok('collected is the money pages\' figure, and the payments under it add up to it', m.collectedCents === 500000 && m.payments.reduce((n, p) => n + p.cents, 0) === m.collectedCents);
  ok('still owed splits into what is invoiced and what isn\'t yet', m.leftCents === 500000 && m.owedCents === 300000 && m.notInvoicedCents === 200000 && m.looseOwedCents === 0, JSON.stringify(m));
  const back = job({ invoices: [PAID('i1', 10000, { jobId: 'j1', refunds: [{ amount: 1000, at: at(5), status: 'succeeded' }] })] }).money;
  ok('a refund comes off collected, is listed, and what it leaves is not called an open invoice', back.collectedCents === 900000 && back.payments.some((p) => p.label === 'Refund' && p.cents === -100000) && back.looseOwedCents === 100000 && back.owedCents === 0);
  const und = job({ invoices: [PAID('i1', 5000, { jobId: 'j1', payments: undefined })] }).money;
  ok('paid with no date: the money pages leave it out, so does this, and it says so', und.collectedCents === 0 && und.notes.some((n) => n.cents === 500000), JSON.stringify(und.notes));
  ok('more came in than the total: said as that, not as a minus', (() => { const o = job({ invoices: [PAID('i1', 5000, { jobId: 'j1', payments: [{ amount: 12000, at: at(3), method: 'check' }] })] }).money; return o.leftCents === 0 && o.overCents === 200000; })());
}

console.log('\n3. money out');
{
  const s = job({ costs: BILLS.concat([EXP('materials', 200, { entryType: 'credit' }), EXP('materials', 999, { deleted: true }), EXP('office', 50, { costType: 'overhead' }), EXP('lead_acquisition', 80), EXP('equipment_dumpster', 400), EXP('permits_fees', 90)]) });
  const by = {}; s.costs.rows.forEach((r) => { by[r.key] = r; });
  ok('costs by kind, a refund taken off, voided, overhead and lead cost left out, the same sum as the row above', by.materials.cents === 280000 && by.crew.cents === 250000 && by.haul.cents === 40000 && by.permit.cents === 9000 && s.costs.totalCents === 579000 && s.row.spentCents === 579000
    && s.costs.rows.reduce((n, r) => n + r.cents, 0) === s.costs.totalCents, JSON.stringify(s.costs.rows.map((r) => [r.key, r.cents])));
  ok('the records under a row add up to it, with the planned cost beside it', by.materials.items.reduce((n, i) => n + i.cents, 0) === 280000 && by.materials.planCents === 300000 && by.crew.planCents === 200000);
  const miss = job({ costs: [BILLS[0]] }).costs.rows;
  ok('no crew cost: marked missing on its own row', miss.filter((r) => r.missing).map((r) => r.key).join() === 'crew');

  const card = (id, o) => Object.assign({ id, kind: 'charge', status: 'succeeded', amountCents: 500000, feeCents: 14530, atMs: NOW - 30 * DAY, match: { leadId: 'A', invoiceId: 'i1' } }, o);
  const online = [PAID('i1', 5000, { jobId: 'j1', payments: [{ amount: 5000, at: at(30), source: 'stripe_ledger', stripeRef: 'ch_1' }] })];
  const f = (ledger, invoices, costs) => job({ ledger, invoices: invoices || online, costs: costs || BILLS }).fees;
  ok('the fee Stripe reported, once', f([card('ch_1')]).state === 'ok' && f([card('ch_1')]).cents === 14530 && f([card('ch_1')]).items.length === 1);
  ok('paid online with no fee on record: not recorded, no number, nothing taken off', (() => { const a = f([]), b = f([card('ch_1', { feeCents: null })]); return a.state === 'unknown' && a.cents === null && a.takenCents === 0 && b.state === 'unknown' && b.items.length === 1; })());
  ok('one of two has a fee: partial, and it says how many are missing', (() => { const p = f([card('ch_1'), card('ch_2', { feeCents: null })]); return p.state === 'partial' && p.unrecorded === 1 && p.cents === 14530; })());
  ok('checks only: $0, and an invoice marked paid outside Stripe is not a card payment', f([], [PAID('i1', 5000)]).cents === 0 && f([], [PAID('i1', 5000, { payments: [{ amount: 5000, at: at(3), source: 'stripe_ledger', stripeRef: 'in_1:oob', method: 'marked_paid_in_stripe' }] })]).state === 'none');
  ok('a card fee the customer paid on top comes off the fee, never below zero', f([card('ch_1', { cardSurchargeCents: 10000 })]).cents === 4530 && f([card('ch_1', { cardSurchargeCents: 15000 })]).cents === 0);
  ok('a failed card and a refund are not a fee', f([card('ch_9', { status: 'failed', amountCents: 0 }), { id: 're_1', kind: 'refund', status: 'succeeded', amountCents: -100 }], [PAID('i1', 5000)]).state === 'none');
  ok('already logged as a Stripe cost: shown, not taken off twice', (() => { const p = f([card('ch_1')], online, BILLS.concat([EXP('other', 145, { supplier: 'Stripe' })])); return p.logged && p.cents === 14530 && p.takenCents === 0; })());
  ok('the ledger didn\'t load: said', f(null).state === 'failed' && f(null).cents === null);
}

console.log('\n4. what\'s left');
{
  const half = [PAID('i1', 5000, { jobId: 'j1', payments: [{ amount: 5000, at: at(30), stripeRef: 'ch_1' }] })], led = [{ id: 'ch_1', kind: 'charge', status: 'succeeded', amountCents: 500000, feeCents: 14500, atMs: 1 }];
  const open = job({ invoices: half, ledger: led, costs: [EXP('materials', 3500)], lead: { changeOrders: [CO(1000)] } });
  ok('so far: collected minus spent minus fees, as a share of the approved total', open.left.soFar.cents === 500000 - 350000 - 14500 && open.left.soFar.pct === 12.3, JSON.stringify(open.left));
  ok('when all of it is in: the total minus planned costs (what ran over counts at what it cost) minus fees', open.left.final.cents === 1100000 - 550000 - 14500 && open.left.final.pct === 48.7 && open.money.notPlannedCents === 100000, JSON.stringify(open.left));
  const done = job({ lead: { role: 'won' }, invoices: [PAID('i1', 10000, { jobId: 'j1' })], costs: BILLS });
  ok('finished and paid: both say the same as the row and Reports', done.left.soFar.cents === 450000 && done.left.final.cents === 450000 && done.left.final.pct === 45 && done.row.pct === 45);
  const gap = job({ lead: { role: 'won' }, invoices: [PAID('i1', 10000, { jobId: 'j1' })], costs: [BILLS[0]] });
  ok('finished with a cost missing: no profit at all', gap.left.soFar.cents === null && gap.left.final.cents === null && gap.left.final.why === 'missing');
  const why = (o) => job(o).left.final.why;
  ok('unknown says why: no signed estimate, changed after signing, no planned cost, two signed, no total', why({ estimates: [EST('e1', { unsigned: true })], invoices: half }) === 'unsigned'
    && why({ estimates: [(() => { const e = EST('e1'); e.lines = e.lines.concat([line('CCC', 500, 0)]); e.total = 12000; return e; })()] }) === 'changed'
    && why({ estimates: [EST('e1', { hardCost: undefined, lines: [] })] }) === 'no_cost' && why({ jobs: [{ id: 'j1' }, { id: 'j2' }], estimates: [EST('e1', { jobId: 'j1' }), EST('e2', { jobId: 'j2' })] }) === 'many' && why({ supplements: null }) === 'total');
}

console.log('\n5. crew days');
{
  const D = (date, name, o) => Object.assign({ id: date + name, date, name, people: 3, half: false }, o), days = [D('2026-12-20', 'Sam crew'), D('2026-12-21', 'Sam crew', { half: true }), D('2026-12-20', 'Lee', { people: 1 })];
  const est = EST('e1', { crewPlan: { kind: 'own', people: 3, days: 2 } }), c = job({ estimates: [est], crewDays: days }).crew;
  ok('a full day is one, a half is a half, two crews on one day are two; beside the plan', c.days === 2.5 && c.plan.days === 2 && c.overDays === 0.5);
  ok('no day rates set: counted, not priced', c.payCents === null);
  ok('at the company\'s own rates: a check, in no total', (() => { const p = job({ estimates: [est], crewDays: days, rates: { one: 100, oneShort: 60 } }); return p.crew.payCents === 30000 + 18000 + 10000 && p.costs.totalCents === 0; })());
  ok('planned at a flat price: the day rate says nothing about it', job({ estimates: [EST('e1', { crewPlan: { kind: 'sub', days: 2 } })], crewDays: days, rates: { one: 100 } }).crew.payCents === null);
  ok('no plan and no days: said, not zero under plan', (() => { const n = job({}).crew; return n.plan === null && n.overDays === null && n.days === 0; })() && job({ crewDays: null }).crew.state === 'failed');
  const E = (f, have) => L.crewEntry(Object.assign({ date: '2026-12-20', name: 'Sam', people: 2 }, f), have || [], '2026-12-28');
  ok('an entry is the date, the name, the people, full or half; nothing else', JSON.stringify(E({ name: '  Sam   crew ', people: '3', half: true, hours: 9 })) === JSON.stringify({ ok: true, entry: { date: '2026-12-20', name: 'Sam crew', people: 3, half: true } }));
  ok('refused: no day, a day that isn\'t one, tomorrow, no name, no people, part of a person, the same crew twice on a day', [{ date: '' }, { date: '2026-02-30' }, { date: '2026-12-29' }, { name: ' ' }, { people: '' }, { people: 1.5 }, { people: 31 }].every((f) => E(f).ok === false && E(f).say) && E({}, [{ date: '2026-12-20', name: 'sam' }]).ok === false);
}

// ── the screen ──
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
function node() {
  const attrs = {}, cls = new Set();
  return { _h: '', hidden: false, on: {}, style: {}, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, f) => { if (f) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; }, setAttribute(k, v) { attrs[k] = v; }, getAttribute: (k) => attrs[k] || null, removeAttribute() {},
    appendChild(c) { c.parentNode = this; return c; }, removeChild(c) { c.parentNode = null; }, addEventListener(n, f) { (this.on[n] = this.on[n] || []).push(f); }, removeEventListener() {},
    contains: () => false, querySelector: () => null, querySelectorAll: () => [], closest: () => null };
}
const OWNER = { companyId: 'u1', role: 'company_admin', user_id: 'u1' };
async function screen(o) {
  o = Object.assign({ flag: true, claims: OWNER }, o);
  let impl = null, shell = null;
  const calls = [], toasts = [], store = {}, every = [], body = node();
  body.appendChild = (c) => { if (!shell) shell = c; c.parentNode = body; return c; };
  const est = EST('e1', { name: 'Roof <i>one</i>' });
  const T = {
    expenses: BILLS.map((e) => Object.assign({}, e, { receiptStoragePath: 'receipts/u1/' + e.id })),
    'leads/A/jobs': [{ id: 'j1' }], supplements: [SUP('s1', 1500)], 'companies/u1/crewDays': [{ id: 'd1', leadId: 'A', date: '2026-12-20', name: 'Sam & Lee', people: 3, half: false }],
    stripeLedger: [{ id: 'ch_1', kind: 'charge', status: 'succeeded', amountCents: 500000, feeCents: 14500, atMs: NOW - 30 * DAY, match: { leadId: 'A' } }],
  };
  const invoices = [PAID('i1', 5000, { jobId: 'j1', payments: [{ amount: 5000, at: at(30), stripeRef: 'ch_1' }] })];
  const w = {
    document: Object.assign(node(), { body, documentElement: node(), createElement: node, getElementById: () => null }),
    console: money.console, Date: Clock, navigator: { onLine: true, userAgent: 'x' }, localStorage: { getItem: () => null, setItem: (k, v) => { store[k] = v; } },
    addEventListener() {}, removeEventListener() {}, MutationObserver: class { observe() {} disconnect() {} }, setInterval: (f) => { every.push(f); return every.length; }, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    LayoutRegistry: require(path.join(ROOT, 'docs/pro/js/layout-system.js')), LayoutEngine: { implement: (id, x) => { impl = x; }, prefs: () => null, current: () => ({ id: 'profit' }), refresh() {} },
    db: {}, collection: (db, ...p) => p.join('/'), where: (f, op, v) => f + '=' + v, query: (c, ...q) => c + '?' + q.join('&'), doc: (db, ...p) => p.join('/'), serverTimestamp: () => 'now',
    getDocs: (q) => { calls.push('read ' + q); const n = q.split('?')[0]; return (o.down || []).indexOf(n) !== -1 ? Promise.reject(new Error('no')) : Promise.resolve({ docs: (T[n] || []).map((x) => ({ id: x.id, data: () => x })) }); },
    getDoc: (p) => { calls.push('read ' + p); return Promise.resolve({ exists: () => true, data: () => ({ crewDayRates: o.rates || {} }) }); },
    addDoc: (c, d) => { calls.push('add ' + c + ' ' + JSON.stringify(d)); return o.noSave ? Promise.reject(new Error('no')) : Promise.resolve({ id: 'd2' }); }, deleteDoc: (p) => { calls.push('delete ' + p); return Promise.resolve(); },
    ref: (s, p) => p, storage: {}, getDownloadURL: (p) => Promise.resolve('https://files.example/' + p), open: (u) => calls.push('open ' + u),
    NBDJobCostAudit: A, NBDMarginFloor: MF, NBDCustomerEstimateRows: R, NBDNumbers: { roleOf: (l) => l.role }, NBDStripeLedgerLogic: { customerQuery: (t, id) => [t, id], applyQuery: (q) => 'stripeLedger?companyId=' + q[0] + '&match.leadId=' + q[1] },
    NBDRevenue: Object.assign({}, RV, { loadInvoices: () => Promise.resolve(), cached: () => invoices, status: () => 'ok' }), InvoicePipeline: Object.assign({}, IP, { showInvoiceDetailModal: (id) => calls.push('invoice ' + id) }),
    NBDJobStatement: money.NBDJobStatement, NBDExternalInvoice: money.NBDExternalInvoice, NBDFlags: { enabled: (n) => n === 'jobProfitStack' && o.flag },
    ScriptLoader: { loadBundle: () => Promise.resolve(), load: (f) => { calls.push('load ' + f); if (/layouts\/job-stack[^/]*\.js/.test(f)) vm.runInContext(read('docs/pro/' + f.split('?')[0]), w); return Promise.resolve(); } },
    CSS: { escape: (s) => s }, _leads: [Object.assign({}, LEAD, { changeOrders: [CO(1000)] })], _leadsLoaded: true, _estimates: [est], _user: { uid: 'u1' }, _userClaims: o.claims, showToast: (m) => toasts.push(m),
  };
  w.window = w;
  vm.createContext(w);
  ['kit', 'profit-logic', 'profit'].forEach((f) => vm.runInContext(read('docs/pro/js/layouts/' + f + '.js'), w));
  w.NBDLayoutKit.leadName = (l) => l.name;
  impl.mount();
  await settle();
  const press = async (x) => { const t = { getAttribute: (k) => (k in x ? x[k] : null) }; t.closest = () => t; shell.on.click.forEach((f) => f({ target: t, preventDefault() {} })); await settle(); };
  return { w, calls, toasts, store, impl, html: () => shell.innerHTML, press, T,
    open: () => press({ 'data-jp': 'job', 'data-id': 'A' }), act: (a, to) => press({ 'data-jp': 'stack', 'data-act': a, 'data-to': to || a, 'data-id': 'A' }),
    type: (k, v) => (w.document.on.input || []).forEach((f) => f({ target: { value: v, getAttribute: (n) => (n === 'data-jk-field' ? k : null) } })), async tick() { every.forEach((f) => f()); await settle(); } };
}
const text = (h) => h.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

(async () => {
  console.log('\n6. the screen');
  {
    const off = await screen({ flag: false }); await off.open();
    ok('off: the same planned and spent bars, no new file, no new read', /jp-bars/.test(off.html()) && !/jk-/.test(off.html()) && !off.calls.some((c) => /^load/.test(c)) && off.calls.filter((c) => /^read/.test(c)).join() === 'read expenses?companyId=u1', off.calls.join());
    await off.act('add'); ok('off: its buttons do nothing', !off.calls.some((c) => /^(add|delete)/.test(c)));

    const p = await screen({ rates: { one: 100 } });
    ok('on, nothing opened: no new file and no new read yet', !off.calls.concat(p.calls).some((c) => /^load|supplements|crewDays|stripeLedger/.test(c)));
    await p.open();
    const t = text(p.html());
    ok('on: money in, money out, what\'s left, crew days, in that order', ['Money in|', 'Signed estimate|', 'Approved change orders|', 'Approved supplements|', 'Approved total|', 'Collected so far|', 'Still owed|', 'Money out|', 'Materials|', 'Crew and subs|', 'Card processing fees|', 'What’s left|', 'So far|', 'When all of it is in|', 'Crew days|'].reduce((i, k) => (i < 0 ? i : t.indexOf(k, i)), 0) > 0, t);
    ok('the figures: $12,500 approved, $5,000 in, $7,500 owed, fee $145', /Approved total\|\$12,500\|/.test(t) && /Collected so far\|1 entry\|\$5,000\|/.test(t) && /Still owed\|\$7,500 not invoiced yet\|\$7,500\|/.test(t) && /Card processing fees\|from Stripe’s own records\|\$145\|/.test(t), t);
    ok('both answers are labelled, in dollars and as a share of the approved total', /So far\|collected minus spent, -5.2% of the approved total\|-\$645\|/.test(t) && /When all of it is in\|the full approved total collected, planned costs spent, 54.8% of the approved total\|\$6,855\|/.test(t), t);
    ok('every row is a button that says whether it is open', (p.html().match(/class="jk-head"[^>]*aria-expanded="false"/g) || []).length >= 9);
    await p.act('row', 'signed'); ok('signed estimate opens to the estimate, its name escaped', /Roof &lt;i&gt;one/.test(p.html()) && !/<i>one/.test(p.html()));
    await p.act('row', 'collected'); ok('collected opens to the payments, each to its invoice', /data-act="invoice"[^>]*data-to="i1"/.test(p.html()) && !/Roof &lt;/.test(p.html()));
    await p.act('invoice', 'i1'); ok('that button opens the CRM\'s own invoice', p.calls.indexOf('invoice i1') !== -1);
    await p.act('row', 'materials'); await p.act('receipt', 'materials3000');
    ok('materials opens to the costs, each to its receipt', p.calls.indexOf('open https://files.example/receipts/u1/materials3000') !== -1);
    await p.act('row', 'change'); ok('change orders open to the list and to where they are kept', /Extra vent/.test(p.html()) && /data-jp="goto" data-to="catchup"/.test(p.html()));
    ok('no handlers or inline styles in what it draws', !/\son[a-z]+=|style="/.test(p.html()));

    await p.act('row', 'days'); ok('crew days: who and how many, at the company\'s rate as a check only', /Sam &amp; Lee/.test(p.html()) && /3 people/.test(p.html()) && /own crew day rates that is \$300/.test(p.html()));
    await p.act('add'); ok('adding with nothing typed: asked for, nothing written', p.toasts.length === 1 && !p.calls.some((c) => /^add/.test(c)));
    p.type('name', 'Sam & Lee'); p.type('people', '2'); p.type('date', '2026-12-22'); p.type('half', '1');
    await p.act('add');
    ok('a crew day is written to the company\'s own list: date, name, people, half, who and when', p.calls.filter((c) => /^add/.test(c)).join() === 'add companies/u1/crewDays ' + JSON.stringify({ leadId: 'A', date: '2026-12-22', name: 'Sam & Lee', people: 2, half: true, createdAt: 'now', createdBy: 'u1' }) && /Crew days on the job[^$]*?<span class="jk-amt">1\.5</.test(p.html()), p.calls.filter((c) => /^add/.test(c)).join());
    await p.act('arm', 'd1'); ok('removing asks once more', /Yes, remove/.test(p.html()) && !p.calls.some((c) => /^delete/.test(c)));
    await p.act('gone', 'd1'); ok('then removes that one', p.calls.indexOf('delete companies/u1/crewDays/d1') !== -1 && !/3 people/.test(p.html()));
    ok('nothing is kept on the device', Object.keys(p.store).length === 0);

    const f = await screen({ noSave: true }); await f.open(); f.type('name', 'Sam'); f.type('people', '2'); await f.act('add');
    ok('a save that fails: said, and what was typed is still there', /didn’t save/.test(f.toasts.join()) && /value="Sam"/.test(f.html()));
    const d = await screen({ down: ['supplements', 'stripeLedger', 'companies/u1/crewDays'] }); await d.open(); const dt = text(d.html());
    ok('what didn\'t load is said, with no total and a way to try again', /Approved total\|[^|]*didn’t load[^|]*\|Not known/.test(dt) && /Card processing fees\|[^|]*didn’t load[^|]*\|Not known/.test(dt) && /Crew days on the job\|[^|]*load\.\|Not known/.test(dt) && /When all of it is in\|[^|]*no approved total/.test(dt) && /data-act="retry"/.test(d.html()), dt);

    for (const role of ['sales_rep', 'manager', 'viewer', 'crew', 'company_admin']) {
      const s = await screen({ claims: { companyId: 'c9', role, user_id: 'u1' } });
      await s.open(); await s.act('add'); await s.act('gone', 'd1');
      ok(role + ' who isn\'t the owner: nothing loaded, read or written, no figure', s.calls.length === 0 && !/\$\d|jk-/.test(s.html()), s.calls.join());
    }
    const g = await screen(); await g.open(); g.w._userClaims = { companyId: 'c9', role: 'sales_rep', user_id: 'u1' }; const n = g.calls.length;
    await g.act('add'); await g.act('gone', 'd1'); await g.tick();
    ok('the login stops being the owner\'s with a job open: every figure goes and nothing is written', !/\$\d|jk-|Sam/.test(g.html()) && g.calls.length === n, g.calls.slice(n).join());
  }

  console.log('\n7. words, files, rules');
  {
    const src = kit.stripJsComments(read('docs/pro/js/layouts/job-stack.js') + read('docs/pro/js/layouts/job-stack-logic.js'));
    ok('crews are subcontractors: no hours worked, no employee, no clock, no location', !/employee|hours? worked|clock(ed|ing)? (in|out)|time ?sheet|geoloc|payroll/i.test(src));
    ok('no rate, target or price is written into it', !/\$\d{2,}/.test(src));
    ok('it writes crew days and nothing else, sends nothing, keeps nothing', (src.match(/\b(addDoc|deleteDoc)\(/g) || []).length === 2 && (src.match(/W\.db, 'companies', [^;]{1,12}, 'crewDays'/g) || []).length === 3 && !/\b(setDoc|updateDoc|httpsCallable|fetch|localStorage|sessionStorage|console)\b/.test(src));
    const css = kit.cssRules(read('docs/pro/css/layouts/job-stack.css'));
    ok('its stylesheet touches this screen only, with no fixed colour and no text under 12 px', css.length > 20 && css.every((r) => r.selectors.every((s) => /^html\[data-layout="profit"\]/.test(s))) && !css.some((r) => Object.keys(r.decls).some((k) => /#[0-9a-f]{3,8}\b/i.test(String(r.decls[k])) || (k === 'font-size' && parseFloat(r.decls[k]) < 12))));
    const used = (read('docs/pro/js/layouts/profit.js') + read('docs/pro/js/layouts/job-stack.js')).match(/'(?:js|css)\/[^']+\?v=\d+'/g) || [];
    ok('every file it asks for is there', used.length === 6 && used.every((f) => fs.existsSync(path.join(ROOT, 'docs/pro', f.slice(1).split('?')[0]))), used.join());
    const rule = /match \/crewDays\/\{dayId\} \{[\s\S]*?allow update: if false;/.exec(read('firestore.rules'));
    ok('the rule: the same people as the agreed sub pay, never edited, no other field', !!rule && /notViewer\(\)/.test(rule[0]) && /isCompanyStaff\(\)/.test(rule[0]) && /hasOnly\(\['leadId', 'date', 'name', 'people', 'half', 'createdAt', 'createdBy'\]\)/.test(rule[0]));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
