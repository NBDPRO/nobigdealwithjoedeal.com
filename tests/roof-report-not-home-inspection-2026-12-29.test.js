#!/usr/bin/env node
/**
 * A roofing contractor's paper never calls itself a home inspection, and
 * nobody on it is titled "Inspector" or "Assessor" (2026-12-29).
 *
 * The printed homeowner report was headed "Home Inspection Report". Joe is a
 * roofer, not a licensed home inspector. The same report as a server PDF was
 * already "Roof Condition Report", so the page now carries that name too.
 * Each block renders the real paper and reads the words a customer sees.
 *
 * Run: node tests/roof-report-not-home-inspection-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs/pro/js');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + String(detail).slice(0, 400) : '')); }
}
const seen = (h) => String(h).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
// "This roof inspection report was prepared by a roofing contractor" is the fine print (Lincoln, 2026-12-29).
const TITLES = /home inspection report|(?<!roof )inspection report|\binspector\b|\bassessor\b/i;

function load(brand, files) {
  const win = { _brand: () => brand, _leads: [{ id: 'L1', name: 'Pat Sample', address: '1 Test St' }], addEventListener() {} };
  win.window = win;
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const sb = {
    window: win, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el() },
  };
  vm.createContext(sb);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), sb, { filename: f });
  return win;
}
const DOCS = ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js', 'claim-wording-filter.js',
  'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js'];
const NBD = { legalName: 'No Big Deal Home Solutions', colors: {}, contact: {} };
const OAKS = { legalName: 'Oaks Roofing', seal: 'OAKS', colors: {}, contact: {}, notPlatform: true };

for (const [who, brand] of [['NBD', NBD], ['another company', OAKS]]) {
  console.log('\n' + who + ': printed reports');
  const DG = load(brand, DOCS).NBDDocGen;
  const seeds = DG.DOCUMENT_TYPES.inspectionHomeowner.defaultSigners;
  const base = { homeownerName: 'Pat Sample', address: '1 Test St' };
  const papers = {
    'homeowner report': DG.getHTML('inspectionHomeowner', Object.assign({ overallDescription: 'Granule loss on the south slope.' }, base)),
    'homeowner report with signers': DG.getHTML('inspectionHomeowner', Object.assign({ signers: seeds }, base)),
    'insurance report': DG.getHTML('inspectionInsurance', Object.assign({ claimNumber: 'C-1', damageNotes: 'Creased shingles on the west slope.' }, base)),
  };
  for (const [name, h] of Object.entries(papers)) {
    const t = seen(h);
    ok(name + ' renders (positive control)', t.length > 200 && /1 Test St/.test(t), t);
    ok(name + ': no "Inspection Report", "Inspector" or "Assessor"', !TITLES.test(t), (t.match(TITLES) || [])[0]);
  }
  ok('homeowner report is titled "Roof Condition Report"', /class="document-title">Roof Condition Report</.test(papers['homeowner report']));
  const ins = seen(papers['insurance report']);
  ok('insurance report states what was observed, certifies nothing, and leaves the claim to the insurer', /Contractor Statement/.test(ins) && /The insurer decides coverage and the outcome of any claim\./.test(ins) && !/certif/i.test(ins) && !/Damage Report|Damage Assessment/.test(ins), ins);
  ok('the printed homeowner report says it is not a home inspection', /It is not a home inspection, a warranty or a guarantee\./.test(seen(papers['homeowner report'])));
  const named = (type) => seen(DG.getHTML(type, Object.assign({ inspectorName: 'Sam <b>Rep' }, base)));
  ok('both papers name who checked the roof, escaped, only when it was filled in', ['inspectionHomeowner', 'inspectionInsurance'].every((t) => /Checked by: Sam &lt;b&gt;Rep/.test(named(t))) && !/Checked by:/.test(seen(papers['homeowner report'])) && !/Checked by:/.test(ins), named('inspectionHomeowner').slice(-400));
  ok('another company never signs as NBD', brand === NBD || !/Jonathan Deal|No Big Deal/.test(papers['homeowner report with signers']));
}

console.log('\nsaved roof reports');
for (const [who, brand] of [['NBD', NBD], ['another company', OAKS]]) {
  const E = load(brand, ['claim-wording-filter.js', 'inspection-report-engine.js']).InspectionReportEngine;
  for (const id of ['full-inspection', 'storm-damage', 'supplement', 'completion']) {
    const t = seen(E.generateReport('L1', id, { inspectorName: 'Sam Rep', notes: 'Seen from the ladder.', stormType: 'Hail' }));
    ok(who + ' ' + id + ' renders (positive control)', t.length > 200, t);
    ok(who + ' ' + id + ': no "Inspection Report", "Inspector" or "Assessor"', !TITLES.test(t), (t.match(TITLES) || [])[0]);
  }
  const full = seen(E.generateReport('L1', 'full-inspection', { inspectorName: 'Sam Rep' }));
  ok(who + ': the full report says it is not a home inspection', /It is not a home inspection, a warranty or a guarantee\./.test(full));
  const storm = seen(E.generateReport('L1', 'storm-damage', { inspectorName: 'Sam Rep', stormType: 'Hail', roofDamage: { found: true } }));
  ok(who + ': the storm report is observations, ends on the contractor statement, and leaves filing to the homeowner', /Roof Storm Observations/.test(storm) && !/Storm Damage Assessment/i.test(storm) && /not an insurance determination/.test(storm) && /whether to file a claim is the homeowner/.test(storm), storm.slice(-500));
  const p = E._buildInspectionPayload({ leadId: 'L1', data: {} });
  ok(who + ': PDF cover names a roofing contractor, not an inspector', /^Roofing contractor · /.test(p.preparedBy.role) && !/inspector/i.test(JSON.stringify([p.preparedBy, p.inspectorName, p.projectMeta])), JSON.stringify(p.preparedBy));
}

console.log('\nthe free public-record roof report');
{
  const src = fs.readFileSync(path.join(JS, 'roof-report.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('says a roof check records what can be seen, not that it confirms storm damage', /record the visible condition of your roof/.test(src) && !/know for sure|confirm whether/.test(src));
  ok('offers a roof check, and names no inspector or inspection', /Free Roof Check/.test(src) && !/inspect(ion|or)/i.test(src), (src.match(/.{30}inspect(ion|or).{30}/i) || [])[0]);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
