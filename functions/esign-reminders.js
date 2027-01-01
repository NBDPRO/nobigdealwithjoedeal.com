/**
 * functions/esign-reminders.js — signing reminders and link expiry.
 *
 * BoldSign (retired 2026-10-04) was configured to remind a signer every 2
 * days, 3 times, and to flag an expired envelope. Our envelopes had neither:
 * a homeowner who missed the email was never nudged, and a link that ran out
 * at 14 days left the envelope reading "Sent" forever.
 *
 * Once a day:
 *   1. EXPIRY — an envelope whose current link has expired (linkExpiresAt in
 *      the past) and is still sent/viewed becomes 'expired'; the estimate
 *      mirrors it and the rep gets a bell to resend.
 *   2. REMINDERS — an envelope with remindNextAt in the past gets the same
 *      link re-emailed to the signer whose turn it is (subject "Reminder:"),
 *      up to ESL.REMINDER_MAX times, ESL.REMINDER_EVERY_MS apart. Only
 *      envelopes SENT AFTER this shipped carry remindNextAt, and the rep can
 *      send with reminders:false — nothing older starts getting mail.
 *
 * Both queries are single-field range queries on numeric fields, which
 * Firestore serves from its automatic single-field indexes (the emulator
 * never enforces composite indexes, so a two-field query here would pass
 * locally and FAILED_PRECONDITION in production).
 *
 * Gate: ESIGN_REMINDERS_DISABLED=true turns the sweep off (cron-gates.js).
 *
 * Customer send window (send-window.js, 2026-11-22): a reminder is an
 * automated customer email, so it goes only 8:00-20:00 in the signer's time
 * (the lead's address, else the company zone, else Eastern). Outside it no
 * reminder slot is used: remindNextAt moves to the window's opening, so the
 * envelope leaves the 200-row due page until then and a later run sends it. The sweep runs hourly so a signer in any zone reaches their
 * window the same day (it used to run once at 10:00 ET, which is 7am Pacific).
 */
'use strict';

const { onSchedule } = require('./integrations/heartbeat'); // heartbeat-wrapped drop-in for firebase-functions/v2/scheduler
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const ESL = require('./esign-logic');
const IO = require('./esign-io');
const SendWindow = require('./send-window');

const OPEN = ['sent', 'viewed'];

/** The live token for the signer whose turn it is ({ token, expiresAt in ms }), or null. */
async function liveTokenFor(db, envelopeId, signerId, now) {
  const snap = await db.collection('esign_tokens')
    .where('envelopeId', '==', envelopeId).where('status', '==', 'pending').get();
  let found = null;
  snap.forEach((d) => {
    const t = d.data() || {};
    const exp = t.expiresAt && t.expiresAt.toMillis ? t.expiresAt.toMillis() : 0;
    const sid = t.signerId || ESL.DEFAULT_SIGNER_ID;
    if (!found && exp > now && sid === signerId) found = { token: d.id, expiresAt: exp };
  });
  return found;
}

/** The signer's location (the envelope's lead) and the company zone, read once per run.
 *  The company is the envelope's companyId, else its ownerUid (a solo owner's
 *  envelope carries companyId null), else the lead's. */
function windowReader(db) {
  const cache = new Map();
  const once = (p) => {
    if (!cache.has(p)) cache.set(p, (async () => { const s = await db.doc(p).get(); return s && s.exists ? (s.data() || {}) : null; })().catch(() => null));
    return cache.get(p);
  };
  return async (env) => {
    const lead = env.leadId ? await once('leads/' + env.leadId) : null;
    const companyId = env.companyId || env.ownerUid || (lead && (lead.companyId || lead.userId));
    const key = 'zone/' + companyId;
    if (companyId && !cache.has(key)) cache.set(key, SendWindow.readCompanyZone(db, companyId));
    const profile = companyId ? await cache.get(key) : null;
    return { lead: lead || {}, profile };
  };
}

