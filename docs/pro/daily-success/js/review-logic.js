/**
 * review-logic.js — Jo's operating system, Build 1 (2026-10-02): the rules
 * behind "don't miss twice" streaks and the Sunday review. Pure; the screen
 * is review-ui.js. window.NBDReview + module.exports (tests).
 *
 * Streak rule (Jo's pick): one missed day shows a warning and the streak
 * survives; two missed days IN A ROW end it. Today never counts as a miss —
 * it is still in progress (the old streak read "broken" every morning). A
 * day with no page at all is a miss: not opening the tracker is not a way
 * around a promise.
 *
 * Workdays only (Jo, 2026-11-09, NBD OS P1): floors count Mon–Sat. Sunday is
 * not required: a Sunday with no page or unmet floors is not a miss and never
 * breaks a streak (a met Sunday still counts). "Two in a row" is two WORKDAYS
 * in a row, so a missed Saturday and a missed Monday end it.
 */
(function () {
  'use strict';
  const DAY = 86400000;
  const isDk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const dkMs = (dk) => { const [y, m, d] = String(dk).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const msDk = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const addDays = (dk, n) => msDk(dkMs(dk) + n * DAY + 12 * 3600000); // noon anchor: DST-safe

  /** Which floor ids were met on each day (pages of the same day merge). */
  function metByDay(pages, floors) {
    const ids = (floors || []).map((f) => f.id);
    const out = new Map();
    for (const p of pages || []) {
      if (!p || !isDk(p.dk)) continue;
      const set = out.get(p.dk) || new Set();
      const d = p.data || {};
      ids.forEach((id) => { if (d['floormet-' + id] === '1') set.add(id); });
      out.set(p.dk, set);
    }
    return out;
  }

  /** 'met' when every floor was met that day, else 'miss' (no floors → null). */
  function dayStatus(byDay, floors, dk) {
    if (!floors || !floors.length) return null;
    const set = byDay.get(dk);
    return set && floors.every((f) => set.has(f.id)) ? 'met' : 'miss';
  }

  /**
   * { count, warned, broken, todayMet }
   *   count   — fully-met days in the live run (single misses don't add, don't end it)
   *   warned  — the last finished workday (yesterday; Saturday on a Monday) was a
   *             miss: "don't miss twice" today
   *   broken  — the run ended on two workday misses in a row and nothing is met since
   * A Sunday that is not met is skipped: neither a miss nor a break.
   */
  const isSunday = (dk) => new Date(dkMs(dk)).getDay() === 0;
  function floorStreak(pages, floors, todayDk) {
    const res = { count: 0, warned: false, broken: false, todayMet: false };
    if (!floors || !floors.length || !isDk(todayDk)) return res;
    const byDay = metByDay(pages, floors);
    const dks = [...byDay.keys()].sort();
    if (!dks.length) return res;
    const first = dks[0];
    if (dayStatus(byDay, floors, todayDk) === 'met') { res.count++; res.todayMet = true; }
    let run = 0, lastDone = true;   // lastDone: no finished workday looked at yet
    for (let dk = addDays(todayDk, -1); dk >= first; dk = addDays(dk, -1)) {
      if (dayStatus(byDay, floors, dk) === 'met') { res.count++; run = 0; lastDone = false; continue; }
      if (isSunday(dk)) continue;   // not required: not a miss
      if (lastDone) res.warned = true;
      lastDone = false;
      run++;
      if (run >= 2) { res.broken = res.count === 0; res.warned = res.warned && res.count > 0; break; }
    }
    return res;
  }

  /** The 7 finished days before today: [from, to] inclusive. */
  function weekWindow(todayDk) { return { from: addDays(todayDk, -7), to: addDays(todayDk, -1) }; }

  /**
   * The week's floors: hits per floor out of 7, misses, miss tax, full days.
   * A day with no page counts every floor as missed.
   */
  function weekFloors(pages, floors, todayDk, missTaxCents) {
    const tax = Number.isFinite(missTaxCents) ? missTaxCents : 500;
    const { from, to } = weekWindow(todayDk);
    const byDay = metByDay(pages, floors);
    const days = [];
    for (let dk = from; dk <= to; dk = addDays(dk, 1)) days.push(dk);
    const rows = (floors || []).map((f) => ({ id: f.id, label: f.label, hit: days.filter((dk) => (byDay.get(dk) || new Set()).has(f.id)).length, of: days.length }));
    const possible = rows.length * days.length;
    const hit = rows.reduce((s, r) => s + r.hit, 0);
    const misses = possible - hit;
    // Sunday is not a required day (floorStreak skips it), so a floor missed on Sunday is not taxed (audit 2026-11-14 #12).
    const taxedMisses = days.filter((dk) => !isSunday(dk)).reduce((n, dk) => n + (floors || []).filter((f) => !(byDay.get(dk) || new Set()).has(f.id)).length, 0);
    return {
      from, to, rows, hit, possible, misses, taxedMisses,
      pct: possible ? Math.round(hit / possible * 100) : null,
      fullDays: days.filter((dk) => dayStatus(byDay, floors, dk) === 'met').length,
      missTaxCents: taxedMisses * tax,
    };
  }

  /**
   * Sunday weigh-in rule (Jo's plan): the 7-day average must be down at
   * least 0.5 lb on the week before; otherwise cut 200 calories. Never
   * invents a calorie target — with none set it says to set one.
   */
  function weightRule(trend, calorieTarget) {
    const t = trend || {};
    if (t.change7 == null) return { verdict: 'no-data', text: 'Not enough weigh-ins yet — weigh in most days this week and the rule kicks in next Sunday.' };
    if (t.change7 <= -0.5) return { verdict: 'on-track', change: t.change7, text: 'Down ' + Math.abs(t.change7).toFixed(1) + ' lb on the week. Keep the plan.' };
    const cal = Number(calorieTarget);
    return {
      verdict: 'adjust', change: t.change7,
      newCalories: cal > 0 ? Math.round(cal - 200) : null,
      text: (t.change7 > 0 ? 'Up ' + t.change7.toFixed(1) : 'Down only ' + Math.abs(t.change7).toFixed(1)) + ' lb on the week (target: down 0.5). ' +
        (cal > 0 ? 'Cut 200 calories: ' + Math.round(cal) + ' → ' + Math.round(cal - 200) + '.' : 'Set a daily calorie target on the Food card, then cut 200 from it.'),
    };
  }

  /** Distance to the goal weight from the 7-day average (null when unknown). */
  function goalProgress(trend, startLbs, goalLbs) {
    const now = trend && (trend.avg7 != null ? trend.avg7 : trend.latest);
    if (!(now > 0) || !(goalLbs > 0)) return null;
    const start = startLbs > now ? startLbs : now;
    const span = start - goalLbs;
    return { now, goal: goalLbs, left: Math.max(0, Math.round((now - goalLbs) * 10) / 10), pct: span > 0 ? Math.max(0, Math.min(1, (start - now) / span)) : (now <= goalLbs ? 1 : 0) };
  }

  /** The plain-text scorecard (copy now; the Coach bot reads it in Build 3). */
  function scorecardText(r) {
    const lines = ['WEEKLY SCORECARD ' + r.from + ' → ' + r.to];
    if (r.floors) {
      lines.push('Floors: ' + r.floors.hit + '/' + r.floors.possible + (r.floors.pct != null ? ' (' + r.floors.pct + '%)' : '') + ' · full days ' + r.floors.fullDays + '/7');
      r.floors.rows.forEach((x) => lines.push('  ' + x.label + ': ' + x.hit + '/' + x.of));
      lines.push('Miss tax: $' + (r.floors.missTaxCents / 100).toFixed(0) + (r.taxMoved ? ' — moved to savings' : ' — NOT moved yet'));
    }
    if (r.streak) lines.push('Streak: ' + r.streak.count + (r.streak.warned ? ' (missed yesterday)' : ''));
    if (r.weight) lines.push('Weight: ' + r.weight.text);
    if (r.goal) lines.push('Goal: ' + r.goal.now + ' → ' + r.goal.goal + ' lb (' + r.goal.left + ' to go)');
    if (r.eodLines) r.eodLines.forEach((l) => lines.push(l));
    if (r.lastScary) lines.push('Last week\'s hard thing: "' + r.lastScary.text + '" — ' + (r.lastScary.done === true ? 'DONE' : r.lastScary.done === false ? 'NOT DONE' : 'not marked'));
    if (r.kept) lines.push('Kept: ' + r.kept);
    if (r.bailed) lines.push('Bailed: ' + r.bailed);
    if (r.scary) lines.push('This week\'s hard thing: "' + r.scary + '"' + (r.scaryDue ? ' by ' + r.scaryDue : ''));
    return lines.join('\n');
  }

  /** Is today the review day (Sunday), and was this week's review saved? */
  function reviewDue(todayDk, reviews) {
    const sunday = new Date(dkMs(todayDk)).getDay() === 0;
    const done = !!(reviews && reviews[todayDk]);
    return { sunday, done, due: sunday && !done };
  }
  /** The most recent saved review before today (for "last week's hard thing"). */
  function lastReview(reviews, todayDk) {
    const keys = Object.keys(reviews || {}).filter((k) => isDk(k) && k < todayDk).sort();
    return keys.length ? Object.assign({ dk: keys[keys.length - 1] }, reviews[keys[keys.length - 1]]) : null;
  }

  // ── past reviews (2026-11-29): every saved week was kept (60 of them) and only the newest was ever read ──────────────
  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const savedKeys = (reviews) => Object.keys(reviews || {}).filter((k) => isDk(k) && reviews[k] && typeof reviews[k] === 'object').sort();

  /**
   * The Sunday a saved review counts for: the nearest one, three days either side. A review caught up on Monday to Wednesday
   * is for the Sunday just gone; one done early, Thursday to Saturday, is for the Sunday coming.
   */
  function reviewSunday(dk) { const g = new Date(dkMs(dk)).getDay(); return addDays(dk, g <= 3 ? -g : 7 - g); }

  /**
   * The saved reviews, newest first, each with what became of the hard thing it set. The only place a hard thing is ever marked
   * is the NEXT saved review ("last week's hard thing: done / not done"), so:
   *   outcome  'done' | 'missed' | 'unmarked' (the next review left it blank) | 'open' (no later review yet) | null (none was set)
   *   markedOn the day that next review was saved, or null
   * Numbers that were not stored come back null; nothing is filled in.
   */
  function pastReviews(reviews) {
    const keys = savedKeys(reviews);
    return keys.map((dk, i) => {
      const w = reviews[dk], nextDk = keys[i + 1] || null, next = nextDk ? reviews[nextDk] : null;
      const scary = String(w.scary == null ? '' : w.scary).trim();
      const win = weekWindow(dk);
      return {
        dk, sunday: reviewSunday(dk), from: win.from, to: win.to,
        pct: finite(w.pct), hit: finite(w.hit), possible: finite(w.possible), fullDays: finite(w.fullDays),
        missTaxCents: finite(w.missTaxCents), taxMoved: w.taxMoved === true,
        weightChange: finite(w.weightChange), weightVerdict: typeof w.weightVerdict === 'string' ? w.weightVerdict : null, streak: finite(w.streak),
        kept: String(w.kept == null ? '' : w.kept).trim(), bailed: String(w.bailed == null ? '' : w.bailed).trim(),
        scary, scaryDue: isDk(w.scaryDue) ? w.scaryDue : null,
        outcome: !scary ? null : !next ? 'open' : next.lastDone === true ? 'done' : next.lastDone === false ? 'missed' : 'unmarked',
        markedOn: scary && next ? nextDk : null,
      };
    }).reverse();
  }

  /**
   * Hard-thing follow-through across the saved reviews.
   * -> { set, done, missed, unmarked, open, judged, rate }
   *   judged = done + missed; rate = done out of judged as a whole percent, null until at least one has been marked either way.
   * An unmarked or still-open hard thing is counted and shown, and is never treated as done or as missed.
   */
  function followThrough(reviews) {
    const out = { set: 0, done: 0, missed: 0, unmarked: 0, open: 0, judged: 0, rate: null };
    pastReviews(reviews).forEach((r) => { if (r.outcome) { out.set++; out[r.outcome]++; } });
    out.judged = out.done + out.missed;
    out.rate = out.judged ? Math.round(out.done / out.judged * 100) : null;
    return out;
  }

  /**
   * Reviews in a row. Each saved review counts for its nearest Sunday (reviewSunday); the run is the unbroken chain of Sundays
   * that have one, counted back from the newest Sunday that can still be on time. A Sunday's review is not late until its
   * Wednesday is over, so an unsaved current week does not break the run: it shows as `open`.
   * -> { count, open, total (reviews saved), last (day the newest was saved, or null) }
   */
  function reviewRun(reviews, todayDk) {
    const keys = savedKeys(reviews).filter((k) => !isDk(todayDk) || k <= todayDk);
    const res = { count: 0, open: false, total: keys.length, last: keys.length ? keys[keys.length - 1] : null };
    if (!isDk(todayDk)) return res;
    const have = new Set(keys.map(reviewSunday));
    let s = reviewSunday(todayDk);
    if (!have.has(s)) { res.open = true; s = addDays(s, -7); }
    while (have.has(s)) { res.count++; s = addDays(s, -7); }
    return res;
  }

  /**
   * The snapshot the tracker publishes for Jo's personal bots (Build 3):
   * userSettings.dsSnapshot. Only what the screen already shows — floors,
   * streak, week, weigh-in rule, goal, scorecard. `sig` is the change
   * signature (everything but the timestamp) so an unchanged day isn't
   * re-written on every paint.
   */
  function cleanTrain(t) {
    if (!t || typeof t !== 'object') return null;
    const cnt = (n, max) => typeof n === 'number' && Math.floor(n) === n && n >= 0 && n <= max;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t.dk)) || !cnt(t.week, 99)) return null;
    if (t.idle !== null && !cnt(t.idle, 365)) return null;
    if (t.level !== null && ['low', 'ok', 'good'].indexOf(t.level) === -1) return null;
    return { dk: t.dk, level: t.level, week: t.week, idle: t.idle };
  }
  function snapshotDoc(p, nowMs) {
    const x = p || {};
    const todaySet = x.byDayToday || new Set();
    const floors = (x.floors || []).map((f) => ({ label: String(f.label || '').slice(0, 60), met: todaySet.has(f.id) }));
    const body = {
      today: { dk: x.todayDk || null, floors, allMet: floors.length > 0 && floors.every((f) => f.met) },
      streak: x.streak ? { count: x.streak.count, warned: !!x.streak.warned, broken: !!x.streak.broken } : null,
      week: x.week ? { from: x.week.from, to: x.week.to, pct: x.week.pct, fullDays: x.week.fullDays, misses: x.week.misses, taxedMisses: x.week.taxedMisses, missTaxCents: x.week.missTaxCents,
        rows: x.week.rows.map((r) => ({ label: String(r.label || '').slice(0, 60), hit: r.hit, of: r.of })) } : null,
      weight: x.trend ? { latest: x.trend.latest, avg7: x.trend.avg7, change7: x.trend.change7, verdict: x.rule ? x.rule.verdict : null, text: x.rule ? x.rule.text : '' } : null,
      goal: x.goal ? { now: x.goal.now, goal: x.goal.goal, left: x.goal.left } : null,
      scorecard: String(x.scorecard || '').slice(0, 2500),
      // The Workout Coach's three-field cut for the NBD OS Coach (workout-coach-logic trainingSignal): today's
      // check-in level, finished workouts in 7 days, days since the last. Anything out of shape is dropped.
      train: cleanTrain(x.train),
      // Build 2: the Finance Board's view of the money plan (money-logic
      // boardView — totals, plan lines, payoff; nicknames only).
      money: x.money || null,
    };
    const sig = JSON.stringify(body);
    return Object.assign({ asOf: nowMs, sig }, body);
  }

  const api = { snapshotDoc, addDays, metByDay, dayStatus, floorStreak, weekWindow, weekFloors, weightRule, goalProgress, scorecardText, reviewDue, lastReview, reviewSunday, pastReviews, followThrough, reviewRun };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.NBDReview = api;
})();
