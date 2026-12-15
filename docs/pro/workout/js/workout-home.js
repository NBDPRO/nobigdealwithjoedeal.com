/**
 * workout-home.js - the cards under the coach card on the Workout app's home page (/pro/workout). The numbers are workout-home-logic.js;
 * this draws them into #waHome and keeps them current.
 *
 *   Today's plan    the lifts Start will open (NBDCoachUI.preview: the same seed Start uses), target weights, how rested each muscle is
 *   PR watch        today's lifts where a rep or two over the target is a new best; then the PRs of the last 30 days
 *   Last workout    sets, pounds, minutes and PRs of the last lifting workout
 *   This week       hard sets so far against his own usual week, and sets per muscle against the 10-20 band
 *   Strength total  the best estimated 1RMs of his five most-done lifts, added up, and what moved in 7 days
 *   Month           this month so far next to last month
 *   Milestones      lifetime workouts and pounds, and the next mark
 *
 * "Edit home" lets him move a card up or down or hide it; the layout is kept on this phone (localStorage nbd_wa_home_layout).
 * Redraws when the coach card is redrawn (a workout finished, a workout synced in, settings changed), when another tab writes,
 * and when the app comes back to the front (a new day). Buttons that open the coach carry data-coach-action: the coach's own
 * document listener handles them. CSP: external classic script, delegated listeners, every logged value escaped.
 */
