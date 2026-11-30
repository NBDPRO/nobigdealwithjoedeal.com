#!/usr/bin/env node
/**
 * Daily Success: "Download my data" is the COMPLETE backup (2026-11-29).
 *
 * The download used to leave out the end-of-day notes (and the look, custom themes, layout, font and unit). It is now
 * driven from ONE table, NBDExport.DATASETS (docs/pro/daily-success/js/export-logic.js): every store the tool keeps is
 * a row there, or is listed in NOT_EXPORTED with the reason it stays out. Section D is the guard for the next data set
 * somebody adds: a storage key the tool uses that is in neither list fails here, by name.
 *
 * Run: node tests/ds-backup-complete-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const E = require(path.join(DS, 'js', 'export-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ok  ' + label); passed++; }
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); failed++; }
}
const NOW = new Date(2026, 10, 29, 9, 30, 0);
const byId = (id) => E.DATASETS.find((d) => d.id === id);

/** One realistic stored value per data set, keyed by data set id. */
const SAMPLE = {
  pages: [{ id: 11, dk: '2026-11-27', suf: 1, name: '', data: { 'l-win': 'Signed the Miller roof' }, kpi: { doors: 0 }, exercises: [], objections: [], commissions: [], mt: 1000 }],
  sessions: [{ id: 's1', date: '2026-11-27', split: 'Push', mt: 5, exercises: [] }],
  coachSettings: { rotation: 'ppl', workoutsPerWeek: 4 },
  food: { favorites: [{ name: 'Shake', p: 40, cal: 300 }], targets: { calories: 2400, protein: 200 } },
  userConfig: { floors: [{ id: 'qs1', label: 'Sleep 7+ hrs' }], northStar: { target: 'Lean 195' } },
  goalTargets: { d: 1, r: 2, c: 3 },
  reviews: { goal: { start: 210, goal: 195 }, weeks: { '2026-11-22': { scary: 'Call the adjuster' } } },
  money: { pay: 2000, bills: [{ name: 'Truck', amount: 450 }] },
  streak: 6,
  measurements: [{ date: '2026-11-20', site: 'waist', mm: 900 }],
  routines: [{ id: 'r1', name: 'Push A', lifts: [] }],
  customLifts: [{ id: 'c1', name: 'Sled push' }],
  checkins: { '2026-11-27': { sleep: 3, sore: 2, energy: 3 } },
  exerciseNotes: { bb_bench: { '2026-11-27': 'elbows in' } },
  liveWorkout: { id: 'live1', date: '2026-11-29', exercises: [] },
  eod: { '2026-11-27': { body: 3, win: 'Booked two inspections', tomorrow: 'Call Dana', at: 77 } },
  look: { theme: 'forest', accent: 'teal' },
  wkLook: { theme: 'midnight', accent: '' },
  customThemes: [{ id: 'custom-1700000000000', name: 'Mine', cat: 'custom', plan: 'command', accent: '#bd5728', bg: '#101010', s: '#202020', tc: '#ffffff', m: '#aaaaaa' }],
  layout: 'rings',
  font: 'nbd-default',
  measureUnit: 'cm',
  plannedGoals: { v: 1, vision: { text: 'Lean 195 and two crews', dk: '2026-11-01', at: 9 }, why: { text: 'The kids', at: 9 }, months: { '2026-11': { big3: { fin: 'Pay off Chase', phys: '195', pers: 'Read 2 books' }, at: 9, review: null } } },
  importedWeights: { '2026-11-20': 203.2, '2026-11-21': 202.8 },
};
const rawOf = (sample) => {
  const raw = {};
  E.DATASETS.forEach((d) => { if (sample[d.id] !== undefined) raw[d.key] = d.shape === 'text' ? sample[d.id] : d.shape === 'number' ? String(sample[d.id]) : JSON.stringify(sample[d.id]); });
  return raw;
};

