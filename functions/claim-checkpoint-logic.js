/**
 * claim-checkpoint-logic.js: the insurance claim checkpoint's rules (J-122,
 * 2026-12-29). Pure: no DOM, no I/O, nothing is written or sent from here.
 *
 * On the lead (and per job, functions/jobs-logic.js JOB_FIELDS):
 *   claimSubmitted      'yes' | 'no' | '' : did the homeowner submit the claim.
 *                       '' = not recorded. Never inferred from another field.
 *   claimSubmittedDate  'YYYY-MM-DD' the homeowner submitted it.
 *   supplementLog       append-only entries, one per supplement submission or
 *                       resubmission, or a copy given to the homeowner. An entry
 *                       says what happened and when. It never says who received
 *                       the supplement: that is open with Ohio counsel, so there
 *                       is no field for it. Do not add one without Joe's word.
 *
 * companyProfile.claimCheckpoint === true turns the hold on for a company:
 * new adjuster entries wait for 'yes' plus a date. Off (absent) by default, so
 * no company is held unless its owner chose it. The browser's hold is
 * crm-stages.js claimHold (window.NBDClaimGate), kept there because the stage
 * gate runs before this file loads; tests/claim-checkpoint-2026-12-29.test.js
 * holds the two to the same answer.
 *
 * ONE MODULE, TWO COPIES: docs/pro/js/ (window.NBDClaimCheckpointLogic) and
 * functions/, pinned byte-identical by that test. Edit one, copy it over.
 */
