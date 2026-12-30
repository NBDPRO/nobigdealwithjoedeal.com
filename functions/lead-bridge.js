/**
 * functions/lead-bridge.js — public lead → CRM pipeline bridge (Phase C, H-1).
 * ═══════════════════════════════════════════════════════════════
 *
 * Fixes the live-QA H-1 finding: public-form submissions land in the
 * per-kind public collections (contact_leads / estimate_leads /
 * inspect_leads / free_roof_entries) but never reached the CRM `leads`
 * pipeline, so the owner had to re-enter them by hand from the alert email.
 *
 * These onCreate triggers mirror each high-intent public lead into the
 * tenant's `leads` collection so it shows up in the pipeline (stage "New",
 * source "Website — …"). Purely ADDITIVE — runs alongside lead-alert.js
 * (which still emails/texts) and does NOT touch submitPublicLead. The one
 * thing it writes to a public collection is the alias `attachedLeadId` on a
 * request it attached to an existing customer (recordAttach below). A bridge
 * failure never blocks intake or the alert.
 *
 * Routing is tenant-aware: the lead's validated companyId resolves to that
 * tenant's owner (companies/{companyId}.ownerId). NBD's main forms pass no
 * companyId → the lead is mirrored to the tenant-zero owner (Joe), so NBD
 * is byte-identical. Writes go through the admin SDK (bypasses rules) since
 * a public submit has no authenticated user.
 *
 * Idempotent: the mirrored doc uses a deterministic id derived from the
 * source (collection + source doc id), so a re-delivered trigger create()s
 * a no-op instead of a duplicate lead.
 */

'use strict';

const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
// Modular FieldValue import — FieldValue is undefined under
// the emulator runtime (see emulator-qa notes); the modular path works in
// both prod and emulator.
const { FieldValue } = require('firebase-admin/firestore');

const L = require('./lead-bridge-logic');
const { INTAKE_OPTIONAL } = require('./public-lead-intake-spec');
const { createLeadWithCustomerId } = require('./customer-id-mint');
const CM = require('./customer-match');
const CMLogic = require('./customer-match-logic');
const { ALIAS_FIELD } = require('./lead-bridge-alias');

// Tenant-zero (NBD) owner uid — Joe / jonathandeal459@gmail.com. Matches the
// uid in set-jd-claims.js (companyId == uid solo convention). Overridable via
// env for emulator/test runs. Public NBD forms pass no companyId, so an
// untagged lead mirrors to this owner — byte-identical to today's NBD.
const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

const BRIDGE_COLLECTIONS = Object.keys(L.BRIDGE_KINDS);

// A request attached to an existing customer has no card at its bridge id, so
// say where it went: the thank-you answers, photos, estimate finish and push
// link follow `attachedLeadId` (lead-bridge-alias.js). A photo uploaded before
// this ran stays as it was written: its leadId has to keep agreeing with its
// Storage path (lead-artifact-paths.photoObjectUid), so it is not re-pointed;
// uploadPublicLeadPhoto waits for the alias instead (resolveCrmLeadSettled).
// A public doc that is gone is skipped (update() would not create one); any
// Firestore error throws so the trigger retries (attachToExisting is
// idempotent, the redelivery only re-records).
async function recordAttach(db, collection, sourceId, leadId) {
  const pubRef = db.collection(collection).doc(String(sourceId));
  if (!(await pubRef.get()).exists) {
    logger.warn('leadBridge: attached, but the public request is gone — no alias recorded', { collection, sourceId, leadId });
    return;
  }
  await pubRef.update({ [ALIAS_FIELD]: String(leadId) });
}

