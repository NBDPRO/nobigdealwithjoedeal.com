/**
 * Profit by confirmed source (2026-12-16) — the owner-only scoreboard under
 * Reports -> Lead Sources. Split out of lead-source-roi.js so its bytes load
 * only when the owner opens that panel (lead-source-roi.js is boot-loaded and
 * the dashboard boot-byte budget is full): lead-source-roi.js loads this file
 * with job-cost-audit-logic.js and lead-source-fixer.js through ScriptLoader.
 *
 * Leads, appointments, sales, CAC, GM % and profit ROI per confirmed source,
 * then each sold job's gross profit on collected money. A job missing its crew
 * / sub cost or materials reads "costs missing" and is out of every ratio
 * (job-cost-audit-logic.js sourceScoreboard). Gross profit, margin and CAC are
 * cost figures: OWNER ONLY, never on a customer surface (the caller gates it).
 *
 * IIFE exposed as window.NBDSourceScoreboard { html(ctx), ready() }.
 */
(function () {
  'use strict';

  function deps() {
    const A = window.NBDJobCostAudit;
    const F = window.NBDLeadSourceFixer;
    const P = F && F._pure;
    return A && typeof A.sourceScoreboard === 'function' && P ? { A, P } : null;
  }
  let _sbRange = 'all';
  let _rerender = null;

  const SB_BAND = { target: ['nb-green', 'target'], under: ['lsroi-warn', 'under target'], red: ['nb-red', 'red'], danger: ['nb-red lsroi-danger', 'danger'] };
  const SB_ROI_CLASS = { green: 'nb-green', yellow: 'lsroi-warn', red: 'nb-red' };
  const SB_NO_ROI = {
    source_unconfirmed: 'Source unconfirmed', no_spend: 'Spend not entered', no_sales: 'No sales yet',
    costs_missing: 'Costs missing', no_finished_jobs: 'No finished jobs yet'
  };
  function _sbName(l) {
    const n = ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || String(l.name || '').trim();
    return n || String(l.address || '').split(',')[0] || 'Customer';
  }

  // ctx (from lead-source-roi.js): { collectedDollarsByLead, invsReady, costsByLead (null = unknown),
  // spend ({months}), fetching, esc, N (window.NBDNumbers), rerender }.
  function html(ctx) {
    const head = '<div class="lsroi-sb"><div class="lsroi-sb-hdr"><div class="lsroi-sb-title">Profit by confirmed source</div>';
    const D = deps();
    if (!D || !ctx || !ctx.N) return '';
    _rerender = typeof ctx.rerender === 'function' ? ctx.rerender : null;
    if (!ctx.invsReady) return head + '</div><div class="nb-foot" role="status">Loading payments for profit…</div></div>';
    // collectedByLead is dollars; the scoreboard works in integer cents.
    const collectedByLead = {}, dollars = ctx.collectedDollarsByLead || {};
    Object.keys(dollars).forEach((id) => { collectedByLead[id] = ctx.N.dollarsToCents(dollars[id]); });
    const _costsByLead = ctx.costsByLead, _fetching = !!ctx.fetching, _spend = ctx.spend;
    const escHtml = ctx.esc, N = () => ctx.N;
    const A = D.A, P = D.P, Nn = N();
    const range = P.rangeFor(_sbRange);
    const sel = '<select class="lsroi-sb-range" data-lsroi-range aria-label="Time range">' +
      P.RANGES.map((r) => '<option value="' + escHtml(r.key) + '"' + (r.key === _sbRange ? ' selected' : '') + '>' + escHtml(r.label) + '</option>').join('') + '</select>';
    if (_costsByLead === null) {
      return head + sel + '</div><div class="nb-foot" role="status">' + (_fetching ? 'Loading job costs…' : 'Job costs could not be read, so no margin is shown.') + '</div></div>';
    }
    const now = Date.now();
    const sb = A.sourceScoreboard({
      leads: window._leads || [],
      collectedByLead: collectedByLead,
      costsByLead: _costsByLead,
      spendMonths: _spend && _spend.months ? _spend.months : null,
      range: range,
      sources: { keys: P.SOURCE_KEYS, isSourceKey: P.isValidSource, sourceOf: P.sourceOf, labelOf: P.labelOf, spendKeysOf: P.spendKeysOf },
      isSale: (l) => Nn.isSale(l),
      hadAppointment: (l) => P.wpReachedInspection(l, now, (x) => Nn.isSale(x)),
      phaseOf: (l, c) => A.phaseFor(Nn.roleOf(l), c),
      toMs: Nn.toMs
    });
    const money = (c) => c == null ? '—' : Nn.fmtMoney(c);
    const gm = (pct, band) => {
      if (pct == null) return '—';
      const b = SB_BAND[band] || ['', ''];
      return '<span class="' + b[0] + '">' + escHtml(pct.toFixed(1)) + '%</span><div class="nb-dim nb-xs">' + escHtml(b[1]) + '</div>';
    };
    const roi = (r) => r.roi == null
      ? '<span class="nb-dim">' + escHtml(SB_NO_ROI[r.roiStatus] || '—') + '</span>'
      : '<span class="' + SB_ROI_CLASS[r.roiBand] + '">' + escHtml(r.roi.toFixed(1)) + ' : 1</span>';
    const extra = (r) => {
      const bits = [];
      if (r.costsMissing) bits.push(r.costsMissing + ' costs missing');
      if (r.open) bits.push(r.open + ' not finished');
      if (r.noPayment) bits.push(r.noPayment + ' unpaid');
      return bits.length ? '<div class="nb-dim nb-xs">' + escHtml(bits.join(' · ')) + '</div>' : '';
    };
    const rowHtml = (r) =>
      '<tr>' +
        '<td class="lsroi-source">' + escHtml(r.label) + '</td>' +
        '<td class="lsroi-num">' + r.leads + '</td>' +
        '<td class="lsroi-num">' + r.appointments + '</td>' +
        '<td class="lsroi-num">' + r.sales + extra(r) + '</td>' +
        '<td class="lsroi-num">' + (r.key === 'unconfirmed' ? '—' : money(r.spendCents)) + '</td>' +
        '<td class="lsroi-num">' + money(r.cacCents) + '</td>' +
        '<td class="lsroi-num">' + gm(r.gmPct, r.gmBand) + '</td>' +
        '<td class="lsroi-num">' + roi(r) + '</td>' +
      '</tr>';
    const rows = sb.rows.concat(sb.unconfirmed ? [sb.unconfirmed] : []);
    const T = sb.totals;
    const tot = (label, val) => '<div class="lsroi-tot"><div class="lsroi-tot-label">' + label + '</div><div class="lsroi-tot-val">' + val + '</div></div>';
    const totals = '<div class="lsroi-totals">' +
      tot('Jobs with full costs', String(T.counted)) +
      tot('Costs missing', String(T.costsMissing)) +
      tot('Gross profit', T.counted ? money(T.grossProfitCents) : '—') +
      tot('GM %', gm(T.gmPct, T.gmBand)) +
      tot('Source unconfirmed', String(sb.unconfirmed ? sb.unconfirmed.leads : 0) + ' leads') +
      '</div>';
    const MAX_JOBS = 60;
    const jobRows = sb.jobs.slice(0, MAX_JOBS).map((j) => {
      const label = j.source === 'unconfirmed' ? 'Source unconfirmed' : P.labelOf(j.source);
      let tail;
      if (j.status === 'ok') {
        tail = '<td class="lsroi-num">' + money(j.costCents) + (j.estimated ? '<div class="nb-dim nb-xs">includes an estimate</div>' : '') + '</td>' +
          '<td class="lsroi-num">' + money(j.grossProfitCents) + '</td><td class="lsroi-num">' + gm(j.gmPct, j.band) + '</td>';
      } else {
        const why = j.status === 'costs_missing' ? 'Costs missing: ' + j.missingText
          : j.status === 'no_payment' ? 'No payment collected yet' : 'Not finished yet';
        tail = '<td class="lsroi-num">' + money(j.costCents) + '</td><td class="lsroi-num" colspan="2"><span class="' + (j.status === 'costs_missing' ? 'lsroi-warn' : 'nb-dim') + '">' + escHtml(why) + '</span></td>';
      }
      return '<tr><td class="lsroi-source">' + escHtml(_sbName(j.lead)) + '<div class="nb-dim nb-xs">' + escHtml(label) + '</div></td>' +
        '<td class="lsroi-num">' + money(j.collectedCents) + '</td>' + tail + '</tr>';
    }).join('');
    const more = sb.jobs.length > MAX_JOBS ? '<div class="nb-foot">' + (sb.jobs.length - MAX_JOBS) + ' more jobs not shown (costs missing first, then biggest collected).</div>' : '';
    return head + sel + '</div>' + totals +
      '<div class="lsroi-table-wrap"><table class="lsroi-table lsroi-v2"><thead><tr>' +
        '<th>Source</th><th>Leads</th><th>Appts</th><th>Sales</th><th>Spend</th><th>CAC</th><th>GM %</th><th>Profit ROI</th>' +
      '</tr></thead><tbody>' + rows.map(rowHtml).join('') + '</tbody></table></div>' +
      '<div class="nb-foot">Gross profit = money collected minus every logged job cost. A finished job with no crew / sub cost or no materials logged reads "costs missing" and is left out of GM % and Profit ROI until the cost is in (or marked not applicable / costs complete in the Job cost auditor). ' +
        'CAC = the source’s spend ÷ its sales. Profit ROI = gross profit per finished job ÷ CAC, both from the confirmed source: under 2 : 1 red, 2 : 1 to 3 : 1 yellow, 3 : 1 or better green. A lead with no confirmed source is never in a ratio.</div>' +
      (sb.jobs.length ? '<div class="lsroi-table-wrap"><table class="lsroi-table lsroi-v2"><thead><tr>' +
        '<th>Job</th><th>Collected</th><th>Costs</th><th>Gross profit</th><th>GM %</th></tr></thead><tbody>' + jobRows + '</tbody></table></div>' + more : '') +
      '</div>';
  }


  // The time range select (drawn only for the owner).
  document.addEventListener('change', (ev) => {
    const t = ev && ev.target;
    if (!t || !t.hasAttribute || !t.hasAttribute('data-lsroi-range')) return;
    const D = deps();
    _sbRange = D && D.P.RANGES.some((r) => r.key === t.value) ? t.value : 'all';
    if (_rerender) _rerender();
  });

  window.NBDSourceScoreboard = { html, ready: () => !!deps() };
})();
