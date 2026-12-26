/**
 * new-job-templates-2026-12-26.test.js (J-056, Joe "Build all four")
 *
 * Seven job templates that were missing: whole-house siding, detached garage
 * reroof, EPDM flat roof, metal roof repair, decking only, gutter tear-off and
 * drywall leak repair. No price is published with them: a line is priced by the
 * catalog, by the company's tier rates, by the same work in another template
 * (custom.priceLike) or not at all until the owner sets it.
 *
 * Run: node tests/new-job-templates-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let pass = 0; let fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got))); }
}
const FILES = ['estimate-config.js', 'deposit-rule.js', 'estimate-catalog-xactimate.js', 'estimate-labor-catalog.js', 'estimate-logic-engine.js',
  'roof-systems.js', 'estimate-builder-v2.js', 'job-templates-data.js', 'job-templates.js'];
function boot(book) {
  const store = {};
  const win = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, CustomEvent: function () {} };
  if (book) win.NBDCatalogCosts = { jobItem: (k) => (book.cost && book.cost[k]) || null, jobRetail: (k) => (book.retail && k in book.retail ? book.retail[k] : null) };
  win.window = win; win.globalThis = win; win.console = { log() {}, warn() {}, error() {}, info() {} };
  win.document = { addEventListener() {}, getElementById: () => null, querySelector: () => null, readyState: 'complete' };
  vm.createContext(win);
  FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), win, { filename: f }));
  return win;
}
const NEW = ['jt_ex_siding_whole_house', 'jt_fr_garage', 'jt_sp_epdm_flat_full', 'jt_sp_metal_repair', 'jt_rr_decking_only', 'jt_gr_tearoff_only', 'jt_in_drywall_leak'];
const bare = boot(null);
const T = bare.NBD_JOB_TEMPLATES;
const by = (id) => T.find((t) => t.id === id);
const lines = (JT, id, opts) => JT.resolveSelection([{ templateId: id }], opts || {});
const unpriced = (r) => r.lines.filter((l) => l.costUnset && l.fixedRetail == null).map((l) => l.name);

console.log('\n1. The seven are in the library, with nothing private in them');
ok('all seven load', NEW.every(by), NEW.filter((id) => !by(id)));
ok('the interior category has a label', bare.JobTemplates.categories().interior.label === 'Interior Repairs');
const raw = JSON.stringify(NEW.map(by));
ok('no cost, no fixed price and no dollar figure is published', !/materialCost|laborCost|fixedRetail|\$\s?\d/.test(raw), (raw.match(/.{30}(materialCost|laborCost|fixedRetail|\$\s?\d).{20}/) || [])[0]);
const roofCodes = NEW.flatMap((id) => by(id).items).flatMap((i) => [i.code].concat((i.brandOptions || []).map((b) => b.code))).filter((c) => /^RFG 240-/.test(c || ''));
ok('shingles offered are lines NBD sells', roofCodes.length > 0 && roofCodes.every((c) => bare.NBDRoofSystems.offered(c)), roofCodes);

console.log('\n2. priceLike: the same work sold in another size');
const KEY = (id, i) => bare.JobTemplates.jtCostKey(id, i);
T.forEach((t) => (t.items || []).forEach((it, i) => {
  if (!it.custom || !it.custom.priceLike) return;
  const [id, n] = it.custom.priceLike.split(':');
  const src = by(id) && by(id).items[Number(n)];
  if (!(src && src.custom && src.custom.unit === it.custom.unit && !src.custom.priceLike)) ok(t.id + ' item ' + i + ' points at a real line in the same unit', false, it.custom.priceLike);
}));
const src = KEY('jt_ex_siding_replace_elevation', 3), own = KEY('jt_ex_siding_whole_house', 3);
const panels = (book) => boot(book).JobTemplates.resolveSelection([{ templateId: 'jt_ex_siding_whole_house' }], {}).lines.find((l) => l.name === 'Vinyl siding panels (D4)');
ok('with no price anywhere the line says so', panels(null).costUnset === true);
ok('it uses the one-elevation line price', (() => { const l = panels({ cost: { [src]: { materialCost: 2, laborCost: 3 } } }); return !l.costUnset && l.materialCostPerUnit === 2 && l.laborCostPerUnit === 3; })());
ok('a customer price set on the one-elevation line carries over too', panels({ retail: { [src]: 9 } }).fixedRetail === 9);
ok('its own price wins', (() => { const l = panels({ cost: { [src]: { materialCost: 2, laborCost: 3 }, [own]: { materialCost: 4, laborCost: 5 } }, retail: { [src]: 9 } }); return l.materialCostPerUnit === 4 && l.fixedRetail == null; })());
ok('its own $0 customer price wins', panels({ retail: { [src]: 9, [own]: 0 } }).fixedRetail === 0);
ok('a line without priceLike is untouched', boot({ cost: { [src]: { materialCost: 2, laborCost: 3 } } }).JobTemplates.resolveSelection([{ templateId: 'jt_ex_siding_replace_elevation' }], {}).lines.find((l) => l.name === 'Vinyl siding panels (D4)').materialCostPerUnit === 2);

console.log('\n3. What still needs a price');
const book = { cost: {} };
T.forEach((t) => { if (NEW.indexOf(t.id) === -1) (t.items || []).forEach((it, i) => { if (it.custom) book.cost[KEY(t.id, i)] = { materialCost: 1, laborCost: 1 }; }); });
const priced = boot(book).JobTemplates;
const open = {}; NEW.forEach((id) => { const u = unpriced(lines(priced, id)); if (u.length) open[id] = u; });
ok('with today\'s lines priced, only two lines have no price', JSON.stringify(open) === JSON.stringify({
  jt_sp_epdm_flat_full: ['EPDM rubber roof, 60 mil, installed'], jt_gr_tearoff_only: ['Remove existing gutters and downspouts'] }), open);
ok('the others total more than zero', NEW.filter((id) => !open[id]).every((id) => lines(priced, id).totals.total > 0));

console.log('\n4. The garage prices like the other roofs');
const g = lines(priced, 'jt_fr_garage');
ok('one package line at the company\'s tier rate, scope included', g.perSq && g.lines.filter((l) => /^JT PKG-/.test(l.code)).length === 1);
ok('it opens on Standard', g.perSq.tier === 'good', g.perSq && g.perSq.tier);
ok('no vent, chimney or pipe boot line', !by('jt_fr_garage').items.some((i) => /VNT|CHIM|PIPE/.test(i.code || '')));

console.log('\n5. Customer wording');
NEW.forEach((id) => { const t = by(id); const txt = [t.name, t.description].concat(t.items.filter((i) => i.custom).map((i) => i.custom.name + ' ' + i.custom.desc)).join(' ');
  if (/match|warrant|guarantee|licensed|insurance|inspection|lifetime/i.test(txt)) ok(id + ' has no warranty, claim or matching words', false, txt); });
const xc = bare.NBD_XACT_CATALOG;
ok('the two ceiling lines no longer say "match" on a quote', !/match/i.test(xc.find('INT CLG-P').name + xc.find('INT TEX').name));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
