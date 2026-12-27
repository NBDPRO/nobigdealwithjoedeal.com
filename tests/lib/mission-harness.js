/**
 * tests/lib/mission-harness.js - runs the REAL layouts/mission.js (with the real
 * kit, mission-logic and routeplan) in a vm: a DOM just big enough for its slots,
 * a map that records what it was told, and data the test sets. No network.
 *
 *   const m = await mission({ leads, reports, warnings });
 *   m.click({ 'data-mc': 'pick', 'data-id': 'L1' });  m.map.calls;  m.slot('left');
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };

function node(tag) {
  const attrs = {};
  return {
    tagName: String(tag || 'div').toUpperCase(), children: [], _h: '', hidden: false, on: {}, className: '', style: {}, value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs, removeAttribute(k) { delete attrs[k]; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; }, removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    addEventListener(n, f) { (this.on[n] = this.on[n] || []).push(f); }, removeEventListener() {},
    contains: () => true, querySelector: () => null, querySelectorAll: () => [], closest: () => null, isConnected: true,
  };
}

/** A map that keeps the last of everything and a log of the calls that move it. */
function fakeMap() {
  const m = {
    heat: [], fits: 0, pins: [], swaths: [], routes: [], moves: [], calls: [], on: (n, f) => { m['on_' + n] = f; },
    setPins: (p) => { m.pins = p; }, setSwaths: (s) => { m.swaths = s; }, setRoutes: (r) => { m.routes = r; },
    setHeat: (h) => { m.heat = h; },
    fit: () => { m.moves.push('fit'); return true; },
    select: (id, opt) => { m.calls.push(['select', id, opt]); if (!(opt && opt.pan === false)) m.moves.push('pan:' + id); return true; },
    invalidate() {}, destroy() { m.destroyed = true; }, setTiles() {}, retheme() {},
  };
  return m;
}

async function mission(o) {
  const opt = o || {};
  const map = fakeMap();
  let impl = null, rootEl = null;
  const slots = {}, winOn = {};
  const body = node('body');
  const slotOf = (sel) => {
    const k = (sel.match(/data-mc-slot="([a-z]+)"/) || [])[1] || (sel === '.mc-map' ? 'map' : null);
    if (!k) return null;
    if (!slots[k]) slots[k] = node('div');
    return slots[k];
  };
  body.appendChild = (c) => { rootEl = c; c.querySelector = slotOf; c.parentNode = body; return c; };
  const doc = Object.assign(node('document'), { body, documentElement: node('html'), createElement: node, getElementById: () => null, activeElement: null, hidden: false });
  let now = opt.now || Date.now();
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  const every = [];
  const w = {
    document: doc, console: { warn() {}, log() {} }, Date: Clock, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
    CustomEvent: class { constructor(n, x) { this.type = n; this.detail = x && x.detail; } }, MutationObserver: class { observe() {} disconnect() {} },
    addEventListener: (n, f) => { (winOn[n] = winOn[n] || []).push(f); }, removeEventListener() {}, dispatchEvent: (e) => { (winOn[e.type] || []).forEach((f) => f(e)); },
    setTimeout: (f, ms) => (ms > 500 ? 0 : setTimeout(f, 0)), clearTimeout, setInterval: (f, ms) => { every.push({ f, ms }); return every.length; }, clearInterval() {},
    LayoutEngine: { implement: (id, x) => { impl = x; }, prefs: () => (opt.saved ? { user: { layoutState: { mission: opt.saved } } } : null), current: () => ({ id: 'mission', source: 'user' }), resolve: () => ({ id: 'mission' }), saveUser: (x) => { w._saved = x; return Promise.resolve(); } },
    _leads: opt.leads || [], _leadsLoaded: opt.leadsLoaded !== false, _user: { uid: 'u1' }, _userClaims: { companyId: 'c1', role: 'owner' },
    NBDToday: { compute: () => ({ appointments: opt.appointments || [], rows: [] }), refreshAppointments() {} },
    NBDStormMode: { isEnabled: () => true, observeWarnings: () => Promise.resolve(typeof opt.warnings === 'function' ? opt.warnings() : (opt.warnings || [])) },
    NBDHailMeshSwaths: { load: () => Promise.resolve([]), allSwaths: () => [] },
    fetch: (url) => { w._fetched.push(url); const r = typeof opt.reports === 'function' ? opt.reports() : (opt.reports || []); return r === null ? Promise.reject(new Error('down')) : Promise.resolve({ ok: true, json: () => Promise.resolve(Array.isArray(r) ? { events: r } : r) }); },
    _fetched: [], toasts: [], showToast: (m, t) => w.toasts.push([m, t]),
  };
  Object.assign(w, opt.win || {});
  w.window = w;
  vm.createContext(w);
  ['kit', 'mapview', 'mission-logic', 'routeplan'].forEach((f) => vm.runInContext(read('docs/pro/js/layouts/' + f + '.js'), w));
  w.NBDMapView.create = () => Promise.resolve(map);
  vm.runInContext(read('docs/pro/js/layouts/mission.js'), w);
  if (!impl) throw new Error('mission.js did not register (a dependency is missing in the harness)');
  impl.mount();
  await settle();
  return {
    w, map, root: rootEl, settle, slot: (n) => (slots[n] ? slots[n].innerHTML : ''),
    async click(attrs) {
      const t = { getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs };
      t.closest = () => t;
      rootEl.on.click.forEach((f) => f({ target: t, preventDefault() {}, stopPropagation() {} }));
      await settle();
    },
    async fire(n) { w.dispatchEvent({ type: n }); await settle(); },
    async tick(ms) { now += ms; every.filter((e) => ms >= e.ms).forEach((e) => e.f()); await settle(); },
    unmount: () => impl.unmount(),
  };
}

module.exports = { mission, settle };
