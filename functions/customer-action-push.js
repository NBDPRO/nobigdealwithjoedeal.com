/**
 * customer-action-push.js — the phone push for something a CUSTOMER just did
 * (2026-12-22).
 *
 * A customer opening a page already pushed (estimate-view-alert.js), but what
 * they then DID there (a message, a callback request, a photo, a signature, an
 * acceptance, a payment) only wrote a bell row, seen the next time the CRM was
 * open. Each of those paths now also calls pushCustomerAction once, after its
 * own writes, and the push goes out through the same helper the opens use
 * (push-functions.sendCustomNotification).
 *
 * WHO: the rep the lead is assigned to when that user is in the lead's own
 * company (lead-artifact-paths.js uidInLeadTenant), else the lead's owner. A
 * caller's owner who is not in the lead's company gets nothing.
 * WHAT: the customer's name and what they did. Never their words, contact
 * details, a document's title or a link they use; the tap opens the customer.
 * HOW OFTEN: THROTTLED kinds push once per customer per 10 minutes (the bell
 * still has every row); the rest are one-time or capped where they happen.
 * PREFERENCE: users/{uid}.notificationPrefs.customerActivity === false is off.
 *
 * Internal only: nothing here reaches the customer. Never throws, and never
 * holds the caller longer than WAIT_MS: the customer's action is already saved.
 *
 * NOT a Cloud Function and never an index.js export (see estimate-view-alert.js).
 */
'use strict';

const { awaitBriefly } = require('./await-briefly');
const { leadName } = require('./estimate-view-alert');
const { uidInLeadTenant } = require('./lead-artifact-paths');

const WAIT_MS = 3000;
const THROTTLE_MS = 10 * 60 * 1000;
const THROTTLED = ['message', 'question', 'change_request', 'photo', 'warranty', 'referral'];
// A bank payment is dated the day it was started and settles about a week later.
const PAYMENT_NEWS_MS = 10 * 24 * 3600 * 1000;

const usd = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A name for the lock screen; a phone number or email standing in for one is not shown. */
function safeName(name) {
  const n = String(name || '').trim().slice(0, 60);
  return !n || /@|(\d\D{0,3}){7}/.test(n) ? 'A customer' : n;
}

/** Title + body per kind. → null for an unknown kind. */
function actionMessage(kind, who, a) {
  switch (kind) {
    case 'message': return { title: 'New message 💬', body: `${who} sent you a message.` };
    case 'question': return { title: 'New question ❓', body: `${who} asked a question about their quote.` };
    case 'change_request': return { title: 'Change requested ✏️', body: `${who} asked for a change to their quote.` };
    case 'option_picked': return { title: 'They picked an option ☑️', body: `${who} picked an option on their quote. Open it to see which.` };
    case 'photo': return { title: 'New photo 📷', body: `${who} sent you a photo.` };
    case 'callback': return { title: 'Callback requested 📞', body: `${who} asked for a call back. Best time: ${a.when || 'anytime'}.` };
    case 'warranty': return { title: 'Warranty issue reported 🛟', body: `${who} reported a warranty issue.` };
    case 'rating': return a.stars >= 4
      ? { title: `${a.stars}-star rating ⭐`, body: `${who} rated the job.` }
      : { title: `⚠️ ${a.stars}-star rating`, body: `${who} rated the job. A recovery call is on your task list.` };
    case 'referral': return { title: 'New referral 🎁', body: `${who} was referred by one of your customers.` };
    case 'deal_accepted': return { title: 'Deal accepted 🎉', body: `${who} accepted the proposal.` };
    case 'signed': return { title: 'Document signed ✍️', body: `${who} signed a document.` };
    case 'signed_problem': return { title: '⚠️ Signature needs attention', body: `A document ${who === 'A customer' ? 'a customer' : who} signed needs your attention. Open the customer to see what to do.` };
    case 'declined': return { title: 'Signature declined', body: `${who} declined to sign a document.` };
    case 'payment': return { title: 'Payment received 💵', body: `${who} paid ${usd(a.amount)} online.${a.paidInFull ? ' The invoice is paid in full.' : ''}` };
    default: return null;
  }
}

/** Who gets it: { uid } or { reason }. userDoc(uid) → users/{uid} data or null. */
async function recipient(lead, ownerUid, userDoc) {
  if (!lead) return ownerUid ? { uid: ownerUid } : { reason: 'no_owner' };
  const owner = lead.userId || ownerUid;
  if (ownerUid && !uidInLeadTenant(ownerUid, lead, null) && !uidInLeadTenant(ownerUid, lead, await userDoc(ownerUid))) return { reason: 'other_tenant' };
  const rep = lead.assignedTo;
  if (rep && rep !== owner && uidInLeadTenant(rep, lead, await userDoc(rep))) return { uid: rep };
  return owner ? { uid: owner } : { reason: 'no_owner' };
}

