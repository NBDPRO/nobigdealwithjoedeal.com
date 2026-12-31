/**
 * two-option-pick.js: a pick on a quote with two options (J-135 Part B, 2026-12-30, flag
 * quickQuoteTwoOptions, off). documentation/projects/TWO-OPTION-QUOTES-2026-12-30.md
 *
 * One pick, one transaction (applyPick), whoever makes it: the customer on their own page
 * (submitPick, a sendPortalMessage body with kind 'pick_option') or the company after a phone
 * call (staffPick, from quick-quote.js). In that one write the quote becomes the picked option at
 * its whole price, the job value becomes that price, and the pick goes on the timeline. So there
 * is no moment when a pick is on file and the price is not.
 *
 * And while nothing is picked, no contract goes out (two-option-gate.js).
 *
 * A pick is not a signature and not a payment. Nothing here signs, charges, emails or texts.
 *
 * NOT a Cloud Function and never an index.js export.
 */
'use strict';

const { FieldValue } = require('firebase-admin/firestore');
const TO = require('./two-option-logic');
const { lapsed } = require('./two-option-gate');
const QQ = require('./quick-quote-logic');
const PAS = require('./portal-after-signing');
const SWK = require('./signed-work');
const JOBS = require('./jobs-logic');
const CW = require('./cancel-window');
const { readEstimateLink, refuse } = require('./quote-question');
const { flagForUid } = require('./doc-evidence');

const TOKEN_RE = /^[A-Za-z0-9]{10,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : 0);
const dataOf = (s) => (s && s.exists ? (s.data() || {}) : null);
const SIGNED = 'This quote is already signed. Please call with your question.', SIGNED_STAFF = 'This quote is already signed, so the pick can\u2019t change. Use a change order.';
// What a contract, proposal or work authorization form saved for next time that came off a price (doc-preflight.js docOverrides).
const PAPER_TYPES = ['contract', 'proposal', 'work_authorization', 'payment_agreement', 'invoice'], PAPER_FIELDS = ['totalPrice', 'lineItems', 'scopeItems', 'depositAmount'];
const law = () => require('./ky-insurance-law');

/** buildModel input for this customer's quote, from the server's own records. */
function inputFor(est, lead, tenantKey, profile, feeCap) {
  const depositConfig = require('./tenant-ops-logic').depositConfigFor(tenantKey, profile);
  const company = QQ.companyFor(tenantKey, profile);
  return Object.assign(QQ.inputFromRecord(est), {
    two: est.quickQuote.twoOptions, who: TO.whoFor(tenantKey, company), company, brand: QQ.brandFor(tenantKey, profile),
    customer: QQ.customerFromLead(lead), lead: lead || {}, depositConfig, cardFee: !depositConfig, feeCap: feeCap === true, kyInsurance: false,
  });
}

/**
 * What the customer's page draws, or null when this estimate has no two options.
 *   not picked: { open: true, why: '' | 'off' | 'call' | 'expired', version, options, who, ... }
 *   picked:     { open: false, picked: { name, cents, items, atMs }, who }
 * `why` = the page shows the options and says to call, with nothing to tap.
 */
function pageView(est, o) {
  const two = TO.read(est);
  if (!two) return null;
  const { lead, tenantKey, profile, feeCap, on, preview, nowMs, jobs } = o;
  const m = TO.buildModel(inputFor(est, lead, tenantKey, profile, feeCap));
  const base = { who: m.who, firstName: String(m.customer.name || '').split(' ')[0] || '', contractLine: TO.FINAL_CONTRACT };
  if (two.picked) {
    const p = two.options[TO.IDS.indexOf(two.picked.id)];
    return Object.assign(base, { open: false, picked: { name: two.picked.name || p.name, cents: (est.quickQuote && est.quickQuote.baseTotalCents) || two.picked.cents, items: p.items, atMs: Number(two.picked.atMs) || null } });
  }
  return Object.assign(base, {
    open: true, why: !on ? 'off' : TO.insuranceJob(lead, law(), jobs, JOBS.isOpen) ? 'call' : lapsed(est, profile, nowMs) ? 'expired' : '',
    preview: preview === true, version: TO.version(m), pickMeans: TO.pickMeans(m.who), recommendLabel: m.recommendLabel, intro: m.intro, cardFeeNote: m.cardFeeNote,
    options: m.options.map((x) => ({ id: x.id, name: x.name, cents: x.cents, items: x.items, recommended: x.recommended, terms: x.terms })),
  });
}

