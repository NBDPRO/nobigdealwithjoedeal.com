/**
 * NBD Pro — Analytics KPI Engine
 * Computes real-time business metrics from Firestore data.
 *
 * 1. renderKPIRow()  — compact KPI row on the Home dashboard view
 * 2. AnalyticsKPI.init() / .render(containerId) — full Analytics dashboard
 *
 * Data sources (all user-scoped):
 *   leads, estimates, photos, invoices, knocks, tasks
 *
 * Exposes: window.renderKPIRow(), window.computeKPIs(), window.AnalyticsKPI
 */

(function () {
  'use strict';

  // Defense-in-depth HTML escaper — this module builds DOM via string
  // concatenation into innerHTML and renders lead.source (which can be
  // public-sourced via public lead forms), so unescaped values are a
  // stored-XSS vector against the rep viewing the dashboard.
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c];
    });
  }

  // ── Stage classifications ──
  // 2026-09-15: added 'collections' (Collections lane), then 'warranty_claim'
  // (Warranty Claim lane, same day) — this is only the fallback for a lead
  // with no _stageRole stamped yet, per the comment below, so it still needs
  // to stay current.
  const WON_STAGES = [
    'closed', 'install_complete', 'final_photos',
    'final_payment', 'deductible_collected', 'invoiced', 'collections', 'warranty_claim', 'Complete'
  ];
  const LOST_STAGES = ['lost', 'Lost'];

  // Role-aware classification (freeform-pipeline foundation): prefer the
  // denormalized _stageRole stamped at load (custom-stage-safe), and fall back
  // to the legacy key lists for any un-stamped lead. WON_STAGES/LOST_STAGES
  // above are the fallback set (identical behaviour for built-in stages).
  function _isWon(l)     { return l && l._stageRole ? l._stageRole === 'won'  : WON_STAGES.includes((l && (l._stageKey || l.stage)) || ''); }
  function _isLost(l)    { return l && l._stageRole ? l._stageRole === 'lost' : LOST_STAGES.includes((l && (l._stageKey || l.stage)) || ''); }
  // Metrics audit F8: 'job' role = in production — the deal is won and the
  // crew is working. That money belongs with closed revenue (crm-pipeline
  // already counts it there), NOT in "Active Pipeline". Same role resolution
  // as crm-pipeline's overdue-followup fix (#12).
  function _isJob(l) {
    var r = l && (l._stageRole
      || (typeof window.stageRole === 'function' ? window.stageRole(l._stageKey || l.stage) : ''));
    return r === 'job';
  }
  // Closed-won (booked) = THE sale test (numbers-logic.js isSale): won, in
  // production, or Contract Signed — Jo 2026-10-06: a signed contract is
  // booked, not open pipeline, same as the kanban header. Without the numbers
  // module (a failed script load) the same rule is applied by hand.
  function _isClosedWon(l) {
    var N = window.NBDNumbers;
    if (N && typeof N.isSale === 'function') return N.isSale(l);
    if (_isLost(l)) return false;
    return _isWon(l) || _isJob(l) || ((l && (l._stageKey || l.stage)) || '') === 'contract_signed';
  }
  // The close date: closedAt (stamped at signing), else the stage start.
  function _closedAtDate(l) {
    var N = window.NBDNumbers;
    var ms = N && typeof N.saleDateMs === 'function' ? N.saleDateMs(l) : 0;
    return ms ? new Date(ms) : toJSDate(l.stageStartedAt || l.updatedAt);
  }

  // THE close rate (2026-10-04): numbers-logic.js closeRate — won ÷ (won +
  // lost), where won is the sale test (won, in production, or Contract Signed,
  // Jo 2026-09-15). The KPI card, the Analytics view, the Win Rate widget,
  // Reports and the lead-source table all read this one function. No numbers
  // module (a failed script load) → no rate ("—"), never a home-made one.
  function _closeRate(recs) {
    var N = window.NBDNumbers;
    if (N && typeof N.closeRate === 'function') return N.closeRate(recs);
    return { won: 0, lost: 0, decided: 0, rate: null };
  }
  function _ratePct(cr) { return cr && cr.rate != null ? Math.round(cr.rate * 100) : null; }

  // ── Date helpers ──
  function toJSDate(v) {
    if (!v) return null;
    if (v.toDate) return v.toDate();
    if (v.seconds) return new Date(v.seconds * 1000);
    if (typeof v === 'string' || typeof v === 'number') return new Date(v);
    if (v instanceof Date) return v;
    return null;
  }

  function monthKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function monthLabel(key) {
    const [y, m] = key.split('-');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return months[parseInt(m, 10) - 1] + ' ' + y;
  }

  function formatCurrency(n) {
    if (n >= 1000000) return '$' + (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return '$' + (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'K';
    return '$' + Math.round(n).toLocaleString();
  }

  function formatNum(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'K';
    return Math.round(n).toLocaleString();
  }

  function pct(num, den) {
    return den > 0 ? Math.round((num / den) * 100) : 0;
  }

  // One amount in whole cents (a payment of 10.005 is 1001).
  function centsOf(n) { return Math.round((parseFloat(n) || 0) * 100); }
  // One record's exact amount for the tap-through lists: $1,234.50, and a credit reads -$50.
  function moneyExact(n) {
    var c = Math.round((Number(n) || 0) * 100), neg = c < 0;
    c = Math.abs(c);
    var s = '$' + Math.floor(c / 100).toLocaleString('en-US') + (c % 100 ? '.' + String(c % 100).padStart(2, '0') : '');
    return neg ? '-' + s : s;
  }

  // ── Costs: the Expenses screen's rules (decision D3, 2026-12-10) ──
  // Signed cents of one ledger row WITH sales tax (ExpenseConfig.signedCents: a
  // credit subtracts, tax follows the sign), and the supplier name normalised
  // so "ABC Supply" and "ABC Supply, LLC" are one supplier
  // (ExpenseConfig.normVendor). Inlined like money-dashboard.js, so this lazy
  // file needs no second bundle; tests/analytics-drilldown-2026-12-09.test.js
  // feeds one ledger to expenses.js and to this file and compares.
  function expenseCents(e) {
    var v = (parseInt(e.amountCents, 10) || 0) + (parseInt(e.taxCents, 10) || 0);
    return e.entryType === 'credit' ? -v : v;
  }
  function normVendor(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[.,#&]/g, ' ')
      .replace(/\b(inc|llc|l\.l\.c|co|corp|company|ltd)\b/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // ── Invoice cash-collected helpers (cash basis) ──
  // Mirror money-dashboard.js so #/analytics agrees with the #/money Collected
  // card. Prefer inv.payments[] (one entry per credit with its own date) so a
  // deposit in May and a balance payoff in July land in different months.
  // Legacy docs without the array fall back to a single lump of
  // total−balanceDue dated by lastPaymentAt||paidAt.
  // What a Connect refund moved back into balanceDue (connect-refund-logic.js),
  // added back to total - balanceDue so the refund comes off once, via refunds[].
  // refundReopenedTotal is client-writable, so it is capped at the server-tagged
  // (reopens:true) refunds[] that returned money; #3064 freezes refunds[] for
  // browsers. Same helper in all six revenue readers.
  function reopenedOf(inv) {
    var list = Array.isArray(inv.refunds) ? inv.refunds : [], cap = 0;
    for (var i = 0; i < list.length; i++) {
      var r = list[i] || {}, a = parseFloat(r.amount);
      if (r.reopens === true && a > 0 && r.status !== 'failed' && r.status !== 'canceled') cap += Math.round(a * 100);
    }
    var v = Math.round((parseFloat(inv.refundReopenedTotal) || 0) * 100);
    return Math.min(Math.max(0, v), cap) / 100;
  }
  function collectedDollarsOf(inv) {
    var total = parseFloat(inv.total) || 0;
    var bal = (inv.balanceDue != null) ? (parseFloat(inv.balanceDue) || 0) : 0;
    return Math.round(Math.max(0, total - bal + reopenedOf(inv)) * 100) / 100;
  }

  // nbd:owed-rule:start — ONE "is this invoice still owed?" rule, kept
  // byte-identical in collected-revenue.js, money-dashboard.js,
  // analytics-kpi.js and invoice-pipeline.js
  // (tests/invoice-owed-rule-2026-10-03.test.js). A voided Stripe mirror is
  // written { status:'void', balanceDue:0 }; drafts were never sent. Neither
  // is owed. Amount = balanceDue when present (0 means nothing due — the old
  // `balanceDue || total` read 0 as "missing" and re-counted the full face).
  var NOT_OWED_STATUS = { paid: 1, draft: 1, cancelled: 1, canceled: 1, void: 1, voided: 1, uncollectible: 1 };
  function isOwedInvoice(inv) {
    if (!inv || inv.deleted === true) return false;
    return !NOT_OWED_STATUS[String(inv.status || '').toLowerCase()];
  }
  function owedDollarsOf(inv) {
    if (!isOwedInvoice(inv)) return 0;
    var b = inv.balanceDue;
    var v = parseFloat((b != null && b !== '') ? b : inv.total);
    return v > 0 ? v : 0;
  }
  // nbd:owed-rule:end
  // TRANSITION RECONCILIATION (mirrors money-dashboard.paymentsOf): a
  // pre-ledger partial (before the 2026-07-19 deploy) never got a payments[]
  // entry, so a post-deploy credit leaves the ledger summing SHORT of the
  // invoice's actual collected cash — trusting the ledger alone silently
  // drops the earlier cash. Append one synthetic remainder entry (dated at
  // the EARLIEST ledger entry — tightest upper bound; lastPaymentAt is the
  // newest credit, strictly later) so totals stay exact.
  function paymentsOnlyOf(inv) {
    if (Array.isArray(inv.payments) && inv.payments.length > 0) {
      var out = [];
      var ledgerCents = 0;
      var earliestAt = null, earliestMs = Infinity;
      for (var i = 0; i < inv.payments.length; i++) {
        var p = inv.payments[i] || {};
        var amt = parseFloat(p.amount);
        var at = p.at != null ? p.at : p.date;
        // A reversal (negative entry, functions/payment-reversal.js planReversal) nets the money back out on the reversed payment's own date.
        if (!amt || at == null) continue;
        out.push(amt < 0 ? { amount: amt, at: at, reversal: true } : { amount: amt, at: at });
        ledgerCents += Math.round(amt * 100);
        if (amt < 0) continue;
        var d = toJSDate(at);
        if (d && d.getTime() < earliestMs) { earliestMs = d.getTime(); earliestAt = at; }
      }
      if (out.length) {
        var actualCents = Math.round(collectedDollarsOf(inv) * 100);
        var remainderCents = actualCents - ledgerCents;
        if (remainderCents >= 1) {
          var remAt = earliestAt != null ? earliestAt
            : (inv.lastPaymentAt != null ? inv.lastPaymentAt : inv.paidAt);
          if (remAt != null) out.push({ amount: remainderCents / 100, at: remAt, synthetic: true });
        }
        return out;
      }
    }
    var collected = collectedDollarsOf(inv);
    if (collected <= 0) return [];
    var payDate = inv.lastPaymentAt != null ? inv.lastPaymentAt : inv.paidAt;
    if (payDate == null) return [];
    return [{ amount: collected, at: payDate }];
  }

  // Refunds (invoices.refunds[], recorded by the Stripe ledger) come off
  // revenue on the day they happened — negative entries tagged refund:true.
  // They never touch payments[] / amountPaid / balanceDue, so the
  // remainder math in paymentsOnlyOf is unaffected. A failed or canceled
  // refund, or a dispute Jo won, returned nothing. Same helper in all four
  // revenue readers
  // (collected-revenue.js, money-dashboard.js, analytics-kpi.js,
  // pages/leaderboard.js) — tests/refunds-in-revenue-2026-09-29.test.js.
  function refundsOf(inv) {
    var out = [];
    var list = Array.isArray(inv && inv.refunds) ? inv.refunds : [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i] || {};
      var amt = parseFloat(r.amount);
      var at = r.at != null ? r.at : r.date;
      if (!(amt > 0) || at == null || r.status === 'failed' || r.status === 'canceled' || r.status === 'won') continue;
      out.push({ amount: -amt, at: at, refund: true });
    }
    return out;
  }
  function paymentsOf(inv) {
    return paymentsOnlyOf(inv).concat(refundsOf(inv));
  }
  // Latest payment date (UI / "has any payment" checks). Null = never paid.
  function paymentDateOf(inv) {
    // Payments only — a refund is not "the last time they paid".
    var pays = paymentsOnlyOf(inv);
    if (!pays.length) return null;
    var latest = pays[0].at;
    for (var i = 1; i < pays.length; i++) {
      var a = toJSDate(pays[i].at), b = toJSDate(latest);
      if (a && (!b || a.getTime() > b.getTime())) latest = pays[i].at;
    }
    return latest;
  }

  // ════════════════════════════════════════════
  // HOME KPI ROW (existing functionality)
  // ════════════════════════════════════════════

  // Multi-job (2026-09-30): money and win/loss totals count every JOB (a
  // customer's second job has its own value and its own outcome); counts of
  // CUSTOMERS stay on the leads. jobs-store.js recordsFor.
  // A stored dollar field as a number: the ONE money reader
  // (customer-estimate-rows.js moneyValue) — legacy text like '$45,000' reads
  // 45000 here, on the kanban and in the leaderboard widget alike (review R2,
  // 2026-10-06). Fallback strips the same characters if that file is absent.
  function _kpiMoney(v) {
    var R = window.NBDCustomerEstimateRows;
    if (R && typeof R.moneyValue === 'function') return R.moneyValue(v);
    return parseFloat(String(v == null ? '' : v).replace(/[^0-9.-]/g, '')) || 0;
  }

  function _jobRecs(leads) {
    var J = window.NBDJobs;
    return J && typeof J.recordsFor === 'function' ? J.recordsFor(leads) : leads;
  }

  // Decision D6 (2026-12-10): lists with cost detail or other reps' work open for
  // the owner and managers only: the solo owner (no role claim), the company
  // owner, company_admin, manager (and the platform admin). A sales rep or a
  // viewer keeps the numbers and their own customers' lists.
  // No role is the owner only on a solo account (no companyId, or the person's
  // own uid), the canvasser rule in dashboard-bootstrap.module.js.
  function _seesTeam() {
    var c = window._userClaims || {}, uid = window._user && window._user.uid;
    return c.owner === true || (!c.role && (!c.companyId || c.companyId === uid)) || ['owner', 'admin', 'company_admin', 'manager'].indexOf(c.role) !== -1;
  }

  function computeKPIs() {
    var leads = window._leads || [];
    var recs = _jobRecs(leads);
    var estimates = window._estimates || [];
    var now = new Date();
    var thisMonth = now.getMonth();
    var thisYear = now.getFullYear();
    var today = new Date(); today.setHours(0, 0, 0, 0);

    // F8: active = still in play — not booked (won, in production or
    // contract signed) and not lost.
    var activeLeads = recs.filter(function (l) {
      return !_isClosedWon(l) && !_isLost(l) && !l.deleted;
    });
    var pipelineValue = activeLeads.reduce(function (sum, l) {
      return sum + (_kpiMoney(l.jobValue));
    }, 0);

    var closedThisMonth = recs.filter(function (l) {
      if (!_isClosedWon(l)) return false;
      // F3: closed in THIS month by its close date (closedAt, stamped at
      // signing; else stageStartedAt, stamped on every stage move). The old
      // updatedAt proxy re-attributed a March close to July the moment you
      // added a note to it, and stageStartedAt alone re-dated a September
      // signing to October when the job moved to Permit Pulled.
      var d = _closedAtDate(l);
      return d && d.getMonth() === thisMonth && d.getFullYear() === thisYear;
    });
    var monthlyRevenue = closedThisMonth.reduce(function (sum, l) {
      return sum + (_kpiMoney(l.jobValue));
    }, 0);

    // null = nothing decided yet → the card shows "—", not 0%.
    var closeRate = _ratePct(_closeRate(recs));

    var leadsThisMonth = leads.filter(function (l) {
      var d = toJSDate(l.createdAt);
      return d && d.getMonth() === thisMonth && d.getFullYear() === thisYear;
    }).length;

    // ONE follow-up rule (2026-10-03, today-plan.js followUpDue): due today
    // or earlier, local day; skips won / lost / in-production (F7) and
    // phone-less knock leads — the same count the CRM banner, the bell and
    // Today show. (This tile used to count strictly-overdue only, so it read
    // lower than the banner every morning.)
    var fuDue = window.NBDTodayPlan && window.NBDTodayPlan.followUpDue;
    var overdueFollowUps = fuDue ? leads.filter(function (l) { return fuDue(l, now.getTime()); }).length : 0;

    var closedWithValue = recs.filter(function (l) {
      return _isClosedWon(l) && _kpiMoney(l.jobValue) > 0;
    });
    var avgDealSize = closedWithValue.length > 0
      ? closedWithValue.reduce(function (s, l) { return s + _kpiMoney(l.jobValue); }, 0) / closedWithValue.length
      : 0;

    var sourceMap = Object.create(null); // a source named "constructor" is a key, not Object's member
    leads.filter(function (l) { return !l.deleted; }).forEach(function (l) {
      var src = String(l.source || '').trim() || 'Unknown';
      sourceMap[src] = (sourceMap[src] || 0) + 1;
    });
    var topSource = Object.entries(sourceMap).sort(function (a, b) { return b[1] - a[1]; })[0];

    return {
      pipelineValue: pipelineValue,
      monthlyRevenue: monthlyRevenue,
      closeRate: closeRate,
      leadsThisMonth: leadsThisMonth,
      overdueFollowUps: overdueFollowUps,
      avgDealSize: avgDealSize,
      activeLeadCount: activeLeads.length,
      closedThisMonthCount: closedThisMonth.length,
      topSource: topSource ? topSource[0] : 'N/A',
      topSourceCount: topSource ? topSource[1] : 0
    };
  }

  function renderKPIRow() {
    var container = document.getElementById('kpiRow');
    if (!container) return;

    var k = computeKPIs();
    // Revenue This Month = money COLLECTED this month (Jo, 2026-09-28:
    // "Revenue is always collected only"). k.monthlyRevenue is the jobValue of
    // leads that CLOSED this month — booked, not banked — so it no longer
    // fills this card. Shared invoice cache; '…' until the first load lands.
    var _R = window.NBDRevenue, _invs = _R ? _R.cached() : null;
    if (_R && !_invs) _R.loadInvoices().then(function () { if (_R.cached() && document.getElementById('kpiRow')) renderKPIRow(); });
    var _now = new Date();
    var _collectedMonth = _invs ? _R.collectedBetween(_invs, new Date(_now.getFullYear(), _now.getMonth(), 1).getTime(), _now.getTime()).total : null;

    // Every card routes somewhere (data-ak-action="goTo" + data-ak-target,
    // dispatched by the delegate at the bottom of this file). These cards
    // shipped with no click handler at all — on mobile they're the primary
    // dashboard surface, and tapping them silently did nothing.
    container.innerHTML =
      '<div class="kpi-grid">' +
        '<div class="kpi-card kpi-primary" data-ak-action="goTo" data-ak-target="crm" role="button" title="Open pipeline" style="cursor:pointer;">' +
          '<div class="kpi-icon">💰</div>' +
          '<div class="kpi-data">' +
            '<div class="kpi-value">$' + formatNum(k.pipelineValue) + '</div>' +
            '<div class="kpi-label">Active Pipeline</div>' +
            '<div class="kpi-sub">' + k.activeLeadCount + ' active leads</div>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-card kpi-green" data-ak-action="goTo" data-ak-target="money" role="button" title="Open Money dashboard" style="cursor:pointer;">' +
          '<div class="kpi-icon">📈</div>' +
          '<div class="kpi-data">' +
            '<div class="kpi-value">' + (_collectedMonth == null ? '…' : '$' + formatNum(_collectedMonth)) + '</div>' +
            '<div class="kpi-label">Revenue This Month</div>' +
            '<div class="kpi-sub">Collected · ' + k.closedThisMonthCount + ' closed ($' + formatNum(k.monthlyRevenue) + ' booked)</div>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-card" data-ak-action="goTo" data-ak-target="board" role="button" title="Open analytics" style="cursor:pointer;">' +
          '<div class="kpi-icon">🎯</div>' +
          '<div class="kpi-data">' +
            '<div class="kpi-value">' + (k.closeRate == null ? '—' : k.closeRate + '%') + '</div>' +
            '<div class="kpi-label">Close Rate</div>' +
            '<div class="kpi-sub">Avg deal $' + formatNum(k.avgDealSize) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-card" data-ak-action="goTo" data-ak-target="crm" role="button" title="Open pipeline" style="cursor:pointer;">' +
          '<div class="kpi-icon">🆕</div>' +
          '<div class="kpi-data">' +
            '<div class="kpi-value">' + k.leadsThisMonth + '</div>' +
            '<div class="kpi-label">New Leads</div>' +
            '<div class="kpi-sub">Top: ' + esc(k.topSource) + '</div>' +
          '</div>' +
        '</div>' +
        (k.overdueFollowUps > 0
          ? '<div class="kpi-card kpi-warning" data-ak-action="scrollToFollowUps" style="cursor:pointer;">' +
              '<div class="kpi-icon">⚠️</div>' +
              '<div class="kpi-data">' +
                '<div class="kpi-value">' + k.overdueFollowUps + '</div>' +
                '<div class="kpi-label">Follow-Ups Due</div>' +
                '<div class="kpi-sub">Click to view</div>' +
              '</div>' +
            '</div>'
          : '') +
      '</div>';
  }

  // ════════════════════════════════════════════
  // FULL ANALYTICS DASHBOARD (new)
  // ════════════════════════════════════════════

  var _analyticsCache = {
    leads: [], estimates: [], invoices: [],
    knocks: [], photos: [], tasks: [],
    loaded: false
  };

  /**
   * Fetch all user-scoped collections from Firestore.
   * Uses window._leads / window._estimates if already loaded,
   * otherwise queries Firestore directly.
   */
  async function fetchAllData() {
    var db = window._db || window.db;
    var uid = window._user?.uid;
    if (!db || !uid) return _analyticsCache;

    // Use cached in-memory data for leads/estimates (already loaded by dashboard)
    _analyticsCache.leads = window._leads || [];
    _analyticsCache.estimates = window._estimates || [];

    var qFn = window.query;
    var colFn = window.collection;
    var whereFn = window.where;
    var getDocsFn = window.getDocs;

    if (!qFn || !colFn || !whereFn || !getDocsFn) return _analyticsCache;

    var claims = window._userClaims || {};
    var staff = claims.role === 'company_admin' || claims.role === 'manager' || claims.role === 'admin';
    var rowsOf = function (snap) {
      return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    };
    // An invoice written without createdBy (a server or script write) names its
    // owner in userId only; Money counts it, so it belongs here too. The rules
    // let only company staff ask for it, and only inside their own company. A
    // refused read adds nothing: the invoices they made still show.
    var noCreator = (staff && claims.companyId)
      ? getDocsFn(qFn(colFn(db, 'invoices'), whereFn('companyId', '==', claims.companyId), whereFn('userId', '==', uid)))
        .then(function (snap) { return rowsOf(snap).filter(function (inv) { return !inv.createdBy; }); })
        .catch(function () { return []; })
      : Promise.resolve([]);

    // Fetch invoices, knocks, photos, tasks in parallel
    var fetchers = [
      // invoices (createdBy field, plus the ones with no createdBy)
      Promise.all([getDocsFn(qFn(colFn(db, 'invoices'), whereFn('createdBy', '==', uid))), noCreator])
        .then(function (r) { _analyticsCache.invoices = rowsOf(r[0]).concat(r[1]); })
        .catch(function () { _analyticsCache.invoices = []; }),

      // knocks (userId field)
      getDocsFn(qFn(colFn(db, 'knocks'), whereFn('userId', '==', uid)))
        .then(function (snap) {
          _analyticsCache.knocks = snap.docs.map(function (d) {
            return Object.assign({ id: d.id }, d.data());
          });
        })
        .catch(function () { _analyticsCache.knocks = []; }),

      // photos (userId field)
      getDocsFn(qFn(colFn(db, 'photos'), whereFn('userId', '==', uid)))
        .then(function (snap) {
          _analyticsCache.photos = snap.docs.map(function (d) {
            return Object.assign({ id: d.id }, d.data());
          });
        })
        .catch(function () { _analyticsCache.photos = []; }),

      // expenses — rule-safe scope: company_admin/manager read the whole tenant
      // (companyId); everyone else reads their own (userId). Querying companyId
      // as a non-staff user is permission-denied (see firestore.rules).
      (function () {
        var q = (staff && claims.companyId)
          ? qFn(colFn(db, 'expenses'), whereFn('companyId', '==', claims.companyId))
          : qFn(colFn(db, 'expenses'), whereFn('userId', '==', uid));
        return getDocsFn(q)
          .then(function (snap) {
            _analyticsCache.expenses = snap.docs.map(function (d) {
              return Object.assign({ id: d.id }, d.data());
            });
          })
          .catch(function () { _analyticsCache.expenses = []; });
      })()
    ];

    await Promise.all(fetchers);
    _analyticsCache.crewOwed = window.NBDProduction && window.NBDProduction.crewOwed ? await window.NBDProduction.crewOwed(_analyticsCache.expenses).catch(function () { return null; }) : {};
    _analyticsCache.loaded = true;
    // Expose knocks globally for rep-report-generator.js knock metrics
    // (knocks-to-deal, time-of-day heatmap, revenue-per-knock, top-cities).
    // This is the Board-view path; rep-report-generator also loads knocks
    // on demand (ensureKnocks) so Reports works without visiting Board first.
    window._knocks = _analyticsCache.knocks;
    return _analyticsCache;
  }

  /**
   * Compute the full set of analytics metrics.
   */
  function computeFullAnalytics(data) {
    var leads = data.leads || [];
    // A deleted invoice keeps its payments but is not income (Money skips it
    // too). Most are cleaned-up duplicates.
    var invoices = (data.invoices || []).filter(function (inv) { return !!inv && inv.deleted !== true; });
    var knocks = data.knocks || [];
    var photos = data.photos || [];
    var estimates = data.estimates || [];
    // A voided row (a cash payout marked deleted) stays in Firestore for its
    // audit note but counts nowhere, as on the Expenses screen (D3).
    var expenses = (data.expenses || []).filter(function (e) { return e && e.deleted !== true; });

    var now = new Date();
    var thisMonth = now.getMonth();
    var thisYear = now.getFullYear();

    // ── Revenue collected (cash basis) ──
    // Sum EACH payment by amount (not face value). Multi-payment invoices use
    // inv.payments[]; legacy docs use total−balanceDue dated lastPaymentAt||paidAt.
    // Gating on status==='paid' && paidAt alone still hides open-job deposits.
    var totalRevenue = 0;
    invoices.forEach(function (inv) {
      paymentsOf(inv).forEach(function (p) {
        totalRevenue += centsOf(p.amount);
      });
    });
    // Each payment rounded to the cent and summed in cents, as money-dashboard does.
    totalRevenue = totalRevenue / 100;
    var collectedInvoices = invoices.filter(function (inv) {
      return paymentDateOf(inv) != null;
    });
    // Count of FULLY-paid invoices, for the "N paid invoices" sub-label (a
    // partial deposit is still outstanding and is counted below, not here).
    var paidInvoices = invoices.filter(function (inv) {
      return inv.status === 'paid';
    });

    // Owed = not paid/draft/cancelled/void (isOwedInvoice). A voided Stripe
    // mirror carries balanceDue:0 and must not re-count its full total.
    // Only invoices with money still due count, the same set as Money's list.
    var unpaidInvoices = invoices.filter(function (inv) { return owedDollarsOf(inv) > 0; });
    var unpaidAmount = unpaidInvoices.reduce(function (sum, inv) {
      return sum + owedDollarsOf(inv);
    }, 0);

    // ── Pipeline value from active jobs (every job, multi-job) ──
    var recs = _jobRecs(leads);
    // In play only: a signed contract or a job in production is booked
    // (Jo 2026-10-06), the same split as the Home KPI tiles above.
    var activeLeads = recs.filter(function (l) {
      return !_isClosedWon(l) && !_isLost(l) && !l.deleted;
    });
    var pipelineValue = activeLeads.reduce(function (sum, l) {
      return sum + (_kpiMoney(l.jobValue));
    }, 0);

    // ── Conversion rate (per job: a customer's second job is its own win or loss) ──
    // Won = the sale test (won, in production, contract signed) — the same
    // set _closeRate counts, so "N closed deals" and the average agree.
    var wonLeads = recs.filter(function (l) {
      return _isClosedWon(l);
    });
    var lostLeads = recs.filter(function (l) {
      return _isLost(l);
    });
    var nonDeleted = leads.filter(function (l) { return !l.deleted; });
    var _cr = _closeRate(recs);
    var conversionRate = _ratePct(_cr);

    // The rate's own population (numbers-logic closeRate): deleted records and
    // prospects are not decided deals. No numbers module → no rate, no list.
    var N = window.NBDNumbers;
    var _rateHas = !!(N && typeof N.closeRate === 'function');
    var _counts = function (l) { return !!l && !l.deleted && !l.isProspect; };
    var rateWon = _rateHas ? recs.filter(function (l) { return _counts(l) && N.isSale(l); }) : [];
    var rateLost = _rateHas ? recs.filter(function (l) { return _counts(l) && !N.isSale(l) && N.isLostLead(l); }) : [];

    // ── Average deal size ── (the closed deals the rate counts that have a price)
    var wonWithValue = wonLeads.filter(function (l) { return _counts(l) && _kpiMoney(l.jobValue) > 0; });
    var avgDealSize = wonWithValue.length > 0
      ? wonWithValue.reduce(function (s, l) { return s + _kpiMoney(l.jobValue); }, 0) / wonWithValue.length
      : 0;

    // ── Estimates ──
    var totalEstimates = estimates.length;
    // Two-shape read. This laddered total -> grandTotal and stopped, with no
    // `amount` rung, so Classic estimates contributed 0 to the numerator while
    // still counting in totalEstimates below — dragging the "Avg value" label
    // down twice over.
    var _estValue = (window.NBDCustomerEstimateRows && window.NBDCustomerEstimateRows.estimateValue)
      || function (e) {
        if (!e) return 0;
        var v = e.grandTotal != null ? e.grandTotal
          : e.total != null ? e.total
          : e.amount != null ? e.amount : 0;
        var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^0-9.-]/g, ''));
        return isFinite(n) ? n : 0;
      };
    var estTotalValue = estimates.reduce(function (sum, e) {
      return sum + _estValue(e);
    }, 0);
    var avgEstimateValue = totalEstimates > 0 ? estTotalValue / totalEstimates : 0;

    // ── Leads by stage ──
    // Maps keyed by a name a user typed have no prototype: a stage, source or
    // supplier called "constructor" or "__proto__" is a key like any other.
    var stageMap = Object.create(null);
    nonDeleted.forEach(function (l) {
      var st = l._stageKey || l.stage || 'new';
      stageMap[st] = (stageMap[st] || 0) + 1;
    });

    // ── Leads by source ──
    var sourceMap = Object.create(null);
    nonDeleted.forEach(function (l) {
      var src = String(l.source || '').trim() || 'Unknown';
      sourceMap[src] = (sourceMap[src] || 0) + 1;
    });

    // ── Monthly trend (last 6 months) ──
    var monthlyTrend = {};
    for (var i = 5; i >= 0; i--) {
      var d = new Date(thisYear, thisMonth - i, 1);
      monthlyTrend[monthKey(d)] = { leads: 0, closed: 0, revenue: 0 };
    }
    nonDeleted.forEach(function (l) {
      var cd = toJSDate(l.createdAt);
      if (cd) {
        var mk = monthKey(cd);
        if (monthlyTrend[mk]) monthlyTrend[mk].leads++;
      }
    });
    wonLeads.forEach(function (l) {
      // stageStartedAt is stamped on every stage move (+ backfilled by
      // migrations 002/003) — for a won lead it IS the close date. Same
      // fallback closedThisMonth uses (F3); this chart was missed when that
      // one was fixed, so until now ANY later write to a won lead — a note, an
      // address repair, a list re-save — moved its revenue out of the month it
      // actually closed in and into the month of the edit.
      var ud = _closedAtDate(l);
      if (ud) {
        var mk = monthKey(ud);
        if (monthlyTrend[mk]) monthlyTrend[mk].closed++;
      }
    });
    // Revenue bars = money COLLECTED in each month (payment date), not the
    // closed jobs' jobValue (Jo, 2026-09-28: revenue is collected only).
    invoices.forEach(function (inv) {
      paymentsOf(inv).forEach(function (p) {
        var pd = toJSDate(p.at);
        if (!pd) return;
        var mk = monthKey(pd);
        if (monthlyTrend[mk]) monthlyTrend[mk].revenue += parseFloat(p.amount) || 0;
      });
    });
    Object.keys(monthlyTrend).forEach(function (k) { monthlyTrend[k].revenue = Math.round(monthlyTrend[k].revenue * 100) / 100; });

    // ── D2D efficiency ──
    var totalKnocks = knocks.length;
    function isAppt(k) { return k.disposition === 'appointment' || k.stage === 'appointment'; }
    var appointments = knocks.filter(isAppt).length;
    var knockToAppt = pct(appointments, totalKnocks);

    // ── Photo documentation ──
    var totalPhotos = photos.length;
    // Photos per customer in the book; "leads documented" counts those
    // customers only (a deleted or unknown lead is not one).
    var photosByLead = Object.create(null);
    photos.forEach(function (p) { if (p && p.leadId) photosByLead[p.leadId] = (photosByLead[p.leadId] || 0) + 1; });
    var leadsWithPhotos = nonDeleted.filter(function (l) { return photosByLead[l.id]; });
    var photoPerLead = nonDeleted.length > 0
      ? (totalPhotos / nonDeleted.length).toFixed(1)
      : '0';

    // ── This month's collected cash ──
    // Attribute each payment to the month it was received (not the latest
    // payment date on the invoice), so a May deposit stays in May after a
    // July balance payoff overwrites lastPaymentAt.
    var monthRevenue = 0;
    invoices.forEach(function (inv) {
      paymentsOf(inv).forEach(function (p) {
        var pd = toJSDate(p.at);
        if (pd && pd.getMonth() === thisMonth && pd.getFullYear() === thisYear) {
          monthRevenue += centsOf(p.amount);
        }
      });
    });
    monthRevenue = monthRevenue / 100;

    // ── Expense / supplier-spend metrics ──
    // The Expenses screen's rules (D3): tax included, voided rows left out
    // above, one supplier per normalised name (expenseCents / normVendor).
    // costType is denormalized on each expense doc, as Money reads it.
    // Gross margin uses the SAME basis as the per-job Expenses view (jobValue),
    // computed over won jobs that have logged direct costs — never paid-invoice
    // revenue (that would be a different basis and lie).
    var directByJob = Object.create(null);       // leadId -> direct cents
    var expTotalCents = 0, expDirectCents = 0, expOverheadCents = 0, expMonthCents = 0, expCreditsCents = 0;
    var supplierCents = Object.create(null), supplierLabel = Object.create(null), supplierAt = Object.create(null);
    function supplierKey(e) { return normVendor((e.supplier || '').trim() || 'Unknown') || 'unknown'; }
    expenses.forEach(function (e) {
      // Credit / refund rows (flag costCredits) are stored positive and SUBTRACT here.
      var c = expenseCents(e);
      if (e.entryType === 'credit') expCreditsCents += -c;
      expTotalCents += c;
      var direct = e.costType === 'direct';
      if (direct) expDirectCents += c; else expOverheadCents += c;
      var ed = toJSDate(e.date);
      if (ed && ed.getMonth() === thisMonth && ed.getFullYear() === thisYear) expMonthCents += c;
      var sk = supplierKey(e);
      // Named as the Expenses screen names it: the spelling on its newest cost.
      var sAt = ed ? ed.getTime() : -Infinity;
      if (!(sk in supplierLabel) || sAt > supplierAt[sk]) { supplierLabel[sk] = (e.supplier || '').trim() || 'Unknown'; supplierAt[sk] = sAt; }
      supplierCents[sk] = (supplierCents[sk] || 0) + c;
      // Job cost is tax-INCLUDED (amount + tax — you paid the tax to the
      // supplier), the Money dashboard's and expenses.js's rule, so the two
      // margins agree (review R6-2-12).
      if (direct && e.leadId) directByJob[e.leadId] = (directByJob[e.leadId] || 0) + c;
    });
    // Pay still owed to the crew (flag jobCrewPay) is a job cost in the margin, and never money spent. Only on a job that is
    // already costed, as on the Money dashboard.
    Object.keys(data.crewOwed || {}).forEach(function (id) { if (directByJob[id] > 0) directByJob[id] = (directByJob[id] || 0) + data.crewOwed[id]; });
    // Won-job gross margin (jobValue basis). ONLY count jobs that have logged
    // direct costs — including uncosted jobs (revenue, $0 cost) would inflate
    // the margin and lie. The sub-label shows "N of M costed" for honesty.
    var wonRev = 0, wonDirect = 0, costedJobs = 0;
    // Every won JOB (jobs-store.js recordsFor — a repeat customer's finished
    // first job counts even after the card moved on to the second), pooled
    // per CUSTOMER against that customer's direct costs (expenses are keyed
    // by leadId, so each cost is counted once). The SAME pooling as the Money
    // dashboard's computePnL — the two pages used to print different margins
    // for the same costs (review R6-2-12). Won = finished work: a signed or
    // in-production job's costs are not all in yet, so it would inflate the
    // margin.
    var wonJobs = _jobRecs(leads).filter(function (l) { return l && !l.deleted && _isWon(l); });
    var revByLead = Object.create(null), wonOrder = [];
    wonJobs.forEach(function (l) {
      var revC = Math.round(_kpiMoney(l.jobValue) * 100);
      if (!(revC > 0)) return;
      if (revByLead[l.id] == null) { revByLead[l.id] = { c: 0, n: 0 }; wonOrder.push(l.id); }
      revByLead[l.id].c += revC; revByLead[l.id].n += 1;
    });
    wonOrder.forEach(function (id) {
      var dc = directByJob[id] || 0;
      if (dc > 0) { wonRev += revByLead[id].c / 100; wonDirect += dc / 100; costedJobs += revByLead[id].n; }
    });
    // Pay still owed couldn't be read: the margin isn't known, and it never shows without that labor.
    var expGrossMargin = data.crewOwed !== null && wonRev > 0 ? Math.round(((wonRev - wonDirect) / wonRev) * 100) : null;
    var supplierLeaderboard = Object.keys(supplierCents).map(function (k) {
      return { supplier: supplierLabel[k], key: k, cents: supplierCents[k] };
    }).sort(function (a, b) { return b.cents - a.cents; }).slice(0, 6);

    // ── Tap-through lists: the records behind each tile, from the SAME sets the
    // tile counted (never a second definition). Rows are {t, s, a (dollars|null)}.
    function leadTitle(l) {
      var n = [l.firstName, l.lastName].filter(Boolean).join(' ') || l.name || l.customerName || '';
      return n || l.address || 'Lead';
    }
    // A stage's name in words: the board's own label, else the key without underscores.
    function stageName(k) {
      var M = window.STAGE_META;
      var meta = M && Object.prototype.hasOwnProperty.call(M, k) ? M[k] : null;
      return (meta && meta.label) || String(k).replace(/_/g, ' ');
    }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    function leadRow(l, amt) { return { t: leadTitle(l), s: l.address || stageName(l._stageKey || l.stage || 'new'), a: amt }; }
    var leadById = Object.create(null);
    leads.forEach(function (l) { if (l && l.id) leadById[l.id] = l; });
    function invRow(inv, amt) {
      var l = inv.leadId && leadById[inv.leadId];
      var who = inv.customerName || inv.clientName || inv.name || (l && (l.name || [l.firstName, l.lastName].filter(Boolean).join(' ') || l.customerName)) || 'Invoice';
      return { t: (inv.invoiceNumber ? '#' + inv.invoiceNumber + ' · ' : '') + who, s: inv.status || '', a: amt };
    }
    function expRow(e) {
      return { t: (e.supplier || '').trim() || 'Unknown', s: [e.description || String(e.category || '').replace(/_/g, ' '), e.costType === 'direct' ? '' : 'overhead'].filter(Boolean).join(' · '), a: expenseCents(e) / 100, d: toJSDate(e.date) };
    }
    var expRows = expenses.map(expRow);
    var thisMonthRows = expRows.filter(function (r) { return r.d && r.d.getMonth() === thisMonth && r.d.getFullYear() === thisYear; });
    // Revenue: one row per invoice with any money in or back out (the tile's
    // own paymentsOf entries). A refund stays on its invoice and comes off it;
    // a fully refunded invoice shows at $0.
    var revenueRows = invoices.map(function (inv) {
      var pays = paymentsOnlyOf(inv), refs = refundsOf(inv), p = 0, r = 0;
      if (!pays.length && !refs.length) return null;
      pays.forEach(function (x) { p += centsOf(x.amount); });
      refs.forEach(function (x) { r += centsOf(x.amount); });
      var row = invRow(inv, (p + r) / 100);
      p /= 100; r /= 100;
      if (refs.length) row.s = 'Paid ' + moneyExact(p) + ' · refund ' + moneyExact(r);
      return row;
    }).filter(Boolean);
    // Photos: one row per customer, and one for photos on no customer in the
    // book (deleted, unknown or no lead), so every photo the tile counts is here.
    var photoRows = leadsWithPhotos.map(function (l) { var r = leadRow(l, null); r.n = photosByLead[l.id]; r.s = plural(r.n, 'photo', 'photos'); return r; })
      .sort(function (a, b) { return b.n - a.n; });
    var loosePhotos = totalPhotos - photoRows.reduce(function (s, r) { return s + r.n; }, 0);
    if (loosePhotos > 0) photoRows.push({ t: 'Not on a customer', s: plural(loosePhotos, 'photo', 'photos'), a: null, n: loosePhotos, none: true });
    var costedIds = wonOrder.filter(function (id) { return directByJob[id] > 0; });
    var boss = _seesTeam(), me = window._user && window._user.uid;
    var myKnocks = boss ? knocks : knocks.filter(function (k) { return k.userId === me; });
    var drill = Object.assign(Object.create(null), {
      revenue: { title: 'Total revenue collected', go: 'money', goLabel: 'Open Money', rows: revenueRows },
      // Each invoice opens its customer's page (call, text, send the balance, mark it paid).
      unpaid: { title: 'Unpaid invoices', go: 'money', goLabel: 'Open Money',
        rows: unpaidInvoices.map(function (inv) { var r = invRow(inv, owedDollarsOf(inv)); if (inv.leadId) r.h = '/pro/customer.html?id=' + encodeURIComponent(inv.leadId); return r; }) },
      pipeline: { title: 'Active pipeline', go: 'crm', goLabel: 'Open CRM',
        rows: activeLeads.map(function (l) { return leadRow(l, _kpiMoney(l.jobValue)); }) },
      // Exactly the jobs the rate counts, won first; each row says Won or Lost.
      conversion: { title: 'Won and lost jobs', go: 'crm', goLabel: 'Open CRM',
        sub: rateWon.length + ' won of ' + (rateWon.length + rateLost.length) + ' decided',
        rows: rateWon.map(function (l) { return { t: leadTitle(l), s: 'Won' + (_kpiMoney(l.jobValue) > 0 ? ' · ' + moneyExact(_kpiMoney(l.jobValue)) : ''), a: null }; })
          .concat(rateLost.map(function (l) { return { t: leadTitle(l), s: 'Lost' + (_kpiMoney(l.jobValue) > 0 ? ' · ' + moneyExact(_kpiMoney(l.jobValue)) : ''), a: null }; })) },
      avgdeal: { title: 'Closed deals', go: 'crm', goLabel: 'Open CRM',
        sub: plural(wonWithValue.length, 'deal', 'deals') + ' · average ' + moneyExact(avgDealSize),
        rows: wonWithValue.map(function (l) { return leadRow(l, _kpiMoney(l.jobValue)); }) },
      estimates: { title: 'Estimates', go: 'est', goLabel: 'Open Estimates',
        rows: estimates.map(function (e) { return { t: e.customerName || e.clientName || e.name || e.title || 'Estimate', s: e.address || e.status || '', a: _estValue(e) }; }) },
      // Every knock the tile counts, appointments first (D6: a rep's own only).
      knocks: { title: 'Door knocks', go: 'd2d', goLabel: 'Open D2D',
        sub: plural(myKnocks.length, 'knock', 'knocks') + ' · ' + plural(myKnocks.filter(isAppt).length, 'appointment', 'appointments'),
        rows: myKnocks.filter(isAppt).concat(myKnocks.filter(function (k) { return !isAppt(k); })).map(function (k) {
          var what = isAppt(k) ? 'Appointment set' : String(k.disposition || '').replace(/_/g, ' ');
          return { t: k.address || 'Door', s: [what.charAt(0).toUpperCase() + what.slice(1), k.repName].filter(Boolean).join(' · '), a: null };
        }) },
      photos: { title: 'Photos by customer', go: 'photos', goLabel: 'Open Photos',
        sub: plural(totalPhotos, 'photo', 'photos') + ' · ' + plural(leadsWithPhotos.length, 'customer', 'customers'), rows: photoRows }
    });
    // Cost and profit lists (D6): built for the owner and managers only.
    if (boss) Object.assign(drill, {
      cogs: { title: 'Direct job costs', go: 'expenses', goLabel: 'Open Expenses',
        rows: expRows.filter(function (r, i) { return expenses[i].costType === 'direct'; }) },
      // One row per costed customer (costs are kept per customer); n = its won
      // jobs, so the rows add up to the tile's "N of M won jobs costed".
      margin: { title: 'Won jobs with costs', go: 'expenses', goLabel: 'Open Expenses',
        sub: data.crewOwed === null ? 'Pay still owed to the crew didn’t load, so no margin is shown.' : plural(costedJobs, 'job', 'jobs') + ' · ' + moneyExact(wonRev - wonDirect) + ' profit on ' + moneyExact(wonRev),
        rows: data.crewOwed === null ? [] : costedIds.map(function (id) {
          var l = leads.filter(function (x) { return x.id === id; })[0] || {};
          var rev = revByLead[id].c / 100, cost = directByJob[id] / 100, n = revByLead[id].n;
          return { t: leadTitle(l), s: (n > 1 ? n + ' jobs · ' : '') + 'cost ' + moneyExact(cost) + ' on ' + moneyExact(rev), a: (revByLead[id].c - directByJob[id]) / 100, n: n, rev: rev, cost: cost };
        }) },
      spendmonth: { title: 'Spend this month', go: 'expenses', goLabel: 'Open Expenses', rows: thisMonthRows },
      overhead: { title: 'Overhead', go: 'expenses', goLabel: 'Open Expenses',
        rows: expRows.filter(function (r, i) { return expenses[i].costType !== 'direct'; }) }
    });
    var drillSuppliers = Object.create(null);
    if (boss) expenses.forEach(function (e, i) {
      var sk = supplierKey(e);
      (drillSuppliers[sk] = drillSuppliers[sk] || []).push(expRows[i]);
    });
    Object.keys(drillSuppliers).forEach(function (k) {
      drill['supplier:' + k] = { title: k === 'unknown' ? 'Costs with no supplier' : 'Spend at ' + supplierLabel[k], label: supplierLabel[k], go: 'expenses', goLabel: 'Open Expenses', rows: drillSuppliers[k] };
    });
    var drillStages = Object.create(null), drillSources = Object.create(null);
    nonDeleted.forEach(function (l) {
      var st = l._stageKey || l.stage || 'new';
      (drillStages[st] = drillStages[st] || []).push(leadRow(l, _kpiMoney(l.jobValue) || null));
      var src = String(l.source || '').trim() || 'Unknown';
      (drillSources[src] = drillSources[src] || []).push(leadRow(l, _kpiMoney(l.jobValue) || null));
    });
    Object.keys(drillStages).forEach(function (k) { drill['stage:' + k] = { title: 'Leads in stage: ' + stageName(k), go: 'crm', goLabel: 'Open CRM', stage: k, rows: drillStages[k] }; });
    Object.keys(drillSources).forEach(function (k) { drill['source:' + k] = { title: k === 'Unknown' ? 'Leads with no source' : 'Leads from ' + k, go: 'crm', goLabel: 'Open CRM', stage: 'source:' + k, rows: drillSources[k] }; });

    return {
      drill: drill,
      totalRevenue: totalRevenue,
      monthRevenue: monthRevenue,
      expTotalDollars: expTotalCents / 100,
      expDirectDollars: expDirectCents / 100,
      expOverheadDollars: expOverheadCents / 100,
      expMonthDollars: expMonthCents / 100,
      // Credits already netted into the figures above; true when they outrun the costs.
      expCreditsDollars: expCreditsCents / 100,
      expCreditsExceed: expCreditsCents > 0 && (expTotalCents < 0 || expDirectCents < 0 || expOverheadCents < 0),
      expGrossMargin: expGrossMargin,
      expCostedJobs: costedJobs,
      expWonJobs: wonJobs.length,
      expSupplierLeaderboard: supplierLeaderboard,
      unpaidAmount: unpaidAmount,
      pipelineValue: pipelineValue,
      conversionRate: conversionRate,
      avgDealSize: avgDealSize,
      avgDealCount: wonWithValue.length,
      totalLeads: nonDeleted.length,
      activeLeadCount: activeLeads.length,
      // The rate's own counts, so "N won / M decided" sits beside its rate.
      wonCount: _cr.won,
      lostCount: _cr.lost,
      totalEstimates: totalEstimates,
      avgEstimateValue: avgEstimateValue,
      stageMap: stageMap,
      sourceMap: sourceMap,
      monthlyTrend: monthlyTrend,
      totalKnocks: totalKnocks,
      appointments: appointments,
      knockToAppt: knockToAppt,
      totalPhotos: totalPhotos,
      leadsWithPhotos: leadsWithPhotos.length,
      photoPerLead: photoPerLead,
      invoiceCount: invoices.length,
      paidCount: paidInvoices.length,
      revenueInvoiceCount: revenueRows.length,
      unpaidCount: unpaidInvoices.length
    };
  }

  // ── CSS for the full analytics dashboard ──
  var ANALYTICS_CSS = `
    .ak-wrap { max-width: 960px; margin: 0 auto; }
    .ak-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 20px; }
    /* .ak-card follows the canonical .stat-card tile spec (dashboard-app.css)
       — same surface/border/radius/padding/hover — plus a colored top accent. */
    .ak-card { background: var(--s); border: 1px solid var(--br); border-radius: 9px; padding: 16px 18px; position: relative; overflow: hidden; transition: border-color var(--t-mid, .18s); }
    .ak-card:hover { border-color: color-mix(in srgb, var(--t) 14%, transparent); }
    .ak-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 2px; }
    .ak-card.blue::before { background: var(--blue, #4E9BF5); }
    .ak-card.orange::before { background: var(--orange, #BD5728); }
    .ak-card.green::before { background: var(--green, #2ECC8A); }
    .ak-card.red::before { background: var(--red); }
    .ak-card.cyan::before { background: var(--blue,#3b82f6); }
    .ak-lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; color: var(--m, #8892A4); margin-bottom: 6px; font-weight: 600; }
    .ak-val { font-family: 'Barlow Condensed', sans-serif; font-size: 28px; font-weight: 900; line-height: 1.1; }
    .ak-val.blue { color: var(--blue, #4E9BF5); }
    .ak-val.orange { color: var(--orange, #BD5728); }
    .ak-val.green { color: var(--green, #2ECC8A); }
    .ak-val.red { color: var(--red); }
    .ak-val.cyan { color: var(--blue,#3b82f6); }
    .ak-sub { font-size: 10px; color: var(--m, #8892A4); margin-top: 4px; opacity: .7; }
    .ak-panel { background: var(--s2, #1a1d23); border: 1px solid var(--br, #2a2d35); border-radius: 10px; margin-bottom: 16px; overflow: hidden; }
    .ak-panel-hdr { padding: 14px 16px; border-bottom: 1px solid var(--br, #2a2d35); font-family: 'Barlow Condensed', sans-serif; font-size: 13px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--t, #fff); display: flex; align-items: center; gap: 8px; }
    .ak-panel-body { padding: 16px; }
    .ak-bar-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
    .ak-bar-label { font-size: 11px; color: var(--m, #8892A4); min-width: 100px; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ak-bar-track { flex: 1; height: 20px; background: var(--s3, #222); border-radius: 4px; overflow: hidden; position: relative; }
    .ak-bar-fill { height: 100%; border-radius: 4px; transition: width .6s cubic-bezier(.22,1,.36,1); display: flex; align-items: center; padding-left: 8px; font-size: 10px; font-weight: 700; color: #fff; min-width: 24px; }
    .ak-bar-count { font-size: 11px; color: var(--m, #8892A4); min-width: 36px; text-align: right; font-weight: 600; }
    .ak-chart { display: flex; align-items: flex-end; gap: 6px; height: 160px; padding: 8px 0; }
    .ak-chart-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; }
    .ak-chart-val { font-size: 9px; color: var(--m, #8892A4); font-weight: 600; }
    .ak-chart-bar-wrap { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; width: 100%; gap: 1px; }
    .ak-chart-bar { width: 100%; border-radius: 3px 3px 0 0; transition: height .5s cubic-bezier(.22,1,.36,1); min-height: 2px; }
    .ak-chart-lbl { font-size: 9px; color: var(--m, #8892A4); white-space: nowrap; }
    .ak-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 640px) { .ak-cols { grid-template-columns: 1fr; } .ak-grid { grid-template-columns: repeat(2, 1fr); gap: 8px; } .ak-card { padding: 12px; } .ak-val { font-size: 22px; } .ak-bar-label { min-width: 70px; font-size: 10px; } }
    .ak-tap { cursor: pointer; }
    .ak-tap:focus-visible { outline: 2px solid var(--orange, #BD5728); outline-offset: 2px; }
    .ak-card.ak-tap::after { content: '\\203A'; position: absolute; right: 12px; top: 12px; font-size: 18px; line-height: 1; color: var(--m, #8892A4); }
    .ak-card.ak-tap .ak-lbl { padding-right: 18px; }
    .ak-dr-back { position: fixed; inset: 0; z-index: 10020; background: rgba(0,0,0,.6); display: flex; align-items: flex-end; justify-content: center; }
    .ak-dr { width: 100%; max-width: 640px; max-height: 88vh; max-height: min(88vh, calc(100dvh - env(safe-area-inset-top, 0px) - 12px)); display: flex; flex-direction: column; background: var(--s, #14181f); border: 1px solid var(--br, #2a2d35); border-radius: 14px 14px 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); }
    @media (min-width: 700px) { .ak-dr-back { align-items: center; } .ak-dr { border-radius: 14px; } }
    .ak-dr-hd { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 16px 10px; border-bottom: 1px solid var(--br, #2a2d35); }
    .ak-dr-ti { font-family: 'Barlow Condensed', sans-serif; font-size: 20px; font-weight: 800; text-transform: uppercase; letter-spacing: .03em; color: var(--t, #fff); }
    .ak-dr-su { font-size: 13px; color: var(--m, #8892A4); margin-top: 2px; }
    .ak-dr-x { min-width: 44px; min-height: 44px; border: 1px solid var(--br, #2a2d35); border-radius: 10px; background: transparent; color: var(--t, #fff); font-size: 18px; cursor: pointer; }
    .ak-dr-bd { overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding: 4px 16px; }
    html.ak-dr-open, html.ak-dr-open body { overflow: hidden; }
    .ak-dr-back { overscroll-behavior: contain; }
    .ak-dr-row { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--br, #2a2d35); }
    .ak-dr-link { min-height: 44px; color: inherit; text-decoration: none; }
    .ak-dr-link:focus-visible { outline: 2px solid var(--orange, #BD5728); outline-offset: 2px; }
    .ak-dr-t { color: var(--t, #fff); font-size: 14px; font-weight: 600; }
    .ak-dr-s { color: var(--m, #8892A4); font-size: 12px; margin-top: 2px; }
    .ak-dr-a { color: var(--t, #fff); font-size: 14px; font-weight: 700; white-space: nowrap; }
    .ak-dr-empty { padding: 28px 0; text-align: center; color: var(--m, #8892A4); }
    .ak-dr-ft { display: flex; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--br, #2a2d35); }
    .ak-dr-go { flex: 1; min-height: 48px; border: 0; border-radius: 10px; background: var(--orange, #BD5728); color: #fff; font-weight: 700; font-size: 15px; cursor: pointer; }
    .ak-loading { text-align: center; padding: 60px 16px; color: var(--m, #8892A4); }
    .ak-loading-spinner { display: inline-block; width: 28px; height: 28px; border: 3px solid var(--br, #2a2d35); border-top-color: var(--orange, #BD5728); border-radius: 50%; animation: ak-spin .8s linear infinite; margin-bottom: 12px; }
    @keyframes ak-spin { to { transform: rotate(360deg); } }
  `;

  /**
   * Render the full analytics dashboard into a container.
   */
  function renderAnalyticsDashboard(containerId) {
    var el = document.getElementById(containerId);
    if (!el) return;

    // Inject stylesheet once
    if (!document.getElementById('ak-style')) {
      var style = document.createElement('style');
      style.id = 'ak-style';
      style.textContent = ANALYTICS_CSS;
      document.head.appendChild(style);
    }

    // Show loading
    el.innerHTML =
      '<div class="ak-loading">' +
        '<div class="ak-loading-spinner"></div>' +
        '<div>Loading analytics data...</div>' +
      '</div>';

    fetchAllData().then(function (data) {
      var m = computeFullAnalytics(data);
      _lastDrill = m.drill || Object.create(null);
      renderDashboardHTML(el, m);
      // renderDashboardHTML's el.innerHTML= wipes children, so re-append these
      // after each render (matches the AI Texting card's re-mount pattern).
      // EVERY card that injects into #analyticsContainer must be listed here or
      // it is destroyed the moment this fetch resolves — the Adjuster Tactics
      // card was appended by goTo('board') and then silently wiped on every
      // visit (tests/analytics-container-remount.test.js pins the whole set).
      renderD2DCommandCenter(el);
      remountContainerCards();
    }).catch(function (err) {
      console.error('Analytics fetch error:', err);
      el.innerHTML =
        '<div class="nbd-empty">' +
          '<div class="ne-icon">⚠️</div>' +
          '<div class="ne-msg">Could not load analytics</div>' +
          '<div class="ne-sub">Please try again.</div>' +
        '</div>';
      // The error branch wipes the container too — re-mount here as well, or a
      // failed analytics fetch takes the sibling cards down with it.
      remountContainerCards();
    });
  }

  // Cards that live INSIDE #analyticsContainer and are therefore destroyed by
  // this module's innerHTML writes. Each is optional (page-scoped: not every
  // dashboard loads every card) and each render() is idempotent — the cards
  // find-or-create their own host div, so re-mounting is safe to call twice.
  function remountContainerCards() {
    ['AiTextingStatsCard', 'AdjusterTacticCard'].forEach(function (name) {
      var card = window[name];
      if (card && typeof card.render === 'function') {
        try { card.render(); } catch (e) { console.warn('[analytics-kpi] re-mount failed for ' + name + ':', e && e.message); }
      }
    });
  }

  // Tap a tile or bar: a full list of the records behind that number, with a
  // button to the page that owns them. Lists come from computeFullAnalytics.
  var _lastDrill = Object.create(null);
  var DRILL_MAX = 200;
  function closeDrill() {
    var o = document.getElementById('akDrill');
    if (o) o.remove();
    document.documentElement.classList.remove('ak-dr-open');
    document.removeEventListener('keydown', drillKey, true);
  }
  function drillKey(ev) { if (ev.key === 'Escape') closeDrill(); }
  function openDrill(key) {
    var d = _lastDrill[key];
    if (!d) return;
    closeDrill();
    var rows = d.rows.slice();
    var total = 0, hasAmt = false;
    rows.forEach(function (r) { if (r.a != null) { hasAmt = true; total += centsOf(r.a); } });
    total /= 100;
    rows.sort(function (a, b) { return (b.a || 0) - (a.a || 0); });
    var shown = rows.slice(0, DRILL_MAX);
    var body = shown.length ? shown.map(function (r) {
      var tag = r.h ? 'a' : 'div';
      return '<' + tag + ' class="ak-dr-row' + (r.h ? ' ak-dr-link" href="' + esc(r.h) : '') + '"><div><div class="ak-dr-t">' + esc(r.t) + '</div>' +
        (r.s ? '<div class="ak-dr-s">' + esc(r.s) + '</div>' : '') + '</div>' +
        (r.a != null ? '<div class="ak-dr-a">' + moneyExact(r.a) + '</div>' : '') + '</' + tag + '>';
    }).join('') : '<div class="ak-dr-empty">Nothing behind this number yet.</div>';
    if (rows.length > shown.length) body += '<div class="ak-dr-empty">Showing the top ' + DRILL_MAX + ' of ' + rows.length + '. Open the full page for the rest.</div>';
    var o = document.createElement('div');
    o.id = 'akDrill';
    o.className = 'ak-dr-back';
    o.innerHTML = '<div class="ak-dr" role="dialog" aria-modal="true" aria-label="' + esc(d.title) + '">' +
      '<div class="ak-dr-hd"><div><div class="ak-dr-ti">' + esc(d.title) + '</div>' +
      '<div class="ak-dr-su">' + esc(d.sub || (rows.length + (rows.length === 1 ? ' record' : ' records') + (hasAmt ? ' · ' + moneyExact(total) : ''))) + '</div></div>' +
      '<button type="button" class="ak-dr-x" data-ak-dr="close" aria-label="Close">\u2715</button></div>' +
      '<div class="ak-dr-bd">' + body + '</div>' +
      '<div class="ak-dr-ft"><button type="button" class="ak-dr-go" data-ak-dr="go" data-ak-target="' + esc(d.go) + '"' + (d.stage ? ' data-ak-stage="' + esc(d.stage) + '"' : '') + '>' + esc(d.goLabel) + '</button></div></div>';
    document.body.appendChild(o);
    // The page behind stays put while the sheet is open (html.ak-dr-open).
    document.documentElement.classList.add('ak-dr-open');
    // The CRM's dialog contract (overlay-a11y.js): focus in, Tab kept inside,
    // Escape closes, focus back to the tile or row that opened it.
    if (window.nbdOverlay) { window.nbdOverlay.attach(o, { close: closeDrill }); return; }
    document.addEventListener('keydown', drillKey, true);
    var x = o.querySelector('.ak-dr-x');
    if (x) x.focus();
  }

  function renderDashboardHTML(el, m) {
    var stageEntries = Object.entries(m.stageMap).sort(function (a, b) { return b[1] - a[1]; });
    var sourceEntries = Object.entries(m.sourceMap).sort(function (a, b) { return b[1] - a[1]; });
    // Sort by the "YYYY-MM" key (zero-padded, so lexicographic == chronological)
    // rather than relying on object insertion order, so the trend chart is
    // always oldest→newest left-to-right.
    var trendEntries = Object.entries(m.monthlyTrend).sort(function (a, b) {
      return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
    });

    var maxStage = stageEntries.length > 0 ? stageEntries[0][1] : 1;
    var maxSource = sourceEntries.length > 0 ? sourceEntries[0][1] : 1;
    var maxTrendLeads = Math.max.apply(null, trendEntries.map(function (e) { return e[1].leads; }).concat([1]));
    var maxTrendRev = Math.max.apply(null, trendEntries.map(function (e) { return e[1].revenue; }).concat([1]));

    // Stage colors
    var stageColors = Object.assign(Object.create(null), {
      new: 'var(--blue)', contacted: '#00d4ff', inspection_scheduled: '#8B5CF6',
      inspection_complete: '#A855F7', estimate_sent: '#EC4899', negotiation: 'var(--orange)',
      signed: 'var(--green)', install_scheduled: '#10B981', install_complete: '#059669',
      closed: 'var(--green)', Complete: 'var(--green)', lost: 'var(--red)', Lost: 'var(--red)'
    });

    function stageColor(s) { return stageColors[s] || 'var(--orange)'; }

    // Friendly stage names
    var stageLabels = Object.assign(Object.create(null), {
      new: 'New', contacted: 'Contacted', inspection_scheduled: 'Insp. Scheduled',
      inspection_complete: 'Insp. Complete', estimate_sent: 'Estimate Sent',
      negotiation: 'Negotiation', signed: 'Signed', install_scheduled: 'Install Sched.',
      install_complete: 'Install Complete', closed: 'Closed Won', Complete: 'Complete',
      lost: 'Lost', Lost: 'Lost', final_photos: 'Final Photos',
      invoiced: 'Invoiced', final_payment: 'Final Payment', deductible_collected: 'Deductible Collected'
    });

    // Build stage bars
    var stageBarsHTML = '';
    if (stageEntries.length === 0) {
      stageBarsHTML = '<div class="nbd-empty"><div class="ne-icon">📊</div><div class="ne-msg">No lead data yet</div></div>';
    } else {
      stageEntries.forEach(function (entry) {
        // The board's own label first (window.STAGE_META — tenant-aware,
        // includes custom stages). The map above predates the stage-key
        // migration, so current keys fell through to their raw text: the
        // panel read "contract signed", "estimate sent cash" beside
        // "Install Complete" (CRM sweep R14, 2026-09-28). STAGE_META, not
        // stageLabel(): stageLabel normalizes an unknown key to "New Lead".
        var _meta = (typeof window !== 'undefined' && window.STAGE_META && Object.prototype.hasOwnProperty.call(window.STAGE_META, entry[0])) ? window.STAGE_META[entry[0]] : null;
        var label = (_meta && _meta.label) || stageLabels[entry[0]] || entry[0].replace(/_/g, ' ');
        if (m.drill && m.drill['stage:' + entry[0]]) m.drill['stage:' + entry[0]].title = 'Leads in stage: ' + label;
        var count = entry[1];
        var widthPct = Math.max(Math.round((count / maxStage) * 100), 4);
        var color = stageColor(entry[0]);
        stageBarsHTML +=
          '<div class="ak-bar-row ak-tap" role="button" tabindex="0" data-ak-drill="' + esc('stage:' + entry[0]) + '">' +
            '<div class="ak-bar-label" title="' + esc(label) + '">' + esc(label) + '</div>' +
            '<div class="ak-bar-track">' +
              '<div class="ak-bar-fill" style="width:' + widthPct + '%;background:' + color + ';">' + count + '</div>' +
            '</div>' +
            '<div class="ak-bar-count">' + pct(count, m.totalLeads) + '%</div>' +
          '</div>';
      });
    }

    // Build source bars
    var sourceBarsHTML = '';
    if (sourceEntries.length === 0) {
      sourceBarsHTML = '<div class="nbd-empty"><div class="ne-icon">📊</div><div class="ne-msg">No source data yet</div></div>';
    } else {
      sourceEntries.slice(0, 8).forEach(function (entry) {
        var label = entry[0];
        var count = entry[1];
        var widthPct = Math.max(Math.round((count / maxSource) * 100), 4);
        sourceBarsHTML +=
          '<div class="ak-bar-row ak-tap" role="button" tabindex="0" data-ak-drill="' + esc('source:' + entry[0]) + '">' +
            '<div class="ak-bar-label" title="' + esc(label) + '">' + esc(label) + '</div>' +
            '<div class="ak-bar-track">' +
              '<div class="ak-bar-fill" style="width:' + widthPct + '%;background:var(--orange,#BD5728);">' + count + '</div>' +
            '</div>' +
            '<div class="ak-bar-count">' + pct(count, m.totalLeads) + '%</div>' +
          '</div>';
      });
    }

    // Build monthly trend chart
    var trendChartHTML = '';
    if (trendEntries.length === 0) {
      trendChartHTML = '<div class="nbd-empty"><div class="ne-msg">No trend data yet</div></div>';
    } else {
      trendEntries.forEach(function (entry) {
        var mk = entry[0];
        var d = entry[1];
        var leadH = Math.max(Math.round((d.leads / maxTrendLeads) * 100), 2);
        var revH = maxTrendRev > 0 ? Math.max(Math.round((d.revenue / maxTrendRev) * 100), 2) : 2;
        trendChartHTML +=
          '<div class="ak-chart-col">' +
            '<div class="ak-chart-val">' + d.leads + '</div>' +
            '<div class="ak-chart-bar-wrap">' +
              '<div class="ak-chart-bar" style="height:' + leadH + '%;background:var(--blue,#4E9BF5);opacity:.8;" title="' + d.leads + ' leads"></div>' +
              '<div class="ak-chart-bar" style="height:' + revH + '%;background:var(--green,#2ECC8A);opacity:.7;" title="' + formatCurrency(d.revenue) + ' revenue"></div>' +
            '</div>' +
            '<div class="ak-chart-lbl">' + monthLabel(mk) + '</div>' +
          '</div>';
      });
    }

    // ── Expense / supplier-spend section (only when expenses exist) ──
    var marginColor = m.expGrossMargin == null ? 'var(--t,#fff)'
      : m.expGrossMargin >= 40 ? 'var(--green,#2ECC8A)'
      : m.expGrossMargin >= 25 ? 'var(--orange,#BD5728)' : 'var(--red,#E5484D)';
    // A tile or bar is tappable only when its list was built for this person (D6).
    function tap(key, cls) {
      return m.drill && m.drill[key] ? 'data-ak-drill="' + esc(key) + '" role="button" tabindex="0" class="' + cls + ' ak-tap"' : 'class="' + cls + '"';
    }
    var supplierBarsHTML = '';
    var maxSup = (m.expSupplierLeaderboard[0] && m.expSupplierLeaderboard[0].cents) || 1;
    m.expSupplierLeaderboard.forEach(function (s) {
      var w = Math.max(Math.round((s.cents / maxSup) * 100), 4);
      var pctTotal = m.expTotalDollars > 0 ? Math.round((s.cents / 100) / m.expTotalDollars * 100) : 0;
      supplierBarsHTML +=
        '<div ' + tap('supplier:' + s.key, 'ak-bar-row') + '>' +
          '<div class="ak-bar-label" title="' + esc(s.supplier) + '">' + esc(s.supplier) + '</div>' +
          '<div class="ak-bar-track"><div class="ak-bar-fill" style="width:' + w + '%;background:var(--orange,#BD5728);">' + formatCurrency(s.cents / 100) + '</div></div>' +
          '<div class="ak-bar-count">' + pctTotal + '%</div>' +
        '</div>';
    });
    var expenseSectionHTML = m.expTotalDollars > 0 ? (
      '<div class="ak-grid">' +
        '<div ' + tap('cogs', 'ak-card blue') + '>' +
          '<div class="ak-lbl">Total COGS</div>' +
          '<div class="ak-val blue">' + formatCurrency(m.expDirectDollars) + '</div>' +
          '<div class="ak-sub">direct job costs · ' + formatCurrency(m.expTotalDollars) + ' all spend</div>' +
        '</div>' +
        '<div ' + tap('margin', 'ak-card') + '>' +
          '<div class="ak-lbl">Gross Margin <span style="opacity:.55;font-weight:normal;">(won jobs)</span></div>' +
          '<div class="ak-val" style="color:' + marginColor + '">' + (m.expGrossMargin == null ? '—' : m.expGrossMargin + '%') + '</div>' +
          '<div class="ak-sub">' + m.expCostedJobs + ' of ' + m.expWonJobs + ' won jobs costed · before overhead</div>' +
        '</div>' +
        '<div ' + tap('spendmonth', 'ak-card orange') + '>' +
          '<div class="ak-lbl">Spend This Month</div>' +
          '<div class="ak-val orange">' + formatCurrency(m.expMonthDollars) + '</div>' +
          '<div class="ak-sub">materials, subs, overhead</div>' +
        '</div>' +
        '<div ' + tap('overhead', 'ak-card') + '>' +
          '<div class="ak-lbl">Overhead</div>' +
          '<div class="ak-val" style="color:var(--t,#fff)">' + formatCurrency(m.expOverheadDollars) + '</div>' +
          '<div class="ak-sub">operating costs (not per-job)</div>' +
        '</div>' +
      '</div>' +
      '<div class="ak-panel">' +
        '<div class="ak-panel-hdr">💰 Spend by Supplier</div>' +
        '<div class="ak-panel-body">' + supplierBarsHTML + '</div>' +
      '</div>'
    ) : '';

    el.innerHTML =
      '<div class="ak-wrap">' +

        // ── Top KPI cards ──
        '<div class="ak-grid">' +
          '<div data-ak-drill="revenue" role="button" tabindex="0" class="ak-card ak-tap green">' +
            '<div class="ak-lbl">Total Revenue</div>' +
            '<div class="ak-val green">' + formatCurrency(m.totalRevenue) + '</div>' +
            '<div class="ak-sub">from ' + m.revenueInvoiceCount + (m.revenueInvoiceCount === 1 ? ' invoice' : ' invoices') + (m.monthRevenue > 0 ? ' · ' + formatCurrency(m.monthRevenue) + ' this month' : '') + '</div>' +
          '</div>' +
          '<div data-ak-drill="pipeline" role="button" tabindex="0" class="ak-card ak-tap blue">' +
            '<div class="ak-lbl">Pipeline Value</div>' +
            '<div class="ak-val blue">' + formatCurrency(m.pipelineValue) + '</div>' +
            '<div class="ak-sub">' + m.activeLeadCount + ' active leads</div>' +
          '</div>' +
          '<div data-ak-drill="conversion" role="button" tabindex="0" class="ak-card ak-tap orange">' +
            '<div class="ak-lbl">Conversion Rate <span style="opacity:.55;font-weight:normal;">(all-time)</span></div>' +
            '<div class="ak-val orange">' + (m.conversionRate == null ? '—' : m.conversionRate + '%') + '</div>' +
            '<div class="ak-sub">' + m.wonCount + ' won / ' + (m.wonCount + m.lostCount) + ' decided</div>' +
          '</div>' +
          '<div data-ak-drill="avgdeal" role="button" tabindex="0" class="ak-card ak-tap cyan">' +
            '<div class="ak-lbl">Avg Deal Size</div>' +
            '<div class="ak-val cyan">' + formatCurrency(m.avgDealSize) + '</div>' +
            '<div class="ak-sub">' + m.avgDealCount + (m.avgDealCount === 1 ? ' closed deal' : ' closed deals') + '</div>' +
          '</div>' +
        '</div>' +

        // ── Secondary KPIs ──
        '<div class="ak-grid">' +
          '<div data-ak-drill="estimates" role="button" tabindex="0" class="ak-card ak-tap">' +
            '<div class="ak-lbl">Estimates</div>' +
            '<div class="ak-val" style="color:var(--t,#fff)">' + m.totalEstimates + '</div>' +
            '<div class="ak-sub">Avg value ' + formatCurrency(m.avgEstimateValue) + '</div>' +
          '</div>' +
          '<div data-ak-drill="knocks" role="button" tabindex="0" class="ak-card ak-tap">' +
            '<div class="ak-lbl">D2D Knocks</div>' +
            '<div class="ak-val" style="color:var(--t,#fff)">' + formatNum(m.totalKnocks) + '</div>' +
            '<div class="ak-sub">' + m.appointments + ' appointments · ' + m.knockToAppt + '% set rate</div>' +
          '</div>' +
          '<div data-ak-drill="photos" role="button" tabindex="0" class="ak-card ak-tap">' +
            '<div class="ak-lbl">Photos</div>' +
            '<div class="ak-val" style="color:var(--t,#fff)">' + formatNum(m.totalPhotos) + '</div>' +
            '<div class="ak-sub">' + m.photoPerLead + ' per lead · ' + m.leadsWithPhotos + ' leads documented</div>' +
          '</div>' +
          '<div data-ak-drill="unpaid" role="button" tabindex="0" class="ak-card ak-tap red">' +
            '<div class="ak-lbl">Unpaid Invoices</div>' +
            '<div class="ak-val red">' + formatCurrency(m.unpaidAmount) + '</div>' +
            '<div class="ak-sub">' + m.unpaidCount + ' outstanding</div>' +
          '</div>' +
        '</div>' +

        // ── Expenses / supplier spend (only when expenses exist) ──
        expenseSectionHTML +

        // ── Monthly Trend ──
        '<div class="ak-panel">' +
          '<div class="ak-panel-hdr">📈 Monthly Trend (6 Months)</div>' +
          '<div class="ak-panel-body">' +
            '<div style="display:flex;gap:16px;margin-bottom:8px;font-size:10px;color:var(--m,#8892A4)">' +
              '<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--blue,#4E9BF5);vertical-align:middle;margin-right:4px"></span>New Leads</span>' +
              '<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--green,#2ECC8A);vertical-align:middle;margin-right:4px"></span>Revenue</span>' +
            '</div>' +
            '<div class="ak-chart">' + trendChartHTML + '</div>' +
          '</div>' +
        '</div>' +

        // ── Two column: Stage + Source ──
        '<div class="ak-cols">' +
          '<div class="ak-panel">' +
            '<div class="ak-panel-hdr">📊 Leads by Stage</div>' +
            '<div class="ak-panel-body">' + stageBarsHTML + '</div>' +
          '</div>' +
          '<div class="ak-panel">' +
            '<div class="ak-panel-hdr">🎯 Leads by Source</div>' +
            '<div class="ak-panel-body">' + sourceBarsHTML + '</div>' +
          '</div>' +
        '</div>' +

      '</div>';
  }

  // ── Doors Verified KPI (D2D address data quality) ──
  // Appended to the Home KPI row after renderKPIRow(). computeKPIs()/renderKPIRow()
  // are synchronous and don't load knocks, so this fetches its own (owner-scoped,
  // no composite index) and only shows the card when the rep actually canvasses.
  async function renderDoorsVerifiedCard() {
    const grid = document.querySelector('#kpiRow .kpi-grid');
    if (!grid || document.getElementById('kpi-doors-verified')) return;
    const db = window._db || window.db;
    const uid = window._user && window._user.uid;
    let knocks = Array.isArray(window._knocks) ? window._knocks : null;
    if (!knocks && db && uid && window.getDocs && window.collection && window.query && window.where) {
      try {
        const snap = await window.getDocs(
          window.query(window.collection(db, 'knocks'), window.where('userId', '==', uid)));
        knocks = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
        window._knocks = knocks; // cache for reports/analytics
      } catch (e) { knocks = []; }
    }
    knocks = knocks || [];
    // Dedupe to the most-recent knock per address (mirrors D2D getAddressQuality).
    const latest = Object.create(null); // an address is user text: "constructor" is a door too
    knocks.forEach(function (k) {
      if (!k.address) return;
      const key = String(k.address).toLowerCase().trim().replace(/\s+/g, ' '); // match D2D normalizeAddress
      const c = k.createdAt;
      const ms = c && c.seconds ? c.seconds * 1000 : (c instanceof Date ? c.getTime() : (typeof c === 'number' ? c : 0));
      if (!latest[key] || ms > latest[key]._ms) { k._ms = ms; latest[key] = k; }
    });
    const doors = Object.keys(latest).map(function (k) { return latest[k]; });
    const total = doors.length;
    if (total === 0) return; // no D2D activity → no card
    const verified = doors.filter(function (k) { return k.addrConfidence === 'verified'; }).length;
    const pct = Math.round((verified / total) * 100);
    const accent = pct >= 80 ? 'var(--green,#2ECC8A)' : pct >= 50 ? 'var(--gold,#D4A017)' : 'var(--orange,#BD5728)';
    grid.insertAdjacentHTML('beforeend',
      '<div class="kpi-card" id="kpi-doors-verified" data-ak-action="goTo" data-ak-target="d2d" role="button" ' +
        'title="Open Door-to-Door" style="cursor:pointer;border-left:3px solid ' + accent + ';">' +
        '<div class="kpi-icon">📍</div>' +
        '<div class="kpi-data">' +
          '<div class="kpi-value">' + pct + '%</div>' +
          '<div class="kpi-label">Doors Verified</div>' +
          '<div class="kpi-sub">' + verified + ' of ' + total + ' addresses</div>' +
        '</div>' +
      '</div>');
  }

  // ── Owner Command Center (D2D→revenue attribution + rep leaderboard + funnel) ──
  // Appended to the board Analytics view. Leads minted from D2D carry
  // source:'Door-to-Door' + d2dKnockId (the link back to the knock); leads DON'T
  // carry repName, so revenue is attributed to a rep by joining lead.d2dKnockId
  // → knock.repName. Own-uid data for a solo owner == the whole company.
  function _isConvo(dispo) {
    const D = (window.D2D && window.D2D.DISPOSITIONS) || (window._D2DState && window._D2DState.DISPOSITIONS);
    // DISPOSITIONS loaded → an unknown/blank key is NOT a conversation.
    if (D) return !!(D[dispo] && D[dispo].contact);
    return !!dispo && !['not_home', 'revisit', 'left_material', 'vacant', 'do_not_knock', 'cold_dead'].includes(dispo);
  }
  let _ccRendering = false;
  async function renderD2DCommandCenter(el) {
    if (!el || _ccRendering || document.getElementById('ak-d2d-cc')) return;
    const c = window._userClaims || {};
    const isBoss = c.owner === true || c.role === 'admin' || c.role === 'company_admin' || c.role === 'manager' || window._role === 'admin';
    if (!isBoss) return;
    _ccRendering = true;
    try {
      const leads = Array.isArray(window._leads) ? window._leads : [];
      // Pattern test, not equality: the same act was written as 'Door-to-Door'
      // (d2d-tracker), 'Door Knock' (maps-overlays) and 'door_knock' (an old
      // import). 'Door Knock' is canonical as of 2026-09-06 and the data is
      // normalized, but matching loosely costs nothing and stops a stray
      // spelling from an import or a restored backup emptying this panel.
      const _isDoorKnock = (src) => {
        const s = String(src || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
        return s === 'door knock' || s === 'door to door' || s === 'd2d';
      };
      const d2dLeads = leads.filter(l => _isDoorKnock(l.source) || l.d2dKnockId);

      // Knocks: for a manager/admin the leads book is company-wide, but
      // window._knocks is own-uid only — so the rep-attribution join needs every
      // rep's knocks. Only admin/manager can read company knocks per the rules;
      // anyone else (owner-of-own-data, viewer) uses their own set and unmatched
      // revenue lands in an explicit 'Unattributed' bucket (keeps the leaderboard
      // total equal to the headline). Solo owner: own == whole company.
      let knocks = Array.isArray(window._knocks) ? window._knocks : [];
      // company_admin (the tenant owner) too: the /knocks rule is isCompanyStaff
      // (company_admin OR manager). Excluding it left an owner's board built
      // from their OWN knocks only — teammates' D2D revenue fell into
      // "Unattributed" (CRM sweep R14, 2026-09-28).
      const canReadTeam = c.role === 'admin' || c.role === 'company_admin' || c.role === 'manager' || window._role === 'admin';
      if (canReadTeam && c.companyId && window._db && window.getDocs && window.collection && window.query && window.where) {
        try {
          const snap = await window.getDocs(window.query(window.collection(window._db, 'knocks'), window.where('companyId', '==', c.companyId)));
          knocks = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
        } catch (e) { /* permission/network — keep own-uid knocks */ }
      }
      if (!knocks.length && !d2dLeads.length) return;      // no D2D activity
      if (document.getElementById('ak-d2d-cc')) return;    // re-check after await

      const knockById = Object.create(null);
      knocks.forEach(k => { knockById[k.id] = k; });
      const wonD2D = d2dLeads.filter(_isWon);
      const d2dRevenue = wonD2D.reduce((s, l) => s + (_kpiMoney(l.jobValue)), 0);

      // Funnel counts are UNIQUE-DOOR based so stages stay monotonic (a door that
      // reached a stage counts once), matching the deduped Doors denominator.
      const norm = (a) => String(a || '').toLowerCase().trim().replace(/\s+/g, ' ');
      const doorSet = new Set(), convoSet = new Set(), apptSet = new Set(), convertedSet = new Set();
      knocks.forEach(k => {
        const key = norm(k.address); if (!key) return;
        doorSet.add(key);
        if (_isConvo(k.disposition)) convoSet.add(key);
        if (k.disposition === 'appointment') apptSet.add(key);
        if (k.convertedToLead) convertedSet.add(key);
      });
      const uniqDoors = doorSet.size, convos = convoSet.size, appts = apptSet.size, converted = convertedSet.size, won = wonD2D.length;

      // One row per REP (the knock's owner uid), named from the company
      // roster. Keying by the free-text repName split one person into
      // "Casey ZZ_QA" (knocks that carried a name) and "You" (knocks that
      // didn't), and credited a teammate's unnamed knocks to the viewer
      // (CRM sweep R14, 2026-09-28). A won lead whose knock isn't loaded is
      // credited to the lead's owner; only a lead with neither is Unattributed.
      if (window.NBDTeamNames) { try { await window.NBDTeamNames.load(); } catch (_) {} }
      const byRep = {};
      const _repKey = (uid, repName) => uid ? 'u:' + uid : (repName ? 'n:' + repName : 'unattributed');
      const bump = (key, uid, repName) => byRep[key] || (byRep[key] = { uid: uid || null, repName: repName || '', knocks: 0, appts: 0, converted: 0, revenue: 0 });
      knocks.forEach(k => {
        const key = _repKey(k.userId, k.repName);
        const s = bump(key, k.userId, k.repName);
        if (!s.repName && k.repName) s.repName = k.repName;
        s.knocks++; if (k.disposition === 'appointment') s.appts++; if (k.convertedToLead) s.converted++;
      });
      wonD2D.forEach(l => {
        const k = knockById[l.d2dKnockId];
        const uid = (k && k.userId) || l.userId || null;
        const nm = (k && k.repName) || '';
        bump(_repKey(uid, nm), uid, nm).revenue += _kpiMoney(l.jobValue);
      });
      const _me = window._user && window._user.uid;
      const _nameOf = (r) => (window.NBDTeamNames && r.uid && window.NBDTeamNames.nameFor(r.uid))
        || r.repName || (r.uid && r.uid === _me ? 'You' : (r.uid ? 'Teammate' : 'Unattributed'));
      const reps = Object.keys(byRep).map(key => Object.assign({ name: _nameOf(byRep[key]) }, byRep[key])).sort((a, b) => b.revenue - a.revenue || b.appts - a.appts);

      const fmt$ = (n) => '$' + Math.round(n).toLocaleString();
      const clampPct = (n, d) => d > 0 ? Math.min(100, Math.round(n / d * 100)) : 0;
      // Monotonic by construction: converted ⊆ conversations ⊆ doors, won ⊆
      // converted. (Appointments live in the card row, not here — they're not a
      // strict funnel stage between conversation and conversion.)
      const funnel = [
        { label: 'Doors', val: uniqDoors, color: 'var(--m,#6B7280)' },
        { label: 'Conversations', val: convos, color: 'var(--gold,#D4A017)' },
        { label: 'Converted to Lead', val: converted, color: 'var(--purple,#9B6DFF)' },
        { label: 'Won', val: won, color: 'var(--green,#2ECC8A)' }
      ];
      const maxF = Math.max.apply(null, funnel.map(f => f.val).concat([1])); // scale to the LARGEST stage — never overflow
      const maxRepRev = Math.max.apply(null, reps.map(r => r.revenue).concat([1]));

      const html =
        '<div id="ak-d2d-cc">' +
          '<div class="ak-panel"><div class="ak-panel-hdr">🚪 Door-to-Door Command Center</div><div class="ak-panel-body">' +
            '<div class="ak-grid">' +
              '<div class="ak-card blue"><div class="ak-lbl">Doors Knocked</div><div class="ak-val">' + uniqDoors.toLocaleString() + '</div><div class="ak-sub">' + convos.toLocaleString() + ' conversations</div></div>' +
              '<div class="ak-card cyan"><div class="ak-lbl">Appointments</div><div class="ak-val">' + appts.toLocaleString() + '</div><div class="ak-sub">' + clampPct(appts, uniqDoors) + '% of doors</div></div>' +
              '<div class="ak-card orange"><div class="ak-lbl">D2D Leads Won</div><div class="ak-val">' + won.toLocaleString() + '</div><div class="ak-sub">' + converted.toLocaleString() + ' doors converted</div></div>' +
              '<div class="ak-card green"><div class="ak-lbl">D2D Booked</div><div class="ak-val">' + fmt$(d2dRevenue) + '</div><div class="ak-sub">' + (won > 0 ? 'projected · ' + fmt$(d2dRevenue / won) + ' avg won job' : 'projected · won door-knock jobs') + '</div></div>' +
            '</div>' +
            '<div style="font-weight:700;font-size:12px;color:var(--m);text-transform:uppercase;letter-spacing:.05em;margin:14px 0 8px;">Conversion Funnel</div>' +
            funnel.map(f => {
              const w = Math.max(f.val / maxF * 100, f.val > 0 ? 4 : 0);
              return '<div class="ak-bar-row"><div class="ak-bar-label">' + f.label + '</div>' +
                '<div class="ak-bar-track"><div class="ak-bar-fill" style="width:' + w + '%;background:' + f.color + ';"></div></div>' +
                '<div class="ak-bar-count">' + f.val.toLocaleString() + '</div></div>';
            }).join('') +
          '</div></div>' +
          '<div class="ak-panel"><div class="ak-panel-hdr">🏆 Rep Leaderboard (Door-to-Door)</div><div class="ak-panel-body">' +
            (reps.length ? reps.slice(0, 10).map((r, i) => {
              const w = Math.max(r.revenue / maxRepRev * 100, r.revenue > 0 ? 4 : 2);
              return '<div class="ak-bar-row"><div class="ak-bar-label">' + (i + 1) + '. ' + esc(r.name) + '</div>' +
                '<div class="ak-bar-track"><div class="ak-bar-fill" style="width:' + w + '%;background:var(--green,#2ECC8A);"></div></div>' +
                '<div class="ak-bar-count" title="' + r.knocks + ' knocks · ' + r.appts + ' appts">' + fmt$(r.revenue) + '</div></div>';
            }).join('') : '<div class="ak-sub">No rep activity yet.</div>') +
          '</div></div>' +
        '</div>';
      el.insertAdjacentHTML('beforeend', html);
    } finally { _ccRendering = false; }
  }

  // ── Public API ──
  window.renderKPIRow = renderKPIRow;
  window.renderD2DCommandCenter = renderD2DCommandCenter;
  window.computeKPIs = computeKPIs;

  window.AnalyticsKPI = {
    init: function () {
      // no-op — data is fetched on render
    },
    render: function (containerId) {
      renderAnalyticsDashboard(containerId || 'analyticsContainer');
    },
    refresh: function (containerId) {
      _analyticsCache.loaded = false;
      renderAnalyticsDashboard(containerId || 'analyticsContainer');
    },
    openDrill: openDrill,
    // Open the same sheet for a list another screen built (the Leaderboard's rep rows).
    openDrillData: function (key, d) { if (!d || !d.rows) return; _lastDrill[key] = d; openDrill(key); },
    closeDrill: closeDrill,
    // Exposed for unit testing the (pure) metric computation.
    _test: { computeFullAnalytics: computeFullAnalytics }
  };

  // Globals Tranche 3 T3-C (2026-09-18): renderDoorsVerifiedCard is
  // registry-only — its one caller is dashboard-bootstrap.module.js's
  // loadLeads KPI-row timer, which reads it off __NBD_CALL_REGISTRY.
  window.__NBD_CALL_REGISTRY = window.__NBD_CALL_REGISTRY || Object.create(null);
  Object.assign(window.__NBD_CALL_REGISTRY, { renderDoorsVerifiedCard: renderDoorsVerifiedCard });

})();


