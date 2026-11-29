/**
 * food-log-logic.js — tracker revamp Phase 2 (food), the pure half.
 *
 * Jo never picked a food-logging style, so this is the plan's default:
 * typed macros (the day page's four meal rows, data['diet-m{i}-name|p|c|f|cal'],
 * which already sync with the page) plus saved favorites, "same as
 * yesterday", and progress against a protein / calorie target.
 *
 * THE FOOD LOG IS A LIST OF ITEMS (2026-11-29). Each food is its own item
 * (name, amount, calories, protein, carbs, fat) that can be edited or removed
 * on its own. The stored shape, all inside the day page (localStorage
 * 'nbd_dsp_v1' -> pages[] -> page.data, which is what the cloud sync and the
 * JSON download already carry), for meal i = 0..3 (Breakfast, Lunch, Dinner,
 * Snacks):
 *
 *   data['diet-m{i}-name']   the item names joined with " + " (at most
 *                            ROW_NAME_MAX characters; a longer list ends
 *                            "+ N more")
 *   data['diet-m{i}-p|c|f|cal']  the MEAL TOTAL of each number, as a string;
 *                            '' when no item has that number
 *   data['diet-m{i}-items']  the list, a JSON STRING (every page.data value is
 *                            a string), or '' / missing for a meal that has
 *                            no list:
 *       {"v":1,
 *        "s":[name,p,c,f,cal],      the row exactly as it was written with this list
 *        "i":[{"n":name,"a":amount,"p":..,"c":..,"f":..,"k":calories}, ...]}
 *                            a number an item does not have is left out (it is
 *                            blank, which is not the same as a typed 0)
 *
 * The five row keys are unchanged from before the list existed, so everything
 * that reads a day (totals(), adaptive calories, the weekly review, the Today
 * bar, the food CSV, and an OLDER COPY of this app on another device) keeps
 * reading meal totals and needs to know nothing about the list.
 *
 * Reading is lossless and lazy (mealItems()):
 *   - no list: the row is ONE item with the row's own name and numbers. Nothing
 *     is written until Joe adds, edits or removes something in that meal.
 *   - list whose "s" equals the row: the list.
 *   - list whose "s" differs from the row: an older copy changed the row and
 *     left the list alone. If the row only GREW (its name is the old one plus
 *     " + X", no number went down) the extra is one more item; if the row is
 *     empty the meal is empty; otherwise the row was typed over and it wins, as
 *     one item. The meal total is always exactly the stored row.
 *   - a list this copy cannot read (bad JSON, a newer "v"): the row, as one item.
 *
 * Nothing here overwrites a meal Joe already typed: adding a food appends an
 * item, and "same as yesterday" fills empty meals only.
 *
 * window.NBDFoodLog + module.exports (tests).
 */
