/**
 * tests/address-autocomplete-keeps-typed-city-2026-12-12.test.js
 *
 * Jo's 2026-12-12 live CRM test, P1: the address autocomplete rewrote
 * "146 Junedale Dr, Cincinnati OH 45218" to "Greenhills, OH".
 * Rule (Jo): never override a city the user typed.
 *
 * Root cause (docs/pro/js/dashboard-ui.js):
 *  - selectAcItem replaced the whole box with formatMailingAddress(result).
 *    Nominatim files 45218 under the village of Greenhills, and
 *    formatMailingAddress picks city || town || village, so the typed city was
 *    lost; a suggestion with no house number / road came out city-only
 *    ("Greenhills, OH"), dropping the typed street too.
 *  - ArrowUp/ArrowDown wrote each highlighted suggestion into the box while
 *    browsing, so just moving through the list overwrote the typed text.
 *  - Enter called .click() on the highlighted row, but the rows only listen
 *    for mousedown, so Enter never committed (the box kept whatever the arrow
 *    key had written).
 *
 * Fix: a picked suggestion is merged with what was typed (typed city, state
 * and ZIP win; the typed house number is kept when the suggestion has none; a
 * suggestion with no street never replaces a typed street); arrows only
 * highlight; Enter commits through selectAcItem.
 *
 * Runs the real functions, cut out of dashboard-ui.js (they are private to its
 * IIFE) with the real _USPS_SUFFIX / _STATE_2L tables from dashboard-state.js.
 * Zero deps. Run: node tests/address-autocomplete-keeps-typed-city-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const UI = fs.readFileSync(path.join(ROOT, 'docs/pro/js/dashboard-ui.js'), 'utf8');
const STATE = fs.readFileSync(path.join(ROOT, 'docs/pro/js/dashboard-state.js'), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

function fnSrc(name) {
  const m = UI.match(new RegExp('^function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n', 'm'));
  return m ? m[0] : '';
}
const TABLES = ['_USPS_SUFFIX', '_STATE_2L'].map((n) => {
  const m = STATE.match(new RegExp('const ' + n + ' = Object\\.freeze\\(\\{[\\s\\S]*?\\}\\);'));
  return m ? m[0] : '';
}).join('\n');
// The two new helpers are listed too; before the fix they don't exist, and the
// behavioural checks below go red on the old selectAcItem instead.
const FNS = ['_abbreviateRoadSuffix', '_state2letter', 'formatMailingAddress', '_parseTypedAddress',
  '_mergeTypedAddress', 'selectAcItem', 'renderAcDrop', 'initAddressAutocomplete'].map(fnSrc).join('\n');

function harness(typed) {
  const listeners = {};
  const input = { value: typed, addEventListener: (t, fn) => { listeners[t] = fn; }, contains: () => false };
  const mkItem = (i, label) => {
    const cls = new Set();
    return { dataset: { idx: String(i), label }, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), has: (c) => cls.has(c) },
      click() {}, _cls: cls };
  };
  const drop = { style: { display: 'block' }, innerHTML: '', items: [], contains: () => false,
    querySelectorAll(sel) { return sel === '.nbd-ac-item' ? [] : this.items; },
    querySelector(sel) { return sel === '.ac-active' ? (this.items.find((i) => i._cls.has('ac-active')) || null) : null; } };
  const ctx = {
    window: { _acResults: {}, _acCallbacks: {} },
    document: { getElementById: (id) => (id === 'lAddr' ? input : id === 'ac-lAddr' ? drop : null), addEventListener() {} },
    _acTimers: {}, setTimeout: () => 0, clearTimeout() {}, fetchAcSuggestions() {},
  };
  vm.createContext(ctx);
  vm.runInContext(TABLES + '\n' + FNS + '\nthis.__sel = selectAcItem; this.__render = renderAcDrop; this.__init = initAddressAutocomplete;', ctx);
  const setResults = (results) => {
    ctx.window._acResults.lAddr = results;
    drop.items = results.map((r, i) => mkItem(i, 'label ' + i));
    drop.items.forEach((it, i) => { it.nextElementSibling = drop.items[i + 1] || null; it.previousElementSibling = drop.items[i - 1] || null; });
  };
  return { ctx, input, drop, listeners, setResults };
}
function pick(typed, r) {
  const h = harness(typed);
  h.setResults([r]);
  h.ctx.__sel('lAddr', 0);
  return h.input.value;
}

// Nominatim-shaped results for the reported case. 45218 is filed under the
// village of Greenhills; a street-level hit often has no house_number.
const GH = { county: 'Hamilton County', state: 'Ohio', 'ISO3166-2-lvl4': 'US-OH', country_code: 'us' };
const CITY_ONLY = { display_name: 'Greenhills, Hamilton County, Ohio, United States', address: Object.assign({ village: 'Greenhills' }, GH) };
const ROAD_NO_NUM = { display_name: 'Junedale Drive, Greenhills, Hamilton County, Ohio, 45218, United States',
  address: Object.assign({ road: 'Junedale Drive', village: 'Greenhills', postcode: '45218' }, GH) };
const FULL = { display_name: '146, Junedale Drive, Greenhills, Hamilton County, Ohio, 45218, United States',
  address: Object.assign({ house_number: '146', road: 'Junedale Drive', village: 'Greenhills', postcode: '45218' }, GH) };

console.log('1. A typed city is never overridden');
{
  const typed = '146 Junedale Dr, Cincinnati OH 45218';
  ok('the reported case: a city-only suggestion keeps the typed street and city',
    pick(typed, CITY_ONLY) === '146 Junedale Dr, Cincinnati, OH 45218', pick(typed, CITY_ONLY));
  ok('a street hit with no house number keeps 146 and Cincinnati',
    pick(typed, ROAD_NO_NUM) === '146 Junedale Dr, Cincinnati, OH 45218', pick(typed, ROAD_NO_NUM));
  ok('a full hit (Greenhills) still keeps the typed Cincinnati',
    pick(typed, FULL) === '146 Junedale Dr, Cincinnati, OH 45218', pick(typed, FULL));
  ok('no commas typed: the city is still found and kept',
    pick('146 Junedale Dr Cincinnati OH 45218', FULL) === '146 Junedale Dr, Cincinnati, OH 45218', pick('146 Junedale Dr Cincinnati OH 45218', FULL));
  ok('a typed city with no state or ZIP: the suggestion fills only those',
    pick('146 Junedale Dr, Cincinnati', FULL) === '146 Junedale Dr, Cincinnati, OH 45218', pick('146 Junedale Dr, Cincinnati', FULL));
}

console.log('2. No city typed: the suggestion fills it, the typed street stays');
{
  ok('typed house number kept when the suggestion has none',
    pick('146 Junedale', ROAD_NO_NUM) === '146 Junedale Dr, Greenhills, OH 45218', pick('146 Junedale', ROAD_NO_NUM));
  ok('a city-only suggestion never replaces a typed street with a city label',
    pick('146 Junedale Dr', CITY_ONLY) === '146 Junedale Dr, Greenhills, OH', pick('146 Junedale Dr', CITY_ONLY));
  ok('"Ct" at the end of a street is a road suffix, not Connecticut',
    pick('146 Oak Ct', { address: { house_number: '146', road: 'Oak Court', city: 'Cincinnati', state: 'Ohio', postcode: '45238' } }) === '146 Oak Ct, Cincinnati, OH 45238');
  ok('a half-typed city the suggestion completes is completed ("Cinc" → Cincinnati)',
    pick('146 Junedale Dr, Cinc', { address: { house_number: '146', road: 'Junedale Drive', city: 'Cincinnati', state: 'Ohio', postcode: '45218' } }) === '146 Junedale Dr, Cincinnati, OH 45218');
  ok('…but a typed city the suggestion does not complete is kept',
    pick('146 Junedale Dr, Cinc', FULL) === '146 Junedale Dr, Cinc, OH 45218', pick('146 Junedale Dr, Cinc', FULL));
  ok('positive control: a city search still gives the city', pick('Greenhil', CITY_ONLY) === 'Greenhills, OH', pick('Greenhil', CITY_ONLY));
  ok('positive control: a plain full match is the USPS line',
    pick('146 Junedale', FULL) === '146 Junedale Dr, Greenhills, OH 45218', pick('146 Junedale', FULL));
}

console.log('3. Arrow keys only highlight; Enter commits');
{
  const typed = '146 Junedale Dr, Cincinnati OH 45218';
  const h = harness(typed);
  h.ctx.__init('lAddr');
  h.setResults([CITY_ONLY, FULL]);
  const key = (k) => h.listeners.keydown({ key: k, preventDefault() {} });
  key('ArrowDown');
  ok('ArrowDown highlights the first row (positive control)', h.drop.items[0]._cls.has('ac-active'));
  ok('…and leaves the typed text alone', h.input.value === typed, h.input.value);
  key('ArrowDown');
  ok('a second ArrowDown still leaves it alone', h.input.value === typed && h.drop.items[1]._cls.has('ac-active'), h.input.value);
  key('ArrowUp');
  ok('ArrowUp too', h.input.value === typed && h.drop.items[0]._cls.has('ac-active'), h.input.value);
  key('ArrowDown');
  key('Enter');
  ok('Enter commits the highlighted row, merged with the typed city', h.input.value === '146 Junedale Dr, Cincinnati, OH 45218', h.input.value);
  ok('…and closes the list', h.drop.style.display === 'none');
}

console.log('4. The list shows what a pick will write');
{
  const h = harness('146 Junedale Dr, Cincinnati OH 45218');
  h.ctx.__render('lAddr', [FULL], null);
  ok('the row reads with the typed city', /146 Junedale Dr, Cincinnati, OH 45218/.test(h.drop.innerHTML), h.drop.innerHTML);
}

console.log('5. A typed street is never swapped for a different road (Grok QA 2026-12-20)');
{
  // "123 QA Test Lane" came back as "420 TES- Bus Loop": the map's house number
  // and a different road replaced what was typed.
  const OTHER = { display_name: '420, TES- Bus Loop, Cincinnati, Hamilton County, Ohio, 45202, United States',
    address: { house_number: '420', road: 'TES- Bus Loop', city: 'Cincinnati', postcode: '45202', state: 'Ohio', 'ISO3166-2-lvl4': 'US-OH', country_code: 'us' } };
  ok('a different road leaves the typed street alone',
    pick('123 QA Test Lane, Cincinnati, OH 45202', OTHER) === '123 QA Test Lane, Cincinnati, OH 45202', pick('123 QA Test Lane, Cincinnati, OH 45202', OTHER));
  const OTHER_NUM = { display_name: '150, Junedale Drive, Greenhills, Ohio', address: Object.assign({ house_number: '150', road: 'Junedale Drive', village: 'Greenhills', postcode: '45218' }, GH) };
  ok('the same road with another house number keeps the typed number',
    pick('146 Junedale, Cincinnati, OH 45218', OTHER_NUM) === '146 Junedale Dr, Cincinnati, OH 45218', pick('146 Junedale, Cincinnati, OH 45218', OTHER_NUM));
  const DASH = { display_name: '1234, Dashnav Draw Road, Cincinnati, Ohio, 45202', address: { house_number: '1234', road: 'Dashnav Draw Road', city: 'Cincinnati', postcode: '45202', state: 'Ohio', 'ISO3166-2-lvl4': 'US-OH', country_code: 'us' } };
  ok('a half-typed street is still completed by the suggestion',
    pick('1234 Dashn', DASH) === '1234 Dashnav Draw Rd, Cincinnati, OH 45202', pick('1234 Dashn', DASH));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
