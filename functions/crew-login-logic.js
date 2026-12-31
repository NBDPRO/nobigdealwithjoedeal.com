'use strict';
/**
 * crew-login-logic.js: the rules behind a crew login (plan item 4.3a, 2026-12-29). Pure, no firebase:
 * tests/crew-login-2026-12-29.test.js. The handlers are in crew-login.js.
 *
 * Records (both closed to every browser in firestore.rules):
 *   crew_logins/{id}          { companyId, name, email, phone, status: invited|active|removed, uid, invitedBy, ... }
 *   crew_job_access/{lead__job} { companyId, leadId, jobId, loginIds: [...] }   who may open this one job
 *
 * jobView() is the ONLY way a job reaches a crew login. It names each field it hands over; a field that is not
 * named here is not sent. Never spread a customer record into it.
 */
const crypto = require('crypto');
const SR = require('./stage-roles');
const J = require('./jobs-logic');
const W = require('./schedule-window');
const { leadIsGone } = require('./portal-authz');

const FLAG = 'crewLogin';
const LOGINS = 'crew_logins';
const ACCESS = 'crew_job_access';
const SOURCE = 'crew_login';                 // photos.source; firestore.rules lets no browser write it
const DAY_MS = 86400000;
const INVITE_DAYS = 30;                      // the same as a team invite
const MAX_LOGINS = 50;
const MAX_PHOTOS_A_DAY = 200;
const PHOTOS_SHOWN = 60;
const PHASES = Object.freeze({ before: 'Before', during: 'During', after: 'After' });
const SHOWN = Object.freeze(['Property', 'Damage', 'Repair']);   // photos.category (types.js); 'Reference' can be a paper
const ID_RE = /^[a-f0-9]{32}$/;              // a login's id, and the page's id for one photo
const JOB_RE = /^[A-Za-z0-9_-]{1,40}$/;

const sha32 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));
const line = (v, max) => str(v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** One record per company and email, so inviting the same person twice is the same login. */
const loginId = (companyId, email) => sha32(companyId + ':' + email);
const accessId = (leadId, jobId) => leadId + '__' + jobId;
const tenantOf = (lead) => str(lead && (lead.companyId || lead.userId));

/** What the office typed → { ok, name, email, phone } or { ok: false, message }. */
function cleanInvite(d) {
  const x = d || {};
  const name = line(x.name, 60), email = str(x.email).toLowerCase(), phone = line(x.phone, 40);
  if (!name) return { ok: false, message: 'Type their name.' };
  if (email.length > 200 || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)) return { ok: false, message: 'Enter a valid email address. They sign in with it.' };
  return { ok: true, name, email, phone };
}

const inviteExpired = (login, nowMs) => login.status === 'invited' && nowMs - ms(login.invitedAt) > INVITE_DAYS * DAY_MS;

/**
 * May this account become a crew login of `companyId`? Decided on the Auth record's claims, never the token's.
 * An account that is anything else already (owner, team member, demo, a customer list of its own) is left alone.
 */
function accountRefusal(claims, companyId, ownsRecords) {
  const c = claims || {};
  if (c.owner === true || c.demo === true || c.companyId || ownsRecords || (c.role && c.role !== 'crew')) return 'account';
  if (c.crewCompanyId && c.crewCompanyId !== companyId) return 'other_company';
  return null;
}

/** The job as its own record: the live card for the current job, else the job's own fields. null = no such job. */
function jobRecord(lead, jobId, job) {
  const l = lead || {};
  const active = l.activeJobId ? jobId === l.activeJobId : jobId === J.FIRST_JOB_ID;
  if (job && job.deleted === true) return null;
  if (active) return l;
  return job ? J.jobView(l, job) : null;
}

/** Can a crew still open it? Not once it is closed, lost, in the trash, or another company's. */
function jobOpen(lead, jobId, job, companyId) {
  if (leadIsGone(lead) || !lead.userId || !companyId || tenantOf(lead) !== companyId) return false;
  const rec = jobRecord(lead, jobId, job);
  return !!rec && !SR.isLost(rec) && SR.canonicalStageKey(rec._stageKey || rec.stage) !== 'closed';
}

