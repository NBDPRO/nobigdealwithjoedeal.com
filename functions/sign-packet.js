/**
 * functions/sign-packet.js: several papers signed in one sitting from one link (ADD-05, 2026-12-29).
 *
 * Firestore flag `contractPacket` (default OFF, per person) for making one; a packet already sent keeps working.
 *
 * A packet is only a LIST. Each paper in it is an ordinary signing link of remote-signing.js: its own
 * doc_sign_tokens row, minted by the same function with every send check it has today, served by getSignDocument and
 * signed through submitSignature, so each paper keeps its own signature, digest, evidence, signed copy and
 * cancellation notice. Nothing here signs, and one signature never reaches a second paper.
 *
 *   sign_packets/{packetToken} (admin SDK only) { leadId, ownerUid, papers: [{ docId, token, name, required }],
 *     status: 'open' | 'complete' | 'ended', expiresAt, endedAs, endedWhy, ... }
 *
 *   createSignPacket (onCall)    the lead's owner picks 2 to 8 papers already on the customer; returns one link.
 *                                No email is sent: the rep shows, texts or copies the link.
 *   getSignPacket    (onRequest) the signing page asks what is in the packet and what is left.
 *   endPacket / afterPaper       called by remote-signing.js: a paper's link was turned off or replaced (every unsigned
 *                                paper of the packet ends with it; signed ones are untouched), or a paper was signed.
 *
 * What is signed is read from the papers' own links and rows every time, never from the packet's own word.
 */
'use strict';

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { Timestamp, FieldValue, getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
const { callableRateLimit, assertNotViewer } = require('./shared');
const DE = require('./doc-evidence');
const CW = require('./cancel-window');
const ESL = require('./esign-logic');
const L = require('./sign-packet-logic');

const FLAG = 'contractPacket';
const PACKET_URL_BASE = 'https://nobigdealwithjoedeal.com/pro/sign.html?packet=';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
// Lazy: remote-signing.js requires this file from inside its handlers.
const signing = () => require('./remote-signing')._packet;

/** Every paper's link and document row, read with `get` (a transaction's, or a plain read). */
async function readPapers(db, packet, get) {
  const out = [];
  for (const p of packet.papers || []) {
    const t = await get(db.doc(`doc_sign_tokens/${p.token}`));
    const tok = (t.exists && t.data()) || null;
    const leadId = (tok && tok.leadId) || packet.leadId;   // a customer merge moves both
    const r = await get(db.doc(`leads/${leadId}/documents/${p.docId}`));
    out.push({ paper: p, tok, leadId, row: (r.exists && r.data()) || null });
  }
  return out;
}

/**
 * End a packet: every paper not signed yet, together, in one transaction. A paper signed first stays signed.
 * o = { as: 'revoked' | 'superseded', why?, by? } → how many papers ended.
 */
async function endPacket(db, packetToken, o) {
  const ref = db.doc(`sign_packets/${packetToken}`);
  const ended = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const packet = s.exists ? s.data() : null;
    if (!packet || packet.status === 'ended') return [];
    const open = (await readPapers(db, packet, (r) => tx.get(r))).filter((x) => x.tok && x.tok.status === 'pending');
    const patch = o.as === 'superseded'
      ? { status: 'superseded', supersededBy: null, supersededWhy: o.why || null, supersededAt: FieldValue.serverTimestamp() }
      : { status: 'revoked', revokedBy: o.by || null, revokedAt: FieldValue.serverTimestamp() };
    open.forEach((x) => tx.update(db.doc(`doc_sign_tokens/${x.paper.token}`), patch));
    // A finished packet stays finished: only an optional paper left open is turned off.
    tx.update(ref, packet.status === 'complete' ? { optionalEndedAt: FieldValue.serverTimestamp() }
      : { status: 'ended', endedAs: o.as, endedWhy: o.why || null, endedBy: o.by || null, endedAt: FieldValue.serverTimestamp() });
    return open;
  });
  // The rep's Files list stops saying those links are out.
  for (const x of ended) {
    await db.doc(`leads/${x.leadId}/documents/${x.paper.docId}`).update(o.as === 'superseded' ? { 'signLink.state': 'replaced' }
      : { 'signLink.state': 'cancelled', 'signLink.cancelledAtMs': Date.now(), 'signLink.cancelledBy': o.by || null }).catch(() => {});
  }
  if (ended.length) logger.info('[signPacket] ended', { as: o.as, why: o.why || null, papers: ended.length });
  return ended.length;
}

