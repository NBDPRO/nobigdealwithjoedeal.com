/**
 * stage-history-view.js — how a lead's (or job's) stageHistory entry reads on
 * the customer timeline (CRM-001, 2026-12-14).
 *
 * Two writers have produced two shapes:
 *   - stage-write.js commitStageChange: {from, to, timestamp (ISO), user, by,
 *     byEmail?, byName?}
 *   - crm-pipeline.js _moveJobCard (a board move of a job card) before
 *     2026-12-14: {from, to, at (ISO), by, drag} — no `timestamp`, no `user`.
 *
 * The timeline read only `timestamp` and `user`, falling back to `new Date()`
 * and "System". So a real board move (Rita Pate, NBD-0267: Estimate Sent →
 * Final Payment) rendered as a "System" change dated the moment the record
 * was opened, which read as a write on view. Nothing was written on view.
 *
 * Rules here: the time is `timestamp`, else `at`, else unknown (never "now");
 * the actor is the readable label the writer stored, else a name or email,
 * else "You" / "A teammate" from the uid, else "not recorded" (never
 * "System"). Pure, no DOM, no Firestore.
 */

/** Firestore Timestamp, {seconds}, ISO string, ms number or Date → Date, else null. */
export function toDateOrNull(v) {
  if (v == null || v === '') return null;
  let d = null;
  if (v instanceof Date) d = v;
  else if (typeof v.toDate === 'function') { try { d = v.toDate(); } catch (_) { d = null; } }
  else if (typeof v === 'object' && typeof v.seconds === 'number') d = new Date(v.seconds * 1000);
  else if (typeof v === 'number' || typeof v === 'string') d = new Date(v);
  return d && !isNaN(d.getTime()) ? d : null;
}

/** When the entry happened, or null when the writer recorded no time. */
export function stageHistoryTime(h) {
  if (!h || typeof h !== 'object') return null;
  return toDateOrNull(h.timestamp) || toDateOrNull(h.at);
}

const _blank = (s) => typeof s !== 'string' || !s.trim() || s.trim().toLowerCase() === 'unknown';

/**
 * Who made the change, as a label. ctx.uid = the signed-in user's uid;
 * ctx.names = optional { uid: 'Name' } of teammates.
 */
export function stageHistoryActor(h, ctx) {
  const c = ctx || {};
  if (!h || typeof h !== 'object') return 'Who: not recorded';
  if (!_blank(h.user)) return h.user.trim();
  if (!_blank(h.byName)) return h.byName.trim();
  if (!_blank(h.byEmail)) return h.byEmail.trim();
  if (typeof h.by === 'string' && h.by) {
    if (c.names && typeof c.names[h.by] === 'string' && c.names[h.by].trim()) return c.names[h.by].trim();
    if (c.uid && h.by === c.uid) return 'You';
    return 'A teammate';
  }
  return 'Who: not recorded';
}

/** How the move was made, when the entry says (a board drag or the card menu). */
export function stageHistoryVia(h) {
  if (!h || typeof h !== 'object') return '';
  if (h.via === 'board' || 'drag' in h) return h.drag ? 'dragged on the board' : 'moved on the board';
  if (h.backfill) return 'backfilled';
  return '';
}

/**
 * One timeline row's facts: { time: Date|null, timeKnown, actor, desc }.
 * desc = actor plus how, e.g. "You · dragged on the board".
 */
export function stageHistoryRow(h, ctx) {
  const time = stageHistoryTime(h);
  const actor = stageHistoryActor(h, ctx);
  const via = stageHistoryVia(h);
  return { time, timeKnown: !!time, actor, desc: via ? actor + ' · ' + via : actor };
}

/** The text a row shows for its time. */
export function stageHistoryTimeText(time) {
  return time ? time.toLocaleString() : 'Time not recorded';
}
