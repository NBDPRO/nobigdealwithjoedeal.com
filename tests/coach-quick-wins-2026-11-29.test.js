/**
 * tests/coach-quick-wins-2026-11-29.test.js
 *
 * Workout Coach quick wins (audit 2026-11-29). Every check runs the shipped code (the real coach
 * screen in tests/helpers/coach-ui-harness.js, or the file in a vm) or reads CSS declarations;
 * none matches source text.
 *
 *   1. The Workout app draws its card as its script runs, not at DOMContentLoaded (which waits
 *      for the Firebase modules).
 *   2. One logger render parses the stored history once (it was once per set row and more), works
 *      out a lift's PR / Previous once per lift, and builds the history list once per stored history.
 *   3. Rest Skip / OK and the other small logger controls are 44px; toasts no longer cover Skip.
 *   4. Colour: the dark logger no longer reads light-skin text tokens, the card's chips and bar
 *      tracks show on a dark card, ghost buttons have a shape on a light one.
 *   5. Finish with sets still open takes a second tap and says how many are left.
 *   6. Set rows have column labels; a weight / reps box selects its number on focus; the
 *      keyboard's Next key goes from weight to reps and Done puts the keyboard away.
 *   7. "How are you today?" can be switched off: under the gear, or "Don't ask again" on the card.
 *   8. Renaming a routine saves once (on leaving the box), not per keystroke. A merge put off while
 *      a field has focus no longer re-reads the cloud every 3 s, and the Workout app does not put
 *      it off at all (tests/helpers/ds-sync-harness.js: the real sync module on a fake cloud).
 *   9. The Workout app can export its workouts (CSV + full backup), and signed out its status
 *      says "not backed up" instead of "Saved on this phone".
 *
 * Run: node tests/coach-quick-wins-2026-11-29.test.js
 */
'use strict';

const kit = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

const T = kit.suite('WORKOUT COACH QUICK WINS (2026-11-29)');
const { ok, section } = T;

section('1. The home card is drawn before the Firebase modules finish loading');
{
  // The page while it is still being parsed: readyState is "loading" until the module scripts (and all of Firebase) have run.
  const docL = {}; let draws = 0;
  const doc = { readyState: 'loading', visibilityState: 'visible', getElementById: () => null, addEventListener: (n, f) => { (docL[n] = docL[n] || []).push(f); } };
  const win = { addEventListener: () => {}, NBDCoachUI: { refresh: () => { draws++; } } };
  kit.loadInVm(['docs/pro/workout/js/workout-app.js'], { window: win, document: doc, navigator: { onLine: true }, setTimeout: () => 0, clearTimeout: () => {} });
  ok('the card is drawn while the page is still loading', draws === 1, 'draws: ' + draws);
  ok('and nothing is left waiting for DOMContentLoaded', !(docL.DOMContentLoaded || []).length);
}

// A finished history built with the real session builder: n workouts, two days apart, newest first (as the app stores it).
function historyOf(n) {
  const C = makeHarness({ storage: { nbd_ds_workouts: [] } }).sandbox.NBDCoach;
  const out = [], rot = C.ROTATIONS.ppl;
  for (let k = 0; k < n; k++) {
    const d = new Date(2026, 0, 1 + k * 2);
    const ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const b = C.buildSession(rot[k % rot.length], out, { today: ymd, seed: k + 1 });
    out.unshift({ id: 's' + k, date: ymd, split: b.split, startedAt: d.getTime(), finishedAt: d.getTime() + 3600000, mt: d.getTime(), inLog: true,
      exercises: b.exercises.map((x) => ({ exId: x.exId, name: x.name, slot: x.slot, repRange: x.repRange,
        sets: x.sets.filter((s) => !s.warm).map((s) => ({ reps: 8, weight: s.weight === '' ? 0 : s.weight, rpe: 8, done: true })) })) });
  }
  return out;
}
// Counts JSON.parse calls on the stored history string while fn runs.
function historyParses(h, fn) {
  const real = h.sandbox.JSON; let n = 0;
  h.sandbox.JSON = { stringify: real.stringify, parse: (s) => { if (s === h.store.get('nbd_ds_workouts')) n++; return real.parse(s); } };
  try { fn(); } finally { h.sandbox.JSON = real; }
  return n;
}
const wrapCount = (obj, name) => { const f = obj[name]; const c = { n: 0 }; obj[name] = function () { c.n++; return f.apply(this, arguments); }; return c; };

