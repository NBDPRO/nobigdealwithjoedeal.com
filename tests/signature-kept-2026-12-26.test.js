/**
 * signature-kept-2026-12-26.test.js — a signature somebody drew is never thrown away.
 *   1 the pad (signature-widget.js): turning the phone re-fits the drawing surface and keeps the ink; a blank pad never
 *     counts as signed. Before: signed on the wide pad, saved cut off, or blank, as "signed".
 *   2 a saved, unsigned document opened again from the customer (document-generator.js storedDocHooks) saves a signature on
 *     the same record, can be sent, says so when it could not be stored, and tries again with what was drawn.
 *     Before: "No save handler wired for this document", and both signatures were gone.
 *   3 one signed copy per document: Save, then Download PDF, does not file it again. Before: the second filing hit the
 *     locked copy and told the rep the Notice of Cancellation had the wrong date.
 *   4 a copy signed by a link is locked in Storage, so an in-person save can't land on top of it.
 *   5 customer-documents.js wires all of it, and opens a signed document with no live pad.
 * The same path in a real browser: tests/e2e/phone-inperson-sign.spec.js.
 * Run: node tests/signature-kept-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./helpers/clause-v1-harness');
const kit = require('./lib/doc-evidence-kit');
const ROOT = path.join(__dirname, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : '')); }
}

/** The real widget over one pad whose box the test can resize. The fake canvas keeps the points drawn on it. */
function pad() {
  const box = { width: 358, height: 120, left: 0, top: 0 };
  let ink = [];
  const ctx = {
    scale() {}, beginPath() {}, stroke() {}, fillRect() {}, drawImage() {},
    clearRect() { ink = []; }, moveTo(x, y) { ink.push([x, y]); }, lineTo(x, y) { ink.push([x, y]); },
    getImageData(x, y, w, h) { const n = ink.filter((p) => p[0] >= 0 && p[0] <= w && p[1] >= 0 && p[1] <= h).length; return { data: [0, 0, 0, n ? 255 : 0] }; },
  };
  const on = {}, L = {}, at = { 'data-nbd-sig': 'homeowner' };
  let w = 0;
  const canvas = { style: {}, height: 0, get width() { return w; }, set width(v) { w = v; ink = []; }, getContext: () => ctx,
    getBoundingClientRect: () => box, addEventListener: (t, f) => { on[t] = f; }, dispatchEvent() {}, setPointerCapture() {} };
  const block = { getAttribute: (k) => (at[k] == null ? null : at[k]), setAttribute: (k, v) => { at[k] = v; }, querySelector: (s) => (/canvas/.test(s) ? canvas : null) };
  let reply = null;
  const mk = () => ({ setAttribute() {}, style: {}, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,AA==', outerHTML: '<nbd-x>' });
  const document = { readyState: 'complete', head: { appendChild() {} }, body: {}, documentElement: { outerHTML: '<html></html>' }, createElement: mk, querySelectorAll: (s) => (s === '[data-nbd-sig]' ? [block] : []) };
  const window = { devicePixelRatio: 1, addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); }, parent: { postMessage: (m) => { reply = m; } } };
  vm.runInNewContext(src('docs/pro/js/signature-widget.js'), { window, document, CustomEvent: function () {}, MutationObserver: function () { this.observe = () => {}; }, Image: function () {}, console });
  const e = (x, y) => ({ clientX: x, clientY: y, pointerId: 1, preventDefault() {} });
  return {
    canvas, ink: () => ink, wipe: () => { ink = []; },
    turn(width, quiet) { box.width = width; if (!quiet) (L.resize || []).forEach((f) => f()); },
    draw(pts) { on.pointerdown(e(...pts[0])); pts.slice(1).forEach((p) => on.pointermove(e(...p))); on.pointerup(e(...pts[pts.length - 1])); },
    finalize() { L.message.forEach((f) => f({ data: { __nbd_sig: 'finalize' }, source: null })); return reply; },
  };
}
const wide = (pts) => Math.round(Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])));

const block = (role, more) => '<div class="nbd-sig-block" data-nbd-sig="' + role + '" data-required="true"' + (more || '') + '><canvas class="nbd-sig-canvas"></canvas></div>';
const HTML = '<!DOCTYPE html><html><body><p>Change order</p>' + block('homeowner') + block('rep') + '</body></html>';
const SIGNED = [{ role: 'homeowner', label: 'Homeowner', signedAt: 'x', png: 'data:image/png;base64,AA==' }, { role: 'rep', label: 'Rep', signedAt: 'x', png: 'data:image/png;base64,AA==' }];

