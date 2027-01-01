'use strict';
/**
 * view-log.js — writes the customer view log (J-129, 2026-12-30). Not a Cloud
 * Function and never an index.js export: doc-link-ping.js hands it the beacons
 * that name a page (`p`), report-sharing.js and dealRoomReadPing call it.
 *
 *   beacon   { p: surface, t: token, v: viewId, k: 'open'|'ping', s: seconds, r?: record id }
 *            from docs/pro/js/view-beacon.js. `open` arrives after 3 seconds
 *            with the page on screen, which is what counts as a view; `ping`
 *            adds seconds on screen since the last one.
 *   serverOpen   a bare PDF or stored report page. Opened, time not known.
 *   proposalTime the proposal page's own read ping, one row per visit.
 *
 * Dark: nothing is read or written unless VIEW_LOG_ENABLED=true. It logs and
 * nothing else: no alert, no bell, no push, no lead field, and nothing reaches
 * a customer. The alerts that exist today (estimate-view-alert.js) are unchanged.
 *
 * Whose look it is: viewer-kind.js answers (J-127), here as everywhere else.
 * NBD's own customers only for now: another company's homeowners are covered by
 * that company's privacy terms, which is its own decision (leadFor below).
 */
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const L = require('./doc-link-logic');
const V = require('./view-log-logic');
const PA = require('./portal-authz');
const PO = require('./path-owner');
const DOCS = require('./portal-doc-policy');
const VK = require('./viewer-kind');
const { isNbdTenant } = require('./alert-recipients');

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const expireAt = (nowMs) => Timestamp.fromMillis(nowMs + L.VIEW_TTL_DAYS * L.DAY_MS);

/** A link that no longer opens. The use cap is ignored: the open that spent the last use is a real one. */
function deadLink(tok, nowMs) {
  const exp = L.ms(tok.expiresAt);
  return !!tok.revokedAt || (!!exp && exp < nowMs) || (tok.status === 'revoked') || (tok.status === 'inactive');
}

const read = async (db, path) => { const s = await db.doc(path).get(); return s.exists ? (s.data() || {}) : null; };

/** The name shown for what was opened, or null when the named record is not this customer's. */
async function labelFor(db, surface, tok, refId) {
  if (surface === 'document') {
    if (!ID_RE.test(refId)) return null;
    const d = await read(db, 'leads/' + tok.leadId + '/documents/' + refId);
    return d && DOCS.isDocVisibleToHomeowner(d) ? (DOCS.docTitle(d) || V.SURFACES.document.label) : null;
  }
  if (surface === 'estimate') {
    if (!ID_RE.test(refId)) return null;
    const e = await read(db, 'estimates/' + refId);
    return e && e.leadId === tok.leadId && e.deleted !== true ? V.SURFACES.estimate.label : null;
  }
  if (surface === 'sign') return tok.docTypeName || '';
  if (surface === 'esign') {
    return tok.envelope ? (tok.envelope.title || '') : null;
  }
  if (surface === 'report') return (tok.gallery && tok.gallery.title) || tok.docLabel || '';
  return '';
}

/**
 * The token, with what its page would know: an e-sign link names its company on the envelope, and its customer too: a
 * customer merge moves the envelope and leaves the link row naming the record merged away.
 */
async function tokenOf(db, surface, token) {
  const tok = await read(db, V.SURFACES[surface].tokens + '/' + token);
  if (!tok || surface !== 'esign') return tok;
  const envelope = ID_RE.test(String(tok.envelopeId || '')) ? await read(db, 'esign_envelopes/' + tok.envelopeId) : null;
  const moved = envelope && ID_RE.test(String(envelope.leadId || '')) ? { leadId: envelope.leadId, mergedFromLeadId: envelope.mergedFromLeadId || null } : {};
  return Object.assign({}, tok, moved, { envelope, companyId: tok.companyId || (envelope && envelope.companyId) || null });
}

/** The lead the token names, when it is live, still belongs to the token's company, and that company has the log. */
async function leadFor(db, tok) {
  if (!tok || !ID_RE.test(String(tok.leadId || ''))) return null;
  const lead = await read(db, 'leads/' + tok.leadId);
  if (PA.leadIsGone(lead) || !PA.tokenMatchesLead(tok, lead)) return null;
  if (!isNbdTenant(String(lead.companyId || lead.userId || ''))) return null;
  // A token with no company of its own (every signing link) must at least name the lead's owner, or be one a customer
  // merge moved here from another rep's: the server's merge trail says so (path-owner.js).
  if (!tok.companyId && tok.ownerUid && lead.userId && tok.ownerUid !== lead.userId
    && !(await PO.mergedInto(db, tok.mergedFromLeadId, tok.leadId, PO.tenantOf(lead)))) return null;
  return lead;
}

