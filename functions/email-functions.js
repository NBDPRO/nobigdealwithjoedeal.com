/**
 * NBD Pro — Email Cloud Functions
 * ═══════════════════════════════════════════════════════════════
 *
 * Email sending via Resend provider
 * Functions:
 *   - sendEmail (HTTP)
 *   - sendEstimateEmail (HTTP)
 *   - sendDripEmail (callable)
 */

const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue } = require('firebase-admin/firestore');
const { Resend } = require('resend');
const { enforceRateLimit, httpRateLimit } = require('./rate-limit');
const { resendRejected, resendErrorMessage } = require('./resend-guard');
const Suppression = require('./email-suppression');
const SendGuard = require('./email-send-guard');
const RepEmail = require('./rep-email-html');
const MessagingControls = require('./messaging-controls'); // the ONE customer kill switch + canary (2026-10-19)

// Secrets
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');
const { secretOr } = require('./integrations/_shared');

// CORS origins
const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];

// ═══════════════════════════════════════════════════════════════
// EMAIL TEMPLATES — Branded HTML emails
// ═══════════════════════════════════════════════════════════════

const TEMPLATE_STYLES = `
  body {
    font-family: 'Barlow', 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
    line-height: 1.6;
    color: #333;
    background-color: #f5f5f5;
  }
  .container {
    max-width: 600px;
    margin: 0 auto;
    background-color: #ffffff;
    border-radius: 8px;
    overflow: hidden;
    box-shadow: 0 2px 8px rgba(0,0,0,0.1);
  }
  .header {
    background: linear-gradient(135deg, #BD5728 0%, #a14a22 100%);
    color: white;
    padding: 30px 20px;
    text-align: center;
  }
  .header h1 {
    margin: 0;
    font-size: 28px;
    font-weight: 600;
  }
  .content {
    padding: 30px 20px;
    color: #333;
  }
  .content h2 {
    color: #1a3057;
    margin-top: 0;
    margin-bottom: 15px;
    font-size: 20px;
  }
  .footer {
    background-color: #1a3057;
    color: white;
    padding: 20px;
    text-align: center;
    font-size: 12px;
  }
  .footer a {
    color: #BD5728;
    text-decoration: none;
  }
  .cta-button {
    display: inline-block;
    background-color: #BD5728;
    color: white;
    padding: 12px 30px;
    border-radius: 6px;
    text-decoration: none;
    font-weight: 600;
    margin: 20px 0;
  }
  .cta-button:hover {
    background-color: #a14a22;
  }
`;

const BRANDED_EMAIL_TEMPLATE = (subject, content) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>${TEMPLATE_STYLES}</style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>No Big Deal Home Solutions</h1>
    </div>
    <div class="content">
      ${content}
    </div>
    <div class="footer">
      <p>No Big Deal Home Solutions | (859) 420-7382 | info@nobigdealwithjoedeal.com</p>
      <p><a href="https://nobigdealwithjoedeal.com">Visit our website</a></p>
    </div>
  </div>
