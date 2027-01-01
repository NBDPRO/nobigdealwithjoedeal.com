/**
 * functions/deal-acceptance.js — Close Board deal acceptance (1a)
 *
 * Lets a rep share a Close Board deal room with a homeowner who can pick a
 * tier, sign, and ACCEPT remotely (no login) — and have that acceptance
 * actually recorded. Previously the deal-room's ACCEPT button was a
 * console.log stub (the success overlay showed but nothing persisted).
 *
 * Mirrors the audited remote-signing.js / portal.js token model:
 *   - deal_accept_tokens/{token} is admin-SDK only (firestore.rules)
 *   - token = 24 chars over a 32-char no-confusable alphabet (~120 bits),
 *     infeasible to brute-force against the per-IP rate limit
 *   - 30-day server-checked expiry (a company setting); SINGLE-USE (burned atomically on accept)
 *
 * Exports:
 *   createDealAcceptToken (onCall)    — rep mints a token for a deal they own
 *                                       (the deal-room HTML must already be in
 *                                       Storage at deal_rooms/<uid>/<id>.html)
 *   getDealRoom           (onRequest) — /deal/<token> → serves that HTML,
 *                                       same-origin, with the token injected
 *   submitDealAcceptance  (onRequest) — homeowner POSTs token + tier + signature
 *                                       → burns the token, records the acceptance
 *                                       on the deal, notifies the rep
 *
 * Served first-party via hosting rewrites (/deal/** + /api/deal-accept) so the
 * accept POST is same-origin — NOT cross-origin from a raw Storage URL (which
 * would be CORS-blocked). Mirrors the /share/** → shareSSR pattern.
 *
 * Security exception: getDealRoom + submitDealAcceptance are NOT App-Check or
 * Firebase-auth gated — that's the whole point of a no-login accept link.
 * Compensating controls: unguessable token + 30-day expiry + single-use burn
 * + per-IP rate limit + server-side tier-price snapshot + signature size cap.
 */
'use strict';

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { FieldValue, Timestamp, getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
// The clause block (flag docClauseSetV1) is stored on the deal_accept_tokens doc: the set is about 60 KB of HTML at most,
// so 300 KB leaves the 1 MiB Firestore document limit far away.
const CLAUSE_BLOCK_MAX = 300000;
const { callableRateLimit, assertNotViewer } = require('./shared');
const { spineAfterDealAccept } = require('./job-spine');
const DV = require('./deal-view-logic');
const ESL = require('./estimate-send-logic');
const ThursdayGate = require('./thursday-video-gate');
const EVA = require('./estimate-view-alert');
const PO = require('./path-owner');
const VK = require('./viewer-kind');
const DP = require('./deal-packet-logic');
const { reencodePhoto } = require('./photo-reencode');
const KyLaw = require('./ky-insurance-law');
const CW = require('./cancel-window');
const { awaitBriefly } = require('./await-briefly');
const PAS = require('./portal-after-signing');
const SWK = require('./signed-work');
// The only link the refusal page may carry: our own homeowner portal.
const PORTAL_LINK_RE = /^https:\/\/nobigdealwithjoedeal\.com\/pro\/portal\.html\?token=[A-Za-z0-9]{10,64}$/;

const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];
const DEAL_URL_BASE = 'https://nobigdealwithjoedeal.com/deal/';
const SUBMIT_PATH = '/api/deal-accept'; // same-origin hosting rewrite → submitDealAcceptance
const READ_PATH = '/api/deal-read';     // same-origin hosting rewrite → dealRoomReadPing (2026-10-02)
const QUESTION_PATH = '/api/quote-question'; // same-origin hosting rewrite → sendPortalMessage ("Ask a question", quote-question.js, 2026-12-22)
const PREQUAL_PATH = '/api/deal-prequal'; // same-origin hosting rewrite → dealPrequalStarted ("Check my rate", 2026-10-15)

// Five tiers since 2026-10-02 (Jo): Economy and Beyond join Good/Better/Best.
// Same order as docs/pro/js/estimate-config.js TIER_ORDER.
const VALID_TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
// A deal past acceptance. Every Text / Email / Copy on the Close Board mints a
// fresh token and the older ones stay pending, so a deal commonly has several
// live links. Before 2026-09-28 only the TOKEN's status was checked: after the
// homeowner accepted on one link, merely opening another regressed the deal to
// 'viewed' (off the signed list, out of booked revenue), and submitting it
// overwrote the accepted tier, price and signature and re-notified the rep.
// The DEAL's status is now the gate at all three entry points.
const DONE_STATUSES = ['accepted', 'signed', 'scheduled'];

// The deal-room page is TENANT-AUTHORED HTML (the rep's client uploads it to
// Storage) served on the main domain. The site-wide Hosting CSP already bars
// inline script, but it still allows every same-origin script ('self') and
// form posts anywhere — so a crafted deal room could load the CRM's own JS on
// our origin or post a fake login form off-site. This policy is enforced on
// top of it (security batch 2026-10-03): the ONE script the page needs
// (deal-room.js, by exact path; since 2026-12-22 also quote-question.js, which
// getDealRoom adds, by the same rule), XHR/beacon only to our own /api endpoints,
// no forms, no framing, no <base>. Not `sandbox`: an opaque origin would turn
// the same-origin ACCEPT POST into a CORS request and break acceptance.
const DEAL_ROOM_SCRIPT_URLS = [
  'https://nobigdealwithjoedeal.com/pro/deal-room.js',
  'https://www.nobigdealwithjoedeal.com/pro/deal-room.js',
  'https://nobigdeal-pro.web.app/pro/deal-room.js',
  'https://nobigdealwithjoedeal.com/pro/js/quote-question.js',
  'https://www.nobigdealwithjoedeal.com/pro/js/quote-question.js',
  'https://nobigdeal-pro.web.app/pro/js/quote-question.js',
].join(' ');
// NBD deals only (2026-10-05): the "A video from Thursday" card script, by
// the same exact-path rule, plus same-origin media for its video + WebVTT
// captions. Every other tenant's deal room keeps the policy above unchanged,
// so a tenant page cannot pull NBD's card in by itself.
const THURSDAY_SCRIPT_URLS = [
  'https://nobigdealwithjoedeal.com' + ThursdayGate.DEAL_ROOM_SCRIPT_PATH,
  'https://www.nobigdealwithjoedeal.com' + ThursdayGate.DEAL_ROOM_SCRIPT_PATH,
  'https://nobigdeal-pro.web.app' + ThursdayGate.DEAL_ROOM_SCRIPT_PATH,
].join(' ');
function dealRoomCsp(withThursday) {
  const scripts = withThursday ? DEAL_ROOM_SCRIPT_URLS + ' ' + THURSDAY_SCRIPT_URLS : DEAL_ROOM_SCRIPT_URLS;
  return [
    "default-src 'none'",
    'script-src ' + scripts,
    'script-src-elem ' + scripts,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    ...(withThursday ? ["media-src 'self'"] : []),
    "connect-src 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    DEAL_ROOM_SANDBOX,
  ].join('; ');
}

// R3-4 deal-room note (2026-10-06): the tenant page is also served with the
// `sandbox` directive. allow-same-origin is REQUIRED — without it the page gets
// an opaque origin and the ACCEPT POST to /api/deal-accept turns into a CORS
// request (checked in Chrome: with it, location.origin and the POST's Origin
// stay ours). allow-scripts runs deal-room.js (script-src above still limits
// WHICH script); allow-modals is its alert() on a failed submit;
// allow-popups(+escape) keeps the target=_blank reviews / financing links;
// allow-top-navigation-to-custom-protocols keeps tel:/sms:. NOT granted:
// forms, top-navigation, downloads, pointer-lock — and the sandbox also turns
// off <meta http-equiv=refresh>, which stripDealRoomHtml removes anyway.
const DEAL_ROOM_SANDBOX = 'sandbox allow-scripts allow-same-origin allow-modals allow-popups'
  + ' allow-popups-to-escape-sandbox allow-top-navigation-to-custom-protocols';

// Tenant-authored deal-room HTML loses every <meta http-equiv> (refresh =
// open redirect, a page-level CSP/Set-Cookie/etc.) and every <base> (rewrites
// where relative links and the ACCEPT POST go) before it is served. Our own
// injected tags are <meta name=…> and are added after this runs.
// 2026-12-02 (Reg Z 12 CFR 1026.24(d), Joe: drop the monthly payment): deal pages
// uploaded before that day carry a baked-in "Estimated payment: $X-$Y/mo"
// line under each tier (the client no longer writes it); it is cut here so
// deal links already sent stop showing a payment figure too.
function stripDealRoomHtml(html) {
  return String(html || '')
    .replace(/<meta\b[^>]*?\bhttp-equiv\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<div class="tier-monthly">[^<]*<\/div>\s*<div class="tier-monthly-note">[^<]*<\/div>/g, '');
}
// A page another company made before 2026-12-22 can carry NBD's own Acorn
// dealer link and the "Your NBD Rep" stand-in (close-board.js no longer writes
// either for them). Neither is theirs, so neither is served on their page.
function stripNbdFromTenantPage(html) {
  return String(html)
    .replace(/<div class="section-title">Financing Options<\/div>/g, '<div class="section-title">Payment</div>')
    .replace(/<div class="finance-disc">[^<]*<\/div>\s*<a class="check-rate-btn"[^>]*>[^<]*<\/a>\s*<div class="check-rate-note">[^<]*<\/div>/g, '')
    .replace(/Your rep Your NBD Rep\b/g, 'Your rep')
    .replace(/>Your NBD Rep</g, '>Your rep<')
    .replace(/\bYour NBD Rep\b/g, 'your rep');
}
// The page prints the date the DEAL was made to run until; a refreshed or
// re-sent link runs later, so the homeowner read a date that had passed on a
// link that works. The served page (and the signed record) prints this link's
// own last day, in the company's time zone.
function restampValidUntil(html, tok) {
  const ms = tok && tok.expiresAt && tok.expiresAt.toMillis ? tok.expiresAt.toMillis() : NaN;
  if (!Number.isFinite(ms)) return html;
  const opts = { month: 'short', day: 'numeric', year: 'numeric' };
  const day = new Date(ms).toLocaleDateString('en-US', Object.assign({ timeZone: tok.timeZone || KyLaw.resolveTimeZone(null) }, opts));
  return String(html).replace(/(This estimate is valid until )[^<]*/g, (_m, lead) => lead + day);
}
const DEAL_ROOM_CSP = dealRoomCsp(false);
// Shown on the deal page beside the signature (deal-room.js prints the same
// words) and stored with the acceptance when the homeowner ticks it.
const DEAL_CONSENT_TEXT = 'I agree to sign electronically. My electronic signature is the legal equivalent of my handwritten signature.';
const ALREADY_ACCEPTED_MSG = 'This deal has already been accepted — your rep will reach out to confirm your installation.';

