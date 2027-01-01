/**
 * tests/lib/job-panel-world.js: the customer page's Production panel (or a dashboard with cards on it) in a
 * window with a small fake DOM and an in-memory Firestore, for screens that production.js or dark-features.js
 * loads behind a flag (2026-12-29). No browser and no dependency.
 *
 * world({ lead, estimates, docs, claims, flags, name, dash, globals }) runs the REAL files and returns
 *   { W, docs, fetched, toasts, el, text, click, type, tick }.
 * docs is { path: data }; fetched lists every file ScriptLoader was asked for. W.__deny = true refuses writes.
 */
'use strict';
const vm = require('vm');
const K = require('./src-kit');
const NOW = Date.UTC(2027, 2, 10, 14);   // Mar 10 2027, 10 AM in New York

function world(o) {
  const x = Object.assign({ lead: null, estimates: [], docs: {}, claims: {}, flags: {}, uid: 'owner-1', name: 'Pat Sample' }, o);
  const dom = K.makeDom(), doc = dom.document, P = dom.El.prototype;
  // what a form needs, on top of the shared fake DOM
  if (!('dataset' in P)) {
    Object.defineProperty(P, 'dataset', { get() { const el = this, at = (k) => 'data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()); return new Proxy({}, { get: (_, k) => (typeof k === 'string' && el.hasAttribute(at(k)) ? el.getAttribute(at(k)) : undefined), set: (_, k, v) => { el.setAttribute(at(k), v); return true; } }); } });
    Object.defineProperty(P, 'type', { get() { return this.getAttribute('type') || (this.tagName === 'INPUT' ? 'text' : ''); } });
    Object.defineProperty(P, 'value', {
      get() {
        if (this._v !== undefined) return this._v;
        if (this.tagName === 'TEXTAREA') return this.textContent;
        if (this.tagName !== 'SELECT') return this.getAttribute('value') || '';
        const all = this.querySelectorAll('option'), hit = all.find((e) => e.hasAttribute('selected')) || all[0];
        return hit ? (hit.hasAttribute('value') ? hit.getAttribute('value') : hit.textContent) : '';
      },
      set(v) { this._v = String(v); },
    });
    Object.defineProperty(P, 'checked', { get() { return this._c !== undefined ? this._c : this.hasAttribute('checked'); }, set(v) { this._c = !!v; } });
    Object.defineProperty(P, 'nextSibling', { get() { const s = this.parentNode && this.parentNode.children; return (s && s[s.indexOf(this) + 1]) || null; } });
    P.replaceWith = function (n) { this.parentNode.replaceChild(n, this); };
  }
  const docs = JSON.parse(JSON.stringify(x.docs)), fetched = [], toasts = [], listeners = {};
  let n = 0;
  const join = (...p) => p.filter((s) => typeof s === 'string').join('/');
  const copy = (d) => (d === undefined ? undefined : JSON.parse(JSON.stringify(d)));
  const snap = (k) => { const s = k.split('/'); return { id: s[s.length - 1], exists: () => k in docs, data: () => copy(docs[k]), ref: { parent: { parent: { id: s[s.length - 3], parent: { parent: { id: s[s.length - 5] } } } } } }; };
  const keep = async (k, d) => { if (W.__deny) throw new Error('no connection'); docs[k] = copy(d); };
  class Day extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
  const W = Object.assign({
    document: doc, console, Date: Day, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, URL, location: { hash: '', pathname: '/pro/' }, navigator: { clipboard: { writeText: async (t) => { W.__copied = t; } } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, removeEventListener() {}, dispatchEvent: (ev) => { (listeners[ev.type] || []).slice().forEach((f) => f(ev)); return true; },
    MutationObserver: class { constructor(f) { W.__observe = f; } observe() {} disconnect() {} },
    _user: { uid: x.uid, displayName: x.name }, _userClaims: x.claims, db: { fake: 1 }, _leadsLoaded: true, _allPhotos: [],
    _customerId: x.dash ? null : (x.lead && x.lead.id), _leadDoc: x.dash ? null : x.lead, _leads: x.dash ? [].concat(x.lead || []) : [], _customerEstimates: x.estimates, _estimates: [],
    showToast: (m) => toasts.push(m), nbdConfirm: async () => true, serverTimestamp: () => 'ts',
    collection: join, doc: join, query: (c, ...w) => ({ c, w }), where: (f, op, v) => [f, v], limit: () => null, orderBy: () => null,
    getDocs: async (q) => {
      const c = q.c || q, want = (q.w || []).filter(Array.isArray);
      if (W.__down && c === W.__down) throw new Error('down');
      const ks = Object.keys(docs).filter((k) => { const s = k.split('/'); return (c[0] === '*' ? s[s.length - 2] === c.slice(1) : k.startsWith(c + '/') && s.length === c.split('/').length + 1) && want.every(([f, v]) => docs[k][f] === v); });
      return { empty: !ks.length, size: ks.length, docs: ks.map(snap), forEach(f) { ks.forEach((k) => f(snap(k))); } };
    },
    getDoc: async (k) => snap(k),
    setDoc: async (k, d, how) => keep(k, how && how.merge ? Object.assign({}, docs[k], d) : d),
    updateDoc: async (k, d) => keep(k, Object.assign({}, docs[k], d)),
    addDoc: async (c, d) => { const id = 'new' + (++n); await keep(c + '/' + id, d); return { id }; },
    deleteDoc: async (k) => { if (W.__deny) throw new Error('no connection'); delete docs[k]; },
    runTransaction: async (db, f) => f({ get: async (k) => snap(k), set: (k, d, how) => W.setDoc(k, d, how), update: (k, d) => W.updateDoc(k, d) }),
    NBDFlags: { enabled: (f) => !!x.flags[f], isLoaded: () => true },
  }, x.globals || {});
  W.window = W; W.self = W;
  const ctx = vm.createContext(W);
  // import() of the Firestore module has no place in a vm: the one thing asked of it is collectionGroup
  const run = (f) => vm.runInContext(K.read('docs/pro/js/' + f).replace(/await import\('\/assets\/vendor\/firebase\/[\d.]+\/firebase-firestore\.js'\)/g, "({ collectionGroup: (d, c) => '*' + c })"), ctx, { filename: f });
  const have = {};
  W.ScriptLoader = {
    bundles: {}, views: {},
    async load(src) { const f = String(src).split('?')[0].replace(/^\/?(pro\/)?/, ''); fetched.push(f); if (have[f]) return; have[f] = 1; if (/^js\//.test(f)) run(f.slice(3)); },
    async loadBundle(name) { for (const f of W.ScriptLoader.bundles[name] || []) await W.ScriptLoader.load(f); },
  };
  doc.body.innerHTML = x.dash ? x.dash : '<div id="wrap"><div class="panel" id="productionPanel"></div></div>';
  if (!x.dash) doc.getElementById('productionPanel').hidden = true;
  ['schedule-window.js', 'schedule-planner-logic.js', 'production-logic.js', 'materials-list.js', 'customer-estimate-rows.js', 'production.js'].concat(x.dash ? ['dark-features.js'] : []).forEach(run);
  const tick = async (ms) => { await new Promise((r) => setTimeout(r, ms || 15)); };
  const el = (sel) => { const e = doc.querySelector(sel); if (!e) throw new Error('not on the screen: ' + sel); return e; };
  const text = (sel) => { const e = doc.querySelector(sel); return e && !e.hidden ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const click = async (sel) => { K.click(dom, el(sel)); await tick(); };
  const type = async (sel, v) => { const e = el(sel); if (typeof v === 'boolean') e.checked = v; else e.value = v; K.fire(dom, e, 'input'); K.fire(dom, e, 'change'); await tick(2); };
  return { W, docs, dom, fetched, toasts, el, text, click, type, tick, has: (sel) => !!doc.querySelector(sel) };
}
module.exports = { world, NOW };
