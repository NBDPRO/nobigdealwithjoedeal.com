/**
 * tests/deal-choices-2026-12-25.test.js — add-ons and a shingle color the
 * homeowner picks on the deal page.
 *
 *   A. the price: one add-on or several, priced and taxed exactly like the
 *      builder's own upgrade rows; the pick-one rule; who is refused and why.
 *   B. the link: offers and totals are frozen when it is made; a link with
 *      nothing to pick is made, served and accepted as before.
 *   C. accepting: the estimate, the job value, the deposit, the signed price
 *      and the invoice all come to the total the page showed; anything else is
 *      refused and nothing is recorded.
 *   D. another package: the add-ons wait with it and go on with "Use it".
 *   E. the color goes on the job, and never over one the rep already has.
 *   F. the page: nothing ticked to start, the total follows the ticks.
 *   G. the rep's sheet.
 *
 * Made-up round prices throughout. Real functions/ modules and page scripts over
 * tests/lib/doc-evidence-kit.js. Zero deps, zero network.
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const kit = require('./lib/doc-evidence-kit');
const DC = require(path.join(FN, 'deal-choices.js'));
const DAT = require(path.join(FN, 'deal-accepted-tier.js'));
const SP = require(path.join(FN, 'signed-price.js'));
const IFE = require(path.join(FN, 'invoice-from-estimate.js'));
const CER = require(path.join(FN, 'customer-estimate-rows.js'));
const REP = require(path.join(ROOT, 'docs/pro/js/deal-choices.js'));
const COLORS = require(path.join(ROOT, 'docs/pro/js/shingle-colors.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700) : '')); }
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const LEAD_LINE = 'By signing below, you authorize No Big Deal to proceed with the selected roof package.';
const c = (n) => Math.round(Number(n) * 100);

const row = (code, desc, total) => ({ code, desc, qty: '30.00SQ', rate: '$0.00', total, retailTotal: total, quantity: 30, unit: 'SQ' });
const BEST = { rows: [row('RFG SHG', 'Shingles', 10020), row('LAB', 'Labor', 4000)], subtotal: 14020, tax: 981.40, taxRate: 0.07, grandTotal: 15000, minJobApplied: false, overhead: 0, profit: 0, materialMarkupPct: 0.25 };
function estimate(more, noBuilds) {
  const e = Object.assign({
    userId: 'U1', companyId: 'U1', leadId: 'L1', builder: 'v2', priceMode: 'line-item', prices: null, tier: 'better', selectedTier: 'better', mode: 'cash',
    addr: '9 Elm St, Milford, OH 45150', rows: [row('RFG SHG', 'Shingles', 7215), row('LAB', 'Labor', 4000)], subtotal: 11215, tax: 785.05, taxRate: 0.07, grandTotal: 12000,
    minJobApplied: false, overhead: 0, profit: 0, materialMarkupPct: 0.25, deposit: 6000,
  }, clone(more || {}));
  if (!noBuilds) e.tierRows = { v: 1, basis: { tier: 'better', totalCents: c(e.grandTotal), rowsKey: DAT.rowsKey(e.rows) }, tiers: { best: clone(BEST) } };
  return e;
}
const LEAD = { userId: 'U1', companyId: 'U1', firstName: 'Dana', address: '9 Elm St, Milford, OH 45150', state: 'OH', primaryEstimateId: 'E1', jobValue: 12000 };
const SKY = { id: 'own_sky', name: 'New skylight', detail: 'Replaces the one over the stairs.', cents: 90000 };
const FAN = { id: 'own_fan', name: 'Bath fan vent', cents: 25050 };
const GUARD_A = { id: 'guard_a', code: 'UPG GG-A', name: 'Mesh gutter guard', cents: 140000, qty: 140, unit: 'LF', unitCents: 1000, group: 'leaf' };
const GUARD_B = { id: 'guard_b', code: 'UPG GG-B', name: 'Solid gutter guard', cents: 210000, qty: 140, unit: 'LF', unitCents: 1500, group: 'leaf' };
const CHOICES = { v: 1, addOns: [SKY, FAN, GUARD_A, GUARD_B], colors: { better: ['Charcoal', 'Slate'], best: ['Pewter Gray'] }, colorLine: { better: 'GAF Timberline HDZ' } };
const ctx = (o) => Object.assign({ est: estimate(), lead: LEAD, leadId: 'L1', estimateId: 'E1', ownerUid: 'U1', deal: {}, tierPrices: { better: 12000, best: 15000 }, choices: CHOICES }, o || {});

// ── the handlers ───────────────────────────────────────────────────────────
const PAGE = 'deal_rooms/U1/deal0001.html';
const PAGE_HTML = '<html><head></head><body><div class="tier-cards"></div><div class="footer">x</div></body></html>';
const SIG = 'data:image/png;base64,' + 'A'.repeat(400);
const REAL = ['./job-spine-logic', './deal-packet-logic', './lead-artifact-paths', './await-briefly', './portal-after-signing', './signed-work', './two-option-gate', './signed-price', './deal-choices',
  './customer-estimate-rows', './doc-send-checks', './deal-view-logic', './estimate-send-logic', './esign-logic', './deal-date-request', './cancel-window', './deposit-rule',
  './ky-insurance-law', './doc-evidence', './cancel-notice-pdf', './doc-link-logic', './deal-accepted-tier'];
function world(est, more) {
  return Object.assign({
    'leads/L1': clone(LEAD), 'estimates/E1': est || estimate(),
    'deal_rooms/deal0001': { userId: 'U1', companyId: 'U1', leadId: 'L1', estimateId: 'E1', status: 'sent', customerName: 'Dana Test', address: LEAD.address, tiers: { better: { price: 12000 }, best: { price: 15000 } }, choices: clone(CHOICES) },
    'companyProfile/U1': { brand: { legalName: 'Acme Roofing LLC' }, businessRules: { deposit: { noDepositUnderCents: 0, depositPct: 40, roundToCents: 100 } } },
  }, more || {});
}
function setup(w) {
  const db = kit.makeDb(w);
  const st = kit.makeStorage({ [PAGE]: PAGE_HTML });
  const spine = [];
  const { fns, logs } = kit.loadHandler('deal-acceptance.js', db, st, {
    './thursday-video-gate': { isNbdTenant: () => false, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' },
    './attic-gate': {},   // asked only with its flag on, which no company here has
    './customer-action-push': { pushCustomerAction: async () => {} },
    // The real spine stamps the signed price from the estimate as it stands then.
    './job-spine': { spineAfterDealAccept: async (d, info) => {
      const plan = SP.planSignedStamp({ leadId: 'L1', lead: db._get('leads/L1'), est: db._get('estimates/E1'), estimateId: 'E1', event: 'deal_accepted', sourceId: 'deal_' + info.dealId, nowMs: 1 });
      spine.push(plan); return {};
    } },
  }, REAL);
  const res = () => ({ code: 0, body: null, status(n) { this.code = n; return this; }, set() { return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } });
  return {
    db, st, spine, logs,
    mint: () => fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { dealId: 'deal0001' } }),
    open: async (token) => { const r = res(); await fns.getDealRoom({ method: 'GET', path: '/deal/' + token, get: () => 'Mozilla/5.0 Safari' }, r); return String(r.body); },
    accept: async (token, body) => { const r = res(); await fns.submitDealAcceptance({ method: 'POST', body: Object.assign({ token, tier: 'better', signature: SIG, consent: true }, body), get: () => 'Mozilla/5.0 Safari' }, r); return r; },
  };
}
const island = (html) => JSON.parse(/id="nbd-deal-choices">([^<]*)</.exec(html)[1]);
const bitsOf = (page, ids) => page.addOns.reduce((n, a, i) => (ids.includes(a.id) ? n | (1 << i) : n), 0);

(async () => {
  console.log('\nA. the price');
  {
    // The builder's own upgrade math, on the same estimate and the same upgrades.
    const w = { NBD_UPGRADE_LIBRARY: null };
    vm.runInNewContext(read('docs/pro/js/upgrade-library.js') + '\n' + read('docs/pro/js/upgrade-pricing.js'), w);
    const U = (w.window || w).NBDUpgrades || w.NBDUpgrades;
    const est = estimate();
    let same = 0, n = 0;
    for (const picks of [[SKY], [FAN], [SKY, FAN], [SKY, FAN, GUARD_A], [GUARD_B, FAN]]) {
      for (const rate of [0.07, 0.065, 0.0725, 0]) {
        const e = Object.assign(estimate(), { taxRate: rate, tax: Math.round(11215 * rate * 100) / 100 });
        const cents = picks.reduce((s, a) => s + a.cents, 0);
        const t = U.totalsWithUpgrades({ subtotal: e.subtotal, tax: e.tax, grandTotal: e.grandTotal }, { upgradeCents: cents, taxCents: U.taxCentsAt(cents, rate), errors: [] });
        const f = DC.fold(e, DC.cleanChoices({ addOns: picks }).addOns, { lead: LEAD });
        n++;
        if (f.totalCents === t.grandTotalCents && c(f.fields.tax) === t.taxCents && c(f.fields.subtotal) === t.subtotalCents) same++;
      }
    }
    ok('every total, tax and subtotal is what the builder\'s own upgrades give', same === n && n === 20, { same, n });

    // A second round of upgrades is taxed together, so reopening gives the same total.
    const first = DC.fold(est, DC.cleanChoices({ addOns: [FAN] }).addOns, {});
    const both = DC.fold(est, DC.cleanChoices({ addOns: [FAN, SKY] }).addOns, {});
    const later = DC.fold(Object.assign({}, est, first.fields), DC.cleanChoices({ addOns: [SKY] }).addOns, {});
    ok('an estimate that already has an upgrade comes to the same total as both together', later.totalCents === both.totalCents && later.fields.upgradeCents === both.fields.upgradeCents, [later.totalCents, both.totalCents]);
    ok('the estimate passed in is not changed', est.rows.length === 2 && est.grandTotal === 12000);
    const r = both.fields.rows[3];
    ok('an add-on is an upgrade row the builder already knows', r.upgrade === true && /^UPG /.test(r.code) && r.retailTotal === 900 && r.materialTotal === null && r.upgradeCents === 90000, r);

    const v = DC.forLink(ctx()).choicesV1;
    const bits = Object.keys(v.tiers.better.combos).map(Number);
    ok('every combination is priced except two of a pick-one kind', bits.length === 11 && !bits.some((b) => (b & 12) === 12), bits);
    ok('a second package is priced on its own rows', v.tiers.best.combos[1].total - v.tiers.better.combos[1].total === 300000, v.tiers.best.combos[1]);

    const blocked = (o) => DC.forLink(ctx(o)).report.blocked;
    ok('refused: an insurance job, by the estimate, the customer or the deal', blocked({ est: estimate({ mode: 'insurance' }) }) === 'insurance'
      && blocked({ lead: Object.assign({}, LEAD, { claimNumber: '77' }) }) === 'insurance' && blocked({ deal: { insuranceClaim: true } }) === 'insurance');
    // A per-square package takes add-ons since 2026-12-29 (tests/package-add-ons-2026-12-29.test.js); a classic one (prices, no priceMode) still does not.
    ok('a per-square package takes them', blocked({ est: estimate({ priceMode: 'per-sq', prices: { better: 12000, best: 15000 } }, true) }) === null);
    ok('refused: a classic per-square price, no estimate, someone else\'s customer, tax with no rate', blocked({ est: estimate({ priceMode: null, prices: { better: 12000 } }, true) }) === 'per_sq' && blocked({ est: null }) === 'no_estimate'
      && blocked({ lead: Object.assign({}, LEAD, { userId: 'U2' }) }) === 'not_on_customer' && blocked({ est: estimate({ taxRate: null }) }) === 'no_tax_rate');
    ok('refused: a job held at the minimum price, where the add-on would vanish into it', blocked({ est: estimate({ minJobApplied: true }, true), tierPrices: { better: 12000 } }) === 'job_minimum');
    const onlyColors = DC.forLink(ctx({ est: estimate({ mode: 'insurance' }) }));
    ok('…and its colors still go on the page', onlyColors.choicesV1.addOns.length === 0 && onlyColors.choicesV1.tiers.better.colors.length === 2 && !onlyColors.choicesV1.tiers.better.combos);
    const has = estimate({ rows: [row('RFG SHG', 'Shingles', 7215), row('LAB', 'Labor', 4000), Object.assign(row('UPG X', 'Upgrade', 0), { upgrade: true, upgradeId: 'x', upgradeGroup: 'leaf', upgradeCents: 0 })] }, true);
    ok('an upgrade the estimate already has, and others of its kind, are not offered again', DC.offersFor(has, DC.cleanChoices(CHOICES).addOns).map((a) => a.id).join() === 'own_sky,own_fan');
    ok('a price of zero, below zero, with a fraction of a cent or far too big is dropped', DC.cleanChoices({ addOns: [0, -5, 10.5, 9e9, '100', null].map((cents, i) => ({ id: 'a' + i, name: 'X', cents })) }).addOns.length === 0);
    ok('four add-ons at most, and a quantity that does not multiply out never changes the price', DC.cleanChoices({ addOns: [1, 2, 3, 4, 5].map((i) => ({ id: 'a' + i, name: 'X', cents: 100, qty: 7, unitCents: 33 })) }).addOns.map((a) => a.cents + '/' + a.qty).join() === '100/1,100/1,100/1,100/1');
  }

  console.log('\nB. the link');
  {
    const s = setup(world());
    const out = await s.mint();
    const tok = s.db._get('deal_accept_tokens/' + out.token);
    ok('the link says what will show', out.choices.addOns === 4 && out.choices.colors === 3 && out.choices.blocked === null, out.choices);
    const html = await s.open(out.token);
    const page = island(html);
    ok('the page gets names, prices and totals, no codes and nothing ticked', page.addOns.length === 4 && page.tiers.better.combos[1].total === 12963 * 100 && !/UPG|"code"|ticked|checked/.test(JSON.stringify(page)), page.addOns[0]);
    ok('…before the page\'s own script runs', html.indexOf('nbd-deal-choices') < html.indexOf('</head>'));
    ok('a name can\'t close the data block early', !/<\/script><b>/.test(DC.pageBlock({ v: 1, addOns: [{ id: 'a', name: '</script><b>', cents: 1 }], tiers: {} }).slice(0, -9)));
    s.db._store.get('deal_rooms/deal0001').choices = null;
    ok('changing the offers later does not change a link already sent', island(await s.open(out.token)).addOns.length === 4 && !!tok.choicesV1);
  }
  {
    const w = world(); delete w['deal_rooms/deal0001'].choices;
    const s = setup(w);
    const out = await s.mint();
    const tok = s.db._get('deal_accept_tokens/' + out.token);
    const html = await s.open(out.token);
    ok('no offers: the link and the page carry nothing new', !('choicesV1' in tok) && !('choices' in out) && !/nbd-deal-choices/.test(html));
    const r = await s.accept(out.token, {});
    const room = s.db._get('deal_rooms/deal0001'), est = s.db._get('estimates/E1');
    ok('…and accepting is as before: the total, the rows and the record', r.code === 200 && room.acceptedPrice === 12000 && !('acceptedAddOns' in room) && !('acceptedColor' in room) && !('picks' in room.acceptedEvidence)
      && est.grandTotal === 12000 && est.rows.length === 2 && !('acceptedAddOns' in est) && !('jobColorChoice' in s.db._get('leads/L1')), room);
    ok('…and picks sent to that link are refused', (await setupAccept(w, { addOns: ['own_sky'], shownTotalCents: 1 })).code === 409);
  }
  async function setupAccept(w, body) { const s = setup(clone(w)); const out = await s.mint(); return s.accept(out.token, body); }

  console.log('\nC. accepting');
  {
    const s = setup(world());
    const out = await s.mint();
    const page = island(await s.open(out.token));
    const ids = ['own_sky', 'guard_a'];
    const shown = page.tiers.better.combos[bitsOf(page, ids)];
    const r = await s.accept(out.token, { addOns: ids, shownTotalCents: shown.total, color: 'Charcoal' });
    const room = s.db._get('deal_rooms/deal0001'), est = s.db._get('estimates/E1'), lead = s.db._get('leads/L1');
    ok('accepted at the total the page showed', r.code === 200 && c(room.acceptedPrice) === shown.total && shown.total === 1200000 + 230000 + 16100, [r.body, room.acceptedPrice, shown]);
    ok('the estimate has the two lines, and its total is that total', est.rows.length === 4 && c(est.grandTotal) === shown.total && c(est.subtotal) === 1121500 + 230000 && c(est.tax) === 78505 + 16100, [est.subtotal, est.tax, est.grandTotal]);
    ok('the old packages stored beside it are let go, so none is offered at an old price', est.tierRows === null);
    ok('the job value follows', c(lead.jobValue) === shown.total);
    ok('the deposit is the one the page showed', shown.due === require(path.join(FN, 'deposit-rule.js')).fmtCents(c(est.deposit)) && est.depositPlan && c(est.deposit) === Math.round(shown.total * 0.4 / 100) * 100, [shown, est.deposit]);
    ok('the signed price is locked at that total', s.spine[0].action === 'stamp' && s.spine[0].signedPrice.totalCents === shown.total, s.spine[0]);
    const inv = IFE.invoiceTotalsFromEstimate(est, { estimateValue: CER.estimateValue });
    ok('an invoice made from it asks for that total', c(inv.total) === shown.total, inv.total);
    ok('the color is on the job, where the crew sheet and the order read it', lead.jobColorChoice === 'Charcoal' && room.acceptedColor === 'Charcoal');
    const ev = room.acceptedEvidence.picks;
    ok('the record keeps what was picked, in the page\'s words and price', ev.addOns.map((a) => a.name + a.cents).join() === 'New skylight90000,Mesh gutter guard140000' && ev.color === 'Charcoal' && ev.packagePrice === 12000 && c(ev.total) === shown.total, ev);
    const filed = s.st.files.get(PAGE).toString();
    ok('so does the signed page on file, once', /Picked when this was signed/.test(filed) && /New skylight/.test(filed) && /Charcoal \(GAF Timberline HDZ\)/.test(filed) && DC.recordBlock(filed, { color: 'x' }) === filed);
    const bell = s.db._all('notifications')[0].message;
    ok('the alert names them', /Add-ons: New skylight \(\$900\.00\), Mesh gutter guard \(\$1,400\.00\)\. Color: Charcoal\./.test(bell), bell);

    const again = await s.accept(out.token, { addOns: ids.slice().reverse(), shownTotalCents: shown.total, color: 'Charcoal' });
    const other = await s.accept(out.token, { addOns: ['own_sky'], shownTotalCents: shown.total, color: 'Charcoal' });
    ok('the same picks sent twice are recorded once; different picks are told it is done', again.code === 200 && again.body.repeat === true && other.code === 409 && s.db._get('estimates/E1').rows.length === 4, [again.body, other.body]);
  }
  {
    const refused = async (name, body, before, code) => {
      const s = setup(world());
      const out = await s.mint();
      const page = island(await s.open(out.token));
      if (before) before(s.db);
      const snap = JSON.stringify([s.db._get('estimates/E1'), s.db._get('leads/L1')]);
      const b = typeof body === 'function' ? body(page) : body;
      const r = await s.accept(out.token, b);
      ok(name, r.code === (code || 409) && s.db._get('deal_rooms/deal0001').status !== 'accepted' && JSON.stringify([s.db._get('estimates/E1'), s.db._get('leads/L1')]) === snap
        && s.db._get('deal_accept_tokens/' + out.token).status === 'pending' && s.db._all('notifications').length === 0, [r.code, r.body]);
      return r;
    };
    const good = (page) => ({ addOns: ['own_sky'], shownTotalCents: page.tiers.better.combos[bitsOf(page, ['own_sky'])].total });
    await refused('a total one cent off is refused, and nothing is recorded', (p) => Object.assign(good(p), { shownTotalCents: good(p).shownTotalCents - 1 }));
    await refused('no total at all is refused', { addOns: ['own_sky'] });
    await refused('two of a pick-one kind are refused', { addOns: ['guard_a', 'guard_b'], shownTotalCents: 1 });
    await refused('an add-on that was not offered is refused', { addOns: ['nope'], shownTotalCents: 1 });
    await refused('one sent twice is refused', { addOns: ['own_sky', 'own_sky'], shownTotalCents: 1 });
    const moved = await refused('the rep changed the estimate: refused, even though the total matches the page', good, (db) => { db._store.get('estimates/E1').rows[0].desc = 'Shingles, upgraded'; });
    ok('…and the page is told why', moved.body.code === 'choices_changed' && /changed this estimate/.test(moved.body.error), moved.body);
    await refused('the job became an insurance job: refused', good, (db) => { db._store.get('leads/L1').claimNumber = 'X1'; }, 410);   // the page was made for a cash job (signed-work.js)
    await refused('the deal was pointed at another estimate: refused', good, (db) => { db._store.set('estimates/E2', estimate()); db._store.get('deal_rooms/deal0001').estimateId = 'E2'; });
    await refused('a color another package has is refused', { color: 'Pewter Gray' }, null, 400);
    for (const bad of [{ addOns: 'own_sky' }, { addOns: [1] }, { addOns: ['a/b'] }, { color: 5 }, { color: 'x'.repeat(61) }]) await refused('junk is refused: ' + JSON.stringify(bad).slice(0, 30), bad, null, 400);
  }

  console.log('\nD. another package');
  {
    const s = setup(world());
    const out = await s.mint();
    const page = island(await s.open(out.token));
    const shown = page.tiers.best.combos[bitsOf(page, ['own_fan'])];
    const r = await s.accept(out.token, { tier: 'best', addOns: ['own_fan'], shownTotalCents: shown.total, color: 'Pewter Gray' });
    const est = s.db._get('estimates/E1');
    ok('it waits beside the rep\'s package, rows untouched and the price not locked', r.code === 200 && est.selectedTier === 'better' && est.rows.length === 2 && c(est.acceptedPrice) === shown.total && est.acceptedAddOns.length === 1
      && s.spine[0].reason === 'acceptance_not_applied', [est.acceptedPrice, s.spine[0]]);
    const use = DAT.planUseAcceptedTier({ lead: s.db._get('leads/L1'), estimate: est, estimateId: 'E1', now: 1 });
    ok('"Use it" rebuilds that package with the add-on, at the price they signed for', use.reason === 'applied' && c(use.estimate.grandTotal) === shown.total && use.estimate.rows.length === 3 && c(use.lead.jobValue) === shown.total
      && use.estimate.depositPlan.totalCents === shown.total, [use.reason, use.estimate && use.estimate.grandTotal]);
    const plain = Object.assign(estimate(), { acceptedTier: 'best', acceptedPrice: 15000 });
    ok('without add-ons "Use it" is as before', DAT.planUseAcceptedTier({ lead: LEAD, estimate: plain, estimateId: 'E1', now: 1 }).estimate.grandTotal === 15000);
    est.acceptedPrice += 1;
    ok('a price that no longer adds up is refused', DAT.planUseAcceptedTier({ lead: LEAD, estimate: est, estimateId: 'E1', now: 1 }).reason === 'price-moved');
  }

  console.log('\nE. the color');
  {
    const w = world(); w['leads/L1'].jobColorChoice = 'Hickory';
    const s = setup(w);
    const out = await s.mint();
    const r = await s.accept(out.token, { color: 'Slate' });
    const bell = s.db._all('notifications')[0].message;
    ok('a color the rep already has stays, and the alert says so', r.code === 200 && s.db._get('leads/L1').jobColorChoice === 'Hickory' && s.db._get('deal_rooms/deal0001').acceptedColor === 'Slate' && /You already have Hickory on file/.test(bell), bell);
    ok('…a color alone changes no price', s.db._get('deal_rooms/deal0001').acceptedPrice === 12000 && s.db._get('estimates/E1').rows.length === 2);
    ok('the same color in other letters is no clash', DC.colorForLead({ jobColorChoice: 'slate' }, 'Slate').kept === null);
  }

  console.log('\nF. the page');
  {
    const choices = DC.forLink(ctx()).choicesV1;
    const data = JSON.parse(/>([\s\S]*)<\/script>/.exec(DC.pageBlock(choices))[1]);
    const p = page([{ status: 409, json: { error: 'Your rep changed this estimate.', code: 'choices_changed' } }, { status: 200, json: { ok: true } }], data);
    ok('nothing shows as a price before a package is picked', /Choose a package first/.test(p.all()) && !p.byId('addon-own_sky'));
    p.pick('better');
    ok('nothing is ticked, and the color starts on Decide later', ['own_sky', 'own_fan', 'guard_a', 'guard_b'].every((id) => p.byId('addon-' + id).checked === false) && p.byId('dealColor').value === '' && /No add-ons ticked/.test(p.text('dealAddOnTotal')));
    p.tick('own_sky', true); p.tick('guard_a', true);
    const want = data.tiers.better.combos[bitsOf(data, ['own_sky', 'guard_a'])];
    const words = p.text('dealAddOnTotal');
    ok('the total and what is due follow the ticks', words.includes('$' + (want.total / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })) && words.includes(want.due) && /and their sales tax/.test(words), words);
    // Lincoln, 2026-12-26: the sentence signed under has to name what the total includes.
    ok('the line above the signature names the add-ons while any are ticked', p.text('lead') === LEAD_LINE.replace(/\.$/, ' and the add-ons you ticked.'), p.text('lead'));
    p.tick('guard_b', true);
    ok('a second gutter guard unticks the first', p.byId('addon-guard_a').checked === false && p.byId('addon-guard_b').checked === true);
    p.tick('guard_b', false);
    const color = p.byId('dealColor'); color.value = 'Slate'; color.on.change();
    p.ready(); await p.submit();
    const one = JSON.parse(p.sent[0]);
    ok('it sends the ids, the total it showed and the color', one.addOns.join() === 'own_sky' && one.shownTotalCents === data.tiers.better.combos[1].total && one.color === 'Slate', one);
    ok('told the estimate moved, it takes the add-ons off and says why', /changed this estimate/.test(p.text('dealMsg')) && !p.byId('addon-own_sky', true), p.text('dealMsg'));
    await p.submit();
    const two = JSON.parse(p.sent[1]);
    ok('…and the next try is the package alone, the color kept', two.addOns.length === 0 && two.shownTotalCents === null && two.color === 'Slate', two);
    const bare = page([], null);
    bare.pick('better');
    ok('a page with no add-ons keeps the line above the signature as it was', bare.text('lead') === LEAD_LINE, bare.text('lead'));
    ok('a page with nothing to pick shows no new section', !bare.byId('dealChoices'));
    const mixed = page([], { addOns: data.addOns, tiers: { better: data.tiers.better, best: { colors: ['Pewter Gray'] } } });
    mixed.pick('better'); mixed.tick('own_sky', true); mixed.pick('best');
    ok('…and the line above the signature goes back', mixed.text('lead') === LEAD_LINE, mixed.text('lead'));
    const zero = clone(data); Object.values(zero.tiers.better.combos).forEach((x) => { if (x) { x.label = 'Due at signing'; x.due = 'No deposit'; } });
    const free = page([], zero);
    free.pick('better');
    ok('nothing ticked: the line is unchanged', free.text('lead') === LEAD_LINE);
    free.tick('own_sky', true);
    ok('a job with no deposit says $0.00 is due at signing', /Due at signing: \$0\.00\./.test(free.text('dealAddOnTotal')) && !/No deposit/.test(free.text('dealAddOnTotal')), free.text('dealAddOnTotal'));
    free.tick('own_sky', false);
    ok('unticking the last one puts the line back', free.text('lead') === LEAD_LINE);
    mixed.ready('best'); await mixed.submit();
    ok('a package that can\'t take add-ons sends none, even if some were ticked', JSON.parse(mixed.sent[0]).addOns.length === 0 && /Ask your rep about add-ons/.test(mixed.all()));
  }

  ok('close-board.js still writes that line, with the class deal-room.js looks for', /<p class="sign-lead">By signing below, you authorize \$\{BRAND\.nameEsc\} to proceed with the selected roof package\.<\/p>/.test(read('docs/pro/js/close-board.js')));

  console.log('\nG. the rep\'s sheet');
  {
    const r = REP.build({ addOns: [], custom: [{ id: 'own_1', name: 'New skylight', detail: '', price: '$1,250.50' }, { id: 'own_2', name: '', price: '' }], colors: { better: { line: 'GAF Timberline HDZ', names: ['Slate', 'slate', 'Charcoal'] }, best: { names: [] } } });
    ok('a typed add-on and ticked colors are saved in cents, blanks skipped', r.choices.addOns.length === 1 && r.choices.addOns[0].cents === 125050 && r.choices.colors.better.join() === 'Slate,Charcoal' && !r.choices.colors.best, r);
    ok('…and the server keeps them as they are', DC.cleanChoices(r.choices).addOns[0].cents === 125050 && DC.cleanChoices(r.choices).colorLine.better === 'GAF Timberline HDZ');
    ok('a name without a price, or a price without a name, is asked about', !!REP.build({ custom: [{ id: 'a', name: 'X', price: '' }] }).error && !!REP.build({ custom: [{ id: 'a', name: '', price: '5' }] }).error && !!REP.build({ custom: [{ id: 'a', name: 'X', price: '0' }] }).error);
    ok('nothing picked saves nothing', REP.build({ custom: [], colors: {} }).choices === null);
    ok('a fifth add-on is refused on both sides alike', !!REP.build({ addOns: [SKY, FAN, GUARD_A, GUARD_B, SKY] }).error && REP.MAX_ADD_ONS === DC.MAX_ADD_ONS);
    ok('every reason the server can give has words for the rep', ['insurance', 'per_sq', 'no_estimate', 'not_on_customer', 'no_lines', 'no_package', 'no_tax_rate', 'job_minimum', 'already_on_estimate', 'error'].every((k) => REP.why(k).length > 10));
    const RS = { brandOf: () => 'tamko', codeFor: (slot, tier) => ({ good: 'RFG 240-TAMKO-HERITAGE', better: 'RFG 240-TAMKO-TITAN' })[tier] };
    ok('colors start on the package\'s own shingle; Economy names no line', REP.lineFor('good', estimate(), RS, COLORS) === 'RFG 240-TAMKO-HERITAGE' && REP.lineFor('economy', estimate(), RS, COLORS) === ''
      && REP.lineFor('better', { tier: 'better', rows: [{ code: 'RFG 240-GAF-HDZ' }] }, RS, COLORS) === 'RFG 240-GAF-HDZ');
    ok('no color list repeats a color', COLORS.codes.every((k) => { const n = COLORS.colors(k).map((x) => x.name.toLowerCase()); return n.length > 3 && new Set(n).size === n.length; }));
    ok('no client may write what the homeowner picked', /'acceptedAddOns', 'acceptedColor'/.test(read('firestore.rules')));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed\n');
  process.exit(failed ? 1 : 0);

  /** The page's own script over a small stand-in document. */
  function page(answers, choices) {
    const mk = (tag) => {
      const e = { tag, id: '', _t: '', style: { cssText: '' }, dataset: {}, attrs: {}, on: {}, cls: new Set(), children: [], disabled: false, checked: false, value: '', parentNode: null, nextSibling: null,
        get textContent() { return this._t + this.children.map((x) => x.textContent).join(' '); }, set textContent(v) { this._t = String(v); this.children.forEach((x) => { x.parentNode = null; }); this.children = []; },
        setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; }, addEventListener(k, fn) { this.on[k] = fn; },
        appendChild(x) { x.parentNode = this; this.children.push(x); if (this.tag === 'select' && x.selected) this.value = x.value; return x; }, insertBefore(x) { x.parentNode = this; this.children.push(x); return x; }, focus() {}, scrollIntoView() {} };
      e.classList = { add: (x) => e.cls.add(x), remove: (x) => e.cls.delete(x), contains: (x) => e.cls.has(x) };
      return e;
    };
    const body = mk('body');
    const find = (id, from) => { for (const x of (from || body).children) { if (x.id === id) return x; const y = find(id, x); if (y) return y; } return null; };
    const add = (id, tag, to) => { const e = mk(tag || 'div'); e.id = id; (to || body).appendChild(e); return e; };
    const group = add('cards'); add('financeOpts');
    const cards = ['better', 'best'].map((t) => { const e = add('tier-' + t, 'div', group); e.dataset.dealTier = t; return e; });
    const btn = add('submitBtn', 'button'); btn.textContent = 'ACCEPT';
    add('successOverlay');
    add('lead', 'p').textContent = LEAD_LINE;
    const canvas = add('sigCanvas', 'canvas');
    Object.assign(canvas, { offsetWidth: 300, offsetHeight: 120, toDataURL: () => 'data:image/png;base64,SIG', getBoundingClientRect: () => ({ left: 0, top: 0 }), getContext: () => ({ scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} }) });
    add('nbd-deal-data', 'script').textContent = JSON.stringify({ prices: { better: 12000, best: 15000 } });
    if (choices) add('nbd-deal-choices', 'script').textContent = JSON.stringify(choices);
    const on = {};
    const metas = { 'nbd-deal-token': 'TOKENTOKENTOKEN', 'nbd-deal-submit': '/api/deal-accept' };
    const doc = { activeElement: null, visibilityState: 'visible', createElement: mk, addEventListener: (k, fn) => { on[k] = fn; }, getElementById: (id) => find(id),
      querySelector: (s) => { if (s === '.tier-cards') return group; if (s === '.sign-lead') return find('lead'); const m = /meta\[name="([^"]+)"\]/.exec(s); return m && metas[m[1]] ? { content: metas[m[1]] } : null; },
      querySelectorAll: (s) => (s === '[data-deal-tier]' || s === '.tier' ? cards : []) };
    const sent = [];
    const w = { document: doc, navigator: {}, addEventListener() {}, setTimeout: (fn, ms) => (ms === 30000 ? 0 : setImmediate(fn)), clearTimeout() {},
      fetch: async (u, o) => { sent.push(o.body); const a = answers.shift() || { status: 200, json: { ok: true } }; return { ok: a.status < 400, status: a.status, json: async () => a.json || {} }; } };
    w.window = w;
    vm.createContext(w);
    vm.runInContext(read('docs/pro/deal-room.js'), w);
    const click = (sel, d) => on.click({ target: { closest: (s) => (s === sel ? { dataset: d } : null) } });
    return {
      sent, byId: (id) => find(id), text: (id) => (find(id) || {}).textContent || '', all: () => (find('dealChoices') || { textContent: '' }).textContent,
      pick: (t) => click('[data-deal-tier]', { dealTier: t }),
      tick: (id, v) => { const i = find('addon-' + id); i.checked = v; i.on.change(); },
      ready: () => { canvas.on.mousedown({ clientX: 1, clientY: 1 }); canvas.on.mousemove({ clientX: 9, clientY: 9 }); const box = find('dealConsent'); box.checked = true; box.on.change(); },
      submit: async () => { click('[data-deal-action]', { dealAction: 'submit' }); for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); },
    };
  }
})().catch((e) => { console.error(e); process.exit(1); });
