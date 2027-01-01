/**
 * report-views.js: Reports -> My views, the screen (2026-12-29, flag reportsPage). The rules and every figure are in
 * report-views-logic.js; this file reads the records, draws the form and the table, and saves the question.
 *
 * Saved at companies/{companyId}/reportViews/{id}: a name, who made it, shared or not, and what to list. Never a
 * customer or a number. A view with costs or profit in it is the owner's alone: this file does not offer those
 * columns to anyone else, and firestore.rules refuses to save, list or open one for anyone else.
 *
 * Reads only when the tab is open, and only what the view needs: customers and estimates are already on the page,
 * invoices come from the shared cache (collected-revenue.js), expenses are read with the rule-safe scope expenses.js
 * uses. A read that fails is said, never shown as $0. Nothing here sends anything.
 *
 * Loaded by reports-page.js on the first open of the tab. window.NBDReportViews { mount }.
 */
(function (w) {
  'use strict';
  if (!w || !w.document || w.NBDReportViews) return;
  var doc = w.document, L = w.NBDReportViewsLogic, PAGE = 200;
  if (!L) return;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var toast = function (m, t) { if (typeof w.showToast === 'function') w.showToast(m, t || 'info'); };
  var host = null, S = null;

  function claims() { return w._userClaims || {}; }
  function uid() { return (w._user && w._user.uid) || ''; }
  function companyId() { return claims().companyId || uid(); }
  function who() { return uid() + '|' + (claims().companyId || '') + '|' + (claims().role || ''); }
  /** The Job Profit screen's own gate (layout-system.js ownerOf). Not known yet counts as no. */
  function owner() { var R = w.LayoutRegistry; return !!(R && R.ownerOf && R.ownerOf(claims(), uid()) === true); }
  function viewer() { return claims().role === 'viewer'; }
  // A view-only login can't read the company's invoices (firestore.rules), so it is not offered lists that would look empty.
  function lists() { return L.ORDER.filter(function (d) { return (!L.DATASETS[d].cost || owner()) && !(viewer() && (d === 'invoices' || d === 'payments')); }); }
  function columns(ds) { return L.DATASETS[ds].cols.filter(function (c) { return (!c.cost || owner()) && !(viewer() && (c.k === 'collected' || c.k === 'owed')); }); }

  function fresh() { return { who: who(), views: null, viewsBad: false, id: '', name: '', shared: false, mine: true, spec: L.cleanSpec({ dataset: 'jobs' }), names: null, expenses: null, expBad: false, invBad: false, all: false, busy: false, res: null }; }

  // ── reads ──
  function coll() { return w.collection(w.db, 'companies', companyId(), 'reportViews'); }
  async function loadViews() {
    var mine = S, eq = function (a, b) { return w.where(a, '==', b); }, out = {};
    // Asked the way the rules can answer: a login that is not the owner asks only for views without costs.
    var gate = owner() ? [] : [eq('cost', false)];
    try {
      var snaps = await Promise.all([[eq('ownerUid', uid())], [eq('shared', true)]].map(function (q) { return w.getDocs(w.query.apply(null, [coll()].concat(q, gate))); }));
      snaps.forEach(function (s) { s.docs.forEach(function (d) { out[d.id] = Object.assign({}, d.data(), { id: d.id }); }); });
      mine.views = Object.keys(out).map(function (k) { return out[k]; }).filter(function (v) { return L.cleanSpec(v.spec) && (owner() || !L.needsCost(v.spec)); })
        .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      mine.viewsBad = false;
    } catch (e) { console.warn('[report-views] list not read', e && (e.code || e.message)); mine.views = []; mine.viewsBad = true; }
    if (S === mine) paintList();
  }
  async function loadNames() {
    var mine = S, names = {};
    try { (await w.getDocs(w.collection(w.db, 'companies', companyId(), 'members'))).docs.forEach(function (d) { var m = d.data() || {}; if (m.uid) names[m.uid] = String(m.displayName || m.name || m.email || '').slice(0, 60); }); } catch (_) { /* reps then read as Another rep */ }
    if (w._user) names[uid()] = names[uid()] || w._user.displayName || 'Me';
    mine.names = names;
    if (S === mine) refresh();
  }
  async function loadExpenses() {
    if (!owner() || S.expAsk) return;
    var mine = S, c = claims(), team = !!c.companyId && (c.role === 'company_admin' || c.role === 'admin' || c.role === 'manager');
    mine.expAsk = true;
    try {
      var snap = await w.getDocs(w.query(w.collection(w.db, 'expenses'), team ? w.where('companyId', '==', c.companyId) : w.where('userId', '==', uid())));
      mine.expenses = snap.docs.map(function (d) { return Object.assign({}, d.data(), { id: d.id }); });
      mine.expBad = false;
    } catch (e) { mine.expenses = null; mine.expBad = true; }
    if (S === mine) refresh();
  }
  // A file another bundle already lists (same ?v=), loaded on its own.
  function loadFile(name) {
    var SL = w.ScriptLoader, found = '', b = (SL && SL.bundles) || {};
    Object.keys(b).some(function (k) { return b[k].some(function (s) { if (String(s).split('?')[0].slice(-name.length - 1) === '/' + name) { found = s; return true; } return false; }); });
    return found ? Promise.resolve(SL.load(found)) : Promise.resolve();
  }
  var FILES = [['external-invoice.js', 'NBDExternalInvoice'], ['expense-config.js', 'ExpenseConfig'], ['job-cost-audit-logic.js', 'NBDJobCostAudit']];
  /** Start whatever this view still needs. -> false while something is on its way. */
  function ready(spec) {
    var need = L.needsOf(spec), R = w.NBDRevenue, ask = FILES.filter(function (f) { return !w[f[1]] && (f[0] === 'external-invoice.js' ? need.invoices : f[0] === 'expense-config.js' ? need.expenses : need.audit); });
    if (need.expenses && !S.expenses && !S.expBad) loadExpenses();
    if (need.invoices && R && !R.cached() && !S.invAsk) {
      var mine = S;
      mine.invAsk = true;
      var done = function () { mine.invBad = !R.cached(); if (S === mine) refresh(); };
      R.loadInvoices().then(function () { if (R.cached()) return done(); w.setTimeout(done, 4000); }, done);
    }
    if (ask.length && !S.fileAsk) {
      var me = S;
      me.fileAsk = true;
      Promise.all(ask.map(function (f) { return loadFile(f[0]); })).catch(function () { /* checked next */ }).then(function () { me.filesBad = ask.some(function (f) { return !w[f[1]]; }); me.fileAsk = false; if (S === me) refresh(); });
    }
    return !ask.length;
  }
  function ctx() {
    var R = w.NBDRevenue, inv = R && R.cached ? R.cached() : null, X = w.NBDExternalInvoice;
    return { N: w.NBDNumbers, R: R, ER: w.NBDCustomerEstimateRows, EC: w.ExpenseConfig, A: w.NBDJobCostAudit, law: w.NBDJurisdiction, leads: w._leadsLoaded === false ? null : w._leads, estimates: w._estimates, invoices: inv,
      expenses: S.expenses, shadowed: inv && X ? X.shadowedExternalIds(inv) : null, canCost: owner(), nowMs: Date.now(),
      stageLabel: function (k) { return typeof w.stageLabel === 'function' ? w.stageLabel(k) : k; }, repName: function (u) { return S.names && S.names[u]; } };
  }

  // ── paint ──
  var $ = function (k) { return host && host.querySelector('[data-rv="' + k + '"]'); };
  var opts = function (list, cur) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); };
  var pick = function (id, label, list, cur) { return '<label class="rv-f"><span>' + esc(label) + '</span><select class="ui-input-lg" data-rv-set="' + id + '">' + opts(list, cur) + '</select></label>'; };
  function paint() {
    if (!host) return;
    host.innerHTML = '<div class="rv"><section class="wr-card"><h2 class="wr-h">Saved views</h2><div data-rv="list"></div></section>' +
      '<section class="wr-card" data-rv="form"></section><section class="wr-card" data-rv="out" aria-live="polite"></section></div>';
    paintList(); paintForm(); refresh();
  }
  function paintList() {
    var el = $('list');
    if (!el) return;
    var chip = function (v) { return '<button type="button" class="wr-btn' + (v.id === S.id ? ' wr-btn-primary' : '') + '" data-rv-act="open" data-id="' + esc(v.id) + '" aria-pressed="' + (v.id === S.id) + '">' + esc(v.name) + (v.ownerUid !== uid() ? ' <small>shared</small>' : v.shared ? ' <small>shared by you</small>' : '') + '</button>'; };
    el.innerHTML = '<div class="rv-chips">' + (S.views === null ? '<span class="wr-dim">Loading…</span>' : S.views.map(chip).join('')) + '<button type="button" class="wr-btn wr-btn-ghost" data-rv-act="new">＋ New view</button></div>' +
      (S.viewsBad ? '<p class="wr-dim" role="alert">Your saved views could not be read. Check your connection and open this tab again.</p>' : S.views && !S.views.length ? '<p class="wr-dim">None yet. Pick what to list below, then save it.</p>' : '');
  }
  function paintForm() {
    var el = $('form'), s = S.spec, ds = L.DATASETS[s.dataset];
    if (!el) return;
    var groups = [['', 'No grouping']].concat(L.groupsOf(s.dataset).map(function (g) { return [g.k, g.label]; }));
    var ms = [['count', 'Count the rows']];
    L.measuresOf(s.dataset, owner()).filter(function (c) { return columns(s.dataset).indexOf(c) >= 0; }).forEach(function (c) { ms.push(['sum:' + c.k, 'Total: ' + c.label], ['avg:' + c.k, 'Average: ' + c.label]); });
    el.innerHTML = '<div class="rv-row">' + pick('dataset', 'List', lists().map(function (d) { return [d, L.DATASETS[d].label]; }), s.dataset) + pick('range', L.colOf(s.dataset, ds.date).label, L.RANGES.map(function (r) { return [r.key, r.label]; }), s.range) +
      (s.range === 'custom' ? '<label class="rv-f"><span>From</span><input type="date" class="ui-input-lg" data-rv-set="from" value="' + esc(s.from) + '"></label><label class="rv-f"><span>To</span><input type="date" class="ui-input-lg" data-rv-set="to" value="' + esc(s.to) + '"></label>' : '') + '</div>' +
      '<p class="wr-dim rv-help">' + esc(ds.help) + '</p><div class="rv-row" data-rv="filters"></div>' +
      '<div class="rv-row">' + pick('groupBy', 'Group by', groups, s.groupBy) + (s.groupBy ? pick('measure', 'Show', ms, s.fn === 'count' ? 'count' : s.fn + ':' + s.measure) : '') + '</div>' +
      (s.groupBy ? '' : '<fieldset class="rv-cols"><legend>Columns</legend>' + columns(s.dataset).map(function (c) { return '<label><input type="checkbox" data-rv-col="' + c.k + '"' + (s.columns.indexOf(c.k) >= 0 ? ' checked' : '') + '> ' + esc(c.label) + '</label>'; }).join('') + '</fieldset>') +
      (viewer() ? '' : '<div class="rv-row rv-save"><label class="rv-f rv-name"><span>Name</span><input type="text" class="ui-input-lg" maxlength="' + L.NAME_MAX + '" data-rv-set="name" value="' + esc(S.name) + '"></label>' +
        '<label class="rv-share"><input type="checkbox" data-rv-set="shared"' + (S.shared ? ' checked' : '') + '> Share with the company</label>' +
        '<button type="button" class="wr-btn wr-btn-primary" data-rv-act="save"' + (S.busy ? ' disabled' : '') + '>' + (S.id && S.mine ? 'Save changes' : 'Save view') + '</button>' +
        (S.id && (S.mine || owner()) ? '<button type="button" class="wr-btn wr-btn-ghost" data-rv-act="delete"' + (S.busy ? ' disabled' : '') + '>Delete</button>' : '') + '</div>' +
        '<p class="wr-dim rv-help">' + (S.id && !S.mine ? 'Someone else made this one. Saving keeps your own copy. ' : '') + 'A shared view shows each person only the customers their own login can open.' + (owner() ? ' A view with costs or profit in it opens only for the owner, shared or not.' : '') + '</p>');
    paintFilters();
  }
  var FILTER_LABEL = { stage: 'Stage', rep: 'Rep', source: 'Lead source', package: 'Package sold', pay: 'Insurance or cash' };
  function paintFilters() {
    var el = $('filters'), ch = (S.res && S.res.choices) || {};
    if (!el) return;
    var html = L.FILTERS.map(function (k) {
      var cur = S.spec.filters[k] || '', list = (ch[k] || []).slice();
      if (cur && list.indexOf(cur) < 0) list.push(cur);
      return pick('f:' + k, FILTER_LABEL[k], [['', 'Any']].concat(list.map(function (v) { return [v, v]; })), cur);
    }).join('');
    if (el.innerHTML !== html && !el.contains(doc.activeElement)) el.innerHTML = html;
  }
  function refresh() {
    var el = $('out');
    if (!el) return;
    if (S.who !== who()) { mount(host); return; }   // the company landed on the login, or another login took over
    var files = ready(S.spec), bad = S.expBad ? 'Your costs' : S.invBad && !(w.NBDRevenue && w.NBDRevenue.cached()) && L.needsOf(S.spec).invoices ? 'Your payments' : S.filesBad ? 'Part of this screen' : '', c = ctx();
    S.res = null;
    if (bad) { el.innerHTML = '<p role="alert">' + bad + ' could not be read, so no numbers are shown.</p><button type="button" class="wr-btn" data-rv-act="retry">Try again</button>'; return; }
    var r = files && c.N && c.R && c.ER ? L.run(S.spec, c) : { waiting: ['the numbers'] };
    if (r.refused) { el.innerHTML = '<p role="alert">' + esc(r.refused) + '</p>'; return; }
    if (r.waiting) { el.innerHTML = '<p class="wr-dim" role="status">Reading ' + esc(r.waiting.join(' and ')) + '…</p>'; return; }
    S.res = r;
    var cls = function (k) { return k.t === 'text' || k.t === 'date' ? '' : ' class="wr-num"'; }, show = S.all ? r.rows : r.rows.slice(0, PAGE);
    var cell = function (k, v) { return '<td' + cls(k) + '>' + (v == null ? '—' : esc(L.text(k, v))) + '</td>'; }, total = r.total && r.cols.some(function (k) { return r.total[k.k] != null; });
    el.innerHTML = '<div class="rv-top"><h2 class="wr-h">' + esc(S.name || L.DATASETS[S.spec.dataset].label) + '</h2><span class="wr-dim">' + r.count + (r.count === 1 ? ' row' : ' rows') + '</span>' +
      (r.rows.length ? '<button type="button" class="wr-btn" data-rv-act="csv">Download CSV</button>' : '') + '</div>' +
      (r.rows.length ? '<div class="wr-table-wrap" tabindex="0" role="region" aria-label="Results"><table class="wr-table"><thead><tr>' + r.cols.map(function (k) { return '<th scope="col"' + cls(k) + '>' + esc(k.label) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        show.map(function (row) { return '<tr>' + r.cols.map(function (k) { return cell(k, row[k.k]); }).join('') + '</tr>'; }).join('') + '</tbody>' +
        (total ? '<tfoot><tr>' + r.cols.map(function (k, i) { return r.total[k.k] != null ? cell(k, r.total[k.k]) : '<td>' + (i ? '' : S.spec.fn === 'avg' && r.grouped ? 'All rows' : 'Total') + '</td>'; }).join('') + '</tr></tfoot>' : '') + '</table></div>' +
        (r.rows.length > show.length ? '<button type="button" class="wr-btn" data-rv-act="all">Show all ' + r.rows.length + '</button>' : '')
        : '<p class="wr-dim">Nothing matches.</p>') +
      r.notes.map(function (n) { return '<p class="wr-dim rv-help">' + esc(n) + '</p>'; }).join('');
    paintFilters();
  }

  // ── actions ──
  function open(v) {
    S.id = v ? v.id : ''; S.name = v ? String(v.name || '') : ''; S.shared = !!(v && v.shared); S.mine = !v || v.ownerUid === uid(); S.spec = L.cleanSpec(v ? v.spec : { dataset: 'jobs' }); S.all = false;
    paintList(); paintForm(); refresh();
  }
  async function save() {
    if (viewer() || S.busy) return;
    var mine = S, d;
    try { d = L.docOf({ name: S.name, shared: S.shared, spec: S.spec }, { uid: uid(), canCost: owner() }); } catch (e) { toast(e.message, 'warn'); return; }
    var upd = !!(S.id && S.mine), id = upd ? S.id : 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), old = upd && (S.views || []).filter(function (v) { return v.id === id; })[0];
    mine.busy = true; paintForm();
    try {
      d.updatedAt = w.serverTimestamp();
      d.createdAt = old && old.createdAt ? old.createdAt : w.serverTimestamp();
      await w.setDoc(w.doc(w.db, 'companies', companyId(), 'reportViews', id), d);
      mine.id = id; mine.mine = true; mine.name = d.name;
      toast('View saved', 'success');
    } catch (e) { console.warn('[report-views] save refused', e && (e.code || e.message)); toast('That view was not saved. Check your connection and try again.', 'error'); }
    mine.busy = false;
    if (S !== mine) return;
    paintForm(); await loadViews();
  }
  async function remove() {
    if (viewer() || S.busy || !S.id) return;
    var mine = S, id = S.id, ask = w.nbdConfirm || function (m) { return Promise.resolve(w.confirm(m)); };
    if (!(await ask('Delete the view "' + S.name + '"?' + (S.shared ? ' It goes away for everyone it is shared with.' : '') + ' Your customers and numbers are not touched.'))) return;
    try { await w.deleteDoc(w.doc(w.db, 'companies', companyId(), 'reportViews', id)); toast('View deleted', 'success'); } catch (e) { toast('That view was not deleted. Try again.', 'error'); return; }
    if (S !== mine) return;
    S.views = (S.views || []).filter(function (v) { return v.id !== id; });
    open(null);
  }
  function csv() {
    if (!S.res || !S.res.rows.length) return;
    var a = doc.createElement('a'), url = URL.createObjectURL(new Blob(['\ufeff' + L.toCsv(S.res)], { type: 'text/csv;charset=utf-8' })), d = new Date();
    a.href = url;
    a.download = (String(S.name || L.DATASETS[S.spec.dataset].label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report') + '-' + d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + '.csv';
    a.click();
    w.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function onClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-rv-act]') : null;
    if (!b) return;
    var act = b.getAttribute('data-rv-act');
    if (act === 'open') { var id = b.getAttribute('data-id'); open((S.views || []).filter(function (v) { return v.id === id; })[0]); }
    else if (act === 'new') open(null);
    else if (act === 'save') save();
    else if (act === 'delete') remove();
    else if (act === 'csv') csv();
    else if (act === 'all') { S.all = true; refresh(); }
    else if (act === 'retry') { S.expBad = S.invBad = S.filesBad = S.expAsk = S.invAsk = false; refresh(); }
  }
  function onChange(ev) {
    var t = ev.target, k = t.getAttribute && t.getAttribute('data-rv-set'), col = t.getAttribute && t.getAttribute('data-rv-col'), s = Object.assign({}, S.spec);
    if (col) {
      s.columns = t.checked ? s.columns.concat(col) : s.columns.filter(function (c) { return c !== col; });
      if (!s.columns.length) { t.checked = true; toast('Keep at least one column.', 'warn'); return; }
    } else if (!k) return;
    else if (k === 'name') { S.name = t.value; return; }
    else if (k === 'shared') { S.shared = t.checked; return; }
    else if (k === 'dataset') s = { dataset: t.value, range: s.range, from: s.from, to: s.to, filters: s.filters };
    else if (k === 'measure') { var p = t.value.split(':'); s.fn = p[0]; s.measure = p[1] || ''; }
    else if (k.indexOf('f:') === 0) { s.filters = Object.assign({}, s.filters); s.filters[k.slice(2)] = t.value; }
    else s[k] = t.value;
    S.spec = L.cleanSpec(s); S.all = false;
    if (k === 'dataset' || k === 'range' || k === 'groupBy') { paintForm(); var again = host.querySelector('[data-rv-set="' + k + '"]'); if (again) again.focus(); }
    refresh();
  }
  function onInput(ev) { if (ev.target.getAttribute && ev.target.getAttribute('data-rv-set') === 'name') S.name = ev.target.value; }

  function mount(el) {
    if (!el || !uid()) return;
    if (el !== host) { host = el; el.addEventListener('click', onClick); el.addEventListener('change', onChange); el.addEventListener('input', onInput); }
    S = fresh();
    paint(); loadViews(); loadNames();
  }
  // Records changed under an open tab: run the same question again. Costs are read again the next time they are needed.
  var again = function () { if (host && S && host.isConnected && !host.closest('.rp-off')) refresh(); };
  ['nbd:data-refreshed', 'nbd:invoices-loaded'].forEach(function (n) { w.addEventListener(n, again); });
  w.addEventListener('nbd:expenses-changed', function () { if (S) { S.expenses = null; S.expAsk = false; again(); } });

  w.NBDReportViews = { mount: mount };
})(typeof window !== 'undefined' ? window : null);