/** Words the office wrote for the crew, with any price, phone number or email that slipped in taken out. */
function scrub(v, max) {
  return str(v)
    .replace(/\$\s?\d[\d,]*(\.\d+)?\s?(k\b)?/gi, '')
    .replace(/\b\d[\d,]*(\.\d+)?\s?(dollars|bucks|usd)\b/gi, '')
    .replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, '')
    .replace(/(\+?1[-. ]?)?\(?\b\d{3}\)?[-. ]?\d{3}[-. ]\d{4}\b|\b\d{10}\b|\b\d{3}[-.]\d{4}\b/g, '')
    .replace(/[ \t]{2,}/g, ' ').slice(0, max);
}

/** "Pat M.": the first name and one letter. A name with a number or an @ in it is not a name. */
function shortName(lead) {
  const l = lead || {};
  const words = (str(l.firstName) || str(l.lastName) ? [str(l.firstName), str(l.lastName)] : str(l.name).split(/\s+/)).filter(Boolean);
  if (!words.length || /[\d@]/.test(words.join(''))) return 'Customer';
  const first = words[0].split(/\s+/)[0].slice(0, 30), last = words.length > 1 ? words[words.length - 1] : '';
  return first + (last ? ' ' + last.charAt(0).toUpperCase() + '.' : '');
}

const ymd = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : '');

/** One job as the list shows it. */
function jobRow(lead, jobId, job) {
  const rec = jobRecord(lead, jobId, job) || {};
  const own = job && job.property && typeof job.property.address === 'string' ? job.property.address : '';
  const w = W.normalize(rec);
  return {
    customer: shortName(lead),
    address: scrub(line(own || rec.address, 160), 160),
    start: w ? w.date : '', end: w ? (w.endDate || w.date) : '', time: w ? W.timeLabel(w) : '',
    week: w ? '' : ymd(rec.scheduledWeek),
  };
}

/** The job opened: the list's fields, the saved crew sheet, and the materials by name and count. */
function jobView(lead, jobId, job, orders) {
  const l = lead || {}, cs = l.crewSheet;
  // The crew sheet saved from the signed estimate (signed-paperwork.js), for THIS job. Nothing else stands in for it:
  // scopeOfWork and the estimate can hold the customer's or the insurer's words.
  const sheet = cs && typeof cs === 'object' && (cs.jobId || 'j1') === jobId ? scrub(cs.text, 6000).trim() : '';
  const live = (orders || []).filter((o) => o && o.status !== 'cancelled' && !o.deleted);
  const materials = [];
  live.forEach((o) => (Array.isArray(o.items) ? o.items : []).forEach((i) => {
    const name = i && scrub(line(i.name, 120), 120);
    if (name && materials.length < 120) materials.push({ name, qty: Math.max(0, Number(i.qty) || 0), unit: line(i.unit, 30) });
  }));
  const delivery = live.filter((o) => o.status !== 'delivered').map((o) => ymd(o.deliveryDate)).filter(Boolean).sort()[0] || '';
  return Object.assign(jobRow(lead, jobId, job), {
    sheet, access: sheet ? scrub(l.accessNotes, 1000).trim() : '', materials, delivery,
  });
}

/** Is this photo one a crew on the job may see? Job photos the company or a crew took, of this company and this job. */
function photoShown(p, lead, jobId, leadId) {
  if (!p || p.deleted === true || p.leadId !== leadId) return false;
  if (p.companyId ? p.companyId !== tenantOf(lead) : p.userId !== lead.userId) return false;
  if (p.source === 'homeowner' || !SHOWN.includes(p.category || 'Property')) return false;   // a customer's own upload can be any paper
  const active = lead.activeJobId || J.FIRST_JOB_ID;
  if ((p.jobId || active) !== jobId) return false;
  return pathOk(p.storagePath);
}
/** A picture in the photo store and nowhere else: photos/{uid}/... with no way out of it. */
const pathOk = (v) => typeof v === 'string' && /^photos\/[^/]+\/.+/.test(v) && !/\.\.|\/\//.test(v);

module.exports = {
  FLAG, LOGINS, ACCESS, SOURCE, DAY_MS, INVITE_DAYS, MAX_LOGINS, MAX_PHOTOS_A_DAY, PHOTOS_SHOWN, PHASES, ID_RE, JOB_RE,
  sha32, str, ms, line, loginId, accessId, tenantOf, cleanInvite, inviteExpired, accountRefusal, jobRecord, jobOpen, scrub, shortName,
  jobRow, jobView, photoShown, pathOk,
};
