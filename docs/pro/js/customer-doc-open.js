/**
 * customer-doc-open.js: View on a generated document (customer-documents.js, on the customer page and in the dashboard's
 * job sheet). Split out 2026-12-26 so the customer page does not carry it at start-up; loaded on the first View.
 */
(function () {
  'use strict';
  if (window.NBDDocOpen) return;

  // Close the signature pads left open in a document that can't be signed from here: a signed one is a locked record
  // (the pad for whoever has not signed stayed live, took a signature and threw it away, and stopped the PDF with
  // "Required signatures missing"). The empty signature becomes a plain line. The stored copy is not touched.
  function closePads(html) {
    var d = new DOMParser().parseFromString(html, 'text/html');
    d.querySelectorAll('[data-nbd-sig]').forEach(function (b) {
      b.querySelectorAll('canvas.nbd-sig-canvas').forEach(function (c) {
        var line = d.createElement('div');
        line.style.cssText = 'height:60px;border-bottom:1px solid #1A3057';
        c.parentNode.replaceChild(line, c);
      });
      b.querySelectorAll('.nbd-sig-controls').forEach(function (c) { c.remove(); });
      b.removeAttribute('data-nbd-sig');
    });
    d.querySelectorAll('script[src*="signature-widget.js"]').forEach(function (s) { s.remove(); });
    return '<!DOCTYPE html>\n' + d.documentElement.outerHTML;
  }

  // Re-open a generated document. Its HTML never had a public URL — fetch it
  // through the authed getDocumentHtml callable and render it in the same
  // sandboxed viewer the generator uses, first-party. Delegated (not inline)
  // because the CSP sets script-src-attr 'none'.
  async function viewGeneratedDoc(docId, btn) {
    if (!docId || !window._customerId) return;
    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
    try {
      if (!window._functions || !window._httpsCallable) {
        var mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        window._functions = window._functions || mod.getFunctions();
        window._httpsCallable = window._httpsCallable || mod.httpsCallable;
      }
      var fn = window._httpsCallable(window._functions, 'getDocumentHtml');
      var res = await fn({ leadId: window._customerId, docId: docId });
      var data = (res && res.data) || {};
      if (!data.html) throw new Error('Document is empty');
      // A printed copy of an unsigned contract-class document carries its id and short digest (flag docClauseSetV1;
      // the generator answers '' when the flag is off, so the document opens exactly as before).
      var viewHtml = data.html;
      var _row = (window._customerDocs || []).filter(function (d) { return d.id === docId; })[0];
      // An unsigned document can be signed or sent from here (document-generator.js storedDocHooks, loaded on demand).
      var sign = null;
      var pads = /data-nbd-sig="/.test(data.html);
      // data.signedAt: signed by the link since this list was read.
      var locked = !_row || _row.signed || !!data.signedAt || _row.status === 'wet_signed_uploaded';
      if (pads && (!locked || _row && _row.signedSaveFailed) && !(window.NBDRole && window.NBDRole.isViewer && window.NBDRole.isViewer())) {
        if (!window.NBDDocGen && window.ScriptLoader && window.ScriptLoader.loadBundle) await window.ScriptLoader.loadBundle('docgen');
        if (window.NBDDocGen && window.NBDDocGen.storedDocHooks) sign = await window.NBDDocGen.storedDocHooks(window._customerId, _row, data.html);
        if (!sign && typeof showToast === 'function') showToast('Signing did not load. Check your signal and open it again to sign.', 'error');
      }
      try {
        if (_row && !_row.signed && window.NBDDocGen && typeof window.NBDDocGen.paperFooterForStored === 'function') {
          viewHtml = (await window.NBDDocGen.paperFooterForStored(data.html, docId, _row.docType)) || data.html;
        }
      } catch (_) { viewHtml = data.html; }
      // Signature received but its copy not saved: it is signed again by a new link, never on a pad here.
      if (sign && locked) {
        ['onSave', 'onPersistFinalized', 'savedSigs', 'consent'].forEach(function (k) { delete sign.opts[k]; });
        sign.opened = null;
      }
      if (pads && (locked || !sign)) viewHtml = closePads(viewHtml);
      if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
        window.NBDDocViewer.open(Object.assign({
          html: viewHtml,
          title: data.typeName || 'Document',
          filename: (data.filename || 'document').replace(/(\.(pdf|html?))?$/i, '.pdf'),
          onFile: true
        }, sign && sign.opts));
        if (sign && sign.opened) sign.opened();
      } else {
        throw new Error('Document viewer is not loaded');
      }
    } catch (e) {
      console.warn('viewGeneratedDoc failed:', e && e.message);
      if (typeof showToast === 'function') {
        showToast('Could not open document: ' + ((e && e.message) || 'unknown'), 'error');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label || 'View'; }
    }
  }

  window.NBDDocOpen = { view: viewGeneratedDoc };
})();
