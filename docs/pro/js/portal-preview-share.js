/**
 * NBD Pro - portal-preview-share.js
 * The "Portal preview" modal (portal-link-helpers.js) embeds the homeowner
 * portal, which shows an estimate only once the rep has shared it
 * (functions/portal.js isSharedEstimate). When the lead's newest estimate is
 * still private this adds a bar saying so, with the one click that shares it
 * (same stamp as the estimate row's Share button) and reloads the preview.
 * Lazy: portal-link-helpers.js loads it when a preview opens.
 */
(function () {
  'use strict';
  // The portal shows an estimate only once the rep has shared it
  // (functions/portal.js isSharedEstimate), so a rep previewing a lead whose
  // newest estimate is still private sees no estimate and cannot tell why.
  // Say so, with the one click that shares it (same stamp as the estimate
  // row's Share button) and reload the preview.
  function _unsharedEstimate(lead) {
    const t = (e) => (e.createdAt && e.createdAt.toMillis ? e.createdAt.toMillis() : 0);
    const mine = (window._estimates || []).filter((e) => e && e.leadId === lead.id && e.deleted !== true).sort((a, b) => t(b) - t(a));
    const e = mine[0];
    if (!e || (e.customerHidden !== true && (e.sharedWithHomeowner === true || e.sentAt || (e.signedPrice && e.signedPrice.from === 'sign_request') || ['sent', 'viewed', 'signed', 'declined', 'expired'].indexOf(e.signatureStatus) >= 0))) return null;
    return e;
  }

  function attach(iframe, lead, _toast) {
    const est = lead && lead.id ? _unsharedEstimate(lead) : null;
    if (!est || !window.updateDoc || !window.doc || !window.db || !window.serverTimestamp) return;
    const bar = document.createElement('div');
    bar.id = 'nbd-portal-preview-unshared';
    bar.style.cssText = 'display:flex;align-items:center;gap:10px;padding:8px 18px;background:#fff4e5;color:#5a3a00;font-size:12px;flex-shrink:0;';
    const msg = document.createElement('span');
    msg.style.cssText = 'flex:1;line-height:1.4;';
    msg.textContent = 'The homeowner can\u2019t see "' + (est.name || est.addr || 'this estimate') + '" yet \u2014 it hasn\u2019t been shared.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Share with homeowner';
    btn.style.cssText = 'padding:6px 12px;border:0;border-radius:6px;background:var(--orange,#BD5728);color:#fff;font-weight:700;cursor:pointer;';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await window.updateDoc(window.doc(window.db, 'estimates', est.id), { sharedWithHomeowner: true, customerHidden: false, sharedAt: window.serverTimestamp() });
        est.sharedWithHomeowner = true; est.customerHidden = false;
        bar.remove();
        if (iframe) iframe.src = iframe.src;
        _toast('Estimate shared with homeowner', 'success');
      } catch (e) {
        btn.disabled = false;
        _toast('Could not share the estimate \u2014 try again', 'error');
      }
    });
    bar.appendChild(msg);
    bar.appendChild(btn);
    const frameBox = iframe && iframe.parentNode;
    if (frameBox && frameBox.parentNode) frameBox.parentNode.insertBefore(bar, frameBox);
  }

  window.NBDPortalPreviewShare = { attach: attach };
})();
