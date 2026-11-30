/**
 * tests/ds-food-items-2026-11-29.test.js
 *
 * The food log as a list of items (docs/pro/daily-success/js/food-log-logic.js):
 * each food is its own item, a meal's stored row (diet-m{i}-name|p|c|f|cal) stays
 * the meal total an older copy of the app reads, and the list rides beside it in
 * diet-m{i}-items. This suite drives the pure rules:
 *
 *   1. the data upgrade   old single-row meals read as one item, losslessly and lazily
 *   2. the stored shape   what an add / edit / remove writes, and that an older copy still reads it
 *   3. an older copy edits the row (adds a favorite, types over it, clears it): nothing is lost
 *   4. totals             meal subtotal and day total, blank vs zero, rounding
 *   5. the list tools     move, undo, recent, same as yesterday, favorites
 *   6. search and scan    a found food is an item (name, amount, macros), never a joined name
 *   7. the rest keeps working: adaptive calories and the export read the same rows
 *
 * Synthetic data only. Run: node tests/ds-food-items-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const F = require(path.join(DS, 'js', 'food-log-logic.js'));
const S = require(path.join(DS, 'js', 'food-search-logic.js'));
const A = require(path.join(DS, 'js', 'adaptive-calories-logic.js'));
const X = require(path.join(DS, 'js', 'export-logic.js'));
const H = require(path.join(DS, 'js', 'tracker-history-logic.js'));

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; fails.push(label); }
}
const J = (v) => JSON.stringify(v);
const KEYS = ['name', 'p', 'c', 'f', 'cal'];
/** A day's data with old-style rows only: row(i, name, p, c, f, cal). */
const legacy = (...rows) => {
  const d = {};
  rows.forEach((r, i) => { if (!r) return; KEYS.forEach((k, n) => { d['diet-m' + i + '-' + k] = r[n] == null ? '' : String(r[n]); }); });
  return d;
};
const apply = (data, patch) => Object.assign({}, data, patch);
const rowOf = (d, i) => KEYS.map((k) => d['diet-m' + i + '-' + k] || '');
/** What an OLDER copy of the app does when Joe taps a favorite: sums into the row, joins the name, leaves every other key alone. */
const olderCopyAddsFavorite = (data, i, fav) => {
  const row = F.addToMeal(F.mealOf(data, i), fav);
  const out = Object.assign({}, data);
  KEYS.forEach((k) => { out['diet-m' + i + '-' + k] = row[k]; });
  return out;
};
const it = (name, amount, p, c, f, cal) => F.makeItem({ name, amount, p, c, f, cal });

console.log('\n1. the data upgrade: an old single-row meal is one item');
{
  const d = legacy(['Eggs + toast', '30', '25.5', '', '390'], null, ['Steak', '', '', '', '']);
  const before = J(d);
  const m0 = F.mealItems(d, 0);
  ok('the row reads as ONE item with the row\'s own name and numbers', m0.items.length === 1 && m0.items[0].name === 'Eggs + toast' && m0.items[0].p === 30 && m0.items[0].c === 25.5 && m0.items[0].cal === 390, J(m0));
  ok('a field that was blank stays blank (not 0)', m0.items[0].f === null);
  ok('it is flagged as an old row, and nothing was written (lazy: reading never changes the data)', m0.source === 'legacy' && J(d) === before && !('diet-m0-items' in d));
  ok('a name-only row is still an item (it was a logged meal)', F.mealItems(d, 2).items.length === 1 && F.mealItems(d, 2).items[0].name === 'Steak' && F.mealItems(d, 2).items[0].cal === null);
  ok('an empty row is no items', F.mealItems(d, 1).items.length === 0 && F.mealItems(d, 1).source === 'empty' && F.mealItems({}, 3).items.length === 0);
  const long = 'A'.repeat(70) + ' + ' + 'B'.repeat(70) + ' + ' + 'C'.repeat(70);
  ok('a long old name is kept whole (lossless: no cut at 80 or 120)', F.mealItems(legacy([long, '10', '', '', '']), 0).items[0].name === long);
  ok('numbers typed with a unit read the way the totals always read them ("30g" is 30)', F.mealItems(legacy(['Shake', '30g', '', '', '200 kcal']), 0).items[0].p === 30 && F.mealItems(legacy(['Shake', '30g', '', '', '200 kcal']), 0).items[0].cal === 200);
  const t = F.totals(d);
  ok('the day total of old rows is unchanged', t.p === 30 && t.c === 25.5 && t.f === 0 && t.cal === 390 && t.any === true);
  ok('meal subtotal comes from the stored row', J(F.mealTotals(d, 0)) === J({ p: 30, c: 25.5, f: 0, cal: 390, any: true }) && F.mealTotals(d, 1).any === false);
}

