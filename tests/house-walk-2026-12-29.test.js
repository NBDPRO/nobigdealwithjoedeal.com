#!/usr/bin/env node
/*
 * house-walk-2026-12-29.test.js: the guided walk around the house (flag guidedHouseWalk, off): its stops, which jobs
 * start it and which get the gutter close-ups, the level, the drawings, and the walk itself over the camera: where it
 * picks up again, skipping, leaving for the plain camera, and what is saved. The real files run in a vm over a small
 * DOM; every job, photo and person is made up. Run: node tests/house-walk-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const { read, suite, makeDom, click, sliceFn } = require('./lib/src-kit');
const { ok, section, done } = suite('Guided walk around the house');
const D = require('../docs/pro/js/photo-lists-data.js'), W = require('../docs/pro/js/house-walk.js');
const JS = 'docs/pro/js/';
const tick = async (n) => { for (let i = 0; i < (n || 6); i++) await new Promise((r) => setImmediate(r)); };
const EIGHT = 'house_front,corner_front_right,side_right,corner_back_right,side_back,corner_back_left,side_left,corner_front_left';

section('The stops');
ok('eight around the outside, in walking order', W.STOPS.filter((s) => !s.gutter).map((s) => s.id).join() === EIGHT);
ok('one gutter close-up a side, taken while standing there', W.STOPS.filter((s) => s.gutter).map((s) => s.id).join() === 'gutter_front,gutter_right,gutter_back,gutter_left' && W.STOPS.every((s, i) => !s.gutter || W.STOPS[i - 1].at.some((v, k) => v === s.at[k])));
ok('each has a short plain instruction', W.STOPS.every((s) => /\.$/.test(s.tip) && s.tip.length < 90 && s.label));
const words = JSON.stringify(W.STOPS.map((s) => [s.label, s.tip, s.loc, s.no]));
ok('no stop names a cause, a condition, an insurance word or a price', !/\b(damage\w*|hail|wind|storm|claim\w*|insur\w*|adjuster|warrant\w*|match\w*|inspect\w*)\b|\$/i.test(words));
ok('the reasons to skip are the photo lists\' own', W.STOPS.every((s) => D.reasonsFor(s).slice(1).join('|') === D.reasonsFor(D.partOf('ridge')).slice(1).join('|')) && D.reasonsFor(W.stopOf('side_left'))[0] === D.partOf('garage').no);

section('What a photo is saved with');
ok('its side as a tag and as its location; a gutter also counts as a gutter, a side as one of the four sides', JSON.stringify(W.partOf('gutter_left')) === '{"id":"gutter_left","tags":["gutter_left","gutter"],"location":"Left Gutter"}' && W.partOf('side_back').tags.join() === 'side_back,sides_all' && W.partOf('corner_back_left').tags.join() === 'corner_back_left');
ok('the front is the front every other list already uses', W.partOf('house_front').location === D.partOf('house_front').label && D.shows({ location: 'Front of House' }, 'house_front'));
ok('no two stops share a tag or a location, so before and after pictures pair by side', new Set(W.STOPS.map((s) => s.id)).size === 12 && new Set(W.STOPS.map((s) => s.loc)).size === 12);
const all = W.STOPS.map((s) => ({ tags: W.partOf(s.id).tags })), storm = D.shotsOf('storm');
ok('a finished walk fills the storm list\'s front, four sides and gutter, and ticks nothing on a slope', (() => { const c = D.tally(all, 0, storm); return c.sides_all === 4 && c.house_front === 1 && c.gutter === 4 && !c.front_slope && !c.right_slope && !c.downspout; })());

section('Which jobs');
const kind = (l, t) => { const k = W.kindOf(l, t); return (k.auto ? 'auto' : 'button') + (k.gutters ? '+gutters' : ''); };
ok('siding starts by itself, with the gutters', kind({ stage: 'new', trades: ['siding'] }) === 'auto+gutters' && kind({ trades: ['Siding', 'roofing'] }) === 'auto+gutters');
ok('so does any job with two trades', kind({ trades: ['roofing', 'windows_doors'] }) === 'auto' && kind({ trades: ['roofing', 'gutters'] }) === 'auto+gutters');
ok('one trade written two ways is one trade', kind({ trades: ['roof', 'roofing'] }) === 'button');
ok('everything else gets the button', kind({ trades: ['roofing'] }) === 'button' && kind({}) === 'button' && kind(null) === 'button' && kind({ trades: ['gutters'] }) === 'button+gutters');
ok('storm: a claim, before and after it is signed, or the cause on the lead', ['claim_filed', 'contract_signed'].every((stage) => kind({ stage, jobType: 'insurance', trades: ['roofing'] }) === 'button+gutters') && kind({ stage: 'claim_filed' }) === 'button+gutters' && kind({ lossCause: 'hail' }) === 'button+gutters' && kind({ lossCause: 'age_wear' }) === 'button');
ok('the templates on the estimate count too, and one that is neither does not', kind({}, ['jt_ex_siding_whole_house']) === 'auto+gutters' && kind({ trades: ['roofing'] }, ['jt_gi_k5_seamless_full']) === 'auto+gutters' && kind({ trades: ['roofing'] }, ['jt_fr_asphalt_best']) === 'button' && kind({ trades: ['gutters'] }, ['jt_unknown_thing', '', null]) === 'button+gutters');
ok('8 shots, or 12', W.shotsFor({ trades: ['roofing'] }).map((s) => s.id).join() === EIGHT && W.shotsFor({ trades: ['siding'] }).length === 12);

section('The level');
/** The two angles a phone reports when it is held upright, then turned clockwise by `turn` and tipped up by `up`. */
const held = (turn, up) => {
  const r = (d) => d * Math.PI / 180, z = -Math.sin(r(up)), k = Math.cos(r(up)), x = -Math.sin(r(turn)) * k, y = Math.cos(r(turn)) * k;
  const b = Math.asin(y), cb = Math.cos(b);
  return W.levelOf(b * 180 / Math.PI, cb < 1e-9 ? 0 : Math.atan2(-x / cb, z / cb) * 180 / Math.PI);
};
ok('straight up is level, and so is held sideways either way', [0, 90, -90].every((t) => held(t, 0).words === 'Level' && held(t, 20).words === 'Level'));
ok('turned too far right: turn it left, and the other way', held(8, 0).words === 'Turn the phone a little left' && held(-8, 10).words === 'Turn the phone a little right' && held(98, 0).words === 'Turn the phone a little left' && Math.round(held(-8, 0).turn) === 8);
ok('a degree or two is level', held(1.5, 5).level && !held(4, 5).level);
ok('pointed at the sky or the ground, or no reading: it says nothing', held(5, 75) === null && held(5, -75) === null && W.levelOf(null, null) === null && W.levelOf(undefined, 3) === null && W.levelOf(NaN, 3) === null);

