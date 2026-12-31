'use strict';
/**
 * quote-floor.js — the company's own price limits, checked again on the server
 * when a quote goes out (plan item ADD-02, 2026-12-29).
 *
 * The estimate screen already checks them (docs/pro/js/margin-floor.js and
 * estimate-builder-v2.js). That is a browser check: a page left open for a
 * week, an old saved quote or another screen can send without it. The three
 * server doors that know which estimate they send now ask here as well:
 * Send for Signature, the deal link (first send and Fresh link) and a contract
 * link. A plain PDF link does not name its estimate, so it is not checked.
 *
 * The rule is the one the screen follows, and only the company's Settings
 * (companyProfile.pricing) hold a number:
 *   marginFloor.floorPct      under it, a rep or a manager cannot send
 *   smallRoofMinimum, minHouseSq   the same, for a roof priced by the square
 *                                  (minHouseSq not on a whole-squares estimate, minSqRule 2)
 * The owner and a company admin are never stopped here: the screen asks them,
 * and it is their call. An insurance scope is exempt. A quote with a line that
 * has no cost has no margin to judge, so it is not stopped on margin.
 *
 * A guard against mistakes, not against a dishonest rep: the costs on an
 * estimate are written by the browser that saved it.
 *
 * jobOf() and floorCheck() follow margin-floor.js jobFromEstimate() and
 * check(); tests/quote-floor-at-send-2026-12-29.test.js runs both on the same
 * estimates.
 */

const isObj = (v) => !!v && typeof v === 'object';
const toCents = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? Math.round(n * 100) : null; };
const posNum = (v, max) => { const n = (v == null || v === '') ? NaN : Number(v); return Number.isFinite(n) && n > 0 && n <= max ? n : null; };

// The two rows the screen leaves out of the fees (estimate-v2-ui.js _isUpgradeRow, care-plan-discount.js isDiscountLine).
const isUpgrade = (r) => r.upgrade === true || /^UPG /.test(String(r.code || '').trim().toUpperCase());
const isMemberDiscount = (r) => r.source === 'care_plan_discount' || String(r.code || '') === 'DSC CAREPLAN';

/** The company's limits, each null when it set none. */
function limitsOf(profile) {
  const p = (isObj(profile) && isObj(profile.pricing)) ? profile.pricing : {};
  const f = posNum(isObj(p.marginFloor) ? p.marginFloor.floorPct : null, 1000);
  const s = isObj(p.smallRoofMinimum) ? p.smallRoofMinimum : {};
  const underSq = posNum(s.underSq, 1000), amount = posNum(s.amount, Infinity);
  return {
    floorPct: f !== null && f < 95 ? Math.round(f * 10) / 10 : null,
    smallRoof: underSq !== null && amount !== null ? { underSq, amountCents: Math.round(amount * 100) } : null,
    minHouseSq: posNum(p.minHouseSq, 1000),
  };
}

/** Fees passed through at face on a saved estimate, in cents (estimate-v2-ui.js _passThroughDollarsOfRows). */
function passThroughCents(est) {
  const known = {};
  (Array.isArray(est.lineCosts) ? est.lineCosts : []).forEach((c) => { if (c && c.code && Number(c.cost) > 0) known[c.code] = Number(c.cost); });
  return (Array.isArray(est.rows) ? est.rows : [])
    .filter((r) => r && r.code && (/^SVC /.test(r.code) || r.source === 'passthru') && !isUpgrade(r) && !isMemberDiscount(r))
    .reduce((s, r) => s + Math.round((known[r.code] || Number(r.total) || Number(r.unitPrice) || 0) * 100), 0);
}

/** One saved estimate (or one of its other packages) as price and cost in cents. */
function jobOf(est) {
  const e = isObj(est) ? est : {};
  const total = toCents(e.grandTotal != null ? e.grandTotal : e.total);
  const tax = e.tax != null ? toCents(e.tax) : (e.taxAmount != null ? toCents(e.taxAmount) : 0);
  const internal = isObj(e.internal) ? e.internal : null;
  let cost = null;
  if (internal && internal.hardCost != null) cost = toCents(internal.hardCost);
  else if (e.materialCost != null || e.laborCost != null) cost = toCents((Number(e.materialCost) || 0) + (Number(e.laborCost) || 0));
  else if (e.costBasis != null) cost = toCents(e.costBasis);
  const fees = passThroughCents(e);
  if (cost !== null && fees > 0) cost += fees;
  const uncosted = Number(e.costUnsetCount) > 0 || (internal !== null && internal.marginPct == null);
  return {
    preTaxCents: total === null || tax === null ? null : total - tax,
    costCents: cost !== null && cost > 0 && !uncosted ? cost : null,
  };
}

/** null when there is nothing to judge or the job clears the floor; else what it is at and what it needs. */
function floorCheck(job, floorPct) {
  if (floorPct === null || !(job.preTaxCents > 0) || job.costCents === null) return null;
  const tenths = Math.round(floorPct * 10);
  if (job.preTaxCents * (1000 - tenths) >= job.costCents * 1000) return null;
  return {
    marginPct: ((job.preTaxCents - job.costCents) / job.preTaxCents) * 100,
    neededCents: Math.ceil((job.costCents * 1000) / (1000 - tenths)),
  };
}

