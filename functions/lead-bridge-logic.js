/**
 * functions/lead-bridge-logic.js — pure (firebase-free) logic for the
 * public-lead → CRM-pipeline bridge (Phase C, H-1 fix).
 *
 * Split out from lead-bridge.js so it can be unit-tested with zero deps
 * (no firebase-admin / functions runtime). The trigger file owns the
 * Firestore I/O; everything here is a pure function of its inputs.
 *
 * The problem (H-1): submitPublicLead writes public-form submissions into
 * per-kind collections (contact_leads, estimate_leads, inspect_leads,
 * free_roof_entries). The CRM pipeline reads the `leads` collection
 * (rules scope reads to `userId == auth.uid`). Nothing copied public
 * leads into `leads`, so they never reached the pipeline — the owner only
 * learned of them by email. This module maps a public lead onto a CRM
 * `leads` doc and resolves which tenant/owner it belongs to.
 *
 * Tenant model:
 *   - NBD (tenant zero): public forms pass NO companyId → owner is the
 *     tenant-zero uid; solo convention => companyId == owner uid.
 *   - A tenant microsite passes a validated companyId (submitPublicLead
 *     checks it against the companies registry) → owner is
 *     companies/{companyId}.ownerId, or the companyId itself when the id
 *     is a uid (solo tenant). If no owner is resolvable, the caller skips
 *     the mirror (never guesses an owner — that would leak a lead into the
 *     wrong pipeline or none at all).
 */

'use strict';

const { phoneDigits10 } = require('./phone-utils');
const { stateFromAddress } = require('./ky-insurance-law');
const { signCodeOfSubmission } = require('./yard-sign-code-logic');

// Public kinds that become CRM pipeline leads. contact / estimate / inspect /
// free_roof bridge UNCONDITIONALLY. storm bridges CONDITIONALLY — only the
// high-intent concerns (see shouldBridgeStorm); the bulk of storm signups are
// a marketing LIST, not pipeline leads. `guide` (download) is a list-builder,
// never bridged. label matches lead-alert's KIND_LABEL so the CRM `source`
// reads the same as the alert subject.
const BRIDGE_KINDS = {
  contact_leads:           { kind: 'contact',   label: 'Contact form' },
  estimate_leads:          { kind: 'estimate',  label: 'Instant Estimate' },
  inspect_leads:           { kind: 'inspect',   label: 'Inspection / Storm tool' },
  free_roof_entries:       { kind: 'free_roof', label: 'Free Roof entry' },
  storm_alert_subscribers: { kind: 'storm',     label: 'Storm Alert' },
  // "Email me this guide" (2026-11-26): email only, a cold lead. It has no
  // lead-alert trigger, so nothing pages Joe; the card is for seeing who reads what.
  guide_copy_requests:     { kind: 'guide_copy', label: 'Guide copy' },
  // Thumbtack webhook pushes (integrations/thumbtack.js). NOT a website form —
  // see EXTERNAL_SOURCE_LABEL below for why its `source` is spelled differently.
  thumbtack_leads:         { kind: 'thumbtack', label: 'Thumbtack' },
  // New Yelp leads, through Zapier (integrations/yelp.js, 2026-12-27).
  yelp_leads:              { kind: 'yelp', label: 'Yelp' },
};

// Collections whose leads arrive from an EXTERNAL marketplace rather than an
// NBD web form. Their CRM `source` must read as the channel itself ("Thumbtack")
// — not "Website — Thumbtack" — because channel attribution is what the lead
// scorecard buckets on, and a mislabelled source silently credits paid
// marketplace spend to the website. `webLead` stays false for the same reason.
const EXTERNAL_SOURCE_COLLECTIONS = ['thumbtack_leads', 'yelp_leads'];

// Storm-form "What are you most concerned about?" values. 'hail' is the form's
// PRE-SELECTED default (passive newsletter intent), so it is NOT a deliberate
// signal. The other three are an explicit pick = a homeowner reporting real
// damage = a hot lead worth both an alert (lead-alert.js) AND a CRM pipeline
// card (the storm bridge). Single source of truth so alert + bridge can't drift.
const HIGH_INTENT_STORM_CONCERNS = ['insurance', 'wind', 'general'];

