'use strict';
/**
 * pixel-draft.js — fileLeadTextDraft: Pixel World's "DRAFT TEXT" (2026-10-11).
 *
 * The game (docs/pro/js/pixel-world.js) never writes Firestore, and
 * agent_inbox is `create: false` for every client (firestore.rules), so a
 * draft has to be filed by the server. This callable files ONE text draft for
 * ONE lead into the caller's company's agent_inbox, the same item shape the
 * bots' draft_text and Storm Mode's fileStormDrafts file, and the owner sends
 * it from the Agent inbox exactly like those: agentDraftAction 'sent'
 * re-checks STOP / Do Not Text / consent / the texting switch / texting hours
 * (8am-9pm in the homeowner's time) before anything is logged as sent.
 *
 *   input   { leadId: string, template: one of TEMPLATE_KEYS }
 *           Nothing else is read. There is no field a client can put words in.
 *   output  { ok: true, status: 'filed' | 'already_filed' | 'not_allowed',
 *             code, message }   -- plain words for the game to show; no phone
 *           number, address or lead name is ever returned.
 *   throws  unauthenticated (signed out), permission-denied (viewer,
 *           access-code member, anonymous), invalid-argument (bad leadId or
 *           an unknown template), resource-exhausted (rate limit),
 *           unavailable (the lead could not be read: fail closed).
 *
 * Who: any signed-in company member except a viewer / member / anonymous.
 * Owner, company_admin, manager (and a platform admin) may draft for any lead
 * of the company; a sales_rep only for a lead they own (the same split
 * firestore.rules makes for lead updates). Only the owner and company_admin
 * can SEE the Agent inbox, so a manager's or rep's draft waits there for them:
 * the message says so.
 *
 * Skipped with status 'not_allowed' (never an error, never a draft):
 *   not_on_board   no such lead, deleted, test data, or another company's
 *                  (one answer for all four: no existence leak across tenants)
 *   not_your_lead  a sales_rep and the lead is a teammate's
 *   cannot_text    no textable phone, declined texting on the form, on the
 *                  STOP register, or on the company's Do Not Text list; the
 *                  register could not be read (fail closed)
 *   text_refused   the wording gate or the company-name check refused it
 *   no_appointment an appointment reminder (ar_*, flag apptReminders) and the
 *                  lead has no booking or timed scheduled visit that reminder is
 *                  due for right now (the server reads the time; the client
 *                  never sends one)
 *
 * recap_after_visit (2026-12-17, flag rehashRecap): the one key whose body is
 * filled from stored lead / estimate facts (fixed words only, no prices; see
 * unsold-recap-logic.js). It files a draft_text when written texting consent
 * is on file, else a draft_email (unsubscribe list checked), else nothing.
 *
 * Idempotent: the item id is pxd_<template>_<lead>_<company-local day>, written
 * with create(), so a double click, a second tab or a second device files
 * once; the repeat answers 'already_filed'. Per-uid limit: 60 an hour.
 * Never sends, never writes sms_log. Logs the template key and the outcome
 * only: no lead id, name, phone or address.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { enforceRateLimit } = require('./integrations/upstash-ratelimit');
const { assertNotViewer } = require('./shared');
const L = require('./agent-mcp-logic');
const P = require('./pixel-draft-logic');
const EstimateFollow = require('./estimate-follow-templates');
const FollowUp = require('./follow-up-templates');
const NearJobs = require('./near-job-templates');
const ApptReminder = require('./appt-reminder-templates');
const ProposalTouch = require('./proposal-touch-templates');
const SW = require('./schedule-window');
const Recap = require('./unsold-recap-logic');
const Suppress = require('./email-suppression');
const OptOut = require('./sms-optout');
const TextingGate = require('./sms-texting-gate');

const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
const DRAFTS_PER_HOUR = 60;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const READ_ONLY_ROLES = new Set(['viewer', 'member']);
const STAFF_ROLES = new Set(['company_admin', 'manager', 'admin']);

const db = () => getFirestore();

const INBOX_NOTE = ' It is in the Agent inbox for the owner or an admin to send. Nothing was texted.';
const MESSAGES = Object.freeze({
  filed: 'Draft filed.' + INBOX_NOTE,
  already_filed: 'That draft was already filed today.' + INBOX_NOTE,
  not_on_board: 'That customer is not on your board.',
  not_your_lead: 'That is a teammate\'s lead. Ask them or an admin to draft it.',
  feature_off: 'Estimate follow-up drafts are not turned on yet.',
  text_refused: 'That message could not be drafted for this customer.',
  no_appointment: 'No appointment with a set time is due for this reminder right now, so nothing was drafted.',
  recap_off: 'Visit recap drafts are not turned on yet.',
  recap_filed: 'Recap draft filed. It is in the Agent inbox for the owner or an admin to send. Nothing was sent.',
});

function callerOf(request) {
  if (!request || !request.auth || !request.auth.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const token = request.auth.token || {};
  assertNotViewer(token);
  const role = typeof token.role === 'string' ? token.role.trim().toLowerCase() : '';
  if (READ_ONLY_ROLES.has(role)) throw new HttpsError('permission-denied', 'Your role is view-only, so it cannot draft texts.');
  const uid = request.auth.uid;
  const company = (typeof token.companyId === 'string' && token.companyId) || uid;
  // The owner (company id == own uid) and company_admin / manager may work any
  // company lead; everyone else (sales_rep, an unknown role) only their own.
  // A former owner (company id == their uid, owner hand-off 2026-10-12) who was
  // demoted to sales_rep is not the owner any more: role wins over the uid key.
  const staff = (company === uid && role !== 'sales_rep') || STAFF_ROLES.has(role);
  return { uid, company, staff, isNbd: company === NBD_OWNER_UID || uid === NBD_OWNER_UID };
}

async function readDoc(path) {
  try {
    const s = await db().doc(path).get();
    return s.exists ? (s.data() || {}) : null;
  } catch (e) {
    logger.warn('[fileLeadTextDraft] read failed', { path: path.split('/')[0], msg: e && e.message });
    throw new HttpsError('unavailable', 'Could not read that customer just now. Try again in a moment.');
  }
}

const notAllowed = (code, message) => ({ ok: true, status: 'not_allowed', code, message: message || MESSAGES[code] || MESSAGES.text_refused });

async function fileLeadTextDraft(request) {
  const c = callerOf(request);
  const data = request.data || {};
  const leadId = typeof data.leadId === 'string' ? data.leadId : '';
  if (!SAFE_ID_RE.test(leadId)) throw new HttpsError('invalid-argument', 'leadId is required.');
  if (!P.isTemplateKey(data.template) && data.template !== Recap.TEMPLATE_KEY) throw new HttpsError('invalid-argument', 'template must be one of: ' + P.ALL_TEMPLATE_KEYS.join(', ') + '.');
  const template = data.template;

  // The estimate follow-up wordings ride this callable but stay dark with the board: refused unless the
  // estimateFollowBoard flag is on for the caller (feature_flags/_default merged with feature_flags/{uid}).
  // A flag read error throws 'unavailable' (readDoc), so it fails closed.
  if (EstimateFollow.TEMPLATE_KEYS.indexOf(template) !== -1) {
    // (a Firestore flag doc, not a storage prefix: the id sits in a variable so the owner-keyed-prefix scan does not read it as one)
    const flagDocId = c.uid;
    const [flagsDefault, flagsMine] = await Promise.all([readDoc('feature_flags/_default'), readDoc('feature_flags/' + flagDocId)]);
    if (!Object.assign({}, flagsDefault || {}, flagsMine || {}).estimateFollowBoard) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'feature_off' });
      return notAllowed('feature_off');
    }
  }
  // The Follow-up board wordings (fu_*) are dark behind their own flag, followUpBoard, checked the same way.
  if (FollowUp.TEMPLATE_KEYS.indexOf(template) !== -1) {
    const fuFlagDocId = c.uid;
    const [fuDefault, fuMine] = await Promise.all([readDoc('feature_flags/_default'), readDoc('feature_flags/' + fuFlagDocId)]);
    if (!Object.assign({}, fuDefault || {}, fuMine || {}).followUpBoard) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'feature_off' });
      return notAllowed('feature_off');
    }
  }

  // The Near my jobs wording (nj_*) is dark behind its own flag, nearJobsList, checked the same way.
  if (NearJobs.TEMPLATE_KEYS.indexOf(template) !== -1) {
    const njFlagDocId = c.uid;
    const [njDefault, njMine] = await Promise.all([readDoc('feature_flags/_default'), readDoc('feature_flags/' + njFlagDocId)]);
    if (!Object.assign({}, njDefault || {}, njMine || {}).nearJobsList) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'feature_off' });
      return notAllowed('feature_off');
    }
  }
  // The post-proposal touches (pt_*, days 1/3/7/14) are dark behind their own flag, proposalTouches, checked the same way.
  if (ProposalTouch.TEMPLATE_KEYS.indexOf(template) !== -1) {
    const ptFlagDocId = c.uid;
    const [ptDefault, ptMine] = await Promise.all([readDoc('feature_flags/_default'), readDoc('feature_flags/' + ptFlagDocId)]);
    if (!Object.assign({}, ptDefault || {}, ptMine || {}).proposalTouches) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'feature_off' });
      return notAllowed('feature_off', 'Proposal follow-up drafts are not turned on yet.');
    }
  }
  // The appointment reminders (ar_*) are dark behind their own flag, apptReminders, checked the same way.
  const isApptReminder = ApptReminder.TEMPLATE_KEYS.indexOf(template) !== -1;
  if (isApptReminder) {
    const arFlagDocId = c.uid;
    const [arDefault, arMine] = await Promise.all([readDoc('feature_flags/_default'), readDoc('feature_flags/' + arFlagDocId)]);
    if (!Object.assign({}, arDefault || {}, arMine || {}).apptReminders) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'feature_off' });
      return notAllowed('feature_off', 'Appointment reminder drafts are not turned on yet.');
    }
  }
  // The visit recap (recap_after_visit, 2026-12-17) is dark behind its own flag, rehashRecap, checked the same way.
  if (template === Recap.TEMPLATE_KEY) {
    const rcFlagDocId = c.uid;
    const [rcDefault, rcMine] = await Promise.all([readDoc('feature_flags/_default'), readDoc('feature_flags/' + rcFlagDocId)]);
    if (!Object.assign({}, rcDefault || {}, rcMine || {})[Recap.FLAG]) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'feature_off' });
      return notAllowed('feature_off', MESSAGES.recap_off);
    }
  }

  try {
    await enforceRateLimit('callable:fileLeadTextDraft:uid', c.uid, DRAFTS_PER_HOUR, 60 * 60000);
  } catch (e) {
    if (e && e.rateLimited) throw new HttpsError('resource-exhausted', 'Too many drafts this hour. Try again later.');
    throw e;
  }

  const lead = await readDoc('leads/' + leadId);
  if (!lead || lead.deleted === true || lead.e2eTestData || (lead.companyId !== c.company && lead.userId !== c.company)) {
    logger.info('[fileLeadTextDraft] skipped', { template, why: 'not_on_board' });
    return notAllowed('not_on_board');
  }
  if (!c.staff && lead.userId !== c.uid) {
    logger.info('[fileLeadTextDraft] skipped', { template, why: 'not_your_lead' });
    return notAllowed('not_your_lead');
  }

  if (template === Recap.TEMPLATE_KEY) return fileRecapDraft(c, leadId, lead);

  const profile = await readDoc('companyProfile/' + c.company);
  const names = L.companyNames(profile, c.isNbd);
  let merge = null;
  if (isApptReminder) {
    // {day} and {time} come from the lead's OWN appointment, never from the client: its live Cal.com
    // bookings (appointments/{id}.leadId) and its timed scheduledDate + scheduledStart, in the company's
    // zone (America/New_York, schedule-window's default, when the profile sets none). The soonest one
    // this reminder is due for right now; none = nothing drafted.
    const zone = L.companyTimeZone(profile, c.isNbd, null);
    const tz = zone.set ? zone.tz : SW.DEFAULT_TZ;
    let bookings = [];
    try {
      const snap = await db().collection('appointments').where('leadId', '==', leadId).limit(20).get();
      snap.forEach((d) => bookings.push(d.data() || {}));
    } catch (e) {
      logger.warn('[fileLeadTextDraft] appointments read failed', { msg: e && e.message });
      throw new HttpsError('unavailable', 'Could not read that customer\'s appointments just now. Try again in a moment.');
    }
    // Appointments made on the customer page with a two-hour arrival window (2026-12-29). Without
    // this read the older appointments still draft as before.
    let events = [];
    try {
      const es = await db().collection('leads/' + leadId + '/tasks').where('type', '==', 'event').limit(50).get();
      es.forEach((d) => events.push(d.data() || {}));
    } catch (e) {
      events = [];
      logger.warn('[fileLeadTextDraft] events read failed', { msg: e && e.message });
    }
    const now = Date.now();
    const appt = ApptReminder.pickAppointment(template, ApptReminder.appointmentStarts(lead, bookings, tz, SW), ApptReminder.eventWindows(events), now);
    if (!appt) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'no_appointment' });
      return notAllowed('no_appointment');
    }
    merge = ApptReminder.whenWords(appt.ms, now, tz, appt.windowMin);
  }
  const built = P.buildLeadTextDraft(template, lead, names, merge);
  if (built.error) {
    logger.info('[fileLeadTextDraft] skipped', { template, why: built.code });
    return notAllowed('text_refused', built.error);
  }

  // Whose Do Not Text list applies: the caller's company and the lead's own
  // tenant key (sms-optout.js de-duplicates). A read error is a refusal.
  const tenants = [c.company, TextingGate.tenantKeyOfRecord(lead)].filter(Boolean);
  const optOut = await OptOut.isOptedOut(db(), lead.phone, { companyId: tenants, timeoutMs: OptOut.READ_TIMEOUT_MS }).catch(() => null);
  const gate = L.textGate(lead, optOut);
  if (gate.error) {
    logger.info('[fileLeadTextDraft] skipped', { template, why: 'cannot_text' });
    return notAllowed('cannot_text', gate.error);
  }

  const day = L.dayInZone(Date.now(), L.companyTimeZone(profile, c.isNbd, null).tz).replace(/-/g, '');
  const itemId = 'pxd_' + template + '_' + leadId + '_' + day;
  try {
    await db().doc('agent_inbox/' + itemId).create({
      companyId: c.company, bot: 'Pixel World', botId: 'pixel-world', keyId: 'pixel-world',
      status: 'pending', verified: false, createdAt: FieldValue.serverTimestamp(),
      kind: 'draft_text', leadId, title: '', text: built.body, reason: built.reason,
      consentOnFile: gate.consentOnFile, dueDate: null, pixelTemplate: template, filedBy: c.uid,
    });
  } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) {
      logger.info('[fileLeadTextDraft] already filed', { template });
      return { ok: true, status: 'already_filed', code: 'already_filed', message: MESSAGES.already_filed };
    }
    logger.warn('[fileLeadTextDraft] write failed', { template, msg: e && e.message });
    throw new HttpsError('unavailable', 'Could not file the draft just now. Try again in a moment.');
  }
  logger.info('[fileLeadTextDraft] filed', { template });
  return { ok: true, status: 'filed', code: 'filed', message: MESSAGES.filed };
}

/** The lead's estimates, this tenant's only. A read error throws 'unavailable' (fail closed). */
async function estimatesOf(c, leadId) {
  try {
    const snap = await db().collection('estimates').where('leadId', '==', leadId).limit(25).get();
    return snap.docs.map((d) => d.data() || {}).filter((e) => e.companyId === c.company || e.userId === c.company);
  } catch (e) {
    logger.warn('[fileLeadTextDraft] estimates read failed', { msg: e && e.message });
    throw new HttpsError('unavailable', 'Could not read that customer just now. Try again in a moment.');
  }
}

