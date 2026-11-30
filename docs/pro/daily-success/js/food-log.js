/**
 * food-log.js — the Food card on top of a day page's Diet section (tracker
 * revamp Phase 2). Rules: food-log-logic.js (window.NBDFoodLog).
 *
 * THE FOOD LOG IS A LIST OF ITEMS (2026-11-29):
 *   - The day against its targets: calories, protein, carbs, fat. Protein
 *     defaults to 1 g per lb of the 7-day average weight (tracker-history).
 *   - ONE "Add food" button opens the add panel: pick the meal, then search or
 *     scan (food-search-ui.js draws that block), tap a recent food or a
 *     favorite, or type it in. Every way in adds an ITEM.
 *   - Each meal shows its items and a subtotal. Tap an item to edit it (name,
 *     amount, numbers, which meal), save it as a favorite, or remove it; the
 *     x removes it at once, with Undo.
 *   - "Same as yesterday" fills today's EMPTY meals from the day before.
 *
 * Where it is stored: the day page itself (localStorage 'nbd_dsp_v1' ->
 * page.data), so saving and cloud sync are the tracker's own. A meal's five
 * row fields (data['diet-m{i}-name|p|c|f|cal'], app.js's meal table, kept in
 * the page but hidden by css/food-log.css) hold the MEAL TOTAL, and the list
 * rides beside them in data['diet-m{i}-items'] (shape: food-log-logic.js).
 * A day is never written to just by looking at it: a meal gets its list field
 * only when Joe changes that meal. Favorites + targets live in localStorage
 * 'nbd_ds_food' and ride the userSettings sync (dsFood) — nbd_ localStorage is
 * wiped on sign-out, the cloud copy restores it.
 *
 * Other scripts lean on this card: Quick jump clicks
 * [data-fl-action="add"][data-i] (a favorite chip, always on the card), the
 * Today bar's calories / protein buttons land on #fsQuery (the add panel is
 * opened for them below), floor-tick-ui.js watches clicks inside #flCard, and a
 * search hit on a meal lands on that meal of the list (listener below).
 *
 * Classic script after app.js; reaches app.js's top-level `pages` / `cur`
 * by name. Delegated listeners; every value into innerHTML is escaped.
 */