/** After a paper of a packet was signed and stored: note the packet complete once every required paper is, and tell the rep once. */
async function afterPaper(db, packetToken) {
  const ref = db.doc(`sign_packets/${packetToken}`);
  const done = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const packet = s.exists ? s.data() : null;
    if (!packet || packet.status !== 'open') return null;
    const st = L.stateOf(await readPapers(db, packet, (r) => tx.get(r)), Date.now());
    if (!st.complete) return null;
    tx.update(ref, { status: 'complete', completedAt: FieldValue.serverTimestamp() });
    return { packet, st };
  });
  if (!done) return false;
  const n = done.st.papers.filter((p) => p.state === 'signed').length;
  await db.collection('notifications').add({
    userId: done.packet.ownerUid, type: 'sign_packet_complete', leadId: done.packet.leadId, title: 'All papers signed',
    message: 'Every required paper in ' + (done.packet.signerName ? done.packet.signerName + '\u2019s' : 'the homeowner\u2019s') + ' link is signed (' + n + '). Each has its own signed copy in the customer\u2019s Files.',
    priority: 'high', read: false, createdAt: FieldValue.serverTimestamp(),
  });
  return true;
}

exports.createSignPacket = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 60, memory: '512MiB' },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'createSignPacket', 10, 60_000);
    const db = getFirestore();
    let on;
    try { on = await DE.flagForUid(db, uid, { strict: true, flag: FLAG }); }
    catch (_) { throw new HttpsError('unavailable', DE.FLAG_UNREADABLE_MSG); }
    if (!on) throw new HttpsError('failed-precondition', 'Signing several papers from one link is not turned on.');
    await callableRateLimit(request, 'signLinkOnlyDaily', ESL.SIGN_LINK_ONLY_DAILY_CAP, 86_400_000);

    const d = request.data || {};
    const leadId = typeof d.leadId === 'string' && L.ID_RE.test(d.leadId) ? d.leadId : null;
    if (!leadId) throw new HttpsError('invalid-argument', 'leadId required');
    const picked = L.cleanPapers(d.papers);
    if (picked.error) throw new HttpsError('invalid-argument', picked.error);
    const signerName = typeof d.signerName === 'string' ? d.signerName.trim().slice(0, 120) : '';
    const S = signing();
    // One paper through the function that makes a single link: the same owner check, send checks, price lock and retiring.
    const mint = async (docId, packet, name) => {
      try { return await S.signRequest({ auth: request.auth, rawRequest: request.rawRequest, data: { leadId, docId, signerName, sendEmail: false } }, packet); }
      catch (e) { throw new HttpsError(e.code || 'internal', (name ? name + ': ' : '') + ((e && e.code && e.message) || 'This paper could not be prepared.') + ' Nothing was sent.'); }
    };

    // 1. Check every paper before anything is made or any older link is turned off.
    const papers = [];
    for (const p of picked.papers) {
      const row = await db.doc(`leads/${leadId}/documents/${p.docId}`).get();
      const name = L.nameOf(row.exists ? row.data() : null);
      const c = await mint(p.docId, { check: true }, name);
      let html;
      try { const [buf] = await getStorage().bucket().file(c.htmlPath).download(); html = buf.toString('utf8'); }
      catch (_) { throw new HttpsError('unavailable', name + ': the paper could not be read just now. Nothing was sent. Try again in a moment.'); }
      if (!S.homeownerSigns(html)) throw new HttpsError('failed-precondition', name + ' has no place for the homeowner to sign, so it can\'t be in this link. Nothing was sent.');
      papers.push({ docId: p.docId, required: p.required, name, endMs: c.endMs, contract: CW.isContractDocType(c.docType) });
    }
    if (papers.filter((p) => p.contract).length > 1) throw new HttpsError('failed-precondition', 'Pick one contract. A customer has one open contract at a time. Nothing was sent.');

    // 2. Make the links, all ending together: at the earliest day any one of them would.
    const packetToken = S.mintSignToken();
    const endMs = Math.min(...papers.map((p) => p.endMs));
    const made = [];
    let supersededOld = false;
    try {
      // The contract last: making it is what turns off the customer's older contract link.
      for (const p of papers.slice().sort((a, b) => Number(a.contract) - Number(b.contract))) {
        const r = await mint(p.docId, { id: packetToken, endMs }, p.name);
        p.token = r.token;
        made.push(p);
        supersededOld = supersededOld || r.supersededOld === true;
      }
      const lead = (await db.doc(`leads/${leadId}`).get()).data() || {};
      await db.doc(`sign_packets/${packetToken}`).set({
        leadId, ownerUid: lead.userId, createdBy: uid, signerName: signerName || `${lead.firstName || ''} ${lead.lastName || ''}`.trim(),
        papers: papers.map((p) => ({ docId: p.docId, token: p.token, name: p.name, required: p.required })),
        status: 'open', createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(endMs),
      });
    } catch (e) {
      // No half packet: the links just made (nobody has them) are turned off.
      for (const p of made) {
        await db.doc(`doc_sign_tokens/${p.token}`).update({ status: 'revoked', revokedBy: uid, revokedAt: FieldValue.serverTimestamp() }).catch(() => {});
        await db.doc(`leads/${leadId}/documents/${p.docId}`).update({ 'signLink.state': 'cancelled', 'signLink.cancelledAtMs': Date.now(), 'signLink.cancelledBy': uid }).catch(() => {});
      }
      logger.error('[createSignPacket] failed', { leadId, err: e && e.message });
      throw e instanceof HttpsError ? e : new HttpsError('unavailable', 'Could not make the link just now. Nothing was sent. Try again in a moment.');
    }

    // 3. One open packet per customer: an older one ends, its signed papers untouched.
    let supersedeError = false;
    try {
      const older = await db.collection('sign_packets').where('leadId', '==', leadId).where('status', '==', 'open').get();
      for (const o of older.docs) {
        if (o.id !== packetToken && await endPacket(db, o.id, { as: 'superseded', why: 'new_link', by: uid })) supersededOld = true;
      }
    } catch (e) { supersedeError = true; logger.warn('[createSignPacket] older packet not ended', { leadId, err: e && e.message }); }

    logger.info('[createSignPacket] made', { leadId, papers: papers.length });
    return { signLink: PACKET_URL_BASE + packetToken, expiresAt: endMs, papers: papers.map((p) => ({ name: p.name, required: p.required })),
      supersededOld: supersedeError ? null : supersededOld, ...(supersedeError ? { supersedeError: true } : {}) };
  }
);

