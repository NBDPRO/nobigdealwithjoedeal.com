/**
 * NBD — TCPA consent, as a stored fact rather than an inference
 * ═══════════════════════════════════════════════════════════════
 *
 * Background (2026-09-04). The /estimate funnel hard-disables its submit
 * button until the homeowner ticks the express-written-consent box, and it
 * posts `tcpaConsent: true` with the lead. The funnel's own comment says the
 * value is "stored explicitly so the record is audit-ready and the SMS-ack
 * trigger can rely on it".
 *
 * Neither half was true in production:
 *
 *   1. submitPublicLead's M-04 optional-field allowlist only ever accepted
 *      STRINGS (`typeof v !== 'string'` → continue), and `tcpaConsent` was not
 *      on the estimate kind's list at all. The boolean was dropped on every
 *      submission, so NO lead has ever carried a consent record.
 *   2. lead-alert's `ackHomeownerSms` never read the field. It inferred
 *      consent from `collection === 'estimate_leads'` — i.e. from the funnel's
 *      UI construction — so any document landing in that collection by any
 *      other route (an import, a migration, a backfill, a seed, a future
 *      second form) would be texted with nothing to show for it.
 *
 * That is the difference between BELIEVING you have consent and being able to
 * SHOW it. This module is the second half: one place that answers "may we text
 * this person, and if not, why not" from the stored record only.
 *
 * Fail-closed by construction: a missing field is not consent, a string
 * "true" written by some future caller is not consent, and only an explicit
 * boolean `true` opens the gate. Legacy leads created before the persistence
 * fix therefore never receive the ack — correctly, because no consent record
 * exists for them and one cannot be invented after the fact.
 *
 * Pure and dependency-free so it is unit-testable without emulators
 * (tests/tcpa-consent.test.js), following the *-logic.js convention.
 */

/** The single field name, so no call site can drift onto a near-miss key. */
const CONSENT_FIELD = 'tcpaConsent';

/**
 * Collections whose documents can carry express written texting consent.
 *
 * Deliberately NOT "every public lead collection": a collection earns a place
 * here only once its form actually presents a consent disclosure and gates
 * submission on it. Today that is the /estimate funnel alone. Adding a key
 * here without adding the checkbox to that form is how a consent gate becomes
 * decorative, so treat this list as the audit trail it is.
 */
// 2026-09-04: inspect_leads joins. Three of its four forms (/storm-check,
// /roof-score, /storm-report; merged into /roof-check 2026-11-25) present the disclosure, gate submission on it and
// post the value; the fourth (/inspect) has no checkbox, posts nothing, and its
// documents therefore fail hasWrittenConsent — they are never texted. That is
// the point of reading consent from the document rather than the collection.
// 2026-10-15 (Twilio A2P reapply): the box is now OPTIONAL on /inspect,
// /estimate and the storm tools (now /roof-check). Every form presents
// it unchecked and posts its real value; a lead without it is saved and Joe
// is alerted, and smsAckGate (hasWrittenConsent) is what keeps the
// homeowner from being texted. The collection is still only half the test.
const CONSENT_COLLECTIONS = Object.freeze(['estimate_leads', 'inspect_leads']);

/**
 * Coerce a consent value as it arrives on a public-form submission.
 *
 * Returns `true`, `false`, or `undefined` — and the third case is the load-
 * bearing one. `undefined` means "the caller said nothing", and a caller who
 * said nothing must never have `false` written for them: an absent field and a
 * declined checkbox are different facts, and only one of them is evidence.
 *
 * Accepts the exact string forms too, because the gateway takes JSON today but
 * a form-encoded caller would arrive as 'true'/'false'. Nothing else counts —
 * not 1, not 'yes', not 'on'. See hasWrittenConsent for why strictness here is
 * the whole point.
 *
 * @param {*} v raw value from the request body
 * @returns {boolean|undefined}
 */
function parseSubmittedConsent(v) {
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return undefined;
}

/**
 * Is there a stored, provable consent record on this document?
 *
 * Strict identity against `true`. Truthy values (1, 'yes', 'true') are
 * rejected on purpose — every one of them means somebody wrote the field by a
 * path that was not the consent checkbox, and a consent record you cannot
 * explain is worse than none.
 *
 * @param {object|null|undefined} doc  the lead document
 * @returns {boolean}
 */
