/**
 * functions/portal.js — homeowner-portal Cloud Functions
 *
 * L-03: extracted from functions/index.js as the first step in
 * breaking that 2900-line monolith up. The three exports here plus
 * the token-mint helpers are fully self-contained; nothing else in
 * the codebase reaches into portal state.
 *
 * Exports:
 *   createPortalToken       (onCall)   — rep mints a per-lead share token
 *   revokePortalToken       (onCall)   — rep or admin kills tokens
 *   getHomeownerPortalView  (onRequest) — homeowner POSTs token → redacted view
 *
 * Storage shape: `portal_tokens/{token}` admin-SDK only (firestore.rules:459).
 * Tokens are 24 chars from a 32-char no-confusable alphabet → 32^24
 * possibilities, infeasible to brute-force against the per-IP rate limit.
 *
 * Flow:
 *   1. Rep calls createPortalToken({leadId}) — mints token, stores
 *      { leadId, ownerUid, expiresAt, uses:0, maxUses:100 }.
 *   2. Rep SMS/emails the URL `/pro/portal.html?token=<tok>` to the
 *      homeowner.
 *   3. Homeowner opens portal.html → client POSTs to
 *      getHomeownerPortalView({token}) → redacted view of lead + rep
 *      + latest estimate + its in-house signing link while it awaits signature.
 *
 * Redaction: homeowner never sees claim details, internal notes,
 * rep commission, or other leads.
 */

'use strict';

// Five roof tiers since 2026-10-02 (Jo): Economy and Beyond join Good/Better/
// Best (docs/pro/js/estimate-config.js TIER_ORDER / TIER_DISPLAY labels). The
// portal used to loop good/better/best only, dropping the other two prices.
const PORTAL_TIERS = ['economy', 'good', 'better', 'best', 'beyond'];

// "The rep meant the homeowner to see this estimate": the portal card's gate
// (getHomeownerPortalView, where the full rationale lives), getEstimateForView's
// too since 2026-11-14 (review M2), and the CRM's sharing panel (portal-share.js).
// One copy, in signing-records.js, so none of the three can disagree.
const isSharedEstimate = require('./signing-records').isShared;

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { Timestamp, getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { FieldValue } = require('firebase-admin/firestore');

// R-01 rate-limit adapter (Upstash → Firestore fallback) for the
// per-IP gate on getHomeownerPortalView.
const { httpRateLimit } = require('./integrations/upstash-ratelimit');

// B2: shared authz helper — callableRateLimit lives in shared.js
// alongside other cross-module primitives. portal.js was where the
// duplicated copy was first flagged.
const { callableRateLimit, assertNotViewer } = require('./shared');
const { applyRepReplyEffects } = require('./portal-reply-effects');
const PortalToday = require('./portal-today');
const PortalPay = require('./portal-pay');
const PRep = require('./portal-rep');
const PortalBooking = require('./portal-booking');
const EVA = require('./estimate-view-alert');
const VK = require('./viewer-kind');
const { reencodePhoto } = require('./photo-reencode');
const PhotoNumbers = require('./photo-set');
const PRG = require('./photo-report-gallery');
const PF = require('./portal-files');   // every photo and file the customer opens, checked on each load
// Customer-safe line items for the shared-estimate view. This is a byte-copy
// of docs/pro/js/customer-estimate-rows.js (Functions deploys only functions/;
// a smoke drift guard in tests/customer-estimate-rows.test.js asserts the two
// stay identical). NEVER emit est.rows raw — pre-sweep V2 rows carry the
// contractor's COST basis.
const { buildDisplayRows, buildDocLineItems, packageAddOns, minRoofNote, tierApplies, hasSignedPrice, pricedFingerprint } = require('./customer-estimate-rows');
const { portalPriced } = require('./signed-price');
const { isQuietBackfill, backfillBlocksRating } = require('./quiet-backfill');
// Pay link (stripePaymentLink OR stripeHostedUrl) + the Kentucky hold in one
// call: the homeowner never sees a link the KRS 367.626 window still holds.
const KyLaw = require('./ky-insurance-law');
const InvoiceCharge = require('./invoice-charge');
// The estimate's deposit-rule stamp, validated + whitelisted (2026-09-25).
const { safeDepositPlan } = require('./deposit-plan-view');
// Single authority check for portal-link mint/revoke: platform admin, owning
// rep, or a company_admin of the lead's tenant. Pure module — decision is
// unit-tested there, not here.
const {
  canManageLead, staffOfRecord, portalTenant, recordInPortalTenant, tokenMatchesLead,
  portalTokenRefusal, leadIsGone, portalLinkRefusal, previewRefusal, viewCountsAsOpen,
} = require('./portal-authz');
// The lead's arrival window (2026-09-29) — byte-identical copy of
// docs/pro/js/schedule-window.js; see scheduleWindowFor() below.
const ScheduleWindow = require('./schedule-window');
const ThursdayGate = require('./thursday-video-gate');

// The arrival window the homeowner may see, and nothing else from the lead:
// the three window fields, validated together with scheduledDate, raw (the
// reader's browser formats them — this function runs in UTC). A window whose
// fields contradict each other (an end before the start) ships as null, so
// the card falls back to the bare date rather than printing a wrong time.
function scheduleWindowFor(lead) {
  const w = ScheduleWindow.normalize(lead || {});
  if (!w || w.kind === 'allday') return null;
  return {
    scheduledStart: w.start,
    scheduledDurationMin: w.durationMin,
    scheduledEndDate: w.endDate,
  };
}

// Multi-job (2026-09-30): a customer's OTHER open jobs that have a day or a
// planned week, for the portal's "Also scheduled" line (Jo: portal first).
// The job on the customer's card is the main progress card already. Only a
// short title and the raw schedule fields leave the server — never a value,
// claim, crew or note — and the reader's browser decides past/future.
const JOBS = require('./jobs-logic');
const { awaitBriefly } = require('./await-briefly');
const PO = require('./path-owner');
const LinkLife = require('./portal-link-life');
const TwoOptions = require('./two-option-logic');
const twoPrices = (e) => (TwoOptions.isOpen(e) ? TwoOptions.priceWords(TwoOptions.read(e)) : null);
const ProductionFlow = require('./production-flow-logic');
const SWK = require('./signed-work');
const NextStep = require('./estimate-next-step');
// Platform tenant (lead-alert.js convention): NBD = the tenant key is this uid.
const PORTAL_NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
// getEstimateForView (Grok QA 2026-12-20, 4D): NBD's contact on its own estimate page when its
// profile has none (the CRM's NBD defaults, docs/pro/js/company-profile.js brand.contact).
const EV_NBD_PHONE = '(859) 420-7382';
const EV_NBD_EMAIL = 'info@nobigdealwithjoedeal.com';
/** A trimmed, capped string, or '' for anything that is not one. */
function evLeadText(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
/** An email address that looks like one, or ''. */
function evEmail(v) { const t = evLeadText(v, 120); return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(t) ? t : ''; }

/**
 * The Google review link the portal shows: NBD's own for an NBD job (Jo,
 * 2026-11-26, R12: "Always NBD's link"). Another company: with
 * REVIEW_LINK_APPROVED_ENABLED on, only its platform-approved link (Jo,
 * 2026-11-27); off, the rep's link when it is a Google review / Maps page
 * (W134: never a javascript: URL). Else null.
 */
function portalReviewUrl(raw, isNbd, approvedTenant) {
  return require('./review-ask-tenant-logic').companyReviewLink({ isNbd, repUrl: raw, tenant: approvedTenant, env: process.env });
}
// The tenant key the review link is chosen by: the lead's company, else the token's owner
// (a solo tenant's uid). One rule for the view and the rating response.
function reviewTenantKey(tok, lead) {
  return String((lead && lead.companyId) || (tok && tok.ownerUid) || '');
}
// The company's review_ask_tenants doc, read only when the flag is on and it is not NBD.
async function approvedTenantFor(db, tenantKey, isNbd) {
  if (isNbd || !tenantKey || !require('./review-ask-tenant-logic').linkFlagOn(process.env)) return null;
  try { const s = await db.doc('review_ask_tenants/' + String(tenantKey)).get(); return s.exists ? (s.data() || null) : null; } catch (_) { return null; }
}
const YMD = /^\d{4}-\d{2}-\d{2}$/;
function otherJobsFor(lead, jobs) {
  const l = lead || {};
  const out = [];
  for (const j of jobs || []) {
    if (!j || !j.id || j.id === l.activeJobId || !JOBS.isOpen(j)) continue;
    const day = YMD.test(String(j.scheduledDate || '')) ? j.scheduledDate : null;
    const week = !day && YMD.test(String(j.scheduledWeek || '')) ? j.scheduledWeek : null;
    if (!day && !week) continue;
    const title = String(j.title || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Your other project';
    out.push({ title, scheduledDate: day, scheduledWeek: week, scheduleWindow: day ? scheduleWindowFor(j) : null });
  }
  out.sort((a, b) => String(a.scheduledDate || a.scheduledWeek).localeCompare(String(b.scheduledDate || b.scheduledWeek)));
  return out.slice(0, 5);
}

// CORS origins — identical to the list in functions/index.js. The
// duplication is deliberate: portal.js is meant to be importable on
// its own, and the origin allowlist is short and rarely changes.
// If/when more modules peel off, this goes into shared.js.
const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];

// ─── Token minting ──────────────────────────────────────────
// Lives in portal-token-mint.js (2026-11-04): 32-char no-confusable alphabet,
// 24 bytes of crypto.randomBytes → ~120 bits of entropy.
/**
 * D-2.7 — auto-pair before/after photos for the homeowner portal.
 *
 * Given the raw photo docs (already filtered to sharedWithHomeowner
 * by the caller), find the strongest before/after pair per location.
 * Returns an array of { before, after, location } in stable order.
 *
 * Pairing rule:
 *   group by photo.location (skip photos without a location)
 *   per group: pick the most-recent phase==='Before' and the most-
 *   recent phase==='After'. Both required for a valid pair.
 *
 * We deliberately don't fall back to "any two photos at this location"
 * — a before/after slider with two random shots is worse than no
 * slider. Reps who want a pair need to phase-tag both shots.
 *
 * Returns at most 6 pairs (avoids overwhelming the portal page).
 */
function _pairBeforeAfter(photos) {
  if (!Array.isArray(photos) || photos.length < 2) return [];
  const byLoc = new Map();
  for (const p of photos) {
    const loc = (p.location || '').trim();
    if (!loc) continue;
    const phase = String(p.phase || '').toLowerCase();
    if (phase !== 'before' && phase !== 'after') continue;
    if (!byLoc.has(loc)) byLoc.set(loc, { before: null, after: null });
    const slot = byLoc.get(loc);
    const created = p.createdAt && (p.createdAt.toMillis ? p.createdAt.toMillis() : (p.createdAt.seconds ? p.createdAt.seconds * 1000 : 0)) || 0;
    if (phase === 'before') {
      if (!slot.before || created > (slot.before._ms || 0)) slot.before = Object.assign({}, p, { _ms: created });
    } else {
      if (!slot.after  || created > (slot.after._ms  || 0)) slot.after  = Object.assign({}, p, { _ms: created });
    }
  }
  const pairs = [];
  for (const [loc, slot] of byLoc.entries()) {
    if (slot.before && slot.after) {
      pairs.push({
        location: loc,
        before: { url: slot.before.urls.full, urls: slot.before.urls },
        after:  { url: slot.after.urls.full,  urls: slot.after.urls },
      });
    }
  }
  // Newest-after-first so the most-recent comparison surfaces at top.
  pairs.sort((a, b) => (b.after._ms || 0) - (a.after._ms || 0));
  return pairs.slice(0, 6).map(p => ({
    location: p.location,
    before:   p.before,
    after:    p.after,
  }));
}

// ═══════════════════════════════════════════════════════════════
// createPortalToken
// ═══════════════════════════════════════════════════════════════
exports.createPortalToken = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 15,
    memory: '256MiB'
  },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    // 2026-09-25 (decision B): a viewer is read-only — minting a homeowner
    // portal link is refused even on a lead the viewer owns (canManageLead
    // below admits the owning rep whatever their role).
    assertNotViewer(request.auth.token);
    // D1: a compromised rep session could otherwise mint millions of
    // tokens. 30/min/uid is way more than a human ever needs.
    await callableRateLimit(request, 'createPortalToken', 30, 60_000);
    const leadId = typeof request.data?.leadId === 'string' ? request.data.leadId : null;
    if (!leadId) throw new HttpsError('invalid-argument', 'leadId required');

    const db = getFirestore();
    const leadSnap = await db.doc(`leads/${leadId}`).get();
    if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found');
    const lead = leadSnap.data();
    // Owning rep, same-tenant company_admin, or platform admin. The tenant
    // admin needs mint too — revoke→re-mint is one workflow in the dashboard.
    if (!canManageLead(request.auth.token, uid, lead)) {
      throw new HttpsError('permission-denied', 'Not your lead');
    }

    // One link per customer (portal-link-life.js linkFor, J-127 item 4): the live one they already hold, not
    // another. The rep's own preview is still a link of its own.
    if (request.data?.purpose !== 'preview') {
      const one = await LinkLife.linkFor(db, leadId, lead, uid, request.data?.ttlDays);
      return { token: one.token, expiresAt: one.expiresAt.toMillis() };
    }

    // A preview lives one day (portal-token-mint.js).
    const { token, expiresAt } = await require('./portal-token-mint')
      .writePortalToken(db, leadId, lead, uid, request.data?.ttlDays, request.data?.purpose);
    return { token, expiresAt: expiresAt.toMillis() };
  }
);

// ═══════════════════════════════════════════════════════════════
// revokePortalToken
// Flips tokens to an expired timestamp rather than deleting so the
// audit trail survives. Owner-scoped; platform admin unrestricted.
// ═══════════════════════════════════════════════════════════════
exports.revokePortalToken = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 15,
    memory: '256MiB'
  },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    // 2026-09-25 (decision B): a viewer is read-only. Revoking flips tenant
    // token docs (and purges the legacy portal fields on the lead); the
    // lead's owner or a company_admin revokes.
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'revokePortalToken', 30, 60_000);
    const leadId = typeof request.data?.leadId === 'string' ? request.data.leadId : null;
    const tokenId = typeof request.data?.token === 'string' ? request.data.token : null;
    if (!leadId && !tokenId) {
      throw new HttpsError('invalid-argument', 'leadId or token required');
    }

    const db = getFirestore();
    const claims = request.auth.token || {};
    const isAdmin = claims.role === 'admin';
    let revoked = [];
    // The legacy-portal purge below is lead-level; when the caller passes
    // only a token id, derive the lead from the token doc.
    let resolvedLeadId = leadId;

    // Resolve the token first (when given) so the lead — and therefore the
    // authority check — is known BEFORE anything is flipped.
    let tokenRef = null;
    let tokenData = null;
    if (tokenId) {
      tokenRef = db.doc(`portal_tokens/${tokenId}`);
      const snap = await tokenRef.get();
      if (!snap.exists) throw new HttpsError('not-found', 'Token not found');
      tokenData = snap.data();
      if (!resolvedLeadId && typeof tokenData.leadId === 'string') {
        resolvedLeadId = tokenData.leadId;
      }
    }

    // One lead read up front: the gate, the batch filter, and the legacy
    // purge below all key off it.
    let lead = null;
    let leadRef = null;
    if (resolvedLeadId) {
      leadRef = db.doc(`leads/${resolvedLeadId}`);
      const ls = await leadRef.get();
      if (ls.exists) lead = ls.data();
    }
    // Lead gone (deleted): tenant membership can't be proven, so only the
    // platform admin — or, below, the token's own minter — may still clean up.
    const canManage = lead ? canManageLead(claims, uid, lead) : isAdmin;

    if (tokenRef) {
      if (!canManage && tokenData.ownerUid !== uid) {
        throw new HttpsError('permission-denied', 'Not your token');
      }
      await tokenRef.update({
        expiresAt: Timestamp.fromMillis(Date.now() - 1),
        revokedAt: FieldValue.serverTimestamp(),
        revokedBy: uid
      });
      revoked = [tokenId];
    } else {
      // Revoke every token for this lead the caller has authority over.
      const q = await db.collection('portal_tokens')
        .where('leadId', '==', leadId)
        .get();
      const batch = db.batch();
      q.forEach(d => {
        const data = d.data();
        if (!canManage && data.ownerUid !== uid) return;
        batch.update(d.ref, {
          expiresAt: Timestamp.fromMillis(Date.now() - 1),
          revokedAt: FieldValue.serverTimestamp(),
          revokedBy: uid
        });
        revoked.push(d.id);
      });
      if (revoked.length) await batch.commit();
      // Honesty (audit 2026-08-02): tokens exist but the caller could flip
      // none → that's a permission failure, not `{success:true, revoked:0}`.
      // The old silent skip made a tenant owner believe a departed rep's
      // link was dead when it was still live.
      if (!q.empty && revoked.length === 0) {
        throw new HttpsError('permission-denied', 'Not your lead');
      }
    }

    // ── Legacy baked-HTML Storage purge ──────────────────────────────
    // Pre-#698, customer-portal.js baked a lead's data into a static HTML
    // file and uploaded it to Storage at
    //   portals/{uid}/{leadId}/v-<ts>.html   (full project portal, versioned)
    //   portals/{uid}/{leadId}-photos.html   (photo gallery portal)
    // persisting the getDownloadURL on the lead (portalUrl / portalPath /
    // portalHistory[].path / photoPortalUrl). A Storage download-token URL
    // bypasses Security Rules and never expires, so flipping portal_tokens
    // above left those already-shared links live forever. Delete the objects
    // and clear the dead fields so a revoke actually revokes. Owner-or-admin
    // gated — never touch another tenant's artifacts or lead doc.
    if (resolvedLeadId && lead && leadRef) {
      try {
        // (bare block: the lead was already read for the gate above; keeps
        // the purge body's original indentation for a reviewable diff)
        {
          const ownerUid = lead.userId;
          if (canManage) {
            // Collect every baked-HTML object path recorded for this lead.
            const paths = new Set();
            if (typeof lead.portalPath === 'string' && lead.portalPath) {
              paths.add(lead.portalPath);
            }
            if (Array.isArray(lead.portalHistory)) {
              for (const h of lead.portalHistory) {
                if (h && typeof h.path === 'string' && h.path) paths.add(h.path);
              }
            }
            // The photo portal persisted only its URL, never a path — but the
            // object location is deterministic.
            if (lead.photoPortalUrl && ownerUid) {
              paths.add(`portals/${ownerUid}/${resolvedLeadId}-photos.html`);
            }
            const bucket = getStorage().bucket();
            let deleted = 0;
            for (const p of paths) {
              // Defense-in-depth: only ever delete inside the portals/ tree.
              if (!p.startsWith('portals/')) continue;
              try {
                await bucket.file(p).delete({ ignoreNotFound: true });
                deleted++;
              } catch (e) {
                logger.warn('revokePortalToken: storage delete failed',
                  { path: p, err: e.message });
              }
            }
            // Strip the now-dead URL/path fields so the dashboard stops
            // surfacing a link that 404s.
            if (paths.size || lead.portalUrl || lead.photoPortalUrl) {
              await leadRef.update({
                portalUrl: FieldValue.delete(),
                portalPath: FieldValue.delete(),
                portalHistory: FieldValue.delete(),
                portalGeneratedAt: FieldValue.delete(),
                photoPortalUrl: FieldValue.delete(),
                photoPortalGeneratedAt: FieldValue.delete()
              });
            }
            logger.info('revokePortalToken: legacy portal purge',
              { leadId: resolvedLeadId, objectsDeleted: deleted, objectsFound: paths.size });

            // Remote-signing links live in an independent collection
            // (doc_sign_tokens, own 7-day TTL). A revoke must kill them too, or
            // an already-emailed sign link stays bindingly signable after the
            // rep revoked the lead (QA finding). Query by leadId only (auto
            // single-field index) + filter pending in code — no new composite.
            try {
              const signSnap = await db.collection('doc_sign_tokens')
                .where('leadId', '==', resolvedLeadId).get();
              const sbatch = db.batch();
              let signRevoked = 0;
              signSnap.forEach((d) => {
                if ((d.data().status || '') === 'pending') {
                  sbatch.update(d.ref, { status: 'revoked', revokedAt: FieldValue.serverTimestamp(), revokedBy: uid });
                  signRevoked++;
                }
              });
              if (signRevoked) await sbatch.commit();
              logger.info('revokePortalToken: sign tokens revoked', { leadId: resolvedLeadId, count: signRevoked });
            } catch (e) {
              logger.warn('revokePortalToken: sign-token revoke failed', { leadId: resolvedLeadId, err: e.message });
            }
          } else {
            logger.warn('revokePortalToken: legacy purge skipped — caller lacks authority on this lead',
              { leadId: resolvedLeadId });
          }
        }
      } catch (e) {
        // Never fail the revoke because cleanup of a legacy artifact errored —
        // the token expiry above is the security-critical part and is done.
        logger.warn('revokePortalToken: legacy purge failed',
          { leadId: resolvedLeadId, err: e.message });
      }
    }

    logger.info('revokePortalToken', { leadId: resolvedLeadId, count: revoked.length });
    // revoked: 0 now ONLY means "nothing was active" — a caller without
    // authority throws above instead of getting a success-shaped no-op.
    return revoked.length
      ? { success: true, revoked: revoked.length }
      : { success: true, revoked: 0, reason: 'no_active_tokens' };
  }
);

