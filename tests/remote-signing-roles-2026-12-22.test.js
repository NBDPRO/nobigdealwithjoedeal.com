/**
 * remote-signing-roles-2026-12-22.test.js — a link sent to the homeowner is signed by the homeowner's side only, and a
 * link that can no longer be signed says why.
 *   1 the served page: the company's box is text, not a pad; the real widget asks for the homeowner's signature only
 *   2 the stored record: ink in a company box is never kept; a homeowner's signature is required
 *   3 documents only the company signs, co-owners, added signers
 *   4 every closed link names its own reason, and sign-page.js titles it by that reason
 * Real handlers (tests/lib/doc-evidence-kit.js), the real generator, the real signature-widget.js and sign-page.js.
 * Run: node tests/remote-signing-roles-2026-12-22.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/doc-evidence-kit');
const H = require('./helpers/clause-v1-harness');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); }
}

const REAL = ['./path-owner', './ky-insurance-law', './cancel-window', './lead-artifact-paths', './esign-logic', './doc-evidence', './await-briefly', './signed-price', './attic-ack', './attic-gate', 'crypto'];
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const P = 'documents/U1/L1/d-1.html';
const T = 'SIGNROLESTOKEN000001';

const block = (role, label, required) => '<div class="nbd-sig-block" data-nbd-sig="' + role + '" data-label="' + label + '" data-required="' + (required === false ? 'false' : 'true') + '">'
  + '<div class="nbd-sig-label">' + label + '</div><canvas class="nbd-sig-canvas"></canvas><div class="nbd-sig-controls"><button type="button" data-nbd-sig-action="clear">Clear</button>'
  + '<span class="nbd-sig-state"></span></div><div class="nbd-sig-print-name">Print Name &amp; Date</div></div>';
const docOf = (...blocks) => '<!DOCTYPE html>\n<html><head><title>Agreement</title></head><body><p>Roof work at 9 Sample St.</p>' + blocks.join('\n') + '</body></html>';
const HOME = block('homeowner', 'Homeowner');
const REP = block('rep', 'Authorized NBD Representative');

/** The blocks of a document: [{ role, html, required, pad, final }]. The fixtures and the generator put no nested sig blocks. */
function blocksOf(html) {
  return String(html).split(/(?=<div\b[^>]*\bdata-nbd-sig=")/).slice(1).map((h) => ({
    role: /data-nbd-sig="([^"]*)"/.exec(h)[1], open: h.slice(0, h.indexOf('>') + 1), html: h, required: !/data-required="false"/.test(h.slice(0, h.indexOf('>'))),
    pad: /<canvas\b[^>]*nbd-sig-canvas/.test(h), final: /data-nbd-sig-finalized="1"/.test(h.slice(0, h.indexOf('>'))),
  }));
}
/** What the browser sends back after `roles` were drawn on. */
function sign(html, roles) {
  return blocksOf(html).reduce((out, b) => {
    if (roles.indexOf(b.role) === -1) return out;
    const s = b.html.replace(/>/, ' data-nbd-sig-finalized="1" data-nbd-sig-signed-at="2026-12-22T15:00:00.000Z">')
      .replace(/<canvas\b[^>]*><\/canvas>/, '<img src="' + PNG + '">');
    // a pad the page did not offer: the ink is put in anyway
    return out.replace(b.html, () => (s.indexOf(PNG) === -1 ? s.replace(/>/, '><img src="' + PNG + '">') : s));
  }, html);
}

