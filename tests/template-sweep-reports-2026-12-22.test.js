#!/usr/bin/env node
/**
 * Template sweep, reports (2026-12-22). Each block runs the real code: the
 * client modules in a vm, and the server PDFs through render-pdf.js's own
 * buildDocHtml, laid out in Chromium.
 *
 * The Chromium blocks need functions/node_modules (handlebars, and either
 * @sparticuz/chromium + puppeteer-core or playwright). Where those are not
 * installed they SKIP and say so; everything else is plain node, no network.
 *
 * Run: node tests/template-sweep-reports-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';

let passed = 0;
let failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : '')); }
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── Server PDF kit ───────────────────────────────────────────────────
const LONG_CO = {
  brand: {
    legalName: 'Sample Ridge & Valley Exterior Restoration of Ohio LLC',
    logoUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
    seal: 'SR', tagline: 'Roofing, siding, gutters and storm repair since 1987',
    colors: { primary: '#333333', accent: '#1F7A3D' },
    contact: { phone: '(513) 555-0100', email: 'office@sample-ridge-valley.example', address: '12345 Extraordinarily Long Subdivision Parkway Northwest, Building 7, Suite 1204-B, Testville, OH 45000' },
  },
};
let _rp;
function renderPdf() {
  if (_rp !== undefined) return _rp;
  const db = {
    collection: () => ({ doc: (id) => ({ get: async () => ({ exists: id === 'longco', data: () => LONG_CO }) }) }),
    doc: () => ({ set: async () => {} }),
  };
  const load = Module._load;
  Module._load = function (n, ...a) {
    if (n === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: { increment: () => 1, serverTimestamp: () => null } };
    if (n === 'firebase-admin/storage') return { getStorage: () => ({ bucket: () => ({}) }) };
    return load.call(this, n, ...a);
  };
  try { _rp = require(path.join(FN, 'render-pdf.js')); }
  catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; _rp = null; }
  finally { Module._load = load; }
  return _rp;
}
let _browser;
async function browser() {
  if (_browser !== undefined) return _browser;
  _browser = null;
  try {
    const req = Module.createRequire(path.join(FN, 'package.json'));
    const c = await import(req.resolve('@sparticuz/chromium'));
    const p = await import(req.resolve('puppeteer-core'));
    const C = c.default || c;
    _browser = await (p.default || p).launch({ args: [...C.args, '--no-sandbox'], executablePath: await C.executablePath(), headless: 'shell' });
  } catch (_) {
    try { _browser = await require('playwright').chromium.launch(); } catch (e) { /* none here */ }
  }
  return _browser;
}
// The PDFs load Barlow from Google Fonts. Use the repo's own copies, so the
// text measures the same with no network.
function fontCss() {
  let css = '';
  for (const [fam, file, weights] of [['Barlow', 'barlow', [400, 500, 600, 700, 800]], ['Barlow Condensed', 'barlow-condensed', [600, 700, 800, 900]]]) {
    for (const w of weights) {
      const f = path.join(ROOT, 'docs/assets/fonts', file + '-' + w + '-latin.woff2');
      if (fs.existsSync(f)) css += "@font-face{font-family:'" + fam + "';font-weight:" + w + ';src:url(data:font/woff2;base64,' + fs.readFileSync(f).toString('base64') + ") format('woff2')}";
    }
  }
  return '<style>' + css + '</style>';
}
// Opens html on a page as wide as the printed text column, runs fn, closes.
async function withPage(html, fn) {
  const page = await (await browser()).newPage();
  try {
    if (page.setViewport) await page.setViewport({ width: 680, height: 920 }); else await page.setViewportSize({ width: 680, height: 920 });
    await page.setContent(html.replace(/<link[^>]+>/g, '').replace(/https:\/\/nobigdealwithjoedeal\.com[^"]+/g, PIXEL).replace('</head>', () => fontCss() + '</head>'), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => 1));
    return await fn(page);
  } finally { await page.close(); }
}
async function pdfPages(page) {
  const buf = Buffer.from(await page.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true, margin: { top: '0', bottom: '0', left: '0', right: '0' } }));
  return (buf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
}
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
async function haveServerKit() {
  if (renderPdf() && await browser()) return true;
  console.log('  ! functions/node_modules or Chromium not available — SKIPPED');
  return false;
}

const SHORT_WHO = { name: 'Pat Sample', address: '100 Example Lane, Testville, OH 45000' };
const LONG_WHO = {
  name: 'Alexandria-Josephine Sampleworthington-Testerfield III & Family Trust',
  address: '12345 Extraordinarily Long Subdivision Parkway Northwest, Unit 1204-B, Independence Township, KY 41051',
  projectLine: 'Full roof replacement with gutters, soffit, fascia and skylight flashing', customerId: 'NBD-1042',
};
const COVER_META = [{ label: 'Report Date', value: 'December 22, 2026' }, { label: 'Report No.', value: 'SAMPLE-1' }];

test('server PDFs: the cover prints on page 1, under the letterhead (reports #5)', async () => {
  if (!await haveServerKit()) return;
  const RP = renderPdf();
  const bad = [];
  let n = 0;
  // The crew sheet and the supplement packet are working papers: letterhead, then straight in, no cover (2026-12-30).
  const NO_COVER = ['crewSheet', 'supplement'];
  for (const t of NO_COVER) ok(t + ' has no cover', !/class="cover-v2/.test((await RP.buildDocHtml(t, { job: {} }, NBD)).html));
  for (const t of Object.keys(RP.TEMPLATES).filter((k) => !NO_COVER.includes(k))) {
    for (const co of [NBD, 'longco']) {
      for (const who of [SHORT_WHO, LONG_WHO]) {
        for (const hero of ['estimate', 'inspection', 'photoReport'].includes(t) ? ['', PIXEL] : ['']) {
          const { html } = await RP.buildDocHtml(t, {
            preparedFor: who, preparedBy: { name: 'Sam Rep' }, projectMeta: COVER_META, summary: {}, terms: {}, invoice: {}, payment: {}, contract: {}, changeOrder: {},
            coverTagline: 'Built to last.<br>Priced to fit.', coverSub: 'A visual record of the property, what we found and what we recommend, prepared for you.', coverPhoto: hero, coverCaption: hero && 'Front of the home',
          }, co);
          // Letterhead + cover alone must be one page.
          const pages = await withPage(html, async (page) => {
            await page.evaluate(() => {
              const cover = document.querySelector('.cover-v2');
              document.querySelectorAll('body > *').forEach((el) => { if (!el.contains(cover) && !el.classList.contains('doc-band-top')) el.remove(); });
              while (cover.nextSibling) cover.nextSibling.remove();
            });
            return pdfPages(page);
          });
          n++;
          if (pages !== 1) bad.push([t, co === NBD ? 'NBD' : co, who === LONG_WHO ? 'long names' : 'short names', hero ? 'photo' : 'no photo', pages + ' pages'].join(' / '));
        }
      }
    }
  }
  ok('letterhead + cover fit one page in all ' + n + ' combinations', n >= 40 && !bad.length, bad);
});

test('receipt: the PAID stamp does not cover the amount (estimates #16)', async () => {
  if (!await haveServerKit()) return;
  for (const amount of [1234.56, 98765432.1]) {
    const { html } = await renderPdf().buildDocHtml('receipt', { preparedFor: SHORT_WHO, amount, payment: { date: 'December 20, 2026' } }, NBD);
    const r = await withPage(html, (page) => page.evaluate(() => {
      const range = document.createRange(); range.selectNodeContents(document.querySelector('.total-amount'));
      const a = range.getBoundingClientRect();
      const s = [...document.querySelectorAll('.total-block > div')].find((d) => d.textContent.trim() === 'Paid').getBoundingClientRect();
      const box = document.querySelector('.total-block').getBoundingClientRect();
      return { gap: a.left - s.right, inside: s.left >= box.left && s.top >= box.top && s.bottom <= box.bottom };
    }));
    ok('$' + amount + ': stamp sits clear of the figure, inside the box', r.gap > 0 && r.inside, r);
  }
});

test('long tables: the totals print once, after the last line (estimates #21)', async () => {
  if (!await haveServerKit()) return;
  for (const t of ['invoice', 'estimate', 'inspection']) {
    const line = { description: 'Sample line', item: 'Sample line', quantity: 1, unit: 'EA', unitPrice: 1, lineTotal: 1, cost: 1 };
    const { html } = await renderPdf().buildDocHtml(t, { preparedFor: SHORT_WHO, lines: Array(60).fill(line), scope: t === 'inspection' ? Array(60).fill(line) : undefined, subtotal: 60, total: 60, totalScope: 60, terms: {}, summary: {}, invoice: {} }, NBD);
    const shown = await withPage(html, (page) => page.evaluate(() => getComputedStyle(document.querySelector('tfoot')).display));
    // table-footer-group is what makes Chromium repeat it on every page.
    ok(t + ': the totals are not a repeating table footer', shown === 'table-row-group', shown);
  }
});

test('photo captions use the full width of the photo (reports #10, estimates #19)', async () => {
  if (!await haveServerKit()) return;
  const photo = { url: PIXEL, caption: 'Three lifted shingle tabs beside the chimney and rusted step flashing', area: 'North slope', location: 'North slope', severity: 'poor', stamp: 'Dec 20, 2026 · 2:14 PM · On-site', dateLabel: 'Uploaded Dec 20, 2026', scaleNote: 'chalk circle = 1 test square' };
  for (const t of ['inspection', 'photoReport']) {
    const { html } = await renderPdf().buildDocHtml(t, { preparedFor: SHORT_WHO, summary: {}, photos: Array(9).fill(photo), opts: { showDate: true, showSeverity: true }, sections: [{ id: 'a', title: 'After', photos: Array(9).fill(photo) }] }, NBD);
    const r = await withPage(html, (page) => page.evaluate(() => {
      const c = document.querySelector('.photo-cell'); const w = c.getBoundingClientRect().width;
      return { cap: c.querySelector('.photo-caption').getBoundingClientRect().width / w, over: c.scrollWidth - c.clientWidth };
    }));
    ok(t + ', 3 across: the caption is as wide as its photo and nothing overflows', r.cap > 0.98 && r.over <= 0, r);
  }
});

// ── Client kit: a window with a fake Firestore, a captured renderPdf ──
function clientWindow(over) {
  const w = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, Date, URL, Promise, Intl,
    _user: { uid: 'u1', displayName: 'Sam Rep', email: 'sam@example.com' }, _leads: [], db: {}, _functions: {},
    docs: {}, calls: [], opened: [], writes: [], toasts: [], failRender: false,
    collection: (_d, ...p) => ({ path: p.join('/') }), doc: (_d, ...p) => ({ path: p.join('/') }), where: () => ({}), query: (c) => c, orderBy: () => ({}), limit: () => ({}),
    getDoc: async () => ({ exists: () => false, data: () => ({}) }), serverTimestamp: () => 0,
    addDoc: async (c, v) => { w.writes.push([c.path, v]); return { id: 'n1' }; }, setDoc: async () => {}, updateDoc: async () => {},
    showToast: (m) => w.toasts.push(m), addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: { userAgent: '' }, location: { href: '', origin: 'https://app.example' },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: { appendChild() {} }, readyState: 'complete' },
    NBDDocViewer: { open: (o) => w.opened.push(o) },
  };
  w.getDocs = async (q) => { const docs = (w.docs[q.path] || []).map((d) => ({ id: d.id, data: () => d, exists: () => true })); return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f) }; };
  w._httpsCallable = (_f, name) => async (a) => { w.calls.push([name, JSON.parse(JSON.stringify(a))]); if (w.failRender) throw new Error('render down'); return { data: { ok: true, url: 'https://cdn.example/x.pdf', filename: a.filename } }; };
  w.window = w; w.self = w; w.globalThis = w;
  Object.assign(w, over || {});
  return vm.createContext(w);
}
const load = (w, ...files) => files.forEach((f) => vm.runInContext(read('docs/pro/js/' + f), w, { filename: f }));
const photoDoc = (i, extra) => Object.assign({ id: 'p' + i, leadId: 'L1', urls: { thumb: 'https://cdn.example/' + i + 't.webp', med: 'https://cdn.example/' + i + 'm.webp', full: 'https://cdn.example/' + i + '.webp' }, createdAt: { seconds: 1790000000 + i } }, extra);
const LEAD = { id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example Lane, Testville, OH 45000' };

async function photoReport(photos, mode, build, fail) {
  const w = clientWindow({ _leads: [LEAD], docs: { photos }, failRender: !!fail });
  load(w, 'photo-damage-types.js', 'claim-wording-filter.js', 'photo-report.js');
  await w.generatePhotoReport('L1', mode || 'homeowner', build);
  return fail ? w.opened[0].html : (w.calls.find((c) => c[0] === 'renderPdf') || [0, {}])[1].payload;
}
const metaValue = (p, label) => (p.projectMeta.concat(p.meta).find((m) => m.label === label) || {}).value;

test('photo report: photos with no phase are not called Before (reports #8)', async () => {
  const photos = [1, 2, 3].map((i) => photoDoc(i));
  for (const mode of ['homeowner', 'adjuster']) {
    const p = await photoReport(photos, mode);
    ok(mode + ': one "Project Photos" section holds all 3', p.sections.length === 1 && p.sections[0].title === 'Project Photos' && p.sections[0].photos.length === 3, p.sections.map((s) => s.title));
    ok(mode + ': no Before / During / After card, one count of 3', p.stats.length === 1 && p.stats[0].value === '3' && !/before|after/i.test(JSON.stringify([p.stats, p.summary, p.sections.map((s) => s.blurb)])), [p.stats, p.summary]);
    ok(mode + ': the cover still has a photo', p.coverPhoto === 'https://cdn.example/1.webp', p.coverPhoto);
  }
  const typed = await photoReport(photos, 'homeowner', { sectionTitles: { before: 'Front porch' }, notes: { sections: { before: 'Taken Monday' } } });
  ok('the heading and note typed for the first section print on it', typed.sections[0].title === 'Front porch' && typed.sections[0].note === 'Taken Monday', typed.sections[0]);
  const html = await photoReport(photos, 'homeowner', null, true);
  ok('on-screen fallback: no Before count either', !/stat-label">Before</.test(html) && /Total Photos/.test(html));
});

test('photo report: untagged photos print beside tagged ones, and the counts match (reports #9)', async () => {
  const photos = Array.from({ length: 30 }, (_, i) => photoDoc(i, i < 4 ? { phase: 'Before' } : i < 6 ? { phase: 'After' } : {}));
  const p = await photoReport(photos);
  ok('Before 4, After 2, Other Photos 24', JSON.stringify(p.sections.map((s) => [s.title, s.photos.length])) === '[["Before",4],["After",2],["Other Photos",24]]', p.sections.map((s) => [s.title, s.photos.length]));
  ok('cover and property grid say 30, and 30 print', metaValue(p, 'Total Photos') === '30' && metaValue(p, 'Photos') === '30' && p.sections.reduce((n, s) => n + s.photos.length, 0) === 30);
  ok('every photo is numbered once, 1 to 30', p.sections.flatMap((s) => s.photos.map((x) => x.n)).join() === Array.from({ length: 30 }, (_, i) => i + 1).join());
  const off = await photoReport(photos, 'homeowner', { disabledSections: ['before'] });
  ok('a section the rep switched off is not counted: 26', metaValue(off, 'Total Photos') === '26' && off.stats[0].value === '0', off.projectMeta);
  const tagged = await photoReport(photos.slice(0, 6));
  ok('all tagged: the same three cards and no extra section', JSON.stringify(tagged.stats.map((x) => x.label + x.value)) === '["Before4","During0","After2"]' && tagged.sections.length === 2, tagged.stats);
  const html = await photoReport(photos, 'homeowner', null, true);
  ok('on-screen fallback prints all 30 too', (html.match(/class="ph-tile"/g) || []).length === 30 && /Other Photos/.test(html), (html.match(/class="ph-tile"/g) || []).length);
});

// ── Inspection reports ───────────────────────────────────────────────
function engine(over) {
  const w = clientWindow(Object.assign({ _leads: [Object.assign({ phone: '' }, LEAD)] }, over));
  load(w, 'claim-wording-filter.js', 'inspection-report-engine.js');
  return w;
}
const INSP = { address: '99 Corrected St, Testville, OH 45001', ownerName: 'Pat Corrected', inspectionDate: '2026-12-15', inspectorName: 'Sam Rep' };

test('roof report PDF: the rep\'s picks, captions, corrections and date (reports #11)', async () => {
  const pool = Array.from({ length: 30 }, (_, i) => photoDoc(i, { description: 'Typed note ' + i, aiSuggestion: { caption: 'Machine caption ' + i }, location: 'Slope ' + i, severity: 'poor' }));
  const w = engine({ _photoCache: { L1: pool } });
  const E = w.InspectionReportEngine;
  const build = (data) => E._buildInspectionPayload({ leadId: 'L1', data: Object.assign({}, INSP, data) });
  const url = (i) => 'https://cdn.example/' + i + '.webp';
  const p = build({ photos: [{ url: url(3) }, { url: url(27) }] });
  ok('2 picked, 2 print: the ones picked', JSON.stringify(p.photos.map((x) => x.url)) === JSON.stringify([url(3), url(27)]), p.photos.map((x) => x.url));
  ok('with the caption the rep typed, and the photo\'s own area and severity', p.photos[0].caption === 'Typed note 3' && p.photos[0].area === 'Slope 3' && p.photos[0].severity === 'poor', p.photos[0]);
  ok('the cover photo is a picked one', p.coverPhoto === url(3), p.coverPhoto);
  ok('picking none prints none', build({ photos: [] }).photos.length === 0);
  ok('all 30 picked, all 30 print', build({ photos: pool.map((_, i) => ({ url: url(i) })) }).photos.length === 30);
  ok('the corrected address and owner print', p.address === INSP.address && p.preparedFor.address === INSP.address && p.leadName === 'Pat Corrected' && p.preparedFor.name === 'Pat Corrected', [p.address, p.preparedFor]);
  const tz = process.env.TZ; process.env.TZ = 'America/New_York';
  try { ok('2026-12-15 prints as December 15 in Ohio', build({}).projectMeta[0].value === 'December 15, 2026', build({}).projectMeta[0].value); }
  finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  const pairs = build({ photos: [{ url: url(0) }] });
  ok('nothing the rep left out comes back as a Before / After pair', pairs.photoPairs.length === 0);
  // The photo step stores the same caption for the saved copy.
  const items = pool.slice(0, 1);
  w._photoCache.L1 = items;
  const st = { leadId: 'L1', data: {} };
  E._loadPhotosForSelection({ querySelector: () => ({ innerHTML: '', querySelectorAll: () => [] }) }, st);
  ok('saved copy: typed caption beats the AI one too', st.data.photos[0].description === 'Typed note 0', st.data.photos[0]);
});

test('storm report: found damage is never followed by "no damage observed" (reports #14)', async () => {
  const E = engine().InspectionReportEngine;
  const storm = (d) => E.generateReport('L1', 'storm-damage', Object.assign({ stormType: 'Hail', recommendations: { damageObserved: false } }, d));
  const NONE = /No damage consistent with hail/, SEEN = /Damage consistent with hail was observed/;
  for (const part of ['roof', 'siding', 'gutter', 'window', 'screen']) {
    const html = storm({ [part + 'Damage']: { found: true, severity: 'Moderate' } });
    ok(part + ' damage found: observed', SEEN.test(html) && !NONE.test(html));
  }
  ok('hits counted in the test square: observed', SEEN.test(storm({ testSquare: { location: 'North slope', hits: '8' } })));
  ok('nothing found: still says none was observed', NONE.test(storm({ roofDamage: { found: false }, testSquare: { location: 'North slope', hits: '0' } })));
});

test('saved reports: empty sections do not print a page (reports #15)', async () => {
  const E = engine().InspectionReportEngine;
  const heads = (html) => [...html.matchAll(/<h1>([^<]+)<\/h1>/g)].map((m) => m[1]);
  const blank = { waterStains: '', activeLeaks: '', atticObservations: ' ' };
  const s0 = heads(E.generateReport('L1', 'storm-damage', { interiorDamage: blank, collateralDamage: { acUnits: '', vents: '' } }));
  ok('storm, nothing typed: no Interior or Collateral page', !s0.some((h) => /Interior|Collateral/.test(h)), s0);
  const s1 = heads(E.generateReport('L1', 'storm-damage', { interiorDamage: { waterStains: 'Hall ceiling' }, collateralDamage: { vents: 'Dented' } }));
  ok('storm, filled in: both print', s1.some((h) => /Interior/.test(h)) && s1.some((h) => /Collateral/.test(h)), s1);
  const c0 = heads(E.generateReport('L1', 'completion', { materials: { manufacturer: '', productLine: '', color: '' }, warrantyInfo: { materialWarranty: '', laborWarranty: '' } }));
  ok('completion, nothing typed: no Materials or Warranty page', !c0.some((h) => /Materials|Warranty/.test(h)), c0);
  const c1 = heads(E.generateReport('L1', 'completion', { materials: { color: 'Slate' }, warrantyInfo: { laborWarranty: 'On file' } }));
  ok('completion, filled in: both print', c1.some((h) => /Materials/.test(h)) && c1.some((h) => /Warranty/.test(h)), c1);
});

test('saved reports: nothing is cut off, and the download has every page (reports #12, #13)', async () => {
  if (!await haveServerKit()) return;
  const E = engine().InspectionReportEngine;
  // 600 x 400 picture, so each photo takes real height.
  const pic = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#888"/></svg>').toString('base64');
  const photos = Array.from({ length: 30 }, (_, i) => ({ url: pic, description: 'Photo note ' + i }));
  for (const t of ['full-inspection', 'storm-damage', 'supplement']) {
    const html = E.generateReport('L1', t, Object.assign({}, INSP, { photos }));
    const r = await withPage(html, async (page) => {
      const cut = await page.evaluate(() => [...document.querySelectorAll('.page')].filter((p) => {
        const box = p.getBoundingClientRect(); return getComputedStyle(p).overflow !== 'visible' && p.scrollHeight > box.height + 2;
      }).length);
      const sections = await page.evaluate(() => document.querySelectorAll('.page').length);
      return { cut, sections, pages: await pdfPages(page) };
    });
    ok(t + ': no section hides content, and 30 photos take the pages they need', r.cut === 0 && r.pages >= r.sections + 4, r);
  }
  // The real viewer and html2pdf.
  const html = E.generateReport('L1', 'storm-damage', Object.assign({}, INSP, { stormType: 'Hail', roofDamage: { found: true }, photos: photos.slice(0, 8) }));
  const pdf = await withPage('<html><head></head><body></body></html>', async (page) => {
    for (const f of ['docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js', 'docs/assets/vendor/html2pdf/0.14.0/html2pdf.nbd.min.js', 'docs/pro/js/nbd-doc-viewer.js', 'docs/pro/js/nbd-doc-viewer-export.js']) await page.addScriptTag({ content: read(f) });
    return page.evaluate(async (doc) => {
      const made = []; const create = URL.createObjectURL;
      URL.createObjectURL = (b) => { if (/pdf/.test(b.type)) made.push(b); return create.call(URL, b); };
      HTMLAnchorElement.prototype.click = HTMLAnchorElement.prototype.dispatchEvent = () => true;
      window.NBDDocViewer.open({ html: doc, title: 'T', filename: 'x.pdf' });
      await new Promise((r) => setTimeout(r, 300));
      [...document.querySelectorAll('.nbdv-action-btn')].find((b) => /Download PDF/.test(b.textContent)).click();
      for (let i = 0; i < 100 && !made.length; i++) await new Promise((r) => setTimeout(r, 200));
      return made.length ? new TextDecoder('latin1').decode(await made[0].arrayBuffer()) : '';
    }, html);
  });
  const n = (pdf.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  // cover, storm event, exterior summary, photos on 2, findings
  ok('Download PDF of a storm report with 8 photos: 6 pages, not the first 2', n === 6, n);
});

test('saved reports download as PDFs (reports #20)', async () => {
  const w = engine({ _db: {} });
  // _openReport pulls Firestore in with import(); hand it a stand-in.
  const E = w.InspectionReportEngine;
  const src = String(E._openReport).replace(/await import\([\s\S]*?\)/, 'window.__fs');
  w.__fs = { doc: () => ({}), getDoc: async () => ({ exists: () => true, data: () => ({ html: '<p>x</p>', title: 'Storm report' }) }) };
  w.__reports = 'reports'; w.__src = 'async function ' + src.replace(/^async\s+/, '').replace(/REPORTS_COLLECTION/g, 'window.__reports').replace(/\bshowToast\b/g, 'window.showToast');
  await vm.runInContext('(' + w.__src + ')', w).call(E, 'R1');
  ok('a re-opened report', w.opened[0] && w.opened[0].filename === 'Storm report.pdf', w.opened[0]);
  const r = clientWindow({ _leads: [LEAD], docs: { photos: [photoDoc(1)] }, _photoCache: { L1: [photoDoc(1)] }, InspectionReportEngine: { saveReport: async () => 'R1' }, nbdConfirm: async () => false });
  load(r, 'roof-health-photos.js');
  const api = Object.values(r).find((v) => v && typeof v.buildFromJobPhotos === 'function');
  await api.buildFromJobPhotos('L1', { photos: [photoDoc(1)] });
  ok('the Roof Health Report', r.opened[0] && r.opened[0].filename === 'roof-health-report.pdf', r.opened[0] ? r.opened[0].filename : r.toasts);
});

test('viewer Print opens a second window only when the first did not print (reports #21)', async () => {
  if (!await haveServerKit()) return;
  for (const works of [true, false]) {
    const opened = await withPage('<html><head></head><body></body></html>', async (page) => {
      await page.addScriptTag({ content: read('docs/pro/js/nbd-doc-viewer.js') });
      return page.evaluate(async (canPrint) => {
        let n = 0; window.open = () => { n++; return null; };
        window.NBDDocViewer.open({ html: '<html><body>' + (canPrint ? '' : '<script>window.print = function () {};<\/script>') + 'Paper</body></html>', title: 'T', filename: 'x.pdf' });
        await new Promise((r) => setTimeout(r, 400));
        [...document.querySelectorAll('.nbdv-action-btn')].find((b) => /Print/.test(b.textContent)).click();
        await new Promise((r) => setTimeout(r, 1300));
        return n;
      }, works);
    });
    ok(works ? 'it printed: no second window' : 'it could not print: the second window still opens', opened === (works ? 0 : 1), opened);
  }
});

// ── Customer Report ──────────────────────────────────────────────────
const cutFrom = (src, a, z) => { const i = src.indexOf(a); const j = src.indexOf(z, i); return i < 0 || j < 0 ? '' : src.slice(i, j + z.length); };

async function customerReport(over, legal) {
  const boot = read('docs/pro/js/customer-bootstrap.module.js').replace(/\r\n/g, '\n');
  const at = (ms) => ({ toDate: () => new Date(ms), toMillis: () => ms });
  const T = Date.UTC(2026, 10, 6, 15);
  const est = [
    { id: 'E1', name: 'Standard roof', grandTotal: 1234.5, signatureStatus: 'signed', createdAt: at(T) },
    { id: 'E2', title: 'Gutters', total: 600, signatureStatus: 'signed', createdAt: at(T) },
    { id: 'E3', title: 'Not priced yet', signatureStatus: 'signed', createdAt: at(T) },
  ];
  const w = clientWindow(Object.assign({
    _customerId: 'L1', _customerEstimates: est, auth: { currentUser: { uid: 'u1' } }, stageLabel: (k) => k,
    _currentLead: Object.assign({ stage: 'contacted', source: 'Website', createdAt: new Date(T), stageHistory: [{ from: 'new', to: 'contacted' }] }, LEAD),
    docs: {
      estimates: est,
      'leads/L1/tasks': [{ id: 't1', title: 'SECRET todo title', dueDate: '2026-11-09', createdAt: at(T) }, { id: 't2', type: 'event', title: 'SECRET appointment', notes: 'SECRET gate code', eventAt: '2026-11-10T15:00:00Z', createdAt: at(T) }],
      notes: [{ id: 'n1', leadId: 'L1', text: 'SECRET margin note', createdBy: 'Sam', createdAt: at(T) }],
      communications: [{ id: 'c1', leadId: 'L1', userId: 'u1', type: 'call', direction: 'outbound', content: 'SECRET left a message', createdAt: at(T) }],
      activity: [
        { id: 'cube-1', label: 'You called', summary: 'SECRET call summary', promises: [{ who: 'jo', text: 'SECRET promise' }], durationSec: 90, createdAt: at(T) },
        { id: 'away-1', type: 'away_handback', summary: 'SECRET hand-back', label: 'SECRET hand-back', createdAt: at(T) },
        { id: 'memo1', type: 'voice_memo', transcript: 'SECRET memo', createdAt: at(T) },
      ],
      photos: [{ id: 'p1', category: 'Roof', uploadedAt: at(T) }],
    },
  }, over));
  load(w, 'customer-estimate-rows.js', 'call-timeline.js', 'company-profile.js', 'document-generator.js');
  if (legal) { const mine = w._legal; w._legal = () => Object.assign({}, mine(), legal); }
  w.NBDCallTimeline.activityDocs = async () => w.getDocs({ path: 'activity' });
  vm.runInContext('const _photoQueryScopes = () => []; const _cbNotify = (m) => window.toasts.push(m);'
    + 'const _getEstimateDocsForLead = async () => (await window.getDocs({ path: "estimates" })).docs;'
    + 'const _stageHistoryRow = () => ({ time: new Date(' + T + '), timeKnown: true, desc: "You · dragged on the board" });'
    + 'async function _overlayCallText(_l, docs) { return docs; }\n'
    + cutFrom(boot, 'const _REPORT_STAGES', '\n}\n') + cutFrom(boot, 'function _reportSignedEstimates', '\n}\n')
    + cutFrom(boot, 'window.exportCustomerPDF = async', '\n};\n') + cutFrom(boot, 'async function _gatherTimelineForReport', '\n}\n')
    + cutFrom(boot, 'function _reportEstimatePrice', '\n}\n') + cutFrom(boot, 'function _sortReportTimeline', '\n}\n') + cutFrom(boot, 'async function _gatherNotesForReport', '\n}\n'), w);
  let sent = null;
  w.NBDDocGen.generate = async (type, data) => { sent = [type, data]; };
  await w.exportCustomerPDF();
  if (!sent) throw new Error('no report: ' + w.toasts.join(' | '));
  return w.NBDDocGen.getHTML(sent[0], sent[1]);
}
const words = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('Customer Report: nothing internal, real prices, no agreement footer (reports #16)', async () => {
  const html = await customerReport();
  const text = words(html);
  ok('no note, to-do, appointment, call summary, promise or voice memo prints', !/SECRET/.test(html), (text.match(/.{0,30}SECRET.{0,40}/g) || []).join(' | '));
  ok('what the customer may see still does: stage, photo, call and estimate lines', /Stage: new → contacted/.test(text) && /Photo uploaded/.test(text) && /Phone call/.test(text) && /Estimate created/.test(text), text.slice(0, 900));
  ok('an estimate saved with a grand total prints it, to the cent', /Standard roof [^$]*\$1,234\.50/.test(text), (text.match(/Standard roof.{0,60}/) || [])[0]);
  ok('one saved with a total prints it, and only the unpriced one says Draft', /Gutters [^$]*\$600/.test(text) && /Not priced yet [A-Za-z]{3} \d+, \d{4} Draft/.test(text), (text.match(/Gutters.{0,120}/) || [])[0]);
  ok('the timeline shows the same prices', /Estimate created \$1,234\.50/.test(text) && /Estimate created \$600/.test(text));
  ok('no right to cancel on a paper that is not an agreement', !/right to cancel|cancel this/i.test(text), (text.match(/.{0,60}cancel.{0,80}/i) || [])[0]);
  ok('the tagline and company name print once-escaped', !/&amp;(#39|amp|quot|lt);/.test(html), (html.match(/.{0,30}&amp;(#39|amp|quot|lt);.{0,30}/) || [])[0]);
  const other = await customerReport(null, { businessName: 'Ridge & Sons <img src=x>' });
  ok('a company name with & and markup in it prints as text, escaped once', other.includes('Ridge &amp; Sons &lt;img src=x&gt;') && !/<img src=x/.test(other) && !/&amp;amp;/.test(other), (other.match(/.{0,20}Ridge.{0,60}/) || [])[0]);
});

// ── run ──────────────────────────────────────────────────────────────
(async () => {
  for (const [name, fn] of tests) {
    console.log('\n' + name);
    try { await fn(); } catch (e) { ok(name + ' ran', false, e && e.stack || e); }
  }
  if (_browser) await _browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
