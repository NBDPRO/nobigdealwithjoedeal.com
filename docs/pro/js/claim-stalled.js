/* ══════════════════════════════════════════════════════════════════════
   claim-stalled.js — the internal "Stalled claim" note on an insurance
   job's Claim Details card (game plan row 28, 2026-12-17).

   When a claim is open (filed, adjuster scheduled, approved or
   supplementing; not paid out, denied, closed or lost) and nothing has
   moved on it for 14 days or more, the card shows how many days, what the
   last movement was, and the reset packet as a checklist for the rep:
   separate documents (roof check photo report, weather / storm date record,
   detailed estimate, product availability / repairability note) plus a
   one-page summary of what was sent and when. Each line says whether a
   matching document is already in the job's Files and jumps to the page's
   existing entry for it (Photo Report button, Storm History Report tile,
   Estimates panel, Files panel).

   Documentation only. Nothing here generates, drafts or sends anything,
   and nothing here writes anywhere: no claim mail, no adjuster or
   homeowner drafts (NBD documents the loss; it does not negotiate the
   claim: Ohio R.C. 3951 / KY KRS 367.628). Rep-facing only, never on a
   customer surface.

   Dark: ships behind the client flag `claimStalledCheck`
   (feature_flags/_default or feature_flags/{uid}; absent = off).
   claim-core.js's ClaimPanel.render loads this file through ScriptLoader
   only when the flag is on, and only for customer.html's #insurancePanel
   (the page that has the job's Files list and the document entries).

   "Moved" = the newest dated event among (first found per source):
     claim workflow    lead.claimHistory[].timestamp / completedAt
                       (insurance-claim.js advance)
     claim timing      lead.claimTiming.roofCheckDate / estimateDeliveredDate /
                       carrierFileDate (claim-timing.js, where present)
     carrier log       lead.carrierLog[].date (claim-evidence-log.js, where present)
     status change     lead.claimStatusChangedAtMs (claim-core.js saveClaimEdits
                       stamps it when the status changes)
     documents         window._customerDocs[].date (customer-documents.js),
                       deleted rows skipped
   Events dated after today are ignored. With no dated event at all the note
   does not show (it can't say how long), and on customer.html it waits for
   the Files list to load before deciding.
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.ClaimStalled) return; // single owner

  var FLAG = 'claimStalledCheck';
  var CSS_SRC = '/pro/css/claim-stalled.css?v=1';
  var STALL_DAYS = 14;
  var DAY_MS = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // A claim with the carrier that is still in play.
  var OPEN_STATUSES = ['Claim Filed', 'Adjuster Scheduled', 'Approved', 'Supplementing'];

  // Our own labels for the 11 workflow stages (insurance-claim.js ids).
  var STAGE_LABELS = {
    initial_inspection: 'Roof check',
    documentation: 'Documentation',
    claim_filed: 'Claim filed',
    adjuster_scheduled: 'Adjuster scheduled',
    adjuster_visit: 'Adjuster visit',
    estimate_review: 'Estimate review',
    supplement_filed: 'Supplement filed',
    approved: 'Approved',
    work_scheduled: 'Work scheduled',
    completed: 'Completed',
    denied: 'Denied'
  };
  var TIMING_LABELS = {
    roofCheckDate: 'Roof check date recorded',
    estimateDeliveredDate: 'Estimate delivered to the homeowner',
    carrierFileDate: 'Homeowner said the estimate is in the carrier file'
  };
  var CARRIER_KINDS = {
    submitted: 'submitted',
    carrier_response: 'carrier response',
    written_confirmation: 'written confirmation received',
    outcome: 'outcome'
  };

  // The reset packet. `goTo` names a spot on customer.html (claimStalledGoTo).
  var PACKET = [
    { key: 'photoReport', label: 'Roof check photo report',
      hint: 'Dated photos of the damage, as its own document.',
      goTo: 'photo', goLabel: 'Go to Photo Report' },
    { key: 'weather', label: 'Weather / storm date record',
      hint: 'The storm date and the weather record behind it, as its own document.',
      goTo: 'storm', goLabel: 'Go to Storm History Report' },
    { key: 'estimate', label: 'Detailed estimate',
      hint: 'The line-item estimate, as its own document.',
      goTo: 'estimate', goLabel: 'Go to Estimates' },
    { key: 'product', label: 'Product availability / repairability note',
      hint: 'Compatibility, availability and repairability of the installed product. No template yet: add it in Files.',
      goTo: 'files', goLabel: 'Go to Files' },
    { key: 'summary', label: 'One-page summary of what was sent and when',
      hint: 'Each document above with the date it went out.',
      goTo: 'files', goLabel: 'Go to Files' }
  ];
  var GOTO = {
    photo: { sel: '[data-action="openPhotoReportPicker"]' },
    storm: { sel: '[data-doc-type="storm_history_report"]', fold: 'docTemplatesFold' },
    estimate: { sel: '#estimatesPanelTitle' },
    files: { sel: '#docsPanelTitle' }
  };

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
  // A 'YYYY-MM-DD' string stays as it is; anything else is read as a moment.
  function toYmd(v, tz) {
    var y = typeof v === 'string' ? cleanYmd(v) : '';
    return y || msToYmd(toMs(v), tz);
  }
  function todayYmd(tz) {
    var seam = window.__claimStalledToday; // tests pin "today"
    if (cleanYmd(seam)) return seam;
    return msToYmd(Date.now(), tz);
  }
  function shortDate(ymd) {
    var y = cleanYmd(ymd);
    if (!y) return '';
    var d = new Date(utcNoon(y));
    return WEEKDAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
  }

  /* ── the open-claim filter (pure) ──────────────────────────────────── */

  function claimStatus(lead) {
    var C = window.ClaimCore;
    if (C && typeof C.normalizeClaim === 'function') return C.normalizeClaim(lead).status;
    return lead.claimStatus || 'No Claim';
  }
  function stageKey(lead) { return String(lead.stage || '').trim().toLowerCase().replace(/\s+/g, '_'); }
  function isLost(lead) {
    if (lead.stageRole === 'lost') return true;
    var k = stageKey(lead);
    if (!k) return false;
    if (typeof window.isLostStage === 'function') { try { if (window.isLostStage(lead.stage)) return true; } catch (e) {} }
    return k === 'lost' || k === 'closed_lost';
  }
  // { open, why } — why names what closes it ('' when open).
  function openClaim(lead) {
    lead = lead || {};
    if (lead.deleted === true || lead.isDeleted === true || lead.archived === true) return { open: false, why: 'archived' };
    if (isLost(lead)) return { open: false, why: 'lost' };
    if (stageKey(lead) === 'closed') return { open: false, why: 'closed' };
    var s = claimStatus(lead);
    if (OPEN_STATUSES.indexOf(s) === -1) return { open: false, why: s === 'Paid Out' ? 'paid' : (s === 'Denied' ? 'denied' : 'no_claim') };
    return { open: true, why: '' };
  }

  /* ── what moved, and when (pure) ───────────────────────────────────── */

  // Every dated movement on the claim, newest first. docs = the normalized
  // Files rows (customer-documents.js: { name, date, deleted }).
  function movements(lead, docs, tz) {
    lead = lead || {};
    tz = tz || companyTz();
    var out = [];
    function add(ymd, source, label) { if (ymd) out.push({ ymd: ymd, source: source, label: label }); }

    (Array.isArray(lead.claimHistory) ? lead.claimHistory : []).forEach(function (h) {
      if (!h || typeof h !== 'object') return;
      var ymd = msToYmd(toMs(h.timestamp) || toMs(h.completedAt), tz);
      add(ymd, 'workflow', 'Claim workflow moved to ' + (STAGE_LABELS[h.stage] || 'the next stage'));
    });

    var t = (lead.claimTiming && typeof lead.claimTiming === 'object') ? lead.claimTiming : {};
    Object.keys(TIMING_LABELS).forEach(function (k) { add(cleanYmd(t[k]), 'timing', TIMING_LABELS[k]); });

    (Array.isArray(lead.carrierLog) ? lead.carrierLog : []).forEach(function (e) {
      if (!e || typeof e !== 'object' || !CARRIER_KINDS[e.kind]) return;
      add(cleanYmd(e.date), 'carrier', 'Carrier log: ' + CARRIER_KINDS[e.kind]);
    });

    var st = msToYmd(toMs(lead.claimStatusChangedAtMs), tz);
    if (st) add(st, 'status', 'Claim status set to ' + claimStatus(lead));

    (Array.isArray(docs) ? docs : []).forEach(function (d) {
      if (!d || d.deleted === true) return;
      add(toYmd(d.date, tz), 'document', 'Document added: ' + String(d.name || 'Document'));
    });

    out.sort(function (a, b) { return a.ymd < b.ymd ? 1 : (a.ymd > b.ymd ? -1 : 0); });
    return out;
  }

  /* ── the reset packet (pure) ───────────────────────────────────────── */

  function docKind(d) {
    var name = String(d.name || d.typeName || '');
    var type = String(d.docType || '');
    if (d.source === 'photo_report' || /photo\s*report/i.test(name)) return 'photoReport';
    if (type === 'storm_history_report' || /storm|weather|hail\s*report|wind\s*report/i.test(name)) return 'weather';
    if (/availab|repairab|discontinu|compatib|product\s*spec/i.test(name)) return 'product';
    if (/summary/i.test(name) && /claim|reset|packet|sent/i.test(name)) return 'summary';
    if (type === 'proposal' || type === 'proposal_options' || /estimate/i.test(name)) return 'estimate';
    return '';
  }
  // The five lines, each with the newest matching document in Files (or null).
  function packet(docs, tz) {
    var newest = {};
    (Array.isArray(docs) ? docs : []).forEach(function (d) {
      if (!d || d.deleted === true) return;
      var k = docKind(d);
      if (!k) return;
      var ymd = toYmd(d.date, tz);
      if (!newest[k] || (ymd && ymd > newest[k].ymd)) newest[k] = { ymd: ymd, name: String(d.name || 'Document') };
    });
    return PACKET.map(function (p) {
      return { key: p.key, label: p.label, hint: p.hint, goTo: p.goTo, goLabel: p.goLabel, onFile: newest[p.key] || null };
    });
  }

  /* ── the rule (pure) ───────────────────────────────────────────────── */
  // opts = { docs, today, tz }. stalled = open claim, a dated movement on
  // file, and today − the newest movement ≥ 14 days.
  function evaluate(lead, opts) {
    opts = opts || {};
    var tz = opts.tz || companyTz();
    var today = cleanYmd(opts.today) || todayYmd(tz);
    var oc = openClaim(lead);
    var moved = movements(lead, opts.docs, tz).filter(function (m) { return m.ymd <= today; });
    var last = moved[0] || null;
    var days = last ? diffDays(last.ymd, today) : null;
    return {
      open: oc.open,
      why: oc.why,
      today: today,
      last: last,
      days: days,
      stalled: !!(oc.open && last && days >= STALL_DAYS),
      packet: packet(opts.docs, tz)
    };
  }

  /* ── the note (HTML) ───────────────────────────────────────────────── */

  function noteHtml(r) {
    if (!r || !r.stalled) return '';
    var rows = r.packet.map(function (p) {
      var have = p.onFile
        ? '<span class="cst-have">On file' + (p.onFile.ymd ? ' · ' + esc(shortDate(p.onFile.ymd)) : '') + ' · ' + esc(p.onFile.name) + '</span>'
        : '<span class="cst-missing">Not on file yet</span>';
      return '<li class="cst-item' + (p.onFile ? ' cst-done' : '') + '">' +
        '<div class="cst-item-main">' +
          '<div class="cst-item-label">' + esc(p.label) + '</div>' +
          '<div class="cst-item-hint">' + esc(p.hint) + '</div>' +
          '<div class="cst-item-state">' + have + '</div>' +
        '</div>' +
        '<button type="button" class="cst-go" data-action="claimStalledGoTo" data-arg="' + esc(p.goTo) + '">' + esc(p.goLabel) + '</button>' +
      '</li>';
    }).join('');
    return '<div class="cst" data-claim-stalled role="note">' +
      '<div class="cst-title">Stalled claim · no movement in ' + r.days + ' days</div>' +
      '<div class="cst-last">Last movement: ' + esc(r.last.label) + ' (' + esc(shortDate(r.last.ymd)) + ').</div>' +
      '<div class="cst-lead">Reset packet: send each piece as its own document, then a one-page summary of what was sent and when. Internal checklist: nothing here is generated or sent.</div>' +
      '<ul class="cst-list">' + rows + '</ul>' +
    '</div>';
  }

  /* ── painting (customer.html) ──────────────────────────────────────── */

  var cssAsked = false;
  function askCss() {
    if (cssAsked) return;
    cssAsked = true;
    try { if (window.ScriptLoader && typeof window.ScriptLoader.load === 'function') window.ScriptLoader.load(CSS_SRC); } catch (e) {}
  }
  function flagOn() {
    var f = window.NBDFlags;
    return !!(f && typeof f.enabled === 'function' && f.enabled(FLAG));
  }

  var DOCS_WAIT_TRIES = 15;
  var waitTimer = 0;
  // Put the note (or nothing) on the card claim-core just painted, right
  // under its header row. Waits for the Files list (window._customerDocs)
  // so a job whose only recent movement is a document isn't called stalled.
  function paint(containerId, lead, tries) {
    var id = containerId || 'insurancePanel';
    if (id !== 'insurancePanel' || !flagOn()) return;
    var el = document.getElementById(id);
    if (!el) return;
    if (!Array.isArray(window._customerDocs)) {
      var n = (tries || 0) + 1;
      if (n <= DOCS_WAIT_TRIES && typeof setTimeout === 'function' && !waitTimer) {
        waitTimer = setTimeout(function () { waitTimer = 0; paint(id, window._currentLead || lead, n); }, 1000);
      }
      return;
    }
    var html = noteHtml(evaluate(lead || window._currentLead || {}, { docs: window._customerDocs }));
    var old = typeof el.querySelector === 'function' ? el.querySelector('[data-claim-stalled]') : null;
    if (old && typeof old.remove === 'function') old.remove();
    if (!html) return;
    askCss();
    var head = el.firstElementChild;
    if (head && typeof head.insertAdjacentHTML === 'function') head.insertAdjacentHTML('afterend', html);
    else if (typeof el.insertAdjacentHTML === 'function') el.insertAdjacentHTML('afterbegin', html);
    else el.innerHTML = html + el.innerHTML;
  }

  // Jump to the page's own entry for a packet line. Opens nothing, makes nothing.
  window.claimStalledGoTo = function (which) {
    var g = GOTO[which];
    if (!g) return;
    if (g.fold) { var f = document.getElementById(g.fold); if (f && f.open === false) f.open = true; }
    var t = typeof document.querySelector === 'function' ? document.querySelector(g.sel) : null;
    if (!t) { if (typeof window.showToast === 'function') window.showToast('That section is not on this page', 'info'); return; }
    try { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
    try { if (typeof t.focus === 'function') t.focus({ preventScroll: true }); } catch (e) {}
  };

  window.ClaimStalled = {
    FLAG: FLAG,
    STALL_DAYS: STALL_DAYS,
    OPEN_STATUSES: OPEN_STATUSES,
    openClaim: openClaim,
    movements: movements,
    packet: packet,
    evaluate: evaluate,
    noteHtml: noteHtml,
    paint: paint
  };
})();
