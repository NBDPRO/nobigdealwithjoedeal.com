/**
 * NBD — "Email My Estimate" sender  (estimator funnel)
 * ═══════════════════════════════════════════════════════════════
 *
 * The /estimate instant-estimator's "Email My Estimate" button submits a
 * public lead with type === 'email_estimate_request' plus the homeowner's
 * email and a preformatted plain-text estimateSummary. submitPublicLead
 * writes it into estimate_leads — and, until now, nothing ever sent the
 * email. This trigger closes that loop.
 *
 * Functions:
 *   - estimateEmail (onDocumentCreated estimate_leads/{id}) — emails the
 *     homeowner their estimate summary + free-inspection CTA via Resend
 *
 * Design notes:
 *   - Additive. Does NOT touch submitPublicLead / lead-alert / lead-bridge.
 *     The lead is captured + the office notified by the normal path
 *     regardless; this only adds the homeowner's emailed copy.
 *   - No new public endpoint. It can only fire on a lead the gated,
 *     rate-limited capture already created, and only emails the address on
 *     that lead. 2026-11-17 (repo sweep M3): that was NOT enough — the email
 *     carried the visitor-written estimateSummary under Joe's signature to any
 *     address. It now carries only text built by estimate-email-logic.js from
 *     a validated structured estimate, needs a Turnstile check that really
 *     passed, and is limited to 3 requests per IP per day at the gateway.
 *   - NBD-only: a lead tagged with a non-NBD tenant companyId is skipped —
 *     this email is signed by Joe and books Joe's calendar.
 *   - Idempotent: Firestore triggers are at-least-once. We transactionally
 *     claim the doc (set estimateEmailedAt) before sending, so a redelivered
 *     event is a no-op rather than a duplicate email.
 *   - Reuses the existing Resend provider + secrets (RESEND_API_KEY, EMAIL_FROM).
 *
 * Safety:
 *   LIVE by default since 2026-07-18 (Jo authorized go-live once the #987
 *   global daily cap landed). ESTIMATE_EMAIL_ENABLED=false forces DRY-RUN —
 *   logs the would-be send without sending (and without claiming the doc).
 *   NOTE the env var is deploy-volatile: firebase deploy rebuilds the service
 *   env, so a gcloud `--update-env-vars=ESTIMATE_EMAIL_ENABLED=false` is only
 *   an EMERGENCY stop that lasts until the next push to main (~same day).
 *   The durable kill-switch is reverting this default in code. (functions/.env
 *   is emulator-only and never deploys — the old "enable via gcloud" note
 *   documented a flag that silently un-set itself on every deploy.)
 */

const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { FieldValue } = require('firebase-admin/firestore');
const { Resend } = require('resend');
const { resendRejected, resendErrorMessage } = require('./resend-guard');
const { envCap } = require('./env-number');
const MessagingControls = require('./messaging-controls');
const EmailLogic = require('./estimate-email-logic');

// ───────────────────────────────────────────────────────────────
// Config
// ───────────────────────────────────────────────────────────────

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');

const REPLY_TO = 'info@nobigdealwithjoedeal.com';
const BOOKING_URL = 'https://cal.com/nobigdeal/roof-inspection';
const PHONE_DISPLAY = '(859) 420-7382';

// Tenant-zero (NBD) owner uid — solo convention: companyId == owner uid.
// Matches lead-bridge.js. NBD's own forms pass no companyId at all; a lead
// tagged with any OTHER tenant's companyId must not get Joe's email.
const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

// ───────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// The opening line: the estimate "just like you asked", or (an old cached
// page sent no structured estimate, so the block has no numbers) a plain
// thank-you.
function introLine(generic) {
  return generic
    ? 'Joe here. Thanks for running the numbers on my site:'
    : "Joe here. Thanks for running the numbers on my site — here's your estimate, just like you asked:";
}

