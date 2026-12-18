/**
 * tests/coach-live-2026-12-02.test.js
 *
 * Live-workout feel (coach-8): the rest ring, the weight steppers on the set he is on, and opt-in voice cues.
 * The coach is one closure, so each function is cut out of workout-coach.js (K.sliceFn) and RUN against the real coach logic with small
 * stand-ins for the page; the markup it returns is read with parseTags and the CSS with cssRule. A few wiring checks that live inside the
 * click handler (it cannot run alone) stay as text pins; there are 4.
 *
 * Run: node tests/coach-live-2026-12-02.test.js
 */
'use strict';

const path = require('path');
const K = require('./lib/src-kit');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const C = require(path.join(DS, 'js', 'workout-coach-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}

const SRC = K.read('docs/pro/daily-success/js/workout-coach.js');
const CSS = K.cssRules(K.read('docs/pro/daily-success/css/workout-coach.css'));
const defs = (re) => (SRC.match(re) || [''])[0];
const fn = (...names) => names.map((nm) => { const t = K.sliceFn(SRC, nm, { unique: true }); if (!t) throw new Error('not found in workout-coach.js: ' + nm); return /^(function|async function)/.test(t) ? t : 'const ' + t + ';'; }).join('\n');
const BASE = defs(/const esc = [^\n]*\n/);
function load(globals, body) {
  const g = Object.assign({ C: () => C }, globals);
  return K.loadInVm(['virtual.js'], g, { src: { 'virtual.js': BASE + '\n' + body } });
}
const pageDocs = ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].map((p) => K.parseTags(K.read(p)));

// ── the rest ring ────────────────────────────────────────────────────
console.log('rest ring');
{
  const ringBody = 'let rest = null, LEFT = 0;\nconst restLeft = () => LEFT;\nfunction __set(r, l) { rest = r; LEFT = l; }\n' + fn('ringOffset') + '\nfunction __ro() { return ringOffset(); }\nfunction __rh() { return ringHtml(); }\n' + '\n' + defs(/const ringHtml = [^\n]*\n/);
  const R = load({}, ringBody);
  const off = (total, left) => { R.__set({ total }, left); return R.__ro(); };
  ok('offset is 0 at the start, 50 halfway, 100 at the end', off(150, 150) === 0 && off(150, 75) === 50 && off(150, 0) === 100);
  ok('a +30 s past the total cannot push the offset below 0', off(30, 90) === 0);
  ok('a rest with no total does not divide by zero', Number.isFinite(off(undefined, 10)) && Number.isFinite(off(0, 0)));
  R.__set({ total: 100 }, 25);
  const ring = K.parseTags(R.__rh());
  const circles = ring.$$('circle');
  ok('the ring is two circles on pathLength 100; the filled one carries the dashoffset as an attribute', circles.length === 2 && circles.every((c) => c.attrs.pathlength === '100') && ring.$('#wcRestRing').attrs['stroke-dashoffset'] === '75');
  ok('the ring writes no inline style and is hidden from a screen reader (the timer text says the time)', ring.all.every((e) => !e.has('style')) && ring.$('svg').attrs['aria-hidden'] === 'true');
  ok('(control) the parser would see an inline style if one were there', K.parseTags('<svg style="x"></svg>').$('svg').has('style'));

  // the tick: drains the ring by attribute and turns it green at "Go"
  const els = { wcRestT: { innerHTML: '' }, wcRestBtn: { textContent: '' }, wcRestRing: { attrs: {}, on: false, setAttribute(k, v) { this.attrs[k] = v; }, classList: { toggle(c, on) { els.wcRestRing.on = c === 'go' && !!on; } } } };
  const T = load({ document: { getElementById: (id) => els[id] || null }, restLine: () => 'line', updateRestBar() {}, say() {}, window: {} }, ringBody + '\n' + fn('restTick'));
  T.__set({ total: 100 }, 40); T.restTick();
  ok('mid-rest the tick sets the dashoffset (60) and the button says Skip', els.wcRestRing.attrs['stroke-dashoffset'] === '60' && els.wcRestBtn.textContent === 'Skip' && !els.wcRestRing.on);
  T.__set({ total: 100 }, 0); T.restTick();
  ok('at zero the ring is empty (100), turns green, and the button says OK', els.wcRestRing.attrs['stroke-dashoffset'] === '100' && els.wcRestRing.on === true && els.wcRestBtn.textContent === 'OK');

  // every place a rest is made keeps its total
  const clock = K.fakeClock(Date.UTC(2026, 11, 2, 12, 0, 0));
  const restBody = 'let rest = null;\nfunction __rest() { return rest; }\nfunction __put(r) { rest = r; }\n' + fn('startRest', 'addRest', 'restoreRest');
  const mk = (stored) => load({ Date: clock.Date, persistRest() {}, runRest() {}, holdAwake() {}, say() {}, mmss: String, restLeft: () => 0, readJson: () => stored, REST: 'r', unlockAudio() {}, document: { addEventListener() {}, removeEventListener() {} } }, restBody);
  const S1 = mk(null); S1.startRest(150, 'Bench');
  ok('a new rest keeps its total (150) and its label', S1.__rest().total === 150 && S1.__rest().label === 'Bench');
  const S2 = mk(null); S2.__put({ until: clock.Date.now() + 20000, label: 'x', total: 60, buzzed: false }); S2.addRest(30);
  ok('+30 s grows the total to the longest the rest has been (60 stays 60 when 20 + 30 is less; the rest is 50 s)', S2.__rest().total === 60 && Math.round((S2.__rest().until - clock.Date.now()) / 1000) === 50);
  const S3 = mk(null); S3.__put({ until: clock.Date.now() + 20000, label: 'x', total: 30, buzzed: false }); S3.addRest(30);
  ok('+30 s past the old total raises it (30 → 50)', S3.__rest().total === 50);
  const S4 = mk({ until: clock.Date.now() + 90000, label: 'Row' }); S4.restoreRest();
  ok('a rest restored after a reload gets its total from the time left (90)', S4.__rest() && S4.__rest().total === 90 && S4.__rest().label === 'Row');
  const S5 = mk({ until: clock.Date.now() - 5000, label: 'old' }); S5.restoreRest();
  ok('a rest that already ended is not restored', S5.__rest() === null);
  ok('reduced motion stops the ring transition', K.cssRule(CSS, '.wc-ring-f', { media: '(prefers-reduced-motion:reduce)' }).transition === 'none');
}

// ── the weight steppers ──────────────────────────────────────────────
console.log('weight steppers');
{
  const bench = (sets, extra) => Object.assign({ exId: 'bb_bench', name: 'Barbell Bench Press', sets }, extra || {});
  const set = (o) => Object.assign({ weight: '', reps: '8', done: false }, o);
  const W = load({}, fn('stepWeight'));
  const step = (a, d, x, st, prev) => { const nw = W.stepWeight(a, d, x, st, prev); return { nw, w: st.weight }; };
  let st = set({ weight: '135' }); let r = step('wt-step', '1', bench([st]), st, null);
  ok('plus is the lift\'s own plate step (bench 5), stored as text', r.nw === 140 && r.w === '140');
  st = set({ weight: '135' }); r = step('wt-step', '-1', bench([st]), st, null);
  ok('minus goes down by the same step', r.nw === 130 && r.w === '130');
  st = set({ weight: '' }); r = step('wt-step', '1', bench([st], { target: { weight: 150 } }), st, { weight: '145' });
  ok('with nothing typed it starts from the target, not last time', r.nw === 155);
  st = set({ weight: '' }); r = step('wt-step', '1', bench([st]), st, { weight: '145' });
  ok('with no target either it starts from last time', r.nw === 150);
  st = set({ weight: '' }); r = step('wt-step', '1', bench([st]), st, null);
  ok('with nothing at all it starts from 0 (a first set of 5)', r.nw === 5);
  st = set({ weight: '2' }); r = step('wt-step', '-1', bench([st]), st, null);
  ok('it never goes below 0', r.nw === 0 && r.w === '0');
  const noInc = { exId: 'not_in_the_catalog', sets: [] }, dp = set({ weight: '40' }); noInc.sets.push(dp);
  ok('a lift with no plate step of its own (not in the catalog) jumps 5', C.BY_ID.not_in_the_catalog === undefined && step('wt-step', '1', noInc, dp, null).nw === 45);
  const mc = { exId: 'machine_chest', sets: [] }, ms = set({ weight: '100' }); mc.sets.push(ms);
  ok('a machine with its own bigger step uses it (machine chest 10)', C.BY_ID.machine_chest.inc === 10 && step('wt-step', '1', mc, ms, null).nw === 110);
  st = set({ weight: '135' }); r = step('wt-last', undefined, bench([st]), st, { weight: '160' });
  ok('"Last" copies last time\'s weight', r.nw === 160 && r.w === '160');
  st = set({ weight: '135' }); r = step('wt-last', undefined, bench([st]), st, null);
  ok('"Last" with no last time changes nothing', Number.isNaN(r.nw) && r.w === '135');
  st = set({ weight: '135' }); r = step('wt-last', undefined, bench([st]), st, { weight: 'abc' });
  ok('"Last" with a last weight that is not a number changes nothing', Number.isNaN(r.nw) && r.w === '135');

  // stepHtml: only the set he is on
  const html = (live, x, i, j, prevSet, who) => {
    const E = load({ live }, fn('stepHtml'));
    return K.parseTags(E.stepHtml(x, i, x.sets[j], j, who || '', prevSet));
  };
  const a1 = set({ weight: '135' }), a2 = set({ weight: '135' }), wu = set({ warm: true, weight: '45' });
  const x1 = bench([wu, a1, a2]), x2 = { exId: 'bb_row', name: 'Row', sets: [set({ weight: '95' })] };
  const live = { exercises: [x1, x2] };
  const onIt = html(live, x1, 0, 1, { weight: '160' });
  ok('the first unticked working set of the first open lift gets minus, plus and Last', onIt.$$('button.wc-step-b').length === 3 && onIt.$$('[data-coach-action="wt-step"]').length === 2 && onIt.$$('[data-coach-action="wt-last"]').length === 1);
  ok('the buttons say the step and last time, and carry the set they belong to', onIt.$('[data-d="-1"]').text.includes('5') && onIt.$('[data-d="1"]').text.includes('+5') && onIt.$('[data-coach-action="wt-last"]').text.includes('160') && onIt.$$('button').every((b) => b.attrs['data-i'] === '0' && b.attrs['data-s'] === '1'));
  ok('every button is labelled for a screen reader, the group too', onIt.$$('button').every((b) => (b.attrs['aria-label'] || '').length > 6) && onIt.$('.wc-step').attrs.role === 'group' && (onIt.$('.wc-step').attrs['aria-label'] || '').length > 6);
  ok('in a superset the labels name the lift (A / B)', html(live, x1, 0, 1, null, 'A ').$$('button').every((b) => /^A /.test(b.attrs['aria-label'])));
  ok('a later set of the same lift gets none', html(live, x1, 0, 2, null).all.length === 0);
  ok('the next lift gets none until this one is done', html(live, x2, 1, 0, null).all.length === 0);
  ok('a warm-up gets none', html(live, x1, 0, 0, null).all.length === 0);
  const doneSet = set({ weight: '135', done: true }), x3 = bench([doneSet, set({ weight: '135' })]);
  ok('a ticked set gets none, and the next set takes over', html({ exercises: [x3] }, x3, 0, 0, null).all.length === 0 && html({ exercises: [x3] }, x3, 0, 1, null).$$('button').length >= 2);
  ok('"Last" is left out when last time is the weight already on the set, or there is no last time', html(live, x1, 0, 1, { weight: '135' }).$$('[data-coach-action="wt-last"]').length === 0 && html(live, x1, 0, 1, null).$$('[data-coach-action="wt-last"]').length === 0);
  ok('a deload tap-through: with no live workout it draws nothing', K.parseTags(load({ live: null }, fn('stepHtml')).stepHtml(x1, 0, a1, 1, '', null)).all.length === 0);
  ok('no inline style in the stepper', onIt.all.every((e) => !e.has('style')));
  ok('each button is 44px tall', parseFloat(K.cssRule(CSS, '.wc-step-b')['min-height']) >= 44);
}

// ── voice cues ───────────────────────────────────────────────────────
console.log('voice cues');
{
  const mkSpeech = (opts) => {
    const o = Object.assign({ voice: true, synth: true, util: true, throws: false }, opts || {}), said = [], cancels = [];
    const win = {};
    if (o.synth) win.speechSynthesis = { cancel: () => cancels.push(1), speak: (u) => { if (o.throws) throw new Error('boom'); said.push(u); } };
    if (o.util) win.SpeechSynthesisUtterance = function (t) { this.text = t; };
    const ctx = load({ window: win, settings: () => ({ voice: o.voice }) }, fn('speak'));
    return { ctx, said, cancels };
  };
  let v = mkSpeech(); v.ctx.speak('Rest over.');
  ok('with voice cues on it speaks the line once, in English, after clearing any line still being said', v.said.length === 1 && v.said[0].text === 'Rest over.' && v.said[0].lang === 'en-US' && v.cancels.length === 1);
  v = mkSpeech({ voice: false }); v.ctx.speak('Rest over.');
  ok('with it off (the default) nothing is spoken', v.said.length === 0);
  v = mkSpeech({ synth: false }); v.ctx.speak('x');
  ok('a browser with no speech does nothing and does not throw', v.said.length === 0);
  v = mkSpeech({ util: false }); v.ctx.speak('x');
  ok('no utterance class: nothing', v.said.length === 0);
  v = mkSpeech({ throws: true });
  let threw = false; try { v.ctx.speak('x'); } catch (_) { threw = true; }
  ok('a speech failure is silent', !threw);
  v = mkSpeech(); v.ctx.speak('');
  ok('an empty line is not spoken', v.said.length === 0);

  // alertRestDone speaks the rest over line with the next lift
  const heard = [], buzz = [], beeps = [];
  const A = load({ speak: (t) => heard.push(t), settings: () => ({ restAlert: 'off' }), navigator: { vibrate: (p) => buzz.push(p) }, beep: () => beeps.push(1) }, 'let rest = { label: "Row, set 2" };\nfunction __r(r) { rest = r; }\n' + fn('alertRestDone'));
  A.alertRestDone();
  A.__r(null); A.alertRestDone();
  ok('"Rest over" is spoken with the next lift, or "Next set" with none; the alert setting still decides sound and buzz', heard.join('|') === 'Rest over. Row, set 2|Rest over. Next set.' && buzz.length === 0 && beeps.length === 0);

  // the setting: off until turned on, stored true only
  const cfg = (s) => load({ readJson: () => s, CFG: 'c', Pg: () => null, F: () => undefined, FL: () => undefined, isDkStr: (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v), registerProgram() {}, themeOf: (s) => (s && s.theme === 'light' ? 'light' : 'dark') }, fn('settingsOf')).settingsOf();
  ok('voice is off unless the stored value is exactly true', cfg({}).voice === false && cfg({ voice: 'yes' }).voice === false && cfg({ voice: 1 }).voice === false && cfg({ voice: true }).voice === true);

  // a PR is spoken as well as shown: the same celebrate the viz suite runs, with speak watched
  const said = [], spoke = [], host = { querySelector: () => null, appendChild() {} };
  const Z = require(path.join(DS, 'js', 'coach-viz-logic.js'));
  const Cel = load({ Z: () => Z, overlay: () => host, document: { createElement: () => ({ setAttribute() {}, remove() {} }) }, say: (m) => said.push(m), speak: (m) => spoke.push(m), chime() {}, settings: () => ({ restAlert: 'off' }), navigator: {}, clearTimeout() {}, setTimeout: () => 1 }, 'let celebrateTimer = 0;\n' + fn('celebrate'));
  Cel.celebrate({ kind: 'e1rm', e1rm: 255.4, prev: 245, index: 0 }, { name: 'Bench' });
  ok('a PR is spoken with the same words it is shown and said for screen readers', spoke.length === 1 && spoke[0] === said[0] && /New PR on Bench/.test(spoke[0]));
}

// ── what only the click handler can show ─────────────────────────────
console.log('wiring');
{
  const lf = SRC;
  ok('the voice chips set it, and turning it on says so (text pin: the click handler cannot run alone)', /case 'set-voice': \{\s*const s = settings\(\); s\.voice = t\.dataset\.val === 'on'; saveSettings\(s\); render\(\);\s*if \(s\.voice\) speak\('Voice cues on\.'\);/.test(lf));
  ok('a stepper tap saves, redraws in place, keeps focus and says the weight (text pin: click handler)', /persistLive\(\); patch\(\[i\]\);[\s\S]*?again\.focus\(\)[\s\S]*?say\('Weight ' \+ nw/.test(lf));
  ok('both pages load the coach files (the ?v= match is asset-version-consistency\'s job)', pageDocs.every((d) => ['workout-coach.js', 'workout-coach.css'].every((f) => d.$$('script[src],link[href]').some((e) => (e.attrs.src || e.attrs.href || '').split('?')[0].endsWith('/' + f)))));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
