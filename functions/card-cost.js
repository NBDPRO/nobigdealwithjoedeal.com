/**
 * card-cost.js — what it costs to accept a card payment (2026-12-30, J-135).
 *
 * costCapCents is the function draft PR #3546 (live invoice card page) wrote in its
 * card-pay-logic.js, word for word, in a file of its own so the Quick Quote pay page
 * and the invoice card page share one copy: #3546 should require this one when it merges.
 * The rate itself is private: cardFeeConfig/{companyId}, never in this repo.
 */
'use strict';

function _int(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) && Math.floor(n) === n ? n : NaN;
}

/**
 * The fee that equals what it costs to accept a card payment of base + fee, from the company's
 * private setting { costPctBps, costFixedCents } (basis points, cents). Solves
 * fee = (base + fee) * pct + fixed, rounded DOWN so the fee never exceeds the cost.
 * null when the setting is missing or unreadable: the caller then charges no fee.
 */
function costCapCents(baseCents, cfg) {
  const b = _int(baseCents);
  const c = cfg || {};
  const bps = _int(c.costPctBps), fixed = _int(c.costFixedCents);
  if (!(b > 0) || !(bps >= 0) || bps >= 10000 || !(fixed >= 0)) return null;
  if (bps === 0 && fixed === 0) return null;
  return Math.floor((b * bps + fixed * 10000) / (10000 - bps));
}

module.exports = { costCapCents };
