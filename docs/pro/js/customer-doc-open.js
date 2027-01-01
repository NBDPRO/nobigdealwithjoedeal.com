/**
 * customer-doc-open.js: the buttons on a document's row (customer-documents.js, on the customer page and in the
 * dashboard's job sheet): View, "Sign your side", "Turn off signing link", and a photo report's share link (on, copied, off). Split out 2026-12-26 so
 * the customer page does not carry them at start-up; loaded on the first tap.
 */
(function () {
  'use strict';
  if (window.NBDDocOpen) return;

  // Close the signature pads left open in a document that can't be signed from here: a signed one is a locked record
  // (the pad for whoever has not signed stayed live, took a signature and threw it away, and stopped the PDF with
  // "Required signatures missing"). The empty signature becomes a plain line. The stored copy is not touched.
  // keep(document) answers the one block to leave open (company-sign.js), if any.
  function closePads(html, keep) {
    var d = new DOMParser().parseFromString(html, 'text/html');
    var open = keep ? keep(d) : null;
    d.querySelectorAll('[data-nbd-sig]').forEach(function (b) {
      if (b === open) return;
      b.querySelectorAll('canvas.nbd-sig-canvas').forEach(function (c) {
        var line = d.createElement('div');
        line.style.cssText = 'height:60px;border-bottom:1px solid #1A3057';
        c.parentNode.replaceChild(line, c);
      });
      b.querySelectorAll('.nbd-sig-controls').forEach(function (c) { c.remove(); });
      b.removeAttribute('data-nbd-sig');
    });
    if (!open) d.querySelectorAll('script[src*="signature-widget.js"]').forEach(function (s) { s.remove(); });
    return '<!DOCTYPE html>\n' + d.documentElement.outerHTML;
  }

  // An unsigned paper whose quote was corrected after it was made says so at the top, on the screen, in print and in the PDF.
  function withLine(html, words) {
    var d = new DOMParser().parseFromString(html, 'text/html'), line = d.createElement('div');
    line.textContent = words;
    line.style.cssText = 'margin:0 0 16px;padding:12px 16px;border:2px solid #b3261e;color:#b3261e;font:700 14px/1.4 Arial,sans-serif';
    d.body.insertBefore(line, d.body.firstChild);
    return '<!DOCTYPE html>\n' + d.documentElement.outerHTML;
  }

  function callFn(name, data) { return window.NBDCustomerDocs.call(name, data); }

  // Re-open a generated document. Its HTML never had a public URL — fetch it
  // through the authed getDocumentHtml callable and render it in the same
  // sandboxed viewer the generator uses, first-party. Delegated (not inline)
  // because the CSP sets script-src-attr 'none'.
  // cosign: open it with the company's box ready to sign.
  async function viewGeneratedDoc(docId, btn, cosign) {
    if (!docId || !window._customerId) return;
    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
    try {
      var data = await callFn('getDocumentHtml', { leadId: window._customerId, docId: docId });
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
        if (window.NBDDocGen && window.NBDDocGen.storedDocHooks) sign = await window.NBDDocGen.storedDocHooks(window._customerId, _row, data.html, data.outdated);
        if (sign && sign.refused) { if (typeof showToast === 'function') showToast(sign.refused, 'error'); sign = null; }
        else if (!sign && typeof showToast === 'function') showToast('Signing did not load. Check your signal and open it again to sign.', 'error');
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
      // Signed by the homeowner, the company's own box still open (company-sign.js): opened to read, one button goes on to
      // the pad; opened by "Sign your side", that one pad is live.
      var co = null;
      if (pads && locked && _row && !_row.bothSigned && !_row.signedSaveFailed && !(window.NBDRole && window.NBDRole.isViewer && window.NBDRole.isViewer())) {
        // Not loaded (no signal): the signed copy still opens to read.
        if (!window.NBDCompanySign && window.ScriptLoader && window.ScriptLoader.load) await window.ScriptLoader.load('js/company-sign.js?v=1').catch(function () {});
        if (cosign && !window.NBDCompanySign && typeof showToast === 'function') showToast('The signature box could not load. Check your signal and try again', 'error');
        if (window.NBDCompanySign && window.NBDCompanySign.waiting(data.html)) {
          var leadId = window._customerId;
          // Flag savedSignature (saved-signature.js): the company's signature, saved or drawn, asks for its signer's face, fingerprint or PIN.
          var checked = window.NBDFlags && window.NBDFlags.enabled('savedSignature');
          if (checked && !window.NBDSavedSignature && window.ScriptLoader && window.ScriptLoader.load) await window.ScriptLoader.load('js/saved-signature.js?v=1').catch(function () {});
          co = cosign ? window.NBDCompanySign.viewerOpts({
            send: async function (png) {
              var proof = checked && window.NBDSavedSignature ? await window.NBDSavedSignature.drawProof({ leadId: leadId, docId: docId, html: data.html }) : {};
              return callFn('countersignDocument', Object.assign({ leadId: leadId, docId: docId, png: png }, proof));
            },
            done: function () { window.NBDCustomerDocs.refresh().then(function () { if (window._customerId === leadId) viewGeneratedDoc(docId); }); }
          }) : { action: { label: '✍️ Sign your side', run: function () { viewGeneratedDoc(docId, null, true); } } };
          if (checked && !cosign) { // one tap here instead of the pad, on the papers a saved one may go on
            var stamp = window.NBDSavedSignature && await window.NBDSavedSignature.actionFor({ leadId: leadId, docId: docId, type: _row.docType, html: data.html,
              done: function () { window.NBDCustomerDocs.refresh().then(function () { if (window._customerId === leadId) viewGeneratedDoc(docId); }); } });
            if (stamp) co.action = stamp;
          }
        }
      }
      // Nothing is signed while the price waits for the address: the pad closes, and the rep is told what to fix.
      var held = sign && !locked && sign.held;
      if (held && typeof showToast === 'function') showToast('Not ready to sign. ' + held, 'warning');
      if (pads && (locked || !sign || held)) viewHtml = closePads(viewHtml, co && cosign ? window.NBDCompanySign.openBox : null);
      if (data.outdated) viewHtml = withLine(viewHtml, data.outdated);
      if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
        window.NBDDocViewer.open(Object.assign({
          html: viewHtml,
          title: data.typeName || 'Document',
          emailSubject: (window.ClaimCore && _row) ? window.ClaimCore.paperSubject(_row.docType, window._currentLead) : '',
          filename: (data.filename || 'document').replace(/(\.(pdf|html?))?$/i, '.pdf'),
          onFile: true
        }, sign && sign.opts, co));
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

  /** "Turn off signing link" on a document's row. */
  async function cancelLink(docId, btn) {
    var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
    if (!(await ask('Turn off this signing link?\n\nThe customer can no longer open or sign through this link. This does not cancel a contract. The record that the link was sent stays, and you can create a new link.'))) return;
    btn.disabled = true;
    try {
      var r = await callFn('cancelSignRequest', { leadId: window._customerId, docId: docId });
      if (typeof showToast === 'function') showToast(r.signed ? 'This signing link can no longer be turned off because the customer has already signed.' : 'Signing link turned off', r.signed ? 'info' : 'success');
    } catch (err) {
      btn.disabled = false;
      if (typeof showToast === 'function') showToast('The link is still on: ' + ((err && err.message) || 'check your signal and try again'), 'error');
      return;
    }
    window.NBDCustomerDocs.refresh();
  }

  /**
   * The link is on (flag photoReportBuilder): say so, and offer to copy it or turn it off. Copying asks the server for
   * nothing, so it cannot email anyone.
   */
  async function sharedLink(doc) {
    var toast = function (m, k) { if (typeof showToast === 'function') showToast(m, k); };
    var pick = await window.NBDCustomerDocs.dialog(function (box, done) {
      var add = function (tag, cls, text) { var n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
      box.appendChild(add('h3', 'dlg-h', 'This report’s link is on'));
      box.appendChild(add('p', 'dlg-note', 'Anyone with the link can open the report until ' + doc.shareEnds.toLocaleDateString() + '. Turn it off and it stops opening. You can make a new one later.'));
      var link = add('input', 'dlg-in', '');
      link.readOnly = true; link.value = doc.shareUrl; link.setAttribute('aria-label', 'Link');
      box.appendChild(link);
      var row = add('div', 'dlg-row', '');
      [['Close', null, 'doc-btn doc-btn-plain'], ['Turn off link', 'off', 'doc-btn doc-btn-plain'], ['Copy link', 'copy', 'doc-btn doc-btn-review']].forEach(function (b) {
        var n = add('button', b[2], b[0]);
        n.type = 'button';
        n.addEventListener('click', function () { done(b[1]); });
        row.appendChild(n);
      });
      box.appendChild(row);
    });
    if (pick === 'copy') {
      try { await navigator.clipboard.writeText(doc.shareUrl); toast('✓ Link copied', 'success'); } catch (_) { toast('Could not copy. Press and hold the link to copy it.', 'error'); }
    } else if (pick === 'off') {
      if (window.NBDRole && !window.NBDRole.guard()) return;
      try {
        await callFn('createReportShareToken', { leadId: window._customerId, documentId: doc.id, off: true });
        toast('Link turned off. Anyone who opens it is told so.', 'success');
      } catch (e) { toast('The link is still on: ' + ((e && e.message) || 'check your signal and try again'), 'error'); return; }
      await window.NBDCustomerDocs.refresh();
    }
  }

  /**
   * Mint (or reuse) the no-login view link for a filed photo report.
   *
   * Until now a photo report could only be downloaded and attached to an email.
   * createReportShareToken accepts a lead-scoped document as of 2026-09-08, so
   * the report can be delivered the way contractors increasingly deliver them:
   * a link that opens on a phone, forwards to the adjuster, expires, and
   * records that it was viewed.
   *
   * The server reuses a live token for the same file, so tapping this twice
   * yields ONE url — revoking the link the rep actually sent then revokes the
   * right thing.
   */
  async function shareLeadDocument(docId, btn) {
    if (!docId || !window._customerId) return;
    var gallery = !!(window.NBDFlags && window.NBDFlags.enabled('photoReportBuilder'));
    var doc = (window._customerDocs || []).filter(function (d) { return d.id === docId; })[0];
    if (gallery && doc && doc.shareUrl && doc.shareEnds > Date.now()) return sharedLink(doc);
    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Linking…'; }
    try {
      var data = await window.NBDCustomerDocs.call('createReportShareToken', Object.assign({ leadId: window._customerId, documentId: docId }, gallery ? { gallery: true } : null));
      if (!data.shareUrl) throw new Error('No link was returned');

      var copied = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(data.shareUrl);
          copied = true;
        }
      } catch (_) { /* clipboard is best-effort; the link is shown either way */ }

      if (typeof showToast === 'function') {
        showToast((copied ? '✓ View link copied — expires in 30 days'
          : '✓ View link ready: ' + data.shareUrl)
          + (gallery && data.emailed && data.sentTo ? '. It was also emailed to ' + data.sentTo : ''), 'success');
      }
      // Repaint so the button becomes "Copy link" — the row now carries a
      // shareUrl written back by the callable. Twice, for the reason
      // _fileReportOnLead does it: the server write and this read race, and
      // both are idempotent.
      await window.NBDCustomerDocs.refresh();
      setTimeout(window.NBDCustomerDocs.refresh, 2500);
    } catch (e) {
      console.warn('shareLeadDocument failed:', e && e.message);
      if (typeof showToast === 'function') {
        showToast('Could not create a link: ' + ((e && e.message) || 'unknown'), 'error');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label || 'Share link'; }
    }
  }

  window.NBDDocOpen = { view: viewGeneratedDoc, cancelLink: cancelLink, share: shareLeadDocument };
})();
