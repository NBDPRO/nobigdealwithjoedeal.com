/**
 * doc-drafts-logic.js — the PURE decisions behind the stage-triggered
 * "Docs to review" queue (Jo, 2026-10-13). functions/doc-drafts.js does the
 * Firestore I/O.
 *
 * When the job spine records a stage event, the server drafts the customer
 * email that belongs to that moment and parks it on the customer card for
 * Jo's review. NOTHING here sends: a draft goes out only from the CRM's Send
 * button (docs/pro/js/doc-drafts-ui.js -> NBDComms.sendDraftEmail -> sendEmail
 * {leadId, draftId}; the server takes the recipient and kind FROM the draft —
 * functions/doc-draft-send.js).
 *
 *   event                       draft kind          email `kind`  (sendEmail)
 *   contract_signed/deal_accepted  schedule_confirm  appointment   transactional
 *   scheduled (crew scheduled)     crew_reminder     appointment   transactional
 *   installed                      warranty          document      transactional
 *   installed                      thank_you         (none)        COMMERCIAL
 *   paid_in_full                   paid_receipt      receipt       transactional
 *
 * The thank-you carries the review ask, so it has NO kind: functions/
 * email-suppression.js treats an unmarked email as commercial and refuses it
 * for an unsubscribed address. The proposal (estimate shared), the deposit
 * invoice and the final invoice already have their own drafts/paths.
 *
 * Wording rules (documentation/ + memory, 2026-10): the company's name, phone
 * and sign-off come from the TENANT's companyProfile — never hardcoded; the
 * warranty text states the written labor term ONLY for NBD with the tier on
 * the SIGNED estimate (trustedTier; TIER_LABOR_YEARS, estimate-config.js) and
 * the manufacturer warranty as its
 * own line; anything unknown is a `[[placeholder]]` that blocks Send; no
 * insurance-claim wording at all (Kentucky KRS 367.628); fully-insured only
 * ever by the company profile, never claimed here.
 */
'use strict';

const L = require('./job-spine-logic');

const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Mirror of docs/pro/js/estimate-config.js TIER_LABOR_YEARS (test-pinned). */
const TIER_LABOR_YEARS = Object.freeze({ economy: 2, good: 5, better: 10, best: 20, beyond: 20 });
const TIER_LABEL = Object.freeze({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' });

/**
 * The package a warranty email may NAME, and so the labor-warranty YEARS it
 * may state (2026-10-13 security review). lead.soldTier is rep-editable —
 * the customer page, catch-up and week-review all write it, and the rules do
 * not protect it — so it never reaches a customer's inbox on its own. The
 * only trusted tier is the one on the estimate the homeowner SIGNED:
 * estimates/{id}.signedPrice is server-only (firestore.rules /estimates;
 * functions/signed-price.js stamps it at contract_signed / deal_accepted),
 * and functions/doc-drafts.js reads the signed tier off it and passes it in
 * as signedTier. No signed estimate / unreadable estimate / unknown tier
 * -> '' -> the [[workmanship warranty term]] placeholder, which blocks Send
 * until the rep reads the signed contract and types the term.
 */
function trustedTier(signedTier) {
  const t = String(signedTier == null ? '' : signedTier).toLowerCase();
  return Object.prototype.hasOwnProperty.call(TIER_LABOR_YEARS, t) ? t : '';
}

const DRAFT_KINDS = Object.freeze({
  schedule_confirm: { emailKind: 'appointment', label: 'Schedule confirmation' },
  crew_reminder:    { emailKind: 'appointment', label: 'Crew date confirmation' },
  warranty:         { emailKind: 'document',    label: 'Warranty summary' },
  thank_you:        { emailKind: '',            label: 'Thank-you + review ask' },
  paid_receipt:     { emailKind: 'receipt',     label: 'Paid-in-full receipt' },
});

// The portal key-moment emails (functions/portal-moments.js) land in the same
// queue as drafts (Joe, 2026-12-12: nothing auto-sends). They are not stage
// drafts (no EVENT_PLAN entry, no build()); this table only lets the server's
// draft send (doc-draft-send.js) send them. '' = commercial, as they were.
const PORTAL_MOMENT_KINDS = Object.freeze({
  portal_booked:    { emailKind: '', label: 'Project page link: inspection booked' },
  portal_build_day: { emailKind: '', label: 'Project page link: build day set' },
  portal_job_done:  { emailKind: '', label: 'Project page link: job done' },
});
// The signed copy (functions/signed-copy-draft.js, 2026-12-22). 'document' =
// transactional, like the signed copies e-sign already emails: it is the
// customer's own paper, not marketing. altEmails: it may go to any address on
// the customer's record, the ones a signing link may go to (a co-owner's).
const SIGNED_COPY_KIND = 'signed_copy';
const SIGNED_COPY_SPEC = Object.freeze({ emailKind: 'document', label: 'Signed copy', altEmails: true });
/** The spec the draft SEND accepts: a stage draft kind, a portal moment kind or the signed copy. */
function sendableKind(kind) {
  const k = String(kind || '');
  if (Object.prototype.hasOwnProperty.call(DRAFT_KINDS, k)) return DRAFT_KINDS[k];
  if (Object.prototype.hasOwnProperty.call(PORTAL_MOMENT_KINDS, k)) return PORTAL_MOMENT_KINDS[k];
  if (k === SIGNED_COPY_KIND) return SIGNED_COPY_SPEC;
  return null;
}

// event -> draft kinds, in the order they appear in the queue.
const EVENT_PLAN = Object.freeze({
  contract_signed: ['schedule_confirm'],
  deal_accepted:   ['schedule_confirm'],
  scheduled:       ['crew_reminder'],
  installed:       ['warranty', 'thank_you'],
  paid_in_full:    ['paid_receipt'],
});
const DRAFT_EVENTS = Object.freeze(Object.keys(EVENT_PLAN));

function planFor(event) {
  return (EVENT_PLAN[String(event || '')] || []).slice();
}

function _seg(s) { return String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60); }
function _validJobId(v) { return (typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v)) ? v : null; }
function _str(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200); }
function _isEmail(v) { return typeof v === 'string' && v.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v); }

