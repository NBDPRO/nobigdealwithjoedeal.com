/**
 * paper-address.js: the address a paper to sign was made for (Lincoln, 2026-12-31).
 * Same file in functions/ and docs/pro/js/ (tests/signature-kept-2026-12-26.test.js compares them). In NBD Pro it loads
 * with the document generator (script-loader.js, docgen), not at start-up.
 */
(function () {
  'use strict';

  // Capitals, punctuation, a country at the end, and a ZIP code only one side has are the same address.
  function _addrKey(v) {
    return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (usa|us|united states( of america)?)$/, '');
  }
  function _sameAddr(a, b) {
    const zip = / \d{5}( \d{4})?$/, bare = function (k) { return k.replace(zip, ''); };
    return a === b || (!(zip.test(a) && zip.test(b)) && bare(a) === bare(b)) || a.replace(/( \d{5}) \d{4}$/, '$1') === b.replace(/( \d{5}) \d{4}$/, '$1');
  }
  /** The addresses a paper prints from: the estimate's own and the customer's. Kept with the paper when it is made or sent. */
  function addressesOf(est, lead) {
    const of = function (x) { return String((x && (x.addr || x.address || x.propertyAddress)) || '').trim().slice(0, 300); };
    return { est: of(est), lead: of(lead) };
  }
  /** Was either one changed since? A blank filled in with the address the paper already had is not a change. */
  function addressMoved(was, est, lead) {
    if (!was || typeof was !== 'object') return false;
    const had = { est: _addrKey(was.est), lead: _addrKey(was.lead) }, now = addressesOf(est, lead);
    if (!had.est && !had.lead) return false;
    return ['est', 'lead'].some(function (k) {
      const n = _addrKey(now[k]);
      return !!n && !(had[k] ? _sameAddr(n, had[k]) : _sameAddr(n, had.est || had.lead));
    });
  }

  const _api = { addressesOf: addressesOf, addressMoved: addressMoved };
  if (typeof window !== 'undefined') window.NBDPaperAddress = _api;
  if (typeof module !== 'undefined' && module.exports) module.exports = _api;
})();
