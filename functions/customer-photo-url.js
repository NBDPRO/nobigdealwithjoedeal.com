/**
 * customer-photo-url.js — which link to a job photo a homeowner may be given
 * (2026-12-29).
 *
 * A photo picked from a phone's camera roll is stored as the phone wrote it,
 * and that file can carry the GPS position of the house and the time it was
 * taken. The image pipeline (image-pipeline.js) makes 200 / 600 / 1600 px
 * copies with that data stripped and stamps them on the photo as `urls`. The
 * homeowner pages drew those copies but were ALSO sent the link to the original
 * file, so anyone holding the portal link could download it.
 *
 * safePhotoUrl(p)       the stripped copy's link when there is one, else the
 *                       stored link (a photo older than the pipeline, or one
 *                       uploaded seconds ago: hiding it would leave a gap in
 *                       the homeowner's gallery).
 * swapEstimatePhotos()  an estimate stores { id, url } for the photos a rep
 *                       picked; this looks each one up and swaps the link.
 *
 * Pure apart from the reader passed in.
 */
'use strict';

const MAX_LOOKUPS = 60;

function strippedUrl(p) {
  const u = p && p.urls;
  if (!u || typeof u !== 'object') return null;
  return [u.full, u.med, u.thumb].find((x) => typeof x === 'string' && x) || null;
}

function safePhotoUrl(p) {
  return strippedUrl(p) || (p && typeof p.url === 'string' && p.url) || null;
}

/**
 * photos: the estimate's own list. readPhotos(ids) → Promise<[{ id, data }]>.
 * mayUse(data): is this record really this job's? A photo id on an estimate is
 * whatever the browser saved, so another company's id must not resolve.
 * A failed read keeps the stored links: the estimate still opens.
 */
async function swapEstimatePhotos(photos, readPhotos, mayUse) {
  const list = (Array.isArray(photos) ? photos : []).filter((p) => p && typeof p.url === 'string');
  const ids = [...new Set(list.map((p) => p.id).filter((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)))].slice(0, MAX_LOOKUPS);
  const byId = new Map();
  if (ids.length) {
    try {
      for (const row of await readPhotos(ids)) {
        if (row && row.data && mayUse(row.data)) byId.set(row.id, strippedUrl(row.data));
      }
    } catch (_) { /* keep the stored links */ }
  }
  return list.map((p) => ({ url: byId.get(p.id) || p.url }));
}

module.exports = { strippedUrl, safePhotoUrl, swapEstimatePhotos };
