/**
 * deal-terms-hold.js: may this deal page be signed yet? (Lincoln, 2026-12-31)
 *
 * Accepting on a deal page is signing the contract. On a job over $25,000 whose
 * state is not clear, the papers print no payment terms (deposit-rule.js
 * 'address-hold'), so a package over that price cannot be accepted until the
 * address is right. The packages can still be viewed.
 *
 * holdOver(o) → the price in cents above which nothing can be signed, or null.
 *   o = { est, lead, room, depositConfig, waiting }
 *   taxWaiting: the page was made before its sales tax could be worked out, so no
 *   price on it is the whole price: nothing on it is signed, whatever the total.
 *   waiting: the page was made while its terms were held, so it prints none. A
 *   corrected address needs a new page before anyone signs.
 * The estimate, the deal and the customer record can each carry an address: one
 * with no state, or two that don't agree, holds it. A job that may be a Kentucky
 * insurance job is never held here: nothing is due at signing on it.
 * holdOverFor() reads the customer record and the company's deposit settings first.
 */
'use strict';
const DR = require('./deposit-rule');
const KyLaw = require('./ky-insurance-law');

const SAYS = 'We are confirming your property address. Your payment terms will be added once we do.';
// The short label a held package prints (deposit-rule.js _addressPlan valueText).
const PAGE_MARK = 'Added once we confirm the property address';

function holdOver(o) {
  if (o.taxWaiting === true || [o.est, (o.room || {}).depositBasis].some((x) => x && DR.taxHeld(x, o.lead, o.depositConfig))) return 1;   // a cent: every package
  const cfg = DR.config(o.depositConfig);
  if (!cfg.OH_CAP_ENABLED) return null;
  const room = o.room || {};
  const own = o.lead || {};
  // The deal's own claim fields over the customer's, as the page reads them (close-board.js).
  const lead = Object.assign({}, own, {
    claimNumber: room.claimNumber || own.claimNumber || '',
    insCarrier: room.insuranceCarrier || own.insCarrier || own.insuranceCarrier || '',
  });
  const est = o.est || Object.assign({ mode: room.insuranceClaim ? 'insurance' : 'cash' }, room.depositBasis || {});
  const written = [room.address || room.customerAddress || room.propertyAddress, est.addr || est.address || est.propertyAddress, own.address || own.propertyAddress]
    .map((a) => String(a || '').trim()).filter(Boolean);
  const plans = (written.length ? written : ['']).map((address) => DR.fromEstimate(est, {
    totalCents: cfg.OH_CAP_MIN_CENTS + 1, lead, address, config: o.depositConfig,
  }));
  if (plans.some((p) => p.kyHold)) return null;
  const states = new Set(written.map((a) => KyLaw.stateFromAddress(a) || KyLaw.stateFromZip(KyLaw.zipOf(a))).filter(Boolean));
  const held = o.waiting === true || plans.some((p) => p.addressHold) || (states.has('OH') && states.size > 1);
  // A Quick Quote whose options put it over is held whole: its papers print no terms.
  return !held ? null : DR.topCents(est) > cfg.OH_CAP_MIN_CENTS ? 1 : cfg.OH_CAP_MIN_CENTS;
}

/** The same for one link: `reader.get` is a transaction's get or a plain one, `est` the deal's estimate or null. */
async function holdOverFor(db, reader, tok, room, est) {
  let lead = null;
  if (typeof tok.leadId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(tok.leadId)) {
    const ls = await reader.get(db.doc('leads/' + tok.leadId));
    lead = ls && ls.exists ? (ls.data() || {}) : null;
  }
  const whose = est || { companyId: tok.companyId, userId: tok.ownerUid };
  const depositConfig = await require('./deal-accepted-tier').tenantDepositConfig(db, reader, lead, whose);
  return holdOver({ est, lead, room, depositConfig, waiting: tok.termsWaiting === true, taxWaiting: tok.taxWaiting === true });
}

module.exports = { holdOver, holdOverFor, SAYS, PAGE_MARK };
