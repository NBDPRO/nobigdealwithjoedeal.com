/**
 * functions/marketplace-alert.js — the marketplace requests lead-alert.js cannot see (2026-12-29, J-100).
 *
 * THE GAP. A Yelp or Thumbtack request normally becomes a new card in leads/, and that create pages the
 * owner (leadAlertCalcom). When the person is already in NBD Pro the bridge adds the request to their card
 * and creates nothing in leads/, so a past customer asking for work again paged nobody. The watchdog could
 * not catch it either: it looks at leads/ and the website forms, never at yelp_leads or thumbtack_leads.
 *
 * WHAT THIS DOES
 *  1. leadAlertAttachedYelp / leadAlertAttachedThumbtack: the bridge writes `attachedLeadId` on the request
 *     when it adds it to a card (lead-bridge.js recordAttach). The change from no alias to an alias happens
 *     once, so it pages once, by the same alertJoe as every other lead, and the push opens the customer's card.
 *  2. rawPlan() in marketplace-alert-logic.js: what lead-alert-watchdog.js should expect for a stored request.
 *     Nothing when it has its own card (the leads/ check covers it), an alert when it was attached, and an alert
 *     when 10 minutes on it has neither (the bridge failed, so nobody would know the lead exists).
 *  3. reportDeliveryFailure() in the same file: integrations/yelp.js calls it when a delivery cannot be read or
 *     saved. The Zap stops waiting after 0.8 seconds (YELP-LEADS-SETUP.md), so Zapier can show success for a
 *     lead that was then lost; the receiver has to say so itself.
 *
 * Internal only: the owner is told, the customer never is. Logs and rows carry ids, never contact details.
 */
'use strict';

const { onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { logger } = require('firebase-functions/v2');
const { aliasOf } = require('./lead-bridge-alias');
const { rawPlan } = require('./marketplace-alert-logic');
const LA = require('./lead-alert')._internal;

function onAttached(collection) {
  return async (event) => {
    const before = (event.data && event.data.before && event.data.before.data()) || {};
    const after = (event.data && event.data.after && event.data.after.data()) || {};
    if (aliasOf(before) || !aliasOf(after)) return;
    const plan = rawPlan(collection, after, false);
    if (!plan.alert) return;
    const requestId = event.params && event.params.leadId;
    logger.info('leadAlertAttached: request added to an existing customer', { collection, requestId, leadId: aliasOf(after) });
    await LA.alertJoe(plan.collection, plan.data, requestId, plan.opts);
  };
}

const TRIGGER_OPTS = { region: 'us-central1', secrets: LA.SECRETS, maxInstances: 10, memory: '256MiB', timeoutSeconds: 30 };
// Literal factory calls: the deploy finds functions by grepping for them (see lead-bridge.js).
exports.leadAlertAttachedYelp = onDocumentUpdated({ ...TRIGGER_OPTS, document: 'yelp_leads/{leadId}' }, onAttached('yelp_leads'));
exports.leadAlertAttachedThumbtack = onDocumentUpdated({ ...TRIGGER_OPTS, document: 'thumbtack_leads/{leadId}' }, onAttached('thumbtack_leads'));
