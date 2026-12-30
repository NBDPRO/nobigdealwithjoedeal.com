/**
 * viewer-kind.js — is it the customer looking, or is it us? (Joe, 2026-12-30)
 *
 * "Whenever I preview the portal of a customer, it pops up on my own dashboard
 * that the customer is viewing it, because it's literally not the customer,
 * it's me." Every page a homeowner opens from a link (portal, estimate, deal
 * page, report, secure document, both signing pages) asks ONE question here
 * before it records a view, a view count, a reading time or an alert.
 *
 * It is OUR look, never the customer's, when either is true:
 *   1. The link itself is a preview link (portal_tokens.purpose 'preview',
 *      portal-token-mint.js), the one the CRM's Preview buttons open.
 *   2. The browser is signed in to NBD Pro for the SAME company the link
 *      belongs to. role-gate.js leaves a marker in the browser at sign-in:
 *        cookie  __session=staff.<companyId>.<uid>   (Hosting forwards only a
 *                cookie of that name; it reaches the server-rendered pages)
 *        body    viewer: 'staff.<companyId>.<uid>'   (the pages that call a
 *                function on another host send the same value themselves)
 *      So opening the REAL link on the computer or phone you run the CRM on is
 *      not a customer view either.
 *
 * What it cannot tell apart, on purpose never guessed at: a real link opened
 * where nobody is signed in to NBD Pro (a private window, another browser, a
 * phone without the CRM; the installed iPhone app and Safari keep separate
 * cookies). That still counts as the customer.
 *
 * The marker is a hint, not a credential: it is not secret, it is not checked
 * against a session, and the only thing it can do is stop a view from being
 * counted. It opens no page, skips no link check and changes no signature.
 * Somebody forging it hides their own view and nothing else, which is why the
 * signing pages still write an audit line when it is present.
 *
 * Pure: no firebase, no network. NOT a Cloud Function.
 */
'use strict';

const PREFIX = 'staff.';
const COOKIE_NAME = '__session';
const MARK_RE = /^staff\.([A-Za-z0-9_-]{1,128})(?:\.([A-Za-z0-9_-]{1,128}))?$/;

/** 'staff.<companyId>.<uid>' → [companyId, uid]; anything else → []. */
function parseMark(v) {
  const m = typeof v === 'string' && v.length <= 300 ? MARK_RE.exec(v) : null;
  return m ? [m[1], m[2]].filter(Boolean) : [];
}

/** Every id the browser says it is signed in as, from the cookie(s) and the body. */
function markedIds(req) {
  const out = [];
  const add = (v) => { parseMark(v).forEach((id) => { if (!out.includes(id)) out.push(id); }); };
  const r = req || {};
  let header = '';
  try { header = (typeof r.get === 'function' ? r.get('cookie') : (r.headers || {}).cookie) || ''; } catch (_) { header = ''; }
  // More than one __session can arrive (the report password proof is set on /report), and one value can
  // hold several entries joined by '~' (doc-link-logic.js): look at all of them.
  String(header).slice(0, 8192).split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === COOKIE_NAME) p.slice(i + 1).trim().split('~').slice(0, 10).forEach(add);
  });
  let b = r.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { b = null; } }
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) add(b.viewer);
  return out;
}

/**
 * True when this request is the company's own look at its customer's page.
 * `owners`: the records the page belongs to (the token, then the lead or
 * envelope), read for companyId / ownerUid / userId.
 */
function isStaffView(req, ...owners) {
  const recs = owners.filter((o) => o && typeof o === 'object');
  if (recs.some((o) => o.purpose === 'preview')) return true;
  const ids = markedIds(req);
  if (!ids.length) return false;
  return recs.some((o) => [o.companyId, o.ownerUid, o.userId].some((k) => typeof k === 'string' && k && ids.includes(k)));
}

module.exports = { PREFIX, COOKIE_NAME, parseMark, markedIds, isStaffView };
