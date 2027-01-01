/**
 * template-pricing-settings.js — Settings > Company Profile > Template Job
 * Pricing (Joe 2026-12-19). Dashboard-only. Loaded lazily from
 * tenant-account-ui.js like estimate-scope-settings.js, so the boot path does
 * not grow; saving skips these boxes if this file has not arrived yet.
 *
 *   companyProfile.pricing.smallRoofMinimum { underSq, amount }  (both or off)
 *   companyProfile.pricing.minHouseSq (2026-12-27): fewest squares billed on a
 *     house, waste included; a garage, shed or porch is billed at its own size
 *   companyProfile.pricing.wholeSquares (2026-12-31): true = a new roof's squares
 *     round up to a whole square, the house minimum above is not used and the
 *     total is not rounded. Saved estimates keep their own rule. The tick box is
 *     drawn here, so the page's HTML does not grow
 *   companyProfile.pricing.lowSlopeAllIn (2026-12-31): true = a two-ply low-slope
 *     roof is priced like the paper form: tear-off in the price, whole squares, one
 *     dumpster and delivery fee, exact total (job-templates.js). Drawn here too
 *   companyProfile.pricing.lowSlopePrices { sq, edgeLf, boot, setup, cleanup }
 *     (2026-12-31): dollars charged for that roof's lines, in place of the catalog
 *     prices. Read only while lowSlopeAllIn is on. Drawn here too
 *   companyProfile.pricing.bigRoofHaul { over25, over40 } (2026-12-31): dollars for
 *     the dumpster and delivery together on a job over 25 and over 40 squares, in
 *     place of the two flat fees (estimate-builder-v2.js). Drawn here too
 *   companyProfile.pricing.stateTax { OH, KY } (2026-12-31): sales tax by the
 *     job's state, decimals, ahead of the county rates. Drawn here too
 *   companyProfile.pricing.flashingEach (2026-12-31): true = chimney and skylight
 *     flashing on a roof package is charged for each one. Drawn here too
 *   companyProfile.pricing.lineItemRates { materialMarkupPct, overheadPct,
 *     profitPct } as fractions (estimate-builder-v2.js lineItemSettings)
 *   catalogCosts/{companyId}.crewDayRates { one, two, oneShort, twoShort }:
 *     COST data, in the private cost book (catalog-costs.js), never on paper
 *   catalogCosts/{companyId}.subRates (2026-12-25): what a hired crew is paid
 *     per line of the company's own sub agreement. Same private book. The boxes
 *     are drawn here, from the book's list, so the page's HTML does not grow
 *
 * Blank = off. No figure is built in. A value is written only when a box is
 * filled in, or to clear one that is set now, so a company that never touches
 * these stores nothing.
 */
