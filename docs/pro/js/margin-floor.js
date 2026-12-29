/**
 * margin-floor.js: the pure half of the estimate margin floor (2026-11-17;
 * plan: documentation/projects/ESTIMATE-MARGIN-FLOOR-PLAN-2026-11-17.md).
 * Exposes window.NBDMarginFloor.
 *
 * The rule a company may switch on:
 *   margin = (pre-tax price - every job cost) / pre-tax price
 *   - on the JOB total, after a minimum charge and after a discount
 *   - on cash jobs. An insurance scope is exempt
 *   - a job with an uncosted line has no margin to judge: it is "unknown" and
 *     never warns (a missing cost read as 0 would look like a perfect margin)
 *   - under the floor is a WARNING with the price that reaches the floor. It is
 *     never a block and never changes a price by itself
 *
 * The floor and the target belong to the company. With no floor set the check
 * is off and every band is plain: the floor is the on-switch. Once a company
 * sets a floor, a target or danger line it left blank takes DEFAULT_BANDS
 * (Master Pricing v7, 2026-12-16: 50%+ target, 40 to 50 under target, 30 to 40
 * red, under 30 danger). Every value stays editable in Settings, and nothing
 * here writes a company's settings.
 *
 * The cost on the quote screen (2026-12-16) is every real cost the estimate
 * carries: materials, crew or sub labor, dumpster, permit, delivery, all
 * flashings, chimney flashing, ice and water courses, steep / story / layer
 * charges and fees passed through at face. costBuildup() splits the same cost
 * the margin uses into those kinds; a kind the price charges for with no cost
 * row behind it says "not costed", never $0.
 *
 * Nothing here reads or writes anything. Money is integer cents; the floor is
 * compared in whole numbers (tenths of a percent), never as a float ratio.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  const MAX_PCT = 95;
  const isCents = (n) => typeof n === 'number' && Number.isSafeInteger(n);

  /** A percent a company may set: above 0, under 95, one decimal. Anything else is null. */
  function pctOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n >= MAX_PCT) return null;
    return Math.round(n * 10) / 10;
  }

  /**
   * The default bands (Master Pricing v7): at or over targetPct is on target,
   * floorPct up to the target is under target, dangerPct up to the floor is
   * red (under the floor), under dangerPct is danger. A company's own values
   * win; these fill only boxes it left blank once it has set a floor.
   */
  const DEFAULT_BANDS = Object.freeze({ targetPct: 50, floorPct: 40, dangerPct: 30 });

  /**
   * { on, floorPct, targetPct, dangerPct } from whatever the company stored.
   * Off unless a floor is set. A blank target is the default target (or the
   * floor, when the floor is at or over it); a target under the floor is lifted
   * to the floor. A blank danger line is the default one; a danger line at or
   * over the floor is none (no danger band).
   */
  function sanitizeSettings(raw) {
    const r = (raw && typeof raw === 'object') ? raw : {};
    const floorPct = pctOrNull(r.floorPct);
    if (floorPct === null) return { on: false, floorPct: null, targetPct: null, dangerPct: null };
    let t = pctOrNull(r.targetPct);
    if (t === null) t = Math.max(floorPct, DEFAULT_BANDS.targetPct);
    if (t < floorPct) t = floorPct;
    let d = pctOrNull(r.dangerPct);
    if (d === null) d = DEFAULT_BANDS.dangerPct;
    if (d >= floorPct) d = null;
    return { on: true, floorPct, targetPct: t, dangerPct: d };
  }

  /** { known, pct, marginCents }. pct is null when there is no price or no known cost. */
  function marginOf(j) {
    const p = j && j.preTaxCents, c = j && j.costCents;
    if (!j || j.costKnown !== true || !isCents(p) || !isCents(c) || p <= 0 || c < 0) return { known: false, pct: null, marginCents: null };
    return { known: true, pct: ((p - c) / p) * 100, marginCents: p - c };
  }

  /**
   * The smallest pre-tax price, in cents, whose margin over `costCents` reaches
   * `floorPct`. With `stepCents` (the builder's rounding step) it is rounded UP
   * to that step, so the suggested price still clears the floor after rounding.
   */
  function priceForFloorCents(costCents, floorPct, stepCents) {
    const f = pctOrNull(floorPct);
    if (f === null || !isCents(costCents) || costCents <= 0) return null;
    const tenths = Math.round(f * 10);
    let p = Math.ceil((costCents * 1000) / (1000 - tenths));
    if (isCents(stepCents) && stepCents > 1) p = Math.ceil(p / stepCents) * stepCents;
    return Number.isSafeInteger(p) ? p : null;
  }

  /**
   * Judge one job. state:
   *   off      the company has no floor set
   *   exempt   an insurance scope
   *   unknown  no price, or a line with no cost
   *   ok       at or above the floor
   *   under    below it: neededPreTaxCents is the price that reaches the floor
   * `applies` is true only for ok and under.
   */
  function check(j) {
    j = j || {};
    const s = (j.settings && j.settings.on === true) ? j.settings : sanitizeSettings(j.settings);
    const out = { state: 'off', applies: false, marginPct: null, neededPreTaxCents: null, shortCents: null, floorPct: s.floorPct, targetPct: s.targetPct, dangerPct: s.dangerPct == null ? null : s.dangerPct };
    if (!s.on) return out;
    if (j.mode === 'insurance') { out.state = 'exempt'; return out; }
    const m = marginOf(j);
    if (!m.known) { out.state = 'unknown'; return out; }
    out.applies = true;
    out.marginPct = m.pct;
    // (p - c) / p >= f  <=>  p * (1000 - f10) >= c * 1000, in whole numbers.
    const tenths = Math.round(s.floorPct * 10);
    if (j.preTaxCents * (1000 - tenths) >= j.costCents * 1000) { out.state = 'ok'; return out; }
    out.state = 'under';
    out.neededPreTaxCents = priceForFloorCents(j.costCents, s.floorPct, j.stepCents);
    out.shortCents = out.neededPreTaxCents === null ? null : out.neededPreTaxCents - j.preTaxCents;
    return out;
  }

  /**
   * The colour band for a margin: target, between (under target), under (red,
   * under the floor), danger (under the danger line), unknown, or plain when no
   * floor is set.
   */
  function band(pct, settings) {
    const s = (settings && settings.on === true) ? settings : sanitizeSettings(settings);
    if (!s.on) return 'plain';
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return 'unknown';
    const t = Math.round(pct * 1000);
    if (t >= Math.round(s.targetPct * 1000)) return 'target';
    if (t >= Math.round(s.floorPct * 1000)) return 'between';
    if (typeof s.dangerPct === 'number' && t < Math.round(s.dangerPct * 1000)) return 'danger';
    return 'under';
  }
  const BAND_TEXT = {
    target: 'At or above your target',
    between: 'Above your floor, under your target',
    under: 'Under your floor',
    danger: 'Danger: under your danger line',
    unknown: 'Margin unknown: a line has no cost',
    plain: '',
  };
  // The shared badge classes (docs/pro/css: ui-badge). Plain has none.
  const BAND_CLASS = { target: 'is-success', between: 'is-warn', under: 'is-danger', danger: 'is-danger', unknown: 'is-info', plain: '' };

  /** May this role finalize or send an estimate that is under the floor? */
  function canFinalizeUnder(role) {
    return role === 'owner' || role === 'company_admin' || role === 'admin';
  }

  /** The private note kept on an estimate when someone confirms it under the floor. Never customer-facing. */
  function confirmNote(n) {
    n = n || {};
    if (typeof n.uid !== 'string' || !n.uid) return null;
    const pct = Number(n.marginPct);
    return {
      by: n.uid, role: String(n.role || ''),
      marginPct: Number.isFinite(pct) ? Math.round(pct * 10) / 10 : null,
      floorPct: pctOrNull(n.floorPct),
      atMs: Number.isFinite(Number(n.atMs)) ? Number(n.atMs) : null,
    };
  }

  const toCents = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) : null; };

  /**
   * One estimate, as any of the builders hands it over or saves it, to the four
   * things the check needs. Dollars in, integer cents out.
   *   price  total (or grandTotal) MINUS tax (or taxAmount). On every path the
   *          minimum charge and a discount are already inside the total, and tax
   *          is never recomputed after them, so total - tax is the pre-tax price
   *          the customer pays.
   *   cost   hardCost, else internal.hardCost, else materialCost + laborCost,
   *          else the classic estimator's single costBasis.
   *   known  only when there is a cost above 0, no line is uncosted
   *          (costUnsetCount) and the builder did not itself say "no cost basis"
   *          (internal.marginPct === null).
   */
  function jobFromEstimate(est) {
    const e = (est && typeof est === 'object') ? est : {};
    const total = toCents(e.total != null ? e.total : e.grandTotal);
    const tax = toCents(e.tax != null ? e.tax : (e.taxAmount != null ? e.taxAmount : 0));
    const internal = (e.internal && typeof e.internal === 'object') ? e.internal : null;
    let cost = null;
    if (e.hardCost != null) cost = toCents(e.hardCost);
    else if (internal && internal.hardCost != null) cost = toCents(internal.hardCost);
    else if (e.materialCost != null || e.laborCost != null) cost = toCents((Number(e.materialCost) || 0) + (Number(e.laborCost) || 0));
    else if (e.costBasis != null) cost = toCents(e.costBasis);
    // Fees charged at face (measurement report, e-sign fee, permit upcharge):
    // money passed through, like sales tax, so they are cost (Jo, 2026-11-17).
    const fees = toCents(e.passThroughCost);
    if (cost !== null && fees !== null && fees > 0) cost += fees;
    const uncosted = Number(e.costUnsetCount) > 0 || (internal !== null && internal.marginPct === null);
    return {
      mode: e.mode === 'insurance' ? 'insurance' : 'cash',
      preTaxCents: (total === null || tax === null) ? null : total - tax,
      costCents: cost,
      costKnown: cost !== null && cost > 0 && !uncosted,
    };
  }

  /** The signed-in company's floor and target, or off. Read at call time: the profile can land late. */
  function settingsNow() {
    const p = window._companyProfile;
    return sanitizeSettings(p && p.pricing && p.pricing.marginFloor);
  }

  /**
   * Everything a screen needs to show one estimate's margin: the tax-free margin
   * (shown whether or not a floor is set), the check and the band.
   */
  function view(est, settings) {
    const s = settings === undefined ? settingsNow() : ((settings && settings.on === true) ? settings : sanitizeSettings(settings));
    const job = jobFromEstimate(est);
    const m = marginOf(job);
    const c = check(Object.assign({}, job, { settings: s }));
    const b = c.state === 'exempt' ? 'plain' : band(m.pct, s);
    return { known: m.known, marginPct: m.pct, marginCents: m.marginCents, preTaxCents: job.preTaxCents, mode: job.mode, state: c.state, check: c, band: b, cls: BAND_CLASS[b], text: BAND_TEXT[b] };
  }

  /** The band as a shared badge. The text is fixed (BAND_TEXT), so nothing here needs escaping. */
  function badgeHtml(v) {
    return (v && v.cls) ? '<span class="ui-badge ' + v.cls + '">' + v.text + '</span>' : '';
  }

  /**
   * owner, company_admin, admin, manager, sales_rep, … for the signed-in person.
   * A solo owner carries no role claim (the company is their uid), so a role
   * string alone would read them as nobody.
   */
  function callerRole() {
    const c = window._userClaims || {};
    const uid = (window._user && window._user.uid) || null;
    const r = String(c.role || '').toLowerCase();
    if (c.admin === true || r === 'admin') return 'admin';
    if (r) return r;
    if (c.owner === true || !c.companyId || c.companyId === uid) return 'owner';
    return '';
  }

  /**
   * May the signed-in person see an estimate's dollar cost breakdown and the
   * Internal View? The owner and a company admin (Jo, 2026-11-17). A rep or a
   * manager sees the margin percentage and its band only. SCREEN-LEVEL: their
   * browser still loads the costs it prices with.
   */
  function canSeeCosts() { return canFinalizeUnder(callerRole()); }

  /**
   * The confirm step for a job under the floor, for screens that offer no
   * price raise of their own (job templates). The V2 builder words its own
   * the same way. Resolves { ok, note }:
   *   not under, or a prior note the margin still holds -> ok, nothing asked
   *   a rep or a manager                                 -> told, not ok
   *   the owner or a company admin                       -> asked; yes gives a
   *                                                         private note with an
   *                                                         optional reason
   * opts = { say(msg), prev: an earlier note, extra: text after the facts }
   */
  async function confirmUnder(v, opts) {
    const o = opts || {};
    if (!v || v.state !== 'under') return { ok: true, note: null };
    const prev = o.prev;
    if (prev && typeof prev.marginPct === 'number' && v.marginPct >= prev.marginPct - 0.05) return { ok: true, note: prev };
    const floor = v.check.floorPct, need = v.check.neededPreTaxCents;
    const facts = 'This job is at ' + v.marginPct.toFixed(1) + '% margin before tax. Your company floor is ' + floor + '%.'
      + (need ? ' A price of $' + Math.ceil(need / 100).toLocaleString() + ' before tax reaches it.' : '')
      + (o.extra ? ' ' + o.extra : '');
    const role = callerRole();
    if (!canFinalizeUnder(role)) {
      const msg = facts + ' Raise the price, or save it as a draft for an owner or admin to send.';
      if (typeof o.say === 'function') o.say(msg, 'error');
      if (typeof window.showToast === 'function') window.showToast(msg, 'warning');
      return { ok: false, note: null };
    }
    const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    if (!(await ask(facts + ' Send it at this price anyway?'))) return { ok: false, note: null };
    let reason = '';
    if (typeof window.nbdPrompt === 'function') {
      try { reason = String((await window.nbdPrompt('Reason for going under your floor (optional, kept private):', '')) || '').replace(/\s+/g, ' ').trim().slice(0, 200); } catch (_) { reason = ''; }
    }
    const note = confirmNote({ uid: (window._user && window._user.uid) || '', role, marginPct: v.marginPct, floorPct: floor, atMs: Date.now() });
    if (note && reason) note.reason = reason;
    return { ok: !!note, note };
  }

  // ── The quote screen's cost build-up (2026-12-16) ─────────────────────
  // Internal only: the builder's own panel for the owner and a company admin.
  // No customer document reads any of this.

  /** The cost kinds, in the order the panel lists them. */
  const COST_KINDS = [
    ['materials', 'Materials'],
    ['labor', 'Crew / sub labor'],
    ['dumpster', 'Dumpster'],
    ['permit', 'Permit'],
    ['delivery', 'Delivery'],
    ['flashings', 'Flashings'],
    ['chimney', 'Chimney flashing'],
    ['iceWater', 'Ice and water courses'],
    ['steepStoryLayer', 'Steep / story / layer charges'],
    ['passThrough', 'Fees and flat-price lines'],
  ];
  const KIND_LABEL = COST_KINDS.reduce((o, k) => { o[k[0]] = k[1]; return o; }, {});

  /**
   * The kind one resolved line's cost belongs to, from what the catalog row
   * carries (code, category, subcategory, name). null = the line's material
   * goes to materials and its labor to crew / sub labor.
   */
  function costKindOf(line) {
    const l = line || {};
    const code = String(l.code || '').toUpperCase();
    const cat = String(l.category || '').toLowerCase();
    const sub = String(l.subcategory || l.sub || '').toLowerCase();
    const name = String(l.name || '').toLowerCase();
    if (/^RFG CHIM-|^LAB CHM-D\b/.test(code) || (/chimney/.test(name) && /flash|saddle|cricket/.test(name))) return 'chimney';
    if (/^LAB (ADR-(2S|3S|SS|VS|XS)|TO[2-9])\b/.test(code) || /\b(steep|two-story|three-story|\d-story|additional layer|[2-9] layer)/.test(name)) return 'steepStoryLayer';
    if (/IWS/.test(code) || /ice\s*(&|and)\s*water|ice barrier/.test(name)) return 'iceWater';
    if (/^DSP\b/.test(code) || cat === 'disposal' || sub === 'disposal' || /dumpster|dump fee/.test(name)) return 'dumpster';
    if (/^PRM\b|^PERMIT\b/.test(code) || cat === 'permits' || cat === 'permit' || sub === 'permits') return 'permit';
    if (code === 'MAT DEL' || sub === 'delivery' || /\bdelivery\b/.test(name)) return 'delivery';
    if (sub === 'flashing' || sub === 'valley' || sub === 'drip-edge' || /^LAB (INST-FL|INST-DE|SKY-D|VLY-D)\b/.test(code) || /flashing|drip edge|valley metal/.test(name)) return 'flashings';
    return null;
  }

  // The per-square price's add-ons, by kind: a kind charged here with no cost
  // row behind it is "not costed" (estimate-builder-v2.js calculatePerSq).
  const ADDON_KIND = {
    permit: 'permit', dumpFee: 'dumpster', matDelivery: 'delivery',
    tearOffExtra: 'steepStoryLayer', steep: 'steepStoryLayer', verySteep: 'steepStoryLayer', extremeSteep: 'steepStoryLayer', story: 'steepStoryLayer',
    chimneyFlash: 'chimney', skylightFlash: 'flashings', valleyMetal: 'flashings', extraPipeBoots: 'flashings',
  };

  // A line's material at what the company pays for it (estimate-logic-engine.js buyCostPerUnit).
  const paidMaterial = (l) => (l.buyCostPerUnit != null && Number.isFinite(Number(l.quantity * l.buyCostPerUnit))
    ? l.quantity * l.buyCostPerUnit : Number(l.materialTotal));

  /**
   * One estimate's cost, split by kind: { rows: [{ kind, label, state, cents }],
   * costCents, known, notCosted: [kinds] }.
   *   costed      cents is the kind's cost
   *   none        nothing of this kind on the job (cents null)
   *   not_costed  the job has it (an uncosted line, or the per-square price
   *               charges it) with no cost behind it. cents is what IS costed
   *               of that kind beside an uncosted line, else null
   * The costed rows add up to the cost the margin uses (jobFromEstimate): the
   * cent or two of rounding between per-kind sums lands on materials.
   * Materials and crew / sub labor are always listed; fees passed through only
   * when there are some. Reads only; it never changes the estimate.
   */
  function costBuildup(est) {
    const e = (est && typeof est === 'object') ? est : {};
    const dollars = {}, seen = {}, unset = {};
    COST_KINDS.forEach((k) => { dollars[k[0]] = 0; });
    (Array.isArray(e.lines) ? e.lines : []).forEach((l) => {
      if (!l || typeof l !== 'object') return;
      const mat = paidMaterial(l), lab = Number(l.laborTotal);
      const hasCost = Number.isFinite(mat) || Number.isFinite(lab);
      if (!hasCost && !l.costUnset) return;          // a fee, an upgrade or a discount row: no cost basis
      const k = costKindOf(l);
      if (k) {
        seen[k] = true;
        if (l.costUnset) unset[k] = true;
        dollars[k] += (Number.isFinite(mat) ? mat : 0) + (Number.isFinite(lab) ? lab : 0);
      } else {
        if (l.costUnset) unset[(Number.isFinite(lab) && lab > 0 && !(mat > 0)) ? 'labor' : 'materials'] = true;
        dollars.materials += Number.isFinite(mat) ? mat : 0;
        dollars.labor += Number.isFinite(lab) ? lab : 0;
      }
    });
    // A saved estimate keeps what was paid as one figure, not line by line.
    const paid = e.internal && e.internal.materialCost != null && e.materialCost != null ? Number(e.internal.materialCost) - Number(e.materialCost) : 0;
    if (paid && Number.isFinite(paid) && !(e.lines || []).some((l) => l && l.buyCostPerUnit != null)) dollars.materials += paid;
    const charged = {};
    if (e.priceMode === 'per-sq' && e.perSqTiers && typeof e.perSqTiers === 'object') {
      const t = e.perSqTiers[e.tier] || null;
      const add = (t && t.addOns && typeof t.addOns === 'object') ? t.addOns : {};
      Object.keys(add).forEach((a) => { if (ADDON_KIND[a] && Number(add[a]) > 0) charged[ADDON_KIND[a]] = true; });
    }
    const fees = toCents(e.passThroughCost);
    const job = jobFromEstimate(e);
    const rows = [];
    let sum = 0;
    COST_KINDS.forEach((k) => {
      const kind = k[0];
      if (kind === 'passThrough') {
        if (fees !== null && fees > 0) { rows.push({ kind, label: k[1], state: 'costed', cents: fees }); sum += fees; }
        return;
      }
      const always = kind === 'materials' || kind === 'labor';
      let state;
      if (unset[kind]) state = 'not_costed';
      else if (seen[kind] || always) state = 'costed';
      else if (charged[kind]) state = 'not_costed';
      else state = 'none';
      // An uncosted line keeps what IS costed of its kind beside the mark.
      const cents = (state === 'costed' || (state === 'not_costed' && unset[kind] && (seen[kind] || always))) ? Math.round(dollars[kind] * 100) : null;
      if (cents !== null) sum += cents;
      rows.push({ kind, label: k[1], state, cents });
    });
    // Foot to the margin's own cost: per-kind rounding can leave a cent or two.
    if (job.costCents !== null && job.costCents !== sum && Math.abs(job.costCents - sum) <= rows.length + (Array.isArray(e.lines) ? e.lines.length : 0)) {
      rows[0].cents += job.costCents - sum;
      sum = job.costCents;
    }
    return {
      rows,
      costCents: job.costCents !== null ? job.costCents : sum,
      known: job.costKnown,
      notCosted: rows.filter((r) => r.state === 'not_costed').map((r) => r.kind),
    };
  }

  /**
   * The pre-tax price, in cents, whose margin over `costCents` reaches
   * `targetPct`, rounded up to the cent (cost / 0.5 for 50%). No rounding step:
   * this is the figure to aim at, not a price the builder sets.
   */
  function priceForTargetCents(costCents, targetPct) { return priceForFloorCents(costCents, targetPct); }

  /**
   * What a discount takes out of the job's gross profit:
   * { cents, pctOfGross } where cents is the discount before tax and pctOfGross
   * is cents / (the gross profit before the discount) * 100, or null when the
   * cost is unknown or there was no profit to take from. null with no discount.
   * j = { discountCents, preTaxCents (after the discount), costCents, costKnown }
   */
  function discountImpact(j) {
    const d = j && j.discountCents, p = j && j.preTaxCents, c = j && j.costCents;
    if (!isCents(d) || d <= 0) return null;
    let pct = null;
    if (j.costKnown === true && isCents(p) && isCents(c)) {
      const grossBefore = p + d - c;
      if (grossBefore > 0) pct = (d / grossBefore) * 100;
    }
    return { cents: d, pctOfGross: pct };
  }

  /**
   * Everything the quote screen's cost panel shows for one estimate. show is
   * false when the company has no floor set (the check is off), on an insurance
   * scope (exempt, as the check is) and with nothing to price. Reads only.
   */
  function quoteView(est, settings) {
    const s = settings === undefined ? settingsNow() : ((settings && settings.on === true) ? settings : sanitizeSettings(settings));
    const v = view(est, s);
    const out = { show: false, view: v, buildup: null, targetPct: s.targetPct, priceForTargetCents: null, shortOfTargetCents: null, discount: null };
    if (!s.on || v.state === 'exempt' || v.state === 'off' || !est) return out;
    const b = costBuildup(est);
    out.show = true;
    out.buildup = b;
    if (v.known) {
      out.priceForTargetCents = priceForTargetCents(b.costCents, s.targetPct);
      if (out.priceForTargetCents !== null) out.shortOfTargetCents = Math.max(0, out.priceForTargetCents - v.preTaxCents);
    }
    const md = est.memberDiscount;
    const dc = (md && typeof md === 'object') ? Number(md.preTaxCents != null ? md.preTaxCents : md.cents) : NaN;
    if (Number.isSafeInteger(dc) && dc > 0) {
      out.discount = discountImpact({ discountCents: dc, preTaxCents: v.preTaxCents, costCents: b.costCents, costKnown: v.known });
    }
    return out;
  }

  const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /**
   * The panel as HTML. Every word is fixed here and every figure is a number
   * this file formats, so nothing needs escaping. '' when there is nothing to
   * show. No inline style: the builder's stylesheet owns .v2-mbu.
   */
  function quotePanelHtml(q) {
    if (!q || !q.show || !q.buildup) return '';
    const b = q.buildup;
    const row = (label, val) => '<div class="v2-mbu-row"><span>' + label + '</span><span class="ui-money">' + val + '</span></div>';
    let h = '<div class="v2-mbu" data-margin-buildup><div class="v2-mbu-head">Cost build-up (internal)</div>';
    b.rows.forEach((r) => {
      const val = r.state === 'costed' ? money(r.cents)
        : r.state === 'not_costed' ? (r.cents ? money(r.cents) + ' + ' : '') + '<span class="ui-badge is-info">Not costed</span>'
          : 'None';
      h += row(r.label, val);
    });
    h += '<div class="v2-mbu-row v2-mbu-total"><span>Total cost</span><span class="ui-money">' + (b.known ? money(b.costCents) : 'unknown') + '</span></div>';
    if (b.notCosted.length) h += '<div class="v2-mbu-note">Not costed: ' + b.notCosted.map((k) => KIND_LABEL[k]).join(', ') + '. The margin may read high until a cost is set.</div>';
    const v = q.view;
    h += row('Margin before tax', v.known ? v.marginPct.toFixed(1) + '%' : 'unknown');
    if (q.priceForTargetCents !== null) {
      h += row('Price for ' + q.targetPct + '% margin (before tax)', money(q.priceForTargetCents));
      h += q.shortOfTargetCents > 0
        ? row('Short of that price by', money(q.shortOfTargetCents))
        : '<div class="v2-mbu-note">This price is at or above it.</div>';
    }
    if (q.discount) {
      h += row('Discount takes out of gross profit', money(q.discount.cents)
        + (q.discount.pctOfGross !== null ? ' (' + q.discount.pctOfGross.toFixed(1) + '%)' : ' (share unknown)'));
    }
    h += '<div class="v2-mbu-note">A warning only. Nothing here changes the price.</div></div>';
    return h;
  }

  // ── What a discount costs in gross profit (2026-12-17) ──────────────────
  // Internal only: the V2 builder's line beside its discount box. A discount
  // comes straight off gross profit dollar for dollar (the cost does not move),
  // so its gross-profit cost is the discount before tax. The margin before and
  // after is shown only when every line has a cost; otherwise it is "unknown",
  // never a guess. It reads; it never changes a price and never blocks.
  //
  // The bands (Master Pricing v7, 2026-12-16): on target at 50%+, under target
  // 40 to 50, red 30 to 40, danger under 30. A company's own floor, target and
  // danger line (Settings, pricing.marginFloor) win; these fill only what it
  // left blank. No customer document reads any of this.
  const DISCOUNT_BAND_DEFAULTS = Object.freeze({ targetPct: 50, floorPct: 40, dangerPct: 30 });
  const DISCOUNT_BAND_WORD = { target: 'on target', under_target: 'under target', red: 'red', danger: 'danger' };
  // Joe's pricing rule (2026-12-26): change what is in the package, never the price of it.
  const DISCOUNT_HINT = 'Change the package, not the price: offer a smaller scope or the next package down, or add a costed upgrade.';

  /** { targetPct, floorPct, dangerPct } from the company's stored values, blanks filled from the defaults. */
  function discountBands(raw) {
    const r = (raw && typeof raw === 'object') ? raw : {};
    const D = DISCOUNT_BAND_DEFAULTS;
    const f = pctOrNull(r.floorPct);
    const floorPct = f === null ? D.floorPct : f;
    let targetPct = pctOrNull(r.targetPct);
    if (targetPct === null) targetPct = Math.max(floorPct, D.targetPct);
    if (targetPct < floorPct) targetPct = floorPct;
    let dangerPct = pctOrNull(r.dangerPct);
    if (dangerPct === null) dangerPct = D.dangerPct;
    if (dangerPct >= floorPct) dangerPct = null;
    return { targetPct, floorPct, dangerPct };
  }

  /** target, under_target, red or danger for a margin percent; null for no number. Compared in thousandths. */
  function discountBandOf(pct, bands) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
    const b = bands || discountBands(null);
    const t = Math.round(pct * 1000);
    if (t >= Math.round(b.targetPct * 1000)) return 'target';
    if (t >= Math.round(b.floorPct * 1000)) return 'under_target';
    if (typeof b.dangerPct === 'number' && t < Math.round(b.dangerPct * 1000)) return 'danger';
    return 'red';
  }

  /**
   * One discount's cost. j = { discountCents, preTaxCents, costCents, costKnown,
   * applied, bands }:
   *   preTaxCents  the price before tax as it stands now
   *   applied      true when preTaxCents already has the discount taken off (the
   *                member discount); false for one the rep is thinking about
   * null with no discount above 0. Otherwise { discountCents, grossProfitCents
   * (= the discount), known, beforePct, afterPct, beforeBand, afterBand,
   * priceAfterCents, wipesPrice }. afterPct is null when the discount takes the
   * whole price; both are null when a cost is unknown.
   */
  function discountCost(j) {
    const x = j || {};
    const d = x.discountCents;
    if (!isCents(d) || d <= 0) return null;
    const p = x.preTaxCents, c = x.costCents;
    const before = isCents(p) ? (x.applied === true ? p + d : p) : null;
    const after = before === null ? null : before - d;
    const out = { discountCents: d, grossProfitCents: d, known: false, beforePct: null, afterPct: null, beforeBand: null, afterBand: null, priceAfterCents: after, wipesPrice: after !== null && after <= 0 };
    if (x.costKnown !== true || !isCents(c) || c <= 0 || before === null || before <= 0) return out;
    const bands = x.bands || discountBands(null);
    out.known = true;
    out.beforePct = ((before - c) / before) * 100;
    out.beforeBand = discountBandOf(out.beforePct, bands);
    if (after > 0) {
      out.afterPct = ((after - c) / after) * 100;
      out.afterBand = discountBandOf(out.afterPct, bands);
    }
    return out;
  }

  /** Whole dollars when there are no cents, else two places: $500, $1,250.50. */
  function fmtCents(cents) {
    const neg = cents < 0, a = Math.abs(cents);
    const whole = Math.floor(a / 100), rest = a % 100;
    return (neg ? '−' : '') + '$' + whole.toLocaleString('en-US') + (rest ? '.' + String(rest).padStart(2, '0') : '');
  }
  const pctBand = (pct, band) => pct.toFixed(1) + '%' + (band ? ' (' + DISCOUNT_BAND_WORD[band] + ')' : '');

  /** The sentence for one discountCost() result. `what` names it ("discount", "member discount"). Plain text. */
  function discountText(r, what) {
    if (!r) return '';
    const name = String(what || 'discount');
    const head = 'This ' + fmtCents(r.discountCents) + ' ' + name + ' costs ' + fmtCents(r.grossProfitCents) + ' of gross profit';
    if (!r.known) return head + '. Margin unknown: a line has no cost.';
    if (r.afterPct === null) return head + '. It takes the whole price: margin before it was ' + pctBand(r.beforePct, r.beforeBand) + '.';
    return head + ' — margin drops from ' + pctBand(r.beforePct, r.beforeBand) + ' to ' + pctBand(r.afterPct, r.afterBand) + '.';
  }

  /**
   * What a discount costs on one estimate, as the builder hands it over.
   * opts = { applied, settings (the company's pricing.marginFloor; omitted =
   * read now) }. Uses the same price and cost the margin line uses
   * (jobFromEstimate), so the two never disagree.
   */
  function discountView(est, discountCents, opts) {
    const o = opts || {};
    let raw = o.settings;
    if (raw === undefined) { const p = window._companyProfile; raw = p && p.pricing && p.pricing.marginFloor; }
    const job = jobFromEstimate(est);
    return discountCost({ discountCents, preTaxCents: job.preTaxCents, costCents: job.costCents, costKnown: job.costKnown, applied: o.applied === true, bands: discountBands(raw) });
  }

  // ── Profit after the crew (2026-12-25) ─────────────────────────────────
  // The margin above costs labor from the lines. What a job really pays its
  // crew depends on who does it, so the owner says which:
  //   own     the company's own crew, by the day: people x days x day rate.
  //           The figure is profit per crew day
  //   sub     a hired crew at flat rates (catalog-costs.js SUB_RATE_LINES), or
  //           one flat price typed for the job. The figure is profit after the
  //           sub; with days filled in, profit per day beside it
  //   subday  a hired crew by the person-day (repairs, small jobs)
  // The crew's pay stands in for the labor on the lines; materials and every
  // other cost stay. Internal, for the owner and a company admin (canSeeCosts):
  // no document, link or portal reads it. No target, no band, no price change.
  const CREW_KINDS = [['own', 'My own crew, by the day'], ['sub', 'Hired crew, flat rates'], ['subday', 'Hired crew, by the day']];
  const posNum = (v, max) => { const n = Number(v); return (v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(n) && n >= 0 && n <= max) ? n : null; };
  const costBook = () => window.NBDCatalogCosts || {};

  /** What was typed or saved, cleaned: { kind, people, days, flat, qty }. Days go by halves; a half is a short day. */
  function crewPlan(p) {
    const r = p || {};
    const days = posNum(r.days, 90), people = posNum(r.people, 30), flat = posNum(r.flat, 1000000);
    const qty = {};
    Object.keys(r.qty || {}).slice(0, 60).forEach((k) => { const q = /^\w{1,12}$/.test(k) ? posNum(r.qty[k], 100000) : null; if (q !== null) qty[k] = q; });
    return { kind: CREW_KINDS.some((k) => k[0] === r.kind) ? r.kind : null, people: people ? Math.round(people) : null,
      days: days ? Math.max(0.5, Math.round(days * 2) / 2) : null, flat: flat || null, qty };
  }

  /**
   * People x days at the company's day rates, in cents. A crew of two has its
   * own rate; any other size is paid the one-person rate each. A blank short
   * rate is the full rate. null when no rate is set.
   */
  function dayPayCents(plan, rates) {
    const r = rates || {};
    const day = (one, two) => (plan.people === 2 && two > 0 ? two : (one > 0 ? one : two / 2) * plan.people);
    const full = day(Number(r.one), Number(r.two));
    if (!(full > 0)) return null;
    const short = day(Number(r.oneShort), Number(r.twoShort));
    return Math.round((Math.floor(plan.days) * full + (plan.days % 1 ? (short > 0 ? short : full) : 0)) * 100);
  }

  /**
   * A hired crew's work order at flat rates:
   * { rows: [{ key, name, unit, auto, qty, cents }], cents, unrated: [names] }.
   * auto is what the estimate says; a typed quantity wins. A line with a
   * quantity and no rate is listed in unrated, never counted as free.
   * roof = { sq (with waste), pitch, stories, layers, cutUp, pipes, chimneys }
   */
  function subPay(est, roof, plan, rates) {
    const R = roof || {}, r = rates || {}, typed = plan.qty || {};
    const lines = (est && Array.isArray(est.lines)) ? est.lines : [];
    const sq = typed.base !== undefined ? typed.base : Math.round((Number(R.sq) || 0) * 100) / 100;
    const pitch = Number(R.pitch) || 0, stories = Number(R.stories) || 1, layers = Number(R.layers) || 1;
    const deckSf = lines.reduce((s, l) => s + (l && l.subcategory === 'decking' && l.unit === 'SF' ? Number(l.quantity) || 0 : 0), 0);
    const has = (kind) => lines.some((l) => l && costKindOf(l) === kind && Number(l.quantity) > 0);
    const auto = {
      base: sq,
      load: has('dumpster') ? 0 : (layers >= 3 ? 2 : 1),   // a dumpster on the estimate hauls it
      steep: pitch >= 8 ? sq : 0, steep2: pitch >= 12 ? sq : 0, steep3: pitch >= 16 ? sq : 0,
      story2: stories === 2 ? sq : 0, story3: stories >= 3 ? sq : 0,
      layer: Math.round(sq * Math.max(0, layers - 1) * 100) / 100,
      deck: Math.ceil(deckSf / 32),
      chimS: has('chimney') && !typed.chimL ? Number(R.chimneys) || 0 : 0,
      cut1: R.cutUp && !typed.cut2 ? sq : 0,
      boot: Math.max(0, (Number(R.pipes) || 0) - 4),
    };
    const out = { rows: [], cents: 0, unrated: [] };
    (costBook().SUB_RATE_LINES || []).forEach((l) => {
      const a = sq > 0 ? (auto[l[0]] || 0) : 0;
      const qty = typed[l[0]] !== undefined ? typed[l[0]] : a;
      const cents = Math.round(qty * (Number(r[l[0]]) || 0) * 100);
      if (qty > 0 && !(Number(r[l[0]]) > 0)) out.unrated.push(l[1]);
      out.rows.push({ key: l[0], name: l[1], unit: l[2], auto: a, qty, cents });
      out.cents += cents;
    });
    return out;
  }

  /**
   * One estimate and one crew plan to the figure:
   *   { state, plan, payCents, profitCents, pct, perDayCents, sub }
   * state: ok | pick (no kind yet) | no_crew | no_day_rates | no_sub_rates | unknown (a line has no cost)
   */
  function crewView(est, planIn, roof, ratesIn) {
    const C = costBook();
    const rates = ratesIn || { day: C.crewDayRates ? C.crewDayRates() : null, sub: C.subRates ? C.subRates() : null };
    const plan = crewPlan(planIn);
    const out = { state: 'pick', plan, payCents: null, profitCents: null, pct: null, perDayCents: null, sub: null };
    if (!plan.kind) return out;
    if (plan.kind === 'sub') {
      out.sub = subPay(est, roof, plan, rates.sub);
      if (plan.flat) { out.payCents = Math.round(plan.flat * 100); out.sub.unrated = []; }
      else if (!rates.sub || !rates.sub.base) { out.state = 'no_sub_rates'; return out; }
      else out.payCents = out.sub.cents;
    } else {
      if (!rates.day) { out.state = 'no_day_rates'; return out; }
      if (!plan.people || !plan.days) { out.state = 'no_crew'; return out; }
      out.payCents = dayPayCents(plan, rates.day);
      if (out.payCents === null) { out.state = 'no_day_rates'; return out; }
    }
    const job = jobFromEstimate(est);
    if (!marginOf(job).known) { out.state = 'unknown'; return out; }
    // Labor inside a dumpster, permit or delivery line is that vendor's, so it
    // stays. When the hired crew is paid to haul, its loads replace the dumpster.
    const hauls = !!(out.sub && !plan.flat && out.sub.rows.some((r) => r.key === 'load' && r.qty > 0));
    let dropped = 0;
    (Array.isArray(est.lines) ? est.lines : []).forEach((l) => {
      if (!l) return;
      const k = costKindOf(l), lab = toCents(l.laborTotal) || 0;
      if (k === 'dumpster') { if (hauls) dropped += lab + (toCents(paidMaterial(l)) || 0); }
      else if (k !== 'permit' && k !== 'delivery') dropped += lab;
    });
    out.state = 'ok';
    out.profitCents = job.preTaxCents - (job.costCents - Math.min(dropped, job.costCents)) - out.payCents;
    out.pct = (out.profitCents / job.preTaxCents) * 100;
    // A short day still sends the crew out, so it counts as a day.
    if (plan.days) out.perDayCents = Math.round(out.profitCents / Math.ceil(plan.days));
    return out;
  }

  const usd = (c) => (c < 0 ? '-$' : '$') + Math.round(Math.abs(c) / 100).toLocaleString('en-US');
  const IN_SETTINGS = ' in Settings, Company Profile, Template Job Pricing.';
  /** The line under the margin. Fixed words and numbers only, so nothing needs escaping. */
  function crewLineHtml(v) {
    if (v.state === 'pick') return 'Profit after the crew: pick who does the work below.';
    if (v.state === 'no_day_rates') return 'Profit per crew day: set your crew day rates' + IN_SETTINGS;
    if (v.state === 'no_sub_rates') return 'Profit after the sub: type a flat price below, or set your sub rates' + IN_SETTINGS;
    if (v.state === 'no_crew') return 'Profit per crew day: fill in the people and the days below.';
    if (v.state === 'unknown') return 'Profit after the crew: <strong>unknown</strong> (a line has no cost)';
    const own = v.plan.kind === 'own';
    const day = v.perDayCents === null ? '' : usd(v.perDayCents);
    const main = own ? 'Profit per crew day: <strong>' + day + '</strong> (' + usd(v.profitCents) + ' after paying the crew ' + usd(v.payCents) + ')'
      : 'Profit after the sub: <strong>' + usd(v.profitCents) + '</strong> (' + v.pct.toFixed(1) + '%, sub paid ' + usd(v.payCents) + ')' + (day ? '<br>Profit per day: <strong>' + day + '</strong>' : '');
    const un = v.sub ? v.sub.unrated : [];
    return main + (un.length ? '<br>Not counted, no rate set: ' + un.join(', ') + '.' : '');
  }

  /** The boxes behind the line. data-crew names the field; estimate-v2-ui.js listens. */
  function crewPanelHtml(v) {
    const p = v.plan;
    const val = (x) => (x === null || x === undefined ? '' : x);
    const box = (id, label, key, value, ph, step) => '<div class="v2-field"><label for="' + id + '">' + label + '</label><input type="number" id="' + id
      + '" data-crew="' + key + '" inputmode="decimal" min="0" step="' + step + '" placeholder="' + ph + '" value="' + val(value) + '"></div>';
    let h = '<div class="v2-field"><label for="v2crewKind">Who does the work? (internal, never on the quote)</label><select id="v2crewKind" data-crew="kind"><option value="">Pick one</option>'
      + CREW_KINDS.map((k) => '<option value="' + k[0] + '"' + (k[0] === p.kind ? ' selected' : '') + '>' + k[1] + '</option>').join('') + '</select></div>';
    if (!p.kind) return h;
    const days = box('v2crewDays', 'Days (.5 is a short day)', 'days', p.days, p.kind === 'sub' ? 'Optional' : 'e.g. 1.5', 0.5);
    if (p.kind !== 'sub') return h + '<div class="v2-crew-row">' + box('v2crewPeople', 'People', 'people', p.people, 'e.g. 3', 1) + days + '</div>';
    h += '<div class="v2-crew-row">' + box('v2crewFlat', 'Flat price for the job ($)', 'flat', p.flat, 'Or use the lines', 1) + days + '</div>';
    const row = (r) => '<div class="v2-crew-line"><label for="v2crewQ_' + r.key + '">' + r.name + ' (' + r.unit + ')</label>'
      + '<input type="number" id="v2crewQ_' + r.key + '" data-crew="qty.' + r.key + '" inputmode="decimal" min="0" step="any" placeholder="' + r.auto + '" value="' + val(p.qty[r.key]) + '">'
      + '<span class="ui-money" data-crew-amt="' + r.key + '">' + money(r.cents) + '</span></div>';
    const main = v.sub.rows.filter((r) => r.qty > 0 || r.key === 'base' || r.key === 'load');
    const rest = v.sub.rows.filter((r) => main.indexOf(r) === -1);
    return h + '<div class="v2-crew-lines"><div class="v2-mbu-note">Grey numbers come from the estimate. Type over one to change it.</div>' + main.map(row).join('') + '<details><summary>More lines</summary>' + rest.map(row).join('') + '</details></div>';
  }

  window.NBDMarginFloor = {
    CREW_KINDS, crewPlan, dayPayCents, subPay, crewView, crewLineHtml, crewPanelHtml,
    sanitizeSettings, marginOf, priceForFloorCents, check, band, BAND_TEXT, BAND_CLASS, canFinalizeUnder, confirmNote,
    jobFromEstimate, settingsNow, view, badgeHtml, callerRole, canSeeCosts, confirmUnder,
    DEFAULT_BANDS, COST_KINDS, costKindOf, costBuildup, priceForTargetCents, discountImpact, quoteView, quotePanelHtml,
    DISCOUNT_BAND_DEFAULTS, DISCOUNT_HINT, discountBands, discountBandOf, discountCost, discountText, discountView,
  };
})();
