/**
 * functions/handlers/integrations.js — integration-facing endpoints.
 *
 * Step 4c extraction. Moved verbatim from functions/index.js:
 *   - integrationStatus (onCall, admin-visible secret + provider readout)
 *   - submitPublicLead  (onRequest, C-3 gated public form ingest)
 *
 * No behavioral changes; pure structural move. The integrationStatus
 * + submitPublicLead helpers still live in functions/integrations/*.js
 * (turnstile, _shared) and are imported here verbatim.
 */

'use strict';

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
// Modular FieldValue import — FieldValue is undefined under the
// emulator runtime, so submitPublicLead 500'd on a valid write (see
// tests/public-intake.test.js). The modular path works in both prod and
// emulator. Same pattern as lead-bridge.js.
const { FieldValue } = require('firebase-admin/firestore');

const { httpRateLimit, enforceRateLimit, clientIp } = require('../integrations/upstash-ratelimit');
const { CORS_ORIGINS } = require('./_shared');
const { resolveCompanyByKey } = require('./public-site');
// Consent coercion lives in one dependency-free module shared with
// lead-alert's send-time gate, so "what counts as consent" cannot drift
// between the code that STORES it and the code that ACTS on it.
const TCPA = require('../tcpa-consent');
// One US-phone rule shared with the OTP sender (verify-functions.js).
const { formatPhone } = require('../phone-utils');
const LeadGuard = require('../public-lead-guard');
const { isMessageBox } = require('../lead-bridge-logic');
// Updating a started /estimate lead instead of creating a second one (2026-11-14).
const EstimateFunnel = require('../estimate-funnel');
const EstimateEmailLogic = require('../estimate-email-logic');

// ═══════════════════════════════════════════════════════════════
// integrationStatus — client-facing readout of which adapters are
// configured in this deploy. Lets the UI disable a button for an
// unconfigured provider instead of showing a cryptic error.
// ═══════════════════════════════════════════════════════════════
const {
  hasSecret: _hasInt,
  getSecret: _getInt,
  PROVIDERS: _intProviders,
  SECRETS: _intSecrets
} = require('../integrations/_shared');

exports.integrationStatus = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 10,
    memory: '256MiB', // was 128MiB — 128MiB intermittently misses the Gen2 startup healthcheck loading the full index.js graph (see cspReport in handlers/monitoring.js)
    secrets: Object.values(_intSecrets)
  },
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Sign in required');
    }
    // H-06: gate to admin / company_admin. The previous "any authed
    // user" rule let a free-tier caller enumerate the full security
    // posture — specifically, whether Turnstile, Upstash, Sentry, and
    // Slack were configured. That's a reconnaissance amplifier: a
    // `turnstile:false` response turns submitPublicLead into an
    // IP-rate-limit-only surface. Keep the enumeration restricted
    // to people who already have a legitimate business-integration
    // UI to grey-out buttons on.
    const callerRole = (request.auth.token && request.auth.token.role) || '';
    if (!['admin', 'company_admin'].includes(callerRole)) {
      throw new HttpsError('permission-denied', 'Admin access required');
    }
    // R-01: the RUNTIME-active rate-limit provider. Always 'firestore'
    // since the never-provisioned Upstash adapter was removed 2026-10-04
    // (VENDOR-COST-LOCKIN Lane C); kept in the payload so existing admin
    // readouts and post-deploy checks keep their field.
    const { provider: rateLimitProvider } = require('../integrations/upstash-ratelimit');
    return {
      providers: _intProviders,
      configured: {
        sentry:             _hasInt('SENTRY_DSN_FUNCTIONS'),
        slack:              _hasInt('SLACK_WEBHOOK_URL'),
        turnstile:          _hasInt('TURNSTILE_SECRET'),
        // Webhook secrets are tracked separately so admin can see when
        // the inbound webhook auth is missing without conflating it
        // with the API-key state.
        // Instant Roofer — coordinates-in AI measure (the default provider) and
        // the bearer token its human-report webhook presents
        // (integrations/measurement.js; runbooks/INSTANTROOFER-SETUP.md).
        instantroofer:      _hasInt('INSTANTROOFER_API_KEY'),
        instantrooferWebhook: _hasInt('INSTANTROOFER_WEBHOOK_SECRET'),
        // Google Solar API measure (integrations/solar-measure.js). 'auto' is
        // usable when either provider is, since it falls back to Instant Roofer.
        solar:              _hasInt('SOLAR_API_KEY'),
        auto:               _hasInt('SOLAR_API_KEY') || _hasInt('INSTANTROOFER_API_KEY'),
        regrid:             _hasInt('REGRID_API_TOKEN'),
        calcom:             _hasInt('CALCOM_WEBHOOK_SECRET'),
        // Thumbtack lead/message/review webhook — Custom Header shared
        // token (no HMAC offered); receiver fails closed without it
        // (integrations/thumbtack.js).
        thumbtackWebhook:   _hasInt('THUMBTACK_WEBHOOK_SECRET'),
        yelpWebhook:        _hasInt('YELP_WEBHOOK_SECRET'), // new Yelp leads through Zapier (integrations/yelp.js)
        // Thursday — the Bland AI receptionist (integrations/thursday.js):
        // API key (hydrate calls, copy recordings, SMS), the webhook signing
        // secret, and the bearer the pathway's caller lookup presents.
        bland:              _hasInt('BLAND_API_KEY'),
        blandWebhook:       _hasInt('BLAND_WEBHOOK_SECRET'),
        thursdayLookup:     _hasInt('THURSDAY_LOOKUP_TOKEN'),
        // Voice transcription — Groq Whisper (dictate, Voice Intelligence,
        // call center, voice memo); nothing calls Deepgram any more.
        deepgram:           _hasInt('DEEPGRAM_API_KEY'),
        groq:               _hasInt('GROQ_API_KEY'),
        // Live store prices (supplier price ledger slice 6, functions/price-retail-check.js).
        serpapi:            _hasInt('SERPAPI_API_KEY'),
        apify:              _hasInt('APIFY_API_TOKEN'),
        // Healthchecks.io dead-man's-switch for every scheduled function
        // (integrations/heartbeat.js; runbooks/HEALTHCHECKS-SETUP.md).
        healthchecks:       _hasInt('HEALTHCHECKS_PING_KEY')
      },
      rateLimitProvider: rateLimitProvider(),
      // D.3 — runbook reference so the admin readout points at the
      // rotation procedure instead of requiring the rep to dig through
      // the repo.
      rotationRunbook: 'https://github.com/jdealtia-sys/nobigdealwithjoedeal.com/blob/main/documentation/runbooks/SECRET_ROTATION.md'
    };
  }
);

