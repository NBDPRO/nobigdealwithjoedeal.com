/**
 * tests/ds-layout-focus-2026-11-29.test.js
 *
 * The Focus layout (audit 2026-11-29, big upgrade 3), opt-in: the same day page as a morning block, the day's logging and an
 * evening block, each thing written in one place. Pins the plan accessor's rules (focus-logic.js), that Focus is one more
 * layout in the existing picker (nothing replaced, Classic still the default), the hook in app.js and the scoped stylesheet.
 * The arranging itself (moved fields save under their keys, switching back to Classic shows every field where it was) was
 * checked in Chromium at 393, 360 and 1280 wide; see documentation/projects/SESSION-2026-11-29-ds-focus-startup.md.
 *
 * Run: node tests/ds-layout-focus-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const F = require(path.join(DS, 'js', 'focus-logic.js'));
const L = require(path.join(DS, 'js', 'layout-logic.js'));
const read = (p) => fs.readFileSync(path.join(DS, p), 'utf8').replace(/\r\n/g, '\n');
const APP = read('js/app.js'), CSS = read('css/focus.css'), INDEX = read('index.html');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

console.log('\n1. the plan accessor (planFromPages)');
{
  const pages = [
    { dk: '2026-11-20', suf: 1, data: { 'g-fin': 'Old money goal', 'g-why': 'For my kids', 'g-phys': 'Bench 275' } },
    { dk: '2026-11-28', suf: 1, data: { 'g-fin': '$20k month', 'g-phys': '   ', 'g-vis': 'Debt free by June' } },
    { dk: '2026-12-02', suf: 1, data: { 'g-fin': 'From the future' } },
  ];
  const r = F.planFromPages(pages, '2026-11-29');
  const by = (id) => r.rows.find((x) => x.id === id);
  ok('the newest filled-in copy on or before the day wins', by('fin').text === '$20k month' && by('fin').dk === '2026-11-28');
  ok('a page after the day is never read', !r.rows.some((x) => x.text === 'From the future'));
  ok('a blank (or spaces-only) field falls back to an older page and says which day', by('phys').text === 'Bench 275' && by('phys').dk === '2026-11-20');
  ok('rows come in the plan order: Big 3, 90-day vision, why; empty ones are left out', r.rows.map((x) => x.id).join() === 'fin,phys,vision,why' && r.any === true);
  ok('no pages, no plan', F.planFromPages([], '2026-11-29').any === false && F.planFromPages(null).rows.length === 0);
  ok('the second page of a day wins over the first', F.planFromPages([{ dk: '2026-11-29', suf: 1, data: { 'g-why': 'a' } }, { dk: '2026-11-29', suf: 2, data: { 'g-why': 'b' } }], '2026-11-29').rows[0].text === 'b');
  ok('it reads the Goals section\'s own keys (old pages keep loading)', F.PLAN_FIELDS.map((f) => f.key).join() === 'g-fin,g-phys,g-pers,g-vis,g-why');
  ok('short dates are local and plain', F.shortDate('2026-11-20') === 'Nov 20' && F.shortDate('2026-01-05') === 'Jan 5' && F.shortDate('x') === '');
  ok('the morning block holds the non-negotiable and the Top 3, by their old keys', F.MORNING_KEYS.join() === 'ms-nonneg,l-p1,l-p2,l-p3');
}

console.log('\n2. opt-in, through the existing layout picker');
{
  ok('Focus is a ready layout in the same list', L.byId('focus') && L.byId('focus').ready === true && L.normLayout('focus') === 'focus');
  ok('Classic is still the default and the eight earlier layouts are all still there, in order', L.DEFAULT === 'classic' && L.LAYOUTS.map((l) => l.id).slice(0, 8).join() === 'classic,logbook,rings,cockpit,quest,arcade,onething,journal');
  ok('isFocus is only true for Focus', F.isFocus('focus') && !F.isFocus('classic') && !F.isFocus(null));
}

console.log('\n3. the page wiring');
{
  ok('renderPage hands the column to focus-ui after the fields are filled and before the notes boxes are sized', (() => {
    const fill = APP.indexOf('el.value=d[el.dataset.k];});'), hook = APP.indexOf('NBDFocusUI.arrange(wrap,p)'), size = APP.indexOf("document.querySelectorAll('textarea.ed').forEach(ta=>{ta.style.height='auto'");
    return fill > 0 && hook > fill && size > hook;
  })());
  ok('a search hit inside a hidden section shows the full page', /openSection\(el\.closest\('\.pc'\)\);if\(window\.NBDFocusUI\)NBDFocusUI\.reveal\(el\);scrollToEl\(el\);/.test(APP));
  ok('focus-logic then focus-ui load deferred after layout-ui, and the stylesheet is linked', /layout-ui\.js\?v=\d+" defer><\/script>\n<script src="\/pro\/daily-success\/js\/focus-logic\.js\?v=\d+" defer><\/script>\n<script src="\/pro\/daily-success\/js\/focus-ui\.js\?v=\d+" defer><\/script>/.test(INDEX) && /css\/focus\.css\?v=\d+/.test(INDEX));
  const rules = CSS.split('\n').filter((l) => /\{/.test(l) && !/^\s*\/\*/.test(l));
  ok('every Focus rule is scoped to the arranged column (no other layout or the Dashboard is touched)', rules.length >= 20 && rules.every((l) => /^\[data-ui="focus"\] \.fc-on/.test(l.trim())), rules.filter((l) => !/^\[data-ui="focus"\] \.fc-on/.test(l.trim())).join(' | '));
  ok('hiding only happens while "Show the full page" is off, fields are 16 px, nothing under 11 px', /display: none/.test(CSS) && CSS.split('\n').filter((l) => /display: none/.test(l)).every((l) => /\.fc-on:not\(\.fc-all\)/.test(l)) && /textarea\.ed \{ font-size: 16px/.test(CSS) && !/font-size: (10|9|8)px/.test(CSS));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