console.log('\n2. the stored shape: the row stays the meal total, the list rides beside it');
{
  let d = legacy(['Oatmeal', '12', '54', '6', '320']);
  const p1 = F.addItem(d, 0, it('Greek yogurt', '170 g', 17, 6, 0.7, 100));
  ok('adding to an old row writes exactly the six keys of that meal', J(Object.keys(p1).sort()) === J(['diet-m0-c', 'diet-m0-cal', 'diet-m0-f', 'diet-m0-items', 'diet-m0-name', 'diet-m0-p']));
  d = apply(d, p1);
  ok('the row an older copy reads: names joined with " + ", numbers summed', J(rowOf(d, 0)) === J(['Oatmeal + Greek yogurt', '29', '60', '6.7', '420']), J(rowOf(d, 0)));
  ok('every stored value is a string (the page search lowercases every value)', Object.keys(d).every((k) => typeof d[k] === 'string'));
  const m = F.mealItems(d, 0);
  ok('the list reads back as two items, the old row first, with the amount kept', m.source === 'items' && m.items.length === 2 && m.items[0].name === 'Oatmeal' && m.items[0].cal === 320 && m.items[1].name === 'Greek yogurt' && m.items[1].amount === '170 g' && m.items[1].f === 0.7, J(m));
  const doc = JSON.parse(d['diet-m0-items']);
  ok('the stored list is versioned and carries the row it was written with', doc.v === 1 && J(doc.s) === J(['Oatmeal + Greek yogurt', '29', '60', '6.7', '420']) && Array.isArray(doc.i) && doc.i.length === 2);
  ok('an older copy still totals the day correctly from the rows alone', F.totals(d).p === 29 && F.totals(d).cal === 420);

  const e = apply(d, F.updateItem(d, 0, 1, it('Greek yogurt', '340 g', 34, 12, 1.4, 200)));
  ok('editing one item changes only that item, and the row follows', F.mealItems(e, 0).items[0].cal === 320 && F.mealItems(e, 0).items[1].amount === '340 g' && J(rowOf(e, 0)) === J(['Oatmeal + Greek yogurt', '46', '66', '7.4', '520']), J(rowOf(e, 0)));
  const r = F.removeItem(e, 0, 0);
  const g = apply(e, r.patch);
  ok('removing one item leaves the other; the removed item is handed back for Undo', r.removed.name === 'Oatmeal' && F.mealItems(g, 0).items.length === 1 && J(rowOf(g, 0)) === J(['Greek yogurt', '34', '12', '1.4', '200']));
  const h = apply(g, F.removeItem(g, 0, 0).patch);
  ok('removing the last item empties the row and the list (an empty meal again)', J(rowOf(h, 0)) === J(['', '', '', '', '']) && h['diet-m0-items'] === '' && F.mealItems(h, 0).items.length === 0 && F.totals(h).any === false);
  ok('a bad index changes nothing', F.removeItem(g, 0, 5) === null && F.updateItem(g, 0, -1, it('x', '', 1)) === null);

  ok('an item needs a name or a number', F.makeItem({ name: '  ', amount: '2' }) === null && F.makeItem({ name: 'Black coffee' }).cal === null && F.makeItem({ name: '', cal: '90' }).cal === 90);
  const mk = F.makeItem({ name: '  Chicken   breast ', amount: ' 6  oz ', p: '52.26', c: '', f: 'abc', cal: '-5' });
  ok('typed values are cleaned: spaces, 0.1 rounding, junk and negatives are blank', mk.name === 'Chicken breast' && mk.amount === '6 oz' && mk.p === 52.3 && mk.c === null && mk.f === null && mk.cal === null, J(mk));
  ok('a typed 0 is a real 0', F.makeItem({ name: 'Diet soda', cal: '0' }).cal === 0);
  ok('typed names and amounts are bounded', F.makeItem({ name: 'n'.repeat(500), amount: 'a'.repeat(500), cal: 1 }).name.length === F.ITEM_NAME_MAX && F.makeItem({ name: 'n', amount: 'a'.repeat(500), cal: 1 }).amount.length === F.ITEM_AMOUNT_MAX);
  let full = {};
  for (let n = 0; n < F.MAX_ITEMS; n++) full = apply(full, F.addItem(full, 1, it('Food ' + n, '', 1, 0, 0, 10)));
  ok('a meal holds ' + F.MAX_ITEMS + ' items and then says no (never a silent drop)', F.mealItems(full, 1).items.length === F.MAX_ITEMS && F.addItem(full, 1, it('One more', '', 1)) === null);
  ok('a long list still gives older copies a short row name ending "+ N more", with every item kept', full['diet-m1-name'].length <= F.ROW_NAME_MAX && / \+ \d+ more$/.test(full['diet-m1-name']) && F.mealItems(full, 1).items[F.MAX_ITEMS - 1].name === 'Food ' + (F.MAX_ITEMS - 1), full['diet-m1-name']);
  ok('...and its numbers are the whole list', full['diet-m1-p'] === String(F.MAX_ITEMS) && full['diet-m1-cal'] === String(F.MAX_ITEMS * 10));
}