// The website's message box (docs/assets/js/message-box.js, 2026-12-29): a contact lead whose source is
// 'message-box:<page>'. Joe's terms: it saves a lead and nothing answers by itself. So no automatic email or
// text goes to the sender (lead-alert.js, lead-followup.js), whatever the automation switches say; and an email
// alone is enough to send one (submitPublicLead), where the other contact forms need a phone.
const MESSAGE_BOX_LABEL = 'Message box';
function isMessageBox(collection, data) {
  return collection === 'contact_leads' && /^message-box:/.test(String((data || {}).source || ''));
}

// Human labels for the concern field (mirrors lead-alert.js CONCERN_LABEL) so
// the bridged pipeline card's note reads in plain English.
const STORM_CONCERN_LABEL = {
  hail:      'Hail damage to roof',
  wind:      'Wind damage',
  general:   'General severe weather',
  insurance: 'Already has damage — waiting on insurance',
};

// Free Roof "Which fits best?" values → the labels the form shows
// (docs/free-roof/index.html #fr-category). Unknown values are shown raw.
const FREE_ROOF_CATEGORY_LABEL = {
  veteran:      'Veteran / Military Family',
  widow:        'Widow / Single Parent',
  fixed_income: 'Fixed Income / Disability',
  denied_claim: 'Insurance Denied a Claim',
  other:        'Other',
};
function freeRoofCategoryLabel(v) {
  const s = String(v == null ? '' : v).trim();
  return FREE_ROOF_CATEGORY_LABEL[s] || s;
}

// The /estimate ballpark the homeowner was SHOWN ("$12,000–$18,500"), or ''
// when the stored pair is missing or not a sane range. The gateway already
// bounds these; this re-checks so an old or hand-written doc can't render junk.
function ballparkText(data) {
  data = data || {};
  if (data.ballparkMin == null || data.ballparkMax == null) return '';
  const lo = Number(data.ballparkMin), hi = Number(data.ballparkMax);
  if (!isFinite(lo) || !isFinite(hi) || lo < 0 || hi <= 0 || lo > hi) return '';
  const f = (n) => '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return f(lo) + '–' + f(hi);
}

// Should this storm_alert_subscribers doc become a CRM lead? Only when the
// homeowner deliberately flagged real damage (not the hail default).
function shouldBridgeStorm(data) {
  const concern = String((data || {}).concern || '').toLowerCase();
  return HIGH_INTENT_STORM_CONCERNS.indexOf(concern) !== -1;
}

// Firebase Auth uids are 28-char alphanumeric strings. A tenant whose
// companyId looks like a uid is a solo operator (companyId == uid), so the
// owner is the companyId itself. A short slug like 'oaks' is NOT a uid and
// requires an explicit companies/{id}.ownerId.
function looksLikeUid(s) {
  return typeof s === 'string' && /^[A-Za-z0-9]{20,}$/.test(s);
}

// Resolve { ownerUid, companyId } for a public lead, or null when no owner
// can be safely determined (caller then skips the CRM mirror).
//   companyId   — the lead's (already-validated) tenant tag, or '' for NBD.
//   companyDoc  — companies/{companyId} data, or null if absent/unread.
//   opts.nbdOwnerUid — tenant-zero owner uid (NBD default when untagged).
function resolveBridgeTarget(companyId, companyDoc, opts) {
  opts = opts || {};
  const nbdOwnerUid = opts.nbdOwnerUid || null;
  companyId = companyId ? String(companyId) : '';

  // Untagged → NBD (tenant zero). Solo convention: companyId == owner uid,
  // matching every in-app NBD lead (userId == companyId == Joe's uid).
  if (!companyId) {
    if (!nbdOwnerUid) return null;
    return { ownerUid: nbdOwnerUid, companyId: nbdOwnerUid };
  }

  // Tenant-tagged. Prefer the company doc's explicit owner.
  const ownerId = companyDoc && (companyDoc.ownerId || companyDoc.ownerUid);
  if (ownerId) return { ownerUid: String(ownerId), companyId };

  // Solo tenant whose companyId IS their uid (no separate company doc).
  if (looksLikeUid(companyId)) return { ownerUid: companyId, companyId };

  // Tenant is known (submitPublicLead validated it) but has no resolvable
  // owner uid (e.g. companies/oaks.ownerId not set yet). Skip — do not guess.
  return null;
}

