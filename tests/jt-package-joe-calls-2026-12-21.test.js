/**
 * tests/jt-package-joe-calls-2026-12-21.test.js — Joe's three roof package
 * calls (2026-12-21, "Fix all five", CRM sweep J-052):
 *
 *   1. A waste factor typed on the estimate prices the package when it is
 *      above the pitch's own waste (it never lowers it). Compact Home's baked
 *      1.10 waste is raised to the 1.15 floor Joe locked on 2026-12-19.
 *   2. Full Redeck: the decking lines (catalog sub 'decking') are not included
 *      in the per-square package price; they keep their own line price on top,
 *      so a redeck costs more than a plain reroof.
 *   3. Economy is offered on the Job Templates build screen for a roof package.
 *
 * Real engine + real job-templates-ui.js in a fake DOM. Invented book costs.
 *
 * Zero deps. Run: node tests/jt-package-joe-calls-2026-12-21.test.js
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

const BOOK = { jobItem: () => ({ materialCost: 1, laborCost: 2 }), jobItemKeys: () => [], crewDayRates: () => null };
const tierIds = (html) => (html.match(/data-jt-action="set-tier" data-id="([a-z]+)"/g) || []).map((s) => s.replace(/.*data-id="([a-z]+)"/, '$1'));
const onTier = (html) => { const m = html.match(/class="on" data-jt-action="set-tier" data-id="([a-z]+)"/); return m ? m[1] : null; };

(function () {
  const env = stack({ NBDCatalogCosts: BOOK });
  const JT = env.win.JobTemplates;
  const res = (id, meas, tier) => JT.resolveSelection([{ templateId: id }], { tier: tier || 'better', jobMode: 'cash', measurements: Object.assign({ rawSqft: 2000, pitch: 6 }, meas || {}) });

  section('1. typed waste factor');
  const base = res('jt_fr_asphalt_better', { waste: 1.15 });
  const typed = res('jt_fr_asphalt_better', { waste: 1.30 });
  ok('control: the package prices', base.perSq && base.perSq.subtotal > 0, base.perSq);
  ok('a typed 1.30 waste prices the package at 1.30', typed.perSq && typed.perSq.waste === 1.30 && typed.perSq.subtotal > base.perSq.subtotal, [typed.perSq && typed.perSq.waste, typed.perSq && typed.perSq.subtotal, base.perSq.subtotal]);
  const low = res('jt_fr_asphalt_better', { waste: 1.05, pitch: 9 });
  ok('a typed waste below the pitch\'s own never lowers it (9/12 keeps 1.17)', low.perSq && low.perSq.waste === 1.17, low.perSq && low.perSq.waste);
  const compact = env.win.NBD_JOB_TEMPLATES.find((t) => t.id === 'jt_fr_compact_home');
  ok('Compact Home\'s baked waste is the 1.15 floor', compact && compact.measurements && compact.measurements.waste === 1.15, compact && compact.measurements);

  section('2. Full Redeck costs more than a plain reroof');
  const reroof = res('jt_fr_asphalt_better');
  const redeck = res('jt_fr_full_redeck');
  const isDeck = (l) => /^RFG (OSB|PLY)/.test(l.code || ''); // catalog sub 'decking'
  const deck = (redeck.lines || []).filter(isDeck);
  ok('control: the redeck carries a decking line', deck.length >= 1, (redeck.lines || []).map((l) => l.code));
  ok('the decking line is not "included" (keeps its own price)', deck.every((l) => (l.tags || []).indexOf('in-roof-package') === -1 && Number(l.retailTotal) > 0), deck.map((l) => [l.code, l.retailTotal]));
  ok('the other scope lines are still included', (redeck.lines || []).filter((l) => !/^JT PKG-/.test(l.code) && !isDeck(l)).every((l) => (l.tags || []).indexOf('in-roof-package') !== -1), (redeck.lines || []).filter((l) => !/^JT PKG-/.test(l.code) && !isDeck(l) && (l.tags || []).indexOf('in-roof-package') === -1).map((l) => l.code));
  ok('Full Redeck totals more than the same plain reroof', redeck.totals && reroof.totals && redeck.totals.total > reroof.totals.total, [redeck.totals && redeck.totals.total, reroof.totals && reroof.totals.total]);

  section('3. Economy on the build screen');
  const ui = stack({ NBDCatalogCosts: BOOK });
  ui.click('quick-use', 'jt_fr_asphalt_good');
  ok('Economy is offered first for a roof package', tierIds(ui.body())[0] === 'economy', tierIds(ui.body()));
  ui.click('set-tier', 'economy');
  ok('...and can be picked', onTier(ui.body()) === 'economy', onTier(ui.body()));
  const eco = res('jt_fr_asphalt_good', {}, 'economy');
  const good = res('jt_fr_asphalt_good', {}, 'good');
  ok('Economy prices the package at the Economy rate (below Good)', eco.perSq && good.perSq && eco.perSq.tier === 'economy' && eco.perSq.subtotal < good.perSq.subtotal, [eco.perSq && eco.perSq.subtotal, good.perSq && good.perSq.subtotal]);
  const rep = stack({ NBDCatalogCosts: BOOK });
  const repairId = rep.win.NBD_JOB_TEMPLATES.find((t) => t.tierPriced === true && t.pricing !== 'tierRates');
  ok('control: no tier-priced template outside the roof packages (nothing else gains Economy)', !repairId, repairId && repairId.id);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
