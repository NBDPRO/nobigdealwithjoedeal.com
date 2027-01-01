'use strict';
/**
 * photo-report-gallery.js: the server half of the photo report parts behind the client flag photoReportBuilder
 * (plan item 4.5, 2026-12-29). The browser half is docs/pro/js/photo-report-builder.js.
 *
 *   applyDetails(payload)   render-pdf.js runs every photoReport payload through this. A payload with a `details` key
 *                           prints location, direction and date and time only where that switch is exactly true.
 *                           Anything else (missing, "true", a broken value) is off, and an off fact is taken out of
 *                           the payload, not hidden. Photos are rebuilt from a list of known fields, so a new field
 *                           cannot slip through. A payload without the key is the report as it always was.
 *   pin(db, o)              createReportShareToken: the rep's list of photos (leads/{id}/documents.gallery, which a
 *                           client writes) becomes a list this file can serve: each photo is read again, must belong
 *                           to this customer, and must have a stripped copy (image-pipeline.js) under its own
 *                           uploader's folder. The untouched original is never named here.
 *   serve(o)                getSharedReport, for a link with a pinned list: the phone page, one photo, a zip, the PDF.
 *                           Every one of them runs after the link's own on / off / run-out checks. No storage path,
 *                           download token or photo id is in any answer: photos are numbers on the link.
 */
const CW = require('./claim-wording-filter');

const MAX_PHOTOS = 200, MAX_SECTIONS = 12, MAX_PAIRS = 12;
const ZIP_PHOTOS = 25, ZIP_BYTES = 26 * 1024 * 1024, ZIPS_AT_ONCE = 2, PHOTOS_PER_MINUTE = 600;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v, max) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max || 400);
const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#039;');

/** Only an exact true turns a detail on. */
function details(d) {
  const x = obj(d);
  return { location: x.location === true, direction: x.direction === true, dateTime: x.dateTime === true };
}

// ── words (photo-report-builder.js has the same two rules; tests compare them) ──
const NEVER_MATCHING = /\b(?:mis-?|un)?match(?:es|ed|ing)?\b/i, NEVER_INSPECTION = /\b(?:re-?)?inspect(?:s|ed|ing|ions?|ors?)?\b/i;
/** The claim wording filter, plus: never "matching", and never "inspection" to a homeowner. Drops the sentence. */
function words(text, mode) {
  const t = CW.cleanText(typeof text === 'string' ? text : '');
  const bad = (s) => NEVER_MATCHING.test(s) || (mode !== 'adjuster' && NEVER_INSPECTION.test(s));
  if (!bad(t)) return t;
  return t.match(/[^.!?\n]*(?:[.!?]+|\n|$)\s*/g).filter((s) => !bad(s)).join('').trim();
}

// ── the PDF ───────────────────────────────────────────────────────────
/** A copy the image pipeline made, by its address. The original upload never has /_variants/ in it. */
const STRIPPED = (url) => typeof url === 'string' && /^https:\/\//i.test(url) && /(?:\/|%2F)_variants(?:\/|%2F)/i.test(url);

