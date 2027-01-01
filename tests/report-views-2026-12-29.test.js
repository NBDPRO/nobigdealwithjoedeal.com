#!/usr/bin/env node
/*
 * report-views-2026-12-29.test.js: one Reports page with tabs, and My views (flag reportsPage, off).
 *
 *   - every figure in a view equals the module its own screen uses (payments, owed, jobs, profit, expenses);
 *   - costs: only the owner can run, save or be offered a view with costs, and firestore.rules holds the same lists;
 *   - dates, grouping, averages, "not known" is never $0, the spreadsheet guard;
 *   - the page: panels already there are shown under a tab, never drawn again; a report whose switch is off has no card.
 *
 * Every customer and amount is made up. Zero deps. Run: node tests/report-views-2026-12-29.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('Reports page and My views');
const vm = require('vm');
const JS = '../docs/pro/js/';
const L = require(JS + 'report-views-logic.js');
const N = require(JS + 'numbers-logic.js');
const A = require(JS + 'job-cost-audit-logic.js');
const law = require(JS + 'ky-insurance-law.js');

// The browser-only modules, run for real.
const win = { addEventListener() {}, dispatchEvent() {}, document: {} };
win.window = win;
const box = vm.createContext(Object.assign(win, { console, setTimeout, Date, CustomEvent: function () {} }));
['collected-revenue.js', 'expense-config.js', 'customer-estimate-rows.js', 'external-invoice.js'].forEach((f) => { try { vm.runInContext(K.read('docs/pro/js/' + f), box, { filename: f }); } catch (e) { ok(f + ' runs', false, e.message); } });
const R = win.NBDRevenue, EC = win.ExpenseConfig, ER = win.NBDCustomerEstimateRows;
const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const NOW = at(2027, 3, 15);

const leads = [
  { id: 'a', userId: 'u1', firstName: 'Pat', lastName: 'Example', address: '1 Sample St', stage: 'closed', source: 'thumbtack', soldTier: 'better', jobType: 'cash', jobValue: 1000, createdAt: at(2027, 1, 5), closedAt: at(2027, 1, 20) },
  { id: 'b', userId: 'u2', firstName: 'Lee', lastName: 'Madeup', stage: 'install_in_progress', source: 'Referral', jobType: 'insurance', claimNumber: 'X1', jobValue: 3000, createdAt: at(2027, 2, 3), closedAt: at(2027, 2, 10) },
  { id: 'c', userId: 'u1', firstName: '=SUM(A1)', lastName: '', stage: 'lost', lostReason: 'too expensive', source: 'yelp', createdAt: at(2027, 3, 1) },
  { id: 'd', userId: 'u1', firstName: 'Sam', lastName: 'Sample', stage: 'closed', source: 'yelp', jobType: 'cash', jobValue: 500, createdAt: at(2027, 3, 2), closedAt: at(2027, 3, 9) },
  { id: 'x', deleted: true, firstName: 'Gone' }, { id: 'p', isProspect: true, firstName: 'Door' },
];
const invoices = [
  { id: 'i1', leadId: 'a', invoiceNumber: 'T-1', status: 'paid', total: 1000, balanceDue: 0, createdAt: at(2027, 1, 21), payments: [{ amount: 400, at: at(2027, 1, 22) }, { amount: 600, at: at(2027, 2, 2) }] },
  { id: 'i2', leadId: 'b', invoiceNumber: 'T-2', status: 'sent', total: 3000, balanceDue: 2000, createdAt: at(2027, 2, 11), payments: [{ amount: 1000, at: at(2027, 2, 12) }] },
  { id: 'i3', leadId: 'd', status: 'draft', total: 500, balanceDue: 500, createdAt: at(2027, 3, 9) },
  { id: 'i4', leadId: 'a', status: 'paid', total: 100, balanceDue: 0, createdAt: at(2027, 2, 1), payments: [{ amount: 100, at: at(2027, 2, 3) }], refunds: [{ amount: 50, at: at(2027, 3, 3) }] },
  { id: 'i5', deleted: true, total: 999, payments: [{ amount: 999, at: at(2027, 3, 3) }] },
];
const expenses = [
  { id: 'e1', leadId: 'a', costType: 'direct', category: 'materials', supplier: 'Sample Supply', amountCents: 20000, taxCents: 1000, date: at(2027, 1, 18) },
  { id: 'e2', leadId: 'a', costType: 'direct', category: 'subcontractor', supplier: 'Made Up Crew', amountCents: 30000, date: at(2027, 1, 19) },
  { id: 'e3', costType: 'overhead', category: 'fuel', supplier: 'Sample Supply', amountCents: 5000, date: at(2027, 3, 4) },
  { id: 'e4', leadId: 'a', costType: 'direct', category: 'materials', entryType: 'credit', supplier: 'Sample Supply', amountCents: 2000, date: at(2027, 2, 1) },
  { id: 'e5', deleted: true, amountCents: 99999, date: at(2027, 3, 4) },
];
const estimates = [
  { id: 's1', leadId: 'a', name: 'Roof', grandTotal: 1000, createdAt: at(2027, 1, 6), sharedAt: at(2027, 1, 7), signedAt: at(2027, 1, 20) },
  { id: 's2', leadId: 'b', name: 'Gutters', total: '3,000', createdAt: at(2027, 2, 4) },
];
const ctx = (x) => Object.assign({ N, R, ER, EC, A, law, leads, estimates, invoices, expenses, shadowed: {}, stageLabel: (k) => 'S:' + k, repName: (u) => ({ u1: 'Rep One', u2: 'Rep Two' })[u], canCost: true, nowMs: NOW }, x || {});
const run = (spec, x) => L.run(spec, ctx(x));
const cents = (d) => Math.round(d * 100);

section('The figures are the ones the other screens show');
{
  ok('the real money modules are here', !!(R && EC && ER && win.NBDExternalInvoice));
  const pay = run({ dataset: 'payments', columns: ['paid', 'amount'] });
  ok('payments, all time = collected revenue', pay.total.amount === cents(R.collectedBetween(invoices, null, null).total) && pay.total.amount === 205000, pay.total);
  const feb = run({ dataset: 'payments', columns: ['paid', 'amount'], range: 'custom', from: '2027-02-01', to: '2027-02-28' });
  ok('payments in February = collected revenue in February', feb.total.amount === cents(R.collectedBetween(invoices, new Date(2027, 1, 1).getTime(), new Date(2027, 2, 1).getTime() - 1).total) && feb.count === 3, feb.total);
  const mar = run({ dataset: 'payments', columns: ['paid', 'amount', 'kind'], range: 'month' });
  ok('a refund is a minus on its own day', mar.count === 1 && mar.rows[0].amount === -5000 && mar.rows[0].kind === 'Refund');
  const jobs = run({ dataset: 'jobs', columns: ['customer', 'collected', 'owed', 'value', 'cost', 'profit', 'margin'] }), by = {};
  jobs.rows.forEach((r) => { by[r.customer] = r; });
  const paid = R.collectedByLead(invoices, null, null);
  ok('collected per customer = collectedByLead', by['Pat Example'].collected === cents(paid.a) && by['Lee Madeup'].collected === cents(paid.b));
  ok('owed per customer = the owed rule; a draft is not owed', by['Lee Madeup'].owed === cents(R.owedDollarsOf(invoices[1])) && by['Sam Sample'].owed === 0);
  const p = A.jobProfit({ id: 'a', collectedCents: cents(paid.a), phase: 'finished' }, expenses.filter((e) => e.leadId === 'a' && !e.deleted));
  ok('cost, profit and margin = jobProfit', p.status === 'ok' && by['Pat Example'].cost === p.costCents && by['Pat Example'].profit === p.grossProfitCents && by['Pat Example'].margin === p.gmPct, [p, by['Pat Example']]);
  ok('a finished job with no cost logged shows no profit, never 100%', by['Sam Sample'].profit === null && by['Sam Sample'].margin === null && jobs.notes.some((n) => /no profit/.test(n)));
  ok('a job still being built shows no margin', by['Lee Madeup'].margin === null);
  ok('deleted customers and door prospects are not rows', jobs.count === 4);
  const owing = run({ dataset: 'jobs', columns: ['customer', 'profit'] }, { invoices: invoices.concat({ id: 'i6', leadId: 'a', status: 'sent', total: 10, balanceDue: 10 }) });
  ok('a finished job still owed money shows no margin (as Job Profit)', owing.rows.filter((r) => r.customer === 'Pat Example')[0].profit === null);
  const twice = run({ dataset: 'invoices', columns: ['owed'] }, { shadowed: { i2: true } });
  ok('an outside copy of an invoice is owed once, as on Money', twice.total.owed === 0 && run({ dataset: 'invoices', columns: ['owed'] }).total.owed === 200000);
  const ex = run({ dataset: 'expenses', columns: ['spend'] });
  ok('expenses = signedCents, a credit takes off', ex.total.spend === expenses.filter((e) => !e.deleted).reduce((n, e) => n + EC.signedCents(e), 0) && ex.total.spend === 54000, ex.total);
  const est = run({ dataset: 'estimates', columns: ['estimate', 'total', 'status', 'sent'] });
  ok('estimate totals = estimateValue', est.total.total === estimates.reduce((n, e) => n + cents(ER.estimateValue(e)), 0) && est.total.total === 400000);
  ok('an estimate that was never sent says so', est.rows.filter((r) => r.estimate === 'Gutters')[0].status === 'Not sent' && est.rows.filter((r) => r.estimate === 'Roof')[0].sent === at(2027, 1, 7));
  ok('source, package, pay and lost reason come from their own modules', (() => { const r = run({ dataset: 'jobs', columns: ['source'] }).rows, f = (n) => r.filter((x) => x.customer === n)[0];
    return f('Pat Example').source === 'Thumbtack' && f('Pat Example').package === 'Preferred' && f('Pat Example').pay === 'Cash' && f('Lee Madeup').pay === 'Insurance' && f('=SUM(A1)').lost === 'Price' && f('Pat Example').rep === 'Rep One'; })());
}

section('Filters, dates, groups');
{
  ok('a filter keeps only its rows', run({ dataset: 'jobs', columns: ['customer'], filters: { source: 'Yelp' } }).count === 2);
  ok('the filter offers what is there, not what is left', run({ dataset: 'jobs', columns: ['customer'], filters: { source: 'Yelp' } }).choices.source.join() === 'Referral,Thumbtack,Yelp');
  const g = run({ dataset: 'jobs', groupBy: 'source', fn: 'sum', measure: 'value' });
  ok('group and total', g.grouped && g.rows[0].group === 'Referral' && g.rows[0].val === 300000 && g.total.val === 450000 && g.total.n === 4, g.rows);
  const av = run({ dataset: 'jobs', groupBy: 'source', fn: 'avg', measure: 'profit' }), th = av.rows.filter((r) => r.group === 'Thumbtack')[0], ye = av.rows.filter((r) => r.group === 'Yelp')[0];
  ok('an average is over the rows that have the figure; none known is blank, not $0', th.val > 0 && ye.val === null && av.total.val === th.val, av.rows);
  const m = run({ dataset: 'payments', groupBy: 'month', fn: 'sum', measure: 'amount' });
  ok('months, newest first', m.rows.map((r) => r.group + ':' + r.val).join() === '2027-03:-5000,2027-02:170000,2027-01:40000', m.rows);
  ok('a row with no date is left out of a date range, and said', (() => { const r = run({ dataset: 'jobs', columns: ['customer'], range: 'year' }, { leads: leads.concat({ id: 'n', firstName: 'No', lastName: 'Date' }) }); return r.count === 4 && r.notes.some((n) => /1 row has no date/.test(n)); })());
  const r30 = L.rangeOf({ range: '30d' }, NOW), lm = L.rangeOf({ range: 'last_month' }, at(2027, 1, 10));
  ok('last 30 days is 30 days with today; last month in January is December', new Date(r30[0]).getDate() === 14 && new Date(r30[0]).getMonth() === 1 && new Date(lm[0]).getFullYear() === 2026 && new Date(lm[0]).getMonth() === 11);
  ok('what is not read yet is waited for, never $0', run({ dataset: 'jobs', columns: ['collected'] }, { invoices: null }).waiting.join() === 'payments' && run({ dataset: 'jobs', columns: ['cost'] }, { expenses: null }).waiting.join() === 'costs');
  ok('a view that needs no payments does not wait for them', run({ dataset: 'jobs', columns: ['customer'] }, { invoices: null }).count === 4);
}

section('Costs are the owner\'s');
{
  const costly = [{ dataset: 'jobs', columns: ['cost'] }, { dataset: 'jobs', columns: ['customer', 'profit'] }, { dataset: 'jobs', columns: ['margin'] }, { dataset: 'jobs', columns: ['customer'], groupBy: 'source', fn: 'sum', measure: 'profit' }, { dataset: 'expenses', columns: ['vendor'] }];
  ok('every way to ask for a cost is seen as one', costly.every((s) => L.needsCost(s)));
  ok('no other view is', L.SAFE_DATASETS.every((d) => !L.needsCost({ dataset: d, columns: L.DATASETS[d].cols.filter((c) => !c.cost).map((c) => c.k) })));
  ok('anyone else is refused, with no rows', costly.every((s) => { const r = run(s, { canCost: false }); return r.refused && !r.rows; }));
  ok('and cannot save one', costly.every((s) => { try { L.docOf({ name: 'x', spec: s }, { uid: 'u1', canCost: false }); return false; } catch (e) { return /Only the owner/.test(e.message); } }));
  const d = L.docOf({ name: '  My   view ', shared: 1, spec: { dataset: 'jobs', columns: ['customer', 'cost', 'nope'], evil: 1, filters: { rep: 'Rep One', secret: 'x' } } }, { uid: 'u1', canCost: true });
  ok('a saved view is the question only, marked as cost', JSON.stringify(Object.keys(d).sort()) === '["cost","name","ownerUid","shared","spec"]' && d.name === 'My view' && d.cost === true && d.spec.columns.join() === 'customer,cost' && !('evil' in d.spec) && !d.spec.filters.secret);
  const rules = K.read('firestore.rules'), a = rules.indexOf('match /reportViews/'), block = rules.slice(a, rules.indexOf('SOCIAL STUDIO', a));
  const lists = (block.match(/\[[^\]]*\]/g) || []).map((s) => (s.match(/'([^']*)'/g) || []).map((x) => x.slice(1, -1)).join());
  const same = (l) => lists.indexOf(l.join()) >= 0;
  ok('firestore.rules holds the same lists', a > 0 && same(L.SAFE_DATASETS) && same(L.SAFE_COLUMNS) && same([''].concat(L.SAFE_COLUMNS)) && same(L.SAFE_GROUPS) && same(L.FILTERS), lists);
  ok('no cost column is in them', L.SAFE_COLUMNS.every((k) => !['cost', 'profit', 'margin', 'spend', 'vendor', 'category', 'note'].includes(k)) && L.SAFE_DATASETS.indexOf('expenses') < 0);
  ok('the rules refuse a cost view to anyone but the owner, on save and on read', /d\.cost \? rvOwner\(\) : rvNoCost\(d\.spec\)/.test(block) && /resource\.data\.cost == false \|\| rvOwner\(\)/.test(block) && (block.match(/notViewer\(\)/g) || []).length === 4);
  ok('the document a save writes has the keys the rules allow', Object.keys(d).concat('createdAt', 'updatedAt').sort().join() === lists.filter((x) => /ownerUid/.test(x))[0].split(',').sort().join() && same(Object.keys(d.spec)));
}

section('Download');
{
  const csv = L.toCsv(run({ dataset: 'jobs', columns: ['customer', 'value', 'created'] })).split('\r\n');
  ok('a cell that starts like a formula is text', csv.some((l) => l.indexOf('"\'=SUM(A1)"') === 0), csv);
  ok('a minus amount stays a number', L.csvCell('-50.00') === '"-50.00"' && L.csvCell('-2+3') === '"\'-2+3"' && L.csvCell('@x') === '"\'@x"' && L.csvCell('a"b') === '"a""b"');
  ok('money and dates export plain', csv.some((l) => l === '"Pat Example","2027-01-05","1000.00"'), csv);
}

section('The page');
{
  const page = (flags, claims) => {
    const w = { NBDFlags: { enabled: (n) => flags.includes(n) }, _userClaims: claims, _user: { uid: 'u1' }, addEventListener() {}, document: { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
      LayoutRegistry: { ownerOf: (c, who) => !c.role && (!c.companyId || c.companyId === who) } };
    vm.runInContext(K.read('docs/pro/js/reports-page.js'), vm.createContext({ window: w }));
    return w.NBDReportsPage;
  };
  const cards = (p) => p.CARDS.filter((c) => !c.can || c.can()).map((c) => c.id);
  const all = ['reportsPage', 'monthClose', 'cpaYearEndPackage', 'subPaperwork', 'jobCostAuditor'];
  ok('six tabs', page(all, {}).TABS.map((t) => t[1]).join() === 'Money,Sales,Production,Claims,Photo and rep reports,My views');
  ok('the owner with everything on sees every card', cards(page(all, {})).length === page(all, {}).CARDS.length);
  ok('a report whose switch is off has no card', cards(page(['reportsPage'], {})).filter((c) => ['close', 'yearend', 'subs', 'costs'].includes(c)).length === 0);
  ok('a sales rep sees no cost report', cards(page(all, { role: 'sales_rep', companyId: 'co' })).filter((c) => ['close', 'yearend', 'subs', 'costs', 'profit'].includes(c)).length === 0);
  const html = K.read('docs/pro/dashboard.html'), tpl = html.slice(html.indexOf('id="tpl-view-reports"'), html.indexOf('id="view-settings"'));
  const late = ['claimOutcomesPanel', 'claimCheckpointPanel'];   // claim-evidence-log.js and claim-checkpoint.js add these
  ok('every panel it files is really on the Reports page', Object.keys(page([], {}).PANELS).every((id) => tpl.indexOf('id="' + id + '"') > 0 || late.includes(id)));
  ok('Claim dates sits under Claims, not under Sales with the panels nobody listed', page([], {}).PANELS.claimCheckpointPanel === 'claims');
  const src = K.blankComments(K.read('docs/pro/js/reports-page.js'));
  ok('it draws no figure of its own', !/NBDRevenue|NBDNumbers|_leads|_estimates|fmtMoney/.test(src));
  const views = K.blankComments(K.read('docs/pro/js/report-views.js'));
  ok('My views never sends anything and writes only its own document', !/httpsCallable|fetch\(|mailto|sms:|addDoc|updateDoc/.test(views) && (views.match(/setDoc\(/g) || []).length === 1 && /setDoc\(w\.doc\(w\.db, 'companies', companyId\(\), 'reportViews', id\)/.test(views));
  ok('off by default: no tag on the page loads it', ['reports-page.js', 'report-views.js', 'report-views-logic.js'].every((f) => !html.includes(f)));
}

// The two screens run for real over a small page (tests/lib/nbd-os-home-harness.js), with made-up records behind them.
async function screens() {
  section('On screen');
  const H = require('./lib/nbd-os-home-harness');
  const tick = async (n) => { for (let i = 0; i < (n || 40); i++) await null; };
  const html = K.read('docs/pro/dashboard.html'), from = html.indexOf('<template id="tpl-view-reports">');
  const tpl = html.slice(from + '<template id="tpl-view-reports">'.length, html.indexOf('</template>', from)).replace(/<!--[\s\S]*?-->/g, '').replace(/>\s+</g, '><').trim();
  function open(o) {
    const dom = H.makeDom(), on = {}, flags = o.flags || ['reportsPage'], db = Object.assign({ 'companies/u1/members': [{ id: 'm', uid: 'u2', displayName: 'Rep Two' }], 'companies/u1/reportViews': [], expenses }, o.db);
    const w = Object.assign({ document: dom.document, console, Date, Promise, setTimeout: () => 0, _user: { uid: o.uid || 'u1', displayName: 'Sample Owner' }, _userClaims: o.claims || {}, db: {}, _leads: leads, _estimates: estimates,
      asks: [], writes: [], toasts: [], went: [], NBDFlags: { enabled: (n) => flags.includes(n) }, LayoutRegistry: { ownerOf: (c, u) => !c.role && (!c.companyId || c.companyId === u) },
      NBDNumbers: N, NBDReportViewsLogic: L, NBDCustomerEstimateRows: ER, ExpenseConfig: EC, NBDJobCostAudit: A, NBDJurisdiction: law, NBDExternalInvoice: win.NBDExternalInvoice, NBDRevenue: Object.assign({}, R, { cached: () => invoices, loadInvoices: () => Promise.resolve(invoices) }),
      addEventListener(n, f) { (on[n] = on[n] || []).push(f); }, showToast(m) { w.toasts.push(m); }, nbdConfirm: () => Promise.resolve(true), goTo(v) { w.went.push(v); }, serverTimestamp: () => 'now',
      collection: (d, ...p) => p.join('/'), doc: (d, ...p) => p.join('/'), where: (f, op, v) => [f, v], query: (c, ...q) => ({ c, q }),
      getDocs(q) { const c = q.c || q, f = q.q || []; w.asks.push(c + JSON.stringify(f)); return o.down === c ? Promise.reject(new Error('down')) : Promise.resolve({ docs: (db[c] || []).filter((x) => c === 'expenses' || f.every((y) => x[y[0]] === y[1])).map((x) => ({ id: x.id, data: () => x })) }); },
      setDoc(p, x) { w.writes.push([p, x]); const c = p.split('/').slice(0, -1).join('/'), id = p.split('/').pop(); db[c] = db[c].filter((y) => y.id !== id).concat(Object.assign({ id }, x)); return Promise.resolve(); },
      deleteDoc(p) { w.writes.push(['delete', p]); return Promise.resolve(); },
    }, {});
    w.window = w;
    const c = vm.createContext(w);
    w.ScriptLoader = { bundles: {}, load(f) { if (/report-views\.js/.test(f)) vm.runInContext(K.read('docs/pro/js/report-views.js'), c); return Promise.resolve(); } };
    const view = dom.document.createElement('div');
    view.setAttribute('id', 'view-reports'); view.innerHTML = tpl;
    dom.document.body.appendChild(view);
    vm.runInContext(K.read('docs/pro/js/reports-page.js'), c);
    const $ = (s) => dom.document.querySelector(s);
    return { w, dom, $, on, flags, db, press: (s) => H.click(dom, $(s)), set(s, v) { const t = $(s); if (typeof v === 'boolean') t.checked = v; else t.value = v; H.fire(dom, t, 'change'); }, shown: () => $('#reportsViewScroll').children.filter((x) => x.attrs && !x.classList.contains('rp-off') && x.id !== 'rpBar' && !x.classList.contains('page-hdr')) };
  }

  const off = open({ flags: [] });
  ok('switch off: the page is the one long page', !off.$('#rpBar') && !off.$('.rp-off') && off.shown().length > 6);

  const p = open({ flags: ['reportsPage', 'cpaYearEndPackage'] });
  ok('switch on: Money first, only its panels showing', !!p.$('#rpBar') && p.shown().length === 2 && !!p.shown()[0].querySelector('#reportsTrendsPanel'), p.shown().length);
  p.press('[data-rp-tab="sales"]');
  ok('Sales shows the funnel, what sells, lead sources and the forecast', p.shown().length === 4 && ['reportsDashboardPanel', 'reportsNumbersPanel', 'leadSourceROIPanel', 'forecastPanel'].every((id) => p.shown().some((x) => x.querySelector('#' + id))));
  const panel = p.$('#reportsDashboardPanel');
  p.press('[data-rp-tab="money"]'); p.press('[data-rp-card="money"]');
  ok('a card opens the screen that owns the report', p.w.went.join() === 'money');
  p.press('#btnOpenReportGenerator');
  ok('New Report turns to the tab its form is on', p.shown().some((x) => x.id === 'reportGeneratorContainer'));
  ok('the same panel is on the page the whole time', p.$('#reportsDashboardPanel') === panel);
  p.flags.length = 0; p.on['nbd:flags-loaded'].forEach((f) => f());
  ok('switched off again: one long page, nothing left behind', !p.$('#rpBar') && !p.$('#rpViews') && !p.$('.rp-off'));

  const v = open({});
  v.press('[data-rp-tab="views"]'); await tick();
  ok('My views opens on the customer list', /Pat Example/.test(v.$('[data-rv="out"]').textContent) && /4 rows/.test(v.$('[data-rv="out"]').textContent), v.$('[data-rv="out"]') && v.$('[data-rv="out"]').textContent);
  ok('a name typed by a customer is printed as text', !/<script/.test(v.$('[data-rv="out"]').innerHTML) && /Rep Two|Sample Owner/.test(v.$('[data-rv="form"]').textContent));
  ok('expenses are not read until a view asks for costs', !v.w.asks.some((a) => /^expenses/.test(a)));
  v.set('[data-rv-col="profit"]', true); await tick();
  ok('the owner adds profit and it is worked out', v.w.asks.some((a) => /^expenses/.test(a)) && v.$('[data-rv="out"]').textContent.includes(L.text({ t: 'money' }, 56000)), v.$('[data-rv="out"]').textContent);
  v.set('[data-rv-set="name"]', 'Profit by job'); v.press('[data-rv-act="save"]'); await tick();
  ok('saved as a question only', v.w.writes.length === 1 && /^companies\/u1\/reportViews\/v/.test(v.w.writes[0][0]) && v.w.writes[0][1].cost === true && !JSON.stringify(v.w.writes[0][1]).includes('Pat') && v.w.toasts.join() === 'View saved', v.w.writes);
  ok('and it is in the list', /Profit by job/.test(v.$('[data-rv="list"]').textContent));
  v.set('[data-rv-set="groupBy"]', 'source'); v.set('[data-rv-set="measure"]', 'sum:value');
  ok('grouped by lead source, with a total', /Referral1\$3,000\.00/.test(v.$('[data-rv="out"]').textContent) && /Total4\$4,500\.00/.test(v.$('[data-rv="out"]').textContent), v.$('[data-rv="out"]').textContent);
  v.press('[data-rv-act="save"]'); await tick();
  ok('saving again changes the same view', v.w.writes[1][0] === v.w.writes[0][0] && v.w.writes[1][1].createdAt === 'now');
  v.press('[data-rv-act="delete"]'); await tick();
  ok('delete asks, then takes that one away', v.w.writes[2][0] === 'delete' && v.w.writes[2][1] === v.w.writes[0][0] && !/Profit by job/.test(v.$('[data-rv="list"]').textContent));

  const spec = (x) => L.cleanSpec(Object.assign({ dataset: 'jobs', columns: ['customer'] }, x)), saved = [{ id: 'c1', name: 'Costs', ownerUid: 'co', shared: true, cost: true, spec: spec({ columns: ['cost'] }) }, { id: 'c2', name: 'Sneaky', ownerUid: 'co', shared: true, cost: false, spec: spec({ columns: ['cost'] }) }, { id: 'c3', name: 'By stage', ownerUid: 'co', shared: true, cost: false, spec: spec({}) }];
  const rep = open({ uid: 'u9', claims: { role: 'sales_rep', companyId: 'co' }, db: { 'companies/co/reportViews': saved, 'companies/co/members': [] } });
  rep.press('[data-rp-tab="views"]'); await tick();
  ok('a rep is offered no cost column and no expense list', !rep.$('[data-rv-col="cost"]') && !rep.$('[data-rv-col="profit"]') && !/Expenses/.test(rep.$('[data-rv-set="dataset"]').textContent) && !!rep.$('[data-rv-act="save"]'));
  ok('a rep asks only for views without costs, and one that lies is dropped', rep.w.asks.filter((a) => /reportViews/.test(a)).every((a) => a.includes('["cost",false]')) && /By stage/.test(rep.$('[data-rv="list"]').textContent) && !/Costs|Sneaky/.test(rep.$('[data-rv="list"]').textContent));
  ok('a rep never reads the expenses', !rep.w.asks.some((a) => /^expenses/.test(a)));
  const view = open({ uid: 'u8', claims: { role: 'viewer', companyId: 'co' }, db: { 'companies/co/reportViews': saved, 'companies/co/members': [] } });
  view.press('[data-rp-tab="views"]'); await tick();
  ok('a view-only login opens shared views and saves nothing', /By stage/.test(view.$('[data-rv="list"]').textContent) && !view.$('[data-rv-act="save"]') && !view.$('[data-rv-col="collected"]'));
  const bad = open({ down: 'expenses' });
  bad.press('[data-rp-tab="views"]'); await tick(); bad.set('[data-rv-col="cost"]', true); await tick();
  ok('costs that could not be read are said, with no numbers', /could not be read, so no numbers are shown/.test(bad.$('[data-rv="out"]').textContent) && !/\$/.test(bad.$('[data-rv="out"]').textContent));
}
screens().then(done, (e) => { ok('the screens ran', false, e.stack); done(); });