/** The sweep itself, exported for tests (esign-reminders is not Object.assign'd into index). */
async function runSweep(db, now) {
  const out = { expired: 0, reminded: 0, cleared: 0, deferred: 0 };
  const whereIs = windowReader(db);

  const exp = await db.collection('esign_envelopes').where('linkExpiresAt', '<=', now).limit(200).get();
  for (const d of exp.docs) {
    const env = d.data() || {};
    if (!OPEN.includes(env.status)) {
      await d.ref.set({ linkExpiresAt: FieldValue.delete() }, { merge: true }).catch(() => {});
      continue;
    }
    await d.ref.set({
      status: 'expired',
      expiredAt: FieldValue.serverTimestamp(),
      linkExpiresAt: FieldValue.delete(),
      remindNextAt: FieldValue.delete(),
      audit: FieldValue.arrayUnion({ event: 'expired', at: now }),
    }, { merge: true });
    await IO.syncEstimate(db, d.id, env, 'expired');
    await IO.notifyRep(db, env, {
      type: 'esign_expired', title: 'Signing link expired',
      message: `The signing link for ${env.title || 'a document'} expired before it was signed. Open the customer to send a new one.`,
      priority: 'normal',
    });
    out.expired++;
  }

  const due = await db.collection('esign_envelopes').where('remindNextAt', '<=', now).limit(200).get();
  for (const d of due.docs) {
    const env = d.data() || {};
    const rem = env.reminders || {};
    const count = Number(rem.count) || 0;
    const signer = ESL.nextPendingSigner(env);
    if (!OPEN.includes(env.status) || rem.enabled !== true || count >= ESL.REMINDER_MAX || !signer || !signer.email) {
      await d.ref.set({ remindNextAt: FieldValue.delete() }, { merge: true }).catch(() => {});
      out.cleared++;
      continue;
    }
    const live = await liveTokenFor(db, d.id, signer.id, now);
    if (!live) {
      await d.ref.set({ remindNextAt: FieldValue.delete() }, { merge: true }).catch(() => {});
      out.cleared++;
      continue;
    }
    // The estimate changed since the contract went out: the link can't be signed any more (signed-work.js), so nobody is reminded to.
    if ((env.pricedSnapshot || env.madeAddr) && typeof env.estimateId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(env.estimateId)) {
      const es = await db.doc(`estimates/${env.estimateId}`).get().catch(() => null);
      const ls = env.madeAddr && env.leadId ? await db.doc(`leads/${env.leadId}`).get().catch(() => null) : null;
      if (es && es.exists && require('./signed-work').paperMoved({ priced: env.pricedSnapshot, addr: env.madeAddr }, es.data(), ls && ls.exists ? ls.data() : null)) {
        await d.ref.set({ remindNextAt: FieldValue.delete() }, { merge: true }).catch(() => {});
        await IO.notifyRep(db, env, {
          type: 'esign_reminders_stopped', title: 'Contract is out of date',
          message: `The estimate or the address changed after ${env.title || 'a contract'} was sent, so it can’t be signed and reminders have stopped. Send a new one.`,
          priority: 'high',
        });
        out.cleared++;
        continue;
      }
    }
    // Outside the signer's send window: no slot used; due again when it opens.
    const at = await whereIs(env);
    const win = SendWindow.check(now, at.lead, at.profile);
    if (!win.ok) {
      await d.ref.set({ remindNextAt: win.nextOpenMs != null ? win.nextOpenMs : now + 3_600_000 }, { merge: true }).catch(() => {});
      out.deferred++;
      continue;
    }
    // A reminder re-sends the link minted at send time, so it names the day THAT link ends.
    const mail = await IO.emailLink(env, signer, IO.SIGN_URL_BASE + live.token, { reminder: true, endsAtMs: live.expiresAt });
    // A reminder that did not actually go out (paused, bad address, provider error) must NOT use up a
    // reminder slot: keep the count, try again tomorrow, and give up after a few misses.
    if (!mail.emailed && !mail.stubbed) {
      const failed = (Number(rem.failedCount) || 0) + 1;
      await d.ref.set({
        reminders: { enabled: true, count, lastAt: rem.lastAt || null, failedCount: failed },
        remindNextAt: failed < 5 ? now + ESL.REMINDER_EVERY_MS : FieldValue.delete(),
        audit: FieldValue.arrayUnion({ event: 'reminder_not_sent', at: now, signerId: signer.id, error: String(mail.error || 'not sent').slice(0, 120), failed }),
      }, { merge: true });
      out.notSent = (out.notSent || 0) + 1;
      if (failed >= 5) {
        // Giving up is something the rep must hear about, not an audit row nobody reads.
        await IO.notifyRep(db, env, {
          type: 'esign_reminders_stopped',
          title: 'E-sign reminders stopped',
          message: `Reminders for ${env.title || 'a document'} could not be sent after 5 tries (messaging paused or the address failed). Send the signing link yourself.`,
          priority: 'high',
        });
      }
      continue;
    }
    const n = count + 1;
    await d.ref.set({
      reminders: { enabled: true, count: n, lastAt: now },
      remindNextAt: n < ESL.REMINDER_MAX ? now + ESL.REMINDER_EVERY_MS : FieldValue.delete(),
      audit: FieldValue.arrayUnion({ event: 'reminded', at: now, signerId: signer.id, emailed: !!mail.emailed, n }),
    }, { merge: true });
    out.reminded++;
  }
  return out;
}

exports.esignReminderSweep = onSchedule(
  {
    // Hourly; the customer send window (8:00-20:00 in the signer's time) picks the hour.
    schedule: '0 * * * *',
    timeZone: 'America/New_York',
    maxInstances: 1,
    timeoutSeconds: 300,
    memory: '256MiB',
    retry: false,
    secrets: [IO.RESEND_API_KEY, IO.EMAIL_FROM],
  },
  async () => {
    if (process.env.ESIGN_REMINDERS_DISABLED === 'true') {
      logger.info('[esignReminderSweep] ESIGN_REMINDERS_DISABLED=true — skipped');
      return;
    }
    const r = await runSweep(getFirestore(), Date.now());
    logger.info('[esignReminderSweep] done', r);
  }
);

exports._runSweep = runSweep;
