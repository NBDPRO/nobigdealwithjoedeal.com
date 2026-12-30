'use strict';
/**
 * photo-original.js — what the server records about a photo's first file
 * (plan items D1-5a and 4.2a, 2026-12-29). Pure: photo record in, fields out.
 *
 * originalSha256 / originalBytes: a fingerprint of the file as it was first
 * stored, taken by the image pipeline while it already has the file open. Marking
 * a photo up points the record at a new file; the fingerprint stays, so anyone can
 * later show that the file under originalStoragePath is the one that was uploaded.
 * firestore.rules lets no client set or change either field.
 *
 * jobId: the customer's job the photo was taken on. A photo carried only leadId
 * (the customer), so two jobs for one customer shared one pile. The customer
 * page names the job it is open on; every other upload gets the customer's
 * current job here. Nothing reads it yet.
 */

const JOB_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Is `objectName` this record's own first file, not a marked-up copy of it? */
function isFirstFile(photo, objectName) {
  const p = photo || {};
  return p.storagePath === objectName && p.isAnnotated !== true
    && !p.originalPhotoId && !p.originalStoragePath && !p.originalUrl;
}

/** Fields to add for the file just processed. Never replaces a value. */
function firstFileFields(photo, objectName, file) {
  const p = photo || {};
  if (p.originalSha256 || !isFirstFile(p, objectName)) return {};
  if (!file || !/^[0-9a-f]{64}$/.test(file.sha256 || '') || !(file.bytes > 0)) return {};
  return { originalSha256: file.sha256, originalBytes: file.bytes };
}

/** The customer's current job, for a photo that names a customer and no job. */
function jobFields(photo, lead) {
  const p = photo || {}, l = lead || {};
  if (p.jobId || !p.leadId || !JOB_ID_RE.test(String(l.activeJobId || ''))) return {};
  const sameTenant = (l.companyId && l.companyId === p.companyId) || (l.userId && l.userId === p.userId);
  return sameTenant ? { jobId: String(l.activeJobId) } : {};
}

module.exports = { isFirstFile, firstFileFields, jobFields };