section('The drawings');
ok('every stop has an outline; the two corners on each side of a gable are mirrored', W.STOPS.every((s) => /<path class="hw-line"/.test(W.outline(s.id))) && W.outline('') === '' && /scale\(-1 1\)/.test(W.outline('corner_front_left')) && /scale\(-1 1\)/.test(W.outline('corner_back_right')) && !/scale/.test(W.outline('corner_front_right')));
const rows = W.STOPS.map((s) => ({ id: s.id, done: s.id === 'house_front', off: s.id === 'side_left' }));
const plan = W.plan('side_right', rows);
ok('the plan: one place to stand, one done, one skipped, the front marked', (plan.match(/hw-here/g) || []).length === 1 && /hw-here" cx="107" cy="60"/.test(plan) && (plan.match(/is-done/g) || []).length === 1 && (plan.match(/is-off/g) || []).length === 1 && (plan.match(/class="hw-dot/g) || []).length === 11 && />Front</.test(plan));
ok('no inline style or handler in either', !/style=|\son\w+=/.test(plan + W.STOPS.map((s) => W.outline(s.id)).join('')));

// ── the walk itself ───────────────────────────────────────────────────
function world(o) {
  const dom = makeDom(), w = { document: dom.document, console: { warn() {}, error: console.error, log() {} }, Date, Promise, JSON, Math, on: {}, timers: [], writes: [], toasts: [], cams: [], queue: o.queue || [], store: o.store || {} };
  w.window = w; w.setTimeout = (f) => { w.timers.push(f); return w.timers.length; }; w.clearTimeout = () => {};
  w.addEventListener = (t, f) => { (w.on[t] = w.on[t] || []).push(f); };
  w.removeEventListener = (t, f) => { w.on[t] = (w.on[t] || []).filter((x) => x !== f); };
  w.CustomEvent = function (type) { this.type = type; };
  w.localStorage = { getItem: (k) => (k in w.store ? w.store[k] : null), setItem: (k, v) => { w.store[k] = String(v); } };
  w._user = { uid: 'rep' }; w._userClaims = Object.assign({ companyId: 'co' }, o.claims); w.db = {};
  w._leads = [Object.assign({ id: 'pat', firstName: 'Pat', lastName: 'Example', stage: 'new', trades: ['siding'] }, o.lead)];
  w._photoCache = { pat: o.photos || [] };
  w.showToast = (m) => w.toasts.push(m); w.nbdConfirm = async () => true;
  w.NBDFlags = { enabled: (n) => (o.flags || ['guidedHouseWalk']).includes(n) };
  w.doc = (db, ...p) => p.join('/');
  w.updateDoc = async (r, d) => { w.writes.push([r, JSON.parse(JSON.stringify(d))]); };
  w.NBDPhotoQueueStore = { count: async () => w.queue.length, all: async () => w.queue.slice() };
  if (o.cache) w.NBDPhotoCache = o.cache;
  w.CustomerPhotoHub = { refresh() {} };
  if (o.tilt) w.DeviceOrientationEvent = o.tilt;
  const guard = /if \((!guide && window\.NBDRoofCheck[^\n]+)\) return;\n/.exec(read(JS + 'photo-engine.js'))[1];
  w.PhotoEngine = { _burst: { saveFallbackFiles: async (f) => ({ held: f.length }) },
    openCamera(leadId, guide) {
      if (vm.runInContext('(function (leadId, guide) { return ' + guard + '; })', w)(leadId, guide)) return;
      w.guide = guide || null; w.cams.push(guide ? guide.part().id : 'plain');
      const m = dom.document.createElement('div'); m.innerHTML = '<div class="pe-cam-viewfinder"></div><button id="cam-back-btn"></button>';
      dom.document.body.appendChild(m);
      w.back = () => { m.remove(); if (guide) guide.done(); };
      m.querySelector('#cam-back-btn').click = w.back;
      if (guide) guide.mount(m);
    } };
  vm.createContext(w);
  (o.files || ['photo-lists-data.js', 'house-walk.js', 'roof-check-photos.js']).forEach((f) => vm.runInContext(read(JS + f), w, { filename: f }));
  w.q = (s) => dom.document.querySelector(s);
  w.press = async (el) => { if (!el) throw new Error('nothing to press'); click(dom, el); await tick(); };
  w.cam = (a) => w.q('.rc-cam').querySelector('[data-rc-cam="' + a + '"]');
  w.take = async () => { w.PhotoEngine.openCamera('pat'); await tick(); };   // the Take photo button
  w.saved = () => ((w._leads[0].photoLists || {}).j1 || {}).house_walk || {};
  return w;
}
const P = (id, x) => Object.assign({ id: 'p_' + id, leadId: 'pat', tags: [id], createdAt: '2026-01-05' }, x);

