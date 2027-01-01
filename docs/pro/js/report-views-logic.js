/**
 * report-views-logic.js: the rules behind Reports -> My views (2026-12-29, flag reportsPage). Pure: no page, no reads.
 *
 * A saved view is a question, never an answer: which list, which columns, which filters, one way to group. It holds
 * no customer and no number, so opening one always reads today's records with the login that opens it.
 *
 * NO NUMBER IS WORKED OUT A SECOND WAY. Each figure comes from the module its own screen uses, passed in as `ctx`:
 *   - collected, payments, refunds, owed  collected-revenue.js (NBDRevenue); an outside copy of an invoice is owed once
 *                                         (external-invoice.js shadowedExternalIds, as Money's A/R)
 *   - sold, sold date, source, package, lost reason, job value   numbers-logic.js (NBDNumbers)
 *   - estimate total and name             customer-estimate-rows.js
 *   - insurance or cash                   ky-insurance-law.js claimPanelMode (the customer page's own answer)
 *   - job cost, profit, margin            job-cost-audit-logic.js jobProfit; a finished job still owed money shows no
 *                                         margin, as on the Job Profit screen
 *   - expense amount                      expense-config.js signedCents (a credit is negative)
 *
 * COST: a column marked cost, and the whole Expenses list, are for the company's owner / admin (the Job Profit gate).
 * firestore.rules reportViews keeps the same lists (SAFE_*), so nobody else can save or open such a view by any route.
 * tests/report-views-2026-12-29.test.js pins the two together.
 *
 * Money in whole cents. window.NBDReportViewsLogic / module.exports.
 */
