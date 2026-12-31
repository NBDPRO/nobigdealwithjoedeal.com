/**
 * yard-sign-code-logic.js: the shape of a yard sign's own code (2026-12-29).
 *
 * A sign's printed QR opens /y/<code>, which firebase.json sends to the public
 * roof check page as ?utm_source=yard-sign&utm_campaign=<code>. The code is
 * random letters and digits (docs/pro/js/yard-sign-codes.js makes it) and says
 * nothing about the job. Pure and dependency-free. The same expression is in
 * docs/pro/js/yard-signs-logic.js and docs/assets/js/inspect-form.js
 * (tests/yard-sign-codes-2026-12-29.test.js pins all three).
 */
'use strict';

const SIGN_CODE_RE = /^YS[A-HJ-NP-Z2-9]{10}$/;

/** The code in a raw value, or ''. */
function signCode(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase();
  return SIGN_CODE_RE.test(s) ? s : '';
}

/** The code a public form submission came in on, or '' (every other lead). */
function signCodeOfSubmission(data) {
  const d = data || {};
  return String(d.utm_source || '') === 'yard-sign' ? signCode(d.utm_campaign) : '';
}

module.exports = { SIGN_CODE_RE, signCode, signCodeOfSubmission };
