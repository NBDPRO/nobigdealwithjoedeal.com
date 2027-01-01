/**
 * NBD Pro — SMS Cloud Functions
 * ═══════════════════════════════════════════════════════════════
 *
 * SMS sending via Twilio
 * Webhook handling for incoming SMS replies
 *
 * Functions:
 *   - sendSMS (HTTP)
 *   - sendD2DSMS (HTTP)
 *   - incomingSMS (HTTP webhook — no auth)
 */

const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentUpdated, onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getMessaging } = require('firebase-admin/messaging');
// Modular FieldValue: FieldValue is undefined inside the
// Functions emulator runtime (see PR #556 / emulator-compat). The modular
// import works in BOTH prod and the emulator, so T-2's send trigger can be
// exercised against the emulator. Existing prod code in this file still uses
// the namespaced form; new code uses this.
const { FieldValue } = require('firebase-admin/firestore');
// Lazy require (2026-08-07) — see lead-alert.js: ~21 MB SDK off the
// cold-start path; call sites use _twilio()(...) and the signature
// validator uses _twilio().validateRequest.
let _twilioSdk = null;
const _twilio = () => (_twilioSdk = _twilioSdk || require('twilio'));
// C4: use the Upstash-first rate-limit adapter so busy SMS windows
// don't hammer the shared Firestore rate_limits doc. Falls back to
// the Firestore limiter when Upstash isn't configured.
const { enforceRateLimit, httpRateLimit, clientIp } = require('./integrations/upstash-ratelimit');
// Canonical phone normalization — the lead-write paths stamp `phoneDigits`
// (last-10 US digits) on every lead; incomingSMS normalizes the Twilio
// sender the same way so an E.164 inbound matches a free-form-typed lead.
const { phoneDigits10 } = require('./phone-utils');
// TCPA opt-out register. One module owns the key derivation because this file
// used to write the register under an 11-digit key and read it under a
// 10-digit one, so no STOP was ever honoured on an outbound send.
const OptOut = require('./sms-optout');
// What an inbound text asks for (STOP / HELP / START, plus plain-English
// revocations like "stop texting me"). Pure; the decision table is tested.
const StopIntent = require('./sms-stop-intent');
const KeywordReplies = require('./sms-keyword-replies');
// Whose texting a send is (tenant key) — whose Do Not Text list applies —
// and the per-company master switch every send path checks.
const TextingGate = require('./sms-texting-gate');
const { envCap } = require('./env-number');
const MessagingControls = require('./messaging-controls');
const StormConfirm = require('./storm-confirm');
// Texting hours in the HOMEOWNER's local time, for every outbound path.
const SendWindow = require('./sms-send-window');
// Storm texts: opt-out → claim → send (never double-sends). See the module.
const StormGuard = require('./storm-sms-guard');
// Tenant-safe inbound routing (audit 2026-08-02 HIGH-5): one shared Twilio
// number serves every tenant, so the lead match must consider ALL candidates
// and refuse to guess across tenants. Pure module — decision table lives (and
// is unit-tested) there, not here.
const { pickLeadForInbound } = require('./inbound-sms-route-logic');
const { inboundLeadPatch } = require('./inbound-stamp');
// Offline outbox (docs/pro/js/sms-outbox.js): the checks a QUEUED send must
// pass before it goes — idempotency, quiet hours, staleness, competing
// activity. Pure; the Firestore reads that feed it live in queuedSendGate().
const Outbox = require('./sms-outbox-guard');

// C-7 (audit 2026-10-13, Jo: option A): a number whose form DECLINED texting
// is refused unless it texted us inside DECLINED_REPLY_WINDOW_DAYS. One
// decision, asked by every server send path (complianceGate for sendSMS /
// sendQueuedSMS, onAiDraftApproved here; phone-text-check.js for the device
// hand-off). tests/sms-consent-declined-2026-10-13.test.js keeps the ledger.
const ConsentDeclined = require('./sms-consent-declined');

// Per-tenant daily cap on texts to numbers the tenant has NEVER texted before
// (see handleSendSMS). Generous for real lead flow, tight against fishing.
const NEW_NUMBERS_PER_TENANT_PER_DAY = 40;

// Has this tenant (company claim, or the solo rep's uid) ever logged an SMS
// with this number? Same {toDigits, companyId|uid, date} composites the
// offline-outbox activity check uses (firestore.indexes.json).
async function isNewNumberForTenant(db, decoded, toDigits) {
  let q = db.collection('sms_log').where('toDigits', '==', toDigits);
  q = decoded.companyId
    ? q.where('companyId', '==', decoded.companyId)
    : q.where('uid', '==', decoded.uid);
  const snap = await q.orderBy('date', 'desc').limit(1).get();
  return snap.empty;
}

// Log-safe phone: last 2 digits only (PII in logs, security batch 2026-10-03).
function maskPhoneLast2(p) {
  const d = String(p == null ? '' : p).replace(/\D/g, '');
  return d ? '…' + d.slice(-2) : '';
}

// Minimal HTML escaper for values we store from untrusted SMS webhooks.
function escForStore(s) {
  return String(s == null ? '' : s)
    .replace(/[<>]/g, ch => ({ '<':'&lt;','>':'&gt;' }[ch]))
    .slice(0, 4000);
}

// Secrets
const { secretValue } = require('./integrations/_shared');
const TWILIO_ACCOUNT_SID = defineSecret('TWILIO_ACCOUNT_SID');
const TWILIO_AUTH_TOKEN = defineSecret('TWILIO_AUTH_TOKEN');
const TWILIO_PHONE_NUMBER = defineSecret('TWILIO_PHONE_NUMBER');
// Each company's OWN sender (2026-12-12, tenant-text-sender-logic.js): its
// texts go through the ISV parent account to that company's subaccount, never
// through NBD's account. Bound only when the platform flag is on at deploy
// time, so a deploy before the parent account exists does not fail.
const TenantSender = require('./tenant-text-sender-logic');
const TWILIO_ISV_ACCOUNT_SID = defineSecret('TWILIO_ISV_ACCOUNT_SID');
const TWILIO_ISV_AUTH_TOKEN = defineSecret('TWILIO_ISV_AUTH_TOKEN');
const ISV_SECRETS = TenantSender.flagOn(process.env) ? [TWILIO_ISV_ACCOUNT_SID, TWILIO_ISV_AUTH_TOKEN] : [];

// T-1 step 2: pull in the AI-texting draft generator + its secret
// declaration so we can register the same ANTHROPIC_API_KEY secret on
// incomingSMS without redeclaring it (defineSecret is idempotent by
// name, but using the re-export keeps the source-of-truth in
// handlers/ai-texting.js).
const { generateAIDraft, ANTHROPIC_API_KEY: AI_ANTHROPIC_KEY } = require('./handlers/ai-texting');
const { isPortalDraft, clampPortalText } = require('./ai-draft-routing');
const { applyRepReplyEffects } = require('./portal-reply-effects');

// CORS origins
const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];

// ═══════════════════════════════════════════════════════════════
// SMS TEMPLATES
// ═══════════════════════════════════════════════════════════════

const D2D_SMS_TEMPLATES = {
  interested: {
    label: 'Thanks for Chatting',
    body: 'Hey {name}! This is {rep} from No Big Deal Home Solutions. Great chatting today — I\'d love to take a closer look at your roof. Let me know a good time!'
  },
  appointment: {
    label: 'Appointment Confirmation',
    body: 'Hi {name}! {rep} from No Big Deal Home Solutions confirming your Free Roof Check on {appointmentDate} at {appointmentTime}. Looking forward to it!'
  },
  storm_damage: {
    label: 'Storm Damage Alert',
    body: 'Hi {name}, {rep} from No Big Deal Home Solutions. I noticed some storm damage on your roof today. I offer a Free Roof Check — would you like me to come take a closer look?'
  },
  ins_has_claim: {
    label: 'Insurance Claim Alert',
    body: 'Hi {name}! {rep} from No Big Deal Home Solutions. I noticed storm damage on your roof. I can inspect it and give you photos and a repair estimate to share with your insurer. Want to talk?'
  },
  // 2026-10-05: follow_up and not_home now name the company (they named no
  // one); every D2D text also gets the STOP line (withKnockFooter below).
  // 2026-10-15 (Twilio A2P reapply): every template spells the brand out,
  // "No Big Deal Home Solutions", the name registered on the campaign.
  follow_up: {
    label: 'Follow-Up',
    body: 'Hi {name}! {rep} from No Big Deal Home Solutions following up from our conversation last time. Still interested in getting that roof inspected? Give me a call or text back!'
  },
  not_home: {
    label: 'Not Home Follow-Up',
    body: 'Hi {name}! {rep} from No Big Deal Home Solutions — I stopped by but didn\'t catch you home. Would love to chat about your roof. Free Roof Check, no pressure. Hit me back!'
  }
};

// ── Door-knock texts (texting review 2026-10-05, fix #2) ─────────────────
// A door-knock text goes only to a number whose knock carries the rep's
// record that the homeowner said yes to texts, and always names the company
// and says how to stop. Shared by sendD2DSMS and sendSMS-with-knockId (the
// D2D tracker's own path, docs/pro/js/d2d-tracker-core-2026b.js).

const NBD_D2D_COMPANY = 'No Big Deal Home Solutions';

/** True only for an explicit boolean consent on the knock (never inferred). */
function knockHasConsent(knock) {
  return !!knock && (knock.smsConsent === true || knock.tcpaConsent === true);
}

/** May this caller text about this knock? Mirrors the knocks read rule. */
function knockAccessible(knock, decoded) {
  if (!knock || !decoded) return false;
  const role = decoded.role || '';
  if (role === 'admin') return true;
  if (knock.userId === decoded.uid) return true;
  return ['manager', 'company_admin'].includes(role)
    && !!decoded.companyId && knock.companyId === decoded.companyId;
}

/** The refusal (403 body) for a knock that may not be texted, or null. */
function knockConsentRefusal(knock, decoded, to) {
  if (!knock || !knockAccessible(knock, decoded)) {
    return { error: 'This door knock was not found.', code: 'knock_not_found' };
  }
  const knockKey = OptOut.optOutKey(knock.phone || knock.phoneNumber);
  if (!knockKey || knockKey !== OptOut.optOutKey(to)) {
    return { error: 'This number is not the one saved on the door knock. Nothing was sent.', code: 'no_consent' };
  }
  if (!knockHasConsent(knock)) {
    return {
      error: 'No texting consent on file for this door knock. Ask the homeowner first, then tick "OK to text" on the knock.',
      code: 'no_consent',
    };
  }
  return null;
}

/** The company a door-knock text names: NBD's D2D name, or the tenant's legal name ('' = unknown). */
async function knockCompanyName(db, knock, isNbd) {
  if (isNbd) return NBD_D2D_COMPANY;
  const key = TextingGate.tenantKeyOfRecord(knock);
  if (!key) return '';
  try {
    const snap = await db.doc(`companyProfile/${key}`).get();
    const b = snap.exists ? ((snap.data() || {}).brand || {}) : {};
    const name = String(b.legalName || b.displayName || '').trim();
    return name && name !== 'No Big Deal Home Solutions' ? name.slice(0, 80) : '';
  } catch (e) {
    logger.warn('knock_company_name_failed', { err: e && e.message });
    return '';
  }
}

/** Append "- Company." and/or "Reply STOP to opt out." when the body lacks them. */
function withKnockFooter(body, company) {
  const b = String(body == null ? '' : body).trim();
  if (!b) return b;
  let tail = '';
  if (company && b.toLowerCase().indexOf(company.toLowerCase()) === -1) tail += ' - ' + company + '.';
  if (!/\bSTOP\b/.test(b)) tail += ' Reply STOP to opt out.';
  return b + tail;
}

// ═══════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════

/**
 * Validate US/Canada phone number format. We explicitly REJECT international
 * numbers — international SMS is a toll-fraud ("SMS pumping") target.
 */
function isValidPhoneNumber(phone) {
  const cleaned = String(phone || '').replace(/\D/g, '');
  if (cleaned.length === 10) return true;
  if (cleaned.length === 11 && cleaned.startsWith('1')) return true;
  return false;
}

/**
 * Format phone number to E.164 — US/Canada only. Returns null for anything else.
 */
function formatPhoneNumber(phone) {
  const cleaned = String(phone || '').replace(/\D/g, '');
  if (cleaned.length === 10) return `+1${cleaned}`;
  if (cleaned.length === 11 && cleaned.startsWith('1')) return `+${cleaned}`;
  return null;
}

/**
 * Log SMS to Firestore
 *
 * `extra` (optional) carries the offline-outbox provenance of a queued send —
 * { queued: true, queuedAt, clientMsgId } — which the competing-activity check
 * reads to tell a rep's own earlier queued texts from someone else's.
 */
async function logSMSToFirestore(db, to, body, uid, leadId = null, status = 'sent', twilioSid = null, companyId = null, extra = null) {
  try {
    const ts = FieldValue.serverTimestamp();
    const row = {
      to,
      body,
      uid,
      leadId: leadId || null,
      // `date` is the field the customer-page Communication Log orders by (and
      // the {leadId, uid, date} composite index keys on); `sentAt` is kept for
      // existing readers. Both carry the same server timestamp.
      date: ts,
      sentAt: ts,
      status,
      twilioSid: twilioSid || null,
      // Canonical last-10 key of the OTHER party (the recipient of an outbound
      // row, the sender of a 'received' row). `to` is stored however it was
      // typed or delivered, so it cannot be queried by number; this can. The
      // offline-outbox check (sms-outbox-guard.js) scans {toDigits, date}.
      toDigits: OptOut.optOutKey(to) || null
    };
    if (companyId) row.companyId = companyId;
    if (extra && typeof extra === 'object') Object.assign(row, extra);
    await db.collection('sms_log').add(row);
  } catch (e) {
    logger.warn('sms_log_write_failed', { err: e.message });
  }
}

/**
 * Was this number already refused (declined consent) in the last 10 minutes?
 * One visible row per burst: a rep tapping Send five times, or an outbox
 * retrying, must not fill the number's recent-activity page with refusals.
 * Best-effort by design: on a read error the caller logs the row anyway.
 */
async function recentRefusalRow(db, to, tenantKey) {
  try {
    const key = OptOut.optOutKey(to);
    if (!key || !tenantKey) return false;
    const since = new Date(Outbox.nowMs() - 10 * 60 * 1000);
    const snap = await db.collection('sms_log')
      .where('toDigits', '==', key).where('companyId', '==', tenantKey)
      .where('date', '>', since).orderBy('date', 'desc').limit(10).get();
    return snap.docs.some((d) => (d.data() || {}).refused === true);
  } catch (e) {
    return false;
  }
}

/**
 * Verify Firebase ID token
 */
async function verifyAuth(req) {
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

  if (!idToken) return null;

  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    if (require('./crew-guard').isCrew(decoded)) return null; // a crew login sends nothing
    // Owner hand-off (2026-10-12): a ghost (claim-less former owner) is signed out here.
    if (await require('./tenant-guard').isGhost(decoded.uid, decoded)) return null;
    return decoded;
  } catch (e) {
    logger.warn('sms_auth_verify_failed', { err: e.message });
    return null;
  }
}

// C-02: require the caller to hold an active paid subscription AND
// a verified email before they can send SMS. The helper lives in
// functions/shared.js (B2) so claudeProxy + future billable endpoints
// can adopt the same gate without inlining another copy.
const { requirePaidSubscription, viewOnlyRefusal } = require('./shared');

// ── Send-path response codes ─────────────────────────────────────
// docs/pro/js/nbd-comms.js turns some failures into a device-Messages handoff
// (the rep's own phone, text pre-filled). A handoff IS a text to that person,
// so the client may only do it after the opt-out register was read and came
// back clean. These codes are how the server says which side of that line a
// failure is on; the human-readable `error` field stays for older clients.
//   opted_out          403 — register hit, or Twilio's own STOP list (21610)
//   optout_unverified  503 — the register could not be read, or did not answer
//                            within OptOut.READ_TIMEOUT_MS; nothing sent
//   provider_error     502 — Twilio failed AFTER the opt-out check passed
const OPTOUT_UNVERIFIED_MSG = 'Could not verify this number can be texted — nothing was sent. Try again in a moment.';

