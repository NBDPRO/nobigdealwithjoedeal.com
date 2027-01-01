/**
 * functions/care-plan.js — the Roof Care Plan (NBD's own homeowner
 * membership): checkout, Stripe webhook, and the CRM's invite/portal actions.
 *
 * SHIPS DARK. Nothing sells until CARE_PLAN_MODE is set (care-plan-logic.js
 * carePlanMode): 'test' = Jo's CRM invite links + the page with
 * ?preview=careplan; 'live' = the public page. The webhook also answers 503
 * until STRIPE_CAREPLAN_WEBHOOK_SECRET holds a real whsec_ value (the deploy
 * stubs it '__unset__'). Design note:
 * documentation/projects/ROOF-CARE-PLAN-2026-10-05.md
 *
 * Exports (all gen2, 256MiB):
 *   carePlanPublic   onRequest — PUBLIC. GET → { mode, prices }. POST
 *                    { action:'checkout' } mints a Stripe Checkout session
 *                    (subscription mode, inline price_data); POST
 *                    { action:'portal', sessionId } → Stripe Customer Portal
 *                    (cancel anytime). Turnstile + per-IP limit + honeypot —
 *                    no App Check (onRequest can't enforce it).
 *   carePlanWebhook  onRequest — Stripe signature (own endpoint + secret),
 *                    idempotent on careplan_events/{eventId}; only objects
 *                    tagged metadata.nbdProduct === 'roof_care_plan'.
 *   carePlanAdmin    onCall (App Check) — platform owner / its company_admin:
 *                    'status', 'invite' (a reusable link Jo sends himself),
 *                    'portal' (a member's billing link).
 *
 * Tenancy: the plan is the PLATFORM tenant's product (companyId =
 * NBD_OWNER_UID), sold on the platform's own Stripe account. Every lead it
 * reads or writes is checked to be in that company; other tenants are
 * refused, never served.
 *
 * Writes (admin SDK; clients cannot write any of these — firestore.rules):
 *   careplans/{id}                   the membership
 *   careplan_events/{eventId}        webhook idempotency marker
 *   careplan_config/stripe           lazily-created portal configuration id
 *   leads/{id}.carePlan              small mirror for badges / discount / storm order
 *   leads/{id}/tasks/careplan_{id}_y{n}  the yearly inspection reminder
 *   email_queue/careplan-joined-{id} ONE alert to Jo when a member joins
 * Nothing is ever sent to the homeowner from here — Stripe's own receipt is
 * the only mail they get.
 */
'use strict';

const crypto = require('crypto');
const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const C = require('./care-plan-logic');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { secretValue, SECRETS: INT_SECRETS } = require('./integrations/_shared');

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
// Its own endpoint and signing secret (Stripe issues one per endpoint), so the
// care plan never shares stripeWebhook's / invoiceWebhook's idempotency or
// failure modes. Unset → 503 (dark).
const STRIPE_CAREPLAN_WEBHOOK_SECRET = defineSecret('STRIPE_CAREPLAN_WEBHOOK_SECRET');
// L3 (2026-10-15): the TEST-mode direct signup (?preview=careplan) used to be
// open to anyone who sent preview:true. It now also needs this secret, sent by
// the page as previewKey (?preview=careplan&pk=<secret>). Unset (the deploy's
// __unset__ stub) = preview refused, so it ships closed. CRM invite links and
// LIVE mode do not use it.
const CARE_PLAN_PREVIEW_SECRET = defineSecret('CARE_PLAN_PREVIEW_SECRET');

const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const OWNER_ALERT_FALLBACK = 'jd@nobigdealwithjoedeal.com';
const API_VERSION = '2023-10-16';
const COL = 'careplans';
const INVITE_TTL_MS = 30 * 24 * 3600 * 1000;

let _stripe = null;
function stripeClient() {
  if (_stripe) return _stripe;
  const key = secretValue(STRIPE_SECRET_KEY);
  if (!key) throw new Error('STRIPE_SECRET_KEY not configured');
  const Stripe = require('stripe');
  _stripe = new Stripe(key, { apiVersion: API_VERSION, maxNetworkRetries: 2, timeout: 20000 });
  return _stripe;
}

const mode = () => C.carePlanMode(process.env);
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
// Constant-time compare of the submitted preview key with the configured one.
// No secret configured, or a short/absent key, is always false.
function previewKeyOk(submitted, secret) {
  if (typeof secret !== 'string' || secret.length < 16) return false;
  if (typeof submitted !== 'string' || !submitted) return false;
  const a = Buffer.from(sha256(submitted), 'hex'), b = Buffer.from(sha256(secret), 'hex');
  return crypto.timingSafeEqual(a, b);
}
const isAlreadyExists = (e) => !!(e && (e.code === 6 || /already exists/i.test(String(e.message || ''))));
async function createIfAbsent(ref, data) {
  try { await ref.create(data); return true; } catch (e) { if (isAlreadyExists(e)) return false; throw e; }
}