(function (root, factory) {
  'use strict';
  var node = typeof module !== 'undefined' && module.exports;
  var api = factory(function () { return node ? require('./ky-insurance-law') : root.NBDJurisdiction; });
  if (node) module.exports = api;
  if (root) root.NBDClaimCheckpointLogic = api;
})(typeof window !== 'undefined' ? window : null, function (jurisdiction) {
  'use strict';

  var HOLD_TEXT = 'Adjuster contact is on hold. First record that the homeowner submitted the claim, and the date they submitted it.';
  var KINDS = [
    ['submission', 'Supplement submitted'],
    ['resubmission', 'Supplement resubmitted'],
    ['homeowner_copy', 'Homeowner given a copy']
  ];
  var STAGE_LABEL = { adjuster_meeting_scheduled: 'Adjuster Mtg', adjuster_inspection_done: 'Adjuster Done', adjuster_scheduled: 'Adjuster Scheduled', adjuster_visit: 'Adjuster Visit' };
  var DONE = /^(closed|lost|cold|dead|archived|cancel)/;
  var TEXT_MAX = 300;

  function str(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
  function key(v) { return str(v).toLowerCase().replace(/[\s-]+/g, '_'); }
  function cleanYmd(v) {
    var s = str(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    var d = new Date(s + 'T12:00:00Z');
    return (!isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s) ? s : '';
  }
  // An ISO string, epoch ms, a Date or a Firestore Timestamp → the calendar day in tz ('' when it is none of these).
  function dayOf(v, tz) {
    if (v == null || v === '') return '';
    if (cleanYmd(v)) return cleanYmd(v);
    var ms = typeof v === 'number' ? v : typeof v.toMillis === 'function' ? v.toMillis()
      : v instanceof Date ? v.getTime() : typeof v.seconds === 'number' ? v.seconds * 1000
      : typeof v._seconds === 'number' ? v._seconds * 1000 : Date.parse(v);
    if (!isFinite(ms) || ms <= 0) return '';
    try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: tz || 'America/New_York' }); } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
  }

  function checkpointOn(profile) { return !!profile && profile.claimCheckpoint === true; }
  /** What is recorded about the homeowner's claim. met = 'yes' with a real date. */
  function submission(lead) {
    var l = lead || {};
    var s = l.claimSubmitted === 'yes' || l.claimSubmitted === 'no' ? l.claimSubmitted : '';
    var d = cleanYmd(l.claimSubmittedDate);
    return { submitted: s, date: d, met: s === 'yes' && !!d };
  }
  /** Why adjuster contact can't be logged on this job yet, or ''. */
  function hold(lead, profile) { return checkpointOn(profile) && !submission(lead).met ? HOLD_TEXT : ''; }

  /**
   * The adjuster contact this job's own record already shows, oldest first
   * (undated last): [{ what, date }]. Read only: history is never rewritten.
   */
  function adjusterActivity(lead, tz) {
    var l = lead || {}, out = [], seen = {};
    function add(what, date) { var k = what + '|' + date; if (!seen[k]) { seen[k] = true; out.push({ what: what, date: date }); } }
    (Array.isArray(l.stageHistory) ? l.stageHistory : []).forEach(function (h) {
      var k = key(h && h.to);
      if (k === 'adjuster_meeting_scheduled' || k === 'adjuster_inspection_done') add('Moved to ' + STAGE_LABEL[k], dayOf(h.timestamp || h.at, tz));
    });
    (Array.isArray(l.claimHistory) ? l.claimHistory : []).forEach(function (h) {
      var k = key(h && h.stage);
      if (k === 'adjuster_scheduled' || k === 'adjuster_visit') add('Claim step: ' + STAGE_LABEL[k], dayOf(h.timestamp || h.completedAt, tz));
    });
    var now = key(l.stage), step = key(l.claimStage);
    if ((now === 'adjuster_meeting_scheduled' || now === 'adjuster_inspection_done') && !out.some(function (a) { return a.what === 'Moved to ' + STAGE_LABEL[now]; })) add('In the ' + STAGE_LABEL[now] + ' stage', '');
    if ((step === 'adjuster_scheduled' || step === 'adjuster_visit') && !out.some(function (a) { return a.what === 'Claim step: ' + STAGE_LABEL[step]; })) add('Claim step: ' + STAGE_LABEL[step], '');
    if (str(l.claimStatus) === 'Adjuster Scheduled') add('Claim status: Adjuster Scheduled', '');
    if (cleanYmd(l.adjusterMeetingDate)) add('Adjuster meeting date', cleanYmd(l.adjusterMeetingDate));
    return out.sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : 0; });
  }

  /** An insurance job, or any job with a claim or adjuster contact on file. */
  function isInsuranceJob(lead) {
    var J = jurisdiction();
    var mode = J && typeof J.claimPanelMode === 'function' ? J.claimPanelMode(lead) : (key(lead && lead.jobType) === 'insurance' ? 'full' : 'hidden');
    return mode === 'full' || mode === 'summary' || adjusterActivity(lead).length > 0;
  }
  function isOpen(lead) {
    var l = lead || {};
    return l.deleted !== true && l.isDeleted !== true && l.archived !== true && l.e2eTestData !== true
      && key(l.stageRole) !== 'lost' && !DONE.test(key(l._stageKey || l.stage));
  }
  /**
   * 'adjuster_contact_no_claim_date' (adjuster contact on file, no recorded
   * submission) | 'no_claim_date' (open insurance job, nothing recorded) | ''.
   */
  function flagOf(lead) {
    if (!isOpen(lead) || submission(lead).met || !isInsuranceJob(lead)) return '';
    return adjusterActivity(lead).length ? 'adjuster_contact_no_claim_date' : 'no_claim_date';
  }
  /** The internal report: open insurance jobs with no recorded submission, adjuster contact first. */
  function report(leads, tz) {
    return (Array.isArray(leads) ? leads : []).map(function (l) {
      var flag = l && l.id ? flagOf(l) : '';
      if (!flag) return null;
      var s = submission(l);
      return { leadId: l.id, jobId: l._jobId || '', name: str(str(l.firstName) + ' ' + str(l.lastName)) || str(l.name) || str(l.address) || 'Customer',
        stage: str(l.stage), submitted: s.submitted, date: s.date, flag: flag, adjuster: adjusterActivity(l, tz) };
    }).filter(Boolean).sort(function (a, b) {
      return a.flag !== b.flag ? (a.flag === 'adjuster_contact_no_claim_date' ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  }

  function kindLabel(k) { for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === k) return KINDS[i][1]; return ''; }
  /** Readable log entries, oldest first. An entry with no known kind or date is left out of the view, never removed. */
  function supplementLog(lead) {
    var list = lead && Array.isArray(lead.supplementLog) ? lead.supplementLog : [];
    return list.map(function (e, i) {
      if (!e || !kindLabel(e.kind) || !cleanYmd(e.date)) return null;
      return { id: str(e.id).slice(0, 60), kind: e.kind, date: cleanYmd(e.date), ref: str(e.ref).slice(0, TEXT_MAX), docsRef: str(e.docsRef).slice(0, TEXT_MAX),
        copyDate: e.kind === 'homeowner_copy' ? cleanYmd(e.date) : cleanYmd(e.copyDate), note: str(e.note).slice(0, TEXT_MAX), by: str(e.by).slice(0, 128), atMs: Number(e.atMs) || 0, _i: i };
    }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.atMs - b.atMs) || (a._i - b._i); })
      .map(function (e) { delete e._i; return e; });
  }
  /** One new entry from the form: { entry } or { error }. ctx = { today, nowMs, by }. */
  function buildEntry(input, ctx) {
    var f = input || {}, c = ctx || {};
    if (!kindLabel(f.kind)) return { error: 'Pick what this entry is.' };
    var date = cleanYmd(f.date), copy = cleanYmd(f.copyDate);
    if (!date) return { error: 'Pick the date for this entry.' };
    if (str(f.copyDate) && !copy) return { error: 'The date the homeowner was given a copy is not a real date.' };
    if (c.today && (date > c.today || copy > c.today)) return { error: 'This log records what already happened, so a date can\'t be later than today.' };
    if (!str(f.ref)) return { error: 'Say which estimate or supplement this is.' };
    var now = typeof c.nowMs === 'number' ? c.nowMs : Date.now();
    return { entry: { id: 'sl_' + now.toString(36) + '_' + Math.floor(Math.random() * 1679616).toString(36), kind: f.kind, date: date,
      ref: str(f.ref).slice(0, TEXT_MAX), docsRef: str(f.docsRef).slice(0, TEXT_MAX), copyDate: f.kind === 'homeowner_copy' ? date : copy,
      note: str(f.note).slice(0, TEXT_MAX), by: str(c.by).slice(0, 128), atMs: now } };
  }

  return {
    HOLD_TEXT: HOLD_TEXT, KINDS: KINDS, cleanYmd: cleanYmd, checkpointOn: checkpointOn, submission: submission, hold: hold,
    adjusterActivity: adjusterActivity, isInsuranceJob: isInsuranceJob, isOpen: isOpen, flagOf: flagOf, report: report,
    kindLabel: kindLabel, supplementLog: supplementLog, buildEntry: buildEntry
  };
});