/**
 * The UTC day (YYYYMMDD) the lead entered its current stage — a stable,
 * per-job suffix for a lead with no activeJobId, so a LATER job on the same
 * customer does not silently collide with the first one's draft ids.
 */
function stageDayOf(lead, nowMs) {
  const t = lead && lead.stageStartedAt;
  let ms = NaN;
  if (t && typeof t.toMillis === 'function') ms = t.toMillis();
  else if (t && (typeof t.seconds === 'number' || typeof t._seconds === 'number')) ms = (t.seconds != null ? t.seconds : t._seconds) * 1000;
  else if (typeof t === 'number') ms = t;
  else if (typeof t === 'string') ms = Date.parse(t);
  if (!Number.isFinite(ms)) ms = Number(nowMs) || Date.now();
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
}
/** The job part of an id: the job id, else 'nj<stage-entry day>'. */
function jobKeyFor(lead, jobId, nowMs) { return jobId || ('nj' + stageDayOf(lead, nowMs)); }

/** ddraft_<leadId>_<kind>_<jobKey> — one draft per lead + kind + job. */
function draftId(leadId, kind, jobId) {
  return 'ddraft_' + _seg(leadId) + '_' + _seg(kind) + '_' + _seg(jobId || 'job');
}

/** Thumbtack / Yelp customers are reached inside those apps: COPY, not send (Yelp back 2026-12-16). */
function isMarketplaceSource(lead) {
  const s = [lead && lead.source, lead && lead.leadSource, lead && lead.sourceChannel]
    .map((v) => String(v == null ? '' : v).toLowerCase()).join(' ');
  return /thumbtack|yelp/.test(s);
}

/** 'email' (one-click send) or 'copy' (marketplace customer / no email on file). */
function channelFor(lead) {
  if (isMarketplaceSource(lead)) return 'copy';
  return _isEmail(String((lead && lead.email) || '').trim()) ? 'email' : 'copy';
}

function _isLost(lead) {
  if (!lead) return false;
  if (lead.lost === true) return true;
  return L.normalizeStageKey(lead._stageKey || lead.stage) === 'lost' || String(lead.stageRole || '').toLowerCase() === 'lost';
}

/**
 * Should this kind be drafted for this lead? Pure.
 * → { ok: true } | { ok: false, reason }
 */
function shouldDraft(lead, kind, ctx) {
  if (!lead) return { ok: false, reason: 'no_lead' };
  if (L.isDeleted(lead)) return { ok: false, reason: 'deleted' };
  if (_isLost(lead)) return { ok: false, reason: 'lost' };
  if (String(lead.jobType || '').toLowerCase() === 'warranty') return { ok: false, reason: 'warranty_visit' };
  // Jo's rule: a job marked finished after the fact is silent — no email of
  // any kind is queued for it.
  if (require('./quiet-backfill').isQuietBackfill(lead)) return { ok: false, reason: 'quiet_backfill' };
  if (kind === 'thank_you') {
    if (lead.reviewAskDeclined === true) return { ok: false, reason: 'review_declined' };
    if (!(ctx && ctx.jobId) && lead.reviewRequested === true) return { ok: false, reason: 'already_asked' };
  }
  return { ok: true };
}

