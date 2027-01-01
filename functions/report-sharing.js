/**
 * functions/report-sharing.js — share a saved inspection report with the homeowner
 *
 * Lets a rep mint a no-login link to a saved inspection report so the homeowner
 * can view it. Previously there was NO share path: saveReport() persisted the
 * report HTML inline in /reports/{id}, the customer portal's "View" button read
 * a never-written `htmlUrl`, and the /reports rule is owner-only, so a homeowner
 * could never reach a report.
 *
 * Mirrors the audited deal-acceptance.js / portal.js / remote-signing.js token
 * model, simplified because a report is VIEW-ONLY (no acceptance / signature /
 * burn):
 *   - report_share_tokens/{token} is admin-SDK only (firestore.rules)
 *   - token = 24 chars over a 32-char no-confusable alphabet (~120 bits)
 *   - server-checked expiry (default 30 days); REUSABLE (homeowner may reopen)
 *   - getSharedReport reads the content via the admin SDK (bypassing the
 *     owner-only rule) and serves it same-origin — the homeowner never reads
 *     Firestore/Storage directly.
 *
 * TWO SUBJECT KINDS (2026-09-08). A token points at one of:
 *
 *   kind 'report'        — a row in the top-level /reports collection whose HTML
 *                          is stored inline. Inspection reports, roof reports,
 *                          property intel. The original path.
 *   kind 'lead_document' — a row in leads/{leadId}/documents backed by a PDF in
 *                          Storage. A filed photo report (source
 *                          'photo_report', PR #1483) is one of these, and until
 *                          now could only be downloaded and attached — there was
 *                          no reportId for it to be shared under, so the one
 *                          delivery contractors increasingly expect (a link that
 *                          opens on a phone, forwards to the adjuster, expires,
 *                          and can be tracked) was unreachable for it.
 *
 * The PDF is streamed through the function rather than redirected to, so the
 * token stays the only credential and revocation/expiry are honoured on every
 * load. See the comment at the serve site for why a redirect is not equivalent.
 *
 * A photo report made with the report builder (client flag photoReportBuilder,
 * 2026-12-29) may also carry a list of its photos: the link then opens a phone
 * page of them, with the same PDF behind a button (photo-report-gallery.js).
 *
 * Exports:
 *   createReportShareToken (onCall)    — rep mints a share link for a report or
 *                                        a lead document they may share, or turns
 *                                        a lead document's links off ({ off: true })
 *   getSharedReport        (onRequest) — /report/<token> → serves that content
 *
 * Security: getSharedReport is intentionally NOT App-Check / auth gated — that's
 * the point of a no-login view link. Compensating controls: unguessable token +
 * expiry + per-IP rate limit + the report HTML is the rep's own generated content
 * (no homeowner-writable surface here). No PII beyond the report the rep chose to
 * share is exposed.
 */
'use strict';

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { FieldValue, Timestamp, getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { defineSecret } = require('firebase-functions/params');
const { httpRateLimit, clientIp } = require('./integrations/upstash-ratelimit');
const { callableRateLimit, assertNotViewer } = require('./shared');
const ESL = require('./estimate-send-logic');
const EVA = require('./estimate-view-alert');
const VK = require('./viewer-kind');
const DV = require('./deal-view-logic');
const DLL = require('./doc-link-logic');
const PRG = require('./photo-report-gallery');
const VL = require('./view-log');

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');
const { secretOr } = require('./integrations/_shared');
const { resendRejected, resendErrorMessage } = require('./resend-guard');
const MessagingControls = require('./messaging-controls');
const { awaitBriefly } = require('./await-briefly');
const AR = require('./alert-recipients');
// Platform tenant (lead-alert.js convention): NBD = the tenant key is this uid.
const REPORT_NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  // Was 'nbd-pro.web.app' (a typo — that host has never existed; the
  // Firebase project is nobigdeal-pro). #700 (2026-06-23) fixed this
  // typo in a dozen sibling files but missed this one. Fixed 2026-09-14.
  'https://nobigdeal-pro.web.app',
];
const REPORT_URL_BASE = 'https://nobigdealwithjoedeal.com/report/';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Share-link email limits (2026-10-13). The mail goes out on NBD's sender
// domain, so who may receive it and how many go out are bounded server-side.
const SHARE_EMAIL_CALLER_DAILY_CAP = 40;      // per signed-in caller per rolling day
const SHARE_EMAIL_RECIPIENT_DAILY_CAP = 5;    // per destination address per rolling day, all tenants
const SHARE_EMAIL_TENANT_RECIPIENT_DAILY_CAP = 3; // ... of which one TENANT may use this many
const SHARE_EMAIL_GLOBAL_DAILY_CAP = 1000;    // share emails platform-wide per rolling day (backstop)
const SHARE_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

// Tenant-written text that reaches an email Subject or greeting (shared helper).
const cleanLabel = AR.cleanLabel;

// May this caller's share link be emailed to `target`? Only to (a) the
// caller's own VERIFIED email, (b) the subject lead's address, or (c) an address
// on a lead/customer record in the caller's own tenant. Then the caller and
// recipient daily caps. Returns { ok } or { ok:false, reason }.
// Plan gate (Jo, 2026-10-13): the email goes out on NBD's sender domain, so only a
// PAID, non-trial tenant may use it. NBD's own tenant is always allowed; a
// platform admin is exempt; any read error or unknown plan fails CLOSED. The
// link is still minted, so a Free tenant can copy it and send it themselves.
async function sharePlanAllows(db, billingKey, isAdmin) {
  if (isAdmin) return true;
  if (!billingKey) return false;
  if (String(billingKey) === REPORT_NBD_OWNER_UID) return true;
  try {
    const snap = await db.doc(`subscriptions/${billingKey}`).get();
    return AR.planAllowsShareEmail(snap && snap.exists ? snap.data() : null, Date.now());
  } catch (e) {
    logger.warn('[createReportShareToken] plan lookup failed — not emailing', { err: e && e.message });
    return false;
  }
}

