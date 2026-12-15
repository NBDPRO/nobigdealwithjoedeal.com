/**
 * tests/add-job-stage-address-dates-2026-12-12.test.js — the customer page's
 * "＋ Add job" sheet sets a stage, a job address, a completion date and an
 * invoice date (Jo's live test, 2026-12-12: "Add job dialog can't set a stage
 * and has no invoice date, completion date or job address fields").
 *
 * Runs the REAL docs/pro/js/customer-jobs-add.js in a vm and calls its pure
 * builder (NBDCustomerJobs._buildJob) and stage list (_stageKeysFor).
 *
 * Run: node tests/add-job-stage-address-dates-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-jobs-add.js'), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  -- ' + String(detail).slice(0, 300) : '')); }
}

function load(extra) {
  const win = Object.assign({}, extra || {});
  win.window = win;
  const sb = vm.createContext(win);
  vm.runInContext(SRC, sb);
  return win.NBDCustomerJobs;
}

const NS = load({
  _leadPipelineFor: (l) => (l.jobType === 'service'
    ? ['new', 'contacted', 'service_quoted', 'install_complete', 'final_payment', 'closed', 'lost']
    : ['new', 'contacted', 'inspected', 'contract_signed', 'install_complete', 'closed', 'lost']),
  stageLabel: (k) => ({ final_payment: 'Final Payment', closed: 'Closed' })[k] || '',
});
const roleOf = (k) => ({ new: 'new', contacted: 'active', closed: 'won', final_payment: 'won', lost: 'lost' })[k] || 'active';
const lead = { id: 'L1', address: '146 Junedale Dr, Cincinnati OH 45218', lat: 39.2, lng: -84.4 };
const props = [lead.address, '9 Side St, Cincinnati OH'];

console.log('\nStage');
{
  const b = NS._buildJob(lead, props, { title: 'Gutters', stage: 'closed' }, roleOf);
  ok('a picked stage is written with its role', b.fields && b.fields.stage === 'closed' && b.fields.stageRole === 'won', JSON.stringify(b));
  const n = NS._buildJob(lead, props, { title: 'Gutters', stage: 'new' }, roleOf);
  ok('stage New writes no stage (the store defaults New)', n.fields && !('stage' in n.fields) && !('stageRole' in n.fields));
  const blank = NS._buildJob(lead, props, { title: 'Gutters' }, roleOf);
  ok('no stage given still adds a New job', blank.fields && !('stage' in blank.fields));
  const noRole = NS._buildJob(lead, props, { title: 'Gutters', stage: 'contacted' }, null);
  ok('without a role function the role is active', noRole.fields.stageRole === 'active');
  const svc = NS._stageKeysFor('service');
  ok('a Service job is offered its own track, Final Payment included', svc.indexOf('final_payment') > 0 && svc.indexOf('inspected') < 0, svc.join(','));
  ok('New is first in the list', svc[0] === 'new' && NS._stageKeysFor('insurance')[0] === 'new');
}

console.log('\nJob address');
{
  const typed = NS._buildJob(lead, props, { title: 'Siding', address: '  22 Other Rd, Mason OH ' }, roleOf);
  ok('a typed job address is kept as typed', typed.fields.property.address === '22 Other Rd, Mason OH');
  ok('a typed other address carries no pin', typed.fields.property.lat === null && typed.fields.property.lng === null);
  const main = NS._buildJob(lead, props, { title: 'Siding', address: lead.address }, roleOf);
  ok('the main address keeps the house pin', main.fields.property.lat === 39.2 && main.fields.property.lng === -84.4);
  const empty = NS._buildJob(lead, props, { title: 'Siding', address: '' }, roleOf);
  ok('a blank address falls back to the main address', empty.fields.property.address === lead.address);
  const old = NS._buildJob(lead, props, { title: 'Siding', prop: '1' }, roleOf);
  ok('the older property pick still works', old.fields.property.address === props[1]);
}

console.log('\nDates');
{
  const d = NS._buildJob(lead, props, { title: 'Roof', completedDate: '2026-11-20', invoiceDate: '2026-11-22' }, roleOf);
  const c = d.fields && d.fields.installCompletedAt;
  ok('completion date → installCompletedAt on that local day', c instanceof Date || (c && typeof c.getFullYear === 'function'), String(c));
  ok('completion date is the day picked', c && c.getFullYear() === 2026 && c.getMonth() === 10 && c.getDate() === 20);
  ok('invoice date → externalInvoice.date', d.fields.externalInvoice && d.fields.externalInvoice.date === '2026-11-22');
  const none = NS._buildJob(lead, props, { title: 'Roof' }, roleOf);
  ok('no dates, no date fields', !('installCompletedAt' in none.fields) && !('externalInvoice' in none.fields));
  ok('a bad completion date is refused', !!NS._buildJob(lead, props, { title: 'Roof', completedDate: '2026-02-30' }, roleOf).error);
  ok('a bad invoice date is refused', !!NS._buildJob(lead, props, { title: 'Roof', invoiceDate: 'soon' }, roleOf).error);
}

console.log('\nUnchanged');
{
  ok('a blank title is still refused', !!NS._buildJob(lead, props, { title: '  ' }, roleOf).error);
  ok('value is still a whole dollar number', NS._buildJob(lead, props, { title: 'X', value: '450' }, roleOf).fields.jobValue === 450);
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/ci-manifest.json'), 'utf8'));
ok('this suite is in the node bucket', JSON.stringify(manifest).includes('add-job-stage-address-dates-2026-12-12'));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
