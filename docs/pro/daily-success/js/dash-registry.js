/**
 * dash-registry.js - the Dashboard's one ordered card list (audit 2026-11-29, big upgrade 4).
 *
 * Before this, every module put its card on the Dashboard by wrapping window.renderDash and inserting itself at the top of #main, so the
 * order came from the order of the script tags (money and the data backup sat above the floors and goals) and a card that threw was
 * swallowed by its own wrapper and simply missing. Now app.js's renderDash clears #main and calls NBDDash.render(main), which mounts every
 * registered card in `order`, each inside its own try / catch: a card that throws shows a one-line note in its place (and goes to the
 * on-device error log) and the cards after it still draw.
 *
 * Registering a card is one line, from any script, before or after the Dashboard first draws:
 *     NBDDash.register('money', 90, () => cardHtml(), { className: 'mn-dash', label: 'Money' });
 * mount() returns an HTML string (wrapped in a <div> with opt.className / opt.id), an Element, or '' / null for "nothing to show today".
 * NBDDash.refresh(id) redraws that one card in place (an async card that has new data, a tap that changes it).
 *
 * The order (gaps on purpose, so a new card slots in without renumbering). Today, then streaks and the week, the review, the goals and
 * progress, the all-time records, then the tools:
 *     10 today (Next up)       20 weekstrip            30 floors (today)       32 streaks             40 stats
 *     50 review (+ past)       55 goals (PLAN lane)    60 northstar            70 progress + heatmap  71 trends ("How I felt")
 *     72 weight                74 measurements         80 program (header)     82 habits              86 pages
 *     90 money                 92 export (+ restore)   94 health
 *
 * A card whose module inserts its own box can be adopted: NBDDash.adopt(id, order, '.rv-dash') moves that box to its place in the order
 * whenever it lands in #main. Since the 2026-11-29 join no Daily Success card needs it: review, weight, measurements, money and export
 * each call register() from their own module, and keep their old renderDash wrap only for a page where this file did not load.
 *
 * Every card element the registry places is a direct child of #main carrying data-dash-card / data-dash-order. Classic script, loaded
 * before app.js (not deferred: app.js registers its own cards and draws the Dashboard while the page is still parsing). No inline style
 * or handler; the failure note goes in through textContent.
 */
