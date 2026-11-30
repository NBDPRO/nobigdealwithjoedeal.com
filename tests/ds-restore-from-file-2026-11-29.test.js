#!/usr/bin/env node
/**
 * Daily Success: "Restore from a backup file" (2026-11-29).
 *
 * The download was one-way: nothing could read the JSON back, so signed out the only copy of everything was one
 * browser's storage. docs/pro/daily-success/js/restore-logic.js reads the file, works out a dry run, and only then
 * hands restore-ui.js the writes. The rule under every section: nothing on the device is replaced unless the backup's
 * copy is provably newer, and a damaged or foreign file changes nothing.
 *
 *   A  a damaged, foreign or too-new file is refused with a reason
 *   B  round trip per data set: export, wipe, restore, compare
 *   C  the device's newer copy wins (pages, workouts, notes, settings)
 *   D  the dry run: exact counts, sentences, and it writes nothing
 *   E  files made before this change (format 1) restore
 *   F  deleted pages, and the empty page a fresh device makes for today
 *   G  workouts go through ONE function: the coach's merge, or left alone with a note
 *   H  sync stamps, "Use the backup's copy", undo
 *   I  the real restore-ui.js in a vm: review writes nothing, apply is all-or-nothing, undo puts it back
 *
 * Run: node tests/ds-restore-from-file-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const E = require(path.join(DS, 'js', 'export-logic.js'));
const R = require(path.join(DS, 'js', 'restore-logic.js'));
const COACH = require(path.join(DS, 'js', 'workout-coach-logic.js'));
const THEME = require(path.join(DS, 'js', 'custom-theme-logic.js'));
const openBackup = R.readBackup;   // (named so the source-pin counter does not take the function under test for a file read)

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ok  ' + label); passed++; }
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); failed++; }
}
const NOW = Date.parse('2026-11-29T15:00:00.000Z');
const OPTS = { now: NOW, coach: COACH, customTheme: THEME };
const kpi = () => ({ doors: 0, contacts: 0, appts: 0, closes: 0, noshow: 0 });
const page = (id, dk, data, mt, more) => Object.assign({ id, dk, suf: 1, name: '', data: data || {}, kpi: kpi(), exercises: [], objections: [], commissions: [] }, mt ? { mt } : {}, more || {});
const session = (id, date, mt, more) => Object.assign({ id, date, split: 'Push', mt, exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', sets: [{ reps: 8, weight: 185, done: true }] }] }, more || {});
const theme = (n) => ({ id: 'custom-170000000000' + n, name: 'Mine ' + n, cat: 'custom', plan: 'command', accent: '#bd5728', bg: '#101010', s: '#202020', tc: '#ffffff', m: '#aaaaaa' });
const byId = (id) => E.DATASETS.find((d) => d.id === id);
const store = (id, value) => { const d = byId(id); return { [d.key]: d.shape === 'text' ? value : JSON.stringify(value) }; };
const fileOf = (raw, when) => JSON.stringify(E.buildExport(raw, when || NOW - 86400000));
const backupOf = (text) => { const r = openBackup(text); if (!r.ok) throw new Error('fixture refused: ' + r.reason); return r; };
const applyTo = (raw, writes) => { const out = Object.assign({}, raw); writes.forEach((w) => { if (w.value == null) delete out[w.key]; else out[w.key] = w.value; }); return out; };
const row = (p, id) => p.rows.find((r) => r.id === id);
const stored = (raw, id) => E.valueOf(byId(id), raw[byId(id).key]);

/** One realistic value per data set. */
const SAMPLE = {
  pages: [page(11, '2026-11-26', { 'l-win': 'Signed the Miller roof', 'bm-wt': '201.4' }, 1000), page(12, '2026-11-27', { 'diet-m0-name': 'Eggs' }, 2000)],
  sessions: [session('s1', '2026-11-27', 500), session('s2', '2026-11-25', 400)],
  coachSettings: { rotation: 'ppl', workoutsPerWeek: 4 },
  food: { favorites: [{ name: 'Shake', p: 40, cal: 300 }], targets: { calories: 2400, protein: 200 } },
  userConfig: { floors: [{ id: 'qs1', label: 'Sleep 7+ hrs' }], northStar: { target: 'Lean 195' } },
  goalTargets: { d: 1, r: 2, c: 3 },
  reviews: { goal: { start: 210, goal: 195 }, weeks: { '2026-11-22': { scary: 'Call the adjuster' } } },
  money: { pay: 2000, bills: [{ name: 'Truck', amount: 450 }] },
  measurements: [{ date: '2026-11-20', site: 'waist', mm: 900 }, { date: '2026-11-20', site: 'chest', mm: 1100 }],
  routines: [{ id: 'r1', name: 'Push A', lifts: [] }],
  customLifts: [{ id: 'c1', name: 'Sled push' }],
  checkins: { '2026-11-27': { sleep: 3, sore: 2, energy: 3 } },
  exerciseNotes: { bb_bench: { '2026-11-27': 'elbows in' } },
  eod: { '2026-11-27': { body: 3, win: 'Booked two inspections', tomorrow: 'Call Dana', at: 77 } },
  look: { theme: 'forest', accent: 'teal' },
  wkLook: { theme: 'midnight', accent: '' },
  customThemes: [theme(1)],
  layout: 'rings',
  font: 'nbd-default',
  measureUnit: 'cm',
  plannedGoals: { v: 1, vision: { text: 'Lean 195 and two crews', dk: '2026-11-01', at: 9 }, why: { text: 'The kids', at: 9 }, months: { '2026-11': { big3: { fin: 'Pay off Chase', phys: '195', pers: 'Read 2 books' }, at: 9, review: null } } },
  importedWeights: { '2026-11-20': 203.2, '2026-11-21': 202.8 },
};
const deviceA = () => Object.assign({}, ...Object.keys(SAMPLE).map((id) => store(id, SAMPLE[id])));

console.log('A. a file that is damaged, foreign or too new is refused, with a reason');
{
  const good = fileOf(deviceA());
  const reason = (t) => { const r = openBackup(t); return r.ok ? 'ACCEPTED' : r.reason; };
  ok('control: a real backup is accepted', openBackup(good).ok === true && openBackup(good).format === 2 && openBackup(good).older === false);
  ok('a file cut off half way (a failed download)', /damaged or is not a backup/.test(reason(good.slice(0, good.length / 2))), reason(good.slice(0, 200)));
  ok('an empty file', /empty/.test(reason('')) && /empty/.test(reason('   \n')));
  ok('not text at all', openBackup(null).ok === false && openBackup(undefined).ok === false && openBackup(42).ok === false);
  ok('some other app\'s JSON', /not a Daily Success backup/.test(reason('{"app":"Strong","workouts":[]}')) && /not a Daily Success backup/.test(reason('[1,2,3]')) && /not a Daily Success backup/.test(reason('"hello"')));
  ok('one of the CSV files picked by mistake says so', /CSV/.test(reason('﻿date,lbs\r\n2026-11-01,200\r\n')), reason('﻿date,lbs\r\n'));
  ok('a backup from a newer version of the app', /newer version/.test(reason(JSON.stringify(Object.assign(JSON.parse(good), { format: 3 })))));
  ok('no version number', /damaged/.test(reason(JSON.stringify(Object.assign(JSON.parse(good), { format: 'two' })))) && /damaged/.test(reason(JSON.stringify(Object.assign(JSON.parse(good), { format: 1.5 })))));
  ok('day pages missing', /day pages are missing/.test(reason('{"app":"No Big Deal Daily Success","format":2}')));
  const wrong = (id, v) => reason(JSON.stringify(Object.assign(JSON.parse(good), { [id]: v })));
  ok('a part of the wrong shape is named', /"End-of-day notes"/.test(wrong('eod', [1, 2])) && /"Workouts"/.test(wrong('sessions', { a: 1 })) && /"Layout"/.test(wrong('layout', { x: 1 })), wrong('eod', [1]));
  ok('...and so is a damaged stamps part', /when things changed/.test(wrong('stamps', [1])));
  ok('every reason is a sentence a person can act on (no code words)', [reason(''), reason('{'), reason('[]'), wrong('eod', 1)].every((s) => /^[A-Z].*\.$/.test(s) && !/undefined|null|JSON|Error/.test(s)));
  ok('a leading byte-order mark is fine', openBackup('﻿' + good).ok === true);
  ok('a part an older file simply does not have is fine', openBackup(JSON.stringify(Object.assign(JSON.parse(good), { eod: undefined, look: null }))).ok === true);
}

console.log('B. round trip per data set: export, wipe, restore, compare');
{
  const text = fileOf(deviceA());
  const backup = backupOf(text);
  const wiped = {};
  const p = R.plan(backup, wiped, OPTS);
  const after = applyTo(wiped, p.writes);
  E.DATASETS.filter((d) => d.merge !== 'none').forEach((d) => {
    const want = d.id === 'sessions' ? COACH.mergeSessions(SAMPLE.sessions, []) : SAMPLE[d.id];
    ok(d.id + ' comes back as it was', R.canon(stored(after, d.id)) === R.canon(want), JSON.stringify(stored(after, d.id)).slice(0, 160));
  });
  ok('this section covers every data set that restores (add a sample when you add a row)', E.DATASETS.filter((d) => d.merge !== 'none').every((d) => SAMPLE[d.id] !== undefined));
  ok('a second export of the restored device equals the first (apart from the time)', (() => {
    const a = JSON.parse(text), b = E.buildExport(after, NOW);
    delete a.exportedAt; delete b.exportedAt; delete a.stamps; delete b.stamps; delete a.sessions; delete b.sessions;
    return R.canon(a) === R.canon(b);
  })());
  ok('restoring the same file again changes nothing', R.plan(backup, after, OPTS).nothing === true && R.plan(backup, after, OPTS).writes.length === 0);
  ok('...and says so', /already on this device/.test(R.lines(R.plan(backup, after, OPTS), false).head));
  // The wiped device as it really is: app.js has already made an empty page for today.
  const blank = page(999, '2026-11-27', {}, NOW);
  const fresh = { nbd_dsp_v1: JSON.stringify([blank]) };
  const p2 = R.plan(backup, fresh, OPTS);
  ok('a fresh device\'s empty "today" page gives way to the backup\'s page for that day', stored(applyTo(fresh, p2.writes), 'pages').map((x) => x.id).join() === '11,12');
}