// ── Post-booking video playlist (Joe, 2026-12-16) ─────────────────────────
// companyProfile.bookingPlaylistUrl: an optional unlisted YouTube playlist the
// tenant wants in its appointment confirmation drafts (schedule_confirm and
// crew_reminder). Only an https YouTube playlist link passes; anything else
// reads as unset, so no line is added. The link is rebuilt from the playlist
// id (and video id for a youtu.be link), so extra query text never reaches a
// customer. Mirrored by docs/pro/js/booking-playlist-settings.js (the Settings
// field checks the same rule before it saves); tests/booking-playlist-2026-12-16
// .test.js holds the two to the same answers.
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;
function playlistUrl(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s || s.length > 300) return '';
  const yt = /^https:\/\/(?:www\.|m\.)?youtube\.com\/playlist\?([^#\s]+)(?:#\S*)?$/.exec(s);
  const short = yt ? null : /^https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})\?([^#\s]+)(?:#\S*)?$/.exec(s);
  const query = yt ? yt[1] : (short ? short[2] : null);
  if (query == null) return '';
  let list = '';
  const parts = query.split('&');
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].slice(0, 5) === 'list=') { list = parts[i].slice(5); break; }
  }
  if (!PLAYLIST_ID_RE.test(list)) return '';
  return yt ? 'https://www.youtube.com/playlist?list=' + list : 'https://youtu.be/' + short[1] + '?list=' + list;
}
/** The one line an appointment confirmation draft adds when a playlist is set. */
function playlistLine(url) {
  return url ? 'Here are a few short videos on what to expect: ' + url + '\n\n' : '';
}

// ── Branding (tenant companyProfile, never hardcoded) ─────────────────────
// Yelp forbids asking for reviews, so a Yelp page is never the link in a review ask.
// Mirror of docs/pro/js/review-engine.js isYelpLink (tests/review-replies-2026-12-29.test.js runs both).
function isYelpLink(url) {
  let s = String(url == null ? '' : url);
  try { s = decodeURIComponent(s); } catch (e) { /* a stray % sign: read it as typed */ }
  return /(^|[^a-z0-9-])yelp\.(com|[a-z]{2,3}(\.[a-z]{2})?)(?![a-z0-9-])/i.test(s);
}
/** → { name, phone, email, reviewUrl, playlistUrl, isNbd } — '' for anything the profile lacks. */
function brandOf(profile, tenantKey) {
  const p = (profile && typeof profile === 'object') ? profile : {};
  const b = (p.brand && typeof p.brand === 'object') ? p.brand : {};
  const c = (b.contact && typeof b.contact === 'object') ? b.contact : {};
  const i = (b.integrations && typeof b.integrations === 'object') ? b.integrations : {};
  const name = _str(b.displayName || b.legalName || p.businessName || p.companyName, 80);
  const phone = _str(c.phone || p.businessPhone || p.phone, 40);
  const review = _str(i.reviewUrl, 300);
  return {
    name, phone,
    email: _str(c.email || p.businessEmail, 120),
    reviewUrl: /^https:\/\//i.test(review) && !isYelpLink(review) ? review : '',
    playlistUrl: playlistUrl(p.bookingPlaylistUrl),
    isNbd: String(tenantKey || '') === NBD_OWNER_UID,
  };
}

const PH = Object.freeze({
  company: '[[company name]]',
  phone: '[[company phone]]',
  review: '[[review link]]',
  warranty: '[[workmanship warranty term — see the signed contract]]',
  date: '[[install date]]',
  amount: '[[amount paid]]',
});

// ── Money (cents) ─────────────────────────────────────────────────────────
function fmtCents(cents) {
  const n = Math.round(Number(cents) || 0);
  const neg = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const dollars = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return neg + '$' + dollars + '.' + String(a % 100).padStart(2, '0');
}

// ── Dates ─────────────────────────────────────────────────────────────────
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function ymdLong(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return '';
  return DOW[d.getUTCDay()] + ', ' + MON[d.getUTCMonth()] + ' ' + (+m[3]);
}
function timeLong(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return '';
  const h = +m[1]; const mi = +m[2];
  if (h > 23 || mi > 59) return '';
  return ((h % 12) || 12) + ':' + String(mi).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
}
function scheduleOf(lead) {
  const day = ymdLong(lead && lead.scheduledDate);
  const t = timeLong(lead && lead.scheduledStart);
  return day ? (t ? day + ' at ' + t : day) : '';
}