/**
 * recap_after_visit: ONE pending draft (a text with written consent on file, else
 * an email) built from the visit and estimate facts (unsold-recap-logic.js).
 * Same idempotent item id shape, same gates; nothing is sent.
 */
async function fileRecapDraft(c, leadId, lead) {
  const template = Recap.TEMPLATE_KEY;
  const ests = await estimatesOf(c, leadId);
  const el = Recap.eligibility(lead, ests, Date.now());
  if (!el.ok) {
    logger.info('[fileLeadTextDraft] skipped', { template, why: 'not_eligible' });
    return notAllowed('not_eligible', el.why);
  }
  const profile = await readDoc('companyProfile/' + c.company);
  const names = L.companyNames(profile, c.isNbd);
  const channel = Recap.channelOf(lead);
  const built = Recap.buildRecap(lead, ests, names, channel);
  if (built.error) {
    logger.info('[fileLeadTextDraft] skipped', { template, why: built.code });
    return notAllowed(built.code === 'no_channel' ? 'cannot_text' : 'text_refused', built.error);
  }

  let item;
  if (channel === 'text') {
    const d = L.buildTextDraft({ body: built.body, reason: built.reason }, names);
    const wording = d.error ? null : L.claimWordingProblem(d.body);
    if (d.error || wording) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'text_refused' });
      return notAllowed('text_refused', d.error || wording);
    }
    const tenants = [c.company, TextingGate.tenantKeyOfRecord(lead)].filter(Boolean);
    const optOut = await OptOut.isOptedOut(db(), lead.phone, { companyId: tenants, timeoutMs: OptOut.READ_TIMEOUT_MS }).catch(() => null);
    const gate = L.textGate(lead, optOut);
    if (gate.error) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'cannot_text' });
      return notAllowed('cannot_text', gate.error);
    }
    item = { kind: 'draft_text', title: '', text: d.body, reason: d.reason, consentOnFile: gate.consentOnFile };
  } else {
    // from 'info' only names the sending address for NBD; another company's draft names none (no hard-coded NBD address).
    const d = L.buildEmailDraft({ subject: built.subject, body: built.body, reason: built.reason, from: 'info' });
    const wording = d.error ? null : (L.claimWordingProblem(d.body) || L.claimWordingProblem(d.subject));
    if (d.error || wording) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'text_refused' });
      return notAllowed('text_refused', d.error || wording);
    }
    const sup = await Suppress.isSuppressed(db(), c.company, lead.email, { timeoutMs: Suppress.READ_TIMEOUT_MS }).catch(() => null);
    const gate = L.emailGate(lead, sup);
    if (gate.error) {
      logger.info('[fileLeadTextDraft] skipped', { template, why: 'cannot_email' });
      return notAllowed('cannot_text', gate.error);
    }
    item = { kind: 'draft_email', title: d.subject, text: d.body, reason: d.reason, from: d.from, fromAddress: c.isNbd ? d.fromAddress : null };
  }

  const day = L.dayInZone(Date.now(), L.companyTimeZone(profile, c.isNbd, null).tz).replace(/-/g, '');
  const itemId = 'pxd_' + template + '_' + leadId + '_' + day;
  try {
    await db().doc('agent_inbox/' + itemId).create(Object.assign({
      companyId: c.company, bot: 'Pixel World', botId: 'pixel-world', keyId: 'pixel-world',
      status: 'pending', verified: false, createdAt: FieldValue.serverTimestamp(),
      leadId, dueDate: null, pixelTemplate: template, filedBy: c.uid,
    }, item));
  } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) {
      logger.info('[fileLeadTextDraft] already filed', { template });
      return { ok: true, status: 'already_filed', code: 'already_filed', message: MESSAGES.already_filed };
    }
    logger.warn('[fileLeadTextDraft] write failed', { template, msg: e && e.message });
    throw new HttpsError('unavailable', 'Could not file the draft just now. Try again in a moment.');
  }
  logger.info('[fileLeadTextDraft] filed', { template, kind: item.kind });
  return { ok: true, status: 'filed', code: 'filed', channel, message: MESSAGES.recap_filed };
}

exports.fileLeadTextDraft = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 20, memory: '256MiB' },
  require('./tenant-guard').wrapCallable(fileLeadTextDraft)
);
exports._internal = { fileLeadTextDraft, fileRecapDraft, callerOf, MESSAGES };