console.log('C. the newer copy on this device is never replaced');
{
  // pages
  const local = [page(1, '2026-11-20', { a: 'device, edited later' }, 9000), page(2, '2026-11-21', { a: 'device, older' }, 1000), page(3, '2026-11-22', { a: 'same' }, 5), page(4, '2026-11-23', { a: 'device, tie' }, 700)];
  const file = [page(1, '2026-11-20', { a: 'backup, older' }, 100), page(2, '2026-11-21', { a: 'backup, edited later' }, 2000), page(3, '2026-11-22', { a: 'same' }, 5), page(4, '2026-11-23', { a: 'backup, tie' }, 700), page(5, '2026-11-24', { a: 'only in the backup' }, 1)];
  const raw = store('pages', local);
  const p = R.plan(backupOf(fileOf(store('pages', file))), raw, OPTS);
  const got = stored(applyTo(raw, p.writes), 'pages');
  const text = (id) => got.find((x) => x.id === id).data.a;
  ok('page: device newer → kept', text(1) === 'device, edited later');
  ok('page: backup newer → replaced', text(2) === 'backup, edited later');
  ok('page: same content → untouched', text(3) === 'same');
  ok('page: a tie keeps the device\'s copy (it cannot be shown to be older)', text(4) === 'device, tie');
  ok('page: only in the backup → added', text(5) === 'only in the backup');
  ok('page counts: 1 add, 1 replace, 1 newer here, 1 kept, 1 same', JSON.stringify(row(p, 'pages').c) === JSON.stringify({ add: 1, replace: 1, newer: 1, kept: 1, same: 1, back: 0, skipped: 0 }), JSON.stringify(row(p, 'pages').c));
  ok('page: two pages that differ only in key order are the same page', R.plan(backupOf(JSON.stringify(Object.assign(JSON.parse(fileOf(store('pages', [page(3, '2026-11-22', { a: 'same' }, 5)]))), { pages: [{ mt: 5, commissions: [], objections: [], exercises: [], kpi: kpi(), data: { a: 'same' }, name: '', suf: 1, dk: '2026-11-22', id: 3 }] }))), store('pages', [page(3, '2026-11-22', { a: 'same' }, 5)]), OPTS).nothing === true);

  // workouts (through the coach's own merge)
  const lw = [session('w1', '2026-11-20', 900, { note: 'device newer' }), session('w2', '2026-11-21', 100, { note: 'device older' })];
  const fw = [session('w1', '2026-11-20', 100, { note: 'backup older' }), session('w2', '2026-11-21', 800, { note: 'backup newer' }), session('w3', '2026-11-22', 50, { note: 'new' })];
  const rw = store('sessions', lw);
  const pw = R.plan(backupOf(fileOf(store('sessions', fw))), rw, OPTS);
  const gw = stored(applyTo(rw, pw.writes), 'sessions');
  const note = (id) => gw.find((x) => x.id === id).note;
  ok('workout: device newer kept, backup newer replaces, new one added', note('w1') === 'device newer' && note('w2') === 'backup newer' && note('w3') === 'new');
  ok('workout counts: 1 add, 1 replace, 1 newer here', row(pw, 'sessions').c.add === 1 && row(pw, 'sessions').c.replace === 1 && row(pw, 'sessions').c.newer === 1);

  // a note per day: the newer `at` wins
  const le = { '2026-11-20': { win: 'device newer', at: 900 }, '2026-11-21': { win: 'device older', at: 100 }, '2026-11-22': { win: 'device, no time' } };
  const fe = { '2026-11-20': { win: 'backup older', at: 100 }, '2026-11-21': { win: 'backup newer', at: 800 }, '2026-11-22': { win: 'backup, no time' }, '2026-11-23': { win: 'new', at: 1 } };
  const re = store('eod', le);
  const pe = R.plan(backupOf(fileOf(store('eod', fe))), re, OPTS);
  const ge = stored(applyTo(re, pe.writes), 'eod');
  ok('end-of-day note: device newer kept, backup newer replaces, no time keeps the device\'s, new day added',
    ge['2026-11-20'].win === 'device newer' && ge['2026-11-21'].win === 'backup newer' && ge['2026-11-22'].win === 'device, no time' && ge['2026-11-23'].win === 'new');
  ok('end-of-day counts: 1 add, 1 replace, 1 newer here, 1 kept', JSON.stringify(row(pe, 'eod').c) === JSON.stringify({ add: 1, replace: 0 + 1, newer: 1, kept: 1, same: 0, back: 0, skipped: 0 }));

  // lists and maps that carry no time: an entry already here is kept, a missing one is added
  const mix = Object.assign({}, store('measurements', [{ date: '2026-11-20', site: 'waist', mm: 880 }]), store('routines', [{ id: 'r1', name: 'Mine now', lifts: [] }]), store('checkins', { '2026-11-27': { sleep: 1, sore: 1, energy: 1 } }),
    store('exerciseNotes', { bb_bench: { '2026-11-27': 'my newer note' } }), store('customThemes', [Object.assign(theme(1), { name: 'Renamed here' })]));
  const pm = R.plan(backupOf(fileOf(deviceA())), mix, OPTS);
  const gm = applyTo(mix, pm.writes);
  ok('measurement for the same day and site is kept; the other site is added', stored(gm, 'measurements').find((x) => x.site === 'waist').mm === 880 && stored(gm, 'measurements').some((x) => x.site === 'chest'));
  ok('a routine edited here is kept', stored(gm, 'routines').length === 1 && stored(gm, 'routines')[0].name === 'Mine now');
  ok('a check-in for the same day is kept', stored(gm, 'checkins')['2026-11-27'].sleep === 1);
  ok('a lift note for the same day is kept', stored(gm, 'exerciseNotes').bb_bench['2026-11-27'] === 'my newer note');
  ok('a custom theme renamed here is kept', stored(gm, 'customThemes')[0].name === 'Renamed here');

  // join 2026-11-29: imported weigh-ins ({ day: lbs }, the 'dayValue' rule)
  {
    const wFile = { '2026-11-20': 203.2, '2026-11-21': 202.8, '2026-11-22': 202.0, 'not-a-day': 200, '2026-11-23': '201' };
    const wDev = { '2026-11-21': 199.9, '2026-11-20': 203.2 };
    const pw = R.plan(backupOf(fileOf(store('importedWeights', wFile))), store('importedWeights', wDev), OPTS);
    const wAfter = stored(applyTo(store('importedWeights', wDev), pw.writes), 'importedWeights');
    ok('imported weights: a missing day is added, a day here keeps its number, a broken entry is skipped',
      wAfter['2026-11-22'] === 202 && wAfter['2026-11-21'] === 199.9 && wAfter['2026-11-20'] === 203.2 && !('not-a-day' in wAfter) && !('2026-11-23' in wAfter), JSON.stringify(wAfter));
    ok('imported weights counts: 1 add, 1 kept, 1 same, 2 skipped', JSON.stringify(row(pw, 'importedWeights').c) === JSON.stringify({ add: 1, replace: 0, newer: 0, kept: 1, same: 1, back: 0, skipped: 2 }), JSON.stringify(row(pw, 'importedWeights').c));
    const pf = R.plan(backupOf(fileOf(store('importedWeights', wFile))), store('importedWeights', wDev), Object.assign({}, OPTS, { useBackup: { importedWeights: true } }));
    ok('imported weights: "Use the backup\'s copy" takes the file\'s number for a day on both sides', stored(applyTo(store('importedWeights', wDev), pf.writes), 'importedWeights')['2026-11-21'] === 202.8);
    ok('imported weights: the summary counts weigh-ins', /weigh-in/.test(R.lines(pw, false).rows.map((x) => x.text).join(' ')), R.lines(pw, false).rows.map((x) => x.text).join(' | '));
  }

  // settings: one value, compared by its sync stamp
  const setting = (localV, localAt, fileV, fileAt) => {
    const d = byId('money');
    const raw2 = Object.assign({}, store('money', localV), localAt ? { [d.key + '_at']: String(localAt) } : {});
    const src = Object.assign({}, store('money', fileV), fileAt ? { [d.key + '_at']: String(fileAt) } : {});
    const p2 = R.plan(backupOf(fileOf(src)), raw2, OPTS);
    return { p: p2, c: row(p2, 'money') ? row(p2, 'money').c : null, value: stored(applyTo(raw2, p2.writes), 'money'), after: applyTo(raw2, p2.writes) };
  };
  ok('setting: device stamp later → kept, counted as newer here', setting({ pay: 1 }, 900, { pay: 2 }, 100).value.pay === 1 && setting({ pay: 1 }, 900, { pay: 2 }, 100).c.newer === 1);
  ok('setting: backup stamp later → replaced', setting({ pay: 1 }, 100, { pay: 2 }, 900).value.pay === 2 && setting({ pay: 1 }, 100, { pay: 2 }, 900).c.replace === 1);
  ok('setting: equal stamps but different → kept', setting({ pay: 1 }, 500, { pay: 2 }, 500).value.pay === 1 && setting({ pay: 1 }, 500, { pay: 2 }, 500).c.kept === 1);
  ok('setting: the device\'s copy was never stamped → kept (its age is unknown)', setting({ pay: 1 }, 0, { pay: 2 }, 900).value.pay === 1 && setting({ pay: 1 }, 0, { pay: 2 }, 900).c.kept === 1);
  ok('setting: the backup has no stamp → kept', setting({ pay: 1 }, 100, { pay: 2 }, 0).value.pay === 1);
  ok('setting: nothing on the device → added', setting({}, 0, { pay: 2 }, 900).value.pay === 2 && setting({}, 0, { pay: 2 }, 900).c.add === 1);
  ok('setting: an empty copy in the backup never empties the device', setting({ pay: 1 }, 100, {}, 900).value.pay === 1 && setting({ pay: 1 }, 100, {}, 900).p.nothing === true);
  ok('when the only differences are newer here, the summary says nothing would change, and that a row can be ticked', (() => {
    const v = R.lines(setting({ pay: 1 }, 900, { pay: 2 }, 100).p, false);
    return v.head === "Nothing would change: 1 thing differs, and this device's copy is kept. To use the backup's copy of one, tick it below." && v.rows.length === 1 && v.rows[0].canForce === true;
  })(), R.lines(setting({ pay: 1 }, 900, { pay: 2 }, 100).p, false).head);
  ok('layout, font and unit are only filled in, never replaced', (() => {
    const mine = Object.assign({}, store('layout', 'classic'), store('font', 'serif'));
    const p3 = R.plan(backupOf(fileOf(deviceA())), mine, OPTS);
    const g = applyTo(mine, p3.writes);
    return g.nbd_ds_layout === 'classic' && g['nbd-font'] === 'serif' && g.nbd_ds_meas_unit === 'cm';
  })());
}

