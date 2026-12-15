/**
 * lead-events.js — the ONE writer for a lead's dated appointments/events.
 *
 * An "event" is a leads/{leadId}/tasks doc with type:'event' (the customer
 * page's Add Event, RoofLink-style): the customer timeline shows it as a 📅
 * milestone, the dashboard task list shows it read-only with its date, and
 * the Schedule view's Today list picks it up (smart-calendar.js). The
 * top-level /appointments collection is Cal.com-webhook-only (rules: write
 * false), so this IS the CRM's appointment writer.
 *
 * Extracted 2026-10-03 (stage-flow lane) from customer-tasks-ui.js saveEvent
 * so the door-knock "Appointment Set" flow (d2d-tracker-core-2026b.js) books
 * its appointment through the same shape instead of a copy.
 *
 * window.NBDLeadEvents + module.exports (tests).
 */
(function (root) {
  'use strict';

  /**
   * The event doc. `when` is a Date, an ISO string, or a datetime-local value
   * ('2026-10-06T14:30', read as LOCAL time). Returns null when it can't be one.
   */
  function build(leadId, ev, ctx) {
    const e = ev || {};
    const c = ctx || {};
    const title = String(e.title || '').trim().slice(0, 140);
    if (!leadId || !title) return null;
    const at = e.when instanceof Date ? e.when : new Date(String(e.when || ''));
    if (!(at instanceof Date) || isNaN(at.getTime())) return null;
    return {
      type: 'event',
      leadId: leadId,
      userId: c.uid || null,
      title: title,
      text: title,
      eventAt: at.toISOString(),
      notes: String(e.notes || '').slice(0, 2000),
      done: false,
      source: e.source || 'manual',
      createdAt: c.serverTimestamp ? c.serverTimestamp() : new Date(),
      createdBy: c.email || 'Unknown',
    };
  }

  // ── one open copy per reminder (CRM-007) ─────────────────────────────
  // The smart follow-up, promise, quick-capture and event creators each added
  // a fresh doc every time they ran, so a customer collected "Send final
  // invoice" twice. Same rule as the customer page's Add Task: an OPEN task
  // with the same text is the same task. An event also has to fall on the
  // same day (two site visits with one title on two days are two events).
  function normText(v) {
    return String(v == null ? '' : v).toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!]+$/, '').trim();
  }
  function eventDay(t) {
    const at = t && t.eventAt ? new Date(t.eventAt) : null;
    return at && !isNaN(at.getTime()) ? at.toISOString().slice(0, 10) : '';
  }
  /** The open row in `rows` that `cand` would duplicate, or null. Pure. */
  function openDuplicateIn(rows, cand) {
    const key = normText(cand && (cand.text || cand.title));
    if (!key) return null;
    const isEvent = !!(cand && cand.type === 'event');
    const day = isEvent ? eventDay(cand) : '';
    for (const r of (rows || [])) {
      if (!r || r.done === true || r.deleted === true) continue;
      if (normText(r.text || r.title) !== key) continue;
      if (isEvent !== (r.type === 'event')) continue;
      if (isEvent && eventDay(r) !== day) continue;
      return r;
    }
    return null;
  }
  /**
   * Read the lead's open tasks and return the one `cand` duplicates ({id,...})
   * or null. Never throws: offline, rules or a slow read (4 s) mean "add it".
   */
  async function findOpenDuplicate(leadId, cand) {
    const w = root || {};
    const db = w.db || w._db;
    if (!(leadId && db && w.getDocs && w.query && w.where && w.collection)) return null;
    try {
      const read = w.getDocs(w.query(w.collection(db, 'leads', leadId, 'tasks'), w.where('done', '==', false)));
      const snap = await Promise.race([read, new Promise((res) => setTimeout(() => res(null), 4000))]);
      if (!snap || !snap.docs) return null;
      return openDuplicateIn(snap.docs.map((d) => Object.assign({ id: d.id }, d.data() || {})), cand);
    } catch (_) { return null; }
  }

  /**
   * Write it. Resolves to the new doc id, or to the id of the open event it
   * would have duplicated (nothing written); throws on a bad event or a write
   * failure.
   */
  async function add(leadId, ev) {
    const w = root || {};
    const db = w.db || w._db;
    if (!(db && w.addDoc && w.collection)) throw new Error('Not connected yet — try again in a moment.');
    const user = (w.auth && w.auth.currentUser) || (w._auth && w._auth.currentUser) || w._user || {};
    const doc = build(leadId, ev, { uid: user.uid || null, email: user.email || 'Unknown', serverTimestamp: w.serverTimestamp });
    if (!doc) throw new Error('An event needs a title and a date/time.');
    const dup = await findOpenDuplicate(leadId, doc);
    if (dup) return dup.id;
    const ref = await w.addDoc(w.collection(db, 'leads', leadId, 'tasks'), doc);
    return ref && ref.id;
  }

  const api = { build, add, normText, openDuplicateIn, findOpenDuplicate };
  if (root) root.NBDLeadEvents = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