/** The real generator in a page-shaped sandbox with a recording store. */
function page(o) {
  const env = H.docs({});
  const log = { uploads: [], updates: [], calls: [], sets: [], toasts: [] };
  const opt = Object.assign({ uploadFails: 0 }, o);
  const showToast = (m, k) => log.toasts.push([String(m), k]);
  Object.assign(env.win, {
    _user: { uid: 'U1' }, db: {}, storage: {}, showToast,
    doc: (...a) => ({ id: a[a.length - 1], path: a.slice(1).join('/') }), collection: (...a) => a.slice(1).join('/'),
    getDocs: async () => ({ forEach() {} }), serverTimestamp: () => 'now',
    ref: (_, p) => p,
    uploadBytes: async (p, blob, meta) => { log.uploads.push([p, meta]); if (opt.uploadFails-- > 0) throw new Error('offline'); },
    updateDoc: async (r, v) => { log.updates.push([r.path, v]); }, setDoc: async (r, v) => { log.sets.push([r.path, v]); },
    _functions: {}, _httpsCallable: (_, name) => async (d) => { log.calls.push([name, d]); return { data: { signLink: 'L' } }; },
    _currentLead: { id: 'L1', firstName: 'Sam', lastName: 'Sample', email: 'sam@example.test', phone: '1' },
    NBDFlags: { enabled: (k) => k === 'docEvidenceFoundation' },
  });
  if (env.sandbox) { env.sandbox.showToast = showToast; env.sandbox.Blob = env.sandbox.Blob || function (x) { this.x = x; }; }
  return { G: env.win.NBDDocGen, win: env.win, log, env };
}
const ROW = { id: 'd1', docType: 'change_order', typeName: 'Change Order', htmlPath: 'documents/U1/L1/a.html', signed: false, legacy: false, status: 'draft' };
const rowWrites = (log) => log.updates.filter((u) => u[0] === 'leads/L1/documents/d1').map((u) => u[1]);