console.log('D. the dry run: counts, sentences, and it writes nothing');
{
  const local = Object.assign({},
    store('pages', [page(1, '2026-11-20', { a: 'mine' }, 9000), page(2, '2026-11-21', { a: 'old' }, 10), page(3, '2026-11-22', { a: 'same' }, 5)]),
    store('sessions', [session('w1', '2026-11-20', 100)]),
    store('eod', { '2026-11-20': { win: 'same', at: 1 } }),
    store('money', { pay: 1 }), { nbd_ds_money_at: '900' });
  const src = Object.assign({},
    store('pages', [page(1, '2026-11-20', { a: 'theirs' }, 100), page(2, '2026-11-21', { a: 'new' }, 2000), page(3, '2026-11-22', { a: 'same' }, 5), page(4, '2026-11-23', {}, 1), page(5, '2026-11-24', {}, 1)]),
    store('sessions', [session('w1', '2026-11-20', 100), session('w2', '2026-11-21', 100), session('w3', '2026-11-22', 100), session('w4', '2026-11-23', 100)]),
    store('eod', { '2026-11-20': { win: 'same', at: 1 }, '2026-11-21': { win: 'b', at: 2 } }),
    store('money', { pay: 2 }), { nbd_ds_money_at: '100' },
    store('routines', [{ id: 'r1', name: 'Push A' }]));
  const frozen = JSON.stringify(local);
  const backup = backupOf(fileOf(src));
  const p = R.plan(backup, local, OPTS);
  ok('plan() does not touch what it was given', JSON.stringify(local) === frozen);
  ok('day pages: 2 add, 1 replace, 1 newer here, 1 same', row(p, 'pages').c.add === 2 && row(p, 'pages').c.replace === 1 && row(p, 'pages').c.newer === 1 && row(p, 'pages').c.same === 1);
  ok('workouts: 3 add, 1 same', row(p, 'sessions').c.add === 3 && row(p, 'sessions').c.same === 1);
  ok('end-of-day notes: 1 add, 1 same', row(p, 'eod').c.add === 1 && row(p, 'eod').c.same === 1);
  ok('money plan: newer here', row(p, 'money').c.newer === 1 && row(p, 'money').c.replace === 0);
  ok('routines: 1 add', row(p, 'routines').c.add === 1);
  ok('totals: 7 to add, 1 to replace, 2 newer here, 3 same', p.totals.add === 7 && p.totals.replace === 1 && p.totals.newer === 2 && p.totals.same === 3, JSON.stringify(p.totals));
  const view = R.lines(p, false);
  ok('headline: what would change, in words', view.head === 'This restore would change: 7 to add, 1 to replace, 2 kept as they are on this device.', view.head);
  const line = (id) => view.rows.find((r) => r.id === id).text;
  ok('day pages line', line('pages') === '2 day pages to add · 1 day page to replace (newer in the backup) · 1 day page newer on this device, kept · 1 day page already here', line('pages'));
  ok('workouts line', line('sessions') === '3 workouts to add · 1 workout already here', line('sessions'));
  ok('money plan line', line('money') === 'newer on this device, kept', line('money'));
  ok('only rows with something to say are listed', !view.rows.some((r) => r.id === 'checkins' || r.id === 'look'));
  ok('writes: only the data sets that change', p.writes.map((w) => w.key).sort().join() === ['nbd_ds_coach_routines', 'nbd_ds_eod', 'nbd_ds_eod_at', 'nbd_ds_workouts', 'nbd_dsp_restored', 'nbd_dsp_v1'].sort().join(), p.writes.map((w) => w.key).join());
  ok('after the restore the same sentences read as done', R.lines(p, true).head === 'Restored: 7 added, 1 replaced, 2 kept as they are on this device.' && /2 day pages added/.test(R.lines(p, true).rows[0].text), R.lines(p, true).head);
  ok('the summary changes when the device does (apply re-checks it)', R.plan(backup, Object.assign({}, local, store('routines', [{ id: 'r1', name: 'Push A' }])), OPTS).sig !== p.sig);
  ok('...and is stable when nothing changed', R.plan(backup, local, OPTS).sig === p.sig);
  ok('entries that are not pages are skipped and counted, never written', (() => {
    const bad = JSON.parse(fileOf(store('pages', [page(1, '2026-11-20', {}, 1)])));
    bad.pages.push(null, 'x', { id: 7 }, { id: 8, dk: 'tomorrow', data: {} }, { id: 9, dk: '2026-11-25', data: [] }, { dk: '2026-11-25', data: {} }, page(1, '2026-11-20', { dup: 1 }, 5));
    const q = R.plan(backupOf(JSON.stringify(bad)), {}, OPTS);
    return row(q, 'pages').c.add === 1 && row(q, 'pages').c.skipped === 7 && stored(applyTo({}, q.writes), 'pages').length === 1 && /7 day pages could not be read, skipped/.test(R.lines(q, false).rows[0].text);
  })());
  ok('a page saved without its lists gets them back (the app expects them)', (() => {
    const thin = JSON.parse(fileOf(store('pages', [])));
    thin.pages = [{ id: 5, dk: '2026-11-25', data: { a: 1 } }];
    const got = stored(applyTo({}, R.plan(backupOf(JSON.stringify(thin)), {}, OPTS).writes), 'pages')[0];
    return Array.isArray(got.exercises) && Array.isArray(got.objections) && Array.isArray(got.commissions) && got.kpi.doors === 0;
  })());
}

console.log('D2. history the app will prune at its next save is said on the row, not counted as kept for good');
{
  const EOD = require(path.join(DS, 'js', 'eod-logic.js'));
  const CHECKIN = require(path.join(DS, 'js', 'checkin-logic.js'));
  const NOTES = require(path.join(DS, 'js', 'exercise-notes-logic.js'));
  const dayN = (n) => new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString().slice(0, 10);
  const days = (from, n, rec) => Object.fromEntries(Array.from({ length: n }, (_, k) => [dayN(from + k), rec(from + k)]));
  const eodDays = (from, n) => days(from, n, (k) => ({ body: 3, win: 'win ' + k, at: k + 1 }));
  const planOf = (id, inFile, onDevice) => R.plan(backupOf(fileOf(store(id, inFile))), onDevice == null ? {} : store(id, onDevice), OPTS);
  const noteOf = (id, inFile, onDevice) => (row(planOf(id, inFile, onDevice), id) || { notes: [] }).notes.join(' ');
  const keeps = (id) => byId(id).keeps;

  // the caps are the owning modules' own numbers; when one is lifted this fails and the row's `keeps` goes
  ok('the `keeps` numbers are the caps the owning modules really apply', keeps('eod') === EOD.KEEP_DAYS && keeps('checkins') === CHECKIN.KEEP && keeps('exerciseNotes') === NOTES.PER_LIFT &&
    fs.readFileSync(path.join(DS, 'js', 'review-ui.js'), 'utf8').includes('Object.keys(s.weeks).length - ' + keeps('reviews') + ')'),[keeps('eod'), keeps('checkins'), keeps('exerciseNotes'), keeps('reviews')].join());
  ok('...and only those four data sets carry one', E.DATASETS.filter((d) => d.keeps).map((d) => d.id).sort().join() === 'checkins,eod,exerciseNotes,reviews');
  // the reviewer's scenario, to show the note is true: 300 restored notes, tonight's note is saved, 120 are left
  const restored300 = stored(applyTo({}, planOf('eod', eodDays(0, 300)).writes), 'eod');
  ok('control: 300 restored end-of-day notes become 120 the next time the app saves one', Object.keys(restored300).length === 300 && Object.keys(EOD.save(restored300, '2026-11-29', { body: 3, win: 'tonight' }, NOW)).length === 120);

  const over = noteOf('eod', eodDays(0, 300));
  ok('a year of end-of-day notes: the row says the app keeps the newest 120 and that the rest stay in the file', /keeps only the newest 120 notes/.test(over) && /there are 300./.test(over) && /drop off this device the next time one is saved/.test(over) && /stay in the backup file/.test(over), over);
  ok('exactly at the cap there is no note; one over there is', noteOf('eod', eodDays(0, 120)) === '' && /newest 120/.test(noteOf('eod', eodDays(0, 121))));
  ok('the count is of the merged result: 100 on the device + 30 other days in the file is over, + 20 is not', /there are 130./.test(noteOf('eod', eodDays(100, 30), eodDays(0, 100))) && noteOf('eod', eodDays(100, 20), eodDays(0, 100)) === '');
  ok('a row the restore would not change carries no note, even over the cap', noteOf('eod', eodDays(0, 130), eodDays(0, 130)) === '' && planOf('eod', eodDays(0, 130), eodDays(0, 130)).nothing === true);
  const p = planOf('eod', eodDays(0, 300));
  ok('the sentence is on the row in the summary AND in the result', /300 notes to add · The app keeps only the newest 120 notes/.test(R.lines(p, false).rows[0].text) && /300 notes added · The app keeps only the newest 120 notes/.test(R.lines(p, true).rows[0].text), R.lines(p, true).rows[0].text);

  const ci = (from, n) => days(from, n, () => ({ sleep: 3, sore: 2, energy: 3 }));
  // the check-in cap is checkin-logic's KEEP (3660 days since the MAIN lane's 2026-11-29 quick wins, it was 30)
  const ciCap = CHECKIN.KEEP;
  ok('morning check-ins: one over the cap says the newest ' + ciCap + ' are kept, the cap itself says nothing', new RegExp('newest ' + ciCap + ' check-ins').test(noteOf('checkins', ci(0, ciCap + 1))) && noteOf('checkins', ci(0, ciCap)) === '' && noteOf('checkins', ci(0, 31)) === '', noteOf('checkins', ci(0, ciCap + 1)));
  const wk = (n) => ({ goal: { start: 210, goal: 195 }, weeks: days(0, n, (k) => ({ scary: 'week ' + k })) });
  ok('Sunday reviews: 61 weeks says the newest 60 are kept, 60 says nothing (the goal weight is not a week)', /newest 60 weekly reviews/.test(noteOf('reviews', wk(61))) && /there are 61./.test(noteOf('reviews', wk(61))) && noteOf('reviews', wk(60)) === '', noteOf('reviews', wk(61)));
  const lift = (n) => days(0, n, (k) => 'cue ' + k);
  const lifts = noteOf('exerciseNotes', { bb_bench: lift(7), bb_squat: lift(6), db_row: lift(9) });
  ok('lift notes: the cap is per lift, and the row says how many lifts are over it', /newest 6 notes for each lift \(2 lifts have more\)/.test(lifts) && /\(1 lift has more\)/.test(noteOf('exerciseNotes', { bb_bench: lift(7) })) && noteOf('exerciseNotes', { bb_bench: lift(6), bb_squat: lift(6) }) === '', lifts);
  ok('a data set with no cap never gets the note', [R.plan(backupOf(fileOf(deviceA())), {}, OPTS)].every((q) => q.rows.every((r) => !/keeps only the newest/.test(r.notes.join(' ')))));
}

