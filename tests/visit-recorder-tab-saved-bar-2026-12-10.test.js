#!/usr/bin/env node
/**
 * tests/visit-recorder-tab-saved-bar-2026-12-10.test.js - the Record cell for a rep who saved a bar
 * (Jo's iPhone field test 2026-12-10: "Bottom-left floating orange record button (with badge) overlaps the
 * 'OWED' section header and the first phone number").
 *
 * Why the old fix never reached him: docs/pro/js/visit-recorder-tab.js (flag recordVisitTab, 2026-11-19) put
 * a Record cell in the phone's bottom nav and drew the round button away, but it REFUSED every account with a
 * saved bar (localStorage nbd_mobile_tabs), and Jo's phone has one (HOME, CRM, JOB TEMPLATES, D2D, MORE).
 * Padding cannot fix a fixed button over a list that scrolls under it (end-of-list room is already +104..138 px).
 * So a saved bar now gets the Record cell as ONE extra cell just before More. Nothing the rep saved is removed.
 *
 * The shipped file is run against a small stub DOM that reports its mutations the way MutationObserver does
 * (so a script that keeps re-triggering itself shows up as a runaway) and lays the nav out the way the real
 * one does (equal flex cells in 16px of padding, a 48px Create cell, labels centred and as wide as the real
 * 11px Barlow Condensed ones, measured in Chromium). Covers:
 *   1. flag on + Jo's saved bar: Record lands before More, nothing else moves, html gets nbd-vr-tab
 *   2. three customizer repaints: still exactly one cell, still before More, bounded work per repaint
 *   3. a saved bar with no More cell (or More nested in a wrapper): the cell is appended, nothing throws
 *   4. the layout gate: only Classic, Bento (and no layout stamped) get the cell (ONE Record entry per layout)
 *   5. a layout that changes after load (LayoutEngine.apply never repaints the nav): the cell follows
 *   6. unchanged: flag off, the default bar, a saved bar that has Ask Joe, a saved value the customizer ignores
 *   7. the CSS contract over the REAL visit-recorder.css: with the cell the round button is invisible and inert
 *      and Home stops reserving its 74 px on a phone; a desktop keeps the round button
 *   8. the cell budget: the customizer's cap keeps the bar at 6 cells, which stay above the 44 px tap floor
 *   9. the round button follows the cell (review 2026-12-10): out of the tab order and the screen reader's list
 *      while the cell is on screen, the cell is the keyboard control, and the wrapper's inline left never
 *      outlives the phone width (it beat the stylesheet's own desktop left and parked the button over content)
 *  10. the fit guard (review 2026-12-10): the sixth cell narrows every cell, so a saved bar whose labels would
 *      then touch (Past Customers next to Call Center) keeps the round button; measured again on a resize and
 *      whenever a web font finishes loading (also one that lands after document.fonts.ready has resolved)
 *  11. a long-press records: the cell gets the round button's iOS selection / callout / context-menu protection
 *
 * Run: node tests/visit-recorder-tab-saved-bar-2026-12-10.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const T = K.suite('RECORD VISIT TAB - a saved bar gets the cell too (field test 2026-12-10)');
const { ok, section } = T;

const TAB_SRC = K.read('docs/pro/js/visit-recorder-tab.js');
const LAUNCHER_SRC = K.read('docs/pro/js/visit-recorder-launcher.js');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Jo's own bar, as the customizer stores it (nbd_mobile_tabs), and the cells renderBottomNav draws for it
const SAVED = ['dash', 'crm', 'job-templates', 'd2d'];
const SAVED_STORE = { nbd_mobile_tabs: JSON.stringify(SAVED) };
const SAVED_IDS = SAVED.map((i) => 'mni-' + i);
const WITH_RECORD = SAVED_IDS.concat(['mni-record', 'mni-more']);
const DEFAULT_TABS = ['dash', 'crm', 'create', 'joe'];   // the bar nobody saved (static markup / DEFAULT_TABS)
const storeOf = (bar) => ({ nbd_mobile_tabs: JSON.stringify(bar) });

// What the nav's labels measure (11px Barlow Condensed, uppercase, in Chromium): text and width in px
const LABEL = { dash: 'Home', crm: 'CRM', create: 'New', d2d: 'D2D', 'job-templates': 'Job Templates', winback: 'Past Customers', calls: 'Call Center', board: 'Leaderboard', closeboard: 'Close Board', joe: 'Ask Joe', more: 'More', record: 'Record' };
const LBLW = { Home: 23.7, CRM: 18, New: 0, D2D: 17, 'Job Templates': 70.3, 'Past Customers': 75.9, 'Call Center': 58.8, Leaderboard: 62.3, 'Close Board': 59.1, 'Ask Joe': 36.4, More: 23.6, Record: 34.3 };

/** The smallest gap between neighbouring labels once Record sits before More: equal flex cells, 16px of side padding, Create fixed at 48px. */
function wouldBeMinGap(ids, width) {
  const cells = ids.concat(['record', 'more']);
  const fixed = cells.filter((c) => c === 'create').length;
  const cw = (width - 32 - 48 * fixed) / (cells.length - fixed);
  let x = 16, prevRight = null, min = Infinity;
  for (const id of cells) {
    const wc = id === 'create' ? 48 : cw, lw = LBLW[LABEL[id]];
    if (lw) { const c = x + wc / 2; if (prevRight !== null) min = Math.min(min, c - lw / 2 - prevRight); prevRight = c + lw / 2; }
    x += wc;
  }
  return min;
}

// ── a stub DOM, just enough for the module ─────────────────────────────────
/**
 * o.bar      'default' or the saved tab ids (the nav is drawn like renderBottomNav: the tabs, then #mni-more)
 * o.store    localStorage; o.flag false = recordVisitTab off; o.layout = <html data-layout> already stamped ('' counts)
 * o.more     false = no #mni-more at all; 'wrapped' = #mni-more inside a wrapper, not a direct child of the nav
 * o.width    the viewport width (390): the nav is display:none above 768, like dashboard-app.css
 * o.matchMedia false = a browser without matchMedia
 * o.fonts    false = no document.fonts;  'noevents' = a FontFaceSet that is not an EventTarget;  'settled' = every font already loaded when the
 *            module starts (document.fonts.ready is resolved, so only a `loadingdone` event can announce a font that lands later)
 * o.widths   label text -> width overrides;  o.fallbackFont true = the labels measure 1.4x wider until fontsReady()
 * o.rangeThrows 'create' | 'rect' = document.createRange() / the Range's getBoundingClientRect() throws
 */
