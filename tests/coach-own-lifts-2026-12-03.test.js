/**
 * tests/coach-own-lifts-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 4 (coach-13): his own lifts in full. Each one can carry the muscles it works (mainly / also),
 * how-to steps, a how-to link (https only) and a photo kept on this phone, edited on their own screen from Settings and shown in
 * the same "how to" panel as the built-in lifts. The pure rules (normCustom, normSteps, normLink, normPhoto, normPhotos,
 * customHow) are in workout-coach-logic.js; the screen is workout-coach.js. The quick add row and the lift's place in the
 * rotation are tests/coach-custom-exercises-2026-10-21.test.js.
 *
 * Run: node tests/coach-own-lifts-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const C = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'workout-coach-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;
const PHOTO = 'data:image/jpeg;base64,' + 'QUJD'.repeat(50);
const CUSTOM = 'nbd_ds_coach_custom', CXPHOTO = 'nbd_ds_coach_custom_photo';

(async () => {
  console.log('1. the rules');
  const n = C.normCustom([
    { name: 'Sled push', pattern: 'squat', equip: 'machine', primary: ['quads', 'hams', 'quads', 'neck', 'core', 'calves'], secondary: ['quads', 'calves', 'core'], steps: '1. Lean in\n\n- Drive   hard\n', link: ' https://youtu.be/abc ' },
    { name: 'Cable fly', pattern: 'chest_iso', equip: 'cable' },
  ]);
  ok('the details are kept, cleaned: no unknown or repeated muscle, three "mainly" at most, "also" never repeats a "mainly"',
    J(n[0].primary) === J(['quads', 'hams', 'core']) && J(n[0].secondary) === J(['calves']), J(n[0]));
  ok('steps lose their bullets, blank lines and extra spaces; the link is trimmed', J(n[0].steps) === J(['Lean in', 'Drive hard']) && n[0].link === 'https://youtu.be/abc', J(n[0]));
  ok('a lift with no details stores exactly the old shape', J(n[1]) === J({ id: 'my_cable_fly', name: 'Cable fly', pattern: 'chest_iso', equip: 'cable', compound: false }));
  ok('steps: eight at most, 160 characters each', C.normSteps(Array.from({ length: 12 }, () => 'x'.repeat(300))).length === 8 && C.normSteps(['x'.repeat(300)])[0].length === 160);
  ok('links: https only - http, javascript:, a user:password, a bare host, a space and a quote are all refused',
    C.normLink('http://x.com') === '' && C.normLink('javascript:alert(1)') === '' && C.normLink('https://u:p@x.com') === '' && C.normLink('https://localhost/x') === '' && C.normLink('https://x.com/a b') === '' && C.normLink('https://x.com/a"onmouseover=1') === '' && C.normLink('https://www.youtube.com/watch?v=a-B_1&t=30s') === 'https://www.youtube.com/watch?v=a-B_1&t=30s');
  ok('photos: a JPEG, PNG or WebP data URL under the cap; SVG, plain text and an oversize one are refused',
    C.normPhoto(PHOTO) === PHOTO && C.normPhoto('data:image/svg+xml;base64,QUJD') === '' && C.normPhoto('hello') === '' && C.normPhoto('data:image/png;base64,' + 'A'.repeat(C.CUSTOM_LIMITS.photo)) === '');
  ok('the photo map keeps only lifts that still exist', J(C.normPhotos({ my_sled_push: PHOTO, my_gone: PHOTO, my_cable_fly: 'junk' }, n)) === J({ my_sled_push: PHOTO }));
  ok('the how-to panel: his muscles, steps and link; nothing to show is null; a built-in lift is never his',
    J(C.customHow(n[0]).primary) === J(['quads', 'hams', 'core']) && C.customHow(n[0], PHOTO).imgs[0] === PHOTO && C.customHow(n[1]) === null && C.customHow({ id: 'bb_bench', steps: ['x'] }) === null);
  C.setCustomExercises([{ name: 'Hip thrust', pattern: 'squat', equip: 'barbell', primary: ['hams'] }]);
  ok('the muscle he picks first is the one the weekly balance counts (not the movement\'s)', C.BY_ID.my_hip_thrust.muscle === 'hams');
  C.setCustomExercises([]);

  console.log('2. a new lift with everything');
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-12-03' });
  let shrinkArg = null;
  h.sandbox.NBDCoachShrinkPhoto = (f) => { shrinkArg = f; return Promise.resolve(PHOTO); };
  h.click('settings-open');
  ok('Settings offers "Add one with muscles, steps, a link or a photo"', /data-coach-action="cx-open" data-id=""/.test(h.html()));
  h.field('cx', 0, 0, 'Landmine press', { k: 'name' });
  h.click('cx-open', { id: '' });
  let ed = K.parseTags(h.html());
  ok('the editor opens with the name typed in the quick row, nothing ticked, and no inline style',
    /New lift: Landmine press/.test(ed.$('.wc-title').text) && ed.$('#wcCxName').attrs.value === 'Landmine press' && ed.$$('[data-coach-action="cx-mus"][aria-pressed="true"]').length === 0 && ed.all.every((e) => !e.has('style')));
  h.click('cx-mus', { tier: 'secondary', g: 'triceps' });
  h.click('cx-mus', { tier: 'primary', g: 'shoulders' });
  h.click('cx-mus', { tier: 'primary', g: 'triceps' });
  ed = K.parseTags(h.html());
  ok('a muscle ticked under "Works mainly" leaves "Also works"', ed.$('[data-tier="primary"][data-g="triceps"]').attrs['aria-pressed'] === 'true' && ed.$('[data-tier="secondary"][data-g="triceps"]').attrs['aria-pressed'] === 'false');
  h.click('cx-mus', { tier: 'primary', g: 'chest' }); h.click('cx-mus', { tier: 'primary', g: 'core' });
  ok('a fourth "mainly" is refused in words', h.toasts.some((t) => /Up to 3/.test(t)) && K.parseTags(h.html()).$('[data-tier="primary"][data-g="core"]').attrs['aria-pressed'] === 'false');
  h.field('cxe', 0, 0, 'Brace\nPress up and across\n', { k: 'steps' });
  h.field('cxe', 0, 0, 'http://example.com/press', { k: 'link' });
  h.click('cx-save');
  ed = K.parseTags(h.html());
  ok('an http link is refused: an alert in words, the box marked, nothing saved',
    /https:\/\//.test((ed.$('[role="alert"]') || {}).text || '') && ed.$('#wcCxLink').attrs['aria-invalid'] === 'true' && !h.store.get(CUSTOM));
  h.field('cxe', 0, 0, 'https://example.com/press', { k: 'link' });
  h.fire('change', { type: 'change', target: { value: '', files: [{ type: 'text/plain', size: 10 }], dataset: { coachField: 'cx-photo' } } });
  ok('a file that is not a picture is refused', /not a picture/.test(h.html()) && shrinkArg === null);
  const pic = { type: 'image/jpeg', size: 3000000 };
  h.fire('change', { type: 'change', target: { value: 'IMG_1.jpg', files: [pic], dataset: { coachField: 'cx-photo' } } });
  await new Promise((r) => setImmediate(r));
  ed = K.parseTags(h.html());
  ok('a picture is shrunk on the phone, then shown in the editor', shrinkArg === pic && ed.$('figure img').attrs.src === PHOTO && /Remove the photo/.test(h.html()));
  h.click('cx-save');
  const saved = JSON.parse(h.store.get(CUSTOM) || '[]');
  ok('Save stores the lift with its muscles, steps and link', saved.length === 1 && saved[0].id === 'my_landmine_press' && J(saved[0].primary) === J(['shoulders', 'triceps', 'chest'])
    && J(saved[0].steps) === J(['Brace', 'Press up and across']) && saved[0].link === 'https://example.com/press', J(saved));
  ok('...and the photo apart from it, on this phone only (the synced list carries no picture)', J(JSON.parse(h.store.get(CXPHOTO))) === J({ my_landmine_press: PHOTO }) && h.store.get(CUSTOM).indexOf('data:image') === -1);
  ok('back in Settings it is listed with its how-to and an Edit button', !/wc-cx-ed/.test(h.html()) && /Landmine press<\/b>[^<]*has a how-to/.test(h.html()) && /data-coach-action="cx-open" data-id="my_landmine_press"/.test(h.html()) && h.toasts.some((t) => /Saved Landmine press/.test(t)));

  console.log('3. editing it');
  C.setCustomExercises([]);
  h.click('cx-open', { id: 'my_landmine_press' });
  ed = K.parseTags(h.html());
  ok('Edit opens it as saved: muscles ticked, steps a line each, the link and the photo', ed.$('[data-tier="primary"][data-g="shoulders"]').attrs['aria-pressed'] === 'true'
    && ed.$('#wcCxSteps').text === 'Brace\nPress up and across' && ed.$('#wcCxLink').attrs.value === 'https://example.com/press' && ed.$('figure img').attrs.src === PHOTO);
  h.field('cxe', 0, 0, 'Landmine press (1 arm)', { k: 'name' });
  h.click('cx-photo-del');
  h.click('cx-save');
  const again = JSON.parse(h.store.get(CUSTOM));
  ok('a new name keeps the same lift (its id, so its history and routines still point at it)', again.length === 1 && again[0].id === 'my_landmine_press' && again[0].name === 'Landmine press (1 arm)', J(again));
  ok('removing the photo removes it from the phone', J(JSON.parse(h.store.get(CXPHOTO))) === J({}));
  h.field('cx', 0, 0, 'Cable fly', { k: 'name' }); h.click('custom-add');
  h.click('cx-open', { id: 'my_cable_fly' });
  h.field('cxe', 0, 0, 'landmine PRESS (1 arm)', { k: 'name' });
  h.click('cx-save');
  ok('renaming onto another of his lifts is refused', /already have a lift called/.test(h.html()) && JSON.parse(h.store.get(CUSTOM)).map((c) => c.name).join() === 'Landmine press (1 arm),Cable fly');
  h.click('cx-cancel');
  ok('Cancel closes the editor and leaves both lifts as they were', !/wc-cx-ed/.test(h.html()) && /<b>Cable fly<\/b>/.test(h.html()) && JSON.parse(h.store.get(CUSTOM)).map((c) => c.name).join() === 'Landmine press (1 arm),Cable fly');

  console.log('4. in a workout');
  const seed = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-12-03' });
  seed.click('start');
  const liveW = seed.live();
  liveW.exercises[0] = Object.assign({}, liveW.exercises[0], { exId: 'my_landmine_press', name: 'Landmine press (1 arm)' });
  const lifts = [{ id: 'my_landmine_press', name: 'Landmine press (1 arm)', pattern: 'v_push', equip: 'barbell', compound: true, primary: ['shoulders'], steps: ['Brace', 'Press'], link: 'https://example.com/press' }];
  const w = makeHarness({ load: ['coach-media-logic.js'], storage: { nbd_ds_workouts: [], nbd_ds_coach_live: liveW, [CUSTOM]: lifts, [CXPHOTO]: { my_landmine_press: PHOTO } }, today: '2026-12-03' });
  w.click('open');
  ok('his lift shows his photo as its thumbnail', new RegExp('data-coach-action="how"[^>]*data-ex="my_landmine_press"').test(w.html()) && w.html().indexOf('src="' + PHOTO + '"') > -1);
  w.click('how', { i: 0, ex: 'my_landmine_press' });
  const how = K.parseTags(w.html());
  ok('tapped, it opens his photo, the body map with his muscles, his steps and his link (opened safely in a new tab)',
    /Your photo/.test(how.$('figcaption').text) && how.$$('li').map((x) => x.text).join('|') === 'Brace|Press' && /class="wc-how-map"><svg class="wcm"[^>]*Muscles worked: shoulders/.test(w.html())
    && how.$('.wc-how-link').attrs.href === 'https://example.com/press' && how.$('.wc-how-link').attrs.rel === 'noopener noreferrer' && how.$('.wc-how-link').attrs.target === '_blank');
  const noPic = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach_live: liveW, [CUSTOM]: lifts }, today: '2026-12-03' });
  noPic.click('open');
  ok('with steps but no photo, a "How" button stands in for the thumbnail', /class="wc-thumb wc-thumb-txt"[^>]*data-ex="my_landmine_press"[^>]*>How</.test(noPic.html()));
  const bare = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach_live: liveW, [CUSTOM]: [{ id: 'my_landmine_press', name: 'Landmine press (1 arm)', pattern: 'v_push', equip: 'barbell' }] }, today: '2026-12-03' });
  bare.click('open');
  ok('control: a lift of his with no details shows no how-to button', !/data-ex="my_landmine_press"/.test(bare.html()));

  console.log('5. removing it');
  w.click('close'); w.click('settings-open');
  w.click('cx-open', { id: 'my_landmine_press' });
  w.click('cx-remove', { id: 'my_landmine_press' });
  ok('"Remove this lift" drops it and its photo', JSON.parse(w.store.get(CUSTOM)).length === 0 && J(JSON.parse(w.store.get(CXPHOTO))) === J({}) && !/wc-cx-ed/.test(w.html()));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
