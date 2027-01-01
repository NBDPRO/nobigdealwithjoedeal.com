'use strict';
/**
 * sub-signoff-logic.js: the rules behind a job sheet link for a sub (ADD-07, flag subSignoff, 2026-12-29).
 * Pure and dependency-free: tests/sub-signoff-2026-12-29.test.js. The handlers are in sub-signoff.js.
 *
 * One link = one sub, one job, one job sheet exactly as it read when the link was made.
 * sub_signoff_links/{sha256 of the token} holds
 *   { companyId, company, leadId, jobId, subId, subName, sheet, line, textHash, createdBy, createdAt, expiresAt,
 *     revokedAt?, signed?: { name, at, textHash } }
 * The token itself is never stored or logged; it is shown once, to whoever made it.
 *
 * LINE is the whole statement a sub confirms: a receipt that they read the sheet. It is not an agreement, and no
 * terms are added here. The company has no sub agreement text saved in the CRM to show beside it.
 */
const crypto = require('crypto');
const SR = require('./stage-roles');
const J = require('./jobs-logic');
const { leadIsGone } = require('./portal-authz');
const PW = require('./sub-paperwork-logic');

const FLAG = 'subSignoff';
const COLLECTION = 'sub_signoff_links';
const LINE = 'I read this job sheet.';
const DAY_MS = 86400000;
const DAY_CHOICES = Object.freeze([1, 3, 7, 14]);
const DEFAULT_DAYS = 7;
const MAX_SHEET = 12000;
const TOKEN_RE = /^[A-Za-z0-9]{10,64}$/;   // the homeowner link's shape
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const JOB_RE = /^[A-Za-z0-9_-]{1,40}$/;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));

/** The tenant a customer record belongs to; a solo owner's own uid. */
const tenantOf = (lead) => String((lead && (lead.companyId || lead.userId)) || '');
/** A typed name: one line, no markup characters, 80 long. */
const cleanName = (v) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