(function () {
  if (window._NBD_AK_DELEGATE) return;
  window._NBD_AK_DELEGATE = true;
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var tap = ev.target.closest && ev.target.closest('.ak-tap[data-ak-drill]');
    if (tap && window.AnalyticsKPI && window.AnalyticsKPI.openDrill) { ev.preventDefault(); window.AnalyticsKPI.openDrill(tap.dataset.akDrill); }
  });
  // A stage list opens the CRM already filtered to that stage (the CRM's own
  // filterByStage). The CRM script may still be loading, so try for a few seconds.
  function openStageFiltered(stage) {
    var tries = 0;
    (function go() {
      if (typeof window.filterByStage === 'function') { window.filterByStage(stage); return; }
      if (++tries < 20) setTimeout(go, 250);
    })();
  }
  // D4 (2026-12-10): the page the sheet's button opens starts at the top. A phone
  // scrolls the document, a desktop the view's .view-scroll; goTo() keeps both.
  function toTop(tg) {
    try { window.scrollTo(0, 0); } catch (e) {}
    var se = document.scrollingElement;
    if (se) se.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
    var v = document.getElementById('view-' + tg), s = v && v.querySelector('.view-scroll');
    if (v) v.scrollTop = 0;
    if (s) s.scrollTop = 0;
  }
  // The phone's Back button changes the route: the sheet goes with the page it opened on.
  window.addEventListener('hashchange', function () { if (document.getElementById('akDrill') && window.AnalyticsKPI) window.AnalyticsKPI.closeDrill(); });
  document.addEventListener('click', function (ev) {
    var AK = window.AnalyticsKPI || {};
    var dr = ev.target.closest && ev.target.closest('[data-ak-dr]');
    if (dr || (ev.target.classList && ev.target.classList.contains('ak-dr-back'))) {
      if (dr && dr.dataset.akDr === 'go' && typeof window.goTo === 'function') { var tg = dr.dataset.akTarget, stg = dr.dataset.akStage; AK.closeDrill(); window.goTo(tg); toTop(tg); if (stg) openStageFiltered(stg); }
      else AK.closeDrill();
      return;
    }
    var tap = ev.target.closest && ev.target.closest('[data-ak-drill]');
    if (tap) { if (AK.openDrill) AK.openDrill(tap.dataset.akDrill); return; }
    var t = ev.target.closest && ev.target.closest('[data-ak-action]');
    if (!t) return;
    var action = t.dataset.akAction;
    if (action === 'goTo') {
      var target = t.dataset.akTarget;
      if (target && typeof window.goTo === 'function') window.goTo(target);
      return;
    }
    if (action === 'scrollToFollowUps') {
      // The follow-up alerts live inside the CRM view (#followUpAlertsWrap,
      // rendered by renderLeads) — scrolling in place from the dash view
      // targeted an element in a hidden (or not-yet-hydrated) view and did
      // nothing. Navigate to the CRM first; clear the session dismiss flag
      // because this tap is an explicit "show me" request; then scroll once
      // the kanban render has run (same 200ms-class delay as filterByStage).
      try { localStorage.removeItem('nbd_crm_followup_hidden'); } catch (e) {}
      if (typeof window.goTo === 'function') window.goTo('crm');
      setTimeout(function () {
        // Registry-only (crm-portal-bridge.js, Globals Tranche 3 T3-C).
        var _nbdReg = window.__NBD_CALL_REGISTRY;
        if (_nbdReg && typeof _nbdReg.scrollToFollowUps === 'function') _nbdReg.scrollToFollowUps();
      }, 300);
    }
  });
})();