function world(o) {
  o = o || {};
  const store = Object.assign({}, o.store || {});
  const observers = [];
  const begun = [];
  const state = { active: false };
  const subs = [];
  const fontCbs = [], fontListeners = [], micro = [];
  let reads = 0, webFont = !o.fallbackFont, readyDone = o.fonts === 'settled';

  const tell = (target, rec) => observers.forEach((ob) => { if (ob.target === target && ob.wants(rec)) ob.queue.push(rec); });
  function El(tag) {
    const e = this;
    e.tagName = String(tag).toUpperCase(); e.id = ''; e.style = {}; e.children = []; e.parentNode = null;
    e.attrs = {}; e.textContent = ''; e.hidden = false; e.clicks = 0; e.edits = 0;
    let set = new Set();
    Object.defineProperty(e, 'className', { get: () => [...set].join(' '), set: (v) => { set = new Set(String(v).split(/\s+/).filter(Boolean)); } });
    e.classList = {
      add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
      toggle: (c, on) => { if (on === undefined ? !set.has(c) : on) set.add(c); else set.delete(c); },
    };
    e.setAttribute = (k, v) => { e.attrs[k] = String(v); tell(e, { type: 'attributes', attributeName: k }); };
    e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null);
    e.removeAttribute = (k) => { delete e.attrs[k]; tell(e, { type: 'attributes', attributeName: k }); };
    const edited = () => { e.edits++; tell(e, { type: 'childList' }); };
    const unlink = (n) => { const p = n.parentNode; if (p) { p.children.splice(p.children.indexOf(n), 1); n.parentNode = null; p.edits++; tell(p, { type: 'childList' }); } };
    // like the DOM: a reference node that is not a child throws (a null insertBefore is an append)
    const child = (n) => { if (!n || n.parentNode !== e) throw new Error('NotFoundError: the node is not a child of this node'); };
    e.appendChild = (c) => { unlink(c); c.parentNode = e; e.children.push(c); edited(); return c; };
    e.insertBefore = (c, ref) => {
      if (ref === null || ref === undefined) return e.appendChild(c);
      child(ref); unlink(c);
      e.children.splice(e.children.indexOf(ref), 0, c); c.parentNode = e; edited(); return c;
    };
    e.replaceChild = (n, old) => { child(old); unlink(n); e.children[e.children.indexOf(old)] = n; n.parentNode = e; old.parentNode = null; edited(); return old; };
    e.removeChild = (c) => { child(c); e.children.splice(e.children.indexOf(c), 1); c.parentNode = null; edited(); return c; };
    e.querySelector = (sel) => { const m = /^\.([\w-]+)$/.exec(sel); return m ? (function find(x) { for (const c of x.children) { if (c.classList.contains(m[1])) return c; const f = find(c); if (f) return f; } return null; })(e) : null; };
    e.closest = (sel) => { for (let x = e; x; x = x.parentNode) if (sel === '#' + x.id) return x; return null; };
    e.getBoundingClientRect = () => { const b = box(e); return { left: b.left, right: b.left + b.width, width: b.width }; };
    e.click = () => { e.clicks++; };
    e.focus = () => { doc.activeElement = e; const ev = { type: 'focusin', target: e }; (doc.listeners.focusin || []).forEach((f) => f(ev)); };
  }
  const html = new El('html'), body = new El('body');
  html.appendChild(body);
  const doc = {
    documentElement: html, body, listeners: {}, activeElement: null,
    // like a FontFaceSet: `ready` is one promise, resolved once; `loadingdone` fires every time a batch of fonts finishes loading
    fonts: o.fonts === false ? undefined : Object.assign({ ready: { then: (f) => { (readyDone ? micro : fontCbs).push(f); } } },
      o.fonts === 'noevents' ? {} : { addEventListener: (t, f) => { if (t === 'loadingdone') fontListeners.push(f); } }),
    // only what hangs off <html> is "in the document", like the real thing
    getElementById: (id) => (function find(x) { if (x.id === id) return x; for (const c of x.children) { const r = find(c); if (r) return r; } return null; })(html),
    createElement: (t) => new El(t),
    createRange: () => {
      if (o.rangeThrows === 'create') throw new Error('createRange is not available');
      let n = null;
      return { selectNodeContents: (x) => { n = x; }, getBoundingClientRect: () => { if (o.rangeThrows === 'rect') throw new Error('InvalidStateError'); reads++; return labelBox(n); } };
    },
    addEventListener: (t, f) => { (doc.listeners[t] = doc.listeners[t] || []).push(f); },
  };
  const cell = (id) => {
    const c = new El('div'); c.id = id; c.className = 'mn-item';
    const l = new El('span'); l.className = 'mn-lbl'; l.textContent = LABEL[id.replace(/^mni-/, '')] || id; c.appendChild(l);
    return c;
  };

  const nav = new El('div'); nav.id = 'mobile-nav'; body.appendChild(nav);
  const bar = new El('div'); bar.id = 'nbd-vr-fab'; body.appendChild(bar);
  const btn = new El('button'); btn.className = 'nbd-vr-fabbtn'; bar.appendChild(btn);

  /** A cell's box in the real nav: nothing above 768px (display:none), else equal flex cells in 16px of padding, Create fixed at 48px. */
  function box(c) {
    if (win.innerWidth > 768 || c.parentNode !== nav) return { left: 0, width: 0 };
    const fixed = nav.children.filter((x) => x.id === 'mni-create').length;
    const flex = (win.innerWidth - 32 - 48 * fixed) / (nav.children.length - fixed);
    let x = 16;
    for (const k of nav.children) { const w = k.id === 'mni-create' ? 48 : flex; if (k === c) return { left: x, width: w }; x += w; }
    return { left: 0, width: 0 };
  }
  /** The text box of a label: centred in its cell, as wide as the real label (wider while the fallback font is showing). */
  function labelBox(l) {
    const b = l && l.parentNode ? box(l.parentNode) : { left: 0, width: 0 };
    const text = l ? l.textContent : '';
    const w = ((o.widths && text in o.widths ? o.widths[text] : LBLW[text]) || 0) * (webFont ? 1 : 1.4);
    if (!b.width || !w) return { left: 0, right: 0, width: 0 };
    const c = b.left + b.width / 2;
    return { left: c - w / 2, right: c + w / 2, width: w };
  }

  // renderBottomNav(): every child replaced, the tabs in order, More last
  const tabs = o.bar && o.bar !== 'default' ? o.bar : DEFAULT_TABS;
  function paintNav() {
    nav.children.slice().forEach((c) => nav.removeChild(c));
    tabs.forEach((id) => nav.appendChild(cell('mni-' + id)));
    if (o.more === 'wrapped') { const w = new El('div'); w.id = 'mn-wrap'; w.appendChild(cell('mni-more')); nav.appendChild(w); }
    else if (o.more !== false) nav.appendChild(cell('mni-more'));
  }
  paintNav();
  const original = nav.children.slice();
  let painted = original;   // the cells of the latest paint: a repaint draws new nodes
  if (o.layout !== undefined && o.layout !== null) html.setAttribute('data-layout', o.layout);

  // matchMedia answers the (max-width:Npx) query it is asked, against the viewport's width as it is now (a live MediaQueryList):
  // a module that asks for another width than the stylesheet's 768 gets another answer, and the 768/769 checks below see it
  const media = (q) => ({ get matches() { const m = /^\(max-width:\s*(\d+)px\)$/.exec(String(q).trim()); return !!m && win.innerWidth <= +m[1]; } });
  const win = {
    innerWidth: o.width || 390,
    NBDFlags: { enabled: (n) => n === 'recordVisitTab' && o.flag !== false },
    NBDVisitRecorderLauncher: { begin: (x) => begun.push(x) },
    NBDVisitRecorder: { getState: () => state, subscribe: (f) => subs.push(f) },
    localStorage: { getItem: (k) => (k in store ? store[k] : null) },
    matchMedia: o.matchMedia === false ? undefined : media,
    addEventListener: (t, f) => { (win.listeners[t] = win.listeners[t] || []).push(f); }, listeners: {},
  };
  function MO(cb) {
    const ob = { cb, target: null, opts: null, queue: [], wants: () => false };
    observers.push(ob);
    this.observe = (target, opts) => { ob.target = target; ob.opts = opts; ob.wants = (r) => (r.type === 'childList' ? !!opts.childList : !!opts.attributes && (!opts.attributeFilter || opts.attributeFilter.indexOf(r.attributeName) >= 0)); };
    this.takeRecords = () => ob.queue.splice(0);
    this.disconnect = () => { ob.target = null; };
  }
  /** Deliver what the observers have queued, as the browser does between tasks. Returns the callbacks run; a script that keeps triggering itself throws. */
  function flush() {
    let runs = 0;
    for (;;) {
      if (micro.length) { micro.splice(0).forEach((f) => f()); continue; }
      const ob = observers.find((x) => x.queue.length);
      if (!ob) return runs;
      if (++runs > 20) throw new Error('runaway: the observer callback keeps re-triggering itself');
      ob.queue.length = 0;
      ob.cb();
    }
  }

  let threw = null;
  try {
    new Function('window', 'document', 'navigator', 'MutationObserver', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', TAB_SRC)(
      win, doc, {}, MO, () => 1, () => {}, () => 0, () => {}, { now: () => 1000000 });
  } catch (e) { threw = e; }

  const api = {
    doc, win, html, nav, bar, btn, begun, state, subs, original, threw, flush, observers,
    ids: () => nav.children.map((c) => c.id),
    tab: () => doc.getElementById('mni-record'),
    cls: () => html.classList.contains('nbd-vr-tab'),
    count: () => nav.children.filter((c) => c.id === 'mni-record').length,
    reads: () => reads,
    edits: () => nav.edits,
    /** What the customizer does on save / sync: redraw the whole bar, then the observers run. */
    repaint() { paintNav(); painted = nav.children.slice(); const mine = nav.edits; const runs = flush(); return { runs, edits: nav.edits - mine }; },
    painted: () => painted,
    /** What LayoutEngine.apply does: stamp <html data-layout>, then fire `layoutchange` on document. The nav is NOT repainted. */
    setLayout(id) {
      if (id) html.setAttribute('data-layout', id); else html.removeAttribute('data-layout');
      (doc.listeners.layoutchange || []).forEach((f) => f({ type: 'layoutchange', detail: { layout: id || 'classic' } }));
      return flush();
    },
    /** A rotation or a window drag: the viewport is now px wide (the nav is hidden above 768), then `resize` fires. */
    resize(px) { win.innerWidth = px; (win.listeners.resize || []).forEach((f) => f({ type: 'resize' })); return flush(); },
    /** A web font finishes loading (loadingdone, and the pending ready promise if there is one): the labels measure at their real width. */
    fontsReady() {
      webFont = true; readyDone = true;
      fontCbs.splice(0).forEach((f) => f());                                    // the promise that was pending when the module started
      fontListeners.slice().forEach((f) => f({ type: 'loadingdone' }));        // the event, which fires for every batch
      return flush();
    },
    fire: (type, target, extra) => {
      const ev = Object.assign({ type, target, button: 0, clientX: 10, clientY: 10, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, extra);
      (doc.listeners[type] || []).forEach((f) => f(ev));
      return ev;
    },
  };
  return api;
}

