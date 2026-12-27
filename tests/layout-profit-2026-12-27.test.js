/**
 * tests/layout-profit-2026-12-27.test.js — L18 Job Profit (J-078).
 *
 *   1. the rules: which estimate, planned cost, spent against planned, what is
 *      unknown is never a zero or a margin, totals only from known jobs
 *   2. who can see it: the owner's login only. Staff of every role, a login that
 *      is not known yet, a login that stops being the owner's, a company lock
 *   3. customers and share links: no page but the dashboard can load it
 *   4. the screen on made-up jobs; a list that could not load is said
 *   5. nothing is sent, written or kept on the device
 *   6. registration, stylesheet scope, picker
 *
 * Every name and figure here is made up.
 * Run: node tests/layout-profit-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const K = require('./lib/src-kit');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 700) : '')); }
}
const L = require(path.join(ROOT, 'docs/pro/js/layouts/profit-logic.js'));
const A = require(path.join(ROOT, 'docs/pro/js/job-cost-audit-logic.js'));
const Rows = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const R = require(path.join(ROOT, 'docs/pro/js/layout-system.js'));
const mfWin = {}; mfWin.window = mfWin;
vm.runInContext(read('docs/pro/js/margin-floor.js'), vm.createContext(mfWin));
const MF = mfWin.NBDMarginFloor;

const NOW = new Date(2026, 11, 28, 9, 0).getTime(), DAY = 86400000;
const line = (code, mat, lab) => ({ code, name: code, quantity: 1, materialTotal: mat, laborTotal: lab });
// $10,000 before tax; planned: 3,000 materials, 2,000 labor
const EST = (id, lead, o) => Object.assign({ id, leadId: lead, total: 10700, tax: 700, hardCost: 5000, lines: [line('AAA', 3000, 0), line('BBB', 0, 2000)] }, o);
const exp = (lead, category, dollars, o) => Object.assign({ leadId: lead, category, amountCents: dollars * 100, amount: dollars, costType: 'direct', date: '2026-12-20' }, o);
const lead = (id, role) => ({ id, name: 'Sample ' + id, role });
const D = (o) => Object.assign({ A, MF, rows: Rows, settings: null, leads: [], estimates: [], costs: {}, collected: {}, lastPaid: {}, roleOf: (l) => l.role, nameOf: (l) => l.name }, o);
const one = (o) => L.jobsOf(D(o))[0];

console.log('\n1. the rules');
{
  const l = lead('A', 'job');
  ok('the estimate: the primary one, else the newest signed, else the only one, else nobody can say',
    L.pickEstimate({ primaryEstimateId: 'e2' }, [EST('e1'), EST('e2')]).id === 'e2'
    && L.pickEstimate(l, [EST('e1', 'A', { signedPrice: { at: 5 } }), EST('e2', 'A', { signedPrice: { at: 9 } }), EST('e3')]).id === 'e2'
    && L.pickEstimate(l, [EST('e1')]).id === 'e1' && L.pickEstimate(l, [EST('e1'), EST('e2')]) === null && L.pickEstimate(l, []) === null
    && L.pickEstimate(l, [EST('e1', 'A', { deleted: true }), EST('e2')]).id === 'e2');
  const p = L.planOf(EST('e1', 'A'), D());
  ok('planned: price before tax, the estimate\'s own cost, split by kind', p.soldCents === 1000000 && p.costCents === 500000 && p.marginPct === 50 && p.groups.materials === 300000 && p.groups.crew === 200000, JSON.stringify(p));
  ok('a line with no cost: the whole plan is unknown, never cheap', L.planOf(EST('e1', 'A', { costUnsetCount: 1 }), D()).costCents === null && L.planOf(EST('e1', 'A', { hardCost: undefined, lines: [] }), D()).costCents === null);
  ok('a cost figure with no lines behind it is used whole, and not split', (() => { const q = L.planOf(EST('e1', 'A', { lines: [] }), D()); return q.costCents === 500000 && Object.keys(q.groups).length === 0; })());

  const r = one({ leads: [l], estimates: [EST('e1', 'A')], costs: { A: [exp('A', 'materials', 3500)] }, collected: { A: 500000 } });
  ok('being built: what ran over counts at what was spent, the rest at the plan', r.expectedCents === 550000 && r.pct === 45 && r.profitCents === 450000 && r.over.join() === 'Materials', JSON.stringify(r));
  const cr = one({ leads: [l], estimates: [EST('e1', 'A')], costs: { A: [exp('A', 'materials', 3500), exp('A', 'materials', 600, { entryType: 'credit' })] }, collected: {} });
  ok('a refund brings it back under the plan', cr.over.length === 0 && cr.expectedCents === 500000, JSON.stringify(cr));
  const un = one({ leads: [l], estimates: [EST('e1', 'A', { hardCost: undefined, lines: [] })], costs: { A: [exp('A', 'materials', 100)] }, collected: {} });
  ok('no planned cost: no margin at all', un.pct === null && un.expectedCents === null && un.band === '' && un.planWhy === 'no_cost');
  const signed = EST('e1', 'A'); signed.signedPrice = { at: 1, fields: { total: 10700, tax: 700 }, fingerprint: 'not-this-one' };
  ok('changed after it was signed: said, and no margin', one({ leads: [l], estimates: [signed] }).planWhy === 'changed' && one({ leads: [l], estimates: [signed] }).pct === null);

  const w = lead('W', 'won'), full = [exp('W', 'materials', 3000), exp('W', 'subcontractor', 2500)];
  const f = one({ leads: [w], costs: { W: full }, collected: { W: 1000000 } });
  const same = A.jobProfit({ id: 'W', collectedCents: 1000000, phase: 'finished' }, full);
  ok('finished: money collected minus the logged costs, the same rule as Reports', f.status === 'ok' && f.pct === 45 && f.profitCents === 450000 && f.pct === same.gmPct && f.profitCents === same.grossProfitCents, JSON.stringify(f));
  const miss = one({ leads: [w], costs: { W: [exp('W', 'materials', 3000)] }, collected: { W: 1000000 } });
  ok('finished with no crew cost: missing, never a 70% margin', miss.status === 'costs_missing' && miss.pct === null && miss.profitCents === null && /sub|labor|crew/i.test(miss.missingText), JSON.stringify(miss));
  const due = one({ leads: [w], costs: { W: full }, collected: { W: 500000 }, owed: { W: 500000 } });
  ok('finished with half still owed: not a loss; shown as it will be once paid, and not in the finished margin', due.status === 'owed' && due.pct === 45 && L.totals([due], D()).done === 0 && L.lists([due]).owed.length === 1, JSON.stringify(due));
  ok('still owed, and costs missing too: missing wins', one({ leads: [w], costs: { W: [exp('W', 'materials', 3000)] }, collected: { W: 500000 }, owed: { W: 500000 } }).status === 'costs_missing');
  ok('lost, deleted and not-sold customers are not jobs', L.jobsOf(D({ leads: [lead('X', 'lost'), Object.assign(lead('Y', 'job'), { deleted: true }), lead('Z', 'new')] })).length === 0);

  const all = D({ leads: [w, lead('M', 'won'), l, lead('N', 'job'), lead('U', 'won')], estimates: [EST('e1', 'A')], costs: { W: full, M: [exp('M', 'materials', 1)] }, collected: { W: 1000000, M: 2000000 } });
  const rows = L.jobsOf(all), t = L.totals(rows, all), li = L.lists(rows);
  ok('totals: only jobs with all their costs are in the margin; the rest are counted, not averaged', t.donePct === 45 && t.done === 1 && t.fix === 1 && t.fixCents === 2000000 && t.open === 2 && t.openKnown === 1 && t.openPct === 50, JSON.stringify(t));
  ok('a finished job with no payment is set aside', li.unpaid.length === 1 && li.unpaid[0].id === 'U');
  ok('thinnest margin first, unknown last', li.open.map((x) => x.id).join() === 'A,N');
  const e = L.totals([], all);
  ok('no jobs: a dash, not 0%', e.donePct === null && e.openPct === null);
  const dated = L.jobsOf(D({ leads: [w, lead('O', 'won')], costs: { W: full, O: full.map((x) => Object.assign({}, x, { leadId: 'O', date: '2025-01-05' })) }, collected: { W: 1000000, O: 1000000 }, lastPaid: { W: NOW - 5 * DAY } }));
  ok('last 90 days leaves out the old job', L.inRange(dated, 'quarter', NOW).map((x) => x.id).join() === 'W' && L.inRange(dated, 'all', NOW).length === 2);
  ok('the company\'s own floor and target colour the margin', L.bandOf(45, D({ settings: MF.sanitizeSettings({ floorPct: 40, targetPct: 50, dangerPct: 30 }) })) !== '' && L.bandOf(80, D()) === 'good' && L.bandOf(null, D()) === '');
}

// ── the screen in a small page ──
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
function node() {
  const attrs = {}, cls = new Set();
  return { _h: '', hidden: false, on: {}, style: {}, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, f) => { if (f) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; }, setAttribute(k, v) { attrs[k] = v; }, getAttribute: (k) => attrs[k] || null, removeAttribute() {},
    appendChild(c) { c.parentNode = this; return c; }, removeChild(c) { c.parentNode = null; }, addEventListener(n, f) { this.on[n] = f; }, removeEventListener(n) { delete this.on[n]; },
    contains: () => false, querySelector: () => null, querySelectorAll: () => [], closest: () => null };
}
const OWNER = { companyId: 'u1', role: 'company_admin', user_id: 'u1' };
const LEADS = [lead('W', 'won'), lead('M', 'won'), lead('A', 'job'), lead('N', 'job')];
LEADS[2].name = 'Ann <b>Ames</b>';
const COSTS = [exp('W', 'materials', 3000), exp('W', 'subcontractor', 2500), exp('M', 'materials', 100), exp('A', 'materials', 3500)];
async function open(o) {
  o = Object.assign({ claims: OWNER }, o);
  let impl = null, now = NOW, shell = null;
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  const body = node(), every = [], winOn = {}, calls = [], store = {}, toasts = [];
  body.appendChild = (c) => { if (!shell) shell = c; c.parentNode = body; return c; };
  const w = {
    document: Object.assign(node(), { body, documentElement: node(), createElement: node, getElementById: () => null }),
    console: { log() {}, warn() {} }, Date: Clock, navigator: { onLine: true, userAgent: 'x' }, localStorage: { getItem: () => null, setItem: (k, v) => { store[k] = v; } },
    addEventListener: (n, f) => { (winOn[n] = winOn[n] || []).push(f); }, removeEventListener: (n, f) => { winOn[n] = (winOn[n] || []).filter((x) => x !== f); },
    MutationObserver: class { observe() {} disconnect() {} }, setInterval: (f) => { every.push(f); return every.length; }, clearInterval: (i) => { every[i - 1] = () => {}; }, setTimeout: () => 0, clearTimeout() {},
    LayoutRegistry: R, LayoutEngine: { implement: (id, x) => { impl = x; }, prefs: () => null, current: () => ({ id: 'profit' }), refresh: () => { calls.push('refresh'); } },
    db: {}, collection: (d, n) => n, where: (f, op, v) => f + '=' + v, query: (c, q) => c + '?' + q,
    getDocs: (q) => { calls.push('read ' + q); return o.costsDown ? Promise.reject(new Error('no')) : Promise.resolve({ docs: COSTS.map((x) => ({ data: () => x })) }); },
    NBDJobCostAudit: A, NBDMarginFloor: MF, NBDCustomerEstimateRows: Rows, NBDNumbers: { roleOf: (l) => l.role },
    NBDRevenue: { loadInvoices: () => { calls.push('invoices'); return Promise.resolve(); }, cached: () => (o.noInvoices ? null : [{ leadId: 'W' }]), status: () => o.revenue || 'ok', collectedByLead: () => ({ W: 10000, M: 20000 }), paymentsOf: () => [{ amount: 1, at: NOW }], isOwedInvoice: () => !!o.owed, owedDollarsOf: () => o.owed },
    ScriptLoader: { loadBundle: (n) => { calls.push('bundle ' + n); return Promise.resolve(); } }, Expenses: { openForm: (x) => calls.push('form ' + x.leadId + ' ' + x.category) },
    CSS: { escape: (s) => s }, _leads: LEADS, _leadsLoaded: true, _estimates: [EST('e1', 'A')], _user: { uid: 'u1' }, _userClaims: o.claims, showToast: (m) => toasts.push(m),
  };
  w.window = w;
  vm.createContext(w);
  ['kit', 'profit-logic', 'profit'].forEach((f) => vm.runInContext(read('docs/pro/js/layouts/' + f + '.js'), w));
  w.NBDLayoutKit.leadName = (l) => l.name;
  impl.mount();
  await settle();
  return { w, calls, store, toasts, impl, winOn, shell: () => shell, html: () => shell.innerHTML,
    async tick(ms) { now += ms; every.forEach((f) => f()); await settle(); },
    async click(a, x) { const v = Object.assign({ 'data-jp': a }, x); const t = { getAttribute: (k) => (k in v ? v[k] : null) }; t.closest = () => t; shell.on.click({ target: t, preventDefault() {} }); await settle(); } };
}
const tileOf = (h, id) => { const m = new RegExp('data-jp-tile="' + id + '"[^>]*>(.*?)</button>').exec(h); return m ? m[1].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|') : ''; };
const leaks = (p) => /\$\d|\d%|Sample|Ames/.test(p.html()) || p.calls.some((c) => /^(read|invoices)/.test(c));
const OTHERS = {
  'a sales rep': { companyId: 'c9', role: 'sales_rep', user_id: 'u1' }, 'a manager': { companyId: 'c9', role: 'manager', user_id: 'u1' },
  'a viewer': { companyId: 'c9', role: 'viewer', user_id: 'u1' }, 'an office admin who is not the owner': { companyId: 'c9', role: 'company_admin', user_id: 'u1' },
  'a team login with no role': { companyId: 'c9', user_id: 'u1' }, 'a role nobody has heard of': { companyId: 'c9', role: 'crew', user_id: 'u1' },
  'staff whose claim names their own login': { companyId: 'u1', role: 'sales_rep', user_id: 'u1' },
};

(async () => {
  console.log('\n2. who can see it');
  {
    ok('the owner: solo, the login the company is keyed by, or role owner', R.ownerOf({ user_id: 'u1' }, 'u1') === true && R.ownerOf(OWNER, 'u1') === true && R.ownerOf({ sub: 'u1', companyId: 'c9', role: 'owner' }, 'u1') === true);
    ok('not known yet is not a yes: no claims, a failed read ({}), another login\'s claims, nobody signed in', [undefined, null, {}, { user_id: 'u2' }].every((c) => R.ownerOf(c, 'u1') === null) && R.ownerOf(OWNER, '') === null);
    for (const who of Object.keys(OTHERS)) {
      const p = await open({ claims: OTHERS[who] });
      ok(who + ': nothing read, no figure, no name, and they are put back on their own layout', R.ownerOf(OTHERS[who], 'u1') === false && !leaks(p) && p.calls.indexOf('refresh') !== -1, p.calls.join() + p.html());
      await p.click('cost', { 'data-id': 'W', 'data-kind': 'materials' }); await p.click('reload');
      ok(who + ': its buttons do nothing', !p.calls.some((c) => /^(form|bundle|read|invoices)/.test(c)), p.calls.join());
    }
    const u = await open({ claims: {} });
    ok('login not known yet: says it is checking, reads nothing', /Checking your login/.test(u.html()) && !leaks(u), u.html());
    u.w._userClaims = OWNER; await u.tick(1000); await u.tick(1000);
    ok('then the owner\'s claims land and it fills in', /45%/.test(u.html()), u.html().slice(0, 600));
    const p = await open();
    ok('the owner sees it', /45%/.test(p.html()) && p.calls.indexOf('read expenses?companyId=u1') !== -1, p.calls.join());
    p.w._userClaims = OTHERS['a sales rep']; await p.tick(1000);
    ok('the login stops being the owner\'s while it is open: every figure is gone within a second', !/\$\d|\d%|Sample|Ames/.test(p.html()) && p.calls.indexOf('refresh') !== -1, p.html());
    const q = await open(); q.w._user = null; q.w._userClaims = null; await q.tick(1000);
    ok('signed out while it is open: every figure is gone', !/\$\d|\d%|Sample|Ames/.test(q.html()), q.html());

    const S = ['phone', 'tablet', 'desktop'];
    R.setOwnerCheck(() => false);
    ok('staff: not offered on any screen, and it never resolves, picked, defaulted or locked', S.every((s) => !R.forSurface(s).some((d) => d.id === 'profit') && [{ user: { byDevice: { [s]: 'profit' } } }, { company: { defaultLayout: 'profit' } }, { company: { defaultLayout: 'profit', locked: true } }].every((x) => R.resolve(Object.assign({ surface: s }, x)).id === 'classic')));
    R.setOwnerCheck(() => null);
    ok('not known yet: not offered', !R.list().some((d) => d.id === 'profit'));
    R.setOwnerCheck(() => { throw new Error('x'); });
    ok('a check that breaks: not offered', !R.list().some((d) => d.id === 'profit'));
    R.setOwnerCheck(() => true);
    ok('the owner: offered, and the list the team may pick from does not block it', R.list().some((d) => d.id === 'profit') && R.resolve({ surface: 'phone', user: { byDevice: { phone: 'profit' } }, company: { allowed: ['classic'] } }).id === 'profit');
    ok('nobody is moved to it', S.every((s) => R.resolve({ surface: s }).id === 'classic'));
    // the engine's own wiring, run for real: which login it hands to the rule
    const page = { _user: { uid: 'u1' }, addEventListener() {}, setTimeout() {}, innerWidth: 1200, document: { documentElement: node(), readyState: 'loading', addEventListener() {} } };
    page.window = page;
    vm.runInContext(read('docs/pro/js/layout-system.js'), vm.createContext(page));
    const offered = (claims) => { page._userClaims = claims; return page.LayoutEngine.choices().some((c) => c.id === 'profit'); };
    ok('the real engine: offered to the owner, never to staff or a login it does not know', offered(OWNER) && !offered(undefined) && !offered({}) && !Object.keys(OTHERS).some((k) => offered(OTHERS[k])));
    const pick = read('docs/pro/js/layouts/picker.js');
    ok('it can\'t be set as the team\'s default or offered to the team', (pick.match(/!d\.owner/g) || []).length === 2);
  }

  console.log('\n3. customers and share links');
  {
    const html = [];
    (function walk(d) { fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((f) => { const p = d + '/' + f.name; if (f.isDirectory()) walk(p); else if (/\.html$/.test(f.name)) html.push(p); }); })('docs');
    const engine = html.filter((p) => /layout-system\.js/.test(read(p))), direct = html.filter((p) => /layouts\/profit|NBDJobProfit/.test(read(p)));
    ok('of ' + html.length + ' pages, only the signed-in dashboard carries the layout engine, and none names this layout\'s files', html.length > 100 && engine.join() === 'docs/pro/dashboard.html' && direct.length === 0, engine.join() + ' / ' + direct.join());
    const js = [];
    ['docs', 'functions'].forEach((d) => (function walk(x) { fs.readdirSync(path.join(ROOT, x), { withFileTypes: true }).forEach((f) => { const p = x + '/' + f.name; if (f.isDirectory()) { if (f.name !== 'node_modules') walk(p); } else if (/\.js$/.test(f.name)) js.push(p); }); })(d));
    const uses = js.filter((p) => /layouts\/profit|NBDJobProfitLogic/.test(read(p))).sort();
    ok('no other script or server function uses it', uses.join() === 'docs/pro/js/layout-system.js,docs/pro/js/layouts/profit-logic.js,docs/pro/js/layouts/profit.js', uses.join());
  }

  console.log('\n4. the screen');
  {
    const p = await open(), h = p.html();
    ok('the four numbers', tileOf(h, 'done') === '|45%|Margin on finished jobs|$4,500 kept on 1 job|' && tileOf(h, 'fix').startsWith('|1|Finished, costs missing|$20,000') && tileOf(h, 'open') === '|45%|Margin on jobs being built|1 of 2 jobs can be worked out|' && tileOf(h, 'over').startsWith('|1|'), ['done', 'fix', 'open', 'over'].map((x) => tileOf(h, x)).join(' '));
    ok('names are escaped', h.indexOf('<b>Ames') === -1 && /Ann &lt;b&gt;Ames/.test(h));
    ok('the job with missing costs shows no margin and says what is missing', /Missing [^<]+<\/span><\/button>/.test(h.slice(h.indexOf('jp-fix"'), h.indexOf('jp-open"'))) && !/\d%/.test(h.slice(h.indexOf('jp-fix"'), h.indexOf('jp-open"'))));
    await p.click('job', { 'data-id': 'A' });
    ok('a job opens to planned beside spent, with the one that ran over marked in words', /data-over="1"><th scope="row">Materials/.test(p.html()) && />over</.test(p.html()) && /this job costs \$5,500 and keeps \$4,500/.test(p.html()), p.html().slice(p.html().indexOf('jp-more'), p.html().indexOf('jp-more') + 900));
    await p.click('cost', { 'data-id': 'A', 'data-kind': 'materials' });
    ok('Add a cost opens the CRM\'s own expense form on that job', p.calls.indexOf('form A materials') !== -1, p.calls.join());
    ok('no handlers, styles or page-level tags in what it draws', !/\son[a-z]+=|style="|<(header|section|main)\b/.test(p.html()));
    ok('no "Customize this screen": there are no cards here to hide', (await p.click('menu'), /jp-sheet/.test(p.html()) && !/data-hc-open/.test(p.html())));
    p.impl.unmount();
    ok('leaving takes the screen and every listener with it', p.shell().parentNode === null && ['nbd:invoices-loaded', 'nbd:invoices-settled', 'nbd:data-refreshed', 'nbd:expenses-changed'].every((k) => p.winOn[k].length === 0));

    const du = await open({ owed: 5000 });
    ok('money still owed: its own list, "once paid", and no finished margin from it', /\$5,000 still owed, \$10,000 collected/.test(du.html()) && /once paid/.test(du.html()) && tileOf(du.html(), 'done').startsWith('|–|'), tileOf(du.html(), 'done'));
    const c = await open({ costsDown: true });
    ok('costs could not load: said, with Retry, and no margin or dollar shown', /Your costs couldn’t load, so no margin is shown/.test(c.html()) && /data-jp="reload"/.test(c.html()) && !/\$\d|\d%/.test(c.html()), c.html());
    const i = await open({ noInvoices: true, revenue: 'failed' });
    ok('payments could not load: said, never $0', /Your payments couldn’t load/.test(i.html()) && !/\$\d|\d%/.test(i.html()));
    const s = await open({ noInvoices: true, revenue: 'loading' });
    ok('still loading says so, then says it is slow', /Adding up your jobs/.test(s.html()) && (await s.tick(20000), /Still loading/.test(s.html())));
    // live, 2026-12-27: the payments were asked for once, the answer was dropped, and the screen said "Still loading" for good
    const lost = { noInvoices: true, revenue: 'unknown' }, l = await open(lost), asks = () => l.calls.filter((x) => x === 'invoices').length, first = asks();
    await l.tick(4000); lost.noInvoices = false; l.w.NBDRevenue.cached = () => [{ leadId: 'W' }]; await l.tick(1000);
    ok('the first ask for payments is lost: it asks again and fills in', first === 1 && asks() === 2 && /45%/.test(l.html()), first + ' then ' + asks());
    await l.tick(9000);
    ok('and stops asking once it has them', asks() === 2, String(asks()));
    const late = await open({ claims: { user_id: 'u1' } }), solo = late.calls.join();
    late.w._userClaims = OWNER; await late.tick(1000);
    ok('the company lands on the login after the first read: the costs are read again for the company', /userId=u1/.test(solo) && !/companyId=u1/.test(solo) && late.calls.indexOf('read expenses?companyId=u1') !== -1 && /45%/.test(late.html()), late.calls.join());
  }

  console.log('\n5. nothing is sent, written or kept');
  {
    const own = K.stripJsComments(read('docs/pro/js/layouts/profit.js') + read('docs/pro/js/layouts/profit-logic.js'));
    ok('no send, no callable, no write, no storage, no log', !/\b(sendSms|sendEmail|httpsCallable|setDoc|updateDoc|addDoc|deleteDoc|fetch|localStorage|sessionStorage|indexedDB|console|saveUser|clipboard)\b/.test(own));
    const p = await open();
    for (const a of ['menu', 'job', 'all', 'range', 'reload']) await p.click(a, { 'data-id': 'A', 'data-to': a === 'range' ? 'year' : 'open' });
    ok('every button pressed: nothing kept on the device', Object.keys(p.store).length === 0, Object.keys(p.store).join());
  }

  console.log('\n6. registration, css, picker');
  {
    const d = R.get('profit');
    ok('registered for every screen; its files load only when it is picked', d && d.owner === true && d.surfaces.length === 3 && d.needs.script.length === 4 && !K.parseTags(read('docs/pro/dashboard.html')).$$('script[src]').some((t) => /layouts\/profit/.test(t.attr('src'))));
    ok('its files are there, on the same versions the CRM loads', [d.script, d.css].concat(d.needs.script, d.needs.css).every((f) => fs.existsSync(path.join(ROOT, 'docs/pro', f.split('?')[0]))) && d.needs.script.filter((f) => /\?v=/.test(f)).every((f) => read('docs/pro/js/script-loader.js').indexOf("'" + f + "'") !== -1), d.needs.script.join());
    const rules = K.cssRules(read('docs/pro/css/layouts/profit.css'));
    const loose = rules.reduce((a, r) => a.concat(r.selectors), []).filter((s) => !/^html\[data-layout="profit"\]/.test(s));
    ok('every rule is scoped to it', rules.length > 40 && loose.length === 0, loose.join(' | '));
    const vals = rules.reduce((a, r) => a.concat(Object.keys(r.decls).map((k) => String(r.decls[k]))), []);
    ok('no fixed colours', !vals.some((v) => /#[0-9a-f]{3,8}\b/i.test(v.replace('var(--accent-fg, #fff)', ''))));
    const px = rules.map((r) => r.decls['font-size']).filter((v) => /^\d+px$/.test(String(v))).map(parseFloat);
    const size = (sel) => K.cssRule(read('docs/pro/css/layouts/profit.css'), 'html[data-layout="profit"] ' + sel)['min-height'];
    ok('no text under 12 px, and buttons follow the chosen button size', px.length > 8 && px.every((n) => n >= 12) && ['.jp-btn', '.jp-tile', '.jp-head'].every((s) => size(s) === 'var(--tap)'), px.join());
    ok('Settings > Layouts has its picture and its words', (read('docs/pro/js/layouts/picker.js').split('\n    profit: ').length - 1) === 2);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