// ═══════════════════════════════════════════════════════════════
// flagStatus — READ-ONLY readout of the feature flags the deployed functions
// are actually running with (2026-10-13, Jo: "we need to figure out how to
// see the prod flags"). Replaces `gcloud run services describe` from a laptop.
//
// Same gate as integrationStatus (admin / company_admin) plus the platform
// owner (NBD_OWNER_UID). Returns ONLY registry rows (functions/flags-registry.js):
// name, effective value, ON/OFF/PAUSED, meaning, doc, and — when the deployed
// source still carries functions/.env.<project> — what that file says, so a
// `gcloud --update-env-vars` override shows up as drift. Names containing
// KEY/SECRET/TOKEN/PASSWORD are never returned and values are short plain
// words only (safeValue). Writes nothing anywhere.
// ═══════════════════════════════════════════════════════════════
exports.flagStatus = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 10,
    memory: '256MiB',
  },
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Sign in required');
    }
    const callerRole = (request.auth.token && request.auth.token.role) || '';
    const isOwner = !!process.env.NBD_OWNER_UID && request.auth.uid === process.env.NBD_OWNER_UID;
    if (!isOwner && !['admin', 'company_admin'].includes(callerRole)) {
      throw new HttpsError('permission-denied', 'Owner or admin access required');
    }
    const R = require('../flags-registry');
    let fileText = null;
    try {
      const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || 'nobigdeal-pro';
      fileText = require('fs').readFileSync(require('path').join(__dirname, '..', '.env.' + project), 'utf8');
    } catch (_) { fileText = null; }   // file not in the deployed bundle — drift unknown, not an error
    return R.buildResponse(process.env, fileText, { revision: process.env.K_REVISION });
  }
);

// ═══════════════════════════════════════════════════════════════
// integrationAvailability — the non-admin-safe subset of integrationStatus.
//
// requestMeasurement / lookupParcel (the callers of requireConfigured() in
// docs/pro/js/integrations-client.js; e-sign left it with BoldSign on
// 2026-10-04 — in-house signing needs no vendor key) need
// to know whether their own gating provider is configured, but they run for
// EVERY rep, not just admin/company_admin. integrationStatus is deliberately
// admin-gated (H-06, above) to stop a free-tier caller from enumerating the
// full security posture (Turnstile/Upstash/Sentry/Slack/webhook secrets).
// This callable is the fix for the client-side short-circuit that used to
// fake an empty status for non-admins instead of ever calling the server:
// it exposes ONLY the handful of booleans those three callers actually gate
// on, to any signed-in caller, and nothing H-06 restricts.
// ═══════════════════════════════════════════════════════════════
exports.integrationAvailability = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 10,
    memory: '256MiB',
    secrets: [
      _intSecrets.INSTANTROOFER_API_KEY,
      _intSecrets.SOLAR_API_KEY,
      _intSecrets.REGRID_API_TOKEN
    ]
  },
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Sign in required');
    }
    require('../crew-guard').assertNotCrew(request.auth.token);
    // No role check by design — this is the point of the callable: every
    // authenticated rep, not just admin/company_admin, needs this to light
    // up their own Auto-measure / parcel-lookup buttons.
    return {
      // Which named provider is active per category — an env-var selection
      // (functions/integrations/_shared.js PROVIDERS), not a secret.
      // requestMeasurement() reads providers.measurement to know which of
      // the `configured` keys below gates its own call.
      providers: {
        measurement: _intProviders.measurement,
        parcel: _intProviders.parcel
      },
      configured: {
        instantroofer: _hasInt('INSTANTROOFER_API_KEY'),
        // requestMeasurement() gates on configured[providers.measurement], so
        // the solar|auto values need their own keys here or the button refuses.
        solar:         _hasInt('SOLAR_API_KEY'),
        auto:          _hasInt('SOLAR_API_KEY') || _hasInt('INSTANTROOFER_API_KEY'),
        regrid:        _hasInt('REGRID_API_TOKEN')
      }
    };
  }
);

// ═════════════════════════════════════════════════════════════
// submitPublicLead — C-3 gated write path for the four public forms
// (guide, contact, estimate, storm_alert). Replaces the previous
// unauthenticated direct-Firestore-create, which had no rate limit
// and could be mass-fired at Firestore's list price for ~$2/M writes.
//
// Defenses:
//   - (NOT App Check — see the option block below for why it is absent and
//     why it never worked here. This line used to claim it rejected calls
//     without an attestation token; it did not.)
//   - httpRateLimit: per-IP 20/min — plenty for a human on a form,
//     enough to stop a single-box 1000 rps attack cold.
//   - Origin allowlist via CORS_ORIGINS matches only the two public
//     domains. Browsers refuse to send the request otherwise.
//   - Honeypot field 'nbd_hp' (legacy 'website' still checked): bots
//     fill every field; real forms leave it empty. Non-empty → silent
//     200 with no Firestore write. Renamed 2026-08-05 — a honeypot
//     NAMED 'website' matches browser URL-autofill heuristics, which
//     could fill it on a real form and silently drop the lead.
//   - Per-shape validation + hard size caps.
//   - Generic 200 response with opaque id so enumerating invalid
//     payloads gives no side-channel.
// ═════════════════════════════════════════════════════════════
// M-04: explicit per-kind allowlist for optional fields. The previous
// pass-through loop accepted ANY string field ≤500 chars from the
// request body and wrote it into Firestore under that key, which
// let an attacker stuff arbitrary keys (e.g. `leadScore`, `qualified`,
// `assignedTo`) into a guide_leads doc. Default posture is strict —
// only marketing-attribution UTMs + HTTP referrer pass through; add
// to the allowlist deliberately when a real need appears.
const PUBLIC_LEAD_OPTIONAL_DEFAULTS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'referrer',
  // Referral-code self-redemption: a friend who was texted a customer's
  // personal code (e.g. JOHN-AB12) can enter it on any public form. It flows
  // through lead-bridge onto the CRM lead as `redeemReferralCode`, where the
  // onReferralLeadWrite trigger resolves it and credits the $100 bonus on
  // close. Capped short below (maxLen.referralCode) on every kind.
  'referralCode'
];

