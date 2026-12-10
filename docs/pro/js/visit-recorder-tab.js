/**
 * visit-recorder-tab.js - the Record visit tab in the phone's bottom nav.
 *
 * Phone sweep 2026-11-19 (documentation/qa/phone-layout-sweep-2026-11-19): the round Record visit
 * button floated over lead cards and the Call row. Jo's call: Record visit is a primary field action,
 * so it gets a slot in the bottom nav, in the place of Ask Joe (which stays in More and the command
 * palette), and the round button goes away.
 *
 * Shipped dark behind the feature flag recordVisitTab: dark-features.js fetches this file only when the
 * flag is on, so with the flag off nothing here is downloaded and nothing changes (the dashboard's boot
 * script budget stays untouched). Flip it per account in feature_flags/{uid}, widen with
 * feature_flags/_default.
 *
 * What it does (visit-recorder-launcher.js still owns the recorder, the round button and the menu):
 *   - Draws the tab. A rep who never saved a bar of their own (localStorage nbd_mobile_tabs) gets it in
 *     Ask Joe's slot. A rep with a saved bar keeps every tab they saved and gets the tab as ONE extra cell
 *     just before More (2026-12-10: the round button is fixed over a list that scrolls under it, so it
 *     covers rows mid-scroll (measured on Home) and no padding fixes that; Jo's own phone has
 *     a saved bar, which this file used to refuse). Only in Classic and Bento, the layouts that have the
 *     round button and the phone nav (visit-recorder-launcher.js BAR_LAYOUTS): Island and the full-screen
 *     layouts draw their own Record entry, and the rule is ONE entry per layout. Follows a layout picked
 *     after load (layoutchange), and redraws after mobile-nav-customizer.js repaints the bar (it replaces
 *     #mobile-nav's children). A saved bar gets the cell only where the labels still clear each other with one
 *     more cell (Past Customers next to Call Center would touch); otherwise that rep keeps the round button.
 *     Measured again when the width changes and whenever a web font finishes loading.
 *   - Puts html.nbd-vr-tab on while the tab is there: visit-recorder.css then draws the round button
 *     invisible on a phone (its wrapper stays to anchor the menu) and Home stops reserving its room.
 *     On that phone the round button is only a duplicate: this file takes it out of the tab order and the
 *     screen reader's list, keeps its wrapper over the tab (the menu rises from there) and passes the focus
 *     the menu gives back to the round button on to the tab, which answers Enter and Space. Where the nav is
 *     hidden (769px up, a phone on its side) all of that is undone, so the round button is the one Record
 *     control again.
 *   - Tap: the same menu the round button opened (Unfiled visits, Recent visits, Record visit), rising
 *     over the tab. Hold 0.5 s and let go: records straight away. While a visit is recording, a tap
 *     brings back the live panel (launcher begin() does that).
 *   - The red unfiled-count badge, and a red pulsing dot while a visit is recording.
 */