function hasWrittenConsent(doc) {
  return !!doc && doc[CONSENT_FIELD] === true;
}

/**
 * The full policy decision for the homeowner SMS acknowledgement.
 *
 * Returns a stable `reason` code even when allowed, so the caller can log the
 * decision rather than the absence of one — a suppressed text that logs
 * nothing is indistinguishable from a text that was never attempted.
 *
 * @param {object}  args
 * @param {boolean} args.enabled     LEAD_ACK_SMS_ENABLED === 'true'
 * @param {string}  args.collection  source collection of the lead
 * @param {object}  args.doc         the lead document
 * @param {object}  args.target      resolved alert target (needs isNbd)
 * @returns {{allowed: boolean, reason: string}}
 */
function smsAckGate(args) {
  const a = args || {};
  if (a.enabled !== true) return { allowed: false, reason: 'flag_disabled' };
  if (!CONSENT_COLLECTIONS.includes(String(a.collection || ''))) {
    return { allowed: false, reason: 'collection_not_consent_bearing' };
  }
  // Never text another company's homeowner with Joe's brand. Mirrors the
  // ackHomeowner email gate; see the NBD-leak audit (2026-07-29).
  if (!a.target || a.target.isNbd !== true) return { allowed: false, reason: 'not_nbd_lead' };
  if (!hasWrittenConsent(a.doc)) return { allowed: false, reason: 'no_stored_consent' };
  return { allowed: true, reason: 'consent_on_record' };
}

// ── The consent RECORD (2026-10-03, legal-checklist audit) ────────────────
// A stored `tcpaConsent: true` says THAT the box was ticked. A record you can
// defend also says WHEN (server clock, not the browser's), WHAT the person
// agreed to (the exact disclosure text they saw), WHERE (which page) and from
// which IP. The text lives here, once, keyed by a short version id; the lead
// document stores only the id. If the wording on a form ever changes, add a
// NEW version — never edit an existing one, or every record already stamped
// with that id silently starts pointing at words nobody agreed to.
// tests/tcpa-consent.test.js pins each page's label to the text below.
const SMS_TERMS_TAIL = 'by call or text at the number above. Message frequency varies. '
  + 'Message & data rates may apply. Reply STOP to opt out, HELP for help. '
  + 'Consent is not a condition of purchase.';
// v3 (2026-10-15): legal entity + d/b/a, "text messages and calls", then the
// form's own "about ..." clause with the message types.
const V3_HEAD = 'I agree to receive text messages and calls from No Big Deal Home Solutions '
  + '(No Big Deal Solutions LLC) at the number above about ';
const V3_TAIL = 'Message frequency varies. Message & data rates may apply. '
  + 'Reply STOP to opt out, HELP for help. Consent is not a condition of purchase.';
// v4 (2026-12-29, J-097): the forms where someone asks for work also name the
// automatic text after a missed call. Storm Alerts stays on v3: that sign-up is
// for storm texts only.
const MISSED_CALL_WORDS = 'an automated text if we miss a call from that number';
const V4_TYPES = 'appointment confirmations and reminders, estimate and project updates, '
  + MISSED_CALL_WORDS + ', and replies to my questions. ';
