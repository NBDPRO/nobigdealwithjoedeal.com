/**
 * leads-csv-export.js — the pipeline "Export CSV" (Tools menu, command
 * palette). Lazy since 2026-12-14 (CRM-041 boot-budget follow-up): tools.js
 * keeps a small exportLeadsCSV() that fetches this file through
 * ScriptLoader.load on the first export, then runs it. Nothing here runs at
 * page load, so it adds no boot bytes.
 *
 * window.NBDLeadsCsv = { exportLeadsCSV, leadsCsvTable, csvSafe }
 */
(function () {
  'use strict';
  if (window.NBDLeadsCsv) return;
  // ══ LEAD EXPORT CSV ═══════════════════════════════════════════════════════
  // Spreadsheet formula neutralising (CRM audit 2026-11-06, VW-F150) — the same
  // rule data-export.js applies: a cell starting = + - @ tab or CR is demoted to
  // text with a leading ' unless it is a plain signed number (a -1500 credit
  // must still sum). Lead names and notes come from the public intake form.
  function _csvSafe(s) {
    if (!/^[=+\-@\t\r]/.test(s)) return s;
    if (/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(s)) return s;
    return "'" + s;
  }

  // CRM-041 (2026-12-14): the export also carries each lead's CRM ids, last
  // activity and what the dashboard has already loaded about its estimates,
  // invoices, events and photos. The first 14 columns keep their order, so a
  // sheet built on the old export still lines up. Nothing here reads Firestore
  // per lead: estimates are window._estimates, tasks and events the
  // window._taskCache the task list loads, photos only the bags
  // window._photoCache already holds, invoices one cached read
  // (NBDRevenue.loadInvoices). A count left blank means "not loaded", never 0.
  // Documents live in each lead's own subcollection and are not in the export.
  var _CSV_ACTIVITY_FIELDS = ['updatedAt', 'lastContactedAt', 'lastActivityAt', 'stageStartedAt', 'lastInboundAt', 'createdAt'];
  function _csvDate(v) {
    if (!v) return null;
    let d = null;
    if (typeof v.toDate === 'function') { try { d = v.toDate(); } catch (_) { d = null; } }
    else if (v instanceof Date) d = v;
    else if (typeof v === 'object' && typeof v.seconds === 'number') d = new Date(v.seconds * 1000);
    else d = new Date(v);
    return (d && !isNaN(d.getTime())) ? d : null;
  }
  function _csvDay(v) { const d = _csvDate(v); return d ? d.toLocaleDateString() : ''; }
  function _csvNewest(list, field) {
    let best = null, bestMs = -Infinity;
    (list || []).forEach((x) => {
      const d = _csvDate(x && x[field]);
      const ms = d ? d.getTime() : 0;
      if (!best || ms > bestMs) { best = x; bestMs = ms; }
    });
    return best;
  }
  function _leadsCsvTable(leads, ctx) {
    const c = ctx || {};
    const ER = c.estimateRows || {};
    const estName = ER.estimateName || ((e) => (e && (e.title || e.name || e.addr)) || 'Estimate');
    const estValue = ER.estimateValue || ((e) => Number(e && (e.grandTotal != null ? e.grandTotal : e.total != null ? e.total : e.amount)) || 0);
    const byLead = (list) => {
      const m = Object.create(null);
      (list || []).forEach((x) => { if (x && x.leadId && x.deleted !== true) (m[x.leadId] = m[x.leadId] || []).push(x); });
      return m;
    };
    const estBy = byLead(c.estimates);
    const invoicesLoaded = Array.isArray(c.invoices);
    const invBy = byLead((c.invoices || []).filter((i) => i && String(i.status || '').toLowerCase() !== 'void'));
    const tasks = c.taskCache || null;
    const photos = c.photoCache || null;
    const nowMs = typeof c.nowMs === 'number' ? c.nowMs : Date.now();
    const money = (n) => (Number(n) > 0 ? (Math.round(Number(n) * 100) / 100).toFixed(2) : '');

    const headers = [
      'First Name','Last Name','Address','Phone','Email','Stage','Source',
      'Damage Type','Claim Status','Insurance Carrier','Job Value','Follow Up',
      'Notes','Created',
      'Customer #','CRM ID','Last Activity',
      'Estimates','Latest Estimate','Latest Estimate Date','Latest Estimate Total','Latest Estimate Status','Estimate Valid Through',
      'Invoices','Latest Invoice Status','Latest Invoice Total',
      'Open Tasks','Next Event','Photos',
      'Scheduled Start','Scheduled End',
      // J-041: the job's classification, as labels (stored values in the full export)
      'Job Type','Funding','Work Type','Trades','Loss Cause','Property'
    ];
    const JC = (typeof window !== 'undefined' && window.NBDJobClass) || null;
    const lbl = (fn, v) => (v ? (JC ? JC[fn](v) : String(v)) : '');

    const rows = leads.map((l) => {
      let last = null;
      _CSV_ACTIVITY_FIELDS.forEach((f) => { const d = _csvDate(l && l[f]); if (d && (!last || d > last)) last = d; });
      const ests = estBy[l.id] || [];
      const est = _csvNewest(ests, 'createdAt');
      const invs = invBy[l.id] || [];
      const inv = _csvNewest(invs, 'createdAt');
      const taskList = (tasks && Array.isArray(tasks[l.id])) ? tasks[l.id] : null;
      const openTasks = taskList ? taskList.filter((t) => t && t.done !== true && t.type !== 'event').length : '';
      let nextEvent = '';
      if (taskList) {
        const upcoming = taskList
          .filter((t) => t && t.type === 'event' && t.done !== true)
          .map((t) => _csvDate(t.eventAt))
          .filter((d) => d && d.getTime() >= nowMs)
          .sort((a, b) => a - b);
        nextEvent = upcoming.length ? upcoming[0].toLocaleString() : '';
      }
      const photoBag = (photos && Array.isArray(photos[l.id])) ? photos[l.id] : null;
      return [
        l.firstName||'', l.lastName||'', l.address||'', l.phone||'', l.email||'',
        l.stage||'', l.source||'', l.damageType||'', l.claimStatus||'',
        l.insCarrier||'', l.jobValue||'', l.followUp||'',
        (l.notes||'').replace(/,/g,';').replace(/\n/g,' '),
        l.createdAt?.toDate ? l.createdAt.toDate().toLocaleDateString() : '',
        l.customerId || '', l.id || '', last ? last.toLocaleDateString() : '',
        c.estimates ? ests.length : '',
        est ? estName(est) : '', est ? _csvDay(est.createdAt) : '', est ? money(estValue(est)) : '',
        est ? String(est.signatureStatus || est.status || '') : '',
        (est && /^\d{4}-\d{2}-\d{2}$/.test(String(est.validThrough || ''))) ? est.validThrough : '',
        invoicesLoaded ? invs.length : '',
        inv ? String(inv.status || '') : '', inv ? money(inv.total) : '',
        openTasks, nextEvent, photoBag ? photoBag.length : '',
        _csvDay(l.scheduledStart || l.scheduledDate), _csvDay(l.scheduledEndDate),
        l.jobType || '', lbl('fundingLabel', l.fundingType), lbl('workTypeLabel', l.workType),
        Array.isArray(l.trades) ? l.trades.map((t) => (JC ? JC.tradeLabel(t) : t)).join('; ') : '',
        lbl('lossCauseLabel', l.lossCause), l.propertyClass ? lbl('propertyLabel', l.propertyClass) : ''
      ];
    });
    return { headers, rows };
  }

  async function exportLeadsCSV() {
    const leads = window._leads || [];
    if (!leads.length) { showToast('No leads to export', 'error'); return; }

    // One cached read for invoices (the same list the revenue widgets use);
    // left blank if it does not answer within a few seconds.
    let invoices = null;
    try {
      const R = window.NBDRevenue;
      if (R && typeof R.cached === 'function' && Array.isArray(R.cached())) invoices = R.cached();
      else if (R && typeof R.loadInvoices === 'function') {
        showToast('Preparing the export…', 'info');
        invoices = await Promise.race([R.loadInvoices(), new Promise((res) => setTimeout(() => res(null), 4000))]);
      }
    } catch (_) { invoices = null; }

    const table = _leadsCsvTable(leads, {
      estimates: Array.isArray(window._estimates) ? window._estimates : null,
      invoices: Array.isArray(invoices) ? invoices : null,
      taskCache: window._taskCache || null,
      photoCache: window._photoCache || null,
      estimateRows: window.NBDCustomerEstimateRows || null
    });
    const headers = table.headers;
    const rows = table.rows.map((r) => r.map(v => `"${_csvSafe(String(v)).replace(/"/g,'""')}"`));

    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], {type:'text/csv'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    let _isNbd = true;
    try { if (typeof window._isNbdPlatformTenant === 'function') _isNbd = !!window._isNbdPlatformTenant(); } catch (_) { /* keep NBD */ }
    a.download = `${_isNbd ? 'NBD-' : ''}Leads-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`✓ Exported ${leads.length} leads to CSV`, 'success');
  }
  // ══ END LEAD EXPORT ════════════════════════════════════════════════════════

  window.NBDLeadsCsv = { exportLeadsCSV: exportLeadsCSV, leadsCsvTable: _leadsCsvTable, csvSafe: _csvSafe };
})();
