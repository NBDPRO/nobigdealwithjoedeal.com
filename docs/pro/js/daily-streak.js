/**
 * daily-streak.js: one quiet line under Today's headline, "Every follow-up done the day it was due, 5 work days in a
 * row" (flag dailyStreaks, off unless it is switched on; 2026-12-29).
 *
 * It is worked out each time from the tasks the page already holds (tasks.js _taskCache: every open task and the ones
 * finished in the last 30 days). Nothing is stored, nothing is sent, nobody else sees it, and only the signed-in
 * person's own customers' tasks count.
 *
 *   a work day counts   when at least one follow-up was due that day and each one was ticked off that day or before
 *   it ends the row     when one due that day was still open when the day was over
 *   it is passed over   a weekend, a day with nothing due, a day the owner had Away on. A day off never ends it.
 *   today               counts once today's are all done; until then it is simply not counted yet
 *
 * Moving a follow-up to another day takes it off the first day, so moving everything makes that day an empty one, not
 * a finished one. No setting says which days a company works, so work days are Monday to Friday. The line shows from
 * two days on; with less there is no line at all, and nothing ever says that a row ended.
 *
 * Not reused: the door-knock streak (d2d-tracker-core-2026b.js getMetrics) and Game mode's (functions/game-logic.js
 * streak) both end on any calendar day with no activity, weekends included.
 *
 * Loaded by dark-features.js. The top half is pure: tests/daily-streak-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'dailyStreaks';
  // Done tasks reach back 30 days (today-plan.js RECENT_DONE_DAYS); the oldest of those is only part of a day.
  const LOOK_BACK = 29, SHOW_FROM = 2;

  const two = (n) => (n < 10 ? '0' : '') + n;
  const ymd = (d) => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis() || 0;
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const n = typeof v === 'number' ? v : new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }

  /**
   * tasks: the person's own. off: [{ startMs, endMs }] days away. → { days, more, brokeOn }
   * more: the row runs into the oldest week the tasks go back to, so it may be longer. brokeOn: the day that did, or ''.
   */
  function count(tasks, nowMs, off) {
    const today = ymd(new Date(nowMs)), due = {};
    (tasks || []).forEach((t) => {
      // Waiting on the customer is their turn, not a follow-up left undone.
      if (!t || t.deleted === true || t.type === 'event' || t.promiseKind === 'waiting') return;
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(t.dueDate || ''));
      if (!m) return;
      const done = t.done === true || !!t.completedAt, at = ms(t.completedAt);
      // A tick made a moment ago may not have its time yet.
      const on = !done ? '' : at ? ymd(new Date(at)) : today;
      const day = due[m[1]] = due[m[1]] || { left: 0 };
      if (!on || on > m[1]) day.left++;
    });
    const away = (off || []).map((o) => [ymd(new Date(o.startMs)), ymd(new Date(o.endMs || nowMs))]);
    let days = 0, last = 0;
    for (let i = 0; i <= LOOK_BACK; i++) {
      const n = new Date(nowMs), d = new Date(n.getFullYear(), n.getMonth(), n.getDate() - i, 12), k = ymd(d), x = due[k];
      if (!x || d.getDay() === 0 || d.getDay() === 6 || away.some((a) => k >= a[0] && k <= a[1])) continue;
      if (!x.left) { days++; last = i; }
      else if (i) return { days, more: false, brokeOn: k };
    }
    return { days, more: last > LOOK_BACK - 7, brokeOn: '' };
  }
  const line = (s) => (s.days < SHOW_FROM ? '' : 'Every follow-up done the day it was due, ' + (s.more ? 'at least ' : '') + s.days + ' work days in a row.');

  const api = { FLAG, LOOK_BACK, count, line };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDDailyStreak) return;

  const doc = root.document;
  const S = { uid: '', off: null };
  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG)) && (root._userClaims || {}).role !== 'viewer';
  function mine(uid) {
    const own = {}, out = [];
    (root._leads || []).forEach((l) => { if (l && l.userId === uid) own[l.id] = true; });
    Object.keys(root._taskCache || {}).forEach((id) => {
      (root._taskCache[id] || []).forEach((t) => {
        if (t && (t.userId ? t.userId === uid : own[id])) out.push(t);
      });
    });
    return out;
  }
  /** The owner's away windows (js/away-mode.js), read once and only when a missed day would end the row. */
  async function awayDays(uid) {
    const c = root._userClaims || {}, key = c.companyId || uid;
    if (key !== uid && c.role !== 'company_admin') return [];
    try {
      const snap = await root.getDocs(root.query(root.collection(root.db, 'away_windows'), root.where('companyId', '==', key)));
      return snap.docs.map((d) => d.data()).filter((w) => w && w.startMs).map((w) => ({ startMs: w.startMs, endMs: w.endMs || 0 }));
    } catch (e) { return []; }
  }
  function paint() {
    const host = doc.getElementById('todayPlan'), uid = root._user && root._user.uid, old = host && host.querySelector('[data-daily-streak]');
    if (old) old.remove();
    if (!host || !uid || !on() || !root.NBDTasks || !root.NBDTasks.loaded()) return;
    if (S.uid !== uid) { S.uid = uid; S.off = null; }
    const s = count(mine(uid), Date.now(), S.off);
    if (s.brokeOn && S.off === null) { S.off = []; awayDays(uid).then((o) => { if (o.length && S.uid === uid) { S.off = o; paint(); } }); }
    const words = line(s), hd = host.querySelector('.tp-hd');
    if (!words || !hd) return;
    const el = doc.createElement('div');
    el.className = 'tp-sub';
    el.setAttribute('data-daily-streak', '');
    el.setAttribute('title', 'Work days are Monday to Friday. Days with nothing due and days away are passed over. Only you see this.');
    el.textContent = words;
    host.insertBefore(el, hd.nextSibling);
  }
  root.addEventListener('nbd:today-rendered', paint);
  root.NBDDailyStreak = Object.assign({ paint, _s: S }, api);
  paint();
})(typeof window !== 'undefined' ? window : null);
