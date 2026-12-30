/**
 * functions/integrations/yelp.js — new Yelp leads into NBD Pro (2026-12-27, J-058).
 *
 * WHY: a Yelp lead never reached NBD Pro. Nothing paged Joe, no card was made,
 * and Yelp customers were typed in by hand weeks later. Thumbtack leads have
 * done both since 2026-09-26, so a Yelp lead now takes the same road:
 *
 *   Yelp → Zapier ("Yelp Leads: New Lead") → yelpLeadWebhook → yelp_leads
 *     → leadBridgeYelp (lead-bridge.js) → leads/{yelp_leads__<id>}
 *     → leadAlertCalcom (lead-alert.js) → email + phone push to the owner
 *
 * WHY ZAPIER: Yelp gives its Leads API only to reseller partners and points
 * every other business to its own Zapier app (docs.developer.yelp.com). Setup,
 * the field names and what this cannot see: documentation/runbooks/YELP-LEADS-SETUP.md.
 *
 * ONE-WAY: nothing here answers a customer. Replies stay in Yelp.
 *
 * OFF until YELP_WEBHOOK_SECRET holds a real value: without it every call gets
 * a 503. Same posture as thumbtack.js: constant-time token compare, a body cap,
 * a deterministic doc id + create() so a repeat delivery is a no-op, and logs
 * that never carry a customer's name or phone.
 */
'use strict';

const crypto = require('crypto');
const { onRequest } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getSecret, hasSecret, SECRETS } = require('./_shared');
const Y = require('./yelp-logic');
// Zapier may have stopped waiting by the time a delivery fails (YELP-LEADS-SETUP.md), so the owner is told
// from here. Loaded only then: a normal delivery has to answer inside the Zap's 0.8 seconds.
const tellOwner = (reason, key) => require('../marketplace-alert-logic').reportDeliveryFailure(reason, key);
const bodyOf = (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { b = null; } } return b; };

const MAX_BODY_BYTES = 64 * 1024;
const sha256 = (v) => crypto.createHash('sha256').update(String(v == null ? '' : v)).digest();

exports.yelpLeadWebhook = onRequest(
  { region: 'us-central1', maxInstances: 10, timeoutSeconds: 15, memory: '256MiB', secrets: [SECRETS.YELP_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!hasSecret('YELP_WEBHOOK_SECRET')) {
      logger.warn('yelpLeadWebhook: YELP_WEBHOOK_SECRET not set — rejecting');
      res.status(503).json({ error: 'Webhook not configured' });
      return;
    }
    const token = req.headers['x-nbd-webhook-token'];
    // Hashed first: equal-length digests, so no length leak.
    if (!token || !crypto.timingSafeEqual(sha256(token), sha256(getSecret('YELP_WEBHOOK_SECRET')))) {
      logger.warn('yelpLeadWebhook: bad or missing token');
      const b = bodyOf(req);
      if (b && b.lead_id) await tellOwner('refused'); // shaped like a lead, so not a stray scan; once a day
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (Buffer.isBuffer(req.rawBody) && req.rawBody.length > MAX_BODY_BYTES) { res.status(413).json({ error: 'Payload too large' }); return; }

    const body = bodyOf(req);
    const lead = Y.normalizeLead(body);
    // 400, not a blank card: the Zap's own history then shows the field that was left unmapped.
    if (lead.error) {
      logger.warn('yelpLeadWebhook: rejected', { reason: lead.error });
      await tellOwner('unreadable', body && typeof body.lead_id === 'string' ? body.lead_id : '');
      res.status(400).json({ error: lead.error });
      return;
    }
    if (lead.isTest) { logger.info('yelpLeadWebhook: test delivery, not stored'); res.status(200).json({ ok: true, test: true }); return; }

    const docId = 'lead_' + lead.leadId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);
    try {
      await getFirestore().collection('yelp_leads').doc(docId).create(Object.assign({ source: 'Yelp', receivedAt: FieldValue.serverTimestamp() }, lead.doc));
    } catch (e) {
      if (e && (e.code === 6 || /already exists/i.test(e.message || ''))) {
        logger.info('yelpLeadWebhook: repeat delivery — skipped', { docId });
        res.status(200).json({ ok: true, duplicate: true });
        return;
      }
      logger.error('yelpLeadWebhook: write failed', { docId, err: e && e.message });
      await tellOwner('not_saved', docId);
      res.status(500).json({ error: 'Store failed' });
      return;
    }
    logger.info('yelpLeadWebhook: stored', { docId });
    res.status(200).json({ ok: true });
  },
);
