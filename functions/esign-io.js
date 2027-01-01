/**
 * functions/esign-io.js — the side-effecting helpers the envelope functions
 * share: mint a signer's link, send an email, mirror status onto the estimate.
 *
 * Its own module (not esign-envelope.js) because index.js does
 * Object.assign(exports, require('./esign-envelope')) and the Firebase CLI
 * deploys every export of that file as a function. Helpers live here so
 * esign-envelope.js and esign-reminders.js can both use them without either
 * exporting anything but functions.
 *
 * EMULATOR: sendMail never sends from the Functions emulator. A local run with
 * real secrets loaded has texted and emailed Jo twice (2026-09-30, 2026-10-04);
 * e-sign links go to homeowners, so the emulator logs the message instead.
 */
'use strict';

const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { Timestamp, FieldValue } = require('firebase-admin/firestore');
const crypto = require('crypto');
const { secretOr } = require('./integrations/_shared');
const { resendRejected, resendErrorMessage } = require('./resend-guard');
const MessagingControls = require('./messaging-controls');
const ESL = require('./esign-logic');
const PO = require('./path-owner');
const { HttpsError } = require('firebase-functions/v2/https');

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');

const SIGN_URL_BASE = 'https://nobigdealwithjoedeal.com/pro/esign.html?t=';

// 32-char no-confusable alphabet (no 0/O, 1/I/L) — same as portal.js.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function mintToken() {
  const bytes = crypto.randomBytes(24);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function inEmulator() {
  return process.env.FUNCTIONS_EMULATOR === 'true';
}

/**
 * { from, reply_to? } for this company's signing mail: its name on the
 * platform address and its own email as Reply-To (tenant-ops-logic.js
 * senderFor, as sendEmail does), so a signer's reply reaches the contractor.
 * NBD, or a profile that cannot be read → the platform address as before.
 */
async function senderOf(db, tenantKey, from) {
  if (!tenantKey || ESL.senderName('', tenantKey)) return { from };   // NBD
  try {
    const snap = await db.doc(`companyProfile/${tenantKey}`).get();
    const s = ESL.senderFor(tenantKey, snap.exists ? snap.data() : null, from);
    return s.replyTo ? { from: s.from, reply_to: s.replyTo } : { from: s.from };
  } catch (e) {
    logger.warn('[esign] sender lookup failed', { err: e && e.message });
    return { from };
  }
}

/**
 * Send one transactional email through Resend. opts.tenantKey: whose mail it is. Returns { emailed, stubbed }.
 * Throws on a send failure so the caller decides whether that is fatal (it
 * never is for a signing link — the link is always returned to the rep).
 */
async function sendMail(msg, opts) {
  if (inEmulator()) {
    logger.info('[esign] email NOT sent (emulator stub)', { to: msg && msg.to, subject: msg && msg.subject });
    return { emailed: false, stubbed: true };
  }
  const { Resend } = require('resend');
  const resend = new Resend(RESEND_API_KEY.value());
  const from = secretOr(EMAIL_FROM, 'noreply@nobigdealwithjoedeal.com');
  // Email category: TRANSACTIONAL — a document the recipient was sent to sign,
  // or their signed copy. Not gated by the unsubscribe register
  // (email-suppression.js SEND_PATHS).
  const db = require('firebase-admin/firestore').getFirestore();
  const response = await MessagingControls.guardResend(db, resend, { legal: !!(opts && opts.legal) }).emails.send(
    Object.assign(await senderOf(db, opts && opts.tenantKey, from), msg));
  if (resendRejected(response)) throw new Error(resendErrorMessage(response));
  // Canary: the mail went to the owner, not the signer - NOT a delivery (a reminder must not be counted).
  if (response && response.canary === true) return { emailed: false, stubbed: false, canary: true };
  return { emailed: true, stubbed: false };
}

/** Revoke every live (pending) token on an envelope. Returns how many. */
async function revokeLiveTokens(db, envelopeId) {
  const live = await db.collection('esign_tokens')
    .where('envelopeId', '==', envelopeId).where('status', '==', 'pending').get();
  if (!live.size) return 0;
  const batch = db.batch();
  live.forEach((d) => batch.update(d.ref, { status: 'revoked', revokedAt: FieldValue.serverTimestamp() }));
  await batch.commit();
  return live.size;
}

