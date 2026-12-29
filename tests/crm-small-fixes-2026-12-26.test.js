/**
 * tests/crm-small-fixes-2026-12-26.test.js
 *
 * Four small CRM faults from a live walk (J-074). Made-up data only.
 *   1. An email with digits in it also listed estimates whose AMOUNT, and customers whose
 *      PHONE, held those digits (top bar, Cmd+K palette, pipeline search box).
 *   2. The job value question offered "OK" / "Cancel" and printed "$525.5".
 *   3. A stage name added to two pipelines showed twice in the stage list with nothing to
 *      tell the two apart.
 * (Build Estimate losing its customer: tests/estimate-new-is-new-2026-12-10.test.js, section 6.)
 *
 * Zero deps. Run: node tests/crm-small-fixes-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail))); }
}
// A function (or const arrow) lifted out of a file by its first line, up to the line that closes it.
function lift(src, start, indent) {
  const at = src.indexOf(start);
  if (at < 0) throw new Error('not found: ' + start);
  const end = src.indexOf('\n' + indent + '}', at);
  return src.slice(at, src.indexOf('\n', end + 1));
}

const LEADS = [
  { id: 'A', firstName: 'Pat', lastName: 'Sample', phone: '555-010-0111', email: 'pat482@example.com', address: '1 Oak St' },
  { id: 'B', firstName: 'Lee', lastName: 'Other', phone: '555-014-8200', email: 'lee@example.com', address: '2 Elm St' },
];
const ESTS = [
  { id: 'E1', leadId: 'A', total: 900 },
  { id: 'E2', leadId: 'B', total: 14820 },
];

console.log('1. searching an email');
{
  const src = read('docs/pro/js/global-search.js');
  const box = vm.createContext({});
  vm.runInContext('const MAX_RESULTS_PER_GROUP = 8;\n'
    + lift(src, '  function normalize(s)', '  ') + '\n' + lift(src, '  function leadName(l)', '  ') + '\n'
    + lift(src, '  function searchEstimates(', '  ') + '\nthis.f = searchEstimates;', box);
  const f = (q) => box.f(q, ESTS, LEADS).map((r) => r.estimate.id);
  ok('top bar: an email never matches an estimate by amount', f('pat482@example.com').length === 0, f('pat482@example.com'));
  ok('top bar: an address with a number does not either', f('482 oak').length === 0, f('482 oak'));
  ok('top bar: an amount still finds its estimate', f('14820').join() === 'E2' && f('$14,820').join() === 'E2', [f('14820'), f('$14,820')]);
}
{
  const src = read('docs/pro/js/crm-pipeline.js');
  let q = '';
  const box = vm.createContext({ document: { getElementById: (id) => (id === 'crmSearch' ? { value: q } : null) } });
  vm.runInContext(lift(src, 'function _crmSearchFilter(leads)', '') + '\nthis.f = _crmSearchFilter;', box);
  const f = (s) => { q = s; return box.f(LEADS).map((l) => l.id).join(); };
  ok('pipeline: an email finds only its own customer', f('pat482@example.com') === 'A', f('pat482@example.com'));
  ok('pipeline: a phone number still matches however it is typed', f('(555) 014-8200') === 'B' && f('5550148200') === 'B', [f('(555) 014-8200'), f('5550148200')]);
}
{
  const line = (read('docs/pro/js/command-palette.js').match(/^ {4}const qDigits = .*$/m) || [''])[0];
  const digits = (q) => vm.runInNewContext('(function (q) {' + line + ' return qDigits; })')(q);
  ok('palette: an email gives no phone digits, a phone number does', digits('pat482@example.com') === '' && digits('(555) 014') === '555014', [digits('pat482@example.com'), digits('(555) 014')]);
}

console.log('2. the job value question');
{
  const boot = read('docs/pro/js/dashboard-bootstrap.module.js');
  const line = (boot.match(/^ {2}const _usd = .*$/m) || [''])[0];
  const usd = vm.runInNewContext(line.replace('const _usd =', '') || 'null');
  ok('money reads $17,160 and $525.50', usd && usd(17160) === '$17,160' && usd(525.5) === '$525.50', usd && [usd(17160), usd(525.5)]);
  const both = boot + read('docs/pro/js/customer-photo-report-generator.js');
  const asks = both.match(/instead\?[^`]*`,\n\s*\{ confirmText: `Use \$\{_?usd\([^`]*`, cancelText: `Keep \$\{_?usd\([^`]*` \}/g) || [];
  ok('all three places ask with "Use $X" and "Keep $Y"', asks.length === 3, asks.length);
  ok('the two that save say the estimate is saved either way', (both.match(/instead\? The estimate is saved either way\./g) || []).length === 2);
}
{
  // The real dialog, on a tiny fake page.
  const made = [];
  const el = () => { const e = { style: {}, setAttribute() {}, appendChild(c) { made.push(c); }, addEventListener(t, fn) { e['on' + t] = fn; }, remove() {}, focus() {} }; return e; };
  const doc = { createElement: el, head: el(), body: el(), documentElement: el(), addEventListener() {}, removeEventListener() {}, querySelector: () => null, getElementById: () => null };
  const w = { document: doc, navigator: {}, matchMedia: () => ({ matches: false }), addEventListener() {}, setTimeout: () => 0, console, open() {} };
  w.window = w;
  vm.runInNewContext(read('docs/pro/js/standalone-compat.js'), w);
  const btn = (id) => made.filter((x) => x && x.id === id).pop();
  w.nbdConfirm('Which?', { confirmText: 'Use $5', cancelText: 'Keep $9' });
  ok('the dialog shows the two labels', btn('nbd-dialog-confirm').textContent === 'Use $5' && btn('nbd-dialog-cancel').textContent === 'Keep $9');
  w.nbdConfirm('Sure?');
  ok('every other question still says OK and Cancel', btn('nbd-dialog-confirm').textContent === 'OK' && btn('nbd-dialog-cancel').textContent === 'Cancel');
}

console.log('3. two stages with one name');
{
  const src = read('docs/pro/js/dashboard-bootstrap.module.js');
  const sel = { value: '', innerHTML: '', appendChild() {} };
  const custom = (label) => ({ label, track: 'custom' });
  const box = vm.createContext({
    window: {
      STAGE_META: { new: { label: 'New Lead', track: 'shared' }, custom_x: custom('Sample Stage'), custom_x_2: custom('Sample Stage'), custom_y: custom('Only One') },
      KANBAN_VIEWS: { cash: { label: 'Cash Pipeline', stages: ['new', 'custom_x'] }, service: { label: 'Service Pipeline', stages: ['custom_x_2', 'custom_y'] } },
    },
    document: { getElementById: () => sel }, STAGE_META: {}, KANBAN_VIEWS: {},
  });
  vm.runInContext(lift(src, '  const _STAGE_GROUPS = [', '  ').split('\n  ];')[0] + '\n  ];\n'
    + lift(src, '  function _stageGroupFor(', '  ') + '\n' + lift(src, '  function refreshStageOptions(', '  ') + '\nrefreshStageOptions("");', box);
  ok('each says which pipeline it is in', /value="custom_x">Sample Stage \(Cash Pipeline\)</.test(sel.innerHTML) && /value="custom_x_2">Sample Stage \(Service Pipeline\)</.test(sel.innerHTML), sel.innerHTML);
  ok('a name used once is left alone', />Only One</.test(sel.innerHTML) && />New Lead</.test(sel.innerHTML));
}

console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