console.log('E. a file made before this change (format 1)');
const V1 = { app: 'No Big Deal Daily Success', format: 1, exportedAt: '2026-11-14T15:00:00.000Z', counts: { pages: 2, sessions: 1 },
  pages: [{ id: 1763000000000.5, dk: '2026-11-12', suf: 1, name: '', data: { 'bm-wt': '201.4', 'l-win': 'Closed Hendricks', 'floormet-qs1': '1' }, kpi: kpi(), exercises: [], objections: [], commissions: [], mt: 1763000100000 },
    { id: 1763086400000.25, dk: '2026-11-13', suf: 1, name: '', data: { 'diet-m0-name': 'Eggs', 'diet-m0-p': '30' }, kpi: kpi(), exercises: [], objections: [], commissions: [], mt: 1763086500000 }],
  sessions: [{ id: 'w_1', date: '2026-11-13', split: 'Push', mt: 1763090000000, exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', sets: [{ reps: 8, weight: 185, done: true }] }] }],
  coachSettings: { rotation: 'ppl', workoutsPerWeek: 4 }, food: { favorites: [{ name: 'Shake', p: 40, cal: 300 }], targets: { calories: 2400 } },
  userConfig: { floors: [{ id: 'qs1', label: 'Sleep 7+ hrs', targetValue: 7, unit: 'hrs' }], northStar: { target: 'Lean 195' } }, goalTargets: { d: 60, r: 5000, c: 2 },
  reviews: { goal: { start: 210, goal: 195 }, weeks: { '2026-11-08': { scary: 'Call the adjuster' } } }, money: { pay: 2000, bills: [{ name: 'Truck', amount: 450 }] }, streak: 3,
  weight: [{ date: '2026-11-12', lbs: 201.4 }], measurements: [{ date: '2026-11-10', site: 'waist', mm: 900 }], routines: [{ id: 'r1', name: 'Push A', split: 'Push', lifts: [] }],
  customLifts: [{ id: 'c1', name: 'Sled push', pattern: 'legs', equip: 'sled', compound: true }], checkins: { '2026-11-13': { sleep: 3, sore: 2, energy: 3 } },
  exerciseNotes: { bb_bench: { '2026-11-13': 'elbows in' } }, liveWorkout: null };
{
  // V1 is byte-for-byte what export-logic.js produced before 2026-11-29 (generated with the previous version of the file).
  const backup = openBackup(JSON.stringify(V1));
  ok('it is accepted and known to be older', backup.ok === true && backup.format === 1 && backup.older === true && backup.exportedAt === Date.parse('2026-11-14T15:00:00.000Z'));
  const p = R.plan(backup, {}, OPTS);
  const after = applyTo({}, p.writes);
  ok('onto an empty device: every part of the old file comes back', ['pages', 'sessions', 'coachSettings', 'food', 'userConfig', 'goalTargets', 'reviews', 'money', 'measurements', 'routines', 'customLifts', 'checkins', 'exerciseNotes']
    .every((id) => R.canon(stored(after, id)) === R.canon(V1[id])), JSON.stringify(Object.keys(after)));
  ok('the summary says it is an older backup', p.notes.some((n) => /older backup/.test(n)));
  ok('a restored setting carries no made-up stamp (the cloud\'s newer copy can still win at sign-in)', !('nbd_ds_money_at' in after) && !('nbd_user_config_at' in after));
  ok('a setting changed on the device AFTER the old backup was made is newer here', (() => {
    const mine = Object.assign({}, store('money', { pay: 9 }), { nbd_ds_money_at: String(Date.parse('2026-11-20T00:00:00Z')) });
    const q = R.plan(backup, mine, OPTS);
    return row(q, 'money').c.newer === 1 && stored(applyTo(mine, q.writes), 'money').pay === 9;
  })());
  ok('...and one last changed BEFORE it is still kept (an old file cannot prove it is newer)', (() => {
    const mine = Object.assign({}, store('money', { pay: 9 }), { nbd_ds_money_at: String(Date.parse('2026-11-01T00:00:00Z')) });
    const q = R.plan(backup, mine, OPTS);
    return row(q, 'money').c.kept === 1 && row(q, 'money').canForce === true && stored(applyTo(mine, q.writes), 'money').pay === 9;
  })());
  // The very first export (2026-10-20) had none of the device-only lists.
  const first = Object.assign({}, V1);
  ['measurements', 'routines', 'customLifts', 'checkins', 'exerciseNotes', 'liveWorkout'].forEach((k) => { delete first[k]; });
  const pf = R.plan(backupOf(JSON.stringify(first)), store('measurements', [{ date: '2026-11-01', site: 'waist', mm: 910 }]), OPTS);
  ok('the first-ever export (no measurements, routines ...) restores, and leaves those alone', stored(applyTo({}, pf.writes), 'pages').length === 2 && !pf.writes.some((w) => w.key === 'nbd_ds_measurements'));
}

console.log('F. deleted pages, and the page a fresh device makes for today');
{
  const file = fileOf(store('pages', [page(1, '2026-11-20', { a: 'kept' }, 10), page(2, '2026-11-21', { a: 'deleted here, not yet told to the cloud' }, 10), page(3, '2026-11-22', { a: 'in Recently deleted' }, 10)]));
  const raw = Object.assign({}, store('pages', [page(1, '2026-11-20', { a: 'kept' }, 10)]), {
    nbd_dsp_tomb: JSON.stringify(['2', '77']),
    nbd_ds_deleted: JSON.stringify([{ id: '3', at: NOW, idx: 1, dk: '2026-11-22', label: 'NOV 22', page: page(3, '2026-11-22', {}, 10) }, { id: '88', at: NOW, idx: 0, dk: '2026-11-01', label: 'NOV 1', page: page(88, '2026-11-01', {}, 1) }]),
  });
  const p = R.plan(backupOf(file), raw, OPTS);
  const after = applyTo(raw, p.writes);
  ok('both deleted pages come back, and the summary says so', stored(after, 'pages').length === 3 && row(p, 'pages').c.back === 2 && /2 day pages deleted on this device since the backup will come back/.test(R.lines(p, false).rows[0].text), R.lines(p, false).rows[0].text);
  ok('their tombstone is cleared (or the next sync would delete them again); other tombstones stay', after.nbd_dsp_tomb === '["77"]', after.nbd_dsp_tomb);
  ok('they are marked restored, so a cloud copy that still says deleted cannot drop them', JSON.parse(after.nbd_dsp_restored).sort().join() === '2,3');
  ok('they leave Recently deleted; other entries stay', JSON.parse(after.nbd_ds_deleted).map((e) => e.id).join() === '88');
  ok('a page marked deleted inside a file is never restored', R.plan(backupOf(JSON.stringify(Object.assign(JSON.parse(file), { pages: [Object.assign(page(9, '2026-11-25', { a: 'x' }, 1), { deleted: true })] }))), {}, OPTS).nothing === true);

  const blankToday = page(500, '2026-11-21', {}, NOW);
  const typedToday = page(501, '2026-11-20', { a: 'typed here today' }, NOW);
  const fresh = store('pages', [typedToday, blankToday]);
  const q = R.plan(backupOf(file), fresh, OPTS);
  const got = stored(applyTo(fresh, q.writes), 'pages');
  ok('the empty page gives way; a page with something typed never does', !got.some((x) => x.id === 500) && got.some((x) => x.id === 501) && got.length === 4, got.map((x) => x.id).join());
  ok('the empty page is tombstoned so a cloud copy of it does not return', JSON.parse(applyTo(fresh, q.writes).nbd_dsp_tomb).join() === '500');
  ok('a restored page on a day that already has one takes the next number, like a page added by hand', got.find((x) => x.id === 1).suf === 2 && got.find((x) => x.id === 501).suf === 1);
  ok('pages end up in day order', got.map((x) => x.dk).join() === got.map((x) => x.dk).slice().sort().join());
  ok('control: without a restored page that day, an empty page is left alone', stored(applyTo(store('pages', [page(600, '2026-12-01', {}, NOW)]), R.plan(backupOf(file), store('pages', [page(600, '2026-12-01', {}, NOW)]), OPTS).writes), 'pages').some((x) => x.id === 600));
}

console.log('G. workouts go through one function');
{
  const local = [session('w1', '2026-11-20', 100)];
  const file = [session('w1', '2026-11-20', 100), session('w2', '2026-11-21', 100)];
  const calls = [];
  const spy = { mergeSessions: (a, b) => { calls.push([a.map((s) => s.id).join(), b.map((s) => s.id).join()]); return COACH.mergeSessions(a, b); } };
  const r = R.routeSessions(local, file, spy);
  ok('with the Workout Coach loaded it calls the coach\'s own merge, once', r.handled === true && calls.length === 1);
  ok('...with the device\'s sessions as the side that wins a tie', calls[0][0] === 'w1,w2' && calls[0][1] === 'w1');
  ok('...and returns what the coach returned', r.sessions.map((s) => s.id).sort().join() === 'w1,w2');
  const none = R.routeSessions(local, file, null);
  ok('without it the sessions are left exactly as they are', none.handled === false && none.sessions === local && /left alone/.test(none.note));
  ok('...also when the coach object has no merge function', R.routeSessions(local, file, {}).handled === false);
  const raw = store('sessions', local);
  const p = R.plan(backupOf(fileOf(store('sessions', file))), raw, { now: NOW, customTheme: THEME });
  ok('the plan then writes no workouts and shows the note', !p.writes.some((w) => w.key === 'nbd_ds_workouts') && row(p, 'sessions').notes.some((n) => /Restore them from the Workout app/.test(n)) && /left alone/.test(R.lines(p, false).rows.find((x) => x.id === 'sessions').text));
  ok('...without calling them unreadable (they were not looked at)', !/could not be read/.test(R.lines(p, false).rows.find((x) => x.id === 'sessions').text) && row(p, 'sessions').c.skipped === 0);
  ok('plan() reaches workouts only through routeSessions (one call per plan)', (() => { calls.length = 0; R.plan(backupOf(fileOf(store('sessions', file))), raw, { now: NOW, coach: spy, customTheme: THEME }); return calls.length === 1; })());
  const dead = [session('w2', '2026-11-21', 900, { deleted: true }), session('w1', '2026-11-20', 100)];
  const rd = store('sessions', dead);
  const pd = R.plan(backupOf(fileOf(store('sessions', file))), rd, OPTS);
  ok('a workout deleted on this device is not brought back', pd.nothing === true && row(pd, 'sessions').c.kept === 1);
  const pd2 = R.plan(backupOf(fileOf(store('sessions', file.concat([session('w3', '2026-11-22', 1)])))), rd, OPTS);
  ok('...and its delete marker survives a restore that adds others', stored(applyTo(rd, pd2.writes), 'sessions').some((s) => s.id === 'w2' && s.deleted === true) && stored(applyTo(rd, pd2.writes), 'sessions').some((s) => s.id === 'w3'));
}

console.log('H. sync stamps, "Use the backup\'s copy", undo');
{
  const src = Object.assign({}, deviceA(), { nbd_ds_money_at: '5000', nbd_ds_eod_at: '6000', nbd_user_config_at: '7000' });
  const backup = backupOf(fileOf(src));
  const added = applyTo({}, R.plan(backup, {}, OPTS).writes);
  ok('a setting taken whole from the backup keeps the backup\'s stamp, not "now"', added.nbd_ds_money_at === '5000' && added.nbd_user_config_at === '7000' && added.nbd_ds_eod_at === '6000');
  ok('...and one the backup had no stamp for gets none', !('nbd_ds_food_at' in added) && !('nbd_ds_coach_at' in added));
  const mineE = Object.assign({}, store('eod', { '2026-11-01': { win: 'mine', at: 1 } }), { nbd_ds_eod_at: '100' });
  ok('a merge of both sides is new as of now (so the merged list reaches the cloud)', applyTo(mineE, R.plan(backup, mineE, OPTS).writes).nbd_ds_eod_at === String(NOW));
  ok('device stores that do not sync never get a stamp', !Object.keys(added).some((k) => /^(nbd-customs|nbd_ds_layout|nbd-font|nbd_ds_meas_unit|nbd_dsp_v1|nbd_ds_workouts)_at$/.test(k)));

  // "Use the backup's copy instead"
  const mine = Object.assign({}, store('userConfig', { floors: [{ id: 'qs1', label: 'Reset by mistake' }] }), { nbd_user_config_at: '9000' });
  const kept = R.plan(backup, mine, OPTS);
  ok('by default the device\'s newer floors are kept, and the row can be overridden', row(kept, 'userConfig').c.newer === 1 && row(kept, 'userConfig').canForce === true && !kept.writes.some((w) => w.key === 'nbd_user_config'));
  const forced = R.plan(backup, mine, Object.assign({}, OPTS, { useBackup: { userConfig: true } }));
  const gf = applyTo(mine, forced.writes);
  ok('ticked: the backup\'s floors replace them', stored(gf, 'userConfig').northStar.target === 'Lean 195' && row(forced, 'userConfig').forced === true && row(forced, 'userConfig').c.replace === 1);
  ok('...stamped now, so the choice also wins at the next sync', gf.nbd_user_config_at === String(NOW));
  ok('...and the line says it was the person\'s choice', /as you chose/.test(R.lines(forced, false).rows.find((x) => x.id === 'userConfig').text));
  ok('the override is per data set: nothing else is replaced', forced.writes.filter((w) => !/^nbd_user_config/.test(w.key)).map((w) => w.key).join() === kept.writes.map((w) => w.key).join());
  ok('pages and workouts cannot be overridden (their own time decides)', (() => {
    const rawP = store('pages', [page(11, '2026-11-26', { a: 'newer here' }, 99999)]);
    const f = R.plan(backup, rawP, Object.assign({}, OPTS, { useBackup: { pages: true, sessions: true } }));
    return row(f, 'pages').canForce === false && stored(applyTo(rawP, f.writes), 'pages').find((x) => x.id === 11).data.a === 'newer here';
  })());

  // undo
  const before = Object.assign({}, store('pages', [page(1, '2026-11-01', { a: 'mine' }, 5)]), store('eod', { '2026-11-01': { win: 'mine', at: 1 } }), { nbd_ds_eod_at: '100', nbd_dsp_tomb: '["11"]' });
  const p = R.plan(backup, before, OPTS);
  const snap = R.snapshot(p, before, NOW);
  const after = applyTo(before, p.writes);
  const u = R.undo(snap, after);
  ok('undo puts every written key back exactly (removed keys are removed again)', JSON.stringify(applyTo(after, u.writes)) === JSON.stringify(before) && u.left.length === 0, u.left.join());
  ok('...and names what it put back', u.put.includes('Day pages') && u.put.includes('End-of-day notes'));
  const edited = Object.assign({}, after, store('pages', stored(after, 'pages').concat([page(77, '2026-11-29', { a: 'typed after the restore' }, NOW + 5)])));
  const u2 = R.undo(snap, edited);
  ok('a data set that changed after the restore is left alone (the new page is not thrown away)', u2.left.join() === 'Day pages' && !u2.writes.some((w) => w.key === 'nbd_dsp_v1' || w.key === 'nbd_dsp_tomb') && stored(applyTo(edited, u2.writes), 'pages').some((x) => x.id === 77));
  ok('...while the untouched ones are still put back', u2.put.includes('End-of-day notes') && applyTo(edited, u2.writes).nbd_ds_eod === before.nbd_ds_eod);
  ok('the same value written back by the app in another key order still counts as unchanged', (() => {
    const reordered = Object.assign({}, after, { nbd_ds_eod: JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(after.nbd_ds_eod)).reverse())) });
    return R.undo(snap, reordered).left.length === 0;
  })());
}