section('2. The history is read once per render');
{
  const hist = historyOf(12);
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-02-01' });
  h.click('start');
  h.click('done', { i: 0, s: 0 }); h.click('done', { i: 1, s: 0 });
  const lifts = h.live().exercises.length;
  const parses = historyParses(h, () => h.sandbox.NBDCoachUI._render());
  ok('a logger render parses the stored history at most once', parses <= 1, parses + ' parses for ' + lifts + ' lifts');
  const pr = wrapCount(h.sandbox.NBDCoach, 'livePR'), prev = wrapCount(h.sandbox.NBDCoach, 'previousSets');
  h.sandbox.NBDCoachUI._render();
  ok('the live PR and the Previous sets are worked out once per lift, not once per set row', pr.n === lifts && prev.n === lifts, 'livePR ' + pr.n + ', previousSets ' + prev.n + ', lifts ' + lifts);
  ok('the rows still show last time\'s set', h.html().indexOf('class="wc-prev">Previous ') > -1);

  // Another writer (a sync merge, Daily Success in another tab) replaces the stored history: the next draw must show it.
  const x0 = h.live().exercises[0];
  const newer = [{ id: 'zz', date: '2026-01-31', split: h.live().split, startedAt: 1, finishedAt: Date.UTC(2026, 0, 31, 18), mt: 5, inLog: true,
    exercises: [{ exId: x0.exId, name: x0.name, slot: x0.slot, repRange: x0.repRange, sets: [{ reps: 3, weight: 987, rpe: '', done: true }] }] }].concat(hist);
  h.store.set('nbd_ds_workouts', JSON.stringify(newer));
  h.sandbox.NBDCoachUI._render();
  ok('a history changed by another writer is picked up on the next draw', h.html().indexOf('Previous 987×3') > -1);
}
{
  const hist = historyOf(8);
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-02-01' });
  const calls = wrapCount(h.sandbox.NBDCoach, 'historyList');
  h.click('hist-open');
  h.click('hist-toggle', { id: 's3' }); h.click('hist-toggle', { id: 's3' }); h.click('hist-toggle', { id: 's5' });
  ok('opening and closing history rows does not rebuild the list', calls.n === 1 && h.html().indexOf('aria-expanded="true"') > -1, 'historyList calls: ' + calls.n);
  h.store.set('nbd_ds_workouts', JSON.stringify(hist.slice(1)));
  h.click('hist-toggle', { id: 's5' });
  ok('a changed history rebuilds it', calls.n === 2 && h.html().indexOf('7 workouts') > -1, 'calls: ' + calls.n);
}
{
  // The kept array is shared by every reader, so nothing may write into it: a whole workout (repeat last, type, tick, finish)
  // must leave the earlier sessions exactly as they were stored.
  const hist = historyOf(6);
  const before = JSON.stringify(hist);
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-02-01' });
  h.click('repeat');
  const live = h.live();
  ok('control: Repeat last built a workout from history', !!live && live.exercises.length > 0);
  live.exercises.forEach((x, i) => x.sets.forEach((st, j) => { h.field('weight', i, j, '55'); h.field('reps', i, j, '9'); h.click('done', { i, s: j }); }));
  h.click('add-set', { i: 0 }); h.click('kind', { i: 0, s: 0 });
  h.finish();
  const saved = h.saved();
  ok('the workout was saved on top of the history', saved.length === 7, 'saved ' + saved.length);
  ok('and the earlier sessions are byte-for-byte what was stored', JSON.stringify(saved.filter((s) => s.id !== live.id)) === before);
  h.click('close'); h.click('hist-open');
  ok('the history screen lists the new workout too', h.html().indexOf('7 workouts') > -1);
}