console.log('\n3. an older copy of the app edits the row: nothing is lost');
{
  let d = {};
  d = apply(d, F.addItem(d, 1, it('Chicken bowl', '1 bowl', 50, 70, 15, 620)));
  d = apply(d, F.addItem(d, 1, it('Apple', '1 medium', null, 25, null, 95)));
  const listBefore = d['diet-m1-items'];

  const viaOld = olderCopyAddsFavorite(d, 1, { name: 'Protein shake', p: 40, c: 5, f: 2, cal: 200 });
  ok('control: the older copy changed the row and left the list key alone', viaOld['diet-m1-items'] === listBefore && viaOld['diet-m1-name'] === 'Chicken bowl + Apple + Protein shake' && viaOld['diet-m1-p'] === '90');
  const m = F.mealItems(viaOld, 1);
  ok('the favorite it added shows up as its own third item, with the right numbers', m.source === 'merged' && m.items.length === 3 && m.items[2].name === 'Protein shake' && m.items[2].p === 40 && m.items[2].c === 5 && m.items[2].f === 2 && m.items[2].cal === 200, J(m));
  ok('...and the first two items are untouched (amounts kept)', m.items[0].amount === '1 bowl' && m.items[1].name === 'Apple' && m.items[1].p === null);
  const sum = F.itemTotals(m.items), row = F.mealTotals(viaOld, 1);
  ok('the items add up to the stored row exactly', J(sum) === J(row), J(sum) + ' vs ' + J(row));
  const again = olderCopyAddsFavorite(viaOld, 1, { name: 'Protein shake', p: 40, c: 5, f: 2, cal: 200 });
  const m2 = F.mealItems(again, 1);
  ok('the same favorite twice on the older copy (it does not repeat the name): still one extra item, numbers doubled', m2.items.length === 3 && m2.items[2].name === 'Protein shake' && m2.items[2].p === 80 && m2.items[2].cal === 400 && J(F.itemTotals(m2.items)) === J(F.mealTotals(again, 1)), J(m2.items[2]));
  const fixed = apply(again, F.removeItem(again, 1, 2).patch);
  ok('removing that item on the new copy rewrites row and list together', F.mealItems(fixed, 1).source === 'items' && F.mealItems(fixed, 1).items.length === 2 && fixed['diet-m1-name'] === 'Chicken bowl + Apple' && fixed['diet-m1-p'] === '50');

  const dupName = olderCopyAddsFavorite(d, 1, { name: 'Apple', p: 0, c: 25, f: 0, cal: 95 });
  const m3 = F.mealItems(dupName, 1);
  ok('numbers grew but the name did not (a favorite already in the meal): the extra is its own item, named plainly', m3.items.length === 3 && m3.items[2].name === F.OTHER_DEVICE_NAME && m3.items[2].c === 25 && m3.items[2].cal === 95 && J(F.itemTotals(m3.items)) === J(F.mealTotals(dupName, 1)), J(m3.items[2]));

  const typedOver = Object.assign({}, d, { 'diet-m1-name': 'Burrito', 'diet-m1-p': '35', 'diet-m1-c': '60', 'diet-m1-f': '20', 'diet-m1-cal': '560' });
  const m4 = F.mealItems(typedOver, 1);
  ok('the row was typed over on the older copy (numbers went down, new name): the row wins, as one item', m4.source === 'legacy' && m4.stale === true && m4.items.length === 1 && m4.items[0].name === 'Burrito' && m4.items[0].cal === 560, J(m4));
  ok('...and the day total is what was typed', F.totals(typedOver).cal === 560 && F.totals(typedOver).p === 35);
  const lowered = Object.assign({}, d, { 'diet-m1-p': '30', 'diet-m1-cal': '800' });
  const m5 = F.mealItems(lowered, 1);
  ok('one number went DOWN on the older copy (same name, more calories): not "something was added"; the row wins and the total is the row', m5.source === 'legacy' && m5.items.length === 1 && m5.items[0].p === 30 && J(F.itemTotals(m5.items)) === J(F.mealTotals(lowered, 1)), J(m5));
  const cleared = Object.assign({}, d, { 'diet-m1-name': '', 'diet-m1-p': '', 'diet-m1-c': '', 'diet-m1-f': '', 'diet-m1-cal': '' });
  ok('the row was cleared on the older copy: the meal is empty (a stale list never brings food back)', F.mealItems(cleared, 1).items.length === 0 && F.totals(cleared).any === false);
  const onTop = apply(typedOver, F.addItem(typedOver, 1, it('Salsa', '', null, 4, null, 20)));
  ok('adding on the new copy after that builds on the row that won', F.mealItems(onTop, 1).source === 'items' && F.mealItems(onTop, 1).items.length === 2 && onTop['diet-m1-name'] === 'Burrito + Salsa' && onTop['diet-m1-cal'] === '580');

  let emptied = apply(d, F.removeItem(d, 1, 1).patch);
  emptied = apply(emptied, F.removeItem(emptied, 1, 0).patch);
  const refilled = olderCopyAddsFavorite(emptied, 1, { name: 'Tuna wrap', p: 30, c: 35, f: 9, cal: 340 });
  ok('an emptied meal refilled on the older copy reads as that one food', F.mealItems(refilled, 1).items.length === 1 && F.mealItems(refilled, 1).items[0].name === 'Tuna wrap' && F.mealItems(refilled, 1).items[0].cal === 340);

  for (const junk of ['{', '[]', '{"v":1}', '{"v":1,"s":"x","i":"y"}', '{"v":99,"s":["Chicken bowl + Apple","50","95","15","715"],"i":[{"n":"Future"}]}', 'null', '42', '{"v":1,"s":[],"i":[null,5,"x"]}']) {
    const bad = Object.assign({}, d, { 'diet-m1-items': junk });
    let res = null, threw = false;
    try { res = F.mealItems(bad, 1); } catch (_) { threw = true; }
    ok('a list this copy cannot read (' + junk.slice(0, 14) + ') falls back to the row as one item, without throwing', !threw && res && res.items.length === 1 && res.items[0].name === 'Chicken bowl + Apple' && res.items[0].cal === 715, threw ? 'threw' : J(res));
  }
  ok('white space or a trailing ".0" in the row is not a change', F.mealItems(Object.assign({}, d, { 'diet-m1-name': ' Chicken bowl  + Apple ', 'diet-m1-p': '50.0' }), 1).source === 'items');

  // A long meal: the older copy reads the row through mealOf(), which cuts the name to 80 characters before it joins " + Fav".
  const five = ['Greek yogurt with honey', 'Granola clusters', 'Blueberries fresh', 'Black coffee with oat milk', 'Scrambled eggs'];
  let b = {};
  five.forEach((n, k) => { b = apply(b, F.addItem(b, 0, it(n, k + ' cup', 10 + k, 20 + k, 2 + k, 100 + k * 10))); });
  ok('control: the five names joined are longer than the 80 characters an older copy keeps', five.join(' + ').length > 80, String(five.join(' + ').length));
  ok('the row name an older copy reads is never longer than it keeps (80), so it is never cut again there', F.ROW_NAME_MAX <= 80 && b['diet-m0-name'].length <= 80 && F.mealOf(b, 0).name === b['diet-m0-name'], b['diet-m0-name']);
  const longOld = olderCopyAddsFavorite(b, 0, { name: 'Banana', p: 1, c: 27, f: 0.3, cal: 105 });
  const lm = F.mealItems(longOld, 0);
  ok('an older copy adds a favorite to that long meal: every item is kept, whole, and the favorite is one more', lm.source === 'merged' && lm.items.length === 6 && J(lm.items.slice(0, 5).map((x) => x.name)) === J(five) && lm.items[3].amount === '3 cup' && lm.items[5].name === 'Banana' && lm.items[5].cal === 105, J(lm));
  ok('...and they add up to the row', J(F.itemTotals(lm.items)) === J(F.mealTotals(longOld, 0)), J(F.itemTotals(lm.items)) + ' vs ' + J(F.mealTotals(longOld, 0)));
  const toast = apply(longOld, F.addItem(longOld, 0, it('Toast', '1 slice', 3, 15, 1, 80)));
  ok('...so the next add here writes all seven foods back, none lost', F.mealItems(toast, 0).source === 'items' && J(F.mealItems(toast, 0).items.map((x) => x.name)) === J(five.concat(['Banana', 'Toast'])), J(F.mealItems(toast, 0).items.map((x) => x.name)));
  // A list written with a longer row name (as the first build of the list did, up to 120): the older copy cut it to 80.
  const wide = apply(b, (() => { const doc = JSON.parse(b['diet-m0-items']); doc.s[0] = five.join(' + '); return { 'diet-m0-name': five.join(' + '), 'diet-m0-items': JSON.stringify(doc) }; })());
  ok('control: that row reads as the list before the older copy touches it', F.mealItems(wide, 0).source === 'items' && F.mealItems(wide, 0).items.length === 5);
  const wideOld = olderCopyAddsFavorite(wide, 0, { name: 'Banana', p: 1, c: 27, f: 0.3, cal: 105 });
  ok('control: the older copy really cut the long name ("...Black coffee wi + Banana")', wideOld['diet-m0-name'].length < five.join(' + ').length && / \+ Banana$/.test(wideOld['diet-m0-name']) && wideOld['diet-m0-name'].indexOf('Scrambled') < 0, wideOld['diet-m0-name']);
  const wm = F.mealItems(wideOld, 0);
  ok('a row that is the old name cut to 80 plus " + Fav" is still growth: the five items are kept and Banana is the sixth', wm.source === 'merged' && wm.items.length === 6 && J(wm.items.slice(0, 5).map((x) => x.name)) === J(five) && wm.items[5].name === 'Banana' && J(F.itemTotals(wm.items)) === J(F.mealTotals(wideOld, 0)), J(wm));
}

