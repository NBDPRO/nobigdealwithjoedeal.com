/**
 * weekstrip-ui.js — the "This week at a glance" strip (seven day circles with a workout dot under each) on the Daily Success dashboard.
 * The day page already shows it on its cover; this puts the same strip, drawn by app.js's buildWeekGlance() from the pure weekStrip()
 * in day-layout-logic.js, at the top of the dashboard. Classic script loaded after app.js and progress-charts-ui.js. No new data and
 * no inline style or handler here; tapping a day still goes through app.js's delegated switch-to action.
 */
(function () {
  'use strict';
  if (window.NBDWeekStripUI) return;

  function stripHtml() {
    if (typeof window.buildWeekGlance !== 'function') return '';
    return window.buildWeekGlance() || '';
  }

  // The Dashboard card: one line in the Dashboard registry (dash-registry.js, order 20, under the Today card). The registry mounts it on
  // every Dashboard draw, in its place and inside its own try / catch, so a strip that throws shows a note there and the cards after it
  // still draw. It used to wrap renderDash and insert itself at the top of #main (audit 2026-11-29, big upgrade 4).
  function cardHtml() {
    const html = stripHtml();
    return html ? '<div class="ws-panel"><div class="ws-h">This week at a glance</div>' + html + '</div>' : '';
  }
  const mountDash = () => (window.NBDDash ? window.NBDDash.refresh('weekstrip') : false);

  if (window.NBDDash) window.NBDDash.register('weekstrip', 20, cardHtml, { className: 'ws-dash', id: 'wsDash', label: 'Week strip' });

  window.NBDWeekStripUI = { stripHtml, cardHtml, mountDash };
})();
