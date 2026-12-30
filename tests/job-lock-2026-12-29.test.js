/**
 * tests/job-lock-2026-12-29.test.js
 *
 * Lock a finished job's record (owner's decision, flag jobLock, OFF):
 *  1. when a job locks (functions/job-lock-logic.js): only on becoming closed AND paid
 *  2. what is part of the record, and whose job a row is
 *  3. who may unlock
 *  4. the server: the trigger, the callable, files, the log (functions/job-lock.js, in-memory Firestore)
 *  5. firestore.rules / storage.rules: where the lock is held, and what it never holds up
 *  6. the browser: plain words for a refused edit, and the chip (role-gate.js, job-lock.js)
 *
 * Zero deps. The rules themselves run in firestore-rules.job-lock.test.js and storage-rules.job-lock.test.js (emulator).
 * Run: node tests/job-lock-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const kit = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + detail : '')); }
}

const DEL = { __del: true };
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const stubs = {
  'firebase-functions/v2/firestore': { onDocumentWritten: (o, fn) => { fn.__opts = o; return fn; } },
  'firebase-functions/v2/https': { onCall: (o, fn) => { fn.__opts = o; return fn; }, onRequest: (o, fn) => fn, HttpsError },
  'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
  'firebase-functions/params': { defineSecret: () => ({ value: () => '' }) },
  'firebase-admin/firestore': { getFirestore: () => null, FieldValue: { serverTimestamp: () => ({ __ts: true }), delete: () => DEL, arrayUnion: (v) => ({ __union: v }), arrayRemove: (v) => ({ __remove: v }) } },
  'firebase-admin/storage': { getStorage: () => null },
};
const origLoad = Module._load;
Module._load = function (req) { return stubs[req] || origLoad.apply(this, arguments); };
const L = require(path.join(ROOT, 'functions/job-lock-logic.js'));
const JL = require(path.join(ROOT, 'functions/job-lock.js'));
const MP = require(path.join(ROOT, 'functions/money-paper.js'));
Module._load = origLoad;
const { onJobWritten, handleSetJobLock } = JL._internal;

let clock = 1000;
function makeDb(seed) {
  const store = new Map(Object.entries(JSON.parse(JSON.stringify(seed))));
  let auto = 0;
  function apply(p, patch) {
    if (!store.has(p)) throw new Error('no doc ' + p);
    const d = store.get(p);
    Object.keys(patch).forEach((k) => {
      const v = patch[k];
      if (v === DEL) delete d[k];
      else if (v && v.__union) d[k] = (d[k] || []).filter((x) => x !== v.__union).concat(v.__union);
      else if (v && v.__remove) d[k] = (d[k] || []).filter((x) => x !== v.__remove);
      else if (v && v.__ts) d[k] = clock;
      else if (v && typeof v === 'object' && v.at && v.at.__ts) d[k] = Object.assign({}, v, { at: clock });
      else d[k] = v;
    });
  }
  const snapOf = (p) => ({ exists: store.has(p), id: p.split('/').pop(), ref: ref(p), data: () => (store.has(p) ? JSON.parse(JSON.stringify(store.get(p))) : undefined) });
  function ref(p) { return { path: p, get: async () => snapOf(p), update: async (x) => apply(p, x), collection: (c) => col(p + '/' + c) }; }
  function col(c) {
    const list = (f) => ({ docs: [...store.keys()].filter((k) => k.startsWith(c + '/') && k.split('/').length === c.split('/').length + 1 && f(store.get(k))).map(snapOf) });
    return { doc: (id) => ref(c + '/' + id), get: async () => list(() => true), where: (f, _op, v) => ({ get: async () => list((d) => d[f] === v) }),
      add: async (d) => { store.set(c + '/auto' + (++auto), JSON.parse(JSON.stringify(d))); } };
  }
  return { store, collection: col, doc: (p) => ref(p),
    batch: () => { const ops = []; return { update: (r, x) => ops.push([r.path, x]), commit: async () => { ops.forEach(([p, x]) => apply(p, x)); } }; } };
}
function makeBucket(gone) {
  const marks = {};
  return { marks, bucket: () => ({ file: (p) => ({ setMetadata: async (m) => {
    if ((gone || []).includes(p)) { const e = new Error('no such object'); e.code = 404; throw e; }
    marks[p] = m.metadata.jobLocked;
  } }) }) };
}

const done = (x) => Object.assign({ id: 'j1', stage: 'closed', stageRole: 'won', paidInFull: true, createdAt: 1 }, x);

function seed(extra) {
  return Object.assign({
    'companies/co': { ownerId: 'boss' },
    'leads/L1': { companyId: 'co', userId: 'boss', activeJobId: 'j1', jobValue: 1000 },
    'leads/L1/jobs/j1': { stage: 'closed', stageRole: 'won', paidInFull: true, createdAt: 1, primaryEstimateId: 'e1' },
    'photos/p1': { leadId: 'L1', companyId: 'co', userId: 'boss', jobId: 'j1', createdAt: 5, storagePath: 'photos/boss/L1/a.jpg', originalStoragePath: 'photos/boss/L1/first.jpg' },
    'photos/p2': { leadId: 'L1', companyId: 'co', userId: 'rep', createdAt: 6, storagePath: 'photos/rep/flat.jpg' },
    'reports/r1': { leadId: 'L1', companyId: 'co', userId: 'boss', createdAt: 7 },
    'estimates/e1': { leadId: 'L1', companyId: 'co', userId: 'boss', createdAt: 2 },
    'estimates/e2': { leadId: 'L1', companyId: 'co', userId: 'boss', createdAt: 8 },
    'invoices/i1': { leadId: 'L1', companyId: 'co', status: 'paid', total: 1000, amountPaid: 1000, balanceDue: 0, estimateId: 'e1', jobId: 'j1' },
    'invoices/i2': { leadId: 'L1', companyId: 'co', status: 'draft', total: 50 },
    'leads/L1/documents/d1': { type: 'contract', status: 'signed', signedAt: 4, createdAt: 4, htmlPath: 'documents/boss/L1/c.html' },
    'leads/L1/documents/d2': { type: 'contract', status: 'draft', signers: [{ role: 'homeowner' }], createdAt: 9 },
    'leads/L1/documents/d3': { type: 'warranty_certificate', status: 'draft', createdAt: 9 },
    'leads/L1/documents/d4': { type: 'photoReport', status: 'draft', createdAt: 9, storagePath: 'documents/other/L9/x.html' },
    'expenses/x1': { leadId: 'L1', companyId: 'co', amountCents: 500 },
  }, extra || {});
}
const BEFORE = { stage: 'final_payment', stageRole: 'won', paidInFull: true };
const AFTER = { stage: 'closed', stageRole: 'won', paidInFull: true };
const lockOf = (db, p) => db.store.get(p).jobLock;

(async () => {
  console.log('\n1. when a job locks');
  ok('closed and paid', L.isClosedAndPaid(done()) && L.isClosedAndPaid(done({ stage: 'Complete' })));
  ok('paid but still at Install Done or Final Payment is not closed', !L.isClosedAndPaid(done({ stage: 'install_complete', closedAt: 5 })) && !L.isClosedAndPaid(done({ stage: 'final_payment' })));
  ok('closed but not paid, lost, or deleted is not', !L.isClosedAndPaid(done({ paidInFull: false })) && !L.isClosedAndPaid(done({ stage: 'lost', stageRole: 'lost' })) && !L.isClosedAndPaid(done({ deleted: true })));
  ok('the write that closes a paid job asks for a lock', L.wantsLock(BEFORE, AFTER));
  ok('the write that pays a closed job asks for a lock', L.wantsLock(Object.assign({}, AFTER, { paidInFull: false }), AFTER));
  ok('a job that was already closed and paid never locks from a later touch', !L.wantsLock(AFTER, Object.assign({}, AFTER, { title: 'x' })));
  ok('nor does one that appears already finished (a merge, a restore)', !L.wantsLock(null, AFTER));
  ok('a locked job is not locked twice', !L.wantsLock(BEFORE, Object.assign({}, AFTER, { recordLock: { at: 1 } })));
  const wait = Object.assign({}, AFTER, { recordLockWaiting: true, paidInFullAt: 5 });
  ok('a waiting job asks again only when more money settles', L.wantsLock(wait, Object.assign({}, wait, { paidInFullAt: 9 })) && !L.wantsLock(wait, Object.assign({}, wait, { title: 'x' })));

  const lead = { companyId: 'co', userId: 'boss', activeJobId: 'j1', jobValue: 1000 };
  const paid = [{ id: 'i1', leadId: 'L1', companyId: 'co', status: 'paid', total: 1000, amountPaid: 1000, balanceDue: 0, jobId: 'j1' }];
  const why = (invs, sups, l, ests) => L.notSettledReason(l || lead, done(), [done()], invs, sups || [], ests || []);
  ok('every bill collected = settled', why(paid) === '');
  ok('an unpaid invoice keeps it open', why(paid.concat({ id: 'i3', companyId: 'co', status: 'sent', total: 50, balanceDue: 50, jobId: 'j1' })) === 'balance_owed');
  ok('nothing collected is not paid', why([]) === 'nothing_collected');
  ok('a supplement sent or approved but not billed keeps it open', why(paid, [{ status: 'approved' }]) === 'supplement_pending' && why(paid, [{ status: 'submitted' }]) === 'supplement_pending');
  ok('a billed, denied, draft, deleted or other-job supplement does not', why(paid, [{ status: 'approved', invoicedInvoiceId: 'i9' }, { status: 'denied' }, { status: 'draft' }, { status: 'approved', deleted: true }, { status: 'approved', jobId: 'j2' }, { status: 'approved', parentEstimateId: 'eB' }], null, [{ id: 'eB', jobId: 'j2' }]) === '');
  ok('a change order not yet collected keeps it open', why(paid, [], Object.assign({}, lead, { jobValue: 1200, changeOrders: [{ cents: 20000 }] })) === 'change_order_pending');

  console.log('\n2. whose record');
  const open2 = { id: 'j2', stage: 'new', createdAt: 100 };
  ok('a row that names a job is that job\'s', L.belongsToJob({ jobId: 'j1' }, 'j1', [done(), open2]) && !L.belongsToJob({ jobId: 'j2' }, 'j1', [done(), open2]));
  ok('a row that names none belongs to the only job', L.belongsToJob({}, 'j1', [done()]));
  ok('with another job going: only a row older than that job', L.belongsToJob({ createdAt: 50 }, 'j1', [done(), open2]) && !L.belongsToJob({ createdAt: 150 }, 'j1', [done(), open2]) && !L.belongsToJob({}, 'j1', [done(), open2]));
  ok('a lost or finished other job does not get in the way', L.belongsToJob({}, 'j1', [done(), { id: 'j2', stageRole: 'lost' }, done({ id: 'j3' })]));

  console.log('\n3. who may unlock');
  const who = (uid, token, company) => L.mayChangeLock({ uid, token }, lead, company === undefined ? { ownerId: 'boss' } : company);
  ok('the owner, a company admin and a manager', who('boss', {}) && who('boss', { role: 'admin', companyId: 'co' }) && who('ca', { role: 'company_admin', companyId: 'co' }) && who('m', { role: 'manager', companyId: 'co' }));
  ok('not a rep, a viewer, a stranger, another company\'s admin, or a platform admin from outside', !who('r', { role: 'sales_rep', companyId: 'co' }) && !who('v', { role: 'viewer', companyId: 'co' }) && !who('x', {}) && !who('y', { role: 'company_admin', companyId: 'zz' }) && !who('p', { role: 'admin', companyId: 'zz' }) && !who('p', { role: 'admin' }));
  ok('a former owner whose company has a new one is out', !L.mayChangeLock({ uid: 'co', token: {} }, lead, { ownerId: 'boss' }));
  ok('a solo owner with no company doc is in', L.mayChangeLock({ uid: 'solo', token: {} }, { userId: 'solo', companyId: 'solo' }, null));
  ok('the owner made a viewer elsewhere is out', !who('boss', { role: 'viewer', companyId: 'co' }));

  console.log('\n4. the server');
  {
    const db = makeDb(seed()), b = makeBucket(), before = JSON.stringify([...db.store]);
    const off = await onJobWritten({ db, bucket: b.bucket, flag: async () => false }, 'L1', 'j1', BEFORE, AFTER, 1);
    ok('switch off: a job that closes paid writes nothing at all', off.skipped === 'off' && JSON.stringify([...db.store]) === before && !Object.keys(b.marks).length);
  }
  {
    const db = makeDb(seed()), b = makeBucket(['photos/boss/L1/first.jpg']);
    const deps = { db, bucket: b.bucket, flag: async (_d, uid, o) => uid === 'boss' && o.flag === 'jobLock' };
    const r = await onJobWritten(deps, 'L1', 'j1', BEFORE, AFTER, 1);
    ok('switch on: it locks', r.locked === true && db.store.get('leads/L1/jobs/j1').recordLock.by === 'auto' && db.store.get('leads/L1').lockedJobs.join() === 'j1', JSON.stringify(r));
    ok('photos, report, sold estimate, paid invoice, signed contract and filed report are stamped with the job', ['photos/p1', 'photos/p2', 'reports/r1', 'estimates/e1', 'invoices/i1', 'leads/L1/documents/d1', 'leads/L1/documents/d4'].every((p) => lockOf(db, p) === 'j1'));
    ok('an unsold quote, a draft invoice, a contract waiting for a signature, warranty paper and costs are not', ['estimates/e2', 'invoices/i2', 'leads/L1/documents/d2', 'leads/L1/documents/d3', 'expenses/x1'].every((p) => lockOf(db, p) === undefined));
    ok('its files are marked; a file already gone is skipped; another customer\'s file is never touched', b.marks['photos/boss/L1/a.jpg'] === 'true' && b.marks['photos/rep/flat.jpg'] === 'true' && b.marks['documents/boss/L1/c.html'] === 'true' && !('documents/other/L9/x.html' in b.marks));
    const log = [...db.store].filter(([k]) => /activity|audit_log/.test(k)).map(([, v]) => v);
    ok('the timeline and the audit log each get one line', log.length === 2 && log.some((x) => x.kind === 'job.locked' && x.byUid === 'auto') && log.some((x) => x.type === 'job_lock'));
    ok('a repeat of the same write does nothing', (await onJobWritten(deps, 'L1', 'j1', BEFORE, AFTER, 1)).skipped === 'already');

    db.store.set('photos/p9', { leadId: 'L1', companyId: 'co', userId: 'boss', jobId: 'j1', createdAt: 5000 });
    ok('a photo added to the locked job carries no stamp', lockOf(db, 'photos/p9') === undefined);

    const call = (uid, token, data) => handleSetJobLock({ auth: { uid, token }, data: Object.assign({ leadId: 'L1', jobId: 'j1' }, data) }, Object.assign({}, deps, { flag: async () => call.on !== false }));
    const refused = async (p) => { try { await p; return ''; } catch (e) { return e.code; } };
    ok('a rep cannot unlock, and a customer that is not there answers the same', await refused(call('r', { role: 'sales_rep', companyId: 'co' }, { locked: false })) === 'permission-denied' && await refused(call('boss', {}, { leadId: 'nope', locked: false })) === 'permission-denied');
    ok('a made-up path is refused', await refused(call('boss', {}, { leadId: 'a/b', locked: false })) === 'invalid-argument' && await refused(call('boss', {}, { locked: 'no' })) === 'invalid-argument');
    clock = 7000; call.on = false;
    const u = await call('m', { role: 'manager', companyId: 'co', name: 'Pat' }, { locked: false });
    const j = db.store.get('leads/L1/jobs/j1');
    ok('a manager unlocks in one call, even with the switch off since', u.ok && !j.recordLock && j.recordUnlock.by === 'm' && j.recordUnlock.byName === 'Pat' && db.store.get('leads/L1').lockedJobs.length === 0);
    ok('every stamp and file mark is gone', ![...db.store.values()].some((d) => d.jobLock) && Object.values(b.marks).every((v) => v === null));
    ok('who and when are logged, and no reason is asked', [...db.store.values()].some((d) => d.kind === 'job.unlocked' && d.byUid === 'm') && [...db.store.values()].some((d) => d.type === 'job_lock' && /unlocked by Pat/.test(d.label)));
    ok('a late retry of the old write does not lock it again', (await onJobWritten(deps, 'L1', 'j1', BEFORE, AFTER, 6000)).skipped === 'unlocked_since');
    ok('locking again needs the switch', await refused(call('boss', {}, { locked: true })) === 'failed-precondition');
    call.on = true;
    const again = await call('boss', {}, { locked: true });
    ok('locked again by hand, now with the later photo in it', again.locked === true && lockOf(db, 'photos/p9') === 'j1' && db.store.get('leads/L1/jobs/j1').recordLock.by === 'boss');
    db.store.get('leads/L1/jobs/j1').stage = 'install_in_progress'; delete db.store.get('leads/L1/jobs/j1').recordLock;
    ok('a job that is not closed and paid cannot be locked by hand', await refused(call('boss', {}, { locked: true })) === 'failed-precondition');
  }
  {
    // Two jobs: the customer's next job is never frozen by the finished one.
    const db = makeDb(seed({ 'leads/L1/jobs/j2': { stage: 'contract_signed', stageRole: 'active', createdAt: 100 },
      'photos/n1': { leadId: 'L1', companyId: 'co', userId: 'boss', jobId: 'j2', createdAt: 120 },
      'photos/n2': { leadId: 'L1', companyId: 'co', userId: 'boss', createdAt: 130 },
      'estimates/e3': { leadId: 'L1', companyId: 'co', userId: 'boss', signedPrice: { totalCents: 1 }, createdAt: 140 } })), b = makeBucket();
    await onJobWritten({ db, bucket: b.bucket, flag: async () => true }, 'L1', 'j1', BEFORE, AFTER, 1);
    ok('the finished job locks; the next job\'s photo, signed quote and unlabelled new photo stay free', lockOf(db, 'photos/p2') === 'j1' && !lockOf(db, 'photos/n1') && !lockOf(db, 'photos/n2') && !lockOf(db, 'estimates/e3'));
    ok('unlocking one job leaves another locked job\'s rows alone', L.rowsToRelease([{ jobLock: 'j1' }, { jobLock: 'j2' }, { jobLock: 'old' }, {}], 'j1', ['j2']).length === 2);
  }
  {
    const db = makeDb(seed({ 'supplements/s1': { leadId: 'L1', companyId: 'co', status: 'approved' } })), b = makeBucket();
    const deps = { db, bucket: b.bucket, flag: async () => true };
    const r = await onJobWritten(deps, 'L1', 'j1', BEFORE, AFTER, 1);
    ok('an approved supplement not billed yet: it waits, nothing is locked', r.waiting === 'supplement_pending' && db.store.get('leads/L1/jobs/j1').recordLockWaiting === true && !lockOf(db, 'photos/p1'));
    // The supplement's own invoice is paid: money-paper marks the job paid again, and that write locks it.
    db.store.get('supplements/s1').invoicedInvoiceId = 'i5';
    const was = Object.assign({}, db.store.get('leads/L1/jobs/j1'));
    clock = 9000;
    ok('the invoice trigger touches a waiting job when more money settles', (await MP._internal.markJobPaid(db, { leadId: 'L1', jobId: 'j1' })) === 'j1' && db.store.get('leads/L1/jobs/j1').paidInFullAt === 9000);
    const r2 = await onJobWritten(deps, 'L1', 'j1', was, db.store.get('leads/L1/jobs/j1'), 9000);
    ok('then it locks', r2.locked === true && !('recordLockWaiting' in db.store.get('leads/L1/jobs/j1')));
    const n = JSON.stringify(db.store.get('leads/L1/jobs/j1'));
    clock = 9999; await MP._internal.markJobPaid(db, { leadId: 'L1', jobId: 'j1' });
    ok('and an ordinary paid job is not written again', JSON.stringify(db.store.get('leads/L1/jobs/j1')) === n);
  }
  {
    let boom = true;
    const db = makeDb(seed());
    const deps = { db, flag: async () => true, bucket: () => ({ file: () => ({ setMetadata: async () => { if (boom) throw new Error('storage down'); } }) }) };
    let threw = false;
    try { await onJobWritten(deps, 'L1', 'j1', BEFORE, AFTER, 1); } catch (_) { threw = true; }
    ok('files that cannot be marked: the run fails (and is retried), and the job does not claim to be locked', threw && !db.store.get('leads/L1/jobs/j1').recordLock);
    boom = false;
    ok('the retry finishes the lock', (await onJobWritten(deps, 'L1', 'j1', BEFORE, AFTER, 1)).locked === true);
  }
  ok('the trigger retries, and the callable is App Check enforced', JL.jobLockOnJobWrite.__opts.retry === true && JL.jobLockOnJobWrite.__opts.document === 'leads/{leadId}/jobs/{jobId}' && JL.setJobLock.__opts.enforceAppCheck === true);
  const reg = require(path.join(ROOT, 'functions/flags-registry.js')).FIRESTORE_FLAGS.find((f) => f.name === 'jobLock');
  ok('the switch is registered, off, and says finished jobs stay as they are', reg && reg.default === false && /before it is on stay as they are/.test(reg.meaning));

  console.log('\n5. the rules');
  // Structure, not text: allow(rules, path)[verb] = the set of words (calls and field names) in that condition.
  // What each rule lets through is proven by running it: firestore-rules.job-lock.test.js, storage-rules.job-lock.test.js.
  function allow(rules, where) {
    let i = 0;
    for (const w of where) { i = rules.indexOf('match ' + w + ' {', i); if (i < 0) throw new Error('no rule for ' + w); }
    const open = i + 'match '.length + where[where.length - 1].length + 1;
    const body = kit.stripJsComments(rules.slice(open, kit.matchBrace(rules, open)));
    const out = {};
    body.split('allow ').slice(1).forEach((c) => {
      const cut = c.indexOf(':'), words = c.slice(cut).split(';')[0].split(/[^\w]+/);
      c.slice(0, cut).split(',').forEach((v) => { v = v.trim(); if (!out[v]) out[v] = new Set(words); });
    });
    return out;
  }
  const fire = kit.read('firestore.rules'), store = kit.read('storage.rules');
  const LEAD = '/leads/{leadId}';
  const RECORD = [['/photos/{photoId}'], ['/estimates/{estimateId}'], ['/reports/{docId}'], [LEAD, '/documents/{documentId}'], ['/invoices/{invoiceId}']];
  for (const w of RECORD) {
    const r = allow(fire, w), name = w[w.length - 1];
    ok(name + ': the lock is read on delete and on update', r.delete.has('recordUnlocked') && (r.update.has('recordUnlocked') || r.update.has('invoiceRecordLockOk')));
  }
  ok('no client creates or changes the stamp on a photo, an estimate or a report', RECORD.slice(0, 3).every((w) => { const r = allow(fire, w); return r.create.has('jobLock') && r.update.has('jobLock'); }));
  ok('a locked job, and a customer with one, is not deleted', allow(fire, [LEAD, '/jobs/{jobId}']).delete.has('recordLock') && allow(fire, [LEAD]).delete.has('lockedJobs'));
  const FREE = [[LEAD, '/tasks/{taskId}'], [LEAD, '/notes/{noteId}'], [LEAD, '/warrantyClaims/{claimId}'], ['/expenses/{expenseId}'], ['/supplements/{supplementId}']];
  ok('no lock on tasks, notes, warranty claims, costs or supplements', FREE.every((w) => Object.values(allow(fire, w)).every((c) => !['recordUnlocked', 'jobLock', 'recordLock', 'lockedJobs'].some((x) => c.has(x)))));
  // The invoice list: what a locked bill may not change. Everything a payment, refund, void or reminder writes is left out of it.
  const fnPos = fire.indexOf('function invoiceRecordLockOk()'), listPos = fire.indexOf('hasAny([', fnPos) + 7;
  const held = JSON.parse(fire.slice(listPos, fire.indexOf(']', listPos) + 1).split("'").join('"'));
  ok('a locked invoice holds its lines and total, never its payments, balance, status, void or links', ['items', 'total', 'invoiceNumber'].every((k) => held.indexOf(k) >= 0)
    && !['payments', 'amountPaid', 'balanceDue', 'paidAt', 'status', 'deleted', 'voidNote', 'stripePaymentLink', 'stripePaymentUrl', 'sentAt', 'dueDate', 'reminders'].some((k) => held.indexOf(k) >= 0), held.join());
  for (const c of ['photos', 'docs', 'documents', 'reports']) {
    const r = allow(store, ['/' + c + '/{uid}/{allPaths=**}']);
    ok('storage ' + c + '/: a locked job\'s file is neither overwritten nor deleted', r.write.has('storedObjectIsJobLocked') && r.delete.has('storedObjectIsJobLocked'));
  }

  console.log('\n6. the browser');
  {
    const toasts = [], docs = { 'photos/p1': { jobLock: 'j1' }, 'photos/p2': {}, 'leads/L1': { lockedJobs: ['j1'] } };
    const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    const el = { classList: { toggle() {} }, appendChild() {} };
    const w = { _userClaims: { role: 'manager' }, showToast: (m) => toasts.push(m),
      getDoc: async (r) => ({ exists: () => !!docs[r.path], data: () => docs[r.path] }),
      updateDoc: () => Promise.reject(denied()), deleteDoc: () => Promise.reject(denied()),
      writeBatch: () => ({ update() {}, delete() {}, set() {}, commit: () => Promise.reject(denied()) }) };
    w.window = w;
    const doc = { documentElement: el, head: el, body: el, getElementById: () => null, createElement: () => ({ style: {} }), addEventListener() {} };
    vm.runInNewContext(read('docs/pro/js/role-gate.js'), Object.assign(w, { document: doc, console, setTimeout, clearTimeout, Promise, Date, Object, Array, Error }));
    const err = async (p) => { try { await p; return null; } catch (e) { return e; } };
    const e1 = await err(w.updateDoc({ path: 'photos/p1' }, { severity: 'x' }));
    ok('an edit refused by the lock says so in words', e1.code === 'job-locked' && /closed and paid/.test(e1.message) && !/permission/i.test(e1.message));
    const e2 = await err(w.deleteDoc({ path: 'photos/p2' }));
    ok('a refusal for any other reason comes back as it was', e2.code === 'permission-denied');
    const e3 = await err(w.updateDoc({ path: 'leads/L1' }, { 'jobChecklist.a': true }));
    const e4 = await err(w.updateDoc({ path: 'leads/L1' }, { notes: 'x' }));
    ok('on the customer record only a checklist tick is put down to the lock', e3.code === 'job-locked' && e4.code === 'permission-denied');
    const b = w.writeBatch(); b.update({ path: 'photos/p2' }, { order: 1 }); b.update({ path: 'photos/p1' }, { order: 2 });
    ok('a bulk change that includes a locked photo says so too', (await err(b.commit())).code === 'job-locked');
    ok('tellLocked says it once, and only for a lock', (await w.NBDRole.tellLocked(denied(), { path: 'photos/p1' })) === true && (await w.NBDRole.tellLocked(denied(), { path: 'photos/p2' })) === false && toasts.length === 1);
    w.updateDoc = () => Promise.resolve('fine');
    ok('a write that goes through is untouched', (await w.updateDoc({ path: 'photos/p1' }, {})) === 'fine');
  }
  {
    const UI = require(path.join(ROOT, 'docs/pro/js/job-lock.js'));
    ok('a job that was never locked shows nothing', UI.view({ stage: 'closed', paidInFull: true }) === null && UI.html({ id: 'j1' }, true) === '');
    const locked = UI.html({ id: 'j1', recordLock: { at: 1 } }, true);
    ok('a locked job: the chip and Unlock for an owner or manager', />Locked</.test(locked) && /data-jlk-set="unlock"/.test(locked));
    const rep = UI.html({ id: 'j1', recordLock: { at: 1 } }, false);
    ok('a rep sees the chip and who can unlock it, no button', />Locked</.test(rep) && !/<button/.test(rep) && /owner or manager can unlock/.test(rep));
    ok('an unlocked job can be locked again', /data-jlk-set="lock"/.test(UI.html({ id: 'j1', recordUnlock: { byName: '<b>Pat', at: 86400000 } }, true)) && !/<b>Pat/.test(UI.html({ id: 'j1', recordUnlock: { byName: '<b>Pat' } }, true)));
    ok('the help says jobs finished before are not locked', /already finished when locking was turned on are not locked/.test(UI.HELP));
    ok('who sees the button', UI.mayChange({ role: 'manager' }, 'm', {}) && UI.mayChange({}, 'u', { companyId: 'u' }) && !UI.mayChange({ role: 'sales_rep' }, 'r', { userId: 'r' }) && !UI.mayChange({ role: 'viewer' }, 'v', { userId: 'v' }));
  }
  {
    // customer-jobs.js: the lock file is fetched only when a job carries a mark.
    const cj = kit.read('docs/pro/js/customer-jobs.js'), got = [];
    const ctx = vm.createContext({ window: { ScriptLoader: { load: (u) => { got.push(u); return Promise.resolve(); } } }, console, Promise });
    ctx.root = ctx.window;
    vm.runInContext(kit.sliceFn(cj, 'paintLocks') + '\nthis.paintLocks = paintLocks;', ctx);
    try { ctx.paintLocks({}, {}, [{ id: 'a', stage: 'closed', paidInFull: true }], () => {}); } catch (e) { got.push('threw ' + e.message); }
    const none = got.length;
    try { ctx.paintLocks({}, {}, [{ id: 'a', recordLock: { at: 1 } }], () => {}); } catch (e) { got.push('threw ' + e.message); }
    ok('the page fetches the lock file only for a job that carries a mark', none === 0 && got.length === 1 && got[0].indexOf('js/job-lock.js') === 0, got.join());
  }
  {
    // photo-engine.js deletePhotoFromFirebase, run: a locked photo keeps its file.
    const pe = kit.read('docs/pro/js/photo-engine.js');
    const run = async (photo) => {
      const did = [];
      const sdk = { doc: () => ({}), getDoc: async () => ({ id: 'p', exists: () => true, data: () => photo }), deleteDoc: async () => did.push('row'), ref: (_s, p) => p, deleteObject: async (p) => did.push(p) };
      const ctx = vm.createContext({ window: { _storage: {}, _db: {}, _user: { uid: 'u' } }, state: { photoCache: {} }, console: { warn() {}, error() {} }, sdk, Object, Error });
      vm.runInContext(kit.sliceFn(pe, 'deletePhotoFromFirebase').split('await import(').join('await ((() => sdk))(') + '\nthis.del = deletePhotoFromFirebase;', ctx);
      let code = '';
      try { await ctx.del('p'); } catch (e) { code = e.code || e.message; }
      return { did, code };
    };
    const kept = await run({ jobLock: 'j1', storagePath: 'photos/u/a.jpg', leadId: 'L1' }), free = await run({ storagePath: 'photos/u/a.jpg', leadId: 'L1' });
    ok('deleting a locked photo stops before its file is touched; an unlocked one still goes', kept.code === 'job-locked' && kept.did.length === 0 && free.code === '' && free.did.indexOf('row') > 0, JSON.stringify([kept, free]));
    ok('a copy of a locked estimate is not locked', /'signatureSentCents', 'jobLock'\]/.test(kit.read('docs/pro/js/dashboard-bootstrap.module.js')));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
