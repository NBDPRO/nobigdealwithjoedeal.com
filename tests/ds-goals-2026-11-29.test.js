#!/usr/bin/env node
/**
 * tests/ds-goals-2026-11-29.test.js
 *
 * Persistent goals (audit 2026-11-29, expansion 4): this month's Big 3, the 90-day vision and the long-term why live in one
 * store (docs/pro/daily-success/js/goals-logic.js), carry forward to every new day and month, and get a first-of-month
 * review. Drives the pure rules with tables, then runs goals-ui.js in a vm against fake storage for the two things only the
 * screen half does: taking old page values in without touching the pages, and escaping what it draws.
 *
 * Run: node tests/ds-goals-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const G = require(path.join(DIR, 'goals-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const page = (dk, data, extra) => Object.assign({ id: 'p' + dk + (extra && extra.suf ? '-' + extra.suf : ''), dk, suf: 1, name: '', data: data || {} }, extra || {});
const B3 = (fin, phys, pers) => ({ fin: fin || '', phys: phys || '', pers: pers || '' });

console.log('\nA. dates');
[['2026-11-29', true], ['2026-02-28', true], ['2024-02-29', true], ['2026-02-29', false], ['2026-02-30', false], ['2026-13-01', false], ['2026-1-01', false], ['', false], [null, false], ['2026-11-29T10:00', false]]
  .forEach(([dk, want]) => ok('isDk(' + JSON.stringify(dk) + ') is ' + want, G.isDk(dk) === want));
[['2026-11', true], ['2026-00', false], ['2026-13', false], ['2026-1', false], ['26-11', false]].forEach(([ym, want]) => ok('isYm(' + JSON.stringify(ym) + ') is ' + want, G.isYm(ym) === want));
[['2026-11', 1, '2026-12'], ['2026-12', 1, '2027-01'], ['2026-01', -1, '2025-12'], ['2026-03', -14, '2025-01'], ['2026-11', 0, '2026-11'], ['nope', 1, '']]
  .forEach(([ym, n, want]) => ok('addMonths(' + ym + ', ' + n + ') = ' + JSON.stringify(want), G.addMonths(ym, n) === want, G.addMonths(ym, n)));
ok('monthLabel: long, short, and nothing for a bad month', G.monthLabel('2026-11') === 'November 2026' && G.monthLabel('2026-01', true) === 'January' && G.monthLabel('x') === '');

console.log('\nB. the store is never trusted');
{
  const blank = { v: 1, vision: { text: '', dk: '', at: 0 }, why: { text: '', at: 0 }, months: {} };
  [null, undefined, 7, 'x', [], { months: [] }, { months: { 'bad': { big3: { fin: 'x' } } } }, { vision: 'x', why: 4 }].forEach((raw) => ok('normalize(' + JSON.stringify(raw) + ') is the empty store', eq(G.normalize(raw), blank), G.normalize(raw)));
  const n = G.normalize({
    vision: { text: '  Own the roof market \r\nby March  ', dk: '2026-09-01', at: 5 }, why: { text: 'Family', at: 'x' },
    months: {
      '2026-11': { big3: { fin: 'Close 12', phys: 4, pers: '   ' }, at: 9, review: { marks: { fin: 'hit', phys: 'nope', pers: 'miss' }, note: 'n'.repeat(5000), at: 3 } },
      '2026-10': { big3: {}, at: 0 },                          // nothing in it: dropped
      '2026-09': { big3: {}, at: 4 },                          // cleared by hand: kept
      '2026-08': { big3: { fin: 'x' }, review: { marks: {}, note: 'no stamp' } },
    },
  });
  ok('text: line ends unified, trailing space dropped, non-text coerced, blank lines dropped', n.vision.text === '  Own the roof market \nby March' && eq(n.months['2026-11'].big3, B3('Close 12', '4', '')), n);
  ok('a bad stamp is 0', n.why.at === 0);
  ok('review: unknown marks blanked, the note capped at ' + G.MAX_NOTE, eq(n.months['2026-11'].review.marks, { fin: 'hit', phys: '', pers: 'miss' }) && n.months['2026-11'].review.note.length === G.MAX_NOTE);
  ok('a review with no stamp is not a review', n.months['2026-08'].review === null);
  ok('an empty month that was never edited is dropped; one cleared by hand is kept', !('2026-10' in n.months) && n.months['2026-09'].at === 4);
  ok('a vision start day survives only with a vision', G.normalize({ vision: { text: '', dk: '2026-09-01' } }).vision.dk === '' && n.vision.dk === '2026-09-01');
  ok('a long text is capped at ' + G.MAX_TEXT, G.normalize({ why: { text: 'w'.repeat(9000) } }).why.text.length === G.MAX_TEXT);
  const many = {}; for (let i = 0; i < 130; i++) many[G.addMonths('2010-01', i)] = { big3: { fin: 'x' } };
  const kept = Object.keys(G.normalize({ months: many }).months);
  ok('more than ten years of months: the newest 120 are kept', kept.length === 120 && kept[0] === G.addMonths('2010-01', 10));
}

console.log('\nC. what the old day pages hold');
{
  const pages = [
    page('2026-11-20', { 'g-fin': 'Close 12 (final)', 'g-vis': 'Vision B', 'g-why': 'Kids' }),
    page('2026-11-03', { 'g-fin': 'Close 10', 'g-phys': 'Bench 275', 'g-vis': 'Vision A' }),
    page('2026-11-21', { 'g-vis': 'Vision B', 'g-pers': '   ' }),
    page('2026-10-05', { 'g-fin': 'Oct money', 'g-pers': 'Read 2 books', 'g-why': 'Kids' }),
    page('2026-11-25', { 'g-fin': 'DELETED PAGE' }, { deleted: true }),
    page('2026-11-31', { 'g-fin': 'NOT A DAY' }),
    page('2026-11-03', { 'g-phys': 'Bench 285 (second entry)' }, { suf: 2 }),
    null,
  ];
  const f = G.fromPages(pages);
  ok('per month: the latest non-empty line wins, line by line', eq(f.months['2026-11'], B3('Close 12 (final)', 'Bench 285 (second entry)', '')) && eq(f.months['2026-10'], B3('Oct money', '', 'Read 2 books')), f.months);
  ok('deleted pages and impossible dates are ignored', !JSON.stringify(f).includes('DELETED') && !JSON.stringify(f).includes('NOT A DAY'));
  ok('the vision is the latest wording, dated from the first day of that wording', eq(f.vision, { text: 'Vision B', dk: '2026-11-20' }), f.vision);
  ok('the why is the latest one, dated from its first day', eq(f.why, { text: 'Kids', dk: '2026-10-05' }), f.why);
  ok('no pages, or junk: nothing', eq(G.fromPages(null), { months: {}, vision: { text: '', dk: '' }, why: { text: '', dk: '' } }) && eq(G.fromPages('x').months, {}));
}

console.log('\nD. absorbing pages into the store');
{
  const pages = [page('2026-10-05', { 'g-fin': 'Oct money', 'g-vis': 'Vision A', 'g-why': 'Kids' }), page('2026-11-03', { 'g-fin': 'Nov money', 'g-phys': 'Bench 275' })];
  const before = JSON.stringify(pages);
  const a = G.absorb(null, pages);
  ok('the first run takes every month, the vision and the why, unstamped', a.changed && eq(a.store.months['2026-10'].big3, B3('Oct money')) && eq(a.store.months['2026-11'].big3, B3('Nov money', 'Bench 275')) &&
    a.store.months['2026-11'].at === 0 && eq(a.store.vision, { text: 'Vision A', dk: '2026-10-05', at: 0 }) && a.store.why.text === 'Kids', a.store);
  ok('the pages themselves are not touched', JSON.stringify(pages) === before);
  ok('running it again changes nothing', G.absorb(a.store, pages).changed === false && eq(G.absorb(a.store, pages).store, a.store));
  // a hand edit is never replaced by a page value
  let s = G.setBig3(a.store, '2026-11', { fin: 'Hand-set money' }, 1000);
  s = G.setVision(s, 'Hand vision', 1000, '2026-11-10');
  s = G.setWhy(s, 'Hand why', 1000);
  const later = pages.concat([page('2026-11-28', { 'g-fin': 'Typed on an old phone', 'g-vis': 'Old phone vision', 'g-why': 'Old phone why' }), page('2026-09-02', { 'g-pers': 'Sept, arrived late' })]);
  const b = G.absorb(s, later);
  ok('a hand-edited month, vision and why keep their text', b.store.months['2026-11'].big3.fin === 'Hand-set money' && b.store.vision.text === 'Hand vision' && b.store.why.text === 'Hand why', b.store);
  ok('a month the store did not have yet is still taken in', b.changed && eq(b.store.months['2026-09'].big3, B3('', '', 'Sept, arrived late')));
  // a month only ever taken from pages follows the pages
  const c = G.absorb(a.store, pages.concat([page('2026-10-20', { 'g-fin': 'Oct money v2' })]));
  ok('a month that was only ever read from pages follows a newer page', c.changed && c.store.months['2026-10'].big3.fin === 'Oct money v2');
  const withReview = G.saveReview(a.store, '2026-10', { marks: { fin: 'hit' }, note: 'ok' }, 2000);
  ok('a reviewed month is the record of what was reviewed: later page text does not rewrite it', G.absorb(withReview, pages.concat([page('2026-10-25', { 'g-fin': 'rewritten' })])).store.months['2026-10'].big3.fin === 'Oct money');
}

console.log('\nE. carry forward');
{
  const s = G.normalize({ months: { '2026-08': { big3: B3('Aug fin', 'Aug phys', 'Aug pers') }, '2026-10': { big3: B3('Oct fin') }, '2027-01': { big3: B3('Jan fin') } } });
  [
    ['2026-10', { own: true, carriedFrom: null, empty: false, fin: 'Oct fin' }, 'a month with its own Big 3 shows it'],
    ['2026-11', { own: false, carriedFrom: '2026-10', empty: false, fin: 'Oct fin' }, 'the next month carries it'],
    ['2026-12', { own: false, carriedFrom: '2026-10', empty: false, fin: 'Oct fin' }, 'and the month after (the latest earlier month, not an older one)'],
    ['2026-09', { own: false, carriedFrom: '2026-08', empty: false, fin: 'Aug fin' }, 'a gap month carries the month before it'],
    ['2026-07', { own: false, carriedFrom: null, empty: true, fin: '' }, 'nothing earlier: empty, never a LATER month'],
    ['2027-02', { own: false, carriedFrom: '2027-01', empty: false, fin: 'Jan fin' }, 'across the year end'],
  ].forEach(([ym, want, label]) => { const b = G.big3For(s, ym); ok(label + ' (' + ym + ')', b.own === want.own && b.carriedFrom === want.carriedFrom && b.empty === want.empty && b.big3.fin === want.fin, b); });
  const cleared = G.setBig3(s, '2026-11', B3('', '', ''), 500);
  ok('a month cleared by hand stays empty (it does not snap back to last month)', eq(G.big3For(cleared, '2026-11'), { ym: '2026-11', big3: B3(), own: true, carriedFrom: null, empty: true }), G.big3For(cleared, '2026-11'));
  ok('...and the month after it is empty too, not older goals', G.big3For(cleared, '2026-12').empty === true && G.big3For(cleared, '2026-12').carriedFrom === null);
  const got = G.big3For(s, '2026-11'); got.big3.fin = 'mutated';
  ok('the result is a copy: changing it does not change the store', s.months['2026-10'].big3.fin === 'Oct fin');
}

console.log('\nF. setting a month');
{
  const s = G.normalize({ months: { '2026-10': { big3: B3('Oct fin', 'Oct phys', 'Oct pers'), review: { marks: { fin: 'hit' }, note: 'x', at: 7 } } } });
  const n = G.setBig3(s, '2026-11', { fin: 'Nov fin' }, 1234);
  ok('changing one line of a carried month keeps the other two lines', eq(n.months['2026-11'].big3, B3('Nov fin', 'Oct phys', 'Oct pers')) && n.months['2026-11'].at === 1234, n.months['2026-11']);
  ok('the month it was carried from is unchanged, review included', eq(n.months['2026-10'], s.months['2026-10']));
  ok('the input store is not mutated', !('2026-11' in s.months));
  ok('editing a reviewed month keeps its review', G.setBig3(s, '2026-10', { pers: 'New pers' }, 9).months['2026-10'].review.note === 'x');
  ok('a bad month is refused', eq(G.setBig3(s, 'nope', { fin: 'x' }, 9), s));
  ok('a non-text value in the patch is ignored', G.setBig3(s, '2026-10', { fin: null, phys: 5 }, 9).months['2026-10'].big3.fin === 'Oct fin');
}

console.log('\nG. the 90-day vision');
{
  let s = G.setVision(null, 'Run 3 crews', 100, '2026-09-01');
  ok('a first vision starts the 90 days that day', eq(s.vision, { text: 'Run 3 crews', dk: '2026-09-01', at: 100 }));
  s = G.setVision(s, 'Run three crews', 200, '2026-10-15');
  ok('fixing the wording keeps the clock', s.vision.dk === '2026-09-01' && s.vision.text === 'Run three crews' && s.vision.at === 200);
  ok('restart starts it again today', G.setVision(s, 'Run three crews', 300, '2026-10-15', true).vision.dk === '2026-10-15');
  ok('clearing it drops the start day', eq(G.setVision(s, '   ', 300, '2026-10-15').vision, { text: '', dk: '', at: 300 }));
  [
    ['2026-09-01', { day: 1, left: 89, over: false }],
    ['2026-11-29', { day: 90, left: 0, over: false }],
    ['2026-11-30', { day: 91, left: 0, over: true }],
  ].forEach(([today, want]) => { const c = G.visionClock(s, today); ok('on ' + today + ': day ' + want.day + ', ' + want.left + ' left, over ' + want.over, c && c.day === want.day && c.left === want.left && c.over === want.over && c.of === 90 && c.endDk === '2026-11-29', c); });
  ok('a start day after today (a clock change) gives no count', G.visionClock(s, '2026-08-31') === null);
  ok('no vision, no clock', G.visionClock(G.normalize(null), '2026-11-29') === null && G.visionClock(null, '2026-11-29') === null);
  // across both daylight-saving changes the count stays whole days
  const dst = G.setVision(null, 'x', 1, '2026-03-01');
  ok('the count is whole days across a daylight-saving change', G.visionClock(dst, '2026-03-15').day === 15 && G.visionClock(G.setVision(null, 'x', 1, '2026-10-25'), '2026-11-08').day === 15);
}

console.log('\nH. older wording still on the pages');
{
  const pages = [page('2026-11-03', { 'g-fin': 'Close 10', 'g-vis': 'Vision A' }), page('2026-11-20', { 'g-fin': 'Close 12', 'g-vis': 'Vision B' }), page('2026-11-22', { 'g-fin': 'Close 10' }), page('2026-10-05', { 'g-fin': 'Oct money', 'g-why': 'Kids' })];
  let s = G.absorb(null, pages).store;                              // fin: 'Close 10' (the 22nd), vision B, why Kids
  ok('wording the store does not show is listed, newest first, with its day', eq(G.variants(pages, s, '2026-11').map((v) => [v.key, v.text, v.dk]), [['fin', 'Close 12', '2026-11-20'], ['vision', 'Vision A', '2026-11-03']]), G.variants(pages, s, '2026-11'));
  ok('another month lists its own lines only', eq(G.variants(pages, s, '2026-10').map((v) => v.key), ['vision']));
  s = G.setBig3(s, '2026-11', { fin: 'Close 15' }, 9);
  ok('after a hand edit both page wordings are still reachable', eq(G.variants(pages, s, '2026-11').filter((v) => v.key === 'fin').map((v) => v.text), ['Close 10', 'Close 12']));
}

console.log('\nI. the first-of-month review is asked for');
{
  const s = G.normalize({ months: { '2026-10': { big3: B3('Oct fin') } } });
  [
    ['2026-11-01', s, { ym: '2026-10', due: true }, 'on the 1st, for the month just finished'],
    ['2026-11-20', s, { ym: '2026-10', due: true }, 'still on the 20th'],
    ['2026-12-01', s, { ym: '2026-11', due: true }, 'the next month: for the carried goals of November'],
    ['2026-10-15', s, { ym: '2026-09', due: false }, 'not for a month that had no goals'],
    ['2026-11-01', G.normalize(null), { ym: '2026-10', due: false }, 'not when nothing was ever set'],
    ['2027-01-01', G.normalize({ months: { '2026-12': { big3: B3('Dec') } } }), { ym: '2026-12', due: true }, 'January asks about December'],
    ['2026-11-01', G.saveReview(s, '2026-10', { marks: {}, note: '' }, 5), { ym: '2026-10', due: false }, 'not once it is saved (even with nothing marked)'],
    ['nope', s, { ym: '', due: false }, 'a bad date asks nothing'],
  ].forEach(([today, store, want, label]) => { const d = G.reviewDue(store, today); ok(label, d.ym === want.ym && d.due === want.due, d); });
}

console.log('\nJ. saving a review');
{
  const s = G.normalize({ months: { '2026-10': { big3: B3('Oct fin', 'Oct phys') } } });
  const r = G.saveReview(s, '2026-11', { marks: { fin: 'hit', phys: 'part', pers: 'hit' }, note: 'Good month' }, 777);
  ok('the reviewed month now owns the lines it was showing', eq(r.months['2026-11'].big3, B3('Oct fin', 'Oct phys')) && r.months['2026-11'].at === 777 && G.big3For(r, '2026-11').own);
  ok('marks and the note are stored with the time', eq(r.months['2026-11'].review, { marks: { fin: 'hit', phys: 'part', pers: 'hit' }, note: 'Good month', at: 777 }));
  ok('the score counts only lines that have text', eq(G.score(r.months['2026-11'].big3, r.months['2026-11'].review), { hit: 1, part: 1, miss: 0, rated: 2, of: 2 }));
  ok('an unrated month scores 0 of its lines', eq(G.score(B3('a', 'b', 'c'), null), { hit: 0, part: 0, miss: 0, rated: 0, of: 3 }));
  ok('saving again keeps the first edit stamp and replaces the review', (() => { const again = G.saveReview(G.setBig3(r, '2026-11', { fin: 'x' }, 800), '2026-11', { marks: { fin: 'miss' } }, 900); return again.months['2026-11'].at === 800 && again.months['2026-11'].review.marks.fin === 'miss' && again.months['2026-11'].review.at === 900; })());
  ok('a bad month is refused', eq(G.saveReview(s, '2026-13', {}, 1), s));
}

console.log('\nK. what happened in a month');
{
  const floors = [{ id: 'a', label: 'Sleep' }, { id: 'b', label: 'Workout' }];
  const metAll = { 'floormet-a': '1', 'floormet-b': '1' };
  const pages = [
    page('2026-11-02', Object.assign({ 'l-win': 'Closed Smith roof' }, metAll)),          // Monday
    page('2026-11-03', { 'floormet-a': '1' }),
    page('2026-11-03', { 'floormet-b': '1', 'l-win': 'Second entry win' }, { suf: 2 }),     // same day: floors merge
    page('2026-11-08', metAll),                                                            // Sunday, met
    page('2026-11-10', { 'floormet-a': '1', 'l-win': '   ' }),
    page('2026-10-31', metAll), page('2026-12-01', metAll),                                // other months
  ];
  const sessions = [{ date: '2026-11-02', finishedAt: 5 }, { date: '2026-11-09', finishedAt: 5 }, { date: '2026-11-12' }, { date: '2026-11-13', finishedAt: 5, deleted: true }, { date: '2026-10-30', finishedAt: 5 }];
  const weights = [{ dk: '2026-11-20', lbs: 208 }, { dk: '2026-11-01', lbs: 212.4 }, { dk: '2026-10-28', lbs: 215 }];
  const weeks = { '2026-11-01': { pct: 80, fullDays: 5, scary: 'Call the bank' }, '2026-11-08': { pct: 90, fullDays: 6, scary: 'Fire the sub', lastDone: true }, '2026-11-15': { scary: '', lastDone: false }, '2026-12-06': { lastDone: true } };
  const st = G.monthStats({ ym: '2026-11', todayDk: '2026-12-05', pages, floors, sessions, weights, weeks });
  ok('a finished month is whole: 30 days, 25 workdays (5 Sundays)', st.from === '2026-11-01' && st.to === '2026-11-30' && st.days === 30 && st.floors.workdays === 25, st);
  ok('days logged counts days, not entries', st.logged === 4);
  ok('full days: every floor met, entries of one day merged, a met Sunday counts', st.floors.fullDays === 3, st.floors);
  ok('each floor is counted over workdays only', eq(st.floors.rows, [{ label: 'Sleep', hit: 3, of: 25 }, { label: 'Workout', hit: 2, of: 25 }]), st.floors.rows);
  ok('workouts: finished, not deleted, in the month', st.workouts === 2);
  ok('weight: first to last weigh-in of the month', eq(st.weight, { start: 212.4, end: 208, change: -4.4, count: 2 }), st.weight);
  ok('weekly reviews of the month, each hard thing marked by the NEXT review', eq(st.weeks.map((w) => [w.dk, w.scary, w.scaryDone]), [['2026-11-01', 'Call the bank', true], ['2026-11-08', 'Fire the sub', false], ['2026-11-15', '', null]]) && eq(st.hard, { set: 2, done: 1 }), st.weeks);
  ok('wins: newest first, blanks dropped', eq(st.wins, [{ dk: '2026-11-03', text: 'Second entry win' }, { dk: '2026-11-02', text: 'Closed Smith roof' }]), st.wins);
  ok('the rows the review shows', eq(G.statLines(st), [
    { label: 'Days logged', value: '4 of 30' }, { label: 'Every floor met', value: '3 days (25 workdays)' }, { label: 'Workouts', value: '2' },
    { label: 'Weight', value: '212.4 → 208.0 lb (down 4.4)' }, { label: 'Weekly reviews', value: '3 saved · hard things done 1 of 2' }]), G.statLines(st));
  const mid = G.monthStats({ ym: '2026-11', todayDk: '2026-11-10', pages, floors, sessions, weights, weeks });
  ok('the current month stops at today', mid.to === '2026-11-10' && mid.days === 10 && mid.floors.workdays === 8 && mid.workouts === 2 && mid.weight.change === null, mid);
  const future = G.monthStats({ ym: '2027-03', todayDk: '2026-11-10', pages, floors, sessions, weights, weeks });
  ok('a month that has not started has nothing', future.days === 0 && eq(G.statLines(future), []));
  ok('no floors set: no floors block, the rest still counts', G.monthStats({ ym: '2026-11', todayDk: '2026-12-05', pages, floors: [], sessions }).floors === null);
  ok('junk in, zeros out', eq(G.statLines(G.monthStats(null)), []) && G.monthStats({ ym: '2026-11', todayDk: '2026-12-05', pages: 'x', sessions: 4, weights: {}, weeks: [] }).workouts === 0);
  [[{ start: 200, end: 200, change: 0, count: 2 }, '200.0 → 200.0 lb (no change)'], [{ start: 200, end: 201.5, change: 1.5, count: 3 }, '200.0 → 201.5 lb (up 1.5)'], [{ start: 199, end: 199, change: null, count: 1 }, '199.0 lb (one weigh-in)']]
    .forEach(([w, want]) => ok('weight line: ' + want, G.statLines({ days: 1, logged: 0, workouts: 0, weight: w, weeks: [], hard: { set: 0, done: 0 } }).find((r) => r.label === 'Weight').value === want));
}

console.log('\nL. the screen half, run for real (goals-ui.js in a vm)');
{
  function boot(o) {
    const store = Object.assign({}, o.storage || {});
    const stamped = [];
    const win = { todayKey: () => o.today || '2026-11-29', toast() {}, toastErr() {}, addEventListener() {}, dsSettingsChanged: (k) => { stamped.push(k); store[k + '_at'] = '1'; } };
    const doc = { readyState: 'complete', body: { classList: { add() {}, remove() {} }, appendChild() {} }, getElementById: () => null, querySelector: () => null, addEventListener() {}, createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {} }) };
    const ctx = { window: win, document: doc, pages: o.pages || [], cur: -1, console, JSON, Math, Date, Number, String, Array, Object, Map, Set,
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { if (o.full) throw new Error('quota'); store[k] = String(v); } } };
    win.window = win;
    vm.createContext(ctx);
    ['goals-logic.js', 'goals-ui.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f }));
    if (!win.NBDGoals && ctx.NBDGoals) win.NBDGoals = ctx.NBDGoals;
    return { win, store, stamped, ctx };
  }
  const pages = [page('2026-10-05', { 'g-fin': 'Oct <b>money</b>', 'g-vis': 'Own "the" market & more', 'g-why': "Kids' future" }), page('2026-11-03', { 'l-win': 'x' })];
  const before = JSON.stringify(pages);
  const a = boot({ pages });
  const saved = JSON.parse(a.store.nbd_ds_goals || 'null');
  ok('on load the old page values are in the goals store', !!saved && saved.months['2026-10'].big3.fin === 'Oct <b>money</b>' && saved.vision.text === 'Own "the" market & more', saved);
  ok('...the pages are untouched', JSON.stringify(pages) === before);
  ok('...and that first copy is not stamped (another device\'s real copy wins the first sync)', a.stamped.length === 0 && !('nbd_ds_goals_at' in a.store));
  const card = a.win.NBDGoalsUI.cardHtml(), day = a.win.NBDGoalsUI.dayHtml(a.win.NBDGoals.normalize(saved), '2026-11');
  ok('November shows October\'s Big 3 as carried, on the card and on a day', /Carried from October/.test(card) && /Carried from October/.test(day) && card.indexOf('Oct &lt;b&gt;money&lt;/b&gt;') > 0 && day.indexOf('Oct &lt;b&gt;money&lt;/b&gt;') > 0);
  ok('typed text reaches the page escaped', card.indexOf('<b>money') < 0 && day.indexOf('<b>money') < 0 && day.indexOf('Own &quot;the&quot; market &amp; more') > 0 && day.indexOf('Kids&#39; future') > 0);
  ok('the card leads with the October review while it is open', /data-gl-action="review" data-ym="2026-10"/.test(card) && /Review October, set November/.test(card));
  ok('the vision shows its day count', /day 56 of 90/.test(day), (day.match(/day \d+ of 90/) || [''])[0]);
  const b = boot({ pages, storage: { nbd_ds_goals: a.store.nbd_ds_goals, nbd_ds_goals_at: '5' } });
  ok('a second load with the same pages writes nothing', b.stamped.length === 0 && b.store.nbd_ds_goals === a.store.nbd_ds_goals);
  const c = boot({ pages: pages.concat([page('2026-09-01', { 'g-pers': 'Late September page' })]), storage: { nbd_ds_goals: a.store.nbd_ds_goals, nbd_ds_goals_at: '5' } });
  ok('a page that arrives later is taken in, and a synced store is stamped for it', JSON.parse(c.store.nbd_ds_goals).months['2026-09'].big3.pers === 'Late September page' && eq(c.stamped, ['nbd_ds_goals']));
  const empty = boot({ pages: [page('2026-11-03', {})] });
  ok('nothing set: no store is written and the card invites setting goals', !('nbd_ds_goals' in empty.store) && /Set your goals/.test(empty.win.NBDGoalsUI.cardHtml()) && !/data-gl-action="review"/.test(empty.win.NBDGoalsUI.cardHtml()));
  let threw = false; try { boot({ pages, full: true }); } catch (_) { threw = true; }
  ok('a full phone does not break the page', threw === false);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
