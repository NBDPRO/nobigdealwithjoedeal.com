// Invoice payment success page (homeowner-facing landing after a Stripe
// payment-link completion — createStripePaymentLink's after_completion redirect).
//
// SECURITY: this page deliberately fetches NOTHING. The invoiceId in the URL is
// treated as an opaque display-only reference, never used to query invoice
// details — a public/unauthenticated read-by-id would be an IDOR. We only echo a
// charset-validated id via textContent (no innerHTML, no reflected-XSS surface).
(function () {
  try {
    var params = new URLSearchParams(window.location.search || '');
    var raw = params.get('invoiceId') || '';
    // Firestore doc ids / our invoice ids are conservative alphanumerics.
    // Anything outside the allowlist (or over-length) → hide the reference row
    // rather than render attacker-influenced junk.
    if (raw && /^[A-Za-z0-9_-]{1,64}$/.test(raw)) {
      var val = document.getElementById('refValue');
      var line = document.getElementById('refLine');
      if (val && line) {
        val.textContent = raw;         // textContent, not innerHTML — inert
        line.style.display = '';
      }
    }
  } catch (_) {
    // Never let a display nicety break the confirmation page.
  }
  // Back to the portal the homeowner tapped Pay on (portal.js left its address
  // on this device). Only our own portal path, only for 2 hours, read once.
  try {
    var back = JSON.parse(localStorage.getItem('nbdPortalReturn') || 'null');
    localStorage.removeItem('nbdPortalReturn');
    var link = document.getElementById('backLink');
    if (link && back && Date.now() - Number(back.t) < 2 * 60 * 60 * 1000
        && /^\/pro\/portal\.html\?token=[A-Za-z0-9_-]{8,200}$/.test(String(back.u))) {
      link.href = back.u;
      link.hidden = false;
    }
  } catch (_) { /* no storage: the note below still says how to get back */ }
})();