console.log('\n4. totals: subtotal per meal, the day against the row, blank vs zero');
{
  let d = {};
  d = apply(d, F.addItem(d, 0, it('Eggs', '3 large', 18.1, 1.2, 15, 215)));
  d = apply(d, F.addItem(d, 0, it('Toast', '2 slices', 6.2, 30, 2, 160)));
  d = apply(d, F.addItem(d, 2, it('Black coffee', '', null, null, null, null)));
  d = apply(d, F.addItem(d, 3, it('Whey', '1 scoop', 24.4, null, null, null)));
  d = apply(d, F.addItem(d, 3, it('Diet soda', '', null, null, null, 0)));
  ok('meal subtotal = the sum of its items (0.1 + 0.2 never shows as 0.30000000000000004)', J(F.mealTotals(d, 0)) === J({ p: 24.3, c: 31.2, f: 17, cal: 375, any: true }) && d['diet-m0-p'] === '24.3', J(F.mealTotals(d, 0)));
  ok('a field no item has stays blank in the row', d['diet-m3-c'] === '' && d['diet-m3-f'] === '' && d['diet-m3-p'] === '24.4');
  ok('a typed 0 is written as 0 (a logged zero-calorie drink)', d['diet-m3-cal'] === '0');
  ok('a name-only item makes a row with a name and no numbers', J(rowOf(d, 2)) === J(['Black coffee', '', '', '', '']) && F.mealTotals(d, 2).any === false);
  const coffee = F.mealItems(d, 2).items[0], whey = F.mealItems(d, 3).items[0];
  ok('blank numbers read back from the stored list as blank, every one of them (never a 0 that was not typed)', J([coffee.p, coffee.c, coffee.f, coffee.cal]) === J([null, null, null, null]) && J([whey.c, whey.f, whey.cal]) === J([null, null, null]) && F.mealItems(d, 3).items[1].cal === 0, J([coffee, whey]));
  const more = apply(d, F.addItem(d, 2, it('Cream', '1 tbsp', null, null, 5, null)));
  ok('...so a later add in that meal still leaves the never-typed numbers blank in the row', J(rowOf(more, 2)) === J(['Black coffee + Cream', '', '', '5', '']), J(rowOf(more, 2)));
  const t = F.totals(d);
  ok('the day total is every meal\'s row', t.p === 48.7 && t.c === 31.2 && t.f === 17 && t.cal === 375 && t.any === true, J(t));
  const all = [0, 1, 2, 3].reduce((acc, i) => acc.concat(F.mealItems(d, i).items), []);
  ok('...which is the sum of every item on the day', J(F.itemTotals(all)) === J(t), J(F.itemTotals(all)));
  ok('progress against a target still reads the same totals', F.progress(t.p, 180).left === 131.3 && F.progress(t.cal, 300).over === true);
  ok('an unnamed item (numbers only) is not put in the row name', apply({}, F.addItem({}, 0, it('', '', 10, null, null, 90)))['diet-m0-name'] === '' && apply({}, F.addItem({}, 0, it('', '', 10, null, null, 90)))['diet-m0-cal'] === '90');
  const twice = apply(apply({}, F.addItem({}, 0, it('Banana', '', 1, 27, 0.3, 105))), F.addItem(apply({}, F.addItem({}, 0, it('Banana', '', 1, 27, 0.3, 105))), 0, it('Banana', '', 1, 27, 0.3, 105)));
  ok('the same food twice is two items; the row name says it once', F.mealItems(twice, 0).items.length === 2 && twice['diet-m0-name'] === 'Banana' && twice['diet-m0-cal'] === '210');
}

