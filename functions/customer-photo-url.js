/**
 * customer-photo-url.js — the stripped copy of a job photo, for paper a
 * homeowner or a carrier is given (2026-12-29).
 *
 * A photo picked from a phone's camera roll is stored as the phone wrote it,
 * and that file can carry the GPS position of the house and the time it was
 * taken. The image pipeline (image-pipeline.js) makes 200 / 600 / 1600 px
 * copies with that data stripped and stamps them on the photo as `urls`.
 *
 * The customer's own pages do not use these links: they are given addresses of
 * ours, checked on every load (portal-files.js).
 */
'use strict';

/** The largest stripped copy's link, or null when the photo has none yet. */
function strippedUrl(p) {
  const u = p && p.urls;
  if (!u || typeof u !== 'object') return null;
  return [u.full, u.med, u.thumb].find((x) => typeof x === 'string' && x) || null;
}

module.exports = { strippedUrl };
