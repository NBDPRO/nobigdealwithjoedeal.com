/**
 * workout-share-logic.js - share a finished workout as text, and the Workout app's deep links.
 *
 * 1. SHARE TEXT. After a workout (a PR day especially) there is no way to send or copy it. shareText() turns one finished session
 *    into plain text in two lengths: `short` (one line for a text message) and `full` (every lift with its sets). Lifts, best
 *    sets, totals, duration, PRs marked, the workout note when there is one. Every number comes from the coach's own functions
 *    (historyList, sessionRecap, detectPRs), so the text always agrees with the summary and history screens: warm-ups are never
 *    listed, a PR is judged only against the workouts BEFORE that one, and an unknown duration is left out, not made up.
 * 2. DEEP LINKS. The hash routes the Workout app will open on: #log, #history, #progress and #workout=<id>. parseRoute() accepts
 *    exactly those and nothing else (a link is something a person can type or a message can carry, so anything malformed is
 *    refused, never "fixed"); buildRoute() makes them. They do not clash with the back-button hashes nav-router.js writes
 *    (#dash, #day-<id>, #ov-<name>): those parse as "not a route".
 *
 * Pure: no DOM, no storage, no network, no clipboard, no navigator.share. The coach comes in as o.coach (tests) or window.NBDCoach.
 * No page loads this file yet.
 *
 * DATA IT READS - the coach's session, as stored today (nbd_ds_workouts; workout-coach.js finish()):
 *   { id, date:'YYYY-MM-DD', split, startedAt, finishedAt, deleted?, notes?|note?: 'workout note',
 *     exercises:[{ exId, name, sets:[{ reps, weight (lb, '' = none), rpe, done, warm?, kind?:'drop'|'fail' }] }] }
 *   The note is read from `notes` (the name in the coach's session shape) or `note`, whichever a later batch stores.
 *
 * API (window.NBDWorkoutShare / module.exports)
 *   shareText(session, sessions, o)   sessions = the whole stored list (the session may or may not be in it)
 *        o: { coach, label (used as written, e.g. the name of one of his own days; default: the coach's label for session.split + ' day'),
 *             emoji: false (plain "PR" instead of the trophy) }
 *     -> { ok, title, short, full, prCount }
 *        ok is false (and the texts are '') when the session is missing, deleted, not finished or has no working sets.
 *        PLAIN TEXT: lift names and the note are the owner's own words. Put them on a page with textContent, or escape them.
 *   LIMITS                            { lifts:40, sets:30, shortLifts:3, note:280, name:60 }   what the texts are capped at
 *   ROUTES                            ['log', 'history', 'progress']
 *   parseRoute(hash)                  '#log' | 'history' | '#workout=w1abc' -> { name:'log' } | { name:'history' } | { name:'workout', id:'w1abc' }
 *                                     anything else -> null. The leading # is optional. Ids: 1-64 of A-Z a-z 0-9 _ -
 *   buildRoute(route)                 { name:'history' } | 'history' | { name:'workout', id } -> '#history' | '#workout=<id>' | null when invalid
 *   routeFromUrl(url)                 'https://.../pro/workout#progress' -> { name:'progress' } | null
 *   openTarget(hash, sessions)        what the app should open:
 *                                     -> null (not a route: open as usual) | { name:'log' | 'history' | 'progress' }
 *                                      | { name:'workout', id } when that finished workout is on this device
 *                                      | { name:'history', id, missing:true } when it is not (deleted, or not synced here yet)
 *   shortcutList(base)                -> [{ route, name, url }] for the three fixed screens, e.g. for the web manifest's shortcuts
 *
 * Example
 *   const S = NBDWorkoutShare, t = S.shareText(session, sessions());
 *   if (t.ok) navigator.share ? navigator.share({ title: t.title, text: t.full }) : navigator.clipboard.writeText(t.full);
 *   const go = S.openTarget(location.hash, sessions());     // on load: null -> the usual home card
 *   const link = '/pro/workout' + S.buildRoute({ name: 'workout', id: session.id });
 */