console.log('\n5. the list tools: move, undo, recent, same as yesterday, favorites');
{
  let d = {};
  d = apply(d, F.addItem(d, 0, it('Eggs', '', 18, 1, 15, 215)));
  d = apply(d, F.addItem(d, 0, it('Bagel', '', 10, 55, 2, 280)));
  const mv = apply(d, F.moveItem(d, 0, 1, 1));
  ok('moving an item to another meal takes it out of one and into the other', F.mealItems(mv, 0).items.length === 1 && F.mealItems(mv, 1).items[0].name === 'Bagel' && mv['diet-m0-cal'] === '215' && mv['diet-m1-cal'] === '280' && F.totals(mv).cal === F.totals(d).cal);
  ok('moving to the same meal or a bad meal changes nothing', F.moveItem(d, 0, 1, 0) === null && F.moveItem(d, 0, 1, 9) === null && F.moveItem(d, 0, 7, 1) === null);
  const rm = F.removeItem(d, 0, 0);
  const undone = apply(apply(d, rm.patch), F.insertItem(apply(d, rm.patch), 0, 0, rm.removed));
  ok('undo puts a removed item back where it was', J(F.mealItems(undone, 0).items) === J(F.mealItems(d, 0).items) && J(rowOf(undone, 0)) === J(rowOf(d, 0)));

  const prev = apply(legacy(null, ['Chicken bowl', '50', '70', '15', '620']), F.addItem({}, 0, it('Oats', '80 g', 10, 54, 6, 300)));
  const today = apply({}, F.addItem({}, 1, it('Burger', '', 35, 40, 30, 600)));
  const cp = F.copyDayItems(prev, today);
  const after = apply(today, cp.patch);
  ok('same as yesterday fills EMPTY meals only (breakfast copied, lunch kept)', cp.meals === 1 && F.mealItems(after, 0).items[0].name === 'Oats' && F.mealItems(after, 0).items[0].amount === '80 g' && F.mealItems(after, 1).items[0].name === 'Burger');
  const cp2 = F.copyDayItems(legacy(['Old oats', '10', '', '', '300']), {});
  ok('...and an old single-row day copies as one item, row and list both written', cp2.meals === 1 && cp2.patch['diet-m0-name'] === 'Old oats' && cp2.patch['diet-m0-cal'] === '300' && F.mealItems(cp2.patch, 0).source === 'items');
  ok('nothing to copy from an empty day', F.copyDayItems({}, {}).meals === 0 && Object.keys(F.copyDayItems({}, {}).patch).length === 0);

  const pages = [
    { dk: '2026-11-25', data: legacy(['Eggs and oatmeal', '38', '52', '18', '522']) },
    { dk: '2026-11-27', data: apply(apply({}, F.addItem({}, 1, it('Chicken bowl', '1 bowl', 50, 70, 15, 620))), F.addItem({}, 3, it('Greek yogurt', '170 g', 17, 6, 0.7, 100))) },
    { dk: '2026-11-28', data: apply({}, F.addItem({}, 0, it('greek yogurt', '340 g', 34, 12, 1.4, 200))) },
    { dk: 'bad', data: legacy(['Nope', '1', '', '', '']) },
    { dk: '2026-11-26', deleted: true, data: legacy(['Deleted day', '1', '', '', '']) },
    null,
  ];
  const rec = F.recentItems(pages, { limit: 10 });
  ok('recent foods: newest day first, one entry per name (any case), the newest numbers', J(rec.map((x) => x.name)) === J(['greek yogurt', 'Chicken bowl', 'Eggs and oatmeal']) && rec[0].amount === '340 g' && rec[0].cal === 200, J(rec.map((x) => x.name)));
  ok('recent foods skip deleted pages, bad dates and the limit is kept', !rec.some((x) => /Nope|Deleted/.test(x.name)) && F.recentItems(pages, { limit: 2 }).length === 2 && F.recentItems(null).length === 0);
  ok('recent foods can leave out names that are already favorites', J(F.recentItems(pages, { limit: 10, exclude: ['GREEK YOGURT'] }).map((x) => x.name)) === J(['Chicken bowl', 'Eggs and oatmeal']));

  const fav = F.normalizeFav({ name: 'Protein shake', p: 40, c: 5, f: 0, cal: 200 });
  const fi = F.favToItem(fav);
  ok('a favorite becomes an item; a 0 it never had a number for is blank', fi.name === 'Protein shake' && fi.p === 40 && fi.f === null && fi.cal === 200);
  const back = F.itemToFav(it('Greek yogurt', '170 g', 17, 6, 0.7, 100));
  ok('an item saves as a favorite (name + numbers); the old favorites list shape is unchanged', J(F.upsertFav([], back)) === J([{ name: 'Greek yogurt', p: 17, c: 6, f: 0.7, cal: 100 }]));
  ok('the older copy\'s own row tools are still there (it keeps running during the rollout)', typeof F.addToMeal === 'function' && typeof F.copyDay === 'function' && F.addToMeal(F.mealOf({}, 0), fav).name === 'Protein shake');
}