async function bridgeToCrm(collection, data, sourceId) {
  data = data || {};
  const db = getFirestore();

  // Estimator follow-up events (results/CTA/email-request) are enrichment
  // on an already-bridged lead, not new leads — without this skip a single
  // completed funnel mirrored up to 4 duplicate pipeline cards.
  if (L.isFollowUpEvent(collection, data)) {
    logger.info('leadBridge: follow-up event doc — not a new lead, skipping', { collection, sourceId, type: data.type });
    return;
  }

  // Resolve the lead's tenant owner. companyId was validated against the
  // companies registry by submitPublicLead before it was stamped.
  const companyId = data.companyId ? String(data.companyId) : '';
  let companyDoc = null;
  if (companyId) {
    try {
      const snap = await db.collection('companies').doc(companyId).get();
      companyDoc = snap.exists ? (snap.data() || {}) : null;
    } catch (e) {
      // R4-7-6 (2026-10-06): a failed lookup used to fall through to "no
      // owner → skip", dropping the lead for good. Throw so the trigger
      // retries (retry: true below).
      logger.error('leadBridge: company lookup failed — will retry', { companyId, err: e && e.message });
      throw e;
    }
  }

  const target = L.resolveBridgeTarget(companyId, companyDoc, { nbdOwnerUid: NBD_OWNER_UID });
  if (!target) {
    // Known tenant but no resolvable owner (e.g. companies/{id}.ownerId
    // unset). Never guess an owner — leave the public lead + alert as-is.
    logger.warn('leadBridge: no owner resolvable — skipping CRM mirror', { collection, sourceId, companyId });
    return;
  }

  const id = L.bridgeDocId(collection, sourceId);
  const leadDoc = L.mapPublicLeadToLead({
    collection, sourceId, data,
    ownerUid: target.ownerUid,
    companyId: target.companyId,
  });
  leadDoc.createdAt = FieldValue.serverTimestamp();
  // When the lead reached us (speed to lead, 2026-12-16): the source record's own
  // time, only when it holds a real one (lead-bridge-logic.js bridgeReceivedAt).
  const receivedAt = L.bridgeReceivedAt(collection, data);
  if (receivedAt) leadDoc.receivedAt = receivedAt;
  leadDoc.stageStartedAt = FieldValue.serverTimestamp();
  // updatedAt on create too (2026-10-06). Every other lead writer stamps it
  // (CRM saves, thursday.js, calcom.js); the bridge did not, so 60 of NBD's 76
  // 'new' cards had none. Readers that order or filter by updatedAt then
  // treated them as never touched: the agent MCP's list_leads sorted them to
  // the bottom and cut them off its 50-row page, so the office sweep reported
  // two fresh Thumbtack leads as "no CRM card", and stale_days skipped them.
  leadDoc.updatedAt = FieldValue.serverTimestamp();

  // The shared customer check (customer-match.js, Jo 2026-12-15) replaces the
  // phone-only Thumbtack check of 2026-10-03, and now covers every bridged
  // form too: email, a real phone (main or alternate; a Thumbtack 669 proxy
  // only corroborates), the street address with near spellings, and full name
  // + ZIP when either side has no street. One strong match → the request is
  // added to that customer and no card is created. A possible match → the card
  // is created but held for review (dupReview). A failed lookup creates the
  // card as before (a duplicate beats a lost lead). Every decision is logged.
  const match = await CM.findCustomerMatch(db, {
    companyId: target.companyId, ownerUid: target.ownerUid,
    probe: Object.assign({ id }, leadDoc),
  });
  const logMeta = { companyId: target.companyId, source: 'bridge:' + collection, sourceRef: collection + '/' + sourceId };
  // A request that already has its own card (the delivery that made it is being
  // redelivered, after a rep typed a matching customer in) stays on that card:
  // attaching now would orphan it, since the thank-you answers, photos and the
  // finish follow the alias. create() below is then the idempotent
  // ALREADY_EXISTS no-op. A failed read throws before any write, so the trigger
  // retries.
  if (match.decision === 'attach' && (await db.collection('leads').doc(id).get()).exists) {
    logger.info('leadBridge: the request already has its own card — not attaching it to another customer', { collection, sourceId, leadId: id, matchedLeadId: match.leadId });
    match.decision = 'create';
  }
  if (match.decision === 'attach') {
    let attached = false;
    // The started-estimate line of this request names it: the customer's card can hold several.
    const attachDoc = Object.assign({}, leadDoc, {
      notes: String(leadDoc.notes || '').split('\n').map((line) => (line === L.STARTED_ESTIMATE_NOTE ? L.startedEstimateNoteFor(sourceId) : line)).join('\n'),
    });
    try {
      const r = await CM.attachToExisting(db, match.leadId, attachDoc, { sourceId, label: leadDoc.source });
      await CM.recordDecision(db, match, logMeta);
      logger.info('leadBridge: request added to the existing customer', {
        collection, sourceId, leadId: match.leadId, attached: r.attached, reasons: match.reasons,
      });
      attached = true;
    } catch (e) {
      logger.warn('leadBridge: attach failed, creating a new lead', { collection, sourceId, leadId: match.leadId, err: e && e.message });
      match.decision = 'create';
      match.error = 'attach failed: ' + (e && e.message);
    }
    if (attached) {
      // Outside the try above: a failed alias write must retry this trigger, not make a second card.
      await recordAttach(db, collection, sourceId, match.leadId);
      return;
    }
  }
  if (match.decision === 'review') {
    Object.assign(leadDoc, CMLogic.reviewFlag(match, { source: 'bridge:' + collection, nowIso: new Date().toISOString() }));
  }

  try {
    // create() (not set()) so a re-delivery hits ALREADY_EXISTS instead of
    // overwriting a lead the rep may have already edited. The customerId is
    // minted in the same transaction (customer-id-mint.js) — failure-tolerant.
    const { customerId } = await createLeadWithCustomerId(db, db.collection('leads').doc(id), leadDoc, { nbdOwnerUid: NBD_OWNER_UID });
    await CM.recordDecision(db, match, Object.assign({ newLeadId: id }, logMeta));
    logger.info('leadBridge: mirrored public lead into CRM', {
      collection, sourceId, leadId: id, companyId: target.companyId, ownerUid: target.ownerUid, customerId,
    });
  } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(e.message || ''))) {
      logger.info('leadBridge: CRM lead already exists — idempotent skip', { collection, sourceId, leadId: id });
    } else {
      // R4-7-6 (2026-10-06): rethrow. This used to log and swallow with no
      // retry, so one transient Firestore error and the homeowner's request
      // never reached the board. create() with the fixed id is idempotent, so
      // a retried delivery cannot duplicate the lead.
      logger.error('leadBridge: CRM mirror failed — will retry', { collection, sourceId, err: e && e.message });
      throw e;
    }
  }
}

