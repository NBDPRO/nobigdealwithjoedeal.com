/**
 * tests/estimate-share-draft-2026-12-20.test.js — Grok's Dec 20 QA, P0 #2 + portal.
 *
 * The customer page's 🔗 "Copy customer view link" on a Draft estimate shared it
 * with no question: it stamps sharedWithHomeowner, and the homeowner portal
 * then lists the estimate as "Sent to you" while the CRM reads Draft. Now an
 * estimate that has not been shared or sent asks first, and one with no price
 * is refused. The estimate view also gives up after 15 s with Try again and
 * shows the day it was issued.
 *
 * Run: node tests/estimate-share-draft-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let passed = 0, failed = 0;
function ok(name, cond, d) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (d ? ' — ' + d : '')); } }
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const CB = read('docs/pro/js/customer-bootstrap.module.js');
console.log('1. What counts as already in front of the customer');
{
  const at = CB.indexOf('function _estimateAlreadyOut(est) {');
  const end = CB.indexOf('\n}', at) + 2;
  const c = {};
  vm.createContext(c);
  vm.runInContext(CB.slice(at, end) + '\nthis.f = _estimateAlreadyOut;', c);
  ok('a plain draft is not out', c.f({ grandTotal: 9000 }) === false);
  ok('status "draft" is not out', c.f({ status: 'draft' }) === false);
  ok('shared before is out', c.f({ sharedWithHomeowner: true }) === true);
  ok('sent for signature is out', c.f({ signatureSentAt: { seconds: 1 } }) === true);
  ok('a sent / signed / accepted status is out', ['sent', 'Signed', 'accepted'].every((s) => c.f({ status: s }) === true));
}

console.log('2. The share link asks before putting a Draft in front of the homeowner');
{
  const fnAt = CB.indexOf('window.shareEstimateViewLink = async function(estId) {');
  const ask = CB.indexOf("This estimate has not been sent yet.", fnAt);
  const mint = CB.indexOf("_httpsCallable(window._functions, 'createPortalToken')", fnAt);
  const stamp = CB.indexOf('sharedWithHomeowner: true,', fnAt);
  ok('the question comes before the token and the share stamp', ask > fnAt && mint > ask && stamp > ask);
  ok('a "no" stops it', /const _go = await _ask\([\s\S]{0,200}\);\s*if \(_go !== true\) return;/.test(CB));
  ok('an estimate with no price is refused', /This estimate has no price yet\. Finish it before sharing it with the customer\./.test(CB));
  ok('only a not-yet-out estimate asks', /if \(_shEst && !_estimateAlreadyOut\(_shEst\)\) \{/.test(CB));
  ok('customer.html loads the module at v=67', /customer-bootstrap\.module\.js\?v=67/.test(read('docs/pro/customer.html')));
}

console.log('3. Estimate view: a hung load gives up, the issue date shows');
{
  const EV = read('docs/pro/js/estimate-view.js');
  ok('15 s timeout through AbortController', /var LOAD_TIMEOUT_MS = 15000;/.test(EV) && /signal: ctl \? ctl\.signal : undefined/.test(EV));
  ok('the abort lands on the retry state (the fetch .catch)', /\.catch\(function \(\) \{ showError\(errorStateFor\(0\)\); \}\);/.test(EV) && /case 0:\s*return \{ title: 'Couldn’t load your estimate', retry: true/.test(EV));
  ok('the doc meta line adds "Issued <date>"', /'Issued ' \+ _d\.toLocaleDateString/.test(EV));
  ok('estimate-view.html loads v=9', /js\/estimate-view\.js\?v=9/.test(read('docs/pro/estimate-view.html')));
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
