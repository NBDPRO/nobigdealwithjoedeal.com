/**
 * tests/soffit-overhang-width-2026-12-29.test.js: vinyl soffit is priced by its width.
 *
 * The catalog sells soffit by the foot of eave, so a 24 inch overhang cost the same
 * as a 12 inch one. The 16 and 24 inch lines are the 12 inch line times their width
 * (costScale), so a company prices vinyl soffit once. Every figure here is made up.
 *
 * Run: node tests/soffit-overhang-width-2026-12-29.test.js
 */
'use strict';
const world = require('./lib/estimate-world');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' (' + JSON.stringify(detail) + ')' : ''));
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

const w = world(true);
const X = w.NBD_XACT_CATALOG, JT = w.JobTemplates;
const xact = {}, buys = {};
w.NBDCatalogCosts = Object.assign({}, w.NBDCatalogCosts, { xactCost: (c) => xact[c] || null, buyCost: (c) => (xact[c] ? null : buys[c] || null) });
const WIDE = [['SFT VNL-V16', 'SFT VNL-V', 16 / 12], ['SFT VNL-V24', 'SFT VNL-V', 2], ['SFT VNL-S16', 'SFT VNL-S', 16 / 12], ['SFT VNL-S24', 'SFT VNL-S', 2]];
const scaled = (c, like, k) => near(X.find(c).materialCost, X.find(like).materialCost * k) && near(X.find(c).laborCost, X.find(like).laborCost * k);

console.log('\n1. The width carries the cost');
ok('from the starter figures', WIDE.every(([c, like, k]) => scaled(c, like, k)));
xact['SFT VNL-V'] = { materialCost: 3, laborCost: 6 };
ok('from the company\'s own 12 inch cost', X.find('SFT VNL-V16').materialCost === 4 && X.find('SFT VNL-V16').laborCost === 8 && X.find('SFT VNL-V24').laborCost === 12);
xact['SFT VNL-V24'] = { materialCost: 5, laborCost: 7 };
ok('a company\'s own cost for the wide line is used as typed', X.find('SFT VNL-V24').materialCost === 5 && X.find('SFT VNL-V24').laborCost === 7);
delete xact['SFT VNL-V24']; delete xact['SFT VNL-V'];
buys['SFT VNL-V'] = 1.5;
ok('what the company pays follows the width too', X.find('SFT VNL-V24').buyCost === 3 && X.find('SFT VNL-V').buyCost === 1.5);
delete buys['SFT VNL-V'];
ok('a line with no width of its own is unchanged', X.items.filter((i) => i.costLike && !i.costScale).every((i) => i.materialCost === X.byCode[i.costLike].materialCost));

console.log('\n2. The soffit jobs');
const line = (id, idx, brandCode) => {
  const r = JT.resolveSelection([{ templateId: id, itemChoices: { [idx]: { include: true, brandCode } } }], { jobMode: 'cash' });
  return r.totals.lines.find((l) => l.code === brandCode);
};
[['jt_sf_soffit_panel_repair', 1], ['jt_sf_soffit_replacement_vented', 1], ['jt_sf_pest_closure_screening', 4]].forEach(([id, i]) => {
  const at = ['SFT VNL-V', 'SFT VNL-V16', 'SFT VNL-V24'].map((c) => line(id, i, c));
  ok(id + ' offers all three widths, same feet, price by the width',
    at.every(Boolean) && at[1].quantity === at[0].quantity && near(at[1].retailPerUnit, at[0].retailPerUnit * 16 / 12) && near(at[2].retailPerUnit, at[0].retailPerUnit * 2), at.map((l) => l && l.retailPerUnit));
  const item = JT.get(id).items[i];
  ok(id + ' keeps the line it starts with', ['SFT VNL-V', 'SFT AL-VC'].includes(item.code));
  ok(id + ' names each vinyl width', item.brandOptions.filter((o) => /VNL/.test(o.code)).every((o) => o.label.includes((/\d+$/.exec(o.code) || ['12'])[0] + ' in overhang')));
});
ok('no note still tells the rep to raise the feet for a wide overhang', !JT.list().some((t) => /qty for wider overhangs|qtys together for wider/.test(t.scopeNotes || '')));

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
process.exit(fails.length ? 1 : 0);