/** The real signature-widget.js over a document's blocks: which pads are live, and what finalize answers once `drawn` are signed. */
function widget(html, drawn) {
  const noop = () => new Proxy({}, { get: () => () => {}, set: () => true });
  const els = blocksOf(html).map((b) => {
    const at = { 'data-nbd-sig': b.role, 'data-required': b.required ? 'true' : 'false', 'data-nbd-sig-finalized': b.final ? '1' : null };
    const on = {};
    const canvas = b.pad ? { on, style: {}, getContext: noop, getBoundingClientRect: () => ({ width: 300, height: 120, left: 0, top: 0 }), addEventListener: (t, f) => { on[t] = f; }, dispatchEvent() {}, setPointerCapture() {} } : null;
    return { role: b.role, canvas, getAttribute: (k) => (at[k] == null ? null : at[k]), setAttribute: (k, v) => { at[k] = v; }, querySelector: (s) => (/canvas/.test(s) ? canvas : null) };
  });
  const L = {}; let reply = null;
  const mk = () => ({ setAttribute() {}, style: {}, getContext: noop, toDataURL: () => PNG, outerHTML: '<nbd-x>' });
  const document = { readyState: 'complete', head: { appendChild() {} }, body: {}, documentElement: { outerHTML: '<html></html>' }, createElement: mk, querySelectorAll: (s) => (s === '[data-nbd-sig]' ? els : []) };
  const window = { addEventListener: (t, f) => { L[t] = f; }, parent: { postMessage: (m) => { reply = m; } } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/signature-widget.js'), 'utf8'),
    { window, document, CustomEvent: function () {}, MutationObserver: function () { this.observe = () => {}; }, Image: function () {}, console });
  const e = (x) => ({ clientX: x, clientY: x, pointerId: 1, preventDefault() {} });
  els.filter((x) => x.canvas && drawn.indexOf(x.role) !== -1).forEach((x) => { x.canvas.on.pointerdown(e(5)); x.canvas.on.pointermove(e(40)); x.canvas.on.pointerup(e(40)); });
  L.message({ data: { __nbd_sig: 'finalize' }, source: null });
  return { pads: els.filter((x) => x.canvas).map((x) => x.role), reply };
}

function world(html, tok, meta) {
  const db = kit.makeDb({
    'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Sam', lastName: 'Sample', email: 'sam@example.test' },
    'leads/L1/documents/d1': Object.assign({ type: 'scope_of_work', typeName: 'Scope of Work', htmlPath: P, status: 'sent' }, meta || {}),
    ['doc_sign_tokens/' + T]: Object.assign({ status: 'pending', leadId: 'L1', docId: 'd1', ownerUid: 'U1', mintedBy: 'U1', htmlPath: P, docTypeName: 'Scope of Work', docType: 'scope_of_work',
      consentAsked: false, expiresAt: { toMillis: () => Date.now() + 86400000 } }, tok || {}),
  });
  const st = kit.makeStorage({ [P]: html });
  const { fns } = kit.loadHandler('remote-signing.js', db, st, {}, REAL);
  const call = async (fn, body) => { const x = kit.reqRes(body); await fns[fn](x.req, x.res); return { status: x.res.statusCode, body: x.res.body || {} }; };
  return { db, serve: () => call('getSignDocument', { token: T }), submit: (signedHtml) => call('submitSignature', { token: T, signedHtml }),
    row: () => db._get ? db._get('leads/L1/documents/d1') : null, token: async () => (await db.doc('doc_sign_tokens/' + T).get()).data(),
    stored: async () => (await st.getStorage().bucket().file(P).download())[0].toString('utf8') };
}