// 32-char no-confusable alphabet (no 0/O, 1/I/L) — same as portal.js / remote-signing.js.
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function mintToken() {
  const bytes = require('crypto').randomBytes(24);
  let s = '';
  for (const b of bytes) s += TOKEN_ALPHABET[b % TOKEN_ALPHABET.length];
  return s;
}
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// ═══════════════════════════════════════════════════════════════
// createDealAcceptToken — rep mints a single-use accept token.
// ═══════════════════════════════════════════════════════════════
exports.createDealAcceptToken = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 20,
    memory: '256MiB',
  },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    // 2026-09-25 (decision B): a viewer is read-only — no deal-room accept
    // link minted, even for a deal the viewer owns (the owner check below).
    assertNotViewer(request.auth.token);
    // A compromised rep session could otherwise mint tokens in a loop.
    await callableRateLimit(request, 'createDealAcceptToken', 30, 60_000);

    const d = request.data || {};
    const dealId = typeof d.dealId === 'string' ? d.dealId : null;
    if (!dealId || !/^[A-Za-z0-9_-]{6,64}$/.test(dealId)) {
      throw new HttpsError('invalid-argument', 'A valid dealId is required');
    }

    const db = getFirestore();
    // Owner-scope: the rep must own the deal (or be platform admin).
    const dealSnap = await db.doc(`deal_rooms/${dealId}`).get();
    if (!dealSnap.exists) throw new HttpsError('not-found', 'Deal not found');
    const deal = dealSnap.data();
    const isAdmin = request.auth.token.role === 'admin';
    if (deal.userId !== uid && !isAdmin) throw new HttpsError('permission-denied', 'Not your deal');
    if (DONE_STATUSES.includes(deal.status)) {
      throw new HttpsError('failed-precondition', 'This deal is already accepted — no new link needed.');
    }

    // The deal's company: the minting owner's own claim (never the client-
    // written deal.companyId) — an admin minting someone else's deal falls
    // back to the deal's fields.
    const claimCo = request.auth.token && typeof request.auth.token.companyId === 'string' ? request.auth.token.companyId : '';
    const ownerCompanyId = deal.userId === uid ? (claimCo || uid) : (deal.companyId || deal.userId);
    const { token, expiresAt, ttlDays, choices } = await mintDealLink(db, { uid, dealId, deal, ownerCompanyId, mintedBy: uid, sender: { uid, token: request.auth.token }, pick: d.validThrough, separateWork: d.separateWork });

    logger.info('[createDealAcceptToken] minted', { dealId, ttlDays });
    // integrations/sms.a2pApproved (default false): while the Twilio number is
    // not A2P-registered a server text is accepted and never delivered, so the
    // Close Board sends the link from Jo's own phone instead (close-board.js).
    let a2pApproved = false;
    try {
      const s = await db.doc('integrations/sms').get();
      a2pApproved = ESL.smsA2pApproved(s.exists ? s.data() : null)
        && await require('./messaging-controls').a2pServerTextsAllowed(db, s.exists ? s.data() : null);
    } catch (_) { /* default: phone */ }
    return Object.assign({ token, acceptUrl: DEAL_URL_BASE + token, expiresAt: expiresAt.toMillis(), ttlDays, a2pApproved }, choices ? { choices } : {});
  }
);

/**
 * Mint a deal's accept link, after every check a link must pass: the lead is
 * the deal owner's, the estimate can be tied to it, the packages it can be
 * rebuilt at, the attic acknowledgment, the clause set and the contract gaps.
 * The ONE way a deal link is made: the Close Board's first send
 * (createDealAcceptToken above) and the CRM's "Fresh link" (estimate-send.js
 * freshEstimateLink) both come here, so a refreshed link is checked like the
 * first one. The caller has already decided who may act on the deal and
 * refused an accepted one.
 *   o = { uid, dealId, deal, ownerCompanyId, mintedBy, sender, pick?, save? }
 *     sender { uid, token } of the person sending, for the price floor (quote-floor.js)
 *     pick  the last day the rep picked, 'YYYY-MM-DD'; the quote takes it as its date
 *     uid   whose settings the checks read (the deal's owner on a refresh)
 *     save  (ref, doc, expiresAt) => Promise, to write the token together
 *           with other documents; default: the token alone
 * → { token, expiresAt: Timestamp, ttlDays }; throws HttpsError on a refusal.
 */
