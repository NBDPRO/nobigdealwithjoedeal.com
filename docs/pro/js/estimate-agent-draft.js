/**
 * estimate-agent-draft.js: a bot's DRAFT roof estimate, turned into the Estimate Builder's own steps
 * (Joe's job J-110, 2026-12-29).
 *
 * A bot sends FACTS about the roof (size, pitch, layers...), never a price. This file is the one place those
 * facts become an estimate, and it runs in both places the estimate is worked out:
 *
 *   server   functions/estimate-engine.js loads the real Estimate Builder files and this one into a private
 *            window, applies the facts and reads the prices back for the bot's draft
 *   browser  Agent inbox → "Open in the Estimate Builder" applies the same facts to the owner's own builder,
 *            which prices them again from Company Prices as they stand today
 *
 * There is no price, rate, tax or discount in here and no way to pass one: every key outside FIELDS is refused.
 * Pure except for the calls on the builder it is given.
 */
(function (root) {
  'use strict';

  // What a bot may say about a roof. to: the builder's own measurement key.
  const FIELDS = {
    roof_sqft: { to: 'rawSqft', type: 'number', min: 100, max: 30000, label: 'Roof area', unit: 'sq ft', required: true },
    pitch: { to: 'pitch', type: 'integer', min: 1, max: 24, label: 'Pitch', unit: '/12', required: true },
    stories: { to: 'stories', type: 'integer', min: 1, max: 4, label: 'Stories', required: true },
    layers: { to: 'tearOffLayers', type: 'integer', min: 1, max: 5, label: 'Shingle layers to tear off', assumed: 1 },
    pipes: { to: 'pipes', type: 'integer', min: 0, max: 40, label: 'Pipe boots', assumed: 0 },
    chimney_flashing: { to: 'hasChimneyFlash', type: 'boolean', label: 'Chimney flashing', assumed: false },
    large_chimney: { to: 'chimneyLarge', type: 'boolean', label: 'Large chimney', assumed: false },
    skylight_flashing: { to: 'hasSkylightFlash', type: 'boolean', label: 'Skylight flashing', assumed: false },
    cut_up_roof: { to: 'cutUpRoof', type: 'boolean', label: 'Cut-up roof (many hips, valleys or dormers)', assumed: false },
    access: { to: 'accessLevel', type: 'string', values: ['standard', 'moderate', 'difficult'], label: 'Access', assumed: 'standard' },
    ridge_lf: { to: 'ridgeLf', type: 'number', min: 0, max: 5000, label: 'Ridge', unit: 'ft', assumed: 0 },
    hip_lf: { to: 'hipLf', type: 'number', min: 0, max: 5000, label: 'Hip', unit: 'ft', assumed: 0 },
    valley_lf: { to: 'valleyLf', type: 'number', min: 0, max: 5000, label: 'Valley', unit: 'ft', assumed: 0 },
    eave_lf: { to: 'eaveLf', type: 'number', min: 0, max: 5000, label: 'Eave', unit: 'ft', assumed: 0 },
    rake_lf: { to: 'rakeLf', type: 'number', min: 0, max: 5000, label: 'Rake', unit: 'ft', assumed: 0 },
  };
  // Not measurements, but still facts the owner's builder has a picker for.
  const PACKAGES = { economy: 'economy', standard: 'good', preferred: 'better', elite: 'best', beyond: 'beyond' };
  const BRANDS = ['gaf', 'tamko'];
  const PICKS = ['package', 'shingle_brand', 'county'];
  // Words that mean somebody is trying to set money. Said back plainly, so the bot stops asking.
  const MONEY = /(price|rate|cost|total|discount|tax|margin|markup|fee|deposit|amount|dollar|override|minimum|charge|per_?sq$|per_?square)/i;
  const PRICE_REFUSED = 'A bot never sets or changes a price. Prices come only from Company Prices in NBD Pro.';

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  /**
   * Facts in → { inputs } (clean, only what was given) or { error }.
   * have: the draft's facts so far (an update); given keys win over them.
   */
  function cleanInputs(raw, have) {
    if (!isObj(raw)) return { error: 'roof must be an object of roof facts.' };
    const out = {};
    for (const k of Object.keys(raw)) {
      const v = raw[k];
      if (PICKS.indexOf(k) === -1 && !has(FIELDS, k)) {
        return { error: (MONEY.test(k) ? PRICE_REFUSED + ' Take out "' : 'Not a roof fact this tool takes: "') + String(k).slice(0, 40) + '".' };
      }
      if (v === null || v === undefined) continue;
      if (k === 'package') {
        if (typeof v !== 'string' || !has(PACKAGES, v)) return { error: 'package must be one of ' + Object.keys(PACKAGES).join(', ') + '.' };
      } else if (k === 'shingle_brand') {
        if (BRANDS.indexOf(v) === -1) return { error: 'shingle_brand must be gaf or tamko.' };
      } else if (k === 'county') {
        if (typeof v !== 'string' || !/^[a-z0-9-]{0,60}$/.test(v)) return { error: 'county must be one of the county keys this tool lists.' };
      } else {
        const f = FIELDS[k];
        if (f.type === 'boolean') { if (typeof v !== 'boolean') return { error: k + ' must be true or false.' }; }
        else if (f.type === 'string') { if (f.values.indexOf(v) === -1) return { error: k + ' must be one of ' + f.values.join(', ') + '.' }; }
        else if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max || (f.type === 'integer' && !Number.isInteger(v))) {
          return { error: k + ' must be a ' + (f.type === 'integer' ? 'whole ' : '') + 'number from ' + f.min + ' to ' + f.max + '.' };
        }
      }
      out[k] = v;
    }
    const inputs = Object.assign({}, have || {}, out);
    const missing = Object.keys(FIELDS).filter((k) => FIELDS[k].required && !has(inputs, k));
    if (missing.length) return { error: 'Still needed before a price can be worked out: ' + missing.join(', ') + '. Do not guess them.' };
    if (inputs.large_chimney === true && inputs.chimney_flashing !== true) return { error: 'large_chimney needs chimney_flashing: true.' };
    return { inputs };
  }

  /**
   * Is there an insurance job anywhere on this customer? A draft is a CASH estimate that asks for a deposit, and on a
   * Kentucky insurance job nothing may be due at signing, so ANY sign counts: the customer's record or any of their
   * jobs being insurance by type, funding, carrier, claim number, claim status or stage, or a job whose own title
   * says so. (Until 2026-12-30 only the customer's record was read, and "cash" on it hid everything else.)
   * jobs: every job on the customer. J: ky-insurance-law.js. → { why: 'job' | 'title', title } or null
   */
  function insuranceOn(lead, jobs, J) {
    const list = (jobs || []).filter((j) => j && j.deleted !== true);
    const is = (r) => J.isInsurance(r) || J.hasClaimSignals(r);
    const title = (j) => String((j && j.title) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const job = list.filter(is)[0];
    if (job || is(lead || {})) return { why: 'job', title: title(job) };
    const named = list.filter((j) => /\binsur|\bclaim/i.test(title(j)))[0];
    return named ? { why: 'title', title: title(named) } : null;
  }

  /** What was not given, in plain words, so the owner sees what the draft assumes. */
  function assumptions(inputs) {
    const i = inputs || {}, out = [];
    Object.keys(FIELDS).forEach((k) => {
      const f = FIELDS[k];
      if (f.required || has(i, k)) return;
      if (f.unit === 'ft') { if (out.indexOf('Edge, ridge and valley lengths not all given') === -1) out.push('Edge, ridge and valley lengths not all given'); return; }
      if (k === 'large_chimney') return;
      out.push(f.label + ': ' + (f.assumed === false ? 'none given, so not included' : f.assumed + ' (not given)'));
    });
    if (!i.county) out.push('County: not given, so the default permit and tax apply');
    if (!i.package) out.push('Package: Preferred picked because none was given');
    return out;
  }

  /** The facts as label/value rows for the owner's screen. */
  function rows(inputs) {
    const i = inputs || {};
    return Object.keys(FIELDS).filter((k) => has(i, k)).map((k) => ({
      label: FIELDS[k].label,
      value: i[k] === true ? 'yes' : i[k] === false ? 'no' : String(i[k]) + (FIELDS[k].unit ? (FIELDS[k].unit === '/12' ? '/12' : ' ' + FIELDS[k].unit) : ''),
    }));
  }

  /** Apply clean facts to an OPEN Estimate Builder, by the same calls a person's taps make. */
  function apply(U, inputs) {
    const i = inputs || {};
    U.setJobMode('cash');
    U.setMode('per-sq');
    U.getState().county = i.county || '';
    Object.keys(FIELDS).forEach((k) => { if (has(i, k)) U.updateMeasurement(FIELDS[k].to, i[k]); });
    U._test.setTierChoice(PACKAGES[i.package || 'preferred']);
    U.loadPreset('standard-reroof');
    if (i.shingle_brand) U.setRoofBrand(i.shingle_brand);
  }

  /** The builder's own numbers for what is on screen now (customer prices only), or null. */
  function read(U) {
    const e = U._test.effectiveEstimate();
    if (!e || !(Number(e.total) > 0) || e.priceMode !== 'per-sq') return null;
    const prices = {};
    Object.keys(PACKAGES).forEach((name) => {
      const v = e.prices && e.prices[PACKAGES[name]];
      if (Number(v) > 0) prices[name] = Number(v);
    });
    return { total: Number(e.total), package: Object.keys(PACKAGES).filter((n) => PACKAGES[n] === e.tier)[0] || '', prices, math: math(e) };
  }

  // The builder's per-square add-ons, in the words of its own price list.
  const ADD_ONS = {
    permit: 'Permit', dumpFee: 'Dump fee', matDelivery: 'Material delivery', tearOffExtra: 'Extra tear-off layers', extraPipeBoots: 'Extra pipe boots',
    valleyMetal: 'Valley metal', chimneyFlash: 'Chimney flashing', skylightFlash: 'Skylight flashing', gutters: 'Gutters', steep: 'Steep roof',
    verySteep: 'Very steep roof', extremeSteep: 'Extremely steep roof', story: 'Two stories or more', cutUpLabor: 'Cut-up roof', access: 'Hard access',
    smallRoofMin: 'Small roof minimum', decking: 'New decking',
  };
  /**
   * How the picked package's price was worked out, for the OWNER's screen only: squares billed, every charge, tax,
   * and what is in the scope. Customer prices, no cost. The charges, the tax and the rounding add up to the total.
   */
  function math(e) {
    const t = e.perSqTiers && e.perSqTiers[e.tier];
    if (!t) return null;
    const c = (v) => Math.round((Number(v) || 0) * 100), usd = (cents) => cents / 100;
    const charges = [{ label: 'Roof package', cents: c(t.baseTotal) }];
    Object.keys(t.addOns || {}).forEach((k) => { if (c(t.addOns[k])) charges.push({ label: ADD_ONS[k] || k, cents: c(t.addOns[k]) }); });
    const other = c(e.subtotal) - charges.reduce((n, x) => n + x.cents, 0);
    if (other) charges.push({ label: 'Other charges', cents: other });
    return {
      roofSqft: Number(t.rawSqft) || 0, wastePct: Math.round(((Number(t.waste) || 1) - 1) * 1000) / 10, squares: Math.round((Number(t.sq) || 0) * 100) / 100,
      minSquares: t.minSqApplied === true, roundedUp: t.wholeSq === true && t.sq > t.measuredSq, perSquare: usd(c(t.rate)),
      charges: charges.map((x) => ({ label: x.label, amount: usd(x.cents) })),
      subtotal: usd(c(e.subtotal)), taxRate: Number(e.taxRate) || 0, tax: usd(c(e.tax)),
      rounding: usd(c(e.total) - c(e.subtotal) - c(e.tax)), jobMinimum: e.minJobApplied === true, total: usd(c(e.total)),
      scope: (e.lines || []).filter((l) => Number(l.quantity) > 0).map((l) => ({ name: String(l.name || l.code || '').slice(0, 120), qty: Math.round(Number(l.quantity) * 100) / 100, unit: String(l.unit || '') })),
    };
  }

  /**
   * Browser only: open the owner's Estimate Builder on a waiting draft. The owner's builder prices it again, so
   * what is on screen is always today's price. → onDone({ total, was, changed }) once the facts are in, or null.
   */
  function openInBuilder(item, onDone) {
    const U = root.EstimateV2UI;
    const est = item && item.estimate;
    if (!U || !item || !item.leadId || !est) return false;
    const c = cleanInputs(est.inputs || {});
    if (c.error) return false;
    U.open({ leadId: item.leadId, onStarted: () => {
      apply(U, c.inputs);
      const now = read(U);
      if (typeof onDone === 'function') onDone(now ? { total: now.total, was: Number(est.total) || 0, changed: now.total !== Number(est.total) } : null);
    } });
    return true;
  }

  const api = { FIELDS, PACKAGES, BRANDS, PICKS, PRICE_REFUSED, cleanInputs, insuranceOn, assumptions, rows, apply, read, openInBuilder };
  root.NBDEstimateAgentDraft = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