console.log('H2. undo on a signed-in device is written so the cloud sync carries it');
{
  const p1 = page(1, '2026-11-20', { a: 'mine' }, 1000), blank = page(9, '2026-11-22', {}, 0);
  const dev = Object.assign({}, store('pages', [p1, blank]), store('money', { pay: 1000 }), { nbd_ds_money_at: '5000' }, store('sessions', [session('s9', '2026-11-01', 10)]), { nbd_dsp_tomb: JSON.stringify(['77']) });
  const file = fileOf(Object.assign({}, store('pages', [page(1, '2026-11-20', { a: 'backup' }, 2000), page(3, '2026-11-22', { a: 'three' }, 600)]), store('money', { pay: 2000 }), { nbd_ds_money_at: '8000' },
    store('sessions', [session('s1', '2026-11-27', 500)]), store('look', { theme: 'forest', accent: 'teal' }), { nbd_ds_look_at: '8000' }, store('layout', 'rings')));
  const p = R.plan(backupOf(file), dev, OPTS);
  const after = applyTo(dev, p.writes);
  const snap = R.snapshot(p, dev, NOW);
  ok('control: the restore replaced page 1, added page 3 in place of the empty page, and took the newer money plan', stored(after, 'pages').map((x) => x.id).join() === '1,3' && stored(after, 'pages')[0].data.a === 'backup' && stored(after, 'money').pay === 2000 && after.nbd_ds_money_at === '8000');
  const plain = R.undo(snap, after);
  ok('signed out: undo still puts the device back exactly, and reports nothing left in an account', JSON.stringify(applyTo(after, plain.writes)) === JSON.stringify(dev) && plain.stays.length === 0);
  const u = R.undo(snap, after, { cloud: true, now: NOW + 5 });
  const back = applyTo(after, u.writes);
  const tomb = JSON.parse(back.nbd_dsp_tomb || '[]');
  ok('signed in: the page the restore added is deleted like any page (its id joins the tombstones, older ones stay)', tomb.includes('3') && tomb.includes('77') && !tomb.includes('9'), back.nbd_dsp_tomb);
  ok('...its "restored" mark is gone, and the empty page that came back is marked so the account does not delete it', !JSON.parse(back.nbd_dsp_restored || '[]').includes('3') && JSON.parse(back.nbd_dsp_restored || '[]').includes('9'), back.nbd_dsp_restored);
  ok('...the page the restore replaced is back with its old content as the NEWEST copy', stored(back, 'pages').map((x) => x.id).join() === '1,9' && stored(back, 'pages')[0].data.a === 'mine' && stored(back, 'pages')[0].mt === NOW + 5, JSON.stringify(stored(back, 'pages')[0]));
  ok('...a page the restore did not touch is written back unchanged', JSON.stringify(stored(back, 'pages')[1]) === JSON.stringify(blank));
  ok('...the money plan is back and stamped now, so it beats the copy the account was sent', stored(back, 'money').pay === 1000 && back.nbd_ds_money_at === String(NOW + 5));
  ok('...what the account cannot be told to take back is named: workouts, and a setting this device did not have', u.stays.join() === 'Workouts,Theme and accent' && !('nbd_ds_look' in back) && stored(back, 'sessions').length === 1, u.stays.join());
  ok('...a data set that never syncs is simply put back', !('nbd_ds_layout' in back) && u.put.includes('Layout') && !u.stays.includes('Layout'));
  const edited = Object.assign({}, after, store('money', { pay: 3333 }));
  ok('...and one that changed after the restore is still left alone', R.undo(snap, edited, { cloud: true, now: NOW + 5 }).left.join() === 'Money plan' && !R.undo(snap, edited, { cloud: true, now: NOW + 5 }).writes.some((w) => w.set === 'money'));
}

