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
src += '\nthis.__out = { S, missingRequiredFields, warrantyCertRequired, estimateCarriesWarranty, warrantyEstimateFor, trackOf, JOB_TYPES, JOB_TYPE_META, REQUIRED_FIELDS_BY_TYPE, stageOptionsForType, actionsForStage };';
const win = {};
const sandbox = { console, window: win };
vm.runInNewContext(src, sandbox, { filename: 'crm-stages.js' });
const { S, missingRequiredFields, warrantyCertRequired, estimateCarriesWarranty, warrantyEstimateFor, trackOf, JOB_TYPES, JOB_TYPE_META, REQUIRED_FIELDS_BY_TYPE, stageOptionsForType, actionsForStage } = sandbox.__out;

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


// ── Warranty applies checkbox (2026-12-20, Joe: "Add both") ──────────────
console.log('\n  the Warranty applies box');
ok('ticked on an insurance job with no estimate: certificate required', needsCert({ id: 'L1', jobType: 'insurance', warrantyApplies: true }));
ok('ticked on a finance job with no estimate: certificate required', needsCert({ id: 'L1', jobType: 'finance', warrantyApplies: true }));
ok('ticked on a cash job whose estimate says none: certificate required', needsCert({ id: 'L1', jobType: 'cash', warrantyApplies: true }, [repairUnticked]));
ok('ticked on a Service job: certificate required', needsCert({ id: 'L1', jobType: 'service', warrantyApplies: true }));
ok('ticked on a Repair job: certificate required', needsCert({ id: 'L1', jobType: 'repair', warrantyApplies: true }));
ok('ticked on a warranty callback: still never', !needsCert({ id: 'L1', jobType: 'warranty', warrantyApplies: true }));
ok('unticked (false) adds nothing', !needsCert({ id: 'L1', jobType: 'insurance', warrantyApplies: false }));
ok('a truthy non-true value ("yes") does not count', !needsCert({ id: 'L1', jobType: 'cash', warrantyApplies: 'yes' }));
ok('ticked and filed: the gate is satisfied', !needsCert({ id: 'L1', jobType: 'repair', warrantyApplies: true, warrantyCertFiledAt: '2026-12-20T00:00:00.000Z' }));
ok('ticked only matters at Closed', !missingRequiredFields({ id: 'L1', jobType: 'repair', warrantyApplies: true, stage: S.SERVICE_APPROVED, jobValue: 500 }, ctx([])).includes('warrantyCertFiledAt'));

// ── Repair job type ───────────────────────────────────────────────────────
console.log('\n  the Repair job type');
ok('JOB_TYPES.REPAIR is repair, with a label', JOB_TYPES.REPAIR === 'repair' && JOB_TYPE_META.repair && JOB_TYPE_META.repair.label === 'Repair');
ok('Repair works the Service track', trackOf('repair') === 'service' && trackOf('cash') === 'cash' && trackOf('') === '');
ok('a Repair job closes with no certificate, even with a roof estimate', JSON.stringify(closing({ id: 'L1', jobType: 'repair', subType: 'full_replace' }, [v2Roof])) === '[]');
ok('Repair has the Service gates on its stages', JSON.stringify(REQUIRED_FIELDS_BY_TYPE.repair) === JSON.stringify(REQUIRED_FIELDS_BY_TYPE.service));
ok('Repair offers the Service stages', JSON.stringify(stageOptionsForType('repair')) === JSON.stringify(stageOptionsForType('service')));
ok('Repair gets the Service next actions', JSON.stringify(actionsForStage(S.SERVICE_QUOTED, 'repair')) === JSON.stringify(actionsForStage(S.SERVICE_QUOTED, 'service'))
  && actionsForStage(S.SERVICE_QUOTED, 'repair').length > 0);
ok('a Repair job still asks for its value at Service Quoted', missingRequiredFields({ id: 'L1', jobType: 'repair', stage: S.SERVICE_QUOTED }, ctx([])).includes('jobValue'));

// ── every place that lists job types offers Repair ────────────────────────
console.log('\n  Repair is offered wherever a job type is picked');
const K = require('./lib/src-kit.js');
const page = K.parseTags(K.read('docs/pro/dashboard.html'));
const optionValues = (id) => { const el = page.byId(id); return el ? el.$$('option').map((o) => o.attrs.value) : null; };
for (const id of ['lJobType', 'qaJobType', 'bulkJobTypeSelect']) {
  const vals = optionValues(id) || [];
  ok('dashboard #' + id + ' offers Repair beside Service', vals.includes('repair') && vals.includes('service'), JSON.stringify(vals));
}
const wa = page.byId('lWarrantyApplies');
ok('dashboard: the lead modal has the Warranty applies checkbox', !!wa && wa.attrs.type === 'checkbox' && !!page.$('label[for="lWarrantyApplies"]'));
ok('…next to the paperwork boxes (after Warranty Cert Filed)', !!wa && !!page.byId('lWarrantyCertFiled') && page.byId('lWarrantyCertFiled').start < wa.start);

// The shared normalizer and the server copy, run for real.
const KYc = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
const KYs = require(path.join(ROOT, 'functions/ky-insurance-law.js'));
ok('normJobType knows repair, client and server', KYc.normJobType('Repair') === 'repair' && KYs.normJobType(' repair ') === 'repair' && KYc.normJobType('nope') === '');

