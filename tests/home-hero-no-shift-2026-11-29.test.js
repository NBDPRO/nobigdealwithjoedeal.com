/**
 * tests/home-hero-no-shift-2026-11-29.test.js
 *
 * The homepage hero must not jump on a phone while it finishes loading
 * (documentation/qa/LIVE-SPEED-2026-11-29.md; 414 px on throttled 4G measured CLS ~0.13):
 *   1. the Google rating chip is last in the credentials list and keeps its slot (invisible) until a live rating
 *      fills it, so the reveal adds no row under the Book button (was 0.105 on its own);
 *   2. the h1, the storm line and the credentials fall back to local fonts sized to wrap like Bebas Neue /
 *      Montserrat, so the font swap moves nothing below them; the h1 width is in em (ch follows the fallback's "0").
 * Layout itself was checked in a real browser at 320-1280 px (see the QA note); this pins the pieces that do it.
 * Run: node tests/home-hero-no-shift-2026-11-29.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const T = K.suite('HOMEPAGE HERO: NO LATE SHIFT (2026-11-29)');
const { ok, section } = T;

const html = K.read('docs/index.html');
const css = [...K.lf(html).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const rules = K.cssRules(css);
const faces = [...K.stripCssComments(css).matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, ''));
const face = (fam) => faces.filter((f) => f.includes(`font-family:'${fam.replace(/\s+/g, '')}'`) && /src:local\(/.test(f) && /size-adjust:\d+(\.\d+)?%/.test(f));
const stack = (sel) => ((K.cssRule(rules, sel) || {})['font-family'] || '').replace(/\s+/g, '');

section('1. the rating chip');
{
  const items = K.parseTags(html).$$('ul.hx-proof > li');
  const last = items[items.length - 1];
  const has = (li, a) => Object.prototype.hasOwnProperty.call(li.attrs || {}, a);
  ok('the Google chip ships hidden and is the last credential', items.length >= 5 && !!last && has(last, 'data-nbd-gr-rating-wrap')
    && has(last, 'hidden') && items.slice(0, -1).every((li) => !has(li, 'data-nbd-gr-rating-wrap')), items.map((li) => JSON.stringify(li.attrs)).join(' '));
  const slot = K.cssRule(rules, '.hx-proof li[data-nbd-gr-rating-wrap]') || {};
  const held = K.cssRule(rules, '.hx-proof li[data-nbd-gr-rating-wrap][hidden]') || {};
  ok('its slot is kept while hidden (laid out, invisible) at a fixed width of at least 8.4em',
    held.display === 'inline-flex' && held.visibility === 'hidden' && parseFloat(slot['min-width']) >= 8.4 && /em$/.test(slot['min-width'] || ''),
    JSON.stringify({ slot, held }));
}

section('2. matched fallback fonts');
{
  const h1 = K.cssRule(rules, '.hx-hero h1') || {};
  // Bebas line 1 "The Cincinnati & N. KY" must fit: 7.19em on Windows, ~7.24em on Linux/Android (hinting).
  // "who answers his own" (7.31em on Windows) must not. 7.2em and 7.25em both gave 4 lines at 768 px on Linux CI.
  const mw = /^([\d.]+)em$/.exec(h1['max-width'] || '');
  ok('h1: Bebas Neue, then the Arial and Roboto fallbacks; width in em between both platforms\' limits (7.26-7.30em), not ch',
    stack('.hx-hero h1').startsWith("'BebasNeue','BebasFallbackA','BebasFallbackR'") && !!mw && +mw[1] >= 7.26 && +mw[1] <= 7.30, JSON.stringify(h1));
  ok('storm line + credentials: Montserrat, then the Arial and Roboto fallbacks',
    stack('.hx-storm').startsWith("'Montserrat','MontFallbackA','MontFallbackR'") && stack('.hx-proof') === stack('.hx-storm'), stack('.hx-storm'));
  ok('every fallback family is a local() face with a size-adjust (Mont: a 400 and a 700 face each)',
    face('Bebas Fallback A').length === 1 && face('Bebas Fallback R').length === 1 && face('Mont Fallback A').length === 2 && face('Mont Fallback R').length === 2,
    faces.join(' | '));
}

T.done();
