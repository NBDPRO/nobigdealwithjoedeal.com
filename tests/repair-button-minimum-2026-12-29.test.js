/**
 * tests/repair-button-minimum-2026-12-29.test.js
 *
 * The estimate builder's Small Repair button charged at least $2,500 whatever
 * the company's Repair Minimum said (Joe, 2026-12-29: "Draft it"). It now uses
 * that setting on new quotes. Prices here are made up.
 *
 *   A. a set Repair Minimum is the button's floor, lower or higher than $2,500
 *   B. left at 0, blank or unreadable: the button keeps its own floor, as before
 *   C. a job that comes to more than the minimum is never moved
 *   D. a saved quote keeps the minimum it was priced on, old ones included
 *   E. Shingle Patch, the roof buttons and a hand-built repair are unchanged
 *   F. the settings help says so
 *
 * Run: node tests/repair-button-minimum-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('Small Repair uses the company\'s Repair Minimum');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));
const cents = (n) => Math.round(Number(n) * 100);

function builder(repairMin) {
  const W = world(true);
  const byId = {};
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  const real = W.EstimateBuilderV2.loadSettings;
  const b = { min: repairMin };
  W.EstimateBuilderV2.loadSettings = function () { return Object.assign({}, real.apply(this, arguments), { minRepairCharge: b.min }); };
  const V2 = W.EstimateV2UI;
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  const est = () => V2._test.effectiveEstimate();
  return Object.assign(b, { W, V2, st: () => V2.getState(), est, save: () => copy(V2._test.buildSavePayload(est(), V2.getState())),
    reopen: (doc) => { W._estimates = [copy(doc)]; return V2._test.rehydrateFromSaved(doc.id) !== false; } });
}
const small = (min) => { const b = builder(min); b.V2.loadPreset('small-repair'); return b; };

// The work itself, with no floor at all.
const bare = (() => { const b = small(0); b.st().minJobCharge = 0; return cents(b.est().total); })();
ok('control: the scope comes to less than $2,500 on its own', bare > 0 && bare < 250000, bare);

// A
[bare / 100 + 100, 3100].forEach((min) => {
  const e = small(min).est();
  ok('a Repair Minimum of $' + min + ' is what it charges', cents(e.total) === cents(min) && e.minJobApplied === true, [e.total, e.minJobApplied]);
});

// B
[0, '', null, undefined, 'abc', -5].forEach((min) => {
  const e = small(min).est();
  ok('Repair Minimum ' + JSON.stringify(min) + ': the button keeps $2,500', cents(e.total) === 250000 && e.minJobApplied === true, e.total);
});

// C
{
  const e = small(200).est();
  ok('a minimum under the work\'s own price changes nothing', cents(e.total) === bare && !e.minJobApplied, [e.total, bare]);
}

// D
{
  const min = bare / 100 + 100;
  const b = small(min), doc = Object.assign({ id: 'e1' }, b.save());
  ok('saved: the total and the minimum it was priced on', cents(doc.grandTotal) === cents(min) && doc.minJobCharge === min, [doc.grandTotal, doc.minJobCharge]);
  const later = builder(min + 500);
  ok('reopened after the setting moved: the same total', later.reopen(doc) && cents(later.est().total) === cents(min), later.est().total);
  const old = Object.assign({ id: 'e2' }, small(0).save());
  const now = builder(min);
  ok('a quote saved at $2,500 before this stays at $2,500', cents(old.grandTotal) === 250000 && now.reopen(old) && cents(now.est().total) === 250000, now.est().total);
}

// E
{
  const run = (key, min) => { const b = builder(min); b.V2.loadPreset(key); return [b.st().minJobCharge, b.est() && cents(b.est().total)]; };
  ok('Shingle Patch keeps its own floor', JSON.stringify(run('shingle-patch', 900)) === JSON.stringify(run('shingle-patch', 0)), [run('shingle-patch', 900), run('shingle-patch', 0)]);
  ok('a roof button carries no floor of its own', run('storm-claim', 900)[0] === null);
  const b = small(900);
  b.V2.loadPreset('shingle-patch');
  ok('pressing another button after it drops the Repair Minimum', b.st().minJobCharge === 500, b.st().minJobCharge);
}

// F
{
  const page = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/dashboard.html'), 'utf8');
  ok('the help under Repair Minimum names the button', /The Small Repair button uses it too when it is above 0/.test(page) && !/templates and presets carry their own minimums/.test(page));
}

t.done();
