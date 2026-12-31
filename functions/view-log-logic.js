'use strict';
/**
 * view-log-logic.js — pure rules for the customer view log (J-129, 2026-12-30):
 * what a customer opened, when, and how long it was on their screen.
 * No firebase, no I/O. Unit-tested in tests/view-log-2026-12-30.test.js.
 * Design and limits: documentation/projects/VIEW-LOG-2026-12-30.md.
 *
 * Rows live in leads/{id}/docViews (the Secure Document Link's own log): same
 * rules, same 180-day expiry, device class only, never an IP or a raw user agent.
 */
const L = require('./doc-link-logic');

const viewLogOn = () => process.env.VIEW_LOG_ENABLED === 'true';

/**
 * surface → the token collection its link lives in, and the plain name shown
 * when the record carries no better one. `ref` = the beacon must also name a
 * document or an estimate, and that is checked against the token's customer.
 */
const SURFACES = Object.freeze({
  portal:   { tokens: 'portal_tokens', label: 'Customer portal' },
  document: { tokens: 'portal_tokens', label: 'Document', ref: true },
  estimate: { tokens: 'portal_tokens', label: 'Estimate', ref: true },
  sign:     { tokens: 'doc_sign_tokens', label: 'Document to sign' },
  esign:    { tokens: 'esign_tokens', label: 'Document to sign' },
  proposal: { tokens: 'deal_accept_tokens', label: 'Proposal' },
  report:   { tokens: 'report_share_tokens', label: 'Photo report' },
  pdf:      { tokens: 'report_share_tokens', label: 'PDF' },
});
const surfaceOf = (v) => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(SURFACES, v) ? v : '');

// A server-counted open (a bare PDF or a stored report page: no script of ours
// runs there) writes one row per link per half hour, so a PDF viewer that asks
// for the file in pieces is one open.
const SERVER_OPEN_BUCKET_MS = 30 * 60000;

/** Row id for a server-counted open: the same link in the same half hour gives the same id. */
function serverOpenId(token, nowMs) {
  return require('crypto').createHash('sha256')
    .update('view|' + token + '|' + Math.floor(nowMs / SERVER_OPEN_BUCKET_MS)).digest('hex').slice(0, 16);
}

// One word can carry up to 15 minutes: the proposal page sends what it could not send before.
const WORD_MAX_SECONDS = 900;
/** Seconds one word adds: never more than the time that really passed (+5 s), nor past 4 hours a view. */
function secondsToAdd(claimed, elapsedMs, already) {
  const s = Math.floor(Number(claimed)), el = Number(elapsedMs);
  if (!Number.isFinite(s) || s <= 0 || !Number.isFinite(el) || el < 0) return 0;
  return Math.max(0, Math.min(s, WORD_MAX_SECONDS, Math.ceil(el / 1000) + 5, L.VIEW_CAP_SECONDS - Math.max(0, Math.floor(Number(already) || 0))));
}

const text = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

/** The row, minus the server timestamps the caller adds. */
function newRow(o) {
  const x = o || {};
  const dev = L.parseDevice(x.ua);
  return {
    surface: x.surface,
    refId: x.refId || null,
    tokenRef: String(x.token || '').slice(0, 10),
    docLabel: text(x.label, 160) || SURFACES[x.surface].label,
    timed: x.timed !== false,
    readSeconds: 0,
    pings: 0,
    device: dev.device, os: dev.os, browser: dev.browser,
    botSuspect: false,
    companyId: x.companyId,
    ownerUid: x.ownerUid,
  };
}

module.exports = { viewLogOn, secondsToAdd, SURFACES, surfaceOf, serverOpenId, newRow, text, SERVER_OPEN_BUCKET_MS };