// ── Stripe catalog: lazy + idempotent ────────────────────────────────────
let _productReady = false;
async function ensureProduct(stripe) {
  if (_productReady) return C.STRIPE_PRODUCT_ID;
  try {
    await stripe.products.create({ id: C.STRIPE_PRODUCT_ID, name: C.PRODUCT_NAME,
      description: 'Yearly roof inspection with a written condition report, small touch-ups on the visit, priority after storms, 10% off repairs.',
      metadata: { nbdProduct: C.PRODUCT_TAG } });
  } catch (e) {
    if (!(e && (e.code === 'resource_already_exists' || /already exists/i.test(String(e.message || ''))))) throw e;
  }
  _productReady = true;
  return C.STRIPE_PRODUCT_ID;
}

async function ensurePortalConfig(db, stripe) {
  const ref = db.collection('careplan_config').doc('stripe');
  const snap = await ref.get();
  const id = snap.exists && snap.data() && snap.data().portalConfigId;
  if (id) return id;
  const cfg = await stripe.billingPortal.configurations.create({
    business_profile: { headline: 'NBD Roof Care Plan — manage your card or cancel anytime',
      privacy_policy_url: 'https://nobigdealwithjoedeal.com/privacy' },
    features: {
      // No lock-in: cancel is always one click. At period end, so the member
      // keeps what they already paid for and is never charged again.
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
    },
    metadata: { nbdProduct: C.PRODUCT_TAG },
  });
  await ref.set({ portalConfigId: cfg.id, createdAt: FieldValue.serverTimestamp() }, { merge: true });
  return cfg.id;
}