(function (root) {
  'use strict';

  const MEALS = 4;
  const FIELDS = ['p', 'c', 'f', 'cal'];
  const MAX_FAVS = 40;
  const ITEMS_V = 1;
  const MAX_ITEMS = 40;            // per meal
  const ITEM_NAME_MAX = 120;       // a name typed in the list's own forms
  const ITEM_AMOUNT_MAX = 40;
  // The joined meal name an older copy shows. An older copy reads the row through mealOf(), which cuts the name to
  // OLD_NAME_MAX before it joins " + Fav"; a longer row name would lose its start-of-list match in growth(), so it is never longer.
  const OLD_NAME_MAX = 80;
  const ROW_NAME_MAX = OLD_NAME_MAX;
  const MAX_NUMBER = 99999;
  const OTHER_DEVICE_NAME = 'Added on another device';
  const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : 0; };
  const r1 = (n) => Math.round(n * 10) / 10;
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 80);
  const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const blank = (v) => String(v == null ? '' : v).trim() === '';

  /** Which meal row a quick-add lands in by default, from the hour. */
  function mealForHour(h) {
    if (h < 10) return 0;      // Breakfast
    if (h < 15) return 1;      // Lunch
    if (h < 20) return 2;      // Dinner
    return 3;                  // Snacks
  }

  function mealOf(data, i) {
    const d = data || {};
    const m = { name: clean(d['diet-m' + i + '-name']) };
    FIELDS.forEach((f) => { m[f] = d['diet-m' + i + '-' + f]; });
    return m;
  }
  function mealIsEmpty(m) { return !m.name && FIELDS.every((f) => String(m[f] == null ? '' : m[f]).trim() === ''); }

  /**
   * A favorite added into a meal row → the new row values (strings, as the
   * inputs hold them). Names join with " + " (not repeated); numbers sum.
   * This is how a copy of the app from before the item list adds a food; the
   * list itself uses addItem() below.
   */
  function addToMeal(meal, fav) {
    const m = meal || {}, f = normalizeFav(fav);
    if (!f) return null;
    // A favorite's own name may contain " + " ("Eggs + toast"), so match it as
    // a whole run of segments, not one split piece.
    const has = m.name && (' + ' + m.name + ' + ').indexOf(' + ' + f.name + ' + ') >= 0;
    const out = { name: has ? m.name : (m.name ? m.name + ' + ' + f.name : f.name).slice(0, 120) };
    FIELDS.forEach((k) => {
      const had = String(m[k] == null ? '' : m[k]).trim() !== '';
      const v = (had ? num(m[k]) : 0) + (f[k] || 0);
      out[k] = (had || f[k]) ? String(r1(v)) : '';
    });
    return out;
  }

  function totals(data) {
    const t = { p: 0, c: 0, f: 0, cal: 0, any: false };
    for (let i = 0; i < MEALS; i++) {
      const m = mealOf(data, i);
      FIELDS.forEach((k) => { if (String(m[k] == null ? '' : m[k]).trim() !== '') { t[k] += num(m[k]); t.any = true; } });
    }
    FIELDS.forEach((k) => { t[k] = r1(t[k]); });
    return t;
  }

  /** Yesterday's meals → { i: rowValues } for the rows that are EMPTY today. */
  function copyDay(prevData, curData) {
    const out = {};
    for (let i = 0; i < MEALS; i++) {
      const prev = mealOf(prevData, i), cur = mealOf(curData, i);
      if (mealIsEmpty(prev) || !mealIsEmpty(cur)) continue;
      const row = { name: prev.name };
      FIELDS.forEach((k) => { row[k] = String(prev[k] == null ? '' : prev[k]).trim(); });
      out[i] = row;
    }
    return out;
  }

  /** The page before this one by date (the latest dk strictly earlier). */
  function previousDay(pages, dk) {
    let best = null;
    for (const p of pages || []) {
      if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(p.dk || '') || p.dk >= dk) continue;
      if (!best || p.dk > best.dk) best = p;
    }
    return best;
  }

  function normalizeFav(f) {
    if (!f) return null;
    const name = clean(f.name);
    if (!name) return null;
    const o = { name };
    let any = false;
    FIELDS.forEach((k) => { const v = num(f[k]); o[k] = v > 0 ? r1(v) : 0; if (v > 0) any = true; });
    return any ? o : null;          // a favorite with no numbers adds nothing
  }
  /** Save (or refresh) a favorite; same name (any case) replaces; newest first. */
  function upsertFav(list, fav) {
    const f = normalizeFav(fav);
    if (!f) return (list || []).slice();
    const rest = (list || []).filter((x) => x && String(x.name).toLowerCase() !== f.name.toLowerCase());
    return [f].concat(rest).slice(0, MAX_FAVS);
  }
  function removeFav(list, name) {
    const n = String(name || '').toLowerCase();
    return (list || []).filter((x) => x && String(x.name).toLowerCase() !== n);
  }

  // ── the item list ──────────────────────────────────────────────────────
  const itemsKey = (i) => 'diet-m' + i + '-items';
  const validMeal = (i) => Number.isInteger(i) && i >= 0 && i < MEALS;

  /** The stored row of meal i, as typed: { name, p, c, f, cal } (trimmed strings; the name is never cut). */
  function rawRow(data, i) {
    const d = data || {};
    const row = { name: String(d['diet-m' + i + '-name'] == null ? '' : d['diet-m' + i + '-name']).trim() };
    FIELDS.forEach((k) => { row[k] = String(d['diet-m' + i + '-' + k] == null ? '' : d['diet-m' + i + '-' + k]).trim(); });
    return row;
  }
  function rowIsEmpty(row) { return !row.name && FIELDS.every((k) => blank(row[k])); }
  function sameRow(a, b) {
    if (squash(a.name) !== squash(b.name)) return false;
    return FIELDS.every((k) => {
      const x = String(a[k] == null ? '' : a[k]).trim(), y = String(b[k] == null ? '' : b[k]).trim();
      return x === y || Math.abs(num(x) - num(y)) < 0.05;
    });
  }

  /** One number an item may carry: null when blank / junk / negative, else 0..MAX_NUMBER to 0.1. */
  function itemNumber(v) {
    if (v == null || (typeof v === 'string' && blank(v))) return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    if (!isFinite(n) || n < 0) return null;
    return r1(Math.min(n, MAX_NUMBER));
  }
  /**
   * An item from what a form, a favorite or a search result holds:
   * { name, amount, p, c, f, cal } with cleaned, bounded text and each number
   * null (blank) or >= 0. null when there is neither a name nor a number.
   */
  function makeItem(input) {
    const o = input || {};
    const item = { name: squash(o.name).slice(0, ITEM_NAME_MAX), amount: squash(o.amount).slice(0, ITEM_AMOUNT_MAX) };
    let any = !!item.name;
    FIELDS.forEach((k) => { item[k] = itemNumber(o[k]); if (item[k] != null) any = true; });
    return any ? item : null;
  }
  /** The one item an old single-row meal is: the row's own name (whole) and numbers; a blank field stays blank. */
  function itemFromRow(row) {
    const item = { name: squash(row.name), amount: '' };
    FIELDS.forEach((k) => { item[k] = blank(row[k]) ? null : r1(num(row[k])); });
    return item;
  }
  /** A stored item back from the list ("n","a","p","c","f","k"); null when it is not one. */
  function itemFromStored(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
    const item = { name: squash(s.n), amount: squash(s.a) };
    let any = !!item.name;
    const src = { p: s.p, c: s.c, f: s.f, cal: s.k };
    FIELDS.forEach((k) => { const v = src[k]; item[k] = typeof v === 'number' && isFinite(v) ? r1(v) : null; if (item[k] != null) any = true; });
    return any ? item : null;
  }

  /** { sig: {name,p,c,f,cal}, items } from a stored list, or null when this copy cannot read it. */
  function parseItems(str) {
    if (typeof str !== 'string' || blank(str)) return null;
    let doc;
    try { doc = JSON.parse(str); } catch (_) { return null; }
    if (!doc || typeof doc !== 'object' || doc.v !== ITEMS_V || !Array.isArray(doc.s) || doc.s.length !== 5 || !Array.isArray(doc.i)) return null;
    const items = [];
    for (const s of doc.i) { const item = itemFromStored(s); if (!item) return null; items.push(item); }
    const sig = { name: String(doc.s[0] == null ? '' : doc.s[0]) };
    FIELDS.forEach((k, n) => { sig[k] = String(doc.s[n + 1] == null ? '' : doc.s[n + 1]); });
    return { sig, items };
  }

  /** What an older copy added to the row since the list was written, as one item; null when the row did not simply grow. */
  function growth(sig, row) {
    const was = squash(sig.name), now = squash(row.name);
    let extra;
    if (now === was) extra = '';
    else if (!was) extra = now;
    else if (now.indexOf(was + ' + ') === 0) extra = now.slice(was.length + 3);
    else {
      // A list written with a longer row name: the older copy cut it to OLD_NAME_MAX first (mealOf -> clean).
      const cut = squash(was.slice(0, OLD_NAME_MAX));
      if (cut === was) return null;
      if (now === cut) extra = '';
      else if (now.indexOf(cut + ' + ') === 0) extra = now.slice(cut.length + 3);
      else return null;
    }
    const item = { name: extra, amount: '' };
    let any = false;
    for (const k of FIELDS) {
      const d = (blank(row[k]) ? 0 : num(row[k])) - (blank(sig[k]) ? 0 : num(sig[k]));
      if (d < -0.05) return null;
      item[k] = d > 0.05 ? r1(d) : null;
      if (item[k] != null) any = true;
    }
    if (!extra && !any) return null;
    if (!extra) item.name = OTHER_DEVICE_NAME;
    return item;
  }

  /**
   * The items of meal i: { items, source, stale }.
   *   source 'items'   the stored list (it matches the row)
   *          'legacy'  the row as one item (no list, an unreadable list, or a row typed over on an older copy)
   *          'merged'  the stored list plus what an older copy added to the row
   *          'empty'   nothing logged
   *   stale  true when a stored list no longer matches the row (rewritten on the next change here)
   * Reads only; never changes `data`.
   */
  function mealItems(data, i) {
    const row = rawRow(data, i);
    const doc = parseItems((data || {})[itemsKey(i)]);
    if (!doc) return rowIsEmpty(row) ? { items: [], source: 'empty', stale: false } : { items: [itemFromRow(row)], source: 'legacy', stale: false };
    if (sameRow(doc.sig, row)) return { items: doc.items, source: doc.items.length ? 'items' : 'empty', stale: false };
    if (rowIsEmpty(row)) return { items: [], source: 'empty', stale: true };
    const more = growth(doc.sig, row);
    if (more) return { items: doc.items.concat([more]), source: 'merged', stale: true };
    return { items: [itemFromRow(row)], source: 'legacy', stale: true };
  }

  /** The meal row a list makes: names joined (each once), each number summed; '' where no item has it. */
  function rowFromItems(items) {
    const names = [];
    const seen = new Set();
    for (const it of items || []) {
      const n = squash(it && it.name);
      if (!n || seen.has(n.toLowerCase())) continue;
      seen.add(n.toLowerCase());
      names.push(n);
    }
    let name = names.join(' + ');
    if (name.length > ROW_NAME_MAX) {
      let kept = names.length;
      const fit = (n) => names.slice(0, n).join(' + ') + ' + ' + (names.length - n) + ' more';
      while (kept > 1 && fit(kept - 1).length > ROW_NAME_MAX) kept--;
      kept = Math.max(1, kept - 1);
      name = names.length > 1 ? fit(kept) : name;
      if (name.length > ROW_NAME_MAX) {
        const tail = names.length > 1 ? ' + ' + (names.length - 1) + ' more' : '';
        name = names[0].slice(0, ROW_NAME_MAX - tail.length - 1).trim() + '…' + tail;
      }
    }
    const row = { name };
    FIELDS.forEach((k) => {
      let sum = 0, any = false;
      for (const it of items || []) if (it && it[k] != null) { sum += it[k]; any = true; }
      row[k] = any ? String(r1(sum)) : '';
    });
    return row;
  }

  /** The six keys of meal i for a list: the row an older copy reads, and the list beside it ('' for an empty meal). */
  function mealPatch(i, items) {
    const list = (items || []).filter(Boolean);
    const row = rowFromItems(list);
    const patch = {};
    patch['diet-m' + i + '-name'] = row.name;
    FIELDS.forEach((k) => { patch['diet-m' + i + '-' + k] = row[k]; });
    patch[itemsKey(i)] = list.length ? JSON.stringify({
      v: ITEMS_V,
      s: [row.name].concat(FIELDS.map((k) => row[k])),
      i: list.map((it) => {
        const s = { n: it.name };
        if (it.amount) s.a = it.amount;
        if (it.p != null) s.p = it.p;
        if (it.c != null) s.c = it.c;
        if (it.f != null) s.f = it.f;
        if (it.cal != null) s.k = it.cal;
        return s;
      }),
    }) : '';
    return patch;
  }

  /** Each of these returns the keys to write (a patch for page.data), or null when there is nothing to do. */
  function addItem(data, i, item) {
    const it = makeItem(item);
    if (!it || !validMeal(i)) return null;
    const cur = mealItems(data, i).items;
    if (cur.length >= MAX_ITEMS) return null;
    return mealPatch(i, cur.concat([it]));
  }
  function insertItem(data, i, idx, item) {
    const it = makeItem(item);
    if (!it || !validMeal(i)) return null;
    const cur = mealItems(data, i).items.slice();
    if (cur.length >= MAX_ITEMS) return null;
    cur.splice(Math.max(0, Math.min(Number.isInteger(idx) ? idx : cur.length, cur.length)), 0, it);
    return mealPatch(i, cur);
  }
  function updateItem(data, i, idx, item) {
    const it = makeItem(item);
    if (!it || !validMeal(i)) return null;
    const cur = mealItems(data, i).items.slice();
    if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return null;
    cur[idx] = it;
    return mealPatch(i, cur);
  }
  /** → { patch, removed } (the removed item, for Undo), or null. */
  function removeItem(data, i, idx) {
    if (!validMeal(i)) return null;
    const cur = mealItems(data, i).items.slice();
    if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return null;
    const removed = cur.splice(idx, 1)[0];
    return { patch: mealPatch(i, cur), removed };
  }
  function moveItem(data, from, idx, to) {
    if (!validMeal(from) || !validMeal(to) || from === to) return null;
    const src = mealItems(data, from).items.slice();
    if (!Number.isInteger(idx) || idx < 0 || idx >= src.length) return null;
    const dst = mealItems(data, to).items;
    if (dst.length >= MAX_ITEMS) return null;
    const moved = src.splice(idx, 1)[0];
    return Object.assign(mealPatch(from, src), mealPatch(to, dst.concat([moved])));
  }

  /** The stored total of meal i (what the day total adds up): { p, c, f, cal, any }. */
  function mealTotals(data, i) {
    const row = rawRow(data, i);
    const t = { p: 0, c: 0, f: 0, cal: 0, any: false };
    FIELDS.forEach((k) => { if (!blank(row[k])) { t[k] = r1(num(row[k])); t.any = true; } });
    return t;
  }
  /** The same shape summed from items (tests prove it equals the stored row). */
  function itemTotals(items) {
    const t = { p: 0, c: 0, f: 0, cal: 0, any: false };
    for (const it of items || []) FIELDS.forEach((k) => { if (it && it[k] != null) { t[k] += it[k]; t.any = true; } });
    FIELDS.forEach((k) => { t[k] = r1(t[k]); });
    return t;
  }

  /** Yesterday's meals, item by item, into the meals that are EMPTY today: { patch, meals (how many were filled) }. */
  function copyDayItems(prevData, curData) {
    const patch = {};
    let meals = 0;
    for (let i = 0; i < MEALS; i++) {
      const prev = mealItems(prevData, i).items;
      if (!prev.length || !rowIsEmpty(rawRow(curData, i))) continue;
      Object.assign(patch, mealPatch(i, prev.slice(0, MAX_ITEMS)));
      meals++;
    }
    return { patch, meals };
  }

  /**
   * Foods logged lately, newest day first, one per name (any case; the newest
   * numbers win). opt: { limit (default 12), exclude: [names] }. Deleted pages
   * and pages without a real date are skipped.
   */
  function recentItems(pages, opt) {
    const o = opt || {};
    const limit = o.limit > 0 ? o.limit : 12;
    const seen = new Set((o.exclude || []).map((n) => squash(n).toLowerCase()));
    const days = (pages || []).filter((p) => p && !p.deleted && /^\d{4}-\d{2}-\d{2}$/.test(p.dk || '') && p.data);
    days.sort((a, b) => (a.dk < b.dk ? 1 : a.dk > b.dk ? -1 : 0));
    const out = [];
    for (const p of days) {
      for (let i = MEALS - 1; i >= 0; i--) {
        const items = mealItems(p.data, i).items;
        for (let n = items.length - 1; n >= 0; n--) {
          const it = items[n], key = it.name.toLowerCase();
          if (!it.name || it.name === OTHER_DEVICE_NAME || seen.has(key)) continue;
          seen.add(key);
          out.push(it);
          if (out.length >= limit) return out;
        }
      }
    }
    return out;
  }

  /** A saved favorite as an item. A favorite stores 0 for a number it never had, so 0 is blank here. */
  function favToItem(fav) {
    const f = normalizeFav(fav);
    if (!f) return null;
    const item = { name: f.name, amount: '' };
    FIELDS.forEach((k) => { item[k] = f[k] > 0 ? f[k] : null; });
    return item;
  }
  /** An item in the shape upsertFav() takes (the favorites list itself is unchanged). */
  function itemToFav(item) {
    const it = item || {};
    const fav = { name: it.name };
    FIELDS.forEach((k) => { fav[k] = it[k] == null ? 0 : it[k]; });
    return fav;
  }

  /**
   * Targets. Protein defaults to 1 g per lb of body weight (the 7-day average
   * when there is one) — the common strength-training rule; Jo can set a
   * number instead. Calories only when Jo sets one (no guessing a deficit).
   */
  function targetsFor(weightLbs, cfg) {
    const c = cfg || {};
    const setP = num(c.protein), setCal = num(c.calories);
    const w = num(weightLbs);
    return {
      protein: setP > 0 ? Math.round(setP) : (w >= 60 && w <= 700 ? Math.round(w) : null),
      proteinFrom: setP > 0 ? 'set' : (w >= 60 && w <= 700 ? 'weight' : null),
      calories: setCal > 0 ? Math.round(setCal) : null,
    };
  }
  /** 0–1 fraction plus the amount left (never negative). */
  function progress(have, target) {
    if (!(target > 0)) return null;
    return { pct: Math.max(0, Math.min(1, have / target)), left: Math.max(0, r1(target - have)), over: have > target };
  }

  const api = {
    MEALS, FIELDS, MAX_FAVS, mealForHour, mealOf, mealIsEmpty, addToMeal, totals, copyDay, previousDay, normalizeFav, upsertFav, removeFav, targetsFor, progress,
    ITEMS_V, MAX_ITEMS, ITEM_NAME_MAX, ITEM_AMOUNT_MAX, ROW_NAME_MAX, OTHER_DEVICE_NAME, itemsKey,
    rawRow, rowIsEmpty, makeItem, parseItems, mealItems, rowFromItems, mealPatch, addItem, insertItem, updateItem, removeItem, moveItem,
    mealTotals, itemTotals, copyDayItems, recentItems, favToItem, itemToFav,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDFoodLog = api;
})(typeof window !== 'undefined' ? window : null);
