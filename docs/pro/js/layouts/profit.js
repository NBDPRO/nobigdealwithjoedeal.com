/**
 * layouts/profit.js — L18 Job Profit (2026-12-27, J-078). The owner's money
 * screen: which finished jobs made money, which jobs being built are drifting
 * from their estimate, and which jobs have no costs logged. The rules are in
 * profit-logic.js.
 *
 * It shows what the company pays, so:
 *   - only the company's OWNER can pick it (layout-system.js `owner: true`), and
 *     this file checks the login again before every read and every paint. Anyone
 *     else gets an empty screen and is put back on their own layout.
 *   - until the login is known nothing is read and nothing is drawn.
 *   - no figure is saved on the device, sent anywhere or written to a record.
 *     "Add a cost" opens the CRM's own expense form.
 *   - nothing a customer opens loads it. tests/layout-profit-2026-12-27.test.js.
 */
(function (W) {
  'use strict';
  if (!W || !W.document) return;
  var doc = W.document, K = W.NBDLayoutKit, E = W.LayoutEngine, L = W.NBDJobProfitLogic, R0 = W.LayoutRegistry;
  if (!K || !E || !L || !R0 || !R0.ownerOf) return;
  var esc = K.esc, FAR = 8.64e15, CAP = 12, ASK_MS = 3000;
  var rootEl = null, mo = null, timer = null, unbind = [], painted = '', sig = '', seq = 0;
  var S = {}, cur = null;
  function reset() { if (W.NBDJobStack) W.NBDJobStack.reset(); cur = null; S = { menu: false, open: '', range: 'all', all: {}, costs: null, costsBad: false, who: '', since: Date.now(), paidAsk: 0 }; painted = ''; sig = ''; seq++; }
  reset();

  function uid() { return (W._user && W._user.uid) || ''; }
  // Whose book the reads were for. The company can land on the login after the first read, and that is another book.
  function scope() { var c = W._userClaims || {}; return uid() + '|' + (c.companyId || '') + '|' + (c.role || ''); }
  function owner() { return R0.ownerOf(W._userClaims, uid()); }
  function money(c) { return (c < 0 ? '-$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString('en-US'); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function pctText(p) { return p === null ? '–' : p + '%'; }
  function toast(m, t) { if (typeof W.showToast === 'function') W.showToast(m, t || 'info'); }

  // ── data ─────────────────────────────────────────────────────────────
  // The rule-safe scope expenses.js reads with: a company admin's login reads the tenant, a solo owner their own.
  function loadCosts() {
    if (owner() !== true || !W.db || !W.getDocs || !W.query || !W.where || !W.collection) return;
    var me = uid(), who = scope(), c = W._userClaims || {}, mine = ++seq;
    var team = !!c.companyId && (c.role === 'company_admin' || c.role === 'admin');
    S.who = who;
    Promise.resolve().then(function () {
      return W.getDocs(W.query(W.collection(W.db, 'expenses'), team ? W.where('companyId', '==', c.companyId) : W.where('userId', '==', me)));
    }).then(function (snap) {
      if (!rootEl || mine !== seq || scope() !== who) return;
      var by = {};
      snap.docs.forEach(function (d) { var e = d.data(); if (e && d.id) e = Object.assign({}, e, { id: d.id }); if (e && e.leadId && e.deleted !== true) (by[e.leadId] = by[e.leadId] || []).push(e); });
      return W.NBDProduction ? W.NBDProduction.crewCosts(by) : by;   // pay still owed is a cost too
    }).then(function (by) {
      if (!by || !rootEl || mine !== seq || scope() !== who) return;
      S.costs = by; S.costsBad = false; render();
    }, function () { if (rootEl && mine === seq) { S.costs = null; S.costsBad = true; render(); } });
  }
  function loadPaid(force) {
    var R = W.NBDRevenue;
    S.paidAsk = Date.now();
    if (owner() === true && R && R.loadInvoices) Promise.resolve(R.loadInvoices(force ? { force: true } : undefined)).then(render, render);
  }
  function msOf(v) { return !v ? 0 : typeof v.toMillis === 'function' ? v.toMillis() : typeof v.seconds === 'number' ? v.seconds * 1000 : new Date(v).getTime() || 0; }
  /** Everything the rules need, or null while something is not known yet. */
  function data() {
    var R = W.NBDRevenue, N = W.NBDNumbers, invs = R && R.cached ? R.cached() : null;
    if (!invs || !N || !W.NBDJobCostAudit || !W.NBDMarginFloor || S.costs === null || S.who !== scope() || W._leadsLoaded !== true || !Array.isArray(W._estimates)) return null;
    var dollars = R.collectedByLead(invs, 0, FAR), collected = {}, last = {}, owed = {};
    Object.keys(dollars).forEach(function (k) { collected[k] = Math.round(dollars[k] * 100); });
    invs.forEach(function (inv) { if (inv && inv.leadId && R.isOwedInvoice(inv)) owed[inv.leadId] = (owed[inv.leadId] || 0) + Math.round(R.owedDollarsOf(inv) * 100); });
    invs.forEach(function (inv) { if (inv && inv.leadId && inv.deleted !== true) (R.paymentsOf(inv) || []).forEach(function (p) { var t = msOf(p.at); if (t > (last[inv.leadId] || 0)) last[inv.leadId] = t; }); });
    return { A: W.NBDJobCostAudit, MF: W.NBDMarginFloor, rows: W.NBDCustomerEstimateRows || null, settings: W.NBDMarginFloor.settingsNow(),
      leads: W._leads || [], estimates: W._estimates, costs: S.costs, collected: collected, owed: owed, lastPaid: last, roleOf: function (l) { return N.roleOf(l); }, nameOf: K.leadName };
  }
  function failed() { var R = W.NBDRevenue; return S.costsBad || (R && R.status && R.status() === 'failed'); }

  // ── one job as a stack (2026-12-29, flag jobProfitStack, off unless it is switched on): job-stack.js,
  // fetched the first time the owner opens a job with the flag on ──
  var STACK = ['css/layouts/job-stack.css?v=1', 'js/layouts/job-stack-logic.js?v=1', 'js/layouts/job-stack.js?v=1'], stackAsked = null;
  var ctx = { owner: owner, scope: scope, uid: uid, render: function () { render(); }, toast: toast, data: function () { return data(); }, rules: L };
  function stackOn() { return !!(W.NBDFlags && W.NBDFlags.enabled && W.NBDFlags.enabled('jobProfitStack') && W.ScriptLoader && W.ScriptLoader.load); }
  function openStack(id) {
    if (!stackOn() || owner() !== true) return;
    if (!W.NBDJobStack && !stackAsked) stackAsked = STACK.reduce(function (p, f) { return p.then(function () { return W.ScriptLoader.load(f); }); }, Promise.resolve());
    Promise.resolve(stackAsked).then(function () {
      stackAsked = null;
      if (rootEl && S.open === id && W.NBDJobStack) { W.NBDJobStack.open(id, ctx); render(); }
    });
  }
  function inside(r) { return stackOn() && W.NBDJobStack && cur ? W.NBDJobStack.html(r, cur) : bars(r); }

  // ── paint ────────────────────────────────────────────────────────────
  function sec(id, title, body, aside) {
    return '<div role="region" class="jp-card jp-' + id + '" aria-label="' + esc(title) + '"><h2 class="jp-h">' + esc(title) + (aside ? ' <span class="jp-aside">' + esc(aside) + '</span>' : '') + '</h2>' + body + '</div>';
  }
  function tile(id, label, val, sub, band, to) {
    return '<button type="button" class="jp-tile" data-jp="jump" data-to="' + to + '" data-jp-tile="' + id + '"' + (band ? ' data-band="' + band + '"' : '') + '><span class="jp-num">' + esc(val) + '</span><span class="jp-lbl">' + esc(label) + '</span><span class="jp-sub">' + esc(sub) + '</span></button>';
  }
  function top() {
    return '<div class="jp-top"><div><h1 class="jp-title">Job Profit</h1><p class="jp-line">Only the owner’s login can open this screen.</p></div><div class="jp-tools">' + K.syncDot() +
      '<button type="button" class="jp-btn" data-jp="menu" aria-expanded="' + S.menu + '">Menu</button></div>' +
      // no "Customize this screen": there are no cards here to hide
      (S.menu ? '<div class="jp-sheet" role="menu">' + K.menuItems('jp').replace(/<button[^>]*data-hc-open[^>]*>[^<]*<\/button>/, '') + '</div>' : '') + '</div>';
  }
  var WORD = { good: 'On target', ok: 'Under target', low: 'Low', bad: 'Very low' };
  function chip(r) {
    if (r.status === 'costs_missing') return '<span class="jp-chip" data-band="none">Missing ' + esc(r.missingText) + '</span>';
    if (r.pct === null) return '<span class="jp-chip" data-band="none">No margin yet</span>';
    return '<span class="jp-chip" data-band="' + r.band + '"><b>' + pctText(r.pct) + '</b> ' + esc(r.status === 'owed' ? 'once paid' : WORD[r.band] || '') + '</span>';
  }
  function why(r) {
    if (r.status === 'costs_missing') return money(r.collectedCents) + ' collected, ' + money(r.spentCents) + ' of costs logged';
    if (r.status === 'owed') return money(r.owedCents) + ' still owed, ' + money(r.collectedCents) + ' collected, ' + money(r.spentCents) + ' cost';
    if (r.done) return money(r.collectedCents) + ' collected, ' + money(r.spentCents) + ' cost, ' + money(Math.abs(r.profitCents)) + (r.profitCents < 0 ? ' lost' : ' kept') + (r.estimated ? ' (one cost is a guess)' : '');
    if (r.expectedCents === null) return money(r.spentCents) + ' spent so far. ' + (r.planWhy === 'changed' ? 'The estimate changed after it was signed, so its cost doesn’t fit the price.' : r.planWhy === 'no_cost' ? 'Its estimate has no full cost saved.' : 'No single estimate to compare with.');
    return (r.soldCents ? 'Sold at ' + money(r.soldCents) + ' before tax. ' : '') + money(r.spentCents) + ' spent of ' + money(r.planCents) + ' planned' + (r.over.length ? '. Over on ' + r.over.join(' and ').toLowerCase() : '');
  }
  function bars(r) {
    if (!r.groups.length) return '<p class="jp-note">Nothing is logged on this job yet.</p>';
    var most = r.groups.reduce(function (m, g) { return Math.max(m, g.planCents || 0, g.spentCents); }, 1);
    var bar = function (cls, c) { return '<svg class="jp-bar ' + cls + '" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="' + Math.max(0, Math.round(c / most * 100)) + '" height="6"/></svg>'; };
    return '<table class="jp-bars"><thead><tr><th scope="col">Cost</th><th scope="col">Planned</th><th scope="col">Spent</th></tr></thead><tbody>' + r.groups.map(function (g) {
      var over = g.planCents !== null && g.spentCents > g.planCents;
      return '<tr' + (over ? ' data-over="1"' : '') + '><th scope="row">' + esc(g.label) + bar('is-plan', g.planCents || 0) + bar('is-spent', g.spentCents) + '</th><td>' + (g.planCents === null ? '–' : money(g.planCents)) + '</td><td>' + money(g.spentCents) + (over ? '<span class="jp-over">over</span>' : '') + '</td></tr>';
    }).join('') + '</tbody></table>' +
      (!r.done && r.expectedCents !== null && r.profitCents !== null ? '<p class="jp-note">If the rest costs what the estimate planned, this job costs ' + money(r.expectedCents) + (r.profitCents < 0 ? ' and loses ' : ' and keeps ') + money(Math.abs(r.profitCents)) + '.</p>' : '');
  }
  function row(r) {
    var on = S.open === r.id;
    return '<li class="jp-row"><button type="button" class="jp-head" data-jp="job" data-id="' + esc(r.id) + '" aria-expanded="' + on + '"><span class="jp-main"><span class="jp-name">' + esc(r.name) + '</span><span class="jp-why">' + esc(why(r)) + '</span></span>' + chip(r) + '</button>' +
      (on ? '<div class="jp-more">' + inside(r) + '<div class="jp-acts"><button type="button" class="jp-btn jp-go" data-jp="cost" data-id="' + esc(r.id) + '" data-kind="' + (r.missing[0] === 'sub' ? 'subcontractor' : 'materials') + '">Add a cost</button><a class="jp-btn" href="' + esc(K.customerUrl(r.id)) + '">Open customer</a></div></div>' : '') + '</li>';
  }
  function rowsOf(id, list, none) {
    if (!list.length) return '<p class="jp-note">' + none + '</p>';
    var all = S.all[id] === true;
    return '<ul class="jp-list">' + (all ? list : list.slice(0, CAP)).map(row).join('') + '</ul>' + (list.length > CAP ? '<button type="button" class="jp-btn jp-wide" data-jp="all" data-to="' + id + '" aria-expanded="' + all + '">' + (all ? 'Show fewer' : 'Show all ' + list.length) + '</button>' : '');
  }
  function body() {
    var who = owner();
    if (who === null) return top() + '<p class="jp-empty" role="status">Checking your login…</p>';
    if (who === false) return '<p class="jp-empty" role="status">Only the owner’s login can open this screen.</p>';
    var D = cur = data();
    if (!D) {
      if (failed()) return top() + '<div class="jp-card">' + K.failNote((S.costsBad ? 'Your costs' : 'Your payments') + ' couldn’t load, so no margin is shown.', 'data-jp="reload"') + '</div>';
      return top() + '<p class="jp-empty" role="status">' + (Date.now() - S.since > K.SLOW_MS ? 'Still loading. The signal may be weak.' : 'Adding up your jobs…') + '</p>';
    }
    var rows = L.inRange(L.jobsOf(D), S.range, Date.now()), T = L.totals(rows, D), X = L.lists(rows);
    var range = '<div class="jp-range" role="group" aria-label="Finished jobs from">' + L.RANGES.map(function (r) { return '<button type="button" class="jp-btn" data-jp="range" data-to="' + r.key + '" aria-pressed="' + (S.range === r.key) + '">' + r.label + '</button>'; }).join('') + '</div>';
    return top() + '<div class="jp-tiles">' +
      tile('done', 'Margin on finished jobs', pctText(T.donePct), T.done ? money(T.doneProfitCents) + ' kept on ' + plural(T.done, 'job') : 'no finished job has all its costs', T.doneBand, 'done') +
      tile('fix', 'Finished, costs missing', String(T.fix), T.fix ? money(T.fixCents) + ' collected, not in the margin' : 'every finished job has its costs', T.fix ? 'none' : '', 'fix') +
      tile('open', 'Margin on jobs being built', pctText(T.openPct), T.open ? T.openKnown + ' of ' + plural(T.open, 'job') + ' can be worked out' : 'nothing is being built', T.openBand, 'open') +
      tile('over', 'Over the planned cost', String(T.over), T.over ? 'see jobs being built' : 'no job being built is over', T.over ? 'low' : '', 'open') + '</div>' +
      '<div class="jp-grid">' + (X.fix.length ? sec('fix', 'Finished, costs missing', '<p class="jp-note">These would look like almost pure profit, so they are left out until the cost is logged.</p>' + rowsOf('fix', X.fix, ''), String(X.fix.length)) : '') +
      sec('open', 'Being built', rowsOf('open', X.open, 'No sold job is being built right now.'), 'thinnest margin first') +
      (X.owed.length ? sec('owed', 'Finished, money still owed', '<p class="jp-note">Not in the margin on top until the rest is paid.</p>' + rowsOf('owed', X.owed, ''), String(X.owed.length)) : '') +
      sec('done', 'Finished', range + rowsOf('done', X.done, S.range === 'all' ? 'No finished job has all its costs logged yet.' : 'No finished job with all its costs in this time.'), 'thinnest margin first') + '</div>' +
      (X.unpaid.length ? '<p class="jp-foot">' + plural(X.unpaid.length, 'finished job') + ' with no payment recorded ' + (X.unpaid.length === 1 ? 'is' : 'are') + ' not shown.</p>' : '') +
      '<p class="jp-foot">Finished jobs: money collected minus the costs logged in Expenses, once the customer owes nothing. Jobs being built: the signed price before tax minus the estimate’s own cost, or what was really spent where that is more. Change orders on a job being built are not added yet. Overhead and what you paid for the lead are not taken out.</p>';
  }
  function render() {
    if (!rootEl) return;
    if (owner() === false) { leave(); return; }
    var h = '<div class="jp-wrap">' + body() + '</div>';
    if (h !== painted) {
      var a = doc.activeElement, held = a && a.id && a !== rootEl && rootEl.contains(a) ? a.id : '', on = a && rootEl.contains(a) && a.getAttribute ? a.getAttribute('data-jp') : '', id = on ? a.getAttribute('data-id') : '', to = on ? a.getAttribute('data-to') : '';
      painted = h;
      rootEl.innerHTML = h;
      var back = on && rootEl.querySelector('[data-jp="' + on + '"]' + (id ? '[data-id="' + W.CSS.escape(id) + '"]' : '') + (to ? '[data-to="' + to + '"]' : ''));
      if (!back && held) back = doc.getElementById(held);
      if (back) back.focus({ preventScroll: true });
    }
    K.setOverlay(rootEl, homeActive());
  }
  // Not the owner's login (or no longer): drop every figure, then let the engine put up their own layout.
  function leave() {
    reset(); S.who = 'none';
    rootEl.innerHTML = painted = '<div class="jp-wrap">' + body() + '</div>';
    if (E.current && E.current().id === 'profit' && E.refresh) E.refresh();
  }
  function homeActive() { var v = doc.querySelector('.view.active'); return !v || !v.id || v.id === 'view-home'; }

  // ── actions ──────────────────────────────────────────────────────────
  function addCost(id, kind) {
    var ready = W.ScriptLoader && W.ScriptLoader.loadBundle ? W.ScriptLoader.loadBundle('expenses') : Promise.resolve();
    Promise.resolve(ready).then(null, function () { /* checked below */ }).then(function () {
      if (owner() !== true) return;
      if (!W.Expenses || typeof W.Expenses.openForm !== 'function') { toast('The expense form didn’t load. Check your signal and try again.', 'error'); return; }
      W.Expenses.openForm({ leadId: id, category: kind });
    });
  }
  function jump(to) {
    var el = rootEl.querySelector('.jp-' + (/^(fix|open|done)$/.test(to) ? to : 'open'));
    if (!el) return;
    var calm = W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.setAttribute('tabindex', '-1');
    el.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  }
  function onClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-jp]') : null;
    if (!t || owner() !== true) return;
    ev.preventDefault();
    var a = t.getAttribute('data-jp'), to = t.getAttribute('data-to'), id = t.getAttribute('data-id') || '';
    if (a === 'menu') { S.menu = !S.menu; render(); }
    else if (a === 'goto') { S.menu = false; if (typeof W.goTo === 'function') W.goTo(to); setTimeout(render, 80); }
    else if (a === 'job') { S.open = S.open === id ? '' : id; if (S.open) openStack(id); render(); }
    else if (a === 'all') { S.all[to] = !S.all[to]; render(); }
    else if (a === 'range') { S.range = to; render(); }
    else if (a === 'jump') jump(to);
    else if (a === 'cost') addCost(id, t.getAttribute('data-kind'));
    else if (a === 'stack') { if (stackOn() && W.NBDJobStack) W.NBDJobStack.act(t); }
    else if (a === 'reload') { S.since = Date.now(); S.costsBad = false; loadCosts(); loadPaid(true); toast('Trying again', 'info'); render(); }
  }
  function onKey(ev) { if (ev.key === 'Escape' && S.menu && rootEl && !rootEl.hidden) { S.menu = false; render(); var b = rootEl.querySelector('[data-jp="menu"]'); if (b) b.focus(); } }
  // The login, the customers and the payments can all land late, or change under an open screen.
  function tick() {
    if (!rootEl) return;
    var who = owner(), R = W.NBDRevenue;
    if (who === true && S.who !== scope()) { S.costs = null; loadCosts(); loadPaid(); }
    // An ask can come back with nothing held (a cold connection, or the company landing mid-read): ask again.
    else if (who === true && R && R.cached && !R.cached() && !failed() && Date.now() - S.paidAsk >= ASK_MS) loadPaid();
    var f = [who, uid(), W._leadsLoaded === true, (W._leads || []).length, (W._estimates || []).length, W._estimates ? 1 : 0, !!(R && R.cached && R.cached()), failed(), Date.now() - S.since > K.SLOW_MS].join('|');
    if (f !== sig) { sig = f; render(); }
  }

  function mount() {
    if (rootEl) return;
    reset();
    rootEl = doc.createElement('div');
    rootEl.id = 'nbdProfitRoot';
    rootEl.className = 'jp-root';
    doc.body.appendChild(rootEl);
    rootEl.addEventListener('click', onClick);
    doc.addEventListener('keydown', onKey);
    var again = function () { loadCosts(); }, paint = function () { render(); };
    var EV = ['nbd:invoices-loaded', 'nbd:invoices-settled', 'nbd:data-refreshed'];
    EV.forEach(function (n) { W.addEventListener(n, paint); });
    W.addEventListener('nbd:expenses-changed', again); W.addEventListener('nbd:crew-pay-saved', again);
    unbind = [function () { doc.removeEventListener('keydown', onKey); EV.forEach(function (n) { W.removeEventListener(n, paint); }); W.removeEventListener('nbd:expenses-changed', again); W.removeEventListener('nbd:crew-pay-saved', again); }];
    try {
      var wait = null;
      mo = new MutationObserver(function () { if (wait) return; wait = setTimeout(function () { wait = null; if (rootEl) K.setOverlay(rootEl, homeActive()); }, 60); });
      mo.observe(doc.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
    } catch (e) { /* the overlay follows on the next paint */ }
    render();
    if (rootEl) tick();
    timer = setInterval(tick, 1000);
  }
  function unmount() {
    if (timer) clearInterval(timer);
    timer = null;
    unbind.forEach(function (f) { f(); });
    unbind = [];
    if (mo) { mo.disconnect(); mo = null; }
    if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    rootEl = null;
    K.clearOverlay();
    reset();
  }

  E.implement('profit', { mount: mount, unmount: unmount });
})(typeof window !== 'undefined' ? window : null);
