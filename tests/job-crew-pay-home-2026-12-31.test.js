/**
 * tests/job-crew-pay-home-2026-12-31.test.js
 *
 * Crew and pay away from the customer page (flag jobCrewPay): pay still owed counted on the profit screens, the questions
 * on Home and the line shown when a job is finished. Runs the real files: job-crew-pay-logic.js, job-crew-pay-book.js,
 * production.js's two hand-offs, the job cost rules and functions/crew-pay-owed.js. Made-up people and amounts. Zero deps.
 * Run: node tests/job-crew-pay-home-2026-12-31.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..'), read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const L = require('../docs/pro/js/job-crew-pay-logic.js'), A = require('../docs/pro/js/job-cost-audit-logic.js'), B = require('../docs/pro/js/job-crew-pay-book.js'), CO = require('../docs/pro/js/job-closeout.js');
const { withPayOwed } = require('../functions/crew-pay-owed.js');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' : ' + JSON.stringify(detail) : '')); } }
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

const ROSTER = [{ id: 'marco', name: 'Marco' }, { id: 'dee', name: 'Dee' }];
const line = (id, cents) => ({ subId: id, name: ROSTER.find((s) => s.id === id).name, basis: 'job', payCents: cents });
const rec = (o) => Object.assign({ id: 'birch', leadId: 'birch', jobId: null, planState: '', plan: [], didState: '', did: [], skips: 0, askOn: '', log: [], rev: 1 }, o);
const went = (o, ...l) => rec(Object.assign({ didState: 'people', did: l }, o));
const cost = (o) => Object.assign({ leadId: 'birch', category: 'subcontractor', costType: 'direct', supplier: 'Marco', subId: 'marco', amountCents: 20000, taxCents: 0, date: '2026-12-20' }, o);
const materials = cost({ category: 'materials', supplier: 'Supply', subId: null, amountCents: 50000 });
const profit = (rows, audit) => A.jobProfit({ id: 'birch', collectedCents: 200000, phase: 'finished', audit: audit }, rows);
const withRec = (r, rows, ids) => L.withCrewRows({ birch: rows }, [].concat(r), ROSTER, () => ids || []).birch;

(async () => {
  console.log('A. what a job has left, before the crew is paid');
  let r = went({}, line('marco', 20000), line('dee', 30000));
  let p = profit(withRec(r, [materials, cost()]));
  ok('one paid, one still owed: both are labor', p.status === 'ok' && p.costCents === 100000 && p.grossProfitCents === 100000, p);
  ok('without it, the same job read too well', profit([materials, cost()]).grossProfitCents === 130000);
  p = profit(withRec(r, [materials]));
  ok('nobody paid yet: not "missing", the labor is known', p.status === 'ok' && p.costCents === 100000);
  p = profit(withRec(r, [materials, cost(), cost({ subId: 'dee', supplier: 'Dee', amountCents: 30000 })]));
  ok('once everyone is paid nothing is added', p.costCents === 100000 && withRec(r, [cost(), cost({ subId: 'dee', supplier: 'Dee', amountCents: 30000 })]).length === 2);
  ok('just me, no crew: labor isn’t missing', profit([materials]).status === 'costs_missing' && profit(withRec(rec({ didState: 'none' }), [materials])).status === 'ok');
  p = profit(withRec(rec({ planState: 'people', plan: [line('marco', 20000), line('dee', 30000)] }), [materials, cost()]));
  ok('planned, one paid, nobody said who went: labor is still missing', p.status === 'costs_missing' && p.missing.join() === 'sub' && p.grossProfitCents === null, p);
  const all = A.summarize(200000, [materials, cost()]), done = { complete: true, completeSig: A.signature(all) };
  ok('a job marked complete stays complete, and what is owed still counts', profit(withRec(r, [materials, cost()]), done).grossProfitCents === 100000);
  ok('someone else’s customer is untouched', L.withCrewRows({ oak: [cost({ leadId: 'oak' })] }, [r], ROSTER).oak.length === 1);
  ok('the rows can’t pass for a payment or a saved cost', withRec(r, []).every((e) => e.crewPay && !e.id && !e.userId && !e.paymentMethod && !e.date));

  ok('a guess already logged for the labor isn’t counted on top of what is owed', profit(withRec(went({}, line('marco', 100000)), [materials, cost({ estimated: true, subId: null, supplier: 'Guess', amountCents: 100000 })])).costCents === 150000 && profit(withRec(went({}, line('marco', 100000)), [materials, cost({ estimated: true, subId: null, supplier: 'Guess', amountCents: 40000 })])).costCents === 150000);
  ok('money they gave back lowers the cost and is not owed again', profit(withRec(went({}, line('marco', 20000)), [materials, cost(), cost({ entryType: 'credit', amountCents: 5000 })])).costCents === 65000);

  console.log('B. a customer with two jobs');
  const two = [went({ id: 'birch__j1', jobId: 'j1' }, line('marco', 20000)), went({ id: 'birch__j2', jobId: 'j2' }, line('marco', 30000))];
  let rows = withRec(two, [cost({ jobId: 'j1' })], ['j1', 'j2']).filter((e) => e.crewPay);
  ok('paid on the first, owed on the second: each on its own job', rows.length === 1 && rows[0].jobId === 'j2' && rows[0].amountCents === 30000, rows);
  ok('a payment with no job counts on the first', withRec(two, [cost()], ['j1', 'j2']).filter((e) => e.crewPay).map((e) => e.jobId).join() === 'j2');
  ok('an answer saved before they had job ids is the first job’s', withRec([went({}, line('marco', 20000))], [cost({ jobId: 'j2' })], ['j1', 'j2']).filter((e) => e.crewPay).map((e) => e.jobId + e.amountCents).join() === 'j120000');
  ok('"just me" on one of two jobs doesn’t speak for the other', !withRec([rec({ id: 'birch__j2', jobId: 'j2', didState: 'none' })], [], ['j1', 'j2']).length);

  ok('their job list couldn’t be read: one job’s payment still doesn’t settle the other', withRec(two, [cost({ jobId: 'j1' })]).filter((e) => e.crewPay).map((e) => e.jobId + e.amountCents).join() === 'j230000');

  console.log('C. the close-out list on the customer page');
  const check = (rs) => CO.costsCheck({ costAudit: {} }, { costs: rs, collectedCents: 200000 });
  ok('owed pay is a logged labor cost there too', check(withRec(r, [materials, cost()])).costCents === 100000 && check(withRec(r, [materials])).missing.length === 0);
  ok('and an unanswered plan keeps it open', check(withRec(rec({ planState: 'people', plan: [line('marco', 20000)] }), [materials, cost()])).missing.join() === 'sub' && check(withRec(rec({ didState: 'none' }), [materials])).missing.length === 0);

  const panel = async (lead, rows, crewCosts) => {
    const el = { innerHTML: '' }, w = { console, Math, Object, Promise, Number, String, Date, parseFloat, parseInt, document: { getElementById: () => el, addEventListener() {} }, addEventListener() {}, _leads: [Object.assign({ id: 'birch', jobValue: 10000 }, lead)], db: 1, _user: { uid: 'co-a' }, _userClaims: {},
      collection: () => 1, query: () => 1, where: () => 1, getDocs: async () => ({ docs: rows.map((r) => ({ data: () => r })) }), NBDProduction: { crewCosts: crewCosts } };
    w.window = w; vm.createContext(w); vm.runInContext(read('docs/pro/js/profit-tracker.js'), w); w.ProfitTracker.renderCostPanel('x', 'birch'); await settle();
    return el.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  };
  const owe = async (b) => ({ birch: b.birch.concat({ crewPay: 'owed', category: 'subcontractor', costType: 'direct', amountCents: 50000, taxCents: 0 }) }), bill = cost({ category: 'materials', amountCents: 600000 });
  ok('the customer page’s cost panel says how much of it is still owed', /35% margin/.test(await panel({}, [bill], owe)) && /\$500 of it pay you still owe/.test(await panel({}, [bill], owe)));
  ok('costs typed by hand are kept, with labor added only when its box is empty', /30% margin/.test(await panel({ materialCost: 5000, laborCost: 2000 }, [], owe)) && /45% margin/.test(await panel({ materialCost: 5000 }, [], owe)));
  const unread = await panel({ laborCost: 500 }, [bill], () => Promise.reject(new Error('no')));
  ok('pay owed couldn’t be read: it says so and shows no margin', /didn’t load, so no margin is shown/.test(unread) && !/% margin/.test(unread));

  console.log('D. what Home asks');
  const now = { today: '2026-12-31', hour: 9 };
  const job = (o) => Object.assign({ leadId: 'birch', jobId: null, name: 'Pat Sample', stage: 'crew_scheduled', lost: false, start: '2026-12-29', end: '2026-12-30', doneYmd: '' }, o);
  const asks = (jobs, recs, t) => L.homeAsks([].concat(jobs), recs || [], () => [], t || now).map((a) => a.ask).join();
  ok('a job that ended yesterday', asks(job()) === 'after');
  ok('tomorrow’s job with nobody picked, not next week’s', asks(job({ start: '2027-01-01', end: '2027-01-02' })) === 'before' && asks(job({ start: '2027-01-08', end: '2027-01-08' })) === '');
  ok('not once it’s answered or planned', asks(job(), [went({}, line('marco', 1))]) === '' && asks(job({ start: '2027-01-01', end: '2027-01-02' }), [rec({ planState: 'none' })]) === '');
  ok('put off until tomorrow stays quiet today', asks(job(), [rec({ askOn: '2027-01-01', skips: 1 })]) === '' && asks(job(), [rec({ askOn: '2026-12-31', skips: 1 })]) === 'after');
  ok('an old finished job is never brought up, a planned one is', asks(job({ stage: 'closed', start: '2026-06-01', end: '2026-06-02' })) === '' && asks(job({ stage: 'closed', start: '2026-06-01', end: '2026-06-02' }), [rec({ planState: 'people', plan: [line('marco', 1)] })]) === 'after');
  ok('finished with no dates: the day it was finished counts', asks(job({ stage: 'closed', start: '', end: '', doneYmd: '2026-12-28' })) === 'after' && asks(job({ stage: 'closed', start: '', end: '', doneYmd: '2026-11-01' })) === '');
  ok('a lost job is never asked about', asks(job({ lost: true })) === '');
  ok('who went comes first, the oldest on top', L.homeAsks([job({ leadId: 'a', start: '2026-12-31', end: '2027-01-02' }), job({ leadId: 'b' }), job({ leadId: 'c', end: '2026-12-22' })], [], () => [], now).map((a) => a.leadId).join() === 'c,b,a');
  const bad = B.homeHtml([{ ask: 'after', leadId: 'x"y', jobId: 'j 1', name: '<img src=x>', day: '2026-12-30', skips: 2 }], false, false, '');
  ok('names are escaped and the link is whole', !/<img/.test(bad) && /customer\.html\?id=x%22y&amp;job=j%201#crew-pay-did/.test(bad) && /You put this off 2 times/.test(bad));
  ok('no inline handler, style or script, and no pay amount on Home', !/\son\w+=|style=|<script|\$\d/i.test(bad));

  console.log('E. on the page');
  const page = async (o) => {
    const st = Object.assign({ flag: true, uid: 'co-a', claims: {}, recs: [], leads: [] }, o), byId = {}, on = {}, heard = {}, calls = { reads: 0, sets: [], loads: 0 };
    const el = () => { const e = { id: '', innerHTML: '', hidden: false, setAttribute() {}, remove() { delete byId.bar; }, insertBefore(c) { byId[c.id] = c; }, appendChild(c) { byId.bar = c; } }; return e; };
    const plan = el(); plan.parentNode = el(); byId.todayPlan = plan;
    const w = { console: { warn() {}, log() {} }, Promise, Date, Math, Object, Array, String, Number, Error, isNaN, setTimeout, clearTimeout, navigator: { onLine: true }, CustomEvent: function (t) { this.type = t; }, addEventListener: (t, f) => { (heard[t] = heard[t] || []).push(f); }, dispatchEvent: (e) => { (heard[e.type] || []).forEach((f) => f(e)); },
      document: { getElementById: (id) => byId[id] || null, createElement: el, body: el(), addEventListener: (t, f) => { on[t] = f; }, readyState: 'loading' },
      NBDFlags: { enabled: (f) => f === 'jobCrewPay' && st.flag }, _userClaims: st.claims, _user: { uid: st.uid }, db: 'db', _leads: st.leads, _leadsLoaded: true,
      ScriptLoader: { load: async (s) => { calls.loads++; if (/book/.test(s) && !w.NBDCrewPayBook) vm.runInContext(read('docs/pro/js/job-crew-pay-book.js'), w); } },
      NBDProductionLogic: { jobRange: (l) => (l.scheduledDate ? { start: l.scheduledDate, end: l.scheduledDate } : null) },
      collection: (db, ...a) => a.join('/'), doc: (c, id) => c + '/' + id, serverTimestamp: () => 1, setDoc: async (p, d) => { calls.sets.push([p, d]); st.recs = [Object.assign({ id: p.split('/').pop() }, d)]; },
      getDocs: async (c) => { calls.reads++; if (st.fail) throw Object.assign(new Error('no'), { code: st.fail }); const rs = /jobCrewPay/.test(c) ? st.recs : ROSTER; return { forEach: (f) => rs.forEach((x) => f({ id: x.id, data: () => x })) }; } };
    w.window = w; vm.createContext(w);
    ['sub-payments-logic.js', 'job-crew-pay-logic.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), w));
    vm.runInContext(read('docs/pro/js/production.js'), w);
    return { w, st, byId, calls, on, P: w.NBDProduction, tap: async (a, k) => { const t = { getAttribute: (x) => (x === 'data-jcpb' ? a : k), closest: () => t }; on.click({ target: t, preventDefault() {} }); await settle(); } };
  };
  const by = { birch: [materials] };
  let g = await page({ flag: false, recs: [r] });
  ok('switched off: the same costs back, nothing loaded or read', (await g.P.crewCosts(by)) === by && Object.keys(await g.P.crewOwed([materials])).length === 0 && g.calls.loads === 0 && g.calls.reads === 0);
  g = await page({ recs: [r] });
  ok('on: what is owed is added, and the costs handed in aren’t changed', (await g.P.crewCosts(by)).birch.length === 3 && by.birch.length === 1);
  ok('screens that open together read once', (await g.P.crewOwed([materials])).birch === 50000 && g.calls.reads === 2);
  g = await page({ recs: [r], uid: 'mike', claims: { role: 'manager', companyId: 'co-a' } });
  ok('a manager’s screen reads none of it', (await g.P.crewCosts(by)) === by && g.calls.reads === 0);
  g = await page({ fail: 'permission-denied', uid: 'x', claims: { role: 'company_admin', companyId: 'co-a' } });
  ok('an admin the rules refuse: the costs as they were', (await g.P.crewCosts(by)).birch.length === 1);
  g = await page({ recs: [r, went({ id: 'gone__j9', leadId: 'gone', jobId: 'j9' }, line('marco', 100))] });
  g.w.NBDJobs = { forLead: () => [], loadLead: async () => { throw Object.assign(new Error('no'), { code: 'permission-denied' }); } };
  ok('a customer who was deleted for good doesn’t hide what is owed on the others', (await g.P.crewCosts(by)).birch.length === 3);
  ok('no expenses at all: nobody is called unpaid', Object.keys(await g.P.crewOwed([])).length === 0);
  g = await page({ fail: 'unavailable' });
  ok('no signal: it fails out loud, never "nothing owed"', await g.P.crewCosts(by).then(() => false, () => true));

  const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const lead = { id: 'birch', firstName: 'Pat', lastName: 'Sample', stage: 'crew_scheduled', scheduledDate: d(-1) };
  g = await page({ leads: [lead] });
  await g.P.crewCosts({}); await g.w.NBDCrewPayBook.home();
  ok('Home shows the question', /Pat Sample/.test(g.byId.jcpHome.innerHTML) && /Who went, and what did you pay\?/.test(g.byId.jcpHome.innerHTML));
  await g.tap('later', 'birch');
  const [at, saved] = g.calls.sets[0];
  ok('Later saves one line on that job and asks again tomorrow', g.calls.sets.length === 1 && at === 'companies/co-a/jobCrewPay/birch' && saved.askOn === d(1) && saved.skips === 1 && saved.rev === 1 && saved.didState === '', saved);
  ok('and the question goes away', g.byId.jcpHome.hidden === true);

  g = await page({ leads: [Object.assign({}, lead, { scheduledDate: '' })] });
  await g.P.crewCosts({}); await g.w.NBDCrewPayBook.closed('birch', 'closed'); await settle();
  ok('a job moved to finished: one line asks, with a way to say not now', /Pat Sample<\/b> is finished/.test(g.byId.bar.innerHTML) && /#crew-pay-did/.test(g.byId.bar.innerHTML) && /Not now/.test(g.byId.bar.innerHTML));
  await g.tap('not-now'); ok('Not now takes it away and saves nothing', !g.byId.bar && g.calls.sets.length === 0);
  await g.w.NBDCrewPayBook.closed('birch', 'contract_signed'); ok('any other move asks nothing', !g.byId.bar);
  g = await page({ leads: [lead], recs: [r] });
  await g.P.crewCosts({}); await g.w.NBDCrewPayBook.closed('birch', 'closed'); ok('and nothing once it is answered', !g.byId.bar);

  g = await page({ leads: [lead] });
  g.w.NBDJobs = { recordsFor: (ls) => ls.concat(Object.assign({}, lead, { _jobId: 'j2', _jobTitle: 'Gutters', stage: 'closed' })), forLead: () => [] };
  g.P.jobClosed('birch', 'closed', 'j2'); await settle();
  ok('another of their jobs moved to finished: that one is asked about', /Pat Sample, Gutters<\/b> is finished/.test(g.byId.bar.innerHTML) && /job=j2#crew-pay-did/.test(g.byId.bar.innerHTML));

  // The flags can come after the customer page has drawn its figures: each one is then read again, with pay still owed in it.
  const flagsLate = async (o, typed) => {
    const p = await page(Object.assign({ recs: [r] }, o)), drawn = { list: 0, panel: [] }, box = { value: typed || '', defaultValue: '' };
    Object.assign(p.w, { _customerId: 'birch', _currentLead: lead, JobCloseout: { render: () => { drawn.list++; } }, ProfitTracker: { renderCostPanel: (el, id) => drawn.panel.push(el + ' ' + id) } });
    p.byId.closeoutPanel = { __jcoCosts: { at: 5, loading: false } }; p.byId.profitPanel = { firstElementChild: {}, querySelectorAll: () => [box] };
    if (o.lost) p.w.ScriptLoader.load = async () => {};
    p.w.dispatchEvent({ type: 'nbd:flags-loaded' }); await settle();
    return Object.assign(drawn, { at: p.byId.closeoutPanel.__jcoCosts.at, loads: p.calls.loads });
  };
  let late = await flagsLate({});
  ok('flags that come late: the close-out list and the cost panel read again', late.list === 1 && late.at === 0 && late.panel.join() === 'profitPanel birch', late);
  ok('but not the cost panel while a cost is being typed in it', (await flagsLate({}, '500')).panel.length === 0);
  late = await flagsLate({ lost: true }); ok('the file didn’t load: the cost panel is drawn again, and says so itself', late.panel.length === 1, late);
  late = await flagsLate({ flag: false }); ok('switched off: nothing is loaded or drawn again', late.loads === 0 && late.list === 0 && late.panel.length === 0, late);

  console.log('F. the server');
  ok('its two copies are byte for byte the browser’s', ['job-crew-pay-logic.js', 'sub-payments-logic.js'].every((f) => read('functions/' + f) === read('docs/pro/js/' + f)));
  const db = (recs, log) => ({ collection: (c) => { const q = (f) => ({ where: (k, op, v) => q((x) => x[k] === v), get: async () => { log.push(c); return { docs: (/jobCrewPay/.test(c) ? recs : ROSTER).filter(f).map((x) => ({ id: x.id, data: () => x })) }; } }); return q(() => true); } });
  let log = []; const mine = [materials, cost()];
  ok('nothing saved: the same list after one read', (await withPayOwed({ db: db([], log), companyId: 'co-a', expenses: mine, jobsByLead: () => { throw new Error('not needed'); } })) === mine && log.join() === 'companies/co-a/jobCrewPay');
  const out = await withPayOwed({ db: db([r], []), companyId: 'co-a', leadId: 'birch', expenses: mine, jobsByLead: () => null });
  ok('pay still owed is added once, and every real cost is kept', out.length === 3 && out[0] === materials && out[2].amountCents === 30000 && out[2].crewPay === 'owed', out);

  const MG = require('../functions/customer-merge-logic.js'), dup = { id: 'dup', stage: 'closed' };
  const jobs = MG.jobsToCopy(dup, [{ id: 'j1', createdAt: 1 }, { id: 'j2', createdAt: 2 }]);
  const moved = MG.crewPayToCopy([went({ id: 'dup', leadId: 'dup' }, line('marco', 100)), went({ id: 'dup__j2', leadId: 'dup', jobId: 'j2' }, line('dee', 200))], jobs, 'keep', 'dup');
  ok('two customers merged: who went follows each job to the one kept', moved.length === 2 && moved.every((m) => m.data.leadId === 'keep' && m.id === 'keep__' + m.data.jobId && !m.data.id) && moved.map((m) => m.data.jobId + m.data.did[0].payCents).join() === jobs[0].id + '100,' + jobs[1].id + '200', moved.map((m) => m.id));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