const centre = (c) => { const r = c.getBoundingClientRect(); return r.left + r.width / 2; };
/** The wrapper's right edge (its left + the 56px button) sits at the cell's centre + 28, which is where the menu's right edge rises from. */
const anchored = (w) => Math.abs(parseFloat(w.bar.style.left) + 28 - centre(w.tab())) <= 1;
const docked = (w) => w.count() === 1 && w.cls();
/** Exactly what the customizer drew last (same nodes, same order), and nothing of the script's left on the round button or the page. */
const untouched = (w) => w.painted().every((c, i) => w.nav.children[i] === c) && w.nav.children.length === w.painted().length && !w.cls()
  && w.btn.getAttribute('tabindex') === null && w.btn.getAttribute('aria-hidden') === null && !w.bar.style.left;
const safe = (f) => { try { return f(); } catch (e) { return { threw: e.message }; } };

// the stub is only worth anything if it lays the nav out like Chromium did: the measured gaps for Jo's bar (15.5, 10.5, 3.9, 22.2 px)
// and for the colliding bar of the review (Past Customers next to Call Center: -7.7 px with 6 cells, +4.2 px with 5) come out of it
section('0. the stub\'s nav layout reproduces the gaps measured in Chromium');
{
  const near = (a, b) => Math.abs(a - b) < 0.15;
  ok('Jo\'s bar with Record: 15.5 / 10.5 / 3.9 / 22.2 px at 390 / 360 / 320 / 430 wide',
    [390, 360, 320, 430].every((x, i) => near(wouldBeMinGap(SAVED, x), [15.5, 10.5, 3.9, 22.2][i])), [390, 360, 320, 430].map((x) => wouldBeMinGap(SAVED, x).toFixed(2)).join());
  ok('Past Customers | Call Center: -7.7 px with the sixth cell at 390, and +4.2 px with five', near(wouldBeMinGap(['dash', 'crm', 'winback', 'calls'], 390), -7.7) && near((390 - 32) / 5 - (75.9 + 58.8) / 2, 4.2));
}