(async () => {
  console.log('\n1. the served page');
  const env = H.docs({});
  const signers = [{ role: 'homeowner', label: 'Homeowner', required: true }, { role: 'rep', label: 'Authorized NBD Representative', required: true }];
  const contract = env.win.NBDDocGen._injectSignatureAssets(H.render(env, 'renderContract', H.VARIANTS.oh_cash || H.VARIANTS[Object.keys(H.VARIANTS)[0]], { signers }));
  ok('fixture: the generator writes two pads, both required', blocksOf(contract).length === 2 && blocksOf(contract).every((b) => b.pad && b.required));
  for (const [name, html, tok] of [['a generated contract', contract, { docType: 'contract' }], ['a plain two-signer document', docOf(HOME, REP), {}]]) {
    const w = world(html, tok);
    const g = await w.serve();
    const bs = blocksOf(g.body.html || '');
    ok(name + ': only the homeowner has a pad', g.status === 200 && bs.length === 2 && bs[0].pad && bs[0].required && !bs[1].pad && !bs[1].required, JSON.stringify(bs.map((b) => [b.role, b.pad, b.required])));
    ok(name + ': the company box has no buttons and one line saying whose it is', !!bs[1] && !/<button/.test(bs[1].html) && (bs[1].html.match(/For your contractor to sign\./g) || []).length === 1);
    ok(name + ': the label of the company box still prints', !!bs[1] && /nbd-sig-label">[^<]+</.test(bs[1].html));
    const blank = widget(g.body.html, []), signed = widget(g.body.html, ['homeowner']);
    ok(name + ': the page asks for the homeowner alone', JSON.stringify(blank.pads) === '["homeowner"]' && blank.reply.ok === false && JSON.stringify(blank.reply.missing) === '["homeowner"]', JSON.stringify([blank.pads, blank.reply]));
    ok(name + ': the homeowner signs once and can submit', signed.reply.ok === true && signed.reply.signers.length === 1, JSON.stringify(signed.reply));
    const s = await w.submit(sign(g.body.html, ['homeowner']));
    ok(name + ': that submission is accepted', s.status === 200 && s.body.ok === true && (await w.token()).status === 'signed', JSON.stringify(s));
    const rec = await w.stored(), rb = blocksOf(rec);
    ok(name + ': the record holds the homeowner\'s signature and the company box as it was sent', rb[0].final && rb[0].html.indexOf(PNG) !== -1 && rec.indexOf(blocksOf(html)[1].html.slice(0, 200)) !== -1 && !rb[1].final && rb[1].pad);
  }

  console.log('\n2. the stored record');
  {
    const src = docOf(HOME, REP);
    const w = world(src); // a page opened before the change: it still had both pads, and both were drawn on
    const s = await w.submit(sign(src, ['homeowner', 'rep']));
    const rb = blocksOf(await w.stored());
    ok('ink in the company box is not kept, the homeowner\'s is', s.status === 200 && rb[0].final && !rb[1].final && rb[1].html.indexOf(PNG) === -1 && rb[1].pad, JSON.stringify(s));
    const row = (await w.db.doc('leads/L1/documents/d1').get()).data();
    ok('the document reads signed, with its evidence', row.status === 'signed' && row.signatureEvidence && row.signatureEvidence.path === 'remote_link' && row.originalSha256 === kit.sha256(src) && row.signatureEvidence.documentSha256 === kit.sha256(src));
  }
  for (const [name, html, roles] of [
    ['only the company box', docOf(HOME, REP), ['rep']],
    ['a "contractor" box from an older document', docOf(HOME, block('contractor', 'Contractor')), ['contractor']],
    ['only an added witness', docOf(HOME, REP, block('witness', 'Witness', false)), ['witness']],
    ['nothing', docOf(HOME, REP), []],
  ]) {
    const w = world(html);
    const s = await w.submit(sign(html, roles));
    ok('signed: ' + name + ' → refused, the link still works', s.status === 422 && (await w.token()).status === 'pending' && (await w.stored()) === html, JSON.stringify(s));
  }
  {
    const repDone = REP.replace('data-required="true"', 'data-required="true" data-nbd-sig-finalized="1" data-nbd-sig-signed-at="2026-12-20T15:00:00.000Z"').replace(/<canvas[^>]*><\/canvas>/, '<img src="' + PNG + '" class="nbd-sig-img">');
    const src = docOf(HOME, repDone);
    const w = world(src);
    const g = await w.serve();
    ok('a company signature already on the document is shown', g.body.html.indexOf(repDone) !== -1);
    await w.submit(sign(g.body.html, ['homeowner']));
    ok('...and stays in the record byte for byte', (await w.stored()).indexOf(repDone) !== -1);
  }

  console.log('\n3. other signers');
  {
    const src = docOf(REP);
    const w = world(src);
    const g = await w.serve();
    ok('a document only the company signs is served as stored', g.body.html === src);
    ok('...and signs as before', (await w.submit(sign(src, ['rep']))).status === 200 && blocksOf(await w.stored())[0].final);
  }
  {
    const src = docOf(HOME, block('homeowner2', 'Homeowner (co-owner)'), REP);
    const w = world(src);
    const one = await w.submit(sign(src, ['homeowner']));
    ok('co-owner missing: refused with the co-owner message', one.status === 422 && /Both owners must sign/.test(one.body.error), JSON.stringify(one));
    const g = await w.serve();
    ok('both owners keep their pads, the company does not', JSON.stringify(widget(g.body.html, []).pads) === '["homeowner","homeowner2"]');
    ok('both owners signed: accepted', (await w.submit(sign(g.body.html, ['homeowner', 'homeowner2']))).status === 200);
  }
  {
    const src = docOf(HOME, block('other', 'Spouse', false), block('other', 'Project Manager', false), block('witness', 'Witness', false));
    const w = world(src);
    const g = await w.serve();
    const pads = blocksOf(g.body.html).filter((b) => b.pad).map((b) => /data-label="([^"]*)"/.exec(b.open)[1]);
    ok('people the rep added for the homeowner\'s side can sign, a company title cannot', JSON.stringify(pads) === '["Homeowner","Spouse","Witness"]', JSON.stringify(pads));
  }

  console.log('\n4. closed links');
  const past = { toMillis: () => Date.now() - 1000 };
  const CASES = [
    ['signed', { status: 'signed' }, 409, 'Already signed'],
    ['signed', { status: 'signed', expiresAt: past }, 409, 'Already signed'],
    ['signed_unsaved', { status: 'signed', signedSaveFailed: true }, 409, 'We received your signature'],
    ['expired', { expiresAt: past }, 410, 'This link expired'],
    ['superseded', { status: 'superseded' }, 410, 'This link was replaced'],
    ['revoked', { status: 'revoked' }, 410, 'This link was cancelled'],
    ['inactive', { htmlPath: 'documents/U1/OTHER/d-1.html' }, 410, 'This link no longer works'],
  ];
  /** The real sign-page.js against one server answer: the title the homeowner reads. */
  async function title(answers) {
    const els = {}; const el = (id) => (els[id] = els[id] || { id, style: {}, on: {}, textContent: '', innerHTML: '', addEventListener(t, f) { this.on[t] = f; }, contentWindow: { postMessage: () => win.message({ data: { __nbd_sig: 'finalized', ok: true, html: '<html></html>' } }) } });
    const win = { addEventListener: (t, f) => { win[t] = f; }, showToast() {} };
    const document = { readyState: 'complete', getElementById: el, addEventListener() {}, title: '' };
    const fetch = async (u) => { const a = answers[u.split('/').pop()]; return { ok: a.status === 200, status: a.status, json: async () => a.body }; };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/sign-page.js'), 'utf8'),
      { window: win, document, fetch, location: { hostname: 'example.test', search: '?token=' + T }, URLSearchParams, setTimeout, clearTimeout, console });
    const settle = () => new Promise((r) => setTimeout(r, 5));
    await settle();
    if (answers.submitSignature) { await el('spSubmit').on.click(); await settle(); }
    return el('spMsgTitle').textContent + ' | ' + el('spMsgBody').textContent;
  }
  const page = { status: 200, body: { html: docOf(HOME), docTypeName: 'x' } };
  for (const [reason, tok, http, want] of CASES) {
    const src = docOf(HOME, REP);
    const w = world(src, tok);
    const g = await w.serve();
    ok('open: ' + reason + ' says so', g.status === 410 && g.body.reason === reason && !!g.body.error, JSON.stringify(g));
    const s = await w.submit(sign(src, ['homeowner']));
    ok('submit: ' + reason + ' says so', s.status === http && s.body.reason === reason && (await w.stored()) === src, JSON.stringify(s));
    const t1 = await title({ getSignDocument: g }), t2 = await title({ getSignDocument: page, submitSignature: s });
    ok('page: "' + want + '"', t1 === want + ' | ' + g.body.error && t2 === want + ' | ' + s.body.error, t1 + ' // ' + t2);
    if (reason !== 'signed') ok('...never "already signed"', !/already/i.test(t1 + t2 + g.body.error), t1);
  }
  ok('an answer with no reason keeps a neutral title', /^This link no longer works/.test(await title({ getSignDocument: { status: 410, body: { error: 'x' } } })));

  console.log('\n' + (failed ? '✗' : '✓') + ' remote signing roles: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
