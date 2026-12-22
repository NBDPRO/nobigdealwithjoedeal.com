/**
 * tests/template-sweep-pdfpage-2026-12-22.test.js — the PDF Templates page:
 * what lands on a filled copy, and what the two pages do (docs/pro/js/
 * pdf-templates.js and, for a template, docs/pro/js/esign-setup.js).
 *
 * The real code runs: the real callables (functions/pdf-templates.js) over an
 * in-memory Firestore + Storage, real PDFs through pdf-lib, and the two page
 * modules over a small fake DOM. Fake data only, no network, no browser.
 * Run: node tests/template-sweep-pdfpage-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const kit = require('./lib/doc-evidence-kit');
const { makeDom, fire, click, suite, cssRules } = require('./lib/src-kit');
const PL = require(path.join(FN, 'node_modules', 'pdf-lib'));
const stamp = require(path.join(FN, 'esign-stamp.js'));
const PT = require(path.join(FN, 'pdf-template-logic.js'));
const SHARED = require(path.join(FN, 'shared.js'));

const T = suite('\ntemplate-sweep-pdfpage-2026-12-22 — PDF templates\n');
const ok = T.ok;
const tick = (n) => new Promise((r) => setTimeout(r, n || 0));
const clone = (o) => JSON.parse(JSON.stringify(o));

// ── what a PDF page prints: every text run with its place, size and angle ──
async function runs(bytes, pageIndex) {
  const pdf = await PL.PDFDocument.load(bytes);
  const page = pdf.getPages()[pageIndex || 0];
  const arr = page.node.Contents();
  const streams = arr instanceof PL.PDFArray ? arr.asArray().map((r) => pdf.context.lookup(r)) : [arr];
  const src = streams.map((s) => {
    const raw = Buffer.from(s.getContents());
    try { return zlib.inflateSync(raw).toString('latin1'); } catch (_) { return raw.toString('latin1'); }
  }).join('\n');
  const out = [];
  for (const m of src.matchAll(/BT([\s\S]*?)ET/g)) {
    const size = Number((/\/\S+ ([\d.]+) Tf/.exec(m[1]) || [])[1]);
    const tm = (/([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) Tm/.exec(m[1]) || []).slice(1).map(Number);
    const lines = [...m[1].matchAll(/<([0-9A-Fa-f]*)> Tj/g)].map((h) => new TextDecoder('windows-1252').decode(Buffer.from(h[1], 'hex')));
    out.push({ text: lines.join('\n'), lines: lines.length, size, x: tm[4], y: tm[5], angle: Math.round(Math.atan2(tm[1], tm[0]) * 180 / Math.PI) });
  }
  return { list: out, src, find: (re) => out.find((r) => re.test(r.text)) };
}

async function blankPdf(pages) {
  const d = await PL.PDFDocument.create();
  for (const [w, h, rot] of pages) { const p = d.addPage([w, h]); if (rot) p.setRotation(PL.degrees(rot)); }
  return Buffer.from(await d.save());
}

// ── the real callables over a made-up company ──────────────────────────────
const REP = { uid: 'u1', token: { role: 'company_admin', companyId: 'co-a' } };
const LEADS = {
  'leads/L1': { userId: 'u1', companyId: 'co-a', firstName: 'Robin', lastName: 'Sample', address: '100 Test Rd', city: 'Covington', state: 'KY', zip: '00001' },
  'leads/L2': { userId: 'u1', companyId: 'co-a', firstName: 'Casey', lastName: 'Example', address: '5 Vine St, Sampletown, OH 00002', city: 'Sampletown', state: 'OH', zip: '00002' },
};
function world() {
  const db = kit.makeDb(Object.assign(clone(LEADS), { 'companyProfile/co-a': { brand: { legalName: 'Sample Roofing LLC' }, timezone: 'America/New_York' } }));
  const st = kit.makeStorage();
  const extra = {
    './shared': { callableRateLimit: async () => {}, assertNotViewer: SHARED.assertNotViewer },
    './esign-io': { sha256: (b) => crypto.createHash('sha256').update(b).digest('hex') },
    './card-fee-terms': null,
    'pdf-lib': PL,
  };
  for (const id of ['./esign-stamp', './esign-logic', './pdf-template-logic', './doc-evidence', './ky-insurance-law']) extra[id] = require(path.join(FN, id.slice(2) + '.js'));
  const { fns } = kit.loadHandler('pdf-templates.js', db, st, extra, []);
  const call = async (name, data, who) => clone(await fns[name]({ data, auth: who || REP }));
  return { db, st, call };
}
const box = (id, type, extra) => Object.assign({ id, type, page: 0, x: 72, y: 600, w: 220, h: 18, required: type === 'signature', label: '', role: 'signer' }, extra || {});
async function withTemplate(fields, pages, extra) {
  const W = world();
  const p = 'doc-templates/u1/tpl_test1/template.pdf';
  W.st.files.set(p, await blankPdf(pages || [[612, 792]]));
  await W.call('createPdfTemplate', { templateId: 'tpl_test1', sourcePath: p, title: 'Sample Agreement' });
  await W.call('savePdfTemplate', Object.assign({ templateId: 'tpl_test1', fields: fields.concat([box('sig', 'signature', { y: 100, h: 40 })]) }, extra || {}));
  W.fill = async (leadId, entries) => {
    try {
      const r = await W.call('fillPdfTemplate', { templateId: 'tpl_test1', leadId, entries });
      const env = W.db._get('esign_envelopes/' + r.envelopeId);
      return { env, bytes: W.st.files.get(env.sourcePath), error: '' };
    } catch (e) { return { error: e.message }; }
  };
  return W;
}

(async () => {
  T.section('A LINE THAT IS SHRUNK TO FIT STAYS ON ONE LINE');
  {
    // 160pt wide: the address has to shrink, and used to print its zip 24pt lower, over the next line.
    const W = await withTemplate([box('addr', 'text', { fill: 'property_address', w: 160 }), box('n', 'text', { fill: 'homeowner_name', y: 560 })]);
    const r = await W.fill('L1', { homeownerName: 'Robin Sample' });
    const a = (await runs(r.bytes)).find(/Test Rd/);
    ok('the address prints whole, on one line', a && a.text === '100 Test Rd, Covington, KY 00001' && a.lines === 1, JSON.stringify(a));
  }

  T.section('A TURNED PAGE (/Rotate) READS UPRIGHT');
  {
    // The same box as the reader sees it, 230 x 34, in the points of a page turned by `rot`.
    const seen = (rot) => (rot === 90 ? { x: 200, y: 120, w: 34, h: 230 } : rot === 270 ? { x: 200, y: 400, w: 34, h: 230 } : { x: 120, y: 500, w: 230, h: 34 });
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    for (const rot of [0, 90, 180, 270]) {
      const W = await withTemplate([
        Object.assign(box('n', 'text', { fill: 'homeowner_name' }), seen(rot)),
        Object.assign(box('s', 'text', { fill: 'custom_paragraph', label: 'Scope of work', page: 1 }), seen(rot)),
      ], [[612, 792, rot], [612, 792, rot]]);
      const r = await W.fill('L1', { homeownerName: 'Robin Sample', custom: { s: 'Tear off to the deck.\nReplace shingles on every slope.' } });
      ok('/Rotate ' + rot + ': the copy is made', !r.error, r.error);
      if (r.error) continue;
      const n = (await runs(r.bytes, 0)).find(/Robin/);
      const p = (await runs(r.bytes, 1)).list;
      ok('/Rotate ' + rot + ': the name turns with the page, at full size, on one line', (n.angle + 360) % 360 === rot && n.size === 14 && n.text === 'Robin Sample', JSON.stringify(n));
      ok('/Rotate ' + rot + ': the paragraph too', p.length === 2 && p.every((l) => l.angle === n.angle && l.size === p[0].size && l.size >= 9), JSON.stringify(p));
      const b = seen(rot);
      ok('/Rotate ' + rot + ': both start inside the box', [n].concat(p).every((l) => l.x >= b.x && l.x <= b.x + b.w && l.y >= b.y && l.y <= b.y + b.h), JSON.stringify([n].concat(p)));
      const out = await stamp.stampPdf(await blankPdf([[612, 792, rot]]), [Object.assign(box('g', 'signature'), b)], { g: { png: PNG } });
      const src = (await runs(out.bytes)).src;
      const turn = [...src.matchAll(/([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) [-\d.e]+ [-\d.e]+ cm/g)].map((m) => Math.round(Math.atan2(Number(m[2]), Number(m[1])) * 180 / Math.PI)).reduce((x, y) => x + y, 0);
      ok('/Rotate ' + rot + ': the signature turns with the page', (turn + 360) % 360 === rot, 'turned ' + turn);
    }
  }

  T.section('LETTERS THE PDF FONT DOES NOT HAVE');
  {
    const W = await withTemplate([box('n', 'text', { fill: 'homeowner_name' }), box('s', 'text', { fill: 'custom_paragraph', label: 'Scope of work', y: 400, h: 90 })]);
    let r = await W.fill('L1', { homeownerName: 'Łukasz Kőszegi', custom: { s: '• Tear off – all slopes…\n• 5″ gutter, “K” style™' } });
    let p = await runs(r.bytes);
    ok('a name keeps every letter, plain where the font has no accented one', p.list.some((x) => x.text === 'Lukasz Koszegi'), JSON.stringify(p.list.map((x) => x.text)));
    ok('bullets and dots in a scope of work are printed', p.list.some((x) => x.text === '• Tear off - all slopes…') && p.list.some((x) => x.text === '• 5" gutter, "K" style™'), JSON.stringify(p.list.map((x) => x.text)));
    r = await W.fill('L1', { homeownerName: 'José Núñez'.normalize('NFD') });
    p = await runs(r.bytes);
    ok('an accent typed as its own character is kept', p.list.some((x) => x.text === 'José Núñez'), JSON.stringify(p.list.map((x) => x.text)));
    r = await W.fill('L1', { homeownerName: 'Иван Петров' });
    ok('a name the font cannot print at all is refused, never left blank on the copy', /^The homeowner name has letters this PDF can't print\./.test(r.error), r.error || 'a copy was made');
    r = await W.fill('L1', { homeownerName: 'Robin Sample', custom: { s: 'Replace the roof \u{1F44D}' } });
    ok('an emoji is still just left out', !r.error && (await runs(r.bytes)).list.some((x) => x.text.trim() === 'Replace the roof'), r.error);
  }

  T.section('A LINE TOO LONG FOR ITS BOX');
  {
    const W = await withTemplate([
      box('n', 'text', { fill: 'homeowner_name', w: 160 }), box('l', 'text', { fill: 'custom_text', label: 'Shingle color', w: 160, y: 560 }),
    ]);
    const long = 'Robin Sample and Casey Example, trustees of the Sample Family Living Trust, dated the first of January, and their successors in trust';
    let r = await W.fill('L1', { homeownerName: long });
    ok('a name that cannot fit is refused, as a paragraph is', r.error === 'The homeowner name is too long for its box on the template.', r.error || JSON.stringify((await runs(r.bytes)).list));
    r = await W.fill('L1', { homeownerName: 'Robin Sample', custom: { l: long } });
    ok('…and a typed box by the name the rep gave it', r.error === 'The Shingle color is too long for its box on the template.', r.error);
    r = await W.fill('L1', { homeownerName: 'Robin Sample and Casey Example-Sampleton' });
    ok('a long name that still fits is only made smaller', !r.error && (await runs(r.bytes)).list.some((x) => x.lines === 1 && x.size < 10), r.error);
  }

  //#SECTIONS
  T.done();
})().catch((e) => { console.error(e); process.exit(1); });
