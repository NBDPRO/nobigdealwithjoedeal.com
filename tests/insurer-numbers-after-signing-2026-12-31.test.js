/**
 * An insurance contract is often signed before the insurer's numbers are in.
 * The deductible and ACV typed on the estimate afterwards must reach the
 * invoice (Dec 31 portal test, item 14: it said "Waiting on the carrier's
 * numbers" for good, because the signed copy's blanks won).
 *
 * Run: node tests/insurer-numbers-after-signing-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const F = path.join(__dirname, '..', 'functions');
const CER = require(path.join(F, 'customer-estimate-rows.js'));
const DR = require(path.join(F, 'deposit-rule.js'));
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

function signedWith(claim) {
  const est = { mode: 'insurance', grandTotal: 8750, total: 8750, rows: [{ code: 'A', desc: 'Roof', total: 8750 }], claim };
  const fields = CER.signedPriceSnapshot(est);
  est.signedPrice = { fields, totalCents: 875000, fingerprint: CER.pricedFingerprint(fields) };
  return est;
}
const KY = { state: 'KY', address: '1 Test St, Covington, KY 41011' }, OH = { state: 'OH', address: '1 Test St, Cincinnati, OH 45202' };
const bill = (est, lead) => DR.invoiceDeposit(DR.fromEstimate(CER.signedView(est), { totalCents: 875000, lead }));

for (const [name, blank] of [['blank claim', { deductible: null, acv: null }], ['claim with a carrier only', { carrier: 'Test Mutual' }], ['no claim yet', undefined]]) {
  const est = signedWith(blank);
  ok(name + ': nothing is billed while the numbers are missing', bill(est, KY).awaitingCarrierNumbers === true);
  est.claim = { carrier: 'Test Mutual', deductible: 1000, acv: 5000 };
  ok('...entered since: the Kentucky invoice has its first payment', bill(est, KY).awaitingCarrierNumbers === false && bill(est, KY).depositCents === 500000, bill(est, KY));
  ok('...and so does the Ohio one', bill(est, OH).awaitingCarrierNumbers === false && bill(est, OH).depositCents > 0, bill(est, OH));
  ok('...and it is not a change the customer has to sign', CER.hasUnsignedChanges(est) === false);
}

let est = signedWith({ deductible: 1000, acv: null });
est.claim = { deductible: 2500, acv: 5000 };
let v = CER.signedView(est);
ok('a deductible that was signed stays as signed; the ACV fills in', v.claim.deductible === 1000 && v.claim.acv === 5000, v.claim);
ok('and changing the signed one still counts as a change', CER.hasUnsignedChanges(est) === true);
est = signedWith({ deductible: 0, acv: 5000 });
est.claim = { deductible: 1000, acv: 5000 };
ok('a signed $0 deductible is a number, not a blank', CER.signedView(est).claim.deductible === 0 && CER.hasUnsignedChanges(est) === true);
est = signedWith({ deductible: null, acv: null });
est.claim = { deductible: 1000, acv: 5000 };
est.grandTotal = est.total = 8850;
v = CER.signedView(est);
ok('a new price beside the numbers is still a change, and the signed price still bills', CER.hasUnsignedChanges(est) === true && v.total === 8750 && v.claim.acv === 5000);
ok('the browser reads the same file', fs.readFileSync(path.join(F, 'customer-estimate-rows.js'), 'utf8') === fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/customer-estimate-rows.js'), 'utf8'));

est = signedWith(undefined);
est.claim = null;
ok('signed with no claim and saved with an empty one: nothing changed', CER.hasUnsignedChanges(est) === false);

console.log('\n  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
