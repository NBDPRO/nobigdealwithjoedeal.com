/**
 * estimate-next-step.js — "what do I do with this estimate?", one answer for the
 * customer's project page and the estimate page (J-127 item 3, 2026-12-30).
 *
 * An estimate that was only shared looked the same as one waiting for a
 * signature, so the customer could not tell whether to sign, wait or ask.
 *
 * Every word the customer reads about the next step is here. The pages show it
 * and never word it. Rules: no claim, carrier or deductible wording, and no
 * promise about price or timing.
 *
 * nextStep, the rule, is pure; the two link readers below it use Firestore.
 * NOT a Cloud Function.
 */
'use strict';

const ESL = require('./esign-logic');
const TO = require('./two-option-logic');

const COPY = Object.freeze({
  signed:   Object.freeze({ title: 'Signed', text: 'You have signed this. There is nothing more to sign on this page.' }),
  replaced: Object.freeze({ title: 'Nothing to sign here', text: 'This one can’t be signed here, because this work, or earlier work of the same kind, is already signed. If this is for extra work, ask {rep} to send it again.' }),
  sign:     Object.freeze({ title: 'Ready to sign', text: 'Read it through, then sign when you are ready.', button: 'Review and sign' }),
  email:    Object.freeze({ title: 'Ready to sign', text: 'Your signing link is in your email. If you cannot find it, send {rep} a message.' }),
  cosigner: Object.freeze({ title: 'Waiting for the other signer', text: 'Your part is done. We sent the signing link to the other person on this contract.' }),
  expired:  Object.freeze({ title: 'This estimate has expired', text: 'Ask {rep} for an updated one.' }),
  changed:  Object.freeze({ title: 'This estimate was updated', text: 'The copy you were sent can’t be signed. You will get the updated document to sign from {rep}.' }),
  declined: Object.freeze({ title: 'You declined this one', text: 'Changed your mind, or want something different? Send {rep} a message.' }),
  choose:   Object.freeze({ title: 'Two options to pick from', text: 'Open it to see what each one includes and pick the one you want. Picking isn’t signing or paying.' }),
  picked:   Object.freeze({ title: 'You picked an option', text: 'Nothing is signed yet. Go over the details with {rep}, then you get the contract to read and sign.' }),
  review:   Object.freeze({ title: 'For review only', text: 'There is nothing to sign yet. When you are ready, tell {rep} and you will get a copy to sign.' }),
  preview:  Object.freeze({ title: 'Ready to sign', text: 'This is your preview. The customer sees a button here to review and sign.' }),
});

const repFirst = (name) => {
  const f = String(name || '').trim().split(/\s+/)[0];
  return f && f.toLowerCase() !== 'your' ? f : 'your rep';
};

/**
 * Pure.
 *   o = { est, signed, replaced, changed, signUrl, dealUrl, cosigner, preview, repName, nowMs, timeZone }
 * → { kind, title, text, button?, url? }
 */
function nextStep(o) {
  const e = o.est || {};
  const out = (kind, extra) => {
    const c = COPY[kind];
    return Object.assign({ kind, title: c.title, text: c.text.replace(/\{rep\}/g, repFirst(o.repName)) }, extra || {});
  };
  const asked = e.signatureStatus === 'sent' || e.signatureStatus === 'viewed';
  if (o.replaced) return out('replaced');
  if (o.signed && !asked) return out('signed');
  // The link says for itself whether it still works; an expired quote has none.
  const url = o.signUrl || o.dealUrl || null;
  if (url) return o.preview ? out('preview') : out('sign', { button: COPY.sign.button, url });
  let ended = false;
  try { const end = ESL.linkEnd({ nowMs: o.nowMs, est: e, timeZone: o.timeZone }); ended = !!end.ended && !end.tooFar; } catch (_) { ended = false; }
  if (ended || e.signatureStatus === 'expired') return out('expired');
  if (o.changed) return out('changed');
  if (asked) return o.cosigner ? out('cosigner') : out('email');
  if (e.signatureStatus === 'declined') return out('declined');
  // A quote with two options (two-option-logic.js): pick one, or picked and not signed.
  if (TO.isOpen(e)) return out('choose');
  if (TO.isPicked(e)) return out('picked');
  return out('review');
}

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const TOKEN_RE = /^[A-Za-z0-9]{10,64}$/;
const SITE = 'https://nobigdealwithjoedeal.com';
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);

