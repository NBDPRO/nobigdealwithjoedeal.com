#!/usr/bin/env node
/**
 * tests/ds-weight-import-2026-11-29.test.js
 *
 * Paste-or-pick weight CSV import (audit 2026-11-29, expansion 8):
 *   docs/pro/daily-success/js/weight-import-logic.js   parse, find the date and weight columns (lb or kg), the dry run
 *   docs/pro/daily-success/js/tracker-history-logic.js weightSeries now reads imported weights too; a typed one wins
 *   docs/pro/daily-success/js/weight-import-ui.js      the sheet (run here in a vm through its real handlers)
 * The rule that matters most: an import never overwrites a weight the owner typed.
 *
 * Run: node tests/ds-weight-import-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const W = require(path.join(DS, 'js', 'weight-import-logic.js'));
const H = require(path.join(DS, 'js', 'tracker-history-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const TODAY = '2026-11-29';
const page = (dk, wt) => ({ id: 'p' + dk, dk, suf: 1, data: wt == null ? {} : { 'bm-wt': String(wt) } });
const plan = (text, o) => W.plan(Object.assign({ text, todayDk: TODAY }, o || {}));
const reasons = (p) => p.skipped.map((g) => [g.reason, g.count]);

console.log('\nA. dates, as scale apps write them');
[
  ['2026-11-03', 'mdy', '2026-11-03', null], ['2026/11/3', 'mdy', '2026-11-03', null], ['2026.11.03', 'mdy', '2026-11-03', null], ['20261103', 'mdy', '2026-11-03', null],
  ['2026-11-03T07:14:00Z', 'mdy', '2026-11-03', 434], ['2026-11-03 07:14:22', 'mdy', '2026-11-03', 434], ['2026-11-03T23:59:59.123+02:00', 'mdy', '2026-11-03', 1439],
  ['11/3/2026', 'mdy', '2026-11-03', null], ['11/3/2026', 'dmy', '2026-03-11', null], ['3.11.2026', 'dmy', '2026-11-03', null], ['03-11-2026', 'dmy', '2026-11-03', null],
  ['11/3/26', 'mdy', '2026-11-03', null], ['11/3/99', 'mdy', '1999-11-03', null],
  ['11/3/2026, 7:14:22 AM', 'mdy', '2026-11-03', 434], ['11/3/2026 9:05 PM', 'mdy', '2026-11-03', 1265], ['11/3/2026 12:30 AM', 'mdy', '2026-11-03', 30], ['11/3/2026 12:30 PM', 'mdy', '2026-11-03', 750],
  ['Nov 3, 2026', 'mdy', '2026-11-03', null], ['November 3, 2026', 'mdy', '2026-11-03', null], ['Tue, Nov 3, 2026', 'mdy', '2026-11-03', null], ['Sept 3 2026', 'mdy', '2026-09-03', null],
  ['3 Nov 2026', 'mdy', '2026-11-03', null], ['3rd November 2026 06:00', 'mdy', '2026-11-03', 360], ['Nov. 3rd, 2026', 'mdy', '2026-11-03', null],
  ['#2026-11-03', 'mdy', '2026-11-03', null],
].forEach(([s, order, dk, time]) => { const d = W.parseDate(s, order); ok(JSON.stringify(s) + ' (' + order + ') → ' + dk + (time == null ? '' : ' at minute ' + time), !!d && d.dk === dk && d.time === time, d); });
['', '   ', 'yesterday', '11/3', 'Nov 3', '2026-13-01', '2026-02-30', '31/31/2026', '212.4', '07:14', 'Foo 3, 2026', '1850', '2026-11', '99999999', '1889-11-03', null, undefined]
  .forEach((s) => ok(JSON.stringify(s) + ' is not a date', W.parseDate(s, 'mdy') === null && W.parseDate(s, 'dmy') === null, W.parseDate(s, 'mdy')));
ok('13/11/2026 is only a date day-first', W.parseDate('13/11/2026', 'mdy') === null && W.parseDate('13/11/2026', 'dmy').dk === '2026-11-13');

console.log('\nB. weights, as they are written');
[
  ['212.4', 212.4, ''], ['212', 212, ''], ['212,4', 212.4, ''], ['1,212.4', 1212.4, ''], ['1.212,4', 1212.4, ''], [' 96.3 ', 96.3, ''],
  ['212.4 lb', 212.4, 'lb'], ['212.4lbs', 212.4, 'lb'], ['212.4 LBS', 212.4, 'lb'], ['212.4 pounds', 212.4, 'lb'], ['96.3kg', 96.3, 'kg'], ['96,3 kg', 96.3, 'kg'], ['96.3 Kilograms', 96.3, 'kg'],
  ['15 st 2 lb', 212, 'lb'], ['15st 2', 212, 'lb'], ['15 stone', 210, 'lb'], ['15st 2.5lbs', 212.5, 'lb'],
].forEach(([s, value, unit]) => { const w = W.parseWeight(s); ok(JSON.stringify(s) + ' → ' + value + (unit ? ' ' + unit : ''), !!w && w.value === value && w.unit === unit, w); });
['', 'abc', '-5', '0', '212.4.1', '212 cm', '12:30', '2026-11-03', 'lb', '1,2,3', null, undefined].forEach((s) => ok(JSON.stringify(s) + ' is not a weight', W.parseWeight(s) === null, W.parseWeight(s)));

console.log('\nC. the file itself');
{
  const a = W.parseCsv('﻿Date,Weight\r\n2026-11-01,212.4\r\n\r\n2026-11-02 , 211.8 \r\n');
  ok('commas, a BOM, Windows line ends, a blank line, padded cells', eq(a.rows, [['Date', 'Weight'], ['2026-11-01', '212.4'], ['2026-11-02', '211.8']]) && a.delimiter === ',' && eq(a.lines, [1, 2, 4]), a);
  const b = W.parseCsv('"Time of Measurement","Weight(lb)","Note"\n"11/3/2026, 7:14:22 AM","212.4","said ""ok"""\n"11/4/2026, 7:00:00 AM","211.9","two\nlines"\n"11/5/2026, 7:00:00 AM","211.0",""');
  ok('quoted cells: a comma inside, a doubled quote, a line break inside', b.rows.length === 4 && b.rows[1][0] === '11/3/2026, 7:14:22 AM' && b.rows[1][2] === 'said "ok"' && b.rows[2][2] === 'two\nlines' && eq(b.lines, [1, 2, 3, 5]), b);
  const c = W.parseCsv('#Version:6\n#Units:kg\n\n#date;weight;weight trend\n2026-11-01T07:10:00.000Z;96,3;96,5\n2026-11-02T07:12:00.000Z;96,1;96,4\n');
  ok('semicolons with decimal commas; "#" comment lines kept aside, a "#date" header kept', c.delimiter === ';' && eq(c.notes, ['#Version:6', '#Units:kg']) && c.rows.length === 3 && c.rows[0][0] === '#date' && c.rows[1][1] === '96,3', c);
  ok('tabs', eq(W.parseCsv('Date\tWeight (kg)\n2026-11-01\t96.3\n').rows, [['Date', 'Weight (kg)'], ['2026-11-01', '96.3']]));
  ok('pipes', W.parseCsv('2026-11-01|212.4\n2026-11-02|211.8').delimiter === '|');
  ok('a typed list with spaces: the last thing on the line is the weight', eq(W.parseCsv('2026-11-01 212.4\n2026-11-02   211.8 lb\nNov 3, 2026 210.9\n').rows, [['2026-11-01', '212.4'], ['2026-11-02', '211.8 lb'], ['Nov 3, 2026', '210.9']]));
  ok('nothing in, nothing out', eq(W.parseCsv('').rows, []) && eq(W.parseCsv(null).rows, []) && eq(W.parseCsv('\n\n  \n').rows, []));
  ok('a last line with no line end still counts', W.parseCsv('a,b\n1,2').rows.length === 2);
}

console.log('\nD. month first or day first');
[
  [['11/3/2026', '11/13/2026'], 'mdy', true, 'a second number over 12 means month first'],
  [['3/11/2026', '13/11/2026'], 'dmy', true, 'a first number over 12 means day first'],
  [['3/4/2026', '5/6/2026'], 'mdy', false, 'nothing over 12: month first, but not sure'],
  [['13/4/2026', '4/13/2026'], 'mdy', false, 'both kinds: month first, not sure'],
  [['2026-11-03', 'Nov 3, 2026'], 'mdy', true, 'no all-number dates: nothing to be unsure about'],
  [[], 'mdy', true, 'no dates'],
].forEach(([cells, order, sure, label]) => { const d = W.detectOrder(cells); ok(label, d.order === order && d.sure === sure, d); });

console.log('\nE. finding the columns and the unit');
{
  const det = (text, o) => W.detect(W.parseCsv(text), o);
  const pick = (d) => [d.dateName, d.weightName, d.unit, d.unitFrom, d.unitSure];
  [
    ['"Time of Measurement","Weight(lb)","BMI","Body Fat(%)","Muscle Mass(lb)"\n"11/3/2026, 7:14:22 AM","212.4","29.1","24.0","150.2"\n"11/13/2026, 7:10:00 AM","211.0","29.0","23.9","150.0"',
      ['Time of Measurement', 'Weight(lb)', 'lb', 'the column name', true], 'a scale app: weight in the header, muscle mass ignored'],
    ['Date,"Weight (kg)","Fat mass (kg)","Bone mass (kg)",Comments\n"2026-11-01 07:00:00",96.3,23.1,3.4,\n"2026-11-02 07:02:00",96.1,23.0,3.4,',
      ['Date', 'Weight (kg)', 'kg', 'the column name', true], 'kilograms in the header; fat and bone mass are not the weight'],
    ['Goal Weight,Date,Weight,Weight Trend\n200,2026-11-01,212.4,213.0\n200,2026-11-02,211.8,212.7',
      ['Date', 'Weight', 'lb', 'the size of the numbers', true], 'a goal and a trend column are not the weight, even when they come first'],
    ['#Units:kg\n#date;weight;weight trend\n2026-11-01;96,3;96,5\n2026-11-02;96,1;96,4',
      ['date', 'weight', 'kg', 'the file', true], 'the unit from a "#Units" line'],
    ['Date,Weight,Unit\n2026-11-01,96.3,kg\n2026-11-02,96.1,kg', ['Date', 'Weight', 'kg', 'the unit column', true], 'the unit from its own column'],
    ['Date,Weight\n2026-11-01,96.3 kg\n2026-11-02,96.1 kg', ['Date', 'Weight', 'kg', 'the numbers', true], 'the unit written on the numbers'],
    ['2026-11-01,212.4\n2026-11-02,211.8', ['column 1', 'column 2', 'lb', 'the size of the numbers', true], 'no header: found by what the cells hold; over 181 can only be pounds'],
    ['2026-11-01,82.4\n2026-11-02,81.8', ['column 1', 'column 2', 'kg', 'the size of the numbers', true], 'under 100 can only be kilograms'],
    ['2026-11-01,152.4\n2026-11-02,151.8', ['column 1', 'column 2', 'lb', 'a guess', false], '100 to 181 could be either: pounds, and it says it is a guess'],
    ['Weight,When\n212.4,2026-11-01\n211.8,2026-11-02', ['When', 'Weight', 'lb', 'the size of the numbers', true], 'the weight before the date'],
    ['Date,Weight Goal,Weight Trend,Weight\n2026-11-01,200,213.0,212.4\n2026-11-02,200,212.7,211.8', ['Date', 'Weight', 'lb', 'the size of the numbers', true], 'columns that START with "Weight" but are a goal or a trend are still not the weight'],
    ['Date,Fat Mass (lb),Body Mass (lb)\n2026-11-01,50.1,212.4\n2026-11-02,50.0,211.8', ['Date', 'Body Mass (lb)', 'lb', 'the column name', true], 'no column called weight: body mass is it, fat mass is not'],
  ].forEach(([text, want, label]) => { const d = det(text); ok(label, d.ok && eq(pick(d), want), pick(d)); });
  ok('the owner\'s own weights settle a number that could be either unit (he weighs ~335 lb, the file says 152)', eq(pick(det('2026-11-01,152.4\n2026-11-02,151.8', { typedMedianLb: 335 })), ['column 1', 'column 2', 'kg', 'your own weights', true]));
  ok('...and the other way round (he weighs ~150 lb)', eq(pick(det('2026-11-01,152.4\n2026-11-02,151.8', { typedMedianLb: 150 })), ['column 1', 'column 2', 'lb', 'your own weights', true]));
  ok('...but not when neither reading is near his weight', det('2026-11-01,120\n2026-11-02,121', { typedMedianLb: 180 }).unitSure === false);
  ok('a forced unit wins over everything', det('Date,Weight (kg)\n2026-11-01,96.3', { unit: 'lb' }).unit === 'lb' && det('2026-11-01,212.4', { unit: 'kg' }).unit === 'kg');
  ok('a separate Time column is found (it orders two readings of one day)', det('Date,Time,Weight\n2026-11-01,07:10,212.4\n2026-11-01,21:00,214.0').timeCol === 1);
  ok('ambiguous dates are flagged; a forced order is used', det('Date,Weight\n3/4/2026,212\n5/6/2026,211').orderSure === false && det('Date,Weight\n3/4/2026,212\n5/6/2026,211', { order: 'dmy' }).order === 'dmy');
  [['', 'empty'], ['hello world\nfoo bar', 'no-date'], ['Date,Note\n2026-11-01,felt good\n2026-11-02,tired', 'no-weight'], ['Date,Height\n2026-11-01,5 ft\n2026-11-02,5 ft', 'no-weight']]
    .forEach(([text, err]) => ok('error "' + err + '" for ' + JSON.stringify(text.slice(0, 24)), det(text).ok === false && det(text).error === err, det(text)));
}

console.log('\nF. the dry run');
{
  const csv = [
    'Date,Time,Weight',
    '2026-11-01,07:10,212.4',     // add
    '2026-11-02,07:12,211.8',     // typed that day → skipped
    '2026-11-03,21:00,214.0',     // a later reading of the 3rd → dup
    '2026-11-03,07:05,211.2',     // the earliest of the 3rd → add
    '2026-11-04,07:00,211.0',     // already imported, same → skipped
    '2026-11-05,07:00,210.6',     // already imported, different → update
    'someday,07:00,210.0',        // bad date
    '2026-11-06,07:00,heavy',     // bad weight
    '2026-11-07,07:00,2110',      // out of range
    '2026-12-25,07:00,205.0',     // future
    '2026-11-08,07:00,210.1',     // add
  ].join('\n');
  const imported = { '2026-11-04': 211, '2026-11-05': 210.9 };
  const typed = ['2026-11-02'];
  const before = JSON.stringify([imported, typed]);
  const p = plan(csv, { imported, typed });
  ok('it reads all 11 rows', p.ok && p.rowsRead === 11, p.rowsRead);
  ok('to add: the days nobody has yet, oldest first, the earliest reading of a day', eq(p.add, [{ dk: '2026-11-01', lbs: 212.4 }, { dk: '2026-11-03', lbs: 211.2 }, { dk: '2026-11-08', lbs: 210.1 }]), p.add);
  ok('to update: an imported day whose number changed, with what it was', eq(p.update, [{ dk: '2026-11-05', lbs: 210.6, was: 210.9 }]), p.update);
  ok('skipped, each with its reason and count', eq(reasons(p), [['bad-date', 1], ['bad-weight', 1], ['range', 1], ['future', 1], ['dup', 1], ['typed', 1], ['same', 1]]) && p.skippedCount === 7, reasons(p));
  ok('a skipped row is shown as it was in the file, with its line number', eq(p.skipped.find((g) => g.reason === 'typed').samples, ['line 3: 2026-11-02, 07:12, 211.8']) && eq(p.skipped.find((g) => g.reason === 'dup').samples, ['line 4: 2026-11-03, 21:00, 214.0']), p.skipped);
  ok('every reason has words for the screen', p.skipped.every((g) => g.label && g.label === W.REASONS[g.reason]));
  ok('the span of what would be written', eq(p.range, { from: '2026-11-01', to: '2026-11-08' }));
  ok('a dry run writes nothing: the store and the typed days are as they were', JSON.stringify([imported, typed]) === before);
  // the rule: a typed day is never in add or update, whatever the file says
  const all = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-08'];
  const q = plan(csv, { imported, typed: all });
  ok('with every day typed, nothing is added or updated', q.add.length === 0 && q.update.length === 0 && reasons(q).find((r) => r[0] === 'typed')[1] === 6, reasons(q));
  // running the import twice imports nothing twice
  const store1 = W.apply(imported, p);
  const again = plan(csv, { imported: store1, typed });
  ok('after importing, the same file has nothing left to add (all 5 stored days read "already imported")', again.add.length === 0 && again.update.length === 0 && reasons(again).find((r) => r[0] === 'same')[1] === 5, reasons(again));
  // one reading a day
  ok('no times in the file: the first reading of a day is kept', eq(plan('2026-11-01,212.4\n2026-11-01,214.0\n2026-11-01,211.0').add, [{ dk: '2026-11-01', lbs: 212.4 }]));
  ok('times in the date cell: the earliest is kept, whatever the order in the file', eq(plan('"11/3/2026, 9:00:00 PM",214.0\n"11/3/2026, 7:14:22 AM",212.4\n"11/3/2026, 12:05:00 PM",213.0').add, [{ dk: '2026-11-03', lbs: 212.4 }]));
  // units
  ok('kilograms are stored as pounds, to one decimal', eq(plan('Date,Weight (kg)\n2026-11-01,96.3').add, [{ dk: '2026-11-01', lbs: 212.3 }]) && W.LB_PER_KG > 2.2046 && W.LB_PER_KG < 2.2047);
  ok('a unit on the number beats the column\'s unit', eq(plan('Date,Weight (kg)\n2026-11-01,212.4 lb\n2026-11-02,96.3').add, [{ dk: '2026-11-01', lbs: 212.4 }, { dk: '2026-11-02', lbs: 212.3 }]));
  ok('forcing kilograms re-reads the same numbers', eq(plan('2026-11-01,152.4', { unit: 'kg' }).add, [{ dk: '2026-11-01', lbs: 336 }]) && eq(plan('2026-11-01,152.4').add, [{ dk: '2026-11-01', lbs: 152.4 }]));
  ok('the range is checked in pounds after converting (59 kg is fine, 59 lb is not)', plan('Date,Weight (kg)\n2026-11-01,59').add.length === 1 && eq(reasons(plan('Date,Weight (lb)\n2026-11-01,59')), [['range', 1]]));
  ok('60 and 700 lb are in, 59.9 and 700.1 are out', plan('Date,Weight (lb)\n2026-11-01,60\n2026-11-02,700\n2026-11-03,59.9\n2026-11-04,700.1').add.length === 2);
  // dates
  ok('day-first dates, when forced', eq(plan('Date,Weight\n3/4/2026,212\n5/6/2026,211', { order: 'dmy' }).add.map((x) => x.dk), ['2026-04-03', '2026-06-05']) && eq(plan('Date,Weight\n3/4/2026,212\n5/6/2026,211').add.map((x) => x.dk), ['2026-03-04', '2026-05-06']));
  ok('today counts, tomorrow is the future', plan('2026-11-29,212\n2026-11-30,211').add.length === 1 && eq(reasons(plan('2026-11-29,212\n2026-11-30,211')), [['future', 1]]));
  ok('a typed list whose dates hold commas still reads', eq(plan('Nov 1, 2026 212.4\nNov 2, 2026 211.8 lb').add, [{ dk: '2026-11-01', lbs: 212.4 }, { dk: '2026-11-02', lbs: 211.8 }]));
  ok('a file that cannot be read says why and plans nothing', plan('').ok === false && plan('').error === 'empty' && plan('hello\nworld').error === 'no-date' && plan('hello\nworld').add.length === 0);
  const big = ['Date,Weight']; for (let i = 0; i < W.MAX_ROWS + 5; i++) big.push('2026-11-01,212.' + (i % 10));
  const pb = plan(big.join('\n'));
  ok('a huge file is read up to ' + W.MAX_ROWS + ' rows and the rest is counted as skipped', pb.rowsRead === W.MAX_ROWS + 5 && (reasons(pb).find((r) => r[0] === 'too-many') || [0, 0])[1] === 5 && pb.add.length === 1, reasons(pb));
}

console.log('\nG. writing a plan into the store');
{
  const store = { '2026-11-04': 211, '2026-11-05': 210.9 };
  const p = { add: [{ dk: '2026-11-01', lbs: 212.4 }, { dk: 'nope', lbs: 200 }, { dk: '2026-11-02', lbs: 5000 }], update: [{ dk: '2026-11-05', lbs: 210.6, was: 210.9 }], skipped: [{ reason: 'typed', count: 1 }] };
  const next = W.apply(store, p);
  ok('adds and updates land; nothing else is written; bad entries are refused', eq(next, { '2026-11-01': 212.4, '2026-11-04': 211, '2026-11-05': 210.6 }), next);
  ok('the old store is not changed', eq(store, { '2026-11-04': 211, '2026-11-05': 210.9 }));
  ok('an empty plan changes nothing', eq(W.apply(store, { add: [], update: [] }), store) && eq(W.apply(store, null), store));
  ok('the store is never trusted', eq(W.normalizeStore({ '2026-11-01': 212.44, 'x': 200, '2026-02-30': 200, '2026-11-02': '212', '2026-11-03': 59, '2026-11-04': 701, '2026-11-05': null }), { '2026-11-01': 212.4 }) && eq(W.normalizeStore([1, 2]), {}) && eq(W.normalizeStore(null), {}));
  const many = {}; for (let i = 0; i < W.MAX_DAYS + 40; i++) many[W.parseDate('2010-01-01', 'mdy') && new Date(2010, 0, 1 + i).toISOString().slice(0, 10)] = 200;
  ok('the store keeps its newest ' + W.MAX_DAYS + ' days', Object.keys(W.normalizeStore(many)).length === W.MAX_DAYS);
}

console.log('\nH. the trend reads both, and a typed weight always wins');
{
  const pages = [page('2026-11-02', '211.5'), page('2026-11-10', '209.9'), page('2026-11-12', null), page('2026-11-13', '9999')];
  const imported = { '2026-10-01': 216, '2026-11-01': 212.4, '2026-11-02': 250, '2026-11-12': 209.5, '2026-11-13': 209.1, 'bad': 200, '2026-11-14': 30, '2026-11-15': '210' };
  const s = H.weightSeries(pages, imported);
  ok('imported days fill in; the day with a typed weight keeps the typed one (211.5, not the imported 250)', eq(s, [{ dk: '2026-10-01', lbs: 216 }, { dk: '2026-11-01', lbs: 212.4 }, { dk: '2026-11-02', lbs: 211.5 }, { dk: '2026-11-10', lbs: 209.9 }, { dk: '2026-11-12', lbs: 209.5 }, { dk: '2026-11-13', lbs: 209.1 }]), s);
  ok('a page with no weight, or a typo, lets the imported one through; junk in the store is ignored', s.find((r) => r.dk === '2026-11-12').lbs === 209.5 && s.find((r) => r.dk === '2026-11-13').lbs === 209.1 && !s.some((r) => r.dk === '2026-11-14' || r.dk === '2026-11-15'));
  ok('with no imported weights the series is exactly what it was', eq(H.weightSeries(pages), [{ dk: '2026-11-02', lbs: 211.5 }, { dk: '2026-11-10', lbs: 209.9 }]) && eq(H.weightSeries(pages, null), H.weightSeries(pages)));
  // the screen registers the store once; every existing caller of weightSeries(pages) then sees it
  H.setImported(() => imported);
  ok('a registered store is read when the caller passes pages only', H.weightSeries(pages).length === 6);
  ok('...and an explicit null still means "typed only" (the importer needs that)', H.weightSeries(pages, null).length === 2);
  H.setImported(() => { throw new Error('storage blocked'); });
  let broke = null;
  try { broke = H.weightSeries(pages); } catch (e) { broke = 'THREW ' + e.message; }
  ok('a store that cannot be read never breaks the trend', eq(broke, [{ dk: '2026-11-02', lbs: 211.5 }, { dk: '2026-11-10', lbs: 209.9 }]), broke);
  H.setImported(null);
  ok('unregistering goes back to pages only', H.weightSeries(pages).length === 2);
  const t0 = H.weightTrend(H.weightSeries(pages), '2026-11-13'), t1 = H.weightTrend(H.weightSeries(pages, imported), '2026-11-13');
  ok('the trend is computed over the fuller history (2 weigh-ins before, 6 now; the weekly change moves with it)', t0.count === 2 && t1.count === 6 && t0.change7 === -1.6 && t1.change7 === -2.5, [t0.count, t1.count, t0.change7, t1.change7]);
  // end to end: typed, then import over the same days, then type on an imported day
  const csv = 'Date,Weight\n2026-11-01,212.4\n2026-11-02,250\n2026-11-10,100\n2026-11-11,210.2';
  const typedDays = H.weightSeries(pages, null).map((r) => r.dk);
  const store = W.apply({}, plan(csv, { typed: typedDays, imported: {} }));
  ok('importing over typed days stores only the days that had no typed weight', eq(store, { '2026-11-01': 212.4, '2026-11-11': 210.2 }), store);
  const later = pages.concat([page('2026-11-11', '208.8')]);
  ok('typing a weight later on an imported day: the typed one shows, the stored import is left alone', H.weightSeries(later, store).find((r) => r.dk === '2026-11-11').lbs === 208.8 && store['2026-11-11'] === 210.2);
}

console.log('\nI. the sheet, through its real handlers (weight-import-ui.js in a vm)');
{
  function boot(o) {
    const store = Object.assign({}, o.storage || {});
    const els = {}, handlers = {}, toasts = [], calls = [];
    const mk = () => ({ id: '', innerHTML: '', textContent: '', value: '', scrollTop: 0, classList: { add() {}, remove() {} }, setAttribute() {} });
    ['wiText', 'wiOut', 'wiRemove', 'wiName'].forEach((id) => { els[id] = mk(); });
    const doc = { readyState: 'complete', body: { classList: { add() {}, remove() {} }, appendChild(e) { if (e.id) els[e.id] = e; } },
      getElementById: (id) => els[id] || null, querySelector: () => null, querySelectorAll: () => [], createElement: mk,
      addEventListener: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); } };
    const win = { todayKey: () => TODAY, toast: (m) => toasts.push(m), toastErr: (m) => toasts.push('ERR ' + m), flushDirty: () => calls.push('flush'), dsRefreshView: () => calls.push('refresh'),
      dsSettingsChanged: (k) => { store[k + '_at'] = '1'; } };
    const ctx = { window: win, document: doc, pages: o.pages || [], console, JSON, Math, Date, Number, String, Array, Object, Map, Set, FileReader: function () {},
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { if (o.full) throw new Error('quota'); store[k] = String(v); } } };
    win.window = win;
    vm.createContext(ctx);
    ['tracker-history-logic.js', 'tracker-history-ui.js', 'weight-import-logic.js', 'weight-import-ui.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DS, 'js', f), 'utf8'), ctx, { filename: f }));
    const fire = (ev, target) => (handlers[ev] || []).forEach((fn) => fn({ target, key: target && target.key }));
    const click = (action, v) => fire('click', { closest: () => ({ dataset: { wiAction: action, v } }) });
    return { win, store, els, toasts, calls, click, fire, saved: () => JSON.parse(store.nbd_ds_weights || 'null') };
  }
  const pages = [page('2026-11-02', '211.5'), page('2026-11-20', '208.0')];
  const snap = JSON.stringify(pages);
  const csv = 'Date,<b>Weight</b>\n2026-11-01,212.4\n2026-11-02,250\n2026-11-03,211.0\nlater,<img src=x onerror=1>\n';
  const a = boot({ pages });
  ok('the weight card offers the import', /data-wi-action="open"/.test(a.win.NBDTrackerHistoryUI.weightCardHtml()));
  a.click('open');
  ok('opening writes nothing', a.saved() === null && /Bring in weights/.test(a.els.wiOverlay.innerHTML));
  a.els.wiText.value = csv;
  a.click('check');
  const out = a.els.wiOut.innerHTML;
  ok('"Check it" is a dry run: the preview shows 2 to add, 0 to update, 2 skipped, and nothing is stored', /<b>2<\/b>to add/.test(out) && /<b>0<\/b>to update/.test(out) && /<b>2<\/b>skipped/.test(out) && a.saved() === null, out.slice(0, 500));
  ok('the preview says which columns and which unit it read', /Date: <b>Date<\/b>/.test(out) && /Reading the numbers as pounds/.test(out) && /aria-pressed="true">Pounds \(lb\)/.test(out));
  ok('the typed day is listed as skipped with the reason and the row', /You typed a weight that day \(yours is kept\)/.test(out) && /line 3: 2026-11-02, 250/.test(out));
  ok('text from the file reaches the page escaped', out.indexOf('<img src=x') < 0 && out.indexOf('<b>Weight</b>') < 0 && out.indexOf('&lt;b&gt;Weight&lt;/b&gt;') > 0 && out.indexOf('&lt;img src=x onerror=1&gt;') > 0);
  a.click('import');
  ok('"Import" stores the two new days and nothing for the typed day', eq(a.saved(), { '2026-11-01': 212.4, '2026-11-03': 211 }), a.saved());
  ok('the day pages are untouched', JSON.stringify(pages) === snap);
  ok('the view is refreshed and the toast says what happened', eq(a.calls, ['flush', 'refresh']) && a.toasts.some((t) => /Imported 2 weights \(2 skipped\)/.test(t)), a.toasts);
  ok('the weight card now draws from typed and imported together (the latest is still the typed 208.0)', /208\.0/.test(a.win.NBDTrackerHistoryUI.weightCardHtml()) && a.win.NBDTrackerHistory.weightSeries(pages).length === 4);
  // again: nothing new
  a.click('open'); a.els.wiText.value = csv; a.click('check');
  ok('the same file again: nothing new, and the button says so and is off', /Nothing new to import/.test(a.els.wiOut.innerHTML) && /data-wi-action="import" disabled/.test(a.els.wiOut.innerHTML) && /Already imported/.test(a.els.wiOut.innerHTML));
  a.click('import');
  ok('...tapping it anyway stores nothing', eq(a.saved(), { '2026-11-01': 212.4, '2026-11-03': 211 }));
  // the unit toggle re-reads the numbers
  a.els.wiText.value = '2026-10-01,152.4\n2026-10-02,151.9';
  a.click('check');
  ok('a file that does not say its unit is flagged', /The file does not say the unit|from your own weights/.test(a.els.wiOut.innerHTML));
  a.click('unit', 'kg');
  ok('choosing kilograms re-reads the preview in pounds (152.4 kg = 336.0 lb)', /336\.0 lb/.test(a.els.wiOut.innerHTML) && /as you chose/.test(a.els.wiOut.innerHTML) && /aria-pressed="true">Kilograms \(kg\)/.test(a.els.wiOut.innerHTML));
  // remove
  a.click('remove');
  ok('"Remove imported weights" asks once more first', eq(a.saved(), { '2026-11-01': 212.4, '2026-11-03': 211 }) && /Tap again to remove all 2/.test(a.els.wiRemove.innerHTML));
  a.click('remove');
  ok('the second tap empties the imported store (an empty map, so the removal can sync) and leaves the pages alone', eq(a.saved(), {}) && JSON.stringify(pages) === snap && a.win.NBDTrackerHistory.weightSeries(pages).length === 2);
  // errors
  const b = boot({ pages });
  b.click('open'); b.els.wiText.value = 'hello world'; b.click('check');
  ok('a text with no dates says so, in words', /Could not find a column of dates/.test(b.els.wiOut.innerHTML) && /role="alert"/.test(b.els.wiOut.innerHTML));
  b.click('import');
  ok('...and Import does nothing', b.saved() === null);
  const c = boot({ pages, full: true });
  c.click('open'); c.els.wiText.value = csv; c.click('check'); c.click('import');
  ok('a full phone: nothing stored, a red toast, the sheet stays', c.saved() === null && c.toasts.some((t) => /^ERR Could not save/.test(t)) && c.calls.length === 0);
  // a picked file
  const d = boot({ pages });
  d.click('open');
  d.fire('change', { id: 'wiFile', files: [{ name: 'scale.csv', size: 2048, text: () => ({ then: (fn) => fn('Date,Weight (kg)\n2026-11-01,96.3') }) }] });
  ok('picking a file fills the box, names the file and runs the check', d.els.wiText.value.indexOf('96.3') > 0 && d.els.wiName.textContent === 'scale.csv · 2 KB' && /<b>1<\/b>to add/.test(d.els.wiOut.innerHTML) && /212\.3 lb/.test(d.els.wiOut.innerHTML) && /kilograms \(from the column name\)/.test(d.els.wiOut.innerHTML));
}

console.log('\nJ. wiring');
{
  const html = fs.readFileSync(path.join(DS, 'index.html'), 'utf8');
  const v = (re) => Number((html.match(re) || [0, 0])[1]);
  ok('index.html loads the changed weight files under new versions', v(/js\/tracker-history-logic\.js\?v=(\d+)/) >= 2 && v(/js\/tracker-history-ui\.js\?v=(\d+)/) >= 4);
  ok('the two new scripts are deferred and the stylesheet is linked', /<script src="\/pro\/daily-success\/js\/weight-import-logic\.js\?v=\d+" defer><\/script>\s*<script src="\/pro\/daily-success\/js\/weight-import-ui\.js\?v=\d+" defer><\/script>/.test(html) && /css\/weight-import\.css\?v=\d+/.test(html));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
