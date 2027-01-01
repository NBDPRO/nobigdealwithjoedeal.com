/**
 * held-tax.js: the sales tax of an NBD quote or estimate that was saved with its tax
 * "to be confirmed" (over $25,000, no clear state: deposit-rule.js taxWaits), once its
 * address is right. Joe's flat rate for the state until his CPA confirms it (2026-12-31),
 * not the county's. Asked only for NBD, and only for one so marked: by quick-quote.js,
 * which loads this file when it opens one, and by the estimate builder (estimates bundle).
 *
 * Each save also marks when such a quote's price or address last changed, so a paper made
 * before that can no longer be signed (functions/signed-work.js isOutdated).
 */
(function () {
  'use strict';
  var RATE = { OH: 0.065, KY: 0.06 };

  // { state, rate }, or null while the address is not clear and in any other state.
  // address: the one on the paper, else the customer record's. lead: the customer record.
  function rateFor(address, lead) {
    var R = window.NBDDepositRule, J = window.NBDJurisdiction, l = lead || {};
    if (!R || !R.taxWaits || !J || !J.classify) return null;
    if (R.taxWaits({ tax: 1, total: 1e7, address: address || '', lead: l })) return null;
    var st = J.classify({ address: address || l.address || l.propertyAddress || '', zip: l.zip || l.zipCode || '', state: l.state || '' }).state;
    return RATE[st] ? { state: st, rate: RATE[st] } : null;
  }

  // The fields to save with it: which price and address this is (heldTaxKey: a paper keeps the one it was made from), and,
  // when `money` (its figures) or the address is not that of the last save (`was`), the server's own time of the change.
  function stamp(was, money, address, lead) {
    var l = lead || {};
    var key = [money, String(address || l.address || l.propertyAddress || '').trim(), l.state || '', l.zip || l.zipCode || ''].join('|');
    return key === was ? { heldTaxKey: key } : { heldTaxKey: key, heldTaxAt: window.serverTimestamp ? window.serverTimestamp() : Date.now() };
  }

  window.NBDHeldTax = { rateFor: rateFor, stamp: stamp };
})();