(async () => {
  section('Off, or not for this person');
  let w = world({ flags: [] }); await w.take();
  ok('flag off: Take photo is the plain camera and the Photos tab has no card', w.cams.join() === 'plain' && w.NBDRoofCheck.card('pat') === '');
  w = world({ flags: ['roofCheckPhotos'], photos: [P('ridge')] });
  ok('the roof check switch alone still shows only the roof check', !/Walk around/.test(w.NBDRoofCheck.card('pat')) && /1 of 24 parts/.test(w.NBDRoofCheck.card('pat')));
  w = world({ claims: { role: 'viewer' } }); await w.take();
  ok('a viewer never gets it', w.cams.join() === 'plain' && w.NBDRoofCheck.card('pat') === '');
  const dark = read(JS + 'dark-features.js');
  ok('one flag, one bundle, nothing fetched without it', /guidedHouseWalk: 'housewalk'/.test(dark) && !/house-walk/.test(read('docs/pro/dashboard.html') + read('docs/pro/customer.html') + read(JS + 'script-loader.js')));
  const open = sliceFn(read(JS + 'photo-engine.js'), 'openCamera');
  ok('the camera asks before it does anything else', open.indexOf('takeOver(leadId)') !== -1 && open.indexOf('takeOver(leadId)') < open.indexOf('state.currentLeadId = leadId'));

  section('Starting');
  w = world({}); await w.take();
  ok('a siding job: Take photo opens the walk at the front', w.cams.join() === 'house_front' && /Front of house/.test(w.q('.rc-cam').textContent) && /stop 1 of 12/.test(w.q('.rc-cam').textContent));
  ok('with the outline over the picture and the plan beside the words', /hw-line/.test(w.q('.hw-over').innerHTML) && /hw-plan/.test(w.q('.rc-cam').innerHTML));
  w = world({ lead: { trades: ['roofing'] } }); await w.take();
  ok('a roof job: Take photo is the plain camera, and the card has the button', w.cams.join() === 'plain' && /0 of 8 shots/.test(w.NBDRoofCheck.card('pat')) && /Start the walk/.test(w.NBDRoofCheck.card('pat')) && !/Roof check photos/.test(w.NBDRoofCheck.card('pat')));
  await w.NBDRoofCheck.walk('pat'); await tick();
  ok('the button starts it, without the plain camera button', w.cams.join() === 'plain,house_front' && !w.cam('plain'));

  section('Coming back');
  w = world({ photos: [P('x', { tags: [], location: 'Front of House' }), P('gutter_front'), P('corner_front_right'), P('side_right', { deleted: true })], queue: [Object.assign(P('side_right'), { uid: 'rep', timestamp: Date.parse('2026-01-06') })] });
  await w.take();
  ok('it opens at the first stop with no photo: on the job, or still on this phone', w.cams.join() === 'gutter_right', w.cams.join());
  w.queue.push({ leadId: 'pat', uid: 'rep', tags: w.guide.part().tags, timestamp: Date.now() - 1 });   // the engine holds it on the phone first
  w.guide.shot(w.guide.part()); await tick();
  ok('a shot ticks the stop and nothing moves by itself', /✓ 1 photo/.test(w.q('.rc-cam').textContent) && w.guide.part().id === 'gutter_right' && !w.writes.length);
  await w.press(w.cam('next'));
  ok('Next is the next stop, with its own outline', w.guide.part().id === 'corner_back_right' && /scale\(-1 1\)/.test(w.q('.hw-over').innerHTML));
  await w.press(w.cam('ask')); await w.press(w.cam('why'));
  ok('Skip takes a reason, saves it on this job, and moves on', w.writes.length === 1 && w.writes[0][0] === 'leads/pat' && Object.keys(w.writes[0][1]).join() === 'photoLists.j1.house_walk' && w.saved().skip.corner_back_right === true && w.saved().why.corner_back_right === 'None here' && !w.saved().shots && w.guide.part().id === 'side_back');
  w.back(); await tick();
  ok('left midway: the drawings go, and the card says what is next', !w.q('.hw-over') && /Next: Back of house/.test(w.NBDRoofCheck.card('pat')) && /Keep going/.test(w.NBDRoofCheck.card('pat')) && /5 of 11 shots/.test(w.NBDRoofCheck.card('pat')), w.NBDRoofCheck.card('pat'));
  await w.take();
  ok('Take photo again picks up there', w.cams.slice(-1)[0] === 'side_back');

  section('Not in the way');
  await w.press(w.cam('plain'));
  ok('"Just take photos" is the plain camera', w.cams.slice(-1)[0] === 'plain' && !w.q('.rc-cam'));
  w.back(); await w.take();
  ok('and it stays plain for the day on that job, after a reload too', w.cams.slice(-1)[0] === 'plain' && (() => { const v = world({ store: w.store }); v.PhotoEngine.openCamera('pat'); return v.cams.join() === 'plain'; })());
  const old = { nbd_house_walk_rest: JSON.stringify({ day: 'Mon Jan 01 2001', jobs: ['pat/'] }) };
  w = world({ store: old }); await w.take();
  ok('tomorrow it offers the walk again', w.cams.join() === 'house_front');
  w = world({ photos: W.STOPS.map((s) => P(s.id)) }); await w.take();
  ok('every stop done: Take photo is the plain camera', w.cams.join() === 'plain' && /Every side is taken or skipped/.test(w.NBDRoofCheck.card('pat')) && !/Start the walk|Keep going/.test(w.NBDRoofCheck.card('pat')), w.cams.join() + w.NBDRoofCheck.card('pat'));
  await w.NBDRoofCheck.open('pat', 'house_walk'); await tick();
  ok('the shots, with no other list\'s buttons', w.document.querySelectorAll('[data-rc-part]').length === 12 && !w.q('.rc-chip') && w.q('.rc-title').textContent === 'Walk around the house');
  await w.press(w.q('[data-rc="new"]'));
  ok('a new walk: every photo stays, the count starts over, and it opens by itself again', w._photoCache.pat.length === 12 && !!w.saved().since && /0 of 12/.test(w.q('.rc-sum').textContent) && !w.saved().shots);
  await w.take();
  ok('from the front', w.cams.slice(-1)[0] === 'house_front');
  w = world({ photos: [P('house_front', { jobId: 'j9' })], lead: { activeJobId: 'j2' } }); await w.take();
  ok('photos from this customer\'s other job do not count on this one', w.cams.join() === 'house_front');

  section('No signal, no camera');
  let read1 = 0;
  w = world({ cache: { isLoaded: () => false, ensure: () => { read1++; return new Promise(() => {}); } } });
  w.PhotoEngine.openCamera('pat'); w.PhotoEngine.openCamera('pat'); await tick();
  ok('the photos on the job are still loading: a second tap opens nothing twice', !w.cams.length && read1 === 1);
  w.timers.forEach((f) => f()); await tick();
  ok('then it opens anyway, and does not call an earlier photo missing', w.cams.join() === 'house_front' && /Earlier photos not loaded/.test(w.q('.rc-cam').textContent));
  const engine = read(JS + 'photo-engine.js');
  ok('camera refused on a walk that started by itself: the picked photo is a plain one, not filed as the front', w.guide.auto === true && /const named = g && !g\.auto, part = named \? g\.part\(\) : null;/.test(engine) && /if \(named\) g\.shot\(part, r\.held\)/.test(engine));

  section('The level, on the phone');
  w = world({ tilt: function () {} }); await w.take();
  const bar = () => w.q('.hw-level');
  ok('no iPhone question where none is needed, and nothing shown before a reading', !w.cam('level') && w.on.deviceorientation.length === 1 && bar().hasAttribute('hidden'));
  w.on.deviceorientation[0]({ beta: 88, gamma: 0 });
  ok('a reading shows it', bar().hidden === false && /Level/.test(bar().textContent));
  w.on.deviceorientation[0]({ beta: null, gamma: null });
  ok('a phone with no sensor shows nothing', bar().hidden === true);
  w.back();
  ok('closing the camera stops listening', w.on.deviceorientation.length === 0);
  for (const [answer, n] of [['granted', 1], ['denied', 0]]) {
    let asks = 0; const T = function () {}; T.requestPermission = async () => { asks++; return answer; };
    w = world({ tilt: T }); await w.take();
    ok('iPhone: not asked until the button is tapped', asks === 0 && !(w.on.deviceorientation || []).length && !!w.cam('level'));
    await w.press(w.cam('level'));
    ok('iPhone, ' + answer + ': ' + (n ? 'the level listens' : 'the walk goes on without it') + ', and the button goes', asks === 1 && (w.on.deviceorientation || []).length === n && !w.cam('level') && w.guide.part().id === 'house_front');
  }
  ok('nothing says which way the camera points', !/compass|heading|\balpha\b|north/i.test(read(JS + 'house-walk.js').replace(/\/\*[\s\S]*?\*\//, '')));

  section('Beside the six lists');
  w = world({ flags: ['guidedHouseWalk', 'jobPhotoLists'], files: ['photo-lists-data.js', 'house-walk.js', 'photo-lists-settings.js', 'roof-check-photos.js'] });
  let card = w.NBDRoofCheck.card('pat');
  ok('two cards: the job\'s list, and the walk', /Roof check photos/.test(card) && /Walk around the house/.test(card) && (card.match(/data-rc="pick"/g) || []).length === 6);
  await w.NBDRoofCheck.open('pat'); await tick();
  ok('the list opens as the list', w.q('.rc-title').textContent === 'Roof check photos' && !!w.q('.rc-chip'));
  ok('the walk is not one of the lists a company edits or a report prints', !D.listOf(W.ID) && !D.notTaken({ photoLists: { j1: { house_walk: { skip: { side_left: true }, why: { side_left: 'None here' } } } } }, []).length);
  done();
})().catch((e) => { console.error(e); process.exit(1); });
