/**
 * daily-streak-2026-12-29.test.js: the line under Today's headline that says how many work days in a row every
 * follow-up was done the day it was due (flag dailyStreaks, off). The count runs on made-up tasks in three time zones;
 * the real daily-streak.js paints into the repo's small DOM.
 *
 * Run: node tests/daily-streak-2026-12-29.test.js
 */
'use strict';
const { execFileSync } = require('child_process');
const vm = require('vm');
if (!process.env.NBD_STREAK_TZ) {
  let bad = false;
  ['America/New_York', 'Pacific/Auckland', 'UTC'].forEach((tz) => {
    try { process.stdout.write(execFileSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { TZ: tz, NBD_STREAK_TZ: tz }) })); }
    catch (e) { bad = true; process.stdout.write(String(e.stdout || '') + String(e.stderr || '')); }
  });
  process.exit(bad ? 1 : 0);
}
const { read, suite, makeDom, stripJsComments } = require('./lib/src-kit');
const { ok, section, done } = suite('Follow-up days in a row (' + process.env.TZ + ')');
const D = require('../docs/pro/js/daily-streak.js');

const at = (y, m, d, h) => new Date(y, m - 1, d, h === undefined ? 10 : h).getTime();
const T = (due, doneAt, more) => Object.assign({ dueDate: due, done: !!doneAt, completedAt: doneAt || null }, more || {});
// Thursday Dec 17, 2026, 3 PM. That week: Mon 14, Tue 15, Wed 16. The weekend before: Sat 12, Sun 13.
const NOW = at(2026, 12, 17, 15);
const WEEK = [T('2026-12-14', at(2026, 12, 14)), T('2026-12-15', at(2026, 12, 15)), T('2026-12-16', at(2026, 12, 16, 23))];
const n = (tasks, off, now) => D.count(tasks, now || NOW, off).days;

section('what counts');
ok('three finished days in a row, late at night included', n(WEEK) === 3);
ok('nothing at all is no days', n([]) === 0 && D.line(D.count([], NOW)) === '');
ok('today joins once all of today\'s are done', n(WEEK.concat(T('2026-12-17', at(2026, 12, 17, 9)))) === 4);
ok('today still open changes nothing yet', n(WEEK.concat(T('2026-12-17'))) === 3 && n(WEEK.concat(T('2026-12-17', at(2026, 12, 17, 9)), T('2026-12-17'))) === 3);
ok('one left undone ends the row', n([T('2026-12-14', at(2026, 12, 14)), T('2026-12-15'), T('2026-12-16', at(2026, 12, 16))]) === 1);
ok('done a day late is not done that day', n([T('2026-12-15', at(2026, 12, 16)), T('2026-12-16', at(2026, 12, 16))]) === 1);
ok('done early is done', n([T('2026-12-15', at(2026, 12, 11)), T('2026-12-16', at(2026, 12, 16))]) === 2);
ok('one of three late spoils that day', n([T('2026-12-15', at(2026, 12, 15)), T('2026-12-16', at(2026, 12, 16)), T('2026-12-16', at(2026, 12, 17, 8))]) === 0);
ok('an old one still open only touches its own day', n(WEEK.concat(T('2026-12-10'))) === 3);
ok('a tick made this second, with no time yet, counts for today only', n(WEEK.concat({ dueDate: '2026-12-17', done: true })) === 4 && n([{ dueDate: '2026-12-16', done: true }]) === 0);
ok('calendar entries, deleted ones, undated ones and waiting on the customer are not follow-ups', n(WEEK.concat(T('2026-12-15', 0, { type: 'event' }), T('2026-12-15', 0, { deleted: true }), T('', 0), T('2026-12-15', 0, { kind: 'promise', promiseKind: 'waiting' }))) === 3);
ok('a server time and a due date with a time on it both read', n([{ dueDate: '2026-12-16T09:00', done: true, completedAt: { seconds: at(2026, 12, 16) / 1000 } }]) === 1);

section('a day off never ends it');
const FRI = T('2026-12-11', at(2026, 12, 11));
ok('a weekend is passed over, even with one left open on Saturday', n(WEEK.concat(FRI, T('2026-12-12'), T('2026-12-13'))) === 4);
ok('Saturday work does not add a day', n(WEEK.concat(FRI, T('2026-12-12', at(2026, 12, 12)))) === 4);
ok('a work day with nothing due is passed over', n([WEEK[0], WEEK[2]]) === 2);
const left = [WEEK[0], T('2026-12-15'), WEEK[2]];
ok('a day with Away on is passed over, also one that is still running', n(left, [{ startMs: at(2026, 12, 15, 7), endMs: at(2026, 12, 15, 20) }]) === 2 && n(left, [{ startMs: at(2026, 12, 15, 7), endMs: 0 }]) === 1 && n(left, [{ startMs: at(2026, 12, 8), endMs: at(2026, 12, 9) }]) === 1);

