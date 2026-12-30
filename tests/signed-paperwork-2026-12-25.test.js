/**
 * tests/signed-paperwork-2026-12-25.test.js — the crew sheet and the material
 * order filled in from the signed estimate (J-060, plan idea 8).
 *
 *   1. which estimate: signed, on or after the start date, this job's;
 *   2. the crew sheet: the signed rows, no prices, no office lines, blanks when
 *      the estimate moved after signing;
 *   3. the material order: brand quantities, one supplier, a line of its own,
 *      and the question about a shingle the supplier may not carry;
 *   4. the panel: nothing is written until Save, then planned orders only;
 *   5. the job sheet, the rules and the supplier setting.
 *
 * Every job and price is made up. Run: node tests/signed-paperwork-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : ''));
}

const w = world(true);
const R = w.NBDCustomerEstimateRows;
const SP = require('../docs/pro/js/signed-paperwork.js');
const PL = require('../docs/pro/js/production-logic.js');
const find = (c) => w.NBD_XACT_CATALOG.find(c) || {};
const M = { rawSqft: 2000, pitch: 8, waste: 1.17, ridgeLf: 40, eaveLf: 120, rakeLf: 60, pipes: 6, chimneys: 1, stories: 2, tearOffLayers: 2 };
const AT = SP.SINCE + 86400000;
function estimate(id, tpl, tier, at) {
  const d = JSON.parse(JSON.stringify(w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: tpl }], { tier, jobMode: 'cash', measurements: M }), {})));
  d.id = id;
  if (at) { const fields = R.signedPriceSnapshot(d); d.signedPrice = { fields: JSON.parse(JSON.stringify(fields)), fingerprint: R.pricedFingerprint(fields), totalCents: 100, at }; }
  return d;
}

console.log('\n1. Which estimate');
const A = estimate('a', 'jt_fr_asphalt_better', 'better', AT);
{
  const unsigned = estimate('u', 'jt_fr_asphalt_better', 'better');
  const old = estimate('o', 'jt_fr_asphalt_better', 'better', SP.SINCE - 1000);
  const later = estimate('b', 'jt_fr_asphalt_better', 'better', AT + 5000);
  ok('an unsigned estimate fills in nothing', SP.pick([unsigned], {}) === null);
  ok('a job signed before the start date stays as it is', SP.pick([old, unsigned], { primaryEstimateId: 'o' }) === null);
  ok('the newest signature wins', SP.pick([A, later, old], {}).id === 'b');
  ok('unless the job\'s main estimate is signed', SP.pick([later, A], { primaryEstimateId: 'a' }).id === 'a');
}

console.log('\n2. The crew sheet');
const sheet = SP.crewSheetFrom(A, { jobColorChoice: 'Charcoal', accessNotes: 'Gate 1' }, find);
{
  ok('the roof facts come from the estimate', sheet.pitch === '8/12' && sheet.stories === '2' && sheet.layers === '2' && Number(sheet.sq) === A.sq, sheet);
  ok('so do the shingle, the color and the access notes', /HDZ/.test(sheet.shingle) && sheet.color === 'Charcoal' && sheet.access === 'Gate 1', sheet);
  ok('the work lists the lines with quantities', /Drip Edge.*180 LF/.test(sheet.work) && sheet.work.split('\n').length > 8, sheet.work);
  ok('no office line, pay adder or empty line is on it', !/permit|adder|delivery|mobiliz|photo doc|, 0 /i.test(sheet.work), sheet.work);
  const eco = SP.crewSheetFrom(estimate('e', 'jt_fr_asphalt_better', 'economy', AT), {}, find);
  ok('an Economy job names the real shingle to the crew', eco.shingle && !/^Economy sh/.test(eco.shingle), eco.shingle);
  const moved = JSON.parse(JSON.stringify(A)); moved.rows[1].quantity = 99; moved.rows.push({ code: 'X', desc: 'Added later', quantity: 1, unit: 'EA' }); moved.sq = 99;
  const s2 = SP.crewSheetFrom(moved, {}, find);
  ok('changes made after signing are not on it, and the roof size is left blank', R.hasUnsignedChanges(moved) && !/Added later|, 99 /.test(s2.work) && s2.sq === '' && s2.pitch === '', s2);
  const text = SP.sheetText(Object.assign({}, sheet, { notes: 'Bring $400 cash', work: 'Tear off\n\nShingles $5,000.00' }));
  ok('the words read as lines, and a typed dollar amount never goes out', /^Roof: .* SQ with waste, 8\/12 pitch, 2 stories, 2 layers to tear off\nShingle: /.test(text) && /\n- Tear off\n- Shingles\n/.test(text) && !/\$/.test(text), text);
}

console.log('\n3. The material order');
const lines = SP.orderLinesFrom(A, w.NBDMaterials.buildList, PL.orderItemsFromList);
{
  const hdz = lines.find((x) => /HDZ/.test(x.name));
  ok('shingles are ordered in bundles, rounded up', hdz && hdz.unit === 'bundles' && hdz.qty === Math.ceil(A.rows.find((r) => /HDZ/.test(r.desc)).quantity * 3 - 1e-9), hdz);
  ok('no line carries a price', lines.every((x) => Object.keys(x).sort().join() === 'code,name,qty,store,unit'), lines[0]);
  ok('no delivery fee, permit or dumpster is on it', !lines.some((x) => /delivery|permit|dumpster/i.test(x.name)), lines.map((x) => x.name));
  ok('every line starts on the order\'s own supplier', lines.every((x) => x.store === '' || x.store === 'Roofivent'), lines);
  ok('with no supplier picked it asks for one', SP.orderProblem('', lines) === 'Type the supplier.');
  ok('with one it saves as one order', SP.orderProblem('Made Up Supply', lines) === '' && Object.keys(SP.bySupplier('Made Up Supply', lines)).length === 1);
  const split = lines.map((x, i) => (i === 1 ? Object.assign({}, x, { store: 'Second Supply' }) : x));
  const g = SP.bySupplier('Made Up Supply', split);
  ok('one line can go to another supplier', Object.keys(g).length === 2 && g['Second Supply'].length === 1 && g['Made Up Supply'].length === lines.length - 1);

  const hail = SP.orderLinesFrom(estimate('h', 'jt_fr_tamko_hailguard', 'beyond', AT), w.NBDMaterials.buildList, PL.orderItemsFromList);
  const i = hail.findIndex((x) => /hailguard/i.test(x.name));
  ok('HailGuard on a supplier that may not carry it stops the save and says so', i >= 0 && /may not carry TAMKO HailGuard/.test(SP.orderProblem('QXO (Beacon)', hail)), SP.orderProblem('QXO (Beacon)', hail));
  const sent = hail.map((x) => Object.assign({}, x)); sent[i].store = 'ABC Supply';
  ok('sending that one line to another supplier clears it', SP.orderProblem('QXO (Beacon)', sent) === '');
  sent[i].store = 'QXO (Beacon)';
  ok('so does keeping it on purpose', SP.orderProblem('QXO (Beacon)', sent) === '' && Object.keys(SP.bySupplier('QXO (Beacon)', sent)).length === 1);
  ok('a supplier that sells it is not asked about', SP.orderProblem('ABC Supply', hail) === '');
  const copy = SP.orderText('Made Up Supply', lines, '1 Test St');
  ok('the copied list has quantities and no prices', /^Material order for 1 Test St\n\nMade Up Supply:\n- \d/.test(copy) && !/\$/.test(copy), copy.slice(0, 120));
}

(async () => {
  console.log('\n4. The panel');
  const on = {}, els = {}, writes = [];
  const el = (id) => ({ id, innerHTML: '', className: '', hidden: false, textContent: '', dataset: {} });
  els.productionPanel = Object.assign(el('productionPanel'), { parentNode: { insertBefore(n) { els[n.id] = n; } } });
  const msg = el('msg');
  const lead = { id: 'L1', userId: 'U1', companyId: 'C1', primaryEstimateId: 'a', accessNotes: 'Dog', address: '1 Test St' };
  const state = { leadId: 'L1', lead, orders: [] };
  const store = {};
  const win = {
    document: { getElementById: (id) => els[id] || null, createElement: () => el(''), querySelector: (q) => (q === '[data-pw-msg]' ? msg : null), addEventListener: (t, f) => { on[t] = f; } },
    navigator: { clipboard: { writeText: async () => {} } }, showToast() {}, db: {}, _customerEstimates: [A], _companyProfile: { materialSupplier: 'Made Up Supply' },
    NBDCustomerEstimateRows: R, NBDProductionLogic: PL, NBD_XACT_CATALOG: w.NBD_XACT_CATALOG, NBDMaterials: Object.assign({}, w.NBDMaterials, { ready: async () => true }),
    collection: (db, ...p) => ({ p: p.join('/') }), doc: (a, ...p) => ({ p: (a.p ? a.p + '/' : '') + p.join('/') }), serverTimestamp: () => 'now',
    updateDoc: async (d, v) => { writes.push(['update', d.p, v]); }, setDoc: async (d, v) => { writes.push(['set', d.p, v]); Object.assign(store[d.p], v); },
    addDoc: async (c, v) => { const id = 'o' + (Object.keys(store).length + 1); store[c.p + '/' + id] = Object.assign({ id }, v); writes.push(['add', c.p, v]); },
    NBDProduction: { _state: state, _refreshCustomer: async () => { state.orders = Object.values(store); win.NBDSignedPaperwork.render(); } },
  };
  new Function('window', 'module', 'require', read('docs/pro/js/signed-paperwork.js'))(win, undefined, undefined);
  const click = (act, d) => on.click({ target: { closest: () => ({ dataset: Object.assign({ pwAct: act }, d) }) } });
  const type = (k, v) => on.input({ target: { dataset: { pw: k }, value: v } });
  const S = win.NBDSignedPaperwork._s;
  win.NBDSignedPaperwork.render();
  const html = () => els.signedPaperwork.innerHTML;
  ok('the panel shows under Production once an estimate is signed', /From the signed estimate/.test(html()) && /Nothing is ordered or sent by itself/.test(html()));
  await click('open', { pwK: 'order' });
  ok('opening the order fills it in with the company\'s supplier and writes nothing', S.lines.length === lines.length && /value="Made Up Supply"/.test(html()) && writes.length === 0);
  ok('every box can be edited', ['name', 'qty', 'unit', 'store'].every((k) => new RegExp('data-pw="line\\.0\\.' + k + '"').test(html())));
  type('line.0.qty', '7'); type('line.1.store', 'Second Supply');
  win.NBDSignedPaperwork.render();
  ok('a refresh behind an open form keeps what was typed', S.lines[0].qty === '7');
  await click('save-order');
  const adds = writes.filter((x) => x[0] === 'add');
  ok('saving writes one planned order per supplier under this job', adds.length === 2 && adds.every((x) => x[1] === 'leads/L1/jobs/j1/orders' && x[2].status === 'planned' && x[2].orderedDate === '' && x[2].signedEstimateId === 'a' && x[2].userId === 'U1' && x[2].companyId === 'C1'), adds);
  ok('no price, margin or crew pay is in what was saved', !/cost|price|total|margin|crewPlan|\$/i.test(JSON.stringify(adds).replace(/materialSupplier/g, '')), JSON.stringify(adds).match(/.{20}(cost|price|total|margin).{10}/i));
  await click('open', { pwK: 'order' });
  ok('reopening shows the saved order, not a new one', S.lines.length === lines.length && S.lines.some((x) => x.store === 'Second Supply') && S.lines.some((x) => x.qty === 7), S.lines.slice(0, 2));
  S.lines.forEach((x) => { x.store = ''; });
  await click('save-order');
  ok('moving every line back closes the planned order left empty', Object.values(store).filter((o) => o.status === 'planned').length === 1 && Object.values(store).filter((o) => o.status === 'cancelled').length === 1);
  await click('open', { pwK: 'sheet' });
  type('sheet.notes', 'Tarp the hot tub'); type('sheet.access', 'Dog, gate 1');
  await click('save-sheet');
  const up = writes.filter((x) => x[0] === 'update').pop();
  ok('the crew sheet saves on the lead with the access notes', up[1] === 'leads/L1' && up[2].accessNotes === 'Dog, gate 1' && /Tarp the hot tub/.test(up[2].crewSheet.text) && up[2].crewSheet.estimateId === 'a', up);
  const later = JSON.parse(JSON.stringify(A)); later.signedPrice.at = AT + 9999; win._customerEstimates = [later];
  win.NBDSignedPaperwork.render();
  ok('a newer signature says the saved forms are older', /signed a newer version/.test(html()));
  win._customerEstimates = [estimate('u', 'jt_fr_asphalt_better', 'better')];
  win.NBDSignedPaperwork.render();
  ok('with nothing signed the panel is hidden', els.signedPaperwork.hidden === true);

  // J-124: a signed Economy roof names no shingle, so its order does.
  const eco = JSON.parse(JSON.stringify(A).replace(/RFG 240-GAF-HDZ/g, 'RFG 240-ARCH')); eco.id = 'eco';
  win.NBDRoofSystems = w.NBDRoofSystems;
  Object.keys(store).forEach((k) => delete store[k]); state.orders = []; writes.length = 0; win._customerEstimates = [eco]; lead.primaryEstimateId = 'eco';
  win.NBDSignedPaperwork.render(); await click('open', { pwK: 'order' });
  const at = S.lines.findIndex((x) => x.code === 'RFG 240-ARCH');
  await click('save-order');
  ok('an Economy order stops until its shingle is picked, and says which kind', at >= 0 && writes.length === 0 && /Pick an architectural shingle for Economy/.test(msg.textContent), [at, msg.textContent, S.lines.map((x) => x.code)]);
  ok('it offers a list with no TAMKO on it', /id="pwShingles"/.test(html()) && /list="pwShingles"/.test(html()) && !/TAMKO/.test((html().match(/<datalist id="pwShingles">[\s\S]*?<\/datalist>/) || [''])[0]));
  type('line.' + at + '.name', 'CertainTeed Landmark Pro, Moire Black');
  await click('save-order');
  const item = () => ((writes.filter((x) => x[2] && x[2].items).pop() || [])[2] || { items: [] }).items.find((i) => /Landmark|Oakridge|ProLam/.test(i.name)) || {};
  ok('Landmark Pro saves under its own code, not Landmark\'s', item().code === 'RFG 240-CT-LMP', item());
  await click('open', { pwK: 'order' });
  const again = S.lines.findIndex((x) => x.code === 'RFG 240-CT-LMP');
  type('line.' + again + '.name', 'Atlas ProLam');
  await click('save-order');
  ok('a line the catalog lacks does not keep the last one\'s code', item().name === 'Atlas ProLam' && item().code === 'RFG 240-ARCH', item());

  console.log('\n5. Around it');
  const js = PL.jobSheet({ lead, orders: state.orders, sub: null });
  ok('the job sheet carries the saved crew sheet and the ordered materials', /Scope: \nRoof: /.test(js) && /Tarp the hot tub/.test(js) && /Materials:\n- /.test(js) && /Access: Dog, gate 1/.test(js), js.slice(0, 300));
  ok('another job on the same customer does not get it', !/Tarp/.test(PL.jobSheet({ lead: Object.assign({}, lead, { activeJobId: 'j2' }), orders: [] })));
  ok('a job with no crew sheet reads as before', /Scope: Full tear-off/.test(PL.jobSheet({ lead: { scopeOfWork: 'Full tear-off' }, orders: [] })));
  const rules = read('firestore.rules').match(/function orderWriteOk[\s\S]*?\n {4}\}/)[0];
  ok('the order rules take these fields and still refuse prices', /'planned'/.test(rules) && /hasAny\(\['cost'/.test(rules) && !/hasOnly/.test(rules));
  const src = read('docs/pro/js/signed-paperwork.js') + read('docs/pro/js/material-supplier-settings.js');
  ok('no company\'s supplier is fixed in the code', !/qxo|beacon|gulf ?eagle|\bsrs\b/i.test(src));
  ok('the panel loads only when something is signed', /some\(R\.hasSignedPrice\)\) window\.ScriptLoader\.load\('\/pro\/js\/signed-paperwork\.js/.test(read('docs/pro/js/production.js')) && !/signed-paperwork/.test(read('docs/pro/customer.html')));

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  process.exit(fails.length ? 1 : 0);
})();