/**
 * The customer's own live signing link for an estimate that is out as an e-sign
 * contract: the one their email carries. Only while it is the FIRST signer's
 * turn: the page belongs to the homeowner, and handing it a co-owner's link
 * would let one person sign for both.
 *   mine(env) → is the envelope this customer's and this company's
 * → { signUrl, cosigner, changed?, envelope: {id, data} | null }. Throws on a failed read.
 * changed = the contract is out of date (signed-work.js envelopeMoved): it can't be signed, so no link.
 */
async function envelopeLink(db, est, mine, nowMs, lead) {
  const none = { signUrl: null, cosigner: false, envelope: null };
  if (!est || est.signatureProvider !== 'nbd-esign' || !ID_RE.test(String(est.signatureEnvelopeId || ''))) return none;
  const snap = await db.doc(`esign_envelopes/${est.signatureEnvelopeId}`).get();
  const e = snap.exists ? (snap.data() || {}) : null;
  if (!e || !mine(e)) return none;
  const envelope = { id: est.signatureEnvelopeId, data: e };
  if (e.status !== 'sent' && e.status !== 'viewed') return { signUrl: null, cosigner: false, envelope };
  if (require('./signed-work').envelopeMoved(e, est, lead)) return { signUrl: null, cosigner: false, changed: true, envelope };
  const first = (Array.isArray(e.signers) && e.signers[0] && e.signers[0].id) || 'signer';
  if ((e.currentSignerId || first) !== first) return { signUrl: null, cosigner: true, envelope };
  const toks = await db.collection('esign_tokens').where('envelopeId', '==', envelope.id).where('status', '==', 'pending').get();
  const live = toks.docs.find((d) => {
    const t = d.data() || {};
    return ms(t.expiresAt) > nowMs && (t.signerId || 'signer') === first && TOKEN_RE.test(d.id);
  });
  return { signUrl: live ? SITE + '/pro/esign.html?t=' + live.id : null, cosigner: false, envelope };
}

/**
 * The customer's live package page for this estimate (the /deal link the rep sent), or null. Throws on a failed read.
 * With `est` and `lead`, a page that is out of date (signed-work.js) answers '' instead: it can't be accepted.
 */
async function dealLink(db, tok, estimateId, nowMs, est, lead) {
  const q = await db.collection('deal_accept_tokens').where('leadId', '==', tok.leadId).where('status', '==', 'pending').get();
  const best = q.docs.map((d) => ({ id: d.id, t: d.data() || {} }))
    .filter((x) => x.t.estimateId === estimateId && !x.t.revokedAt && ms(x.t.expiresAt) > nowMs && TOKEN_RE.test(x.id)
      && (tok.companyId ? x.t.companyId === tok.companyId : x.t.ownerUid === tok.ownerUid))
    .sort((a, b) => ms(b.t.mintedAt) - ms(a.t.mintedAt))[0];
  if (!best) return null;
  const room = await db.doc(`deal_rooms/${best.t.dealId}`).get();
  if (!room.exists || require('./portal-after-signing').dealIsAccepted(room.data())) return null;
  if (est && require('./signed-work').paperCode({ paper: best.t.madeFrom, route: 'deal', leadId: tok.leadId }, est, lead)) return '';
  return SITE + '/deal/' + best.id;
}

module.exports = { COPY, nextStep, envelopeLink, dealLink };
