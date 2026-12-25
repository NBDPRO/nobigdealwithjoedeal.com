/**
 * unsold-rehash-logic.js — Rehash list and visit recap rules (2026-12-17,
 * Stronger Summit game plan rows 11 + 12). Pure: UMD, no DOM, injected clock.
 *
 * Rehash: unsold leads whose LAST milestone (the visit, or the estimate) is 30
 * to 90 days old. Oldest first inside that window. Out: won / sold (stage,
 * stage role, a "sold" disposition, or any accepted estimate), deleted or
 * archived, and junk losses (spam or duplicate, renter, out of area, not a fit,
 * work the company does not do). A lead lost for any other reason (price, went
 * quiet, ...) IS listed: that is the point of a rehash. Do-not-contact and
 * snoozed leads are COUNTED, never shown.
 *
 * "Rehash" is a follow-up bucket of its own, worked out on read. The lead's
 * stored `source` is never written: each row keeps it as `source`, and
 * counts() reports the bucket beside the sources the leads came from.
 *
 * Recap (row 12): a lead whose visit happened (appointmentHeldAt, a past
 * inspectionDate, or a stage move onto a post-visit stage) in the last 90 days
 * and nothing is sold. The button files ONE pending draft through the existing
 * fileLeadTextDraft callable (template key recap_after_visit); the server
 * (functions/unsold-recap-logic.js) builds the words from fixed lines and is
 * the judge. This file only decides whether to offer the button. Nothing sends.
 *
 * Money: the newest estimate's grandTotal, shown INTERNALLY on the row (never
 * a cost or margin field, never in the draft). Ships dark behind the
 * `rehashRecap` flag (and lives inside the Follow-up board, flag followUpBoard).
 */