const TRIGGER_OPTS = {
  region: 'us-central1',
  maxInstances: 10,
  memory: '256MiB',
  timeoutSeconds: 30,
  // R4-7-6: redeliver on a thrown error (bridgeToCrm is idempotent).
  retry: true,
};

// With retry on, a permanent error would be redelivered for up to 7 days.
// Past a day, stop retrying and say so loudly: the public lead and its alert
// email are still there for a manual add.
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
function tooOldToRetry(event, collection) {
  const t = event && event.time ? Date.parse(event.time) : NaN;
  if (Number.isFinite(t) && Date.now() - t > RETRY_WINDOW_MS) {
    logger.error('leadBridge: giving up after 24h of retries — add this lead by hand', {
      collection, sourceId: event.params && event.params.leadId, eventTime: event.time,
    });
    return true;
  }
  return false;
}

// The thank-you answers (public-lead-photos.js _applyIntake) are merged onto
// the public doc AFTER it is created. When the bridge is slow or retrying,
// _applyIntake finds no CRM card yet (crm:false, crmIntakePending) and the
// event payload here is the doc as it was at create time, so the answers and
// the referral code never reached the card and the $100 referral credit was
// lost (repo sweep 2026-11-17, #18 review). Re-read the doc when the bridge
// actually runs and take ONLY those answer fields the create-time data lacks;
// everything else stays exactly the create-time data. A failed re-read keeps
// the old behaviour.
const INTAKE_ANSWER_KEYS = INTAKE_OPTIONAL.concat(['story', 'email', 'referralCode']);
async function withLateIntake(snap) {
  const data = Object.assign({}, snap.data() || {});
  try {
    if (!snap.ref || typeof snap.ref.get !== 'function') return data;
    const fresh = await snap.ref.get();
    const f = fresh && fresh.exists ? (fresh.data() || {}) : {};
    let added = 0;
    for (const k of INTAKE_ANSWER_KEYS) {
      if ((data[k] == null || data[k] === '') && f[k] != null && f[k] !== '') { data[k] = f[k]; added++; }
    }
    if (added) logger.info('leadBridge: carried late thank-you answers onto the card', { added });
  } catch (e) {
    logger.warn('leadBridge: re-read for late answers failed — using create-time data', { err: e && e.message });
  }
  return data;
}

