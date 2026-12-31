/**
 * job-board-30.js: the next 30 days of jobs in lanes, and two small badges on the job card
 * (ADD-08, flag jobBoardMonth, off unless it is switched on; 2026-12-29).
 *
 *   Board    a panel on the Schedule view, under Plan Jobs. Ordered, Scheduled, In progress, Punch list and
 *            Ready for final invoice, by day for a week and by week after that. It only reads: a tap opens
 *            the customer, and dates are still set in Plan Jobs above it.
 *   Badges   on a signed job's card in the pipeline: deposit received or not yet, and the delivery date.
 *
 * Everything shown is data the CRM already holds: the lead's stage and dates, its material orders, its open
 * to-dos and its invoices. Something that did not load is left off, never shown as "not yet". No amounts.
 * Loaded by dark-features.js only with the flag on. The top half is pure and require()-able:
 * tests/job-board-30-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'jobBoardMonth';
  const DAYS = 30;
  const PL = () => (root && root.NBDProductionLogic) || (typeof require === 'function' ? require('./production-logic.js') : null);
  const SW = () => (root && root.NBDScheduleWindow) || (typeof require === 'function' ? require('./schedule-window.js') : null);
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const cents = (v) => Math.round((Number(v) || 0) * 100);
  const stageOf = (l) => str(l && (l._stageKey || l.stage)).toLowerCase();
  const jobOf = (x) => str(x) || 'j1';
  const nameOf = (l) => str([l.firstName, l.lastName].filter(Boolean).join(' ')) || str(l.name) || str(l.address) || 'Customer';
  const LANES = [
    ['ordered', 'Ordered', 'Materials ordered, no start day yet'],
    ['scheduled', 'Scheduled', 'A start day or a planned week'],
    ['progress', 'In progress', ''],
    ['punch', 'Punch list', 'Finished, with open to-dos'],
    ['final', 'Ready for final invoice', 'Finished, no open to-dos']
  ];
  // Done on the roof and not yet marked invoiced. From "invoiced" on, the money screens take over.
  const FINISHED = ['install_complete', 'final_photos', 'deductible_collected'];
  const DEAD = ['draft', 'void', 'voided', 'cancelled', 'canceled'];

  const lost = (l) => l.deleted === true || (l._stageRole || l.stageRole) === 'lost' || stageOf(l) === 'lost';
  const signed = (l) => !!l && !lost(l) && PL().COMMITTED.indexOf(stageOf(l)) !== -1;
  /** This job's rows, out of every order or invoice (a customer can have two jobs). */
  const forJob = (l, rows) => (rows || []).filter((r) => r && r.deleted !== true && r.leadId === l.id && jobOf(r.jobId) === jobOf(l.activeJobId));
  const liveInvoices = (l, invoices) => forJob(l, invoices).filter((i) => DEAD.indexOf(str(i.status).toLowerCase()) === -1);
  const openTodos = (tasks) => (tasks || []).filter((t) => t && !t.done && t.type !== 'event');

  /** 'received' | 'due' | '' (no deposit asked for on this job, or the invoices did not load). */
  function depositState(l, invoices) {
    const asked = liveInvoices(l, invoices).filter((i) => cents(i.depositAmount) > 0);
    if (!asked.length) return '';
    return asked.every((i) => i.depositPaid === true || cents(i.amountPaid) >= cents(i.depositAmount)) ? 'received' : 'due';
  }

  /** { date, delivered } for the next delivery, or null. */
  function deliveryOf(l, orders) { return PL().summarizeOrders(forJob(l, orders)).delivery; }

  /** The card's badges: [{ kind, text }]. data: { orders, invoices } where null = did not load. */
  function badges(l, data) {
    if (!signed(l)) return [];
    const out = [], dep = depositState(l, data.invoices), del = deliveryOf(l, data.orders);
    if (dep) out.push(dep === 'received' ? { kind: 'good', text: 'Deposit received' } : { kind: 'wait', text: 'Deposit not in yet' });
    if (del) out.push(del.delivered ? { kind: 'good', text: 'Materials here' } : { kind: 'info', text: 'Delivery ' + PL().shortDate(del.date) });
    return out;
  }

  /** Which lane a job is in, and the day it is listed under: { lane, date, week, late } or null. */
  function placeOf(l, o) {
    if (!l || !l.id || lost(l)) return null;
    const stage = stageOf(l);
    if (FINISHED.indexOf(stage) !== -1) {
      const inv = liveInvoices(l, o.invoices);
      if (inv.length && inv.every((i) => str(i.status).toLowerCase() === 'paid')) return null; // nothing left to bill
      return { lane: openTodos((o.tasks || {})[l.id]).length ? 'punch' : 'final' };
    }
    if (!signed(l)) return null;
    const r = PL().jobRange(l);
    if (r && r.end < o.today) return { lane: 'progress', date: r.end, late: true };
    if (stage === 'install_in_progress' || (r && r.start <= o.today)) return { lane: 'progress', date: r ? r.end : '' };
    if (r) return { lane: 'scheduled', date: r.start };
    const week = SW().mondayOf(str(l.scheduledWeek));
    if (week && SW().addDays(week, 6) >= o.today) return { lane: 'scheduled', date: week, week: true };
    const mine = forJob(l, o.orders), del = deliveryOf(l, o.orders);
    if (PL().summarizeOrders(mine).ordered || stage === 'materials_ordered' || stage === 'materials_delivered') return { lane: 'ordered', date: del && !del.delivered ? str(del.date) : '' };
    return null;
  }

  /** The heading a day goes under: each of the next 7 days on its own, then by week. */
  function heading(p, today) {
    if (p.late) return 'Past its last day';
    if (!p.date) return p.lane === 'ordered' ? 'No delivery date' : 'No date';
    const verb = p.lane === 'ordered' ? 'Delivery ' : p.lane === 'progress' ? 'Through ' : '';
    if (!p.week && p.date < today) return verb + PL().shortDate(p.date) + ' (passed)';
    if (!p.week && p.date === today) return p.lane === 'ordered' ? 'Delivery today' : 'Last day today';
    if (!p.week && p.date <= SW().addDays(today, 6)) return verb + PL().shortDate(p.date);
    return verb + (verb ? 'week of ' : 'Week of ') + PL().shortDate(SW().mondayOf(p.date));
  }

  /**
   * o: { today, orders, invoices, tasks: { leadId: [task] } } (orders / invoices null = did not load)
   * → { lanes: [{ key, title, hint, count, groups: [{ title, rows }] }], later, unplanned }
   *   later = jobs past the 30 days; unplanned = signed jobs with nothing ordered and no date.
   */
  function build(leads, o) {
    const last = SW().addDays(o.today, DAYS), by = {};
    let later = 0, unplanned = 0;
    LANES.forEach((x) => { by[x[0]] = []; });
    (leads || []).forEach((l) => {
      const p = placeOf(l, o);
      if (!p) { if (l && l.id && signed(l)) unplanned++; return; }
      if (p.date && p.date > last) { later++; return; }
      const todo = p.lane === 'punch' ? openTodos(o.tasks[l.id]) : [];
      by[p.lane].push({
        id: l.id, name: nameOf(l), address: str(l.address), crew: str(l.crew), sort: (p.late ? '0' : '1') + (p.date || '9999') + (p.week ? 'w' : ''), title: ['punch', 'final'].indexOf(p.lane) === -1 ? heading(p, o.today) : '',
        note: todo.length ? str(todo[0].title || todo[0].text) + (todo.length > 1 ? ' + ' + (todo.length - 1) + ' more' : '') : '',
        badges: badges(l, o)
      });
    });
    return {
      later, unplanned,
      lanes: LANES.map(([key, title, hint]) => {
        const rows = by[key].sort((a, b) => a.sort.localeCompare(b.sort) || a.name.localeCompare(b.name)), groups = [];
        rows.forEach((r) => {
          const g = groups.find((x) => x.title === r.title);
          if (g) g.rows.push(r); else groups.push({ title: r.title, rows: [r] });
        });
        return { key, title, hint, count: rows.length, groups };
      })
    };
  }

  const api = { FLAG, LANES, FINISHED, depositState, badges, placeOf, build };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDJobBoard30) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG));
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  // inv: the last invoices read. NBDRevenue drops its copy while the lead book reloads; the badges do not blink.
  const S = { orders: null, inv: null, asked: false, failed: false, drawn: '' };
  const invoices = () => (S.inv = (root.NBDRevenue && root.NBDRevenue.cached && root.NBDRevenue.cached()) || S.inv);
  const data = () => ({ today: ymd(new Date()), orders: S.orders, invoices: invoices(), tasks: root._taskCache || {} });

  const chips = (list) => list.map((b) => '<span class="kc-tag jb30-chip jb30-' + b.kind + '">' + esc(b.text) + '</span>').join('');
  /** Read by crm-pipeline.js for each card. '' while the switch is off. */
  function badgesHtml(l) {
    if (!on() || !signed(l)) return '';
    ask();
    return chips(badges(l, data()));
  }

  /** Orders and invoices once per page, and again after the lead book reloads. */
  function ask() {
    if (S.asked) return;
    S.asked = true;
    const P = root.NBDProduction, R = root.NBDRevenue;
    const orders = P && P.loadTenantOrders ? P.loadTenantOrders().then((got) => { S.failed = !!(P.tenantOrdersFailed && P.tenantOrdersFailed()); S.orders = S.failed ? null : got; }) : Promise.resolve();
    const inv = R && R.loadInvoices ? R.loadInvoices() : Promise.resolve();
    Promise.all([orders, inv].map((p) => Promise.resolve(p).catch(() => null))).then(redraw);
  }
  /** Paint the cards again only when a badge actually changed: a pipeline render must never start another. */
  function redraw() {
    render();
    const now = on() ? JSON.stringify((root._leads || []).filter(signed).map((l) => [l.id, badges(l, data())])) : '';
    if (now === S.drawn) return;
    S.drawn = now;
    if (typeof root.renderLeads === 'function') root.renderLeads(root._leads, root._filteredLeads);
  }

  function cardHtml(r) {
    return '<button type="button" class="jb30-card" data-sc-action="openCardDetail" data-sc-id="' + esc(r.id) + '"><b>' + esc(r.name) + '</b>'
      + (r.address ? '<span class="jb30-sub">' + esc(r.address) + '</span>' : '') + (r.crew ? '<span class="jb30-sub">Crew: ' + esc(r.crew) + '</span>' : '')
      + (r.note ? '<span class="jb30-sub">To do: ' + esc(r.note) + '</span>' : '') + (r.badges.length ? '<span class="jb30-chips">' + chips(r.badges) + '</span>' : '') + '</button>';
  }
  function render() {
    const anchor = doc.getElementById('schedPlanPanel');
    let el = doc.getElementById('jobBoardMonth');
    if (!on() || !anchor || !Array.isArray(root._leads)) { if (el) el.remove(); return; }
    if (!el) {
      el = doc.createElement('div'); el.id = 'jobBoardMonth'; el.className = 'panel';
      anchor.insertAdjacentElement('afterend', el);
    }
    const b = build(root._leads, data());
    el.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">What is ordered, booked and wrapping up</div><div class="panel-title">Next 30 days</div></div></div><div class="panel-body">'
      + (S.failed ? '<p class="jb30-note" role="status">The material orders did not load, so deliveries are left off.</p>' : '')
      + '<div class="jb30-lanes">' + b.lanes.map((n) => '<section class="jb30-lane" aria-label="' + esc(n.title) + '"><h3 class="jb30-h">' + esc(n.title) + ' <span>' + n.count + '</span></h3>'
        + (n.hint ? '<p class="jb30-sub">' + esc(n.hint) + '</p>' : '')
        + (n.groups.map((g) => (g.title ? '<h4 class="jb30-day">' + esc(g.title) + '</h4>' : '') + g.rows.map(cardHtml).join('')).join('') || '<p class="jb30-note">None.</p>') + '</section>').join('') + '</div>'
      + (b.unplanned ? '<p class="jb30-note">' + b.unplanned + ' signed job' + (b.unplanned === 1 ? ' has' : 's have') + ' nothing ordered and no date. Set one in Plan Jobs above.</p>' : '')
      + (b.later ? '<p class="jb30-note">' + b.later + ' more after the next 30 days.</p>' : '') + '</div>';
    ask();
  }

  root.addEventListener('nbd:data-refreshed', (e) => { if (!(e && e.detail && e.detail.source === 'tasks')) S.asked = false; render(); });
  root.addEventListener('nbd:invoices-loaded', redraw);
  ['nbd:view-entered', 'nbd:flags-loaded'].forEach((n) => root.addEventListener(n, render));
  // The Schedule view is drawn a moment after the address changes.
  root.addEventListener('hashchange', () => { if (/schedule/.test(root.location.hash || '')) [0, 400, 1500].forEach((t) => root.setTimeout(render, t)); });

  root.NBDJobBoard30 = Object.assign({ render, badgesHtml, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/job-board-30.css?v=1');
  render();
  if (on()) ask();
})(typeof window !== 'undefined' ? window : null);
