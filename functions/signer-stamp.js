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
 *   - The same check guards a signature DRAWN for the company on a paper sent by link (Joe, Dec 30: "Add the check"), on any
 *     paper: a picture copied out of a signed one is worth nothing without the person. drawnOk() below.
 *   - Nobody is locked out by a lost phone. The passkey is of the kind that comes back with the phone's own account; if that
 *     is gone too, action 'startOver' clears it after a day's wait and a fresh sign-in, and one check with the old key stops it.
 *   - A saved picture goes only in the company's box, and only on the papers in SAVED_PAPERS. remote-signing.js countersignDocument does the
 *     signing itself, with every check a drawn signature gets.
 *
 * signer_stamps/{uid} = { signature?: { png, sha256, savedAtMs }, initials?: same, key?: { id, alg, spki, madeAtMs },
 *                         reset?: { dueAtMs },
 *                         ask?: { challenge, purpose, what, leadId, docId, sha256, expiresAtMs } }
 *
 * Exports (index.js takes the callable by name):
 *   signerStamp (onCall)  { action: 'get' | 'ask' | 'save' | 'show' | 'remove' | 'startOver' }
 *   stampFor(...)         countersignDocument's way in: the picture for one document, after its check
 *   drawnOk(...)          the same check for a signature drawn there and then; null with the switch off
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
const RESET_WAIT_MS = 24 * 3600 * 1000;
const RESET_OPEN_MS = 7 * 24 * 3600 * 1000;   // not finished a week after it could be: it starts again
const FRESH_SIGNIN_MS = 10 * 60 * 1000;
const RP_ID = 'nobigdealwithjoedeal.com';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
// A passkey belongs to our own domain, so the web.app address can't use one: with the switch on, the company signs here.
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
const NOT_YOU = 'That did not check out as you, so nothing was signed. Try again.';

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

/** The person's own check against the key they set up. Throws unless it holds. A check that holds also stops a start-over. */
async function mustBeThem(db, row, ask, proof, uid) {
  if (!row.key) throw new HttpsError('failed-precondition', 'Save your signature in Settings first.');
  if (!ask) throw new HttpsError('deadline-exceeded', 'That took too long. Tap it again.');
  const p = proof && typeof proof === 'object' ? proof : {};
  const r = PK.verifyUse({ id: p.id, signature: p.signature, clientData: p.clientData, authData: p.authData,
    challenge: ask.challenge, rpId: RP_ID, origins: KEY_ORIGINS, key: row.key });
  if (!r.ok) {
    logger.warn('[signerStamp] check refused', { uid, purpose: ask.purpose, why: r.reason });
    throw new HttpsError('permission-denied', NOT_YOU);
  }
  if (row.reset) await db.doc(`${COL}/${uid}`).update({ reset: FieldValue.delete() });
}