// ── Leads: link by email / phone, or create one like submitPublicLead ────
// An archived card is out of the board like a deleted one: a sign-up is not
// linked to it, the customer gets a fresh card (Jo, 2026-12-16).
function liveFirst(snap) {
  const docs = (snap && snap.docs) || [];
  return docs.find((d) => (d.data() || {}).deleted !== true && (d.data() || {}).archived !== true) || null;
}
// The one thing an archived card still does here: it can hold the customer's
// membership. Handing that card back keeps handleCheckout's one-membership
// guard (409 already_member) working, so the customer cannot subscribe twice
// because their old card was archived.
async function archivedMemberCard(db, snaps) {
  const seen = new Set();
  for (const snap of snaps) {
    for (const d of (snap && snap.docs) || []) {
      const x = d.data() || {};
      if (x.archived !== true || x.deleted === true || seen.has(d.id)) continue;
      seen.add(d.id);
      if ((await memberPlanFor(db, d.id)).member) return d;
    }
  }
  return null;
}
// The name + street lookup (Joe, 2026-12-20: "Yes, also match name and street"; a
// returning member should land on their EXISTING plan, not a second pending one).
// A member who signs up again with a new email AND a new phone, whose card was
// archived, has a fresh live card beside it (2026-12-16), or was merged away as
// the duplicate, is found by full name + street among THIS company's cards, which
// findOrCreateLead has already loaded for the shared duplicate check (archived and
// merged-away ones included): no query of its own, no per-name limit, and the
// shared normalizers (C.sameNameAndStreet) do the matching, so spelling, case,
// accents, Jr/Sr and spacing are not a key anyone has to guess. The candidates
// are then settled by the plans, not by counting cards: a card holding an active
// or past-due membership is handed back (the sign-up lands on it and
// handleCheckout answers 409 already_member), whatever else sits beside it (the
// live fresh card, a spouse, an archived duplicate). Two member cards are more
// evidence that this is a member, not less, and the answer is the same whichever
// is picked, so the first found is handed back. Zero member cards, or more cards
// than a family could be: no match, and the sign-up behaves exactly as it did.
// Conservative on the way in:
//   - a card that is deleted or claims mergedInto counts only when the server's
//     own trail agrees (customer_merges, admin-only; a rep can write mergedInto
//     on any card), because a merge leaves the plan on the trashed duplicate;
//   - the plan must be this company's (memberPlanFor), so another company's card
//     is never a candidate.
// The card is only handed back to be read: nothing here writes.
const NAME_STREET_MAX_CARDS = 20;
async function memberCardByNameStreet(db, tenant, data) {
  try {
    const probe = { firstName: data.firstName, lastName: data.lastName, address: data.address, zip: data.zip };
    const cards = tenant.filter((x) => (x.companyId ? String(x.companyId) === OWNER : x.userId === OWNER) && C.sameNameAndStreet(x, probe));
    if (!cards.length || cards.length > NAME_STREET_MAX_CARDS) return null;
    const PO = require('./path-owner');
    for (const x of cards) {
      if ((x.deleted === true || x.mergedInto) && !(x.mergedInto && await PO.mergedInto(db, x.id, x.mergedInto, OWNER))) continue;
      if ((await memberPlanFor(db, x.id)).member) return x;
      // A customer merge moves the plan onto the card it kept (customer-merge.js, 2026-12-25): follow this card's trail, one proven hop at a time
      // (a plan merged twice sits on the last card), and hand back the card that holds the plan.
      let at = x;
      for (let hops = 0; hops < 8 && at && at.mergedInto; hops++) {
        const next = String(at.mergedInto);
        if (!(await PO.mergedInto(db, at.id, next, OWNER))) break;
        at = tenant.find((c) => c.id === next) || null;
        if (at && (await memberPlanFor(db, at.id)).member) return at;
      }
    }
    return null;
  } catch (e) {
    // Fail open, as the shared duplicate check does: a broken lookup never blocks a sign-up.
    logger.warn('carePlan.name_street_lookup_failed', { err: e && e.message });
    return null;
  }
}
async function findOrCreateLead(db, data, carePlanId) {
  const leads = db.collection('leads');
  const snaps = [];
  if (data.email) snaps.push(await leads.where('companyId', '==', OWNER).where('email', '==', data.email).limit(5).get());
  if (data.phoneDigits) snaps.push(await leads.where('companyId', '==', OWNER).where('phoneDigits', '==', data.phoneDigits).limit(5).get());
  const held = await archivedMemberCard(db, snaps);
  if (held) return { leadId: held.id, lead: held.data() || {}, created: false };
  const hit = snaps.map(liveFirst).find(Boolean) || null;
  // A live card that already holds the membership answers itself (handleCheckout: 409).
  if (hit && (await memberPlanFor(db, hit.id)).member) return { leadId: hit.id, lead: hit.data() || {}, created: false };
  // The company's cards, read ONCE: for the member lookup just below and for the shared
  // duplicate check after it. A failed read leaves tenant null: no member lookup, and the
  // shared check retries the read itself and fails open to "create", as it always did.
  const CM = require('./customer-match');
  let tenant = null;
  try { tenant = await CM.loadTenantLeads(db, OWNER); } catch (e) { logger.warn('carePlan.tenant_load_failed', { err: e && e.message }); }
  // A returning member whose plan sits on ANOTHER card of theirs (archived, merged away) lands on
  // that plan, even when a live card (the sign-up's own email or phone, a spouse) would take them.
  const logMeta = { companyId: OWNER, source: 'care-plan', sourceRef: COL + '/' + carePlanId };
  const byName = tenant ? await memberCardByNameStreet(db, tenant, data) : null;
  if (byName) {
    logger.info('carePlan.member_by_name_street', { leadId: byName.id, carePlanId });
    // The row the shared check wrote when it attached a sign-up to a live member card (audit only: IDs and reason codes).
    await CM.recordDecision(db, { decision: 'attach', leadId: byName.id, candidateIds: [byName.id], reasons: ['first-name', 'last-name', 'street', 'member-plan'] }, logMeta);
    return { leadId: byName.id, lead: byName, created: false };
  }
  if (hit) return { leadId: hit.id, lead: hit.data() || {}, created: false };
  // The one duplicate-customer check (2026-12-15): an existing customer at the
  // same address (or a second phone on file) is linked, not made twice.
  const cm = await CM.findCustomerMatch(db, { companyId: OWNER, leads: tenant || undefined, probe: {
    firstName: data.firstName, lastName: data.lastName, phone: data.phone, email: data.email, address: data.address, zip: data.zip,
  } });
  if (cm.decision === 'attach' && cm.leadId) {
    const snap = await leads.doc(cm.leadId).get();
    if (snap.exists && (snap.data() || {}).deleted !== true) {
      await CM.recordDecision(db, cm, logMeta);
      return { leadId: cm.leadId, lead: snap.data() || {}, created: false };
    }
  }
  const LB = require('./lead-bridge-logic');
  const doc = LB.mapPublicLeadToLead({
    collection: COL, sourceId: carePlanId, ownerUid: OWNER, companyId: OWNER,
    data: { firstName: data.firstName, lastName: data.lastName, phone: data.phone, email: data.email,
      address: [data.address, data.zip].filter(Boolean).join(' '), source: 'roof-care-plan' },
  });
  doc.source = 'Website — Roof Care Plan';
  doc.publicLeadKind = 'care_plan';
  doc.notes = 'Signed up online for the Roof Care Plan (' + (data.interval === 'month' ? '$19/month' : '$199/year') + '). Membership starts once payment goes through.';
  doc.createdAt = FieldValue.serverTimestamp();
  doc.stageStartedAt = FieldValue.serverTimestamp();
  const ref = leads.doc(COL + '__' + carePlanId);
  const { createLeadWithCustomerId } = require('./customer-id-mint');
  if (cm.decision === 'review') Object.assign(doc, require('./customer-match-logic').reviewFlag(cm, { source: 'care-plan', nowIso: new Date().toISOString() }));
  try {
    await createLeadWithCustomerId(db, ref, doc, { nbdOwnerUid: OWNER });
  } catch (e) { if (!isAlreadyExists(e)) throw e; }
  await CM.recordDecision(db, cm, Object.assign({ newLeadId: ref.id }, logMeta));
  return { leadId: ref.id, lead: doc, created: true };
}

