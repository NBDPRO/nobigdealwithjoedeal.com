/**
 * functions/text-consent-proof.js — proof that a person agreed to texts, kept
 * after the customer is deleted for good (J-058, Joe 2026-12-27: "Keep the
 * proof first").
 *
 * The consent tick is stored on the website request, and lead-request-erase.js
 * erases that request with the customer. This keeps the part that answers "did
 * they agree?": the number, when, the exact words, and which page.
 *
 * companies/{companyId}/textConsentProofs/{id}. Written only by the server, in
 * the same transaction that erases the request, so neither happens without the
 * other. Read only by the company's owner (firestore.rules). Nothing sends from
 * it, lists it or exports it, and it holds no name, email, address or customer
 * id, so it cannot be turned back into a customer.
 *
 * Taken from the REQUEST, never the CRM card: a rep can correct the card's
 * phone, and the number on record must be the one the person typed.
 *
 * Pure and firebase-free.
 */
'use strict';

const crypto = require('crypto');
const { hasWrittenConsent, CONSENT_TEXTS } = require('./tcpa-consent');
const { phoneDigits10 } = require('./phone-utils');

const PROOFS = 'textConsentProofs';

const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (t instanceof Date ? t.getTime() : null));

/** Pure: a stored request → { id, doc }, or null when they did not agree (or left no number). */
function consentProofOf(data, keptAt) {
  const d = data || {};
  const phone = String(d.phone || '').trim();
  if (!hasWrittenConsent(d) || !phone) return null;
  const wordingId = typeof d.tcpaConsentText === 'string' ? d.tcpaConsentText : '';
  // The consent in force: a re-tick, or a new number under the same tick, is dated again (estimate-funnel.js).
  const agreedAt = d.tcpaConsentRenewedAt || d.tcpaConsentAt || null;
  const doc = {
    phone,
    agreedAt,
    // Requests from before the tick was dated (2026-10-03) only have the day they came in.
    requestedAt: d.createdAt || null,
    agreedTo: Object.prototype.hasOwnProperty.call(CONSENT_TEXTS, wordingId) ? CONSENT_TEXTS[wordingId] : null,
    wordingId: wordingId || null,
    page: typeof d.tcpaConsentSource === 'string' ? d.tcpaConsentSource : null,
    keptAt,
  };
  // Storm alerts: they also replied YES to our confirmation text (storm-confirm.js).
  if (d.smsConfirmedAt) doc.repliedYesAt = d.smsConfirmedAt;
  const at = ms(agreedAt) != null ? ms(agreedAt) : ms(d.createdAt);
  const id = crypto.createHash('sha256').update([phoneDigits10(phone) || phone, at, wordingId].join('|')).digest('hex').slice(0, 40);
  return { id, doc };
}

const proofRef = (db, companyId, id) => db.collection('companies').doc(companyId).collection(PROOFS).doc(id);

module.exports = { PROOFS, consentProofOf, proofRef };
