/**
 * functions/sms-texting-gate.js — whose texting is this?
 * ═══════════════════════════════════════════════════════════════
 *
 * Every outbound text belongs to ONE tenant (the companyId claim, or a solo
 * owner's own uid — the companyProfile convention). That tenant's Do Not Text
 * list (functions/sms-optout.js) is checked before it goes.
 *
 * NBD is one tenant. Its key comes from NBD_OWNER_UID, the same convention
 * lead-alert.js, customer-id-mint.js, agent-mcp.js and call-center.js use —
 * never from a brand name a tenant could type into its own profile.
 *
 * The NBD-owned audiences that have no lead or rep behind them (the storm
 * alert subscriber list, the /estimate ack) are NBD's, so they check NBD's
 * list.
 */

'use strict';

const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

// The platform-wide customer kill switch (messaging_controls/global, read
// FAIL CLOSED — functions/messaging-controls.js). Asked from textingStatus so
// every sender that already asks "is this company's texting on?" is covered
// by the same call instead of a second, forgotten one.
const MessagingControls = require('./messaging-controls');
// Each company's OWN sender (Twilio subaccount + number + A2P campaign), 2026-12-12.
const TextSender = require('./tenant-text-sender-logic');

/** The tenant key of an authenticated caller (decoded ID token). '' if none. */
function tenantKeyOf(decoded) {
  if (!decoded) return '';
  return String(decoded.companyId || decoded.uid || '');
}

/** The tenant key a stored record belongs to (lead, knock, AI draft). */
function tenantKeyOfRecord(rec) {
  if (!rec) return '';
  return String(rec.companyId || rec.userId || '');
}

// ── The master switch (texting review 2026-10-05, fix #5) ────────────────
//
// One on/off for ALL outbound texting, per company, checked on the server
// before every send — live, queued, door-knock, AI-draft, storm, /estimate
// ack. Before this the only switch was the storm one.
//
//   sms_settings/{tenantKey}
//     enabled:    boolean — the company's own toggle (owner / company_admin,
//                 manageSmsCompliance setEnabled). Absent = on.
//     registered: boolean — the company has its OWN registered texting brand
//                 and number. Admin-SDK only; nothing in the CRM can set it.
//
// Allowed = (NBD, or registered === true) AND enabled !== false.
//
// NBD is registered by definition (its A2P brand is the one on the shared
// number), so with no doc at all NBD texts exactly as before. Every OTHER
// company fails CLOSED until per-company registration exists (designed
// separately): one Twilio number serves every tenant, and texting another
// business's customers under NBD's registered brand breaks the A2P rules for
// platforms. A settings read that fails answers "unverified" — never "on".
const SETTINGS_COLLECTION = 'sms_settings';

/**
 * @param {{ignoreGlobal?: boolean, perCompanySender?: boolean}} [opts] ignoreGlobal: the company-only answer,
 *   for the settings screen (it shows THIS company's toggle, not the owner's pause).
 *   perCompanySender: the caller sends a non-NBD company's text with THAT
 *   company's own sender (status.sender) and never with NBD's. Only a send
 *   path converted to do so passes it (2026-12-12: sendSMS). Every other
 *   caller keeps 'no_own_sender' for every non-NBD company.
 * @returns {Promise<{allowed: boolean, reason: null|'no_tenant'|'not_registered'|'switched_off'|'no_own_sender'|'sender_not_active'|'messaging_paused',
 *   isNbd: boolean, registered: boolean, enabled: boolean, pausedReason?: string,
 *   sender?: {companyId: string, subaccountSid: string, messagingServiceSid: string, fromE164: string}}>}
 *   REJECTS on a read error (callers: do not send).
 */
