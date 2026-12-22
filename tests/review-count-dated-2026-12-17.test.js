/**
 * tests/review-count-dated-2026-12-17.test.js — the homepage shows a DATED
 * Google review count as static HTML, from one source.
 *
 * WHY: a secret-shop scorecard found crawlers can't read the homepage review
 * count, because the only count is the live one google-reviews-widget.js fills
 * in after load. Joe gave the go (game plan row 49) for a static line, and the
 * figure has to be a checked one: 38 Google reviews as of 2026-11-15 (the
 * verified figure, plan line C12/F10), refreshed 2026-12-22 to 39 from the
 * Business Profile count the site's own /api/google-reviews served that day. The date is what lets it ship static:
 * an undated count goes stale the day the next review lands, which is why
 * tests/no-hardcoded-rating-2026-10-16.test.js and
 * tests/homeowner-honesty-schema-reviews-2026-10-06.test.js still fail any
 * count outside this one dated region.
 *
 * Checks:
 *   1. site-src/partials/review-count.html is the one source: one line,
 *      "39 Google reviews · as of Dec 22, 2026", with <time datetime="2026-12-22">
 *      whose words say the same day.
 *   2. The homepage carries it once, inside #reviews, as plain visible text
 *      (not hidden, not a live data-nbd-gr-* hook), and the region matches the
 *      partial (apply-partials --check).
 *   3. No other public page carries a copy, so the figure lives in one place.
 *   4. No rating number or stars in the line (no verified average exists yet:
 *      TODO for Joe/Lincoln), and no aggregateRating / reviewCount JSON-LD on
 *      the homepage (self-serving review markup is ineligible on Google).
 *   5. No banned or gating wording in the line.
 *
 * Zero deps. Run: node tests/review-count-dated-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const K = require('./lib/src-kit');
const T = K.suite('HOMEPAGE: a dated Google review count in static HTML, from one source');
const { ok, section } = T;

const VERIFIED_COUNT = 39;
const VERIFIED_AS_OF = '2026-12-22';
const EXPECTED_LINE = '39 Google reviews · as of Dec 22, 2026';

const partial = K.parseTags(K.read('site-src/partials/review-count.html'));
const home = K.parseTags(K.read('docs/index.html'));

section('1. the partial is the one source, and its date reads right');
const srcLines = partial.$$('p.reviews-count-dated');
ok('the partial holds exactly one dated count line', srcLines.length === 1, srcLines.length);
const srcLine = srcLines[0];
const norm = (s) => String(s || '').replace(/&middot;|&#183;/g, '·').replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const srcText = srcLine ? norm(srcLine.text) : '';
ok('it reads "' + EXPECTED_LINE + '"', srcText === EXPECTED_LINE, srcText);
const time = srcLine && srcLine.$('time');
ok('its date is a <time> with the verified datetime ' + VERIFIED_AS_OF, !!time && time.attr('datetime') === VERIFIED_AS_OF, time && time.attr('datetime'));
const spoken = time ? new Date(time.attr('datetime') + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
ok('the date words say the same day as the datetime', !!time && norm(time.text) === spoken, (time && time.text) + ' vs ' + spoken);
ok('the count is the verified figure (' + VERIFIED_COUNT + ')', srcText.split(' ')[0] === String(VERIFIED_COUNT), srcText);

section('2. the homepage shows it once, inside #reviews, as static visible text');
const homeLines = home.$$('p.reviews-count-dated');
ok('the homepage carries the line once', homeLines.length === 1, homeLines.length);
const homeLine = homeLines[0];
ok('the homepage line is the partial, word for word', !!homeLine && norm(homeLine.text) === srcText, homeLine && homeLine.text);
let inReviews = false, hidden = false;
for (let e = homeLine; e; e = e.parent) {
  if (e.tag === 'section' && e.attrs.id === 'reviews') inReviews = true;
  if (e.attrs && ('hidden' in e.attrs || /display\s*:\s*none/i.test(e.attrs.style || ''))) hidden = true;
}
ok('it sits inside the reviews section', inReviews);
ok('nothing around it ships hidden', !hidden);
ok('it is not a live widget hook (crawlers read it as it ships)', !!homeLine && !Object.keys(homeLine.attrs).some((k) => k.startsWith('data-nbd-gr')));
const pageHtml = home.html;
const open = pageHtml.indexOf('<!-- nbd:partial review-count -->');
const close = pageHtml.indexOf('<!-- /nbd:partial review-count -->');
ok('the line is inside one generator-owned review-count region',
  open !== -1 && close > open && pageHtml.indexOf('<!-- nbd:partial review-count -->', open + 1) === -1
  && !!homeLine && homeLine.start > open && homeLine.end < close);
const gate = spawnSync(process.execPath, [path.join(K.ROOT, 'scripts/apply-partials.js'), '--check'], { encoding: 'utf8' });
ok('apply-partials --check: every region, this one included, matches its partial', gate.status === 0, (gate.stdout || '') + (gate.stderr || ''));

section('3. no other public page carries a copy');
const copies = [];
(function walk(dir, top) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!(top && ['pro', 'admin', 'dev', 'sites'].includes(e.name)) && e.name !== 'vendor') walk(p, false); continue; }
    if (!e.name.endsWith('.html')) continue;
    const r = path.relative(K.ROOT, p).split(path.sep).join('/');
    if (r === 'docs/index.html') continue;
    if (K.parseTags(K.read(r)).$$('.reviews-count-dated').length) copies.push(r);
  }
})(path.join(K.ROOT, 'docs'), true);
ok('only the homepage shows the dated count', copies.length === 0, copies.join(', '));

section('4. no rating number, and no self-serving review JSON-LD');
ok('the line names no rating or stars', !/\d\.\d|★|star/i.test(srcText), srcText);
const ldKeys = [];
const walkJson = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { ldKeys.push(k); walkJson(x); } };
let ldParsed = 0;
for (const s of home.$$('script')) {
  if (s.attr('type') !== 'application/ld+json') continue;
  try { walkJson(JSON.parse(s.html)); ldParsed++; } catch (e) { /* seo-surface.test.js owns JSON-LD validity */ }
}
ok('the homepage JSON-LD was read', ldParsed > 0, ldParsed);
ok('the homepage JSON-LD has no aggregateRating / reviewCount / ratingCount',
  !ldKeys.some((k) => k === 'aggregateRating' || k === 'reviewCount' || k === 'ratingCount'));

section('5. wording');
const words = srcText.toLowerCase();
for (const w of ['inspection', 'assessment', 'licensed', 'matching', 'happy', 'best', 'top', 'verified 5', 'five-star', 'filtered', 'selected']) {
  ok('the line does not say "' + w + '"', words.indexOf(w) === -1, srcText);
}

T.done();
