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
const { matchBrace } = require('./lib/src-kit');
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
(async () => {
  // Run the real shareEstimateViewLink (and the real _estimateAlreadyOut) over
  // spies: what it asks, whether it mints a token, whether it stamps the share.
  const at = CB.indexOf('window.shareEstimateViewLink = async function(estId) {');
  const body = CB.slice(at, matchBrace(CB, CB.indexOf('{', at)) + 1);
  const outAt = CB.indexOf('function _estimateAlreadyOut(est) {');
  const outFn = CB.slice(outAt, matchBrace(CB, CB.indexOf('{', outAt)) + 1);
  async function run(est, answer) {
    const log = { asked: [], toasts: [], minted: 0, stamped: [], copied: [] };
    const store = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };
    const win = {
      _customerId: 'L1', _customerEstimates: [est], _user: { uid: 'u1' }, location: { origin: 'https://x.test' },
      nbdConfirm: (m) => { log.asked.push(m); return Promise.resolve(answer); },
      _functions: {}, _httpsCallable: () => async () => { log.minted++; return { data: { token: 'T', expiresAt: Date.now() + 864e5 } }; },
    };
    const c = {
      window: win, showToast: (m, t) => log.toasts.push([m, t]), localStorage: store(), sessionStorage: store(),
      navigator: { userAgent: 'Desktop', clipboard: { writeText: async (u) => { log.copied.push(u); } } },
      db: {}, doc: (_db, col, id) => col + '/' + id, serverTimestamp: () => 'TS',
      updateDoc: async (ref, data) => { log.stamped.push([ref, data]); }, Date, JSON, console: { warn() {} },
    };
    vm.createContext(c);
    vm.runInContext(outFn + '\n' + body, c);
    await win.shareEstimateViewLink(est.id);
    return log;
  }
  const draft = { id: 'E1', status: 'draft', grandTotal: 9000 };
  let r = await run(draft, false);
  ok('a Draft asks first', r.asked.length === 1 && r.asked[0].indexOf('has not been sent yet') !== -1, JSON.stringify(r.asked));
  ok('a "no" mints nothing and shares nothing', r.minted === 0 && r.stamped.length === 0 && r.copied.length === 0);
  r = await run(draft, true);
  ok('a "yes" mints the token, stamps the share and copies the link',
    r.minted === 1 && r.stamped.length === 1 && r.stamped[0][0] === 'estimates/E1' && r.stamped[0][1].sharedWithHomeowner === true && r.copied.length === 1);
  r = await run({ id: 'E2', status: 'draft', grandTotal: 0 }, true);
  ok('an estimate with no price is refused, with no question', r.asked.length === 0 && r.minted === 0 && r.stamped.length === 0
    && r.toasts.some((t) => t[1] === 'error' && /no price yet/.test(t[0])));
  r = await run({ id: 'E3', sharedWithHomeowner: true, grandTotal: 9000 }, false);
  ok('an estimate already shared does not ask again', r.asked.length === 0 && r.minted === 1 && r.stamped.length === 1);
  // customer.html's ?v= bump is covered by asset-version-consistency-2026-11-14.

console.log('3. Estimate view: a hung load gives up, the issue date shows');
{
  const EV = read('docs/pro/js/estimate-view.js');
  ok('15 s timeout through AbortController', /var LOAD_TIMEOUT_MS = 15000;/.test(EV) && /signal: ctl \? ctl\.signal : undefined/.test(EV));
  ok('the abort lands on the retry state (the fetch .catch)', /\.catch\(function \(\) \{ showError\(errorStateFor\(0\)\); \}\);/.test(EV) && /case 0:\s*return \{ title: 'Couldn’t load your estimate', retry: true/.test(EV));
  ok('the doc meta line adds "Issued <date>"', /'Issued ' \+ _d\.toLocaleDateString/.test(EV));
  // estimate-view.html's ?v= bump is covered by asset-version-consistency-2026-11-14.
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
})().catch((e) => { console.log('  ✗ threw — ' + (e && e.stack)); process.exit(1); });
