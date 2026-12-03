/**
 * app-shell-ui.js - the Daily Success app shell (Joe, 2026-12-03: "make sure daily success itself has its own fully web app capable and
 * comfortable layout feel and design"; asked how, he chose a strong mix of a bottom tab bar, polish, and a wide desktop layout).
 *
 * #dsNav (index.html) is one list of five places: Dash, Today, Workout, Notebook and Jump. css/app-shell.css draws it as a bottom tab
 * bar under 1024px wide (in the thumb's reach, replacing the sideways tab row and the floating Go button) and as a sidebar from 1024px.
 * Four of the five buttons carry the data-action app.js already handles (switch-to / smart-new-page / notebook-open / qj-open), so
 * they work exactly like the tabs did. This file only:
 *   - marks where you are: aria-current="page" on Dash or Today, and on Notebook for any other page (it is filed there);
 *     body.ds-on-dash lets the wide layout put the Dashboard in two columns
 *   - opens the Workout Coach on today's page (the Jump sheet's own "workout" destination, so both do the same)
 * Redraws on 'nbd-pages-changed' (app.js renderTabs, which runs on every view change). Reads app.js's `pages` / `cur` / todayKey at
 * call time, as nav-router.js does. CSP: external classic script (defer), one delegated listener, no HTML strings.
 */
(function () {
  'use strict';
  if (window.NBDAppShell) return;

  // 'dash' | 'today' | 'page' (any other day) | '' (app.js not ready)
  function viewKind() {
    /* global pages, cur */
    if (typeof cur === 'undefined' || typeof pages === 'undefined') return '';
    if (cur === -1) return 'dash';
    const N = window.NBDNotebook;
    if (N && typeof N.tabSet === 'function' && typeof window.todayKey === 'function') {
      const active = N.tabSet(pages, cur, window.todayKey()).find((t) => t.active);
      if (active && active.kind === 'today') return 'today';
    }
    return 'page';
  }
  const NAV_OF = { dash: 'dash', today: 'today', page: 'notebook' };

  function mark() {
    const nav = document.getElementById('dsNav');
    const kind = viewKind();
    if (nav) {
      nav.querySelectorAll('[data-nav]').forEach((b) => {
        if (b.dataset.nav === NAV_OF[kind]) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
    }
    if (document.body) document.body.classList.toggle('ds-on-dash', kind === 'dash');
  }

  function openWorkout() {
    const Q = window.NBDQuickJumpUI;
    if (Q && typeof Q.openDest === 'function') { Q.openDest('workout'); return; }
    if (window.NBDCoachUI && typeof window.NBDCoachUI.open === 'function') window.NBDCoachUI.open();
  }

  document.addEventListener('click', (ev) => {
    const b = ev.target && ev.target.closest && ev.target.closest('[data-shell-action="workout"]');
    if (b) openWorkout();
  });
  window.addEventListener('nbd-pages-changed', mark);

  window.NBDAppShell = { mark, viewKind };
  mark();
})();