console.log('\n6. search and scan add an item, not a joined name');
{
  const food = { name: 'Skyr Vanilla', brand: 'Acme', label: '150 g', p: 17.4, c: 8.1, f: 0, cal: 100 };
  const one = S.toItem(food, 1), two = S.toItem(food, 2);
  ok('one serving: brand + name, the serving as the amount, the label\'s numbers', one.name === 'Acme Skyr Vanilla' && one.amount === '150 g' && one.p === 17.4 && one.cal === 100, J(one));
  ok('two servings: the amount says so and every number doubles (the name is not changed)', two.name === 'Acme Skyr Vanilla' && two.amount === '2 × 150 g' && two.p === 34.8 && two.c === 16.2 && two.cal === 200, J(two));
  ok('a nutrient the label does not list (0) is blank, not a typed zero', one.f === null);
  let d = legacy(['Eggs', '12', '1', '10', '140']);
  d = apply(d, F.addItem(d, 0, F.makeItem(two)));
  const longFood = { name: 'Organic Whole Grain Steel Cut Oatmeal With Maple Brown Sugar And Flax Seeds Family Size', brand: 'A Very Long Brand Name Indeed Co', label: '1 packet (43 g)', p: 4, c: 32, f: 2, cal: 160 };
  for (let n = 0; n < 4; n++) d = apply(d, F.addItem(d, 0, F.makeItem(S.toItem(longFood, 1))));
  const m = F.mealItems(d, 0);
  ok('five scans into a meal that already had a row: six items, each whole (nothing cut at 120 characters)', m.items.length === 6 && m.items[1].amount === '2 × 150 g' && m.items[5].name === F.makeItem(S.toItem(longFood, 1)).name && m.items[5].name.length > 60, J(m.items.map((x) => x.name.length)));
  ok('a mis-scan comes out on its own, and the numbers go back', (() => { const r = apply(d, F.removeItem(d, 0, 5).patch); return F.mealItems(r, 0).items.length === 5 && F.mealTotals(r, 0).cal === F.mealTotals(d, 0).cal - 160; })());
  ok('a food with no numbers at all still cannot be added by search', F.makeItem(S.toItem({ name: '', brand: '', label: '1', p: 0, c: 0, f: 0, cal: 0 }, 1)) === null);
}

