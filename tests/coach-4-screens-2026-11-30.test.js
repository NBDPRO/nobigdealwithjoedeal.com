/**
 * tests/coach-4-screens-2026-11-30.test.js
 *
 * coach-4 on the real Workout Coach screen (docs/pro/daily-success/js/workout-coach.js), in the vm harness
 * (tests/helpers/coach-ui-harness.js) with the real logic files both pages load:
 *   1. the lighter week: suggested only with evidence, "Not now", started by a tap, applied to the next workout (lower weights, a
 *      set fewer), "Full weights today" puts it back, Finish keeps deload:true, it ends on its own, and the next target after it
 *      is built from the last full-weight session; other settings saves keep it
 *   2. cardio: the form refuses a bad entry with a reason, saves a finished cardio workout that the card counts and the history
 *      shows (no Edit), and the rotation's next day is unchanged
 *   3. share: the summary's Share workout uses the share sheet when there is one, else shows the text to copy
 *   4. deep links: NBDCoachUI.go opens the logger, history, progress and one workout; anything else is refused
 *   5. import: a Strong CSV is planned (nothing saved), an unknown name blocks it until answered, Import saves, a second import adds nothing
 *   6. bodyweight lifts: the history counts them at the latest weigh-in and says so
 *   7. review fixes (2026-11-30): a spreadsheet with unguessable columns gets the picker; a run's distance does not block a plank;
 *      an old lighter week does not change "Repeat last"; "Full weights today" keeps a started lift's check-in trim
 *
 * Run: node tests/coach-4-screens-2026-11-30.test.js
 */
'use strict';