section('as far back as the tasks go');
{
  const many = [];
  for (let i = 0; i < 60; i++) { const d = new Date(2026, 11, 17 - i, 10); many.push(T(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), d.getTime())); }
  const s = D.count(many, NOW);
  ok('it stops where the finished tasks stop, and says at least', s.more === true && s.days === 22 && /at least 22 work days/.test(D.line(s)), JSON.stringify(s));
  ok('across the clock change it neither skips nor repeats a day', n([T('2026-10-30', at(2026, 10, 30)), T('2026-11-02', at(2026, 11, 2)), T('2026-11-03', at(2026, 11, 3))], null, at(2026, 11, 3, 23)) === 3 && n([T('2026-03-06', at(2026, 3, 6)), T('2026-03-09', at(2026, 3, 9))], null, at(2026, 3, 9, 0)) === 2);
}

section('the words');
ok('one day is not a row: no line', D.line({ days: 1, more: false }) === '');
ok('two days on, it says exactly what was counted', D.line({ days: 5, more: false }) === 'Every follow-up done the day it was due, 5 work days in a row.');
{
  const shown = (stripJsComments(read('docs/pro/js/daily-streak.js')).match(/'[^'\n]{12,}'/g) || []).join(' ');
  ok('nothing pushes, ranks, or says a row was lost', !/keep it up|don.t break|lost|streak ends|unstoppable|beat|rank|leader|hurry|!/i.test(shown.replace(/\[data-daily-streak\]|data-daily-streak/g, '')), shown);
  ok('it writes and sends nothing', !/setDoc|updateDoc|addDoc|localStorage|httpsCallable|fetch\(/.test(read('docs/pro/js/daily-streak.js')));
}

(async () => {
  section('on Today');
  const SRC = read('docs/pro/js/daily-streak.js');
  function page(o) {
    const { document, El } = makeDom(), on = {}, reads = [];
    Object.defineProperty(El.prototype, 'nextSibling', { get() { const c = this.parentNode.children; return c[c.indexOf(this) + 1] || null; } });
    document.body.innerHTML = '<section id="todayPlan"><div class="tp-hd"><div class="tp-title">Today</div></div><div class="tp-sec"></div></section>';
    const RealDate = Date, FakeDate = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
    const w = { document, _user: { uid: 'me' }, _userClaims: o.claims || {}, _leads: [{ id: 'a', userId: 'me' }, { id: 'b', userId: 'other' }], _taskCache: o.cache || { a: WEEK },
      NBDFlags: { enabled: (f) => f === 'dailyStreaks' && o.on !== false }, NBDTasks: { loaded: () => o.loaded !== false }, addEventListener: (t, f) => { on[t] = f; },
      db: {}, collection: (d, c) => c, where: (...a) => a, query: (...a) => a, getDocs: async (q) => { reads.push(q); if (o.refused) throw new Error('permission-denied'); return { docs: (o.away || []).map((x) => ({ data: () => x })) }; } };
    vm.runInNewContext(SRC, { window: w, Date: FakeDate });
    return { document, on, reads, w, text: () => { const e = document.querySelectorAll('[data-daily-streak]'); return e.map((x) => x.textContent).join('|'); } };
  }
  const p = page({});
  ok('one line, right under the headline', p.text() === 'Every follow-up done the day it was due, 3 work days in a row.' && p.document.getElementById('todayPlan').children[1].hasAttribute('data-daily-streak'));
  p.on['nbd:today-rendered']();
  ok('Today painting again does not double it', p.document.querySelectorAll('[data-daily-streak]').length === 1);
  ok('nothing extra is read while no day was missed', p.reads.length === 0);
  ok('switched off, tasks not in yet, or a look-only login: no line', page({ on: false }).text() === '' && page({ loaded: false }).text() === '' && page({ claims: { role: 'viewer' } }).text() === '');
  ok('somebody else\'s customers and tasks are not counted', page({ cache: { b: WEEK } }).text() === '' && page({ cache: { a: WEEK.map((t) => Object.assign({}, t, { userId: 'other' })) } }).text() === '' && /3 work days/.test(page({ cache: { a: WEEK, b: [T('2026-12-15')] } }).text()));
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const gone = page({ cache: { a: left.concat(FRI) }, away: [{ startMs: at(2026, 12, 15, 7), endMs: at(2026, 12, 15, 20) }] });
  ok('a missed day first shows what is sure', gone.text() === '');
  await tick();
  ok('then the owner\'s own away days are read once and passed over', gone.text() === 'Every follow-up done the day it was due, 3 work days in a row.' && gone.reads.length === 1 && JSON.stringify(gone.reads[0]) === '["away_windows",["companyId","==","me"]]', gone.text());
  gone.on['nbd:today-rendered'](); await tick();
  ok('and not read again', gone.reads.length === 1);
  const rep = page({ cache: { a: left }, claims: { companyId: 'co', role: 'sales_rep' } }); await tick();
  ok('a rep does not read the owner\'s away days', rep.reads.length === 0);
  const no = page({ cache: { a: left }, refused: true }); await tick();
  ok('a refused read changes nothing', no.text() === '' && no.reads.length === 1);
  done();
})();