(function () {
  'use strict';

  const SR = [['cp_pricing_smallRoof_underSq', 'underSq', 1, 1000], ['cp_pricing_smallRoof_amount', 'amount', 1, 1000000]];
  const LR = [['cp_pricing_lineItem_markupPct', 'materialMarkupPct'], ['cp_pricing_lineItem_overheadPct', 'overheadPct'], ['cp_pricing_lineItem_profitPct', 'profitPct']];
  const CREW = [['cp_crew_one', 'one'], ['cp_crew_two', 'two'], ['cp_crew_oneShort', 'oneShort'], ['cp_crew_twoShort', 'twoShort']];
  const box = (id) => document.getElementById(id);
  // A typed number from lo to hi, to the cent, else null (blank or out of range).
  function num(id, lo, hi) {
    const el = box(id);
    const raw = String((el && el.value) == null ? '' : el.value).trim();
    const n = Number(raw);
    return (raw !== '' && Number.isFinite(n) && n >= lo && n <= hi) ? Math.round(n * 100) / 100 : null;
  }
  const put = (id, v) => { const el = box(id); if (el) el.value = (v == null || !Number.isFinite(Number(v))) ? '' : v; };
  const pricingOf = (p) => (p && p.pricing) || {};
  function costBook() { const C = window.NBDCatalogCosts; return (C && typeof C.crewDayRates === 'function') ? C : null; }
  // The cost book rides the estimates bundle. With Settings opened first it was not on the page,
  // so the crew boxes showed blank and Save skipped them (2026-12-21). Load and read it here.
  const COST_BOOK_JS = 'js/catalog-costs.js?v=10';
  let bookReady = null;
  function ensureCostBook() {
    if (bookReady) return bookReady;
    bookReady = (async function () {
      try {
        const SL = window.ScriptLoader;
        if (!costBook() && SL && typeof SL.load === 'function') await SL.load(COST_BOOK_JS);
        const C = costBook();
        if (C && typeof C.hydrate === 'function') await C.hydrate();
      } catch (e) { /* handled below: no book */ }
      const C = costBook();
      if (!C) bookReady = null; // let the next fill or save try again
      return C;
    })();
    return bookReady;
  }
  // A crew box the user typed in since the last fill keeps what they typed.
  document.addEventListener('input', function (e) {
    const t = e.target;
    if (t && (CREW.some(([id]) => id === t.id) || /^cp_sub_/.test(t.id))) t.dataset.touched = '1';
  });
  const TAX = [['OH', 'Ohio'], ['KY', 'Kentucky']], taxBox = (k) => 'cp_pricing_stateTax_' + k;
  function drawTax() {
    const near = box('cp_pricing_minHouseSq'), row = near && near.closest && near.closest('.sf-row');
    if (!row || box(taxBox('OH'))) return;
    row.insertAdjacentHTML('afterend', '<div class="sf-row">' + TAX.map(([k, name]) => '<div class="sf"><label for="' + taxBox(k) + '">Sales tax on ' + name + ' jobs (%)</label>'
      + '<input type="number" id="' + taxBox(k) + '" min="0" max="25" step="any" placeholder="By county" inputmode="decimal"></div>').join('') + '</div>'
      + '<p class="meta-12-mb16">A rate here is used on every new estimate in that state, by the job\'s address, in place of the county rates. Blank = by county. Estimates already saved keep their tax.</p>');
  }
  // Yes-or-no rules, stored only once ticked: [box, pricing key, words].
  const TICKS = [
    ['cp_pricing_wholeSquares', 'wholeSquares', 'New roofs: round squares up to a whole square, do not use the fewest squares above, and do not round the total. '
      + 'The small-roof minimum price still applies. Estimates already saved keep their price.'],
    ['cp_pricing_lowSlopeAllIn', 'lowSlopeAllIn', 'New two-ply low-slope roofs: our price per square includes taking off the old roof, squares round up to a whole square, '
      + 'the dumpster and delivery cost the same as on a shingle roof, and the total is not rounded. Estimates already saved keep their price.'],
    ['cp_pricing_flashingEach', 'flashingEach', 'New roofs: charge chimney and skylight flashing for each one, not once. Their prices are with the add-on prices in the estimate settings. '
      + 'Estimates already saved keep one charge.']
  ];
  function drawTicks() {
    const near = box('cp_pricing_minHouseSq'), row = near && near.closest && near.closest('.sf-row');
    if (!row || box(TICKS[0][0])) return;
    row.insertAdjacentHTML('afterend', TICKS.map(([id, , words]) => '<p class="meta-12-mb16"><label for="' + id + '"><input type="checkbox" id="' + id + '"> ' + words + '</label></p>').join(''));
  }
  const HAUL = [['cp_pricing_bigRoofHaul_over25', 'over25', 'over 25 squares'], ['cp_pricing_bigRoofHaul_over40', 'over40', 'over 40 squares']];
  function drawHaul() {
    const near = box('cp_pricing_minHouseSq'), row = near && near.closest && near.closest('.sf-row');
    if (!row || box(HAUL[0][0])) return;
    row.insertAdjacentHTML('afterend', '<div class="sf-row">' + HAUL.map(([id, , words]) => '<div class="sf"><label for="' + id + '">Dumpster and delivery, ' + words + ' ($)</label>'
      + '<input type="number" id="' + id + '" min="0" step="any" placeholder="Flat fees" inputmode="decimal"></div>').join('') + '</div>'
      + '<p class="meta-12-mb16">One price for the whole job, by its total squares. Blank = your flat dump fee and delivery fee. Estimates already saved keep their price.</p>');
  }
  const LOW = [['sq', 'per square'], ['edgeLf', 'edge metal, per foot'], ['boot', 'each pipe boot'], ['setup', 'setup'], ['cleanup', 'cleanup']], lowBox = (k) => 'cp_pricing_lowSlope_' + k;
  function drawLow() {
    const near = box('cp_pricing_lowSlopeAllIn'), row = near && near.closest && near.closest('p');
    if (!row || box(lowBox('sq'))) return;
    row.insertAdjacentHTML('afterend', '<div class="sf-row">' + LOW.map(([k, words]) => '<div class="sf"><label for="' + lowBox(k) + '">Two-ply low-slope: ' + words + ' ($)</label>'
      + '<input type="number" id="' + lowBox(k) + '" min="0" step="any" placeholder="Catalog price" inputmode="decimal"></div>').join('') + '</div>'
      + '<p class="meta-12-mb16">What the customer pays, before tax, on a new low-slope roof while the box above is ticked. Cleanup covers the final cleanup and the nail sweep. Blank = your catalog price. Estimates already saved keep their price.</p>');
  }
  const subLines = (C) => (C && C.SUB_RATE_LINES) || [];
  const subBox = (k) => 'cp_sub_' + k;
  function drawSub(C) {
    const first = box(CREW[0][0]), row = first && first.closest && first.closest('.sf-row');
    if (!row || !subLines(C).length || box(subBox('base'))) return;
    const cell = (l) => '<div class="sf"><label for="' + subBox(l[0]) + '">' + l[1] + ' ($/' + l[2] + ')</label>'
      + '<input type="number" id="' + subBox(l[0]) + '" min="0" step="any" placeholder="Not set" inputmode="decimal"></div>';
    const h = '<p class="meta-12-mb16">Hired crew, flat rates. Copy them from your sub agreement. Leave a line blank if you do not use it.</p>'
      + '<div class="sf-row">' + subLines(C).map(cell).join('') + '</div>';
    row.insertAdjacentHTML('afterend', h);
  }
  function fillCrew(C) {
    drawSub(C);
    const sr = (C && C.subRates && C.subRates()) || {};
    subLines(C).forEach(([k]) => { const el = box(subBox(k)); if (el && !el.dataset.touched) put(el.id, sr[k]); });
    const cr = (C && C.crewDayRates()) || {};
    CREW.forEach(([id, k]) => { const el = box(id); if (el && !el.dataset.touched) put(id, cr[k]); });
  }

  window._templatePricingFill = function (profile) {
    const pr = pricingOf(profile);
    const sr = pr.smallRoofMinimum || {};
    SR.forEach(([id, k]) => put(id, sr[k]));
    put('cp_pricing_minHouseSq', pr.minHouseSq);
    drawHaul();
    HAUL.forEach(([id, k]) => put(id, (pr.bigRoofHaul || {})[k]));
    drawTicks();
    TICKS.forEach(([id, k]) => { if (box(id)) box(id).checked = pr[k] === true; });
    drawLow();
    LOW.forEach(([k]) => put(lowBox(k), (pr.lowSlopePrices || {})[k]));
    drawTax();
    TAX.forEach(([k]) => { const r = (pr.stateTax || {})[k]; put(taxBox(k), r == null ? null : Math.round(Number(r) * 100000) / 1000); });
    const lr = pr.lineItemRates || {};
    LR.forEach(([id, k]) => put(id, lr[k] == null ? null : Math.round(Number(lr[k]) * 10000) / 100));
    CREW.map(([id]) => id).concat(subLines(costBook()).map(([k]) => subBox(k))).forEach((id) => { const el = box(id); if (el) delete el.dataset.touched; });
    fillCrew(costBook());
    ensureCostBook().then(fillCrew);
  };

  // -> the companyProfile.pricing keys to merge into this save ({} when none changed).
  window._templatePricingRead = function () {
    const out = {};
    if (!box(SR[0][0])) return out;
    const now = pricingOf(window._companyProfile);
    const v = SR.map(([id, , lo, hi]) => num(id, lo, hi));
    const on = v[0] !== null && v[1] !== null;
    if (on || now.smallRoofMinimum) out.smallRoofMinimum = { underSq: on ? v[0] : null, amount: on ? v[1] : null };
    const sq = box('cp_pricing_minHouseSq') ? num('cp_pricing_minHouseSq', 1, 1000) : null;
    if (sq !== null || now.minHouseSq) out.minHouseSq = sq;
    TICKS.forEach(([id, k]) => { const el = box(id); if (el && (el.checked || now[k])) out[k] = !!el.checked; });
    const bh = {};
    HAUL.forEach(([id, k]) => { bh[k] = box(id) ? num(id, 1, 100000) : null; });
    if (box(HAUL[0][0]) && (now.bigRoofHaul || HAUL.some(([, k]) => bh[k] !== null))) out.bigRoofHaul = bh;
    if (box(lowBox('sq'))) {
      const lp = {};
      LOW.forEach(([k]) => { lp[k] = num(lowBox(k), 0.01, 100000); });
      if (now.lowSlopePrices || LOW.some(([k]) => lp[k] !== null)) out.lowSlopePrices = lp;
    }
    if (box(taxBox('OH'))) {
      const st = {};
      TAX.forEach(([k]) => { const p = num(taxBox(k), 0, 25); st[k] = p === null ? null : Math.round(p * 1000) / 100000; });
      if (now.stateTax || TAX.some(([k]) => st[k] !== null)) out.stateTax = st;
    }
    const lr = {};
    LR.forEach(([id, k]) => { const p = num(id, 0, 500); lr[k] = p === null ? null : Math.round(p * 100) / 10000; });
    if (Object.keys(lr).some((k) => lr[k] !== null) || now.lineItemRates) out.lineItemRates = lr;
    return out;
  };

  // Writes the crew boxes that differ from the cost book. Resolves null (nothing
  // to write), true (saved) or false (refused: only an owner or admin may).
  window._templatePricingSaveCrew = async function () {
    if (!box(CREW[0][0])) return null;
    const C = await ensureCostBook();
    if (!C || typeof C.recordCrewDayRates !== 'function') {
      if (CREW.some(([id]) => num(id, 0.01, 100000) !== null) && typeof window.showToast === 'function') {
        window.showToast('Crew day rates not saved: the price book did not load. Press Save again.', 'warning');
      }
      return null;
    }
    const cur = C.crewDayRates() || {};
    const changed = {};
    CREW.forEach(([id, k]) => {
      const next = num(id, 0.01, 100000);
      if (next !== (cur[k] != null ? cur[k] : null)) changed[k] = next;
    });
    const crewSaved = Object.keys(changed).length ? await C.recordCrewDayRates(changed) : null;
    const subNow = (C.subRates && C.subRates()) || {}, subChanged = {};
    subLines(C).forEach(([k]) => {
      if (!box(subBox(k))) return;
      const next = num(subBox(k), 0.01, 100000);
      if (next !== (subNow[k] != null ? subNow[k] : null)) subChanged[k] = next;
    });
    const subSaved = Object.keys(subChanged).length ? await C.recordSubRates(subChanged) : null;
    return (crewSaved === false || subSaved === false) ? false : (crewSaved || subSaved);
  };

  // The form may have been filled before this file arrived: show the stored values now.
  try { window._templatePricingFill(window._companyProfile); } catch (e) { /* the next form fill does it */ }
})();