(function (root) {
  'use strict';

  var DAY = 86400000;
  var FLAG = 'rehashRecap';
  var MIN_DAYS = 30, MAX_DAYS = 90;
  var RECAP_MAX_DAYS = 90;
  var RECENT_VISIT_DAYS = 30;   // a visit younger than this, unsold: the "Draft recap" list
  var BUCKET = 'Rehash';

  // Keep these four lists equal to functions/unsold-recap-logic.js (a test pins it).
  var VISIT_HELD_STAGES = ['inspected', 'claim_filed', 'adjuster_meeting_scheduled', 'adjuster_inspection_done',
    'scope_received', 'estimate_submitted', 'supplement_requested', 'supplement_approved', 'estimate_sent_cash',
    'negotiating', 'prequal_sent', 'loan_approved', 'service_quoted', 'service_approved'];
  var WON_STAGES = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered',
    'crew_scheduled', 'install_in_progress', 'install_complete', 'final_photos', 'deductible_collected', 'invoiced',
    'final_payment', 'collections', 'closed', 'warranty_claim', 'warranty_scheduled', 'warranty_repaired',
    'approved', 'in_progress', 'complete', 'closed_won'];
  var JUNK_OUTCOMES = ['spam', 'not_a_fit'];
  var JUNK_OBJECTIONS = ['renter', 'out_of_area', 'wrong_service'];
  var JUNK_TEXT = /\b(spam|duplicate|renters?|tenants?|not the (home)?owner|out of (our |the )?(service )?area|too far|not a fit|wrong service|work we don.?t do)\b/i;
  var ACCEPTED_STATUSES = ['accepted', 'signed', 'scheduled'];

  function toMs(t) {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return isFinite(t) && t > 0 ? t : 0;
    if (t instanceof Date) { var d = t.getTime(); return isFinite(d) ? d : 0; }
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var v = Date.parse(t); return isFinite(v) ? v : 0;
  }
  function canon(s) { return String(s == null ? '' : s).trim().toLowerCase().replace(/[\s-]+/g, '_'); }
  function live(ests) { return (Array.isArray(ests) ? ests : []).filter(function (e) { return e && e.deleted !== true && e.isDeleted !== true; }); }

  function visitMs(lead, nowMs) {
    var l = lead || {}, best = 0;
    [l.appointmentHeldAt, l.inspectionDate].forEach(function (t) { var m = toMs(t); if (m && m <= nowMs && m > best) best = m; });
    (Array.isArray(l.stageHistory) ? l.stageHistory : []).forEach(function (h) {
      if (!h || VISIT_HELD_STAGES.indexOf(canon(h.to)) === -1) return;
      var m = toMs(h.timestamp || h.at);
      if (m && m <= nowMs && m > best) best = m;
    });
    return best;
  }
  function isAcceptedEstimate(e) {
    return !!e && (ACCEPTED_STATUSES.indexOf(String(e.status || '').toLowerCase()) !== -1 || !!e.acceptedAt || !!e.acceptedTier);
  }
  function isWon(lead) {
    var l = lead || {};
    if (l.stageRole === 'won' || l.stageRole === 'job') return true;
    if (l.disposition && l.disposition.outcome === 'sold') return true;
    return WON_STAGES.indexOf(canon(l.stage || l.status)) !== -1;
  }
  function isHardStop(lead) { return !!lead && (lead.doNotContact === true || lead.dnc === true); }
  function isGone(lead) { return !lead || !lead.id || lead.deleted === true || lead.isDeleted === true || lead.archived === true; }
  function isJunkLoss(lead) {
    var l = lead || {};
    var d = l.disposition && typeof l.disposition === 'object' ? l.disposition : {};
    if (JUNK_OUTCOMES.indexOf(d.outcome) !== -1 || JUNK_OBJECTIONS.indexOf(d.objection) !== -1) return true;
    return JUNK_TEXT.test(String(l.lostReason || '')) || JUNK_TEXT.test(String(l.lostReasonNote || ''));
  }
  function isSnoozed(lead, nowMs) {
    if (toMs(lead && lead.snoozedUntil) > nowMs) return true;
    var f = lead && typeof lead.followUp === 'string' ? lead.followUp.slice(0, 10) : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(f) && f > new Date(nowMs).toISOString().slice(0, 10);
  }
  /** Unsold: not gone, not won, no accepted estimate, not a junk loss. (DNC is decided separately.) */
  function isUnsold(lead, ests) {
    return !isGone(lead) && !isWon(lead) && !isJunkLoss(lead) && !live(ests).some(isAcceptedEstimate);
  }

  function newestEstimate(ests) {
    return live(ests).slice().sort(function (a, b) {
      return (toMs(b.updatedAt) || toMs(b.createdAt)) - (toMs(a.updatedAt) || toMs(a.createdAt));
    })[0] || null;
  }
  /** When the estimate was made or shared: the lead's share stamps, else the newest estimate's dates. */
  function estimateMs(lead, ests, nowMs) {
    var l = lead || {}, best = 0;
    var cand = [l.lastSharedAt, l.estimateSentAt];
    live(ests).forEach(function (e) { cand.push(e.sentAt, e.sharedAt, e.createdAt); });
    cand.forEach(function (t) { var m = toMs(t); if (m && m <= nowMs && m > best) best = m; });
    return best;
  }
  /** The last milestone (visit or estimate), as { ms, kind } or null. */
  function lastMilestone(lead, ests, nowMs) {
    var v = visitMs(lead, nowMs), e = estimateMs(lead, ests, nowMs);
    if (!v && !e) return null;
    return e >= v ? { ms: e, kind: 'estimate' } : { ms: v, kind: 'visit' };
  }
  function touchMs(lead) {
    var l = lead || {};
    return Math.max(toMs(l.lastContactedAt), toMs(l.lastOutboundAt), toMs(l.lastRepMessageAt), toMs(l.lastEstimateNudgeAt), toMs(l.lastInboundAt));
  }
  function daysAgo(ms, nowMs) { return Math.floor((nowMs - ms) / DAY); }
  function touchLabel(lead, nowMs) {
    var t = touchMs(lead);
    if (!t || t > nowMs) return 'No touch logged';
    var d = daysAgo(t, nowMs);
    return 'Last touch ' + (d < 1 ? 'today' : d + 'd ago');
  }
  /** Internal only: the newest estimate's customer total, in cents. Never a cost field. */
  function estimateCents(ests) {
    var e = newestEstimate(ests);
    var v = e ? Number(e.grandTotal) : NaN;
    return isFinite(v) && v > 0 ? Math.round(v * 100) : 0;
  }
  function sourceLabel(lead) {
    var s = String((lead && lead.source) || '').trim();
    if (/thumbtack/i.test(s)) return 'Thumbtack';
    if (/^website/i.test(s)) return 'Website';
    if (/\byelp\b/i.test(s)) return 'Yelp';
    return s ? s.slice(0, 24) : 'No source';
  }
  function nameOf(l) {
    var n = (String(l.firstName || '') + ' ' + String(l.lastName || '')).trim();
    return n || String(l.name || l.customerName || '').trim() || String(l.address || '').split(',')[0] || 'Customer';
  }

  /** Same rules as the server's eligibility(): may "Draft recap" be offered? */
  function recapEligible(lead, ests, nowMs) {
    if (!isUnsold(lead, ests) || isHardStop(lead)) return false;
    var v = visitMs(lead, nowMs);
    return !!v && nowMs - v <= RECAP_MAX_DAYS * DAY;
  }
  /** text (written consent) | email | none: the server's channelOf(), mirrored. */
  function recapChannel(lead) {
    var l = lead || {};
    var digits = String(l.phone == null ? '' : l.phone).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    if (l.tcpaConsent === true && digits.length === 10) return 'text';
    if (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(l.email || '').trim()) && l.unsubscribed !== true && l.emailUnsubscribed !== true) return 'email';
    return 'none';
  }

  function rowOf(lead, ests, ms, kind, nowMs, waitingIds) {
    var canRecap = recapEligible(lead, ests, nowMs);
    var ch = canRecap ? recapChannel(lead) : 'none';
    return {
      leadId: lead.id, name: nameOf(lead), source: sourceLabel(lead), bucket: BUCKET,
      milestone: kind, milestoneLabel: (kind === 'visit' ? 'Visit ' : 'Estimate ') + daysAgo(ms, nowMs) + 'd ago',
      ageDays: daysAgo(ms, nowMs), ageMs: nowMs - ms, lost: canon(lead.stage) === 'lost' || lead.stageRole === 'lost',
      estimateCents: estimateCents(ests), lastTouch: touchLabel(lead, nowMs),
      canRecap: canRecap && ch !== 'none', recapEligible: canRecap, recapChannel: ch, draftWaiting: !!(waitingIds && waitingIds[lead.id])
    };
  }
  function estimatesByLead(estimates) {
    var by = {};
    (Array.isArray(estimates) ? estimates : []).forEach(function (e) {
      if (!e || !e.leadId) return;
      (by[e.leadId] = by[e.leadId] || []).push(e);
    });
    return by;
  }

  /**
   * build(leads, estimates, nowMs, opts) →
   *   { rehash: rows (30-90 days, oldest first), recent: rows (visit < 30 days, unsold, recap offered),
   *     held: { dnc, snoozed }, counts: counts(rehash) }
   */
  function build(leads, estimates, nowMs, opts) {
    var now = nowMs == null ? Date.now() : nowMs;
    var o = opts || {};
    var by = estimatesByLead(estimates);
    var out = { rehash: [], recent: [], held: { dnc: 0, snoozed: 0 } };
    (Array.isArray(leads) ? leads : []).forEach(function (l) {
      if (isGone(l)) return;
      var ests = by[l.id] || [];
      if (!isUnsold(l, ests)) return;
      var m = lastMilestone(l, ests, now);
      if (!m) return;
      var days = daysAgo(m.ms, now);
      var v = visitMs(l, now);
      var inRehash = days >= MIN_DAYS && days <= MAX_DAYS;
      var inRecent = !inRehash && days < MIN_DAYS && v > 0 && daysAgo(v, now) < RECENT_VISIT_DAYS;
      if (!inRehash && !inRecent) return;
      if (isHardStop(l)) { out.held.dnc++; return; }
      if (isSnoozed(l, now)) { out.held.snoozed++; return; }
      var row = rowOf(l, ests, m.ms, m.kind, now, o.waitingDraftIds);
      if (inRehash) out.rehash.push(row);
      else if (row.canRecap) out.recent.push(row);
    });
    out.rehash.sort(function (a, b) { return (b.ageMs - a.ageMs) || String(a.leadId).localeCompare(String(b.leadId)); });
    out.recent.sort(function (a, b) { return (b.ageMs - a.ageMs) || String(a.leadId).localeCompare(String(b.leadId)); });
    out.counts = counts(out.rehash);
    return out;
  }

  /** The Rehash bucket beside the stored sources its leads came from (the lead's source is never changed). */
  function counts(rows) {
    var by = {};
    (rows || []).forEach(function (r) { by[r.source] = (by[r.source] || 0) + 1; });
    var sources = Object.keys(by).map(function (k) { return { source: k, n: by[k] }; })
      .sort(function (a, b) { return (b.n - a.n) || a.source.localeCompare(b.source); });
    return { bucket: BUCKET, total: (rows || []).length, sources: sources };
  }

  var pure = {
    FLAG: FLAG, BUCKET: BUCKET, MIN_DAYS: MIN_DAYS, MAX_DAYS: MAX_DAYS, RECAP_MAX_DAYS: RECAP_MAX_DAYS,
    RECENT_VISIT_DAYS: RECENT_VISIT_DAYS, RECAP_TEMPLATE: 'recap_after_visit',
    VISIT_HELD_STAGES: VISIT_HELD_STAGES, WON_STAGES: WON_STAGES, JUNK_OUTCOMES: JUNK_OUTCOMES, JUNK_OBJECTIONS: JUNK_OBJECTIONS,
    toMs: toMs, visitMs: visitMs, estimateMs: estimateMs, lastMilestone: lastMilestone, isWon: isWon,
    isJunkLoss: isJunkLoss, isHardStop: isHardStop, isUnsold: isUnsold, isAcceptedEstimate: isAcceptedEstimate,
    recapEligible: recapEligible, recapChannel: recapChannel, estimateCents: estimateCents,
    touchLabel: touchLabel, build: build, counts: counts
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (root && root.document) { root.NBDUnsoldRehashLogic = pure; }
})(typeof window !== 'undefined' ? window : this);
