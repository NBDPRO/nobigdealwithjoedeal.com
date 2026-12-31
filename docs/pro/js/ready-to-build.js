/* ══════════════════════════════════════════════════════════════════════
   ready-to-build.js — the "Ready to build" check on customer.html
   (2026-12-17, game plan row 56: sale-to-cash bottlenecks).

   On a SOLD job (contract signed, before the install starts) one card lists
   what must be in place before the crew is scheduled, each line done /
   missing, read from data the CRM already keeps:
     contract  — the signed contract is on file (lead.contractFiledAt, the
                 gate field the contract's e-signing stamps)
     deposit   — deposit-rule.js decides what is due before the build (never
                 re-derived here); "none due" (a small cash job, a Kentucky
                 insurance job) counts as ready; otherwise the payments on
                 this job's invoices must reach it
     finance   — finance jobs only: lender and loan amount on the lead
     color     — the shingle / siding color the homeowner picked
                 (lead.jobColorChoice, new, written only when the rep types
                 it; an existing lead.shingleColor / sidingColor counts too)
     permit    — production-logic.js permitState: pulled (with its date) or
                 not needed; neither = not answered = missing
     hoa       — only when the rep marks the job as needing HOA approval
                 (lead.hoaApprovalNeeded / lead.hoaApprovedAt, new)
     materials — a material order placed (the Production card's orders), or
                 the job's stage already at Materials Ordered or later
   It shows the days since signing and flags a job signed more than 7 days
   ago with something still missing. It WARNS ONLY: no stage move, invoice,
   schedule or send is ever held, and nothing goes to a customer.

   Dark: the client flag readyToBuildCheck (feature_flags, absent = off).
   customer-checklist.js loads this file on demand, only with the flag on and
   the panel on the page, so the customer page's boot does not grow by it.

   Pure part (module.exports for tests): isSoldJob, evaluate, pickEstimate,
   collectedCentsOf, colorPatch, hoaPatch. Browser part: render().
   ══════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var SOLD = { contract_signed: 1, job_created: 1, permit_pulled: 1, materials_ordered: 1, materials_delivered: 1, crew_scheduled: 1 };
  var MATERIALS_BY_STAGE = { materials_ordered: 1, materials_delivered: 1, crew_scheduled: 1 };
  var NOT_FINAL = { draft: 1, void: 1, voided: 1, cancelled: 1, canceled: 1 };
  var SIGNED_EST = { signed: 1, approved: 1, accepted: 1, won: 1 };
  var LATE_DAYS = 7;
  var DAY_MS = 86400000;
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function str(v) { return String(v == null ? '' : v).trim(); }
  function stageKey(lead) { return str(lead && (lead._stageKey || lead.stage)).toLowerCase().replace(/\s+/g, '_'); }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function toMs(v) {
    if (v == null || v === '') return 0;
    if (typeof v.toDate === 'function') { try { return v.toDate().getTime() || 0; } catch (e) { return 0; } }
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    if (v instanceof Date) return v.getTime() || 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (typeof v === 'string') return Date.parse(v) || 0;
    return 0;
  }
  // 'Dec 3' — a plain YYYY-MM-DD is read as that calendar day, never as UTC midnight.
  function day(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(v));
    if (m) return MON[Number(m[2]) - 1] + ' ' + Number(m[3]);
    var ms = toMs(v);
    if (!ms) return '';
    var d = new Date(ms);
    return MON[d.getMonth()] + ' ' + d.getDate();
  }

  function depositRule() {
    if (root && root.NBDDepositRule) return root.NBDDepositRule;
    if (typeof require === 'function') { try { return require('./deposit-rule.js'); } catch (e) { /* browser */ } }
    return null;
  }
  function production() {
    if (root && root.NBDProductionLogic) return root.NBDProductionLogic;
    if (typeof require === 'function') { try { return require('./production-logic.js'); } catch (e) { /* browser */ } }
    return null;
  }

  /** Sold, not installed yet: contract signed through crew scheduled. */
  function isSoldJob(lead) {
    if (!lead || lead.deleted === true) return false;
    return !!SOLD[stageKey(lead)];
  }

  /** The estimate the job was sold on: the primary one, else a signed one, else the first. */
  function pickEstimate(lead, estimates) {
    var list = (Array.isArray(estimates) ? estimates : []).filter(function (e) { return e && e.deleted !== true; });
    var id = lead && lead.primaryEstimateId;
    return (id && list.filter(function (e) { return e.id === id; })[0])
      || list.filter(function (e) { return SIGNED_EST[str(e.status).toLowerCase()]; })[0]
      || list[0] || null;
  }

  // The price recorded at signing (the Contract Signed gate asks for it).
  function priceOf(lead) {
    var l = lead || {};
    var order = l.jobType === 'insurance' ? [l.estimateAmount, l.jobValue]
      : l.jobType === 'finance' ? [l.jobValue, l.loanAmount, l.estimateAmount]
        : [l.jobValue, l.estimateAmount];
    for (var i = 0; i < order.length; i++) if (num(order[i]) > 0) return num(order[i]);
    return 0;
  }

  /** Money in on this job's invoices, in cents; null = not loaded. paymentsOf is NBDRevenue's. */
  function collectedCentsOf(invoices, paymentsOf) {
    if (!Array.isArray(invoices) || typeof paymentsOf !== 'function') return null;
    var cents = 0;
    invoices.forEach(function (inv) {
      if (!inv || inv.deleted === true || NOT_FINAL[str(inv.status).toLowerCase()]) return;
      (paymentsOf(inv) || []).forEach(function (p) { cents += Math.round(num(p && p.amount) * 100); });
    });
    return cents;
  }

  function row(key, label, state, value, hint) { return { key: key, label: label, state: state, value: value || '', hint: hint || '' }; }

  function depositRow(lead, ctx) {
    var R = depositRule();
    var label = 'Deposit';
    if (!R) return row('deposit', label, 'unknown', 'Checking the deposit rule…');
    var price = priceOf(lead);
    var est = pickEstimate(lead, ctx.estimates);
    var plan = null;
    try {
      if (est) {
        plan = R.fromEstimate(est, {
          lead: lead,
          total: price > 0 ? price : undefined,
          mode: (!est.mode && !est.jobMode && lead.jobType === 'insurance') ? 'insurance' : undefined
        });
      } else if (price > 0) {
        plan = R.compute({
          totalCents: R.toCents(price), mode: lead.jobType === 'insurance' ? 'insurance' : 'cash',
          deductible: lead.deductibleOrOwedByHO != null ? lead.deductibleOrOwedByHO : lead.deductible,
          address: lead.address || '', zip: lead.zip || '', state: lead.state || '', lead: lead
        });
      }
    } catch (e) { plan = null; }
    if (!plan || !(plan.totalCents > 0)) return row('deposit', label, 'todo', 'No job price on file', 'Add the job price (estimate or job value) so the deposit can be worked out');
    if (plan.addressHold) return row('deposit', label, 'todo', 'Property state is not clear', 'Correct the address, state and ZIP so the deposit can be worked out');
    if (plan.needsDeductible) return row('deposit', label, 'todo', 'Deductible not entered', 'Enter the deductible on the estimate to set the deposit');
    var due = plan.depositCents;
    var r;
    if (!(due > 0)) {
      r = row('deposit', label, 'done', 'None due before the build' + (plan.kyHold ? ' (Kentucky insurance job)' : ''));
    } else if (ctx.collectedCents == null) {
      r = row('deposit', label, 'unknown', R.fmtCents(due) + ' due · checking payments…');
    } else if (ctx.collectedCents >= due) {
      r = row('deposit', label, 'done', 'Collected (' + R.fmtCents(Math.max(0, ctx.collectedCents)) + ' of the ' + R.fmtCents(due) + ' deposit)');
    } else {
      r = row('deposit', label, 'todo', R.fmtCents(due) + ' due, ' + R.fmtCents(Math.max(0, ctx.collectedCents)) + ' collected', 'Record the deposit payment');
    }
    r.dueCents = due;
    return r;
  }

  /**
   * ctx: { estimates, collectedCents (null = not loaded), orders (null = not
   * loaded), nowMs }. A line that is still loading is "unknown": never done,
   * never counted as missing.
   */
  function evaluate(lead, ctx) {
    lead = lead || {};
    ctx = ctx || {};
    var P = production();
    var rows = [];
    rows.push(lead.contractFiledAt
      ? row('contract', 'Signed contract on file', 'done', 'Filed ' + day(lead.contractFiledAt))
      : row('contract', 'Signed contract on file', 'todo', '', 'Sign the contract and file it (Documents tab)'));
    rows.push(depositRow(lead, ctx));
    if (lead.jobType === 'finance') {
      rows.push(str(lead.financeCompany) && num(lead.loanAmount) > 0
        ? row('finance', 'Financing approved', 'done', str(lead.financeCompany))
        : row('finance', 'Financing approved', 'todo', '', 'Add the lender and the approved loan amount'));
    }
    var color = str(lead.jobColorChoice) || str(lead.shingleColor) || str(lead.sidingColor);
    rows.push(color
      ? row('color', 'Color picked', 'done', color)
      : row('color', 'Color picked', 'todo', '', 'Type the shingle or siding color the homeowner picked'));
    var ps = P ? P.permitState(lead) : (lead.permitNotRequired === true ? 'none' : (str(lead.permitFiledAt) ? 'filed' : 'todo'));
    rows.push(ps === 'filed'
      ? row('permit', 'Permit', 'done', 'Pulled ' + day(lead.permitFiledAt) + (str(lead.permitNumber) ? ' · #' + str(lead.permitNumber) : ''))
      : ps === 'none'
        ? row('permit', 'Permit', 'done', 'Not needed')
        : row('permit', 'Permit', 'todo', 'Not answered: needed? pulled?', 'Set it on the Production card: pulled (with the date) or not needed'));
    if (lead.hoaApprovalNeeded === true) {
      rows.push(lead.hoaApprovedAt
        ? row('hoa', 'HOA approval', 'done', 'Approved ' + day(lead.hoaApprovedAt))
        : row('hoa', 'HOA approval', 'todo', 'Needed, not approved yet', 'Mark it approved once the HOA signs off'));
    }
    var byStage = !!MATERIALS_BY_STAGE[stageKey(lead)];
    var orders = Array.isArray(ctx.orders) ? ctx.orders : null;
    var placed = orders && P ? P.summarizeOrders(orders).ordered : null;
    if (placed) rows.push(row('materials', 'Materials ordered', 'done', 'Ordered' + (placed.date ? ' ' + day(placed.date) : '') + (placed.store ? ' · ' + placed.store : '')));
    else if (byStage) rows.push(row('materials', 'Materials ordered', 'done', 'The job stage says ordered (no order logged)'));
    else if (orders === null) rows.push(row('materials', 'Materials ordered', 'unknown', 'Checking material orders…'));
    else rows.push(row('materials', 'Materials ordered', 'todo', '', 'Log the material order on the Production card'));

    var done = rows.filter(function (r) { return r.state === 'done'; }).length;
    var missing = rows.filter(function (r) { return r.state === 'todo'; }).length;
    var signedMs = toMs(lead.contractSignedAt) || toMs(lead.contractFiledAt) || toMs(lead.closedAt) || 0;
    var nowMs = typeof ctx.nowMs === 'number' ? ctx.nowMs : Date.now();
    var days = signedMs ? Math.max(0, Math.floor((nowMs - signedMs) / DAY_MS)) : null;
    return {
      rows: rows, done: done, missing: missing, total: rows.length, ready: done === rows.length,
      signedMs: signedMs || null, days: days, late: days != null && days > LATE_DAYS && missing > 0
    };
  }

  /** The color box → a lead patch, or null when nothing changes (no write). */
  function colorPatch(text, lead) {
    var v = str(text).slice(0, 120);
    var cur = str(lead && lead.jobColorChoice);
    if (v === cur) return null;
    return { jobColorChoice: v };
  }

  /** The HOA buttons → a lead patch, or null. */
  function hoaPatch(action, nowIso) {
    if (action === 'need') return { hoaApprovalNeeded: true };
    if (action === 'notneeded') return { hoaApprovalNeeded: false, hoaApprovedAt: '' };
    if (action === 'approved') return { hoaApprovedAt: nowIso };
    if (action === 'undo') return { hoaApprovedAt: '' };
    return null;
  }

  var api = {
    isSoldJob: isSoldJob, evaluate: evaluate, pickEstimate: pickEstimate, collectedCentsOf: collectedCentsOf,
    colorPatch: colorPatch, hoaPatch: hoaPatch, LATE_DAYS: LATE_DAYS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root) return;
  root.NBDReadyToBuild = api;

  // ═══ browser ═══════════════════════════════════════════════════════════
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  var CSS = '/pro/css/ready-to-build.css?v=1';
  var S = { ordersFor: null, orders: null, ordersAsked: null, invoicesAsked: false, opts: null };

  function canWrite() { return str((root._userClaims || {}).role).toLowerCase() !== 'viewer'; }
  function leadId(lead) { return (lead && lead.id) || root._customerId || null; }

  function invoicesFor(lead) {
    var Rv = root.NBDRevenue;
    var all = Rv && typeof Rv.cached === 'function' ? Rv.cached() : null;
    if (!Array.isArray(all)) {
      if (Rv && typeof Rv.loadInvoices === 'function' && !S.invoicesAsked) {
        S.invoicesAsked = true;
        Rv.loadInvoices().then(function () { api.render(); }, function () {});
      }
      return null;
    }
    var id = leadId(lead);
    var jobId = typeof lead.activeJobId === 'string' ? lead.activeJobId : '';
    return all.filter(function (inv) { return inv && inv.leadId === id && !(jobId && inv.jobId && inv.jobId !== jobId); });
  }

  function ordersFor(lead) {
    var id = leadId(lead);
    var Pr = root.NBDProduction;
    var st = Pr && Pr._state;
    if (st && st.loadedFor === id && Array.isArray(st.orders)) return st.orders;
    if (S.ordersFor === id && Array.isArray(S.orders)) return S.orders;
    if (Pr && typeof Pr.loadOrders === 'function' && S.ordersAsked !== id) {
      S.ordersAsked = id;
      Pr.loadOrders(id, lead).then(function (list) { S.ordersFor = id; S.orders = Array.isArray(list) ? list : []; api.render(); }, function () {});
    }
    return null;
  }

  function rowHtml(r) {
    var mark = r.state === 'done' ? '✓' : (r.state === 'unknown' ? '…' : '○');
    var sr = r.state === 'done' ? 'Done: ' : (r.state === 'unknown' ? 'Loading: ' : 'Missing: ');
    var value = r.value ? ' <span class="rtb-val">' + esc(r.value) + '</span>' : '';
    var hint = r.state === 'todo' && r.hint ? ' <span class="rtb-hint">— ' + esc(r.hint) + '</span>' : '';
    return '<div class="rtb-row rtb-' + r.state + '"><span class="rtb-mark" aria-hidden="true">' + mark + '</span>' +
      '<span><span class="rtb-sr">' + sr + '</span>' + esc(r.label) + value + hint + '</span></div>';
  }

  function editHtml(lead) {
    if (!canWrite()) return '';
    var h = '<form class="rtb-form" data-rtb-form="color">' +
      '<label class="rtb-lbl" for="rtbColor">Color picked (shingle / siding)</label>' +
      '<div class="rtb-line"><input id="rtbColor" class="rtb-in" type="text" maxlength="120" autocomplete="off" value="' + esc(str(lead.jobColorChoice)) + '">' +
      '<button type="submit" class="rtb-btn">Save color</button></div></form>';
    var hoa;
    if (lead.hoaApprovalNeeded !== true) hoa = '<button type="button" class="rtb-btn rtb-quiet" data-rtb-hoa="need">This job needs HOA approval</button>';
    else if (!lead.hoaApprovedAt) hoa = '<button type="button" class="rtb-btn" data-rtb-hoa="approved">Mark HOA approved</button>' +
      '<button type="button" class="rtb-btn rtb-quiet" data-rtb-hoa="notneeded">No HOA approval needed</button>';
    else hoa = '<button type="button" class="rtb-btn rtb-quiet" data-rtb-hoa="undo">Undo HOA approved</button>';
    return h + '<div class="rtb-actions">' + hoa + '</div>';
  }

  async function save(patch) {
    var id = leadId(root._currentLead);
    if (!patch || !id || !canWrite()) return;
    if (!(root.updateDoc && root.doc && root.db)) { if (typeof root.showToast === 'function') root.showToast('Not connected yet — try again in a moment', 'error'); return; }
    var write = Object.assign({}, patch, { updatedAt: typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date() });
    try {
      await root.updateDoc(root.doc(root.db, 'leads', id), write);
      [root._currentLead, root._leadDoc].forEach(function (l) { if (l) Object.assign(l, patch); });
      var ll = (root._leads || []).filter(function (x) { return x && x.id === id; })[0];
      if (ll) Object.assign(ll, patch);
      if (typeof root.showToast === 'function') root.showToast('Saved', 'success');
    } catch (e) {
      if (typeof root.showToast === 'function') root.showToast('Could not save — try again', 'error');
    }
    api.render();
  }

  function bind(panel) {
    if (panel.__rtbBound) return;
    panel.__rtbBound = true;
    panel.addEventListener('submit', function (ev) {
      var f = ev.target && ev.target.closest ? ev.target.closest('[data-rtb-form="color"]') : null;
      if (!f) return;
      ev.preventDefault();
      var input = root.document.getElementById('rtbColor');
      var patch = colorPatch(input ? input.value : '', root._currentLead || {});
      if (patch) save(patch);
    });
    panel.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-rtb-hoa]') : null;
      if (!b) return;
      var patch = hoaPatch(b.getAttribute('data-rtb-hoa'), new Date().toISOString());
      if (patch) save(patch);
    });
  }

  api.render = function (lead, opts) {
    var doc = root.document;
    var panel = doc && doc.getElementById('readyToBuildPanel');
    if (!panel) return;
    if (opts) S.opts = opts;
    lead = lead || root._currentLead || {};
    if (!isSoldJob(lead)) { panel.hidden = true; panel.innerHTML = ''; return; }
    if (root.ScriptLoader && typeof root.ScriptLoader.load === 'function') root.ScriptLoader.load(CSS);
    var Rv = root.NBDRevenue;
    var inv = invoicesFor(lead);
    var res = evaluate(lead, {
      estimates: root._customerEstimates,
      collectedCents: collectedCentsOf(inv, Rv && Rv.paymentsOf),
      orders: ordersFor(lead),
      nowMs: S.opts && typeof S.opts.nowMs === 'number' ? S.opts.nowMs : Date.now()
    });
    var since = res.days == null ? 'Signing date not on file'
      : res.days === 0 ? 'Signed today' : 'Signed ' + res.days + (res.days === 1 ? ' day' : ' days') + ' ago';
    var warn = res.late
      ? '<div class="rtb-warn" role="note">Signed ' + res.days + ' days ago and ' + res.missing + ' still missing. Get ' +
        (res.missing === 1 ? 'it' : 'these') + ' in before the crew is scheduled.</div>'
      : '';
    panel.innerHTML =
      '<div class="rtb-head"><div class="panel-title">Ready to build</div>' +
        '<span class="rtb-count">' + (res.ready ? 'Ready' : res.done + ' of ' + res.total) + '</span></div>' +
      '<p class="rtb-since">' + esc(since) + '</p>' + warn +
      res.rows.map(rowHtml).join('') + editHtml(lead) +
      '<p class="rtb-note">Heads-up only. Nothing is blocked.</p>';
    bind(panel);
    panel.hidden = false;
  };

  try {
    root.addEventListener('nbd:data-refreshed', function () { S.ordersFor = null; S.orders = null; S.ordersAsked = null; S.invoicesAsked = false; api.render(); });
  } catch (e) { /* no DOM events */ }
})(typeof window !== 'undefined' ? window : null);