// ═══════════════════════════════════════════════════════════════
// getHomeownerPortalView — homeowner-facing POST → redacted view.
// ═══════════════════════════════════════════════════════════════
// ── Project progress (homeowner-facing milestones) ──────────────────
// The 9-step tracker, its wording (HOMEOWNER_PROGRESS_COPY — the one place
// Jo edits it), the stage → step map, and the "paid in full" gate all live in
// ./homeowner-progress.js (2026-10-03 rebuild).
//
// ONE owner for "which milestone is this lead on?" — the 2026-09-08 rule.
// This file once computed the milestone in getHomeownerPortalView while
// submitCustomerRating carried its own hardcoded literal stage list. A legacy
// display stage ('Complete', 'Closed Won') or a tenant custom stage with
// stageRole 'won' rendered the rating card and was then refused at submit:
// "two gates for one invariant drift". Both now call resolveHomeownerProgress
// (via paidInFullFor) and nothing else, and 2026-10-03 moved the gate itself
// from "final photos taken" to "paid in full".
const {
  HOMEOWNER_PROGRESS_COPY, STEP_KEYS, resolveHomeownerProgress, paidInFullFor, milestoneDatesFor, invoiceOwes,
} = require('./homeowner-progress');
// What the portal says once the job is signed (status line, payments) —
// homeowner money audit 2026-10-07 M1/M3. Pure; see the module header.
const PAS = require('./portal-after-signing');

// The lead's invoices that belong to this portal's tenant (portal-authz.js).
// Used by the view (balance card + tracker) and by the rating gate.
function _tenantInvoices(invDocs, tenant) {
  return (invDocs || []).map((d) => d.data())
    .filter(inv => recordInPortalTenant(inv, ['createdBy'], tenant));
}

// ONE owner for "is this leads/{id}/documents row visible to the
// homeowner?" (documents shelf, 2026-09-16; portal-doc-policy.js since
// 2026-12-22). Used BOTH to build the shelf list below and by
// getPortalDocumentHtml to re-check a specific docId before returning bytes —
// the exact "two gates for one invariant" drift the progress-milestone comment
// above describes, avoided by having one function.
const { isDocVisibleToHomeowner: _isDocVisibleToHomeowner, docTitle, signedTitle } = require('./portal-doc-policy');

// ── Homeowner-upload signed-URL refresh ─────────────────────────────
// uploadHomeownerPhoto bakes a signed URL into the photo doc with a 7-day
// expiry (the per-request max). Its own comment predicted the consequence and
// deferred it: "a future wave will move all rep gallery reads through
// signImageUrl on demand". Until that wave, the baked URL simply dies — and
// the first person to see it die is the homeowner, looking at the broken tile
// where the photo they sent their contractor used to be. The same doc feeds
// the rep's customer-page gallery, so it breaks on both sides at once.
//
// Re-sign lazily: only when the stored expiry is missing or inside the renewal
// window, so the portal's 30s poll does not mint a new URL every tick. Docs
// written before urlExpiresAt existed fall back to uploadedAt, and anything
// older than the 7-day life is treated as stale.
//
// Best-effort throughout. getSignedUrl needs roles/iam.serviceAccountTokenCreator
// on the runtime SA; if that is ever revoked this must degrade to the stale URL
// rather than blanking a gallery — see the photo-token cutover note.
const HOMEOWNER_URL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HOMEOWNER_URL_RENEW_MS = 24 * 60 * 60 * 1000; // re-sign inside 24h of death

function _homeownerUrlIsStale(p, nowMs) {
  const exp = typeof p.urlExpiresAt === 'number'
    ? p.urlExpiresAt
    : (p.uploadedAt && p.uploadedAt.toMillis ? p.uploadedAt.toMillis() + HOMEOWNER_URL_TTL_MS : 0);
  return !exp || exp - nowMs < HOMEOWNER_URL_RENEW_MS;
}

// `path` and `source` are on a CLIENT-writable doc, and the signature is the
// admin SDK's, so it reads any object in the bucket. Review R3-3 (2026-10-06):
// a rep planted source:'homeowner' + a victim's path on their own photo and
// got a 7-day read URL written back to them. Only the object the portal
// upload itself writes — homeowner-uploads/{ownerUid}/{leadId}/ — is signed.
function _isHomeownerUploadPath(path, ownerUid, leadId) {
  if (typeof path !== 'string' || !path) return false;
  if (typeof ownerUid !== 'string' || !ownerUid || ownerUid.includes('/')) return false;
  if (typeof leadId !== 'string' || !leadId || leadId.includes('/')) return false;
  if (path.includes('..') || path.includes('//') || path.includes('\\')) return false;
  return path.startsWith(`homeowner-uploads/${ownerUid}/${leadId}/`);
}

async function _refreshHomeownerPhotoUrls(docs, nowMs, ownerUid, leadId) {
  const fresh = new Map();
  const stale = docs.filter((d) => {
    const p = d.data();
    return p.source === 'homeowner' && typeof p.path === 'string' && p.path
      && _isHomeownerUploadPath(p.path, ownerUid, leadId)
      && _homeownerUrlIsStale(p, nowMs);
  });
  if (!stale.length) return fresh;
  await Promise.all(stale.map(async (d) => {
    try {
      const expires = nowMs + HOMEOWNER_URL_TTL_MS;
      const [url] = await getStorage().bucket().file(d.data().path).getSignedUrl({
        action: 'read', expires,
      });
      fresh.set(d.id, url);
      // Write back so the rep's gallery — which reads the same doc and does
      // NOT go through here — gets the fresh URL too.
      await d.ref.update({ url, urlExpiresAt: expires });
    } catch (e) {
      // Keep the stale URL. A broken tile is better than a blank gallery, and
      // far better than a 500 on the whole portal.
      logger.warn('homeowner photo url refresh failed', { photoId: d.id, err: e && e.message });
    }
  }));
  return fresh;
}

// The three fields of a link that say whose customer it is NOW, for path-owner.js keptOwnerForRequest. The action handlers that
// reserve a quota slot in a transaction hand back only a few of the token's fields; this rides along as its own `link` so that
// `tok.companyId` keeps meaning what it always did (sendPortalMessage reads it as the thread's tenant key).
const _linkOf = (data) => ({ ownerUid: data.ownerUid, mergedFromLeadId: data.mergedFromLeadId, companyId: data.companyId });
// The portal's reads take no orderBy (a composite index, and a row missing the
// field would vanish), so they come back in document-id order. Read wide, then
// keep the newest in memory: a small limit dropped new items at random.
const PORTAL_READ_LIMIT = 500;
const PORTAL_PHOTO_CAP = 50;
const SHARED_SET_CAP = 500;   // once photos are numbered, the whole shared set (photo-set.js)
const _createdMs = (d) => {
  const t = d.createdAt || d.uploadedAt;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
};

// The shared photos of this lead that belong to its company, newest first.
// A photo's userId is always its uploader and companyId is frozen at create
// (firestore.rules), so: the record says this company; or it is the link
// owner's; or it carries no companyId and its uploader is on this team.
async function _companyPhotos(db, docs, tok, lead, tenant, wholeSet) {
  const onTeam = new Map();
  const keep = [];
  for (const d of docs) {
    const p = d.data();
    if (p.deleted !== true && await PF.photoIsOurs(db, p, tok, lead, tenant, onTeam)) keep.push(d);
  }
  keep.sort((a, b) => _createdMs(b.data()) - _createdMs(a.data()));
  return wholeSet ? keep.slice(0, SHARED_SET_CAP) : keep.slice(0, PORTAL_PHOTO_CAP);
}

// 2026-10-08 (review R3 item 3): the homeowner action endpoints below used to
// check only expiry. Both readers apply the ONE full link check
// (portal-authz.js portalTokenRefusal + portalLinkRefusal): expiry,
// revocation, the replay cap and the lead match.
//
// Plain read. Returns { tok, lead } or { refusal }.
async function _readPortalLink(db, token) {
  const tokSnap = await db.doc(`portal_tokens/${token}`).get();
  const tok = tokSnap.exists ? tokSnap.data() : null;
  const tokRefusal = portalTokenRefusal(tok, Date.now());
  if (tokRefusal) return { refusal: tokRefusal };
  const leadSnap = await db.doc(`leads/${tok.leadId}`).get();
  const lead = leadSnap.exists ? (leadSnap.data() || {}) : null;
  const refusal = portalLinkRefusal(tok, lead, Date.now());
  return refusal ? { refusal } : { tok, lead };
}

// Inside a quota-reservation transaction (upload / callback / message): the
// same check on transactional reads, plus the preview refusal, thrown as the { _http, _msg } error those
// handlers already map to a response (plus _code). Returns the token data.
async function _txReadPortalLink(tx, db, tokRef) {
  const snap = await tx.get(tokRef);
  const tok = snap.exists ? snap.data() : null;
  let refusal = portalTokenRefusal(tok, Date.now());
  if (!refusal) {
    const leadSnap = await tx.get(db.doc(`leads/${tok.leadId}`));
    refusal = portalLinkRefusal(tok, leadSnap.exists ? (leadSnap.data() || {}) : null, Date.now());
  }
  refusal = refusal || previewRefusal(tok);
  if (refusal) {
    const e = new Error(refusal.code);
    e._http = refusal.status; e._msg = refusal.error; e._code = refusal.code;
    throw e;
  }
  return tok;
}

