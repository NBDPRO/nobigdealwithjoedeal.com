/**
 * estimate-keep.js: keeps the estimate builder's own files on this phone (2026-12-29, flag tapRoofLines, off).
 *
 * What already opens with no signal: the line list is a plain script (estimate-catalog-xactimate.js) that sw.js keeps
 * after one load, Firestore's on-phone copy has the company's settings and flags, and catalog-costs.js keeps the
 * company's cost book under its own key. The hole: a file changed by a deploy has a new address, so until the builder was
 * opened again WITH signal the phone had no copy of it and the builder did not open on a roof.
 *
 * So once the page is idle, with signal, this asks for the builder files the phone does not have. sw.js stores them as
 * it stores every script; nothing runs. It keeps code only: no price, cost, customer or estimate.
 *
 * It does this only for an account that has opened the builder on this phone, with its cost book read, since
 * signing in: otherwise the builder could open with no signal and price from the starter costs. The mark is
 * per company, and signing out clears it (NBDAuth.purgeAccountStorage drops every nbd_ key).
 *
 * Loaded by dark-features.js only with the flag on. tests/tap-roof-2026-12-29.test.js.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.NBDEstimateKeep = api; api.start(root); }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  var FLAG = 'tapRoofLines', MARK = 'nbd_est_on_phone', BUNDLES = ['estimates', 'taproof'];

  function markKey(w) {
    var c = w._userClaims || {}, id = c.companyId || (w._user && w._user.uid);
    return id ? MARK + ':' + id : '';
  }
  /** The builder is open: noted once this company's cost book has been read. Called by tap-roof.js on every render. */
  function mark(w) {
    var key = markKey(w), cc = w.NBDCatalogCosts;
    if (!key || !cc || !cc.isLoaded || !cc.isLoaded()) return false;
    try {
      if (w.localStorage.getItem(key) !== '1') w.localStorage.setItem(key, '1');
      return true;
    } catch (e) { return false; }
  }
  /** The files the page would ask for: the joined ones where the deploy joined them. */
  function files(w) {
    var sl = w.ScriptLoader || {}, joined = w.__NBD_JOINED_BUNDLES || {}, out = [];
    BUNDLES.forEach(function (n) {
      var plan = joined[n], list = (plan && plan.steps) || (sl.bundles && sl.bundles[n]) || [];
      list.forEach(function (src) {
        var url = new URL(src, w.document.baseURI).href;
        if (out.indexOf(url) === -1) out.push(url);
      });
    });
    return out;
  }
  function mayFetch(w) {
    var n = w.navigator || {}, on = w.NBDFlags && w.NBDFlags.enabled && w.NBDFlags.enabled(FLAG), key = markKey(w);
    if (!on || !key || n.onLine === false || (n.connection && n.connection.saveData)) return false;
    if (!w.caches || !(n.serviceWorker && n.serviceWorker.controller)) return false;   // nobody to store them
    try { return w.localStorage.getItem(key) === '1'; } catch (e) { return false; }
  }
  /** Ask for each file the phone has no copy of, one at a time. The first failure ends it. Never throws. */
  async function keep(w) {
    var got = 0;
    if (!mayFetch(w)) return got;
    try {
      for (var url of files(w)) {
        if (await w.caches.match(url)) continue;
        var res = await w.fetch(url);
        if (!res || !res.ok) break;
        got++;
      }
    } catch (e) { /* signal went: the next visit picks it up */ }
    return got;
  }
  function start(w) {
    var sl = w.ScriptLoader;
    if (sl && sl.bundles && !sl.bundles.taproof) sl.bundles.taproof = ['css/tap-roof.css?v=1', 'js/tap-roof.js?v=1'];   // here, not in script-loader.js: that file is start-up weight
    var go = function () { keep(w); };
    if (w.requestIdleCallback) w.requestIdleCallback(go, { timeout: 15000 }); else w.setTimeout(go, 8000);
  }
  return { FLAG: FLAG, MARK: MARK, markKey: markKey, mark: mark, files: files, mayFetch: mayFetch, keep: keep, start: start };
});
