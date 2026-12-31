/**
 * yard-sign-codes.js: a code per yard sign (flag yardSignCodes, off; 2026-12-29).
 *
 * Adds to the Yard Signs view (yard-signs.js calls in; nothing here draws a
 * screen of its own): a "Code on this sign" pick when a sign is placed, a
 * printable QR sheet, and the scans counted for each sign.
 *
 * The QR opens /y/<code>, which firebase.json sends to the public roof check
 * page as ?utm_source=yard-sign&utm_campaign=<code>. The lead that follows
 * carries the code (attributeLead in yard-signs-logic.js), and
 * functions/yard-sign-scan.js counts the scan. The code is random: it holds
 * nothing about the job, and the printed sheet shows only the QR and the code.
 *
 * A sign is used many times, so the code stays with the sign: placing it again
 * offers the codes of signs already picked up. Signs printed before this carry
 * one shared code; those are saved with no code and are credited as before
 * (nearest sign that was out).
 *
 * The page the codes open belongs to the platform company, so only that
 * company gets codes (_isNbdPlatformTenant); another company's leads would
 * land in the wrong place.
 */
(function (root) {
  'use strict';

  var FLAG = 'yardSignCodes';
  var SITE = 'https://nobigdealwithjoedeal.com';
  var ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1. 32 letters, so a byte maps evenly.

  /** 'YS' + 10 random characters (50 bits). bytes: 10 random bytes. */
  function codeFrom(bytes) {
    var out = 'YS';
    for (var i = 0; i < 10; i++) out += ALPHABET[bytes[i] & 31];
    return out;
  }
  function urlFor(code) { return SITE + '/y/' + code; }

  /**
   * Codes that can go out again: every code whose placements are all over
   * (picked up or missing), newest first. exceptId = the sign being edited.
   */
  function reusable(signs, exceptId, L) {
    var by = Object.create(null);
    (signs || []).forEach(function (s) {
      if (!s || s.deleted || !s.code || s.id === exceptId) return;
      var c = by[s.code] || (by[s.code] = { code: s.code, open: false, at: 0, address: '' });
      if (s.status !== 'picked_up' && s.status !== 'missing') c.open = true;
      if (L.ms(s.placedAt) >= c.at) { c.at = L.ms(s.placedAt); c.address = s.address || ''; }
    });
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (c) { return !c.open; })
      .sort(function (a, b) { return b.at - a.at; });
  }

  /** The printable sheet: the QR and its code, nothing about the job. */
  function sheetHtml(code, qrSvg) {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Yard sign code ' + code + '</title><style>' +
      '@page { size: letter; margin: 0.5in; } body { margin: 0; background: #fff; color: #14181F; font-family: "Segoe UI", Helvetica, Arial, sans-serif; text-align: center; }' +
      '.qr { width: 6.5in; max-width: 100%; margin: 0.4in auto 0; } .qr svg { display: block; width: 100%; height: auto; }' +
      '.code { font-size: 16px; letter-spacing: .12em; margin-top: 6px; }' +
      '</style></head><body><div class="qr">' + qrSvg + '</div><div class="code">' + code + '</div></body></html>';
  }

  var pure = { FLAG: FLAG, ALPHABET: ALPHABET, codeFrom: codeFrom, urlFor: urlFor, reusable: reusable, sheetHtml: sheetHtml };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }
  if (!root || root.NBDSignCodes) return;

  var scans = null; // sign id -> count; null = not loaded, or not this person's to read

  function on() {
    return !!(root.NBDFlags && root.NBDFlags.enabled(FLAG)) &&
      typeof root._isNbdPlatformTenant === 'function' && root._isNbdPlatformTenant() === true;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  /** Scan counts. Owner only (firestore.rules owner_numbers); anyone else sees leads without scans. */
  async function load() {
    var co = (root._userClaims || {}).companyId || (root._user && root._user.uid);
    if (!on() || !co) return;
    try {
      var s = await root.getDoc(root.doc(root.db, 'companies', co, 'owner_numbers', 'yard_sign_scans'));
      scans = (s.exists() && s.data().bySign) || {};
    } catch (e) { scans = null; }
  }

  function fieldHtml(signs, sign) {
    var own = sign && sign.code;
    var opts = own ? '<option value="' + esc(own) + '" selected>' + esc(own) + '</option>' : '';
    opts += '<option value="new"' + (sign ? '' : ' selected') + '>New code (print it after you save)</option>';
    if (!own) opts += '<option value=""' + (sign ? ' selected' : '') + '>The shared code (signs printed before)</option>';
    opts += reusable(signs, sign && sign.id, root.NBDYardSignLogic).map(function (c) {
      return '<option value="' + esc(c.code) + '">' + esc(c.code + (c.address ? ', last at ' + c.address.split(',')[0] : '')) + '</option>';
    }).join('');
    return '<label class="ysx-dblock-fs12px-m12px04px" for="ysCode">Code on this sign</label><select id="ysCode" class="ysx-wd100">' + opts + '</select>';
  }
  /** The picked code for the save ('' = the shared one). */
  function picked() {
    var v = (document.getElementById('ysCode') || {}).value || '';
    return v === 'new' ? codeFrom(root.crypto.getRandomValues(new Uint8Array(10))) : v;
  }

  function rowHtml(s) {
    if (!s.code) return '<div class="ysx-fs11px-cm">Shared code</div>';
    var n = scans ? Number(scans[s.id]) || 0 : null;
    return '<div class="ysx-fs11px-cm">Code ' + esc(s.code) + (n === null ? '' : ' · ' + n + ' scan' + (n === 1 ? '' : 's')) + '</div>';
  }
  function buttonHtml(s) {
    return s.code ? '<button type="button" class="btn btn-ghost btn-sm ysx-fs11px" data-ys-action="qr" data-ys-id="' + esc(s.id) + '">QR code</button>' : '';
  }

  function print(s) {
    if (!s || !s.code || !root.NBDQr || !root.NBDDocViewer) return;
    var svg = root.NBDQr.svg(urlFor(s.code), { ecl: 'H', border: 4, label: 'QR code for yard sign ' + s.code });
    root.NBDDocViewer.open({ html: sheetHtml(s.code, svg), title: 'Yard sign code', filename: 'Yard-Sign-' + s.code + '.pdf' });
  }

  root.NBDSignCodes = { on: on, load: load, fieldHtml: fieldHtml, picked: picked, rowHtml: rowHtml, buttonHtml: buttonHtml, print: print };
  // Loaded by dark-features.js once the flag is read, which can be after the view first drew.
  var view = document.getElementById('view-signs');
  if (view && view.classList.contains('active') && root.YardSigns) root.YardSigns.init();
})(typeof window !== 'undefined' ? window : null);
