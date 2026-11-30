/**
 * focus-ui.js — the Focus layout (data-ui="focus", 2026-11-29; rules: focus-logic.js). Opt-in from Appearance -> Layouts.
 *
 * app.js renderPage calls arrange() once the day page's fields are filled in. In Focus it groups the page into three blocks and
 * nothing else changes:
 *   Morning      the check-in card, a card holding the page's own non-negotiable and Top 3 fields (the same nodes, moved, so each
 *                is written in one place and saves under its usual key), a read-only line of the plan, and the Floor Score card
 *   Log the day  the Diet section, the Fitness section's Workout Coach and weigh-in cards, and a Money plan shortcut
 *   Evening      the wrap-up card
 * The column's children are put in that order in the DOM (sortWrap, again whenever a card re-mounts), so keyboard and screen-reader
 * order match the screen; css/focus.css gives the same slots as CSS order for the moment before a sort. Every other section stays
 * on the page, hidden, until "Show the full page"; a search hit inside one shows it too.
 * Classic script; delegated listeners; text goes in through textContent.
 */
(function () {
  'use strict';
  if (window.NBDFocusUI) return;
  /* global pages, cur, collectPage, openSection, scrollToEl */
  const F = () => window.NBDFocus;
  const on = () => !!F() && F().isFocus(document.documentElement.getAttribute('data-ui'));

  /**
   * THE one place Focus reads the plan (Big 3, 90-day vision, why). Since the 2026-11-29 join it reads the PLAN lane's persistent
   * goals store (nbd_ds_goals through goals-logic.js: the month's Big 3, carried from an earlier month when this one has none, the
   * vision and the why). goals-ui.js takes old page values into that store and removes the five fields from the page, so the
   * pages are read only when goals-logic.js is not loaded.
   * -> { rows: [{ id, label, text, dk, from }], any }   from: "from October" for a carried Big 3 (planBox shows it)
   */
  function readPlan(dk) {
    const G = window.NBDGoals;
    if (G && typeof G.big3For === 'function' && typeof G.normalize === 'function') {
      let raw = null;
      try { raw = JSON.parse(localStorage.getItem('nbd_ds_goals')); } catch (_) { raw = null; }
      const s = G.normalize(raw), b = G.big3For(s, G.ymOf(dk));
      const from = b.carriedFrom ? 'from ' + G.monthLabel(b.carriedFrom, true) : '';
      const rows = [];
      G.KEYS.forEach((k) => { const t = String(b.big3[k] || '').trim(); if (t) rows.push({ id: k, label: G.LABEL[k], text: t, dk, from }); });
      const vis = String((s.vision && s.vision.text) || '').trim(), why = String((s.why && s.why.text) || '').trim();
      if (vis) rows.push({ id: 'vision', label: '90-day vision', text: vis, dk, from: '' });
      if (why) rows.push({ id: 'why', label: 'Why', text: why, dk, from: '' });
      return { rows, any: rows.length > 0 };
    }
    let list = [];
    try { list = typeof pages !== 'undefined' ? pages : []; } catch (_) { list = []; }
    return F().planFromPages(list, dk);
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const heading = (cls, text) => el('h2', 'fc-h ' + cls, text);
  /** Move the row that holds field `key` (its .rln line) into `box`; false when the page has no such field. */
  function moveRow(key, box) {
    const f = document.querySelector('#main [data-k="' + key + '"]');
    const row = f && (f.closest('.rln') || f);
    if (!row) return false;
    box.appendChild(row);
    return true;
  }

  function planBox(dk) {
    const plan = readPlan(dk);
    const d = el('details', 'fc-plan');
    const s = el('summary', 'fc-plan-s', 'Your plan');
    d.appendChild(s);
    if (!plan.any) {
      d.appendChild(el('p', 'fc-plan-none', 'No Big 3, 90-day vision or why written yet.'));
    } else {
      const ul = el('ul', 'fc-plan-l');
      plan.rows.forEach((r) => {
        const li = el('li', 'fc-plan-r');
        li.appendChild(el('span', 'fc-plan-k', r.label));
        li.appendChild(el('span', 'fc-plan-t', r.text));
        if (r.from) li.appendChild(el('span', 'fc-plan-d', r.from));
        else if (r.dk !== dk) li.appendChild(el('span', 'fc-plan-d', 'from ' + F().shortDate(r.dk)));
        ul.appendChild(li);
      });
      d.appendChild(ul);
    }
    const b = el('button', 'wc-link fc-plan-edit', plan.any ? 'Edit the plan' : 'Write the plan');
    b.type = 'button'; b.dataset.fc = 'plan';
    d.appendChild(b);
    return d;
  }

  /**
   * Each child's slot in the Focus column, the same numbers as the CSS order rules in css/focus.css (keep the two tables alike).
   * The DOM is put in this order too (sortWrap), so keyboard focus, the screen-reader reading order and the heading list follow
   * what is on screen; CSS order only covers the moment between a card re-mounting and the sort.
   */
  const SLOTS = [
    ['#today-bar', 0], ['#nextup', 1], ['.qj-chips', 1], ['.bt-wrap', 1],
    ['.fc-h-am', 10], ['.ck-wrap', 11], ['.fc-am', 12], ['#day-score-wrap', 13],
    ['.fc-h-log', 20], ['.pc[data-sec="diet"]', 21], ['.pc[data-sec="fitness"]', 22], ['.fc-money', 23],
    ['.fc-h-pm', 30], ['.eod-wrap', 31], ['.fc-more', 200],
  ];
  function slotOf(n) {
    for (let i = 0; i < SLOTS.length; i++) if (n.matches(SLOTS[i][0])) return SLOTS[i][1];
    return 100;   // every other section and card: after the three blocks, in the order the page drew them
  }
  /**
   * Put the column's children in slot order, moving as few nodes as possible (the rest of a longest run already in order stays
   * put), so a card that re-mounts at its Classic place is the only thing that moves and a field being typed in keeps its focus.
   */
  function sortWrap(wrap) {
    const kids = Array.from(wrap.children);
    const rank = kids.map(slotOf);
    // longest non-decreasing run of ranks (patience sort with back-links); those nodes stay where they are
    const tails = [], prev = new Array(kids.length).fill(-1);
    for (let i = 0; i < kids.length; i++) {
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (rank[tails[mid]] <= rank[i]) lo = mid + 1; else hi = mid; }
      if (lo > 0) prev[i] = tails[lo - 1];
      tails[lo] = i;
    }
    const keep = new Set();
    for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(kids[i]);
    if (keep.size === kids.length) return false;
    kids.forEach((n, i) => {
      if (keep.has(n)) return;
      // after the last node with a slot no later than this one's, among the nodes already in place
      let after = null;
      for (const k of wrap.children) { if (k !== n && (keep.has(k)) && slotOf(k) <= rank[i]) after = k; }
      if (after) { if (after.nextSibling !== n) wrap.insertBefore(n, after.nextSibling); } else if (wrap.firstChild !== n) wrap.insertBefore(n, wrap.firstChild);
      keep.add(n);
    });
    return true;
  }
  let watcher = null;
  /** Cards that mount after renderPage (check-in, wrap-up, Next Up, chips, business tile) land at their Classic place: sort again. */
  function watch(wrap) {
    if (watcher) watcher.disconnect();
    watcher = null;
    if (typeof MutationObserver !== 'function') return;
    watcher = new MutationObserver(() => { if (wrap.isConnected && wrap.classList.contains('fc-on') && on()) sortWrap(wrap); });
    watcher.observe(wrap, { childList: true });
  }

  /**
   * Arrange the day page in `wrap` (the column renderPage built) for Focus. Returns false, touching nothing, in any other layout.
   * p = the page on screen.
   */
  function arrange(wrap, p) {
    if (!wrap || !p || !on()) return false;
    wrap.classList.add('fc-on');
    wrap.appendChild(heading('fc-h-am', 'Morning'));
    const am = el('div', 'wc-card fc-am');
    am.appendChild(el('div', 'rl', 'Today\'s non-negotiable'));
    moveRow('ms-nonneg', am);
    am.appendChild(el('div', 'rl fc-top', 'Top 3 priorities'));
    F().MORNING_KEYS.filter((k) => k !== 'ms-nonneg').forEach((k) => moveRow(k, am));
    am.appendChild(planBox(p.dk));
    wrap.appendChild(am);
    wrap.appendChild(heading('fc-h-log', 'Log the day'));
    if (window.NBDMoneyUI && typeof window.NBDMoneyUI.open === 'function') {
      const m = el('div', 'fc-money');
      const b = el('button', 'btn btn-ghost fc-money-b', '💵 Money plan');
      b.type = 'button'; b.dataset.fc = 'money';
      m.appendChild(b);
      wrap.appendChild(m);
    }
    wrap.appendChild(heading('fc-h-pm', 'Evening'));
    const more = el('div', 'fc-more');
    const t = el('button', 'btn btn-ghost fc-more-b', 'Show the full page');
    t.type = 'button'; t.dataset.fc = 'all'; t.setAttribute('aria-pressed', 'false');
    more.appendChild(t);
    wrap.appendChild(more);
    // The new nodes were appended: put each where it shows (Morning after the Today bar, Log the day before Diet, Evening before
    // the wrap-up), and keep it so when a card mounts again.
    sortWrap(wrap);
    watch(wrap);
    // The moved notes boxes were measured inside a closed section (no height): size them again where they are now.
    am.querySelectorAll('textarea.ed').forEach((ta) => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; });
    return true;
  }

  function setAll(wrap, all) {
    if (!wrap) return;
    wrap.classList.toggle('fc-all', !!all);
    const t = wrap.querySelector('[data-fc="all"]');
    if (t) { t.setAttribute('aria-pressed', all ? 'true' : 'false'); t.textContent = all ? 'Show Focus only' : 'Show the full page'; }
  }
  const focusWrap = () => document.querySelector('#main .fc-on');

  /** A field Focus hides (a search hit, a jump): show the full page so it can be reached. True when it changed anything. */
  function reveal(node) {
    const w = focusWrap();
    if (!w || !node || !w.contains(node) || w.classList.contains('fc-all')) return false;
    if (node.offsetParent !== null) return false;
    setAll(w, true);
    return true;
  }

  document.addEventListener('click', (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest('[data-fc]') : null;
    if (!b) return;
    const w = focusWrap();
    const a = b.dataset.fc;
    if (a === 'all') setAll(w, !(w && w.classList.contains('fc-all')));
    else if (a === 'money') { if (window.NBDMoneyUI && window.NBDMoneyUI.open) window.NBDMoneyUI.open(); }
    else if (a === 'plan') {
      // The plan lives in the goals store (join 2026-11-29): edit it in the Goals sheet, at this page's month.
      const GU = window.NBDGoalsUI, G = window.NBDGoals;
      if (GU && typeof GU.openEdit === 'function' && G) {
        let dk = '';
        try { dk = (pages[cur] && pages[cur].dk) || ''; } catch (_) { dk = ''; }
        GU.openEdit(G.ymOf(dk) || undefined);
        return;
      }
      setAll(w, true);
      const card = document.querySelector('#main .pc[data-sec="goals"]');
      if (card) {
        try { if (typeof openSection === 'function') openSection(card); } catch (_) { /* opens without the saved state */ }
        try { if (typeof scrollToEl === 'function') scrollToEl(card); else card.scrollIntoView(); } catch (_) { /* stays put */ }
        const first = card.querySelector('[data-k="g-fin"]');
        if (first) { try { first.focus({ preventScroll: true }); } catch (_) { /* old browser */ } }
      }
    }
  });

  const shownWrap = () => { const bar = document.getElementById('today-bar'); return bar && bar.parentNode && bar.closest('#main') ? bar.parentNode : null; };
  const shownPage = () => { try { return typeof cur === 'number' && cur >= 0 && typeof pages !== 'undefined' ? pages[cur] : null; } catch (_) { return null; } };

  // A layout switch while a day page is on screen: draw the page again when Focus is turned on or off, keeping what was typed
  // (collectPage saves the on-screen fields first). The other layouts only redraw the Today bar, which app.js already does.
  window.addEventListener('nbd-layout', () => {
    const w = shownWrap();
    if (!w || w.classList.contains('fc-on') === on()) return;
    try { if (typeof collectPage === 'function') collectPage(true); } catch (_) { /* renders from what was saved */ }
    if (typeof window.renderPage === 'function') window.renderPage();
  });

  // Goals saved (goals-ui.js, from "Edit the plan" or anywhere else) or restored from the cloud: the plan box is drawn again in
  // place, open if it was open (2026-11-30: it used to show the old text until the next page draw).
  function redrawPlan() {
    const w = shownWrap(), p = shownPage();
    const old = w && p && w.classList.contains('fc-on') ? w.querySelector('.fc-plan') : null;
    if (!old || !old.parentNode) return false;
    const box = planBox(p.dk);
    if (box.textContent === old.textContent) return false;   // nothing new (a theme came back from the cloud): focus stays where it is
    if (old.open) box.open = true;
    old.parentNode.replaceChild(box, old);
    return true;
  }
  window.addEventListener('nbd-ds-goals', redrawPlan);
  window.addEventListener('nbd-ds-settings-restored', redrawPlan);

  // The first draw of the page happens in app.js before layout-ui.js (deferred) has applied the saved layout, so a page that
  // opened in Focus is arranged here, once both have run.
  function boot() {
    const w = shownWrap(), p = shownPage();
    if (w && p && !w.classList.contains('fc-on')) arrange(w, p);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.NBDFocusUI = { arrange, reveal, readPlan, setAll, sortWrap, redrawPlan };
})();
