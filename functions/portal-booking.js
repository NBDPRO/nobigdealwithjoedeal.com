/**
 * functions/portal-booking.js — the homeowner portal's "your appointment"
 * card and shared reports (2026-11-04,
 * documentation/projects/CUSTOMER-PORTAL-PLAN-2026-11-04.md Phase 4).
 *
 * Jo's decisions:
 *   - Reschedule / cancel happen on Cal.com's own pages, linked from the
 *     portal (the booking's uid is the key Cal.com uses). Self-serve stops
 *     once the job is past the estimate: after signing a change is a message
 *     to the rep, never a click.
 *   - A report shows in the portal only after Jo shares it (the Documents
 *     tab's "Share link", functions/report-sharing.js, which writes
 *     shareUrl / shareExpiresAt back onto the row).
 *
 * Pure: getHomeownerPortalView does the reads and hands the rows in.
 */
'use strict';

const CALCOM_BASE = 'https://app.cal.com';
// report-sharing.js REPORT_URL_BASE. Only links of exactly this shape are
// ever shown — a row's shareUrl is never trusted as an arbitrary URL.
const REPORT_URL_BASE = 'https://nobigdealwithjoedeal.com/report/';
// Cal.com booking uids are opaque url-safe strings; a numeric id (older
// payloads) cannot build the reschedule/cancel pages, so it gets no links.
const UID_RE = /^[A-Za-z0-9_-]{10,64}$/;
const SELF_SERVE_STEPS = new Set(['inspection', 'estimate']);

const toMs = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis()
  : (t instanceof Date ? t.getTime() : (Number.isFinite(t) ? t : NaN)));

/**
 * The next upcoming Cal.com appointment for the lead, or null.
 *   appts: appointment docs (already tenant-filtered), currentKey: the
 *   tracker's current step, nowMs.
 * → { startMs, endMs, title, manage: { reschedule, cancel } | null }
 */