console.log('I. things a file must not be able to do');
{
  const evil = JSON.parse(fileOf(deviceA()));
  evil.eod = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"x":1},"2026-11-27":{"win":"ok","at":1},"not-a-day":{"win":"no"}}');
  evil.exerciseNotes = JSON.parse('{"__proto__":{"2026-11-27":"x"},"bb_bench":{"2026-11-27":"fine","__proto__":"x","when":"no"}}');
  evil.customThemes = [{ id: 'custom-1700000000001', name: 'ok', accent: '#bd5728', bg: '#101010', s: '#202020', tc: '#ffffff', m: '#aaaaaa', evil: '<img onerror=x>' }, { id: 'custom-1700000000002', name: 'bad colour', accent: 'url(javascript:1)', bg: '#101010', s: '#202020', tc: '#ffffff', m: '#aaaaaa' }, { id: '<script>', name: 'bad id' }];
  evil.layout = '"><script>';
  const p = R.plan(backupOf(JSON.stringify(evil)), {}, OPTS);
  const after = applyTo({}, p.writes);
  ok('__proto__ / constructor keys are never copied, and nothing is polluted', ({}).polluted === undefined && Object.keys(stored(after, 'eod')).join() === '2026-11-27' && Object.keys(stored(after, 'exerciseNotes')).join() === 'bb_bench' && Object.keys(stored(after, 'exerciseNotes').bb_bench).join() === '2026-11-27');
  ok('...nor counted: the summary only counts what is really written', row(p, 'exerciseNotes').c.add === 1 && (() => {
    const sly = JSON.parse(fileOf({}));
    sly.reviews = JSON.parse('{"__proto__":{"goal":{"start":1}}}');
    const q = R.plan(backupOf(JSON.stringify(sly)), {}, OPTS);
    return q.nothing === true && !row(q, 'reviews');
  })(), JSON.stringify(row(p, 'exerciseNotes').c));
  ok('a custom theme is restored only in the shape the theme checker accepts', stored(after, 'customThemes').length === 1 && stored(after, 'customThemes')[0].id === 'custom-1700000000001' && !('evil' in stored(after, 'customThemes')[0]) && stored(after, 'customThemes')[0].cat === 'custom');
  ok('...and not at all when the checker is not loaded', (() => { const q = R.plan(backupOf(JSON.stringify(evil)), {}, { now: NOW, coach: COACH }); return !q.writes.some((w) => w.key === 'nbd-customs') && q.notes.some((n) => /Custom themes/.test(n)); })());
  ok('a layout / font / unit value with markup in it is not written', !('nbd_ds_layout' in after) && after['nbd-font'] === 'nbd-default');
  ok('a workout in progress in the file is never restored, and the summary says so', !Object.keys(applyTo({}, R.plan(backupOf(fileOf(Object.assign({}, deviceA(), { nbd_ds_coach_live: JSON.stringify({ id: 'live' }) }))), {}, OPTS).writes)).includes('nbd_ds_coach_live') &&
    R.plan(backupOf(fileOf(Object.assign({}, deviceA(), { nbd_ds_coach_live: JSON.stringify({ id: 'live' }) }))), {}, OPTS).notes.some((n) => /in progress/.test(n)));
  ok('every key a plan can write is a data set key, its stamp, or the delete bookkeeping', p.writes.every((w) => E.rawKeys().concat([R.RESTORED_KEY, R.TRASH_KEY]).includes(w.key)));
}

