/**
 * tests/workout-import-2026-11-29.test.js
 *
 * Importing workout history (docs/pro/daily-success/js/workout-import-logic.js): a Strong export, a Hevy export, this app's own
 * workouts CSV and any spreadsheet with a column picker, into the coach's own session shape. The dry run says what would be added,
 * what is already there and what is skipped and why; ids are stable, so the same file twice adds nothing; an existing session is
 * never overwritten. Drives the real coach and the real export.
 *
 * Run: node tests/workout-import-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const C = require(path.join(DIR, 'workout-coach-logic.js'));
const I = require(path.join(DIR, 'workout-import-logic.js'));
const X = require(path.join(DIR, 'export-logic.js'));
const H = require(path.join(DIR, 'tracker-history-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => freeze(v[k])); } return v; };
const TODAY = '2026-11-29';
const plan = (text, have, o) => I.planImport(text, have || [], Object.assign({ coach: C, today: TODAY }, o || {}));
const skipOf = (p, code) => (p.skipped.find((s) => s.code === code) || { rows: 0, lines: [] });

const STRONG_HEAD = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE';
const PUSH = [
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",W,45,10,0,0,,,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",1,185,5,0,0,,,8',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",2,185,5,0,0,"left shoulder a bit off",,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",3,185,4,0,0,,,9',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",Rest Timer,,,0,120,,,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Incline Bench Press (Dumbbell)",1,60,10,0,0,,,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Incline Bench Press (Dumbbell)",2,60,9,0,0,,,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Triceps Pushdown (Cable - Straight Bar)",1,50,12,0,0,,,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Triceps Pushdown (Cable - Straight Bar)",2,50,25,0,0,,,',
  '2026-10-05 18:02:11,"Push Day",1h 5m,"Plank",1,0,0,0,60,,,',
];
const PULL = [
  '2026-10-07 07:30:00,"Pull, heavy",45m,"Pull Up",1,,8,0,0,,"felt strong, slept 8h",',
  '2026-10-07 07:30:00,"Pull, heavy",45m,"Pull Up",2,0,7,0,0,,"felt strong, slept 8h",',
  '2026-10-07 07:30:00,"Pull, heavy",45m,"Bent Over Row (Barbell)",1,135,8,0,0,,"felt strong, slept 8h",',
  '2026-10-07 07:30:00,"Pull, heavy",45m,"Bent Over Row (Barbell)",2,135,8,0,0,,"felt strong, slept 8h",',
];
const STRONG = [STRONG_HEAD].concat(PUSH, PULL).join('\n') + '\n';

console.log('\n1. reading a CSV file');
{
  const p = I.parseCsv(String.fromCharCode(0xFEFF) + 'a,b,c\r\n1,"x, y","say ""hi"""\r\n2,"two\nlines",z\r\n\r\n3,,\r\n');
  ok('BOM, CRLF, a quoted comma, a doubled quote and a line break inside quotes', same(p.headers, ['a', 'b', 'c']) && same(p.rows.map((r) => r.cells), [['1', 'x, y', 'say "hi"'], ['2', 'two\nlines', 'z'], ['3', '', '']]), JSON.stringify(p.rows));
  ok('each row knows the line it started on (the blank line is not a row)', same(p.rows.map((r) => r.line), [2, 3, 6]));
  ok('semicolons and tabs are detected', I.parseCsv('a;b\n1;2').delimiter === ';' && same(I.parseCsv('a\tb\n1\t2').rows[0].cells, ['1', '2']) && I.parseCsv('a,b\n1,2').delimiter === ',');
  ok('a comma inside a quoted header does not fool the detector', I.parseCsv('"a,b,c";d\n1;2').delimiter === ';');
  ok('old Mac line ends (CR alone) and a last line with no line end', same(I.parseCsv('a,b\r1,2\r3,4').rows.map((r) => r.cells), [['1', '2'], ['3', '4']]));
  ok('nothing in, nothing out', I.parseCsv('').headers.length === 0 && I.parseCsv(null).rows.length === 0);
  const T = [
    [['Date', 'Workout Name', 'Duration', 'Exercise Name', 'Set Order', 'Weight', 'Reps', 'RPE'], 'strong'],
    [['title', 'start_time', 'end_time', 'description', 'exercise_title', 'set_index', 'set_type', 'weight_kg', 'reps', 'rpe'], 'hevy'],
    [['title', 'start_time', 'end_time', 'exercise_title', 'weight_lbs', 'reps'], 'hevy'],
    [['date', 'split', 'exercise', 'set', 'reps', 'weight', 'rpe', 'done', 'warmup', 'session_id'], 'nbd'],
    [['Day', 'Lift', 'Load', 'Reps'], 'generic'], [['date', 'exercise', 'reps'], 'generic'], [[], 'generic'],
  ];
  ok('the format is read from the header line', T.every(([h, want]) => I.detectFormat(h) === want), JSON.stringify(T.map(([h]) => I.detectFormat(h))));
}

console.log('\n2. dates and times');
{
  const T = [
    ['2026-10-05', '2026-10-05', ''], ['2026-10-05 18:02:11', '2026-10-05', '18:02:11'], ['2026-10-05T06:15:00Z', '2026-10-05', '06:15:00'],
    ['2026/1/9', '2026-01-09', ''], ['12 Oct 2026, 18:30', '2026-10-12', '18:30:00'], ['Oct 12, 2026', '2026-10-12', ''],
    ['October 12th, 2026 at 6:30 pm', '2026-10-12', '18:30:00'], ['Sat, Nov 28, 2026', '2026-11-28', ''], ['3/4/2026', '2026-03-04', ''],
    ['3/4/26 7:05 AM', '2026-03-04', '07:05:00'], ['12/31/2025 12:00 am', '2025-12-31', '00:00:00'], ['1-Feb-2026', '2026-02-01', ''],
  ];
  const bad = T.filter(([t, d, tm]) => { const w = I.parseWhen(t); return !w || w.date !== d || w.time !== tm; });
  ok(T.length + ' ways of writing a day are read', bad.length === 0, JSON.stringify(bad.map(([t]) => [t, I.parseWhen(t)])));
  ok('3/4/2026 is March 4 by default and April 3 when told day-first', I.parseWhen('3/4/2026').date === '2026-03-04' && I.parseWhen('3/4/2026', 'dmy').date === '2026-04-03');
  const NOT = ['', 'yesterday', '2026-02-30', '2026-13-01', '31/31/2026', '2026-10-05 25:00', '13/13/2026', 'Smarch 3, 2026', '1/2/1850', '5 pm'];
  ok('things that are not a day are refused (Feb 30, month 13, hour 25, year 1850)', NOT.every((t) => I.parseWhen(t) === null), JSON.stringify(NOT.filter((t) => I.parseWhen(t))));
  ok('a time gives a clock value, a bare date does not', I.parseWhen('2026-10-05 18:02:11').ms > 1e12 && I.parseWhen('2026-10-05').ms === 0);
  ok('the day order is worked out when a number over 12 settles it', I.guessDateOrder(['3/4/2026', '15/4/2026']) === 'dmy' && I.guessDateOrder(['3/4/2026', '4/15/2026']) === 'mdy'
    && I.guessDateOrder(['3/4/2026', '5/6/2026']) === null && I.guessDateOrder(['15/4/2026', '4/15/2026']) === null);
}

console.log('\n3. lift names: the same lift, or Joe decides');
{
  const m = (n, o) => I.matchName(n, Object.assign({ coach: C }, o || {}));
  const SAME = [
    ['Barbell Bench Press', 'bb_bench', 'exact'], ['  barbell   BENCH press ', 'bb_bench', 'exact'], ['Bench Press (Barbell)', 'bb_bench', 'alias'], ['Bench Press (Dumbbell)', 'db_bench', 'alias'],
    ['Chest Press (Machine)', 'machine_chest', 'alias'], ['Chest Dip', 'dips', 'alias'], ['Incline Bench Press (Barbell)', 'incline_bb', 'alias'],
    ['Incline Bench Press (Dumbbell)', 'incline_db', 'alias'], ['Overhead Press (Barbell)', 'ohp', 'alias'], ['Shoulder Press (Dumbbell)', 'db_shoulder', 'alias'],
    ['Seated Overhead Press (Dumbbell)', 'db_shoulder', 'alias'], ['Shoulder Press (Plate Loaded)', 'machine_shoulder', 'alias'], ['Cable Crossover', 'cable_fly', 'alias'],
    ['Chest Fly (Machine)', 'pec_deck', 'alias'], ['Dumbbell Flyes', 'db_fly', 'alias'], ['Lateral Raise (Cable)', 'cable_lateral', 'alias'], ['Face Pulls', 'face_pull', 'alias'],
    ['Reverse Fly (Machine)', 'reverse_fly', 'alias'], ['Rear Delt Reverse Fly (Dumbbell)', 'db_rear_fly', 'alias'], ['Triceps Pushdown (Cable - Straight Bar)', 'pushdown', 'alias'],
    ['Triceps Rope Pushdown', 'pushdown', 'alias'], ['Skull Crushers', 'skullcrusher', 'alias'], ['Overhead Triceps Extension (Cable)', 'oh_ext', 'alias'],
    ['Bench Press - Close Grip (Barbell)', 'cgbp', 'alias'], ['Pull-ups', 'pullup', 'alias'], ['Pull Up (Weighted)', 'pullup', 'alias'], ['Chin Up', 'chinup', 'alias'],
    ['Lat Pulldown - Wide Grip (Cable)', 'lat_pulldown', 'alias'], ['Bent Over Row (Barbell)', 'bb_row', 'alias'], ['Bent Over One Arm Row (Dumbbell)', 'db_row', 'alias'],
    ['Seated Cable Row - V Grip (Cable)', 'cable_row', 'alias'], ['Seated Row (Machine)', 'chest_supported', 'alias'], ['T Bar Row', 'tbar', 'alias'],
    ['Bicep Curl (Barbell)', 'bb_curl', 'alias'], ['Hammer Curl (Dumbbell)', 'hammer', 'alias'], ['Squat (Barbell)', 'back_squat', 'alias'], ['Squat', 'back_squat', 'alias'],
    ['Goblet Squat (Kettlebell)', 'goblet', 'alias'], ['Romanian Deadlift (Dumbbell)', 'db_rdl', 'alias'], ['Hex Bar Deadlift', 'trap_bar', 'alias'],
    ['Lying Leg Curl (Machine)', 'leg_curl', 'alias'], ['Nordic Hamstring Curl', 'nordic', 'alias'], ['Calf Press on Leg Press', 'calf_press', 'alias'],
    ['Ab Wheel', 'ab_wheel', 'alias'], ["Farmer's Walk", 'farmer', 'alias'], ['Farmer’s Walk', 'farmer', 'alias'], ['Bénch Préss (Barbell)', 'bb_bench', 'alias'], ['Flat Barbell Bench Press', 'bb_bench', 'alias'],
    // the spellings that ARE the same lift still land, now by a phrase or a listed spelling instead of by dropping the word
    ['Bent Over Barbell Row', 'bb_row', 'alias'], ['Barbell Bent-Over Row', 'bb_row', 'alias'], ['Lat Pulldown (Cable)', 'lat_pulldown', 'alias'], ['Lat Pulldown (Machine)', 'lat_pulldown', 'alias'],
    ['Wide Grip Lat Pulldown', 'lat_pulldown', 'alias'], ['Rope Pushdown', 'pushdown', 'exact'], ['Tricep Pushdown (Rope)', 'pushdown', 'alias'], ['Straight Bar Pushdown', 'pushdown', 'alias'],
    ['Rope Face Pull', 'face_pull', 'alias'], ['Reverse Fly (Dumbbell)', 'db_rear_fly', 'alias'], ['Bent Over Reverse Fly (Dumbbell)', 'db_rear_fly', 'alias'], ['Overhead Triceps Extension (Rope)', 'oh_ext', 'alias'],
  ];
  const wrong = SAME.filter(([n, id, how]) => { const r = m(n); return r.exId !== id || r.how !== how || r.confirm !== false || !(r.confidence >= 0.9); });
  ok(SAME.length + ' Strong / Hevy spellings land on the right coach lift', wrong.length === 0, JSON.stringify(wrong.map(([n]) => [n, m(n).exId, m(n).how])));
  ok('confidence says how it was matched: exact 1, a known spelling 0.95, no equipment named 0.9', m('Barbell Bench Press').confidence === 1 && m('Bench Press (Barbell)').confidence === 0.95 && m('Squat').confidence === 0.9);
  const GUESS = [['Bench Press', 'bb_bench'], ['Lateral Raise', 'db_lateral'], ['OHP', 'ohp'], ['RDL', 'rdl']];
  ok('a bare name with one everyday reading is a guess that asks to be checked', GUESS.every(([n, id]) => { const r = m(n); return r.exId === id && r.how === 'guess' && r.confirm === true && r.confidence === 0.8; }));
  // A different lift is never folded into a coach lift: it would corrupt that lift's PRs and targets.
  const NOT = ['Bench Press (Smith Machine)', 'Decline Bench Press (Barbell)', 'Pull Up (Assisted)', 'Bicep Curl (Dumbbell)', 'Preacher Curl (Barbell)', 'Sumo Deadlift (Barbell)',
    'Lunge (Dumbbell)', 'Leg Curl', 'Zercher Squat', 'Single Arm Lat Pulldown', 'Standing Barbell Curl', 'Running', 'Plank', 'Curl', 'Row', '',
    // words that name a different lift are not ironed out: a rear-delt raise is not a lateral raise, a lat pushdown is not a triceps pushdown
    'Bent Over Lateral Raise (Dumbbell)', 'Bent Over Lateral Raise', 'Lat Pushdown', 'Lat Pushdown (Cable)', 'Rope Pulldown', 'Rope Pulldown (Cable)', 'Straight Arm Pulldown',
    'Straight Arm Lat Pulldown (Cable)', 'Rope Hammer Curl (Cable)', 'Lat Raise', 'Pull Over (Dumbbell)'];
  const folded = NOT.filter((n) => m(n).exId !== null || m(n).how !== 'unknown');
  ok(NOT.length + ' different or unclear lifts are left for Joe, not folded into a coach lift', folded.length === 0, JSON.stringify(folded.map((n) => [n, m(n).exId])));
  ok('an unknown name comes with the closest lifts to pick from', same(m('Decline Bench Press (Barbell)').suggest.map((s) => s.exId).slice(0, 1), ['bb_bench']) && m('Leg Curl').suggest.length >= 2 && m('Running').suggest.length === 0);
  const G = [['Bicep Curl (Dumbbell)', 'biceps', 'dumbbell'], ['Bench Press (Smith Machine)', 'h_push', 'machine'], ['Sumo Deadlift (Barbell)', 'hinge', 'barbell'], ['Leg Curl', 'ham_iso', null],
    ['Plank', 'core', 'bodyweight'], ['Back Extension', 'hinge', null], ['Upright Row (Barbell)', 'lateral', 'barbell'], ['Shrug (Dumbbell)', 'h_pull', 'dumbbell'],
    ['Leg Raise', 'core', null], ['Calf Raise (Dumbbell)', 'calves', 'dumbbell'], ['Zercher Squat', 'squat', null], ['Running', null, null]];
  const gbad = G.filter(([n, p, e]) => { const g = m(n).guess; return g.pattern !== p || g.equip !== e; });
  ok('and a starting guess for making it one of his own lifts (pattern, equipment)', gbad.length === 0, JSON.stringify(gbad.map(([n]) => [n, m(n).guess])));
  ok('every guessed pattern is one the coach has', G.every(([, p]) => p === null || !!C.PATTERN_LABELS[p]));
  const mine = [{ id: 'my_zercher_squat', name: 'Zercher Squat', pattern: 'squat', equip: 'barbell' }];
  ok('his own lifts are matched by name too', m('zercher squat', { custom: mine }).exId === 'my_zercher_squat' && m('Zercher Squat (Barbell)', { custom: mine }).exId === 'my_zercher_squat');
  ok('with no coach it answers unknown instead of throwing', I.matchName('Squat', {}).exId === null);
  // Joe's own shorthand: the list the day-page importer (tracker-history-logic.js) already uses
  const mh = (n) => I.matchName(n, { coach: C, history: H });
  const keys = Object.keys(H.ALIASES);
  const differ = keys.filter((k) => mh(k).exId !== H.ALIASES[k]);
  ok('with that list, all ' + keys.length + ' of its names land on the lift the day-page importer uses', differ.length === 0 && keys.length >= 60, JSON.stringify(differ.map((k) => [k, H.ALIASES[k], mh(k).exId])));
  const SHORT = [['bench', 'bb_bench'], ['dl', 'deadlift'], ['db bench', 'db_bench'], ['incline db', 'incline_db'], ['row', 'bb_row'], ['curl', 'bb_curl'], ['leg curl', 'leg_curl'], ['trap bar', 'trap_bar'], ['Shoulder Press', 'db_shoulder']];
  ok('his shorthand is matched as a guess that asks to be checked', SHORT.every(([n, id]) => { const r = mh(n); return r.exId === id && r.how === 'guess' && r.confirm === true && r.confidence === 0.8; }), JSON.stringify(SHORT.map(([n]) => [n, mh(n).exId, mh(n).how])));
  ok('without the list the same names are asked, not guessed', ['bench', 'dl', 'db bench', 'row', 'curl', 'leg curl'].every((n) => m(n).exId === null));
  ok('his list wins over this module\'s own default for a bare name (shoulder press: dumbbell, not barbell)', mh('Shoulder Press').exId === 'db_shoulder' && m('Shoulder Press').exId === 'ohp' && m('Shoulder Press').confirm === true);
  ok('a name that says its equipment is not touched by the list', mh('Bench Press (Dumbbell)').exId === 'db_bench' && mh('Bench Press (Dumbbell)').how === 'alias' && mh('Squat (Barbell)').confidence === 0.95);
  const loose = 'Decline Bench Press (Barbell)';
  ok('only its curated list is used, never its loose word match (which would fold a decline bench into the bench press)', H.matchExercise(loose, C.EXERCISES).exId === 'bb_bench' && mh(loose).exId === null && mh('Bicep Curl (Dumbbell)').exId === null && mh('Bench Press (Smith Machine)').exId === null);
  ok('a list entry that points at a lift the coach no longer has is ignored, not a crash', I.matchName('bench', { coach: C, history: { matchExercise: () => ({ exId: 'gone_lift', how: 'alias' }) } }).exId === null && I.matchName('bench', { coach: C, history: {} }).exId === null);
  const sheet = 'date,exercise,weight,reps\n2026-10-01,bench,185,5\n2026-10-01,dl,315,3';
  const withList = plan(sheet, [], { history: H }), without = plan(sheet, []);
  ok('an import of his own sheet uses it: bench and dl are matched (to check), and without it they wait for his decision', same(withList.sessions[0].exercises.map((e) => e.exId), ['bb_bench', 'deadlift']) && withList.names.every((n) => n.confirm === true)
    && without.canApply === false && without.unknown.length === 2);
  // A best guess is a question, not an answer: nothing is written into a lift's history until Joe says yes.
  ok('but a best guess cannot be applied until he says yes', withList.canApply === false && same(withList.needsConfirm.map((n) => [n.name, n.exId]), [['bench', 'bb_bench'], ['dl', 'deadlift']]) && withList.summary.needsConfirm === 2
    && I.applyImport([], withList, { coach: C }).ok === false && /best-guess matches still need your OK/.test(I.applyImport([], withList, { coach: C }).reason)
    && I.summaryLines(withList).some((l) => /2 names were matched by best guess, please check: bench → Barbell Bench Press, dl → Deadlift\. Nothing is imported until you say yes or pick another lift\./.test(l)), JSON.stringify([withList.canApply, I.summaryLines(withList)]));
  const half = plan(sheet, [], { history: H, names: { bench: true } });
  ok('yes to one of two still waits for the other', half.canApply === false && same(half.needsConfirm.map((n) => n.name), ['dl']) && half.names[0].confirm === false && half.names[0].confirmed === true && half.names[0].how === 'guess');
  const yes = plan(sheet, [], { history: H, names: { bench: true, dl: 'rdl' } });
  ok('yes to one and another lift for the other: it can be applied, with his answers', yes.canApply === true && yes.needsConfirm.length === 0 && same(yes.sessions[0].exercises.map((e) => e.exId), ['bb_bench', 'rdl']) && I.applyImport([], yes, { coach: C }).added === 1
    && !I.summaryLines(yes).some((l) => /best guess/.test(l)));
  const onlyGuess = plan('date,exercise,weight,reps\n2026-10-01,Incline Bench Press,135,8', []);
  ok('a file with nothing but a guessed name (Incline Bench Press, no equipment) cannot apply until confirmed', onlyGuess.names[0].exId === 'incline_bb' && onlyGuess.names[0].confirm === true && onlyGuess.unknown.length === 0 && onlyGuess.canApply === false
    && plan('date,exercise,weight,reps\n2026-10-01,Incline Bench Press,135,8', [], { names: { 'Incline Bench Press': 'incline_db' } }).canApply === true
    && plan('date,exercise,weight,reps\n2026-10-01,Incline Bench Press,135,8', [], { names: { 'Incline Bench Press': true } }).canApply === true);
  ok('yes to a name that has no match is not a decision: it stays unknown', plan('date,exercise,weight,reps\n2026-10-01,Sled Push,90,10', [], { names: { 'Sled Push': true } }).unknown.length === 1);
  const forgedGuess = { ok: true, unknown: [], names: [{ name: 'bench', confirm: true }], sessions: withList.sessions };
  ok('a plan that hides its waiting list is still refused while a name says confirm', I.applyImport([], forgedGuess, { coach: C }).ok === false);
  ok('a sure match needs no yes', plan('date,exercise,weight,reps\n2026-10-01,Bench Press (Barbell),185,5', []).canApply === true);
}

console.log('\n4. a Strong export, dry run');
{
  const p = plan(STRONG);
  ok('read as Strong, nothing blocks it', p.ok && p.format === 'strong' && p.unknown.length === 0 && p.canApply === true, JSON.stringify([p.error, p.unknown]));
  ok('2 workouts, 11 sets and 1 warm-up, Oct 5 to Oct 7', p.summary.sessions === 2 && p.summary.sets === 11 && p.summary.warmups === 1 && p.summary.from === '2026-10-05' && p.summary.to === '2026-10-07', JSON.stringify(p.summary));
  ok('the rest-timer row and the timed plank are skipped, with the reason and the line', skipOf(p, 'not-a-set').rows === 1 && same(skipOf(p, 'not-a-set').lines, [6]) && skipOf(p, 'no-reps').rows === 1 && same(skipOf(p, 'no-reps').lines, [11]) && p.summary.skippedRows === 2);
  ok('every row is accounted for: sets + warm-ups + skipped = rows', p.summary.sets + p.summary.warmups + p.summary.skippedRows === p.summary.rows && p.summary.rows === 14);
  const [push, pull] = p.sessions;
  ok('a stable id from the day, the start time and the name', /^imp_s_20261005_[a-z0-9]+$/.test(push.id) && /^imp_s_20261007_[a-z0-9]+$/.test(pull.id) && push.id !== pull.id, push.id);
  ok('filed under its own day, as a Push day, with its real length', push.date === '2026-10-05' && push.split === 'push' && push.finishedAt - push.startedAt === 65 * 60000 && push.startedAt > 1e12 && push.mt === push.finishedAt);
  ok('the comma inside the workout name survives', pull.imported.name === 'Pull, heavy' && pull.split === 'pull' && pull.finishedAt - pull.startedAt === 45 * 60000);
  ok('lifts are the coach\'s own, in the day\'s slots with its rep ranges', same(push.exercises.map((e) => [e.exId, e.slot, e.repRange]), [['bb_bench', 0, [5, 8]], ['incline_db', 1, [8, 12]], ['pushdown', 4, [10, 15]]]), JSON.stringify(push.exercises.map((e) => [e.exId, e.slot, e.repRange])));
  ok('sets keep weight, reps and RPE; the warm-up stays a warm-up', same(push.exercises[0].sets, [{ reps: 10, weight: 45, rpe: '', done: true, warm: true }, { reps: 5, weight: 185, rpe: 8, done: true }, { reps: 5, weight: 185, rpe: '', done: true }, { reps: 4, weight: 185, rpe: 9, done: true }]), JSON.stringify(push.exercises[0].sets));
  ok('a 25-rep set is kept as 25 (high-rep days are never capped)', push.exercises[2].sets[1].reps === 25);
  ok('bodyweight sets: a blank weight stays blank, a 0 stays 0', same(pull.exercises[0].sets.map((s) => s.weight), ['', 0]) && pull.exercises[0].exId === 'pullup');
  ok('the workout note comes along; the set note is offered for the lift', pull.notes === 'felt strong, slept 8h' && push.notes === undefined && same(p.exerciseNotes, { bb_bench: { '2026-10-05': 'left shoulder a bit off' } }));
  ok('it says where it came from, and is NOT queued for a day page', same(push.imported, { from: 'strong', name: 'Push Day' }) && !('inLog' in push) && !('tick' in push));
  ok('the coach can use it: volume, best lift, history, a target', C.volume(push).sets === 7 && C.bestE1rm('bb_bench', p.sessions) === C.e1rm(185, 5) && C.historyList(p.sessions).length === 2
    && C.historyList(p.sessions)[1].minutes === 65 && C.targetFor('bb_bench', [5, 8], p.sessions).weight === 185);
  ok('the next day in the rotation follows from it', C.nextSplit(p.sessions, 'ppl') === 'legs');
  const noArr = (v) => !Array.isArray(v) ? (v && typeof v === 'object' ? Object.keys(v).every((k) => noArr(v[k])) : true) : v.every((x) => !Array.isArray(x) && noArr(x));
  ok('a session is plain data the cloud accepts (no undefined, no NaN, no array inside an array)', same(JSON.parse(JSON.stringify(p.sessions)), p.sessions) && !/null|NaN/.test(JSON.stringify(p.sessions)) && noArr(p.sessions));
  const lines = I.summaryLines(p);
  ok('in plain words', /^Strong export: 2 workouts to add, 11 sets plus 1 warm-up, Oct 5, 2026 to Oct 7, 2026\.$/.test(lines[0]) && lines.some((l) => /^2 rows skipped: /.test(l) && /rest timer/.test(l) && /no reps/.test(l))
    && lines.some((l) => /does not say kg or lb.*read as lb/.test(l)), JSON.stringify(lines));
  const frozen = freeze([{ id: 'w1', date: '2026-10-01', split: 'push', finishedAt: 5, exercises: [] }]);
  ok('the dry run changes nothing it is given', plan(STRONG, frozen, freeze({ names: {}, custom: [] })).ok === true);
}

console.log('\n5. the same file twice adds nothing; what is there is never overwritten');
{
  const p1 = plan(STRONG);
  const a1 = I.applyImport([], p1, { coach: C });
  ok('first import adds both, newest first', a1.ok && a1.added === 2 && same(a1.sessions.map((s) => s.date), ['2026-10-07', '2026-10-05']) && a1.addedSessions.length === 2);
  const p2 = plan(STRONG, a1.sessions);
  ok('the same file again: nothing to add, 2 already there', p2.summary.sessions === 0 && p2.summary.duplicates === 2 && p2.duplicates.every((d) => d.why === 'imported') && p2.canApply === false, JSON.stringify(p2.summary));
  const a2 = I.applyImport(a1.sessions, p2, { coach: C });
  ok('and applying it changes nothing', a2.ok === false && a2.added === 0 && a2.sessions === a1.sessions && /Nothing new/.test(a2.reason));
  ok('and no lift note is offered for a workout that is already there', same(p1.exerciseNotes, { bb_bench: { '2026-10-05': 'left shoulder a bit off' } }) && same(p2.exerciseNotes, {}));
  const twoNotes = plan([STRONG_HEAD, '2026-10-09 18:00:00,"A",50m,"Squat (Barbell)",1,225,5,0,0,"deep",,', '2026-10-09 18:00:00,"A",50m,"Squat (Barbell)",2,225,5,0,0,"deep",,',
    '2026-10-09 18:00:00,"A",50m,"Squat (Barbell)",3,225,5,0,0,"belt on",,', '2026-10-09 20:00:00,"B",20m,"Squat (Barbell)",1,135,10,0,0,"easy",,'].join('\n'));
  ok('a note repeated on every set is kept once; two notes, and two workouts on one day, are joined', same(twoNotes.exerciseNotes, { back_squat: { '2026-10-09': 'deep; belt on; easy' } }), JSON.stringify(twoNotes.exerciseNotes));
  ok('in plain words', /nothing new to add/.test(I.summaryLines(p2)[0]) && /2 workouts are already in your history/.test(I.summaryLines(p2)[1]), JSON.stringify(I.summaryLines(p2)));
  const shuffled = [STRONG_HEAD].concat(PULL.slice().reverse(), PUSH.slice().reverse()).join('\r\n');
  ok('ids do not depend on the order of the file', same(plan(shuffled).sessions.map((s) => s.id).sort(), p1.sessions.map((s) => s.id).sort()));
  ok('nor on what else is in it (a later export with one workout removed)', plan([STRONG_HEAD].concat(PULL).join('\n')).sessions[0].id === p1.sessions[1].id);
  const more = [STRONG_HEAD].concat(PUSH, PULL, ['2026-10-09 18:00:00,"Legs",50m,"Squat (Barbell)",1,225,5,0,0,,,']).join('\n');
  const p3 = plan(more, a1.sessions);
  ok('a newer export adds only the new workout', p3.summary.sessions === 1 && p3.summary.duplicates === 2 && p3.sessions[0].split === 'legs' && I.applyImport(a1.sessions, p3, { coach: C }).sessions.length === 3);
  ok('a different start time or name is a different workout', plan(STRONG.replace(/18:02:11/g, '18:02:12')).sessions[0].id !== p1.sessions[0].id && plan(STRONG.replace(/Push Day/g, 'Push Day B')).sessions[0].id !== p1.sessions[0].id);

  const edited = a1.sessions.map((s) => (s.date === '2026-10-05' ? Object.assign({}, s, { mt: s.mt + 5, exercises: s.exercises.slice(0, 1), note: 'my edit' }) : s));
  const a3 = I.applyImport(edited, plan(more, edited), { coach: C });
  ok('a workout edited after import is left exactly as he left it', a3.ok && a3.added === 1 && a3.sessions.find((s) => s.date === '2026-10-05') === edited.find((s) => s.date === '2026-10-05'));
  const forged = { ok: true, unknown: [], sessions: [Object.assign({}, p1.sessions[0], { exercises: [] }), p3.sessions[0]] };
  const a4 = I.applyImport(a1.sessions, forged, { coach: C });
  ok('even a plan that names an existing id cannot replace it', a4.added === 1 && a4.sessions.find((s) => s.id === p1.sessions[0].id).exercises.length === 3);
  const tomb = [{ id: p1.sessions[0].id, deleted: true, mt: 9 }];
  const p5 = plan(STRONG, tomb);
  ok('a workout he deleted is not brought back', p5.summary.sessions === 1 && same(p5.duplicates, [{ id: p1.sessions[0].id, date: '2026-10-05', why: 'deleted', canRestore: true }]));

  const native = { id: 'wnative1', date: '2026-10-05', split: 'push', startedAt: 1, finishedAt: 2, mt: 2, exercises: [
    { exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, sets: [{ weight: 135, reps: 5, done: true, warm: true }, { weight: 185, reps: 5, rpe: 8, done: true }, { weight: 185, reps: 5, done: true }, { weight: 185, reps: 4, done: true }] },
    { exId: 'incline_db', name: 'Incline Dumbbell Press', slot: 1, sets: [{ weight: 60, reps: 10, done: true }, { weight: 60, reps: 9, done: true }] },
    { exId: 'pushdown', name: 'Rope Pushdown', slot: 4, sets: [{ weight: 50, reps: 12, done: true }, { weight: 50, reps: 25, done: true }] }] };
  const p6 = plan(STRONG, [native]);
  ok('the same lifts and sets already logged that day is a duplicate, whatever the warm-ups were', p6.summary.sessions === 1 && same(p6.duplicates, [{ id: p1.sessions[0].id, date: '2026-10-05', why: 'logged' }]), JSON.stringify(p6.duplicates));
  const other = Object.assign({}, native, { exercises: native.exercises.slice(0, 2) });
  const p7 = plan(STRONG, [other]);
  ok('control: a different workout on that day is not; both are kept and it says so', p7.summary.sessions === 2 && p7.summary.sameDay === 1 && I.summaryLines(p7).some((l) => /1 workout falls on a day that already has a different workout/.test(l)));
  ok('a deleted or unfinished look-alike does not count as already logged', plan(STRONG, [Object.assign({}, native, { deleted: true })]).summary.sessions === 2 && plan(STRONG, [Object.assign({}, native, { finishedAt: 0 })]).summary.sessions === 2
    && plan(STRONG, [Object.assign({}, other, { deleted: true })]).summary.sameDay === 0 && plan(STRONG, [Object.assign({}, other, { finishedAt: 0 })]).summary.sameDay === 0);
  const pasted = plan(STRONG + PUSH.join('\n'));
  ok('two exports pasted together: the shared workout counts once and its sets are not doubled', pasted.summary.sessions === 2 && pasted.summary.sets === 11 && skipOf(pasted, 'repeat').rows === 8
    && C.volume(pasted.sessions[0]).sets === 7 && I.summaryLines(pasted).some((l) => /the same set listed twice/.test(l)), JSON.stringify(pasted.summary));
  ok('control: two real sets with the same weight and reps are both kept (their set numbers differ)', plan(STRONG).sessions[0].exercises[0].sets.filter((x) => x.weight === 185 && x.reps === 5).length === 2);
  const unnumbered = plan('date,exercise,weight,reps\n2026-10-01,Squat,100,5\n2026-10-01,Squat,100,5\n2026-10-01,Squat,100,5', []);
  ok('a sheet that does not number its sets keeps identical rows: three rows are three sets', unnumbered.sessions[0].exercises[0].sets.length === 3 && skipOf(unnumbered, 'repeat').rows === 0);
  const long = plan([STRONG_HEAD, '2026-10-09 18:00:00,"Legs",30h,"Squat (Barbell)",1,225,5,0,0,,,', '2026-10-10 18:00:00,"Legs",,"Squat (Barbell)",1,225,5,0,0,,,'].join('\n'));
  ok('an absurd or missing length is not made into minutes: the workout sits at its start time with no duration', long.sessions.length === 2 && long.sessions.every((x) => x.startedAt === 0 && new Date(x.finishedAt).getHours() === 18) && C.historyList(long.sessions).every((h) => h.minutes === null));
}

console.log('\n5b. a file imported wrong can be redone (wrong unit, then delete or not, then import again)');
{
  const apply = (have, p) => I.applyImport(have, p, { coach: C });
  const sheet = 'date,exercise,weight,reps\n2026-11-03 18:00,Bench Press (Barbell),60,5\n2026-11-03 18:00,Bench Press (Barbell),60,5\n2026-11-04 18:00,Squat (Barbell),100,5';
  const lb = plan(sheet);
  const a1 = apply([], lb);
  const benchOf = (list) => list.find((s) => s.date === '2026-11-03');
  ok('first import: no unit in the file, so read as lb, and it says so', a1.added === 2 && lb.unitAssumed === true && benchOf(a1.sessions).exercises[0].sets[0].weight === 60);
  const again = plan(sheet, a1.sessions, { unit: 'kg' });
  ok('the same file as kg, without asking for a redo: nothing is changed, and it is NOT called already in history', again.summary.sessions === 0 && again.canApply === false && again.replace.length === 0
    && same(again.duplicates.map((d) => [d.id, d.why, d.canReplace, d.edited]), a1.sessions.map((s) => [s.id, 'differs', true, false]).reverse())
    && same(again.duplicates[0].missing, [{ exId: 'bb_bench', name: 'Barbell Bench Press', sets: 2 }]) && again.summary.differs === 2
    && !I.summaryLines(again).some((l) => /already in your history/.test(l))
    && I.summaryLines(again).some((l) => /2 workouts are in your history with different sets than this file has \(Nov 3, 2026; Nov 4, 2026\)\. Nothing is changed\. If this file is the right version, choose to replace what was imported earlier\./.test(l)), JSON.stringify([again.duplicates, I.summaryLines(again)]));
  const redo = plan(sheet, a1.sessions, { unit: 'kg', replaceImported: true });
  const a2 = apply(a1.sessions, redo);
  ok('asked to replace what was imported: the same two workouts, now in kg, same ids', redo.canApply === true && redo.summary.replaced === 2 && redo.sessions.length === 0 && a2.ok && a2.added === 0 && a2.replaced === 2 && a2.sessions.length === 2
    && same(a2.sessions.map((s) => s.id).sort(), a1.sessions.map((s) => s.id).sort()) && benchOf(a2.sessions).exercises[0].sets.every((x) => x.weight === 132.3) && same(a2.replacedSessions.map((s) => s.id).sort(), a1.sessions.map((s) => s.id).sort())
    && I.summaryLines(redo).some((l) => /2 workouts imported earlier will be replaced with this file's version\. A workout you logged or changed yourself is never replaced\./.test(l)), JSON.stringify([redo.summary, a2.reason]));
  ok('the replacement wins a sync merge against the old copy, whichever side it is on', C.mergeSessions(a2.sessions, a1.sessions).every((s) => s.exercises[0].sets[0].weight > 100) && C.mergeSessions(a1.sessions, a2.sessions).every((s) => s.exercises[0].sets[0].weight > 100));
  ok('the old list is not touched', benchOf(a1.sessions).exercises[0].sets[0].weight === 60 && benchOf(a1.sessions).mt === benchOf(a1.sessions).finishedAt);
  ok('after the redo the same file adds and replaces nothing', plan(sheet, a2.sessions, { unit: 'kg', replaceImported: true }).canApply === false && plan(sheet, a2.sessions, { unit: 'kg' }).duplicates.every((d) => d.why === 'imported'));
  ok('and a redo can itself be redone while nobody has touched it', apply(a2.sessions, plan(sheet, a2.sessions, { unit: 'lb', replaceImported: true })).replaced === 2);

  // never a workout Joe logged or changed himself
  const edited = a1.sessions.map((s) => (s.date === '2026-11-03' ? Object.assign({}, s, { mt: s.mt + 60000, exercises: [Object.assign({}, s.exercises[0], { sets: s.exercises[0].sets.slice(0, 1) })] }) : s));
  const r3 = plan(sheet, edited, { unit: 'kg', replaceImported: true });
  const a3 = apply(edited, r3);
  ok('a workout he changed after the import is never replaced, even when he asks for a redo', r3.replace.length === 1 && same(r3.duplicates.map((d) => [d.date, d.why, d.canReplace, d.edited]), [['2026-11-03', 'differs', false, true]])
    && a3.replaced === 1 && benchOf(a3.sessions) === benchOf(edited) && I.summaryLines(r3).some((l) => /1 workout is in your history with different sets than this file has \(Nov 3, 2026\)\. Nothing is changed: you logged or changed it yourself\./.test(l)), JSON.stringify(I.summaryLines(r3)));
  const logged = a1.sessions.map((s) => { const c = Object.assign({}, s); delete c.imported; return c; });
  const r4 = plan(sheet, logged, { unit: 'kg', replaceImported: true });
  ok('nor one he logged in the coach (no import tag), whatever its id', r4.replace.length === 0 && r4.canApply === false && r4.duplicates.every((d) => d.why === 'differs' && d.canReplace === false));
  const forged = { ok: true, unknown: [], sessions: [], replace: redo.replace };
  ok('applyImport checks again: a plan made before he edited cannot replace the edited workout', apply(edited, forged).replaced === 1 && benchOf(apply(edited, forged).sessions) === benchOf(edited)
    && apply(logged, forged).ok === false && apply(a1.sessions, { ok: true, unknown: [], sessions: [], replace: redo.replace.map((s) => Object.assign({}, s, { mt: 1 })) }).ok === false);

  // he deleted the wrong ones first
  const tombs = a1.sessions.map((s) => ({ id: s.id, deleted: true, mt: 1800000000000 }));
  const d1 = plan(sheet, tombs, { unit: 'kg' });
  ok('deleted, then imported again: still not brought back unasked, but it says how', d1.summary.sessions === 0 && d1.canApply === false && d1.duplicates.every((d) => d.why === 'deleted' && d.canRestore === true) && d1.summary.deleted === 2
    && !I.summaryLines(d1).some((l) => /already in your history/.test(l)) && I.summaryLines(d1).some((l) => /2 workouts you deleted earlier will not come back \(Nov 3, 2026; Nov 4, 2026\) unless you choose to bring deleted workouts back\./.test(l)), JSON.stringify(I.summaryLines(d1)));
  const d2 = plan(sheet, tombs, { unit: 'kg', restoreDeleted: true });
  const a5 = apply(tombs, d2);
  ok('asked to bring deleted workouts back: both come in, in kg', d2.canApply === true && d2.summary.sessions === 2 && d2.summary.restored === 2 && a5.added === 2 && a5.sessions.length === 2 && benchOf(a5.sessions).exercises[0].sets[0].weight === 132.3
    && I.summaryLines(d2).some((l) => /2 workouts you deleted come back from this file\./.test(l)), JSON.stringify([d2.summary, a5.reason]));
  ok('under ids of their own, so the old deletion can never take them out again in a sync', d2.sessions.every((s) => !tombs.some((t) => t.id === s.id) && /^imp_c_\d{8}_[a-z0-9]+_r[a-z0-9]+$/.test(s.id)) && same(d2.restored, d2.sessions.map((s) => s.id))
    && C.mergeSessions(a5.sessions, tombs).length === 2 && C.mergeSessions(tombs, a5.sessions).length === 2, JSON.stringify(d2.sessions.map((s) => s.id)));
  const both = tombs.concat(a5.sessions);
  ok('and the ids are stable: the same redo again adds nothing', same(plan(sheet, tombs, { unit: 'kg', restoreDeleted: true }).sessions.map((s) => s.id), d2.sessions.map((s) => s.id))
    && plan(sheet, both, { unit: 'kg', restoreDeleted: true }).canApply === false && plan(sheet, both, { unit: 'kg' }).duplicates.every((d) => d.why === 'imported'));
  const lbAgain = plan(sheet, both, { unit: 'lb', restoreDeleted: true, replaceImported: true });
  ok('a brought-back workout can be redone like any other import', lbAgain.replace.length === 2 && lbAgain.sessions.length === 0 && apply(both, lbAgain).replaced === 2);
  ok('control: without the switch a deleted workout with the same sets stays deleted (as before)', plan(sheet, a1.sessions.map((s) => ({ id: s.id, deleted: true, mt: 9 }))).summary.sessions === 0);
}

console.log('\n5c. sheets with dates only: a second file for a day already imported is not thrown away');
{
  const apply = (have, p) => I.applyImport(have, p, { coach: C }).sessions;
  const bench = 'date,exercise,weight,reps\n2026-11-01,Bench Press (Barbell),135,10\n2026-11-01,Bench Press (Barbell),135,9';
  const squat = 'date,exercise,weight,reps\n2026-11-01,Squat (Barbell),225,5\n2026-11-01,Squat (Barbell),225,5\n2026-11-01,Squat (Barbell),225,4';
  const h1 = apply([], plan(bench));
  const p2 = plan(squat, h1);
  ok('one sheet per lift: the squat sheet for the same day is added, not called a duplicate', p2.summary.sessions === 1 && p2.duplicates.length === 0 && p2.canApply === true && p2.sessions[0].id !== h1[0].id && p2.sessions[0].id.indexOf(h1[0].id + '_') === 0
    && same(p2.sessions[0].exercises.map((e) => [e.exId, e.sets.length]), [['back_squat', 3]]) && p2.summary.sameDay === 1 && !I.summaryLines(p2).some((l) => /already in your history/.test(l)), JSON.stringify([p2.summary, p2.duplicates]));
  const h2 = apply(h1, p2);
  ok('both are in history, and the first one is untouched', h2.length === 2 && h2.find((s) => s.id === h1[0].id) === h1[0] && C.volume(h2[0]).sets + C.volume(h2[1]).sets === 5);
  ok('either sheet again adds nothing, in any order', plan(squat, h2).summary.sessions === 0 && plan(bench, h2).summary.sessions === 0 && plan(squat, h2).duplicates.concat(plan(bench, h2).duplicates).every((d) => d.why === 'imported')
    && plan(bench, apply(apply([], plan(squat)), plan(bench, apply([], plan(squat))))).summary.sessions === 0);
  const grown = bench + '\n2026-11-01,Squat (Barbell),225,5\n2026-11-01,Pull Up,,30\n2026-11-02,Squat (Barbell),225,5';
  const p3 = plan(grown, h1);
  ok('a sheet that gained rows for a day already imported: only the new lifts come in for that day, plus the new day', p3.summary.sessions === 2 && p3.summary.topUps === 1
    && same(p3.sessions.map((s) => [s.date, s.exercises.map((e) => e.exId)]), [['2026-11-01', ['back_squat', 'pullup']], ['2026-11-02', ['back_squat']]])
    && p3.sessions[0].exercises[1].sets[0].reps === 30 && I.summaryLines(p3).some((l) => /1 workout adds only the sets that are not already logged on that day\./.test(l)), JSON.stringify([p3.summary, I.summaryLines(p3)]));
  const h3 = apply(h1, p3);
  ok('nothing is doubled, and the grown sheet again adds nothing', h3.length === 3 && h3.filter((s) => s.date === '2026-11-01').reduce((n, s) => n + C.volume(s).sets, 0) === 4 && plan(grown, h3).summary.sessions === 0);
  const moreSets = bench + '\n2026-11-01,Bench Press (Barbell),135,8';
  const p4 = plan(moreSets, h1);
  ok('the same lifts with a set more is not a duplicate either: it is reported as different, with what is missing', p4.summary.sessions === 0 && same(p4.duplicates, [{ id: h1[0].id, date: '2026-11-01', why: 'differs', canReplace: true, edited: false, missing: [{ exId: 'bb_bench', name: 'Barbell Bench Press', sets: 1 }] }])
    && !I.summaryLines(p4).some((l) => /already in your history/.test(l)), JSON.stringify(p4.duplicates));
  const p5 = plan(moreSets, h1, { replaceImported: true });
  ok('and a redo brings the third set in without doubling the first two', p5.replace.length === 1 && C.volume(I.applyImport(h1, p5, { coach: C }).sessions[0]).sets === 3 && I.applyImport(h1, p5, { coach: C }).sessions.length === 1);
  const kg = plan(bench, h2, { unit: 'kg', replaceImported: true });
  ok('a wrong-unit redo of one lift\'s sheet replaces that lift\'s workout only, never the other sheet\'s', kg.replace.length === 1 && kg.replace[0].id === h1[0].id && kg.sessions.length === 0
    && same(I.applyImport(h2, kg, { coach: C }).sessions.map((s) => [s.exercises[0].exId, s.exercises[0].sets[0].weight]).sort(), [['back_squat', 225], ['bb_bench', 297.6]]), JSON.stringify(kg.replace.map((s) => s.id)));
  const kgSquat = plan(squat, h2, { unit: 'kg', replaceImported: true });
  ok('and the other way round', kgSquat.replace.length === 1 && kgSquat.replace[0].id === p2.sessions[0].id && kgSquat.replace[0].exercises[0].exId === 'back_squat');
  // 2026-11-29 review: a date-only day whose lifts differ from the earlier copy fell through to the top-up and added a second workout.
  const dayOf = (list, dk) => list.filter((s) => s.date === dk && !s.deleted);
  const liftVol = (list, dk, id) => dayOf(list, dk).reduce((n, s) => n + s.exercises.filter((e) => e.exId === id).reduce((m, e) => m + e.sets.filter((st) => !st.warm).length, 0), 0);
  const mystery = 'date,exercise,weight,reps\n2026-11-01,Mystery Lift,60,10\n2026-11-01,Squat (Barbell),225,5';
  const m1 = apply([], plan(mystery, [], { names: { 'Mystery Lift': 'bb_bench' } }));
  const remapNo = plan(mystery, m1, { names: { 'Mystery Lift': 'ohp' } });
  ok('a lift mapped to the wrong lift, mapped again: reported as different, nothing added', remapNo.sessions.length === 0 && remapNo.replace.length === 0 && remapNo.canApply === false
    && remapNo.duplicates.length === 1 && remapNo.duplicates[0].why === 'differs' && remapNo.duplicates[0].canReplace === true, JSON.stringify([remapNo.summary, remapNo.duplicates]));
  const remap = plan(mystery, m1, { names: { 'Mystery Lift': 'ohp' }, replaceImported: true });
  const m2 = I.applyImport(m1, remap, { coach: C }).sessions;
  ok('and the redo leaves exactly one workout for the day, with the lift corrected', dayOf(m2, '2026-11-01').length === 1 && liftVol(m2, '2026-11-01', 'bb_bench') === 0
    && liftVol(m2, '2026-11-01', 'ohp') === 1 && liftVol(m2, '2026-11-01', 'back_squat') === 1 && m2[0].id === m1[0].id, JSON.stringify(dayOf(m2, '2026-11-01').map((s) => [s.id, s.exercises.map((e) => e.exId)])));
  const combo = 'date,exercise,weight,reps\n2026-11-01,Bench Press (Barbell),135,10\n2026-11-01,Bench Press (Barbell),135,9\n2026-11-01,Squat (Barbell),225,5\n2026-11-01,Squat (Barbell),225,5\n2026-11-01,Squat (Barbell),225,4';
  const kgNo = plan(combo, h2, { unit: 'kg' });
  ok('the combined sheet in kg after the two lb parts adds nothing without the switch', kgNo.sessions.length === 0 && kgNo.replace.length === 0 && kgNo.canApply === false && kgNo.duplicates[0].why === 'differs'
    && !I.summaryLines(kgNo).some((l) => /only the sets that are not already logged/.test(l)), JSON.stringify([kgNo.summary, kgNo.duplicates]));
  const kgYes = plan(combo, h2, { unit: 'kg', replaceImported: true });
  const h4 = I.applyImport(h2, kgYes, { coach: C }).sessions;
  ok('and with it each part takes the kg weights, so no lift is ever doubled', kgYes.sessions.length === 0 && kgYes.replace.length === 2 && dayOf(h4, '2026-11-01').length === 2
    && liftVol(h4, '2026-11-01', 'bb_bench') === 2 && liftVol(h4, '2026-11-01', 'back_squat') === 3
    && dayOf(h4, '2026-11-01').every((s) => s.exercises.every((e) => e.sets.every((st) => st.weight === 297.6 || st.weight === 496.0 || st.weight === 496))), JSON.stringify(dayOf(h4, '2026-11-01').map((s) => s.exercises.map((e) => [e.exId, e.sets.map((st) => st.weight)]))));
  ok('control: the same combined sheet in lb is already in history', plan(combo, h2).summary.sessions === 0 && plan(combo, h2).duplicates.every((d) => d.why === 'imported'));
  ok('control: a touched part is never replaced (logged on, edited)', (() => { const t = h2.map((s) => (s.id === p2.sessions[0].id ? Object.assign({}, s, { mt: s.mt + 5 }) : s)); const q = plan(combo, t, { unit: 'kg', replaceImported: true }); return q.replace.length === 0 && q.sessions.length === 0 && q.duplicates[0].why === 'differs' && q.duplicates[0].canReplace === false; })());
  const native = [{ id: 'wnat9', date: '2026-11-01', split: 'push', startedAt: 1, finishedAt: 2, mt: 2, exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, sets: [{ weight: 135, reps: 10, done: true }, { weight: 135, reps: 9, done: true }] }] }];
  ok('control: the same sets he logged himself that day are still a duplicate', plan(bench, native).summary.sessions === 0 && plan(bench, native).duplicates[0].why === 'logged');
  ok('control: a timed workout whose id is already there is never split into a second workout', (() => { const t = 'date,exercise,weight,reps\n2026-11-01 18:00,Bench Press (Barbell),135,10'; const h = apply([], plan(t)); const q = plan(t + '\n2026-11-01 18:00,Squat (Barbell),225,5', h); return q.summary.sessions === 0 && q.duplicates[0].why === 'differs' && same(q.duplicates[0].missing, [{ exId: 'back_squat', name: 'Back Squat', sets: 1 }]); })());
  // 2026-11-29 second review: two lifts on one day often have the same working sets (3x12 at one weight). A second one-lift sheet with
  // the same sets as the first is a top-up, not "the first lift under a corrected name", and a redo never drops the first lift.
  const benchEq = 'date,exercise,weight,reps\n2026-11-01,Bench Press (Barbell),135,10\n2026-11-01,Bench Press (Barbell),135,10';
  const squatEq = 'date,exercise,weight,reps\n2026-11-01,Squat (Barbell),135,10\n2026-11-01,Squat (Barbell),135,10';
  const e1 = apply([], plan(benchEq));
  const eq = plan(squatEq, e1);
  ok('one sheet per lift with identical sets: the second lift is added beside the first', eq.summary.sessions === 1 && eq.replace.length === 0 && eq.duplicates.length === 0 && eq.canApply === true
    && same(eq.sessions[0].exercises.map((e) => e.exId), ['back_squat']) && apply(e1, eq).length === 2, JSON.stringify([eq.summary, eq.duplicates]));
  const eqRedo = plan(squatEq, e1, { replaceImported: true });
  const e2 = I.applyImport(e1, eqRedo, { coach: C }).sessions;
  ok('and asking for a redo never removes the bench the squat sheet says nothing about', eqRedo.replace.length === 0 && liftVol(e2, '2026-11-01', 'bb_bench') === 2 && liftVol(e2, '2026-11-01', 'back_squat') === 2,
    JSON.stringify(dayOf(e2, '2026-11-01').map((s) => [s.id, s.exercises.map((e) => e.exId)])));
  ok('control: a lift Joe mapped to another lift by hand, same sets, is still read as the same lift corrected', (() => {
    const t = 'date,exercise,weight,reps\n2026-11-01,Mystery Lift,135,10\n2026-11-01,Mystery Lift,135,10';
    const h = apply([], plan(t, [], { names: { 'Mystery Lift': 'bb_bench' } }));
    const q = plan(t, h, { names: { 'Mystery Lift': 'ohp' }, replaceImported: true });
    const after = I.applyImport(h, q, { coach: C }).sessions;
    return q.replace.length === 1 && q.sessions.length === 0 && dayOf(after, '2026-11-01').length === 1 && liftVol(after, '2026-11-01', 'ohp') === 2 && liftVol(after, '2026-11-01', 'bb_bench') === 0;
  })());
}

console.log('\n6. names that need a decision block the import until he decides');
{
  const file = [STRONG_HEAD, '2026-10-07 07:30:00,"Pull",45m,"Pull Up",1,,8,0,0,,,', '2026-10-07 07:30:00,"Pull",45m,"Bicep Curl (Dumbbell)",1,30,10,0,0,,,',
    '2026-10-07 07:30:00,"Pull",45m,"Bicep Curl (Dumbbell)",2,30,9,0,0,,,', '2026-10-07 07:30:00,"Pull",45m,"Bench Press",1,135,5,0,0,,,', '2026-10-08 07:30:00,"Run",30m,"Sled Push",1,90,10,0,0,,,'].join('\n');
  const p = plan(file);
  ok('two unknown names are listed, with their rows', same(p.unknown.map((n) => [n.name, n.rows]), [['Bicep Curl (Dumbbell)', 2], ['Sled Push', 1]]) && p.summary.unknownNames === 2);
  ok('nothing can be applied until he decides', p.canApply === false && I.applyImport([], p, { coach: C }).ok === false && /need your decision/.test(I.applyImport([], p, { coach: C }).reason));
  ok('their rows are counted as waiting, not silently lost', skipOf(p, 'unknown').rows === 3 && I.summaryLines(p).some((l) => /2 exercise names need your decision before anything is imported: Bicep Curl \(Dumbbell\), Sled Push\./.test(l)));
  ok('the best-guess match is called out to check', p.names.find((n) => n.name === 'Bench Press').confirm === true && I.summaryLines(p).some((l) => /1 name was matched by best guess, please check: Bench Press → Barbell Bench Press/.test(l)));
  const names = { 'Bicep Curl (Dumbbell)': { custom: { pattern: 'biceps', equip: 'dumbbell' } }, 'Sled Push': false, 'Bench Press': 'db_bench' };
  const q = plan(file, [], { names });
  ok('decided: his own lift is created the way the coach would create it', q.unknown.length === 0 && q.canApply && same(q.customLifts, C.normCustom([{ name: 'Bicep Curl (Dumbbell)', pattern: 'biceps', equip: 'dumbbell' }])) && q.customLifts[0].id === 'my_bicep_curl_dumbbell', JSON.stringify(q.customLifts));
  ok('the workout uses it, and his own pick wins over the guess', same(q.sessions[0].exercises.map((e) => e.exId), ['pullup', 'my_bicep_curl_dumbbell', 'db_bench']) && q.sessions[0].exercises[1].name === 'Bicep Curl (Dumbbell)');
  ok('a lift he leaves out is skipped and said so; a workout left with nothing is not added', skipOf(q, 'left-out').rows === 1 && q.summary.sessions === 1 && I.summaryLines(q).some((l) => /lifts you chose to leave out/.test(l)) && I.summaryLines(q).some((l) => /1 lift will be added to your own lifts: Bicep Curl \(Dumbbell\)/.test(l)));
  const how = (n) => q.names.find((x) => x.name === n).how;
  ok('each name says how it was settled', how('Pull Up') === 'alias' && how('Bicep Curl (Dumbbell)') === 'custom' && how('Sled Push') === 'skip' && how('Bench Press') === 'chosen');
  const badPick = plan(file, [], { names: { 'Bicep Curl (Dumbbell)': 'not_a_lift', 'Sled Push': { custom: { pattern: 'nope', equip: 'dumbbell' } } } });
  ok('a pick that is not a real lift, or a custom lift with a bad pattern, stays undecided', badPick.unknown.length === 2 && badPick.canApply === false && badPick.customLifts.length === 0);
  const have = [{ id: 'my_bicep_curl_dumbbell', name: 'Bicep Curl (Dumbbell)', pattern: 'biceps', equip: 'dumbbell' }];
  const again = plan(file, [], { names: { 'Sled Push': false }, custom: have });
  ok('a lift he already made is matched by name and not created twice', again.customLifts.length === 0 && again.names[1].exId === 'my_bicep_curl_dumbbell' && again.names[1].how === 'exact');
  const dup = plan(file, [], { names: { 'Bicep Curl (Dumbbell)': { custom: { pattern: 'biceps', equip: 'dumbbell' } }, 'Sled Push': false, 'Bench Press': true }, custom: have });
  ok('asking to create a lift he already has uses the one he has', dup.customLifts.length === 0 && dup.names[1].exId === 'my_bicep_curl_dumbbell' && dup.canApply === true);
  ok('a custom lift never takes a built-in id', plan(file, [], { names: { 'Bicep Curl (Dumbbell)': { custom: { name: 'Barbell Curl 2', pattern: 'biceps', equip: 'dumbbell' } }, 'Sled Push': false } }).customLifts[0].id.indexOf('my_') === 0);
}

console.log('\n7. a Hevy export in kg');
{
  const H = '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"';
  const row = (ex, i, type, kg, reps, rpe, note) => ['"Leg Day"', '"12 Oct 2026, 18:30"', '"12 Oct 2026, 19:40"', '"Tough one"', '"' + ex + '"', '', '"' + (note || '') + '"', i, '"' + type + '"', kg, reps, '', '', rpe == null ? '' : rpe].join(',');
  const file = [H, row('Squat (Barbell)', 0, 'warmup', 60, 5), row('Squat (Barbell)', 1, 'normal', 100, 5, 8, 'knees ok'), row('Squat (Barbell)', 2, 'dropset', 80, 10, null, 'knees ok'), row('Squat (Barbell)', 3, 'failure', 80, 12, 10),
    row('Leg Extension (Machine)', 0, 'normal', 45.5, 15, 7.4), '"Leg Day","12 Oct 2026, 18:30","12 Oct 2026, 19:40","Tough one","Treadmill",,"",0,"normal",,,2.5,600,'].join('\r\n');
  const p = plan(file);
  const s = p.sessions[0];
  ok('read as Hevy, kg, one Legs workout of 70 minutes', p.format === 'hevy' && p.unit === 'kg' && p.unitAssumed === false && s.split === 'legs' && s.finishedAt - s.startedAt === 70 * 60000 && /^imp_h_20261012_/.test(s.id), JSON.stringify([p.format, p.unit, s && s.split]));
  ok('kg become lb to 0.1 (100 kg = 220.5, 60 = 132.3, 45.5 = 100.3)', same(s.exercises[0].sets.map((x) => x.weight), [132.3, 220.5, 176.4, 176.4]) && s.exercises[1].sets[0].weight === 100.3, JSON.stringify(s.exercises[0].sets.map((x) => x.weight)));
  ok('warm-up, drop set and to-failure keep their tags', same(s.exercises[0].sets.map((x) => [x.warm || false, x.kind || '']), [[true, ''], [false, ''], [false, 'drop'], [false, 'fail']]));
  ok('RPE is kept on the half point (7.4 -> 7.5)', same(s.exercises[0].sets.map((x) => x.rpe), ['', 8, '', 10]) && s.exercises[1].sets[0].rpe === 7.5);
  ok('the description is the workout note, the exercise note goes to the lift', s.notes === 'Tough one' && same(p.exerciseNotes, { back_squat: { '2026-10-12': 'knees ok' } }));
  ok('the treadmill row has no reps: skipped, and no unknown name is raised for it', skipOf(p, 'no-reps').rows === 1 && p.unknown.length === 0);
  ok('it says the weights were converted', I.summaryLines(p).some((l) => /converted from kg to lb/.test(l)));
  const lbs = plan(file.replace('weight_kg', 'weight_lbs'));
  ok('control: the same file in lb is not converted', lbs.unit === 'lb' && lbs.sessions[0].exercises[0].sets[1].weight === 100);
  ok('the coach counts 4 hard sets (the warm-up is not one) and a best of 220.5 x 5', C.volume(s).sets === 4 && C.bestE1rm('back_squat', [s]) === C.e1rm(220.5, 5));
}

console.log('\n8. any spreadsheet, with the column picker');
{
  const odd = ['When did I train;What;How heavy;How many;Felt;Remark', '15/10/2026;Bench Press (Barbell);82,5;8;7;paused', '15/10/2026;Bench Press (Barbell);82,5;7;8;', '16/10/2026;Squat (Barbell);100 lb;5;;',
    '16/10/2026;Squat (Barbell);1.250,5;5;;', ';Squat (Barbell);100;5;;', '16/10/2026;;100;5;;', '16/10/2026;Squat (Barbell);heavy;5;;', '16/10/2026;Squat (Barbell);100;8-10;;', '16/10/2026;Squat (Barbell);-20;5;;',
    '16/10/2026;Squat (Barbell);100;1001;;', '16/10/2026;Squat (Barbell);100;2.5;;', '16/10/2026;Pull Up;;100;;', '1/12/2026;Squat (Barbell);100;5;;'].join('\n');
  const blind = plan(odd, [], { unit: 'kg' });
  ok('headers it cannot place: it asks for the columns and shows what it saw', blind.ok === false && /Pick the columns/.test(blind.error) && same(blind.headers, ['When did I train', 'What', 'How heavy', 'How many', 'Felt', 'Remark']) && blind.sample.length === 5 && blind.columns.reps === -1 && blind.canApply === false);
  ok('and nothing can be applied from it, for that reason', I.applyImport([], blind, { coach: C }).ok === false && /Pick the columns/.test(I.applyImport([], blind, { coach: C }).reason));
  const columns = { date: 'When did I train', exercise: 'What', weight: 'How heavy', reps: 3, rpe: 'felt', notes: 'Remark' };
  const p = plan(odd, [], { unit: 'kg', columns });
  ok('with the picker\'s answer (header, loose spelling or column number) it reads', p.ok && p.format === 'generic' && same([p.columns.date, p.columns.exercise, p.columns.weight, p.columns.reps, p.columns.rpe, p.columns.notes], [0, 1, 2, 3, 4, 5]), JSON.stringify(p.columns));
  ok('15/10 settles day-first; one workout per day', p.dateOrder === 'dmy' && p.dateOrderAssumed === false && same(p.sessions.map((s) => s.date), ['2026-10-15', '2026-10-16']), JSON.stringify(p.sessions.map((s) => s.date)));
  ok('a decimal comma is read (82,5 kg = 181.9 lb); a weight that names its own unit keeps it (100 lb)', same(p.sessions[0].exercises[0].sets.map((s) => s.weight), [181.9, 181.9]) && p.sessions[1].exercises[0].sets[0].weight === 100 && p.unit === 'mixed');
  ok('no clock time: no made-up length, filed at noon of its day', p.sessions[0].startedAt === 0 && new Date(p.sessions[0].finishedAt).getHours() === 12 && C.historyList(p.sessions)[0].minutes === null);
  ok('date-only ids are stable and readable', /^imp_c_20261015_[a-z0-9]+$/.test(p.sessions[0].id) && plan(odd, [], { unit: 'kg', columns }).sessions[0].id === p.sessions[0].id);
  const T = [['no-date', 1, [6]], ['no-name', 1, [7]], ['bad-number', 5, [5, 8, 9, 11, 12]], ['assisted', 1, [10]], ['future', 1, [14]]];
  const off = T.filter(([code, rows, lines]) => skipOf(p, code).rows !== rows || !same(skipOf(p, code).lines, lines));
  ok('each bad row is skipped for its own reason: no date, no name, not a number (heavy, 8-10, 1.250,5, 1001 reps, 2.5 reps), negative weight, future', off.length === 0, JSON.stringify(p.skipped));
  ok('100 pull-ups in a set is kept; 1001 reps is a typo', p.sessions[1].exercises.find((e) => e.exId === 'pullup').sets[0].reps === 100);
  ok('every reason has plain words', p.skipped.every((s) => s.reason && s.reason === I.REASONS[s.code]) && Object.keys(I.REASONS).length === 11);
  ok('the set note is offered for the lift', same(p.exerciseNotes, { bb_bench: { '2026-10-15': 'paused' } }));
  const amb = plan('date,exercise,weight,reps\n3/4/2026,Squat,100,5\n5/6/2026,Squat,100,5', []);
  ok('3/4 and 5/6 could be either: read month-first and it says so', amb.dateOrderAssumed === true && same(amb.sessions.map((s) => s.date), ['2026-03-04', '2026-05-06']) && I.summaryLines(amb).some((l) => /read as month\/day\/year/.test(l)));
  ok('told day-first, it reads day-first and stops saying it guessed', plan('date,exercise,weight,reps\n3/4/2026,Squat,100,5', [], { dateOrder: 'dmy' }).sessions[0].date === '2026-04-03' && plan('date,exercise,weight,reps\n3/4/2026,Squat,100,5', [], { dateOrder: 'dmy' }).dateOrderAssumed === false);
  const U = [['date,exercise,weight (kg),reps\n2026-10-01,Squat,100,5', {}, 220.5, false], ['date,exercise,weight,reps\n2026-10-01,Squat,100,5', {}, 100, true], ['date,exercise,weight,reps\n2026-10-01,Squat,100,5', { unit: 'kg' }, 220.5, false],
    ['date,exercise,weight,unit,reps\n2026-10-01,Squat,100,kg,5', {}, 220.5, false], ['date,exercise,lbs,reps\n2026-10-01,Squat,100,5', { unit: 'kg' }, 100, false], ['date,exercise,weight,reps\n2026-10-01,Squat,100kg,5', {}, 220.5, false]];
  const ubad = U.filter(([f, o, w, assumed]) => { const r = plan(f, [], o); return r.sessions[0].exercises[0].sets[0].weight !== w || r.unitAssumed !== assumed; });
  ok('the unit comes from the weight itself, a unit column, the header, then his answer; only then is lb assumed (and said)', ubad.length === 0, JSON.stringify(ubad.map(([f, o]) => [f.split('\n')[0], o])));
  const two = plan('date,workout,exercise,weight,reps\n2026-10-01,AM,Squat,100,5\n2026-10-01,PM,Bench Press (Barbell),100,5\n2026-10-01,AM,Squat,100,4', []);
  ok('two named workouts on one day stay two, rows regrouped by name', two.sessions.length === 2 && two.sessions[0].exercises[0].sets.length === 2 && two.sessions[0].id !== two.sessions[1].id && two.sessions[0].finishedAt !== two.sessions[1].finishedAt);
  const merged = plan('date,exercise,weight,reps\n2026-10-01,Squat,100,5\n2026-10-01,Bench Press (Barbell),100,5\n2026-10-01,Squat (Barbell),100,4\n2026-10-01,Back Squat,100,3', []);
  ok('one lift under three spellings in a workout is ONE lift with three sets (a session never lists a lift twice)', merged.sessions[0].exercises.length === 2 && same(merged.sessions[0].exercises[0].sets.map((s) => s.reps), [5, 4, 3]));
  const day = (title, rotation) => plan('date,workout,exercise,weight,reps\n2026-10-01,' + title + ',Squat,100,5', [], { rotation }).sessions[0].split;
  ok('which day a squat-only workout is: its own name first, then the rotation in use, then the first that fits', day('Lower body') === 'lower' && day('Full Body') === 'full' && day('', 'ul') === 'lower' && day('', 'full') === 'full' && day('', 'ppl') === 'legs' && day('') === 'legs',
    JSON.stringify([day('Lower body'), day('Full Body'), day('', 'ul'), day('', 'full'), day('', 'ppl'), day('')]));
  ok('but the lifts decide before the name does', plan('date,workout,exercise,weight,reps\n2026-10-01,Legs,Bench Press (Barbell),100,5\n2026-10-01,Legs,Lat Pulldown (Cable),100,5', []).sessions[0].split === 'upper');
  const rows3 = plan('date,exercise,weight,reps\n2026-10-01,Pull Up,,8\n2026-10-01,Bent Over Row (Barbell),135,8\n2026-10-01,Seated Row (Cable),100,10\n2026-10-01,T Bar Row,90,10', []).sessions[0];
  ok('each lift gets its own slot; one more than the day has slots for goes after them with a plain 8-12', rows3.split === 'pull' && same(rows3.exercises.map((e) => [e.exId, e.slot, e.repRange]), [['pullup', 0, [6, 10]], ['bb_row', 1, [8, 12]], ['cable_row', 2, [10, 15]], ['tbar', 6, [8, 12]]]), JSON.stringify(rows3.exercises.map((e) => [e.exId, e.slot, e.repRange])));
  const fx = plan('date,exercise,weight,reps,rpe\n2026-10-01,Squat,100,5,11\n2026-10-01,Squat,100,5,0\n2026-10-01,Squat,100,5,9.5\n2026-10-01,Squat,2500,1,\n2026-10-01,Squat,2501,1,', []);
  ok('an RPE outside 1-10 is left blank; a weight over 2,500 lb is a typo', same(fx.sessions[0].exercises[0].sets.map((x) => [x.weight, x.rpe]), [[100, ''], [100, ''], [100, 9.5], [2500, '']]) && skipOf(fx, 'bad-number').rows === 1);
  const sneaky = plan('date,exercise,weight,reps,done,session_id,split\n2026-10-01,Squat,100,5,no,wabc123,upper', [{ id: 'wabc123', date: '2026-09-01', finishedAt: 5, exercises: [] }]);
  const forced = plan('date,exercise,weight,reps,done,session_id,split\n2026-10-01,Squat,100,5,no,wabc123,upper', [], { columns: { done: 'done', id: 'session_id', split: 'split' } });
  ok('not even when the picker points at those columns', forced.summary.sessions === 1 && /^imp_c_/.test(forced.sessions[0].id) && forced.sessions[0].split === 'legs');
  const gc = (fmt) => { const c = I.guessColumns(['date', 'exercise', 'reps', 'done', 'session_id', 'split'], fmt); return [c.done, c.id, c.split]; };
  ok('and the picker is not offered them for a plain spreadsheet', same(gc('generic'), [-1, -1, -1]) && same(gc('nbd'), [3, 4, 5]));
  ok('a spreadsheet cannot claim an id, a day or "not done": only this app\'s own file is trusted for those', sneaky.format === 'generic' && sneaky.summary.sessions === 1 && /^imp_c_/.test(sneaky.sessions[0].id) && sneaky.sessions[0].split === 'legs' && sneaky.duplicates.length === 0);
  const T2 = [['', /empty/], ['   \n ', /empty/], ['date,exercise,reps', /No rows/], ['x'.repeat(I.LIMITS.chars + 1), /too big/]];
  ok('an empty, header-only or oversized file is refused with a reason', T2.every(([f, re]) => { const r = plan(f); return r.ok === false && re.test(r.error) && r.canApply === false && same(I.summaryLines(r), [r.error]); }));
  ok('with no coach it refuses instead of throwing', I.planImport(odd, [], {}).ok === false && I.applyImport([], p, {}).ok === false && I.applyImport(null, null, { coach: C }).ok === false);
}

console.log('\n8b. a hand-made sheet with a Sets column (3 sets of 10 on one row)');
{
  const sheet = 'Date,Exercise,Sets,Reps,Weight\n2026-11-01,Bench Press (Barbell),3,10,135\n2026-11-01,Squat (Barbell),5,5,225\n2026-11-01,Pull Up,1,30,';
  const p = plan(sheet);
  ok('the Sets column is found as a count, not as the set order', p.ok && p.columns.setCount === 2 && p.columns.set === -1 && p.setsColumn === 'count', JSON.stringify(p.columns));
  ok('3 x 10 is three sets of 10, 5 x 5 is five, 1 x 30 is one high-rep set', same(p.sessions[0].exercises.map((e) => [e.exId, e.sets.map((x) => x.weight + 'x' + x.reps)]),
    [['bb_bench', ['135x10', '135x10', '135x10']], ['back_squat', ['225x5', '225x5', '225x5', '225x5', '225x5']], ['pullup', ['x30']]]), JSON.stringify(p.sessions[0].exercises.map((e) => e.sets)));
  ok('the summary counts sets, not rows, and says how the column was read', p.summary.sets === 9 && p.summary.rows === 3 && p.summary.fromCounts === 6 && C.volume(p.sessions[0]).sets === 9
    && /1 workout to add, 9 sets/.test(I.summaryLines(p)[0]) && I.summaryLines(p).some((l) => /Sets column is read as how many sets each row stands for/.test(l)), JSON.stringify(I.summaryLines(p)));
  ok('the sets are separate objects (editing one later cannot change its twins)', p.sessions[0].exercises[0].sets[0] !== p.sessions[0].exercises[0].sets[1]);
  ok('a name still counts its file rows, not its sets', same(p.names.map((n) => n.rows), [1, 1, 1]));
  const bad = plan('Date,Exercise,Sets,Reps,Weight\n2026-11-01,Squat (Barbell),0,5,225\n2026-11-01,Squat (Barbell),31,5,225\n2026-11-01,Squat (Barbell),2.5,5,225\n2026-11-01,Squat (Barbell),lots,5,225\n2026-11-01,Squat (Barbell),,5,225\n2026-11-01,Squat (Barbell),30,5,225');
  ok('a count that is not a whole number from 1 to 30 skips the row with a reason; a blank count is one set', skipOf(bad, 'bad-number').rows === 4 && same(skipOf(bad, 'bad-number').lines, [2, 3, 4, 5]) && bad.sessions[0].exercises[0].sets.length === 31 && I.LIMITS.setCount === 30, JSON.stringify(bad.skipped));
  const waiting = plan('Date,Exercise,Sets,Reps,Weight\n2026-11-01,Sled Push,4,10,90\n2026-11-01,Squat (Barbell),2,5,225');
  ok('a row that waits for a decision is counted once, whatever its count', skipOf(waiting, 'unknown').rows === 1 && waiting.unknown[0].rows === 1 && waiting.summary.sets === 2);
  const numbered = plan('Date,Exercise,Sets,Reps,Weight\n2026-11-01,Bench Press (Barbell),1,10,135\n2026-11-01,Bench Press (Barbell),2,9,135\n2026-11-01,Bench Press (Barbell),3,8,135\n2026-11-01,Squat (Barbell),1,5,225');
  ok('a Sets column that counts 1, 2, 3 down the rows is the set number: 4 rows are 4 sets, not 7', numbered.setsColumn === 'order' && numbered.columns.set === 2 && numbered.columns.setCount === -1 && numbered.summary.sets === 4 && numbered.summary.fromCounts === 0
    && same(numbered.sessions[0].exercises[0].sets.map((x) => x.reps), [10, 9, 8]) && I.summaryLines(numbered).some((l) => /read as the set number/.test(l)), JSON.stringify([numbered.setsColumn, numbered.summary.sets]));
  const both = plan('Date,Exercise,Set,Sets,Reps,Weight\n2026-11-01,Bench Press (Barbell),1,2,10,135\n2026-11-01,Bench Press (Barbell),2,2,8,135');
  ok('with a set-number column as well, the Sets column stays a count', both.setsColumn === 'count' && both.columns.set === 2 && both.columns.setCount === 3 && both.summary.sets === 4);
  ok('the picker can switch it off or point it somewhere else', plan(sheet, [], { columns: { setCount: null } }).summary.sets === 3 && plan(sheet, [], { columns: { setCount: null } }).setsColumn === null
    && plan('Date,Exercise,How many,Reps,Weight\n2026-11-01,Squat (Barbell),4,5,225', [], { columns: { setCount: 'How many' } }).summary.sets === 4);
  ok('Strong and Hevy files have no such column and are untouched', plan(STRONG).setsColumn === null && plan(STRONG).columns.setCount === -1 && plan(STRONG).summary.fromCounts === 0);
  ok('importing the same sheet twice still adds nothing', plan(sheet, I.applyImport([], p, { coach: C }).sessions).summary.sessions === 0);
}

console.log('\n9. this app\'s own workouts file comes back as the same workouts');
{
  const mk = (id, date, split, exs) => ({ id, date, split, startedAt: 1.7e12, finishedAt: 1.7e12 + 3600000, mt: 1.7e12 + 3600000, exercises: exs.map(([exId, sets], i) => ({ exId, name: C.BY_ID[exId].name, slot: i, repRange: [8, 12],
    sets: sets.map(([weight, reps, rpe, warm]) => Object.assign({ reps, weight, rpe: rpe == null ? '' : rpe, done: true }, warm ? { warm: true } : {})) })) });
  const mine = [mk('wabc123', '2026-11-20', 'upper', [['bb_bench', [[95, 8, null, true], [185, 5, 8], [185, 5, 8.5]]], ['bb_row', [[135, 8, 7]]], ['pullup', [['', 9, 9]]]]),
    mk('wdef456', '2026-11-22', 'lower', [['back_squat', [[225, 5, 8], [225, 5, 9]]], ['calf_standing', [[150, 20, null]]]])];
  const csv = X.buildFiles({ [X.KEYS.sessions]: JSON.stringify(mine) }, new Date(2026, 10, 29)).find((f) => f.id === 'sessions').text;
  const p = plan(csv);
  ok('read as the Daily Success file', p.format === 'nbd' && p.ok && p.unknown.length === 0 && p.names.every((n) => n.how === 'exact'), JSON.stringify([p.format, p.error]));
  ok('the same ids and days, and the day each was (not a guess)', same(p.sessions.map((s) => [s.id, s.date, s.split]), [['wabc123', '2026-11-20', 'upper'], ['wdef456', '2026-11-22', 'lower']]));
  ok('every set comes back: weight, reps, RPE, warm-up, blank bodyweight', same(p.sessions.map((s) => s.exercises.map((e) => [e.exId, e.sets])), mine.map((s) => s.exercises.map((e) => [e.exId, e.sets]))), JSON.stringify(p.sessions[0].exercises[0].sets));
  const back = plan(csv, mine);
  ok('restoring it over the same history adds nothing', back.summary.sessions === 0 && back.summary.duplicates === 2 && back.duplicates.every((d) => d.why === 'imported'));
  ok('restoring it onto an empty phone brings both back', I.applyImport([], p, { coach: C }).added === 2);
  const notDone = csv.replace(/,yes,,wdef456/, ',no,,wdef456');
  ok('a set that was not ticked is not imported as done', notDone !== csv && skipOf(plan(notDone), 'not-done').rows === 1);
  const trap = 'date,split,exercise,set,reps,weight,rpe,done,warmup,session_id\n2026-11-20,nope,Barbell Bench Press,1,5,185,8,yes,,../../x\n2026-11-20,nope,Barbell Row,1,8,135,,yes,,' + 'a'.repeat(80);
  const t = plan(trap);
  ok('an id or day that is not a clean one is not trusted: a safe id is made, the day is worked out', t.sessions.length === 1 && /^imp_n_20261120_[a-z0-9]+$/.test(t.sessions[0].id) && t.sessions[0].split === 'upper', JSON.stringify(t.sessions.map((s) => [s.id, s.split])));
}

console.log('\n10. loaded the way a page loads it');
{
  const vm = require('vm'), fs = require('fs');
  const win = {};
  const ctx = vm.createContext({ window: win });
  ['workout-coach-logic.js', 'workout-import-logic.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f }));
  const W = win.NBDWorkoutImport;
  ok('it attaches window.NBDWorkoutImport and finds the coach on window by itself', !!W && !!win.NBDCoach && W.matchName('Squat (Barbell)').exId === 'back_squat');
  ok('and plans the Strong file the same way', same(W.planImport(STRONG, [], { today: TODAY }).sessions, plan(STRONG).sessions) && same(Object.keys(W), Object.keys(I)));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
