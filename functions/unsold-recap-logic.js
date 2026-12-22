'use strict';
/**
 * unsold-recap-logic.js — the "Draft recap" after an unsold visit (2026-12-17,
 * Stronger Summit game plan row 12, flag rehashRecap). PURE. No Firestore.
 *
 * One more template key for the EXISTING fileLeadTextDraft callable
 * (pixel-draft.js): recap_after_visit. Like every other key, the client sends
 * the KEY and a lead id, never words. Unlike the fixed one-line keys, the body
 * is filled from facts already stored on the lead and its estimates, through
 * FIXED words only:
 *
 *   - the first name (pixel-draft-logic.js firstNameOf: letters only)
 *   - what was looked at: a fixed list of trade words (roof, gutters, siding,
 *     soffit and fascia, chimney, skylight, windows, ceiling) found in the
 *     estimate's scope fields; never the estimate's free text itself
 *   - the options shown: the fixed tier names (Economy, Good, Better, Best,
 *     Beyond) the estimate offered, and only when an estimate was shared
 *   - one question: "What would you like to do next?"
 *
 * NO PRICES, ever (safer default: the estimate they already have shows them),
 * no AI, no claim / insurance words, no "inspection" / "assessment".
 *
 * Who may get one (eligibility): a visit happened (appointmentHeldAt, a past
 * inspectionDate, or a stage move onto a post-visit stage), within 90 days, and
 * nothing was sold: no accepted estimate, not won, not do-not-contact, not
 * deleted, not a junk loss (spam / duplicate, renter, out of area, not a fit,
 * work the company does not do).
 *
 * Which channel: a text only when written texting consent is on file
 * (tcpaConsent === true); otherwise an email when one is on file; otherwise
 * none (call them). pixel-draft.js runs the STOP / Do Not Text / unsubscribe
 * gates on top. Nothing is ever sent: it is one pending Agent inbox draft.
 *
 * Mirrored on the client by docs/pro/js/unsold-rehash-logic.js (the server is
 * the judge; tests/unsold-rehash-recap-2026-12-17.test.js pins the two agree).
 */
const P = require('./pixel-draft-logic');

const TEMPLATE_KEY = 'recap_after_visit';
const FLAG = 'rehashRecap';
const DAY = 86400000;
const VISIT_MAX_DAYS = 90;

// The first move onto one of these stages means the visit happened (same list as
// the appointment stamps in stage-write.js / job-spine-logic.js, 2026-12-17).
const VISIT_HELD_STAGES = ['inspected', 'claim_filed', 'adjuster_meeting_scheduled', 'adjuster_inspection_done',
  'scope_received', 'estimate_submitted', 'supplement_requested', 'supplement_approved', 'estimate_sent_cash',
  'negotiating', 'prequal_sent', 'loan_approved', 'service_quoted', 'service_approved'];
// Sold, building or done: never "unsold".
const WON_STAGES = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered',
  'crew_scheduled', 'install_in_progress', 'install_complete', 'final_photos', 'deductible_collected', 'invoiced',
  'final_payment', 'collections', 'closed', 'warranty_claim', 'warranty_scheduled', 'warranty_repaired',
  'approved', 'in_progress', 'complete', 'closed_won'];
const ACCEPTED_STATUSES = ['accepted', 'signed', 'scheduled'];
const JUNK_OUTCOMES = ['spam', 'not_a_fit'];
const JUNK_OBJECTIONS = ['renter', 'out_of_area', 'wrong_service'];
const JUNK_TEXT = /\b(spam|duplicate|renters?|tenants?|not the (home)?owner|out of (our |the )?(service )?area|too far|not a fit|wrong service|work we don.?t do)\b/i;

// Fixed trade words, in the order they are said. Each `re` is matched against the
// estimate's scope fields; only the `say` words ever reach the customer.
const SCOPES = [
  { key: 'roof', say: 'roof', re: /\b(roof\w*|shingles?|ridge|tear[ -]?off|re-?roof)\b/i },
  { key: 'gutters', say: 'gutters', re: /\b(gutters?|downspouts?)\b/i },
  { key: 'siding', say: 'siding', re: /\bsiding\b/i },
  { key: 'soffit', say: 'soffit and fascia', re: /\b(soffits?|fascia)\b/i },
  { key: 'chimney', say: 'chimney', re: /\bchimneys?\b/i },
  { key: 'skylight', say: 'skylight', re: /\bskylights?\b/i },
  { key: 'windows', say: 'windows', re: /\bwindows?\b/i },
  { key: 'ceiling', say: 'ceiling', re: /\b(ceilings?|drywall|plaster)\b/i },
];
const TIERS = [
  { key: 'economy', say: 'Economy' }, { key: 'good', say: 'Good' }, { key: 'better', say: 'Better' },
  { key: 'best', say: 'Best' }, { key: 'beyond', say: 'Beyond' },
];
const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five'];

