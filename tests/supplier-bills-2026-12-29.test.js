/**
 * tests/supplier-bills-2026-12-29.test.js: a supplier's bill beside its order, the company's own rebate list
 * and product nicknames (docs/pro/js/supplier-bills.js, supplier-rebates.js, product-nicknames.js, flag
 * supplierBillCheck, off).
 *
 * The rules of each, and the screens run with the real production.js and dark-features.js over a small fake
 * DOM (lib/job-panel-world.js). Every supplier, product, price and rebate is made up. The Firestore side (who
 * may read or write) is section 49 of firestore-rules.test.js.
 *
 * Run: node tests/supplier-bills-2026-12-29.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const { world } = require('./lib/job-panel-world');
const B = require('../docs/pro/js/supplier-bills.js');
const R = require('../docs/pro/js/supplier-rebates.js');
const N = require('../docs/pro/js/product-nicknames.js');
const { ok, section, done } = K.suite('Supplier bills, rebates, nicknames');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const I = (name, qty, unit, code) => ({ name, qty, unit, code: code || '', store: '' });
const ORDER = { id: 'o1', store: 'Sample Supply', status: 'ordered', items: [I('Sample HDX Shingles, Charcoal', 60, 'bundles', 'S1'), I('Starter Strip', 6, 'bundles', 'S2'), I('Pipe Boot 3 in', 4, 'EA', 'P3')] };
const PRICED = [{ name: 'Sample HDX Shingles, Charcoal', unit: 'bundles', qty: 60, cents: 240000 }, { name: 'Starter Strip', unit: 'bundles', qty: 6, cents: 30000 }, { name: 'Pipe Boot 3 in', unit: 'EA', qty: 4, cents: 4000 }];
const item = (desc, qty, unitCents) => ({ sku: '1', desc, qty, unitCents });
const exp = (x) => Object.assign({ id: 'x1', leadId: 'job1', category: 'materials', supplier: 'SAMPLE SUPPLY CO #12', amountCents: 274000, taxCents: 18000 }, x);
const run = (bills, x) => B.check(Object.assign({ store: 'Sample Supply', orders: [ORDER], bills: bills.map((b) => (b.lines ? b : B.billOf(b))), priced: PRICED, est: [], money: true }, x));
const RIGHT = [item('HDX SHINGLES CHARCOAL', 60, 4000), item('STARTER STRIP', 6, 5000), item('PIPE BOOT 3IN', 4, 1000)];

section('Whose bill, and which line');
ok('one supplier written two ways', B.sameSupplier('ABC Supply', 'ABC SUPPLY CO #123') && B.sameSupplier('QXO (Beacon)', 'Beacon Roofing Supply') && B.sameSupplier("Lowe's", 'LOWES #22'));
ok('two suppliers are two, and shared words like "supply" do not join them', !B.sameSupplier('ABC Supply', 'Gulf Supply') && !B.sameSupplier('', 'ABC') && B.sameSupplier('The Supply Co', 'the supply co'));
ok('a bill\'s short name finds its line', B.pickLine('HDX SHINGLES CHARCOAL', ORDER.items).name === 'Sample HDX Shingles, Charcoal' && B.pickLine('STARTER STRIP 105FT', ORDER.items).name === 'Starter Strip');
ok('another size is another product', B.pickLine('PIPE BOOT 4IN', ORDER.items) === null && B.pickLine('PIPE BOOT 3IN', ORDER.items).name === 'Pipe Boot 3 in');
ok('a tie, or one common word, is no answer', B.pickLine('Vent', [{ name: 'Vent white' }, { name: 'Vent black' }]) === null && B.pickLine('Strip light', ORDER.items) === null);
ok('a count in front is read, a size is not', B.leadCount('40 BDL Ridge cap') === 40 && B.leadCount('3 in pipe boot') === 0);

section('A bill that matches, and one that does not');
{
  const c = run([exp({ items: RIGHT })]);
  ok('the same count and price: nothing to say', c.mode === 'lines' && !c.flags.length && c.goodsCents === 274000 && c.orderCents === 274000, JSON.stringify(c.flags));
  const q = run([exp({ amountCents: 298000, items: [item('HDX SHINGLES CHARCOAL', 66, 4000)].concat(RIGHT.slice(1)) })]);
  ok('more than was ordered, with the dollars', q.flags[0].text === 'Sample HDX Shingles, Charcoal: billed for 66 bundles, ordered 60. That is 6 more, about $240.00.' && q.flags[0].cents === 24000, JSON.stringify(q.flags));
  ok('and the whole bill, more than 2% over', /^In all: billed \$2,980\.00 before tax and delivery\. The order comes to \$2,740\.00\. That is \$240\.00 more\.$/.test(q.flags[1].text));
  const p = run([exp({ amountCents: 304000, items: [item('HDX SHINGLES CHARCOAL', 60, 4500)].concat(RIGHT.slice(1)) })]);
  ok('a higher price, with the difference', p.flags[0].text === 'Sample HDX Shingles, Charcoal: billed $2,700.00 for 60 bundles. At the price on the order it is $2,400.00. That is $300.00 more.', p.flags[0].text);
  ok('2% over is not said, a cent more is', !run([exp({ amountCents: 240000, items: [item('HDX SHINGLES CHARCOAL', 60, 4080)] })]).flags.length && run([exp({ amountCents: 1, items: [item('HDX SHINGLES CHARCOAL', 60, 4081)] })]).flags.length === 1);
  const n = run([exp({ items: RIGHT.concat(item('RIDGE VENT 4FT', 3, 1500)) })]);
  ok('something never ordered', n.flags[0].text === 'Never ordered: 3 RIDGE VENT 4FT, $45.00.' && n.flags[0].cents === 4500);
  ok('half the order billed so far is not flagged', !run([exp({ amountCents: 120000, items: [item('HDX SHINGLES CHARCOAL', 30, 4000)] })]).flags.length);
  const two = run([exp({ amountCents: 160000, items: [item('HDX SHINGLES CHARCOAL', 40, 4000)] }), exp({ id: 'x2', amountCents: 120000, items: [item('HDX SHINGLES CHARCOAL', 30, 4000)] })]);
  ok('two bills are counted together', /billed for 70 bundles, ordered 60/.test(two.flags[0].text));
  const back = run([exp({ amountCents: 264000, items: [item('HDX SHINGLES CHARCOAL', 66, 4000)] }), exp({ id: 'x2', entryType: 'credit', amountCents: 24000, items: [item('HDX SHINGLES CHARCOAL', 6, 4000), item('RIDGE VENT', 1, 100)] })]);
  ok('a return counts against it, and what was returned is not "never ordered"', !back.flags.length && back.goodsCents === 240000, JSON.stringify(back.flags));
}

section('Tax and delivery are apart');
{
  const c = run([exp({ amountCents: 289000, taxCents: 18000, items: RIGHT.concat(item('ROOFTOP DELIVERY', 1, 15000)) })]);
  ok('a delivery line is a fee, never an overcharge', !c.flags.length && c.feeCents === 15000 && c.taxCents === 18000 && c.goodsCents === 274000, JSON.stringify(c));
  ok('the tax printed as a line is not a product', !run([exp({ items: RIGHT.concat(item('Sales Tax', 1, 18000)) })]).flags.length);
}

section('When the lines do not match');
{
  const c = run([exp({ amountCents: 300000, items: [] })]);
  ok('it compares the totals and says so', c.mode === 'totals' && /has no lines to read, so only the totals are compared/.test(c.notes[0]) && /That is \$260\.00 more/.test(c.flags[0].text));
  const u = run([exp({ amountCents: 270000, items: [item('Misc 1', 1, 270000)] })]);
  ok('lines that match nothing are not called "never ordered"', u.mode === 'totals' && !u.flags.length && /None of the lines on this bill could be matched/.test(u.notes[0]));
  ok('with no price on the order it asks for one', /Type what the supplier quoted/.test(run([exp({ items: [] })], { priced: [] }).notes[1]) && !run([exp({ items: [] })], { priced: [] }).flags.length);
  const typed = B.billOf(exp({ items: [] }), { lines: [{ name: 'Starter Strip', unit: 'bundles', qty: 8, cents: 40000, to: B.lineKey(ORDER.items[1]) }], feeCents: 5000 });
  ok('lines typed off the bill are used first', run([typed]).flags.some((f) => /Starter Strip: billed for 8 bundles, ordered 6\. That is 2 more, about \$100\.00\./.test(f.text)) && typed.feeCents === 5000);
  const paired = B.billOf(exp({ items: [item('HDXC-101', 60, 4000), item('DELIVERY PALLET', 1, 900)] }), { pairs: { 0: B.lineKey(ORDER.items[0]), 1: 'none' } });
  ok('a line someone matched by hand stays matched, and "not on the order" stays that', run([paired]).mode === 'lines' && run([paired]).flags[0].text === 'Never ordered: 1 DELIVERY PALLET, $9.00.');
  const inbox = B.billOf(exp({ items: undefined }), null, { lineItems: [{ description: '66 BDL HDX Shingles Charcoal', amountCents: 264000 }, { description: 'Delivery', amountCents: 5000 }] });
  ok('a receipt the inbox read works too', run([inbox]).flags.some((f) => /billed for 66 bundles, ordered 60/.test(f.text)) && inbox.feeCents === 5000);
}

section('Prices are the owner\'s');
{
  const c = run([exp({ amountCents: 400000, items: [item('HDX SHINGLES CHARCOAL', 66, 6000), item('RIDGE VENT', 3, 1500)] })], { money: false });
  ok('without them there is no dollar amount anywhere in the answer', !/\$|cents/i.test(JSON.stringify(c)), JSON.stringify(c));
  ok('the counts are still checked', c.flags.map((f) => f.text).join(' ') === 'Sample HDX Shingles, Charcoal: billed for 66 bundles, ordered 60. That is 6 more. Never ordered: 3 RIDGE VENT.');
  const est = B.orderLines([ORDER], [PRICED[1]], [{ code: 'S1', name: 'Shingles', buyQty: 30, buyUnit: 'bundles', cost: 1000 }, { code: 'P3', name: 'Boot', buyQty: 4, buyUnit: 'BOX', cost: 9 }]);
  ok('a typed price first, then the estimate\'s cost, else none', same(est.map((l) => [l.cents, l.basis]), [[200000, 'estimate'], [30000, 'quote'], [null, '']]));
  ok('and it says when the estimate was used', run([exp({ items: RIGHT })], { priced: [], est: [{ code: 'S1', buyQty: 60, buyUnit: 'bundles', cost: 2400 }] }).notes.some((n) => /estimate's own material cost is used/.test(n)));
}

section('Which bills are on the job');
{
  const g = B.groups([ORDER, { store: 'Other Metal', status: 'cancelled', items: [I('x', 1)] }, Object.assign({}, ORDER, { id: 'o2', store: 'Sample Supply Co' })], [B.billOf(exp({})), B.billOf(exp({ supplier: 'Corner Hardware' }))]);
  ok('one group per supplier, and bills from elsewhere are set aside', g.groups.length === 1 && g.groups[0].orders.length === 2 && g.groups[0].bills.length === 1 && g.other.length === 1);
  ok('only this job\'s material bills', B.isBill(exp({}), 'job1', 'j1') && !B.isBill(exp({ jobId: 'j2' }), 'job1', 'j1') && !B.isBill(exp({ category: 'permits_fees' }), 'job1', 'j1') && !B.isBill(exp({ deleted: true }), 'job1', 'j1'));
  ok('the typed form: a line needs a number, and nothing negative', B.cleanTyped({ lines: [{ name: 'a', qty: '2', amount: '1,020.50', to: 'k' }, { name: 'b' }], fee: '75' }).lines[0].cents === 102050 && !B.cleanTyped({ lines: [{ name: 'b' }] }).ok && !B.cleanTyped({ lines: [{ name: 'a', qty: -1 }] }).ok);
}

section('Rebates');
{
  const T = '2027-03-10', reb = (x) => Object.assign({ name: 'Sample starter offer', ends: '2027-03-20' }, x);
  ok('dollars or a percent', R.clean({ name: 'a', worth: '$1,250.50' }).rebate.amountCents === 125050 && R.clean({ name: 'a', worth: '3.5%' }).rebate.percentBp === 350 && R.clean({ name: 'a' }).rebate.amountCents === null);
  ok('what is not a worth, a day, a link or a name is refused', !R.clean({ name: 'a', worth: 'lots' }).ok && !R.clean({ name: 'a', worth: '120%' }).ok && !R.clean({ name: 'a', ends: '2027-02-31' }).ok && !R.clean({ name: 'a', starts: '2027-03-02', ends: '2027-03-01' }).ok && !R.clean({ name: 'a', link: 'javascript:alert(1)' }).ok && !R.clean({}).ok);
  ok('due in 14 days, not in 15; the last day to claim counts first', R.stateOf(reb({ ends: '2027-03-24' }), T) === 'soon' && R.stateOf(reb({ ends: '2027-03-25' }), T) === 'open' && R.stateOf(reb({ claimBy: '2027-04-30' }), T) === 'open');
  ok('missed for 30 days, then quiet; claimed is done', R.stateOf(reb({ ends: '2027-03-01' }), T) === 'missed' && R.stateOf(reb({ ends: '2027-01-01' }), T) === 'over' && R.stateOf(reb({ claimedOn: T }), T) === 'claimed' && R.stateOf(reb({ ends: '' }), T) === 'open');
  ok('one line: the nearest one, and how many more', R.dueLine([reb({ name: 'Late one', ends: '2027-03-05' }), reb({ amountCents: 25000 }), reb({ name: 'Third', ends: '2027-03-22' })], T) === 'Rebate not claimed: Sample starter offer ($250), 10 days left, until Mar 20, 2027. And 2 more.' && R.dueLine([reb({ ends: T })], T) === 'Rebate not claimed: Sample starter offer, today is the last day.' && R.dueLine([reb({ claimedOn: T })], T) === '');
}

section('Nicknames');
{
  const a = N.add({}, 'c:S2', '  Starter '), CAT = ['S1', 'S2', 'S3'].map((code) => ({ code }));
  ok('a nickname is kept in small letters, once', a.ok && same(a.names, { 'c:S2': ['starter'] }) && same(N.add(a.names, 'c:S2', 'STARTER').names, a.names));
  ok('it needs two letters and a product', !N.add({}, 'c:S2', 'x').ok && !N.add({}, '', 'starter').ok && !N.add({}, 'S2', 'starter').ok);
  ok('part of it finds the product, one letter does not', same(N.targetsFor(a.names, 'Start'), ['c:S2']) && !N.targetsFor(a.names, 's').length && !N.targetsFor(a.names, 'ridge').length);
  ok('its line comes first, once', N.withHits([CAT[0], CAT[1]], CAT, ['c:S2']).map((i) => i.code).join() === 'S2,S1' && N.withHits([CAT[0]], CAT, ['c:gone']).length === 1);
  ok('taking the last one off takes the product off the list', same(N.drop(a.names, 'c:S2', 'starter'), {}));
}

section('Nothing ships in the code');
{
  const src = ['supplier-bills', 'supplier-rebates', 'product-nicknames'].map((f) => K.stripJsComments(K.read('docs/pro/js/' + f + '.js'))).join('\n');
  ok('no page has a tag for the files', !/supplier-bills|supplier-rebates|product-nicknames/.test(K.read('docs/pro/customer.html') + K.read('docs/pro/dashboard.html')));
  ok('nothing here writes an expense or calls the server', !/'expenses'\)?,\s*[a-z]/i.test(src.replace(/collection\(w\.db, 'expenses'\)/, '')) && !/httpsCallable|fetch\(/.test(src));
}

(async () => {
  const JOB = { id: 'job1', userId: 'owner-1', companyId: null, firstName: 'Pat', lastName: 'Example', address: '12 Sample St', stage: 'materials_ordered', activeJobId: 'j1', permitNotRequired: true };
  const O = 'leads/job1/jobs/j1/orders/o1', ORD = Object.assign({ userId: 'owner-1', companyId: null }, ORDER);
  const BILL = exp({ userId: 'owner-1', companyId: 'owner-1', amountCents: 298000, date: '2027-03-09T12:00:00Z', items: [item('HDX SHINGLES CHARCOAL', 66, 4000), item('XJ-9 THING', 1, 900)] });
  const CAT = { find: (c) => ({ S1: { unit: 'SQ', buy: { per: 1 / 3, unit: 'bundles', roofing: 1 } }, S2: { unit: 'bundles' }, P3: { unit: 'EA' } })[c] };
  const open = async (x) => { const w = world(Object.assign({ lead: Object.assign({}, JOB), flags: { supplierBillCheck: true }, globals: { NBD_XACT_CATALOG: CAT }, docs: { [O]: ORD, 'expenses/x1': BILL } }, x)); await w.tick(60); return w; };
  const P = '#supplierBills', act = (a) => '[data-sb-act="' + a + '"]', box = (n) => '[data-sb="' + n + '"]';

  section('The screen: the bill check');
  const off = await open({ flags: {} });
  ok('switched off: nothing is fetched and nothing is drawn', off.has('.pr-strip') && !off.has(P) && !off.fetched.length);
  const w = await open();
  ok('it says what is over the count before any price is typed', /billed for 66 bundles, ordered 60\. That is 6 more, about \$240\.00/.test(w.text(P)) && /Never ordered: 1 XJ-9 THING, \$9\.00/.test(w.text(P)) && /2 things to look at/.test(w.text(P)), w.text(P));
  ok('tax is shown apart', /sales tax \$180\.00, delivery and fees \$0\.00/.test(w.text(P)));
  await w.click(act('prices')); await w.type(box('price.0.amount'), '2,100'); await w.type(box('price.1.amount'), '300'); await w.type(box('price.2.amount'), '40'); await w.click(act('save-prices'));
  const saved = w.docs['companies/owner-1/orderPrices/job1_j1'];
  ok('order prices are saved in the owner\'s own place, not on the order', saved && saved.lines[0].cents === 210000 && saved.updatedBy === 'owner-1' && same(w.docs[O], ORD));
  ok('and the price is checked with them', /billed \$2,640\.00 for 66 bundles\. At the price on the order it is \$2,310\.00\. That is \$330\.00 more/.test(w.text(P)) && /In all: billed \$2,980\.00/.test(w.text(P)), w.text(P));
  await w.type('[data-sb-pair="x1"]', B.lineKey(ORDER.items[2])); await w.tick(20);
  ok('a line can be matched by hand, and it is remembered', w.docs['companies/owner-1/billChecks/x1'].pairs[1] === B.lineKey(ORDER.items[2]) && !/Never ordered/.test(w.text(P)), w.text(P));
  await w.click(act('type')); await w.type(box('line.0.qty'), '60'); await w.type(box('line.0.amount'), '2100'); await w.type(box('fee'), '75'); await w.click(act('save-type'));
  ok('lines typed off the bill replace what was read', w.docs['companies/owner-1/billChecks/x1'].lines.length === 1 && /lines typed in/.test(w.text(P)) && /delivery and fees \$75\.00/.test(w.text(P)) && !/billed for/.test(w.text(P)), w.text(P));
  ok('the expense is as it was', same(w.docs['expenses/x1'], BILL));
  {
    const claims = { role: 'manager', companyId: 'co' }, docs = { [O]: Object.assign({}, ORD, { companyId: 'co' }), 'expenses/x1': Object.assign({}, BILL, { companyId: 'co' }), 'companies/co/orderPrices/job1_j1': { lines: PRICED } };
    const m = await open({ claims, docs });
    ok('a manager gets the counts, no dollar amount and nothing to press', /billed for 66 bundles, ordered 60/.test(m.text(P)) && !/\$/.test(m.text(P)) && !m.has('#supplierBills button') && !m.has('#supplierBills select'), m.text(P));
    const v = await open({ claims: { role: 'viewer', companyId: 'co' }, docs });
    ok('a viewer has no panel', !v.has(P) || !v.text(P));
    const none = await open({ docs: { 'expenses/x1': BILL } });
    ok('a job with no order has no panel', !none.text(P));
  }

  section('The screen: rebates');
  {
    const dash = '<section id="todayPlan"></section><div id="exp"></div>', H = 'companies/owner-1/rebates/';
    const d = await open({ dash, docs: { [H + 'r1']: { name: 'Sample starter offer', maker: 'Sample Maker', ends: '2027-03-20', amountCents: 25000 } } });
    ok('a line on Today says what is due', d.text('#srbDue') === 'Rebate not claimed: Sample starter offer ($250), 10 days left, until Mar 20, 2027.');
    ok('Expenses has a card for the list', /id="srbPanel"/.test(d.W.NBDSupplierRebates.panelHtml()));
    await d.click('#srbDue');
    await d.click('[data-srb-act="new"]'); await d.type('[data-srb="name"]', 'Nail offer'); await d.type('[data-srb="worth"]', '3%'); await d.type('[data-srb="link"]', 'http://x'); await d.click('[data-srb-act="save"]');
    ok('a bad link says so and keeps what was typed', /Paste the whole link/.test(d.text('#srbBack')) && d.el('[data-srb="name"]').value === 'Nail offer');
    await d.type('[data-srb="link"]', 'https://example.test/r'); await d.click('[data-srb-act="save"]'); await d.tick(20);
    const id = Object.keys(d.docs).find((k) => k.startsWith(H + 'new'));
    ok('a rebate is added', d.docs[id].percentBp === 300 && d.docs[id].claimedOn === '' && d.docs[id].updatedBy === 'owner-1');
    await d.click('[data-srb-act="claim"][data-srb-id="r1"]'); await d.tick(20);
    ok('marked as claimed with the day, and Today goes quiet', d.docs[H + 'r1'].claimedOn === '2027-03-10' && !d.has('#srbDue') && /Claimed Mar 10, 2027/.test(d.text('#srbBack')));
    const m = await open({ dash, claims: { role: 'manager', companyId: 'owner-1' }, docs: { [H + 'r1']: { name: 'x', ends: '2027-03-12' } } });
    ok('a manager sees none of it', !m.has('#srbDue') && m.W.NBDSupplierRebates.panelHtml() === '');
    const q = await open({ dash, flags: {}, docs: {} });
    ok('switched off: not fetched', !q.fetched.length && !q.W.NBDSupplierRebates);
  }

  section('The search');
  {
    const list = [{ code: 'S1', name: 'Shingles' }, { code: 'S2', name: 'Pro Edge' }], picks = (q) => list.filter((i) => !q || i.name.toLowerCase().includes(String(q).toLowerCase()));
    const n = await open({ claims: { role: 'sales_rep', companyId: 'co' }, docs: { 'companies/co/settings/productNicknames': { names: { 'c:S2': ['starter'], 'p:a1': ['starter'] } } }, globals: { NBD_XACT_CATALOG: { picks, byCode: {}, lineFor: (c) => c, find: () => null }, NBDProductCatalogLogic: { search: () => [] } } });
    await n.W.ScriptLoader.load('js/product-nicknames.js'); await n.tick(20);
    ok('"starter" finds the line nobody named that way', n.W.NBD_XACT_CATALOG.picks('starter', true).map((i) => i.code).join() === 'S2' && n.W.NBD_XACT_CATALOG.picks('shing', true).map((i) => i.code).join() === 'S1' && n.W.NBD_XACT_CATALOG.picks('', true).length === 2);
    ok('and the product in both library views', n.W.NBDProductNicknames.hit('a1', 'start') && !n.W.NBDProductNicknames.hit('a2', 'start') && n.W.NBDProductCatalogLogic.search([{ id: 'a1' }, { id: 'a2' }], 'starter').length === 1);
    ok('a sales rep searches with them and does not change them', n.W.NBDProductNicknames.buttonHtml() === '');
    const lib = K.read('docs/pro/js/product-library.js');
    ok('the library asks for the file only behind the flag', (lib.match(/product-nicknames\.js/g) || []).length === 1 && /enabled\('supplierBillCheck'\) && window\.ScriptLoader\) window\.ScriptLoader\.load\('\/pro\/js\/product-nicknames\.js/.test(lib));
  }
  done();
})().catch((e) => { console.error(e); process.exitCode = 1; });