const { makeHarness } = require('./helpers/coach-ui-harness');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const LOAD = ['coach-edit-logic.js', 'coach-progress-logic.js', 'coach-fatigue-logic.js', 'coach-cardio-logic.js', 'workout-share-logic.js', 'workout-import-logic.js'];
const TODAY = '2026-11-30';
const T0 = new Date(2026, 10, 29, 18).getTime();
const addDays = (dk, n) => { const [y, m, d] = dk.split('-').map(Number); const t = new Date(y, m - 1, d + n); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
// sess(id, date, split, [[exId, slot, [[weight, reps, rpe], ...]], ...])
const sess = (id, date, split, exs, extra) => Object.assign({ id, date, split, startedAt: T0 - 3600000, finishedAt: T0, mt: T0,
  exercises: exs.map(([exId, slot, sets]) => ({ exId, name: exId, slot, repRange: [6, 10], sets: sets.map(([weight, reps, rpe]) => ({ weight, reps, rpe: rpe || '', done: true })) })) }, extra || {});
const many = (n, w, r) => Array.from({ length: n }, () => [w, r, 8]);
const harness = (o) => makeHarness(Object.assign({ load: LOAD, today: TODAY, fitness: true }, o));
const fireField = (h, field, value, data, type) => h.fire(type || 'input', { type: type || 'input', target: { value: String(value), dataset: Object.assign({ coachField: field }, data || {}) } });

console.log('\n1. the lighter week');
const LOW = { sleep: 1, sore: 1, energy: 2 };
// chest far over the 10-20 band this week + two rough check-ins = two signals
// (push, then legs: the next day is push again, so Repeat last Push rebuilds the bench at 185)
const TIRED = [sess('l1', '2026-11-29', 'legs', [['back_squat', 0, [[225, 6]]]]), sess('p1', '2026-11-26', 'push', [['bb_bench', 0, many(12, 185, 8)], ['cable_fly', 3, many(12, 40, 12)]])];
{
  const h = harness({ storage: { nbd_ds_workouts: TIRED, nbd_ds_coach_ready: { '2026-11-28': LOW, '2026-11-29': LOW } } });
  const card = h.card();
  ok('suggested on the card with the evidence', /Take a lighter week\?/.test(card) && /wc-fat-list/.test(card) && /data-coach-action="deload-start"/.test(card), card.slice(0, 400));
  ok('nothing changed by the suggestion itself', !(h.settings() || {}).deloadWeeks);
  h.click('deload-snooze');
  ok('Not now: stored and hidden', h.settings().fatigueSnooze === TODAY && !/Take a lighter week/.test(h.card()));

  const h2 = harness({ storage: { nbd_ds_workouts: TIRED, nbd_ds_coach_ready: { '2026-11-28': LOW, '2026-11-29': LOW } } });
  h2.click('deload-start');
  const wk = h2.settings().deloadWeeks;
  ok('started: one week from today', Array.isArray(wk) && wk.length === 1 && wk[0].start === TODAY, JSON.stringify(wk));
  ok('the card says it is running', /Lighter week: day 1 of 7/.test(h2.card()), h2.card().slice(0, 300));
  // another settings save keeps it (settings() is rebuilt from known keys only)
  h2.click('set-warmups', { val: 'off' });
  ok('a later settings save keeps the week', (h2.settings().deloadWeeks || []).length === 1 && h2.settings().warmups === false);
  h2.click('repeat');
  const live = h2.live();
  const bench = live && live.exercises.find((x) => x.exId === 'bb_bench');
  ok('the push day is built lighter', live && live.deloadWeek && live.deloadWeek.lowered >= 1, JSON.stringify(live && live.deloadWeek));
  ok('bench 10% under 185, marked deload', bench && bench.target.weight < 185 && bench.target.weight >= 165 && bench.deload === true, JSON.stringify(bench && bench.target));
  ok('the logger says what it changed', /Lighter week: /.test(h2.html()) && /deload-live-undo/.test(h2.html()));
  h2.click('deload-live-undo');
  const back = h2.live().exercises.find((x) => x.exId === 'bb_bench');
  ok('Full weights today puts the plan back', back && !back.deload && h2.live().deloadWeek.undone === true && /full weights today/.test(h2.html()), JSON.stringify(back && back.target));
  h2.click('deload-end'); // on the card: first tap only arms
  ok('End it early needs a second tap', (h2.settings().deloadWeeks || [])[0].endedOn == null);
  h2.click('deload-end');
  ok('ended today on the second tap', (h2.settings().deloadWeeks || [])[0].endedOn === TODAY, JSON.stringify(h2.settings().deloadWeeks));

  // a deload session saved during the week, then 8 days on: full weight again, from the last full-weight session
  const DURING = [sess('l2', '2026-12-05', 'legs', [['back_squat', 0, [[225, 6]]]])].concat(TIRED, [sess('p2', '2026-12-02', 'push', [['bb_bench', 0, many(3, 165, 8)]], { exercises: [{ exId: 'bb_bench', name: 'bb_bench', slot: 0, repRange: [6, 10], deload: true, sets: many(3, 165, 8).map(([weight, reps]) => ({ weight, reps, rpe: 8, done: true })) }] })]);
  const h3 = harness({ today: '2026-12-10', storage: { nbd_ds_workouts: DURING, nbd_ds_coach: { setupDone: true, deloadWeeks: [{ start: '2026-12-01', days: 7 }] } } });
  ok('the week ended on its own', !/Lighter week: day/.test(h3.card()));
  h3.click('repeat');
  const b3 = h3.live().exercises.find((x) => x.exId === 'bb_bench');
  ok('the next push day targets full weight, not the deload weight', h3.live().split === 'push' && !h3.live().deloadWeek && b3 && b3.target.weight >= 185 && b3.sets.filter((s) => !s.warm).every((s) => +s.weight >= 185), JSON.stringify(b3 && b3.target) + ' split ' + h3.live().split);
}

console.log('\n2. cardio');
{
  const h = harness({ storage: { nbd_ds_workouts: [sess('p1', '2026-11-28', 'push', [['bb_bench', 0, [[185, 6]]]])] } });
  ok('the card offers it', /data-coach-action="cardio-open"/.test(h.card()));
  h.click('cardio-open');
  ok('the form opens', /Log cardio/.test(h.html()) && /data-coach-action="cardio-kind"/.test(h.html()));
  h.click('cardio-save');
  ok('no time: refused with a reason, nothing saved', /How long was it/.test(h.html()) && h.saved().length === 1);
  fireField(h, 'cardio', '30', { k: 'min' });
  fireField(h, 'cardio', '3.1', { k: 'dist' });
  fireField(h, 'cardio', 'river loop', { k: 'note' });
  h.click('cardio-save');
  const c = h.saved().find((s) => s.split === 'cardio');
  ok('saved as a finished cardio workout', c && c.date === TODAY && c.finishedAt > 0 && c.exercises[0].sets[0].sec === 1800 && c.exercises[0].sets[0].dist === 3.1 && c.notes === 'river loop', JSON.stringify(c));
  ok('toast says what was saved', h.toasts.some((t) => t === 'Saved: Run · 30 min · 3.1 mi'), h.toasts.join(' | '));
  const card = h.card();
  ok('the card counts it this week', /Cardio: 1 · 30 min/.test(card), card.slice(0, 600));
  ok('the rotation still says Pull next', /Next in your rotation: <b>Pull<\/b>/.test(card));
  h.click('hist-open');
  h.click('hist-toggle', { id: c.id });
  const html = h.html();
  ok('the history shows the cardio line, with Share and Delete but no Edit', /Cardio<\/span>/.test(html) && /Run · 30 min · 3.1 mi/.test(html)
    && !new RegExp('data-coach-action="hist-edit" data-id="' + c.id + '"').test(html) && new RegExp('data-coach-action="hist-del" data-id="' + c.id + '"').test(html), html.slice(0, 900));
  ok('a future day is not taken: it saves today', (() => { const h4 = harness({}); h4.click('cardio-open'); fireField(h4, 'cardio', '20', { k: 'min' }); fireField(h4, 'cardio', '2027-01-01', { k: 'date' }); h4.click('cardio-save'); return h4.saved()[0].date === TODAY; })());
}

console.log('\n3. share');
{
  const mk = () => { const h = harness({ storage: { nbd_ds_workouts: [] } }); h.click('start'); h.field('reps', 0, h.live().exercises[0].sets.findIndex((s) => !s.warm), '8'); h.finish(); return h; };
  const h = mk();
  ok('the summary has Share workout', /data-coach-action="share"/.test(h.html()));
  const id = h.saved()[0].id;
  h.click('share', { id });
  ok('no share sheet and no clipboard: the text is shown to copy', /id="wcShareOut"/.test(h.html()) && /day ·/.test(h.html()), h.html().slice(-600));
  const h2 = mk();
  let got = null;
  h2.sandbox.navigator.share = (d) => { got = d; return Promise.resolve(); };
  h2.click('share', { id: h2.saved()[0].id });
  ok('the share sheet gets the title and the full text', got && /day/.test(got.title) && /\n/.test(got.text), JSON.stringify(got));
}

console.log('\n4. deep links');
{
  const W = [sess('p1', '2026-11-28', 'push', [['bb_bench', 0, [[185, 6]]]])];
  const h = harness({ storage: { nbd_ds_workouts: W } });
  const go = h.sandbox.NBDCoachUI.go;
  ok('not a route: refused', go('#dash') === false && go('#ov-coach') === false && go('') === false && go('#workout=../x') === false && !h.isOpen());
  ok('#history', go('#history') === true && /Workout history/.test(h.html()));
  ok('#workout=<id> opens that row', go('#workout=p1') === true && /aria-expanded="true"/.test(h.html()));
  ok('#workout of one not here: the history, and it says so', go('#workout=gone1') === true && /Workout history/.test(h.html()) && h.toasts.some((t) => /not on this phone/.test(t)));
  ok('#progress', go('#progress') === true && /Progress/.test(h.html()));
  ok('#log builds today\'s workout', go('#log') === true && !!h.live());
}

console.log('\n5. import');
{
  const CSV = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n'
    + '2026-11-02 07:00:00,Push,45m,Bench Press (Barbell),1,185,5,0,0,,,8\n'
    + '2026-11-02 07:00:00,Push,45m,Bench Press (Barbell),2,185,5,0,0,,,8\n'
    + '2026-11-02 07:00:00,Push,45m,Zercher Carry Thing,1,95,10,0,0,,,\n';
  const h = harness({ storage: { nbd_ds_workouts: [] } });
  h.click('settings-open');
  ok('the import section is in Coach settings', /Import from another app/.test(h.html()) && /data-coach-field="import-file"/.test(h.html()));
  const file = { name: 'strong.csv', size: CSV.length, text: () => Promise.resolve(CSV) };
  h.fire('change', { type: 'change', target: { files: [file], value: '', dataset: { coachField: 'import-file' } } });
  setImmediate(() => {
    const html = h.html();
    ok('planned, nothing saved yet', /strong\.csv/.test(html) && h.saved().length === 0, html.slice(-1200));
    ok('the unknown lift asks', /Zercher Carry Thing/.test(html) && /data-coach-field="imp-name"/.test(html));
    ok('no Import button while a name is undecided', !/data-coach-action="imp-apply"/.test(html));
    h.fire('change', { type: 'change', target: { value: '__skip', dataset: { coachField: 'imp-name', name: 'Zercher Carry Thing' } } });
    let after = h.html();
    // Strong's "Bench Press (Barbell)" may be a best guess that also wants a yes
    const conf = /data-coach-action="imp-yes" data-name="([^"]+)"/.exec(after);
    if (conf) { h.click('imp-yes', { name: conf[1].replace(/&quot;/g, '"') }); after = h.html(); }
    ok('answered: Import shows', /data-coach-action="imp-apply"/.test(after), after.slice(-900));
    h.click('imp-apply');
    const s = h.saved();
    ok('imported one workout, bench sets only', s.length === 1 && s[0].exercises.length === 1 && s[0].exercises[0].exId === 'bb_bench' && s[0].exercises[0].sets.length === 2, JSON.stringify(s));
    ok('toast', h.toasts.some((t) => /^Imported 1 workout/.test(t)), h.toasts.join(' | '));
    // the same file again adds nothing
    h.fire('change', { type: 'change', target: { files: [file], value: '', dataset: { coachField: 'import-file' } } });
    setImmediate(() => {
      h.fire('change', { type: 'change', target: { value: '__skip', dataset: { coachField: 'imp-name', name: 'Zercher Carry Thing' } } });
      const again = h.html();
      ok('the same file again: nothing to import, and it says why', !/data-coach-action="imp-apply"/.test(again) && /already/i.test(again) && h.saved().length === 1, again.slice(-600));
      part6();
    });
  });
}