exports.getHomeownerPortalView = onRequest(
  {
    region: 'us-central1',
    // Wave 87: CORS lockdown. Was `cors: true` (any origin), which
    // let any page on the web POST to this endpoint and harvest the
    // redacted portal view if they could guess/intercept a token.
    // The actual call site is portal.html on our own domain — the
    // statically-generated portal HTML in Firebase Storage doesn't
    // hit this endpoint (its data is baked in at generation time).
    // So the allowlist is exactly the same as the rep-facing
    // endpoints above. If/when we serve portal HTML from a custom
    // sub-domain, add it here explicitly.
    cors: CORS_ORIGINS,
    // R-05 sizing: homeowner-facing (not a rep path), so volume is
    // bounded by "number of active portal links × opens". At 10k
    // signed homeowners with an avg 3 opens/week during a storm
    // spike that's ~500/hour sustained, burst to maybe 2000 concurrent
    // during an email blast. 80×80 = 6.4k ceiling gives 3× headroom.
    maxInstances: 80,
    concurrency: 80,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    // F-06: POST only. Previously accepted GET with the token in the
    // query string, which leaked via access logs / Referer / browser
    // history on every homeowner pageload. portal.html now POSTs.
    if (req.method !== 'POST') { res.status(405).end(); return; }

    // Rate-limit per IP — 30/min is plenty for a homeowner on the
    // page and stops an attacker from brute-forcing tokens.
    if (!(await httpRateLimit(req, res, 'portal:ip', 30, 60_000))) return;

    const token = (req.body && req.body.token) || '';
    // Charset-validate (not just length): a token with a '/' makes an odd-segment
    // Firestore path that throws uncaught → opaque 500 instead of a clean 400.
    // Minted tokens are [A-Za-z0-9]; mirrors deal-acceptance.js's guard.
    //
    // `code` is the stable, machine-readable half of every error this
    // endpoint returns. The portal keys its copy off it because the status
    // alone cannot separate the two 429s below, which need opposite advice,
    // and because 400 here means "the link arrived truncated" — a real and
    // common outcome of an SMS client clipping a long URL, which the page
    // used to answer with "please try again in a moment". Statuses are
    // unchanged; a portal build that predates this ignores `code` and falls
    // back to them. The other six portal endpoints still carry the bare
    // guard — uniform codes there are a follow-up, not this slice.
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token', code: 'bad_token' });
      return;
    }
    // The live poller (portal.js, every 30s while the tab is foreground) hits
    // this same endpoint. A poll inside a session is a continuation of an
    // open, NOT a new "use" — counting every poll would brick the portal in
    // ~50min of an open tab (QA finding). But a poll is still a request on
    // the link: since 2026-10-08 it is cap-checked like any other (a used-up
    // or revoked link stops answering polls too), and a poll with no counted
    // open in the last 12h spends one use (viewCountsAsOpen, portal-authz.js)
    // so `poll: true` is no longer a free pass around the replay cap.
    const isPoll = !!(req.body && req.body.poll);

    const db = getFirestore();
    const tokRef = db.doc(`portal_tokens/${token}`);
    const tokSnap = await tokRef.get();
    const tok = tokSnap.exists ? tokSnap.data() : null;
    // Codes this answers (the page keys its copy off them): unknown_link 404,
    // expired 410, too_many_opens 429 — see portalTokenRefusal.
    const tokRefusal = portalTokenRefusal(tok, Date.now());
    if (tokRefusal) {
      res.status(tokRefusal.status).json({ error: tokRefusal.error, code: tokRefusal.code });
      return;
    }
    const countsAsOpen = viewCountsAsOpen(tok, isPoll, Date.now());

    // Load lead, rep, latest estimate, and any photos the rep has
    // explicitly shared with the homeowner. Photos are gated by
    // `sharedWithHomeowner: true` — the rep flips the flag from
    // customer.html. We deliberately don't return EVERY photo
    // (homeowner doesn't need to see internal damage workups or
    // photos uploaded for a different lead by mistake).
    //
    // The gallery is capped at PORTAL_PHOTO_CAP — generous for a real
    // project, tight enough that a misclick can't dump 500 photos to the
    // homeowner page in one fetch.
    const [leadSnap, repSnap, estSnap, photoSnap, docSnap, envSnap, invSnap] = await Promise.all([
      db.doc(`leads/${tok.leadId}`).get(),
      db.doc(`users/${tok.ownerUid}`).get(),
      db.collection('estimates')
        .where('leadId', '==', tok.leadId)
        .limit(PORTAL_READ_LIMIT)
        .get(),
      // Whoever on the team took it (2026-12-22): _companyPhotos keeps this
      // company's, by the record, once the lead is in hand.
      db.collection('photos')
        .where('leadId', '==', tok.leadId)
        .where('sharedWithHomeowner', '==', true)
        .limit(PORTAL_READ_LIMIT)
        .get(),
      // Unfiltered + unordered, same as the rep-side reader
      // (docs/pro/js/customer-documents.js) — no composite index required,
      // so it cannot fail closed the way an index-less filtered query does.
      // The visibility filter happens in memory below.
      db.doc(`leads/${tok.leadId}`).collection('documents').get(),
      // Signed envelope paperwork (change orders, inspection reports, and
      // since 2026-10-04 the estimate contract itself — anything signed
      // through esign.html). Top-level collection, own leadId field.
      db.collection('esign_envelopes')
        .where('leadId', '==', tok.leadId)
        .where('status', '==', 'completed')
        .limit(PORTAL_READ_LIMIT)
        .get(),
      // Balance due (2026-09-16). Top-level collection, same
      // where('leadId', ...) pattern invoice-pipeline.js already queries by.
      db.collection('invoices')
        .where('leadId', '==', tok.leadId)
        .limit(PORTAL_READ_LIMIT)
        .get()
    ]);

    if (!leadSnap.exists) { res.status(404).json({ error: 'Project not found', code: 'project_missing' }); return; }
    const lead = leadSnap.data();
    // 2026-09-25 (review of PR #1777): a lead id can be re-created by another
    // tenant after a hard delete. The old tenant's link must not open the new
    // lead, and the estimates / e-sign envelopes / invoices below, found by
    // leadId alone, must be this tenant's. See portal-authz.js.
    const linkRefusal = portalLinkRefusal(tok, lead, Date.now());
    if (linkRefusal) {
      res.status(linkRefusal.status).json({ error: linkRefusal.error, code: linkRefusal.code });
      return;
    }
    // How long the link lasts moves with the job (portal-link-life.js). A lost customer's longer date is taken
    // back here too, in case the stage change did not get to it.
    const life = LinkLife.nextLife(tok, lead, Date.now(), LinkLife.on());
    const over = life && portalTokenRefusal(Object.assign({}, tok, { expiresAt: Timestamp.fromMillis(life.expiresAtMs) }), Date.now());
    if (over) {
      await LinkLife.touch(db, token, lead, Date.now()).catch(() => {});
      res.status(over.status).json({ error: over.error, code: over.code });
      return;
    }
    const tenant = portalTenant(tok, lead);
    // Who the page names as "your rep" today, not on the day the link was made.
    const { user: rep, name: repName } = await PRep.portalRepFor(db, tok, lead, repSnap.exists ? repSnap.data() : {});

    // Multi-tenant branding: resolve the tenant's legal name from its
    // companyProfile so a non-NBD rep's homeowner sees THEIR company name,
    // not NBD's. Keyed by the lead's companyId (falls back to the owner uid
    // for solo tenants — companyId === uid there). One best-effort read on
    // the already-async path; NBD (profile brand.legalName is already
    // 'No Big Deal Home Solutions', or profile absent) keeps the exact
    // rep.companyName || rep.company || NBD fallback below → byte-identical.
    let tenantName = '';
    // Full white-label (2026-07-19): expose the tenant's OWN logo + accent to
    // the portal renderer. Only tenant-set values leak out (never NBD's
    // defaults — same identity rule as client _resolveBrand), the logo must
    // be https, and NBD itself keeps {name only} so the client's hardcoded
    // NBD logo/footer stay byte-identical.
    let tenantLogoUrl = '';
    let tenantColors = null;
    let tenantContact = {};   // brand.contact, for the footer's phone / email (Grok QA 2026-12-20, 4D)
    // The tenant's time zone for the Kentucky pay-link hold (the same read as
    // functions/stripe.js: KyLaw.resolveTimeZone(companyProfile)).
    let kyTz = KyLaw.DEFAULT_TIME_ZONE;
    const tenantKey = reviewTenantKey(tok, lead);
    // Where a Zelle payment goes (2026-10-04, zelle-contact.js): the tenant's
    // own brand.contact.zelle* pair; NBD's defaults ((859) 420-7382 or jd@ —
    // never info@) only when tenantKey IS the NBD platform tenant — keyed on
    // the companyId, never the brand strings (a tenant that never set
    // legalName looks like NBD by brand). No profile at all → no Zelle line,
    // unless this IS the platform owner.
    let zelleBrand = (tenantKey && String(tenantKey) === PORTAL_NBD_OWNER_UID) ? null : undefined;
    const _portalIsNbd = !tenantKey || String(tenantKey) === PORTAL_NBD_OWNER_UID;
    const _approvedTenant = await approvedTenantFor(db, tenantKey, _portalIsNbd);
    if (tenantKey) {
      try {
        const cpSnap = await db.doc(`companyProfile/${tenantKey}`).get();
        if (cpSnap.exists) {
          try { kyTz = KyLaw.resolveTimeZone(cpSnap.data() || {}); } catch (_) { /* default zone */ }
          const _b = (cpSnap.data() || {}).brand || {};
          zelleBrand = _b;
          tenantContact = (_b.contact && typeof _b.contact === 'object') ? _b.contact : {};
          const _ln = _b.legalName || '';
          const _isTenant = _ln && _ln !== 'No Big Deal Home Solutions';
          tenantName = _isTenant ? _ln : '';  // NBD-name guard (byte-identical; mirrors render-pdf.js/sms-functions.js)
          if (_isTenant) {
            if (typeof _b.logoUrl === 'string' && /^https:\/\//i.test(_b.logoUrl)) tenantLogoUrl = _b.logoUrl;
            const _c = _b.colors || {};
            const HEX = /^#[0-9a-f]{3,8}$/i;
            const accent = HEX.test(_c.accent || '') ? _c.accent : null;
            const primary = HEX.test(_c.primary || '') ? _c.primary : null;
            if (accent || primary) tenantColors = { accent, primary };
          }
        }
      } catch (e) {
        logger.warn('[portal] tenant resolve failed', { err: e.message });
      }
    }

    // Pick the latest SHARED estimate (createdAt desc). In-memory sort to
    // avoid a composite-index requirement for this rarely-hit path.
    //
    // This used to be estimates[0] with no filter at all. Estimates are
    // created with only {createdAt, userId, companyId} — no status, no
    // sentAt, no share flag — so the newest save was on the homeowner's
    // phone within seconds, whatever it was. A rep pricing three tiers side
    // by side published the scratch one, labelled "Draft" next to a real
    // dollar figure. Pricing control is the deal; the rep decides when a
    // number leaves the building, not the sort order.
    //
    // Three signals count as "the rep meant this to be seen", any one of:
    //   • sharedWithHomeowner — stamped by the Share button on the estimate
    //     row (shareEstimateViewLink), the rep's existing deliberate gesture
    //   • the signature lifecycle — putting it out for signature IS sharing
    //   • sentAt — set by the flows that email/text it out
    // Anything else is private and the portal renders no estimate card.
    //
    // Deliberately NOT grandfathered: estimates predating this carry none of
    // the three, so they stay hidden until the rep re-shares. Hiding a price
    // the customer already saw is recoverable in one click; leaking one the
    // rep never approved is not.
    // (isSharedEstimate is module-level since 2026-11-14: getEstimateForView
    // applies the same gate, review M2.)

    // An archived (soft-deleted) estimate is gone for the homeowner too, as a
    // hard-deleted one was (review R5-8-2).
    const estimates = estSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.deleted !== true)
      .filter(e => recordInPortalTenant(e, ['userId'], tenant));
    estimates.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() || 0;
      const tb = b.createdAt?.toMillis?.() || 0;
      return tb - ta;
    });
    // Signed by ANY path (audit M1, 2026-10-07): a deal-room acceptance never
    // touches the estimate's signatureStatus, so the card read "Sent to you"
    // from signing to paid in full. This lead's accepted deal rooms (tenant-
    // filtered) count, as do the signed price stamp and the job's own stage.
    // Best-effort: a failed read only loses the deal-room signal.
    let _deals = [];
    try {
      const ds = await db.collection('deal_rooms').where('leadId', '==', tok.leadId).limit(PORTAL_READ_LIMIT).get();
      _deals = ds.docs.map((d) => d.data() || {}).filter((d) => recordInPortalTenant(d, ['userId'], tenant));
    } catch (e) {
      logger.warn('portal deal-room read failed', { err: e && e.message });
    }
    // The estimate that carries the signature (or is out for one) wins over a
    // newer unsigned add-on (money review 2026-11-14, finding 6): a $2,300
    // gutter estimate shared after the roof was signed never takes the card.
    const latest = PAS.pickPortalEstimate(estimates, isSharedEstimate, _deals, lead.primaryEstimateId);
    // Another estimate carries the signature: job-level signals are not this one's.
    const _signedElsewhere = !!latest && estimates.some((e) => e.id !== latest.id && PAS.estimateIsSigned(e));
    // The card's money is the SIGNED price once there is one (review R6-2-2,
    // Jo 2026-10-07): a rep's later edit is not what the homeowner signed or
    // is billed, so "✓ Signed" never sits beside a re-priced total
    // (signed-price.js portalPriced; a revision out for a new signature shows
    // the revision — that is what they are being asked to sign).
    const latestPriced = latest ? portalPriced(latest) : null;

    // REDACTION: only non-sensitive fields reach the homeowner.
    // No claim details, no internal notes, no rep commission, no
    // other leads.

    // In-house signing link (2026-10-04 — BoldSign retired; this used to
    // mint a BoldSign embed URL with a key that was never set). When the
    // shared estimate is out for signature through an envelope
    // (esign-envelope.js sendEstimateEnvelope), hand the homeowner the live
    // single-use esign.html link — the same one their email carries — and
    // once it is signed, a short-lived link to the executed PDF.
    //
    // Only while it is the FIRST signer's turn: the portal token is the
    // homeowner's, and handing it a co-owner's link would let one person
    // sign for both. A co-owner signs from their own email.
    const _isMyEnvelope = (e) => e.leadId === tok.leadId && recordInPortalTenant(e, ['ownerUid'], tenant);
    // One estimate's links and what the customer does with it next (estimate-next-step.js).
    const _jobStartMs = await SWK.jobStart(db, (x) => x.get(), tok.leadId, lead).catch(() => 0);
    const _replaced = SWK.replacedIds({ estimates, deals: _deals, links: [], documents: docSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      envelopes: envSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(_isMyEnvelope) }, _jobStartMs);
    const _isPreview = tok.purpose === 'preview';
    const _envelopeLinks = async (est) => {
      let signUrl = null, cosigner = false, signedEnvelopeUrl = null, dealUrl = null;
      const replaced = !!est && _replaced.has(est.id);
      const signed = !!est && (PAS.estimateIsSigned(est) || _deals.some((d) => PAS.dealIsAccepted(d) && d.estimateId === est.id));
      if (est) {
        try {
          const l = await NextStep.envelopeLink(db, est, _isMyEnvelope, Date.now());
          signUrl = replaced ? null : l.signUrl; cosigner = l.cosigner;
          const e = l.envelope && l.envelope.data;
          if (e && e.status === 'completed' && e.customerHidden !== true && typeof e.signedPath === 'string' && e.signedPath) {
            signedEnvelopeUrl = PF.paperUrl(token, l.envelope.id);
          }
          if (!signUrl && !signed && !replaced) dealUrl = await NextStep.dealLink(db, tok, est.id, Date.now());
        } catch (err) {
          logger.warn('portal in-house sign link failed', { err: err && err.message });
        }
      }
      const next = est ? NextStep.nextStep({ est, signed, replaced, signUrl, dealUrl, cosigner, preview: _isPreview, repName, nowMs: Date.now(), timeZone: kyTz }) : null;
      // A rep's Preview is not the homeowner: esign.html marks the envelope
      // 'viewed' (with the opener's IP) the moment it loads, and the signing
      // certificate prints that as the signer's first view. So the preview never
      // carries the live single-use link; the card falls back to "Check your email".
      if (_isPreview) signUrl = null;
      return { signUrl, signedEnvelopeUrl, next };
    };
    const { signUrl, signedEnvelopeUrl, next: _nextStep } = await _envelopeLinks(latest);

    // Project progress — see ./homeowner-progress.js. This view and
    // submitCustomerRating both resolve through it, so the rating card can
    // never render on a job whose rating the server will then refuse.
    const tenantInvoices = _tenantInvoices(invSnap.docs, tenant);
    // This lead's appointments, tenant-filtered like the deal rooms; a failed read only loses the card.
    let _appts = [];
    try {
      const as = await db.collection('appointments').where('leadId', '==', tok.leadId).limit(PORTAL_READ_LIMIT).get();
      _appts = as.docs.map((d) => d.data() || {}).filter((a) => recordInPortalTenant(a, ['userId', 'repUid'], tenant));
    } catch (e) {
      logger.warn('portal booking read failed', { err: e && e.message });
    }
    const _claim = KyLaw.claimPanelMode(lead);
    const _insurance = _claim === 'full' || _claim === 'summary';
    // The estimate on the card, or a proposal on the documents shelf (portal-booking.js quoteOnPage).
    const _quoted = PortalBooking.quoteOnPage({ estimate: latest, docs: docSnap.docs.map((d) => d.data() || {}).filter(_isDocVisibleToHomeowner), insurance: _insurance, jobStartMs: _jobStartMs });
    const hp = resolveHomeownerProgress(lead, {
      invoices: tenantInvoices,
      repName,
      signed: PAS.jobIsSigned({ lead, estimates, deals: _deals, envelopes: envSnap.docs.map((d) => d.data() || {}).filter((e) => recordInPortalTenant(e, ['ownerUid'], tenant)), documents: docSnap.docs.map((d) => d.data() || {}) }),
      today: ProductionFlow.nyDate(Date.now()),
      estimate: latest,
      quoted: _quoted,
      visited: PortalBooking.visitHappened(_appts, Date.now(), _jobStartMs),
    });
    // "Book a time" only while there is something to book (portal-booking.js).
    const _bookingOffer = PortalBooking.bookingOffer(hp, latest ? !PAS.estimateIsSigned(latest) : _quoted, lead, _insurance);
    // An adjuster visit is offered on an insurance job only (J-135 A20).
    if (_bookingOffer && _insurance) _bookingOffer.insurance = true;
    const progress = {
      // [{key, label, state: done|current|upcoming|skipped}] — labels come
      // from HOMEOWNER_PROGRESS_COPY; the client renders, it never words.
      milestones:    hp.steps,
      currentKey:    hp.currentKey,
      currentIndex:  hp.currentIndex,
      currentLabel:  hp.currentLabel,
      // May carry {date} — the client fills it in the reader's timezone.
      currentBlurb:  hp.currentBlurb,
      pending:       hp.pending,
      doneCount:     hp.doneCount,
      total:         hp.total,
      nextLabel:     hp.nextLabel,
      paidInFull:    hp.paidInFull,
      paidLine:      hp.paidLine,
      warrantyOnFile: hp.warrantyOnFile,
      // Set below, once the balance is known: the existing rep-sent Stripe
      // link, and ONLY while the current step is an unpaid Final payment.
      payLink:       null,
      copy:          Object.assign({}, HOMEOWNER_PROGRESS_COPY.ui, { bookLink: (_bookingOffer && _bookingOffer.title) || hp.work.visit.book }),
      // The job ran past its day, or is finished: the date is history, not a plan
      // ("Scheduled for ..." on a finished job, J-128 C4).
      // Billed early is neither: only the day itself says so.
      datePassed:    hp.behind === 'billed' ? hp.dayPassed : hp.behind === 'finished' || hp.behind === 'day_passed' || (hp.currentIndex > STEP_KEYS.indexOf('build') && !hp.laterDay),
      // The install date. crm-stages.js requires scheduledDate on EVERY track
      // to reach CREW_SCHEDULED (tests/crm-required-fields.test.js guards it),
      // so from that stage on this is a real commitment a rep typed, not a
      // guess — and it was the one question the portal could not answer.
      //
      // Shipped as the raw YYYY-MM-DD string ON PURPOSE. The past/today/future
      // decision has to be made in the READER's timezone and this function
      // runs in UTC, so formatting or comparing here would be wrong for every
      // homeowner. Shape-validated so a malformed value renders nothing rather
      // than "Invalid Date" on a customer's screen.
      scheduledDate: /^\d{4}-\d{2}-\d{2}$/.test(String(lead.scheduledDate || ''))
        ? lead.scheduledDate
        : null,
      // {scheduledStart, scheduledDurationMin, scheduledEndDate} or null —
      // "…· arriving around 7:00 am · 2-day job" on the card. Whitelisted by
      // scheduleWindowFor() above; no other lead field rides along.
      scheduleWindow: scheduleWindowFor(lead),
      // The Monday of the week the job is planned for, sent ONLY while there
      // is no exact date (Jo, 2026-09-29: book a week first, then "walk down"
      // the days). Raw YYYY-MM-DD for the same reader-timezone reason as
      // scheduledDate; shape-validated.
      scheduledWeek: (!/^\d{4}-\d{2}-\d{2}$/.test(String(lead.scheduledDate || ''))
          && /^\d{4}-\d{2}-\d{2}$/.test(String(lead.scheduledWeek || '')))
        ? lead.scheduledWeek
        : null,
      // {inspected: <ISOString>, estimate_sent: ..., ...} — only keys the
      // lead has actually reached carry a date; see milestoneDatesFor above.
      milestoneDates: milestoneDatesFor(lead),
      // [{title, scheduledDate|scheduledWeek, scheduleWindow}] — see otherJobsFor.
      otherJobs: [],
    };
    // Walkthrough videos a person marked "Show the customer" (job-clips-core.js): the silent copy only. No read at
    // all on a job without one.
    let clips = [];
    if (lead.clipsShared === true) {
      try {
        clips = await require('./job-clips-core').forCustomer(require('./job-clips')._deps({ db }), tok.leadId, lead, (c) => recordInPortalTenant(c, ['userId'], tenant), PF.clipUrls(token));
      } catch (e) { logger.warn('portal clips read failed', { err: e && e.message }); }
    }
    try {
      const js = await db.collection('leads').doc(tok.leadId).collection('jobs').get();
      progress.otherJobs = otherJobsFor(lead, js.docs.map((d) => Object.assign({ id: d.id }, d.data())));
    } catch (e) {
      logger.warn('portal other-jobs read failed', { err: e && e.message });   // the main card still renders
    }

    // Refresh any homeowner-upload URL that is dead or nearly dead: the rep's
    // gallery reads it. The customer's page gets its own addresses (portal-files.js).
    // A homeowner upload sits under the rep who held the lead that day; only
    // the server writes those rows, so each row's own userId names its folder.
    // The shared sets (photo-set.js); null while that switch is off. With it on the page shows those photos and no
    // others, the current job first and lowest number first, because every paper that leaves here points at them by
    // number. A photo the customer sent us is on it once someone here has put it in the set.
    const _set = await PhotoNumbers.forPortal({ db }, tok.leadId, lead, photoSnap.docs, { seen: !VK.isStaffView(req, tok, lead) });
    const _in = (id) => (_set ? _set.of(id) : null);
    // In a shared set a photo's own description goes with it, as on the reports, through the same wording rules.
    const _said = (p) => (_set ? PRG.words(PhotoNumbers.caption(p), 'homeowner') : '');
    const photoDocs = await _companyPhotos(db, _set ? photoSnap.docs.filter((d) => _in(d.id)) : photoSnap.docs, tok, lead, tenant, !!_set);
    if (_set) photoDocs.sort((a, b) => _in(a.id).j - _in(b.id).j || _in(a.id).n - _in(b.id).n);
    for (const uid of new Set(photoDocs.map((d) => d.data()).filter((p) => p.source === 'homeowner').map((p) => p.userId))) {
      await _refreshHomeownerPhotoUrls(photoDocs, Date.now(), uid, tok.leadId);
    }

    // Documents shelf (2026-09-16). One visibility rule on
    // leads/{id}/documents since 2026-12-22 (portal-doc-policy.js): the rep
    // shared THIS row, and it is a kind of document a homeowner may be given.
    // Nothing is shown by itself, generated documents included.
    //
    // A generated row persists its content as HTML at `htmlPath`, never a
    // direct URL — functions/document-view.js's header explains why a signed
    // Storage URL is wrong for HTML specifically (it would execute
    // same-origin as storage.googleapis.com, unlike a PDF or image). Those
    // rows carry viaHtml:true instead of a url; the client fetches the bytes
    // through getPortalDocumentHtml below, which re-derives this EXACT
    // visibility gate server-side from the token before returning anything —
    // a client can't widen its own access by guessing a docId that wasn't in
    // the list it was handed.
    //
    // An uploaded row carries its Storage link, which works for ever for anyone
    // holding it. The customer gets an address of ours instead, checked on every
    // load (portal-files.js); the rep's own link in the CRM is untouched.
    const _visibleDocRows = docSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(_isDocVisibleToHomeowner);
    const _generatedDocs = (await Promise.all(_visibleDocRows.map(async (d) => {
      const file = typeof d.url === 'string' && /^https:\/\//i.test(d.url) ? d.url : '';
      return {
        id: d.id,
        name: docTitle(d),
        date: d.uploadedAt?.toDate?.()?.toISOString()
          || d.createdAt?.toDate?.()?.toISOString()
          || (typeof d.date === 'string' ? d.date : null),
        // Our own file: an address that dies with the link. A link the rep saved to another site is as it was.
        url: file ? (/^https:\/\/firebasestorage\.googleapis\.com\//i.test(file) ? PF.docUrl(token, d.id) : file)
          : (await PF.filedPdfIsOurs(db, d, tok.leadId, lead).catch(() => false) ? PF.docUrl(token, d.id) : null),
        viaHtml: !file && !d.pdfPath && typeof d.htmlPath === 'string' && !!d.htmlPath,
      };
    }))).filter(d => d.url || d.viaHtml); // nothing safe to show → drop it

    // Signed envelope paperwork (change orders, inspection reports, the
    // estimate contract — anything signed through esign.html). These ARE plain PDFs in Storage (signed.pdf,
    // application/pdf) — the HTML-execution concern above doesn't apply, so
    // a short-lived signed URL is the right, standard tool here, same as
    // _refreshHomeownerPhotoUrls above.
    const _signedMs = (d) => d.data().signedAt?.toMillis?.() || 0;
    const _newestSigned = envSnap.docs.slice().sort((a, b) => _signedMs(b) - _signedMs(a)).slice(0, 20);
    const _esignDocs = _newestSigned.map((d) => {
      const e = d.data();
      if (!recordInPortalTenant(e, ['ownerUid'], tenant)) return null;
      if (typeof e.signedPath !== 'string' || !e.signedPath) return null;
      if (e.customerHidden === true) return null;   // the rep took this signed paper off the page (portal-share.js)
      return { id: d.id, name: signedTitle(e), date: e.signedAt?.toDate?.()?.toISOString() || null, url: PF.paperUrl(token, d.id), viaHtml: false };
    }).filter(Boolean);

    // Reports Jo shared with "Share link" (CUSTOMER-PORTAL-PLAN Phase 4):
    // shown only once shared, only while the share is live, only as a
    // /report/<token> link (portal-booking.js sharedReportRows).
    const _sharedReports = PortalBooking.sharedReportRows(
      docSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      new Set(_visibleDocRows.map((d) => d.id)),
      Date.now()
    );
    const _portalDocuments = _generatedDocs.concat(_esignDocs, _sharedReports)
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    // Balance due / pay (2026-09-16), READ-ONLY. Surfaces data that already
    // exists — never mints a new payment link. stripePaymentLink is written
    // by docs/pro/js/invoice-pipeline.js only after a rep calls
    // createStripePaymentLink (functions/stripe.js), and is cleared back to
    // null by markPaid; there is no path here for a homeowner to charge
    // themselves without a rep having sent a link first. One card for every
    // invoice that still has a balance, newest first (2026-12-22; it used to
    // be the newest only) — most jobs have exactly one.
    // Same tenant-filtered list and the same "still owes" predicate the
    // tracker's Final payment step used above — the card and the step cannot
    // disagree about whether money is owed. invoiceOwes goes through
    // invoice-owed.js's isOwedInvoice: a draft (incl. the server's draft
    // deposit invoice, #2131) was never sent — showing it here would bill
    // the homeowner before Jo taps Send. Void / cancelled / deleted are not
    // owed either.
    const _unpaidInvoices = tenantInvoices
      .filter(invoiceOwes)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    const _balanceCardFor = (_unpaidInvoice) => {
    // Pay link: stripePaymentLink OR stripeHostedUrl (a Stripe Invoice —
    // this read only the first, so a Stripe invoice showed no Pay Now), and
    // never while the Kentucky insurance hold applies: a hosted Stripe
    // invoice is minted outside createStripePaymentLink's gate. https only.
    const _payUrl = _unpaidInvoice ? KyLaw.payUrlUnlessHeld(lead, _unpaidInvoice, Date.now(), kyTz) : '';
    // What is due NOW (review R2-2-6): the rest of the deposit while it is
    // unmet, else the balance — invoice-charge.js, the same rule
    // createStripePaymentLink charges — and Pay Now only when the link
    // charges exactly that (portalBalanceCard).
    // While the Kentucky hold applies nothing is due, and the card says what
    // happens next instead of "Balance due" (money audit H2, 2026-10-07).
    const _kyHold = _unpaidInvoice ? KyLaw.payLinkHold(lead, _unpaidInvoice, Date.now(), kyTz) : null;
    const _dueCard = _unpaidInvoice ? InvoiceCharge.portalBalanceCard(_unpaidInvoice, _payUrl, _kyHold) : null;
    const _balance = _dueCard ? {
      ..._dueCard,
      // "Pay by bank (ACH) — lower fees" shows only beside a real link (the
      // Kentucky hold above blanks the link, and with it this line; so does
      // portalBalanceCard when the link would not charge what is due now).
      // ACH is requested only on the NBD platform account's links
      // (functions/stripe.js), so only its customers are told about it.
      payByBank: !!_dueCard.stripePaymentLink && require('./zelle-contact').isNbdCompany(tenantKey ? String(tenantKey) : ''),
      // Zelle is a way to pay, so it obeys the same Kentucky hold as the link.
      // An invoice waiting on the carrier's numbers asks for nothing either.
      zelle: (typeof zelleBrand === 'undefined' || (_kyHold && _kyHold.held) || !(_dueCard.amountCents > 0)) ? null
        : (require('./zelle-contact').zelleContactOf(zelleBrand, tenantKey ? String(tenantKey) : '').text || null),
    } : null;
    // Pay panel (CUSTOMER-PORTAL-PLAN Phase 3): a bank payment already in
    // flight withholds the link (no paying twice) and the invoice number
    // rides along. portal-pay.js never talks to Stripe.
    return PortalPay.withPayExtras(_balance, _unpaidInvoice);
    };
    // "Nothing is due yet" is said once, and only when it is true of the whole
    // job: never beside an invoice that does have something due.
    const _allCards = _unpaidInvoices.map(_balanceCardFor).filter(Boolean);
    const _dueCards = _allCards.filter((c) => c.amountCents > 0 || c.processingCents > 0);
    const _payCards = _dueCards.length ? _dueCards : _allCards.slice(0, 1);
    const _payCard = _payCards[0] || null;
    const _linkCard = _payCards.find((c) => c.stripePaymentLink) || null;
    // The tracker's "Pay your invoice" link is this SAME already-sent link —
    // never a new one. A Kentucky insurance job's link is withheld at
    // creation (stripe.js runs ky-insurance-law.js server-side), so a held
    // invoice has no link here and the step shows no button. Only while the
    // current step is an unpaid Final payment: the build is done by then, so
    // this is never an ask for money up front.
    if (hp.currentKey === 'payment' && hp.pending && _linkCard) {
      progress.payLink = _linkCard.stripePaymentLink;
    }

    // (_deals is read above, before the card's estimate is picked.)
    const _signedVia = PAS.signedVia({
      estimate: latest, deals: _deals, progress: hp,
      primaryEstimateId: lead.primaryEstimateId || null, signedElsewhere: _signedElsewhere,
    });
    const _jobStatus = PAS.portalJobStatus({
      progress: hp, via: _signedVia, invoices: tenantInvoices, signatureStatus: latest && latest.signatureStatus,
    });
    // Signed, but no signed price was locked on this estimate (a legacy deal
    // room, a signature by the job's stage alone, a pre-stamp e-sign): its
    // saved total may be a later edit, so "✓ Signed" carries no amount
    // (review 2026-11-14). A revision out for a new signature is the ask, so
    // it keeps its amount.
    const _pricePending = !!latest && !!_signedVia && !hasSignedPrice(latest)
      && latest.signatureStatus !== 'sent' && latest.signatureStatus !== 'viewed';
    // What was paid, when and how (audit M3) — from the invoices' payments[]
    // ledger, in cents, redacted (no processor ids, notes or proof paths).
    const _paid = PAS.paidSummaryFor(tenantInvoices);

    // Install-day "Today" card (CUSTOMER-PORTAL-PLAN Phase 2): crew company,
    // forecast, Jo's note. Never throws, never waits on weather longer than
    // portal-today.js WEATHER_BUDGET_MS.
    // The next Cal.com appointment, with reschedule / cancel on Cal.com's own
    // pages while the job is still at inspection or estimate (Phase 4).
    const _booking = PortalBooking.bookingCard(_appts, hp.currentKey, Date.now());

    // Roof Care Plan (Phase 6): a member sees their plan; the offer shows only
    // in CARE_PLAN_MODE=live, on NBD's own jobs, once the work is done.
    let _carePlan = null;
    try {
      const CPL = require('./care-plan-logic');
      _carePlan = require('./portal-care-plan').carePlanCard(lead, hp.currentKey, {
        mode: CPL.carePlanMode(process.env), isNbd: require('./zelle-contact').isNbdCompany(tenantKey ? String(tenantKey) : ''),
        pageUrl: CPL.PUBLIC_PAGE, prices: CPL.PRICES_CENTS,
      });
    } catch (e) {
      logger.warn('portal care plan card failed', { err: e && e.message });
    }

    let _today = null;
    try {
      _today = await PortalToday.loadToday(db, lead, { tenant: tenantKey, repName });
    } catch (e) {
      logger.warn('portal today card failed', { err: e && e.message });
    }

    // The estimates beside the card once one is signed (an add-on), newest first.
    const _otherEstimates = await Promise.all(PAS.estimatesBeside(estimates, isSharedEstimate, latest, _deals).slice(0, PAS.BESIDE_MAX).map(async (e) => {
      const priced = portalPriced(e);
      const links = await _envelopeLinks(e);
      return {
        id: e.id,
        // Signed with no locked price: no amount, as on the card (_pricePending).
        grandTotal: e.signatureStatus === 'signed' && !hasSignedPrice(e) ? null : (priced.grandTotal ?? priced.total ?? null),
        priceText: twoPrices(e),
        signatureStatus: e.signatureStatus || 'none',
        signUrl: links.signUrl,
        nextStep: links.next,
        createdAt: e.createdAt?.toDate?.()?.toISOString() || null,
      };
    }));

    const view = {
      // The words travel with the data (portal-today.js TODAY_COPY is the one copy).
      today: _today ? Object.assign({ copy: PortalToday.copyFor(hp.work) }, _today) : null,
      homeowner: {
        firstName: lead.firstName || '',
        lastName:  lead.lastName || '',
        address:   lead.address || '',
        // Step 16: expose customerId so the portal can build a stable
        // referral link (/refer.html?ref=NBD-0001). customerId is
        // already public — the rep shares it informally — and the
        // referral endpoint validates it server-side anyway.
        customerId: lead.customerId || null
      },
      // Step 16: referral counter, drives the "X friends sent your way"
      // pill in the portal's Refer-a-friend card.
      referralStats: lead.referralStats
        ? { sent: lead.referralStats.sent || 0 }
        : { sent: 0 },
      // Step 17: Digital Warranty Card payload — set when the rep
      // generates a warranty certificate from customer.html. Null
      // means no cert has been issued yet, in which case the portal
      // hides the warranty card entirely.
      warranty: lead.warranty ? {
        tier:        lead.warranty.tier || 'standard',
        tierLabel:   lead.warranty.tierLabel || '',
        tierDesc:    lead.warranty.tierDesc || '',
        work:        lead.warranty.work || '',
        installDate: lead.warranty.installDate || null,
        certNumber:  lead.warranty.certNumber || null,
        // The certificate's two warranty lines (2026-10-06): workmanship (the
        // NBD Pledge / the company's own) and the manufacturer warranty sold.
        pledgeLine:       lead.warranty.pledgeLine || '',
        workmanshipLine:  lead.warranty.workmanshipLine || '',
        manufacturerLine: lead.warranty.manufacturerLine || '',
        // 2026-09-15 (Warranty Claim lane): lets the portal swap the "Start a
        // warranty claim" button for a "Claim in progress" state instead of
        // letting the homeowner file a second report on top of an open one.
        // Deliberately just the id, not claim details — the portal has no
        // authenticated read of the warrantyClaims subcollection.
        openWarrantyClaimId: lead.openWarrantyClaimId || null,
      } : null,
      rep: {
        displayName:    repName || 'Your Rep',
        calcomUsername: rep.calcomUsername || null,
        calcomEventSlug: rep.calcomEventSlug || 'roof-inspection',
        // Optional per-visit-type slugs ({ adjuster, estimate, gutters, ... }).
        // booking-events.js on the client resolves these; absent, every kind
        // collapses to calcomEventSlug above, so a tenant that never set them
        // behaves exactly as before.
        calcomEventSlugs: (rep.calcomEventSlugs && typeof rep.calcomEventSlugs === 'object')
          ? rep.calcomEventSlugs
          : null,
        phone: rep.phone || null
      },
      company: {
        // register.js writes the company under `company` (not `companyName`),
        // so the old `rep.companyName` read always missed and fell back to NBD —
        // wrong-tenant branding for a non-NBD rep. Read both. Per-tenant
        // companyProfile (tenantName, from brand.legalName) is the canonical
        // source and wins when present; the rep.* reads cover pre-profile data.
        // Blank-name fallback (2026-10-05): NBD's name only on NBD's own
        // portal (tenant key = the NBD owner uid); another company with no
        // name set gets '' and isNbd:false so the client stays neutral
        // instead of reading a blank name as NBD.
        name: tenantName || rep.companyName || rep.company || (_portalIsNbd ? 'No Big Deal Home Solutions' : ''),
        isNbd: _portalIsNbd,
        // Tenant-set only (server-guarded https/hex); null/absent for NBD so
        // the client keeps its hardcoded NBD logo + footer byte-identical.
        logoUrl: tenantLogoUrl || null,
        colors: tenantColors,
        // How to reach the company, for the portal footer (Grok QA 2026-12-20, 4D):
        // the tenant's own brand.contact; NBD's numbers only on NBD's portal.
        phone: evLeadText(tenantContact.phone, 40) || (_portalIsNbd ? EV_NBD_PHONE : ''),
        email: evEmail(tenantContact.email) || (_portalIsNbd ? EV_NBD_EMAIL : ''),
        // NBD-only features (the "A video from Thursday" card): the tenant
        // key against NBD's owner uid, never the company name. A boolean, so
        // no uid reaches the page.
        isNbd: ThursdayGate.isNbdTenant(tenantKey)
      },
      progress,
      estimate: latest ? {
        id:              latest.id,
        builder:         latest.builder || 'classic',
        grandTotal:      _pricePending ? null : (latestPriced.grandTotal ?? latestPriced.total ?? null),
        pricePending:    _pricePending,
        // "$9,000 or $1,200" while a two-option quote waits for a pick; it has no total yet.
        priceText:       twoPrices(latest),
        // V2 estimate builder persists only the tier KEY (good/better/best),
        // not tierName, so the portal's tier-label line was dropped for all V2
        // estimates. Derive the label from the key when tierName is absent.
        // GBB audit, 2026-09-09: this map previously said 'Standard Reroof'/
        // 'Reroof Plus'/'Full Redeck' — a fifth, independent stale vocabulary
        // that fired for every V2 estimate (V2 never writes tierName at all),
        // showing a homeowner a name the rest of the app (contract, warranty
        // cert, estimate PDF) no longer uses. functions/ has no server-side
        // mirror of estimate-config.js's TIER_DISPLAY, so this literal map is
        // kept in sync by hand — it must match TIER_DISPLAY's labels exactly.
        // 2026-09-25: nothing at all when no tier applies. A Job Template
        // estimate's tier priced nothing and was a silent 'better' default,
        // so this line told gutter and repair customers they bought
        // "Preferred". tierApplies() is the shared rule (it also covers
        // template estimates saved before the fix — see its comment).
        tierName:        tierApplies(latestPriced)
          ? (latestPriced.tierName
            || ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' }[latestPriced.tier])
            || null)
          : null,
        signatureStatus: latest.signatureStatus || 'none',
        // The job's status in the homeowner's words once it is signed by any
        // path (null = not signed: the card shows the signature pill).
        jobStatus:       _jobStatus,
        signedVia:       _signedVia,
        signedAt:        latest.signedAt?.toDate?.()?.toISOString() || null,
        // signedDocumentUrl: historical BoldSign-signed estimates carry the
        // webhook's URL (kept readable); in-house ones get a fresh signed URL.
        signedDocumentUrl: latest.signedDocumentUrl || signedEnvelopeUrl || null,
        signUrl:         signUrl,
        // What to do with it: sign, wait, ask for a new one, or nothing (estimate-next-step.js).
        nextStep:        _signedVia && _nextStep && _nextStep.kind !== 'sign' && _nextStep.kind !== 'email' && _nextStep.kind !== 'cosigner' && _nextStep.kind !== 'preview'
          ? NextStep.nextStep({ est: {}, signed: true }) : _nextStep,
        lineCount: Array.isArray(latest.lines) ? latest.lines.length : null,
        // What is due at signing, in the rule's own words (deposit-rule.js via
        // the saved stamp, 2026-09-25) — the same sentence the homeowner's
        // quote, contract and invoice print. null when absent or stale.
        depositPlan: _pricePending ? null : safeDepositPlan(latestPriced),
        createdAt: latest.createdAt?.toDate?.()?.toISOString() || null
      } : null,
      otherEstimates: _otherEstimates,
      // What the booking card offers: { mode: visit|estimate|talk, kind, title } or null = no card.
      bookingOffer: _bookingOffer,
      bookingUrl: rep.calcomUsername && _bookingOffer
        ? ('https://cal.com/' + rep.calcomUsername + '/' + (rep.calcomEventSlug || 'roof-inspection'))
        : null,
      // Project photos the rep flipped to sharedWithHomeowner.
      // `urls` is always our own three sizes (200/600/1600 px,
      // portal-files.js), so the page never pulls a 3-5 MB iPhone
      // original over a phone connection. The redaction here matches the rest of this view: NO internal
      // notes, damageType, severity, location, tags — homeowner
      // only sees the picture, the phase, and an optional
      // homeowner-facing caption.
      photos: photoDocs.map(d => {
        const p = d.data();
        return {
          id: d.id,
          // Never a Storage address, and never the original file: it can carry the
          // house's GPS position, and it outlives this link (portal-files.js, 2026-12-30).
          urls: PF.photoUrls(token, d.id),
          url:  PF.photoUrls(token, d.id).full,
          phase: p.phase || 'During',
          caption: p.homeownerCaption || _said(p),
          ...(_set && _in(d.id).n ? { n: _in(d.id).n, j: _in(d.id).j } : {}),
          // 2026-09-16 (photo self-announce fix): source, not exposed for
          // display (the gallery shows no origin badge either way), only so
          // the client's live-update diff can tell "a rep just shared this"
          // from "I just uploaded this myself" before firing a toast. Same
          // internal-field-redaction posture as the rest of this view —
          // this is the one internal field that actually needs to travel.
          source: p.source === 'homeowner' ? 'homeowner' : 'rep',
          // Upload time (ms) so the Today card can show the NEWEST shared photo.
          // Not identifying; null when unknown.
          atMs: (p.createdAt && typeof p.createdAt.toMillis === 'function') ? p.createdAt.toMillis()
            : (p.uploadedAt && typeof p.uploadedAt.toMillis === 'function') ? p.uploadedAt.toMillis() : null,
        };
      }),
      clips,
      // D-2.7: auto-pair before/after photos by location. The portal
      // renders a draggable slider per pair; PDFs render side-by-side.
      // Pairing rule: same `location`, one phase='Before' + one
      // phase='After', most-recent of each wins. Empty when no pairs.
      // Two jobs with shared photos: each counts from 1, so the page shows them one job at a time, by name.
      ...(_set && _set.jobs.length > 1 ? { photoJobs: _set.jobs.map((x) => x.title) } : {}),
      photoPairs: _pairBeforeAfter(photoDocs.filter((d) => !_set || _in(d.id).j < 1).map(d => ({ ...d.data(), id: d.id, urls: PF.photoUrls(token, d.id) }))),
      // Contract/estimate/invoice/warranty/etc + any rep-shared upload +
      // signed ancillary (esign) paperwork — see the build above.
      documents: _portalDocuments,
      // null when there's no outstanding invoice — most jobs, most of the
      // time. See the build above for why this never mints a new link.
      balance: _payCard,
      // The job's other unpaid invoices, same shape — [] for most jobs.
      otherBalances: _payCards.slice(1),
      // { payments: [{ date, amountCents, method, invoiceNumber }],
      //   totalPaidCents } — null until money lands.
      paid: _paid,
      booking: _booking,
      carePlan: _carePlan,
      tokenInfo: {
        daysRemaining: tok.expiresAt
          ? Math.max(0, Math.ceil((tok.expiresAt.toMillis() - Date.now()) / 86_400_000))
          : null
      },
      // Wave 121: rating gate — surface to the portal whether the
      // homeowner can rate the job and whether they already have.
      // The rating card only shows when:
      //   1. the job is PAID IN FULL (hp.paidInFull — the tracker's Review
      //      step; was "final photos taken" until 2026-10-03)
      //   2. lead.customerRating is unset (not already rated)
      // We emit both bits so the client can render correctly without
      // a second round-trip. If rep.googleReviewUrl is set on the
      // user doc, we also surface it so 4-5★ raters get nudged to
      // leave a public review on Google.
      rating: {
        // Not for a job marked "already completed" after the fact (Jo,
        // 2026-10-13: no review ask for those) — the card, and with it the
        // Google review link, never shows.
        canRate: hp.paidInFull && !isQuietBackfill(lead) && !backfillBlocksRating(lead, tenantInvoices, paidInFullFor),
        submitted: typeof lead.customerRating === 'number' && lead.customerRating > 0,
        stars: typeof lead.customerRating === 'number' ? lead.customerRating : null,
        // W134 CRITICAL fix: enforce https?:// scheme so a rep with a
        // misconfigured (or malicious) googleReviewUrl can't inject a
        // javascript: URL into the portal's <a href>. esc() in the
        // portal HTML doesn't strip schemes — only escapes characters.
        // 2026-10-15 (Joe): the card links STRAIGHT to the review page for
        // everyone, before and without a rating (no review gating). NBD's own
        // link for NBD; another company's rep link only if Google's (portalReviewUrl).
        googleReviewUrl: (isQuietBackfill(lead) || backfillBlocksRating(lead, tenantInvoices, paidInFullFor)) ? null : portalReviewUrl(rep.googleReviewUrl, _portalIsNbd, _approvedTenant),
      },
    };

    // Bump use counter on a counted open only (fire-and-forget; don't fail
    // the response). Polls inside a session just refresh lastSeenAt so they
    // don't burn the replay budget (QA finding — see isPoll above); a poll
    // outside one counts (countsAsOpen) and starts a new session.
    // R4-10 (2026-10-06): collected and awaited (briefly) before the
    // response below — after it, Cloud Run throttles the CPU and these writes
    // (and the view alert) could be lost.
    const pendingWrites = [];
    // Our own look (a Preview link, or any link opened where we are signed in to the CRM) is not the customer's.
    const staffLook = VK.isStaffView(req, tok, lead);
    pendingWrites.push(tokRef.update(!countsAsOpen
      ? { lastSeenAt: FieldValue.serverTimestamp() }
      : { uses: FieldValue.increment(1), lastOpenAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp() }
    ).catch(() => {}));

    // 2026-09-16 (view-tracking fix): this open-tracking write existed
    // already, but ONLY on portal_tokens/{token} — nothing rep-facing reads
    // that doc, so a genuine open never moved any indicator a rep actually
    // watches. Those indicators (customer-engagement-score.js,
    // customer-viewed-chip.js, crm-pipeline.js's kanban badge) all key off
    // estimate.viewedAt instead — a SEPARATE signal from a different flow
    // (getEstimateForView, the standalone /pro/estimate-view.html link) that
    // never fires just because the homeowner opened the main portal. Stamp
    // the LEAD doc too, on a genuine open only, so those three consumers can
    // read it for free off the same lead object they already have loaded —
    // no new query, no new subscription.
    if (!isPoll && !staffLook) {
      pendingWrites.push(db.doc(`leads/${tok.leadId}`).update({ lastPortalOpenAt: FieldValue.serverTimestamp() }).catch(() => {}));
      // 2026-10-03: also stamp lead.lastViewedAt and — when Jo has sent this
      // homeowner something (lastSharedAt / sharedDocId) — the ONE
      // estimate_viewed alert, throttled per lead per 6h across every open
      // path (functions/estimate-view-alert.js). Fire-and-forget.
      pendingWrites.push(EVA.recordEstimateView(db, {
        leadId: String(tok.leadId), ownerUid: tok.ownerUid || null, mergedFromLeadId: tok.mergedFromLeadId, companyId: tok.companyId, source: 'portal',
        alert: !!(lead.sharedDocId || lead.lastSharedAt),
      }).catch(() => {}));
    }
    if (life) pendingWrites.push(LinkLife.touch(db, token, lead, Date.now()).catch(() => {}));

    await awaitBriefly(pendingWrites);
    res.status(200).json(view);
  }
);