// The 403 body for a number the register or the company's Do Not Text list
// refuses. Same code either way ('opted_out' — every client already refuses
// it without a handoff); the words say which list it is on.
function optedOutBody(optOut, fallbackMsg) {
  if (optOut && optOut.source === 'dnc') {
    return {
      error: 'This number is on your company\'s Do Not Text list. Contact them by phone or email.',
      code: 'opted_out',
      list: 'dnc',
    };
  }
  return { error: fallbackMsg, code: 'opted_out' };
}

// .catch() for the opt-out read in the two HTTP send paths. A throw, or a read
// that outlives OptOut.READ_TIMEOUT_MS, lands here; the caller answers the
// null with 503 optout_unverified. It never returns a verdict: an unknown
// opt-out status is not a clean one.
function optOutCheckFailed(fn) {
  return (e) => {
    logger.error('optout_check_error', {
      fn, err: e && e.message, timedOut: !!e && e.code === 'optout_read_timeout',
    });
    return null;
  };
}

// Twilio 21610 = "Attempt to send to unsubscribed recipient". Twilio keeps its
// own STOP list for our number and its keyword set is wider than STOP_WORDS
// below (it also honours e.g. OPTOUT / REVOKE), and incomingSMS's
// recordOptOut can fail after Twilio has already applied the STOP. Either way
// the register missed a real opt-out.
function isTwilioUnsubscribed(e) {
  return !!e && Number(e.code) === 21610;
}

// Review R6-3-3 (2026-10-07): did Twilio ANSWER that it refused the message?
// The SDK's RestException carries the API's HTTP status; a 4xx means the
// request was read and refused, so nothing went out. Anything else — a
// timeout, a reset socket, a 5xx, an error with no status — may have reached
// Twilio after all: the outcome is unknown and the send must not be repeated
// blindly.
function isDefiniteTwilioRejection(e) {
  const s = Number(e && e.status);
  return Number.isInteger(s) && s >= 400 && s < 500;
}

