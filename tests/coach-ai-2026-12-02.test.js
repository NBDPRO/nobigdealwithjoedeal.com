/**
 * tests/coach-ai-2026-12-02.test.js
 *
 * The coach's AI read, browser half (coach-9): the counts it sends (docs/pro/daily-success/js/coach-ai-logic.js), the no-answer
 * lines, and how the coach and both pages wire the card. The server half is tests/workout-coach-read-2026-12-02.test.js.
 *
 * Run: node tests/coach-ai-2026-12-02.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const C = require(path.join(DS, 'js', 'workout-coach-logic.js'));
const P = require(path.join(DS, 'js', 'coach-progress-logic.js'));
const Z = require(path.join(DS, 'js', 'coach-viz-logic.js'));
const A = require(path.join(DS, 'js', 'coach-ai-logic.js'));
const SV = require(path.join(__dirname, '..', 'functions', 'workout-coach-read-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => freeze(v[k])); } return v; };
const deps = { C, P, Z };

// 2026-12-02 is a Wednesday.
const TODAY = '2026-12-02';
let n = 0;
const sess = (date, weight, extra) => Object.assign({ id: 's' + (++n), date, split: 'push', finishedAt: 1e12 + n,
  exercises: [
    { exId: 'bb_bench', sets: [{ weight: String(weight), reps: '8', done: true }, { weight: String(weight), reps: '8', done: true }, { weight: String(weight), reps: '8', done: true }] },
    { exId: 'bb_row', sets: [{ weight: '95', reps: '10', done: true }, { weight: '95', reps: '9', done: true }] },
  ] }, extra || {});
const LOG = [sess('2026-11-10', 135), sess('2026-11-17', 140), sess('2026-11-24', 145), sess('2026-12-01', 145)];

console.log('factsFrom');
const f = A.factsFrom(LOG, TODAY, deps, { goal: 2 });
ok('workouts, this week, goal and idle days are counted', f && f.workouts === 4 && f.thisWeek === 1 && f.goal === 2 && f.idle === 1, JSON.stringify(f && [f.workouts, f.thisWeek, f.goal, f.idle]));
ok('each lift carries its name, workouts, best and latest estimated max in whole pounds', f && f.lifts.length === 2 && f.lifts.every((l) => l.name && l.sessions > 0 && Number.isInteger(l.best) && Number.isInteger(l.latest)), JSON.stringify(f && f.lifts));
const bench = f && f.lifts.find((l) => /bench/i.test(l.name));
ok('the bench best is the heaviest estimate, the latest is the newest workout', bench && bench.sessions === 4 && bench.best === bench.latest && bench.best === Math.round(C.e1rm(145, 8)), JSON.stringify(bench));
ok('hard sets per muscle group are sent by the id the server allows', f && f.muscles.length > 0 && f.muscles.every((m) => Object.prototype.hasOwnProperty.call(SV.MUSCLES, m.id) && Number.isInteger(m.now) && Number.isInteger(m.prev)), JSON.stringify(f && f.muscles));
ok('a bodyweight lift (weight 0) sends no estimated max, and the server accepts that', (() => {
  const g = A.factsFrom([sess('2026-12-01', 135, { exercises: [{ exId: 'pullup', sets: [{ weight: '0', reps: '10', done: true }] }] })].concat(LOG), TODAY, deps, {});
  const b = g && g.lifts.find((l) => /pull/i.test(l.name));
  return !!b && b.best === null && b.latest === null && SV.cleanFacts(g).facts.lifts.some((l) => /pull/i.test(l.name));
})());
ok('chest and back have this week\'s sets (bench 3, rows 2)', f && f.muscles.find((m) => m.id === 'chest').now === 3 && f.muscles.find((m) => m.id === 'back').now === 2, JSON.stringify(f && f.muscles));
ok('a stalled lift says how many workouts it has been flat', (() => {
  const flat = [1, 2, 3, 4, 5].map((i) => sess('2026-11-' + String(10 + i * 3).padStart(2, '0'), 135));
  const g = A.factsFrom(flat, TODAY, deps, {});
  const b = g && g.lifts.find((l) => /bench/i.test(l.name));
  return b && b.flat >= 3;
})());
ok('the whole payload survives the server\'s own clean-up with nothing dropped (the two halves agree)', (() => {
  const cf = SV.cleanFacts(f);
  return cf && cf.facts.lifts.length === f.lifts.length && cf.facts.muscles.length === f.muscles.length && cf.facts.workouts === f.workouts && cf.facts.idle === f.idle;
})());
ok('nothing counted → null (no workouts, deleted, unfinished, cardio, bad input, a dependency missing)', A.factsFrom([], TODAY, deps) === null
  && A.factsFrom([sess('2026-12-01', 135, { deleted: true }), sess('2026-12-01', 135, { finishedAt: 0 }), sess('2026-12-01', 135, { split: 'cardio' })], TODAY, deps) === null
  && A.factsFrom(null, TODAY, deps) === null && A.factsFrom(LOG, TODAY, { C, P }) === null);
ok('no notes, dates or body weight leave: the payload holds only the allowed keys', f && Object.keys(f).sort().join() === 'goal,idle,lifts,muscles,streak,thisWeek,workouts'
  && f.lifts.every((l) => Object.keys(l).sort().join() === 'best,flat,latest,name,sessions') && f.muscles.every((m) => Object.keys(m).sort().join() === 'id,now,prev'));
ok('frozen input is read, never changed', (() => { try { A.factsFrom(freeze(JSON.parse(JSON.stringify(LOG))), TODAY, deps, {}); return true; } catch (_) { return false; } })());
ok('at most 6 lifts are sent', (() => {
  const many = [sess('2026-12-01', 135)];
  many[0].exercises = Array.from({ length: 9 }, (_, i) => ({ exId: 'bb_bench' + i, sets: [{ weight: '100', reps: '5', done: true }] }));
  const g = A.factsFrom(many, TODAY, deps, {});
  return g && g.lifts.length <= 6;
})());

console.log('ready and idleDays');
ok('the ask opens at 3 workouts, not 2', A.ready(f) && !A.ready(Object.assign({}, f, { workouts: 2 })) && !A.ready(null));
ok('idle is whole days to the newest finished lifting workout; a future date reads 0; none reads null', A.idleDays(LOG, TODAY) === 1 && A.idleDays([sess('2026-12-09', 1)], TODAY) === 0 && A.idleDays([], TODAY) === null && A.idleDays(LOG, 'x') === null);

console.log('whyNot');
ok('each reason the server gives has its own plain line', ['unavailable', 'cap', 'checked', 'no-facts', 'model'].every((r) => A.whyNot(r).length > 20) && new Set(['unavailable', 'cap', 'checked', 'no-facts', 'model'].map((r) => A.whyNot(r))).size === 5);
ok('a signed-out call and a network failure read differently', /Sign in/.test(A.whyNot(null, { code: 'functions/unauthenticated' })) && /connection/.test(A.whyNot(null, new Error('network'))));
ok('an unknown reason still says something', A.whyNot('zzz').length > 5 && A.whyNot().length > 5);

console.log('wiring');
const src = fs.readFileSync(path.join(DS, 'js', 'workout-coach.js'), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(path.join(DS, 'css', 'workout-coach.css'), 'utf8').replace(/\r\n/g, '\n');
const pages = [path.join(DS, 'index.html'), path.join(DS, '..', 'workout', 'index.html')].map((p) => fs.readFileSync(p, 'utf8'));
const between = (a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i + a.length); return i > -1 && j > i ? src.slice(i, j) : ''; };
ok('both pages load the AI logic before the coach', pages.every((h) => h.indexOf('coach-ai-logic.js') > -1 && h.indexOf('coach-ai-logic.js') < h.indexOf('workout-coach.js?v=')));
const ver = (h, f2) => (h.match(new RegExp(f2.replace(/[.]/g, '\\.') + '\\?v=(\\d+)')) || [])[1];
ok('both pages carry the same versions', ['coach-ai-logic.js', 'workout-coach.js', 'workout-coach.css'].every((f2) => ver(pages[0], f2) && ver(pages[0], f2) === ver(pages[1], f2)));
const ask = between('async function askCoach()', 'function aiHtml(');
ok('the call goes to the one callable, through the vendored Functions SDK (no CDN)', /httpsCallable\(fns, 'workoutCoachRead'\)/.test(src) && /'\/assets\/vendor\/firebase\/10\.12\.2\/firebase-functions\.js'/.test(src));
ok('nothing is sent until the tap: the only caller of the callable is askCoach, from the ai-read action', (src.match(/callRead\(/g) || []).length === 2 && /case 'ai-read': askCoach\(\); return;/.test(src));
ok('a second tap while one is running does nothing', /if \(aiSt\.busy \|\| !A\(\)/.test(ask));
ok('under 3 workouts nothing is sent', /if \(!A\(\)\.ready\(f\)\) \{/.test(ask) && ask.indexOf('A().ready(f)') < ask.indexOf('callRead(f)'));
ok('a failure is a line, never a throw out of the click', /try \{ out = await callRead\(f\); \} catch \(e\) \{ fail = e; \}/.test(ask) && /A\(\)\.whyNot\(out && out\.reason, fail/.test(ask));
ok('the answer is escaped, and said aloud for a screen reader', /<p class="wc-ai-read">\$\{esc\(aiSt\.read\)\}<\/p>/.test(src) && /say\(read \? 'Coach says: '/.test(ask));
ok('the card sits on the Progress screen, below the consistency map', /\$\{consistencyHtml\(all\)\}\n\s*\$\{aiHtml\(all\)\}/.test(src));
ok('the card tells him what leaves and what it costs him', /Sends counts only/.test(src) && /Never notes or photos/.test(src) && /paid plans/.test(src));
ok('the button is 44px, the error is an alert, and no inline style is written', /\.wc-ai-btn \{ min-height: 44px/.test(css) && /class=\\?"wc-ai-err\\?" role=\\?"alert/.test(src) && !/style=/.test(between('function aiHtml(', 'function consistencyHtml') + ask));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