function bookingCard(appts, currentKey, nowMs) {
  const live = (Array.isArray(appts) ? appts : [])
    .filter((a) => a && (a.status === 'booked' || a.status === 'rescheduled'))
    .map((a) => Object.assign({}, a, { _start: toMs(a.startTime), _end: toMs(a.endTime) }))
    .filter((a) => Number.isFinite(a._start) && a._start > nowMs)
    .sort((x, y) => x._start - y._start);
  const a = live[0];
  if (!a) return null;
  const uid = a.source === 'calcom' && typeof a.bookingId === 'string' && UID_RE.test(a.bookingId) ? a.bookingId : '';
  const selfServe = SELF_SERVE_STEPS.has(String(currentKey || ''));
  return {
    startMs: a._start,
    endMs: Number.isFinite(a._end) && a._end > a._start ? a._end : null,
    title: String(a.title || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null,
    manage: uid && selfServe ? {
      reschedule: CALCOM_BASE + '/reschedule/' + encodeURIComponent(uid),
      cancel: CALCOM_BASE + '/booking/' + encodeURIComponent(uid) + '?cancel=true',
    } : null,
  };
}

/**
 * Reports Jo shared with "Share link" that are not already on the shelf
 * (rows the shelf shows are passed as shownIds). → document-shelf rows.
 */
function sharedReportRows(docRows, shownIds, nowMs) {
  const shown = shownIds instanceof Set ? shownIds : new Set(shownIds || []);
  return (Array.isArray(docRows) ? docRows : []).filter((d) => d && d.deleted !== true && !shown.has(d.id)
    && typeof d.shareUrl === 'string' && d.shareUrl.indexOf(REPORT_URL_BASE) === 0
    && /^[A-Za-z0-9_-]{10,128}$/.test(d.shareUrl.slice(REPORT_URL_BASE.length))
    && toMs(d.shareExpiresAt) > nowMs)
    .map((d) => {
      const at = toMs(d.sharedAt);
      return {
        id: d.id,
        name: String(d.name || (d.reportNumber ? 'Photo report ' + d.reportNumber : 'Report')).slice(0, 120),
        date: Number.isFinite(at) ? new Date(at).toISOString() : null,
        url: d.shareUrl,
        viaHtml: false,
      };
    });
}

// What the card says over the visit a rep picked. The keys are the booking-events.js KINDS;
// tests/portal-gutter-jobs-2026-12-30.test.js fails when the two lists differ.
const PICKED_TITLE = Object.freeze({
  inspection: 'Pick your roof check time', lexington: 'Pick your roof check time', gutters: 'Pick your visit time', interior: 'Pick your visit time',
  adjuster: 'Pick a time to meet at your home', question: 'Pick a time for a call', estimate: 'Pick a time to go over your estimate',
});
const TALK = Object.freeze({ question: 1, estimate: 1 });

/**
 * The visit the rep picked, or ''. After the first visit only a choice made at the job's present stage counts
 * (booking-events.js picked). An adjuster meeting is offered on an insurance job only (J-135 A20).
 */
function pickedKind(lead, firstVisitAhead, insurance) {
  const l = lead || {};
  if (typeof l.bookingKind !== 'string' || !Object.prototype.hasOwnProperty.call(PICKED_TITLE, l.bookingKind)) return '';
  if (l.bookingKind === 'adjuster' && insurance !== true) return '';
  return firstVisitAhead || String(l.bookingKindStage || '') === String(l.stage || '') ? l.bookingKind : '';
}

const QUOTE_TYPES = Object.freeze(['proposal', 'proposal_options']);
/**
 * Is a quote for this job on the customer's page (J-135 A6, 2026-12-30: the
 * proposal was shared and the page still said "Inspection, 0 of 9 done")?
 *   estimate: the one on the card; docs: the rows the page lists; jobStartMs:
 *   when this job began, so an old job's quote says nothing about this one.
 * An uploaded file counts by its name, and never on an insurance job, where
 * "estimate.pdf" may be the carrier's.
 */
function quoteOnPage({ estimate, docs, insurance, jobStartMs }) {
  const since = (d) => !jobStartMs || !(toMs(d.createdAt || d.uploadedAt) < jobStartMs);
  if (estimate && since(estimate)) return true;
  return (Array.isArray(docs) ? docs : []).some((d) => {
    if (!d || !since(d)) return false;
    const type = typeof d.type === 'string' && d.type.indexOf('/') === -1 ? d.type : '';
    if (type || d.htmlPath) return QUOTE_TYPES.indexOf(type) !== -1;
    const name = String(d.name || d.filename || '').replace(/[_-]+/g, ' ');
    return !insurance && !d.pdfPath && /\b(proposal|estimate|quote)\b/i.test(name) && !/\b(invoice|receipt|signed|supplement|adjuster|insurance|material|supplier)\b/i.test(name);
  });
}

/** Has an at-home appointment on this job been and gone? A call is not a visit, and a no-show did not happen. */
function visitHappened(appts, nowMs, jobStartMs) {
  return (Array.isArray(appts) ? appts : []).some((a) => {
    const end = a ? toMs(a.endTime) || toMs(a.startTime) : NaN;
    return Number.isFinite(end) && end < nowMs && !(jobStartMs && end < jobStartMs)
      && (a.status === 'booked' || a.status === 'rescheduled' || a.status === 'completed')
      && !/no.?show|cancel|resched/i.test(String(a.outcome || ''))
      && !/\b(call|phone|walkthrough|question)\b/i.test(String(a.title || ''));
  });
}

/**
 * What the "book a time" card may offer, or null for no card (J-127 item 1,
 * J-128 C2, 2026-12-30: a signed, scheduled or finished job still asked the
 * customer to book an inspection).
 *   hp: homeowner-progress.js resolveHomeownerProgress(); estimateOut: an
 *   unsigned estimate is on the page.
 *   'visit'    the first visit is still to come
 *   'estimate' talk the estimate through before deciding
 *   'talk'     signed, the work has not started: a call, never a visit
 *   lead: for the visit the rep picked in the CRM, which wins while a visit or
 *   an estimate is what comes next (J-135 A14, 2026-12-30); insurance: is this an insurance job.
 */
function bookingOffer(hp, estimateOut, lead, insurance) {
  if (!hp) return null;
  const pick = pickedKind(lead, hp.canBookVisit, insurance);
  if (hp.canBookVisit) return pick ? { mode: 'visit', kind: pick, title: PICKED_TITLE[pick] } : { mode: 'visit', kind: hp.work.bookingKind, title: hp.work.visit.book };
  const early = hp.currentKey === 'inspection' || hp.currentKey === 'estimate';
  if ((early || hp.unsigned) && hp.behind !== 'finished' && hp.behind !== 'billed') {
    // Another visit, asked for at this stage. Never once a day is set or a paper is signed.
    if (pick && early && !TALK[pick]) return { mode: 'visit', kind: pick, title: PICKED_TITLE[pick] };
    return estimateOut ? { mode: 'estimate', kind: pick === 'question' ? 'question' : 'estimate' } : null;
  }
  if ((hp.currentKey === 'signed' || hp.currentKey === 'scheduled') && !hp.unsigned && hp.behind !== 'day_passed') return { mode: 'talk', kind: 'question' };
  return null;
}

module.exports = { bookingCard, bookingOffer, pickedKind, PICKED_TITLE, quoteOnPage, visitHappened, sharedReportRows, CALCOM_BASE, REPORT_URL_BASE };
