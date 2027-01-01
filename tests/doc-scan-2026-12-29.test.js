/**
 * tests/doc-scan-2026-12-29.test.js
 *
 * ADD-13: scan a paper of several pages into one PDF on the customer's documents (docs/pro/js/doc-scan.js, flag
 * docScanner, default OFF), filed by the upload the Documents tab already has. A picture of a check is refused.
 * Run: node tests/doc-scan-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
const S = require('../docs/pro/js/doc-scan.js');

let pass = 0; const fails = [];
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); } };

(async () => {
  console.log('\n1. Straightening');
  const q = [{ x: 20, y: 10 }, { x: 90, y: 25 }, { x: 80, y: 95 }, { x: 5, y: 70 }];
  const m = S.mapping(q);
  const at = (u, v) => { const d = m[6] * u + m[7] * v + 1; return [(m[0] * u + m[1] * v + m[2]) / d, (m[3] * u + m[4] * v + m[5]) / d]; };
  ok('each corner of the page is the corner that was dragged', [[0, 0], [1, 0], [1, 1], [0, 1]].every((c, i) => { const p = at(c[0], c[1]); return Math.abs(p[0] - q[i].x) < 1e-6 && Math.abs(p[1] - q[i].y) < 1e-6; }));
  // A photo that is dark outside the paper and light inside: the finished page is light from edge to edge.
  const W = 100, H = 100, px = new Uint8ClampedArray(W * H * 4).fill(255);
  const inside = (x, y) => q.every((a, i) => { const b = q[(i + 1) % 4]; return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0; });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = inside(x + 0.5, y + 0.5) ? 240 : 20; px.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3); }
  const size = S.outSize(q), out = S.straighten(px, W, H, q, size.w, size.h);
  let light = 0; for (let i = 0; i < out.length; i += 4) if (out[i] > 200) light++;
  ok('only the paper is left', light / (size.w * size.h) > 0.95 && out.length === size.w * size.h * 4, light / (size.w * size.h));
  const same = S.straighten(px, W, H, S.corners(W, H), W, H);
  ok('corners left alone: the photo as it is', same.every((v, i) => Math.abs(v - px[i]) <= 1));
  ok('crossed or folded corners are caught', S.isConvex(q) && !S.isConvex([q[0], q[2], q[1], q[3]]) && !S.isConvex([q[1], q[0], q[3], q[2]]) && !S.isConvex([q[0], q[0], q[2], q[3]]));
  ok('a page is shrunk, never enlarged', S.outSize(S.corners(3400, 1700)).w === 1700 && S.outSize(S.corners(300, 200)).w === 300);
  const up = S.placeOnPage(850, 1100), wide = S.placeOnPage(2000, 1000);
  ok('a page sits whole and centered on letter paper', up.orientation === 'portrait' && Math.abs(up.w - 8.5) < 1e-9 && Math.abs(up.h - 11) < 1e-9 && wide.orientation === 'landscape' && wide.w === 11 && wide.x === 0 && Math.abs(wide.y - 1.5) < 1e-9, [up, wide]);

  console.log('\n2. What can be saved');
  ok('a check is refused, with what to do instead', /bank account number/.test(S.refusal('check', 3)) && /number, amount and date/.test(S.refusal('check', 3)));
  ok('no type, no pages, too many pages', S.refusal('', 1) && S.refusal('nope', 1) && S.refusal('other', 0) && S.refusal('other', S.MAX_PAGES + 1) && S.refusal('other', S.MAX_PAGES) === '');
  ok('the file says what it is', S.fileName('insurer_scope', new Date(2027, 0, 5)) === 'Insurer-scope-2027-01-05.pdf');

  console.log('\n3. How it is filed');
  const up1 = async (scan, flags) => {
    const rows = [], loads = [];
    const w = { _customerId: 'lead1', auth: { currentUser: { uid: 'u1' } }, storage: {}, db: {}, ref: (s, p) => p, uploadBytes: async () => {}, getDownloadURL: async () => 'https://files.example/x', collection: (...a) => a.slice(1).join('/'),
      addDoc: async (c, d) => { rows.push([c, d]); }, serverTimestamp: () => 'now', NBDFlags: { enabled: (n) => (flags || []).includes(n) }, ScriptLoader: { load: async (s) => { loads.push(s); } }, addEventListener() {},
      NBDPaperCert: { collect: async () => { w.certAsked = true; return { docType: 'contract', signedOn: '2027-01-01' }; } } };
    const ctx = vm.createContext({ window: w, document: { getElementById: () => ({ click() {} }) }, console, showToast() {} });
    vm.runInContext(read('customer-signed-doc-upload.js'), ctx);
    const res = await ctx.handleSignedDocUpload({ files: [{ name: 'Insurer-scope.pdf', type: 'application/pdf', size: 10 }], value: 'x' }, scan);
    return { res, row: rows[0] && rows[0][1], where: rows[0] && rows[0][0], loads, w };
  };
  const scope = await up1({ kind: 'insurer_scope' }, ['docClauseSetV1']);
  ok('an insurer scope: on the customer, as a scan, never as signed', scope.res === true && scope.where === 'leads/lead1/documents' && scope.row.source === 'scan_upload' && scope.row.scanKind === 'insurer_scope' && !('status' in scope.row) && !scope.w.certAsked, scope.row);
  const signed = await up1(undefined);
  ok('a signed paper: the row an uploaded signed paper gets today', JSON.stringify(signed.row) === JSON.stringify({ name: 'Insurer-scope.pdf', url: 'https://files.example/x', type: 'application/pdf', size: 10, uploadedAt: 'now', uploadedBy: 'u1', source: 'signed_upload', status: 'signed' }), signed.row);
  const cert = await up1(undefined, ['docClauseSetV1']);
  ok('with paper certification on, a signed scan waits for it too', cert.row.status === 'wet_signed_uploaded' && cert.w.certAsked === true);
  ok('flag off: the scanner is not fetched; on: it is', signed.loads.length === 0 && (await up1(undefined, ['docScanner'])).loads.some((s) => /doc-scan\.js/.test(s)));
  const cd = read('customer-documents.js');
  const w2 = { addEventListener() {} };
  vm.runInContext(cd, vm.createContext({ window: w2, document: { addEventListener() {}, getElementById: () => null }, console }));
  const n = w2.NBDCustomerDocs.normalize('d1', scope.row);
  ok('the list names it and does not call it signed or generated', n.scanLabel === 'Insurer scope' && n.signed === false && n.generated === false && n.sharedWithHomeowner === false && n.isPdf === true, n);
  ok('an older row has no such label', w2.NBDCustomerDocs.normalize('d2', signed.row).scanLabel === '' && w2.NBDCustomerDocs.normalize('d2', signed.row).signed === true);
  ok('the phone list has the row only with the flag', /const pagesBtn = window\.NBDFlags && window\.NBDFlags\.enabled\('docScanner'\) \? /.test(read('dashboard-actions.js')));
  ok('nothing on the paper is read: no model, no text recognition', !/callClaude|claudeProxy|fetch\(|httpsCallable/.test(read('doc-scan.js')));

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  process.exit(fails.length ? 1 : 0);
})();