/**
 * Void one envelope that something newer replaced, and its live links, in ONE transaction, so it can never land on
 * top of a signature: submitEsignEnvelope burns the link and records the signer in its own transaction on the same
 * two documents, so one of the two wins whole. An envelope every signer has signed (its PDF is being built) is left
 * alone. o = { why: 'new_link' | 'contract_signed', by, reason, keepPartlySigned }.
 * keepPartlySigned: an envelope one of its signers has already signed is not voided; only its reminders stop.
 * → { result: 'voided' | 'partly_signed' | 'left', env? }. Throws on a Firestore error.
 */
async function retireEnvelope(db, envelopeId, o) {
  const ref = db.doc(`esign_envelopes/${envelopeId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const env = snap.exists ? (snap.data() || {}) : null;
    if (!env || env.status === 'completed' || env.status === 'voided') return { result: 'left' };
    const signers = ESL.normalizeSigners(env);
    const signed = signers.filter((s) => s.status === 'signed').length;
    if (signed === signers.length) return { result: 'left' };
    const at = Date.now();
    if (signed && o.keepPartlySigned) {
      tx.set(ref, {
        reminders: Object.assign({}, env.reminders, { enabled: false }), remindNextAt: FieldValue.delete(),
        audit: FieldValue.arrayUnion({ event: 'reminders_stopped', at, by: o.by, reason: o.reason }),
      }, { merge: true });
      return { result: 'partly_signed', env, signed, total: signers.length };
    }
    const live = await tx.get(db.collection('esign_tokens').where('envelopeId', '==', envelopeId).where('status', '==', 'pending'));
    live.docs.forEach((d) => tx.update(db.doc(`esign_tokens/${d.id}`), { status: 'revoked', revokedWhy: o.why, revokedAt: FieldValue.serverTimestamp() }));
    tx.set(ref, {
      status: 'voided', voidedAt: FieldValue.serverTimestamp(), remindNextAt: FieldValue.delete(),
      audit: FieldValue.arrayUnion({ event: 'voided', at, by: o.by, reason: o.reason }),
    }, { merge: true });
    return { result: 'voided', env };
  });
}

/**
 * One live contract per estimate, across BOTH signing routes (2026-12-22): retire the other open estimate envelopes
 * (esign_envelopes) and generated-contract links (doc_sign_tokens) of the SAME lead AND the SAME estimate, when a
 * newer one goes out ('new_link') or one is signed ('contract_signed').
 *
 * The match is only what the server itself recorded at send: an envelope's estimateId (kind 'estimate'), a link's
 * priceSnapshot.estimateId (set on contract documents only). So another job's or an add-on's estimate, a change
 * order, a completion certificate and an uploaded PDF (no estimate on record) are never touched. Only an offer made
 * before `before` is retired, so a revision sent meanwhile stays live.
 *
 * Best-effort, never throws: a miss is logged, and signed-price.js still keeps the newest offer's price.
 * o = { leadId, estimateId, before (ms), why, by, reason, keepEnvelopeId?, keepToken? } → { envelopes, links }
 */
async function retireOtherOffers(db, o) {
  const out = { envelopes: 0, links: 0 };
  const { leadId, estimateId, before, why } = o;
  if (!leadId || !estimateId || !(before > 0)) return out;
  const attempt = async (what, id, fn) => {
    try { await fn(); } catch (e) { logger.warn('[esign] could not retire an older ' + what, { leadId, estimateId, id, why, err: e && e.message }); }
  };
  await attempt('envelope', null, async () => {
    const snap = await db.collection('esign_envelopes').where('leadId', '==', leadId).where('estimateId', '==', estimateId).get();
    for (const d of snap.docs) {
      const e = d.data() || {};
      if (d.id === o.keepEnvelopeId || e.kind !== 'estimate' || (e.status !== 'sent' && e.status !== 'viewed')) continue;
      if (ESL.envelopeOfferMs(e) >= before) continue;
      await attempt('envelope', d.id, async () => {
        const r = await retireEnvelope(db, d.id, { why, by: o.by, reason: o.reason, keepPartlySigned: why === 'contract_signed' });
        if (r.result === 'voided') { out.envelopes++; await syncEstimate(db, d.id, r.env, 'voided'); }
        if (r.result === 'partly_signed') {
          await notifyRep(db, r.env, {
            type: 'esign_attention', title: 'Another contract is still open',
            message: `A contract for this estimate was signed on another link, but ${r.env.title || 'the e-sign contract'} is still open with ${r.signed} of ${r.total} signatures. Its reminders are off. Void it, or let the last signer finish.`,
          });
        }
      });
    }
  });
  await attempt('contract link', null, async () => {
    const snap = await db.collection('doc_sign_tokens').where('leadId', '==', leadId).where('status', '==', 'pending').get();
    for (const d of snap.docs) {
      const ps = (d.data() || {}).priceSnapshot;
      if (d.id === o.keepToken || !ps || ps.estimateId !== estimateId || Number(ps.mintedAtMs) >= before) continue;
      await attempt('contract link', d.id.slice(0, 6), async () => {
        const ref = db.doc(`doc_sign_tokens/${d.id}`);
        const done = await db.runTransaction(async (tx) => {
          const s = await tx.get(ref);
          if (!s.exists || (s.data() || {}).status !== 'pending') return false; // signed meanwhile: that signature stands
          tx.update(ref, { status: 'superseded', supersededBy: o.keepEnvelopeId || o.keepToken || null, supersededWhy: why, supersededAt: FieldValue.serverTimestamp() });
          return true;
        });
        if (done) out.links++;
      });
    }
  });
  if (out.envelopes || out.links) logger.info('[esign] older contract offers retired', Object.assign({ leadId, estimateId, why }, out));
  return out;
}

/**
 * Mint a single-use link for ONE signer, revoking any other live link on the
 * envelope first (one live link per envelope, always — the signer whose turn
 * it is). Returns { token, link, expiresAtMs }. It ends on the last day
 * the rep picked, or the quote's own, or 30 days out (esign-logic.js linkEnd).
 * A quote past its last day is refused before any live link is touched.
 *   opts.pick      'YYYY-MM-DD', the rep's pick; the quote takes it as its date
 *   opts.endsAtMs  the next signer's link: the same end as the first signer's
 */
async function mintSignerLink(db, envelopeId, env, signer, opts) {
  const o = opts || {};
  let est = null;
  if (env.kind === 'estimate' && env.estimateId) {
    const es = await db.doc(`estimates/${env.estimateId}`).get();
    est = es.exists ? (es.data() || {}) : null;
  }
  const nowMs = Date.now();
  const end = ESL.linkEnd({ nowMs, est, pick: o.pick, timeZone: env.timeZone });
  const same = Number(o.endsAtMs) > nowMs;
  if (end.refuse && !same) throw new HttpsError('failed-precondition', end.refuse);
  if (end.setDay) await setQuoteDay(db, env.estimateId, est, end.setDay);
  await revokeLiveTokens(db, envelopeId);
  const token = mintToken();
  const expiresAtMs = same ? Number(o.endsAtMs) : end.ms;
  await db.doc(`esign_tokens/${token}`).set({
    envelopeId, ownerUid: env.ownerUid, leadId: env.leadId,
    signerId: signer.id,
    status: 'pending', mintedAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(expiresAtMs),
  });
  return { token, link: SIGN_URL_BASE + token, expiresAtMs };
}

/** The rep picked a new last day while sending: the quote prints that day too, so the two never disagree. */
async function setQuoteDay(db, estimateId, est, ymd) {
  await db.doc(`estimates/${estimateId}`).update({
    validThrough: ymd,
    ...(est && est.quickQuote ? { validUntil: ymd, 'quickQuote.validThrough': ymd } : {}),   // quick-quote-logic.js estimateRecord
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/** Email a signer their link. Returns { emailed, stubbed, error }. Never throws. */
async function emailLink(env, signer, link, opts) {
  if (!signer || !signer.email || !ESL.EMAIL_RE.test(signer.email)) return { emailed: false, stubbed: false, error: 'no email' };
  try {
    const m = ESL.linkEmail({
      brand: env.companyName, tenantKey: env.companyId || env.ownerUid, name: signer.name, title: env.title, link,
      endsAtMs: opts && opts.endsAtMs, timeZone: env.timeZone, reminder: !!(opts && opts.reminder),
    });
    const r = await sendMail({ to: signer.email, subject: m.subject, html: m.html }, { tenantKey: env.companyId || env.ownerUid });
    return Object.assign({ error: null }, r);
  } catch (e) {
    logger.error('[esign] link email failed', { err: e && e.message });
    return { emailed: false, stubbed: false, error: String((e && e.message) || e) };
  }
}

/**
 * Mirror an envelope event onto estimates/{estimateId} — the fields the
 * BoldSign webhook used to write (signatureStatus et al.), so every CRM
 * surface that reads them keeps working. A 'sent' always writes (it is the
 * send that points the estimate at this envelope); any later event writes
 * only while the estimate still points at THIS envelope, so a superseded
 * envelope can never move a newer one's status. Never throws.
 */
async function syncEstimate(db, envelopeId, env, event, extra) {
  if (!env || !env.estimateId) return false;
  const status = ESL.estimateStatusFor(event);
  if (!status) return false;
  try {
    const ref = db.doc(`estimates/${env.estimateId}`);
    if (event !== 'sent' && event !== 'resent') {
      const snap = await ref.get();
      if (!snap.exists) return false;
      const cur = snap.data() || {};
      if (cur.signatureEnvelopeId && cur.signatureEnvelopeId !== envelopeId) return false;
    }
    const patch = Object.assign({
      signatureStatus: status,
      signatureProvider: 'nbd-esign',
      signatureEnvelopeId: envelopeId,
      signatureUpdatedAt: FieldValue.serverTimestamp(),
    }, extra || {});
    if (event === 'completed') patch.signedAt = FieldValue.serverTimestamp();
    // Out for signature is in front of the customer: an earlier "Stop sharing" ends here (signed-work.js).
    if (event === 'sent' || event === 'resent') patch.customerHidden = false;
    await ref.update(patch);
    return true;
  } catch (e) {
    logger.warn('[esign] estimate status sync failed', { envelopeId, event, err: e && e.message });
    return false;
  }
}

/**
 * Whose customer this envelope is NOW, for the bell and the cancel-by stamp. An envelope a customer merge moved onto another rep's
 * customer keeps the first rep's uid as ownerUid (the files sit under it), so the alert must not follow it: the kept customer's
 * owner is told (path-owner.js keptCustomerOwner: only when the envelope's company or the merge trail vouches for the stamp). Any
 * other envelope, and any lead that cannot be read, keeps ownerUid, as always. Never throws.
 */
async function customerOwnerOf(db, env) {
  try { return await PO.keptCustomerOwner(db, env, env.leadId); }
  catch (e) { logger.warn('[esign] could not resolve the kept customer\'s owner — the envelope\'s own owner is used', { leadId: env && env.leadId, err: e && e.message }); return env.ownerUid; }
}

// The bell rows below that a SIGNER caused: these also reach the rep's phone
// (customer-action-push.js). The rest (expired, reminders, copies) stay bells.
const SIGNER_PUSH = { esign_signer_signed: 'signed', esign_completed: 'signed', esign_attention: 'signed_problem', esign_declined: 'declined' };

/** Bell notification for the rep. Never throws. */
async function notifyRep(db, env, n) {
  const customerUid = await customerOwnerOf(db, env);
  try {
    await db.collection('notifications').add(Object.assign({
      userId: customerUid, leadId: env.leadId || null, priority: 'high', read: false,
      createdAt: FieldValue.serverTimestamp(),
    }, n));
  } catch (e) { logger.warn('[esign] notify failed', { err: e && e.message }); }
  if (!SIGNER_PUSH[n.type]) return;
  try { await require('./customer-action-push').pushCustomerAction(db, { kind: SIGNER_PUSH[n.type], leadId: env.leadId, ownerUid: customerUid }); } catch (_) { /* the bell above stands */ }
}

module.exports = {
  RESEND_API_KEY, EMAIL_FROM, SIGN_URL_BASE, setQuoteDay,
  mintToken, sha256, inEmulator, sendMail, revokeLiveTokens, retireEnvelope, retireOtherOffers, mintSignerLink, emailLink, syncEstimate, notifyRep, customerOwnerOf,
};