// ═══════════════════════════════════════════════════════════════
// getPortalDocumentHtml — fetch a generated document's HTML, portal-token
// gated (2026-09-16, documents shelf).
// ═══════════════════════════════════════════════════════════════
//
// Mirrors functions/document-view.js's getDocumentHtml BYTE-FOR-BYTE in how
// it reads the object (download via admin SDK, size-cap, return the string
// for a sandboxed client-side render) — that file's header explains why a
// signed Storage URL is wrong for this content (HTML fetched from
// storage.googleapis.com executes same-origin there). The only thing that
// differs is the authorization check: getDocumentHtml is Firebase-Auth-only
// (a rep on customer.html); a homeowner in the token-gated portal has no
// Firebase session, so this checks the portal token instead — same model
// getHomeownerPortalView/uploadHomeownerPhoto/requestCallback all already
// use for "no-login homeowner, but still authorized."
//
// The visibility check is NOT "does this docId exist under this lead" — it
// re-derives the EXACT same gate
// (_isDocVisibleToHomeowner) getHomeownerPortalView used to decide whether to list this document
// at all. A docId a homeowner was never shown (an un-shared upload, or one
// from a different lead) is refused even with a valid, unexpired token —
// the token proves WHICH lead, not blanket access to everything under it.
const MAX_PORTAL_DOC_HTML_BYTES = 5 * 1024 * 1024; // matches document-view.js's cap

