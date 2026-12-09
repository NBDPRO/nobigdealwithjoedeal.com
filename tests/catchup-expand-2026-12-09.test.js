/**
 * tests/catchup-expand-2026-12-09.test.js — Catch up my numbers, won-job card (Joe, 2026-12-09):
 * kind of work, paid by, change orders. Runs the REAL docs/pro/js/catchup-logic.js.
 *
 *   - the package question is for roof replacements (an unset kind of work still asks, as before)
 *   - the new questions are optional: they never change "jobs done"
 *   - a change order adds to the booked price, keeps the sold price on record, and stacks
 *
 * Zero deps. Run: node tests/catchup-expand-2026-12-09.test.js
 */
'use strict';
const path = require('path');
let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const L = require(path.join('..', 'docs/pro/js/catchup-logic.js'));
const N = require(path.join('..', 'docs/pro/js/numbers-logic.js'));

console.log('PACKAGE ONLY FOR ROOF REPLACEMENTS');
const won = (extra) => Object.assign({ id: 'L1', stage: 'closed', jobValue: 9000, closedAt: new Date(2026, 8, 1) }, extra);
const ctxPaid = { collectedByLead: { L1: 9000 }, costed: { L1: 1 } };
ok('kind of work not set: package still asked (as before)', L.missingFor(won({}), ctxPaid).package === true);
ok('roof replacement: package asked', L.missingFor(won({ workCategory: 'roof_replacement' }), ctxPaid).package === true);
ok('gutters: package not asked', L.missingFor(won({ workCategory: 'gutters' }), ctxPaid).package === false);
ok('roof replacement with a package sold: nothing missing', L.missingCount(L.missingFor(won({ workCategory: 'roof_replacement', soldTier: 'better' }), ctxPaid)) === 0);
ok('gutters with no package: nothing missing (the job can finish)', L.missingCount(L.missingFor(won({ workCategory: 'gutters' }), ctxPaid)) === 0);

console.log('\nOPTIONAL QUESTIONS NEVER COUNT');
const e0 = L.extrasFor(won({}));
ok('unset: both extras are open', e0.workCategory && e0.paidBy);
const e1 = L.extrasFor(won({ workCategory: 'siding', jobType: 'cash' }));
ok('answered: both closed', !e1.workCategory && !e1.paidBy);
ok('an unknown value is treated as unanswered', L.extrasFor(won({ workCategory: 'zzz', jobType: 'zzz' })).workCategory);
ok('"jobs done" ignores them: same missing keys as before', L.MISSING_KEYS.join() === 'payment,closeDate,package,costs');

console.log('\nCHANGE ORDERS');
const a = L.addChangeOrder({ jobValue: 10000 }, 'Extra layer', 850, 1);
ok('adds to the booked price', a.ok && a.patch.jobValue === 10850);
ok('the sold price stays on record', a.patch.originalJobValue === 10000);
const b = L.addChangeOrder({ jobValue: 10000, ...a.patch }, 'Fascia', -200, 2);
ok('a second one stacks on the first; a credit subtracts', b.ok && b.patch.jobValue === 10650 && b.patch.originalJobValue === 10000 && b.patch.changeOrders.length === 2);
ok('total of change orders in cents', L.changeOrdersCents({ changeOrders: b.patch.changeOrders }) === 65000);
ok('no description is refused', L.addChangeOrder({ jobValue: 100 }, '  ', 5).reason === 'label');
ok('a zero or blank amount is refused', L.addChangeOrder({ jobValue: 100 }, 'x', '').reason === 'amount');
ok('a credit bigger than the job is refused', L.addChangeOrder({ jobValue: 100 }, 'x', -500).reason === 'negative');
ok('cents stay exact (no float drift)', L.addChangeOrder({ jobValue: 100.1 }, 'x', 0.2).patch.jobValue === 100.3);
ok('booked cents follow the new job value', N.bookedCents({ jobValue: b.patch.jobValue }) === 1065000);

console.log('\n──────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