(function (root) {
  'use strict';

  function C(k, label, t, x) { return Object.assign({ k: k, label: label, t: t || 'text' }, x || {}); }
  var G = { group: true }, COST = { cost: true };
  var DATASETS = {
    jobs: { label: 'Customers and jobs', date: 'created', help: 'One row per customer card.', cols: [
      C('customer', 'Customer'), C('address', 'Address'), C('stage', 'Stage', 'text', G), C('status', 'Status', 'text', G),
      C('source', 'Lead source', 'text', G), C('package', 'Package sold', 'text', G), C('pay', 'Insurance or cash', 'text', G),
      C('rep', 'Rep', 'text', G), C('created', 'Lead came in', 'date'), C('sold', 'Sold on', 'date'), C('lost', 'Why it was lost', 'text', G),
      C('value', 'Job value (projected)', 'money'), C('collected', 'Collected', 'money'), C('owed', 'Still owed', 'money'),
      C('cost', 'Costs logged', 'money', COST), C('profit', 'Gross profit', 'money', COST), C('margin', 'Margin', 'pct', COST)] },
    estimates: { label: 'Estimates', date: 'created', help: 'One row per saved estimate.', cols: [
      C('estimate', 'Estimate'), C('customer', 'Customer'), C('status', 'Status', 'text', G), C('stage', 'Customer stage', 'text', G),
      C('source', 'Lead source', 'text', G), C('package', 'Package sold', 'text', G), C('pay', 'Insurance or cash', 'text', G), C('rep', 'Rep', 'text', G),
      C('created', 'Made on', 'date'), C('sent', 'Sent on', 'date'), C('signed', 'Signed on', 'date'), C('total', 'Total', 'money')] },
    invoices: { label: 'Invoices', date: 'created', help: 'One row per invoice, drafts and voided ones included.', cols: [
      C('invoice', 'Invoice'), C('customer', 'Customer'), C('status', 'Status', 'text', G), C('stage', 'Customer stage', 'text', G),
      C('source', 'Lead source', 'text', G), C('package', 'Package sold', 'text', G), C('pay', 'Insurance or cash', 'text', G), C('rep', 'Rep', 'text', G),
      C('created', 'Made on', 'date'), C('total', 'Total', 'money'), C('collected', 'Collected', 'money'), C('owed', 'Still owed', 'money')] },
    payments: { label: 'Payments', date: 'paid', help: 'One row per payment, on the day it came in. A refund is a minus.', cols: [
      C('paid', 'Date', 'date'), C('customer', 'Customer'), C('invoice', 'Invoice'), C('kind', 'Kind', 'text', G), C('stage', 'Customer stage', 'text', G),
      C('source', 'Lead source', 'text', G), C('package', 'Package sold', 'text', G), C('pay', 'Insurance or cash', 'text', G), C('rep', 'Rep', 'text', G),
      C('amount', 'Amount', 'money')] },
    expenses: { label: 'Expenses', date: 'spent', cost: true, help: 'One row per logged cost. A credit is a minus. Only the owner sees this list.', cols: [
      C('spent', 'Date', 'date'), C('vendor', 'Paid to', 'text', G), C('category', 'Category', 'text', G), C('type', 'Job cost or overhead', 'text', G),
      C('customer', 'Job'), C('stage', 'Customer stage', 'text', G), C('source', 'Lead source', 'text', G), C('package', 'Package sold', 'text', G),
      C('pay', 'Insurance or cash', 'text', G), C('rep', 'Rep', 'text', G), C('note', 'Note'), C('spend', 'Amount with tax', 'money')] }
  };
  var ORDER = ['jobs', 'estimates', 'invoices', 'payments', 'expenses'];
  var DEFAULTS = {
    jobs: ['customer', 'stage', 'source', 'created', 'value', 'collected'], estimates: ['estimate', 'customer', 'status', 'created', 'total'],
    invoices: ['invoice', 'customer', 'status', 'created', 'total', 'owed'], payments: ['paid', 'customer', 'kind', 'amount'],
    expenses: ['spent', 'vendor', 'category', 'customer', 'spend']
  };
  var FILTERS = ['stage', 'rep', 'source', 'package', 'pay'];
  var RANGES = [
    { key: 'all', label: 'All time' }, { key: 'month', label: 'This month' }, { key: 'last_month', label: 'Last month' },
    { key: '30d', label: 'Last 30 days' }, { key: '90d', label: 'Last 90 days' }, { key: 'year', label: 'This year' },
    { key: 'last_year', label: 'Last year' }, { key: 'custom', label: 'Pick the dates' }];
  var FNS = { count: 'Count', sum: 'Total', avg: 'Average' };
  var NAME_MAX = 60, FILTER_MAX = 80, COLS_MAX = 17;

  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  function colOf(ds, k) { return (DATASETS[ds] ? DATASETS[ds].cols : []).filter(function (c) { return c.k === k; })[0] || null; }
  function groupsOf(ds) {
    return DATASETS[ds].cols.filter(function (c) { return c.group; }).concat([{ k: 'month', label: 'Month (' + colOf(ds, DATASETS[ds].date).label.toLowerCase() + ')', t: 'text' }]);
  }
  function measuresOf(ds, canCost) { return DATASETS[ds].cols.filter(function (c) { return c.t === 'money' && (canCost || !c.cost); }); }

  // What a login that is not the owner may save or open. firestore.rules reportViews holds the same three lists.
  var SAFE_DATASETS = ORDER.filter(function (d) { return !DATASETS[d].cost; });
  var SAFE_COLUMNS = [], SAFE_GROUPS = [''];
  SAFE_DATASETS.forEach(function (d) {
    DATASETS[d].cols.forEach(function (c) { if (!c.cost && SAFE_COLUMNS.indexOf(c.k) < 0) SAFE_COLUMNS.push(c.k); });
    groupsOf(d).forEach(function (g) { if (!g.cost && SAFE_GROUPS.indexOf(g.k) < 0) SAFE_GROUPS.push(g.k); });
  });

  var isDay = function (s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); };
  /** Anything stored or typed -> a spec this file can run, or null when the list itself is unknown. */
  function cleanSpec(raw) {
    var r = raw && typeof raw === 'object' ? raw : {}, ds = typeof r.dataset === 'string' && has(DATASETS, r.dataset) ? r.dataset : null;
    if (!ds) return null;
    var asked = Array.isArray(r.columns) ? r.columns : [], columns = DATASETS[ds].cols.map(function (c) { return c.k; }).filter(function (k) { return asked.indexOf(k) >= 0; }).slice(0, COLS_MAX);
    var filters = {}, f = r.filters && typeof r.filters === 'object' ? r.filters : {};
    FILTERS.forEach(function (k) { if (typeof f[k] === 'string' && f[k]) filters[k] = f[k].slice(0, FILTER_MAX); });
    var range = RANGES.some(function (x) { return x.key === r.range; }) ? r.range : 'all';
    var groupBy = groupsOf(ds).some(function (g) { return g.k === r.groupBy; }) ? r.groupBy : '';
    var m = measuresOf(ds, true).some(function (c) { return c.k === r.measure; }) ? r.measure : '';
    var fn = groupBy && m && (r.fn === 'sum' || r.fn === 'avg') ? r.fn : 'count';
    return { v: 1, dataset: ds, columns: columns.length ? columns : DEFAULTS[ds].slice(), range: range,
      from: range === 'custom' && isDay(r.from) ? r.from : '', to: range === 'custom' && isDay(r.to) ? r.to : '',
      filters: filters, groupBy: groupBy, fn: fn, measure: fn === 'count' ? '' : m };
  }
  /** Does this view show what the company pays? Worked out from the view itself, never from a stored yes or no. */
  function needsCost(spec) {
    var s = cleanSpec(spec);
    if (!s) return true;
    return !!DATASETS[s.dataset].cost || s.columns.concat([s.measure, s.groupBy]).some(function (k) { var c = k && colOf(s.dataset, k); return !!(c && c.cost); });
  }
  /** The document a save writes (the caller adds the times). Throws the sentence to show when it can't be saved. */
  function docOf(input, who) {
    var name = String((input && input.name) || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX), spec = cleanSpec(input && input.spec);
    if (!name) throw new Error('Give the view a name.');
    if (!spec) throw new Error('Pick what the view lists.');
    var cost = needsCost(spec);
    if (cost && !(who && who.canCost)) throw new Error('Only the owner can save a view with costs or profit in it.');
    return { name: name, ownerUid: who.uid, shared: !!input.shared, cost: cost, spec: spec };
  }

  // ── dates (the device's own day, as every other Reports panel) ──
  function rangeOf(spec, nowMs) {
    var d = new Date(nowMs), y = d.getFullYear(), m = d.getMonth(), at = function (a, b, c) { return new Date(a, b, c).getTime(); };
    var day = function (s, plus) { var p = s.split('-').map(Number); return at(p[0], p[1] - 1, p[2] + plus); };
    switch (spec.range) {
      case 'month': return [at(y, m, 1), at(y, m + 1, 1)];
      case 'last_month': return [at(y, m - 1, 1), at(y, m, 1)];
      case '30d': return [at(y, m, d.getDate() - 29), at(y, m, d.getDate() + 1)];
      case '90d': return [at(y, m, d.getDate() - 89), at(y, m, d.getDate() + 1)];
      case 'year': return [at(y, 0, 1), at(y + 1, 0, 1)];
      case 'last_year': return [at(y - 1, 0, 1), at(y, 0, 1)];
      case 'custom': return [spec.from ? day(spec.from, 0) : null, spec.to ? day(spec.to, 1) : null];
      default: return [null, null];
    }
  }
  var inRange = function (ms, r) { return (r[0] === null && r[1] === null) || (!!ms && (r[0] === null || ms >= r[0]) && (r[1] === null || ms < r[1])); };
  var cents = function (dollars) { return Math.round((Number(dollars) || 0) * 100); };

  // ── the rows of each list, every figure from its own module ──
  function nameOf(l) { return l ? ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || String(l.address || '').split(',')[0] || 'No name' : ''; }
  function statusOf(l, N) {
    if (N.isLostLead(l)) return 'Lost';
    var r = N.roleOf(l);
    return r === 'won' ? 'Won' : r === 'job' ? 'In production' : N.isSale(l) ? 'Signed' : r === 'new' ? 'New' : 'Working';
  }
  function payOf(l, law) {
    if (!l || !law || typeof law.claimPanelMode !== 'function') return '';
    var m = law.claimPanelMode(l);
    return m === 'full' ? 'Insurance' : m === 'prompt' ? 'Not set' : 'Cash';
  }
  /** What every list can say about the customer behind a row. */
  function leadPart(l, ctx) {
    if (!l) return { stage: '', source: '', package: '', pay: '', rep: '' };
    var N = ctx.N, t = N.soldTierOf(l), k = N.stageKeyOf(l);
    return { stage: String((ctx.stageLabel && ctx.stageLabel(l._stageKey || l.stage || k)) || k), source: N.normalizeSource(l.source), package: t ? N.TIER_LABELS[t] : '',
      pay: payOf(l, ctx.law), rep: l.userId ? String((ctx.repName && ctx.repName(l.userId)) || 'Another rep') : '' };
  }
  function sentMs(e, N) { var t = [e.sentAt, e.sharedAt, e.viewedAt, e.signedAt].map(N.toMs).filter(Boolean); return t.length ? Math.min.apply(null, t) : 0; }
  function numberOf(inv) { return String(inv.invoiceNumber || inv.stripeInvoiceNumber || '').trim() || 'No number'; }

  function rowsOf(ds, ctx) {
    var N = ctx.N, R = ctx.R, byId = {}, out = [], notes = [];
    (ctx.leads || []).forEach(function (l) { if (l && l.id) byId[l.id] = l; });
    var live = function (x) { return !!x && x.deleted !== true; };
    var owedOf = function (inv) { return ctx.shadowed && ctx.shadowed[inv.id] ? 0 : cents(R.owedDollarsOf(inv)); };
    var add = function (part, own) { out.push(Object.assign({}, part, own)); };
    if (ds === 'jobs') {
      var got = ctx.invoices ? R.collectedByLead(ctx.invoices, null, null) : {}, owed = {}, noCost = 0;
      (ctx.invoices || []).forEach(function (inv) { if (live(inv) && inv.leadId) owed[inv.leadId] = (owed[inv.leadId] || 0) + owedOf(inv); });
      var costs = {};
      (ctx.expenses || []).forEach(function (e) { if (live(e) && e.leadId) (costs[e.leadId] = costs[e.leadId] || []).push(e); });
      (ctx.leads || []).forEach(function (l) {
        if (!live(l) || l.isProspect) return;
        var c = cents(got[l.id]), o = owed[l.id] || 0, r = {
          customer: nameOf(l), address: String(l.address || ''), status: statusOf(l, N), created: N.toMs(l.createdAt), sold: N.isSale(l) ? N.saleDateMs(l) : 0,
          lost: N.isLostLead(l) ? N.lostReasonLabel(N.lostReasonKeyOf(l)) || 'No reason' : '', value: N.bookedCents(l), collected: ctx.invoices ? c : null, owed: ctx.invoices ? o : null,
          cost: null, profit: null, margin: null };
        if (ctx.canCost && ctx.A && ctx.expenses && ctx.invoices) {
          var phase = ctx.A.phaseFor(N.roleOf(l), Math.max(0, c));
          if (phase) {
            var p = ctx.A.jobProfit({ id: l.id, collectedCents: Math.max(0, c), phase: phase, audit: l.costAudit }, costs[l.id] || []);
            r.cost = p.costCents;
            if (p.status === 'ok' && !(o > 0)) { r.profit = p.grossProfitCents; r.margin = p.gmPct; } else if (phase === 'finished') { r._noProfit = 1; }
          }
        }
        add(leadPart(l, ctx), r);
      });
      out.forEach(function (r) { noCost += r._noProfit || 0; });
      if (noCost) notes.push({ cost: true, text: 'Some finished jobs show no profit: a cost is not logged, or money is still owed.' });
    } else if (ds === 'estimates') {
      (ctx.estimates || []).forEach(function (e) {
        if (!live(e)) return;
        var l = byId[e.leadId], s = sentMs(e, N);
        add(leadPart(l, ctx), { estimate: ctx.ER.estimateName(e), customer: nameOf(l) || String(e.owner || e.addr || ''), status: e.signedAt ? 'Signed' : e.viewedAt ? 'Viewed' : s ? 'Sent' : 'Not sent',
          created: N.toMs(e.createdAt), sent: s, signed: N.toMs(e.signedAt), total: cents(ctx.ER.estimateValue(e)) });
      });
    } else if (ds === 'invoices' || ds === 'payments') {
      var off = 0;
      (ctx.invoices || []).forEach(function (inv) {
        if (!live(inv)) return;
        var l = byId[inv.leadId], who = nameOf(l) || String(inv.customerName || ''), part = leadPart(l, ctx), pays = R.paymentsOf(inv) || [], st = String(inv.status || 'open').replace(/_/g, ' ');
        if (ds === 'payments') {
          pays.forEach(function (p) { add(part, { paid: N.toMs(p.at), customer: who, invoice: numberOf(inv), kind: p.refund ? 'Refund' : p.reversal ? 'Reversed' : 'Payment', amount: cents(p.amount) }); });
          return;
        }
        if (/^(draft|void|voided|cancell?ed|uncollectible)$/i.test(st)) off++;
        add(part, { invoice: numberOf(inv), customer: who, status: st.charAt(0).toUpperCase() + st.slice(1), created: N.toMs(inv.createdAt), total: cents(inv.total),
          collected: pays.reduce(function (n, p) { return n + cents(p.amount); }, 0), owed: owedOf(inv) });
      });
      if (off) notes.push({ text: 'Drafts and voided invoices are in this list. Nothing is owed on them.' });
    } else if (ds === 'expenses') {
      (ctx.expenses || []).forEach(function (e) {
        if (!live(e)) return;
        var l = byId[e.leadId];
        add(leadPart(l, ctx), { spent: N.toMs(e.date), vendor: String(e.supplier || 'Not named'), category: ctx.EC.labelFor(e.category), type: e.costType === 'direct' ? 'Job cost' : 'Overhead',
          customer: nameOf(l), note: String(e.note || ''), spend: ctx.EC.signedCents(e) });
      });
    }
    return { rows: out, notes: notes };
  }

  /** Which modules and reads a view needs, so the screen loads those and no more. */
  function needsOf(spec) {
    var ds = spec.dataset, cost = needsCost(spec), money = spec.columns.concat([spec.measure]).some(function (k) { return k === 'collected' || k === 'owed'; });
    return { invoices: ds === 'invoices' || ds === 'payments' || (ds === 'jobs' && (money || cost)), expenses: cost, audit: cost && ds === 'jobs' };
  }

  function monthOf(ms) { if (!ms) return ''; var d = new Date(ms); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
  /**
   * Run a view. ctx = { N, R, ER, EC, A, law, leads, estimates, invoices|null, expenses|null, shadowed, stageLabel(k), repName(uid), canCost, nowMs }
   * -> { refused } | { waiting: [names] } | { cols, rows, total, count, grouped, notes, choices }
   * rows are plain objects by column key; money is cents; a value that is not known is null and never 0.
   */
  function run(raw, ctx) {
    var spec = cleanSpec(raw);
    if (!spec) return { refused: 'This view asks for a list that is not here any more.' };
    if (needsCost(spec) && !ctx.canCost) return { refused: 'Only the owner can open a view with costs or profit in it.' };
    var need = needsOf(spec), waiting = [];
    if (!Array.isArray(ctx.leads)) waiting.push('customers');
    if (spec.dataset === 'estimates' && !Array.isArray(ctx.estimates)) waiting.push('estimates');
    if (need.invoices && !Array.isArray(ctx.invoices)) waiting.push('payments');
    if (need.expenses && !Array.isArray(ctx.expenses)) waiting.push('costs');
    if (waiting.length) return { waiting: waiting };

    var built = rowsOf(spec.dataset, ctx), rng = rangeOf(spec, ctx.nowMs), dk = DATASETS[spec.dataset].date, choices = {}, undated = 0;
    FILTERS.forEach(function (k) {
      var seen = {};
      built.rows.forEach(function (r) { if (r[k]) seen[r[k]] = 1; });
      choices[k] = Object.keys(seen).sort();
    });
    var rows = built.rows.filter(function (r) {
      if (!FILTERS.every(function (k) { return !spec.filters[k] || r[k] === spec.filters[k]; })) return false;
      if (inRange(r[dk], rng)) return true;
      if (!r[dk]) undated++;
      return false;
    });
    var notes = built.notes.filter(function (n) { return !n.cost || needsCost(spec); }).map(function (n) { return n.text; });
    if (undated) notes.push(undated + (undated === 1 ? ' row has' : ' rows have') + ' no date and ' + (undated === 1 ? 'is' : 'are') + ' left out.');
    rows.sort(function (a, b) { return (b[dk] || 0) - (a[dk] || 0); });
    var sumOf = function (list, k) { return list.reduce(function (n, r) { return n + (r[k] == null ? 0 : r[k]); }, 0); };
    var out = { count: rows.length, notes: notes, choices: choices, spec: spec };

    if (!spec.groupBy) {
      out.grouped = false;
      out.cols = spec.columns.map(function (k) { return colOf(spec.dataset, k); });
      out.rows = rows;
      out.total = {};
      out.cols.forEach(function (c) { if (c.t === 'money') out.total[c.k] = sumOf(rows, c.k); });
      return out;
    }
    var by = {};
    rows.forEach(function (r) { var k = 'g:' + (spec.groupBy === 'month' ? monthOf(r[dk]) : r[spec.groupBy] || ''); (by[k] = by[k] || []).push(r); });
    var g = groupsOf(spec.dataset).filter(function (x) { return x.k === spec.groupBy; })[0], mc = spec.measure ? colOf(spec.dataset, spec.measure) : null;
    // An average is over the rows that have the figure: a job with no profit yet is not a $0 job.
    var value = function (list) {
      if (!mc) return null;
      var known = list.filter(function (r) { return r[mc.k] != null; });
      if (!known.length) return null;
      return spec.fn === 'sum' ? sumOf(known, mc.k) : Math.round(sumOf(known, mc.k) / known.length);
    };
    out.grouped = true;
    out.cols = [{ k: 'group', label: g.label, t: 'text' }, { k: 'n', label: 'Count', t: 'num' }].concat(mc ? [{ k: 'val', label: FNS[spec.fn] + ': ' + mc.label, t: 'money' }] : []);
    out.rows = Object.keys(by).map(function (k) { return { group: k.slice(2) || 'Not set', n: by[k].length, val: value(by[k]) }; });
    out.rows.sort(spec.groupBy === 'month' ? function (a, b) { return a.group < b.group ? 1 : -1; } : function (a, b) { return ((mc ? (b.val || 0) - (a.val || 0) : 0) || b.n - a.n) || (a.group < b.group ? -1 : 1); });
    out.total = { n: rows.length };
    if (mc) out.total.val = value(rows);
    return out;
  }

  // ── print and export ──
  function money(c) { var a = Math.abs(c); return (c < 0 ? '-$' : '$') + Math.floor(a / 100).toLocaleString('en-US') + '.' + ('0' + (a % 100)).slice(-2); }
  function dayOf(ms) { if (!ms) return ''; var d = new Date(ms); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function text(c, v, forFile) {
    if (v == null || v === '') return '';
    if (c.t === 'date') return forFile ? dayOf(v) : v ? new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    if (c.t === 'money') return forFile ? (v / 100).toFixed(2) : money(v);
    if (c.t === 'pct') return forFile ? String(v) : v + '%';
    return String(v);
  }
  // The same spreadsheet guard as data-export.js and leads-csv-export.js: a cell that starts like a formula is made
  // text, a plain signed number stays a number.
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function toCsv(res) {
    return [res.cols.map(function (c) { return csvCell(c.label); }).join(',')]
      .concat(res.rows.map(function (r) { return res.cols.map(function (c) { return csvCell(text(c, r[c.k], true)); }).join(','); })).join('\r\n');
  }

  var API = { DATASETS: DATASETS, ORDER: ORDER, DEFAULTS: DEFAULTS, FILTERS: FILTERS, RANGES: RANGES, FNS: FNS, NAME_MAX: NAME_MAX,
    SAFE_DATASETS: SAFE_DATASETS, SAFE_COLUMNS: SAFE_COLUMNS, SAFE_GROUPS: SAFE_GROUPS,
    colOf: colOf, groupsOf: groupsOf, measuresOf: measuresOf, cleanSpec: cleanSpec, needsCost: needsCost, needsOf: needsOf, docOf: docOf,
    rangeOf: rangeOf, run: run, text: text, csvCell: csvCell, toCsv: toCsv };
  if (root) root.NBDReportViewsLogic = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
