'use strict';
/**
 * missed-call-reply-logic.js — speed-to-lead on a missed call (2026-10-15).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Jo can't always pick up when the phone rings. Two answers, both pure here:
 *
 *   1. THE DRAFT (live now). Every missed inbound call (the Call Center's own
 *      rule, call-watch-logic.js isMissedCall: an inbound, non-text call under
 *      15 seconds) gets a ready-to-send reply: `replyDraft` on the
 *      phone_calls doc = { body, smsHref, createdAtMs, kind: 'manual' }.
 *      smsHref is an `sms:` deep link with the body prefilled, so Jo sends it
 *      from HIS OWN phone in one tap: from the missed-call bell row, the
 *      callWatch push ("Text back" button) and the Call Center card. Nothing
 *      is sent by the server on this path. A personal text Jo types and sends
 *      himself needs no STOP line.
 *
 *   2. THE AUTO-TEXT (dark until Twilio A2P is approved).
 *      MISSED_CALL_AUTOTEXT_ENABLED — anything but the literal 'true' is off.
 *      planAutoText() is the pre-flight; missed-call-autotext.js adds the
 *      checks that need a read (STOP register + Do Not Text list, the
 *      company's texting switch, one auto-text per number per 24 h) and
 *      sends from the registered Twilio number. It ONLY ever texts a caller
 *      who is a customer on file with a stored web-form consent record
 *      (tcpaConsent === true AND a consent version id the public forms stamp,
 *      tcpa-consent.js CONSENT_TEXTS) — never a cold caller, never a number
 *      someone typed into the CRM by hand — inside 8am-9pm in the
 *      homeowner's local time (sms-send-window.js), and only for a call that
 *      is still fresh (a backfilled call from last week is not a missed call
 *      worth texting about).
 */

const C = require('./tcpa-consent');
const SendWindow = require('./sms-send-window');
// The stricter customer send window for automations (8:00-20:00 recipient time, 2026-11-22).
const CustomerWindow = require('./send-window');

// Kept GSM-7 (no em dash, no curly quotes) so each body is ONE segment.
// tests/missed-call-reply-2026-10-15.test.js pins both under 160 characters.
// Signed the way Joe signs, and it never says where he is (Joe, 2026-12-29).
const WORDS = 'Sorry I missed your call. What can I help with? You can reply right here. '
  + 'Joe Deal / No Big Deal Home Solutions';
// Joe sends this one himself, from his own phone.
const REPLY_BODY = WORDS;
// The automated text goes from the A2P number, so it carries the opt-out.
const AUTO_BODY = WORDS + '. Reply STOP to opt out.';

// Another company's auto-text (2026-12-15): it goes from THAT company's own
// registered number, so it names that company (its registered legal name,
// the brand the carriers approved) and no person. GSM-7, one segment: a name
// that would not fit is refused, never cut, since a cut name is not the brand.
const TENANT_BODY_HEAD = 'Hi, this is ';
const TENANT_BODY_TAIL = '. Sorry we missed your call. What can we help with? Reply STOP to opt out.';
const TENANT_NAME_MAX = 160 - TENANT_BODY_HEAD.length - TENANT_BODY_TAIL.length;
/** The company's missed-call text, or null when its name is missing or too long. Pure. */
function tenantAutoBody(name) {
  const n = String(name == null ? '' : name).replace(/[^A-Za-z0-9&'.,\- ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.,\s]+$/, '');
  if (n.length < 2 || n.length > TENANT_NAME_MAX) return null;
  return TENANT_BODY_HEAD + n + TENANT_BODY_TAIL;
}

// One missed-call rule for both numbers (Joe, 2026-12-29; missed-call-one-rule.js).
// Signed the way Joe signs. GSM-7, one segment, with the opt-out.
const ONE_RULE_DRAFT = 'Sorry I missed your call. What can I help with? You can reply right here. '
  + 'Joe Deal / No Big Deal Home Solutions';  // Joe sends this from his own phone, where nothing reads a STOP
const ONE_RULE_BODY = ONE_RULE_DRAFT + '. Reply STOP to opt out.';
// Storm alerts are their own opt-in (weather near a ZIP code). They don't cover a missed-call text.
const isStormAlertConsent = (v) => /^tcpa-storm-alerts-/.test(String(v == null ? '' : v));
const ONE_RULE_FLAG = 'MISSED_CALL_ONE_RULE_ENABLED';
const ONE_RULE_FRESH_MS = 3600000;        // older than an hour is a draft: Joe may have called back
const ONE_RULE_START_H = 8, ONE_RULE_END_H = 18;
const _dayFmt = new Map();
/** Monday to Saturday, 8 AM to 6 PM, in EVERY zone the homeowner may be in. Pure. */
function inOneRuleHours(ms, zones) {
  const list = Array.isArray(zones) ? zones : [];
  return list.length > 0 && list.every((tz) => {
    if (!_dayFmt.has(tz)) _dayFmt.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }));
    const p = _dayFmt.get(tz).formatToParts(new Date(ms));
    const h = Number((p.find((x) => x.type === 'hour') || {}).value) % 24;
    return (p.find((x) => x.type === 'weekday') || {}).value !== 'Sun' && h >= ONE_RULE_START_H && h < ONE_RULE_END_H;
  });
}

