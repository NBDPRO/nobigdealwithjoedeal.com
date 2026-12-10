/**
 * tests/analytics-sheet-details-2026-12-10.test.js
 *
 * The Analytics list sheet, second review round (2026-12-10). Each check here is a
 * regression the earlier suites let through, or a finding of that review:
 *   - the sheet itself: a name is shown as text (never markup), cents are exact,
 *     the biggest amount is first, and a long list says where it was cut;
 *   - row order and captions: Won before Lost, appointments first, a two-job
 *     customer says "2 jobs", the margin header's profit is the rows' profit, a
 *     cost with no description and no category has no stray " · ", and the
 *     Revenue caption counts invoices with money in (a part-paid deposit too);
 *   - a supplier merged from two spellings is named as the Expenses screen names
 *     it (the name on its newest cost), whatever order the costs load in;
 *   - an invoice with no customer name shows its customer's name from the book,
 *     in Money's order (the lead's name, then first and last names);
 *   - amounts with fractions of a cent: tile, rows and sheet total agree with
 *     Money (each payment rounded to the cent);
 *   - a source of only spaces counts as no source (the sheet and the Home row's top source);
 *   - D6: "no role" is the owner only for a solo account (no companyId, or the
 *     person's own uid), the app's canvasser rule;
 *   - the phone Back button closes an open sheet;
 *   - the tile chevron does not sit on the label.
 *
 * Runs the REAL docs/pro/js/analytics-kpi.js (and numbers-logic.js) in a vm.
 * Made-up names and amounts only. Zero deps.
 * Run: node tests/analytics-sheet-details-2026-12-10.test.js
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
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
const RAW = read('analytics-kpi.js');
const HOOK = '  window.AnalyticsKPI = {';
const SRC = RAW.split(HOOK).join('  window.__renderDashboardHTML = renderDashboardHTML;\n  window.__setDrill = function (d) { _lastDrill = d; };\n' + HOOK);

function makePage(opts) {
  const o = opts || {};
  const mounted = [], winL = {}, docL = {};
  const el = () => {
    const e = { style: {}, appendChild() {}, addEventListener() {}, focus() {}, classList: { add() {}, remove() {}, contains() { return false; } }, dataset: {}, querySelector() { return null; } };
    e.remove = () => { const i = mounted.indexOf(e); if (i >= 0) mounted.splice(i, 1); };
    return e;
  };
  const win = {
    addEventListener(t, fn) { (winL[t] = winL[t] || []).push(fn); }, removeEventListener() {},
    location: { pathname: '/pro/dashboard' },
    _user: { uid: o.uid || 'u1' }, _userClaims: o.claims,
  };
  win.window = win;
  const documentElement = el();
  const ctx = vm.createContext({
    window: win,
    document: {
      addEventListener(t, fn) { (docL[t] = docL[t] || []).push(fn); }, removeEventListener() {},
      getElementById(id) { return id === 'akDrill' ? (mounted.filter((m) => m.id === 'akDrill')[0] || null) : null; },
      querySelector() { return null; }, querySelectorAll() { return []; },
      createElement() { return el(); }, body: { appendChild(e) { mounted.push(e); } }, head: el(), documentElement, readyState: 'complete',
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Date, Math, JSON, Object, Set,
  });
  if (o.numbers) vm.runInContext(read('numbers-logic.js'), ctx, { filename: 'numbers-logic.js' });
  if (o.jobs) win.NBDJobs = { recordsFor: o.jobs };
  vm.runInContext(SRC, ctx, { filename: 'analytics-kpi.js' });
  const CFA = (d) => win.AnalyticsKPI._test.computeFullAnalytics(Object.assign({ leads: [], invoices: [], expenses: [], knocks: [], photos: [], estimates: [] }, d));
  const open = (drill, key) => { win.__setDrill(drill); win.AnalyticsKPI.openDrill(key); const s = mounted[mounted.length - 1]; return s ? s.innerHTML : ''; };
  return { win, mounted, winL, CFA, open };
}
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const sum = (rows) => rows.reduce((s, r) => s + (r.a || 0), 0);
const iso = new Date().toISOString();

console.log('THE SHEET');
{
  const P = makePage();
  const rows = [{ t: '<b>x</b> Roofing', s: 'a <i>note</i>', a: 1234.5 }, { t: 'Small', s: '', a: 10 }, { t: 'Big', s: '', a: 9000 }];
  const h = P.open({ k: { title: 'Test', go: 'crm', goLabel: 'Open CRM', rows } }, 'k');
  ok('a name with markup in it is shown as text, not as markup', h.indexOf('<b>x</b>') < 0 && h.indexOf('&lt;b&gt;x&lt;/b&gt;') >= 0 && h.indexOf('<i>') < 0, h.slice(0, 300));
  ok('a payment of 1234.5 reads $1,234.50 (exact, with its cents)', /\$1,234\.50/.test(h), text(h));
  const t = text(h);
  ok('the biggest amount comes first', t.indexOf('Big') < t.indexOf('Roofing') && t.indexOf('Roofing') < t.indexOf('Small'), t);
  const many = [];
  for (let i = 0; i < 201; i++) many.push({ t: 'Row ' + i, s: '', a: i + 1 });
  const h2 = P.open({ k: { title: 'Many', go: 'crm', goLabel: 'Open CRM', rows: many } }, 'k');
  ok('a list of 201 shows 200 rows and says where it was cut', (h2.match(/class="ak-dr-row/g) || []).length === 200 && /Showing the top 200 of 201/.test(h2), String((h2.match(/class="ak-dr-row/g) || []).length));
  const h3 = P.open({ k: { title: 'Exactly', go: 'crm', goLabel: 'Open CRM', rows: many.slice(0, 200) } }, 'k');
  ok('a list of exactly 200 shows all 200 and says nothing was cut', (h3.match(/class="ak-dr-row/g) || []).length === 200 && h3.indexOf('Showing the top') < 0, text(h3).slice(-120));
}

console.log('\nROW ORDER AND CAPTIONS');
{
  const leads = [
    { id: 'L1', name: 'Lou Lost', _stageRole: 'lost', stage: 'lost', jobValue: 9000 },
    { id: 'W1', name: 'Wes Won', _stageRole: 'won', stage: 'closed', jobValue: 20000 },
    { id: 'W2', name: 'Wyn Won', _stageRole: 'won', stage: 'closed', jobValue: 8000 },
  ];
  // Wes has a second finished job (the jobs store gives one record per job).
  const P = makePage({ numbers: true, claims: {}, jobs: (ls) => ls.concat([{ id: 'W1', jobId: 'j2', name: 'Wes Won', _stageRole: 'won', stage: 'closed', jobValue: 5000 }]) });
  const m = P.CFA({
    leads,
    knocks: [{ id: 'k1', address: '1 Oak', disposition: 'not_home' }, { id: 'k2', address: '2 Oak', disposition: 'appointment' }],
    expenses: [
      { id: 'e1', supplier: 'Sample Supply', amountCents: 500000, costType: 'direct', leadId: 'W1', date: iso },
      { id: 'e2', supplier: 'Sample Lumber', amountCents: 100000, costType: 'direct', leadId: 'W2', date: iso },
      { id: 'e3', supplier: 'Plain Co', amountCents: 2500, costType: 'overhead', date: iso },
    ],
    invoices: [
      { id: 'd1', invoiceNumber: '501', customerName: 'Dee Posit', status: 'partial', total: 10000, balanceDue: 6000, payments: [{ amount: 4000, at: iso }] },
      { id: 'n1', invoiceNumber: '502', customerName: 'Not Yet', status: 'paid', total: 300, balanceDue: 0, payments: [] },
      { id: 'n2', invoiceNumber: '503', customerName: 'Nor Yet', status: 'paid', total: 200, balanceDue: 0, payments: [] },
    ],
  });
  const D = m.drill;
  const firstLost = D.conversion.rows.findIndex((r) => /^Lost/.test(r.s));
  const lastWon = D.conversion.rows.map((r) => /^Won/.test(r.s)).lastIndexOf(true);
  ok('the conversion list shows Won before Lost', D.conversion.rows.length === 4 && lastWon < firstLost, JSON.stringify(D.conversion.rows.map((r) => r.s)));
  ok('the knocks list starts with an appointment', /^Appointment/.test(D.knocks.rows[0].s), JSON.stringify(D.knocks.rows));
  const wes = D.margin.rows.find((r) => r.t === 'Wes Won');
  ok('a customer with two costed won jobs says "2 jobs"', !!wes && /^2 jobs · /.test(wes.s), JSON.stringify(D.margin.rows));
  const profit = sum(D.margin.rows);
  ok('the margin header\'s profit is the rows\' profit', D.margin.sub.indexOf('$' + profit.toLocaleString('en-US') + ' profit') >= 0 && profit === 25000 + 8000 - 6000, D.margin.sub + ' / rows ' + profit);
  const plain = D.overhead.rows.find((r) => r.t === 'Plain Co');
  ok('a cost with no description and no category has no stray " · "', !!plain && !/^\s*·/.test(plain.s) && !/·\s*$/.test(plain.s), JSON.stringify(plain));
  const host = { innerHTML: '' };
  P.win.__renderDashboardHTML(host, m);
  ok('the Revenue caption counts the part-paid deposit (money in), not the "paid" status', /from 1 invoice\b/.test(text(host.innerHTML)) && m.paidCount === 2 && D.revenue.rows.length === 1, (text(host.innerHTML).match(/from \d+ invoices?/) || [''])[0]);
}

console.log('\nSUPPLIER NAME: THE EXPENSES SCREEN\'S (the newest cost\'s spelling)');
{
  const older = new Date(Date.now() - 20 * 86400000).toISOString();
  const rows = [
    { id: 'o', supplier: 'ABC Supply', amountCents: 1000, costType: 'direct', date: older },
    { id: 'n', supplier: 'ABC Supply, LLC', amountCents: 2000, costType: 'direct', date: iso },
  ];
  const P = makePage({ claims: {} });
  const a = P.CFA({ expenses: rows }).expSupplierLeaderboard[0];
  const b = P.CFA({ expenses: rows.slice().reverse() }).expSupplierLeaderboard[0];
  ok('oldest first: the bar reads the newest spelling', a.supplier === 'ABC Supply, LLC' && a.cents === 3000, JSON.stringify(a));
  ok('newest first: the same name', b.supplier === 'ABC Supply, LLC', JSON.stringify(b));
  // Expenses sorts by date, newest first: a cost with no date sorts last, so the dated spelling names it.
  const undated = [{ id: 'u', supplier: 'abc supply', amountCents: 500, costType: 'direct', date: null }, rows[1]];
  const c = P.CFA({ expenses: undated }).expSupplierLeaderboard[0];
  const e = P.CFA({ expenses: undated.slice().reverse() }).expSupplierLeaderboard[0];
  ok('a cost with no date does not name the supplier over a dated one', c.supplier === 'ABC Supply, LLC' && e.supplier === 'ABC Supply, LLC' && c.cents === 2500, JSON.stringify([c, e]));
}

console.log('\nAN INVOICE WITH NO CUSTOMER NAME');
{
  const P = makePage({ claims: {} });
  const m = P.CFA({
    leads: [{ id: 'L9', firstName: 'Nia', lastName: 'Noname', stage: 'final_payment' }],
    invoices: [{ id: 'i9', invoiceNumber: '2001', customerName: '', leadId: 'L9', status: 'sent', total: 1200, balanceDue: 1200 }],
  });
  ok('the Unpaid row names the customer from the book, as Money does', m.drill.unpaid.rows[0].t === '#2001 · Nia Noname', m.drill.unpaid.rows[0].t);
  // Money's order: the lead's name, then its first and last names.
  const m2 = P.CFA({
    leads: [{ id: 'N1', name: 'Nora Nameonly', stage: 'final_payment' }, { id: 'B1', name: 'Pat and Sam Doe', firstName: 'Pat', lastName: 'Doe', stage: 'final_payment' }],
    invoices: [
      { id: 'i1', invoiceNumber: '3001', customerName: '', leadId: 'N1', status: 'sent', total: 900, balanceDue: 900 },
      { id: 'i2', invoiceNumber: '3002', customerName: '', leadId: 'B1', status: 'sent', total: 800, balanceDue: 800 },
    ],
  });
  const who = m2.drill.unpaid.rows.map((r) => r.t).sort();
  ok('a lead with only a name: that name', who[0] === '#3001 · Nora Nameonly', JSON.stringify(who));
  ok('a lead with a name and first and last names: the name, as Money\'s Collections Queue shows it', who[1] === '#3002 · Pat and Sam Doe', JSON.stringify(who));
}

console.log('\nFRACTIONS OF A CENT');
{
  const P = makePage({ claims: {} });
  const invoices = [1, 2, 3].map((i) => ({ id: 'h' + i, invoiceNumber: 'H' + i, customerName: 'Half ' + i, status: 'partial', total: 50.015, balanceDue: 40.01, payments: [{ amount: 10.005, at: iso }] }));
  const m = P.CFA({ invoices });
  const h = P.open(m.drill, 'revenue');
  const rowAmts = (h.match(/ak-dr-a">\$[\d.,]+/g) || []).map((s) => s.replace(/^.*\$/, ''));
  ok('each payment is rounded to the cent ($10.01) and the tile adds those up ($30.03, Money\'s figure)', m.totalRevenue === 30.03 && rowAmts.join(',') === '10.01,10.01,10.01', m.totalRevenue + ' / ' + rowAmts);
  ok('the sheet total is the rows added up ($30.03)', /3 records · \$30\.03/.test(text(h)), text(h).slice(0, 120));
}

console.log('\nA SOURCE OF ONLY SPACES');
{
  const P = makePage({ claims: {} });
  const m = P.CFA({ leads: [{ id: 'a', name: 'Sp Ace', source: '   ' }, { id: 'b', name: 'No Src', source: '' }] });
  ok('counts as no source: one "Unknown" bar of 2, no blank bar', m.sourceMap.Unknown === 2 && Object.keys(m.sourceMap).length === 1, JSON.stringify(m.sourceMap));
  ok('its list is "Leads with no source"', m.drill['source:Unknown'] && m.drill['source:Unknown'].title === 'Leads with no source' && m.drill['source:Unknown'].rows.length === 2);
  // The Home KPI row's New Leads card ("Top: <source>") counts the same way.
  P.win._leads = [{ id: 'a', source: '   ' }, { id: 'b', source: '' }, { id: 'c', source: 'Referral' }];
  const k = P.win.computeKPIs();
  ok('the Home row\'s top source is "Unknown" with 2, not a blank name', k.topSource === 'Unknown' && k.topSourceCount === 2, JSON.stringify([k.topSource, k.topSourceCount]));
}

console.log('\nD6: WHO COUNTS AS THE OWNER WHEN THERE IS NO ROLE');
{
  const ledger = { leads: [{ id: 'W1', name: 'Wes Won', _stageRole: 'won', stage: 'closed', jobValue: 1000 }], expenses: [{ id: 'e', supplier: 'Sample Supply', amountCents: 100, costType: 'direct', leadId: 'W1', date: iso }] };
  const costLists = (claims, uid) => { const D = makePage({ claims, uid }).CFA(ledger).drill; return ['cogs', 'margin', 'spendmonth', 'overhead'].filter((k) => D[k]).length + Object.keys(D).filter((k) => /^supplier:/.test(k)).length; };
  ok('a solo owner with no claims gets the cost lists', costLists({}, 'u1') === 5);
  ok('a solo owner whose companyId is their own uid gets them', costLists({ companyId: 'u1' }, 'u1') === 5);
  ok('the company owner (owner claim) gets them', costLists({ owner: true, companyId: 'c1' }, 'u1') === 5);
  ok('a team member whose role reads empty gets none', costLists({ role: '', companyId: 'c1' }, 'u1') === 0);
  ok('a team member whose role reads null gets none', costLists({ role: null, companyId: 'c1' }, 'u1') === 0);
}

console.log('\nTHE PHONE BACK BUTTON');
{
  const P = makePage({ claims: {} });
  P.open({ k: { title: 'Test', go: 'crm', goLabel: 'Open CRM', rows: [{ t: 'One', a: 1 }] } }, 'k');
  ok('the sheet is open', P.mounted.some((e) => e.id === 'akDrill'));
  (P.winL.hashchange || []).forEach((fn) => fn({}));
  ok('a route change (Back) closes it', !P.mounted.some((e) => e.id === 'akDrill'), String((P.winL.hashchange || []).length) + ' hashchange listeners');
}

console.log('\nTHE TILE CHEVRON');
ok('a tappable tile\'s label leaves room for the chevron', /\.ak-card\.ak-tap \.ak-lbl\s*\{\s*padding-right:\s*1[68]px/.test(RAW));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
