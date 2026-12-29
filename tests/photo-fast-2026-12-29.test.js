#!/usr/bin/env node
/*
 * photo-fast-2026-12-29.test.js: faster job photos on a phone (flag fasterPhotos): picks that stay from shot to
 * shot, the GPS pill, the job near you, and picked photos sorted by where they were taken.
 * The real photo-fast.js and photo-engine.js run; Storage, Firestore and the phone are stood in for. Every job,
 * name and place is made up. Zero deps. Run: node tests/photo-fast-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const { ok, section, done } = require('./lib/src-kit').suite('Faster job photos');
const { read, sliceFn } = require('./lib/src-kit');
const F = require('../docs/pro/js/photo-fast.js');

const DAMAGE = ['Hail', 'Wind', 'Impact', 'Wear', 'Leak', 'Missing Shingles', 'Lifted', 'Cracked', 'Granule Loss', 'Flashing'];
const HOME = { lat: 40, lng: -83 };
const north = (m) => ({ lat: 40 + m / 111195, lng: -83 });
const canonWin = {}; vm.runInNewContext(read('docs/pro/js/photo-damage-types.js'), { window: canonWin });
const CANON = canonWin.NBD_PHOTO_DAMAGE;

// photo-engine.js whole, with Firebase swapped out. `fast`: what window.NBDPhotoFast is.
function engine(fast) {
  const src = read('docs/pro/js/photo-engine.js').replace(/await import\(\s*'\/assets\/vendor\/firebase\/[^']+\/firebase-(\w+)\.js'\s*\)/g, "await __fb('$1')");
  const rows = [], docs = [];
  let n = 0;
  const fb = {
    storage: { ref: (_s, p) => p, uploadBytes: async () => {}, getDownloadURL: async (p) => 'https://pics.test/' + p },
    firestore: { doc: (_d, c, id) => c + '/' + id, serverTimestamp: () => 0, getDoc: async () => ({ exists: () => false }), setDoc: async (r, d) => { docs.push(d); }, updateDoc: async () => {} },
    functions: { getFunctions: () => ({}), httpsCallable: () => async () => ({ data: {} }) },
  };
  const win = {
    __fb: async (k) => fb[k], console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Blob, URL,
    localStorage: { getItem: () => null, setItem() {} }, navigator: { onLine: true },
    document: { addEventListener() {}, getElementById: () => null, head: { appendChild() {} }, body: { appendChild() {} },
      createElement: () => ({ style: {}, classList: { add() {} }, getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb(new Blob(['x'])) }) },
    FileReader: function () { this.readAsDataURL = () => setTimeout(() => this.onload({ target: { result: 'x' } }), 0); },
    Image: function () { const me = this; Object.defineProperty(this, 'src', { set() { setTimeout(() => me.onload(), 0); } }); },
    addEventListener() {}, showToast() {}, _storage: {}, _db: {}, _auth: {}, _user: { uid: 'u1' }, _userClaims: { companyId: 'c1' },
    _leads: [{ id: 'pat', stage: 'inspected', lat: 40, lng: -83 }], NBD_PHOTO_DAMAGE: CANON, NBDPhotoFast: fast,
    NBDPhotoQueueStore: { MAX_ITEMS: 80, available: async () => true, count: async () => rows.length, all: async () => rows.slice(),
      add: async (it) => { rows.push(Object.assign({}, it, { id: ++n, capture: JSON.parse(JSON.stringify(it.capture)) })); return n; },
      remove: async (id) => { rows.splice(rows.findIndex((r) => r.id === id), 1); return true; } },
  };
  win.window = win;
  vm.runInNewContext(src, win);
  return { PE: win.PhotoEngine, rows, docs, idle: async () => { for (let i = 0; i < 100 && rows.length; i++) await new Promise((r) => setTimeout(r, 5)); } };
}
const GEO = engine().PE._capture;
const fastOn = { on: () => true, damageOf: (t, l) => F.damageOf(t, l, CANON) };

(async () => {
  section('The GPS pill');
  ok('a close reading is good, 25 m included', F.gpsState({ accuracy: 8 }) === 'good' && F.gpsState({ accuracy: 25 }) === 'good');
  ok('a loose one, or one that does not say how close it is, is weak', F.gpsState({ accuracy: 26 }) === 'weak' && F.gpsState({ accuracy: 900 }) === 'weak' && F.gpsState({}) === 'weak');
  ok('no reading is off', F.gpsState(null) === 'off' && F.gpsState(undefined) === 'off');

  section('The job near you');
  const at = (id, m, more) => Object.assign({ id }, north(m), more);
  const leads = [at('two', 60), at('one', 10), at('edge', 149), at('past', 152), at('gone', 5, { deleted: true }), at('door', 5, { isProspect: true }), { id: 'nopin' }, { id: 'zero', lat: 0, lng: 0 }, { id: 'words', lat: '', lng: '' }, null];
  const near = F.nearJobs(leads, Object.assign({ accuracy: 10 }, HOME), GEO);
  ok('nearest first, both neighbours listed, nothing past 150 m, no deleted, door-knock or unpinned record', near.map((x) => x.lead.id).join() === 'one,two,edge', near.map((x) => x.lead.id).join());
  ok('a reading too vague to tell one house from the next lists nobody', F.nearJobs(leads, Object.assign({ accuracy: 151 }, HOME), GEO).length === 0);
  ok('no reading or no customers lists nobody', F.nearJobs(leads, null, GEO).length === 0 && F.nearJobs(undefined, HOME, GEO).length === 0);
  ok('at most five', F.nearJobs([1, 2, 3, 4, 5, 6, 7].map((i) => at('j' + i, i)), HOME, GEO).length === 5);

  section('Photos picked from the phone');
  const files = ['dog', 'roof1', 'shot', 'beach', 'roof2', 'badgps'];
  const rows = F.sortPhotos(files, [north(5000), north(30), null, north(90000), north(5), { lat: 0, lng: 0 }], HOME, GEO);
  ok('at the job first in the phone\'s own order, then away with the nearest first, then no location', rows.map((r) => r.file).join() === 'roof1,roof2,dog,beach,shot,badgps', rows.map((r) => r.file).join());
  ok('only the ones at the job start ticked', rows.filter((r) => r.on).map((r) => r.file).join() === 'roof1,roof2');
  ok('every photo picked is on the list', rows.length === files.length);
  ok('200 m is at the job, 210 m is not', F.sortPhotos(['a', 'b'], [north(199), north(210)], HOME, GEO).map((r) => r.kind).join() === 'near,far');
  ok('each says how far, in feet then miles', F.saysOf(rows[0]) === 'At the job, 100 ft' && F.saysOf(rows[2]) === '3.1 mi from the job' && F.saysOf(rows[3]) === '56 mi from the job' && F.saysOf(rows[4]) === 'No location on this photo', rows.map(F.saysOf).join(' | '));

  section('What a pick is saved as');
  ok('tags are spelled as the Review & Tag sheet spells them', F.tagOf('Front Slope') === 'front_slope' && F.tagOf('Granule Loss') === 'granule_loss');
  const dmg = (l) => F.damageOf([F.tagOf('Ridge'), F.tagOf(l)], DAMAGE, CANON);
  ok('damage goes to the shared damage list, whatever the tag is called', DAMAGE.map(dmg).join() === 'hail,wind,,wear,leak,missing_shingle,lifted_shingle,,granular_loss,flashing', DAMAGE.map(dmg).join());
  ok('a place is never a damage: gutter as a location stays a location', F.damageOf(['gutter'], DAMAGE, CANON) === '' && F.damageOf([], DAMAGE, CANON) === '' && F.damageOf(['hail'], DAMAGE, undefined) === '');

  section('Through the real camera save and queue');
  const part = { tags: ['front_slope', 'hail'], location: 'Front Slope' };
  const E = engine(fastOn);
  await E.PE._burst.saveBurstShot(new Blob(['x']), 'pat', null, part);
  await E.PE._burst.saveBurstShot(new Blob(['x']), 'pat', null, part);
  await E.PE._burst.saveBurstShot(new Blob(['x']), 'pat', null, null);
  await E.idle();
  const [a, b, c] = E.docs;
  ok('two shots with the same picks both carry them, in the fields photos already have', [a, b].every((d) => d.tags.join() === 'front_slope,hail' && d.location === 'Front Slope' && d.damageType === 'hail'));
  ok('with the picks cleared the next shot carries none', c.tags.length === 0 && c.location === '' && !('damageType' in c));
  const G = engine();
  await G.PE._burst.saveBurstShot(new Blob(['x']), 'pat', null, part);
  await G.idle();
  ok('switch off: a photo is saved with the fields it had before', !('damageType' in G.docs[0]) && Object.keys(G.docs[0]).join() === Object.keys(c).join());
  const O = engine(Object.assign({}, fastOn, { on: () => false }));
  await O.PE._burst.saveBurstShot(new Blob(['x']), 'pat', null, part);
  await O.idle();
  ok('the switch turned off while the page is open: the same', !('damageType' in O.docs[0]));

  section('Where it hooks in');
  // The customer page's picker, run as written.
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  const pick = async (win, list) => { const got = []; const w = Object.assign({}, win); new Function('window', 'addFilesToQueue', 'const f=' + sliceFn(boot, 'handleFileSelect').replace(/^.*?(async function|function)/, '$1') + ';window.f=f;')(w, (f) => got.push(f)); const input = { files: list, value: 'x' }; const p = w.f({ target: input }); const now = got.length; await p; return { got, now, input }; };
  let asked = [];
  const loader = { load: async (s) => { asked.push(s); } };
  let r = await pick({ NBDFlags: { enabled: () => false }, ScriptLoader: loader }, ['a', 'b']);
  ok('customer page, switch off: the files go to the queue at once and nothing is fetched', r.now === 1 && r.got[0].join() === 'a,b' && r.input.value === '' && !asked.length);
  r = await pick({ NBDFlags: { enabled: (n) => n === 'fasterPhotos' }, ScriptLoader: loader, _currentLead: HOME, NBDPhotoFast: { choose: async (f, l) => (l === HOME ? ['b'] : f) } }, ['a', 'b']);
  ok('switch on: what the person kept goes to the queue', asked.length === 1 && /photo-fast\.js/.test(asked[0]) && r.got.length === 1 && r.got[0].join() === 'b');
  r = await pick({ NBDFlags: { enabled: () => true }, ScriptLoader: loader }, ['a', 'b']);
  ok('switch on but the file did not load: every photo still goes in', r.got[0].join() === 'a,b');
  ok('the photo\'s location is never written here: this file has no way to save', !/setDoc|updateDoc|addDoc|localStorage|indexedDB|fetch\(/.test(read('docs/pro/js/photo-fast.js')));
  done();
})();
