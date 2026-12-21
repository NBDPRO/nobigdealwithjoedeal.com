/**
 * nbd-brand-tokens.js: the NBD Document Standard (locked 2026-09-07) as data, in one place.
 *
 * The seven colour tokens and the two font stacks that every NBD customer document uses. The
 * copies that actually render (document-generator-templates.js palette block,
 * document-generator.js, functions/render-pdf.js) are pinned to this file by
 * tests/nbd-brand-tokens-2026-12-19.test.js, so a drift in any copy fails CI.
 * Tenants override through their companyProfile brand colours; these are NBD's.
 *
 * Pure data, no DOM: window.NBDBrandTokens in the browser, module.exports in Node.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDBrandTokens = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var COLORS = Object.freeze({
    navy: '#1A3057',
    navyDeep: '#12223D',
    orange: '#BD5728',
    grey: '#4C4C4D',
    ink: '#14181F',
    rule: '#DFE2E7',
    wash: '#F6F7F8'
  });
  // Fallback stacks are mandatory: neither face is a system font.
  var FONTS = Object.freeze({
    display: "'Montserrat','Segoe UI',Helvetica,Arial,sans-serif",
    body: "'Lato','Segoe UI',Helvetica,Arial,sans-serif"
  });
  return Object.freeze({ COLORS: COLORS, FONTS: FONTS, LOCKED_ON: '2026-09-07' });
});