// ── 1. flag on, Jo's saved bar ──────────────────────────────────────────────
section('1. flag on + a saved bar (Home, CRM, Job Templates, D2D, More): Record lands before More');
{
  const w = world({ bar: SAVED, store: SAVED_STORE });
  w.flush();
  ok('the script does not throw', w.threw === null, w.threw && w.threw.message);
  ok('the nav is the four saved tabs, Record, then More', same(w.ids(), WITH_RECORD), w.ids().join());
  ok('html carries nbd-vr-tab: the round button is drawn away and Home stops reserving its 74px', w.cls());
  ok('every saved cell and More is still the node the customizer drew (nothing removed, replaced or rebuilt)', w.original.every((c) => w.nav.children.indexOf(c) >= 0));
  w.fire('click', w.tab());
  ok('a tap on the new cell opens the round button\'s menu, anchored at the cell\'s centre', w.btn.clicks === 1 && anchored(w) && !w.begun.length, w.bar.style.left);
  const b = world({ bar: SAVED, store: Object.assign({ nbd_vr_unfiled: '3' }, SAVED_STORE) });
  const badge = b.doc.getElementById('mni-record-badge');
  b.state.active = true; b.subs.forEach((f) => f('state'));
  ok('the unfiled count and the recording state show on the inserted cell', !!badge && badge.textContent === 3 && badge.style.display === '' && !!b.tab() && b.tab().classList.contains('is-recording'));
  // Jo reset his bar to the defaults (the customizer stores them): Ask Joe is a saved tab like any other
  const j = world({ bar: DEFAULT_TABS, store: storeOf(DEFAULT_TABS) });
  j.flush();
  ok('a saved bar that has Ask Joe keeps it: Record is inserted before More, nothing is replaced',
    same(j.ids(), ['mni-dash', 'mni-crm', 'mni-create', 'mni-joe', 'mni-record', 'mni-more']), j.ids().join());
}

// ── 2. three customizer repaints ────────────────────────────────────────────
section('2. the customizer repaints the bar (it replaces every child of #mobile-nav) three times');
{
  const w = world({ bar: SAVED, store: SAVED_STORE });
  w.flush();
  const seen = [];
  for (let i = 0; i < 3; i++) seen.push(Object.assign({ ids: null }, w.repaint(), { ids: w.ids(), cells: w.count(), inDoc: w.doc.getElementById('mni-record') !== null }));
  ok('after every repaint: exactly one Record cell, immediately before More, saved tabs in order',
    seen.every((s) => s.cells === 1 && same(s.ids, WITH_RECORD)), seen.map((s) => s.ids.join('>')).join(' | '));
  ok('bounded work per repaint: the observer runs at most twice (the repaint, our own insert) and the script edits the nav once',
    seen.every((s) => s.runs >= 1 && s.runs <= 2 && s.edits === 1), JSON.stringify(seen.map((s) => ({ runs: s.runs, edits: s.edits }))));
  ok('html keeps nbd-vr-tab across the repaints', w.cls());
  // a repaint draws a brand new cell: it must show the count and the recording state without waiting for a recorder event
  const r = world({ bar: SAVED, store: Object.assign({ nbd_vr_unfiled: '3' }, SAVED_STORE) });
  r.state.active = true; r.subs.forEach((f) => f('state'));
  r.repaint();
  const fresh = () => ({ t: r.tab(), badge: r.doc.getElementById('mni-record-badge') });
  const shows = () => { const f = fresh(); return !!f.t && !!f.badge && f.badge.textContent === 3 && f.badge.style.display === '' && f.t.classList.contains('is-recording') && f.t.getAttribute('aria-label') === 'Recording a visit'; };
  ok('a cell redrawn by a repaint shows the unfiled count and the recording state at once', shows());
  r.setLayout('island'); r.setLayout('classic');
  ok('...and so does the cell a layout round trip (Classic -> Island -> Classic) puts back', shows());
}

// ── 3. no More cell to sit before ───────────────────────────────────────────
section('3. a saved bar with no direct More cell: the cell is appended, nothing throws');
{
  const w = world({ bar: SAVED, store: SAVED_STORE, more: false });
  w.flush();
  ok('no More at all: the cell is appended last and nothing throws', w.threw === null && same(w.ids(), SAVED_IDS.concat(['mni-record'])), (w.threw && w.threw.message) || w.ids().join());
  const r = w.repaint();
  ok('...and after a repaint it is back once, still last, without a runaway', same(w.ids(), SAVED_IDS.concat(['mni-record'])) && r.runs <= 2, w.ids().join() + ' runs=' + r.runs);
  const n = world({ bar: SAVED, store: SAVED_STORE, more: 'wrapped' });
  n.flush();
  ok('More nested inside a wrapper (not a child of the nav): appended last, no null-reference error', n.threw === null && same(n.ids(), SAVED_IDS.concat(['mn-wrap', 'mni-record'])), (n.threw && n.threw.message) || n.ids().join());
}

// ── 4. the layout gate ──────────────────────────────────────────────────────
section('4. the layout gate: ONE Record entry per layout (visit-recorder-launcher.js BAR_LAYOUTS)');
{
  // Island has Record visit in its dock; Field, Focus, Inbox, Mission and Crew draw it in their own screens; OS has its own bar.
  // Anything the launcher's table does not list is fail-closed the same way: a future layout, a different case, spaces, prototype keys.
  const OWN_ENTRY = ['island', 'field', 'focus', 'inbox', 'mission', 'crew', 'os', 'zz-future', 'Classic', 'BENTO', ' classic ', 'bento\n', 'constructor', 'toString', '__proto__', 'hasOwnProperty'];
  // Classic and Bento carry the round button and the nav; no layout stamped, or an empty stamp, is Classic
  const BAR = ['classic', 'bento', null, ''];
  for (const [label, bar, store] of [['default bar', 'default', {}], ['saved bar', SAVED, SAVED_STORE]]) {
    const refused = OWN_ENTRY.filter((id) => { const w = world({ bar, store, layout: id }); w.flush(); return w.tab() || w.cls() || !same(w.ids(), w.original.map((c) => c.id)); });
    ok(label + ': ' + OWN_ENTRY.length + ' layouts that draw their own Record entry (or that nobody listed) get no cell, no html class, and the bar is untouched', refused.length === 0, 'got a cell or a class in: ' + refused.join(', '));
    const given = BAR.filter((id) => { const w = world({ bar, store, layout: id }); w.flush(); return w.count() !== 1 || !w.cls(); });
    ok(label + ': classic, bento, no layout stamped and an empty data-layout get exactly one cell and the html class', given.length === 0, 'missing in: ' + given.map((g) => (g === null ? '(none)' : g === '' ? '(empty)' : g)).join(', '));
  }
  // the table is a copy of the launcher's: the two must list the same layouts, or a layout ends up with two entries or none
  const table = (s) => { const m = /var BAR_LAYOUTS = (\{[^}]*\})/.exec(s); return m ? m[1].replace(/\s+/g, '') : null; };
  ok('the tab file lists the same bar layouts as the launcher\'s own table', table(TAB_SRC) !== null && table(TAB_SRC) === table(LAUNCHER_SRC), 'tab=' + table(TAB_SRC) + ' launcher=' + table(LAUNCHER_SRC));
}

