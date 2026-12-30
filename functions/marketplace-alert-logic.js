/**
 * functions/marketplace-alert-logic.js — which stored Yelp / Thumbtack request should have alerted the
 * owner, and the word when a delivery fails (2026-12-29, J-100). Why: marketplace-alert.js, whose triggers
 * use rawPlan(); lead-alert-watchdog.js and integrations/yelp.js use the rest.
 */
'use strict';

const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const L = require('./lead-bridge-logic');
const { aliasOf } = require('./lead-bridge-alias');

const COLLECTIONS = L.EXTERNAL_SOURCE_COLLECTIONS;

const ATTACHED_NOTICE = {
  email: 'This person is already in NBD Pro. The new request was added to their card, so there is no new card.',
  mailto: '', sms: 'ALREADY IN NBD PRO', subject: 'ALREADY IN NBD PRO',
};
const NO_CARD_NOTICE = {
  email: 'NBD Pro stored this lead but has not made a card for it. Answer them, then add the customer by hand.',
  mailto: '', sms: 'NO CARD MADE', subject: 'NO CARD MADE',
};

const optsFor = (collection, notice) => ({ label: L.BRIDGE_KINDS[collection].label, source: '', ack: false, notice });
const alertData = (data) => Object.assign({}, data, { message: String(data.notes || '') });

/** Pure. What should have alerted for one stored request. cardExists: leads/{bridgeDocId} is there. */
function rawPlan(collection, data, cardExists) {
  const d = data || {};
  if (COLLECTIONS.indexOf(collection) === -1 || d.isTest || d.backfilledBy) return { alert: false };
  if (aliasOf(d)) return { alert: true, collection, data: alertData(d), opts: optsFor(collection, ATTACHED_NOTICE) };
  if (cardExists) return { alert: false };
  return { alert: true, collection, data: alertData(d), opts: optsFor(collection, NO_CARD_NOTICE) };
}

// ── a delivery that did not become a lead ───────────────────────────────────
const FAILURES = {
  // Anyone can post to the address without the code, so this one is told at most once a day.
  refused: { perDay: true, title: 'Yelp leads are being refused', body: 'Something sent a Yelp lead without the right code. If Zapier shows errors, the code there needs fixing. Check Yelp for new leads.' },
  unreadable: { title: 'A Yelp lead could not be read', body: 'It arrived without the lead ID or a name, so no card was made. Open Yelp to answer it.' },
  not_saved: { title: 'A Yelp lead was not saved', body: 'It reached NBD Pro but could not be stored. Open Yelp to answer it.' },
};
const etDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** Tell the owner once per lead (once a day for a refused one). Never throws: the caller still has to answer Zapier. */
async function reportDeliveryFailure(reason, leadKey, deps) {
  const f = Object.prototype.hasOwnProperty.call(FAILURES, reason) ? FAILURES[reason] : null;
  if (!f) return 'unknown';
  const o = deps || {}, db = o.db || getFirestore(), nowMs = o.nowMs || Date.now();
  const part = f.perDay || !leadKey ? etDay(nowMs) : String(leadKey).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);
  try {
    await db.collection('alert_outbox').doc(['delivery', 'yelp', reason, part].join('__')).create({
      // No company on it = the platform owner's own, as on a watchdog row for a lead with none.
      kind: 'delivery-failure', collection: 'yelp_leads', reason, companyId: null, leadId: f.perDay ? null : (leadKey || null), createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(e.message || ''))) return 'already-told';
    logger.warn('yelpDelivery: failure row not written, telling the owner anyway', { reason, err: e && e.message });
  }
  try {
    const notify = o.notify || require('./owner-notify').notifyOwner;
    await notify(db, { title: f.title, body: f.body, severity: 'info', type: 'lead_delivery', key: 'yelp-delivery-' + reason, clickUrl: '/pro/dashboard.html?tab=leads', idPrefix: 'yelp-delivery-' });
    return 'told';
  } catch (e) {
    logger.error('yelpDelivery: owner not told about a failed delivery', { reason, err: e && e.message });
    return 'failed';
  }
}

module.exports = { rawPlan, reportDeliveryFailure, COLLECTIONS, FAILURES, ATTACHED_NOTICE, NO_CARD_NOTICE };
