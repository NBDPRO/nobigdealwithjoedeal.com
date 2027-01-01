/**
 * functions/deal-choices.js — what a homeowner may add on a deal page: optional
 * add-ons (each at a price the rep set) and a shingle color (2026-12-25).
 *
 * The rep picks what to offer on the Close Board (docs/pro/js/deal-choices.js),
 * which saves deal_rooms/{id}.choices:
 *   { addOns: [{ id, code?, name, detail?, installer?, notCovered?, warranty?,
 *                group?, qty, unit, unitCents, cents }],
 *     colors: { <tier>: [names] }, colorLine: { <tier>: 'GAF Timberline HDZ' } }
 * createDealAcceptToken cleans that and freezes it on the accept link
 * (choicesV1) with every possible total worked out HERE. getDealRoom puts the
 * table on the page; deal-room.js only looks totals up. submitDealAcceptance
 * takes ids and the total the page showed, works the total out again from the
 * estimate, and refuses any difference. Nothing is ever ticked for them.
 *
 * Add-ons go on a cash estimate, line by line or per square. Not on an insurance
 * job (no add-on belongs inside a claim), and not on a package held at the job
 * minimum (the minimum covers the whole small job, so the add-on's price shown
 * would be wrong). Colors go on any deal.
 *
 * A PER-SQUARE package (2026-12-29) is one price per package (est.prices) over
 * internal cost rows no customer sees. An add-on goes on top of whichever
 * package is taken: its row is marked pickedOnline, the paper prints the
 * package at its own price, the add-on and the add-ons' tax
 * (customer-estimate-rows.js packageAddOns), every price in est.prices goes up
 * by the same amount, and the builder puts it back on reopen (estimate-v2-ui.js
 * _applyPackageAddOns). The company's minimum squares (roofMin) and small-roof
 * minimum set the package's price alone, so they swallow nothing. A classic
 * per-square estimate (prices with no priceMode) is still refused: the classic
 * builder would drop the add-on on its next save.
 *
 * An accepted add-on becomes an "upgrade" row on the estimate, the same shape
 * and the same tax rounding as docs/pro/js/upgrade-pricing.js, so the builder,
 * the contract and the invoice already know how to read it. All math in cents.
 *
 * Pure: no Firestore, no clock, no logging.
 */
'use strict';

const DR = require('./deposit-rule');
const TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
const MAX_ADD_ONS = 4;             // 16 combinations per package
const MAX_COLORS = 30;
const MAX_ADD_ON_CENTS = 5000000;  // past this it is a typo, or its own estimate
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UNITS = ['EA', 'LF', 'SF', 'SQ'];

const text = (v, max) => String(v == null ? '' : v)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const wholeCents = (v) => (Number.isSafeInteger(v) && v > 0 && v <= MAX_ADD_ON_CENTS ? v : null);
const toCents = (v) => Math.round(Number(v) * 100);

/** One saved add-on, cleaned, or null when it has no name or no usable price. */
function cleanAddOn(raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const id = typeof a.id === 'string' && ID_RE.test(a.id) ? a.id : null;
  const name = text(a.name, 80);
  const cents = wholeCents(a.cents);
  if (!id || !name || cents == null) return null;
  let qty = Number(a.qty);
  let unit = UNITS.indexOf(a.unit) !== -1 ? a.unit : 'EA';
  let unitCents = wholeCents(a.unitCents);
  // The line price is what the homeowner sees. A quantity that does not
  // multiply out to it is dropped, never the price.
  if (!(qty > 0) || unitCents == null || Math.round(qty * unitCents) !== cents) { qty = 1; unit = 'EA'; unitCents = cents; }
  return {
    id, name, cents, qty, unit, unitCents,
    code: text(a.code, 40).toUpperCase() || null,
    detail: text(a.detail, 240) || null,
    installer: text(a.installer, 160) || null,
    notCovered: text(a.notCovered, 240) || null,
    warranty: text(a.warranty, 240) || null,
    group: typeof a.group === 'string' && ID_RE.test(a.group) ? a.group : null,
  };
}

/** deal.choices → { addOns, colors, colorLine } with everything unusable dropped. */
function cleanChoices(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const seen = {};
  const addOns = (Array.isArray(c.addOns) ? c.addOns : []).map(cleanAddOn)
    .filter((a) => a && !Object.prototype.hasOwnProperty.call(seen, a.id) && (seen[a.id] = true)).slice(0, MAX_ADD_ONS);
  const colors = {};
  const colorLine = {};
  TIERS.forEach((t) => {
    const src = c.colors && Array.isArray(c.colors[t]) ? c.colors[t] : [];
    const list = [];
    src.forEach((n) => {
      const s = text(n, 60);
      if (s && list.length < MAX_COLORS && !list.some((x) => x.toLowerCase() === s.toLowerCase())) list.push(s);
    });
    if (!list.length) return;
    colors[t] = list;
    const line = text(c.colorLine && c.colorLine[t], 80);
    if (line) colorLine[t] = line;
  });
  return { addOns, colors, colorLine };
}