const FLAG = 'MISSED_CALL_AUTOTEXT_ENABLED';
const HOUR = 3600000;
const AUTOTEXT_FRESH_MS = 3 * HOUR;       // ingest runs every 30 min; Cube ACR uploads lag
const AUTOTEXT_COOLDOWN_MS = 24 * HOUR;   // one auto-text per number per 24 h

/** Mirror of call-watch-logic.js isMissedCall (that module requires this one's callers). */
const isMissedCall = (c) => !!c && c.channel !== 'text' && c.status === 'short' && c.direction === 'inbound';

const digits10 = (v) => {
  const d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.length === 10) return d;
  if (d.length === 11 && d[0] === '1') return d.slice(1);
  return '';
};

/** sms:+1XXXXXXXXXX?body=… ('' when the number is not a 10-digit US number). */
function smsHref(phone, body) {
  const d = digits10(phone);
  if (!d) return '';
  return 'sms:+1' + d + '?body=' + encodeURIComponent(String(body == null ? REPLY_BODY : body));
}

// What a page may put in an href: our own shape only, nothing else
// (encodeURIComponent never emits a quote, angle bracket or space).
const SMS_HREF_RE = /^sms:\+1[0-9]{10}\?body=[A-Za-z0-9%._~!*'()-]{1,600}$/;
const isSafeSmsHref = (h) => typeof h === 'string' && SMS_HREF_RE.test(h);

/** The reply draft for a call doc, or null when it is not a missed call with a number. */
function replyDraftFor(call, nowMs, words) {
  if (!isMissedCall(call)) return null;
  const body = words || REPLY_BODY;
  const href = smsHref(call.phoneDigits, body);
  if (!href) return null;
  return { kind: 'manual', body, smsHref: href, createdAtMs: Number(nowMs) || Date.now() };
}

/** The draft's link, when a stored doc carries a valid one. */
function draftHref(call) {
  const d = call && call.replyDraft;
  return d && isSafeSmsHref(d.smsHref) ? d.smsHref : '';
}

const flagOn = (v) => v === true || (typeof v === 'string' && /^(true|yes|y|1|on)$/i.test(v.trim()));

/** A consent record a PUBLIC FORM wrote (lead-bridge copies tcpaConsentText from the form). */
function webFormConsent(lead) {
  if (!C.hasWrittenConsent(lead)) return false;
  const v = lead.tcpaConsentText;
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(C.CONSENT_TEXTS, v);
}

/**
 * The pre-flight for an automatic text. Pure.
 * → { send: true, to, body } | { send: false, reason }
 * reason ∈ flag_disabled | not_missed | stale | no_number | no_lead | deleted |
 *          number_mismatch | no_consent | do_not_contact | quiet_hours |
 *          wrong_company | no_company_name | outside_call_hours | storm_alerts_only |
 *          one_rule_required |
 *          wording_not_agreed
 *
 * tenant ({ companyId, name }, 2026-12-15): another company's text, from its
 * own number. The lead must be that company's, its consent that company's own
 * (tcpa-consent.js hasCompanyConsent: NBD's consent never counts), and the
 * body names that company. Absent: NBD, exactly as before.
 */
function planAutoText({ env, call, lead, nowMs, companyProfile, tenant }) {
  const e = env || {};
  if (e[FLAG] !== 'true') return { send: false, reason: 'flag_disabled' };
  if (!isMissedCall(call)) return { send: false, reason: 'not_missed' };
  const t = Number(nowMs) || Date.now();
  const at = Number(call.startedAtMs) || 0;
  // One rule for both numbers (2026-12-29): NBD's own text only, behind its own flag.
  const oneRule = e[ONE_RULE_FLAG] === 'true' && !(tenant && typeof tenant === 'object');
  if (!at || at < t - (oneRule ? ONE_RULE_FRESH_MS : AUTOTEXT_FRESH_MS) || at > t + 5 * 60000) return { send: false, reason: 'stale' };
  const d = digits10(call.phoneDigits);
  if (!d) return { send: false, reason: 'no_number' };
  if (!call.leadId || !lead) return { send: false, reason: 'no_lead' };
  if (lead.deleted === true || lead.deletedAt) return { send: false, reason: 'deleted' };
  // Archived (2026-11-15): archiving a lead can mean "do not contact".
  if (lead.archived === true) return { send: false, reason: 'archived' };
  const co = tenant && typeof tenant === 'object' ? tenant : null;
  if (co && (!co.companyId || lead.companyId !== co.companyId)) return { send: false, reason: 'wrong_company' };
  // The consent is the LEAD's; it covers the number that lead gave us.
  const leadNums = [lead.phone, lead.phoneNumber, lead.altPhone, lead.phoneDigits].map(digits10).filter(Boolean);
  if (leadNums.indexOf(d) === -1) return { send: false, reason: 'number_mismatch' };
  if (!(co ? C.hasCompanyConsent(lead, co.companyId) : webFormConsent(lead))) return { send: false, reason: 'no_consent' };
  if (oneRule && isStormAlertConsent(lead.tcpaConsentText)) return { send: false, reason: 'storm_alerts_only' };
  // NBD's text needs the wording that names it. The one rule asks the web request instead
  // (request-consent.js): a newer request can carry it when the card still has the old one.
  if (!co && !oneRule && !C.namesMissedCallText(lead.tcpaConsentText)) return { send: false, reason: 'wording_not_agreed' };
  const body = co ? tenantAutoBody(co.name) : (oneRule ? ONE_RULE_BODY : AUTO_BODY);
  if (!body) return { send: false, reason: 'no_company_name' };
  // NBD's own text goes out only under the one rule (2026-12-30): the older path
  // lacks the Mon-Sat 8 to 6 and one-hour limits the texting registration states.
  if (!co && !oneRule) return { send: false, reason: 'one_rule_required' };
  if (flagOn(lead.doNotContact) || flagOn(lead.dnc) || flagOn(lead.doNotText) || flagOn(lead.smsOptOut)) {
    return { send: false, reason: 'do_not_contact' };
  }
  // companyProfile: the company zone for a lead with no location (the same one
  // guardTwilio is handed, so both checks give one answer).
  if (!SendWindow.withinRecipientWindow(t, lead) || !CustomerWindow.check(t, lead, companyProfile || null).ok) return { send: false, reason: 'quiet_hours' };
  if (oneRule && !inOneRuleHours(t, CustomerWindow.recipientZones(lead, companyProfile || null).zones)) return { send: false, reason: 'outside_call_hours' };
  return { send: true, to: '+1' + d, body };
}

// Thursday answered (2026-12-11): Jo's cell forwards an unanswered call to
// Thursday, so a "missed" Cube row is often a call Thursday took. The caller
// just talked to her and was told Jo will call back: a "sorry I missed you"
// text then reads as if nobody picked up. Same call when the Cube row is
// already linked to Thursday's copy, or a Thursday call from the same number
// started inside [missed - 2 min, missed + 10 min] (the forward lands after
// the ring; Cube's clock and Bland's can differ by a few seconds).
const THURSDAY_BEFORE_MS = 2 * 60000;
const THURSDAY_AFTER_MS = 10 * 60000;
function msOf(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'object' && typeof v._seconds === 'number') return v._seconds * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}
/** Did Thursday take this missed call? call: the Cube row; rows: thursday_calls data for its number. Pure. */
function thursdayAnswered(call, rows) {
  const c = call || {};
  if (c.thursdayProjectionId || c.thursdayCallId) return true;
  if (!Number(c.startedAtMs)) return false;
  return thursdayRowsNear(c, rows).length > 0;
}

