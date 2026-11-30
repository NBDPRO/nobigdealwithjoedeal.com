/**
 * tests/ds-dash-week-strip-2026-11-04.test.js
 *
 * The "This week at a glance" strip near the top of the Daily Success dashboard (js/weekstrip-ui.js): one card in the Dashboard
 * registry (2026-11-29; it used to wrap renderDash), the strip app.js already draws on the day page, and never breaks the dashboard. Runs the real
 * script against a minimal fake page, and pins the wiring (script order, version, stylesheet) and that it uses no inline style/handler.
 *
 * Run: node tests/ds-dash-week-strip-2026-11-04.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const SRC = fs.readFileSync(path.join(DS, 'js', 'weekstrip-ui.js'), 'utf8');
const read = (p) => fs.readFileSync(path.join(DS, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

// A tiny page: the Dashboard registry's two calls (register, refresh) recorded, and the globals app.js provides.
function page(opts) {
  const o = opts || {};
  const document = { readyState: 'complete', getElementById: () => null, createElement: () => ({}), addEventListener() {} };
  const calls = { dash: 0 }, reg = [], refreshed = [];
  const window = { document };
  window.renderDash = function renderDash() { calls.dash++; return 'dash-result'; };
  window.renderDash.extra = 'kept';
  if (o.registry !== false) window.NBDDash = { register(id, order, mount, opt) { reg.push({ id, order, mount, opt }); return true; }, refresh(id) { refreshed.push(id); return true; } };
  if (o.glance !== null) window.buildWeekGlance = o.glance || (() => '<div>STRIP</div>');
  const dash = window.renderDash;
  vm.runInNewContext(SRC, { window, document, console }, { filename: 'weekstrip-ui.js' });
  return { window, reg, refreshed, calls, dash };
}

console.log('\n1. what it does to the dashboard');
{
  const p = page();
  const r = p.reg[0] || {};
  ok('registers one Dashboard card, weekstrip at order 20 (under the Today card), WITHOUT drawing the dashboard', p.reg.length === 1 && r.id === 'weekstrip' && r.order === 20 && p.calls.dash === 0, JSON.stringify(p.reg.map((x) => [x.id, x.order])));
  ok('the card is wsDash / ws-dash with the title and the strip inside a panel', r.opt && r.opt.id === 'wsDash' && r.opt.className === 'ws-dash' && r.mount() === '<div class="ws-panel"><div class="ws-h">This week at a glance</div><div>STRIP</div></div>', r.mount && r.mount());
  ok('renderDash is left alone (no wrapper): same function, still returns what it returned, keeps its own properties', p.window.renderDash === p.dash && p.window.renderDash() === 'dash-result' && p.window.renderDash.extra === 'kept');
  // Run the script again on the same window (a second include): it must not register a second strip.
  const again = page();
  again.window.NBDWeekStripUI = undefined;
  vm.runInNewContext(SRC, { window: again.window, document: again.window.document, console }, { filename: 'weekstrip-ui.js' });
  ok('a second include registers the same id again (the registry keeps one card per id), never a new one', again.reg.length === 2 && again.reg.every((x) => x.id === 'weekstrip'));
  ok('exposes stripHtml', typeof p.window.NBDWeekStripUI.stripHtml === 'function' && p.window.NBDWeekStripUI.stripHtml() === '<div>STRIP</div>');
  const draws = p.calls.dash;
  p.window.NBDWeekStripUI.mountDash();
  ok('mountDash() asks the registry to redraw just this card (no full Dashboard draw)', p.refreshed.length === 1 && p.refreshed[0] === 'weekstrip' && p.calls.dash === draws);
}

console.log('\n2. it never breaks the dashboard');
{
  const noFn = page({ glance: null });
  ok('no buildWeekGlance: the card mounts nothing, and a dashboard render still goes through', noFn.reg[0].mount() === '' && noFn.window.renderDash() === 'dash-result' && noFn.calls.dash === 1);
  ok('...and stripHtml() itself says nothing rather than throwing', noFn.window.NBDWeekStripUI.stripHtml() === '');
  const throwing = page({ glance: () => { throw new Error('boom'); } });
  let threw = false;
  try { throwing.reg[0].mount(); } catch (_) { threw = true; }
  ok('buildWeekGlance throwing: the error reaches the registry\'s per-card boundary (a note in its place) instead of a silent gap', threw && throwing.window.renderDash() === 'dash-result');
  const empty = page({ glance: () => '' });
  ok('an empty strip adds no empty card', empty.reg[0].mount() === '');
  let loadThrew = false;
  try { page({ registry: false }); } catch (_) { loadThrew = true; }
  ok('without the registry the script loads quietly and registers nothing', !loadThrew);
}

console.log('\n3. wired in, CSP-safe');
{
  const html = read('index.html'), css = read('css/week-strip.css');
  const at = (s) => html.indexOf(s);
  ok('no inline style or handler in the script', !/style=|\son[a-z]+=/i.test(SRC));
  ok('loaded once, deferred, versioned, after app.js and the Progress card script', (html.match(/<script src="\/pro\/daily-success\/js\/weekstrip-ui\.js\?v=\d+" defer><\/script>/g) || []).length === 1 && at('weekstrip-ui.js') > at('progress-charts-ui.js') && at('weekstrip-ui.js') > at('js/app.js'));
  ok('the stylesheet it uses was version-bumped (phones refetch)', /css\/week-strip\.css\?v=([2-9]|\d\d)/.test(html));
  ok('the panel has the dark day-page background and an 11px+ title', /\.ws-panel \{[^}]*#0a1018/.test(css) && !/\.ws-h \{[^}]*font-size:\s*(\d|10)px/.test(css));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
