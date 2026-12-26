/**
 * functions/deal-date-request.js — the install date a homeowner ASKS for in
 * the deal room.
 *
 * When a homeowner accepts a Close Board deal they can pick a preferred
 * install date (docs/pro/deal-room.js → submitDealAcceptance → deal_rooms/{id}.
 * scheduledInstallDate). From 2026-09-29 to 2026-12-22 that pick was copied
 * into the lead's scheduledDate when it was empty. scheduledDate is the crew
 * date: the portal tells the homeowner their crew is coming that day, the
 * Schedule view and the .ics feed show it, and it opens the Crew Scheduled
 * stage. Nobody had checked the calendar.
 *
 * The rule now: a pick is a REQUEST. It is written on the customer's timeline
 * (one activity row per deal) and in the "Deal accepted" alert, and stays on
 * the deal. Only the contractor sets scheduledDate.
 *
 * No firebase import: the caller passes its Firestore handle, which is what
 * lets tests/calendar-phase0-2026-09-29.test.js drive this with a fake one.
 */
'use strict';

const SW = require('./schedule-window');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '2026-10-06' → 'October 6, 2026'; anything that is not a real day → ''. */
function requestedDateText(dealDate) {
  const p = SW.parseYmd(dealDate);
  return p ? MONTHS[p.m - 1] + ' ' + p.d + ', ' + p.y : '';
}

/**
 * Pure decision. Returns the activity row to write, or null with a reason.
 * @param {object|null} lead     leads/{id} data (null when the doc is missing)
 * @param {string}      ownerUid the deal's owner (from the accept token)
 * @param {*}           dealDate the deal room's scheduledInstallDate
 */
function planRequestedDate(lead, ownerUid, dealDate) {
  if (!lead) return { row: null, reason: 'no-lead' };
  if (lead.deleted === true) return { row: null, reason: 'lead-deleted' };
  // The token was minted for this owner's deal; a leadId pointing at someone
  // else's lead is not this deal's job.
  if (!ownerUid || lead.userId !== ownerUid) return { row: null, reason: 'not-owner' };
  const day = requestedDateText(dealDate);
  if (!day) return { row: null, reason: 'bad-deal-date' };
  return {
    row: {
      userId: ownerUid,
      type: 'install_date_requested',
      label: 'Install date requested',
      message: 'The customer asked for ' + day + ' when they accepted. It is a request: nothing is on the schedule until you set the date.',
      requestedDate: dealDate,
    },
    reason: 'noted',
  };
}

/**
 * Best-effort: never throws. Resolves to the plan's reason ('noted', …,
 * or 'error').
 * @param {object} db       Firestore (admin) — needs doc()
 * @param {object} info     { leadId, ownerUid, dealId }
 * @param {*}      dealDate the accepted install date
 * @param {object} [deps]   { now: () => Date, logger }
 */
async function noteRequestedInstallDate(db, info, dealDate, deps) {
  const d = deps || {};
  const now = d.now || (() => new Date());
  if (!info || !info.leadId || typeof info.leadId !== 'string' || info.leadId.indexOf('/') !== -1) return 'no-lead';
  // Nothing to note — skip the read entirely.
  if (!requestedDateText(dealDate)) return 'bad-deal-date';
  try {
    const snap = await db.doc('leads/' + info.leadId).get();
    const plan = planRequestedDate(snap.exists ? snap.data() : null, info.ownerUid, dealDate);
    if (plan.row) {
      // One row per deal, whatever is retried.
      await db.doc('leads/' + info.leadId + '/activity/install-date-' + info.dealId)
        .set(Object.assign({}, plan.row, { dealId: info.dealId, createdAt: now() }));
    }
    return plan.reason;
  } catch (e) {
    if (d.logger) d.logger.warn('[deal-date-request] note failed', { leadId: info.leadId, msg: e && e.message });
    return 'error';
  }
}

module.exports = { requestedDateText, planRequestedDate, noteRequestedInstallDate };
