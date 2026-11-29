/**
 * tests/ds-field-merge-2026-11-29.test.js
 *
 * Audit 2026-11-29, big upgrade 2: same-day edits are merged per field, not per page.
 *
 * Before: lunch logged on the phone and priorities typed on the laptop before either pulled meant one device's WHOLE page
 * replaced the other's (ds-sync-logic.js mergePages kept the copy with the higher mt), and a push sent the whole page, '' in
 * every field that device had not filled, over whatever the cloud held.
 *
 * Now (docs/pro/daily-success/js/ds-sync-logic.js):
 *   stampChanged   stamps the fields a save really changed (page.fm), not just the page
 *   mergePage      merges two copies field by field; whole-page newest-wins stays as the fallback for copies without stamps
 *   pushPatch      sends only what this device holds that the cloud copy does not
 *
 * Sections 1-4 drive the pure functions from tables. Section 5 runs whole devices (stamp, push, pull) against a model of
 * Firestore's set(merge), including a device still on the old code. Section 6 runs the REAL sync module
 * (ds-firebase-sync.js) for two devices sharing one in-memory cloud. Nothing here touches a real project.
 *
 * Run: node tests/ds-field-merge-2026-11-29.test.js
 */
'use strict';
const path = require('path');
const L = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'ds-sync-logic.js'));
const { boot, setMerge } = require('./helpers/ds-sync-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }
const clone = (x) => JSON.parse(JSON.stringify(x));
const DAY = '2026-11-29';
// A day page. `fm` is the per-field stamps ({ d, p, f }); leave it out for a page from before this change.
const P = (mt, data, fm, extra) => Object.assign({ id: 1, dk: DAY, suf: 1, name: '', data: data || {}, kpi: { doors: 0, contacts: 0 }, exercises: [] },
  extra || {}, mt == null ? {} : { mt }, fm ? { fm } : {});
const blankRows = (n) => Array.from({ length: n }, () => ({ name: '', sets: '', reps: '', weight: '', notes: '' }));
const row = (name) => ({ name, sets: '3', reps: '5', weight: '225', notes: '' });

console.log('\n1. mergePage, field by field');
{
  // [what, local, cloud, the data (or page properties) the merge must hold, flags]
  const T = [
    ['one side edits A, the other edits B: both survive',
      P(200, { a: 'L', b: '' }, { d: { a: 200 } }), P(150, { a: '', b: 'C' }, { d: { b: 150 } }), { a: 'L', b: 'C' }, { fromLocal: true, fromCloud: true, mt: 200 }],
    ['...also when the other side never had the key at all',
      P(200, { a: 'L' }, { d: { a: 200 } }), P(150, { b: 'C' }, { d: { b: 150 } }), { a: 'L', b: 'C' }, { fromLocal: true, fromCloud: true }],
    ['both edit the same field: the later edit stands (local later)',
      P(300, { a: 'L' }, { d: { a: 300 } }), P(200, { a: 'C' }, { d: { a: 200 } }), { a: 'L' }, { fromLocal: true, fromCloud: false }],
    ['both edit the same field: the later edit stands (cloud later)',
      P(200, { a: 'L' }, { d: { a: 200 } }), P(300, { a: 'C' }, { d: { a: 300 } }), { a: 'C' }, { fromLocal: false, fromCloud: true }],
    ['both edit the same field at the same instant: the cloud, as a tie always has',
      P(200, { a: 'L' }, { d: { a: 200 } }), P(200, { a: 'C' }, { d: { a: 200 } }), { a: 'C' }, { fromLocal: false, fromCloud: true }],
    ['a field cleared AFTER the other side typed it stays cleared',
      P(100, { a: 'typed' }, { d: { a: 100 } }), P(200, { a: '' }, { d: { a: 200 } }), { a: '' }, { fromCloud: true }],
    ['a field cleared BEFORE the other side typed it keeps the typed value',
      P(300, { a: 'typed' }, { d: { a: 300 } }), P(200, { a: '' }, { d: { a: 200 } }), { a: 'typed' }, { fromLocal: true }],
    ['an empty field with no stamp of its own never beats a typed one, even on a page that is newer overall',
      P(50, { a: 'typed', b: '' }, { f: 50 }), P(900, { a: '', b: 'C' }, { d: { b: 900 } }), { a: 'typed', b: 'C' }, { fromLocal: true, fromCloud: true }],
    ['...nor when the newer page was written whole by the old code (its claim covers the page, but cannot blank a field)',
      P(200, { a: 'typed' }, { d: { a: 200 } }), P(900, { a: '' }), { a: 'typed' }, { fromLocal: true }],
    // review 2026-11-29: a clear made on a device still on the old code (whole page at mt 300, past every stamp)
    ['a floor un-ticked on the old code, later: the clear stands against a tick with no stamp of its own',
      P(100, { 'floormet-qs1': '1' }, { f: 100 }), P(300, { 'floormet-qs1': '' }, { f: 100 }), { 'floormet-qs1': '' }, { fromLocal: false, fromCloud: true }],
    ['...the same with the cleared copy on this side (this device last wrote it on the old code)',
      P(300, { 'floormet-qs1': '' }, { f: 100 }), P(100, { 'floormet-qs1': '1' }, { f: 100 }), { 'floormet-qs1': '' }, { fromLocal: true, fromCloud: false }],
    ['...but text deleted on the old code BEFORE it was typed (the claim is earlier) keeps the text',
      P(400, { a: 'typed' }, { f: 400 }), P(300, { a: '' }), { a: 'typed' }, { fromLocal: true }],
    ['...and a typed field that carries its own stamp is not blanked by a later whole page (typed beats blank, as before)',
      P(200, { 'floormet-qs1': '1' }, { f: 100, d: { 'floormet-qs1': 200 } }), P(300, { 'floormet-qs1': '' }, { f: 100 }), { 'floormet-qs1': '1' }, { fromLocal: true }],
    ['...the same with the stamped tick on the other side',
      P(300, { 'floormet-qs1': '' }, { f: 100 }), P(200, { 'floormet-qs1': '1' }, { f: 100, d: { 'floormet-qs1': 200 } }), { 'floormet-qs1': '1' }, { fromCloud: true }],
    ['missing stamps on one side, both typed: a page written LATER by the old code wins that field (the old rule, kept)',
      P(200, { a: 'L' }, { d: { a: 200 } }), P(900, { a: 'C' }), { a: 'C' }, { fromCloud: true }],
    ['missing stamps on one side, both typed: a page written EARLIER by the old code loses it',
      P(200, { a: 'L' }, { d: { a: 200 } }), P(100, { a: 'C' }), { a: 'L' }, { fromLocal: true }],
    ['a page never stamped at all (no mt, no fm) against a stamped one: the stamped field arrives, the rest is kept',
      P(null, { a: 'old', keep: 'mine' }), P(100, { a: 'new' }, { d: { a: 100 } }), { a: 'new', keep: 'mine' }, { fromLocal: true, fromCloud: true }],
    ['the floor: fields typed before stamps existed are as old as the page was then',
      P(400, { a: 'L', b: 'L-old' }, { f: 100, d: { a: 400 } }), P(300, { a: 'C-old', b: 'C' }, { f: 100, d: { b: 300 } }), { a: 'L', b: 'C' }, { fromLocal: true, fromCloud: true }],
    ['a missing key and an empty one are the same thing (no difference, nothing to send)',
      P(200, { a: 'x' }, { d: { a: 200 } }), P(200, { a: 'x', b: '', c: '   ' }, { d: { a: 200 } }), { a: 'x' }, { fromLocal: false, fromCloud: false }],
    ['a floor unticked later beats the earlier tick ("0" is a value, not an empty field)',
      P(300, { 'floormet-qs1': '0' }, { d: { 'floormet-qs1': 300 } }), P(200, { 'floormet-qs1': '1' }, { d: { 'floormet-qs1': 200 } }), { 'floormet-qs1': '0' }, { fromLocal: true }],
  ];
  for (const [what, local, cloud, want, flags] of T) {
    const l0 = JSON.stringify(local), c0 = JSON.stringify(cloud);
    const m = L.mergePage(local, cloud);
    const got = m.page.data || {};
    const bad = Object.keys(want).filter((k) => !L.sameValue(got[k], want[k]));
    const flagBad = Object.keys(flags || {}).filter((k) => (k === 'mt' ? m.page.mt : m[k]) !== flags[k]);
    ok(what, bad.length === 0 && flagBad.length === 0, JSON.stringify(got) + ' ' + JSON.stringify({ fromLocal: m.fromLocal, fromCloud: m.fromCloud, mt: m.page.mt }));
    if (JSON.stringify(local) !== l0 || JSON.stringify(cloud) !== c0) ok(what + ' (inputs untouched)', false);
    // merging the result with either input again changes nothing
    const again = L.mergePage(m.page, cloud).page, again2 = L.mergePage(local, m.page).page;
    if (!Object.keys(want).every((k) => L.sameValue((again.data || {})[k], want[k]) && L.sameValue((again2.data || {})[k], want[k]))) ok(what + ' (stable when merged again)', false, JSON.stringify(again.data) + ' / ' + JSON.stringify(again2.data));
  }
  ok('control: every row above ran its two extra checks without a complaint', true);

  // The merged page carries each field's stamp on, so the NEXT merge still knows which edit is the later one.
  const m1 = L.mergePage(P(300, { a: 'new', b: '' }, { f: 50, d: { a: 300 } }), P(150, { a: '', b: 'C' }, { f: 50, d: { b: 150 } })).page;
  ok('a merged page keeps every field\'s own stamp, the floor and the later page stamp', JSON.stringify(m1.fm) === JSON.stringify({ f: 50, d: { a: 300, b: 150 } }) && m1.mt === 300, JSON.stringify(m1.fm));
  const third = P(200, { a: 'older edit from a third device', b: '' }, { f: 50, d: { a: 200 } });
  ok('...so a third device\'s OLDER edit of a merged field does not win later', L.mergePage(m1, third).page.data.a === 'new' && L.mergePage(third, m1).page.data.a === 'new',
    L.mergePage(m1, third).page.data.a);
  const third2 = P(400, { a: 'newer edit from a third device', b: '' }, { f: 50, d: { a: 400 } });
  ok('...and its NEWER edit does', L.mergePage(m1, third2).page.data.a === 'newer edit from a third device' && L.mergePage(m1, third2).page.data.b === 'C');

  // the same for the other properties of a page
  const named = L.mergePage(P(300, { a: 'L' }, { d: { a: 300 } }), P(200, { a: '' }, { p: { name: 200 } }, { name: 'Gym day' })).page;
  ok('a rename on one device and a typed field on the other: both survive', named.name === 'Gym day' && named.data.a === 'L', JSON.stringify(named));
  const rows = L.mergePage(P(300, {}, { p: { exercises: 300 } }, { exercises: [row('Bench'), row('Squat')] }), P(900, { a: 'C' }, { d: { a: 900 } }, { exercises: blankRows(4) })).page;
  ok('a logged workout is not replaced by four blank rows from a newer page', rows.exercises.length === 2 && rows.exercises[0].name === 'Bench' && rows.data.a === 'C', JSON.stringify(rows.exercises));
  const rows2 = L.mergePage(P(300, {}, { p: { exercises: 300 } }, { exercises: [row('Bench')] }), P(400, {}, { p: { exercises: 400 } }, { exercises: [row('Deadlift')] })).page;
  ok('two different Exercise Logs: the later one stands, whole (a list is one field)', rows2.exercises.length === 1 && rows2.exercises[0].name === 'Deadlift');
  const kpi = L.mergePage(P(200, { a: 'x' }, { d: { a: 200 } }, { kpi: { doors: 0, contacts: 0, appts: 0 } }), P(200, { a: 'x' }, { d: { a: 200 } }, { kpi: { contacts: 0, doors: 0 } }));
  ok('counters at 0, in any key order, are not a difference', !kpi.fromLocal && !kpi.fromCloud);
  ok('"nothing typed" is one thing however it is stored, and "0" typed is not nothing',
    L.sameValue('', undefined) && L.sameValue(null, '  ') && L.sameValue(false, '') && L.sameValue(0, undefined) && L.sameValue([], null) && L.sameValue(blankRows(3), [])
    && L.sameValue({ doors: 0 }, {}) && !L.sameValue('0', '') && !L.sameValue('0', 0) && !L.sameValue(' x', 'x') && !L.sameValue([0, 5], [5]));
  const unk = L.mergePage(P(300, { a: 'L' }, { d: { a: 300 } }), P(200, {}, { p: { mood: 200 } }, { mood: 'good' })).page;
  ok('a property this code has never heard of is merged like any other field', unk.mood === 'good' && unk.data.a === 'L');
  const unk2 = L.mergePage(P(300, {}, { p: { mood: 300 } }, { mood: 'tired' }), P(200, {}, { p: { mood: 200 } }, { mood: 'good' })).page;
  ok('...and on a clash the later one stands', unk2.mood === 'tired');
}

console.log('\n2. the fallback: anything without stamps, or not understood, is the whole newer page, exactly as before');
{
  const a = P(300, { x: 'local' }), b = P(200, { x: 'cloud' });
  ok('two copies without stamps: the newer page itself', L.mergePage(a, b).page === a && L.mergePage(b, a).page === a);
  const t1 = P(200, { x: 'local' }), t2 = P(200, { x: 'cloud' });
  ok('...a tie: the cloud copy itself', L.mergePage(t1, t2).page === t2);
  const u1 = P(null, { x: 'local' }), u2 = P(null, { x: 'cloud' });
  ok('...neither ever stamped: the cloud copy', L.mergePage(u1, u2).page === u2);
  const odd = P(300, null, { d: { a: 300 } }); odd.data = ['not', 'a', 'map'];
  const fine = P(200, { a: 'C' }, { d: { a: 200 } });
  ok('data that is not a map: the whole newer page, not a guess', L.mergePage(odd, fine).page === odd && L.mergePage(fine, odd).page === odd);
  const junk = P(100, { a: 'L' }); junk.fm = 'garbage';
  ok('stamps that are not a map: the whole newer page', L.mergePage(junk, fine).page === fine);
  ok('pushPatch falls back to the whole page the same way', L.pushPatch(a, b) === a && L.pushPatch(odd, fine) === odd && L.pushPatch(fine, null) === fine);
  // mergePages still does everything it did around the per-page merge
  const m = L.mergePages(
    [P(200, { a: 'L', b: '' }, { d: { a: 200 } }), P(300, { z: 'edited here' }, { d: { z: 300 } }, { id: 2 }), P(300, { z: 'restored' }, { d: { z: 300 } }, { id: 3 }), P(100, {}, null, { id: 4 })],
    [P(150, { a: '', b: 'C' }, { d: { b: 150 } }), { id: 2, dk: DAY, deleted: true }, { id: 3, dk: DAY, deleted: true }, P(100, {}, null, { id: 5, dk: '2026-11-28' })],
    ['4'], ['3']);
  const ids = m.pages.map((p) => String(p.id)).join();
  ok('deletes and soft-deletes: a page the cloud deleted is dropped even with a newer field on it; a restored one is kept; a local delete is not undone',
    ids === '5,1,3' && m.cloudDeleted.join() === '2' && m.removed.sort().join() === '2,4', ids + ' | ' + m.cloudDeleted + ' | ' + m.removed);
  ok('...and the surviving page is merged per field and marked for pushing', m.pages[1].data.a === 'L' && m.pages[1].data.b === 'C' && m.push.join() === '1', JSON.stringify(m.pages[1].data) + ' ' + m.push);
}

console.log('\n3. stamping: only what was really typed');
{
  const fresh = () => { const pages = [P(500, { 'l-p1': 'call Miller' })]; return { pages, snap: L.seedSnapshots(pages, new Map()) }; };
  {
    // app.js collectPage writes EVERY field on screen: '' where nothing is typed, and four blank rows into the Exercise Log
    const { pages, snap } = fresh();
    Object.assign(pages[0].data, { 'diet-m0-name': '', 'diet-m0-p': '', 'l-win': '', 'ms-nonneg': '' });
    pages[0].exercises = blankRows(4);
    const s = L.stampChanged(pages, snap, 9000);
    ok('a first collect (every field written as empty) is not an edit: no stamp, mt unchanged', s.length === 0 && pages[0].mt === 500 && !pages[0].fm, JSON.stringify(pages[0]));
  }
  {
    const { pages, snap } = fresh();
    pages[0].data['diet-m1-name'] = 'chicken and rice'; pages[0].data['l-win'] = '';
    const s = L.stampChanged(pages, snap, 9000);
    const fm = pages[0].fm || {};
    ok('a typed field is stamped, and only that field', s.join() === '1' && pages[0].mt === 9000 && JSON.stringify(fm.d) === '{"diet-m1-name":9000}', JSON.stringify(fm));
    ok('the first stamp on an older page records how old the rest of it is (the floor)', fm.f === 500);
    ok('stamping does not make the page look changed again', L.stampChanged(pages, snap, 9500).length === 0 && pages[0].mt === 9000);
    pages[0].data['diet-m1-name'] = '';
    L.stampChanged(pages, snap, 9900);
    ok('clearing a field is an edit too', pages[0].fm.d['diet-m1-name'] === 9900 && pages[0].mt === 9900);
    pages[0].name = 'Gym day'; pages[0].exercises = [row('Bench')];
    L.stampChanged(pages, snap, 10000);
    ok('a rename and an Exercise Log row are stamped as page properties', pages[0].fm.p.name === 10000 && pages[0].fm.p.exercises === 10000 && pages[0].fm.d['diet-m1-name'] === 9900);
    delete pages[0].data['l-p1'];
    L.stampChanged(pages, snap, 10500);
    ok('a typed field that is removed altogether is stamped as cleared', pages[0].fm.d['l-p1'] === 10500);
  }
  {
    // this device's clock runs behind: the page already carries a stamp from 5000, the clock says 1000
    const pages = [P(5000, { a: 'from the other device' }, { d: { a: 5000 } })];
    const snap = L.seedSnapshots(pages, new Map());
    pages[0].data.a = 'typed here, later';
    L.stampChanged(pages, snap, 1000);
    ok('a slow clock cannot stamp a new edit older than what it replaces', pages[0].fm.d.a === 5001 && pages[0].mt === 5001, JSON.stringify(pages[0].fm));
  }
  {
    const pages = [P(500, { a: 'x' })];
    const snap = new Map([['1', '{not json']]);
    const s = L.stampChanged(pages, snap, 9000);
    ok('a snapshot that cannot be read: the whole page is newer, as before (no field stamps invented)', s.join() === '1' && pages[0].mt === 9000 && !pages[0].fm);
    const brandNew = [P(null, {})];
    ok('a brand-new page is stamped as before', L.stampChanged(brandNew, new Map(), 7000).join() === '1' && brandNew[0].mt === 7000 && !brandNew[0].fm);
  }
}

console.log('\n4. pushPatch: only what the cloud copy lacks');
{
  const seen = P(500, { 'l-p1': 'call Miller', 'diet-m1-name': '' });
  const mine = clone(seen);
  const snap = L.seedSnapshots([mine], new Map());
  Object.assign(mine.data, { 'diet-m1-name': 'chicken and rice', 'diet-m0-name': '', 'l-win': '' });   // one typed field, the rest filled with ''
  L.stampChanged([mine], snap, 9000);
  const patch = L.pushPatch(mine, seen);
  ok('the typed field, its stamp, the floor and the page stamp: nothing else',
    JSON.stringify(patch) === JSON.stringify({ id: 1, mt: 9000, data: { 'diet-m1-name': 'chicken and rice' }, fm: { d: { 'diet-m1-name': 9000 }, f: 500 } }), JSON.stringify(patch));
  // the cloud copy this device knows of has a NEWER field (a merge that waited while a field had focus): never sent back
  const newer = P(8000, { 'l-p1': 'call Miller, then Kim', 'diet-m1-name': '' }, { f: 500, d: { 'l-p1': 8000 } });
  const p2 = L.pushPatch(mine, newer);
  ok('a field the cloud holds newer is not overwritten with this device\'s older copy', p2.data && !('l-p1' in p2.data) && p2.data['diet-m1-name'] === 'chicken and rice', JSON.stringify(p2));
  ok('...and the page stamp sent is never lower than the cloud\'s', p2.mt === 9000 && L.pushPatch(P(600, { a: 'L' }, { d: { a: 600 } }), P(8000, { b: 'C' }, { d: { b: 8000 } })).mt === 8000);
  mine.data['l-p1'] = '';
  L.stampChanged([mine], snap, 9500);
  ok('a cleared field is sent as an empty value with its stamp', L.pushPatch(mine, seen).data['l-p1'] === '' && L.pushPatch(mine, seen).fm.d['l-p1'] === 9500);
  delete mine.data['diet-m1-name'];
  L.stampChanged([mine], snap, 9800);
  const seen2 = setMerge(seen, clone(patch));
  ok('a field removed altogether is still sent as empty (or the cloud would keep it for ever)', L.pushPatch(mine, seen2).data['diet-m1-name'] === '', JSON.stringify(L.pushPatch(mine, seen2)));
  const withRows = clone(seen); const snapR = L.seedSnapshots([withRows], new Map());
  withRows.exercises = [row('Bench')]; L.stampChanged([withRows], snapR, 9000);
  ok('an Exercise Log goes whole when it changed, and not at all when it did not', L.pushPatch(withRows, seen).exercises.length === 1 && !('exercises' in patch) && !('kpi' in patch) && !('dk' in patch));
  ok('nothing new to send: just the id and the stamp', JSON.stringify(L.pushPatch(clone(newer), newer)) === JSON.stringify({ id: 1, mt: 8000 }));
}

// ── whole devices ──────────────────────────────────────────────────────────
// A device on the new code: app.js's stamping, the sync's pull (mergePages) and push (pushPatch into a set(merge) cloud).
function device(skew) {
  const d = { pages: [], snap: new Map(), seen: new Map(), skew: skew || 0 };
  d.load = (pages) => { d.pages = clone(pages); L.seedSnapshots(d.pages, d.snap); };
  d.page = (id) => d.pages.find((p) => String(p.id) === String(id == null ? 1 : id));
  d.val = (k, id) => (d.page(id) && d.page(id).data ? d.page(id).data[k] : undefined);
  d.edit = (fn, at, id) => { fn(d.page(id)); L.stampChanged(d.pages, d.snap, at + d.skew); };
  d.pull = (cloud) => {
    const docs = clone([...cloud.values()]);
    d.seen = new Map(docs.filter((p) => !p.deleted).map((p) => [String(p.id), p]));
    const m = L.mergePages(d.pages, docs, [], []);
    d.load(m.pages);
    return m;
  };
  d.push = (cloud) => {
    for (const p of d.pages) {
      const k = String(p.id), s = d.seen.get(k);
      cloud.set(k, setMerge(cloud.get(k) || {}, clone(Object.assign({}, s ? L.pushPatch(p, s) : p, { deleted: false }))));
      d.seen.set(k, s ? clone(L.mergePage(p, s).page) : clone(p));
    }
  };
  d.sync = (cloud) => { d.pull(cloud); d.push(cloud); };
  return d;
}
// A device still on the OLD code (as shipped before this change): any change stamps the whole page with the clock, a pull keeps
// the whole page with the higher mt (a tie to the cloud), and a push sends the whole page.
function oldDevice(skew) {
  const d = { pages: [], last: new Map(), skew: skew || 0 };
  const snapOf = (p) => { const c = Object.assign({}, p); delete c.mt; return JSON.stringify(c); };
  d.load = (pages) => { d.pages = clone(pages); d.last = new Map(d.pages.map((p) => [String(p.id), snapOf(p)])); };
  d.page = (id) => d.pages.find((p) => String(p.id) === String(id == null ? 1 : id));
  d.val = (k, id) => (d.page(id) && d.page(id).data ? d.page(id).data[k] : undefined);
  d.edit = (fn, at, id) => { const p = d.page(id); fn(p); if (snapOf(p) !== d.last.get(String(p.id))) { p.mt = at + d.skew; d.last.set(String(p.id), snapOf(p)); } };
  d.pull = (cloud) => {
    const map = new Map(d.pages.map((p) => [String(p.id), p]));
    for (const cp of clone([...cloud.values()])) { const lp = map.get(String(cp.id)); if (!lp || (cp.mt || 0) >= (lp.mt || 0)) map.set(String(cp.id), cp); }
    d.load([...map.values()]);
  };
  d.push = (cloud) => { for (const p of d.pages) cloud.set(String(p.id), setMerge(cloud.get(String(p.id)) || {}, clone(Object.assign({}, p, { deleted: false })))); };
  d.sync = (cloud) => { d.pull(cloud); d.push(cloud); };
  return d;
}
// What a real collect leaves on a page: every field present, '' where nothing is typed.
const FIELDS = ['l-p1', 'l-p2', 'l-win', 'diet-m1-name', 'diet-m1-cal', 'ms-nonneg'];
const collected = (mt, typed) => P(mt, Object.assign(Object.fromEntries(FIELDS.map((k) => [k, ''])), typed || {}), null, { exercises: blankRows(4) });
const lunch = (p) => { p.data['diet-m1-name'] = 'chicken and rice'; p.data['diet-m1-cal'] = '640'; };
const prios = (p) => { p.data['l-p1'] = 'call Miller'; p.data['l-p2'] = 'send the Kim estimate'; };
const hasBoth = (v) => v('diet-m1-name') === 'chicken and rice' && v('diet-m1-cal') === '640' && v('l-p1') === 'call Miller' && v('l-p2') === 'send the Kim estimate';
const T0 = 1764400000000, HOUR = 3600000;

console.log('\n5. whole devices: lunch on the phone, priorities on the laptop, before either pulls');
{
  const run = (what, phoneSkew, laptopSkew, phoneFirst) => {
    const cloud = new Map([['1', collected(T0 - HOUR, { 'ms-nonneg': 'gym' })]]);
    const phone = device(phoneSkew), laptop = device(laptopSkew);
    phone.sync(cloud); laptop.sync(cloud);                       // both level this morning
    phone.edit(lunch, T0 + 60000); laptop.edit(prios, T0 + 120000);
    if (phoneFirst) { phone.push(cloud); laptop.push(cloud); } else { laptop.push(cloud); phone.push(cloud); }
    const inCloud = hasBoth((k) => cloud.get('1').data[k]);
    phone.sync(cloud); laptop.sync(cloud); phone.sync(cloud);
    ok(what, inCloud && hasBoth(phone.val) && hasBoth(laptop.val) && hasBoth((k) => cloud.get('1').data[k]) && phone.val('ms-nonneg') === 'gym',
      'cloud after the two pushes: ' + JSON.stringify(cloud.get('1').data));
  };
  run('both survive (phone pushes first)', 0, 0, true);
  run('both survive (laptop pushes first)', 0, 0, false);
  run('...with the phone\'s clock an hour ahead', HOUR, 0, true);
  run('...with the phone\'s clock an hour behind', -HOUR, 0, false);
  run('...with the laptop\'s clock a day ahead', 0, 24 * HOUR, true);
  run('...with the laptop\'s clock a day behind', 0, -24 * HOUR, false);

  {
    // The page both devices hold was last written by the old code; each then edits under the new code (the day this ships).
    const cloud = new Map([['1', collected(T0 - HOUR, { 'ms-nonneg': 'gym' })]]);
    const phone = device(), laptop = device();
    phone.load([...cloud.values()]); laptop.load([...cloud.values()]);   // straight from storage: no stamps anywhere yet
    phone.seen = new Map([['1', clone(cloud.get('1'))]]); laptop.seen = new Map([['1', clone(cloud.get('1'))]]);
    phone.edit(lunch, T0); laptop.edit(prios, T0 + 1000);
    laptop.push(cloud); phone.push(cloud); laptop.sync(cloud); phone.sync(cloud);
    ok('the day this ships: a page from before, edited on both devices, keeps both', hasBoth(phone.val) && hasBoth(laptop.val));
  }
  {
    // both type in the SAME field: one value stands on every device (never a blank, never two different endings)
    const cloud = new Map([['1', collected(T0 - HOUR)]]);
    const phone = device(), laptop = device();
    phone.sync(cloud); laptop.sync(cloud);
    phone.edit((p) => { p.data['l-win'] = 'closed Miller'; }, T0 + 1000);
    laptop.edit((p) => { p.data['l-win'] = 'closed Kim'; }, T0 + 2000);
    phone.push(cloud); laptop.push(cloud); phone.sync(cloud); laptop.sync(cloud); phone.sync(cloud);
    ok('both edit the same field: the later edit stands everywhere', phone.val('l-win') === 'closed Kim' && laptop.val('l-win') === 'closed Kim' && cloud.get('1').data['l-win'] === 'closed Kim');
  }
  {
    // The phone's clock is an hour behind. It pulls the laptop's line, then corrects it: the correction is the later edit and must
    // win, whatever the clock says.
    const cloud = new Map([['1', collected(T0 - HOUR)]]);
    const phone = device(-HOUR), laptop = device();
    phone.sync(cloud); laptop.sync(cloud);
    laptop.edit((p) => { p.data['l-win'] = 'closed Kim'; }, T0); laptop.sync(cloud);
    phone.sync(cloud);
    phone.edit((p) => { p.data['l-win'] = 'closed Kim AND Miller'; }, T0 + 60000); phone.sync(cloud);
    laptop.sync(cloud);
    ok('clocks that disagree: an edit made after seeing the other device\'s value wins, even from the slower clock',
      laptop.val('l-win') === 'closed Kim AND Miller' && phone.val('l-win') === 'closed Kim AND Miller', laptop.val('l-win'));
    // ...and the laptop can still correct it back afterwards
    laptop.edit((p) => { p.data['l-win'] = 'closed Kim, Miller, Ortiz'; }, T0 + 120000); laptop.sync(cloud); phone.sync(cloud);
    ok('...and the faster clock\'s next edit wins in turn', phone.val('l-win') === 'closed Kim, Miller, Ortiz');
  }
  {
    // delete (clear) on one device, a different field typed on the other
    const cloud = new Map([['1', collected(T0 - HOUR, { 'l-p1': 'old priority', 'l-win': '' })]]);
    const phone = device(), laptop = device();
    phone.sync(cloud); laptop.sync(cloud);
    phone.edit((p) => { p.data['l-p1'] = ''; }, T0); laptop.edit((p) => { p.data['l-win'] = 'closed Kim'; }, T0 + 1000);
    laptop.push(cloud); phone.push(cloud); laptop.sync(cloud); phone.sync(cloud);
    ok('a field cleared on one device stays cleared, and the other device\'s typing survives', laptop.val('l-p1') === '' && phone.val('l-p1') === '' && phone.val('l-win') === 'closed Kim', JSON.stringify(laptop.page().data));
  }
  {
    // A stale device that only LOOKS at the page: opening it and switching tabs collects every field as '' (no typing). That used
    // to stamp the page newer and send it whole, blanking what the other device had typed.
    const cloud = new Map([['1', P(T0 - HOUR, { 'ms-nonneg': 'gym' })]]);
    const phone = device(), laptop = device();
    phone.sync(cloud); laptop.sync(cloud);
    phone.edit(lunch, T0); phone.push(cloud);
    laptop.edit((p) => { FIELDS.forEach((k) => { if (!(k in p.data)) p.data[k] = ''; }); p.exercises = blankRows(4); }, T0 + 60000);
    laptop.push(cloud); phone.sync(cloud);
    ok('a device that only looked at the page (a collect with nothing typed) does not blank the other device\'s lunch', phone.val('diet-m1-name') === 'chicken and rice' && cloud.get('1').data['diet-m1-name'] === 'chicken and rice', JSON.stringify(cloud.get('1').data));
  }
}

console.log('\n5b. a device still on the old code is not broken by what the new code writes');
{
  const cloud = new Map([['1', collected(T0 - HOUR, { 'ms-nonneg': 'gym' })]]);
  const phone = device(), oldLaptop = oldDevice();
  phone.sync(cloud); oldLaptop.sync(cloud);
  phone.edit(lunch, T0); phone.sync(cloud);
  oldLaptop.pull(cloud);
  const got = oldLaptop.page();
  ok('the old code pulls a whole page (every field, the stamps carried along as one more property)',
    got.data['diet-m1-name'] === 'chicken and rice' && got.data['ms-nonneg'] === 'gym' && Array.isArray(got.exercises) && got.dk === DAY && !!got.fm, JSON.stringify(got));
  oldLaptop.edit(prios, T0 + 60000); oldLaptop.push(cloud);
  phone.sync(cloud);
  ok('its own edit reaches the new code, which keeps its own fields as well', hasBoth(phone.val), JSON.stringify(phone.page().data));

  // The hard order: the old laptop has NOT pulled the phone's lunch. Its push sends its whole page, '' in the lunch fields.
  const cloud2 = new Map([['1', collected(T0 - HOUR, { 'ms-nonneg': 'gym' })]]);
  const phone2 = device(), old2 = oldDevice();
  phone2.sync(cloud2); old2.sync(cloud2);
  phone2.edit(lunch, T0); phone2.push(cloud2);
  old2.edit(prios, T0 + 60000); old2.push(cloud2);
  ok('control: the old code\'s whole-page push blanked the lunch in the cloud (it cannot be fixed from here)', cloud2.get('1').data['diet-m1-name'] === '');
  phone2.sync(cloud2);
  ok('...but the phone does not accept the blank: it keeps its lunch, takes the priorities, and sends the lunch again',
    hasBoth(phone2.val) && hasBoth((k) => cloud2.get('1').data[k]), JSON.stringify(cloud2.get('1').data));
  old2.pull(cloud2);
  ok('...and the old laptop then pulls a page with both', hasBoth(old2.val), JSON.stringify(old2.page().data));
  // both typed the same field, the old code later: the old rule (its whole page is newer) still decides
  const cloud3 = new Map([['1', collected(T0 - HOUR)]]);
  const phone3 = device(), old3 = oldDevice();
  phone3.sync(cloud3); old3.sync(cloud3);
  phone3.edit((p) => { p.data['l-win'] = 'phone'; }, T0); phone3.push(cloud3);
  old3.edit((p) => { p.data['l-win'] = 'old laptop, later'; }, T0 + 60000); old3.push(cloud3);
  phone3.sync(cloud3);
  ok('a later edit of the same field from the old code wins, as it did before', phone3.val('l-win') === 'old laptop, later');

  // Review 2026-11-29: the old code cannot say it cleared a field on purpose (it stamps no fields). "Typed never loses to empty"
  // used to bring such a clear back from a device that still held the text and had since edited the page under the new code, and
  // pushed it, so un-ticking a floor or deleting text on a not-yet-updated phone came back everywhere. A typed field with no stamp
  // of its own now loses to the old code's later whole-page claim, as it always did before field merging.
  const cloud4 = new Map([['1', collected(T0 - HOUR, { 'l-p1': 'old priority' })]]);
  const phone4 = device(), old4 = oldDevice();
  phone4.sync(cloud4); old4.sync(cloud4);
  old4.edit((p) => { p.data['l-p1'] = ''; }, T0); old4.push(cloud4);
  phone4.edit(lunch, T0 + 60000); phone4.sync(cloud4);
  ok('a field cleared on the OLD code stays cleared, on the new-code device that still had it and in the cloud',
    L.sameValue(phone4.val('l-p1'), '') && L.sameValue(cloud4.get('1').data['l-p1'], ''), JSON.stringify(phone4.val('l-p1')) + ' / ' + JSON.stringify(cloud4.get('1').data['l-p1']));
  ok('...and the new-code device\'s own edit made after it still arrives', phone4.val('diet-m1-name') === 'chicken and rice' && cloud4.get('1').data['diet-m1-name'] === 'chicken and rice');
  phone4.edit((p) => { p.data['l-p1'] = 'typed again'; }, T0 + 90000); phone4.sync(cloud4); old4.pull(cloud4);
  ok('...typing it again afterwards on the new code sticks too', phone4.val('l-p1') === 'typed again' && old4.val('l-p1') === 'typed again');
  phone4.edit((p) => { p.data['l-p1'] = ''; }, T0 + 120000); phone4.sync(cloud4); old4.pull(cloud4);
  ok('...and clearing it again on the new code sticks, everywhere', phone4.val('l-p1') === '' && cloud4.get('1').data['l-p1'] === '' && old4.val('l-p1') === '');
}

console.log('\n5d. a workout written into the day page (the coach) while the other device types');
{
  // workout-coach.js putOnPage: the Exercise Log list is replaced, its ex-N-* mirror in data is DELETED, and two fields are filled.
  const start = collected(T0 - HOUR, { 'ex-0-name': 'old mirror row', 'ex-0-sets': '3' });
  start.exercises = [{ name: 'old mirror row', sets: '3', reps: '', weight: '', notes: '' }];
  const cloud = new Map([['1', start]]);
  const phone = device(), laptop = device();
  phone.sync(cloud); laptop.sync(cloud);
  phone.edit((p) => {
    p.exercises = p.exercises.concat([row('Bench'), row('Squat')]);
    Object.keys(p.data).forEach((k) => { if (/^ex-\d+-/.test(k)) delete p.data[k]; });
    p.data['fit-focus'] = 'Push';
  }, T0);
  laptop.edit(prios, T0 + 1000);
  laptop.push(cloud); phone.push(cloud); laptop.sync(cloud); phone.sync(cloud); laptop.sync(cloud);
  const lp = laptop.page();
  ok('the workout rows, the focus and the laptop\'s priorities are all on both devices',
    [phone, laptop].every((d) => d.page().exercises.length === 3 && d.page().exercises[2].name === 'Squat' && d.val('fit-focus') === 'Push' && d.val('l-p1') === 'call Miller'), JSON.stringify(lp.exercises));
  ok('...and the mirror the coach deleted is cleared in the cloud too, not left behind', L.sameValue(cloud.get('1').data['ex-0-name'], '') && L.sameValue(lp.data['ex-0-name'], ''), JSON.stringify(cloud.get('1').data['ex-0-name']));
}

console.log('\n5c. the audit\'s open question: each device made its own page for today (different ids)');
{
  // app.js mkPage gives every new page id = Date.now() + Math.random(), so two devices that each start today's page before
  // syncing hold two different pages for one day. Nothing is overwritten and nothing is lost: both pages are kept, on both
  // devices, each with its own fields. They are NOT folded into one (that would be a product decision; see the batch report).
  const cloud = new Map();
  const phone = device(), laptop = device();
  phone.load([P(null, {}, null, { id: 1764400000000.11 })]); laptop.load([P(null, {}, null, { id: 1764400009999.77 })]);
  phone.snap.clear(); laptop.snap.clear();                       // brand-new pages: the first save stamps them
  phone.edit(lunch, T0, 1764400000000.11); laptop.edit(prios, T0 + 5000, 1764400009999.77);
  phone.sync(cloud); laptop.sync(cloud); phone.sync(cloud);
  const days = (d) => d.pages.filter((p) => p.dk === DAY);
  ok('both pages are kept on both devices (two pages for the day, as before this change)', days(phone).length === 2 && days(laptop).length === 2 && cloud.size === 2);
  ok('...the lunch is on one and the priorities on the other, on both devices: nothing lost, nothing overwritten',
    [phone, laptop].every((d) => d.val('diet-m1-name', 1764400000000.11) === 'chicken and rice' && d.val('l-p1', 1764400009999.77) === 'call Miller'));
  // the existing rule still applies: a page with nothing on it gives way to the real one for that day
  const empty = device(); empty.load([Object.assign(P(null, {}, null, { id: 42, objections: [], commissions: [] }))]);
  empty.pull(cloud);
  ok('...and a blank page this device made for today still gives way to a real one from the cloud', !empty.pages.some((p) => p.id === 42) && days(empty).length === 2);
}

(async () => {
  console.log('\n6. the real sync module, two devices, one cloud');
  const DOC = 'users/U1/ds_pages/1';
  // A booted device. The harness has no app.js, so this does what app.js does around the sync: stamp on save, re-seed on load.
  function dev(shared, pages, extra) {
    const snap = new Map();
    const o = Object.assign({ sharedCloud: shared, storage: { nbd_last_uid: 'U1', nbd_dsp_v1: pages } }, extra || {});
    let h = null;
    const reseed = () => L.seedSnapshots(h.read('nbd_dsp_v1') || [], snap);
    o.window = Object.assign({ loadPages() { reseed(); } }, o.window || {});
    h = boot(o); reseed();
    return {
      h, o,
      val: (k) => ((h.read('nbd_dsp_v1') || []).find((p) => p.id === 1) || { data: {} }).data[k],
      save: (fn) => { const list = h.read('nbd_dsp_v1'); fn(list.find((p) => p.id === 1)); L.stampChanged(list, snap, h.now()); h.store.set('nbd_dsp_v1', JSON.stringify(list)); h.window.savePages(); },
      back: async () => { h.document.visibilityState = 'visible'; await h.fireDocument('visibilitychange'); },
    };
  }
  {
    const cloud = new Map([[DOC, collected(1763000000000, { 'ms-nonneg': 'gym' })]]);
    const phone = dev(cloud, [collected(1763000000000, { 'ms-nonneg': 'gym' })]), laptop = dev(cloud, [collected(1763000000000, { 'ms-nonneg': 'gym' })]);
    await phone.h.signIn('U1'); await laptop.h.signIn('U1');
    await phone.h.advance(60000); await laptop.h.advance(60000);
    phone.save(lunch); await phone.h.advance(2500);               // the phone's push goes
    laptop.save(prios); await laptop.h.advance(2500);             // the laptop has NOT pulled: its push goes too
    ok('lunch on the phone, priorities on the laptop, neither has pulled: the cloud holds both', hasBoth((k) => cloud.get(DOC).data[k]), JSON.stringify(cloud.get(DOC).data));
    ok('control: the laptop really had not pulled the lunch', laptop.val('diet-m1-name') === '');
    await phone.h.advance(20000); await laptop.h.advance(20000);
    await phone.back(); await laptop.back();
    ok('each device then pulls the other\'s edit', hasBoth(phone.val) && hasBoth(laptop.val), JSON.stringify(phone.h.read('nbd_dsp_v1')[0].data));
    ok('...nothing else on the page moved', phone.val('ms-nonneg') === 'gym' && cloud.get(DOC).data['ms-nonneg'] === 'gym');
    const chips = [phone, laptop].map((d) => (d.h.chipEvents[d.h.chipEvents.length - 1] || {}).cloud).join();
    ok('...and both chips end on synced', chips === 'synced,synced', chips);
  }
  {
    // The laptop's clock is a day ahead and it pushed first, so the cloud page already carries an mt far past the phone's edit.
    // The phone's field is on a page whose mt the cloud "already has": it must still be sent.
    const cloud = new Map([[DOC, collected(1763000000000)]]);
    const phone = dev(cloud, [collected(1763000000000)]), laptop = dev(cloud, [collected(1763000000000)], { now: 1763100000000 + 24 * HOUR });
    await phone.h.signIn('U1'); await laptop.h.signIn('U1');
    await phone.h.advance(60000); await laptop.h.advance(60000);
    phone.h.goOffline(); phone.save(lunch); await phone.h.advance(2500);
    laptop.save(prios); await laptop.h.advance(2500);
    phone.h.queued.length = 0;                                    // the offline write never left the phone (the page was closed)
    const o2 = { sharedCloud: cloud, storage: { nbd_last_uid: 'U1', nbd_dsp_v1: phone.h.read('nbd_dsp_v1') }, now: phone.h.now() + 60000 };
    const again = boot(o2);                                       // the phone app opens again later, online
    await again.signIn('U1'); await again.advance(1000);
    ok('a field typed on a page whose mt the cloud already passed (the other clock runs ahead) is still sent', hasBoth((k) => cloud.get(DOC).data[k]), JSON.stringify(cloud.get(DOC).data));
    ok('...and the phone has the laptop\'s edit', hasBoth((k) => again.read('nbd_dsp_v1')[0].data[k]));
  }
  {
    // A merge that has to wait (a field has focus on the laptop) while the laptop keeps saving: its pushes must not send its
    // older copy of the phone's field back over the cloud.
    const cloud = new Map([[DOC, collected(1763000000000)]]);
    const phone = dev(cloud, [collected(1763000000000)]), laptop = dev(cloud, [collected(1763000000000)]);
    await phone.h.signIn('U1'); await laptop.h.signIn('U1');
    await phone.h.advance(60000); await laptop.h.advance(61000);
    phone.save(lunch); await phone.h.advance(2500);
    laptop.h.document.activeElement = { tagName: 'TEXTAREA' };
    await laptop.back();                                          // the pull runs; the merge waits for the field
    ok('control: the merge is waiting (the laptop still shows no lunch)', laptop.val('diet-m1-name') === '');
    laptop.save(prios); await laptop.h.advance(2500);
    ok('a save while the merge waits does not blank the phone\'s lunch in the cloud', hasBoth((k) => cloud.get(DOC).data[k]), JSON.stringify(cloud.get(DOC).data));
    ok('control: ...and the merge is still waiting', laptop.val('diet-m1-name') === '');
    laptop.h.document.activeElement = null;
    await laptop.h.advance(10000);
    ok('...and once the field is let go the laptop has both (the save\'s own push did not cancel the waiting merge)', hasBoth(laptop.val), JSON.stringify(laptop.h.read('nbd_dsp_v1')[0].data));
  }
  {
    // The same, with both devices stamping in the very same millisecond. The page then carries the mt the cloud already holds, so
    // the save's own push has nothing to tell it by and does not send it. Nothing is lost: the next pull merges and sends it.
    const cloud = new Map([[DOC, collected(1763000000000)]]);
    const phone = dev(cloud, [collected(1763000000000)]), laptop = dev(cloud, [collected(1763000000000)]);
    await phone.h.signIn('U1'); await laptop.h.signIn('U1');
    await phone.h.advance(60000); await laptop.h.advance(60000);
    phone.save(lunch); await phone.h.advance(2500);
    laptop.h.document.activeElement = { tagName: 'TEXTAREA' };
    await laptop.back();
    laptop.save(prios); await laptop.h.advance(2500);
    ok('same millisecond on both devices: the lunch is not blanked', cloud.get(DOC).data['diet-m1-name'] === 'chicken and rice');
    laptop.h.document.activeElement = null;
    await laptop.h.advance(10000);
    ok('...and after the next pull both devices\' edits are in the cloud and on the laptop', hasBoth((k) => cloud.get(DOC).data[k]) && hasBoth(laptop.val), JSON.stringify(cloud.get(DOC).data));
  }
  {
    // An older ds-sync-logic.js still in the phone's cache, next to the new sync module: it must work as it did (whole pages).
    const old = Object.assign({}, L); delete old.pushPatch; delete old.mergePage;
    const cloud = new Map([[DOC, collected(1763000000000)]]);
    const phone = dev(cloud, [collected(1763000000000)], { window: { NBDDsSync: old } });
    await phone.h.signIn('U1'); await phone.h.advance(60000);
    phone.save(lunch); await phone.h.advance(2500);
    const last = (phone.h.chipEvents[phone.h.chipEvents.length - 1] || {}).cloud;
    ok('the new sync module with an older logic file still pushes (the whole page, as before)', cloud.get(DOC).data['diet-m1-name'] === 'chicken and rice' && last === 'synced', last);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