// Intake answers every SERVICE-REQUEST form now asks (2026-09-30, Jo: "make
// sure we do capture all info needed"). Enum-checked after the optional loop
// (see INTAKE_ENUMS); free-text ones are length-capped like any optional.
// The lists live in public-lead-intake-spec.js since 2026-10-03, shared with
// updatePublicLeadIntake (the /estimate thank-you screen saves them AFTER the
// lead) so both paths accept exactly the same answers.
const { INTAKE_OPTIONAL, INTAKE_MAXLEN, INTAKE_ENUMS } = require('../public-lead-intake-spec');
// Kinds that are a homeowner asking for work (not a list signup): these carry
// the intake answers, may attach photos (public-lead-photos.js), and are
// flagged when they arrive without an address.
const SERVICE_KINDS = ['contact', 'estimate', 'inspect', 'free_roof'];

const PUBLIC_LEAD_KINDS = {
  guide: {
    collection: 'guide_leads',
    required: ['name', 'email', 'source'],
    maxLen:   { name: 200, email: 200, source: 200 },
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS],
    // Email-marketing consent (2026-10-16): the free playbook form's OPTIONAL
    // "also email me tips" checkbox. Asking for the guide is not consent to
    // anything beyond the guide itself; this records the extra yes, stamped
    // with the wording version below (pro-prospects-logic.js).
    boolOptional: ['emailConsent']
  },
  // "Email me this guide" on the homeowner guides (2026-11-26). Email only, no
  // phone. `guide` must be a slug from guide-copy-logic.js GUIDES (checked
  // below, with the email shape); guideCopyEmail sends the one copy and
  // lead-bridge files a cold CRM lead. emailConsent = the optional "also email
  // me storm tips" box (storm-tips-email.js reads it, dark until Joe turns it
  // on). zip is optional (2026-11-26): it lets a storm-tips send target the
  // people near a real storm; a bad one is refused below.
  guide_copy: {
    collection: 'guide_copy_requests',
    required: ['email', 'guide', 'source'],
    maxLen:   { email: 200, guide: 80, source: 200, zip: 10 },
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS, 'zip'],
    boolOptional: ['emailConsent']
  },
  contact: {
    collection: 'contact_leads',
    required: ['firstName', 'phone', 'source'],
    // The NBD homepage contact form AND tenant microsite quote forms (e.g. Oaks
    // /sites/oaks) post lastName/email/address/zip/service/message alongside the
    // required fields. They're optional (older callers may omit them) and
    // allowlisted below so they persist and flow into the CRM lead via
    // lead-bridge — incl. `address`, so a bridged contact lead isn't blank in
    // the pipeline. (M-04: deliberate, bounded expansion.)
    maxLen:   { firstName: 200, lastName: 200, phone: 30, email: 200, address: 500, zip: 10, service: 200, message: 1500, source: 200 },
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS, 'lastName', 'email', 'address', 'zip', 'service', 'message'],
    // TCPA consent (2026-10-03): the homepage form and the on-page quick form
    // (quick-lead-form.js) gate submit on the consent checkbox and post it.
    // Tenant microsites that post nothing simply store no record.
    boolOptional: ['tcpaConsent']
  },
  estimate: {
    collection: 'estimate_leads',
    required: ['address', 'source'],
    // The /estimate instant-estimator funnel posts its own contact +
    // selection fields (firstName/lastName/phone/email, service/roofType/
    // timeline) and event tags (type/requestType — e.g. 'email_estimate_request',
    // which estimate-email.js sends on). Previously these were silently
    // stripped by the strict allowlist. (M-04: deliberate, bounded expansion.)
    // 2026-11-17 (repo sweep M3): the preformatted plain-text estimateSummary
    // is NO LONGER accepted. It was emailed back as written, signed by Joe, to
    // any address. The email request now posts a bounded structured
    // `emailEstimate` (see emailEstimate below) and the server writes the text.
    maxLen:   {
      address: 500, source: 200, firstName: 200, lastName: 200, phone: 30,
      email: 200, service: 200, roofType: 50, timeline: 50, type: 50,
      requestType: 50, estimateStage: 20
    },
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS, 'firstName', 'lastName', 'phone', 'email', 'service', 'roofType', 'timeline', 'type', 'requestType', 'estimateStage'],
    // The "Email My Estimate" request's structured estimate (service, whole-
    // dollar tier/range bounds, roof size), sanitized by
    // estimate-email-logic.js sanitizeEmailEstimate; anything else is dropped.
    emailEstimate: true,
    // TCPA consent (2026-09-04). The funnel has always POSTED this — see the
    // comment at docs/assets/js/inline/4053149b2f.js:772 promising the record
    // is "audit-ready and the SMS-ack trigger can rely on it" — but it is a
    // BOOLEAN, and the optional loop below drops every non-string. It was
    // therefore silently discarded on every submission and no estimate lead
    // has ever carried it. Declared here as a boolean so the express-written-
    // consent record actually persists and lead-alert's SMS ack can gate on
    // it instead of inferring consent from the collection name.
    // phoneVerified (R5-9-4, 2026-10-06): what the browser says about the OTP
    // step. Stored for context only and labelled "reported by form" in the
    // CRM note: nothing server-side checks it, so nothing may rely on it.
    boolOptional: ['tcpaConsent', 'phoneVerified'],
    // ballpark (R5-9-4): the funnel posts the range it SHOWED the homeowner
    // as `ballpark: { min, max }`; stored as bounded whole-dollar
    // ballparkMin/ballparkMax (see sanitizeBallpark). The big `estimateData`
    // blob is still NOT allowlisted: it is an unbounded nested object posted
    // only on follow-up event docs the bridge skips, and estimateSummary
    // already carries its plain-text form for the email path.
    ballpark: true,
    // Coordinates (2026-09-06). The funnel has ALWAYS posted these — the
    // wizard geocodes the address at step 1 and puts `lat`/`lon` in the
    // submitted leadData — but they are NUMBERS, and the optional loop below
    // drops every non-string, so no estimate lead has ever carried them. They
    // are what the roof measurement is keyed on (Instant Roofer locates the
    // building from a point, not an address), so without them every web lead
    // would need a second, worse geocode server-side.
    numOptional: { lat: { min: -90, max: 90 }, lon: { min: -180, max: 180 } }
  },
  storm: {
    collection: 'storm_alert_subscribers',
    required: ['name', 'phone', 'zip', 'source'],
    maxLen:   { name: 200, phone: 30, zip: 10, source: 200, concern: 80 },
    exact:    { zip: 5 },
    // `concern` = the homeowner's qualification answer (e.g. "already have
    // damage — waiting on insurance") — persisted so that hot signal isn't
    // silently dropped. `active` is set server-side via serverDefaults (never
    // trusted from the client): the storm-alert cron in sms-functions.js
    // queries .where('active','==',true), so a subscriber created without it
    // would be invisible to every alert send.
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS, 'concern'],
    // TCPA consent (2026-10-03): /storm-alerts now gates signup on the same
    // express-written-consent checkbox as /roof-check (then /storm-check) and posts its value.
    boolOptional: ['tcpaConsent'],
    serverDefaults: { active: true }
  },
  // "One Free Roof a Year" giveaway entries. Nominator can be the
  // homeowner themselves or a neighbor / family member. Story is the
  // free-text pitch for why this homeowner should win.
  free_roof: {
    collection: 'free_roof_entries',
    required: ['nomineeName', 'phone', 'address', 'story', 'source'],
    maxLen:   {
      nomineeName: 200, phone: 30, email: 200, address: 500,
      story: 1500, source: 200, nominatorName: 200, nominatorRelation: 100,
      category: 50
    },
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS, 'email', 'nominatorName', 'nominatorRelation', 'category']
  },
  // /inspect public form (printed QR pieces → free inspection request).
  // Photos themselves aren't uploaded through this gateway — the form
  // submits photo metadata (count + filenames) so Joe knows to ask the
  // homeowner for them at the call.
  inspect: {
    collection: 'inspect_leads',
    required: ['name', 'phone', 'address', 'source'],
    maxLen:   {
      name: 200, phone: 30, address: 500, email: 200,
      story: 1500, source: 200, photoNames: 2000
    },
    optional: [...PUBLIC_LEAD_OPTIONAL_DEFAULTS, 'email', 'story', 'photoCount', 'photoNames'],
    // TCPA consent (2026-09-04, handoff item 6). Three of the four forms that
    // post this kind — /storm-check, /roof-score, /storm-report, merged into
    // /roof-check on 2026-11-25 — gate their
    // submit on an express-written-consent checkbox and now POST its value;
    // /inspect has no checkbox and posts nothing, so its documents carry no
    // field and the send-time gate refuses to text them (no_stored_consent).
    // Declared as a boolean here for the same reason as `estimate`: the
    // string-only optional loop dropped it silently.
    boolOptional: ['tcpaConsent'],
    // Coordinates (2026-10-06). /storm-report (now /roof-check) already geocodes the address to
    // build the report; it now posts that point so stormReportEmail can find
    // the SAME server-built report (public_cache/storm_*) for the measured-
    // gust line, and lead-bridge carries it onto the CRM lead (lat/lng) like
    // estimate leads. Range-checked; 0/0 dropped by the shared loop below.
    numOptional: { lat: { min: -90, max: 90 }, lon: { min: -180, max: 180 } }
  }
};