// ── 5. a layout that changes after load ─────────────────────────────────────
section('5. a layout picked after load (LayoutEngine.apply stamps data-layout and fires layoutchange; the nav is not repainted)');
for (const [label, bar, store] of [['saved bar', SAVED, SAVED_STORE], ['default bar', 'default', {}]]) {
  const w = world({ bar, store });
  w.flush();
  const before = w.count();
  w.fire('click', w.tab());
  ok(label + ': after a tap the wrapper sits over the cell', anchored(w), w.bar.style.left);
  w.setLayout('island');
  ok(label + ': Classic -> Island takes the cell and the html class away, the rest of the bar stays',
    before === 1 && w.count() === 0 && !w.tab() && !w.cls() && ['mni-dash', 'mni-crm', 'mni-more'].every((id) => w.ids().indexOf(id) >= 0), w.ids().join() + ' cls=' + w.cls());
  ok(label + ': ...and the round button is let go of (no inline left, no tabindex, no aria-hidden left on it)',
    !w.bar.style.left && w.btn.getAttribute('tabindex') === null && w.btn.getAttribute('aria-hidden') === null, 'left=' + JSON.stringify(w.bar.style.left) + ' tabindex=' + w.btn.getAttribute('tabindex'));
  w.setLayout('classic');
  ok(label + ': ...and back to Classic puts exactly one cell before More', w.count() === 1 && w.cls() && w.ids()[w.ids().length - 2] === 'mni-record' && w.ids()[w.ids().length - 1] === 'mni-more', w.ids().join());
  const runs = [w.setLayout('crew'), w.setLayout('field'), w.setLayout('bento'), w.setLayout('classic'), w.setLayout(null)];
  ok(label + ': crew -> field -> bento -> classic -> none ends with exactly one cell, and no flip runs away', w.count() === 1 && w.cls() && runs.every((n) => n <= 3), w.ids().join() + ' runs=' + runs.join());
}

// ── 6. what must not change ─────────────────────────────────────────────────
section('6. unchanged: flag off, the default bar, a saved bar that has Ask Joe, a saved value the customizer ignores');
{
  for (const [label, bar, store] of [['a saved bar', SAVED, SAVED_STORE], ['the default bar', 'default', {}]]) {
    const w = world({ bar, store, flag: false });
    w.flush();
    ok('flag off + ' + label + ': nothing is drawn, no html class, no listener on the document or the window',
      !w.tab() && !w.cls() && same(w.ids(), w.original.map((c) => c.id)) && !Object.keys(w.doc.listeners).length && !Object.keys(w.win.listeners).length);
    ok('flag off + ' + label + ': no observer is registered, no label is measured, the nav is not edited and the round button is as the launcher drew it',
      w.observers.length === 0 && w.reads() === 0 && w.edits() === w.original.length && w.btn.getAttribute('tabindex') === null && w.btn.getAttribute('aria-hidden') === null && !w.bar.style.left,
      'observers=' + w.observers.length + ' reads=' + w.reads() + ' edits=' + w.edits());
  }
  const on = world({ bar: SAVED, store: SAVED_STORE });
  ok('flag on: exactly one observer, on #mobile-nav, watching its children only (no subtree, no attributes: it cannot feed itself)',
    on.observers.length === 1 && on.observers[0].target === on.nav && on.observers[0].opts.childList === true && !on.observers[0].opts.subtree && !on.observers[0].opts.attributes, JSON.stringify(on.observers.map((x) => x.opts)));
  const d = world({ bar: 'default' });
  d.flush();
  ok('flag on + the default bar: Record replaces Ask Joe in the same slot (Home, CRM, New, Record, More)',
    same(d.ids(), ['mni-dash', 'mni-crm', 'mni-create', 'mni-record', 'mni-more']) && d.cls() && !d.doc.getElementById('mni-joe'), d.ids().join());
  const s = world({ bar: DEFAULT_TABS, store: storeOf(DEFAULT_TABS) });
  s.flush();
  ok('a saved bar that has Ask Joe keeps Ask Joe and every other cell (nothing is removed)', s.original.every((c) => s.nav.children.indexOf(c) >= 0) && !!s.doc.getElementById('mni-joe'));
  // "saved" is the presence of the key, as it was when this file refused saved bars: a value the customizer cannot use (it paints the
  // defaults) still counts, so the rep keeps Ask Joe and gains Record before More. Only a missing or empty key is "never saved".
  const odd = ['[]', 'x', '{}', 'null', '0', JSON.stringify(['dash', 'crm', 'create', 'joe', 'd2d'])];
  const bad = odd.filter((v) => { const w = world({ bar: DEFAULT_TABS, store: { nbd_mobile_tabs: v } }); w.flush(); return !same(w.ids(), ['mni-dash', 'mni-crm', 'mni-create', 'mni-joe', 'mni-record', 'mni-more']); });
  ok('a stored value the customizer ignores still counts as a saved bar: Ask Joe stays, Record goes before More', bad.length === 0, 'differs for: ' + bad.join(' | '));
  const e = world({ bar: DEFAULT_TABS, store: { nbd_mobile_tabs: '' } });
  e.flush();
  ok('an empty stored value is "never saved": Record takes Ask Joe\'s slot', same(e.ids(), ['mni-dash', 'mni-crm', 'mni-create', 'mni-record', 'mni-more']), e.ids().join());
}

