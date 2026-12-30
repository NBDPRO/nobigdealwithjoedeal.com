/**
 * company-sign.js: the company signs its box on a document the homeowner has already signed (2026-12-26).
 *
 * The signing page tells the homeowner "your contractor signs their part", and a change order says it takes effect only
 * when both have signed; nothing in the app could add that signature. customer-documents.js loads this file when such a
 * document is opened. The signed copy opens with one live pad, the company's, and the drawn signature goes to the
 * countersignDocument callable, which puts it into the stored signed copy. Nothing else on this page can change that copy.
 *
 * The signature is drawn each time. It is not offered from an earlier document, and it is not kept for the next one. The one
 * exception is a signature its owner saved for themselves (flag savedSignature, saved-signature.js, 2026-12-30): that one
 * never passes through here. With that switch on, a drawn one too is sent only after its signer's own passkey check for the
 * document they have open (drawProof, in customer-doc-open.js send).
 */
(function (root) {
  'use strict';
  if (!root || root.NBDCompanySign) return;

  // The same reading as functions/remote-signing.js isCompanyBlock (tests/company-sign-2026-12-26.test.js holds the two together).
  var COMPANY = /(^|[^a-z])(rep|representative|contractor|inspector|assessor|estimator|project[-_ ]manager)([^a-z]|$)/i;
  function isCompany(block) {
    var role = block.getAttribute('data-nbd-sig') || '';
    var who = role === 'other' ? (block.getAttribute('data-label') || '') : role;
    return !/owner|customer|buyer/i.test(who) && COMPANY.test(who);
  }
  function isFinal(block) { return block.getAttribute('data-nbd-sig-finalized') === '1'; }

  /** The company's box in a parsed document, still open while somebody on the homeowner's side has signed. */
  function openBox(doc) {
    var all = Array.prototype.slice.call(doc.querySelectorAll('[data-nbd-sig]'));
    if (!all.some(function (b) { return isFinal(b) && !isCompany(b); })) return null;
    return all.filter(function (b) { return isCompany(b) && !isFinal(b) && b.querySelector('canvas'); })[0] || null;
  }
  function waiting(html) {
    return /data-nbd-sig-finalized="1"/.test(html) && !!openBox(new DOMParser().parseFromString(html, 'text/html'));
  }

  /**
   * The viewer's options while the company's box is open to sign.
   * o = { send(png) -> Promise, done() }. A signature that did not reach the server stays drawn, and Save sends it again.
   */
  function viewerOpts(o) {
    var png = '';
    var saved = false;
    var filing = null;
    function toast(m, kind) { if (typeof root.showToast === 'function') root.showToast(m, kind); }
    function file() {
      if (saved || !png) return Promise.resolve(saved);
      if (!filing) {
        filing = Promise.resolve().then(function () { return o.send(png); }).then(function () { saved = true; return true; }, function (e) {
          toast((e && e.message) || 'Your signature was not saved. Check your signal and try again.', 'error');
          return false;
        }).then(function (ok) { filing = null; return ok; });
      }
      return filing;
    }
    return {
      saveLabel: '✍️ Save signed document',
      showPad: true,
      onPersistFinalized: function (html, signers) {
        if (signers && signers[0] && signers[0].png) png = signers[0].png;
        return file();
      },
      onSave: function () {
        return file().then(function (ok) {
          if (!ok) return { notSaved: true };
          setTimeout(o.done, 0);
          return true;
        });
      }
    };
  }

  root.NBDCompanySign = { waiting: waiting, openBox: openBox, viewerOpts: viewerOpts };
})(typeof window !== 'undefined' ? window : null);