// After an unknown outcome, ask Twilio whether it took the message: the most
// recent messages from our number to theirs, matched on the exact text and a
// creation time no earlier than `sinceMs`. Bounded (8s); a miss or an error
// is NOT proof it was not sent — the caller marks the draft send_uncertain.
async function findTwilioMessage(client, q) {
  if (!client || !client.messages || typeof client.messages.list !== 'function') return null;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('twilio lookup timed out')), 8000);
  });
  try {
    const rows = await Promise.race([client.messages.list({ to: q.to, from: q.from, limit: 20 }), deadline]);
    const plain = MessagingControls.plainSms;   // what guardTwilio sent
    const want = plain(q.body).trim();
    for (const m of (Array.isArray(rows) ? rows : [])) {
      const created = m && m.dateCreated ? new Date(m.dateCreated).getTime() : NaN;
      if (Number.isFinite(created) && created < q.sinceMs) continue;
      if (m && m.sid && plain(m.body).trim() === want) return { sid: m.sid, status: m.status || null };
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Copy Twilio's STOP into the register so every later send — including the
// AI-draft trigger, which consults only the register — is refused before it
// reaches Twilio. Best-effort: the send has already been refused either way.
async function recordCarrierOptOut(db, phone, fn) {
  try {
    await OptOut.recordOptOut(db, phone, {
      optedOutAt: FieldValue.serverTimestamp(),
      source: 'twilio_21610',
    });
  } catch (e) {
    logger.error('optout_record_error', { fn, source: 'twilio_21610', err: e && e.message });
  }
}

// A homeowner's STOP, copied onto the Do Not Text list of each company that
// has a lead with this number — so the company SEES who stopped it (the
// global register is what enforces it). The logic lives in sms-optout.js
// (shared with the Twilio line, twilio-line.js); bounded, never throws.
function copyStopToTenantLists(db, phone) {
  return OptOut.copyStopToTenantLists(db, phone, {
    serverTimestamp: () => FieldValue.serverTimestamp(),
    onError: (e) => logger.error('dnc_stop_reply_copy_failed', { err: e && e.message }),
  });
}

// ── Offline outbox: queued sends (sendQueuedSMS, or body.queued === true) ──
// docs/pro/js/sms-outbox.js replays a text the rep wrote while offline, via
// the sendQueuedSMS endpoint (see its export for why it is not sendSMS). The
// response codes it acts on:
//   200 { success, sid }                 sent
//   200 { success, duplicate: true }     this clientMsgId already went out
//   409 { code: 'held', reason }         not sent; waits for the rep in the
//                                        Pending texts tray (Outbox.HOLD_REASONS)
//   409 { code: 'not_claimed' }          (peek only) nothing of it reached Twilio
//   503 { code: 'outbox_unverified' }    a check could not be read; not sent,
//                                        stays queued (fails CLOSED, like the
//                                        opt-out read)
//   503 { code: 'outbox_throttled' }     the per-uid queued-gate budget is
//                                        spent; not sent, stays queued
// A queued text Twilio may or may not have taken (socket error, Twilio 5xx)
// answers 409 held 'in_flight', not 502: its claim is kept, so no retry of it
// can go out a second time.
// The outbox never turns any of these into a device-Messages handoff on its
// own; the tray's "Open in Messages" does, only on a FRESH 402/429/
// provider_error answer to a request made at the moment of the tap.
const OUTBOX_UNVERIFIED_MSG = 'Could not check this queued text against recent activity — nothing was sent. It stays in Pending texts.';

// A queued send's reads are bounded like the opt-out read (Outbox.READ_TIMEOUT_MS,
// read at call time). Nothing hands a queued send off, but an unbounded read
// would run into the function's own 30s timeout and answer with the
// framework's plain-text 500.
function withReadTimeout(promise, what) {
  let timer;
  const ms = Outbox.READ_TIMEOUT_MS;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(what + ' did not answer within ' + ms + 'ms');
      e.code = 'outbox_read_timeout';
      reject(e);
    }, ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function heldResponse(reason) {
  return { status: 409, body: { error: Outbox.holdMessage(reason), code: 'held', reason } };
}

function unverifiedResponse() {
  return { status: 503, body: { error: OUTBOX_UNVERIFIED_MSG, code: 'outbox_unverified' } };
}

// A LIVE send whose clientMsgId claim could not be written. nbd-comms.js
// refuses any 5xx that is not 'provider_error' (no handoff), so this reads
// to the rep as "nothing was sent, try again".
const LIVE_CLAIM_UNVERIFIED_MSG = 'Could not start this text safely — nothing was sent. Try again in a moment.';

/** What an existing claim doc means for a retry of the same clientMsgId. */
function claimVerdict(existing) {
  if (existing && existing.status === 'sent') {
    return { status: 200, body: { success: true, duplicate: true, sid: existing.twilioSid || null } };
  }
  // 'claimed': another request holds it (or crashed holding it). Twilio may or
  // may not have the text; do not guess, and do not send a second copy.
  return heldResponse('in_flight');
}

/**
 * Every check a queued send must pass after the opt-out register and BEFORE
 * the paid gate, the limiters and Twilio. Returns { respond } to answer now,
 * or { ctx } to carry on. Never sends.
 */
async function queuedSendGate(db, decoded, reqBody, to, recipientRec) {
  const now = Outbox.nowMs();
  const v = Outbox.validateQueuedFields(reqBody, now);
  if (!v.ok) {
    return { respond: { status: 400, body: { error: v.error, code: 'bad_queued_request' } } };
  }
  const uid = decoded.uid;
  const toDigits = Outbox.recipientKey(to);
  const leadId = (reqBody && typeof reqBody.leadId === 'string' && reqBody.leadId) || null;
  const claimRef = db.collection('sms_client_ids').doc(Outbox.claimDocId(uid, v.clientMsgId));

  // (a) Idempotency, read side. A retry of a text that already went out (the
  // response was lost on a bad connection) answers "duplicate" here, before
  // quiet hours or any hold could make an already-sent text look pending.
  // The transactional claim itself is taken immediately before Twilio (see
  // sendSMS): claiming here would leave a claim behind every hold, 402 and
  // 429, and the rep's later retry would be told "already sent" for a text
  // that never went.
  let existing;
  try {
    existing = await withReadTimeout(claimRef.get(), 'idempotency read');
  } catch (e) {
    logger.error('outbox_check_error', { stage: 'idempotency', err: e && e.message, code: e && e.code });
    return { respond: unverifiedResponse() };
  }
  if (existing && existing.exists) return { respond: claimVerdict(existing.data() || {}) };

  // An EDIT (docs/pro/js/sms-outbox.js editAndSend) is a new clientMsgId that
  // replaces earlier ones. If one of those reached Twilio — its response was
  // lost, or it is still in flight — the edit would be a second text, so the
  // originals' claims are checked here (Outbox.supersededVerdict). Bounded
  // and fail-closed like every other read on this path.
  if (v.supersedes.length) {
    let claims;
    try {
      claims = await withReadTimeout(Promise.all(v.supersedes.map((id) =>
        db.collection('sms_client_ids').doc(Outbox.claimDocId(uid, id)).get()
          .then((s) => (s && s.exists ? (s.data() || {}) : null)))), 'superseded read');
    } catch (e) {
      logger.error('outbox_check_error', { stage: 'superseded', err: e && e.message, code: e && e.code });
      return { respond: unverifiedResponse() };
    }
    const prior = Outbox.supersededVerdict(claims);
    if (prior && !(v.overrideActivity && Outbox.isActivityOverridable(prior))) {
      return { respond: heldResponse(prior) };
    }
  }

  // (b) Quiet hours — never overridable. In the HOMEOWNER's local time
  // (sms-send-window.js, 2026-10-05), from the lead / knock the text is about.
  if (!SendWindow.withinRecipientWindow(now, recipientRec || {})) return { respond: heldResponse('quiet_hours') };

  // Stale — overridable only by the rep's explicit "Send now" (overrideStale).
  // On the server's clock (effectiveQueuedAt): a fast device clock must not
  // make an old text look fresh.
  if (!v.overrideStale && Outbox.isStale(v.effectiveQueuedAt, now)) return { respond: heldResponse('stale') };

  // (c) The lead, BEFORE any sms_log read. A lead the caller cannot open reads
  // exactly like a deleted one (lead_gone), and answering that first means the
  // activity scan below never runs for a lead that is not the caller's — the
  // scan's answer is not an oracle about someone else's customer. lead_changed
  // is kept and applied AFTER the activity check: "the homeowner texted since"
  // is the reason the rep most needs to see, and both are overridable by the
  // same "Send anyway", which must not skip a reply the rep was never shown.
  let leadHold = null;
  let lead = null;
  if (leadId) {
    try {
      const snap = await withReadTimeout(db.collection('leads').doc(leadId).get(), 'lead read');
      lead = snap && snap.exists ? (snap.data() || {}) : null;
    } catch (e) {
      logger.error('outbox_check_error', { stage: 'lead', err: e && e.message, code: e && e.code });
      return { respond: unverifiedResponse() };
    }
    leadHold = Outbox.evaluateLead(lead, {
      uid, companyId: decoded.companyId || null, role: decoded.role || '',
      leadStageAtQueue: v.leadStageAtQueue,
    });
    // lead_gone is never overridable.
    if (leadHold === 'lead_gone') return { respond: heldResponse('lead_gone') };
  }

  // (d) Competing activity since the text was written, IN THE CALLER'S
  // TENANT (Outbox.activityScope): one bounded, indexed query on the
  // recipient's canonical key plus the tenant field
  // ({toDigits, companyId|uid, date DESC}, firestore.indexes.json) finds both
  // directions — outbound rows are keyed by recipient, inbound ('received')
  // rows by sender and stamped with the matched lead's tenant.
  //   Plus, only for a lead that passed (c) AND whose own number this is:
  // inbound rows incomingSMS could not route to any tenant (no lead matched,
  // or the number matched leads in several tenants — uid null). The homeowner
  // may well have been answering this rep.
  let activity = null;
  try {
    const scope = Outbox.activityScope(decoded);
    const since = new Date(Outbox.activitySince(v.effectiveQueuedAt));
    const scan = (field, value) => db.collection('sms_log')
      .where('toDigits', '==', toDigits)
      .where(field, '==', value)
      .where('date', '>', since)
      .orderBy('date', 'desc')
      .limit(Outbox.ACTIVITY_SCAN_LIMIT)
      .get();
    // (lead_gone already answered above: a lead here is the caller's.)
    const unrouted = !!lead && Outbox.leadPhoneKey(lead) === toDigits;
    const snaps = await withReadTimeout(Promise.all(
      [scan(scope.field, scope.value)].concat(unrouted ? [scan('uid', null)] : [])), 'activity read');
    const rows = [];
    let truncated = false;
    for (const s of snaps) {
      const page = s.docs.map((d) => d.data());
      if (page.length >= Outbox.ACTIVITY_SCAN_LIMIT) truncated = true;
      rows.push(...page);
    }
    activity = Outbox.evaluateActivityRows(rows, {
      uid, queuedAt: v.queuedAt, effectiveQueuedAt: v.effectiveQueuedAt, clientMsgId: v.clientMsgId,
      truncated,
    });
  } catch (e) {
    logger.error('outbox_check_error', { stage: 'activity', err: e && e.message, code: e && e.code });
    return { respond: unverifiedResponse() };
  }
  if (activity && !(v.overrideActivity && Outbox.isActivityOverridable(activity))) {
    return { respond: heldResponse(activity) };
  }
  // lead_changed is overridable ("Send anyway").
  if (leadHold && !(v.overrideActivity && Outbox.isActivityOverridable(leadHold))) {
    return { respond: heldResponse(leadHold) };
  }

  return { ctx: { claimRef, clientMsgId: v.clientMsgId, queuedAt: v.queuedAt, toDigits, uid } };
}

/**
 * A PEEK — "Check again" in the tray, and the flush's re-ask about a text
 * whose last answer never arrived. Reads this id's claim (and the claims of
 * the ids an edit replaces) and answers from them alone:
 *   200 { success, duplicate: true } — it went out
 *   409 held in_flight              — claimed / outcome unknown
 *   409 held recent_outbound        — an edit whose original went out
 *   409 { code: 'not_claimed' }     — nothing of it reached Twilio
 * NEVER sends, so it runs before the opt-out register (a text that already
 * went out before a STOP is still "duplicate", and its receipt still stamps
 * the invoice) and needs no number or message. Fail-closed reads, like the
 * rest of this path.
 */
async function queuedPeek(db, decoded, reqBody) {
  const v = Outbox.validatePeekFields(reqBody);
  if (!v.ok) return { status: 400, body: { error: v.error, code: 'bad_queued_request' } };
  const uid = decoded.uid;
  const claimRef = (id) => db.collection('sms_client_ids').doc(Outbox.claimDocId(uid, id));
  let own;
  let prior;
  try {
    own = await withReadTimeout(claimRef(v.clientMsgId).get(), 'idempotency read');
    if (!(own && own.exists) && v.supersedes.length) {
      prior = await withReadTimeout(Promise.all(v.supersedes.map((id) => claimRef(id).get()
        .then((s) => (s && s.exists ? (s.data() || {}) : null)))), 'superseded read');
    }
  } catch (e) {
    logger.error('outbox_check_error', { stage: 'peek', err: e && e.message, code: e && e.code });
    return unverifiedResponse();
  }
  if (own && own.exists) return claimVerdict(own.data() || {});
  const p = Outbox.supersededVerdict(prior || []);
  if (p) return heldResponse(p);
  return { status: 409, body: { error: 'This text has not been sent.', code: 'not_claimed' } };
}

/**
 * The queued gate's own per-uid budget (Outbox.QUEUED_GATE_LIMIT), taken
 * before any outbox read. Returns null to carry on, or a response.
 */
async function queuedGateLimit(decoded) {
  try {
    await enforceRateLimit('sendQueuedSMS:uid', decoded.uid, Outbox.QUEUED_GATE_LIMIT, Outbox.QUEUED_GATE_WINDOW_MS);
    return null;
  } catch (e) {
    if (e && e.rateLimited) {
      // 503, not 429: the client reads a 429 on a queued text as a handoff
      // verdict ("the holds passed, only the limit did not"). This one comes
      // BEFORE the holds. Nothing was sent; the text stays queued.
      return {
        status: 503,
        body: { error: 'Too many queued-text checks — nothing was sent. It stays in Pending texts.', code: 'outbox_throttled' },
      };
    }
    logger.error('outbox_check_error', { stage: 'gate_limit', err: e && e.message, code: e && e.code });
    return unverifiedResponse();
  }
}

// ── Every outbound text: master switch, door-knock consent, texting hours ──
// (texting review 2026-10-05, fixes #2 #3 #5). One gate so the HTTP send
// paths cannot drift; the AI-draft trigger and the storm / ack paths make the
// same checks against the same modules.

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * The record a send is about, for its consent and the homeowner's location:
 * the knock (door-knock texts) and/or the lead. Bounded; REJECTS on a read
 * error (caller: 503, nothing sent).
 */
async function readRecipient(db, reqBody) {
  const b = reqBody || {};
  const leadId = typeof b.leadId === 'string' && SAFE_ID_RE.test(b.leadId) ? b.leadId : null;
  const knockId = typeof b.knockId === 'string' && SAFE_ID_RE.test(b.knockId) ? b.knockId : null;
  const [leadSnap, knockSnap] = await withReadTimeout(Promise.all([
    leadId ? db.doc(`leads/${leadId}`).get() : null,
    knockId ? db.doc(`knocks/${knockId}`).get() : null,
  ]), 'recipient read');
  return {
    leadId, knockId,
    lead: leadSnap && leadSnap.exists ? (leadSnap.data() || {}) : null,
    knock: knockSnap && knockSnap.exists ? (knockSnap.data() || {}) : null,
    // A knockId that names nothing is still a door-knock send: it is refused
    // below rather than quietly treated as a plain text.
    knockAsked: !!(b && b.knockId),
  };
}

/**
 * The checks after the opt-out register and before any limiter or Twilio.
 * Never sends. Returns { respond } (answer now) or { body, company, status }.
 *   a: { to, body, knockId?, knock?, recipient (record for the hours), live }
 */
async function complianceGate(db, decoded, a) {
  // 1. Master switch for the caller's company. Fail CLOSED on a read error.
  let status;
  try {
    status = await withReadTimeout(TextingGate.textingStatus(db, TextingGate.tenantKeyOf(decoded),
      a.perCompanySender ? { perCompanySender: true } : undefined), 'texting switch read');
  } catch (e) {
    logger.error('texting_switch_unreadable', { err: e && e.message, code: e && e.code });
    return { respond: { status: 503, body: Object.assign({}, TextingGate.UNVERIFIED_BODY) } };
  }
  if (!status.allowed) {
    return { respond: { status: 403, body: TextingGate.refusalBody(status) } };
  }

  // 2. Door-knock texts: consent on file + the company named + STOP.
  let body = a.body;
  let company = '';
  if (a.knockId) {
    const refusal = knockConsentRefusal(a.knock, decoded, a.to);
    if (refusal) return { respond: { status: 403, body: refusal } };
    // The knock's own company must be NBD too: a platform admin can open any company's knock,
    // and that homeowner must never get a text on NBD's number (S0, 2026-11-26).
    if (TextingGate.tenantKeyOfRecord(a.knock) !== TextingGate.NBD_OWNER_UID) {
      return { respond: { status: 403, body: TextingGate.refusalBody({ reason: 'no_own_sender' }) } };
    }
    company = await knockCompanyName(db, a.knock, status.isNbd);
    if (!company) {
      return { respond: { status: 403, body: {
        error: 'Add your company name in Settings before sending door-knock texts. Nothing was sent.',
        code: 'no_company_name',
      } } };
    }
    if (body) body = withKnockFooter(body, company);
  }

  // 2b. Declined consent (C-7). Number-level, inside the caller's tenant: the
  //     lead the request names is only a candidate. A door-knock text is
  //     exempt — its own explicit `smsConsent === true` (checked above) is
  //     a fresher, express yes. STOP / Do Not Text already answered upstream.
  if (!a.knockId) {
    const cd = await ConsentDeclined.decide(db, {
      phone: a.to,
      lead: a.lead || null,
      leadId: a.leadId || null,
      tenants: a.tenants || [TextingGate.tenantKeyOf(decoded), decoded && decoded.uid],
      kind: a.kind || 'reply',
      nowMs: Outbox.nowMs(),
      logger,
    });
    if (!cd.allowed) {
      const unverified = cd.code === ConsentDeclined.CODES.UNVERIFIED;
      return {
        respond: { status: unverified ? 503 : 403, body: { error: cd.message, code: cd.code, reason: cd.code } },
        consentRefusal: cd,
      };
    }
  }

  // 2c. The positive consent basis (2026-10-19): a rep's text goes only to a
  //     number with stored form consent (server-stamped) or a recent inbound
  //     text from the customer. Owner-only override with a typed reason, logged.
  //     A door-knock text carries its own smsConsent (checked above).
  if (!a.knockId) {
    const basis = await ConsentDeclined.consentBasis(db, {
      phone: a.to,
      lead: a.lead || null,
      leadId: a.leadId || null,
      tenants: a.tenants || [TextingGate.tenantKeyOf(decoded), decoded && decoded.uid],
      kind: a.kind || 'reply',
      nowMs: Outbox.nowMs(),
      logger,
    });
    if (!basis.allowed) {
      const reason = typeof a.consentOverrideReason === 'string' ? a.consentOverrideReason.trim() : '';
      if (basis.code === ConsentDeclined.CODES.NO_CONSENT && reason) {
        const tenantKey = TextingGate.tenantKeyOf(decoded);
        const isOwner = !!decoded && (decoded.role === 'owner' || decoded.uid === tenantKey);
        if (!isOwner) {
          return { respond: { status: 403, body: { error: 'Only the owner can override a missing-consent block. Nothing was sent.', code: 'override_owner_only', reason: basis.code } }, consentRefusal: basis };
        }
        if (reason.length < 5 || reason.length > 300) {
          return { respond: { status: 400, body: { error: 'Type a reason (5-300 characters) to override. Nothing was sent.', code: 'override_reason_required', reason: basis.code } }, consentRefusal: basis };
        }
        try {
          await db.collection('sms_consent_overrides').add({
            uid: decoded.uid, companyId: tenantKey, toKey: OptOut.optOutKey(a.to), reason,
            leadId: a.leadId || null, at: FieldValue.serverTimestamp(),
          });
        } catch (e) {
          logger.error('consent_override_log_failed', { err: e && e.message });
          return { respond: { status: 503, body: Object.assign({}, TextingGate.UNVERIFIED_BODY) } };
        }
        logger.warn('consent_override', { uid: decoded.uid, companyId: tenantKey, leadId: a.leadId || null, reason });
      } else {
        const unverified = basis.code === ConsentDeclined.CODES.UNVERIFIED;
        return {
          respond: { status: unverified ? 503 : 403, body: { error: basis.message, code: basis.code, reason: basis.code } },
          consentRefusal: basis,
        };
      }
    }
  }

  // 3. Texting hours in the homeowner's local time. A queued send is held
  //    for this inside queuedSendGate (409 held quiet_hours) instead.
  if (a.live) {
    const w = SendWindow.checkRecipientWindow(Outbox.nowMs(), a.recipient || {});
    if (!w.ok) {
      return { respond: { status: 403, body: {
        error: SendWindow.quietHoursMessage(w.window), code: 'quiet_hours', reason: 'quiet_hours',
      } } };
    }
  }
  return { body: MessagingControls.plainSms(body), company, status };   // what is sent is what is logged
}

// ═══════════════════════════════════════════════════════════════
// CLOUD FUNCTIONS
// ═══════════════════════════════════════════════════════════════

// sendSMS and sendQueuedSMS: one handler, one configuration.
const SEND_SMS_OPTS = Object.freeze({
  // Declared, not defaulted (2026-10-02): live sendSMS had lost its allUsers
  // run.invoker binding (sendQueuedSMS, same options, still had it), so Cloud
  // Run would 403 the browser before handleSendSMS verified the ID token.
  invoker: 'public',
  cors: CORS_ORIGINS,
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, ...ISV_SECRETS],
  maxInstances: 20,
  concurrency: 40,
  timeoutSeconds: 30,
  memory: '256MiB'
});

/**
 * The send handler behind both endpoints.
 * @param {boolean} queuedEndpoint  true for sendQueuedSMS: every request is a
 *   queued (offline-outbox) send, whatever its body says, or a peek.
 */
async function handleSendSMS(req, res, queuedEndpoint) {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    // Verify Firebase auth
    const decoded = await verifyAuth(req);
    if (!decoded) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    // 2026-09-25 (decision B): a viewer is read-only — no text to a
    // homeowner, live or queued. Ahead of the peek too: a peek is part of
    // the queued-send protocol, and a viewer has no send to ask about.
    // Before everything else, the TCPA opt-out check included: this answer
    // does not depend on the recipient.
    const viewOnly = viewOnlyRefusal(decoded);
    if (viewOnly) {
      res.status(viewOnly.status).json(viewOnly.body);
      return;
    }

    // "Check again" / the flush re-asking about a text whose answer was lost:
    // claims only, never a send (queuedPeek). Metered like every queued request.
    if (queuedEndpoint && req.body && req.body.peek === true) {
      const limited = await queuedGateLimit(decoded);
      const r = limited || await queuedPeek(getFirestore(), decoded, req.body);
      res.status(r.status).json(r.body);
      return;
    }

    const { to, body, leadId } = req.body || {};
    // A text replayed from the offline outbox (docs/pro/js/sms-outbox.js):
    // everything sent to sendQueuedSMS, or `queued: true` here. Strictly
    // `=== true`: live sends — everything that does not set it — take exactly
    // the path they always did.
    const queued = queuedEndpoint || (!!req.body && req.body.queued === true);

    // Validate input
    if (!to || !isValidPhoneNumber(to)) {
      res.status(400).json({ error: 'Invalid phone number format' });
      return;
    }

    // F3: TCPA. If the recipient replied STOP, we must not message them again —
    // civil penalties per message are steep.
    //
    // This runs BEFORE the paid gate and EVERY limiter (per-IP included), on
    // purpose. The client answers a 402 or 429 by opening the rep's Messages
    // app with the text filled in, so any 402/429 sent ahead of this check
    // handed a possibly-STOP'd number to a device-side send — the 6th text of
    // the day to an opted-out number got the per-recipient 429 and a handoff.
    // Here, a 402/429 can only mean "this number is textable".
    //
    // Fail CLOSED with a distinguishable 503 (the onAiDraftApproved stance). A
    // read error used to escape as the framework's plain-text 500, which the
    // client could not tell apart from a Twilio outage and handed off.
    //
    // Bounded (timeoutMs): a read that HANGS must also end in that 503. The
    // client aborts at 25s and hands the abort off like being offline, so a
    // read still pending then handed off a number nobody had checked.
    // companyId: the caller's tenant — its Do Not Text list is checked in the
    // same lookup (sms-optout.js), so this path cannot skip it.
    const optOut = await OptOut.isOptedOut(getFirestore(), to, {
      companyId: TextingGate.tenantKeyOf(decoded),
      timeoutMs: OptOut.READ_TIMEOUT_MS,
    }).catch(optOutCheckFailed('sendSMS'));
    if (optOut && optOut.optedOut) {
      if (optOut.viaLegacyKey) {
        logger.info('optout.legacy_key_hit', { fn: 'sendSMS', key: optOut.key });
      }
      res.status(403).json(optedOutBody(optOut,
        'This recipient has opted out of SMS (replied STOP). Contact them by phone or email.'));
      return;
    }
    if (!optOut) {
      res.status(503).json({ error: OPTOUT_UNVERIFIED_MSG, code: 'optout_unverified' });
      return;
    }

    // A queued request is metered BEFORE any read it makes (sendQueuedSMS:uid).
    if (queued) {
      const limited = await queuedGateLimit(decoded);
      if (limited) {
        res.status(limited.status).json(limited.body);
        return;
      }
    }

    // The lead / door knock this text is about: its consent and where the
    // homeowner is (texting hours). Fail closed on a read error.
    let recip;
    try {
      recip = await readRecipient(getFirestore(), req.body);
    } catch (e) {
      // A queued text keeps the outbox's own contract (503 outbox_unverified,
      // logged as its 'lead' stage): it stays queued and is retried.
      if (queued) {
        logger.error('outbox_check_error', { stage: 'lead', err: e && e.message, code: e && e.code });
        const r = unverifiedResponse();
        res.status(r.status).json(r.body);
        return;
      }
      logger.error('send_recipient_unreadable', { err: e && e.message, code: e && e.code });
      res.status(503).json(Object.assign({}, TextingGate.UNVERIFIED_BODY));
      return;
    }
    const recipientRec = recip.knock || recip.lead || {};

    // Offline outbox. After the opt-out register (a STOP is a 403 whether the
    // text was queued or not) and BEFORE the paid gate, the limiters and
    // Twilio: a held or duplicate queued text must neither burn budget nor
    // come back as a 402/429. Live sends skip this block entirely.
    let queuedCtx = null;
    if (queued) {
      const gate = await queuedSendGate(getFirestore(), decoded, req.body, to, recipientRec);
      if (gate.respond) {
        res.status(gate.respond.status).json(gate.respond.body);
        return;
      }
      queuedCtx = gate.ctx;
    }

    // Master switch, door-knock consent + footer, and (live) texting hours —
    // all refusals are 403s (no device-Messages handoff) or a fail-closed 503,
    // and all come before the paid gate, the limiters and Twilio.
    const compliance = await complianceGate(getFirestore(), decoded, {
      to,
      body,
      knockId: recip.knockAsked ? (recip.knockId || '(invalid)') : null,
      knock: recip.knock,
      recipient: recipientRec,
      live: !queued,
      lead: recip.lead,
      leadId: recip.leadId,
      kind: ConsentDeclined.kindForSource(req.body && req.body.source),
      consentOverrideReason: req.body && req.body.consentOverrideReason,
      // A rep's own text may go from their company's own number (2026-12-12).
      perCompanySender: true,
    });
    if (compliance.respond) {
      // A declined-consent refusal leaves a visible 'failed' row with its
      // reason code on the customer's Comm Log: never a silent drop, never
      // 'sent'. ('failed' is what the outbox activity check already ignores.)
      if (compliance.consentRefusal && (compliance.consentRefusal.code === ConsentDeclined.CODES.DECLINED
        || compliance.consentRefusal.code === ConsentDeclined.CODES.NO_CONSENT)
        && !(await recentRefusalRow(getFirestore(), to, TextingGate.tenantKeyOf(decoded)))) {
        await logSMSToFirestore(getFirestore(), to, body, decoded.uid, recip.leadId, 'failed', null,
          TextingGate.tenantKeyOf(decoded), {
            failureReason: ConsentDeclined.CODES.DECLINED, refused: true,
            source: ConsentDeclined.cleanSource(req.body && req.body.source) || null,
          });
      }
      res.status(compliance.respond.status).json(compliance.respond.body);
      return;
    }
    // A door-knock text may have gained the company + STOP footer.
    const outBody = compliance.body;

    // Whose sender? NBD's own (no sender object), or the caller's company's
    // own subaccount and number. Checked again here, before any limiter or
    // claim: the sender must be the caller's company's, and never NBD's number.
    const ownSender = compliance.status && compliance.status.sender ? compliance.status.sender : null;
    let isvParent = null;
    if (ownSender) {
      const callerKey = TextingGate.tenantKeyOf(decoded);
      const nbdFrom = TenantSender.e164(secretValue(TWILIO_PHONE_NUMBER) || '');
      if (ownSender.companyId !== callerKey || callerKey === TextingGate.NBD_OWNER_UID
        || !TenantSender.senderShapeOk(ownSender, nbdFrom)) {
        logger.error('sender_tenant_mismatch', { companyId: callerKey });
        res.status(403).json(TextingGate.refusalBody({ reason: 'sender_tenant_mismatch' }));
        return;
      }
      const sid = secretValue(TWILIO_ISV_ACCOUNT_SID);
      const tok = secretValue(TWILIO_ISV_AUTH_TOKEN);
      if (!sid || !tok) {
        logger.error('isv_parent_secrets_missing', { companyId: callerKey });
        res.status(403).json(TextingGate.refusalBody({ reason: 'sender_not_active' }));
        return;
      }
      isvParent = { sid, tok };
    }

    // Per-IP cap: 30 SMS/hour from a single IP. After the opt-out check (it
    // used to run first) because its 429 is handed off like the others.
    // Unauthenticated callers are already turned away by verifyAuth above.
    if (!(await httpRateLimit(req, res, 'sendSMS:ip', 30, 3_600_000))) return;

    // C-02: paid-subscription + email-verify gate. Rejected callers
    // NEVER reach the per-uid rate-limit increment below, so a
    // failed gate doesn't burn their budget.
    const subGate = await requirePaidSubscription(getFirestore(), decoded);
    if (!subGate.ok) {
      res.status(subGate.status).json({ error: subGate.error });
      return;
    }

    // Per-uid cap: 100 SMS/day.
    try {
      await enforceRateLimit('sendSMS:uid', decoded.uid, 100, 86_400_000);
    } catch (e) {
      if (e.rateLimited) { res.status(429).json({ error: 'Daily SMS limit exceeded' }); return; }
      throw e;
    }

    // C4: per-recipient cap — even if a rep has budget remaining,
    // no single phone number should receive >5 SMS/day from this
    // app across ALL reps. Anti-harassment + TCPA defense.
    // Canonical last-10 key. The old plain digit-strip split this bucket in
    // two — a rep-typed '(859) 555-0134' and the AI path's E.164 fallback
    // counted separately, so the same person could receive 10/day against a
    // stated cap of 5.
    const toDigits = OptOut.optOutKey(to);
    try {
      await enforceRateLimit('sendSMS:to', toDigits, 5, 86_400_000);
    } catch (e) {
      if (e.rateLimited) {
        // code: the browser refuses THIS 429 instead of handing the 6th text
        // to the rep's Messages app (review R2-3-4, nbd-comms.js).
        res.status(429).json({
          error: 'This recipient has received the maximum SMS for today. Try tomorrow or contact them directly.',
          code: 'recipient_daily_cap',
        });
        return;
      }
      throw e;
    }

    // Per-tenant cap on NEW numbers (security batch 2026-10-03). One Twilio
    // number serves every tenant and this endpoint accepts any `to`, so
    // texting numbers the tenant has never texted is how a tenant would fish
    // for another tenant's customers (incomingSMS now keeps replies with the
    // established thread — this bounds the attempts). A number this tenant
    // already has an sms_log row for is never counted. A failed lookup counts
    // the number as new: the cap is the conservative side.
    const tenantKey = decoded.companyId || decoded.uid;
    let newNumber = true;
    try {
      newNumber = await isNewNumberForTenant(getFirestore(), decoded, toDigits);
    } catch (e) {
      logger.warn('sendSMS new-number lookup failed — counting as new', { err: e && e.message });
    }
    if (newNumber) {
      try {
        await enforceRateLimit('sendSMS:newTo', tenantKey, NEW_NUMBERS_PER_TENANT_PER_DAY, 86_400_000);
      } catch (e) {
        if (e.rateLimited) {
          res.status(429).json({
            error: 'Daily limit for texting new numbers reached. Texts to customers you have already texted still go through.',
            code: 'new_number_limit',
          });
          return;
        }
        throw e;
      }
    }

    if (!outBody || outBody.trim().length === 0) {
      res.status(400).json({ error: 'Body cannot be empty' });
      return;
    }

    if (outBody.length > 1600) {
      res.status(400).json({ error: 'Message too long (max 1600 characters)' });
      return;
    }

    const db = getFirestore();
    const companyId = decoded.companyId || null;

    // Idempotency, write side: claim this clientMsgId in a transaction
    // immediately before Twilio, after every hold and gate has passed.
    //   queued: required (validated by queuedSendGate). Two concurrent replays
    //           of the same text (two tabs, a retry racing a slow first
    //           attempt) cannot both get past this.
    //   live:   optional. nbd-comms.js mints the id BEFORE the attempt and,
    //           when the attempt dies at the client with status 0 (network
    //           drop, the 25s abort), the outbox stores the text under that
    //           SAME id. If this request had already reached here, its claim
    //           makes the replay answer "in_flight" / "duplicate" — without
    //           it, the replay's activity check ran before this send's
    //           sms_log row existed and the homeowner got the text twice.
    //           No id (older clients, other callers): no claim, the
    //           pre-outbox path exactly.
    // A claim is released below only when Twilio DEFINITELY did not take the
    // text, marked 'unknown' when that cannot be known, and 'sent' when it did.
    let claimCtx = queuedCtx;
    if (!claimCtx) {
      const liveId = req.body && req.body.clientMsgId;
      if (typeof liveId === 'string' && Outbox.CLIENT_MSG_ID_RE.test(liveId)) {
        claimCtx = {
          claimRef: db.collection('sms_client_ids').doc(Outbox.claimDocId(decoded.uid, liveId)),
          clientMsgId: liveId, queuedAt: null, toDigits, uid: decoded.uid, live: true,
        };
      }
    }
    let outboxLog = null;
    if (claimCtx) {
      let claim;
      try {
        claim = await db.runTransaction(async (tx) => {
          const snap = await tx.get(claimCtx.claimRef);
          if (snap.exists) return { existing: snap.data() || {} };
          const doc = {
            uid: claimCtx.uid,
            clientMsgId: claimCtx.clientMsgId,
            toDigits: claimCtx.toDigits,
            queuedAt: claimCtx.queuedAt,
            status: 'claimed',
            claimedAt: FieldValue.serverTimestamp(),
            // TTL (firestore.indexes.json): the claim outlives every replay
            // that could still carry this id, then goes.
            expireAt: Outbox.claimExpireAt(Outbox.nowMs()),
          };
          if (claimCtx.live) doc.live = true;
          tx.create(claimCtx.claimRef, doc);
          return { claimed: true };
        });
      } catch (e) {
        // ALREADY_EXISTS at commit: a concurrent replay of this same text won
        // the create between our read and our write. It is in flight — the
        // same answer as finding its claim.
        const lostRace = !!e && (e.code === 6 || e.code === 'already-exists' || /ALREADY_EXISTS/.test(String(e.message || '')));
        if (lostRace) {
          const r = heldResponse('in_flight');
          res.status(r.status).json(r.body);
          return;
        }
        logger.error('outbox_check_error', { stage: 'claim', live: !!claimCtx.live, err: e && e.message, code: e && e.code });
        if (claimCtx.live) {
          res.status(503).json({ error: LIVE_CLAIM_UNVERIFIED_MSG, code: 'outbox_unverified' });
          return;
        }
        const r = unverifiedResponse();
        res.status(r.status).json(r.body);
        return;
      }
      if (!claim || claim.existing) {
        const r = claimVerdict(claim && claim.existing);
        res.status(r.status).json(r.body);
        return;
      }
      outboxLog = claimCtx.live
        ? { clientMsgId: claimCtx.clientMsgId }
        : { queued: true, queuedAt: claimCtx.queuedAt, clientMsgId: claimCtx.clientMsgId };
    }
    // Best-effort: a claim that cannot be released surfaces to the rep as an
    // 'in_flight' hold on the next attempt, never as a second send.
    const releaseClaim = async () => {
      if (!claimCtx) return;
      try { await claimCtx.claimRef.delete(); }
      catch (e) { logger.error('outbox_claim_release_failed', { err: e && e.message }); }
    };
    // Twilio may or may not have the text: keep the claim, say so. A retry of
    // this id then holds as 'in_flight' (claimVerdict) — the rep checks the
    // thread instead of the app guessing and texting the homeowner twice.
    const markClaimUnknown = async () => {
      if (!claimCtx) return;
      try {
        await claimCtx.claimRef.set({ status: 'unknown', failedAt: FieldValue.serverTimestamp() }, { merge: true });
      } catch (e) { logger.error('outbox_claim_mark_unknown_failed', { err: e && e.message }); }
    };

    let message;
    // Set immediately before messages.create: an error thrown earlier (client
    // construction, a secret read, a bad number) never reached Twilio.
    let twilioAttempted = false;
    try {
      // Initialize Twilio client (guarded: kill switch + canary at the send).
      // A rep's own text: exempt from the automations' send window; this
      // handler keeps its own TCPA hours.
      // NBD: NBD's account and number, exactly as before. Another company:
      // the ISV parent's credentials acting on that company's subaccount
      // (accountSid), from that company's Messaging Service and number.
      const client = MessagingControls.guardTwilio(db, ownSender
        ? _twilio()(isvParent.sid, isvParent.tok, { accountSid: ownSender.subaccountSid })
        : _twilio()(
          TWILIO_ACCOUNT_SID.value(),
          TWILIO_AUTH_TOKEN.value()
        ), { sendWindow: 'exempt:manual' });

      const formattedTo = formatPhoneNumber(to);
      const fromPhone = ownSender ? ownSender.fromE164 : TWILIO_PHONE_NUMBER.value();

      if (!formattedTo) {
        await releaseClaim();
        res.status(400).json({ error: 'Could not format phone number' });
        return;
      }

      // Send SMS
      twilioAttempted = true;
      message = await client.messages.create(ownSender ? {
        body: outBody,
        from: fromPhone,
        messagingServiceSid: ownSender.messagingServiceSid,
        to: formattedTo
      } : {
        body: outBody,
        from: fromPhone,
        to: formattedTo
      });
    } catch (e) {
      logger.error('sendSMS error', { err: e && e.message, code: e && e.code, status: e && e.status });

      // Did the text DEFINITELY not go? Only a Twilio 4xx answer (or an error
      // before the request left) says so. ECONNRESET, a socket timeout, a
      // Twilio 5xx — Twilio may have accepted the text before the connection
      // broke, and releasing the claim then let the rep's retry send it again.
      const definite = !twilioAttempted || Outbox.isDefiniteProviderRejection(e);
      if (definite) await releaseClaim();   // free the id so a retry can send
      else await markClaimUnknown();        // a retry of this id holds instead

      // Log failure. An unknown outcome is marked as such: the competing-
      // activity check (sms-outbox-guard.js) must not treat a text the
      // homeowner may well have as "nothing reached them".
      const failExtra = definite ? outboxLog : Object.assign({}, outboxLog || {}, { deliveryUnknown: true });
      await logSMSToFirestore(db, to, outBody, decoded.uid, leadId || null, 'failed', null, companyId, failExtra);

      // The owner paused customer messaging between the early check and the
      // send: refuse as the texting switch does (403), NOT a 502 that would
      // hand the text to the rep's own Messages app.
      if (e && e.messagingPaused) {
        res.status(403).json(TextingGate.refusalBody({ reason: 'messaging_paused' }));
        return;
      }
      if (isTwilioUnsubscribed(e)) {
        await recordCarrierOptOut(db, to, 'sendSMS');
        res.status(403).json({
          error: 'This recipient has opted out of SMS (replied STOP). Contact them by phone or email.',
          code: 'opted_out',
        });
        return;
      }
      // A QUEUED text whose outcome is unknown is not a provider error the rep
      // may retry or hand to Messages: it may already be on their phone.
      if (queuedCtx && !definite) {
        const r = heldResponse('in_flight');
        res.status(r.status).json(r.body);
        return;
      }
      // The opt-out check passed, so this is the one 5xx the client may hand
      // off to device Messages (Twilio trial / A2P / outage). Live sends keep
      // this answer whatever the cause — the #1667 contract.
      res.status(502).json({ error: 'Failed to send SMS', code: 'provider_error' });
      return;
    }

    if (claimCtx) {
      try {
        await claimCtx.claimRef.set({
          status: 'sent',
          twilioSid: message.sid || null,
          sentAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } catch (e) {
        // The text went out. A claim stuck at 'claimed' makes a retry hold as
        // 'in_flight' rather than send twice, which is the safe failure.
        logger.error('outbox_claim_mark_sent_failed', { err: e && e.message });
      }
    }

    // Log to Firestore
    await logSMSToFirestore(db, to, outBody, decoded.uid, leadId || null, 'sent', message.sid, companyId, outboxLog);

    res.json({
      success: true,
      sid: message.sid
    });
}

/**
 * sendSMS — HTTP function (POST, authenticated)
 * Sends an SMS message to a phone number (live sends; `queued: true` bodies
 * are still honoured here, but the outbox posts to sendQueuedSMS).
 */
exports.sendSMS = onRequest({ ...SEND_SMS_OPTS }, (req, res) => handleSendSMS(req, res, false));

/**
 * sendQueuedSMS — HTTP function (POST, authenticated)
 * The offline outbox's endpoint (docs/pro/js/nbd-comms.js sendQueued /
 * peekQueued): every request is a queued send (the full queued gate in
 * sms-outbox-guard.js) or a peek. Same handler as sendSMS.
 *
 * Why a separate endpoint and not just `queued: true` on sendSMS: Hosting
 * deploys before Functions (.github/workflows/firebase-deploy.yml), a
 * functions deploy can fail while Hosting stays live, and a hosting-only
 * deploy or a functions rollback puts new pages in front of an old fleet.
 * An old sendSMS ignores `queued` and would send every replay as a live text
 * — no quiet hours, no staleness, no activity check, no idempotency claim.
 * An old fleet has no sendQueuedSMS at all: the request fails (404 / CORS)
 * and the outbox keeps the text queued until the new function is live.
 */
exports.sendQueuedSMS = onRequest({ ...SEND_SMS_OPTS }, (req, res) => handleSendSMS(req, res, true));

/**
 * sendD2DSMS — HTTP function (POST, authenticated)
 * Sends a D2D-specific SMS using predefined templates
 */
exports.sendD2DSMS = onRequest(
  {
    cors: CORS_ORIGINS,
    secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER],
    maxInstances: 20,
    concurrency: 40,
    timeoutSeconds: 30,
    memory: '256MiB'
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    if (!(await httpRateLimit(req, res, 'sendD2DSMS:ip', 60, 3_600_000))) return;

    // Verify Firebase auth
    const decoded = await verifyAuth(req);
    if (!decoded) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    // 2026-09-25 (decision B): a viewer is read-only — the owner branch of
    // the knock check below would otherwise let a viewer text the homeowner.
    const viewOnly = viewOnlyRefusal(decoded);
    if (viewOnly) {
      res.status(viewOnly.status).json(viewOnly.body);
      return;
    }

    // C-02: paid-subscription + email-verify gate (see sendSMS).
    const subGate = await requirePaidSubscription(getFirestore(), decoded);
    if (!subGate.ok) {
      res.status(subGate.status).json({ error: subGate.error });
      return;
    }

    try {
      await enforceRateLimit('sendD2DSMS:uid', decoded.uid, 200, 86_400_000);
    } catch (e) {
      if (e.rateLimited) { res.status(429).json({ error: 'Daily SMS limit exceeded' }); return; }
      throw e;
    }

    const { knockId, templateKey } = req.body;

    if (!knockId || !templateKey) {
      res.status(400).json({ error: 'knockId and templateKey required' });
      return;
    }

    if (!D2D_SMS_TEMPLATES[templateKey]) {
      res.status(400).json({
        error: 'Invalid template key',
        validKeys: Object.keys(D2D_SMS_TEMPLATES)
      });
      return;
    }

    try {
      const db = getFirestore();

      // C-01: collection is `knocks` (matches firestore.rules:282,
      // functions/index.js:2217,2448, seed-demo.js:487, and every
      // client writer in docs/pro/js/). Previous code hit a legacy
      // non-existent collection name so every call 404'd — rename
      // fixes the correctness bug AND lands the IDOR fix.
      const knockSnap = await db.doc(`knocks/${knockId}`).get();
      // firebase-admin v12 DocumentSnapshot.exists is a property,
      // not a method — the previous `.exists()` call threw
      // TypeError and fell through to the 500 catch branch.
      if (!knockSnap.exists) {
        res.status(404).json({ error: 'Knock not found' });
        return;
      }

      const knock = knockSnap.data();

      // C-01: ownership check. Without this, any authenticated
      // user could trigger an SMS from the platform Twilio number
      // to any knock's homeowner by guessing/leaking the knockId
      // (the admin SDK lookup bypasses the Firestore rule at
      // firestore.rules:282-288). Mirror the rule's authorization
      // matrix: owner, platform admin, or a manager/company_admin
      // in the same tenant.
      const callerRole = decoded.role || '';
      const callerCompanyId = decoded.companyId || null;
      const isPlatformAdmin = callerRole === 'admin';
      const isOwnKnock = knock.userId === decoded.uid;
      const isManagerInSameCompany =
        ['manager', 'company_admin'].includes(callerRole)
        && callerCompanyId
        && knock.companyId
        && knock.companyId === callerCompanyId;
      if (!isPlatformAdmin && !isOwnKnock && !isManagerInSameCompany) {
        logger.warn('sendD2DSMS IDOR attempt', {
          caller: decoded.uid,
          knockId,
          knockOwner: knock.userId,
        });
        res.status(403).json({ error: 'Not your knock' });
        return;
      }

      const phoneNumber = knock.phone || knock.phoneNumber;

      if (!phoneNumber || !isValidPhoneNumber(phoneNumber)) {
        res.status(400).json({ error: 'Knock has invalid phone number' });
        return;
      }

      // F3: TCPA — check opt-out list before sending, as early as the
      // recipient is known (the knock has to be read and authorised first,
      // so unlike sendSMS the paid gate and per-uid cap stay ahead of it —
      // nothing in docs/ calls this endpoint, so no client hands those off).
      // Ahead of the per-recipient cap so an attempt to an opted-out number
      // neither burns that bucket nor comes back as a 429. Fails CLOSED with
      // a 503 on a read error or a read that outlives the bound, same as
      // sendSMS.
      // Both the caller's and the knock's tenant lists (they differ only for a
      // platform admin acting on another tenant's knock).
      const optOut = await OptOut.isOptedOut(getFirestore(), phoneNumber, {
        companyId: [TextingGate.tenantKeyOf(decoded), TextingGate.tenantKeyOfRecord(knock)].filter(Boolean),
        timeoutMs: OptOut.READ_TIMEOUT_MS,
      }).catch(optOutCheckFailed('sendD2DSMS'));
      if (optOut && optOut.optedOut) {
        if (optOut.viaLegacyKey) {
          logger.info('optout.legacy_key_hit', { fn: 'sendD2DSMS', key: optOut.key });
        }
        res.status(403).json(optedOutBody(optOut, 'This number has opted out of SMS (replied STOP).'));
        return;
      }
      if (!optOut) {
        res.status(503).json({ error: OPTOUT_UNVERIFIED_MSG, code: 'optout_unverified' });
        return;
      }

      // 2026-10-05: master switch, consent on file, texting hours — the same
      // three checks sendSMS makes for a door-knock text (complianceGate).
      const gate = await complianceGate(db, decoded, {
        to: phoneNumber, body: '', knockId, knock, recipient: knock, live: true,
      });
      if (gate.respond) {
        res.status(gate.respond.status).json(gate.respond.body);
        return;
      }

      // C4: per-recipient cap — 5/day across all reps.
      // Same canonical key as sendSMS so a knock and a CRM text share one
      // per-recipient bucket instead of two.
      const toDigits = OptOut.optOutKey(phoneNumber);
      try {
        await enforceRateLimit('sendSMS:to', toDigits, 5, 86_400_000);
      } catch (e) {
        if (e.rateLimited) {
          res.status(429).json({
            code: 'recipient_daily_cap',
            error: 'This recipient has received the max SMS for today.'
          });
          return;
        }
        throw e;
      }

      // Multi-tenant branding: sendD2DSMS is reachable by ANY tenant (the auth
      // gate is owner / platform-admin / manager-in-same-company, keyed off
      // knock.companyId), but the D2D templates hardcode NBD's brand
      // ('NBD Home Solutions' / 'NBD'). A non-NBD rep must not text a homeowner
      // under NBD's name. Resolve the tenant's legal name once (best-effort) and
      // swap the NBD brand tokens for it. NBD (companyProfile absent, or its
      // brand.legalName is NBD's own) leaves tenantName '' → NO swap → the
      // template renders byte-identical to before.
      let tenantName = '';
      const tenantKey = knock.companyId || knock.userId;
      if (tenantKey) {
        try {
          const cpSnap = await db.doc(`companyProfile/${tenantKey}`).get();
          if (cpSnap.exists) {
            const legal = ((cpSnap.data() || {}).brand || {}).legalName || '';
            if (legal && legal !== 'No Big Deal Home Solutions') tenantName = legal;
          }
        } catch (e) {
          logger.warn('sendD2DSMS tenant resolve failed', { knockId, err: e.message });
        }
      }

      // Get template
      const template = D2D_SMS_TEMPLATES[templateKey];

      // Populate template variables
      let body = template.body;
      const variables = {
        name: knock.firstName || knock.name || 'there',
        rep: knock.repName || 'Joe',
        appointmentDate: knock.appointmentDate || '[TBD]',
        appointmentTime: knock.appointmentTime || '[TBD]'
      };

      Object.keys(variables).forEach(key => {
        body = body.replace(new RegExp(`\\{${key}\\}`, 'g'), variables[key]);
      });

      // Non-NBD tenant: replace NBD's brand mentions with the tenant's name.
      // Longest token first so 'No Big Deal Home Solutions' (the templates'
      // name since 2026-10-15) and the older 'NBD Home Solutions' don't
      // half-match the '\bNBD\b' rule. NBD tenants skip this entirely
      // (tenantName '').
      if (tenantName) {
        // "Free Roof Check" is NBD's name for the visit (Joe, 2026-12-29).
        body = body.replace('your Free Roof Check on', 'our upcoming roof inspection on').replace('a Free Roof Check', 'free inspections').replace('Free Roof Check, no pressure', 'Free inspection — no pressure');
        body = body.replace(/No Big Deal Home Solutions/g, tenantName).replace(/NBD Home Solutions/g, tenantName).replace(/\bNBD\b/g, tenantName);
      }

      // Company + "Reply STOP to opt out." (the company the gate resolved).
      body = MessagingControls.plainSms(withKnockFooter(body, gate.company));

      if (body.length > 1600) {
        res.status(400).json({ error: 'Generated message too long' });
        return;
      }

      const formattedTo = formatPhoneNumber(phoneNumber);
      if (!formattedTo) {
        res.status(400).json({ error: 'Could not format phone number' });
        return;
      }

      // Send SMS. Only the provider call is scoped here: a Twilio failure
      // gets the same codes as sendSMS; anything else still reaches the
      // outer 500.
      let message;
      try {
        // A rep's door-knock text: exempt from the automations' send window.
        const client = MessagingControls.guardTwilio(db, _twilio()(
          TWILIO_ACCOUNT_SID.value(),
          TWILIO_AUTH_TOKEN.value()
        ), { sendWindow: 'exempt:manual' });
        message = await client.messages.create({
          body,
          from: TWILIO_PHONE_NUMBER.value(),
          to: formattedTo
        });
      } catch (e) {
        logger.error('sendD2DSMS error', { err: e && e.message, code: e && e.code });
        if (e && e.messagingPaused) {
          res.status(403).json(TextingGate.refusalBody({ reason: 'messaging_paused' }));
          return;
        }
        if (isTwilioUnsubscribed(e)) {
          await recordCarrierOptOut(db, phoneNumber, 'sendD2DSMS');
          res.status(403).json({
            error: 'This number has opted out of SMS (replied STOP).',
            code: 'opted_out',
          });
          return;
        }
        res.status(502).json({ error: 'Failed to send D2D SMS', code: 'provider_error' });
        return;
      }

      // Update knock with lastSmsSent
      await db.doc(`knocks/${knockId}`).update({
        lastSmsSent: FieldValue.serverTimestamp()
      });

      // Log to Firestore. companyId: the offline outbox's activity check reads
      // sms_log per tenant (sms-outbox-guard.js activityScope), so a D2D text
      // must carry its sender's company to count as a competitor there.
      // leadId is the lead the knock was converted into (convertToLead /
      // _saveLead stamp knock.leadId), or null when it hasn't been — never the
      // knock id, which matched no lead's Communication Log (R5-8-4,
      // 2026-10-06). The knock id rides in its own field.
      const linkedLeadId = typeof knock.leadId === 'string' && knock.leadId ? knock.leadId : null;
      await logSMSToFirestore(db, phoneNumber, body, decoded.uid, linkedLeadId, 'sent', message.sid, decoded.companyId || null, { knockId });

      res.json({
        success: true,
        sid: message.sid
      });

    } catch (e) {
      logger.error('sendD2DSMS error', { err: e.message });
      res.status(500).json({
        error: 'Failed to send D2D SMS'
      });
    }
  }
);

/**
 * incomingSMS — HTTP function (POST, no auth)
 * Webhook for Twilio incoming SMS messages
 * Verifies Twilio signature instead of Firebase auth
 */
// WHO answers STOP / HELP / START? Twilio's Messaging Service can answer them
// itself (Advanced Opt-Out) AND this webhook's TwiML would too: two replies.
// Which one the live number uses is a Twilio console setting that is NOT in
// the repo, so it is a CONFIG CONSTANT, not a guess: STOP_HELP_REPLIES_FROM =
//   'app'    (default, today's behaviour): this webhook replies; Twilio's
//            Advanced Opt-Out must be OFF for the number's Messaging Service.
//   'twilio' Twilio replies; this webhook still RECORDS the opt-out (the
//            register is authoritative either way) but answers with an empty
//            <Response/>.
// JO TO VERIFY IN TWILIO: Messaging > Services > (the service) > Opt-Out
// Management, and the number's inbound webhook URL. If Advanced Opt-Out is on,
// set STOP_HELP_REPLIES_FROM=twilio. Documented in
// documentation/audit/MESSAGING-HARDENING-2026-10-19.md.
const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
function stopHelpReplyOwner() { return process.env.STOP_HELP_REPLIES_FROM === 'twilio' ? 'twilio' : 'app'; }
function keywordResponse(text) {
  return stopHelpReplyOwner() === 'twilio' ? EMPTY_TWIML : KeywordReplies.twiml(text);
}

exports.incomingSMS = onRequest(
  {
    cors: false, // Webhooks don't use CORS
    // ANTHROPIC_API_KEY is for T-1 AI-texting draft generation; if the
    // secret isn't set the generateAIDraft() call no-ops cleanly per
    // its own contract, so listing it here is safe even before the
    // secret is configured in Firebase.
    secrets: [TWILIO_AUTH_TOKEN, AI_ANTHROPIC_KEY, TWILIO_PHONE_NUMBER],
    maxInstances: 10,
    timeoutSeconds: 30,
    memory: '256MiB'
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    try {
      // Verify Twilio signature using the ACTUAL validator. The previous code
      // called `twilio.webhook(...)` which is an Express middleware FACTORY —
      // it returns a function, not a boolean, so the `if (!isValid)` branch
      // was never taken and the signature check was effectively off.
      const twilioSignature = req.headers['x-twilio-signature'] || '';
      // R4-7-4 (2026-10-06): secretValue(), not bare .value(). With the
      // deploy's '__unset__' stub a bare read "validates" a signature forged
      // with that string (a forged START would clear an opt-out). Refuse like
      // twilio-line.js and the Stripe webhooks do.
      const authToken = secretValue(TWILIO_AUTH_TOKEN);
      if (!authToken) {
        logger.error('incomingSMS: TWILIO_AUTH_TOKEN missing or stub — refusing');
        res.status(503).json({ error: 'not configured' });
        return;
      }
      const url = `https://${req.get('host')}${req.originalUrl}`;

      // Twilio signs the sorted set of POSTed form fields as an object.
      const params = (req.body && typeof req.body === 'object') ? req.body : {};

      const isValid = _twilio().validateRequest(authToken, twilioSignature, url, params);
      if (!isValid) {
        logger.warn('incomingSMS signature verification failed', {
          host: req.get('host'),
          ip: clientIp(req),
        });
        res.status(403).json({ error: 'Webhook signature verification failed' });
        return;
      }

      // Extract + sanitize fields.
      const fromPhone    = escForStore(req.body.From);
      const messageBody  = escForStore(req.body.Body);
      const messageSid   = escForStore(req.body.MessageSid);

      if (!fromPhone || !messageBody) {
        res.status(400).json({ error: 'Missing From or Body' });
        return;
      }

      const db = getFirestore();

      // F3: TCPA compliance. Any of the opt-out keywords
      // (per CTIA Short Code Monitoring Handbook § 5.2) must be
      // honored on the same day. We add the phone to
      // sms_opt_outs/{digits} and respond with TwiML confirming
      // the opt-out. Every send path checks this register (sms-optout.js
      // isOptedOut) before sending.
      //
      // 2026-10-05: the decision is StopIntent.classifyInbound — punctuation
      // stripped ("Stop." is STOP), REVOKE / OPTOUT added, and plain-English
      // revocations ("stop texting me", "don't text me", "remove me") count
      // (FCC 2025: revocation by any reasonable means). An opt-out returns
      // here, BEFORE the lead match and the AI draft step: no draft reply is
      // ever written to someone who just said stop.
      //
      // START keywords are CTIA-standard resume words ONLY. 'YES' used to be
      // one, but a customer replying "YES" to a rep's question would
      // short-circuit the whole inbound pipeline — auto-send a "Welcome back"
      // reply with NO rep approval and never create the AI draft / reach the
      // rep. (TCPA resume ≠ "yes".)
      const intent = StopIntent.classifyInbound(messageBody);
      // Canonical last-10 key — NOT a plain digit strip. Twilio delivers
      // E.164, so the old strip kept the leading country-code 1 and wrote a
      // key no sender ever looked up. See functions/sms-optout.js.
      const phoneDigits = OptOut.optOutKey(fromPhone);
      if (phoneDigits && intent.intent === 'stop') {
        await OptOut.recordOptOut(db, fromPhone, {
          optedOutAt: FieldValue.serverTimestamp(),
          keyword: intent.keyword,
          match: intent.match,
          twilioSid: messageSid
        });
        // Copy the STOP onto the Do Not Text list of every company that holds
        // this number, so each can see it (the register above is what
        // enforces it). Best-effort and bounded: a failure here never undoes
        // the opt-out or delays the confirmation.
        await copyStopToTenantLists(db, fromPhone);
        // S3: a STOP to a recent review text counts toward that company's carrier health
        // (review-ask-health.js; dark = nothing written; never throws, never delays the confirmation much).
        await require('./review-ask-health').noteStop(db, {
          from: fromPhone, messageSid: req.body.MessageSid,
          toNbdLine: OptOut.optOutKey(req.body.To) !== '' && OptOut.optOutKey(req.body.To) === OptOut.optOutKey(secretValue(TWILIO_PHONE_NUMBER) || ''),
        });
        // TwiML reply confirming opt-out. Twilio sends this back. It names
        // the BUSINESS the homeowner texted (sms-keyword-replies.js), never
        // the CRM product. Resolved AFTER the opt-out is recorded: a lookup
        // failure falls back to NBD's name and never undoes the STOP.
        const stopBrand = await KeywordReplies.resolveBrand(db, req.body.To, secretValue(TWILIO_PHONE_NUMBER) || '', logger);
        res.set('Content-Type', 'text/xml');
        res.status(200).send(keywordResponse(KeywordReplies.stopReply(stopBrand)));
        return;
      }
      if (phoneDigits && intent.intent === 'help') {
        const helpBrand = await KeywordReplies.resolveBrand(db, req.body.To, secretValue(TWILIO_PHONE_NUMBER) || '', logger);
        res.set('Content-Type', 'text/xml');
        res.status(200).send(keywordResponse(KeywordReplies.helpReply(helpBrand)));
        return;
      }
      if (phoneDigits && intent.intent === 'start') {
        // Resume — delete the opt-out record so the phone is live again.
        // Clears BOTH the canonical and the legacy key: leaving a
        // pre-migration record behind would keep the lookup's legacy branch
        // suppressing someone who explicitly asked to resume.
        // R6-3-5 (2026-10-07): ONLY what this number was told — its register
        // record and the stop_reply copies of its STOPs (plus NBD's own
        // owner-phone STOP: the number is NBD's). Another company's "They
        // replied STOP" (told to that owner's own phone) stays, and so does a
        // company's MANUAL entry. Anything it can't attribute is kept and
        // flagged, never guessed at.
        try {
          const lifted = await OptOut.liftStopOnLine(db, fromPhone, {
            line: 'incomingSMS',
            lineCompanyId: TextingGate.NBD_OWNER_UID,
            serverTimestamp: () => FieldValue.serverTimestamp(),
          });
          if (lifted.kept.length) {
            logger.warn('optout.start_kept_other_stops', { fn: 'incomingSMS', kept: lifted.kept.length });
          }
        } catch (e) {
          logger.error('optout_start_clear_failed', { fn: 'incomingSMS', err: e && e.message });
        }
        const startBrand = await KeywordReplies.resolveBrand(db, req.body.To, secretValue(TWILIO_PHONE_NUMBER) || '', logger);
        res.set('Content-Type', 'text/xml');
        res.status(200).send(keywordResponse(KeywordReplies.startReply(startBrand)));
        return;
      }

      // 2026-10-07 (R6-3-1): a STOP word the classifier can't read safely
      // ("thanks but stop", "I want to cancel"). Not an opt-out — nothing is
      // recorded — but no AI reply is drafted for it, and the rep gets a
      // high-priority "may be asking to stop" bell plus a flagged note, so a
      // person decides before anyone texts this number again.
      const possibleStop = intent.intent === 'possible_stop';

      // Idempotency: Twilio retries the webhook on any non-2xx / timeout, which
      // would otherwise create DUPLICATE inbound notes + AI drafts + push
      // notifications. Claim the MessageSid once (mirrors the Stripe webhook's
      // eventRef.create dedup); a retry hits the existing doc and no-ops.
      if (messageSid) {
        try {
          await db.doc('sms_inbound_seen/' + messageSid)
            .create({ from: fromPhone, at: FieldValue.serverTimestamp() });
        } catch (e) {
          logger.info('[incomingSMS] duplicate webhook ignored', { messageSid });
          res.set('Content-Type', 'text/xml');
          res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
          return;
        }
      }

      // Storm Alert double opt-in (2026-10-19). A bare YES from a number we texted a confirmation to
      // confirms that subscriber - AFTER the MessageSid claim above (a Twilio redelivery cannot confirm
      // twice) and as a SIDE EFFECT only: the message is still filed as the customer's reply (note, AI
      // draft, rep bell) below, because a real customer's "Yes" to a rep must never be swallowed.
      let stormConfirmed = 0;
      let stormThanks = false;   // the one-line thank-you is a customer text: only when texting is not paused
      if (phoneDigits && StormConfirm.isYes(messageBody)) {
        try {
          stormConfirmed = await StormConfirm.confirmFromReply(db, formatPhoneNumber(fromPhone) || fromPhone,
            { serverTimestamp: () => FieldValue.serverTimestamp(), nowMs: Outbox.nowMs() });
        } catch (e) {
          logger.error('storm_confirm_reply_failed', { err: e && e.message });
        }
        if (stormConfirmed > 0) {
          try { stormThanks = (await TextingGate.textingStatus(db, TextingGate.NBD_OWNER_UID)).allowed === true; } catch (_) { stormThanks = false; }
        }
      }

      // Match phone number to a lead in Firestore.
      //
      // Twilio delivers the sender in E.164 (+15551234567); leads store the
      // phone however the rep typed it ("(555) 123-4567"), so an exact
      // `phone == fromPhone` match almost never hit — most inbound texts
      // never tied to a lead (no inbound note, no AI draft, rep never saw
      // it). We now match on the normalized `phoneDigits` key (last-10 US
      // digits) that every lead-write path stamps. Admin SDK + single-field
      // equality → auto single-field index (no composite needed).
      //
      // The exact-`phone` fallback covers any lead not yet backfilled with
      // phoneDigits (defense-in-depth until the backfill has fully run).
      const fromDigits = phoneDigits10(fromPhone);
      // Tenant-safe match (audit 2026-08-02 HIGH-5): the old `.limit(1)` +
      // first-doc pick could file a homeowner's reply into ANOTHER company's
      // lead when two tenants both hold this number. Collect ALL candidates
      // (bounded) from both match keys, then let pickLeadForInbound decide —
      // cross-tenant with no fresh outbound signal goes to unmatched_sms
      // triage, never a guess.
      const MATCH_LIMIT = 10;
      const digitsSnap = fromDigits
        ? await db.collection('leads').where('phoneDigits', '==', fromDigits).limit(MATCH_LIMIT).get()
        : { empty: true, docs: [] };
      // Exact-`phone` fallback still covers any lead not yet backfilled with
      // phoneDigits — now merged in unconditionally so an un-backfilled lead
      // in a SECOND tenant can't be invisible to the ambiguity check.
      const phoneSnap = await db
        .collection('leads')
        .where('phone', '==', fromPhone)
        .limit(MATCH_LIMIT)
        .get();
      const docsById = new Map();
      for (const d of [...digitsSnap.docs, ...phoneSnap.docs]) {
        if (!docsById.has(d.id)) docsById.set(d.id, d);
      }
      if (docsById.size >= MATCH_LIMIT) {
        // Last 2 digits only — a full phone number is PII in the log stream.
        logger.warn('[incomingSMS] candidate cap hit — match set may be incomplete', { fromLast2: maskPhoneLast2(fromDigits) });
      }

      const tsMillis = (v) => (v && typeof v.toMillis === 'function') ? v.toMillis()
        : (typeof v === 'number' ? v : null);
      const candidates = [];
      for (const [id, d] of docsById) {
        const data = d.data();
        // Jo, 2026-12-20: an archived card is one no rep sees, so a reply never lands on it (a
        // returning customer has the archived card AND a fresh one on this phone). It stays a
        // candidate on purpose: pickLeadForInbound lets it carry its company's thread in the
        // cross-company decision (the reply-hijack guard) and skips it only as the card to file
        // on. Only archived cards on the phone: the text takes the no-match path (unmatched_sms).
        candidates.push({
          id,
          companyId: data.companyId || null,
          userId: data.userId || null,
          archived: data.archived === true,
          firstOutboundAt: null,
          lastOutboundAt: null,
          // an inbound text used to move lastContactedAt; it now moves lastInboundAt, so route recency reads both
          lastContactedAt: Math.max(tsMillis(data.lastContactedAt) || 0, tsMillis(data.lastInboundAt) || 0) || tsMillis(data.lastContactedAt),
          createdAt: tsMillis(data.createdAt),
        });
      }
      // Outbound-SMS history is only needed to break ties — skip the extra
      // reads for the common single-match case. Uses the existing
      // {leadId, uid, date DESC} composite (firestore.indexes.json); outbound
      // rows are any status other than 'received'. The OLDEST outbound row in
      // the window read stands in for the thread's start (firstOutboundAt):
      // pickLeadForInbound gives a cross-tenant reply to the tenant whose
      // conversation is established, not to whoever texted last (2026-10-03
      // reply-hijack fix). A thread longer than OUTBOUND_SCAN rows reads as
      // starting later than it did — never earlier.
      const OUTBOUND_SCAN = 50;
      if (candidates.length > 1) {
        for (const c of candidates) {
          if (!c.userId) continue;
          try {
            const out = await db.collection('sms_log')
              .where('leadId', '==', c.id)
              .where('uid', '==', c.userId)
              .orderBy('date', 'desc')
              .limit(OUTBOUND_SCAN)
              .get();
            // A REFUSED text (declined consent, C-7) left a 'failed' row but
            // never reached anyone: it must not "establish" a thread here.
            const sentRows = out.docs.map(x => x.data()).filter(x => x && x.status !== 'received' && x.refused !== true);
            const sent = sentRows[0];
            c.lastOutboundAt = sent ? tsMillis(sent.date) : null;
            const oldest = sentRows.length ? sentRows[sentRows.length - 1] : null;
            c.firstOutboundAt = oldest ? tsMillis(oldest.date) : null;
          } catch (e) {
            // Recency is best-effort; a failed lookup just means this lead
            // can't win a cross-tenant tiebreak (fails toward triage).
            logger.warn('[incomingSMS] outbound-recency lookup failed', { leadId: c.id, err: e.message });
          }
        }
      }

      const route = pickLeadForInbound(candidates, { now: Date.now() });
      if (route.ambiguity) {
        logger.warn('[incomingSMS] ambiguous phone match', {
          ambiguity: route.ambiguity,
          decision: route.decision,
          candidateLeadIds: candidates.map(c => c.id),
        });
      }
      // A NEWER tenant was texting a number another tenant already had a
      // conversation with — the reply did not go to it. Flag it for review:
      // this is the shape of a reply-hijack attempt (and of an honest second
      // contractor, which is why it is a flag and not a block).
      if (route.flaggedLeadIds && route.flaggedLeadIds.length) {
        const byId = new Map(candidates.map(c => [c.id, c]));
        logger.warn('[incomingSMS] newer-tenant thread flagged (reply kept with the established tenant)', {
          decision: route.decision,
          routedLeadId: route.leadId || null,
          flagged: route.flaggedLeadIds.map(id => ({
            leadId: id,
            companyId: (byId.get(id) || {}).companyId || null,
          })),
        });
      }

      let leadId = null;
      let lead = null;
      if (route.decision === 'route') {
        leadId = route.leadId;
        lead = docsById.get(leadId).data();

        // Create a note on the lead with the incoming SMS. Capture the
        // ref so T-1 can link the generated draft back to the source
        // incoming note via `incomingMsgId` (lets the rep UI later show
        // "draft for: <quoted incoming message>").
        const incomingNote = {
          type: 'sms',
          direction: 'incoming',
          from: fromPhone,
          body: messageBody,
          twilioSid: messageSid,
          createdAt: FieldValue.serverTimestamp()
        };
        if (possibleStop) {
          incomingNote.possibleStop = true;
          incomingNote.possibleStopKeyword = intent.keyword;
        }
        const incomingNoteRef = await db.collection('leads').doc(leadId).collection('notes').add(incomingNote);

        // Stamp the CUSTOMER's message (lastInboundAt), never lastContactedAt: that is Jo's own touch,
        // and a reply must not make the lead look contacted (inbound-stamp.js, Follow-up board).
        const inboundPatch = inboundLeadPatch({ via: 'sms', possibleStop }, FieldValue);
        if (inboundPatch) await db.doc(`leads/${leadId}`).update(inboundPatch);

        // T-1 step 2: generate an AI-suggested reply draft. Best-effort:
        // generateAIDraft() handles its own errors and returns null on
        // missing secret / Claude timeout / write failure. Awaited so the
        // draft lands in Firestore before the TwiML 200 returns. The
        // module's internal 10s Claude timeout keeps total webhook time
        // under Twilio's 15s ceiling. T-2 will ship the rep UI to view +
        // approve/edit/send these drafts; for now they accumulate at
        // /leads/{leadId}/ai_drafts/{draftId} with status:'pending'.
        // Phase-4.1: per-number cap on AI draft generation. incomingSMS
        // has no other rate limit, and generateAIDraft calls Anthropic
        // directly (outside the claudeProxy token budget), so a chatty or
        // abusive number could otherwise drive unbounded Claude cost +
        // Firestore writes. 12 drafts/number/hour is generous for a real
        // back-and-forth, tight against a flood. On overflow we skip ONLY
        // the draft — the inbound SMS is still saved + the rep notified.
        let aiDraftAllowed = !possibleStop;
        if (possibleStop) {
          logger.info('[incomingSMS] AI draft skipped — message may be a STOP', { leadId, keyword: intent.keyword });
        }
        if (aiDraftAllowed) {
          try {
            await enforceRateLimit('aiDraft:phone', phoneDigits || fromPhone, 12, 60 * 60_000);
          } catch (e) {
            if (e.rateLimited) {
              aiDraftAllowed = false;
              logger.info('[incomingSMS] AI draft skipped — per-number hourly cap', { leadId });
            }
            // Non-rate-limit error (limiter unavailable): fall through and
            // attempt the draft rather than dropping a legit reply.
          }
        }
        if (aiDraftAllowed) {
          try {
            await generateAIDraft({
              db, leadId, lead,
              incomingBody:   messageBody,
              incomingNoteId: incomingNoteRef.id,
              incomingPhone:  fromPhone
            });
          } catch (e) {
            // Defensive belt-and-suspenders; the module already swallows
            // its own errors but a missing import or a thrown sync error
            // shouldn't take down the webhook.
            logger.warn('[incomingSMS] generateAIDraft threw unexpectedly', { err: e && e.message });
          }
        }

        // Notify the assigned rep, falling back to the lead's OWNER
        // (userId). No lead-write path sets `assignedTo`, so without this
        // fallback the inbound-SMS push was dead for every lead — the rep
        // never got told a customer texted back. userId is present on
        // every matched lead (the phoneDigits match queries by it).
        const notifyUid = lead.assignedTo || lead.userId;
        // R6-3-1: the visible flag for a possible STOP — a high-priority bell
        // on the dashboard (notif-bell.js renders `notifications` docs for
        // userId). Best-effort: a failed bell never fails the webhook; the
        // flagged note above and the missing AI draft stand on their own.
        if (possibleStop && notifyUid) {
          try {
            const who = ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || 'A customer';
            await db.collection('notifications').add({
              userId: notifyUid,
              companyId: lead.companyId || lead.userId || null,
              type: 'sms_possible_stop',
              priority: 'high',
              leadId,
              title: '⚠️ ' + who + ' may be asking you to stop texting',
              message: 'They wrote: "' + String(messageBody).slice(0, 140) + '". No AI reply was drafted. '
                + 'Read it before anyone texts them again; if they meant stop, mark the number Do Not Text.',
              read: false,
              dismissed: false,
              createdAt: FieldValue.serverTimestamp(),
            });
          } catch (e) {
            logger.warn('[incomingSMS] possible-STOP bell failed', { leadId, err: e && e.message });
          }
        }
        if (notifyUid) {
          // Get rep's FCM token
          const repTokensSnap = await db
            .collection('users')
            .doc(notifyUid)
            .collection('fcmTokens')
            .limit(1)
            .get();

          if (!repTokensSnap.empty) {
            const tokenDoc = repTokensSnap.docs[0];
            const token = tokenDoc.data().token;

            try {
              await getMessaging().send({
                token,
                notification: {
                  title: possibleStop
                    ? `⚠️ ${lead.firstName || 'Customer'} may be asking to stop texting`
                    : `New Message from ${lead.firstName || 'Customer'}`,
                  body: messageBody.substring(0, 100)
                },
                data: {
                  leadId,
                  type: 'incoming_sms',
                  from: fromPhone
                }
              });
            } catch (e) {
              logger.warn('push_notification_failed', { err: e.message });
            }
          }
        }
      } else {
        // Phone number not found (or cross-tenant ambiguous) — log for admin
        // review. The ambiguity fields let the triage inbox show WHY a text
        // that clearly matched leads still landed here.
        const unmatchedRow = {
          from: fromPhone,
          body: messageBody,
          twilioSid: messageSid,
          receivedAt: FieldValue.serverTimestamp()
        };
        // R6-3-1: the admin triage shows this one as "may be asking to stop".
        if (possibleStop) {
          unmatchedRow.possibleStop = true;
          unmatchedRow.possibleStopKeyword = intent.keyword;
        }
        if (route.ambiguity) {
          unmatchedRow.ambiguous = true;
          unmatchedRow.ambiguity = route.ambiguity;
          unmatchedRow.candidateLeadIds = candidates.map(c => c.id);
          unmatchedRow.candidateCompanyIds = [...new Set(
            candidates.map(c => c.companyId || c.userId).filter(Boolean))];
        }
        await db.collection('unmatched_sms').add(unmatchedRow);
      }

      // Log SMS. When routed, stamp the lead's uid + companyId — the Comm Log
      // contract ({leadId, uid, date}) and its composite index key on uid, so
      // the old `uid: null` rows were invisible to the per-lead
      // Communication Log reader. companyId falls back to userId (solo-tenant
      // convention).
      await logSMSToFirestore(
        db, fromPhone, messageBody,
        lead ? (lead.userId || null) : null,
        leadId, 'received', messageSid,
        lead ? (lead.companyId || lead.userId || null) : null);

      // Return TwiML response (empty OK; the one-line thank-you only when a Storm Alert YES was just confirmed)
      res.type('text/xml').send(stormConfirmed > 0 && stormThanks
        ? KeywordReplies.twiml(StormConfirm.confirmedReply())
        : `<?xml version="1.0" encoding="UTF-8"?>
<Response>
</Response>`);

    } catch (e) {
      logger.error('incomingSMS error', { err: e.message });
      res.status(500).json({ error: 'Webhook processing failed' });
    }
  }
);

logger.info('sms_functions_loaded');

// ═══════════════════════════════════════════════════════════════
// STORM ALERT SMS — weather check (run by stormPoller, storm-poller.js)
// ═══════════════════════════════════════════════════════════════

/**
 * checkStormAlerts — Scheduled function (every 30 minutes)
 * Polls NWS weather alerts for subscriber zip codes
 * Sends SMS when severe weather is detected
 *
 * Never double-sends (2026-10-03): every text goes through
 * storm-sms-guard.js — TCPA opt-out register, then a CLAIM transaction
 * (deterministic storm_alerts_sent/{hash(alertId, subscriber)} created with
 * create semantics + the shared lastStormTextAt cooldown stamp) committed
 * BEFORE Twilio is called. A failed post-send write or a timeout kill can no
 * longer make the next run re-text, an NWS update re-issued under a new alert
 * id is absorbed by the cooldown, and stormWatch shares the same cooldown.
 *
 * Setup: firebase deploy --only functions
 * Requires: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER secrets
 */
// Run-time budget. 250 texts at the 1.1s Twilio pacing is ~275s of sleep
// alone, plus an opt-out read, a claim transaction and the Twilio call per
// text — the old 120s timeout killed the run near text ~105, every time.
// The fan-out stops itself at STORM_RUN_BUDGET_MS (the rest are picked up by
// the next tick), well inside STORM_TIMEOUT_S, so a kill is never the normal
// way a big run ends.
const STORM_TIMEOUT_S = 540;
/** An AI reply draft older than this is never sent on an approval tap (re-confirm with a fresh reply). */
const STALE_DRAFT_MS = 24 * 60 * 60 * 1000;
const STORM_RUN_BUDGET_MS = 420_000;
const STORM_NWS_FETCH_TIMEOUT_MS = 20_000;
const STORM_SMS_PACING_MS = 1100;

// The NWS-ALERTS half of the merged storm poller (functions/storm-poller.js,
// 2026-10-04): no longer its own cron; stormPoller runs it right after the
// storm-reports half. Every guard below is unchanged.
// Storm-alert subscribers are typed in on /storm-alerts with no confirmation
// that the number belongs to the person who typed it. Before subscriber texts
// go out (STORM_TEXT_ENABLED / the stormAlerts switch), add a confirm-YES
// (double opt-in) step: see storm-watch.js and the Twilio packet follow-ups
// (public intake hardening, 2026-10-15).
async function runCheckStormAlerts(event) {
  const db = getFirestore();
  const runStartMs = Date.now();

  try {
    // 2026-10-19 (A2P live): the NWS half is DEFAULT OFF. It texts only when
    // ALL of: env STORM_NWS_TEXT_ENABLED === 'true', an explicit
    // messaging_controls/automations stormNwsText === true, the global SMS
    // switch, and integrations/stormAlerts.enabled === true (below). Off means
    // it does not even fetch the NWS feed. maxPerRun caps one run (default 5).
    const nwsAuto = await MessagingControls.automationStatus(db, 'stormNwsText', 'sms', process.env.STORM_NWS_TEXT_ENABLED === 'true');
    if (!nwsAuto.enabled) {
      logger.info('storm_alerts_nws_texts_off', { reason: nwsAuto.reason });
      return;
    }
    // TCPA master switch (integrations/stormAlerts.enabled; ONLY exactly true = on).
    if (!(await StormGuard.stormAlertsEnabled(db, logger))) {
      logger.info('storm_alerts_switched_off', { switchDoc: StormGuard.STORM_SWITCH_DOC });
      return;
    }
    // ...and NBD's company-wide texting master switch (2026-10-05). The
    // subscriber list is NBD's. A read error skips the run (fail closed).
    let companyOn = false;
    try {
      companyOn = (await TextingGate.textingStatus(db, TextingGate.NBD_OWNER_UID)).allowed;
    } catch (e) {
      logger.error('storm_alerts_texting_switch_unreadable', { err: e && e.message });
    }
    if (!companyOn) {
      logger.info('storm_alerts_company_texting_off');
      return;
    }

    // Every active subscriber, paged by documentId (no silent cap).
    const subDocs = await StormGuard.loadActiveSubscribers(db, { logger });

    if (subDocs.length === 0) {
      logger.info('storm_alerts_no_subscribers');
      return;
    }

    // Group subscribers by zip
    const byZip = {};
    subDocs.forEach(doc => {
      const data = doc.data();
      if (!byZip[data.zip]) byZip[data.zip] = [];
      byZip[data.zip].push({ id: doc.id, ref: doc.ref, ...data });
    });

    const uniqueZips = Object.keys(byZip);
    logger.info('storm_alerts_scan_start', { zips: uniqueZips.length, subscribers: subDocs.length });

    const alertUrl = 'https://api.weather.gov/alerts/active?area=OH,KY&severity=Severe,Extreme';
    const alertResp = await fetch(alertUrl, {
      headers: { 'User-Agent': 'NBDHomeStormAlerts/1.0 (jd@nobigdealwithjoedeal.com)' },
      signal: AbortSignal.timeout(STORM_NWS_FETCH_TIMEOUT_MS),
    });
    if (!alertResp.ok) { logger.error('NWS API error', { status: alertResp.status }); return; }

    const alertData = await alertResp.json();
    const features = alertData.features || [];

    const stormKeywords = ['hail', 'tornado', 'severe thunderstorm', 'wind'];
    const relevantAlerts = features.filter(f => {
      const event = (f.properties?.event || '').toLowerCase();
      const desc = (f.properties?.description || '').toLowerCase();
      return stormKeywords.some(k => event.includes(k) || desc.includes(k));
    });
    if (relevantAlerts.length === 0) { logger.info('storm_alerts_none'); return; }

    // Load zip → county/city mapping (static, packaged with the function).
    // Falls back to empty map if the file is missing, in which case we
    // REFUSE to send rather than blasting every subscriber (the old bug).
    let zipToAreas = {};
    try {
      zipToAreas = require('./data/zip-to-county.json');
    } catch (e) {
      logger.error('zip-to-county mapping missing — refusing to fan out');
      return;
    }

    // Cheap pre-filter + daily budget from the last 48h of claims. The
    // claim transaction (StormGuard) is the authoritative dedup; this set
    // only saves a transaction per already-handled pair.
    const alreadySent = new Set();
    const recentSent = await db.collection('storm_alerts_sent')
      .where('sentAt', '>', new Date(Date.now() - 48 * 60 * 60 * 1000))
      .get();
    // Count how many SMS already went out today (UTC) so a multi-day storm
    // can't blow past the daily budget across many 30-min runs.
    const startOfTodayMs = new Date().setUTCHours(0, 0, 0, 0);
    let sentToday = 0;
    recentSent.docs.forEach(d => {
      const r = d.data();
      if (r.alertId && r.subscriberId) alreadySent.add(`${r.alertId}::${r.subscriberId}`);
      const ms = r.sentAt && typeof r.sentAt.toMillis === 'function' ? r.sentAt.toMillis() : 0;
      if (ms >= startOfTodayMs) sentToday++;
    });

    const client = MessagingControls.guardTwilio(db, _twilio()(TWILIO_ACCOUNT_SID.value(), TWILIO_AUTH_TOKEN.value()));
    const fromPhone = TWILIO_PHONE_NUMBER.value();
    // 2.3: hard ceiling on SMS per run. A large multi-county Severe/
    // Extreme event × many subscribers could otherwise blast thousands of
    // Twilio messages (and dollars) from a single tick. When the cap
    // trips we stop and log loudly; remaining subscribers are picked up
    // on the next 30-min tick (the claim + shared cooldown prevent anyone
    // being messaged twice). Override via env.
    const MAX_SMS_PER_RUN = Math.min(envCap(process.env.STORM_MAX_SMS_PER_RUN, 250), nwsAuto.maxPerRun);
    // Daily ceiling across all runs (defends a multi-day storm event). Set
    // STORM_MAX_SMS_PER_DAY=0 to halt storm SMS entirely (kill-switch): envCap
    // keeps a real 0 (the old `Number(x) || 2000` turned it into 2000).
    const MAX_SMS_PER_DAY = envCap(process.env.STORM_MAX_SMS_PER_DAY, 2000);
    let totalSent = 0;   // claims spent this run (sent or failed after claim)
    let capHit = false;
    let capScope = null;
    const skipped = {};

    // Helper: does subscriber's zip fall inside this alert's areaDesc?
    function zipMatchesArea(zip, areaDescLower) {
      const areas = zipToAreas[zip];
      if (!Array.isArray(areas) || areas.length === 0) return false;
      return areas.some(name => areaDescLower.includes(String(name).toLowerCase()));
    }

    // Respect Twilio 1-per-second per-number pacing.
    async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

    fanout:
    for (const alert of relevantAlerts) {
      const alertId = alert.properties?.id || alert.id;
      if (!alertId) continue;

      const event = alert.properties?.event || 'Severe Weather';
      const headline = alert.properties?.headline || '';
      const areasLower = (alert.properties?.areaDesc || '').toLowerCase();
      if (!areasLower) continue;

      for (const zip of uniqueZips) {
        if (!zipMatchesArea(zip, areasLower)) continue; // <-- the real fix
        for (const sub of byZip[zip]) {
          if (totalSent >= MAX_SMS_PER_RUN) { capHit = true; capScope = 'run'; break fanout; }
          if (sentToday + totalSent >= MAX_SMS_PER_DAY) { capHit = true; capScope = 'day'; break fanout; }
          if (Date.now() - runStartMs >= STORM_RUN_BUDGET_MS) { capHit = true; capScope = 'time'; break fanout; }
          const dedupKey = `${alertId}::${sub.id}`;
          if (alreadySent.has(dedupKey)) continue;
          if (StormGuard.inStormCooldown(sub, Date.now())) { skipped.cooldown = (skipped.cooldown || 0) + 1; continue; }

          const phone = formatPhoneNumber(sub.phone);
          if (!phone) continue;

          // One sentence end after the weather service's headline, and none when it sent no headline.
          const headlineBit = String(headline).substring(0, 120).trim().replace(/[.\s]+$/, '');
          const body = `No Big Deal Home Solutions Storm Alert: ${event} reported near ${zip}. ${headlineBit ? headlineBit + '. ' : ''}If you want to talk about your roof, you can reply here. Joe Deal / No Big Deal Home Solutions. Reply STOP to opt out.`;

          const result = await StormGuard.sendGuardedStormText({
            db,
            subscriberRef: sub.ref || db.collection('storm_alert_subscribers').doc(sub.id),
            phone,
            claimRef: db.collection('storm_alerts_sent').doc(StormGuard.claimDocId(alertId, sub.id)),
            claimData: {
              alertId,
              subscriberId: sub.id,
              event,
              headline,
              areas: areasLower,
              zip,
              // sentAt = claim time: the 48h dedup query and the daily
              // budget count claims, so a run that dies mid-send still
              // spends budget rather than refunding it.
              sentAt: FieldValue.serverTimestamp(),
            },
            source: 'checkStormAlerts',
            // Storm subscribers are NBD's own list: NBD's Do Not Text list.
            companyId: TextingGate.NBD_OWNER_UID,
            eventKey: String(alertId),
            logger,
            tz: sub.tz,
            recipient: { zip: sub.zip, state: sub.state },
            serverTimestamp: () => FieldValue.serverTimestamp(),
            // w = the guard's own window answer ({ nowMs, companyProfile }) for guardTwilio.
            send: (w) => client.messages.create({
              body: body.substring(0, 1600),
              from: fromPhone,
              to: phone,
            }, Object.assign({ recipient: { zip: sub.zip, state: sub.state, tz: sub.tz } }, w)),
          });
          alreadySent.add(dedupKey);

          if (result.status === 'sent' || result.status === 'send_failed') totalSent++;
          else { skipped[result.status] = (skipped[result.status] || 0) + 1; continue; }

          if (result.status === 'send_failed') {
            const code = result.error && Number(result.error.code);
            if (code === 21610) await recordCarrierOptOut(db, phone, 'checkStormAlerts');
            if (code === 21211 || code === 21614 || code === 21610) {
              await db.doc(`storm_alert_subscribers/${sub.id}`).update({ active: false })
                .catch((e) => logger.error('storm_alert_deactivate_failed', { sub: sub.id, err: e.message }));
            }
          }

          // Twilio default per-number cap is 1 msg/sec.
          await sleep(STORM_SMS_PACING_MS);
        }
      }
    }

    if (capHit) {
      logger.warn('storm_alerts_cap_hit', {
        scope: capScope, totalSent, sentToday,
        cap: capScope === 'day' ? MAX_SMS_PER_DAY : capScope === 'time' ? STORM_RUN_BUDGET_MS : MAX_SMS_PER_RUN,
      });
    }
    if (skipped.quiet_hours) {
      logger.info('storm_alerts_quiet_hours_skipped', { count: skipped.quiet_hours, window: StormGuard.STORM_QUIET_HOURS });
    }
    logger.info('storm_alerts_complete', { totalSent, sentToday, capHit, capScope, skipped });

  } catch (e) {
    logger.error('checkStormAlerts error', { err: e.message });
  }
}
exports.runCheckStormAlerts = runCheckStormAlerts;
exports.STORM_ALERT_SECRETS = [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER];
exports.STORM_TIMEOUT_S = STORM_TIMEOUT_S;

// ═══════════════════════════════════════════════════════════════
// T-2: AI DRAFT SEND-ON-APPROVE — Firestore trigger
// ═══════════════════════════════════════════════════════════════
//
// Closes the AI-texting loop. The incomingSMS webhook writes an AI
// reply draft to /leads/{leadId}/ai_drafts/{draftId} with
// status:'pending' (see generateAIDraft in handlers/ai-texting.js).
// The rep reviews it in the customer-page panel
// (docs/pro/js/customer-ai-drafts-panel.js) and either:
//   - edits the text + taps "Approve & Send" → rules-constrained
//     client update sets status:'approved' (+ optional edited
//     draftText). THIS trigger then sends it through the Twilio
//     business line — the SAME number the homeowner texted — so the
//     thread stays coherent on the customer's phone.
//   - taps "Dismiss" → status:'dismissed' (this trigger ignores it).
//
// Why a server trigger instead of a client → sendSMS call: the
// outbound MUST originate from the Twilio number, not the rep's
// personal handset, and the rep's browser has no Twilio creds / can't
// satisfy sendSMS's App Check. The trigger runs with admin privileges
// and the Twilio secrets already in this module. The client only
// touches Firestore (rules-governed), never Twilio.
//
// Idempotency: keyed on the pending→approved transition. A re-fire
// (or a later status edit) is ignored because `before.status` is no
// longer pending. Terminal states are 'sent' / 'failed'.
// Producer: when a homeowner sends an inbound portal message, draft a reply
// into leads/{id}/ai_drafts (triggerType 'portal_message_in') so it flows
// through the same rep approve/edit/send loop as inbound SMS — persona voice,
// approval gate, audit. generateAIDraft self-gates (no-ops when the Anthropic
// secret is unset or persona/opt-out gates decline), so this is safe to deploy
// dark. Fires only on source:'homeowner' — never on our own rep replies.
exports.onPortalMessageDraft = onDocumentCreated(
  {
    document: 'leads/{leadId}/portal_messages/{msgId}',
    secrets: [AI_ANTHROPIC_KEY],
    memory: '256MiB',
    timeoutSeconds: 30,
    maxInstances: 10,
  },
  async (event) => {
    const msg = event.data && event.data.data();
    if (!msg || msg.source !== 'homeowner') return;
    const text = String(msg.text || '').trim();
    if (!text) return;
    const { leadId, msgId } = event.params;
    // No feature_flags/global check here — generateAIDraft() (below) gates
    // itself on aiDraftDisabled, same switch that covers incomingSMS and
    // convertUnmatchedSms (SPEND_KILLSWITCH.md). One flag, one place, so no
    // caller can ship ungated.
    const db = getFirestore();
    try {
      const leadSnap = await db.doc('leads/' + leadId).get();
      if (!leadSnap.exists) return;
      await generateAIDraft({
        db, leadId, lead: leadSnap.data() || {},
        incomingBody: text,
        incomingNoteId: msgId,
        triggerType: 'portal_message_in',
      });
    } catch (e) {
      logger.warn('[onPortalMessageDraft] draft generation threw', { leadId, err: e && e.message });
    }
  }
);

exports.onAiDraftApproved = onDocumentUpdated(
  {
    document: 'leads/{leadId}/ai_drafts/{draftId}',
    secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER],
    maxInstances: 10,
    timeoutSeconds: 30,
    memory: '256MiB',
  },
  async (event) => {
    const before = event.data?.before?.data();
    const after  = event.data?.after?.data();
    if (!before || !after) return;

    // Only act on a pending → approved flip. Any other write (dismiss, the
    // trigger's own status:'sent' update, an edit after send) is a no-op so
    // we never double-send. Review R2-3-3 (2026-10-06): this used to skip
    // only before.status === 'approved', so a stale tab (the panel loads with
    // getDocs, no listener) tapping Approve on a draft already SENT — sent →
    // approved — texted the homeowner a second time. firestore.rules now
    // also allows 'approved' only from 'pending'; this is the server's half.
    if (before.status !== 'pending') return;
    if (after.status !== 'approved') return;

    const { leadId, draftId } = event.params;
    const db = getFirestore();
    const draftRef = db.doc(`leads/${leadId}/ai_drafts/${draftId}`);

    const fail = (reason, detail) => draftRef.update({
      status: 'failed',
      failureReason: reason,
      ...(detail ? { failureDetail: String(detail).slice(0, 200) } : {}),
      sentAt: FieldValue.serverTimestamp(),
    }).catch((e) => logger.warn('[ai-draft-send] fail-mark write failed', { leadId, draftId, err: e.message }));

    // ── Channel fork ──────────────────────────────────────────────────────
    // A portal-sourced draft is a homeowner reply that belongs in the portal
    // thread, NOT an SMS. Handle it here and return; EVERYTHING BELOW (phone
    // validation, TCPA opt-out, Twilio send) is the SMS path and stays
    // byte-identical for the default inbound_sms draft. Portal replies also
    // sidestep the Twilio A2P block entirely.
    if (isPortalDraft(after)) {
      const text = clampPortalText(after.draftText, 2000);
      if (!text) { await fail('empty_body'); return; }
      let portalMsgId = null;
      try {
        // Mirror replyToPortalMessage's rep-reply write (portal.js).
        const msgRef = await db.collection(`leads/${leadId}/portal_messages`).add({
          leadId,
          ownerUid: after.userId || null,
          companyId: after.companyId || after.userId || null,
          source: 'rep',
          text,
          aiDraftId: draftId,
          createdAt: FieldValue.serverTimestamp(),
          readBySender: true,
          readByRecipient: false,
        });
        portalMsgId = msgRef.id;
        await draftRef.update({ status: 'sent', sentChannel: 'portal', sentAt: FieldValue.serverTimestamp() });
        logger.info('[ai-draft-send] portal reply posted', { leadId, draftId });
      } catch (e) {
        await fail('portal_send_error', e && e.message);
        return;
      }
      // ...and the rest of what a rep reply does (mark-read, lead bump,
      // timeline entry) — shared with replyToPortalMessage so the AI path
      // can't silently do less than the human one. Deliberately OUTSIDE the
      // try above and .catch()-guarded: the reply is already delivered and the
      // draft already says 'sent', so nothing here may flip it to failed and
      // tell the rep a send broke that the homeowner has already received.
      await applyRepReplyEffects({
        db, FieldValue, leadId,
        ownerUid: after.userId || null,
        companyId: after.companyId || after.userId || null,
        messageId: portalMsgId,
        textPreview: text,
        logger,
      }).catch((e) => logger.warn('[ai-draft-send] portal reply side effects failed', { leadId, draftId, err: e && e.message }));
      return;
    }

    const to   = after.customerPhone || after.incomingPhone || null;
    const body = String(after.draftText || '').trim();

    if (!body) { await fail('empty_body'); return; }
    if (body.length > 1600) { await fail('too_long'); return; }
    if (!to || !isValidPhoneNumber(to)) { await fail('invalid_phone'); return; }

    // TCPA: never message a number that replied STOP. incomingSMS
    // records opt-outs at sms_opt_outs/{digits}; honor them here too.
    // companyId: the draft's tenant (its Do Not Text list). A draft with no
    // tenant makes the lookup reject → optout_check_error → nothing sent.
    try {
      const optOut = await OptOut.isOptedOut(db, to, {
        companyId: TextingGate.tenantKeyOfRecord(after),
        timeoutMs: OptOut.READ_TIMEOUT_MS,
      });
      if (optOut.optedOut) {
        if (optOut.viaLegacyKey) {
          logger.info('optout.legacy_key_hit', { fn: 'onAiDraftApproved', key: optOut.key });
        }
        await fail('opted_out'); return;
      }
    } catch (e) {
      // Fail CLOSED on the AI-draft path: if the opt-out lookup errors we must
      // NOT let an auto-generated reply reach a possibly-STOP'd number (TCPA).
      // The draft stays unsent and the rep can retry. (Was fail-open — sent
      // anyway — unlike sendSMS/sendD2DSMS which fail closed.)
      await fail('optout_check_error', e && e.message); return;
    }

    // 2026-10-05: the company's master switch, then texting hours in the
    // homeowner's time. Both fail CLOSED on a read error.
    let lead = {};
    try {
      const status = await TextingGate.textingStatus(db, TextingGate.tenantKeyOfRecord(after));
      if (!status.allowed) { await fail('texting_disabled', TextingGate.refusalBody(status).error); return; }
      const leadSnap = await db.doc(`leads/${leadId}`).get();
      lead = leadSnap.exists ? (leadSnap.data() || {}) : {};
    } catch (e) {
      await fail('texting_check_error', e && e.message); return;
    }
    // C-7: a number whose form declined texting is answered only inside the
    // inbound window. An approved AI draft IS a reply to an inbound text, so
    // it is a 'reply' send; fail-closed on an unreadable check.
    {
      const cd = await ConsentDeclined.decide(db, {
        phone: to, lead, leadId, tenants: [TextingGate.tenantKeyOfRecord(after), after.userId, lead.companyId, lead.userId],
        kind: 'reply', nowMs: Outbox.nowMs(), logger,
      });
      if (!cd.allowed) { await fail(cd.code, cd.message); return; }
    }
    // 2026-10-19: a reply drafted more than 24 hours ago is not sent on an old
    // approval tap — the conversation has moved on and the customer may have
    // texted again or said stop. It ends as 'failed / stale_draft' (the panel
    // says it did NOT send); the rep re-confirms by sending a fresh reply.
    // generatedAt is stamped by the server on every draft and the rules deny a
    // client create, so a draft without it cannot occur; if one ever did, its
    // age is unknown and it is let through here (the approval tap itself is the
    // human confirmation) with a warning.
    {
      const g = after.generatedAt;
      const genMs = g && typeof g.toMillis === 'function' ? g.toMillis() : (typeof g === 'number' ? g : 0);
      if (!genMs) logger.warn('[ai-draft-send] draft has no generatedAt - age unknown', { leadId, draftId });
      if (genMs && Outbox.nowMs() - genMs > STALE_DRAFT_MS) {
        await fail('stale_draft', 'This reply was drafted more than 24 hours ago. Nothing was sent. Write a fresh reply.');
        return;
      }
    }
    const hours = SendWindow.checkRecipientWindow(Outbox.nowMs(), lead);
    if (!hours.ok) {
      // Not a failure: the reply goes back to the rep's queue, marked, and
      // goes out when they approve it again inside the hours. (The trigger
      // ignores this write — before.status is 'approved'.)
      await draftRef.update({
        status: 'pending',
        heldReason: 'quiet_hours',
        heldMessage: SendWindow.quietHoursMessage(hours.window),
        heldAt: FieldValue.serverTimestamp(),
      }).catch((e) => logger.warn('[ai-draft-send] quiet-hours hold write failed', { leadId, draftId, err: e.message }));
      logger.info('[ai-draft-send] held for texting hours', { leadId, draftId });
      return;
    }

    // ── Send exactly once (review R6-3-3, 2026-10-07) ────────────────────
    // One try used to cover the Twilio call AND the writes after it, so a
    // dropped connection after Twilio took the message (or a note write that
    // failed after it was sent) marked the draft failed / twilio_error. The
    // panel said "Did NOT send" and put it back to pending, and the rep's
    // re-approval texted the homeowner a second time. Now:
    //   1. the send is CLAIMED on the draft in a transaction (sendClaim)
    //      before Twilio is called — a second delivery of this event, or a
    //      second trigger while one is in flight, finds it and sends nothing;
    //   2. 'failed' only for a DEFINITE Twilio rejection (an API error answer,
    //      HTTP 4xx): nothing went out, so the rep may edit and retry;
    //   3. any other error is an UNKNOWN outcome. The message is looked up at
    //      Twilio by number + text: found → 'sent' with its SID; not found, or
    //      the lookup fails → 'send_uncertain', which the panel shows as
    //      "check before re-sending" and never re-queues by itself;
    //   4. once Twilio returned a SID the draft is marked 'sent' FIRST; the
    //      note / sms_log / lead writes after it cannot undo that.
    const fromPhone = TWILIO_PHONE_NUMBER.value();
    let client;
    let formattedTo;
    try {
      // The rep approved this reply: exempt from the automations' send window.
      client = MessagingControls.guardTwilio(db, _twilio()(TWILIO_ACCOUNT_SID.value(), TWILIO_AUTH_TOKEN.value()), { sendWindow: 'exempt:manual' });
      formattedTo = formatPhoneNumber(to);
    } catch (e) {
      await fail('twilio_error', e && e.message); return; // nothing was requested
    }
    if (!formattedTo) { await fail('unformattable_phone'); return; }

    let claim;
    try {
      claim = await db.runTransaction(async (tx) => {
        const snap = await tx.get(draftRef);
        const cur = snap.exists ? (snap.data() || {}) : null;
        if (!cur || cur.status !== 'approved') return { ok: false, why: cur ? 'status_' + cur.status : 'gone' };
        if (cur.sendClaim && cur.sendClaim.state === 'sending') return { ok: false, why: 'in_flight' };
        tx.update(draftRef, {
          sendClaim: { state: 'sending', at: FieldValue.serverTimestamp(), eventId: String(event.id || '').slice(0, 128) || null },
        });
        return { ok: true };
      });
    } catch (e) {
      await fail('send_claim_error', e && e.message); return; // nothing was requested
    }
    if (!claim.ok) {
      logger.info('[ai-draft-send] send already claimed or settled — not sending again', { leadId, draftId, why: claim.why });
      return;
    }
    const settle = (state, fields) => draftRef.update(Object.assign({}, fields, {
      sendClaim: { state, at: FieldValue.serverTimestamp() },
    })).catch((e) => logger.error('[ai-draft-send] outcome write failed — the draft stays claimed (no resend possible)', {
      leadId, draftId, state, err: e && e.message,
    }));

    const startedMs = Date.now();
    let message = null;
    let reconciled = false;
    try {
      message = await client.messages.create({ body, from: fromPhone, to: formattedTo });
    } catch (e) {
      logger.error('[ai-draft-send] twilio send failed', { leadId, draftId, err: e && e.message, status: e && e.status, code: e && e.code });
      // Twilio's own STOP list refused it (21610): copy that into the register,
      // the same as sendSMS/sendD2DSMS, so the next approval of a draft to
      // this number stops at the opt-out check above instead of failing at
      // Twilio again, and every other send path sees it too.
      if (isTwilioUnsubscribed(e)) {
        await recordCarrierOptOut(db, to, 'onAiDraftApproved');
        await settle('rejected', { status: 'failed', failureReason: 'opted_out', sentAt: FieldValue.serverTimestamp() });
        return;
      }
      if (isDefiniteTwilioRejection(e)) {
        await settle('rejected', {
          status: 'failed', failureReason: 'twilio_error',
          failureDetail: String((e && e.message) || '').slice(0, 200), sentAt: FieldValue.serverTimestamp(),
        });
        return;
      }
      const found = await findTwilioMessage(client, { to: formattedTo, from: fromPhone, body, sinceMs: startedMs - 120000 })
        .catch((le) => { logger.warn('[ai-draft-send] twilio lookup failed', { leadId, draftId, err: le && le.message }); return null; });
      if (!found) {
        await settle('uncertain', {
          status: 'send_uncertain', failureReason: 'send_uncertain',
          failureDetail: String((e && e.message) || '').slice(0, 200), sentAt: FieldValue.serverTimestamp(),
        });
        logger.warn('[ai-draft-send] send outcome unknown — marked send_uncertain, NOT re-sent', { leadId, draftId });
        return;
      }
      message = { sid: found.sid };
      reconciled = true;
    }

    await settle('sent', Object.assign({
      status: 'sent',
      twilioSid: message.sid,
      sentAt: FieldValue.serverTimestamp(),
      heldReason: null,
    }, reconciled ? { sendReconciled: true } : {}));

    // Everything below happens AFTER the homeowner has the text: a failure is
    // logged and never changes the draft's 'sent'.
    try {
      // Mirror the incomingSMS inbound-note shape so the rep's thread
      // view AND the next AI draft's context (buildLeadContext reads
      // notes where type=='sms') see this outbound reply.
      await db.collection('leads').doc(leadId).collection('notes').add({
        type: 'sms',
        direction: 'outgoing',
        to,
        body,
        twilioSid: message.sid,
        source: 'ai_draft',
        draftId,
        sentBy: after.approvedBy || after.userId || null,
        createdAt: FieldValue.serverTimestamp(),
      });

      // companyId (the draft's tenant, same fallback as the portal branch
      // above): the offline outbox's per-tenant activity check must see an
      // approved AI reply as a competing text.
      await logSMSToFirestore(db, to, body, after.approvedBy || after.userId || null, leadId, 'sent', message.sid,
        after.companyId || after.userId || null);

      // Keep the lead's recency signal fresh, same as incomingSMS.
      await db.doc(`leads/${leadId}`).update({
        lastContactedAt: FieldValue.serverTimestamp(),
      }).catch(() => {});
    } catch (e) {
      logger.warn('[ai-draft-send] post-send bookkeeping failed (the reply WAS sent)', { leadId, draftId, sid: message.sid, err: e && e.message });
    }
    logger.info('[ai-draft-send] sent', { leadId, draftId, sid: message.sid, reconciled });
  }
);
