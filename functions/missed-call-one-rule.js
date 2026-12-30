'use strict';
/**
 * missed-call-one-rule.js — one missed-call rule for both numbers (Joe, 2026-12-29).
 * SHIPS DARK: MISSED_CALL_ONE_RULE_ENABLED must be the literal 'true' (it is not
 * set in .env.nobigdeal-pro). Off = nothing here runs and the missed-call text
 * works exactly as before.
 *
 * THE RULE. A caller who reached nobody gets one text. A caller who talked to
 * Thursday gets none. A caller who hung up on her gets it as soon as her call is
 * filed. It is the same rule on Joe's cell (which forwards to her) and on the
 * Twilio line (which rings his cell first).
 *   - Monday to Saturday, 8 AM to 6 PM, where the homeowner is.
 *   - Only a customer on file who typed THIS number on the form where they agreed
 *     to texts, in the wording that names this text (request-consent.js). Older
 *     wordings and the storm-alerts box do not count.
 *     Everyone else, and every call outside those hours, is a one-tap draft
 *     (replyDraft) that Joe sends himself.
 *
 * Two fast triggers, because the Call Center ingest runs every 30 minutes:
 *   afterThursday(...)  thursdayCallProcess, once her call is processed
 *   afterTwilio(...)    twilioVoiceDialStatus, once a missed call is filed
 * Both end in maybeAutoTextMissedCall (missed-call-autotext.js), the one place
 * that checks consent, STOP, Do Not Text, the texting switch and the hours, and
 * that claims "one text per number per 24 h" before Twilio is called. So a call
 * that Thursday, Twilio and the Call Center all see is still one text.
 *
 * Extra gates, all fail closed: MISSED_CALL_AUTOTEXT_ENABLED, then
 * messaging_controls/automations.missedCallAutotext, and twilioInbound: the text
 * asks a question, so the line must be reading replies.
 * Never throws: the webhook's or the trigger's own work already succeeded.
 */

const { defineSecret } = require('firebase-functions/params');
const { getFirestore } = require('firebase-admin/firestore');
const R = require('./missed-call-reply-logic');
const AutoText = require('./missed-call-autotext');
const OptOut = require('./sms-optout');
const ConsentDeclined = require('./sms-consent-declined');
const MessagingControls = require('./messaging-controls');
const { NBD_OWNER_UID } = require('./tenant-ops-logic');

// The same Secret Manager names call-center.js sends the missed-call text with.
const TWILIO_ACCOUNT_SID = defineSecret('TWILIO_ACCOUNT_SID');
const TWILIO_AUTH_TOKEN = defineSecret('TWILIO_AUTH_TOKEN');
const TWILIO_PHONE_NUMBER = defineSecret('TWILIO_PHONE_NUMBER');
const SECRETS = [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER];

const enabled = () => process.env.MISSED_CALL_ONE_RULE_ENABLED === 'true';

async function sendFromLine({ to, body, recipient, companyProfile, nowMs }) {
  const { secretValue: sv } = require('./integrations/_shared');
  const sid = sv(TWILIO_ACCOUNT_SID), tok = sv(TWILIO_AUTH_TOKEN), from = sv(TWILIO_PHONE_NUMBER);
  if (!sid || !tok || !from) throw new Error('twilio-not-configured');
  return MessagingControls.guardTwilio(getFirestore(), require('twilio')(sid, tok)).messages.create({ to, from, body }, { recipient, companyProfile, nowMs });
}

/** Is the Twilio line reading replies? The text asks what we can help with. */
async function repliesRead(db) {
  if (process.env.TWILIO_INBOUND_ENABLED !== 'true') return false;
  const a = await MessagingControls.readAutomations(db);
  return a.flags.twilioInbound === true;
}

/** Try the automatic text for one missed call. → { sent, reason } */
async function tryText({ db, call, nowMs, send, logger }) {
  if (process.env.MISSED_CALL_AUTOTEXT_ENABLED !== 'true') return { sent: false, reason: 'flag_disabled' };
  const auto = await MessagingControls.automationStatus(db, 'missedCallAutotext', 'sms', true);
  if (!auto.enabled || !(auto.maxPerRun > 0)) return { sent: false, reason: auto.reason || 'no_allowance' };
  if (!(await repliesRead(db))) return { sent: false, reason: 'replies_not_read' };
  return AutoText.maybeAutoTextMissedCall({ db, call, nowMs, env: process.env, send: send || sendFromLine, tenantKey: NBD_OWNER_UID, logger });
}

