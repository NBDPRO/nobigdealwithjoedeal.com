/**
 * tests/customer-p2-sweep-2026-12-21.test.js — J-006 sweep, desktop P2s.
 *
 *   SWP-009  Esc in the address suggestion list closes the list only, not
 *            the Add Lead modal around it (the key is stopped there).
 *   SWP-015  A timeline filter that matches nothing says so.
 *
 * Runs the real code cut out of dashboard-ui.js and customer-bootstrap.module.js.
 * Run: node tests/customer-p2-sweep-2026-12-21.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, d) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (d ? ' — ' + d : '')); } }

console.log('\nSWP-009 — Esc closes the address list, not the modal');
{
  const UI = K.read('docs/pro/js/dashboard-ui.js');
  function run(display) {
    const listeners = {};
    const input = { value: '12 Main', addEventListener: (t, fn) => { listeners[t] = fn; }, contains: () => false };
    const drop = { style: { display }, innerHTML: '', contains: () => false, querySelectorAll: () => [], querySelector: () => null };
    const ctx = vm.createContext({
      window: { _acResults: {}, _acCallbacks: {} },
      document: { getElementById: (id) => (id === 'lAddr' ? input : id === 'ac-lAddr' ? drop : null), addEventListener() {} },
      _acTimers: {}, setTimeout: () => 0, clearTimeout() {}, fetchAcSuggestions() {}, selectAcItem() {}, renderAcDrop() {}, hideAcDrop() {},
    });
    vm.runInContext(K.sliceFn(UI, 'initAddressAutocomplete', { unique: true }) + '\nthis.__init = initAddressAutocomplete;', ctx);
    ctx.__init('lAddr');
    const ev = { key: 'Escape', stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    listeners.keydown(ev);
    return { ev, drop };
  }
  const open = run('block');
  ok('list open: Esc hides the list', open.drop.style.display === 'none');
  ok('…and stops there, so the modal stays open with the draft', open.ev.stopped === true && open.ev.prevented === true);
  const never = run('');
  ok('list never opened (hidden by its class): Esc goes on to close the modal', never.ev.stopped === false);
  const closed = run('none');
  ok('list closed: Esc goes on to close the modal', closed.ev.stopped === false);
}

console.log('\nSWP-015 — a timeline filter with no matches says so');
{
  const BOOT = K.read('docs/pro/js/customer-bootstrap.module.js');
  const a = BOOT.indexOf('window.filterTimeline = function');
  const FN = BOOT.slice(a, BOOT.indexOf('\n};', a) + 3);
  function mkEl(type) {
    const cls = new Set();
    return { type, hidden: false, textContent: '', className: '', id: '', children: [],
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      getAttribute: (k) => (k === 'data-type' ? type : null), appendChild(ch) { this.children.push(ch); if (ch.id) byId[ch.id] = ch; return ch; } };
  }
  const byId = {};
  const list = mkEl(null); byId.timelineList = list;
  const items = [mkEl('stage'), mkEl('photo')];
  const doc = {
    getElementById: (id) => byId[id] || null,
    createElement: () => mkEl(null),
    querySelectorAll: (sel) => (sel === '#timelineList .timeline-item' ? items : []),
  };
  const win = {};
  const ctx = vm.createContext({ window: win, document: doc, applyTimelineCollapse() {} });
  vm.runInContext(FN, ctx);
  const pill = { textContent: 'Calls & Texts', classList: { add() {} } };
  win.filterTimeline('communication', pill);
  const empty = byId.tlFilterEmpty;
  ok('no calls or texts: a line names the empty filter', !!empty && empty.hidden === false && empty.textContent === 'Nothing under Calls & Texts yet.', empty && empty.textContent);
  win.filterTimeline('stage', { textContent: 'Stage Changes', classList: { add() {} } });
  ok('a filter with matches hides the line again', empty.hidden === true);
  win.filterTimeline('all', null);
  ok('All shows every entry and no empty line', empty.hidden === true && items.every((i) => !i.classList.contains('tl-hidden')));
}

// SWP-019 (Joe, 2026-12-21: option 1): the label stays "CRM ID"; an empty ID reads "Not assigned yet".
{
  const QQ = require('fs').readFileSync(require('path').join(__dirname, '..', 'docs/pro/js/quick-quote.js'), 'utf8');
  ok('Quick Quote: an empty CRM ID reads "Not assigned yet", other empty rows keep "Not on the record"',
    QQ.includes("['CRM ID', c.crmId]") && QQ.includes("kv[0] === 'CRM ID' ? 'Not assigned yet' : 'Not on the record'"));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
