/**
 * tests/ds-join-gaps-2026-11-30.test.js
 *
 * The gaps the 2026-11-29 Daily Success / Workout Coach join left (documentation/projects/SESSION-2026-11-29-small-apps-join.md, section 5):
 *   1. a Daily Success restore goes through the Workout Coach's own restore (coach-restore-logic.js) and keeps out a workout
 *      deleted on this device whose delete has not reached the cloud (nbd_ds_workouts_tomb); without the coach's restore loaded it
 *      still merges as before
 *   2. the download's weight list and weight CSV include imported weigh-ins (nbd_ds_weights); a typed weigh-in wins its day
 *   3. the Workout app's Full backup carries the sync stamps, so a restore does not read its settings as unstamped
 * (4. Focus redrawing after a goals save is checked in the browser: ds-focus-startup-2026-11-29.)
 *
 * Run: node tests/ds-join-gaps-2026-11-30.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const E = require(path.join(DS, 'export-logic.js'));
const R = require(path.join(DS, 'restore-logic.js'));
const C = require(path.join(DS, 'workout-coach-logic.js'));
const CR = require(path.join(DS, 'coach-restore-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const NOW = new Date(2026, 10, 30, 12).getTime();
const w = (id, date, mt) => ({ id, date, split: 'push', startedAt: mt - 3600000, finishedAt: mt, mt,
  exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, repRange: [5, 8], sets: [{ weight: 185, reps: 5, rpe: '', done: true }] }] });

console.log('\n1. restore keeps this device\'s deletes');
{
  const A = w('wA', '2026-11-20', NOW - 9e6), B = w('wB', '2026-11-22', NOW - 8e6), Cw = w('wC', '2026-11-24', NOW - 7e6);
  // the file was made before wB was deleted here; wB's delete is still waiting for the cloud
  const file = E.buildExport({ nbd_ds_workouts: JSON.stringify([A, B, Cw]) }, NOW - 5e6);
  const raw = { nbd_ds_workouts: JSON.stringify([A]), nbd_ds_workouts_tomb: JSON.stringify([{ id: 'wB', mt: NOW - 1e6 }]) };
  ok('the coach\'s delete list is read with the other keys', R.localKeys().includes('nbd_ds_workouts_tomb'));
  const backup = R.readBackup(JSON.stringify(file));
  const p = R.plan(backup, raw, { now: NOW, coach: C, coachRestore: CR });
  const write = (p.writes || []).find((x) => x.key === 'nbd_ds_workouts');
  const ids = write ? JSON.parse(write.value).map((s) => s.id).sort() : [];
  ok('the deleted workout stays out, the missing one comes in', ids.join() === 'wA,wC', JSON.stringify(ids));
  const row = (p.rows || []).find((r) => r.id === 'sessions') || {};
  ok('the dry run says it stays deleted', JSON.stringify(row.notes || p.notes || []).includes('1 workout you deleted on this device stays deleted.'), JSON.stringify(row));
  ok('the delete list is never written by a restore', !(p.writes || []).some((x) => x.key === 'nbd_ds_workouts_tomb'));
  const old = R.plan(backup, raw, { now: NOW, coach: C });
  const oldIds = JSON.parse(((old.writes || []).find((x) => x.key === 'nbd_ds_workouts') || { value: '[]' }).value).map((s) => s.id).sort();
  ok('without the coach\'s restore (or a file over its limits), the merge still keeps the delete out', oldIds.join() === 'wA,wC', JSON.stringify(oldIds));
  ok('the deleted one is not also counted as skipped', row.c && row.c.skipped === 0 && row.c.add === 1, JSON.stringify(row.c));
  const twoRaw = { nbd_ds_workouts: '[]', nbd_ds_workouts_tomb: JSON.stringify([{ id: 'wA', mt: NOW }, { id: 'wB', mt: NOW }]) };
  const two = R.plan(backup, twoRaw, { now: NOW, coach: C, coachRestore: CR });
  const twoRow = (two.rows || []).find((r) => r.id === 'sessions') || {};
  ok('two deletes: the plural note', JSON.stringify(twoRow.notes || []).includes('2 workouts you deleted on this device stay deleted.'), JSON.stringify(twoRow.notes));
  // a newer copy in the file of a workout kept out of the log here: the coach's restore takes it, and the count says so
  const A2 = Object.assign(w('wA', '2026-11-20', NOW - 2e6), { inLog: false });
  const fileN = E.buildExport({ nbd_ds_workouts: JSON.stringify([A2]) }, NOW - 1e6);
  const pN = R.plan(R.readBackup(JSON.stringify(fileN)), { nbd_ds_workouts: JSON.stringify([A]) }, { now: NOW, coach: C, coachRestore: CR });
  const rowN = (pN.rows || []).find((r) => r.id === 'sessions') || {};
  const wN = (pN.writes || []).find((x) => x.key === 'nbd_ds_workouts');
  ok('a newer copy marked out of the log counts as a replace, not kept', rowN.c && rowN.c.replace === 1 && rowN.c.kept === 0, JSON.stringify(rowN.c));
  ok('...and it is written', !!wN && JSON.parse(wN.value).some((x) => x.id === 'wA' && x.mt === NOW - 2e6), wN ? wN.value.slice(0, 120) : 'no write');
  const again = R.plan(backup, { nbd_ds_workouts: write.value, nbd_ds_workouts_tomb: raw.nbd_ds_workouts_tomb }, { now: NOW, coach: C, coachRestore: CR });
  ok('the same file again changes nothing', !(again.writes || []).some((x) => x.key === 'nbd_ds_workouts'));
}

console.log('\n2. imported weigh-ins in the download');
{
  const pages = [{ id: 'p1', dk: '2026-11-10', data: { 'bm-wt': '201.4' } }, { id: 'p2', dk: '2026-11-12', data: { 'bm-wt': '200' } }];
  const imported = { '2026-11-11': 200.84, '2026-11-12': 199, '2026-11-13': 9, 'junk': 200 };
  const raw = { nbd_dsp_v1: JSON.stringify(pages), nbd_ds_weights: JSON.stringify(imported) };
  const data = E.buildExport(raw, NOW);
  ok('the JSON list: typed and imported, the typed one wins its day, junk left out', JSON.stringify(data.weight) === JSON.stringify([{ date: '2026-11-10', lbs: 201.4 }, { date: '2026-11-11', lbs: 200.8 }, { date: '2026-11-12', lbs: 200 }]), JSON.stringify(data.weight));
  const csv = E.buildFiles(raw, NOW).find((f) => f.id === 'weight');
  ok('the CSV too, still date,lbs (it imports back)', csv.text === '﻿date,lbs\r\n2026-11-10,201.4\r\n2026-11-11,200.8\r\n2026-11-12,200\r\n' && /3 weigh-ins/.test(csv.count), JSON.stringify(csv.text) + ' ' + csv.count);
  const odd = E.weightReadings([{ id: 'q', dk: '2026-11-14', data: { 'bm-wt': '20' } }, { id: 'r', dk: '2026-11-15', data: { 'bm-wt': '2000' } }], { '2026-11-16': '201', '2026-11-17': 201 });
  ok('a typed typo (outside 60-700) and a text import are left out, as the weight trend does', JSON.stringify(odd) === JSON.stringify([{ date: '2026-11-17', lbs: 201 }]), JSON.stringify(odd));
  ok('no imports: as before', JSON.stringify(E.weightReadings(pages)) === JSON.stringify([{ date: '2026-11-10', lbs: 201.4 }, { date: '2026-11-12', lbs: 200 }]));
}

console.log('\n3. the Workout app\'s Full backup carries the stamps');
{
  const sandbox = { console, JSON, Object, Array, Date, Math, String, Number, Set, Map, setTimeout: () => 0,
    document: { addEventListener() {}, getElementById: () => null, readyState: 'complete' }, navigator: {}, localStorage: { getItem: () => null } };
  sandbox.window = sandbox; sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(DS, 'export-logic.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'workout', 'js', 'workout-export.js'), 'utf8'), sandbox);
  const raw = { nbd_ds_workouts: JSON.stringify([w('wA', '2026-11-20', NOW)]), nbd_ds_coach: JSON.stringify({ rotation: 'ul' }), nbd_ds_coach_at: String(NOW - 5000),
    nbd_ds_coach_routines: '[]', nbd_ds_coach_routines_at: String(NOW - 9000), nbd_dsp_v1: '[{"id":"secret"}]', nbd_dsp_v1_at: String(NOW) };
  const json = JSON.parse(sandbox.NBDWorkoutExport.files(raw, NOW).find((f) => f.id === 'json').text);
  ok('the coach settings and routines stamps are in it', json.stamps && json.stamps.nbd_ds_coach === NOW - 5000 && json.stamps.nbd_ds_coach_routines === NOW - 9000, JSON.stringify(json.stamps));
  ok('nothing outside the workout stores (no day pages, no their stamp)', !('pages' in json) && !('nbd_dsp_v1' in (json.stamps || {})), Object.keys(json).join());
  const back = R.readBackup(JSON.stringify(json));
  ok('Daily Success\'s restore reads the Workout app\'s file', back && back.ok === true, JSON.stringify(back).slice(0, 200));
  const local = { nbd_ds_coach: JSON.stringify({ rotation: 'full' }), nbd_ds_coach_at: String(NOW - 1000) };   // changed here after the file was made (file: NOW - 5000)
  const p = R.plan(back, local, { now: NOW, coach: C, coachRestore: CR });
  ok('its stamps count: this device\'s newer settings are kept, not replaced', !(p.writes || []).some((x) => x.key === 'nbd_ds_coach'), JSON.stringify(p.writes.map((x) => x.key)));
  const p2 = R.plan(back, { nbd_ds_coach: JSON.stringify({ rotation: 'full' }), nbd_ds_coach_at: String(NOW - 9e6) }, { now: NOW, coach: C, coachRestore: CR });
  ok('...and an older device copy takes the file\'s', (p2.writes || []).some((x) => x.key === 'nbd_ds_coach' && JSON.parse(x.value).rotation === 'ul'), JSON.stringify(p2.writes.map((x) => x.key)));
  ok('day pages are not touched by a Workout file', !(p.writes || []).some((x) => x.key === 'nbd_dsp_v1'));
  ok('(a Daily Success file without day pages is still refused)', R.readBackup(JSON.stringify({ app: 'No Big Deal Daily Success', format: 2 })).ok === false);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