/** The small-roof and smallest-house rules, on a roof priced by the square. null = nothing to say. */
function houseCheck(est, limits) {
  if (est.priceMode !== 'per-sq' || (est.minSqRule !== 1 && est.minSqRule !== 2) || est.smallBuilding === true) return null;   // 1 or 2: saved since the rule
  const sq = Number(isObj(est.roofMin) ? est.roofMin.sq : est.sq);   // roofMin: the squares billed when the minimum already applied
  if (!(sq > 0)) return null;
  if (est.minSqRule === 1 && limits.minHouseSq && sq < limits.minHouseSq - 0.005) return { kind: 'squares', sq, minSq: limits.minHouseSq };
  if (limits.smallRoof && sq < limits.smallRoof.underSq) {
    const off = isObj(est.memberDiscount) ? Math.max(0, Number(est.memberDiscount.preTaxCents) || 0) : 0;   // a member's discount comes off after the minimum
    const pre = jobOf(est).preTaxCents;
    if (pre !== null && pre + off < limits.smallRoof.amountCents) return { kind: 'amount', neededCents: limits.smallRoof.amountCents };
  }
  return null;
}

/**
 * Everything on this estimate that is under the company's limits.
 * tiers: the packages the link offers; the estimate's stored builds of the
 * others are judged too. → [{ tier, marginPct, neededCents } | { kind, ... }]
 */
function findingsOf(est, profile, tiers) {
  if (!isObj(est) || est.mode === 'insurance' || est.jobMode === 'insurance') return [];
  const limits = limitsOf(profile);
  const out = [];
  const house = houseCheck(est, limits);
  if (house) out.push(house);
  const chosen = String(est.selectedTier || est.tier || '').toLowerCase();
  const main = floorCheck(jobOf(est), limits.floorPct);
  if (main) out.push(Object.assign({ kind: 'margin', tier: chosen }, main));
  const builds = isObj(est.tierRows) ? (isObj(est.tierRows.tiers) ? est.tierRows.tiers : est.tierRows) : {};
  (Array.isArray(tiers) ? tiers : []).forEach((t) => {
    if (t === chosen || !isObj(builds[t])) return;
    const f = floorCheck(jobOf(Object.assign({ lineCosts: est.lineCosts }, builds[t])), limits.floorPct);
    if (f) out.push(Object.assign({ kind: 'margin', tier: t }, f));
  });
  return out;
}

/** May this person send under the company's limits? The owner, a company admin, a platform admin. (margin-floor.js callerRole) */
function mayGoUnder(token, uid) {
  const c = token || {};
  const r = String(c.role || '').toLowerCase();
  if (c.admin === true || r === 'admin' || r === 'owner' || r === 'company_admin') return true;
  if (r) return false;
  return c.owner === true || !c.companyId || c.companyId === uid;
}

/** An owner's or admin's private confirm on the estimate still covers this margin. Never the sender's own. */
function confirmed(est, findings, uid) {
  const c = isObj(est.floorConfirm) ? est.floorConfirm : null;
  if (!c || !c.by || c.by === uid || typeof c.marginPct !== 'number') return false;
  if (!['owner', 'company_admin', 'admin'].includes(String(c.role))) return false;
  return findings.every((f) => f.kind === 'margin' && f.marginPct >= c.marginPct - 0.05);
}

const dollars = (cents) => '$' + Math.ceil(cents / 100).toLocaleString('en-US');

/** What the rep reads. Percentages and the price that clears it; no cost. */
function refusalText(findings) {
  const says = findings.map((f) => {
    if (f.kind === 'squares') return 'this roof is billed at ' + Math.round(f.sq * 100) / 100 + ' squares and your company bills a house at ' + f.minSq + ' or more';
    if (f.kind === 'amount') return 'this roof is under your company\'s minimum of ' + dollars(f.neededCents) + ' before tax';
    return (f.tier ? 'the ' + f.tier + ' package' : 'this job') + ' is at ' + f.marginPct.toFixed(1) + '% margin, under your company floor. A price of ' + dollars(f.neededCents) + ' before tax reaches it';
  });
  return 'Not sent: ' + says.join('; ') + '. Raise the price, or ask an owner or admin to send it.';
}

/**
 * The check a send runs. Returns null to go ahead, or the sentence to refuse
 * with. The profile is read only for someone who can be stopped. A read that
 * fails lets the send go: this is a price guard, and the screen has its own.
 *   o = { est, sender: { uid, token }, companyId, profile?, tiers? }
 */
async function refusalAtSend(db, o) {
  const { est, sender, companyId, tiers } = o || {};
  if (!isObj(est) || !sender || !sender.uid || mayGoUnder(sender.token, sender.uid)) return null;
  let profile = o.profile;
  if (!profile) {
    if (!companyId) return null;
    try { const s = await db.doc(`companyProfile/${companyId}`).get(); profile = s.exists ? s.data() : null; } catch (_) { return null; }
  }
  const findings = findingsOf(est, profile, tiers);
  return !findings.length || confirmed(est, findings, sender.uid) ? null : refusalText(findings);
}

module.exports = { limitsOf, jobOf, floorCheck, houseCheck, findingsOf, mayGoUnder, confirmed, refusalText, refusalAtSend };
