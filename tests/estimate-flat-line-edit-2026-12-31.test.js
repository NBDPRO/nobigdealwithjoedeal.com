/**
 * tests/estimate-flat-line-edit-2026-12-31.test.js — J-146 (items 7 and 8).
 * Every name, price and job is made up.
 *
 *   7. The words on a flat-price line could only be changed by removing the
 *      line and typing it again. They are edited in the row now, on a line in
 *      the total, an option or an add-on, and no price moves.
 *   8. A line at $0 was refused. A plain line takes 0 now and prints
 *      "Included". An option or an add-on still needs a price.
 *
 * Zero deps. Run: node tests/estimate-flat-line-edit-2026-12-31.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('Flat-price lines: edit the words, and a line that is included (J-146)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

function builder() {
  const W = world(true), byId = {};
  W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() { this.children = []; }, insertBefore: (n) => n, after() {}, contains: () => true,
    appendChild(c) { this.children.push(c); return c; }, scrollIntoView() {} }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  const V2 = W.EstimateV2UI;
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  V2.getState().noSalesTax = true;   // the rep's tick: these amounts are the prices as typed
  const est = () => V2._test.effectiveEstimate();
  // Type into the open row editor and press Save, through the builder's own code.
  const edit = (code, text) => {
    V2._test.openRowEditor(code, 'desc');
    byId.v2RowEditInput.value = text;
    V2._test.commitRowEditor('apply');
  };
  return { W, V2, byId, st: () => V2.getState(), est, edit, EF: W.EstimateFinalization, save: () => copy(V2._test.buildSavePayload(est(), V2.getState())) };
}
const META = { customer: { name: 'Pat Sample', address: '100 Example St, Dayton, OH 45402' }, estimate: { number: 'T-1', date: '2026-12-31' } };

// ── 7. the words ───────────────────────────────────────────────────────────
{
  const b = builder();
  b.V2.addCustomLine({ desc: 'Two new windws', amount: '3400', cost: '2000' });
  const code = b.st().passThru[0].code, list = () => b.byId.v2scopeList.innerHTML;
  ok('a flat-price line has an edit button of its own', /data-action="edit-desc"/.test(list()));
  b.V2._test.openRowEditor(code, 'desc');
  ok('it opens in the row, with the words as they are', /<textarea id="v2RowEditInput"[^>]*>Two new windws<\/textarea>/.test(list()), list().slice(0, 900));
  b.edit(code, '  Two new   windows, "front" & <side> ');
  ok('saved, tidied, at the same price and cost', b.est().lines[0].name === 'Two new windows, "front" & <side>' && b.est().total === 3400 && b.st().passThru[0].cost === 2000 && !/v2RowEditInput/.test(list()), b.est().lines[0]);
  b.V2._test.openRowEditor(code, 'desc');
  ok('typed marks are text in the editor, never markup', list().indexOf('&lt;side&gt;</textarea>') !== -1);
  b.edit(code, '   ');
  ok('blank words are refused, and the line stays', b.est().lines[0].name === 'Two new windows, "front" & <side>' && /To take the line off, use ×\./.test(list()));
  b.V2._test.closeRowEditor();

  b.V2.addCustomLine({ desc: 'Vinyl', amount: '500', pick: true });
  b.V2.addCustomLine({ desc: 'Wood', amount: '900', pick: true });
  b.V2.addCustomLine({ desc: 'Paint', amount: '90', optional: true });
  const before = b.est().total;
  const other = b.st().optionalLines.find((o) => o.option).code, add = b.st().optionalLines.find((o) => !o.option).code;
  b.edit(other, 'Wood, primed'); b.edit(add, 'Paint the trim');
  ok('an option and an add-on that are not in the total are edited too', b.est().quoteOptions[1].name === 'Wood, primed' && b.est().optionalLines[0].name === 'Paint the trim' && b.est().total === before, [b.est().quoteOptions, b.est().optionalLines]);
}
{
  // A reopened estimate keeps its saved numbers when only the words change.
  const b = builder();
  b.V2.loadPreset('small-repair');
  b.V2.addCustomLine({ desc: 'Vinyl', amount: '500', pick: true });
  b.V2.addCustomLine({ desc: 'Wood', amount: '900', pick: true });
  const doc = Object.assign({ id: 'e1' }, b.save());
  doc.grandTotal += 11; doc.tax += 11;   // priced under other settings: a re-price would lose this
  b.W._estimates = [copy(doc)];
  ok('control: it reopens and replays its own total', b.V2._test.rehydrateFromSaved('e1') !== false && Math.abs(b.est().total - doc.grandTotal) < 0.005, [b.est().total, doc.grandTotal]);
  const picked = b.st().passThru.find((p) => p.option);
  b.edit(picked.code, 'Vinyl, white');
  b.V2.setOptionName(picked.code, 'Front windows');
  const p = b.save();
  ok('the new words and name are on it, at the same saved total', Math.abs(p.grandTotal - doc.grandTotal) < 0.005 && p.rows.some((r) => r.desc === 'Front windows: Vinyl, white') && p.quoteOptions[0].name === 'Vinyl, white' && p.quoteOptions[0].label === 'Front windows', [p.grandTotal, p.quoteOptions]);
}

// ── 8. a line at $0 ────────────────────────────────────────────────────────
{
  const b = builder(), V2 = b.V2;
  V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
  ok('a plain line takes 0, however it is typed', ['0', '$0', '0.00'].every((a, i) => V2.addCustomLine({ desc: 'Included ' + i, amount: a })) && b.est().lines.length === 4 && b.est().total === 3400, b.est().lines);
  ok('a blank price, a negative one and words are still refused', ['', '-5', 'free', null].every((a) => V2.addCustomLine({ desc: 'x', amount: a }) === false));
  ok('an option or an add-on still needs a price', !V2.addCustomLine({ desc: 'x', amount: '0', pick: true }) && !V2.addCustomLine({ desc: 'x', amount: '0', optional: true }));
  b.st().passThru = b.st().passThru.slice(0, 2);
  b.st().passThru[1].desc = 'Haul away the old windows';
  b.st().passThru[0].cost = 2000;
  ok('it does not hide the margin for want of a cost', b.est().hardCost === 0, b.est().hardCost);
  const names = b.EF.formatEstimate(b.est(), 'retail-quote', META).html, priced = b.EF.formatEstimate(b.est(), 'insurance-scope', META).html;
  ok('the Customer Total copy names it', names.indexOf('Haul away the old windows') !== -1);
  const row = priced.split('<tr').find((r) => /Haul away/.test(r)) || '';
  ok('the itemized copy says Included, never a dash or $0', /<strong>Included<\/strong>/.test(row) && !/\$0/.test(row), row);

  const doc = Object.assign({ id: 'e2' }, b.save());
  b.W._estimates = [copy(doc)];
  ok('saved and reopened: still there, still $0', V2._test.rehydrateFromSaved('e2') !== false && b.est().lines.length === 2 && b.st().passThru[1].amount === 0 && b.save().grandTotal === 3400, b.st().passThru);
  const { jsPDF } = require(path.join(__dirname, '../docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const PDF = require('../docs/pro/js/customer-estimate-pdf.js');
  const j = new jsPDF('p', 'mm', 'letter');
  PDF.draw(j, doc, { lead: { firstName: 'Pat', lastName: 'Sample' }, brand: { legalName: 'No Big Deal Home Solutions' }, rows: require('../docs/pro/js/customer-estimate-rows.js') });
  const words = [...Buffer.from(j.output('arraybuffer')).toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1]).join(' ');
  ok('the customer page\'s PDF says Included too', /Included/.test(words) && !/\$0\.00/.test(words) && /\$3,400\.00/.test(words), words);
}
t.done();