// Bound the shared `referralCode` optional to a short cap on every kind (codes
// are ~12 chars; the redemption trigger validates + uppercases). Without a
// per-key maxLen the optional-field loop would fall back to the generic 500.
for (const spec of Object.values(PUBLIC_LEAD_KINDS)) { spec.maxLen.referralCode = 32; }
for (const k of SERVICE_KINDS) {
  const spec = PUBLIC_LEAD_KINDS[k];
  spec.optional = spec.optional.concat(INTAKE_OPTIONAL.filter((f) => !spec.optional.includes(f)));
  Object.assign(spec.maxLen, INTAKE_MAXLEN);
  spec.numOptional = Object.assign({}, spec.numOptional || {}, { photoCount: { min: 0, max: 10 } });
}

const { verifyTurnstile, turnstilePosture } = require('../integrations/turnstile');
// Daily lead-gateway probe (2026-11-26): who may use probe mode.
const LeadProbe = require('../lead-probe-auth');
const { SECRETS: INT_SECRETS } = require('../integrations/_shared');

// Collapse an IPv6 address to its /64 prefix for rate-limiting, so a single
// IPv6 allocation can't rotate through its 2^64 addresses to bypass the per-IP
// cap. IPv4 (no ':') and anything unparseable pass through unchanged — exact
// canonicalisation isn't needed, only a stable per-customer bucket.
// Public form text never carries markup (names, addresses, messages, UTMs).
// Drop < and > at the door so a web-form lead can't smuggle HTML into the
// CRM — defence in depth behind the client-side escaping (security audit
// 2026-09-29 found the Cmd-K palette rendering web-form names raw).
function noAngle(s) { return String(s).replace(/[<>]/g, ''); }

// Over-cap optional FREE TEXT (R5-9-5, 2026-10-06). The optional loop used to
// drop an over-length message/story outright while the visitor saw success,
// so a homeowner's long description vanished. These keys are prose a person
// typed, so they are cut to the cap with a visible marker instead. Every other
// optional (email, phone, zip, enums, selects, UTMs, codes) keeps the strict
// drop, because a truncated structured value would be wrong, not shorter.
const TRUNCATE_FREE_TEXT = ['message', 'story'];
const TRUNCATED_MARK = '… [truncated]';
function truncateFreeText(v, max) {
  let keep = Math.max(0, max - TRUNCATED_MARK.length);
  // Never split a surrogate pair (an emoji) at the cut.
  const c = v.charCodeAt(keep - 1);
  if (c >= 0xD800 && c <= 0xDBFF) keep -= 1;
  return v.slice(0, keep) + TRUNCATED_MARK;
}