(async () => {
  console.log('\n1. the pad');
  {
    const p = pad();
    p.turn(716);
    ok('the drawing surface follows the box when the phone is turned', p.canvas.width === 716, p.canvas.width);
    p.draw([[400, 60], [500, 40], [690, 70]]);
    ok('ink past the old width is on the surface', p.ink().some((q) => q[0] === 690), p.ink());
    ok('and it is accepted as signed', p.finalize().ok === true);
  }
  {
    const p = pad();
    p.draw([[20, 60], [200, 40], [330, 70]]);
    p.turn(716);
    ok('turned after signing: the signature is still there, same size', wide(p.ink()) === 310, p.ink());
    p.turn(200);
    ok('a narrower box: the whole signature is made to fit', p.ink().length === 3 && p.ink().every((q) => q[0] >= 0 && q[0] <= 200), p.ink());
    ok('…and still signed', p.finalize().ok === true);
  }
  {
    const p = pad();
    p.turn(716, true); // the box changed and no resize event came
    p.draw([[400, 60], [690, 70]]);
    ok('the first touch re-fits a pad nobody told', p.canvas.width === 716);
  }
  {
    const p = pad();
    p.draw([[20, 60], [90, 70]]);
    p.wipe();
    const r = p.finalize();
    ok('a surface with no ink on it is not a signature', r.ok === false && r.missing.join() === 'homeowner', r);
  }

  console.log('\n2. a saved document, opened again');
  {
    const { G, log } = page();
    const h = await G.storedDocHooks('L1', ROW, HTML);
    ok('it can be saved and sent', !!h && ['onSave', 'onPersistFinalized', 'onSendForSignature'].every((k) => typeof h.opts[k] === 'function'));
    ok('the send panel starts with this customer', h.opts.signerEmailDefault === 'sam@example.test' && h.opts.signerNameDefault === 'Sam Sample' && h.opts.leadId === 'L1');
    h.opts.onPersistFinalized('<html>signed</html>', SIGNED); // the viewer does not wait for it
    ok('Save waits for the signed copy and says it is saved', (await h.opts.onSave()) === true);
    ok('stored over the same file, locked', log.uploads.length === 1 && log.uploads[0][0] === ROW.htmlPath && log.uploads[0][1].customMetadata.signed === 'true', log.uploads);
    const w = rowWrites(log);
    ok('the same row reads signed, with who signed', w.length === 1 && w[0].status === 'signed' && w[0].signedSigners.map((s) => s.role).join() === 'homeowner,rep' && !('htmlPath' in w[0]), w);
    ok('the server is asked for the signing record', log.calls.some((c) => c[0] === 'recordInPersonSignature' && c[1].docId === 'd1' && c[1].leadId === 'L1'), log.calls);
    await h.opts.onSendForSignature('a@example.test', { sendEmail: false });
    const s = log.calls.find((c) => c[0] === 'createSignRequest');
    ok('a link is asked for this document, with no email when the panel says so', s && s[1].docId === 'd1' && s[1].sendEmail === false, s);
  }
  {
    // Made from an estimate, or for an address, that has changed since (Lincoln, 2026-12-31).
    const { G, win, env } = page();
    H.load(env, 'docs/pro/js/doc-send-checks.js');
    const PA = win.NBDDocSendChecks, home = '1 Test St, Cincinnati, OH 45202';
    win._currentLead.address = home; win._leadDoc = win._currentLead;
    win._customerEstimates = [{ id: 'E1', grandTotal: 1100 }];
    const stamp = PA.paperStamp(win._customerEstimates[0], win._leadDoc);
    const open = (madeFrom) => G.storedDocHooks('L1', Object.assign({}, ROW, { docType: 'payment_agreement', madeFrom }), HTML);
    const good = await open(stamp);
    ok('up to date: it can be signed here', !!good && !good.held && !!good.opts.onSave, good && good.held);
    win._customerEstimates = [{ id: 'E1', grandTotal: 1000 }]; const old = await open(stamp);
    win._customerEstimates = [{ id: 'E1', grandTotal: 1100 }]; win._currentLead.address = '9 Other Rd, Covington, KY 41011'; const moved = await open(stamp);
    win._currentLead.address = home; const none = await open(null);
    ok('the price or the address changed, or nothing says what it was made from: read, not signed or sent, and the rep is told',
      [old, moved, none].every((h) => h && h.outOfDate && /again/.test(h.held) && !h.opts.onSave && !h.opts.onSendForSignature), [old, moved, none]);
    win._customerEstimates = []; win.getDoc = async () => { throw new Error('offline'); }; const offline = await open(stamp);
    ok('its estimate can\'t be read: nothing is signed, and it is not called out of date', /could not be checked/.test(offline.held) && !offline.outOfDate && !offline.opts.onSave, offline);
    win.getDoc = async () => ({ exists: () => false }); const gone = await open(stamp);
    ok('its estimate was deleted: not signed', gone.outOfDate && /deleted/.test(gone.held), gone);
  }
  {
    const { G, log } = page({ uploadFails: 2 });
    const h = await G.storedDocHooks('L1', ROW, HTML);
    h.opts.onPersistFinalized('<html>signed</html>', SIGNED);
    const r = await h.opts.onSave();
    ok('no signal: not reported as saved, and the row is not stamped', r && r.notSaved === true && rowWrites(log).length === 0, [r, rowWrites(log)]);
    ok('…and the person is told what to do', log.toasts.some((t) => /Signature not saved/.test(t[0]) && t[1] === 'error'), log.toasts);
    h.opts.onPersistFinalized('<html>signed</html>', []); // the pad hands each signature over once
    ok('Save again files the signatures already drawn', (await h.opts.onSave()) === true && rowWrites(log)[0].signedSigners.length === 2, rowWrites(log));
  }
  {
    const { G, log } = page();
    const h = await G.storedDocHooks('L1', Object.assign({}, ROW, { htmlPath: 'documents/U2/L1/a.html' }), HTML);
    h.opts.onPersistFinalized('<html>signed</html>', SIGNED);
    await h.opts.onSave();
    const to = log.uploads[0][0];
    ok('a teammate\'s document: stored in this person\'s folder and the row points there', /^documents\/U1\/L1\/d-[a-z0-9-]+\.html$/.test(to) && rowWrites(log)[0].htmlPath === to, [to, rowWrites(log)]);
  }
  {
    const { G } = page();
    const done = HTML.replace(/data-required="true"/g, 'data-required="true" data-nbd-sig-finalized="1"');
    ok('nothing to sign, or an old row: no hooks', (await G.storedDocHooks('L1', ROW, done)) === null && (await G.storedDocHooks('L1', Object.assign({}, ROW, { legacy: true }), HTML)) === null);
  }

  console.log('\n3. one signed copy per document');
  {
    const { G, log } = page();
    const h = await G.storedDocHooks('L1', ROW, HTML);
    h.opts.onPersistFinalized('<html>signed</html>', SIGNED);
    h.opts.onPersistFinalized('<html>signed</html>', []); // Download PDF tapped while the save is under way
    await h.opts.onSave();
    await h.opts.onPersistFinalized('<html>signed</html>', []); // …and again after it
    ok('Save then Download PDF files it once', log.uploads.length === 1 && rowWrites(log).length === 1, log.uploads);
    await h.opts.onPersistFinalized('<html>signed</html>', [SIGNED[0]]);
    ok('a signature drawn after it was locked is refused out loud', log.uploads.length === 1 && log.toasts.some((t) => /already saved and locked/.test(t[0])), log.toasts);
  }

  console.log('\n4. a copy signed by a link is locked');
  {
    const REAL = ['./path-owner', './ky-insurance-law', './cancel-window', './lead-artifact-paths', './esign-logic', './doc-evidence', './await-briefly', './signed-price', './attic-ack', './attic-gate', 'crypto'];
    const T = 'SIGNKEPTTOKEN0000001';
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const db = kit.makeDb({
      'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Sam', lastName: 'Sample' },
      'leads/L1/documents/d1': { type: 'scope_of_work', typeName: 'Scope of Work', htmlPath: ROW.htmlPath, status: 'sent' },
      ['doc_sign_tokens/' + T]: { status: 'pending', leadId: 'L1', docId: 'd1', ownerUid: 'U1', mintedBy: 'U1', htmlPath: ROW.htmlPath, docTypeName: 'Scope of Work', docType: 'scope_of_work', consentAsked: false, expiresAt: { toMillis: () => Date.now() + 86400000 } },
    });
    const st = kit.makeStorage({ [ROW.htmlPath]: HTML });
    const { fns } = kit.loadHandler('remote-signing.js', db, st, {}, REAL);
    const x = kit.reqRes({ token: T, signedHtml: HTML.replace('data-required="true"><canvas class="nbd-sig-canvas"></canvas>', 'data-required="true" data-nbd-sig-finalized="1"><img src="' + png + '">') });
    await fns.submitSignature(x.req, x.res);
    ok('the signed copy and the original beside it carry the storage lock', x.res.statusCode === 200 && st.saves.length === 2
      && st.saves.some((s) => s[0] === ROW.htmlPath) && st.saves.every((s) => s[1].metadata && s[1].metadata.metadata.signed === 'true'), [x.res.statusCode, x.res.body, st.saves]);
  }

  {
    // Lincoln, J-077 item 3: a change order takes effect only when both have signed, so the alert says it has not yet.
    const alert = async (type) => {
      const REAL = ['./path-owner', './ky-insurance-law', './cancel-window', './lead-artifact-paths', './esign-logic', './doc-evidence', './await-briefly', './signed-price', './attic-ack', './attic-gate', 'crypto'];
      const T = 'SIGNKEPTTOKEN0000002';
      const page = HTML.replace('</body>', '<div class="nbd-sig-block" data-nbd-sig="rep" data-label="Contractor" data-required="true"><canvas class="nbd-sig-canvas"></canvas></div></body>');
      const db = kit.makeDb({
        'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Sam', lastName: 'Sample' },
        'leads/L1/documents/d1': { type, htmlPath: ROW.htmlPath, status: 'sent' },
        ['doc_sign_tokens/' + T]: { status: 'pending', leadId: 'L1', docId: 'd1', ownerUid: 'U1', mintedBy: 'U1', htmlPath: ROW.htmlPath, docType: type, consentAsked: false, expiresAt: { toMillis: () => Date.now() + 86400000 } },
      });
      const { fns } = kit.loadHandler('remote-signing.js', db, kit.makeStorage({ [ROW.htmlPath]: page }), {}, REAL);
      const x = kit.reqRes({ token: T, signedHtml: page.replace('data-required="true"><canvas class="nbd-sig-canvas"></canvas>', 'data-required="true" data-nbd-sig-finalized="1"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==">') });
      await fns.submitSignature(x.req, x.res);
      const bell = (await db.collection('notifications').where('type', '==', 'remote_signature').get()).docs[0];
      return (bell && bell.data().message) || JSON.stringify([x.res.statusCode, x.res.body]);
    };
    const co = await alert('change_order'), other = await alert('scope_of_work');
    ok('a change order waiting on the company: the alert says it is not in effect yet', /This change order is not in effect yet\. Your signature is next: open it/.test(co), co);
    ok('any other document: your signature is next, and nothing about effect', /remotely\. Your signature is next: open it/.test(other), other);
  }

  console.log('\n5. the customer page');
  {
    // The real store's View, with the server's answer, the generator and the viewer faked around it.
    const open = async (row, answer, gen, noSignal) => {
      const seen = { opened: null, bundles: [], clicks: null };
      const strip = { parseFromString: (h) => ({ querySelectorAll: () => [], createElement: () => ({ style: {} }), documentElement: { outerHTML: h.replace(/data-nbd-sig=/g, 'x=') } }) };
      const win = {
        _customerId: 'L1', _customerDocs: [row], _functions: {}, _httpsCallable: () => async () => ({ data: Object.assign({ html: HTML, typeName: 'Change Order', filename: 'c.pdf' }, answer) }),
        NBDDocViewer: { open: (v) => { seen.opened = v; } }, showToast(m) { seen.toast = m; },
        ScriptLoader: { loadBundle: async (b) => { seen.bundles.push(b); win.NBDDocGen = gen; }, load: async (f) => { if (noSignal) throw new Error('offline'); vm.runInNewContext(src('docs/pro/' + f.split('?')[0]), win); } },
        document: { addEventListener: (t, f) => { if (t === 'click' && !seen.clicks) seen.clicks = f; }, getElementById: () => null },
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, DOMParser: function () { return strip; },
      };
      win.window = win;
      vm.runInNewContext(src('docs/pro/js/customer-documents.js'), win);
      win._customerDocs = [row];
      const btn = { textContent: 'View', getAttribute: (k) => (k === 'data-doc-view' ? row.id : null) };
      seen.clicks({ target: { closest: (s) => (s.includes('[data-doc-view]') ? btn : null) }, preventDefault() {} });
      for (let i = 0; i < 20 && !seen.opened; i++) await new Promise((r) => setTimeout(r, 5));
      return seen;
    };
    const hooks = () => ({ opts: { onSave: 1, onPersistFinalized: 1, onSendForSignature: 1, savedSigs: {} }, opened() {} });
    const gen = { storedDocHooks: async () => hooks() };
    const a = await open(ROW, {}, gen);
    ok('unsigned: the generator is fetched and its save and send reach the viewer', a.bundles.join() === 'docgen' && a.opened.onSave === 1 && a.opened.onSendForSignature === 1 && /data-nbd-sig=/.test(a.opened.html), a);
    const b = await open(Object.assign({}, ROW, { signed: true, status: 'signed' }), {}, gen);
    ok('signed: no live pad, nothing to save', !b.opened.onSave && !/data-nbd-sig=/.test(b.opened.html) && b.bundles.length === 0, b);
    const c = await open(ROW, { signedAt: 1 }, gen);
    ok('signed by the link a moment ago: the same', !c.opened.onSave && !/data-nbd-sig=/.test(c.opened.html));
    const d = await open(ROW, {}, undefined);
    ok('the generator did not load: opened to read, with no pad to lose a signature on', !d.opened.onSave && !/data-nbd-sig=/.test(d.opened.html));
    const f = await open(ROW, {}, gen, true);
    ok('no signal: says so', !f.opened && /did not load/.test(f.toast || ''), f);
    const e = await open(Object.assign({}, ROW, { signed: true, status: 'signed', signedSaveFailed: true }), {}, gen);
    ok('signature received but its copy was not saved: a new link can be sent, no pad', e.opened.onSendForSignature === 1 && !e.opened.onSave && !/data-nbd-sig=/.test(e.opened.html), e);
  }

  console.log('\n' + (failed ? '✗' : '✓') + ' signature kept: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