function onLeadCreated(collection) {
  return async (event) => {
    const snap = event.data;
    if (!snap) return;
    if (tooOldToRetry(event, collection)) return;
    await bridgeToCrm(collection, await withLateIntake(snap), event.params && event.params.leadId);
  };
}

// Storm bridge — CONDITIONAL. Most storm signups are a marketing list (the
// 'hail' default), so we only mirror the deliberate high-intent concerns
// (insurance / wind / general) into the pipeline. Mirrors onStormAlert's gate
// in lead-alert.js via the same shared HIGH_INTENT_STORM_CONCERNS set, so the
// lead that pages Joe is the same lead that lands in his pipeline.
function onStormBridge() {
  return async (event) => {
    const snap = event.data;
    if (!snap) return;
    if (tooOldToRetry(event, 'storm_alert_subscribers')) return;
    const data = snap.data() || {};
    if (!L.shouldBridgeStorm(data)) {
      logger.info('leadBridge: storm signup is list-only (no high-intent concern) — not bridging', { concern: data.concern });
      return;
    }
    await bridgeToCrm('storm_alert_subscribers', data, event.params && event.params.leadId);
  };
}

// Thumbtack bridge — CONDITIONAL on the payload not being a test delivery.
// Thumbtack's "Test this webhook" button fires a tagged test lead at every
// enabled webhook on the profile. Storing it is useful (the delivery is
// auditable in thumbtack_leads); mirroring it into the pipeline is not — a test
// card is indistinguishable from a real one once you're looking at the kanban,
// and Joe would chase a customer who doesn't exist.
function onThumbtackBridge() {
  return async (event) => {
    const snap = event.data;
    if (!snap) return;
    if (tooOldToRetry(event, 'thumbtack_leads')) return;
    const data = snap.data() || {};
    if (data.isTest) {
      logger.info('leadBridge: Thumbtack test delivery — stored, not bridged', {
        sourceId: event.params && event.params.leadId,
      });
      return;
    }
    await bridgeToCrm('thumbtack_leads', data, event.params && event.params.leadId);
  };
}

// IMPORTANT: each export assigns onDocumentCreated(...) DIRECTLY (not via a
// makeTrigger() wrapper). The CI auto-deploy builds its --only allowlist by
// grepping `^exports.<name> = (onRequest|onCall|onDocumentCreated|...)` in
// .github/workflows/firebase-deploy.yml. A `= makeTrigger(...)` RHS does NOT
// match, so a wrapper-exported trigger is silently dropped from the deploy
// (the same latent gap that quietly keeps lead-alert.js's makeTrigger exports
// off the CI auto-deploy — they only ship via a manual full `firebase deploy`).
// Keep the RHS a literal factory call so a push to main actually deploys these.
exports.leadBridgeContact  = onDocumentCreated({ ...TRIGGER_OPTS, document: 'contact_leads/{leadId}' },     onLeadCreated('contact_leads'));
exports.leadBridgeEstimate = onDocumentCreated({ ...TRIGGER_OPTS, document: 'estimate_leads/{leadId}' },    onLeadCreated('estimate_leads'));
exports.leadBridgeInspect  = onDocumentCreated({ ...TRIGGER_OPTS, document: 'inspect_leads/{leadId}' },      onLeadCreated('inspect_leads'));
exports.leadBridgeFreeRoof = onDocumentCreated({ ...TRIGGER_OPTS, document: 'free_roof_entries/{leadId}' }, onLeadCreated('free_roof_entries'));
exports.leadBridgeStorm    = onDocumentCreated({ ...TRIGGER_OPTS, document: 'storm_alert_subscribers/{leadId}' }, onStormBridge());
exports.leadBridgeGuideCopy = onDocumentCreated({ ...TRIGGER_OPTS, document: 'guide_copy_requests/{leadId}' }, onLeadCreated('guide_copy_requests'));
exports.leadBridgeThumbtack = onDocumentCreated({ ...TRIGGER_OPTS, document: 'thumbtack_leads/{leadId}' }, onThumbtackBridge());
exports.leadBridgeYelp = onDocumentCreated({ ...TRIGGER_OPTS, document: 'yelp_leads/{leadId}' }, onLeadCreated('yelp_leads')); // a test delivery is never stored (yelp.js)

// Exposed for tests / wiring sanity.
exports._bridgeCollections = BRIDGE_COLLECTIONS;
