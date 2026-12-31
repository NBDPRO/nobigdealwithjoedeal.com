/**
 * reports-page.js: one Reports page with tabs (2026-12-29, flag reportsPage, off).
 *
 * Reports had grown to a long page plus reports kept on Money, Expenses, Photos and Home. With the flag on, the same
 * Reports view gets a tab bar. It WORKS OUT NO NUMBER: a panel that is already on the page is shown under its tab and
 * keeps drawing itself, and a report that lives on another screen gets a card that opens that screen. So a figure here
 * is the same element, or the same screen, as before.
 *
 * Who sees what is not decided here either. A panel keeps its own switch and login check (Seven basics hides itself).
 * A card shows only when that report's own switch is on for this login and its own role rule passes; the screen it
 * opens checks again.
 *
 * Loaded by dark-features.js when the flag is on; flag off = nothing is fetched and the page is as it was.
 * window.NBDReportsPage.
 */
(function (w) {
  'use strict';
  if (!w || !w.document || w.NBDReportsPage) return;
  var FLAG = 'reportsPage', STORE = 'nbd_reports_tab_v1', doc = w.document;
  var VIEW_FILES = ['js/report-views-logic.js?v=1', 'js/report-views.js?v=1'];
  var TABS = [['money', 'Money'], ['sales', 'Sales'], ['production', 'Production'], ['claims', 'Claims'], ['photo', 'Photo and rep reports'], ['views', 'My views']];
  // Where each panel already on the page belongs, by the id inside it. One that is not listed stays under Sales.
  var PANELS = { reportsTrendsPanel: 'money', reportsBasicsWrap: 'money', reportsDashboardPanel: 'sales', reportsNumbersPanel: 'sales', leadSourceROIPanel: 'sales',
    forecastPanel: 'sales', claimOutcomesPanel: 'claims', claimCheckpointPanel: 'claims', reportGeneratorContainer: 'photo', myReportsList: 'photo' };

  function flag(n) { var F = w.NBDFlags; return !!(F && typeof F.enabled === 'function' && F.enabled(n)); }
  function claims() { return w._userClaims || {}; }
  function uid() { return (w._user && w._user.uid) || ''; }
  function role(list) { return !!uid() && list.indexOf(claims().role || '') !== -1; }
  function owner() { var R = w.LayoutRegistry; return !!(R && R.ownerOf && R.ownerOf(claims(), uid()) === true); }
  function solo() { return !claims().companyId || claims().companyId === uid(); }
  var go = function (view) { return function () { if (typeof w.goTo === 'function') w.goTo(view); }; };
  function sorry() { if (typeof w.showToast === 'function') w.showToast('That did not load. Check your connection and press it again.', 'error'); }

  // Reports that live on their own screen. `can` repeats that screen's own switch and role rule.
  var CARDS = [
    { tab: 'money', id: 'money', title: 'Money', text: 'Collected, spent, who still owes and what each month kept.', open: go('money') },
    { tab: 'money', id: 'profit', title: 'Job Profit', text: 'What each job kept, and jobs with costs missing. Owner only. Opens on Home for now.', can: owner,
      open: function () { if (!w.LayoutEngine) return sorry(); w.LayoutEngine.apply('profit', { source: 'reports' }).then(go('home'), sorry); } },
    { tab: 'money', id: 'close', title: 'Month close', text: 'Close one month at a time. It is on the Expenses page.', can: function () { return flag('monthClose') && (role(['admin', 'company_admin']) || (role(['']) && solo())); }, open: go('expenses') },
    { tab: 'money', id: 'yearend', title: 'Year-end package for your CPA', text: 'One spreadsheet for the year.', can: function () { return flag('cpaYearEndPackage') && (solo() || role(['company_admin'])); },
      open: function () { w.ScriptLoader.loadBundle('money').then(function () { w.MoneyDashboard.openYearEnd(); }).catch(sorry); } },
    { tab: 'sales', id: 'week', title: 'Sunday review', text: 'The week just past, and what to fix next.', open: go('weekreview') },
    { tab: 'sales', id: 'board', title: 'Leaderboard', text: 'Doors, appointments, estimates and deals by person.', open: go('board') },
    { tab: 'production', id: 'schedule', title: 'Schedule', text: 'Jobs on the calendar and jobs waiting for a date.', open: go('schedule') },
    { tab: 'production', id: 'subs', title: 'Sub paperwork', text: 'W-9s, insurance dates and what each sub was paid. It is on the Expenses page.', can: function () { return flag('subPaperwork') && role(['', 'admin', 'company_admin', 'manager', 'viewer']); }, open: go('expenses') },
    { tab: 'production', id: 'costs', title: 'Job costs to check', text: 'Finished jobs with a cost missing. It is on the Expenses page.', can: function () { return flag('jobCostAuditor') && role(['', 'admin', 'company_admin', 'manager']); }, open: go('expenses') },
    { tab: 'claims', id: 'storm', title: 'Storm Watch', text: 'Hail and wind reports by date and place.', open: go('storm') },
    { tab: 'photo', id: 'photos', title: 'Photos', text: 'Pick a job\u2019s photos and make its photo report.', open: go('photos') }
  ];

  var tab = 'money', seen = null, scroller = null;
  try { var kept = w.localStorage.getItem(STORE); if (TABS.some(function (t) { return t[0] === kept; })) tab = kept; } catch (_) { /* first tab */ }

  function tabOf(el) {
    if (PANELS[el.id]) return PANELS[el.id];
    var hit = Object.keys(PANELS).filter(function (id) { return el.querySelector('#' + id); })[0];
    return hit ? PANELS[hit] : 'sales';
  }
  function cardsHtml() {
    var list = CARDS.filter(function (c) { return c.tab === tab && (!c.can || c.can()); });
    return list.length ? '<div class="rp-cards">' + list.map(function (c) {
      return '<button type="button" class="rp-card" data-rp-card="' + c.id + '"><b>' + c.title + '</b><span>' + c.text + '</span></button>';
    }).join('') + '</div>' : '';
  }
  /** Put the bar in and show the panels of the open tab. Safe to run again at any time. */
  function render() {
    var el = doc.getElementById('reportsViewScroll');
    if (!el || !flag(FLAG)) return;
    var bar = doc.getElementById('rpBar');
    if (!bar) {
      bar = doc.createElement('div');
      bar.id = 'rpBar';
      bar.innerHTML = '<nav class="stab-bar rp-tabs" aria-label="Reports">' + TABS.map(function (t) { return '<button type="button" class="stab-btn" data-rp-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</nav><div id="rpCards"></div>';
      var hdr = el.querySelector('.page-hdr');
      el.insertBefore(bar, hdr ? hdr.nextSibling : el.firstChild);
      var views = doc.createElement('div');
      views.id = 'rpViews';
      el.appendChild(views);
    }
    bar.querySelectorAll('[data-rp-tab]').forEach(function (b) {
      var on = b.getAttribute('data-rp-tab') === tab;
      b.classList.toggle('stab-active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    var cards = doc.getElementById('rpCards'), html = cardsHtml();
    if (cards.innerHTML !== html) cards.innerHTML = html;
    Array.prototype.forEach.call(el.children, function (c) {
      if (c === bar || c.classList.contains('page-hdr')) return;
      c.classList.toggle('rp-off', c.id === 'rpViews' ? tab !== 'views' : tabOf(c) !== tab);
    });
    if (tab === 'views') openViews();
    watch(el);
  }
  var viewsFor = '';
  function openViews() {
    var el = doc.getElementById('rpViews'), key = uid() + '|' + (claims().companyId || '') + '|' + (claims().role || '');
    if (!el || !uid() || (viewsFor === key && el.firstChild)) return;
    viewsFor = key;
    if (!w.NBDReportViews) el.innerHTML = '<p class="wr-dim" role="status">Loading…</p>';
    VIEW_FILES.reduce(function (p, f) { return p.then(function () { return w.ScriptLoader.load(f); }); }, Promise.resolve()).then(function () { w.NBDReportViews.mount(el); })
      .catch(function () { viewsFor = ''; el.innerHTML = '<p role="alert">My views did not load. Check your connection and press the tab again.</p>'; });
  }
  function show(next) {
    tab = next;
    try { w.localStorage.setItem(STORE, tab); } catch (_) { /* this visit only */ }
    render();
  }
  // Switched off while the page is open: back to the one long page.
  function clear() {
    ['rpBar', 'rpViews'].forEach(function (id) { var x = doc.getElementById(id); if (x) x.remove(); });
    doc.querySelectorAll('#reportsViewScroll .rp-off').forEach(function (x) { x.classList.remove('rp-off'); });
    viewsFor = '';
  }

  // The view's markup goes in the first time Reports opens, and the claims panel later still: follow both.
  function watch(el) {
    if (!w.MutationObserver || scroller === el) return;
    scroller = el;
    new w.MutationObserver(function (list) {
      if (list.some(function (m) { return Array.prototype.some.call(m.addedNodes, function (n) { return n.nodeType === 1 && n.id !== 'rpBar' && n.id !== 'rpViews'; }); })) render();
    }).observe(el, { childList: true });
  }
  function start() {
    if (!flag(FLAG)) { clear(); return; }
    var view = doc.getElementById('view-reports');
    if (view && !seen && w.MutationObserver) { seen = new w.MutationObserver(render); seen.observe(view, { childList: true }); }
    render();
  }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t || !doc.getElementById('rpBar')) return;
    var b = t.closest('[data-rp-tab]'), c = t.closest('[data-rp-card]');
    if (b) show(b.getAttribute('data-rp-tab'));
    else if (c) { var hit = CARDS.filter(function (x) { return x.id === c.getAttribute('data-rp-card'); })[0]; if (hit && (!hit.can || hit.can())) hit.open(); }
    else if (t.closest('#btnOpenReportGenerator')) show('photo');   // it draws its form under this tab
  });
  w.addEventListener('nbd:flags-loaded', start);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true }); else start();

  w.NBDReportsPage = { FLAG: FLAG, TABS: TABS, PANELS: PANELS, CARDS: CARDS, render: render, show: show };
})(typeof window !== 'undefined' ? window : null);
