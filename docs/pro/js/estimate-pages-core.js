/**
 * estimate-pages-core.js — which pages print around an estimate, in what order
 * (2026-12-22, J-055, flag templateBuilder). Pure: no DOM, no network, no money.
 *
 * A company keeps one list. The estimate itself is always in it, once, and can't
 * be hidden or changed from here:
 *
 *   cover      the estimate's own cover, with the company's line on it. Always first.
 *   estimate   the estimate, exactly as it prints today
 *   template   one of the company's own Template Builder pages, filled in for the customer
 *   photos     the photos picked on the estimate
 *   pdf        an uploaded PDF the team shares, page for page
 *
 * Stored as companies/{companyId}/docFormats/estimate-pages (kind 'estimatePages',
 * the list in `blocks`). functions/estimate-pages-core.js is a byte-identical copy
 * (tests/estimate-pages-2026-12-22.test.js holds them together).
 *
 * window.NBDEstimatePagesCore in the browser, module.exports in Node.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.NBDEstimatePagesCore = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var DOC_ID = 'estimate-pages', KIND = 'estimatePages', VERSION = 1;
  // Each page of the company's own is a separate render, so the list stays short.
  var MAX = { pages: 12, templates: 5, pdfs: 5, photos: 24, line: 80, title: 120 };
  var ID = /^[A-Za-z0-9_-]{1,64}$/;

  function text(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }

  /** Whatever was stored → a list that always holds one cover, one estimate and one photos row. */
  function sanitizePages(list) {
    var seen = {}, out = [], count = { template: 0, pdf: 0 };
    (Array.isArray(list) ? list : []).slice(0, 60).forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      var type = p.type, on = p.on !== false;
      if (type === 'cover' || type === 'photos' || type === 'estimate') {
        if (seen[type]) return;
        seen[type] = 1;
        var row = { id: type, type: type, on: type === 'estimate' ? true : on };
        if (type === 'cover') row.line = text(p.line, MAX.line);
        if (type === 'photos') row.title = text(p.title, MAX.title) || 'Photos of your home';
        out.push(row);
      } else if (type === 'template' || type === 'pdf') {
        var ref = String(p.ref || ''), id = type + '-' + ref;
        if (!ID.test(ref) || seen[id] || count[type] >= MAX[type + 's']) return;
        seen[id] = 1; count[type]++;
        out.push({ id: id, type: type, on: on, ref: ref, title: text(p.title, MAX.title) || (type === 'pdf' ? 'PDF' : 'Page') });
      }
    });
    if (!seen.estimate) out.push({ id: 'estimate', type: 'estimate', on: true });
    if (!seen.photos) out.push({ id: 'photos', type: 'photos', on: false, title: 'Photos of your home' });
    var cover = out.filter(function (p) { return p.type === 'cover'; })[0] || { id: 'cover', type: 'cover', on: true, line: '' };
    return [cover].concat(out.filter(function (p) { return p.type !== 'cover'; }));
  }

  /** Move a page one step. The cover stays first; everything else, the estimate included, can move past the rest. */
  function move(list, id, by) {
    var pages = sanitizePages(list), at = pages.map(function (p) { return p.id; }).indexOf(id), to = at + (by < 0 ? -1 : 1);
    if (at < 1 || to < 1 || to >= pages.length) return pages;
    var row = pages.splice(at, 1)[0];
    pages.splice(to, 0, row);
    return pages;
  }

  /**
   * The list for one print. skip: page ids left out this time. photoCount: how many
   * photos are picked on the estimate (none picked, no photo page).
   * → null when it is the plain estimate, or { cover, line, before, after }.
   */
  function plan(list, o) {
    var skip = (o && Array.isArray(o.skip) ? o.skip : []).map(String), photos = Number(o && o.photoCount) || 0;
    var pages = sanitizePages(list), use = function (p) { return p.on && skip.indexOf(p.id) === -1 && (p.type !== 'photos' || photos > 0); };
    var at = pages.map(function (p) { return p.type; }).indexOf('estimate');
    var out = { cover: use(pages[0]), line: pages[0].line, before: pages.slice(1, at).filter(use), after: pages.slice(at + 1).filter(use) };
    return out.cover && !out.line && !out.before.length && !out.after.length ? null : out;
  }

  return { DOC_ID: DOC_ID, KIND: KIND, VERSION: VERSION, MAX: MAX, sanitizePages: sanitizePages, move: move, plan: plan };
});
