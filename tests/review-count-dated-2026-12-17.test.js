/**
 * tests/review-count-dated-2026-12-17.test.js — the homepage types no Google
 * review count; the live one is the only one.
 *
 * WHY: from 2026-12-17 the homepage carried a typed, dated line ("39 Google
 * reviews · as of Dec 22, 2026") under the live count, so crawlers could read
 * a number. By 2026-12-26 Google's live number read 38 beside it, two counts
 * on one card. Joe (2026-12-26): the typed one comes off.
 *
 * Checks:
 *   1. #reviews ships no digits next to "reviews", and the retired line and
 *      its partial are gone.
 *   2. The live count hook is still there, empty and hidden, so only Google's
 *      own number can fill it.
 *   3. When Google can't be reached, the card still sends people to the profile.
 *   4. No aggregateRating / reviewCount JSON-LD on the homepage (self-serving
 *      review markup is ineligible on Google).
 * Every other page: tests/no-hardcoded-rating-2026-10-16.test.js and
 * tests/homeowner-honesty-schema-reviews-2026-10-06.test.js.
 *
 * Zero deps. Run: node tests/review-count-dated-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('HOMEPAGE: no typed Google review count, only the live one');

const home = K.parseTags(K.read('docs/index.html'));
const card = home.$('.reviews-rating');
const TYPED = (s) => /\d+\+?\s*(?:verified |real )?(?:google )?reviews?\b/i.test(String(s || ''));

section('1. no typed count');
ok('the review card was found', !!card);
ok('the card types no review count', !!card && !TYPED(card.text), card && card.text);
ok('control: the retired line would be caught', TYPED('39 Google reviews · as of Dec 22, 2026'));
ok('the retired line is gone', home.$$('.reviews-count-dated').length === 0);
ok('its partial is gone, so nothing can stamp it back', !fs.existsSync(path.join(K.ROOT, 'site-src/partials/review-count.html')));

section('2. the live count');
const wrap = card && card.$('[data-nbd-gr-total-wrap]');
const total = card && card.$('[data-nbd-gr-total]');
ok('the live count ships hidden', !!wrap && 'hidden' in wrap.attrs);
ok('...and empty', !!total && total.text.trim() === '', total && total.text);

section('3. when Google cannot be reached');
const link = card && card.$$('a').find((a) => /^https:\/\/g\.page\//.test(a.attr('href') || ''));
ok('the card still links to the Google profile', !!link);

section('4. no self-serving review JSON-LD');
const keys = [];
const walk = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); } };
let parsed = 0;
for (const s of home.$$('script')) {
  if (s.attr('type') !== 'application/ld+json') continue;
  try { walk(JSON.parse(s.html)); parsed++; } catch (e) { /* seo-surface.test.js owns JSON-LD validity */ }
}
ok('the homepage JSON-LD was read', parsed > 0, parsed);
ok('no aggregateRating / reviewCount / ratingCount', !keys.some((k) => ['aggregateRating', 'reviewCount', 'ratingCount'].includes(k)));

done();