const CONSENT_TEXTS = Object.freeze({
  // /storm-check, /roof-score, /storm-report (all /roof-check since 2026-11-25), and (from 2026-10-03) /inspect,
  // /storm-alerts, the homepage form and the on-page quick form.
  'tcpa-v1-2026-10-03':
    'I agree to receive my results and follow-up communication from No Big Deal Home Solutions '
    + 'by call or text at the number above. Message & data rates may apply. Reply STOP to opt out. '
    + 'Not a condition of purchase.',
  // The /estimate funnel's own wording (docs/estimate.html #tcpaConsent).
  'tcpa-estimate-v1-2026-10-03':
    'I agree to receive my estimate and follow-up communication from No Big Deal Home Solutions. '
    + 'Message & data rates may apply. Reply STOP to opt out.',
  // 2026-10-05 (Twilio A2P campaign review): every form now carries the full
  // carrier set — frequency, HELP, "Consent is not a condition of purchase" and
  // a Privacy Policy link (the link text is not part of the stored words). The
  // v1 texts above stay: records already stamped with them must keep meaning
  // what those people saw.
  'tcpa-v2-2026-10-05':
    'I agree to receive my results and follow-up communication from No Big Deal Home Solutions '
    + SMS_TERMS_TAIL,
  'tcpa-estimate-v2-2026-10-05':
    'I agree to receive my estimate and follow-up communication from No Big Deal Home Solutions '
    + SMS_TERMS_TAIL,
  // /storm-alerts says what it actually sends (v1 there read "my results").
  'tcpa-storm-alerts-v2-2026-10-05':
    'I agree to receive storm alerts and follow-up communication from No Big Deal Home Solutions '
    + SMS_TERMS_TAIL,
  // 2026-10-15 (Twilio rejected the campaign twice for the CTA, 30909): the
  // registered brand is the LLC, so every box now names it next to the d/b/a
  // and lists the message types. /inspect gets its own text ("my inspection
  // request"); the other forms that post kind 'inspect' or 'contact' share v3.
  'tcpa-v3-2026-10-15':
    V3_HEAD + 'my request, including my results, appointment confirmations and reminders, '
    + 'estimate and project updates, and replies to my questions. ' + V3_TAIL,
  'tcpa-inspect-v3-2026-10-15':
    V3_HEAD + 'my inspection request, including appointment confirmations and reminders, '
    + 'estimate and project updates, and replies to my questions. ' + V3_TAIL,
  'tcpa-estimate-v3-2026-10-15':
    V3_HEAD + 'my estimate request, including appointment confirmations and reminders, '
    + 'estimate and project updates, and replies to my questions. ' + V3_TAIL,
  'tcpa-storm-alerts-v3-2026-10-15':
    V3_HEAD + 'severe weather near my ZIP code (storm alerts, usually 2–4 per season) '
    + 'and related follow-up, such as inspection scheduling and replies to my questions. ' + V3_TAIL,
  'tcpa-v4-2026-12-29':
    V3_HEAD + 'my request, including my results, ' + V4_TYPES + V3_TAIL,
  'tcpa-inspect-v4-2026-12-29':
    V3_HEAD + 'my inspection request, including ' + V4_TYPES + V3_TAIL,
  'tcpa-estimate-v4-2026-12-29':
    V3_HEAD + 'my estimate request, including ' + V4_TYPES + V3_TAIL,
});
/**
 * Did the words this person agreed to name the automatic missed-call text? Read
 * from the stored wording itself, so a later version that drops those words stops
 * counting by itself. v1 to v3 and Storm Alerts never named it (the carrier
 * sign-up, J-097: only people who agreed to the wording that names it get one).
 */
function namesMissedCallText(version) {
  return typeof version === 'string' && Object.prototype.hasOwnProperty.call(CONSENT_TEXTS, version)
    && CONSENT_TEXTS[version].includes(MISSED_CALL_WORDS);
}

// Another company's own consent (2026-12-15, missed-call texts on each
// company's own number). Every version above names No Big Deal Home
// Solutions, so none of them is consent to a text from any other company.
// A company's own wording joins this registry only after counsel approves it
// and that company's own web form stamps it on the lead (with
// tcpaConsentCompanyId). Until then it stays empty, so no other company's
// lead has a consent record an automated text can use.
const COMPANY_CONSENT_TEXTS = Object.freeze({});

/**
 * A stored consent that covers a text from THIS company: the strict
 * tcpaConsent === true, the lead is the company's, the form that stamped it
 * was the company's, and its version is a registered company wording.
 * Reads module.exports.COMPANY_CONSENT_TEXTS so a test can stand one in.
 */
function hasCompanyConsent(doc, companyId) {
  const cid = String(companyId || '');
  if (!cid || !hasWrittenConsent(doc)) return false;
  if (doc.companyId !== cid || doc.tcpaConsentCompanyId !== cid) return false;
  const v = doc.tcpaConsentText;
  const texts = module.exports.COMPANY_CONSENT_TEXTS || {};
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(texts, v);
}

