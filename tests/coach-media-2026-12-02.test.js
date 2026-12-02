/**
 * tests/coach-media-2026-12-02.test.js
 *
 * The coach's pictures (docs/pro/daily-success/js/coach-media-logic.js + exercise-media-data.js): a lift's demo photos and steps from
 * the public-domain free-exercise-db, and the body map. Every lift entry must be a real coach lift with real files behind it; the
 * map must carry no inline style (strict CSP) and name what it shows for a screen reader; both pages must load the data and the
 * logic before the coach, at the same versions.
 *
 * Run: node tests/coach-media-2026-12-02.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const C = require(path.join(DS, 'js', 'workout-coach-logic.js'));
const M = require(path.join(DS, 'js', 'coach-media-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

// The generated data file assigns window.NBDExerciseMedia; load it without a browser.
const win = {};
require('vm').runInNewContext(fs.readFileSync(path.join(DS, 'js', 'exercise-media-data.js'), 'utf8'), { window: win });
const DATA = win.NBDExerciseMedia;

console.log('data');
const ids = Object.keys(DATA);
ok('the set is not empty', ids.length >= 50, String(ids.length));
ok('every entry is a lift in the coach library', ids.every((id) => C.BY_ID[id]), ids.filter((id) => !C.BY_ID[id]).join(','));
ok('every photo exists, and none is over 120 KB', ids.every((id) => { for (let i = 0; i < DATA[id].n; i++) { const f = path.join(DS, 'img', 'ex', id + '-' + i + '.jpg'); if (!fs.existsSync(f) || fs.statSync(f).size > 120 * 1024) return false; } return true; }));
ok('every lift has both photos and at least one step', ids.every((id) => DATA[id].n === 2 && DATA[id].steps.length > 0));
ok('no broken characters in the steps', ids.every((id) => DATA[id].steps.every((s) => !/�/.test(s))));
// Only a muscle the map has no region for (forearms, neck) may leave a lift without a group: Farmer's Walk is forearms and traps.
const noGroup = ids.filter((id) => !M.groupsOf(DATA[id].p).length && !M.groupsOf(DATA[id].s).length && !DATA[id].p.every((m) => /^(forearms|neck)$/.test(m)));
ok('every lift names a muscle the map knows', noGroup.length === 0, noGroup.join(','));

console.log('mediaFor');
const bench = M.mediaFor('bb_bench', DATA);
ok('a mapped lift gives two photo paths under /pro/daily-success/img/ex/', bench && bench.imgs.length === 2 && bench.imgs[0] === '/pro/daily-success/img/ex/bb_bench-0.jpg');
ok('bench trains chest first', bench && bench.primary.includes('chest'));
ok('secondary never repeats a primary group', bench && bench.secondary.every((g) => !bench.primary.includes(g)));
ok('a lift with no photo gives null', M.mediaFor('landmine_press', DATA) === null && M.mediaFor('', DATA) === null);
ok('an id that is not a plain key gives null (no prototype keys, no path tricks)', ['__proto__', 'constructor', 'toString', '../x', 'a/b', null, undefined, 5].every((v) => M.mediaFor(v, DATA) === null));
ok('no data at all gives null, not a throw', M.mediaFor('bb_bench', {}) === null);

console.log('groupsOf');
ok('quadriceps and adductors are quads', M.groupsOf(['quadriceps', 'adductors']).join() === 'quads');
ok('glutes and hamstrings are one group', M.groupsOf(['glutes', 'hamstrings']).join() === 'hams');
ok('lats, middle back and traps are back', M.groupsOf(['lats', 'middle back', 'traps']).join() === 'back');
ok('forearms, neck and nonsense are left out', M.groupsOf(['forearms', 'neck', 'x']).length === 0 && M.groupsOf(null).length === 0);

console.log('heatLevels');
const heat = M.heatLevels({ byMuscle: { chest: 12, back: 6, quads: 2, hams: 0, core: 5 }, low: ['quads'], zero: ['hams'] });
ok('plenty is 3, on the way 2, low 1, none 0', heat.chest === 3 && heat.back === 2 && heat.quads === 1 && heat.hams === 0);
ok('a group the week never mentions is 0', heat.calves === 0 && heat.biceps === 0);
ok('a missing balance gives all zeros', Object.values(M.heatLevels(null)).every((v) => v === 0));

console.log('bodySvg');
const svg = M.bodySvg({ primary: ['chest'], secondary: ['triceps'] });
ok('no style attribute and no script (strict CSP)', !/\sstyle=|<script|\son\w+=/i.test(svg));
ok('every one of the nine groups has a region', M.GROUPS.every((g) => svg.includes('data-m="' + g + '"')));
ok('a primary region is marked p and a secondary one s', /class="wcm-r p" data-m="chest"/.test(svg) && /class="wcm-r s" data-m="triceps"/.test(svg));
ok('it says what it shows', /aria-label="Muscles worked: chest\. Also: triceps\."/.test(svg));
ok('a heat map says each group, and carries the h class', /aria-label="Hard sets this week by muscle\./.test(M.bodySvg({ heat })) && /class="wcm-r h3" data-m="chest"/.test(M.bodySvg({ heat })));
ok('input never reaches the markup unescaped', !/<img|onerror/i.test(M.bodySvg({ primary: ['"><img onerror=x>'] })));

console.log('wiring');
const pages = ['index.html', path.join('..', 'workout', 'index.html')].map((p) => fs.readFileSync(path.join(DS, p), 'utf8'));
ok('both pages load the data, then the logic, then the coach', pages.every((h) => { const a = h.indexOf('exercise-media-data.js'), b = h.indexOf('coach-media-logic.js'), c = h.indexOf('workout-coach.js?v='); return a > -1 && b > a && c > b; }));
const ver = (h, f) => (h.match(new RegExp(f.replace(/[.]/g, '\\.') + '\\?v=(\\d+)')) || [])[1];
ok('both pages carry the same versions of the new files', ['exercise-media-data.js', 'coach-media-logic.js', 'workout-coach.js', 'workout-coach.css'].every((f) => ver(pages[0], f) && ver(pages[0], f) === ver(pages[1], f)));
const coachSrc = fs.readFileSync(path.join(DS, 'js', 'workout-coach.js'), 'utf8');
ok('the coach draws the thumb and the panel, and answers the how action', /thumbHtml\(x\)/.test(coachSrc) && /howHtml\(x\)/.test(coachSrc) && /case 'how':/.test(coachSrc));
ok('the coach keeps working with no media module (M() guarded)', /const md = M\(\) && M\(\)\.mediaFor/.test(coachSrc));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
