/**
 * saved-signature.js: your own signature and initials, saved once in Settings > Profile, and stamped on one document at a
 * time (2026-12-30, flag savedSignature, OFF; server: functions/signer-stamp.js).
 *
 * Every save, look and stamp, and every signature drawn for the company on a paper sent by link (company-sign.js), asks the phone or computer in your hand for your face, fingerprint or device PIN (a passkey).
 * Being signed in is not enough, because an assistant may work here on your login. The saved picture is not on this page
 * unless you ask to see it: a stamp is made on the server, from the document you have open.
 *
 * Loaded by dark-features.js on the dashboard and by customer-doc-open.js when a signed document is opened. No inline
 * handlers. The drawing pad is signature-widget.js's own.
 */
(function (W) {
  'use strict';
  if (!W || W.NBDSavedSignature) return;
  var doc = W.document;
  var FLAG = 'savedSignature';
  var NAMES = { signature: 'Signature', initials: 'Initials' };
  var SIZE = { signature: [480, 160], initials: [240, 160] };   // what is kept, whatever screen it was drawn on: a paper shows it at this size
  var PAPERS = { inspectionHomeowner: 'Roof Condition Report (Homeowner)', material_selection: 'Material & Color Selection' };
  var on = function () { return !!(W.NBDFlags && W.NBDFlags.enabled && W.NBDFlags.enabled(FLAG)); };
  var toast = function (m, k) { if (typeof W.showToast === 'function') W.showToast(m, k || 'info'); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };

  // ── the server ────────────────────────────────────────────────────────
  async function call(name, data) {
    if (!W._functions || !W._httpsCallable) {
      var mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      W._functions = W._functions || mod.getFunctions();
      W._httpsCallable = W._httpsCallable || mod.httpsCallable;
    }
    return ((await W._httpsCallable(W._functions, name)(data)) || {}).data || {};
  }
  var known = null;   // { on, signature: { savedAtMs } | null, initials, keyId, papers }
  function info(again) {
    if (!known || again) known = call('signerStamp', { action: 'get' }).catch(function (e) { known = null; throw e; });
    return known;
  }

  // ── "is it you?" ──────────────────────────────────────────────────────
  var b64 = function (buf) { var s = ''; new Uint8Array(buf).forEach(function (b) { s += String.fromCharCode(b); }); return W.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  var raw = function (s) { var t = W.atob(String(s).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(t, function (c) { return c.charCodeAt(0); }); };
  var canCheck = function () { return !!(W.PublicKeyCredential && W.navigator.credentials && W.navigator.credentials.get); };
  var NOT_DONE = 'Nothing was signed. Tap it again when you are ready.';
  // A phone may refuse to ask when too long passed since the tap. The question is kept, so the next tap asks at once.
  // Only the newest: the server keeps one open question.
  var asked = {};
  async function prove(req, makeKey) {
    if (!canCheck()) throw new Error('This browser cannot check that it is you. Open NBD Pro in your phone’s own browser.');
    var k = JSON.stringify(req);
    var a = asked[k] && asked[k].until > Date.now() ? asked[k] : null;
    if (!a) { asked = {}; a = asked[k] = Object.assign(await call('signerStamp', Object.assign({ action: 'ask' }, req)), { until: Date.now() + 90000 }); }
    var cred;
    try {
      if (!a.keyId) {
        if (!makeKey) throw new Error('Save your signature in Settings first.');
        var me = W._user || {};
        cred = await W.navigator.credentials.create({ publicKey: {
          challenge: raw(a.challenge), rp: { id: a.rpId, name: 'NBD Pro' },
          user: { id: W.crypto.getRandomValues(new Uint8Array(16)), name: 'Saved signature' + (me.email ? ' (' + me.email + ')' : ''), displayName: 'Saved signature' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' }, attestation: 'none', timeout: 90000,
          // On a computer, offer the phone first: a key kept on one computer can't be used from anywhere else, and the server refuses it.
          hints: W.matchMedia && W.matchMedia('(pointer: coarse)').matches ? [] : ['hybrid'] } });
      } else {
        cred = await W.navigator.credentials.get({ publicKey: { challenge: raw(a.challenge), rpId: a.rpId, userVerification: 'required', timeout: 90000,
          allowCredentials: [{ type: 'public-key', id: raw(a.keyId) }] } });
      }
    } catch (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) throw new Error(NOT_DONE);
      if (e && e.name === 'SecurityError') throw new Error('Open NBD Pro at nobigdealwithjoedeal.com to use your saved signature.');
      throw e;
    }
    delete asked[k];
    var r = cred.response;
    return a.keyId ? { id: b64(cred.rawId), signature: b64(r.signature), clientData: b64(r.clientDataJSON), authData: b64(r.authenticatorData) }
      : { id: b64(cred.rawId), alg: r.getPublicKeyAlgorithm(), spki: b64(r.getPublicKey()), clientData: b64(r.clientDataJSON), authData: b64(r.getAuthenticatorData()) };
  }

  // ── one tap on an open document ───────────────────────────────────────
  async function shaOf(html) {
    var h = await W.crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
    return Array.prototype.map.call(new Uint8Array(h), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  /** Your check for a signature you drew on this paper. → what countersignDocument wants beside the picture. */
  async function drawProof(o) {
    var seen = await shaOf(o.html);
    return { seenSha256: seen, proof: await prove({ purpose: 'draw', leadId: o.leadId, docId: o.docId, seenSha256: seen }, true) };
  }
  /**
   * The viewer's button for the document on screen, or null when it has to be drawn (switch off, nothing saved, or a paper
   * that is signed by hand). o = { leadId, docId, type, html (as the server sent it), done() }
   */
  async function actionFor(o) {
    if (!on() || !canCheck()) return null;
    var me = await info().catch(function () { return null; });
    if (!me || !me.on || !me.signature || (me.papers || []).indexOf(o.type) === -1) return null;
    var busy = false;
    return { label: '✍️ Stamp my signature', run: async function () {
      if (busy) return;
      busy = true;
      try {
        var seen = await shaOf(o.html);
        var proof = await prove({ purpose: 'stamp', leadId: o.leadId, docId: o.docId, seenSha256: seen });
        await call('countersignDocument', { leadId: o.leadId, docId: o.docId, saved: true, seenSha256: seen, proof: proof });
        toast('Signed. Your signature is on it now.', 'success');
        o.done();
      } catch (e) {
        toast((e && e.message) || 'Not signed. Check your signal and try again.', 'error');
      } finally { busy = false; }
    } };
  }

  // ── Settings > Profile ────────────────────────────────────────────────
  var S = { me: null, error: '', open: { signature: false, initials: false }, shown: {}, busy: false };
  var panel = null, pads = {};
  var btn = function (act, what, words, cls) {
    return '<button type="button" class="btn ' + (cls || 'btn-ghost') + '" data-ss="' + act + '" data-ss-what="' + what + '"' + (S.busy ? ' disabled' : '') + '>' + words + '</button>';
  };
  function boxHtml(what) {
    var have = S.me && S.me[what];
    var drawing = !have || S.open[what];
    var low = NAMES[what].toLowerCase();
    var h = '<div class="ss-box ss-' + what + '"><div class="ss-name">' + NAMES[what] + '</div>';
    if (drawing) {
      h += '<canvas class="ss-pad" data-ss-pad="' + what + '" role="img" aria-label="Draw your ' + low + ' here"></canvas>'
        + '<div class="ss-row">' + btn('save', what, 'Save ' + low, 'btn-orange') + btn('clear', what, 'Clear') + btn('undo', what, 'Undo')
        + (have ? btn('keep', what, 'Keep the old one') : '') + '</div>';
    } else {
      h += S.shown[what] ? '<img class="ss-pad ss-pic" src="' + esc(S.shown[what]) + '" alt="Your saved ' + low + '">'
        : '<div class="ss-pad ss-hid">Saved ' + esc(new Date(have.savedAtMs).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' })) + '</div>';
      h += '<div class="ss-row">' + (S.shown[what] ? btn('hide', what, 'Hide') : btn('show', what, 'Show it')) + btn('replace', what, 'Replace') + btn('remove', what, 'Remove') + '</div>';
    }
    return h + '</div>';
  }
  // A lost phone: its passkey normally comes back with the phone's own account. If it did not, this is the way in again.
  function lost() {
    if (!S.me.keyId) return '';
    var due = S.me.startOverAtMs, now = Date.now();
    var when = due ? new Date(due).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    return '<div class="ss-lost"><div class="ss-name">Lost your phone?</div><p class="ss-note">' + (!due ? 'Sign in to the same Apple or Google account on your new phone and the check comes back by itself. If it does not, start over: sign out, sign in again, tap the button. After a day, sign out, sign in again and tap "Finish starting over" within a week. That clears your saved signature and the old check, so you can set them up again. Until then you can still sign in person or on paper.'
      : due > now ? 'You can finish starting over from ' + esc(when) + ', for a week. Nothing is cleared before you do. Didn’t ask for this? Tap Show it above, or sign one paper, and it stops.'
        : 'The day’s wait is over. Sign out, sign in again and tap "Finish starting over" within a week of ' + esc(when) + '. That clears your saved signature and the old check, so you can set them up again.') + '</p>'
      + (due > now ? '' : '<div class="ss-row">' + btn('startOver', '', due ? 'Finish starting over' : 'Start over') + '</div>') + '</div>';
  }
  function html() {
    var body;
    if (S.error) body = '<p class="ss-note">Could not load your saved signature: ' + esc(S.error) + '</p>' + btn('reload', '', 'Try again');
    else if (!S.me) body = '<p class="ss-note">Loading…</p>';
    else {
      body = '<p class="ss-note">Save them once, then sign a paper with one tap. Each stamp asks for your face, fingerprint or PIN, so being signed in as you is not enough. As always, anyone who can open a signed paper sees the signature on it.</p>'
        + (canCheck() ? '' : '<p class="ss-note ss-warn">This browser cannot check that it is you, so nothing can be saved here. Open NBD Pro in your phone’s own browser.</p>')
        + '<div class="ss-boxes">' + boxHtml('signature') + boxHtml('initials') + '</div>'
        + '<p class="ss-note"><b>One tap works on:</b> ' + esc((S.me.papers || []).map(function (p) { return PAPERS[p] || p; }).join(', ')) + ', after the homeowner has signed. Contracts, change orders and every other paper are still signed by drawing the signature each time, with the same check.</p>'
        + '<p class="ss-note">No paper made in NBD Pro has a place for your initials yet. They are kept for the ones that will.</p><div data-ss-lost>' + lost() + '</div>';
    }
    return '<div class="panel-hdr"><div><div class="panel-label">Needs your face, fingerprint or PIN</div><div class="panel-title">Your signature and initials</div></div></div><div class="panel-body">' + body + '</div>';
  }
  function padTools() {
    if (W.NBDSignaturePad) return Promise.resolve();
    W.NBDSigPadOnly = true;   // signature-widget.js: hand over the pad and stop, this page is not a document
    return W.ScriptLoader.load('js/signature-widget.js?v=1');
  }
  // one: only that box changed, so what is drawn in the other one stays.
  async function paint(one) {
    if (!panel || !panel.isConnected) return;
    var old = one && panel.querySelector('.ss-' + one), low = one && panel.querySelector('[data-ss-lost]');
    if (low) low.innerHTML = lost();
    if (old) old.outerHTML = boxHtml(one);
    else if (!low) { panel.innerHTML = html(); pads = {}; }
    delete pads[one];
    var boxes = panel.querySelectorAll('[data-ss-pad]');
    if (!boxes.length) return;
    try { await padTools(); } catch (_) { /* said on Save */ }
    if (!W.NBDSignaturePad) return;
    Array.prototype.forEach.call(boxes, function (c) { var w = c.getAttribute('data-ss-pad'); if (c.isConnected && !pads[w]) pads[w] = new W.NBDSignaturePad(c); });
  }
  function pngOf(what) {
    var pad = pads[what];
    if (!pad || !pad.hasInk()) return '';
    var c = doc.createElement('canvas'), z = SIZE[what], from = pad.canvas;
    c.width = z[0]; c.height = z[1];
    // Only the ink, in the middle: a small one in the corner of a wide box would print as a speck.
    var px = from.getContext('2d').getImageData(0, 0, from.width, from.height).data;
    var x0 = from.width, y0 = from.height, x1 = 0, y1 = 0;
    for (var y = 0; y < from.height; y++) for (var x = 0; x < from.width; x++) if (px[(y * from.width + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    var w = x1 - x0 + 1, h = y1 - y0 + 1, k = Math.min(z[0] * 0.9 / w, z[1] * 0.8 / h, 3);
    c.getContext('2d').drawImage(from, x0, y0, w, h, (z[0] - w * k) / 2, (z[1] - h * k) / 2, w * k, h * k);
    return c.toDataURL('image/png');
  }
  async function refresh() {
    S.error = '';
    try { S.me = await info(true); } catch (e) { S.error = (e && e.message) || 'no answer'; }
    return paint();
  }
  // A drawn box is never redrawn while something runs: only its buttons go quiet, so a refused save keeps the ink.
  function quiet(b) { S.busy = b; if (panel) Array.prototype.forEach.call(panel.querySelectorAll('[data-ss]'), function (n) { n.disabled = b; }); }
  async function act(what, name) {
    if (name === 'reload') return refresh();
    if (name === 'clear' || name === 'undo') { if (pads[what]) pads[what][name](); return null; }
    if (name === 'replace' || name === 'keep') { S.open[what] = name === 'replace'; delete S.shown[what]; return paint(what); }
    if (name === 'hide') { delete S.shown[what]; return paint(what); }
    var ask = W.nbdConfirm || function (m) { return Promise.resolve(W.confirm(m)); };
    quiet(true);
    try {
      if (name === 'show') {
        S.shown[what] = (await call('signerStamp', { action: 'show', proof: await prove({ purpose: 'show', what: what }) })).png;
        if (S.me.startOverAtMs) { S.me = await info(true); }   // the check stopped it
      } else if (name === 'save') {
        var png = pngOf(what);
        if (!png) throw new Error('Draw your ' + what + ' in the box first.');
        S.me = await call('signerStamp', { action: 'save', what: what, png: png, proof: await prove({ purpose: 'save', what: what }, true) });
        S.open[what] = false; S.shown[what] = png; known = Promise.resolve(S.me);
        toast(NAMES[what] + ' saved.', 'success');
      } else if (name === 'startOver') {
        if (await ask(S.me.startOverAtMs ? 'Clear your saved signature and the old check?\n\nPapers you already signed keep their signature.' : 'Start over?\n\nThis starts a day’s wait. You come back to finish it, and nothing is cleared before that. Only do this if your phone is gone and the check did not come back on the new one.')) {
          S.me = await call('signerStamp', { action: 'startOver' });
          S.shown = {}; known = Promise.resolve(S.me);
          toast(S.me.startOverAtMs ? 'Come back in a day to finish starting over.' : 'Cleared. Save your signature again to set the check up.', 'success');
        }
      } else if (name === 'remove') {
        if (await ask('Remove your saved ' + what + '?\n\nPapers you already signed keep their signature.')) {
          S.me = await call('signerStamp', { action: 'remove', what: what });
          delete S.shown[what]; known = Promise.resolve(S.me);
          toast(NAMES[what] + ' removed.', 'success');
        }
      }
    } catch (e) {
      var msg = (e && e.message) || 'That did not go through. Check your signal and try again.';
      toast(msg === NOT_DONE ? (name === 'save' ? 'Not saved. Tap Save again when you are ready.' : 'Tap it again when you are ready.') : msg, 'error');
      quiet(false);
      return null;
    }
    quiet(false);
    return paint(name !== 'startOver' ? what : S.me.keyId ? 'none' : '');
  }
  function mount() {
    if (!on()) return;
    var first = doc.getElementById('settingsName');
    var host = first && first.closest ? first.closest('.panel') : null;
    if (!host || !host.parentNode) return;
    if (panel && panel.isConnected) return;
    if (W.NBDRole && W.NBDRole.isViewer && W.NBDRole.isViewer()) return;
    panel = doc.createElement('div');
    panel.className = 'panel mb-md';
    panel.setAttribute('data-ss-panel', '');
    host.parentNode.insertBefore(panel, host.nextElementSibling);
    panel.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-ss]') : null;
      if (b && !S.busy) act(b.getAttribute('data-ss-what'), b.getAttribute('data-ss'));
    });
    refresh();
  }
  function hook() {
    var prev = W.switchSettingsTab;
    if (typeof prev !== 'function' || prev.__ssWrapped) return;
    var wrapped = function () {
      var out = prev.apply(this, arguments);
      var seen = Object.keys(S.shown);
      S.shown = {};   // looked at once: not left on the screen for the next person
      try { mount(); seen.forEach(function (w) { paint(w); }); } catch (e) { /* never break the tab switch */ }
      return out;
    };
    Object.keys(prev).forEach(function (k) { try { wrapped[k] = prev[k]; } catch (_) { /* read-only */ } });
    wrapped.__ssWrapped = true;
    W.switchSettingsTab = wrapped;
  }
  W.NBDSavedSignature = { actionFor: actionFor, drawProof: drawProof, mount: mount, _pure: { html: html, state: S, prove: prove, shaOf: shaOf } };
  hook();
  try { mount(); } catch (e) { /* the tab hook paints it later */ }
  W.addEventListener('nbd:flags-loaded', function () { hook(); mount(); });
})(typeof window !== 'undefined' ? window : null);
