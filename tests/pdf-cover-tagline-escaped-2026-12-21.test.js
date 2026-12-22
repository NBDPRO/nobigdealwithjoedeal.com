/**
 * tests/pdf-cover-tagline-escaped-2026-12-21.test.js — CRM sweep J-052.
 *
 * The server PDF cover put the payload's coverTagline on the page as raw
 * HTML ({{{tagline}}} in coverPage.hbs), and renderPdf takes that payload
 * from the browser, then loads the page in a headless Chromium with
 * JavaScript on. A crafted tagline could run script or load any URL inside
 * the function. Every real tagline only uses <br> line breaks
 * ("Built to last.<br>Priced to fit."), so those come through and the
 * rest is escaped.
 *
 * Run: node tests/pdf-cover-tagline-escaped-2026-12-21.test.js (needs functions/ deps)
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

(async () => {
  const RENDER = require(path.join(ROOT, 'functions', 'render-pdf.js'));
  const cover = (html) => (String(html).match(/<div class="cover-v2-tagline">([\s\S]*?)<\/div>/) || ['', null])[1];
  const base = { preparedFor: {}, preparedBy: {}, projectMeta: [], lineItems: [], tiers: [] };

  const good = await RENDER.buildDocHtml('estimate', Object.assign({}, base, { coverTagline: 'Built to last.<br>Priced to fit.' }), null);
  ok('control: the cover tagline is on the page', cover(good.html) !== null, String(good.html).slice(0, 200));
  ok('a real tagline keeps its line break', cover(good.html) === 'Built to last.<br>Priced to fit.', cover(good.html));
  const br2 = await RENDER.buildDocHtml('estimate', Object.assign({}, base, { coverTagline: 'Paid<br/>in full<BR />now' }), null);
  ok('<br/> and <BR /> come through as <br>', cover(br2.html) === 'Paid<br>in full<br>now', cover(br2.html));

  const evil = '<img src=x onerror="fetch(\'http://169.254.169.254/\')"><script>alert(1)</script>Hi & bye';
  const bad = await RENDER.buildDocHtml('estimate', Object.assign({}, base, { coverTagline: evil }), null);
  const c = cover(bad.html) || '';
  ok('a script or image tag in the tagline is escaped, not run', !/<script|<img/i.test(c) && /&lt;script&gt;/.test(c) && /&lt;img/.test(c), c);
  ok('...and plain text with & is escaped once', /Hi &amp; bye/.test(c), c);

  const warranty = require('fs').readFileSync(path.join(ROOT, 'functions', 'print', 'templates', 'warranty.hbs'), 'utf8');
  ok('control: the warranty cover still passes its literal <br> tagline', /tagline="Backed by our<br>name on the line\."/.test(warranty));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.message)); process.exit(1); });
