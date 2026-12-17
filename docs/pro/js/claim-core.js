/* ══════════════════════════════════════════════════════════════════════
   claim-core.js — ONE canonical view of an insurance claim.

   Claim data historically lived in four unsynchronized layers:
     1. Flat lead-doc fields written by the dashboard lead modal
        (claimStatus, insCarrier, claimNumber, policyNumber, dateOfLoss,
        deductibleOrOwedByHO, supplementStatus, scopeOfWork…)
     2. insurance-claim.js — the 11-stage claimStage workflow, which read
        DIFFERENT names (insuranceCarrier, deductible) and wrote
        claimStatus:'in_progress' (not one of the 7 dropdown values).
     3. The pipeline insurance track (lead.stage) — untouched here.
     4. estimate docs' claim object ({carrier, number, adjuster, …}).

   This module is the arbiter for (1)+(2)+(4):
     • ClaimCore.normalizeClaim(lead) — canonical read view resolving all
       legacy field-name variants.
     • ClaimCore.claimStatusFromStage(stageId) — maps the 11 workflow
       stages onto the 7 claimStatus values so advancing the workflow
       keeps the coarse status in sync (insurance-claim.js calls this).
     • ClaimPanel.render(containerId, lead) — the RoofLink-style Claim
       Details panel on customer.html: deductible hero, status chip,
       claim facts grid, and tap-to-call contact slots for Adjuster /
       Claim Handler / Mortgage Company.
     • openClaimEditor / saveClaimEdits / closeClaimEditor — the editor
       modal (canonical nbdModal .modal-bg pair, CSP-safe: zero inline
       handlers; buttons ride customer.html's generic data-action
       delegate which resolves window[fnName]).

   Contact fields are stored FLAT on the lead doc (adjusterName /
   adjusterPhone / adjusterEmail are already declared in types.js;
   claimHandler* / mortgageCompany* follow the same convention) so the
   lead modal, rules, and exports keep working with plain field paths.
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.ClaimCore) return; // single owner

  var esc = window.nbdEsc || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };

  // The 7 canonical claimStatus values (dashboard.html #lClaimStatus).
  var STATUS_VALUES = ['No Claim', 'Claim Filed', 'Adjuster Scheduled', 'Approved', 'Supplementing', 'Paid Out', 'Denied'];

  // 11 workflow stages (insurance-claim.js CLAIM_STAGES) → coarse status.
  // initial_inspection/documentation are pre-filing legwork, so the claim
  // itself is still "No Claim".
  var STAGE_TO_STATUS = {
    initial_inspection: 'No Claim',
    documentation:      'No Claim',
    claim_filed:        'Claim Filed',
    adjuster_scheduled: 'Adjuster Scheduled',
    adjuster_visit:     'Adjuster Scheduled',
    estimate_review:    'Adjuster Scheduled',
    supplement_filed:   'Supplementing',
    approved:           'Approved',
    work_scheduled:     'Approved',
    completed:          'Paid Out',
    denied:             'Denied'
  };

  var STATUS_COLORS = {
    'No Claim':           '#9ca3af',
    'Claim Filed':        '#3b82f6',
    'Adjuster Scheduled': '#a78bfa',
    'Approved':           '#10b981',
    'Supplementing':      '#BD5728',
    'Paid Out':           '#10b981',
    'Denied':             '#ef4444'
  };

  function claimStatusFromStage(stageId) {
    return STAGE_TO_STATUS[stageId] || null;
  }

  // Canonical read view. Resolves every legacy variant so callers stop
  // caring which surface wrote the field.
  function normalizeClaim(lead) {
    lead = lead || {};
    // Status: prefer a valid claimStatus; a corrupted value (the old
    // 'in_progress' write) falls back to the stage mapping.
    var status = lead.claimStatus;
    if (STATUS_VALUES.indexOf(status) === -1) {
      status = (lead.claimStage && STAGE_TO_STATUS[lead.claimStage]) || 'No Claim';
    }
    return {
      status: status,
      stage: lead.claimStage || null,
      number: lead.claimNumber || '',
      carrier: lead.insCarrier || lead.insuranceCarrier || lead.carrier || '',
      filedBy: lead.claimFiledBy || '',
      policyNumber: lead.policyNumber || '',
      policyHolder: lead.policyHolder || '',
      dateOfLoss: lead.dateOfLoss || '',
      // 'storm_report_suggested' (dol-fill.js) | 'entered' | '' (older leads).
      dateOfLossSource: lead.dateOfLossSource || '',
      dateDiscovered: lead.dateDiscovered || '',
      typeOfLoss: lead.damageType || '',
      deductible: (lead.deductibleOrOwedByHO != null && lead.deductibleOrOwedByHO !== '') ? Number(lead.deductibleOrOwedByHO)
                : (lead.deductible != null ? Number(lead.deductible) : null),
      estimateAmount: (lead.estimateAmount != null && lead.estimateAmount !== '') ? Number(lead.estimateAmount) : null,
      approvedAmount: (lead.approvedAmount != null && lead.approvedAmount !== '') ? Number(lead.approvedAmount) : null,
      supplementStatus: lead.supplementStatus || '',
      scopeOfWork: lead.scopeOfWork || '',
      adjuster:        { name: lead.adjusterName || '',     phone: lead.adjusterPhone || '',     email: lead.adjusterEmail || '' },
      // The adjuster's inspection (2026-09-29): 'YYYY-MM-DD' + optional 'HH:MM'
      // America/New_York, same shape as scheduledDate/scheduledStart. Feeds the
      // Schedule view (smart-calendar.js) and the .ics feed.
      adjusterMeeting: { date: lead.adjusterMeetingDate || '', start: lead.adjusterMeetingStart || '' },
      claimHandler:    { name: lead.claimHandlerName || '', phone: lead.claimHandlerPhone || '', email: lead.claimHandlerEmail || '' },
      mortgageCompany: { name: lead.mortgageCompanyName || '', phone: lead.mortgageCompanyPhone || '', email: '' }
    };
  }

  /* ── Claim evidence checklist + carrier-response log (2026-12-17) ────
     Internal record-keeping on the claim job only. NBD documents the loss
     and keeps its own paperwork straight; it does not negotiate the claim,
     draft the homeowner's or the adjuster's mail, or send anything from
     here (Ohio R.C. 3951 / KY KRS 367.628). Nothing in this block writes
     anywhere but the lead doc, and only when Joe presses Save.

     lead.claimEvidence = { <pillar or checkpoint key>: { done, date, ref }, updatedAtMs }
       the four pillars (date of loss, cause of loss, product specifications,
       detailed estimate) plus the checkpoint "estimate in the carrier file
       before the adjuster visit". `ref` is the file in the customer folder
       (Docs/…, Photos/…, Reports/…, Internal/…) or an https link.
     lead.carrierLog = [ { id, date, kind, outcome, requestedCents, approvedCents, note, atMs } ]
       dated entries; amounts are optional and kept in CENTS. */

  var EVIDENCE_PILLARS = [
    { key: 'dateOfLoss',       label: 'Date of loss',           hint: 'When the damage happened, and what shows it (storm date, dated photos).' },
    { key: 'causeOfLoss',      label: 'Cause of loss',          hint: 'What caused the damage (wind, hail, a tree limb) and the photos that show it.' },
    { key: 'productSpecs',     label: 'Product specifications', hint: 'Manufacturer specs for the installed product: compatibility, availability and repairability.' },
    { key: 'detailedEstimate', label: 'Detailed estimate',      hint: 'The line-item estimate for the work.' }
  ];
  var EVIDENCE_CHECKPOINT = {
    key: 'estimateInCarrierFile',
    label: 'Estimate in the carrier file before the adjuster visit',
    note: 'Pending attorney'
  };
  var CARRIER_KINDS = [
    ['submitted', 'Submitted'],
    ['carrier_response', 'Carrier response'],
    ['written_confirmation', 'Written confirmation received'],
    ['outcome', 'Outcome']
  ];
  var CARRIER_OUTCOMES = [
    ['approved', 'Approved'],
    ['partial', 'Partial'],
    ['denied', 'Denied'],
    ['pending', 'Pending']
  ];
  var REF_MAX = 500, NOTE_MAX = 500;

  function pairLabel(list, v) {
    for (var i = 0; i < list.length; i++) if (list[i][0] === v) return list[i][1];
    return '';
  }
  function cleanYmd(s) {
    s = String(s == null ? '' : s).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    var d = new Date(s + 'T12:00:00Z');
    return (!isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s) ? s : '';
  }
  function cleanText(s, max) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
  }
  // '' / null / not a number / negative → null; otherwise whole cents.
  function dollarsToCents(v) {
    if (v == null) return null;
    var s = String(v).replace(/[$,\s]/g, '');
    if (s === '') return null;
    var n = Number(s);
    if (!isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
  }
  function centsOrNull(v) {
    return (typeof v === 'number' && isFinite(v) && v >= 0) ? Math.round(v) : null;
  }
  // A link is only ever an https URL; anything else is shown as text.
  function safeHttpsRef(ref) {
    return /^https:\/\/[^\s"'<>]+$/i.test(String(ref || '')) ? String(ref) : '';
  }

  function evidenceItem(raw) {
    raw = (raw && typeof raw === 'object') ? raw : {};
    return { done: raw.done === true, date: cleanYmd(raw.date), ref: cleanText(raw.ref, REF_MAX) };
  }

  // Read view of lead.claimEvidence. `timing` compares the checkpoint date
  // with the adjuster meeting on the claim: 'before' | 'same_day' | 'after' | ''.
  function normalizeEvidence(lead) {
    lead = lead || {};
    var ev = (lead.claimEvidence && typeof lead.claimEvidence === 'object') ? lead.claimEvidence : {};
    var items = EVIDENCE_PILLARS.map(function (p) {
      var it = evidenceItem(ev[p.key]);
      return { key: p.key, label: p.label, hint: p.hint, done: it.done, date: it.date, ref: it.ref };
    });
    var cp = evidenceItem(ev[EVIDENCE_CHECKPOINT.key]);
    var meet = cleanYmd(lead.adjusterMeetingDate);
    var timing = '';
    if (cp.date && meet) timing = cp.date < meet ? 'before' : (cp.date === meet ? 'same_day' : 'after');
    return {
      items: items,
      done: items.filter(function (i) { return i.done; }).length,
      total: items.length,
      checkpoint: { key: EVIDENCE_CHECKPOINT.key, label: EVIDENCE_CHECKPOINT.label, note: EVIDENCE_CHECKPOINT.note,
        done: cp.done, date: cp.date, ref: cp.ref, adjusterMeetingDate: meet, timing: timing }
    };
  }

  // The map the evidence editor writes: input = { <key>: { done, date, ref } }.
  function buildEvidence(input, nowMs) {
    input = input || {};
    var out = {};
    EVIDENCE_PILLARS.concat([EVIDENCE_CHECKPOINT]).forEach(function (p) { out[p.key] = evidenceItem(input[p.key]); });
    out.updatedAtMs = typeof nowMs === 'number' ? nowMs : Date.now();
    return out;
  }

  function normalizeEntry(raw) {
    raw = (raw && typeof raw === 'object') ? raw : {};
    var kind = pairLabel(CARRIER_KINDS, raw.kind) ? raw.kind : '';
    var date = cleanYmd(raw.date);
    if (!kind || !date) return null;
    var outcome = kind === 'outcome' ? (pairLabel(CARRIER_OUTCOMES, raw.outcome) ? raw.outcome : 'pending') : '';
    return {
      id: cleanText(raw.id, 60), date: date, kind: kind, outcome: outcome,
      requestedCents: centsOrNull(raw.requestedCents), approvedCents: centsOrNull(raw.approvedCents),
      note: cleanText(raw.note, NOTE_MAX), atMs: typeof raw.atMs === 'number' ? raw.atMs : 0
    };
  }

  // Valid entries oldest first (date, then the order they were logged).
  function normalizeCarrierLog(lead) {
    var list = (lead && Array.isArray(lead.carrierLog)) ? lead.carrierLog : [];
    return list.map(function (e, i) { var n = normalizeEntry(e); if (n) n._i = i; return n; })
      .filter(Boolean)
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.atMs - b.atMs) || (a._i - b._i); })
      .map(function (e) { delete e._i; return e; });
  }

  // One new log entry from the form. { entry } or { error }.
  function buildCarrierEntry(input, nowMs) {
    input = input || {};
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (!pairLabel(CARRIER_KINDS, input.kind)) return { error: 'Pick what this entry is.' };
    var date = cleanYmd(input.date);
    if (!date) return { error: 'Pick the date for this entry.' };
    var badAmount = function (v) { return v != null && String(v).trim() !== '' && dollarsToCents(v) == null; };
    if (badAmount(input.requested) || badAmount(input.approved)) return { error: 'Amounts must be a dollar figure, or left blank.' };
    var entry = normalizeEntry({
      id: 'cl_' + now.toString(36) + '_' + Math.floor(Math.random() * 1679616).toString(36),
      date: date, kind: input.kind, outcome: input.outcome,
      requestedCents: dollarsToCents(input.requested), approvedCents: dollarsToCents(input.approved),
      note: input.note, atMs: now
    });
    return { entry: entry };
  }

  // The claim's outcome: the latest Outcome entry ('' when none is logged).
  function claimOutcome(lead) {
    var log = normalizeCarrierLog(lead);
    for (var i = log.length - 1; i >= 0; i--) if (log[i].kind === 'outcome') return log[i].outcome;
    return '';
  }
  function latestOutcomeEntry(lead) {
    var log = normalizeCarrierLog(lead);
    for (var i = log.length - 1; i >= 0; i--) if (log[i].kind === 'outcome') return log[i];
    return null;
  }

  // A claim job: insurance-typed, or carrying a carrier / claim # / live
  // claim status (the same signs customer-bootstrap uses), or a carrier log.
  function isClaimJob(lead) {
    if (!lead || lead.deleted === true || lead.isDeleted === true) return false;
    return lead.jobType === 'insurance' || !!lead.insCarrier || !!lead.insuranceCarrier || !!lead.claimNumber
      || (!!lead.claimStatus && lead.claimStatus !== 'No Claim')
      || (Array.isArray(lead.carrierLog) && lead.carrierLog.length > 0);
  }

  // Win/loss across claim jobs, from the logged outcomes only. Won =
  // approved + partial; the rate is won ÷ decided (pending and unlogged
  // claims are not decided), null when nothing is decided yet.
  function summarizeOutcomes(leads) {
    var s = { claimJobs: 0, approved: 0, partial: 0, denied: 0, pending: 0, noOutcome: 0,
      won: 0, decided: 0, winRatePct: null, requestedCents: 0, approvedCents: 0 };
    (Array.isArray(leads) ? leads : []).forEach(function (l) {
      if (!isClaimJob(l)) return;
      s.claimJobs++;
      var e = latestOutcomeEntry(l);
      if (!e) { s.noOutcome++; return; }
      s[e.outcome]++;
      if (e.requestedCents != null) s.requestedCents += e.requestedCents;
      if (e.approvedCents != null) s.approvedCents += e.approvedCents;
    });
    s.won = s.approved + s.partial;
    s.decided = s.won + s.denied;
    s.winRatePct = s.decided ? Math.round((s.won / s.decided) * 100) : null;
    return s;
  }

  window.ClaimCore = {
    STATUS_VALUES: STATUS_VALUES,
    STAGE_TO_STATUS: STAGE_TO_STATUS,
    STATUS_COLORS: STATUS_COLORS,
    claimStatusFromStage: claimStatusFromStage,
    normalizeClaim: normalizeClaim,
    EVIDENCE_PILLARS: EVIDENCE_PILLARS,
    EVIDENCE_CHECKPOINT: EVIDENCE_CHECKPOINT,
    CARRIER_KINDS: CARRIER_KINDS,
    CARRIER_OUTCOMES: CARRIER_OUTCOMES,
    normalizeEvidence: normalizeEvidence,
    buildEvidence: buildEvidence,
    normalizeCarrierLog: normalizeCarrierLog,
    buildCarrierEntry: buildCarrierEntry,
    claimOutcome: claimOutcome,
    isClaimJob: isClaimJob,
    summarizeOutcomes: summarizeOutcomes,
    dollarsToCents: dollarsToCents,
    safeHttpsRef: safeHttpsRef
  };

  /* ── Claim Details panel (customer.html #insurancePanel) ─────────── */

  function money(n) {
    return (n == null || isNaN(n)) ? '—' : '$' + Number(n).toLocaleString();
  }
  function dt(s) { return s ? esc(s) : '—'; }

  // "Tue, Oct 6 · 10:00 am" via schedule-window.js when it is loaded (both
  // pages load it); the raw values otherwise. Returned ESCAPED — the date and
  // time are rep-typed fields on the lead doc.
  function meetingLabel(m) {
    if (!m || !m.date) return '';
    var W = window.NBDScheduleWindow;
    var t = W && W.formatWindow ? W.formatWindow({ scheduledDate: m.date, scheduledStart: m.start || null }) : '';
    return esc(t || (m.date + (m.start ? ' ' + m.start : '')));
  }

  // A date picked from NWS storm reports (Fill dates of loss) is a lead to
  // confirm, never a fact — say so wherever the date shows.
  function dolLabel(c) {
    if (!c.dateOfLoss) return '—';
    return esc(c.dateOfLoss) + (c.dateOfLossSource === 'storm_report_suggested'
      ? ' <span class="dol-suggested">· suggested from storm reports — confirm with the homeowner or adjuster</span>' : '');
  }

  function factCell(label, value) {
    return '<div class="info-item"><div class="info-label">' + esc(label) + '</div>' +
           '<div class="info-value">' + (value || '—') + '</div></div>';
  }

  // One contact slot row. Filled → name + tap-to-call / sms / email
  // action links (RoofLink-style). Empty → a "+ Add" affordance that
  // opens the claim editor AT that contact's section (`slot`, below):
  // it used to open at the top every time, which on a 412px phone put the
  // Claim Handler fields at y=861 — under the fold, behind 17 other fields
  // (2026-09-25 phone audit).
  function contactRow(label, c, slot) {
    var has = c && (c.name || c.phone || c.email);
    var inner;
    if (!has) {
      inner = '<button type="button" data-action="openClaimEditor" data-arg="' + esc(slot) + '" aria-label="Add ' + esc(label) + '" class="ccx-bgnone-bdnone-cblue">＋ Add</button>';
    } else {
      var digits = String(c.phone || '').replace(/\D/g, '');
      var links = '';
      if (digits) {
        links += '<a href="tel:' + esc(digits) + '" class="ccx-cgreen-tdnone-fs13px">📞 Call</a>';
        links += '<a href="sms:' + esc(digits) + '" class="ccx-cblue-tdnone-fs13px">💬 Text</a>';
      }
      if (c.email) links += '<a href="mailto:' + esc(c.email) + '" class="ccx-corange-tdnone-fs13px">✉️ Email</a>';
      inner = '<div class="ccx-ct-w600">' + esc(c.name || c.phone || c.email) + '</div>' +
              (c.phone ? '<div class="ccx-cm-fs12px-mt2px">' + esc(c.phone) + '</div>' : '') +
              (links ? '<div class="ccx-mt4px-ml10px">' + links + '</div>' : '');
    }
    return '<div class="ccx-dflex-jcspacebet-aicenter">' +
           '<div class="ccx-cm-fs12px-ttuppercas">' + esc(label) + '</div>' +
           '<div class="ccx-taright-minw0">' + inner + '</div></div>';
  }

  function centsLabel(c) {
    return c == null ? '' : '$' + (c / 100).toLocaleString(undefined, { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  }
  // A file in the customer folder: an https link opens in a new tab; a
  // folder path or note shows as text. Escaped either way.
  function refHtml(ref) {
    if (!ref) return '';
    var href = safeHttpsRef(ref);
    return href
      ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" class="ccx-evi-ref">' + esc(ref) + '</a>'
      : '<span class="ccx-evi-ref">' + esc(ref) + '</span>';
  }
  function evidenceRow(label, it, extra) {
    return '<div class="ccx-evi-row">' +
      '<span class="' + (it.done ? 'ccx-evi-ok' : 'ccx-evi-todo') + '" aria-hidden="true">' + (it.done ? '✓' : '○') + '</span>' +
      '<div class="ccx-fx1-minw0">' +
        '<div class="ccx-ct-w600">' + esc(label) + '<span class="ccx-evi-sr">' + (it.done ? ' (done)' : ' (not yet)') + '</span>' + (extra || '') + '</div>' +
        ((it.date || it.ref) ? '<div class="ccx-cm-fs12px-mt2px">' + (it.date ? esc(it.date) : '') + (it.date && it.ref ? ' · ' : '') + refHtml(it.ref) + '</div>' : '') +
      '</div></div>';
  }
  var TIMING_TEXT = {
    before: 'Dated before the adjuster visit.',
    same_day: 'Dated the same day as the adjuster visit.',
    after: 'Dated after the adjuster visit.'
  };
  // The four-pillar checklist + the carrier-file checkpoint.
  function evidenceBlock(lead, editable) {
    var ev = normalizeEvidence(lead);
    var cp = ev.checkpoint;
    var timing = cp.timing ? '<div class="' + (cp.timing === 'before' ? 'ccx-cm-fs12px-mt2px' : 'ccx-evi-warn') + '">' + esc(TIMING_TEXT[cp.timing]) + '</div>' : '';
    return '<div class="ccx-evi" data-claim-evidence>' +
      '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
        '<div class="ccx-ffbarlowco-fs11px-w700 ccx-evi-head">Claim evidence · ' + ev.done + ' of ' + ev.total + '</div>' +
        (editable ? '<button type="button" data-action="openClaimEvidenceEditor" class="ccx-bgnone-bd1pxsolid-r8px">✎ Update</button>' : '') +
      '</div>' +
      ev.items.map(function (it) { return evidenceRow(it.label, it); }).join('') +
      evidenceRow(cp.label, cp, ' <span class="ccx-evi-tag">' + esc(cp.note) + '</span>') + timing +
    '</div>';
  }
  function entryHtml(e) {
    var amounts = [];
    if (e.requestedCents != null) amounts.push('Requested ' + centsLabel(e.requestedCents));
    if (e.approvedCents != null) amounts.push('Approved ' + centsLabel(e.approvedCents));
    return '<div class="ccx-evi-row">' +
      '<div class="ccx-fx1-minw0">' +
        '<div class="ccx-ct-w600">' + esc(e.date) + ' · ' + esc(pairLabel(CARRIER_KINDS, e.kind)) +
          (e.outcome ? ' <span class="ccx-out ccx-out-' + esc(e.outcome) + '">' + esc(pairLabel(CARRIER_OUTCOMES, e.outcome)) + '</span>' : '') + '</div>' +
        (amounts.length ? '<div class="ccx-cm-fs12px-mt2px">' + esc(amounts.join(' · ')) + '</div>' : '') +
        (e.note ? '<div class="ccx-cm-fs12px-mt2px">' + esc(e.note) + '</div>' : '') +
      '</div></div>';
  }
  // Carrier-response log, newest first, with the claim's current outcome.
  function carrierBlock(lead, editable) {
    var log = normalizeCarrierLog(lead);
    var outcome = claimOutcome(lead);
    return '<div class="ccx-evi" data-carrier-log>' +
      '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
        '<div class="ccx-ffbarlowco-fs11px-w700 ccx-evi-head">Carrier responses' +
          (outcome ? ' <span class="ccx-out ccx-out-' + esc(outcome) + '">' + esc(pairLabel(CARRIER_OUTCOMES, outcome)) + '</span>' : '') + '</div>' +
        (editable ? '<button type="button" data-action="openCarrierLogEditor" class="ccx-bgnone-bd1pxsolid-r8px">＋ Log entry</button>' : '') +
      '</div>' +
      (log.length ? log.slice().reverse().map(entryHtml).join('')
        : '<div class="ccx-cm-fs12px">Nothing logged yet.</div>') +
    '</div>';
  }

  function render(containerId, lead) {
    var el = document.getElementById(containerId || 'insurancePanel');
    if (!el) return;
    // The evidence and log editors ride customer.html's data-action
    // delegate, so only the customer page's panel gets their buttons; the
    // dashboard's mobile copy shows the same record read-only.
    var editable = !containerId || containerId === 'insurancePanel';
    var c = normalizeClaim(lead || window._currentLead || {});
    var color = STATUS_COLORS[c.status] || '#9ca3af';
    el.innerHTML =
      '<div class="ccx-dflex-jcspacebet-aistart">' +
        '<div>' +
          '<div class="panel-title ccx-mb4px">Insurance Claim Details</div>' +
          '<div class="ccx-cm-fs12px">Deductible</div>' +
          '<div class="ccx-cblue-fs24px-w800">' + money(c.deductible) + '</div>' +
        '</div>' +
        '<div class="ccx-dflex-flecolumn-aiflexend">' +
          '<button type="button" data-action="openClaimEditor" class="ccx-bgnone-bd1pxsolid-r8px">✎ Edit</button>' +
          '<span id="claimStatusChip" style="background:' + color + '22;color:' + color + ';border:1px solid ' + color + '55;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:700;white-space:nowrap;">' + esc(c.status) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="info-grid ccx-mt12px">' +
        factCell('Claim Number', dt(c.number)) +
        factCell('Type of Loss', dt(c.typeOfLoss)) +
        factCell('Carrier', dt(c.carrier)) +
        factCell('Claim Filed By', dt(c.filedBy)) +
        factCell('Policy Number', dt(c.policyNumber)) +
        factCell('Policy Holder', dt(c.policyHolder)) +
        factCell('Date of Loss', dolLabel(c)) +
        factCell('Date Damage Discovered', dt(c.dateDiscovered)) +
        factCell('Estimate Amount', money(c.estimateAmount)) +
        factCell('Approved Amount', money(c.approvedAmount)) +
        factCell('Supplement Status', dt(c.supplementStatus)) +
        factCell('Scope of Work', dt(c.scopeOfWork)) +
        factCell('Adjuster Meeting', meetingLabel(c.adjusterMeeting) || '—') +
      '</div>' +
      '<div class="ccx-mt14px">' +
        contactRow('Adjuster', c.adjuster, 'adjuster') +
        contactRow('Claim Handler', c.claimHandler, 'handler') +
        contactRow('Mortgage Company', c.mortgageCompany, 'mortgage') +
      '</div>' +
      evidenceBlock(lead || window._currentLead || {}, editable) +
      carrierBlock(lead || window._currentLead || {}, editable);
  }

  // Re-fetch the lead (the workflow widget writes claimStage/claimStatus
  // straight to Firestore) and re-render the panel from fresh data.
  function refresh() {
    var id = window._customerId;
    if (id && window.getDoc && window.doc && window.db) {
      window.getDoc(window.doc(window.db, 'leads', id)).then(function (snap) {
        if (snap && snap.exists && snap.exists()) {
          if (window._currentLead) Object.assign(window._currentLead, snap.data());
          render('insurancePanel', window._currentLead || snap.data());
        }
      }).catch(function () { render('insurancePanel', window._currentLead); });
    } else {
      render('insurancePanel', window._currentLead);
    }
  }

  window.ClaimPanel = { render: render, refresh: refresh };

  /* ── Claim editor modal ──────────────────────────────────────────── */

  function field(label, id, type, value, ph) {
    return '<div class="mfield ccx-fx1-minw0"><label class="ccx-dblock-cm-fs11px">' + esc(label) + '</label>' +
      '<input type="' + type + '" id="' + id + '" value="' + esc(value == null ? '' : value) + '" placeholder="' + esc(ph || '') + '" class="ccx-wd100-bgrgba2552-bd1pxsolid"></div>';
  }
  function selectField(label, id, options, value) {
    var opts = options.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (v === value ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('');
    return '<div class="mfield ccx-fx1-minw0"><label class="ccx-dblock-cm-fs11px">' + esc(label) + '</label>' +
      '<select id="' + id + '" class="ccx-wd100-bgrgba2552-bd1pxsolid">' + opts + '</select></div>';
  }
  // align-items:flex-end (2026-09-25): at 412px "Estimate Amount ($)" and
  // "Approved Amount ($)" wrap to two lines in their 103px columns while
  // "Deductible ($)" does not, so the Deductible input sat 13px higher than
  // its neighbours. Bottom-aligning the cells lines the inputs up whatever
  // the labels do; single-line rows are unchanged.
  function row() {
    return '<div class="ccx-dflex-gap10px-mb10px">' + Array.prototype.slice.call(arguments).join('') + '</div>';
  }
  function section(t, slot) {
    return '<div' + (slot ? ' data-claim-section="' + esc(slot) + '"' : '') + ' class="ccx-ffbarlowco-fs11px-w700">' + esc(t) + '</div>';
  }
  // Contact slot → the section heading and the field a "+ Add" lands on.
  var SLOT_FIELD = { adjuster: 'clmAdjName', handler: 'clmHandlerName', mortgage: 'clmMortgageName' };

  // `slot` is set by a contact row's "+ Add" (data-arg); Edit and every
  // other caller pass nothing and get the editor from the top, as before.
  window.openClaimEditor = function (slot) {
    var focusId = (typeof slot === 'string' && SLOT_FIELD.hasOwnProperty(slot)) ? SLOT_FIELD[slot] : null;
    var lead = window._currentLead || {};
    var c = normalizeClaim(lead);
    var old = document.getElementById('claimEditModal');
    if (old) old.remove();
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.id = 'claimEditModal';
    bg.innerHTML =
      '<div class="modal ccx-maxw560px-wd100-max86vh">' +
        '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
          '<div class="ccx-ffbarlowco-fs20px-w800">Claim Details</div>' +
          '<button type="button" data-action="closeClaimEditor" aria-label="Close" class="ccx-bgnone-bdnone-cm">×</button>' +
        '</div>' +
        section('Claim') +
        row(field('Claim Number', 'clmNumber', 'text', c.number, 'CLM-123456'),
            selectField('Status', 'clmStatus', STATUS_VALUES, c.status)) +
        row(field('Carrier', 'clmCarrier', 'text', c.carrier, 'State Farm'),
            selectField('Filed By', 'clmFiledBy', [['', 'Not Filed'], ['homeowner', 'Homeowner'], ['contractor', 'Contractor (NBD)'], ['agent', 'Insurance Agent']], c.filedBy)) +
        row(field('Policy Number', 'clmPolicyNumber', 'text', c.policyNumber, 'POL-9988776'),
            field('Policy Holder', 'clmPolicyHolder', 'text', c.policyHolder, 'Name on the policy')) +
        '<input type="hidden" id="clmDateOfLossWas" value="' + esc(c.dateOfLoss || '') + '">' +
        '<input type="hidden" id="clmDateOfLossSrc" value="' + esc(c.dateOfLossSource || '') + '">' +
        row(field('Date of Loss', 'clmDateOfLoss', 'date', c.dateOfLoss, ''),
            field('Date Damage Discovered', 'clmDateDiscovered', 'date', c.dateDiscovered, '')) +
        row(field('Type of Loss', 'clmTypeOfLoss', 'text', c.typeOfLoss, 'Wind, Hail…'),
            selectField('Supplement', 'clmSupplementStatus', [['', 'N/A'], ['needed', 'Needed'], ['requested', 'Requested'], ['under_review', 'Under Review'], ['re_inspection', 'Re-Inspection'], ['approved', 'Approved'], ['denied', 'Denied']], c.supplementStatus)) +
        section('Money') +
        row(field('Deductible ($)', 'clmDeductible', 'number', c.deductible, '1500'),
            field('Estimate Amount ($)', 'clmEstimateAmount', 'number', c.estimateAmount, '18500'),
            field('Approved Amount ($)', 'clmApprovedAmount', 'number', c.approvedAmount, '16200')) +
        row(field('Scope of Work', 'clmScopeOfWork', 'text', c.scopeOfWork, 'Full roof replacement, gutters…')) +
        section('Adjuster', 'adjuster') +
        row(field('Name', 'clmAdjName', 'text', c.adjuster.name, 'Mike Johnson'),
            field('Phone', 'clmAdjPhone', 'tel', c.adjuster.phone, '(513) 555-0100')) +
        row(field('Email', 'clmAdjEmail', 'email', c.adjuster.email, 'adjuster@carrier.com')) +
        row(field('Meeting Date', 'clmAdjMeetDate', 'date', c.adjusterMeeting.date, ''),
            field('Meeting Time', 'clmAdjMeetStart', 'time', c.adjusterMeeting.start, '')) +
        section('Claim Handler', 'handler') +
        row(field('Name', 'clmHandlerName', 'text', c.claimHandler.name, ''),
            field('Phone', 'clmHandlerPhone', 'tel', c.claimHandler.phone, '')) +
        row(field('Email', 'clmHandlerEmail', 'email', c.claimHandler.email, '')) +
        section('Mortgage Company', 'mortgage') +
        row(field('Company', 'clmMortgageName', 'text', c.mortgageCompany.name, ''),
            field('Phone', 'clmMortgagePhone', 'tel', c.mortgageCompany.phone, '')) +
        '<div class="ccx-dflex-gap10px-mt16px">' +
          '<button type="button" data-action="closeClaimEditor" class="ccx-fx1-bgnone-bd1pxsolid">Cancel</button>' +
          '<button type="button" id="saveClaimBtn" data-action="saveClaimEdits" class="ccx-fx2-bgorange-bdnone">SAVE CLAIM</button>' +
        '</div>' +
      '</div>';
    // nbdModal's focusFirst() takes an [autofocus] field over the first
    // button (the ×), so the "+ Add" slot's Name field gets the caret.
    // focusFirst focuses with preventScroll, so the card is scrolled to the
    // section explicitly — by scrollTop on the card only, never
    // scrollIntoView(), which would also move the page behind the modal.
    var focusEl = focusId ? bg.querySelector('#' + focusId) : null;
    if (focusEl) focusEl.setAttribute('autofocus', '');
    document.body.appendChild(bg);
    if (window.nbdModal) window.nbdModal.open('claimEditModal');
    else { bg.classList.add('open'); if (focusEl) focusEl.focus({ preventScroll: true }); }
    if (focusEl) {
      var card = bg.querySelector('.modal');
      var head = bg.querySelector('[data-claim-section="' + slot + '"]');
      if (card && head) {
        card.scrollTop += head.getBoundingClientRect().top - card.getBoundingClientRect().top - 12;
      }
    }
  };

  window.closeClaimEditor = function () {
    if (window.nbdModal) window.nbdModal.close('claimEditModal');
    var el = document.getElementById('claimEditModal');
    if (el) el.classList.remove('open');
  };

  window.saveClaimEdits = async function () {
    var btn = document.getElementById('saveClaimBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'SAVING…'; }
    var val = function (id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
    var numOrNull = function (id) { var v = val(id); return v === '' ? null : (Number(v) || 0); };
    // Adjuster meeting: a real date, and a time only with a date. A time input
    // hands back 'HH:MM' (some browsers 'HH:MM:SS' — trimmed to the minute).
    var meetDate = val('clmAdjMeetDate');
    var meetStart = val('clmAdjMeetStart').slice(0, 5);
    var W = window.NBDScheduleWindow;
    var meetErr = (meetDate && W && W.parseYmd && !W.parseYmd(meetDate)) ? 'The adjuster meeting date is not a real date.'
      : (meetStart && !/^([01]\d|2[0-3]):[0-5]\d$/.test(meetStart)) ? 'The adjuster meeting time must look like 10:00.'
      : (meetStart && !meetDate) ? 'Pick the adjuster meeting day for that time.'
      : '';
    if (meetErr) {
      if (typeof window.showToast === 'function') window.showToast(meetErr, 'error');
      if (btn) { btn.disabled = false; btn.textContent = 'SAVE CLAIM'; }
      return;
    }
    try {
      var updates = {
        claimNumber: val('clmNumber'),
        claimStatus: val('clmStatus') || 'No Claim',
        insCarrier: val('clmCarrier'),
        claimFiledBy: val('clmFiledBy'),
        policyNumber: val('clmPolicyNumber'),
        policyHolder: val('clmPolicyHolder'),
        dateOfLoss: val('clmDateOfLoss'),
        // Changed here → Jo entered it; untouched → keep where it came from.
        dateOfLossSource: val('clmDateOfLoss') !== val('clmDateOfLossWas')
          ? (val('clmDateOfLoss') ? 'entered' : '') : val('clmDateOfLossSrc'),
        dateDiscovered: val('clmDateDiscovered'),
        damageType: val('clmTypeOfLoss'),
        supplementStatus: val('clmSupplementStatus'),
        deductibleOrOwedByHO: numOrNull('clmDeductible') || 0,
        estimateAmount: numOrNull('clmEstimateAmount') || 0,
        approvedAmount: numOrNull('clmApprovedAmount') || 0,
        scopeOfWork: val('clmScopeOfWork'),
        adjusterName: val('clmAdjName'),
        adjusterPhone: val('clmAdjPhone'),
        adjusterEmail: val('clmAdjEmail'),
        adjusterMeetingDate: meetDate,
        adjusterMeetingStart: meetStart,
        claimHandlerName: val('clmHandlerName'),
        claimHandlerPhone: val('clmHandlerPhone'),
        claimHandlerEmail: val('clmHandlerEmail'),
        mortgageCompanyName: val('clmMortgageName'),
        mortgageCompanyPhone: val('clmMortgagePhone'),
        updatedAt: new Date()
      };
      await window.updateDoc(window.doc(window.db, 'leads', window._customerId), updates);
      if (window._currentLead) Object.assign(window._currentLead, updates);
      render('insurancePanel', window._currentLead);
      // The workflow widget shows carrier/claim#/approved — refresh it too.
      if (window.InsuranceClaim && window.InsuranceClaim.renderClaimWorkflow) {
        try { window.InsuranceClaim.renderClaimWorkflow('insuranceClaimWorkflow', window._customerId); } catch (e) {}
      }
      window.closeClaimEditor();
      if (typeof window.showToast === 'function') window.showToast('Claim details saved', 'success');
    } catch (e) {
      console.error('Claim save failed:', e);
      if (typeof window.showToast === 'function') window.showToast('Failed to save claim: ' + e.message, 'error');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'SAVE CLAIM'; }
  };

  /* ── Claim evidence + carrier log editors (2026-12-17) ──────────────
     Same nbdModal .modal-bg pattern and data-action delegate as the claim
     editor above. Save writes the lead doc and nothing else. */

  function todayYmd() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function openModal(id, title, body, saveAction, saveId, saveLabel, closeAction) {
    var old = document.getElementById(id);
    if (old) old.remove();
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.id = id;
    bg.innerHTML =
      '<div class="modal ccx-maxw560px-wd100-max86vh">' +
        '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
          '<div class="ccx-ffbarlowco-fs20px-w800">' + esc(title) + '</div>' +
          '<button type="button" data-action="' + closeAction + '" aria-label="Close" class="ccx-bgnone-bdnone-cm">×</button>' +
        '</div>' + body +
        '<div class="ccx-dflex-gap10px-mt16px">' +
          '<button type="button" data-action="' + closeAction + '" class="ccx-fx1-bgnone-bd1pxsolid">Cancel</button>' +
          '<button type="button" id="' + saveId + '" data-action="' + saveAction + '" class="ccx-fx2-bgorange-bdnone">' + esc(saveLabel) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(bg);
    if (window.nbdModal) window.nbdModal.open(id);
    else bg.classList.add('open');
  }
  function closeModal(id) {
    if (window.nbdModal) window.nbdModal.close(id);
    var el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }
  function toast(msg, kind) { if (typeof window.showToast === 'function') window.showToast(msg, kind); }
  async function writeLead(updates) {
    await window.updateDoc(window.doc(window.db, 'leads', window._customerId), updates);
    if (window._currentLead) Object.assign(window._currentLead, updates);
    render('insurancePanel', window._currentLead);
  }

  function evidenceEditRow(key, label, hint, it, note) {
    return '<div class="ccx-evi-edit">' +
      '<label class="ccx-evi-chklabel"><input type="checkbox" id="cev_done_' + key + '" class="ccx-evi-chk"' + (it.done ? ' checked' : '') + '> ' +
        '<span class="ccx-ct-w600">' + esc(label) + '</span>' + (note ? ' <span class="ccx-evi-tag">' + esc(note) + '</span>' : '') + '</label>' +
      (hint ? '<div class="ccx-cm-fs12px-mt2px">' + esc(hint) + '</div>' : '') +
      row(field('Date', 'cev_date_' + key, 'date', it.date, ''),
          field('File in the customer folder', 'cev_ref_' + key, 'text', it.ref, 'Docs/… or a link')) +
    '</div>';
  }

  window.openClaimEvidenceEditor = function () {
    var ev = normalizeEvidence(window._currentLead || {});
    var cp = ev.checkpoint;
    openModal('claimEvidenceModal', 'Claim evidence',
      section('Four pillars') +
      ev.items.map(function (it) { return evidenceEditRow(it.key, it.label, it.hint, it); }).join('') +
      section('Checkpoint') +
      evidenceEditRow(cp.key, cp.label, '', cp, cp.note),
      'saveClaimEvidence', 'saveClaimEvidenceBtn', 'SAVE EVIDENCE', 'closeClaimEvidenceEditor');
  };
  window.closeClaimEvidenceEditor = function () { closeModal('claimEvidenceModal'); };
  window.saveClaimEvidence = async function () {
    var btn = document.getElementById('saveClaimEvidenceBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'SAVING…'; }
    var input = {};
    EVIDENCE_PILLARS.concat([EVIDENCE_CHECKPOINT]).forEach(function (p) {
      var box = document.getElementById('cev_done_' + p.key);
      var d = document.getElementById('cev_date_' + p.key);
      var r = document.getElementById('cev_ref_' + p.key);
      input[p.key] = { done: !!(box && box.checked), date: d ? d.value : '', ref: r ? r.value : '' };
    });
    try {
      await writeLead({ claimEvidence: buildEvidence(input), updatedAt: new Date() });
      window.closeClaimEvidenceEditor();
      toast('Claim evidence saved', 'success');
    } catch (e) {
      console.error('Claim evidence save failed:', e);
      toast('Failed to save claim evidence: ' + e.message, 'error');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'SAVE EVIDENCE'; }
  };

  window.openCarrierLogEditor = function () {
    openModal('carrierLogModal', 'Log a carrier entry',
      row(field('Date', 'clg_date', 'date', todayYmd(), ''),
          selectField('Entry', 'clg_kind', CARRIER_KINDS, 'submitted')) +
      row(selectField('Outcome (Outcome entries only)', 'clg_outcome', CARRIER_OUTCOMES, 'pending')) +
      row(field('Amount requested ($, optional)', 'clg_requested', 'number', '', ''),
          field('Amount approved ($, optional)', 'clg_approved', 'number', '', '')) +
      row(field('Note', 'clg_note', 'text', '', 'What came in, and where it is filed')),
      'saveCarrierLogEntry', 'saveCarrierLogBtn', 'SAVE ENTRY', 'closeCarrierLogEditor');
  };
  window.closeCarrierLogEditor = function () { closeModal('carrierLogModal'); };
  window.saveCarrierLogEntry = async function () {
    var val = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
    var built = buildCarrierEntry({
      date: val('clg_date'), kind: val('clg_kind'), outcome: val('clg_outcome'),
      requested: val('clg_requested'), approved: val('clg_approved'), note: val('clg_note')
    });
    if (built.error) { toast(built.error, 'error'); return; }
    var btn = document.getElementById('saveCarrierLogBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'SAVING…'; }
    var lead = window._currentLead || {};
    var existing = Array.isArray(lead.carrierLog) ? lead.carrierLog.slice() : [];
    try {
      await writeLead({ carrierLog: existing.concat([built.entry]), updatedAt: new Date() });
      window.closeCarrierLogEditor();
      toast('Carrier entry logged', 'success');
    } catch (e) {
      console.error('Carrier log save failed:', e);
      toast('Failed to log the entry: ' + e.message, 'error');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'SAVE ENTRY'; }
  };

  /* ── Claim outcomes summary (dashboard Reports, 2026-12-17) ─────────
     Win/loss across every claim job in window._leads, from the logged
     outcomes. dashboard-actions.js renders it when Reports opens; it
     re-renders itself on leadsChanged while the panel is on the page. */

  function statCell(label, value) {
    return '<div class="info-item"><div class="info-label">' + esc(label) + '</div><div class="info-value">' + esc(value) + '</div></div>';
  }
  function renderOutcomes(containerId) {
    var el = document.getElementById(containerId || 'claimOutcomesPanel');
    if (!el) return;
    var s = summarizeOutcomes(window._leads || []);
    if (!s.claimJobs) {
      el.innerHTML = '<div class="empty"><div class="empty-icon">📋</div>No claim jobs yet.</div>';
      return;
    }
    var amounts = (s.requestedCents || s.approvedCents)
      ? '<div class="ccx-cm-fs12px ccx-mt12px">On the logged outcomes: requested ' + esc(centsLabel(s.requestedCents)) + ' · approved ' + esc(centsLabel(s.approvedCents)) + '</div>' : '';
    el.innerHTML =
      '<div class="ccx-cblue-fs24px-w800">' + (s.winRatePct == null ? '—' : s.winRatePct + '%') + '</div>' +
      '<div class="ccx-cm-fs12px">' + (s.decided
        ? 'Won ' + s.won + ' of ' + s.decided + ' decided claims (approved or partial)'
        : 'No claim has a logged approved, partial or denied outcome yet') + '</div>' +
      '<div class="info-grid ccx-mt12px">' +
        statCell('Claim jobs', String(s.claimJobs)) +
        statCell('Approved', String(s.approved)) +
        statCell('Partial', String(s.partial)) +
        statCell('Denied', String(s.denied)) +
        statCell('Pending', String(s.pending)) +
        statCell('No outcome logged', String(s.noOutcome)) +
      '</div>' + amounts;
  }
  window.ClaimOutcomes = { render: renderOutcomes };
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('leadsChanged', function () {
      try { if (document.getElementById('claimOutcomesPanel')) renderOutcomes('claimOutcomesPanel'); } catch (e) {}
    });
  }

  // Late-load self-render: if customer-bootstrap already populated the
  // page before this script parsed (defer order races the module), paint
  // the panel now. The panel div stays display:none unless bootstrap
  // decided the lead is insurance-flavored, so rendering is always safe.
  if (window._currentLead && document.getElementById('insurancePanel')) {
    try { render('insurancePanel', window._currentLead); } catch (e) {}
  }
})();