/** Thursday's calls from this number that started near the missed one. Pure. */
function thursdayRowsNear(call, rows) {
  const at = Number(call && call.startedAtMs) || 0;
  return !at ? [] : (rows || []).filter((r) => {
    const t = msOf(r && r.startedAt) || msOf(r && r.call && r.call.startedAt);
    return !!t && t >= at - THURSDAY_BEFORE_MS && t <= at + THURSDAY_AFTER_MS;
  });
}

/**
 * Did the caller hang up on Thursday without saying anything (2026-12-29)?
 * Only a call she finished reading. Her own words for it are "Hung up, call
 * back?" (thursday-logic.js decideRoute). A long call with no transcript, a call
 * still being read and one that failed are not hang-ups: nobody knows yet.
 */
function thursdayHungUp(row) {
  const ex = row && row.extraction;
  return !!row && row.status === 'processed' && !!ex && ex.caller_type === 'silent' && ex.long_silent !== true;
}

/**
 * The one rule's answer for a missed call: '' = reached nobody, text them;
 * otherwise the reason not to. rows: every thursday_calls row read for the
 * number (limit: how many were asked for). Pure, and closed on any doubt.
 */
function oneRuleBlock(call, rows, limit, nowMs) {
  const c = call || {};
  const near = thursdayRowsNear(c, rows);
  if (near.length) return near.every(thursdayHungUp) ? '' : 'thursday_answered';
  if (c.thursdayProjectionId || c.thursdayCallId) return 'thursday_answered';
  // A full page may have left the newest call out.
  if ((rows || []).length >= limit) return 'thursday_check_incomplete';
  // Only a recording from Joe's cell is left to doubt: the other two paths saw the call end.
  if (c.source === 'thursday' || c.source === 'twilio_line') return '';
  // Under 15 seconds of talk can be Joe answering.
  if (Number(c.durationSec) > 0) return 'maybe_answered';
  // She may be on the phone with them right now; her row is written when the call ends.
  if ((Number(nowMs) || Date.now()) - (Number(c.startedAtMs) || 0) < THURSDAY_AFTER_MS) return 'too_soon_to_tell';
  return '';
}

