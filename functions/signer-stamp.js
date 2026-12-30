/**
 * functions/signer-stamp.js: a person's own saved signature and initials (2026-12-30, flag savedSignature, OFF).
 *
 * Asked for by Joe on Dec 30, 2026. Before it, the company's signature was drawn for each document and kept nowhere, because
 * a signature has to be the signer's own act. That still holds, and it is what the rules here are for:
 *
 *   - signer_stamps/{uid} belongs to ONE PERSON, not to the company. No client reads or writes it (firestore.rules). It is in
 *     no export, log, portal answer or public address. The picture leaves the server in two ways only: inside a document that
 *     its signer stamped, and to its signer after a passkey check (action 'show').
 *   - EVERY use needs the person: their face, fingerprint or device PIN, asked by their own phone or computer
 *     (passkey-check.js). Being signed in is not enough. An assistant may work in the CRM on the signer's own login, and a
 *     bot's API key has no way in at all.
 *   - One check, one document. The check is bound to that document and to the exact words the signer had on screen; it is
 *     used once and lasts two minutes. There is no way to stamp two papers with one.
 *   - Only the company's box, and only on the papers in SAVED_PAPERS. remote-signing.js countersignDocument does the
 *     signing itself, with every check a drawn signature gets.
 *
 * signer_stamps/{uid} = { signature?: { png, sha256, savedAtMs }, initials?: same, key?: { id, alg, spki, madeAtMs },
 *                         ask?: { challenge, purpose, what, leadId, docId, sha256, expiresAtMs } }
 *
 * Exports (index.js takes the callable by name):
 *   signerStamp (onCall)  { action: 'get' | 'ask' | 'save' | 'show' | 'remove' }
 *   stampFor(...)         countersignDocument's way in: the picture for one document, after its check
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { flagForUid, sha256Hex } = require('./doc-evidence');
const PK = require('./passkey-check');

const FLAG = 'savedSignature';
const COL = 'signer_stamps';
const KINDS = ['signature', 'initials'];
const MAX_PNG_CHARS = 300 * 1024;
const ASK_MS = 2 * 60 * 1000;
const RP_ID = 'nobigdealwithjoedeal.com';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
// A passkey belongs to our own domain, so the web.app address can't use one. Drawing works there as before.
const KEY_ORIGINS = CORS_ORIGINS.slice(0, 2);

/**
 * The papers a saved signature may go on. Contracts, change orders, payment papers, work authorizations, lien waivers, notices
 * and anything that speaks of a warranty or a claim are NOT here: they are drawn, until Lincoln or the attorney clears them
 * (J-130). That is why the Certificate of Completion is missing: it says the warranty is active.
 */
const SAVED_PAPERS = ['inspectionHomeowner', 'material_selection'];
const paperOk = (type) => SAVED_PAPERS.indexOf(String(type || '')) !== -1;

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SHA_RE = /^[a-f0-9]{64}$/;
const bad = (m) => new HttpsError('invalid-argument', m);
const NOT_YOU = 'That did not check out as you, so nothing was signed. Try again, or draw your signature.';

function pngOk(png) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof png === 'string' ? png : '');
  if (!m || png.length > MAX_PNG_CHARS) return false;
  const b = Buffer.from(m[1], 'base64');
  return b.length > 60 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

/** Take the open question off the record, whatever comes next: it answers one attempt. → { row, ask } */
async function takeAsk(db, uid, purpose) {
  const ref = db.doc(`${COL}/${uid}`);
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const row = (s.exists && s.data()) || {};
    const ask = row.ask || null;
    if (ask) tx.update(ref, { ask: FieldValue.delete() });
    return { row, ask: ask && ask.purpose === purpose && ask.expiresAtMs > Date.now() ? ask : null };
  });
}

/** The person's own check against the key they set up. Throws unless it holds. */
function mustBeThem(row, ask, proof, uid) {
  if (!row.key) throw new HttpsError('failed-precondition', 'Save your signature in Settings first.');
  if (!ask) throw new HttpsError('deadline-exceeded', 'That took too long. Tap it again.');
  const p = proof && typeof proof === 'object' ? proof : {};
  const r = PK.verifyUse({ id: p.id, signature: p.signature, clientData: p.clientData, authData: p.authData,
    challenge: ask.challenge, rpId: RP_ID, origins: KEY_ORIGINS, key: row.key });
  if (!r.ok) {
    logger.warn('[signerStamp] check refused', { uid, purpose: ask.purpose, why: r.reason });
    throw new HttpsError('permission-denied', NOT_YOU);
  }
}

/** A line on the bell, which its owner can clear, and one in audit_log, which nobody can. what: 'signature.saved', … */
async function tellThem(db, uid, what, newKey, message) {
  try {
    await db.collection('audit_log').add({ kind: 'saved_' + what, path: `${COL}/${uid}`, docId: uid, byUid: uid, newKey, ts: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp() });
  } catch (e) { logger.error('[signerStamp] audit line failed', { uid, what, msg: e && e.message }); }
  try {
    await db.collection('notifications').add({ userId: uid, type: 'saved_signature', title: 'Your saved signature', message,
      priority: 'high', read: false, createdAt: FieldValue.serverTimestamp() });
  } catch (e) { logger.warn('[signerStamp] bell failed', { msg: e && e.message }); }
}

const summary = (row, on) => {
  const one = (k) => (row[k] ? { savedAtMs: row[k].savedAtMs } : null);
  return { on, signature: one('signature'), initials: one('initials'), keyId: row.key ? row.key.id : null, papers: SAVED_PAPERS.slice() };
};

