/**
 * two-option-gate.js: no contract on a two-option quote until one is picked (J-135 Part B, 2026-12-30),
 * and whether its prices are still good.
 *
 * A contract takes its price from the estimate on file. While a quote still has two options it has no
 * price (two-option-logic.js), so the routes that send one ask here first. Not tied to the switch: a
 * quote made while it was on is still unpicked after it goes off. NOT a Cloud Function.
 */
'use strict';

const TO = require('./two-option-logic');
const { estimateValue } = require('./customer-estimate-rows');

/**
 * Before a contract goes out: the words to refuse it with, or ''. `quote` is the estimate the contract
 * takes its price from. When it has a price, that is the end of it. When there is none, a two-option
 * quote still waiting for a pick anywhere on this customer stops it: the contract would go out with no
 * price locked. So does a picked one when `made` (when the paper was made) is from before the pick.
 * Throws when it can't look.
 */
async function contractRefusal(db, { leadId, quote, made }) {
  if (TO.isOpen(quote)) return TO.NOT_PICKED;
  if (quote && estimateValue(quote) > 0) return '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(leadId || ''))) return '';
  const rows = (await db.collection('estimates').where('leadId', '==', leadId).limit(200).get()).docs.map((d) => d.data() || {});
  const live = rows.filter((e) => e.deleted !== true);
  if (live.some(TO.isOpen)) return TO.NOT_PICKED;
  return made !== undefined && live.some((e) => olderThanPick(e, made)) ? OLD_PAPER : '';
}

/**
 * The paper itself was made before the pick, so it prints the price from before it (or the other option's).
 * quote = the estimate the contract takes its price from; made = when the paper was made. Paper that
 * does not say when it was made counts as older: there is no telling which price it prints.
 */
const OLD_PAPER = 'This contract was made before the customer\u2019s pick, so it may show the wrong price. Generate it again, then send that one.';
function olderThanPick(quote, made) {
  const t = TO.read(quote), at = t && t.picked ? Number(t.picked.atMs) || 0 : 0;
  return !!at && !(_ms(made) >= at);
}
function _ms(v) {
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  return Number(v instanceof Date ? v.getTime() : v) || 0;
}

/**
 * Both checks for a paper on a customer, with the quote looked up when the caller has none: the words to
 * refuse it with, or ''. Throws when it can't look, so nothing goes out on a guess.
 */
async function paperRefusal(db, { leadId, lead, estimateId, made }) {
  const id = String(estimateId || (lead && lead.primaryEstimateId) || '');
  const snap = /^[A-Za-z0-9_-]{1,128}$/.test(id) ? await db.doc('estimates/' + id).get() : null;
  const quote = snap && snap.exists ? snap.data() : null;
  return olderThanPick(quote, made) ? OLD_PAPER : contractRefusal(db, { leadId, quote, made: made || 0 });
}

/**
 * The last day has passed? Midnight where the company is, the rule every signing link uses.
 * Not being able to tell is not a reason to turn a customer away: they are choosing, not signing.
 */
function lapsed(est, profile, nowMs) {
  try {
    const end = require('./esign-logic').linkEnd({ nowMs, est, timeZone: require('./ky-insurance-law').resolveTimeZone(profile || null) });
    return !!end.ended && !end.tooFar;
  } catch (_) { return false; }
}

module.exports = { contractRefusal, paperRefusal, olderThanPick, OLD_PAPER, lapsed, isOpen: TO.isOpen, NOT_PICKED: TO.NOT_PICKED };