// Server stage moves: a Repair job moves exactly as a Service job does.
const SPINE = require(path.join(ROOT, 'functions/job-spine-logic.js'));
ok('server: a Repair job reads as the Service track', SPINE.jobTypeOf({ jobType: 'repair' }) === 'service');
const svcPlans = SPINE.EVENTS.map((ev) => JSON.stringify(SPINE.planJobEvent({ jobType: 'service', stage: 'new' }, ev)));
const repPlans = SPINE.EVENTS.map((ev) => JSON.stringify(SPINE.planJobEvent({ jobType: 'repair', stage: 'new' }, ev)));
ok('server: every job event plans the same move for Repair as for Service', SPINE.EVENTS.length > 0 && JSON.stringify(svcPlans) === JSON.stringify(repPlans));
const ROLES = require(path.join(ROOT, 'functions/stage-roles.js'));
ok('server: a paid Repair job is never auto-advanced to Final Payment (as Service)',
  ROLES.payoffAdvanceAllowed({ jobType: 'repair', stage: 'install_complete' }) === false
  && ROLES.payoffAdvanceAllowed({ jobType: 'cash', stage: 'install_complete' }) === true);

// The per-job field list carries the box (server; the client copies are pinned
// equal to it by today-plan-2026-10-03 and the jobs-store suites).
const JOBS = require(path.join(ROOT, 'functions/jobs-logic.js'));
ok('warrantyApplies is a per-job field', JOBS.JOB_FIELDS.includes('warrantyApplies'));
ok('…so a second job never inherits the first one\'s tick', JOBS.firstJobFromLead({ id: 'L1', jobType: 'cash', warrantyApplies: true }).warrantyApplies === true);

// The board count: a Repair job counts on the Service tab.
const pipeSrc = K.read('docs/pro/js/crm-pipeline.js');
const countsCtx = vm.createContext({});
vm.runInContext("const _TRACKS = ['insurance', 'cash', 'finance', 'warranty', 'service'];\n" + K.sliceFn(pipeSrc, '_pipelineCounts') + '\nthis.f = _pipelineCounts;', countsCtx);
const counted = countsCtx.f([{ jobType: 'repair' }, { jobType: 'service' }, { jobType: 'cash' }], {});
ok('board tabs: Repair counts under Service, not "other type"', counted.tabs.service === 2 && counted.otherType === 0 && counted.tabs.cash === 1, JSON.stringify(counted));

// Lists the code builds in closures (no export to call): one text check each,
// kept to the suite's five.
const pickers = {
  'docs/pro/js/stage-gate-sheet.js': /value: 'repair', label: 'Repair'/,
  'docs/pro/js/customer-jobs-add.js': /\['repair', 'Repair'\]/,
  'docs/pro/js/insurance-claim.js': /\['repair', 'Repair'\]/,
  'docs/pro/js/sort-customers.js': /'service', 'repair', 'warranty'/,
  'docs/pro/js/customer-bootstrap.module.js': /'repair': 'Repair'/,
};
const missingPickers = Object.keys(pickers).filter((f) => !pickers[f].test(K.read(f)));
ok('every other job-type picker and label lists Repair', missingPickers.length === 0, missingPickers.join(', '));
ok('the Service board shows Repair jobs', /l\.jobType === 'service' \|\| l\.jobType === 'repair'/.test(pipeSrc));
const leadsSrc = K.read('docs/pro/js/crm-leads.js'), bridgeSrc = K.read('docs/pro/js/crm-portal-bridge.js');
ok('the lead save writes the box, and the editor fills it from the lead',
  /warrantyApplies: document\.getElementById\('lWarrantyApplies'\)\.checked === true/.test(leadsSrc) && /wa\.checked = l\.warrantyApplies === true/.test(bridgeSrc));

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
function closeoutRender(lead, required) {
  const panel = { innerHTML: '', hidden: true, addEventListener() {} };
  const win = {
    document: { getElementById: (id) => (id === 'closeoutPanel' ? panel : null) },
    _currentLead: lead,
    _customerPhotos: [{ phase: 'after' }],
    NBDRevenue: { cached: () => [{ leadId: lead.id, status: 'sent', balanceDue: 0 }] },
    ReviewEngine: { paidInFullFor: () => true },
    warrantyCertRequired: required,
  };
  win.window = win;
  vm.runInNewContext(K.read('docs/pro/js/job-closeout.js'), win);
  win.JobCloseout.render();
  return panel.innerHTML;
}
const finishedRepair = { id: 'L1', stage: 'closed', jobType: 'repair', reviewRequested: true };
const htmlNo = closeoutRender(finishedRepair, () => false);
ok('card on a no-warranty job: All done, no certificate row or prompt', /All done/.test(htmlNo) && !/Warranty certificate/.test(htmlNo) && !/Register the warranty/.test(htmlNo));
const htmlYes = closeoutRender({ ...finishedRepair, warrantyApplies: true }, () => true);
ok('card on a warranty job: the certificate row and prompt show', /Warranty certificate filed/.test(htmlYes) && /Register the warranty/.test(htmlYes) && /4 of 5/.test(htmlYes));
const htmlReal = closeoutRender(finishedRepair, (l) => warrantyCertRequired(l, ctx([])));
ok('wired to the real rule: an unticked Repair job needs no certificate row', /All done/.test(htmlReal));

console.log('\n' + (failed ? '✗' : '✓') + ' warranty cert gate: ' + passed + ' passed, ' + failed + ' failed\n');
process.exit(failed ? 1 : 0);