// ── 7. the CSS contract ─────────────────────────────────────────────────────
section('7. visit-recorder.css: with the cell the round button is invisible and inert and Home stops reserving 74px (phone only)');
{
  // dashboard-app.css first, then the recorder's sheet (the launcher links it at runtime): later wins a tie
  const SHEETS = K.cssRules(K.read('docs/pro/css/dashboard-app.css')).concat(K.cssRules(K.read('docs/pro/css/visit-recorder.css')));
  const el = (tag, id, classes) => ({ tag, id: id || '', classes: new Set(classes || []) });
  const compound = (c, e) => {
    const m = /^([a-z][\w-]*)?((?:[#.][\w-]+)*)$/i.exec(c);
    if (!m) return false;                                   // :not(), [attr], > and friends are not modelled: they never match
    if (m[1] && m[1].toLowerCase() !== e.tag) return false;
    return (m[2].match(/[#.][\w-]+/g) || []).every((p) => (p[0] === '#' ? e.id === p.slice(1) : e.classes.has(p.slice(1))));
  };
  const matches = (sel, chain) => {                         // descendant selectors against [html, body, ..., target]
    const parts = sel.split(' ');
    let i = chain.length - 1;
    if (!compound(parts[parts.length - 1], chain[i])) return false;
    for (let p = parts.length - 2, k = i - 1; p >= 0; p--, k--) { while (k >= 0 && !compound(parts[p], chain[k])) k--; if (k < 0) return false; }
    return true;
  };
  const spec = (s) => [(s.match(/#[\w-]+/g) || []).length, (s.match(/\.[\w-]+/g) || []).length, (s.match(/(^|\s)[a-z][\w-]*/gi) || []).length];
  const inView = (media, w) => {
    if (media === null) return true;
    const mx = /^\(max-width:(\d+)px\)$/.exec(media), mn = /^\(min-width:(\d+)px\)$/.exec(media);
    return mx ? w <= +mx[1] : mn ? w >= +mn[1] : false;     // reduced-motion and friends: not in play
  };
  /** The declaration that wins `prop` for the last element of `chain` at viewport width w: !important, then specificity, then order. */
  function used(prop, chain, w) {
    let best = null;
    SHEETS.forEach((r, order) => {
      if (!inView(r.media, w) || r.decls[prop] === undefined) return;
      r.selectors.filter((s) => matches(s, chain)).forEach((s) => {
        const c = { value: r.decls[prop].replace(/\s*!important\s*$/i, '').trim(), imp: /!important/i.test(r.decls[prop]) ? 1 : 0, spec: spec(s), order, selector: s };
        const beats = !best || c.imp !== best.imp ? !best || c.imp > best.imp : c.spec[0] !== best.spec[0] ? c.spec[0] > best.spec[0] : c.spec[1] !== best.spec[1] ? c.spec[1] > best.spec[1] : c.spec[2] !== best.spec[2] ? c.spec[2] > best.spec[2] : c.order > best.order;
        if (beats) best = c;
      });
    });
    return best;
  }
  const px = (v) => (String(v).match(/(\d+)px/g) || []).map((x) => parseInt(x, 10));
  const chains = (htmlClasses) => ({
    button: [el('html', '', htmlClasses), el('body'), el('div', 'nbd-vr-fab', ['nbd-vr-fab']), el('button', '', ['nbd-vr-fabbtn'])],
    wrapper: [el('html', '', htmlClasses), el('body'), el('div', 'nbd-vr-fab', ['nbd-vr-fab'])],
    home: [el('html', '', htmlClasses), el('body'), el('div', 'view-home', ['view']), el('div', '', ['view-scroll'])],
  });
  const withTab = chains(['nbd-vr-tab', 'nbd-vr-bar-on']), roundOnly = chains(['nbd-vr-bar-on']);
  const val = (r) => (r ? r.value : null);

  ok('phone + cell: the round button is invisible (opacity 0)', val(used('opacity', withTab.button, 390)) === '0', JSON.stringify(used('opacity', withTab.button, 390)));
  ok('phone + cell: its wrapper is inert (pointer-events none) so a tap reaches the row under it', val(used('pointer-events', withTab.wrapper, 390)) === 'none');
  const homeTab = used('padding-bottom', withTab.home, 390), homeRound = used('padding-bottom', roundOnly.home, 390);
  ok('phone + cell: Home reserves the nav\'s 80px and no 74px for the button', !!homeTab && homeTab.imp === 1 && px(homeTab.value).indexOf(80) >= 0 && px(homeTab.value).indexOf(74) < 0, JSON.stringify(homeTab));
  ok('(control) phone, round button only: the button still hides nothing and Home still reserves 80px + 74px',
    val(used('opacity', roundOnly.button, 390)) === null && val(used('pointer-events', roundOnly.wrapper, 390)) !== 'none' && !!homeRound && px(homeRound.value).indexOf(74) >= 0 && px(homeRound.value).indexOf(80) >= 0, JSON.stringify(homeRound));
  // on a desktop the generic .view-scroll rule (!important) already decides Home's room: the cell's class must change nothing there
  const deskTab = used('padding-bottom', withTab.home, 1280), deskRound = used('padding-bottom', roundOnly.home, 1280);
  ok('desktop width + cell: the round button stays visible and tappable, and Home gets exactly the room it gets without the cell',
    val(used('opacity', withTab.button, 1280)) === null && val(used('pointer-events', withTab.wrapper, 1280)) !== 'none' && !!deskTab && !!deskRound && deskTab.selector === deskRound.selector && deskTab.value === deskRound.value, JSON.stringify([deskTab, deskRound]));
  const tabRules = SHEETS.filter((r) => r.selectors.some((s) => s.indexOf('nbd-vr-tab') >= 0 && s.indexOf('#mni-record') < 0));
  ok('every rule keyed on html.nbd-vr-tab sits inside the phone media query', tabRules.length >= 4 && tabRules.every((r) => r.media === '(max-width:768px)'), tabRules.map((r) => r.media).join());
  // the module's own "is this a phone" test must change its mind at the same width as those rules: 768 is a phone, 769 is not
  const at768 = world({ bar: SAVED, store: SAVED_STORE, width: 768 }), at769 = world({ bar: SAVED, store: SAVED_STORE, width: 769 });
  ok('the module treats 768px as the phone (round button out of reach) and 769px as not, where those rules switch off',
    at768.btn.getAttribute('tabindex') === '-1' && at769.btn.getAttribute('tabindex') === null && tabRules.every((r) => r.media === '(max-width:768px)'));
}

// ── 8. the cell budget ──────────────────────────────────────────────────────
section('8. the cell budget: the customizer caps a saved bar, so Record makes at most 6 cells');
{
  // Equal flex cells in 16px of padding each side, so a cell is (width - 32) / n wide. 44px is the tap floor, and 320px is the smallest
  // viewport the repo supports (tests/e2e/nav-drawer.spec.js): 6 cells are 48.0px there (54.7px at 360), 7 cells would be 41.1px, under the floor.
  // MAX_TABS saved tabs + More + Record:
  const m = /\bconst\s+MAX_TABS\s*=\s*(\d+)/.exec(K.read('docs/pro/js/mobile-nav-customizer.js'));
  const cap = m ? +m[1] : NaN;
  ok('MAX_TABS + More + Record is at most 6 cells; a 7th cell is 41px wide at 320px, under the 44px tap floor: re-measure at 320 and 360 before raising MAX_TABS', cap + 2 <= 6 && (320 - 32) / (cap + 2) >= 44, 'MAX_TABS=' + cap + ' -> ' + ((320 - 32) / (cap + 2)).toFixed(1) + 'px at 320');
  ok('today the cap is 4: a saved bar is 4 tabs + More, and with Record 6 cells', cap === 4, 'MAX_TABS=' + cap);
}

// ── 9. the round button follows the cell ────────────────────────────────────
section('9. the round button follows the cell: out of reach while the cell is on screen, back at its own place when it is not');
{
  const w = world({ bar: SAVED, store: SAVED_STORE });
  w.flush();
  ok('docked: the round button is out of the tab order and hidden from a screen reader (the cell is the one Record control)',
    w.btn.getAttribute('tabindex') === '-1' && w.btn.getAttribute('aria-hidden') === 'true', 'tabindex=' + w.btn.getAttribute('tabindex') + ' aria-hidden=' + w.btn.getAttribute('aria-hidden'));
  ok('docked: the cell is a focusable button', w.tab().getAttribute('tabindex') === '0' && w.tab().getAttribute('role') === 'button');
  ok('docked: the wrapper already sits over the cell, so the menu opens anchored whichever way it is opened', anchored(w), 'left=' + w.bar.style.left);
  w.bar.style.left = '';
  const enter = w.fire('keydown', w.tab(), { key: 'Enter' });
  ok('Enter on the cell opens the menu anchored at the cell, like a tap', w.btn.clicks === 1 && anchored(w) && enter.defaultPrevented && !w.begun.length, 'clicks=' + w.btn.clicks + ' left=' + w.bar.style.left);
  const space = w.fire('keydown', w.tab(), { key: ' ' });
  ok('Space does the same and does not scroll the page', w.btn.clicks === 2 && space.defaultPrevented, 'clicks=' + w.btn.clicks);
  w.fire('keydown', w.tab(), { key: 'Enter', repeat: true });
  w.fire('keydown', w.tab(), { key: 'a' });
  w.fire('keydown', w.tab(), { key: 'Tab' });
  const other = w.fire('keydown', w.nav.children[0], { key: 'Enter' });
  ok('a held key, any other key, and Enter on another cell do nothing (and are not swallowed)', w.btn.clicks === 2 && !other.defaultPrevented, 'clicks=' + w.btn.clicks);
  w.btn.focus();
  ok('the menu hands focus back to the round button when it closes: the cell takes it, since the button is out of reach', w.doc.activeElement === w.tab());
  const field = w.doc.createElement('input');
  w.doc.body.appendChild(field);
  field.focus();
  ok('...and focus that lands on anything else is left where it is (only the round button\'s is handed on)', w.doc.activeElement === field);
  const r = world({ bar: SAVED, store: SAVED_STORE });
  r.state.active = true; r.subs.forEach((f) => f('state'));
  r.fire('keydown', r.tab(), { key: 'Enter' });
  ok('while a visit is recording, Enter brings the recording back instead of the menu (as a tap does)', r.begun.length === 1 && r.btn.clicks === 0);

  // a tap pinned the wrapper at the cell; the viewport then grows past the phone breakpoint (an iPhone on its side is 844 wide, an iPad more)
  const t = world({ bar: SAVED, store: SAVED_STORE });
  t.flush();
  t.fire('click', t.tab());
  ok('(setup) after a tap the wrapper is pinned at the cell', anchored(t), t.bar.style.left);
  const runs = [t.resize(852)];
  ok('rotated to 852 wide (nav hidden, the round button is the only Record control again): no inline left is left to beat the stylesheet\'s own',
    t.bar.style.left === '', 'left=' + JSON.stringify(t.bar.style.left));
  ok('...and the round button is reachable and announced again', t.btn.getAttribute('tabindex') === null && t.btn.getAttribute('aria-hidden') === null);
  t.btn.focus();
  ok('...and focus stays on it (nothing is redirected to a hidden cell)', t.doc.activeElement === t.btn);
  runs.push(t.resize(1280));
  ok('on a desktop width it stays like that', t.bar.style.left === '' && t.btn.getAttribute('tabindex') === null && t.btn.getAttribute('aria-hidden') === null);
  runs.push(t.resize(390));
  ok('back to portrait: hidden from the tab order again and the wrapper sits over the cell again', t.btn.getAttribute('tabindex') === '-1' && t.btn.getAttribute('aria-hidden') === 'true' && anchored(t), 'left=' + t.bar.style.left);
  ok('the three width changes ran at most one observer callback each (no runaway)', runs.every((n) => n <= 1), 'runs=' + runs.join());

  // the 768 / 769 edge is the stylesheet's
  const e1 = world({ bar: SAVED, store: SAVED_STORE, width: 768 }); e1.flush();
  const e2 = world({ bar: SAVED, store: SAVED_STORE, width: 769 }); e2.flush();
  ok('768px is a phone (button out of reach), 769px is not', e1.btn.getAttribute('tabindex') === '-1' && e2.btn.getAttribute('tabindex') === null && !e2.bar.style.left);

  // the same for the default bar (Record in Ask Joe's slot)
  const d = world({ bar: 'default' });
  d.flush();
  ok('default bar: docked the same way (button out of reach, wrapper over the cell)', d.btn.getAttribute('tabindex') === '-1' && d.btn.getAttribute('aria-hidden') === 'true' && anchored(d));
  d.resize(852);
  ok('default bar: rotated wide, the round button is whole again', d.bar.style.left === '' && d.btn.getAttribute('tabindex') === null);

  // a browser without matchMedia: the phone is assumed (the cell is only ever drawn for the phone nav)
  const m = world({ bar: SAVED, store: SAVED_STORE, matchMedia: false });
  m.flush();
  ok('no matchMedia: nothing throws and the cell still docks', m.threw === null && docked(m) && m.btn.getAttribute('tabindex') === '-1', m.threw && m.threw.message);

  // a resize that keeps the width (the iOS toolbar collapsing fires them while scrolling) does no work
  const n = world({ bar: SAVED, store: SAVED_STORE });
  n.flush();
  const reads = n.reads(), edits = n.edits();
  n.resize(390); n.resize(390); n.resize(390);
  ok('a resize that leaves the width alone measures nothing and edits nothing', n.reads() === reads && n.edits() === edits, 'reads ' + reads + ' -> ' + n.reads() + ', edits ' + edits + ' -> ' + n.edits());
}

// ── 10. the fit guard ───────────────────────────────────────────────────────
section('10. the fit guard: a saved bar whose labels would touch with the sixth cell keeps the round button');
{
  const LONG = ['dash', 'crm', 'winback', 'calls'];        // Past Customers | Call Center: -7.7px at 390 with six cells (+4.2px with five)
  const TIGHT = ['dash', 'board', 'closeboard', 'calls'];  // Leaderboard | Close Board: -1.0px at 390
  const CASES = [
    ['Jo\'s bar', SAVED, 320, true], ['Jo\'s bar', SAVED, 360, true], ['Jo\'s bar', SAVED, 390, true], ['Jo\'s bar', SAVED, 430, true],
    ['Past Customers next to Call Center', LONG, 360, false], ['Past Customers next to Call Center', LONG, 390, false], ['Past Customers next to Call Center', LONG, 430, false],
    ['Past Customers next to Call Center', LONG, 600, true],
    ['Leaderboard next to Close Board', TIGHT, 390, false], ['Leaderboard next to Close Board', TIGHT, 430, true],
    ['the default tabs saved', DEFAULT_TABS, 320, true],
  ];
  for (const [name, bar, width, dock] of CASES) {
    const w = world({ bar, store: storeOf(bar), width });
    const r = safe(() => { w.flush(); return true; });
    const gap = wouldBeMinGap(bar, width);
    ok(name + ' at ' + width + 'px (labels ' + gap.toFixed(1) + 'px apart with Record): ' + (dock ? 'gets the cell' : 'keeps the round button, bar untouched'),
      r === true && (gap >= 2) === dock && (dock ? docked(w) : untouched(w)), JSON.stringify(r) + ' ids=' + w.ids().join());
  }
  // the edge of the rule: 2px apart is fine, 1px is not
  const edge = (gapPx) => {   // widths chosen so the Home | Past Customers pair is gapPx apart at 390 with six cells (cw = 59.67)
    const lw = 2 * (59.666666 - gapPx) - 18;                      // CRM is 18px wide
    const w = world({ bar: ['dash', 'crm', 'winback', 'd2d'], store: storeOf(['dash', 'crm', 'winback', 'd2d']), widths: { 'Past Customers': lw } });
    w.flush();
    return docked(w);
  };
  ok('labels 2.5px apart: docked; 1.5px apart: refused', edge(2.5) === true && edge(1.5) === false, edge(2.5) + ' / ' + edge(1.5));

  // a refusal leaves no trace and does not feed the observer
  const r = world({ bar: LONG, store: storeOf(LONG) });
  ok('a refusal leaves the nav as the customizer drew it: same nodes, same order, no class, nothing changed on the round button', untouched(r));
  ok('...and nothing it did is left for the observer to react to (no callback is pending after load)', safe(() => r.flush()) === 0);
  const runs = [safe(() => r.repaint()), safe(() => r.repaint()), safe(() => r.repaint())];
  ok('three customizer repaints of a refused bar: still untouched, one observer run each, no runaway', runs.every((x) => x && x.runs === 1) && untouched(r), JSON.stringify(runs));

  // the width changes after load: measured again, the cell comes and goes, nothing runs away
  const g = world({ bar: LONG, store: storeOf(LONG), width: 390 });
  g.flush();
  const up = safe(() => g.resize(600));
  ok('a bar that was refused at 390 gets the cell when the viewport grows to 600 (labels now clear)', docked(g) && same(g.ids(), SAVED_IDS.slice(0, 2).concat(['mni-winback', 'mni-calls', 'mni-record', 'mni-more'])) && up <= 2, g.ids().join() + ' runs=' + JSON.stringify(up));
  const down = safe(() => g.resize(390));
  ok('...and gives it back when the viewport shrinks again: the bar is as the customizer drew it, the round button whole', untouched(g) && !(down && down.threw), g.ids().join() + ' ' + JSON.stringify(down));
  const wobble = [360, 430, 600, 390, 600, 360].map((px) => safe(() => g.resize(px)));
  ok('six width changes in a row: no runaway, and the end state follows the width (360 refused)', wobble.every((x) => typeof x === 'number' && x <= 2) && untouched(g), JSON.stringify(wobble));
  // and Jo's bar, which fits everywhere, is not disturbed by any of them
  const j = world({ bar: SAVED, store: SAVED_STORE, width: 390 });
  j.flush();
  [320, 360, 430, 600, 390].forEach((px) => j.resize(px));
  ok('Jo\'s bar keeps its cell through every width change', docked(j) && same(j.ids(), WITH_RECORD), j.ids().join());

  // the web font arrives after the first measure: the fallback font is wider, so the labels looked like they touch
  const f = world({ bar: SAVED, store: SAVED_STORE, width: 360, fallbackFont: true });
  f.flush();
  ok('measured while the fallback font shows (labels 1.4x wider) the bar looks too tight: refused for now', untouched(f));
  const fr = safe(() => f.fontsReady());
  ok('when the web font finishes loading it measures again and docks', docked(f) && fr <= 2, f.ids().join() + ' ' + JSON.stringify(fr));
  // a font that lands after document.fonts.ready already resolved: nothing was loading when the module started, the labels were drawn in the
  // fallback font, and only the loadingdone event tells that the real one came in later (a nav that was hidden until a rotation, a slow font)
  const late = world({ bar: SAVED, store: SAVED_STORE, width: 360, fallbackFont: true, fonts: 'settled' });
  late.flush();
  ok('(setup) every font already loaded when the module started, the labels measure wide: refused for now', untouched(late));
  const lr = safe(() => late.fontsReady());
  ok('a font that lands after document.fonts.ready had resolved still brings the measure again: docked', docked(late) && typeof lr === 'number' && lr <= 2, late.ids().join() + ' ' + JSON.stringify(lr));
  const nf = world({ bar: SAVED, store: SAVED_STORE, fonts: false });
  nf.flush();
  ok('a browser without document.fonts is fine', nf.threw === null && docked(nf));
  const ne = world({ bar: SAVED, store: SAVED_STORE, fonts: 'noevents' });
  ne.flush();
  ok('a font set that cannot take listeners is fine too', ne.threw === null && docked(ne));

  // a replacement is not an insertion: the default bar swaps Ask Joe for Record (same number of cells) and is never measured
  const d = world({ bar: 'default', width: 320, widths: { Home: 200 } });
  d.flush();
  ok('default bar: Record replaces Ask Joe exactly as before, whatever the labels measure (no measuring, no refusal)', same(d.ids(), ['mni-dash', 'mni-crm', 'mni-create', 'mni-record', 'mni-more']) && d.cls() && d.reads() === 0, d.ids().join() + ' reads=' + d.reads());
  // a nav that cannot be measured (hidden above the phone breakpoint, or a browser with no Range) does not refuse
  const h = world({ bar: LONG, store: storeOf(LONG), width: 1280 });
  h.flush();
  ok('hidden nav (1280 wide): nothing to measure, so no refusal (the cell is checked again when the width comes down)', docked(h), h.ids().join());
  const down2 = safe(() => h.resize(390));
  ok('...and at 390 the same bar is refused', untouched(h) && !(down2 && down2.threw), h.ids().join());
  // a Range that throws is the browser's trouble, not a reason to break the nav: the guard cannot measure, so it does not refuse
  for (const how of ['create', 'rect']) {
    const x = world({ bar: SAVED, store: SAVED_STORE, rangeThrows: how });
    const run = safe(() => x.flush());
    ok('a Range that throws (' + how + '): nothing throws out of the module and the cell stays', x.threw === null && typeof run === 'number' && docked(x) && same(x.ids(), WITH_RECORD),
      (x.threw ? x.threw.message : '') + ' ' + JSON.stringify(run) + ' ' + x.ids().join());
  }
}

// ── 11. a long-press records ────────────────────────────────────────────────
section('11. a long-press records: the cell carries the round button\'s protection against iOS selection, the callout and the context menu');
{
  const w = world({ bar: SAVED, store: SAVED_STORE });
  w.flush();
  const st = w.tab().style;
  ok('no text selection and no touch callout on the cell (the round button\'s CSS does the same)', st.userSelect === 'none' && st.webkitUserSelect === 'none' && st.webkitTouchCallout === 'none', JSON.stringify(st));
  const onCell = w.fire('contextmenu', w.tab());
  const onLabel = w.fire('contextmenu', w.tab().children[0]);
  const elsewhere = w.fire('contextmenu', w.nav.children[0]);
  ok('the context menu a long-press raises (Android) is suppressed on the cell and nowhere else', onCell.defaultPrevented && onLabel.defaultPrevented && !elsewhere.defaultPrevented);
}

T.done();