(function () {
  'use strict';
  if (window.NBDDash) return;

  const cards = new Map();   // id -> { id, order, mount, opt, seq, adopt }
  let seq = 0, observed = null, observer = null;

  const mainEl = () => document.getElementById('main');
  // The Dashboard is on screen when renderDash stamped #main with an empty page id (renderPage stamps the page's id).
  const shown = (main) => !!main && main.dataset.dsPage === '';
  const sorted = () => [...cards.values()].sort((a, b) => a.order - b.order || a.seq - b.seq);
  const note = (label, e) => { try { if (window.NBDErrLog) window.NBDErrLog.note(label, e); } catch (_) { /* the log is optional */ } };
  const labelOf = (c) => (c.opt && c.opt.label) || c.id;

  // Put el at its place among the registry's cards in #main (a no-op when it is already there, so the observer below does not loop).
  // An equal order on either side counts as in place: two cards that share a number (two adopt() ids at one order, or two boxes that
  // match one selector) used to swap places forever, each move queuing the observer again, until the tab crashed.
  function place(main, el, order) {
    const kids = [...main.children];
    const ord = (c) => (c.dataset.dashOrder == null ? null : Number(c.dataset.dashOrder));
    if (el.parentNode === main) {
      const i = kids.indexOf(el);
      const okBefore = kids.slice(0, i).every((c) => ord(c) == null || ord(c) <= order);
      const okAfter = kids.slice(i + 1).every((c) => ord(c) == null || ord(c) >= order);
      if (okBefore && okAfter) return;
    }
    const ref = kids.find((c) => c !== el && ord(c) != null && ord(c) > order) || null;
    if (ref) main.insertBefore(el, ref); else main.appendChild(el);
  }

  function tag(el, c) { el.dataset.dashCard = c.id; el.dataset.dashOrder = String(c.order); return el; }

  function failNote(c, e) {
    note(labelOf(c) + ' card', e);
    const d = document.createElement('div');
    d.className = 'dash-err';
    d.setAttribute('role', 'status');
    d.textContent = labelOf(c) + ' could not load. The rest of the Dashboard is fine; the ⋯ menu → Error log has the detail.';
    return d;
  }

  // Run one card's mount inside its own boundary. -> the element to show, or null for nothing.
  function build(c) {
    try {
      const out = c.mount();
      if (out == null || out === '' || out === false) return null;
      if (typeof out === 'string') {
        const box = document.createElement('div');
        if (c.opt && c.opt.className) box.className = c.opt.className;
        if (c.opt && c.opt.id) box.id = c.opt.id;
        box.innerHTML = out;
        return box;
      }
      if (out && out.nodeType === 1) return out;
      throw new Error('mount returned ' + typeof out);
    } catch (e) { return failNote(c, e); }
  }

  function current(main, id) { for (const el of main.children) if (el.dataset.dashCard === id) return el; return null; }

  function mountOne(main, c) {
    if (c.adopt) { adoptNow(main, c); return; }
    const old = current(main, c.id);
    const el = build(c);
    if (!el) { if (old) old.remove(); return; }
    tag(el, c);
    if (old) { main.replaceChild(el, old); place(main, el, c.order); } else place(main, el, c.order);
    if (c.opt && typeof c.opt.after === 'function') { try { c.opt.after(el); } catch (e) { note(labelOf(c) + ' card', e); } }
  }

  // An adopted card: find the module's own box among #main's children and move it to its place.
  function adoptNow(main, c) {
    for (const el of [...main.children]) {
      if (el.dataset.dashCard && el.dataset.dashCard !== c.id) continue;
      let hit = false;
      try { hit = el.matches(c.adopt); } catch (_) { hit = false; }
      if (!hit) continue;
      tag(el, c);
      place(main, el, c.order);
    }
  }

  function watch(main) {
    if (observed === main || typeof MutationObserver !== 'function') return;
    if (observer) observer.disconnect();
    observed = main;
    observer = new MutationObserver((recs, obs) => {
      if (!shown(main)) return;
      if (!recs.some((r) => r.addedNodes && r.addedNodes.length)) return;
      for (const c of cards.values()) if (c.adopt) adoptNow(main, c);
      obs.takeRecords();   // the moves just made are the registry's own: never answer them (no re-entry, whatever place() decides)
    });
    observer.observe(main, { childList: true });
  }

  /** Called by app.js's renderDash after it cleared #main: every card, in order, each in its own boundary. */
  function render(main) {
    const m = main || mainEl();
    if (!m) return;
    watch(m);
    for (const c of sorted()) mountOne(m, c);
  }

  function add(c) {
    const prev = cards.get(c.id);
    c.seq = prev ? prev.seq : ++seq;
    cards.set(c.id, c);
    const m = mainEl();
    if (shown(m)) { watch(m); mountOne(m, c); }   // registered after the Dashboard drew: show it now, in its place
  }

  /** One line per card. id: a short name; order: its place (see the list above); mount() -> HTML string | Element | '' . */
  function register(id, order, mount, opt) {
    if (!id || typeof mount !== 'function' || !Number.isFinite(Number(order))) return false;
    add({ id: String(id), order: Number(order), mount, opt: opt || {}, adopt: null });
    return true;
  }

  /** A card whose own module inserts it into #main: keep it at `order`. selector matches the module's box (e.g. '.rv-dash'). */
  function adopt(id, order, selector, opt) {
    if (!id || !selector || !Number.isFinite(Number(order))) return false;
    add({ id: String(id), order: Number(order), mount: null, opt: opt || {}, adopt: String(selector) });
    return true;
  }

  /**
   * Run fn (a redraw that may replace the card holding the focused field); if a text field with an id inside #main had focus, give it
   * back with the caret where it was. Without this a sync's settings restore, the second-window guard or a weight import redrawing the
   * Dashboard closed the phone keyboard mid-entry (the Measurements box; its old renderDash wrap did this for it before the registry).
   */
  function keepFocus(fn) {
    const a = document.activeElement, m = mainEl();
    const id = a && a.id && m && m !== a && m.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? a.id : '';
    let sel = null;
    if (id) { try { sel = [a.selectionStart, a.selectionEnd]; } catch (_) { sel = null; } }
    const r = fn();
    if (id) {
      const n = document.getElementById(id);
      if (n && n !== a && typeof n.focus === 'function') {
        try { n.focus({ preventScroll: true }); } catch (_) { n.focus(); }
        if (sel && sel[0] != null) { try { n.setSelectionRange(sel[0], sel[1]); } catch (_) { /* not a text field */ } }
      }
    }
    return r;
  }

  /** Redraw one card in place (only while the Dashboard is on screen). */
  function refresh(id) {
    const m = mainEl(), c = cards.get(String(id));
    if (!c || !shown(m)) return false;
    keepFocus(() => mountOne(m, c));
    return true;
  }

  /** The ids in Dashboard order (tests, and anyone checking where a card will go). */
  function list() { return sorted().map((c) => c.id); }
  function orderOf(id) { const c = cards.get(String(id)); return c ? c.order : null; }

  window.NBDDash = { register, adopt, refresh, render, list, orderOf, keepFocus };
})();