/**
 * The pick, inside the caller's transaction. Every read comes before the first write.
 *   o = { estimateId, est, leadId, lead, optionId, by: 'customer'|'staff', uid, profile, nowMs,
 *         seenVersion (customer: the page they were looking at) | seenCents (staff: the price they pressed) }
 * -> { repeat, option, jobValueSet, before, held } or throws refuse([status, code, words]).
 */
async function applyPick(db, tx, o) {
  const { est, lead, leadId, estimateId, nowMs } = o;
  const staff = o.by === 'staff';
  const two = TO.read(est), option = two && two.options[TO.IDS.indexOf(o.optionId)];
  if (!two || !option || !(option.cents > 0)) throw refuse([409, 'no_option', 'That option is not on this quote any more. Reload the page.']);
  if (two.picked && two.picked.id === o.optionId) return { repeat: true, option };
  if (est.jobLock || lead.jobLock) throw refuse([409, 'job_locked', staff ? 'This job is finished and locked, so its quote can\u2019t change.' : 'This quote is closed. Please call with your question.']);
  if (PAS.estimateIsSigned(est)) throw refuse([409, 'signed', staff ? SIGNED_STAFF : SIGNED]);
  if (!staff && two.picked) throw refuse([409, 'already_picked', 'You already picked ' + two.picked.name + '. To change it, call before you sign.']);
  const jobs = (await tx.get(db.collection(`leads/${leadId}/jobs`))).docs.map((d) => Object.assign({ id: d.id }, d.data()));
  if (TO.insuranceJob(lead, law(), jobs, JOBS.isOpen)) throw refuse([409, 'insurance_job', staff ? TO.INSURANCE : 'Please call to pick your option.']);
  if (!staff && lapsed(est, o.profile, nowMs)) throw refuse([410, 'expired_quote', 'These prices have run out. Ask for an updated quote.']);
  const tenantKey = lead.companyId || lead.userId;
  const input = inputFor(est, lead, tenantKey, o.profile);
  if (!staff && o.seenVersion !== TO.version(TO.buildModel(input))) throw refuse([409, 'changed', 'This quote changed since you opened it. Here is the current one.']);
  if (staff && o.seenCents !== option.cents) throw refuse([409, 'changed', 'This quote changed since you opened it. Close it and open it again.']);

  // Everything signed, or out to be signed, on this customer.
  const all = await SWK.load(db, (x) => tx.get(x), leadId, lead, est.userId);
  // A link that went out with no locked price bills the job's main quote.
  const waiting = all.links.filter((t) => t.status === 'pending' && !(ms(t.expiresAt) && ms(t.expiresAt) < nowMs) && (t.priceSnapshot || CW.isContractDocType(t.docType)))
    .map((t) => (t.priceSnapshot ? t.priceSnapshot.estimateId : lead.primaryEstimateId));
  const signedRows = SWK.signedOn(all);
  // Signed on another record, whose stamp on this quote is late or failed.
  if (signedRows.some((s) => s.estimateId === estimateId)) throw refuse([409, 'signed', staff ? SIGNED_STAFF : SIGNED]);
  const outForSignature = (e) => !!e && (e.signatureStatus === 'sent' || e.signatureStatus === 'viewed' || waiting.includes(e.id));
  if (outForSignature(Object.assign({}, est, { id: estimateId }))) {
    throw refuse([409, 'out_for_signature', staff ? 'A contract for this quote is out to be signed. Cancel that link first, then change the pick.' : 'A contract for this quote is already waiting for you. Please call to change it.']);
  }
  if (est.quickQuote.paid) throw refuse([409, 'paid', staff ? 'The customer already paid on this quote, so the pick can\u2019t be switched here.' : 'This quote already has a payment on it. Please call to change it.']);

  // A bill already made from this quote is at the price it had then.
  const bills = (await tx.get(db.collection('invoices').where('leadId', '==', leadId))).docs.map((d) => d.data() || {});
  if (bills.some((i) => i.estimateId === estimateId && i.deleted !== true && !/^(void|voided|cancell?ed)$/i.test(String(i.status || '')))) {
    throw refuse([409, 'invoiced', staff ? 'An invoice was already made from this quote. Void it first, then record the pick.' : 'This quote already has a bill on it. Please call to change it.']);
  }

  // The job value follows this quote, unless the job already runs on other work that is signed or out to be signed.
  const signed = signedRows.filter((s) => !(all.jobStartMs && s.atMs && s.atMs < all.jobStartMs));
  const current = lead.primaryEstimateId && lead.primaryEstimateId !== estimateId ? all.estimates.find((e) => e.id === lead.primaryEstimateId) : null;
  const held = signed.length ? 'signed' : outForSignature(current) ? 'out_for_signature' : '';
  const before = Number(lead.jobValue) || 0, dollars = option.cents / 100, price = QQ.fmtCents(option.cents);

  const done = TO.pickedRecord(est, o.optionId, input, { atMs: nowMs, by: staff ? 'staff' : 'customer', uid: staff ? o.uid : null });
  const now = FieldValue.serverTimestamp();
  tx.update(db.doc(`estimates/${estimateId}`), Object.assign(QQ.updatePatch(done.record, null), { 'quickQuote.paymentLink': null, 'quickQuote.twoOptions': done.record.quickQuote.twoOptions, updatedAt: now }));
  const leadUpd = { updatedAt: now };
  if (!held) Object.assign(leadUpd, { jobValue: dollars, primaryEstimateId: estimateId, lastEstimateAt: now });
  // The next contract form opens with this price and this work, not the ones typed on an earlier paper.
  if (!held) PAPER_TYPES.forEach((t) => { const saved = lead.docOverrides && lead.docOverrides[t]; if (saved) PAPER_FIELDS.forEach((k) => { if (k in saved) leadUpd[`docOverrides.${t}.${k}`] = FieldValue.delete(); }); });
  if (!staff) Object.assign(leadUpd, { lastInboundAt: now, lastInboundVia: 'portal' });
  tx.update(db.doc(`leads/${leadId}`), leadUpd);

  const ownerUid = lead.userId || est.userId, companyId = lead.companyId || est.companyId || ownerUid;
  const was = before > 0 ? QQ.fmtCents(Math.round(before * 100)) : 'not set';
  const value = held ? 'Job value left at ' + was + (held === 'signed' ? ', because other work on this job is signed.' : ', because another contract on this job is out to be signed.')
    : 'Job value: ' + was + ' \u2192 ' + price + '.';
  const label = staff ? (two.picked ? 'Pick changed to ' : 'Pick recorded: ') + option.name : 'Customer picked ' + option.name;
  const rowId = `pick-${estimateId}-${nowMs}`;
  const row = {
    estimateId, optionId: o.optionId, optionName: option.name, priceCents: option.cents, by: staff ? 'staff' : 'customer', byUid: staff ? o.uid : null,
    notPicked: two.options.filter((x) => x.id !== o.optionId).map((x) => x.name + ' (' + QQ.fmtCents(x.cents) + ')').join(', '),
    previousJobValue: before, jobValue: held ? before : dollars,
  };
  tx.set(db.doc(`leads/${leadId}/activity/${rowId}`), Object.assign({ userId: ownerUid, companyId, type: 'quote_option_picked', label, message: price + '. Picked, not signed. ' + value, createdAt: now }, row));
  if (!staff) {
    tx.set(db.doc(`notifications/${rowId}`), {
      userId: ownerUid, type: 'quote_option_picked', leadId, estimateId, title: label,
      message: price + '. Not signed yet. ' + (held ? value + ' Before a contract for this one, make it the main quote.' : 'Call to go over the details, then send the contract.'), priority: 'high', read: false, createdAt: now,
    });
  }
  return { repeat: false, option, jobValueSet: !held, before, held, oldLink: est.quickQuote.paymentLink || null };
}

