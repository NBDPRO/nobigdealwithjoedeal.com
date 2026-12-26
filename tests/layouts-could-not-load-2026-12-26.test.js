#!/usr/bin/env node
/**
 * tests/layouts-could-not-load-2026-12-26.test.js - "couldn't load, Retry" is one
 * message in Focus Mode and the Field App, and a failed read is never "nothing to do".
 *
 *   1. kit.js dayState / dayNote / failNote: loading, slow, failed, partly loaded, checking
 *   2. Focus Mode: the REAL layout in a stub DOM through each of those
 *   3. Field App: the same, and its weather (failed, hung, old, retried)
 *   4. Focus Mode: a customer's most urgent reason wins
 *   5. Triage Inbox: the list and the thread keep their full width
 *
 * Run: node tests/layouts-could-not-load-2026-12-26.test.js   (no network, no browser)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + String(detail).slice(0, 500) : '')); }
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function node() {
  const attrs = {};
  return { _h: '', hidden: false, on: {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; },
    setAttribute(k, v) { attrs[k] = v; }, getAttribute: (k) => attrs[k] || null, removeAttribute() {},
    appendChild(c) { c.parentNode = this; return c; }, removeChild() {}, addEventListener(n, f) { this.on[n] = f; }, removeEventListener() {},
    contains: () => true, querySelector: () => null, querySelectorAll: () => [], closest: () => null };
}
async function open(layout, o) {
  let impl = null, now = Date.parse('2026-12-28T14:00:00Z'), shell = null;
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  const body = node(), every = [], later = [], winOn = {}, calls = [];
  body.appendChild = (c) => { if (!shell) shell = c; c.parentNode = body; return c; };
  const w = {
    document: Object.assign(node(), { body, documentElement: node(), createElement: node, getElementById: () => null }),
    console: { log() {}, warn() {} }, Date: Clock, navigator: { onLine: true }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} },
    addEventListener: (n, f) => { (winOn[n] = winOn[n] || []).push(f); }, removeEventListener() {}, MutationObserver: class { observe() {} disconnect() {} },
    setInterval: (f, ms) => { every.push({ f, ms }); return every.length; }, clearInterval() {}, setTimeout: (f, ms) => { later.push({ f, at: now + (ms || 0) }); return later.length; }, clearTimeout: (id) => { if (later[id - 1]) later[id - 1].f = null; },
    LayoutEngine: { implement: (id, x) => { impl = x; }, prefs: () => null, current: () => ({}) },
    NBDToday: { compute: () => o.plan || { appointments: [], total: 0 }, refreshAppointments: () => calls.push('appointments'), appointmentsFailed: () => !!w.apptsFailed },
    NBDHomeAttention: { lastCounts: {}, lastRows: [], render: () => calls.push('calls') },
    loadLeads: () => { calls.push('customers'); return Promise.resolve(); }, _leads: o.leads || [], _leadsLoaded: true, showToast() {},
    fetch: (u) => { calls.push(u); return o.fetch ? o.fetch(u) : Promise.reject(new Error('down')); },
  };
  Object.assign(w, o.win || {});
  w.window = w;
  vm.createContext(w);
  ['kit', layout].forEach((f) => vm.runInContext(read('docs/pro/js/layouts/' + f + '.js'), w));
  impl.mount();
  await settle();
  return { w, calls, html: () => shell.innerHTML,
    async fire(n) { (winOn[n] || []).forEach((f) => f({})); await settle(); },
    async tick(ms) { now += ms; later.filter((t) => t.f && t.at <= now).forEach((t) => { const f = t.f; t.f = null; f(); }); every.forEach((e) => e.f()); await settle(); },
    async click(k, v) { const t = { getAttribute: (x) => (x === k ? v : null) }; t.closest = (sel) => (sel.indexOf('[' + k + ']') !== -1 ? t : null); shell.on.click({ target: t, preventDefault() {} }); await settle(); } };
}

(async () => {
  console.log('\n1. the shared message');
  {
    const K = require(path.join(ROOT, 'docs/pro/js/layouts/kit.js'));
    const h = K.failNote('<b>x</b>', 'data-fo="reload"');
    ok('text is escaped, the button says Retry and carries the layout\'s own attribute', h.indexOf('<b>') === -1 && /<button type="button" class="lk-retry" data-fo="reload">Retry</.test(h) && /role="alert"/.test(h), h);
    ok('an attribute that is not a plain data attribute is dropped', !/onclick/.test(K.failNote('x', 'onclick="a()"')));
    ok('two missing parts read as a sentence', /Today&#39;s appointments and your calls couldn&#39;t load, so someone may be missing here\./.test(K.dayNote({ state: 'partial', missing: ["today's appointments", 'your calls'] }, 'data-a="b"')));
    ok('nothing to say when all is well', K.dayNote({ state: 'ok', missing: [] }) === '' && K.dayNote({ state: 'loading', missing: [] }) === '');
  }

  for (const [name, layout, attr, empty] of [['Focus Mode', 'focus', 'data-fo', /Nothing needs you right now/], ['Field App', 'field', 'data-fa', /Nothing is due today/]]) {
    console.log('\n' + (layout === 'focus' ? 2 : 3) + '. ' + name);
    let m = await open(layout, { win: { _leadsLoaded: false } });
    ok('while loading it says so, with no Retry yet', /Loading your day/.test(m.html()) && !/lk-retry/.test(m.html()));
    await m.tick(16000);
    ok('still nothing after 15 s: it says the signal may be weak, with Retry', /Still loading\. The signal may be weak\./.test(m.html()) && /lk-retry/.test(m.html()), m.html().slice(-400));
    m.w._loadLeadsLastError = { code: 'unavailable' };
    await m.tick(1500);
    ok('the load failed: "couldn\'t load", never a blank or an empty day', /Your day couldn&#39;t load\./.test(m.html()) && !empty.test(m.html()));
    m.calls.length = 0;
    await m.click(attr, 'reload');
    ok('Retry asks again for customers, appointments and calls', ['customers', 'appointments', 'calls'].every((c) => m.calls.indexOf(c) !== -1), m.calls.join());
    m.w._leadsLoaded = true; m.w._loadLeadsLastError = null;
    await m.fire('nbd:data-refreshed');
    ok('...and the day comes up', empty.test(m.html()) && !/lk-retry/.test(m.html()), m.html().slice(-400));
    m.w.apptsFailed = true;
    await m.tick(1500);
    ok('appointments failed: an empty list is not "nothing to do"', /Today&#39;s appointments couldn&#39;t load/.test(m.html()) && /Can(&#39;|')t confirm your/.test(m.html()) && !empty.test(m.html()), m.html().slice(-500));
    m = await open(layout, { win: { NBDHomeAttention: { lastRows: null } } });
    ok('calls not read yet: "Checking your calls", not all clear', /Checking your calls/.test(m.html()) && !empty.test(m.html()));
  }

  console.log('\n3b. Field App weather');
  {
    const leads = [{ id: 'A', firstName: 'Pat', lat: 39.1, lng: -84.5 }];
    const plan = { total: 1, appointments: [{ key: 'appt:1', leadId: 'A', name: 'Pat', timeLabel: '9 AM', sortMs: 1 }] };
    let mode = 'down', hung = [];
    const json = (v) => Promise.resolve({ ok: true, json: () => Promise.resolve(v) });
    const fetch = (u) => mode === 'down' ? Promise.reject(new Error('x')) : mode === 'hang' ? new Promise((r) => hung.push(r))
      : /points/.test(u) ? json({ properties: { forecast: 'https://api.weather.gov/f' } }) : json({ properties: { periods: [{ temperature: 41, shortForecast: 'Rain', probabilityOfPrecipitation: { value: 60 } }] } });
    const m = await open('field', { leads, plan, fetch });
    const wx = () => m.calls.filter((c) => /weather/.test(c)).length;
    ok('it failed: "Weather couldn\'t load", with Retry', /Weather couldn&#39;t load\./.test(m.html()) && /data-fa="wx-retry"/.test(m.html()), m.html().slice(0, 600));
    const n = wx();
    await m.fire('nbd:data-refreshed');
    ok('a repaint does not hammer a feed that is down', wx() === n);
    mode = 'up';
    await m.click('data-fa', 'wx-retry');
    ok('Retry brings it', /41°F · Rain · 60% rain/.test(m.html()) && !/Weather couldn/.test(m.html()));
    mode = 'down';
    await m.tick(61 * 60000); await m.fire('nbd:data-refreshed');
    ok('an hour later the refresh fails: the old weather stays, with its time', /41°F · Rain · 60% rain · as of \d/.test(m.html()) && /Weather couldn&#39;t refresh\./.test(m.html()), m.html().slice(0, 700));
    mode = 'hang';
    await m.click('data-fa', 'wx-retry');
    ok('while it asks again the old one is still there', /41°F/.test(m.html()));
    await m.tick(10500);
    ok('no answer in 10 s counts as failed', /Weather couldn&#39;t refresh\./.test(m.html()));
  }

  console.log('\n4. the most urgent reason wins');
  {
    const F = require(path.join(ROOT, 'docs/pro/js/layouts/focus.js'));
    const NOW = Date.UTC(2026, 11, 28, 14);
    const q = F.buildQueue({
      appointments: [{ key: 'appt:1', leadId: 'A', name: 'Pat Oak', sortMs: NOW + 9 * 3600000, timeLabel: '6 PM' }, { key: 'appt:2', leadId: 'B', name: 'Bo Elm', sortMs: NOW + 9 * 3600000, timeLabel: '6 PM' }],
      calls: [{ key: 'c:1', leadId: 'A', name: 'Pat Oak', urgent: true, summary: 'Water coming in' }],
      estimates: [{ key: 'e:1', leadId: 'C', name: 'Cy', daysOut: 3 }], stalled: [{ key: 's:1', leadId: 'C', name: 'Cy', daysLate: 1 }],
    }, NOW);
    ok('an urgent call beats an appointment tonight, and the person is listed once', q.map((r) => r.key).join() === 'c:1,s:1,appt:2', q.map((r) => r.key).join());
    ok('an appointment later today says so, not "On your list today"', q[2].why === 'Appointment 6 PM' && /confirming our 6 PM appointment today/.test(F.draftFor(q[2], NOW)), q[2].why);
  }

  console.log('\n5. Triage Inbox width');
  ok('the site\'s 5% section padding is taken off the list and the thread', /\.ib-list, html\[data-layout="inbox"\] \.ib-thread \{ padding: 0 !important; \}/.test(read('docs/pro/css/layouts/inbox.css')));
  ok('control: that padding is still in the sheet the dashboard loads', /section[^{]*\{[^}]*padding-left:[^;]*!important/.test(read('docs/assets/css/nbd-mobile.css')) && /nbd-mobile\.css/.test(read('docs/pro/dashboard.html')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