async function authorizeShareRecipient(db, { uid, token, target, subjectLeadEmail, companyId, enforce, isAdmin }) {
  if (!token || token.email_verified !== true) return { ok: false, reason: 'verify-your-email' };
  if (!(await sharePlanAllows(db, companyId, isAdmin))) return { ok: false, reason: 'plan' };
  const to = AR.normEmail(target);
  if (!to) return { ok: false, reason: 'invalid-recipient' };
  let allowed = to === AR.normEmail(token.email) || to === AR.normEmail(subjectLeadEmail);
  if (!allowed) {
    const variants = Array.from(new Set([to, String(target).trim()]));
    const scopes = [];
    if (companyId) scopes.push(['companyId', String(companyId)]);
    if (uid) scopes.push(['userId', String(uid)]);
    outer:
    for (const [field, value] of scopes) {
      for (const v of variants) {
        try {
          const q = await db.collection('leads').where(field, '==', value).where('email', '==', v).limit(1).get();
          if (q && !q.empty) { allowed = true; break outer; }
        } catch (e) {
          logger.warn('[createReportShareToken] recipient lookup failed', { err: e && e.message });
        }
      }
    }
  }
  if (!allowed) return { ok: false, reason: 'recipient-not-a-customer' };
  const limiter = enforce || require('./rate-limit').enforceRateLimit;
  try {
    await limiter('reportShareEmail:caller', String(uid), SHARE_EMAIL_CALLER_DAILY_CAP, SHARE_EMAIL_WINDOW_MS);
  } catch (e) {
    if (e && e.rateLimited) return { ok: false, reason: 'daily-limit' };
  }
  try {
    await limiter('reportShareEmail:global', 'all', SHARE_EMAIL_GLOBAL_DAILY_CAP, SHARE_EMAIL_WINDOW_MS);
  } catch (e) {
    if (e && e.rateLimited) return { ok: false, reason: 'daily-limit' };
  }
  // NBD's own tenant mails its own customers; the per-destination limits are for
  // tenants (the caller and platform-wide caps above still apply).
  if (!AR.isNbdTenant(companyId)) {
    const cap = await AR.capRecipients('reportShare', [to], {
      limit: SHARE_EMAIL_RECIPIENT_DAILY_CAP, windowMs: SHARE_EMAIL_WINDOW_MS,
      tenantKey: companyId || uid, tenantLimit: SHARE_EMAIL_TENANT_RECIPIENT_DAILY_CAP,
    });
    if (!cap.allowed.length) return { ok: false, reason: 'recipient-daily-limit' };
  }
  return { ok: true, to };
}

// 32-char no-confusable alphabet (no 0/O, 1/I/L) — same as deal-acceptance.js / portal.js.
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function mintToken() {
  const bytes = require('crypto').randomBytes(24);
  let s = '';
  for (const b of bytes) s += TOKEN_ALPHABET[b % TOKEN_ALPHABET.length];
  return s;
}
// Content-Disposition is a header, and the filename comes off a Firestore row a
// rep can write. Strip anything that could close the quoted-string or inject a
// second header, then fall back rather than emit an empty filename="".
function sanitizeFilename(s) {
  const clean = String(s == null ? '' : s).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return clean.replace(/^[._]+/, '') || 'report.pdf';
}
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// Firestore auto-ids and the lead ids this CRM mints. Deliberately narrower
// than the reportId pattern: these two interpolate into a document path.
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

// A rendered PDF lives at pdf-renders/{uid}/{ts}-{filename} (render-pdf.js:588).
// Nothing else in the bucket is shareable through this function.
const RENDER_PATH_RE = /^pdf-renders\/[A-Za-z0-9_-]{1,128}\/[^/\\]{1,240}$/;

