/**
 * scripts/_thumbtack-backfill-price.js
 *
 * The price pick for scripts/backfill-thumbtack-lead-email.js (J-021).
 * Joe, 2026-12-14: "Every backfilled lead must pull its price (my quote or
 * bid amount). Flag any lead where no price is found instead of leaving it
 * blank."
 *
 * Joe's price for a lead, in this order:
 *   1. the lead's own job value;
 *   2. its primary estimate, else its newest priced estimate (a Quick Quote
 *      is an estimate doc too, priced in quickQuote.totalCents);
 *   3. none, reported as NO PRICE FOUND.
 * What Thumbtack CHARGED for the lead (normalizeLead().leadPrice) is not
 * Joe's price. It is shown beside it as the lead cost and never used.
 *
 * Pure functions, no Firestore, so the test can load it.
 */
'use strict';

function numFrom(v) {
  if (typeof v === 'number') return v;
  const m = String(v == null ? '' : v).match(/-?\d[\d,]*\.?\d*/);
  return m ? parseFloat(m[0].replace(/,/g, '')) : NaN;
}
function dollarsToCents(v) {
  const n = numFrom(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}
function estimateCents(e) {
  if (!e) return 0;
  const qq = e.quickQuote && Number(e.quickQuote.totalCents);
  if (Number.isFinite(qq) && qq > 0) return Math.round(qq);
  return dollarsToCents(e.grandTotal != null ? e.grandTotal : e.total);
}

/**
 * @param {object} lead       CRM lead doc data
 * @param {Array}  estimates  [{id, grandTotal|total|quickQuote.totalCents, createdAtMs}]
 * @returns {{cents:number, source:'lead job value'|'estimate'|'none', estimateId?:string}}
 */
function pickPrice(lead, estimates) {
  lead = lead || {};
  const own = dollarsToCents(lead.jobValue);
  if (own) return { cents: own, source: 'lead job value' };
  const list = (Array.isArray(estimates) ? estimates : []).filter((e) => estimateCents(e) > 0);
  const primary = lead.primaryEstimateId && list.find((e) => e.id === lead.primaryEstimateId);
  const pick = primary || list.slice().sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))[0];
  if (pick) return { cents: estimateCents(pick), source: 'estimate', estimateId: pick.id };
  return { cents: 0, source: 'none' };
}

function money(cents) {
  return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function priceLabel(p) {
  return p && p.cents > 0 ? money(p.cents) + ' (' + p.source + (p.estimateId ? ' ' + p.estimateId : '') + ')' : 'NO PRICE FOUND';
}

/** One dry-run line per CRM lead ID. No name, phone or email, ever. */
function reportLine(leadId, price, extra) {
  extra = extra || {};
  const parts = [String(leadId), 'price ' + priceLabel(price)];
  if (extra.email) parts.push('email ' + extra.email);
  if (extra.leadCost) parts.push('Thumbtack lead cost ' + extra.leadCost);
  return parts.join(' | ');
}

module.exports = { pickPrice, priceLabel, reportLine, estimateCents, dollarsToCents };