// The fixed lines. Tested against P.FORBIDDEN_IN_TEMPLATE and the banned words.
const LINES = Object.freeze({
  thanksScope: 'Thanks for having us out to look at your {scope}.',
  thanksPlain: 'Thanks for having us out.',
  optionsMany: 'We went over {n} options with you: {list}.',
  optionsOne: 'We went over the {list} option with you.',
  question: 'What would you like to do next?',
  emailReply: 'Just reply to this email.',
  subjectScope: 'Your {scope} visit with {company}',
  subjectPlain: 'Your visit with {company}',
});
const REASON = 'Visit recap: you met this customer and nothing is sold yet. Built from the visit and the estimate, no prices. Edit it, then send it yourself.';

function toMs(t) {
  if (t == null || t === '') return 0;
  if (typeof t === 'number') return Number.isFinite(t) && t > 0 ? t : 0;
  if (t instanceof Date) { const d = t.getTime(); return Number.isFinite(d) ? d : 0; }
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  if (typeof t._seconds === 'number') return t._seconds * 1000;
  const v = Date.parse(t); return Number.isFinite(v) ? v : 0;
}
const canon = (s) => String(s == null ? '' : s).trim().toLowerCase().replace(/[\s-]+/g, '_');
const live = (ests) => (Array.isArray(ests) ? ests : []).filter((e) => e && e.deleted !== true && e.isDeleted !== true);

/** When the visit happened, as a moment (0 = no sign of one). Future dates do not count. */
function visitMs(lead, nowMs) {
  const l = lead || {};
  const now = nowMs == null ? Date.now() : nowMs;
  let best = 0;
  [l.appointmentHeldAt, l.inspectionDate].forEach((t) => { const m = toMs(t); if (m && m <= now && m > best) best = m; });
  const hist = Array.isArray(l.stageHistory) ? l.stageHistory : [];
  hist.forEach((h) => {
    if (!h || VISIT_HELD_STAGES.indexOf(canon(h.to)) === -1) return;
    const m = toMs(h.timestamp || h.at);
    if (m && m <= now && m > best) best = m;
  });
  return best;
}

function isAcceptedEstimate(e) {
  return !!e && (ACCEPTED_STATUSES.indexOf(String(e.status || '').toLowerCase()) !== -1 || !!e.acceptedAt || !!e.acceptedTier);
}
function isWon(lead) {
  const l = lead || {};
  if (l.stageRole === 'won' || l.stageRole === 'job') return true;
  if (l.disposition && l.disposition.outcome === 'sold') return true;
  return WON_STAGES.indexOf(canon(l.stage || l.status)) !== -1;
}
function isHardStop(lead) { return !!lead && (lead.doNotContact === true || lead.dnc === true); }
/** Lost (or set aside) for a reason that means "never chase": spam, renter, out of area, not a fit. */
function isJunkLoss(lead) {
  const l = lead || {};
  const d = l.disposition && typeof l.disposition === 'object' ? l.disposition : {};
  if (JUNK_OUTCOMES.indexOf(d.outcome) !== -1 || JUNK_OBJECTIONS.indexOf(d.objection) !== -1) return true;
  return JUNK_TEXT.test(String(l.lostReason || '')) || JUNK_TEXT.test(String(l.lostReasonNote || ''));
}

/**
 * May this lead get a recap draft?
 * @returns {{ok:true, visitMs:number}|{ok:false, code:string, why:string}}
 */
function eligibility(lead, estimates, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const l = lead || {};
  if (l.deleted === true || l.isDeleted === true || l.archived === true) return { ok: false, code: 'not_eligible', why: 'That customer is not on your board.' };
  if (isHardStop(l)) return { ok: false, code: 'not_eligible', why: 'This customer is marked do-not-contact.' };
  if (isJunkLoss(l)) return { ok: false, code: 'not_eligible', why: 'This lead was set aside as spam, a renter, out of area or not a fit.' };
  if (isWon(l) || live(estimates).some(isAcceptedEstimate)) return { ok: false, code: 'not_eligible', why: 'This customer already said yes, so there is nothing to recap.' };
  const v = visitMs(l, now);
  if (!v) return { ok: false, code: 'not_eligible', why: 'No visit is recorded on this lead yet, so there is nothing to recap.' };
  if (now - v > VISIT_MAX_DAYS * DAY) return { ok: false, code: 'not_eligible', why: 'The visit was more than 90 days ago. Use a fresh check-in instead.' };
  return { ok: true, visitMs: v };
}

/** text when written texting consent is on file, else email when one is on file, else none. */
function channelOf(lead) {
  const l = lead || {};
  const digits = String(l.phone == null ? '' : l.phone).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (l.tcpaConsent === true && digits.length === 10) return 'text';
  if (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(l.email || '').trim()) && l.unsubscribed !== true && l.emailUnsubscribed !== true) return 'email';
  return 'none';
}

