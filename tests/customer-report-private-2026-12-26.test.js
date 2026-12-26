#!/usr/bin/env node
/**
 * Customer Report, the customer's copy (2026-12-26). The real export code in a
 * vm with a made-up customer: claim details, job and damage type, job value, crew, lead source,
 * office stages, estimate notes and unsigned estimates never print; the signed
 * estimate prints at its signed price. The footer carries no right-to-cancel
 * line, because the report is not an agreement.
 *
 * Run: node tests/customer-report-private-2026-12-26.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js', p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); } else { failed++; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

const BOOT = read('customer-bootstrap.module.js');
function cut(a, z) {
  const i = BOOT.indexOf(a);
  const j = BOOT.indexOf(z, i);
  if (i < 0 || j < 0) throw new Error('not found: ' + a);
  return BOOT.slice(i, j + z.length);
}
const at = (iso) => ({ toDate: () => new Date(iso), toMillis: () => Date.parse(iso) });
const LEAD = {
  id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example Lane, Testville, OH 45000',
  stage: 'materials_ordered', source: 'SECRETSOURCE', jobType: 'insurance', damageType: 'SECRETDAMAGE',
  insCarrier: 'SECRETCARRIER', claimNumber: 'SECRETCLAIM', claimStatus: 'SECRETSTATUS', deductibleOrOwedByHO: 2512, jobValue: 14999,
  crew: 'SECRETCREW', scheduledDate: '2026-12-10', scopeOfWork: 'Tear off and replace', createdAt: at('2026-11-02T15:00:00Z'),
  stageHistory: [['new', 'inspected'], ['inspected', 'claim_filed'], ['supplement_requested', 'supplement_approved'],
    ['supplement_approved', 'contract_signed'], ['contract_signed', 'custom_SECRETSTAGE'], ['contract_signed', 'collections']]
    .map(([from, to]) => ({ from, to, timestamp: '2026-11-20T16:00:00Z' })),
};
// Signed at $14,850, then re-priced: the customer signed 14,850.
const SIGNED = { id: 'E1', name: 'Standard roof', grandTotal: 15250, notes: 'SECRETNOTE', createdAt: at('2026-11-12T15:00:00Z'), signedPrice: { totalCents: 1485050, fields: { grandTotal: 14850.5 } } };
const ESIGNED = { id: 'E4', title: 'Gutters', total: 600, signatureStatus: 'signed', createdAt: at('2026-11-13T15:00:00Z') };
const UNSIGNED = [
  { id: 'E2', name: 'SECRETOPTION', grandTotal: 18900, notes: 'SECRETNOTE', createdAt: at('2026-11-12T15:00:00Z') },
  { id: 'E3', name: 'SECRETSENT', grandTotal: 17100, signatureStatus: 'sent', createdAt: at('2026-11-12T15:00:00Z') },
  { id: 'E5', name: 'SECRETDELETED', grandTotal: 16100, signatureStatus: 'signed', deleted: true, createdAt: at('2026-11-12T15:00:00Z') },
];

async function report(estimates, over, withoutRows) {
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const w = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, Date, URL, Promise, Intl, localStorage: store, sessionStorage: store,
    db: {}, auth: { currentUser: { uid: 'u1' } }, navigator: { userAgent: '' }, location: { href: '', origin: 'https://app.example' },
    collection: (_d, ...p) => ({ path: p.join('/') }), where: () => ({}), query: (c) => c, getDocs: async () => ({ docs: [] }), addEventListener() {},
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: { appendChild() {} }, readyState: 'complete' },
    _customerId: 'L1', _customerEstimates: estimates, _currentLead: Object.assign({}, LEAD, over), stageLabel: (k) => k,
  };
  w.window = w; w.self = w; w.globalThis = w;
  vm.createContext(w);
  (withoutRows ? [] : ['customer-estimate-rows.js']).concat(['company-profile.js', 'document-generator.js']).forEach((f) => vm.runInContext(read(f), w, { filename: f }));
  vm.runInContext('const _photoQueryScopes = () => []; const _cbNotify = (m) => { window.failed = m; };'
    + 'const _getEstimateDocsForLead = async () => window._customerEstimates.map((e) => ({ id: e.id, data: () => e }));'
    + 'const _stageHistoryRow = (h) => ({ time: new Date(h.timestamp), timeKnown: true });\n'
    + cut('const _REPORT_STAGES', '\n}\n') + cut('function _reportSignedEstimates', '\n}\n')
    + cut('window.exportCustomerPDF = async', '\n};\n') + cut('async function _gatherTimelineForReport', '\n}\n')
    + cut('function _reportEstimatePrice', '\n}\n') + cut('function _sortReportTimeline', '\n}\n'), w);
  let sent = null;
  w.NBDDocGen.generate = async (type, data) => { sent = [type, data]; };
  await w.exportCustomerPDF();
  if (!sent) throw new Error('no report: ' + w.failed);
  const payload = JSON.stringify(sent); // before getHTML adds the company profile
  const html = w.NBDDocGen.getHTML(sent[0], sent[1]);
  return { sent: payload, html, text: html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
}

(async () => {
  const r = await report([SIGNED, ESIGNED, ...UNSIGNED]);
  console.log('\nWhat never prints');
  const leaks = (r.text + r.sent).match(/SECRET\w*/g) || [];
  ok('no insurer, damage type, claim number or status, crew, lead source, note, unsigned estimate or custom stage', !leaks.length, [...new Set(leaks)].join(', '));
  ok('no job type: it says how the job is paid', !/insurance|Job type|Damage type/i.test(r.text + r.sent));
  ok('no deductible and no job value', !/Deductible|Job value|2,?512|14,?999/i.test(r.text + r.sent));
  ok('no unsigned, re-priced or deleted price, in the list or the timeline', !/18,?900|17,?100|16,?100|15,?250/.test(r.text + r.sent));
  ok('no right-to-cancel line: this report is not an agreement', !/right to cancel|Residential Finance/i.test(r.text), (r.text.match(/.{0,40}right to cancel.{0,60}/i) || [])[0]);
  ok('no claim, supplement or collections stage', !/claim_filed|supplement|collections/.test(r.text + r.sent));

  console.log('\nWhat still does');
  ok('the signed estimates, at the price signed', /Standard roof [^$]*\$14,850\.50/.test(r.text) && /Gutters [^$]*\$600/.test(r.text), r.text.slice(-500));
  ok('the timeline shows the same prices', /Estimate created \$14,850\.50/.test(r.text) && /Estimate created \$600/.test(r.text));
  ok('build day and scope', /Dec 10, 2026/.test(r.text) && /Tear off and replace/.test(r.text));
  ok('the job stages, without the claim stage it came from', /Stage: new → inspected/.test(r.text) && /Stage: contract_signed/.test(r.text) && /Stage materials_ordered/.test(r.text));

  ok('the footer never splits over two pages when printed', /@media print\{[\s\S]*?\.doc-ftr\{[^}]*break-inside:avoid/.test(r.html));

  console.log('\nNothing signed, a lost job, and no estimate helper');
  const none = await report(UNSIGNED, { stage: 'lost' });
  ok('no estimate section and no price anywhere', !/\$\d/.test(none.text) && !/Estimates/.test(none.text) && !/Estimate created/.test(none.text));
  ok('a lost job does not say so', !/\blost\b/i.test(none.text));
  const bare = await report([SIGNED, UNSIGNED[0]], null, true);
  ok('without customer-estimate-rows.js the signed price still prints', /Standard roof [^$]*\$14,850\.50/.test(bare.text) && !/SECRET/.test(bare.text), bare.text.slice(-300));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