async function memberPlanFor(db, leadId) {
  const snap = await db.collection(COL).where('leadId', '==', leadId).limit(20).get();
  const docs = snap.docs.map((d) => ({ id: d.id, data: d.data() || {} })).filter((d) => d.data.companyId === OWNER);
  return {
    member: docs.find((d) => C.isMemberStatus(d.data.status)) || null,
    pending: docs.find((d) => d.data.status === 'pending') || null,
  };
}

// ── checkout ─────────────────────────────────────────────────────────────
/** Core of carePlanPublic { action:'checkout' }. Returns { status, body }. */
async function handleCheckout(db, stripe, body, currentMode, opts) {
  const previewSecret = opts && opts.previewSecret;
  if (currentMode === 'off') return { status: 404, body: { error: 'not_available' } };
  const v = C.validateCheckout(body);
  if (!v.ok) return { status: 400, body: { error: v.error } };
  const d = v.data;

  let carePlanId, leadId, lead, source, isNew = false, reusedPending = false;
  if (d.invite) {
    const snap = await db.collection(COL).where('inviteTokenHash', '==', sha256(d.invite)).limit(1).get();
    const doc = snap.docs[0];
    const plan = doc ? (doc.data() || {}) : null;
    if (!plan || plan.companyId !== OWNER) return { status: 404, body: { error: 'This link is no longer valid. Call or text Joe at (859) 420-7382.' } };
    if (C.isMemberStatus(plan.status)) return { status: 409, body: { error: 'already_member' } };
    if (Number(plan.inviteExpiresAtMs) && Number(plan.inviteExpiresAtMs) < Date.now()) {
      return { status: 410, body: { error: 'This link has expired. Call or text Joe at (859) 420-7382 for a new one.' } };
    }
    const leadSnap = await db.collection('leads').doc(String(plan.leadId)).get();
    lead = leadSnap.exists ? (leadSnap.data() || {}) : null;
    if (!lead || lead.companyId !== OWNER || lead.deleted === true) return { status: 404, body: { error: 'This link is no longer valid. Call or text Joe at (859) 420-7382.' } };
    // An invite row is only refused above when ITS OWN plan is live. The customer can hold another live plan beside it (a public sign-up under
    // another email, or a plan a customer merge moved onto this card): redeeming would open a second subscription for a member.
    if ((await memberPlanFor(db, leadSnap.id)).member) return { status: 409, body: { error: 'already_member' } };
    carePlanId = doc.id; leadId = leadSnap.id; source = 'crm_invite';
  } else {
    // Direct signup: the public page, live — or Jo's preview while in test.
    if (currentMode !== 'live' && !(body.preview === true && previewKeyOk(body.previewKey, previewSecret))) {
      return { status: 404, body: { error: 'not_available' } };
    }
    carePlanId = db.collection(COL).doc().id;
    const found = await findOrCreateLead(db, d, carePlanId);
    leadId = found.leadId; lead = found.lead; source = 'website';
    const existing = await memberPlanFor(db, leadId);
    if (existing.member) return { status: 409, body: { error: 'already_member' } };
    // L3 (2026-10-15): reuse a pending membership only when it is the SAME
    // person retrying (same email). Anyone who knows a customer's email or
    // phone could otherwise re-point that customer's pending plan at their own
    // name/email/address. A different signer gets a fresh pending plan, and
    // an existing plan's member fields are never overwritten (see record).
    const pend = existing.pending;
    if (pend && String((pend.data || {}).memberEmail || '').toLowerCase() === String(d.email || '').toLowerCase()) {
      carePlanId = pend.id; reusedPending = true;
    } else {
      isNew = true;
    }
  }

  const email = d.email || lead.email || '';
  const ref = db.collection(COL).doc(carePlanId);
  const record = {
    companyId: OWNER,
    leadId,
    userId: lead.userId || OWNER,
    status: 'pending',
    interval: d.interval,
    amountCents: C.PRICES_CENTS[d.interval],
    currency: C.CURRENCY,
    disclosureVersion: C.DISCLOSURE_VERSION,
    disclosureText: C.disclosureText(d.interval),
    termsAcceptedAt: FieldValue.serverTimestamp(),
    memberName: [d.firstName || lead.firstName, d.lastName || lead.lastName].filter(Boolean).join(' '),
    memberEmail: email,
    memberPhone: d.phone || lead.phone || '',
    memberAddress: d.address || lead.address || '',
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (isNew) { record.source = source; record.createdAt = FieldValue.serverTimestamp(); }
  if (reusedPending) {
    // Never rewrite who the pending membership belongs to.
    delete record.memberName; delete record.memberEmail; delete record.memberPhone; delete record.memberAddress;
  }
  // Written BEFORE the session exists, so the webhook can always find it.
  await ref.set(record, { merge: true });

  const productId = await ensureProduct(stripe);
  const session = await stripe.checkout.sessions.create(C.checkoutParams({
    carePlanId, leadId, companyId: OWNER, interval: d.interval, email, productId,
  }));
  await ref.set({ stripeCheckoutSessionId: session.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  logger.info('carePlan.checkout_session', { carePlanId, leadId, interval: d.interval, via: source || 'existing' });
  return { status: 200, body: { url: session.url } };
}

// ── portal (cancel anytime) ──────────────────────────────────────────────
async function portalForCustomer(db, stripe, customer) {
  const configuration = await ensurePortalConfig(db, stripe);
  const ps = await stripe.billingPortal.sessions.create({ customer, configuration, return_url: C.PUBLIC_PAGE });
  return ps.url;
}
/** Core of carePlanPublic { action:'portal', sessionId }. The Checkout session id
 *  from the success redirect is the member's bearer proof (unguessable). */
async function handlePortal(db, stripe, body) {
  const sid = body && typeof body.sessionId === 'string' ? body.sessionId : '';
  if (!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(sid)) return { status: 400, body: { error: 'Invalid link' } };
  let session;
  try { session = await stripe.checkout.sessions.retrieve(sid); } catch (e) { return { status: 404, body: { error: 'Not found' } }; }
  if (!C.isCarePlanObject(session) || (session.metadata || {}).companyId !== OWNER || !session.customer) {
    return { status: 404, body: { error: 'Not found' } };
  }
  const customer = typeof session.customer === 'string' ? session.customer : session.customer.id;
  return { status: 200, body: { url: await portalForCustomer(db, stripe, customer) } };
}

// ── webhook ──────────────────────────────────────────────────────────────
const EVENTS = new Set([
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'invoice.paid', 'invoice.payment_failed',
]);

async function ownerEmail(db) {
  try {
    const u = await db.collection('users').doc(OWNER).get();
    const e = u.exists && u.data() && u.data().email;
    if (e && /@/.test(e)) return e;
  } catch (_) { /* fall through */ }
  return OWNER_ALERT_FALLBACK;
}

/**
 * Did a customer merge (customer-merge.js, Joe 2026-12-25) move this plan off `fromLeadId`, the card Stripe's metadata names?
 * careplans is admin-SDK-write-only (firestore.rules), so the merge's own stamp on the row (mergedFromLeadId) is believed for one
 * hop, with no read; a longer chain rests on the server-written merge trail, in this company (path-owner.js mergedInto). A trail that
 * cannot be read THROWS: the webhook answers 500 and Stripe retries, the event is never dropped as a mismatch (a cancellation lost
 * that way would keep a member's discount on for good). An ordinary plan never gets here: its row and its metadata agree.
 */
async function planFollowedMerge(db, prior, fromLeadId) {
  if (prior.mergedFromLeadId === fromLeadId) return true;
  return require('./path-owner').mergedInto(db, fromLeadId, String(prior.leadId), OWNER, true);
}

/**
 * The mirror to write on the customer for this plan's event: its own (care-plan-logic.js leadMirror) unless the customer holds ANOTHER
 * live plan. Only a customer a merge was made into (lead.mergedLeadIds, written by customer-merge.js) can hold two live plans (the merge
 * keeps both rows and reports twoLive), so only that customer pays for the extra reads; every other customer's event writes its own mirror
 * with no read, as it always did. With two live plans the mirror must keep showing a live one:
 *   - it already names another plan whose row is live: it stays on that plan (refreshed from the row), so a renewal or a cancellation of
 *     this plan neither takes the badge and discount away nor flips the billing link between the two
 *   - this plan is no longer a member and another live plan exists: the mirror becomes that plan's
 */
async function settledMirror(db, lead, leadId, planId, mine) {
  const cur = lead.carePlan;
  if (cur && cur.carePlanId && cur.carePlanId !== planId && cur.member === true) {
    const s = await db.collection(COL).doc(String(cur.carePlanId)).get();
    const row = s.exists ? (s.data() || {}) : null;
    if (row && row.companyId === OWNER && row.leadId === leadId && C.isMemberStatus(row.status)) return C.leadMirror(s.id, row);
  }
  if (mine.member) return mine;
  const other = (await memberPlanFor(db, leadId)).member;
  return other && other.id !== planId ? C.leadMirror(other.id, other.data) : mine;
}

/**
 * Apply one Stripe event. Always re-reads the subscription, so the stored
 * state is Stripe's CURRENT state whatever order events arrive in.
 * Returns a small summary (for logs + tests).
 */
async function handleEvent(db, stripe, event, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!event || !EVENTS.has(event.type) || event.account) return { skipped: 'type' };
  const obj = (event.data && event.data.object) || {};
  let subId = null;
  let tagged = C.isCarePlanObject(obj);
  if (event.type.startsWith('checkout.session')) subId = obj.subscription || null;
  else if (event.type.startsWith('customer.subscription')) subId = obj.id;
  else subId = obj.subscription || null;
  if (!tagged && !subId) return { skipped: 'not_care_plan' };
  if (!subId) return { skipped: 'no_subscription' };   // e.g. an unpaid session — the subscription events follow
  const sub = await stripe.subscriptions.retrieve(typeof subId === 'string' ? subId : subId.id, { expand: ['items.data.price'] });
  if (!C.isCarePlanObject(sub)) return { skipped: 'not_care_plan' };   // NBD Pro billing etc. — not ours
  const meta = sub.metadata || {};
  if (meta.companyId !== OWNER || !meta.carePlanId) {
    logger.error('carePlan.webhook_foreign_metadata', { eventId: event.id, companyId: meta.companyId || null });
    return { skipped: 'foreign' };
  }
  const ref = db.collection(COL).doc(String(meta.carePlanId));
  const snap = await ref.get();
  const prior = snap.exists ? (snap.data() || {}) : null;
  // The plan row and the subscription's metadata (written at checkout) name the same customer, unless a customer merge moved the plan:
  // then the row names the kept customer and the metadata the card the plan was sold on (planFollowedMerge).
  if (!prior || prior.companyId !== OWNER || (meta.leadId && prior.leadId !== meta.leadId && !(await planFollowedMerge(db, prior, meta.leadId)))) {
    logger.error('carePlan.webhook_plan_mismatch', { eventId: event.id, carePlanId: meta.carePlanId, found: !!prior });
    return { skipped: 'plan_mismatch' };
  }

  const state = C.stateFromSubscription(sub);
  const patch = Object.assign({}, state, {
    lastStripeEventId: event.id, lastStripeEventType: event.type, updatedAt: FieldValue.serverTimestamp(),
  });
  if (!patch.cancelledAt) delete patch.cancelledAt;
  if (event.type === 'invoice.paid') { patch.lastPaidAt = new Date(now).toISOString(); patch.lastInvoiceId = obj.id || null; }
  if (event.type === 'invoice.payment_failed') patch.lastPaymentFailedAt = new Date(now).toISOString();
  const becameMember = C.isMemberStatus(state.status) && !prior.activatedAtMs;
  if (becameMember) {
    patch.activatedAtMs = now;
    patch.activatedAt = new Date(now).toISOString();
    // The invite link has done its job.
    patch.inviteTokenHash = FieldValue.delete();
  }
  await ref.set(patch, { merge: true });

  const merged = Object.assign({}, prior, state, becameMember ? { activatedAtMs: now, activatedAt: patch.activatedAt } : {});
  let leadRef = db.collection('leads').doc(String(prior.leadId));
  let leadSnap = await leadRef.get();
  let lead = leadSnap.exists ? (leadSnap.data() || {}) : null;
  // A customer merge can move the plan between this event's read of the row and here. The card it trashed says so (a hint only: the plan
  // row, which only the server writes, says where the plan is now), and the mirror goes to the customer the plan is on.
  if (lead && lead.deleted === true && lead.mergedInto) {
    const rowNow = await ref.get();
    const movedTo = rowNow.exists ? String((rowNow.data() || {}).leadId || '') : '';
    if (movedTo && movedTo !== String(prior.leadId)) {
      leadRef = db.collection('leads').doc(movedTo);
      leadSnap = await leadRef.get();
      lead = leadSnap.exists ? (leadSnap.data() || {}) : null;
    }
  }
  const out = { carePlanId: ref.id, status: state.status, becameMember, task: null, alerted: false };
  if (!lead || lead.companyId !== OWNER) {
    logger.warn('carePlan.webhook_lead_missing', { carePlanId: ref.id, leadId: prior.leadId });
    return out;
  }
  let mirror = C.leadMirror(ref.id, merged);
  if (Array.isArray(lead.mergedLeadIds) && lead.mergedLeadIds.length) mirror = await settledMirror(db, lead, leadRef.id, ref.id, mirror);
  await leadRef.update({ carePlan: mirror, updatedAt: FieldValue.serverTimestamp() });

  if (C.isMemberStatus(state.status) && merged.activatedAtMs) {
    const t = C.inspectionTask({
      carePlanId: ref.id, leadId: leadRef.id, ownerUid: lead.userId || OWNER, companyId: OWNER,
      activatedAtMs: merged.activatedAtMs, yearIndex: C.membershipYearIndex(merged.activatedAtMs, now),
    });
    if (await createIfAbsent(leadRef.collection('tasks').doc(t.id), Object.assign(t.doc, { createdAt: FieldValue.serverTimestamp() }))) out.task = t.id;
  }
  if (becameMember) {
    const msg = C.ownerAlertEmail({ firstName: lead.firstName, lastName: lead.lastName, address: lead.address,
      phone: lead.phone, email: lead.email || prior.memberEmail, interval: merged.interval, leadId: leadRef.id });
    out.alerted = await createIfAbsent(db.collection('email_queue').doc('careplan-joined-' + ref.id), {
      to: await ownerEmail(db), subject: msg.subject, bodyPlain: msg.bodyPlain,
      status: 'pending', source: 'care_plan_joined', companyId: OWNER, createdAt: FieldValue.serverTimestamp(),
    });
  }
  return out;
}

// ── CRM actions ──────────────────────────────────────────────────────────
// The platform owner (Jo), the owner's company_admin, or a platform admin —
// the admin test is passed in at the call site (FUNCTIONS_INDEX drift guard).
function requireOwner(request, isPlatformAdmin) {
  const a = request.auth;
  if (!a || !a.uid) throw new HttpsError('unauthenticated', 'Sign in required');
  const t = a.token || {};
  if (a.uid === OWNER || isPlatformAdmin(t)) return;
  if (t.companyId === OWNER && t.role === 'company_admin') return;
  throw new HttpsError('permission-denied', 'The Roof Care Plan is managed by the account owner.');
}

async function handleAdmin(db, stripe, data, currentMode, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const action = data && data.action;
  if (action === 'status') return { mode: currentMode, prices: C.PRICES_CENTS };
  if (action === 'invite') {
    if (currentMode === 'off') throw new HttpsError('failed-precondition', 'The Roof Care Plan is not turned on yet.');
    const leadId = typeof data.leadId === 'string' ? data.leadId : '';
    if (!leadId || leadId.length > 200) throw new HttpsError('invalid-argument', 'leadId required');
    const leadSnap = await db.collection('leads').doc(leadId).get();
    const lead = leadSnap.exists ? (leadSnap.data() || {}) : null;
    if (!lead || lead.companyId !== OWNER || lead.deleted === true) throw new HttpsError('not-found', 'Customer not found');
    const existing = await memberPlanFor(db, leadId);
    if (existing.member) throw new HttpsError('already-exists', 'This customer is already a Roof Care Plan member.');
    const token = crypto.randomBytes(24).toString('base64url');
    const ref = existing.pending ? db.collection(COL).doc(existing.pending.id) : db.collection(COL).doc();
    const rec = {
      companyId: OWNER, leadId, userId: lead.userId || OWNER, status: 'pending',
      inviteTokenHash: sha256(token), inviteCreatedAtMs: now, inviteExpiresAtMs: now + INVITE_TTL_MS,
      memberName: [lead.firstName, lead.lastName].filter(Boolean).join(' '),
      memberEmail: lead.email || '', memberPhone: lead.phone || '', memberAddress: lead.address || '',
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!existing.pending) { rec.source = 'crm_invite'; rec.createdAt = FieldValue.serverTimestamp(); }
    await ref.set(rec, { merge: true });
    // Not sent from here — Jo sends it himself (text / email buttons in the CRM).
    return { carePlanId: ref.id, url: C.PUBLIC_PAGE + '?invite=' + token, expiresAtMs: rec.inviteExpiresAtMs,
      name: rec.memberName, email: rec.memberEmail, phone: rec.memberPhone };
  }
  if (action === 'portal') {
    const id = typeof data.carePlanId === 'string' ? data.carePlanId : '';
    const snap = id ? await db.collection(COL).doc(id).get() : null;
    const plan = snap && snap.exists ? (snap.data() || {}) : null;
    if (!plan || plan.companyId !== OWNER) throw new HttpsError('not-found', 'Membership not found');
    if (!plan.stripeCustomerId) throw new HttpsError('failed-precondition', 'This membership has no billing account yet.');
    return { url: await portalForCustomer(db, stripe, plan.stripeCustomerId) };
  }
  throw new HttpsError('invalid-argument', 'Unknown action');
}

// ── Function wrappers ────────────────────────────────────────────────────
function rateLimitKey(req) {
  const { clientIp } = require('./integrations/upstash-ratelimit');
  const ip = String(clientIp(req) || '');
  return ip.indexOf(':') === -1 ? ip : ip.split(':').slice(0, 4).join(':') + '::/64';
}

exports.carePlanPublic = onRequest(
  {
    cors: CORS_ORIGINS,
    invoker: 'public',
    secrets: [STRIPE_SECRET_KEY, INT_SECRETS.TURNSTILE_SECRET, CARE_PLAN_PREVIEW_SECRET],
    maxInstances: 10,
    concurrency: 40,
    timeoutSeconds: 30,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method === 'GET') {
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ mode: mode(), prices: C.PRICES_CENTS });
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
    const { enforceRateLimit, httpRateLimit } = require('./integrations/upstash-ratelimit');
    try {
      await enforceRateLimit('carePlan:ip', rateLimitKey(req), 10, 600_000);
    } catch (e) {
      if (e && e.rateLimited) { res.set('Retry-After', '600'); res.status(429).json({ error: 'Too many tries — call or text Joe at (859) 420-7382.' }); return; }
      if (!(await httpRateLimit(req, res, 'carePlan:ip', 10, 600_000))) return;
    }
    const body = req.body || {};
    if (['nbd_hp', 'website'].some((k) => body[k] != null && String(body[k]).length > 0)) {
      res.status(200).json({ ok: true });   // honeypot: pretend success, do nothing
      return;
    }
    try {
      const db = getFirestore();
      let out;
      if (body.action === 'portal') {
        out = await handlePortal(db, stripeClient(), body);
      } else if (body.action === 'checkout') {
        const { verifyTurnstile } = require('./integrations/turnstile');
        const { clientIp } = require('./integrations/upstash-ratelimit');
        const ts = await verifyTurnstile(body.turnstileToken || '', clientIp(req));
        if (!ts.ok) { res.status(403).json({ error: 'Verification failed — please try again.' }); return; }
        out = await handleCheckout(db, stripeClient(), body, mode(), { previewSecret: secretValue(CARE_PLAN_PREVIEW_SECRET) });
      } else {
        out = { status: 400, body: { error: 'Invalid request' } };
      }
      res.status(out.status).json(out.body);
    } catch (e) {
      logger.error('carePlanPublic error', { action: body.action, err: e.message });
      res.status(500).json({ error: 'Something went wrong — call or text Joe at (859) 420-7382.' });
    }
  }
);

