#!/usr/bin/env node
/**
 * tests/external-invoices-ar-2026-12-16.test.js — invoices made outside the
 * CRM, linked into A/R (Joe, 2026-12-16, board J-024).
 *
 * Acceptance:
 *   1. Joe can link an outside invoice (number, amount, date, PDF link) to a
 *      customer; it is written to the invoices collection marked
 *      source:'external', money in cents, shaped so the /invoices create rule
 *      takes it (no money on it at birth).
 *   2. Linked invoices count in A/R: Money's Outstanding, aging buckets and
 *      Collections queue, and the customer's Total Owed.
 *   3. No duplicate: the same number on the same customer (linked or CRM) is
 *      one invoice; a CRM invoice made later for the job opens / credits the
 *      linked one; a CRM copy with the same number shadows the linked one.
 *   4. A/R list with five age buckets (current, 1–30, 31–60, 61–90, over 90);
 *      a linked invoice with no due date ages from its invoice date.
 *   5. The "Won — no invoice yet" offer does not show once one is linked.
 *   6. Nothing is sent: linking makes one write; the server's overdue task
 *      skips linked invoices; the manual Remind names the linked number.
 *
 * Runs the real files in a vm (or require for the server ones). Made-up
 * customers and amounts. Zero deps.
 * Run: node tests/external-invoices-ar-2026-12-16.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const JS = (f) => path.join(ROOT, 'docs/pro/js', f);
const load = (p) => fs.readFileSync(p, 'utf8');
let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const XI = require(JS('external-invoice.js'));

// The money dashboard + the overdue rule, in one sandbox (as dashboard.html loads them).
function moneyDashboard() {
  const win = { addEventListener() {}, location: { pathname: '/pro/dashboard' } };
  win.window = win;
  const doc = { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; } };
  win.document = doc;
  const ctx = vm.createContext({ window: win, document: doc, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON });
  vm.runInContext(load(JS('ky-insurance-law.js')), ctx, { filename: 'ky-insurance-law.js' });
  vm.runInContext(load(JS('external-invoice.js')), ctx, { filename: 'external-invoice.js' });
  vm.runInContext(load(JS('money-dashboard.js')), ctx, { filename: 'money-dashboard.js' });
  return { MD: win.MoneyDashboard, win, doc };
}

(async function () {
  console.log('\n1. Linking: the values and the invoice doc');
  {
    const r = XI.normalizeLink({ number: '  #nbd-0128 ', amount: '$1,250.29', invoiceDate: '2026-11-02', dueDate: '2026-11-16', pdfUrl: 'https://drive.google.com/file/d/abc/view' });
    ok('a full link normalizes', r.value && r.value.number === '#nbd-0128' && r.value.key === 'NBD-0128', JSON.stringify(r));
    ok('…amount in cents from the digits ($1,250.29 → 125029)', r.value && r.value.amountCents === 125029);
    ok('…0.29 does not lose a cent to float math', XI.normalizeLink({ number: 'A', amount: '0.29', invoiceDate: '2026-11-02' }).value.amountCents === 29);
    ok('number required', XI.normalizeLink({ amount: '5', invoiceDate: '2026-11-02' }).field === 'number');
    ok('amount required and > $0', XI.normalizeLink({ number: 'A', invoiceDate: '2026-11-02' }).field === 'amount'
      && XI.normalizeLink({ number: 'A', amount: '0', invoiceDate: '2026-11-02' }).field === 'amount'
      && XI.normalizeLink({ number: 'A', amount: '12.345', invoiceDate: '2026-11-02' }).field === 'amount');
    ok('invoice date required and real', XI.normalizeLink({ number: 'A', amount: '5' }).field === 'invoiceDate'
      && XI.normalizeLink({ number: 'A', amount: '5', invoiceDate: '2026-02-30' }).field === 'invoiceDate');
    ok('a due date before the invoice date is refused', XI.normalizeLink({ number: 'A', amount: '5', invoiceDate: '2026-11-02', dueDate: '2026-11-01' }).field === 'dueDate');
    ok('PDF link must be https (javascript:, http: and bare text refused)',
      ['javascript:alert(1)', 'http://x.com/a.pdf', 'drive link', 'https://'].every((u) => XI.normalizeLink({ number: 'A', amount: '5', invoiceDate: '2026-11-02', pdfUrl: u }).field === 'pdfUrl'));
    ok('PDF link is optional', XI.normalizeLink({ number: 'A', amount: '5', invoiceDate: '2026-11-02' }).value.pdfUrl === '');

    const now = new Date(2026, 11, 16, 9);
    const d = XI.buildDoc(r.value, { leadId: 'L1', jobId: 'j1', companyId: 'co1', uid: 'u1', customerName: 'Pat Q', now });
    ok('doc is marked source:external with its number', d.source === 'external' && d.externalNumber === '#nbd-0128' && d.externalKey === 'NBD-0128' && d.invoiceNumber === '#nbd-0128');
    ok('doc money: cents kept, total / balanceDue the same figure in dollars', d.externalAmountCents === 125029 && d.total === 1250.29 && d.balanceDue === 1250.29);
    ok('doc carries the PDF link, invoice date and a local-noon due date',
      d.externalPdfUrl === 'https://drive.google.com/file/d/abc/view' && d.invoiceDate === '2026-11-02'
      && d.dueDate instanceof Date && d.dueDate.getDate() === 16 && d.dueDate.getHours() === 12);
    // The /invoices create rule (firestore.rules): createdBy = writer, companyId set, payments empty,
    // status not paid / sending, amountPaid 0, no paidAt / lastPaymentAt, no backfill mark, no supplements.
    ok('doc satisfies the /invoices create rule\'s money gates',
      d.createdBy === 'u1' && d.companyId === 'co1' && Array.isArray(d.payments) && d.payments.length === 0
      && d.status === 'sent' && d.amountPaid === 0 && !('paidAt' in d) && !('lastPaymentAt' in d)
      && String(d.source).toLowerCase() !== 'backfill' && !('backfilled' in d) && !('supplementIds' in d) && !('refunds' in d));
    ok('doc names the lead and job it bills', d.leadId === 'L1' && d.jobId === 'j1');
    ok('no due date → dueDate null (it ages from the invoice date)', XI.buildDoc(XI.normalizeLink({ number: 'A', amount: '5', invoiceDate: '2026-11-02' }).value, { uid: 'u1' }).dueDate === null);
    ok('doc id: ext_<lead>_<NUMBER>, safe characters only', XI.docIdFor('L1', '#nbd 0128/x') === 'ext_L1_NBD-0128-X' && XI.docIdFor('L1', 'A', 2) === 'ext_L1_A_2');
  }

  console.log('\n2. One invoice, once (dedupe on link)');
  {
    const vals = { number: 'NBD-0415', amount: '900', invoiceDate: '2026-12-01' };
    const run = async (existing) => {
      const writes = [];
      const res = await XI.linkInvoice('L1', vals, { uid: 'u1', companyId: 'u1' }, {
        loadInvoices: async () => existing, write: async (id, doc) => { writes.push({ id, doc }); }, now: new Date(2026, 11, 16),
      });
      return { res, writes };
    };
    const a = await run([]);
    ok('nothing on file → one invoice written at ext_L1_NBD-0415', a.res.status === 'linked' && a.writes.length === 1 && a.writes[0].id === 'ext_L1_NBD-0415');
    const b = await run([{ id: 'ext_L1_NBD-0415', leadId: 'L1', source: 'external', externalNumber: ' nbd-0415', status: 'sent', total: 900 }]);
    ok('the same number already linked (case / spaces ignored) → duplicate, nothing written', b.res.status === 'duplicate' && b.writes.length === 0);
    const c = await run([{ id: 'crm1', leadId: 'L1', status: 'sent', total: 900, stripeInvoiceNumber: 'NBD-0415' }]);
    ok('a CRM invoice with that number → duplicate, nothing written', c.res.status === 'duplicate' && c.res.invoice.id === 'crm1' && c.writes.length === 0);
    const e = await run([{ id: 'crm2', leadId: 'L1', status: 'sent', total: 900, paper: { invoice: { instanceId: 'NBD-0415' } } }]);
    ok('…also when the number is the filed NBD-500\'s', e.res.status === 'duplicate' && e.writes.length === 0);
    const v = await run([{ id: 'ext_L1_NBD-0415', leadId: 'L1', source: 'external', externalNumber: 'NBD-0415', status: 'void', total: 900 }]);
    ok('a voided link keeps its record: the new link takes ext_L1_NBD-0415_2', v.res.status === 'linked' && v.writes.length === 1 && v.writes[0].id === 'ext_L1_NBD-0415_2');
    const bad = await run(null);
    ok('a bad value never writes', (await XI.linkInvoice('L1', { number: '' }, {}, { loadInvoices: async () => [], write: async () => { throw new Error('should not write'); } })).status === 'error');
    let threw = 0;
    const unread = await XI.linkInvoice('L1', vals, {}, { loadInvoices: async () => { throw new Error('denied'); }, write: async () => { threw++; } });
    ok('cannot read the customer\'s invoices → refuses rather than risk a duplicate', unread.status === 'error' && threw === 0);
    ok('(null list reads as none)', bad.res.status === 'linked');
  }

  console.log('\n3. A CRM invoice made later for the job opens or credits the linked one');
  {
    process.env.NBD_OWNER_UID = process.env.NBD_OWNER_UID || 'OWNER';
    const IFE = require(path.join(ROOT, 'functions/invoice-from-estimate.js'));
    const linked = XI.buildDoc(XI.normalizeLink({ number: 'NBD-0416', amount: '9240', invoiceDate: '2026-12-01' }).value,
      { leadId: 'L1', jobId: 'j1', uid: 'u1', companyId: 'u1', now: new Date(2026, 11, 2) });
    linked.id = 'ext_L1_NBD-0416';
    const full = IFE.planJobInvoice(924000, [linked], 'j1');
    ok('the linked invoice bills the whole job → Create Invoice opens it (no second bill)', full.action === 'open' && full.invoiceId === 'ext_L1_NBD-0416', JSON.stringify(full));
    const part = IFE.planJobInvoice(1200000, [linked], 'j1');
    ok('a bigger job → the new invoice credits the linked one ("Less deposit invoiced")',
      part.action === 'create' && part.creditCents === 924000 && part.credits[0].invoiceId === 'ext_L1_NBD-0416', JSON.stringify(part));
  }

  console.log('\n4. A CRM copy with the same number counts once (shadowing)');
  {
    const ids = XI.shadowedExternalIds([
      { id: 'x1', leadId: 'L1', source: 'external', externalNumber: 'NBD-0128', status: 'sent' },
      { id: 'c1', leadId: 'L1', status: 'sent', stripeInvoiceNumber: 'nbd-0128' },
      { id: 'x2', leadId: 'L2', source: 'external', externalNumber: 'NBD-0128', status: 'sent' },
      { id: 'x3', leadId: 'L3', source: 'external', externalNumber: 'Q-7', status: 'sent' },
      { id: 'x4', leadId: 'L3', source: 'external', externalNumber: 'q-7', status: 'sent' },
      { id: 'x5', leadId: 'L4', source: 'external', externalNumber: 'Z-1', status: 'sent' },
      { id: 'c5', leadId: 'L4', status: 'void', invoiceNumber: 'Z-1' },
    ]);
    ok('a linked invoice the CRM also has on that customer is shadowed', ids.x1 === true);
    ok('the same number on another customer is not', !ids.x2);
    ok('of two linked copies on one customer, the second is shadowed', !ids.x3 && ids.x4 === true);
    ok('a VOID CRM invoice with the number shadows nothing', !ids.x5);
  }

  console.log('\n5. Money: linked invoices count in A/R, five age buckets');
  {
    const { MD, doc } = moneyDashboard();
    const NOW = new Date(2026, 11, 16, 12);
    const ago = (n) => new Date(NOW.getTime() - n * 86400000);
    const day = (n) => { const d = ago(n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const m = MD.computePnL({
      year: 2026, now: NOW, expenses: [], suppliers: [],
      leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Q' }, { id: 'L2', firstName: 'Sam', lastName: 'R' }],
      invoices: [
        { id: 'crmA', leadId: 'L2', status: 'sent', total: 100, balanceDue: 100, dueDate: ago(10) },
        { id: 'ext_L1_NBD-0128', leadId: 'L1', source: 'external', externalNumber: 'NBD-<b>0128', invoiceDate: day(75), dueDate: null,
          status: 'sent', total: 400, balanceDue: 400, externalAmountCents: 40000, externalPdfUrl: 'https://drive.google.com/x' },
        { id: 'ext_L1_OLD', leadId: 'L1', source: 'external', externalNumber: 'OLD', invoiceDate: day(200), dueDate: ago(120),
          status: 'sent', total: 50, balanceDue: 50, externalPdfUrl: 'javascript:alert(1)' },
        { id: 'ext_L2_S1', leadId: 'L2', source: 'external', externalNumber: 'S1', invoiceDate: day(5), status: 'sent', total: 700, balanceDue: 700 },
        { id: 'crmS1', leadId: 'L2', status: 'sent', total: 700, balanceDue: 700, stripeInvoiceNumber: 'S1', dueDate: ago(-3) },
      ],
    });
    ok('Outstanding counts the linked invoices once ($100 + $400 + $50 + the $700 CRM copy, not $700 twice)', m.outstandingCents === 125000, String(m.outstandingCents));
    ok('a linked invoice with no due date ages from its invoice date (75 days → 61–90)', m.agingCents.d61_90 === 40000, JSON.stringify(m.agingCents));
    ok('120 days past due → over 90', m.agingCents.d91_plus === 5000, JSON.stringify(m.agingCents));
    ok('1–30 and current as before', m.agingCents.d1_30 === 10000 && m.agingCents.current === 70000, JSON.stringify(m.agingCents));
    ok('the shadowed linked copy is not in the queue', m.collectionsQueue.every((q) => q.id !== 'ext_L2_S1') && m.collectionsQueue.length === 4);
    const q = m.collectionsQueue.find((x) => x.id === 'ext_L1_NBD-0128');
    ok('queue row knows it was billed outside the CRM, its number and PDF link', q && q.external === true && q.number === 'NBD-<b>0128' && q.pdfUrl === 'https://drive.google.com/x' && q.daysPastDue === 75);
    ok('a non-https PDF link never reaches the row', m.collectionsQueue.find((x) => x.id === 'ext_L1_OLD').pdfUrl === '');

    const bd = MD.computePnL({ year: 2026, now: NOW, expenses: [], suppliers: [], leads: [],
      invoices: [0, 1, 30, 31, 60, 61, 90, 91].map((n) => ({ id: 'b' + n, status: 'sent', total: 10, balanceDue: 10, dueDate: ago(n) })) });
    const b = (id) => bd.collectionsQueue.find((x) => x.id === id).bucket;
    ok('bucket edges: 0 current · 1,30 → 1–30 · 31,60 → 31–60 · 61,90 → 61–90 · 91 → over 90',
      b('b0') === 'current' && b('b1') === 'd1_30' && b('b30') === 'd1_30' && b('b31') === 'd31_60' && b('b60') === 'd31_60'
      && b('b61') === 'd61_90' && b('b90') === 'd61_90' && b('b91') === 'd91_plus');
    ok('pure bucket helper agrees', XI.ageBucket(0) === 'current' && XI.ageBucket(90) === 'd61_90' && XI.ageBucket(91) === 'd91_plus');

    const scrollEl = { innerHTML: '' };
    doc.querySelector = (sel) => (sel === '#view-money .view-scroll' ? scrollEl : null);
    MD.render(m);
    const h = scrollEl.innerHTML;
    ok('the A/R list shows 61–90 Days and Over 90 Days tiles', h.indexOf('>61–90 Days</div>') >= 0 && h.indexOf('>Over 90 Days</div>') >= 0 && h.indexOf('60+ Days') < 0);
    ok('the linked row says "billed outside the CRM" with its number, escaped', h.indexOf('invoice NBD-&lt;b&gt;0128 · billed outside the CRM · invoiced ') >= 0 && h.indexOf('NBD-<b>0128') < 0);
    ok('…and opens its PDF', h.indexOf('href="https://drive.google.com/x"') >= 0 && h.indexOf('javascript:alert') < 0);
  }

  console.log('\n6. The customer\'s Invoices panel counts it in Total Owed');
  {
    const UI = load(JS('customer-tasks-ui.js'));
    const S0 = UI.indexOf('window.loadInvoices = async function');
    const S1 = UI.indexOf('\n};\n', S0);
    const SIctx = { window: {}, document: { readyState: 'loading', addEventListener() {} }, console, setTimeout };
    vm.createContext(SIctx);
    vm.runInContext(load(JS('customer-stage-invoice.js')), SIctx);
    const SI = SIctx.window.NBDCustomerStageInvoice;
    async function panel(invs, extra) {
      const el = { innerHTML: '' };
      const ctx = { console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
        document: { getElementById: (id) => (id === 'invoiceList' ? el : { innerHTML: '' }), querySelector: () => null }, window: {} };
      Object.assign(ctx.window, {
        auth: { currentUser: { uid: 'u1' } }, db: {}, _userClaims: {}, _customerId: 'L1',
        collection: () => ({}), query: () => ({}), where: () => ({}),
        getDocs: async () => ({ docs: invs.map((d) => ({ id: d.id, data: () => Object.assign({}, d) })) }),
        nbdTitleCount: () => {},
      }, extra || {});
      vm.createContext(ctx);
      vm.runInContext(UI.slice(S0, S1 + 3), ctx);
      await ctx.window.loadInvoices('L1');
      return el.innerHTML;
    }
    const owed = (html) => { const m = /Total Owed<\/div>\s*<div class="summary-value">([^<]*)/.exec(html); return m ? m[1] : null; };
    const linked = { id: 'ext_L1_NBD-0128', leadId: 'L1', source: 'external', externalNumber: 'NBD-0128', description: 'Invoice NBD-0128',
      invoiceDate: '2026-11-02', status: 'sent', total: 1250, balanceDue: 1250, externalPdfUrl: 'https://drive.google.com/x' };
    const lead = { id: 'L1', externalInvoice: { number: 'nbd-0128', date: '2026-11-02', amountCents: 125000 } };
    let h = await panel([linked], { _currentLead: lead, NBDCustomerStageInvoice: SI, NBDExternalInvoice: XI });
    ok('a linked invoice counts in Total Owed', owed(h) === '$1,250.00', owed(h));
    ok('…labelled "Billed outside the CRM" with its PDF link', h.indexOf('data-linked-invoice') >= 0 && h.indexOf('data-linked-pdf') >= 0 && h.indexOf('href="https://drive.google.com/x"') >= 0);
    ok('…Edit Info\'s outside invoice with the same number is not listed (or counted) a second time', h.indexOf('data-external-invoice') < 0);
    ok('the panel offers "Link outside invoice"', h.indexOf('data-action="NBDCustomerInvoices.linkExternal"') >= 0);
    h = await panel([linked, { id: 'crm1', leadId: 'L1', status: 'sent', total: 1250, balanceDue: 1250, stripeInvoiceNumber: 'NBD-0128' }], { NBDExternalInvoice: XI });
    ok('a CRM invoice with the same number → owed once ($1,250, not $2,500)', owed(h) === '$1,250.00' && h.indexOf('data-linked-dup') >= 0, owed(h));
    let loaded = null;
    h = await panel([linked], { ScriptLoader: { load: async (u) => { loaded = u; } } });
    ok('the panel loads the helper itself when a linked invoice is on file', loaded === 'js/external-invoice.js?v=1', String(loaded));
    h = await panel([]);
    ok('with no invoices the empty state still offers the link', h.indexOf('No invoices yet') >= 0 && h.indexOf('NBDCustomerInvoices.linkExternal') >= 0);
  }

  console.log('\n7. "Won — no invoice yet" stays quiet once one is linked');
  {
    const CP = load(JS('crm-pipeline.js'));
    const lift = (src, name) => {
      const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
      const m = re.exec(src);
      if (!m) return '';
      let i = src.indexOf('{', m.index), depth = 0;
      for (let j = i; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(m.index, j + 1); } }
      return '';
    };
    async function offer(invoiceDocs) {
      const rec = { toasts: [] };
      const sb = {
        window: {
          db: {}, _user: { uid: 'u1' }, _userClaims: {},
          collection: (db, c) => c, where: (f, op, v) => [f, v], limit: (n) => ({ limit: n }), query: (c, ...parts) => parts,
          getDocs: async (parts) => { const f = parts.filter(Array.isArray); const hit = invoiceDocs.filter((d) => f.every(([k, v]) => d[k] === v)); return { empty: !hit.length, docs: hit }; },
          InvoicePipeline: { createInvoiceUI() {} },
        },
        showToast: (o) => rec.toasts.push(o), console: { warn() {}, log() {} },
      };
      vm.createContext(sb);
      vm.runInContext(lift(CP, '_externallyInvoiced') + '\n' + lift(CP, '_leadHasInvoice') + '\n' + lift(CP, '_offerInvoiceOnWin') + '\nglobalThis.__o = _offerInvoiceOnWin;', sb);
      rec.ret = await sb.__o({ id: 'L1', firstName: 'Pat' });
      return rec;
    }
    const none = await offer([]);
    ok('control: won with nothing on file → the offer shows', none.ret === true && none.toasts.length === 1);
    const linked = XI.buildDoc(XI.normalizeLink({ number: 'NBD-0128', amount: '400', invoiceDate: '2026-11-02' }).value, { leadId: 'L1', uid: 'u1', companyId: 'u1' });
    const r = await offer([linked]);
    ok('won with a linked outside invoice → no offer', r.ret === false && r.toasts.length === 0);
  }

  console.log('\n8. Nothing is sent');
  {
    const O = require(path.join(ROOT, 'functions/invoice-overdue-logic.js'));
    const nowMs = Date.parse('2026-12-16T15:00:00Z');
    const base = { id: 'i1', leadId: 'L1', status: 'sent', total: 400, balanceDue: 400, dueDate: '2026-11-01' };
    const lead = { firstName: 'Pat' };
    ok('control: a CRM invoice 45 days past due gets the internal overdue task', O.decideOverdue(base, lead, nowMs).due === true);
    const x = O.decideOverdue(Object.assign({}, base, { source: 'external' }), lead, nowMs);
    ok('a linked outside invoice gets no automatic task (linking starts no reminder)', x.due === false && x.reason === 'external');

    const R = require(JS('invoice-reminder.js'));
    const rem = R.buildReminder({ status: 'sent', total: 400, balanceDue: 400, source: 'external', externalNumber: 'NBD-0128', dueDate: '2026-11-01' },
      { firstName: 'Pat' }, { company: 'Acme Roofing', now: new Date(2026, 11, 16), holdFn: () => ({}) });
    ok('the manual Remind draft (only sent on a tap) names the linked number', rem.text.indexOf('invoice NBD-0128 for $400.00') >= 0, rem.text);

    let writes = 0;
    const res = await XI.linkInvoice('L1', { number: 'N-1', amount: '5', invoiceDate: '2026-12-01' }, { uid: 'u1' },
      { loadInvoices: async () => [], write: async () => { writes++; } });
    ok('linking is exactly one invoice write, nothing else', res.status === 'linked' && writes === 1);
    const src = load(JS('external-invoice.js')).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    ok('external-invoice.js calls no send path (sendSMS, sendEmail, Stripe, fetch)', !/sendSMS|sendEmail|stripe\.|stripe\(|createPaymentLink|fetch\(|httpsCallable/i.test(src));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
