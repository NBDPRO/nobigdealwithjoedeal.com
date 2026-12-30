'use strict';

/**
 * functions/call-outcome-logic.js — the one-tap outcome of a phone call (2026-12-29), pure.
 *
 * callCenterAction `outcome` (call-center.js) saves what a PERSON tapped as
 * phone_calls/{id}.callOutcome { kind, atMs, by, dueYmd }. Nothing else writes
 * it: the AI notes never set an outcome. The screen is
 * docs/pro/js/call-outcomes.js (feature flag callOutcomes, off).
 */

const OUTCOMES = Object.freeze(['talked', 'voicemail', 'no_answer', 'wrong_number', 'booked', 'not_interested', 'callback']);
const isOutcome = (k) => OUTCOMES.indexOf(k) !== -1;

const tsMs = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * The lead's new "last contact" in ms, or 0 to leave it. The CALL's own time,
 * never the tap's, and never backwards. A wrong number reached somebody else,
 * and a call of theirs that nobody answered reached no one: neither counts.
 */
function contactAtMs({ lead, call, kind }) {
  const at = Number(call && call.startedAtMs) || 0;
  if (!lead || at <= 0 || kind === 'wrong_number') return 0;
  if (kind === 'no_answer' && call.direction === 'inbound') return 0;
  return at > tsMs(lead.lastContactedAt) ? at : 0;
}

/**
 * Which promise task slot a call back goes in. One call can hold six
 * (promise-<callId>, then -1 to -5). A call back already on the call is the one
 * to move; another promise ("Send estimate") is never written over.
 * tasks: [slot 0..5] task data or null. -> { slot, edit } or null when all are taken.
 */
function callbackSlot(tasks) {
  const list = tasks || [];
  for (let i = 0; i <= 5; i++) if (list[i] && list[i].promiseKind === 'callback') return { slot: i, edit: true };
  for (let i = 0; i <= 5; i++) if (!list[i]) return { slot: i, edit: false };
  return null;
}

module.exports = { OUTCOMES, isOutcome, contactAtMs, callbackSlot };