// Deterministic CRM doc id so a re-delivered trigger can't create a second
// lead for the same public submit (idempotency via create()-or-skip).
function bridgeDocId(collection, sourceId) {
  return String(collection) + '__' + String(sourceId);
}

// The /estimate funnel saves follow-up EVENT docs (results shown, CTA
// click, email request) into estimate_leads alongside the initial lead
// save. Each event carries a `type` tag; the initial save has none.
// Bridging the events too gave the owner up to 4 duplicate "New" pipeline
// cards per completed funnel. Known event types are skipped; an UNKNOWN
// future type still bridges (fail-open — never silently drop a possible
// lead). estimate-email.js still fires on email_estimate_request docs.
const ESTIMATE_EVENT_TYPES = ['estimate_result', 'cta_click', 'email_estimate_request'];
function isFollowUpEvent(collection, data) {
  return collection === 'estimate_leads' &&
    ESTIMATE_EVENT_TYPES.indexOf(String((data || {}).type || '')) !== -1;
}

// Started estimates (2026-11-14, Joe): the /estimate funnel now saves the lead
// when the homeowner taps Continue on step 1 (name, phone, address), marked
// estimateStage 'started', and the finished funnel updates that same lead to
// 'completed' (submitPublicLead's leadToken path, estimate-funnel.js). Only the
// server writes the field (submitPublicLead accepts 'started' on a create and
// nothing else). Joe decided NO automatic message goes to a lead that has not
// finished: lead-alert skips both homeowner acks for it and lead-followup skips
// it, whatever the automation switches say. A legacy lead (no field) is a
// finished one, as before.
const ESTIMATE_STAGE_STARTED = 'started';
const ESTIMATE_STAGE_COMPLETED = 'completed';
function isStartedEstimate(collection, data) {
  return collection === 'estimate_leads' && String((data || {}).estimateStage || '') === ESTIMATE_STAGE_STARTED;
}
// The first line of a started lead's CRM note. Removed again, exactly, when
// the homeowner finishes (estimate-funnel.js).
const STARTED_ESTIMATE_NOTE = 'Started an estimate on the website and has not finished it yet (left after the first step). No message was sent to them.';
// The same line for a request attached to a customer's existing card
// (lead-bridge.js): that card can hold several open estimates, so each line
// carries its request id and a finish finds and removes only its own.
const startedEstimateNoteFor = (sourceId) => STARTED_ESTIMATE_NOTE + ' [request ' + String(sourceId || '') + ']';

// What the homeowner picked in the estimator, as CRM note lines. Shared by the
// bridge (a lead saved finished) and the finish update (a started lead).
function estimateContextLines(data) {
  data = data || {};
  const out = [];
  const ctx = [];
  if (data.service) ctx.push(String(data.service) + (data.roofType ? ' (' + String(data.roofType) + ')' : ''));
  if (data.timeline) ctx.push('timeline: ' + String(data.timeline));
  if (ctx.length) out.push('Instant Estimate — ' + ctx.join(' · '));
  const shown = ballparkText(data);
  if (shown) out.push('Shown ' + shown + ' (the site\'s ballpark range)');
  // Client-reported only: the browser says the OTP step passed. Nothing on
  // the server checks it, so it is labelled as such and never relied on.
  if (data.phoneVerified === true) out.push('Phone verified by text code (reported by form)');
  return out;
}

