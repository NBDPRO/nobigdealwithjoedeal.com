/**
 * tests/jt-package-tier-pitch-2026-12-21.test.js — roof package templates
 * (the ten jt_fr_* on the per-square tier rates, #3543), CRM sweep J-052:
 *
 *   1. Each template starts at its own tier. The build screen sent its
 *      'better' default for every one, so "Asphalt Reroof — Good Tier",
 *      "— Best Tier" and TAMKO HailGuard (Beyond) all priced at Better.
 *   2. HailGuard's Beyond is offered and sticks; removing HailGuard drops
 *      the rest back to a tier the picker shows.
 *   3. Low pitches: the package got the bare pitch number, and the
 *      per-square engine reads a bare 2 or less as the ratio itself, so a
 *      2/12 roof priced as 24/12 (1.25 waste plus every steep add-on).
 *
 * Real engine + real job-templates-ui.js in a fake DOM (harness from
 * tests/crm-templates-estimates-2026-12-14.test.js). No dollar figure is
 * asserted, only which tier and that prices agree.
 *
 * Zero deps. Run: node tests/jt-package-tier-pitch-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(p, 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}
function section(name) { console.log('\n' + name); }

const DOM_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal',
  'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtCreateErr'];
function makeSandbox(extraWin) {
  const byId = {};
  const listeners = {};
  function el(tag) {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, firstChild: null,
      classList: {
        add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); },
        toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      focus() {}, setSelectionRange() {}, remove() {},
    };
  }
  const document = {
    head: el('head'), body: el('body'),
    createElement: el,
    getElementById(id) {
      if (byId[id]) return byId[id];
      if (DOM_IDS.indexOf(id) === -1) return null;
      const e = el('div'); e.id = id; byId[id] = e; return e;
    },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
  };
  function storage() {
    const store = {};
    return {
      getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; }, _store: store,
    };
  }
  const localStorage = storage();
  const sessionStorage = storage();
  const location = { origin: 'https://example.test', hostname: 'example.test', href: '' };
  const win = Object.assign({ localStorage, sessionStorage, document, location }, extraWin || {});
  win.window = win;
  const sandbox = {
    window: win, document, localStorage, sessionStorage, location, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) },
  };
  vm.createContext(sandbox);
  return { win, sandbox, byId, listeners };
}
function load(env, rel) {
  vm.runInContext(read(path.join(ROOT, rel)), env.sandbox, { filename: path.basename(rel) });
}
const ENGINE_FILES = [
  'docs/pro/js/company-profile.js',
  'docs/pro/js/estimate-config.js',
  'docs/pro/js/product-data.js',
  'docs/pro/js/roofivent-catalog.js',
  'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js',
  'docs/pro/js/estimate-catalog-xactimate.js',
  'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/job-templates-data.js',
  'docs/pro/js/job-templates.js',
  'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/job-templates-ui.js',
];
function stack(extra) {
  const env = makeSandbox(extra);
  ENGINE_FILES.forEach((f) => load(env, f));
  env.click = (action, id) => env.listeners.click.forEach((fn) => fn({
    target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id: id } }) },
  }));
  env.input = (target) => env.listeners.input.forEach((fn) => fn({ target }));
  env.body = () => (env.byId.jtModalBody ? env.byId.jtModalBody.innerHTML : '');
  return env;
}

const onTier = (html) => { const m = html.match(/class="on" data-jt-action="set-tier" data-id="([a-z]+)"/); return m ? m[1] : null; };
const tierIds = (html) => (html.match(/data-jt-action="set-tier" data-id="([a-z]+)"/g) || []).map((s) => s.replace(/.*data-id="([a-z]+)"/, '$1'));
const pkgTotal = (res) => (res && res.perSq ? res.perSq.subtotal : null);

(function () {
  section('1. each roof package template starts at its own tier');
  [['jt_fr_asphalt_good', 'good'], ['jt_fr_asphalt_better', 'better'], ['jt_fr_asphalt_best', 'best'], ['jt_fr_tamko_hailguard', 'beyond']].forEach(([id, tier]) => {
    const env = stack();
    env.click('quick-use', id);
    ok(id + ' opens on ' + tier, onTier(env.body()) === tier, onTier(env.body()));
  });
  {
    const env = stack();
    env.click('quick-use', 'jt_fr_asphalt_good');
    env.click('set-tier', 'best');
    ok('the rep can still change it (Good template set to Best)', onTier(env.body()) === 'best', onTier(env.body()));
  }

  section('2. HailGuard offers Beyond; the others do not');
  {
    const env = stack();
    env.click('quick-use', 'jt_fr_tamko_hailguard');
    ok('Beyond is on the picker for HailGuard', tierIds(env.body()).indexOf('beyond') !== -1, tierIds(env.body()));
    const env2 = stack();
    env2.click('quick-use', 'jt_fr_asphalt_better');
    ok('...and not for an asphalt reroof', tierIds(env2.body()).indexOf('beyond') === -1, tierIds(env2.body()));
    env2.click('set-tier', 'beyond');
    ok('a Beyond click there is ignored', onTier(env2.body()) === 'better', onTier(env2.body()));
  }
  {
    const env = stack();
    env.click('quick-select', 'jt_fr_tamko_hailguard');
    env.click('quick-select', 'jt_fr_asphalt_better');
    env.click('quick-select', 'jt_fr_tamko_hailguard'); // unselect
    env.click('open-preconfirm');
    ok('removing HailGuard leaves a tier the picker shows', tierIds(env.body()).indexOf(onTier(env.body())) !== -1, [onTier(env.body()), tierIds(env.body())]);
  }

  section('3. low pitches price as low pitches');
  {
    const env = stack();
    const JT = env.win.JobTemplates;
    const at = (pitch) => pkgTotal(JT.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }], { tier: 'better', jobMode: 'cash', measurements: { rawSqft: 2000, pitch } }));
    const p2 = at(2), p3 = at(3), p4 = at(4), p1 = at(1);
    ok('control: the package line prices', p4 > 0, p4);
    ok('2/12 costs the same as 3/12 and 4/12 (no steep add-ons)', p2 === p3 && p3 === p4, [p2, p3, p4]);
    ok('1/12 too', p1 === p4, [p1, p4]);
    ok('steeper roofs still cost more (10/12 over 4/12)', at(10) > p4, [at(10), p4]);
    ok('a blank pitch prices as 6/12', at('') === at(6), [at(''), at(6)]);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
