/**
 * tests/roof-details-on-crew-papers-2026-12-28.test.js
 *
 * The valley, pipe boot and drip edge picks on a signed estimate reach the crew sheet and the material order
 * (docs/pro/js/signed-paperwork.js), in the words of estimate-scope-standard.js, so the crew builds what the quote says.
 *
 *   1. the picks travel with the signature: a later change is not on the papers, and is said out loud; the price version
 *      of a signed estimate does not move
 *   2. the crew sheet: its own box, its own words, no change to the work lines
 *   3. the material order: colors on their lines and a note; no line, quantity or cost added, and a gap is pointed out
 *   4. nothing picked: both papers read as before
 *   5. the panel loads the wording first, and never fills a form without it
 *
 * Every job is made up. Run: node tests/roof-details-on-crew-papers-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 600) : ''));
}
const J = (v) => JSON.stringify(v);

const w = world(true), R = w.NBDCustomerEstimateRows;
const SP = require('../docs/pro/js/signed-paperwork.js');
const PL = require('../docs/pro/js/production-logic.js');
const find = (c) => w.NBD_XACT_CATALOG.find(c) || {};
const M = { rawSqft: 2000, pitch: 8, waste: 1.17, ridgeLf: 40, eaveLf: 120, rakeLf: 60, valleyLf: 42, pipes: 6, stories: 2, tearOffLayers: 1 };
const PICKED = { valley: 'california', boot: 'Black', drip: 'White' };
function estimate(rd) {
  const d = JSON.parse(J(w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }], { tier: 'better', jobMode: 'cash', measurements: M }), {})));
  d.id = 'a';
  if (rd !== undefined) d.roofDetails = rd;
  return d;
}
function sign(d) {
  const fields = JSON.parse(J(R.signedPriceSnapshot(d)));
  d.signedPrice = { fields, fingerprint: R.pricedFingerprint(fields), totalCents: 100, at: SP.SINCE + 86400000 };
  return d;
}
const order = (est) => SP.orderLinesFrom(est, w.NBDMaterials.buildList, PL.orderItemsFromList);
const plain = sign(estimate()), A = sign(estimate(PICKED));

console.log('\n1. The picks travel with the signature');
{
  ok('both copies of customer-estimate-rows.js are the same', read('docs/pro/js/customer-estimate-rows.js') === read('functions/customer-estimate-rows.js'));
  ok('the signed copy keeps them', J(A.signedPrice.fields.roofDetails) === J(PICKED));
  ok('they are not part of the price version, so a color never asks for a new signature', R.pricedFingerprint(A) === R.pricedFingerprint(plain) && !R.hasUnsignedChanges(Object.assign({}, A, { roofDetails: { valley: 'open', boot: 'Gray', drip: 'Brown' } })));
  ok('none picked (null) leaves the signed copy as it was before this field', !('roofDetails' in R.signedPriceSnapshot(estimate(null))) && J(R.signedPriceSnapshot(estimate(null))) === J(R.signedPriceSnapshot(estimate())));
  const changed = Object.assign({}, A, { roofDetails: { valley: 'open', boot: 'Gray', drip: 'Brown' } });
  ok('a pick changed after signing is not on either paper', /California style/.test(SP.crewSheetFrom(changed, {}, find).details) && !/Gray|Brown/.test(SP.crewSheetFrom(changed, {}, find).details + J(order(changed)) + SP.orderNote(changed)));
  const old = Object.assign({}, plain, { roofDetails: PICKED });
  ok('a job signed before this, picked later: nothing on the papers', SP.crewSheetFrom(old, {}, find).details === '' && J(order(old)) === J(order(plain)) && SP.orderNote(old) === '');
}

console.log('\n2. The crew sheet');
{
  const s = SP.crewSheetFrom(A, { jobColorChoice: 'Charcoal' }, find), s0 = SP.crewSheetFrom(plain, { jobColorChoice: 'Charcoal' }, find);
  ok('its own box, one line each', s.details === 'Valleys: California style\nPipe boots: Black\nDrip edge: White', s.details);
  ok('the work lines do not change', s.work === s0.work && s.work.length > 50);
  const t = SP.sheetText(s);
  ok('the words come before the work', /\nRoof details:\n- Valleys: California style\n- Pipe boots: Black\n- Drip edge: White\nWork:\n- /.test(t), t.slice(0, 300));
  ok('take them out and the sheet is the old one', t.replace(/Roof details:\n(- .*\n){3}/, '') === SP.sheetText(s0));
  ok('each valley choice has its words', ['open', 'closed', 'california', 'woven'].map((v) => SP.crewSheetFrom(sign(estimate({ valley: v, boot: '', drip: '' })), {}, find).details).join('|') === 'Valleys: open metal|Valleys: closed-cut|Valleys: California style|Valleys: woven');
  ok('the job sheet the crew gets carries them', /Drip edge: White/.test(PL.jobSheet({ lead: { crewSheet: { estimateId: 'a', text: t } }, orders: [] })));
}

console.log('\n3. The material order');
{
  const a = order(A), b = order(plain), at = (l, re) => l.filter((x) => re.test(x.code));
  ok('gate: this made-up job orders drip edge and pipe boots', at(b, /DRPE/).length === 1 && at(b, /^RFG PIPE/).length === 1, b.map((x) => x.code));
  ok('the colors are on their own lines', /, White$/.test(at(a, /DRPE/)[0].name) && /, Black$/.test(at(a, /^RFG PIPE/)[0].name), a.map((x) => x.name));
  ok('no line, quantity, unit or code changes', a.length === b.length && a.every((x, i) => x.code === b[i].code && x.qty === b[i].qty && x.unit === b[i].unit && x.store === b[i].store));
  ok('every other name is the same', a.every((x, i) => /DRPE|^RFG PIPE/.test(x.code) || x.name === b[i].name));
  ok('the note names all three', SP.orderNote(A) === 'Roof details. Valleys: California style. Pipe boots: Black. Drip edge: White.', SP.orderNote(A));
  ok('the copied list carries the colors', /Drip Edge[^\n]*, White/.test(SP.orderText('Made Up Supply', a, '')));
  // The full roof templates price valley metal, so a job picked as another style gets a line to look at, and keeps the metal.
  const metal = /^RFG VLY-(W|OPN)/, noMetal = a.filter((x) => !metal.test(x.code));
  ok('valley metal on the order with another valley picked is pointed out, and stays on', at(a, metal).length === 1 && J(SP.orderGaps(A, a)) === J(['Valley metal is on this order, but open metal valleys are not picked. Remove it if this roof does not need it.']), SP.orderGaps(A, a));
  ok('once it is removed there is no gap', SP.orderGaps(A, noMetal).length === 0, SP.orderGaps(A, noMetal));
  const open = sign(estimate({ valley: 'open', boot: 'Black', drip: '' })), lines = order(open).filter((x) => !/^RFG VLY-(W|OPN)/.test(x.code));
  ok('open metal with no valley metal on the order is pointed out, never added', J(SP.orderGaps(open, lines)) === J(['Open metal valleys are picked, but no valley metal is on this order.']) && order(open).length === b.length, SP.orderGaps(open, lines));
  ok('so is a boot color with no boot', SP.orderGaps(A, noMetal.filter((x) => !/^RFG PIPE/.test(x.code))).join() === 'A pipe boot color is picked, but no pipe boot is on this order.');
}

console.log('\n4. Nothing picked');
{
  const n = sign(estimate(null)), none = sign(estimate({ valley: 'none', boot: '', drip: '' }));
  [['null', n], ['no valleys on this roof', none]].forEach(([k, e]) => ok(k + ': both papers read as before', SP.sheetText(SP.crewSheetFrom(e, {}, find)) === SP.sheetText(SP.crewSheetFrom(plain, {}, find)) && J(order(e)) === J(order(plain)) && SP.orderNote(e) === '' && SP.orderGaps(e, order(e)).length === (e === none ? 1 : 0)));
}

(async () => {
  console.log('\n5. The panel');
  const on = {}, els = {}, writes = [], asked = [], msg = { textContent: '' };
  const el = () => ({ innerHTML: '', className: '', hidden: false, dataset: {} });
  els.productionPanel = Object.assign(el(), { parentNode: { insertBefore(n) { els[n.id] = n; } } });
  const lead = { id: 'L1', userId: 'U1', companyId: 'C1', primaryEstimateId: 'a' };
  const win = {
    document: { getElementById: (id) => els[id] || null, createElement: el, querySelector: (q) => (q === '[data-pw-msg]' ? msg : null), addEventListener: (t, f) => { on[t] = f; } },
    showToast() {}, db: {}, _customerEstimates: [A], _companyProfile: { materialSupplier: 'Made Up Supply' },
    NBDCustomerEstimateRows: R, NBDProductionLogic: PL, NBD_XACT_CATALOG: w.NBD_XACT_CATALOG, NBDMaterials: Object.assign({}, w.NBDMaterials, { ready: async () => true }),
    ScriptLoader: { load: async (u) => { asked.push(u); } },
    collection: (db, ...p) => ({ p: p.join('/') }), doc: (a, ...p) => ({ p: p.join('/') }), serverTimestamp: () => 'now',
    updateDoc: async (d, v) => { writes.push(v); }, setDoc: async () => {}, addDoc: async (c, v) => { writes.push(v); },
    NBDProduction: { _state: { leadId: 'L1', lead, orders: [] }, _refreshCustomer: async () => {} },
  };
  new Function('window', 'module', 'require', read('docs/pro/js/signed-paperwork.js'))(win, undefined, undefined);
  const click = (act, d) => on.click({ target: { closest: () => ({ dataset: Object.assign({ pwAct: act }, d) }) } });
  const html = () => els.signedPaperwork.innerHTML;
  win.NBDSignedPaperwork.render();
  await click('open', { pwK: 'sheet' });
  ok('the wording cannot load: it says so and opens no half-filled form', /roof details did not load/.test(html()) && !/data-pw="sheet\./.test(html()) && writes.length === 0, html().slice(-300));
  win.ScriptLoader.load = async (u) => { asked.push(u); win.NBDEstimateScope = w.NBDEstimateScope; };
  await click('open', { pwK: 'sheet' });
  ok('it loads on demand, and the box can be edited', /data-pw="sheet\.details"[^>]*>Valleys: California style\nPipe boots: Black\nDrip edge: White</.test(html()));
  await click('save-sheet');
  ok('saving keeps the box and the words', writes[0].crewSheet.details === 'Valleys: California style\nPipe boots: Black\nDrip edge: White' && /Pipe boots: Black/.test(writes[0].crewSheet.text));
  await click('open', { pwK: 'order' });
  ok('the order opens with the note and the colors', /Roof details\. Valleys: California style\./.test(html()) && /Drip Edge[^"]*, White"/.test(html()));
  await click('save-order');
  ok('and saves them, with no price in it', /Roof details\. Valleys/.test(writes[1].notes) && writes[1].items.some((i) => /, Black$/.test(i.name)) && !/cost|price|total|\$/i.test(J(writes[1].items)));
  win._customerEstimates = [Object.assign({}, A, { roofDetails: { valley: 'woven', boot: 'Black', drip: 'White' } })];
  await click('open', { pwK: 'sheet' });
  ok('a pick changed after signing is said on the panel', /pick was changed after signing\. These use the signed one\./.test(html()));
  const key = (read('docs/pro/js/script-loader.js').match(/js\/estimate-scope-standard\.js\?v=\d+/) || [])[0];
  ok('the wording file has one key everywhere', asked.length === 2 && asked.every((u) => u === '/pro/' + key), asked.concat(key));

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  process.exit(fails.length ? 1 : 0);
})();