async function textingStatus(db, tenantKey, opts) {
  const key = String(tenantKey || '');
  if (!key || key.indexOf('/') !== -1) {
    return { allowed: false, reason: 'no_tenant', isNbd: false, registered: false, enabled: false };
  }
  const snap = await db.doc(SETTINGS_COLLECTION + '/' + key).get();
  const d = snap.exists ? (snap.data() || {}) : {};
  const isNbd = key === module.exports.NBD_OWNER_UID;
  const registered = isNbd || d.registered === true;
  const enabled = d.enabled !== false;
  // No per-company sender exists yet: every send path that asks this gate then
  // sends with NBD's Twilio account and number. So `registered` alone must never
  // let another company text, or its messages go out on NBD's A2P campaign
  // (review-ask guardrail plan S0, 2026-11-26). Lifted only when each company
  // has its own Twilio subaccount and number and the send paths use it.
  //
  // The lift (2026-12-12): a send path that sends with the company's OWN
  // sender asks with perCompanySender, and gets that sender back. Allowed only
  // with the platform flag on and text_senders/{key} complete and approved by
  // the carriers (tenant-text-sender-logic.js isActiveShape). The sender is
  // the registration then, so sms_settings.registered is not asked.
  // Flag off: the answer below, exactly as before.
  if (!isNbd && opts && opts.perCompanySender && TextSender.flagOn(process.env)) {
    if (!enabled) return finish({ reason: 'switched_off', isNbd, registered, enabled }, opts, db);
    const ss = await db.doc(TextSender.COLLECTION + '/' + key).get();
    const sd = ss.exists ? (ss.data() || {}) : null;
    if (!sd || sd.companyId !== key || !TextSender.isActiveShape(sd)) {
      return finish({ reason: 'sender_not_active', isNbd, registered: false, enabled }, opts, db);
    }
    const sender = { companyId: key, subaccountSid: sd.subaccountSid, messagingServiceSid: sd.messagingServiceSid, fromE164: sd.fromE164 };
    return finish({ reason: null, isNbd, registered: true, enabled, sender }, opts, db);
  }
  const reason = !registered ? 'not_registered' : (!enabled ? 'switched_off' : (!isNbd ? 'no_own_sender' : null));
  return finish({ reason, isNbd, registered, enabled }, opts, db);
}

async function finish(s, opts, db) {
  if (!s.reason && !(opts && opts.ignoreGlobal)) {
    const g = await MessagingControls.channelStatus(db, 'sms');
    if (!g.allowed) return { allowed: false, reason: 'messaging_paused', pausedReason: g.reason, isNbd: s.isNbd, registered: s.registered, enabled: s.enabled };
  }
  const out = { allowed: !s.reason, reason: s.reason, isNbd: s.isNbd, registered: s.registered, enabled: s.enabled };
  if (s.sender) out.sender = s.sender;
  return out;
}

const REFUSAL_MESSAGES = Object.freeze({
  not_registered: 'Texting needs registration for your company — coming soon. Nothing was sent.',
  switched_off: 'Texting is switched off for your company (Settings → Texting). Nothing was sent.',
  no_own_sender: 'Texting needs your company\'s own registered number — coming soon. Nothing was sent.',
  sender_not_active: 'Your company\'s own texting number is not approved yet (Settings → Texting shows where it stands). Nothing was sent.',
  sender_tenant_mismatch: 'This text would have gone from another company\'s number, so it was stopped. Nothing was sent.',
  no_tenant: 'Texting is not set up for this account. Nothing was sent.',
  messaging_paused: 'Customer messaging is paused by the owner. Nothing was sent.',
});

/** The 403 body a send path answers when the switch says no. */
function refusalBody(status) {
  const reason = (status && status.reason) || 'no_tenant';
  return { error: REFUSAL_MESSAGES[reason] || REFUSAL_MESSAGES.no_tenant, code: 'texting_disabled', reason };
}

const UNVERIFIED_BODY = Object.freeze({
  error: 'Could not check whether texting is switched on — nothing was sent. Try again in a moment.',
  code: 'texting_unverified',
});

module.exports = {
  NBD_OWNER_UID,
  SETTINGS_COLLECTION,
  tenantKeyOf,
  tenantKeyOfRecord,
  textingStatus,
  refusalBody,
  UNVERIFIED_BODY,
};