// ── Builders ──────────────────────────────────────────────────────────────
function firstNameOf(lead) {
  const l = lead || {};
  const raw = _str(l.firstName || l.name || l.customerName, 80);
  const f = raw.split(' ')[0] || '';
  return /^[A-Za-z][A-Za-z'’.-]{0,30}$/.test(f) ? f : '';
}

function _sign(brand) {
  return '— ' + (brand.name || PH.company) + '\n' + (brand.phone || PH.phone);
}
function _hi(lead) { const f = firstNameOf(lead); return f ? 'Hi ' + f + ',' : 'Hi,'; }

/** economyYears: what an Economy roof was SIGNED with (1 or 2; 0 = its signed page could not be read, so the blank stays).
 * The warranty email's two separate warranty lines. → { labor, manufacturer } */
function warrantyLines(tier, isNbd, economyYears) {
  const t = String(tier || '').toLowerCase();
  // Own-property reads only: a tier of 'constructor' / '__proto__' / 'toString'
  // must never reach the text as a function.
  const years = !Object.prototype.hasOwnProperty.call(TIER_LABOR_YEARS, t) ? undefined
    : (t === 'economy' && economyYears != null) ? Number(economyYears) : TIER_LABOR_YEARS[t];
  let labor;
  if (isNbd && years) {
    labor = 'Workmanship (labor) warranty: ' + years + (years === 1 ? ' year' : ' years') + ' from the installation date, as written in your signed paperwork.';
  } else {
    labor = 'Workmanship (labor) warranty: ' + PH.warranty + '.';
  }
  let manufacturer;
  if (t === 'economy') {
    manufacturer = 'Manufacturer warranty (separate, from the shingle maker): the shingles carry the manufacturer\'s standard limited warranty. No system warranty is included with this package.';
  } else if (t === 'beyond' && isNbd) {
    manufacturer = 'Manufacturer warranty (separate, from TAMKO): the TAMKO HailGuard shingles carry TAMKO\'s HailGuard hail warranty. TAMKO\'s terms apply.';
  } else {
    manufacturer = 'Manufacturer warranty (separate, from the maker of your materials): see your estimate and the manufacturer\'s own paperwork for exactly what it covers.';
  }
  return { labor, manufacturer };
}

/**
 * Build one draft's subject + body. Pure; unknowns become [[placeholders]].
 * ctx: { lead, brand, event, paidCents, tier }
 */
function build(kind, ctx) {
  const lead = (ctx && ctx.lead) || {};
  const brand = (ctx && ctx.brand) || { name: '', phone: '', reviewUrl: '', isNbd: false };
  const co = brand.name || PH.company;
  const hi = _hi(lead);
  const sign = _sign(brand);
  if (kind === 'schedule_confirm') {
    const when = scheduleOf(lead);
    return {
      subject: 'Your project with ' + co + ' — next steps',
      body: hi + '\n\nThanks for signing. Here is what happens next: we order your materials and book your crew. '
        + 'Target start: ' + (when || PH.date) + '.\n\n'
        + 'We will confirm the exact day with you before anyone shows up. If something about the date does not work, reply here or call ' + (brand.phone || PH.phone) + '.\n\n'
        + playlistLine(brand.playlistUrl) + sign,
    };
  }
  if (kind === 'crew_reminder') {
    const when = scheduleOf(lead);
    return {
      subject: 'Your crew date with ' + co,
      body: hi + '\n\nYour crew is on the schedule for ' + (when || PH.date) + '.\n\n'
        + 'A few things that help: move cars out of the driveway, and let us know about anything we should watch for around the house. '
        + 'If you need to move the date, call or text ' + (brand.phone || PH.phone) + ' and we will sort it out.\n\n'
        + playlistLine(brand.playlistUrl) + sign,
    };
  }
  if (kind === 'warranty') {
    const tier = String((ctx && ctx.tier) || '').toLowerCase();
    const wl = warrantyLines(tier, !!brand.isNbd, ctx && ctx.economyYears);
    const pkg = Object.prototype.hasOwnProperty.call(TIER_LABEL, tier) ? 'Your package: ' + TIER_LABEL[tier] + '.\n\n' : '';
    return {
      subject: 'Your warranty summary — ' + co,
      body: hi + '\n\nYour project is complete. Here is a plain summary of your warranty coverage. These are two separate warranties.\n\n'
        + pkg + wl.labor + '\n\n' + wl.manufacturer + '\n\n'
        + 'This is a summary. Your signed paperwork and the manufacturer\'s terms are what control. Keep this email for your records, and call ' + (brand.phone || PH.phone) + ' if anything looks off.\n\n' + sign,
    };
  }
  if (kind === 'thank_you') {
    return {
      subject: 'Thank you — ' + co,
      body: hi + '\n\nThank you for letting us take care of your project. It was a pleasure working on your home.\n\n'
        + 'If you have a minute, a review helps neighbors find a contractor they can trust: ' + (brand.reviewUrl || PH.review) + '\n\n'
        + 'No pressure either way. If anything about the work is not right, tell us first at ' + (brand.phone || PH.phone) + ' and we will make it right.\n\n' + sign,
    };
  }
  if (kind === 'paid_receipt') {
    const cents = Number(ctx && ctx.paidCents);
    const amt = Number.isFinite(cents) && cents > 0 ? fmtCents(cents) : PH.amount;
    return {
      subject: 'Paid in full — receipt from ' + co,
      body: hi + '\n\nThis confirms your project is paid in full. Total received: ' + amt + '.\n\n'
        + 'Thank you. Keep this email as your receipt. If you need a copy of anything, call ' + (brand.phone || PH.phone) + '.\n\n' + sign,
    };
  }
  return null;
}

/** Placeholders still in a string: ['[[x]]', ...]. */
function placeholdersIn(text) {
  return String(text == null ? '' : text).match(/\[\[[^\]]*\]\]/g) || [];
}

