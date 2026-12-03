/**
 * tests/coach-guided-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 7 (coach-16): "Guide me" - the workout one set at a time: the set he is on now, the rest after it
 * and what comes next, with Back / Skip and a way back to all sets. The order is coach-guide-logic.js (window.NBDCoachGuide); the
 * screen is workout-coach.js.
 *
 * Run: node tests/coach-guided-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const G = require(path.join(DS, 'coach-guide-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;
const W = (done) => ({ warm: true, done: !!done });
const S = (done) => ({ done: !!done });
const tags = (st) => st.map((s) => s.i + '.' + s.j + (s.warm ? 'w' : '') + ':' + s.n + '/' + s.of + (s.tag ? ':' + s.tag : ''));

console.log('1. the order');
const solo = [{ sets: [W(), S(), S()] }, { sets: [S()] }];
ok('a lift on its own: its sets top to bottom, warm-ups numbered on their own', J(tags(G.steps(solo))) === J(['0.0w:1/1', '0.1:1/2', '0.2:2/2', '1.0:1/1']), J(tags(G.steps(solo))));
const ss = [{ pair: true, sets: [W(), S(), S()] }, { sets: [W(), S(), S(), S()] }, { sets: [S()] }];
ok('a superset: A\'s warm-ups, B\'s, then A1 B1 A2 B2 B3, then the next lift', J(tags(G.steps(ss))) === J(['0.0w:1/1', '1.0w:1/1', '0.1:1/2:A1', '1.1:1/3:B1', '0.2:2/2:A2', '1.2:2/3:B2', '1.3:3/3:B3', '2.0:1/1']), J(tags(G.steps(ss))));
ok('a flag on the last lift pairs with nothing; a flag on a B is ignored', J(tags(G.steps([{ sets: [S()] }, { pair: true, sets: [S()] }]))) === J(['0.0:1/1', '1.0:1/1'])
  && J(tags(G.steps([{ pair: true, sets: [S()] }, { pair: true, sets: [S()] }, { sets: [S()] }]))) === J(['0.0:1/1:A1', '1.0:1/1:B1', '2.0:1/1']));
ok('nothing to do: no steps', J(G.steps([])) === '[]' && J(G.steps(null)) === '[]' && J(G.steps([{}])) === '[]');

console.log('2. where he is');
const mid = [{ sets: [W(true), S(true), S()] }, { sets: [S(), S()] }];
ok('the set he is on: the first not done', G.current(mid, null) === 2);
ok('where he moved to wins, done or not', G.current(mid, { i: 1, j: 1 }) === 4 && G.current(mid, { i: 0, j: 0 }) === 0);
ok('a place that is no longer a set: back to the first not done', G.current(mid, { i: 5, j: 0 }) === 2 && G.current(mid, { i: 0, j: 9 }) === 2);
ok('every set done: -1', G.current([{ sets: [S(true)] }], null) === -1);
ok('the next not done after a step skips done ones', G.nextOpen([{ sets: [S(), S(true), S()] }], 0) === 2 && G.nextOpen(mid, 4) === -1);
ok('on and back one set, done or not; null at either end', J(G.move(mid, null, 1)) === J({ i: 1, j: 0 }) && J(G.move(mid, null, -1)) === J({ i: 0, j: 1 })
  && G.move(mid, { i: 0, j: 0 }, -1) === null && G.move(mid, { i: 1, j: 1 }, 1) === null);
ok('on means the very next set, even one already done', J(G.move([{ sets: [S(), S(true), S()] }], null, 1)) === J({ i: 0, j: 1 }));
ok('every set done: back goes to the last one', J(G.move([{ sets: [S(true), S(true)] }], null, -1)) === J({ i: 0, j: 1 }));
ok('the count is working sets only', J(G.count(mid)) === J({ done: 1, total: 4 }));

console.log('3. on the workout');
const LOAD = ['coach-guide-logic.js'];
const boot = (storage, load) => makeHarness({ load: load || LOAD, storage: Object.assign({ nbd_ds_workouts: [] }, storage), today: '2026-12-03' });
const h = boot();
h.click('start');
let page = K.parseTags(h.html());
const on = page.$('[data-coach-action="guide-on"]');
ok('the workout offers "Guide me", and shows every lift until then', !!on && /Guide me/.test(on.text) && on.attrs['aria-pressed'] === 'false' && /data-wc-block="0"/.test(h.html()) && !/data-wc-block="guide"/.test(h.html()));
h.click('guide-on');
let html = h.html();
page = K.parseTags(html);
const st = G.steps(h.live().exercises), first = st[0], x0 = h.live().exercises[first.i];
const name = (s) => (s.warm ? 'Warm-up ' + s.n + ' of ' + s.of : (s.tag ? s.tag + ' · ' : '') + 'Set ' + s.n + ' of ' + s.of);
ok('Guide me: one set on screen, the lift cards gone, and his choice is kept for next time', /data-wc-block="guide"/.test(html) && !/data-wc-block="0"/.test(html) && h.live().guided === true && h.settings().guided === true);
ok('now: the lift and which set', page.$('.wc-gd-name').text === x0.name && page.$('.wc-gd-kicker').text === 'Now · ' + name(first), page.$('.wc-gd-kicker').text);
ok('its weight x reps big, and one set row to fill in', !!page.$('.wc-gd-target') && /reps|\d s$/.test(page.$('.wc-gd-target').text) && page.$$('.wc-set').length === 1
  && !!page.$('[data-coach-field="weight"][data-i="' + first.i + '"][data-s="' + first.j + '"]'));
const n2 = st[1], x2 = h.live().exercises[n2.i];
ok('up next: the next set\'s lift and set', page.$('.wc-gd-next b').text === x2.name && page.$('.wc-gd-next small').text.indexOf(name(n2)) === 0, page.$('.wc-gd-next').text);
ok('Back is off on the first set; Skip and All sets are there', page.$('[data-coach-action="guide-go"][data-d="-1"]').has('disabled') && !page.$('[data-coach-action="guide-go"][data-d="1"]').has('disabled') && page.$$('[data-coach-action="guide-off"]').length === 2);
ok('no inline style; every button says what it does', page.all.every((e) => !e.has('style')) && page.$$('button').every((b) => (b.text || '').trim() || b.attrs['aria-label']));
h.click('guide-go', { d: 1 });
page = K.parseTags(h.html());
ok('Skip: the next set comes up, nothing is logged', page.$('.wc-gd-kicker').text === 'Now · ' + name(n2) && G.count(h.live().exercises).done === 0 && J(h.live().gd) === J({ i: n2.i, j: n2.j }));
h.click('guide-go', { d: -1 });
ok('Back: the set before', K.parseTags(h.html()).$('.wc-gd-kicker').text === 'Now · ' + name(first));
h.click('guide-go', { d: 1 });
h.click('done', { i: n2.i, s: n2.j });
html = h.html(); page = K.parseTags(html);
ok('Done on a set he skipped to: logged, and the first set not done comes back up', h.live().exercises[n2.i].sets[n2.j].done === true && page.$('.wc-gd-kicker').text === 'Now · ' + name(first) && h.live().gd === undefined);
const n3 = st[2], x3 = h.live().exercises[n3.i];
ok('up next skips a set already logged', page.$('.wc-gd-next b').text === x3.name && page.$('.wc-gd-next small').text.indexOf(name(n3)) === 0, page.$('.wc-gd-next').text);
ok('the rest runs on the guided screen (once: not in the foot as well)', page.$$('#wcRest').length === 1 && /wc-gd-rest/.test(page.$('#wcRest').attrs.class) && /Skip/.test(page.$('#wcRestBtn').text));
h.click('skip-rest');
ok('skipping the rest clears it', !K.parseTags(h.html()).$('#wcRest'));
h.click('done', { i: first.i, s: first.j });
page = K.parseTags(h.html());
const third = st.find((s, k) => k > 1);
ok('Done moves on to the next set not done', page.$('.wc-gd-kicker').text === 'Now · ' + name(third), page.$('.wc-gd-kicker').text);
h.click('guide-go', { d: -1 });
h.click('guide-go', { d: -1 });
page = K.parseTags(h.html());
ok('going back to a logged set shows it as done, with undo', /^Done · /.test(page.$('.wc-gd-kicker').text) && page.$('.wc-gd-done').attrs['aria-pressed'] === 'true' && /undo/.test(page.$('.wc-gd-done').text));
h.click('done', { i: first.i, s: first.j });
ok('undo un-logs it and it is the set he is on again', h.live().exercises[first.i].sets[first.j].done === false && K.parseTags(h.html()).$('.wc-gd-kicker').text === 'Now · ' + name(first));

console.log('4. to the end');
let guard = 0;
for (;;) {
  const k = G.current(h.live().exercises, h.live().gd);
  if (k < 0 || ++guard > 80) break;
  const s = G.steps(h.live().exercises)[k];
  h.click('done', { i: s.i, s: s.j });
  h.click('skip-rest');
}
html = h.html(); page = K.parseTags(html);
const cnt = G.count(h.live().exercises);
ok('every set done: says so, says what is left, and Finish is there', guard < 80 && /Every set done/.test(page.$('.wc-gd-all').text) && page.$('.wc-gd-all').text.indexOf(cnt.done + ' working sets') > -1 && !!page.$('[data-coach-action="finish"]'));
ok('...Skip is off, Back still works', page.$('[data-coach-action="guide-go"][data-d="1"]').has('disabled') && !page.$('[data-coach-action="guide-go"][data-d="-1"]').has('disabled'));
h.click('guide-go', { d: -1 });
page = K.parseTags(h.html());
ok('on the last set Skip is off', /^Done · /.test(page.$('.wc-gd-kicker').text) && page.$('[data-coach-action="guide-go"][data-d="1"]').has('disabled'));
h.click('guide-off');
ok('All sets: the lift cards come back, and his choice is kept', /data-wc-block="0"/.test(h.html()) && !/data-wc-block="guide"/.test(h.html()) && h.live().guided === false && h.settings().guided === false
  && !!K.parseTags(h.html()).$('[data-coach-action="guide-on"]'));

console.log('5. supersets, next time, without the module');
const hs = boot();
hs.click('start');
hs.click('pair-next', { i: 0 });
hs.click('guide-on');
const sst = G.steps(hs.live().exercises).filter((s) => !s.warm);
ok('a superset is guided A1, B1, A2 ...', sst[0].tag === 'A1' && sst[1].tag === 'B1' && sst[0].i === 0 && sst[1].i === 1, J(sst.slice(0, 3)));
let seen = [];
for (let n = 0; n < 4; n++) { seen.push(K.parseTags(hs.html()).$('.wc-gd-kicker').text); hs.click('guide-go', { d: 1 }); }
ok('...and Skip walks that order on screen', seen.filter((t) => / A\d|B\d/.test(t)).length > 0 && seen.join('|').indexOf('A1 · Set 1') > -1 && seen.join('|').indexOf('B1 · Set 1') > seen.join('|').indexOf('A1 · Set 1'), J(seen));
const hn = boot({ nbd_ds_coach: { guided: true } });
hn.click('start');
ok('he left the last one guided: a new workout opens guided', hn.live().guided === true && /data-wc-block="guide"/.test(hn.html()));
const hx = boot({ nbd_ds_coach: { guided: true } }, []);
hx.click('start');
ok('without the guide module: no Guide me, the usual list', !/data-coach-action="guide-on"|data-wc-block="guide"/.test(hx.html()) && /data-wc-block="0"/.test(hx.html()));
hx.click('guide-on');
ok('...and a stray Guide me does nothing', !/data-wc-block="guide"/.test(hx.html()) && hx.live().guided !== true);

console.log('6. both pages load it');
['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].forEach((p) => {
  const t = fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const a = t.indexOf('coach-guide-logic.js'), b = t.indexOf('/workout-coach.js');
  ok(p + ' loads coach-guide-logic.js before the coach', a > -1 && b > a);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
