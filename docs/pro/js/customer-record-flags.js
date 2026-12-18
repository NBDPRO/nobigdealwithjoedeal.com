/**
 * customer-record-flags.js — two customer-record flags (CRM master fix,
 * 2026-12-14), kept off the boot path: customer-bootstrap.module.js fetches
 * this file through ScriptLoader.load when the record header paints, then
 * calls paint(). Each later estimate-list render (loadEstimates fires
 * nbd:data-refreshed with source "estimates" just before it writes the rows)
 * repaints on the next tick, once the rows are in the page.
 *
 *   CRM-046  "Valid through <date>" (or "(expired)") under each estimate row
 *            that carries the V2 builder's validThrough.
 *   CRM-047  a placeholder lead address, or an estimate saved with a
 *            different address, is flagged right after the address.
 *
 * paint() reads window._currentLead / _leadDoc, window._customerEstimates and
 * the rendered #estimateList rows; it is safe to call again (it redraws).
 * window.NBDRecordFlags = { paint, estValidThroughHtml, addrIsPlaceholder, addressFlag, renderAddressFlag }
 */
(function () {
  'use strict';
  if (window.NBDRecordFlags) return;
  // CRM-046: the estimate's structured valid-through date ('YYYY-MM-DD',
  // written by the V2 builder's save and printed on its PDF from the same
  // value). Older estimates carry none and show nothing.
  function _estValidThroughHtml(est, esc) {
    const v = est && est.validThrough;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return '';
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const label = new Date(Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)))
      .toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    const expired = v < today;
    return `<div class="cbx-date cbx-valid-through${expired ? ' is-expired' : ''}"${expired ? ' style="color:var(--red,#c53030);"' : ''}>Valid through ${esc(label)}${expired ? ' (expired)' : ''}</div>`;
  }

  // CRM-047: a lead address that is a placeholder ("Address to confirm",
  // TBD, a region with no street) is flagged beside the address, and so is an
  // estimate whose address differs from the record's. Uploaded PDFs are not
  // read; only the address fields saved on estimate docs.
  const _ADDR_PLACEHOLDER_RE = /\b(address to confirm|to confirm|tbd|tba|unknown|not provided|no address|n\/a|placeholder)\b/i;
  const _ADDR_REGION_ONLY_RE = /^(greater\s+)?(cincinnati|cincy|northern\s+kentucky|nky|dayton)(\s+area)?(\s*,?\s*(oh|ohio|ky|kentucky))?$/i;
  function _addrIsPlaceholder(a) {
    const s = String(a == null ? '' : a).trim();
    if (!s) return false;                      // blank already shows '—'
    if (_ADDR_PLACEHOLDER_RE.test(s) || _ADDR_REGION_ONLY_RE.test(s)) return true;
    return !/\d/.test(s);                      // no house number at all
  }
  const _ADDR_WORDS = { street: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct',
    boulevard: 'blvd', place: 'pl', circle: 'cir', terrace: 'ter', parkway: 'pkwy', highway: 'hwy',
    north: 'n', south: 's', east: 'e', west: 'w' };
  function _addrStreetKey(a) {
    return String(a == null ? '' : a).toLowerCase().split(',')[0]
      .replace(/[.#]/g, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
      .map(w => _ADDR_WORDS[w] || w).join(' ');
  }
  function _estimateAddress(est) {
    if (!est) return '';
    return String(est.addr || est.address || est.customerAddress || (est.customer && est.customer.address) || '').trim();
  }
  // { kind: 'placeholder' | 'mismatch' | '', docAddress, docName }
  function _addressFlag(leadAddress, estimates) {
    const placeholder = _addrIsPlaceholder(leadAddress);
    const leadKey = placeholder ? '' : _addrStreetKey(leadAddress);
    let doc = null;
    (Array.isArray(estimates) ? estimates : []).some(est => {
      if (!est || est.deleted === true) return false;
      const a = _estimateAddress(est);
      if (!a || _addrIsPlaceholder(a)) return false;
      if (leadKey && _addrStreetKey(a) === leadKey) return false;
      doc = { docAddress: a, docName: String(est.title || est.name || 'Estimate') };
      return true;
    });
    if (placeholder) return Object.assign({ kind: 'placeholder', docAddress: '', docName: '' }, doc || {});
    if (doc && leadKey) return Object.assign({ kind: 'mismatch' }, doc);
    return { kind: '', docAddress: '', docName: '' };
  }
  function _renderAddressFlag(lead, estimates) {
    const addrEl = document.getElementById('customerAddress');
    if (!addrEl) return;
    let el = document.getElementById('customerAddressFlag');
    if (!el) {
      el = document.createElement('span');
      el.id = 'customerAddressFlag';
      el.className = 'cbx-addr-flag';
      el.style.cssText = 'margin-left:8px;font-size:11px;font-weight:600;color:#92400e;background:rgba(217,119,6,.14);border:1px solid rgba(217,119,6,.45);padding:1px 8px;border-radius:10px;';
      addrEl.insertAdjacentElement('afterend', el);
    }
    const f = _addressFlag(lead && lead.address, estimates);
    let text = '';
    if (f.kind === 'placeholder') {
      text = f.docAddress
        ? '⚠ Placeholder address. Estimate "' + f.docName + '" has ' + f.docAddress
        : '⚠ Placeholder address. Confirm the street address';
    } else if (f.kind === 'mismatch') {
      text = '⚠ Estimate "' + f.docName + '" has a different address: ' + f.docAddress;
    }
    el.textContent = text;
    el.title = text ? 'Check the address before anything is sent or signed.' : '';
    el.hidden = !text;
  }

  function paint() {
    const ests = window._customerEstimates;
    _renderAddressFlag(window._currentLead || window._leadDoc, ests);
    const list = document.getElementById('estimateList');
    if (!list) return;
    const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    list.querySelectorAll('.nbd-est-row').forEach(row => {
      const old = row.querySelector('.cbx-valid-through');
      if (old) old.remove();
      const id = row.getAttribute('data-est-id');
      const est = (Array.isArray(ests) ? ests : []).find(e => e && String(e.id) === id);
      const html = _estValidThroughHtml(est, esc);
      const date = row.querySelector('.cbx-date');
      if (html && date) date.insertAdjacentHTML('afterend', html);
    });
  }

  window.addEventListener('nbd:data-refreshed', (e) => {
    if (e && e.detail && e.detail.source === 'estimates') setTimeout(paint, 0);
  });

  window.NBDRecordFlags = { paint: paint, estValidThroughHtml: _estValidThroughHtml, addrIsPlaceholder: _addrIsPlaceholder,
    addressFlag: _addressFlag, renderAddressFlag: _renderAddressFlag };
})();