(function () {
  'use strict';
  if (window.NBDWorkoutHomeUI) return;
  const KEY = 'nbd_wa_home_layout';
  const SESS = 'nbd_ds_workouts';
  const LIVE = 'nbd_ds_coach_live';
  const $ = (id) => document.getElementById(id);
  const H = () => window.NBDWorkoutHome;
  const C = () => window.NBDCoach;
  const UI = () => window.NBDCoachUI;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n0 = (v) => Math.round(Number(v) || 0).toLocaleString('en-US');
  const lbs = (v) => { const n = Number(v) || 0; return n >= 1000000 ? (Math.round(n / 100000) / 10) + 'M' : n0(n); };
  const fw = (w) => String(Math.round((Number(w) || 0) * 10) / 10);
  let editing = false;

  function readJson(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } }
  function layout() { return H().normLayout(readJson(KEY, null)); }
  function saveLayout(l) { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch (_) { /* not kept: the page still shows it this time */ } }
  function today() { return typeof window.todayKey === 'function' ? window.todayKey() : new Date().toISOString().slice(0, 10); }
  function dayName(ymd) {
    const at = (k) => { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, m - 1, d); };
    const t = at(ymd), diff = Math.round((at(today()) - t) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    return t.toLocaleDateString('en-US', diff < 7 ? { weekday: 'long' } : { weekday: 'short', month: 'short', day: 'numeric' });
  }
  const splitLabel = (s) => (s.label || (C().SPLITS[s.split] || {}).label || 'Workout');

  // ── the cards ───────────────────────────────────────────────────────────
  function planCard(ctx) {
    if (ctx.live) return '<p class="wa-hc-lead">A workout is in progress.</p><button type="button" class="wa-hc-go" data-coach-action="open">Resume workout</button>';
    const p = ctx.plan;
    if (!p) return '<p class="wa-hc-lead">Start your first workout and the coach plans each one from what you log.</p><button type="button" class="wa-hc-go" data-coach-action="start">Start a workout</button>';
    const lifts = p.lifts.map((l) => `<li><span class="wa-pl-n">${esc(l.name)}</span><span class="wa-pl-t">${esc(l.sets)} × ${l.reps ? esc(l.reps) : '—'}${l.weight ? ' @ ' + esc(fw(l.weight)) + ' lb' : ''}</span></li>`).join('');
    const rest = p.rest.length ? `<div class="wa-rest" role="list" aria-label="How rested today's muscles are (an estimate from your log)">${p.rest.map((r) =>
      `<span class="wa-rest-chip ${esc(r.state)}" role="listitem"><b>${esc(r.label)}</b> ${esc(r.text)}</span>`).join('')}</div>
      <p class="wa-hc-note">An estimate from the dates in your log.</p>` : '';
    return `<p class="wa-hc-lead"><b>${esc(p.label)}</b> · ${esc(p.lifts.length)} lift${p.lifts.length === 1 ? '' : 's'}</p><ol class="wa-pl">${lifts}</ol>${rest}
      <button type="button" class="wa-hc-go" data-coach-action="start">Start ${esc(p.label)}</button>`;
  }
  function prsCard(ctx) {
    const watch = ctx.watch.map((w) => `<li><b>${esc(w.name)}</b>: ${esc(fw(w.weight))} lb × ${esc(w.reps)} beats your best${w.extra ? ` (${esc(w.extra)} more rep${w.extra === 1 ? '' : 's'} than the plan)` : ' (the plan already does)'}</li>`).join('');
    const recent = ctx.recent.map((r) => `<li>${esc(r.name)}: est. 1RM ${esc(Math.round(r.e1rm))} lb <small>(was ${esc(Math.round(r.prev))}) · ${esc(dayName(r.date))}</small></li>`).join('');
    if (!watch && !recent) return '<p class="wa-hc-empty">No PR in reach today. Personal records show up here as you set them.</p>';
    return (watch ? `<p class="wa-hc-sub">In reach today</p><ul class="wa-list">${watch}</ul>` : '')
      + (recent ? `<p class="wa-hc-sub">Last 30 days</p><ul class="wa-list">${recent}</ul>` : '')
      + (ctx.hasProgress ? '<button type="button" class="wa-hc-link" data-coach-action="prog-open">All your bests</button>' : '');
  }
  function lastCard(ctx) {
    const l = ctx.last;
    if (!l) return '<p class="wa-hc-empty">Your last workout shows here once you finish one.</p>';
    const stats = [[l.sets, 'sets'], [lbs(l.lbs), 'lb lifted'], [l.minutes ? l.minutes : '—', 'minutes'], [l.prs.length, l.prs.length === 1 ? 'PR' : 'PRs']];
    return `<p class="wa-hc-lead"><b>${esc(splitLabel(l))}</b> · ${esc(dayName(l.date))}</p>
      <div class="wa-stats">${stats.map((s) => `<div><b>${esc(s[0])}</b><small>${esc(s[1])}</small></div>`).join('')}</div>
      ${l.prs.length ? `<p class="wa-hc-note">PRs: ${esc(l.prs.join(', '))}</p>` : ''}
      <button type="button" class="wa-hc-link" data-coach-action="hist-open">Workout history</button>`;
  }
  function weekCard(ctx) {
    const w = ctx.week;
    if (!w.workouts && !w.range) return '<p class="wa-hc-empty">No workouts yet this week. Once a few weeks are logged, this compares each week with your usual one.</p>';
    let bar = '', words = '';
    if (w.range) {
      const top = Math.max(w.range.hi * 1.25, w.sets, 1);
      const pct = (v) => Math.round(Math.min(100, (v / top) * 100));
      bar = `<div class="wa-wbar" role="img" aria-label="${esc(w.sets)} hard sets this week; your usual week is ${esc(w.range.lo)} to ${esc(w.range.hi)}">
        <span class="wa-wbar-band" data-l="${pct(w.range.lo)}" data-r="${pct(w.range.hi)}"></span><span class="wa-wbar-fill ${esc(w.status)}" data-w="${pct(w.sets)}"></span></div>`;
      const usual = w.range.lo === w.range.hi ? 'about ' + w.range.lo : w.range.lo + '–' + w.range.hi;
      words = w.status === 'in' ? `Within your usual week (${esc(usual)} hard sets).` : w.status === 'above' ? `Above your usual week (${esc(usual)} hard sets).`
        : `Your usual week is ${esc(usual)} hard sets${w.daysLeft > 0 ? `; ${esc(w.daysLeft)} day${w.daysLeft === 1 ? '' : 's'} left` : ''}.`;
    } else words = 'A few more weeks of workouts and this shows your usual week.';
    return `<p class="wa-hc-lead"><b>${esc(w.sets)}</b> hard sets · ${esc(w.workouts)} workout${w.workouts === 1 ? '' : 's'} · ${esc(lbs(w.lbs))} lb</p>${bar}<p class="wa-hc-note">${words}</p>
      <p class="wa-hc-note">Sets per muscle: the body map on the coach card.</p>`;
  }
  function strengthCard(ctx) {
    const s = ctx.strength;
    if (!s) return '<p class="wa-hc-empty">Do a lift twice and it joins your strength total: the best estimated one-rep maxes of your five most-done lifts, added up.</p>';
    const ch = s.change > 0 ? `<span class="wa-up">+${esc(n0(s.change))} lb this week</span>` : '<span class="wa-flat">Same as a week ago</span>';
    return `<p class="wa-big"><b>${esc(n0(s.total))}</b> lb ${ch}</p>
      <ul class="wa-list wa-lifts">${s.lifts.map((l) => `<li><span>${esc(l.name)}</span><b>${esc(n0(l.e1rm))}</b>${l.change > 0 ? `<small class="wa-up">+${esc(n0(l.change))}</small>` : ''}</li>`).join('')}</ul>
      <p class="wa-hc-note">Estimated one-rep maxes of your five most-done lifts, added up.</p>
      ${ctx.hasProgress ? '<button type="button" class="wa-hc-link" data-coach-action="prog-open">Strength curves</button>' : ''}`;
  }
  function monthCard(ctx) {
    const m = ctx.month;
    if (!m.now.workouts && !m.last.workouts) return '<p class="wa-hc-empty">Your month shows here once you log a workout.</p>';
    const row = (lbl, a, b) => `<tr><th scope="row">${esc(lbl)}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`;
    return `<table class="wa-month"><thead><tr><th scope="col"><span class="wa-sr">Measure</span></th><th scope="col">${esc(m.now.name.split(' ')[0])} so far</th><th scope="col">${esc(m.last.name.split(' ')[0])}</th></tr></thead><tbody>
      ${row('Workouts', m.now.workouts, m.last.workouts)}${row('Hard sets', m.now.sets, m.last.sets)}${row('Pounds lifted', lbs(m.now.lbs), lbs(m.last.lbs))}${row('PRs', m.now.prs, m.last.prs)}</tbody></table>`;
  }
  function marksCard(ctx) {
    const k = ctx.marks;
    if (!k.workouts) return '<p class="wa-hc-empty">Milestones start with your first workout.</p>';
    const word = (m) => (m.kind === 'lbs' ? lbs(m.value) + ' lb lifted' : n0(m.value) + ' workout' + (m.value === 1 ? '' : 's'));
    const next = k.next ? `<p class="wa-hc-sub">Next: ${esc(word(k.next))}</p><div class="wa-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${esc(k.next.pct)}" aria-label="${esc(word(k.next))}"><span data-w="${esc(k.next.pct)}"></span></div>
      <p class="wa-hc-note">${k.next.kind === 'lbs' ? esc(lbs(k.next.value - k.next.have)) + ' lb to go' : esc(k.next.value - k.next.have) + ' workout' + (k.next.value - k.next.have === 1 ? '' : 's') + ' to go'}</p>` : '';
    return `<div class="wa-stats wa-stats-2"><div><b>${esc(n0(k.workouts))}</b><small>workouts</small></div><div><b>${esc(lbs(k.lbs))}</b><small>lb lifted, all time</small></div></div>
      ${k.passed.length ? `<div class="wa-badges">${k.passed.map((m) => `<span class="wa-badge">🏅 ${esc(word(m))}</span>`).join('')}</div>` : ''}${next}`;
  }
  const DRAW = { plan: planCard, prs: prsCard, last: lastCard, week: weekCard, strength: strengthCard, month: monthCard, marks: marksCard };

  // ── drawing ─────────────────────────────────────────────────────────────
  function context() {
    const sessions = readJson(SESS, []) || [];
    const t = today(), c = C(), h = H();
    const live = !!readJson(LIVE, null);
    let preview = null;
    if (!live && UI() && typeof UI().preview === 'function') { try { preview = UI().preview(); } catch (_) { preview = null; } }
    return {
      live, plan: h.plan(preview, sessions, t, c), watch: h.prWatch(preview, sessions, c), recent: h.recentPRs(sessions, t, c, 30),
      last: h.lastSession(sessions, c), week: h.week(sessions, t, c), strength: h.strength(sessions, t, c), month: h.month(sessions, t, c),
      marks: h.marks(sessions), hasProgress: !!window.NBDCoachProgress,
    };
  }
  // The CSP allows no style attribute, so bar widths ride on data-* and are set here through the CSSOM (allowed).
  function sizeBars(root) {
    root.querySelectorAll('[data-w]').forEach((e) => { e.style.width = e.dataset.w + '%'; });
    root.querySelectorAll('[data-l]').forEach((e) => { e.style.left = e.dataset.l + '%'; e.style.width = Math.max(1, e.dataset.r - e.dataset.l) + '%'; });
  }
  function render() {
    const root = $('waHome');
    if (!root || !H() || !C()) return;
    let ctx;
    try { ctx = context(); } catch (_) { root.textContent = ''; return; }
    const l = layout();
    const titleOf = (id) => (H().CARDS.find((c) => c.id === id) || {}).title || id;
    const shown = l.order.filter((id) => !l.hidden.includes(id));
    const cards = shown.map((id, i) => {
      let body = '';
      try { body = DRAW[id](ctx); } catch (_) { body = '<p class="wa-hc-empty">This card could not be drawn.</p>'; }
      const tools = editing ? `<div class="wa-hc-tools">
        <button type="button" data-wh-action="up" data-id="${id}" aria-label="Move ${esc(titleOf(id))} up"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" data-wh-action="down" data-id="${id}" aria-label="Move ${esc(titleOf(id))} down"${i === shown.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" data-wh-action="hide" data-id="${id}">Hide</button></div>` : '';
      return `<section class="wa-hc wa-hc-${id}${editing ? ' editing' : ''}" aria-labelledby="waH-${id}"><div class="wa-hc-h"><h2 id="waH-${id}">${esc(titleOf(id))}</h2>${tools}</div>${editing ? '' : body}</section>`;
    }).join('');
    const hidden = editing && l.hidden.length ? `<div class="wa-hidden"><p class="wa-hc-sub">Hidden cards</p>${l.hidden.map((id) =>
      `<button type="button" data-wh-action="show" data-id="${id}">+ ${esc(titleOf(id))}</button>`).join('')}</div>` : '';
    const fe = document.activeElement;
    const had = fe && root.contains(fe) && fe.dataset && fe.dataset.whAction ? { a: fe.dataset.whAction, id: fe.dataset.id || '' } : null;
    root.innerHTML = `${cards}${hidden}<button type="button" class="wa-edit" data-wh-action="edit" aria-pressed="${editing}">${editing ? 'Done' : 'Edit home'}</button>`;
    sizeBars(root);
    // The plan card has its own Start: the coach card's Start would be the same button twice, so it steps back while the plan shows.
    document.body.classList.toggle('wa-has-plan', !editing && !!ctx.plan && !ctx.live && shown.includes('plan'));
    // A move redraws the page: keep the keyboard on the same button (or the card's other arrow when this one is now disabled).
    if (had && /^[a-z]+$/.test(had.a) && /^[a-z]*$/.test(had.id)) {
      const sel = had.id ? `[data-id="${had.id}"]` : '';
      const b = root.querySelector(`[data-wh-action="${had.a}"]${sel}:not([disabled])`) || (had.id && root.querySelector(`${sel}:not([disabled])`)) || root.querySelector('[data-wh-action="edit"]');
      if (b) b.focus();
    }
  }
  let queued = false;
  function soon() { if (queued) return; queued = true; setTimeout(() => { queued = false; render(); }, 30); }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-wh-action]');
    if (!t || !H()) return;
    const a = t.dataset.whAction, id = t.dataset.id;
    if (a === 'edit') { editing = !editing; render(); return; }
    if (a === 'up' || a === 'down') saveLayout(H().move(layout(), id, a === 'up' ? -1 : 1));
    else if (a === 'hide' || a === 'show') saveLayout(H().toggle(layout(), id));
    else return;
    render();
  });
  // The coach replaces #wcCard whenever its numbers change (a finish, a sync, a settings change): redraw with it.
  const main = document.querySelector('.wa-main');
  if (main && typeof MutationObserver === 'function') new MutationObserver(soon).observe(main, { childList: true });
  window.addEventListener('storage', (ev) => { if (!ev || !ev.key || ev.key === SESS || ev.key === LIVE || ev.key === KEY) soon(); });
  window.addEventListener('nbd-ds-settings-restored', soon);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(); });

  window.NBDWorkoutHomeUI = { render };
  render();
})();
