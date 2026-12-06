/**
 * tests/coach-summary-card-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 8 (coach-17): the finish screen says how each lift went against last time, the hard sets each muscle
 * group got and how much of the warm-up / cool-down was done, and it makes a share card (a picture of the workout). The words and
 * the card's contents are coach-summary-logic.js (window.NBDCoachSummary); the screen and the drawing are workout-coach.js.
 *
 * Run: node tests/coach-summary-card-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const SM = require(path.join(DS, 'coach-summary-logic.js'));
const C = require(path.join(DS, 'workout-coach-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;
const ses = (id, date, exs) => ({ id, date, split: 'push', label: 'Push', finishedAt: Date.parse(date + 'T12:00:00Z'), exercises: exs });
const EX = (exId, sets) => ({ exId, name: C.BY_ID[exId] ? C.BY_ID[exId].name : exId, sets });
const S = (weight, reps, more) => Object.assign({ weight: String(weight), reps: String(reps), done: true }, more || {});
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  console.log('1. each lift against last time');
  const prior = [ses('p1', '2026-11-20', [EX('bb_bench', [S(135, 8), S(155, 5)]), EX('plank', [{ weight: '0', reps: '0', hold: '45', done: true }]), EX('pushup', [S(0, 20)])])];
  const v = (ex) => SM.vsLast(ex, prior, C);
  ok('heavier top set: up, by how much', J(v(EX('bb_bench', [S(165, 5), S(45, 10, { warm: true })]))) === J({ dir: 'up', text: '+10 lb on the top set' }));
  ok('lighter: down', J(v(EX('bb_bench', [S(150, 5)]))) === J({ dir: 'down', text: '−5 lb on the top set' }));
  ok('same weight: the reps at it', J(v(EX('bb_bench', [S(155, 6)]))) === J({ dir: 'up', text: '+1 rep at 155 lb' }) && J(v(EX('bb_bench', [S(155, 3)]))) === J({ dir: 'down', text: '−2 reps at 155 lb' }));
  ok('the top set is the heaviest, not the most reps', v(EX('bb_bench', [S(100, 15), S(155, 5)])).dir === 'same' && v(EX('bb_bench', [S(100, 15), S(155, 5)])).text === 'Same top set as last time');
  ok('a timed set by its seconds; bodyweight by its reps', J(v(EX('plank', [{ weight: '0', reps: '0', hold: '60', done: true }]))) === J({ dir: 'up', text: '+15 s on the hold' })
    && J(v(EX('pushup', [S(0, 18)]))) === J({ dir: 'down', text: '−2 reps on the top set' }));
  ok('never done before: "First time"; no working set: null (not on the recap)', J(v(EX('db_bench', [S(60, 10)]))) === J({ dir: 'first', text: 'First time' })
    && v(EX('bb_bench', [S(45, 10, { warm: true }), S(200, 5, { done: false })])) === null);
  ok('a lift done in a deleted workout only is "First time"', SM.vsLast(EX('bb_bench', [S(100, 5)]), [Object.assign(ses('d', '2026-11-01', [EX('bb_bench', [S(90, 5)])]), { deleted: true })], C).dir === 'first');

  console.log('2. sets per muscle, warm-up and cool-down');
  const today = ses('t', '2026-12-03', [EX('bb_bench', [S(45, 10, { warm: true }), S(135, 8), S(135, 8)]), EX('db_bench', [S(60, 10)]), EX('ohp', [S(95, 8), S(95, 8, { done: false })])]);
  const ms = SM.muscleSets(today, C);
  ok('working sets per group, most first, labelled', ms[0].g === 'chest' && ms[0].sets === 3 && ms[0].label === 'Chest' && ms.length === 2 && ms[1].sets === 1, J(ms));
  ok('...most first even when the bigger group came later', SM.muscleSets(ses('o', '2026-12-03', [EX('ohp', [S(95, 8)]), EX('bb_bench', [S(135, 8), S(135, 8)])]), C)[0].g === 'chest');
  ok('the warm-up and cool-down line', SM.flowLine({ warmup: { done: 5, of: 5 }, cooldown: { done: 2, of: 4 } }) === 'Warm-up 5/5 · Cool-down 2/4'
    && SM.flowLine({ warmup: { done: 0, of: 5 }, cooldown: { done: 0, of: 4, skipped: true } }) === 'Warm-up 0/5 · Cool-down skipped' && SM.flowLine({}) === '' && SM.flowLine(null) === '');

  console.log('3. the card\'s contents');
  const lifts = Array.from({ length: 7 }, (_, k) => ({ name: k === 0 ? 'A very long lift name that goes on and on and on' : 'Lift ' + k, top: '135×8', vs: k === 0 ? { dir: 'up', text: '+10 lb on the top set' } : { dir: 'first', text: 'First time' } }));
  const cd = SM.card(today, { label: 'Push day', date: 'Thu, Dec 3', minutes: 52, lbs: 12345.6, sets: 14, prs: ['Bench: est. 1RM 245 lb', 'Rows: 12 reps at 135 lb'], lifts });
  ok('1080 x 1350; the title, the date', cd.w === 1080 && cd.h === 1350 && cd.title === 'Push day' && cd.date === 'Thu, Dec 3');
  ok('the stats: sets, lb moved, minutes, PRs', J(cd.stats) === J([{ v: '14', l: 'sets' }, { v: '12,346', l: 'lb moved' }, { v: '52', l: 'min' }, { v: '2', l: 'PRs' }]));
  ok('five lifts at most, the rest counted; long names clipped; "First time" is left off', cd.lifts.length === 5 && cd.more === 2 && cd.lifts[0].name.length === 30 && /…$/.test(cd.lifts[0].name)
    && cd.lifts[0].line === 'Top 135×8 · +10 lb on the top set' && cd.lifts[0].dir === 'up' && cd.lifts[1].line === 'Top 135×8', J(cd.lifts.slice(0, 2)));
  ok('nothing made up: no minutes, no PRs, no lb - no tile', J(SM.card(today, { sets: 1 }).stats) === J([{ v: '1', l: 'set' }]) && SM.card(today, {}).prs.length === 0 && SM.card(today, {}).title === 'Workout');
  ok('three PRs at most', SM.card(today, { prs: ['a', 'b', 'c', 'd'] }).prs.length === 3);

  console.log('4. on the finish screen');
  const past = [ses('x1', '2026-11-26', [EX('bb_bench', [S(125, 5), S(125, 5)])])];
  const LOAD = ['coach-flow-logic.js', 'coach-summary-logic.js'];
  const boot = (load) => makeHarness({ load: load || LOAD, storage: { nbd_ds_workouts: past }, today: '2026-12-03' });
  const h = boot();
  let drawn = null;
  h.sandbox.NBDCoachDrawCard = (m) => { drawn = m; return { url: 'data:image/png;base64,iVBORw0KGgo=', blob: null }; };
  h.click('start');
  h.click('swap-to', { i: 0, ex: 'bb_bench' });
  const x = h.live().exercises[0], j = x.sets.findIndex((s) => !s.warm);
  h.field('weight', 0, j, '135');
  h.field('reps', 0, j, '5');
  h.click('done', { i: 0, s: j });
  h.finish();
  let html = h.html(), page = K.parseTags(html);
  const vsl = page.$('.wc-vs-last');
  ok('each lift says how it went against last time', !!vsl && vsl.text === '▲ +10 lb on the top set' && /\bup\b/.test(vsl.attrs.class), vsl && vsl.text);
  ok('hard sets by muscle, as bars (attributes, no inline style)', page.$$('.wc-mus-row').length >= 1 && /Chest/.test(page.$('.wc-mus-row').text) && page.$('rect.wc-mus-f').attrs.width === '100' && page.all.every((e) => !e.has('style')));
  ok('the warm-up and cool-down line', page.$('.wc-sum-flow') && /^Warm-up 0\/\d · Cool-down 0\/\d$/.test(page.$('.wc-sum-flow').text), page.$('.wc-sum-flow') && page.$('.wc-sum-flow').text);
  ok('a PR is a tile at the top', /PR/.test(page.$('.wc-sum').text));
  const make = page.$('[data-coach-action="card-make"]');
  ok('"Make a share card" is offered', !!make && /share card/.test(make.text));
  h.click('card-make');
  ok('while it draws the button says so and cannot be tapped twice', /Drawing your card/.test(h.html()) && !/data-coach-action="card-make"/.test(h.html()));
  await tick();
  html = h.html(); page = K.parseTags(html);
  ok('the card is drawn from the workout: title, date, stats, the lift against last time', !!drawn && (/day$/.test(drawn.title) && drawn.date.length > 0 && drawn.stats[0].v === '1' && drawn.stats.some((s) => s.l === 'PR') && drawn.lifts[0].line.indexOf('+10 lb on the top set') > -1), J(drawn));
  const img = page.$('.wc-card-img');
  // .wc-card is the dashboard card's own class: the share card is .wc-share-card, and the sheet styles .wc-card in one place only.
  // (A bare .wc-card rule for the share card once centred the dashboard's contents and made every Daily Success layout scroll sideways.)
  const wcCss = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'css', 'workout-coach.css'), 'utf8');
  ok('the share card is its own class, and .wc-card keeps one rule (the dashboard card)', !!page.$('figure.wc-share-card') && !page.$('figure.wc-card') && (wcCss.match(/^\.wc-card \{/gm) || []).length === 1 && /^\.wc-share-card \{/m.test(wcCss));
  ok('the picture shows, described for a screen reader', !!img && img.attrs.src === 'data:image/png;base64,iVBORw0KGgo=' && /^Share card: .+day, .+\. 1 set/.test(img.attrs.alt), img && img.attrs.alt);
  const save = page.$('a[download]');
  ok('Save image downloads it, named by the date', !!save && save.attrs.download === 'workout-2026-12-03.png' && save.attrs.href === img.attrs.src);
  ok('no file to share on this phone: no Share card button', !page.$('[data-coach-action="card-share"]'));

  console.log('5. sharing the file, and when drawing fails');
  const h2 = boot();
  const shared = [];
  h2.sandbox.File = class { constructor(parts, name, o) { this.parts = parts; this.name = name; this.type = o && o.type; } };
  h2.sandbox.navigator.canShare = (d) => !!(d && d.files && d.files.length);
  h2.sandbox.navigator.share = (d) => { shared.push(d); return Promise.resolve(); };
  h2.sandbox.NBDCoachDrawCard = () => Promise.resolve({ url: 'data:image/png;base64,AAAA', blob: { size: 4 } });
  h2.click('start');
  h2.click('done', { i: 0, s: h2.live().exercises[0].sets.findIndex((s) => !s.warm) });
  h2.finish();
  h2.click('card-make');
  await tick(); await tick();
  const sh = K.parseTags(h2.html()).$('[data-coach-action="card-share"]');
  ok('a phone that can share files gets Share card', !!sh);
  h2.click('card-share');
  await tick();
  ok('...which shares the PNG as a file', shared.length === 1 && shared[0].files[0].name === 'workout-2026-12-03.png' && shared[0].files[0].type === 'image/png');
  const h3 = boot();
  h3.sandbox.NBDCoachDrawCard = () => { throw new Error('canvas blocked'); };
  h3.click('start');
  h3.click('done', { i: 0, s: h3.live().exercises[0].sets.findIndex((s) => !s.warm) });
  h3.finish();
  h3.click('card-make');
  await tick(); await tick();
  page = K.parseTags(h3.html());
  ok('drawing fails: said plainly, with Try again', /Couldn't draw the card/.test(page.$('[role="alert"]').text) && !!page.$('[data-coach-action="card-make"]'));
  const h4 = boot();
  h4.sandbox.NBDCoachDrawCard = () => ({ url: 'javascript:alert(1)', blob: null });
  h4.click('start');
  h4.click('done', { i: 0, s: h4.live().exercises[0].sets.findIndex((s) => !s.warm) });
  h4.finish();
  h4.click('card-make');
  await tick(); await tick();
  ok('anything but a PNG data URL is refused, never put in the page', !/javascript:/.test(h4.html()) && /Couldn(?:'|&#39;)t draw the card/.test(h4.html()));
  const h5 = boot(['coach-flow-logic.js']);
  h5.click('start');
  h5.click('done', { i: 0, s: h5.live().exercises[0].sets.findIndex((s) => !s.warm) });
  h5.finish();
  ok('without the summary module: the finish screen as before, no card', /day done/.test(h5.html()) && !/wc-mus|card-make|wc-vs-last|wc-sum-flow/.test(h5.html()));

  // A lift with only its warm-up ticked stays on the workout but has no working set, so it is not on the recap: the
  // against-last-time lines must still line up with the recap's lifts.
  const h7 = makeHarness({ load: LOAD, storage: { nbd_ds_workouts: [ses('x2', '2026-11-26', [EX('bb_bench', [S(185, 5)]), EX('ohp', [S(95, 5)])])] }, today: '2026-12-03' });
  h7.click('start');
  h7.click('swap-to', { i: 0, ex: 'bb_bench' });
  h7.click('swap-to', { i: 1, ex: 'ohp' });
  const w7 = h7.live().exercises[0].sets.findIndex((s) => s.warm), j7 = h7.live().exercises[1].sets.findIndex((s) => !s.warm);
  h7.click('done', { i: 0, s: w7 });
  h7.field('weight', 1, j7, '105'); h7.field('reps', 1, j7, '5');
  h7.click('done', { i: 1, s: j7 });
  h7.finish();
  ok('(the first lift kept only a warm-up)', w7 > -1 && h7.saved()[0].exercises[0].sets.every((s) => s.warm), J(h7.saved()[0].exercises.map((e) => e.sets.length)));
  const v7 = K.parseTags(h7.html()).$$('.wc-vs-last');
  ok('...and the line goes with the right lift', v7.length === 1 && /\+10 lb/.test(v7[0].text), J(v7.map((v) => v.text)));

  console.log('6. the drawing itself, on a stand-in canvas');
  const calls = [];
  const g = new Proxy({}, { get: (t, k) => (k === 'measureText' ? (s) => ({ width: String(s).length * 60 }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : t[k] !== undefined ? t[k] : (...a) => { calls.push([k].concat(a)); }), set: (t, k, val) => { t[k] = val; calls.push(['set', k, val]); return true; } });
  const h6 = boot();
  h6.sandbox.document.createElement = ((orig) => (tag) => (tag === 'canvas' ? { getContext: () => g, toDataURL: () => 'data:image/png;base64,QUJD', toBlob: (cb) => cb({ size: 3 }) } : orig(tag)))(h6.sandbox.document.createElement);
  h6.click('start');
  h6.click('done', { i: 0, s: h6.live().exercises[0].sets.findIndex((s) => !s.warm) });
  h6.finish();
  h6.click('card-make');
  await tick(); await tick();
  const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  const fills = calls.filter((c) => c[0] === 'set' && c[1] === 'fillStyle').map((c) => c[2]);
  ok('the real drawing writes the title, the stats and the footer', texts.some((x) => /DAY$/.test(x)) && texts.some((x) => /^Daily Success/.test(x)) && texts.indexOf('1') > -1, J(texts));
  ok('in the brand colours (navy wash, orange bar), never the old orange', fills.indexOf('#BD5728') > -1 && fills.indexOf('#E8720C') === -1 && fills.indexOf('#F08030') === -1);
  ok('long text is fitted to the card\'s width', texts.every((x) => String(x).length * 60 <= 1080 - 160) && texts.some((x) => /…$/.test(x)), J(texts));
  ok('the card it made is on the screen', K.parseTags(h6.html()).$('.wc-card-img').attrs.src === 'data:image/png;base64,QUJD');

  console.log('7. no name used twice in the coach');
  // coach-17 first named its share card cardHtml: the coach already had one (the dashboard card), the later one silently won, and
  // ten suites lost the card. Every function name the coach declares has to be its own.
  const SRC = fs.readFileSync(path.join(DS, 'workout-coach.js'), 'utf8');
  const decl = {};
  (SRC.match(/^ {2}(?:async )?function ([\w$]+)\s*\(/gm) || []).forEach((m) => { const n = m.replace(/^ {2}(?:async )?function /, '').replace(/\s*\($/, ''); decl[n] = (decl[n] || 0) + 1; });
  const twice = Object.keys(decl).filter((n) => decl[n] > 1);
  ok('every function the coach declares has its own name (' + Object.keys(decl).length + ' checked)', Object.keys(decl).length > 100 && twice.length === 0, J(twice));
  ok('(control) the check sees a repeated name', ((('  function a() {}\n  function a() {}').match(/^ {2}(?:async )?function ([\w$]+)\s*\(/gm)) || []).length === 2);

  console.log('8. both pages load it');
  ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].forEach((p) => {
    const t = fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
    const a = t.indexOf('coach-summary-logic.js'), b = t.indexOf('/workout-coach.js');
    ok(p + ' loads coach-summary-logic.js before the coach', a > -1 && b > a);
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
