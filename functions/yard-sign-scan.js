/**
 * functions/yard-sign-scan.js: count scans of a yard sign's own QR code (2026-12-29).
 *
 * inspect-form.js POSTs { code } once per browser session when the public page
 * was opened from a sign's printed code. The answer is always an empty 204, so
 * a caller never learns whether a code is real, and nothing about the sign, the
 * customer or the address is ever returned or logged. What is stored is a count
 * per sign and nothing about who scanned (no IP, device or time):
 *   companies/{companyId}/owner_numbers/yard_sign_scans { bySign: { signId: n }, updatedAt }
 * which the company owner reads (firestore.rules owner_numbers). It is not on
 * the sign doc: every write there runs the calendar trigger.
 *
 * A physical sign goes out many times with the same code, so one code can have
 * several placements: the scan belongs to the one that is out now.
 *
 * Abuse: per-IP 20 / 10 min, POST only, the code is shape-checked before any
 * read. The worst a flood can do is raise a count.
 */
'use strict';

const { onRequest } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
const { signCode } = require('./yard-sign-code-logic');

const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];

function ms(t) {
  if (t && typeof t.toMillis === 'function') return t.toMillis();
  return t instanceof Date ? t.getTime() : (Number(t) || 0);
}

/** The placement a scan belongs to: out now (newest first), else the newest that has gone out. Pure. */
function pickPlacement(rows, nowMs) {
  const list = (rows || []).filter((r) => r && r.deleted !== true && r.companyId && String(r.companyId).indexOf('/') === -1);
  if (new Set(list.map((r) => r.companyId)).size !== 1) return null; // none, or two companies claim the code
  const byNewest = list.filter((r) => ms(r.placedAt) <= nowMs).sort((a, b) => ms(b.placedAt) - ms(a.placedAt));
  return byNewest.find((r) => r.status === 'out') || byNewest[0] || null;
}

async function recordScan(db, rawCode, nowMs) {
  const code = signCode(rawCode);
  if (!code) return { skipped: 'bad_code' };
  const snap = await db.collection('yardSigns').where('code', '==', code).limit(50).get();
  const sign = pickPlacement(snap.docs.map((d) => Object.assign({}, d.data(), { id: d.id })), nowMs);
  if (!sign) return { skipped: 'unknown_code' };
  await db.doc('companies/' + sign.companyId + '/owner_numbers/yard_sign_scans').set({
    bySign: { [sign.id]: FieldValue.increment(1) },
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { counted: true, signId: sign.id };
}

exports.yardSignScanned = onRequest(
  { region: 'us-central1', cors: false, maxInstances: 10, concurrency: 60, timeoutSeconds: 10, memory: '256MiB' },
  async (req, res) => {
    const origin = req.headers.origin;
    if (origin && CORS_ORIGINS.includes(origin)) { res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin'); }
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
    if (!(await httpRateLimit(req, res, 'signscan:ip', 20, 10 * 60_000))) return;
    try {
      await recordScan(getFirestore(), (req.body || {}).code, Date.now());
    } catch (e) {
      logger.warn('[yardSignScanned] failed', { err: e && e.message });
    }
    res.status(204).end();
  }
);

exports._test = { pickPlacement, recordScan };
