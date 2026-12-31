'use strict';
/**
 * crew-photo-link-logic.js: the rules behind a crew photo link (plan item 4.3b,
 * 2026-12-29). Pure and dependency-free: tests/crew-photo-link-2026-12-29.test.js.
 * The handlers are in crew-photo-link.js.
 *
 * One link = one job. crew_photo_links/{sha256 of the token} holds
 *   { companyId, leadId, jobId, crewName, createdBy, createdAt, expiresAt,
 *     revokedAt?, photoCount, day, dayCount, lastUploadAt? }
 * The token itself is never stored or logged; it is shown once, to whoever made it.
 */
const crypto = require('crypto');
const SR = require('./stage-roles');
const J = require('./jobs-logic');
const { leadIsGone } = require('./portal-authz');

const FLAG = 'crewPhotoLink';
const COLLECTION = 'crew_photo_links';
const SOURCE = 'crew_link'; // photos.source; firestore.rules lets no browser write it
const DAY_MS = 86400000;
const DAY_CHOICES = Object.freeze([1, 7, 14, 30]);
const DEFAULT_DAYS = 14;
const MAX_PER_LINK = 200;
const MAX_PER_DAY = 100;
const PHASES = Object.freeze({ before: 'Before', during: 'During', after: 'After' });
const TOKEN_RE = /^[A-Za-z0-9]{10,64}$/;   // the homeowner link's shape
const JOB_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UPLOAD_ID_RE = /^[a-f0-9]{32}$/;      // the page's own id for one photo, the same on a retry

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));
const dayOf = (nowMs) => new Date(nowMs).toISOString().slice(0, 10);

/** The tenant a customer record belongs to; a solo owner's own uid. */
const tenantOf = (lead) => String((lead && (lead.companyId || lead.userId)) || '');

/** The name typed for the crew: one line, no markup characters, 60 long. */
const cleanCrewName = (v) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

/** The job a link names, as its own record: the live card for the current job, else the job's own fields. null = no such job. */
function jobRecord(lead, jobId, job) {
  const l = lead || {};
  const active = l.activeJobId ? jobId === l.activeJobId : jobId === J.FIRST_JOB_ID;
  if (job && job.deleted === true) return null;
  if (active) return l;
  return job ? J.jobView(l, job) : null;
}

/** Finished: closed or lost. Work after the install (final photos, invoiced) still takes photos. */
function jobClosed(rec) {
  return !rec || SR.isLost(rec) || SR.canonicalStageKey(rec._stageKey || rec.stage) === 'closed';
}

const REFUSE = Object.freeze({
  unknown: { status: 404, code: 'unknown', error: 'This link does not work. Check that you have the whole link, or ask the office for a new one.' },
  off: { status: 410, code: 'off', error: 'This link was turned off. Ask the office for a new one.' },
  expired: { status: 410, code: 'expired', error: 'This link has run out. Ask the office for a new one.' },
  // Job closed, customer gone, switch off: one answer, so the link says nothing about the job.
  ended: { status: 410, code: 'ended', error: 'This link is no longer in use. Ask the office if you still need it.' },
  full: { status: 429, code: 'full', error: 'This link has taken all the photos it can. Ask the office for a new one.' },
  today: { status: 429, code: 'today', error: 'That is all the photos this link can take today. Try again tomorrow.' },
});

/** The link on its own. null = still good. */
function linkRefusal(link, nowMs) {
  if (!link || typeof link.leadId !== 'string' || !link.leadId || link.leadId.includes('/') || !JOB_RE.test(link.jobId || '') || !link.companyId) return REFUSE.unknown;
  if (link.revokedAt) return REFUSE.off;
  if (!(ms(link.expiresAt) > nowMs)) return REFUSE.expired;
  return null;
}

/** The link against the customer and job it names, as they are now. null = still good. */
function jobRefusal(link, lead, job) {
  if (leadIsGone(lead) || !lead.userId || tenantOf(lead) !== link.companyId) return REFUSE.ended;
  return jobClosed(jobRecord(lead, link.jobId, job)) ? REFUSE.ended : null;
}

/** Photos the link may still take: { left, refusal } */
function room(link, nowMs) {
  const total = MAX_PER_LINK - (Number(link.photoCount) || 0);
  const today = MAX_PER_DAY - (link.day === dayOf(nowMs) ? Number(link.dayCount) || 0 : 0);
  return { left: Math.max(0, Math.min(total, today)), refusal: total <= 0 ? REFUSE.full : (today <= 0 ? REFUSE.today : null) };
}

/** The street line of the job's address: no city, no unit notes after a comma, and never a phone or email typed in the box. */
function streetOf(lead, jobId, job) {
  const own = job && job.property && typeof job.property.address === 'string' ? job.property.address : '';
  const a = String(own || (lead && lead.address) || '').split(/[,\n(;]/)[0].replace(/\s+/g, ' ').trim().slice(0, 80);
  return /@|\d{3}\D{0,2}\d{3}\D?\d{4}/.test(a) ? '' : a;
}

/** What a signed-in person sees about a job's link. The token is not in it: nobody can read it back. */
function linkView(link, nowMs) {
  const r = linkRefusal(link, nowMs);
  return {
    state: r ? r.code : 'on',
    crewName: link.crewName || '',
    expiresAt: ms(link.expiresAt) || null,
    createdAt: ms(link.createdAt) || null,
    photoCount: Number(link.photoCount) || 0,
    lastUploadAt: ms(link.lastUploadAt) || null,
  };
}

module.exports = {
  FLAG, COLLECTION, SOURCE, DAY_MS, DAY_CHOICES, DEFAULT_DAYS, MAX_PER_LINK, MAX_PER_DAY, PHASES, TOKEN_RE, JOB_RE, UPLOAD_ID_RE, REFUSE,
  sha256, ms, dayOf, tenantOf, cleanCrewName, jobRecord, jobClosed, linkRefusal, jobRefusal, room, streetOf, linkView,
};
