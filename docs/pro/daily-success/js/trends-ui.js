/**
 * trends-ui.js — the "How I felt" card on the program Dashboard (Daily Success, 2026-11-29). Rules: trends-logic.js.
 *
 * One row per rating that is already stored (Overall / Energy / Focus from the day page; body feel from the evening wrap-up; sleep,
 * soreness and energy from the morning check-in): a small line for the last 30 or 90 days, the average, and how it moved against
 * the days before. Under the rows, up to three plain comparisons worked out from the same days, or "not enough data yet".
 *
 * Nothing new is stored except which range was picked (this device only). The ratings are read through the modules that own them:
 * the day pages from app.js, the wrap-ups from NBDEodUI.load() and the check-ins from NBDCheckinUI.load(). The charts are inline SVG
 * drawn by trends-logic.js and coloured in css/trends.css from the theme's own variables. Classic deferred script; delegated
 * listener; every value that reaches innerHTML is a number, a constant or escaped; no inline style or handler.
 */
(function () {
  'use strict';
  if (window.NBDTrendsUI) return;
  /* global pages, getFloors */
  const T = () => window.NBDTrends;
  const RANGE_KEY = 'nbd_ds_trends_range';   // '30' | '90', this device only
  const RANGES = [30, 90];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : '');
  const allPages = () => { try { return typeof pages !== 'undefined' && Array.isArray(pages) ? pages : []; } catch (_) { return []; } };
  const floors = () => { try { return typeof getFloors === 'function' ? getFloors() : []; } catch (_) { return []; } };
  const shortDay = (dk) => { const p = String(dk || '').split('-').map(Number); return p.length === 3 && MONTHS[p[1] - 1] ? MONTHS[p[1] - 1] + ' ' + p[2] : ''; };

  // The owners hand their stores over; a missing module is an empty store, and the day ratings still chart.
  function eodMap() {
    try {
      const map = window.NBDEodUI && window.NBDEodUI.load ? window.NBDEodUI.load() : {};
      const E = window.NBDEod, out = {};
      Object.keys(map || {}).forEach((dk) => { if (!E || E.isAnswered(map[dk])) out[dk] = map[dk]; });
      return out;
    } catch (_) { return {}; }
  }
  function checkinMap() { try { return window.NBDCheckinUI && window.NBDCheckinUI.load ? window.NBDCheckinUI.load() || {} : {}; } catch (_) { return {}; } }

  function range() {
    let v = 30;
    try { v = Number(localStorage.getItem(RANGE_KEY)); } catch (_) { /* the default range */ }
    return RANGES.indexOf(v) >= 0 ? v : 30;
  }

  // What a 1 to 3 rating is called by the card that asks for it ("Good", "Fresh", "Strong").
  function word(id, v) {
    try {
      if (id === 'body') return (window.NBDEod && window.NBDEod.BODY[v]) || '';
      const key = { sleep: 'sleep', sore: 'sore', amEnergy: 'energy' }[id];
      const row = key && window.NBDCheckin ? window.NBDCheckin.ROWS.find((r) => r.k === key) : null;
      return row ? row.opts[v - 1] || '' : '';
    } catch (_) { return ''; }
  }
  const arrow = (d) => (d > 0 ? '▲' : d < 0 ? '▼' : '±');

  function rowHtml(m, sum) {
    const of = m.hi === 10 ? 10 : 3;
    let plot, avg;
    if (m.enough) {
      const w = m.latest ? word(m.id, m.latest.v) : '';
      const label = m.label + ', last ' + sum.days + ' days: ' + m.n + ' rated days, average ' + m.avg.toFixed(1) + ' of ' + of + ', lowest ' + m.min + ', highest ' + m.max +
        ', latest ' + m.latest.v + (w ? ' (' + w + ')' : '') + ' on ' + shortDay(m.latest.dk) +
        (m.delta != null ? ', ' + (m.delta === 0 ? 'level with' : (m.delta > 0 ? 'up ' : 'down ') + Math.abs(m.delta).toFixed(1) + ' on') + ' the ' + sum.days + ' days before' : '');
      plot = T().sparkline(m, sum.from, sum.to, { label });
      avg = '<b>' + esc(m.avg.toFixed(1)) + '</b><small>' + (m.delta != null ? arrow(m.delta) + ' ' + esc(Math.abs(m.delta).toFixed(1)) : 'of ' + of) + '</small>';
    } else {
      plot = '<span class="tr-need">Not enough data yet · ' + m.n + ' of ' + T().MIN_POINTS + ' days</span>';
      avg = '<b class="tr-dash-mark" aria-hidden="true">–</b>';
    }
    return '<div class="tr-row" data-tr-metric="' + esc(m.id) + '"><div class="tr-name"><b>' + esc(m.label) + '</b><small>' + m.n + (m.n === 1 ? ' day' : ' days') + '</small></div>' +
      '<div class="tr-plot">' + plot + '</div><div class="tr-avg">' + avg + '</div></div>';
  }

  function cardHtml() {
    if (!T()) return '';
    const days = range(), tk = today();
    const src = { pages: allPages(), eod: eodMap(), checkin: checkinMap() };
    const sum = T().summary(src, tk, days);
    const seg = '<div class="tr-seg" role="group" aria-label="How far back">' + RANGES.map((n) =>
      '<button type="button" class="tr-seg-b' + (n === days ? ' on' : '') + '" data-tr-range="' + n + '" aria-pressed="' + (n === days ? 'true' : 'false') + '">' + n + ' days</button>').join('') + '</div>';
    const head = '<div class="tr-head"><div class="wc-card-h">🌡️ How I felt</div>' + seg + '</div>';
    if (!sum.any) {
      return '<div class="wc-card tr-card" id="trCard">' + head + '<div class="tr-none">Not enough data yet: nothing was rated in the last ' + days + ' days. ' +
        'Fill in Overall, Energy and Focus on a day page, do the morning check-in or the evening wrap-up, and each one gets a line here.</div></div>';
    }
    const group = (g) => sum.metrics.filter((m) => m.group === g).map((m) => rowHtml(m, sum)).join('');
    // A floor about sleep is left out of the floors comparison: a rough night misses that one by definition, so counting it would
    // only say that rough sleep is rough sleep. The test for "a sleep floor" is the one the floor-tick prompt already uses.
    const FT = window.NBDFloorTick;
    const sleepRe = (FT && FT.RULES && FT.RULES.sleep && FT.RULES.sleep.re) || /sleep/i;
    const allFloors = floors(), fl = allFloors.filter((f) => !sleepRe.test(String((f && f.label) || ''))), R = window.NBDReview;
    const byDay = fl.length && R ? R.metByDay(src.pages, fl) : null;
    const floorDay = byDay ? (dk) => R.dayStatus(byDay, fl, dk) === 'met' : () => null;
    let obs = [];
    try { obs = T().observations(src, tk, days, { floorDay, sleepFloorOut: fl.length < allFloors.length }); } catch (_) { obs = []; }
    const obsHtml = obs.length
      ? '<ul class="tr-obs">' + obs.map((x) => '<li>' + esc(x.text) + '</li>').join('') + '</ul>'
      : '<div class="tr-none">Not enough data yet for comparisons. They start once each side has at least ' + T().MIN_GROUP + ' days, for example ' + T().MIN_GROUP + ' good-sleep and ' + T().MIN_GROUP + ' rough-sleep mornings.</div>';
    const anyDelta = sum.metrics.some((m) => m.delta != null);
    // The check-in keeps its last KEEP mornings and the wrap-up its last KEEP_DAYS nights, so a longer view can only show that much.
    const keepC = window.NBDCheckin && window.NBDCheckin.KEEP, keepE = window.NBDEod && window.NBDEod.KEEP_DAYS;
    const kept = [keepC > 0 && keepC < days ? 'Morning check-ins are kept for ' + keepC + ' days' : '', keepE > 0 && keepE < days ? 'wrap-ups for ' + keepE : ''].filter(Boolean).join(' and ');
    return '<div class="wc-card tr-card' + (days > 30 ? ' tr-r90' : '') + '" id="trCard">' + head +
      '<div class="tr-sub">' + esc(shortDay(sum.from)) + ' to ' + esc(shortDay(sum.to)) + '. The line is the 7-day average, the dots are each day. Higher is better on every row.</div>' +
      '<div class="tr-group">Day ratings <small>1 to 10</small></div>' + group('day') +
      '<div class="tr-group">Body and readiness <small>1 to 3</small></div>' + group('body') +
      '<div class="tr-axis" aria-hidden="true"><span></span><span class="tr-axis-in"><span>' + esc(shortDay(sum.from)) + '</span><span>Today</span></span><span></span></div>' +
      '<div class="tr-group">What the numbers say</div>' + obsHtml +
      ((anyDelta || kept) ? '<div class="tr-note">' + (anyDelta ? '▲ ▼ is the average against the ' + days + ' days before. ' : '') + (kept ? esc(kept) + ', so those rows can be shorter than ' + days + ' days.' : '') + '</div>' : '') +
      '</div>';
  }

  function refresh() { const el = document.getElementById('trCard'); if (el) el.outerHTML = cardHtml(); }

  // The ONE mount function: it puts the card on a freshly drawn Dashboard and does nothing anywhere else. It never wraps or re-runs
  // renderDash (a Dashboard card registry can call it as is).
  function mountDash() {
    if (window.NBDDash) { window.NBDDash.refresh('trends'); return; }   // the registry draws it in its place
    const main = document.getElementById('main');
    if (!main || !T() || document.getElementById('fit-pb') || document.getElementById('trCard') || !main.querySelector(':scope > .dw')) return;
    const box = document.createElement('div');
    box.className = 'tr-dash';
    box.innerHTML = cardHtml();
    let after = null;
    ['.pg-dash', '.st-dash', '.ex-dash', '.mn-dash', '.rv-dash'].some((sel) => { after = main.querySelector(':scope > ' + sel); return !!after; });
    main.insertBefore(box, after ? after.nextSibling : main.firstChild);
  }

  document.addEventListener('click', (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest('[data-tr-range]') : null;
    if (!b) return;
    const n = Number(b.dataset.trRange);
    if (RANGES.indexOf(n) < 0) return;
    try { localStorage.setItem(RANGE_KEY, String(n)); } catch (_) { /* the choice just is not remembered */ }
    refresh();
    const again = document.querySelector('[data-tr-range="' + n + '"]');
    if (again && typeof again.focus === 'function') again.focus({ preventScroll: true });
  });

  function boot() {
    if (!T()) return;
    // The registry's mount (order 71, after the Progress cards). The observer below is only for a page where dash-registry.js did not load.
    if (window.NBDDash) { window.NBDDash.register('trends', 71, () => cardHtml(), { className: 'tr-dash', label: 'How I felt' }); return; }
    const main = document.getElementById('main');
    // A Dashboard is drawn by replacing #main's children: watch for that and mount, instead of patching the function that draws it.
    if (main && typeof MutationObserver === 'function') new MutationObserver(() => { try { mountDash(); } catch (_) { /* the Dashboard renders without it */ } }).observe(main, { childList: true });
    try { mountDash(); } catch (_) { /* the Dashboard renders without it */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.NBDTrendsUI = { cardHtml, refresh, mountDash };
})();