console.log('\n7. adaptive calories and the export read the same rows');
{
  const DAYS = Array.from({ length: 24 }, (_, i) => '2026-10-' + String(i + 1).padStart(2, '0'));
  const itemPages = DAYS.map((dk, i) => {
    let d = { 'bm-wt': String(Math.round((180 - i / 7) * 10) / 10) };
    d = apply(d, F.addItem(d, 0, it('Breakfast food', '', 40, 100, 30, 1000)));
    d = apply(d, F.addItem(d, 2, it('Dinner food', '', 60, 90, 35, 1000)));
    return { id: i + 1, dk, data: d };
  });
  const rowPages = DAYS.map((dk, i) => ({ id: i + 1, dk, data: Object.assign({ 'bm-wt': String(Math.round((180 - i / 7) * 10) / 10) }, legacy(['Breakfast food', '40', '100', '30', '1000'], null, ['Dinner food', '60', '90', '35', '1000'])) }));
  const a = A.intakeSeries(itemPages, F.totals), b = A.intakeSeries(rowPages, F.totals);
  ok('the calorie series from item days equals the series from old-row days', a.length === 24 && J(a) === J(b) && a[0].cal === 2000);
  const est = A.estimate(a, H.weightSeries(itemPages), '2026-10-25');
  ok('...so the maintenance estimate is the same number (and it is a real estimate, not "not enough data")', est.ok === true && est.maintenance > 1000 && J(est) === J(A.estimate(b, H.weightSeries(rowPages), '2026-10-25')), J(est).slice(0, 160));
  const rows = X.foodRows(itemPages.slice(0, 1));
  ok('the food CSV still has one row per logged meal, with the joined name and the totals', rows.length === 2 && rows[0].meal === 'Breakfast' && rows[0].name === 'Breakfast food' && rows[0].cal === 1000 && rows[1].meal === 'Dinner' && rows[1].p === 60, J(rows));
  const built = X.buildExport({ [X.KEYS.pages]: JSON.stringify(itemPages.slice(0, 1)) }, new Date(2026, 9, 25));
  ok('the JSON download carries the item list with the page (nothing extra to back up)', JSON.stringify(built).indexOf('diet-m0-items') > 0 && JSON.stringify(built).indexOf('Breakfast food') > 0);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
