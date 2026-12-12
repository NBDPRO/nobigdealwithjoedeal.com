/**
 * tests/unpaid-invoices-money-2026-12-10.test.js
 *
 * Unpaid Invoices, owner decision D2 (2026-12-10):
 *  - On Analytics, each invoice in the Unpaid Invoices list opens that
 *    customer's page (call, text, send the balance or mark it paid there).
 *  - The list's bottom button reads "Open Money" and opens the Money view
 *    (it used to read "Open Collections" and try to scroll to an overdue-only,
 *    top-20 queue for a few seconds).
 *  - Money's own list shows EVERY unpaid invoice, overdue ones marked and
 *    first, and its count and total equal the Analytics tile for the same data.
 *
 * Runs the REAL analytics-kpi.js, money-dashboard.js and ky-insurance-law.js
 * in a vm. Made-up customers and amounts. Zero deps.
 * Run: node tests/unpaid-invoices-money-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const JS = path.join(__dirname, '..', 'docs/pro/js');
const code = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
const DAY = 86400000;
const now = Date.now();
const daysFromNow = (n) => new Date(now + n * DAY).toISOString();

// One invoice book, fed to both screens.
function book() {
  const leads = [
    { id: 'L1', firstName: 'Ann', lastName: 'Ames', stage: 'final_payment' },
    { id: 'L2', firstName: 'Bo', lastName: 'Bell', stage: 'final_payment' },
    { id: 'L3', firstName: 'Cy', lastName: 'Cole', stage: 'install_complete' },
    { id: 'L4&x', firstName: 'Di', lastName: 'Dow', stage: 'install_complete' },
    { id: 'L5', firstName: 'Lu', lastName: 'Lane', stage: 'final_payment' },
  ];
  const invoices = [
    // owed
    { id: 'iLate', leadId: 'L1', customerName: 'Ann Ames', status: 'sent', total: 5000, balanceDue: 5000, dueDate: daysFromNow(-40) },
    { id: 'iPart', leadId: 'L2', customerName: 'Bo Bell', status: 'partial', total: 4000, balanceDue: 1500.25, payments: [{ amount: 2499.75, at: daysFromNow(-20) }], dueDate: daysFromNow(-5) },
    { id: 'iLater', leadId: 'L3', customerName: 'Cy Cole', status: 'sent', total: 2200.5, balanceDue: 2200.5, dueDate: daysFromNow(10) },
    { id: 'iNoDue', leadId: 'L4&x', customerName: 'Di Dow', status: 'sent', total: 800 },
    { id: 'iRefund', leadId: 'L5', customerName: 'Lu Lane', status: 'partial', total: 1000, balanceDue: 300, payments: [{ amount: 1000, at: daysFromNow(-30) }], refunds: [{ amount: 300, reopens: true, at: daysFromNow(-3) }], refundReopenedTotal: 300 },
    // not owed
    { id: 'iCredited', customerName: 'Ed Eck', status: 'sent', total: 3000, balanceDue: 0, dueDate: daysFromNow(-60) },
    { id: 'iMemo', customerName: 'Fay Fox', status: 'sent', total: -250, balanceDue: -250, dueDate: daysFromNow(-60) },
    { id: 'iVoid', customerName: 'Gus Gray', status: 'void', source: 'stripe', total: 5000, balanceDue: 0, dueDate: daysFromNow(-60) },
    { id: 'iPaid', customerName: 'Hal Hart', status: 'paid', total: 3000, balanceDue: 0, payments: [{ amount: 3000, at: daysFromNow(-9) }], dueDate: daysFromNow(-60) },
    { id: 'iDraft', customerName: 'Ivy Ingram', status: 'draft', total: 900, balanceDue: 900, dueDate: daysFromNow(-60) },
    { id: 'iGone', customerName: 'Kit Kane', status: 'sent', total: 700, balanceDue: 700, deleted: true, dueDate: daysFromNow(-60) },
  ];
  return { leads, invoices };
}
const OWED_NAMES = ['Ann Ames', 'Bo Bell', 'Cy Cole', 'Di Dow', 'Lu Lane'];
const NOT_OWED_NAMES = ['Ed Eck', 'Fay Fox', 'Gus Gray', 'Hal Hart', 'Ivy Ingram', 'Kit Kane'];
const OWED_CENTS = 500000 + 150025 + 220050 + 80000 + 30000;

// ─────────────────────────────────────────────────────────────────────────────
// Analytics
// ─────────────────────────────────────────────────────────────────────────────
function analyticsPage() {
  const mounted = [], listeners = {}, timers = [];
  const el = () => ({ style: {}, appendChild() {}, addEventListener() {}, remove() {}, focus() {}, classList: { add() {}, remove() {}, contains() { return false; } }, dataset: {}, querySelector() { return null; } });
  const win = { addEventListener() {}, removeEventListener() {}, location: { pathname: '/pro/dashboard' } };
  win.window = win;
  const ctx = vm.createContext({
    window: win,
    document: {
      addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); }, removeEventListener() {},
      getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
      createElement() { return el(); }, body: { appendChild(e) { mounted.push(e); } }, head: el(), documentElement: el(), readyState: 'complete',
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout(fn, ms) { timers.push(ms); return timers.length; }, clearTimeout() {},
    Date, Math, JSON, Object, Set,
  });
  let src = code('analytics-kpi.js');
  const hook = '  window.AnalyticsKPI = {';
  src = src.split(hook).join('  window.__renderDashboardHTML = renderDashboardHTML;\n  window.__setDrill = function (d) { _lastDrill = d; };\n' + hook);
  vm.runInContext(src, ctx, { filename: 'analytics-kpi.js' });
  return { win, mounted, listeners, timers };
}
// The attributes of the first tag in `html` that matches `re`, as a dataset-like object.
function attrsOf(html, re) {
  const m = html.match(re);
  if (!m) return null;
  const out = {};
  m[0].replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { out[k] = v.replace(/&amp;/g, '&'); return ''; });
  return out;
}
function dataset(attrs) {
  const d = {};
  Object.keys(attrs).forEach((k) => {
    if (!/^data-/.test(k)) return;
    d[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attrs[k];
  });
  return d;
}

const { leads, invoices } = book();
const A = analyticsPage();
const m = A.win.AnalyticsKPI._test.computeFullAnalytics({ leads, invoices, expenses: [], knocks: [], photos: [], estimates: [] });

console.log('ANALYTICS: THE UNPAID TILE');
ok('the tile counts the five invoices that still owe money (a $0 or credit balance is not unpaid)', m.unpaidCount === 5, String(m.unpaidCount));
ok('the tile total is what those five still owe', Math.round(m.unpaidAmount * 100) === OWED_CENTS, String(m.unpaidAmount));
const host = { innerHTML: '' };
A.win.__renderDashboardHTML(host, m);
ok('the tile reads "5 outstanding"', /5 outstanding/.test(host.innerHTML));

console.log('\nANALYTICS: THE UNPAID LIST');
A.win.__setDrill(m.drill);
A.win.AnalyticsKPI.openDrill('unpaid');
const sheet = (A.mounted[A.mounted.length - 1] || {}).innerHTML || '';
ok('every owed invoice is on the list', OWED_NAMES.every((n) => sheet.indexOf(n) >= 0), sheet.slice(0, 300));
ok('no paid, credited, void, draft or deleted invoice is on the list', NOT_OWED_NAMES.every((n) => sheet.indexOf(n) < 0));
const links = sheet.match(/<a [^>]*href="[^"]*"[^>]*>/g) || [];
ok('each invoice row is a link (keyboard and screen reader reach it as a link)', links.length === 5, String(links.length));
ok('Ann Ames\'s row opens her customer page', sheet.indexOf('href="/pro/customer.html?id=L1"') >= 0 && /href="\/pro\/customer\.html\?id=L1"[^>]*>[\s\S]*?Ann Ames/.test(sheet));
ok('a customer id is URL-encoded and HTML-escaped in the link', sheet.indexOf('href="/pro/customer.html?id=L4%26x"') >= 0);
const go = attrsOf(sheet, /<button[^>]*data-ak-dr="go"[^>]*>/);
ok('the bottom button reads "Open Money"', /data-ak-dr="go"[^>]*>Open Money<\/button>/.test(sheet));
ok('the bottom button opens the Money view', !!go && go['data-ak-target'] === 'money');
ok('the button carries no scroll target any more', !!go && !('data-ak-anchor' in go));

console.log('\nANALYTICS: TAPS');
const click = (A.listeners.click || [])[0];
const calls = [];
A.win.goTo = (v) => calls.push(v);
let prevented = false;
if (click) {
  const btn = { dataset: dataset(go || {}) };
  A.timers.length = 0;
  click({ target: { closest: (s) => (s === '[data-ak-dr]' ? btn : null), classList: { contains() { return false; } } }, preventDefault() { prevented = true; } });
}
ok('tapping "Open Money" goes to Money', calls.length === 1 && calls[0] === 'money', JSON.stringify(calls));
ok('and starts no timed scroll that could run out', A.timers.length === 0, JSON.stringify(A.timers));
prevented = false; calls.length = 0;
if (click) click({ target: { closest: () => null, classList: { contains() { return false; } } }, preventDefault() { prevented = true; } });
ok('tapping an invoice row is left to the link (no handler stops it, no other view opens)', !prevented && calls.length === 0);

// ─────────────────────────────────────────────────────────────────────────────
// Money
// ─────────────────────────────────────────────────────────────────────────────
function moneyPage(invs, lds, withReminder) {
  const scrollEl = { innerHTML: '' };
  const snap = (name) => ({ docs: (name === 'invoices' ? invs : []).map((d) => ({ id: d.id, data: () => Object.assign({}, d) })) });
  const win = {
    addEventListener() {}, location: { pathname: '/pro/dashboard' },
    db: {}, _user: { uid: 'u1' }, _userClaims: {}, _leads: lds,
    collection: (db, name) => ({ name }), where: () => ({}), query: (c) => c,
    getDocs: (q) => Promise.resolve(snap(q.name)),
    doc: (db, coll, id) => ({ coll, id }), getDoc: () => Promise.resolve({ data: () => ({}) }),
  };
  if (withReminder) win.NBDInvoiceReminder = { open() {} };
  win.window = win;
  const doc = {
    addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; },
    querySelector: (sel) => (sel === '#view-money .view-scroll' ? scrollEl : null),
  };
  const ctx = vm.createContext({ window: win, document: doc, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Promise });
  vm.runInContext(code('ky-insurance-law.js'), ctx, { filename: 'ky-insurance-law.js' });
  vm.runInContext(code('money-dashboard.js'), ctx, { filename: 'money-dashboard.js' });
  return { MD: win.MoneyDashboard, scrollEl };
}
// The Collections card: from its heading to the next section heading.
function queueHtml(h) {
  const i = h.indexOf('id="mdxCollections"');
  const j = h.indexOf('Job profitability', i);
  return i < 0 ? '' : h.slice(i, j < 0 ? undefined : j);
}
const rowsOf = (q) => (q.match(/class="mdx-row-wrap"/g) || []).length;
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

(async function () {
  console.log('\nMONEY: EVERY UNPAID INVOICE');
  {
    const b = book();
    const { MD, scrollEl } = moneyPage(b.invoices, b.leads);
    const pnl = MD.computePnL(Object.assign({ expenses: [], suppliers: [] }, b));
    ok('Money owes the same total as the Analytics tile', pnl.outstandingCents === Math.round(m.unpaidAmount * 100), pnl.outstandingCents + ' vs ' + m.unpaidAmount);
    ok('Money\'s list holds the same invoices as the tile', pnl.collectionsQueue.length === m.unpaidCount && pnl.collectionsQueue.reduce((s, q) => s + q.balanceCents, 0) === OWED_CENTS);
    await MD.refresh();
    const q = queueHtml(scrollEl.innerHTML);
    const t = plain(q);
    ok('the list shows all five unpaid invoices, not only the overdue two', rowsOf(q) === 5 && OWED_NAMES.every((n) => t.indexOf(n) >= 0), rowsOf(q) + ' rows: ' + t.slice(0, 400));
    ok('no paid, credited, void, draft or deleted invoice is in it', NOT_OWED_NAMES.every((n) => t.indexOf(n) < 0));
    ok('a line says how many and how much, the same as the tile', t.indexOf('5 unpaid · $9,801 · 2 overdue') >= 0, t.slice(0, 300));
    const order = OWED_NAMES.map((n) => t.indexOf(n));
    ok('overdue invoices come first, the oldest first', order[0] < order[1] && order[1] < order[2] && order[1] < order[3] && order[1] < order[4], JSON.stringify(order));
    ok('overdue ones say how late they are', /Ann Ames[\s\S]*?40d overdue/.test(t) && /Bo Bell[\s\S]*?5d overdue/.test(t));
    ok('the others are marked as not overdue yet', (t.match(/Not overdue yet/g) || []).length === 3, t);
    ok('only overdue invoices offer "Move to Collections"', (q.match(/Move to Collections/g) || []).length === 2);
    ok('each name opens the customer page', q.indexOf('href="/pro/customer.html?id=L1"') >= 0 && q.indexOf('href="/pro/customer.html?id=L4%26x"') >= 0);
  }

  console.log('\nMONEY: A PAYMENT REMINDER ONLY FOR A LATE INVOICE');
  {
    // The reminder text says the invoice "was due <date>" and the sheet says
    // "Nd overdue": offering it on a not-yet-due row would send a customer a
    // past-due message for an invoice that is not due (review 2026-12-10).
    const b = book();
    const { MD, scrollEl } = moneyPage(b.invoices, b.leads, true);
    await MD.refresh();
    const q = queueHtml(scrollEl.innerHTML);
    const rows = q.split('class="mdx-row-wrap"').slice(1);
    const remindOn = (name) => rows.some((r) => r.indexOf(name) >= 0 && r.indexOf('NBDInvoiceReminder.open') >= 0);
    ok('the two overdue invoices offer Remind', remindOn('Ann Ames') && remindOn('Bo Bell'));
    ok('the three not-overdue invoices offer no Remind', !remindOn('Cy Cole') && !remindOn('Di Dow') && !remindOn('Lu Lane'),
      rows.filter((r) => r.indexOf('NBDInvoiceReminder.open') >= 0).length + ' rows with Remind');
  }

  console.log('\nMONEY: A LONG LIST STAYS SHORT ON A PHONE');
  {
    const many = [];
    for (let i = 1; i <= 26; i++) many.push({ id: 'n' + i, leadId: 'P' + i, customerName: 'Cust ' + i + ' Zed', status: 'sent', total: 100 * i, balanceDue: 100 * i, dueDate: daysFromNow(i % 2 ? -i : i) });
    const { MD, scrollEl } = moneyPage(many, []);
    await MD.refresh();
    const q = queueHtml(scrollEl.innerHTML);
    const t = plain(q);
    ok('all 26 invoices are in the page', rowsOf(q) === 26 && many.every((v) => t.indexOf(v.customerName + ' ') >= 0));
    const cut = q.indexOf('<details');
    ok('the first 20 show, the other 6 sit behind "Show 6 more"', cut > 0 && rowsOf(q.slice(0, cut)) === 20 && /<summary[^>]*>Show 6 more<\/summary>/.test(q), q.slice(cut, cut + 200));
  }

  console.log('\nMONEY: EXACTLY 20 UNPAID');
  {
    const twenty = [];
    for (let i = 1; i <= 20; i++) twenty.push({ id: 't' + i, leadId: 'T' + i, customerName: 'Twen ' + i + ' Tee', status: 'sent', total: 10 * i, balanceDue: 10 * i, dueDate: daysFromNow(i % 2 ? -i : i) });
    const { MD, scrollEl } = moneyPage(twenty, []);
    await MD.refresh();
    const q = queueHtml(scrollEl.innerHTML);
    ok('all 20 show and nothing is folded away (no empty "Show 0 more")', rowsOf(q) === 20 && q.indexOf('<details') < 0 && q.indexOf('Show 0 more') < 0, rowsOf(q) + ' rows');
  }

  console.log('\nMONEY: NOTHING UNPAID');
  {
    const { MD, scrollEl } = moneyPage([{ id: 'p', customerName: 'Hal Hart', status: 'paid', total: 10, balanceDue: 0 }], []);
    await MD.refresh();
    const t = plain(queueHtml(scrollEl.innerHTML));
    ok('a paid invoice leaves the list empty and says so', t.indexOf('Hal Hart') < 0 && t.indexOf('Nothing unpaid') >= 0, t.slice(0, 300));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
