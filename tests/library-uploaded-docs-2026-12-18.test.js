/**
 * tests/library-uploaded-docs-2026-12-18.test.js — the Template Library's
 * "Uploaded Documents" panel read ONLY the old top-level `documents` list.
 * Every customer-page upload (signed-doc upload, drag-and-drop, generated
 * docs) is written to leads/{leadId}/documents, so none of them ever showed
 * up there. loadDocs must also list the rep's customers' documents.
 * Fake data only. Zero deps. Run: node tests/library-uploaded-docs-2026-12-18.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const API = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'dashboard-api.js'), 'utf8').replace(/\r\n/g, '\n');
const s = API.indexOf('async function loadDocs(){');
const fn = s >= 0 ? API.slice(s, API.indexOf('\n}\n', s) + 3) : '';

function snap(rows) { return { docs: rows.map((r) => ({ id: r.id, data: () => r })) }; }

async function run(store, leads, failPaths) {
  const wrap = { innerHTML: '' };
  const reads = [];
  const sandbox = {
    window: { _user: { uid: 'u1' }, _db: {}, where: () => ({}), _leads: leads },
    document: { getElementById: (id) => (id === 'uploadedDocsWrap' ? wrap : null) },
    console: { error() {}, warn() {} },
    collection: (db, ...segs) => ({ path: segs.join('/') }),
    query: (c) => c,
    getDocs: (q) => {
      reads.push(q.path);
      if ((failPaths || []).includes(q.path)) return Promise.reject(new Error('permission-denied'));
      return Promise.resolve(snap(store[q.path] || []));
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fn + '\nglobalThis.__p = loadDocs();', sandbox);
  await sandbox.__p;
  return { html: wrap.innerHTML, reads };
}

(async () => {
  console.log('UPLOADED DOCUMENTS LISTS CUSTOMER UPLOADS');
  ok('loadDocs found (positive control)', fn.length > 200);

  const leads = [
    { id: 'leadA', firstName: 'Test', lastName: 'Person', updatedAt: { seconds: 200 } },
    { id: 'leadB', name: 'Sample Homeowner', updatedAt: { seconds: 100 } },
    { id: 'leadGone', name: 'Deleted One', deleted: true },
  ];
  const store = {
    documents: [{ id: 'd0', name: 'Old library file', category: 'Contract', url: 'https://example.test/a.pdf', userId: 'u1' }],
    'leads/leadA/documents': [{ id: 'd1', name: 'signed_contract.pdf', url: 'https://example.test/b.pdf', source: 'signed_upload', uploadedAt: { seconds: 300 } }],
    'leads/leadB/documents': [{ id: 'd2', name: 'roof_photos.pdf', url: 'javascript:alert(1)', source: 'dnd_upload', uploadedAt: { seconds: 250 } }],
    'leads/leadGone/documents': [{ id: 'd3', name: 'should_not_show.pdf' }],
  };
  const r = await run(store, leads);
  ok('the old top-level list still shows', /Old library file/.test(r.html), r.html);
  ok('a customer-page upload now shows', /signed_contract\.pdf/.test(r.html), r.html);
  ok('…from every live customer', /roof_photos\.pdf/.test(r.html), r.html);
  ok('…named by its customer', /Test Person/.test(r.html) && /Sample Homeowner/.test(r.html), r.html);
  ok('…with a link to that customer\'s documents', /customer\.html\?id=leadA#documentsTab/.test(r.html), r.html);
  ok('a deleted customer\'s documents are not read', !r.reads.includes('leads/leadGone/documents'), r.reads.join());
  ok('an unsafe url is never put in an href', !/javascript:/.test(r.html), r.html);
  ok('newest first', r.html.indexOf('signed_contract.pdf') < r.html.indexOf('roof_photos.pdf'));

  const r2 = await run(store, leads, ['leads/leadB/documents']);
  ok('one customer failing to read does not blank the panel', /signed_contract\.pdf/.test(r2.html) && !/Could not load/.test(r2.html), r2.html);

  const r3 = await run({ 'leads/leadA/documents': store['leads/leadA/documents'] }, leads.slice(0, 1));
  ok('customer uploads show even with no top-level documents', /signed_contract\.pdf/.test(r3.html), r3.html);

  // Every customer is read, not only the most recent: a file on the oldest of
  // 130 customers still shows, and reads go out in batches of at most 25.
  const many = [];
  for (let i = 0; i < 130; i++) many.push({ id: 'lead' + i, name: 'Sample ' + i, updatedAt: { seconds: 1000 - i } });
  let inFlight = 0, peak = 0;
  const wrap4 = { innerHTML: '' };
  const sb4 = {
    window: { _user: { uid: 'u1' }, _db: {}, where: () => ({}), _leads: many },
    document: { getElementById: (id) => (id === 'uploadedDocsWrap' ? wrap4 : null) },
    console: { error() {}, warn() {} },
    collection: (db, ...segs) => ({ path: segs.join('/') }),
    query: (c) => c,
    getDocs: (q) => { inFlight++; peak = Math.max(peak, inFlight);
      return new Promise((res) => setTimeout(() => { inFlight--; res(snap(q.path === 'leads/lead129/documents' ? [{ id: 'old', name: 'oldest_customer_file.pdf', url: 'https://example.test/o.pdf' }] : [])); }, 1)); },
  };
  vm.createContext(sb4);
  vm.runInContext(fn + '\nglobalThis.__p = loadDocs();', sb4);
  await sb4.__p;
  ok('an older customer\'s file shows too (no most-recent cap)', /oldest_customer_file\.pdf/.test(wrap4.innerHTML), wrap4.innerHTML.slice(0, 200));
  ok('customer reads go out at most 25 at a time', peak <= 26 && peak >= 2, 'peak ' + peak);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