exports.carePlanWebhook = onRequest(
  {
    cors: false,
    invoker: 'public',   // Stripe calls unauthenticated — security is the signature
    secrets: [STRIPE_SECRET_KEY, STRIPE_CAREPLAN_WEBHOOK_SECRET],
    maxInstances: 5,
    timeoutSeconds: 60,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
    const whsec = secretValue(STRIPE_CAREPLAN_WEBHOOK_SECRET);
    if (!whsec || !whsec.startsWith('whsec_')) {
      logger.error('carePlanWebhook: STRIPE_CAREPLAN_WEBHOOK_SECRET not set — rejecting');
      res.status(503).json({ error: 'Webhook not configured' });
      return;
    }
    if (!req.rawBody || !Buffer.isBuffer(req.rawBody)) { res.status(400).json({ error: 'Invalid request body' }); return; }
    const sig = req.headers['stripe-signature'];
    if (typeof sig !== 'string' || !sig) { res.status(400).json({ error: 'Missing Stripe signature' }); return; }
    const stripe = stripeClient();
    let event;
    try { event = stripe.webhooks.constructEvent(req.rawBody, sig, whsec, 300); } catch (e) {
      logger.error('carePlanWebhook signature verification failed', { err: e.message });
      res.status(400).json({ error: 'Webhook signature verification failed' });
      return;
    }
    const db = getFirestore();
    const marker = db.collection('careplan_events').doc(event.id);
    if (!(await createIfAbsent(marker, { type: event.type, processedAt: FieldValue.serverTimestamp() }))) {
      res.json({ received: true, duplicate: true });
      return;
    }
    try {
      const out = await handleEvent(db, stripe, event);
      logger.info('carePlanWebhook', Object.assign({ eventId: event.id, type: event.type }, out));
      res.json({ received: true });
    } catch (e) {
      logger.error('carePlanWebhook processing error', { eventId: event.id, err: e.message });
      // Let Stripe's retry re-process: drop the marker (every write is a re-derivable merge).
      await marker.delete().catch(() => {});
      res.status(500).json({ error: 'Webhook processing failed' });
    }
  }
);

exports.carePlanAdmin = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, secrets: [STRIPE_SECRET_KEY], timeoutSeconds: 30, memory: '256MiB' },
  async (request) => {
    requireOwner(request, (t) => t.role === 'admin');
    const data = request.data || {};
    const db = getFirestore();
    const out = await handleAdmin(db, data.action === 'portal' ? stripeClient() : null, data, mode());
    logger.info('carePlanAdmin', { action: data.action, uid: request.auth.uid });
    return out;
  }
);

// Test seam (non-function export; not deployed).
exports._internal = {
  handleCheckout, previewKeyOk, handlePortal, handleEvent, handleAdmin, findOrCreateLead, requireOwner, sha256,
  NAME_STREET_MAX_CARDS,
  setStripe: (s) => { _stripe = s; },
  reset: () => { _productReady = false; },
};
