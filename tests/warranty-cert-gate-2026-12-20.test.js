#!/usr/bin/env node
/**
 * warranty-cert-gate-2026-12-20.test.js — "Warranty Cert Filed" at Closed is
 * required only when the job carries a warranty (Jo's rule, Board spec
 * 2026-12-20, linked to J-037).
 *
 * THE BUG THIS LOCKS: every insurance / cash / finance job needed a filed
 * warranty certificate to reach Closed, but most repairs carry no warranty,
 * and warranty-cert.js refuses to make a certificate for an estimate with no
 * workmanship warranty. A paid-in-full repair could never close.
 *
 * Positive and negative controls: a full replacement, a roof tier, a siding
 * package, gutters (job-type years), a ticked repair box and an extended
 * manufacturer warranty still need the certificate; an unticked repair, a
 * quick quote and a job with no estimate do not; service and warranty jobs
 * never did. Real customer-estimate-rows.js reads the estimates.
 *
 * Run: node tests/warranty-cert-gate-2026-12-20.test.js   (no deps, no DOM)
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}

// crm-stages.js is an ES module: strip-and-vm, as crm-required-fields.test.js.
let src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/crm-stages.js'), 'utf8');
src = src.replace(/export\s+function\s+/g, 'function ').replace(/export\s+const\s+/g, 'const ');
src += '\nthis.__out = { S, missingRequiredFields, warrantyCertRequired, estimateCarriesWarranty, warrantyEstimateFor };';
const win = {};
const sandbox = { console, window: win };
vm.runInNewContext(src, sandbox, { filename: 'crm-stages.js' });
const { S, missingRequiredFields, warrantyCertRequired, estimateCarriesWarranty, warrantyEstimateFor } = sandbox.__out;

const ROWS = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const ctx = (estimates) => ({ estimates, rows: ROWS });
const closing = (lead, estimates) => missingRequiredFields({ ...lead, stage: S.CLOSED }, ctx(estimates || []));
const needsCert = (lead, estimates) => closing(lead, estimates).includes('warrantyCertFiledAt');

console.log('\nwarranty certificate at Closed — only when the job carries a warranty\n');

ok('surface exported', typeof warrantyCertRequired === 'function' && typeof estimateCarriesWarranty === 'function');
ok('published for plain scripts (job-closeout.js)', typeof win.warrantyCertRequired === 'function');

// ── the bug: paid repairs could not close ─────────────────────────────────
console.log('\n  repairs and small jobs close without a certificate');
ok('cash job with no estimate: no certificate', !needsCert({ id: 'L1', jobType: 'cash' }));
ok('finance job with no estimate: no certificate', !needsCert({ id: 'L1', jobType: 'finance' }));
ok('insurance job with no estimate: only the COC is asked',
  JSON.stringify(closing({ id: 'L1', jobType: 'insurance' })) === JSON.stringify(['cocFiledAt']));
ok('cash repair sub-type: no certificate', !needsCert({ id: 'L1', jobType: 'cash', subType: 'repair' }));

const repairUnticked = { id: 'E1', leadId: 'L1', workKind: 'repair', repairWarranty: false, grandTotal: 750 };
ok('repair estimate with the warranty box unticked: no certificate', !needsCert({ id: 'L1', jobType: 'cash' }, [repairUnticked]));

const quick = { id: 'E2', leadId: 'L1', type: 'quick_quote', source: 'quick_quote', lineItems: [{ description: 'Soffit and box', qty: 1 }] };
ok('quick quote (no tier, no warranty): no certificate', !needsCert({ id: 'L1', jobType: 'cash' }, [quick]));

const tplRepair = { id: 'E3', leadId: 'L1', builder: 'template', sourceTemplates: ['jt_repair_x'], warrantyKind: 'repair', repairWarranty: false, tierApplies: false };
ok('job-template repair, box unticked: no certificate', !needsCert({ id: 'L1', jobType: 'cash' }, [tplRepair]));

// ── warranties still need the certificate (negative controls) ─────────────
console.log('\n  a job that carries a warranty still needs one');
ok('Full Replacement sub-type, no estimate: certificate required', needsCert({ id: 'L1', jobType: 'cash', subType: 'full_replace' }));
const perSq = { id: 'E4', leadId: 'L1', priceMode: 'per-sq', tier: 'preferred', prices: {} };
ok('per-SQ roof estimate with a tier: certificate required', needsCert({ id: 'L1', jobType: 'insurance' }, [perSq]));
ok('…and the insurance job still owes its COC too',
  JSON.stringify(closing({ id: 'L1', jobType: 'insurance' }, [perSq]).sort()) === JSON.stringify(['cocFiledAt', 'warrantyCertFiledAt']));
const v2Roof = { id: 'E5', leadId: 'L1', tier: 'better', grandTotal: 14000 };
ok('V2 roof estimate with a tier: certificate required', needsCert({ id: 'L1', jobType: 'cash' }, [v2Roof]));
const repairTicked = { id: 'E6', leadId: 'L1', workKind: 'repair', repairWarranty: true };
ok('repair estimate with the warranty box ticked: certificate required', needsCert({ id: 'L1', jobType: 'cash' }, [repairTicked]));
const tplRoof = { id: 'E7', leadId: 'L1', builder: 'template', sourceTemplates: ['jt_roof_replace'], warrantyKind: 'roof', tier: 'standard' };
ok('job-template roof: certificate required', needsCert({ id: 'L1', jobType: 'finance' }, [tplRoof]));
const gutters = { id: 'E8', leadId: 'L1', builder: 'template', sourceTemplates: ['jt_gutters'], warrantyKind: 'gutter_system', tierApplies: false };
const noneKind = { id: 'E12', leadId: 'L1', builder: 'template', sourceTemplates: ['jt_inspect'], warrantyKind: 'none', tierApplies: false };
ok('inspection (warranty kind none): no certificate', !needsCert({ id: 'L1', jobType: 'cash' }, [noneKind]));
ok('gutter system (job-type warranty years): certificate required', needsCert({ id: 'L1', jobType: 'cash' }, [gutters]));
const siding = { id: 'E9', leadId: 'L1', builder: 'template', sourceTemplates: ['jt_siding'], warrantyKind: 'siding', warrantyPackage: 'preferred', tierApplies: false };
ok('siding package: certificate required', needsCert({ id: 'L1', jobType: 'cash' }, [siding]));
const extLine = { ...quick, id: 'E10', lineItems: [{ code: 'WAR GAF', name: 'GAF System Plus' }] };
ok('extended manufacturer warranty line (WAR): certificate required', needsCert({ id: 'L1', jobType: 'cash' }, [extLine]));
const regLine = { ...quick, id: 'E11', lineItems: [{ code: 'WAR MFG', name: 'Registration paperwork' }] };
ok('…a WAR MFG paperwork line alone is not a warranty sold', !needsCert({ id: 'L1', jobType: 'cash' }, [regLine]));
ok('extendedWarranty on the job: certificate required', needsCert({ id: 'L1', jobType: 'cash', extendedWarranty: 'TAMKO extended' }));
ok('a filed certificate satisfies the gate', !needsCert({ id: 'L1', jobType: 'cash', subType: 'full_replace', warrantyCertFiledAt: '2026-12-20T00:00:00.000Z' }));

// ── which estimate decides ────────────────────────────────────────────────
console.log('\n  the estimate warranty-cert.js would certify decides');
const older = { ...v2Roof, id: 'A', updatedAt: '2026-10-01T00:00:00Z' };
const newer = { ...repairUnticked, id: 'B', updatedAt: '2026-12-01T00:00:00Z' };
ok('newest estimate decides when none is signed or primary', !needsCert({ id: 'L1', jobType: 'cash' }, [older, newer]));
ok('a signed estimate beats a newer unsigned one', needsCert({ id: 'L1', jobType: 'cash' }, [{ ...older, signedAt: '2026-10-02T00:00:00Z' }, newer]));
ok('the primary estimate beats both', !needsCert({ id: 'L1', jobType: 'cash', primaryEstimateId: 'B' }, [{ ...older, signedAt: '2026-10-02T00:00:00Z' }, newer]));
ok('another customer\'s estimate is ignored', !needsCert({ id: 'L1', jobType: 'cash' }, [{ ...v2Roof, leadId: 'L2' }]));
ok('a deleted estimate is ignored', !needsCert({ id: 'L1', jobType: 'cash' }, [{ ...v2Roof, deleted: true }]));
ok('customerId links an estimate too', warrantyEstimateFor({ id: 'L1' }, [{ id: 'X', customerId: 'L1' }]).id === 'X');

// ── never adds a gate ─────────────────────────────────────────────────────
console.log('\n  service and warranty jobs are unchanged (never asked)');
for (const jt of ['service', 'warranty']) {
  ok(jt + ' job with a roof tier: still no certificate', !needsCert({ id: 'L1', jobType: jt, subType: 'full_replace' }, [v2Roof]));
  ok(jt + ': warrantyCertRequired false', warrantyCertRequired({ id: 'L1', jobType: jt }, ctx([v2Roof])) === false);
}
ok('a stage other than Closed is not affected', !missingRequiredFields({ id: 'L1', jobType: 'cash', stage: S.CREW_SCHEDULED, subType: 'full_replace', scheduledDate: '2026-12-20' }, ctx([])).includes('warrantyCertFiledAt'));
ok('closing with no Job Type still asks for the Job Type', JSON.stringify(missingRequiredFields({ id: 'L1', stage: S.CLOSED }, ctx([]))) === JSON.stringify(['jobType']));

// ── browser fallback reads the loaded estimates ───────────────────────────
console.log('\n  browser fallback');
win._customerEstimates = [v2Roof];
win.NBDCustomerEstimateRows = ROWS;
ok('no ctx: reads window._customerEstimates', missingRequiredFields({ id: 'L1', jobType: 'cash', stage: S.CLOSED }).includes('warrantyCertFiledAt'));
win._customerEstimates = [repairUnticked];
ok('no ctx: an unticked repair closes', !missingRequiredFields({ id: 'L1', jobType: 'cash', stage: S.CLOSED }).includes('warrantyCertFiledAt'));
delete win._customerEstimates;
win._estimates = [v2Roof, { ...v2Roof, id: 'Z', leadId: 'L9' }];
ok('no ctx: reads window._estimates (dashboard)', missingRequiredFields({ id: 'L1', jobType: 'cash', stage: S.CLOSED }).includes('warrantyCertFiledAt'));

// ── the finished-job card follows the gate ────────────────────────────────
console.log('\n  job-closeout.js');
const C = require(path.join(ROOT, 'docs/pro/js/job-closeout.js'));
const base = { photos: [{ phase: 'After' }], invoices: [{ status: 'sent' }], paidInFull: true };
const noWar = C.evaluate({ reviewRequested: true }, { ...base, warrantyRequired: false });
ok('no warranty on the job: no certificate row, 4 of 4 complete', noWar.complete && noWar.total === 4 && !noWar.rows.some((r) => r.key === 'warranty'));
const withWar = C.evaluate({ reviewRequested: true }, { ...base, warrantyRequired: true });
ok('warranty on the job: the row stays and is open', withWar.rows.some((r) => r.key === 'warranty' && r.state === 'todo') && !withWar.complete);
const unknown = C.evaluate({ reviewRequested: true }, base);
ok('not decided (undefined): the row stays, as before', unknown.rows.some((r) => r.key === 'warranty'));
const closeoutSrc = fs.readFileSync(path.join(ROOT, 'docs/pro/js/job-closeout.js'), 'utf8');
ok('render passes warrantyCertRequired(lead) into evaluate', /root\.warrantyCertRequired\(lead\)/.test(closeoutSrc) && /warrantyRequired: warrantyRequired/.test(closeoutSrc));

console.log('\n' + (failed ? '✗' : '✓') + ' warranty cert gate: ' + passed + ' passed, ' + failed + ' failed\n');
process.exit(failed ? 1 : 0);