function part6() {
  console.log('\n6. bodyweight lifts at body weight');
  const W = [sess('b1', TODAY, 'pull', [['pullup', 0, [[0, 10], [0, 8]]], ['bb_row', 1, [[135, 10]]]])];
  const h = harness({ storage: { nbd_ds_workouts: W, nbd_ds_weights: { [addDays(TODAY, -2)]: 180 } } });
  h.click('hist-open');
  h.click('hist-toggle', { id: 'b1' });
  const html = h.html();
  ok('the row counts the pull-ups at 180 lb', /4,590 lb/.test(html), html.slice(0, 800));
  ok('and says so', /Bodyweight lifts counted at 180 lb/.test(html));
  const h2 = harness({ storage: { nbd_ds_workouts: W } });
  h2.click('hist-open'); h2.click('hist-toggle', { id: 'b1' });
  ok('no weigh-in: the coach total, and it says why', /1,350 lb/.test(h2.html()) && /not in the lb total/.test(h2.html()), h2.html().slice(0, 800));
  part7();
}

function part7() {
  console.log('\n7. review fixes');
  // a settings save keeps keys this screen does not know (a newer copy's own days, rotations and gyms live in settings.program)
  const nk = harness({ storage: { nbd_ds_coach: { setupDone: true, program: { v: 1, days: [{ id: 'day_arms' }] }, futureKey: 3 } } });
  nk.click('set-restalert', { val: 'sound' });
  ok('a settings save keeps keys it does not know', nk.settings().restAlert === 'sound' && nk.settings().futureKey === 3 && nk.settings().program && nk.settings().program.days[0].id === 'day_arms', JSON.stringify(nk.settings()));
  // a spreadsheet whose columns cannot be guessed: the picker shows with the error, and picking them plans it
  const CSV = 'Day,Lift,Lbs,Times\n2026-11-02,Barbell Bench Press,185,5\n';
  const h = harness({ storage: { nbd_ds_workouts: [] } });
  h.click('settings-open');
  const file = { name: 'mine.csv', size: CSV.length, text: () => Promise.resolve(CSV) };
  h.fire('change', { type: 'change', target: { files: [file], value: '', dataset: { coachField: 'import-file' } } });
  setImmediate(() => {
    ok('unguessable columns: the picker is offered with the error', /Which column is which/.test(h.html()) && /data-coach-field="imp-col"/.test(h.html()), h.html().slice(-900));
    [['date', 0], ['exercise', 1], ['weight', 2], ['reps', 3]].forEach(([k, n]) => h.fire('change', { type: 'change', target: { value: String(n), dataset: { coachField: 'imp-col', k } } }));
    const conf = /data-coach-action="imp-yes" data-name="([^"]+)"/.exec(h.html());
    if (conf) h.click('imp-yes', { name: conf[1] });
    ok('columns picked: it can be imported', /data-coach-action="imp-apply"/.test(h.html()), h.html().slice(-900));

    // a run's distance, then a plank
    const c = harness({});
    c.click('cardio-open'); fireField(c, 'cardio', '3.1', { k: 'dist' });
    c.click('cardio-kind', { val: 'plank' }); fireField(c, 'cardio', '90', { k: 'sec' }); c.click('cardio-save');
    ok('a plank after a run distance saves', c.saved().length === 1 && c.saved()[0].exercises[0].exId === 'cardio_plank' && !('dist' in c.saved()[0].exercises[0].sets[0]), JSON.stringify(c.saved()) + c.html().slice(-300));

    // an old, finished lighter week leaves "Repeat last" as it was
    const W = [sess('l1', '2026-11-29', 'legs', [['back_squat', 0, [[225, 6]]]]), sess('p1', '2026-11-26', 'push', [['bb_bench', 0, many(3, 100, 12)]])];
    const r = harness({ storage: { nbd_ds_workouts: W, nbd_ds_coach: { setupDone: true, deloadWeeks: [{ start: '2026-09-01', days: 7 }] } } });
    r.click('repeat');
    const b = r.live().exercises.find((x) => x.exId === 'bb_bench');
    ok('Repeat last keeps last time\'s weights', b && b.target.weight === 100 && /Repeat/.test(b.target.note), JSON.stringify(b && b.target));

    // Full weights today: a lift already started keeps the check-in's trim
    const LOW2 = { sleep: 1, sore: 1, energy: 1 };
    const fw = harness({ storage: { nbd_ds_workouts: TIRED, nbd_ds_coach_ready: { [TODAY]: LOW2 }, nbd_ds_coach: { setupDone: true, deloadWeeks: [{ start: TODAY, days: 7 }] } } });
    fw.click('repeat');
    const i = fw.live().exercises.findIndex((x) => x.exId === 'bb_bench');
    const work0 = fw.live().exercises[i].sets.filter((s) => !s.warm).length;
    const j0 = fw.live().exercises[i].sets.findIndex((s) => !s.warm);
    fw.field('reps', i, j0, '8');
    fw.click('deload-live-undo');
    const after = fw.live().exercises[i];
    ok('the started lift is left as it was', after.sets.filter((s) => !s.warm).length === work0 && after.deload === true, work0 + ' -> ' + after.sets.filter((s) => !s.warm).length);
    ok('the untouched lifts are back at full weight', fw.live().exercises.filter((x, k) => k !== i).every((x) => !x.deload), JSON.stringify(fw.live().exercises.map((x) => [x.exId, x.deload])));
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
  });
}
