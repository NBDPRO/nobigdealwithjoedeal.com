/**
 * follow-up-guard-logic.js: when a follow-up must stop or wait (2026-12-29, flag followUpGuard).
 *
 * KEPT BYTE-IDENTICAL in functions/ and docs/pro/js/ (tests/follow-up-guard-2026-12-29.test.js fails
 * if the two copies differ), so the board and the server sweeps give the same answer.
 *
 * Four kinds of follow-up share ONE rule set: estimate, lead, doc (document link) and review ask.
 *   1. STOP: the customer is marked do not contact, the job was won or lost, or the customer has
 *      answered (text, portal message, email, their call, or a call that connected) after the last
 *      follow-up. A review ask comes after a won job, so "won" never stops it, and only an answer to
 *      the review ask itself stops the next one.
 *   2. WAIT: at most N follow-ups of ALL kinds in any 7 days (companyProfile.followUpMaxPer7Days,
 *      default 2, 1 to 7). Over it, the next one waits and the answer carries the date.
 * It only ever says "not now", with the reason in plain words. It never sends, never drafts, and it
 * replaces no consent, STOP, Do Not Text, unsubscribe or texting-hours check: those still run.
 *
 * Pure: UMD, no DOM, no network, injected clock.
 */
(function (root) {
  'use strict';

  var FLAG = 'followUpGuard';
  var SETTING = 'followUpMaxPer7Days';
  var MIN = 60000, HOUR = 3600000, DAY = 86400000;
  var WINDOW_DAYS = 7;
  var DEFAULT_MAX = 2, MIN_MAX = 1, MAX_MAX = 7;
  var KINDS = ['estimate', 'lead', 'doc', 'review'];
  var KIND_LABEL = { estimate: 'Estimate', lead: 'Lead', doc: 'Document link', review: 'Review ask' };
  var SAME_SEND_MS = 12 * HOUR;       // one send leaves up to three traces (a log row, a stamp, "I sent it")
  var ARRIVAL_SLACK_MS = 2 * MIN;     // the message a lead came in with is not a reply
  var TALK_SECONDS = 60;              // an outbound call shorter than this is most likely a voicemail
  var KEEP_LOG = 12;                  // moments kept on the lead (followUpSentLog)

  var WON = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled',
    'install_in_progress', 'install_complete', 'final_photos', 'deductible_collected', 'invoiced', 'final_payment', 'collections',
    'closed', 'warranty_claim', 'warranty_scheduled', 'warranty_repaired', 'service_approved', 'loan_approved', 'approved',
    'in_progress', 'complete', 'closed_won', 'won'];
  var LOST = ['lost', 'closed_lost'];

  // sms_log.source values that ARE a follow-up. A plain text a person typed is not one.
  var TEXT_KIND = {
    estimate_followup: 'estimate', reengage: 'lead', call_brief_followup: 'lead', winback: 'lead', 'smart-followup-sms': 'lead',
    review_request: 'review', 'auto-text': 'review', 'auto-text-reminder': 'review'
  };
  // Agent inbox drafts log source 'agent_draft' and carry the item id (pxd_<template>_<lead>_<day>).
  // An answer to the customer's own message and an appointment reminder are not follow-ups.
  var NOT_A_FOLLOW_UP = /^pxd_(fu_reply_ack|fu_promise_est|ar_)/;
  var ESTIMATE_DRAFT = /^pxd_(est_follow_|pt_|recap_)/;

  function toMs(t) {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return isFinite(t) && t > 0 ? t : 0;
    if (t instanceof Date) { var d = t.getTime(); return isFinite(d) ? d : 0; }
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var v = Date.parse(t); return isFinite(v) ? v : 0;
  }
  function yes(v) { return v === true || v === 1 || (typeof v === 'string' && /^(true|yes|y|1|on)$/i.test(v.trim())); }
  function stageKey(l) { return String((l && (l._stageKey || l.stage || l.status)) || '').trim().toLowerCase().replace(/[\s-]+/g, '_'); }
  function isKind(k) { return KINDS.indexOf(k) !== -1; }

  /** The company's limit: a whole number 1 to 7, anything else = the default. */
  function maxFor(profile) {
    var v = profile && profile[SETTING];
    return typeof v === 'number' && v % 1 === 0 && v >= MIN_MAX && v <= MAX_MAX ? v : DEFAULT_MAX;
  }

  function sent(atMs, kind) { return atMs > 0 && isKind(kind) ? { atMs: atMs, kind: kind } : null; }
  function reply(atMs, via) { return atMs > 0 ? { atMs: atMs, via: via } : null; }
  function clean(a) { return a.filter(Boolean); }

  // ── what the logged records say: { sent: [{atMs, kind}], replies: [{atMs, via}] } ──
  /** sms_log: rows we received are answers; rows we sent count only when they are a follow-up. */
  function fromTexts(rows) {
    var out = { sent: [], replies: [] };
    (rows || []).forEach(function (r) {
      if (!r) return;
      var at = toMs(r.date) || toMs(r.sentAt);
      var status = String(r.status || '').toLowerCase();
      if (status === 'received' || String(r.direction || '').toLowerCase() === 'inbound') { out.replies.push(reply(at, 'text')); return; }
      if (r.refused === true || status === 'failed' || status === 'refused' || status.indexOf('blocked') === 0) return;
      var src = String(r.source || ''), item = String(r.agentItemId || '');
      if (src === 'agent_draft') {
        if (!NOT_A_FOLLOW_UP.test(item)) out.sent.push(sent(at, ESTIMATE_DRAFT.test(item) ? 'estimate' : 'lead'));
      } else if (Object.prototype.hasOwnProperty.call(TEXT_KIND, src)) out.sent.push(sent(at, TEXT_KIND[src]));
    });
    return { sent: clean(out.sent), replies: clean(out.replies) };
  }
  /** phone_texts (the owner's own phone): what the customer wrote. Group threads are nobody's answer. */
  function fromPhoneTexts(rows) {
    return { sent: [], replies: clean((rows || []).map(function (t) {
      return t && !t.group && String(t.direction || '').toLowerCase() === 'inbound' ? reply(toMs(t.sentAtMs), 'text') : null;
    })) };
  }
  /** phone_calls: they called, or our call to them lasted long enough to be a talk. */
  function fromCalls(rows) {
    return { sent: [], replies: clean((rows || []).map(function (c) {
      if (!c) return null;
      var at = toMs(c.startedAtMs), sec = Number(c.durationSec) || 0;
      if (String(c.direction || '').toLowerCase() === 'inbound') return reply(at, sec >= TALK_SECONDS ? 'talk' : 'call');
      return sec >= TALK_SECONDS ? reply(at, 'talk') : null;
    })) };
  }
  /** email_log: the review ask and the drafts a person sent. Papers and receipts are not follow-ups. */
  function fromEmails(rows) {
    return { replies: [], sent: clean((rows || []).map(function (e) {
      if (!e || ['sent', 'sent_by_owner'].indexOf(String(e.status || '').toLowerCase()) === -1) return null;
      var at = toMs(e.date) || toMs(e.sentAt), item = String(e.agentItemId || '');
      if (e.kind === 'review_request') return sent(at, 'review');
      if (e.source === 'agent_draft' && !NOT_A_FOLLOW_UP.test(item)) return sent(at, ESTIMATE_DRAFT.test(item) ? 'estimate' : 'lead');
      return null;
    })) };
  }
  /** The lead's own stamps. lastContactedAt is NOT read: a tap on Call sets it, answered or not. */
  function fromLead(l) {
    if (!l) return { sent: [], replies: [] };
    var a = l.reviewAutoAsk && typeof l.reviewAutoAsk === 'object' ? l.reviewAutoAsk : {};
    var s = [sent(toMs(l.lastEstimateNudgeAt), 'estimate'), sent(toMs(l.reviewRequestedAt), 'review'), sent(toMs(a.sentAtMs), 'review'),
      a.reminder && a.reminder.status === 'sent' ? sent(toMs(a.reminder.atMs), 'review') : null];
    (Array.isArray(l.followUpSentLog) ? l.followUpSentLog : []).forEach(function (x) { if (x) s.push(sent(toMs(x.t), x.k)); });
    return { sent: clean(s), replies: clean([
      reply(toMs(l.lastInboundAt), l.lastInboundVia === 'portal' ? 'portal' : 'text'),
      reply(toMs(l.lastHomeownerMessageAt), 'portal'),
      // Written by the server only for a call that was recorded and understood.
      l.callNextStep && typeof l.callNextStep === 'object' ? reply(toMs(l.callNextStep.atMs), 'talk') : null
    ]) };
  }
  function merge(list) {
    var out = { sent: [], replies: [] };
    (list || []).forEach(function (x) { if (x) { out.sent = out.sent.concat(x.sent || []); out.replies = out.replies.concat(x.replies || []); } });
    return out;
  }
  /** One entry per real send: traces of the same kind inside 12 hours are the same follow-up. Oldest first. */
  function dedupeSent(list, nowMs) {
    var last = {}, out = [];
    (list || []).filter(function (e) { return e && e.atMs <= nowMs; }).sort(function (a, b) { return a.atMs - b.atMs; }).forEach(function (e) {
      if (last[e.kind] && e.atMs - last[e.kind] < SAME_SEND_MS) return;
      last[e.kind] = e.atMs; out.push(e);
    });
    return out;
  }

  // ── plain words ──
  function dayKey(ms, tz) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York' }).format(new Date(ms)); }
    catch (e) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms)); }
  }
  function named(ms, tz, opts) {
    try { return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: tz || 'America/New_York' }, opts)).format(new Date(ms)); }
    catch (e) { return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: 'America/New_York' }, opts)).format(new Date(ms)); }
  }
  function daysApart(a, b, tz) { return Math.round((Date.parse(dayKey(b, tz)) - Date.parse(dayKey(a, tz))) / DAY); }
  /** A past moment: "today", "yesterday", "Tuesday", "on Dec 3". */
  function whenPast(ms, nowMs, tz) {
    var d = daysApart(ms, nowMs, tz);
    if (d <= 0) return 'today';
    if (d === 1) return 'yesterday';
    return d < 7 ? named(ms, tz, { weekday: 'long' }) : 'on ' + named(ms, tz, { month: 'short', day: 'numeric' });
  }
  /** A coming date: "later today", "Friday, Jan 2". */
  function whenNext(ms, nowMs, tz) {
    return daysApart(nowMs, ms, tz) <= 0 ? 'later today' : named(ms, tz, { weekday: 'long', month: 'short', day: 'numeric' });
  }
  var REPLY_WORDS = { text: 'They texted back ', portal: 'They wrote in the portal ', email: 'They emailed ', call: 'They called ', talk: 'You talked on the phone ' };

  /** Where this kind of follow-up starts: an answer before it answers something else. */
  function startOf(lead, kind) {
    var l = lead || {};
    if (kind === 'review') return Infinity;    // nothing to answer until the first ask went out
    if (kind === 'lead') return (toMs(l.receivedAt) || toMs(l.createdAt)) + ARRIVAL_SLACK_MS;
    return toMs(l.lastSharedAt) || toMs(l.estimateSentAt) || toMs(l.stageStartedAt) || toMs(l.createdAt);
  }

  /** The job state that ends this kind of follow-up, or null. */
  function jobStop(lead, kind) {
    var l = lead || {}, key = stageKey(l);
    if (yes(l.doNotContact) || yes(l.dnc)) return { code: 'dnc', why: 'Marked do not contact' };
    if (l.deleted === true || l.isDeleted === true || l.archived === true) return { code: 'closed', why: 'This customer is archived' };
    if (l.stageRole === 'lost' || LOST.indexOf(key) !== -1) return { code: 'lost', why: 'This job was lost' };
    if (kind !== 'review' && (l.stageRole === 'won' || l.stageRole === 'job' || WON.indexOf(key) !== -1)) return { code: 'won', why: 'They said yes: this job was won' };
    return null;
  }

  /**
   * May the next follow-up of this kind go to this customer now?
   *   { lead, kind, logs: {sent, replies}, nowMs, max, tz, startMs? }
   * → { ok: true, count, max } | { ok: false, code, why, atMs?, nextAtMs?, stop: boolean }
   * stop: true = the sequence is over unless a person writes; false = it waits until nextAtMs.
   */
  function decide(o) {
    var x = o || {}, now = Number(x.nowMs) || Date.now(), kind = isKind(x.kind) ? x.kind : 'lead', tz = x.tz || 'America/New_York';
    var max = typeof x.max === 'number' && x.max >= MIN_MAX ? x.max : DEFAULT_MAX;
    var js = jobStop(x.lead, kind);
    if (js) return { ok: false, stop: true, code: js.code, why: js.why };
    var all = merge([fromLead(x.lead), x.logs]);
    var mine = kind === 'review' ? function (e) { return e.kind === 'review'; } : function (e) { return e.kind !== 'review'; };
    // The newest trace, not the first: a person who marks a text as sent hours later has still followed up then.
    var lastSent = all.sent.filter(function (e) { return mine(e) && e.atMs <= now; }).reduce(function (m, e) { return Math.max(m, e.atMs); }, 0);
    var start = x.startMs != null ? Number(x.startMs) || 0 : startOf(x.lead, kind);
    var since = lastSent ? Math.max(lastSent, start === Infinity ? 0 : start) : start;
    var answer = all.replies.filter(function (r) { return r.atMs > since && r.atMs <= now; }).sort(function (a, b) { return b.atMs - a.atMs; })[0];
    if (answer) return { ok: false, stop: true, code: 'replied', via: answer.via, atMs: answer.atMs, why: (REPLY_WORDS[answer.via] || REPLY_WORDS.text) + whenPast(answer.atMs, now, tz) };
    var span = WINDOW_DAYS * DAY;
    var recent = dedupeSent(all.sent, now).filter(function (e) { return now - e.atMs < span; });
    if (recent.length >= max) {
      var next = recent[recent.length - max].atMs + span;
      return { ok: false, stop: false, code: 'limit', count: recent.length, max: max, nextAtMs: next,
        why: 'Already ' + recent.length + (recent.length === 1 ? ' follow-up' : ' follow-ups') + ' in the last 7 days. The next one can go ' + whenNext(next, now, tz) };
    }
    return { ok: true, count: recent.length, max: max };
  }

  /** The lead's followUpSentLog with one more send on it: what its own stamps already say, then this one. Newest 12. */
  function sentLog(lead, kind, atMs) {
    return dedupeSent(fromLead(lead).sent, atMs).map(function (e) { return { k: e.kind, t: e.atMs }; })
      .concat([{ k: isKind(kind) ? kind : 'lead', t: atMs }]).slice(-KEEP_LOG);
  }

  var pure = {
    FLAG: FLAG, SETTING: SETTING, WINDOW_DAYS: WINDOW_DAYS, DEFAULT_MAX: DEFAULT_MAX, MIN_MAX: MIN_MAX, MAX_MAX: MAX_MAX,
    KINDS: KINDS, KIND_LABEL: KIND_LABEL, TALK_SECONDS: TALK_SECONDS, NOT_A_FOLLOW_UP: NOT_A_FOLLOW_UP, ESTIMATE_DRAFT: ESTIMATE_DRAFT,
    toMs: toMs, maxFor: maxFor, fromTexts: fromTexts, fromPhoneTexts: fromPhoneTexts, fromCalls: fromCalls, fromEmails: fromEmails,
    fromLead: fromLead, merge: merge, dedupeSent: dedupeSent, whenPast: whenPast, whenNext: whenNext, jobStop: jobStop,
    decide: decide, sentLog: sentLog
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (root && root.document) root.NBDFollowUpGuardLogic = pure;
})(typeof window !== 'undefined' ? window : null);
