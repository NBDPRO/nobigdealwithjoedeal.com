'use strict';
/**
 * follow-up-guard.js: the server half of "stop on reply" and "one limit per customer" (2026-12-29).
 *
 * The rules are in follow-up-guard-logic.js (a byte-identical copy runs on the board). This file only
 * reads what is logged for one customer and asks them. Used by the sweeps that can send on their own:
 *   lead-followup.js        the "we haven't connected" email
 *   review-ask-auto.js, review-ask-v2.js, review-ask-tenant.js   the review ask and its one reminder
 *   doc-link-followup.js    the owner's reminder that an opened document went quiet (never customer mail)
 * It runs after each sweep's own checks and before its claim, and can only say no: every consent, STOP,
 * unsubscribe, send-window and switch check in those files is unchanged and still has to pass.
 *
 * Switch: feature_flags/_default merged with feature_flags/{companyId} (the owner's uid), field
 * followUpGuard, off by default. Off = one flag read, no other read, ok:true, exactly as before.
 * With the switch on, a read that fails answers ok:false, code 'unverified': nothing goes out and nothing
 * is claimed, so a later run tries again. A flag that cannot be read is treated the same way.
 *
 * Reads (existing indexes only): sms_log and email_log by lead + company, newest first; phone_texts by lead + owner,
 * newest first; phone_calls by lead; and, where the mail feed keeps this company's inbox, whether this
 * customer's address (as a hash) wrote. No customer text leaves this file.
 */
const crypto = require('crypto');
const L = require('./follow-up-guard-logic');

const RECENT = 100;

async function isOn(db, companyId) {
  const flagDocId = String(companyId || '');
  const [d, m] = await Promise.all([
    db.collection('feature_flags').doc('_default').get(),
    flagDocId ? db.collection('feature_flags').doc(flagDocId).get() : null,
  ]);
  const data = (s) => (s && s.exists ? s.data() || {} : {});
  return Object.assign({}, data(d), data(m))[L.FLAG] === true;
}

const rowsOf = (snap) => ((snap && snap.docs) || []).map((d) => d.data() || {});

async function readLogs(db, leadId, lead, companyId) {
  const uid = String((lead && lead.userId) || '');
  const owners = [...new Set([companyId, uid].filter(Boolean))];
  const byDate = (col) => db.collection(col).where('leadId', '==', leadId).where('companyId', '==', companyId).orderBy('date', 'desc').limit(RECENT).get();
  const email = String((lead && lead.email) || '').trim().toLowerCase();
  const [texts, emails, calls, mail, ...phone] = await Promise.all([
    byDate('sms_log'), byDate('email_log'),
    db.collection('phone_calls').where('leadId', '==', leadId).limit(300).get(),
    email ? db.collection('mail_feed/' + companyId + '/messages').where('fromHash', '==', crypto.createHash('sha256').update(email).digest('hex')).limit(50).get() : null,
    ...owners.map((o) => db.collection('phone_texts').where('leadId', '==', leadId).where('userId', '==', o).orderBy('sentAtMs', 'desc').limit(RECENT).get()),
  ]);
  return L.merge([
    L.fromTexts(rowsOf(texts)), L.fromEmails(rowsOf(emails)), L.fromCalls(rowsOf(calls)),
    { sent: [], replies: rowsOf(mail).map((m) => ({ atMs: L.toMs(m.receivedAtMs), via: 'email' })) },
    ...phone.map((p) => L.fromPhoneTexts(rowsOf(p))),
  ]);
}

/**
 * May this automatic follow-up go now?
 * → { on, ok: true } | { on, ok: false, code: 'dnc'|'closed'|'lost'|'won'|'replied'|'limit'|'unverified', stop, why, nextAtMs? }
 */
async function check(db, { lead, leadId, companyId, kind, nowMs, startMs }) {
  let on = false;
  try {
    on = await isOn(db, companyId);
    if (!on) return { on: false, ok: true };
    const s = await db.collection('companyProfile').doc(String(companyId)).get();
    const profile = s && s.exists ? s.data() || {} : {};
    const logs = await readLogs(db, String(leadId), lead, String(companyId));
    return Object.assign({ on: true }, L.decide({ lead, kind, logs, nowMs, startMs, max: L.maxFor(profile), tz: profile.timeZone || profile.timezone }));
  } catch (e) {
    return { on, ok: false, stop: false, code: 'unverified', why: 'Could not check what this customer already got', error: (e && e.message) || 'read failed' };
  }
}

module.exports = { check, isOn };