</body>
</html>
`;

const DRY_TEMPLATES = {
  welcome: {
    subject: 'Welcome to No Big Deal Pro!',
    html: BRANDED_EMAIL_TEMPLATE(
      'Welcome',
      `<h2>Welcome to NBD Pro!</h2>
       <p>Hi {firstName},</p>
       <p>You're all set to start managing your roofing pipeline. Here's what you can do:</p>
       <ul>
         <li>Track leads and appointments</li>
         <li>Generate professional estimates</li>
         <li>Log door-to-door activity</li>
         <li>Manage claims and insurance</li>
       </ul>
       <p><a href="https://nobigdealwithjoedeal.com/pro/dashboard" class="cta-button">Go to Dashboard</a></p>
       <p>If you have any questions, reply to this email or call us at (859) 420-7382.</p>`
    )
  },
  inspectionScheduled: {
    subject: 'Inspection Scheduled — {address}',
    html: BRANDED_EMAIL_TEMPLATE(
      'Inspection Scheduled',
      `<h2>Inspection Confirmed</h2>
       <p>Hi {customerName},</p>
       <p>This confirms your inspection appointment:</p>
       <p><strong>Date:</strong> {inspectionDate}<br>
          <strong>Time:</strong> {inspectionTime}<br>
          <strong>Location:</strong> {address}</p>
       <p>I'll conduct a thorough assessment and provide recommendations. The inspection typically takes 30-45 minutes.</p>
       <p>See you then!</p>
       <p>Joe Deal, Owner<br>No Big Deal Home Solutions</p>`
    )
  },
  claimFiled: {
    subject: 'Claim Filed — Next Steps',
    html: BRANDED_EMAIL_TEMPLATE(
      'Claim Filed',
      `<h2>Claim Has Been Filed</h2>
       <p>Hi {customerName},</p>
       <p>Good news — the claim has been filed with {carrier}. Your claim number is: <strong>{claimNumber}</strong></p>
       <p><strong>What happens next:</strong></p>
       <ol>
         <li>{carrier} will assign an adjuster</li>
         <li>The adjuster will schedule an inspection (usually within 7-14 days)</li>
         <li>If you ask me to, I can be at the home that day to point out the damage</li>
       </ol>
       <p>I'll keep you updated on my estimate and any repair work. Don't hesitate to reach out with questions.</p>
       <p>Joe Deal, Owner<br>No Big Deal Home Solutions</p>`
    )
  },
  approved: {
    subject: 'Estimate Approved — Let\'s Move Forward!',
    html: BRANDED_EMAIL_TEMPLATE(
      'Estimate Approved',
      `<h2>Great News!</h2>
       <p>Hi {customerName},</p>
       <p>Your estimate has been approved by {carrier}. Total: <strong>{estimateAmount}</strong></p>
       <p>Next steps:</p>
       <ol>
         <li>Sign the contract</li>
         <li>Schedule installation</li>
         <li>Prepare your property</li>
       </ol>
       <p>Let's get your project completed and get you back to normal!</p>`
    )
  },
  installScheduled: {
    subject: 'Installation Scheduled — {address}',
    html: BRANDED_EMAIL_TEMPLATE(
      'Installation Scheduled',
      `<h2>Your Installation is Scheduled!</h2>
       <p>Hi {customerName},</p>
       <p><strong>Installation Date:</strong> {scheduledDate}<br>
          <strong>Crew Lead:</strong> {crew}<br>
          <strong>Location:</strong> {address}</p>
       <p><strong>What to expect:</strong></p>
       <ul>
         <li>Crew arrives early morning (typically 7-8 AM)</li>
         <li>Work usually takes 1-2 days depending on scope</li>
         <li>We'll keep the area clean and professional throughout</li>
       </ul>
       <p>Please make sure vehicles are moved from the driveway. If you have any concerns, let me know before installation day.</p>`
    )
  },
  followUpGeneric: {
    subject: 'Following Up on Your Project',
    html: BRANDED_EMAIL_TEMPLATE(
      'Follow-Up',
      `<h2>Checking In</h2>
       <p>Hi {customerName},</p>
       <p>I wanted to follow up on the project at {address}.</p>
       <p>Do you have any questions or need any updates? I'm happy to help!</p>
       <p>Feel free to reach out anytime at (859) 420-7382.</p>`
    )
  },
  reviewRequest: {
    subject: 'We\'d Love Your Feedback!',
    html: BRANDED_EMAIL_TEMPLATE(
      'Leave a Review',
      `<h2>Please Share Your Experience</h2>
       <p>Hi {customerName},</p>
       <p>Thank you for choosing No Big Deal Home Solutions for your project at {address}. We'd love to hear about your experience!</p>
       <p><a href="https://google.com/maps/search/No+Big+Deal+Home+Solutions" class="cta-button">Leave a Review</a></p>
       <p>If you mention your town and what we did (like 'roof replacement in Mason'), it helps your neighbors find us.</p>
       <p>Your feedback helps us serve you and others better.</p>`
    )
  },
  referralCode: {
    subject: 'Know someone who needs a roofer?',
    html: BRANDED_EMAIL_TEMPLATE(
      'Refer a Neighbor',
      `<h2>Know Someone Who Needs a Roofer?</h2>
       <p>Hi {customerName},</p>
       <p>We appreciate your business! If a friend or neighbor needs roofing, siding or gutter work, we would be glad to help.</p>
       <p><strong>Your referral code:</strong> <code style="background:#f0f0f0;padding:8px 12px;border-radius:4px;">{referralCode}</code></p>
       <p>Share this code with friends and family so we know you sent them.</p>
       <p>Thank you for recommending us!</p>`
    )
  }
};

