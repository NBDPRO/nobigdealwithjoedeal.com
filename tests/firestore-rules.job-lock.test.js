/**
 * Firestore rules - a finished job's locked record (2026-12-29, functions/job-lock.js, flag jobLock).
 *
 * The server stamps `jobLock` on the photos, reports, estimates, invoices and documents of a job that became closed and
 * paid, and lists the job in leads/{id}.lockedJobs. This suite proves, for the owner, a manager, a rep and the platform admin:
 *   - POSITIVE CONTROL: the same writes on the same shapes WITHOUT a stamp all go through (the switch off, and additions);
 *   - with the stamp: no edit, no delete, no taking the stamp off, and no stamping by hand;
 *   - what must keep working on a locked job: new photos, payments, proofs, voiding, sharing, notes, tasks, costs,
 *     warranty claims, a new job.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-joblock-test \
 *     'node firestore-rules.job-lock.test.js'
 */
'use strict';
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-joblock-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) {
    throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
  }
}

const results = [];
async function check(label, expect, promise) {
  try {
    if (expect === 'deny') await assertFails(promise); else await assertSucceeds(promise);
    results.push({ label, ok: true });
  } catch (e) {
    results.push({ label, ok: false, note: expect === 'deny' ? 'WAS ALLOWED' : 'was denied: ' + String((e && e.message) || e).slice(0, 160) });
  }
}

