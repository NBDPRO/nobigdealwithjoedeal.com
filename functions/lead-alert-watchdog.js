'use strict';
/**
 * lead-alert-watchdog.js — leadAlertWatchdog (2026-10-07): every 10 minutes,
 * make sure each new NBD lead actually REACHED Joe, and re-send the ones that
 * did not.
 *
 * WHY: the lead-alert triggers (lead-alert.js) record what they attempted in
 * alert_outbox, but nothing checked for a MISSING success. The Twilio number
 * is not A2P registered, so every alert text is carrier-blocked (30034) while
 * the row used to say "sent"; email was the only working channel, and if
 * Resend failed (dead key, suspended account) or the trigger never ran at all,
 * a lead would sit in the CRM with nobody told. A failure count can't catch
 * that on a path this quiet (a few leads a week) — memory
 * client-fallbacks-hide-total-server-failure: alert on the missing success.
 *
 * WHAT IT DOES, per run:
 *  1. Lists leads created 10 min – 6 h ago in every collection a lead-alert
 *     trigger listens on, keeps the ones lead-alert.js alertPlan() says should
 *     alert (the SAME decision the triggers make), NBD's only.
 *  2. Reads that lead's alert_outbox rows. A row whose text has no carrier
 *     verdict yet gets one from Twilio (GET only) and is stamped smsDelivery.
 *  3. Reached = some row has emailStatus 'sent', pushStatus 'sent', or
 *     smsDelivery 'delivered'. Twilio merely ACCEPTING a text is not reached.
 *  4. Not reached → claims alert_outbox/watchdog__<collection>__<leadId>
 *     (create(): once per lead, ever) and re-sends by EMAIL + PUSH only, with
 *     a "missed alert" notice. Never texts, never contacts the homeowner.
 *     A stored Yelp / Thumbtack request (2026-12-29) is held to the same test when
 *     it has no card of its own: marketplace-alert-logic.js rawPlan().
 *  5. If a re-send ALSO reached nobody, the run throws, so the heartbeat
 *     reports /fail — the last line of defence is Healthchecks.io emailing Jo.
 *
 * Gate: LEAD_ALERT_WATCHDOG_DISABLED=true → dry run (computes + logs only).
 * At most MAX_RESENDS_PER_RUN re-sends per run.
 */
const { onSchedule, mainWorkRan } = require('./integrations/heartbeat'); // heartbeat-wrapped drop-in for firebase-functions/v2/scheduler
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const LA = require('./lead-alert')._internal;
const W = require('./call-watch-logic');
const { isErased } = require('./lead-request-erase');
const MA = require('./marketplace-alert-logic');
const L = require('./lead-bridge-logic');

const GRACE_MS = 10 * 60 * 1000;          // give the trigger (and its retries) time first
const LOOKBACK_MS = 6 * 60 * 60 * 1000;   // older leads were judged by earlier runs
const MAX_RESENDS_PER_RUN = 10;
// A re-send that reached nobody (or threw) keeps its claim row but is retried:
// at most MAX_ATTEMPTS tries, RETRY_GAP_MS apart, inside the lookback window
// (QA 2026-10-13: the claim used to be taken first and never released, so one
// Resend hiccup meant the lead was never tried again; a throw also aborted the
// whole run). The claim row stays - it is the audit trail and the bound.
const MAX_ATTEMPTS = 3;
const RETRY_GAP_MS = 30 * 60 * 1000;
// Every collection a lead-alert trigger listens on (lead-alert.js exports).
const COLLECTIONS = ['contact_leads', 'estimate_leads', 'inspect_leads', 'free_roof_entries', 'storm_alert_subscribers', 'leads'];
// ...and the requests as they arrived. Their webhooks stamp receivedAt, not createdAt.
const SOURCES = COLLECTIONS.map((collection) => ({ collection, field: 'createdAt' }))
  .concat(MA.COLLECTIONS.map((collection) => ({ collection, field: 'receivedAt', raw: true })));

const NOTICE = {
  email: 'This lead did not reach you when it came in: no email, push or text was confirmed delivered. Sent again by the missed-alert check.',
  mailto: '',
  sms: '',
  subject: 'MISSED ALERT',
};

const watchdogDisabled = () => process.env.LEAD_ALERT_WATCHDOG_DISABLED === 'true';
const secretVal = (n) => { const v = String(process.env[n] || '').trim(); return v && v !== '__unset__' ? v : ''; };

/** Did any channel on these alert_outbox rows confirm it reached the target? (pure) */
function reached(rows) {
  return (rows || []).some((r) => r && (r.emailStatus === 'sent' || r.pushStatus === 'sent' || r.smsDelivery === 'delivered'));
}