console.log('A. the table');
ok('there is one table and every row is complete', Array.isArray(E.DATASETS) && E.DATASETS.length >= 20 &&
  E.DATASETS.every((d) => d.id && d.key && d.label && ['array', 'object', 'text', 'number'].includes(d.shape) && typeof d.merge === 'string'));
ok('ids and keys are unique', new Set(E.DATASETS.map((d) => d.id)).size === E.DATASETS.length && new Set(E.DATASETS.map((d) => d.key)).size === E.DATASETS.length);
ok('every merge rule is one restore-logic knows', E.DATASETS.every((d) => ['pages', 'sessions', 'byId', 'dateSite', 'byDay', 'byLiftDay', 'dayValue', 'parts', 'whole', 'fill', 'none'].includes(d.merge)), E.DATASETS.map((d) => d.merge).join());
ok('a "parts" row names its parts', E.DATASETS.filter((d) => d.merge === 'parts').every((d) => d.parts && Object.keys(d.parts).length > 0));
ok('this test has a sample for every row (add one when you add a row)', E.DATASETS.every((d) => SAMPLE[d.id] !== undefined), E.DATASETS.filter((d) => SAMPLE[d.id] === undefined).map((d) => d.id).join());
ok('KEYS is derived from the table (old names still resolve)', E.KEYS.pages === 'nbd_dsp_v1' && E.KEYS.tomb === 'nbd_dsp_tomb' && E.KEYS.config === 'nbd_user_config' &&
  E.KEYS.goals === 'nbd_gt' && E.KEYS.coach === 'nbd_ds_coach' && E.KEYS.sessions === 'nbd_ds_workouts' && E.KEYS.eod === 'nbd_ds_eod');
ok('rawKeys(): every row, the tombstones, and the stamp of each synced row', E.DATASETS.every((d) => E.rawKeys().includes(d.key) && (!d.synced || E.rawKeys().includes(d.key + '_at'))) && E.rawKeys().includes('nbd_dsp_tomb'));

console.log('B. every data set reaches the file');
const raw = rawOf(SAMPLE);
raw['nbd_ds_eod_at'] = '1764400000000';
raw['nbd_ds_money_at'] = '1764300000000';
const data = E.buildExport(raw, NOW);
E.DATASETS.forEach((d) => {
  ok(d.id + ' (' + d.key + ') is in the JSON as stored', JSON.stringify(data[d.id]) === JSON.stringify(SAMPLE[d.id]), JSON.stringify(data[d.id]));
});
ok('the end-of-day notes are there (the bug: they were not)', data.eod['2026-11-27'].win === 'Booked two inspections');
ok('format 2, with the app name and the time', data.format === 2 && E.FORMAT === 2 && data.app === 'No Big Deal Daily Success' && data.exportedAt === NOW.toISOString());
ok('stamps: when each synced data set last changed, by storage key', data.stamps['nbd_ds_eod'] === 1764400000000 && data.stamps['nbd_ds_money'] === 1764300000000);
ok('a data set with no stamp has no entry (never a made-up time)', !('nbd_ds_food' in data.stamps) && !('nbd_dsp_v1' in data.stamps));
ok('the weight readings are still worked out for the reader', Array.isArray(data.weight));
const file = E.buildFiles(raw, NOW).find((f) => f.id === 'json');
ok('the file row says how many end-of-day notes it holds', /1 day pages · 1 workouts · 1 end-of-day notes/.test(file.count), file.count);
ok('the downloaded text parses back to the same data', JSON.stringify(JSON.parse(file.text)) === JSON.stringify(data));