/** Same half-up rounding as upgrade-pricing.js taxOn. */
function taxOn(cents, rate) { return Math.floor((cents * Math.round(rate * 1e6) + 500000) / 1e6); }

/** The estimate's tax rate, or null when it charges tax at a rate it does not say. */
function taxRateOf(est) {
  const raw = est.taxRate;
  const r = raw == null || raw === '' ? NaN : Number(raw);
  if (Number.isFinite(r) && r >= 0 && r < 1) return r;
  return Number(est.tax != null ? est.tax : est.taxAmount) > 0 ? null : 0;
}

function upgradeRows(est) {
  return (Array.isArray(est.rows) ? est.rows : []).filter((r) => r && (r.upgrade === true || /^UPG /.test(text(r.code, 40).toUpperCase())));
}
const isPerSq = (est) => est.priceMode === 'per-sq';
/** The upgrade rows that are in the price: on a per-square package, only those picked online. */
function pricedUpgrades(est) { return isPerSq(est) ? upgradeRows(est).filter((r) => r.upgrade === true && r.pickedOnline === true) : upgradeRows(est); }
/** One package's price in est.prices, dollars (a number, or an object that holds its total). */
const priceIn = (v) => Number(v && typeof v === 'object' ? (v.grandTotal != null ? v.grandTotal : v.total) : v);
function rowCents(r) {
  return Number.isSafeInteger(r.upgradeCents) && r.upgradeCents >= 0 ? r.upgradeCents : toCents(r.retailTotal != null ? r.retailTotal : (r.total || 0));
}

function isInsurance(est, lead, deal) {
  const e = est || {}; const l = lead || {}; const d = deal || {};
  return [e.mode, e.jobMode, l.jobType].some((v) => String(v || '').toLowerCase() === 'insurance')
    || e.insurance === true || d.insuranceClaim === true
    || !!text(l.claimNumber, 40) || !!text(l.insCarrier || l.insuranceCarrier, 80);
}

/** The estimate as it would stand at `tier`: itself, its stored build, or (per square) that package's price. null = it can't be. */
function estimateAtTier(est, tier) {
  const DAT = require('./deal-accepted-tier');
  const chosen = String(est.selectedTier || est.tier || '').toLowerCase();
  if (tier === chosen) return est;
  if (isPerSq(est)) {
    const price = est.tierApplies !== false && est.prices && typeof est.prices === 'object' ? priceIn(est.prices[tier]) : 0;
    if (!(price > 0)) return null;
    const money = DAT.retierFields(est, price, {});
    delete money.acceptedTierDepositKept;   // the deposit is worked out by fold()
    return Object.assign({}, est, money, { tier, selectedTier: tier },
      // Only the chosen package's minimum is saved as a flag; another one priced at exactly the job's own minimum is on it too.
      Number(est.minJobCharge) > 0 && toCents(est.minJobCharge) === toCents(price) ? { minJobApplied: true } : {});
  }
  const build = DAT.tierBuild(est, tier);
  return build ? Object.assign({}, est, build, { tier, selectedTier: tier }) : null;
}

/**
 * Why add-ons can't go on this deal at all → a reason key, or null.
 *   o = { est, lead, deal, leadId, estimateId, ownerUid, estimateOwnerUid? }
 *   estimateOwnerUid: after a customer merge the estimate stays the link's rep's while the customer is another's
 */
function addOnsBlocked(o) {
  const est = o && o.est;
  const lead = o && o.lead;
  if (!est || est.deleted === true) return 'no_estimate';
  // The same test applyAcceptedTier makes before it writes the estimate: an
  // add-on that could not reach the estimate is never offered.
  if (!lead || lead.deleted === true || !o.ownerUid || lead.userId !== o.ownerUid || est.userId !== (o.estimateOwnerUid || o.ownerUid)
    || !(est.leadId === o.leadId || (lead.primaryEstimateId && lead.primaryEstimateId === o.estimateId))) return 'not_on_customer';
  if (isInsurance(est, lead, o.deal)) return 'insurance';
  if (!isPerSq(est) && est.prices != null && typeof est.prices === 'object') return 'per_sq';
  if (!Array.isArray(est.rows) || !est.rows.length || !(Number(est.grandTotal) > 0)) return 'no_lines';
  if (!TIERS.includes(String(est.selectedTier || est.tier || '').toLowerCase())) return 'no_package';
  if (taxRateOf(est) == null) return 'no_tax_rate';
  return null;
}