// Money however it is typed: $500, 500$, USD 300, 850 dollars, or a number beside cost, margin, price or crew pay. A number
// with a length after it ("a margin of 2 in") is work, not money. English and Spanish, as the sheet can carry both.
const PAY = '(?:costs?|margins?|mark-?ups?|profits?|prices?|priced|crew pay|sub pay|pays?|paid|paying|labou?r rate|costo|precio|pago|margen|ganancia)';
const NOT_LENGTH = '(?![\\d,.]*\\d|\\s*(?:"|”|\'|’|in\\b|inch|ft\\b|feet|foot|mm\\b|cm\\b))';
const MONEY = [
  /\$\s*\d|\d\s*\$/, /\b(?:usd|us dollars?)\b[\s:.]*\d/i, /\d\s*(?:usd|dollars?|bucks|d[oó]lares)\b/i,
  new RegExp('\\b' + PAY + '\\b[\\s:=~-]*(?:(?:is|at|of|to|the|for|them|crew|sub|about|rate|total|es|de)\\b[\\s:=~-]*){0,3}\\d[\\d,.]*' + NOT_LENGTH, 'i'),
  new RegExp('\\d\\s*%?\\s*(?:margins?|mark-?up|profit|crew pay|sub pay)\\b', 'i'),
];
// A gate, door, lockbox or alarm code: "Gate code 4821", "code for the garage: 77-31", "keypad 1234*", "código del portón 4821".
// Three digits or more. A building, color or product code is work, and so is a door size on its own.
const CODE = '(?<!\\b(?:to|per|colou?r|paint|item|product|stock|model|building)\\s{1,3})\\b(?:codes?|combo|combination|pin|passcode|c[oó]digo|clave)\\b';
const DIGITS = '(?:\\s|[^\\w\\s])*(?:(?:is|es)\\b\\W*)?[a-z]{0,3}\\d(?:[\\s-]?\\d){2,}';
const ENTRY = '\\b(?:gates?|doors?|garage|lock ?box|key ?box|key ?pad|alarm|entry|entrance|access|port[oó]n|puerta|garaje|candado|alarma)';
const ENTRY_CODE = [
  new RegExp(ENTRY + '[^.]{0,30}?' + CODE + DIGITS, 'i'),
  new RegExp(CODE + '[^.\\d]{0,30}?' + ENTRY + DIGITS, 'i'),
  new RegExp(CODE + DIGITS + '\\W{1,3}(?:for|to|on|opens|de|del|para)\\b[^.]{0,12}?' + ENTRY, 'i'),
  new RegExp('\\b(?:gate|lock ?box|key ?box|key ?pad|port[oó]n|candado)\\W{0,3}\\d[\\d-]{2,}(?!\\s*(?:"|\'|in\\b|inch|ft\\b|feet|sq\\b|sf\\b|lf\\b|lbs?\\b))', 'i'),
];
/** The customer's own phone numbers and emails, from every such field on their record. */
function contactsOf(lead) {
  const phones = [], emails = [];
  Object.keys(lead || {}).forEach((k) => [].concat(lead[k]).forEach((v) => {
    if (typeof v !== 'string' && typeof v !== 'number') return;
    if (/phone|mobile|cell/i.test(k)) { const d = String(v).replace(/\D/g, ''); if (d.length >= 7 && d.length <= 15) phones.push(d.slice(-7)); }
    else if (/email/i.test(k)) (String(v).match(/[^\s,;<>]+@[^\s,;<>]+/g) || []).forEach((e) => emails.push(e.toLowerCase()));
  }));
  return { phones, emails };
}
/** true = the sheet carries money, a gate or door code, or the customer's phone or email. Typed scope and access notes can hold either. */
function hasPrivate(sheet, lead) {
  const c = contactsOf(lead), low = sheet.toLowerCase();
  return MONEY.concat(ENTRY_CODE).some((re) => re.test(sheet)) || c.emails.some((e) => low.includes(e))
    || c.phones.some((d) => new RegExp('(^|\\D)(?:1?\\d{3})?[\\s().-]*' + d.split('').join('[\\s().-]*') + '(?!\\d)').test(sheet));
}

