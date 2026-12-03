/**
 * tests/coach-ai-2026-12-02.test.js
 *
 * The coach's AI read, browser half (coach-9): the counts it sends (docs/pro/daily-success/js/coach-ai-logic.js), the no-answer
 * lines, and how the coach and both pages wire the card. The server half is tests/workout-coach-read-2026-12-02.test.js.
 *
 * Run: node tests/coach-ai-2026-12-02.test.js
 */
'use strict';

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

console.log('wiring (the real coach functions, sliced out and run)');
const K = require('./lib/src-kit');
const SRC = K.read('docs/pro/daily-success/js/workout-coach.js');
const CSS = K.cssRules(K.read('docs/pro/daily-success/css/workout-coach.css'));
const pageDocs = ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].map((p) => K.parseTags(K.read(p)));
const defs = (re) => (SRC.match(re) || [''])[0];
const fn = (...names) => names.map((nm) => { const t = K.sliceFn(SRC, nm, { unique: true }); if (!t) throw new Error('not found in workout-coach.js: ' + nm); return /^(function|async function)/.test(t) ? t : 'const ' + t + ';'; }).join('\n');
const names = (d) => d.$$('script[src]').map((s) => s.attrs.src.split('?')[0].split('/').pop());
ok('both pages load the AI logic before the coach', pageDocs.every((d) => { const n = names(d); return n.includes('coach-ai-logic.js') && n.indexOf('coach-ai-logic.js') < n.indexOf('workout-coach.js'); }));
// (one ?v= per asset on every page is asset-version-consistency-2026-11-14's job)