/** The offers this estimate can still take: not one it already has, or a second of a pick-one kind. */
function offersFor(est, addOns) {
  const have = upgradeRows(est);
  return (addOns || []).filter((a) => !have.some((r) => r.upgradeId === a.id || (a.group && r.upgradeGroup === a.group)));
}

/** The picked add-ons in offer order, or null when the pick is not one they can make. */
function pickFrom(addOns, ids) {
  if (!Array.isArray(ids) || ids.length > MAX_ADD_ONS) return null;
  const out = (addOns || []).filter((a) => ids.indexOf(a.id) !== -1);
  if (out.length !== ids.length) return null;   // unknown or sent twice
  const groups = out.map((a) => a.group).filter(Boolean);
  return new Set(groups).size === groups.length ? out : null;
}

/** The add-ons' own cents, with the tax they add → { cents, taxCents }. Pure. */
function addOnMoney(est, picks) {
  const rate = taxRateOf(est);
  const had = pricedUpgrades(est).reduce((s, r) => s + rowCents(r), 0);
  const cents = picks.reduce((s, a) => s + a.cents, 0);
  // Tax is rounded once on ALL the upgrade rows, the way the builder re-taxes
  // them on reopen, so opening the estimate later gives the same total.
  return { cents, taxCents: taxOn(had + cents, rate) - taxOn(had, rate) };
}

/**
 * The picks folded into an estimate: its rows, subtotal, tax, total and
 * deposit. null when this package can't take them. Pure.
 *   o = { lead, depositRule?, depositConfig?, depositCollected? }
 * → { fields, totalCents, plan }
 */
function fold(est, picks, o) {
  const opts = o || {};
  if (!est || !picks || !picks.length || est.minJobApplied === true || taxRateOf(est) == null) return null;
  const add = addOnMoney(est, picks);
  const totalCents = toCents(est.grandTotal) + add.cents + add.taxCents;
  const rows = est.rows.concat(picks.map((a) => ({
    code: a.code && /^UPG /.test(a.code) ? a.code : 'UPG ONLINE-' + a.id.slice(-8).toUpperCase(),
    desc: 'Upgrade — ' + a.name,
    qty: a.qty.toFixed(2) + a.unit,
    rate: '$' + (a.unitCents / 100).toFixed(2),
    total: a.cents / 100,
    retailTotal: a.cents / 100,
    quantity: a.qty,
    unit: a.unit,
    category: 'Upgrades',
    materialTotal: null, laborTotal: null, materialCostPerUnit: null, laborCostPerUnit: null,
    unitPrice: a.unitCents / 100,
    qtyOverride: null,
    upgrade: true,
    upgradeId: a.id,
    upgradeGroup: a.group,
    upgradeCents: a.cents,
    upgradeWarranty: a.warranty,
    upgradeNotCovered: a.notCovered,
    upgradeInstaller: a.installer,
    pickedOnline: true,
  })));
  const taxCents = toCents(est.tax != null ? est.tax : (est.taxAmount || 0)) + add.taxCents;
  const upgradeCents = pricedUpgrades({ priceMode: est.priceMode, rows }).reduce((s, r) => s + rowCents(r), 0);
  const fields = {
    rows,
    subtotal: (toCents(est.subtotal || 0) + add.cents) / 100,
    tax: taxCents / 100,
    grandTotal: totalCents / 100,
    upgradeCents,
    upgradeTaxCents: taxOn(upgradeCents, taxRateOf(est)),
    // The other packages' stored rows were built beside the old rows.
    tierRows: null,
  };
  if (est.taxAmount != null) fields.taxAmount = fields.tax;
  if (est.total != null) fields.total = fields.grandTotal;
  if (isPerSq(est) && est.prices && typeof est.prices === 'object') {
    // The add-ons stay whichever package is on the job, as the builder prices them.
    fields.prices = {};
    Object.keys(est.prices).forEach((t) => {
      const was = priceIn(est.prices[t]);
      fields.prices[t] = was > 0 ? (toCents(was) + add.cents + add.taxCents) / 100 : est.prices[t];
    });
    const own = String(est.selectedTier || est.tier || '').toLowerCase();
    if (fields.prices[own] != null) fields.prices[own] = fields.grandTotal;
  }
  let plan = null;
  if (opts.depositCollected === true) {
    fields.acceptedTierDepositKept = true;   // money already taken is never rewritten
  } else {
    plan = (opts.depositRule || DR).fromEstimate(Object.assign({}, est, fields), Object.assign(
      { totalCents, lead: opts.lead || null }, opts.depositConfig ? { config: opts.depositConfig } : {}));
    fields.deposit = plan.depositCents / 100;
    fields.depositPlan = (opts.depositRule || DR).toStored(plan);
    fields.acceptedTierDepositKept = false;
  }
  return { fields, totalCents, plan };
}

