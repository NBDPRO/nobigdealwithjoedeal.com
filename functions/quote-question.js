/**
 * quote-question.js — "Ask a question" / "Request a change" on a quote page
 * (2026-12-22).
 *
 * The shared quote page (/deal/<token>) and the estimate page
 * (estimate-view.html, which a Quick Quote uses too) let a customer write to
 * the company without a login. What they write is one more row in the SAME
 * thread the portal's "Message Your Rep" card and the CRM's Messages tab use
 * (leads/{id}/portal_messages), marked with what it is and which quote it is
 * about. sendPortalMessage (portal.js) hands a body that carries `kind` here.
 *
 * It only ever ADDS a message: nothing on the estimate or the deal (price,
 * status, expiry, the accept link) is written, so it cannot change a quote or
 * stand in the way of accepting it.
 *
 * The link is checked the way Accept / the estimate page check it: expired,
 * revoked, replaced, already accepted or signed, the customer's own company,
 * and a rep's Preview is refused. Everything is written in ONE transaction
 * under an id made from the link and the page's own request id, so the same
 * request sent again (a double tap, a lost answer) is answered yes and
 * recorded once.
 *
 * NOT a Cloud Function and never an index.js export.
 */
'use strict';

const { FieldValue } = require('firebase-admin/firestore');
const { portalLinkRefusal, portalTenant, recordInPortalTenant } = require('./portal-authz');
const { leadBelongsTo } = require('./cancel-window');
const { estimateName } = require('./customer-estimate-rows');
const PAS = require('./portal-after-signing');

const TOKEN_RE = /^[A-Za-z0-9]{10,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const REQUEST_RE = /^[A-Za-z0-9-]{16,64}$/;
const MAX_CHARS = 2000;
const PER_DAY = 30;   // the portal message's own daily limit, per link
const KINDS = { question: 'Question', change_request: 'Change request' };

const EXPIRED = [410, 'expired', 'This link has expired. Ask for a fresh one, or call with your question.'];
const NO_LINK = [404, 'unknown_link', 'This link is not valid.'];
const GONE = [410, 'gone', 'This quote is no longer available. Ask for an update.'];
const ACCEPTED = [409, 'already_accepted', 'This quote is already accepted. Please call with your question.'];
const NOT_YOURS = [403, 'not_available', 'This quote is not available on this link.'];

function refuse([status, code, error]) {
  const e = new Error(code);
  e.answer = { status, body: { error, code } };
  return e;
}
const millis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : NaN);
const dataOf = (s) => (s && s.exists ? (s.data() || {}) : null);

/** Accept's checks on a deal link. → { tokRef, tok, lead, leadId, estimate, dealId } */
async function readDealLink(db, tx, token, sent) {
  const tokRef = db.doc(`deal_accept_tokens/${token}`);
  const tok = dataOf(await tx.get(tokRef));
  if (!tok || !tok.dealId) throw refuse(NO_LINK);
  if (await sent(tok.leadId)) return { repeat: true, tok, leadId: tok.leadId };
  if (tok.revokedAt || millis(tok.expiresAt) < Date.now()) throw refuse(EXPIRED);
  if (tok.status !== 'pending') throw refuse(ACCEPTED);
  const room = dataOf(await tx.get(db.doc(`deal_rooms/${tok.dealId}`)));
  if (!room || room.userId !== tok.ownerUid) throw refuse(GONE);
  if (PAS.DONE_DEAL_STATUSES.includes(room.status)) throw refuse(ACCEPTED);
  if (!ID_RE.test(String(tok.leadId || ''))) throw refuse(GONE);
  const lead = dataOf(await tx.get(db.doc(`leads/${tok.leadId}`)));
  if (!lead || lead.deleted === true || !leadBelongsTo(lead, { ownerUid: tok.ownerUid, companyId: tok.companyId })) throw refuse(NOT_YOURS);
  const estimateId = [tok.estimateId, room.estimateId].find((v) => typeof v === 'string' && ID_RE.test(v)) || null;
  let estimate = estimateId ? dataOf(await tx.get(db.doc(`estimates/${estimateId}`))) : null;
  if (estimate && (estimate.userId !== tok.ownerUid || (estimate.leadId && estimate.leadId !== tok.leadId))) estimate = null;
  if (estimate && PAS.dealLinkRefusal({ estimate })) throw refuse(ACCEPTED);   // signed another way
  return { tokRef, tok, lead, leadId: tok.leadId, estimate, estimateId: estimate ? estimateId : null, dealId: tok.dealId };
}

