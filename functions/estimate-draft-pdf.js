'use strict';
/**
 * estimate-draft-pdf.js: the PDF preview of a bot's DRAFT estimate (J-110, 2026-12-29).
 *
 * GET /api/draft-estimate-pdf?d=<draft>&t=<token>. The link comes from the draft_estimate_pdf tool: one random token
 * per draft, only its hash is stored, good for 30 minutes and 20 opens. It stops working the moment the draft is
 * changed, tossed, used or withdrawn, the key is revoked or loses its permission, or bots are paused. Every refusal
 * is the same short page, so a guess learns nothing.
 *
 * It renders with the same template and Chromium as every estimate PDF (render-pdf.js), with nothing to sign, and
 * stamps DRAFT on every page. Nothing is stored: the bytes go out once and are gone.
 */
const { onRequest } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { enforceRateLimit } = require('./integrations/upstash-ratelimit');
const E = require('./estimate-draft-logic');
const L = require('./agent-mcp-logic');

const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const STAMP = 'DRAFT - NOT APPROVED - FOR REVIEW ONLY';

/** DRAFT across every page, and a line at the top. Bytes in, bytes out; the library is passed in so a test can run it. */
async function stampDraft(bytes, lib) {
  const doc = await lib.PDFDocument.load(bytes);
  const bold = await doc.embedFont(lib.StandardFonts.HelveticaBold);
  const orange = lib.rgb(0.741, 0.341, 0.157); // #BD5728
  doc.getPages().forEach((page) => {
    const { width, height } = page.getSize();
    const big = 150, w = bold.widthOfTextAtSize('DRAFT', big), a = Math.PI / 4;
    page.drawText('DRAFT', { x: width / 2 - (w / 2) * Math.cos(a) + (big / 3) * Math.sin(a), y: height / 2 - (w / 2) * Math.sin(a) - (big / 3) * Math.cos(a), size: big, font: bold, color: orange, opacity: 0.13, rotate: lib.degrees(45) });
    const sw = bold.widthOfTextAtSize(STAMP, 9);
    page.drawRectangle({ x: (width - sw) / 2 - 8, y: height - 20, width: sw + 16, height: 15, color: lib.rgb(1, 1, 1), opacity: 0.92, borderColor: orange, borderWidth: 0.75 });
    page.drawText(STAMP, { x: (width - sw) / 2, y: height - 15.5, size: 9, font: bold, color: orange });
  });
  doc.setTitle('DRAFT estimate, not approved');
  return Buffer.from(await doc.save());
}

function gone(res) {
  res.status(404).type('text/plain').send('This draft preview is no longer available. Ask for a new one.');
}

async function handle(req, res, deps) {
  const d = deps || {};
  const db = (d.db || getFirestore)();
  res.set('Cache-Control', 'no-store, private');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Content-Type-Options', 'nosniff');
  if (process.env.AGENT_MCP_DISABLED === 'true') return gone(res);
  if (req.method !== 'GET') { res.set('Allow', 'GET'); return res.status(405).end(); }
  const id = String((req.query && req.query.d) || ''), token = String((req.query && req.query.t) || '');
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(token)) return gone(res);
  const rl = await (d.enforceRateLimit || enforceRateLimit)('draftEstimatePdf', id, 40, 3600000).catch(() => ({ allowed: false }));
  if (rl && rl.allowed === false) return res.status(429).type('text/plain').send('Too many tries. Wait a few minutes.');
  const ref = db.doc('agent_inbox/' + id);
  const now = Date.now();
  // Checked and counted together, so the open limit holds when two people tap at once.
  const item = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const it = s.exists ? s.data() : null;
    if (!E.linkOk(it, token, now)) return null;
    const ks = await tx.get(db.doc('agent_keys/' + String(it.preview.key).replace(/[^a-f0-9]/g, '')));
    const k = ks.exists ? ks.data() : null;
    if (!k || k.companyId !== it.companyId || k.botId !== it.botId || !E.keyMayDraft(k, k.companyId === NBD_OWNER_UID)) return null;
    const [st, fl] = [await tx.get(db.doc('agent_settings/' + it.companyId)), await tx.get(db.doc('feature_flags/global'))];
    const settings = st.exists ? st.data() || {} : {};
    if (settings.enabled === false || L.pauseDecision({ settings, flags: fl.exists ? fl.data() : null, platform: L.keyPlatform(k), botId: k.botId })) return null;
    tx.update(ref, { 'preview.opens': Number(it.preview.opens || 0) + 1 });
    return it;
  });
  if (!item) return gone(res);
  try {
    const R = d.render || require('./render-pdf');
    const { html, company, tmplCfg, docNumber } = await R.buildDocHtml('estimate', JSON.parse(item.preview.payloadJson), item.companyId);
    const pdf = await stampDraft(await R.htmlToPdf(html, company, tmplCfg, docNumber), d.pdfLib || require('pdf-lib'));
    res.set('Content-Disposition', 'inline; filename="DRAFT-estimate.pdf"');
    return res.status(200).type('application/pdf').send(pdf);
  } catch (e) {
    logger.error('[draftEstimatePdf] render failed', { msg: e && e.message });
    return res.status(500).type('text/plain').send('The preview could not be made just now. Try again in a minute.');
  }
}

// 2GiB: Chromium, the same as renderPdf. Scales to zero.
exports.draftEstimatePdf = onRequest(
  { region: 'us-central1', invoker: 'public', maxInstances: 2, concurrency: 1, timeoutSeconds: 60, memory: '2GiB' },
  (req, res) => handle(req, res)
);
exports._internal = { handle, stampDraft, STAMP };
