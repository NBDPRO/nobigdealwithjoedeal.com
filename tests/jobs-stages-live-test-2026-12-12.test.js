/**
 * tests/jobs-stages-live-test-2026-12-12.test.js — the jobs and stages items
 * from Jo's CRM live test (2026-12-12):
 *   - the Service pipeline has a Final Payment stage before Closed;
 *   - a Closed job moved back to an earlier stage is a question (new job or
 *     reopen), and "new job" writes a NEW job and leaves the closed one;
 *   - a job can be marked invoiced outside the CRM (invoice #, date, amount
 *     in cents), and the board's "no invoice yet" check honours it;
 *   - a job type change says when the stage has no column on the new board.
 *
 * Runs the real files: crm-stages.js (ESM import), jobs-store.js and
 * customer-stage-invoice.js in a vm, and two functions lifted out of
 * crm-pipeline.js.
 *
 * Run: node tests/jobs-stages-live-test-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  -- ' + String(detail).slice(0, 300) : '')); }
}
function lift(src, name) {
  let start = src.indexOf('async function ' + name + '(');
  if (start === -1) start = src.indexOf('function ' + name + '(');
  if (start === -1) return '';
  let depth = 0, i = src.indexOf('{', src.indexOf(')', start));
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { i++; break; }
  }
  return src.slice(start, i);
}

(async () => {
  console.log('\nService pipeline');
  {
    const M = await import(pathToFileURL(path.join(ROOT, 'docs/pro/js/crm-stages.js')).href);
    const v = M.VIEW_SERVICE;
    ok('Service has Final Payment', v.includes('final_payment'));
    ok('…after Install Done and before Closed', v.indexOf('install_complete') < v.indexOf('final_payment') && v.indexOf('final_payment') < v.indexOf('closed'), v.join(','));
    const opts = (M.stageOptionsForType('service') || []).map((o) => o.value);
    ok('the Service stage picker offers it', opts.includes('final_payment'), opts.join(','));
  }

  // jobs-store.js in a vm with a fake Firestore.
  const writes = [];
  const win = {
    serverTimestamp: () => 'TS', db: {},
    doc: (...p) => p.slice(1).join('/'),
    setDoc: async (ref, data) => { writes.push({ ref, data }); },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(read('docs/pro/js/jobs-store.js').replace('typeof window !== \'undefined\' ? window : null', 'window'), win);
  const J = win.NBDJobs;

  console.log('\nClosed job moved back');
  {
    const roleOf = (k) => ({ new: 'new', contacted: 'active', contract_signed: 'job', install_complete: 'won', final_payment: 'won', closed: 'won', lost: 'lost' })[k] || null;
    ok('Closed → Contacted asks', J.isReopenMove('closed', 'contacted', roleOf) === true);
    ok('Closed → New asks', J.isReopenMove('closed', 'new', roleOf) === true);
    ok('Closed → Contract Signed asks', J.isReopenMove('closed', 'contract_signed', roleOf) === true);
    ok('Closed → Warranty Claim does not ask (the closed job\'s own follow-up)', J.isReopenMove('closed', 'warranty_claim', roleOf) === false);
    ok('Closed → Lost does not ask', J.isReopenMove('closed', 'lost', roleOf) === false);
    ok('Closed → Final Payment does not ask (still a won stage)', J.isReopenMove('closed', 'final_payment', roleOf) === false);
    ok('Install Done → Installing does not ask (only Closed counts)', J.isReopenMove('install_complete', 'install_in_progress', roleOf) === false);
    ok('no role function: an earlier stage still asks', J.isReopenMove('closed', 'contacted', null) === true);

    const lead = { id: 'L1', userId: 'u1', companyId: 'c1', address: '146 Junedale Dr', jobType: 'cash' };
    await J.startNewJobAt(lead, 'contacted', { stageRole: 'active' });
    const w = writes[writes.length - 1];
    ok('"new job" writes a new job document under the customer', w && /^leads\/L1\/jobs\/j/.test(w.ref), w && w.ref);
    ok('…at the picked stage and role', w && w.data.stage === 'contacted' && w.data.stageRole === 'active');
    ok('…with the customer\'s job type', w && w.data.jobType === 'cash');
    ok('…and the lead\'s owner stamps (the rules check them)', w && w.data.userId === 'u1' && w.data.companyId === 'c1');
    ok('only one write: the closed job is not touched', writes.length === 1);
    await J.startNewJobAt(lead, 'inspected', {});
    ok('a stage with no role given is written as active, not New', writes[1].data.stageRole === 'active');
  }

  console.log('\nEvery job keeps its card');
  {
    const lead = { id: 'L2', stage: 'closed', activeJobId: 'j1', paidInFull: true };
    const jobs = [
      { id: 'j1', stage: 'closed', closedAt: 1, jobValue: 450 },
      { id: 'j2', stage: 'new', title: 'Gutters' },
    ];
    const cards = J.cardsFor(lead, jobs);
    ok('a closed, paid job and a new job → two cards', cards.length === 2, cards.length);
    ok('…the closed one stays in Closed', cards.some((c) => c.stage === 'closed'));
    ok('…the new one sits at New', cards.some((c) => c.stage === 'new' && c._jobId === 'j2'));
  }

  console.log('\nInvoiced outside the CRM');
  {
    const sb = { document: { readyState: 'complete', getElementById: () => null, addEventListener() {} } };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(read('docs/pro/js/customer-stage-invoice.js'), sb);
    const N = sb.NBDCustomerStageInvoice;
    const a = N.normalizeInvoice({ number: ' INV-88 ', date: '2026-12-01', amount: '$1,234.56' });
    ok('invoice #, date and amount are kept, the amount in cents', a.value && a.value.number === 'INV-88' && a.value.date === '2026-12-01' && a.value.amountCents === 123456, JSON.stringify(a));
    ok('all empty → null (clears it)', N.normalizeInvoice({ number: '', date: '', amount: '' }).value === null);
    ok('a date alone is enough', N.normalizeInvoice({ date: '2026-12-01' }).value.date === '2026-12-01');
    ok('a bad date is refused', !!N.normalizeInvoice({ date: '2026-13-01' }).error);
    ok('a negative amount is refused', !!N.normalizeInvoice({ amount: '-5' }).error);
    ok('isInvoiced: yes with a number', N.isInvoiced({ externalInvoice: { number: 'A1' } }));
    ok('isInvoiced: no without the field', !N.isInvoiced({}) && !N.isInvoiced({ externalInvoice: {} }));

    const CP = read('docs/pro/js/crm-pipeline.js');
    const ctx = { window: {} };
    vm.createContext(ctx);
    vm.runInContext(lift(CP, '_externallyInvoiced') + '\nglobalThis.__x = _externallyInvoiced;', ctx);
    ok('the board check agrees: invoiced outside → true', ctx.__x({ externalInvoice: { date: '2026-12-01' } }) === true);
    ok('the board check agrees: nothing → false', ctx.__x({}) === false && ctx.__x({ externalInvoice: { amountCents: 0 } }) === false);
    ok('JOB_FIELDS carries externalInvoice (the mirror copies it per job)', J.JOB_FIELDS.includes('externalInvoice'));
  }

  console.log('\nJob type change');
  {
    const CP = read('docs/pro/js/crm-pipeline.js');
    const ctx = {
      window: {
        stageOptionsForType: (t) => (t === 'cash' ? [{ value: 'new' }, { value: 'estimate_sent_cash' }, { value: 'closed' }] : [{ value: 'new' }, { value: 'claim_filed' }]),
        stageLabel: (k) => ({ claim_filed: 'Claim Filed' })[k] || k,
      },
    };
    vm.createContext(ctx);
    vm.runInContext(lift(CP, '_typeChangeStageNote') + '\nglobalThis.__n = _typeChangeStageNote;', ctx);
    const note = ctx.__n('claim_filed', 'cash', 'Cash');
    ok('a stage with no column on the new board is named in the toast', /still Claim Filed/.test(note) && /Cash board/.test(note), note);
    ok('a stage the new board has → no note', ctx.__n('closed', 'cash', 'Cash') === '');
  }

  const manifest = JSON.parse(read('tests/ci-manifest.json'));
  ok('this suite is in the node bucket', JSON.stringify(manifest).includes('jobs-stages-live-test-2026-12-12'));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
