/**
 * tests/invoiced-stage-2026-12-12.test.js — the "Invoiced, awaiting payment"
 * stage (Jo's pick, CRM live test 2026-12-12, item P2-7).
 *
 * The bill is out and the money isn't in. Invoiced is a real stage on the job
 * board and the service board, between the work being done and Final Payment.
 * Like Collections it is sold-and-done (role WON, so won revenue doesn't
 * move), and like Collections it never counts as paid: no review ask, no
 * "paid in full", the homeowner portal shows the payment step as pending, and
 * no storm marketing text goes to a customer who owes money. An online payoff
 * may still move it on to Final Payment, and "Paid in Full" does the same by
 * hand.
 *
 * Run: node tests/invoiced-stage-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  -- ' + String(detail).slice(0, 300) : '')); }
}

// ── client: crm-stages.js (an ES module; run its body in a vm) ──
let src = read('docs/pro/js/crm-stages.js');
src = src.replace(/export\s+function\s+/g, 'function ').replace(/export\s+const\s+/g, 'const ');
src += '\nthis.__out = { S, STAGE_META, stageRole, ROLE, VIEW_JOBS, VIEW_SERVICE, STAGE_ACTIONS };';
const box = { console, window: {} };
vm.runInNewContext(src, box, { filename: 'crm-stages.js' });
const C = box.__out;

console.log('\nThe board');
ok('the stage exists, labelled Invoiced, on the shared job track', C.S.INVOICED === 'invoiced' && C.STAGE_META.invoiced
  && C.STAGE_META.invoiced.label === 'Invoiced' && C.STAGE_META.invoiced.type === 'job' && C.STAGE_META.invoiced.track === 'shared');
ok('sold and done: role won, like Collections', C.stageRole('invoiced') === C.ROLE.WON && C.stageRole('collections') === C.ROLE.WON);
const jobs = Array.from(C.VIEW_JOBS);
ok('job board: after Deductible, before Final Payment', jobs.indexOf('invoiced') === jobs.indexOf('deductible_collected') + 1
  && jobs.indexOf('final_payment') === jobs.indexOf('invoiced') + 1, jobs.join());
const svc = Array.from(C.VIEW_SERVICE);
ok('service board: Install Done → Invoiced → Final Payment → Closed', svc.indexOf('invoiced') === svc.indexOf('install_complete') + 1
  && svc.indexOf('final_payment') === svc.indexOf('invoiced') + 1 && svc.indexOf('closed') === svc.indexOf('final_payment') + 1, svc.join());
const acts = (C.STAGE_ACTIONS.invoiced || []).map((a) => a.id + ':' + a.kind);
ok('next steps at Invoiced: a payment reminder and "Paid in Full"', acts.join() === 'send_payment_reminder:action,mark_paid:stage', acts.join());
ok('"Paid in Full" moves the job to Final Payment', /mark_paid:\s*'final_payment'/.test(read('docs/pro/js/dashboard-bootstrap.module.js')));
ok('the stage pickers list it', read('docs/pro/dashboard.html').indexOf('<option value="invoiced">Invoiced</option>') !== -1);
ok('Needs attention: an invoice left unpaid is flagged as unpaid, like Final Payment', /sk === 'final_payment' \|\| sk === 'invoiced'/.test(read('docs/pro/js/needs-attention-filter.js')));

console.log('\nThe server');
const SR = require(path.join(ROOT, 'functions/stage-roles.js'));
ok('stage-roles: a built-in key, role won', SR.BUILTIN_KEYS.has('invoiced') && SR.roleFor({ stage: 'invoiced' }) === 'won' && SR.WON_STAGES.includes('invoiced'));
ok('an online payoff may move a main-track job from Invoiced to Final Payment', SR.payoffAdvanceAllowed({ stage: 'invoiced', jobType: 'insurance' }) === true);
ok('…but not a service job (Jo closes a paid repair himself)', SR.payoffAdvanceAllowed({ stage: 'invoiced', jobType: 'service' }) === false);

const PIF = require(path.join(ROOT, 'functions/paid-in-full.js'));
const noneOwed = () => 0;
ok('never "paid in full" at Invoiced, even with nothing owed', PIF.isPaidInFull({ stage: 'invoiced' }, [], noneOwed) === false
  && PIF.isPaidInFull({ stage: 'final_payment' }, [], noneOwed) === true);
const RE = read('docs/pro/js/review-engine.js');
const block = (s) => (s.match(/nbd:paid-in-full-rule:start[\s\S]*?nbd:paid-in-full-rule:end/) || [''])[0];
ok('the review bell\'s copy of the paid-in-full rule is still byte-identical', block(RE) !== '' && block(RE) === block(read('functions/paid-in-full.js')));

const HP = require(path.join(ROOT, 'functions/homeowner-progress.js'));
const hp = HP.resolveHomeownerProgress({ stage: 'invoiced' }, { invoices: [] });
ok('homeowner portal: the payment step is current and pending, not paid', hp.paidInFull === false && hp.currentKey === 'payment' && hp.pending === true, JSON.stringify(hp));

const JS = require(path.join(ROOT, 'functions/job-spine-logic.js'));
ok('job spine: label, rank between Deductible and Collections', JS.STAGE_LABELS.invoiced === 'Invoiced'
  && JS.STAGE_RANK.invoiced > JS.STAGE_RANK.deductible_collected && JS.STAGE_RANK.invoiced < JS.STAGE_RANK.collections);
ok('job spine: the same two next steps as the board', (JS.STAGE_ACTIONS.invoiced || []).map((a) => a.id + ':' + a.kind).join() === acts.join());

const SO = require(path.join(ROOT, 'functions/storm-outreach-logic.js'));
ok('storm outreach: no marketing text to a customer with an invoice out', SO.cohortOf({ stage: 'invoiced' }) === null && SO.cohortOf({ stage: 'closed' }) === 'past_customer');

const manifest = JSON.parse(read('tests/ci-manifest.json'));
ok('this suite is in the node bucket', JSON.stringify(manifest).indexOf('invoiced-stage-2026-12-12.test.js') !== -1);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
