/**
 * customer-view-switch.js: which look the customer page opens in, Classic Scroll or File Explorer (J-132, flag
 * customerFileExplorer, off unless it is switched on; 2026-12-30).
 *
 * Fetched by customer-phone-order.js only with the flag on, so with it off the page is what it was. With it on:
 *   - nobody is moved. Without a saved choice the page opens in Classic Scroll, for everyone.
 *   - the switch is on both looks. A choice is kept on the person (userSettings/{uid}.customerViewMode), so it holds
 *     after a reload, on the next customer and on another device. It is separate from the dashboard's layouts.
 *   - this device also remembers "explorer" (nbd_customer_view, wiped at sign-out like every nbd_ key), so the page
 *     does not flash Classic Scroll first. With the flag back off, the next flags read puts Classic back.
 * Choosing a look writes that one setting and nothing on the customer.
 *
 * The look itself is js/customer-explorer.js and css/customer-explorer.css, fetched the first time it is wanted.
 * window.NBDCustomerView = { mode, choose }. Guard: tests/customer-file-explorer-2026-12-30.test.js.
 */
(function () {
  'use strict';
  var FLAG = 'customerFileExplorer', HINT = 'nbd_customer_view', FIELD = 'customerViewMode';
  var CSS = '/pro/css/customer-explorer.css?v=1', JS = '/pro/js/customer-explorer.js?v=1';
  var EX = 'explorer', CL = 'classic';

  /** Pure. Only the one known word opens the File Explorer; nothing saved, or anything else, is Classic. */
  function modeFrom(v) { return v === EX ? EX : CL; }
  if (typeof module !== 'undefined' && module.exports) module.exports = { modeFrom: modeFrom, FLAG: FLAG, FIELD: FIELD, HINT: HINT };
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.NBDCustomerView) return;

  var w = window, d = document, mode = CL, picked = false, asked = '', box = null, turn = 0;

  function flags() { return w.NBDFlags || null; }
  function flagOn() { var f = flags(); return !!(f && f.enabled(FLAG)); }
  function flagsKnown() { var f = flags(); return !!(f && f.isLoaded && f.isLoaded()); }
  function hint(v) {
    try {
      if (v === undefined) return modeFrom(w.localStorage.getItem(HINT));
      if (v === EX) w.localStorage.setItem(HINT, EX); else w.localStorage.removeItem(HINT);
    } catch (e) { /* storage blocked: the saved setting still works */ }
    return CL;
  }

  // ── the switch ────────────────────────────────────────────────────────
  function build() {
    if (box) return box;
    box = d.createElement('div');
    box.id = 'cvsBox';
    box.className = 'cvs';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'How this page is laid out');
    [[EX, 'File Explorer'], [CL, 'Classic Scroll']].forEach(function (x) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'cvs-btn';
      b.setAttribute('data-cvs', x[0]);
      b.textContent = x[1];
      box.appendChild(b);
    });
    box.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('[data-cvs]');
      if (b) choose(b.getAttribute('data-cvs'));
    });
    return box;
  }
  function paint() {
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('[data-cvs]'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-cvs') === mode));
    });
  }
  /** Classic: the switch is the first thing on the page, above the section links. */
  function home() {
    var c = d.querySelector('.container');
    if (c && c.firstChild !== build()) c.insertBefore(box, c.firstChild);
  }

  // ── showing one look ──────────────────────────────────────────────────
  async function show(next) {
    var mine = ++turn;
    mode = next;
    build();
    paint();
    await w.ScriptLoader.load(CSS);
    if (next === EX) {
      try { await w.ScriptLoader.load(JS); } catch (e) { /* handled below */ }
      if (mine !== turn) return;
      if (w.NBDCustomerExplorer) { w.NBDCustomerExplorer.enter(box); return; }
      mode = CL;
      paint();
      if (picked && typeof w.showToast === 'function') w.showToast('File Explorer didn’t load. Check your connection and try again.', 'error');
    }
    if (mine !== turn) return;
    if (w.NBDCustomerExplorer) w.NBDCustomerExplorer.exit();
    home();
  }

  async function choose(v) {
    var next = modeFrom(v);
    picked = true;
    if (next === mode) return;
    hint(next);
    var shown = show(next), u = w._user;
    var focus = box && box.contains(d.activeElement);
    await shown;
    if (focus) { var b = box.querySelector('[data-cvs="' + mode + '"]'); if (b) b.focus({ preventScroll: true }); }
    if (mode !== next || !u || !w.setDoc) return;
    var patch = {};
    patch[FIELD] = next;
    try { await w.setDoc(w.doc(w.db, 'userSettings', u.uid), patch, { merge: true }); }
    catch (e) { console.warn('[customer-view] choice kept on this device only:', e && e.message); }
  }

  // ── who sees what ─────────────────────────────────────────────────────
  async function sync() {
    if (!flagOn()) {
      if (!flagsKnown()) return;            // no answer yet: leave what is on screen
      hint(CL);
      if (!box) return;
      await show(CL);
      if (!flagOn() && box) { box.remove(); box = null; }
      return;
    }
    if (!box) await show(hint());
    var u = w._user;
    if (!u || asked === u.uid || !w.getDoc) return;
    asked = u.uid;
    try {
      var s = await w.getDoc(w.doc(w.db, 'userSettings', u.uid));
      var saved = modeFrom(s.exists() ? (s.data() || {})[FIELD] : null);
      if (picked) return;                    // a tap while this was on its way wins
      hint(saved);
      if (saved !== mode) await show(saved);
    } catch (e) { asked = ''; }              // offline: what this device remembers stands
  }

  w.NBDCustomerView = { mode: function () { return mode; }, choose: choose, sync: sync };
  w.addEventListener('nbd:flags-loaded', sync);
  if (!flagsKnown() && hint() === EX) show(EX);   // this device last used it: no flash of Classic
  sync();
})();
