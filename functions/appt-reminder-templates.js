'use strict';
/**
 * appt-reminder-templates.js — the three appointment-reminder wordings
 * (2026-12-17, Stronger Summit game plan row 13, flag apptReminders).
 * PURE. No Firestore, no send path.
 *
 * Extra template keys for the EXISTING fileLeadTextDraft callable
 * (pixel-draft.js), which files one draft_text into the Agent inbox. The owner
 * edits it and sends it himself; the client sends a KEY, never words. The
 * business name and the STOP line are added by buildTextDraft. Same banned-word
 * rules as the other templates (pixel-draft-logic.js FORBIDDEN_IN_TEMPLATE;
 * tests/appt-reminders-2026-12-17.test.js).
 *
 * These are the only templates with merge fields beyond the first name: {day}
 * ("today", "tomorrow" or a weekday) and {time} ("2:30 PM"). The SERVER fills
 * both from the lead's own appointment (a Cal.com booking in appointments/ or
 * the lead's scheduledDate + scheduledStart), in the company's time zone. The
 * client never sends a time or a word.
 *
 *   ar_day_before  about a day before
 *   ar_two_hours   about 2 hours before
 *   ar_on_my_way   about 10 minutes before ("on my way")
 *
 * WINDOWS: when each reminder is due, in ms relative to the appointment start
 * (opens at start - openMs, closes at start - closeMs; a negative closeMs is
 * after the start). The client list (docs/pro/js/appt-reminders-logic.js) uses
 * the same numbers; a test pins that they agree.
 */
const H = 3600000, MIN = 60000;

const TEMPLATES = Object.freeze({
  ar_day_before: Object.freeze({
    label: 'Appointment reminder: day before',
    line: 'A quick reminder that we are set to see you {day} at {time}. If that time no longer works, just reply and we will find another.',
    reason: 'Appointment reminders: the day-before reminder. Check the time, then send it from your phone.',
  }),
  ar_two_hours: Object.freeze({
    label: 'Appointment reminder: about 2 hours before',
    line: 'A quick reminder that we will see you {day} at {time}. Reply here if anything has changed.',
    reason: 'Appointment reminders: the 2-hour reminder. Check the time, then send it from your phone.',
  }),
  ar_on_my_way: Object.freeze({
    label: 'Appointment reminder: on my way',
    line: 'I am on my way and should be there in about 10 minutes for our {time} appointment.',
    reason: 'Appointment reminders: the on-my-way text. Send it only when you are really on the way.',
  }),
});
const TEMPLATE_KEYS = Object.freeze(Object.keys(TEMPLATES));

const WINDOWS = Object.freeze({
  ar_day_before: Object.freeze({ openMs: 28 * H, closeMs: 3 * H }),
  ar_two_hours: Object.freeze({ openMs: 3 * H, closeMs: 30 * MIN }),
  ar_on_my_way: Object.freeze({ openMs: 30 * MIN, closeMs: -10 * MIN }),
});

/** Is the reminder `key` due now for an appointment that starts at startMs? */
function isDue(key, startMs, nowMs) {
  const w = WINDOWS[key];
  if (!w || typeof startMs !== 'number' || !isFinite(startMs)) return false;
  return nowMs >= startMs - w.openMs && nowMs < startMs - w.closeMs;
}

function toMs(t) {
  if (t == null) return 0;
  if (typeof t === 'number') return isFinite(t) ? t : 0;
  if (t instanceof Date) return t.getTime() || 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.toDate === 'function') return t.toDate().getTime() || 0;
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  if (typeof t._seconds === 'number') return t._seconds * 1000;
  const n = Date.parse(t);
  return isFinite(n) ? n : 0;
}

/**
 * The lead's appointment start times: its live Cal.com bookings (cancelled
 * ones out) and its own timed scheduledDate + scheduledStart, read as wall-clock
 * time in tz. sw = schedule-window.js. Sorted, near-duplicates (same lead, within
 * 5 minutes) merged.
 */
function appointmentStarts(lead, bookings, tz, sw) {
  const out = [];
  (bookings || []).forEach((b) => {
    if (!b || b.status === 'cancelled') return;
    const ms = toMs(b.startTime);
    if (ms > 0) out.push(ms);
  });
  const l = lead || {};
  if (sw && /^\d{4}-\d{2}-\d{2}$/.test(String(l.scheduledDate || '')) && /^\d{2}:\d{2}$/.test(String(l.scheduledStart || ''))) {
    const ms = sw.localToUtcMs(l.scheduledDate, l.scheduledStart, tz);
    if (typeof ms === 'number' && isFinite(ms)) out.push(ms);
  }
  out.sort((a, b) => a - b);
  return out.filter((ms, i) => i === 0 || ms - out[i - 1] > 5 * MIN);
}

/** The soonest start for which reminder `key` is due now, or null. */
function pickStart(key, starts, nowMs) {
  const hit = (starts || []).filter((ms) => isDue(key, ms, nowMs));
  return hit.length ? hit[0] : null;
}

/** { day: 'today' | 'tomorrow' | 'Friday', time: '2:30 PM' } for startMs seen from nowMs, in tz. */
function whenWords(startMs, nowMs, tz) {
  const zone = tz || 'America/New_York';
  const ymd = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  const dayNo = (s) => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000);
  const diff = dayNo(ymd(startMs)) - dayNo(ymd(nowMs));
  const day = diff === 0 ? 'today' : diff === 1 ? 'tomorrow'
    : new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(new Date(startMs));
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(startMs))
    .replace(/\u202f|\u00a0/g, ' ');
  return { day, time };
}

module.exports = { TEMPLATES, TEMPLATE_KEYS, WINDOWS, isDue, toMs, appointmentStarts, pickStart, whenWords };
