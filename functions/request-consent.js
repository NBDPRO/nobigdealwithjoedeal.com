'use strict';
/**
 * request-consent.js — did the person type THIS number on the form where they
 * agreed to texts? (Lincoln's review of the missed-call text, 2026-12-29.)
 *
 * A CRM card carries the consent's date and wording, not its number, and the
 * card's phone can be corrected or gain a second number later. The website
 * request keeps what was typed, so that is what is read: the request the card
 * was made from, and any later request attached to it (lead-bridge-alias.js).
 *
 * The storm-alerts box is its own opt-in and does not count. No request, an
 * erased one, a different number or an unreadable read is false: no text.
 */
const C = require('./tcpa-consent');
const { ALIAS_FIELD } = require('./lead-bridge-alias');
const { REQUEST_COLLECTIONS, requestOfLeadId, requestTenant, isErased } = require('./lead-request-erase');
const { NBD_OWNER_UID } = require('./tenant-ops-logic');
const { digits10, isStormAlertConsent } = require('./missed-call-reply-logic');

const CAP = 20;

/** Pure: does this stored request agree to texts for this number? */
function covers(data, digits, companyId) {
  const d = data || {};
  if (isErased(d) || requestTenant(d, NBD_OWNER_UID) !== companyId) return false;
  const v = d.tcpaConsentText;
  return C.hasWrittenConsent(d) && typeof v === 'string'
    && Object.prototype.hasOwnProperty.call(C.CONSENT_TEXTS, v) && !isStormAlertConsent(v)
    && !!digits && digits10(d.phone) === digits;
}

/** Throws on a failed read; the caller sends nothing then. */
async function agreedForNumber(db, { leadId, digits, companyId }) {
  if (!leadId || !digits) return false;
  const own = requestOfLeadId(leadId);
  if (own) {
    const s = await db.collection(own.collection).doc(own.requestId).get();
    if (s.exists && covers(s.data(), digits, companyId)) return true;
  }
  for (const c of REQUEST_COLLECTIONS) {
    const q = await db.collection(c).where(ALIAS_FIELD, '==', leadId).limit(CAP).get();
    if (q.docs.some((d) => covers(d.data(), digits, companyId))) return true;
  }
  return false;
}

module.exports = { covers, agreedForNumber };