(function (root) {
  'use strict';

  const coachOf = (o) => (o && o.coach) || (root && root.NBDCoach) || null;
  const ROUTES = ['log', 'history', 'progress'];
  const SHORTCUT_NAMES = { log: 'Log a workout', history: 'Workout history', progress: 'Progress' };
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const LIMITS = { lifts: 40, sets: 30, shortLifts: 3, note: 280, name: 60 };
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOT = ' · ';

  const clean = (v, max) => { const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1).trim() + '…' : s; };
  const count = (n, one, many) => n.toLocaleString('en-US') + ' ' + (n === 1 ? one : many);
  function dayText(dk) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dk == null ? '' : dk));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return null;
    return { short: DAY[d.getDay()] + ' ' + MON[d.getMonth()] + ' ' + d.getDate(), long: DAY[d.getDay()] + ', ' + MON[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() };
  }

  // ── share text ─────────────────────────────────────────────────────────
  function shareText(session, sessions, o) {
    const opt = o || {};
    const C = coachOf(opt);
    const none = { ok: false, title: '', short: '', full: '', prCount: 0 };
    if (!C || !session || typeof session !== 'object') return none;
    const row = C.historyList([session], 1)[0];                 // the coach's own totals, label, minutes and working sets (warm-ups out)
    if (!row || !row.exercises.length) return none;             // deleted, not finished, or nothing but warm-ups
    // Everything BEFORE this workout, in the coach's own order: an old PR stays a PR even when a later workout beat it.
    // (mergeSessions keeps one session per id, the last given: the copy handed in here. A deleted copy in the list removes it.)
    const sorted = C.mergeSessions((sessions || []).concat([session]), []);
    const at = sorted.indexOf(session);
    if (at === -1) return none;                                 // the list says this workout was deleted
    const prior = sorted.slice(at + 1);
    const prs = C.detectPRs(session, prior);
    const recap = C.sessionRecap(session, prior);
    const trophy = opt.emoji === false ? 'PR' : '\u{1F3C6} PR';
    const prText = (p) => (p.kind === 'reps'
      ? p.reps + ' reps' + (p.weight > 0 ? ' at ' + p.weight + ' lb' : '')
      : 'est. 1RM ' + Math.round(p.e1rm) + ' lb');
    const was = (p) => ' (was ' + (p.kind === 'reps' ? p.prev : Math.round(p.prev)) + ')';
    const kindWord = { [C.setKindLabel('drop')]: 'drop set', [C.setKindLabel('fail')]: 'to failure' };
    const setText = (s) => { const m = /^(.*) ([A-Z])$/.exec(s); return m && kindWord[m[2]] ? m[1] + ' (' + kindWord[m[2]] + ')' : s; };

    const when = dayText(session.date);
    const label = opt.label ? clean(opt.label, LIMITS.name) : clean(row.label, LIMITS.name) + ' day';      // his own name is used as he wrote it
    const totals = [count(row.sets, 'set', 'sets'), row.lbs.toLocaleString('en-US') + ' lb'].concat(row.minutes ? [row.minutes + ' min'] : []);
    const title = label + (when ? DOT + when.short : '');

    const left = prs.slice();
    const lifts = row.exercises.map((ex, i) => {
      const name = clean(ex.name, LIMITS.name);
      const at = left.findIndex((p) => p.exId === ex.exId);
      const pr = at > -1 ? left.splice(at, 1)[0] : null;
      const best = recap.lifts.length === row.exercises.length ? recap.lifts[i].top : '';
      return { name, sets: ex.sets.map(setText), best, pr };
    });

    // short: one line. The PRs when there are any, else the best set of the first lifts.
    const head = label + (when ? ', ' + when.short : '') + ': ' + totals.join(', ') + '.';
    const some = (list, fn) => list.slice(0, LIMITS.shortLifts).map(fn).join(', ') + (list.length > LIMITS.shortLifts ? ' and ' + (list.length - LIMITS.shortLifts) + ' more' : '');
    const won = lifts.filter((l) => l.pr);
    const short = head + ' ' + (won.length
      ? trophy.replace(/PR$/, '') + count(won.length, 'PR', 'PRs') + ': ' + some(won, (l) => l.name + ' ' + prText(l.pr)) + '.'
      : 'Best sets: ' + some(lifts, (l) => l.name + ' ' + (l.best || l.sets[0])) + '.');

    // full: every lift with its sets
    const lines = [label + (when ? DOT + when.long : ''), totals.join(DOT), ''];
    lifts.slice(0, LIMITS.lifts).forEach((l) => {
      const sets = l.sets.length > LIMITS.sets ? l.sets.slice(0, LIMITS.sets).join(', ') + ' +' + (l.sets.length - LIMITS.sets) + ' more' : l.sets.join(', ');
      lines.push(l.name + ': ' + sets + (l.best && l.sets.length > 1 ? DOT + 'best ' + l.best : '') + (l.pr ? DOT + trophy + ' ' + prText(l.pr) + was(l.pr) : ''));
    });
    if (lifts.length > LIMITS.lifts) lines.push('+' + count(lifts.length - LIMITS.lifts, 'more lift', 'more lifts'));
    const note = clean(typeof session.notes === 'string' && session.notes.trim() ? session.notes : (typeof session.note === 'string' ? session.note : ''), LIMITS.note);
    if (note) lines.push('', 'Note: ' + note);
    return { ok: true, title, short, full: lines.join('\n'), prCount: won.length };
  }

  // ── deep links ─────────────────────────────────────────────────────────
  function parseRoute(hash) {
    if (typeof hash !== 'string') return null;
    const h = hash.charAt(0) === '#' ? hash.slice(1) : hash;
    if (ROUTES.indexOf(h) > -1) return { name: h };
    const m = /^workout=([A-Za-z0-9_-]{1,64})$/.exec(h);
    return m ? { name: 'workout', id: m[1] } : null;
  }
  function buildRoute(route) {
    const r = typeof route === 'string' ? { name: route } : route;
    if (!r || typeof r !== 'object') return null;
    if (ROUTES.indexOf(r.name) > -1) return r.id == null ? '#' + r.name : null;
    if (r.name === 'workout' && typeof r.id === 'string' && ID_RE.test(r.id)) return '#workout=' + r.id;
    return null;
  }
  function routeFromUrl(url) {
    if (typeof url !== 'string') return null;
    const i = url.indexOf('#');
    return i === -1 ? null : parseRoute(url.slice(i));
  }
  function openTarget(hash, sessions) {
    const r = parseRoute(hash);
    if (!r || r.name !== 'workout') return r;
    const here = (sessions || []).some((s) => s && !s.deleted && s.finishedAt && String(s.id) === r.id);
    return here ? r : { name: 'history', id: r.id, missing: true };
  }
  function shortcutList(base) {
    const b = typeof base === 'string' ? base.split('#')[0] : '';
    return ROUTES.map((name) => ({ route: name, name: SHORTCUT_NAMES[name], url: b + buildRoute(name) }));
  }

  const api = { ROUTES, LIMITS, shareText, parseRoute, buildRoute, routeFromUrl, openTarget, shortcutList };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDWorkoutShare = api;
})(typeof window !== 'undefined' ? window : null);
