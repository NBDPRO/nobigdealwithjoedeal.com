/**
 * review-ui.js — the Sunday review (Jo's operating system, Build 1,
 * 2026-10-02). Rules: review-logic.js.
 *
 *   📋 card on the program dashboard: the floor streak ("don't miss twice"),
 *   the goal-weight bar, and — on Sundays until it's done — "Start your
 *   Sunday review".
 *
 *   The review sheet, top to bottom (about 10 minutes):
 *     1. Floors this week: each floor out of 7, full days, the $5 miss tax
 *        and a "moved it to savings" tick (Jo moves the money himself).
 *     2. Weigh-in rule: 7-day average vs last week; not down 0.5 lb → cut
 *        200 calories, one tap writes the new Food-card target.
 *     3. Last week's hard thing: done or not done, on the record.
 *     4. Promise audit: what I kept / where I bailed.
 *     5. This week's one hard thing, with a deadline.
 *     Save → the week is stored (nbd_ds_reviews, synced to
 *     userSettings.dsReviews) and the scorecard is ready to copy.
 *
 * Classic script after app.js (getFloors, pages, todayKey by name) and the
 * tracker-history + food-log logic. Delegated listeners; every value that
 * reaches innerHTML is escaped.
 */
(function () {
  'use strict';
  if (window.NBDReviewUI) return;
  /* global pages, getFloors */
  const R = () => window.NBDReview;
  const H = () => window.NBDTrackerHistory;
  const KEY = 'nbd_ds_reviews';
  const FOOD = 'nbd_ds_food';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  const allPages = () => (typeof pages !== 'undefined' && Array.isArray(pages) ? pages : []);
  const floors = () => { try { return typeof getFloors === 'function' ? getFloors() : []; } catch (_) { return []; } };
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : R().addDays(new Date().toISOString().slice(0, 10), 0));
  const MISS_TAX_CENTS = 500;

  function store() {
    const v = readJson(KEY, {});
    return { goal: v.goal && typeof v.goal === 'object' ? v.goal : {}, weeks: v.weeks && typeof v.weeks === 'object' ? v.weeks : {} };
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { toastErr('Could not save on this device'); return false; }
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY);
    return true;
  }
  function trend() { return H() ? H().weightTrend(H().weightSeries(allPages()), today()) : null; }
  // Next week's proposed targets (weekly-targets-logic.js). Computed once when the sheet opens and only ever applied by an Accept tap.
  const COACH = 'nbd_ds_coach';
  function actsFor(x) {
    const T = window.NBDWeeklyTargets;
    if (!T) return { items: [], notes: [] };
    const w = x.week;
    let cal = { days: 0, avg: null };
    try { if (window.NBDAdaptiveCalories && window.NBDFoodLog) cal = T.calorieWeek(window.NBDAdaptiveCalories.intakeSeries(allPages(), window.NBDFoodLog.totals), w.from, w.to); } catch (_) { /* no food data */ }
    return T.propose({
      workouts: T.countWorkouts(readJson('nbd_ds_workouts', []), w.from, w.to),
      workoutTarget: (readJson(COACH, {}) || {}).workoutsPerWeek,
      floorsPct: x.fl.length ? w.pct : null,
      calDays: cal.days, calAvg: cal.avg, calTarget: calTarget(), weightRule: x.weight,
    });
  }
  function actsHtml() {
    const a = _acts;
    if (!a || !(a.items.length || a.notes.length)) return '';
    const rows = a.items.map((it) => '<div class="rv-act"><div><b>' + esc(it.label) + ':</b> ' + (it.from == null ? 'not set' : esc(it.from)) + ' → <b>' + esc(it.to) + '</b><div class="wc-meta">' + esc(it.reason) + '</div></div>' +
      (_accepted[it.id] ? '<span class="rv-good">✓ Set</span>' : '<button type="button" class="btn btn-ghost rv-accept" data-rv-action="accept" data-id="' + esc(it.id) + '" aria-label="Accept ' + esc(it.label) + ': ' + esc(it.to) + '">Accept</button>') + '</div>').join('');
    return '<div class="wc-lbl">Next week&#39;s targets</div><div class="wc-hint">Proposals from this week&#39;s numbers. Nothing changes unless you tap Accept.</div>' + rows + a.notes.map((n) => '<div class="wc-meta">' + esc(n) + '</div>').join('');
  }
  // The week's day wrap-ups (eod-logic.js), or [] when the module or notes are absent.
  function eodSummary() { try { return window.NBDEod && window.NBDEodUI ? window.NBDEod.weekSummary(window.NBDEodUI.load(), today()) : null; } catch (_) { return null; } }
  function eodLines() { const s = eodSummary(); return s ? window.NBDEod.scorecardLines(s) : []; }
  // The week's training (week-training-logic.js): workouts, PRs, hard sets per muscle vs last week. Stored sessions only.
  function trainingWeek(w) {
    const T = window.NBDWeekTraining;
    if (!T || !window.NBDCoach) return null;
    try { return T.weekTraining(readJson('nbd_ds_workouts', []), w, { coach: window.NBDCoach, target: (readJson(COACH, {}) || {}).workoutsPerWeek }); } catch (_) { return null; }
  }
  function trainingLines(w) { const t = trainingWeek(w); return t ? window.NBDWeekTraining.scorecardLines(t) : []; }
  function trainingHtml(w) {
    const t = trainingWeek(w);
    if (!t) return '';
    if (!t.enough) return '<div class="wc-lbl">Training</div><div class="wc-meta">No finished workouts this week.</div>';
    const d = t.sets - t.prevSets;
    return '<div class="wc-lbl">Training</div><div class="wc-sum"><div><b>' + t.workouts + (t.target ? '/' + t.target : '') + '</b> workouts</div><div><b>' + t.sets + '</b> hard sets</div><div><b>' + (d > 0 ? '+' + d : d) + '</b> vs last week</div></div>' +
      t.prs.map((p) => '<div class="rv-row"><span>PR · ' + esc(p.name) + '</span><span>' + esc(p.text) + '</span></div>').join('') +
      t.muscles.map((m) => '<div class="rv-row"><span>' + esc(m.label) + '</span><b>' + m.now + ' <small>(' + (m.delta > 0 ? '+' + m.delta : m.delta) + ')</small></b></div>').join('');
  }
  function eodHtml() {
    const s = eodSummary();
    if (!s || !s.days) return '';
    return '<div class="wc-lbl">Day wrap-ups</div><div class="wc-meta">' + esc(s.days) + '/7 days' + (s.bodyAvg != null ? ' · body avg ' + esc(s.bodyAvg) + '/3' : '') + '</div>' +
      s.wins.map((w) => '<div class="rv-row"><span>' + esc(w.dk.slice(5)) + '</span><span>' + esc(w.text) + '</span></div>').join('');
  }
  function calTarget() { const f = readJson(FOOD, {}); return Number(f && f.targets && f.targets.calories) || null; }

  function snapshot() {
    const s = store();
    const t = trend();
    const fl = floors();
    return {
      s, t, fl,
      streak: R().floorStreak(allPages(), fl, today()),
      week: R().weekFloors(allPages(), fl, today(), MISS_TAX_CENTS),
      weight: R().weightRule(t, calTarget()),
      goal: R().goalProgress(t, Number(s.goal.start) || null, Number(s.goal.goal) || null),
      due: R().reviewDue(today(), s.weeks),
      last: R().lastReview(s.weeks, today()),
    };
  }

  // ── publish for the personal bots (Build 3) ───────────────────────────
  // What the screen shows, written to nbd_ds_snapshot → userSettings
  // .dsSnapshot, where Jo's personal Coach / Finance Board key reads it.
  // Unchanged → not re-written (the signature skips the timestamp).
  const SNAP = 'nbd_ds_snapshot';
  // The Workout Coach's cut for the NBD OS Coach; null when the coach is not loaded or anything throws.
  function trainSignal() {
    try {
      if (!window.NBDCoach || !window.NBDCoach.trainingSignal) return null;
      const dk = today();
      return window.NBDCoach.trainingSignal(readJson('nbd_ds_workouts', []), (readJson('nbd_ds_coach_ready', {}) || {})[dk], dk);
    } catch (_) { return null; }
  }
  function publish() {
    try {
      const x = snapshot();
      const saved = x.s.weeks[today()] || {};
      const card = R().scorecardText({
        from: x.week.from, to: x.week.to, floors: x.fl.length ? x.week : null, taxMoved: !!saved.taxMoved, streak: x.streak,
        weight: x.weight, goal: x.goal,
        lastScary: x.last && x.last.scary ? { text: x.last.scary, done: typeof saved.lastDone === 'boolean' ? saved.lastDone : null } : null,
        kept: saved.kept, bailed: saved.bailed, scary: saved.scary, scaryDue: saved.scaryDue, eodLines: eodLines().concat(trainingLines(x.week)),
      });
      const doc = R().snapshotDoc({ floors: x.fl, byDayToday: R().metByDay(allPages(), x.fl).get(today()), todayDk: today(),
        streak: x.streak, week: x.week, trend: x.t, rule: x.weight, goal: x.goal, scorecard: card, train: trainSignal(),
        money: window.NBDMoney ? window.NBDMoney.boardView(readJson('nbd_ds_money', {})) : null }, Date.now());
      const prev = readJson(SNAP, null);
      if (prev && prev.sig === doc.sig) return false;
      localStorage.setItem(SNAP, JSON.stringify(doc));
      if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(SNAP);
      return true;
    } catch (_) { return false; /* the tracker works without it */ }
  }

  // ── dashboard card ─────────────────────────────────────────────────────
  function cardHtml() {
    if (!R()) return '';
    const x = snapshot();
    const st = x.streak;
    const streakLine = !x.fl.length ? 'Set your daily floors (⚙️ Customize) to start a floor streak.'
      : st.broken ? 'Two misses in a row ended the floor streak. Today is day one.'
      : st.warned ? '⚠️ Missed ' + (new Date(today() + 'T12:00:00').getDay() === 1 ? 'Saturday' : 'yesterday') + ' — don\'t miss twice. Today keeps the floor streak alive.'
      : st.todayMet ? 'All floors met today. 🔒'
      : new Date(today() + 'T12:00:00').getDay() === 0 ? 'Sunday is optional: it never breaks the streak.' : 'Floors still open today.';
    const goal = x.goal ? '<div class="rv-goal"><div class="rv-goal-bar"><i class="rv-goal-fill" data-pct="' + Math.round(x.goal.pct * 100) + '"></i></div>' +
      '<div class="wc-meta">' + esc(x.goal.now.toFixed(1)) + ' → ' + esc(x.goal.goal) + ' lb · ' + esc(x.goal.left) + ' to go</div></div>' : '';
    const cta = x.due.due ? '<button type="button" class="btn rv-start" data-rv-action="open">📋 Start your Sunday review</button>'
      : '<button type="button" class="btn btn-ghost rv-open" data-rv-action="open">' + (x.due.done ? '📋 This week\'s review (done)' : '📋 Weekly review') + '</button>';
    return '<div class="wc-card rv-card" id="rvCard"><div class="wc-card-h">🔥 Floor streak <span class="rv-count">' + esc(st.count) + '</span></div>' +
      '<div class="wc-meta' + (st.warned ? ' rv-warn' : '') + '">' + esc(streakLine) + '</div>' + goal + cta + pastLineHtml(x.s.weeks) + '</div>';
  }
  // Under the review button once a review is saved: the run, the hard-thing follow-through and the way into the list.
  function pastLineHtml(weeks) {
    const run = R().reviewRun(weeks, today());
    if (!run.total) return '';
    const ft = R().followThrough(weeks);
    const bits = [run.count + (run.count === 1 ? ' review' : ' reviews') + ' in a row' + (run.open && run.count ? ' (this week\'s is still open)' : '')];
    if (ft.judged) bits.push('hard things ' + ft.done + ' of ' + ft.judged + ' done (' + ft.rate + '%)');
    return '<button type="button" class="btn btn-ghost rv-open rv-past-btn" data-rv-action="past">🗂️ Past reviews (' + run.total + ')</button>' +
      '<div class="wc-meta rv-past-line">' + esc(bits.join(' · ')) + '</div>';
  }
  function paintGoalBars(root) {
    (root || document).querySelectorAll('.rv-goal-fill[data-pct]').forEach((el) => { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.pct) || 0)) + '%'; });
  }

  // ── the review sheet ───────────────────────────────────────────────────
  let _x = null;
  let _acts = null;
  let _accepted = {};
  function sheet() {
    let el = document.getElementById('rvOverlay');
    if (!el) { el = document.createElement('div'); el.id = 'rvOverlay'; el.className = 'wc-ov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Weekly review'); document.body.appendChild(el); }
    return el;
  }
  function open() {
    if (!R()) return;
    _x = snapshot();
    _acts = actsFor(_x); _accepted = {};
    const x = _x, w = x.week, saved = x.s.weeks[today()] || {};
    const rows = w.rows.map((r) => '<div class="rv-row"><span>' + esc(r.label) + '</span><b class="' + (r.hit >= 6 ? 'rv-good' : r.hit <= 3 ? 'rv-bad' : '') + '">' + r.hit + '/' + r.of + '</b></div>').join('');
    const wt = x.weight;
    const lastScary = x.last && x.last.scary ? '<div class="wc-lbl">Last week\'s hard thing</div><div class="rv-quote">"' + esc(x.last.scary) + '"' + (x.last.scaryDue ? ' <small>by ' + esc(x.last.scaryDue) + '</small>' : '') + '</div>' +
      '<div class="rv-yn"><label><input type="radio" name="rvLastDone" value="yes"' + (saved.lastDone === true ? ' checked' : '') + '> Done</label>' +
      '<label><input type="radio" name="rvLastDone" value="no"' + (saved.lastDone === false ? ' checked' : '') + '> Not done</label></div>' : '';
    const el = sheet();
    el.innerHTML = '<div class="wc-box"><div class="wc-top"><button class="wc-x" data-rv-action="close" aria-label="Close">✕</button>' +
      '<div class="wc-title">Weekly review</div><span></span></div>' +
      '<div class="wc-hint">' + esc(w.from) + ' → ' + esc(w.to) + '</div>' +
      '<div class="wc-lbl">1 · Floors</div>' +
      (w.rows.length ? '<div class="wc-sum"><div><b>' + (w.pct != null ? w.pct : 0) + '%</b> hit</div><div><b>' + w.fullDays + '/7</b> full days</div><div><b>' + x.streak.count + '</b> floor streak</div></div>' + rows +
        '<div class="rv-tax"><div><b>Miss tax: $' + (w.missTaxCents / 100).toFixed(0) + '</b> <small>(' + (w.taxedMisses != null ? w.taxedMisses : w.misses) + ' missed × $5' + (w.taxedMisses != null && w.taxedMisses < w.misses ? '; Sunday misses are free' : '') + ')</small></div>' +
        (w.missTaxCents ? '<label class="rv-check"><input type="checkbox" id="rvTaxMoved"' + (saved.taxMoved ? ' checked' : '') + '> I moved it to savings</label>' : '<div class="wc-meta">Nothing owed. Clean week.</div>') + '</div>'
        : '<div class="wc-meta">No daily floors set yet — set them under ⚙️ Customize.</div>') +
      eodHtml() +
      trainingHtml(w) +
      '<div class="wc-lbl">2 · Weigh-in</div><div class="wc-meta rv-wt rv-wt-' + esc(wt.verdict) + '">' + esc(wt.text) + '</div>' +
      '<div class="rv-goalset"><label>Start <input class="wc-in" id="rvGoalStart" inputmode="decimal" value="' + esc(x.s.goal.start || '') + '" placeholder="375"></label>' +
      '<label>Goal <input class="wc-in" id="rvGoalGoal" inputmode="decimal" value="' + esc(x.s.goal.goal || '') + '" placeholder="220"></label></div>' +
      '<div id="rvActs">' + actsHtml() + '</div>' +
      (lastScary ? '<div class="wc-lbl">3 · Accountability</div>' + lastScary : '') +
      '<div class="wc-lbl">' + (lastScary ? '4' : '3') + ' · Promise audit</div>' +
      '<textarea class="wc-in rv-ta" id="rvKept" rows="2" maxlength="600" placeholder="What I said I\'d do — and did">' + esc(saved.kept || '') + '</textarea>' +
      '<textarea class="wc-in rv-ta" id="rvBailed" rows="2" maxlength="600" placeholder="Where I bailed (honest, no excuses)">' + esc(saved.bailed || '') + '</textarea>' +
      '<div class="wc-lbl">' + (lastScary ? '5' : '4') + ' · One hard thing this week</div>' +
      '<input class="wc-in" id="rvScary" maxlength="200" placeholder="The thing you\'ve been avoiding" value="' + esc(saved.scary || '') + '">' +
      '<label class="rv-due">Deadline <input class="wc-in" type="date" id="rvScaryDue" value="' + esc(saved.scaryDue || R().addDays(today(), 6)) + '"></label>' +
      '<div class="wc-foot"><button class="btn wc-finish" data-rv-action="save">Save review</button>' +
      '<button class="btn btn-ghost" data-rv-action="copy">Copy scorecard</button>' +
      (Object.keys(x.s.weeks).length ? '<button type="button" class="btn btn-ghost" data-rv-action="past">Past reviews</button>' : '') + '</div></div>';
    el.classList.add('open'); document.body.classList.add('wc-lock');
    if (window.NBDNav) window.NBDNav.opened('review', close);
  }
  function close() { if (window.NBDNav) window.NBDNav.closed('review'); const el = document.getElementById('rvOverlay'); if (el) el.classList.remove('open'); document.body.classList.remove('wc-lock'); }

  const val = (id) => { const el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
  function collect() {
    const x = _x || snapshot();
    const radio = document.querySelector('input[name="rvLastDone"]:checked');
    const taxEl = document.getElementById('rvTaxMoved');
    return {
      pct: x.week.pct, hit: x.week.hit, possible: x.week.possible, fullDays: x.week.fullDays,
      missTaxCents: x.week.missTaxCents, taxMoved: !!(taxEl && taxEl.checked),
      weightChange: x.weight.change != null ? x.weight.change : null, weightVerdict: x.weight.verdict,
      streak: x.streak.count,
      lastDone: radio ? radio.value === 'yes' : null,
      kept: val('rvKept').slice(0, 600), bailed: val('rvBailed').slice(0, 600),
      scary: val('rvScary').slice(0, 200), scaryDue: /^\d{4}-\d{2}-\d{2}$/.test(val('rvScaryDue')) ? val('rvScaryDue') : null,
      at: Date.now(),
    };
  }
  function scorecard() {
    const x = _x || snapshot();
    const c = collect();
    return R().scorecardText({
      from: x.week.from, to: x.week.to, floors: x.fl.length ? x.week : null, taxMoved: c.taxMoved, streak: x.streak,
      weight: x.weight, goal: x.goal, lastScary: x.last && x.last.scary ? { text: x.last.scary, done: c.lastDone } : null,
      kept: c.kept, bailed: c.bailed, scary: c.scary, scaryDue: c.scaryDue, eodLines: eodLines().concat(trainingLines(x.week)),
    });
  }
  function doSave() {
    const s = store();
    const start = parseFloat(val('rvGoalStart')), goal = parseFloat(val('rvGoalGoal'));
    if (start >= 60 && start <= 700) s.goal.start = Math.round(start * 10) / 10;
    if (goal >= 60 && goal <= 700) s.goal.goal = Math.round(goal * 10) / 10;
    s.weeks[today()] = collect();
    // Keep a year of reviews; the doc stays small.
    Object.keys(s.weeks).sort().slice(0, Math.max(0, Object.keys(s.weeks).length - 60)).forEach((k) => { delete s.weeks[k]; });
    if (!save(s)) return;
    close();
    toast('Review saved. ' + (s.weeks[today()].scary ? 'Hard thing locked in.' : ''));
    refresh();
  }
  // The old one-tap calorie-cut button (doCut) is gone (audit 2026-11-14 #12): it cut 200 with none of the weekly-targets
  // guards and reopened the review on the new target, so each tap offered another -200. doAccept('calories') is the path.
  function doAccept(id) {
    const it = _acts && _acts.items.find((i) => i.id === id);
    const T = window.NBDWeeklyTargets;
    if (!it || !T || _accepted[id]) return;
    const key = id === 'workouts' ? COACH : id === 'calories' ? FOOD : null;
    if (!key) return;
    const cur = readJson(key, {}) || {};
    const next = id === 'workouts' ? T.applyWorkouts(cur, it.to) : T.applyCalories(cur, it.to);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch (_) { toastErr('Could not save on this device'); return; }
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(key);
    _accepted[id] = true;
    const box = document.getElementById('rvActs');
    if (box) box.innerHTML = actsHtml();
    toast(it.label + ' set to ' + it.to);
  }
  async function doCopy() {
    const text = scorecard();
    try { await navigator.clipboard.writeText(text); toast('Scorecard copied'); }
    catch (_) { window.nbdPrompt('Copy your scorecard:', text); }
  }

  // ── past reviews (2026-11-29) ───────────────────────────────────────────
  // Every saved week, newest first, with two numbers on top: how often the week's hard thing got done, and how many reviews
  // in a row. A read of what is already stored (review-logic pastReviews / followThrough / reviewRun); nothing is written here.
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const md = (dk) => { const p = String(dk || '').split('-').map(Number); return p.length === 3 && MON[p[1] - 1] ? MON[p[1] - 1] + ' ' + p[2] : String(dk || ''); };
  const dmd = (dk) => { const p = String(dk || '').split('-').map(Number); return p.length === 3 && MON[p[1] - 1] ? DOW[new Date(p[0], p[1] - 1, p[2], 12).getDay()] + ', ' + md(dk) : String(dk || ''); };
  const OUTCOME = {
    done: { cls: 'rv-pw-done', tag: '✓ Hard thing done', text: 'Done' },
    missed: { cls: 'rv-pw-missed', tag: '✗ Hard thing not done', text: 'Not done' },
    unmarked: { cls: 'rv-pw-unmarked', tag: 'Hard thing not marked', text: 'Not marked in the next review' },
    open: { cls: 'rv-pw-open', tag: 'Hard thing open', text: 'Still open: it gets marked in the next review' },
  };
  function pastWeekHtml(r, first) {
    const o = r.outcome ? OUTCOME[r.outcome] : null;
    const row = (l, v) => '<div class="rv-row"><span>' + l + '</span><b>' + v + '</b></div>';
    const meta = [r.pct != null ? 'Floors ' + r.pct + '%' : '', r.fullDays != null ? r.fullDays + '/7 full days' : ''].filter(Boolean).join(' · ');
    const wt = r.weightChange == null ? '' : r.weightChange === 0 ? 'No change' : (r.weightChange < 0 ? 'Down ' : 'Up ') + Math.abs(r.weightChange).toFixed(1) + ' lb';
    const tax = r.missTaxCents == null ? '' : r.missTaxCents === 0 ? 'Nothing owed' : '$' + (r.missTaxCents / 100).toFixed(0) + (r.taxMoved ? ' · moved to savings' : ' · not moved');
    return '<details class="rv-pw" data-rv-week="' + esc(r.dk) + '"' + (first ? ' open' : '') + '><summary class="rv-pw-sum"><span class="rv-pw-date">' + esc(dmd(r.dk)) + '</span>' +
      '<span class="rv-pw-meta">' + esc(meta || 'No floor numbers saved') + '</span>' +
      '<span class="rv-pw-tag ' + (o ? o.cls : 'rv-pw-unmarked') + '">' + esc(o ? o.tag : 'No hard thing set') + '</span></summary>' +
      '<div class="rv-pw-body">' + row('Week reviewed', esc(md(r.from)) + ' → ' + esc(md(r.to))) +
      (r.pct != null ? row('Floors', esc(r.pct) + '%' + (r.hit != null && r.possible != null ? ' <small>(' + esc(r.hit) + '/' + esc(r.possible) + ')</small>' : '')) : '') +
      (r.fullDays != null ? row('Full days', esc(r.fullDays) + '/7') : '') +
      (r.streak != null ? row('Floor streak', esc(r.streak)) : '') +
      (tax ? row('Miss tax', esc(tax)) : '') + (wt ? row('Weight on the week', esc(wt)) : '') +
      (r.scary ? '<div class="wc-lbl">Hard thing</div><div class="rv-quote">"' + esc(r.scary) + '"' + (r.scaryDue ? ' <small>by ' + esc(md(r.scaryDue)) + '</small>' : '') + '</div>' +
        '<div class="rv-pw-out ' + o.cls + '">' + esc(o.text) + (r.markedOn && (r.outcome === 'done' || r.outcome === 'missed') ? ' <small>(marked ' + esc(md(r.markedOn)) + ')</small>' : '') + '</div>' : '') +
      (r.kept ? '<div class="wc-lbl">Kept</div><div class="rv-pw-text">' + esc(r.kept) + '</div>' : '') +
      (r.bailed ? '<div class="wc-lbl">Bailed</div><div class="rv-pw-text">' + esc(r.bailed) + '</div>' : '') + '</div></details>';
  }
  function pastHtml() {
    const weeks = store().weeks;
    const list = R().pastReviews(weeks), ft = R().followThrough(weeks), run = R().reviewRun(weeks, today());
    const top = '<div class="wc-top"><button type="button" class="wc-x" data-rv-action="past-close" aria-label="Close">✕</button>' +
      '<div class="wc-title">Past reviews <small>' + list.length + ' saved</small></div><span></span></div>';
    if (!list.length) return '<div class="wc-box">' + top + '<div class="rv-past-note">No reviews saved yet. Save your first Sunday review and it is listed here.</div></div>';
    const parts = [ft.done + ' done', ft.missed + ' not done'].concat(ft.unmarked ? [ft.unmarked + ' not marked'] : []).concat(ft.open ? [ft.open + ' still open'] : []);
    return '<div class="wc-box">' + top +
      '<div class="wc-sum rv-past-sum"><div><b>' + (ft.rate != null ? ft.rate + '%' : '–') + '</b>hard things done<small>' + (ft.judged ? ft.done + ' of ' + ft.judged + ' marked' : 'none marked yet') + '</small></div>' +
      '<div><b>' + run.count + '</b>' + (run.count === 1 ? 'review' : 'reviews') + ' in a row<small>' + (run.open ? 'this week\'s is still open' : 'this week\'s is done') + '</small></div></div>' +
      '<div class="rv-past-note">' + (ft.set ? 'Hard things set: ' + ft.set + ' (' + esc(parts.join(', ')) + '). ' : 'No hard thing has been set yet. ') +
      'A hard thing is marked done or not done in the following review. A review counts for its nearest Sunday, so one caught up by Wednesday keeps the run.</div>' +
      list.map((r, i) => pastWeekHtml(r, i === 0)).join('') +
      '<div class="wc-foot"><button type="button" class="btn wc-finish" data-rv-action="past-close">Close</button></div></div>';
  }
  // A .wc-ov sheet like the review itself, so a11y-ui.js treats it the same way: it moves focus in, keeps Tab inside, makes the
  // page behind it inert and hands focus back to the button that opened it. Nothing here moves focus (that would race it).
  // weekDk (optional): unfold that saved week and bring it on screen (a search hit on a review lands on its week).
  function openPast(weekDk) {
    if (!R()) return;
    let el = document.getElementById('rvPastOverlay');
    if (!el) { el = document.createElement('div'); el.id = 'rvPastOverlay'; el.className = 'wc-ov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Past reviews'); }
    // Always moved to the end of the body: the weekly review is a .wc-ov with the same z-index (later in the page wins), so a
    // review sheet created after this one would otherwise paint over the list while the dialog layer made the review inert.
    if (el.parentNode !== document.body || document.body.lastElementChild !== el) document.body.appendChild(el);
    el.innerHTML = pastHtml();
    el.classList.add('open'); document.body.classList.add('wc-lock');
    el.scrollTop = 0;
    if (typeof weekDk === 'string' && weekDk) {
      const fold = [...el.querySelectorAll('details[data-rv-week]')].find((d) => d.getAttribute('data-rv-week') === weekDk);
      if (fold) { fold.setAttribute('open', ''); if (typeof fold.scrollIntoView === 'function') fold.scrollIntoView({ block: 'start' }); }
    }
    if (window.NBDNav) window.NBDNav.opened('reviews', closePast);
  }
  function closePast() {
    const el = document.getElementById('rvPastOverlay');
    if (!el || !el.classList.contains('open')) return;
    if (window.NBDNav) window.NBDNav.closed('reviews');
    el.classList.remove('open');
    if (!document.querySelector('#rvOverlay.open')) document.body.classList.remove('wc-lock');   // the review sheet may still be open underneath
  }

  // ── hooks ──────────────────────────────────────────────────────────────
  function mountDash() {
    const main = document.getElementById('main');
    if (!main || document.getElementById('fit-pb') || document.getElementById('rvCard')) return;
    const box = document.createElement('div');
    box.className = 'rv-dash';
    box.innerHTML = cardHtml();
    main.insertBefore(box, main.firstChild);
    paintGoalBars(box);
    publish();
  }
  function hook() {
    const origDash = window.renderDash;
    if (typeof origDash === 'function' && !origDash.__review) {
      const wrapped = function () { const r = origDash.apply(this, arguments); try { mountDash(); } catch (_) {} return r; };
      Object.keys(origDash).forEach((k) => { wrapped[k] = origDash[k]; });
      wrapped.__review = true;
      window.renderDash = wrapped;
    }
  }
  // The Dashboard card registry's mount (dash-registry.js, order 50): the same box mountDash() inserts, returned instead.
  function dashCard() {
    const box = document.createElement('div');
    box.className = 'rv-dash';
    box.innerHTML = cardHtml();
    paintGoalBars(box);
    publish();
    return box;
  }
  function refresh() {
    if (window.NBDDash && window.NBDDash.refresh('review')) return;
    const old = document.querySelector('.rv-dash');
    if (old) old.remove();
    try { mountDash(); } catch (_) {}
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-rv-action]');
    if (!t) { if (ev.target && ev.target.id === 'rvOverlay') close(); else if (ev.target && ev.target.id === 'rvPastOverlay') closePast(); return; }
    const a = t.dataset.rvAction;
    if (a === 'open') open();
    else if (a === 'close') close();
    else if (a === 'save') doSave();
    else if (a === 'accept') doAccept(t.dataset.id);
    else if (a === 'copy') doCopy();
    else if (a === 'past') openPast();
    else if (a === 'past-close') closePast();
  });
  // Escape closes the top sheet only: the past-reviews list first, then the review under it.
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (document.querySelector('#rvPastOverlay.open')) closePast();
    else if (document.querySelector('#rvOverlay.open')) close();
  });

  function boot() {
    if (!R()) return;
    // With the registry the card is one register() line; the renderDash wrap below is only for a page where dash-registry.js did not load.
    if (window.NBDDash) { window.NBDDash.register('review', 50, dashCard, { label: 'Weekly review' }); return; }
    hook();
    try { if (typeof window.renderDash === 'function' && document.getElementById('main') && !document.getElementById('fit-pb')) mountDash(); } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  // weeks(): the saved reviews as stored, for read-only callers (the search sheet).
  window.NBDReviewUI = { cardHtml, open, close, scorecard, refresh, publish, pastHtml, openPast, closePast, weeks: () => store().weeks };
})();
