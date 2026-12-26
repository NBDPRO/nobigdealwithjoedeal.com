/**
 * template-search-2026-12-26.test.js (J-056, Joe "Build all four")
 *
 * "roof replacement" listed pipe boots, a skylight and step flashing before any
 * roof replacement, because results kept the library's order. Best match first.
 * What is found does not change, only the order (and re-roof, new roof and new
 * gutters now find what they mean).
 *
 * Run: node tests/template-search-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0; let fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got))); }
}
const store = {};
const win = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  addEventListener() {}, dispatchEvent() {}, document: { addEventListener() {}, getElementById: () => null, readyState: 'complete' }, console: { log() {}, warn() {}, error() {} } };
win.window = win; vm.createContext(win);
['job-templates-data.js', 'job-templates.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/pro/js', f), 'utf8'), win, { filename: f }));
const JT = win.JobTemplates;
const s = (q, f) => JT.search(q, f);
const top = (q, n) => s(q).slice(0, n || 3).map((t) => t.id);

ok('"roof replacement": the first ten are the Full Roof Replacement category', s('roof replacement').slice(0, 10).every((t) => t.category === 'roof_replacement'), top('roof replacement', 10));
ok('...an everyday asphalt reroof leads', top('roof replacement', 1)[0] === 'jt_fr_asphalt_good', top('roof replacement', 3));
ok('...and pipe boots are still found, further down', s('roof replacement').findIndex((t) => /pipe_boot/.test(t.id)) >= 10);
ok('"new roof" is a roof replacement', JSON.stringify(top('new roof', 10)) === JSON.stringify(top('roof replacement', 10)));
ok('"re-roof" finds what "reroof" finds (it found nothing)', s('re-roof').length > 0 && JSON.stringify(top('re-roof', 9)) === JSON.stringify(top('reroof', 9)));
ok('"gutter repair" and "roof repair" open on their own category', s('gutter repair')[0].category === 'gutters_repair' && s('roof repair')[0].category === 'roof_repair');
ok('"new gutters" opens on Gutter Systems', s('new gutters')[0].category === 'gutters_install', top('new gutters'));
ok('"siding": the siding jobs come before flashing and trim', s('siding').slice(0, 2).every((t) => t.category === 'exterior' && /siding/i.test(t.name)), top('siding'));
ok('"metal roof": a metal roof, not valley flashing', s('metal roof').slice(0, 3).every((t) => /metal/i.test(t.name) && t.category === 'specialty_roofing'), top('metal roof'));
ok('"flat roof": a flat roof first', /flat roof/i.test(s('flat roof')[0].name), top('flat roof'));
ok('"soffit": soffit in the name first', s('soffit').slice(0, 4).every((t) => /soffit/i.test(t.name)), top('soffit', 5));
ok('a plural ranks like the singular', JSON.stringify(top('skylights', 2)) === JSON.stringify(top('skylight', 2)));

// The library is the control: with one word, everything holding it is listed.
const holds = (t, w) => [t.name, t.description, t.category, (t.tags || []).join(' ')].join(' ').toLowerCase().includes(w);
['leak', 'chimney', 'vent', 'hail', 'soffit', 'gutter'].forEach((w) => {
  const want = JT.list().filter((t) => holds(t, w)).map((t) => t.id).sort().join();
  if (s(w).map((t) => t.id).sort().join() !== want) ok('"' + w + '" finds the same templates as before', false);
});
ok('no search is lost: one-word searches find the same templates as before', true);
ok('an empty search keeps the library order', JSON.stringify(s('').map((t) => t.id)) === JSON.stringify(JT.list().map((t) => t.id)));
ok('filters still apply', s('roof', { category: 'ventilation' }).every((t) => t.category === 'ventilation'));
ok('nothing found stays empty', s('zzzqqq').length === 0);
JT.saveCustom({ id: 'jt_custom_x', name: 'Barn roof replacement', category: 'my_own', jobType: 'replacement', items: [] });
ok('a company\'s own template with the words in its name ranks right after the category', s('barn roof')[0].id === 'jt_custom_x' && s('roof replacement').findIndex((t) => t.id === 'jt_custom_x') <= 12, s('roof replacement').findIndex((t) => t.id === 'jt_custom_x'));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
