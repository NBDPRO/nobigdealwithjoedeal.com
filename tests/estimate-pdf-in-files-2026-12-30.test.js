/**
 * tests/estimate-pdf-in-files-2026-12-30.test.js — an exported estimate PDF is
 * filed in the customer's Files (J-135 A5), once per version.
 *
 * Before: the PDF button only downloaded it, and Files said "No documents yet"
 * until somebody uploaded the same file by hand.
 *
 * Draws with the real jsPDF and the real customer-estimate-pdf.js; the server
 * is a small fake. Made-up data.
 */
'use strict';
const path = require('path');
const { webcrypto } = require('crypto');
const { jsPDF } = require(path.join(__dirname, '..', 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
const PRO = path.join(__dirname, '..', 'docs', 'pro', 'js');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const PDF = require(path.join(PRO, 'customer-estimate-pdf.js'));
const F = require(path.join(PRO, 'estimate-pdf-file.js'));

let passed = 0, failed = 0;
const ok = (name, cond, detail) => { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail))); } };

const rows = [], files = {};
let down = false, refreshed = 0;
const g = globalThis;
Object.assign(g, {
  auth: { currentUser: { uid: 'u1' } }, db: {}, storage: {},
  collection: (_d, ...p) => ({ path: p.join('/') }), where: (f, _o, v) => ({ f, v }), query: (c, ...w) => ({ path: c.path, w }),
  getDocs: async (q) => ({ docs: rows.filter((r) => r.path === q.path && q.w.every((x) => r.data[x.f] === x.v)).map((r) => ({ data: () => r.data })) }),
  addDoc: async (c, data) => { rows.push({ path: c.path, data }); }, serverTimestamp: () => 'now',
  ref: (_s, p) => ({ path: p }), getDownloadURL: async (r) => 'https://files.example/' + r.path,
  uploadBytes: async (r, blob, meta) => { if (down) throw new Error('no signal'); files[r.path] = { blob, meta }; },
  NBDCustomerDocs: { refresh: async () => { refreshed++; } },
});

// No date of its own: the paper prints the day it is exported.
const EST = { id: 'est1', name: 'Gutters', grandTotal: 6600, lineItems: [{ description: '6-inch gutters', total: 6600 }] };
const opts = { lead: { firstName: 'Zed', lastName: 'Sample' }, brand: {}, rows: null };
const go = (est, day) => {
  const pdf = new jsPDF('p', 'mm', 'letter');
  PDF.draw(pdf, est, Object.assign({ now: day }, opts));
  return F.file({ pdf, est, leadId: 'L1', filename: 'NBD_Estimate_Zed_Sample_est1.pdf',
    blank: () => new jsPDF('p', 'mm', 'letter'), draw: (p, now) => PDF.draw(p, est, Object.assign({}, opts, { now })) });
};

(async () => {
  const d1 = new Date(2026, 11, 30, 10), d2 = new Date(2027, 0, 4, 10);
  ok('the first export is filed', await go(EST, d1) === 'saved' && rows.length === 1);
  const r = rows[0] && rows[0].data || {}, f = files[r.storagePath] || {};
  ok('...on this customer, as a PDF, under the downloaded name', rows[0].path === 'leads/L1/documents' && r.type === 'application/pdf' && r.name === 'NBD_Estimate_Zed_Sample_est1.pdf' && r.url && r.exportedEstimateId === 'est1', r);
  ok('...the very file, in the writer\'s own folder', /^docs\/u1\/L1\//.test(r.storagePath) && f.blob && f.blob.size === r.size && f.meta.contentType === 'application/pdf');
  ok('...and it is not shared with the customer', !('sharedWithHomeowner' in r) && !('status' in r) && !('signedAt' in r));
  ok('...and the Files list is redrawn', refreshed === 1);

  ok('the same estimate exported again, another day: nothing new', await go(EST, d2) === 'same' && rows.length === 1 && Object.keys(files).length === 1, rows.length);
  const changed = Object.assign({}, EST, { grandTotal: 6700, lineItems: [{ description: '6-inch gutters', total: 6700 }] });
  ok('a changed estimate is filed beside it, marked v2', await go(changed, d2) === 'saved' && rows.length === 2 && rows[1].data.name === 'NBD_Estimate_Zed_Sample_est1_v2.pdf', rows.map((x) => x.data.name));
  ok('...and the first version is untouched', rows[0].data === r && !!files[r.storagePath]);
  ok('back to the first version: still nothing new', await go(EST, d2) === 'same' && rows.length === 2);

  const other = Object.assign({}, EST, { id: 'est2' });
  const both = await Promise.all([go(other, d1), go(other, d1)]);
  ok('a double tap files one', both.join() === 'saved,same' && rows.length === 3, both);
  rows[2].data.deleted = true;
  ok('a filed copy somebody removed can be filed again', await go(other, d1) === 'saved');

  down = true;
  ok('no signal: said, and the export itself is not an error', await go(Object.assign({}, EST, { id: 'est3' }), d1) === 'failed' && !rows.some((x) => x.data.exportedEstimateId === 'est3'));
  down = false;
  ok('...and the next export still works', await go(Object.assign({}, EST, { id: 'est3' }), d1) === 'saved');
  ok('each result has its own words', /saved in Files/.test(F.said('saved')[0]) && /already in Files/.test(F.said('same')[0]) && F.said('failed')[1] === 'warning');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