/** ownUrls: addresses this server made itself (photo-set.js shelf), good to print beside the pipeline's copies. */
function applyDetails(payload, ownUrls) {
  if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'details')) return payload;
  const d = details(payload.details), mode = payload.mode === 'adjuster' ? 'adjuster' : 'homeowner', w = (t) => words(t, mode);
  const isStripped = (u) => STRIPPED(u) || (!!ownUrls && ownUrls.has(u));
  const photo = (p) => {
    const x = obj(p);
    if (!isStripped(x.url)) return null;
    const place = str(x.location, 160);
    let caption = w(x.caption);
    if (!d.location && place && str(caption).toLowerCase() === place.toLowerCase()) caption = '';
    const out = { url: x.url, caption, damageType: w(x.damageType), severity: w(x.severity), scaleNote: w(x.scaleNote), annotated: x.annotated === true };
    if (Number(x.n) > 0) out.n = Number(x.n);
    if (d.location) out.location = w(place);
    if (d.direction) out.direction = w(str(x.direction, 40));
    if (d.dateTime) out.dateLabel = str(x.dateLabel, 60);
    return out;
  };
  const n = obj(payload.notes);
  const out = Object.assign({}, payload, {
    details: d, mode,
    opts: Object.assign({}, obj(payload.opts), { showLocation: d.location, showDate: d.dateTime }),
    notes: { coverLetter: w(n.coverLetter), summaryBody: w(n.summaryBody), closing: w(n.closing) },
    coverTagline: w(payload.coverTagline),
    coverPhoto: isStripped(payload.coverPhoto) ? payload.coverPhoto : null,
    coverCaption: d.location ? w(payload.coverCaption) : '',
    sections: list(payload.sections).map((s) => Object.assign({}, obj(s), { title: w(obj(s).title), note: w(obj(s).note), photos: list(obj(s).photos).map(photo).filter(Boolean) })),
    toc: list(payload.toc).map((t) => ({ title: w(obj(t).title), count: Number(obj(t).count) || 0 })),
    pairs: list(payload.pairs).filter((p) => isStripped(obj(obj(p).before).url) && isStripped(obj(obj(p).after).url)).map((p) => {
      const side = (x) => (Number(x.n) > 0 ? { url: x.url, n: Number(x.n) } : { url: x.url });
      const pair = { before: side(p.before), after: side(p.after), caption: w(p.caption) };
      if (d.location) pair.location = w(p.location);
      return pair;
    }),
  });
  if (payload.notTaken) out.notTaken = list(payload.notTaken).map((r) => ({ shot: w(obj(r).shot), why: w(obj(r).why) })).filter((r) => r.shot && r.why);
  delete out.legacyPhases;   // the old three-section shape prints locations without asking
  return out;
}