(function () {
  'use strict';
  // belt and braces: dark-features.js only fetches this file with the flag on, but the file checks too
  var FLAG = 'recordVisitTab';
  var F = window.NBDFlags;
  if (!(F && typeof F.enabled === 'function' && F.enabled(FLAG))) return;
  var LOADED = window.__NBD_LOADED = window.__NBD_LOADED || {};
  if (LOADED['visit-recorder-tab']) return;
  LOADED['visit-recorder-tab'] = true;

  var BAR_KEY = 'nbd_mobile_tabs';      // mobile-nav-customizer.js: set only once a rep saves a bar
  var UNFILED_KEY = 'nbd_vr_unfiled';   // visit-recorder-launcher.js: the unfiled count
  var HOLD_MS = 500, MOVE_PX = 12, SWALLOW_MS = 800;
  var MIN_GAP = 2;   // px that must stay between neighbouring labels once the cell is in (labelsClear)
  var hold = null, swallowUntil = 0, subscribed = false, mo = null, lastW = window.innerWidth;

  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (_) { return null; } }
  function hasSavedBar() { return !!lsGet(BAR_KEY); }
  function recording() {
    try { return !!window.NBDVisitRecorder.getState().active; } catch (_) { return false; }
  }
  function tabEl() { return document.getElementById('mni-record'); }

  // visit-recorder.css: every html.nbd-vr-tab rule sits inside this query, and above it #mobile-nav is hidden (the round button is the
  // one Record control again). Without matchMedia the phone is assumed: the cell is only ever drawn for the phone nav.
  var PHONE = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width:768px)') : null;
  function docked() { return !!tabEl() && (!PHONE || PHONE.matches); }

  function build() {
    var d = document.createElement('div');
    d.className = 'mn-item';
    d.id = 'mni-record';
    d.setAttribute('role', 'button');
    d.setAttribute('tabindex', '0');
    d.setAttribute('aria-haspopup', 'menu');
    // a long-press records: no selection loupe or callout in the way (visit-recorder.css gives the round button the same)
    d.style.userSelect = d.style.webkitUserSelect = d.style.webkitTouchCallout = 'none';
    var icon = span('mn-icon', d);
    span('mn-recdot', icon).setAttribute('aria-hidden', 'true');
    span('mn-lbl', d).textContent = 'Record';
    var b = span('mn-badge', d);
    b.id = 'mni-record-badge';
    b.style.display = 'none';
    return d;
  }
  function span(cls, parent) {
    var s = document.createElement('span');
    s.className = cls;
    return parent.appendChild(s);
  }

  function paint() {
    var tab = tabEl();
    if (!tab) return;
    var n = parseInt(lsGet(UNFILED_KEY) || '0', 10) || 0;
    var b = document.getElementById('mni-record-badge');
    if (b) { b.textContent = n; b.style.display = n > 0 ? '' : 'none'; }
    var rec = recording();
    tab.classList.toggle('is-recording', rec);
    tab.setAttribute('aria-label', rec ? 'Recording a visit' : n > 0 ? 'Record visit, ' + n + ' unfiled' : 'Record visit');
  }

  // The recorder loads lazily after sign-in (launcher bootRecorder); follow it once it is there.
  function follow() {
    var R = window.NBDVisitRecorder;
    if (subscribed || !R || typeof R.subscribe !== 'function') return;
    subscribed = true;
    R.subscribe(function (k) { if (k === 'counters' || k === 'state') paint(); });
    paint();
  }

  // Same truth table as visit-recorder-launcher.js BAR_LAYOUTS: Classic and Bento (no layout stamped is Classic) have the
  // round button and the phone nav. Every other layout draws its own Record entry, and the rule is ONE entry per layout.
  var BAR_LAYOUTS = { classic: 1, bento: 1 };
  function layoutOk() {
    var id = document.documentElement.getAttribute('data-layout');
    return !id || BAR_LAYOUTS[id] === 1;
  }

  // The menu opens leftwards from the round button's wrapper, so on a phone the wrapper sits over the tab (its right edge at the tab's
  // centre + 28px: the button is 56px wide).
  function anchor(t) {
    var r = t.getBoundingClientRect();
    return Math.max(8, Math.round(r.left + r.width / 2 - 28)) + 'px';
  }
  // The round button's wrapper follows the tab, whichever way the menu is opened. While the tab is on a phone the button is a duplicate:
  // out of the tab order and the screen reader's list, and the wrapper over the tab. Otherwise (the tab gone, or a width where the nav
  // is hidden) both are undone: an inline left would beat the stylesheet's own left (24px from 769px up) and park the button over content.
  function syncFab() {
    var bar = document.getElementById('nbd-vr-fab');
    var btn = bar && bar.querySelector('.nbd-vr-fabbtn');
    if (!btn) return;
    if (docked()) {
      btn.setAttribute('tabindex', '-1');
      btn.setAttribute('aria-hidden', 'true');
      bar.style.left = anchor(tabEl());
    } else {
      btn.removeAttribute('tabindex');
      btn.removeAttribute('aria-hidden');
      bar.style.left = '';
    }
  }

  // True when no label runs into the next one. One more cell narrows every cell, and a long label (Past Customers, Job Templates) is
  // wider than its cell, so on some saved bars the sixth cell makes neighbouring labels touch. The Range is the text's own box, not the
  // cell's; a label that is not drawn (Create's, or a hidden nav) has no width and is skipped. Nothing to measure is not a refusal.
  function labelsClear(nav) {
    try {
      var prev = null;
      for (var i = 0; i < nav.children.length; i++) {
        var l = nav.children[i].querySelector('.mn-lbl');
        if (!l) continue;
        var rg = document.createRange();
        rg.selectNodeContents(l);
        var b = rg.getBoundingClientRect();
        if (!b.width) continue;
        if (prev !== null && b.left - prev < MIN_GAP) return false;
        prev = b.right;
      }
    } catch (_) {}
    return true;
  }

  // Take our own cell back out without waking our own observer: it would run apply() again, which would put the cell back and measure again.
  function drop(t) {
    t.parentNode.removeChild(t);
    if (mo) mo.takeRecords();
  }

  function apply() {
    var nav = document.getElementById('mobile-nav');
    if (!nav) return;
    var tab = tabEl();
    var ok = layoutOk();
    // A layout picked after load stamps data-layout and never repaints the nav: take our own cell back out. Nothing else
    // is touched (the nav is hidden in those layouts; the next repaint draws the rep's bar again).
    if (tab && !ok) { drop(tab); tab = null; }
    if (!tab && ok) {
      // never saved a bar: the cell takes Ask Joe's slot. A saved bar keeps every tab: one extra cell, just before More
      var joe = hasSavedBar() ? null : document.getElementById('mni-joe');
      var more = document.getElementById('mni-more');
      tab = build();
      if (joe) joe.parentNode.replaceChild(tab, joe);
      else nav.insertBefore(tab, more && more.parentNode === nav ? more : null);
    }
    // A saved bar gains a cell (a replaced Ask Joe is the same number of cells): keep it only where the labels still clear each other
    if (tab && hasSavedBar() && !labelsClear(nav)) { drop(tab); tab = null; }
    document.documentElement.classList.toggle('nbd-vr-tab', !!tab);
    syncFab();
    paint();
    follow();
  }

  function holdEnd() {
    if (!hold) return;
    clearTimeout(hold.t);
    hold.el.classList.remove('is-armed');
    hold = null;
  }
  function onDown(e) {
    var t = e.target && e.target.closest ? e.target.closest('#mni-record') : null;
    if (!t || e.button !== 0) return;
    holdEnd();
    var h = hold = { el: t, x: e.clientX, y: e.clientY, armed: false, t: 0 };
    h.t = setTimeout(function () {
      if (hold !== h) return;
      h.armed = true;
      t.classList.add('is-armed');
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (_) {}
    }, HOLD_MS);
  }
  function onMove(e) {
    if (hold && (Math.abs(e.clientX - hold.x) > MOVE_PX || Math.abs(e.clientY - hold.y) > MOVE_PX)) holdEnd();
  }
  function onUp(e) {
    var h = hold;
    if (!h) return;
    var armed = h.armed;
    holdEnd();
    if (!armed) return;   // a short tap: the click below opens the menu
    swallowUntil = Date.now() + SWALLOW_MS;
    e.preventDefault();
    var L = window.NBDVisitRecorderLauncher;
    if (L && typeof L.begin === 'function') L.begin({ source: 'fab' });
  }
  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('#mni-record') : null;
    if (!t) return;
    e.preventDefault();
    if (Date.now() < swallowUntil) return;
    var L = window.NBDVisitRecorderLauncher;
    if (!L || typeof L.begin !== 'function') return;
    var bar = document.getElementById('nbd-vr-fab');
    var btn = bar && bar.querySelector('.nbd-vr-fabbtn');
    // recording, or the menu's anchor is not there yet: begin() starts (or brings back) the recording
    if (recording() || !btn || bar.hidden) { L.begin({ source: 'fab' }); return; }
    bar.style.left = anchor(t);
    btn.click();
  }
  // Enter and Space on the tab (a focusable button) do what a tap does
  function onKey(e) {
    if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
    onClick(e);
  }
  // The menu hands focus back to the round button when it closes (visit-recorder-menu.js), and that button is out of reach while the
  // tab shows: the tab takes the focus instead.
  function onFocusIn(e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('nbd-vr-fabbtn') || !docked()) return;
    var c = tabEl();
    if (c && typeof c.focus === 'function') c.focus({ preventScroll: true });
  }
  // The long-press menu Android raises over a hold would steal the hold-to-record (the round button's own wiring does the same)
  function onContext(e) {
    if (e.target && e.target.closest && e.target.closest('#mni-record')) e.preventDefault();
  }
  // A rotation or a window drag: measure again, and put the round button where the new width wants it. A resize that only moves the
  // height (iOS Safari's toolbar collapsing while the page scrolls) changes nothing here.
  function onResize() {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    apply();
  }

  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('contextmenu', onContext);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('pointerdown', onDown);
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', holdEnd);
  window.addEventListener('storage', function (e) { if (e.key === UNFILED_KEY) paint(); });
  window.addEventListener('resize', onResize);
  document.addEventListener('layoutchange', apply);   // layout-system.js: a layout picked after load (the nav is not repainted)

  var nav = document.getElementById('mobile-nav');
  if (nav && typeof MutationObserver === 'function') { mo = new MutationObserver(apply); mo.observe(nav, { childList: true }); }
  apply();
  // labels measured with the fallback font are wider than the real ones: measure again whenever a web font finishes loading (one that
  // lands after the first measure included, which the one-shot document.fonts.ready cannot tell us about)
  if (document.fonts && typeof document.fonts.addEventListener === 'function') document.fonts.addEventListener('loadingdone', apply);
  // the recorder arrives after sign-in: look for it until it does (no more than a minute)
  var tries = 0;
  var iv = setInterval(function () { follow(); if (subscribed || ++tries > 60) clearInterval(iv); }, 1000);
})();