// The /estimate ballpark (R5-9-4): accepts the posted `ballpark: {min,max}`
// (or flat ballparkMin/ballparkMax). Both must be finite, 0 <= min <= max,
// max > 0 (the funnel's {0,0} "not computed yet" default is not a range) and
// max <= BALLPARK_MAX. Rounded to whole dollars. Anything else → {} (dropped;
// an optional answer never fails the lead).
const BALLPARK_MAX = 1000000;
function sanitizeBallpark(body) {
  const b = body || {};
  const bp = (b.ballpark && typeof b.ballpark === 'object' && !Array.isArray(b.ballpark))
    ? b.ballpark : { min: b.ballparkMin, max: b.ballparkMax };
  const num = (v) => ((typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) ? Number(v) : NaN);
  const lo = num(bp.min), hi = num(bp.max);
  if (!isFinite(lo) || !isFinite(hi)) return {};
  if (lo < 0 || hi <= 0 || lo > hi || hi > BALLPARK_MAX) return {};
  return { ballparkMin: Math.round(lo), ballparkMax: Math.round(hi) };
}

function rateLimitIpKey(ip) {
  const s = String(ip || '');
  if (s.indexOf(':') === -1) return s; // IPv4 / empty — unchanged
  const head = s.split('%')[0];        // strip any zone id
  const sides = head.split('::');
  let groups;
  if (sides.length === 2) {
    const left = sides[0] ? sides[0].split(':') : [];
    const right = sides[1] ? sides[1].split(':') : [];
    const fill = Array(Math.max(0, 8 - left.length - right.length)).fill('0');
    groups = left.concat(fill, right);
  } else {
    groups = head.split(':');
  }
  return groups.slice(0, 4).join(':') + '::/64';
}