/** NBD's own lead (the watchdog never re-routes another company's lead). (pure) */
function isNbdLead(d, ownerUid) {
  return !d.companyId || String(d.companyId) === String(ownerUid);
}

function claimId(collection, leadId) { return 'watchdog__' + collection + '__' + leadId; }

/** One Twilio message by SID — GET only; null when Twilio isn't configured. */
async function twilioMessage(msgSid) {
  const sid = secretVal('TWILIO_ACCOUNT_SID'), tok = secretVal('TWILIO_AUTH_TOKEN');
  if (!sid || !tok) return null;
  const url = 'https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages/' + encodeURIComponent(msgSid) + '.json';
  const res = await fetch(url, { method: 'GET', headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + tok).toString('base64') }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('twilio message ' + res.status);
  return res.json();
}

const toDate = (ms) => new Date(ms);

/**
 * deps: { db, nowMs, live, alert(collection, data, leadId, opts) → outcomes,
 *         twilio(msgSid) → message | null, ownerUid }
 */
async function runWatchdog(deps) {
  const { db, nowMs, live } = deps;
  const ownerUid = deps.ownerUid || LA.NBD_OWNER_UID;
  const out = { checked: 0, reached: 0, missed: 0, resent: 0, resendReached: 0, unresolved: 0, stamped: 0, alreadyHandled: 0, capped: 0 };

  for (const { collection, field, raw } of SOURCES) {
    const snap = await db.collection(collection)
      .where(field, '>=', toDate(nowMs - LOOKBACK_MS))
      .where(field, '<=', toDate(nowMs - GRACE_MS))
      .get();
    for (const doc of snap.docs) {
      const data = doc.data() || {};
      if (!isNbdLead(data, ownerUid)) continue;
      if (isErased(data)) continue; // the customer was deleted; nobody to alert about
      const plan = raw
        ? MA.rawPlan(collection, data, (await db.collection('leads').doc(L.bridgeDocId(collection, doc.id)).get()).exists)
        : LA.alertPlan(collection, data, doc.id);
      if (!plan.alert) continue;
      out.checked++;

      const claimRef = db.collection('alert_outbox').doc(claimId(collection, doc.id));
      const claimSnap = await claimRef.get();
      let retryOf = 0;   // attempts already made when this is a retry
      if (claimSnap.exists) {
        const c = claimSnap.data() || {};
        // Only a claim that says "tried and did not reach" is retried. One with
        // no verdict (an overlapping run, an older build) or a reached one blocks.
        if (c.resendReached === false && Number(c.attempts) >= 1 && Number(c.attempts) < MAX_ATTEMPTS
            && nowMs - (Number(c.lastAttemptAtMs) || 0) >= RETRY_GAP_MS) retryOf = Number(c.attempts);
        else { out.alreadyHandled++; continue; }
      }

      const rowSnap = await db.collection('alert_outbox').where('leadId', '==', doc.id).get();
      const rows = [];
      for (const r of rowSnap.docs) {
        const row = r.data() || {};
        if (row.kind !== 'lead-alert' || row.collection !== collection) continue;
        // Carrier verdict for a text nobody has checked yet (callWatch only
        // looks every 2 h, 08–20 ET). GET only; a Twilio error never blocks.
        if (row.smsSid && !row.smsDelivery && typeof deps.twilio === 'function') {
          try {
            const m = await deps.twilio(row.smsSid);
            const v = m && W.deliveryBySid([m])[row.smsSid];
            if (v) {
              row.smsDelivery = v;
              out.stamped++;
              if (live) await r.ref.update({ smsDelivery: v, smsDeliveryAtMs: nowMs });
            }
          } catch (e) { logger.warn('[leadAlertWatchdog] twilio status skipped', { err: e && e.message }); }
        }
        rows.push(row);
      }

      if (reached(rows)) {
        out.reached++;
        // The retry's own outbox row confirmed it: close the claim honestly.
        if (retryOf && live) await claimRef.update({ resendReached: true }).catch(() => {});
        continue;
      }
      out.missed++;
      // Ids and counts only in logs — never the homeowner's details.
      logger.warn('[leadAlertWatchdog] lead not confirmed reached', { collection, leadId: doc.id, alertRows: rows.length });
      if (!live) continue;
      if (out.resent >= MAX_RESENDS_PER_RUN) { out.capped++; continue; }

      try {
        if (retryOf) {
          await claimRef.update({ attempts: retryOf + 1, lastAttemptAtMs: nowMs });
        } else {
          await claimRef.create({
            kind: 'lead-alert-watchdog',
            collection,
            leadId: doc.id,
            companyId: data.companyId || null,
            reason: rows.length ? 'not-delivered' : 'no-alert-recorded',
            // No verdict yet = false: if this run dies mid-send the next one may
            // retry (bounded) instead of the lead being lost.
            resendReached: false,
            attempts: 1,
            lastAttemptAtMs: nowMs,
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      } catch (e) {
        // Already claimed (an overlapping run) — or alert_outbox is unwritable,
        // in which case re-sending would repeat every run. Either way, stop.
        out.alreadyHandled++;
        continue;
      }
      out.resent++;
      // Keep the trigger's own notice (a Cal.com booking with no phone) after ours.
      const own = plan.opts && plan.opts.notice;
      const notice = own
        ? Object.assign({}, NOTICE, { email: NOTICE.email + ' ' + own.email, mailto: own.mailto || '', subject: NOTICE.subject + ' · ' + own.subject })
        : NOTICE;
      let outcomes = {}, threw = '';
      try {
        outcomes = await deps.alert(plan.collection, plan.data, doc.id, Object.assign({}, plan.opts, {
          ack: false, skipSms: true, watchdog: true, notice,
        })) || {};
      } catch (e) {
        // One lead's send failing must not abort the leads behind it; it is
        // unresolved (the run fails its heartbeat) and retried within the bound.
        threw = String((e && e.message) || e).slice(0, 160);
        logger.warn('[leadAlertWatchdog] re-send threw', { collection, leadId: doc.id, err: threw });
      }
      const ok = !threw && (outcomes.email === 'sent' || outcomes.push === 'sent');
      if (ok) out.resendReached++; else out.unresolved++;
      await claimRef.update({ resendEmail: String(outcomes.email || ''), resendPush: String(outcomes.push || ''), resendReached: ok, resendError: threw, lastAttemptAtMs: nowMs })
        .catch((e) => logger.warn('[leadAlertWatchdog] claim update skipped', { err: e && e.message }));
    }
  }
  return out;
}

/** Bell entry + push (+ one capped text for alert/critical) to the owner; internal, never a customer. Shared with cron-deadman.js. */
const { notifyOwner } = require('./owner-notify');

exports.leadAlertWatchdog = onSchedule(
  { schedule: 'every 10 minutes', timeZone: 'America/New_York', timeoutSeconds: 120, memory: '256MiB', maxInstances: 1, secrets: LA.SECRETS },
  async () => {
    const db = getFirestore();
    const nowMs = Date.now();
    // The watcher of the watcher (pipeline-deadman.js, 2026-10-12): this job
    // runs every 10 min around the clock, so it is the independent check that
    // callWatch and the copy/transcribe jobs have not stopped. Own try: it
    // can never stop the lead re-sends below.
    let dm = null;
    try {
      dm = await require('./pipeline-deadman').run({ db, nowMs, live: !watchdogDisabled(), env: process.env, canary: require('./pipeline-canary').run, notify: (title, body, meta) => notifyOwner(db, Object.assign({ title, body }, meta)) });
      if (dm.problems.length) logger.warn('[pipelineDeadMan]', dm);
    } catch (e) { logger.warn('[pipelineDeadMan] check skipped', { err: e && e.message }); }
    const r = await runWatchdog({
      db, nowMs, live: !watchdogDisabled(),
      alert: LA.alertJoe, twilio: twilioMessage,
    });
    logger.info('[leadAlertWatchdog]', r);
    if (dm && dm.problems.length) {
      // Fail the run so the heartbeat pings /fail and Healthchecks.io emails
      // Jo, a path that works even when push and Firestore alerts are what broke.
      // A report, not this job failing: the cron ledger records ok, so
      // cronDeadman does not alert again (unless a lead also reached nobody).
      if (!(r.unresolved > 0)) mainWorkRan();
      throw new Error('pipelineDeadMan: ' + dm.problems.join(', ') + (r.unresolved > 0 ? '; ' + r.unresolved + ' lead(s) reached nobody after a re-send' : ''));
    }
    if (r.unresolved > 0) {
      // A lead reached nobody even on the re-send: fail the run so the
      // heartbeat pings /fail (a watchdog that can't reach Joe must not look healthy).
      throw new Error('leadAlertWatchdog: ' + r.unresolved + ' lead(s) reached nobody after a re-send');
    }
  }
);

exports._internal = { runWatchdog, reached, isNbdLead, claimId, twilioMessage, COLLECTIONS, GRACE_MS, LOOKBACK_MS, MAX_RESENDS_PER_RUN, MAX_ATTEMPTS, RETRY_GAP_MS, NOTICE };
