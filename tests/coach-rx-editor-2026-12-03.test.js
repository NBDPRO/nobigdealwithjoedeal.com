/**
 * tests/coach-rx-editor-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 2 (coach-11): the editor where a lift's own plan is set - the draft rules in coach-rx-logic.js
 * (draftOf / fromDraft / applyToLive) and the real screen (workout-coach.js) reached from a live lift's options and from a saved
 * routine in Settings. Batch 1's prescription itself is tests/coach-rx-2026-12-03.test.js.
 *
 * Run: node tests/coach-rx-editor-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const RX = require(path.join(DS, 'js', 'coach-rx-logic.js'));
const C = require(path.join(DS, 'js', 'workout-coach-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;

console.log('1. the draft');
const rx = { rest: 120, tempo: '3-1-1', rpe: 8, note: 'brace', sets: [{ kind: 'warm', reps: '5', weight: 95 }, { reps: '8-12' }] };
const d = RX.draftOf(rx);
ok('a prescription becomes strings, its sets listed and "I set each one" on', d.rest === '120' && d.tempo === '3-1-1' && d.rpe === '8' && d.rir === '' && d.note === 'brace' && d.own === true
  && J(d.sets) === J([{ kind: 'warm', reps: '5', weight: '95', rest: '', hold: '' }, { kind: '', reps: '8-12', weight: '', rest: '', hold: '' }]), J(d));
const seeded = RX.draftOf(null, [{ warm: true, weight: 45, plan: '8' }, { weight: '135', plan: '8', kind: 'drop' }, { weight: '', plan: '' }]);
ok('no prescription: the coach decides, but switching to "each one" starts from the lift\'s rows as they are', seeded.own === false && seeded.sets.length === 3
  && seeded.sets[0].kind === 'warm' && seeded.sets[1].kind === 'drop' && seeded.sets[1].weight === '135' && seeded.sets[2].weight === '', J(seeded.sets));
ok('no prescription and no rows: three blank sets to start from', RX.draftOf(null).sets.length === 3);

console.log('2. saving the draft');
const round = RX.fromDraft(d);
ok('a draft saves back to the same prescription', round.ok && J(round.rx) === J(RX.packRx(rx)), J(round));
ok('an empty draft is "the coach decides" (null)', (() => { const r = RX.fromDraft(RX.draftOf(null)); return r.ok && r.rx === null; })());
const refuse = (patch, field) => { const r = RX.fromDraft(Object.assign(RX.draftOf(rx), patch)); return !r.ok && r.field === field && r.error.length > 15; };
ok('bad rest, tempo, RPE and RIR are refused in words, naming the box', refuse({ rest: 'soon' }, 'rest') && refuse({ tempo: '31' }, 'tempo') && refuse({ rpe: '11' }, 'rpe') && refuse({ rpe: '', rir: '9' }, 'rir'));
ok('a target RPE and a RIR together are refused (they say the same thing)', refuse({ rir: '2' }, 'rir'));
ok('a bad set names the set and the box', refuse({ sets: [{ kind: '', reps: '8-', weight: '', rest: '' }] }, 'set:0:reps') && refuse({ sets: [{ kind: '', reps: '8', weight: '', rest: '' }, { kind: '', reps: '', weight: '-5', rest: '' }] }, 'set:1:weight'));
ok('all warm-ups, or no sets, while setting each one is refused', refuse({ sets: [{ kind: 'warm', reps: '5', weight: '', rest: '' }] }, 'set:0:kind') && refuse({ sets: [] }, 'sets'));
ok('"the coach decides" ignores whatever is typed in the set rows (control)', (() => { const r = RX.fromDraft(Object.assign(RX.draftOf(rx), { own: false, sets: [{ reps: 'junk' }] })); return r.ok && !r.rx.sets && r.rx.rest === 120; })());

console.log('3. applying it to a live lift');
const liveEx = { exId: 'bb_bench', name: 'Bench', target: { reps: 8, weight: 135 }, sets: [
  { reps: '8', weight: '135', rpe: '', done: true, at: 1 }, { reps: '', weight: 135, rpe: '', done: false }, { reps: '', weight: 135, rpe: '', done: false }] };
const frozen = JSON.parse(J(liveEx));
const applied = RX.applyToLive(liveEx, RX.fromDraft(Object.assign(RX.draftOf(null), { own: true, rest: '90', sets: [{ kind: '', reps: '8', weight: '', rest: '' }, { kind: '', reps: '6', weight: '155', rest: '' }, { kind: 'amrap', reps: '', weight: '115', rest: '180' }, { kind: 'drop', reps: '12', weight: '95', rest: '' }] })).rx, liveEx.target);
ok('the done set stays exactly as logged; the rest follow the plan', J(applied.sets[0]) === J(liveEx.sets[0]) && applied.sets.length === 4 && applied.sets[1].weight === 155 && applied.sets[1].plan === '6'
  && applied.sets[2].kind === 'amrap' && applied.sets[2].rest === 180 && applied.sets[3].kind === 'drop' && applied.rx.rest === 90, J(applied.sets));
ok('the lift given is not changed', J(liveEx) === J(frozen));
ok('a shorter plan never loses a logged set past its end', (() => {
  const two = Object.assign({}, liveEx, { sets: [liveEx.sets[0], Object.assign({}, liveEx.sets[0], { at: 2 }), liveEx.sets[2]] });
  const r = RX.applyToLive(two, { sets: [{ reps: 5 }] }, liveEx.target);
  return r.sets.length === 2 && r.sets.every((s) => s.done);
})());
ok('back to the coach: rows stay, the plan marks on unlogged rows go', (() => {
  const r = RX.applyToLive(applied, null, liveEx.target);
  return !('rx' in r) && r.sets.length === 4 && !('rest' in r.sets[2]) && !('plan' in r.sets[1]) && r.sets[2].kind === 'amrap';
})());

console.log('4. the real screen: a live lift');
const h = makeHarness({ load: ['coach-rx-logic.js'], storage: { nbd_ds_workouts: [] }, today: '2026-12-03' });
h.click('start');
const name0 = h.live().exercises[0].name;
h.click('swap', { i: 0 });
ok('a lift\'s options offer "Sets & rest" with words for a screen reader', /data-coach-action="rx-open" data-i="0" aria-label="Plan [^"]+: sets, reps, rest, tempo and a note"/.test(h.html()));
h.click('rx-open', { i: 0 });
let ed = K.parseTags(h.html());
ok('the editor opens with the lift\'s name, the coach deciding the sets, and no inline style', /Plan: /.test(ed.$('.wc-title').text) && ed.$('.wc-title').text.indexOf(name0) > -1
  && ed.$('[data-coach-action="rx-own"][data-val="0"]').attrs['aria-pressed'] === 'true' && ed.$$('.wc-rx-set').length === 0 && ed.all.every((e) => !e.has('style')));
h.click('rx-own', { val: '1' });
ed = K.parseTags(h.html());
ok('"I set each one" lists one row per set the lift has now', ed.$$('.wc-rx-set').length === h.live().exercises[0].sets.length);
h.field('rx', 0, 0, '9:99', { k: 'rest' });
h.field('rx', 0, 0, '31', { k: 'tempo' });
h.click('rx-save');
ed = K.parseTags(h.html());
ok('a bad tempo is refused: an alert in words, the box marked, nothing saved', /Tempo is 3 or 4/.test((ed.$('[role="alert"]') || {}).text || '') && ed.$('[data-k="tempo"]').attrs['aria-invalid'] === 'true' && !h.live().exercises[0].rx);
h.field('rx', 0, 0, '3110', { k: 'tempo' });
h.field('rx', 0, 0, '90', { k: 'rest' });
h.field('rx', 0, 0, 'squeeze at the top', { k: 'note' });
h.click('rx-set-add');
const n = h.live().exercises[0].sets.length + 1;
h.field('rx-set', 0, n - 1, 'amrap', { k: 'kind' });
h.field('rx-set', 0, n - 1, '', { k: 'reps' });
h.field('rx-set', 0, 0, '6-8', { k: 'reps' });
h.click('rx-save');
const x = h.live().exercises[0];
ok('Save puts the plan on the lift: its rest, tempo and note, one more set, the last one AMRAP', x.rx && x.rx.rest === 90 && x.rx.tempo === '3-1-1-0' && x.rx.note === 'squeeze at the top'
  && x.sets.length === n && x.sets[n - 1].kind === 'amrap' && x.sets[0].plan === '6-8', J(x.rx));
ok('back on the workout, the lift shows its new chips', /wc-rx-chips/.test(h.html()) && /Tempo 3-1-1-0/.test(h.html()) && /squeeze at the top/.test(h.html()) && h.toasts.some((t) => /Plan saved/.test(t)));
h.click('swap', { i: 0 }); h.click('rx-open', { i: 0 }); h.click('rx-cancel');
ok('Cancel drops the editor and changes nothing', !/wc-rx-ed/.test(h.html()) && J(h.live().exercises[0].rx) === J(x.rx));
h.click('swap', { i: 0 }); h.click('rx-open', { i: 0 }); h.click('rx-clear'); h.click('rx-save');
ok('"Reset to the coach" then Save takes the plan off again', !('rx' in h.live().exercises[0]) && !/wc-rx-chips/.test(h.html()));

console.log('5. the real screen: a saved routine');
const split = Object.keys(C.SPLITS)[0];
const routines = [{ id: 'r1', name: 'Push A', split, lifts: [{ exId: 'bb_bench', name: 'Bench', sets: 3 }, { exId: 'bb_ohp', name: 'Press', sets: 2 }] }];
const g = makeHarness({ load: ['coach-rx-logic.js'], storage: { nbd_ds_coach_routines: routines }, today: '2026-12-03' });
g.click('settings-open');
const st = K.parseTags(g.html());
ok('Settings lists each routine\'s lifts, each one opening its plan', st.$$('.wc-rt-lifts [data-coach-action="rx-open"]').length === 2 && st.$('.wc-rt-lifts [data-k="1"]').attrs['data-id'] === 'r1');
g.click('rx-open', { id: 'r1', k: 1 });
ok('the routine editor says it applies every time', /Every time you start this routine/.test(g.html()) && /Plan: Press/.test(g.html()));
g.field('rx', 0, 0, '2', { k: 'rir' });
g.click('rx-save');
const savedR = JSON.parse(g.store.get('nbd_ds_coach_routines'));
ok('Save writes the plan into that routine\'s lift only', savedR[0].lifts[1].rx && savedR[0].lifts[1].rx.rir === 2 && !('rx' in savedR[0].lifts[0]), J(savedR[0].lifts));
ok('back in Settings, the planned lift is marked', /✎ Press/.test(g.html()) && /has a plan/.test(g.html()));
const noMod = makeHarness({ storage: { nbd_ds_coach_routines: routines }, today: '2026-12-03' });
noMod.click('settings-open');
ok('without the module there is no plan button anywhere (control)', !/rx-open/.test(noMod.html()));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