const CONSENT_VERSION = 'tcpa-v4-2026-12-29';
const INSPECT_CONSENT_VERSION = 'tcpa-inspect-v4-2026-12-29';
const ESTIMATE_CONSENT_VERSION = 'tcpa-estimate-v4-2026-12-29';
const STORM_ALERTS_CONSENT_VERSION = 'tcpa-storm-alerts-v3-2026-10-15';

/**
 * Which disclosure a submission of this public-lead kind was shown. Kind
 * 'inspect' is posted by /inspect AND by /roof-check (which replaced
 * /storm-check, /roof-score and /storm-report on 2026-11-25), so the form's own
 * source tag picks /inspect's wording.
 */
function consentVersionForKind(kind, source) {
  if (kind === 'estimate') return ESTIMATE_CONSENT_VERSION;
  // 'storm' is only ever posted by /storm-alerts (window._saveStormAlert).
  if (kind === 'storm') return STORM_ALERTS_CONSENT_VERSION;
  if (kind === 'inspect' && source === '/inspect') return INSPECT_CONSENT_VERSION;
  return CONSENT_VERSION;
}

// 'tcpa-inspect-v4-2026-12-29' → 'tcpa-inspect': the form a version belongs to.
const formOf = (v) => v.replace(/-v\d+-.*$/, '');

/**
 * Which disclosure the person actually saw (2026-12-29). The page posts the
 * version its own box carried, because a page or script cached before a wording
 * change keeps showing the old words after the server has moved on. Believed
 * only when it is a registered version of that same form. A page that says
 * nothing is from before v4, so it gets that form's v3, never the newer words.
 */
function consentVersionShown(shown, kind, source) {
  const current = consentVersionForKind(kind, source);
  if (typeof shown === 'string' && Object.prototype.hasOwnProperty.call(CONSENT_TEXTS, shown)
    && formOf(shown) === formOf(current)) return shown;
  return formOf(current) + '-v3-2026-10-15';
}

/**
 * The page path a submission came from, for tcpaConsentSource. Prefers the
 * Referer's pathname (what the browser actually loaded) and falls back to the
 * form's own `source` tag. Never the query string — UTMs and the like are not
 * part of the consent record and can carry personal data.
 */
function consentSourcePath(referer, source) {
  if (typeof referer === 'string' && referer) {
    try {
      const p = new URL(referer).pathname;
      if (p) return p.slice(0, 200);
    } catch (_) { /* not a URL — fall through */ }
  }
  return String(source == null ? '' : source).slice(0, 200);
}

/**
 * The fields to stamp onto a public-lead document that carries consent.
 * Returns {} unless consent is exactly `true` — a decline or an absent field
 * gets no record (and so cannot be mistaken for one).
 *
 * @param {object} a
 * @param {*}      a.consent    the parsed tcpaConsent value
 * @param {string} a.kind       submitPublicLead kind
 * @param {string} [a.referer]  request Referer header
 * @param {string} [a.source]   the form's own source tag
 * @param {*}      [a.shown]    the wording version the page says it showed
 * @param {string} [a.ip]       request IP, when the handler has it
 * @param {*}      a.at         timestamp value (FieldValue.serverTimestamp())
 */
function consentRecord(a) {
  const o = a || {};
  if (o.consent !== true) return {};
  const rec = {
    tcpaConsentAt: o.at,
    tcpaConsentText: consentVersionShown(o.shown, o.kind, o.source),
    tcpaConsentSource: consentSourcePath(o.referer, o.source),
  };
  if (o.ip) rec.tcpaConsentIp = String(o.ip).slice(0, 64);
  return rec;
}

module.exports = {
  CONSENT_FIELD,
  CONSENT_COLLECTIONS,
  CONSENT_TEXTS,
  COMPANY_CONSENT_TEXTS,
  CONSENT_VERSION,
  INSPECT_CONSENT_VERSION,
  ESTIMATE_CONSENT_VERSION,
  STORM_ALERTS_CONSENT_VERSION,
  parseSubmittedConsent,
  hasWrittenConsent,
  hasCompanyConsent,
  namesMissedCallText,
  smsAckGate,
  consentVersionForKind,
  consentVersionShown,
  consentSourcePath,
  consentRecord,
};