/** Every subset of n offers as a bit number, 1 .. 2^n - 1. */
function combosFor(est, addOns, o) {
  const out = {};
  for (let bits = 1; bits < (1 << addOns.length); bits++) {
    const picks = pickFrom(addOns, addOns.filter((a, i) => bits & (1 << i)).map((a) => a.id));
    const f = picks && fold(est, picks, o);
    if (!f) continue;
    const next = f.plan && f.plan.ohio && f.plan.ohio.reduced === true && f.plan.ohio.milestoneCents > 0 ? f.plan.ohio.milestoneCents : null;
    out[bits] = Object.assign({ total: f.totalCents }, f.plan ? { label: f.plan.label, due: f.plan.valueText } : {}, next ? { next } : {});
  }
  return out;
}

/**
 * What goes on the accept link.
 *   o = { choices, est, lead, leadId, estimateId, ownerUid, deal, tierPrices, depositConfig? }
 * → { choicesV1: {v, addOns, tiers} | null, report: { addOns, colors, blocked } }
 * `report` tells the rep what the page will really show.
 */
function forLink(o) {
  const c = cleanChoices(o.choices);
  const report = { addOns: 0, colors: 0, blocked: null };
  let offers = [];
  if (c.addOns.length) {
    report.blocked = addOnsBlocked(o);
    if (!report.blocked) {
      offers = offersFor(o.est, c.addOns);
      if (!offers.length) report.blocked = 'already_on_estimate';
    }
  }
  const tiers = {};
  let addable = false;
  TIERS.forEach((t) => {
    if (!(Number(o.tierPrices && o.tierPrices[t]) > 0)) return;
    const row = {};
    if (offers.length) {
      const at = estimateAtTier(o.est, t);
      // The page's price for the package must be the estimate's own.
      if (at && toCents(at.grandTotal) === toCents(o.tierPrices[t])) {
        const combos = combosFor(at, offers, { lead: o.lead, depositConfig: o.depositConfig });
        if (Object.keys(combos).length) { row.combos = combos; addable = true; }
      }
    }
    if (c.colors[t]) { row.colors = c.colors[t]; if (c.colorLine[t]) row.colorLine = c.colorLine[t]; report.colors += c.colors[t].length; }
    if (Object.keys(row).length) tiers[t] = row;
  });
  if (offers.length && !addable) { report.blocked = 'job_minimum'; offers = []; }
  report.addOns = offers.length;
  if (!Object.keys(tiers).length) return { choicesV1: null, report };
  return { choicesV1: { v: 1, addOns: offers, tiers }, report };
}

/** The JSON the page reads. No codes, and `<` can't close the block early. */
function pageBlock(choicesV1) {
  if (!choicesV1 || choicesV1.v !== 1) return '';
  const data = {
    addOns: (choicesV1.addOns || []).map((a) => ({ id: a.id, name: a.name, cents: a.cents, detail: a.detail, installer: a.installer, notCovered: a.notCovered, group: a.group })),
    tiers: choicesV1.tiers || {},
  };
  return '<script type="application/json" id="nbd-deal-choices">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>';
}

const refuse = (code, message) => ({ ok: false, code, message });
const CHANGED = 'Your rep changed this estimate after this page was made, so the add-ons can’t be added here. You can accept without them, or ask your rep for an updated link.';

/** The request's picks, shape-checked (unauthenticated input). null = malformed. */
function readPicks(body) {
  const b = body || {};
  const ids = b.addOns == null ? [] : b.addOns;
  if (!Array.isArray(ids) || ids.length > MAX_ADD_ONS || ids.some((x) => typeof x !== 'string' || !ID_RE.test(x))) return null;
  if (b.color != null && (typeof b.color !== 'string' || b.color.length > 60)) return null;
  const shown = b.shownTotalCents;
  return { ids, color: b.color ? text(b.color, 60) : '', shownTotalCents: Number.isSafeInteger(shown) ? shown : null };
}

/**
 * The homeowner's picks against the link and the estimate as it stands NOW.
 *   o = { choicesV1, picks (readPicks), tier, price (the package's, dollars),
 *         est, lead, leadId, estimateId, ownerUid, deal, fingerprintMoved, depositConfig? }
 * → { ok: true, addOns: [], color, price } | { ok: false, code, message }
 */
