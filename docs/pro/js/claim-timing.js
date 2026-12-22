/* ══════════════════════════════════════════════════════════════════════
   claim-timing.js — the "Claim timing" strip on an insurance job's Claim
   Details card (game plan row 23, 2026-12-17).

   The goal: our estimate is in the carrier file before the adjuster visit,
   and it reaches the homeowner within 3 days of the roof check. The strip
   shows four dates the rep records, the estimate's due date (roof check +
   3 days), and turns attention-coloured when the estimate isn't delivered
   by day 3 or the adjuster visit comes before the estimate is delivered.

   Internal record-keeping only. Nothing here is customer-facing, nothing is
   drafted or sent, and the only write is the lead doc when the rep presses
   Save (NBD documents; it does not negotiate the claim: Ohio R.C. 3951 /
   KY KRS 367.628).

   Lazy: nothing loads this at boot. claim-core.js's ClaimPanel.render loads
   it (through ScriptLoader) the first time a Claim Details card paints, and
   after every paint this file appends the strip under the card. The page's
   stylesheet for it, css/claim-timing.css, comes in the same way.

   Where each date comes from (first one found wins):
     roof check done   lead.claimTiming.roofCheckDate (the rep, here)
                       → the claim workflow's move past Initial Inspection
                         (lead.claimHistory, insurance-claim.js)
                       → lead.appointmentHeldAt (stage stamp, where present)
                       A booked roof check (lead.inspectionDate) is shown as
                       a hint only: a booking is not a roof check done.
     adjuster visit    lead.adjusterMeetingDate / adjusterMeetingStart, the
                       claim editor's Meeting Date (read only here).
     estimate to HO    lead.claimTiming.estimateDeliveredDate (the rep).
     carrier file      lead.claimTiming.carrierFileDate (the rep)
                       → lead.claimEvidence.estimateInCarrierFile, when the
                         claim evidence checklist has it ticked with a date.

   lead.claimTiming = { roofCheckDate?, estimateDeliveredDate?, carrierFileDate?, updatedAtMs }
   Dates are 'YYYY-MM-DD' in the company's time zone. A key is present only
   when the rep entered that date; Save writes nothing when nothing changed.
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.ClaimTiming) return; // single owner

  var CSS_SRC = '/pro/css/claim-timing.css?v=1';
  var DUE_DAYS = 3;
  var DAY_MS = 86400000;
  var KEYS = ['roofCheckDate', 'estimateDeliveredDate', 'carrierFileDate'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  var esc = window.nbdEsc || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };

  /* ── dates (pure) ──────────────────────────────────────────────────── */

  function cleanYmd(s) {
    s = String(s == null ? '' : s).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    var d = new Date(s + 'T12:00:00Z');
    return (!isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s) ? s : '';
  }
  function utcNoon(ymd) { return Date.parse(ymd + 'T12:00:00Z'); }
  function addDays(ymd, n) {
    var y = cleanYmd(ymd);
    return y ? new Date(utcNoon(y) + n * DAY_MS).toISOString().slice(0, 10) : '';
  }
  // b − a in calendar days.
  function diffDays(a, b) { return Math.round((utcNoon(b) - utcNoon(a)) / DAY_MS); }

  function companyTz() {
    var p = window._companyProfile || {};
    return (typeof p.timeZone === 'string' && p.timeZone) || (typeof p.timezone === 'string' && p.timezone) || 'America/New_York';
  }
  function msToYmd(ms, tz) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return '';
    try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: tz || 'America/New_York' }); }
    catch (e) { return new Date(ms).toISOString().slice(0, 10); }
  }
  // A Firestore Timestamp, a Date, an ISO string or epoch ms → ms (0 when none).
  function toMs(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (typeof v.toMillis === 'function') { try { return v.toMillis(); } catch (e) { return 0; } }
    if (typeof v.toDate === 'function') { try { return v.toDate().getTime(); } catch (e) { return 0; } }
    if (v instanceof Date) return isNaN(v.getTime()) ? 0 : v.getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    if (typeof v === 'string') { var t = Date.parse(v); return isNaN(t) ? 0 : t; }
    return 0;
  }
  function todayYmd(tz) {
    var seam = window.__claimTimingToday; // tests pin "today"
    if (cleanYmd(seam)) return seam;
    return msToYmd(Date.now(), tz);
  }
  function shortDate(ymd) {
    var y = cleanYmd(ymd);
    if (!y) return '';
    var d = new Date(utcNoon(y));
    return WEEKDAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
  }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  /* ── reading the lead (pure) ───────────────────────────────────────── */

  function recorded(lead) {
    var t = (lead && lead.claimTiming && typeof lead.claimTiming === 'object') ? lead.claimTiming : {};
    var out = {};
    KEYS.forEach(function (k) { out[k] = cleanYmd(t[k]); });
    return out;
  }

  // The claim workflow (insurance-claim.js) appends {stage, timestamp} each
  // time it advances; the first entry past Initial Inspection is the day the
  // roof check was done.
  function workflowRoofCheck(lead, tz) {
    var hist = Array.isArray(lead.claimHistory) ? lead.claimHistory : [];
    var best = 0;
    hist.forEach(function (h) {
      if (!h || !h.stage || h.stage === 'initial_inspection') return;
      var ms = toMs(h.timestamp) || toMs(h.completedAt);
      if (ms && (!best || ms < best)) best = ms;
    });
    return msToYmd(best, tz);
  }

  function read(lead, tz) {
    lead = lead || {};
    tz = tz || companyTz();
    var rec = recorded(lead);
    var roof = { date: rec.roofCheckDate, source: rec.roofCheckDate ? 'recorded' : '' };
    if (!roof.date) { var w = workflowRoofCheck(lead, tz); if (w) roof = { date: w, source: 'workflow' }; }
    if (!roof.date) { var h = msToYmd(toMs(lead.appointmentHeldAt), tz); if (h) roof = { date: h, source: 'stage' }; }
    var ev = (lead.claimEvidence && lead.claimEvidence.estimateInCarrierFile) || null;
    var evDate = (ev && ev.done === true) ? cleanYmd(ev.date) : '';
    var carrier = rec.carrierFileDate ? { date: rec.carrierFileDate, source: 'recorded' }
      : (evDate ? { date: evDate, source: 'evidence' } : { date: '', source: '' });
    var start = String(lead.adjusterMeetingStart || '');
    return {
      recorded: rec,
      roofCheck: roof,
      booked: roof.date ? '' : (cleanYmd(lead.inspectionDate) || msToYmd(toMs(lead.inspectionDate), tz)),
      adjusterVisit: { date: cleanYmd(lead.adjusterMeetingDate), start: /^([01]\d|2[0-3]):[0-5]\d$/.test(start) ? start : '' },
      delivered: { date: rec.estimateDeliveredDate, source: rec.estimateDeliveredDate ? 'recorded' : '' },
      carrierFile: carrier
    };
  }

  /* ── the rules (pure) ──────────────────────────────────────────────── */
  // due      roof check + 3 days ('' with no roof check)
  // late     not delivered by the due date (delivered after it, or today is past it)
  // adjusterFirst
  //          the adjuster visit comes before the estimate is delivered:
  //          delivered → the visit is dated before the delivery;
  //          not yet  → the visit is today or past, or falls on or before the due date
  function evaluate(lead, today, tz) {
    var r = read(lead, tz);
    today = cleanYmd(today) || todayYmd(tz || companyTz());
    var roof = r.roofCheck.date, del = r.delivered.date, adj = r.adjusterVisit.date;
    var due = roof ? addDays(roof, DUE_DAYS) : '';
    var late = false, lateBy = 0, daysLeft = null, status;
    if (due && del) {
      late = del > due;
      lateBy = late ? diffDays(due, del) : 0;
      status = late ? 'Estimate delivered ' + shortDate(del) + ', ' + plural(lateBy, 'day') + ' late (due ' + shortDate(due) + ')'
        : 'Estimate delivered ' + shortDate(del) + ', on time (due ' + shortDate(due) + ')';
    } else if (due) {
      daysLeft = diffDays(today, due);
      late = daysLeft < 0;
      status = daysLeft > 0 ? 'Estimate due ' + shortDate(due) + ' · ' + plural(daysLeft, 'day') + ' left'
        : daysLeft === 0 ? 'Estimate due today (' + shortDate(due) + ')'
        : 'Estimate due ' + shortDate(due) + ' · ' + plural(-daysLeft, 'day') + ' overdue';
    } else if (del) {
      status = 'Estimate delivered ' + shortDate(del) + '. Record the roof check date to see if it was on time.';
    } else {
      status = 'Record the roof check date to start the 3-day count for the estimate.';
    }

    var warnings = [];
    var adjusterFirst = false;
    if (adj) {
      if (del) {
        adjusterFirst = adj < del;
        if (adjusterFirst) warnings.push('The adjuster visit (' + shortDate(adj) + ') came before the estimate was delivered (' + shortDate(del) + ').');
      } else if (adj < today) {
        adjusterFirst = true;
        warnings.push('The adjuster visit (' + shortDate(adj) + ') came before the estimate was delivered.');
      } else if (adj === today) {
        adjusterFirst = true;
        warnings.push('The adjuster visit is today and the estimate is not delivered yet.');
      } else if (due && adj <= due) {
        adjusterFirst = true;
        warnings.push('The adjuster visit (' + shortDate(adj) + ') is on or before the estimate due date. Deliver the estimate before the visit.');
      }
    }
    if (late && !del) warnings.unshift('The estimate is past its 3-day mark and not delivered yet.');
    return {
      roofCheck: r.roofCheck, booked: r.booked, adjusterVisit: r.adjusterVisit, delivered: r.delivered, carrierFile: r.carrierFile,
      today: today, due: due, daysLeft: daysLeft, late: late, lateBy: lateBy, adjusterFirst: adjusterFirst,
      attention: late || adjusterFirst, status: status, warnings: warnings
    };
  }

  // The Save patch. input = { roofCheckDate, estimateDeliveredDate, carrierFileDate }
  // (the editor's raw values). { patch } | { unchanged: true } | { error }.
  function buildUpdate(input, lead, today, nowMs) {
    input = input || {};
    today = cleanYmd(today) || todayYmd(companyTz());
    var was = recorded(lead || {});
    var next = {}, changed = false;
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i];
      var raw = String(input[k] == null ? '' : input[k]).trim();
      var v = cleanYmd(raw);
      if (raw && !v) return { error: 'That is not a real date.' };
      if (v && v > today) return { error: 'A date later than today can\'t be recorded here.' };
      if (v) next[k] = v;
      if (v !== was[k]) changed = true;
    }
    if (!changed) return { unchanged: true };
    next.updatedAtMs = typeof nowMs === 'number' ? nowMs : Date.now();
    return { patch: { claimTiming: next, updatedAt: new Date() } };
  }

  /* ── the strip (HTML) ──────────────────────────────────────────────── */

  var SOURCE_NOTE = {
    workflow: 'from the claim workflow',
    stage: 'from the pipeline stage',
    evidence: 'from the claim evidence checklist'
  };
  function value(date, source, empty) {
    if (!date) return '<span class="ctm-muted">' + esc(empty) + '</span>';
    return esc(shortDate(date)) + (SOURCE_NOTE[source] ? ' <span class="ctm-muted">· ' + esc(SOURCE_NOTE[source]) + '</span>' : '');
  }
  function line(label, html) {
    return '<div class="ctm-row"><div class="ctm-label">' + esc(label) + '</div><div class="ctm-value">' + html + '</div></div>';
  }
  function meetingText(v) {
    if (!v.date) return '';
    var t = '';
    if (v.start) {
      var h = Number(v.start.slice(0, 2)), m = v.start.slice(3, 5);
      t = ' · ' + ((h % 12) || 12) + ':' + m + (h < 12 ? ' am' : ' pm');
    }
    return esc(shortDate(v.date) + t);
  }

  function stripHtml(lead, editable, today, tz) {
    var e = evaluate(lead, today, tz);
    var roofEmpty = e.booked ? 'Not recorded (booked for ' + shortDate(e.booked) + ')' : 'Not recorded';
    return '<div class="ctm' + (e.attention ? ' ctm-attn' : '') + '" data-claim-timing>' +
      '<div class="ctm-head">' +
        '<div class="ctm-title">Claim timing</div>' +
        (editable ? '<button type="button" data-action="openClaimTimingEditor" class="ctm-btn">✎ Record dates</button>' : '') +
      '</div>' +
      '<div class="ctm-status" role="status">' + (e.attention ? '<span class="ctm-sr">Needs attention: </span>' : '') + esc(e.status) + '</div>' +
      e.warnings.map(function (w) { return '<div class="ctm-warn">' + esc(w) + '</div>'; }).join('') +
      line('Roof check done', value(e.roofCheck.date, e.roofCheck.source, roofEmpty)) +
      line('Adjuster visit scheduled for', meetingText(e.adjusterVisit) || '<span class="ctm-muted">Not set (✎ Edit on the claim)</span>') +
      line('Estimate delivered to the homeowner', value(e.delivered.date, e.delivered.source, 'Not recorded')) +
      line('Homeowner says it is in the carrier file', value(e.carrierFile.date, e.carrierFile.source, 'Not recorded')) +
    '</div>';
  }

  var cssAsked = false;
  function askCss() {
    if (cssAsked) return;
    cssAsked = true;
    try { if (window.ScriptLoader && typeof window.ScriptLoader.load === 'function') window.ScriptLoader.load(CSS_SRC); } catch (e) {}
  }

  // Append (or replace) the strip under the card claim-core just painted.
  // Only customer.html's #insurancePanel is editable: the editor rides its
  // data-action delegate. The dashboard's phone copy is read only.
  function paint(containerId, lead) {
    var id = containerId || 'insurancePanel';
    var el = document.getElementById(id);
    if (!el) return;
    askCss();
    var html = stripHtml(lead || window._currentLead || {}, id === 'insurancePanel');
    var old = typeof el.querySelector === 'function' ? el.querySelector('[data-claim-timing]') : null;
    if (old && typeof old.remove === 'function') old.remove();
    if (typeof el.insertAdjacentHTML === 'function') el.insertAdjacentHTML('beforeend', html);
    else el.innerHTML += html;
  }

  /* ── editor (customer.html) ────────────────────────────────────────── */

  function dateField(label, id, v, hint) {
    return '<div class="mfield ctm-field"><label for="' + id + '" class="ccx-dblock-cm-fs11px">' + esc(label) + '</label>' +
      '<input type="date" id="' + id + '" value="' + esc(v || '') + '" class="ccx-wd100-bgrgba2552-bd1pxsolid">' +
      (hint ? '<div class="ctm-hint">' + esc(hint) + '</div>' : '') + '</div>';
  }

  window.openClaimTimingEditor = function () {
    if (window.NBDRole && typeof window.NBDRole.guard === 'function' && !window.NBDRole.guard()) return; // view-only roles
    var lead = window._currentLead || {};
    var r = read(lead);
    var rec = r.recorded;
    var old = document.getElementById('claimTimingModal');
    if (old) old.remove();
    var roofHint = !rec.roofCheckDate && r.roofCheck.date ? 'Now read ' + SOURCE_NOTE[r.roofCheck.source] + ': ' + shortDate(r.roofCheck.date) + '. Enter a date to record it here.'
      : (!r.roofCheck.date && r.booked ? 'Booked for ' + shortDate(r.booked) + '. Enter the day it was done.' : '');
    var carrierHint = !rec.carrierFileDate && r.carrierFile.date ? 'Now read ' + SOURCE_NOTE[r.carrierFile.source] + ': ' + shortDate(r.carrierFile.date) + '.' : '';
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.id = 'claimTimingModal';
    bg.innerHTML =
      '<div class="modal ccx-maxw560px-wd100-max86vh">' +
        '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
          '<div class="ccx-ffbarlowco-fs20px-w800">Claim timing</div>' +
          '<button type="button" data-action="closeClaimTimingEditor" aria-label="Close" class="ccx-bgnone-bdnone-cm">×</button>' +
        '</div>' +
        '<div class="ctm-hint">The estimate is due 3 days after the roof check, and should be in the carrier file before the adjuster visit. Leave a date blank if it has not happened.</div>' +
        dateField('Roof check done', 'ctmRoofCheck', rec.roofCheckDate, roofHint) +
        dateField('Estimate delivered to the homeowner', 'ctmDelivered', rec.estimateDeliveredDate, '') +
        dateField('Homeowner says it is in the carrier file', 'ctmCarrierFile', rec.carrierFileDate, carrierHint) +
        '<div class="ctm-hint">Adjuster visit: ' + (r.adjusterVisit.date ? meetingText(r.adjusterVisit) : 'not set') + '. Change it with ✎ Edit on the claim (Meeting Date).</div>' +
        '<div class="ccx-dflex-gap10px-mt16px">' +
          '<button type="button" data-action="closeClaimTimingEditor" class="ccx-fx1-bgnone-bd1pxsolid">Cancel</button>' +
          '<button type="button" id="ctmSaveBtn" data-action="saveClaimTiming" class="ccx-fx2-bgorange-bdnone">SAVE DATES</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(bg);
    if (window.nbdModal) window.nbdModal.open('claimTimingModal');
    else bg.classList.add('open');
  };

  window.closeClaimTimingEditor = function () {
    if (window.nbdModal) window.nbdModal.close('claimTimingModal');
    var el = document.getElementById('claimTimingModal');
    if (el) el.classList.remove('open');
  };

  function toast(m, k) { if (typeof window.showToast === 'function') window.showToast(m, k); }

  window.saveClaimTiming = async function () {
    if (window.NBDRole && typeof window.NBDRole.guard === 'function' && !window.NBDRole.guard()) return;
    var btn = document.getElementById('ctmSaveBtn');
    var val = function (id) { var e = document.getElementById(id); return e ? String(e.value || '').trim() : ''; };
    var lead = window._currentLead || {};
    var res = buildUpdate({ roofCheckDate: val('ctmRoofCheck'), estimateDeliveredDate: val('ctmDelivered'), carrierFileDate: val('ctmCarrierFile') }, lead);
    if (res.error) { toast(res.error, 'error'); return; }
    if (res.unchanged) { window.closeClaimTimingEditor(); toast('No dates changed', 'info'); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'SAVING…'; }
    try {
      await window.updateDoc(window.doc(window.db, 'leads', window._customerId), res.patch);
      if (window._currentLead) window._currentLead.claimTiming = res.patch.claimTiming;
      if (window.ClaimPanel && typeof window.ClaimPanel.render === 'function') window.ClaimPanel.render('insurancePanel', window._currentLead);
      window.closeClaimTimingEditor();
      toast('Claim timing saved', 'success');
    } catch (e) {
      console.error('Claim timing save failed:', e);
      toast('Could not save the claim timing: ' + (e && e.message ? e.message : 'unknown error'), 'error');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'SAVE DATES'; }
  };

  window.ClaimTiming = {
    DUE_DAYS: DUE_DAYS,
    cleanYmd: cleanYmd,
    addDays: addDays,
    diffDays: diffDays,
    msToYmd: msToYmd,
    read: read,
    evaluate: evaluate,
    buildUpdate: buildUpdate,
    stripHtml: stripHtml,
    paint: paint
  };
})();