exports.getPortalDocumentHtml = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 30,
    concurrency: 40,
    timeoutSeconds: 20,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'portal-doc-html:ip', 30, 60_000))) return;

    const { token, docId } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    if (typeof docId !== 'string' || !docId) {
      res.status(400).json({ error: 'docId required' });
      return;
    }

    const db = getFirestore();
    try {
      // The full link check — was expiry-only (review R3 item 3).
      const link = await _readPortalLink(db, token);
      if (link.refusal) { res.status(link.refusal.status).json({ error: link.refusal.error, code: link.refusal.code }); return; }
      const tok = link.tok;

      const docSnap = await db.doc(`leads/${tok.leadId}/documents/${docId}`).get();
      if (!docSnap.exists) { res.status(404).json({ error: 'Document not found' }); return; }
      const meta = docSnap.data() || {};

      // Re-derive getHomeownerPortalView's exact gate — see
      // _isDocVisibleToHomeowner above.
      if (!_isDocVisibleToHomeowner(meta)) {
        res.status(403).json({ error: 'Not shared' });
        return;
      }
      const htmlPath = typeof meta.htmlPath === 'string' ? meta.htmlPath : null;
      if (!htmlPath) { res.status(404).json({ error: 'This document has no HTML on file' }); return; }

      // Same lead-prefix confinement as getDocumentHtml — htmlPath is
      // client-written, so without this a malformed/tampered row could
      // point anywhere in the bucket. A document a customer merge copied onto
      // this lead still sits under the original customer's folder; that owner
      // counts only when the server's merge trail agrees (path-owner.js).
      // Its uid segment must be somebody in this lead's tenant: a lead id can be re-created by another
      // company once the lead is removed, and the files a merge kept must not open through that id.
      const htmlOwner = await PO.ownerForClientRow(db, meta, tok.leadId, link.lead, htmlPath,
        (id) => /^documents\/[^/]+\/[^/]+\//.test(htmlPath) && htmlPath.split('/')[2] === id);
      if (!htmlOwner || !(await PO.pathUidInTenant(db, htmlPath.split('/')[1], link.lead))) {
        logger.error('[getPortalDocumentHtml] htmlPath outside lead prefix', { leadId: tok.leadId, docId, htmlPath });
        res.status(500).json({ error: 'Document path is not readable' });
        return;
      }

      const file = getStorage().bucket().file(htmlPath);
      const [objectMeta] = await file.getMetadata();
      if (Number(objectMeta.size) > MAX_PORTAL_DOC_HTML_BYTES) {
        res.status(413).json({ error: 'Document is too large to open here' });
        return;
      }
      const [buf] = await file.download();
      res.status(200).json({
        html: buf.toString('utf8'),
        name: docTitle(meta),
      });
    } catch (err) {
      if (err && err.code === 404) { res.status(404).json({ error: 'Document file is no longer stored' }); return; }
      logger.error('[getPortalDocumentHtml] failed', { docId, err: err && err.message });
      res.status(500).json({ error: 'Could not read the document' });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// Wave 118: uploadHomeownerPhoto — homeowner uploads photos via portal
// ═══════════════════════════════════════════════════════════════
//
// The portal's biggest close-the-loop opportunity: let the homeowner
// upload photos of damage they spotted (storm, mid-job concerns,
// finished work) without waiting for an inspection.
//
// Auth: portal token only (no Firebase user — this is the
// homeowner-facing path). Validated via the same portal_tokens
// collection as getHomeownerPortalView.
//
// Storage: data URL → Firebase Storage at
//   homeowner-uploads/{ownerUid}/{leadId}/{timestamp}.jpg
//
// Firestore: photo doc in `photos` collection with:
//   leadId, userId (rep — for visibility), source: 'homeowner',
//   uploadedAt, url, caption, sharedWithHomeowner: true
//
// Limits:
//   - 10 photos per lead per day (per-token rate limit)
//   - 8 MB per photo (resized client-side; this is the hard server cap)
//   - jpeg/png/webp data URLs only
//   - every photo is decoded + re-encoded server-side (photo-reencode.js):
//     EXIF/GPS stripped, orientation baked in, long edge capped at 2560px
//
// Notifies the rep via the existing notifications collection so
// the homeowner upload appears in the W48 bell with the W92 high-
// engagement signal it deserves.
exports.uploadHomeownerPhoto = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    // sharp decode/re-encode (up to 80 MP) needs real headroom per request:
    // same memory/concurrency budget as uploadPublicLeadPhoto.
    concurrency: 20,
    timeoutSeconds: 30,
    memory: '1GiB', // base64-decode + sharp re-encode + storage upload
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }

    // Rate limit per IP — defends against bots churning uploads.
    if (!(await httpRateLimit(req, res, 'portal-upload:ip', 20, 60_000))) return;

    const { token, dataUrl, caption } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    if (typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'dataUrl required' });
      return;
    }
    // W134 hardening: pre-check the literal `;base64,` separator before
    // running the greedy regex. Without this, a multi-megabyte string
    // missing the separator would force the regex engine to backtrack
    // across the whole payload (potential ReDoS vector).
    if (!dataUrl.includes(';base64,')) {
      res.status(400).json({ error: 'Invalid image format. Use JPEG/PNG/WebP.' });
      return;
    }
    // Parse the data URL: expect data:image/jpeg;base64,XXXX
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) {
      res.status(400).json({ error: 'Invalid image format. Use JPEG/PNG/WebP.' });
      return;
    }
    const mimeType = m[1];
    const b64 = m[2];
    // 8MB hard cap on the base64 string. Decoded binary will be ~6MB
    // (base64 inflates 3:4) which is the actual storage byte count.
    if (b64.length > 8 * 1024 * 1024) {
      res.status(413).json({ error: 'Photo too large. Max 8MB.' });
      return;
    }
    const safeCaption = (typeof caption === 'string') ? caption.slice(0, 280) : '';

    // 2026-10-03 (SECURITY-CHECKLIST-2026-10-01 Open #2): decode + re-encode
    // with sharp — the same pipeline as the public lead-form photos
    // (functions/photo-reencode.js). Drops ALL EXIF incl. GPS (the
    // homeowner's exact location), bakes in the EXIF orientation, caps the
    // long edge, and refuses bytes that aren't a real image. Same output
    // format as declared, so the stored path / contentType / mimeType are
    // unchanged. Done BEFORE the quota reservation below so a file that
    // isn't a photo never burns one of the day's ten slots.
    let buffer;
    try {
      buffer = await reencodePhoto(Buffer.from(b64, 'base64'), mimeType);
    } catch (decodeErr) {
      logger.warn('[uploadHomeownerPhoto] not a decodable image', { msg: decodeErr.message });
      res.status(400).json({ error: 'That file could not be read as a photo.' });
      return;
    }

    const db = getFirestore();
    const tokRef = db.doc(`portal_tokens/${token}`);

    // W134 CRITICAL fix: TOCTOU race. Previously we read the token,
    // checked `todayUploads >= 10` outside any transaction, then did
    // the slow Storage upload, then incremented. Two concurrent
    // requests with the same token at todayUploads=9 both passed the
    // check, both uploaded, and both incremented — total uploads = 11
    // instead of 10. With 20 concurrent requests, all 20 slipped
    // through. Now we atomically reserve the quota slot inside a
    // Firestore transaction, then do the I/O outside. If I/O fails
    // after the slot is reserved, the user is short one slot for the
    // day — acceptable trade-off for actual quota enforcement.
    const todayKey = new Date().toISOString().slice(0, 10); // UTC YYYY-MM-DD
    const uploadsField = `uploadsByDay.${todayKey}`;
    let reservation;
    try {
      reservation = await db.runTransaction(async (tx) => {
        // Full link check (review R3 item 3) — was expiry-only.
        const data = await _txReadPortalLink(tx, db, tokRef);
        const cur = (data.uploadsByDay && data.uploadsByDay[todayKey]) || 0;
        if (cur >= 10) {
          const e = new Error('quota'); e._http = 429; e._msg = 'Daily upload limit reached (10). Try again tomorrow.'; throw e;
        }
        tx.update(tokRef, {
          [uploadsField]: FieldValue.increment(1),
          lastUploadAt: FieldValue.serverTimestamp(),
        });
        return { ownerUid: data.ownerUid, leadId: data.leadId, todayCount: cur, link: _linkOf(data) };
      });
    } catch (err) {
      if (err && err._http) {
        res.status(err._http).json(err._code ? { error: err._msg, code: err._code } : { error: err._msg });
        return;
      }
      logger.error('[uploadHomeownerPhoto] reservation failed', { msg: err.message });
      res.status(500).json({ error: 'Could not start upload. Try again.' });
      return;
    }
    const tok = reservation;

    try {
      // Storage upload (buffer = the re-encoded, metadata-free bytes above)
      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const ts = Date.now();
      const path = `homeowner-uploads/${tok.ownerUid}/${tok.leadId}/${ts}.${ext}`;
      const file = getStorage().bucket().file(path);
      await file.save(buffer, { contentType: mimeType, resumable: false });
      // W134 hardening: shorter signed-URL expiry. Previously
      // '03-09-2491' (~466 years) made every uploaded photo
      // effectively permanent — even after the photo doc was deleted
      // from Firestore, the Storage URL stayed accessible. Now 7 days,
      // which is the per-request max. This comment used to claim "the
      // rep's dashboard re-signs on demand via the existing
      // signImageUrl function" — that was aspirational, not true:
      // signImageUrl's path allowlist (functions/handlers/photo.js)
      // never included homeowner-uploads/ until 2026-09-14, so every
      // such re-sign 400'd and the rep gallery lost the photo outright
      // once the 7-day URL expired. Fixed the same date: the allowlist
      // (and a matching storage.rules read block, which also did not
      // exist before then) now cover this prefix, so the re-sign this
      // comment always claimed actually works. We still bake a signed
      // URL into the photo doc so the existing rep gallery query keeps
      // working without further code changes.
      const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 days
      const [url] = await file.getSignedUrl({
        action: 'read',
        expires: expiresAt,
      });

      // Photo doc — rep owns it (userId = the rep whose customer this is now:
      // the link's ownerUid, or the kept customer's owner for a link a merge
      // moved) so the existing photo queries on the rep dashboard surface it.
      // companyId is the link owner's tenant key (claims.companyId || uid — the
      // Phase-1.5 rule) so company-scoped team reads see homeowner uploads too;
      // best-effort, the uid fallback matches the solo convention. The storage
      // path above and this tenant key stay with the link's own uid.
      const repUid = await PO.keptOwnerForRequest(db, req, tok.link, tok.leadId);
      let ownerCompanyId = tok.ownerUid;
      try {
        const ownerUser = await require('firebase-admin/auth').getAuth().getUser(tok.ownerUid);
        if (ownerUser.customClaims && ownerUser.customClaims.companyId) {
          ownerCompanyId = ownerUser.customClaims.companyId;
        }
      } catch (_) { /* deleted owner → uid fallback */ }
      const photoRef = await db.collection('photos').add({
        leadId: tok.leadId,
        userId: repUid,
        companyId: ownerCompanyId,
        source: 'homeowner',
        url,
        // When that signed URL dies. Without this the only way to know whether
        // a baked URL is still good is to try it — and the failure surfaces as
        // a broken tile in the homeowner's own gallery, not as an error we see.
        urlExpiresAt: expiresAt,
        path,
        mimeType,
        caption: safeCaption,
        phase: 'During', // homeowner uploads typically mid-project
        // Same reason as the customer-page upload path: the rep-facing gallery
        // and Recent feed both orderBy('createdAt'), and Firestore drops docs
        // missing the ordered field. Stamping only uploadedAt made a
        // homeowner's upload invisible in exactly the views the notification
        // below tells the rep to go and look at.
        createdAt: FieldValue.serverTimestamp(),
        uploadedAt: FieldValue.serverTimestamp(),
        sharedWithHomeowner: true, // visible back to them in the gallery
      });

      // W134: counter increment moved INTO the W134 reservation
      // transaction above; no longer a second write here.

      // W159 CRITICAL fix: also stamp lastUploadAt + bump
      // unreadHomeownerUploads on the LEAD doc. Previously the
      // transaction wrote lastUploadAt to the portal_tokens doc
      // (which is correct for the token's own audit trail), but
      // lead-score.js _scoreHot reads lead.lastUploadAt and the
      // recency scorer reads it too. Without this write, the
      // "recent-upload" hot signal (+4 pts) NEVER fired and the
      // recency boost a fresh upload should give was zero. Same
      // pattern as W123's lead.lastHomeownerMessageAt write.
      try {
        await db.doc(`leads/${tok.leadId}`).set({
          lastUploadAt: FieldValue.serverTimestamp(),
          unreadHomeownerUploads: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } catch (leadErr) {
        logger.warn('[uploadHomeownerPhoto] lead doc bump failed', { msg: leadErr.message });
      }

      // Notification to the rep — surfaces in the W48 bell as a
      // high-priority "homeowner uploaded a photo" signal.
      try {
        await db.collection('notifications').add({
          userId: repUid,
          type: 'homeowner_upload',
          leadId: tok.leadId,
          photoId: photoRef.id,
          title: 'Homeowner uploaded a photo',
          message: safeCaption ? `"${safeCaption.slice(0, 60)}"` : 'New photo from the homeowner — review on the customer page.',
          priority: 'high',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (notifErr) {
        logger.warn('[uploadHomeownerPhoto] notification create failed', { msg: notifErr.message });
      }
      await require('./customer-action-push').pushCustomerAction(db, { kind: 'photo', leadId: tok.leadId, ownerUid: repUid });

      res.status(200).json({
        ok: true,
        photoId: photoRef.id,
        url: PF.photoUrls(token, photoRef.id).med,
        urls: PF.photoUrls(token, photoRef.id),
        remainingToday: 10 - (tok.todayCount + 1),
      });
    } catch (err) {
      logger.error('[uploadHomeownerPhoto] failed', { msg: err.message });
      res.status(500).json({ error: 'Upload failed. Try again.' });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// Wave 119: requestCallback — homeowner picks a time-window,
// rep sees a task on the lead.
// ═══════════════════════════════════════════════════════════════
//
// Companion to the call-now button. The customer taps a time-slot
// chip ("today", "tomorrow morning", "this weekend", etc.) plus an
// optional note, and we drop a real task on the lead so the rep
// sees it in their bell + customer page activity log without any
// extra rep-side wiring.
//
// Time-slot resolution is server-side and uses Eastern time — same
// timezone fix W104 applied to the scheduled push functions. We
// resolve the slot to a concrete `dueDate` (YYYY-MM-DD) so the
// existing notif-bell `task-today` / `overdue-task` branches pick
// it up identically to a manually-created task.
//
// Limits:
//   - 3 callback requests per token per day (defends against
//     a stuck homeowner spamming "call me now")
//   - 280-char note cap, slot whitelist
//   - Per-IP rate limit shared with portal upload
exports.requestCallback = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    concurrency: 60,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }

    if (!(await httpRateLimit(req, res, 'portal-callback:ip', 30, 60_000))) return;

    const { token, slot, note } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    const ALLOWED_SLOTS = new Set([
      'today',
      'tomorrow-morning',
      'tomorrow-afternoon',
      'tomorrow-evening',
      'weekend',
      'anytime',
    ]);
    if (typeof slot !== 'string' || !ALLOWED_SLOTS.has(slot)) {
      res.status(400).json({ error: 'Invalid time slot' });
      return;
    }
    const safeNote = (typeof note === 'string') ? note.trim().slice(0, 280) : '';

    const db = getFirestore();
    const tokRef = db.doc(`portal_tokens/${token}`);

    // W134 CRITICAL fix: TOCTOU race on per-token daily quota — same
    // pattern as uploadHomeownerPhoto. Atomically reserve the slot
    // inside a transaction; if reservation succeeds, do the writes.
    const todayKey = new Date().toISOString().slice(0, 10);
    const callbacksField = `callbacksByDay.${todayKey}`;
    let tok;
    try {
      tok = await db.runTransaction(async (tx) => {
        // Full link check (review R3 item 3) — was expiry-only.
        const data = await _txReadPortalLink(tx, db, tokRef);
        const cur = (data.callbacksByDay && data.callbacksByDay[todayKey]) || 0;
        if (cur >= 3) {
          const e = new Error('quota'); e._http = 429; e._msg = 'You\'ve sent a few requests already today — your rep will be in touch.'; throw e;
        }
        tx.update(tokRef, {
          [callbacksField]: FieldValue.increment(1),
          lastCallbackAt: FieldValue.serverTimestamp(),
        });
        return { ownerUid: data.ownerUid, leadId: data.leadId, todayCount: cur, link: _linkOf(data) };
      });
    } catch (err) {
      if (err && err._http) {
        res.status(err._http).json(err._code ? { error: err._msg, code: err._code } : { error: err._msg });
        return;
      }
      logger.error('[requestCallback] reservation failed', { msg: err.message });
      res.status(500).json({ error: 'Could not save request. Try again.' });
      return;
    }

    // Resolve the slot to a concrete due date in Eastern time.
    // We work with the raw YYYY-MM-DD from Intl so it doesn't drift
    // off the date locally vs server-side.
    const easternDate = (offset) => {
      // offset = 0 today, 1 tomorrow, 2 day-after, etc.
      const d = new Date(Date.now() + offset * 86_400_000);
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
        year: 'numeric', month: '2-digit', day: '2-digit',
      });
      return fmt.format(d); // 'YYYY-MM-DD'
    };
    // Saturday lookahead — find the next Saturday in Eastern time.
    const nextSaturday = () => {
      for (let i = 0; i <= 7; i++) {
        const d = new Date(Date.now() + i * 86_400_000);
        const wd = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York', weekday: 'short',
        }).format(d);
        if (wd === 'Sat') return easternDate(i);
      }
      return easternDate(6); // fallback
    };

    let dueDate;
    let label;
    switch (slot) {
      case 'today':
        dueDate = easternDate(0);
        label = 'today';
        break;
      case 'tomorrow-morning':
        dueDate = easternDate(1);
        label = 'tomorrow morning';
        break;
      case 'tomorrow-afternoon':
        dueDate = easternDate(1);
        label = 'tomorrow afternoon';
        break;
      case 'tomorrow-evening':
        dueDate = easternDate(1);
        label = 'tomorrow evening';
        break;
      case 'weekend':
        dueDate = nextSaturday();
        label = 'this weekend';
        break;
      case 'anytime':
      default:
        dueDate = easternDate(2); // 2 days out so it stays in active queue
        label = 'anytime this week';
        break;
    }

    const taskText = '📞 CALLBACK REQUESTED — ' + label
      + (safeNote ? ' — "' + safeNote + '"' : '');

    try {
      // Drop a task on the lead — surfaces in the rep's notif-bell
      // via the existing task-today / overdue-task branches.
      const taskRef = await db.collection(`leads/${tok.leadId}/tasks`).add({
        text: taskText,
        done: false,
        dueDate,
        // Marker fields so downstream surfaces (customer page, rep
        // bell) can recognize this isn't a self-created task.
        source: 'homeowner_callback',
        slot,
        slotLabel: label,
        homeownerNote: safeNote || null,
        createdAt: FieldValue.serverTimestamp(),
      });

      // Activity log entry — surfaces on the customer page timeline. Told to the rep whose customer this is now (a link a merge moved
      // to another rep's customer keeps its first rep's ownerUid: path-owner.js keptOwnerForRequest), as is the bell below.
      const repUid = await PO.keptOwnerForRequest(db, req, tok.link, tok.leadId);
      try {
        await db.collection(`leads/${tok.leadId}/activity`).add({
          userId: repUid,
          type: 'callback_request',
          label: 'Callback requested',
          slot,
          slotLabel: label,
          note: safeNote || null,
          dueDate,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (actErr) {
        logger.warn('[requestCallback] activity create failed', { msg: actErr.message });
      }

      // Bump the lead's updatedAt so stale-lead bell branches don't
      // fire on a lead that just had a fresh customer signal.
      // W159 CRITICAL fix: also write lastCallbackAt to the lead
      // doc. Previously the transaction wrote it only to the
      // portal_tokens doc — but lead-score.js _scoreHot reads
      // lead.lastCallbackAt to award the "callback-requested" hot
      // signal (+5 pts). Without this write the signal was
      // permanently silent. Same wrong-target bug pattern as
      // lastUploadAt above.
      try {
        await db.doc(`leads/${tok.leadId}`).set({
          updatedAt: FieldValue.serverTimestamp(),
          lastCallbackAt: FieldValue.serverTimestamp(),
          unreadHomeownerCallbacks: FieldValue.increment(1),
        }, { merge: true });
      } catch (_) { /* non-critical */ }

      // W134: counter increment moved INTO the W134 reservation
      // transaction above; no longer a second write here.

      // Server-side notification doc (future bell-stream wiring).
      try {
        await db.collection('notifications').add({
          userId: repUid,
          type: 'homeowner_callback',
          leadId: tok.leadId,
          taskId: taskRef.id,
          title: 'Homeowner requested a callback',
          message: 'Best time: ' + label + (safeNote ? ' — "' + safeNote.slice(0, 60) + '"' : ''),
          priority: 'high',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (notifErr) {
        logger.warn('[requestCallback] notification create failed', { msg: notifErr.message });
      }
      await require('./customer-action-push').pushCustomerAction(db, { kind: 'callback', leadId: tok.leadId, ownerUid: repUid, when: label });

      res.status(200).json({
        ok: true,
        taskId: taskRef.id,
        dueDate,
        slotLabel: label,
        remainingToday: 3 - (tok.todayCount + 1),
      });
    } catch (err) {
      logger.error('[requestCallback] failed', { msg: err.message });
      res.status(500).json({ error: 'Could not save request. Try again.' });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// 2026-09-15 (Warranty Claim lane): reportWarrantyClaim — upgrades the
// portal's old dead-end `sms:` deep link (docs/pro/js/portal.js's Digital
// Warranty Card) into a real, tracked report. Modeled on requestCallback
// above: same token-auth + rate-limit shape, same task/activity/notification
// triple so it surfaces in the rep's existing bell + customer-page timeline
// with no new UI surface needed there.
//
// Deliberately narrower than the rep-side flow (crm-pipeline.js's moveCard()
// guard -> warranty-claim.js's promptIntake()): this NEVER touches
// lead.stage or lead.openWarrantyClaimId. Those two are hard-gate inputs
// (missingRequiredFields, moveCard's own guard) that this codebase's
// convention keeps synchronous and rep-confirmed — an unauthenticated,
// unreviewed homeowner report shouldn't silently reopen the board column or
// arm the re-entry gate. The claim doc created here is a triage record
// (reportedBy:'homeowner', status:'open'); if the rep decides it's real
// after reading the task, THEIR OWN "File Warranty Claim" click is what
// formalizes it onto the board (a second doc, by design — the two are not
// meant to merge automatically).
// ═══════════════════════════════════════════════════════════════
exports.reportWarrantyClaim = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    concurrency: 60,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }

    if (!(await httpRateLimit(req, res, 'portal-warranty-claim:ip', 10, 60_000))) return;

    const { token, issueDescription } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    const safeDesc = (typeof issueDescription === 'string') ? issueDescription.trim().slice(0, 2000) : '';
    if (!safeDesc) {
      res.status(400).json({ error: 'Please describe the issue' });
      return;
    }

    const db = getFirestore();
    let tok;
    try {
      // Full link check (review R3 item 3) — was expiry-only.
      const link = await _readPortalLink(db, token);
      if (link.refusal) { res.status(link.refusal.status).json({ error: link.refusal.error, code: link.refusal.code }); return; }
      const data = link.tok;
      const preview = previewRefusal(data);
      if (preview) { res.status(preview.status).json({ error: preview.error, code: preview.code }); return; }
      tok = { ownerUid: data.ownerUid, leadId: data.leadId, link: _linkOf(data), lead: link.lead };
    } catch (err) {
      logger.error('[reportWarrantyClaim] token lookup failed', { msg: err.message });
      res.status(500).json({ error: 'Could not save your report. Try again.' });
      return;
    }

    const taskText = '🛟 WARRANTY CLAIM REPORTED — "' + safeDesc.slice(0, 200) + '"';

    try {
      // Triage claim doc — see the lane comment above for why this never
      // touches lead.stage/openWarrantyClaimId.
      const claimRef = await db.collection(`leads/${tok.leadId}/warrantyClaims`).add({
        status: 'open',
        reason: null,
        issueDescription: safeDesc,
        reportedBy: 'homeowner',
        reportedAt: FieldValue.serverTimestamp(),
        scheduledDate: null,
        diagnosisNotes: '',
        resolutionNotes: '',
        billable: false,
        resolvedAt: null,
        linkedPhotoIds: [],
        linkedDocumentIds: [],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const taskRef = await db.collection(`leads/${tok.leadId}/tasks`).add({
        text: taskText,
        done: false,
        // Today in Eastern, not the UTC date (an evening report was due tomorrow).
        dueDate: KyLaw.isoDay(KyLaw.todayIn(KyLaw.DEFAULT_TIME_ZONE)),
        source: 'homeowner_warranty_claim',
        claimId: claimRef.id,
        createdAt: FieldValue.serverTimestamp(),
      });

      // The rep whose customer this is now (path-owner.js keptOwnerForRequest; the lead is already in hand).
      const repUid = await PO.keptOwnerForRequest(db, req, tok.link, tok.leadId, tok.lead);
      try {
        await db.collection(`leads/${tok.leadId}/activity`).add({
          userId: repUid,
          type: 'warranty_claim_reported',
          label: 'Homeowner reported a warranty issue',
          note: safeDesc,
          claimId: claimRef.id,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (actErr) {
        logger.warn('[reportWarrantyClaim] activity create failed', { msg: actErr.message });
      }

      try {
        await db.doc(`leads/${tok.leadId}`).set({
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } catch (_) { /* non-critical */ }

      try {
        await db.collection('notifications').add({
          userId: repUid,
          type: 'homeowner_warranty_claim',
          leadId: tok.leadId,
          taskId: taskRef.id,
          title: 'Homeowner reported a warranty issue',
          message: safeDesc.slice(0, 60),
          priority: 'high',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (notifErr) {
        logger.warn('[reportWarrantyClaim] notification create failed', { msg: notifErr.message });
      }
      await require('./customer-action-push').pushCustomerAction(db, { kind: 'warranty', leadId: tok.leadId, ownerUid: repUid });

      res.status(200).json({ ok: true });
    } catch (err) {
      logger.error('[reportWarrantyClaim] failed', { msg: err.message });
      res.status(500).json({ error: 'Could not save your report. Try again.' });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// Wave 121: submitCustomerRating — homeowner rates the completed
// job, optional comment, smart routing on outcome.
// ═══════════════════════════════════════════════════════════════
//
// The post-completion feedback loop. When a job is PAID IN FULL
// (homeowner-progress.js paidInFullFor — the tracker's Review step;
// 2026-10-03, was "final photos taken"), we show a 1-5 star
// rating card on the portal. Customer picks stars + optional
// comment, server stamps the lead with `customerRating` +
// `customerRatingComment` + `customerRatingAt`, and routes
// downstream surfaces:
//
//   - Always: activity log entry on leads/{id}/activity
//   - Always: notification doc for the rep (high priority)
//   - 4-5 stars: response includes googleReviewUrl so the portal
//                can nudge the homeowner to leave a public review
//   - 1-3 stars: drop a "RECOVERY CALL NEEDED" task on the lead
//                with priority dueDate=today so the rep sees it
//                in their bell IMMEDIATELY. A negative rating
//                without recovery is the worst of both worlds:
//                disappointed customer + rep unaware.
//
// Idempotency: ratings are write-once. If lead.customerRating is
// already set, we reject with 409. The portal already gates this
// via the `rating.submitted` flag in the view, but the server is
// authoritative.
//
// Limits:
//   - One rating per lead lifetime (write-once)
//   - 500-char comment cap
//   - Star whitelist: 1, 2, 3, 4, 5 only
exports.submitCustomerRating = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    concurrency: 60,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }

    if (!(await httpRateLimit(req, res, 'portal-rating:ip', 30, 60_000))) return;

    const { token, stars, comment } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    const starsNum = Number(stars);
    if (!Number.isInteger(starsNum) || starsNum < 1 || starsNum > 5) {
      res.status(400).json({ error: 'Stars must be 1-5' });
      return;
    }
    const safeComment = (typeof comment === 'string') ? comment.trim().slice(0, 500) : '';

    const db = getFirestore();
    const tokRef = db.doc(`portal_tokens/${token}`);
    const tokSnap = await tokRef.get();
    const tok = tokSnap.exists ? tokSnap.data() : null;
    // Token half of the full link check here (review R3 item 3 — was
    // expiry-only); the lead half runs inside the transaction below, on the
    // lead it reads.
    const tokRefusal = portalTokenRefusal(tok, Date.now()) || previewRefusal(tok);
    if (tokRefusal) { res.status(tokRefusal.status).json({ error: tokRefusal.error, code: tokRefusal.code }); return; }

    const leadRef = db.doc(`leads/${tok.leadId}`);
    // The paid-in-full gate needs the lead's invoices. Read outside the
    // transaction (they are not what the write-once race is about) and
    // tenant-filtered inside it, once the lead is in hand — the same
    // _tenantInvoices the portal view builds the rating card from.
    let invDocs = [];
    try {
      invDocs = (await db.collection('invoices').where('leadId', '==', tok.leadId).limit(PORTAL_READ_LIMIT).get()).docs;
    } catch (e) {
      logger.warn('[submitCustomerRating] invoice read failed', { msg: e && e.message });
      res.status(500).json({ error: 'Could not save rating. Try again.' });
      return;
    }

    // W134 fix: write-once atomicity. The previous read-then-update
    // was racy — two concurrent submissions could both pass the
    // `customerRating > 0` check and both write. Now we atomically
    // verify the lead exists, that customerRating is unset, and then
    // stamp it inside a single transaction.
    let ratedLead = null;   // the lead the transaction read (its tenant picks the review link)
    try {
      await db.runTransaction(async (tx) => {
        const leadSnap = await tx.get(leadRef);
        const refusal = portalLinkRefusal(tok, leadSnap.exists ? (leadSnap.data() || {}) : null, Date.now());
        if (refusal) {
          const e = new Error(refusal.code); e._http = refusal.status; e._msg = refusal.error; e._code = refusal.code; throw e;
        }
        const lead = leadSnap.data();
        ratedLead = lead;
        if (typeof lead.customerRating === 'number' && lead.customerRating > 0) {
          const e = new Error('already-rated'); e._http = 409; e._msg = 'You\'ve already rated this job. Thank you!'; throw e;
        }
        // Server-side paid-in-full gate — the canRate hint in
        // getHomeownerPortalView is client-only; without this a crafted POST
        // could rate a job that isn't done (QA finding). Same resolver and the
        // same tenant-filtered invoices the portal view uses for canRate, so
        // the card the homeowner sees and the gate that accepts their rating
        // agree by construction rather than by two lists staying in sync.
        const ratingInvoices = _tenantInvoices(invDocs, portalTenant(tok, lead));
        if (!paidInFullFor(lead, ratingInvoices) || isQuietBackfill(lead) || backfillBlocksRating(lead, ratingInvoices, paidInFullFor)) {
          const e = new Error('not-complete'); e._http = 409; e._msg = 'You can rate once the job is complete.'; throw e;
        }
        tx.update(leadRef, {
          customerRating: starsNum,
          customerRatingComment: safeComment || null,
          customerRatingAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    } catch (err) {
      if (err && err._http) {
        res.status(err._http).json(err._code ? { error: err._msg, code: err._code } : { error: err._msg });
        return;
      }
      logger.error('[submitCustomerRating] write-once transaction failed', { msg: err.message });
      res.status(500).json({ error: 'Could not save rating. Try again.' });
      return;
    }

    try {

      // The rep whose customer this is now (path-owner.js keptOwnerForRequest; the lead the rating was stamped on is in hand). The
      // review link below is the one the page offers: the rep it names today (portal-rep.js).
      const repUid = await PO.keptOwnerForRequest(db, req, tok, tok.leadId, ratedLead);

      // Activity log for the customer page timeline.
      try {
        await db.collection(`leads/${tok.leadId}/activity`).add({
          userId: repUid,
          type: 'customer_rating',
          label: starsNum + '-star rating from homeowner',
          stars: starsNum,
          comment: safeComment || null,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (actErr) {
        logger.warn('[submitCustomerRating] activity create failed', { msg: actErr.message });
      }

      // Low-rating recovery: drop a high-priority task on the lead
      // so the rep gets it in their bell as task-today / overdue.
      if (starsNum <= 3) {
        try {
          const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/New_York',
            year: 'numeric', month: '2-digit', day: '2-digit',
          }).format(new Date());
          await db.collection(`leads/${tok.leadId}/tasks`).add({
            text: '⚠️ RECOVERY CALL — homeowner gave ' + starsNum + '★'
              + (safeComment ? ' — "' + safeComment.slice(0, 100) + '"' : ''),
            done: false,
            dueDate: today, // today in Eastern → bell shows it RIGHT NOW
            source: 'rating_recovery',
            stars: starsNum,
            createdAt: FieldValue.serverTimestamp(),
          });
        } catch (taskErr) {
          logger.warn('[submitCustomerRating] recovery task failed', { msg: taskErr.message });
        }
      }

      // Notification doc for the rep (server-side bell stream).
      try {
        const notifTitle = starsNum >= 4
          ? `⭐ ${starsNum}-star rating from homeowner`
          : `⚠️ ${starsNum}-star rating — recovery needed`;
        await db.collection('notifications').add({
          userId: repUid,
          type: 'customer_rating',
          leadId: tok.leadId,
          title: notifTitle,
          message: safeComment ? '"' + safeComment.slice(0, 80) + '"' : 'No comment provided.',
          priority: starsNum <= 3 ? 'high' : 'medium',
          stars: starsNum,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (notifErr) {
        logger.warn('[submitCustomerRating] notification create failed', { msg: notifErr.message });
      }
      await require('./customer-action-push').pushCustomerAction(db, { kind: 'rating', leadId: tok.leadId, ownerUid: repUid, stars: starsNum });

      // Return the Google review URL so the portal can offer the public
      // review. Resolve from the rep's user doc — same field surfaced in
      // the view (portalReviewUrl).
      // W134 CRITICAL fix: enforce https:// scheme. Previously a rep
      // who set googleReviewUrl to `javascript:alert(...)` would have
      // that value flow into the portal's <a href> via esc() (which
      // only HTML-escapes — does NOT strip dangerous schemes). XSS
      // pivot. The whitelist below ensures only http(s) URLs survive.
      // 2026-10-15 (Joe): EVERY rater gets the public review link, whatever
      // the stars. Offering it only to 4-5 star raters is review gating
      // (Google's review policy; FTC 16 CFR 465.7 review suppression).
      let googleReviewUrl = null;
      try {
        const raw = (await PRep.portalRepFor(db, tok, ratedLead || {})).user.googleReviewUrl || null;
        // The view's rule exactly (reviewTenantKey). portalTenant() is an object, so String() of it
        // never matched NBD and read review_ask_tenants/[object Object] (security review, 2026-11-27).
        const t0 = reviewTenantKey(tok, ratedLead || {});
        const isNbd = !t0 || t0 === PORTAL_NBD_OWNER_UID;
        const approved = await approvedTenantFor(db, t0, isNbd);
        googleReviewUrl = portalReviewUrl(raw, isNbd, approved);
      } catch (_) { /* non-critical */ }

      res.status(200).json({
        ok: true,
        stars: starsNum,
        googleReviewUrl,
        // Hint for the portal copy — high vs low determines which
        // post-submit message the user sees.
        tier: starsNum >= 4 ? 'high' : 'low',
      });
    } catch (err) {
      logger.error('[submitCustomerRating] failed', { msg: err.message });
      res.status(500).json({ error: 'Could not save rating. Try again.' });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// Wave 123: sendPortalMessage + getPortalMessages
// Async messaging from the homeowner side of the portal.
// ═══════════════════════════════════════════════════════════════
//
// The "talk to your rep without phone tag" lane. Homeowner can
// send a question, file an "I'll be home Saturday morning if you
// want to swing by" note, or follow up on a quote — without
// having to call. Server stores under leads/{id}/portal_messages
// (admin SDK only writes), and the rep sees it as a notification
// + activity entry.
//
// W123 ships the homeowner-send direction. The rep-reply
// direction (replyToPortalMessage callable + portal thread fetch)
// follows in W124.
//
// Limits:
//   - 30 messages per token per day (anti-spam)
//   - 2000-char per message
//   - Per-IP rate limit shared with portal endpoints
exports.sendPortalMessage = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    concurrency: 60,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'portal-msg:ip', 60, 60_000))) return;

    // "Ask a question" / "Request a change" on a quote page (2026-12-22): the
    // same thread, with its own link checks. quote-question.js has the rules.
    // A pick on a quote with two options comes the same way (two-option-pick.js).
    if (req.body && req.body.kind === 'pick_option') {
      const out = await require('./two-option-pick').submitPick(getFirestore(), req.body, { isSharedEstimate, isStaff: (tok, lead) => VK.isStaffView(req, tok, lead), logger });
      res.status(out.status).json(out.body);
      return;
    }
    if (req.body && req.body.kind != null) {
      const out = await require('./quote-question').submitQuoteQuestion(getFirestore(), req.body, { isSharedEstimate, logger });
      res.status(out.status).json(out.body);
      return;
    }

    const { token, text } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Message text is required' });
      return;
    }
    const safeText = text.trim().slice(0, 2000);

    const db = getFirestore();
    const tokRef = db.doc(`portal_tokens/${token}`);

    // W134 CRITICAL fix: TOCTOU race on per-token daily quota — same
    // pattern as uploadHomeownerPhoto + requestCallback. Atomically
    // reserve the slot inside a transaction.
    const todayKey = new Date().toISOString().slice(0, 10);
    const msgsField = `messagesByDay.${todayKey}`;
    let tok;
    try {
      tok = await db.runTransaction(async (tx) => {
        // Full link check (review R3 item 3) — was expiry-only.
        const data = await _txReadPortalLink(tx, db, tokRef);
        const cur = (data.messagesByDay && data.messagesByDay[todayKey]) || 0;
        if (cur >= 30) {
          const e = new Error('quota'); e._http = 429; e._msg = 'Daily message limit reached (30). Try again tomorrow or call your rep directly.'; throw e;
        }
        tx.update(tokRef, {
          [msgsField]: FieldValue.increment(1),
          lastMessageAt: FieldValue.serverTimestamp(),
        });
        return { ownerUid: data.ownerUid, leadId: data.leadId, todayCount: cur, link: _linkOf(data) };
      });
    } catch (err) {
      if (err && err._http) {
        res.status(err._http).json(err._code ? { error: err._msg, code: err._code } : { error: err._msg });
        return;
      }
      logger.error('[sendPortalMessage] reservation failed', { msg: err.message });
      res.status(500).json({ error: 'Could not send message. Try again.' });
      return;
    }

    try {
      // Tenant key for the thread (Comm Log stamping contract). Tokens minted
      // since this shipped carry companyId, so the common path costs no extra
      // read; older tokens fall back to one best-effort lead read, and only
      // then to ownerUid — which is the REP's uid and WRONG for a team tenant,
      // so that last resort is logged rather than stamped silently.
      let msgCompanyId = tok.companyId || null;
      if (!msgCompanyId) {
        try {
          const leadForTenant = await db.doc(`leads/${tok.leadId}`).get();
          const ld = leadForTenant.exists ? (leadForTenant.data() || {}) : {};
          msgCompanyId = ld.companyId || null;
        } catch (e) {
          logger.warn('[sendPortalMessage] lead tenant read failed', { leadId: tok.leadId, msg: e && e.message });
        }
        if (!msgCompanyId) {
          msgCompanyId = tok.ownerUid || null;
          logger.warn('[sendPortalMessage] stamping ownerUid as the tenant key (legacy token, no lead companyId)', { leadId: tok.leadId });
        }
      }

      // The thread's owner field, the timeline row and the bell go to the rep whose customer this is now (path-owner.js
      // keptOwnerForRequest). The tenant key above stays what it was.
      const repUid = await PO.keptOwnerForRequest(db, req, tok.link, tok.leadId);
      const msgRef = await db.collection(`leads/${tok.leadId}/portal_messages`).add({
        leadId: tok.leadId,
        ownerUid: repUid,
        companyId: msgCompanyId,
        source: 'homeowner',
        text: safeText,
        createdAt: FieldValue.serverTimestamp(),
        readBySender: true,
        readByRecipient: false,
      });

      // Activity log entry — surfaces on the customer page timeline.
      try {
        await db.collection(`leads/${tok.leadId}/activity`).add({
          userId: repUid,
          companyId: msgCompanyId,
          type: 'portal_message_in',
          label: 'Message from homeowner',
          messageId: msgRef.id,
          textPreview: safeText.slice(0, 120),
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (actErr) {
        logger.warn('[sendPortalMessage] activity create failed', { msg: actErr.message });
      }

      // Bump lead.updatedAt + lastHomeownerMessageAt so the
      // customer page bell badge can highlight unread messages
      // and stale-lead bell signals don't fire on a fresh signal.
      try {
        await db.doc(`leads/${tok.leadId}`).set({
          updatedAt: FieldValue.serverTimestamp(),
          lastHomeownerMessageAt: FieldValue.serverTimestamp(),
          unreadHomeownerMessages: FieldValue.increment(1),
          // one field the Follow-up board reads for "the customer wrote" (inbound-stamp.js)
          lastInboundAt: FieldValue.serverTimestamp(),
          lastInboundVia: 'portal',
        }, { merge: true });
      } catch (_) { /* non-critical */ }

      // W134: counter increment moved INTO the W134 reservation
      // transaction above; no longer a second write here.

      // Server-side notification doc.
      try {
        await db.collection('notifications').add({
          userId: repUid,
          type: 'portal_message',
          leadId: tok.leadId,
          messageId: msgRef.id,
          title: 'New message from homeowner',
          message: safeText.slice(0, 100),
          priority: 'high',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (_) { /* non-critical */ }
      await require('./customer-action-push').pushCustomerAction(db, { kind: 'message', leadId: tok.leadId, ownerUid: repUid });

      res.status(200).json({
        ok: true,
        messageId: msgRef.id,
        remainingToday: 30 - (tok.todayCount + 1),
      });
    } catch (err) {
      logger.error('[sendPortalMessage] failed', { msg: err.message });
      res.status(500).json({ error: 'Could not send message. Try again.' });
    }
  }
);

// ── replyToPortalMessage — rep-side reply (uid-authed callable) ──
// Wave 125: completes the two-way thread. The rep replies from the
// customer page; we write the doc with source: 'rep', mark all
// unread homeowner messages as readByRecipient (so the unread
// counter on the lead clears), and bump lastRepMessageAt.
exports.replyToPortalMessage = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    // 2026-09-25 (decision B): a viewer is read-only — no message to the
    // homeowner, even on a lead the viewer owns (the owner check below).
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'replyToPortalMessage', 60, 60_000);

    const leadId = typeof request.data?.leadId === 'string' ? request.data.leadId : null;
    const text = typeof request.data?.text === 'string' ? request.data.text.trim() : '';
    if (!leadId) throw new HttpsError('invalid-argument', 'leadId required');
    if (!text) throw new HttpsError('invalid-argument', 'text required');
    const safeText = text.slice(0, 2000);

    const db = getFirestore();
    const leadRef = db.doc(`leads/${leadId}`);
    const leadSnap = await leadRef.get();
    if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found');
    const lead = leadSnap.data();
    // The owning rep, a platform admin, or the company's own admin / manager
    // (2026-12-22: the customer page already let those two open the thread and
    // type a reply; Joe, 2026-12-10, "Owner and managers can").
    if (!canManageLead(request.auth.token, uid, lead) && !staffOfRecord(request.auth.token, lead)) {
      throw new HttpsError('permission-denied', 'Not your lead');
    }

    const msgRef = await db.collection(`leads/${leadId}/portal_messages`).add({
      leadId,
      ownerUid: lead.userId,
      companyId: lead.companyId || lead.userId || null,
      source: 'rep',
      text: safeText,
      createdAt: FieldValue.serverTimestamp(),
      readBySender: true,
      readByRecipient: false,
    });

    // Mark-read + lead bump + timeline entry. Shared with the AI-approved
    // portal reply (onAiDraftApproved's portal branch) so the two rep-reply
    // paths cannot drift — the AI path used to do none of this.
    await applyRepReplyEffects({
      db, FieldValue, leadId,
      ownerUid: lead.userId,
      companyId: lead.companyId || lead.userId || null,
      messageId: msgRef.id,
      textPreview: safeText,
      logger,
    });

    return { success: true, messageId: msgRef.id };
  }
);

// ── getPortalMessages — homeowner fetches the thread ──────────
// Token-authed, returns the latest 50 messages for the lead with
// rep messages + their own. Sets readByRecipient=true on rep
// messages the homeowner is now seeing (since they're seeing them).
exports.getPortalMessages = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    concurrency: 80,
    timeoutSeconds: 10,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'portal-msg-get:ip', 120, 60_000))) return;

    const { token } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }

    const db = getFirestore();
    // Phase-2.3 enforced the replay cap on this read; since 2026-10-08 it is
    // the shared full link check (expiry, revocation, cap, lead match).
    const link = await _readPortalLink(db, token);
    if (link.refusal) { res.status(link.refusal.status).json({ error: link.refusal.error, code: link.refusal.code }); return; }
    const tok = link.tok;

    try {
      const snap = await db.collection(`leads/${tok.leadId}/portal_messages`)
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get();

      const messages = [];
      const repMessageRefs = [];
      snap.forEach(d => {
        const data = d.data();
        messages.push({
          id: d.id,
          source: data.source,
          text: data.text,
          createdAt: data.createdAt?.toMillis?.() || null,
          readByRecipient: !!data.readByRecipient,
        });
        // If a rep message is unread by the homeowner, queue it
        // for the read-stamp batch update below.
        if (data.source === 'rep' && data.readByRecipient !== true) {
          repMessageRefs.push(d.ref);
        }
      });

      // Mark unread rep messages as read by the homeowner. Best-effort.
      // A rep's own Preview loads this same thread; the rep is not the homeowner, so a preview token stamps nothing.
      if (repMessageRefs.length > 0 && !VK.isStaffView(req, tok)) {
        try {
          const batch = db.batch();
          repMessageRefs.forEach(ref => batch.update(ref, { readByRecipient: true }));
          await batch.commit();
        } catch (_) { /* non-critical */ }
      }

      // Reverse so client gets oldest-first (natural conversation order).
      messages.reverse();

      res.status(200).json({ messages });
    } catch (err) {
      logger.error('[getPortalMessages] failed', { msg: err.message });
      res.status(500).json({ error: 'Could not load messages.' });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// Wave 146: getEstimateForView — token-authed homeowner preview
// ═══════════════════════════════════════════════════════════════
//
// The lightweight preview path for estimates. Distinct from the
// signature flow (esign-envelope.js, which mints a signing
// envelope). Lets the rep send a "preview link" the
// customer can click to see the estimate inside a branded HTML
// shell without committing to sign.
//
// Side effect: stamps `viewedAt` (and bumps a `viewCount` +
// `lastViewedAt`) on the estimate doc. This is the missing write
// path that Wave 91's engagement-tier signal + the W57+W58
// almost-there-widget have been waiting for. Without it, the
// "estimate viewed" tier never fires for a V2 estimate that's
// shared via this link rather than a signing envelope.
//
// Auth: portal_tokens entry validates the lead context. The
// estimate must belong to the same lead as the token.
// Signed, with no signed price on file, on the portal card's own rule
// (_pricePending): the saved total may be a later edit, so the estimate page
// shows no amount either (2026-12-22). A failed read shows it as before.
async function estimatePricePending(db, tok, lead, est) {
  if (hasSignedPrice(est) || est.signatureStatus === 'sent' || est.signatureStatus === 'viewed') return false;
  if (est.signatureStatus === 'signed') return true;
  try {
    const tenant = portalTenant(tok, lead);
    const mine = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => recordInPortalTenant(r, ['userId'], tenant));
    const byLead = (name) => db.collection(name).where('leadId', '==', tok.leadId).limit(PORTAL_READ_LIMIT).get();
    const deals = mine(await byLead('deal_rooms'));
    const all = mine(await byLead('estimates')).filter((e) => e.deleted !== true)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    const envs = await db.collection('esign_envelopes').where('leadId', '==', tok.leadId).where('status', '==', 'completed').limit(PORTAL_READ_LIMIT).get();
    const docs = await db.doc(`leads/${tok.leadId}`).collection('documents').get();
    const progress = resolveHomeownerProgress(lead || {}, {
      today: ProductionFlow.nyDate(Date.now()),
      signed: PAS.jobIsSigned({ lead, estimates: all, deals, envelopes: envs.docs.map((d) => d.data() || {}).filter((e) => recordInPortalTenant(e, ['ownerUid'], tenant)), documents: docs.docs.map((d) => d.data() || {}) }),
    });
    if ((progress.currentIndex < 2 || progress.unsigned) && !deals.some(PAS.dealIsAccepted)) return false;
    // One beside the card keeps its amount there, so it does here.
    const card = PAS.pickPortalEstimate(all, isSharedEstimate, deals);
    if (!card || card.id !== est.id) return false;
    return !!PAS.signedVia({
      estimate: est, deals, progress, primaryEstimateId: (lead || {}).primaryEstimateId || null,
      signedElsewhere: all.some((e) => e.id !== est.id && PAS.estimateIsSigned(e)),
    });
  } catch (e) {
    logger.warn('[getEstimateForView] signed price check failed', { msg: e && e.message });
    return false;
  }
}

// What the customer does with this estimate next: the project page's own rule
// (estimate-next-step.js), worked out here from the same records. null = the
// page says nothing rather than something wrong.
async function estimatePageNextStep(db, o) {
  const { tok, lead, est } = o;
  try {
    const all = await SWK.load(db, (x) => x.get(), tok.leadId, lead || {}, tok.ownerUid);
    const replaced = SWK.replacedIds(all, all.jobStartMs).has(est.id);
    const signed = o.pricePending === true || PAS.estimateIsSigned(est) || SWK.signedOn(all).some((s) => s.estimateId === est.id);
    const tenant = portalTenant(tok, lead);
    const now = Date.now();
    const l = replaced ? { signUrl: null, cosigner: false }
      : await NextStep.envelopeLink(db, est, (e) => e.leadId === tok.leadId && recordInPortalTenant(e, ['ownerUid'], tenant), now);
    const rs = await db.doc(`users/${tok.ownerUid}`).get();
    const { name } = await PRep.portalRepFor(db, tok, lead || {}, rs.exists ? rs.data() : {});
    return NextStep.nextStep({
      est, signed, replaced, signUrl: l.signUrl, cosigner: l.cosigner, preview: tok.purpose === 'preview',
      dealUrl: !l.signUrl && !signed && !replaced ? await NextStep.dealLink(db, tok, est.id, now) : null,
      repName: name, nowMs: now, timeZone: KyLaw.resolveTimeZone(o.profile || null),
    });
  } catch (e) {
    logger.warn('[getEstimateForView] next step failed', { msg: e && e.message });
    return null;
  }
}

exports.getEstimateForView = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 50,
    concurrency: 80,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'estimate-view:ip', 60, 60_000))) return;

    const { token, estimateId } = req.body || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid token' });
      return;
    }
    if (typeof estimateId !== 'string' || !estimateId || estimateId.length > 64) {
      res.status(400).json({ error: 'Invalid estimate ID' });
      return;
    }

    const db = getFirestore();
    const tokRef = db.doc(`portal_tokens/${token}`);
    const tokSnap = await tokRef.get();
    const tok = tokSnap.exists ? tokSnap.data() : null;
    // Phase-2.3 cap on reads too; since 2026-10-08 the shared token check
    // (portal-authz.js). The lead + tenant half follows, on the estimate.
    const tokRefusal = portalTokenRefusal(tok, Date.now());
    if (tokRefusal) { res.status(tokRefusal.status).json({ error: tokRefusal.error, code: tokRefusal.code }); return; }

    const estRef = db.doc(`estimates/${estimateId}`);
    const [estSnap, tokLeadSnap] = await Promise.all([estRef.get(), db.doc(`leads/${tok.leadId}`).get()]);
    if (!estSnap.exists || estSnap.data().deleted === true) { res.status(404).json({ error: 'Estimate not found.' }); return; }
    const est = estSnap.data();
    // 2026-09-25 (review of PR #1777): same tenant scope as
    // getHomeownerPortalView. The leadId check below ties the estimate to the
    // lead id; a lead id can be re-created by another tenant, and an estimate
    // can be written with any lead's id, so it must also be this tenant's.
    const tokLead = tokLeadSnap.exists ? (tokLeadSnap.data() || {}) : null;
    if (leadIsGone(tokLead)) { res.status(404).json({ error: 'Project not found', code: 'project_missing' }); return; }
    if (!tokenMatchesLead(tok, tokLead)
        || !recordInPortalTenant(est, ['userId'], portalTenant(tok, tokLead))) {
      res.status(403).json({ error: 'Estimate not available for this link.' });
      return;
    }

    // Cross-tenant defense: the estimate must belong to the same
    // lead the token grants access to. A homeowner with a valid
    // token for lead A cannot fish for estimates on lead B by
    // guessing IDs.
    if (est.leadId !== tok.leadId) {
      logger.warn('[getEstimateForView] cross-lead access blocked', {
        token: token.slice(0, 8) + '...',
        tokLeadId: tok.leadId,
        estLeadId: est.leadId,
      });
      res.status(403).json({ error: 'Estimate not available for this link.' });
      return;
    }
    // Only an estimate the rep shared (review M2, 2026-11-14) — the portal
    // card's own gate. Before any viewedAt / viewCount / activity write.
    if (!isSharedEstimate(est)) {
      res.status(403).json({ error: 'Estimate not available for this link.' });
      return;
    }

    // Stamp viewedAt + bump counters. viewedAt only sets on the
    // FIRST view so the W92 engagement tier doesn't churn, but
    // viewCount + lastViewedAt update on every view to power the
    // W57 almost-there-widget's "viewed 3x today" multi-view signal.
    const isPreviewTok = VK.isStaffView(req, tok, tokLead);
    try {
      const update = {
        lastViewedAt: FieldValue.serverTimestamp(),
        viewCount: FieldValue.increment(1),
        lastViewedVia: 'token-link',
      };
      if (!est.viewedAt) {
        update.viewedAt = FieldValue.serverTimestamp();
      }
      if (!isPreviewTok) await estRef.update(update);
    } catch (e) {
      logger.warn('[getEstimateForView] viewedAt update failed', { msg: e.message });
    }

    // Activity log entry on the lead so the rep's customer-page
    // timeline shows "Homeowner viewed estimate" — surfaces in the
    // bell + briefing + Lead Intelligence score (W135 hot signals).
    try {
      if (!isPreviewTok) await db.collection(`leads/${tok.leadId}/activity`).add({
        userId: await PO.keptOwnerForRequest(db, req, tok, tok.leadId, tokLead),   // the rep whose customer this is now
        type: 'estimate_viewed',
        label: 'Homeowner viewed estimate',
        estimateId,
        viewedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (e) {
      logger.warn('[getEstimateForView] activity log failed', { msg: e.message });
    }
    // The same "they opened it" alert every other page sends (one per lead per 6h).
    if (!isPreviewTok) {
      await awaitBriefly([EVA.recordEstimateView(db, { leadId: String(tok.leadId), ownerUid: tok.ownerUid || null, mergedFromLeadId: tok.mergedFromLeadId, companyId: tok.companyId, source: 'review_link' })]);
    }

    // Return a redacted view of the estimate. We strip internal
    // fields (margin, costBasis, internalNotes) that the homeowner
    // shouldn't see; the client renders only the consumer-facing surface.
    //
    // Audit 2026-08-02 (medium): the old whitelist emitted `est.lines` and
    // `est.tiers` — fields NO writer persists (classic + V2 both save `rows`,
    // per-SQ saves `prices`), so every homeowner saw an empty scope. And the
    // naive fix (emit rows) would leak the contractor's cost basis: pre-sweep
    // V2 rows carry material/labor COST in rate/total. buildDisplayRows is
    // the exact retail ladder the customer-portal PDF already uses
    // (retailTotal → cost×(1+markup) → face; per-SQ → no rows; O&P footer),
    // mapped here onto the shape estimate-view.js renders
    // ({name, quantity, unit, lineTotal}).
    //
    // Money review 2026-11-14 (finding 4): every priced field below — totals,
    // rows, tier cards, tier, deposit plan — is read through portalPriced,
    // the same view as the portal card: the SIGNED price once there is one
    // (a rep's later edit is not what the homeowner signed or is billed),
    // the revision while it is out for a new signature. Before this the card
    // said "Signed $14,500" and this page said $16,200.
    const priced = portalPriced(est);
    const displayRows = buildDisplayRows(priced);
    // A per-square package with add-ons accepted online: its rows go in
    // priceLines below, beside the package cards (estimate-view.js).
    const withAddOns = !!packageAddOns(priced);
    // What the rep chose to show on each line (estimate-line-view.js), or null:
    // the page as before. A number that is off is not in the response at all.
    const picked = priced.lineView ? require('./estimate-line-view').customerLines(priced) : null;
    // buildDisplayRows reads est.rows and nothing else. A doc whose scope
    // lives only in est.lineItems therefore yields [], and estimate-view.js
    // falls through to "Detailed line items will be reviewed in person." —
    // an empty scope on the page the homeowner opens to find out what they
    // are paying for. The CRM's own PDF export already has this fallback
    // (customer-bootstrap.module.js, printRows), so a rep could export a
    // full scope and share a link showing none, for the same document.
    //
    // Reachable without any legacy data: Log Estimate writes no rows, and
    // saving the scope back from doc pre-flight writes lineItems onto that
    // doc. buildDocLineItems is the shared three-shape reader that lives
    // beside buildDisplayRows precisely so this stays one copy of the retail
    // ladder — its own docstring notes that a fourth private copy is what
    // leaked the cost basis to homeowners in the first place.
    //
    // Gated on lineItems specifically, NOT used unconditionally: for a per-SQ
    // doc buildDocLineItems synthesises a single summary line, and per-SQ is
    // already served by the safeTiers cards below. Widening this would change
    // a shape that is not broken.
    let docLines = null;
    if (!displayRows.length && Array.isArray(priced.lineItems) && priced.lineItems.length) {
      docLines = buildDocLineItems(priced);
    }
    // Per-SQ docs persist retail tier totals in `prices` — synthesize the
    // tier cards the client expects ({good|better|best: {grandTotal}}). If a
    // doc ever carries a real `tiers` payload, sanitize to grandTotal-only
    // per key rather than passing raw (tiers objects can embed cost splits).
    let safeTiers = null;
    const rawTiers = (priced.prices && typeof priced.prices === 'object') ? priced.prices
      : (priced.tiers && typeof priced.tiers === 'object') ? priced.tiers : null;
    if (rawTiers) {
      safeTiers = {};
      for (const k of PORTAL_TIERS) {
        const t = rawTiers[k];
        const v = (t && typeof t === 'object') ? (t.grandTotal ?? t.total) : t;
        if (v != null && Number.isFinite(Number(v))) safeTiers[k] = { grandTotal: Number(v) };
      }
      if (!Object.keys(safeTiers).length) safeTiers = null;
    }
    // The approved cover note (2026-12-29), on the price and scope it was approved for and no other. None, no key.
    const cn = est.coverNote && typeof est.coverNote.text === 'string' && String(priced.mode || '') !== 'insurance' && est.coverNote.v === pricedFingerprint(priced)
      ? est.coverNote.text.trim().slice(0, 900) : '';
    const safeEstimate = {
      id: estSnap.id,
      ...(cn ? { coverNote: cn } : {}),
      // null when no tier applies (a Job Template estimate — see tierApplies).
      tier:        tierApplies(priced) ? (priced.tier || null) : null,
      mode:        priced.mode || null,
      grandTotal:  priced.grandTotal ?? priced.total ?? null,
      pricePending: await estimatePricePending(db, tok, tokLead, { ...est, id: estSnap.id }),
      total:       priced.total ?? priced.grandTotal ?? null,
      // Same whitelist for both readers — name / quantity / unit / lineTotal
      // only, so no material or labor cost key can ride along from either.
      lines:       picked
        ? picked.rows.map(r => Object.assign({ name: r.desc, quantity: r.qty || null, unit: '', lineTotal: r.cents == null ? null : r.cents / 100 },
          r.rate ? { unitPrice: r.rate } : {}, r.k === 'line' ? {} : { kind: r.k }))
        : docLines
        ? docLines.map(r => ({
          name:      r.description || r.name || r.code || 'Line item',
          quantity:  r.quantity != null ? r.quantity : null,
          unit:      r.unit || '',
          lineTotal: r.total,
        }))
        : (withAddOns ? [] : displayRows).map(r => ({
        name:      r.desc || r.code || 'Line item',
        // buildDisplayRows' qty is a display string that may embed the unit
        // ('20.00 SQ') — pass it whole, leave unit empty.
        quantity:  r.qty || null,
        unit:      '',
        lineTotal: r.total,
      })),
      ...(picked ? { linesPicked: true } : {}),
      tierName:    priced.tierName || null,
      // Grok QA 2026-12-20 (4D): an estimate saved without its own owner / address
      // (Log Estimate, a template quote) showed the homeowner neither. The token's
      // own lead fills them: the homeowner's own name and address, nothing else.
      addr:        est.addr || est.address || evLeadText(tokLead && tokLead.address, 200) || null,
      owner:       est.owner || evLeadText(tokLead && (tokLead.name || [tokLead.firstName, tokLead.lastName].filter(Boolean).join(' ')), 120) || null,
      createdAt:   est.createdAt?.toDate?.()?.toISOString() || null,
      number:      est.number || (est.type === 'quick_quote' && est.quickQuote && est.quickQuote.number) || null,
      // CRM-046 follow-up (2026-12-14): the saved valid-through date
      // ('YYYY-MM-DD' only), so estimate-view.js states it.
      validThrough: /^\d{4}-\d{2}-\d{2}$/.test(String(est.validThrough || '')) ? est.validThrough : null,
      meas:        est.meas || est.measurements || null,
      tiers:       safeTiers,
      // The squares billed and the roof's own size, when the company's minimum applied.
      roofMinNote: minRoofNote(priced) || null,
      // Payment terms (2026-09-25): the deposit-rule stamp, validated — see
      // functions/deposit-plan-view.js. Per-SQ docs stamp the selected tier's
      // total, so this is that tier's deposit.
      depositPlan: safeDepositPlan(priced),
      // Photo embeds (2026-07): the rep-selected photos ride the shared
      // view. URL-only pass-through — {url} per entry, ids and any other
      // photo-doc fields stay server-side.
      // Each one an address that dies with this link, and never the file as the
      // phone wrote it (portal-files.js, 2026-12-30).
      photos:      await PF.estimatePhotos(db, token, tok, tokLead || {}, estSnap.id, est.photos),
    };
    if (withAddOns && !safeEstimate.pricePending) safeEstimate.priceLines = displayRows.map(r => ({ name: r.desc, quantity: r.qty || null, unit: '', lineTotal: r.total }));
    // "See what's included" on an estimate priced per square (2026-12-22): its
    // rows are internal cost lines, so no line is listed and the page showed
    // package prices and nothing else. The line NAMES are what the homeowner
    // is asking for: no quantity, no figure, as on the deal page
    // (close-board.js scopeSummary).
    if (safeEstimate.tiers && !safeEstimate.lines.length) {
      safeEstimate.included = [...new Set((Array.isArray(priced.rows) ? priced.rows : [])
        .filter(r => !(withAddOns && r && r.pickedOnline === true))   // priced below, by name
        .map(r => String((r && (r.desc || r.description)) || '').replace(/\s+/g, ' ').trim().slice(0, 80))
        .filter(n => n && !n.includes('$')))].slice(0, 15);
    }
    // A Quick Quote (2026-12-22): the page prints what its PDF prints, from the
    // same shared logic: the quote's own dates, note, tax, add-ons and payment
    // terms. Signed, it stays on the signed copy (portalPriced above).
    if (est.type === 'quick_quote' && est.quickQuote && !hasSignedPrice(est)) {
      const QQ = require('./quick-quote-logic');
      // The payment terms the PDF prints (quick-quote.js modelFor): the job's
      // address sets Ohio's deposit cap, and another company has its own deposit
      // rule and no NBD card fee line.
      const qKey = String((tokLead && tokLead.companyId) || tok.ownerUid || '');
      let qProfile = null;
      if (qKey && qKey !== PORTAL_NBD_OWNER_UID) {
        try { const p = await db.doc(`companyProfile/${qKey}`).get(); qProfile = p.exists ? p.data() : null; } catch (_) { qProfile = null; }
      }
      const depositConfig = require('./tenant-ops-logic').depositConfigFor(qKey, qProfile);
      // An insurance job on any of their jobs sets the terms. Jobs that cannot be read: the page asks them to try again.
      const qJobs = (await db.collection('leads').doc(tok.leadId).collection('jobs').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
      const qKind = QQ.customerKind(tokLead, qJobs, KyLaw, JOBS.isOpen);
      const m = QQ.buildModel(Object.assign(QQ.inputFromRecord(est), {
        kyInsurance: qKind.ky, insurance: qKind.insurance,
        lead: tokLead || {}, depositConfig, cardFee: qKey === PORTAL_NBD_OWNER_UID,
        // The same card fee words as the PDF and the pay page (quick-quote.js feeCapFor).
        feeCap: await require('./doc-evidence').flagForUid(db, PORTAL_NBD_OWNER_UID, { flag: QQ.FEE_CAP_FLAG }),
      }));
      const t = m.totals;
      const line = (name, cents, l) => ({ name, quantity: (l && QQ.qtyText(l)) || null, unit: '', lineTotal: cents / 100 });
      const taxName = 'Sales tax (' + t.taxPct + '%)';
      safeEstimate.lines = t.lines.map(l => line(l.text, l.cents, l))
        .concat(t.baseTaxCents > 0 ? [line('Subtotal', t.baseSubtotalCents), line(taxName, t.baseTaxCents)] : []);
      safeEstimate.grandTotal = safeEstimate.total = t.baseTotalCents / 100;
      safeEstimate.number = m.number || safeEstimate.number;
      safeEstimate.createdAt = m.quoteDate + 'T12:00:00';   // no zone: the reader's own calendar shows the quote's day
      safeEstimate.validThrough = m.validThrough;
      safeEstimate.quote = {
        intro: m.intro,
        options: t.options.map(l => line(QQ.lineWords(l), l.cents)).concat(t.optionTaxCents > 0 ? [line(taxName, t.optionTaxCents)] : []),
        optionCount: t.options.length,
        totalWithOption: t.totalWithOptionCents / 100,
        terms: m.terms.text,
        cardFeeNote: m.cardFeeNote,
      };
      // Two whole options (two-option-pick.js): both of them and no total until one is picked.
      if (est.quickQuote.twoOptions) {
        const Pick = require('./two-option-pick');
        const two = Pick.pageView(est, {
          lead: tokLead || {}, tenantKey: qKey, profile: qProfile, feeCap: m.feeCap, preview: tok.purpose === 'preview', nowMs: Date.now(), jobs: qJobs,
          on: await Pick.switchOn(db, [tokLead && tokLead.userId, tok.ownerUid]).catch(() => false),
        });
        if (two) safeEstimate.twoOptions = two;
        if (two && two.open) Object.assign(safeEstimate, { lines: [], quote: null, grandTotal: null, total: null });
      }
    }

    // Full white-label (2026-07-19): the renderer hardcoded "NBD · No Big
    // Deal" for every tenant. Resolve the tenant brand (companyProfile keyed
    // by the lead's companyId — team reps' estimates belong to the company,
    // not the rep uid) with the same guards as portalView: tenant-set values
    // only, https logo, hex colors; NBD → {name} so the client renders its
    // NBD literals byte-identical.
    // 2026-11-08 (ED-F11): NBD by the tenant key, as portalView's _portalIsNbd
    // — a nameless or unreadable profile no longer falls back to NBD's name.
    const _evTenantKey = (tokLead && tokLead.companyId) || tok.ownerUid;
    const _evIsNbd = !_evTenantKey || String(_evTenantKey) === PORTAL_NBD_OWNER_UID;
    let company = { name: _evIsNbd ? 'No Big Deal Home Solutions' : '', isNbd: _evIsNbd, logoUrl: null, colors: null };
    let _evProfile = null;   // the tenant's companyProfile, for the proposal order below
    try {
      const leadSnap = await db.doc(`leads/${tok.leadId}`).get();
      const tenantKey = (leadSnap.exists && (leadSnap.data() || {}).companyId) || tok.ownerUid;
      if (tenantKey) {
        const cpSnap = await db.doc(`companyProfile/${tenantKey}`).get();
        if (cpSnap.exists) {
          _evProfile = cpSnap.data() || {};
          const _b = _evProfile.brand || {};
          const _ln = _b.legalName || '';
          if (_ln && _ln !== 'No Big Deal Home Solutions') {
            company.name = _ln;
            if (typeof _b.logoUrl === 'string' && /^https:\/\//i.test(_b.logoUrl)) company.logoUrl = _b.logoUrl;
            const _c = _b.colors || {};
            const HEX = /^#[0-9a-f]{3,8}$/i;
            const accent = HEX.test(_c.accent || '') ? _c.accent : null;
            const primary = HEX.test(_c.primary || '') ? _c.primary : null;
            if (accent || primary) company.colors = { accent, primary };
          }
        }
      }
    } catch (e) {
      logger.warn('[getEstimateForView] tenant resolve failed', { msg: e.message });
    }

    // Proposal order / package choice (2026-12-16, Joe): the tier cards in the
    // company's own order (businessRules.tiers.proposalOrder) and only the
    // packages it chose to show (proposalTiers), the selected package always
    // kept — tenant-ops-logic.js proposalTierKeysFor, the server twin of
    // tenant-rules.js presentTierKeys. Grand totals are passed through as they
    // are; a hidden package's total is dropped from the response. No setting
    // (or an unreadable profile) = every tier, cheapest first, as before.
    if (safeEstimate.tiers) {
      const shownTiers = require('./tenant-ops-logic').proposalTierKeysFor(
        PORTAL_TIERS.filter((k) => safeEstimate.tiers[k]), _evProfile, safeEstimate.tier);
      const keptTiers = {};
      shownTiers.forEach((k) => { keptTiers[k] = safeEstimate.tiers[k]; });
      safeEstimate.tiers = keptTiers;
      safeEstimate.tierOrder = shownTiers;
    }

    // No amount means none anywhere: not in the lines, the packages or the terms.
    if (safeEstimate.pricePending) {
      Object.assign(safeEstimate, {
        grandTotal: null, total: null, tiers: null, roofMinNote: null, depositPlan: null,
        quote: null,   // a Quick Quote's add-on prices and terms (the deal-page change adds them)
        lines: safeEstimate.lines.filter((l) => !l.kind || l.kind === 'head').map((l) => { const o = { ...l, lineTotal: null }; delete o.unitPrice; return o; }),
      });
    }

    // How to reach the company (Grok QA 2026-12-20, 4D): the tenant's own
    // brand.contact phone and email; NBD's numbers only for NBD. A tenant that
    // set none shows none.
    // (Local on purpose: tests lift this block and run it on its own.)
    const _evCt = ((_evProfile && _evProfile.brand) || {}).contact || {};
    const _evStr = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const _evMail = _evStr(_evCt.email, 120);
    company.phone = _evStr(_evCt.phone, 40) || (_evIsNbd ? '(859) 420-7382' : '');
    company.email = (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(_evMail) ? _evMail : '') || (_evIsNbd ? 'info@nobigdealwithjoedeal.com' : '');
    safeEstimate.nextStep = await estimatePageNextStep(db, { tok, lead: tokLead, est: { ...est, id: estSnap.id }, pricePending: safeEstimate.pricePending, profile: _evProfile });
    // "You picked it, nothing is signed" is only for as long as that is so. Out to be signed, signed or run out: the next step says it.
    if (safeEstimate.twoOptions && !safeEstimate.twoOptions.open && !(safeEstimate.nextStep && safeEstimate.nextStep.kind === 'picked')) delete safeEstimate.twoOptions;
    res.status(200).json({ estimate: safeEstimate, company });
  }
);