function check(o) {
  const v = o.choicesV1 && o.choicesV1.v === 1 ? o.choicesV1 : { addOns: [], tiers: {} };
  const row = (v.tiers && v.tiers[o.tier]) || {};
  const p = o.picks;
  let color = '';
  if (p.color) {
    color = (row.colors || []).find((c) => c === p.color) || '';
    if (!color) return refuse('color_unavailable', 'That color isn’t offered with this package. Pick another, or leave it for now.');
  }
  const base = { ok: true, addOns: [], color, colorLine: color ? (row.colorLine || null) : null, price: Number(o.price) };
  if (!p.ids.length) return base;
  if (!row.combos) return refuse('choices_changed', 'Add-ons aren’t available with that package on this page. Accept without them, or ask your rep.');
  const picks = pickFrom(v.addOns, p.ids);
  if (!picks) return refuse('choices_changed', 'Those add-ons can’t be picked together. Check your picks and try again.');
  if (o.fingerprintMoved || addOnsBlocked(o)) return refuse('choices_changed', CHANGED);
  const at = estimateAtTier(o.est, o.tier);
  if (!at || toCents(at.grandTotal) !== toCents(o.price) || offersFor(o.est, picks).length !== picks.length) return refuse('choices_changed', CHANGED);
  const f = fold(at, picks, { lead: o.lead, depositConfig: o.depositConfig });
  // The total they saw is the total they sign for, or nothing is signed.
  if (!f || f.totalCents !== p.shownTotalCents) return refuse('choices_changed', CHANGED);
  return Object.assign(base, { addOns: picks, price: f.totalCents / 100 });
}

/** Same picks as an acceptance already on file? (a request sent twice) */
function samePicks(room, picks) {
  const had = (Array.isArray(room.acceptedAddOns) ? room.acceptedAddOns : []).map((a) => a && a.id).sort();
  return had.join('|') === picks.ids.slice().sort().join('|') && String(room.acceptedColor || '') === String(picks.color || '');
}

/**
 * The accepted color → the lead's job color, the one the crew sheet and the
 * material order read. A color the rep already typed is never replaced.
 * → { patch: {...}|null, kept: 'the color on file'|null }
 */
function colorForLead(lead, color) {
  const c = text(color, 60);
  if (!c || !lead) return { patch: null, kept: null };
  const onFile = text(lead.jobColorChoice, 120) || text(lead.shingleColor, 120);
  if (onFile) return { patch: null, kept: onFile.toLowerCase() === c.toLowerCase() ? null : onFile };
  return { patch: { jobColorChoice: c }, kept: null };
}

const usd = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** One line for the rep's alert ('' when nothing was picked). */
function repLine(addOns, color) {
  return ((addOns && addOns.length) ? ' Add-ons: ' + addOns.map((a) => a.name + ' (' + usd(a.cents) + ')').join(', ') + '.' : '')
    + (color ? ' Color: ' + color + '.' : '');
}

/** The picks written into the signed page on file, so the record shows them. */
function recordBlock(html, rec) {
  const h = String(html || '');
  if (!rec || h.indexOf('data-deal-picks') !== -1 || !((rec.addOns && rec.addOns.length) || rec.color)) return h;
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const li = (s) => '<li>' + s + '</li>';
  const block = '<div class="cxl-box" data-deal-picks style="background:#fff;color:#111;border-radius:10px;padding:14px;margin:16px auto;max-width:560px;text-align:left;font-size:14px;line-height:1.5;">'
    + '<strong>Picked when this was signed</strong><ul style="margin:6px 0 0 18px;">'
    + (rec.addOns || []).map((a) => li(esc(a.name) + ': ' + esc(usd(a.cents)))).join('')
    + (rec.color ? li('Color: ' + esc(rec.color) + (rec.colorLine ? ' (' + esc(rec.colorLine) + ')' : '')) : '')
    + li('Total agreed to: ' + esc(usd(toCents(rec.price)))) + '</ul></div>';
  const at = h.lastIndexOf('</body>');
  return at === -1 ? h + block : h.slice(0, at) + block + h.slice(at);
}

module.exports = {
  MAX_ADD_ONS, MAX_COLORS, MAX_ADD_ON_CENTS,
  cleanChoices, addOnsBlocked, offersFor, pickFrom, addOnMoney, fold, estimateAtTier,
  forLink, pageBlock, readPicks, check, samePicks, colorForLead, repLine, recordBlock, taxOn,
};
