/**
 * portal-files.js — every photo and file a customer opens from their page
 * (J-127 item 5, 2026-12-30).
 *
 * The page used to hand out Firebase Storage addresses: a photo's permanent
 * download link, an uploaded document's permanent link, a 7-day signed link to
 * a signed agreement. Anyone holding one kept the file after the link was
 * turned off or the photo unshared, and a photo with no stripped copy went out
 * as the phone wrote it, with the house's GPS position inside.
 *
 * Now they get an address on our own site that carries their link and nothing
 * else:
 *
 *   /portal-file/<token>/photo/<photoId>/<t|m|f>     a shared photo
 *   /portal-file/<token>/est/<estimateId>/<n>/<size>  photo n of a shared estimate, when it is shared too
 *   /portal-file/<token>/doc/<documentId>             a shared document
 *   /portal-file/<token>/paper/<envelopeId>           a signed e-sign paper
 *   /portal-file/<token>/clip/<clipId>/<v|p>          a walkthrough video shown to the customer, or its picture
 *
 * getPortalFile checks on EVERY load that the link is live (the whole check the
 * page itself makes, portal-authz.js), that the record is this customer's and
 * this company's, and that it is shared right now. Turn the link off, unshare
 * the photo or hide the estimate, and the address answers "not found" from the
 * next load on. The rep's own links in the CRM are other addresses and do not
 * change.
 *
 * A photo is never sent as it was stored: the pipeline's stripped copy when
 * there is one, else the picture is re-encoded here (photo-reencode.js drops
 * EXIF and GPS). One that cannot be decoded is a 404, and the page shows a
 * placeholder.
 *
 * A video is checked the same way, then sent on to a Storage link that works for half an hour: a phone asks for a
 * video in pieces and jumps around in it, which Storage answers and this function does not. It is the silent copy made
 * for the customer (job-clips-core.js), so its own link dies at once when the video is taken back.
 *
 * WHICH OBJECT. The admin SDK can read any object in the bucket and these
 * records are written by browsers, so a path is believed only when it names the
 * record's own folder, or when the record holds that object's own download token
 * (then whoever wrote the record could already open it).
 */
'use strict';

const { onRequest } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
const { portalTokenRefusal, portalLinkRefusal, portalTenant, recordInPortalTenant } = require('./portal-authz');
const { isDocVisibleToHomeowner, docTitle, signedTitle } = require('./portal-doc-policy');
const { reencodePhoto } = require('./photo-reencode');
const DP = require('./deal-packet-logic');
const PO = require('./path-owner');
const { isShared } = require('./signing-records');

const SIZES = { t: { name: 'thumb', edge: 200 }, m: { name: 'med', edge: 600 }, f: { name: 'full', edge: 1600 } };
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const CLIP_LINK_MS = 30 * 60000;   // long enough to watch a 3 minute video a few times
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const plain = (p) => typeof p === 'string' && p.length > 0 && p.length <= 600 && p.indexOf('\\') === -1 && p.indexOf('\0') === -1
  && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

// ── the addresses the page is given ─────────────────────────────────────
const base = (token) => '/portal-file/' + token;
const photoUrls = (token, id) => ({ thumb: `${base(token)}/photo/${id}/t`, med: `${base(token)}/photo/${id}/m`, full: `${base(token)}/photo/${id}/f` });
const docUrl = (token, id) => `${base(token)}/doc/${id}`;
const clipUrls = (token) => (id) => ({ video: `${base(token)}/clip/${id}/v`, poster: `${base(token)}/clip/${id}/p` });
const paperUrl = (token, id) => `${base(token)}/paper/${id}`;

/**
 * The photo record behind one pick on an estimate, when the customer may see it. An estimate shows
 * photos from the job's one shared set (J-128 C7: every outside party gets the same photos), so a pick that is not shared, or that names no record, stays off. The CRM's sharing panel
 * says how many were left off (portal-share.js).
 */
async function sharedPick(db, pick, tok, lead, tenant, team) {
  if (!pick || !okId(pick.id)) return null;
  const s = await db.doc(`photos/${pick.id}`).get();
  const p = s.exists ? (s.data() || {}) : null;
  if (!p || p.leadId !== tok.leadId || p.deleted === true || p.sharedWithHomeowner !== true) return null;
  return await photoIsOurs(db, p, tok, lead, tenant, team) ? p : null;
}