function newest(ests) {
  return live(ests).slice().sort((a, b) => (toMs(b.updatedAt) || toMs(b.createdAt)) - (toMs(a.updatedAt) || toMs(a.createdAt)))[0] || null;
}
function wasShared(lead, est) {
  const l = lead || {}, e = est || {};
  if (toMs(l.lastSharedAt) || toMs(l.estimateSentAt)) return true;
  if (toMs(e.sentAt) || toMs(e.sharedAt) || toMs(e.viewedAt)) return true;
  return ['sent', 'viewed', 'shared'].indexOf(String(e.status || '').toLowerCase()) !== -1;
}

/** The fixed trade words found in the newest estimate's scope (and the lead's work type). */
function scopeWords(lead, ests) {
  const l = lead || {}, e = newest(ests) || {};
  const hay = [e.tierName, e.jobType, e.workType, e.trade, e.scope, l.workType, l.jobType, l.damageType, l.serviceType, l.projectType];
  (Array.isArray(e.rows) ? e.rows : []).slice(0, 60).forEach((r) => { if (r) hay.push(r.desc, r.description, r.name, r.category); });
  const text = hay.filter((s) => typeof s === 'string').join(' \n ').slice(0, 20000);
  const found = SCOPES.filter((s) => s.re.test(text)).map((s) => s.key);
  const hasRoof = (typeof e.roofType === 'string' && e.roofType.trim()) || Number(e.sq) > 0;
  if (hasRoof && found.indexOf('roof') === -1) found.unshift('roof');
  return SCOPES.filter((s) => found.indexOf(s.key) !== -1).slice(0, 3).map((s) => s.say);
}
/** The fixed tier names the estimate offered (prices > 0, tierRows, tiers), in tier order. */
function tierNames(ests) {
  const e = newest(ests) || {};
  const keys = {};
  [e.prices, e.tierRows, e.tiers].forEach((o) => {
    if (!o || typeof o !== 'object') return;
    Object.keys(o).forEach((k) => {
      const v = o[k];
      if (v == null || v === false) return;
      if (o === e.prices && !(Number(v) > 0)) return;
      keys[String(k).toLowerCase()] = true;
    });
  });
  return TIERS.filter((t) => keys[t.key]).map((t) => t.say);
}
function joinAnd(list) {
  if (list.length <= 1) return list.join('');
  return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
}

/** The facts the recap is built from: fixed words only. */
function facts(lead, ests) {
  const est = newest(ests);
  const scope = scopeWords(lead, ests);
  const options = est && wasShared(lead, est) ? tierNames(ests) : [];
  return { first: P.firstNameOf(lead), scope, options };
}
function sentences(f) {
  const out = [f.scope.length ? LINES.thanksScope.replace('{scope}', joinAnd(f.scope)) : LINES.thanksPlain];
  if (f.options.length > 1) out.push(LINES.optionsMany.replace('{n}', COUNT_WORDS[f.options.length] || String(f.options.length)).replace('{list}', joinAnd(f.options)));
  else if (f.options.length === 1) out.push(LINES.optionsOne.replace('{list}', f.options[0]));
  out.push(LINES.question);
  return out;
}

/**
 * The draft's words. channel 'text' → { body } (the caller runs buildTextDraft:
 * company name + STOP line); 'email' → { subject, body }.
 * @returns {{subject?:string, body:string, reason:string}|{error:string, code:string}}
 */
function buildRecap(lead, ests, names, channel) {
  const company = (names || []).filter(Boolean)[0] || '';
  if (!company) return { error: 'The company has no name set on its profile, so a message cannot say who it is from.', code: 'no_company_name' };
  const f = facts(lead, ests);
  const s = sentences(f);
  if (channel === 'text') {
    const body = (f.first ? 'Hi ' + f.first + ', this is ' : 'Hi, this is ') + company + '. ' + s.join(' ');
    return { body, reason: REASON };
  }
  if (channel === 'email') {
    const subject = (f.scope.length ? LINES.subjectScope.replace('{scope}', f.scope[0]) : LINES.subjectPlain).replace('{company}', company);
    const body = (f.first ? 'Hi ' + f.first + ',' : 'Hi,') + '\n\n' + s.slice(0, -1).join(' ') + (s.length > 1 ? '\n\n' : '')
      + LINES.question + ' ' + LINES.emailReply + '\n\n' + company;
    return { subject, body: body.replace(/\n{3,}/g, '\n\n'), reason: REASON };
  }
  return { error: 'No texting consent or email on file for this customer. Call them instead.', code: 'no_channel' };
}

module.exports = {
  TEMPLATE_KEY, FLAG, VISIT_MAX_DAYS, VISIT_HELD_STAGES, WON_STAGES, LINES, REASON, SCOPES, TIERS,
  toMs, visitMs, isAcceptedEstimate, isWon, isHardStop, isJunkLoss, eligibility, channelOf,
  scopeWords, tierNames, wasShared, facts, buildRecap,
};
