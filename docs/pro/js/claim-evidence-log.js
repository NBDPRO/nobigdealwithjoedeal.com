/* ══════════════════════════════════════════════════════════════════════
   claim-evidence-log.js — the claim evidence checklist, the carrier-response
   log and the Reports win/loss summary (2026-12-17).

   Lazy: nothing loads this at boot. claim-core.js's ClaimPanel.render loads
   it the first time a Claim Details card paints and repaints the card, and
   dashboard-actions.js loads it when Reports opens (the boot-budget gate,
   tests/dashboard-boot-budget-2026-10-03.test.js). It adds its read helpers
   to window.ClaimCore, the card blocks as window.ClaimEvidence, the editor
   actions on window (customer.html's data-action delegate) and
   window.ClaimOutcomes.
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.ClaimEvidence) return; // single owner

  var esc = window.nbdEsc || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  // The claim editor's form helpers (claim-core.js), so both modals look the same.
  var F = (window.ClaimPanel && window.ClaimPanel._form) || {};
  function field() { return F.field.apply(null, arguments); }
  function selectField() { return F.selectField.apply(null, arguments); }
  function row() { return F.row.apply(null, arguments); }
  function section() { return F.section.apply(null, arguments); }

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

  var API = {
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
  if (window.ClaimCore) Object.keys(API).forEach(function (k) { window.ClaimCore[k] = API[k]; });

  /* ── The two blocks on the Claim Details card ───────────────────── */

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

  // The editors ride customer.html's data-action delegate, so only the
  // customer page's card (editable) gets their buttons; the dashboard's
  // mobile copy shows the same record read-only.
  window.ClaimEvidence = Object.assign({
    blocks: function (lead, editable) { return checkpointBlocks(lead || {}, editable) + evidenceBlock(lead || {}, editable) + carrierBlock(lead || {}, editable); }
  }, API);

  // The claim checkpoint and the supplement log (J-122, 2026-12-29) are their own two files, loaded here so they
  // stay off the boot path. Until they are in, the card holds a slot that fills itself.
  var ckLoad = null, ckSeq = 0;
  function loadCheckpoint() {
    var SL = window.ScriptLoader;
    if (window.NBDClaimCheckpoint || !SL || typeof SL.load !== 'function') return Promise.resolve();
    if (!ckLoad) {
      ckLoad = Promise.resolve(SL.load('/pro/js/claim-checkpoint-logic.js?v=1'))
        .then(function () { return SL.load('/pro/js/claim-checkpoint.js?v=1'); })
        .catch(function () {}).then(function () { if (!window.NBDClaimCheckpoint) ckLoad = null; });
    }
    return ckLoad;
  }
  function checkpointBlocks(lead, editable) {
    if (window.NBDClaimCheckpoint) return window.NBDClaimCheckpoint.blocks(lead, editable);
    var id = 'claimCkpt' + (++ckSeq);
    loadCheckpoint().then(function () {
      var el = document.getElementById(id);
      if (el && window.NBDClaimCheckpoint) el.innerHTML = window.NBDClaimCheckpoint.blocks(lead, editable);
    });
    return '<div id="' + id + '"></div>';
  }

  /* ── Claim evidence + carrier log editors (2026-12-17) ──────────────
     Same nbdModal .modal-bg pattern and data-action delegate as the claim
     editor in claim-core.js. Save writes the lead doc and nothing else. */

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
    if (window.ClaimPanel) window.ClaimPanel.render('insurancePanel', window._currentLead);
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
     outcomes. dashboard-actions.js loads this file and renders it when
     Reports opens; it re-renders itself on leadsChanged while the panel is
     on the page. */

  function statCell(label, value) {
    return '<div class="info-item"><div class="info-label">' + esc(label) + '</div><div class="info-value">' + esc(value) + '</div></div>';
  }
  // The panel is built here, not written in dashboard.html, to keep the page under its boot budget: right after
  // the Lead Source ROI panel in the Reports view, once. Nothing is built when that panel is not on the page.
  function ensureOutcomesPanel() {
    if (document.getElementById('claimOutcomesPanel') || typeof document.createElement !== 'function') return;
    var roi = document.getElementById('leadSourceROIPanel');
    var after = roi && roi.parentNode;
    if (!after || !after.parentNode) return;
    var panel = document.createElement('div');
    panel.className = 'panel mb-lg';
    panel.innerHTML =
      '<div class="panel-hdr"><div><div class="panel-label">Insights</div>' +
      '<div class="panel-title">Claim outcomes \u2014 logged carrier results</div></div>' +
      '<div class="meta-11">All-time \u00b7 live</div></div>' +
      '<div class="panel-body" id="claimOutcomesPanel"><div class="empty"><div class="empty-icon">\uD83D\uDCCB</div>Loading claim outcomes\u2026</div></div>';
    after.parentNode.insertBefore(panel, after.nextSibling);
  }
  function renderOutcomes(containerId) {
    if (!containerId || containerId === 'claimOutcomesPanel') {
      ensureOutcomesPanel();
      loadCheckpoint().then(function () { if (window.NBDClaimCheckpoint) window.NBDClaimCheckpoint.renderReport(); });
    }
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
})();
