#!/usr/bin/env node
/*
 * roof-check-photos-2026-12-28.test.js: the guided roof check list (flag roofCheckPhotos): which photo counts for
 * which part, what is missing, and what the camera saves with each shot. The screen has its own suite,
 * roof-check-photos-ui-2026-12-28.test.js, which needs a browser. Every photo is made up.
 * Run: node tests/roof-check-photos-2026-12-28.test.js
 */
'use strict';
const { ok, section, done } = require('./lib/src-kit').suite('Guided roof check photos, the rules');
const { read } = require('./lib/src-kit');
const R = require('../docs/pro/js/roof-check-photos.js');

const ids = R.PARTS.map((p) => p.id);
const photo = (tags, x) => Object.assign({ id: 'p' + Math.random(), tags, createdAt: '2027-03-10T15:00:00Z' }, x);
const all = () => ids.reduce((o, id) => { o[id] = 2; return o; }, {});

section('The list');
ok('every part has its own id, a name and a plain tip', new Set(ids).size === ids.length && R.PARTS.every((p) => /^[a-z_]+$/.test(p.id) && p.label && /\.$/.test(p.tip)));
ok('the four slopes each want two photos, everything else one', R.PARTS.filter((p) => p.need === 2).map((p) => p.id).join() === 'front_slope,back_slope,left_slope,right_slope' && R.PARTS.every((p) => p.need === 1 || p.need === 2));
const ENGINE = read('docs/pro/js/photo-engine.js');
const tags = /location: \{[\s\S]*?tags: \[([\s\S]*?)\]/.exec(ENGINE)[1].match(/[a-z_]+/g);
ok('every location tag the app already had is on the list, so older photos count', tags.length > 15 && tags.every((t) => ids.includes(t)), tags.filter((t) => !ids.includes(t)).join());
const REVIEW = /location: +\[\[([\s\S]*?)\]\]/.exec(read('docs/pro/js/pages/photo-review.js'))[1].split('],[').map((s) => s.split("'")[1]);
ok('every location Photo Review offers lands on a part, spelled the same way', REVIEW.length === 10 && REVIEW.every((l) => R.PARTS.some((p) => p.label === l)), REVIEW.filter((l) => !R.PARTS.some((p) => p.label === l)).join());
ok('no part, tip or button names a condition, a cause or an insurance word', !/\b(damage|hail|wind|storm|claim|insur|adjuster|warrant|worn|crack|missing shingle)/i.test(JSON.stringify(R.GROUPS)));

section('What counts');
ok('a photo with the tag counts', R.shows(photo(['ridge']), 'ridge') && !R.shows(photo(['ridge']), 'hip'));
ok('so does one with the location picked in Photo Review, however it is written', R.shows(photo([], { location: 'Back Slope' }), 'back_slope') && R.shows(photo(undefined, { location: 'back slope' }), 'back_slope') && R.shows(photo([], { location: 'Interior' }), 'interior_ceiling'));
ok('a guess the AI made does not', !R.shows(photo([], { inferredLocation: { label: 'Ridge' }, aiSuggestion: { area: 'ridge' } }), 'ridge'));
ok('no tags, no location, no photo: nothing counts and nothing throws', ids.every((id) => !R.shows({}, id) && !R.shows(null, id)) && !R.shows(photo(['ridge']), 'nope'));
const t = R.tally([photo(['front_slope', 'overview']), photo(['front_slope']), photo(['valley'], { deleted: true }), null, photo(['chimney', 'skylight'])]);
ok('photos are counted by part, a deleted one is not, and one photo can show two parts', t.front_slope === 2 && t.valley === 0 && t.chimney === 1 && t.skylight === 1);
ok('no photos at all is a zero for every part', ids.every((id) => R.tally(undefined)[id] === 0));
const old = photo(['ridge'], { createdAt: { seconds: 1700000000 } }), now = photo(['ridge'], { createdAt: {}, capturedAt: Date.parse('2027-03-10T15:00:00Z') });
ok('after a new check starts, only photos from then on count', R.tally([old, now], '2027-03-10T00:00:00Z').ridge === 1 && R.tally([old, now]).ridge === 2);
const late = photo(['ridge'], { createdAt: {}, capturedAt: Date.parse('2025-01-01'), deviceCapturedAt: Date.parse('2027-03-10T15:00:00Z') });
ok('a picture with an old date of its own counts by the day it reached the phone', R.tally([late], '2027-03-10T00:00:00Z').ridge === 1);

section('What is missing');
let v = R.build({}, {});
ok('a new job is missing every part', v.done === 0 && v.total === ids.length && v.missing.length === ids.length);
v = R.build({ front_slope: 1, back_slope: 2, ridge: 3 }, {});
const row = (id) => v.rows.find((r) => r.id === id);
ok('one photo of a slope is not enough, and it says so', row('front_slope').missing && R.statusOf(row('front_slope')) === '1 of 2');
ok('enough photos: done, with the count', row('back_slope').done && R.statusOf(row('back_slope')) === '2 photos' && R.statusOf(row('ridge')) === '3 photos');
ok('none yet reads Missing', R.statusOf(row('hip')) === 'Missing');
v = R.build({ ridge: 1, skylight: 1 }, { skip: { hip: true, skylight: true, house_front: true } });
ok('"Not on this roof" leaves the count', row('hip').off && !row('hip').missing && R.statusOf(row('hip')) === 'Not on this roof' && v.total === ids.length - 1);
ok('unless a photo shows it is there after all', !row('skylight').off && row('skylight').done);
ok('the front of the house cannot be skipped', row('house_front').missing);
v = R.build(all(), {});
ok('every part shot: nothing is missing', v.missing.length === 0 && v.done === v.total);
ok('odd counts and odd skips never throw', R.build({ ridge: -4, hip: 'x' }, { skip: { hip: 'yes' } }).missing.length === ids.length && R.build(null, null).total === ids.length);

section('What comes next');
v = R.build({ back_slope: 2 }, { skip: { left_slope: true } });
ok('next is the next one missing, past the done and the skipped', R.nextOf(v, 'front_slope') === 'right_slope');
ok('from the last it goes round to the top', R.nextOf(v, ids[ids.length - 1]) === 'house_front');
ok('nothing else missing: no next', R.nextOf(R.build(all(), {}), 'ridge') === '' && R.nextOf(R.build(Object.assign(all(), { ridge: 0 }), {}), 'ridge') === '');

section('The camera');
const cam = ENGINE.slice(ENGINE.indexOf('async function openCamera('), ENGINE.indexOf('// PREVIEW & TAGGING'));
ok('the part is read at the press, before the picture is worked on', cam.indexOf('const part = g ? g.part() : null;', cam.indexOf('captureBtn.onclick')) < cam.indexOf('getContext(', cam.indexOf('captureBtn.onclick')));
ok('no guide: the plain camera still offers Photo Review after a burst', /if \(g\) g\.done\(\);\s*else if \(burstShots > 0\) _showBurstDone/.test(cam));
const HUB = read('docs/pro/js/customer-photo-hub.js');
ok('flag off: the Photos tab draws what it always drew', /if \(window\.NBDRoofCheck\) html \+= window\.NBDRoofCheck\.card\(_leadId\);/.test(HUB));
done();