console.log('J. the real restore-ui.js: review writes nothing, apply is all or nothing, undo puts it back');
function loadUi(o) {
  const data = new Map(Object.entries(o.storage || {}));
  const writesSeen = [];
  let cap = Infinity;   // a real quota: a write that would take the store past `cap` characters throws and changes nothing
  const used = () => [...data.entries()].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const localStorage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      const next = used() - (data.has(k) ? k.length + data.get(k).length : 0) + k.length + String(v).length;
      if (next > cap) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
      writesSeen.push(k); data.set(k, String(v));
    },
    removeItem: (k) => { writesSeen.push(k); data.delete(k); },
  };
  const panel = { innerHTML: '', querySelector: () => ({ focus() {} }) };
  const handlers = {};
  const calls = [];
  const document = {
    readyState: 'complete',
    getElementById: (id) => (id === 'rsPanel' ? panel : id === 'rsFile' ? { click() { calls.push('file-click'); } } : null),
    querySelector: () => null,
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  const window = {
    NBDRestore: R, NBDExport: E, NBDCoach: COACH, NBDCustomTheme: THEME, addEventListener() {}, dispatchEvent: (ev) => { calls.push('event:' + ev.type); return true; },
    loadPages: () => calls.push('loadPages'), dsRefreshView: () => calls.push('dsRefreshView'), flushDirty: () => calls.push('flushDirty'), hideBanner: () => calls.push('hideBanner'),
    NBDDsCloud: { retry: () => calls.push('cloud-retry') }, NBDExportUI: { saveBackup: () => calls.push('saveBackup') },
  };
  if (o.uid) window.NBDDsAuth = { uid: () => o.uid };   // ds-firebase-sync.js: who is signed in
  if (o.noReload) delete window.loadPages;   // an app.js that lost its reload hook
  const ctx = vm.createContext({ window, document, localStorage, console, CustomEvent: function (type) { this.type = type; }, FileReader: function () {}, setTimeout });
  vm.runInContext(fs.readFileSync(path.join(DS, 'js', 'restore-ui.js'), 'utf8'), ctx, { filename: 'restore-ui.js' });
  const click = (action) => handlers.click({ target: { closest: () => ({ dataset: { rsAction: action } }) } });
  const tick = (id, on) => handlers.change({ target: { id: '', checked: on, dataset: { rsForce: id } } });
  // The person picks a file: `text` is what it holds (a function that throws = a file the browser cannot open).
  const pick = (name, text, size) => {
    const input = { id: 'rsFile', value: 'C:\\fakepath\\' + name, dataset: {}, files: [{ name, size: size == null ? String(text).length : size,
      text: () => ({ then: (res, rej) => { if (typeof text === 'function') rej(new Error('NotReadableError')); else res(text); } }) }] };
    handlers.change({ target: input });
    return input;
  };
  return { ui: window.NBDRestoreUI, data, panel, calls, writesSeen, click, tick, pick, used, setCap: (n) => { cap = n; }, snapshotOf: () => JSON.stringify([...data.entries()].sort()) };
}
{
  const mine = Object.assign({}, store('pages', [page(1, '2026-11-01', { a: 'mine' }, 5)]), store('userConfig', { floors: [{ id: 'x', label: 'Mine' }] }), { nbd_user_config_at: '9999999999999' });
  const text = fileOf(deviceA());

  const a = loadUi({ storage: mine });
  const start = a.snapshotOf();
  a.ui.onText(text.slice(0, 300));
  ok('a damaged file: the panel says why and that nothing changed', /role="alert"/.test(a.panel.innerHTML) && /damaged or is not a backup/.test(a.panel.innerHTML) && /Nothing was changed on this device/.test(a.panel.innerHTML));
  ok('...and nothing was written', a.snapshotOf() === start && a.writesSeen.length === 0);
  a.ui.onText('{"app":"Other","format":1,"pages":[]}');
  ok('a foreign file: refused, nothing written', /not a Daily Success backup/.test(a.panel.innerHTML) && a.writesSeen.length === 0);

  a.ui.onText(text);
  ok('a good file: the summary is shown first', a.ui.state().step === 'review' && /Check this before restoring/.test(a.panel.innerHTML) && /Restore now/.test(a.panel.innerHTML) && /Nothing has been changed yet/.test(a.panel.innerHTML));
  ok('...edits waiting on screen are saved before the device is compared', a.calls.includes('flushDirty'));
  ok('...and still nothing has been written', a.snapshotOf() === start && a.writesSeen.length === 0);
  ok('the row kept because it is newer here offers "Use the backup\'s copy instead"', /data-rs-force="userConfig"/.test(a.panel.innerHTML) && !/data-rs-force="pages"/.test(a.panel.innerHTML));
  a.click('cancel');
  ok('Cancel: the panel closes and nothing was written', a.panel.innerHTML === '' && a.snapshotOf() === start);

  a.ui.onText(text);
  a.click('apply');
  ok('Restore now: the data is written and the result is shown', a.ui.state().step === 'done' && /Restore finished/.test(a.panel.innerHTML) && stored(Object.fromEntries(a.data), 'pages').length === 3 && stored(Object.fromEntries(a.data), 'eod')['2026-11-27'].win === 'Booked two inspections');
  ok('...the newer floors on this device were kept', stored(Object.fromEntries(a.data), 'userConfig').floors[0].label === 'Mine');
  ok('...the app reloads its pages, redraws, and the cloud is told', ['loadPages', 'event:nbd-ds-settings-restored', 'dsRefreshView', 'cloud-retry'].every((c) => a.calls.includes(c)) && a.calls.indexOf('loadPages') < a.calls.indexOf('dsRefreshView'), a.calls.join());
  ok('...the result offers Undo', /data-rs-action="undo"/.test(a.panel.innerHTML));
  a.click('undo');
  ok('Undo: the device is exactly as it was', a.snapshotOf() === start && a.ui.state().step === 'undone' && /Restore undone/.test(a.panel.innerHTML), a.panel.innerHTML.slice(0, 200));

  // storage fills up half way
  // The device holds a long tombstone list the restore shortens, so one write shrinks while the others grow: the hard case for putting
  // things back. Every quota from "no room at all" up to "just fits" must end as all or nothing.
  const tight = Object.assign({}, mine, { nbd_dsp_tomb: JSON.stringify(['11', '12'].concat(Array.from({ length: 40 }, (_, i) => 'gone-' + i))) });
  const roomy = loadUi({ storage: tight });
  const tightStart = roomy.snapshotOf();
  const startUsed = roomy.used();
  roomy.ui.onText(text);
  roomy.click('apply');
  const fullUsed = roomy.used();
  ok('control: with room, that restore succeeds and needs more space than the device had', roomy.ui.state().step === 'done' && fullUsed > startUsed + 500, startUsed + ' -> ' + fullUsed);
  let partial = 0, rolledBack = 0;
  for (let capNow = startUsed; capNow < fullUsed; capNow += 37) {
    const t = loadUi({ storage: tight });
    t.ui.onText(text);
    t.setCap(capNow);
    t.click('apply');
    if (t.ui.state().step === 'done') continue;
    if (t.writesSeen.length) partial++;
    if (t.snapshotOf() === tightStart) rolledBack++; else console.log('     left changed at cap ' + capNow + ': ' + [...t.data.keys()].join());
  }
  ok('storage full part-way: the writes already made are put back, so nothing changed', partial > 3 && rolledBack > 0 && rolledBack === Math.ceil((fullUsed - startUsed) / 37), partial + ' partial, ' + rolledBack + ' rolled back');
  const b = loadUi({ storage: tight });
  b.ui.onText(text);
  b.setCap(startUsed + 400);
  b.click('apply');
  ok('...and the panel says so, in plain words', b.ui.state().step === 'error' && /out of storage space/.test(b.panel.innerHTML) && /Nothing was changed on this device/.test(b.panel.innerHTML));
  ok('...and the app was not told to reload anything', !b.calls.includes('loadPages'));

  // the device changes between the summary and the tap
  const c = loadUi({ storage: mine });
  c.ui.onText(text);
  c.data.set('nbd_ds_coach_routines', JSON.stringify([{ id: 'r1', name: 'Push A', lifts: [] }]));
  const mid = c.snapshotOf();
  c.click('apply');
  ok('the device changed after the summary was drawn: it is shown again instead of applied', c.ui.state().step === 'review' && /changed while you were reading/.test(c.panel.innerHTML) && c.snapshotOf() === mid);
  c.click('apply');
  ok('...and the second tap applies the summary now on screen', c.ui.state().step === 'done');

  // the override, through the checkbox
  const d = loadUi({ storage: mine });
  d.ui.onText(text);
  d.tick('userConfig', true);
  ok('ticking "Use the backup\'s copy instead" redraws the summary, still without writing', /as you chose/.test(d.panel.innerHTML) && d.snapshotOf() === start);
  d.click('apply');
  ok('...and Restore now then replaces just that', stored(Object.fromEntries(d.data), 'userConfig').northStar.target === 'Lean 195');

  // app.js cannot be told to reload its pages: its next save would overwrite a restore, so nothing is written
  const g = loadUi({ storage: mine, noReload: true });
  g.ui.onText(text);
  g.click('apply');
  ok('without the app\'s reload hook nothing is written, and the panel says why', g.ui.state().step === 'error' && /cannot restore a backup right now/.test(g.panel.innerHTML) && g.snapshotOf() === start && g.writesSeen.length === 0, g.panel.innerHTML.slice(0, 160));

  // signed in: the restore went to the account, so the undo has to go there too, and the panel says which it is
  const si = loadUi({ storage: mine, uid: 'U1' });
  si.ui.onText(text);
  si.click('apply');
  ok('signed in: the result says the restore is also sent to the account', /also sent to your account/.test(si.panel.innerHTML));
  ok('control: signed out it does not', (() => { const so = loadUi({ storage: mine }); so.ui.onText(text); so.click('apply'); return so.ui.state().step === 'done' && !/your account/.test(so.panel.innerHTML); })());
  si.click('undo');
  const siTomb = JSON.parse(si.data.get('nbd_dsp_tomb') || '[]');
  ok('signed in, Undo: the pages the restore added are tombstoned so the account deletes them too', si.ui.state().step === 'undone' && siTomb.includes('11') && siTomb.includes('12') && stored(Object.fromEntries(si.data), 'pages').length === 1 && !si.data.has('nbd_dsp_restored'), si.data.get('nbd_dsp_tomb'));
  ok('...the panel says the account is told, and names what will come back from it', /your account is being told too/.test(si.panel.innerHTML) && /Your account already has a copy of: [^<]*Workouts[^<]*\. It was taken off this device, but it will come back/.test(si.panel.innerHTML), si.panel.innerHTML.slice(0, 600));
  ok('...and the cloud is asked to sync again after the undo', si.calls.filter((c) => c === 'cloud-retry').length === 2);
  ok('control: signed out, the undone panel makes no claim about an account', !/account/.test(a.panel.innerHTML) && a.ui.state().step === 'undone');

  const e = loadUi({ storage: {} });
  e.click('pick');
  e.click('save-first');
  ok('the button opens the file picker; "Save a copy first" asks the export for a backup', e.calls.join() === 'file-click,saveBackup');
  const f = loadUi({ storage: mine });
  const input = f.pick('<img src=x onerror=alert(1)>.json', text);
  ok('picking a file reads it and shows the summary, with the file\'s name', f.ui.state().step === 'review' && /&lt;img src=x onerror=alert\(1\)&gt;\.json/.test(f.panel.innerHTML));
  ok('...the name is escaped (a file can be called anything)', !/<img/.test(f.panel.innerHTML));
  ok('...and the picker is cleared, so the same file can be picked again', input.value === '');
  f.pick('huge.json', text, 50 * 1024 * 1024);
  ok('a file far too big to be a backup is refused without being read', f.ui.state().step === 'error' && /too big/.test(f.panel.innerHTML) && f.snapshotOf() === start);
  f.pick('locked.json', () => { throw new Error('no'); });
  ok('a file the browser cannot open says so', f.ui.state().step === 'error' && /could not be opened/.test(f.panel.innerHTML) && f.snapshotOf() === start);
  f.pick('weight.csv', '﻿date,lbs\r\n2026-11-01,200\r\n');
  ok('picking one of the CSV files explains which file to pick', /CSV/.test(f.panel.innerHTML) && /daily-success-everything/.test(f.panel.innerHTML));
}

