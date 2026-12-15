/**
 * customer-dedup-2026-12-15.test.js: one duplicate-customer check for every
 * path that adds a customer, and a Merge choice in Find duplicates.
 *
 * Joe (2026-12-15): the Thumbtack copy only compared the 10-digit phone (and
 * many stored phones are Thumbtack's 669 relay numbers); other paths had
 * partial or browser-only checks. Now:
 *   1. customer-match-logic: street (house number + street name, St/Street,
 *      punctuation, near spelling), phone incl. alternate numbers, email, and
 *      full name + ZIP when a record has no street. Confident → attach;
 *      uncertain → review; else create. 669 relay numbers alone never attach.
 *   2. customer-match.js: the I/O wrapper never throws (fails open to
 *      create), logs every decision with IDs and reason codes only.
 *   3. checkCustomerMatch (the browser paths' callable): viewer refused,
 *      a batch is checked against its own earlier rows, IDs only back.
 *   4. wiring: the bridge, Thursday, Cal.com, Add Lead, CSV import and
 *      payment backfill all run the one check.
 *   5. mergeCustomers: owner only, dry run by default, never deletes; jobs
 *      copied as jobs of their own, linked docs re-pointed, the other record
 *      trashed with mergedInto.
 *   6. job cards carry the job name when a customer has more than one; the
 *      old /pro/dashboard/customer/<id> link redirects to the customer page.
 *
 * Run: node tests/customer-dedup-2026-12-15.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const M = require('../functions/customer-match-logic');
const ML = require('../functions/customer-merge-logic');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}

// Synthetic records only (the repo is public): no real names, numbers or addresses.
const LEADS = [
  { id: 'a', firstName: 'Pat', lastName: 'Doe', address: '123 Russell St, Town, OH 45000', phone: '5135550101', source: 'manual' },
  { id: 'b', firstName: 'Sam', lastName: 'Roe', address: '9 Oak Avenue', phone: '6695551234', source: 'thumbtack' },
  { id: 'c', firstName: 'Lee', lastName: 'Kim', email: 'lee@mail-box.net', zip: '45011' },
  { id: 'd', firstName: 'Ann', lastName: 'Lu', phone: '5135550000', altPhone: '5135559999' },
  { id: 'x', firstName: 'Old', lastName: 'Gone', phone: '5135554444', deleted: true },
];
const decide = (p, opts) => M.decide(p, LEADS, opts);

console.log('\n1. the rule');
{
  const s = M.parseStreet('123 N. Russell Street Apt 4, Town, OH 45000');
  ok('street parse: number, direction, name, suffix; unit and city dropped', s.number === '123' && s.dir === 'n' && s.name === 'russell' && s.suffix === 'st', JSON.stringify(s));
  ok('St and Street are the same', M.parseStreet('9 Oak St').key === M.parseStreet('9 Oak Street.').key);
  ok('Ave and Avenue are the same', M.parseStreet('9 Oak Ave').key === M.parseStreet('9 Oak Avenue').key);
  ok('Russel vs Russell is a near street', M.streetMatch(M.parseStreet('123 Russel St'), M.parseStreet('123 Russell Street')) === 'fuzzy');
  ok('a different house number never matches', !M.streetMatch(M.parseStreet('125 Russell St'), M.parseStreet('123 Russell St')));

  let r = decide({ firstName: 'Pat', lastName: 'Doe', address: '123 Russel Street', zip: '45000' });
  ok('near-spelled street + name + ZIP → attach to the existing customer', r.decision === 'attach' && r.leadId === 'a', JSON.stringify(r));
  r = decide({ firstName: 'Pat', lastName: 'Doe', address: '123 Russell St.' });
  ok('same street + same name → attach', r.decision === 'attach' && r.leadId === 'a');
  r = decide({ firstName: 'Zed', lastName: 'Q', phone: '513-555-9999' });
  ok('an alternate phone on file counts', r.decision === 'attach' && r.leadId === 'd');
  r = decide({ email: 'LEE@Mail-Box.net' });
  ok('email (any case) → attach', r.decision === 'attach' && r.leadId === 'c');
  r = decide({ firstName: 'Lee', lastName: 'Kim', zip: '45011' });
  ok('full name + ZIP when a record has no street → attach', r.decision === 'attach' && r.leadId === 'c');
  r = decide({ firstName: 'Sam', lastName: 'Roe', phone: '6695551234', source: 'thumbtack' });
  ok('Thumbtack relay number + same name → attach', r.decision === 'attach' && r.leadId === 'b');
  r = decide({ firstName: 'Bob', lastName: 'Xu', phone: '6695551234', source: 'thumbtack' });
  ok('Thumbtack relay number alone → held for review, never attached', r.decision === 'review' && r.candidateIds.indexOf('b') !== -1);
  r = decide({ firstName: 'Pat', lastName: 'Doe', address: '123 Oak Ave' });
  ok('same name at a different street → a new customer', r.decision === 'create');
  r = decide({ firstName: 'New', lastName: 'Person', address: '1 Elm Ct', phone: '5135557777' });
  ok('nobody alike → create', r.decision === 'create');
  r = decide({ phone: '5135554444' });
  ok('a customer in the trash is not matched', r.decision === 'create');
  r = decide({ firstName: 'Pat', lastName: 'Doe', address: '123 Russell St' }, { excludeIds: ['a'] });
  ok('the record being saved is not matched against itself', r.decision === 'create');
  r = M.decide({ phone: '5135550101' }, LEADS.concat([{ id: 'a2', phone: '5135550101' }]));
  ok('two confident matches → review (never a guess)', r.decision === 'review' && r.candidateIds.length === 2);
  ok('example.com / relay mailboxes never count as the same email', !M.normEmail('a@example.com') && !M.normEmail('x@thumbtack.com') && !M.normEmail('noreply@x.net'));

  const g = M.groupDuplicates(LEADS.concat([{ id: 'e', firstName: 'Pat', lastName: 'Doe', address: '123 Russel St', phone: '5135550101' }]));
  ok('groupDuplicates finds the pair, oldest first, with reasons', g.length === 1 && g[0].ids.join() === 'a,e' && g[0].level === 'strong', JSON.stringify(g));

  const patch = M.attachPatch({ id: 'a', email: '' }, { email: 'p@mail-box.net', phone: '5135550202' }, { sourceId: 'tt_1', label: 'Thumbtack', nowIso: '2026-12-15T12:00:00Z' });
  ok('attach patch: fills a blank email, records the request id', patch && patch.email === 'p@mail-box.net' && JSON.stringify(patch).indexOf('tt_1') !== -1, JSON.stringify(patch));
  ok('attach patch is null when that request is already attached', M.attachPatch({ id: 'a', externalLeadIds: ['tt_1'] }, {}, { sourceId: 'tt_1', label: 'Thumbtack' }) === null);
  const log = JSON.stringify(M.decisionLog(decide({ firstName: 'Pat', lastName: 'Doe', address: '123 Russell St' }), { companyId: 'co', source: 'test' }));
  ok('the decision log holds IDs and reason codes, not the customer\'s details', log.indexOf('Russell') === -1 && log.indexOf('Pat') === -1 && log.indexOf('"a"') !== -1, log);
}

console.log('\n2. the I/O wrapper');
(async () => {
  const CM = require('../functions/customer-match');
  const brokenDb = { collection() { throw new Error('offline'); } };
  const r = await CM.findCustomerMatch(brokenDb, { companyId: 'co', probe: { phone: '5135550101' } });
  ok('a failed lookup fails open to create (a lead is never lost)', r.decision === 'create' && !!r.error);
  const w = await CM.recordDecision(brokenDb, { decision: 'create' }, { companyId: 'co' });
  ok('a failed log never throws', w === null || w === undefined || w === false);

  console.log('\n3. checkCustomerMatch');
  const F = require('../functions/customer-match-fns');
  const logs = [];
  const deps = { db: {}, loadTenantLeads: async () => LEADS, recordDecision: async (db, res, meta) => { logs.push({ res, meta }); } };
  let threw = '';
  try { await F.handleCheckCustomerMatch({ auth: { uid: 'v', token: { role: 'viewer' } }, data: { probe: { phone: '1' } } }, deps); } catch (e) { threw = e.code || e.message; }
  ok('a viewer is refused', /permission/.test(threw), threw);
  threw = '';
  try { await F.handleCheckCustomerMatch({ data: { probe: {} } }, deps); } catch (e) { threw = e.code || e.message; }
  ok('signed out is refused', /unauth/.test(threw), threw);
  const out = await F.handleCheckCustomerMatch({ auth: { uid: 'co', token: {} }, data: { source: 'csv-import', probes: [
    { firstName: 'Pat', lastName: 'Doe', address: '123 Russell Street' },
    { firstName: 'Neo', lastName: 'Vale', phone: '5135558888' },
    { firstName: 'Neo', lastName: 'Vale', phone: '(513) 555-8888' },
  ] } }, deps);
  ok('batch: row 1 matches the CRM', out.results[0].decision === 'attach' && out.results[0].leadId === 'a');
  ok('batch: row 2 is new', out.results[1].decision === 'create');
  ok('batch: row 3 repeats row 2 of the same file', out.results[2].decision === 'attach' && out.results[2].leadId === '__row1', JSON.stringify(out.results[2]));
  ok('results carry IDs and reason codes only', JSON.stringify(out).indexOf('Russell') === -1 && JSON.stringify(out).indexOf('5135550101') === -1);
  ok('matches are logged, plain creates summarised', logs.some((l) => l.res.decision === 'attach') && logs.some((l) => (l.res.reasons || []).some((x) => /^count:/.test(x))));
  ok('cleanProbe keeps only the matching fields', Object.keys(F.cleanProbe({ phone: '1', secret: 'x', notes: 'y' })).join() === 'phone');

  console.log('\n4. wiring');
  // Server paths: load each module fresh and record what it requires
  // (structure, not text). The shared check's behaviour is sections 1-3.
  const Module = require('module');
  const origRequire = Module.prototype.require;
  const uses = {};
  Module.prototype.require = function (id) {
    const me = path.relative(ROOT, this.filename || '').split(path.sep).join('/');
    (uses[me] = uses[me] || new Set()).add(id.split('/').pop());
    return origRequire.apply(this, arguments);
  };
  try {
    for (const m of ['lead-bridge', 'integrations/thursday', 'integrations/calcom']) {
      const p = require.resolve('../functions/' + m);
      Reflect.deleteProperty(require.cache, p);
      require(p);
    }
  } finally { Module.prototype.require = origRequire; }
  const usesBoth = (f) => !!uses[f] && uses[f].has('customer-match') && uses[f].has('customer-match-logic');
  ok('lead bridge loads the shared check', usesBoth('functions/lead-bridge.js'), JSON.stringify([...(uses['functions/lead-bridge.js'] || [])]));
  ok('Thursday calls load the shared check', usesBoth('functions/integrations/thursday.js'));
  ok('Cal.com bookings load the shared check', usesBoth('functions/integrations/calcom.js'));
  const LBL = require('../functions/lead-bridge-logic');
  ok('the phone-only attach is gone from the bridge logic', !('pickPhoneMatch' in LBL) && !('phoneDuplicatePatch' in LBL) && Object.keys(LBL).length > 0);
  ok('Add Lead asks the server first and hides "Create anyway" on a confident match', /NBDCustomerMatch[\s\S]*allowCreate/.test(read('docs/pro/js/lead-dedup.js')));
  ok('CSV import checks the whole file with the server before saving', /NBDCustomerMatch\.checkMany\(/.test(read('docs/pro/js/data-import.js')));
  ok('payment backfill checks before making a new customer', /NBDCustomerMatch\.check\(/.test(read('docs/pro/js/payment-backfill.js')));
  const page = K.parseTags(K.read('docs/pro/dashboard.html'));
  const tags = page.$$('script[src]');
  const at = (n) => tags.findIndex((t) => t.attrs.src.split('?')[0] === 'js/' + n);
  const mc = at('customer-match-client.js');
  ok('the client loads before lead-dedup, deferred', mc !== -1 && at('lead-dedup.js') > mc && 'defer' in tags[mc].attrs);
  const fmap = JSON.parse(K.read('functions/function-map.json'));
  ok('checkCustomerMatch and mergeCustomers are exported', fmap.checkCustomerMatch === './customer-match-fns' && fmap.mergeCustomers === './customer-merge', JSON.stringify([fmap.checkCustomerMatch, fmap.mergeCustomers]));
  ok('the new callables are in the functions catalogue', /`removeDuplicateStripeEntry`[\s\S]*`checkCustomerMatch`[\s\S]*`mergeCustomers`/.test(read('functions/FUNCTIONS_INDEX.md')));

  console.log('\n5. merge');
  ok('merge blocked across companies', /company/.test(ML.mergeBlockedReason({ id: 'k', companyId: 'co' }, { id: 'd', companyId: 'other' }, 'co')));
  ok('merge blocked when the other record is already merged', !!ML.mergeBlockedReason({ id: 'k', companyId: 'co' }, { id: 'd', companyId: 'co', mergedInto: 'z' }, 'co'));
  ok('merge blocked for the same record twice', !!ML.mergeBlockedReason({ id: 'k', companyId: 'co' }, { id: 'k', companyId: 'co' }, 'co'));
  ok('merge allowed for two live records of one company', ML.mergeBlockedReason({ id: 'k', companyId: 'co' }, { id: 'd', userId: 'co' }, 'co') === '');
  const fp = ML.fillPatch({ phone: '5135550101', email: '', customerId: 'NBD-0001' }, { phone: '5135550202', email: 'z@mail-box.net', customerId: 'NBD-0002', address: '1 Elm Ct' });
  ok('fill: blank email and address filled, second phone kept as altPhone, own customer number kept',
    fp.email === 'z@mail-box.net' && fp.address === '1 Elm Ct' && fp.altPhone === '5135550202' && !('customerId' in fp) && !('phone' in fp), JSON.stringify(fp));
  const jobs = ML.jobsToCopy({ id: 'd', stage: 'new', jobType: 'roof' }, []);
  ok('a record with no job yet still brings its work as one job', jobs.length === 1 && jobs[0].id === 'm_d_j1' && jobs[0].data.mergedFromLeadId === 'd');
  ok('re-pointed docs follow the copied job id', ML.repointPatch({ jobId: 'j1' }, 'k', 'd', { j1: 'm_d_j1' }).jobId === 'm_d_j1');
  ok('another company\'s doc is never re-pointed', !ML.docInTenant({ companyId: 'other' }, 'co') && ML.docInTenant({ companyId: 'co' }, 'co'));

  // In-memory Firestore, enough for the merge.
  const store = {};
  const put = (p, d) => { store[p] = Object.assign({}, d); };
  put('companies/co', { ownerId: 'co' });
  put('leads/k', { companyId: 'co', userId: 'co', firstName: 'Pat', phone: '5135550101' });
  put('leads/d', { companyId: 'co', userId: 'co', firstName: 'Pat', phone: '5135550202', email: 'z@mail-box.net' });
  put('leads/d/jobs/j1', { title: 'Roof', stage: 'won' });
  put('leads/d/notes/n1', { text: 'synthetic', jobId: 'j1' });
  put('leads/k/notes/n1', { text: 'keep' });
  put('invoices/i1', { leadId: 'd', companyId: 'co', jobId: 'j1' });
  put('invoices/i2', { leadId: 'd', companyId: 'other' });
  const FV = { serverTimestamp: () => '__ts', arrayUnion: (...v) => ({ __union: v }) };
  function docRef(p) {
    return {
      id: p.split('/').pop(), path: p,
      get: async () => ({ exists: !!store[p], id: p.split('/').pop(), data: () => store[p] && Object.assign({}, store[p]), ref: docRef(p) }),
      collection: (c) => colRef(p + '/' + c),
    };
  }
  function colRef(cp, filters, cap) {
    filters = filters || [];
    const q = {
      doc: (id) => docRef(cp + '/' + (id || ('auto' + Object.keys(store).length))),
      where: (f, op, v) => colRef(cp, filters.concat([[f, v]]), cap),
      limit: (n) => colRef(cp, filters, n),
      select: () => q,
      get: async () => {
        const depth = cp.split('/').length + 1;
        const docs = Object.keys(store).filter((k) => k.indexOf(cp + '/') === 0 && k.split('/').length === depth)
          .filter((k) => filters.every(([f, v]) => store[k][f] === v))
          .map((k) => ({ id: k.split('/').pop(), ref: docRef(k), data: () => Object.assign({}, store[k]) }));
        return { size: docs.length, docs };
      },
    };
    return q;
  }
  const writes = [];
  const apply = (op, ref, data) => {
    writes.push(op + ' ' + ref.path);
    if (op === 'update' && !store[ref.path]) throw new Error('no doc ' + ref.path);
    store[ref.path] = Object.assign({}, store[ref.path] || {}, data);
  };
  const db = {
    collection: (c) => colRef(c),
    batch: () => { const ops = []; return { set: (r, d) => ops.push(['set', r, d]), update: (r, d) => ops.push(['update', r, d]), commit: async () => ops.forEach((o) => apply(o[0], o[1], o[2])) }; },
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, d) => apply('update', r, d), set: (r, d) => apply('set', r, d) }),
  };
  const CMG = require('../functions/customer-merge');
  const call = (auth, data) => CMG.handleMergeCustomers({ auth, data }, { db, FieldValue: FV });
  threw = '';
  try { await call({ uid: 'rep', token: { companyId: 'co', role: 'manager' } }, { keepId: 'k', dupId: 'd' }); } catch (e) { threw = e.code || e.message; }
  ok('a manager cannot merge', /permission/.test(threw), threw);
  const dry = await call({ uid: 'co', token: {} }, { keepId: 'k', dupId: 'd' });
  ok('dry run by default: counts only, nothing written', dry.dryRun === true && writes.length === 0 && dry.jobs === 1 && dry.copied.notes === 1 && dry.repointed.invoices === 1, JSON.stringify(dry));
  const done = await call({ uid: 'co', token: {} }, { keepId: 'k', dupId: 'd', dryRun: false });
  ok('merge writes when asked', done.dryRun === false);
  ok('the other record is trashed with mergedInto, never deleted', store['leads/d'] && store['leads/d'].deleted === true && store['leads/d'].mergedInto === 'k');
  ok('its job lands on the kept record as a job of its own', !!store['leads/k/jobs/m_d_j1'] && store['leads/k/jobs/m_d_j1'].title === 'Roof');
  ok('a note id already taken is copied under a new id; its job follows', !!store['leads/k/notes/m_d_n1'] && store['leads/k/notes/m_d_n1'].jobId === 'm_d_j1' && store['leads/k/notes/n1'].text === 'keep');
  ok('its invoice now names the kept record and the copied job', store['invoices/i1'].leadId === 'k' && store['invoices/i1'].jobId === 'm_d_j1');
  ok('another company\'s invoice is left alone', store['invoices/i2'].leadId === 'd');
  ok('the kept record gains the blank email and the second phone', store['leads/k'].email === 'z@mail-box.net' && store['leads/k'].altPhone === '5135550202');
  ok('the merge is written to customer_merges', Object.keys(store).some((k) => /^customer_merges\//.test(k) && store[k].keepId === 'k' && store[k].dupId === 'd'));
  threw = '';
  try { await call({ uid: 'co', token: {} }, { keepId: 'k', dupId: 'd', dryRun: false }); } catch (e) { threw = e.code || e.message; }
  ok('merging the same pair again is refused', /failed-precondition|already/.test(threw), threw);

  // Find duplicates: run the real dup-review.js over a fake callable.
  const calls = [];
  const asked = [];
  let answer = true;
  const W = {
    document: { readyState: 'complete', getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {} }), addEventListener() {}, body: { appendChild() {} } },
    addEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    console: { log() {}, warn() {}, error() {} },
    _user: { uid: 'co' }, _userClaims: {},
    _leads: [{ id: 'k', firstName: 'Pat', lastName: 'Doe', customerId: 'NBD-1' }, { id: 'd', firstName: 'Pat', lastName: 'Doe', customerId: 'NBD-2', dupReview: { status: 'pending', candidateIds: ['k'] } }],
    _functions: {},
    _httpsCallable: (_f, name) => async (data) => { calls.push([name, data]); return { data: { ok: true, dryRun: data.dryRun, keepId: data.keepId, dupId: data.dupId, jobs: 1, copied: {}, repointed: { invoices: 1 }, filled: [] } }; },
    nbdConfirm: async (m) => { asked.push(m); return answer; },
    showToast() {}, loadLeads: async () => {},
  };
  W.window = W;
  K.loadInVm('docs/pro/js/dup-review.js', W);
  const DR = W.__NBD_DUP_REVIEW;
  const held = DR.heldGroups(W._leads);
  ok('records held for review show up in Find duplicates', held.length === 1 && held[0].leads.map((l) => l.id).sort().join() === 'd,k', JSON.stringify(held.map((g) => g.key)));
  const ownerCan = DR._canMerge();
  W._userClaims = { role: 'viewer' };
  ok('the owner can merge; a viewer cannot', ownerCan === true && DR._canMerge() === false);
  W._userClaims = {};
  answer = false;
  const no = await DR.mergeGroup('k', ['d']);
  ok('Merge asks the server for a dry run, shows it, and writes nothing on No', no === false && calls.length === 1 && calls[0][0] === 'mergeCustomers' && calls[0][1].dryRun === true && asked.length === 1 && asked[0].indexOf('NBD-2') !== -1, JSON.stringify(calls));
  answer = true;
  const yes = await DR.mergeGroup('k', ['d']);
  ok('on Yes it writes after a fresh dry run', yes === true && calls.length === 3 && calls[1][1].dryRun === true && calls[2][1].dryRun === false && calls[2][1].dupId === 'd', JSON.stringify(calls));
  const RG = K.loadInVm('docs/pro/js/role-gate.js', {}, { dom: true }).NBDRole;
  ok('Merge is hidden from a viewer by role-gate', RG._hideSelectors.includes('[data-dup-act="merge"]') && RG._hideSelectors.length > 10);

  console.log('\n6. job cards and the old customer link');
  ok('job cards carry the job name when a customer has more than one', /_jobLabelFor[\s\S]*kc-job/.test(read('docs/pro/js/crm-pipeline.js')));
  const fb = JSON.parse(read('firebase.json'));
  const redirects = (fb.hosting && (Array.isArray(fb.hosting) ? fb.hosting[0] : fb.hosting).redirects) || [];
  const r1 = redirects.find((r) => r.source === '/pro/dashboard/customer/:id');
  ok('/pro/dashboard/customer/<id> redirects to the customer page', !!r1 && r1.destination === '/pro/customer?id=:id', JSON.stringify(r1));

  console.log('\n7. the read-only report');
  const R = require('../scripts/dedup-report');
  const leads = LEADS.concat([{ id: 'e', firstName: 'Pat', lastName: 'Doe', address: '123 Russel St', phone: '5135550101', customerId: 'NBD-9001', createdAt: '2026-12-01T00:00:00Z' }]);
  const text = await R.run([], { db: {}, leads });
  ok('report lists the group by lead ID and customer number', /Group 1 · strong/.test(text) && /\ba\b/.test(text) && /NBD-9001/.test(text), text);
  ok('report holds no names, phones or addresses', !/Pat|Doe|Russel|5135550101/.test(text));
  ok('report leaves deleted customers out', text.indexOf(' x ') === -1);
  threw = '';
  try { await R.run(['--apply'], { db: {}, leads }); } catch (e) { threw = e.message; }
  ok('report refuses --apply (it never writes)', /never writes/.test(threw));
  const js = JSON.parse(await R.run(['--json'], { db: {}, leads }));
  ok('--json gives the same groups', js.groups.length === 1 && js.groups[0].records.length === 2 && js.groups[0].suggestedKeep === js.groups[0].records[0].leadId);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