/**
 * The whole decision for one (lead, event, kind). Pure.
 * ctx: { leadId, event, kind, lead, profile, tenantKey, jobId, paidCents, nowMs }
 * → { action:'skip', reason } | { action:'create', id, doc }
 */
function decide(ctx) {
  const kind = ctx.kind;
  if (!DRAFT_KINDS[kind]) return { action: 'skip', reason: 'unknown_kind' };
  if (planFor(ctx.event).indexOf(kind) === -1) return { action: 'skip', reason: 'not_planned' };
  const leadId = String(ctx.leadId || '');
  if (!ID_RE.test(leadId)) return { action: 'skip', reason: 'bad_lead_id' };
  const gate = shouldDraft(ctx.lead, kind, { jobId: ctx.jobId });
  if (!gate.ok) return { action: 'skip', reason: gate.reason };
  const lead = ctx.lead;
  const brand = brandOf(ctx.profile, ctx.tenantKey);
  const tier = trustedTier(ctx.signedTier);
  const text = build(kind, { lead, brand, event: ctx.event, paidCents: ctx.paidCents, tier, economyYears: ctx.economyYears });
  if (!text) return { action: 'skip', reason: 'no_template' };
  const channel = channelFor(lead);
  const id = draftId(leadId, kind, jobKeyFor(lead, ctx.jobId, ctx.nowMs));
  const spec = DRAFT_KINDS[kind];
  return {
    action: 'create', id,
    doc: {
      status: 'draft',
      kind,
      label: spec.label,
      emailKind: spec.emailKind,   // '' = commercial (thank-you review ask)
      event: String(ctx.event),
      channel,
      to: channel === 'email' ? String(lead.email).trim() : '',
      subject: text.subject,
      body: text.body,
      leadId,
      jobId: ctx.jobId || '',
      companyId: lead.companyId || null,
      userId: lead.userId || null,
      customerName: _str(lead.name || [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.customerName, 100),
      sourceId: _str(ctx.sourceId, 120),
      // The schedule a date in the text was baked from; the queue re-derives
      // it at send time and blocks when the schedule was cleared.
      scheduleBasis: (kind === 'schedule_confirm' || kind === 'crew_reminder') ? scheduleOf(lead) : '',
    },
  };
}

module.exports = {
  EVENT_PLAN, DRAFT_EVENTS, DRAFT_KINDS, PORTAL_MOMENT_KINDS, SIGNED_COPY_KIND, sendableKind, TIER_LABOR_YEARS, TIER_LABEL, PH, NBD_OWNER_UID,
  trustedTier, playlistUrl, playlistLine,
  planFor, draftId, stageDayOf, jobKeyFor, channelFor, isMarketplaceSource, shouldDraft, brandOf, isYelpLink, build, decide,
  placeholdersIn, fmtCents, ymdLong, timeLong, scheduleOf, warrantyLines, firstNameOf,
};