async function run(db, args, deps) {
  const a = args || {};
  const d = deps || {};
  const nowMs = d.now ? d.now() : Date.now();
  const leadId = typeof a.leadId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(a.leadId) ? a.leadId : '';
  const userDoc = async (uid) => { const s = await db.collection('users').doc(String(uid)).get(); return s.exists ? (s.data() || {}) : null; };

  let lead = null;
  if (leadId) {
    const s = await db.collection('leads').doc(leadId).get();
    lead = s.exists ? (s.data() || {}) : null;
    if (!lead || lead.deleted === true || lead.isDeleted === true) return { pushed: false, reason: 'no_lead' };
  }
  const to = await recipient(lead, a.ownerUid || '', userDoc);
  if (!to.uid) return { pushed: false, reason: to.reason };
  const msg = actionMessage(a.kind, safeName(leadName(lead) || a.name), a);
  if (!msg) return { pushed: false, reason: 'bad_kind' };

  // Only a path with no bell row of its own (a payment) asks for one here.
  if (a.bell) {
    await db.collection('notifications').add({
      userId: to.uid, type: a.bell, leadId: leadId || null, title: msg.title, message: msg.body,
      priority: 'high', read: false, createdAt: new Date(nowMs),
    });
  }

  const p = d.push || require('./push-functions');
  if (!(await p.isNotificationEnabled(to.uid, 'customerActivity'))) return { pushed: false, uid: to.uid, reason: 'off' };

  const throttled = THROTTLED.includes(a.kind);
  if (throttled) {
    const ref = db.collection('push_markers').doc(`customerAction_${a.kind}_${a.sourceLeadId || leadId}`);
    const mine = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (s.exists && nowMs - (Number((s.data() || {}).atMs) || 0) < THROTTLE_MS) return false;
      tx.set(ref, { atMs: nowMs, userId: to.uid });
      return true;
    });
    if (!mine) return { pushed: false, uid: to.uid, reason: 'throttled' };
  }

  await p.sendCustomNotification(to.uid, msg.title, msg.body, {
    type: 'customerAction',
    kind: a.kind,
    leadId,
    clickUrl: leadId ? `/pro/customer.html?id=${encodeURIComponent(leadId)}` : '/pro/dashboard.html',
    notificationId: `customer-${a.kind}-${leadId || to.uid}` + (throttled ? '' : '-' + nowMs),
  });
  return { pushed: true, uid: to.uid };
}

/**
 * args: { kind, leadId, ownerUid, name?, when?, stars?, amount?, paidInFull?,
 *         sourceLeadId?, bell? }
 * → { pushed, uid?, reason? }. Never throws.
 */
async function pushCustomerAction(db, args, deps) {
  let out = { pushed: false, reason: 'timeout' };
  await awaitBriefly([run(db, args, deps).then((r) => { out = r; }, (e) => {
    out = { pushed: false, reason: 'error' };
    console.warn('[customerActionPush] failed', { kind: args && args.kind, leadId: args && args.leadId, err: e && e.message });
  })], WAIT_MS);
  return out;
}

/**
 * The invoice trigger's half (money-paper.js): one bell + push for the online
 * payments this write added. A check or cash the rep typed in has no
 * PaymentIntent and is not news to them; neither is an old payment a backlog
 * sync books. Call it only after writePaymentTimeline wrote a line: that is
 * what proves the invoice and the lead are one company's, and that this
 * payment was not told before. Changes nothing on the invoice.
 */
async function pushOnlinePayment(db, invoiceId, before, after, deps) {
  const nowMs = deps && deps.now ? deps.now() : Date.now();
  const atMs = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : new Date(v).getTime());
  const fresh = require('./payment-timeline').newPayments(invoiceId, before, after)
    .filter((p) => p.paymentIntentId && nowMs - atMs(p.at) < PAYMENT_NEWS_MS);
  if (!fresh.length) return { pushed: false, reason: 'no_online_payment' };
  return pushCustomerAction(db, {
    kind: 'payment', bell: 'payment_received', leadId: String(after.leadId || ''),
    amount: fresh.reduce((c, p) => c + Math.round(Number(p.amount) * 100), 0) / 100,
    paidInFull: after.status === 'paid',
  }, deps);
}

module.exports = { WAIT_MS, THROTTLE_MS, THROTTLED, safeName, actionMessage, pushCustomerAction, pushOnlinePayment };