// ═══════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════

/**
 * Validate email address format
 */
function isValidEmail(email) {
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email);
}

/**
 * Populate template with variables.
 * Variable VALUES are HTML-escaped before substitution: they are
 * caller-supplied plain-text fields (customerName, address, amount, …),
 * and the drip templates are fixed server-owned HTML. Escaping the values
 * blocks HTML/script injection through a variable while leaving the
 * template markup itself intact.
 */
function escapeTemplateValue(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function populateTemplate(template, variables) {
  let html = template.html;
  Object.keys(variables).forEach(key => {
    const value = escapeTemplateValue(variables[key]);
    html = html.replace(new RegExp(`\\{${key}\\}`, 'g'), value);
  });
  return html;
}

/**
 * Log email to Firestore
 */
async function logEmailToFirestore(db, to, subject, uid, status = 'sent', leadId = null, companyId = null, extra = null) {
  try {
    const ts = FieldValue.serverTimestamp();
    const row = {
      to,
      subject,
      uid,
      // leadId ties the row to a customer thread. The customer-page
      // Communication Log queries where('leadId','==',id) — without it, the
      // row is invisible there. `date` is the field that log orders by (and
      // the {leadId, uid, date} composite index keys on); `sentAt` is kept
      // for existing analytics readers. Both carry the same server timestamp.
      leadId: leadId || null,
      date: ts,
      sentAt: ts,
      status
    };
    // companyId enables team-wide Comm Log for managers (same-tenant read).
    if (companyId) row.companyId = companyId;
    // Audit trail for the unsubscribe gate (2026-10-13): which kind the send
    // was treated as, and — for a claimed kind that was not honoured — what
    // the caller claimed. Draft sends add draftId.
    if (extra && typeof extra === 'object') {
      ['kind', 'category', 'claimedKind', 'draftId'].forEach((k) => {
        if (typeof extra[k] === 'string' && extra[k]) row[k] = extra[k].slice(0, 80);
      });
    }
    await db.collection('email_log').add(row);
  } catch (e) {
    logger.warn('email_log_write_failed', { err: e.message });
  }
}

/**
 * Verify Firebase ID token
 */
async function verifyAuth(req) {
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

  if (!idToken) return null;

  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    if (require('./crew-guard').isCrew(decoded)) return null; // a crew login sends nothing
    // Owner hand-off (2026-10-12): a ghost (claim-less former owner) is signed out here.
    if (await require('./tenant-guard').isGhost(decoded.uid, decoded)) return null;
    return decoded;
  } catch (e) {
    logger.warn('email_auth_verify_failed', { err: e.message });
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════
// CLOUD FUNCTIONS
// ═══════════════════════════════════════════════════════════════

/**
 * sendEmail — HTTP function (POST, authenticated)
 * Sends a generic email via Resend
 */
// The From / Reply-To a tenant's homeowner email goes out with (see
// tenant-ops-logic.js senderFor). A profile read failure falls back to the
// platform sender — an email must never fail over its display name.
async function tenantSenderFor(db, tenantKey, fromEmail) {
  const TenantOps = require('./tenant-ops-logic');
  if (!tenantKey || tenantKey === TenantOps.NBD_OWNER_UID) return TenantOps.senderFor(tenantKey, null, fromEmail);
  try {
    const snap = await db.doc(`companyProfile/${tenantKey}`).get();
    return TenantOps.senderFor(tenantKey, snap.exists ? snap.data() : null, fromEmail);
  } catch (e) {
    logger.warn('sendEmail tenant_sender_lookup_failed', { err: e && e.message });
    return { from: fromEmail, replyTo: null };
  }
}

exports.sendEmail = onRequest(
  {
    // Declared, not defaulted (2026-10-02): the live service had lost its
    // allUsers run.invoker binding, so Cloud Run would 403 every browser POST
    // before this handler ran (a Firebase ID token is not an IAM credential).
    // Auth is enforced below; declaring it makes every deploy re-apply it.
    invoker: 'public',
    cors: CORS_ORIGINS,
    secrets: [RESEND_API_KEY, EMAIL_FROM],
    maxInstances: 20,
    concurrency: 40,
    timeoutSeconds: 30,
    memory: '256MiB'
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    // Verify Firebase auth
    const decoded = await verifyAuth(req);
    if (!decoded) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    // Block read-only / access-code-only accounts from using this generic
    // sender as an email relay: `viewer` is the read-only team role and
    // `member` is the access-code-only login. Neither should emit HTML mail
    // from the verified company domain (phishing/spam reputation risk).
    // Real senders — sales_rep / manager / company_admin / admin / owner —
    // are unaffected. (AUTHZ-2, backend security audit 2026-06-24.)
    const _senderRole = decoded.role || '';
    if (_senderRole === 'viewer' || _senderRole === 'member') {
      res.status(403).json({ error: 'Your account role cannot send email' });
      return;
    }
    // A verified email first (security checklist 2026-10-01). Sign-up is open
    // and provisions a company at once, so an unverified throwaway account
    // could send 200 HTML emails a day from the company domain — a phishing
    // relay. The billable SMS, AI, invite and Stripe paths already require
    // this; this sender did not. 403 + a code the client can explain.
    if (decoded.email_verified !== true) {
      res.status(403).json({ error: 'Verify your email address before sending email from NBD Pro.', code: 'email_unverified' });
      return;
    }

    // Sender peek (J-021 bug 14, 2026-12-14): the CRM's review sheet shows
    // which address a homeowner email goes out from. Read-only, after every
    // check above: it reads the same tenant sender a send would use, sends
    // nothing, writes nothing, and returns.
    if (req.body && req.body.peek === 'sender') {
      const sender = await tenantSenderFor(getFirestore(), decoded.companyId || decoded.uid, secretOr(EMAIL_FROM, 'noreply@nobigdealwithjoedeal.com'));
      res.status(200).json({ ok: true, from: sender.from || null, replyTo: sender.replyTo || null });
      return;
    }

    // `attachments` is no longer read from the caller (security batch
    // 2026-10-03): no CRM call site sends any, and a Resend attachment `path`
    // is a URL Resend fetches on our behalf.
    // A request that names a draft is a DRAFT send: everything it needs comes
    // from the draft (see handleDraftSend). The legacy path below never reads
    // a draft, and a draft send never reads `to` / `kind` from the caller.
    if (req.body && req.body.draftId !== undefined && req.body.draftId !== null) {
      try {
        await handleDraftSend(req, res, decoded, req.body);
      } catch (e) {
        logger.error('sendEmail draft_send_error', { err: e && e.message });
        if (!res.headersSent) res.status(500).json({ error: 'Failed to send email', code: 'draft_send_error' });
      }
      return;
    }

    const { to, subject, body, html, replyTo } = req.body || {};
    const leadId = (req.body && typeof req.body.leadId === 'string' && req.body.leadId) || null;
    const invoiceId = (req.body && typeof req.body.invoiceId === 'string' && req.body.invoiceId) || null;

    // Validate input
    if (!to || typeof to !== 'string' || !isValidEmail(to)) {
      res.status(400).json({ error: 'Invalid recipient email' });
      return;
    }

    if (!subject || typeof subject !== 'string' || subject.trim().length === 0) {
      res.status(400).json({ error: 'Subject cannot be empty' });
      return;
    }

    if (!body && !html) {
      res.status(400).json({ error: 'Body or HTML required' });
      return;
    }

    // ── Recipient binding (security batch 2026-10-03) ──────────────────
    // This used to send to ANY `to` with caller-supplied HTML — an open
    // phishing relay on the company domain for any verified account. The
    // call must now name a record the caller can open (leadId and/or
    // invoiceId — every CRM call site passes them) and `to` must be an email
    // ON that record. A record the caller cannot open is a 403 (final; the
    // client does not hand it off). "Not on the record" / "no record" is a
    // 422: the client falls back to the rep's OWN mail app, which is fine —
    // that is their address, not ours.
    const db = getFirestore();
    let lead = null;
    let invoice = null;
    try {
      if (leadId) {
        const snap = await db.doc(`leads/${leadId}`).get();
        if (snap.exists) lead = snap.data() || null;
        if (lead && !SendGuard.callerCanAccessLead(decoded, lead)) {
          res.status(403).json({ error: 'You cannot email this customer from your account.', code: 'record_forbidden' });
          return;
        }
      }
      if (invoiceId) {
        const snap = await db.doc(`invoices/${invoiceId}`).get();
        if (snap.exists) invoice = snap.data() || null;
        if (invoice && !SendGuard.callerCanAccessInvoice(decoded, invoice)) {
          res.status(403).json({ error: 'You cannot email this customer from your account.', code: 'record_forbidden' });
          return;
        }
      }
    } catch (e) {
      logger.error('sendEmail record_lookup_failed', { err: e && e.message });
      res.status(503).json({ error: 'Could not load the customer record — nothing was sent. Try again in a moment.', code: 'record_unverified' });
      return;
    }
    if (!lead && !invoice) {
      res.status(422).json({ error: 'Email can only be sent to a customer on file.', code: 'record_required' });
      return;
    }
    // One request, one customer: an invoice that belongs to a DIFFERENT lead
    // than the one named would let that invoice's address ride through this
    // lead's flags (do-not-contact) and unsubscribe state. (An invoice with no
    // leadId — legacy — is bound by the recipient check alone.)
    if (lead && invoice && typeof invoice.leadId === 'string' && invoice.leadId && invoice.leadId !== leadId) {
      res.status(422).json({ error: 'That invoice belongs to a different customer.', code: 'record_mismatch' });
      return;
    }
    // A void / cancelled invoice is never sent or chased (J-052): it owes nothing.
    if (invoice && req.body.kind === 'invoice' && /^(void|cancelled)$/i.test(String(invoice.status || ''))) {
      res.status(409).json({ error: 'This invoice is void, so it was not sent.', code: 'invoice_closed' });
      return;
    }
    if (!SendGuard.recipientOnRecord(to, lead, invoice)) {
      res.status(422).json({ error: 'That address is not on this customer\'s record.', code: 'recipient_not_on_record' });
      return;
    }

    // ── Do-not-contact (2026-10-13) ────────────────────────────────────
    // Enforced here, not only in the browser. An invoice-only send reaches
    // the customer's lead through invoice.leadId, and when a request names
    // BOTH a lead and an invoice every lead it resolves to is checked (an
    // address on invoice B must not ride through lead A's clean flag). FAIL
    // CLOSED: a lead we cannot read is "do not send" (503), never "probably
    // fine". An invoice with no leadId at all (legacy) has nothing to resolve.
    try {
      let dnc = SendGuard.leadIsDoNotContact(lead);
      if (!dnc && invoice && typeof invoice.leadId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(invoice.leadId) && invoice.leadId !== leadId) {
        const ls = await db.doc(`leads/${invoice.leadId}`).get();
        dnc = ls.exists && SendGuard.leadIsDoNotContact(ls.data() || null);
      }
      if (dnc) {
        res.status(403).json({ error: 'This customer is on your do-not-contact list. Nothing was sent.', code: 'do_not_contact' });
        return;
      }
    } catch (e) {
      logger.error('sendEmail dnc_lookup_failed', { err: e && e.message });
      res.status(503).json({ error: 'Could not confirm this customer can be emailed — nothing was sent. Try again in a moment.', code: 'record_unverified' });
      return;
    }

    // ── Email unsubscribe (CAN-SPAM, 2026-09-22) ──────────────────────
    // The caller says what this email IS via `kind` (email-suppression.js
    // TRANSACTIONAL_KINDS: invoice, receipt, estimate, proposal, contract,
    // portal_link, document, appointment). No kind, or any other value, is
    // COMMERCIAL — fail closed for marketing. A commercial send to an address
    // this tenant has on its suppression register is REFUSED (403
    // 'unsubscribed'); the browser client surfaces that as a final refusal
    // and never hands it off to mailto:. Transactional sends skip the check.
    //
    // This runs BEFORE both limiters, on purpose (the sendSMS opt-out lesson,
    // #1667): the client answers a 429 by opening the rep's mail app with the
    // message filled in, so a 429 ahead of this check could hand an
    // unsubscribed address to a device-side send.
    //
    // Tenant key = claims.companyId || uid (the Phase-1.5 convention the CRM
    // badge, the unsubscribe token and markEmailUnsubscribed all use).
    const companyId = decoded.companyId || null;
    const tenantKey = decoded.companyId || decoded.uid;
    // A claimed transactional kind is honoured only when the request carries
    // the record that kind is about (email-send-guard.js LEGACY_KIND_NEEDS);
    // anything else is commercial and the suppression gate applies.
    const claimedKind = req.body && typeof req.body.kind === 'string' ? req.body.kind : '';
    const kind = SendGuard.honouredKind(claimedKind, { lead, invoice });
    const category = Suppression.resolveCategory({ kind });
    const kindLog = {
      kind: kind || 'commercial', category,
      claimedKind: claimedKind && claimedKind !== kind ? claimedKind : '',
    };
    if (claimedKind && !kind && /^(estimate|proposal|invoice|receipt|contract|portal_link|document|appointment)$/.test(claimedKind)) {
      logger.warn('sendEmail kind_not_honoured', { claimedKind, hasLead: !!lead, hasInvoice: !!invoice });
    }
    let unsubGate = null;
    if (category === Suppression.CATEGORY.COMMERCIAL) {
      try {
        unsubGate = await Suppression.gateCommercialEmail(db, {
          companyId: tenantKey, email: to, leadId: leadId || null, source: 'sendEmail',
        }, { timeoutMs: Suppression.READ_TIMEOUT_MS, serverTimestamp: FieldValue.serverTimestamp });
      } catch (e) {
        // Unknown opt-out state is "do not send", never "probably fine". A
        // distinguishable 503 (not the framework's plain 500) so the client
        // refuses instead of handing off to mailto:.
        logger.error('sendEmail suppression_unverified', { err: e && e.message, code: e && e.code });
        res.status(503).json({
          error: 'Could not confirm this person can be emailed — nothing was sent. Try again in a moment.',
          code: 'suppression_unverified',
        });
        return;
      }
      if (unsubGate.suppressed) {
        await logEmailToFirestore(db, to, subject, decoded.uid, 'suppressed', leadId || null, companyId, kindLog);
        res.status(403).json({ error: 'This person unsubscribed from email', code: 'unsubscribed' });
        return;
      }
      // CAN-SPAM (2026-10-03): no tenant postal address → the commercial send
      // is refused. 403 so the browser client treats it as final (toast, no
      // mailto: handoff — handing it to the rep's mail app would send the
      // same non-compliant email by another route).
      if (unsubGate.blocked) {
        logger.warn('sendEmail blocked: no postal address', { tenantKey, reason: unsubGate.reason });
        await logEmailToFirestore(db, to, subject, decoded.uid, 'blocked_no_postal_address', leadId || null, companyId, kindLog);
        res.status(403).json({ error: Suppression.NO_POSTAL_ADDRESS_MESSAGE, code: Suppression.NO_POSTAL_ADDRESS });
        return;
      }
    }

    if (!(await httpRateLimit(req, res, 'sendEmail:ip', 60, 3_600_000))) return;
    try {
      await enforceRateLimit('sendEmail:uid', decoded.uid, 200, 86_400_000);
    } catch (e) {
      if (e.rateLimited) { res.status(429).json({ error: 'Daily email limit exceeded' }); return; }
      throw e;
    }

    try {
      const resend = new Resend(RESEND_API_KEY.value());
      const fromEmail = secretOr(EMAIL_FROM, 'noreply@nobigdealwithjoedeal.com');

      // Commercial: footer link + RFC 8058 one-click headers. Transactional:
      // the message goes exactly as the caller built it.
      // Caller HTML is sanitized (no script-capable/form elements, handlers or
      // javascript:/data: URLs); a plain body is escaped — it used to be
      // interpolated raw into <p>…</p>. replyTo only when it is the caller's
      // own verified address (security batch 2026-10-03).
      // A plain message goes out in the company's phone-friendly layout, with a
      // plain-text copy (2026-12-26, rep-email-html.js).
      const plain = html ? RepEmail.textFromHtml(html) : String(body);
      const contentHtml = plain === null
        ? SendGuard.sanitizeEmailHtml(html)
        : RepEmail.render(plain, await RepEmail.brandFor(db, tenantKey));
      const { html: bodyHtml, text: bodyText } = Suppression.applyFooter(unsubGate, contentHtml, plain);
      // Homeowner emails show the CONTRACTOR (2026-10-04, tenant-ready): a
      // company other than NBD sends as "<its brand name>" on the platform's
      // verified address, with its business email as Reply-To — so the
      // homeowner sees who they are dealing with and their reply reaches the
      // contractor, not NBD. NBD itself: byte-identical (platform From, no
      // company Reply-To). Custom sending domains per company are a later
      // step (Resend domain verification per tenant).
      const sender = await tenantSenderFor(db, tenantKey, fromEmail);
      const message = {
        from: sender.from,
        to,
        subject,
        html: bodyHtml,
      };
      if (bodyText) message.text = bodyText;
      const safeReply = SendGuard.safeReplyTo(replyTo, decoded);
      if (sender.replyTo) message.reply_to = sender.replyTo;
      else if (safeReply) message.reply_to = safeReply;
      if (unsubGate && unsubGate.headers) message.headers = unsubGate.headers;
      // Carries the unsubscribe token so Resend's bounce/complaint webhook can
      // attribute the event to this tenant (functions/resend-webhook.js).
      if (unsubGate && unsubGate.tags) message.tags = unsubGate.tags;

      // The owner's kill switch / canary (messaging_controls/global, fail
      // closed). A rep-tapped email is still a customer send: paused = a plain
      // 403 the CRM can show, nothing leaves.
      const gated = await MessagingControls.guardEmail(db, message);
      if (!gated.send) {
        logger.warn('sendEmail blocked: customer messaging paused', { reason: gated.reason });
        await logEmailToFirestore(db, to, subject, decoded.uid, 'blocked_paused', leadId || null, companyId, kindLog);
        res.status(403).json({ error: MessagingControls.REFUSAL[gated.reason] || MessagingControls.REFUSAL.customer_sends_off, code: 'messaging_paused' });
        return;
      }
      const response = await resend.emails.send(gated.msg);

      // The Resend SDK does NOT throw on an API-level rejection (bad/expired
      // key, suspended account, invalid sender domain, etc.) — it resolves
      // to { data: null, error: {...} }, so this branch never ran and every
      // one of those failures was logged and returned as a genuine success.
      // Found live-testing invoicing 2026-09-08 (see documentation/audit/
      // STRIPE-INVOICING-STATUS-2026-09-08.md); the identical shape at
      // ~18 more call sites across functions/ was fixed as a follow-up
      // (documentation/audit/RESEND-ERROR-SURFACING-SWEEP-2026-09-08.md),
      // sharing this check via resend-guard.js.
      if (resendRejected(response)) {
        const msg = resendErrorMessage(response);
        logger.error('sendEmail resend_rejected', { err: msg });
        await logEmailToFirestore(db, to, subject, decoded.uid, 'failed', leadId || null, companyId, kindLog);
        res.status(502).json({ error: 'Failed to send email', detail: msg });
        return;
      }

      // Log to Firestore
      await logEmailToFirestore(db, to, subject, decoded.uid, 'sent', leadId || null, companyId, kindLog);

      res.json({
        success: true,
        id: response.data?.id || response.id
      });

    } catch (e) {
      logger.error('sendEmail error', { err: e.message });

      // Log failure
      await logEmailToFirestore(db, to, subject, decoded.uid, 'failed', leadId || null, companyId, kindLog);

      res.status(500).json({
        error: 'Failed to send email'
      });
    }
  }
);

// ── Send-bound-to-draft (2026-10-13) ───────────────────────────────────────
// A request naming {leadId, draftId} sends THAT draft: recipient and kind come
// from the draft, every gate runs here, and the draft is claimed in a
// transaction before the provider is called (functions/doc-draft-send.js).
async function handleDraftSend(req, res, decoded, b) {
  const db = getFirestore();
  const DraftSend = require('./doc-draft-send');
  const leadId = typeof b.leadId === 'string' ? b.leadId : '';
  const companyId = decoded.companyId || null;
  const prep = await DraftSend.prepareDraftSend({
    decoded, leadId, draftId: b.draftId, subject: b.subject, body: b.body,
  }, { db, Suppression, SendGuard, FieldValue });
  if (prep.refusal) {
    const r = prep.refusal;
    if (r.meta && r.meta.log) logger.error('sendEmail draft_prepare_failed', { code: r.json.code, err: r.meta.log });
    if (r.meta && r.meta.logRow) {
      await logEmailToFirestore(db, r.meta.to || '', r.meta.subject || '', decoded.uid, r.meta.logRow, leadId || null, companyId, { draftId: String(b.draftId || '') });
    }
    res.status(r.status).json(r.json);
    return;
  }
  const plan = prep.plan;
  // Limiters run BEFORE the claim so a 429 can never strand a claimed draft.
  if (!(await httpRateLimit(req, res, 'sendEmail:ip', 60, 3_600_000))) return;
  try {
    await enforceRateLimit('sendEmail:uid', decoded.uid, 200, 86_400_000);
  } catch (e) {
    if (e.rateLimited) { res.status(429).json({ error: 'Daily email limit exceeded', code: 'rate_limited' }); return; }
    throw e;
  }
  let resend = null;
  const result = await DraftSend.executeDraftSend(plan, {
    db, FieldValue, logger,
    buildMessage: async (p) => {
      resend = new Resend(RESEND_API_KEY.value());
      const fromEmail = secretOr(EMAIL_FROM, 'noreply@nobigdealwithjoedeal.com');
      const contentHtml = RepEmail.render(p.body, await RepEmail.brandFor(db, p.tenantKey));
      const { html: bodyHtml, text: bodyText } = Suppression.applyFooter(p.unsubGate, contentHtml, String(p.body));
      const sender = await tenantSenderFor(db, p.tenantKey, fromEmail);
      const message = { from: sender.from, to: p.to, subject: p.subject, html: bodyHtml, text: bodyText };
      if (sender.replyTo) message.reply_to = sender.replyTo;
      if (p.unsubGate && p.unsubGate.headers) message.headers = p.unsubGate.headers;
      if (p.unsubGate && p.unsubGate.tags) message.tags = p.unsubGate.tags;
      // Kill switch / canary. Thrown here = nothing sent, the claim is released
      // (executeDraftSend build_failed).
      const gated = await MessagingControls.guardEmail(db, message);
      if (!gated.send) throw new Error('messaging_paused:' + gated.reason);
      return gated.msg;
    },
    send: (message) => resend.emails.send(message),
    logEmail: (status, extra) => logEmailToFirestore(db, plan.to, plan.subject, decoded.uid, status, plan.leadId, companyId, extra),
  });
  res.status(result.status).json(result.json);
}

/**
 * sendEstimateEmail — HTTP function (POST, authenticated)
 * Sends an estimate email with branded template
 */
// sendEstimateEmail was retired 2026-08-11 (dead-surface lane, audit
// follow-up): zero client callers anywhere under docs/ — estimate emails
// go through the working flows, not this branded relay. Approved by Jo.
// Restore from git (pre-ded736f) if a dedicated estimate-mail path ships.
// Prod instance deleted via console — see WEEKLY_CADENCE.

/**
 * sendDripEmail — Callable function (not HTTP)
 * Internal helper for drip campaign automation
 */
// sendDripEmail was retired 2026-08-11 (dead-surface lane, audit
// follow-up): zero client callers — the drip UI never shipped. Approved
// by Jo. Restore from git (pre-ded736f) when a drip-campaign UI lands.
// Prod instance deleted via console — see WEEKLY_CADENCE.

// sendTeamInviteEmail was retired 2026-08-06 (tenant-lifecycle audit CL8):
// a dead HTTP path with zero callers, using the pre-claims role vocabulary
// and writing an invites/{token} collection no claim path consumes. The
// live invite flow is the createTeamInvite callable in handlers/invites.js.

logger.info('email_functions_loaded');
