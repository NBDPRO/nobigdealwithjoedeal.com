/**
 * tests/carrier-compare-2026-12-26.test.js: the owner's carrier comparison (J-060).
 *
 *   A. reading a carrier's paper: columns proved by arithmetic, an unproved price left blank, the paper's total.
 *   B. sorting both papers by the same kinds of work.
 *   C. our side: the price the scope prints, never our cost.
 *   D. side by side.
 *   E. the screen: only the owner, saved privately, nothing that sends, prints or argues.
 *   F. nothing else in the app touches it.
 *
 * Every paper, name and price here is made up.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');
const L = require('../docs/pro/js/carrier-compare-logic.js');
const { ok, section, done } = kit.suite('CARRIER COMPARISON (owner only)');
const ROOT = path.join(__dirname, '..');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const PAPER = `TEST INSURANCE COMPANY
Date: 1/2/2030 Page: 1
Main Roof
DESCRIPTION QUANTITY UNIT PRICE TAX RCV DEPREC. ACV
1. Tear off, haul and dispose of comp. shingles - Laminated 25.00 SQ 50.00 0.00 1,250.00 (0.00) 1,250.00
2. Laminated - comp. shingle rfg. - w/out felt 28.00 SQ 200.00 210.00 5,810.00 10/30 yrs Avg. 33.33% (1,936.67) 3,873.33
Auto Calculated Waste: 10.0%, 2.50SQ
3. Roofing felt - 15 lb. 25.00 SQ 30.00 10.50 760.50 (0.00) 760.50
4. R&R Drip edge 150.00 LF 2.00 9.00 309.00 (0.00) 309.00
5. Asphalt starter - universal starter
course 150.00 LF 2.00 6.00 306.00 (0.00) 306.00
6. R&R Flashing - pipe jack 3.00 EA 40.00 2.00 122.00 (0.00) 122.00
7. Satellite dish - Detach & reset 1.00 EA 60.00 0.00 60.00 (0.00) 60.00
Totals: Main Roof 237.50 8,617.50
Line Item Totals: TEST 237.50 8,617.50 1,936.67 6,680.83
Page: 2
Overhead 861.75
Profit 861.75
Replacement Cost Value $10,341.00
Less Depreciation (1,936.67)
Actual Cash Value $8,404.33
Less Deductible (1,000.00)
Net Claim $7,404.33
Net Claim if Depreciation is Recovered $9,341.00`;

section('A. Reading the paper');
const P = L.readText(PAPER);
{
  ok('every numbered line is read once, and nothing else is', P.lines.length === 7, P.lines.map((l) => l.desc));
  const sh = P.lines[1];
  ok('quantity, unit, price for one, tax and total are told apart', same([sh.qty, sh.unit, sh.each, sh.base, sh.tax, sh.total], [28, 'SQ', 20000, 560000, 21000, 581000]), sh);
  ok('words that run on to the next row stay with their line', P.lines[4].desc === 'Asphalt starter - universal starter course' && P.lines[4].total === 30600, P.lines[4]);
  ok('age, condition and depreciation are not read as prices', P.lines.every((l) => l.total != null && !l.check));
  ok('it says the lines add up to the paper', P.adds === true && P.off === 0 && P.sum === 861750, [P.adds, P.off, P.sum]);
  ok('the paper\'s own totals', same([P.totals.lines, P.totals.overhead, P.totals.rcv, P.totals.depreciation, P.totals.acv, P.totals.deductible, P.totals.net], [861750, 86175, 1034100, 193667, 840433, 100000, 740433]), P.totals);

  const two = L.readText('DESCRIPTION QTY REMOVE REPLACE TAX TOTAL\n1. R&R Gutter apron 100.00 LF 0.50 1.50 6.00 206.00\n2. Skylight flashing kit 1.00 EA 0.00 80.00 4.00 84.00');
  ok('a paper with remove and replace columns', same(two.lines.map((l) => [l.each, l.base, l.tax, l.total]), [[200, 20000, 600, 20600], [8000, 8000, 400, 8400]]), two.lines);
  const op = L.readText('DESCRIPTION QUANTITY UNIT PRICE TAX O&P RCV\n1. Valley metal 20.00 LF 5.00 2.00 20.40 122.40');
  ok('a paper with overhead and profit on each line', same([op.lines[0].base, op.lines[0].tax, op.lines[0].op, op.lines[0].total], [10000, 200, 2040, 12240]), op.lines);
  const run = L.readText('DESCRIPTION QUANTITY UNIT PRICETAX RCV\n1. Valley metal 20.00 LF 5.00 2.00 102.00');
  ok('column names that run together still name the tax', same([run.lines[0].tax, run.lines[0].op], [200, 0]), run.lines);
  const bare = L.readText('DESCRIPTION QUANTITY RCV\n1. Valley metal 20.00 LF 5.00 2.00 102.00');
  ok('one unnamed figure between the price and the total is read as tax', same([bare.lines[0].tax, bare.lines[0].op], [200, 0]), bare.lines);
  const below = L.readText('DESCRIPTION QUANTITY UNIT PRICE O&P RCV\n1. Valley metal 20.00 LF 5.00 2.00 102.00\nOverhead 10.00\nProfit 10.00');
  ok('overhead and profit printed under the lines are not also read on them', same([below.lines[0].tax, below.lines[0].op], [200, 0]), below.lines);

  const bad = L.readText(PAPER.replace('4. R&R Drip edge 150.00 LF 2.00 9.00 309.00 (0.00) 309.00', '4. R&R Drip edge 150.00 LF 2.00 9.00 999.00 (0.00) 999.00'));
  ok('figures that do not work out are left blank and marked, never guessed', bad.lines[3].check === true && bad.lines[3].total === null && bad.lines[3].qty === 150, bad.lines[3]);
  ok('and the paper no longer adds up, by that line', bad.adds === false && bad.off === 30900, bad.off);
  ok('a paper with no total says so', L.readText('1. Drip edge 10.00 LF 2.00 0.00 20.00').off === null);
  ok('pasted lines with no numbers in front', same(L.readText('Drip edge 10.00 LF 2.00 0.50 20.50').lines.map((l) => [l.desc, l.qty, l.total]), [['Drip edge', 10, 2050]]));
  ok('a letter is not a list of lines', L.readText('Dear Sir,\nWe looked at 25 SQ of roof on January 2.\nThank you').lines.length === 0);
  ok('nothing, or junk, is no lines', [null, '', '\n\n', '1.', '99999. 1 2 3'].every((t) => L.readText(t).lines.length === 0));
  const long = L.readText(Array.from({ length: L.MAX_LINES + 5 }, (_, i) => (i % 900 + 1) + '. Drip edge 1.00 LF 2.00 0.00 2.00').join('\n'));
  ok('a very long paper is cut and the count is kept', long.lines.length === L.MAX_LINES && long.skipped === 5);
}

section('B. Sorting');
{
  const want = {
    'Remove 3 tab - 25 yr. - comp. shingle roofing - w/out felt': 'tearoff', '3 tab - 25 yr. - comp. shingle roofing - w/ felt': 'shingles', 'R&R Laminated - comp. shingle rfg.': 'shingles',
    'Additional charge for high roof (2 stories or greater)': 'high', 'Additional charge for steep roof - 7/12 to 9/12 slope': 'steep', 'Hip / Ridge cap - Standard profile - composition shingles': 'ridgecap',
    'Continuous ridge vent - shingle-over style': 'ridgevent', 'Ice & water barrier': 'icewater', 'Ice & Water Shield (Eave Protection)': 'icewater', 'Flashing - pipe jack - lead': 'pipe', 'Step flashing': 'stepflash',
    'R&R Counterflashing - Apron flashing': 'wallflash', 'Roof vent - turtle type - Metal': 'vents', 'Sheathing - OSB - 1/2"': 'decking', 'GAF Deck-Armor Breathable Underlayment': 'felt',
    'Dumpster load - Approx. 20 yards': 'debris', 'Digital satellite system - Detach & reset': 'satellite', 'Detach & Reset Gutter / downspout - aluminum': 'gutters', 'R&R Gutter guard/screen': 'gutterguard',
    'Tear Off 1 Layer Comp Shingles': 'tearoff', 'Magnetic Nail Sweep': 'labor', 'Cap Nails for Synthetic Underlayment': 'fasteners', 'Something nobody has seen': 'other',
  };
  const got = Object.keys(want).filter((k) => L.kindOf(k) !== want[k]).map((k) => k + ' → ' + L.kindOf(k));
  ok('carrier words and our own land in the same place', got.length === 0, got);
  ok('a line that says felt is in its price is marked', L.readText('1. Laminated - comp. shingle rfg. - w/ felt 1.00 SQ 5.00 0.00 5.00').lines[0].felt === true && !P.lines[1].felt);
  ok('squares, square feet and sheets compare; feet and squares do not', L.convert(25, 'SQ', 'SF') === 2500 && L.convert(2, 'SHT', 'SF') === 64 && L.convert(10, 'LF', 'SQ') === null);
}

section('C. Our side');
const row = (code, desc, quantity, unit, price, more) => Object.assign({ code, desc, qty: quantity.toFixed(2) + unit, quantity, unit, retailTotal: price, total: price, materialTotal: price / 2, laborTotal: 1, materialCostPerUnit: 1, laborCostPerUnit: 1 }, more);
const EST = {
  id: 'E1', leadId: 'L1', mode: 'insurance', priceMode: 'line-item', materialMarkupPct: 0.25, overhead: 700, profit: 700, tax: 0, grandTotal: 8500,
  rows: [row('LAB TO1', 'Tear Off 1 Layer Comp Shingles', 25, 'SQ', 1250), row('RFG 240-GAF-HDZ', 'GAF Timberline HDZ', 30, 'SQ', 4000), row('LAB INST-SH', 'Install Shingles (Labor Only)', 25, 'SQ', 1000),
    row('RFG IWS', 'Ice & Water Shield (Eave Protection)', 6, 'SQ', 400), row('RFG DRPE-AL', 'Drip Edge Aluminum (F-Style)', 150, 'LF', 300), row('RFG STPF-AL', 'Step Flashing Aluminum', 0, 'EA', 0)],
};
const O = L.oursFrom(EST);
{
  ok('the price is the one the scope prints, in cents', same(O.lines.map((l) => l.base), [125000, 400000, 100000, 40000, 30000]), O.lines);
  ok('a line the job does not use is left out', !O.lines.some((l) => /Step/.test(l.desc)));
  ok('no cost field comes along', !O.lines.some((l) => Object.keys(l).some((k) => /cost|material|labor/i.test(k))));
  ok('it accounts for the whole total', O.base + O.op + O.tax + O.rounding === O.total && O.rounding === 15000, O);
  const old = L.oursFrom({ materialMarkupPct: 0.5, rows: [{ code: 'X', desc: 'Drip edge', quantity: 10, unit: 'LF', materialTotal: 100, laborTotal: 50, total: 150 }] });
  ok('an old save that kept cost in its total is marked up first', old.lines[0].base === 20000, old.lines);
  const sq = L.oursFrom({ priceMode: 'per-sq', prices: { good: 1 }, grandTotal: 9000, overhead: 0, rows: [row('RFG X', 'Shingles', 20, 'SQ', 3333)] });
  ok('an estimate priced by the square shows no line price: that figure is our cost', sq.perSq === true && sq.lines[0].base === null && sq.base === null && sq.lines[0].qty === 20, sq);
  ok('a brand name with no roofing word in it is still a shingle', L.oursFrom({ rows: [row('RFG 240-OC-DUR', 'Owens Corning Duration', 1, 'SQ', 1)] }).lines[0].kind === 'shingles');
}

section('D. Side by side');
{
  const c = L.compare(O, P), at = (k) => c.rows.find((r) => r.kind === k);
  ok('ice and water is only on ours', at('icewater').where === 'ours' && at('icewater').theirs === null);
  ok('starter and the satellite dish are only on theirs', at('starter').where === 'theirs' && at('satellite').where === 'theirs');
  ok('shingles are on both: squares are counted from the shingles, not the labor row too', at('shingles').ours.qty === 30 && at('shingles').qtyDiff === 2 && at('shingles').ours.base === 500000 && at('shingles').baseDiff === -60000, at('shingles'));
  ok('the same quantity and price reads as the same', at('tearoff').same === true && at('dripedge').same === true);
  ok('totals', same([c.totals.theirs.base, c.totals.theirs.op, c.totals.theirs.tax, c.totals.theirs.total, c.totals.ours.total], [838000, 172350, 23750, 1034100, 850000]), c.totals);
  const bad = L.compare(O, { lines: [{ desc: 'Drip edge', qty: 9, unit: 'LF', kind: 'dripedge', base: null, total: null }], totals: {} });
  ok('a price that was not read is not compared', bad.unread === 1 && bad.rows.find((r) => r.kind === 'dripedge').baseDiff === null);
  const odd = L.compare({ lines: [{ desc: 'a', code: '', qty: 1, unit: 'EA', base: 1, kind: 'other' }] }, { lines: [{ desc: 'b', qty: 1, unit: 'EA', base: 1, kind: '__proto__' }], totals: {} });
  ok('lines nobody sorted are never called a match', odd.rows.length === 1 && odd.rows[0].where === 'other' && odd.rows[0].same === undefined, odd.rows);
  ok('squares against sheets of the same roof', L.compare({ lines: [{ desc: 'OSB', code: '', qty: 10, unit: 'SHT', base: 1, kind: 'decking' }] }, { lines: [{ desc: 'Sheathing', qty: 320, unit: 'SF', base: 1, kind: 'decking' }], totals: {} }).rows[0].same === true);
}

(async () => {
  section('E. The screen');
  /** The real screen over a small stand-in page. */
  function screen(o) {
    const store = Object.assign({}, o.store), writes = [], toasts = [], on = {}, fields = o.fields || {};
    let dlg = null;
    const win = {
      _user: { uid: o.uid }, _userClaims: o.claims || {}, db: {}, _customerId: 'L1', NBDCarrierLogic: L, showToast: (m) => toasts.push(m),
      doc: (db, ...p) => p.join('/'), collection: (db, ...p) => p.join('/'), serverTimestamp: () => 'NOW',
      getDoc: async (p) => { if (o.fail && p.indexOf('carrierScopes') > 0) throw new Error('offline'); return { exists: () => p in store, data: () => store[p] }; },
      setDoc: async (p, d) => { if (o.denied) throw new Error('denied'); writes.push([p, d]); store[p] = JSON.parse(JSON.stringify(d)); },
      updateDoc: async (p, d) => { if (o.denied) throw new Error('denied'); writes.push([p, d]); store[p] = Object.assign({}, store[p], JSON.parse(JSON.stringify(d))); },
      getDocs: async (p) => ({ docs: Object.keys(store).filter((k) => k.startsWith(p + '/')).map((k) => ({ id: k.split('/').pop(), data: () => store[k] })) }),
      deleteDoc: async (p) => { writes.push([p, null]); delete store[p]; },
    };
    const document = {
      getElementById: (id) => (id in fields ? { value: fields[id] } : null),
      createElement: () => (dlg = { innerHTML: '', open: false, scrollTop: 0, setAttribute() {}, addEventListener: (t, f) => { on[t] = f; }, querySelectorAll: () => [], querySelector: () => ({ value: fields.each }), showModal() { this.open = true; }, close() { on.close(); }, remove() {} }),
      body: { appendChild() {} },
    };
    vm.runInNewContext(kit.read('docs/pro/js/carrier-compare.js'), { window: win, document, console, Uint8Array });
    const tap = (act, more) => on.click({ target: { closest: () => ({ dataset: Object.assign({ cc: act }, more) }) } });
    return { win, open: () => win.NBDCarrierCompare.open(o.est || EST), html: () => (dlg ? dlg.innerHTML : ''), store, writes, toasts, tap, change: (t) => on.change({ target: t }), fields };
  }
  const AT = 'companies/co1/carrierScopes/L1';
  const text = (h) => h.replace(/<option[\s\S]*?<\/option>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  for (const [who, uid, claims, store] of [['a rep', 'rep', { role: 'sales_rep', companyId: 'co1' }, {}], ['a company admin', 'adm', { role: 'company_admin', companyId: 'co1' }, {}],
    ['a viewer on the owner login', 'co1', { role: 'viewer', companyId: 'co1' }, {}], ['the former owner after a hand-off', 'co1', { role: 'company_admin', companyId: 'co1' }, { 'companies/co1': { ownerId: 'new' } }]]) {
    const s = screen({ uid, claims, store }); await s.open();
    ok(who + ' is told it is the owner\'s, and nothing is read', s.html() === '' && s.toasts[0] === 'Only the company owner can open this.', [s.html(), s.toasts]);
  }
  {
    const s = screen({ uid: 'new', claims: { companyId: 'co1', role: 'company_admin' }, store: { 'companies/co1': { ownerId: 'new' } } }); await s.open();
    ok('the owner the company names gets in', /Choose the carrier’s PDF/.test(s.html()));
  }
  const s = screen({ uid: 'co1', claims: { companyId: 'co1', role: 'company_admin' }, fields: { ccPaste: PAPER } });
  await s.open(); await s.tap('paste');
  {
    const [at, d] = s.writes[0];
    ok('it is kept in the one private place, by customer', at === AT && d.leadId === 'L1' && d.updatedBy === 'co1' && d.lines.length === 7);
    ok('only the lines and totals are kept, not the paper\'s other words', !/TEST INSURANCE|Main Roof|Net Claim/.test(JSON.stringify(d)), JSON.stringify(d).slice(0, 300));
    const rules = kit.sliceFn(kit.read('firestore.rules'), 'ccDocOk') || '', allowed = (rules.match(/hasOnly\(\[([^\]]*)\]/) || [])[1] || '';
    ok('the save holds the fields the rule allows, and no other', Object.keys(d).every((k) => allowed.includes("'" + k + "'")), [Object.keys(d), allowed]);
  }
  const seen = text(s.html());
  ok('it opens on what is only on ours', seen.indexOf('On yours, not on the carrier’s (1)') > 0 && seen.indexOf('On yours, not on the carrier’s') < seen.indexOf('On both, and different'), seen);
  ok('differences are plain facts', seen.includes('2 SQ more on yours. $600.00 lower on yours'), seen);
  ok('it says the paper adds up', seen.includes('7 lines read. They add up to the total on the carrier’s paper.'));
  ok('no claim words: nothing owed, missed, argued or matched', !/\b(match(ing)?|owed?|entitled|underpaid|missed|dispute|negotiat|adjuster|supplement|demand|should (have|pay)|fair|policy|coverage|code requires)\b/i.test(seen), seen);
  ok('no way to print, copy, export or send it', !/\b(print|export|download|share|send|email|copy)\b/i.test(seen) && !/<a\b/i.test(s.html()));

  await s.change({ id: '', dataset: { ccKind: 'theirs', i: '6' }, value: 'labor' });
  // 2026-12-29: how a line is sorted is kept beside the lines, so sorting never alters the first scope.
  ok('the owner can put a line under another kind of work', same(s.store[AT].sorts, [{ key: 'Satellite dish - Detach & reset', kind: 'labor' }]) && s.store[AT].lines[6].kind === 'satellite' && !/Detach and reset<\/div>/.test(s.html()));
  await s.change({ id: '', dataset: { ccKind: 'ours', i: '3' }, value: 'starter' });
  ok('and one of ours, without touching the estimate', s.store[AT].moves[0].kind === 'starter' && EST.rows[3].kind === undefined && s.writes.every((w) => w[0] === AT));
  const again = screen({ uid: 'co1', claims: { companyId: 'co1' }, store: s.store }); await again.open();
  ok('both stay that way the next time', !/On yours, not on the carrier’s \(1\)/.test(text(again.html())) && again.store[AT].moves.length === 1);
  await s.tap('clear', {}); ok('deleting asks twice', AT in s.store);
  await s.tap('clear', { sure: '1' }); ok('then it is gone', !(AT in s.store) && /Choose the carrier’s PDF/.test(s.html()));

  Object.assign(s.fields, { ccDesc: 'Drip edge <img src=x>', ccQty: '10', ccUnit: 'LF', ccEach: '2.50' }); await s.tap('add');
  ok('a line typed by hand, with its words kept as words', s.store[AT].lines[0].base === 2500 && !/<img/.test(s.html()) && /&lt;img/.test(s.html()));
  s.fields.ccQty = 'ten'; await s.tap('add');
  ok('a quantity that is not a number is refused', s.store[AT].lines.length === 1 && /Type what the line says/.test(s.html()));
  const off = screen({ uid: 'co1', claims: { companyId: 'co1' }, fields: { ccPaste: PAPER }, denied: true }); await off.open(); await off.tap('paste');
  ok('a save that fails says so', /was not saved/.test(off.html()));
  const lost = screen({ uid: 'co1', claims: { companyId: 'co1' }, fail: true }); await lost.open();
  ok('when the saved one does not load, a new one cannot be put over it', /did not load/.test(lost.html()) && !/ccFile|ccPaste/.test(lost.html()));
  ok('pieces of a PDF become rows, top to bottom and left to right', s.win.NBDCarrierCompare.rowsOf([{ str: '2.00', transform: [0, 0, 0, 0, 90, 700.4] }, { str: 'second', transform: [0, 0, 0, 0, 5, 680] }, { str: '1. Drip edge', transform: [0, 0, 0, 0, 5, 700] }]) === '1. Drip edge 2.00\nsecond');

  section('F. Nowhere else');
  {
    const files = [];
    (function walk(d) { fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((f) => { if (f.name === 'node_modules') return; const p = d + '/' + f.name; if (f.isDirectory()) walk(p); else if (/\.(js|mjs|html|hbs)$/.test(f.name)) files.push(p); }); })('functions');
    (function walk(d) { fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((f) => { const p = d + '/' + f.name; if (f.isDirectory()) walk(p); else if (/\.(js|html)$/.test(f.name)) files.push(p); }); })('docs/pro');
    const users = files.filter((f) => /carrierScopes|NBDCarrier|carrier-compare/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    // ask-joe-docs.js (2026-12-29) borrows only rowsOf, the PDF line joiner: it never opens or reads a comparison.
    ok('Ask Joe’s documents use only its line joiner', !/carrierScopes|NBDCarrierLogic|NBDCarrierCompare(?!\.rowsOf|\))/.test(kit.read('docs/pro/js/ask-joe-docs.js')));
    ok('no function, portal, document or PDF knows about it', same(users.filter((f) => f !== 'docs/pro/js/ask-joe-docs.js').sort(), ['docs/pro/js/carrier-compare-logic.js', 'docs/pro/js/carrier-compare.js', 'docs/pro/js/supplement-ui.js']), users);
    ok('it is left out of a printed page', kit.cssRule(kit.read('docs/pro/css/carrier-compare.css'), '.cc-dialog', { media: 'print' }).display !== undefined);
  }
  done();
})();