section('3. Small controls are a full 44px tap target');
const COACH_CSS = kit.cssRules(kit.read('docs/pro/daily-success/css/workout-coach.css'));
// The declarations one exact selector gets across the coach stylesheet (later rules win), outside any @media.
function decl(selector) {
  const out = {};
  COACH_CSS.filter((r) => !r.media && r.selectors.includes(selector)).forEach((r) => Object.assign(out, r.decls));
  return out;
}
// a size may be one of the coach's type-scale tokens (2026-11-30: :root { --wc-fs-N: ...px }): read it through the :root rule
const px = (v) => {
  const t = /^var\((--wc-fs-\d)\)$/.exec(String(v || '').trim());
  if (t) v = decl(':root')[t[1]];
  return (/^(\d+(?:\.\d+)?)px$/.exec(String(v || '')) || [])[1];
};
{
  // selector -> what it is. Each must set a height or min-height of at least 44px (the page's .btn alone is 32px).
  const controls = {
    '.wc-rest .btn': 'rest Skip / OK',
    '.wc-swap': 'Avoid and Swap',
    '.wc-ready-btn': 'readiness Undo / Change',
    '.wc-actions .btn': 'Switch it up',
    '.wc-swap-opt': 'a swap option',
    '.wc-stall-btn': 'the stall buttons',
  };
  Object.keys(controls).forEach((sel) => {
    const d = decl(sel);
    const h = Math.max(Number(px(d.height)) || 0, Number(px(d['min-height'])) || 0);
    ok(controls[sel] + ' (' + sel + ') is at least 44px tall', h >= 44, 'height ' + d.height + ', min-height ' + d['min-height']);
  });
  const skip = decl('.wc-rest .btn');
  ok('Skip / OK is wide enough to hit and its label is readable', Number(px(skip['min-width'])) >= 44 && Number(px(skip['font-size'])) >= 14, JSON.stringify(skip));
  const lifted = decl('body.wc-lock #toastContainer').bottom || '';
  ok('toasts sit above the rest bar while the logger is open (they were on top of Skip)', /!important/.test(lifted) && Number((/calc\((\d+)px/.exec(lifted) || [])[1]) >= 82, lifted);
  // Measured in Chromium on 2026-11-29: in the Workout app Start, Avoid and Swap were 32px, because the page's .btn { height: 32px }
  // came AFTER the coach's one-class .wc-go / .wc-swap { height: 44px } and equal specificity goes to the later rule. On Daily Success
  // the page base comes first; the Workout app now loads in the same order.
  const sheets = kit.parseTags(kit.read('docs/pro/workout/index.html')).$$('link[rel=stylesheet]').map((l) => l.attr('href').split('?')[0]);
  const base = sheets.indexOf('/pro/workout/workout-app.css'), coachAt = sheets.indexOf('/pro/daily-success/css/workout-coach.css');
  ok('the Workout app loads its page base before the coach stylesheet, so the coach sizes win over .btn', base > -1 && coachAt > base, sheets.join(' , '));
}

section('4. Colour: page tokens inside the dark logger, card tints, ghost buttons');
{
  // WCAG contrast of two #rrggbb colours.
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const ov = decl('.wc-ov');
  const LOGGER_BG = ov.background;
  ok('control: the logger has one fixed dark background', /^#[0-9a-f]{6}$/i.test(LOGGER_BG) && lum(LOGGER_BG) < 0.02, LOGGER_BG);
  // Which page token each remapped one now reads inside the overlay: --muted -> --on-dark, --ac-text -> --ac-on-dark.
  const src = (v) => (/^var\((--[\w-]+)\s*,\s*(#[0-9a-f]{6})\)$/i.exec(String(v || '')) || []);
  const muted = src(ov['--muted']), acText = src(ov['--ac-text']);
  ok('inside the logger --muted and --ac-text come from the skin\'s on-dark colours', muted[1] === '--on-dark' && acText[1] === '--ac-on-dark', ov['--muted'] + ' / ' + ov['--ac-text']);
  ok('and --rule is a light hairline, not the skin\'s solid light grey', /^rgba\((?:var\(--wc-ink,\s*)?255,\s*255,\s*255\)?,/.test(ov['--rule'] || ''), ov['--rule']);
  // Every skin the Workout app ships: what the history rows / Previous line / PR lines resolve to must read on the logger (4.5:1).
  const skins = kit.cssRules(kit.read('docs/pro/workout/workout-app.css')).filter((r) => r.selectors.some((s) => /\[data-theme="[a-z]+"\]$/.test(s)) && r.decls['--paper']);
  const weak = [], was = [];
  skins.forEach((r) => {
    const name = /data-theme="([a-z]+)"/.exec(r.selectors[0])[1];
    [['--on-dark', muted[2]], ['--ac-on-dark', acText[2]]].forEach(([tok, fallback]) => {
      const c = contrast(r.decls[tok] || fallback, LOGGER_BG);
      if (c < 4.5) weak.push(name + ' ' + tok + ' ' + c.toFixed(2));
    });
    // what the same rows used before (the page's own --muted): the bug this replaces
    if (/^#[0-9a-f]{6}$/i.test(r.decls['--muted'] || '') && contrast(r.decls['--muted'], LOGGER_BG) < 4.5) was.push(name);
  });
  ok('in all ' + skins.length + ' skins those colours reach 4.5:1 on the logger', skins.length === 10 && weak.length === 0, weak.join(', '));
  ok('control: the page\'s own --muted does not on the light skins (the bug)', was.includes('light') && was.includes('paper'), was.join(', '));
  ok('placeholders in the logger (the reps to hit) use a colour that reads on it', /^#[0-9a-f]{6}$/i.test(ov['--ph'] || '') && contrast(ov['--ph'], LOGGER_BG) >= 4.5, ov['--ph']);

  const blackTint = (v) => /rgba\(0,\s*0,\s*0,/.test(String(v || ''));
  const chip = decl('.wc-bal-chip'), track = decl('.wc-vol-track');
  ok('the hard-set chips are tinted from the card\'s text colour, not black (black vanished on a dark card)', !blackTint(chip.background) && /var\(--ink/.test(chip.background), chip.background);
  ok('the volume-bar track too', !blackTint(track.fill) && /var\(--ink/.test(track.fill) && Number(track['fill-opacity']) > 0 && Number(track['fill-opacity']) < 0.3, JSON.stringify(track));
  const ghost = decl('.wc-card .btn-ghost'), ghostHover = decl('.wc-card .btn-ghost:hover');
  ok('a ghost button on a card is outlined in the skin\'s rule colour', /var\(--rule/.test(ghost['border-color'] || ''), JSON.stringify(ghost));
  ok('and its label does not turn white on hover', !!ghostHover.color && !/^(#fff(fff)?|white)$/i.test(ghostHover.color), JSON.stringify(ghostHover));
}

section('5. Finish asks first when sets are still open');
{
  const finishLabel = (h) => ((/data-coach-action="finish">([^<]*)</.exec(h.html()) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29' });
  h.click('start');
  const total = h.live().exercises.reduce((n, x) => n + x.sets.filter((s) => !s.warm).length, 0);
  const firstWork = h.live().exercises[0].sets.findIndex((s) => !s.warm);
  h.click('done', { i: 0, s: firstWork });
  ok('control: one working set is done, the rest are open', total > 2 && finishLabel(h) === 'Finish workout', total + ' sets, label ' + finishLabel(h));
  h.click('finish');
  ok('one tap on Finish with sets open does not finish the workout', !!h.live() && h.saved().length === 0);
  ok('the button says how many sets are not done and asks for a second tap', finishLabel(h) === 'Tap again to finish · ' + (total - 1) + ' sets not done', finishLabel(h));
  // Review fix: arming re-renders, which replaced the focused button and dropped focus to <body>. The confirming press has to be
  // where the user is (keyboard, switch control, VoiceOver), not back at the top of the dialog.
  const armedBtn = h.active();
  ok('after the first tap, focus is on the new Finish button (it fell to the page)', !!armedBtn && armedBtn.dataset.coachAction === 'finish' && h.focusables().includes(armedBtn) && /class="btn wc-finish"/.test(armedBtn.attrs), armedBtn ? JSON.stringify(armedBtn.dataset) : 'nothing has focus');
  h.click('discard');
  const armedDiscard = h.active();
  ok('Discard, the other two-tap button, keeps focus the same way', h.html().indexOf('Tap again to discard') > -1 && !!armedDiscard && armedDiscard.dataset.coachAction === 'discard' && h.focusables().includes(armedDiscard), armedDiscard ? JSON.stringify(armedDiscard.dataset) : 'nothing has focus');
  h.click('finish');
  ok('control: Finish is armed again', finishLabel(h).indexOf('Tap again to finish') === 0, finishLabel(h));
  h.click('add-set', { i: 1 });
  ok('doing anything else disarms it', finishLabel(h) === 'Finish workout' && !!h.live());
  h.click('finish'); h.click('finish');
  ok('the second tap finishes and saves only the set that was done', h.live() === null && h.saved().length === 1 && h.saved()[0].exercises.reduce((n, x) => n + x.sets.filter((s) => !s.warm).length, 0) === 1);
}
{
  // Everything done (ticked, or reps typed without the tick): nothing would be dropped, so one tap finishes as before.
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29' });
  h.click('start');
  h.live().exercises.forEach((x, i) => x.sets.forEach((st, j) => { if (st.warm) return; if ((i + j) % 2) h.click('done', { i, s: j }); else h.field('reps', i, j, '8'); }));
  h.click('finish');
  ok('with no set open, one tap still finishes', h.live() === null && h.saved().length === 1);
}
{
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29' });
  h.click('start');
  h.click('finish'); h.click('finish');
  ok('with nothing logged it still refuses (no arming, nothing saved)', !!h.live() && h.saved().length === 0 && h.toasts.some((t) => /at least one set/i.test(t)), h.toasts.join('|'));
  // one set left open out of all of them: singular wording
  const ex = h.live().exercises;
  ex.forEach((x, i) => x.sets.forEach((st, j) => { if (!st.warm && !(i === ex.length - 1 && j === x.sets.length - 1)) h.click('done', { i, s: j }); }));
  h.click('finish');
  ok('one set open reads "1 set not done"', h.html().indexOf('Tap again to finish · 1 set not done') > -1);
}

section('6. Set rows: column labels, select on focus, the keyboard\'s Next / Done key');
{
  const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { warmups: false } }, today: '2026-11-29' });
  h.click('start');
  const lifts = h.live().exercises.length;
  const dom = () => kit.parseTags(h.html());
  const heads = dom().$$('.wc-cols');
  ok('every lift has one row of column labels over its sets', heads.length === lifts && lifts > 1, heads.length + ' for ' + lifts + ' lifts');
  ok('the labels are hidden from screen readers (each field has its own label)', heads.every((e) => e.attr('aria-hidden') === 'true'));
  const cols = (h.html().match(/<div class="wc-cols"[^>]*>([\s\S]*?)<\/div>/) || [])[1].replace(/<\/span>/g, '|').replace(/<[^>]+>/g, '');
  ok('they name the columns in row order', cols === 'Set|Weight||Reps|RPE|Done|', cols);
  h.click('pair-next', { i: 0 });
  ok('a superset has one header for its shared rows (not one per lift)', dom().$$('.wc-cols').length === lifts - 1);
  h.click('pair-next', { i: 0 });

  // Review fix: the header only lines up with the boxes if it gets the SAME columns and gap as the set row in every layout.
  // The Log Book layout re-declared the row's grid for .wc-set alone, so its labels sat up to 10px off their boxes.
  const off = [];
  let rowGrids = 0;
  ['docs/pro/daily-success/css/workout-coach.css', 'docs/pro/daily-success/css/layouts.css', 'docs/pro/workout/workout-app.css'].forEach((file) => {
    kit.cssRules(kit.read(file)).forEach((r) => {
      if (!('grid-template-columns' in r.decls) && !('gap' in r.decls) && !('column-gap' in r.decls) && !('grid-template' in r.decls)) return;
      r.selectors.filter((sel) => /\.wc-set$/.test(sel)).forEach((sel) => {
        rowGrids++;
        if (!r.selectors.includes(sel.replace(/\.wc-set$/, '.wc-cols'))) off.push(file.split('/').pop() + ':' + r.line + ' ' + sel);
      });
    });
  });
  ok('every rule that sets the set row columns or gap sets the header to match (default and Log Book layouts)', rowGrids >= 2 && off.length === 0, rowGrids + ' rules; header left out of: ' + (off.join(' | ') || 'none'));
  const lbCols = kit.cssRules(kit.read('docs/pro/daily-success/css/layouts.css')).filter((r) => r.selectors.includes('[data-ui="logbook"] .wc-cols'));
  ok('and the Log Book header keeps its own margin (only the columns and gap are shared)', lbCols.length === 1 && !('margin' in lbCols[0].decls) && /^30px /.test(lbCols[0].decls['grid-template-columns']) && lbCols[0].decls.gap === '8px', JSON.stringify(lbCols.map((r) => r.decls)));

  const inputs = dom().$$('input').filter((e) => e.attr('data-coach-field') === 'weight' || e.attr('data-coach-field') === 'reps');
  ok('the weight box asks the keyboard for Next and the reps box for Done',
    inputs.length > 0 && inputs.every((e) => e.attr('enterkeyhint') === (e.attr('data-coach-field') === 'weight' ? 'next' : 'done')));

  // select on focus
  const box = (field, extra) => { const n = { selected: 0, blurred: 0, value: '135', dataset: Object.assign({ coachField: field, i: '1', s: '2' }, extra || {}), select() { this.selected++; }, setSelectionRange() {}, blur() { this.blurred++; } }; return n; };
  const w = box('weight'), r = box('reps'), note = box('exnote', { ex: 'bb_bench' });
  h.fire('focusin', { target: w }); h.fire('focusin', { target: r }); h.fire('focusin', { target: note });
  ok('tapping into a weight or reps box selects its number (typing replaces it)', w.selected === 1 && r.selected === 1);
  ok('a note keeps its caret where it was tapped', note.selected === 0);

  // Enter / Next
  h.focusOn(null);
  const e1 = h.key('Enter', { target: w });
  const a = h.active();
  ok('Next on a weight box moves to the reps box of the same set', e1.defaultPrevented && !!a && / data-coach-field="reps"/.test(a.attrs) && / data-i="1"/.test(a.attrs) && / data-s="2"/.test(a.attrs), a && a.attrs);
  const e2 = h.key('Enter', { target: r });
  ok('Done on a reps box puts the keyboard away and does not tick the set', e2.defaultPrevented && r.blurred === 1 && h.live().exercises[1].sets[2].done === false);
  const e3 = h.key('Enter', { target: note });
  ok('Enter anywhere else is left alone', !e3.defaultPrevented && note.blurred === 0);
}

section('7. The readiness check-in can be switched off');
{
  const asked = (h) => h.html().indexOf('How are you today?</span>') > -1;
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29' });
  h.click('start');
  ok('control: a new workout asks by default, with Skip and "Don\'t ask again"', asked(h) && h.html().indexOf('data-coach-action="ready-skip"') > -1 && h.html().indexOf('data-coach-action="ready-off"') > -1);
  h.click('ready-off');
  ok('"Don\'t ask again" hides the card and saves the choice', !asked(h) && h.settings().readyCheck === false);
  ok('and says where to turn it back on', h.toasts.some((t) => /under the gear/i.test(t)), h.toasts.join('|'));
  h.click('discard'); h.click('discard');
  h.click('start');
  ok('the next workout does not ask', !!h.live() && !asked(h));
  h.click('settings');
  const chip = (val) => kit.parseTags(h.html()).$$('button').find((b) => b.attr('data-coach-action') === 'set-readycheck' && b.attr('data-val') === val);
  ok('the gear has the switch, showing Off', !!chip('on') && chip('off').attr('aria-pressed') === 'true' && chip('on').attr('aria-pressed') === 'false');
  h.click('set-readycheck', { val: 'on' });
  ok('switching it back on asks again, in this workout too', asked(h) && h.settings().readyCheck === true && chip('on').attr('aria-pressed') === 'true');
  h.click('set-readycheck', { val: 'off' });
  ok('and off again hides it', !asked(h) && h.settings().readyCheck === false);
}
{
  // Skip is still for one workout only, and an answered check-in still shows its line when the question is off.
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29' });
  h.click('start'); h.click('ready-skip');
  h.click('discard'); h.click('discard'); h.click('start');
  ok('Skip alone does not switch it off', h.html().indexOf('How are you today?</span>') > -1 && h.settings().readyCheck !== false);
  h.click('ready-set', { k: 'sleep', v: 2 }); h.click('ready-set', { k: 'sore', v: 2 }); h.click('ready-set', { k: 'energy', v: 2 });
  h.click('settings'); h.click('set-readycheck', { val: 'off' });
  ok('an answer already given today keeps its line (and Change) with the question off', /Readiness \d\/9/.test(h.html()) && h.html().indexOf('data-coach-action="ready-reset"') > -1);
}

section('8. Sync storms: the routine rename and the deferred-merge retry');
{
  // Renaming a routine: one save when the box is left, none while typing.
  const stamps = [];
  const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach_routines: [{ id: 'r1', name: 'Push day A', split: 'push', lifts: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, sets: 3 }] }] }, today: '2026-11-29' });
  h.sandbox.dsSettingsChanged = (k) => stamps.push(k);
  const name = () => JSON.parse(h.store.get('nbd_ds_coach_routines'))[0].name;
  'Heavy push'.split('').reduce((typed, ch) => { h.fire('input', { type: 'input', target: { value: typed + ch, dataset: { coachField: 'rt-name', id: 'r1' } } }); return typed + ch; }, '');
  ok('typing a routine name saves nothing and pushes nothing', name() === 'Push day A' && stamps.length === 0, name() + ', pushes: ' + stamps.length);
  h.fire('change', { type: 'change', target: { value: 'Heavy push', dataset: { coachField: 'rt-name', id: 'r1' } } });
  ok('leaving the box saves it once and sends the settings once', name() === 'Heavy push' && stamps.length === 1 && stamps[0] === 'nbd_ds_coach_routines', name() + ', pushes: ' + stamps.join());
}

const { boot } = require('./helpers/ds-sync-harness.js');
const pg = (id, dk, mt, data) => ({ id, dk, suf: 1, name: '', mt, data: data || {}, kpi: {}, exercises: [], objections: [], commissions: [] });
// Counts the server reads of the day-page collection (the harness asks failReads.test(path) on every server read).
const pageReads = (o) => { const seen = { n: 0 }; o.failReads = { test: (p) => { if (/ds_pages$/.test(p)) seen.n++; return false; } }; return seen; };

(async () => {
  {
    // Daily Success, keyboard up in a field while the cloud has a newer copy of the day: the merge waits (as before), but
    // it must not re-read the cloud every 3 s while it waits.
    const o = { storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-29', 100, {})] }, cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-29', 100, {}) } };
    const h = boot(o);
    await h.signIn('U1');
    await h.advance(60000);
    h.cloud.set('users/U1/ds_pages/1', pg(1, '2026-11-29', 500, { x: 'laptop' }));
    h.document.activeElement = { tagName: 'INPUT' };
    await h.fireDocument('visibilitychange');
    ok('control: the merge is put off while a field has focus', !h.read('nbd_dsp_v1')[0].data.x);
    const reads = pageReads(o);
    await h.advance(120000);                     // two minutes with the keyboard still up
    ok('while the field keeps focus the day pages are not read again (it was every 3 s)', reads.n === 0 && !h.read('nbd_dsp_v1')[0].data.x, reads.n + ' reads in 2 min');
    h.document.activeElement = null;
    await h.advance(4000);
    ok('once the field is let go the merge lands within a few seconds, with one read', h.read('nbd_dsp_v1')[0].data.x === 'laptop' && reads.n === 1, reads.n + ' reads');
  }
  {
    // Review fix: the field has focus because Joe is typing, and typing saves. The save's push ends in "synced", which used to
    // cancel the wait (one shared timer) with the merge still owed: the laptop's edit then never arrived until the next return.
    const o = { storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-28', 100, {}), pg(2, '2026-11-29', 100, {})] },
      cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-28', 100, {}), 'users/U1/ds_pages/2': pg(2, '2026-11-29', 100, {}) } };
    const h = boot(o);
    await h.signIn('U1');
    await h.advance(60000);
    h.cloud.set('users/U1/ds_pages/1', pg(1, '2026-11-28', 500, { x: 'laptop' }));   // yesterday's page, edited on the laptop
    h.document.activeElement = { tagName: 'TEXTAREA' };
    await h.fireDocument('visibilitychange');
    ok('control: the merge is put off while Joe types in the page for today',!h.read('nbd_dsp_v1')[0].data.x);
    const reads = pageReads(o);
    // He types a few words in today's page: app.js saves, the interceptor pushes 2 s later and reports synced.
    h.store.set('nbd_dsp_v1', JSON.stringify([pg(1, '2026-11-28', 100, {}), pg(2, '2026-11-29', h.now(), { note: 'typed on the phone' })]));
    h.chipEvents.length = 0;
    h.window.savePages();
    await h.advance(2500);
    ok('control: the typed words are pushed and the chip reports synced', h.cloud.get('users/U1/ds_pages/2').data.note === 'typed on the phone' && h.chipEvents.some((e) => e.cloud === 'synced'), JSON.stringify(h.chipEvents.map((e) => e.cloud)));
    ok('that save does not push the older phone copy of yesterday over the newer one from the laptop', h.cloud.get('users/U1/ds_pages/1').mt === 500 && h.cloud.get('users/U1/ds_pages/1').data.x === 'laptop', JSON.stringify(h.cloud.get('users/U1/ds_pages/1')));
    await h.advance(60000);                      // keyboard still up for another minute
    ok('the wait survives that save: nothing is read while the field still has focus', reads.n === 0 && !h.read('nbd_dsp_v1')[0].data.x, reads.n + ' reads');
    h.document.activeElement = null;             // keyboard closed
    await h.advance(4000);
    const after = h.read('nbd_dsp_v1');
    ok('once the keyboard closes the edit from the laptop lands, with one read (it never arrived before)', after.find((x) => x.id === 1).data.x === 'laptop' && reads.n === 1, reads.n + ' reads, ' + JSON.stringify(after.map((x) => x.data)));
    ok('and the words typed on the phone are kept, here and in the cloud', after.find((x) => x.id === 2).data.note === 'typed on the phone' && h.cloud.get('users/U1/ds_pages/2').data.note === 'typed on the phone' && h.cloud.get('users/U1/ds_pages/1').data.x === 'laptop');
    await h.advance(300000);
    ok('then the wait is over: no more reads', reads.n === 1, reads.n + ' reads');
  }
  {
    // Signing out while a merge is owed ends the wait: nothing is pulled for an account that has left.
    const o = { storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-29', 100, {})] }, cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-29', 100, {}) } };
    const h = boot(o);
    await h.signIn('U1');
    await h.advance(60000);
    h.cloud.set('users/U1/ds_pages/1', pg(1, '2026-11-29', 500, { x: 'laptop' }));
    h.document.activeElement = { tagName: 'INPUT' };
    await h.fireDocument('visibilitychange');
    const reads = pageReads(o);
    await h.signIn(null);
    h.document.activeElement = null;
    await h.advance(300000);
    ok('signing out with a merge still owed cancels the wait (no reads afterwards)', reads.n === 0 && !h.read('nbd_dsp_v1')[0].data.x, reads.n + ' reads');
  }
  {
    // Typing that keeps starting again: every pull finds a field in focus, every wait finds none. The put-offs back off.
    const o = { storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-29', 100, {})] }, cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-29', 100, {}) } };
    const h = boot(o);
    await h.signIn('U1');
    await h.advance(60000);
    h.cloud.set('users/U1/ds_pages/1', pg(1, '2026-11-29', 500, { x: 'laptop' }));
    let asks = 0;
    // the pull's own check (odd asks) sees a field in focus; the waiting timer's check (even asks) sees it let go
    Object.defineProperty(h.document, 'activeElement', { configurable: true, get: () => (++asks % 2 ? { tagName: 'INPUT' } : null) });
    await h.fireDocument('visibilitychange');
    const reads = pageReads(o);
    await h.advance(600000);                     // ten minutes
    ok('a merge that keeps being put off backs off (a 3 s loop would be about 200 reads in ten minutes)', reads.n >= 5 && reads.n <= 15 && !h.read('nbd_dsp_v1')[0].data.x, reads.n + ' reads in 10 min');
    Object.defineProperty(h.document, 'activeElement', { configurable: true, value: null, writable: true });
    await h.advance(70000);
    ok('and still lands once typing stops', h.read('nbd_dsp_v1')[0].data.x === 'laptop');
  }
  {
    // The Workout app draws no day pages (no loadPages / dsRefreshView): a weight box in focus must not hold up the merge,
    // or the workout sync that runs after it.
    const w1 = { id: 'w1', date: '2026-11-28', split: 'push', startedAt: 1, finishedAt: 2, mt: 5, exercises: [] };
    const o = { window: { loadPages: undefined, dsRefreshView: undefined },
      storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-29', 100, {})], nbd_ds_workouts: [] }, cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-29', 100, {}) } };
    const h = boot(o);
    await h.signIn('U1');
    await h.advance(60000);
    h.cloud.set('users/U1/ds_pages/1', pg(1, '2026-11-29', 500, { x: 'laptop' }));
    h.cloud.set('users/U1/ds_workouts/w1', w1);
    h.document.activeElement = { tagName: 'INPUT' };
    const reads = pageReads(o);
    await h.fireDocument('visibilitychange');
    // 2026-11-29 (sync diet): the Workout app no longer pulls day pages at all (Daily Success syncs them), so nothing waits on focus.
    ok('in the Workout app a focused set field puts nothing off (it does not pull the day pages it never shows)', !h.read('nbd_dsp_v1')[0].data.x);
    ok('so a workout from another device arrives on that same return', (h.read('nbd_ds_workouts') || []).some((s) => s.id === 'w1'));
    await h.advance(120000);
    ok('and nothing keeps retrying afterwards: not one day-page read', reads.n === 0, reads.n + ' reads');
  }

  section('9. Export workouts in the Workout app, and an honest backup status');
  {
    const doc = { readyState: 'complete', visibilityState: 'visible', getElementById: () => null, addEventListener: () => {} };
    const win = { addEventListener: () => {} };
    kit.loadInVm(['docs/pro/workout/js/workout-app.js'], { window: win, document: doc, navigator: { onLine: true }, setTimeout: () => 0, clearTimeout: () => {} });
    const st = win.NBDWorkoutApp.statusOf;
    const out = st({ signedIn: false, online: true, cloud: 'idle' });
    ok('signed out, the header says the workouts are not backed up (it said "Saved on this phone")', /not backed up/i.test(out.text) && /this phone/i.test(out.text) && out.signIn === true, out.text);
    ok('and the note over Export says this phone holds the only copy, and what to do', out.warn === true && /only on this phone/i.test(out.note) && /sign in/i.test(out.note) && /export/i.test(out.note), out.note);
    const synced = st({ signedIn: true, online: true, cloud: 'synced' });
    ok('signed in and synced still reads Backed up, with no warning', synced.text === 'Backed up' && !synced.warn && /backed up to your account/i.test(synced.note));
    const failed = st({ signedIn: true, online: true, cloud: 'failed' });
    ok('a failing backup warns and points at Export', failed.warn === true && /export/i.test(failed.note));
    ok('offline before sign-in is known is not a blank header', /offline/i.test(st({ signedIn: null, online: false, cloud: 'idle' }).text) && st({ signedIn: null, online: true, cloud: 'idle' }).text === '');
    ok('every state has a note for the Export section', [null, false, true].every((si) => [true, false].every((on) => ['idle', 'syncing', 'synced', 'failed', 'paused'].every((c) => !!st({ signedIn: si, online: on, cloud: c }).note))));
  }
  {
    // The export itself: the real export rules + the Workout app's own screen code, on a small stand-in DOM.
    const sessions = [
      { id: 'a', date: '2026-11-20', split: 'push', startedAt: 1, finishedAt: 2, mt: 1, exercises: [{ exId: 'bb_bench', name: '=Bench, "press"', slot: 0, sets: [{ weight: 135, reps: 8, rpe: 8, done: true }, { weight: 135, reps: 7, rpe: 9, done: true }] }] },
      { id: 'b', date: '2026-11-22', split: 'pull', startedAt: 1, finishedAt: 2, mt: 1, exercises: [{ exId: 'bb_row', name: 'Barbell Row', slot: 0, sets: [{ weight: 95, reps: 10, rpe: '', done: true }] }] },
      { id: 'c', deleted: true, mt: 9 },
    ];
    const store = { nbd_ds_workouts: JSON.stringify(sessions), nbd_ds_coach_routines: JSON.stringify([{ id: 'r1', name: 'Heavy push', split: 'push', lifts: [] }]) };
    function app(canShare, onRead) {
      const byId = {}, docL = {}, blobs = [], saved = [], shared = [], toasts = [];
      const mk = (tag) => ({ tag, children: [], dataset: {}, className: '', _t: '', appendChild(c) { this.children.push(c); return c; }, remove() {}, click() { saved.push(this); },
        get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); }, set textContent(v) { this._t = String(v); this.children = []; } });
      byId.waExportPanel = mk('div'); byId.waExportBtn = mk('button'); byId.waExportBtn.dataset.wxAction = 'open';
      const doc = { body: mk('body'), getElementById: (id) => byId[id] || null, createElement: mk, addEventListener: (n, f) => { (docL[n] = docL[n] || []).push(f); } };
      const win = { toast: (m) => toasts.push(m), toastErr: (m) => toasts.push('ERR ' + m) };
      class FakeBlob { constructor(parts, o) { this.text = parts.join(''); this.type = o.type; blobs.push(this); } }
      class FakeFile { constructor(parts, name, o) { this.text = parts.join(''); this.name = name; this.type = o.type; } }
      const nav = canShare ? { canShare: (d) => !!(d && d.files && d.files.length), share: async (d) => { shared.push(d); } } : {};
      kit.loadInVm(['docs/pro/daily-success/js/export-logic.js', 'docs/pro/workout/js/workout-export.js'], { window: win, document: doc, navigator: nav, Blob: FakeBlob, File: FakeFile,
        localStorage: { getItem: (k) => { if (onRead) onRead(k); return k in store ? store[k] : null; } }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }, setTimeout: () => 0 });
      const tap = (el) => docL.click.forEach((f) => f({ target: { closest: (sel) => (sel === '[data-wx-action]' ? el : null) } }));
      const rows = () => byId.waExportPanel.children.map((r) => ({ text: r.children[0].textContent, buttons: r.children.slice(1) }));
      return { win, byId, tap, rows, blobs, saved, shared, toasts };
    }
    const a = app(false);
    const files = a.win.NBDWorkoutExport.files(store, new Date(2026, 10, 29, 9, 0));
    const csv = files.find((f) => f.id === 'sessions'), json = files.find((f) => f.id === 'json');
    ok('two files, named for the Workout app and dated', files.length === 2 && csv.name === 'workouts-2026-11-29.csv' && json.name === 'workout-backup-2026-11-29.json', files.map((f) => f.name).join());
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    ok('the CSV has a header and one row per set (3 sets)', lines.length === 4 && lines[0].split(',')[0] === 'date' && lines[3].indexOf('Barbell Row') > -1, lines.join(' / '));
    ok('a lift name that looks like a formula is defused and quoted (the Daily Success export rules)', lines[1].indexOf('"\'=Bench, ""press"""') > -1, lines[1]);
    ok('the count says workouts and sets, and does not count a deleted one', csv.count.indexOf('2 workouts · 3 sets') === 0, csv.count);
    const back = JSON.parse(json.text);
    ok('the backup holds the workouts and the routines', back.sessions.length === 3 && back.routines.length === 1 && back.routines[0].name === 'Heavy push');

    // Review fix: the "Full backup" was the whole Daily Success export under a workout name. Signed in (or in the same browser
    // as Daily Success) this app's storage also holds the journal, the money plan, reviews, food and measurements.
    const K = a.win.NBDExport.KEYS;
    const full = Object.assign({}, store, {
      [K.pages]: JSON.stringify([{ id: 'p1', dk: '2026-11-28', data: { 'bm-wt': '201.4', 'diet-m0-name': 'SECRETMEAL oats', notes: 'SECRETJOURNAL private thought' } }]),
      [K.money]: JSON.stringify({ accounts: [{ nick: 'SECRETBANK', amount: 4200 }] }),
      [K.reviews]: JSON.stringify({ '2026-W48': { win: 'SECRETREVIEW' } }),
      [K.measurements]: JSON.stringify([{ date: '2026-11-01', waist: 34.5, note: 'SECRETMEASURE' }]),
      [K.food]: JSON.stringify({ favorites: [{ name: 'SECRETFOOD' }] }),
      [K.config]: JSON.stringify({ name: 'SECRETCONFIG' }),
      [K.goals]: JSON.stringify({ goal: 'SECRETGOAL' }),
      [K.streak]: '41',
      [K.coach]: JSON.stringify({ unit: 'lb' }), [K.customLifts]: JSON.stringify([{ id: 'c1', name: 'Sled push' }]),
      [K.checkins]: JSON.stringify({ '2026-11-22': { sleep: 3 } }), [K.exerciseNotes]: JSON.stringify({ bb_row: 'elbows in' }),
      [K.liveWorkout]: JSON.stringify({ id: 'live', date: '2026-11-29', exercises: [] }),
    });
    const fullFiles = a.win.NBDWorkoutExport.files(full, new Date(2026, 10, 29, 9, 0));
    const fullJson = fullFiles.find((f) => f.id === 'json').text, fb = JSON.parse(fullJson);
    ok('the backup carries no journal pages, money plan, reviews, measurements, food, weight, settings or goals',
      ['pages', 'money', 'reviews', 'measurements', 'food', 'weight', 'userConfig', 'goalTargets', 'streak'].every((k) => !(k in fb)) && !/SECRET|4200|201\.4|34\.5/.test(fullJson),
      Object.keys(fb).join());
    // 2026-11-30: plus `stamps` (when each workout store last changed), so a restore does not read its settings as unstamped
    ok('its fields are exactly the workout ones', Object.keys(fb).sort().join() === 'app,checkins,coachSettings,counts,customLifts,exerciseNotes,exportedAt,format,liveWorkout,routines,sessions,stamps', Object.keys(fb).sort().join());
    ok('and it still holds every workout store, in the format the Daily Success backup writes (NBDExport.FORMAT, 2 since the restore lane; "sessions")', fb.format === a.win.NBDExport.FORMAT && fb.format === 2 && fb.sessions.length === 3 && fb.routines.length === 1 && fb.coachSettings.unit === 'lb' && fb.customLifts[0].name === 'Sled push'
      && fb.checkins['2026-11-22'].sleep === 3 && fb.exerciseNotes.bb_row === 'elbows in' && fb.liveWorkout.id === 'live' && fb.counts.sessions === 3 && !('pages' in fb.counts) && /Workout/.test(fb.app), JSON.stringify(fb.counts));
    ok('the spreadsheet is unchanged by the other stores', fullFiles.find((f) => f.id === 'sessions').text === csv.text);
    {
      const asked = [];
      const st2 = app(false, (k) => { asked.push(k); });
      st2.tap(st2.byId.waExportBtn);
      // 2026-11-30: each of the 7 workout stores and its own sync stamp (<key>_at); still nothing else
      ok('opening Export reads the workout stores only (never the journal or money keys)', asked.length === 14 && asked.indexOf(K.sessions) > -1 && asked.every((k) => /_at$/.test(k) ? asked.indexOf(k.slice(0, -3)) > -1 : true) && [K.pages, K.money, K.reviews, K.measurements, K.food, K.tomb, K.config, K.goals, K.streak].every((k) => asked.indexOf(k) === -1 && asked.indexOf(k + '_at') === -1), asked.join());
    }

    a.tap(a.byId.waExportBtn);
    ok('Export workouts lists both files, each with a Download button', a.rows().length === 2 && a.rows().every((r) => r.buttons.length === 1 && r.buttons[0].textContent === 'Download' && r.buttons[0].dataset.wxAction === 'download'), JSON.stringify(a.rows().map((r) => r.text)));
    ok('the button then offers to refresh the files', a.byId.waExportBtn.textContent === 'Refresh the files');
    a.tap(a.rows()[0].buttons[0]);
    ok('Download hands the browser the CSV under its file name', a.blobs.length === 1 && a.blobs[0].text === a.win.NBDWorkoutExport.files(store, Date.now()).find((f) => f.id === 'sessions').text && a.saved.length === 1 && /^workouts-\d{4}-\d\d-\d\d\.csv$/.test(a.saved[0].download) && a.saved[0].href === 'blob:x', a.saved[0] && a.saved[0].download);

    const s = app(true);
    s.tap(s.byId.waExportBtn);
    ok('where files can be shared (iPhone), "Save or share" comes first and Download stays', s.rows().every((r) => r.buttons.length === 2 && r.buttons[0].textContent === 'Save or share' && r.buttons[0].className === 'primary' && r.buttons[1].textContent === 'Download'));
    s.tap(s.rows()[1].buttons[0]);
    await new Promise((r) => setImmediate(r));
    ok('Save or share hands the share sheet the backup file', s.shared.length === 1 && s.shared[0].files.length === 1 && /^workout-backup-.*\.json$/.test(s.shared[0].files[0].name) && s.shared[0].files[0].type === 'application/json');
  }
  {
    const wDoc = kit.parseTags(kit.read('docs/pro/workout/index.html')), dsDoc = kit.parseTags(kit.read('docs/pro/daily-success/index.html'));
    const srcs = wDoc.$$('script').map((x) => ({ src: x.attr('src') || '', defer: x.has('defer') }));
    const logic = srcs.findIndex((x) => x.src.split('?')[0] === '/pro/daily-success/js/export-logic.js'), ui = srcs.findIndex((x) => x.src.split('?')[0] === '/pro/workout/js/workout-export.js');
    ok('the Workout page loads the export rules (at the Daily Success version) and then its export screen, both deferred',
      logic > -1 && ui > logic && srcs[logic].defer && srcs[ui].defer && dsDoc.$$('script').some((x) => x.attr('src') === srcs[logic].src), JSON.stringify([srcs[logic], srcs[ui]]));
    const btn = wDoc.byId('waExportBtn');
    ok('and has the Export workouts button, its panel and its note', !!btn && btn.attr('data-wx-action') === 'open' && btn.attr('type') === 'button' && !!wDoc.byId('waExportPanel') && !!wDoc.byId('waExportNote'));
  }
})().catch((e) => { ok('the sync checks ran', false, e && e.stack); }).then(() => T.done());