console.log('K. wiring');
{
  const idx = fs.readFileSync(path.join(DS, 'index.html'), 'utf8');
  const tagAt = (name) => idx.indexOf('/pro/daily-success/js/' + name);
  ok('index.html loads export-logic, restore-logic, export-ui, restore-ui in that order, deferred', tagAt('export-logic.js') > 0 && tagAt('export-logic.js') < tagAt('restore-logic.js') && tagAt('restore-logic.js') < tagAt('export-ui.js') && tagAt('export-ui.js') < tagAt('restore-ui.js') &&
    /restore-logic\.js\?v=\d+" defer/.test(idx) && /restore-ui\.js\?v=\d+" defer/.test(idx));
  // restore-ui.js calls these app.js globals after it writes. If one is renamed, a restore refuses (loadPages) or leaves the screen stale.
  const globals = new Set([...fs.readFileSync(path.join(DS, 'js', 'app.js'), 'utf8').matchAll(/^function (\w+)\(/gm)].map((m) => m[1]));
  ok('app.js still has the hooks a restore calls: loadPages, dsRefreshView, flushDirty, hideBanner', ['loadPages', 'dsRefreshView', 'flushDirty', 'hideBanner'].every((n) => globals.has(n)), [...globals].filter((n) => /load|Refresh|flush|Banner/.test(n)).join());
}

// The REAL ds-firebase-sync.js (tests/helpers/ds-sync-harness.js: an in-memory cloud) after a restore has written to the device.
const { boot } = require('./helpers/ds-sync-harness.js');
const restoreInto = (h, backup, skipKey) => {
  const raw = Object.fromEntries(R.localKeys().map((k) => [k, h.store.has(k) ? h.store.get(k) : null]));
  const p = R.plan(backup, raw, OPTS);
  p.writes.forEach((w) => { if (w.key === skipKey) return; if (w.value == null) h.store.delete(w.key); else h.store.set(w.key, w.value); });
  return p;
};
(async () => {
  console.log('L. the cloud sync after a restore (signed in)');
  {
    const p1 = page(1, '2026-11-20', { a: 'one' }, 1000);
    const cloud = () => ({ 'users/U1/ds_pages/1': Object.assign({}, p1), 'users/U1/ds_pages/2': { id: 2, deleted: true } });   // page 2 was deleted from another device
    const backup = backupOf(fileOf(store('pages', [p1, page(2, '2026-11-21', { a: 'two' }, 500), page(3, '2026-11-22', { a: 'three' }, 600)])));
    const ids = (h) => (h.read('nbd_dsp_v1') || []).map((p) => p.id).join();

    const h = boot({ storage: { nbd_dsp_v1: [p1], nbd_last_uid: 'U1' }, cloud: cloud(), window: { NBDCoach: COACH } });
    await h.signIn('U1'); await h.advance(5000);
    restoreInto(h, backup);
    ok('the restore put pages 2 and 3 on the device', ids(h) === '1,2,3');
    await h.signIn('U1'); await h.advance(5000);   // the app comes back and pulls before anything was pushed
    ok('the next pull does not drop the page the cloud still calls deleted', ids(h) === '1,2,3', ids(h));
    ok('...the cloud is told it is back, with its content', h.cloud.get('users/U1/ds_pages/2').deleted === false && h.cloud.get('users/U1/ds_pages/2').data.a === 'two');
    ok('...the page that was only in the backup is in the cloud too', !!h.cloud.get('users/U1/ds_pages/3') && h.cloud.get('users/U1/ds_pages/3').data.a === 'three');
    ok('...and the "restored" marks are cleared once the cloud has them', h.read('nbd_dsp_restored') === null);
    await h.signIn('U1'); await h.advance(5000);
    ok('a later pull still has all three', ids(h) === '1,2,3');

    const c = boot({ storage: { nbd_dsp_v1: [p1], nbd_last_uid: 'U1' }, cloud: cloud(), window: { NBDCoach: COACH } });
    await c.signIn('U1'); await c.advance(5000);
    restoreInto(c, backup, 'nbd_dsp_restored');
    await c.signIn('U1'); await c.advance(5000);
    ok('control: without the mark the same pull deletes the restored page again', ids(c) === '1,3', ids(c));

    const r = boot({ storage: { nbd_dsp_v1: [p1], nbd_last_uid: 'U1' }, cloud: cloud(), window: { NBDCoach: COACH } });
    await r.signIn('U1'); await r.advance(5000);
    restoreInto(r, backup);
    await r.window.NBDDsCloud.retry(); await r.advance(5000);   // what restore-ui.js does right after writing
    ok('the push restore-ui asks for sends both pages at once', r.cloud.get('users/U1/ds_pages/2').deleted === false && !!r.cloud.get('users/U1/ds_pages/3') && ids(r) === '1,2,3');
  }

  console.log('M. a restored setting and the cloud\'s copy at the next sign-in');
  {
    const money = (pay, at) => Object.assign({}, store('money', { pay }), at ? { nbd_ds_money_at: String(at) } : {});
    const signInAfterRestore = async (file, cloudDoc) => {
      const h = boot({ storage: {}, cloud: cloudDoc ? { 'userSettings/U1': cloudDoc } : {}, window: { NBDCoach: COACH } });   // a signed-out, empty device
      restoreInto(h, backupOf(file));
      await h.signIn('U1'); await h.advance(5000);
      return { local: h.read('nbd_ds_money'), cloud: (h.cloud.get('userSettings/U1') || {}).dsMoney, cloudAt: (h.cloud.get('userSettings/U1') || {}).dsMoneyAt };
    };
    const newerCloud = await signInAfterRestore(fileOf(money(2000, 5000)), { dsMoney: { pay: 3000 }, dsMoneyAt: 9000 });
    ok('the cloud holds a NEWER money plan: it wins, the restored one does not overwrite it', newerCloud.local.pay === 3000 && newerCloud.cloud.pay === 3000, JSON.stringify(newerCloud));
    const olderCloud = await signInAfterRestore(fileOf(money(2000, 5000)), { dsMoney: { pay: 1000 }, dsMoneyAt: 1000 });
    ok('the cloud holds an OLDER one: the restored plan wins and is sent up with the backup\'s own time', olderCloud.local.pay === 2000 && olderCloud.cloud.pay === 2000 && olderCloud.cloudAt === 5000, JSON.stringify(olderCloud));
    const emptyCloud = await signInAfterRestore(fileOf(money(2000, 5000)), null);
    ok('the cloud has none: the restored plan is sent up', emptyCloud.local.pay === 2000 && emptyCloud.cloud && emptyCloud.cloud.pay === 2000);
    const oldFile = JSON.stringify(Object.assign({}, V1));
    const v1Cloud = await signInAfterRestore(oldFile, { dsMoney: { pay: 3000 }, dsMoneyAt: 10 });
    ok('an older-format backup carries no stamp: any copy the cloud holds wins', v1Cloud.local.pay === 3000 && v1Cloud.cloud.pay === 3000, JSON.stringify(v1Cloud));
    const v1Empty = await signInAfterRestore(oldFile, null);
    ok('...and with nothing in the cloud the restored plan is kept and sent up', v1Empty.local.pay === 2000 && v1Empty.cloud && v1Empty.cloud.pay === 2000, JSON.stringify(v1Empty));
  }

  console.log('N. undo after the restore reached the account (signed in)');
  {
    const p1 = page(1, '2026-11-20', { a: 'one' }, 1000);
    const backup = backupOf(fileOf(Object.assign({}, store('pages', [page(1, '2026-11-20', { a: 'from backup' }, 2000), page(3, '2026-11-22', { a: 'three' }, 600)]), store('money', { pay: 2000 }), { nbd_ds_money_at: '8000' })));
    const ids = (h) => (h.read('nbd_dsp_v1') || []).map((p) => p.id).join();
    const run = async (cloudAware, closedRightAfter) => {
      const h = boot({ storage: Object.assign({ nbd_dsp_v1: [p1], nbd_last_uid: 'U1', nbd_ds_money_at: '5000' }, store('money', { pay: 1000 })),
        cloud: { 'users/U1/ds_pages/1': Object.assign({}, p1), 'userSettings/U1': { dsMoney: { pay: 1000 }, dsMoneyAt: 5000 } }, window: { NBDCoach: COACH } });
      const rawNow = () => Object.fromEntries(R.localKeys().map((k) => [k, h.store.has(k) ? h.store.get(k) : null]));
      await h.signIn('U1'); await h.advance(5000);
      const raw = rawNow();
      const p = R.plan(backup, raw, OPTS);
      const snap = R.snapshot(p, raw, h.now());
      p.writes.forEach((w) => { if (w.value == null) h.store.delete(w.key); else h.store.set(w.key, w.value); });
      await h.window.NBDDsCloud.retry(); await h.advance(5000);   // restore-ui.js refreshApp
      const sent = { page3: !!h.cloud.get('users/U1/ds_pages/3') && !h.cloud.get('users/U1/ds_pages/3').deleted, page1: h.cloud.get('users/U1/ds_pages/1').data.a, money: h.cloud.get('userSettings/U1').dsMoney.pay };
      const u = R.undo(snap, rawNow(), cloudAware ? { cloud: !!h.window.NBDDsAuth.uid(), now: h.now() } : undefined);
      u.writes.forEach((w) => { if (w.value == null) h.store.delete(w.key); else h.store.set(w.key, w.value); });
      const atUndo = ids(h);
      if (!closedRightAfter) { await h.window.NBDDsCloud.retry(); await h.advance(5000); }   // restore-ui.js refreshApp again
      await h.signIn('U1'); await h.advance(5000);                // the next app open pulls
      await h.signIn('U1'); await h.advance(5000);
      return { h, u, sent, atUndo };
    };
    const good = await run(true);
    ok('control: the restore had reached the account (page 3, the newer page 1, the newer money plan)', good.sent.page3 && good.sent.page1 === 'from backup' && good.sent.money === 2000, JSON.stringify(good.sent));
    ok('after Undo and the next two pulls, the page the restore added stays gone', good.atUndo === '1' && ids(good.h) === '1', ids(good.h));
    ok('...the account has it as deleted', good.h.cloud.get('users/U1/ds_pages/3').deleted === true);
    ok('...page 1 has its old content again, on the device and in the account', good.h.read('nbd_dsp_v1')[0].data.a === 'one' && good.h.cloud.get('users/U1/ds_pages/1').data.a === 'one', JSON.stringify(good.h.read('nbd_dsp_v1')[0].data));
    ok('...the money plan is the old one again, on the device and in the account', good.h.read('nbd_ds_money').pay === 1000 && good.h.cloud.get('userSettings/U1').dsMoney.pay === 1000, JSON.stringify(good.h.cloud.get('userSettings/U1')));
    ok('...and no tombstone or mark is left waiting', good.h.read('nbd_dsp_tomb') === null && good.h.read('nbd_dsp_restored') === null);
    const naive = await run(false);
    ok('control: an undo that only rewrites the device does not hold (the page the restore added returns)', naive.atUndo === '1' && ids(naive.h) === '1,3', ids(naive.h));
    // The app is closed (or offline) right after Undo, so nothing is pushed before the next pull: the stamps alone have to carry it.
    const shut = await run(true, true);
    ok('Undo, then the app is closed before it can push: the next pull still keeps all of it undone', ids(shut.h) === '1' && shut.h.read('nbd_dsp_v1')[0].data.a === 'one' && shut.h.read('nbd_ds_money').pay === 1000 && shut.h.cloud.get('users/U1/ds_pages/3').deleted === true && shut.h.cloud.get('userSettings/U1').dsMoney.pay === 1000, ids(shut.h) + ' ' + JSON.stringify(shut.h.read('nbd_ds_money')));
    const shutNaive = await run(false, true);
    ok('control: there the device-only undo loses the page, the page content and the money plan to the account', ids(shutNaive.h) === '1,3' && shutNaive.h.read('nbd_dsp_v1')[0].data.a === 'from backup' && shutNaive.h.read('nbd_ds_money').pay === 2000, ids(shutNaive.h) + ' ' + JSON.stringify(shutNaive.h.read('nbd_ds_money')));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
