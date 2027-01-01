/**
 * tests/production-late-refresh-2026-12-31.test.js
 *
 * docs/pro/js/production.js redraws itself when the switches, the job's orders or the leads finish loading. On a slow
 * phone that lands while someone is filling in a form, or after a newer drawing:
 *   1  the customer page's Production panel: a permit marked "Not required" was put back to "Still to do" and saved so;
 *   2  the Schedule view's 7-day strip: an older drawing came in last and took the Google busy hours off.
 * (Authed E2E @shard3, phone-production-flow.spec.js tests 1 and 4, Dec 31 2026.) The real files run in a vm with a tiny
 * stand-in for the page. Zero deps. Run: node tests/production-late-refresh-2026-12-31.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' : ' + JSON.stringify(detail) : '')); }
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

function page(ids) {
  const byId = {}, on = {}, winOn = {}, saved = [], held = [];
  let typed = {};
  const el = (id) => {
    let html = '';
    return { id, hidden: true, textContent: '', dataset: {}, parentNode: { insertBefore() {} }, get innerHTML() { return html; },
      set innerHTML(v) { html = String(v); if (id === 'productionPanel') typed = {}; },   // drawing the panel again empties its form
      querySelector: (q) => (q === '.pr-strip' && /<ol class="pr-strip"/.test(html)
        ? { set outerHTML(v) { html = html.replace(/<ol class="pr-strip"[\s\S]*?<\/ol>/, () => v); } } : null) };
  };
  ids.forEach((id) => { byId[id] = el(id); });
  const panel = () => (byId.productionPanel ? byId.productionPanel.innerHTML : '');
  const field = (id) => { const m = panel().match(new RegExp('id="' + id + '"[^>]*value="([^"]*)"')); return m ? { id, value: id in typed ? typed[id] : m[1] } : null; };
  const w = {
    console: { log() {}, warn() {} }, setTimeout: () => 0, clearTimeout() {}, Promise, Date, Math, JSON, Object, Array, String, Number, RegExp, Error, Intl, Set, Map, parseInt, parseFloat, isFinite, isNaN,
    document: { readyState: 'loading', getElementById: (id) => byId[id] || field(id), createElement: () => el(''), addEventListener: (t, f) => { (on[t] = on[t] || []).push(f); },
      querySelector: (q) => { if (q !== 'input[name="prPermit"]:checked') return null; const m = panel().match(/name="prPermit" value="(\w+)" checked/); return typed.prPermit ? { value: typed.prPermit } : m ? { value: m[1] } : null; } },
    location: { hash: '' }, navigator: { onLine: true }, CustomEvent: function (t) { this.type = t; }, dispatchEvent: (e) => { for (const f of winOn[e.type] || []) f(e); }, addEventListener: (t, f) => { (winOn[t] = winOn[t] || []).push(f); },
    _userClaims: {}, _user: { uid: 'co-a' }, db: 'db', doc: (...p) => p.slice(1).join('/'), collection: (...p) => p.slice(1).join('/'),
    query: (c) => c, where: () => null, getDocs: (c) => new Promise((r) => { const go = () => r({ forEach() {} }); if (/orders/.test(c)) held.push(go); else go(); }),
    updateDoc: async (p, d) => { saved.push(Object.assign({ path: p }, d)); }, serverTimestamp: () => 'NOW',
    _customerId: 'birch', _leadDoc: { id: 'birch', userId: 'co-a', stage: 'job_created', jobType: 'cash' }, _leads: [],
  };
  w.window = w; vm.createContext(w);
  for (const f of ['schedule-window.js', 'production-logic.js', 'production.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), w, { filename: f });
  const press = async (sel, ds) => {
    const b = { id: '', dataset: ds, disabled: false, closest: (q) => (q.includes('data-pr-action') || q === '#productionPanel' ? b : null), matches: () => false };
    for (const f of on.click || []) f({ target: b, preventDefault() {}, stopPropagation() {} });
    await settle();
  };
  const type = (key, value) => {
    typed[key] = value;
    const t = { id: key === 'prPermit' ? '' : key, name: key, value, dataset: {}, closest: (q) => (/pr-edit|productionPanel/.test(q) ? byId.productionPanel : null) };
    for (const k of ['input', 'change']) for (const f of on[k] || []) f({ target: t });
  };
  return { w, byId, saved, held, press, type, panel, fire: async (t) => { for (const f of winOn[t] || []) f({ type: t }); await settle(); } };
}

(async () => {
  console.log('1. the Production panel keeps what is being typed');
  {
    const p = page(['productionPanel']);
    await p.fire('nbd:flags-loaded');            // the first drawing waits on the job's orders
    await p.fire('nbd:flags-loaded');            // the next one does not
    ok('the panel is up while the orders still load', /data-pr-step="permit"/.test(p.panel()) && p.held.length > 0, p.held.length);
    await p.press('permit', { prAction: 'open', prStep: 'permit' });
    ok('the permit form is open', /data-pr-edit="permit"/.test(p.panel()));
    p.type('prPermit', 'none'); p.type('prPermitCity', 'Mason');
    p.w._leadDoc.scheduledDate = '2027-01-06';
    p.held.splice(0).forEach((go) => go()); await settle();   // the orders land now
    await p.fire('nbd:data-refreshed');
    ok('the strip above the form still picks up the news', /data-pr-step="start"[\s\S]*?Jan 6/.test(p.panel()), p.panel().slice(0, 1600));
    await p.press('save', { prAction: 'save-permit' });
    ok('"Not required" is saved as picked, with the city', p.saved.length === 1 && p.saved[0].permitNotRequired === true && p.saved[0].permitCity === 'Mason', p.saved);
    ok('the form closes once it is saved', !/data-pr-edit="permit"/.test(p.panel()) && /Not required/.test(p.panel()));
    await p.press('permit', { prAction: 'open', prStep: 'permit' });
    p.w._leadDoc.permitCity = 'Milford';
    await p.fire('nbd:data-refreshed');
    ok('a form nobody has typed in is still redrawn with the news', /id="prPermitCity"[^>]*value="Milford"/.test(p.panel()));
  }

  console.log('2. the 7-day strip: the newest drawing stays');
  {
    const p = page(['schedBusyStrip']);
    const S = p.w.NBDScheduleWindow, d = new Date();
    const today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const at = S.localToUtcMs(S.addDays(today, 1), '09:00');
    let late;
    const answers = [new Promise((r) => { late = r; }), Promise.resolve({ configured: true, blocks: [{ startMs: at, endMs: at + 7200000, calendars: ['a'], titles: [] }] })];
    let asked = 0;
    p.w.NBDGoogleCalendarUI = { busyBetween: () => answers[Math.min(asked++, 1)] };
    const older = p.w.NBDProduction.renderSchedExtras();
    const newer = p.w.NBDProduction.renderSchedExtras(true);
    await newer;
    const busy = () => (p.byId.schedBusyStrip.innerHTML.split('bs-day').slice(1).join('').match(/bs-cell bs-busy/g) || []).length;
    ok('the newer drawing shows the two busy hours', busy() === 2, busy());
    late(null); await older; await settle();
    ok('an older one that ends last leaves them there', busy() === 2, busy());
    await p.w.NBDProduction.renderSchedExtras();
    ok('and so does the next drawing', busy() === 2 && asked === 2, [busy(), asked]);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
