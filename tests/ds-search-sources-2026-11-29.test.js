/**
 * tests/ds-search-sources-2026-11-29.test.js
 *
 * Search that also covers wrap-ups, workouts and weekly reviews (Daily Success, audit expansion 10). The Go sheet only ever
 * scanned day-page fields, so "when did I last do Romanian deadlifts" found nothing. Now it also lists the last time a lift was
 * done (from the Workout Coach's own history functions, read-only), evening wrap-ups, per-lift notes and saved weekly reviews,
 * each row tagged with where it came from, and typing is debounced.
 *
 * Part 1 drives the new quickjump-logic functions with tables. Part 2 runs the real quickjump-ui.js over a fake DOM with the real
 * coach / notes logic and a hand-fired clock: the stores are read through their owners, nothing is written, each kind of hit goes
 * to the right place, and a burst of keys paints twice, not once per key.
 *
 * Run: node tests/ds-search-sources-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const K = require('./lib/src-kit');
const Q = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'quickjump-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

console.log('\n1. wrap-ups (searchEod)');
{
  const map = {
    '2026-11-20': { body: 3, win: 'Closed the Henderson gutter job', tomorrow: 'Order shingles', at: 1 },
    '2026-11-22': { body: 2, win: '', tomorrow: 'Call the Henderson adjuster before 9', at: 1 },
    '2026-11-21': { skipped: true, win: 'Henderson (stale text on a skipped night)' },
    '2026-11-19': { body: 1 },
    junk: { win: 'Henderson' }, '2026-11-18': null, '2026-11-17': 'Henderson',
  };
  const r = Q.searchEod(map, 'henderson');
  ok('the win and tomorrow\'s non-negotiable are searched, newest night first', r.total === 2 && r.hits.map((h) => h.dk + ':' + h.key).join() === '2026-11-22:tomorrow,2026-11-20:win', JSON.stringify(r.hits.map((h) => h.dk + ':' + h.key)));
  ok('each hit says where it came from and what the field is', r.hits.every((h) => h.source === 'wrap' && h.sourceLabel === 'Wrap-up') && r.hits[0].label === 'Tomorrow' && r.hits[1].label === 'Win');
  ok('a skipped night, a night with only a body tap, a junk key and junk values give nothing', !r.hits.some((h) => ['2026-11-21', '2026-11-19', 'junk', '2026-11-18', '2026-11-17'].includes(h.dk)));
  ok('the whole answer is the preview when it is short', r.hits[1].text === 'Closed the Henderson gutter job');
  const many = {}; for (let i = 1; i <= 9; i++) many['2026-10-0' + i] = { win: 'roof ' + i };
  ok('five by default, the cap is the caller\'s, and the total is always the real count', Q.searchEod(many, 'roof').hits.length === 5 && Q.searchEod(many, 'roof').total === 9 && Q.searchEod(many, 'roof', { cap: 50 }).hits.length === 9 && Q.searchEod(many, 'roof').hits[0].dk === '2026-10-09');
  ok('under two letters, no store or a broken one: nothing, no throw', Q.searchEod(map, 'h').total === 0 && Q.searchEod(null, 'henderson').total === 0 && Q.searchEod('x', 'henderson').total === 0 && Q.searchEod(map, '').total === 0);
  const long = { '2026-11-01': { win: 'a'.repeat(100) + ' needle ' + 'b'.repeat(100) } };
  const p = Q.searchEod(long, 'needle').hits[0].text;
  ok('a long answer is cut to a short preview that still holds the match', /needle/.test(p) && p.length <= 122 && p[0] === '…' && p[p.length - 1] === '…', p.length + '');
}

console.log('\n2. weekly reviews (searchReviews)');
{
  const weeks = {
    '2026-11-22': { scary: 'Call the Henderson adjuster', kept: 'Trained three times', bailed: 'Skipped Thursday calls', pct: 80 },
    '2026-11-15': { scary: 'Book the dentist', kept: 'Called Henderson back', bailed: '' },
    '2026-11-08': { scary: null, kept: 5, bailed: undefined }, nope: { scary: 'Henderson' },
  };
  const r = Q.searchReviews(weeks, 'henderson');
  ok('the hard thing and the kept / bailed notes are searched, newest review first', r.total === 2 && r.hits.map((h) => h.dk + ':' + h.label).join() === '2026-11-22:Hard thing,2026-11-15:Kept', JSON.stringify(r.hits.map((h) => h.dk + ':' + h.label)));
  ok('tagged as a review; numbers and non-text fields are never matched', r.hits.every((h) => h.source === 'review' && h.sourceLabel === 'Review') && Q.searchReviews(weeks, '80').total === 0);
  ok('bailed is searched too', Q.searchReviews(weeks, 'thursday').hits[0].label === 'Bailed');
  ok('nothing saved or a broken store: nothing, no throw', Q.searchReviews({}, 'henderson').total === 0 && Q.searchReviews(null, 'henderson').total === 0);
}

console.log('\n3. lifts and lift notes (searchWorkouts)');
{
  const lifts = [
    { exId: 'rdl', name: 'Romanian Deadlift', dk: '2026-11-25', text: '195×8, 195×8, 185×7', count: 14, id: 's4' },
    { exId: 'deadlift', name: 'Deadlift', dk: '2026-11-10', text: '315×5', count: 3, id: 's9' },
    { exId: 'db_bench', name: 'Dumbbell Bench Press', dk: '2026-11-27', text: '70×10, 70×9', count: 8, id: 's1' },
    { exId: 'custom_7', name: 'Zercher Squat', dk: '2026-09-01', text: '135×6', count: 1, id: 7 },
    { exId: 'nodate', name: 'Romanian Deadlift (never finished)', dk: '', text: '', count: 0 }, null,
  ];
  const notes = { rdl: { '2026-11-18': 'left hamstring tight at RPE 8', '2026-11-04': 'felt strong' }, ghost: { '2026-11-01': 'hamstring note for a lift with no history' }, bad: 'x' };
  const rows = [
    ['romanian deadlift', ['rdl'], 'the full name'],
    ['deadlift romanian', ['rdl'], 'the words in any order'],
    ['ROMANIAN', ['rdl'], 'any case'],
    ['rdl', ['rdl'], 'the short id'],
    ['deadlift', ['rdl', 'deadlift'], 'every lift with the word, last done first'],
    ['db bench', ['db_bench'], 'an abbreviation from the id plus a word from the name'],
    ['bench press', ['db_bench'], 'two words from the name'],
    ['zercher', ['custom_7'], 'a custom lift, by the name it was logged under'],
    ['squat deadlift', [], 'words from two different lifts match neither'],
    ['xyz', [], 'no such lift'],
  ];
  const bad = rows.filter(([q, want]) => Q.searchWorkouts(lifts, {}, q).hits.filter((h) => h.source === 'workout').map((h) => h.key).join() !== want.join());
  ok(rows.length + ' queries find the lifts a person would expect', bad.length === 0, JSON.stringify(bad.map(([q]) => [q, Q.searchWorkouts(lifts, {}, q).hits.map((h) => h.key)])));
  const h = Q.searchWorkouts(lifts, {}, 'romanian deadlift').hits[0];
  ok('one row per lift: the LAST day it was done, that day\'s sets, how many days in all, and the session to open', h.dk === '2026-11-25' && h.text === '195×8, 195×8, 185×7' && h.count === 14 && h.id === 's4' && h.label === 'Romanian Deadlift' && h.sourceLabel === 'Workout');
  ok('a lift with no finished day is never listed', !Q.searchWorkouts(lifts, {}, 'never finished').total);
  const n = Q.searchWorkouts(lifts, notes, 'hamstring');
  ok('lift notes are searched as a phrase and carry the lift\'s name', n.total === 2 && n.hits[0].source === 'liftnote' && n.hits[0].label === 'Romanian Deadlift note' && n.hits[0].dk === '2026-11-18' && n.hits[0].sourceLabel === 'Lift note', JSON.stringify(n.hits));
  ok('...a note on a lift with no history still shows, under its id', n.hits[1].label === 'ghost note');
  ok('a lift and its note can both match, newest first', Q.searchWorkouts(lifts, { rdl: { '2026-11-26': 'romanian deadlift felt easy' } }, 'romanian deadlift').hits.map((x) => x.source + '@' + x.dk).join() === 'liftnote@2026-11-26,workout@2026-11-25');
  ok('no lifts, broken notes, a one-letter query: nothing, no throw', Q.searchWorkouts(null, null, 'rdl').total === 0 && Q.searchWorkouts(lifts, 'x', 'rdl').total === 1 && Q.searchWorkouts(lifts, notes, 'r').total === 0);
  const before = JSON.stringify([lifts, notes]);
  Q.searchWorkouts(lifts, notes, 'deadlift');
  ok('the lists handed in are never changed', JSON.stringify([lifts, notes]) === before);
}

console.log('\n4. the day-page search is as it was, plus a source');
{
  const pg = [{ id: 1, dk: '2026-11-03', suf: 1, name: '', data: { 'l-win': 'Roof for Miller signed', 'floormet-qs1': '1' } }, { id: 2, dk: '2026-11-08', suf: 1, name: '', data: { 'ms-nonneg': 'Call Miller back' } }];
  const r = Q.searchNotes(pg, 'miller', {});
  ok('same hits, same order, now tagged as day-page hits', r.total === 2 && r.hits[0].dk === '2026-11-08' && r.hits[0].key === 'ms-nonneg' && r.hits.every((h) => h.source === 'page'));
  // join 2026-11-29: the food card's item list is a JSON string in page.data (diet-m{i}-items); its names are in diet-m{i}-name
  const items = JSON.stringify({ v: 1, s: ['Greek yogurt', '', '', '', ''], i: [{ n: 'Greek yogurt', a: '1 cup', k: 150 }] });
  const food = [{ id: 3, dk: '2026-11-20', suf: 1, name: '', data: { 'diet-m0-name': 'Greek yogurt', 'diet-m0-items': items } }, { id: 4, dk: '2026-11-21', suf: 1, name: '', data: { 'diet-m1-items': items } }];
  const fr = Q.searchNotes(food, 'yogurt', {});
  ok('a food item list (diet-m0-items) is never a hit: the meal name is, and no raw JSON is shown', fr.total === 1 && fr.hits[0].key === 'diet-m0-name' && !fr.hits.some((h) => /\{|"v"/.test(h.text || h.preview || '')), JSON.stringify(fr.hits));
  ok('...nor does a JSON word match on its own ("cup" is only inside the list)', Q.searchNotes(food, '1 cup', {}).total === 0);
  {
    // app.js's own header search (doSearch) over the same pages, run from the real source
    const appSrc = K.read('docs/pro/daily-success/js/app.js');
    const skipLine = (K.lf(appSrc).match(/^const SEARCH_SKIP=.*$/m) || [''])[0];
    const fnSrc = K.sliceFn(appSrc, 'doSearch', { unique: true });
    const drop = { innerHTML: '', classList: { add() {}, remove() {} } };
    const vm = require('vm');
    const ctx = vm.createContext({ document: { getElementById: () => drop }, pages: food, tlbl: (p) => p.dk, E: (s) => String(s) });
    vm.runInContext(skipLine + '\n' + fnSrc + '\nthis.doSearch = doSearch;', ctx);
    ctx.doSearch('yogurt');
    const hitKeys = (drop.innerHTML.match(/data-hit-key="[^"]*"/g) || []).join();
    ok('app.js doSearch: the meal name is the hit and the raw list never shows', !!fnSrc && !!skipLine && hitKeys === 'data-hit-key="diet-m0-name"' && !/&quot;|"v":|\{"/.test(drop.innerHTML), hitKeys + ' ' + drop.innerHTML.slice(0, 200));
    ctx.doSearch('1 cup');
    ok('app.js doSearch: a word only inside the list finds nothing', /No results/.test(drop.innerHTML), drop.innerHTML.slice(0, 120));
  }
  ok('Past reviews is a place in the Go list, and is not a ?go= link target', Q.filterDests('past')[0].id === 'reviews' && Q.filterDests('review')[0].id === 'review' && Q.parseGo('?go=reviews', '') === '' && Q.parseGo('?go=review', '') === 'review');
}

console.log('\n5. the debouncer (a hand-fired clock)');
{
  const mk = () => { const clock = K.fakeClock(0); const runs = []; const d = Q.debouncer(() => runs.push(clock.now()), 120, clock); return { clock, runs, d }; };
  let x = mk();
  x.d.call();
  ok('the first call after a quiet spell runs at once', x.runs.join() === '0');
  x.clock.tick(200);
  ok('...and nothing more runs if no other call came', x.runs.join() === '0' && !x.d.held());
  x = mk();
  for (let i = 0; i < 10; i++) { x.d.call(); x.clock.tick(30); }           // ten keys 30 ms apart, last key at 270
  ok('a burst of ten calls has run once so far (the first), with one held back', x.runs.join() === '0' && x.d.held());
  x.clock.tick(89);
  ok('...still held 119 ms after the last call', x.runs.length === 1);
  x.clock.tick(1);
  ok('...and runs exactly once more, 120 ms after the LAST call', x.runs.join() === '0,390' && !x.d.held(), x.runs.join());
  x.clock.tick(500); x.d.call();
  ok('after a quiet spell the next call is immediate again', x.runs.length === 3 && x.runs[2] === 890);
  x = mk();
  x.d.call(); x.clock.tick(10); x.d.call(); x.d.flush();
  ok('flush runs a held-back call now', x.runs.join() === '0,10' && !x.d.held());
  x.clock.tick(500);
  ok('...and the timer it cancelled never fires a second copy', x.runs.join() === '0,10');
  x.d.flush();
  ok('flush with nothing held does nothing', x.runs.length === 2);
  x = mk();
  x.d.call(); x.clock.tick(10); x.d.call(); x.d.cancel(); x.clock.tick(500);
  ok('cancel drops a held-back call', x.runs.join() === '0' && !x.d.held());
  let real = 0; const dReal = Q.debouncer(() => { real++; }, 5); dReal.call(); dReal.cancel();
  ok('with no clock handed in it uses the real timers', real === 1);
}

// ── Part 2: the real quickjump-ui.js over a fake DOM ───────────────────────────────────────
const TODAY = '2026-11-29';
const set = (w, r, o) => Object.assign({ weight: w, reps: r, rpe: 8, done: true }, o || {});
const sess = (id, date, exs, o) => Object.assign({ id, date, split: 'legs', startedAt: 1, finishedAt: 1000 + Number(String(id).replace(/\D/g, '') || 0), exercises: exs }, o || {});
const SESSIONS = [
  sess('s1', '2026-11-04', [{ exId: 'rdl', name: 'Romanian Deadlift', slot: 0, sets: [set(185, 8), set(185, 8)] }]),
  sess('s2', '2026-11-18', [{ exId: 'rdl', name: 'Romanian Deadlift', slot: 0, sets: [set(45, 10, { warm: true }), set(195, 8), set(195, 7)] }, { exId: 'custom_7', name: 'Zercher Squat', slot: 1, sets: [set(135, 6)] }]),
  sess('s3', '2026-11-25', [{ exId: 'rdl', name: 'Romanian Deadlift', slot: 0, sets: [set(225, 5)] }], { deleted: true }),
  sess('s4', '2026-11-26', [{ exId: 'rdl', name: 'Romanian Deadlift', slot: 0, sets: [set(230, 5)] }], { finishedAt: 0 }),
  sess('s5', '2026-11-27', [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, sets: [set(185, 5)] }]),
];
const mkPage = (id, dk, data) => ({ id, dk, suf: 1, name: '', data: data || {} });

function boot(o) {
  const opt = o || {};
  const dom = K.makeDom();
  // The harness keeps attributes only; the sheet reads and writes data-* through dataset, as a browser gives it.
  const attr = (k) => 'data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  Object.defineProperty(dom.El.prototype, 'dataset', { configurable: true, get() { const el = this; return new Proxy({}, { get: (_t, k) => (typeof k === 'string' && attr(k) in el.attrs ? el.attrs[attr(k)] : undefined), set: (_t, k, v) => { el.setAttribute(attr(k), v); return true; } }); } });
  dom.El.prototype.click = function () { K.fire(dom, this, 'click'); };   // el.click() bubbles to the document, as in a browser
  const store = Object.assign({ nbd_ds_workouts: JSON.stringify(opt.sessions || SESSIONS), nbd_ds_coach_notes: JSON.stringify(opt.notes || { rdl: { '2026-11-18': 'left hamstring tight at RPE 8' } }) }, opt.storage || {});
  const reads = [], writes = [], calls = { switchTo: [], openPast: [], toast: [], coach: [], eodLoad: 0, weeks: 0 };
  const clock = K.fakeClock(0);
  const pages = opt.pages || [mkPage(1, '2026-11-18', { 'fit-notes': 'romanian deadlift day' }), mkPage(2, '2026-11-20', {}), mkPage(3, TODAY, {})];
  const globals = {
    document: dom.document, pages, cur: -1, todayKey: () => TODAY,
    localStorage: { getItem: (k) => { reads.push(k); return k in store ? store[k] : null; }, setItem: (k, v) => { writes.push(k); store[k] = String(v); }, removeItem: (k) => { writes.push(k); delete store[k]; } },
    location: { search: '', hash: '', href: 'http://x/pro/daily-success/' }, history: { state: null, replaceState() {} }, innerHeight: 800,
    addEventListener() {}, requestAnimationFrame: (f) => f(), setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    switchTo: (i) => { calls.switchTo.push(i); globals.cur = i; }, scrollToEl() {}, openSection() {}, toast: (m) => calls.toast.push(m),
    NBDNav: { opened() {}, closed() {} },
    NBDEodUI: { load: () => { calls.eodLoad++; return opt.eod || { '2026-11-20': { body: 3, win: 'Closed the Henderson gutter job', tomorrow: '' }, '2026-10-02': { win: 'Henderson deposit landed' } }; } },
    NBDReviewUI: { weeks: () => { calls.weeks++; return opt.weeks || { '2026-11-22': { scary: 'Call the Henderson adjuster', kept: '', bailed: '' } }; }, openPast: (dk) => calls.openPast.push(dk) },
    navigator: {}, Date, JSON, Math, Set, Map, Promise, URL,
  };
  const files = ['docs/pro/daily-success/js/quickjump-logic.js', 'docs/pro/daily-success/js/exercise-notes-logic.js'].concat(opt.noCoach ? [] : ['docs/pro/daily-success/js/workout-coach-logic.js']).concat(['docs/pro/daily-success/js/quickjump-ui.js']);
  if (opt.coachUi) {
    // A stand-in for the Workout Coach screen: it listens for its data-coach-action buttons anywhere in the document, as the real one does.
    globals.NBDCoachUI = { open() {} };
    dom.document.addEventListener('click', (ev) => {
      const t = ev.target.closest && ev.target.closest('[data-coach-action]');
      if (!t) return;
      const a = t.getAttribute('data-coach-action');
      calls.coach.push(a + (t.getAttribute('data-id') ? ':' + t.getAttribute('data-id') : '') + (t.parentNode === dom.document.body ? '' : ''));
      let ov = dom.document.getElementById('wcOverlay');
      if (a === 'hist-open') {
        if (!ov) { ov = dom.document.createElement('div'); ov.setAttribute('id', 'wcOverlay'); dom.document.body.appendChild(ov); }
        ov.className = 'wc-ov open';
        ov.innerHTML = ['s5', 's2', 's1'].map((id) => '<button type="button" data-coach-action="hist-toggle" data-id="' + id + '" aria-expanded="false">row</button>').join('');
      } else if (a === 'hist-toggle') t.setAttribute('aria-expanded', 'true');
    });
  }
  const ctx = K.loadInVm(files, globals);
  const doc = dom.document;
  const ui = ctx.NBDQuickJumpUI;
  const api = {
    ctx, dom, doc, ui, clock, reads, writes, calls, store, globals,
    open() { ui.open(); return api; },
    type(text) { const i = doc.getElementById('qjInput'); i.value = text; K.fire(dom, i, 'input'); return api; },
    key(k) { return K.fire(dom, doc.getElementById('qjInput'), 'keydown', { key: k }); },
    rows(sec) { return doc.querySelectorAll('#qjSheet [data-qj-sec="' + sec + '"] .qj-row'); },
    secs() { return doc.querySelectorAll('#qjSheet [data-qj-sec]').map((e) => e.getAttribute('data-qj-sec')); },
    paints() { return doc.getElementById('qjList').innerHTMLWrites; },
    text(el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; },
  };
  return api;
}

console.log('\n6. "romanian deadlift" finds the last time it was done');
{
  const b = boot({}).open().type('romanian deadlift');
  const rows = b.rows('workouts');
  ok('one Workouts row, listed before the day-page notes', rows.length === 1 && b.secs().indexOf('workouts') > -1 && b.secs().indexOf('workouts') < b.secs().indexOf('notes'), b.secs().join());
  const t = b.text(rows[0]);
  ok('it is the last FINISHED, undeleted session (Nov 18), not the deleted Nov 25 one or the unfinished Nov 26 one', rows[0].getAttribute('data-qj-dk') === '2026-11-18' && rows[0].getAttribute('data-qj-sid') === 's2', rows[0].getAttribute('data-qj-dk'));
  ok('it shows that day\'s working sets (the warm-up is not one) and how many days in all', /Romanian Deadlift: 195×8, 195×7/.test(t) && !/45×10/.test(t) && /Last done .* · 2 days in all/.test(t), t);
  ok('the row is tagged with its source', /Workout$/.test(t) && b.text(rows[0].querySelector('.qj-tag')) === 'Workout');
  ok('the day-page note about it is still found', b.rows('notes').length === 1);
  ok('a lift note is found by its words and names its lift', (() => { const n = boot({}).open().type('hamstring'); const r = n.rows('workouts'); return r.length === 1 && /Romanian Deadlift note: left hamstring tight/.test(n.text(r[0])) && /Lift note$/.test(n.text(r[0])); })());
  ok('a custom lift is found by the name it was logged under', /Zercher Squat: 135×6/.test(boot({}).open().type('zercher').text(boot({}).open().type('zercher').rows('workouts')[0])));
  ok('searching wrote nothing to storage', b.writes.length === 0, b.writes.join());
  ok('nothing matches -> one plain line', /Nothing matches/.test(boot({}).open().type('qqqqzz').text(boot({}).open().type('qqqqzz').doc.getElementById('qjList'))));
}

console.log('\n7. wrap-ups and weekly reviews, through their owners');
{
  const b = boot({}).open().type('henderson');
  ok('wrap-ups and reviews each get a section, with the count', b.rows('wraps').length === 2 && b.rows('reviews').length === 1 && /Wrap-ups \(2\)/.test(b.text(b.doc.querySelector('[data-qj-sec="wraps"] .qj-h'))) && /Weekly reviews \(1\)/.test(b.text(b.doc.querySelector('[data-qj-sec="reviews"] .qj-h'))), b.secs().join());
  ok('the newest wrap-up is first and reads "Win: ...", tagged Wrap-up', /^Win: Closed the Henderson gutter job/.test(b.text(b.rows('wraps')[0])) && /Wrap-up$/.test(b.text(b.rows('wraps')[0])));
  ok('the review reads "Hard thing: ...", tagged Review', /^Hard thing: Call the Henderson adjuster/.test(b.text(b.rows('reviews')[0])) && /Review$/.test(b.text(b.rows('reviews')[0])));
  ok('the stores came from NBDEodUI.load() and NBDReviewUI.weeks(), once per open, not once per paint', (() => {
    const p = b.paints();
    b.clock.tick(500); b.type('hender'); b.clock.tick(500); b.type('henders'); b.clock.tick(500);
    return b.paints() - p === 2 && b.calls.eodLoad === 1 && b.calls.weeks === 1;
  })(), b.calls.eodLoad + ' loads');
  ok('...and their storage keys were never read by the search', !b.reads.includes('nbd_ds_eod') && !b.reads.includes('nbd_ds_reviews'), b.reads.join());
  ok('closing and opening the sheet reads fresh', (() => { b.ui.close(); b.open().type('henderson'); return b.calls.eodLoad === 2; })());
  const many = {}; for (let i = 1; i <= 8; i++) many['2026-10-0' + i] = { win: 'Henderson ' + i };
  const m = boot({ eod: many }).open().type('henderson');
  ok('five of a kind, then "Show all 8"', m.rows('wraps').length === 5 && /Show all 8/.test(m.text(m.doc.querySelector('[data-qj-sec="wraps"] .qj-more'))));
  K.click(m.dom, m.doc.querySelector('[data-qj-sec="wraps"] .qj-more'));
  ok('...which shows them all', m.rows('wraps').length === 8);
  const hostile = boot({ eod: { '2026-11-20': { win: '<img src=x onerror=1> henderson' } }, weeks: { '2026-11-22': { scary: '"><script>henderson()</script>' } }, sessions: [sess('s9', '2026-11-20', [{ exId: 'custom_9', name: '<b>henderson</b> press', slot: 0, sets: [set(50, 5)] }])] }).open().type('henderson');
  ok('stored text from every source is printed as text, never as markup', !hostile.doc.querySelector('#qjSheet img, #qjSheet script, #qjSheet .qj-lbl b b') && hostile.rows('wraps').length === 1 && hostile.rows('reviews').length === 1 && hostile.rows('workouts').length === 1);
  const bare = boot({ noCoach: true, storage: { nbd_ds_workouts: 'not json' } });
  delete bare.globals.NBDEodUI; delete bare.ctx.NBDEodUI; delete bare.ctx.NBDReviewUI;
  ok('with the coach, wrap-up and review modules missing and a broken workouts store, the day-page search still works', (() => { try { bare.open().type('romanian deadlift'); return bare.rows('notes').length === 1 && bare.rows('workouts').length === 0; } catch (e) { return false; } })());
}

console.log('\n8. where each kind of hit goes');
{
  // a wrap-up hit: that day's page
  let b = boot({}).open().type('henderson');
  K.click(b.dom, b.rows('wraps')[0]);
  b.clock.tick(100);
  ok('a wrap-up hit closes the sheet and opens that day\'s page (Nov 20 is page 1)', b.doc.getElementById('qjSheet').hidden === true && b.calls.switchTo.join() === '1');
  b = boot({}).open().type('henderson');
  K.click(b.dom, b.rows('wraps')[1]);
  b.clock.tick(100);
  ok('a wrap-up whose day page is gone: the sheet stays open and says so', b.doc.getElementById('qjSheet').hidden === false && b.calls.switchTo.length === 0 && b.calls.toast.length === 1 && /no day page/i.test(b.calls.toast[0]));
  // a review hit: Past reviews at that week
  b = boot({}).open().type('henderson');
  K.click(b.dom, b.rows('reviews')[0]);
  b.clock.tick(100);
  ok('a review hit opens Past reviews at that week', b.doc.getElementById('qjSheet').hidden === true && b.calls.openPast.join() === '2026-11-22');
  // a workout hit: the coach's own history screen, that session unfolded
  b = boot({ coachUi: true }).open().type('romanian deadlift');
  K.click(b.dom, b.rows('workouts')[0]);
  b.clock.tick(100);
  ok('a workout hit presses the coach\'s own "history" action, then unfolds that session', b.calls.coach.join() === 'hist-open,hist-toggle:s2', b.calls.coach.join());
  ok('...and leaves nothing behind: no stray button, no page change, nothing written', b.doc.body.querySelectorAll('button').filter((n) => n.parentNode === b.doc.body && n.getAttribute('data-coach-action')).length === 0 && b.calls.switchTo.length === 0 && b.writes.length === 0);
  // no coach screen on the page: the day page of that workout
  b = boot({}).open().type('romanian deadlift');
  K.click(b.dom, b.rows('workouts')[0]);
  b.clock.tick(100);
  ok('without the coach screen it opens the day page of that workout instead (Nov 18 is page 0)', b.calls.switchTo.join() === '0');
  b = boot({ pages: [mkPage(3, TODAY, {})] }).open().type('romanian deadlift');
  K.click(b.dom, b.rows('workouts')[0]);
  b.clock.tick(100);
  ok('...and with no page for that day either, it says which day it was', b.calls.switchTo.length === 0 && b.calls.toast.length === 1 && /That workout was on/.test(b.calls.toast[0]));
  // the Go list
  b = boot({}).open().type('past');
  K.click(b.dom, b.doc.querySelector('#qjSheet [data-qj="reviews"]'));
  b.clock.tick(100);
  ok('"Past reviews" in the Go list opens the list', b.calls.openPast.length === 1 && b.calls.openPast[0] === undefined);
}

console.log('\n9. typing is debounced, and keys act on what was typed');
{
  const b = boot({}).open();
  const p0 = b.paints();
  'romanian'.split('').forEach((_c, i) => { b.type('romanian'.slice(0, i + 1)); b.clock.tick(30); });
  ok('eight keys 30 ms apart painted the list once (on the first key)', b.paints() - p0 === 1, String(b.paints() - p0));
  b.clock.tick(120);
  ok('...and once more when the typing stopped, with the full word', b.paints() - p0 === 2 && b.rows('workouts').length === 1);
  b.clock.tick(1000);
  const p1 = b.paints();
  b.type('henderson');
  ok('a single change after a pause paints at once', b.paints() - p1 === 1 && b.rows('wraps').length === 2);
  // Enter right after fast typing: the held-back keystrokes are painted first, so Enter acts on the typed word
  const e = boot({}).open();
  e.type('p'); e.type('pa'); e.type('pas'); e.type('past');
  ok('control: the list is one keystroke behind while a burst is held', e.doc.querySelectorAll('#qjSheet [data-qj-sec="goto"] .qj-row').length > 1);
  e.key('Enter');
  e.clock.tick(100);
  ok('Enter straight after typing opens what was typed ("past" -> Past reviews), not a stale first row', e.calls.openPast.length === 1 && e.calls.switchTo.length === 0);
  const a = boot({}).open();
  a.type('h'); a.type('henderson');
  a.key('ArrowDown');
  ok('an arrow key paints the held-back keystrokes before it moves', a.rows('wraps').length === 2 && !!a.doc.querySelector('#qjSheet .qj-row.cur'));
  const c = boot({}).open();
  c.type('h'); c.type('henderson');
  c.ui.close();
  const pc = c.paints();
  c.clock.tick(500);
  ok('closing the sheet drops a held-back paint', c.paints() === pc);
}

console.log('\n10. wired in');
{
  const page = K.parseTags(K.read('docs/pro/daily-success/index.html'));
  const names = page.$$('script[src]').map((x) => x.attrs.src.split('?')[0].split('/').pop());
  const first = (n) => names.indexOf(n);
  ok('the sheet loads after the logic it searches with (quickjump, coach, lift notes, wrap-up, review)', ['quickjump-logic.js', 'workout-coach-logic.js', 'exercise-notes-logic.js', 'eod-ui.js', 'review-ui.js'].every((n) => first(n) > -1 && first(n) < first('quickjump-ui.js')), JSON.stringify(['quickjump-logic.js', 'workout-coach-logic.js', 'exercise-notes-logic.js', 'eod-ui.js', 'review-ui.js'].map(first)) + ' < ' + first('quickjump-ui.js'));
  const C = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'workout-coach-logic.js'));
  ok('the coach still has the history functions the search reads through', ['historyOf', 'lastTime', 'prevText'].every((f) => typeof C[f] === 'function') && !!C.BY_ID.rdl && C.BY_ID.rdl.name === 'Romanian Deadlift');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