exports.submitPublicLead = onRequest(
  {
    cors: CORS_ORIGINS,        // same origin allowlist used by claudeProxy
    // NO enforceAppCheck here — deliberately, twice over. (1) It would be
    // dead config: firebase-functions v2 `onRequest` IGNORES the option
    // (it's onCall-only; verified in the SDK source — HttpsOptions carries
    // it but only the callable wrapper reads it). A previous revision set
    // `enforceAppCheck: true` with a comment claiming App Check "sits in
    // front", which was never true and misled security review. (2) Even
    // done manually it would be wrong: this is the PUBLIC homeowner quote
    // form on tenant microsites — anonymous browsers with no App Check
    // provider. The real protections, all below in the handler body:
    // per-IP rate limit (IPv6 /64-keyed), Turnstile when configured
    // (fail-closed on verifier error), honeypot, strict field validation
    // (M-04 allowlist), and the CORS origin allowlist above.
    secrets: [INT_SECRETS.TURNSTILE_SECRET],
    maxInstances: 20,
    concurrency: 80,
    timeoutSeconds: 15,
    memory: '256MiB'
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    // Per-IP rate limit — the single most important gate. 20/min/IP.
    // A human filling a form takes >10s; a spam script fires faster.
    // Key on the IPv6 /64 prefix (IPv4 unchanged) so one IPv6 allocation can't
    // rotate addresses to bypass the cap. This gate is currently load-bearing:
    // App Check isn't enforcing and Turnstile passes through unless both
    // TURNSTILE_SECRET and TURNSTILE_REQUIRED=true are set (integrations/turnstile.js).
    try {
      await enforceRateLimit('publicLead:ip', rateLimitIpKey(clientIp(req)), 20, 60_000);
    } catch (e) {
      if (e && e.rateLimited) {
        res.set('Retry-After', '60');
        res.status(429).json({ error: 'Rate limit exceeded' });
        return;
      }
      // Limiter backend error → fall back to the original helper, which fails
      // open to the Firestore limiter rather than dropping a legitimate lead.
      if (!(await httpRateLimit(req, res, 'publicLead:ip', 20, 60_000))) return;
    }

    // Probe mode (2026-11-26, web-leads outage follow-up 5; lead-probe-auth.js,
    // lead-gateway-probe.js). The daily leadGatewayProbe cron proves a real
    // submit would succeed: every gate below runs as usual (per-IP limit,
    // Turnstile posture, kind + field + phone validation) and the probe is
    // answered just before anything is stored, read or counted. Only this
    // project's own runtime service account may use it; a request that merely
    // claims to be the probe is refused here, after the per-IP limit (so a
    // flood of forged probes is capped like any other caller).
    let probe = false;
    if (LeadProbe.isProbeRequest(req)) {
      const pv = await LeadProbe.verifyProbeCaller(req);
      if (!pv.ok) {
        logger.warn('submitPublicLead: probe refused', { reason: pv.reason });
        res.status(403).json({ error: 'Verification failed', reason: 'probe-auth' });
        return;
      }
      probe = true;
    }

    // Turnstile verification (if configured). Fail closed on verifier
    // error. No-op passthrough when TURNSTILE_SECRET is unset so dev
    // environments still work.
    // A server cannot solve a challenge, so the probe checks Turnstile's
    // POSTURE (the 2026-10-13 stub-secret failure; a wrong secret) instead.
    const turnstile = probe ? await turnstilePosture() : await verifyTurnstile(
      (req.body && req.body.turnstileToken) || '',
      clientIp(req)
    );
    if (!turnstile.ok) {
      res.status(403).json({ error: 'Verification failed', reason: turnstile.reason });
      return;
    }

    const body = req.body || {};
    const kind = typeof body.kind === 'string' ? body.kind : '';
    const spec = PUBLIC_LEAD_KINDS[kind];
    if (!spec) {
      // Opaque error: same shape as success so an attacker can't
      // enumerate valid kinds without also fetching a real response.
      res.status(400).json({ error: 'Invalid submission' });
      return;
    }

    // Honeypot — real humans never fill this. Pretend success. Trip on ANY
    // truthy value, not just a non-empty STRING: a bot sending website:true or
    // website:["x"] (non-string) slipped past the old `typeof === 'string'`
    // check and submitted as if legitimate.
    // 2026-08-05 (audit P6): the live field is now `nbd_hp` — a field NAMED
    // `website` matches Chromium's URL-autofill heuristic, so browser autofill
    // could fill the honeypot on a real homeowner's form and silently drop the
    // lead. The legacy `website` key stays checked indefinitely: new pages no
    // longer render an input by that name (autofill can't populate what isn't
    // there), so any request still carrying a non-empty `website` is a stale
    // cached page (HTML max-age≤300, decaying) or a bot replaying the old shape.
    // The probe body carries a honeypot sentinel, so a gateway WITHOUT probe
    // mode (deploy skew) pretends success and stores nothing; a verified probe
    // has it removed here and the honeypot check still runs on the rest.
    const hpKey = ['nbd_hp', 'website'].find(
      (k) => body[k] != null && String(body[k]).length > 0 &&
        !(probe && k === 'nbd_hp' && body[k] === LeadProbe.PROBE_SENTINEL)
    );
    if (hpKey) {
      // No raw IP in logs (PII, security batch 2026-10-03): the network
      // prefix (/24 for IPv4, /64 for IPv6) is enough to spot a bot wave.
      const _ipRaw = String(clientIp(req) || '');
      const ipPrefix = _ipRaw.indexOf(':') === -1
        ? _ipRaw.split('.').slice(0, 3).join('.') + (_ipRaw ? '.0/24' : '')
        : rateLimitIpKey(_ipRaw);
      logger.info('submitPublicLead: honeypot tripped', { kind, key: hpKey, ipPrefix });
      res.status(200).json({ success: true });
      return;
    }

    // Per-shape validation.
    const data = {};
    // The website's message box (2026-12-29) asks for a phone OR an email, and a
    // message. Only its own source may leave the phone out, and only when a real
    // email came instead; every other contact form still needs a phone.
    const messageBox = isMessageBox(spec.collection, body);
    if (messageBox && !(typeof body.message === 'string' && body.message.trim())) { res.status(400).json({ error: 'Invalid submission' }); return; }
    const emailInstead = messageBox && !body.phone && require('../guide-copy-logic').isValidEmail(body.email);
    for (const key of spec.required) {
      if (key === 'phone' && emailInstead) continue;
      const val = body[key];
      if (typeof val !== 'string') { res.status(400).json({ error: 'Invalid submission' }); return; }
      const max = spec.maxLen[key] || 200;
      if (val.length === 0 || val.length > max) { res.status(400).json({ error: 'Invalid submission' }); return; }
      if (spec.exact && spec.exact[key] != null && val.length !== spec.exact[key]) {
        res.status(400).json({ error: 'Invalid submission' }); return;
      }
      data[key] = noAngle(val);
    }

    // M-04: optional fields are a per-kind allowlist (UTMs + referrer
    // today). Keys outside the allowlist are silently dropped — we
    // do NOT 400 on extras because benign callers paste the whole
    // query string from a landing page.
    for (const key of (spec.optional || [])) {
      const v = body[key];
      if (typeof v !== 'string') continue;
      // Per-field cap when the kind declares one (e.g. a 1500-char message),
      // else a conservative 500-char default. Over-cap → drop (not 400):
      // an optional field should never fail an otherwise-valid submission.
      // Free text (message/story) is cut to the cap with a marker instead.
      const max = (spec.maxLen && spec.maxLen[key]) || 500;
      if (v.length === 0) continue;
      if (v.length > max) {
        if (!TRUNCATE_FREE_TEXT.includes(key)) continue;
        data[key] = noAngle(truncateFreeText(v, max));
        continue;
      }
      data[key] = noAngle(v);
    }

    // M-04 addendum (2026-09-04): boolean consent fields. Kept as its own
    // strict loop rather than loosening the string loop above — that loop's
    // `typeof v !== 'string'` guard IS the M-04 hardening and must stay.
    // Only keys the kind declares in boolOptional are considered, only real
    // booleans (or their exact string forms, for form-encoded callers) are
    // accepted, and an ABSENT key writes nothing: no record must ever be
    // stamped `false` merely because a caller did not mention the field.
    // A missing consent field and a stored `false` mean different things and
    // the send-time gate treats both as "do not text", so this stays honest
    // in either direction.
    for (const key of (spec.boolOptional || [])) {
      const parsed = TCPA.parseSubmittedConsent(body[key]);
      if (parsed !== undefined) data[key] = parsed;
    }

    // Numeric optionals (2026-09-06), same shape as boolOptional and for the
    // same reason: the string loop's `typeof v !== 'string'` guard is the M-04
    // hardening and must stay. Only keys the kind declares are considered,
    // each is range-checked, and 0/0 (the classic "geocode failed" value) is
    // rejected rather than stored as a real point in the Gulf of Guinea.
    for (const key of Object.keys(spec.numOptional || {})) {
      const raw = body[key];
      if (raw === null || raw === undefined || raw === '') continue;
      const n = Number(raw);
      if (!isFinite(n)) continue;
      const range = spec.numOptional[key];
      if (n < range.min || n > range.max) continue;
      data[key] = n;
    }
    if (data.lat === 0 && data.lon === 0) { delete data.lat; delete data.lon; }
    if (spec.ballpark) Object.assign(data, sanitizeBallpark(body));
    // "Email My Estimate" (repo sweep 2026-11-17, M3; estimate-email.js sends
    // only what these allow):
    //   - the structured estimate, bounded (a bad one is dropped: the email
    //     then goes out without numbers, it is never built from free text);
    //   - turnstileVerified, set HERE and only when a configured Turnstile
    //     check really passed (the passthrough when no secret is set does not
    //     count, and the client can't send the key: it is on no allowlist);
    //   - 3 requests per IP (/64) per day. Over it the doc is still stored, so
    //     the lead is never lost, but marked so the email is not sent. A
    //     limiter error fails open, like the per-IP gate above.
    if (!probe && spec.emailEstimate && data.type === 'email_estimate_request') {
      const ee = EstimateEmailLogic.sanitizeEmailEstimate(body.emailEstimate);
      if (ee) data.emailEstimate = ee;
      if (turnstile.configured === true && turnstile.ok === true) data.turnstileVerified = true;
      try {
        await enforceRateLimit('estimateEmail:ip', rateLimitIpKey(clientIp(req)), 3, 24 * 60 * 60 * 1000);
      } catch (e) {
        if (e && e.rateLimited) data.estimateEmailIpLimited = true;
      }
    }
    // Enum-valued intake answers: anything off-list is dropped, never stored.
    for (const [k, allowed] of Object.entries(INTAKE_ENUMS)) {
      if (data[k] != null && !allowed.includes(data[k])) delete data[k];
    }
    // Address is required on every service form (2026-09-30). The pages
    // enforce it; the server FLAGS a missing one instead of refusing, so a
    // stale cached page (or a tenant microsite not yet updated) never loses a
    // homeowner's lead. Tighten to a hard requirement once caches have turned.
    if (SERVICE_KINDS.includes(kind) && !data.address) data.missingAddress = true;

    // Phone (M4, 2026-10-15): when a phone is on the lead — required on
    // contact / inspect / storm / free_roof, optional on estimate — it must be
    // a US/Canada number: 10 digits, or 11 with a leading 1 (the same
    // formatPhone rule the OTP sender uses). Every public form already enforces
    // this before submit (tests/lead-form-phone-contract.test.js), so a 400
    // here only meets a script or a stale page. An ABSENT/empty optional phone
    // is fine: the optional loop above never stores an empty string. The
    // submitted string is stored as typed, as before.
    if (data.phone != null && !formatPhone(data.phone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit US phone number.', field: 'phone' });
      return;
    }

    // Guide copy (2026-11-26): the only thing this kind does is email a
    // published PDF, so a bad address or an unknown guide is refused here
    // rather than stored as a request that can never be sent.
    if (kind === 'guide_copy') {
      const GC = require('../guide-copy-logic');
      if (!GC.isValidEmail(data.email)) {
        res.status(400).json({ error: 'Please enter a valid email address.', field: 'email' });
        return;
      }
      if (!GC.isGuideSlug(data.guide)) { res.status(400).json({ error: 'Invalid submission' }); return; }
      if (data.zip != null && data.zip !== '') {
        const zip = require('../storm-tips-logic').cleanZip(data.zip);
        if (!zip) { res.status(400).json({ error: 'Please enter a 5-digit ZIP code, or leave it blank.', field: 'zip' }); return; }
        data.zip = zip;
      } else {
        delete data.zip;
      }
    }

    // Probe answer: every gate passed. Nothing below runs for it (no started-
    // estimate update, no tenant registry read, no flood/duplicate bucket, no
    // Firestore add, so no lead, CRM bridge, text or email).
    if (probe) {
      logger.info('submitPublicLead: probe ok', { kind, turnstileConfigured: turnstile.configured === true });
      res.status(200).json({ success: true, probe: true, kind, turnstile: turnstile.configured === true ? 'configured' : 'passthrough' });
      return;
    }

    // /estimate step-1 save (2026-11-14, Joe). A create may say it is a
    // STARTED estimate and nothing else: 'completed' is only ever reached by
    // updating a started lead below, so a client cannot mint a "finished" lead.
    const _stageIn = data.estimateStage;
    delete data.estimateStage;
    if (kind === 'estimate' && _stageIn === 'started') data.estimateStage = 'started';

    // Updating that started lead (a step-1 change, or finishing at step 5):
    // the request has passed every gate above (rate limit, Turnstile,
    // honeypot, the same field validation as a create) and carries the
    // one-time grant from the step-1 save. Refused (expired, already finished,
    // not an estimate grant...) → fall through and create, as before: a lost
    // token must never lose a lead. functions/estimate-funnel.js.
    if (kind === 'estimate' && EstimateFunnel.isLeadToken(body.leadToken)) {
      const up = await EstimateFunnel.applyEstimateUpdate(getFirestore(), {
        token: body.leadToken,
        stage: body.estimateStage === 'completed' ? 'completed' : 'started',
        data,
        shown: body.tcpaConsentShown,
        ip: clientIp(req),
        referer: req.headers && (req.headers.referer || req.headers.referrer),
        FieldValue,
        log: logger,
      });
      if (up.ok) {
        logger.info('submitPublicLead: started estimate updated', { kind, id: up.id, stage: body.estimateStage === 'completed' ? 'completed' : 'started', crm: up.crm });
        res.status(200).json({ success: true, id: up.id, updated: true });
        return;
      }
      logger.warn('submitPublicLead: started estimate not updated — creating instead', { kind, reason: up.reason });
    }

    // Trust-but-tag: server-only fields the client can't spoof.
    data.ip = clientIp(req);
    data.userAgent = String(req.headers['user-agent'] || '').slice(0, 200);
    data.createdAt = FieldValue.serverTimestamp();
    // TCPA consent RECORD (2026-10-03): when, which disclosure version, which
    // page, which IP — server-stamped, so the browser cannot backdate it.
    // Empty unless tcpaConsent is exactly true (tcpa-consent.consentRecord).
    Object.assign(data, TCPA.consentRecord({
      consent: data.tcpaConsent,
      kind,
      referer: req.headers && (req.headers.referer || req.headers.referrer),
      source: data.source,
      shown: body.tcpaConsentShown,
      ip: data.ip,
      at: FieldValue.serverTimestamp(),
    }));
    // Email consent RECORD for the playbook form: server-stamped time and the
    // exact wording version, only when the box was ticked.
    if (kind === 'guide' && data.emailConsent === true) {
      data.emailConsentAt = FieldValue.serverTimestamp();
      data.emailConsentVersion = require('../pro-prospects-logic').EMAIL_CONSENT_VERSION;
    }
    if (kind === 'guide_copy' && data.emailConsent === true) {
      data.emailConsentAt = FieldValue.serverTimestamp();
      data.emailConsentVersion = require('../guide-copy-logic').STORM_TIPS_CONSENT_VERSION;
    }
    // Per-kind server-set defaults (never trusted from the client). storm sets
    // active:true so the storm-alert cron's .where('active','==',true) actually
    // matches form signups — the client `active` field is intentionally dropped.
    Object.assign(data, spec.serverDefaults || {});

    // Multi-tenant tag (Phase C support): a tenant microsite declares which
    // tenant a public lead belongs to via `companyId`. lead-alert.js routes
    // the alert to that tenant. NBD's main forms pass none → undefined →
    // lead-alert falls back to Joe (byte-identical to today). The id is
    // sanitised AND validated against the companies registry, so a lead can
    // only be tagged to a REAL tenant (the registry read runs only when a
    // companyId was supplied — NBD's path is unchanged, no extra read).
    // Follow-on: migrate the Oaks microsite off the separate marketing
    // project so its leads flow through here too.
    // Case-PRESERVING validation. companies/{id} is keyed by the Firebase
    // Auth uid (createCompany/provisioning.js), which is case-sensitive
    // mixed-case alphanumerics — lowercasing here mangled every real tenant
    // id so the registry read below missed, the tag was dropped, and the
    // lead misrouted to Joe instead of the tenant. Match the same charset
    // as public-site.js KEY_RE; the legacy 'oaks' slug is already lowercase
    // so it still matches. Reject (clear) anything with disallowed chars
    // rather than silently stripping them into a different, wrong id.
    let _cid = String((body.companyId != null ? body.companyId : '') || '').trim();
    if (_cid && !/^[A-Za-z0-9_-]{1,64}$/.test(_cid)) _cid = '';
    if (_cid) {
      try {
        const known = await getFirestore().collection('companies').doc(_cid).get();
        if (!known.exists) _cid = '';
      } catch (_) { _cid = ''; }
    }
    if (_cid) data.companyId = _cid;

    // P5 indirection (tenant-lifecycle audit, resolved 2026-08-06): the
    // tenant microsite now tags leads with its public `siteKey` — the slug
    // when one is configured — instead of round-tripping the tenant's
    // Firebase uid through the client. Resolved with the SAME resolver the
    // site-config endpoint uses (doc id OR siteSlug, active-status check),
    // and the RESOLVED id — never the client's string — is what persists.
    // This is strictly harder to abuse than the legacy companyId tag above:
    // an inactive tenant stops resolving here. When both keys arrive (the
    // ≤5-min cache-skew window between an old template and the new API),
    // the server-resolved siteKey wins. siteKey itself is not in any field
    // allowlist, so it never persists raw. Resolution failure only drops
    // the tag (lead still lands, routed to the default pipeline) — a
    // tagging problem must never lose a homeowner's lead.
    let _skey = String((body.siteKey != null ? body.siteKey : '') || '').trim();
    if (_skey && !/^[A-Za-z0-9_-]{1,64}$/.test(_skey)) _skey = '';
    if (_skey) {
      try {
        const hit = await resolveCompanyByKey(getFirestore(), _skey);
        if (hit) data.companyId = hit.companyId;
      } catch (_) { /* tag drop only */ }
    }

    // Flood + repeat guard (M1, 2026-10-15; functions/public-lead-guard.js).
    // NBD's own leads skip every alert cap in lead-alert.js and this endpoint's
    // only gate is 20/min per IP, so an IP-rotating script could page Joe all
    // day. Decided here, after the tenant tag is final: a repeat phone within
    // 24h is stored as duplicateLead (no alerts); past
    // PUBLIC_LEAD_ALERT_DAILY_CAP (default 75) alert-eligible leads a day for
    // one company, the lead is still stored but alerts pause, after ONE
    // "volume unusually high" notice. Never refuses a lead; a limiter outage
    // leaves the lead unmarked (fail open).
    Object.assign(data, await LeadGuard.classifyPublicLead({
      collection: spec.collection, data, enforce: enforceRateLimit, env: process.env, log: logger,
    }));

    try {
      const ref = await getFirestore().collection(spec.collection).add(data);
      // turnstileTokenPresent (2026-09-06): the ONLY way to know, before
      // TURNSTILE_SECRET is set, that real visitors are actually producing
      // tokens. Setting the secret while the client is silently tokenless
      // 403s 100% of public leads, so the rollout is: deploy the site key →
      // watch this field go true on live traffic → only then set the secret.
      // Boolean only — a token is a credential and never gets logged.
      logger.info('submitPublicLead', {
        kind, id: ref.id,
        turnstileTokenPresent: !!(body && body.turnstileToken),
        turnstileConfigured: turnstile.configured === true
      });
      // Photos (2026-09-30): a one-time upload grant for this submission, only
      // when the page says the homeowner picked photos. Never blocks the lead.
      // wantsFollowUp (2026-10-03): the /estimate funnel asks its optional
      // "help Joe prepare" questions on the thank-you screen, AFTER the lead
      // exists; the same 60-minute grant authorises that one follow-up
      // (updatePublicLeadIntake) and any photos picked there.
      let photoToken = null;
      const _wants = (v) => v === true || v === 'true';
      if (SERVICE_KINDS.includes(kind) && (_wants(body.wantsPhotos) || _wants(body.wantsFollowUp))) {
        try {
          photoToken = await require('../public-lead-photos')._internal.mintPhotoGrant(getFirestore(), {
            collection: spec.collection, publicId: ref.id, companyId: data.companyId || null,
          });
        } catch (e) { logger.warn('submitPublicLead: photo grant failed', { kind, err: e.message }); }
      }
      res.status(200).json(Object.assign({ success: true, id: ref.id }, photoToken ? { photoToken } : {}));
    } catch (e) {
      logger.error('submitPublicLead error', { kind, err: e.message });
      res.status(500).json({ error: 'Submission failed' });
    }
  }
);

// Test seam (2026-09-30): the per-kind field specs, read-only use in tests.
exports._publicLeadSpec = { PUBLIC_LEAD_KINDS, SERVICE_KINDS, INTAKE_OPTIONAL, INTAKE_ENUMS, TRUNCATE_FREE_TEXT, TRUNCATED_MARK, sanitizeBallpark };