/** Is the switch on for the people this customer belongs to? Throws when it can't be read. */
async function switchOn(db, uids) {
  for (const uid of new Set(uids.filter(Boolean))) if (!(await flagForUid(db, uid, { strict: true, flag: TO.FLAG }))) return false;
  return true;
}
async function profileOf(db, tenantKey) {
  if (!tenantKey) return null;
  return dataOf(await db.doc(`companyProfile/${tenantKey}`).get());
}

/**
 * The customer's own pick. body: { kind: 'pick_option', token, estimateId, optionId, version }.
 * deps: { isSharedEstimate, isStaff(tok, lead), logger, now? } -> { status, body }
 */
async function submitPick(db, body, deps) {
  const b = body || {}, bad = { status: 400, body: { error: 'This link is not valid.', code: 'bad_request' } };
  if (typeof b.token !== 'string' || !TOKEN_RE.test(b.token) || typeof b.estimateId !== 'string' || !ID_RE.test(b.estimateId)) return bad;
  if (TO.IDS.indexOf(b.optionId) === -1 || typeof b.version !== 'string' || b.version.length > 60) return bad;
  const nowMs = deps.now ? deps.now() : Date.now();
  try {
    const pre = dataOf(await db.doc(`portal_tokens/${b.token}`).get());
    const preLead = pre && ID_RE.test(String(pre.leadId || '')) ? dataOf(await db.doc(`leads/${pre.leadId}`).get()) : null;
    const tenantKey = (preLead && (preLead.companyId || preLead.userId)) || (pre && pre.ownerUid) || null;
    const on = !!pre && await switchOn(db, [preLead && preLead.userId, pre.ownerUid]);
    const profile = on ? await profileOf(db, tenantKey) : null;
    const out = await db.runTransaction(async (tx) => {
      // The estimate page's own checks: live link, this customer, this company, still shared, not a preview.
      const L = await readEstimateLink(db, tx, b.token, b.estimateId, async () => false, deps.isSharedEstimate);
      if (deps.isStaff(L.tok, L.lead)) throw refuse([403, 'staff', 'You are signed in to the CRM here. Record their pick on the quote instead, so it shows who did it.']);
      if (!on) throw refuse([409, 'off', 'Please call to pick your option.']);
      const r = await applyPick(db, tx, { estimateId: b.estimateId, est: L.estimate, leadId: L.leadId, lead: L.lead, optionId: b.optionId, by: 'customer', profile, nowMs, seenVersion: b.version });
      return Object.assign({ leadId: L.leadId, ownerUid: L.tok.ownerUid }, r);
    });
    if (!out.repeat) {
      try { await require('./customer-action-push').pushCustomerAction(db, { kind: 'option_picked', leadId: out.leadId, ownerUid: out.ownerUid }); } catch (_) { /* the bell row stands */ }
    }
    return { status: 200, body: Object.assign({ ok: true, picked: { name: out.option.name, cents: out.option.cents, items: out.option.items } }, out.repeat ? { repeat: true } : {}) };
  } catch (err) {
    if (err && err.answer) return err.answer;
    deps.logger.error('[twoOptionPick] failed', { msg: err && err.message });
    return { status: 500, body: { error: 'Your pick was not saved. Try again, or call.', code: 'internal' } };
  }
}

/** A pick told to the company by phone, or changed before signing. The caller has checked who is asking. */
async function staffPick(db, { estimateId, leadId, optionId, cents, uid, profile, nowMs }) {
  return db.runTransaction(async (tx) => {
    const est = dataOf(await tx.get(db.doc(`estimates/${estimateId}`))), lead = dataOf(await tx.get(db.doc(`leads/${leadId}`)));
    if (!est || est.deleted === true || est.leadId !== leadId || !lead || lead.deleted === true) throw refuse([404, 'not_found', 'Quote not found.']);
    return applyPick(db, tx, { estimateId, est, leadId, lead, optionId, by: 'staff', uid, profile, nowMs, seenCents: cents });
  });
}

module.exports = { applyPick, submitPick, staffPick, pageView, switchOn, inputFor };
