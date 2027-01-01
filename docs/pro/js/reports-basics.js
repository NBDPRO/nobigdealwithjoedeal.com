/**
 * reports-basics.js — Reports → "Seven basics" and the funnel check
 * (2026-12-17). The numbers are seven-basics-logic.js; this file reads the data
 * and draws the panel into #reportsBasicsPanel (dashboard.html tpl-view-reports).
 *
 * OWNER / ADMIN ONLY (NBDNumbersData.isOwner, the gate the spend columns use):
 * CAC and gross profit are cost figures and never reach a customer surface.
 * Ships dark: the panel stays hidden until the client flag sevenBasicsReport is
 * on (feature_flags/_default or feature_flags/{uid}; unset = off).
 *
 * Data, all read only when the owner opens Reports:
 *   - leads: the live lead cache (window._leads)
 *   - payments: collected-revenue.js (NBDRevenue), money collected per lead
 *   - spend: NBDNumbersData.loadSpend (owner_numbers/lead_spend)
 *   - job costs: NBDNumbersData.loadExpenses, direct costs grouped by lead
 *   - gross profit: job-cost-audit-logic.js jobProfit (the profit scoreboard's
 *     math, PR #3494), loaded from the Expenses bundle's own entry. Without it
 *     the tile says gross profit is not available, never a number.
 *
 * Loaded lazily with the Reports view (script-loader.js `reports` bundle);
 * goTo('reports') calls render(). CSP-safe: one delegated click listener.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.NBDReportsBasics) return;

  var FLAG = 'sevenBasicsReport';
  var _days = 30;
  var _spend = null, _costsByLead = null, _state = '';   // '' | 'loading' | 'done'
  var _auditState = '';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function host() { return document.getElementById('reportsBasicsPanel'); }
  function wrap() { return document.getElementById('reportsBasicsWrap'); }
  function allowed() {
    var F = window.NBDFlags, D = window.NBDNumbersData;
    return !!(F && typeof F.enabled === 'function' && F.enabled(FLAG) && D && typeof D.isOwner === 'function' && D.isOwner());
  }

  // job-cost-audit-logic.js rides the Expenses bundle; load that same entry (same ?v=) on its own.
  function loadAudit() {
    var A = window.NBDJobCostAudit, L = window.ScriptLoader;
    if ((A && typeof A.jobProfit === 'function') || _auditState) return;
    var src = null;
    var b = L && L.bundles ? L.bundles : {};
    Object.keys(b).some(function (k) {
      return (b[k] || []).some(function (s) { if (/(^|\/)job-cost-audit-logic\.js(\?|$)/.test(String(s))) { src = s; return true; } return false; });
    });
    if (!src || typeof L.load !== 'function') { _auditState = 'done'; return; }
    _auditState = 'loading';
    Promise.resolve(L.load(src)).catch(function () { /* the tile says gross profit is not available */ })
      .then(function () { _auditState = 'done'; render(); });
  }

  function loadData() {
    if (_state) return;
    var D = window.NBDNumbersData;
    _state = 'loading';
    Promise.all([
      D.loadSpend().catch(function () { return null; }),
      D.loadExpenses().then(function (rows) {
        var by = {};
        (rows || []).forEach(function (e) {
          if (e && e.leadId && e.costType === 'direct') (by[e.leadId] = by[e.leadId] || []).push(e);
        });
        return window.NBDProduction && (rows || []).length ? window.NBDProduction.crewCosts(by) : by;   // pay still owed is a cost too
      }).catch(function () { return null; })
    ]).then(function (r) { _spend = r[0]; _costsByLead = r[1]; })
      .then(function () { _state = 'done'; render(); });
  }

  function stat(label, value, sub, cls) {
    return '<div class="wr-stat' + (cls ? ' ' + cls : '') + '"><div class="wr-stat-v">' + value + '</div>' +
      '<div class="wr-stat-l">' + esc(label) + '</div>' + (sub ? '<div class="wr-stat-s">' + sub + '</div>' : '') + '</div>';
  }
  function pct(r) { return r == null ? '—' : Math.round(r * 100) + '%'; }
  function day(ms) {
    try { return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); } catch (_) { return ''; }
  }

  /** The panel's HTML for one computed result (exported for tests). */
  function html(r, N, loading) {
    var money = function (c) { return c == null ? '—' : esc(N.fmtMoney(c)); };
    var periodBtn = function (d) {
      return '<button type="button" class="wr-btn' + (d === r.period.days ? ' wr-btn-primary' : ' wr-btn-ghost') + '" data-basics-days="' + d +
        '" aria-pressed="' + (d === r.period.days ? 'true' : 'false') + '">Last ' + d + ' days</button>';
    };
    var tr = r.tracking;
    var notTracked = tr.since == null
      ? 'Not tracked yet. Starts the first time a lead moves past Contacted.'
      : (tr.startsInPeriod ? 'Not tracked before ' + esc(day(tr.since)) + '. Counts the ' + tr.trackedLeads + ' leads from that day on.' : '');
    var apptVal = function (n) { return n == null ? '—' : String(n); };

    // Gross profit, never guessed.
    var gp = r.grossProfit, gpVal = '—', gpSub = '';
    var gpBits = [];
    if (gp.costsMissing) gpBits.push('Costs missing on ' + gp.costsMissing + (gp.costsMissing === 1 ? ' job' : ' jobs'));
    if (gp.notFinished) gpBits.push(gp.notFinished + ' not finished');
    if (gp.unpaid) gpBits.push(gp.unpaid + ' with no payment');
    if (gp.status === 'ok') { gpVal = money(gp.cents); gpSub = 'From ' + gp.counted + (gp.counted === 1 ? ' job' : ' jobs') + ' with costs logged' + (gpBits.length ? '. ' + gpBits.join(' · ') : ''); }
    else if (gp.status === 'no_complete_jobs') gpSub = gpBits.join(' · ');
    else if (gp.status === 'none') gpSub = 'No jobs won in this period';
    else if (gp.status === 'unavailable') gpSub = loading ? 'Loading…' : 'Not available yet: needs the job-cost update';
    else gpSub = loading ? 'Loading…' : (gp.status === 'payments_unknown' ? 'Payments not read yet' : 'Job costs could not be read');

    var cacSub = r.cacStatus === 'ok' ? money(r.spendCents) + ' spend ÷ ' + r.won + ' won'
      : r.cacStatus === 'no_sales' ? money(r.spendCents) + ' spend, no jobs won yet'
        : (loading ? 'Loading…' : 'No spend recorded for this period');

    var basics =
      '<div class="wr-stats">' +
        stat('Leads', String(r.leads)) +
        stat('Qualified leads', String(r.qualified), r.notQualified ? esc(r.notQualified + ' not a fit, spam, renter or out of area') : '') +
        stat('Appointments set', apptVal(r.appointmentsSet), esc(notTracked)) +
        stat('Close rate', pct(r.closeRate), esc(r.won + ' won ÷ ' + (r.won + r.lost) + ' decided')) +
        stat('CAC', money(r.cacCents), esc(cacSub)) +
        stat('Average sale', money(r.avgSaleCents), 'Booked job value (projected)' + (r.salesWithoutValue ? esc(' · ' + r.salesWithoutValue + ' won with no value') : '')) +
        stat('Gross profit', gpVal, esc(gpSub)) +
      '</div>';

    var f = r.funnel, funnel;
    if (tr.since == null) {
      funnel = '<div class="wr-dim">' + esc(notTracked) + '</div>';
    } else {
      funnel = '<div class="wr-table-wrap"><table class="wr-table"><thead><tr><th>Stage</th><th>Rate</th><th>Count</th><th></th></tr></thead><tbody>' +
        f.stages.map(function (s) {
          var weak = f.weakest === s.key;
          return '<tr><td>' + esc(s.label) + '<div class="nb-dim nb-xs">' + esc(s.help) + '</div></td>' +
            '<td class="wr-num' + (weak ? ' nb-red' : '') + '">' + pct(s.rate) + '</td>' +
            '<td class="wr-num">' + s.num + ' / ' + s.den + '</td>' +
            '<td>' + (weak ? '<span class="nb-red">Weakest stage</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (f.weakestStatus === 'not_enough_data' ? '<div class="wr-dim wr-small">Not enough leads yet to name the weakest stage (each rate needs ' + f.minDenominator + ' or more behind it).</div>' : '') +
        (notTracked ? '<div class="wr-dim wr-small">' + esc(notTracked) + '</div>' : '');
    }

    return '<div class="rn-top"><div><div class="panel-label">Owner only</div><div class="panel-title">Seven basics and the funnel</div></div>' +
        '<div class="wr-gap-actions">' + periodBtn(30) + periodBtn(90) + '</div></div>' +
      '<section class="wr-card"><h2 class="wr-h">The seven basics</h2>' + basics + '</section>' +
      '<section class="wr-card"><h2 class="wr-h">Where the funnel leaks</h2>' + funnel + '</section>' +
      '<div class="nb-foot">Leads that came in during the period (imports and door-knock prospects left out). Qualified = not marked not a fit, spam, renter, out of area or work we don\'t do. CAC counts only recorded spend. Gross profit counts only jobs with their costs logged, on money collected.</div>';
  }

  function render() {
    var el = host(), w = wrap();
    if (!el || !w) return;
    if (!allowed()) { w.hidden = true; el.innerHTML = ''; return; }
    w.hidden = false;
    var S = window.NBDSevenBasics, N = window.NBDNumbers;
    if (!S || !N) { el.innerHTML = '<div class="wr-dim">The numbers did not load. Refresh the page.</div>'; return; }
    loadData();
    loadAudit();
    var R = window.NBDRevenue, invs = R && typeof R.cached === 'function' ? R.cached() : null;
    if (R && !invs && typeof R.loadInvoices === 'function') R.loadInvoices().then(function () { if (R.cached()) render(); }, function () {});
    var coll = null;
    if (invs) {
      coll = {};
      var dollars = R.collectedByLead(invs, null, null) || {};
      Object.keys(dollars).forEach(function (id) { coll[id] = N.dollarsToCents(dollars[id]); });
    }
    var A = window.NBDJobCostAudit;
    var r = S.sevenBasics({
      leads: window._leads || [], nowMs: Date.now(), days: _days, N: N,
      collectedCentsByLead: coll,
      costsByLead: _state === 'done' ? _costsByLead : null,
      jobProfit: A && typeof A.jobProfit === 'function' ? A.jobProfit : null,
      phaseOf: function (l, c) { return A && typeof A.phaseFor === 'function' ? A.phaseFor(N.roleOf(l), c) : null; },
      spendMonths: _spend && _spend.months ? _spend.months : null
    });
    el.innerHTML = html(r, N, _state !== 'done' || _auditState === 'loading' || !invs);
  }

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-basics-days]') : null;
    if (!b || !host() || !host().contains(b)) return;
    var d = Number(b.getAttribute('data-basics-days'));
    if (d !== _days && window.NBDSevenBasics && window.NBDSevenBasics.PERIODS.indexOf(d) !== -1) { _days = d; render(); }
  });
  // Spend or costs may have changed elsewhere: read again on the next visit.
  window.addEventListener('nbd:data-refreshed', function () {
    _state = '';
    var v = document.getElementById('view-reports');
    if (v && v.classList.contains('active')) { try { render(); } catch (_) { /* next refresh */ } }
  });
  window.addEventListener('nbd:flags-loaded', function () {
    var v = document.getElementById('view-reports');
    if (v && v.classList.contains('active')) { try { render(); } catch (_) { /* next visit */ } }
  });

  window.NBDReportsBasics = { render: render, html: html, FLAG: FLAG };
})();
