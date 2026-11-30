/**
 * goals-ui.js - persistent goals on screen (audit 2026-11-29, expansion 4). Rules: goals-logic.js.
 *
 *   Day page  The Goals section's five fields (this month's Big 3, the 90-day vision, the long-term why) used to be that ONE
 *             page's own text. mountDay() swaps them for a read-only view of the goals store, so every day shows the same
 *             goals: the month's Big 3 (carried forward until the new month is set), the vision with its day count, the why,
 *             and an Edit button. The page's old values stay in the page, untouched: the five fields are no longer on the
 *             page, so app.js neither collects nor overwrites them. The Sunday Review box under them is still the page's own.
 *   Dash      mountDash(): the Goals card under the floor streak. From the 1st, until it is saved, it leads with the review
 *             of the month just finished.
 *   Sheets    "Goals" (any month's Big 3, the vision, the why) and "<Month> review" (what was set: hit / partly / missed;
 *             what happened; next month's Big 3).
 *
 * No hook in app.js. One MutationObserver on #main calls mount() after a day page or the Dashboard is drawn; nothing here
 * wraps or re-runs renderDash / renderPage. mountDash() and mountDay() are what a card registry would call instead.
 * Classic script, deferred. Delegated listeners; every value that reaches innerHTML goes through esc().
 */