/** The estimate page's checks (getEstimateForView) on a portal link. */
async function readEstimateLink(db, tx, token, estimateId, sent, isShared) {
  const tokRef = db.doc(`portal_tokens/${token}`);
  const tok = dataOf(await tx.get(tokRef));
  if (tok && tok.purpose === 'preview') throw refuse([403, 'preview', 'This is a preview. Nothing was sent.']);
  if (tok && await sent(tok.leadId)) return { repeat: true, tok, leadId: tok.leadId };
  const lead = tok && ID_RE.test(String(tok.leadId || '')) ? dataOf(await tx.get(db.doc(`leads/${tok.leadId}`))) : null;
  const bad = portalLinkRefusal(tok, lead, Date.now());
  if (bad) throw refuse([bad.status, bad.code, bad.error]);
  const estimate = dataOf(await tx.get(db.doc(`estimates/${estimateId}`)));
  if (!estimate || estimate.deleted === true) throw refuse(GONE);
  if (estimate.leadId !== tok.leadId || !recordInPortalTenant(estimate, ['userId'], portalTenant(tok, lead)) || !isShared(estimate)) throw refuse(NOT_YOURS);
  return { tokRef, tok, lead, leadId: tok.leadId, estimate, estimateId, dealId: null };
}

/** The company's own name as the estimate page shows it; '' when it set none. */
async function companyName(db, tok) {
  if (require('./thursday-video-gate').isNbdTenant(tok.companyId || tok.ownerUid)) return 'No Big Deal Home Solutions';
  try {
    const p = dataOf(await db.doc(`companyProfile/${tok.companyId || tok.ownerUid}`).get()) || {};
    return String((p.brand || {}).legalName || '').trim().slice(0, 120);
  } catch (_) { return ''; }
}

/** Does this customer hold a project page link that opens right now? */
async function hasProjectPage(db, tok) {
  try {
    const qs = await db.collection('portal_tokens').where('leadId', '==', tok.leadId).limit(PAS.TOKEN_READ_LIMIT).get();
    return !!PAS.portalUrlFor(qs.docs.map((d) => Object.assign({ id: d.id }, d.data(), { expiresAtMs: millis((d.data() || {}).expiresAt) }))
      .filter((t) => !t.revokedAt), tok.leadId, tok.ownerUid, Date.now());
  } catch (_) { return false; }
}

/**
 * body: { kind, text, requestId, dealToken } or { kind, text, requestId, token, estimateId }
 * deps: { isSharedEstimate, logger }
 * → { status, body } for the caller to answer with. 200 body:
 *   { ok, repeat?, company, projectPage }
 */
