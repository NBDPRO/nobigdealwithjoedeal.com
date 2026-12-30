/**
 * layouts/job-stack.js — a job opened on the Job Profit screen, as one stack:
 * money in, money out, what's left, crew days (2026-12-29, flag jobProfitStack).
 * The rules are in job-stack-logic.js. profit.js fetches this file only while the
 * flag is on and the login is the owner's, and hands it c = { owner, scope, uid,
 * render, toast, data, rules }.
 *
 * Costs, so the screen's own guard holds here too: the login is asked again
 * before every read, every paint and every write. Nothing is kept on the device.
 * The one thing it writes is a crew day: companies/{id}/crewDays (a date, a crew
 * or sub name, how many people, full or half day; firestore.rules). It is a count
 * of days a crew was on the job, never hours, and no other figure reads it.
 */
(function (W) {
  'use strict';
  if (!W || !W.document || W.NBDJobStack) return;
  var L = W.NBDJobStackLogic, K = W.NBDLayoutKit;
  if (!L || !K) return;
  var esc = K.esc, S = null, C = null, seq = 0;
  function reset() { S = null; C = null; seq++; }

  function usd(c) { return (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); }
  function day(at) { return at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date'; }
  function n1(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function today() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function tenant() { return (W._userClaims || {}).companyId || C.uid(); }
  function mine(at) { return !!S && S === at && !!C && C.owner() === true && C.scope() === at.who; }

  // ── data ─────────────────────────────────────────────────────────────
  function rows(q) { return Promise.resolve().then(function () { return W.getDocs(q()); }).then(function (s) { return s.docs.map(function (d) { return Object.assign({}, d.data(), { id: d.id }); }); }); }
  /** Open a job: read what the list above does not hold. A read that fails stays null and is said. */
  function open(id, c) {
    if (c.owner() !== true || !W.db || !W.getDocs || !W.ScriptLoader) return;
    C = c;
    var at = S = { id: id, who: c.scope(), n: ++seq, ready: false, row: S && S.id === id ? S.row : '', jobs: null, supplements: null, ledger: null, crewDays: null, rates: null, form: null, arm: '', busy: false };
    var t = tenant(), me = c.uid(), col = function (n) { return W.collection(W.db, n); };
    var role = (W._userClaims || {}).role, team = !!(W._userClaims || {}).companyId && (role === 'company_admin' || role === 'admin');
    var put = function (k) { return function (v) { at[k] = v; }; }, no = function () { /* stays null: said on screen */ };
    var sup = function (f, v) { return rows(function () { return W.query(col('supplements'), W.where(f, '==', v), W.where('leadId', '==', id)); }); };
    Promise.all([
      Promise.all(['js/external-invoice.js?v=1', 'js/stripe-ledger-ui-logic.js?v=1', 'js/job-statement.js?v=2'].map(function (f) { return W.ScriptLoader.load(f); })).then(function () {
        var SL = W.NBDStripeLedgerLogic;
        if (!SL || !mine(at)) return null;
        return rows(function () { return SL.applyQuery(SL.customerQuery(t, id), { db: W.db, collection: W.collection, query: W.query, where: W.where }); }).then(put('ledger'));
      }).then(null, no),
      rows(function () { return W.collection(W.db, 'leads', id, 'jobs'); }).then(put('jobs'), no),
      Promise.all([sup('userId', me)].concat(team ? [sup('companyId', t)] : [])).then(function (r) {
        var by = {};
        r.forEach(function (list) { list.forEach(function (s) { by[s.id] = s; }); });
        at.supplements = Object.keys(by).map(function (k) { return by[k]; });
      }).then(null, no),
      rows(function () { return W.query(W.collection(W.db, 'companies', t, 'crewDays'), W.where('leadId', '==', id)); }).then(put('crewDays'), no),
      dayRates(t).then(put('rates'), no),
    ]).then(function () { if (mine(at)) { at.ready = true; C.render(); } });
  }
  // The company's own crew day rates. catalog-costs.js is not fetched for them: it has to load between the catalogs.
  function dayRates(t) {
    var book = W.NBDCatalogCosts, have = book && book.crewDayRates ? book.crewDayRates() : null;
    if (have) return Promise.resolve(have);
    return W.getDoc(W.doc(W.db, 'catalogCosts', t)).then(function (s) {
      var m = (s.exists() && (s.data() || {}).crewDayRates) || {}, out = {};
      ['one', 'two', 'oneShort', 'twoShort'].forEach(function (k) { if (Number(m[k]) > 0) out[k] = Number(m[k]); });
      return Object.keys(out).length ? out : null;
    });
  }

  /** The stack for one row, or null while the rules it stands on are not loaded. */
  function built(r, D) {
    var x = { A: D.A, MF: D.MF, R: D.rows, IP: W.InvoicePipeline, JS: W.NBDJobStatement, RV: W.NBDRevenue, GROUPS: C.rules.GROUPS, pickEstimate: C.rules.pickEstimate };
    if (!x.R || !x.IP || !x.JS || !x.RV) return null;
    var of = function (list) { return (list || []).filter(function (e) { return e && e.leadId === r.id; }); };
    var invs = of(x.RV.cached()), XI = W.NBDExternalInvoice;
    return L.build({ row: r, lead: D.leads.filter(function (l) { return l && l.id === r.id; })[0], jobs: S.jobs, estimates: of(D.estimates), invoices: invs, supplements: S.supplements, costs: D.costs[r.id] || [],
      ledger: S.ledger, crewDays: S.crewDays, rates: S.rates, companyId: tenant(), shadowed: XI ? XI.shadowedExternalIds(invs) : {} }, x);
  }

  // ── paint ────────────────────────────────────────────────────────────
  function btn(act, to, label, more) { return '<button type="button" class="jp-btn' + (more ? ' ' + more : '') + '" data-jp="stack" data-act="' + act + '" data-id="' + esc(S.id) + '" data-to="' + esc(to) + '">' + esc(label) + '</button>'; }
  function line(it, amount, tail) {
    return '<li class="jk-rec"><span class="jk-rec-main">' + esc(it.label) + '<span class="jk-sub">' + esc([it.at === undefined ? '' : day(it.at), it.note].filter(Boolean).join(' · ')) + '</span></span><span class="jk-amt">' + esc(amount) + '</span>' + (tail || '') + '</li>';
  }
  /** One tappable row, and the records behind it when it is open. */
  function row(key, label, amount, sub, recs, o) {
    var on = S.row === key, id = 'jk-' + key;
    o = o || {};
    return '<div class="jk-row' + (o.total ? ' is-total' : '') + '"><button type="button" class="jk-head" data-jp="stack" data-act="row" data-id="' + esc(S.id) + '" data-to="' + key + '" aria-expanded="' + on + '"' + (on ? ' aria-controls="' + id + '"' : '') + '><span class="jk-name">' + esc(label) +
      (sub ? '<span class="jk-sub">' + esc(sub) + '</span>' : '') + '</span><span class="jk-amt">' + esc(amount) + '</span></button>' + (o.beside || '') + (on ? '<div class="jk-recs" id="' + id + '">' + recs() + '</div>' : '') + '</div>';
  }
  function sumLine(label, amount, sub, band) {
    return '<div class="jk-sum"' + (band ? ' data-band="' + band + '"' : '') + '><span class="jk-name">' + esc(label) + (sub ? '<span class="jk-sub">' + esc(sub) + '</span>' : '') + '</span><span class="jk-amt">' + esc(amount) + '</span></div>';
  }
  function note(t) { return '<p class="jp-note">' + esc(t) + '</p>'; }
  function list(items, amount, tail, none) { return items.length ? '<ul class="jk-list">' + items.map(function (i) { return line(i, amount(i), tail ? tail(i) : ''); }).join('') + '</ul>' : note(none); }
  function cost(v) { return v === null ? 'No amount' : usd(v); }

  function moneyIn(m) {
    var seeInvoices = function () {
      return list(m.invoices.map(function (i) { return Object.assign({}, i, { label: i.number ? 'Invoice ' + i.number : 'Invoice', note: i.why ? 'Not counted: ' + i.why : i.status }); }), function (i) { return usd(i.cents); }, function (i) { return i.id ? btn('invoice', i.id, 'Open') : ''; }, 'No invoice on this customer yet.');
    };
    var h = m.rows.map(function (r) {
      var out = r.left.length, sub = r.note || (out ? out + ' not counted' : '');
      return row(r.key, r.label, r.cents || !r.left ? usd(r.cents) : 'None', sub, function () {
        if (!r.items) return seeInvoices();
        return (r.items.length || !out ? list(r.items, function (i) { return usd(i.cents); }, null, 'None on file.') : '') +
          (out ? '<p class="jk-cap">Not counted</p>' + list(r.left.map(function (i) { return Object.assign({}, i, { note: i.why }); }), function (i) { return cost(i.cents); }) : '') +
          (r.key === 'change' ? '<button type="button" class="jp-btn" data-jp="goto" data-to="catchup">Open Catch up my numbers</button>' : '<a class="jp-btn" href="' + esc(K.customerUrl(S.id)) + '">Open customer</a>');
      });
    }).join('');
    h += m.totalCents !== null ? sumLine('Approved total', usd(m.totalCents), m.taxCents ? 'includes ' + usd(m.taxCents) + ' of sales tax' : '')
      : sumLine('Approved total', 'Not known', m.why === 'load' ? 'The jobs or supplements didn’t load, so no total is shown.' : 'No signed estimate and no sent invoice.');
    h += row('collected', 'Collected so far', usd(m.collectedCents), m.payments.length ? n1(m.payments.length, 'entry', 'entries') : '', function () {
      return list(m.payments.map(function (p) { return Object.assign({}, p, { note: p.number ? 'invoice ' + p.number : '' }); }), function (p) { return usd(p.cents); }, function (p) { return p.invoiceId ? btn('invoice', p.invoiceId, 'Open') : ''; }, 'No payment recorded.');
    });
    if (m.totalCents !== null) {
      var parts = [m.owedCents ? usd(m.owedCents) + ' on sent invoices' : '', m.notInvoicedCents ? usd(m.notInvoicedCents) + ' not invoiced yet' : '', m.looseOwedCents ? usd(m.looseOwedCents) + ' refunded or not on an open invoice' : ''].filter(Boolean).join(', ');
      h += m.overCents ? row('owed', 'Collected over the total', usd(m.overCents), 'More came in than the approved total.', seeInvoices) : row('owed', 'Still owed', usd(m.leftCents), m.leftCents ? parts : '', seeInvoices);
    }
    return h + m.notes.map(function (t) { return note(typeof t === 'string' ? t : usd(t.cents) + ' ' + t.text); }).join('');
  }

  var FEE = { none: ['$0', 'No card or online payment.'], failed: ['Not known', 'Stripe’s records didn’t load.'], unknown: ['Not recorded', 'Paid online, but no fee is on record. It isn’t taken off below.'] };
  function moneyOut(o, f, done) {
    var h = o.rows.map(function (g) {
      var plan = g.planCents === null || g.planCents === undefined ? '' : 'planned ' + usd(g.planCents) + (g.cents > g.planCents ? ', over by ' + usd(g.cents - g.planCents) : '');
      var kind = g.key === 'crew' ? 'subcontractor' : 'materials';
      return row(g.key, g.label, g.items.length ? usd(g.cents) : g.missing && done ? 'Missing' : g.missing ? 'None yet' : 'None', [g.missing && done ? 'nothing logged on a finished job' : '', plan].filter(Boolean).join(', '), function () {
        return list(g.items, function (i) { return usd(i.cents); }, function (i) { return i.path || i.url ? btn('receipt', i.id, 'Receipt') : ''; }, 'Nothing is logged for this.');
      }, g.missing ? { beside: '<button type="button" class="jp-btn jk-add" data-jp="cost" data-id="' + esc(S.id) + '" data-kind="' + kind + '">Add ' + (g.key === 'crew' ? 'crew cost' : 'materials') + '</button>' } : null);
    }).join('');
    var say = FEE[f.state] || [usd(f.cents), f.state === 'partial' ? f.unrecorded + ' online payment' + (f.unrecorded === 1 ? ' has' : 's have') + ' no fee on record' : 'from Stripe’s own records'];
    var sub = f.logged && f.cents ? 'A Stripe cost is already logged above, so this isn’t taken off again.' : say[1];
    h += row('fees', 'Card processing fees', say[0], sub, function () {
      return list(f.items.map(function (i) { return { at: i.at, fee: i.cents, label: usd(i.paidCents) + ' paid', note: i.onTopCents ? 'the customer paid ' + usd(i.onTopCents) + ' on top for the fee' : '' }; }), function (i) { return i.fee === null ? 'Not recorded' : usd(i.fee); }, null, 'No card or online payment on this job.') +
        (f.dispute ? note('A payment here was disputed. Stripe’s charge for a dispute isn’t recorded.') : '');
    });
    return h + sumLine('Spent so far', usd(o.totalCents + f.takenCents), '');
  }

  var WHY = { missing: 'a cost is missing, and without it this would look like almost pure profit', total: 'there’s no approved total', unsigned: 'no signed estimate is on file', many: 'this customer has more than one signed estimate',
    other: 'the main estimate isn’t the signed one', changed: 'the estimate changed after it was signed, so its planned cost doesn’t fit the price', no_cost: 'the estimate has no full cost saved' };
  function left(b, r, D) {
    var a = b.left.soFar, z = b.left.final, p = function (v) { return v === null ? '' : v + '% of the approved total'; };
    var band = z.pct === null ? '' : C.rules.bandOf(z.pct, D), h = '';
    h += a.cents === null ? sumLine('So far', 'Can’t say yet', 'Because ' + WHY[a.why] + '.') : sumLine('So far', usd(a.cents), ['collected minus spent', (r.missing || []).length ? 'with costs still to log' : '', p(a.pct)].filter(Boolean).join(', '));
    h += z.cents === null ? sumLine('When all of it is in', 'Can’t say yet', 'Because ' + WHY[z.why] + '.')
      : sumLine('When all of it is in', usd(z.cents), 'the full approved total collected, ' + (r.done ? 'all costs logged' : 'planned costs spent') + ', ' + p(z.pct), band);
    var say = [];
    if (z.cents !== null && !r.done && b.money.notPlannedCents) say.push('The planned costs are the signed estimate’s. Change orders and supplements may cost more than that.');
    if (z.cents !== null && b.money.leftCents) say.push('A card fee on money still to come isn’t in it.');
    if (b.fees.state === 'unknown' || b.fees.state === 'partial' || b.fees.state === 'failed') say.push('Card fees that aren’t on record are left out, so the real profit is a little lower.');
    if (z.pct !== null && r.pct !== null && Math.abs(z.pct - r.pct) >= 0.1) say.push('The ' + r.pct + '% on the job’s own line, and in Reports, doesn’t count change orders, supplements, sales tax or card fees the same way.');
    say.push('Overhead and what you paid for the lead are not taken out.');
    return h + note(say.join(' '));
  }

  function field(name, label, attrs, val) { return '<label class="jk-field">' + label + '<input id="jk-f-' + name + '" data-jk-field="' + name + '" ' + attrs + ' value="' + esc(val) + '"></label>'; }
  function crew(v, names) {
    if (v.state === 'failed') return sumLine('Crew days on the job', 'Not known', 'They didn’t load.');
    var f = S.form || {}, plan = v.plan ? 'planned ' + v.plan.days + (v.plan.people ? ' with ' + n1(v.plan.people, 'person', 'people') : '') : 'no days planned on the estimate';
    if (v.overDays) plan += v.overDays > 0 ? ', ' + v.overDays + ' over' : ', ' + -v.overDays + ' under so far';
    var h = row('days', 'Crew days on the job', String(v.days), plan, function () {
      return v.items.length ? '<ul class="jk-list">' + v.items.map(function (e) {
        return line({ label: e.name, at: Date.parse(e.date + 'T12:00:00'), note: n1(Number(e.people) || 1, 'person', 'people') }, e.half === true ? 'Half day' : 'Full day', btn(S.arm === e.id ? 'gone' : 'arm', e.id, S.arm === e.id ? 'Yes, remove' : 'Remove'));
      }).join('') + '</ul>' : note('No crew day is written down yet.');
    });
    if (v.payCents !== null) h += note('At your own crew day rates that is ' + usd(v.payCents) + '. It’s a check only and isn’t in the money above.');
    return h + '<div class="jk-form" role="group" aria-label="Add a crew day">' +
      field('date', 'Day', 'type="date" max="' + today() + '"', f.date === undefined ? today() : f.date) +
      field('name', 'Crew or sub', 'type="text" maxlength="80" autocomplete="off" list="jk-names"', f.name || '') +
      '<datalist id="jk-names">' + names.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>' +
      field('people', 'People', 'type="number" inputmode="numeric" min="1" max="30" step="1"', f.people === undefined ? '' : f.people) +
      '<label class="jk-field">How long<select id="jk-f-half" data-jk-field="half"><option value="">Full day</option><option value="1"' + (f.half ? ' selected' : '') + '>Half day</option></select></label>' +
      btn('add', 'add', S.busy ? 'Saving…' : 'Add crew day', 'jp-go') + '</div>';
  }

  /** The opened job. r = the screen's row, D = the screen's data. */
  function html(r, D) {
    if (!C || C.owner() !== true || !S || S.id !== r.id || !S.ready) return note('Adding up this job…');
    var b = built(r, D);
    if (!b) return note('Part of the money rules didn’t load, so nothing is shown.') + btn('retry', 'retry', 'Try again');
    var names = {};
    (S.crewDays || []).forEach(function (e) { if (e.name) names[e.name] = 1; });
    b.costs.rows.forEach(function (g) { if (g.key === 'crew') g.items.forEach(function (i) { names[i.label] = 1; }); });
    var bad = b.money.why === 'load' || b.fees.state === 'failed' || b.crew.state === 'failed';
    var part = function (t, body) { return '<div class="jk-part" role="group" aria-label="' + t + '"><h3 class="jk-h">' + t + '</h3>' + body + '</div>'; };
    return '<div class="jk-stack">' + part('Money in', moneyIn(b.money)) + part('Money out', moneyOut(b.costs, b.fees, r.done)) + part('What’s left', left(b, r, D)) + part('Crew days', crew(b.crew, Object.keys(names).slice(0, 20))) +
      (bad ? btn('retry', 'retry', 'Try loading again') : '') + '</div>';
  }

  // ── actions ──────────────────────────────────────────────────────────
  function receipt(id) {
    var D = C.data(), e = ((D && D.costs[S.id]) || []).filter(function (x) { return x.id === id; })[0];
    if (!e) return;
    if (!e.receiptStoragePath) { if (/^https:\/\//.test(e.receiptUrl || '')) W.open(e.receiptUrl, '_blank', 'noopener'); return; }
    Promise.resolve().then(function () { return W.getDownloadURL(W.ref(W.storage, e.receiptStoragePath)); })
      .then(function (url) { W.open(url, '_blank', 'noopener'); }, function () { C.toast('Could not open the receipt', 'error'); });
  }
  function add() {
    var at = S, f = S.form || {}, got = L.crewEntry({ date: f.date === undefined ? today() : f.date, name: f.name, people: f.people, half: f.half === true }, S.crewDays, today());
    if (S.busy) return;
    if (!got.ok) { C.toast(got.say, 'error'); return; }
    at.busy = true; C.render();
    var doc = Object.assign({ leadId: S.id }, got.entry);
    Promise.resolve().then(function () { return W.addDoc(W.collection(W.db, 'companies', tenant(), 'crewDays'), Object.assign({}, doc, { createdAt: W.serverTimestamp(), createdBy: C.uid() })); }).then(function (ref) {
      at.busy = false;
      if (!mine(at)) return;
      at.crewDays = (at.crewDays || []).concat([Object.assign({ id: ref.id }, doc)]);
      at.form = { name: doc.name, people: doc.people }; at.row = 'days';
      C.toast('Crew day added', 'success'); C.render();
    }, function () { at.busy = false; if (mine(at)) { C.toast('The crew day didn’t save. Check your signal and try again.', 'error'); C.render(); } });
  }
  function remove(id) {
    var at = S;
    at.arm = '';
    Promise.resolve().then(function () { return W.deleteDoc(W.doc(W.db, 'companies', tenant(), 'crewDays', id)); }).then(function () {
      if (!mine(at)) return;
      at.crewDays = at.crewDays.filter(function (e) { return e.id !== id; });
      C.toast('Crew day removed', 'success'); C.render();
    }, function () { if (mine(at)) { C.toast('The crew day wasn’t removed. Try again.', 'error'); C.render(); } });
  }
  /** A press on one of this file's buttons (profit.js has checked the login). */
  function act(t) {
    if (!S || !C || C.owner() !== true || t.getAttribute('data-id') !== S.id) return;
    var a = t.getAttribute('data-act'), to = t.getAttribute('data-to') || '';
    if (a === 'row') { S.row = S.row === to ? '' : to; S.arm = ''; C.render(); }
    else if (a === 'retry') { open(S.id, C); C.render(); }
    else if (a === 'invoice') { if (W.InvoicePipeline && W.InvoicePipeline.showInvoiceDetailModal) W.InvoicePipeline.showInvoiceDetailModal(to); }
    else if (a === 'receipt') receipt(to);
    else if (a === 'arm') { S.arm = to; C.render(); }
    else if (a === 'gone') remove(to);
    else if (a === 'add') add();
  }
  // What is typed is kept, so a repaint (a payment landing) doesn't wipe the form.
  function typed(ev) {
    var k = S && ev.target && ev.target.getAttribute && ev.target.getAttribute('data-jk-field');
    if (!k) return;
    S.form = S.form || {};
    S.form[k] = k === 'half' ? ev.target.value === '1' : ev.target.value;
  }
  W.document.addEventListener('input', typed);
  W.document.addEventListener('change', typed);

  W.NBDJobStack = { open: open, html: html, act: act, reset: reset };
})(typeof window !== 'undefined' ? window : null);