// A saved report's HTML is TENANT-AUTHORED (reports/{id}.html is written by
// the rep's client) and served on the main domain at /report/<token>. Both
// report generators emit static HTML — no script, no handlers — so the page
// is served SANDBOXED (security batch 2026-10-03): an opaque origin with no
// scripts, forms, popups or top navigation, so a crafted report can neither
// run the site's own JS on our origin nor post a fake login form. Images and
// styles still load; this is enforced on top of the site-wide Hosting CSP.
const SHARED_REPORT_CSP = [
  'sandbox',
  "default-src 'none'",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "media-src 'self' blob: https:",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

// A lead document served at /report/<token> is a PDF and nothing else (R3-4,
// 2026-10-06). Sandboxed with nothing allowed: the browser's own PDF viewer
// still renders it (checked in Chrome), and if anything other than a PDF
// ever got through, it would get an opaque origin with no scripts or forms.
const PDF_ONLY_CSP = "sandbox; default-src 'none'";

// ── Subject resolvers ────────────────────────────────────────────
// Each returns the common descriptor the mint path writes into the token doc,
// having already proved the caller may share the thing.

/**
 * reports.leadId is client-written and not bound to the report's tenant by the
 * rules, and the share email goes to that lead's address. Keep it only when
 * the lead is the report owner's (lead.userId) or the report's company's
 * (lead.companyId — reports.companyId IS pinned on create); otherwise null, so
 * no other company's homeowner is ever looked up or emailed.
 */
async function ownedReportLeadId(db, leadId, ownerUid, companyId) {
  if (typeof leadId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(leadId)) return null;
  try {
    const snap = await db.doc(`leads/${leadId}`).get();
    if (!snap.exists) return null;
    const lead = snap.data() || {};
    if (ownerUid && lead.userId === ownerUid) return leadId;
    if (companyId && lead.companyId && String(lead.companyId) === String(companyId)) return leadId;
  } catch (e) {
    logger.warn('[createReportShareToken] report lead check failed', { err: e && e.message });
  }
  return null;
}

async function resolveReportSubject(db, { uid, isAdmin, reportId }) {
  // Owner-scope: the rep must own the report (or be platform admin).
  const repSnap = await db.doc(`reports/${reportId}`).get();
  if (!repSnap.exists) throw new HttpsError('not-found', 'Report not found');
  const report = repSnap.data();
  if (report.userId !== uid && !isAdmin) throw new HttpsError('permission-denied', 'Not your report');
  if (!report.html || typeof report.html !== 'string') {
    throw new HttpsError('failed-precondition', 'This report has no saved content to share');
  }
  const meta = report.metadata || {};
  const companyId = report.companyId || report.userId;
  return {
    kind: 'report',
    logId: reportId,
    reportId,
    ownerUid: report.userId,
    companyId,
    leadId: await ownedReportLeadId(db, report.leadId, report.userId, companyId),
    customerName: String(meta.propertyAddress || report.type || '').slice(0, 160),
    subjectNoun: 'inspection report',
    bodyNoun: report.type || 'inspection report',
  };
}

/** May this caller hand out, or turn off, a link to this lead's documents? */
function mayShareLead(lead, { uid, isAdmin, token }) {
  const role = (token && token.role) || '';
  const myCompany = (token && token.companyId) || '';
  const isStaff = role === 'company_admin' || role === 'manager';
  const sameCompany = !!myCompany && lead.companyId === myCompany;
  return !!isAdmin || lead.userId === uid || (isStaff && sameCompany);
}

/** The photos on a filed report's own list, to find the job they are on. */
const galleryPhotos = (g) => [].concat(...(Array.isArray(g && g.sections) ? g.sections : []).map((s) => (Array.isArray(s && s.photos) ? s.photos : [])));

async function resolveLeadDocumentSubject(db, { uid, isAdmin, leadId, documentId, token, gallery }) {
  const leadSnap = await db.doc(`leads/${leadId}`).get();
  if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found');
  const lead = leadSnap.data() || {};
  const docSnap = await db.doc(`leads/${leadId}/documents/${documentId}`).get();
  if (!docSnap.exists) throw new HttpsError('not-found', 'Document not found');
  const row = docSnap.data() || {};
  if (row.deleted === true) throw new HttpsError('not-found', 'Document not found');

  // Mirror the WRITE clause of firestore.rules:389, not the READ clause above
  // it. Read admits `viewer` and any company reader; minting a share link
  // PUBLISHES the document to anyone holding the URL, which is an authoring
  // act. The roles that may attach a document are the roles that may hand it
  // out — lead owner, same-company staff (company_admin|manager), platform
  // admin. A viewer who can see the report still cannot broadcast it.
  if (!mayShareLead(lead, { uid, isAdmin, token })) {
    throw new HttpsError('permission-denied', 'Not your lead');
  }

  // `storagePath`, never the recorded `url`. render-pdf.js:625-640 hands back a
  // 7-day signed URL where the compute SA can reach IAM signBlob and a
  // never-expiring download-token URL where it cannot, so the recorded link is
  // either already dead or permanently public — neither is a thing to build a
  // revocable share link on. The path is stable and re-readable.
  const storagePath = typeof row.storagePath === 'string' ? row.storagePath.trim() : '';
  if (!storagePath) {
    throw new HttpsError('failed-precondition',
      'This document has no stored file to share. Regenerate it and try again.');
  }
  // Two independent guards, because a `documents` row is CLIENT-writable by the
  // lead owner and by company staff. Without them a rep could point
  // `storagePath` at any object in the bucket — a teammate's render, a photo
  // under photos/ — and this function would mint an unauthenticated public URL
  // for it. That is a privilege escalation, not a share feature.
  //
  //   1. Syntactic: the path must be inside pdf-renders/{uid}/ — no traversal,
  //      no other prefix.
  //   2. Provenance: the object's own custom metadata must carry the
  //      `renderedBy` stamp render-pdf.js:596 writes, and that uid must be the
  //      caller or the lead's owner. Storage object metadata is written by the
  //      renderer with the admin SDK and is not client-writable, so it is the
  //      half of this that a forged Firestore row cannot fake.
  if (!RENDER_PATH_RE.test(storagePath)) {
    throw new HttpsError('failed-precondition', 'This document cannot be shared as a link.');
  }
  let renderedBy = '';
  let contentType = 'application/pdf';
  let size = 0;
  try {
    const [meta] = await getStorage().bucket().file(storagePath).getMetadata();
    renderedBy = String((meta.metadata && meta.metadata.renderedBy) || '');
    contentType = String(meta.contentType || 'application/pdf');
    size = Number(meta.size || 0) || 0;
  } catch (e) {
    logger.warn('[createReportShareToken] storage metadata read failed', {
      leadId, documentId, err: e && e.message,
    });
    throw new HttpsError('not-found', 'The file for this document is no longer available.');
  }
  if (!renderedBy) {
    throw new HttpsError('failed-precondition', 'This document cannot be shared as a link.');
  }
  if (!isAdmin && renderedBy !== uid && renderedBy !== lead.userId) {
    throw new HttpsError('permission-denied', 'Not your document');
  }

  // Reuse a live token if this row already carries one.
  let existingToken = '';
  let existingExpiresAt = null;
  const prior = typeof row.shareToken === 'string' ? row.shareToken : '';
  if (prior && /^[A-Z0-9]{10,64}$/.test(prior)) {
    try {
      const tokSnap = await db.doc(`report_share_tokens/${prior}`).get();
      if (tokSnap.exists) {
        const t = tokSnap.data() || {};
        const active = !t.status || t.status === 'active';
        const unexpired = !t.expiresAt || !t.expiresAt.toMillis || t.expiresAt.toMillis() > Date.now();
        // A secure link (password, own expiry) is never handed out as a plain share link.
        if (active && unexpired && t.storagePath === storagePath && t.purpose !== 'secure_doc') {
          existingToken = prior;
          existingExpiresAt = t.expiresAt || null;
        }
      }
    } catch (e) {
      logger.warn('[createReportShareToken] prior token read failed', { leadId, documentId, err: e.message });
    }
  }

  const isPhotoReport = row.source === 'photo_report';
  const label = String(row.reportNumber || row.name || 'document').slice(0, 160);
  // The phone page (photo-report-gallery.js): only when the rep's screen asks for it and the report carries its list.
  // Anything wrong with the list leaves the link as it always was, straight to the PDF.
  let pinned = null;
  if (gallery === true && isPhotoReport && row.gallery && !existingToken) {
    try {
      pinned = await require('./photo-report-gallery').pin(db, {
        gallery: row.gallery, lead, leadId, bucketName: getStorage().bucket().name,
        companyId: lead.companyId || lead.userId || uid, platformId: REPORT_NBD_OWNER_UID,
        shelf: await require('./photo-set').shelf({ db }, leadId, lead, galleryPhotos(row.gallery)),
      });
    } catch (e) {
      logger.warn('[createReportShareToken] photo list not read, sharing the PDF only', { leadId, documentId, err: e && e.message });
    }
  }
  return {
    kind: 'lead_document',
    photoReport: isPhotoReport,
    logId: `${leadId}/${documentId}`,
    reportId: null,
    ownerUid: lead.userId || uid,
    companyId: lead.companyId || lead.userId || uid,
    leadId,
    customerName: String(lead.address || row.name || '').slice(0, 160),
    subjectNoun: isPhotoReport ? 'photo report' : 'document',
    bodyNoun: isPhotoReport ? (row.reportNumber ? `photo report ${row.reportNumber}` : 'photo report') : (row.name || 'document'),
    existingToken,
    existingExpiresAt,
    tokenExtras: Object.assign({
      documentId,
      storagePath,
      contentType,
      size,
      filename: String(row.name || 'report.pdf').slice(0, 200),
      reportNumber: String(row.reportNumber || '').slice(0, 64),
      docLabel: label,
    }, pinned ? { gallery: pinned } : null),
    // Record the link on the row so the Documents tab can show that this
    // document has been shared, and so the next "Share link" reuses it rather
    // than minting a second URL for the same file. Best-effort: the token is
    // already written and the rep already has the link.
    onMinted: async (tokenId, expiresAt) => {
      try {
        await db.doc(`leads/${leadId}/documents/${documentId}`).set({
          shareToken: tokenId,
          shareUrl: REPORT_URL_BASE + tokenId,
          sharedAt: FieldValue.serverTimestamp(),
          shareExpiresAt: expiresAt,
        }, { merge: true });
      } catch (e) {
        logger.warn('[createReportShareToken] share write-back failed', { leadId, documentId, err: e.message });
      }
    },
  };
}

/**
 * "Turn off link" (2026-12-29): every live link to this lead document, not only the one on its row (a client can
 * write the row). Links with their own switch (secure_doc, revokeDocumentLink) are left alone. Works with the PDF
 * gone or the row removed.
 */
async function turnOffLeadDocumentLinks(db, { uid, isAdmin, leadId, documentId, token }) {
  const leadSnap = await db.doc(`leads/${leadId}`).get();
  if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found');
  if (!mayShareLead(leadSnap.data() || {}, { uid, isAdmin, token })) throw new HttpsError('permission-denied', 'Not your lead');
  const all = await db.collection('report_share_tokens').where('leadId', '==', leadId).get();
  const batch = db.batch();
  let off = 0;
  all.forEach((t) => {
    const v = t.data() || {};
    if (v.documentId !== documentId || v.purpose === 'secure_doc' || (v.status && v.status !== 'active')) return;
    batch.update(t.ref, Object.assign(ESL.revokedTokenPatch(uid, Date.now(), Timestamp, FieldValue), { status: 'revoked', turnedOff: true }));
    off++;
  });
  if (off) await batch.commit();
  // The links are off from here on. The row only tells the rep so.
  await db.doc(`leads/${leadId}/documents/${documentId}`).update({
    shareToken: FieldValue.delete(), shareUrl: FieldValue.delete(), shareExpiresAt: FieldValue.delete(), shareOffAt: FieldValue.serverTimestamp(),
  }).catch((e) => logger.warn('[createReportShareToken] turn-off note failed', { leadId, documentId, err: e && e.message }));
  logger.info('[createReportShareToken] turned off', { leadId, documentId, off });
  return { ok: true, off };
}

// ═══════════════════════════════════════════════════════════════
// createReportShareToken — rep mints a reusable view link for a report.
// ═══════════════════════════════════════════════════════════════
exports.createReportShareToken = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 20,
    memory: '256MiB',
    secrets: [RESEND_API_KEY, EMAIL_FROM],
  },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    // 2026-09-25 (decision B): a viewer is read-only. The subject checks
    // below already refuse a viewer on someone else's lead, but admit the
    // OWNER whatever their role — a share link publishes the document, so
    // the role is refused first.
    assertNotViewer(request.auth.token);
    // A compromised rep session could otherwise mint tokens in a loop.
    await callableRateLimit(request, 'createReportShareToken', 30, 60_000);

    const d = request.data || {};
    const reportId = typeof d.reportId === 'string' ? d.reportId : null;
    const leadId = typeof d.leadId === 'string' ? d.leadId : null;
    const documentId = typeof d.documentId === 'string' ? d.documentId : null;
    // reportId wins when both are supplied, so an existing caller is unaffected
    // by a stray field.
    const wantsLeadDoc = !reportId && !!(leadId || documentId);
    if (!wantsLeadDoc && (!reportId || !/^[A-Za-z0-9_-]{6,128}$/.test(reportId))) {
      throw new HttpsError('invalid-argument', 'A valid reportId is required');
    }
    if (wantsLeadDoc && (!ID_RE.test(leadId || '') || !ID_RE.test(documentId || ''))) {
      throw new HttpsError('invalid-argument', 'A valid leadId and documentId are required');
    }

    const db = getFirestore();
    const isAdmin = request.auth.token.role === 'admin';

    if (d.off === true) {
      if (!wantsLeadDoc) throw new HttpsError('invalid-argument', 'A valid leadId and documentId are required');
      return turnOffLeadDocumentLinks(db, { uid, isAdmin, leadId, documentId, token: request.auth.token });
    }

    // The share subject is one of two things.
    //
    //   'report'        — a row in the top-level /reports collection whose HTML
    //                     is stored inline. The original path, unchanged.
    //   'lead_document' — a row in leads/{leadId}/documents backed by a PDF in
    //                     Storage. A filed photo report is one of these.
    //
    // Extending the token rather than teaching the photo report to write a
    // /reports row is deliberate. getSharedReport serves `report.html`, and a
    // photo report has no HTML — it is Chromium output from a Handlebars
    // template. Storing a second, HTML rendering of the same document would put
    // a viewable copy and a downloadable copy on separate renderers, free to
    // disagree; PR #1483 had just finished removing one instance of exactly
    // that (a picker promising numbered photos a template never emitted).
    const subject = wantsLeadDoc
      ? await resolveLeadDocumentSubject(db, { uid, isAdmin, leadId, documentId, token: request.auth.token, gallery: d.gallery === true })
      : await resolveReportSubject(db, { uid, isAdmin, reportId });
    // With photo numbers on, a photo report made before them can show photos that were never shared.
    if (subject.photoReport) {
      const PS = require('./photo-set');
      if (await PS.isOn({ db }, subject) && !(await PS.isPaper({ db }, subject.leadId, subject.tokenExtras.storagePath))) {
        throw new HttpsError('failed-precondition', 'This report was made before photo numbers. Make it again, then share the new one.');
      }
    }

    const now = Date.now();
    const ttlDays = 30;

    // Reuse a live token instead of minting a second one for the same document.
    // A rep who taps "Share link" twice should hand out one URL, not two, or
    // revoking the link they actually sent revokes nothing.
    let token = subject.existingToken || '';
    let expiresAt = subject.existingExpiresAt || null;
    if (!token) {
      expiresAt = Timestamp.fromMillis(now + ttlDays * 86_400_000);
      token = mintToken();
      await db.doc(`report_share_tokens/${token}`).set(Object.assign({
        kind: subject.kind,
        reportId: subject.reportId,
        ownerUid: subject.ownerUid,
        companyId: subject.companyId,
        leadId: subject.leadId,
        customerName: subject.customerName,
        status: 'active',
        mintedBy: uid,
        mintedAt: FieldValue.serverTimestamp(),
        expiresAt,
      }, subject.tokenExtras || {}));
      if (subject.onMinted) await subject.onMinted(token, expiresAt);
    }

    const shareUrl = REPORT_URL_BASE + token;

    // Optionally email the homeowner the link. The rep may pass an explicit
    // `email`; otherwise resolve the lead's email from the report's leadId.
    // A filed photo report is never emailed on its own (2026-12-29): its button
    // says "Share link" and copies one, so a customer is emailed only when the
    // caller names the address. The /reports button tells the rep it emails.
    // Best-effort — the token is already minted, so a mail failure surfaces to
    // the rep (emailed:false) without losing the link.
    let toEmail = (typeof d.email === 'string' && EMAIL_RE.test(d.email.trim())) ? d.email.trim() : '';
    let firstName = '';
    let subjectLeadEmail = '';
    let leadFirstName = '';
    if (subject.leadId) {
      try {
        const leadSnap = await db.doc(`leads/${subject.leadId}`).get();
        if (leadSnap.exists) {
          const lead = leadSnap.data();
          leadFirstName = cleanLabel(lead.firstName, 80);
          if (typeof lead.email === 'string' && EMAIL_RE.test(lead.email.trim())) subjectLeadEmail = lead.email.trim();
        }
      } catch (e) { logger.warn('[createReportShareToken] lead email lookup failed', { err: e.message }); }
    }
    if (!toEmail && !wantsLeadDoc) toEmail = subjectLeadEmail;
    // The greeting names the lead only when the lead is who is being emailed.
    if (toEmail && subjectLeadEmail && AR.normEmail(toEmail) === AR.normEmail(subjectLeadEmail)) firstName = leadFirstName;

    // Recipient + volume gate (2026-10-13). The link is minted either way; only
    // the email is withheld, and the reason is returned so the UI can say so.
    let emailBlocked = '';
    if (toEmail) {
      const gate = await authorizeShareRecipient(db, {
        uid, token: request.auth.token, target: toEmail, subjectLeadEmail, companyId: subject.companyId, isAdmin,
      });
      if (!gate.ok) { emailBlocked = gate.reason; toEmail = ''; }
      else toEmail = gate.to;
    }

    let emailed = false;
    if (toEmail) {
      // Multi-tenant branding: resolve the tenant's legal name so the subject
      // line names THEIR company, not NBD. Keyed by the report's companyId
      // (falls back to the report owner's uid for solo tenants). One
      // best-effort read (only on the email path); NBD (profile brand.legalName
      // is NBD's, or absent) leaves tenantName '' → the exact NBD subject
      // stands → byte-identical.
      let tenantName = '';
      const tenantKey = subject.companyId;
      if (tenantKey) {
        try {
          const cpSnap = await db.doc(`companyProfile/${tenantKey}`).get();
          if (cpSnap.exists) { const _ln = cleanLabel(((cpSnap.data() || {}).brand || {}).legalName || '', 60); tenantName = (_ln && _ln !== 'No Big Deal Home Solutions') ? _ln : ''; }  // NBD-name guard (byte-identical; mirrors render-pdf.js/sms-functions.js)
        } catch (e) {
          logger.warn('[createReportShareToken] tenant resolve failed', { subjectId: subject.logId, err: e.message });
        }
      }
      try {
        const { Resend } = require('resend');
        const resend = new Resend(RESEND_API_KEY.value());
        const fromEmail = secretOr(EMAIL_FROM, 'noreply@nobigdealwithjoedeal.com');
        // Two nouns, deliberately. The subject line has always been a fixed
        // string while the body used the report's own type; keeping them
        // separate is what makes the /reports path byte-identical here.
        const reportName = escHtml(cleanLabel(subject.bodyNoun, 80) || 'inspection report');
        // Email category: TRANSACTIONAL — delivers a report / document the customer is receiving. Not gated by the unsubscribe register (email-suppression.js SEND_PATHS).
        const response = await MessagingControls.guardResend(getFirestore(), resend).emails.send({
          from: fromEmail,
          to: toEmail,
          // NBD's name only on NBD's own report (tenant key = the NBD owner
          // uid); another company with no name set gets a neutral subject.
          subject: (tenantName || String(subject.companyId || '') === REPORT_NBD_OWNER_UID)
            ? `Your ${subject.subjectNoun} from ${tenantName || 'No Big Deal Home Solutions'}`
            : `Your ${subject.subjectNoun} is ready`,
          html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#12223d;">
            <p>Hi ${escHtml(firstName || 'there')},</p>
            <p>Your <strong>${reportName}</strong> is ready. Tap the button below to view it — no login needed.</p>
            <p style="text-align:center;margin:28px 0;">
              <a href="${escHtml(shareUrl)}" style="background:#bd5728;color:#fff;text-decoration:none;padding:13px 26px;border-radius:8px;font-weight:700;display:inline-block;">View Your Report</a>
            </p>
            <p style="font-size:12px;color:#666;">This secure link expires in 30 days. If you didn't expect this, you can ignore the email.</p>
          </div>`,
        });
        // Resend resolves { data: null, error } on an API-level rejection
        // instead of throwing — without this check `emailed` (returned to
        // the caller below and shown to the rep) would be true for a
        // homeowner who never received the report link.
        if (resendRejected(response)) {
          throw new Error(resendErrorMessage(response));
        }
        emailed = true;
      } catch (e) {
        logger.warn('[createReportShareToken] email send failed', { subjectId: subject.logId, err: e.message });
      }
    }

    // Who has this photo report, for "Papers made before the shared photos changed" on the customer page.
    if (subject.tokenExtras && subject.photoReport) await require('./photo-set').noteSent({ db }, subject.leadId, subject.tokenExtras.storagePath, emailed ? toEmail : '');

    logger.info('[createReportShareToken] minted', {
      kind: subject.kind, subjectId: subject.logId, reused: !!subject.existingToken, emailed,
    });
    // A reused token carries whatever expiry it was minted with, and a legacy
    // token doc may carry none at all — so this is not unconditionally a
    // Timestamp the way it was when every call minted one.
    const expiresMs = (expiresAt && typeof expiresAt.toMillis === 'function') ? expiresAt.toMillis() : null;
    return { token, shareUrl, expiresAt: expiresMs, emailed, sentTo: emailed ? toEmail : null, reused: !!subject.existingToken, emailBlocked: emailBlocked || null };
  }
);

/**
 * Stream a lead-document PDF (R3-4 rules, unchanged): PDF content type AND %PDF
 * bytes, both read off ONE generation, fixed application/pdf + nosniff.
 * Returns null once the stream has been written, or { code, msg } for the
 * caller's error page. Shared by the legacy link and the secure link
 * (doc-link-serve.js); `opts.csp` is the only thing that differs.
 */
async function streamLeadPdf(res, tok, token, path, opts) {
  let file, meta;
  try {
    const bucket = getStorage().bucket();
    [meta] = await bucket.file(path).getMetadata();
    file = meta && meta.generation != null ? bucket.file(path, { generation: meta.generation }) : bucket.file(path);
  } catch (e) {
    logger.error('[getSharedReport] document fetch failed', { token: token.slice(0, 6), err: e.message });
    return { code: 404, msg: 'This report is no longer available.' };
  }
  let head = '';
  if (ESL.isPdfContentType(meta && meta.contentType)) {
    try {
      const [buf] = await file.download({ start: 0, end: 4 });
      head = Buffer.from(buf || '').subarray(0, 4).toString('latin1');
    } catch (e) {
      logger.error('[getSharedReport] document head read failed', { token: token.slice(0, 6), err: e.message });
      return { code: 404, msg: 'This report is no longer available.' };
    }
  }
  if (head !== '%PDF') {
    logger.warn('[getSharedReport] refused a non-PDF lead document', {
      token: token.slice(0, 6), contentType: String((meta && meta.contentType) || '').slice(0, 80),
    });
    return { code: 415, msg: 'This report is no longer available.' };
  }
  // Headers before the first byte; once the stream starts there is no way
  // to send an error page, so a mid-stream failure can only end the
  // response.
  res.status(200)
    .set('Content-Type', 'application/pdf')
    .set('X-Content-Type-Options', 'nosniff')
    .set('Content-Security-Policy', opts.csp)
    .set('Content-Length', String(meta.size || 0))
    // inline, so a phone opens it in the browser's PDF viewer instead of
    // downloading a file the homeowner then has to find.
    .set('Content-Disposition', 'inline; filename="' + sanitizeFilename(tok.filename) + '"')
    .set('X-Robots-Tag', 'noindex, nofollow')
    .set('Cache-Control', 'no-store');
  if (opts.frameable) res.set('X-Frame-Options', 'SAMEORIGIN');
  await new Promise((resolve) => {
    const stream = file.createReadStream();
    stream.on('error', (e) => {
      logger.error('[getSharedReport] stream failed', { token: token.slice(0, 6), err: e.message });
      res.destroy(); resolve();
    });
    stream.on('end', resolve);
    stream.pipe(res);
  });
  return null;
}

// ═══════════════════════════════════════════════════════════════
// getSharedReport — /report/<token> → serve the report HTML (view-only).
// ═══════════════════════════════════════════════════════════════
exports.getSharedReport = onRequest(
  {
    region: 'us-central1',
    maxInstances: 40,
    concurrency: 40,
    // 15s was sized for an inline-HTML read. A photo report is a multi-MB PDF
    // streamed from Storage over a phone connection; the bytes are piped, never
    // buffered, so this raises the ceiling without raising the memory floor.
    timeoutSeconds: 60,
    memory: '256MiB',
  },
  async (req, res) => {
    let errTitle = 'Inspection Report';
    const errPage = (code, msg) => {
      res.status(code).set('Content-Type', 'text/html; charset=utf-8').set('X-Robots-Tag', 'noindex, nofollow')
        // Neutral, unbranded title — an unresolvable/expired report link must
        // not assert NBD's (or any tenant's) identity to a stranger's homeowner.
        .send(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${errTitle}</title><body style="font-family:system-ui,-apple-system,sans-serif;background:#0f1115;color:#e5e7eb;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px"><div><div style="font-size:44px">📋</div><p style="max-width:420px;line-height:1.6;font-size:16px">${escHtml(msg)}</p></div></body>`);
    };
    // token is the last path segment: /report/<token>
    let m = (req.path || '').match(/\/report\/([A-Za-z0-9]{10,64})\/?$/);
    // Secure Document Link sub-paths (/unlock, /file), only while the master
    // flag is on: with it off the route table is exactly what it was.
    let sub = '';
    const secureOn = DLL.secureLinkEnabled();
    if (!m && secureOn) {
      const m2 = (req.path || '').match(/\/report\/([A-Za-z0-9]{10,64})\/(unlock|file)\/?$/);
      if (m2) { m = m2; sub = m2[2]; }
    }
    // A photo report's phone page: its photos, zip and PDF are under the link (photo-report-gallery.js).
    const way = m ? null : PRG.route(req.path);
    const token = m ? m[1] : (way ? way.token : '');
    if (!token) { errPage(400, 'This report link is invalid.'); return; }
    // Per-IP rate limit — stops token brute-forcing. One photo at a time has its
    // own, larger one: a page asks for every photo on it.
    if (way && way.what === 'photo') {
      if (!PRG.photoAllowed(clientIp(req), Date.now())) { errPage(429, 'Too many photos at once. Try again in a minute.'); return; }
    } else if (!(await httpRateLimit(req, res, 'sharedreport-get:ip', 30, 60_000))) return;

    const db = getFirestore();
    const tokSnap = await db.doc(`report_share_tokens/${token}`).get();
    if (!tokSnap.exists) { errPage(404, 'This report link is invalid.'); return; }
    const tok = tokSnap.data();
    if (tok.gallery || tok.turnedOff === true) errTitle = 'Photo report';
    if (tok.status && tok.status !== 'active') {
      if (tok.turnedOff === true) { errPage(410, 'This link was turned off by the company that shared it. Ask them for a new one.'); return; }
      errPage(410, 'This report link has been revoked. Ask your rep for a fresh one.'); return;
    }
    if (tok.expiresAt && tok.expiresAt.toMillis && tok.expiresAt.toMillis() < Date.now()) {
      errPage(410, 'This report link has expired. Ask your rep for a fresh one.'); return;
    }

    // Secure Document Link (2026-11-04). A secure_doc token is NEVER served by
    // the legacy path below: with the master flag off it is unavailable (fail
    // closed, so a password link cannot be read without its password), and
    // with it on it goes to doc-link-serve.js. Every other token is untouched.
    if (tok.purpose === 'secure_doc') {
      if (!secureOn) { errPage(503, 'This link is not available right now. Ask your rep for a fresh one.'); return; }
      await require('./doc-link-serve').serveSecureDoc({
        req, res, db, token, tok, sub, errPage, streamLeadPdf, awaitBriefly,
      });
      return;
    }
    // Our own look at the link, on a browser signed in to this company's CRM, is not a view (viewer-kind.js).
    const staffView = VK.isStaffView(req, tok);
    const gallery = !!(tok.gallery && Array.isArray(tok.gallery.items) && tok.gallery.items.length);
    if (sub || (way && !gallery)) { errPage(400, 'This report link is invalid.'); return; }

    if (gallery) {
      // A photo taken back since the link was made is off the page too. If that can't be read, nothing is shown.
      if (tok.gallery.shared) {
        try { tok.gallery = await require('./photo-set').trim({ db }, String(tok.leadId), tok.gallery); }
        catch (e) { logger.warn('[getSharedReport] shared photos not read', { err: e && e.message }); errPage(503, 'This report is not available right now. Try again in a minute.'); return; }
      }
      await PRG.serve({
        req, res, token, tok, way, errPage, logger, bucket: getStorage().bucket(),
        // The same PDF, under the same checks as below. Opening it is not a second view.
        servePdf: async () => {
          const path = typeof tok.storagePath === 'string' ? tok.storagePath : '';
          const fail = RENDER_PATH_RE.test(path) ? await streamLeadPdf(res, tok, token, path, { csp: PDF_ONLY_CSP })
            : { code: 404, msg: 'This report is no longer available.' };
          if (fail) errPage(fail.code, fail.msg);
        },
        onOpen: async () => {
          if (staffView) return;
          const writes = [db.doc(`report_share_tokens/${token}`).update({
            viewedAt: FieldValue.serverTimestamp(), viewCount: FieldValue.increment(1),
          }).catch(() => {})];
          if (tok.leadId && !DV.isPreviewBot(req.get('user-agent'))) {
            writes.push(EVA.recordEstimateView(db, {
              leadId: String(tok.leadId), ownerUid: tok.ownerUid || null, source: 'review_link',
              title: 'Report opened 👀', body: (tok.customerName || 'Your customer') + ' opened the report you sent.',
            }).catch(() => {}));
          }
          await awaitBriefly(writes);
        },
      });
      return;
    }

    // Viewed stamp. R4-10 (2026-10-06): awaited briefly before the response
    // (awaitBriefly) so Cloud Run's post-response CPU throttle can't drop it.
    const pendingWrites = [];
    if (!staffView) pendingWrites.push(db.doc(`report_share_tokens/${token}`).update({
      viewedAt: FieldValue.serverTimestamp(),
      viewCount: FieldValue.increment(1),
    }).catch(() => {}));

    // A lead-scoped document is a PDF in Storage, not inline HTML.
    //
    // The bytes are STREAMED through this function rather than redirecting to a
    // freshly signed Storage URL. A redirect would hand the viewer a credential
    // that outlives the token: it keeps working after the link is revoked or
    // expires, it is forwardable on its own, and where IAM signBlob is
    // unreachable (render-pdf.js:625) the only URL available to redirect to is
    // the never-expiring download-token one — which would make "expires in 30
    // days" a false statement on the email this function sends. Streaming keeps
    // the token as the only credential and every load re-checks it, which is the
    // posture the header of this file already claims ("the homeowner never reads
    // Firestore/Storage directly").
    //
    // It also means pdf-renders/ needs no public Storage rule: the admin SDK
    // bypasses storage.rules entirely. That is deliberate — gating pdf-renders/
    // is its own queued task, and this path must not pre-empt it by requiring
    // the objects to be client-readable.
    if (tok.kind === 'lead_document') {
      const path = typeof tok.storagePath === 'string' ? tok.storagePath : '';
      // A render (pdf-renders/) or, since 2026-10-03, an estimate PDF Jo
      // attached and sent for review (docs/{owner}/{leadId}_… upload or a
      // documents/{uid}/{leadId}/… filed PDF) — still pinned to the TOKEN's
      // lead. estimate-send-logic.js isServableLeadDocPath.
      if (!RENDER_PATH_RE.test(path) && !ESL.isServableTokenPath(tok)) {
        errPage(404, 'This report is no longer available.'); return;
      }
      // "They opened it" (2026-10-03): stamp lead.lastViewedAt + the ONE
      // estimate_viewed alert, throttled per lead per 6h. A link preview
      // (iMessage fetches the link the moment Jo texts it) is not an open.
      if (!staffView && tok.leadId && !DV.isPreviewBot(req.get('user-agent'))) {
        pendingWrites.push(EVA.recordEstimateView(db, {
          leadId: String(tok.leadId), ownerUid: tok.ownerUid || null, mergedFromLeadId: tok.mergedFromLeadId, companyId: tok.companyId, source: 'review_link',
          what: tok.docLabel || tok.filename || '',
        }).catch(() => {}));
        // A bare PDF runs no script of ours: the view log gets the open, not the time (J-129).
        pendingWrites.push(VL.serverOpen(db, { surface: 'pdf', token, tok, label: tok.docLabel || tok.filename || '', req }));
      }
      await awaitBriefly(pendingWrites);
      // R3-4 (2026-10-06): PDF ONLY, re-checked on EVERY view. The mint path
      // checks the type once, but the object can be overwritten afterwards
      // (a documents/ upload is client-writable HTML), and serving its
      // current Content-Type put tenant HTML on our origin. So: refuse
      // unless the stored type is application/pdf AND the bytes start with
      // %PDF; read both off ONE generation so a swap between the check and
      // the stream is not served; and always send a fixed application/pdf
      // with nosniff and a sandbox CSP (PDF_ONLY_CSP).
      const fail = await streamLeadPdf(res, tok, token, path, { csp: PDF_ONLY_CSP });
      if (fail) errPage(fail.code, fail.msg);
      return;
    }

    // The report HTML is stored inline on the report doc (saveReport). Read it
    // via the admin SDK — the /reports rule is owner-only, so the homeowner can
    // never read it directly; only this token-gated function can.
    let html = '';
    try {
      const repSnap = await db.doc(`reports/${tok.reportId}`).get();
      if (!repSnap.exists) { errPage(404, 'This report is no longer available.'); return; }
      html = repSnap.data().html || '';
    } catch (e) {
      logger.error('[getSharedReport] report fetch failed', { token: token.slice(0, 6), err: e.message });
      errPage(500, 'We could not load this report right now. Please try again shortly.'); return;
    }
    if (!html) { errPage(404, 'This report has no content to display.'); return; }

    // "They opened it", as for a PDF above.
    if (!staffView && tok.leadId && !DV.isPreviewBot(req.get('user-agent'))) {
      pendingWrites.push(EVA.recordEstimateView(db, {
        leadId: String(tok.leadId), ownerUid: tok.ownerUid || null, mergedFromLeadId: tok.mergedFromLeadId, companyId: tok.companyId, source: 'review_link',
        title: 'Report opened 👀', body: (tok.customerName || 'Your customer') + ' opened the report you sent.',
      }).catch(() => {}));
      pendingWrites.push(VL.serverOpen(db, { surface: 'report', token, tok, label: 'Inspection report', req }));
    }
    await awaitBriefly(pendingWrites);
    res.status(200)
      .set('Content-Type', 'text/html; charset=utf-8')
      .set('X-Robots-Tag', 'noindex, nofollow')
      .set('Cache-Control', 'no-store')
      .set('Content-Security-Policy', SHARED_REPORT_CSP)
      .set('X-Content-Type-Options', 'nosniff')
      .set('Referrer-Policy', 'no-referrer')
      .send(html);
  }
);

module.exports = exports;