/** The estimate page's photos: one address per shared pick, in the rep's order. */
async function estimatePhotos(db, token, tok, lead, estimateId, photos) {
  const tenant = portalTenant(tok, lead), team = new Map();
  const seen = await Promise.all((Array.isArray(photos) ? photos : []).slice(0, 60).map((p) => sharedPick(db, p, tok, lead, tenant, team).catch(() => null)));
  return seen.map((p, n) => (p ? { url: `${base(token)}/est/${estimateId}/${n}/f` } : null)).filter(Boolean);
}

/** Our bucket's object behind a Firebase download link → { path, token } or null. */
function fromDownloadUrl(url, bucketName) {
  const m = String(url || '').match(/^https:\/\/firebasestorage\.googleapis\.com(?::443)?\/v0\/b\/([^/?#]+)\/o\/([^?#]+)\?([^#]*)/);
  if (!m || (bucketName && m[1] !== bucketName)) return null;
  let p; try { p = decodeURIComponent(m[2]); } catch (_) { return null; }
  const t = new URLSearchParams(m[3]).get('token');
  return plain(p) && t ? { path: p, token: t } : null;
}

/** Does the record hold this object's own download token? */
async function holdsToken(bucket, link) {
  if (!link) return false;
  try {
    const [meta] = await bucket.file(link.path).getMetadata();
    const have = String((meta && meta.metadata && meta.metadata.firebaseStorageDownloadTokens) || '').split(',').map((x) => x.trim());
    return have.includes(link.token);
  } catch (_) { return false; }
}

/**
 * Is this shared photo this company's? (_companyPhotos, portal.js: the record
 * says so, or it is the link owner's, or it names no company and its uploader
 * is on this team.) `team` remembers the answer per uploader.
 */
async function photoIsOurs(db, p, tok, lead, tenant, team) {
  if (p.userId === tok.ownerUid || recordInPortalTenant(p, ['userId'], tenant)) return true;
  if (p.companyId || !p.userId) return false;
  const known = team || new Map();
  if (!known.has(p.userId)) known.set(p.userId, await PO.pathUidInTenant(db, p.userId, lead));
  return known.get(p.userId);
}

/**
 * Is a photo the customer sent in this customer's own upload folder, homeowner-uploads/<uid>/<lead>/<file>?
 * A merge of two customers moves the record and leaves the file (path-owner.js), so the folder may also be that of a
 * customer the server's merge trail says went into this one. The uid is the photo's rep, this link's, or somebody in the company.
 */
async function uploadIsOurs(db, p, tok, lead) {
  const s = plain(p.path) ? p.path.split('/') : [];
  if (s.length !== 4 || s[0] !== 'homeowner-uploads' || !okId(s[1]) || !okId(s[2])) return false;
  if (s[1] !== p.userId && s[1] !== tok.ownerUid && !(await PO.pathUidInTenant(db, s[1], lead))) return false;
  return s[2] === tok.leadId || PO.mergedInto(db, s[2], tok.leadId, PO.tenantOf(lead));
}

/** The object a photo record names, when it may be believed. */
async function photoPath(db, bucket, p, tok, lead) {
  if (p.source === 'homeowner') return await uploadIsOurs(db, p, tok, lead) ? p.path : '';
  const stored = DP.storagePathFromPhoto(p);
  if (plain(stored) && okId(p.userId) && stored.startsWith(`photos/${p.userId}/`)) return stored;
  const link = fromDownloadUrl(p.url, bucket.name);
  return link && await holdsToken(bucket, link) ? link.path : '';
}

const variantPath = (path, name) => {
  const s = path.split('/'), f = s.pop();
  return s.join('/') + '/_variants/' + f.replace(/\.[^.]+$/, '') + '_' + name + '.webp';
};

/** The picture with nothing of the camera's in it, or null. */
async function safePhoto(bucket, path, size) {
  const want = SIZES[size];
  if (path.startsWith('photos/') && !path.includes('/_variants/')) {
    try {
      const [b] = await bucket.file(variantPath(path, want.name)).download();
      if (b && b.length) return { body: b, type: 'image/webp' };
    } catch (_) { /* no copy yet: made below */ }
  }
  const file = bucket.file(path);
  const [meta] = await file.getMetadata();
  if (Number(meta && meta.size) > MAX_PHOTO_BYTES) return null;
  const [raw] = await file.download();
  return { body: await reencodePhoto(raw, 'jpeg', { maxEdge: want.edge }), type: 'image/jpeg' };
}

/**
 * A filed PDF names a path and no link, on a row browsers can write. It must sit in this lead's own
 * folder, or that of a customer merged into it, under somebody in this company (the check
 * document-view.js getDocumentPdfUrl makes). The page's list asks this too, so a row that points
 * anywhere else is never offered.
 */
async function filedPdfIsOurs(db, d, leadId, lead) {
  const p = typeof d.pdfPath === 'string' ? d.pdfPath : '';
  if (!p) return false;
  const owner = await PO.ownerForClientRow(db, d, leadId, lead, p,
    (x) => /^documents\/[^/]+\/[^/]+\/[^/]+\.pdf$/.test(p) && p.split('/')[2] === x);
  return !!owner && !!(await PO.pathUidInTenant(db, p.split('/')[1], lead));
}

/** What this address stands for, or null. → { photo: path } | { path, name } | { video: path } */
async function resolve(db, bucket, tok, lead, kind, id, n, part) {
  const tenant = portalTenant(tok, lead);
  const read = async (p) => { const s = await db.doc(p).get(); return s.exists ? (s.data() || {}) : null; };

  if (kind === 'photo') {
    const p = await read(`photos/${id}`);
    if (!p || p.leadId !== tok.leadId || p.sharedWithHomeowner !== true || p.deleted === true) return null;
    if (!(await photoIsOurs(db, p, tok, lead, tenant))) return null;
    const path = await photoPath(db, bucket, p, tok, lead);
    return path ? { photo: path } : null;
  }

  if (kind === 'est') {
    const e = await read(`estimates/${id}`);
    if (!e || e.leadId !== tok.leadId || e.deleted === true || !recordInPortalTenant(e, ['userId'], tenant) || !isShared(e)) return null;
    const p = await sharedPick(db, Array.isArray(e.photos) ? e.photos[n] : null, tok, lead, tenant);
    const path = p ? await photoPath(db, bucket, p, tok, lead) : '';
    return path ? { photo: path } : null;
  }

  if (kind === 'doc') {
    const d = await read(`leads/${tok.leadId}/documents/${id}`);
    if (!isDocVisibleToHomeowner(d)) return null;
    const name = docTitle(d);
    const link = fromDownloadUrl(d.url, bucket.name);
    if (link) return await holdsToken(bucket, link) ? { path: link.path, name } : null;
    return await filedPdfIsOurs(db, d, tok.leadId, lead) ? { path: d.pdfPath, name } : null;
  }

  if (kind === 'paper') {
    const e = await read(`esign_envelopes/${id}`);
    if (!e || e.leadId !== tok.leadId || e.status !== 'completed' || e.customerHidden === true) return null;
    if (!recordInPortalTenant(e, ['ownerUid'], tenant)) return null;
    // esign_envelopes is server-written, signedPath with it.
    return plain(e.signedPath) ? { path: e.signedPath, name: signedTitle(e) } : null;
  }

  if (kind === 'clip') {
    const f = await require('./job-clips-core').customerClip(require('./job-clips')._deps({ db, bucket }), tok.leadId, lead, id, (c) => recordInPortalTenant(c, ['userId'], tenant));
    if (!f) return null;
    if (part === 'v') return { video: f.video };
    return f.poster ? { photo: f.poster } : null;
  }
  return null;
}

const PHOTO_TYPE = /^image\/(jpeg|jpg|png|webp|heic|heif|gif|tiff)$/i;
const fileName = (n) => (String(n || '').replace(/[^\w .()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Document');

async function serve(req, res) {
  const db = getFirestore(), bucket = getStorage().bucket();
  const send = (code) => {
    res.status(code).set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex, nofollow').set('Referrer-Policy', 'no-referrer');
    // A person who tapped a document gets a sentence, a picture that is gone gets nothing.
    res.set('Content-Type', 'text/plain; charset=utf-8').set('X-Content-Type-Options', 'nosniff')
      .send(code === 429 ? 'Too many requests right now. Give it a minute and try again.' : 'This file isn’t available here anymore. Ask your rep to share it again.');
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') { send(405); return; }
  const m = String(req.path || '').match(/^\/portal-file\/([A-Za-z0-9]{10,64})\/(?:(photo)\/([A-Za-z0-9_-]{1,128})\/([tmf])|(est)\/([A-Za-z0-9_-]{1,128})\/(\d{1,3})\/([tmf])|(doc|paper)\/([A-Za-z0-9_-]{1,128})|(clip)\/([A-Za-z0-9]{16,32})\/([vp]))\/?$/);
  if (!m) { send(404); return; }
  // A long gallery is up to 50 photos in three sizes, opened again a few times.
  if (!(await httpRateLimit(req, res, 'portal-file:ip', 600, 60_000))) return;
  const token = m[1], kind = m[2] || m[5] || m[9] || m[11], id = m[3] || m[6] || m[10] || m[12], size = m[4] || m[8] || 'f';

  const ts = await db.doc(`portal_tokens/${token}`).get();
  const tok = ts.exists ? ts.data() : null;
  let refusal = portalTokenRefusal(tok, Date.now());
  let lead = null;
  if (!refusal) {
    const ls = await db.doc(`leads/${tok.leadId}`).get();
    lead = ls.exists ? (ls.data() || {}) : null;
    refusal = portalLinkRefusal(tok, lead, Date.now());
  }
  if (refusal) { send(refusal.status === 429 ? 429 : 404); return; }

  try {
    const hit = await resolve(db, bucket, tok, lead, kind, id, Number(m[7]), m[13]);
    if (!hit) { send(404); return; }
    if (hit.video) {
      const [url] = await bucket.file(hit.video).getSignedUrl({ action: 'read', expires: Date.now() + CLIP_LINK_MS });
      res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex, nofollow').set('Referrer-Policy', 'no-referrer').redirect(302, url);
      return;
    }
    const path = hit.photo || hit.path;
    const [meta] = await bucket.file(path).getMetadata();
    const type = String((meta && meta.contentType) || '').split(';')[0].trim().toLowerCase();
    const etag = `"${meta && meta.generation ? meta.generation : '0'}-${size}"`;
    // no-cache, not no-store: the browser may keep the picture but asks here before every use,
    // so an unshared photo or a link that was turned off stops on the next look.
    res.set('Cache-Control', 'private, no-cache').set('ETag', etag).set('X-Robots-Tag', 'noindex, nofollow')
      .set('X-Content-Type-Options', 'nosniff').set('Referrer-Policy', 'no-referrer');
    if (req.get && req.get('if-none-match') === etag) { res.status(304).end(); return; }

    if (hit.photo || PHOTO_TYPE.test(type)) {
      const out = await safePhoto(bucket, path, size);
      if (!out) { send(404); return; }
      res.set('Content-Security-Policy', "default-src 'none'").set('Content-Type', out.type).status(200).send(out.body);
      return;
    }
    // Only a PDF opens in the page. Anything else (a Word file, or HTML that would run as this site) is downloaded.
    const pdf = type === 'application/pdf';
    const name = fileName(hit.name).replace(/\.pdf$/i, '') + (pdf ? '.pdf' : (path.match(/\.[A-Za-z0-9]{1,8}$/) || [''])[0]);
    res.set('Content-Security-Policy', pdf ? "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'" : "default-src 'none'; sandbox")
      .set('Content-Type', pdf ? 'application/pdf' : 'application/octet-stream')
      .set('Content-Disposition', (pdf ? 'inline' : 'attachment') + '; filename="' + name.replace(/"/g, '') + '"');
    if (meta && meta.size) res.set('Content-Length', String(meta.size));
    res.status(200);
    if (req.method === 'HEAD') { res.end(); return; }
    const s = bucket.file(path).createReadStream();
    await new Promise((ok) => {
      s.on('error', (e) => { logger.warn('[getPortalFile] stream failed', { kind, id, err: e && e.message }); if (!res.headersSent) send(404); else res.destroy(e); ok(); });
      res.on('finish', ok); res.on('close', ok);
      s.pipe(res);
    });
  } catch (e) {
    if (!e || e.code !== 404) logger.warn('[getPortalFile] not served', { kind, id, err: e && e.message });
    if (!res.headersSent) send(404);
  }
}

exports.getPortalFile = onRequest(
  // sharp decodes a full photo when there is no stripped copy yet: a few at a time per instance.
  { region: 'us-central1', invoker: 'public', maxInstances: 20, concurrency: 8, timeoutSeconds: 60, memory: '1GiB' },
  serve
);

module.exports = { getPortalFile: exports.getPortalFile, photoUrls, docUrl, paperUrl, clipUrls, estimatePhotos, photoIsOurs, filedPdfIsOurs, fromDownloadUrl };
