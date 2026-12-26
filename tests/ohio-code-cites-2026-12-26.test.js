/**
 * tests/ohio-code-cites-2026-12-26.test.js: Ohio code cites on the price lines (J-060).
 *
 * About 118 lines cited "OBC", the Ohio Building Code, which is for commercial
 * buildings. Houses fall under the Residential Code of Ohio (RCO, rule 4101:8).
 * Each section was read in the state's rule before it was kept, and pinned here:
 *   1. a house line cites only an RCO section that was read;
 *   2. the sentence beside it names no state's section, because the same
 *      sentence prints on a Kentucky scope;
 *   3. the lines whose section was wrong now cite the right one, or none;
 *   4. Kentucky cites Lincoln read as wrong are right now, or gone;
 *   5. each paper names one state's code, and none when the state is unknown;
 *   6. an Ohio scope saved with the old cites prints as it did.
 *
 * Run: node tests/ohio-code-cites-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ': ' + detail : ''));
}
const window = {}; window.window = window;
const box = vm.createContext({ window, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
['estimate-catalog-xactimate.js', 'ky-insurance-law.js', 'estimate-finalization.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), box, { filename: f }));
const CAT = window.NBD_XACT_CATALOG;
const refs = (code) => (CAT.find(code) || {}).codeRefs || {};

// Read in the state's rule 4101:8 (effective July 1, 2019), 2026-12-26.
const READ = {
  'R105': 'approvals', 'R108': 'inspections', 'R302.11': 'fireblocking', 'R802': 'wood roof framing', 'R802.11': 'roof tie-down',
  'R803': 'roof sheathing', 'R806': 'roof ventilation', 'R806.5': 'unvented attics', 'R903.2': 'flashing', 'R903.2.1': 'where flashing goes, with the kickout', 'R903.3': 'coping',
  'R905.1': 'roof coverings, by the maker\'s instructions', 'R905.1.1': 'underlayment', 'R905.1.2': 'ice barriers', 'R905.2': 'asphalt shingles',
  'R905.2.5': 'nails', 'R905.2.6': 'nails per shingle', 'R905.3': 'clay and concrete tile',
  'R905.5': 'mineral-surfaced roll roofing', 'R905.6': 'slate', 'R905.7': 'wood shingles', 'R905.8': 'wood shakes', 'R905.10': 'metal panels',
  'R905.11': 'modified bitumen', 'R905.12': 'thermoset single-ply (EPDM)', 'R905.13': 'thermoplastic single-ply (TPO)',
  'R1003.9.1': 'chimney caps', 'R1003.20': 'chimney crickets'
};

console.log('\n1. House lines cite the residential code');
{
  const cited = CAT.items.filter((i) => i.codeRefs && i.codeRefs.oh);
  const house = cited.filter((i) => i.code !== 'PRM COM' && !/^OSHA/.test(i.codeRefs.oh));
  ok('over a hundred lines carry an Ohio section', house.length > 100, house.length);
  const bad = house.filter((i) => !/^RCO R/.test(i.codeRefs.oh) || !READ[i.codeRefs.oh.slice(4)]);
  ok('every one is an RCO section that was read', bad.length === 0, bad.map((i) => i.code + ' ' + i.codeRefs.oh).join('; '));
  ok('the commercial permit keeps the commercial code', refs('PRM COM').oh === 'OBC 105');
}

console.log('\n2. The sentences name no state\'s section');
{
  const bad = CAT.items.filter((i) => /\b(OBC|RCO|OEC|KRC|IRC)\b/.test((i.reason || '') + ' ' + (i.desc || '')));
  ok('no reason or description does', bad.length === 0, bad.map((i) => i.code).join(', '));
}

console.log('\n3. The wrong sections');
{
  const want = {
    'RFG CEDAR-SHK': 'R905.8', 'RFG CEDAR-SHG': 'R905.7', 'RFG TPO 60': 'R905.13', 'RFG MOD-BIT': 'R905.11', 'RFG METAL-STN': 'R905.1',
    'RFG SLATE-SYN': 'R905.1', 'RFG IWS-FC': 'R905.1.1', 'RFG IWS-TAMKO-FC': 'R905.1.1', 'RFG KICK': 'R903.2.1', 'CUP KICK': 'R903.2.1', 'RFG PARAP': 'R903.3',
    'CUP FNR': 'R905.2.6', 'PRM INS': 'R108', 'SPC CHM-CR': 'R1003.9.1', 'RFG VB-SYN': 'R806.5'
  };
  Object.keys(want).forEach((c) => ok(c + ' cites ' + want[c] + ' (' + READ[want[c]] + ')', refs(c).oh === 'RCO ' + want[c], JSON.stringify(refs(c))));
  ['LAB ADR-SS', 'CUP RB', 'SPC CHM-C', 'RFG IWS-HT'].forEach((c) => ok(c + ' cites no Ohio section', CAT.find(c) && !refs(c).oh, JSON.stringify(refs(c))));
  // "required" beside a cite prints the CODE mark. The code does not ask for these.
  ['RFG 240-GAF-NS', 'RFG 240-TAMKO-HERITAGE', 'RFG CLIPS', 'CUP HC', 'CUP FNR', 'RFG SYN-HT', 'RFG IWS-HT'].forEach((c) =>
    ok(c + ' is not called required', !/required/i.test(CAT.find(c).reason), CAT.find(c).reason));
}

console.log('\n4. Kentucky, and the paper');
{
  const ky2 = { 'RFG CEDAR-SHK': 'KRC R905.8', 'RFG CEDAR-SHG': 'KRC R905.7', 'RFG TPO 60': 'KRC R905.13', 'RFG MOD-BIT': 'KRC R905.11', 'CUP FNR': 'KRC R905.2.6', 'RFG KICK': 'KRC R903.2.1', 'CUP KICK': 'KRC R903.2.1', 'PRM INS': 'KRC R109', 'LAB ADR-SS': undefined, 'SPC CHM-CR': undefined };
  Object.keys(ky2).forEach((c) => ok(c + ' in Kentucky: ' + (ky2[c] || 'no section'), refs(c).ky === ky2[c], refs(c).ky));
  ok('no line promises an insurance discount', CAT.items.every((i) => !/discount/i.test((i.reason || '') + ' ' + (i.desc || ''))));
  const paper = (lines, address) => window.EstimateFinalization.formatInsuranceScope({ lines, total: 1, mode: 'insurance' }, { customer: { name: 'Pat', address }, claim: {}, estimate: {} }).html;
  const now = ['RFG IWS', 'RFG 240-GAF-NS', 'CUP KICK'].map((c) => Object.assign({ quantity: 1 }, CAT.find(c)));
  const oh = paper(now, '1 Main St, Cincinnati, OH 45202'), ky = paper(now, '1 Main St, Covington, KY 41011');
  ok('a new Ohio scope names the residential code, and no other', /OH RCO R905\.1\.2/.test(oh) && !/OBC|KRC|IRC/.test(oh) && /cite the Residential Code of Ohio \(RCO\) where/.test(oh));
  ok('a Kentucky scope names Kentucky\'s, and no other', /KY KRC R903\.2\.1/.test(ky) && !/OBC|RCO|IRC/.test(ky) && /cite the Kentucky Residential Code \(KRC\) where/.test(ky));
  const none = paper(now, '');
  ok('with no state in the address: no section, no CODE mark, no summary, no code line in the terms', !/OBC|RCO|KRC|IRC|code-req"|Justification Summary|Code-required items/.test(none), (none.match(/OBC|RCO|KRC|IRC|code-req"|Justification Summary|Code-required items/) || [])[0]);
  const indiana = paper(now, '1 Main St, Lawrenceburg, IN 47025');
  ok('a scope for another state prints no section and no CODE mark', !/OBC|RCO|KRC|IRC|code-req"/.test(indiana));
  ok('only an Ohio scope says Ohio requires the eave ice and water', /Required at the eaves by Ohio/.test(oh) && ![ky, none, indiana].some((p) => /Required at the eaves by Ohio/.test(p)) && [ky, none, indiana].every((p) => /Ice and water shield at the eaves and valleys\./.test(p)));
  ok('no sentence says matches or matching', CAT.items.every((i) => !/match(es|ing)/i.test(i.reason || '')), CAT.items.filter((i) => /match(es|ing)/i.test(i.reason || '')).map((i) => i.code).join());
  ok('a commercial Ohio permit names the building code', /cite the Ohio Building Code \(OBC\) where/.test(paper([Object.assign({ quantity: 1 }, CAT.find('PRM COM'))], '1 Main St, Cincinnati, OH 45202')));
  const old = now.map((l) => Object.assign({}, l, { codeRefs: Object.assign({}, l.codeRefs, { oh: 'OBC R905.2' }), reason: 'Laminated asphalt shingles required per OBC R905.2.' }));
  const was = paper(old, '1 Main St, Cincinnati, OH 45202');
  ok('a scope saved with the old cites prints as it did', /OH OBC R905\.2/.test(was) && /required per OBC R905\.2\./.test(was) && !/RCO/.test(was) && /cite Ohio Residential Code \(OBC\), Kentucky/.test(was));
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.error('FAILED: ' + fails.join(' | ')); process.exit(1); }
