#!/usr/bin/env node
/**
 * tests/layout-switch-2026-12-26.test.js - change layouts from the Menu or the
 * search box, with the same customer still open.
 *
 *   1. the REAL layout-system.js: which layouts are offered, a switch is the rep's
 *      own saved pick for this screen size, a company lock and unread settings hold
 *   2. the customer comes along, also across a layout that shows none
 *   3. every layout with a customer on screen says who, and opens the one it is handed
 *   4. the Menu and the search box
 *
 * Run: node tests/layout-switch-2026-12-26.test.js   (no network, no browser)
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
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

function node(tag) {
  const attrs = {}, l = {};
  return { tagName: tag || 'div', _h: '', hidden: false, style: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, scrollTo() {}, focus() {},
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; }, attrs,
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: (k) => (k in attrs ? attrs[k] : null), removeAttribute(k) { delete attrs[k]; }, hasAttribute: (k) => k in attrs,
    appendChild(c) { c.parentNode = this; this.children.push(c); setImmediate(() => { if (c.onload) c.onload(); (c._l && c._l.load || []).forEach((f) => f()); }); return c; }, removeChild() {}, insertBefore(c) { return c; },
    addEventListener(n, f) { (l[n] = l[n] || []).push(f); }, removeEventListener() {}, _l: l, contains: () => true, querySelector: () => null, querySelectorAll: () => [], closest: () => null, getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }) };
}
function browser(o) {
  const docL = {}, winL = {}, store = {}, writes = [], toasts = [], went = [], cmds = new Map();
  const doc = Object.assign(node('document'), { readyState: 'complete', documentElement: node('html'), head: node('head'), body: node('body'), createElement: node, getElementById: () => null, activeElement: null,
    addEventListener: (n, f) => { (docL[n] = docL[n] || []).push(f); }, dispatchEvent: (e) => { (docL[e.type] || []).forEach((f) => f(e)); return true; },
    querySelector: (s) => (s === '.view.active' ? { id: 'view-' + w.view } : null) });
  const docs = o.docs || {};
  const w = { document: doc, console: { log() {}, warn() {} }, view: 'home', innerWidth: o.width || 1280, matchMedia: () => ({ matches: false }), navigator: { onLine: true },
    addEventListener: (n, f) => { (winL[n] = winL[n] || []).push(f); }, removeEventListener() {}, setTimeout: (f, ms) => (ms > 1000 ? 0 : setTimeout(f, 0)), clearTimeout, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, MutationObserver: class { observe() {} disconnect() {} }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {} },
    _user: { uid: 'u1' }, _userClaims: { companyId: 'c1', role: 'owner' }, db: {}, doc: (...a) => ({ path: a.slice(1).join('/') }),
    getDoc: (r) => (docs[r.path] === 'FAIL' ? Promise.reject(new Error('offline')) : Promise.resolve({ exists: () => !!docs[r.path], data: () => docs[r.path], metadata: { fromCache: false } })),
    setDoc: (r, d) => { writes.push([r.path, d]); return Promise.resolve(); }, showToast: (m) => toasts.push(m), goTo: (v) => { went.push(v); w.view = v; },
    NBDCommand: { registerAction: (a) => cmds.set(a.id, a), unregisterAction: (id) => cmds.delete(id) },
    fetch: () => Promise.reject(new Error('x')), _leadsLoaded: true, _leads: o.leads || [], NBDToday: { compute: () => o.plan || {}, refreshAppointments() {} } };
  Object.assign(w, o.win || {});
  w.window = w;
  vm.createContext(w);
  return { w, doc, writes, toasts, went, cmds, click: (t) => (docL.click || []).forEach((f) => f({ target: t, preventDefault() {} })) };
}
const run = (b, f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), b.w);

(async () => {
  const engine = async (o) => {
    const b = browser(o || {}), log = [];
    run(b, 'layout-system');
    await settle();
    if (o && o.hydrate !== false) { await b.w.LayoutEngine.hydrate().catch(() => {}); await settle(); }
    ['focus', 'mission', 'inbox', 'crew'].forEach((id) => { let who = null; b.w.LayoutEngine.implement(id, { mount() { who = null; }, unmount() {}, customer: () => who, openCustomer: (x) => { who = x; log.push(id + ':' + x); }, pick: (x) => { who = x; } }); b[id] = (x) => { who = x; }; });
    b.w.LayoutEngine.implement('bento', { mount() {}, unmount() {} });
    return Object.assign(b, { E: b.w.LayoutEngine, log });
  };

  console.log('\n1. the switch');
  {
    let b = await engine({});
    const names = b.E.choices().map((c) => c.id);
    ok('a computer is offered every layout made for it, not the phone-only Field App', names.indexOf('mission') !== -1 && names.indexOf('classic') !== -1 && names.indexOf('field') === -1, names.join());
    b.w.view = 'crm';
    await b.E.switchTo('mission'); await settle();
    const last = b.writes[b.writes.length - 1];
    ok('it is applied and saved as the rep\'s own pick for this screen size', b.E.current().id === 'mission' && last[0] === 'userSettings/u1' && last[1].layout.byDevice.desktop === 'mission' && last[1].layout.byDevice.phone === null, JSON.stringify(last));
    ok('from another page it goes Home, where the layout lives', b.went.join() === 'home');
    b.w.view = 'crm'; b.went.length = 0;
    await b.E.switchTo('classic'); await settle();
    ok('back to Classic leaves you on the page you were on', b.E.current().id === 'classic' && b.went.length === 0);
    const n = b.writes.length;
    ok('a layout this screen cannot show is refused in words', (await b.E.switchTo('field')) === false && b.writes.length === n && /isn't available on this screen/.test(b.toasts.pop()));

    b = await engine({ docs: { 'companies/c1/settings/layout': { defaultLayout: 'focus', locked: true } } });
    ok('a company lock: nothing is offered, and it says why', b.E.choices().length === 0 && (await b.E.switchTo('mission')) === false && /Your company picks the layout/.test(b.toasts.pop()) && !b.writes.length && !b.cmds.size);
    b = await engine({ docs: { 'companies/c1/settings/layout': { allowed: ['focus'] } } });
    ok('a company that allows some: only those, and Classic', b.E.choices().map((c) => c.id).sort().join() === 'classic,focus', b.E.choices().map((c) => c.id).join());
  }

  console.log('\n2. the customer comes along');
  {
    const b = await engine({});
    await b.E.switchTo('mission'); await settle();
    ok('nobody open: nobody is opened', b.log.length === 0);
    b.mission('L7');
    await b.E.switchTo('focus'); await settle();
    ok('Mission Control to Focus Mode', b.log.join() === 'focus:L7', b.log.join());
    await b.E.switchTo('bento'); await settle(); await b.E.switchTo('inbox'); await settle();
    ok('still them after a layout that shows no customer', b.log.join() === 'focus:L7,inbox:L7', b.log.join());
    b.inbox('L9');
    await b.E.switchTo('crew'); await settle();
    ok('a new pick replaces them', b.log.pop() === 'crew:L9');
    await b.E.apply('mission', { source: 'storm' }); await settle();
    ok('a layout that opens by itself (a storm offer) opens nobody', b.log.length === 2, b.log.join());
  }

  console.log('\n3. the layouts themselves');
  {
    const leads = [{ id: 'A', firstName: 'Ann', stage: 'new', lat: 39.1, lng: -84.5 }, { id: 'B', firstName: 'Bo', stage: 'new', lat: 39.2, lng: -84.4 }];
    const plan = { calls: [{ key: 'c:1', leadId: 'A', name: 'Ann', missed: true }] };
    const files = { mission: ['layouts/mapview', 'layouts/mission-logic', 'layouts/routeplan'], focus: [], field: [], inbox: [], crew: ['schedule-window', 'production-logic', 'schedule-planner-logic'] };
    for (const id of Object.keys(files)) {
      const b = browser({ leads, plan, width: 390 });
      let impl = null;
      b.w.LayoutEngine = { implement: (x, i) => { impl = i; }, prefs: () => null, current: () => ({ id }), resolve: () => ({ id }), choices: () => [], saveUser: () => Promise.resolve() };
      ['layouts/kit'].concat(files[id], 'layouts/' + id).forEach((f) => run(b, f));
      if (id === 'mission') b.w.NBDMapView.create = () => Promise.resolve(null);
      let err = '';
      try {
        impl.mount(); await settle();
        const none = impl.customer();
        impl.openCustomer('B'); await settle();
        const b1 = impl.customer();
        impl.openCustomer('GONE'); await settle();
        ok(id + ': nobody at first, then the customer it is handed; one that no longer exists changes nothing', !none && b1 === 'B' && impl.customer() === 'B', [none, b1, impl.customer()].join());
        impl.unmount();
      } catch (e) { err = e && e.stack; ok(id + ' runs', false, err); }
      if (id === 'focus') {
        const F = b.doc.body.children[0].innerHTML;
        ok('focus: someone not on today\'s list comes first, with a reason; the list follows', /You had them open on the last screen/.test(F) && /1 of 2/.test(F), F.slice(0, 600));
      }
    }
  }

  console.log('\n4. the Menu and the search box');
  {
    const b = await engine({});
    run(b, 'layouts/kit');
    const m = b.w.NBDLayoutKit.menuItems('mc');
    ok('the Menu folds the other layouts under "Switch layout", without the one in use', /<summary>Switch layout<\/summary>/.test(m) && /data-lk-layout="mission">Mission Control</.test(m) && !/data-lk-layout="classic"/.test(m));
    ok('"Customize this screen" is still last', /data-hc-open="">Customize this screen<\/button>$/.test(m));
    const t = { getAttribute: () => 'focus' };
    b.click({ closest: (s) => (s === '[data-lk-layout]' ? t : null) }); await settle();
    ok('a tap switches', b.E.current().id === 'focus');
    ok('the search box lists the others, and not the one in use', b.cmds.has('layout-mission') && b.cmds.has('layout-classic') && !b.cmds.has('layout-focus') && b.cmds.get('layout-mission').label === 'Switch to Mission Control' && /layout/.test(b.cmds.get('layout-mission').keywords));
    b.cmds.get('layout-mission').run(); await settle();
    ok('...and runs the same switch', b.E.current().id === 'mission' && !b.cmds.has('layout-mission') && b.cmds.has('layout-focus'));
    const css = read('docs/pro/css/layouts/kit.css');
    ok('the list scrolls inside the menu, with 44 px rows', /\.lk-switch-list \{[^}]*max-height:[^}]*overflow-y: auto/.test(css) && /\.lk-switch > summary \{[^}]*min-height: 44px/.test(css));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
