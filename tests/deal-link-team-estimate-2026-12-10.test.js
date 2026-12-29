/**
 * tests/deal-link-team-estimate-2026-12-10.test.js — the deal-room link (Send to
 * homeowner / Sign on this phone) for an estimate that belongs to a teammate.
 *
 * Team access (owner's decision, 2026-12-10, "Owner and managers can") lets a
 * manager open, save and e-sign a rep's estimate. The V2 builder's other two
 * send buttons go through the Close Board: the builder saves, makes a deal room
 * that is the CALLER's own (deal_rooms read, create and update are owner-only,
 * and a manager's client never holds the rep's deal), then asks
 * createDealAcceptToken for the homeowner link. That handler only ever binds a
 * link to an estimate the DEAL's owner made, so for a manager on a rep's
 * estimate it used to mint a link with NO estimate on it: no price check at
 * acceptance (a re-priced estimate would still accept at the old price), and
 * the accepted package never reaching the rep's estimate. A link that looks
 * live and is half-bound is worse than a clear "no".
 *
 * So the handler now refuses that one case, plainly, and everything else is
 * left exactly as it was:
 *   - a deal whose estimate is a SAME-COMPANY teammate's: failed-precondition
 *     with a message that names the way that works (Send for Signature)
 *   - the deal owner's own estimate: unchanged, the link carries estimate and price
 *   - another company's estimate, a deleted one, none: unchanged, the estimate is
 *     simply not bound (the handler never trusted a client-written estimateId)
 *   - the deal not being the caller's ("Not your deal"), a viewer, the platform
 *     admin: unchanged
 *
 * Real functions/deal-acceptance.js against an in-memory Firestore + Storage.
 * Run: node tests/deal-link-team-estimate-2026-12-10.test.js
 */
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
module.paths.unshift(path.join(FN, 'node_modules'));
const kit = require('./lib/doc-evidence-kit');
const SHARED = require(path.join(FN, 'shared.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
async function call(fn, request) {
  try { return { value: await fn(request), error: null }; } catch (e) { return { value: null, error: e }; }
}

const CO = 'co-a';
const WHO = {
  alice: { uid: 'alice', token: { role: 'sales_rep', companyId: CO } },
  eve: { uid: 'eve', token: { role: 'manager', companyId: CO } },
  carol: { uid: 'carol', token: { role: 'company_admin', companyId: CO } },
  vic: { uid: 'vic', token: { role: 'viewer', companyId: CO } },
  root: { uid: 'root', token: { role: 'admin' } },
};
const LEAD = { userId: 'alice', companyId: CO, firstName: 'Pat', lastName: 'Smith', address: '5 Vine St, Cincinnati, OH 45202', jobType: 'retail' };
const EST = { userId: 'alice', companyId: CO, leadId: 'LEAD1', mode: 'cash', grandTotal: 12000, total: 12000, prices: { good: 11000, better: 12000, best: 14000 }, tier: 'better',
  rows: [{ desc: 'Roof', qty: '1', retailTotal: 12000, total: 12000 }] };
const TIERS = { good: { price: 11000 }, better: { price: 12000 }, best: { price: 14000 } };
const clone = (o) => JSON.parse(JSON.stringify(o));

const REAL = ['./cancel-window', './customer-estimate-rows', './deal-accepted-tier', './signed-price', './doc-evidence', './ky-insurance-law', './deal-install-date',
  './await-briefly', './deal-packet-logic', './deal-view-logic', './deposit-rule', './estimate-send-logic', './esign-logic', './portal-after-signing', './thursday-video-gate'];
function world(dealOwner, over) {
  const o = over || {};
  const store = Object.assign({
    'leads/LEAD1': clone(LEAD),
    'estimates/EST1': Object.assign(clone(EST), o.est || {}),
    'deal_rooms/DEAL0001': Object.assign({ userId: dealOwner, companyId: CO, leadId: 'LEAD1', estimateId: 'EST1', status: 'draft', tiers: clone(TIERS) }, o.deal || {}),
  }, o.extra || {});
  const db = kit.makeDb(store);
  const st = kit.makeStorage({ ['deal_rooms/' + dealOwner + '/DEAL0001.html']: '<html>deal room</html>' });
  const L = kit.loadHandler('deal-acceptance.js', db, st, {
    './shared': { callableRateLimit: async () => {}, assertNotViewer: SHARED.assertNotViewer },
    './push-functions': {},
  }, REAL);
  return { db, fn: L.fns.createDealAcceptToken };
}
const mint = (w, who) => call(w.fn, { auth: { uid: who.uid, token: Object.assign({}, who.token) }, data: { dealId: 'DEAL0001' }, rawRequest: { headers: {} } });
const tokens = (w) => w.db._all('deal_accept_tokens');
const refused = (r, code, re) => !!(r.error && r.error.code === code && (!re || re.test(r.error.message)));

(async function main() {
  console.log('\ndeal-link-team-estimate-2026-12-10 — a deal link for a teammate\'s estimate\n');

  console.log('A. a manager or the company owner makes a deal for a rep\'s estimate (the deal is their own)');
  for (const name of ['eve', 'carol']) {
    const w = world(name);
    const r = await mint(w, WHO[name]);
    ok(name + ' (' + WHO[name].token.role + '): the link is refused with failed-precondition, and the message names a way that works',
      refused(r, 'failed-precondition', /belongs to a teammate/) && /Send for Signature/.test(r.error.message), r.error ? r.error.code + ' ' + r.error.message : 'was minted');
    ok('  ... no accept token was minted and the deal was not touched', tokens(w).length === 0 && w.db._get('deal_rooms/DEAL0001').status === 'draft' && !('acceptUrl' in w.db._get('deal_rooms/DEAL0001')));
  }

  console.log('\nB. everything else stays as it was');
  {
    const w = world('alice');
    const r = await mint(w, WHO.alice);
    const t = tokens(w)[0] || {};
    ok('the rep mints a link for their own deal on their own estimate (control: the guard is not on the normal path)', !r.error && !!(r.value && r.value.token), r.error && r.error.message);
    ok('  ... the token carries the estimate, its price version and the tier prices', t.estimateId === 'EST1' && typeof t.estimateFingerprint === 'string' && t.estimateFingerprint.length > 0 && t.tierPrices && t.tierPrices.better === 12000, JSON.stringify(t));
  }
  {
    const w = world('eve', { est: { userId: 'eve' } });
    const r = await mint(w, WHO.eve);
    const t = tokens(w)[0] || {};
    ok('a manager mints a link for a deal on the MANAGER\'S OWN estimate: bound, as for a rep', !r.error && t.estimateId === 'EST1' && !!t.estimateFingerprint, r.error && r.error.message);
  }
  {
    const w = world('eve', { est: { userId: 'ray', companyId: 'co-b' } });
    const r = await mint(w, WHO.eve);
    ok('another company\'s estimate on a deal: not bound and not refused (unchanged: the pointer is client-written, so it is dropped)', !r.error && (tokens(w)[0] || {}).estimateId === null, r.error && r.error.message);
  }
  {
    const w = world('eve', { est: { deleted: true } });
    const r = await mint(w, WHO.eve);
    ok('a deleted estimate on a deal: not bound and not refused (unchanged)', !r.error && (tokens(w)[0] || {}).estimateId === null, r.error && r.error.message);
  }
  {
    const w = world('eve', { deal: { estimateId: null } });
    const r = await mint(w, WHO.eve);
    ok('a deal with no estimate: minted, nothing bound (unchanged)', !r.error && (tokens(w)[0] || {}).estimateId === null, r.error && r.error.message);
  }
  {
    const w = world('eve', { est: { companyId: undefined } });
    delete w.db._store.get('estimates/EST1').companyId;
    const r = await mint(w, WHO.eve);
    ok('a legacy teammate estimate with no companyId: not bound and not refused (unchanged: only a same-company teammate is refused)', !r.error && (tokens(w)[0] || {}).estimateId === null, r.error && r.error.message);
  }
  {
    const w = world('alice');
    const r = await mint(w, WHO.eve);
    ok('a manager naming the REP\'S deal room is still "Not your deal" (unchanged; a manager\'s client never holds it)', refused(r, 'permission-denied', /Not your deal/) && tokens(w).length === 0, r.error ? r.error.code + ' ' + r.error.message : 'was minted');
    const wv = world('vic', { est: { userId: 'vic' } });
    const rv = await mint(wv, WHO.vic);
    ok('a viewer is still refused (read-only, unchanged)', refused(rv, 'permission-denied', /view-only/) && tokens(wv).length === 0, rv.error ? rv.error.code + ' ' + rv.error.message : 'was minted');
    const wa = world('alice');
    const ra = await mint(wa, WHO.root);
    ok('the platform admin minting the rep\'s deal on the rep\'s estimate is unchanged: bound to the estimate', !ra.error && (tokens(wa)[0] || {}).estimateId === 'EST1', ra.error && ra.error.message);
    // The guard does not look at who is calling: a deal whose estimate is a same-company teammate's cannot be bound for anyone.
    const wt = world('alice', { est: { userId: 'rick' } });
    const rt = await mint(wt, WHO.root);
    ok('the platform admin is refused the same way when the deal\'s estimate is a teammate\'s (the link could not be bound for anyone)', refused(rt, 'failed-precondition', /belongs to a teammate/) && tokens(wt).length === 0, rt.error ? rt.error.code + ' ' + rt.error.message : 'was minted');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