// Best-effort name split: the public kinds carry a single `name` (or
// `nomineeName`), except `contact` which already has firstName.
function splitName(data) {
  data = data || {};
  if (data.firstName) {
    return { firstName: String(data.firstName), lastName: String(data.lastName || '') };
  }
  const raw = String(data.name || data.nomineeName || '').trim();
  if (!raw) return { firstName: '(Web lead)', lastName: '' };
  const parts = raw.split(/\s+/);
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

// The intake answers as CRM note lines. Shared by the bridge (answers that
// arrive WITH the lead) and updatePublicLeadIntake (answers the /estimate
// thank-you screen adds AFTER it), so both read the same on the card.
function intakeNoteLines(data) {
  data = data || {};
  const out = [];
  if (data.scheduling === 'calendar') out.push('Scheduling: booking a time on the calendar');
  else if (data.scheduling === 'contact_me') out.push('Scheduling: asked to be contacted to set a time');
  if (data.bestTime) out.push('Best time to reach: ' + String(data.bestTime));
  if (data.insuranceClaim) out.push('Insurance claim: ' + ({ yes: 'yes', no: 'no', not_sure: 'not sure' }[data.insuranceClaim] || String(data.insuranceClaim)));
  if (data.howHeard) out.push('Heard about us: ' + String(data.howHeard));
  return out;
}

// What a typed address is missing (J-135 A10, 2026-12-30): the forms ask for a
// "Street address" and take one with no city, state or ZIP. Nothing is guessed
// or rewritten; the card just says what to ask for. A ZIP settles city and state.
// Any words after the ZIP are read as a country, however it is spelled (Lincoln,
// 2026-12-31), unless they name a street or a state: then it is a house number.
const ADDRESS_ZIP = /[\s,]\d{5}(?:-\d{4})?(?=[\s,;.]|$)([^\d]*)$/;
const TWO_ZIPS = /[\s,](\d{5})(?:-\d{4})?(?=[\s,;.])([^\d]*),\s*(\d{5})(?:-\d{4})?$/;
const NOT_A_COUNTRY = /\b(?:st|street|rd|road|ave|avenue|dr|drive|ln|lane|ct|court|blvd|way|pike|pkwy|parkway|cir|circle|pl|place|ter|terrace|trl|trail|hwy|highway|route|loop|run|square|OH|Ohio|KY|Kentucky|IN|Indiana)\b/i;
function addressNote(address) {
  const a = String(address || '').trim();
  const two = TWO_ZIPS.exec(a), end = ADDRESS_ZIP.exec(a);
  if (two && two[1] !== two[3] && !NOT_A_COUNTRY.test(two[2])) return '⚠ Two ZIP codes given. Ask which one is right';
  if (!a || (end && !NOT_A_COUNTRY.test(end[1])) || /^\d{5}$/.test(a)) return '';
  const missing = [];
  if (a.indexOf(',') === -1) missing.push('city');
  if (!stateFromAddress(a)) missing.push('state');
  missing.push('ZIP');
  return '⚠ Address looks incomplete. Ask for the ' + missing.join(', ').replace(/, ([^,]*)$/, ' and $1');
}
/** The address as they typed it; a ZIP they gave in its own box is kept after it. */
function typedAddress(data) {
  const a = String(data.address || '').trim(), z = String(data.zip || '').trim();
  if (!a) return z;
  return /^\d{5}(-\d{4})?$/.test(z) && a.indexOf(z.slice(0, 5)) === -1 ? a + ', ' + z : String(data.address);
}

// Map a public-form submission onto a CRM `leads` doc (minus the
// serverTimestamp fields, which the trigger adds so this stays pure).
function mapPublicLeadToLead(args) {
  args = args || {};
  const collection = args.collection;
  const data = args.data || {};
  const meta = BRIDGE_KINDS[collection] || { kind: collection, label: collection };
  const isExternal = EXTERNAL_SOURCE_COLLECTIONS.indexOf(collection) !== -1;
  const { firstName, lastName } = splitName(data);

  const notesParts = [];
  const story = data.story || data.message || data.details || '';
  // Quoted, so a rep's own notes added below it are never taken for the customer's words
  // (the customer page's Conversation reads it back: docs/pro/js/conversation-logic.js).
  if (story) notesParts.push(isMessageBox(collection, data) ? 'Message from them: “' + String(story) + '”' : String(story));
  if (data.nominatorName) {
    notesParts.push('Nominated by ' + data.nominatorName +
      (data.nominatorRelation ? ' (' + data.nominatorRelation + ')' : ''));
  }
  // Contact form "Service Needed" (estimate leads show service in their own
  // Instant Estimate line below, so it isn't repeated for them).
  if (data.service && collection !== 'estimate_leads') notesParts.push('Service: ' + String(data.service));
  if (collection === 'free_roof_entries') notesParts.push('"One Free Roof" giveaway entry');
  if (collection === 'free_roof_entries' && data.category) notesParts.push('Category: ' + freeRoofCategoryLabel(data.category));
  // Storm: surface the homeowner's damage concern so the rep sees WHY this
  // signup became a hot lead (only high-intent concerns reach the bridge).
  if (collection === 'storm_alert_subscribers') {
    const c = String(data.concern || '').toLowerCase();
    notesParts.push('Storm Alert signup — concern: ' + (STORM_CONCERN_LABEL[c] || c || 'unspecified'));
  }
  if (collection === 'guide_copy_requests') notesParts.push(...require('./guide-copy-logic').crmNoteLines(data));
  if (data.photoCount) notesParts.push('Homeowner attached ' + data.photoCount + ' photo(s) — see Photos');
  // Intake answers (2026-09-30).
  notesParts.push(...intakeNoteLines(data));
  if (data.missingAddress) notesParts.push('⚠ No address given — ask for it');
  const incomplete = data.address ? addressNote(typedAddress(data)) : '';
  if (incomplete) notesParts.push(incomplete);
  // Intake guard (2026-10-15, public-lead-guard.js): same phone already sent a
  // lead in the last 24h, so this one paged nobody.
  if (data.duplicateLead === true) notesParts.push('⚠ Repeat submission — same phone within 24h (no alert sent)');
  // Estimator context — so the pipeline card shows what the homeowner
  // actually asked for, not just a name and address. Fields are present
  // only post-M-04 allowlist expansion; older docs simply add no line.
  if (collection === 'estimate_leads') {
    if (isStartedEstimate(collection, data)) notesParts.unshift(STARTED_ESTIMATE_NOTE);
    notesParts.push(...estimateContextLines(data));
  }

  const doc = {
    userId: args.ownerUid,
    companyId: args.companyId,
    firstName: firstName,
    lastName: lastName,
    address: typedAddress(data),
    phone: String(data.phone || ''),
    // Normalized match key so an inbound SMS from this homeowner ties back
    // to this lead (incomingSMS queries leads by phoneDigits). See
    // functions/phone-utils.js.
    phoneDigits: phoneDigits10(data.phone),
    email: String(data.email || ''),
    // The canonical first-stage KEY plus its role (2026-10-03 data audit: 61
    // Thumbtack leads sat at the legacy display name 'New' with no stageRole).
    // The board normalises 'New' at read time, but the server classifies a
    // lead by its persisted stageRole first (stage-roles.js roleFor), and
    // every client stage write stamps both — so the bridge does too.
    stage: 'new',
    stageRole: 'new',
    status: 'new',
    // A request that came in on a yard sign's own code (2026-12-29) is a yard sign lead in the
    // source numbers. A sign printed with the shared code stays 'Website — …' as before.
    source: isExternal ? meta.label : (signCodeOfSubmission(data) ? 'Yard sign' : 'Website — ' + (isMessageBox(collection, data) ? MESSAGE_BOX_LABEL : meta.label)),
    // External sources (thumbtack.js) precompute a richer note than the generic
    // story/message/details assembly below can reach — prefer it when present.
    notes: (isExternal && data.notes) ? String(data.notes) : notesParts.join('\n'),
    // provenance + idempotency anchor
    webLead: !isExternal,
    publicLeadKind: meta.kind || collection,
    publicLeadCollection: collection,
    publicLeadId: String(args.sourceId || ''),
    // Attribution (2026-09-13). Every public form posts a page-level `source`
    // ('/inspect', '/roof-check', 'page-form:/areas/mason-oh', 'tenant-site:…')
    // that `source` above collapses into one kind label. Kept verbatim so a
    // lead-source count is one query, not a join back to the public
    // collection. `source` is unchanged (lead-alert and the scorecard key on
    // it). Cal.com leads carry sourcePage 'calcom:<event-slug>'
    // (integrations/calcom-logic.js).
    sourcePage: String(data.source || ''),
  };
  if (data.scheduling === 'calendar' || data.scheduling === 'contact_me') doc.schedulingPreference = data.scheduling;
  // Server-set by submitPublicLead only (the public collections deny client
  // writes). public-measure.js skips the paid roof measurement for it.
  if (data.duplicateLead === true) doc.duplicateLead = true;
  // A step-1 /estimate save (see isStartedEstimate): the card says so until
  // the homeowner finishes and estimate-funnel.js flips it to 'completed'.
  if (isStartedEstimate(collection, data)) doc.estimateStage = ESTIMATE_STAGE_STARTED;

  // Coordinates (2026-09-06). The /estimate wizard geocodes the address at
  // step 1 and the gateway now persists lat/lon on the public lead; carry
  // them onto the CRM lead under the repo's canonical names (`lat`/`lng` —
  // note the public form's `lon` becomes `lng` here; hail-cron.js tolerates
  // both spellings but nothing else writes the alternates, so do not spread
  // the drift). integrations/public-measure.js measures the roof off these,
  // and the map/heatmap layers stop having to re-geocode a bridged lead.
  const _lat = Number(data.lat), _lng = Number(data.lon != null ? data.lon : data.lng);
  if (isFinite(_lat) && isFinite(_lng) && Math.abs(_lat) <= 90 && Math.abs(_lng) <= 180
      && !(_lat === 0 && _lng === 0)) {
    doc.lat = _lat;
    doc.lng = _lng;
  }

  // Marketing attribution — only when the gateway passed it through.
  if (data.utm_source)   doc.utmSource = String(data.utm_source);
  if (data.utm_medium)   doc.utmMedium = String(data.utm_medium);
  if (data.utm_campaign) doc.utmCampaign = String(data.utm_campaign);
  if (data.referrer)     doc.referrer = String(data.referrer);

  // Referral-code self-redemption: a friend entered a customer's personal
  // code on the public form. Carry it onto the CRM lead (uppercased to match
  // the referrals-collection code format) so the onReferralLeadWrite trigger
  // can attribute it and credit the $100 bonus on close.
  // Strip to A-Z0-9- so the redeemed value matches the minted code format
  // exactly (internal spaces/punctuation would miss the exact-match lookup and
  // silently lose the referrer's $100).
  if (data.referralCode) doc.redeemReferralCode = String(data.referralCode).toUpperCase().replace(/[^A-Z0-9-]/g, '');

  // TCPA consent provenance (2026-09-04). The homeowner ticked the express-
  // written-consent box on the public form; carry that fact onto the CRM lead
  // so the proof lives where Jo actually looks, not only on the raw public-lead
  // document. Copied strictly (`=== true`) and only when present, so a lead
  // that never captured consent is silently absent rather than stamped false.
  //
  // Scope note, deliberately: NOTHING in the CRM reads this yet. The CRM's own
  // outbound texting is Jo hand-initiating a message to someone he is already
  // doing business with — a different consent posture from an automated ack —
  // and auto-blocking it on this flag would break his daily driver. This is the
  // audit record; gating CRM sends on it is a separate decision, not a
  // side effect of persisting the fact.
  if (data.tcpaConsent === true) {
    doc.tcpaConsent = true;
    // The consent record (2026-10-03): when / which disclosure / which page.
    // Copied as stored; the IP stays on the raw public-lead document only.
    for (const k of ['tcpaConsentAt', 'tcpaConsentText', 'tcpaConsentSource']) {
      if (data[k] != null) doc[k] = data[k];
    }
  } else if (data.tcpaConsent === false) {
    // C-7 (2026-10-13): the form's box was left UNCHECKED and the homeowner
    // submitted anyway. That is a stored DECLINE, and it must reach the CRM
    // lead: the server send gate (functions/sms-consent-declined.js) reads
    // `tcpaConsent === false` from the lead, and before this the bridge left
    // the field absent — so the gate had nothing to refuse on. Strictly the
    // boolean false: an absent field (a form that never asked) stays absent,
    // and no consent RECORD (at / text / source) is invented for a decline.
    doc.tcpaConsent = false;
  }

  // Per-lead acquisition cost (2026-09-20). Thumbtack's leadPrice (webhook
  // payload, thumbtack-logic.js normalizeLead) previously only reached the
  // CRM as a text line inside `notes` ("Lead cost: $51.96") — nothing wrote
  // the structured `leadCost` field lead-source-roi.js and expense-config.js's
  // DIRECT `lead_acquisition` category actually key on, so every Thumbtack
  // lead bridged after the one-off 09-06 backfill silently carried no
  // trackable cost until someone typed it in by hand. Scoped to EXTERNAL
  // sources only — leadPrice is Thumbtack's own field name, not something an
  // NBD web form sends. Never stamp a speculative 0 (mirrors the backfill
  // script's own rule): "no cost line" and "cost of $0" are different facts.
  if (isExternal && data.leadPrice != null) {
    const leadCostNum = parseFloat(String(data.leadPrice).replace(/[^0-9.]/g, ''));
    if (isFinite(leadCostNum) && leadCostNum > 0) doc.leadCost = leadCostNum;
  }

  return doc;
}

// ── Phone dedup for marketplace pushes (2026-10-03 data audit) ──────────────
// Thumbtack sends a fresh lead every time a homeowner re-requests or messages a
// new pro request, and the bridge minted a NEW pipeline card for each one: the
// same person showed up two or three times. For the EXTERNAL collections, a
// lead already in the same tenant with the same 10-digit phone is the same
// customer — attach the new request to it instead of creating another card.
// 2026-12-15: lead-bridge.js now runs the shared customer check
// (customer-match.js) for every collection; the attach patch moved there.
function dedupesByPhone(collection) {
  return EXTERNAL_SOURCE_COLLECTIONS.indexOf(collection) !== -1;
}

// When the lead reached us (speed to lead, 2026-12-16). The CRM card's own
// createdAt is the moment the bridge ran, which can be later than the moment
// the lead arrived (a retried trigger). The source record holds the real one:
// thumbtack_leads.receivedAt (Thumbtack's webhook delivery, thumbtack.js) and
// the website forms' createdAt (submitPublicLead's server time). Returned as
// stored, a Firestore Timestamp (or a Date). Anything else (a plain map, a
// string, a number, a pending sentinel) is not trusted: null, and the caller
// writes no receivedAt, so the CRM falls back to the card's createdAt. A time
// is never made up here.
function readableMoment(v) {
  if (!v || typeof v !== 'object') return false;
  let ms = 0;
  try {
    if (Object.prototype.toString.call(v) === '[object Date]') ms = v.getTime();
    else if (typeof v.toMillis === 'function') ms = v.toMillis();
  } catch (_) { return false; }
  return typeof ms === 'number' && isFinite(ms) && ms > 0;
}
function bridgeReceivedAt(collection, data) {
  const d = data || {};
  const order = EXTERNAL_SOURCE_COLLECTIONS.indexOf(collection) !== -1 ? ['receivedAt', 'createdAt'] : ['createdAt', 'receivedAt'];
  for (let i = 0; i < order.length; i++) {
    if (readableMoment(d[order[i]])) return d[order[i]];
  }
  return null;
}

module.exports = {
  bridgeReceivedAt,
  dedupesByPhone,
  BRIDGE_KINDS,
  EXTERNAL_SOURCE_COLLECTIONS,
  ESTIMATE_EVENT_TYPES,
  HIGH_INTENT_STORM_CONCERNS,
  STORM_CONCERN_LABEL,
  FREE_ROOF_CATEGORY_LABEL,
  freeRoofCategoryLabel,
  ballparkText,
  shouldBridgeStorm,
  isFollowUpEvent,
  isStartedEstimate,
  isMessageBox,
  estimateContextLines,
  ESTIMATE_STAGE_STARTED,
  ESTIMATE_STAGE_COMPLETED,
  STARTED_ESTIMATE_NOTE,
  startedEstimateNoteFor,
  looksLikeUid,
  resolveBridgeTarget,
  bridgeDocId,
  splitName,
  intakeNoteLines,
  mapPublicLeadToLead,
};