/** The sheet as stored: plain text. → { ok, sheet } | { ok: false, error }. Private details are never let through. */
function cleanSheet(v, lead) {
  const sheet = (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
  if (!sheet) return { ok: false, error: 'There is no job sheet to send yet.' };
  if (sheet.length > MAX_SHEET) return { ok: false, error: 'This job sheet is too long for a link.' };
  if (hasPrivate(sheet, lead)) return { ok: false, error: 'The job sheet has private details in it. Take them out first.' };
  return { ok: true, sheet };
}
/** The hash of exactly what the page shows: the sheet and the line under it. */
const textHash = (sheet, line) => sha256(sheet + '\n\n' + line);

/** The company's own rule: no sub works with insurance that has ended. */
const LAPSED = 'Sub insurance has ended. This sub can\'t work until a current certificate is on file.';
/** true = a liability or workers' comp certificate on file ended before today. A missing one only warns. */
function insuranceEnded(sub, nowMs, tz) {
  const today = PW.ymdInZone(nowMs, tz || PW.DEFAULT_TZ);
  // The paperwork tracker saves the liability date under both names; the Production roster form saves insuranceExpiry alone,
  // so when the two differ that one was typed last.
  const s = Object.assign({}, sub);
  if (s.insuranceExpiry) s.glExpiry = s.insuranceExpiry;
  return PW.datedPapers(s).some((p) => p.kind !== 'license' && /^\d{4}-\d{2}-\d{2}$/.test(p.expiry) && p.expiry < today);
}

/** The job on the customer's card: the one the job sheet, its sub and its orders belong to. */
const currentJob = (lead) => (lead && typeof lead.activeJobId === 'string' && JOB_RE.test(lead.activeJobId) ? lead.activeJobId : J.FIRST_JOB_ID);
/** The job a link names, as its own record: the live card for the current job, else the job's own fields. null = no such job. */
function jobRecord(lead, jobId, job) {
  const l = lead || {};
  if (job && job.deleted === true) return null;
  if (l.activeJobId ? jobId === l.activeJobId : jobId === J.FIRST_JOB_ID) return l;
  return job ? J.jobView(l, job) : null;
}
function jobClosed(rec) { return !rec || SR.isLost(rec) || SR.canonicalStageKey(rec._stageKey || rec.stage) === 'closed'; }

const REFUSE = Object.freeze({
  unknown: { status: 404, code: 'unknown', error: 'This link does not work. Check that you have the whole link, or ask the office for a new one.' },
  off: { status: 410, code: 'off', error: 'This link was turned off. Ask the office for a new one.' },
  expired: { status: 410, code: 'expired', error: 'This link has run out. Ask the office for a new one.' },
  // Job closed, customer gone, switch off, insurance ended: one answer, so the link says nothing about the job or the sub.
  ended: { status: 410, code: 'ended', error: 'This link is no longer in use. Ask the office if you still need it.' },
  name: { status: 400, code: 'name', error: 'Type your name first.' },
  reload: { status: 409, code: 'reload', error: 'Reload the page and read the sheet again.' },
});

/** The link on its own. null = still good. */
function linkRefusal(link, nowMs) {
  if (!link || !ID_RE.test(link.leadId || '') || !JOB_RE.test(link.jobId || '') || !link.companyId || !link.sheet) return REFUSE.unknown;
  if (link.revokedAt) return REFUSE.off;
  return ms(link.expiresAt) > nowMs ? null : REFUSE.expired;
}
/** The link against the customer and job it names, as they are now. null = still good. */
function jobRefusal(link, lead, job) {
  if (leadIsGone(lead) || !lead.userId || tenantOf(lead) !== link.companyId) return REFUSE.ended;
  // Another sub is on the customer now. A job's own record does not say who its sub is, so this ends the link whichever job
  // is on the card: opening a second job must not bring back a link whose sub was taken off.
  if (lead.subId !== link.subId) return REFUSE.ended;
  return jobClosed(jobRecord(lead, link.jobId, job)) ? REFUSE.ended : null;
}

const signedView = (link) => (link && link.signed ? { name: link.signed.name, at: ms(link.signed.at), textHash: link.signed.textHash } : null);

/**
 * What the office sees for one sub on one job: the newest link, and the last time the sub confirmed.
 * changed = the job sheet reads differently today from the one they confirmed; null = today's cannot be compared (empty,
 * too long, or it holds private details). The token is never in it.
 */
function officeView(links, sheetNow, nowMs, lead) {
  const rows = (links || []).slice().sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  const newest = rows[0], done = rows.filter((r) => r.signed).sort((a, b) => ms(b.signed.at) - ms(a.signed.at))[0];
  const bad = newest && linkRefusal(newest, nowMs), signed = signedView(done), now = cleanSheet(sheetNow, lead);
  return {
    link: newest ? { state: bad ? bad.code : 'on', subName: newest.subName || '', expiresAt: ms(newest.expiresAt), createdAt: ms(newest.createdAt) } : null,
    signed: signed ? Object.assign(signed, { changed: now.ok ? textHash(now.sheet, done.line) !== signed.textHash : null }) : null,
  };
}

module.exports = {
  FLAG, COLLECTION, LINE, DAY_MS, DAY_CHOICES, DEFAULT_DAYS, MAX_SHEET, TOKEN_RE, ID_RE, JOB_RE, REFUSE, LAPSED,
  sha256, ms, tenantOf, cleanName, hasPrivate, cleanSheet, textHash, insuranceEnded, currentJob, jobRecord, jobClosed, linkRefusal, jobRefusal, signedView, officeView,
};