async function mintDealLink(db, o) {
  const { uid, dealId, deal, ownerCompanyId } = o;
  // deal_rooms.leadId is client-written and unbound by the rules: the
  // accepted deal writes to that lead (cancelBy, install date, tier, job
  // stage), so it must be the deal owner's lead (or their company's). A
  // lead that no longer exists is dropped, never carried.
  let leadId = null;
  let leadPrimaryEstimateId = null;
  let leadDocData = null;   // the lead as this one read saw it (the attic gate below reads no lead of its own: review 3, item 4)
  if (deal.leadId != null && deal.leadId !== '') {
    if (typeof deal.leadId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(deal.leadId)) {
      throw new HttpsError('failed-precondition', 'This deal is linked to an invalid lead.');
    }
    const leadSnap = await db.doc(`leads/${deal.leadId}`).get();
    if (leadSnap.exists) {
      if (!CW.leadBelongsTo(leadSnap.data(), { ownerUid: deal.userId, companyId: ownerCompanyId })) {
        throw new HttpsError('permission-denied', 'This deal is linked to a lead you do not own.');
      }
      leadId = deal.leadId;
      leadPrimaryEstimateId = (leadSnap.data() || {}).primaryEstimateId || null;
      leadDocData = leadSnap.data() || {};
    }
  }

  // The interactive deal-room HTML must already be uploaded to Storage by
  // the client (uploadDealPage → deal_rooms/<uid>/<dealId>.html). We serve
  // THAT, not arbitrary HTML.
  const htmlPath = `deal_rooms/${deal.userId}/${dealId}.html`;

  // Snapshot the tier prices server-side so the recorded acceptance price
  // can't be tampered with via the (unauthenticated) accept payload.
  const tiers = deal.tiers || {};
  const tierPrices = {};
  VALID_TIERS.forEach((t) => { tierPrices[t] = Number(tiers[t] && tiers[t].price) || 0; });

  // The version of the estimate this link is issued at (review R6-2-5, Jo
  // 2026-10-07): a re-save after this moves the fingerprint, and
  // submitDealAcceptance refuses the old price (signed-price.js
  // checkDealPrice). Only the deal owner's own estimate counts.
  let estimateId = null;
  let estimateFingerprint = null;
  let dealEstimate = null;   // the deal's own estimate (the deal owner's), for the attic gate when there is no lead
  let teammateEstimate = false;
  if (typeof deal.estimateId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(deal.estimateId)) {
    try {
      const es = await db.doc(`estimates/${deal.estimateId}`).get();
      const est = es.exists ? (es.data() || {}) : null;
      if (est && est.deleted !== true && est.userId === deal.userId) {
        estimateId = deal.estimateId;
        dealEstimate = est;
        estimateFingerprint = require('./customer-estimate-rows').pricedFingerprint(est);
      } else if (est && est.deleted !== true && typeof est.companyId === 'string' && est.companyId !== '' && est.companyId === ownerCompanyId) {
        teammateEstimate = true;   // a same-company teammate's estimate (a manager's deal room, 2026-12-10): see below
      }
    } catch (e) { logger.warn('[createDealAcceptToken] estimate read failed', { msg: e && e.message }); }
  }
  // Team access (2026-12-10): a manager can now open and save a rep's estimate, and the builder then makes a deal room that is the
  // manager's OWN. A link is bound only to an estimate the deal's owner made, so this one would go out with no estimate on it: no
  // price check at acceptance and the accepted package never reaching the rep's estimate. Refuse it plainly instead (outside the
  // try above, which logs and moves on); Send for Signature, which does bind to the estimate, is the path that works.
  if (teammateEstimate) {
    throw new HttpsError('failed-precondition', 'This estimate belongs to a teammate, so a deal link made here would not be tied to it (no price check, and the accepted package would not reach their estimate). Use Send for Signature, or ask the estimate\'s owner to send the deal link.');
  }

  // The customer already signed for this kind of work: the rep says whether this is separate (signed-work.js).
  if (leadId && estimateId) {
    const overlap = await SWK.refusalAtSend(db, { leadId, lead: leadDocData, ownerUid: deal.userId, estimateId, separateWork: o.separateWork, by: o.mintedBy || uid });
    if (overlap) throw new HttpsError('failed-precondition', overlap, { overlap: true });
  }

  // Only the packages the estimate can be REBUILT at are offered (review
  // R6-2-3, Jo 2026-10-07): a line-item estimate's rows are priced at the
  // rep's tier, so it offers that tier plus the tiers the builder stored
  // rows for (deal-accepted-tier.js offerableTierPrices); any other package
  // is snapshotted at 0, which submitDealAcceptance refuses as unpriced.
  // The estimate is the one the acceptance will land on — the deal's, else
  // the lead's primary (deal-accepted-tier.js applyAcceptedTier; after a
  // merge, the first customer's: dealFirstEstimateId) — and only the deal
  // owner's. A read failure leaves the prices as they are: the
  // acceptance re-checks inside its transaction (tierOffered).
  const leadCompany = String((leadDocData && (leadDocData.companyId || leadDocData.userId)) || '');
  const mergeStamp = await PO.dealLinkStamp(db, deal, leadId, leadCompany);
  {
    const okEst = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
    let offerEstId = okEst(deal.estimateId) ? deal.estimateId : (okEst(leadPrimaryEstimateId) ? leadPrimaryEstimateId : null);
    if (!okEst(deal.estimateId) && mergeStamp.mergedFromLeadId) {
      try { offerEstId = await dealFirstEstimateId(db, (ref) => ref.get(), Object.assign({ leadId }, mergeStamp), leadCompany); }
      catch (e) { offerEstId = null; logger.warn('[createDealAcceptToken] first customer read failed', { msg: e && e.message }); }
    }
    let offered = null;
    if (offerEstId) {
      try {
        const os = await db.doc(`estimates/${offerEstId}`).get();
        const oe = os.exists ? (os.data() || {}) : null;
        if (oe && oe.deleted !== true && oe.userId === deal.userId) {
          Object.assign(tierPrices, require('./deal-accepted-tier').dealTierPrices(tierPrices, oe));
          offered = oe;
        }
      } catch (e) { logger.warn('[createDealAcceptToken] offerable-tier read failed', { msg: e && e.message }); }
    }
    // The company's own price floor and house minimum, on every package this link offers: a rep or manager
    // cannot send under them (quote-floor.js).
    // Two options and no pick: there is no price to offer yet (two-option-gate.js).
    const twoGate = require('./two-option-gate');
    if (twoGate.isOpen(offered)) throw new HttpsError('failed-precondition', twoGate.NOT_PICKED);
    if (offered) {
      const floorMsg = await require('./quote-floor').refusalAtSend(db, {
        est: offered, sender: o.sender, companyId: ownerCompanyId, tiers: VALID_TIERS.filter((t) => tierPrices[t] > 0),
      });
      if (floorMsg) throw new HttpsError('failed-precondition', floorMsg);
    }
  }

  // Review 2026-11-18 (finding 5): the page this link serves is digested and archived NOW, so the
  // acceptance evidence is read from this token and never from a live Storage read after the fact
  // (the rep can re-upload the page, or Storage can fail, between sending and accepting).
  // A page that cannot be read leaves the digest null with a reason code, never a guess.
  let pageSha256 = null;
  let pageArchivePath = null;
  let pageArchiveReason = null;
  let pbuf = null;
  try {
    [pbuf] = await getStorage().bucket().file(htmlPath).download();
    pageSha256 = require('crypto').createHash('sha256').update(pbuf).digest('hex');
  } catch (e) {
    pbuf = null; pageSha256 = null; pageArchiveReason = 'page_unreadable_at_mint';
    logger.warn('[createDealAcceptToken] page unreadable at mint', { dealId, msg: e && e.message });
  }

  // Review 2 (2026-11-18), item 3: accepting this page is signing the contract, so with the flag on for
  // the rep the same pre-send gap check as every other path runs HERE, on the page as it stands now
  // (price from the offerable tiers, address and name from the lead / deal, entity and mailing address
  // from the company profile, a leftover [Placeholder] in the page). An incomplete page is refused and
  // no link is minted; a flag or page that cannot be read fails closed. Flag off: unchanged. The
  // acceptance (submit) is unchanged.
  const DE = require('./doc-evidence');
  // Phase 3 (flag docAtticAckV1, strict read; Q72): the deal page is how a Kentucky insurance contract is accepted, so a
  // re-roof link is not minted until the signed attic form (or a recorded owner override) exists. A deal with no resolvable lead
  // is gated from its own estimate and refused when it has neither (finding 4, below). A read that fails refuses, never passes.
  {
    const AG = require('./attic-gate');
    // Review 3 (item 4): this block reads NO lead of its own. The lead the mint already read above is used, so with the flag off the
    // mint does exactly what it did before the attic gate existed (no extra read, no new way to fail); a failed read of the flag
    // or of the estimates and overrides inside decide() still refuses, below.
    const atticLead = leadId && leadDocData ? leadDocData : {};
    // Review 2026-11-18 (finding 4): deal_rooms.leadId is client-written, so a deal with no resolvable lead is NOT ungated. The
    // tenant owner's flag is read from the minting owner's company; the scope comes from the deal's own estimate; and a deal
    // that resolves neither a lead nor an estimate is refused (fail closed) while the flag is on.
    if (await DE.atticGateOn(db, uid, leadId ? atticLead : { companyId: ownerCompanyId }, HttpsError)) {
      // Review 2 (2026-11-18), item 1: deal.leadId and deal.estimateId are written by the rep. A leadId that resolves to no lead in this
      // tenant (it was dropped above) would leave the gate to read only the rep's chosen estimate, and an estimate that is not the
      // lead's own would let a re-roof be classified from a different job. Under the flag both are refused, never dropped.
      if (deal.leadId != null && deal.leadId !== '' && !leadId) {
        throw new HttpsError('failed-precondition', 'This deal is linked to a customer that could not be found, so the attic acknowledgment cannot be checked. Link the deal to the customer, then send it. Nothing was sent.');
      }
      if (leadId && estimateId && estimateId !== atticLead.primaryEstimateId && !(dealEstimate && dealEstimate.leadId === leadId)) {
        throw new HttpsError('failed-precondition', 'This deal\'s estimate is not one of this customer\'s estimates, so the attic acknowledgment cannot be checked. Use the customer\'s own estimate, then send it. Nothing was sent.');
      }
      let dec;
      try { dec = await AG.decide(db, leadId || '', atticLead, { estimate: dealEstimate || undefined, estimateId: estimateId || undefined, requireResolved: !leadId }); }
      catch (_) { throw new HttpsError('unavailable', 'Could not check the attic acknowledgment just now. Nothing was sent. Try again in a moment.'); }
      if (!dec.satisfied) throw new HttpsError('failed-precondition', dec.message);
    }
  }
  // Flag docClauseSetV1 (default off): the clause set this deal page carries. The token keeps what was minted.
  const clauseOn = await DE.clauseFlagForGate(db, uid, HttpsError);
  let clauseSetV1 = null;
  if (clauseOn || await DE.flagForGate(db, uid, HttpsError)) {
    if (!pbuf) throw new HttpsError('unavailable', 'Could not read the deal page to check it. Nothing was sent. Try again in a moment.');
    let leadData = {};
    if (leadId) { try { const ls = await db.doc(`leads/${leadId}`).get(); leadData = ls.exists ? (ls.data() || {}) : {}; } catch (_) { leadData = {}; } }
    let profile = {};
    try { const cp = await db.doc(`companyProfile/${ownerCompanyId}`).get(); if (cp.exists) profile = cp.data() || {}; } catch (_) { profile = {}; }
    const bestTier = Math.max.apply(null, [0].concat(VALID_TIERS.map((t) => tierPrices[t])));
    const dealAddress = leadData.address || deal.address || deal.customerAddress || deal.propertyAddress || '';
    const dealOwner = deal.customerName || [leadData.firstName, leadData.lastName].filter(Boolean).join(' ') || leadData.name || '';
    let cs = null;
    if (clauseOn) {
      cs = DE.buildClauseSetFor(HttpsError, KyLaw, leadData, {}, profile, ownerCompanyId, {
        ownerNames: dealOwner, propertyAddress: dealAddress, date: KyLaw.formatDay(KyLaw.todayIn(KyLaw.resolveTimeZone(profile))),
      }, DE.printedByRef(KyLaw, pbuf.toString('utf8'))); // by-reference clauses are listed only when the stored page carries them
      const csHtml = DE.clauseSetHtml(cs);
      // The block rides on the token (a Firestore doc, 1 MiB at most): refuse an absurd one instead of failing at write.
      if (csHtml.length > CLAUSE_BLOCK_MAX) throw new HttpsError('failed-precondition', 'The clause set is too large to attach to this link.');
      // sha256 of exactly what getDealRoom injects: getDealRoom re-checks it before serving, and the acceptance evidence records it.
      clauseSetV1 = { version: cs.clauseSetVersion, refs: cs.refs.slice(), html: csHtml, variant: cs.variant, sha256: DE.sha256Hex(csHtml) };
    }
    const gaps = DE.serverContractGaps({
      type: 'proposal', html: pbuf.toString('utf8') + (clauseSetV1 ? clauseSetV1.html : ''), lead: leadData, profile, tenantKey: ownerCompanyId, KyLaw,
      priceCents: bestTier > 0 ? Math.round(bestTier * 100) : null,
      address: dealAddress,
      homeownerName: dealOwner,
      clauseConfigMissing: cs ? cs.missing : [],
    });
    if (gaps.length) throw new HttpsError('failed-precondition', DE.describeGaps(gaps));
  }

  if (pbuf) {
    try {
      pageArchivePath = htmlPath.replace(/(.html?)?$/i, '') + '.minted-' + Date.now() + '.html';
      await getStorage().bucket().file(pageArchivePath).save(pbuf, { contentType: 'text/html', resumable: false });
    } catch (e) {
      pageArchivePath = null; pageArchiveReason = 'archive_save_failed';
      logger.warn('[createDealAcceptToken] page archive failed', { dealId, msg: e && e.message });
    }
  }

  const now = Date.now();
  // The link ends on the rep's pick, or the quote's own last day (Joe,
  // 2026-12-28). Only a deal with no quote behind it uses the company setting
  // (companyProfile/{tenant}.salesLinks.dealLinkDays, 1–90, default 30).
  let ttlDays = ESL.DEAL_LINK_DEFAULT_DAYS;
  let timeZone = null;   // the company's own, for the date the page prints (restampValidUntil)
  try {
    const cp = await db.doc(`companyProfile/${deal.companyId || ownerCompanyId}`).get();
    ttlDays = ESL.dealLinkDays(cp.exists ? cp.data() : null);
    timeZone = KyLaw.resolveTimeZone(cp.exists ? cp.data() : null);
  } catch (e) { logger.warn('[createDealAcceptToken] link-days read failed', { msg: e && e.message }); }
  const end = require('./esign-logic').linkEnd({ nowMs: now, days: ttlDays, est: dealEstimate, pick: o.pick, timeZone });
  if (end.refuse) throw new HttpsError('failed-precondition', end.refuse, end.ended ? { quoteEnded: end.ended } : undefined);
  if (end.setDay) await require('./esign-io').setQuoteDay(db, estimateId, dealEstimate, end.setDay);
  ttlDays = end.days;
  const expiresAt = Timestamp.fromMillis(end.ms);
  const token = mintToken();

  // Add-ons and colors the rep offers on this page (deal-choices.js), frozen
  // with every total worked out from the estimate this link is issued at.
  let choices = null;
  if (deal.choices) {
    try {
      const depositConfig = dealEstimate
        ? await require('./deal-accepted-tier').tenantDepositConfig(db, { get: (ref) => ref.get() }, leadDocData, dealEstimate) : undefined;
      choices = require('./deal-choices').forLink({
        choices: deal.choices, est: dealEstimate, lead: leadDocData, leadId, estimateId, ownerUid: deal.userId, deal, tierPrices, depositConfig,
      });
    } catch (e) {
      logger.error('[createDealAcceptToken] add-ons and colors skipped', { dealId, msg: e && e.message });
      choices = { choicesV1: null, report: { addOns: 0, colors: 0, blocked: 'error' } };
    }
  }

  const tokenDoc = {
    dealId,
    ownerUid: deal.userId,
    companyId: ownerCompanyId,
    leadId,
    ...mergeStamp,
    customerName: String(deal.customerName || '').slice(0, 120),
    htmlPath,
    pageSha256, pageArchivePath, pageArchiveReason,
    ...(clauseSetV1 ? { clauseSetV1 } : {}),
    tierPrices,
    estimateId,
    estimateFingerprint,
    ...(choices && choices.choicesV1 ? { choicesV1: choices.choicesV1 } : {}),
    status: 'pending',
    mintedBy: o.mintedBy || uid,
    mintedAt: FieldValue.serverTimestamp(),
    expiresAt,
    timeZone,
  };
  const tokenRef = db.doc(`deal_accept_tokens/${token}`);
  await SWK.showAgain(db, estimateId, dealEstimate);
  if (o.save) await o.save(tokenRef, tokenDoc, expiresAt);
  else await tokenRef.set(tokenDoc);
  // The page carries the estimate's cover note, so the note has gone out: locked from here (firestore.rules coverNoteOk).
  if (dealEstimate && dealEstimate.coverNote && dealEstimate.coverNoteSentId !== estimateId) {
    await db.doc(`estimates/${estimateId}`).update({ coverNoteSentId: estimateId }).catch((e) => logger.warn('[createDealAcceptToken] cover note not locked', { msg: e && e.message }));
  }
  return Object.assign({ token, expiresAt, ttlDays }, choices ? { choices: choices.report } : {});
}

