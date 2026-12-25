/**
 * lead-qualify-logic.js — the four first-call questions and the lead sort (2026-12-21, J-045).
 *
 * Joe's pick from the 10-step sales process review (J-044): ask four questions LIVE on the
 * first contact, not by a form sent to the homeowner, then sort the lead. Nothing here adds a
 * wait, a message or a step for the homeowner; the owner can still offer a visit today.
 *
 *   owner    Do you own the home?                 yes | no
 *   inArea   Is it in our service area?           yes | no | unsure
 *   issue    What's going on?                     roof | gutters | siding | other  (+ a short note)
 *   when     When do you want it done?            asap | month | later | looking
 *
 *   segment(answers) → { key, label, why }
 *     not_fit       owner no (a renter) or out of the area: refer out, spend nothing more
 *     ready_now     owner, in the area (or not sure yet), asap / within a month: offer today or tomorrow
 *     later         1 to 12 months out: nurture
 *     just_looking  just looking: education
 *     ''            not enough answers yet
 *
 *   clean(raw)                  the answers with every value checked against the lists above
 *   record(raw, nowMs, uid)     the lead.qualify object to save, or null when nothing is answered
 *   canMoveToQualified(lead, seg)  ready_now / later on a lead still at New or Contacted
 *   list(leads, nowMs, opts)    the leads to qualify: New or Contacted, not yet sorted, not closed,
 *                               not do-not-contact, newest first; { rows, total, held }. opts.keepId
 *                               keeps the lead open on screen listed after its answers are saved
 *
 * The Qualified stage itself is S.QUALIFIED in crm-stages.js (in no default view). Nothing here
 * writes, sends or reads the network. Pure: UMD, no DOM, injected clock. Ships dark behind the
 * `qualifyLeads` flag (dark-features.js). Pinned by tests/lead-qualify-2026-12-21.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'qualifyLeads';
  var DAY = 86400000;
  var MAX_ROWS = 40;
  var NOTE_MAX = 200;

  var QUESTIONS = [
    { key: 'owner', label: 'Do you own the home?', options: [['yes', 'Yes'], ['no', 'No, renting']] },
    { key: 'inArea', label: 'Is it in our service area?', options: [['yes', 'Yes'], ['no', 'No'], ['unsure', 'Not sure']] },
    { key: 'issue', label: 'What\'s going on?', options: [['roof', 'Roof'], ['gutters', 'Gutters'], ['siding', 'Siding'], ['other', 'Other']] },
    { key: 'when', label: 'When do you want it done?', options: [['asap', 'As soon as possible'], ['month', 'Within a month'], ['later', '1 to 12 months'], ['looking', 'Just looking']] }
  ];
  var SEGMENTS = {
    ready_now: 'Ready now: offer a visit today or tomorrow',
    later: 'Later: nurture',
    just_looking: 'Just looking: send education',
    not_fit: 'Not a fit'
  };

  function has(map, k) { return Object.prototype.hasOwnProperty.call(map, k); }
  function allowed(qKey) {
    for (var i = 0; i < QUESTIONS.length; i++) {
      if (QUESTIONS[i].key === qKey) return QUESTIONS[i].options.map(function (o) { return o[0]; });
    }
    return [];
  }
  /** One answer, only when it is one of that question's own values. */
  function pick(raw, qKey) {
    if (!raw || typeof raw !== 'object' || !has(raw, qKey)) return '';
    var v = raw[qKey];
    return typeof v === 'string' && allowed(qKey).indexOf(v) !== -1 ? v : '';
  }
  /** A short note: one line, no markup characters, at most NOTE_MAX characters. */
  function note(v) {
    if (typeof v !== 'string') return '';
    var s = v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > NOTE_MAX ? s.slice(0, NOTE_MAX).trim() : s;
  }

  function clean(raw) {
    return {
      owner: pick(raw, 'owner'), inArea: pick(raw, 'inArea'), issue: pick(raw, 'issue'),
      issueNote: note(raw && has(raw, 'issueNote') ? raw.issueNote : ''), when: pick(raw, 'when')
    };
  }

  function segment(raw) {
    var a = clean(raw);
    if (a.owner === 'no') return { key: 'not_fit', label: SEGMENTS.not_fit, why: 'Renter: not the owner' };
    if (a.inArea === 'no') return { key: 'not_fit', label: SEGMENTS.not_fit, why: 'Outside the service area' };
    if (!a.owner || !a.inArea || !a.when) return { key: '', label: '', why: 'Answer the questions to sort this lead' };
    if (a.when === 'asap' || a.when === 'month') return { key: 'ready_now', label: SEGMENTS.ready_now, why: a.inArea === 'unsure' ? 'Check the address before you go' : '' };
    if (a.when === 'later') return { key: 'later', label: SEGMENTS.later, why: '' };
    return { key: 'just_looking', label: SEGMENTS.just_looking, why: '' };
  }

  function record(raw, nowMs, uid) {
    var a = clean(raw);
    if (!a.owner && !a.inArea && !a.issue && !a.when && !a.issueNote) return null;
    var at = typeof nowMs === 'number' && isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs) : 0;
    return {
      owner: a.owner, inArea: a.inArea, issue: a.issue, issueNote: a.issueNote, when: a.when,
      segment: segment(a).key, at: at, by: typeof uid === 'string' ? uid.slice(0, 128) : ''
    };
  }

  function stageKeyOf(l) { return String((l && (l.stage || l.status)) || '').trim().toLowerCase(); }
  /** New or Contacted (a lead whose saved role says new counts as New). */
  function isEarly(l) {
    var s = stageKeyOf(l);
    return !s || s === 'new' || s === 'new lead' || s === 'contacted';
  }
  function canMoveToQualified(lead, segKey) {
    return (segKey === 'ready_now' || segKey === 'later') && isEarly(lead);
  }

  function toMs(t) {
    if (t == null) return 0;
    if (typeof t === 'number') return isFinite(t) && t > 0 ? t : 0;
    if (typeof t.toMillis === 'function') { try { return t.toMillis() || 0; } catch (_) { return 0; } }
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    if (t instanceof Date) return t.getTime() || 0;
    if (typeof t === 'string') { var n = Date.parse(t); return isFinite(n) ? n : 0; }
    return 0;
  }
  function closed(l) {
    if (!l || l.deleted === true) return true;
    var role = String(l.stageRole || '').toLowerCase();
    return role === 'won' || role === 'lost' || role === 'job';
  }
  function nameOf(l) {
    var n = (String(l.firstName || '') + ' ' + String(l.lastName || '')).trim();
    return n || String(l.name || l.customerName || '').trim() || String(l.address || '').split(',')[0] || 'Customer';
  }

  function list(leads, nowMs, opts) {
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var keepId = opts && typeof opts.keepId === 'string' ? opts.keepId : '';
    var out = { rows: [], total: 0, held: 0 };
    (leads || []).forEach(function (l) {
      if (!l || !l.id || closed(l) || !isEarly(l)) return;
      var q = l.qualify && typeof l.qualify === 'object' ? l.qualify : null;
      if (q && typeof q.segment === 'string' && has(SEGMENTS, q.segment) && l.id !== keepId) return;
      if (l.doNotContact === true || l.dnc === true) { out.held++; return; }
      var created = toMs(l.createdAt);
      out.rows.push({
        leadId: l.id, name: nameOf(l), stage: stageKeyOf(l) || 'new', source: String(l.source || '').slice(0, 24),
        createdMs: created, ageDays: created && created <= now ? Math.floor((now - created) / DAY) : null,
        answers: clean(q || {})
      });
    });
    out.rows.sort(function (a, b) { return (b.createdMs - a.createdMs) || (a.leadId < b.leadId ? -1 : 1); });
    out.total = out.rows.length;
    if (out.rows.length > MAX_ROWS) out.rows = out.rows.slice(0, MAX_ROWS);
    return out;
  }

  var pure = {
    FLAG: FLAG, QUESTIONS: QUESTIONS, SEGMENTS: SEGMENTS, NOTE_MAX: NOTE_MAX, MAX_ROWS: MAX_ROWS,
    clean: clean, segment: segment, record: record, isEarly: isEarly, canMoveToQualified: canMoveToQualified, list: list
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (root && !root.NBDLeadQualifyLogic) root.NBDLeadQualifyLogic = pure;
})(typeof window !== 'undefined' ? window : this);
