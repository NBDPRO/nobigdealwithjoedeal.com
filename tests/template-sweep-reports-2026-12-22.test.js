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
  for (const t of Object.keys(RP.TEMPLATES)) {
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