exports.getSignPacket = onRequest(
  { region: 'us-central1', cors: CORS_ORIGINS, maxInstances: 20, concurrency: 40, timeoutSeconds: 15, memory: '256MiB' },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!(await httpRateLimit(req, res, 'docsign-packet:ip', 30, 60_000))) return;
    const id = (req.body && req.body.packet) || '';
    if (typeof id !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(id)) { res.status(400).json({ error: 'Invalid link' }); return; }
    const db = getFirestore();
    const S = signing();
    const shut = (c) => { res.status(410).json({ error: c.error, reason: c.reason }); };
    try {
      const snap = await db.doc(`sign_packets/${id}`).get();
      if (!snap.exists) { res.status(404).json({ error: 'Invalid link' }); return; }
      const packet = snap.data();
      if (packet.status === 'ended') { shut(S.closedLink({ status: packet.endedAs, supersededWhy: packet.endedWhy })); return; }
      const read = await readPapers(db, packet, (r) => r.get());
      const st = L.stateOf(read, Date.now());
      // A required paper's own link was closed some other way: the rest end with it.
      const gone = st.papers.find((p) => p.required && p.state === 'closed');
      if (gone && !st.complete) {
        const t = (read[gone.n - 1] || {}).tok || { status: 'revoked' };
        const c = S.closedLink(t) || S.closedLink({ status: 'revoked' });
        if (c.reason !== 'expired') await endPacket(db, id, { as: t.status === 'superseded' ? 'superseded' : 'revoked', why: t.supersededWhy }).catch(() => {});
        shut(c); return;
      }
      if (!st.papers.some((p) => p.state === 'open')) {
        shut(st.papers.some((p) => p.state === 'unsaved') ? S.closedLink({ status: 'signed', signedSaveFailed: true }) : { reason: 'signed', error: 'These papers have already been signed.' });
        return;
      }
      let tenantKey = packet.ownerUid, companyName = '';
      const first = read.find((x) => x.tok);
      if (first) {
        companyName = first.tok.companyName || '';
        const ls = await db.doc(`leads/${first.leadId}`).get();
        const lead = (ls.exists && ls.data()) || {};
        tenantKey = lead.companyId || lead.userId || tenantKey;
      }
      res.status(200).json({
        papers: st.papers.map((p) => ({ n: p.n, name: p.name, required: p.required, state: p.state, ...(p.state === 'open' ? { token: p.token } : {}) })),
        complete: st.complete, companyName, senderName: ESL.senderName(companyName, tenantKey),
      });
    } catch (e) {
      logger.error('[getSignPacket] failed', { err: e && e.message });
      res.status(500).json({ error: 'Could not load the papers. Try again shortly.' });
    }
  }
);

Object.defineProperty(exports, '_packet', { enumerable: false, value: { endPacket, afterPaper, FLAG } });
