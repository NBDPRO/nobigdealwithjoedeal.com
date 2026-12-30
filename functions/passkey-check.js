/**
 * functions/passkey-check.js: was the person there? (2026-12-30, saved signature)
 *
 * The pure half of a passkey (WebAuthn) check: a phone or computer asks for the person's face, fingerprint or device PIN and
 * then signs one server-made challenge. No Firebase, no network and no dependency: node's own crypto reads the signature.
 *
 *   verifyNewKey(input)  the answer to navigator.credentials.create(): { ok, key: { id, alg, spki } } or { ok:false, reason }
 *   verifyUse(input)     the answer to navigator.credentials.get() with a key kept by verifyNewKey
 *
 * A new key must be of the kind the phone's own account keeps (iCloud Keychain, Google Password Manager), so a new phone has it.
 *
 * Both refuse an answer that was not made on our own site, for our own domain, for this very challenge, with the person
 * verified (the UV flag), not only present. Nothing the browser says about itself is believed beyond that: a new key's
 * public half comes from the browser, which is the person's own.
 */
'use strict';

const crypto = require('crypto');

const FLAG_PRESENT = 0x01;
const FLAG_VERIFIED = 0x04;
const FLAG_BACKED_UP_KIND = 0x08;
const FLAG_NEW_KEY = 0x40;
const ALGS = { '-7': 'ec', '-257': 'rsa' };   // ES256 and RS256: what phones, Macs and Windows Hello make

const B64URL = /^[A-Za-z0-9_-]{1,8192}$/;
const bytes = (s) => (typeof s === 'string' && B64URL.test(s) ? Buffer.from(s, 'base64url') : null);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
const no = (reason) => ({ ok: false, reason });

/** The parts of an answer that both kinds share. type: 'webauthn.create' | 'webauthn.get'. → { client, auth, flags } or a refusal. */
function readAnswer(o, type) {
  const client = bytes(o.clientData);
  const auth = bytes(o.authData);
  if (!client || !auth || auth.length < 37) return no('malformed');
  let c;
  try { c = JSON.parse(client.toString('utf8')); } catch (_) { return no('malformed'); }
  if (!c || c.type !== type) return no('type');
  if (typeof c.challenge !== 'string' || !o.challenge || !same(Buffer.from(c.challenge), Buffer.from(String(o.challenge)))) return no('challenge');
  if (!Array.isArray(o.origins) || o.origins.indexOf(c.origin) === -1 || c.crossOrigin === true) return no('origin');
  if (!same(auth.subarray(0, 32), sha256(Buffer.from(String(o.rpId))))) return no('site');
  const flags = auth[32];
  if (!(flags & FLAG_PRESENT) || !(flags & FLAG_VERIFIED)) return no('not_verified');
  return { ok: true, client, auth, flags };
}

function publicKey(spki, alg) {
  try {
    const k = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    if (k.asymmetricKeyType !== ALGS[String(alg)]) return null;
    if (k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails.namedCurve !== 'prime256v1') return null;
    if (k.asymmetricKeyType === 'rsa' && k.asymmetricKeyDetails.modulusLength < 2048) return null;
    return k;
  } catch (_) { return null; }
}

/** o = { id, alg, spki, clientData, authData (all base64url), challenge, rpId, origins } */
function verifyNewKey(o) {
  const a = readAnswer(o, 'webauthn.create');
  if (!a.ok) return a;
  if (!(a.flags & FLAG_NEW_KEY) || a.auth.length < 55) return no('no_key');
  // A key that lives on one device alone is lost with it, and no other device can ask for it.
  if (!(a.flags & FLAG_BACKED_UP_KIND)) return no('one_device');
  const id = bytes(o.id);
  const n = a.auth.readUInt16BE(53);
  if (!id || n < 1 || a.auth.length < 55 + n || !same(a.auth.subarray(55, 55 + n), id)) return no('no_key');
  const spki = bytes(o.spki);
  if (!spki || !publicKey(spki, o.alg)) return no('key_type');
  return { ok: true, key: { id: o.id, alg: Number(o.alg), spki: o.spki } };
}

/** o = { id, signature, clientData, authData (all base64url), challenge, rpId, origins, key } */
function verifyUse(o) {
  if (!o.key || o.id !== o.key.id) return no('other_key');
  const a = readAnswer(o, 'webauthn.get');
  if (!a.ok) return a;
  const sig = bytes(o.signature);
  const spki = bytes(o.key.spki);
  const k = spki && publicKey(spki, o.key.alg);
  if (!sig || !k) return no('malformed');
  let good = false;
  try { good = crypto.verify('sha256', Buffer.concat([a.auth, sha256(a.client)]), k, sig); } catch (_) { good = false; }
  return good ? { ok: true } : no('signature');
}

const newChallenge = () => crypto.randomBytes(32).toString('base64url');

module.exports = { verifyNewKey, verifyUse, newChallenge };