/**
 * No automatic text went out: leave the one-tap reply on the Call Center row.
 * Not for a number that said stop, was texted already, talked to Thursday, or
 * left the texting box unticked on a form (Lincoln, 2026-12-29: Joe can call).
 */
async function leaveDraft({ db, call, lead, reason, nowMs }) {
  if (['sent', 'send_failed', 'cooldown', 'duplicate', 'thursday_answered', 'opted_out', 'do_not_contact', 'consent_declined', 'error'].indexOf(reason) !== -1) return false;
  const l = lead || {};
  if (R.flagOn(l.doNotContact) || R.flagOn(l.dnc) || R.flagOn(l.doNotText) || R.flagOn(l.smsOptOut)) return false;
  const draft = R.replyDraftFor(call, nowMs, R.ONE_RULE_DRAFT);
  if (!draft) return false;
  const opt = await OptOut.isOptedOut(db, '+1' + R.digits10(call.phoneDigits), { companyId: NBD_OWNER_UID, timeoutMs: OptOut.READ_TIMEOUT_MS });
  if (opt.optedOut) return false;
  // Asked again here: hours, or a missing consent, can stop the text before the sender gets to this check.
  const no = await ConsentDeclined.decide(db, { phone: call.phoneDigits, lead: l, leadId: call.leadId, tenants: [NBD_OWNER_UID], kind: 'automated', nowMs });
  if (!no.allowed) return false;
  await db.collection('phone_calls').doc(call.id).set({ replyDraft: draft }, { merge: true });
  return true;
}

async function run({ db, call, lead, nowMs, send, logger }) {
  const r = await tryText({ db, call, nowMs, send, logger });
  const drafted = r.sent ? false : await leaveDraft({ db, call, lead, reason: r.reason, nowMs });
  logger.info('missed_call_one_rule', { callId: call.id, source: call.source, sent: r.sent, reason: r.reason, drafted });
  return Object.assign({ drafted }, r);
}

/**
 * Thursday's call is processed. Only a first, live delivery (never a reprocess,
 * a backfill or a call asked to stay quiet), and only when the caller hung up.
 *   original: the doc as claimed; doc: the doc as processed; id: phone_calls id
 */
async function afterThursday({ db, original, doc, leadForNumber, nowMs, send, logger }) {
  const log = logger || console;
  try {
    if (!enabled()) return { sent: false, reason: 'one_rule_off' };
    const o = original || {}, d = doc || {};
    if (o.status !== 'pending' || o.source !== 'webhook' || o.notify === 'suppress') return { sent: false, reason: 'not_live' };
    if (String(d.companyId || '') !== NBD_OWNER_UID) return { sent: false, reason: 'wrong_company' };
    if (!R.thursdayHungUp(d)) return { sent: false, reason: 'thursday_answered' };
    const digits = R.digits10(d.fromDigits || (d.call && d.call.from));
    const id = require('./thursday-projection-logic').projectionId(d.callId || (d.call && d.call.callId));
    if (!digits || !id) return { sent: false, reason: 'no_number' };
    const lead = await leadForNumber(db, '+1' + digits);
    const now = Number(nowMs) || Date.now();
    const call = {
      id, source: 'thursday', direction: 'inbound', status: 'short', phoneDigits: digits,
      leadId: lead ? lead.id : null, startedAtMs: R.msOf(d.startedAt) || R.msOf(d.call && d.call.startedAt),
    };
    return await run({ db, call, lead: lead && lead.data, nowMs: now, send, logger: log });
  } catch (e) {
    log.warn('missed_call_one_rule_failed', { source: 'thursday', err: e && e.message });
    return { sent: false, reason: 'error' };
  }
}

/** The Twilio line filed a missed call. row: the phone_calls row just written, with its id. */
async function afterTwilio({ db, row, lead, nowMs, send, logger }) {
  const log = logger || console;
  try {
    if (!enabled()) return { sent: false, reason: 'one_rule_off' };
    return await run({ db, call: row, lead: lead && lead.data, nowMs: Number(nowMs) || Date.now(), send, logger: log });
  } catch (e) {
    log.warn('missed_call_one_rule_failed', { source: 'twilio_line', err: e && e.message });
    return { sent: false, reason: 'error' };
  }
}

module.exports = { enabled, repliesRead, afterThursday, afterTwilio, SECRETS };