console.log('C. empty and broken stores');
const empty = E.buildExport({}, NOW);
ok('nothing stored: lists are [], maps are {}, the rest null or 0', E.DATASETS.every((d) => {
  const v = empty[d.id];
  if (d.empty === null) return v === null;
  return d.shape === 'array' ? Array.isArray(v) && !v.length : d.shape === 'object' ? JSON.stringify(v) === '{}' : d.shape === 'number' ? v === 0 : v === null;
}), JSON.stringify(empty));
const junk = E.buildExport({ nbd_ds_eod: '[1,2]', nbd_ds_measurements: '{"a":1}', 'nbd-customs': '"x"', nbd_ds_money: '42', nbd_ds_layout: '', nbd_ds_money_at: 'soon' }, NOW);
ok('a store holding the wrong shape is exported as empty, not passed through', JSON.stringify(junk.eod) === '{}' && junk.measurements.length === 0 && junk.customThemes.length === 0 && JSON.stringify(junk.money) === '{}' && junk.layout === null);
ok('a stamp that is not a number is left out', !('nbd_ds_money' in junk.stamps));
ok('deleted pages still never leave (flag and tombstone)', E.buildExport({ nbd_dsp_v1: JSON.stringify([{ id: 1, dk: '2026-11-01', deleted: true, data: {} }, { id: 2, dk: '2026-11-02', data: {} }, { id: 3, dk: '2026-11-03', data: {} }]), nbd_dsp_tomb: '["2"]' }, NOW).pages.map((p) => p.id).join() === '3');

console.log('D. no store is left out by accident');
// Every 'nbd_…' string the tool's own scripts use is a storage key (event names and element ids use hyphens). Each must be a
// row in DATASETS, a row's stamp, or in NOT_EXPORTED with its reason.
const jsDir = path.join(DS, 'js');
const sources = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => path.join(jsDir, f)).concat([path.join(DS, 'ds-firebase-sync.js')]);
const HYPHEN_KEYS = ['nbd-theme', 'nbd-font', 'nbd-customs', 'nbd-welcome-seen', 'ds-theme'];
function keysUsed(files) {
  const found = new Set();
  files.forEach((f) => {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/['"`](nbd_[a-z0-9_]+)['"`]/g)) found.add(m[1]);
    HYPHEN_KEYS.forEach((k) => { if (text.includes("'" + k + "'") || text.includes('"' + k + '"')) found.add(k); });
  });
  return [...found].sort();
}
function unregistered(used, datasets, notExported) {
  const known = new Set(datasets.map((d) => d.key).concat(Object.keys(notExported), ['nbd_ds_photos']));
  return used.filter((k) => !known.has(k) && !(k.endsWith('_at') && known.has(k.slice(0, -3))));
}
const used = keysUsed(sources);
ok('the scan really finds the stores (control)', used.length >= 30 && ['nbd_dsp_v1', 'nbd_ds_eod', 'nbd_ds_money', 'nbd_ds_coach_ready', 'nbd-customs'].every((k) => used.includes(k)), used.length + ' keys');
const missing = unregistered(used, E.DATASETS, E.NOT_EXPORTED);
ok('every storage key the tool uses is in the backup table or listed as left out on purpose', missing.length === 0,
  missing.join(', ') + ' — add ONE row to DATASETS in export-logic.js (or list the key in NOT_EXPORTED with the reason)');
ok('the guard can fail: without the end-of-day row it names nbd_ds_eod', unregistered(used, E.DATASETS.filter((d) => d.id !== 'eod'), E.NOT_EXPORTED).join() === 'nbd_ds_eod');
ok('nothing is both backed up and listed as left out', E.DATASETS.every((d) => !(d.key in E.NOT_EXPORTED)));
ok('every left-out key says why', Object.values(E.NOT_EXPORTED).every((why) => typeof why === 'string' && why.length > 10));
ok('only tracker stores are read: no CRM key is in the table', E.DATASETS.every((d) => /^(nbd_dsp_|nbd_ds_|nbd_wk_look$|nbd_user_config$|nbd_gt$|nbd_streak$|nbd-customs$|nbd-font$)/.test(d.key)), E.DATASETS.map((d) => d.key).join());
ok('the page reads every store the table lists (export-ui asks rawKeys, not a list of its own)', byId('eod') && /X\(\)\.rawKeys\(\)/.test(fs.readFileSync(path.join(jsDir, 'export-ui.js'), 'utf8')));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