async function addRow(db, o) {
  const ref = db.doc('leads/' + o.tok.leadId + '/docViews/' + o.viewId);
  const row = Object.assign(V.newRow({
    surface: o.surface, refId: o.refId, token: o.token, label: o.label, ua: o.ua, timed: o.timed,
    companyId: o.lead.companyId || o.lead.userId || null, ownerUid: o.lead.userId || o.tok.ownerUid || null,
  }), {
    // Opened when its first seconds began, not when word of them came.
    fetchedAt: FieldValue.serverTimestamp(), openedAt: Timestamp.fromMillis(o.nowMs - (o.seconds || 0) * 1000), lastPingAt: FieldValue.serverTimestamp(),
    expireAt: expireAt(o.nowMs),
  });
  if (o.seconds) row.readSeconds = o.seconds;
  try { await ref.create(row); return true; } catch (_) { return false; } // already there: the same view
}

/** @returns {Promise<{ok:boolean, reason?:string}>} */
async function applyBeacon(db, b) {
  const surface = V.surfaceOf(b.surface);
  if (!V.viewLogOn()) return { ok: false, reason: 'off' };
  if (!surface || surface === 'pdf' || surface === 'proposal') return { ok: false, reason: 'surface' };
  const tok = await tokenOf(db, surface, b.token);
  if (!tok || !ID_RE.test(String(tok.leadId || ''))) return { ok: false, reason: 'no_token' };
  if (VK.isStaffView(b.req, tok)) return { ok: false, reason: 'own_look' };

  if (b.kind === 'open') {
    if (!(Number(b.seconds) >= L.OPEN_VISIBLE_SECONDS)) return { ok: false, reason: 'too_early' };
    if (deadLink(tok, b.nowMs)) return { ok: false, reason: 'dead_link' };
    const lead = await leadFor(db, tok);
    if (!lead) return { ok: false, reason: 'no_lead' };
    if (VK.isStaffView(b.req, tok, lead)) return { ok: false, reason: 'own_look' };
    const refId = V.SURFACES[surface].ref ? String(b.refId || '') : '';
    const label = await labelFor(db, surface, tok, refId);
    if (label === null) return { ok: false, reason: 'not_theirs' };
    // The first three seconds were on screen too.
    const made = await addRow(db, { surface, tok, lead, refId, label, token: b.token, viewId: b.viewId, ua: b.ua, nowMs: b.nowMs, seconds: L.OPEN_VISIBLE_SECONDS });
    return made ? { ok: true } : { ok: false, reason: 'already_open' };
  }

  // A ping only adds to a row this same link opened. The link may have been
  // signed or run out since the page was opened: the time still counts.
  return addSeconds(db, { tok, token: b.token, viewId: b.viewId, seconds: b.seconds, nowMs: b.nowMs });
}

async function addSeconds(db, o) {
  const ref = db.doc('leads/' + o.tok.leadId + '/docViews/' + o.viewId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const row = snap.exists ? (snap.data() || {}) : null;
    if (!row || !row.surface || row.tokenRef !== o.token.slice(0, 10)) return { ok: false, reason: 'no_view' };
    const lastMs = Math.max(L.ms(row.lastPingAt), L.ms(row.openedAt));
    const add = V.secondsToAdd(o.seconds, o.nowMs - lastMs, row.readSeconds);
    if (!add) return { ok: false, reason: 'nothing_to_add' };
    tx.update(ref, { readSeconds: FieldValue.increment(add), pings: FieldValue.increment(1), lastPingAt: FieldValue.serverTimestamp() });
    return { ok: true, add };
  });
}

/** A page we serve with no script of ours on it: opened, and that is all we know. Never throws. */
async function serverOpen(db, { surface, token, tok, label, req, nowMs }) {
  try {
    const ua = req.get('user-agent');
    if (!V.viewLogOn() || !tok || !tok.leadId || L.isBot(ua)) return false;
    const lead = await leadFor(db, tok);
    if (!lead || VK.isStaffView(req, tok, lead)) return false;
    const now = nowMs || Date.now();
    return await addRow(db, { surface, tok, lead, token, label, ua, nowMs: now, viewId: V.serverOpenId(token, now), timed: false });
  } catch (_) { return false; }
}

/**
 * The proposal page counts its own seconds and sends them as it goes
 * (docs/pro/deal-room.js), so its first word already carries time: that one
 * makes the row, the rest add to it. Never throws.
 */
async function proposalTime(db, { token, tok, viewId, seconds, req, nowMs }) {
  try {
    const ua = req.get('user-agent');
    if (!V.viewLogOn() || !tok || !tok.leadId || !/^[a-z0-9]{16}$/.test(String(viewId || '')) || L.isBot(ua)) return false;
    const now = nowMs || Date.now();
    const lead = await leadFor(db, tok);
    if (!lead || VK.isStaffView(req, tok, lead)) return false;
    if (await addRow(db, { surface: 'proposal', tok, lead, token, label: '', ua, nowMs: now, viewId, seconds: Math.min(900, seconds) })) return true;
    return (await addSeconds(db, { tok, token, viewId, seconds, nowMs: now })).ok;
  } catch (_) { return false; }
}

module.exports = { applyBeacon, serverOpen, proposalTime };