const GOOD = 'Your bench has been flat for 3 workouts at 245, so run a lighter week and rebuild.';
// askCoach / aiHtml with the callable replaced by a stand-in; the page's own state (aiSt) lives in the sliced code
function mk(opts) {
  const o = Object.assign({ sessions: LOG, reply: { read: GOOD }, fail: null, gate: null, ai: true }, opts || {});
  const calls = [], said = [], renders = [];
  const g = { A: () => (o.ai ? A : undefined), P: () => P, Z: () => Z, C: () => C, sessions: () => o.sessions, today: () => TODAY, settings: () => ({ workoutsPerWeek: 2 }),
    render: () => renders.push(1), say: (m) => said.push(m), progView: true,
    callRead: async (f) => { calls.push(f); if (o.gate) await o.gate; if (o.fail) throw o.fail; return o.reply; } };
  const ctx = K.loadInVm(['virtual.js'], g, { src: { 'virtual.js': defs(/const esc = [^\n]*\n/) + defs(/let aiSt = [^\n]*\n/) + '\n' + fn('askCoach', 'aiHtml') + '\nfunction __st() { return aiSt; }\nfunction __set(s) { aiSt = s; }' } });
  return { ctx, calls, said, renders, o };
}
(async () => {
  let m = mk(); await m.ctx.askCoach();
  ok('a tap sends exactly the counts the logic builds, once', m.calls.length === 1 && JSON.stringify(m.calls[0]) === JSON.stringify(A.factsFrom(LOG, TODAY, deps, { goal: 2 })));
  ok('the answer is kept, no error is shown, and it is said aloud after "Reading your log"', m.ctx.__st().read === GOOD && m.ctx.__st().err === '' && m.said.join('|') === 'Reading your log.|Coach says: ' + GOOD);
  ok('the screen is redrawn once for the wait and once for the answer', m.renders.length === 2);

  let release; const hold = new Promise((r) => { release = r; });
  m = mk({ gate: hold });
  const first = m.ctx.askCoach(); await Promise.resolve();
  const second = m.ctx.askCoach();
  ok('a second tap while one is running sends nothing and shows the wait', m.calls.length === 1 && m.ctx.__st().busy === true && K.parseTags(m.ctx.aiHtml(LOG)).$('.wc-ai-btn').has('disabled'));
  release(); await first; await second;
  ok('(when it lands) the wait ends and the button is back', m.ctx.__st().busy === false && !K.parseTags(m.ctx.aiHtml(LOG)).$('.wc-ai-btn').has('disabled'));

  m = mk({ sessions: LOG.slice(0, 2) }); await m.ctx.askCoach();
  ok('under 3 workouts nothing is sent, and he is told what to do', m.calls.length === 0 && m.ctx.__st().err === A.whyNot('no-facts') && m.renders.length === 1);

  m = mk({ fail: new Error('network') }); await m.ctx.askCoach();
  ok('a failed call is a line on the card, never an exception out of the tap', m.ctx.__st().err === A.whyNot(null, new Error('network')) && m.ctx.__st().read === '' && m.said[m.said.length - 1] === m.ctx.__st().err);
  m = mk({ reply: { read: null, reason: 'cap' } }); await m.ctx.askCoach();
  ok('a "no" from the server says why, in the coach\'s words', m.ctx.__st().err === A.whyNot('cap') && m.ctx.__st().read === '');
  m = mk({ reply: null }); await m.ctx.askCoach();
  ok('an empty reply is a line too', m.ctx.__st().err.length > 5 && m.ctx.__st().read === '');
  m = mk(); await m.ctx.askCoach(); m.o.fail = new Error('offline'); await m.ctx.askCoach();
  ok('a failure after a good read keeps the read on screen and adds the line', m.ctx.__st().read === GOOD && m.ctx.__st().err.length > 5);
  m = mk({ ai: false }); await m.ctx.askCoach();
  ok('without the AI logic module nothing is asked and no card is drawn', m.calls.length === 0 && m.ctx.aiHtml(LOG) === '');

  // the card
  m = mk(); m.ctx.__set({ busy: false, read: GOOD, err: '' });
  const card = K.parseTags(m.ctx.aiHtml(LOG));
  ok('the read sits in its own paragraph, the button says Ask again, and the note says what leaves', card.$('.wc-ai-read').text === GOOD && card.$('.wc-ai-btn').text === 'Ask again' && /counts only/i.test(card.$('.wc-ai-note').text) && /notes or photos/i.test(card.$('.wc-ai-note').text) && /paid plans/i.test(card.$('.wc-ai-note').text));
  m.ctx.__set({ busy: false, read: '<img src=x onerror=alert(1)> <b>hi</b>', err: '' });
  const hostile = K.parseTags(m.ctx.aiHtml(LOG));
  ok('a read is escaped: markup in it is shown as text, never parsed', hostile.$$('img').length === 0 && hostile.$$('.wc-ai-read b').length === 0 && hostile.$('.wc-ai-read').text.includes('<img src=x'));
  ok('(control) the parser would see an injected element', K.parseTags('<p><img src=x></p>').$$('img').length === 1);
  m.ctx.__set({ busy: false, read: '', err: 'Could not reach the coach.' });
  const bad = K.parseTags(m.ctx.aiHtml(LOG));
  ok('an error is an alert, and the button still says Ask the coach', bad.$('.wc-ai-err').attrs.role === 'alert' && bad.$('.wc-ai-btn').text === 'Ask the coach');
  m.ctx.__set({ busy: true, read: '', err: '' });
  ok('while waiting the button is disabled and marked busy', (() => { const b = K.parseTags(m.ctx.aiHtml(LOG)).$('.wc-ai-btn'); return b.has('disabled') && b.attrs['aria-busy'] === 'true' && /Reading/.test(b.text); })());
  const few = K.parseTags(m.ctx.aiHtml(LOG.slice(0, 2)));
  ok('under 3 workouts there is no button, only what to do', few.$$('.wc-ai-btn').length === 0 && /3 workouts/.test(few.$('.wc-hint').text));
  ok('no inline style on any state of the card', [card, hostile, bad, few].every((d) => d.all.every((e) => !e.has('style'))));
  ok('the button is 44px tall', parseFloat(K.cssRule(CSS, '.wc-ai-btn')['min-height']) >= 44);

  // the Progress screen puts the card under the consistency map, above the lift picker
  const prog = K.loadInVm(['virtual.js'], { A: () => A, P: () => P, Z: () => Z, C: () => C, XP: () => undefined, sessions: () => LOG, today: () => TODAY, fmtDay: String, settings: () => ({ workoutsPerWeek: 2 }) },
    { src: { 'virtual.js': defs(/const esc = [^\n]*\n/) + defs(/const CH = \{[^}]*\};/) + '\nlet progLift = "bb_bench", progView = true;\nlet aiSt = { busy: false, read: "", err: "" };\n' + fn('consistencyHtml', 'aiHtml', 'progressHtml', 'curveHtml') } });
  const page = K.parseTags(prog.progressHtml());
  ok('on the Progress screen: the map, then the coach\'s read, then the lift picker', page.$('.wc-cons') && page.$('.wc-ai') && page.$('.wc-cons').start < page.$('.wc-ai').start && page.$('.wc-ai').start < page.$('#wcProgLift').start);
})().then(() => {
  // the one thing that cannot run here: the click handler and the network (a dynamic import of the Functions SDK)
  const m = /'(\/assets\/vendor\/firebase\/[\d.]+\/firebase-functions\.js)';[\s\S]*?httpsCallable\(fns, 'workoutCoachRead'\)/.exec(SRC);
  ok('the call is to the one callable, through a vendored Functions SDK that exists (text pin: a dynamic import cannot run in this harness)', !!m && K.exists('docs' + m[1]));
  ok('the ai-read tap is the only way in (text pin: click handler)', /case 'ai-read': askCoach\(\); return;/.test(SRC) && (SRC.match(/callRead\(/g) || []).length === 2);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
