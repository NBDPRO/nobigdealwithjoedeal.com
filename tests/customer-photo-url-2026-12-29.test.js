'use strict';
/**
 * The supplement and estimate photo pickers put the stripped copy of a job
 * photo on paper, not the file the phone wrote, which can carry the GPS
 * position of the house (2026-12-29).
 *
 * What the customer's own pages are given is portal-files-2026-12-30.test.js.
 *   node tests/customer-photo-url-2026-12-29.test.js
 */
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

['docs/pro/js/supplement-ui.js', 'docs/pro/js/estimate-v2-ui.js'].forEach((f) => ok(path.basename(f) + ' picks the stripped copy',
  /const link = \(p\.urls && \(p\.urls\.full \|\| p\.urls\.med\)\) \|\| p\.url;/.test(read(f)) && !/list\.push\(\{ id: d\.id, url: p\.url/.test(read(f))));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