function buildEstimateEmailHtml({ firstName, estimateSummary, generic }) {
  const greeting = firstName ? `Hey ${escapeHtml(firstName)},` : 'Hey,';
  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><title>Your roof estimate from No Big Deal</title></head>
<body style="margin:0;padding:0;font-family:'Segoe UI',Arial,sans-serif;background:#f5f3ef;color:#1a1a1a;line-height:1.6;">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px;">
    <div style="background:#12223d;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0;text-align:center;">
      <div style="font-size:18px;font-weight:800;letter-spacing:.06em;">NO BIG DEAL</div>
      <div style="font-size:11px;color:rgba(255,255,255,.7);letter-spacing:.08em;text-transform:uppercase;margin-top:4px;">Home Solutions</div>
    </div>
    <div style="background:#fff;padding:32px 28px;border-radius:0 0 10px 10px;border:1px solid #e8e5e0;border-top:none;">
      <p style="font-size:16px;margin:0 0 16px;">${greeting}</p>
      <p style="font-size:16px;margin:0 0 16px;">${escapeHtml(introLine(generic))}</p>
      <div style="background:#f5f3ef;border-left:4px solid #12223d;border-radius:6px;padding:16px 18px;margin:18px 0;font-family:'Courier New',Courier,monospace;font-size:14px;white-space:pre-line;">${escapeHtml(estimateSummary)}</div>
      <p style="font-size:16px;margin:0 0 16px;">The next step is simple, and it's free: I'll come out, walk the roof myself, and confirm exactly what you need (and what you don't).</p>
      <div style="text-align:center;margin:28px 0;">
        <a href="${BOOKING_URL}" style="display:inline-block;background:#bd5728;color:#fff;padding:14px 28px;border-radius:8px;font-weight:800;font-size:15px;text-decoration:none;letter-spacing:.02em;">Book my Free Roof Check →</a>
      </div>
      <p style="font-size:15px;margin:0 0 16px;">Or if it's easier, just call or text me directly — I answer my own phone:</p>
      <p style="font-size:15px;margin:0 0 16px;"><strong>📞 ${PHONE_DISPLAY}</strong></p>
      <p style="font-size:13px;color:#6b7280;margin:0 0 16px;">This is a ballpark — final pricing is confirmed after Joe walks the roof.</p>
      <p style="font-size:15px;margin:0 0 8px;">Either way, no big deal.</p>
      <p style="font-size:15px;margin:0;">Joe Deal, Owner<br>No Big Deal Home Solutions</p>
    </div>
    <div style="text-align:center;font-size:12px;color:#6b7280;padding:20px 16px;">
      <p style="margin:0 0 6px;">No Big Deal Home Solutions · Greater Cincinnati, OH</p>
      <p style="margin:0;">Fully insured · GAF Certified · Owner-operated by Joe Deal</p>
    </div>
  </div>
</body>
</html>`;
}

function buildEstimateEmailText({ firstName, estimateSummary, generic }) {
  const greeting = firstName ? `Hey ${firstName},` : 'Hey,';
  return [
    greeting,
    '',
    introLine(generic),
    '',
    estimateSummary,
    '',
    "The next step is simple, and it's free: I'll come out, walk the roof myself, and confirm exactly what you need (and what you don't).",
    '',
    'Book your Free Roof Check here:',
    BOOKING_URL,
    '',
    "Or if it's easier, just call or text me directly — I answer my own phone:",
    '',
    PHONE_DISPLAY,
    '',
    'This is a ballpark — final pricing is confirmed after Joe walks the roof.',
    '',
    'Either way, no big deal.',
    '',
    'Joe Deal, Owner',
    'No Big Deal Home Solutions',
    '',
    '---',
    'No Big Deal Home Solutions · Greater Cincinnati, OH',
    'Fully insured · GAF Certified · Owner-operated by Joe Deal',
  ].join('\n');
}

// ───────────────────────────────────────────────────────────────
// estimateEmail — onCreate trigger on estimate_leads
// ───────────────────────────────────────────────────────────────
//
// Fires once per estimate lead. Only acts when:
//   - type === 'email_estimate_request' (homeowner explicitly asked)
//   - the lead is NBD's (no companyId, or NBD's own tenant id)
//   - the lead carries a plausible email + non-empty estimateSummary
//
// LIVE by default; ESTIMATE_EMAIL_ENABLED=false forces DRY-RUN mode —
// logs the would-be send but does not send.

exports.estimateEmail = onDocumentCreated(
  {
    region: 'us-central1',
    document: 'estimate_leads/{id}',
    secrets: [RESEND_API_KEY, EMAIL_FROM],
    maxInstances: 10,
    memory: '256MiB',
    timeoutSeconds: 30,
  },
  async (event) => {
    const enabled = process.env.ESTIMATE_EMAIL_ENABLED !== 'false';
    const snap = event.data;
    if (!snap) return;
    const data = snap.data() || {};
    const leadId = event.params && event.params.id;

    // Who gets it and what it says (repo sweep 2026-11-17, M3,
    // estimate-email-logic.js): only an explicit "Email My Estimate" request,
    // NBD's own, a plausible address, a Turnstile check that really passed
    // (turnstileVerified, set by the gateway only) and not over the per-IP
    // limit. The text is built from the structured estimate and NBD's own
    // template; nothing the visitor wrote is emailed but a one-word name.
    const decision = EmailLogic.decideEstimateEmail(data, NBD_OWNER_UID);
    if (decision.action !== 'send') {
      logger.info('estimate_email_skipped', { leadId, reason: decision.reason });
      // Unverified / over the IP limit: a visible marker, nothing claimed, so
      // a manual resend can still pick it up.
      if (decision.status) await snap.ref.update({ estimateEmailStatus: decision.status }).catch(() => {});
      return;
    }
    const estimateSummary = decision.summary;
    const firstName = decision.firstName;
    const generic = decision.generic;

    if (!enabled) {
      // Log only the non-PII leadId — never the homeowner email/firstName.
      // (SEC-PII, backend security audit 2026-06-24.)
      logger.info('estimate_email_dry_run', { leadId });
      return;
    }

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      logger.error('estimate_email_missing_api_key', { leadId });
      return;
    }

    // The owner's pause is checked BEFORE the claim, and leaves a visible marker (the trigger is one-shot,
    // so a paused request is not retried: the marker tells whoever looks that this one needs a manual send).
    {
      const sw = await MessagingControls.channelStatus(getFirestore(), 'email');
      if (!sw.allowed) {
        logger.warn('estimate_email_held_messaging_paused', { leadId, reason: sw.reason });
        await snap.ref.update({ estimateEmailStatus: 'held_paused', estimateEmailHeldReason: sw.reason }).catch(() => {});
        return;
      }
      // Canary: a redirect to the owner must not CONSUME the customer's one-shot claim - nothing is claimed,
      // stamped or sent (the owner's canary test of the CRM email/text paths is the preview).
      if (sw.canary) {
        logger.info('estimate_email_canary_not_claimed', { leadId });
        return;
      }
    }

    // Idempotency: at-least-once delivery means this can fire more than once.
    // Transactionally claim the doc before sending so a redelivery is a no-op.
    let claimed = false;
    try {
      claimed = await getFirestore().runTransaction(async (tx) => {
        const fresh = await tx.get(snap.ref);
        if (!fresh.exists) return false;
        if (fresh.get('estimateEmailedAt')) return false; // already handled
        tx.update(snap.ref, { estimateEmailedAt: FieldValue.serverTimestamp() });
        return true;
      });
    } catch (err) {
      logger.error('estimate_email_claim_failed', { leadId, error: err && err.message });
      return;
    }
    if (!claimed) {
      logger.info('estimate_email_already_sent', { leadId });
      return;
    }

    // Per-recipient daily cap. The public estimate funnel lets anyone create an
    // estimate_leads doc with ANY email, so without a cap it could be used to
    // repeatedly send Joe-branded mail to a victim (phishing laundering via a
    // trusted domain). The per-doc idempotency above stops re-sends of the SAME
    // request; this bounds DISTINCT requests to one address (3/day). Fails OPEN
    // on a throttle error so a transient blip never drops a legitimate estimate.
    // Both caps are SPENT only after the kill switch / canary guard below has said this send is real, so a
    // pause or canary release never burns a recipient's allowance (a released send must stay retryable).
    const spendCaps = async () => {
    const emailKey = String(data.email).toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 200);
    try {
      const db2 = getFirestore();
      const allowed = await db2.runTransaction(async (tx) => {
        const ref = db2.doc('estimate_email_throttle/' + emailKey);
        const cur = await tx.get(ref);
        const now = Date.now();
        const DAY = 86400000, CAP = 3;
        let count = 0, windowStartMs = now;
        if (cur.exists) {
          const d = cur.data() || {};
          windowStartMs = Number(d.windowStartMs) || now;
          if (now - windowStartMs < DAY) count = Number(d.count) || 0;
          else windowStartMs = now;
        }
        if (count >= CAP) return false;
        tx.set(ref, { count: count + 1, windowStartMs, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return true;
      });
      if (!allowed) {
        logger.warn('estimate_email_recipient_throttled', { leadId });
        return false;
      }
    } catch (e) {
      logger.warn('estimate_email_throttle_failed', { leadId, err: e && e.message });
    }

    // Global daily send cap (backstop). The per-recipient cap above only bounds
    // repeated sends to ONE address — but the public estimate funnel lets a caller
    // rotate through DISTINCT victim addresses (each of which sails past the
    // per-recipient cap) to fan Joe-branded, domain-authenticated mail out to
    // thousands of third parties: a domain-reputation / phishing-laundering
    // amplifier. This caps the WHOLE trigger at a fixed volume/day no matter how
    // many distinct addresses are targeted, so turning ESTIMATE_EMAIL_ENABLED on
    // can never turn the funnel into an open relay. Default 100/day; override with
    // the ESTIMATE_EMAIL_GLOBAL_CAP env var (same gcloud update-env-vars path as
    // the enable flag). Fails OPEN on a throttle-store error, same as the
    // per-recipient cap — a transient blip must never drop a legitimate estimate.
    //
    // The sentinel doc id is 'GLOBAL_DAILY', NOT '__global__': Firestore reserves
    // ids matching /__.*__/ and rejects them (INVALID_ARGUMENT "reserved"), which
    // — because we fail open — would silently disable this cap entirely. Uppercase
    // also guarantees it can't collide with a per-recipient key, which the emailKey
    // sanitizer above always lowercases to [a-z0-9_].
    try {
      const dbG = getFirestore();
      const allowed = await dbG.runTransaction(async (tx) => {
        const ref = dbG.doc('estimate_email_throttle/GLOBAL_DAILY');
        const cur = await tx.get(ref);
        const now = Date.now();
        const DAY = 86400000;
        const CAP = envCap(process.env.ESTIMATE_EMAIL_GLOBAL_CAP, 100);
        let count = 0, windowStartMs = now;
        if (cur.exists) {
          const d = cur.data() || {};
          windowStartMs = Number(d.windowStartMs) || now;
          if (now - windowStartMs < DAY) count = Number(d.count) || 0;
          else windowStartMs = now;
        }
        if (count >= CAP) return false;
        tx.set(ref, { count: count + 1, windowStartMs, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return true;
      });
      if (!allowed) {
        logger.warn('estimate_email_global_throttled', { leadId });
        return false;
      }
    } catch (e) {
      logger.warn('estimate_email_global_throttle_failed', { leadId, err: e && e.message });
    }
      return true;
    };

    const resend = new Resend(apiKey);
    let fromAddress = 'Joe Deal <jd@nobigdealwithjoedeal.com>';
    if (process.env.EMAIL_FROM) fromAddress = process.env.EMAIL_FROM;

    try {
      // Email category: TRANSACTIONAL — the homeowner pressed "Email My Estimate"; this is the estimate they asked for. Not gated by the unsubscribe register (email-suppression.js SEND_PATHS).
      // The owner's kill switch / canary (2026-10-19, fail closed). A paused
      // send is DROPPED, not queued: the trigger is one-shot and already claimed.
      const gated = await MessagingControls.guardEmail(getFirestore(), {
        from: fromAddress,
        to: data.email,
        replyTo: REPLY_TO,
        subject: 'Your Roof Estimate — No Big Deal Home Solutions',
        html: buildEstimateEmailHtml({ firstName, estimateSummary, generic }),
        text: buildEstimateEmailText({ firstName, estimateSummary, generic }),
        headers: {
          'X-NBD-Campaign': 'estimate-email-v1',
        },
      });
      if (!gated.send) {
        logger.warn('estimate_email_held_messaging_paused', { leadId, reason: gated.reason });
        // Release the claim: nothing went out, so the doc must not look emailed.
        await snap.ref.update({ estimateEmailStatus: 'held_paused', estimateEmailedAt: FieldValue.delete() }).catch(() => {});
        return;
      }
      if (gated.canary) {
        // Canary flipped on after the pre-check: nothing goes to the customer. Release the claim.
        await snap.ref.update({ estimateEmailStatus: 'canary_redirected', estimateEmailedAt: FieldValue.delete() }).catch(() => {});
        logger.info('estimate_email_canary_redirected', { leadId });
        return;
      }
      if (!(await spendCaps())) {
        // Throttled: nothing went out, so the doc must not look emailed (the claim
        // stamped estimateEmailedAt). The marker tells whoever looks (2026-11-14).
        await snap.ref.update({ estimateEmailStatus: 'throttled', estimateEmailedAt: FieldValue.delete() }).catch(() => {});
        return;
      }
      const response = await resend.emails.send(gated.msg);
      // Resend resolves { data: null, error } on an API-level rejection
      // instead of throwing — without this check estimateEmailStatus gets
      // stamped 'sent' on a customer estimate that never left Resend.
      if (resendRejected(response)) {
        throw new Error(resendErrorMessage(response));
      }

      await snap.ref.update({ estimateEmailStatus: 'sent' });
      logger.info('estimate_email_sent', { leadId });
    } catch (err) {
      // Don't rethrow — the lead is already captured + the office notified by
      // the normal pipeline. We logged the failure; we don't trigger a retry
      // storm (and we've already claimed, so no duplicate attempt).
      logger.error('estimate_email_send_failed', { leadId, error: err && err.message });
      await snap.ref.update({
        estimateEmailStatus: 'failed',
        estimateEmailError: (err && err.message) || 'unknown',
      });
    }
  }
);

// Real-fn-call test hook (house convention, see photo-vision.js): the
// homeowner email builders, for tests/crm-homeowner-claims-honesty-2026-10-07.test.js.
exports._test = { buildEstimateEmailHtml, buildEstimateEmailText };
