/**
 * tests/crm-list-sort-newest-first-2026-12-12.test.js — the pipeline list's
 * default "Last activity" sort is newest first (Joe's live test, 2026-12-12).
 *
 * crm-list-view.js started with _sortDir = 1 (ascending), so the default
 * sort put the lead untouched the longest at the top. The header click and the
 * phone's sort select already set activity to -1; only the default and every
 * sort saved from it ({ key: 'activity', dir: 1 }) were backwards. "Last
 * activity" also read updatedAt only; it now takes the latest of the fields
 * stale-leads-cleanup.js lastActivityMs reads.
 *
 * Runs the shipped sort-state block and the row helpers in a vm.
 * Run: node tests/crm-list-sort-newest-first-2026-12-12.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('CRM LIST — Last activity sorts newest first');
const { ok, section } = T;

const LV = K.read('docs/pro/js/crm-list-view.js');
const slice = (from, to) => { const a = LV.indexOf(from); const b = LV.indexOf(to, a); return a >= 0 && b > a ? LV.slice(a, b) : ''; };
const STATE = slice("  let _sortKey = 'activity';", '  let _lastList');
const HELPERS = slice('  function _toDate(v) {', '  function _ageDays(d)');
const SORTS = slice('  const _SORTS = {', '  function _sortBy(key) {');

function load(saved) {
  const store = {};
  if (saved !== undefined) store['nbd-crm-list-sort'] = JSON.stringify(saved);
  const ctx = vm.createContext({ JSON, Date, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    window: {}, _name: (l) => l.n || '', _stageKeyOf: () => 'new', _money: () => 0 });
  vm.runInContext(STATE + HELPERS + SORTS + '\nthis.k = _sortKey; this.d = _sortDir; this.save = _saveSort; this.sorted = _sorted; this.activity = _activity;', ctx);
  return { ctx, store };
}

section('default and migration');
ok('the slices were found (positive control)', STATE.length > 100 && HELPERS.length > 100 && SORTS.length > 100);
{
  const { ctx } = load();
  ok('no saved sort: Last activity, newest first', ctx.k === 'activity' && ctx.d === -1, ctx.k + '/' + ctx.d);
}
{
  const { ctx } = load({ key: 'activity', dir: 1 });
  ok('a sort saved before the fix with activity ascending (the old default) moves to newest first', ctx.k === 'activity' && ctx.d === -1, ctx.k + '/' + ctx.d);
}
{
  const { ctx, store } = load({ key: 'activity', dir: 1, v: 2 });
  ok('…but an ascending activity sort chosen after the fix is kept', ctx.d === 1);
  ctx.save();
  ok('saved sorts carry the version mark', JSON.parse(store['nbd-crm-list-sort']).v === 2);
}
{
  const { ctx } = load({ key: 'value', dir: -1 });
  ok('other saved sorts are untouched', ctx.k === 'value' && ctx.d === -1);
}

section('what "Last activity" means');
{
  const { ctx } = load();
  const day = (d) => new Date(Date.UTC(2026, 11, d));
  const stale = { n: 'stale', createdAt: day(1), updatedAt: day(2) };
  const called = { n: 'called', createdAt: day(1), updatedAt: day(2), lastContactedAt: { toDate: () => day(11) } };
  const moved = { n: 'moved', createdAt: day(1), stageStartedAt: { seconds: Date.UTC(2026, 11, 9) / 1000 } };
  const fresh = { n: 'fresh', createdAt: day(5), updatedAt: day(10) };
  ok('a call logged on its own field counts as activity', ctx.activity(called).getTime() === day(11).getTime());
  ok('a stage move stamped as a plain {seconds} Timestamp counts too', ctx.activity(moved).getTime() === Date.UTC(2026, 11, 9));
  const order = ctx.sorted([stale, moved, fresh, called]).map((l) => l.n).join(',');
  ok('default list order: most recent touch at the top', order === 'called,fresh,moved,stale', order);
}

T.done();
