/**
 * tests/quote-floor-at-send-2026-12-29.test.js — the company's price floor and
 * house minimum, checked on the server when a quote goes out (ADD-02).
 *
 *   A. functions/quote-floor.js agrees with the screen (margin-floor.js) on the
 *      same estimates, floor by floor.
 *   B. the house rules, who may go under, and an owner's confirm.
 *   C. the real deal-link handler refuses a rep and never an owner.
 *   D. so do the other two doors (Send for Signature, a contract link).
 *   E. the other packages on a link, and settings that cannot be read.
 *
 * Every figure here is made up. No company's price is in this file.
 * Run: node tests/quote-floor-at-send-2026-12-29.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
module.paths.unshift(path.join(FN, 'node_modules'));
const Q = require(path.join(FN, 'quote-floor.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

const win = {};
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'margin-floor.js'), 'utf8'), { window: win }, { filename: 'margin-floor.js' });
const MF = win.NBDMarginFloor;

// A saved line-item estimate: price before tax and what it costs.
const est = (pre, cost, over) => Object.assign({
  userId: 'alice', companyId: 'co-a', leadId: 'LEAD1', mode: 'cash', priceMode: 'line-item', tier: 'better', selectedTier: 'better',
  grandTotal: Math.round(pre * 107) / 100, tax: Math.round(pre * 7) / 100, taxRate: 0.07,
  materialCost: cost * 0.6, laborCost: cost * 0.4, internal: { hardCost: cost, marginPct: 1 }, rows: [{ code: 'RFG X', desc: 'Roof', total: pre }],
}, over || {});
const profile = (floor, more) => ({ pricing: Object.assign({ marginFloor: { floorPct: floor } }, more || {}) });

console.log('A. the server and the screen judge the same');
{
  let same = 0, seen = 0, under = 0;
  for (const floor of [null, '', 0, 12.5, 30, 40, 94.9, 95, 'x']) {
    for (const pre of [0, 900, 5000, 9999.99, 10000, 14285.71, 14285.72, 20000]) {
      for (const cost of [0, 1, 6000, 9000, 10000]) {
        for (const over of [{}, { mode: 'insurance' }, { internal: { hardCost: cost, marginPct: null } }, { internal: null }, { costUnsetCount: 1 }]) {
          const e = est(pre, cost, over);
          const a = MF.check(Object.assign({}, MF.jobFromEstimate(e), { settings: { floorPct: floor } }));
          const b = Q.findingsOf(e, profile(floor)).find((f) => f.kind === 'margin');
          seen++;
          if (a.state === 'under') under++;
          if ((a.state === 'under') === !!b && (!b || (Math.abs(a.marginPct - b.marginPct) < 1e-9 && a.neededPreTaxCents === b.neededCents))) same++;
          else if (seen - same === 1) console.log('      first difference: ' + JSON.stringify({ floor, pre, cost, over, a, b }));
        }
      }
    }
  }
  ok('every one of ' + seen + ' made-up estimates gets the same answer', same === seen, { same, seen });
  ok('control: many of them are under the floor', under > 50, under);
}
{
  const fee = est(10000, 6500, { rows: [{ code: 'SVC MEAS', total: 900 }, { code: 'UPG X', source: 'passthru', total: 5000 }], lineCosts: [] });
  ok('a fee passed through at face counts as cost; an upgrade row does not', Q.findingsOf(fee, profile(30)).length === 1 && Q.jobOf(fee).costCents === 740000, Q.jobOf(fee));
  ok('a flat line with its own cost counts at that cost', Q.jobOf(est(10000, 6500, { rows: [{ code: 'SVC DUMP', total: 900 }], lineCosts: [{ code: 'SVC DUMP', cost: 300 }] })).costCents === 680000);
}

console.log('\nB. the house rules, the person, the confirm');
{
  const lim = { smallRoofMinimum: { underSq: 10, amount: 4000 }, minHouseSq: 8 };
  const roof = (over) => est(3000, 100, Object.assign({ priceMode: 'per-sq', minSqRule: 1, sq: 9 }, over));
  const kinds = (e, p) => Q.findingsOf(e, p || profile(null, lim)).map((f) => f.kind).join();
  ok('a small roof under the company minimum is found', kinds(roof()) === 'amount');
  ok('at the minimum it is fine', kinds(roof({ grandTotal: 4280, tax: 280 })) === '');
  ok('a house billed under the smallest size is found', kinds(roof({ sq: 7 })) === 'squares');
  ok('a house already raised to that size is fine', kinds(roof({ sq: 5, roofMin: { sq: 8, sqft: 500 }, grandTotal: 4280, tax: 280 })) === '');
  ok('a repair or a line-item job keeps its own minimum', kinds(roof({ priceMode: 'line-item' })) === '');
  ok('a garage, and a quote saved before the rule, are left alone', kinds(roof({ smallBuilding: true })) === '' && kinds(roof({ minSqRule: 0 })) === '' && kinds(roof({ minSqRule: undefined })) === '');
  ok('a member discount taken off after the minimum is not held against it', kinds(roof({ grandTotal: 3852, tax: 252, memberDiscount: { cents: 42800, preTaxCents: 40000, taxCents: 2800 } })) === '');
  ok('a company that set nothing is never checked', Q.findingsOf(roof({ sq: 1 }), {}).length === 0 && Q.findingsOf(est(100, 99), null).length === 0);

  const T = (role, extra) => Object.assign({ companyId: 'co-a' }, role ? { role } : {}, extra || {});
  ok('the owner, a company admin and a platform admin may go under', ['owner', 'company_admin', 'admin'].every((r) => Q.mayGoUnder(T(r), 'x')) && Q.mayGoUnder({}, 'solo') && Q.mayGoUnder({ companyId: 'solo' }, 'solo'));
  ok('a rep, a manager and a member with no role may not', !Q.mayGoUnder(T('sales_rep'), 'x') && !Q.mayGoUnder(T('manager'), 'x') && !Q.mayGoUnder(T(null), 'x'));

  const low = est(10000, 8000), f = Q.findingsOf(low, profile(30));
  const note = (over) => Object.assign({}, low, { floorConfirm: Object.assign({ by: 'carol', role: 'company_admin', marginPct: 20, floorPct: 30 }, over) });
  ok('an admin\'s confirm on this price lets the rep send it', Q.confirmed(note(), f, 'alice'));
  ok('not the rep\'s own, not a manager\'s, not one given at a better margin', !Q.confirmed(note({ by: 'alice' }), f, 'alice') && !Q.confirmed(note({ role: 'manager' }), f, 'alice') && !Q.confirmed(note({ marginPct: 25 }), f, 'alice'));
  const text = Q.refusalText(f);
  ok('the refusal names the margin and the price that clears it, never the cost', /20\.0%/.test(text) && /\$11,429/.test(text) && !/8,000|8000/.test(text), text);
}

(async () => {
  console.log('\nC. the deal link, first send (the real handler)');
  const kit = require('./lib/doc-evidence-kit');
  const SHARED = require(path.join(FN, 'shared.js'));
  const REAL = ['./cancel-window', './customer-estimate-rows', './deal-accepted-tier', './signed-price', './doc-evidence', './ky-insurance-law', './deal-install-date',
    './await-briefly', './deal-packet-logic', './deal-view-logic', './deposit-rule', './estimate-send-logic', './esign-logic', './portal-after-signing', './thursday-video-gate'];
  const world = (who, e, prof) => {
    const store = {
      'leads/LEAD1': { userId: who, companyId: 'co-a', firstName: 'Pat', lastName: 'Smith', address: '5 Vine St, Cincinnati, OH 45202', jobType: 'retail' },
      'estimates/EST1': Object.assign({}, e, { userId: who }),
      'deal_rooms/DEAL0001': { userId: who, companyId: 'co-a', leadId: 'LEAD1', estimateId: 'EST1', status: 'draft', tiers: { better: { price: e.grandTotal } } },
      'companyProfile/co-a': prof,
    };
    const db = kit.makeDb(store);
    const st = kit.makeStorage({ ['deal_rooms/' + who + '/DEAL0001.html']: '<html>deal room</html>' });
    const L = kit.loadHandler('deal-acceptance.js', db, st, { './shared': { callableRateLimit: async () => {}, assertNotViewer: SHARED.assertNotViewer }, './push-functions': {} }, REAL);
    return { db, send: (role) => L.fns.createDealAcceptToken({ auth: { uid: who, token: { role, companyId: 'co-a' } }, data: { dealId: 'DEAL0001' }, rawRequest: { headers: {} } }).then((v) => ({ v }), (err) => ({ err })) };
  };
  let w = world('alice', est(10000, 8000), profile(30)), r = await w.send('sales_rep');
  ok('a rep under the floor is refused and no link is made', !!r.err && r.err.code === 'failed-precondition' && /Not sent/.test(r.err.message) && !w.db._all('deal_accept_tokens').length, r.err && r.err.message);
  w = world('carol', est(10000, 8000), profile(30)); r = await w.send('company_admin');
  ok('a company admin sends the same quote', !r.err && !!r.v.token, r.err && r.err.message);
  w = world('alice', est(12000, 8000), profile(30)); r = await w.send('sales_rep');
  ok('a rep at or over the floor sends', !r.err && !!r.v.token, r.err && r.err.message);
  w = world('alice', est(10000, 8000), profile(null)); r = await w.send('sales_rep');
  ok('no floor set: nothing changes', !r.err && !!r.v.token, r.err && r.err.message);
  w = world('alice', est(10000, 8000, { mode: 'insurance' }), profile(30)); r = await w.send('sales_rep');
  ok('an insurance scope is exempt', !r.err, r.err && r.err.message);

  console.log('\nD. Send for Signature and a contract link (the real handlers)');
  const mod = (names) => names.reduce((o, n) => { o['./' + n] = require(path.join(FN, n + '.js')); return o; }, {});
  const COMMON = ['cancel-window', 'ky-insurance-law', 'esign-logic', 'doc-evidence', 'attic-gate', 'attic-ack'];
  const prof = (floor) => Object.assign({ brand: { legalName: 'Acme Roofing LLC', entityName: 'Acme Roofing LLC', contact: { mailingAddress: '1 Main St, Cincinnati, OH 45202' } } }, profile(floor));
  const P = 'documents/alice/LEAD1/d-1.html';
  const CONTRACT = '<!DOCTYPE html><html><head><title>Roofing Contract</title></head><body><h1>Roofing Contract</h1><!--nbd-cancel-packet:start--><section data-nbd-cancel-by="2026-11-17"><h2>Notice of Right to Cancel</h2>'
    + '<div data-nbd-noc="ftc"><p>NOTICE OF CANCELLATION. NOT LATER THAN MIDNIGHT OF November 17, 2026</p></div><div data-nbd-noc="ftc"><p>NOTICE OF CANCELLATION. NOT LATER THAN MIDNIGHT OF November 17, 2026</p></div></section><!--nbd-cancel-packet:end-->'
    + '<div data-nbd-sig="homeowner" data-nbd-sig-required="1"><canvas width="300" height="100"></canvas></div></body></html>';
  const door = async (which, role, e, floor) => {
    const db = kit.makeDb({
      'leads/LEAD1': { userId: 'alice', companyId: 'co-a', firstName: 'Pat', lastName: 'Smith', address: '5 Vine St, Cincinnati, OH 45202', email: 'pat@example.test', jobType: 'retail', primaryEstimateId: 'EST1' },
      'estimates/EST1': e, 'companyProfile/co-a': prof(floor), 'leads/LEAD1/documents/d1': { type: 'contract', typeName: 'Roofing Contract', htmlPath: P, userId: 'alice' },
    });
    const st = kit.makeStorage({ [P]: CONTRACT }), auth = { uid: 'alice', token: { role, companyId: 'co-a' } };
    try {
      if (which === 'contract') {
        const names = COMMON.concat(['lead-artifact-paths', 'await-briefly', 'signed-price', 'path-owner']);
        await kit.loadHandler('remote-signing.js', db, st, mod(names), ['crypto']).fns.createSignRequest({ auth, data: { leadId: 'LEAD1', docId: 'd1', signerEmail: 'pat@example.test', signerName: 'Pat Smith' } });
      } else {
        const stubs = Object.assign(mod(COMMON.concat(['esign-stamp', 'estimate-esign-pdf', 'customer-estimate-rows', 'deposit-plan-view', 'cancel-notice-pdf'])), { './integrations/heartbeat': { onSchedule: (o, h) => h } });
        const io = kit.loadHandler('esign-io.js', db, st, stubs, []).fns;
        await kit.loadHandler('esign-envelope.js', db, st, Object.assign({ './esign-io': io }, stubs), ['crypto']).fns.sendEstimateEnvelope({ auth, data: { estimateId: 'EST1', signers: [{ name: 'Pat Smith', email: 'pat@example.test' }] } });
      }
      return '';
    } catch (err) { return String(err && err.message); }
  };
  for (const [which, name] of [['sign', 'Send for Signature'], ['contract', 'a contract link']]) {
    const low = await door(which, 'sales_rep', est(10000, 8000), 30);
    ok(name + ': a rep under the floor is refused', /^Not sent: .*20\.0% margin/.test(low), low);
    ok(name + ': an admin is not, and nor is a rep over the floor', !/Not sent: /.test(await door(which, 'company_admin', est(10000, 8000), 30)) && !/Not sent: /.test(await door(which, 'sales_rep', est(12000, 8000), 30)));
  }

  console.log('\nE. a package the link offers beside the chosen one');
  const other = est(12000, 8000, { tierRows: { v: 1, tiers: { good: est(9000, 8000) } } });
  ok('the cheaper package under the floor is found, and only when it is offered',
    Q.findingsOf(other, profile(30), ['good', 'better']).map((x) => x.tier).join() === 'good' && !Q.findingsOf(other, profile(30), ['better']).length);
  const gone = { doc: () => ({ get: async () => { throw new Error('offline'); } }) };
  const ask = (db, o) => Q.refusalAtSend(db, Object.assign({ est: est(10000, 8000), sender: { uid: 'alice', token: { role: 'sales_rep', companyId: 'co-a' } }, companyId: 'co-a' }, o));
  ok('settings that cannot be read do not stop a send', (await ask(gone)) === null);
  ok('with the settings in hand no read is made', /Not sent/.test(await ask(gone, { profile: profile(30) })));
  ok('the owner costs no read at all', (await ask(null, { sender: { uid: 'co-a', token: {} } })) === null);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