// ── the list behind a shared link ─────────────────────────────────────
/** 'photos/{uid}/…/_variants/x_full.webp' from a stripped copy's address in this bucket, or ''. */
function variantPath(url, bucketName) {
  const m = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/([^/?#]+)\/o\/([^/?#]+)(?:\?|$)/.exec(typeof url === 'string' ? url : '');
  if (!m || m[1] !== bucketName) return '';
  let path = '';
  try { path = decodeURIComponent(m[2]); } catch (_) { return ''; }
  return /^photos\/[A-Za-z0-9_-]{1,128}\/(?:[^/\\]+\/)*_variants\/[^/\\]+_(?:full|med)\.webp$/.test(path) && !path.includes('..') ? path : '';
}

/** Is this photo record this customer's, in this customer's company? */
function mayUse(photo, lead, leadId) {
  if (!photo || photo.leadId !== leadId || photo.deleted === true || !photo.userId) return false;
  return photo.userId === lead.userId || (!!lead.companyId && photo.companyId === lead.companyId);
}

async function brandName(db, companyId, platformId) {
  try {
    const s = await db.doc(`companyProfile/${companyId}`).get();
    const name = s.exists ? str(obj(obj(s.data()).brand).legalName, 80) : '';
    if (name) return name;
  } catch (_) { /* no name is better than another company's */ }
  return String(companyId) === platformId ? 'No Big Deal Home Solutions' : '';
}

/**
 * o: { gallery, lead, leadId, bucketName, companyId, platformId, shelf }. shelf: the one shared set (photo-set.js) while its
 * switch is on, and then only its photos are listed, each under its shared number. Answers the record kept on the link, or null when
 * no photo on the list can be served (the link then opens the PDF, as every link did before).
 */
async function pin(db, o) {
  const raw = obj(o.gallery), mode = raw.mode === 'adjuster' ? 'adjuster' : 'homeowner', d = details(raw.details), w = (t, max) => words(str(t, max), mode);
  const asked = [], at = new Map();
  const want = (id, facts, s) => {
    if (typeof id !== 'string' || !ID_RE.test(id)) return -1;
    if (at.has(id)) return at.get(id);
    if (asked.length >= MAX_PHOTOS) return -1;
    asked.push({ id, facts: obj(facts), s });
    at.set(id, asked.length - 1);
    return asked.length - 1;
  };
  const sections = list(raw.sections).slice(0, MAX_SECTIONS).map((s, i) => {
    list(obj(s).photos).forEach((p) => want(obj(p).id, p, i));
    return { title: w(obj(s).title, 120), note: words(typeof obj(s).note === 'string' ? s.note.slice(0, 2000) : '', mode) };
  });
  const pairs = list(raw.pairs).slice(0, MAX_PAIRS).map((p) => ({ b: want(obj(p).before, {}, -1), a: want(obj(p).after, {}, -1), caption: w(obj(p).caption, 300) }));
  if (!asked.length) return null;

  const snaps = await db.getAll(...asked.map((x) => db.doc(`photos/${x.id}`)));
  const place = [], items = [];
  let kept = 0;   // on the report, but not a shared photo
  asked.forEach((x, i) => {
    const photo = snaps[i] && snaps[i].exists ? snaps[i].data() : null;
    if (!mayUse(photo, o.lead, o.leadId)) return;
    const shared = o.shelf ? o.shelf.find({ id: x.id }) : null;
    if (o.shelf && !shared) { kept++; return; }
    const urls = obj(photo.urls), mine = (p) => (p && p.split('/')[1] === photo.userId ? p : '');
    const full = mine(variantPath(urls.full, o.bucketName)), med = mine(variantPath(urls.med, o.bucketName));
    if (!full && !med) return;
    const f = x.facts, it = { full: full || med, med: med || full, s: x.s, ...(shared ? { id: x.id } : {}), n: shared ? shared.n : (Number(f.n) > 0 ? Math.floor(Number(f.n)) : 0), caption: w(f.caption), tag: w(f.tag, 120), scale: w(f.scale, 160) };
    if (d.location) it.location = w(f.location, 160);
    if (d.direction) it.direction = w(f.direction, 40);
    if (d.dateTime) it.when = str(f.when, 60);
    if (!d.location && str(f.location) && it.caption.toLowerCase() === str(f.location).toLowerCase()) it.caption = '';
    place[i] = items.length;
    items.push(it);
  });
  if (!items.length) return null;
  return {
    v: 1, mode, details: d, title: w(raw.title, 120), brand: await brandName(db, o.companyId, o.platformId), sections, items, missing: asked.length - items.length - kept, ...(o.shelf ? { shared: true } : {}),
    pairs: pairs.map((p) => ({ b: place[p.b], a: place[p.a], caption: p.caption })).filter((p) => p.b != null && p.a != null),
  };
}

// ── the page ──────────────────────────────────────────────────────────
// connect-src: the page's own view beacon (view-beacon.js, J-129), same origin only.
const PAGE_CSP = ["default-src 'none'", "connect-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'"].join('; ');
const zipsOf = (g) => Math.ceil(g.items.length / ZIP_PHOTOS);

/** Everything under a photo that the report shows, in one line each. Off details were never stored. */
function linesOf(it, d) {
  const out = [];
  if (it.caption) out.push(it.caption);
  if (it.tag) out.push(it.tag);
  if (it.scale) out.push('Scale: ' + it.scale);
  if (d.location && it.location) out.push(it.location);
  if (d.direction && it.direction) out.push('Facing ' + it.direction);
  if (d.dateTime && it.when) out.push(it.when);
  return out;
}

function pageHtml(token, g) {
  const base = '/report/' + esc(token), d = details(g.details), nameOf = (it, i) => 'Photo ' + (it.n || i + 1);
  const tile = (it, i, label) => {
    const lines = linesOf(it, d);
    return '<a class="rg-tile" data-rg="' + i + '" data-rg-name="' + esc(label || nameOf(it, i)) + '" href="' + base + '/photo/' + i + '/full"><img src="' + base + '/photo/' + i + '" alt="' + esc([label || nameOf(it, i)].concat(lines.slice(0, 1)).join(': ')) + '" loading="lazy" decoding="async">'
      + (label ? '<b class="rg-stamp">' + esc(label) + '</b>' : (it.n ? '<b class="rg-num">' + it.n + '</b>' : ''))
      + (label || !lines.length ? '' : '<span class="rg-cap">' + lines.map((l) => '<span>' + esc(l) + '</span>').join('') + '</span>') + '</a>';
  };
  const here = (i) => !g.items[i].off;   // taken back since (photo-set.js trim)
  const pairs = g.pairs.filter((p) => here(p.b) && here(p.a)).map((p) => '<figure class="rg-pair"><div class="rg-two">' + tile(g.items[p.b], p.b, 'Before') + tile(g.items[p.a], p.a, 'After') + '</div>' + (p.caption ? '<figcaption>' + esc(p.caption) + '</figcaption>' : '') + '</figure>').join('');
  const sections = g.sections.map((s, i) => {
    const tiles = g.items.map((it, k) => (it.s === i && !it.off ? tile(it, k) : '')).join('');
    return tiles ? '<section class="rg-sec"><h2>' + esc(s.title || 'Photos') + '</h2>' + (s.note ? '<p>' + esc(s.note) + '</p>' : '') + '<div class="rg-grid">' + tiles + '</div></section>' : '';
  }).join('');
  const total = g.items.filter((it) => !it.off).length, n = total ? zipsOf(g) : 0;
  const zips = Array.from({ length: n }, (_, i) => '<a class="rg-btn" data-rg-zip href="' + base + '/zip/' + i + '" download>' + (n === 1 ? 'Download the photos' : 'Download photos ' + (i * ZIP_PHOTOS + 1) + ' to ' + Math.min(g.items.length, (i + 1) * ZIP_PHOTOS)) + '</a>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow">'
    + '<meta name="referrer" content="no-referrer"><title>' + esc(g.title || 'Photo report') + '</title><link rel="stylesheet" href="/pro/css/report-gallery.css?v=1">'
    + '<meta name="nbd-report-token" content="' + esc(token) + '"><script src="/pro/js/view-beacon.js?v=1" defer></script><script src="/pro/js/report-gallery.js?v=1" defer></script></head><body class="rg">'
    + '<header class="rg-top">' + (g.brand ? '<p>' + esc(g.brand) + '</p>' : '') + '<h1>' + esc(g.title || 'Photo report') + '</h1><p>' + total + (g.shared ? ' selected project photo' : ' photo') + (total === 1 ? '' : 's') + '. Tap one to see it large.</p></header>'
    + '<main>' + (pairs ? '<section class="rg-sec"><h2>Before and after</h2>' + pairs + '</section>' : '') + sections
    + (g.missing > 0 ? '<p class="rg-note">' + g.missing + ' more ' + (g.missing === 1 ? 'photo is' : 'photos are') + ' in the PDF only.</p>' : '')
    + '<div class="rg-get"><a class="rg-btn rg-btn-main" href="' + base + '/pdf">Open the full report (PDF)</a>' + zips + '</div></main></body></html>';
}

/** '/report/{token}/pdf | zip/{n} | photo/{n} | photo/{n}/full' → { token, what, i, full }, else null. */
function route(path) {
  const m = /^.*\/report\/([A-Za-z0-9]{10,64})\/(?:(pdf)|(zip)\/(\d{1,3})|(photo)\/(\d{1,3})(\/full)?)\/?$/.exec(path || '');
  return m ? { token: m[1], what: m[2] || m[3] || m[5], i: Number(m[4] || m[6] || 0), full: !!m[7] } : null;
}

// One page asks for every photo on it, so photos have their own count, kept in this process: a counter in Firestore
// would be a write per picture. The page, the PDF and the zip stay on the shared limit.
const seen = new Map();
function photoAllowed(ip, now) {
  const at = Math.floor(now / 60000), k = seen.get(ip);
  if (seen.size > 5000) seen.clear();
  if (!k || k.at !== at) { seen.set(ip, { at, n: 1 }); return true; }
  k.n++;
  return k.n <= PHOTOS_PER_MINUTE;
}

/** The copy's bytes. Only image/webp leaves here, whatever the object says it is. */
async function readCopy(bucket, path) {
  const f = bucket.file(path), [meta] = await f.getMetadata();
  if (String(meta.contentType || '') !== 'image/webp') throw new Error('not a stripped copy');
  const [buf] = await f.download();
  return buf;
}

let zipping = 0;
async function zipOf(g, part, bucket) {
  const files = [], ns = g.items.map((x) => x.n), named = ns.every(Boolean) && new Set(ns).size === ns.length;   // Photo 7 downloads as photo-007
  let bytes = 0, k = part * ZIP_PHOTOS;
  for (const it of g.items.slice(k, k + ZIP_PHOTOS)) {
    k++;
    if (it.off) continue;
    let data;
    // A photo the company has deleted since is gone from the page too; the rest still download.
    try { data = await readCopy(bucket, it.full); } catch (_) { continue; }
    // Never drop a photo from the download without a word: past the size a phone and the host take, the smaller copy.
    if (bytes + data.length > ZIP_BYTES && it.med !== it.full) data = await readCopy(bucket, it.med);
    bytes += data.length;
    files.push({ name: 'photo-' + String(named ? it.n : k).padStart(3, '0') + '.webp', data });
  }
  if (!files.length) throw new Error('no photo could be read');
  return require('./zip-lite').buildZip(files);
}

/**
 * o: { req, res, token, tok, way (route() or null), bucket, errPage, servePdf, onOpen, logger }.
 * getSharedReport has already refused a link that is off, run out or unknown.
 */
async function serve(o) {
  const { req, res, token, tok, way, errPage } = o, g = tok.gallery;
  const head = (type, cache) => res.status(200).set('Content-Type', type).set('X-Content-Type-Options', 'nosniff').set('X-Robots-Tag', 'noindex, nofollow').set('Referrer-Policy', 'no-referrer').set('Cache-Control', cache);
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') { errPage(405, 'This report link is invalid.'); return; }
  if (!way) {
    await o.onOpen();
    head('text/html; charset=utf-8', 'no-store').set('Content-Security-Policy', PAGE_CSP).send(pageHtml(token, g));
    return;
  }
  if (way.what === 'pdf') { await o.servePdf(); return; }
  try {
    if (way.what === 'photo') {
      const it = g.items[way.i];
      if (!it || it.off) { errPage(404, 'This photo is no longer available.'); return; }
      const buf = await readCopy(o.bucket, way.full ? it.full : it.med);
      // Kept by this visitor's own browser for ten minutes at most, so a link that is turned off stops soon after.
      head('image/webp', 'private, max-age=600').set('Content-Security-Policy', "default-src 'none'; sandbox").send(buf);
      return;
    }
    if (way.i >= zipsOf(g)) { errPage(404, 'This download is no longer available.'); return; }
    if (zipping >= ZIPS_AT_ONCE) { res.set('Retry-After', '10'); errPage(503, 'The download is busy. Go back and try again in a minute.'); return; }
    zipping++;
    let zip;
    try { zip = await zipOf(g, way.i, o.bucket); } finally { zipping--; }
    head('application/zip', 'no-store').set('Content-Security-Policy', "default-src 'none'")
      .set('Content-Disposition', 'attachment; filename="photos' + (zipsOf(g) > 1 ? '-' + (way.i + 1) : '') + '.zip"').send(zip);
  } catch (e) {
    o.logger.warn('[getSharedReport] gallery file failed', { token: token.slice(0, 6), what: way.what, err: e && e.message });
    errPage(404, way.what === 'photo' ? 'This photo is no longer available.' : 'This download is no longer available.');
  }
}

module.exports = { applyDetails, details, words, isStripped: STRIPPED, variantPath, mayUse, pin, pageHtml, route, photoAllowed, serve, PAGE_CSP, ZIP_PHOTOS, NEVER_MATCHING, NEVER_INSPECTION };