async function submitQuoteQuestion(db, body, deps) {
  const b = body || {};
  const bad = (error) => ({ status: 400, body: { error } });
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  const deal = b.dealToken != null;
  const token = deal ? b.dealToken : b.token;
  if (!Object.prototype.hasOwnProperty.call(KINDS, b.kind)) return bad('Choose a question or a change first.');
  if (!text) return bad('Write your message first.');
  if (text.length > MAX_CHARS) return bad('Please keep it under 2,000 characters.');
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return bad('This link is not valid.');
  if (!deal && (typeof b.estimateId !== 'string' || !ID_RE.test(b.estimateId))) return bad('This link is not valid.');
  if (typeof b.requestId !== 'string' || !REQUEST_RE.test(b.requestId)) return bad('Could not send. Reload the page and try again.');

  const rowId = 'quote-' + require('crypto').createHash('sha256').update(token + '|' + b.requestId).digest('hex').slice(0, 32);
  const day = new Date().toISOString().slice(0, 10);
  let link; let projectPage = !deal;   // the estimate page's link IS the project page's link
  try {
    if (deal) {
      const pre = dataOf(await db.doc(`deal_accept_tokens/${token}`).get());
      projectPage = !!(pre && pre.leadId && await hasProjectPage(db, pre));
    }
    link = await db.runTransaction(async (tx) => {
      const sent = async (leadId) => ID_RE.test(String(leadId || '')) && (await tx.get(db.doc(`leads/${leadId}/portal_messages/${rowId}`))).exists;
      const L = deal ? await readDealLink(db, tx, token, sent) : await readEstimateLink(db, tx, token, b.estimateId, sent, deps.isSharedEstimate);
      if (L.repeat) return L;
      if ((Number((L.tok.messagesByDay || {})[day]) || 0) >= PER_DAY) {
        throw refuse([429, 'daily_limit', 'Daily message limit reached (30). Try again tomorrow or call your rep directly.']);
      }
      const ownerUid = L.lead.userId || L.tok.ownerUid;   // the one who can answer in the CRM's thread
      const companyId = L.lead.companyId || L.tok.companyId || ownerUid;
      const name = L.estimate ? String(estimateName(L.estimate)).replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      const label = KINDS[b.kind] + ' about ' + (name && name !== 'Estimate' ? 'quote: ' + name : 'their quote');
      const now = FieldValue.serverTimestamp();
      const about = { kind: b.kind, estimateId: L.estimateId, dealId: L.dealId, quoteName: name, label };
      tx.set(db.doc(`leads/${L.leadId}/portal_messages/${rowId}`), Object.assign({
        leadId: L.leadId, ownerUid, companyId, source: 'homeowner', text, createdAt: now, readBySender: true, readByRecipient: false,
        projectPage,   // false = they hold no open project page link, so a reply in the thread would not reach them
      }, about));
      tx.set(db.doc(`leads/${L.leadId}/activity/${rowId}`), Object.assign({
        userId: ownerUid, companyId, type: 'quote_question', messageId: rowId, message: text.slice(0, 500), createdAt: now,
      }, about));
      tx.set(db.doc(`notifications/${rowId}`), {
        userId: ownerUid, type: 'portal_message', leadId: L.leadId, messageId: rowId, title: label, message: text.slice(0, 100),
        priority: 'high', read: false, createdAt: now,
      });
      tx.update(db.doc(`leads/${L.leadId}`), {
        updatedAt: now, lastHomeownerMessageAt: now, unreadHomeownerMessages: FieldValue.increment(1),
        lastInboundAt: now, lastInboundVia: 'portal',
      });
      tx.update(L.tokRef, { [`messagesByDay.${day}`]: FieldValue.increment(1), lastMessageAt: now });
      return L;
    });
  } catch (err) {
    if (err && err.answer) return err.answer;
    deps.logger.error('[quoteQuestion] failed', { kind: b.kind, deal, msg: err && err.message });
    return { status: 500, body: { error: 'Could not send. Try again.' } };
  }
  if (!link.repeat) {
    try { await require('./customer-action-push').pushCustomerAction(db, { kind: b.kind, leadId: link.leadId, ownerUid: link.lead.userId || link.tok.ownerUid }); } catch (_) { /* the bell row stands */ }
  }
  return { status: 200, body: Object.assign({ ok: true, company: await companyName(db, link.tok), projectPage }, link.repeat ? { repeat: true } : {}) };
}

// readEstimateLink and refuse: a pick on a two-option quote checks its link the same way (two-option-pick.js).
module.exports = { submitQuoteQuestion, KINDS, MAX_CHARS, readEstimateLink, refuse };