async function handle(request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'signerStamp', 40, 60_000);
  const d = request.data || {};
  const db = getFirestore();
  const ref = db.doc(`${COL}/${uid}`);
  const on = await flagForUid(db, uid, { flag: FLAG });
  const read = async () => { const s = await ref.get(); return (s.exists && s.data()) || {}; };

  if (d.action === 'get') return summary(await read(), on);

  // Taking it off needs no switch and no check: it only ever makes less possible. The last one takes the key with it, so
  // nobody can start over on a key they added. Papers already signed keep their signature.
  if (d.action === 'remove') {
    if (KINDS.indexOf(d.what) === -1) throw bad('Say which one to remove.');
    const left = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const row = (s.exists && s.data()) || {};
      if (!row[d.what]) return row;
      const other = KINDS.filter((k) => k !== d.what)[0];
      if (!row[other]) { tx.delete(ref); return {}; }
      tx.update(ref, { [d.what]: FieldValue.delete(), ask: FieldValue.delete() });
      const rest = Object.assign({}, row); delete rest[d.what];
      return rest;
    });
    await tellThem(db, uid, d.what + '.removed', false, 'Your saved ' + d.what + (d.what === 'initials' ? ' were' : ' was') + ' removed. Papers you already signed are unchanged.');
    return summary(left, on);
  }

  if (!on) throw new HttpsError('failed-precondition', 'Saved signatures are switched off.');

  if (d.action === 'ask') {
    const ask = { challenge: PK.newChallenge(), purpose: d.purpose, expiresAtMs: Date.now() + ASK_MS };
    if (d.purpose === 'save' || d.purpose === 'show') {
      if (KINDS.indexOf(d.what) === -1) throw bad('Say which one.');
      ask.what = d.what;
    } else if (d.purpose === 'stamp') {
      if (!ID_RE.test(String(d.leadId || '')) || !ID_RE.test(String(d.docId || '')) || !SHA_RE.test(String(d.seenSha256 || ''))) throw bad('Open the document first.');
      Object.assign(ask, { leadId: d.leadId, docId: d.docId, sha256: d.seenSha256 });
    } else throw bad('Unknown request.');
    await ref.set({ ask }, { merge: true });
    const row = await read();
    return { challenge: ask.challenge, rpId: RP_ID, keyId: row.key ? row.key.id : null };
  }

  if (d.action === 'show') {
    const { row, ask } = await takeAsk(db, uid, 'show');
    mustBeThem(row, ask, d.proof, uid);
    if (!row[ask.what]) throw new HttpsError('not-found', 'Nothing is saved there.');
    return { png: row[ask.what].png };
  }

  if (d.action === 'save') {
    if (KINDS.indexOf(d.what) === -1 || !pngOk(d.png)) throw bad('Draw it first.');
    const { row, ask } = await takeAsk(db, uid, 'save');
    if (ask && ask.what !== d.what) throw bad('Start again.');
    const patch = { [d.what]: { png: d.png, sha256: sha256Hex(d.png), savedAtMs: Date.now() } };
    if (row.key) mustBeThem(row, ask, d.proof, uid);
    else {
      if (!ask) throw new HttpsError('deadline-exceeded', 'That took too long. Tap Save again.');
      const p = d.proof && typeof d.proof === 'object' ? d.proof : {};
      const r = PK.verifyNewKey({ id: p.id, alg: p.alg, spki: p.spki, clientData: p.clientData, authData: p.authData,
        challenge: ask.challenge, rpId: RP_ID, origins: KEY_ORIGINS });
      if (!r.ok) {
        logger.warn('[signerStamp] new key refused', { uid, why: r.reason });
        throw new HttpsError('permission-denied', 'This device could not confirm it is you, so nothing was saved.');
      }
      patch.key = Object.assign({ madeAtMs: Date.now() }, r.key);
    }
    await ref.set(patch, { merge: true });
    await tellThem(db, uid, d.what + '.saved', !!patch.key, 'Your ' + d.what + (d.what === 'initials' ? ' were' : ' was') + ' saved. If this wasn\u2019t you, remove it in Settings, Profile, and change your password.');
    return summary(Object.assign({}, row, patch), on);
  }
  throw bad('Unknown request.');
}

/**
 * The picture for ONE document, for countersignDocument. o = { leadId, docId, type, seenSha256, proof }.
 * → { png, sha256 } or an HttpsError. The caller compares seenSha256 with the stored copy it is about to sign.
 */
async function stampFor(db, uid, o) {
  if (!(await flagForUid(db, uid, { flag: FLAG }))) throw new HttpsError('failed-precondition', 'Saved signatures are switched off.');
  if (!paperOk(o.type)) throw new HttpsError('failed-precondition', 'This kind of paper is signed by hand. Draw your signature.');
  const { row, ask } = await takeAsk(db, uid, 'stamp');
  if (ask && (ask.leadId !== o.leadId || ask.docId !== o.docId || ask.sha256 !== o.seenSha256)) throw new HttpsError('permission-denied', NOT_YOU);
  mustBeThem(row, ask, o.proof, uid);
  if (!row.signature || !pngOk(row.signature.png)) throw new HttpsError('failed-precondition', 'Save your signature in Settings first.');
  return { png: row.signature.png, sha256: row.signature.sha256, keyMadeAtMs: row.key.madeAtMs };
}

const signerStamp = onCall({ region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 20, memory: '256MiB' }, handle);

module.exports = { signerStamp, stampFor, paperOk, SAVED_PAPERS, FLAG };