(function () {
  'use strict';
  if (window.NBDGoalsUI) return;
  /* global pages, cur */
  const G = () => window.NBDGoals;
  const KEY = 'nbd_ds_goals';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  const allPages = () => { try { return Array.isArray(pages) ? pages : []; } catch (_) { return []; } };
  const curIdx = () => { try { return cur; } catch (_) { return -1; } };
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : '');
  const el = (id) => document.getElementById(id);
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayLabel(dk) { const [y, m, d] = String(dk).split('-').map(Number); const t = new Date(y, m - 1, d); return isNaN(t) ? String(dk) : DOW[t.getDay()] + ' ' + MON[t.getMonth()] + ' ' + d; }

  // ── the store ──────────────────────────────────────────────────────────
  function load() { return G().normalize(readJson(KEY, null)); }
  function write(store, quiet) {
    try { localStorage.setItem(KEY, JSON.stringify(store)); return true; }
    catch (_) { if (!quiet) toastErr('Could not save on this device'); return false; }
  }
  // A hand edit: stamp it (the newer copy wins across devices) and send it.
  function save(store) {
    if (!write(store)) return false;
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY);
    // the Focus plan line (focus-ui.js) draws the new goals at once instead of on the next page draw (2026-11-30)
    try { window.dispatchEvent(new CustomEvent('nbd-ds-goals')); } catch (_) { /* shown on the next draw */ }
    return true;
  }
  // Old page values → the store (never over a hand edit). The first copy made from pages is left unstamped, so on the first
  // sync a copy another device already holds wins over it; once the store has a stamp, a later change here is stamped too.
  function absorbPages() {
    try {
      if (!G()) return false;
      const r = G().absorb(readJson(KEY, null), allPages());
      if (!r.changed || !write(r.store, true)) return false;
      let stamped = false;
      try { stamped = !!localStorage.getItem(KEY + '_at'); } catch (_) { stamped = false; }
      if (stamped && typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY);
      return true;
    } catch (_) { return false; }
  }

  // ── shared pieces ──────────────────────────────────────────────────────
  function clockText(c) { return c ? (c.over ? 'the 90 days are up' : 'day ' + c.day + ' of ' + c.of) : ''; }
  function linesHtml(b) {
    return G().KEYS.map((k) => '<div class="gl-line"><span class="gtag">' + esc(G().LABEL[k]) + '</span><div class="gl-text' + (b.big3[k] ? '' : ' gl-none') + '">' + (b.big3[k] ? esc(b.big3[k]) : 'Not set') + '</div></div>').join('');
  }
  const nothingSet = (s, b) => b.empty && !s.vision.text && !s.why.text;

  // ── day page ───────────────────────────────────────────────────────────
  function dayHtml(s, ym) {
    const b = G().big3For(s, ym), c = G().visionClock(s, today());
    return '<div class="gl-top"><div><div class="rl">' + esc(G().monthLabel(ym, true)) + '&#39;s Big 3</div>' +
      (b.carriedFrom ? '<div class="gl-note">Carried from ' + esc(G().monthLabel(b.carriedFrom, true)) + '.</div>' : '') + '</div>' +
      '<button type="button" class="btn btn-ghost gl-edit" data-gl-action="edit" data-ym="' + esc(ym) + '">' + (nothingSet(s, b) ? 'Set your goals' : 'Edit goals') + '</button></div>' +
      linesHtml(b) +
      '<div class="rl gl-sub">90-Day Vision' + (c ? ' <span class="gl-clock' + (c.over ? ' over' : '') + '">' + esc(clockText(c)) + '</span>' : '') + '</div>' +
      '<div class="gl-text gl-long' + (s.vision.text ? '' : ' gl-none') + '">' + (s.vision.text ? esc(s.vision.text) : 'Not set') + '</div>' +
      '<div class="rl gl-sub">Long-Term Why</div>' +
      '<div class="gl-text gl-long' + (s.why.text ? '' : ' gl-none') + '">' + (s.why.text ? esc(s.why.text) : 'Not set') + '</div>';
  }
  function mountDay() {
    const box = el('goals-pb');
    if (!box || !G()) return;
    // app.js's five fields leave the page (the block each sits in is a direct child of #goals-pb); g-sun stays
    ['g-fin', 'g-phys', 'g-pers', 'g-vis', 'g-why'].forEach((k) => {
      let blk = box.querySelector('[data-k="' + k + '"]');
      while (blk && blk.parentNode !== box) blk = blk.parentNode;
      if (blk) blk.remove();
    });
    let view = box.querySelector('.gl-day');
    if (!view) { view = document.createElement('div'); view.className = 'gl-day'; box.insertBefore(view, box.firstChild); }
    const p = allPages()[curIdx()];
    const html = dayHtml(load(), G().ymOf(p && p.dk) || G().ymOf(today()));
    if (view._glSig !== html) { view.innerHTML = html; view._glSig = html; }
  }

  // ── Dashboard card ─────────────────────────────────────────────────────
  function cardHtml() {
    const s = load(), tk = today(), ym = G().ymOf(tk), b = G().big3For(s, ym), due = G().reviewDue(s, tk), c = G().visionClock(s, tk);
    const head = '<div class="wc-card-h">🎯 Goals <span class="gl-month">' + esc(G().monthLabel(ym)) + '</span></div>';
    if (nothingSet(s, b)) {
      return '<div class="wc-card gl-card" id="glCard">' + head +
        '<div class="wc-meta">Set this month&#39;s Big 3, your 90-day vision and your why once. Every day shows them, and each month starts with a short review.</div>' +
        '<button type="button" class="btn gl-start" data-gl-action="edit" data-ym="' + esc(ym) + '">Set your goals</button></div>';
    }
    const prev = s.months[due.ym];
    const review = due.due
      ? '<button type="button" class="btn gl-start" data-gl-action="review" data-ym="' + esc(due.ym) + '">Review ' + esc(G().monthLabel(due.ym, true)) + ', set ' + esc(G().monthLabel(ym, true)) + ' →</button>'
      : (prev && prev.review ? '<button type="button" class="btn btn-ghost gl-open" data-gl-action="review" data-ym="' + esc(due.ym) + '">' + esc(G().monthLabel(due.ym, true)) + ' review (done)</button>' : '');
    return '<div class="wc-card gl-card" id="glCard">' + head + linesHtml(b) +
      (b.carriedFrom ? '<div class="wc-meta">Carried from ' + esc(G().monthLabel(b.carriedFrom, true)) + (due.due ? '.' : '. Edit to set this month&#39;s own.') + '</div>' : '') +
      (s.vision.text ? '<div class="gl-vis"><div class="gl-k">90-day vision' + (c ? ' · <span class="gl-clock' + (c.over ? ' over' : '') + '">' + esc(clockText(c)) + '</span>' : '') + '</div><div class="gl-text gl-clip">' + esc(s.vision.text) + '</div></div>' : '') +
      '<div class="gl-btns">' + review + '<button type="button" class="btn btn-ghost gl-open" data-gl-action="edit" data-ym="' + esc(ym) + '">Edit goals</button></div></div>';
  }
  function mountDash() {
    if (window.NBDDash) { window.NBDDash.refresh('goals'); return; }   // the registry draws it in its place
    const main = el('main');
    if (!main || !G() || el('goals-pb') || !main.querySelector(':scope > .dw')) return;
    let box = main.querySelector(':scope > .gl-dash');
    if (!box) { box = document.createElement('div'); box.className = 'gl-dash'; }
    // Right under the floor streak (else under the Today card, else first). Checked on every pass: the other cards mount
    // themselves at different moments of the first load, so the place found on the first pass is not always the final one.
    const after = main.querySelector(':scope > .rv-dash') || main.querySelector(':scope > .nu-today');
    if (after ? box.previousElementSibling !== after : main.firstElementChild !== box) main.insertBefore(box, after ? after.nextSibling : main.firstChild);
    const html = cardHtml();
    if (box._glSig !== html) { box.innerHTML = html; box._glSig = html; }
  }
  function mount() { try { if (el('goals-pb')) mountDay(); else mountDash(); } catch (_) { /* the page works without the goals view */ } }
  // The #main observer: the day page's goals view always; the Dashboard card only without the registry (with it, the registry draws
  // the card, and a refresh from here would answer the registry's own move and loop).
  function onMain() { try { if (el('goals-pb')) mountDay(); else if (!window.NBDDash) mountDash(); } catch (_) { /* the page works without the goals view */ } }

  // ── sheets ─────────────────────────────────────────────────────────────
  let _ed = null;   // Goals sheet: { ym, months: { ym: { fin, phys, pers } } typed but not saved, vision, why }
  let _rv = null;   // review sheet: { ym }
  function sheet() {
    let ov = el('glOverlay');
    if (!ov) { ov = document.createElement('div'); ov.id = 'glOverlay'; ov.className = 'wc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); document.body.appendChild(ov); }
    return ov;
  }
  const area = (id, label, val, ph, rows, max) => '<label class="gl-f" for="' + id + '"><span class="wc-lbl">' + esc(label) + '</span></label>' +
    '<textarea class="wc-in gl-ta" id="' + id + '" rows="' + rows + '" maxlength="' + (max || G().MAX_TEXT) + '" placeholder="' + esc(ph) + '">' + esc(val) + '</textarea>';
  const PH = { fin: 'Revenue target, income milestone…', phys: 'Lift PR, body comp, endurance…', pers: 'Skill, habit, relationship, mindset…' };
  const big3Fields = (pre, vals) => G().KEYS.map((k) => area(pre + k, G().LABEL[k], vals[k], PH[k], 2)).join('');
  const readBig3 = (pre) => { const o = {}; G().KEYS.forEach((k) => { const t = el(pre + k); o[k] = t ? t.value : ''; }); return o; };
  function show(ov, label) {
    ov.setAttribute('aria-label', label);
    ov.classList.add('open'); document.body.classList.add('wc-lock'); ov.scrollTop = 0;
    if (window.NBDNav) window.NBDNav.opened('goals', close);
  }
  function close() {
    if (window.NBDNav) window.NBDNav.closed('goals');
    const ov = el('glOverlay'); if (ov) ov.classList.remove('open');
    document.body.classList.remove('wc-lock'); _ed = null; _rv = null;
  }

  // "Goals": edit a month's Big 3, the vision and the why
  function editRange() {
    const cur = G().ymOf(today()), first = Object.keys(load().months).sort()[0];
    const back = G().addMonths(cur, -12);
    return { min: first && first < back ? first : back, max: G().addMonths(cur, 1) };
  }
  function captureEdit() {
    if (!_ed) return;
    if (el('glB-fin')) _ed.months[_ed.ym] = readBig3('glB-');
    if (el('glVis')) _ed.vision = el('glVis').value;
    if (el('glWhy')) _ed.why = el('glWhy').value;
    _ed.restart = !!(el('glRestart') && el('glRestart').checked);
  }
  function paintEdit() {
    const s = load(), ym = _ed.ym, b = G().big3For(s, ym), c = G().visionClock(s, today()), r = editRange();
    const vals = _ed.months[ym] || b.big3;
    const older = G().variants(allPages(), s, ym).slice(0, 12);
    const hint = b.carriedFrom ? 'Carried from ' + esc(G().monthLabel(b.carriedFrom, true)) + '. Change a line to set ' + esc(G().monthLabel(ym, true)) + '&#39;s own.'
      : b.empty ? 'Three lines, one each. Numbers and dates beat adjectives.' : '';
    sheet().innerHTML = '<div class="wc-box"><div class="wc-top"><button type="button" class="wc-x" data-gl-action="close" aria-label="Close">✕</button><div class="wc-title">Goals</div><span></span></div>' +
      '<div class="gl-nav"><button type="button" class="gl-step" data-gl-action="month" data-step="-1" aria-label="Previous month"' + (ym <= r.min ? ' disabled' : '') + '>‹</button>' +
      '<div class="gl-nav-m" aria-live="polite">' + esc(G().monthLabel(ym)) + '&#39;s Big 3</div>' +
      '<button type="button" class="gl-step" data-gl-action="month" data-step="1" aria-label="Next month"' + (ym >= r.max ? ' disabled' : '') + '>›</button></div>' +
      (hint ? '<div class="wc-hint gl-hint">' + hint + '</div>' : '') +
      big3Fields('glB-', vals) +
      '<div class="gl-rule"></div>' +
      area('glVis', '90-day vision', _ed.vision, 'Be specific. Numbers, dates, outcomes.', 4) +
      (c ? '<div class="wc-hint gl-hint">' + esc(c.over ? 'The 90 days ended ' + dayLabel(c.endDk) + '.' : 'Day ' + c.day + ' of ' + c.of + ', ends ' + dayLabel(c.endDk) + '.') + '</div>' +
        '<label class="rv-check gl-check"><input type="checkbox" id="glRestart"' + (_ed.restart ? ' checked' : '') + '> Start the 90 days again from today</label>' : '') +
      area('glWhy', 'Long-term why', _ed.why, 'Why does all of this matter? Who are you doing it for?', 3) +
      (older.length ? '<details class="gl-old"><summary>Earlier wording on your day pages (' + older.length + ')</summary>' +
        older.map((v) => '<div class="gl-old-row"><b>' + esc(v.label) + '</b> · ' + esc(dayLabel(v.dk)) + '<div class="gl-text">' + esc(v.text) + '</div></div>').join('') + '</details>' : '') +
      '<div class="wc-foot"><button type="button" class="btn wc-finish" data-gl-action="save">Save goals</button><button type="button" class="btn btn-ghost" data-gl-action="close">Cancel</button></div></div>';
  }
  function openEdit(ym) {
    if (!G()) return;
    const s = load(), cur = G().ymOf(today());
    _rv = null;
    _ed = { ym: G().isYm(ym) ? ym : cur, months: {}, vision: s.vision.text, why: s.why.text, restart: false };
    paintEdit();
    show(sheet(), 'Goals');
  }
  function stepMonth(n) {
    if (!_ed) return;
    captureEdit();
    const r = editRange(), next = G().addMonths(_ed.ym, n);
    if (next < r.min || next > r.max) return;
    _ed.ym = next;
    paintEdit();
  }
  function saveEdit() {
    if (!_ed) return;
    captureEdit();
    let s = load();
    const now = Date.now(), tk = today();
    Object.keys(_ed.months).forEach((ym) => {
      const shown = G().big3For(s, ym).big3, typed = _ed.months[ym];
      if (G().KEYS.some((k) => G().clean(typed[k]) !== shown[k])) s = G().setBig3(s, ym, typed, now);
    });
    if (G().clean(_ed.vision) !== s.vision.text || (_ed.restart && s.vision.text)) s = G().setVision(s, _ed.vision, now, tk, _ed.restart);
    if (G().clean(_ed.why) !== s.why.text) s = G().setWhy(s, _ed.why, now);
    if (!save(s)) return;
    close();
    toast('Goals saved');
    mount();
  }

  // "<Month> review": what was set, what happened, next month
  function statsFor(ym) {
    let floors = [], weights = [];
    try { floors = typeof window.getFloors === 'function' ? window.getFloors() : []; } catch (_) { floors = []; }
    try { if (window.NBDTrackerHistory) weights = window.NBDTrackerHistory.weightSeries(allPages()); } catch (_) { weights = []; }
    const rv = readJson('nbd_ds_reviews', {});
    return G().monthStats({ ym, todayDk: today(), pages: allPages(), floors, sessions: readJson('nbd_ds_workouts', []), weights, weeks: (rv && rv.weeks) || {} });
  }
  function paintReview() {
    const s = load(), ym = _rv.ym, next = G().addMonths(ym, 1), b = G().big3For(s, ym), saved = (s.months[ym] && s.months[ym].review) || { marks: {}, note: '' };
    const st = statsFor(ym);
    const set = G().KEYS.filter((k) => b.big3[k]).map((k) => '<div class="gl-rv"><div class="gl-rv-t"><span class="gl-k">' + esc(G().LABEL[k]) + '</span><div class="gl-text">' + esc(b.big3[k]) + '</div></div>' +
      '<div class="gl-marks" role="radiogroup" aria-label="' + esc(G().LABEL[k]) + '">' + G().MARKS.map((m) => '<label class="gl-mark"><input type="radio" name="glm-' + k + '" value="' + m + '"' + (saved.marks[k] === m ? ' checked' : '') + '> ' + esc(G().MARK_LABEL[m]) + '</label>').join('') + '</div></div>').join('');
    const rows = G().statLines(st).map((r) => '<div class="rv-row"><span>' + esc(r.label) + '</span><b>' + esc(r.value) + '</b></div>').join('');
    const weeks = st.weeks.filter((w) => w.scary).map((w) => '<div class="rv-row"><span>Hard thing · ' + esc(dayLabel(w.dk)) + '</span><span class="gl-wk">' + esc(w.scary) + (w.scaryDone === true ? ' ✓' : w.scaryDone === false ? ' ✗' : '') + '</span></div>').join('');
    const wins = st.wins.length ? '<div class="wc-lbl gl-lbl2">Wins you wrote down</div>' + st.wins.map((w) => '<div class="rv-row"><span>' + esc(dayLabel(w.dk)) + '</span><span class="gl-wk">' + esc(w.text) + '</span></div>').join('') : '';
    const nb = G().big3For(s, next);
    sheet().innerHTML = '<div class="wc-box"><div class="wc-top"><button type="button" class="wc-x" data-gl-action="close" aria-label="Close">✕</button><div class="wc-title">' + esc(G().monthLabel(ym, true)) + ' review</div><span></span></div>' +
      '<div class="wc-hint gl-hint">What you set, what happened, then ' + esc(G().monthLabel(next, true)) + '. About five minutes.</div>' +
      '<div class="wc-lbl gl-lbl">1 · What you set</div>' + (set || '<div class="wc-meta">No Big 3 was set for ' + esc(G().monthLabel(ym, true)) + '.</div>') +
      '<div class="wc-lbl gl-lbl">2 · What happened</div>' + (rows || '<div class="wc-meta">Nothing logged that month.</div>') + weeks + wins +
      '<div class="wc-lbl gl-lbl">3 · One line on the month</div>' +
      '<textarea class="wc-in gl-ta" id="glNote" rows="2" maxlength="' + G().MAX_NOTE + '" aria-label="One line on the month" placeholder="What worked, what did not, what changes">' + esc(saved.note || '') + '</textarea>' +
      '<div class="wc-lbl gl-lbl">4 · ' + esc(G().monthLabel(next, true)) + '&#39;s Big 3</div>' +
      '<div class="wc-hint gl-hint">' + (nb.own ? 'Already set. Change anything you like.' : 'Starts as ' + esc(G().monthLabel(ym, true)) + '&#39;s. Keep, sharpen or replace each line.') + '</div>' +
      big3Fields('glN-', nb.big3) +
      '<div class="wc-foot"><button type="button" class="btn wc-finish" data-gl-action="save-review">Save review</button><button type="button" class="btn btn-ghost" data-gl-action="close">Not now</button></div></div>';
  }
  function openReview(ym) {
    if (!G()) return;
    const due = G().reviewDue(load(), today());
    _ed = null;
    _rv = { ym: G().isYm(ym) ? ym : due.ym };
    if (!G().isYm(_rv.ym)) { _rv = null; return; }
    paintReview();
    show(sheet(), G().monthLabel(_rv.ym, true) + ' review');
  }
  function saveReview() {
    if (!_rv) return;
    const ym = _rv.ym, next = G().addMonths(ym, 1), now = Date.now();
    const marks = {};
    G().KEYS.forEach((k) => { const r = document.querySelector('input[name="glm-' + k + '"]:checked'); marks[k] = r ? r.value : ''; });
    let s = G().saveReview(load(), ym, { marks, note: el('glNote') ? el('glNote').value : '' }, now);
    s = G().setBig3(s, next, readBig3('glN-'), now);
    if (!save(s)) return;
    close();
    toast(G().monthLabel(ym, true) + ' reviewed. ' + G().monthLabel(next, true) + ' is set.');
    mount();
  }

  // ── events ─────────────────────────────────────────────────────────────
  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest ? ev.target.closest('[data-gl-action]') : null;
    if (!t) return;
    const a = t.dataset.glAction;
    if (a === 'edit') openEdit(t.dataset.ym);
    else if (a === 'review') openReview(t.dataset.ym);
    else if (a === 'close') close();
    else if (a === 'month') stepMonth(Number(t.dataset.step) || 0);
    else if (a === 'save') saveEdit();
    else if (a === 'save-review') saveReview();
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.querySelector('#glOverlay.open')) close(); });

  function boot() {
    if (!G()) return;
    absorbPages();
    // The registry's mount (order 55: under the weekly review and its floor streak, above the North Star).
    if (window.NBDDash) window.NBDDash.register('goals', 55, () => (G() ? cardHtml() : ''), { className: 'gl-dash', label: 'Goals' });
    onMain();
    const main = el('main');
    if (main && typeof MutationObserver === 'function') new MutationObserver(onMain).observe(main, { childList: true });
    // pages can arrive later (the cloud merge): take their goals in, then redraw
    window.addEventListener('nbd-pages-changed', () => { if (absorbPages()) mount(); });
    // another device's copy was restored into localStorage
    window.addEventListener('nbd-ds-settings-restored', mount);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.NBDGoalsUI = { mountDash, mountDay, mount, cardHtml, dayHtml, openEdit, openReview, close, absorbPages };
})();
