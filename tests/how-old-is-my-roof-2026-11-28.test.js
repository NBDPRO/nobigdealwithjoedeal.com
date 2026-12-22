/**
 * tests/how-old-is-my-roof-2026-11-28.test.js — the "How old is my roof?" guide
 * at /services/how-old-is-my-roof.
 *
 * Checks the page's structure (one H1, canonical, FAQPage JSON-LD whose
 * questions are the visible FAQ questions), that it ends at /roof-check (what
 * /roof-score redirects to) and /roof-health-report, that the three pages that should
 * point at it do, that it is in the sitemap, and the claim rules: no
 * "licensed", no insurance-outcome promise, no claim about which towns
 * require a re-roof permit, and only the lifespan ranges the site already
 * states (architectural 25–30, 3-tab 15–20).
 *
 * Run: node tests/how-old-is-my-roof-2026-11-28.test.js
 */
'use strict';

const K = require('./lib/src-kit');

const T = K.suite('\nHOW OLD IS MY ROOF — page structure, links, claims');
const { ok } = T;
const PAGE = 'docs/services/how-old-is-my-roof.html';
const URL = 'https://nobigdealwithjoedeal.com/services/how-old-is-my-roof';
const html = K.read(PAGE);
const doc = K.parseTags(html);

const norm = (s) => String(s).replace(/&rsquo;|&lsquo;|[‘’]/g, "'").replace(/&ldquo;|&rdquo;|[“”]/g, '"')
  .replace(/&amp;/g, '&').replace(/&ndash;|–/g, '-').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

T.section('structure');
ok('exactly one <h1>', doc.$$('h1').length === 1);
const canon = doc.$$('link').find((l) => l.attrs.rel === 'canonical');
ok('canonical is the clean URL', canon && canon.attrs.href === URL, canon && canon.attrs.href);
const ld = doc.$$('script').filter((s) => s.attrs.type === 'application/ld+json').map((s) => { try { return JSON.parse(s.text); } catch (e) { return null; } });
ok('every JSON-LD block parses', ld.every(Boolean));
const faq = ld.find((j) => j && j['@type'] === 'FAQPage');
const visibleQs = doc.$$('.faq-q').map((q) => norm(q.html));
ok('FAQPage JSON-LD exists with 5+ questions', faq && faq.mainEntity.length >= 5, faq && faq.mainEntity.length);
ok('FAQ JSON-LD questions are the visible FAQ questions, in order',
  faq && JSON.stringify(faq.mainEntity.map((q) => norm(q.name))) === JSON.stringify(visibleQs), visibleQs.join(' | '));
const visibleAs = doc.$$('.faq-a').map((a) => norm(a.html));
ok('every FAQ JSON-LD answer is the visible answer',
  faq && faq.mainEntity.every((q, i) => norm(q.acceptedAnswer.text) === visibleAs[i]));
ok('no inline event handlers', !/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script[\s\S]*?<\/script>/gi, '')));

T.section('the ways to tell are covered');
const body = norm(doc.$('main').html).toLowerCase();
for (const [label, re] of [
  ['closing / purchase paperwork', /closing and purchase paperwork/],
  ['seller disclosure', /seller's disclosure/],
  ['permit records, generically', /check with your city or county building department/],
  ['granule loss', /granule loss/], ['curling', /curling/], ['cracking', /cracking/],
  ['shingle style (3-tab vs architectural)', /3-tab[\s\S]*architectural|architectural[\s\S]*3-tab/],
  ['ask the previous owner', /the previous owner/], ['ask the installer', /the installer/],
]) ok('covers ' + label, re.test(body));

T.section('links out and in');
const hrefs = doc.$$('main a').map((a) => a.attrs.href);
ok('links to /roof-check (the /roof-score redirect target)', hrefs.includes('/roof-check'));
ok('links to /roof-health-report', hrefs.includes('/roof-health-report'));
ok('final CTA points at /roof-health-report', doc.$$('.final-cta a').some((a) => a.attrs.href === '/roof-health-report'));
for (const rel of ['docs/repair-or-replace.html', 'docs/services/roof-replacement.html', 'docs/services/real-estate-roof-inspection.html']) {
  ok(rel + ' links to the guide', K.parseTags(K.read(rel)).$$('a').some((a) => a.attrs.href === '/services/how-old-is-my-roof'));
}
const locs = K.parseTags(K.read('docs/sitemap.xml')).$$('loc').map((l) => l.text.trim());
ok('in the sitemap', locs.includes(URL));

T.section('claim rules');
const text = norm(html.replace(/<!-- nbd:partial[\s\S]*?<!-- \/nbd:partial[^>]*-->/g, '')).toLowerCase();
ok('never says "licensed"', !/\blicensed\b/.test(text));
ok('no insurance-outcome promise', !/insurance (will|is going to) (pay|cover)|we handle (the|your) claim|guaranteed? approv/.test(text));
ok('no claim about which towns require permits', !/(require|requires|need|needs) a (re-roof |roofing )?permit/.test(text.replace(/whether a re-roof needed a permit/g, '')));
const ranges = [...text.matchAll(/(\d+)\s*-\s*(\d+)\s*years?|(\d+)\s*-\s*(\d+)(?=[,.]| so| and)/g)].map((m) => (m[1] || m[3]) + '-' + (m[2] || m[4]));
ok('only the site\'s existing lifespan ranges (25-30, 15-20)', ranges.length > 0 && ranges.every((r) => r === '25-30' || r === '15-20'), ranges.join(','));

T.done();
