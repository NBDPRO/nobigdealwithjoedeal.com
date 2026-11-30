/**
 * tests/helpers/coach-ui-harness.js — runs the REAL Workout Coach screen
 * (docs/pro/daily-success/js/workout-coach.js) on top of the REAL logic file
 * inside a vm sandbox with a tiny DOM stub, so tests can drive taps and read
 * what was saved without a browser. Not a test itself (no .test.js suffix).
 *
 *   const h = makeHarness({ storage: { nbd_ds_workouts: [...] }, today: '2026-10-20' });
 *   h.click('start');                       // data-coach-action="start"
 *   h.click('done', { i: 0, s: 1 });        // data-i / data-s
 *   h.finish();                             // Finish, plus the confirming second tap it asks for when sets are still open
 *   h.field('weight', 0, 1, '135');         // an <input data-coach-field>
 *   h.live(); h.saved(); h.html(); h.toasts;
 *   h.key('Escape'); h.key('Tab', { shiftKey: true });   // keydown on document
 *   h.active(); h.focusables(); h.isOpen();              // focus / dialog state
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', '..', 'docs', 'pro', 'daily-success', 'js');

function makeHarness(opts) {
  const o = opts || {};
  // opts.store: a Map shared with another harness (tests/helpers/ds-sync-harness.js), so the coach and the real cloud sync see one storage.
  const store = o.store || new Map();
  Object.keys(o.storage || {}).forEach((k) => store.set(k, JSON.stringify(o.storage[k])));
  // A first workout on an empty history opens the three-step setup first (2026-11-29). The suites written before it start a workout
  // straight away, so the harness counts the setup as done unless a test asks for the first run (opts.firstRun).
  if (!o.firstRun) store.set('nbd_ds_coach', JSON.stringify(Object.assign({ setupDone: true }, (o.storage || {}).nbd_ds_coach || {})));
  const listeners = {};
  const els = {};
  let active = null;            // document.activeElement
  // Focusable stand-ins for the buttons / inputs in an element's innerHTML,
  // re-made only when that HTML changes (a re-render replaces the nodes). A patch (a block's outerHTML set, blockNode below)
  // re-makes only the nodes inside that block: every node outside it stays the same object, as in a browser.
  const FOCUS_RE = /<(button|input|select|textarea|a)\b([^>]*)>/g;
  const unq = (v) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const parseNodes = (owner, html, from, to) => {
    const out = []; let m; FOCUS_RE.lastIndex = from;
    while ((m = FOCUS_RE.exec(html)) && m.index < to) {
      if (/\sdisabled\b|tabindex="-1"/.test(m[2])) continue;
      const dataset = {}; let d; const DRE = /\sdata-([\w-]+)="([^"]*)"/g;
      while ((d = DRE.exec(m[2]))) dataset[d[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = unq(d[2]);
      out.push({ tag: m[1], owner, attrs: m[2], pos: m.index, dataset, focus() { active = this; } });
    }
    return out;
  };
  const focusNodes = (owner) => {
    if (owner._fhtml !== owner.innerHTML) {
      owner._fhtml = owner.innerHTML;
      owner._fnodes = parseNodes(owner, owner._fhtml, 0, owner._fhtml.length);
    }
    return owner._fnodes;
  };
  // One block of an element's HTML, found by its marker: <div ... data-wc-block="k"> up to its matching </div>.
  const blockNode = (owner, key) => {
    const html = owner.innerHTML;
    const open = new RegExp('<div\\b[^>]*\\sdata-wc-block="' + key + '"[^>]*>').exec(html);
    if (!open) return null;
    const start = open.index, TAG = /<div\b|<\/div>/g;
    let depth = 0, end = -1, t;
    TAG.lastIndex = start;
    while ((t = TAG.exec(html))) { depth += t[0] === '</div>' ? -1 : 1; if (!depth) { end = t.index + 6; break; } }
    if (end < 0) return null;
    return {
      get outerHTML() { return html.slice(start, end); },
      set outerHTML(v) {
        const before = focusNodes(owner), s = String(v), next = html.slice(0, start) + s + html.slice(end), delta = s.length - (end - start);
        const kept = before.filter((n) => n.pos < start).concat(parseNodes(owner, next, start, start + s.length))
          .concat(before.filter((n) => n.pos >= end).map((n) => { n.pos += delta; return n; }));
        owner._raw = next; owner._patches++;
        owner._fhtml = next; owner._fnodes = kept;
      },
    };
  };
  const mkEl = (tag) => {
    const cls = new Set();
    return {
      tag, id: '', className: '', _raw: '', _writes: 0, _patches: 0, _attrs: {}, tabIndex: 0,
      // every full redraw is counted (h.writes()); a patch of one block (blockNode) changes the HTML without one
      get innerHTML() { return this._raw; },
      set innerHTML(v) { this._raw = String(v); this._writes++; },
      firstChild: { textContent: '' }, lastChild: { textContent: '' },   // the rest bar's two text nodes (updateRestBar)
      classList: { add(c) { cls.add(c); }, remove(c) { cls.delete(c); }, toggle(c, on) { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
      setAttribute(k, v) { this._attrs[k] = v; },
      getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
      appendChild() {},
      focus() { active = this; },
      contains(n) { return n === this || (!!n && n.owner === this && focusNodes(this).includes(n)); },
      querySelectorAll() { return focusNodes(this); },
      // No selector (or one this stub does not read): the first focusable. '[a="b"][c="d"]': the first whose tag carries every pair.
      querySelector(sel) {
        const blk = /^\[data-wc-block="([\w-]+)"\]$/.exec(String(sel || ''));
        if (blk) return blockNode(this, blk[1]);
        const want = /^(\[[\w-]+="[^"]*"\])+$/.test(String(sel || '')) ? String(sel).slice(1, -1).split('][') : null;
        return (want ? focusNodes(this).find((n) => want.every((w) => n.attrs.indexOf(' ' + w) > -1)) : focusNodes(this)[0]) || null;
      },
    };
  };
  const outside = [];           // focusable nodes on the page behind the overlay (h.pageButton)
  const docAttrs = {};
  const document = {
    readyState: 'complete',
    documentElement: { getAttribute: (k) => (k in docAttrs ? docAttrs[k] : null), setAttribute: (k, v) => { docAttrs[k] = String(v); } },
    body: { classList: { add() {}, remove() {}, contains: () => false }, appendChild(e) { if (e.id) els[e.id] = e; } },
    get activeElement() { return active; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    getElementById(id) { return els[id] || null; },
    createElement(tag) { return mkEl(tag); },
    contains(n) { return !!n && (outside.includes(n) && !n.gone || Object.values(els).some((e) => e.contains(n))); },
    querySelector(sel) {
      const m = /^\[data-coach-action="([^"]+)"\]$/.exec(sel);
      return m ? outside.find((n) => !n.gone && n.dataset.coachAction === m[1]) || null : null;
    },
  };
  const toasts = [];
  // opts.freeze: a fixed clock and a repeatable Math.random, so ids, seeds and the
  // rest-timer text come out identical on every run (golden comparisons).
  const NOW = 1760000000000;
  const FrozenDate = class extends Date {
    constructor(...a) { if (a.length) super(...a); else super(NOW); }
    static now() { return NOW; }
  };
  let rnd = 12345;
  const FrozenMath = Object.create(Math);
  FrozenMath.random = () => { rnd = (Math.imul(rnd, 1103515245) + 12345) & 0x7fffffff; return rnd / 0x80000000; };
  const sandbox = {
    document,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    },
    navigator: {},
    console,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    Math: o.freeze ? FrozenMath : Math, Date: o.freeze ? FrozenDate : Date, JSON, Object, Array, Set, Map, String, Number, parseFloat, isFinite,
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = (type, fn) => { (listeners['w:' + type] = listeners['w:' + type] || []).push(fn); };
  sandbox.todayKey = () => o.today || '2026-10-20';
  sandbox.toast = (m) => { toasts.push(String(m)); };
  sandbox.dsSettingsChanged = o.dsSettingsChanged || (() => {});
  // The cloud sync's state, as ds-firebase-sync.js reports it (NBDDsCloud.settingsState). The setup is offered only when the cloud is
  // known to hold no coach settings for him, so a first-run test without opts.cloud runs signed out, the case where it is offered.
  if (o.cloud) sandbox.NBDDsCloud = o.cloud;
  else if (o.firstRun) sandbox.NBDDsCloud = { settingsState: () => ({ known: true, signedIn: false, synced: false }) };
  // The day page's Fitness section the coach card gets prepended to (opts.fitness).
  if (o.fitness) sandbox.buildFitnessSection = function () { return '<div id="fit-orig">fitness</div>'; };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(DIR, 'workout-coach-logic.js'), 'utf8'), sandbox, { filename: 'workout-coach-logic.js' });
  // opts.load: other logic files both pages load before the coach (e.g. 'coach-edit-logic.js'), run in the same page.
  (o.load || []).forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f }));
  vm.runInContext(fs.readFileSync(path.join(DIR, 'workout-coach.js'), 'utf8'), sandbox, { filename: 'workout-coach.js' });

  const read = (k) => { const v = store.get(k); return v == null ? null : JSON.parse(v); };
  const fire = (type, ev) => (listeners[type] || []).forEach((fn) => fn(ev));
  return {
    sandbox, toasts, store,
    click(action, data) {
      const dataset = Object.assign({ coachAction: action }, Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k === 's' ? 's' : k, String(v)])));
      fire('click', { target: { closest: () => ({ dataset }) } });
    },
    // Finish the workout the way Jo does: tap Finish, and tap it again when it asks to confirm because sets are still open
    // (the guard itself is tested in coach-quick-wins-2026-11-29.test.js). One tap when nothing is open.
    finish() {
      this.click('finish');
      if (read('nbd_ds_coach_live') && this.html().indexOf('Tap again to finish') > -1) this.click('finish');
    },
    field(name, i, s, value, extra) {
      fire('input', { target: { value: String(value), dataset: Object.assign({ coachField: name, i: String(i), s: String(s) }, extra || {}) } });
    },
    // any other document event with its own target: h.fire('focusin', { target }), h.fire('change', { type: 'change', target })
    fire(type, ev) { fire(type, ev); return ev; },
    // a layout switch: set data-ui on <html> and tell the page, as layout-ui.js does
    fireWindow(type, ev) { (listeners['w:' + type] || []).forEach((fn) => fn(ev || {})); },
    setUi(id) { docAttrs['data-ui'] = id; (listeners['w:nbd-layout'] || []).forEach((fn) => fn({})); },
    live() { return read('nbd_ds_coach_live'); },
    saved() { return read('nbd_ds_workouts') || []; },
    settings() { return read('nbd_ds_coach'); },
    html() { return els.wcOverlay ? els.wcOverlay.innerHTML : ''; },
    // Full redraws of the overlay, and patches of one block in it (2026-11-29: a set tick redraws only its lift).
    writes: () => (els.wcOverlay ? els.wcOverlay._writes : 0),
    patches: () => (els.wcOverlay ? els.wcOverlay._patches : 0),
    // The focusable stand-in for '[data-a="b"]...' in the overlay: the same object until a redraw, or a patch of its block, replaces it.
    node: (sel) => (els.wcOverlay ? els.wcOverlay.querySelector(sel) : null),
    key(k, mods) { const ev = Object.assign({ key: k, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, mods || {}); fire('keydown', ev); return ev; },
    active: () => active,
    focusables: () => (els.wcOverlay ? focusNodes(els.wcOverlay) : []),
    isOpen: () => !!(els.wcOverlay && els.wcOverlay.classList.contains('open')),
    // A button on the page behind the overlay (the card's opener). gone() = the card was re-drawn.
    pageButton(action) { const n = { tag: 'button', dataset: { coachAction: action }, gone: false, focus() { active = this; } }; outside.push(n); return n; },
    focusOn(n) { active = n; },
    card() { return typeof sandbox.buildFitnessSection === 'function' ? sandbox.buildFitnessSection({}) : ''; },
  };
}

module.exports = { makeHarness };