/** The first check sets the key up. → { id, alg, spki, madeAtMs } or a refusal in plain words. */
function newKeyFrom(ask, proof, uid) {
  if (!ask) throw new HttpsError('deadline-exceeded', 'That took too long. Tap it again.');
  const p = proof && typeof proof === 'object' ? proof : {};
  const r = PK.verifyNewKey({ id: p.id, alg: p.alg, spki: p.spki, clientData: p.clientData, authData: p.authData,
    challenge: ask.challenge, rpId: RP_ID, origins: KEY_ORIGINS });
  if (!r.ok) {
    logger.warn('[signerStamp] new key refused', { uid, why: r.reason });
    throw new HttpsError('permission-denied', r.reason === 'one_device'
      ? 'Set this up on the phone you carry first. After that, this computer can ask your phone.'
      : 'This device could not confirm it is you, so nothing was saved.');
  }
  return Object.assign({ madeAtMs: Date.now() }, r.key);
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
  // Not finished within the week: startOver begins a new wait, so the page is told there is none.
  const waiting = row.reset && Date.now() < row.reset.dueAtMs + RESET_OPEN_MS;
  return { on, signature: one('signature'), initials: one('initials'), keyId: row.key ? row.key.id : null, startOverAtMs: waiting ? row.reset.dueAtMs : null, papers: SAVED_PAPERS.slice() };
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

  // Taking it off needs no switch and no check: it only ever makes less possible. The key stays, or taking off a picture would
  // take off the check on drawn signatures with it. Papers already signed keep their signature.
  if (d.action === 'remove') {
    if (KINDS.indexOf(d.what) === -1) throw bad('Say which one to remove.');
    const left = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const row = (s.exists && s.data()) || {};
      if (!row[d.what]) return row;
      tx.update(ref, { [d.what]: FieldValue.delete(), ask: FieldValue.delete() });
      const rest = Object.assign({}, row); delete rest[d.what];
      return rest;
    });
    await tellThem(db, uid, d.what + '.removed', false, 'Your saved ' + d.what + (d.what === 'initials' ? ' were' : ' was') + ' removed. Papers you already signed are unchanged.');
    return summary(left, on);
  }

  // The phone is gone and its passkey did not come back with the account: a fresh sign-in, a day's wait that anyone holding the
  // key ends by using it once, then a clean start. Meanwhile a paper can still be signed in person or on paper.
  if (d.action === 'startOver') {
    const row = await read();
    if (!row.key) throw bad('There is nothing to start over.');
    const signedInAt = Number(request.auth.token && request.auth.token.auth_time) * 1000;
    if (!(signedInAt > Date.now() - FRESH_SIGNIN_MS)) throw new HttpsError('failed-precondition', 'Sign out, sign in with your password again, then tap this within 10 minutes.');
    const due = row.reset ? row.reset.dueAtMs : 0;
    if (due && Date.now() >= due && Date.now() < due + RESET_OPEN_MS) {
      await ref.delete();
      await tellThem(db, uid, 'key.cleared', false, 'The old face, fingerprint or PIN check is cleared. Set it up again the next time you sign.');
      return summary({}, on);
    }
    if (due > Date.now()) throw new HttpsError('failed-precondition', 'The day\u2019s wait is not over yet.');
    const reset = { dueAtMs: Date.now() + RESET_WAIT_MS };
    await ref.update({ reset });
    await tellThem(db, uid, 'key.clear_asked', false, 'Someone signed in as you asked to start over on signing. If this wasn\u2019t you, sign one paper or tap Show it in Settings, Profile to stop it, and change your password.');
    return summary(Object.assign({}, row, { reset }), on);
  }

  if (!on) throw new HttpsError('failed-precondition', 'Saved signatures are switched off.');

  if (d.action === 'ask') {
    const ask = { challenge: PK.newChallenge(), purpose: d.purpose, expiresAtMs: Date.now() + ASK_MS };
    if (d.purpose === 'save' || d.purpose === 'show') {
      if (KINDS.indexOf(d.what) === -1) throw bad('Say which one.');
      ask.what = d.what;
    } else if (d.purpose === 'stamp' || d.purpose === 'draw') {
      if (!ID_RE.test(String(d.leadId || '')) || !ID_RE.test(String(d.docId || '')) || !SHA_RE.test(String(d.seenSha256 || ''))) throw bad('Open the document first.');
      Object.assign(ask, { leadId: d.leadId, docId: d.docId, sha256: d.seenSha256 });
    } else throw bad('Unknown request.');
    await ref.set({ ask }, { merge: true });
    const row = await read();
    return { challenge: ask.challenge, rpId: RP_ID, keyId: row.key ? row.key.id : null };
  }

  if (d.action === 'show') {
    const { row, ask } = await takeAsk(db, uid, 'show');
    await mustBeThem(db, row, ask, d.proof, uid);
    if (!row[ask.what]) throw new HttpsError('not-found', 'Nothing is saved there.');
    return { png: row[ask.what].png };
  }

  if (d.action === 'save') {
    if (KINDS.indexOf(d.what) === -1 || !pngOk(d.png)) throw bad('Draw it first.');
    const { row, ask } = await takeAsk(db, uid, 'save');
    if (ask && ask.what !== d.what) throw bad('Start again.');
    const patch = { [d.what]: { png: d.png, sha256: sha256Hex(d.png), savedAtMs: Date.now() } };
    if (row.key) await mustBeThem(db, row, ask, d.proof, uid);
    else patch.key = newKeyFrom(ask, d.proof, uid);
    await ref.set(patch, { merge: true });
    await tellThem(db, uid, d.what + '.saved', !!patch.key, 'Your ' + d.what + (d.what === 'initials' ? ' were' : ' was') + ' saved. If this wasn\u2019t you, remove it in Settings, Profile, and change your password.');
    return summary(Object.assign({}, row, { reset: null }, patch), on);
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
  await mustBeThem(db, row, ask, o.proof, uid);
  if (!row.signature || !pngOk(row.signature.png)) throw new HttpsError('failed-precondition', 'Save your signature in Settings first.');
  return { method: 'saved', png: row.signature.png, sha256: row.signature.sha256, keyMadeAtMs: row.key.madeAtMs };
}

/**
 * May this person send a signature they drew for the company? o = { leadId, docId, seenSha256, nowSha256, proof }; nowSha256 is
 * the stored copy's own digest. → null with the switch off (drawn as before), { keyMadeAtMs } after their check, or an
 * HttpsError. The first one sets the check up. A switch that can't be read is not a switch that is off.
 */
async function drawnOk(db, uid, o) {
  let on;
  try { on = await flagForUid(db, uid, { flag: FLAG, strict: true }); }
  catch (_) { throw new HttpsError('unavailable', 'Nothing was signed. Try again in a moment.'); }
  if (!on) return null;
  if (!o.proof) throw new HttpsError('failed-precondition', 'Signing for the company now asks for your face, fingerprint or PIN. Close this, reload the page and open the document again.');
  if (o.seenSha256 !== o.nowSha256) throw new HttpsError('failed-precondition', 'This document changed after you opened it. Nothing was signed. Open it again.');
  const { row, ask } = await takeAsk(db, uid, 'draw');
  if (ask && (ask.leadId !== o.leadId || ask.docId !== o.docId || ask.sha256 !== o.seenSha256)) throw new HttpsError('permission-denied', NOT_YOU);
  if (row.key) await mustBeThem(db, row, ask, o.proof, uid);
  else {
    row.key = newKeyFrom(ask, o.proof, uid);
    await db.doc(`${COL}/${uid}`).set({ key: row.key }, { merge: true });
    await tellThem(db, uid, 'key.saved', true, 'Signing for the company now asks for your face, fingerprint or PIN. If you didn\u2019t set this up, change your password.');
  }
  return { method: 'drawn', keyMadeAtMs: row.key.madeAtMs };
}

// Written as exports.<name> = onCall(...): the deploy finds functions by that line (firebase-deploy.yml).
exports.signerStamp = onCall({ region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 20, memory: '256MiB' }, handle);

Object.assign(exports, { stampFor, drawnOk, paperOk, SAVED_PAPERS, FLAG });
