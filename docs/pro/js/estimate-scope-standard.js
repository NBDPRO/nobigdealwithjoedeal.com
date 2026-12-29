// ============================================================
// NBD Pro — Estimate Scope Standard (Dec 9, 2026; TAMKO summit takeaways)
//
// Pure helpers behind the rebuilt estimate paperwork. No DOM, no network, no
// Firestore: estimate-finalization.js calls these and renders the result, and
// tests/estimate-scope-standard-2026-12-09.test.js exercises them directly.
//
//   - STANDARD SCOPE LINES: preparation, tear-off, underlayment, flashings,
//     nailing, magnetic sweeps (a stated number), ventilation, permit,
//     cleanup, gutters, and the roof quantity (called measured only when a
//     measurement report supplied it, see isReportMeasured). A stored
//     estimateScope.lines.<key> rewords or removes a line, but Settings has no
//     screen for that yet: a company can change the sweep count and the
//     not-included list, and the other sentences are platform wording.
//     Defaults are tenant-neutral: no company name, no jurisdiction, no price.
//   - CHANGE-ORDER CLAUSE: decking / extra layer / fascia rates are the
//     tenant's own numbers, stored in CENTS. Decking is the ONE existing
//     paymentTerms.deckingPerSheetCents (Settings > Payment Terms; the contract's
//     CO-2 clause and the attic acknowledgement read it too, so a rate is entered
//     once). Extra layer and fascia are new: estimateScope.changeOrderRates.
//     A blank rate is never invented: the clause prints only the rates that are
//     set and otherwise promises a written change order first.
//   - ROOF DETAILS (2026-12-28): how the valleys are done, the pipe boot color
//     and the drip edge color, picked per estimate. Nothing is assumed: a detail
//     nobody picked prints no line, and roofDetailGaps() tells the rep instead.
//   - "SUBJECT TO CONFIRMATION" box and the INSURANCE additions (date and cause
//     of loss, "repair estimate" wording, claimed amount, roof age).
//
// Money: rates are integer cents here. Estimate totals elsewhere are dollars.
// The Settings form turns dollars into cents itself (estimate-scope-settings.js
// _scopeCents); dollarsToCents() below has no caller outside the tests.
//
// Exposes window.NBDEstimateScope (browser) / module.exports (node tests).
// ============================================================

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDEstimateScope = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // Magnetic sweep passes the paperwork states when a tenant has not set its
  // own. Jo's summit brief says "state a number"; 2 is the working default and
  // is flagged for Jo's confirmation in the Dec 9 session note.
  const DEFAULT_SWEEP_PASSES = 2;

  // Tokens a line template may use: {squares} {sweepPasses} {sweepTimes} {permitWho}.
  // {sweepTimes} is the count with its word: "1 time", "3 times".
  // Wording rule from the spec: general product words ("underlayment"), never a
  // specific one ("synthetic felt") that could clash with an insurer's estimate.
  const DEFAULT_SCOPE_LINES = Object.freeze([
    { key: 'preparation', label: 'Preparation',
      text: 'Before work starts, please move vehicles away from the house, clear items from the attic floor near the roof deck, and secure fragile items on interior walls and shelves.' },
    { key: 'tearoff', label: 'Tear-off',
      text: 'Existing roofing is removed down to the deck and the deck is inspected. Damaged decking is replaced only after we show you the condition and agree on a written change order.' },
    { key: 'underlayment', label: 'Underlayment and ice and water barrier',
      text: 'Underlayment is installed over the full deck, with ice and water barrier at the eaves, valleys and other vulnerable areas.' },
    { key: 'flashings', label: 'Flashings, vents, pipe boots, ridge and starter',
      text: 'Flashings, roof vents, pipe boots, starter and ridge are replaced with new material, not reused, unless the scope says otherwise.' },
    { key: 'nailing', label: 'Nailing',
      text: 'Shingles are fastened with the nailing pattern the manufacturer requires for the shingle and the roof slope.' },
    { key: 'sweeps', label: 'Magnetic nail sweeps',
      text: 'The property is swept with a magnetic roller {sweepPasses} times: once at the end of each tear-off day and once at final cleanup.' },
    { key: 'ventilation', label: 'Attic ventilation',
      text: 'Attic ventilation is reviewed and the vents that are replaced or added are listed in the scope, with the reason for each.' },
    { key: 'permit', label: 'Permit',
      text: '{permitWho}' },
    { key: 'cleanup', label: 'Cleanup and debris',
      text: 'A dumpster or trailer is on site, the work area is cleaned up daily, and a final walk-around inspection is done before we call the job complete.' },
    { key: 'gutters', label: 'Gutters and downspouts',
      text: 'Gutters and downspouts are protected during the work. They are reused or replaced only where the scope says so.' }
  ]);

  // Three of the lines above speak of shingles, starter and nails. On a roof that is not shingles (metal, a
  // low-slope membrane, wood, tile, slate) they are said in words that fit any roof system. Same keys, so a
  // company's own wording for a line still wins.
  const NON_SHINGLE_SCOPE_LINES = Object.freeze({
    underlayment: { label: 'Underlayment',
      text: 'The underlayment or base layers your roof system calls for are installed over the full deck before the new roofing goes on.' },
    flashings: { label: 'Flashings, vents and pipe boots',
      text: 'Flashings, roof vents and pipe boots are replaced with new material, not reused, unless the scope says otherwise.' },
    nailing: { label: 'Fastening',
      text: 'The new roofing is fastened or attached the way its manufacturer requires for the product and the roof slope.' }
  });

  // New NBD quotes (counting rules 5, 2026-12-28): the crews lay no underlayment under the ice and water at the eaves and
  // in the valleys, and the quote does not charge for it. A quote saved before keeps its sentence and its count.
  const ICE_ALONE_TEXT = 'Ice and water barrier is installed at the eaves, valleys and other vulnerable areas, and underlayment covers the rest of the deck.';
  // Economy (counting rules 6, Joe, 2026-12-28): its price covers the eaves and the valleys and nothing else, so its sentence stops there.
  const ECONOMY_ICE_ALONE_TEXT = 'Ice and water barrier is installed at the eaves and in the valleys, and underlayment covers the rest of the deck.';
  // One quote that offers Economy beside other packages prints one "What Is Included" list, so the sentence says it package
  // by package (Lincoln, 2026-12-29). `packages` is what the quote shows, in order: [{ key, label }].
  const OPENINGS_ICE_ALONE_TEXT = 'Ice and water barrier is installed at the eaves, valleys, pipes, chimneys and skylights, and underlayment covers the rest of the deck.';
  const WHOLE_DECK_ICE_TEXT = 'Ice and water barrier and underlayment cover the whole deck.';
  function packagesIceText(packages) {
    const names = (keys) => (packages || []).filter((p) => p && keys.indexOf(p.key) !== -1).map((p) => p.label);
    const list = (n) => n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0];
    return [[['economy'], ECONOMY_ICE_ALONE_TEXT], [['good', 'better', 'best'], OPENINGS_ICE_ALONE_TEXT], [['beyond'], WHOLE_DECK_ICE_TEXT]]
      .map(([keys, text]) => { const n = names(keys); return n.length ? list(n) + ': ' + text : ''; }).filter(Boolean).join(' ');
  }
  const NON_SHINGLE_ICE_ALONE_TEXT = 'The underlayment or base layers your roof system calls for are installed on the deck before the new roofing goes on.';

  // ── roof details picked per estimate (2026-12-28) ──────────────────────
  // Stored on the estimate as roofDetails { valley, boot, drip }. They price nothing.
  // valley is one of these keys; 'none' (this roof has no valleys) prints no line. Joe does all of them, by the job
  // and the customer's pick (2026-12-28). California style is not closed-cut: a row of shingles laid along the valley
  // makes the straight edge, and nothing is cut there (GAF bulletin R-148; Professional Roofing, "Technical Elements").
  const VALLEY_TYPES = Object.freeze({
    closed: { name: 'Closed-cut',
      text: 'Closed-cut. Shingles from one side of the roof run across the valley, and the shingles on the other side are cut in a straight line.' },
    open: { name: 'Open metal',
      text: 'Open metal. The valley is lined with metal, and the shingles are cut back on both sides so the metal shows.' },
    california: { name: 'California style',
      text: 'California style. Shingles from one side of the roof run across the valley. On the other side, a row of shingles is laid along the valley, and the rest are laid over it to a straight edge.' },
    woven: { name: 'Woven',
      text: 'Woven. Shingles from both sides of the roof are laced over each other across the valley.' }
  });
  const ROOF_DETAIL_COLOR_MAX = 40;

  // A color in the rep's own words: one line, no control characters, no closing period, 40 characters at most.
  function _colorText(v) {
    if (typeof v !== 'string') return '';
    return v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, ROOF_DETAIL_COLOR_MAX).replace(/[\s.]+$/, '');
  }

  /** The picked details as { valley, boot, drip } ('' = not picked), or null when nothing is picked. */
  function cleanRoofDetails(raw) {
    if (!_isObj(raw)) return null;
    const v = String(raw.valley || '');
    const out = {
      valley: (v === 'none' || Object.prototype.hasOwnProperty.call(VALLEY_TYPES, v)) ? v : '',
      boot: _colorText(raw.boot),
      drip: _colorText(raw.drip)
    };
    return (out.valley || out.boot || out.drip) ? out : null;
  }

  // A valley's name inside a sentence or after a label: "closed-cut", "California style".
  function _valleyWords(key) {
    const n = VALLEY_TYPES[key].name;
    return key === 'california' ? n : n.toLowerCase();
  }

  /** One "What Is Included" line per picked detail; [] when nothing is picked. */
  function roofDetailLines(raw) {
    const d = cleanRoofDetails(raw), out = [];
    if (!d) return out;
    if (VALLEY_TYPES[d.valley]) out.push({ key: 'valleys', label: 'Valleys', text: VALLEY_TYPES[d.valley].text });
    if (d.boot) out.push({ key: 'pipeBoots', label: 'Pipe boots', text: 'New pipe boots. Color: ' + d.boot + '.' });
    if (d.drip) out.push({ key: 'dripEdge', label: 'Drip edge', text: 'New drip edge. Color: ' + d.drip + '.' });
    return out;
  }

  /** The contract's line under those details, only when a color is on it (Joe, 2026-12-28; Lincoln's words). */
  const CONTRACT_COLOR_TEXT = 'Pipe boot and drip edge colors are subject to confirmation. A change to either is documented as a written change order.';
  function contractColorLine(raw) {
    const d = cleanRoofDetails(raw);
    return d && (d.boot || d.drip) ? CONTRACT_COLOR_TEXT : '';
  }

  /** The same details as short names, for the homeowner deal page's What's Included list. */
  function roofDetailNames(raw) {
    const d = cleanRoofDetails(raw), out = [];
    if (!d) return out;
    if (VALLEY_TYPES[d.valley]) out.push('Valleys: ' + _valleyWords(d.valley));
    if (d.boot) out.push('New pipe boots: ' + d.boot);
    if (d.drip) out.push('New drip edge: ' + d.drip);
    return out;
  }

  /** The same details for the crew sheet and the material order (signed-paperwork.js): [{ key, text }]. */
  function roofDetailsForCrew(raw) {
    const d = cleanRoofDetails(raw), out = [];
    if (!d) return out;
    if (VALLEY_TYPES[d.valley]) out.push({ key: 'valley', text: 'Valleys: ' + _valleyWords(d.valley) });
    if (d.boot) out.push({ key: 'boot', text: 'Pipe boots: ' + d.boot });
    if (d.drip) out.push({ key: 'drip', text: 'Drip edge: ' + d.drip });
    return out;
  }

  /**
   * What the rep should look at before the quote goes out. For the builder's screen only, never on paper.
   * facts: { valleyLf, metalPriced, dripPriced, wovenPriced }: valley feet on the roof; is valley metal, drip edge or
   * a woven valley line on this estimate. true / false, or undefined when the builder cannot tell (then nothing is said).
   * shingle and pitch: the shingle's catalog code and the rise per 12, for _valleyMakerNote.
   */
  function roofDetailGaps(raw, facts) {
    const d = cleanRoofDetails(raw) || { valley: '', boot: '', drip: '' }, f = facts || {}, out = [];
    const missing = [];
    if (!d.valley) missing.push('how the valleys are done');
    if (!d.boot) missing.push('pipe boot color');
    if (!d.drip) missing.push('drip edge color');
    if (missing.length) {
      const list = missing.length > 1 ? missing.slice(0, -1).join(', ') + ' and ' + missing[missing.length - 1] : missing[0];
      out.push('Not picked yet: ' + list + '. ' + (missing.length > 1 ? 'They stay' : 'It stays') + ' off the quote until you pick.');
    }
    if (d.valley === 'none' && _posNum(f.valleyLf) !== null) out.push('You picked no valleys, but the measurements show ' + Math.round(Number(f.valleyLf)) + ' ft of valley.');
    if (d.valley === 'open' && f.metalPriced === false) out.push('Open metal valleys are picked, but no valley metal is priced on this estimate.');
    if (VALLEY_TYPES[d.valley] && d.valley !== 'open' && f.metalPriced === true) out.push('Valley metal is priced on this estimate, but the valleys are picked as ' + _valleyWords(d.valley) + '.');
    if (VALLEY_TYPES[d.valley] && d.valley !== 'woven' && f.wovenPriced === true) out.push('A woven valley line is on this estimate, but the valleys are picked as ' + _valleyWords(d.valley) + '.');
    if (d.drip && f.dripPriced === false) out.push('A drip edge color is picked, but no drip edge is on this estimate.');
    const maker = _valleyMakerNote(d.valley, f);
    if (maker) out.push(maker);
    return out;
  }

  // What the shingle's own maker says about the picked valley (Joe, 2026-12-28): a reminder, never a block.
  //   GAF bulletin R-136: no woven valleys with laminated shingles like Timberline (they tend to crack); California
  //   valleys on Timberline at 4:12 or steeper; open and closed-cut with any shingle.
  //   TAMKO Heritage instructions (sheet 2919810): they show California style, and send any other valley to TAMKO
  //   Technical Services. No sheet for the other TAMKO shingles was found, so the words name Heritage.
  // A shingle these two do not cover, or none on the estimate yet, says nothing.
  function _valleyMakerNote(valley, f) {
    const code = String((f && f.shingle) || '');
    if (!VALLEY_TYPES[valley]) return '';
    if (/^RFG (240-GAF-|ARM-GAF$)/.test(code)) {
      if (valley === 'woven') return 'GAF says not to weave the valleys on Timberline shingles, because they tend to crack.';
      const pitch = _posNum(f.pitch);
      if (valley === 'california' && pitch !== null && pitch < 4) return 'GAF accepts California style valleys on Timberline at 4/12 or steeper, and this roof is entered as ' + pitch + '/12.';
    }
    if (/TAMKO/.test(code) && valley !== 'california') {
      return 'TAMKO\'s Heritage instructions show California style valleys. Check with TAMKO Technical Services before doing ' + _valleyWords(valley) + ' valleys on this shingle.';
    }
    return '';
  }

  // The default sweeps sentence above lists two occasions, so it is only true for 2 passes. Any other count prints
  // this one: the count alone, no made-up schedule.
  const SWEEPS_COUNT_ONLY_TEXT = 'The property is swept with a magnetic roller {sweepTimes}.';
  const MAX_SWEEP_PASSES = 10;   // the Settings form and firestore.rules allow 1 to 10

  // What is NOT included. Plain statements, editable per tenant
  // (estimateScope.notIncluded, an array of strings; [] removes the block).
  const DEFAULT_NOT_INCLUDED = Object.freeze([
    'Conditions found only at tear-off (a second layer, damaged decking, rotted fascia or soffit, unseen flashing damage): these are priced by written change order.',
    'Interior repairs, painting and drywall.',
    'Any work not listed in the scope above.'
  ]);

  const DEFAULT_PERMIT_TEXT = 'We pull the roofing permit where one is required and are responsible for it. Any permit fee is listed in the scope, not added later.';

  // Wording of the box near the total.
  const SUBJECT_TO_CONFIRMATION_TEXT =
    'Subject to confirmation: final measurements, shingle color, pipe boot color, drip edge color, roof openings, flashings, and any condition found during tear-off. Anything that changes the scope or the price is documented as a written change order.';

  // The same box for a roof that is not shingles.
  const NON_SHINGLE_SUBJECT_TO_CONFIRMATION_TEXT =
    'Subject to confirmation: final measurements, product color, roof openings, flashings, and any condition found during tear-off. Anything that changes the scope or the price is documented as a written change order.';

  // ── helpers ────────────────────────────────────────────────────────────

  // Short scope block for a job-template estimate that is not a roof replacement (a repair, gutters, vents, an
  // inspection): the not-included list and the change-order promise, in words that fit any job. No tear-off or
  // shingle talk, no dollar rates (those are for a roof replacement). Joe's decision 2026-12-09.
  const SHORT_NOT_INCLUDED = Object.freeze([
    'Any condition we cannot see before the work starts. If we find one, it is priced by written change order.',
    'Interior repairs, painting and drywall.',
    'Any work not listed in this estimate.'
  ]);
  const SHORT_SUBJECT_TO_CONFIRMATION_TEXT =
    'Subject to confirmation: final measurements and any condition found once the work begins. Anything that changes the scope or the price is documented as a written change order that you approve before we continue.';
  const SHORT_CHANGE_ORDER_TEXT =
    'Some conditions can only be confirmed once the work begins. If we find one, we will show you the condition with photos, explain the work and the cost, and agree to a written change order with you before we go ahead.';

  // ── Estimated monthly payment (Joe, 2026-12-09) ───────────────────────
  // Uses the tenant's own financingTiers (Settings > Company Profile: months and APR). A tier whose APR is 0 means
  // "rate set by the lender" (no fabricated rate), so a company with no real APR entered prints NOTHING. Of the tiers
  // with a real APR, the one with the lowest monthly payment gives the "as low as" line (a longer term at a higher
  // rate can cost more a month). Standard amortization, whole cents.
  // A real APR is a number from 0.01 to 40 once rounded to two decimals, the way it prints: a stray 0.001 would turn
  // the line on and print "0% APR". The rounded rate is the one the payment is worked out at.
  const FINANCE_DISCLAIMER = 'Estimated payment, subject to credit approval. Not an offer of credit.';
  function financeOffer(profile) {
    const tiers = profile && Array.isArray(profile.financingTiers) ? profile.financingTiers : [];
    let best = null;
    tiers.forEach(function (t) {
      if (!t || typeof t.apr !== 'number' || typeof t.months !== 'number') return;
      const apr = Math.round(t.apr * 100) / 100, months = t.months;
      if (!(apr >= 0.01 && apr <= 40) || !(Number.isInteger(months) && months >= 1 && months <= 360)) return;
      // The payment per dollar ranks the tiers the same way for any total.
      const per = _payFactor(apr, months);
      if (per !== null && (!best || per < best.per)) best = { apr: apr, months: months, per: per };
    });
    return best ? { apr: best.apr, months: best.months } : null;
  }
  // Monthly payment per 1 of principal: r / (1 - (1 + r)^-n), written with log1p and expm1 so a very small rate
  // cannot divide by zero. null unless the rate and the term are real numbers above zero.
  function _payFactor(aprPct, months) {
    if (typeof aprPct !== 'number' || typeof months !== 'number' || !(aprPct > 0) || !(months >= 1)) return null;
    const r = aprPct / 1200;
    const f = r / -Math.expm1(-months * Math.log1p(r));
    return (Number.isFinite(f) && f > 0) ? f : null;
  }
  function monthlyPaymentCents(principalCents, aprPct, months) {
    const p = Math.round(Number(principalCents));
    const f = _payFactor(aprPct, months);
    if (!(p > 0) || f === null) return null;
    const cents = Math.round(p * f);
    return (Number.isFinite(cents) && cents > 0) ? cents : null;
  }
  /** "As low as $182 a month for 60 months at 9.99% APR" or '' when nothing real is set up. */
  function financeLine(profile, totalDollars) {
    const o = financeOffer(profile);
    const cents = o ? monthlyPaymentCents(Math.round((Number(totalDollars) || 0) * 100), o.apr, o.months) : null;
    if (cents === null) return '';
    return 'As low as ' + centsToText(cents) + ' a month for ' + o.months + (o.months === 1 ? ' month' : ' months') + ' at ' + o.apr + '% APR';
  }

  // ── The company's switch for that line (Joe, 2026-12-17) ──────────────
  // Off unless companyProfile.showMonthlyPaymentLine is true AND the company names its finance partner
  // (companyProfile.financePartner; a company that kept NBD's default gets it blank from _legal()). Then the
  // line still needs a real APR and term (financeLine above), so nothing is ever made up. The note says the
  // figure is illustrative and the lender sets the real terms: the partner may be a lending marketplace
  // (Acorn), where the contractor sets no rate. Same wording as the Financing Options sheet.
  function financePartnerName(profile) {
    const p = profile && profile.financePartner;
    return typeof p === 'string' ? p.trim() : '';
  }
  function monthlyLineOn(profile) {
    return !!profile && profile.showMonthlyPaymentLine === true && financePartnerName(profile) !== '';
  }
  /** financeLine, or '' while the company's switch is off or no partner is named. */
  function monthlyLine(profile, totalDollars) {
    return monthlyLineOn(profile) ? financeLine(profile, totalDollars) : '';
  }
  /** The disclaimer printed once with the line(s), naming the company's partner; '' when no line can print. */
  function monthlyNote(profile) {
    if (!monthlyLineOn(profile) || !financeOffer(profile)) return '';
    return 'Monthly payment shown is an illustrative estimate only. Financing is through ' + financePartnerName(profile) +
      ': your actual rate, term and monthly payment are set by the lender and depend on your credit profile. ' +
      'All financing subject to credit approval. Not an offer of credit.';
  }

  function _isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  // Positive whole number or null. 0, negatives, NaN, '' and junk are null so a
  // blank settings field can never turn into a printed "0".
  function _posInt(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return (Number.isFinite(n) && n > 0 && Math.floor(n) === n) ? n : null;
  }

  // Strictly positive finite number or null (squares may be fractional).
  function _posNum(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return (Number.isFinite(n) && n > 0) ? n : null;
  }

  function scopeSettings(profile) {
    const s = profile && profile.estimateScope;
    return _isObj(s) ? s : {};
  }

  // "$1,234.50" for integer cents. Cents in, text out: no float math on money.
  function centsToText(cents) {
    const c = Math.round(Number(cents));
    if (!Number.isFinite(c)) return '';
    const neg = c < 0;
    const abs = Math.abs(c);
    const dollars = Math.floor(abs / 100);
    const rem = abs % 100;
    const whole = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + '$' + whole + (rem ? '.' + (rem < 10 ? '0' : '') + rem : '');
  }

  // A dollars string ("85", "$85.50", "1,200") -> integer cents, or null for
  // blank / non-numeric / not positive. Not what Settings uses (see the header).
  function dollarsToCents(input) {
    if (input === null || input === undefined) return null;
    const s = String(input).replace(/[$,\s]/g, '');
    if (s === '' || !/^\d*\.?\d+$|^\d+\.?$/.test(s)) return null;
    const n = Math.round(parseFloat(s) * 100);
    return (Number.isFinite(n) && n > 0) ? n : null;
  }

  // A stored whole number from 1 up, capped at 10. Anything else (blank, true, "3", 2.5) reads as the default.
  function sweepPasses(profile) {
    const v = scopeSettings(profile).magneticSweepPasses;
    return (typeof v === 'number' && Number.isInteger(v) && v >= 1) ? Math.min(v, MAX_SWEEP_PASSES) : DEFAULT_SWEEP_PASSES;
  }

  function _fill(template, tokens) {
    return String(template).replace(/\{(squares|sweepPasses|sweepTimes|permitWho)\}/g, function (m, k) {
      return tokens[k] == null ? '' : String(tokens[k]);
    });
  }

  // ── standard scope lines ───────────────────────────────────────────────

  /**
   * The standard scope lines for a roof estimate, tenant overrides applied.
   *
   * @param {object} profile  companyProfile (reads profile.estimateScope)
   * @param {object} ctx      { squares }  measured roof squares, if known
   *                          { covering } 'other' for a roof that is not shingles (see NON_SHINGLE_SCOPE_LINES)
   *                          { iceAlone } true when no underlayment goes under the ice and water (see ICE_ALONE_TEXT)
   *                          { eavesAndValleysOnly } true with iceAlone when the package prices no other ice and water (Economy)
   *                          { packages } [{ key, label }] when one quote offers Economy beside others: said package by package
   *                          { roofDetails } the details picked on this estimate (roofDetailLines), after the flashings line
   *                          { measured } true only when a measurement report supplied the squares (see isReportMeasured)
   * @returns {Array<{key,label,text}>}  never contains an empty line; a tenant
   *   blanks a line by saving an empty string for its key. The quantity line is
   *   added only when a real squares figure exists: it is never guessed.
   */
  function resolveScopeLines(profile, ctx) {
    ctx = ctx || {};
    const overrides = _isObj(scopeSettings(profile).lines) ? scopeSettings(profile).lines : {};
    const passes = sweepPasses(profile);
    const tokens = {
      sweepPasses: passes,
      sweepTimes: passes === 1 ? '1 time' : passes + ' times',
      permitWho: DEFAULT_PERMIT_TEXT
    };
    const out = [];
    DEFAULT_SCOPE_LINES.forEach(function (std) {
      const def = (ctx.covering === 'other' && NON_SHINGLE_SCOPE_LINES[std.key]) ? Object.assign({ key: std.key }, NON_SHINGLE_SCOPE_LINES[std.key]) : std;
      let template = (def.key === 'sweeps' && passes !== 2) ? SWEEPS_COUNT_ONLY_TEXT : def.text;
      if (def.key === 'underlayment' && ctx.iceAlone === true) template = ctx.covering === 'other' ? NON_SHINGLE_ICE_ALONE_TEXT : ctx.eavesAndValleysOnly === true ? ECONOMY_ICE_ALONE_TEXT : ICE_ALONE_TEXT;
      if (def.key === 'underlayment' && Array.isArray(ctx.packages) && ctx.covering !== 'other') template = packagesIceText(ctx.packages);
      if (Object.prototype.hasOwnProperty.call(overrides, def.key) && typeof overrides[def.key] === 'string') {
        template = overrides[def.key];            // '' = the tenant removed this line
      }
      // The permit default is a token so a tenant who words the permit line
      // keeps full control, and one who does not gets the sentence above.
      const text = _fill(template, tokens).replace(/\s+/g, ' ').trim();
      if (text) out.push({ key: def.key, label: def.label, text: text });
    });
    const details = roofDetailLines(ctx.roofDetails);
    if (details.length) {
      const at = out.findIndex(function (l) { return l.key === 'flashings'; });
      out.splice.apply(out, [at === -1 ? out.length : at + 1, 0].concat(details));
    }
    const sq = _posNum(ctx.squares);
    if (sq !== null) {
      const measured = ctx.measured === true;
      out.unshift({ key: 'quantity', label: measured ? 'Measured quantity' : 'Quantity', text: roofQuantityText(sq, measured) });
    }
    return out;
  }

  // MEASURED squares (raw roof area / 100), never the waste-padded order
  // quantity: the spec asks for "measured quantities, not order quantities".
  // null when there is no real measurement, so nothing is ever guessed.
  function squaresFromMeasurements(m) {
    const raw = _posNum(m && m.rawSqft);
    return raw === null ? null : Math.round(raw) / 100;
  }

  // True only when the roof area on the estimate is the area a measurement report returned: the builder stamps
  // reportSqft where a report enters it, and a typed figure, a template default, a drawn area or a hand edit stops
  // matching it. Compared to the square foot, as squaresFromMeasurements rounds.
  function isReportMeasured(m) {
    const raw = _posNum(m && m.rawSqft), rep = _posNum(m && m.reportSqft);
    return raw !== null && rep !== null && Math.round(raw) === Math.round(rep);
  }

  // True when every labor line the sentence names carries the measured squares, not the waste-padded ones
  // (insurance scopes since 2026-12-28). Older saved scopes keep their quantities, so the lines decide, not the date.
  function laborOnMeasured(lines, m) {
    const sq = squaresFromMeasurements(m);
    const labor = sq === null ? [] : (Array.isArray(lines) ? lines : []).filter(function (l) { return !!l && /^LAB (TO\d|TO-|ADR-(2S|SS|VS|CU)|INST-(SH|MT|MB))\b/.test(l.code) && Number(l.quantity) > 0; });
    return labor.length > 0 && labor.every(function (l) { return Math.abs(l.quantity - sq) < 0.02; });
  }

  function roofQuantityText(squares, measured) {
    const sq = _posNum(squares);
    if (sq === null) return '';
    // 28 -> "28", 28.5 -> "28.5", 28.456 -> "28.46": one decimal place at most
    // two, never "28.00".
    const txt = String(Math.round(sq * 100) / 100);
    return txt + '-square roof replacement' + (measured === true ? ' (measured).' : '.');
  }

  // The Itemized copy lists ORDER quantities: a line figured from roof area carries the waste factor (28.5
  // measured squares at 15% waste is a 32.78-square line). This sentence puts the measured area beside them, so
  // an order quantity is never read as a measurement. '' when there is no real measurement.
  function itemizedQuantityNote(ctx) {
    const sq = _posNum(ctx && ctx.squares);
    if (sq === null) return '';
    let text = (ctx.measured === true ? 'Measured roof area: ' : 'Roof area used for this estimate: ') + String(Math.round(sq * 100) / 100) + ' squares.';
    const waste = _posNum(ctx && ctx.waste);
    const pct = waste === null ? 0 : Math.round((waste - 1) * 100);
    if (pct > 0) text += ' Quantities figured from roof area include ' + pct + '% for waste, so they are order quantities.' + (ctx.laborMeasured === true ? ' Tear-off, steep and height labor, and labor to install shingles, metal roofing or modified bitumen, is counted on the squares without waste.' : '');
    return text;
  }

  // One line for the cover: scope and price together, near the front.
  function oneLineScope(ctx) {
    ctx = ctx || {};
    const sq = _posNum(ctx.squares);
    const kind = ctx.kind === 'repair' ? 'Roof repair' : 'Roof replacement';
    const base = sq !== null ? (String(Math.round(sq * 100) / 100) + '-square ' + kind.toLowerCase()) : kind;
    const where = ctx.address ? ' at ' + String(ctx.address).trim() : '';
    return base.charAt(0).toUpperCase() + base.slice(1) + where;
  }

  function resolveNotIncluded(profile) {
    const v = scopeSettings(profile).notIncluded;
    const src = Array.isArray(v) ? v : DEFAULT_NOT_INCLUDED;
    // Text only. The rules cannot check each item, so a stored number or object is skipped, not printed.
    return src.filter(function (t) { return typeof t === 'string'; }).map(function (t) { return t.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
  }

  // ── change orders ──────────────────────────────────────────────────────

  function changeOrderRates(profile) {
    const r = scopeSettings(profile).changeOrderRates;
    const src = _isObj(r) ? r : {};
    const pt = profile && _isObj(profile.paymentTerms) ? profile.paymentTerms : {};
    return {
      deckingPerSheetCents: _posInt(pt.deckingPerSheetCents),
      extraLayerPerSquareCents: _posInt(src.extraLayerPerSquareCents),
      fasciaPerLinearFootCents: _posInt(src.fasciaPerLinearFootCents)
    };
  }

  /**
   * Change-order paragraph. Conditions that can only be confirmed after
   * tear-off, the show-photos-and-agree-in-writing promise, and (only for the
   * rates the tenant has set) the standard rates.
   */
  function changeOrderClause(profile) {
    const rates = changeOrderRates(profile);
    const parts = [];
    if (rates.deckingPerSheetCents) parts.push('replacement decking: ' + centsToText(rates.deckingPerSheetCents) + ' per sheet');
    if (rates.extraLayerPerSquareCents) parts.push('extra layer of existing roofing: ' + centsToText(rates.extraLayerPerSquareCents) + ' per square');
    if (rates.fasciaPerLinearFootCents) parts.push('fascia: ' + centsToText(rates.fasciaPerLinearFootCents) + ' per linear foot');
    let text = 'Some conditions can only be confirmed after tear-off, such as a second layer of roofing, damaged decking, rotted fascia or soffit, or unseen flashing damage. If we find one, we will show you the condition with photos, explain the work and the cost, and agree to a written change order before we continue.';
    if (parts.length) text += ' Standard rates: ' + parts.join('; ') + '.';
    return text;
  }

  // ── insurance version ──────────────────────────────────────────────────

  /**
   * The insurance additions for the itemized copy of an insurance job: the "repair estimate" wording and the
   * facts the job really has. The caller decides whether the job is an insurance job (the estimate's own
   * mode); this only lays out what it is handed. A fact with no value prints no row, never a dash.
   *
   * @param {object} facts  { damageType, roofAge }  the linked lead's Damage Type and roof age.
   *   The spec also lists cause of loss, claimed amount and policy notes. Nothing in the app collects them,
   *   so there is no row for them. The date of loss prints in Claim Information.
   */
  function insuranceAdditions(facts) {
    if (!_isObj(facts)) return null;
    const str = (v) => (v === undefined || v === null) ? '' : String(v).trim();
    const type = str(facts.damageType), age = str(facts.roofAge);
    const rows = [];
    if (type) rows.push({ label: 'Damage type', value: type });
    if (age) rows.push({ label: 'Roof age', value: /^\d+(\.\d+)?$/.test(age) ? age + (Number(age) === 1 ? ' year' : ' years') : age });
    return {
      title: 'Repair Estimate',
      intro: 'This repair estimate describes the work needed to restore the roof to its pre-loss condition, with the quantity for each line and the code and condition expectations. Coverage decisions are made by your insurer.',
      rows: rows
    };
  }

  return Object.freeze({
    DEFAULT_SWEEP_PASSES: DEFAULT_SWEEP_PASSES,
    DEFAULT_SCOPE_LINES: DEFAULT_SCOPE_LINES,
    SUBJECT_TO_CONFIRMATION_TEXT: SUBJECT_TO_CONFIRMATION_TEXT,
    NON_SHINGLE_SUBJECT_TO_CONFIRMATION_TEXT: NON_SHINGLE_SUBJECT_TO_CONFIRMATION_TEXT,
    SHORT_NOT_INCLUDED: SHORT_NOT_INCLUDED,
    FINANCE_DISCLAIMER: FINANCE_DISCLAIMER,
    financeOffer: financeOffer,
    monthlyPaymentCents: monthlyPaymentCents,
    financeLine: financeLine,
    financePartnerName: financePartnerName,
    monthlyLineOn: monthlyLineOn,
    monthlyLine: monthlyLine,
    monthlyNote: monthlyNote,
    SHORT_SUBJECT_TO_CONFIRMATION_TEXT: SHORT_SUBJECT_TO_CONFIRMATION_TEXT,
    SHORT_CHANGE_ORDER_TEXT: SHORT_CHANGE_ORDER_TEXT,
    resolveScopeLines: resolveScopeLines,
    resolveNotIncluded: resolveNotIncluded,
    VALLEY_TYPES: VALLEY_TYPES,
    ROOF_DETAIL_COLOR_MAX: ROOF_DETAIL_COLOR_MAX,
    cleanRoofDetails: cleanRoofDetails,
    roofDetailLines: roofDetailLines,
    contractColorLine: contractColorLine,
    roofDetailNames: roofDetailNames,
    roofDetailsForCrew: roofDetailsForCrew,
    roofDetailGaps: roofDetailGaps,
    roofQuantityText: roofQuantityText,
    itemizedQuantityNote: itemizedQuantityNote,
    laborOnMeasured: laborOnMeasured,
    squaresFromMeasurements: squaresFromMeasurements,
    isReportMeasured: isReportMeasured,
    oneLineScope: oneLineScope,
    sweepPasses: sweepPasses,
    changeOrderRates: changeOrderRates,
    changeOrderClause: changeOrderClause,
    insuranceAdditions: insuranceAdditions,
    dollarsToCents: dollarsToCents,
    centsToText: centsToText
  });
});