(function () {
  'use strict';
  if (window.NBDFoodLogUI) return;
  /* global pages, cur */
  const F = () => window.NBDFoodLog;
  const KEY = 'nbd_ds_food';
  const MEAL_NAMES = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
  const QUICK = 4;            // favorite chips kept on the card itself
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 });
  let _meal = null;           // the meal a new food goes into (null = by the clock)
  let _panel = null;          // 'add' | 'targets' | null
  let _edit = null;           // { m, i, was }: the item being edited (was = that item as it stood when the editor opened)
  let _draft = {};            // what is typed in the add form (kept across redraws)
  let _editDraft = null;      // what is typed in the editor
  let _undo = null;           // { m, i, item }: the item the x just removed
  let _pageId = null;         // the page the state above belongs to
  let _pageData = null;       // the page's data while app.js is still building the section (its fields are not in the document yet)
  let _recentShown = [];      // the Recent chips exactly as last drawn (a chip's data-i points into this, never into a fresh list)

  function cfg() {
    try { const v = JSON.parse(localStorage.getItem(KEY)); return v && typeof v === 'object' ? { favorites: Array.isArray(v.favorites) ? v.favorites : [], targets: v.targets || {} } : { favorites: [], targets: {} }; }
    catch (_) { return { favorites: [], targets: {} }; }
  }
  function saveCfg(c) {
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (_) { toastErr('Could not save on this device'); return; }
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY);
  }

  const curPage = () => (typeof pages !== 'undefined' && typeof cur !== 'undefined' && cur >= 0 ? pages[cur] : null);
  // What the meal fields hold right now (newer than page.data until a save).
  function liveData() {
    const d = {};
    document.querySelectorAll('[data-k^="diet-m"]').forEach((el) => { d[el.dataset.k] = el.value || ''; });
    return d;
  }
  const data = () => _pageData || liveData();
  function weight() {
    const H = window.NBDTrackerHistory;
    if (!H || typeof pages === 'undefined') return null;
    const t = H.weightTrend(H.weightSeries(pages), typeof window.todayKey === 'function' ? window.todayKey() : new Date().toISOString().slice(0, 10));
    return t.avg7 != null ? t.avg7 : t.latest;
  }
  function mealIndex() { return _meal != null ? _meal : F().mealForHour(new Date().getHours()); }

  // ── words and numbers ─────────────────────────────────────────────────
  // o: { p, c, f, cal } where null means "not given".
  function macroHtml(o) {
    const parts = [];
    if (o.cal != null) parts.push('<b>' + esc(fmt(o.cal)) + '</b> cal');
    if (o.p != null) parts.push(esc(fmt(o.p)) + 'p');
    if (o.c != null) parts.push(esc(fmt(o.c)) + 'c');
    if (o.f != null) parts.push(esc(fmt(o.f)) + 'f');
    return parts.join(' · ');
  }
  function macroWords(o) {
    const parts = [];
    if (o.cal != null) parts.push(fmt(o.cal) + ' calories');
    if (o.p != null) parts.push(fmt(o.p) + ' grams protein');
    if (o.c != null) parts.push(fmt(o.c) + ' grams carbs');
    if (o.f != null) parts.push(fmt(o.f) + ' grams fat');
    return parts.join(', ');
  }
  const itemLabel = (it) => (it.name || 'Unnamed food') + (it.amount ? ', ' + it.amount : '');
  // A meal's stored total with blanks kept blank.
  function subtotal(d, m) {
    const row = F().rawRow(d, m), t = F().mealTotals(d, m), o = {};
    F().FIELDS.forEach((k) => { o[k] = row[k] === '' ? null : t[k]; });
    return o;
  }

  // ── the day against its targets ───────────────────────────────────────
  function statHtml(label, have, target, unit, any) {
    const pr = any ? F().progress(have, target) : (target > 0 ? F().progress(0, target) : null);
    const value = any ? fmt(have) : (pr ? '0' : '—');
    const of = pr ? ' <small>/ ' + esc(fmt(target)) + unit + '</small>' : (any && unit ? ' <small>' + unit + '</small>' : '');
    let more = '';
    if (pr) {
      const note = pr.over ? 'over by ' + esc(fmt(Math.round((have - target) * 10) / 10)) + unit : esc(fmt(pr.left)) + unit + ' to go';
      more = '<div class="fl-track" role="progressbar" aria-label="' + label + '" aria-valuemin="0" aria-valuemax="' + esc(target) + '" aria-valuenow="' + esc(Math.min(have, target)) + '">' +
        '<div class="fl-fill' + (pr.over ? ' fl-over' : '') + '" style="width:' + (pr.pct * 100).toFixed(1) + '%"></div></div><div class="fli-stat-n">' + note + '</div>';
    }
    return '<div class="fli-stat"><div class="fli-stat-l">' + label + '</div><div class="fli-stat-v">' + esc(value) + of + '</div>' + more + '</div>';
  }
  function sumHtml() {
    const d = data();
    const t = F().totals(d);
    const tg = F().targetsFor(weight(), cfg().targets);
    const has = (k) => { for (let m = 0; m < F().MEALS; m++) if (F().rawRow(d, m)[k] !== '') return true; return false; };
    const note = tg.proteinFrom === 'weight' ? '<div class="fl-note">Protein target = 1 g per lb of your 7-day average weight. Change it under Targets.</div>'
      : (!tg.protein ? '<div class="fl-note">Set a protein target under Targets, or put your weight in Body Metrics and it sets itself.</div>' : '');
    return '<div class="fli-sum">' + statHtml('Calories', t.cal, tg.calories, '', has('cal')) + statHtml('Protein', t.p, tg.protein, ' g', has('p')) +
      statHtml('Carbs', t.c, null, ' g', has('c')) + statHtml('Fat', t.f, null, ' g', has('f')) + '</div>' + note;
  }

  // ── the form fields an add and an edit share ──────────────────────────
  function fieldsHtml(v, withMeal) {
    const val = (k) => esc(v[k] == null ? '' : v[k]);
    const numField = (k, label) => '<label class="fli-f">' + label + '<input class="fl-in" data-fl-f="' + k + '" inputmode="decimal" pattern="[0-9]*[.,]?[0-9]*" autocomplete="off" maxlength="8" value="' + val(k) + '"></label>';
    const mealSel = withMeal ? '<label class="fli-f fli-f-meal">Meal<select class="fl-in" data-fl-f="meal">' +
      MEAL_NAMES.map((n, i) => '<option value="' + i + '"' + (i === +v.meal ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' : '';
    return '<label class="fli-f fli-f-name">Food<input class="fl-in" data-fl-f="name" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" maxlength="' + F().ITEM_NAME_MAX + '" placeholder="Greek yogurt" value="' + val('name') + '"></label>' +
      '<label class="fli-f fli-f-amt">Amount<input class="fl-in" data-fl-f="amount" autocomplete="off" enterkeyhint="done" maxlength="' + F().ITEM_AMOUNT_MAX + '" placeholder="1 cup, 6 oz" value="' + val('amount') + '"></label>' +
      numField('cal', 'Calories') + numField('p', 'Protein g') + numField('c', 'Carbs g') + numField('f', 'Fat g') + mealSel;
  }

  // ── the meals ─────────────────────────────────────────────────────────
  function itemHtml(m, i, it) {
    if (_edit && _edit.m === m && _edit.i === i) {
      const v = Object.assign({ name: it.name, amount: it.amount, cal: it.cal, p: it.p, c: it.c, f: it.f, meal: m }, _editDraft || {});
      return '<li class="fli-item fli-editing"><div class="fli-form" data-fl-form="edit">' + fieldsHtml(v, true) + '</div>' +
        '<div class="fl-row fli-edit-btns"><button type="button" class="fl-btn fl-primary" data-fl-action="edit-save">Save</button>' +
        '<button type="button" class="fl-btn" data-fl-action="edit-cancel">Cancel</button>' +
        '<button type="button" class="fl-btn" data-fl-action="edit-fav">⭐ Save as favorite</button>' +
        '<button type="button" class="fl-btn fli-remove" data-fl-action="item-del" data-m="' + m + '" data-i="' + i + '">Remove</button></div></li>';
    }
    const mac = macroHtml(it), words = macroWords(it);
    return '<li class="fli-item"><button type="button" class="fli-main" data-fl-action="item-edit" data-m="' + m + '" data-i="' + i + '" aria-label="Edit ' + esc(itemLabel(it)) + (words ? ': ' + esc(words) : '') + '">' +
      '<span class="fli-name">' + esc(it.name || 'Unnamed food') + (it.amount ? ' <span class="fli-amt">' + esc(it.amount) + '</span>' : '') + '</span>' +
      '<span class="fli-mac">' + (mac || 'no numbers') + '</span></button>' +
      '<button type="button" class="fli-del" data-fl-action="item-del" data-m="' + m + '" data-i="' + i + '" aria-label="Remove ' + esc(itemLabel(it)) + ' from ' + MEAL_NAMES[m] + '">✕</button></li>';
  }
  function mealsHtml() {
    const d = data();
    let out = '';
    // Plain divs, not <section> / <h4>: the site-wide phone stylesheet this page also loads (nbd-mobile.css) pads every <section>.
    for (let m = 0; m < F().MEALS; m++) {
      const items = F().mealItems(d, m).items;
      const sub = macroHtml(subtotal(d, m));
      const rows = items.map((it, i) => itemHtml(m, i, it));
      // Undo sits where the removed item was, so it is on screen without scrolling.
      if (_undo && _undo.m === m) {
        rows.splice(Math.min(_undo.i, rows.length), 0, '<li class="fli-item fli-undo"><span role="status">Removed ' + esc(itemLabel(_undo.item)) + '.</span>' +
          '<button type="button" class="fl-btn" data-fl-action="undo">Undo</button></li>');
      }
      out += '<div class="fli-meal" role="group" aria-label="' + MEAL_NAMES[m] + '" data-fl-meal="' + m + '"><div class="fli-meal-h"><div class="fli-meal-n" role="heading" aria-level="4">' + MEAL_NAMES[m] + '</div>' +
        '<span class="fli-sub">' + (items.length ? (sub || 'no numbers') : 'nothing yet') + '</span></div>' +
        (rows.length ? '<ul class="fli-items">' + rows.join('') + '</ul>' : '') + '</div>';
    }
    return out;
  }

  // ── the add panel and the targets panel ───────────────────────────────
  function recent() {
    const c = cfg();
    try { return F().recentItems(typeof pages !== 'undefined' ? pages : [], { limit: 8, exclude: c.favorites.map((f) => f.name) }); } catch (_) { return []; }
  }
  // A chip carries the food's name (data-name) as well as its place, and a tap is checked against the name, so a chip never
  // adds a different food than its label says after the list behind it changed.
  const chipHtml = (action, i, name, p) => '<button type="button" class="fl-chip" data-fl-action="' + action + '" data-i="' + i + '" data-name="' + esc(name) + '">＋ ' + esc(name) + (p ? ' <small>' + esc(p) + 'p</small>' : '') + '</button>';
  const sameName = (a, b) => String(a == null ? '' : a).toLowerCase() === String(b == null ? '' : b).toLowerCase();
  // The Recent and Favorites chips of the add panel (the inside of #flChips).
  function panelChipsHtml(c) {
    const rec = recent();
    _recentShown = rec;
    const recents = rec.length ? '<div class="fl-lbl">Recent</div><div class="fl-chips">' + rec.map((it, i) => chipHtml('add-recent', i, it.name, it.p != null ? fmt(it.p) : '')).join('') + '</div>' : '';
    const favs = c.favorites.length ? '<div class="fl-lbl">Favorites</div><div class="fl-chips">' + c.favorites.map((f, i) => chipHtml('add', i, f.name, f.p)).join('') + '</div>' : '';
    return recents + favs;
  }
  // The favorite chips kept on the card itself while the add panel is closed (the inside of #flQuickHost).
  function quickHtml(c) {
    return c.favorites.length ? '<div class="fl-chips fli-quick" aria-label="Quick add">' + c.favorites.slice(0, QUICK).map((f, i) => chipHtml('add', i, f.name, f.p)).join('') + '</div>' : '';
  }
  function addPanelHtml(c) {
    const mi = mealIndex();
    const meals = MEAL_NAMES.map((n, i) => '<button type="button" class="fl-meal' + (i === mi ? ' on' : '') + '" data-fl-action="meal" data-i="' + i + '" aria-pressed="' + (i === mi) + '">' + n + '</button>').join('');
    const search = window.NBDFoodSearchUI && typeof window.NBDFoodSearchUI.cardHtml === 'function' ? window.NBDFoodSearchUI.cardHtml() : '';
    return '<div class="fl-panel fli-addp" id="flAdd"><div class="fl-lbl">Add to</div><div class="fl-meals">' + meals + '</div>' +
      search + '<div id="flChips">' + panelChipsHtml(c) + '</div>' +
      '<div class="fl-lbl">Or type it in</div><div class="fli-form" data-fl-form="add">' + fieldsHtml(_draft, false) + '</div>' +
      '<div class="fl-row"><button type="button" class="fl-btn fl-primary" data-fl-action="add-go">Add to ' + MEAL_NAMES[mi] + '</button>' +
      '<button type="button" class="fl-btn" data-fl-action="panel-close">Done</button></div></div>';
  }
  // The favorites list of the targets panel (the inside of #flFavList).
  function favListHtml(c) {
    const favs = c.favorites.map((f, i) => '<li>' + esc(f.name) + ' <small>' + esc(f.p) + 'p · ' + esc(f.cal || 0) + ' cal</small> <button type="button" class="fl-x" data-fl-action="fav-del" data-i="' + i + '" data-name="' + esc(f.name) + '" aria-label="Remove ' + esc(f.name) + '">✕</button></li>').join('');
    return favs ? '<div class="fl-lbl">Favorites</div><ul class="fl-favlist">' + favs + '</ul>' : '';
  }
  function targetsPanelHtml(c) {
    const opts = MEAL_NAMES.map((n, i) => '<option value="' + i + '">' + n + '</option>').join('');
    return '<div class="fl-panel fli-tgtp"><div class="fl-lbl">Daily targets (blank = automatic / none)</div><div class="fl-row">' +
      '<label class="fl-field">Protein g<input id="flTgtP" class="fl-in" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="' + esc(c.targets.protein || '') + '"></label>' +
      '<label class="fl-field">Calories<input id="flTgtCal" class="fl-in" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="' + esc(c.targets.calories || '') + '"></label>' +
      '<button type="button" class="fl-btn fl-primary" data-fl-action="targets-go">Save</button>' +
      '<button type="button" class="fl-btn" data-fl-action="panel-close">Close</button></div>' +
      '<div id="flFavList">' + favListHtml(c) + '</div>' +
      '<div class="fl-lbl">Save a whole meal as one favorite</div><div class="fl-row">' +
      '<label class="fl-field">Meal<select id="flSaveMeal" class="fl-in">' + opts + '</select></label>' +
      '<button type="button" class="fl-btn" data-fl-action="save-go">⭐ Save meal</button></div>' +
      '<div class="fl-note">It keeps the meal\'s foods as one name with the meal\'s total. To save one food, tap it in the list.</div></div>';
  }

  function cardHtml() {
    if (!F()) return '';
    const c = cfg();
    const p = curPage();
    const prev = p ? F().previousDay(pages, p.dk) : null;
    const canCopy = !!prev && F().copyDayItems(prev.data, data()).meals > 0;
    const quick = '<div id="flQuickHost">' + quickHtml(c) + '</div>';
    return '<div class="wc-card fl-card fli-card" id="flCard"><div class="wc-card-h">🍽 Food</div>' +
      '<div id="flSum">' + sumHtml() + '</div>' +
      '<button type="button" class="fl-btn fl-primary fli-add" data-fl-action="add-open" aria-expanded="' + (_panel === 'add') + '">＋ Add food</button>' +
      (_panel === 'add' ? addPanelHtml(c) : quick) +
      '<div id="flMeals">' + mealsHtml() + '</div>' +
      '<div class="fl-row fl-actions">' +
        (canCopy ? '<button type="button" class="fl-btn" data-fl-action="copy">↺ Same as yesterday</button>' : '') +
        '<button type="button" class="fl-btn" data-fl-action="panel" data-p="targets" aria-expanded="' + (_panel === 'targets') + '">Targets and favorites</button></div>' +
      (_panel === 'targets' ? targetsPanelHtml(c) : '') + '</div>';
  }
  function focusOn(sel) {
    const f = sel && document.querySelector(sel);
    if (f) { try { f.focus({ preventScroll: true }); } catch (_) { f.focus(); } }
  }
  // The whole card (a panel opened or closed, the meal picked, settings changed). The camera cannot survive its <video> being redrawn.
  function refresh(focusSel) {
    const el = document.getElementById('flCard');
    if (!el) return;
    if (window.NBDFoodSearchUI && typeof window.NBDFoodSearchUI.stop === 'function') window.NBDFoodSearchUI.stop();
    el.outerHTML = cardHtml();
    focusOn(typeof focusSel === 'string' ? focusSel : '');
  }
  // The chip rows (Recent and Favorites in the add panel, the quick chips, the targets panel's favorites list): a food just
  // logged moves to the front of Recent and a favorite just saved to the front of Favorites, so they are drawn again after
  // every change. A chip that had focus keeps it (found again by its food's name, wherever it moved).
  function refreshChips() {
    const c = cfg();
    const a = document.activeElement;
    const had = a && a.classList && a.classList.contains('fl-chip') && a.closest('#flCard') ? { action: a.dataset.flAction, name: a.dataset.name } : null;
    const panel = document.getElementById('flChips'), quick = document.getElementById('flQuickHost'), list = document.getElementById('flFavList');
    if (panel) panel.innerHTML = panelChipsHtml(c);
    if (quick) quick.innerHTML = quickHtml(c);
    if (list) list.innerHTML = favListHtml(c);
    if (!had) return;
    const back = [...document.querySelectorAll('#flCard .fl-chip[data-fl-action="' + had.action + '"]')].find((b) => b.dataset.name === had.name);
    if (!back) { focusOn('[data-fl-action="add-open"]'); return; }
    try { back.focus({ preventScroll: true }); } catch (_) { back.focus(); }
  }
  // Only the numbers, the list and the chips (a food was added, changed or removed): whatever is typed or found in the add panel stays put.
  function refreshData(focusSel) {
    const s = document.getElementById('flSum'), m = document.getElementById('flMeals');
    if (!s || !m) { refresh(focusSel); return; }
    s.innerHTML = sumHtml();
    m.innerHTML = mealsHtml();
    refreshChips();
    focusOn(focusSel);
  }

  // ── writing ───────────────────────────────────────────────────────────
  // Put a patch (keys of page.data) into the page's fields, then let the tracker save them. A meal's list has no field until
  // it is first written, so one is made here.
  function applyPatch(patch) {
    Object.keys(patch).forEach((key) => {
      let el = document.querySelector('[data-k="' + key + '"]');
      if (!el) {
        if (patch[key] === '') return;
        const store = document.getElementById('flStore');
        if (!store) { const p = curPage(); if (p) { p.data = p.data || {}; p.data[key] = patch[key]; } return; }
        el = document.createElement('input');
        el.type = 'hidden';
        el.setAttribute('data-k', key);
        store.appendChild(el);
      }
      el.value = patch[key];
    });
  }
  function save() {
    if (typeof window.calcMacros === 'function') window.calcMacros();
    if (typeof window.markDirty === 'function') window.markDirty();
    // Not silent: the save is real, so the header should read saved too.
    if (typeof window.collectPage === 'function') window.collectPage(false);
  }
  /** Add one item to meal m (the picked meal when left out). Returns true when it was added. Search and scan come in here. */
  function addItem(item, m) {
    const meal = m == null ? mealIndex() : m;
    const it = F().makeItem(item);
    if (!it) { toastErr('Type a food name or at least one number first'); return false; }
    const patch = F().addItem(liveData(), meal, it);
    if (!patch) { toastErr(MEAL_NAMES[meal] + ' is full (' + F().MAX_ITEMS + ' foods). Remove one first.'); return false; }
    _undo = null;
    applyPatch(patch); save(); refreshData();
    toast('Added ' + (it.name || 'food') + ' to ' + MEAL_NAMES[meal]);
    return true;
  }
  const mainSel = (m, i) => '[data-fl-action="item-edit"][data-m="' + m + '"][data-i="' + i + '"]';

  function onAction(t) {
    const a = t.dataset.flAction;
    const c = cfg();
    if (a === 'add-open') { _panel = _panel === 'add' ? null : 'add'; if (!_panel) _meal = null; refresh(_panel ? '#flAdd .fl-meal.on' : '[data-fl-action="add-open"]'); }
    else if (a === 'meal') { _meal = +t.dataset.i; refresh('#flAdd .fl-meal.on'); }
    else if (a === 'add') {
      // By the chip's name (a chip drawn before the favorites were reordered still adds the food it shows).
      const fav = t.dataset.name != null ? c.favorites.find((f) => sameName(f.name, t.dataset.name)) : c.favorites[+t.dataset.i];
      if (fav) addItem(F().favToItem(fav)); else refreshChips();
    } else if (a === 'add-recent') {
      // The list as it was drawn, not a fresh one (a food just logged has moved to the front since), checked by name.
      let it = _recentShown[+t.dataset.i];
      if (it && t.dataset.name != null && it.name !== t.dataset.name) it = recent().find((x) => x.name === t.dataset.name);
      if (it) addItem(it); else refreshChips();
    } else if (a === 'add-go') {
      if (!addItem(_draft)) return;
      _draft = {};
      document.querySelectorAll('#flAdd [data-fl-form="add"] [data-fl-f]').forEach((el) => { el.value = ''; });
      focusOn('#flAdd [data-fl-form="add"] [data-fl-f="name"]');
    } else if (a === 'item-edit') {
      const m = +t.dataset.m, i = +t.dataset.i;
      const item = F().mealItems(liveData(), m).items[i];
      if (!item) return;
      _edit = { m, i, was: JSON.stringify(item) }; _editDraft = null; _undo = null;
      refreshData('#flMeals .fli-editing [data-fl-f="name"]');
    } else if (a === 'edit-cancel') {
      const back = _edit; _edit = null; _editDraft = null;
      refreshData(back ? mainSel(back.m, back.i) : '');
    } else if (a === 'edit-save' || a === 'edit-fav') {
      if (!_edit) return;
      const d = liveData();
      const was = F().mealItems(d, _edit.m).items[_edit.i];
      if (!was || JSON.stringify(was) !== _edit.was) { _edit = null; _editDraft = null; refreshData(); toastErr('That food changed while it was open. Check the list and try again.'); return; }
      const v = Object.assign({ name: was.name, amount: was.amount, cal: was.cal, p: was.p, c: was.c, f: was.f, meal: _edit.m }, _editDraft || {});
      const it = F().makeItem(v);
      if (!it) { toastErr('A food needs a name or a number. Use Remove to take it out.'); return; }
      if (a === 'edit-fav') {
        const fav = F().normalizeFav(F().itemToFav(it));
        if (!fav) { toastErr('Give it a name and at least one number first'); return; }
        c.favorites = F().upsertFav(c.favorites, fav);
        saveCfg(c);
        refreshChips();
        toast('Saved ' + fav.name + ' to favorites');
        return;
      }
      const to = +v.meal;
      let patch = F().updateItem(d, _edit.m, _edit.i, it);
      if (patch && to !== _edit.m) {
        const moved = F().moveItem(Object.assign({}, d, patch), _edit.m, _edit.i, to);
        if (!moved) { toastErr(MEAL_NAMES[to] + ' is full (' + F().MAX_ITEMS + ' foods). Remove one first.'); return; }
        patch = Object.assign(patch, moved);
      }
      if (!patch) return;
      const landed = to !== _edit.m ? mainSel(to, F().mealItems(Object.assign({}, d, patch), to).items.length - 1) : mainSel(_edit.m, _edit.i);
      _edit = null; _editDraft = null;
      applyPatch(patch); save(); refreshData(landed);
    } else if (a === 'item-del') {
      const m = +t.dataset.m, i = +t.dataset.i;
      const r = F().removeItem(liveData(), m, i);
      if (!r) return;
      _undo = { m, i, item: r.removed }; _edit = null; _editDraft = null;
      applyPatch(r.patch); save(); refreshData('[data-fl-action="undo"]');
    } else if (a === 'undo') {
      if (!_undo) return;
      const u = _undo;
      const patch = F().insertItem(liveData(), u.m, u.i, u.item);
      _undo = null;
      if (!patch) { refreshData(); return; }
      applyPatch(patch); save(); refreshData(mainSel(u.m, u.i));
    } else if (a === 'copy') {
      const p = curPage();
      const prev = p && F().previousDay(pages, p.dk);
      if (!prev) return;
      const r = F().copyDayItems(prev.data, liveData());
      _undo = null;
      if (r.meals) { applyPatch(r.patch); save(); }
      refresh();
      toast(r.meals ? 'Copied ' + r.meals + ' meal' + (r.meals === 1 ? '' : 's') + ' from ' + prev.dk : 'Nothing to copy');
    } else if (a === 'panel') { _panel = _panel === t.dataset.p ? null : t.dataset.p; refresh('[data-fl-action="panel"]'); }
    else if (a === 'panel-close') { const was = _panel; _panel = null; _meal = null; refresh(was === 'add' ? '[data-fl-action="add-open"]' : '[data-fl-action="panel"]'); }
    else if (a === 'save-go') {
      const i = +((document.getElementById('flSaveMeal') || {}).value || 0);
      const m = F().mealOf(liveData(), i);
      const fav = F().normalizeFav(m);
      if (!fav) { toastErr('Log a food with at least one number in ' + MEAL_NAMES[i] + ' first'); return; }
      c.favorites = F().upsertFav(c.favorites, fav);
      saveCfg(c); refresh('[data-fl-action="panel"]');
      toast('Saved ' + fav.name);
    } else if (a === 'targets-go') {
      const p = parseFloat((document.getElementById('flTgtP') || {}).value);
      const cal = parseFloat((document.getElementById('flTgtCal') || {}).value);
      c.targets = { protein: p > 0 ? Math.round(p) : null, calories: cal > 0 ? Math.round(cal) : null };
      saveCfg(c); _panel = null; refresh('[data-fl-action="panel"]');
      toast('Targets saved');
    } else if (a === 'fav-del') {
      const f = t.dataset.name != null ? c.favorites.find((x) => sameName(x.name, t.dataset.name)) : c.favorites[+t.dataset.i];
      if (!f) { refreshChips(); return; }
      c.favorites = F().removeFav(c.favorites, f.name);
      saveCfg(c); refresh('[data-fl-action="panel"]');
    }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-fl-action]');
    if (t) onAction(t);
  });
  // The Today bar's calories / protein buttons go to the food search (app.js tbGo lands on #fsQuery when it is on the page).
  // Open the add panel first (capture runs before app.js's own listener) so the search field is there to land on.
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-action="tb-go"]');
    if (!b || (b.dataset.go !== 'cal' && b.dataset.go !== 'protein')) return;
    if (_panel !== 'add' && document.getElementById('flCard')) { _panel = 'add'; refresh(); }
  }, true);
  // A search hit on a meal (the page search or Quick jump) is sent to that meal's row field, which is hidden under the list:
  // once the search has opened the day and the section, bring that meal of the list on screen and ring it instead.
  document.addEventListener('click', (ev) => {
    const hit = ev.target.closest && ev.target.closest('[data-action="search-jump"], [data-qj-hit]');
    const m = hit && /^diet-m(\d)-/.exec(hit.dataset.hitKey || hit.dataset.qjHit || '');
    if (!m) return;
    setTimeout(() => {
      const el = document.querySelector('#flCard [data-fl-meal="' + m[1] + '"]');
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      el.classList.add('srch-flash');
      setTimeout(() => el.classList.remove('srch-flash'), 2200);
    }, 150);
  });
  function onField(ev) {
    const t = ev.target;
    if (!t || !t.dataset) return;
    if (t.dataset.flF) {
      const form = t.closest('[data-fl-form]');
      if (form && form.dataset.flForm === 'edit') { _editDraft = _editDraft || {}; _editDraft[t.dataset.flF] = t.value; }
      else if (form) _draft[t.dataset.flF] = t.value;
      return;
    }
    // A meal row changed underneath the list (another script, or app.js's own meal table): show what it holds now.
    const k = t.dataset.k;
    if (ev.type === 'input' && k && k.indexOf('diet-m') === 0 && !_edit) refreshData();
  }
  document.addEventListener('input', onField);
  document.addEventListener('change', onField);
  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    const form = t && t.closest && t.closest('[data-fl-form]');
    if (!form || !document.getElementById('flCard')) return;
    const edit = form.dataset.flForm === 'edit';
    if (ev.key === 'Enter' && t.tagName === 'INPUT') { ev.preventDefault(); onAction({ dataset: { flAction: edit ? 'edit-save' : 'add-go' } }); }
    else if (ev.key === 'Escape') { ev.preventDefault(); onAction({ dataset: { flAction: edit ? 'edit-cancel' : 'panel-close' } }); }
  });

  // The fields this card writes that app.js's own markup does not carry: a meal's list (only once the page has one, so a day
  // that is only looked at gains no key), and any meal row field the section stops drawing.
  function storeHtml(d, base) {
    let out = '';
    for (let m = 0; m < F().MEALS; m++) {
      ['name'].concat(F().FIELDS, ['items']).forEach((k) => {
        const key = 'diet-m' + m + '-' + k;
        if (base.indexOf('data-k="' + key + '"') >= 0) return;
        if (k === 'items' && typeof d[key] !== 'string') return;
        out += '<input type="hidden" data-k="' + key + '" value="' + esc(d[key] == null ? '' : d[key]) + '">';
      });
    }
    return '<div id="flStore" hidden>' + out + '</div>';
  }
  function hook() {
    const orig = window.buildDietSection;
    if (typeof orig !== 'function' || orig.__food) return;
    const wrapped = function (p) {
      const base = orig.apply(this, arguments);
      const id = p && p.id != null ? String(p.id) : null;
      // A redraw of the same day (a background sync) keeps what is open and typed; another day starts clean.
      if (id !== _pageId) { _pageId = id; _panel = null; _meal = null; _edit = null; _editDraft = null; _draft = {}; _undo = null; }
      if (window.NBDFoodSearchUI && typeof window.NBDFoodSearchUI.reset === 'function') window.NBDFoodSearchUI.reset(id);
      const d = (p && p.data) || {};
      let card = '';
      _pageData = d;
      try {
        if (_edit && JSON.stringify(F().mealItems(d, _edit.m).items[_edit.i] || null) !== _edit.was) { _edit = null; _editDraft = null; }
        card = cardHtml();
      } catch (_) { card = ''; } finally { _pageData = null; }
      // No card (the rules did not load): app.js's own meal table stays on screen.
      if (!card) return base;
      return '<div class="fl-host" id="flHost">' + card + '</div><!--fl-slot-->' + base + storeHtml(d, base);
    };
    wrapped.__food = true;
    window.buildDietSection = wrapped;
  }
  function boot() {
    if (!F()) return;
    hook();
    try { if (document.getElementById('diet-pb') && typeof window.renderPage === 'function') window.renderPage(); } catch (_) { /* renders without the card */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  // targets(): { protein, calories } as the cards show them (protein falls back to body weight), for the Rings layout.
  function targets() { return F().targetsFor(weight(), cfg().targets); }
  window.NBDFoodLogUI = { refresh, cardHtml, targets };
  // For food-search-ui.js: add a found food as an item, and which meal the add panel points at.
  window.NBDFoodLogUI.addItem = addItem;
  window.NBDFoodLogUI.mealIndex = mealIndex;
  window.NBDFoodLogUI.mealName = () => MEAL_NAMES[mealIndex()];
})();
