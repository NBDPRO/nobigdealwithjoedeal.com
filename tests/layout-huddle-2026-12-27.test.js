/**
 * tests/layout-huddle-2026-12-27.test.js — L09 Morning Huddle (J-078).
 *
 *   1. the rules: greeting, stops, jobs that are not ready, what needs an answer
 *      (order, one row per reason), overdue money, the evening lines
 *   2. the screen, run for real in a small page: numbers match the plan; a list
 *      that could not load is never a zero; no money for a rep; saved stops show
 *      in a dead spot, and only today's and only this account's
 *   3. nothing is sent or written
 *   4. registration, stylesheet scope, picker, Customize
 *   5. the weather line (roof-weather.js outlook)
 *
 * Run: node tests/layout-huddle-2026-12-27.test.js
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
const H = require(path.join(ROOT, 'docs/pro/js/layouts/huddle.js'));
const PL = require(path.join(ROOT, 'docs/pro/js/production-logic.js'));
const SW = require(path.join(ROOT, 'docs/pro/js/schedule-window.js'));
const CW = require(path.join(ROOT, 'docs/pro/js/claim-wording-filter.js'));
const SRC = read('docs/pro/js/layouts/huddle.js');

const TODAY = '2026-12-28', NOW = new Date(2026, 11, 28, 9, 0).getTime();
const at = (h, m) => new Date(2026, 11, 28, h, m || 0).getTime();
const jobLead = (id, o) => Object.assign({ id, firstName: 'Job', lastName: id, stage: 'job_created', scheduledDate: '2026-12-29', crew: 'Crew A', permitNotRequired: true }, o);
const ready = (leads, orders) => H.jobsReady(leads, orders, TODAY, PL, SW.addDays, (l) => l.crew);
const one = (o, orders) => ready([jobLead('J1', o)], orders === undefined ? { J1: [{ status: 'ordered', deliveryDate: '2026-12-28' }] } : orders)[0];

console.log('\n1. the rules');
{
  ok('greeting by the clock, 4:15 AM included', H.greeting(4) === 'Good morning' && H.greeting(12) === 'Good afternoon' && H.greeting(18) === 'Good evening');
  const st = H.stopList([
    { key: 'a', leadId: 'L1', name: 'Early', sortMs: at(7), timeLabel: '7:00 AM' }, { key: 'b', name: 'Just started', sortMs: at(8, 45) },
    { key: 'c', name: 'Crew day', source: 'job', sortMs: at(7) }, { key: 'd', name: 'Later', sortMs: at(13) }], NOW, { d: 1 });
  ok('a stop is past 30 minutes after it starts; a crew day is not; a marked stop is done', st.map((s) => s.state).join() === 'past,ahead,ahead,done', st.map((s) => s.state).join());

  ok('a job with a crew, no permit needed and a delivery before the start is ready', one().missing.length === 0 && one().when === 'Tomorrow', JSON.stringify(one()));
  ok('no crew, permit not answered, nothing ordered: each is named', one({ crew: '', permitNotRequired: false }, {}).missing.join() === 'no crew picked,permit not answered,no material order', one({ crew: '', permitNotRequired: false }, {}).missing.join());
  ok('an order with no date, and one that lands after the start day', one({}, { J1: [{ status: 'ordered', orderedDate: '2026-12-26' }] }).missing.join() === 'no delivery date'
    && one({}, { J1: [{ status: 'ordered', deliveryDate: '2026-12-30' }] }).missing.join() === 'delivery is after the start day');
  ok('a delivered order is never late', one({}, { J1: [{ status: 'delivered', deliveryDate: '2026-12-30' }] }).missing.length === 0);
  ok('the stage already says ordered and no order is logged: not flagged', one({ stage: 'materials_ordered' }, {}).missing.length === 0);
  ok('orders not known: unknown, never missing', one({}, null).missing.length === 0 && one({}, null).unknown === true);
  ok('work under way and warranty visits are not asked for materials', one({ stage: 'install_in_progress' }, {}).missing.length === 0 && one({ stage: 'warranty_claim' }, {}).missing.length === 0);
  const drop = ready([jobLead('a', { stage: 'lost' }), jobLead('b', { stage: 'install_complete' }), jobLead('c', { deleted: true }), jobLead('d', { scheduledDate: '2027-01-04' }), jobLead('e', { scheduledDate: '2026-12-20' }), jobLead('f', { scheduledDate: null })], {});
  ok('lost, finished, deleted, past, undated and a week out are left off', drop.length === 0, JSON.stringify(drop));
  ok('six days out is the last day shown', ready([jobLead('z', { scheduledDate: '2027-01-03' })], {}).length === 1);

  const plan = {
    promises: [{ key: 'p1', leadId: 'P1', name: 'Pat', promiseTasks: [{ text: 'Send the photos', overdue: true }] }],
    calls: [{ key: 'c1', leadId: 'C1', name: 'Mia', missed: true, count: 2 }, { key: 'c2', leadId: 'C2', name: 'Uma', urgent: true, summary: 'Water coming in' }],
    promised: [], estimates: [{ key: 'e1', leadId: 'E1', name: 'Quiet Q', daysOut: 9 }, { key: 'e2', leadId: 'E2', name: 'Olly', opened: true, openedLabel: 'Opened 3h ago' }],
    money: [{ key: 'inv:1', kind: 'invoice', leadId: 'M1', name: 'Moe', cents: 120050, overdue: true }, { key: 'inv:2', kind: 'invoice', leadId: 'M1', name: 'Moe', cents: 50000, overdue: true },
      { key: 'inv:3', kind: 'invoice', leadId: 'M2', name: 'Not due', cents: 90000, overdue: false }, { key: 'dep:1', kind: 'deposit', leadId: 'M3', name: 'Draft', cents: 70000, overdue: false }],
    stalled: [{ key: 's1', leadId: 'S1', name: 'Slow', daysLate: 4 }],
  };
  const jobs = [{ leadId: 'J1', name: 'Jo Job', when: 'Tomorrow', missing: ['no material order'] }, { leadId: 'J2', name: 'Ready', when: 'Today', missing: [] }];
  const d = H.decisions(plan, { jobs, money: true });
  ok('most pressing first: late promise, urgent call, a job not ready, missed call, opened estimate, overdue invoice, then the quiet ones',
    d.map((r) => r.name).join() === 'Pat,Uma,Jo Job,Mia,Olly,Moe,Quiet Q,Slow', d.map((r) => r.name).join());
  ok('each reason in plain words', d[0].why === 'Past due: Send the photos' && d[2].why === 'Tomorrow: no material order' && d[4].why === 'Opened your estimate 3h ago', d.map((r) => r.why).join(' | '));
  ok('two late invoices for one customer are one row', d.filter((r) => r.act === 'remind').length === 1 && d[5].why === '2 invoices past due');
  ok('no row carries a dollar amount', !/\$/.test(JSON.stringify(d)));
  ok('money off: no invoice is mentioned at all', !H.decisions(plan, { jobs, money: false }).some((r) => r.act === 'remind'));
  ok('overdue cash is the plan\'s own late invoices only', H.overdue(plan).cents === 170050 && H.overdue(plan).count === 2 && H.overdue(null).cents === 0);
  // Joe's list on 2026-12-27: 48 calls and 97 to-dos, 86 of them over a month old
  const dAgo = (n) => new Date(2026, 11, 28 - n), ymd = (n) => { const x = dAgo(n); return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2); };
  const todo = (id, n) => ({ key: 'prom:' + id, leadId: id, name: id, overdue: n > 0, dueYmd: ymd(n), tasks: [{ text: 'x' }] });
  const call = (id, n, o) => Object.assign({ key: id, name: id, latestMs: NOW - n * 86400000 }, o);
  const big = { promised: [todo('late3', 3), todo('done3', 3), todo('late14', 14)].concat(Array.from({ length: 86 }, (_, i) => todo('old' + i, 45))),
    calls: [call('urgent26', 26, { urgent: true }), call('urgent9', 9, { urgent: true }), call('missed6', 6, { missed: true }), call('missed4', 4, { missed: true }), call('plain2', 2)] };
  const b = H.decisions(big, { now: NOW, finished: (id) => id === 'done3' });
  ok('month-old to-dos no longer sit above this week\'s missed calls; newest first within a kind', b.slice(0, 7).map((r) => r.name).join() === 'urgent9,late3,late14,missed4,missed6,plain2,urgent26', b.slice(0, 8).map((r) => r.name).join());
  ok('a to-do on a finished job is last, and nothing is dropped', b[b.length - 1].name === 'done3' && b.length === 94, b.length);
  ok('a late promise never sinks', H.decisions(Object.assign({ promises: [{ key: 'p', leadId: 'p', name: 'Pat', promiseTasks: [{ text: 'x', overdue: true, dueYmd: ymd(40) }] }] }, big), { now: NOW })[0].name === 'Pat');
  const t = H.remindText('Moe Miller');
  ok('the reminder draft: first name, no amount, no claim or threat wording', t === 'Hi Moe, checking in on your open invoice. Do you have any questions about it?' && CW.scanText(t).length === 0 && /^Hi, /.test(H.remindText('')));

  const c = H.dayClose({ stops: st, open: 1, photos: 3, tomorrow: { timeLabel: '8:00 AM', name: 'Tess' }, jobs });
  ok('the evening lines', c.join(' | ') === '4 stops today, 1 marked done | 1 thing still needs an answer | 3 photos still uploading. Keep the app open until they finish | Tomorrow starts at 8:00 AM with Tess | Jo Job’s job starts tomorrow: no material order', c.join(' | '));
  ok('photos not known: nothing is said about them', !/photo/.test(H.dayClose({ stops: [], open: 0, photos: null, tomorrow: null, jobs: null }).join()));
}

// ── the screen in a small page ──
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
function node() {
  const attrs = {}, cls = new Set();
  return { _h: '', hidden: false, on: {}, style: {}, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, f) => { if (f) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
    set innerHTML(v) { this._h = v; this.paints = (this.paints || 0) + 1; }, get innerHTML() { return this._h; },
    setAttribute(k, v) { attrs[k] = v; }, getAttribute: (k) => attrs[k] || null, removeAttribute() {},
    appendChild(c) { c.parentNode = this; return c; }, removeChild(c) { c.parentNode = null; }, addEventListener(n, f) { this.on[n] = f; }, removeEventListener() {},
    contains: () => false, querySelector: () => null, querySelectorAll: () => [], closest: () => null };
}
async function open(o) {
  o = o || {};
  let impl = null, now = NOW, shell = null;
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  const body = node(), every = [], winOn = {}, calls = [], store = Object.assign({}, o.store), root = node(), toasts = [];
  body.appendChild = (c) => { if (!shell) shell = c; c.parentNode = body; return c; };
  const w = {
    document: Object.assign(node(), { body, documentElement: root, createElement: node, getElementById: () => null }),
    console: { log() {}, warn() {} }, Date: Clock, navigator: { onLine: true, userAgent: 'iPhone' }, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    addEventListener: (n, f) => { (winOn[n] = winOn[n] || []).push(f); }, removeEventListener: (n, f) => { winOn[n] = (winOn[n] || []).filter((x) => x !== f); },
    MutationObserver: class { observe() {} disconnect() {} }, setInterval: (f) => { every.push(f); return every.length; }, clearInterval: (i) => { every[i - 1] = () => {}; }, setTimeout: () => 0, clearTimeout() {},
    LayoutEngine: { implement: (id, x) => { impl = x; }, prefs: () => null, current: () => ({}) },
    NBDToday: { compute: () => Object.assign({ appointments: [], money: [] }, o.plan), refreshAppointments() {}, appointmentsFailed: () => !!o.apptsFailed },
    NBDHomeAttention: { lastCounts: {}, lastRows: [], render() {} }, NBDProductionLogic: PL, NBDScheduleWindow: SW,
    NBDProduction: { loadTenantOrders: (f) => { calls.push('orders' + (f ? '!' : '')); return Promise.resolve(o.orders || []); }, tenantOrdersFailed: () => !!w.ordersDown, loadSubs: () => Promise.resolve([]), subById: () => null },
    NBDClosesWeek: { rows: () => o.closes || null }, NBDRevenue: { cached: () => (o.noInvoices ? null : []), status: () => o.revenue || 'ok' },
    _leads: o.leads || [], _leadsLoaded: o.loaded !== false, _user: { uid: 'u1' }, _userClaims: o.claims || {}, showToast: (m) => toasts.push(m), ordersDown: !!o.ordersDown,
  };
  w.window = w;
  vm.createContext(w);
  ['kit', 'huddle'].forEach((f) => vm.runInContext(read('docs/pro/js/layouts/' + f + '.js'), w));
  impl.mount();
  await settle();
  return { w, calls, store, toasts, shell: () => shell, root, impl, winOn, html: () => shell.innerHTML, paints: () => shell.paints,
    async tick(ms) { now += ms; every.forEach((f) => f()); await settle(); },
    async fire(n) { (winOn[n] || []).forEach((f) => f({})); await settle(); },
    async click(a, to) { const t = { getAttribute: (x) => (x === 'data-hu' ? a : x === 'data-to' ? to : null) }; t.closest = () => t; shell.on.click({ target: t, preventDefault() {} }); await settle(); } };
}
const tileOf = (h, id) => { const m = new RegExp('data-hu-tile="' + id + '">(.*?)</button>').exec(h); return m ? m[1].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|') : ''; };
const APPTS = [{ key: 'a1', leadId: 'L1', name: 'Ann <b>Ames</b>', sortMs: at(10), timeLabel: '10:00 AM', address: '1 Elm St, Mason, OH' }];

(async () => {
  console.log('\n2. the screen');
  {
    const p = await open({ plan: { appointments: APPTS, money: [{ key: 'inv:1', kind: 'invoice', leadId: 'L1', name: 'Ann', cents: 120000, overdue: true, phone: '5135550101' }] },
      leads: [{ id: 'L1', firstName: 'Ann', phone: '5135550101' }, jobLead('J1', {})], orders: [], closes: [{ likelihoodPct: 60 }, { likelihoodPct: 70, stale: true }, { likelihoodPct: 40 }] });
    const h = p.html();
    ok('stops, hot closes (stale ones left out), overdue cash and jobs at risk', tileOf(h, 'stops').startsWith('|1|') && tileOf(h, 'hot').startsWith('|1|') && tileOf(h, 'cash').startsWith('|$1,200|') && tileOf(h, 'risk').startsWith('|1|'), ['stops', 'hot', 'cash', 'risk'].map((x) => tileOf(h, x)).join(' '));
    ok('names are escaped', h.indexOf('<b>Ames') === -1 && /Ann &lt;b&gt;Ames/.test(h));
    ok('the next stop comes first, then the numbers, the route, the decisions and the crews', ['data-ns-slot="huddle"', 'hu-tiles', 'hu-route', 'hu-needs', 'hu-crews', 'data-cash-slot="huddle"', 'data-cwk-slot="huddle"'].every((x, i, a) => h.indexOf(x) > (i ? h.indexOf(a[i - 1]) : 0)));
    ok('Remind is an sms: link that asks "ok to text?" first', /data-ps-check="1" data-ps-lead="L1" href="sms:\+15135550101\?&amp;body=Hi%20Ann/.test(h), h.slice(h.indexOf('Remind') - 300, h.indexOf('Remind')));
    ok('Navigate opens the phone\'s maps for that address', /href="[^"]*1%20Elm%20St[^"]*"[^>]*aria-label="Navigate to Ann/.test(h));
    const n = p.paints(); await p.fire('nbd:today-rendered');
    ok('nothing changed: the page is left alone, so the cards inside it do not blink', p.paints() === n);
    await p.click('close');
    ok('the evening screen', /Close out the day/.test(p.html()) && /1 stop today/.test(p.html()) && /Back to the day/.test(p.html()) && !/hu-tiles/.test(p.html()));
    await p.click('day');
    await p.click('sun');
    ok('sunlight is on, and remembered for this device', p.root.classList.contains('sun') && p.store.nbd_field_sun === '1' && /aria-pressed="true">Sunlight: on/.test(p.html()));
    p.impl.unmount();
    ok('leaving it takes the screen, the sunlight class and every listener with it', !p.root.classList.contains('sun') && p.shell().parentNode === null && Object.keys(p.winOn).every((k) => k === 'online' || k === 'offline' || p.winOn[k].length === 0), JSON.stringify(Object.keys(p.winOn).map((k) => k + p.winOn[k].length)));
  }
  {
    const promised = Array.from({ length: 23 }, (_, i) => ({ key: 'prom:T' + i, leadId: 'T' + i, name: 'Todo' + i, overdue: true, dueYmd: i < 3 ? '2026-12-26' : '2026-11-10', tasks: [{ text: 'call them' }] }));
    const p = await open({ plan: { appointments: [], promised }, leads: [{ id: 'T0', firstName: 'A', stage: 'closed' }] });
    const needs = () => { const h = p.html(); return h.slice(h.indexOf('hu-needs'), h.indexOf('hu-crews')); };
    const rows = () => (needs().match(/class="hu-name"/g) || []).length;
    ok('the ten most pressing show, and the count says how many there are', rows() === 10 && /top 10 of 23/.test(needs()) && /Show all 23/.test(needs()), rows());
    ok('the older ones are marked once', (needs().match(/Over two weeks old, or on a finished job/g) || []).length === 1 && needs().indexOf('Todo1<') < needs().indexOf('Over two weeks'));
    await p.click('all');
    ok('one tap shows every one of them', rows() === 23 && /Show fewer/.test(needs()) && !/top 10/.test(needs()), rows());
  }
  {
    const rep = await open({ claims: { role: 'sales_rep', companyId: 'c1' }, plan: { appointments: APPTS, money: [{ key: 'inv:1', kind: 'invoice', leadId: 'L1', name: 'Ann', cents: 120000, overdue: true }] } });
    ok('a sales rep sees no overdue cash, no Cash card and no invoice row', !/Overdue cash|data-cash-slot|\$|past due/.test(rep.html()), rep.html().match(/Overdue cash|data-cash-slot|\$|past due/));
    const adm = await open({ claims: { role: 'company_admin', companyId: 'c1' } });
    ok('a company admin does', /Overdue cash/.test(adm.html()) && /data-cash-slot="huddle"/.test(adm.html()));
  }
  {
    const p = await open({ ordersDown: true, leads: [jobLead('J1', {})], noInvoices: true, revenue: 'failed', apptsFailed: true });
    const h = p.html();
    ok('orders could not load: said with Retry, and the job is not called missing', /Material orders couldn’t load, so they are not checked here/.test(h) && /data-hu="orders">Retry/.test(h) && !/no material order/.test(h) && /materials not checked/.test(tileOf(h, 'risk')), h.slice(h.indexOf('hu-crews'), h.indexOf('hu-crews') + 700));
    ok('invoices could not load: a dash, never $0', tileOf(h, 'cash') === '|–|Overdue cash|could not load|', tileOf(h, 'cash'));
    ok('appointments could not load: never "Nothing is booked today"', /Today’s appointments couldn’t load/.test(h) && !/Nothing is booked today/.test(h) && tileOf(h, 'stops').startsWith('|–|') && /data-hu="reload">Retry/.test(h), tileOf(h, 'stops'));
    p.w.ordersDown = false;
    await p.click('orders');
    ok('Retry asks again, and the answer replaces the message', p.calls.indexOf('orders!') !== -1 && !/couldn’t load, so they are not checked/.test(p.html()) && /no material order/.test(p.html()));
  }
  {
    const p = await open({ loaded: false });
    ok('still loading says so', /Loading your day/.test(p.html()));
    await p.tick(20000);
    ok('slow: a line with Retry', /Still loading\. The signal may be weak/.test(p.html()) && /data-hu="reload"/.test(p.html()));
    const day = { uid: 'u1', ymd: TODAY, at: at(6, 10), stops: [{ key: 'a1', leadId: 'L1', name: 'Ann', time: '10:00 AM', address: '1 Elm St', state: 'ahead' }] };
    const q = await open({ loaded: false, store: { nbd_huddle_day: JSON.stringify(day) } });
    ok('a dead spot: today\'s saved stops, with the time they were saved', /Ann/.test(q.html()) && /Saved on this device at 6:10/.test(q.html()));
    for (const [why, x] of [['yesterday\'s', { ymd: '2026-12-27' }], ['another account\'s', { uid: 'u2' }]]) {
      const r = await open({ loaded: false, store: { nbd_huddle_day: JSON.stringify(Object.assign({}, day, x)) } });
      ok(why + ' saved stops are never shown', !/Ann/.test(r.html()));
    }
    const s = await open({ plan: { appointments: APPTS } });
    await s.click('save');
    const kept = JSON.parse(s.store.nbd_huddle_day);
    ok('Save keeps today\'s stops for this account and says how many', kept.uid === 'u1' && kept.ymd === TODAY && kept.stops.length === 1 && s.toasts[0] === '1 stop saved on this device for today.' && /Saved 9:00/.test(s.html()));
  }

  console.log('\n3. nothing is sent or written');
  {
    const code = K.stripJsComments(SRC);
    ok('no send, no callable, no CRM write', !/\b(sendSms|sendText|sendEmail|httpsCallable|setDoc|updateDoc|addDoc|deleteDoc|moveCard|_saveLead|fetch)\b/.test(code));
    const p = await open({ plan: { appointments: APPTS } });
    for (const a of ['menu', 'sun', 'save', 'close', 'day', 'all', 'orders', 'reload']) await p.click(a);
    ok('every button pressed: only sunlight and today\'s stops are kept, under nbd_ keys (cleared at sign-out)', Object.keys(p.store).sort().join() === 'nbd_field_sun,nbd_huddle_day', Object.keys(p.store).join());
    ok('no inline handlers or styles in what it draws', !/\son[a-z]+=|style="/.test(p.html()));
    ok('no page-level <header> or <section>: the site\'s own rules for them would restyle it', !/<(header|section|main)\b/.test(p.html()));
  }

  console.log('\n4. registration, css, picker, Customize');
  {
    const R = require(path.join(ROOT, 'docs/pro/js/layout-system.js')), d = R.get('huddle');
    ok('registered for phone, tablet and computer; its files load only when it is picked', d && d.surfaces.length === 3 && d.script === 'js/layouts/huddle.js' && d.needs.script.join() === 'js/layouts/kit.js,js/roof-weather.js'
      && !K.parseTags(read('docs/pro/dashboard.html')).$$('script[src]').some((t) => t.attr('src').indexOf('layouts/huddle') !== -1));
    ok('nobody is moved to it', ['phone', 'tablet', 'desktop'].every((s) => R.resolve({ surface: s }).id === 'classic'));
    ok('its files are there', [d.script, d.css].concat(d.needs.script, d.needs.css).every((f) => fs.existsSync(path.join(ROOT, 'docs/pro', f))));
    const rules = K.cssRules(read('docs/pro/css/layouts/huddle.css'));
    const loose = rules.reduce((a, r) => a.concat(r.selectors), []).filter((s) => !/^html(\.sun)?\[data-layout="huddle"\]/.test(s));
    ok('every rule is scoped to it', rules.length > 40 && loose.length === 0, loose.join(' | '));
    const vals = rules.filter((r) => r.selectors[0].indexOf('.sun') === -1).reduce((a, r) => a.concat(Object.keys(r.decls).map((k) => String(r.decls[k]))), []);
    ok('no fixed colours outside sunlight', !vals.some((v) => /#[0-9a-f]{3,8}\b/i.test(v.replace('var(--accent-fg, #fff)', ''))), vals.filter((v) => /#/.test(v)).join(' | '));
    const px = rules.map((r) => r.decls['font-size']).filter((v) => /^\d+px$/.test(String(v))).map(parseFloat);
    const size = (sel) => K.cssRule(read('docs/pro/css/layouts/huddle.css'), 'html[data-layout="huddle"] ' + sel)['min-height'];
    ok('no text under 12 px, and buttons follow the chosen button size', px.length > 10 && px.every((n) => n >= 12) && size('.hu-btn') === 'var(--tap)' && size('.hu-tile') === 'var(--tap)', px.join());
    ok('Settings > Layouts has its picture and its words', (read('docs/pro/js/layouts/picker.js').split('\n    huddle: ').length - 1) === 2);
    const CP = require(path.join(ROOT, 'docs/pro/js/card-prefs.js'));
    ok('Customize lists its cards', CP.idsOf('huddle').join() === 'nextstop,callback,tiles,route,needs,crews,cash,closesweek');
  }

  console.log('\n5. the weather line');
  {
    const win = {}; win.window = win;
    vm.createContext(Object.assign(win, { Math, Number, String, isFinite, Promise, Date, Infinity }));
    vm.runInContext(read('docs/pro/js/roof-weather.js'), win);
    const O = win.NBDRoofWeather.core.outlook, T0 = Date.parse('2026-12-28T05:00:00-05:00');
    const iso = (h) => (h < 24 ? '2026-12-28T' + String(h).padStart(2, '0') : '2026-12-29T' + String(h - 24).padStart(2, '0')) + ':00:00-05:00';
    const day = (from, wet) => Array.from({ length: 20 }, (_, i) => ({ startTime: iso(from + i), endTime: iso(from + i + 1), temperature: 41, temperatureUnit: 'F', shortForecast: wet(from + i) ? 'Rain' : 'Cloudy', probabilityOfPrecipitation: { value: wet(from + i) ? 80 : 10 } }));
    ok('dry until the rain', O(day(5, (h) => h >= 15), T0).text === 'Dry until 3 PM' && O(day(5, (h) => h >= 15), T0).temp === 41);
    ok('rain until it stops', O(day(5, (h) => h < 11), T0).text === 'Rain until 11 AM');
    ok('dry all day', O(day(5, () => false), T0).text === 'Dry through 7 PM', O(day(5, () => false), T0).text);
    ok('a change after midnight says tomorrow', O(day(18, (h) => h >= 26), Date.parse('2026-12-28T18:00:00-05:00')).text === 'Dry until 2 AM tomorrow');
    ok('hours already over are skipped', O(day(3, (h) => h === 3), T0).text === 'Dry through 7 PM', O(day(3, (h) => h === 3), T0).text);
    ok('snow is called snow; nothing to go on says nothing', O([{ startTime: iso(5), endTime: iso(6), shortForecast: 'Light Snow' }], T0).text === 'Snow or ice through 6 AM' && O([], T0).text === '' && O(null, T0).text === '');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
