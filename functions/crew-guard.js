/**
 * functions/crew-guard.js: the one place that says "this is a crew login, no"
 * (plan item 4.3a, 2026-12-29).
 *
 * A crew login (claims { role: 'crew', crewCompanyId }) belongs to a person on a job, not to the company's
 * team. It has no `companyId` claim on purpose, so nothing that asks "same company?" can ever say yes to it,
 * and the "my own uid is my company" fallback is refused here. The only functions that take one are the ones
 * in crew-login.js, and they read the login's own record on every call.
 *
 * Default deny: these refusals sit in the helpers nearly every handler already calls (shared.js, tenant-guard.js,
 * handlers/_shared.js), and in the few handlers that call none of them.
 * tests/crew-login-refusals-2026-12-29.test.js runs EVERY exported callable and HTTP function with a crew token,
 * so a new one that forgets fails there. Zero dependencies; firebase-functions is loaded only to throw.
 */
'use strict';

const CREW_ROLE = 'crew';
const CREW_MESSAGE = 'A crew login only opens its own jobs.';

/** Accepts either claims shape: onCall request.auth.token, or onRequest's decoded token. */
function isCrew(claims) {
  return !!claims && typeof claims === 'object'
    && typeof claims.role === 'string' && claims.role.trim().toLowerCase() === CREW_ROLE;
}

/** onCall: throws permission-denied for a crew login. */
function assertNotCrew(claims) {
  if (!isCrew(claims)) return;
  const { HttpsError } = require('firebase-functions/v2/https');
  throw new HttpsError('permission-denied', CREW_MESSAGE);
}

/** onRequest: { status, body } for a crew login, else null. */
function crewRefusal(decoded) {
  return isCrew(decoded) ? { status: 403, body: { error: CREW_MESSAGE, code: 'crew-login' } } : null;
}

module.exports = { CREW_ROLE, CREW_MESSAGE, isCrew, assertNotCrew, crewRefusal };