// ═══════════════════════════════════════════════════════════════
// getDealRoom — /deal/<token> → serve the interactive deal-room HTML.
// ═══════════════════════════════════════════════════════════════
exports.getDealRoom = onRequest(
  {
    region: 'us-central1',
    maxInstances: 40,
    concurrency: 40,
    timeoutSeconds: 15,
    memory: '256MiB',
  },
  async (req, res) => {
    const errPage = (code, msg, linkUrl, linkText) => {
      // An optional https link under the message (the homeowner's portal on
      // an already-signed job) — escaped, and only our own portal page.
      const link = (typeof linkUrl === 'string' && PORTAL_LINK_RE.test(linkUrl))
        ? `<p style="margin-top:18px"><a href="${escHtml(linkUrl)}" style="display:inline-block;background:#BD5728;color:#fff;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:10px">${escHtml(linkText || 'Open your project page')}</a></p>`
        : '';
      res.status(code).set('Content-Type', 'text/html; charset=utf-8').set('X-Robots-Tag', 'noindex, nofollow')
        // Neutral <title> — this error/edge page (invalid / expired /
        // already-accepted) is served for EVERY tenant's /deal/<token> link, so
        // it must never assert NBD's identity on a stranger tenant's customer-
        // facing tab / link-preview. Matches the neutral-error pattern of the
        // sibling SSR surfaces (report-sharing.js 'Inspection Report',
        // share-ssr.js 'Link unavailable').
        .send(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Deal</title><body style="font-family:system-ui,-apple-system,sans-serif;background:#0f1115;color:#e5e7eb;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px"><div><div style="font-size:44px">🤝</div><p style="max-width:420px;line-height:1.6;font-size:16px">${escHtml(msg)}</p>${link}</div></body>`);
    };
    // token is the last path segment: /deal/<token>
    const m = (req.path || '').match(/\/deal\/([A-Za-z0-9]{10,64})\/?$/);
    const token = m ? m[1] : '';
    if (!token) { errPage(400, 'This deal link is invalid.'); return; }
    // Per-IP rate limit — stops token brute-forcing.
    if (!(await httpRateLimit(req, res, 'dealroom-get:ip', 30, 60_000))) return;

    const db = getFirestore();
    const tokSnap = await db.doc(`deal_accept_tokens/${token}`).get();
    if (!tokSnap.exists) { errPage(404, 'This deal link is invalid.'); return; }
    const tok = tokSnap.data();
    if (tok.expiresAt && tok.expiresAt.toMillis && tok.expiresAt.toMillis() < Date.now()) {
      errPage(410, 'This deal link has expired. Ask your rep for a fresh one.'); return;
    }
    if (tok.status !== 'pending') {
      errPage(410, 'This deal has already been accepted — your rep will reach out to confirm your installation.'); return;
    }
    // A rep can delete a deal room after minting its accept link (Close Board
    // "Remove" doesn't touch deal_accept_tokens). Without this check, the
    // fire-and-forget stamp below RECREATES deal_rooms/{dealId} via set(merge)
    // on a doc that no longer exists — a stale link brings a removed deal back
    // to life just by being opened.
    const dealRoomSnap = await db.doc(`deal_rooms/${tok.dealId}`).get();
    if (!dealRoomSnap.exists) {
      errPage(410, 'This deal is no longer available. Ask your rep for an update.'); return;
    }
    // Accepted through a sibling link: this one must not regress the deal to
    // 'viewed' or offer a second acceptance (see DONE_STATUSES).
    if (DONE_STATUSES.includes((dealRoomSnap.data() || {}).status)) {
      errPage(410, ALREADY_ACCEPTED_MSG); return;
    }
    // Signed by ANY path (homeowner money audit M5, 2026-10-07): a deal link
    // for an estimate that was already e-signed — or accepted in a sibling
    // deal room — still loaded and took a second signature after the job was
    // paid in full. Refused here, with the way to the homeowner's portal.
    let signedRefusal = null;
    try {
      signedRefusal = await dealRefusal(db, (ref) => ref.get(), tok, dealRoomSnap.data() || {});
    } catch (e) { logger.warn('[getDealRoom] signed check failed', { msg: e && e.message }); }
    if (signedRefusal) {
      const portalUrl = await portalUrlForLead(db, tok, dealRoomSnap.data() || {});
      if (signedRefusal.code === 'not_shared') { errPage(signedRefusal.status, signedRefusal.message, portalUrl, 'Open your project page'); return; }
      errPage(signedRefusal.status, signedRefusal.message + (portalUrl
        ? ' Your project page has your paperwork, your payments and what is due.'
        : ' Your rep can send you a link to your project page.'), portalUrl, 'Open your project page');
      return;
    }

    // Fire-and-forget viewed stamps (do not gate the response). update(), not
    // set(merge) — the doc is confirmed to exist above, and update() throws
    // (caught below) instead of silently recreating it if it's deleted in the
    // narrow window between that check and this write.
    //
    // Views (2026-10-02, "opened 3 times, 12 min"): a link-preview fetcher
    // (iMessage, Messenger, Slack…) opens the link the moment it is texted —
    // it gets the page but counts as nothing and pings no one.
    const isBot = DV.isPreviewBot(req.get('user-agent'));
    // Nor does our own look, on a browser signed in to this company's CRM (viewer-kind.js).
    const countsAsView = !isBot && !VK.isStaffView(req, tok, dealRoomSnap.data());
    // R4-10 (2026-10-06): started here, awaited (briefly) just before the
    // response — after it, Cloud Run throttles the CPU and the view alert
    // (whose 6h throttle is already claimed) could be lost.
    const pendingWrites = [];
    if (countsAsView) {
      pendingWrites.push(db.doc(`deal_accept_tokens/${token}`).update({ viewedAt: FieldValue.serverTimestamp() }).catch(() => {}));
      pendingWrites.push(db.doc(`deal_rooms/${tok.dealId}`).update({ status: 'viewed', viewedAt: FieldValue.serverTimestamp(),
        viewCount: FieldValue.increment(1), lastViewedAt: FieldValue.serverTimestamp() }).catch(() => {}));
      pendingWrites.push(notifyDealView(db, tok, dealRoomSnap.data() || {}).catch((e) => logger.warn('[getDealRoom] view notify failed', { msg: e && e.message })));
    }

    let html = '';
    try {
      const [buf] = await getStorage().bucket().file(tok.htmlPath).download();
      html = buf.toString('utf8');
      // The digest of the stored page a HUMAN was just served (a link-preview bot does not count),
      // kept on the token: the acceptance evidence reads it from here. Best-effort.
      if (!isBot) {
        pendingWrites.push(db.doc(`deal_accept_tokens/${token}`).update({
          servedPageSha256: require('crypto').createHash('sha256').update(buf).digest('hex'),
          servedPageAt: FieldValue.serverTimestamp(),
        }).catch(() => {}));
      }
    } catch (e) {
      logger.error('[getDealRoom] html fetch failed', { token: token.slice(0, 6), err: e.message });
      errPage(500, 'We could not load this deal right now. Please try again shortly.'); return;
    }
    // The Notice of Right to Cancel on the page is dated today — the day the
    // homeowner reads and signs it — not the day the rep made the link.
    try { html = KyLaw.restampCancelPacket(html, new Date()); } catch (_) { /* serve as stored */ }
    html = restampValidUntil(stripDealRoomHtml(html), tok);
    if (!ThursdayGate.isNbdTenant(tok.companyId || tok.ownerUid)) html = stripNbdFromTenantPage(html);
    // Clause set v1 (minted onto the token under flag docClauseSetV1): flag off = no field = the page as stored.
    if (tok.clauseSetV1 && typeof tok.clauseSetV1.html === 'string') {
      const DEc = require('./doc-evidence');
      // A block that no longer matches the digest minted with it is never shown (fail closed).
      if (!tok.clauseSetV1.sha256 || DEc.sha256Hex(tok.clauseSetV1.html) !== tok.clauseSetV1.sha256) {
        logger.error('[getDealRoom] clause block digest mismatch', { token: token.slice(0, 6) });
        errPage(500, 'We could not load this deal right now. Please try again shortly.'); return;
      }
      html = DEc.injectClauseBlock(html, tok.clauseSetV1.html);
    }

    // Packet (2026-10-04): a FULL packet's inspection photos go in where the
    // page left its marker, each one at /deal/<token>/photo/<n> (getDealPhoto
    // below — token-checked, EXIF-stripped). A paperwork packet, or a full
    // one with nothing servable, just loses the marker. The uploaded page
    // never carries a photo URL itself. deal-packet-logic.js has the rules.
    let photoItems = [];
    try { photoItems = await packetPhotoItems(db, tok, dealRoomSnap.data() || {}); }
    catch (e) { logger.warn('[getDealRoom] packet photos skipped', { msg: e && e.message }); photoItems = []; }
    html = DP.injectPhotos(html, { token, packet: (dealRoomSnap.data() || {}).packet, items: photoItems });

    // Inject the token + same-origin submit endpoint so the page's ACCEPT
    // button can record the acceptance. The deal-room's submitDeal() reads
    // window.__NBD_DEAL_TOKEN / __NBD_DEAL_SUBMIT_URL. Injected before </head>.
    // Meta tags FIRST: the hosting-layer CSP (script-src-elem 'self' ...,
    // script-src-attr 'none') blocks the legacy inline <script> inject, so
    // token + submit URL never reached the page and the customer's ACCEPT
    // was inert. deal-room.js (external, CSP-allowed) reads the metas. The
    // inline script is kept as a fallback for any serving path without the
    // strict CSP (it is simply ignored where the CSP applies). Tokens are
    // hex, but escape for the attribute anyway.
    const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const withThursday = ThursdayGate.isNbdTenant(tok.companyId || tok.ownerUid);
    const inject = `<meta name="nbd-deal-token" content="${escAttr(token)}">`
      + `<meta name="nbd-deal-submit" content="${escAttr(SUBMIT_PATH)}">`
      + `<meta name="nbd-deal-read" content="${escAttr(READ_PATH)}">`
      + `<meta name="nbd-deal-prequal" content="${escAttr(PREQUAL_PATH)}">`
      // "Ask a question" / "Request a change": only where there is a customer to file it on.
      + (tok.leadId ? `<meta name="nbd-quote-question" content="${escAttr(QUESTION_PATH)}"><script src="/pro/js/quote-question.js?v=1" defer></script>` : '')
      + `<script>window.__NBD_DEAL_TOKEN=${JSON.stringify(token)};window.__NBD_DEAL_SUBMIT_URL=${JSON.stringify(SUBMIT_PATH)};</script>`
      // Add-ons and colors offered on this link (a data block, not a script).
      + (tok.choicesV1 ? require('./deal-choices').pageBlock(tok.choicesV1) : '')
      // NBD deals only: the Thursday card marker + script (empty otherwise).
      + (withThursday ? ThursdayGate.DEAL_ROOM_INJECT : '');
    html = html.includes('</head>') ? html.replace('</head>', inject + '</head>') : inject + html;

    await awaitBriefly(pendingWrites);
    res.status(200)
      .set('Content-Type', 'text/html; charset=utf-8')
      .set('X-Robots-Tag', 'noindex, nofollow')
      .set('Cache-Control', 'no-store')
      .set('Content-Security-Policy', withThursday ? dealRoomCsp(true) : DEAL_ROOM_CSP)
      .set('X-Content-Type-Options', 'nosniff')
      .set('Referrer-Policy', 'no-referrer')
      .send(html);
  }
);

// ═══════════════════════════════════════════════════════════════
// submitDealAcceptance — homeowner accepts → burn token + record.
// ═══════════════════════════════════════════════════════════════
exports.submitDealAcceptance = onRequest(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    maxInstances: 40,
    concurrency: 40,
    timeoutSeconds: 20,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'dealaccept-submit:ip', 20, 60_000))) return;

    const b = req.body || {};
    const token = typeof b.token === 'string' ? b.token : '';
    const tier = typeof b.tier === 'string' ? b.tier : '';
    const signature = typeof b.signature === 'string' ? b.signature : '';
    // financing is a numeric index from the client (-1 = pay in full). Coerce
    // to a number or null — never persist free-text from the unauthenticated
    // wire (defends a future renderer against a stored-XSS payload here).
    const financing = Number.isFinite(Number(b.financing)) ? Number(b.financing) : null;
    const scheduledDate = typeof b.scheduledDate === 'string' ? b.scheduledDate.slice(0, 40) : '';
    // The CURRENT price the homeowner confirmed after a stale-price refusal
    // (R6-2-5) — a number or null; the server compares it with its own.
    const confirmPrice = (b.confirmPrice != null && Number.isFinite(Number(b.confirmPrice))) ? Number(b.confirmPrice) : null;

    // Add-ons and color ticked on the page: ids and a name only. The prices are
    // the server's (deal-choices.js).
    const hasPicks = b.color != null || (b.addOns != null && !(Array.isArray(b.addOns) && !b.addOns.length));
    const picks = hasPicks ? require('./deal-choices').readPicks(b) : { ids: [], color: '', shownTotalCents: null };
    if (!picks) { res.status(400).json({ error: 'Those choices could not be read. Refresh the page and try again.' }); return; }

    // Charset-validate the token BEFORE it becomes a Firestore doc-path segment
    // — a '/' would otherwise make db.doc() throw an uncaught 500. Mirrors
    // getDealRoom's [A-Za-z0-9]{10,64} check.
    if (!/^[A-Za-z0-9]{10,64}$/.test(token)) { res.status(400).json({ error: 'Invalid link' }); return; }
    if (!VALID_TIERS.includes(tier)) { res.status(400).json({ error: 'Please choose a package first' }); return; }
    // Signature is a canvas PNG dataURL — require it and allow ONLY base64 body
    // chars after the prefix (blocks a "><svg ...> attribute breakout if a
    // future rep-facing view ever renders it). Size-capped (a drawn signature
    // is tens of KB; anything huge is abuse).
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature) || signature.length < 200) {
      res.status(400).json({ error: 'A signature is required' }); return;
    }
    if (signature.length > 600 * 1024) { res.status(413).json({ error: 'Signature too large' }); return; }

    // ESIGN evidence (2026-10-04, BoldSign retired — "Sign on this phone" is
    // the in-house signing path for Kentucky insurance jobs): who signed from
    // where, on what device, whether they ticked the consent the page shows
    // (deal-room.js), and a digest of the signature itself. Recorded in the
    // SAME transaction as the acceptance. The consent text is the server's
    // own copy — never free text from the wire.
    // ip and how it was derived (review 2026-11-18, finding 10) come from the one shared reader.
    let ip = null;
    let ipSource = null;
    try {
      const rl = require('./integrations/upstash-ratelimit');
      ip = rl.clientIp(req) || null;
      ipSource = ip ? (typeof rl.clientIpInfo === 'function' ? rl.clientIpInfo(req).source : 'unreported') : null;
    } catch (_) { ip = null; ipSource = null; }
    // The reader's "no usable address" literal is not evidence: null with ipSource 'unknown', as doc-evidence.js does.
    if (!ip || ip === 'unknown') { ip = null; ipSource = 'unknown'; }
    const baseEvidence = {
      at: Date.now(),
      ip,
      ipSource,
      ua: String((typeof req.get === 'function' && req.get('user-agent')) || '').slice(0, 300) || null,
      consent: b.consent === true,
      consentText: b.consent === true ? DEAL_CONSENT_TEXT : null,
      // The tick is the page's own checkbox, sent in the request body: the server cannot see it.
      // Recorded as what it is (review 2026-11-18, finding 6); acceptance behaviour is unchanged.
      consentSource: 'client_asserted',
      signatureSha256: require('crypto').createHash('sha256').update(signature, 'utf8').digest('hex'),
      // Evidence parity (2026-11-18): the clause-set version in force when they accepted.
      clauseSetVersion: require('./doc-evidence').CLAUSE_SET_VERSION,
    };

    const db = getFirestore();
    const tokRef = db.doc(`deal_accept_tokens/${token}`);

    // ATOMIC single-use burn + record: flip pending → accepted AND write the
    // deal_rooms acceptance in the SAME transaction, so a homeowner's
    // "accepted" can never diverge from the CRM's deal-room state. Before
    // 2026-09-14 these were two separate writes — the token burn committed
    // unconditionally inside the transaction, then a second, non-transactional
    // deal_rooms.set() ran in a try/catch that only logger.warn'd on failure.
    // A same-request Firestore hiccup on that second write left the token
    // permanently burned (single-use — it can never be replayed) while
    // deal_rooms still read the pre-acceptance state: the homeowner saw
    // "accepted", the rep's Close Board still said draft, and nothing
    // anywhere reported an error. Folding both writes into one transaction
    // removes the failure window instead of trying to detect and revert it —
    // Firestore transactions commit all writes together or none at all, so
    // there is no state where the token is burned but the deal isn't recorded.
    let info;
    try {
      info = await db.runTransaction(async (tx) => {
        const snap = await tx.get(tokRef);
        if (!snap.exists) { const e = new Error('nf'); e._http = 404; e._msg = 'Invalid link'; throw e; }
        const t = snap.data();
        // Built fresh on EVERY attempt (review 2, item 10): a contention retry re-runs this callback, and a field
        // set on an earlier attempt (priceChangedFrom) must not survive into the one that commits.
        const evidence = Object.assign({}, baseEvidence);
        if (t.status === 'accepted') return repeatOrDone(await tx.get(db.doc(`deal_rooms/${t.dealId}`)), tier, baseEvidence, picks);
        if (t.expiresAt && t.expiresAt.toMillis && t.expiresAt.toMillis() < Date.now()) {
          const e = new Error('exp'); e._http = 410; e._msg = 'This deal link has expired.'; throw e;
        }
        if (t.status !== 'pending') throw alreadyDone(LINK_USED_MSG);
        // Same resurrection hazard as getDealRoom: a rep can delete the deal
        // room after minting this token (Close Board "Remove" doesn't touch
        // deal_accept_tokens). Reading the doc inside the transaction means
        // Firestore retries this whole transaction if it's deleted concurrently,
        // so this check can't be raced by a delete landing after it runs.
        const dealRoomRef = db.doc(`deal_rooms/${t.dealId}`);
        const dealRoomSnap = await tx.get(dealRoomRef);
        if (!dealRoomSnap.exists) {
          const e = new Error('gone'); e._http = 410; e._msg = 'This deal is no longer available. Ask your rep for an update.'; throw e;
        }
        // Already accepted through a sibling link — never overwrite the
        // recorded tier / price / signature (see DONE_STATUSES). Inside the
        // transaction, so two links submitted at once can't both win.
        if (DONE_STATUSES.includes((dealRoomSnap.data() || {}).status)) throw alreadyDone(ALREADY_ACCEPTED_MSG);
        const estLeadId = await refuseIfSigned(db, tx, t, dealRoomSnap.data() || {}); // signed elsewhere (audit M5)
        const after = await afterMerge(db, tx, t, dealRoomSnap.data() || {}, estLeadId);
        const price = (t.tierPrices && t.tierPrices[tier]) || 0;
        // A package with no price on this deal is refused, never recorded as a
        // $0 acceptance (a tier the rep didn't price, or a link minted before
        // the tier existed).
        if (!(price > 0)) {
          const e = new Error('unpriced'); e._http = 400; e._msg = 'That package isn’t priced on this deal. Choose another or ask your rep.'; throw e;
        }
        // A package the estimate can't be rebuilt at is refused (review
        // R6-2-3, Jo 2026-10-07): a line-item estimate takes only its own tier
        // and the tiers it stored rows for — whatever the page offered (a link
        // minted before this rule, or a hand-made deal's typed prices).
        const offerEst = await acceptanceEstimate(db, tx, t, dealRoomSnap.data() || {}, after.company);
        if (offerEst && !require('./deal-accepted-tier').tierOffered(offerEst, tier)) {
          const e = new Error('not_offered'); e._http = 400;
          e._msg = 'That package isn’t available on this estimate. Choose the package your estimate shows, or ask your rep for an updated page.';
          throw e;
        }
        // Add-ons are priced again here, from the estimate as it stands now.
        const chosen = hasPicks ? await checkPicks(db, tx, t, dealRoomSnap.data() || {}, { picks, tier, price, est: offerEst, leadId: after.leadId, ownerUid: after.info.ownerUid || t.ownerUid }) : null;
        // A STALE price is refused (review R6-2-5) — staleDealPrice below.
        const accepted = await staleDealPrice(db, tx, t, dealRoomSnap.data() || {}, tier, price, confirmPrice, after.leadId);
        const acceptedPrice = chosen && chosen.addOns.length ? chosen.price : accepted.price;
        if (accepted.changedFrom != null) evidence.priceChangedFrom = accepted.changedFrom;
        // The page digest comes from the token (finding 5): what the homeowner was last served, else
        // the page as minted, else null with the reason. No Storage read happens after this commits.
        const hex = (v) => (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) ? v : null);
        const served = hex(t.servedPageSha256);
        const minted = hex(t.pageSha256);
        const pageDigest = served || minted;
        evidence.documentSha256 = pageDigest;
        evidence.pageSha256 = pageDigest;
        evidence.documentSha256Source = served ? 'served_at_view' : (minted ? 'minted' : null);
        evidence.documentSha256Reason = pageDigest ? null : (typeof t.pageArchiveReason === 'string' && t.pageArchiveReason ? t.pageArchiveReason : 'no_archive_at_mint');
        evidence.mintedPageSha256 = minted;
        // sha256 of the clause block the homeowner was shown (minted onto the token, re-checked at serve); null when the page carried none.
        evidence.clauseSetSha256 = t.clauseSetV1 ? hex(t.clauseSetV1.sha256) : null;
        evidence.pageChangedSinceMint = !!(served && minted && served !== minted);
        evidence.pagePath = t.htmlPath || null;
        evidence.pageArchivePath = t.pageArchivePath || null;
        // What was picked, as the page worded and priced it when they signed.
        const extras = chosen ? {
          acceptedAddOns: chosen.addOns, acceptedColor: chosen.color || null,
        } : {};
        if (chosen) evidence.picks = { addOns: chosen.addOns.map((a) => ({ id: a.id, name: a.name, detail: a.detail, cents: a.cents })), color: chosen.color || null, colorLine: chosen.colorLine, packagePrice: price, total: acceptedPrice };
        tx.update(tokRef, { status: 'accepted', acceptedAt: FieldValue.serverTimestamp() });
        // update(), not set(merge) — the existence check above means this must
        // modify an existing doc, never create one.
        tx.update(dealRoomRef, {
          status: 'accepted',
          acceptedTier: tier,
          acceptedPrice,
          acceptedFinancing: financing,
          acceptedSignature: signature,
          scheduledInstallDate: scheduledDate || null,
          acceptedAt: FieldValue.serverTimestamp(),
          acceptedVia: 'remote',
          acceptedEvidence: evidence,
          ...after.room,
          ...extras,
        });
        const okEst = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : null);
        return {
          estimateId: okEst(t.estimateId) || okEst((dealRoomSnap.data() || {}).estimateId),
          dealId: t.dealId, ownerUid: t.ownerUid, companyId: t.companyId || null, leadId: t.leadId || null,
          customerName: t.customerName || '', price: acceptedPrice, htmlPath: t.htmlPath || null,
          clauseRefs: t.clauseSetV1 && Array.isArray(t.clauseSetV1.refs) ? t.clauseSetV1.refs : null,
          ...after.info,
          linkExpiry: { expiresAt: t.expiresAt || null, timeZone: t.timeZone || null },
          ...(chosen ? { addOns: chosen.addOns, color: chosen.color, colorLine: chosen.colorLine } : {}),
        };
      });
    } catch (err) {
      if (err && err._http) { res.status(err._http).json(err._json || { error: err._msg }); return; }
      logger.error('[submitDealAcceptance] burn+record txn failed', { msg: err.message });
      res.status(500).json({ error: 'Could not record your acceptance. Try again.' }); return;
    }

    // Recorded the first time: everything below ran then.
    if (info.repeat) { res.status(200).json({ ok: true, repeat: true }); return; }

    // The 3-day right to cancel (2026-10-04): accepting here is signing the
    // contract. The stored page's Notice of Right to Cancel is re-dated to
    // today (the record), and the last day to cancel is recorded on the deal
    // and the lead. Best-effort — the acceptance is already committed.
    const cancelBy = await recordDealCancelWindow(db, info, new Date());

    // The page digest is already in the evidence (read from the token inside the transaction; review
    // 2026-11-18, finding 5): nothing is read from Storage here any more. What is added after the
    // commit is only the clause refs for this property and payment source, best-effort.
    if (info.htmlPath) {
      try {
        // The clauses this property and payment source carry (clause-set.js), read from the lead.
        let stamp = { clauseIds: [] };
        try {
          const ls = info.leadId ? await db.doc(`leads/${info.leadId}`).get() : null;
          stamp = require('./doc-evidence').stampFor(KyLaw, ls && ls.exists ? ls.data() : {}, {}, { refs: info.clauseRefs });
        } catch (_) { /* the version is already on the record; ids are best-effort */ }
        await db.doc(`deal_rooms/${info.dealId}`).update({
          'acceptedEvidence.clauseIds': stamp.clauseIds,
        });
      } catch (e) { logger.warn('[submitDealAcceptance] clause refs failed', { msg: e && e.message }); }
    }

    // The date the homeowner picked is a REQUEST: noted on the customer's
    // timeline and in the alert below, never written to
    // leads/{id}.scheduledDate (the crew date the portal and the calendar
    // read). deal-date-request.js has the rule. Best-effort like the bell:
    // the acceptance is already committed and must not fail on this.
    let askedFor = '';
    let leadFill = 'skipped';   // how the request was noted, for the log below
    try {
      const DDR = require('./deal-date-request');
      askedFor = DDR.requestedDateText(scheduledDate);
      leadFill = await DDR.noteRequestedInstallDate(db, info, scheduledDate, { logger });
    } catch (e) { logger.warn('[submitDealAcceptance] date request note failed', { msg: e && e.message }); }

    // The color they picked → the job (deal-choices.js colorForLead). One the
    // rep already has on file stays, and the alert says so. Best-effort.
    let colorKept = null;
    if (info.color) colorKept = await applyPickedColor(db, info);
    const picked = (info.color || (info.addOns && info.addOns.length)) ? require('./deal-choices').repLine(info.addOns, info.color)
      + (colorKept ? ' You already have ' + colorKept + ' on file, so that was kept. Check which one they want.' : '') : '';

    // Token is burned AND the deal is recorded — both committed together
    // above. Notification is genuinely best-effort: a missing bell doesn't
    // desync any state, so it stays outside the transaction.
    try {
      await db.collection('notifications').add({
        userId: info.ownerUid,
        type: 'deal_accepted',
        leadId: info.leadId,
        title: 'Deal accepted! 🎉',
        message: (info.customerName || 'A customer') + ' accepted the ' + tier.toUpperCase() + ' package'
          + (info.price ? ' ($' + Number(info.price).toLocaleString('en-US') + ')' : '') + '.'
          + picked
          + (askedFor ? ' They asked for ' + askedFor + '. Set the date when you schedule it.' : ''),
        priority: 'high',
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (e) { logger.warn('[submitDealAcceptance] notify failed', { msg: e.message }); }
    try { await require('./customer-action-push').pushCustomerAction(db, { kind: 'deal_accepted', leadId: info.leadId, ownerUid: info.ownerUid, name: info.customerName }); } catch (_) { /* the bell above stands */ }

    // The accepted package → the estimate + job value when the rep had not
    // chosen a tier, else recorded beside it (deal-accepted-tier.js). Best-effort.
    let applied = await require('./deal-accepted-tier').applyAcceptedTier(db, info, tier, info.price, { logger });
    if (info.addOns && info.addOns.length) {
      if (applied === 'error') applied = await require('./deal-accepted-tier').applyAcceptedTier(db, info, tier, info.price, { logger });
      // On another package they wait with it for the rep's "Use it" (recorded-differs).
      if (applied !== 'addons-applied' && applied !== 'recorded-differs') await tellAddOnsNotApplied(db, info);
    }
    // After a merge whose customer or rep could not be proven, the package reached no estimate: its old price must not be locked as signed.
    if (info.merged === true && ['not-owner', 'lead-deleted', 'no-lead', 'error'].includes(applied)) info.packageNotPlaced = true;

    // Job spine (2026-10-03): the homeowner accepted and signed → the job
    // moves to Contract Signed (Service Approved on a repair), forward only.
    // Once per deal; never throws — the acceptance is already committed.
    const spine = await spineAfterDealAccept(db, info, tier);

    // Accepting here is signing the contract: retire the same estimate's open contract links and e-sign envelopes
    // (esign-io.js). Best-effort like the rest: the acceptance is already committed.
    try {
      await require('./esign-io').retireOtherOffers(db, { leadId: info.leadId, estimateId: info.estimateId, before: baseEvidence.at, why: 'contract_signed', by: 'deal room acceptance', reason: 'accepted on deal ' + info.dealId });
    } catch (e) { logger.warn('[submitDealAcceptance] retire older contract links failed', { msg: e && e.message }); }
    await SWK.closeReplaced(db, { leadId: info.leadId, ownerUid: info.estimateOwnerUid || info.ownerUid, by: 'deal room acceptance' }); // after a merge between two reps, both reps' papers

    logger.info('[submitDealAcceptance] accepted', { dealId: info.dealId, tier, leadFill, stageMoved: !!(spine && spine.moved), cancelBy });
    res.status(200).json({ ok: true });
  }
);

/** The 409 for a deal that is already accepted (deal-room.js reads `code`). */
function alreadyDone(msg) {
  const e = new Error('done'); e._http = 409; e._msg = msg; e._json = { error: msg, code: 'already_accepted' };
  return e;
}

const LINK_USED_MSG = 'This deal has already been accepted.';

/**
 * A link that was already accepted on, sent again (2026-12-22): the page
 * re-sends its request when the first answer was lost. The recorded acceptance
 * with this package and this very signature gets a plain yes, and nothing is
 * recorded twice; anything else gets the 409. Asked before the link's expiry,
 * which may pass between the two tries.
 */
function repeatOrDone(roomSnap, tier, evidence, picks) {
  const room = roomSnap && roomSnap.exists ? (roomSnap.data() || {}) : {};
  if (room.acceptedTier === tier && room.acceptedEvidence && room.acceptedEvidence.signatureSha256 === evidence.signatureSha256
    && (!(room.acceptedAddOns || room.acceptedColor || (picks && (picks.ids.length || picks.color))) || require('./deal-choices').samePicks(room, picks || { ids: [], color: '' }))) return { repeat: true };
  throw alreadyDone(LINK_USED_MSG);
}

// ═══════════════════════════════════════════════════════════════
// Add-ons and colors picked on the page (2026-12-25). Rules: deal-choices.js.
// ═══════════════════════════════════════════════════════════════
/** Inside submitDealAcceptance's transaction (reads only). Throws the 409 / 400, or → { addOns, color, colorLine, price }. */
async function checkPicks(db, tx, t, room, o) {
  const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
  const c = { choicesV1: t.choicesV1, picks: o.picks, tier: o.tier, price: o.price, deal: room };
  if (o.picks.ids.length) {
    const DAT = require('./deal-accepted-tier');
    const ls = okId(o.leadId) ? await tx.get(db.doc(`leads/${o.leadId}`)) : null;
    c.lead = ls && ls.exists ? (ls.data() || {}) : null;
    // The acceptance is written to the deal room's estimate: it must still be
    // the one this link was issued for.
    c.est = room.estimateId === t.estimateId ? o.est : null;
    Object.assign(c, { leadId: o.leadId, estimateId: t.estimateId, ownerUid: o.ownerUid, estimateOwnerUid: t.ownerUid });   // o: the kept customer after a merge
    c.fingerprintMoved = !c.est || !t.estimateFingerprint || require('./customer-estimate-rows').pricedFingerprint(c.est) !== t.estimateFingerprint;
    if (c.est) c.depositConfig = await DAT.tenantDepositConfig(db, tx, c.lead, c.est);
  }
  const r = require('./deal-choices').check(c);
  if (r.ok) return r;
  const e = new Error(r.code); e._http = r.code === 'choices_changed' ? 409 : 400; e._msg = r.message; e._json = { error: r.message, code: r.code };
  throw e;
}

/** The picked color onto the lead → the color already on file when that one was kept, else null. Never throws. */
async function applyPickedColor(db, info) {
  if (!info.leadId) return null;
  try {
    return await db.runTransaction(async (tx) => {
      const ref = db.doc(`leads/${info.leadId}`);
      const s = await tx.get(ref);
      const lead = s.exists ? (s.data() || {}) : null;
      if (!lead || lead.deleted === true || !CW.leadBelongsTo(lead, { ownerUid: info.ownerUid, companyId: info.companyId })) return null;
      const r = require('./deal-choices').colorForLead(lead, info.color);
      if (r.patch) tx.update(ref, Object.assign({}, r.patch, { updatedAt: FieldValue.serverTimestamp() }));
      return r.kept;
    });
  } catch (e) { logger.warn('[submitDealAcceptance] color not saved on the customer', { msg: e && e.message }); return null; }
}

/** The add-ons were signed for but could not be put on the estimate: say so, never leave it quiet. */
async function tellAddOnsNotApplied(db, info) {
  try {
    await db.collection('notifications').add({
      userId: info.ownerUid, type: 'deal_accepted', leadId: info.leadId, title: 'Add the add-ons by hand',
      message: (info.customerName || 'A customer') + ' picked add-ons online, but they could not be put on the estimate.'
        + require('./deal-choices').repLine(info.addOns, '') + ' Add them in the estimate builder before you invoice.',
      priority: 'high', read: false, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) { logger.error('[submitDealAcceptance] add-ons not applied and the alert failed', { dealId: info.dealId, msg: e && e.message }); }
}

// ═══════════════════════════════════════════════════════════════
// One signature per job (homeowner money audit M5, 2026-10-07).
// ═══════════════════════════════════════════════════════════════
/**
 * The deal's estimate (the token's estimateId, else the deal room's), read
 * with `get` (plain or transactional), and portal-after-signing.js
 * dealLinkRefusal on it. Another tenant's estimate, or none, never refuses;
 * nor does one on an unrelated customer. An estimate and a link a customer merge
 * put on two records are still one customer's (2026-12-25: the merge moved the
 * estimate, not the link, and a signed estimate took a second signature). That
 * check throws when it cannot be read: nothing is signed on a guess.
 * `seen.estimateLeadId` (when given) is told which customer that estimate names, for afterMerge: it was read here anyway.
 * → { status, code, message } | null
 */
async function alreadySignedRefusal(db, get, t, room, seen) {
  const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
  const estId = okId(t && t.estimateId) ? t.estimateId : (okId(room && room.estimateId) ? room.estimateId : null);
  if (!estId) return null;
  const es = await get(db.doc(`estimates/${estId}`));
  const est = es && es.exists ? (es.data() || {}) : null;
  if (!est || est.userId !== t.ownerUid) return null;
  if (seen && est.deleted !== true) seen.estimateLeadId = est.leadId;
  const refusal = PAS.dealLinkRefusal({ estimate: est });
  if (refusal && t.leadId && est.leadId && est.leadId !== t.leadId
    && !(await PO.dealLinkSameCustomer(db, t, est.leadId, est.companyId))) return null;
  return refusal;
}

/**
 * The same, then the customer's OTHER signatures: the same work signed on another estimate, or an estimate no longer shared.
 * Asked of the customer this acceptance lands on: a link an earlier merge left on the duplicate signs for the KEPT customer
 * (path-owner.js keptDealTarget), and the duplicate it still names has nothing signed on it.
 */
async function dealRefusal(db, get, t, room, seen) {
  const own = seen || {};
  const same = await alreadySignedRefusal(db, get, t, room, own);
  if (same) return same;
  const kept = await PO.keptDealTarget(db, t, room, own.estimateLeadId);
  return SWK.refusal(db, get, Object.assign(SWK.offerOf.deal(t, room), kept ? { leadId: kept.leadId } : {}));
}

/**
 * Inside submitDealAcceptance's transaction: the job was signed by another
 * path (e-sign, a sibling deal room) after this page loaded — the race the
 * getDealRoom check cannot close. Throws the 410 { code: 'already_signed' }.
 * → the customer the deal's estimate names (for afterMerge), or undefined.
 */
async function refuseIfSigned(db, tx, t, room) {
  const seen = {};
  const r = await dealRefusal(db, (ref) => tx.get(ref), t, room, seen);
  if (!r) return seen.estimateLeadId;
  const e = new Error('signed'); e._http = r.status;
  e._msg = r.message + (r.code === 'not_shared' ? '' : ' Your rep can send you a link to your project page.');
  e._json = { error: e._msg, code: r.code };
  throw e;
}

/** The homeowner's existing portal link for this deal's lead, or null (never minted here). */
async function portalUrlForLead(db, tok, room) {
  if (!tok || typeof tok.leadId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(tok.leadId)) return null;
  try {
    // After a merge: the kept customer's links, first the ones this link's own rep made (the merge moved them too), then his rep's.
    const kept = await PO.keptDealTarget(db, tok, room);
    const leadId = kept ? kept.leadId : tok.leadId;
    const qs = await db.collection('portal_tokens').where('leadId', '==', leadId).limit(PAS.TOKEN_READ_LIMIT).get();
    const rows = qs.docs.map((d) => {
      const x = d.data() || {};
      return { id: d.id, leadId: x.leadId, ownerUid: x.ownerUid, purpose: x.purpose,
        expiresAtMs: x.expiresAt && x.expiresAt.toMillis ? x.expiresAt.toMillis() : 0,
        uses: x.uses, maxUses: x.maxUses };
    });
    return PAS.portalUrlFor(rows, leadId, tok.ownerUid, Date.now()) || (kept ? PAS.portalUrlFor(rows, leadId, kept.ownerUid, Date.now()) : null);
  } catch (e) {
    logger.warn('[getDealRoom] portal link lookup failed', { msg: e && e.message });
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════
// A stale deal-room price (review R6-2-5, Jo 2026-10-07).
// ═══════════════════════════════════════════════════════════════
/**
 * Inside submitDealAcceptance's transaction (reads only): may the homeowner
 * accept `tier` at the page's `price`? Refused when the estimate was re-saved
 * after this link was issued (the token's estimateFingerprint moved) or the
 * page's price for this package is no longer the estimate's — the homeowner
 * is answered (409 price_changed) with the CURRENT price and can accept only
 * that one, confirmed (deal-room.js re-asks). Legacy links (no fingerprint)
 * still get the price comparison, via the deal's own estimate.
 * signed-price.js checkDealPrice has the rule.
 * → { ok: true, price, changedFrom? }; throws the 409 otherwise.
 */
/**
 * Inside submitDealAcceptance's transaction (reads only): the estimate this
 * acceptance will land on — the token's / deal's estimate, else the lead's
 * primary (deal-accepted-tier.js applyAcceptedTier picks the same one) — when
 * it is the deal owner's; else null (nothing to check the package against).
 * On a link a merge moved, "the lead" is the customer the link was made for:
 * the kept customer's own primary estimate is another job.
 */
async function acceptanceEstimate(db, tx, t, room, mergedCompany) {
  const hit = await acceptanceEstimateRow(db, tx, t, room, mergedCompany);
  return hit ? hit.est : null;
}

/**
 * The primary estimate of the customer a link was made for, by `get` (plain or transactional), or null. `mergedCompany` (after a merge
 * only) is the company whose trail is asked when that customer has none to give: a duplicate that has left Trash. Used by the mint, to
 * decide what is offered, and by the acceptance, to decide what it lands on: one answer for both.
 */
async function dealFirstEstimateId(db, get, t, mergedCompany) {
  const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
  const leadId = PO.dealLinkFirstLead(t);
  if (!okId(leadId)) return null;
  const ls = await get(db.doc(`leads/${leadId}`));
  const pid = ls.exists ? (ls.data() || {}).primaryEstimateId : null;
  if (okId(pid)) return pid;
  return !ls.exists && mergedCompany ? PO.mergedPrimaryEstimate(db, leadId, mergedCompany) : null;
}

async function acceptanceEstimateRow(db, tx, t, room, mergedCompany) {
  const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
  const estId = okId(t.estimateId) ? t.estimateId : (okId(room.estimateId) ? room.estimateId
    : await dealFirstEstimateId(db, (ref) => tx.get(ref), t, mergedCompany));
  if (!estId) return null;
  const es = await tx.get(db.doc(`estimates/${estId}`));
  const est = es.exists ? (es.data() || {}) : null;
  return (est && est.deleted !== true && est.userId === t.ownerUid) ? { id: estId, est } : null;
}

/**
 * What a customer merge changes about this acceptance (reads only; nothing, and no read, for a customer nobody merged):
 *   leadId  whose deposit rules the current price is quoted by: the kept customer (path-owner.js keptDealTarget), or the link's own
 *   info    laid over the acceptance's info: the kept customer, his rep and company when proven, so the bell, the dates, the package and
 *           the stage are his. estimateOwnerUid stays the link's own rep: the estimate is still that rep's row
 *   room    also written on the deal room, so everything that reads it afterwards (the package, the signed price, the deposit draft) finds
 *           the right customer and estimate: the kept customer when the merge left the room on the duplicate (a room with no company; a
 *           room the rep has since put on somebody else is his to place and stays there),
 *           and the estimate this acceptance was checked against when the room names none (or that there is none: the kept customer's
 *           own primary estimate is another job, and must not be locked as signed or billed a deposit for this one)
 */
async function afterMerge(db, tx, t, room, estLeadId) {
  const kept = await PO.keptDealTarget(db, t, room, estLeadId);
  if (!kept && !t.mergedFromLeadId) return { leadId: t.leadId, info: {}, room: {} };
  const company = (kept || t).companyId || null;
  const out = {};
  if (kept && room.leadId !== kept.leadId && (!room.leadId || [t.leadId].concat(PO.claimsOf(t, t.leadId)).includes(room.leadId))) {
    out.leadId = kept.leadId;
    if (room.leadId) out.mergedFromLeadId = room.leadId;
  }
  if (!room.estimateId) {
    const hit = await acceptanceEstimateRow(db, tx, t, room, company);
    if (hit) out.estimateId = hit.id; else out.noEstimateAfterMerge = true;
  }
  return { leadId: (kept || t).leadId, company, info: Object.assign({ merged: true, estimateOwnerUid: t.ownerUid }, kept || {}), room: out };
}

async function staleDealPrice(db, tx, t, room, tier, price, confirmPrice, leadId) {
  const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
  const estId = okId(t.estimateId) ? t.estimateId : (okId(room.estimateId) ? room.estimateId : null);
  if (!estId) return { ok: true, price };
  const es = await tx.get(db.doc(`estimates/${estId}`));
  const est = es.exists ? (es.data() || {}) : null;
  if (!est || est.userId !== t.ownerUid) return { ok: true, price };
  const accepted = require('./signed-price').checkDealPrice({ est, tier, offeredPrice: price, issuedFingerprint: t.estimateFingerprint || null, confirmPrice });
  if (accepted.ok) return accepted;
  // What is due first at the new price, and whether that is before work begins
  // or at signing — deposit-rule.js on the estimate's inputs and the lead (a
  // Kentucky insurance job stays $0).
  let depositDue = null, depositBeforeWork = false;
  if (accepted.tierPrice != null) {
    let lead = null;
    if (okId(leadId)) { const ls = await tx.get(db.doc(`leads/${leadId}`)); lead = ls.exists ? (ls.data() || {}) : null; }
    try {
      const DAT = require('./deal-accepted-tier');
      const depositConfig = await DAT.tenantDepositConfig(db, tx, lead, est);
      const DR = require('./deposit-rule');
      const f = DAT.retierFields(est, accepted.tierPrice, { lead, depositRule: DR, depositConfig });
      depositDue = Number.isFinite(Number(f.deposit)) ? Number(f.deposit) : null;
      depositBeforeWork = DR.dueBeforeWork(f.depositPlan);
    } catch (_) { depositDue = null; }
  }
  const e = new Error('price_changed'); e._http = 409;
  e._msg = accepted.tierPrice != null
    ? 'Your rep updated this estimate after this page was made. This package is now $'
      + Number(accepted.tierPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      + '. Review the new price, then tap Accept again to agree to it.'
    : 'Your rep updated this estimate after this page was made, and this package needs an updated page. Please ask your rep for the new link.';
  e._json = { error: e._msg, code: 'price_changed', tier, tierPrice: accepted.tierPrice, currentPrices: accepted.currentPrices, depositDue, depositBeforeWork };
  throw e;
}

// ═══════════════════════════════════════════════════════════════
// Deal packet photos (2026-10-04). See deal-packet-logic.js for the rules.
// ═══════════════════════════════════════════════════════════════

/** The servable photos of a full packet → [{ i, caption }] (i = index in packetPhotoIds). */
async function packetPhotoItems(db, tok, room) {
  const ids = DP.packetPhotoIds(room);
  if (!ids.length) return [];
  const snaps = await Promise.all(ids.map((id) => db.doc(`photos/${id}`).get().catch(() => null)));
  const items = [];
  snaps.forEach((s, i) => {
    const p = s && s.exists ? (s.data() || {}) : null;
    if (!DP.checkPacketPhoto(p, { ownerUid: tok.ownerUid, leadId: room.leadId }).ok) return;
    const caption = typeof p.homeownerCaption === 'string' ? p.homeownerCaption : '';
    items.push({ i, caption });
  });
  return items;
}

const MAX_PHOTO_SOURCE_BYTES = 25 * 1024 * 1024;
const DEAL_PHOTO_EDGE = 1600;

/**
 * /deal/<token>/photo/<n> → one inspection photo of that deal's full packet.
 * The link's own token is re-checked on EVERY load (live, pending, not
 * revoked, deal not accepted), so the photo expires with the deal link. The
 * bytes are re-encoded here (EXIF / GPS dropped, orientation baked in) and
 * streamed — the homeowner never gets a Storage URL. Hosting rewrite
 * /deal/{token}/photo/{n} sits before /deal/** in firebase.json.
 */
async function serveDealPhoto(req, res, deps) {
  const d = deps || {};
  const db = d.db || getFirestore();
  const storage = d.storage || getStorage();
  const reencode = d.reencode || reencodePhoto;
  const limit = d.rateLimit || httpRateLimit;
  const nowMs = d.now ? d.now() : Date.now();
  const fail = (code) => {
    res.status(code).set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex, nofollow').end();
  };
  const m = (req.path || '').match(/\/deal\/([A-Za-z0-9]{10,64})\/photo\/(\d{1,2})\/?$/);
  if (!m || Number(m[2]) >= DP.MAX_PACKET_PHOTOS) { fail(404); return; }
  const token = m[1];
  const idx = Number(m[2]);
  if (!(await limit(req, res, 'dealphoto-get:ip', 120, 60_000))) return;

  const tokSnap = await db.doc(`deal_accept_tokens/${token}`).get();
  const tok = tokSnap.exists ? (tokSnap.data() || {}) : null;
  let room = null;
  if (tok && typeof tok.dealId === 'string' && DP.ID_RE.test(tok.dealId)) {
    const rs = await db.doc(`deal_rooms/${tok.dealId}`).get();
    room = rs.exists ? (rs.data() || {}) : null;
  }
  const refusal = DP.linkRefusal(tok, room, nowMs);
  if (refusal) { fail(refusal.status); return; }
  const ids = DP.packetPhotoIds(room); // [] on a paperwork packet
  if (idx >= ids.length) { fail(404); return; }
  const ps = await db.doc(`photos/${ids[idx]}`).get();
  const chk = DP.checkPacketPhoto(ps.exists ? ps.data() : null, { ownerUid: tok.ownerUid, leadId: room.leadId });
  if (!chk.ok) { fail(404); return; }

  // The pipeline's 1600px variant when it exists (smaller to decode), else
  // the original. Either way re-encoded below — never sent as stored.
  let buf = null;
  for (const p of [DP.variantFullPath(chk.path), chk.path]) {
    if (!p) continue;
    try {
      const [b] = await storage.bucket().file(p).download();
      if (b && b.length && b.length <= MAX_PHOTO_SOURCE_BYTES) { buf = b; break; }
    } catch (_) { /* next */ }
  }
  if (!buf) { fail(404); return; }
  let out;
  try { out = await reencode(buf, 'jpeg', { maxEdge: DEAL_PHOTO_EDGE }); }
  catch (e) { logger.warn('[getDealPhoto] re-encode failed', { msg: e && e.message }); fail(404); return; }
  res.status(200)
    .set('Content-Type', 'image/jpeg')
    // private + no-store: no shared or browser cache keeps it past the link.
    .set('Cache-Control', 'private, no-store')
    .set('X-Robots-Tag', 'noindex, nofollow')
    .set('X-Content-Type-Options', 'nosniff')
    .set('Referrer-Policy', 'no-referrer')
    .set('Content-Security-Policy', "default-src 'none'")
    .send(out);
}

exports.getDealPhoto = onRequest(
  {
    region: 'us-central1',
    invoker: 'public',
    maxInstances: 20,
    // sharp decodes a full photo per request — keep a few per instance.
    concurrency: 4,
    timeoutSeconds: 30,
    memory: '1GiB',
  },
  (req, res) => serveDealPhoto(req, res)
);

// For tests only — index.js copies every export, so this one is hidden.
Object.defineProperty(exports, '_packetInternals', {
  enumerable: false,
  value: { packetPhotoItems, serveDealPhoto },
});
// For estimate-send.js freshEstimateLink (hidden for the same reason).
Object.defineProperty(exports, '_mintDealLink', { enumerable: false, value: mintDealLink });

module.exports = exports;

// Re-date the accepted deal page's Notice of Right to Cancel to the signing
// day, store it back (the page IS the signed record), and stamp cancelBy on
// the deal + the lead. Never throws; returns the cancelBy written ('' if none).
// 2026-10-08 (review R4 D9): the re-date is tried twice; cancelBy is ALWAYS
// counted from the signing (never read back from a packet that may still carry
// the generation date), and a re-date that failed flags the deal + the lead
// (cancelPacketStale) so the rep sees it — the acceptance itself stands.
async function recordDealCancelWindow(db, info, when) {
  let rec = KyLaw.signingCancelBy('', when);
  if (info.htmlPath) {
    const file = getStorage().bucket().file(info.htmlPath);
    rec = await CW.redateStoredPacket({
      read: async () => { const [buf] = await file.download(); return buf.toString('utf8'); },
      write: (html) => file.save(Buffer.from(restampValidUntil(html, info.linkExpiry), 'utf8'), { contentType: 'text/html', resumable: false }),
      when, logger, label: '[submitDealAcceptance]',
    });
  }
  // The add-ons and color go into the page on file too: it is the signed record.
  if (info.htmlPath && (info.color || (info.addOns && info.addOns.length))) {
    try {
      const file = getStorage().bucket().file(info.htmlPath);
      const [buf] = await file.download();
      await file.save(Buffer.from(require('./deal-choices').recordBlock(buf.toString('utf8'), info), 'utf8'), { contentType: 'text/html', resumable: false });
    } catch (e) { logger.warn('[submitDealAcceptance] picks not written to the page on file', { msg: e && e.message }); }
  }
  const cancelBy = rec.cancelBy;
  try { await db.doc(`deal_rooms/${info.dealId}`).update(Object.assign({ cancelBy }, CW.staleRecordPatch(rec))); }
  catch (e) { logger.warn('[submitDealAcceptance] deal cancelBy stamp failed', { msg: e && e.message }); }
  await CW.stampLeadCancelBy(db, info.leadId, cancelBy, logger, { ownerUid: info.ownerUid, companyId: info.companyId },
    CW.staleLeadPatch(rec, 'deal_room'));
  return cancelBy;
}

// ═══════════════════════════════════════════════════════════════
// Proposal views (2026-10-02): tell the rep when the homeowner opens the deal
// (first open, then a re-open 6+ h after the last heads-up), and record time
// on page. Rules: deal-view-logic.js.
// ═══════════════════════════════════════════════════════════════
async function notifyDealView(db, tok, room) {
  const now = Date.now();
  let ownerUid = tok.ownerUid || room.userId;
  let leadId = tok.leadId || room.leadId || null;
  // After a customer merge the alert is the kept customer's, for his rep, whether the merge moved this link or an older one left it naming
  // the duplicate (Joe, 2026-12-25; path-owner.js keptDealTarget has the proof). Anything unproven keeps what it always did.
  const kept = await PO.keptDealTarget(db, tok, room);
  if (kept) { leadId = kept.leadId; ownerUid = kept.ownerUid; }
  // Claim the heads-up first so two near-simultaneous opens send one.
  const ref = db.doc(`deal_rooms/${tok.dealId}`);
  const claimed = (ownerUid && DV.shouldNotifyView(room, now)) ? await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !DV.shouldNotifyView(snap.data() || {}, now)) return null;
    tx.update(ref, { lastViewNotifiedAt: FieldValue.serverTimestamp() });
    return snap.data() || {};
  }) : null;
  const viewNumber = (Number((claimed || room).viewCount) || 0) + 1;
  const msg = DV.viewMessage((claimed || room).customerName || room.customerName, viewNumber, (claimed || room).readSeconds);
  // 2026-10-03: ONE "they opened it" alert per lead (estimate_viewed), shared
  // with the portal, the Send-for-review link and remote signing, throttled
  // to once per lead per 6h — and every real open stamps lead.lastViewedAt,
  // claimed or not. A deal with no lead falls through to the bell below.
  if (leadId) {
    await EVA.recordEstimateView(db, { leadId, ownerUid, source: 'deal_room', title: msg.title, body: msg.body, alert: !!claimed });
    return;
  }
  if (!claimed) return;
  await db.collection('notifications').add({
    userId: ownerUid,
    type: 'estimate_viewed',
    leadId: tok.leadId || claimed.leadId || null,
    title: msg.title,
    message: msg.body,
    priority: 'normal',
    read: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  try {
    const push = require('./push-functions');
    await push.sendCustomNotification(ownerUid, msg.title, msg.body, { type: 'estimate_viewed', leadId: '' });
  } catch (e) { logger.warn('[dealView] push failed', { msg: e && e.message }); }
}

exports.dealRoomReadPing = onRequest(
  {
    region: 'us-central1',
    invoker: 'public',
    maxInstances: 20,
    concurrency: 40,
    timeoutSeconds: 10,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'dealread-ping:ip', 60, 60_000))) return;
    // sendBeacon posts text/plain; fetch keepalive posts JSON. Accept both.
    let b = req.body || {};
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { b = {}; } }
    if (Buffer.isBuffer(b)) { try { b = JSON.parse(b.toString('utf8')); } catch (_) { b = {}; } }
    const token = typeof b.token === 'string' ? b.token : '';
    const seconds = DV.clampReadSeconds(b.seconds);
    if (!/^[A-Za-z0-9]{10,64}$/.test(token) || !seconds) { res.status(204).end(); return; }
    if (DV.isPreviewBot(req.get('user-agent'))) { res.status(204).end(); return; }
    const db = getFirestore();
    const tokSnap = await db.doc(`deal_accept_tokens/${token}`).get();
    const tok = tokSnap.exists ? tokSnap.data() : null;
    if (!tok || !tok.dealId || VK.isStaffView(req, tok)) { res.status(204).end(); return; }
    // update() never recreates a removed deal room (same rule as getDealRoom).
    await db.doc(`deal_rooms/${tok.dealId}`).update({ readSeconds: FieldValue.increment(seconds) }).catch(() => {});
    // The same seconds, on the customer's own view log (J-129; off unless VIEW_LOG_ENABLED).
    await require('./view-log').proposalTime(db, { token, tok, viewId: b.visit, seconds, req });
    res.status(204).end();
  }
);

// ═══════════════════════════════════════════════════════════════
// useAcceptedTier — the customer page's "Use it" (review R6-2-4, Jo 2026-10-07)
// ═══════════════════════════════════════════════════════════════
// The homeowner accepted another package in the deal room; the rep adopts it.
// The server re-reads the estimate and rebuilds it at the pick
// (deal-accepted-tier.js applyHomeownerPick: a line-item estimate from its
// stored per-tier rows, or refused 'needs-builder'), then runs the deal
// acceptance through the job spine again so the signed price is stamped and
// the deposit draft is made on the new price. Owner / company admin /
// manager of the estimate only; a viewer is refused. Never sends anything.
exports.useAcceptedTier = onCall(
  {
    region: 'us-central1',
    cors: CORS_ORIGINS,
    enforceAppCheck: true,
    timeoutSeconds: 30,
    memory: '256MiB',
  },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'useAcceptedTier', 20, 60_000);
    const d = request.data || {};
    const estimateId = typeof d.estimateId === 'string' ? d.estimateId : '';
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(estimateId)) throw new HttpsError('invalid-argument', 'A valid estimateId is required');
    const out = await require('./deal-accepted-tier').applyHomeownerPick(getFirestore(), { uid, token: request.auth.token || {}, estimateId }, {
      logger,
      recordJobEvent: require('./job-spine').recordJobEvent,
    });
    if (out.reason === 'not-allowed') throw new HttpsError('permission-denied', 'Not your estimate');
    if (out.reason === 'error') throw new HttpsError('internal', 'Could not apply the package. Try again.');
    // 'needs-builder' / 'price-moved' / 'nothing-pending' are answers, not
    // errors: the chip tells the rep what to do instead.
    return { ok: out.ok === true, reason: out.reason, price: out.price != null ? out.price : null };
  }
);