/** One auto-text per number per 24 h: may this number be texted, given its last stamp? */
function cooldownClear(lastSentAtMs, nowMs) {
  const last = Number(lastSentAtMs) || 0;
  return !last || (Number(nowMs) || Date.now()) - last >= AUTOTEXT_COOLDOWN_MS;
}

/** missed_call_autotext/{tenant}__{digits10} — the 24 h claim doc. */
function claimId(tenantKey, phone) {
  const t = String(tenantKey || '').replace(/[^A-Za-z0-9_-]/g, '');
  const d = digits10(phone);
  return t && d ? t + '__' + d : '';
}

module.exports = {
  FLAG, REPLY_BODY, AUTO_BODY, TENANT_NAME_MAX, tenantAutoBody, AUTOTEXT_FRESH_MS, AUTOTEXT_COOLDOWN_MS,
  isMissedCall, digits10, smsHref, isSafeSmsHref, replyDraftFor, draftHref,
  webFormConsent, planAutoText, cooldownClear, claimId, thursdayAnswered,
  ONE_RULE_FLAG, ONE_RULE_BODY, ONE_RULE_DRAFT, isStormAlertConsent, ONE_RULE_FRESH_MS, inOneRuleHours, thursdayHungUp, oneRuleBlock, flagOn, msOf,
};
