/**
 * tests/roof-health-report-url-2026-12-22.test.js — /inspect is now
 * /roof-health-report.
 *
 *   Joe (Dec 19, Summit row 48): rename /inspect to /roof-health-report, with a
 *   redirect from /inspect, once #3501 and #3525 merge. Both are merged.
 *
 *   - The page lives at docs/roof-health-report.html; docs/inspect.html is gone,
 *     so no old file can shadow the redirect.
 *   - /inspect and /inspect.html 301 to /roof-health-report. Firebase keeps the
 *     query string, so printed QR codes (/inspect?utm_source=...) keep their tags.
 *   - The print short links (/card, /hanger, /banner, /banner2) and /book go
 *     straight to the new page, one hop.
 *   - No public page or partial links /inspect any more, and the emails that
 *     link the page link the new address.
 *   - The form's own source tag stays '/inspect': consent wording versions
 *     (functions/tcpa-consent.js) and the lead reports key on it.
 *
 * Pages are parsed (src-kit parseTags), firebase.json and speculation.json are
 * JSON, the emails are built by their real functions. Zero deps.
 * Run: node tests/roof-health-report-url-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const K = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}
const doc = (p) => K.parseTags(K.read(p));
const json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
// "/inspect" as an address: not /inspect-form.js, /inspection-checklist or /inspect.html.
const OLD = /\/inspect(?![a-zA-Z0-9_-])(?!\.html)/;
const NEW = '/roof-health-report';
const SITE = 'https://nobigdealwithjoedeal.com';
const pathOf = (href) => { try { const u = new URL(href, SITE + '/'); return u.origin === SITE ? u.pathname : null; } catch (e) { return null; } };
const hrefs = (d) => d.$$('a[href]').map((a) => a.attrs.href);

console.log('\nThe page file');
ok('docs/roof-health-report.html exists', fs.existsSync(path.join(ROOT, 'docs/roof-health-report.html')));
ok('docs/inspect.html is gone (nothing shadows the redirect)', !fs.existsSync(path.join(ROOT, 'docs/inspect.html')));
const page = doc('docs/roof-health-report.html');
const canon = page.$('link[rel=canonical]');
const ogUrl = page.$('meta[property="og:url"]');
ok('canonical is /roof-health-report', !!canon && canon.attrs.href === SITE + NEW, canon && canon.attrs.href);
ok('og:url is /roof-health-report', !!ogUrl && ogUrl.attrs.content === SITE + NEW, ogUrl && ogUrl.attrs.content);
ok('the lead form is still on it', !!page.byId('inspectForm'));

console.log('\nRedirects (firebase.json, parsed)');
const hosting = [].concat(json('firebase.json').hosting)[0];
const red = hosting.redirects || [];
const bySource = (s) => red.find((r) => r.source === s);
for (const s of ['/inspect', '/inspect.html']) {
  const r = bySource(s);
  ok(s + ' -> 301 /roof-health-report', !!r && r.destination === NEW && r.type === 301, r);
}
ok('cleanUrls stays on (the page is served at /roof-health-report)', hosting.cleanUrls === true);
for (const src of ['card', 'hanger', 'banner', 'banner2']) {
  const r = bySource('/' + src);
  ok('/' + src + ' -> 302 /roof-health-report with utm_source=' + src, !!r && r.type === 302 &&
    r.destination === NEW + '?utm_source=' + src + '&utm_medium=print&utm_campaign=storm-2027', r);
}
for (const s of ['/book', '/book/**']) {
  const r = bySource(s);
  ok(s + ' -> 301 /roof-health-report#other-visits (one hop)', !!r && r.destination === NEW + '#other-visits' && r.type === 301, r);
}
const twoHop = red.filter((r) => OLD.test(String(r.destination || ''))).map((r) => r.source);
ok('no redirect lands on /inspect (that would be a second hop)', twoHop.length === 0, twoHop);
const firstOld = red.findIndex((r) => r.source === '/inspect');
const shadow = red.slice(0, firstOld).find((r) => /^\/insp/.test(String(r.source || '')));
ok('no earlier redirect catches /inspect first', firstOld !== -1 && !shadow, shadow);

console.log('\nNo public page or partial links /inspect');
function walk(dir, out) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = dir + '/' + e.name;
    if (e.isDirectory()) walk(p, out);
    else if (/\.html$/.test(e.name)) out.push(p);
  }
  return out;
}
const pages = walk('docs', []);
const linking = [];
let toNew = 0;
for (const p of pages) {
  const paths = hrefs(doc(p)).map(pathOf);
  if (paths.some((x) => x === '/inspect')) linking.push(p);
  toNew += paths.filter((x) => x === NEW).length;
}
ok('no page under docs/ (' + pages.length + ') links /inspect', linking.length === 0, linking.slice(0, 10));
ok('...and the scan sees the new links (control)', toNew > 300, toNew);
for (const f of ['footer-extended', 'nav-blog', 'mobile-nav-blog', 'nav-microsite']) {
  const paths = hrefs(doc('site-src/partials/' + f + '.html')).map(pathOf);
  ok('site-src/partials/' + f + '.html links /roof-health-report, not /inspect', paths.includes(NEW) && !paths.includes('/inspect'), paths);
}

console.log('\nSitemap and speculation rules');
const locs = doc('docs/sitemap.xml').$$('loc').map((l) => l.text.trim());
ok('sitemap lists /roof-health-report, not /inspect', locs.includes(SITE + NEW) && !locs.includes(SITE + '/inspect'));
const specJson = json('docs/speculation.json');
const notList = [];
(function grab(v) {
  if (Array.isArray(v)) v.forEach(grab);
  else if (v && typeof v === 'object') { if (v.not && Array.isArray(v.not.href_matches)) notList.push(...v.not.href_matches); Object.values(v).forEach(grab); }
})(specJson);
ok('speculation rules never prerender the new page or the old address', [NEW, NEW + '.html', '/inspect', '/inspect.html'].every((p) => notList.includes(p)), notList);

console.log('\nEmails link the new page (built by their real functions)');
const E = require('../functions/estimate-email-logic.js');
const est = E.buildEstimateSummary(E.sanitizeEmailEstimate({ v: 1, service: 'storm-damage' }));
ok('storm-damage estimate email links /roof-health-report', est.indexOf(SITE + NEW) !== -1 && !OLD.test(est), est);
const G = require('../functions/guide-copy-logic.js');
const guideLinks = G.GUIDE_SLUGS.map((slug) => hrefs(K.parseTags(G.emailHtml({ slug }))).map(pathOf));
ok('every guide email books through /roof-health-report', guideLinks.every((l) => l.includes(NEW) && !l.includes('/inspect')), guideLinks);
const T = require('../functions/storm-tips-logic.js');
const issues = T.ISSUES.map((i) => T.renderIssue(i.id));
ok('every storm-tips issue links /roof-health-report, not /inspect', issues.every((r) => (r.html + r.text).indexOf(SITE + NEW) !== -1 && !OLD.test(r.html + r.text)));

console.log('\nText checks (no structure to read)');
const llms = K.read('docs/llms.txt');
ok('llms.txt points at /roof-health-report, not /inspect', llms.includes(SITE + NEW) && !OLD.test(llms));
ok('repair-or-replace.js sends its button to /roof-health-report', /cta\.href = '\/roof-health-report';/.test(K.read('docs/assets/js/repair-or-replace.js')));
ok("the form's source tag stays '/inspect' (consent wording version, lead reports)", /out\.source = '\/inspect';/.test(K.read('docs/assets/js/inspect-form.js')));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED'); process.exit(1); }