async function run() {
  const hostPort = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: hostPort.split(':')[0], port: Number(hostPort.split(':')[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const owner = ctx('co-a', { role: 'company_admin', companyId: 'co-a' });
  const mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const joe = ctx('joe', { role: 'admin', companyId: 'co-a' });
  const { setDoc, updateDoc, deleteDoc, doc, serverTimestamp, deleteField } = require('firebase/firestore');

  const at = new Date(Date.now() - 86400000);
  const photo = { leadId: 'L1', companyId: 'co-a', userId: 'co-a', jobId: 'j1', url: 'https://dl.example/x', storagePath: 'photos/co-a/L1/x.jpg', createdAt: at, phase: 'After' };
  const estimate = { leadId: 'L1', companyId: 'co-a', userId: 'co-a', createdBy: 'co-a', createdAt: at, grandTotal: 100, name: 'Roof' };
  const report = { leadId: 'L1', companyId: 'co-a', userId: 'co-a', createdAt: at, title: 'Report' };
  const invoice = { leadId: 'L1', jobId: 'j1', companyId: 'co-a', createdBy: 'co-a', createdAt: at, estimateId: null, status: 'paid', items: [{ description: 'Roof', total: 100 }], subtotal: 100, tax: 0, total: 100,
    amountPaid: 100, balanceDue: 0, paidAt: at, lastPaymentAt: at, terms: 'Net 7.', notes: '', source: 'record_payment',
    payments: [{ amount: 100, at, method: 'check', recordedBy: 'co-a', paymentId: 'p1' }] };
  const paper = { type: 'photoReport', status: 'draft', createdAt: at, userId: 'co-a', filename: 'r.pdf' };
  const lead = { companyId: 'co-a', userId: 'co-a', stage: 'closed', stageRole: 'won', activeJobId: 'j1', jobChecklist: { a: true } };
  const job = { companyId: 'co-a', userId: 'co-a', stage: 'closed', stageRole: 'won', paidInFull: true, createdAt: at };

  // L1 locked, L0 the same customer shape with nothing locked.
  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    for (const [sfx, stamp] of [['-open', {}], ['-lock', { jobLock: 'j1' }]]) {
      await setDoc(doc(f, 'photos/p' + sfx), Object.assign({}, photo, stamp));
      await setDoc(doc(f, 'photos/pd' + sfx), Object.assign({}, photo, stamp));
      await setDoc(doc(f, 'estimates/e' + sfx), Object.assign({}, estimate, stamp));
      await setDoc(doc(f, 'estimates/ed' + sfx), Object.assign({}, estimate, stamp));
      await setDoc(doc(f, 'reports/r' + sfx), Object.assign({}, report, stamp));
      await setDoc(doc(f, 'invoices/i' + sfx), Object.assign({}, invoice, stamp));
      await setDoc(doc(f, 'invoices/v' + sfx), Object.assign({}, invoice, { status: 'void', amountPaid: 0, payments: [], paidAt: null, lastPaymentAt: null, balanceDue: 100 }, stamp));
      await setDoc(doc(f, 'leads/L1/documents/d' + sfx), Object.assign({}, paper, stamp));
      await setDoc(doc(f, 'leads/L1/documents/dd' + sfx), Object.assign({}, paper, stamp));
    }
    await setDoc(doc(f, 'leads/L1'), Object.assign({}, lead, { lockedJobs: ['j1'] }));
    await setDoc(doc(f, 'leads/L0'), lead);
    await setDoc(doc(f, 'leads/L2'), Object.assign({}, lead, { lockedJobs: ['j1'], activeJobId: 'j2' }));
    await setDoc(doc(f, 'leads/L1/jobs/j1'), Object.assign({}, job, { recordLock: { at, by: 'auto' } }));
    await setDoc(doc(f, 'leads/L0/jobs/j1'), job);
  });

  // ── the same writes, no stamp: allowed. With it: refused. ──
  const pairs = [
    ['the owner tags a photo', owner, 'photos/p', { phase: 'Before' }],
    ['the owner re-points a photo at a new file', owner, 'photos/p', { url: 'https://dl.example/m', storagePath: 'photos/co-a/L1/photo_p.jpg' }],
    ['the platform admin tags a photo', joe, 'photos/p', { phase: 'During' }],
    ['the owner re-prices the estimate', owner, 'estimates/e', { grandTotal: 120 }],
    ['a manager re-prices the estimate', mike, 'estimates/e', { grandTotal: 130 }],
    ['the owner archives the estimate', owner, 'estimates/e', { deleted: true, deletedAt: at }],
    ['the platform admin edits the estimate', joe, 'estimates/e', { grandTotal: 140 }],
    ['the owner rewrites an invoice\'s lines', owner, 'invoices/i', { items: [{ description: 'Other', total: 100 }] }],
    ['a manager rewrites an invoice\'s notes', mike, 'invoices/i', { notes: 'x' }],
    ['the platform admin edits a report', joe, 'reports/r', { title: 'New' }],
    ['the owner renames a filed paper', owner, 'leads/L1/documents/d', { filename: 'other.pdf' }],
    ['a manager archives a filed paper', mike, 'leads/L1/documents/d', { deleted: true }],
  ];
  for (const [what, db, base, patch] of pairs) {
    await check('control: ' + what + ' (not locked)', 'allow', updateDoc(doc(db, base + '-open'), patch));
    await check(what + ' on a locked job: refused', 'deny', updateDoc(doc(db, base + '-lock'), patch));
  }
  for (const [what, db, base] of [['the owner', owner, 'photos/pd'], ['the owner', owner, 'estimates/ed'], ['the owner', owner, 'reports/r'], ['the owner', owner, 'invoices/v'], ['the owner', owner, 'leads/L1/documents/dd']]) {
    await check(what + ' CANNOT delete ' + base + ' on a locked job', 'deny', deleteDoc(doc(db, base + '-lock')));
    await check('control: ' + what + ' deletes ' + base + ' (not locked)', 'allow', deleteDoc(doc(db, base + '-open')));
  }
  for (const p of ['photos/pd', 'estimates/ed', 'reports/r', 'invoices/v']) await check('the platform admin CANNOT delete ' + p + ' on a locked job', 'deny', deleteDoc(doc(joe, p + '-lock')));

  // ── the stamp ──
  for (const p of ['photos/p', 'estimates/e', 'invoices/i', 'leads/L1/documents/d']) {
    await check('nobody takes the stamp off ' + p, 'deny', updateDoc(doc(owner, p + '-lock'), { jobLock: deleteField() }));
    await check('…the platform admin included: ' + p, 'deny', updateDoc(doc(joe, p + '-lock'), { jobLock: deleteField() }));
    await check('nobody stamps one by hand: ' + p, 'deny', updateDoc(doc(owner, p + '-open'), { jobLock: 'j1' }));
  }
  await check('a new photo CANNOT arrive stamped', 'deny', setDoc(doc(owner, 'photos/n0'), Object.assign({}, photo, { jobLock: 'j1' })));
  await check('lockedJobs CANNOT be cleared by the owner', 'deny', updateDoc(doc(owner, 'leads/L1'), { lockedJobs: [] }));
  await check('lockedJobs CANNOT be cleared by the platform admin', 'deny', updateDoc(doc(joe, 'leads/L1'), { lockedJobs: [] }));
  await check('a job\'s own mark CANNOT be cleared', 'deny', updateDoc(doc(owner, 'leads/L1/jobs/j1'), { recordLock: deleteField() }));
  await check('a job\'s mark CANNOT be made up', 'deny', updateDoc(doc(owner, 'leads/L0/jobs/j1'), { recordLock: { by: 'auto' } }));
  await check('control: the job can still be edited', 'allow', updateDoc(doc(owner, 'leads/L1/jobs/j1'), { title: 'Roof' }));
  await check('a locked job CANNOT be deleted', 'deny', deleteDoc(doc(owner, 'leads/L1/jobs/j1')));
  await check('a customer with a locked job CANNOT be hard-deleted', 'deny', deleteDoc(doc(owner, 'leads/L1')));
  await check('…nor by the platform admin', 'deny', deleteDoc(doc(joe, 'leads/L1')));

  // ── the checklists on the customer record ──
  await check('control: a tick on an unlocked job', 'allow', updateDoc(doc(owner, 'leads/L0'), { 'jobChecklist.b': true }));
  await check('a tick on a locked job: refused', 'deny', updateDoc(doc(owner, 'leads/L1'), { 'jobChecklist.b': true }));
  await check('…for the platform admin too', 'deny', updateDoc(doc(joe, 'leads/L1'), { 'jobChecklist.b': true }));
  await check('the customer\'s next job has its own checklist, open', 'allow', updateDoc(doc(owner, 'leads/L2'), { 'jobChecklist.b': true }));

  // ── what a lock never holds up ──
  await check('a new photo on a locked job', 'allow', setDoc(doc(owner, 'photos/n1'), photo));
  await check('…which can be tagged afterwards', 'allow', updateDoc(doc(owner, 'photos/n1'), { phase: 'After' }));
  await check('a locked photo can be shared with the homeowner', 'allow', updateDoc(doc(owner, 'photos/p-lock'), { sharedWithHomeowner: true }));
  await check('a locked paper can be shared with the homeowner', 'allow', updateDoc(doc(owner, 'leads/L1/documents/d-lock'), { sharedWithHomeowner: true, updatedAt: 'x' }));
  await check('a locked estimate can be shared with the homeowner', 'allow', updateDoc(doc(owner, 'estimates/e-lock'), { sharedWithHomeowner: true, sharedAt: serverTimestamp() }));
  const now = new Date();
  await check('one more payment is recorded on a locked invoice', 'allow', updateDoc(doc(owner, 'invoices/i-lock'), {
    payments: invoice.payments.concat([{ amount: 5, at: now, method: 'cash', recordedBy: 'co-a', paymentId: 'p2' }]), amountPaid: 105, lastPaymentAt: now, paidAt: now, updatedAt: now }));
  await check('a proof is attached to a payment on it', 'allow', updateDoc(doc(owner, 'invoices/i-lock'), {
    payments: [Object.assign({}, invoice.payments[0], { proofStoragePath: 'payment-proofs/co-a/i/1_a.jpg' }), { amount: 5, at: now, method: 'cash', recordedBy: 'co-a', paymentId: 'p2' }] }));
  await check('the owner voids it', 'allow', updateDoc(doc(owner, 'invoices/i-lock'), { deleted: true, deletedAt: now, voidNote: 'entered twice' }));
  await check('a new invoice for the same customer', 'allow', setDoc(doc(owner, 'invoices/late'), Object.assign({}, invoice, { status: 'draft', payments: [], amountPaid: 0, balanceDue: 100, paidAt: null, lastPaymentAt: null })));
  await check('a note', 'allow', setDoc(doc(owner, 'leads/L1/notes/n'), { text: 'called', userId: 'co-a' }));
  await check('a task', 'allow', setDoc(doc(owner, 'leads/L1/tasks/t'), { text: 'follow up', done: false }));
  await check('a warranty claim', 'allow', setDoc(doc(owner, 'leads/L1/warrantyClaims/w'), { status: 'open', reason: 'workmanship' }));
  await check('a late cost', 'allow', setDoc(doc(owner, 'expenses/x'), { userId: 'co-a', companyId: 'co-a', leadId: 'L1', jobId: 'j1', amountCents: 500, costType: 'direct', createdAt: now, createdBy: 'co-a' }));
  await check('a new job for the same customer', 'allow', setDoc(doc(owner, 'leads/L1/jobs/j2'), { companyId: 'co-a', userId: 'co-a', stage: 'new', stageRole: 'new', title: 'Gutters', createdAt: now }));
  await check('the stage moves on (a warranty claim opens)', 'allow', updateDoc(doc(owner, 'leads/L1'), { stage: 'warranty_claim', stageRole: 'won', openWarrantyClaimId: 'w' }));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : '  >>> ' + r.note)));
  console.log('\njob-lock rules: ' + (results.length - bad.length) + '/' + results.length + ' passed');
  if (bad.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
