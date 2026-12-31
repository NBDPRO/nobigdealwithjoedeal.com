// ============================================================
// NBD Pro — Estimate V2 Builder UI
//
// Full-screen modal that wires the 3-catalog linked engine to
// a working user interface:
//
//   1. Measurement inputs (left column)
//   2. Mode toggle: Per-SQ | Line-Item
//   3. Line item picker with search + category filters (middle)
//   4. Selected scope panel with live quantity recalc (right)
//   5. Running grand total at bottom
//   6. Three export buttons: Insurance Scope | Retail Quote | Internal
//
// Triggered by window.openEstimateV2Builder() from dashboard.
// Self-contained — creates its own DOM when first opened.
// ============================================================

(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  // ─── Tenant identity on customer-facing estimates ────────────────────
  //
  // These were hardcoded `preparedBy: 'Joe Deal'` and `number: 'NBD-V2-' + …`.
  // Both reach paper a homeowner signs: formatEstimate() renders "Scope
  // Prepared By" into the retail quote — the paper a homeowner signs (the
  // e-sign path was a BoldSign send of that HTML until 2026-10-04) — so the
  // executed instrument named the wrong contracting party. estimate-finalization.js already HAS the correct
  // non-NBD gate; it just never fired, because `est.preparedBy` was always
  // truthy and short-circuited it.
  //
  // Same shape as email_system.js _brandFields(): resolve once, and never use
  // an NBD literal as a `||` fallback — _resolveBrand() blanks unset tenant
  // fields to '', so `x || 'Joe Deal'` re-injects the owner's identity exactly
  // where a tenant left something empty.
  function _v2Brand() {
    let b = null;
    try { if (typeof window._brand === 'function') b = window._brand() || null; } catch (e) { b = null; }
    const isNbd = !b || (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions';
    return { b: b || {}, isNbd };
  }
  function _v2PreparedBy() {
    const { isNbd } = _v2Brand();
    // NBD keeps its exact literal (byte-identical output for the owner).
    if (isNbd) return 'Joe Deal';
    // A tenant signs their own paper: the logged-in rep, else nothing. Never
    // a fallback to the owner's name.
    return (window._user && (window._user.displayName || window._user.email)) || '';
  }
  // Customer-facing tier name (GBB audit, 2026-09-09). The internal
  // good/better/best keys never change — this is display-only, for the
  // homeowner presentation mode and the retail-quote PDF, both of which a
  // customer actually reads. Single source: estimate-config.js.
  function _v2TierLabel(key) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    if (cfg && typeof cfg.tierLabel === 'function') return cfg.tierLabel(key);
    return ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' })[key] || key;
  }
  // Five tiers, cheapest first (estimate-config.js TIER_ORDER, 2026-10-02).
  function _v2Tiers() {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    return (cfg && Array.isArray(cfg.TIER_ORDER)) ? cfg.TIER_ORDER.slice() : ['economy', 'good', 'better', 'best', 'beyond'];
  }
  function _v2TierBtnId(t) { return 'v2tier' + t.charAt(0).toUpperCase() + t.slice(1); }
  // Catalog items currently in scope (for the shingle rules).
  function _v2ScopeItems() {
    const cat = window.NBD_XACT_CATALOG;
    if (!cat || typeof cat.find !== 'function') return [];
    return (state.scope || []).map(x => cat.find(x.code)).filter(Boolean);
  }
  // Shingle rules (Jo, 2026-10-02): Beyond is TAMKO HailGuard ONLY; Economy
  // never a 3-tab. On a switch INTO one of those tiers the scope's shingle
  // lines are swapped to the allowed one (and the rep is told), so the lock
  // can never be met by leaving a wrong shingle in place.
  // Economy also drops HailGuard (it IS the Beyond product — an Economy
  // quote listing it would contradict its own price); any other
  // architectural is Jo's pick and stays.
  // Leaving Beyond (Grok QA 2026-12-20): Beyond → Good / Better kept the
  // Beyond shingle (HailGuard) in scope, flagged as the wrong tier, and it
  // printed on the customer's quote. Good and Better now swap it back: to the
  // shingle the rep had before Beyond swapped it (state._shingleBeforeBeyond)
  // when that one fits the tier, else the tier's TAMKO line. Best keeps
  // HailGuard (it is a Best-tier product in the catalog).
  const _V2_TIER_SWAP = {
    beyond: { to: 'RFG 240-TAMKO-HAIL', when: () => true },
    economy: { to: 'RFG 240-TAMKO-HERITAGE', when: (it) => it.sub === 'shingles-3tab' || it.code === 'RFG 240-TAMKO-HAIL' },
    good: { to: 'RFG 240-TAMKO-HERITAGE', when: (it) => it.code === 'RFG 240-TAMKO-HAIL', back: true },
    better: { to: 'RFG 240-TAMKO-TITAN', when: (it) => it.code === 'RFG 240-TAMKO-HAIL', back: true },
  };
  // The code a swap lands on: for a swap back out of Beyond, the rep's own
  // pre-Beyond shingle when it is still in the catalog, fits this tier and
  // passes the tier lock; otherwise the table's default.
  function _v2SwapTarget(tier, swap) {
    const prev = swap.back ? state._shingleBeforeBeyond : null;
    if (!prev || prev === 'RFG 240-TAMKO-HAIL') return swap.to;
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const cat = window.NBD_XACT_CATALOG;
    const it = cat && typeof cat.find === 'function' ? cat.find(prev) : null;
    if (!it || !cfg || !cfg.isShingleItem(it)) return swap.to;
    const want = typeof cfg.productTier === 'function' ? cfg.productTier(tier) : tier;
    if (it.tier && it.tier !== 'any' && it.tier !== want) return swap.to;
    if (typeof cfg.checkTierShingles === 'function' && !cfg.checkTierShingles(tier, [it]).ok) return swap.to;
    return prev;
  }
  // A swap that lands on a code the scope already has leaves one line; lines SAVED
  // with the same code both stay (roof-systems.js dropCollided).
  function _dropCollided(before, after) {
    const rs = window.NBDRoofSystems;
    return rs && rs.dropCollided ? rs.dropCollided(before, after) : after;
  }
  // A quote can hold the same code twice (two jobs, or a garage beside the house).
  // Each line has its own key: the code, then CODE~2, CODE~3 in scope order. The
  // engine keeps that order, so a drawn or saved line finds its own entry.
  function _lineKeys(list) {
    const n = {};
    return (list || []).map((x) => { const c = String((x && x.code) || ''); n[c] = (n[c] || 0) + 1; return n[c] > 1 ? c + '~' + n[c] : c; });
  }
  function _entryOf(key, scope) {
    const list = scope || state.scope || [];
    return list[_lineKeys(list).indexOf(key)];
  }
  function _v2EnforceTierShingles(tier) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const swap = _V2_TIER_SWAP[tier];
    if (!swap || !cfg || typeof cfg.isShingleItem !== 'function') return 0;
    const cat = window.NBD_XACT_CATALOG;
    const to = _v2SwapTarget(tier, swap);
    if (!cat || typeof cat.find !== 'function' || !cat.find(to)) return 0;
    let swapped = 0;
    let fromCode = null;
    const before = state.scope || [];
    const after = before.map(x => {
      const it = cat.find(x.code);
      if (!it || !cfg.isShingleItem(it) || it.code === to || !swap.when(it)) return x;
      swapped++;
      if (!fromCode) fromCode = it.code;
      // The saved cost basis was the OLD shingle's (a reopened estimate pins
      // each line to what it was quoted at, withSavedCost): carried onto the
      // new code it priced HailGuard at the old shingle's cost (J-006 sweep,
      // SWP-003). The swapped line prices from the catalog.
      const n = Object.assign({}, x, { code: to });
      delete n.savedCost;
      return n;
    });
    if (swapped) state.scope = _dropCollided(before, after);
    if (swapped && tier === 'beyond') state._shingleBeforeBeyond = fromCode;
    if (swapped && typeof window.showToast === 'function') {
      const toItem = cat.find(to);
      window.showToast(tier === 'beyond'
        ? 'Beyond is TAMKO HailGuard only — the shingle line was switched to HailGuard.'
        : swap.back
          ? 'HailGuard is the Beyond shingle — the shingle line was switched to ' + ((toItem && toItem.name) || to) + '.'
          : 'Economy never uses a 3-tab — the shingle line was switched to TAMKO Heritage.', 'info');
    }
    return swapped;
  }
  // Tier parts in Line-item mode (Joe, 2026-12-21, J-006 SWP-003: "Swap the
  // parts"). A line-item scope priced the same at Economy, Good, Better and
  // Best, because every catalog line carries its own cost and the tier never
  // reached it. Each tier now swaps in its own component lines, taken code
  // for code from the roof-system job templates (jt_fr_asphalt_good /
  // _better / _best, jt_fr_tamko_hailguard), so no new prices: Economy uses
  // Good's (there is no Economy template). Shingles are NOT here: the Beyond
  // and Economy shingle locks above stay the only shingle rule, and any other
  // architectural is Jo's pick (2026-10-02). Only a line already on one of
  // these slots' codes is swapped, so a rep's other brand pick stays; lines
  // are never added or removed. Cash and Line-item only: insurance prices
  // by line on purpose, and Per-SQ prices from the tier rates.
  const _V2_TIER_PARTS = [
    // slot          economy / good           better             best               beyond
    // The first four and the nails: roof-systems.js answers first (GAF and TAMKO parts).
    { economy: 'RFG SYN',      good: 'RFG SYN',      better: 'RFG SYN',      best: 'RFG SYN-P',       beyond: 'RFG SYN-TAMKO' },
    { economy: 'RFG IWS',      good: 'RFG IWS',      better: 'RFG IWS',      best: 'RFG IWS-HT',      beyond: 'RFG IWS-TAMKO' },
    { economy: 'RFG STRT',     good: 'RFG STRT',     better: 'RFG STRT',     best: 'RFG STRT-PS',     beyond: 'RFG STRT-TAMKO' },
    { economy: 'RFG RIDG',     good: 'RFG RIDG',     better: 'RFG RIDG-ARC', best: 'RFG RIDG-PRE',    beyond: 'RFG RIDG-TAMKO' },
    { economy: 'RFG VLY-CLS',  good: 'RFG VLY-CLS',  better: 'RFG VLY-W',    best: 'RFG VLY-OPN',     beyond: 'RFG VLY-W' },
    { economy: 'RFG PIPE-STD', good: 'RFG PIPE-STD', better: 'RFG PIPE-LD',  best: 'RFG PIPE-LD',     beyond: 'RFG PIPE-LD' },
    { economy: 'RFG RIDG-VNT', good: 'RFG RIDG-VNT', better: 'RFG RIDG-VNT', best: 'RFG RIDG-VNT-PR', beyond: 'RFG RIDG-VNT-PR' },
    { economy: 'RFG NAIL-C',   good: 'RFG NAIL-C',   better: 'RFG NAIL-C',   best: 'RFG NAIL-R',      beyond: 'RFG NAIL-LUMA' },
  ];
  const VALLEY_METAL = /^RFG VLY-(W|OPN)$/;
  function _v2TierPartsApply() {
    return (state.mode === 'line-item' || state.modeForced === true) && state.jobMode !== 'insurance';
  }
  // The scope with each slot line on `tier`'s code. Pure: returns the same
  // array when nothing changes. A swapped line drops its saved cost basis
  // (it was the old part's) and prices from the catalog.
  function _v2TierScope(scope, tier) {
    const list = scope || [];
    // The lineup file owns the maker's parts and the nails; the table above
    // keeps the slots that are the same whoever makes the shingle.
    const rs = window.NBDRoofSystems;
    if (rs) return _v2PlainSlots(rs.applyToScope(list, tier, rs.brandOf(list), { shingle: false }), tier);
    return _v2PlainSlots(list, tier);
  }
  function _v2PlainSlots(list, tier) {
    const rs = window.NBDRoofSystems;
    const cat = window.NBD_XACT_CATALOG;
    if (!list.length || !cat || typeof cat.find !== 'function') return list;
    let changed = false;
    const out = list.map((x) => {
      const slot = x && !(rs && rs.slotOf(x.code)) && _V2_TIER_PARTS.find((sl) => Object.keys(sl).some((t) => sl[t] === x.code));
      const to = slot && slot[tier];
      if (!to || to === x.code || !cat.find(to)) return x;
      // Valleys picked as another style: a tier's parts never bring valley metal back.
      if (VALLEY_METAL.test(to) && !VALLEY_METAL.test(x.code) && _valleyMetalUnpicked()) return x;
      changed = true;
      const n = Object.assign({}, x, { code: to });
      delete n.savedCost;
      return n;
    });
    return changed ? _dropCollided(list, out) : list;
  }
  // For a price at another tier (the tier cards, the deal room, the stored
  // tierRows): that tier's parts, or the scope as it stands for the current one.
  function _v2ScopeForTier(scope, tier) {
    return (_v2TierPartsApply() && tier !== state.tier) ? _v2VentScope(_v2TierScope(_v2LineupScope(scope, tier), tier), tier, state.tier) : scope;
  }
  // Joe's vents for the tier (roof-systems.js). Insurance keeps the vents the
  // scope lists: the claim pays for what is on the house.
  function _v2VentScope(scope, tier, from) {
    const rs = window.NBDRoofSystems;
    if (!rs || state.jobMode === 'insurance') return scope;
    return rs.ventPlan(scope, tier, { fill: from === 'economy' && state.workKind !== 'repair' });
  }
  // GAF or TAMKO (Joe, 2026-12-22). The maker is read off the shingle on the
  // scope; state.roofBrand only remembers it where the shingle can't say
  // (nothing picked yet, Economy, Beyond).
  function _v2RoofBrand(scope) {
    const rs = window.NBDRoofSystems;
    if (!rs) return null;
    const own = rs.shingleOf(scope || state.scope);
    if (!own) return state.roofBrand || 'gaf';
    if (state.roofBrand && (state.tier === 'economy' || state.tier === 'beyond')) return state.roofBrand;
    return rs.brandOf(scope || state.scope);
  }
  // The scope with its shingle on this maker's line for the tier. Only a
  // shingle that is in the lineup, or a retired GAF line, moves: any other
  // shingle is the rep's pick (Jo, 2026-10-02) and stays. NBD only — another
  // company sets its own lineup.
  function _v2LineupScope(scope, tier) {
    const rs = window.NBDRoofSystems;
    const own = rs && rs.isPlatform() ? rs.shingleOf(scope) : null;
    if (!own || !(rs.inLineup(own) || !rs.offered(own))) return scope;
    const to = rs.codeFor('shingle', tier, _v2RoofBrand(scope));
    if (!to || to === own) return scope;
    return scope.map((x) => {
      if (x.code !== own) return x;
      const n = Object.assign({}, x, { code: to });
      delete n.savedCost;
      return n;
    });
  }
  // Whose lines the other package cards show when this job's own shingle can't
  // say: Economy (unnamed; GAF unless the rep picked TAMKO) and Beyond.
  function _v2OtherCardsBrand(tier) {
    return tier === 'economy' ? (state.roofBrand || 'gaf') : tier === 'beyond' ? (state.roofBrand || 'tamko') : null;
  }
  // The GAF / TAMKO buttons: that maker's shingle and parts for the tier.
  function setRoofBrand(brand) {
    const rs = window.NBDRoofSystems;
    if (!rs || !rs.SYSTEMS[brand]) return;
    state.roofBrand = brand;
    // A Class 4 shingle on a Preferred job (the hail preset) moves to the other maker's Class 4.
    const next = rs.applyToScope(state.scope, rs.tierOfShingle(rs.shingleOf(state.scope), state.tier), brand);
    if (next !== state.scope) { state.scope = next; state._reopenedClean = false; }
    if (state.jobMode === 'insurance') _syncMakerWarranty();
    render();
    saveDraftDebounced();
  }
  // Changing the maker takes the GAF warranty registration cost off a roof that is
  // no longer GAF's, and puts it back with GAF (roof-systems.js insuranceLineCode).
  function _syncMakerWarranty() {
    const rs = window.NBDRoofSystems;
    let changed = false;
    const next = (state.scope || []).map((x) => {
      const was = x.warrantyLine || x.code;
      const to = was === 'LAB JSP-SYS' ? rs.insuranceLineCode(was, state.scope, state.tier) : x.code;
      if (to === x.code) return x;
      changed = true;
      const n = Object.assign({}, x, { code: to, warrantyLine: was });
      delete n.savedCost;
      return n;
    });
    if (changed) { state.scope = next; state._reopenedClean = false; }
  }
  function _v2PaintRoofBrand() {
    const rs = window.NBDRoofSystems;
    const wrap = document.getElementById('v2brandTabs');
    if (!rs || !wrap) return;
    const on = _v2RoofBrand();
    wrap.querySelectorAll('button').forEach((b) => {
      const active = b.dataset.arg === on;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    const note = document.getElementById('v2brandNote');
    if (note) note.textContent = state.tier === 'beyond' ? 'Beyond is TAMKO HailGuard only.' : state.tier === 'economy' ? 'Economy names no shingle line.' : '';
  }
  // Would _v2EnforceTierShingles(tier) change a scope line? Same test, no
  // change made (Call to Close P1: a call's tier never sets the scope).
  function _v2TierWouldSwap(tier) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const swap = _V2_TIER_SWAP[tier];
    if (!swap || !cfg || typeof cfg.isShingleItem !== 'function') return false;
    const cat = window.NBD_XACT_CATALOG;
    const to = _v2SwapTarget(tier, swap);
    if (!cat || typeof cat.find !== 'function' || !cat.find(to)) return false;
    return (state.scope || []).some(x => {
      const it = cat.find(x.code);
      return !!it && cfg.isShingleItem(it) && it.code !== to && swap.when(it);
    });
  }
  function _nbdTenantTodayYmd() {
    // "Today" on the company's clock (Grok QA 2026-12-20): a device set to
    // another zone (or a UTC slice after 7 PM ET) dated forms a day off.
    try {
      var J = window.NBDJurisdiction;
      var tz = J && typeof J.resolveTimeZone === 'function'
        ? J.resolveTimeZone(typeof window._legal === 'function' ? window._legal() : (window._companyProfile || {})) : null;
      if (tz) return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (_) { /* fall back to the device's own day */ }
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // Tier-appropriateness signal (GBB backlog, 2026-09-17). Every catalog
  // entry in estimate-catalog-xactimate.js already self-declares a tier
  // (good/better/best/any) but nothing in the real add-to-scope path ever
  // compared it against the job's own state.tier — a rep could add ANY
  // item to a job of ANY tier with zero feedback, which is exactly the
  // "tier at random" complaint the GBB source-of-truth fix (PR #1615) only
  // half-solved (that fix pointed the PRINTED tier at the real estimate;
  // it did nothing about the MATERIALS under it). 'any' items (underlayment,
  // flashing, permits, etc.) are tier-neutral by design and never flag.
  // Internal, rep-only labels here — _v2TierLabel() above is the CUSTOMER-
  // facing name and would be a confusing mismatch against the raw
  // good/better/best language the tier picker itself uses.
  function _v2TierMismatch(itemTier) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const jobTier = (cfg && typeof cfg.productTier === 'function') ? cfg.productTier(state.tier) : state.tier;
    return !!itemTier && itemTier !== 'any' && itemTier !== jobTier;
  }
  function _v2TierBadgeHtml(itemTier) {
    if (!itemTier || itemTier === 'any') return '';
    const mismatch = _v2TierMismatch(itemTier);
    const cls = 'tier-pill' + (mismatch ? ' mismatch' : '');
    const title = mismatch ? ' title="This job is priced ' + state.tier + ' tier"' : '';
    return '<span class="' + cls + '"' + title + '>' + itemTier + '</span>';
  }
  // ASYNC since 2026-09-06. The old comment here claimed _custIdPrefix()
  // "already returns 'NBD' for the platform tenant and a derived prefix for
  // everyone else" — true only AFTER company-profile hydration. Read
  // synchronously it answers 'NBD' for EVERY tenant, so this estimate number
  // went out NBD-branded on another contractor's document. The resolver gates
  // on hydration and on platform identity, and never returns blank: a minted
  // identifier cannot carry an orphan leading dash.
  // Await company-profile hydration once, so the SYNCHRONOUS formatters in
  // estimate-finalization.js read a real tenant brand rather than the NBD
  // defaults company-profile.js:276 seeds at parse time. Never blocks the rep:
  // a hydration failure falls through and renders with whatever brand exists.
  async function _awaitBrandHydration() {
    try {
      if (window._companyProfileLoaded !== true && typeof window._loadCompanyProfile === 'function') {
        await window._loadCompanyProfile();
      }
    } catch (_) { /* render with what we have */ }
  }

  // CRM-046 (2026-12-14): the one valid-through value. setYmd is the rep's
  // date ('YYYY-MM-DD') or blank; fromYmd is the estimate date. Blank keeps
  // today's rule (30 days from the estimate date). The save payload, the
  // customer record and the server PDF (terms.validityDays / validUntil) all
  // read this, so they cannot disagree.
  const V2_MAX_TERM_DAYS = 365;   // a quote is good for a year at most (Joe, 2026-12-29); functions/esign-logic.js has the same
  // The box's own hint in ensureModal, put back once the day is fine.
  const V2_TERM_HINT = 'Blank = 30 days from the estimate date. A year from now at most.';
  /** What the "valid through" box does with what was typed: { day: 'YYYY-MM-DD' or '', hint }. Over a year away is not taken. */
  function _v2TypedDay(v) {
    const t = _v2ValidThrough(v);
    if (!t.set) return { day: '', hint: V2_TERM_HINT };
    return t.days > V2_MAX_TERM_DAYS
      ? { day: '', hint: 'Pick a date no more than a year from now. Until you do, this estimate is good for 30 days.' }
      : { day: t.ymd, hint: V2_TERM_HINT };
  }
  /** Why an estimate good for that long is not printed for a customer; '' when it is fine. */
  function _v2TermProblem(term) {
    if (term.days < 1) return 'This estimate\'s valid-through date has passed. Pick a later date (or clear it for 30 days) before you print it.';
    return term.days > V2_MAX_TERM_DAYS ? 'Pick a valid-through date no more than a year from now (or clear it for 30 days) before you print it.' : '';
  }
  function _v2ValidThrough(setYmd, fromYmd) {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const utc = (y) => Date.UTC(+y.slice(0, 4), +y.slice(5, 7) - 1, +y.slice(8, 10));
    const from = re.test(fromYmd || '') ? fromYmd
      : new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const set = re.test(setYmd || '');
    const ymd = set ? setYmd : new Date(utc(from) + 30 * 86400000).toISOString().slice(0, 10);
    return {
      ymd,
      set,
      days: Math.round((utc(ymd) - utc(from)) / 86400000),
      label: new Date(utc(ymd)).toLocaleDateString('en-US',
        { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
    };
  }

  async function _v2EstNumber(suffix) {
    const prefix = window._tenantIdPrefix ? await window._tenantIdPrefix() : 'CUS';
    return prefix + '-V2-' + suffix;
  }
  // One number for one estimate (2026-12-31). Every preview used to make a new
  // one, so two copies of the same quote never had the same number. Made on the
  // first preview or save, saved with the estimate, new on a copy.
  async function _estimateNumber() {
    if (!state.estimateNumber) {
      const made = await _v2EstNumber(Date.now());
      state.estimateNumber = state.estimateNumber || made;   // two at once: the first one stands
      saveDraftDebounced();
    }
    return state.estimateNumber;
  }
  // A saved estimate's own number. One saved before it had one goes by the start
  // of its id, as its contract and the customer page's PDF already do.
  function _numberOfDoc(doc) {
    const d = doc || {};
    return String(d.estimateNumber || d.number || '').trim() || String(d.id || '').slice(0, 8).toUpperCase();
  }

  // Session state
  const state = {
    mode: 'line-item',        // 'line-item' | 'per-sq'
    tier: 'better',
    jobMode: 'insurance',     // 'insurance' | 'cash'
    // Neutral default (first-run audit 2026-07-28): '' = "Other / My county".
    // The engines already fail safe on a blank county (DEFAULT_PERMIT_COST
    // $150 + 7% fallback tax), so a tenant outside the 7 listed OH/KY
    // counties never gets silently taxed/permitted as Hamilton County, OH.
    county: '',
    measurements: {
      rawSqft: 0, pitch: 6, waste: 1.15,   // default 6/12 (non-steep) so the steep adder is opt-in, not auto-applied
      ridgeLf: 0, eaveLf: 0, rakeLf: 0, hipLf: 0, valleyLf: 0, wallLf: 0,
      pipes: 0, chimneys: 0, skylights: 0, stories: 1,
      tearOffLayers: 1, deckReplacePct: 0.15, cutUpRoof: false,
      // Wave 143: per-SQ mode add-ons. The engine
      // (estimate-builder-v2.js calculatePerSq) reads these directly.
      // hasChimneyFlash / hasSkylightFlash gate the $425/$350
      // flat add-ons (config-locked); valleyMetalLf and guttersLf
      // multiply by $8.50/LF. Previously had no UI controls so the
      // rep couldn't enable them in per-SQ mode at all.
      hasChimneyFlash: false,
      chimneyLarge: false,
      smallBuilding: false,
      hasSkylightFlash: false,
      valleyMetalLf: 0,
      guttersLf: 0,
      accessLevel: 'standard'   // 'standard' | 'moderate' | 'difficult' (per-SQ access tier)
    },
    scope: [],                // Array of { code, overrides } entries
    roofBrand: null,          // 'gaf' | 'tamko' picked; the scope's shingle wins (_v2RoofBrand)
    // Photo embeds: photos SELECTED to ride this estimate ({id, url}),
    // rendered in presentation mode, the doc formats, the preview sheet,
    // and the homeowner share view. _leadPhotos is the pick-from cache
    // (the linked lead's photo docs), loaded lazily per open.
    photos: [],
    _leadPhotos: null,
    customer: { name: '', address: '', phone: '', email: '' },
    // deductible null = not entered (2026-09-25). It was a $2,500
    // placeholder; once the deposit rule made the deductible the insurance
    // deposit, that placeholder would have printed "Your $2,500 deductible is
    // due at signing" on a homeowner's quote nobody had entered a deductible
    // for. Unset, the paperwork says the deductible is due without a number
    // and the builder warns the rep.
    claim: { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' },
    // Ohio ORC 4722.04 payment-terms inputs (2026-10-11, deposit-rule.js):
    // the special-order, non-returnable materials amount (dollars, as priced on
    // this estimate; null = none) and the construction-loan flag (the cap is
    // not applied). Saved with the estimate; the rule reads them from here.
    specialOrderAmount: null,
    constructionLoan: false,
    // CRM-046 (2026-12-14): the date this estimate's price holds through,
    // 'YYYY-MM-DD' or '' (blank = 30 days from the estimate date). Saved on
    // the estimate doc as validThrough; the PDF prints from the same value.
    validThrough: '',
    // Roof details (2026-12-28): how the valleys are done, the pipe boot color
    // and the drip edge color. '' = not picked: no line on the quote, and a
    // reminder on this screen (estimate-scope-standard.js). They price nothing.
    roofDetails: { valley: '', boot: '', drip: '' },
    // The note to the homeowner a person approved (2026-12-29): { text, key, who }, or null. _coverNoteText says when it prints.
    coverNote: null,
    // What the homeowner sees on each line (2026-12-29, estimate-line-view.js): { qty, unit, line, section }, false =
    // the papers as they always print, null = nobody has picked (a new estimate then starts from the company's own picks).
    lineView: null,
    // Game plan row 20 (2026-12-17): two per-estimate choices, both OFF by
    // default so no saved estimate's total moves. ohpInPrices carries the
    // Overhead & Profit in the line prices (same total, no O&P line on the
    // customer copies); noSalesTax prices this estimate with no sales tax
    // (the total drops by the tax). Saved with the estimate and reopened.
    ohpInPrices: false,
    noSalesTax: false,
    // Does this job's town need a permit? Answered on the job template screen
    // (2026-12-26); false takes the permit out of the per-square price.
    permitNeeded: null,
    searchFilter: '',
    categoryFilter: 'all',
    // Per-job minimum-charge floor. null means "use engine default"
    // ($2500). Presets can override this — e.g. Shingle Patch sets
    // it to $500 so tiny jobs don't get bumped to the full-job floor.
    minJobCharge: null,
    // Pass-through line items appended to the final estimate after
    // the engine runs. Used for things the catalog can't express:
    // aerial measurement reports, e-sign fees, etc. Each entry is
    // { code, desc, amount, source }. Rendered as a removable chip
    // in the scope pane and included verbatim in the retail quote.
    passThru: [],
    // Custom lines (J-021, NBD-9417 live test, 2026-12-14): the rep's own
    // words at one flat price. A base line is a passThru entry with
    // source 'custom' (code 'SVC CUSTOM-<n>'), so it saves, reopens and
    // prints like any flat fee. An OPTIONAL add-on lives here instead: listed
    // with its price, never in the total ({ code, desc, amount }).
    // Options (2026-12-26): "Option 1 or Option 2", the customer has one. Every
    // option carries `option: <n>`; the picked one is an ordinary base line in
    // passThru, the others wait here. A flat line may also carry `cost`: what
    // it costs the company, for the margin only (saved as lineCosts, on no paper).
    optionalLines: [],
    // Overhead & profit, per estimate. null = as before (the shop's O&P
    // rates); false = no O&P (the "No overhead & profit" box); true = on. The
    // first custom line on a NEW estimate (empty catalog scope) sets it false;
    // the rep can untick it (addCustomLine / setOptIn). Sales tax stays on (2026-12-31).
    // Sales tax is #3523's noSalesTax box (Joe 2026-12-19: keep #3523's switches).
    ohpOn: null,
    // Upgrades & Add-ons rows (stage 2, 2026-09-25): the homeowner's picks
    // from a Job Template estimate, restored from the saved doc's
    // `upgrade: true` rows. Like passThru they are added AFTER the engine at
    // face value (their frozen quoted price), but they are also TAXED — see
    // _applyUpgradeLines. Each entry is the saved row itself.
    upgrades: [],
    // The saved offered / chosen / declined record, carried so a re-save
    // (or a "Save as copy" doc) keeps it. Never edited here.
    upgradeLog: null,
    // 3B — reopen: when a saved V2 estimate is reopened, the raw doc is
    // stashed here so doc regeneration can faithfully REPLAY the saved
    // numbers (honoring the persisted materialMarkupPct → B-8 retail) instead
    // of re-resolving. _reopenedClean flips false on the first edit, after
    // which we fall back to a live re-resolve.
    _reopenedDoc: null,
    _reopenedClean: false,
    // A Job Template estimate's job type, kept from the saved doc it was
    // reopened from (_jobTypeFieldsOf) — null for every V2-built estimate.
    // Rides every estimate this builder renders or saves, so its paperwork
    // prints the JOB TYPE's workmanship warranty, not roofing's lifetime one.
    jobType: null,
    // Roof Care Plan (2026-10-05): what kind of work this estimate is —
    // 'repair' | 'replacement' | null (not said). The member discount
    // (care-plan-discount.js) applies only to 'repair'. Set by the repair /
    // replacement presets, the V3 Repair-or-roof choice, Job Template
    // inserts, and the rep's "This is repair work" button; saved and reopened.
    workKind: null,
    // A new cash roof is quoted as a package (_syncCashRoof): modeForced = the builder
    // switched it. cashByLine = reopened from one saved by line, which stays by line.
    modeForced: false,
    cashByLine: false,
    // Margin floor (2026-11-17, js/margin-floor.js): the private note kept when an
    // owner or admin confirms sending this estimate under the company's floor
    // ({ by, role, marginPct, floorPct, atMs }), else null. Saved and reopened;
    // never customer-facing.
    floorConfirm: null,
    // "Use this price" (2026-11-17): a per-ESTIMATE raise that brings a
    // line-item job up to the company's margin floor. floorMarkupPct replaces
    // the shop's material markup for this estimate only (line prices rise, the
    // printed Profit % does not move); floorProfitPct is the fallback for a
    // job with no material to mark up. null = the shop's own rates. Saved and
    // reopened; the shop's Settings are never touched.
    floorMarkupPct: null,
    floorProfitPct: null,
    // The per-square form of "Use this price": { fromTier, perSq } raises the
    // chosen package's price per square, and every package above it by the
    // same dollars, so Good / Better / Best stays in order (the ladder rule Jo
    // approved for the catalog, 2026-11-09). This estimate only.
    floorPerSq: null,
    // A discount the rep is thinking about, in cents before tax (2026-12-17).
    // A what-if for the internal line under the total: it never changes the
    // price, is never saved, and no customer document reads it.
    discountWhatIfCents: null,
    // Who does the work and what they are paid (2026-12-25, margin-floor.js
    // crewPlan), for the internal profit line. Saved and reopened; it prices
    // nothing and no customer document reads it.
    crewPlan: {},
    // Years of workmanship warranty picked for this estimate (null = the job type's own).
    workmanshipYears: null,
    workmanshipText: '',
    // The number on every copy of this estimate ('' = not made yet).
    estimateNumber: ''
  };

  // The per-estimate half of `state` as it stands at page load — what "a new
  // estimate" means. Captured once so _resetEstimateState() can never drift
  // from the literal above.
  const _FRESH_ESTIMATE = JSON.stringify({
    mode: state.mode, tier: state.tier, jobMode: state.jobMode, county: state.county,
    measurements: state.measurements, scope: state.scope, photos: state.photos,
    customer: state.customer, claim: state.claim, passThru: state.passThru,
    specialOrderAmount: state.specialOrderAmount, constructionLoan: state.constructionLoan,
    validThrough: state.validThrough,
    roofDetails: state.roofDetails,
    lineView: state.lineView,
    coverNote: null,
    ohpInPrices: state.ohpInPrices, noSalesTax: state.noSalesTax, permitNeeded: state.permitNeeded,
    minJobCharge: state.minJobCharge, jobType: state.jobType, workKind: state.workKind, modeForced: false, cashByLine: false,
    upgrades: state.upgrades, upgradeLog: state.upgradeLog,
    floorConfirm: state.floorConfirm,
    floorMarkupPct: state.floorMarkupPct, floorProfitPct: state.floorProfitPct,
    floorPerSq: state.floorPerSq,
    optionalLines: state.optionalLines, ohpOn: state.ohpOn,
    discountWhatIfCents: state.discountWhatIfCents,
    crewPlan: state.crewPlan, estimateNumber: state.estimateNumber, workmanshipYears: state.workmanshipYears, workmanshipText: state.workmanshipText,
  });

  // ── Job Template estimates reopened here (review 2026-09-25) ───────
  // "Open in Estimate Builder" is the Job Templates success step's primary
  // button, so template gutter, repair and inspection estimates get edited
  // and re-printed HERE — and this builder's Retail / Single Quote and server
  // PDF printed a LIFETIME workmanship warranty and tier text on all of them,
  // because the saved job type never reached the formatter. These are the
  // fields NBDCustomerEstimateRows.estimateWarranty() reads; they are copied
  // off the saved doc, carried on every estimate this builder produces, and
  // re-saved with it. null when the doc is not a Job Template estimate.
  const _JOB_TYPE_KEYS = ['sourceTemplates', 'tierApplies', 'warrantyKind', 'warrantyParts', 'repairWarranty', 'warrantyPackage', 'garageRoof'];
  function _jobTypeFieldsOf(doc) {
    if (!doc) return null;
    const out = {};
    if (doc.builder === 'template') out.builder = 'template';
    _JOB_TYPE_KEYS.forEach((k) => {
      if (doc[k] !== undefined && doc[k] !== null) out[k] = JSON.parse(JSON.stringify(doc[k]));
    });
    return Object.keys(out).length ? out : null;
  }
  // ── Upgrades & Add-ons rows (stage 2, 2026-09-25) ───────────────────
  // A Job Template estimate can carry the homeowner's upgrades: face-value
  // retail rows tagged `upgrade: true` (upgrade-pricing.js price()), added
  // AFTER the engine. Reopened here they used to land in the catalog scope,
  // and the first edit dropped them — getCurrentEstimate re-resolves scope
  // codes through the catalog, which has no "UPG …" code — so the next save
  // silently lost a line the homeowner signed for and understated the total.
  // Now they live in state.upgrades and _applyUpgradeLines re-adds them.
  const _UPGRADE_TAG_KEYS = ['upgradeId', 'upgradeGroup', 'upgradeVersion', 'upgradeCents',
    'upgradeWarranty', 'upgradeNotCovered', 'upgradeInstaller', 'upgradeRequired'];
  function _isUpgradeRow(r) {
    return !!r && (r.upgrade === true || /^UPG /.test(String(r.code || '').trim().toUpperCase()));
  }
  // The frozen quoted price in exact cents: the row's own upgradeCents, else
  // its retail total (a row is never re-priced from today's library).
  function _upgradeRowCents(r) {
    if (r && Number.isSafeInteger(r.upgradeCents) && r.upgradeCents >= 0) return r.upgradeCents;
    const t = Number(r && (r.retailTotal != null ? r.retailTotal : r.total));
    return Number.isFinite(t) && t > 0 ? Math.round(t * 100) : 0;
  }
  // The upgrade tag a saved row must keep, so the NEXT reopen still knows it
  // is an upgrade. null, never undefined (Firestore rejects undefined).
  function _upgradeTagsOf(src) {
    if (!src || src.upgrade !== true) return {};
    const out = { upgrade: true };
    _UPGRADE_TAG_KEYS.forEach((k) => { out[k] = (src[k] === undefined) ? null : src[k]; });
    out.upgradeCents = _upgradeRowCents(src);
    if (src.pickedOnline === true) out.pickedOnline = true;   // only where it is: other rows keep their shape
    return out;
  }

  // The id of the SAVED estimate `state` holds (set by rehydrateFromSaved),
  // or null while it holds a new, unsaved one.
  let _stateFromSavedDoc = null;

  // ═════════════════════════════════════════════════════════
  // Modal HTML (created lazily on first open)
  // ═════════════════════════════════════════════════════════

  // Per-tenant custom jurisdictions → extra #v2county options (county-
  // jurisdiction settings, 2026-07-29). Built from window._companyProfile at
  // modal-mount time — mounting is user-initiated, so the profile is hydrated
  // by then on all three estimate pages (dashboard, legacy, customer.html).
  // Jurisdiction names are tenant-entered text: HTML-escape them (stored-XSS
  // render-safety rule). Appended AFTER the 7 static option literals so the
  // smoke pins on the static head keep matching.
  function _tenantCountyOptions() {
    const esc = (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    const cj = (window._companyProfile
      && window._companyProfile.pricing
      && window._companyProfile.pricing.customJurisdictions) || null;
    if (!cj || typeof cj !== 'object') return '';
    return Object.keys(cj)
      .filter(slug => slug && cj[slug] && typeof cj[slug].name === 'string' && cj[slug].name.trim())
      .map(slug => `<option data-tenant-option value="${esc(slug)}">${esc(cj[slug].name.trim())}</option>`)
      .join('');
  }

  // The modal template is baked once per page life (ensureModal early-returns
  // once #estV2Modal exists), so the tenant tail of #v2county must refresh on
  // every open: a jurisdiction added in Settings mid-session — or a
  // companyProfile that hydrated after first mount — must be selectable
  // without a reload. Injected options carry data-tenant-option so the 8
  // static options are never touched (smoke pins on the static head).
  function _refreshTenantCountyOptions() {
    const sel = document.getElementById('v2county');
    if (!sel) return;
    sel.querySelectorAll('option[data-tenant-option]').forEach(o => o.remove());
    const html = _tenantCountyOptions();
    if (html) sel.insertAdjacentHTML('beforeend', html);
  }

  // The Add-Ons labels quote the price the engine charges (CRM audit
  // 2026-11-06, ED-F08): the company's companyProfile.pricing.addonPrices, not
  // the template's literals. Refreshed on every open for the same reason as
  // the county tail. No engine, or no number for a key: the label keeps its text.
  function _refreshAddonPriceLabels() {
    const B = window.EstimateBuilderV2;
    if (!B || typeof B.effectiveAddonPrices !== 'function') return;
    let p;
    try { p = B.effectiveAddonPrices() || {}; } catch (_) { return; }
    // Two stories or more: the label shows the price those gutters are charged at.
    if (typeof B.gutterRateFor === 'function') p = Object.assign({}, p, { guttersLf: B.gutterRateFor(p, (state.measurements || {}).stories) });
    document.querySelectorAll('#estV2Modal [data-addon-price]').forEach(el => {
      const v = p[el.getAttribute('data-addon-price')];
      if (v != null && v !== '' && Number.isFinite(Number(v))) el.textContent = _fmtTotal(v);
    });
  }

  // Two boxes that only mean something once the company set the price behind them.
  function _refreshCompanyBoxes() {
    const B = window.EstimateBuilderV2;
    if (!B || typeof B.minHouseSqOf !== 'function') return;
    const cp = (window._companyProfile && window._companyProfile.pricing) || {};
    const minSq = B.minHouseSqOf(cp.minHouseSq);
    const show = (id, on) => { const el = document.getElementById(id); if (el) el.hidden = !on; };
    show('v2chimneyLargeRow', Number((cp.addonPrices || {}).chimneyFlashLarge) > 0);
    show('v2smallBuildingRow', minSq > 0);
    const n = document.getElementById('v2minHouseSq');
    if (n) n.textContent = minSq ? String(minSq) : '';
  }

  // Tier buttons show the name the homeowner reads (Joe, 2026-12-22 (J-006 SWP-016): one set of tier names everywhere, the names the homeowner reads:
  // Economy / Standard / Preferred / Elite / Beyond for NBD; another company's own
  // customer label for theirs, HTML-escaped). name is the fallback when no label loads.
  function _v2TierButtonLabel(key, name) {
    const cust = String(_v2TierLabel(key) || '');
    if (!cust) return name;
    return cust.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function ensureModal() {
    if (document.getElementById('estV2Modal')) return;

    const modal = document.createElement('div');
    modal.id = 'estV2Modal';
    modal.innerHTML = `
      <style>
      #estV2Modal {
        position:fixed; inset:0; z-index:var(--z-overlay,10000);
        background:rgba(10,12,15,0.95);
        display:none; overflow:hidden;
        font-family:'Barlow','Helvetica Neue',sans-serif;
        /* Safe-area insets so the header isn't clipped under the notch
           and the footer isn't clipped by the home indicator. */
        padding-top: env(safe-area-inset-top, 0);
        padding-bottom: env(safe-area-inset-bottom, 0);
        padding-left: env(safe-area-inset-left, 0);
        padding-right: env(safe-area-inset-right, 0);
      }
      #estV2Modal.open { display:flex; flex-direction:column; }
      .v2-hdr {
        background:var(--s,#111418); border-bottom:2px solid var(--orange,#BD5728);
        padding:12px 20px;
        display:flex; justify-content:space-between; align-items:center;
        flex-shrink:0;
        gap:12px;
      }
      .v2-title {
        font-family:'Barlow Condensed',sans-serif; font-size:22px;
        font-weight:800; color:var(--t,#fff); text-transform:uppercase;
        letter-spacing:.06em;
      }
      .v2-title .pro { color:var(--orange,#BD5728); }
      .v2-beta {
        font-size:9px; background:var(--orange,#BD5728); color:var(--accent-fg,#fff);
        padding:2px 8px; border-radius:2px; letter-spacing:.15em;
        margin-left:10px;
      }
      /* Close button: iOS HIG minimum 44x44 tap target, clearly
         visible, orange-filled on mobile so it's impossible to miss. */
      .v2-close {
        background:var(--orange,#BD5728); border:1px solid var(--orange,#BD5728); color:var(--accent-fg,#fff);
        padding:10px 18px; cursor:pointer; font-weight:700;
        border-radius:6px; font-size:13px;
        min-height:44px; min-width:44px;
        display:inline-flex; align-items:center; justify-content:center;
        flex-shrink:0;
        font-family:inherit;
        letter-spacing:.04em;
        transition:background var(--t-mid,.18s), transform var(--t-fast,.12s);
        -webkit-tap-highlight-color:transparent;
        touch-action:manipulation;
      }
      .v2-close:hover { background:var(--ob,#A14A22); border-color:var(--ob,#A14A22); }
      .v2-close:active { transform:scale(.95); }
      .v2-body {
        flex:1; display:grid;
        grid-template-columns:280px 1fr 360px;
        gap:0; overflow:hidden;
        min-height:0;
      }
      .v2-pane {
        background:var(--s2,#181c22); border-right:1px solid var(--br,#2a2f35);
        padding:16px; overflow-y:auto; color:var(--t,#e8eaf0);
        min-height:0;
      }
      .v2-pane.right { border-right:none; border-left:1px solid var(--br,#2a2f35); background:var(--s,#111418); }

      .v2-qm { min-height:44px; width:100%; margin-bottom:10px; justify-content:center; }
      /* ── Mobile responsive ── Stack the 3 panes vertically
         under 1000px so the modal stays usable on tablets in
         portrait, small laptops, and phones. */
      @media (max-width: 1000px) {
        .v2-body {
          grid-template-columns: 1fr;
          grid-template-rows: auto 1fr auto;
          overflow-y: auto;
        }
        .v2-pane {
          border-right: none;
          border-bottom: 1px solid var(--br,#2a2f35);
          max-height: none;
        }
        .v2-pane.right {
          border-left: none;
          border-top: 1px solid var(--br,#2a2f35);
        }
      }
      @media (max-width: 600px) {
        .v2-hdr { padding: 10px 14px; }
        .v2-title { font-size: 16px !important; }
        .v2-title + .v2-title { margin-left: 10px !important; }
        .v2-pane { padding: 12px; }
        /* Keep the 44×44 tap target on mobile — only trim label
           length if the header runs tight. */
        .v2-close { padding: 10px 14px; font-size: 12px; min-height:44px; }
        .v2-total-val { font-size: 32px !important; }
      }
      /* Extra-small phones (iPhone SE, 320px): stack header vertically
         to avoid crowding the close button against the title. */
      @media (max-width: 380px) {
        .v2-hdr { flex-wrap: wrap; padding: 8px 12px; gap: 8px; }
        .v2-title { font-size: 14px !important; }
        .v2-title + .v2-title { margin-left: 8px !important; }
        .v2-close { width: 100%; }
      }

      /* ── Phase 1b: mobile step navigation ──
         Under 1000px the stacked-panes scroll becomes three STEPS driven
         by data-mstep on the modal root, with a fixed bottom bar (step
         tabs + live total). No data-mstep attr (desktop) shows all panes
         — these rules only bite inside the media query. */
      .v2-mstep-bar { display:none; }
      @media (max-width: 1000px) {
        .v2-body { padding-bottom: 62px; }
        .v2-mstep-bar {
          display:flex; position:absolute; left:0; right:0; bottom:0;
          align-items:center; gap:6px; z-index:6;
          background:var(--s,#111418); border-top:2px solid var(--orange,#BD5728);
          padding:8px 10px calc(8px + env(safe-area-inset-bottom, 0));
        }
        .v2-mstep-btn {
          flex:1; min-height:44px; border-radius:8px; cursor:pointer;
          background:var(--s2,#181c22); border:1px solid var(--br,#2a2f35);
          color:var(--m,#98a0ab); font-family:'Barlow Condensed',sans-serif;
          font-size:13px; font-weight:700; letter-spacing:.05em; text-transform:uppercase;
          -webkit-tap-highlight-color:transparent; touch-action:manipulation;
        }
        .v2-mstep-btn.active {
          background:var(--orange,#BD5728); border-color:var(--orange,#BD5728);
          color:var(--accent-fg,#fff);
        }
        .v2-mstep-total {
          background:none; border:none; cursor:pointer; flex:none;
          font-family:'Barlow Condensed',sans-serif; font-size:19px; font-weight:800;
          color:var(--green,#2ecc8a); padding:0 6px; white-space:nowrap;
          -webkit-tap-highlight-color:transparent;
        }
        #estV2Modal[data-mstep="1"] .pane-items,
        #estV2Modal[data-mstep="1"] .pane-review { display:none; }
        #estV2Modal[data-mstep="2"] .pane-setup,
        #estV2Modal[data-mstep="2"] .pane-review { display:none; }
        #estV2Modal[data-mstep="3"] .pane-setup,
        #estV2Modal[data-mstep="3"] .pane-items { display:none; }
        /* Phone audit 2026-09-25 (estimate#12): with two of the three panes
           hidden, the stacked-panes grid above (rows auto 1fr auto) put the
           one visible pane in an AUTO row, so it only took its content height
           and the rest of the screen was the 0.95 overlay — the dashboard
           ("HOT LEADS", the win-rate ring) showed through under a short Setup
           or Review step. One row that fills the body, and the pane scrolls
           itself; the opaque body is belt-and-braces for any gap. */
        #estV2Modal[data-mstep] .v2-body {
          grid-template-rows: minmax(0, 1fr);
          background: var(--bg,#0a0c0f);
        }
      }

      /* ── Phase 3: homeowner presentation mode ──
         Fullscreen overlay INSIDE the modal (so the existing delegated
         data-action handler covers its buttons). Homeowner-clean: big
         tier cards, no margins/costs/internal numbers anywhere. */
      .v2-present {
        position:absolute; inset:0; z-index:30; display:none;
        flex-direction:column; overflow-y:auto;
        background:var(--bg,#0b0d10);
        padding-top: env(safe-area-inset-top, 0);
      }
      .v2-present.open { display:flex; }
      .vp-hdr { padding:20px 22px 4px; flex:none; }
      .vp-name {
        font-family:'Barlow Condensed',sans-serif; font-size:26px; font-weight:800;
        color:var(--t,#fff); text-transform:uppercase; letter-spacing:.04em; line-height:1.1;
      }
      .vp-addr { font-size:13px; color:var(--m,#98a0ab); margin-top:4px; }
      .vp-cards {
        display:grid; gap:12px; padding:18px 22px;
        grid-template-columns:repeat(auto-fit, minmax(190px, 1fr));
        align-items:stretch;
      }
      .vp-card {
        border:2px solid var(--br,#2a2f35); border-radius:14px; padding:20px 14px;
        background:var(--s2,#181c22); text-align:center; cursor:pointer;
        font-family:inherit; color:var(--t,#e8eaf0);
        -webkit-tap-highlight-color:transparent; touch-action:manipulation;
      }
      .vp-card.active { border-color:var(--green,#2ecc8a); box-shadow:0 0 0 1px var(--green,#2ecc8a); }
      .vp-tier {
        font-family:'Barlow Condensed',sans-serif; font-size:15px; font-weight:800;
        text-transform:uppercase; letter-spacing:.12em; color:var(--m,#98a0ab);
      }
      .vp-card.active .vp-tier { color:var(--green,#2ecc8a); }
      .vp-price {
        font-family:'Barlow Condensed',sans-serif; font-size:34px; font-weight:800;
        color:var(--t,#fff); margin:8px 0 4px;
      }
      .vp-blurb { font-size:11px; color:var(--m,#98a0ab); line-height:1.5; }
      .vp-pick {
        margin-top:12px; font-size:10px; font-weight:700; letter-spacing:.1em;
        text-transform:uppercase; color:var(--m,#98a0ab);
      }
      .vp-card.active .vp-pick { color:var(--green,#2ecc8a); }
      .vp-foot {
        margin-top:auto; flex:none; display:flex; gap:10px;
        padding:14px 22px calc(16px + env(safe-area-inset-bottom, 0));
        border-top:1px solid var(--br,#2a2f35); background:var(--s,#111418);
        align-items:center;
      }
      .vp-total {
        font-family:'Barlow Condensed',sans-serif; font-size:26px; font-weight:800;
        color:var(--green,#2ecc8a); white-space:nowrap; padding-right:6px;
      }
      .vp-sign {
        flex:1; min-height:48px; border-radius:10px; border:none; cursor:pointer;
        background:var(--orange,#BD5728); color:var(--accent-fg,#fff);
        font-family:'Barlow Condensed',sans-serif; font-size:16px; font-weight:800;
        letter-spacing:.06em; text-transform:uppercase;
      }
      .vp-done {
        flex:none; min-height:48px; padding:0 18px; border-radius:10px; cursor:pointer;
        background:none; border:1px solid var(--br,#2a2f35); color:var(--m,#98a0ab);
        font-family:'Barlow Condensed',sans-serif; font-size:13px; font-weight:700;
        letter-spacing:.06em; text-transform:uppercase;
      }
      .v2-section {
        font-family:'Barlow Condensed',sans-serif; font-size:11px;
        font-weight:700; text-transform:uppercase; letter-spacing:.15em;
        color:var(--orange,#BD5728); margin:16px 0 8px; padding:6px 8px 6px 4px;
        border-bottom:1px solid var(--br,#2a2f35);
        cursor:pointer; -webkit-user-select:none;user-select:none;
        display:flex; align-items:center; justify-content:space-between;
        -webkit-tap-highlight-color:transparent; touch-action:manipulation;
        min-height:32px;
      }
      .v2-section:first-child { margin-top:0; }
      .v2-section::after {
        content:'−';
        font-size:16px; line-height:1; color:var(--orange,#BD5728);
        margin-left:8px; transition:transform var(--t-fast,.12s);
      }
      .v2-section.collapsed::after { content:'+'; }
      .v2-section-content {
        overflow:hidden;
        transition:max-height var(--t-mid,.18s) ease, opacity var(--t-mid,.18s) ease, margin var(--t-mid,.18s) ease;
        max-height:5000px; /* large enough for any content */
        opacity:1;
      }
      .v2-section.collapsed + .v2-section-content {
        max-height:0 !important;
        opacity:0;
        margin:0 !important;
        pointer-events:none;
      }
      /* Phone audit 2026-09-25 (estimate#2): the headers that stay collapsed
         on a phone are still the only way into their section — 32px was
         under the 40px touch floor the scope-row buttons use (Wave 28). */
      @media (pointer:coarse) {
        .v2-section { min-height:40px; }
      }

      /* On small screens: make the panes flex so collapsed sections let
         the open one breathe. Each pane scrolls independently, so the
         items list can fill the entire middle pane when the measurements
         + scope sections are collapsed. */
      @media (max-width: 1000px) {
        #estV2Modal.open .v2-body { min-height:0; }
        .v2-pane { display:flex; flex-direction:column; }
        .v2-pane > .v2-section-content { flex:0 0 auto; }
        /* The catalog list is the one content area that must always
           be free to grow, so give it flex:1 inside its pane. */
        .v2-pane #v2items { flex:1 1 auto; min-height:200px; }
      }
      .v2-field { margin-bottom:10px; }
      .v2-field label {
        display:block; font-size:9px; text-transform:uppercase;
        letter-spacing:.1em; color:var(--m,#888); margin-bottom:3px;
      }
      .v2-field input, .v2-field select {
        width:100%; background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35);
        color:var(--t,#e8eaf0); padding:8px 10px; border-radius:3px;
        font-size:13px; font-family:inherit;
      }
      .v2-field input:focus, .v2-field select:focus {
        outline:none; border-color:var(--orange,#BD5728);
      }
      .v2-field.inline {
        display:flex; align-items:center; gap:8px;
      }
      .v2-field.inline label {
        margin-bottom:0; flex:1;
      }
      .v2-field.inline input[type=checkbox] {
        width:auto;
      }
      /* Phone audit 2026-09-25 (estimate#3): the three price-adder checkboxes
         (Cut-up Roof, Chimney +$425, Skylight +$350) were a bare <label>
         beside a 13x13 box — no for=, not wrapping it — so tapping the text
         did nothing and the only target was the box at the far right edge.
         The whole row is the <label> now (.v2-check), so any tap on it
         toggles; the text span keeps the field-label look. */
      .v2-check { cursor:pointer; -webkit-tap-highlight-color:transparent; }
      .v2-check[hidden] { display:none; }
      .v2-check > span {
        flex:1; font-size:9px; text-transform:uppercase;
        letter-spacing:.1em; color:var(--m,#888);
      }
      /* J-021 (2026-12-14): custom flat lines + optional add-ons. */
      .v2-custom-row { display:flex; gap:8px; margin-bottom:6px; }
      .v2-custom-row input#v2customDesc { flex:2; }
      .v2-custom-row input#v2customAmt { flex:1; min-width:80px; }
      .v2-custom-cost { margin-bottom:6px; }
      .v2-custom-cost[hidden] { display:none; }
      /* Roof details on the quote (2026-12-28). */
      .v2-field[hidden] { display:none; }
      .v2-rd-title { font-size:13px; font-weight:700; color:var(--m,#888); margin:4px 0 8px; }
      .v2-rd-row { display:flex; gap:8px; margin-top:8px; }
      .v2-rd-row > div { flex:1; min-width:0; }
      .v2-cn-text { margin:0; font-size:14px; line-height:1.5; white-space:pre-wrap; overflow-wrap:anywhere; }
      .v2-cn-box { width:100%; box-sizing:border-box; min-height:120px; padding:10px; font:inherit; font-size:16px; line-height:1.5; resize:vertical; background:var(--s2,#fff); color:var(--t,#111); border:1px solid var(--br,#ccc); border-radius:8px; }
      .v2-cn-acts { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; }
      .v2-rd-note { margin-top:6px; font-size:12px; line-height:1.5; color:var(--m,#888); overflow-wrap:anywhere; }
      .v2-opt-use {
        background:none; border:1px solid var(--br,#2a2f35); color:inherit; border-radius:4px;
        padding:4px 10px; min-height:44px; cursor:pointer; white-space:nowrap;
      }
      .v2-custom-add {
        background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35);
        color:inherit; border-radius:4px; padding:8px 12px; cursor:pointer;
        min-height:44px; margin-bottom:6px;
      }
      .v2-custom-off { font-size:13px; line-height:1.5; margin:0 0 8px; padding:8px 10px; border-left:3px solid var(--orange,#BD5728); }
      .v2-custom-off[hidden] { display:none; }
      .v2-custom-msg { font-size:12px; color:var(--m,#888); min-height:0; }
      .v2-opt-row { display:flex; align-items:center; gap:8px; padding:4px 0; font-size:13px; }
      .v2-opt-name { flex:1; }
      .v2-opt-label { width:100%; box-sizing:border-box; margin-bottom:6px; }
      .v2-war-lbl { margin-top:8px; }
      .v2-opt-war { display:flex; gap:8px; margin:0 0 12px; }
      .v2-opt-war input { flex:3; min-width:0; box-sizing:border-box; }
      .v2-opt-war input[type=number] { flex:1; }
      .v2-opt-amt { white-space:nowrap; }
      .v2-opt-rm {
        background:none; border:none; color:var(--m,#888); cursor:pointer;
        min-width:44px; min-height:44px; font-size:16px;
      }
      .v2-opt-total { font-size:12px; color:var(--m,#888); padding:4px 0 8px; }
      /* estimate#4: an empty measurement field showed a grey "3900" / "120"
         that read like a value already entered. The hints now say "e.g.";
         italic makes an unfilled field obviously unfilled at a glance. */
      #estV2Modal .v2-field input::placeholder { font-style:italic; }
      @media (max-width: 1000px) {
        /* estimate#4: 9px uppercase labels are the only thing telling a rep
           which box is Eave vs Rake vs Ridge on a phone. */
        .v2-field label, .v2-check > span { font-size:12px; letter-spacing:.06em; }
      }
      @media (pointer:coarse) {
        .v2-check { min-height:44px; margin-bottom:4px; }
        .v2-field.inline.v2-check input[type=checkbox] {
          width:22px; height:22px; flex:none; margin:0;
          accent-color:var(--orange,#BD5728);
        }
      }
      .v2-tabs {
        display:flex; gap:0; margin-bottom:12px;
        border:1px solid var(--br,#2a2f35); border-radius:4px; overflow:hidden;
      }
      .v2-tabs button {
        flex:1; background:var(--bg,#0a0c0f); border:none; color:var(--m,#888);
        padding:10px; font-size:11px; font-weight:700;
        letter-spacing:.1em; text-transform:uppercase; cursor:pointer;
        font-family:inherit;
      }
      .v2-tabs button.active {
        background:var(--orange,#BD5728); color:var(--accent-fg,#fff);
      }
      /* Five tiers in one row (2026-10-02): tighter padding + tracking so
         "ECONOMY" fits a 320px phone; 44px tall for a thumb. */
      #v2tierTabs button { padding:10px 2px; letter-spacing:.03em; min-height:44px; min-width:0; }
      .v2-cat-tabs {
        display:flex; gap:4px; margin-bottom:10px; flex-wrap:wrap;
      }
      .v2-cat-tabs button {
        background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35); color:var(--m,#888);
        padding:4px 9px; font-size:10px; cursor:pointer; border-radius:3px;
        font-family:inherit;
      }
      .v2-cat-tabs button.active {
        background:var(--orange,#BD5728); color:var(--accent-fg,#fff); border-color:var(--orange,#BD5728);
      }
      /* Phone audit 2026-09-25 (estimate#5): the category chips are the only
         filter besides search on a 278-item catalog, and they were 22px tall
         with 10px text, wrapping into 3-4 rows above the list. On touch they
         get the 40px floor and ONE sideways-scrolling row, so a bigger target
         doesn't cost the list four rows of height. */
      @media (pointer:coarse) {
        .v2-cat-tabs {
          flex-wrap:nowrap; overflow-x:auto; gap:6px;
          overscroll-behavior-x:contain; scrollbar-width:none;
          -webkit-overflow-scrolling:touch;
        }
        .v2-cat-tabs::-webkit-scrollbar { display:none; }
        .v2-cat-tabs button {
          flex:none; min-height:40px; padding:6px 14px; font-size:13px;
          border-radius:20px; white-space:nowrap;
          -webkit-tap-highlight-color:transparent; touch-action:manipulation;
        }
      }
      .v2-search {
        width:100%; background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35);
        color:var(--t,#e8eaf0); padding:10px 12px; border-radius:4px;
        font-size:13px; margin-bottom:10px; font-family:inherit;
      }
      .v2-item-list {
        display:flex; flex-direction:column; gap:4px;
      }
      .v2-item {
        background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35);
        padding:10px 12px; border-radius:3px; cursor:pointer;
        display:flex; justify-content:space-between; align-items:flex-start;
        transition:border-color var(--t-fast,.12s), transform var(--t-fast,.12s), background var(--t-fast,.12s);
      }
      .v2-item:hover {
        border-color:var(--orange,#BD5728); transform:translateX(2px);
      }
      .v2-item .code {
        font-family:'Barlow Condensed',sans-serif; font-size:10px;
        color:var(--orange,#BD5728); font-weight:700; letter-spacing:.05em;
      }
      .v2-item .name { font-size:12px; color:var(--t,#e8eaf0); margin-top:2px; }
      .v2-item .cost {
        font-size:11px; color:var(--m,#888); text-align:right;
        font-variant-numeric:tabular-nums; flex-shrink:0; margin-left:12px;
      }
      .v2-item .add-btn {
        background:var(--orange,#BD5728); border:none; color:var(--accent-fg,#fff);
        padding:4px 10px; font-size:10px; font-weight:700;
        cursor:pointer; border-radius:3px; letter-spacing:.05em;
      }
      /* Tier badge — every catalog item's own good/better/best/any grade,
         rendered wherever the item appears (browse, ✓ Selected, scope
         review) so a rep can see tier at a glance instead of guessing. */
      .tier-pill {
        display:inline-block; font-size:8px; font-weight:700; letter-spacing:.06em;
        text-transform:uppercase; padding:1px 5px; border-radius:3px;
        color:var(--m,#888); border:1px solid var(--br,#2a2f35); vertical-align:middle;
      }
      .tier-pill.mismatch {
        color:var(--orange,#BD5728); border-color:var(--orange,#BD5728);
      }
      .tier-warn {
        color:var(--orange,#BD5728); font-size:10px; margin-top:3px; clear:both;
      }
      .v2-scope-item {
        background:var(--bg,#0a0c0f); border-left:3px solid var(--orange,#BD5728);
        padding:10px 12px; margin-bottom:6px; border-radius:3px;
        font-size:12px;
      }
      .v2-scope-item.overridden { border-left-color:var(--blue,#22d3ee); }
      .v2-scope-item .name { color:var(--t,#e8eaf0); font-weight:600; }
      .v2-scope-item .qty {
        color:var(--m,#888); font-size:10px; margin-top:2px;
        font-variant-numeric:tabular-nums;
      }
      .v2-scope-item.overridden .qty { color:var(--blue,#22d3ee); }
      .v2-scope-item .total {
        color:var(--orange,#BD5728); font-weight:700; font-size:13px; float:right;
        font-variant-numeric:tabular-nums;
      }
      .v2-scope-item .actions {
        float:right; display:flex; gap:4px; margin-left:8px;
      }
      /* An upgrade row (stage 2, 2026-09-25) has only ×: two empty
         placeholders keep its price in the same column as every other row. */
      .v2-scope-item .v2-act-ph { visibility:hidden; pointer-events:none; }
      /* Upgrades out of the price (insurance, per-SQ, empty scope) — review
         of #1763, 2026-09-25: said here instead of dropped silently. */
      .v2-upg-off { margin:0 0 8px; padding:8px 10px; border:1px solid var(--gold,#eab308); border-radius:8px;
        font-size:12px; line-height:1.4; color:var(--t,#e8eaf0); background:color-mix(in srgb, var(--gold,#eab308) 12%, transparent); }
      /* .edit-note joined these rules 2026-09-25 (phone audit estimate#6): the
         📝 button was added later with NO rule at all, so it rendered as a
         bare browser-default grey chip, 22px wide on a phone. */
      .v2-scope-item .rm,
      .v2-scope-item .edit-qty,
      .v2-scope-item .edit-note {
        background:none; border:none; color:var(--m,#666); cursor:pointer;
        font-size:14px; padding:2px 6px; border-radius:3px;
        min-width:28px; min-height:28px;
        display:inline-flex; align-items:center; justify-content:center;
        transition:color var(--t-fast,.12s), background var(--t-fast,.12s);
      }
      /* Wave 28: bump touch targets to 40px on coarse pointers (touch
         screens) so fat-fingering doesn't accidentally hit the wrong
         scope-item action. Hover/desktop keeps the compact 28px size. */
      @media (pointer:coarse) {
        .v2-scope-item .rm,
        .v2-scope-item .edit-qty,
        .v2-scope-item .edit-note { min-width:40px; min-height:40px; }
        /* The destructive × sat 4px from ✎; give it its own space. */
        .v2-scope-item .rm { margin-left:10px; }
      }
      /* Inline per-row editor (estimate#6) — replaces window.prompt(), which
         gave Android a full text keyboard for a quantity and is unreliable in
         the installed PWA. Quantity uses inputmode=decimal (number pad). */
      .v2-row-edit {
        clear:both; margin-top:8px; padding-top:8px;
        border-top:1px dashed var(--br,#2a2f35);
      }
      .v2-row-edit-lbl {
        display:block; font-size:11px; color:var(--m,#888); margin-bottom:6px;
      }
      .v2-row-edit-ctl { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
      .v2-row-edit-ctl input, .v2-row-edit-ctl textarea {
        flex:1 1 120px; min-width:0; min-height:40px; font-size:16px;
        background:var(--s2,#181c22); color:var(--t,#e8eaf0);
        border:1px solid var(--orange,#BD5728); border-radius:6px; padding:6px 10px;
        font-family:inherit;
      }
      .v2-row-edit-ctl textarea { flex-basis:100%; line-height:1.5; resize:vertical; }
      .v2-row-edit-ctl button {
        min-height:40px; padding:0 12px; border-radius:6px; cursor:pointer;
        background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35); color:var(--t,#e8eaf0);
        font-family:'Barlow Condensed',sans-serif; font-size:13px; font-weight:700;
        letter-spacing:.05em; text-transform:uppercase;
        -webkit-tap-highlight-color:transparent; touch-action:manipulation;
      }
      .v2-row-edit-ctl button.primary {
        background:var(--orange,#BD5728); border-color:var(--orange,#BD5728); color:var(--accent-fg,#fff);
      }
      .v2-row-edit-err { color:var(--red,#c53030); font-size:11px; margin-top:6px; }
      /* Undo bar for a removed scope line (estimate#6). Lives INSIDE the modal
         (the delegated data-action handler covers it; the host page's toast
         stack differs per page). Local z-index, above the step bar (6). */
      .v2-undo {
        position:absolute; z-index:7; left:10px; right:10px; margin:0 auto;
        bottom:16px; max-width:440px;
        display:none; align-items:center; gap:10px;
        background:var(--s,#111418); border:1px solid var(--orange,#BD5728);
        border-radius:10px; padding:6px 6px 6px 14px;
        box-shadow:0 6px 20px rgba(0,0,0,.35);
        color:var(--t,#e8eaf0); font-size:13px;
      }
      .v2-undo.show { display:flex; }
      .v2-undo-msg { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .v2-undo button {
        flex:none; min-height:40px; padding:0 16px; border-radius:8px; cursor:pointer;
        background:var(--orange,#BD5728); border:none; color:var(--accent-fg,#fff);
        font-family:'Barlow Condensed',sans-serif; font-size:14px; font-weight:800;
        letter-spacing:.06em; text-transform:uppercase;
        -webkit-tap-highlight-color:transparent; touch-action:manipulation;
      }
      @media (max-width: 1000px) {
        .v2-undo { bottom:calc(72px + env(safe-area-inset-bottom, 0)); }
      }
      .v2-scope-item .edit-qty { font-size:12px; }
      .v2-scope-item .edit-qty:hover { color:var(--blue,#22d3ee); background:color-mix(in srgb, var(--blue,#22d3ee) 8%, transparent); }
      .v2-scope-item .rm:hover { color:var(--red,#c53030); background:color-mix(in srgb, var(--red,#c53030) 8%, transparent); }
      .v2-total-card {
        background:var(--bg,#0a0c0f); border:2px solid var(--orange,#BD5728);
        border-radius:6px; padding:16px; margin-top:16px;
        text-align:center;
      }
      .v2-total-lbl {
        font-size:10px; color:var(--m,#888); text-transform:uppercase;
        letter-spacing:.15em;
      }
      .v2-total-val {
        font-family:'Barlow Condensed',sans-serif; font-size:42px;
        font-weight:800; color:var(--orange,#BD5728); line-height:1;
      }
      .v2-rollup {
        font-size:11px; color:var(--m,#888); margin-top:10px;
        line-height:1.6;
      }
      .v2-rollup strong { color:var(--t,#e8eaf0); }
      /* Cost build-up (2026-12-16, margin-floor.js quotePanelHtml). Internal. */
      .v2-mbu { margin-top:8px; padding-top:8px; border-top:1px solid var(--br,#2a2f35); text-align:left; }
      .v2-mbu-head { font-size:10px; text-transform:uppercase; letter-spacing:.1em; color:var(--m,#888); margin-bottom:4px; }
      .v2-mbu-row { display:flex; justify-content:space-between; gap:8px; color:var(--t,#e8eaf0); }
      .v2-mbu-total { font-weight:700; border-top:1px solid var(--br,#2a2f35); margin-top:2px; padding-top:2px; }
      .v2-mbu-note { color:var(--m,#888); }
      /* Who does the work and what they are paid (2026-12-25, margin-floor.js crewPanelHtml). Internal. */
      .v2-crew { margin-top:12px; }
      .v2-crew-row { display:flex; gap:8px; }
      .v2-crew-row .v2-field { flex:1; min-width:0; }
      .v2-crew-line { display:grid; grid-template-columns:1fr 76px 84px; gap:8px; align-items:center; padding:3px 0; font-size:12px; color:var(--t,#e8eaf0); }
      .v2-crew-line input { width:100%; min-height:44px; box-sizing:border-box; background:var(--s2,#181c22); color:var(--t,#e8eaf0); border:1px solid var(--br,#2a2f35); border-radius:4px; padding:6px 8px; font:inherit; }
      .v2-crew-line .ui-money { text-align:right; }
      .v2-crew summary { min-height:44px; display:flex; align-items:center; justify-content:space-between; font-size:12px; color:var(--m,#888); cursor:pointer; }
      .v2-crew summary::after { content:'+'; font-size:16px; }
      .v2-crew details[open] summary::after { content:'−'; }
      .v2-crew .v2-mbu-note { font-size:12px; margin:4px 0; }
      /* Deposit line (2026-09-25, deposit-rule.js) — left-aligned prose so a
         two-line insurance sentence stays readable at 360px. */
      .v2-deposit:empty { display:none; }
      /* What a discount costs (2026-12-17, margin-floor.js discountView). Internal. */
      .v2-disc[hidden], .v2-disc-impact:empty { display:none; }
      .v2-disc-impact { margin-top:6px; font-size:12px; line-height:1.5; color:var(--t,#e8eaf0); overflow-wrap:anywhere; }
      .v2-disc-line + .v2-disc-line { margin-top:4px; }
      .v2-disc-hint { margin-top:4px; color:var(--m,#9ca3af); }
      .v2-deposit {
        margin-top:10px; padding-top:10px; border-top:1px solid var(--br,#2a2f35);
        text-align:left; font-size:12px; line-height:1.5; color:var(--t,#e8eaf0);
        overflow-wrap:anywhere;
      }
      .v2-deposit-head { display:flex; justify-content:space-between; gap:8px; font-weight:700; }
      .v2-deposit-head strong { color:var(--orange,#BD5728); }
      .v2-deposit-sum { color:var(--m,#9ca3af); margin-top:2px; }
      .v2-deposit-note { color:var(--orange,#BD5728); margin-top:4px; font-size:11px; }
      .v2-export-btns {
        display:grid; grid-template-columns:1fr 1fr 1fr;
        gap:8px; margin-top:14px;
      }
      /* Wave 28: collapse to 1-col on phones so the three buttons get
         full tap-width instead of three squished 60-70px chips. */
      @media (max-width:430px) {
        .v2-export-btns { grid-template-columns:1fr; }
      }
      .v2-export-btns button {
        background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35); color:var(--t,#e8eaf0);
        padding:12px 6px; font-size:10px; font-weight:700;
        letter-spacing:.08em; text-transform:uppercase; cursor:pointer;
        border-radius:4px; font-family:inherit;
      }
      .v2-export-btns button.primary {
        background:var(--orange,#BD5728); border-color:var(--orange,#BD5728); color:var(--accent-fg,#fff);
      }
      .v2-export-btns button:hover {
        border-color:var(--orange,#BD5728);
      }
      .v2-preset-btns {
        display:grid; grid-template-columns:1fr 1fr;
        gap:6px; margin-top:6px;
      }
      .v2-preset-btns button {
        background:var(--bg,#0a0c0f); border:1px solid var(--br,#2a2f35); color:var(--m,#888);
        padding:8px 6px; font-size:10px; font-weight:600;
        cursor:pointer; border-radius:3px; font-family:inherit;
        text-align:center;
      }
      .v2-preset-btns button:hover {
        border-color:var(--orange,#BD5728); color:var(--orange,#BD5728);
      }
      .v2-empty {
        text-align:center; color:var(--m,#666); padding:24px 8px;
        font-size:12px; font-style:italic;
      }
      /* Send to homeowner / Sign on this phone / Kentucky gate (2026-10-03) */
      .v2-send-ho { width:100%; justify-content:center; min-height:52px; padding:12px; margin-bottom:6px; font-size:15px; }
      .v2-sign-phone, .v2-ky-contract {
        width:100%; justify-content:center; min-height:48px; padding:12px; margin-bottom:6px;
        border-color:var(--green,#2ecc8a); color:var(--green,#2ecc8a);
      }
      /* Full packet / Paperwork only (2026-10-04) */
      .v2-packet { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:6px; }
      .v2-packet-opt {
        min-height:48px; border-radius:8px; border:2px solid var(--br,#2a2f35); background:var(--s2,#181c22);
        color:var(--t,#e8eaf0); font:inherit; font-size:14px; font-weight:700; cursor:pointer; padding:6px 8px;
      }
      .v2-packet-opt.active { border-color:var(--orange,#BD5728); color:var(--orange,#BD5728); }
      .v2-packet-hint { font-size:12px; color:var(--m,#888); text-align:center; margin-bottom:6px; line-height:1.4; }
      .v2-packet-photos { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; margin-bottom:8px; }
      .v2-packet-photos[hidden] { display:none; }
      .v2-ownpages-hint { font-size:11px; color:var(--m,#888); margin:0 0 6px; }
      .v2-ownpages-row { display:flex; align-items:center; gap:10px; min-height:44px; font-size:13px; cursor:pointer; }
      .v2-ownpages-row input { width:20px; height:20px; flex:none; accent-color:var(--orange,#BD5728); }
      .v2-packet-ph {
        position:relative; padding:0; aspect-ratio:1; border-radius:8px; overflow:hidden; cursor:pointer;
        border:2px solid var(--orange,#BD5728); background:var(--s,#111418); min-height:44px;
      }
      .v2-packet-ph img { width:100%; height:100%; object-fit:cover; display:block; }
      .v2-packet-ph.off { border-color:var(--br,#2a2f35); }
      .v2-packet-ph.off img { opacity:.35; }
      .v2-packet-ph .v2-packet-check {
        position:absolute; top:4px; right:4px; width:22px; height:22px; border-radius:50%; display:flex;
        align-items:center; justify-content:center; background:var(--orange,#BD5728); color:#fff; font-size:12px; font-weight:800;
      }
      .v2-packet-ph.off .v2-packet-check { display:none; }
      .v2-share-status { font-size:12px; color:var(--m,#888); text-align:center; min-height:1em; margin-bottom:6px; }
      .v2-share-box { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px; }
      .v2-share-box[hidden] { display:none; }
      .v2-share-box .v2-share-act {
        display:flex; align-items:center; justify-content:center; min-height:48px; border-radius:8px;
        border:1px solid var(--br,#2a2f35); background:var(--s2,#181c22); color:var(--t,#e8eaf0);
        font:inherit; font-size:14px; font-weight:700; text-decoration:none; cursor:pointer;
      }
      .v2-share-box .v2-share-url { grid-column:1 / -1; font-size:11px; color:var(--m,#888); word-break:break-all; text-align:center; }
      .v2-ky-note {
        font-size:12px; line-height:1.45; color:var(--t,#e8eaf0); background:var(--s2,#181c22);
        border:1px solid var(--orange,#BD5728); border-radius:8px; padding:10px; margin-bottom:8px;
      }
      .v2-ky-note[hidden], .v2-ky-contract[hidden] { display:none !important; }
      #estV2Modal .v2-ky-off { display:none !important; }
      /* In-house e-sign (2026-10-04): optional co-owner, signs after the homeowner. */
      .v2-cosign { display:grid; gap:6px; margin:4px 0 8px; }
      .v2-cosign-lbl { font-size:11px; color:var(--m,#888); }
      .v2-cosign-in {
        width:100%; min-height:44px; box-sizing:border-box; padding:10px; border-radius:6px;
        border:1px solid var(--br,#2a2f35); background:var(--s2,#181c22); color:var(--t,#e8eaf0); font:inherit; font-size:14px;
      }
      #estV2Modal .v2-status-err { color:var(--red,#ff6b6b) !important; }
      /* Call to Close P1 (2026-11-09): the "From the call" strip under the header. */
      .v2-call-wrap { flex-shrink:0; padding:4px 16px 8px; border-bottom:1px solid var(--br,#2a2f35); background:var(--s,#111418); max-height:40vh; overflow-y:auto; }
      .v2-call summary { cursor:pointer; min-height:44px; display:flex; align-items:center; gap:8px; font-size:14px; font-weight:800; color:var(--t,#e8eaf0); }
      .v2-call-n { font-size:12px; font-weight:600; color:var(--m,#8b8e96); }
      .v2-call summary::-webkit-details-marker { display:none; }
      .v2-call summary::after { content:'▸'; margin-left:auto; font-size:14px; color:var(--m,#8b8e96); }
      .v2-call[open] summary::after { content:'▾'; }
      .v2-call-chips { display:flex; flex-wrap:wrap; gap:6px; margin:2px 0 8px; }
      .v2-call-chip { display:inline-flex; align-items:center; gap:6px; min-height:44px; padding:0 0 0 12px; border-radius:22px; border:1px dashed var(--orange,#BD5728); background:var(--s2,#181c22); color:var(--t,#e8eaf0); font-size:13px; font-weight:700; }
      .v2-call-k { font-weight:600; color:var(--m,#8b8e96); }
      .v2-call-x { min-width:44px; min-height:44px; border:0; border-radius:22px; background:transparent; color:var(--m,#8b8e96); font:inherit; font-size:18px; line-height:1; cursor:pointer; }
      .v2-call-x:hover, .v2-call-x:focus-visible { color:var(--t,#e8eaf0); }
      .v2-call-notes { margin:0 0 8px; padding-left:18px; font-size:12px; line-height:1.5; color:var(--m,#8b8e96); }
      .v2-call-sub { margin:4px 0 6px; font-size:12px; font-weight:700; color:var(--m,#8b8e96); }
      .v2-call-tpls { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:8px; }
      .v2-call-tpl { min-height:44px; padding:0 14px; border-radius:8px; border:1px solid var(--br,#2a2f35); background:var(--s2,#181c22); color:var(--t,#e8eaf0); font:inherit; font-size:13px; font-weight:700; text-align:left; cursor:pointer; }
      .v2-call-meta { font-size:12px; line-height:1.45; color:var(--m,#8b8e96); }
      .v2-call-hint { margin-top:6px; padding-left:8px; border-left:3px solid var(--orange,#BD5728); font-size:12px; line-height:1.45; color:var(--m,#8b8e96); }
      /* Under the roof area: was that the flat footprint? (roof-area-basis.js) */
      .v2-area-note { font-size:12px; line-height:1.45; color:var(--m,#8b8e96); }
      .v2-area-note:not(:empty) { margin-top:6px; }
      .v2-area-btn { display:inline-flex; align-items:center; min-height:44px; margin:4px 8px 0 0; padding:0 12px; border-radius:6px; border:1px solid var(--br,#2a2f35); background:var(--s2,#181c22); color:var(--t,#e8eaf0); font:inherit; font-size:13px; font-weight:700; cursor:pointer; }
      /* The V3 wizard's step body is a centred 560 px column: the strip takes it too. */
      #estV2Modal.v3-on .v2-call-wrap { width:100%; max-width:560px; margin:0 auto; box-sizing:border-box; }
      @media (max-width: 600px) { .v2-call-wrap { max-height:32vh; } }
      </style>

      <div class="v2-hdr">
        <div>
          <span class="v2-title">NBD<span class="pro"> PRO</span></span>
          <span class="v2-title" style="margin-left:20px;">Estimate Builder V2</span>
          <span class="v2-beta">BETA</span>
        </div>
        <button class="v2-close" type="button" data-action="close">✕ Close</button>
      </div>
      <!-- Which customer this estimate is attached to (2026-12-10; estimate-send.css). -->
      <div class="v2-cust-link" id="v2custLink" hidden>
        <span id="v2custLinkText" role="status"></span>
        <button type="button" class="btn btn-ghost v2-cust-link-btn" id="v2custLinkAdd" data-action="pick-customer" hidden>Add customer</button>
      </div>

      <div class="v2-body">
        <!-- LEFT: Measurements + Mode + Customer -->
        <div class="v2-pane pane-setup">
          <div class="v2-section">Mode</div>
          <div class="v2-tabs">
            <button id="v2modePerSq" type="button" data-action="set-mode" data-arg="per-sq">Per-SQ</button>
            <button id="v2modeLine" type="button" class="active" data-action="set-mode" data-arg="line-item">Line-Item</button>
          </div>
          <div class="v2-tabs">
            <button id="v2jobInsurance" type="button" class="active" data-action="set-job-mode" data-arg="insurance">Insurance</button>
            <button id="v2jobCash" type="button" data-action="set-job-mode" data-arg="cash">Cash</button>
          </div>
          <div id="v2modeHint" class="v2-mode-hint" hidden style="font-size:12px;color:var(--gold,#D4A017);margin:6px 2px 0;"></div>

          <!-- Wave 142: Tier selector. Drives the Good/Better/Best
               per-SQ rate ($545/$595/$660) AND the catalog-mode
               material grade. Was hardcoded in state.tier='better'
               with no UI to change — meaning reps couldn't switch
               tiers from inside the modal at all. -->
          <div class="v2-section">Shingle maker</div>
          <div class="v2-tabs" id="v2brandTabs">
            ${(window.NBDRoofSystems ? window.NBDRoofSystems.brandList() : []).map((b) => '<button type="button" data-action="set-roof-brand" data-arg="' + b.key + '">' + b.label + '</button>').join('')}
          </div>
          <div id="v2brandNote" role="status" style="font-size:12px;color:var(--m,#8b8e96);margin:6px 2px 0;"></div>
          <div class="v2-section">Tier</div>
          <div class="v2-tabs" id="v2tierTabs">
            <button id="v2tierEconomy" type="button" data-action="set-tier" data-arg="economy">${_v2TierButtonLabel('economy', 'Economy')}</button>
            <button id="v2tierGood"   type="button" data-action="set-tier" data-arg="good">${_v2TierButtonLabel('good', 'Good')}</button>
            <button id="v2tierBetter" type="button" class="active" data-action="set-tier" data-arg="better">${_v2TierButtonLabel('better', 'Better')}</button>
            <button id="v2tierBest"   type="button" data-action="set-tier" data-arg="best">${_v2TierButtonLabel('best', 'Best')}</button>
            <button id="v2tierBeyond" type="button" data-action="set-tier" data-arg="beyond" title="TAMKO HailGuard only">${_v2TierButtonLabel('beyond', 'Beyond')}</button>
          </div>

          <!-- Wave 142: County / jurisdiction selector. Drives permit
               cost AND sales tax. Was hardcoded to hamilton-oh —
               wrong for any job in Butler/Warren/Clermont/KY. -->
          <div class="v2-field">
            <label>County / Jurisdiction</label>
            <select id="v2county" data-state="county">
              <option value="">Other / My county — default permit, 7.00% tax</option>
              <option value="hamilton-oh">Hamilton County, OH</option>
              <option value="butler-oh">Butler County, OH</option>
              <option value="warren-oh">Warren County, OH</option>
              <option value="clermont-oh">Clermont County, OH</option>
              <option value="kenton-ky">Kenton County, KY</option>
              <option value="boone-ky">Boone County, KY</option>
              <option value="campbell-ky">Campbell County, KY</option>${_tenantCountyOptions()}
            </select>
          </div>

          <div class="v2-section">Measurements</div>

          <!-- Auto-measure: hits the measurement provider (Instant Roofer by
               default; HOVER/EagleView/Nearmap selectable) via the
               NBDIntegrations client. Button is greyed-out if the
               provider isn't configured server-side. -->
          <div class="v2-field" style="display:flex;flex-wrap:wrap;gap:6px;align-items:stretch;">
            <input type="text" id="v2measureAddr" placeholder="Property address for auto-measure"
                   style="flex:1 1 180px;min-width:0;background:var(--s2,#181c22);color:var(--t,#e8eaf0);border:1px solid var(--br,#2a2f35);padding:10px 12px;border-radius:4px;font-size:13px;font-family:inherit;"/>
            <button type="button" id="v2measureBtn" class="btn btn-orange" data-action="auto-measure"
                    style="min-height:44px;white-space:nowrap;justify-content:center;">
              📐 Auto-measure
            </button>
          </div>
          <div id="v2measureStatus" style="font-size:11px;color:var(--m,#8b8e96);min-height:14px;margin-top:-6px;"></div>

          <div class="v2-field">
            <label for="v2rawSqft">Roof surface area (SF), slope included</label>
            <input type="number" id="v2rawSqft" placeholder="e.g. 3900" data-field="rawSqft">
            <div id="v2areaNote" class="v2-area-note" role="status"></div>
          </div>
          <!-- Under the roof area: above it, the area box fell off a 360px phone's first screen. -->
          <button type="button" id="v2qmBtn" class="btn btn-ghost v2-qm" data-action="import-quickmeasure">
            📎 Import a QuickMeasure PDF
          </button>
          <div class="v2-field">
            <label>Pitch (rise/12)</label>
            <select id="v2pitch" data-field="pitch">
              <option value="3">3/12</option>
              <option value="4">4/12</option>
              <option value="5">5/12</option>
              <option value="6" selected>6/12</option>
              <option value="7">7/12</option>
              <option value="8">8/12 (steep)</option>
              <option value="9">9/12</option>
              <option value="10">10/12</option>
              <option value="11">11/12</option>
              <option value="12">12/12 (very steep)</option>
              <option value="13">13/12</option>
              <option value="14">14/12</option>
              <option value="15">15/12</option>
              <option value="16">16/12 (extreme)</option>
              <option value="18">18/12 (extreme)</option>
            </select>
          </div>
          <div class="v2-field">
            <label>Eave LF</label>
            <input type="number" id="v2eaveLf" placeholder="e.g. 120" data-field="eaveLf">
          </div>
          <div class="v2-field">
            <label>Rake LF</label>
            <input type="number" id="v2rakeLf" placeholder="e.g. 50" data-field="rakeLf">
          </div>
          <div class="v2-field">
            <label>Ridge LF</label>
            <input type="number" id="v2ridgeLf" placeholder="e.g. 45" data-field="ridgeLf">
          </div>
          <div class="v2-field">
            <label>Hip LF</label>
            <input type="number" id="v2hipLf" placeholder="e.g. 20" data-field="hipLf">
          </div>
          <div class="v2-field">
            <label>Valley LF</label>
            <input type="number" id="v2valleyLf" placeholder="e.g. 32" data-field="valleyLf">
          </div>
          <div class="v2-field">
            <label>Wall LF (roof meets a wall)</label>
            <input type="number" id="v2wallLf" placeholder="e.g. 24" data-field="wallLf">
          </div>
          <div class="v2-field">
            <label>Eave overhang (inches)</label>
            <input type="number" id="v2eaveOverhangIn" placeholder="e.g. 12" min="0" data-field="eaveOverhangIn" title="Ice and water adds a second 3 ft course when one won't reach 24 in. inside the wall.">
          </div>
          <div class="v2-field">
            <label>Pipes (count)</label>
            <input type="number" id="v2pipes" placeholder="e.g. 4" data-field="pipes">
          </div>
          <div class="v2-field">
            <label>Chimneys (count)</label>
            <input type="number" id="v2chimneys" placeholder="e.g. 1" data-field="chimneys">
          </div>
          <div class="v2-field">
            <label>Skylights (count)</label>
            <input type="number" id="v2skylights" placeholder="0" data-field="skylights">
          </div>
          <div class="v2-field">
            <label>Tear-off Layers</label>
            <select id="v2layers" data-field="tearOffLayers">
              <option value="1">1 Layer</option>
              <option value="2">2 Layers</option>
              <option value="3">3 Layers</option>
            </select>
          </div>
          <div class="v2-field">
            <label>Stories</label>
            <select id="v2stories" data-field="stories">
              <option value="1">1 Story</option>
              <option value="2">2 Story (+$15/SQ)</option>
              <option value="3">3+ Story (+$30/SQ)</option>
            </select>
          </div>
          <div class="v2-field">
            <label>Access</label>
            <select id="v2access" data-field="accessLevel">
              <option value="standard">Standard</option>
              <option value="moderate">Moderate (+$15/SQ)</option>
              <option value="difficult">Difficult (+$35/SQ)</option>
            </select>
          </div>
          <label class="v2-field inline v2-check" for="v2cutup">
            <span>Cut-up Roof (+3% waste + $15/SQ)</span>
            <input type="checkbox" id="v2cutup" data-field="cutUpRoof">
          </label>
          <label class="v2-field inline v2-check" for="v2smallBuilding" id="v2smallBuildingRow" hidden>
            <span>Garage, shed, porch or repair (no <span id="v2minHouseSq"></span> SQ minimum)</span>
            <input type="checkbox" id="v2smallBuilding" data-field="smallBuilding">
          </label>

          <!-- Wave 143: per-SQ mode add-ons. Drive the
               estimate-builder-v2.js calculatePerSq() add-on prices
               ($425 chimney flash, $350 skylight flash, $8.50/LF
               valley metal, $8.50/LF gutters). In line-item mode
               these become catalog selections instead — the engine
               handles both paths from the same state shape. -->
          <div class="v2-section">Add-Ons</div>
          <label class="v2-field inline v2-check" for="v2chimneyFlash">
            <span>Chimney Flashing (+<span data-addon-price="chimneyFlash">$425</span>)</span>
            <input type="checkbox" id="v2chimneyFlash" data-field="hasChimneyFlash">
          </label>
          <label class="v2-field inline v2-check" for="v2chimneyLarge" id="v2chimneyLargeRow" hidden>
            <span>Large chimney (flashing is <span data-addon-price="chimneyFlashLarge"></span>)</span>
            <input type="checkbox" id="v2chimneyLarge" data-field="chimneyLarge">
          </label>
          <label class="v2-field inline v2-check" for="v2skylightFlash">
            <span>Skylight Flashing (+<span data-addon-price="skylightFlash">$350</span>)</span>
            <input type="checkbox" id="v2skylightFlash" data-field="hasSkylightFlash">
          </label>
          <div class="v2-field">
            <label>Valley Metal LF (@ <span data-addon-price="valleyMetalLf">$8.50</span>)</label>
            <input type="number" id="v2valleyMetalLf" placeholder="0" min="0" data-field="valleyMetalLf">
          </div>
          <div class="v2-field">
            <label>Gutters LF (@ <span data-addon-price="guttersLf">$8.50</span>)</label>
            <input type="number" id="v2guttersLf" placeholder="0" min="0" data-field="guttersLf">
          </div>

          <div class="v2-section">Presets</div>
          <div class="v2-preset-btns">
            <button type="button" data-action="load-preset" data-arg="standard-reroof">Standard Reroof</button>
            <button type="button" data-action="load-preset" data-arg="storm-claim">Storm Claim</button>
            <button type="button" data-action="load-preset" data-arg="small-repair">Small Repair</button>
            <button type="button" data-action="load-preset" data-arg="shingle-patch">Shingle Patch</button>
            <button type="button" data-action="load-preset" data-arg="full-redeck">Full Redeck</button>
            <button type="button" data-action="load-preset" data-arg="hail-damage-insurance" style="grid-column:span 2;">Hail Damage Insurance</button>
            <button type="button" data-action="load-preset" data-arg="tamko-storm-hailguard" style="grid-column:span 2;">TAMKO Storm — HailGuard</button>
            <button type="button" data-action="open-job-templates" style="grid-column:span 2;">🧰 Job Templates…</button>
          </div>
        </div>

        <!-- MIDDLE: Catalog picker -->
        <div class="v2-pane pane-items">
          <div class="v2-section">Line Item Catalog (278 items)</div>
          <input type="text" class="v2-search" id="v2search" placeholder="Search by code, name, or tag..." data-action="search">
          <div class="v2-cat-tabs" id="v2cats"></div>
          <div class="v2-item-list" id="v2items"></div>
        </div>

        <!-- RIGHT: Selected scope + total + export -->
        <div class="v2-pane right pane-review">

          <!-- Wave 142: Customer + Claim inputs. Previously
               state.customer / state.claim could ONLY be populated
               via prefillFromLead — meaning a standalone estimate
               (no linked lead) had no way to enter customer info, the
               PDF was blank on every customer field, and Send-for-
               Signature failed at the "name + email required" gate.
               These inputs use data-customer / data-claim attributes
               to drive a delegated input handler that writes back to
               state in real time. syncCustomerInputs() reads from
               state and writes to these IDs on lead-prefill or
               draft-restore. -->
          <div class="v2-section">Customer</div>
          <div class="v2-field">
            <label>Name</label>
            <input type="text" id="v2custName" data-customer="name" placeholder="e.g. Sarah Smith" autocomplete="name">
          </div>
          <div class="v2-field">
            <label>Email</label>
            <input type="email" id="v2custEmail" data-customer="email" placeholder="e.g. sarah@example.com" autocomplete="email">
          </div>
          <div class="v2-field">
            <label>Phone</label>
            <input type="tel" id="v2custPhone" data-customer="phone" placeholder="e.g. (859) 555-0100" autocomplete="tel">
          </div>
          <div class="v2-field">
            <label>Property Address</label>
            <input type="text" id="v2custAddress" data-customer="address" placeholder="e.g. 123 Main St, Goshen, OH 45122" autocomplete="street-address">
          </div>

          <!-- Claim inputs only matter for insurance jobs but the
               state shape carries them regardless; rendering the
               whole block keeps the UI consistent (the rep can
               leave these blank for a cash job). -->
          <div class="v2-section">Insurance Claim</div>
          <div class="v2-field">
            <label>Carrier</label>
            <input type="text" id="v2claimCarrier" data-claim="carrier" placeholder="e.g. State Farm">
          </div>
          <div class="v2-field">
            <label>Claim Number</label>
            <input type="text" id="v2claimNumber" data-claim="number" placeholder="e.g. 04-1234-A">
          </div>
          <div class="v2-field">
            <label>Adjuster</label>
            <input type="text" id="v2claimAdjuster" data-claim="adjuster" placeholder="e.g. Mike Johnson">
          </div>
          <div class="v2-field">
            <label>Deductible</label>
            <input type="number" id="v2claimDeductible" data-claim="deductible" placeholder="e.g. 2500" min="0" step="50">
          </div>
          <!-- ACV (2026-09-25, deposit rule): the carrier scope's ACV line,
               before the deductible. The insurance deposit is the deductible
               plus the carrier's first check (ACV − deductible); blank = not
               known yet, and the paperwork says the ACV payment is due when
               the carrier releases it. Same claim.acv field the save payload
               and the insurance scope already carry. -->
          <div class="v2-field">
            <label>ACV (carrier scope, before deductible)</label>
            <input type="number" id="v2claimAcv" data-claim="acv" placeholder="Blank until the carrier's scope arrives" min="0" step="0.01" inputmode="decimal">
          </div>
          <div class="v2-field">
            <label>Date of Loss</label>
            <input type="date" id="v2claimDateOfLoss" data-claim="dateOfLoss">
          </div>
          <div class="v2-field">
            <label>Policy Number</label>
            <input type="text" id="v2claimPolicyNumber" data-claim="policyNumber" placeholder="e.g. POL-9988776">
          </div>

          <div class="v2-section">Selected Scope</div>
          <div id="v2scopeList">
            <div class="nbd-empty" style="padding:24px 8px;"><div class="ne-icon">🧾</div><div class="ne-msg">No items selected yet</div><div class="ne-sub">Pick from the catalog or load a preset.</div></div>
          </div>

          <!-- Custom lines (J-021, 2026-12-14): the rep's own words at one flat
               price, an optional add-on kept out of the total, and this
               estimate's overhead & profit / sales tax opt-in. -->
          <div class="v2-field v2-custom" id="v2customLines">
            <label for="v2customDesc">Custom line: your words, one flat price</label>
            <div class="v2-custom-row">
              <input type="text" id="v2customDesc" maxlength="600" placeholder="e.g. Seal and flash the wall joint" autocomplete="off">
              <input type="text" id="v2customAmt" inputmode="decimal" placeholder="$ price" autocomplete="off">
            </div>
            <label class="v2-field inline v2-check" for="v2customOpt">
              <span>Optional add-on (listed apart, not in the total)</span>
              <input type="checkbox" id="v2customOpt">
            </label>
            <label class="v2-field inline v2-check" for="v2customPick">
              <span>One of the options (Option 1 or 2: only the picked one is in the total)</span>
              <input type="checkbox" id="v2customPick">
            </label>
            <div class="v2-custom-cost" id="v2customCostRow" hidden>
              <label for="v2customCost">What it costs you (internal, never on the quote)</label>
              <input type="text" id="v2customCost" inputmode="decimal" placeholder="Blank = not entered" autocomplete="off">
            </div>
            <button type="button" class="v2-custom-add" data-action="add-custom-line">+ Add line</button>
            <div class="v2-custom-msg" id="v2customMsg" role="status" aria-live="polite"></div>
            <div class="v2-custom-off" id="v2customOff" role="status" aria-live="polite" hidden></div>
            <div id="v2optionalList"></div>
          </div>

          <!-- Roof details (2026-12-28): each one picked prints a line under
               What Is Included; one left blank prints nothing. -->
          <div class="v2-field" id="v2roofDetails" role="group" aria-labelledby="v2roofDetailsTitle" hidden>
            <div class="v2-rd-title" id="v2roofDetailsTitle">Roof details on the quote</div>
            <label for="v2rdValley">Valleys</label>
            <select id="v2rdValley" data-roofdetail="valley">
              <option value="">Not picked</option>
              <option value="open">Open metal</option>
              <option value="closed">Closed-cut</option>
              <option value="california">California style</option>
              <option value="woven">Woven</option>
              <option value="none">No valleys on this roof</option>
            </select>
            <div class="v2-rd-row">
              <div>
                <label for="v2rdBoot">Pipe boot color</label>
                <input type="text" id="v2rdBoot" data-roofdetail="boot" list="v2rdBootColors" maxlength="40" placeholder="Pick or type" autocomplete="off">
              </div>
              <div>
                <label for="v2rdDrip">Drip edge color</label>
                <input type="text" id="v2rdDrip" data-roofdetail="drip" list="v2rdDripColors" maxlength="40" placeholder="Pick or type" autocomplete="off">
              </div>
            </div>
            <datalist id="v2rdBootColors"><option value="Black"></option><option value="Brown"></option><option value="Gray"></option><option value="White"></option></datalist>
            <datalist id="v2rdDripColors"><option value="White"></option><option value="Brown"></option><option value="Black"></option><option value="Mill finish"></option></datalist>
            <div class="v2-rd-note" id="v2rdNote" role="status" aria-live="polite"></div>
          </div>

          <!-- Ohio ORC 4722.04 payment terms (2026-10-11, deposit-rule.js): on an
               Ohio job over $25,000 only 10% may be taken before work
               begins, plus 75% of any special-order, non-returnable item. Both
               inputs are optional and show up in the deposit line below. -->
          <div class="v2-field" id="v2ohioTerms">
            <label for="v2specialOrder">Special-order materials ($) &mdash; non-returnable items on this estimate</label>
            <input type="number" id="v2specialOrder" data-state="specialOrderAmount" placeholder="Blank = none" min="0" step="0.01" inputmode="decimal">
            <label class="v2-field inline v2-check" for="v2constructionLoan">
              <span>Construction-loan job (lender pays; Ohio 10% limit not applied)</span>
              <input type="checkbox" id="v2constructionLoan" data-state="constructionLoan">
            </label>
          </div>

          <!-- Workmanship warranty (2026-12-31): for work with no roof or siding package. -->
          <div class="v2-field" id="v2warranty" hidden>
            <label for="v2workmanshipYears">Workmanship warranty on this estimate, in years</label>
            <input type="number" id="v2workmanshipYears" data-state="workmanshipYears" min="0" max="50" step="1" inputmode="numeric" aria-describedby="v2warrantyDefault v2warrantyHint">
            <div class="v2-rd-note" id="v2warrantyDefault"></div>
            <label for="v2workmanshipText" class="v2-war-lbl">Your own warranty words (blank = the standard sentence)</label>
            <textarea id="v2workmanshipText" data-state="workmanshipText" rows="2" maxlength="400" aria-describedby="v2warrantyHint"></textarea>
            <div class="v2-rd-note" id="v2warrantyHint" role="status" aria-live="polite"></div>
          </div>

          <!-- Cover note (2026-12-29, switch estimateCoverNote): estimate-cover-note.js draws it. -->
          <div class="v2-field" id="v2coverNote" hidden></div>

          <!-- CRM-046 (2026-12-14): one structured valid-through date, shown on
               the customer record and printed on the PDF from the same value. -->
          <div class="v2-field" id="v2validThroughField">
            <label for="v2validThrough">Estimate valid through</label>
            <input type="date" id="v2validThrough" data-state="validThrough" aria-describedby="v2validThroughHint">
            <div class="v2-hint" id="v2validThroughHint" style="font-size:11px;color:var(--m,#888);">Blank = 30 days from the estimate date. A year from now at most.</div>
          </div>

          <!-- Game plan row 20 (2026-12-17): the tax and Overhead & Profit lines
               are this estimate's choice, not forced. Both off = as before. -->
          <div class="v2-field" id="v2lineChoices">
            <label class="v2-field inline v2-check" for="v2ohpInPrices">
              <span>Include overhead &amp; profit in the line prices (same total, no O&amp;P line)</span>
              <input type="checkbox" id="v2ohpInPrices" data-state="ohpInPrices">
            </label>
            <label class="v2-field inline v2-check" for="v2noOhp">
              <span>No overhead &amp; profit on this estimate (the total drops by the O&amp;P)</span>
              <input type="checkbox" id="v2noOhp" data-optin="ohpOn">
            </label>
            <label class="v2-field inline v2-check" for="v2noSalesTax">
              <span>No sales tax on this estimate (the total drops by the tax)</span>
              <input type="checkbox" id="v2noSalesTax" data-state="noSalesTax">
            </label>
          </div>

          <div class="v2-total-card">
            <div class="v2-total-lbl">Grand Total</div>
            <div class="v2-total-val" id="v2total">$0</div>
            <div class="v2-deposit" id="v2deposit" aria-live="polite"></div>
            <div class="v2-rollup" id="v2rollup"></div>
          </div>
          <div class="v2-crew" id="v2crew" hidden></div>

          <div class="v2-field v2-disc" id="v2discountField">
            <label for="v2discountWhatIf">Thinking about a discount? (internal, never on the quote)</label>
            <input type="number" id="v2discountWhatIf" data-state="discountWhatIf" inputmode="decimal" min="0" step="1" placeholder="Amount before tax, e.g. 500" aria-describedby="v2discountImpact">
            <div class="v2-disc-impact" id="v2discountImpact" aria-live="polite"></div>
          </div>

          <div class="v2-section">Photos</div>
          <div id="v2photosHint" style="font-size:11px;color:var(--m,#888);margin-bottom:8px;">
            Tap photos to include them on this estimate — they show in the
            homeowner presentation, the printed quote, and the shared link.
          </div>
          <div id="v2photosGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px;"></div>
          <div id="v2ownPages" hidden></div>

          <!-- What the homeowner sees on each line (2026-12-29, flag quoteLineSwitches; estimate-line-view.js). -->
          <div class="v2-field" id="v2lineView" role="group" aria-labelledby="v2lineViewTitle" hidden>
            <div class="v2-rd-title" id="v2lineViewTitle">What the homeowner sees on each line</div>
            <label class="v2-field inline v2-check" for="v2lvPick">
              <span>Choose for this estimate</span>
              <input type="checkbox" id="v2lvPick" data-lineview="pick">
            </label>
            <div id="v2lvBoxes" hidden>
              <label class="v2-field inline v2-check" for="v2lv-qty"><span>Quantity</span><input type="checkbox" id="v2lv-qty" data-lineview="qty"></label>
              <label class="v2-field inline v2-check" for="v2lv-unit"><span>Unit price (needs quantity and line total)</span><input type="checkbox" id="v2lv-unit" data-lineview="unit"></label>
              <label class="v2-field inline v2-check" for="v2lv-line"><span>Line total</span><input type="checkbox" id="v2lv-line" data-lineview="line"></label>
              <label class="v2-field inline v2-check" for="v2lv-section"><span>Section totals (Labor, Roofing Materials...)</span><input type="checkbox" id="v2lv-section" data-lineview="section"></label>
            </div>
            <div class="v2-rd-note" id="v2lvNote" role="status" aria-live="polite"></div>
          </div>

          <div class="v2-section">Preview / Export</div>
          <div class="v2-export-btns">
            <button type="button" data-action="finalize" data-arg="insurance-scope" title="The full itemized copy: every line with its quantity, for the insurer and the file">📋 Itemized copy</button>
            <button type="button" data-action="finalize" data-arg="retail-quote" title="The Customer Total copy: scope, total and packages, no minor line pricing">💼 Customer Total copy</button>
            <button type="button" data-action="finalize" data-arg="single-quote">📄 Single Quote</button>
            <button type="button" data-action="finalize" data-arg="claim-version" title="The like-kind scope only, with quantities and a total: no packages, no upgrades, no payment terms. For insurance documentation">🗂 Claim version</button>
            <button type="button" id="v2plainScopeBtn" data-action="finalize" data-arg="plain-scope" hidden title="For the insurer: plain names, quantities and one total. The exact products stay on this estimate">📝 Plain scope</button>
            <button type="button" id="v2buildScopeBtn" data-action="finalize" data-arg="build-scope" hidden title="For the crew: exact products, where they go, how they go on and the photos to take. No prices">🔨 Build scope</button>
            <button type="button" data-action="finalize" data-arg="internal-view">🔒 Internal</button>
          </div>

          <div class="v2-section">Send to Homeowner</div>
          <div class="v2-packet" role="group" aria-label="What the homeowner gets">
            <button type="button" id="v2packetFull" class="v2-packet-opt active" data-action="set-packet" data-arg="full" aria-pressed="true">📦 Full packet</button>
            <button type="button" id="v2packetPaper" class="v2-packet-opt" data-action="set-packet" data-arg="paperwork" aria-pressed="false">📄 Paperwork only</button>
          </div>
          <div id="v2packetHint" class="v2-packet-hint"></div>
          <div id="v2packetPhotos" class="v2-packet-photos" hidden></div>
          <button id="v2sendHoBtn" type="button" class="btn btn-orange v2-send-ho" data-action="send-to-homeowner">
            📲 Send to homeowner
          </button>
          <div id="v2shareStatus" class="v2-share-status" aria-live="polite"></div>
          <div id="v2shareBox" class="v2-share-box" hidden></div>

          <div class="v2-section">Present</div>
          <button type="button" class="btn btn-ghost" data-action="present"
            style="width:100%;justify-content:center;padding:12px;margin-bottom:6px;border-color:var(--green,#2ecc8a);color:var(--green,#2ecc8a);">
            🎁 Present to Homeowner
          </button>

          <div class="v2-section">Save</div>
          <button id="v2saveBtn" type="button" class="btn btn-orange" data-action="save"
            style="width:100%;justify-content:center;padding:14px;">
            💾 Save Estimate to Customer
          </button>
          <button id="v2saveCopyBtn" type="button" class="btn btn-ghost v2-save-copy" data-action="save-copy" hidden>
            📄 Save as copy
          </button>
          <div id="v2saveStatus" class="v2-status" role="status" aria-live="polite"></div>

          <div class="v2-section">E-Signature</div>
          <button id="v2signPhoneBtn" type="button" class="btn btn-ghost v2-sign-phone" data-action="sign-on-phone">
            📱 Sign on this phone
          </button>
          <div id="v2kyNote" class="v2-ky-note" hidden>
            Kentucky insurance job: sign on this phone or with the generated contract — both carry the
            KRS 367.624 notices and the cancellation form. E-mail e-signature is off for this job.
          </div>
          <button id="v2kyContractBtn" type="button" class="btn btn-ghost v2-ky-contract" data-action="ky-contract" hidden>
            📄 Generate contract (Kentucky notices)
          </button>
          <div class="v2-cosign" id="v2cosign">
            <label class="v2-cosign-lbl" for="v2coName">Co-owner signing too? (optional — signs after the homeowner)</label>
            <input id="v2coName" class="v2-cosign-in" type="text" autocomplete="off" placeholder="Co-owner full name">
            <input id="v2coEmail" class="v2-cosign-in" type="email" autocomplete="off" inputmode="email" placeholder="Co-owner email">
          </div>
          <button id="v2signBtn" type="button" class="btn btn-ghost" data-action="send-for-signature"
            style="width:100%;justify-content:center;padding:12px;margin-bottom:6px;border-color:var(--orange,#BD5728);color:var(--orange,#BD5728);">
            ✍️ Send for Signature
          </button>
          <div id="v2signStatus" class="v2-status" role="status" aria-live="polite"></div>
        </div>
      </div>

      <!-- Phase 1b (RoofLink rebuild): mobile step bar. Under 1000px the
           three panes become STEPS — Setup → Items → Review — instead of
           one giant stacked scroll, with the live total always visible.
           Desktop (3-column grid) is untouched; the bar is display:none
           there. Tapping the total jumps to Review. -->
      <div class="v2-mstep-bar" id="v2mStepBar">
        <button type="button" class="v2-mstep-btn active" data-action="mstep" data-arg="1">① Setup</button>
        <button type="button" class="v2-mstep-btn" data-action="mstep" data-arg="2">② Items</button>
        <button type="button" class="v2-mstep-btn" data-action="mstep" data-arg="3">③ Review</button>
        <button type="button" class="v2-mstep-total" id="v2mTotal" data-action="mstep" data-arg="3">$0</button>
      </div>

      <!-- Undo for a removed scope line (2026-09-25, estimate#6). -->
      <div class="v2-undo" id="v2Undo" role="status" aria-live="polite">
        <span class="v2-undo-msg"></span>
        <button type="button" data-action="undo-remove">Undo</button>
      </div>
    `;
    document.body.appendChild(modal);

    // ─────────────────────────────────────────────────────
    // Wrap each .v2-section header's following siblings into
    // a .v2-section-content block so the section can be
    // collapsed by toggling a class on the header. This runs
    // once, right after the modal DOM is created.
    // ─────────────────────────────────────────────────────
    modal.querySelectorAll('.v2-pane').forEach(pane => {
      const sections = Array.from(pane.querySelectorAll('.v2-section'));
      sections.forEach((hdr, i) => {
        const next = sections[i + 1] || null;
        const wrapper = document.createElement('div');
        wrapper.className = 'v2-section-content';
        // Move every sibling between this header and the next header
        // (or the end of the pane) into the wrapper.
        let cursor = hdr.nextSibling;
        while (cursor && cursor !== next) {
          const toMove = cursor;
          cursor = cursor.nextSibling;
          wrapper.appendChild(toMove);
        }
        hdr.parentNode.insertBefore(wrapper, next);
      });

      // On screens ≤1000px, start with only the BULKY, optional sections
      // collapsed. Phone audit 2026-09-25 (estimate#2): this used to collapse
      // EVERYTHING except the catalog "so the items list is front-and-center"
      // — a rule from the one-long-stacked-scroll era (2026-04). The Phase 1b
      // step bar (2026-07) already gives each pane its own screen, so the
      // rule left Setup as five bare headers with no input visible, and put
      // the scope list, the Grand Total card and Save behind taps on Review —
      // including a reopened estimate, which open() lands on Review precisely
      // so the rep can LOOK at it. Measurements, scope, total, save, present
      // and sign stay open; claim fields, the photo grid and the deal-room
      // button start folded (one tap away, and none is on the main path).
      if (window.innerWidth <= 1000) {
        const FOLDED_ON_PHONE = ['insurance claim', 'photos', 'close board'];
        pane.querySelectorAll('.v2-section').forEach(hdr => {
          const txt = (hdr.textContent || '').trim().toLowerCase();
          if (FOLDED_ON_PHONE.includes(txt)) hdr.classList.add('collapsed');
        });
      }
    });

    // Associate each field label with its control (2026-09-25, estimate#3/#4
    // sibling): the markup's bare <label>s had no for=, so tapping a label
    // never reached its input and screen readers announced unlabeled fields.
    // One control per .v2-field; rows that are themselves a <label> (the
    // .v2-check checkbox rows) already wrap theirs.
    modal.querySelectorAll('.v2-field').forEach(field => {
      const lbl = field.querySelector(':scope > label');
      const ctl = field.querySelectorAll(':scope > input[id], :scope > select[id]');
      if (lbl && ctl.length === 1 && !lbl.htmlFor) lbl.htmlFor = ctl[0].id;
    });

    // Click-to-toggle. Delegation keeps it robust against re-renders
    // inside the sections.
    modal.addEventListener('click', (ev) => {
      const hdr = ev.target.closest('.v2-section');
      if (!hdr || !modal.contains(hdr)) return;
      // Ignore clicks inside inputs/buttons that happen to be inside a
      // section header (shouldn't happen given the markup, but defensive).
      if (ev.target.closest('input, select, textarea, button')) return;
      hdr.classList.toggle('collapsed');
    });

    // ─────────────────────────────────────────────────────
    // CSP-strict-safe delegated click handler. Every button in
    // the modal uses data-action + optional data-arg instead of
    // an inline onclick attribute. One listener dispatches them
    // all so the file runs clean under the Report-Only CSP
    // (script-src-attr 'none').
    // ─────────────────────────────────────────────────────
    // Call to Close P1: a call-prefilled estimate autosaves only once the rep
    // acts (a real tap or keystroke; navigation and V3's own clicks do not count).
    const _callActs = (ev) => {
      if (state._callPrefillClean && _callIsAct(ev)) _callUserActed();
    };
    ['click', 'input', 'change'].forEach((t) => modal.addEventListener(t, _callActs, true));

    modal.addEventListener('click', (ev) => {
      const target = ev.target.closest('[data-action]');
      if (!target || !modal.contains(target)) return;
      // Skip non-button elements that happen to have data-action
      // further up the chain (inputs handle their own events below).
      if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return;

      const action = target.dataset.action;
      const arg    = target.dataset.arg;
      switch (action) {
        case 'close':
          close();
          break;
        case 'add-custom-line': {
          // J-021: a custom line in the rep's words at one flat price.
          const d = document.getElementById('v2customDesc');
          const a = document.getElementById('v2customAmt');
          const o = document.getElementById('v2customOpt');
          const k = document.getElementById('v2customPick');
          const c = document.getElementById('v2customCost');
          const msg = document.getElementById('v2customMsg');
          const both = !!(o && o.checked && k && k.checked);
          const badCost = !!(c && c.value.trim()) && _customCents(c.value) == null;
          const ok = !both && !badCost && addCustomLine({ desc: d && d.value, amount: a && a.value,
            optional: !!(o && o.checked), pick: !!(k && k.checked), cost: c && c.value });
          if (msg) msg.textContent = ok ? '' : both ? 'Tick one box: an add-on, or one of the options.'
            : badCost ? 'Type your cost like 300 or 300.00, or leave it blank.'
              : 'Type what the line is and a price, like 450 or 450.00, or 0 for something included.' + ((o && o.checked) || (k && k.checked) ? ' An option or an add-on needs a price.' : '');
          // The options box stays ticked: Option 2 comes right after Option 1.
          if (ok) { if (d) d.value = ''; if (a) a.value = ''; if (c) c.value = ''; if (o) o.checked = false; }
          break;
        }
        case 'use-option':
          if (target.dataset.code) pickOption(target.dataset.code);
          break;
        case 'edit-desc': {
          const item = target.closest('.v2-scope-item');
          const code = target.dataset.code || (item && item.dataset.code);
          if (code) _openRowEditor(code, 'desc');
          break;
        }
        case 'edit-cost': {
          const item = target.closest('.v2-scope-item');
          if (item && item.dataset.code) _openRowEditor(item.dataset.code, 'cost');
          break;
        }
        case 'remove-optional':
          if (target.dataset.code) removeOptionalLine(target.dataset.code);
          break;
        case 'pick-customer':
          pickCustomer();
          break;
        case 'mstep':
          // Phase 1b: mobile step bar — Setup(1) / Items(2) / Review(3).
          if (arg) setMobileStep(arg);
          break;
        case 'set-mode':
          if (arg) setMode(arg);
          break;
        case 'set-job-mode':
          if (arg) setJobMode(arg);
          break;
        case 'set-tier':
          // W142: change Good/Better/Best tier from inside the modal.
          // Updates state, repaints the active button, recalculates
          // grand total. catalog-mode tier feeds resolveEstimate;
          // per-SQ mode tier picks the locked rate from
          // estimate-config.js TIER_RATES. (Body extracted to
          // setTierChoice so Phase-3 presentation tier cards share it.)
          if (arg) setTierChoice(arg);
          break;
        case 'set-roof-brand':
          if (arg) setRoofBrand(arg);
          break;
        case 'call-clear':
          // Call to Close P1: × on a "from call" chip puts the old value back.
          if (arg) _callPrefillClear(arg);
          break;
        case 'call-template':
          if (arg) _callPrefillTemplate(arg);
          break;
        case 'cp-work-kind':
          // Roof Care Plan: the rep says what kind of work this is.
          setWorkKind(arg);
          break;
        case 'present':
          // Phase 3: homeowner-facing Good/Better/Best compare screen.
          openPresentation();
          break;
        case 'toggle-photo':
          if (arg) togglePhoto(arg);
          break;
        case 'set-packet':
          if (arg) setPacket(arg);
          break;
        case 'toggle-packet-photo':
          if (arg) togglePacketPhoto(arg);
          break;
        case 'pres-tier':
          if (arg) { setTierChoice(arg); openPresentation(); }
          break;
        case 'pres-close':
          closePresentation();
          break;
        case 'pres-sign':
          closePresentation();
          // Kentucky insurance job: the e-mail e-signature body has no KRS
          // 367.624 notices — sign on this phone (the deal page carries them).
          if (_kySigningBlocked()) signOnThisPhone();
          else sendForSignature({ inPerson: true });
          break;
        case 'load-preset':
          if (arg) loadPreset(arg);
          break;
        case 'open-job-templates':
          // Job-template picker (job-templates-ui.js, same bundle). Inserts
          // its selection back through addScopeEntries below.
          if (window.JobTemplatesUI && typeof window.JobTemplatesUI.openPickerForScope === 'function') {
            window.JobTemplatesUI.openPickerForScope();
          }
          break;
        case 'finalize':
          // finalize is async; an unhandled rejection used to fail silently
          // after the "Rendering…" toast — no modal, no message.
          if (arg) finalize(arg).catch(e => {
            console.error('[V2 finalize] failed:', e);
            if (typeof window.showToast === 'function') window.showToast('Preview failed: ' + ((e && e.message) || 'unknown error') + ' — try again.', 'error');
          });
          break;
        case 'send-to-homeowner':
        case 'create-deal-room':
          // One flow (2026-10-03): save → deal → link → share sheet, and the
          // builder stays open. "Create Deal Room" used to skip the save.
          sendToHomeowner();
          break;
        case 'sign-on-phone':
          signOnThisPhone();
          break;
        case 'ky-contract':
          openKyContract();
          break;
        case 'share-native':
          _shareNative(false);
          break;
        case 'share-mark':
          // An Email link: the anchor opens Mail itself. A Text link waits
          // for the server's "ok to text?" first (R6-3-2, _textShare).
          if (arg === 'sms') { ev.preventDefault(); _textShare(); break; }
          _markShared('email');
          break;
        case 'share-copy':
          _copyShareLink();
          break;
        case 'save':
          save();
          break;
        case 'save-copy':
          saveAsCopy();
          break;
        case 'auto-measure':
          autoMeasure();
          break;
        case 'import-quickmeasure':
          importQuickMeasure();
          break;
        case 'area-slope':
          _areaSlope(arg === 'undo');
          break;
        case 'send-for-signature':
          sendForSignature();
          break;
        case 'sign-copy':
          _copySignLink();
          break;
        case 'set-category':
          setCategory(arg || 'all');
          break;
        case 'add-to-scope': {
          const code = target.dataset.code;
          if (code) addToScope(code);
          break;
        }
        case 'charge-outside':
          if (target.dataset.code) _chargeOutside(target.dataset.code);
          break;
        case 'remove-from-scope': {
          const item = target.closest('.v2-scope-item');
          const code = item && item.dataset.code;
          if (code) removeFromScope(code);
          break;
        }
        case 'remove-selected': {
          // × in the Items step's "✓ Selected" view. Its own case because
          // those rows are .v2-item cards, not .v2-scope-item — and the
          // code sits on the button itself.
          const code = target.dataset.code;
          if (code) removeFromScope(code);
          break;
        }
        case 'override-qty': {
          const item = target.closest('.v2-scope-item');
          const code = item && item.dataset.code;
          if (code) overrideQty(code);
          break;
        }
        case 'edit-note': {
          const item = target.closest('.v2-scope-item');
          const code = item && item.dataset.code;
          if (code) overrideNote(code);
          break;
        }
        // Inline row editor (2026-09-25, estimate#6) + the undo bar.
        case 'row-edit-apply':
          commitRowEditor('apply');
          break;
        case 'row-edit-auto':
          commitRowEditor('auto');
          break;
        case 'row-edit-clear':
          commitRowEditor('clear');
          break;
        case 'row-edit-cancel':
          _closeRowEditor();
          break;
        case 'undo-remove':
          undoRemove();
          break;
      }
    });

    // Enter applies / Escape cancels the inline row editor. Escape stops here
    // so it cancels the edit rather than bubbling to a page-level handler.
    modal.addEventListener('keydown', (ev) => {
      if (!ev.target || ev.target.id !== 'v2RowEditInput') return;
      if (ev.key === 'Enter') { ev.preventDefault(); commitRowEditor('apply'); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); _closeRowEditor(); }
    });

    // ─────────────────────────────────────────────────────
    // CSP-strict-safe delegated input/change handler. Every
    // measurement input / select / checkbox has data-field set
    // to the state key it updates. One listener pipes them all
    // through updateMeasurement().
    // The search input uses data-action="search" instead so
    // it routes to setSearch() (it's not a measurement field).
    // ─────────────────────────────────────────────────────
    const fieldInputHandler = (ev) => {
      const el = ev.target;
      if (!el || !modal.contains(el)) return;

      // Search input → setSearch
      if (el.dataset.action === 'search') {
        setSearch(el.value);
        return;
      }
      // J-021: this estimate's "No overhead & profit" box (ticked = O&P off).
      if (el.dataset.optin) {
        if (ev.type === 'change') setOptIn(el.dataset.optin, !el.checked);   // render() autosaves
        return;
      }
      if (el.dataset.optionname) {
        if (ev.type === 'change') setOptionName(el.dataset.optionname, el.value);
        return;
      }
      if (el.dataset.optionwarranty) {
        if (ev.type === 'change') setWorkmanship({ [el.dataset.part]: el.value }, el.dataset.optionwarranty);
        return;
      }
      // W142: customer/claim/top-level state inputs
      if (el.dataset.customer) {
        state.customer = state.customer || {};
        state.customer[el.dataset.customer] = el.value;
        // Typed in this session: saved on a customer that has none without a
        // question (a value that came with a stored estimate is asked about).
        if (el.dataset.customer === 'email' || el.dataset.customer === 'phone') {
          (state._typed = state._typed || {})[el.dataset.customer] = true;
        }
        // If the customer's property address is being typed and the
        // separate "auto-measure" address input is empty, mirror it
        // so the rep doesn't have to type the address twice.
        if (el.dataset.customer === 'address') {
          const measureAddr = document.getElementById('v2measureAddr');
          if (measureAddr && !measureAddr.value) measureAddr.value = el.value;
          // The address decides whether e-mail signing is on (Kentucky gate).
          _applyKySigningGate();
        }
        saveDraftDebounced();
        return;
      }
      if (el.dataset.claim) {
        state.claim = state.claim || {};
        const key = el.dataset.claim;
        // Deductible coerces to number; ACV to a number or null (blank = not
        // known yet — never 0, which would read as "carrier pays nothing");
        // other claim fields stay strings.
        state.claim[key] = (key === 'deductible')
          ? (Number(el.value) || 0)
          : (key === 'acv')
            ? ((el.value !== '' && isFinite(Number(el.value)) && Number(el.value) > 0) ? Number(el.value) : null)
            : el.value;
        // The deposit follows the deductible and the ACV (deposit-rule.js).
        if (key === 'deductible' || key === 'acv') renderDepositLine();
        saveDraftDebounced();
        return;
      }
      if (el.dataset.roofdetail) {
        _setRoofDetail(el.dataset.roofdetail, el.value);
        saveDraftDebounced();
        return;
      }
      if (el.dataset.lineview) {
        _setLineView(el.dataset.lineview, el.checked === true);
        saveDraftDebounced();
        return;
      }
      if (el.dataset.crew) { _crewTyped(el.dataset.crew, el.value); return; }
      if (el.dataset.state) {
        const key = el.dataset.state;
        // Only the keys we explicitly support — defense against a
        // future field that accidentally writes to e.g. state.scope.
        if (key === 'specialOrderAmount') {
          const n = Number(el.value);
          state.specialOrderAmount = (el.value !== '' && isFinite(n) && n > 0) ? n : null;
          renderDepositLine();
          saveDraftDebounced();
          return;
        }
        if (key === 'constructionLoan') {
          state.constructionLoan = el.checked === true;
          renderDepositLine();
          saveDraftDebounced();
          return;
        }
        if (key === 'validThrough') {
          const typed = _v2TypedDay(el.value);
          state.validThrough = typed.day;
          const hint = document.getElementById('v2validThroughHint');
          if (hint) hint.textContent = typed.hint;
          saveDraftDebounced();
          return;
        }
        if (key === 'workmanshipYears' || key === 'workmanshipText') {
          // On leaving the box: "10" passes through "1" while it is typed.
          if (ev.type === 'change') setWorkmanship({ [key === 'workmanshipYears' ? 'years' : 'text']: el.value });
          return;
        }
        if (key === 'ohpInPrices' || key === 'noSalesTax') {
          state[key] = el.checked === true;
          state._reopenedClean = false;   // a price choice → re-resolve, like county
          render();
          saveDraftDebounced();
          return;
        }
        if (key === 'discountWhatIf') {
          // A what-if: no reprice, no draft save (it is never kept).
          state.discountWhatIfCents = _discountInputCents(el.value);
          renderDiscountImpact();
          return;
        }
        if (key === 'county') {
          state.county = el.value;
          state._reopenedClean = false;   // 3B: county (tax) change → re-resolve
          render();
          saveDraftDebounced();
        }
        return;
      }
      // Measurement field → updateMeasurement
      const field = el.dataset.field;
      if (!field) return;
      const value = (el.type === 'checkbox') ? el.checked : el.value;
      updateMeasurement(field, value);
    };
    // input fires for text/number/search; change fires for select/checkbox
    modal.addEventListener('input', fieldInputHandler);
    modal.addEventListener('change', fieldInputHandler);
  }

  // ═════════════════════════════════════════════════════════
  // State management
  // ═════════════════════════════════════════════════════════

  // A new cash shingle roof goes out as a package, never by line (Joe, 2026-12-28): by
  // line it came out under the package price of the same roof. Repairs, insurance, roofs
  // with no package (metal, cedar, designer, flat) and estimates saved by line stay as
  // they are. It is this company's rule; another company picks its own way.
  const PACKAGE_SHINGLES = ['shingles-3tab', 'shingles-arch', 'shingles-impact', 'shingles-cool'];
  function _cashRoofPackaged() {
    const rs = window.NBDRoofSystems, cat = window.NBD_XACT_CATALOG;
    if (state.jobMode !== 'cash' || state.workKind === 'repair' || state.cashByLine || !rs || !rs.isPlatform() || !cat || !cat.byCode) return false;
    return (state.scope || []).some((s) => {
      const i = s && !s.savedItem && cat.byCode[s.code], q = s && s.overrides && s.overrides.qty;
      // A typed count of shingles with no kind of work said may be a patch.
      return !!i && PACKAGE_SHINGLES.indexOf(i.sub) !== -1 && (state.workKind === 'replacement' || q === undefined || q === null || q === '');
    });
  }
  function _syncCashRoof() {
    const on = _cashRoofPackaged();
    if (on ? state.mode === 'line-item' : (state.modeForced && state.mode === 'per-sq')) {
      state.mode = on ? 'per-sq' : 'line-item';
      state.modeForced = on;
      state._reopenedClean = false;
      _layersChanged();
    }
    if (!on) state.modeForced = false;
    _syncModeToggles();
    const byLine = document.getElementById('v2modeLine');
    if (byLine) byLine.disabled = on;
  }

  function setMode(mode) {
    const changed = state.mode !== mode;
    state.mode = mode;
    state.modeForced = false;
    if (changed) _layersChanged();
    state._reopenedClean = false;   // 3B: mode change → re-resolve
    document.getElementById('v2modePerSq').classList.toggle('active', mode === 'per-sq');
    document.getElementById('v2modeLine').classList.toggle('active', mode === 'line-item');
    render();
  }

  // Per-SQ only prices when the overlay applies (Cash + a roof area). Without
  // this, picking Per-SQ on a fresh Insurance estimate silently kept
  // line-item pricing and the Settings tier rates looked dead.
  // ── Roof details on the quote (2026-12-28) ─────────────────────────
  // `src` is the builder state or a saved doc; null when nothing is picked.
  function _roofDetailsOf(src) {
    const S = window.NBDEstimateScope;
    return (S && S.cleanRoofDetails) ? S.cleanRoofDetails(src && src.roofDetails) : null;
  }
  // Does the quote for this estimate print them? EstimateFinalization decides.
  function _roofDetailsPrint(estimate) {
    const EF = window.EstimateFinalization;
    return !!(EF && EF.roofDetailsApply && EF.roofDetailsApply(estimate));
  }
  // Is this scope, as it stands, a job whose quote prints them?
  function _roofDetailsOn() {
    return _roofDetailsPrint(Object.assign({
      lines: (state.scope || []).map((s) => ({ code: String((s && s.code) || '') })), workKind: state.workKind, priceMode: _perSqOverlayApplies() ? 'per-sq' : 'line-item',
    }, state.jobType || {}));
  }
  // Valley metal is charged only when open metal is the pick, or nobody picked
  // (Joe, 2026-12-28). Closed-cut, California style and woven use the shingles.
  // Cash quotes only: a claim scope is priced by line, for what is on the house.
  // The rep's reminder still points the metal out on both.
  function _valleyMetalUnpicked() {
    const S = window.NBDEstimateScope, v = (_roofDetailsOf(state) || {}).valley;
    return state.jobMode !== 'insurance' && !!(v && v !== 'open' && S && S.VALLEY_TYPES && S.VALLEY_TYPES[v]);
  }
  // Takes the metal off a new quote, and puts it back where it was when the
  // pick goes back. An estimate that is already saved keeps its lines: the rep
  // sees the reminder and decides. Returns true when the price inputs moved.
  function _syncValleyMetal() {
    if (window._editingEstimateId || window._v2SavedEstimateId) { state._valleyMetalOff = null; return false; }
    const m = state.measurements || {}, off = state._valleyMetalOff;
    if (_valleyMetalUnpicked() && _roofDetailsOn()) {
      const lines = (state.scope || []).filter((x) => x && VALLEY_METAL.test(x.code)), lf = Number(m.valleyMetalLf) || 0;
      if (!lines.length && !lf) return false;
      const at = state.scope.indexOf(lines[0]);
      state._valleyMetalOff = { lines: lines.length ? lines : (off && off.lines) || [], at: lines.length ? at : (off ? off.at : 0), lf: lf || (off && off.lf) || 0 };
      state.scope = state.scope.filter((x) => lines.indexOf(x) === -1);
      state.measurements = Object.assign({}, m, { valleyMetalLf: 0 });
    } else if (off) {
      state._valleyMetalOff = null;
      const has = state.scope.some((x) => x && /^RFG VLY-/.test(x.code)), next = state.scope.slice();
      if (!has) next.splice(Math.min(off.at, next.length), 0, ...off.lines);
      state.scope = has ? next : _v2PlainSlots(next, _v2TierPartsApply() ? state.tier : '');
      if (off.lf && !(Number(m.valleyMetalLf) > 0)) state.measurements = Object.assign({}, m, { valleyMetalLf: off.lf });
    } else return false;
    state._reopenedClean = false;
    syncMeasurementInputs();
    return true;
  }
  function _setRoofDetail(key, value) {
    state.roofDetails = Object.assign({}, state.roofDetails, { [key]: value });
    if (key === 'valley' && _syncValleyMetal()) render(); else _paintRoofDetails();
  }
  // ── What the homeowner sees on each line (2026-12-29) ──────────────
  // estimate-line-view.js decides what prints; here the rep picks. The box is
  // behind flag quoteLineSwitches. An estimate that already carries picks keeps
  // and prints them with the flag off.
  function _lineViewOn() {
    return !!(window.NBDEstimateLineView && window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('quoteLineSwitches'));
  }
  function _lineViewPicks(from) {
    const V = window.NBDEstimateLineView, lv = (from || state).lineView;
    if (!V || lv === false) return null;
    return lv || (_lineViewOn() ? V.companyDefault(window._companyProfile) : null);
  }
  // The estimate with its picks and the fields that say whether they apply (package, insurance), as it saves.
  function _withLineView(estimate, from) {
    return Object.assign({}, estimate, { lineView: _lineViewPicks(from), mode: estimate.mode || from.jobMode, depositPlan: estimate.depositPlan || _depositPlanFor(estimate, from.claim, from.jobMode) });
  }
  // The rows of the estimate as it saves, so this screen's copies and the saved estimate's papers print the same ones.
  function _customerLinesOf(estimate) {
    const V = window.NBDEstimateLineView;
    if (!V || !estimate || !_lineViewPicks()) return null;
    return V.customerLines(Object.assign(_withLineView(estimate, state), { rows: _savedRowsOf(estimate, state), grandTotal: estimate.total }));
  }
  function _setLineView(key, on) {
    const V = window.NBDEstimateLineView, now = _lineViewPicks();
    if (!V) return;
    if (key !== 'pick') state.lineView = Object.assign({}, now || V.START, { [key]: on });
    else if (!on) state.lineView = false;
    else if (!now) state.lineView = V.companyDefault(window._companyProfile) || Object.assign({}, V.START);
    _paintLineView();
  }
  function _paintLineView() {
    const box = document.getElementById('v2lineView');
    if (!box) return;
    const V = window.NBDEstimateLineView;
    // An insurance scope keeps its own lines; so does a claim customer priced in Cash (the deposit rule's Kentucky hold).
    box.hidden = !_lineViewOn() || V.blocked({ mode: state.jobMode, depositPlan: _depositPlanFor({ total: 1000, mode: state.jobMode }, state.claim, state.jobMode) }) === 'insurance';
    if (box.hidden) return;
    const pack = _perSqOverlayApplies(), raw = pack ? null : _lineViewPicks(), v = V.clean(raw);
    const pick = document.getElementById('v2lvPick'), boxes = document.getElementById('v2lvBoxes'), note = document.getElementById('v2lvNote');
    if (pick) { pick.checked = !!v; pick.disabled = pack; }
    if (boxes) boxes.hidden = !v;
    V.KEYS.forEach((k) => {
      const el = document.getElementById('v2lv-' + k);
      if (!el || !v) return;
      el.checked = v[k];
      if (k === 'unit') el.disabled = !(v.qty && v.line);
    });
    if (note) {
      note.textContent = pack ? 'This roof is sold as a package: every paper shows the package and one price, never lines.'
        : !v ? 'Not picked: every paper prints the way it always has.'
          : 'The Customer Total copy, the link, the deal page and the contract all show this. The total and the deposit always show. '
            + 'Unit price prints only with quantity and line total, because any two of them give away the third.'
            + (v.section ? ' A section with one line in it shows that line\'s price.' : '')
            + ' The Itemized copy still prints every number, and Single Quote prints none.';
    }
  }
  // Shown on a shingle roof replacement only (EstimateFinalization decides, the
  // same answer the quote prints by). The note is for the rep, never on paper.
  function _paintRoofDetails() {
    const box = document.getElementById('v2roofDetails');
    if (!box) return;
    const S = window.NBDEstimateScope;
    const codes = (state.scope || []).map((s) => String((s && s.code) || ''));
    const perSq = _perSqOverlayApplies();
    const on = !!(S && S.roofDetailGaps && _roofDetailsOn());
    box.hidden = !on;
    const note = document.getElementById('v2rdNote');
    if (!note || !on) return;
    const has = (re) => codes.some((c) => re.test(c));
    const m = state.measurements || {};
    const metalPriced = has(VALLEY_METAL) || (perSq && Number(m.valleyMetalLf) > 0);
    const gaps = S.roofDetailGaps(state.roofDetails, {
      valleyLf: m.valleyLf,
      metalPriced,
      // A quote saved before 2026-12-28 still prints "Closed Valley (Woven)" until it is edited. A new one never does.
      wovenPriced: !!(state._reopenedClean && ((state._reopenedDoc || {}).rows || []).some((r) => r && r.code === 'RFG VLY-CLS' && /woven/i.test(String(r.desc || r.name || '')))),
      // A per-square package price lists no parts, so it cannot say.
      dripPriced: perSq ? undefined : has(/^(RFG|CUP) DRPE/),
      // The maker's own valley rule, read off the shingle on the scope (2026-12-28).
      shingle: window.NBDRoofSystems ? window.NBDRoofSystems.shingleOf(state.scope) : null,
      pitch: m.pitch,
    });
    // The rep can add the metal back by hand and keep the pick: then it is not off.
    if (state._valleyMetalOff && !metalPriced && _valleyMetalUnpicked()) gaps.unshift('Valley metal is off this quote. Pick Open metal to put it back.');
    note.textContent = gaps.join(' ');
  }
  // ── Cover note (2026-12-29, switch estimateCoverNote) ─────────────
  // The drafting and the words' rules are on the server; this keeps the note a
  // person approved. It prints only on the estimate it was approved for: `key`
  // is what it was written from (package names, scope, first name), never a price.
  function _coverNoteFacts(estimate) {
    const EF = window.EstimateFinalization, TR = window.NBDTenantRules, keys = Object.keys(_dealPricesFor(estimate) || {});
    // Only the packages this estimate prints side by side: a line-item estimate prints one price.
    let packs = String(estimate.priceMode || state.mode) === 'per-sq' ? keys : [];
    if (packs.length > 1 && TR && typeof TR.presentTiers === 'function') packs = TR.presentTiers(packs, { keep: estimate.tier || state.tier });
    const D = (EF && EF.scopeData) ? EF.scopeData(estimate, { customer: {}, measurements: state.measurements }) : null;
    return {
      firstName: _coverNoteWho(), company: _brandName(), oneLine: (D && D.oneLine) || '',
      packages: packs.length > 1 ? packs.map(_v2TierLabel) : [], lines: _scopeNames(estimate, keys.length > 1),
    };
  }
  function _coverNoteWho() { return String((state.customer || {}).name || '').trim().split(/\s+/)[0]; }
  function _coverNoteKey(estimate) {
    const f = _coverNoteFacts(estimate), s = JSON.stringify([f.firstName, f.oneLine, f.packages, f.lines]);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return s.length + '-' + h.toString(36);
  }
  // An insurance job has none: its own mode, or a linked customer with a claim on file.
  function _coverNoteBlocked() {
    if (state.jobMode === 'insurance') return true;
    const j = _kyClassification();
    return !!(j && j.insurance);
  }
  // The note this estimate prints, or ''. An untouched reopen prints it as saved.
  function _coverNoteText(estimate) {
    const n = state.coverNote;
    if (!n || !n.text || !estimate || _coverNoteBlocked()) return '';
    return (state._reopenedClean && n.who === _coverNoteWho()) || n.key === _coverNoteKey(estimate) ? n.text : '';
  }
  // Has the saved estimate gone out or been signed? Then its note is locked (firestore.rules coverNoteOk says the same).
  function _coverNoteSentOn(est) {
    return !!est && (!!est.signedPrice || !!est.sentAt || est.sharedWithHomeowner === true || (!!est.coverNoteSentId && est.coverNoteSentId === est.id)
      || ['sent', 'viewed', 'signed', 'declined', 'expired'].indexOf(est.signatureStatus) !== -1);
  }
  // What the saved estimate says about its note: read at a reopen, and fresh around every save.
  function _coverNoteFromSaved(est) {
    state._coverSent = _coverNoteSentOn(est);
    state._coverSaved = !!(est && est.coverNote);
    if (state._coverSent) state.coverNote = _cleanCoverNote(est.coverNote);
  }
  function _cleanCoverNote(n) {
    return n && typeof n === 'object' && typeof n.text === 'string' && n.text.trim() ? { text: n.text.trim().slice(0, 900), key: String(n.key || ''), who: String(n.who || '') } : null;
  }
  let _coverNoteLoad = null;
  function _paintCoverNote() {
    const box = document.getElementById('v2coverNote');
    if (!box) return;
    const on = !!(window.NBDFlags && window.NBDFlags.enabled('estimateCoverNote'));
    if ((!on && !state.coverNote) || !(state.scope || []).length || _coverNoteBlocked()) { box.hidden = true; return; }
    const M = window.NBDEstimateCoverNote;
    if (!M) {
      if (!_coverNoteLoad && window.ScriptLoader && window.ScriptLoader.load) {
        _coverNoteLoad = window.ScriptLoader.load('/pro/js/estimate-cover-note.js?v=1').then(() => { if (window.NBDEstimateCoverNote) _paintCoverNote(); }, () => { _coverNoteLoad = null; });
      }
      return;
    }
    M.paint(box, {
      on, mode: state.jobMode, session: _openGen, sent: state._coverSent === true,
      note: (state.coverNote && state.coverNote.text) || '', stale: !!state.coverNote && !_coverNoteText(effectiveEstimate()),
      facts: () => _coverNoteFacts(effectiveEstimate() || { lines: [] }),
      set: (text) => {
        state.coverNote = text ? { text, key: _coverNoteKey(effectiveEstimate()), who: _coverNoteWho() } : null;
        saveDraftDebounced();
        _paintCoverNote();
      },
    });
  }
  function _paintModeHint() {
    const el = document.getElementById('v2modeHint');
    if (!el) return;
    let msg = '';
    if (state.mode === 'per-sq') {
      if (!_perSqOverlayApplies()) {
        if (state.jobMode === 'insurance') msg = 'Per-SQ pricing applies to Cash jobs — switch to Cash to use your tier rates.';
        else msg = 'Enter the raw roof area below — Per-SQ prices from it.';
      } else if (!(state.scope && state.scope.length)) {
        msg = 'Add the roofing system from Items — Per-SQ then prices the job at your tier rate.';
      } else if (_cashRoofPackaged()) {
        msg = 'Cash roofs are quoted as packages. Repairs and insurance still price by line.';
      }
    } else if (state.mode === 'line-item' && state.jobMode !== 'insurance' && (state.scope || []).length) {
      // J-006 SWP-003: in Line-item mode the price is the sum of the lines,
      // so switching Economy → Best changed nothing on screen and read as a
      // broken tier button. The tier sets the warranty terms and the shingle
      // rules (Beyond → HailGuard); say so where the rep is looking.
      msg = 'Line-item prices come from the lines in the scope. The tier sets the warranty and shingle rules. To price by package, switch to Per-SQ.';
    }
    el.textContent = msg;
    el.hidden = !msg;
  }

  function setJobMode(jobMode) {
    const changed = state.jobMode !== jobMode;
    state.jobMode = jobMode;
    if (changed) _layersChanged();
    state._modePicked = true;   // chosen, so a customer added later never changes it (_modeFromCustomer)
    state._reopenedClean = false;   // 3B: job-mode change → re-resolve
    _syncValleyMetal();
    document.getElementById('v2jobInsurance').classList.toggle('active', jobMode === 'insurance');
    document.getElementById('v2jobCash').classList.toggle('active', jobMode === 'cash');
    render();
  }

  function updateMeasurement(key, value) {
    // W143: hasChimneyFlash + hasSkylightFlash are checkbox booleans
    // (same shape as cutUpRoof). Listing them explicitly here is
    // clearer than checking `typeof value === 'boolean'` because the
    // delegated handler casts to bool only when ev.target.type
    // === 'checkbox' — unifying the cast point here means the engine
    // never sees a stringly-typed bool from a third-party caller.
    const BOOL_FIELDS = new Set(['cutUpRoof', 'hasChimneyFlash', 'hasSkylightFlash', 'chimneyLarge', 'smallBuilding']);
    const size = _dumpsterSize();
    const STRING_FIELDS = new Set(['accessLevel']);   // tier <select> values are strings, not numbers
    if (BOOL_FIELDS.has(key)) {
      state.measurements[key] = !!value;
    } else if (STRING_FIELDS.has(key)) {
      state.measurements[key] = String(value || 'standard');
    } else {
      if (key === 'rawSqft' && window.NBDRoofArea) window.NBDRoofArea.typed(state.measurements, value, state.measurements.rawSqft);
      state.measurements[key] = Number(value) || 0;
    }
    // QA-fix (V2-7, estimate-qa-2026-06-08): keep the stored waste factor in sync
    // with the selected pitch so the line-item / persisted path uses the same
    // (correct) waste the per-SQ engine derives. measurements.pitch is the RISE
    // integer, so the rise/run ratio is pitch/12. Without this, waste stayed stuck
    // at the initial default (1.17) regardless of the chosen pitch.
    if (key === 'pitch' || key === 'cutUpRoof') _syncWaste();
    if (key === 'tearOffLayers') _layersChanged();
    state._reopenedClean = false;   // 3B: a measurement change → re-resolve live
    _syncDumpster(size);
    render();
  }

  // A roof area typed by hand may be the flat footprint (roof-area-basis.js): the note
  // under the box offers the pitch's slope, once, and Undo. Only a tap changes the area.
  function _areaCtx() {
    const m = state.measurements, id = (state.customer && state.customer.leadId) || state.leadId;
    return { area: m.rawSqft, rise: Number(m.pitch) || 6, basis: m, reportSqft: m.reportSqft,
      lead: id ? (window._leads || []).find((l) => l && l.id === id) : null };
  }
  function _areaSlope(back) {
    const A = window.NBDRoofArea;
    const next = A ? A[back ? 'undo' : 'apply'](_areaCtx()) : null;
    if (next === null) return;
    const size = _dumpsterSize();
    state.measurements.rawSqft = next;
    state._reopenedClean = false;   // a measurement change → re-resolve live
    _syncDumpster(size);
    const input = document.getElementById('v2rawSqft');
    if (input) input.value = String(next);
    render();
    const btn = document.querySelector('#v2areaNote button');   // the tapped button is gone
    if (btn) btn.focus();
  }
  function _paintAreaNote() {
    const A = window.NBDRoofArea, host = document.getElementById('v2areaNote');
    if (!A || !host) return;
    const html = A.html(A.view(_areaCtx()), (act, label) =>
      '<button type="button" class="v2-area-btn" data-action="area-slope" data-arg="' + act + '">' + label + '</button>');
    // Left alone when nothing changed: a box's change event repaints between a press and its click.
    if (host._html !== html) { host.innerHTML = html; host._html = html; }
  }

  // The tear-off line follows the typed layers (estimate-logic-engine.js
  // tearOffCode). A line just added follows by itself; a line reopened from a
  // saved estimate keeps the one it was quoted with until its layers, or the way it
  // is priced, are changed. A package charges for layers itself, so its scope is left
  // alone and the margin check still says that charge has no cost behind it.
  function _layersChanged() {
    const EL = window.EstimateLogic;
    if (!EL || !EL.TEAR_OFF) return;
    const to = EL.tearOffCode('LAB TO1', _perSqOverlayApplies() ? 1 : state.measurements.tearOffLayers);
    state.scope = (state.scope || []).map((x) => {
      if (EL.TEAR_OFF.indexOf(x.code) === -1 || x.code === to) return x;
      const n = Object.assign({}, x, { code: to });
      delete n.savedCost;
      return n;
    });
  }
  function _v2SyncLayers() {
    const EL = window.EstimateLogic;
    if (!EL || !EL.tearOffCode || state._reopenedClean || _perSqOverlayApplies()) return;
    let changed = false;
    const next = (state.scope || []).map((x) => {
      const to = x && !x.savedCost && !('savedItem' in x) ? EL.tearOffCode(x.code, state.measurements.tearOffLayers) : (x && x.code);
      if (!x || to === x.code) return x;
      changed = true;
      return Object.assign({}, x, { code: to });
    });
    if (changed) state.scope = next;
  }

  // One dumpster line, in the size the roof needs (Joe, 2026-12-28): a preset's or a
  // template's four sizes become the one that counts, so a bigger roof changes its
  // size and never leaves the job with none, or with two. A typed quantity is the
  // rep's own. A reopened line keeps its size until the roof needs another one
  // (`was` = the size it needed before the measurement just changed).
  function _dumpsterSize() {
    const EL = window.EstimateLogic;
    return EL && EL.dumpsterCode ? EL.dumpsterCode(state.measurements) : '';
  }
  function _syncDumpster(was) {
    const EL = window.EstimateLogic;
    if (!EL || !EL.dumpsterCode || state._reopenedClean) return;
    const typed = (x) => { const q = x.overrides && x.overrides.qty; return q !== undefined && q !== null && q !== ''; };
    const rows = (state.scope || []).filter((x) => x && EL.DUMPSTERS.indexOf(x.code) !== -1 && !x.savedItem && !typed(x));
    const saved = rows.filter((x) => x.savedCost || 'savedItem' in x);
    const to = _dumpsterSize();
    if (!rows.length || (saved.length && (!was || was === to))) return;
    const right = rows.find((x) => x.code === to);
    if (right && (saved.length || rows.length === 1)) return;
    const keep = right || rows[0], next = Object.assign({}, keep, { code: to });
    if (keep.code !== to) delete next.savedCost;
    state.scope = state.scope.map((x) => (x === keep ? next : x)).filter((x) => rows.indexOf(x) === -1 || (saved.length && x !== keep));
  }

  // The waste factor in use: the pitch's own (plus 3% on a cut-up roof), or the
  // one a QuickMeasure report recommends when that is higher (Joe: always use
  // the report's; 2026-12-21: never below the pitch's own).
  function _pitchWaste() {
    const m = state.measurements;
    const ratio = (Number(m.pitch) || 6) / 12;   // blank = 6/12, as priced and saved (2026-11-14)
    return window.EstimateBuilderV2.wasteFactorForPitch(ratio) + (m.cutUpRoof ? 0.03 : 0);
  }
  function _syncWaste() {
    if (!window.EstimateBuilderV2 || typeof window.EstimateBuilderV2.wasteFactorForPitch !== 'function') return;
    state.measurements.waste = Math.max(_pitchWaste(), Number(state.measurements.reportWaste) || 0);
  }

  function setSearch(q) {
    state.searchFilter = q || '';
    // Typing a search means "find me something in the catalog" — drop out of
    // the "✓ Selected" view so results aren't silently swallowed by it.
    if (state.searchFilter && state.categoryFilter === 'selected') state.categoryFilter = 'all';
    renderCatalog();
  }

  function setCategory(cat) {
    state.categoryFilter = cat || 'all';
    renderCatalog();
  }

  // The scope line that already does this line's job (catalog ONE_LINE and the sized
  // lines), or undefined. A template can carry the folded one of a pair.
  function _sameJob(code) {
    const cat = window.NBD_XACT_CATALOG, of = (c) => (cat && typeof cat.lineFor === 'function' ? cat.lineFor(c) : c);
    return (state.scope || []).find((s) => s && s.code && of(s.code) === of(code));
  }
  // NBD: one line for each roof part (Joe, 2026-12-28). The line on the estimate for the
  // same part as `code` (shingles, underlayment, ice and water, starter, ridge cap, nails).
  function _samePart(code) {
    const rs = window.NBDRoofSystems, slot = rs && rs.isPlatform() ? rs.slotOf(code) : null;
    return slot ? (state.scope || []).find((s) => s && rs.slotOf(s.code) === slot) : undefined;
  }
  // Picking another line for a part swaps it, keeping a typed quantity unless ice and
  // water goes between the eaves and the whole deck. Picking a shingle brings its maker's parts.
  function _putPart(code) {
    const rs = window.NBDRoofSystems, was = _samePart(code), deck = (c) => /-FC$/.test(c);
    if (was) {
      const n = Object.assign({}, was, { code });
      delete n.savedCost; delete n.savedItem;
      if (deck(code) !== deck(was.code)) delete n.overrides;
      state.scope = state.scope.map((s) => (s === was ? n : s));
    } else state.scope.push({ code });
    if (rs.slotOf(code) === 'shingle') {
      state.scope = rs.applyToScope(state.scope, rs.tierOfShingle(code, state.tier), rs.brandOf(state.scope), { shingle: false });
      if (state.jobMode === 'insurance') _syncMakerWarranty();
    }
    return was;
  }
  function addToScope(code) {
    if (state.scope.find(s => s.code === code)) return;  // Already in scope
    // Steer, don't block — same call as the esign re-upload fix (PR #1614):
    // still let the add through (a rep may have a real reason to mix), just
    // surface the mismatch immediately instead of silently pricing wrong.
    const cat = window.NBD_XACT_CATALOG;
    const same = _sameJob(code);
    if (same) {
      const has = _itemFor(cat, same) || {};
      if (typeof window.showToast === 'function') window.showToast('"' + (has.name || same.code) + '" is already on this estimate for that work', 'info');
      return;
    }
    const item = cat && typeof cat.find === 'function' ? cat.find(code) : null;
    // Beyond = HailGuard only; Economy = never a 3-tab. These BLOCK, unlike
    // the tier-mismatch steer below: they are what the tier is (Jo, 2026-10-02).
    const _cfgT = window.NBD_ESTIMATE_CONFIG;
    if (item && _cfgT && typeof _cfgT.checkTierShingles === 'function') {
      const chk = _cfgT.checkTierShingles(state.tier, [item]);
      if (!chk.ok) {
        if (typeof window.showToast === 'function') window.showToast(chk.problems[0], 'error');
        return;
      }
    }
    if (item && _v2TierMismatch(item.tier) && typeof window.showToast === 'function') {
      window.showToast(
        '"' + (item.name || code) + '" is a ' + item.tier + '-tier item — this job is priced ' + state.tier + ' tier',
        'warning'
      );
    }
    const rs = window.NBDRoofSystems, slot = rs && rs.isPlatform() ? rs.slotOf(code) : null;
    const was = slot ? _putPart(code) : void state.scope.push({ code });
    if (was && typeof window.showToast === 'function') {
      window.showToast('Swapped "' + ((_itemFor(cat, was) || {}).name || was.code) + '" for "' + ((item && item.name) || code) + '"', 'info');
    }
    state._reopenedClean = false;   // 3B: edit → re-resolve live, stop replaying
    render();
  }

  // Undo for a removed line (phone audit 2026-09-25, estimate#6). × sat 4px
  // from ✎ and deleted a priced line instantly — including its manual qty
  // override and note, which the rep then had to rebuild from the 278-item
  // catalog. Every removal path (Review ×, the Items step's ✓ Selected ×)
  // goes through removeFromScope, so the undo lives here. One pending undo:
  // a second removal commits the first.
  let _pendingUndo = null;
  let _undoTimer = null;
  const UNDO_MS = 8000;
  // Inline row editor state — see _openRowEditor below.
  let _rowEdit = null;   // { code, kind: 'qty' | 'note', error }

  // What "nothing else changed since the removal" means for undo's replay
  // restore — every input getCurrentEstimate prices from except the one line.
  function _undoFingerprint() {
    try {
      return JSON.stringify([state.mode, state.tier, state.jobMode, state.county,
        state.measurements, state.minJobCharge, state.scope, state.passThru, state.upgrades]);
    } catch (e) { return null; }
  }

  function _dismissUndo() {
    clearTimeout(_undoTimer);
    _undoTimer = null;
    _pendingUndo = null;
    const bar = document.getElementById('v2Undo');
    if (bar) bar.classList.remove('show');
  }

  function _offerUndo(entry) {
    const bar = document.getElementById('v2Undo');
    if (!bar) return;
    clearTimeout(_undoTimer);
    _pendingUndo = entry;
    const msg = bar.querySelector('.v2-undo-msg');
    if (msg) msg.textContent = 'Removed ' + (entry.label || entry.item.code);
    bar.classList.add('show');
    _undoTimer = setTimeout(_dismissUndo, UNDO_MS);
  }

  function undoRemove() {
    const u = _pendingUndo;
    _dismissUndo();
    if (!u) return;
    const list = (u.list === 'passThru' || u.list === 'upgrades') ? u.list : 'scope';
    // The array the removal produced must still be the live one. A preset,
    // Clear, a reopen or another removal replaces it — undoing into that
    // would resurrect a line into a different estimate.
    if (state[list] !== u.after) return;
    // Re-added from the catalog meanwhile → nothing to restore.
    if (state[list].some(x => x.code === u.item.code)) return;
    const unchanged = u.fingerprint != null && _undoFingerprint() === u.fingerprint;
    state[list].splice(Math.min(u.index, state[list].length), 0, u.item);
    // Undo straight after the removal restores the exact prior state, so a
    // reopened estimate goes back to replaying its SAVED numbers (3B) rather
    // than re-resolving live — remove + undo must not move the total.
    state._reopenedClean = unchanged ? u.wasClean : false;
    render();
  }

  function removeFromScope(code) {
    // An upgrade row (stage 2, 2026-09-25) lives in state.upgrades — its
    // own list, with the same undo. Removing one is the rep's call (the
    // homeowner changed their mind); it re-prices live like any removal.
    const upIdx = (state.upgrades || []).findIndex(r => r && r.code === code);
    if (upIdx >= 0) {
      const wasCleanU = !!state._reopenedClean;
      const removedU = state.upgrades[upIdx];
      state.upgrades = state.upgrades.filter((r, i) => i !== upIdx);
      if (_rowEdit && _rowEdit.code === code) _rowEdit = null;
      state._reopenedClean = false;   // 3B
      render();
      _offerUndo({ list: 'upgrades', index: upIdx, item: removedU, label: removedU.desc || code,
        after: state.upgrades, wasClean: wasCleanU, fingerprint: _undoFingerprint() });
      return;
    }
    // Pass-through lines live in a separate array — check there
    // first so a removal on the "measurement report" chip works.
    const wasClean = !!state._reopenedClean;
    const ptBefore = state.passThru || [];
    const ptIdx = ptBefore.findIndex(p => p.code === code);
    const scIdx = ptIdx >= 0 ? -1 : _lineKeys(state.scope).indexOf(code);
    const removed = ptIdx >= 0 ? ptBefore[ptIdx] : (scIdx >= 0 ? state.scope[scIdx] : null);
    let label = code;
    if (removed) {
      try {
        const est = getCurrentEstimate();
        const line = est && est.lines[_lineKeys(est.lines).indexOf(code)];
        if (line && line.name) label = line.name;
        else if (removed.desc) label = removed.desc;
      } catch (e) { /* label is cosmetic */ }
    }
    const beforePT = (state.passThru || []).length;
    state.passThru = (state.passThru || []).filter(p => p.code !== code);
    if (state.passThru.length === beforePT) {
      state.scope = state.scope.filter((s, i) => i !== scIdx);
    }
    if (_rowEdit && _rowEdit.code === code) _rowEdit = null;
    state._reopenedClean = false;   // 3B
    // The picked option went: the next one takes its place, so no undo is offered.
    const next = removed && removed.option ? _optionLines().others[0] : null;
    if (next) { pickOption(next.code); return; }
    render();
    if (removed) {
      _offerUndo({
        list: ptIdx >= 0 ? 'passThru' : 'scope',
        index: ptIdx >= 0 ? ptIdx : scIdx,
        item: removed,
        label: label,
        after: ptIdx >= 0 ? state.passThru : state.scope,
        wasClean: wasClean,
        fingerprint: _undoFingerprint(),
      });
    }
  }

  // Inline per-row editor (phone audit 2026-09-25, estimate#6). Quantity and
  // note used window.prompt(): a free-text dialog, so Android put up the full
  // keyboard for a number, and native dialogs are unreliable in the installed
  // PWA (standalone-compat.js). Tapping ✎ / 📝 now opens an editor in the row
  // itself — a number pad for quantity. One row at a time; module state
  // (_rowEdit, declared above), not `state`, so it never rides a draft or a
  // save.
  function _openRowEditor(code, kind) {
    // Pass-through lines have no qty/note; a flat-price line has a cost.
    if (!(kind === 'desc' ? _flatLine(code) : kind === 'cost' ? _customLine(code) : _entryOf(code))) return;
    _rowEdit = { code: code, kind: kind, error: '' };
    renderScope();
    _paintCustomLines();   // an option or add-on that is not in the total is edited there
    const input = document.getElementById('v2RowEditInput');
    if (input) {
      // Same tick as the tap, so a phone raises its keyboard.
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
      try { input.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
  }

  function _closeRowEditor() {
    if (!_rowEdit) return;
    _rowEdit = null;
    renderScope();
    _paintCustomLines();
  }

  // Manual quantity override. Opens the row editor seeded with the current
  // override (blank when the line is on auto) so the user can type the exact
  // value they want (e.g. 2 squares for a tiny repair, 15 LF of drip edge
  // instead of the auto-calculated full perimeter). An empty value or "auto"
  // clears the override and reverts to the formula.
  function overrideQty(code) {
    _openRowEditor(code, 'qty');
  }

  // Apply a typed quantity. Returns false (editor stays open with the reason)
  // on an invalid entry.
  function applyQtyOverride(code, input, badInput) {
    const scopeEntry = _entryOf(code);
    if (!scopeEntry) return true;
    const trimmed = String(input == null ? '' : input).trim();
    if (badInput) {
      if (_rowEdit) _rowEdit.error = 'Please enter a non-negative number (or blank to revert).';
      return false;
    }
    scopeEntry.overrides = scopeEntry.overrides || {};
    if (trimmed === '' || trimmed.toLowerCase() === 'auto') {
      // Revert to formula
      delete scopeEntry.overrides.qty;
    } else {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0) {
        if (_rowEdit) _rowEdit.error = 'Please enter a non-negative number (or blank to revert).';
        return false;
      }
      scopeEntry.overrides.qty = n;
    }
    state._reopenedClean = false;   // 3B
    return true;
  }

  // Per-line note (RoofLink-style "Note:" on estimate rows). Lives in
  // state.scope[].overrides.note — pure annotation, never touches math.
  // Rendered on the scope row, persisted on saved rows (rows[].note),
  // and printed on the finalized documents under the line description.
  function overrideNote(code) {
    _openRowEditor(code, 'note');
  }

  function applyNote(code, input) {
    const scopeEntry = _entryOf(code);
    if (!scopeEntry) return true;
    scopeEntry.overrides = scopeEntry.overrides || {};
    const trimmed = String(input == null ? '' : input).trim();
    if (trimmed === '') delete scopeEntry.overrides.note;
    else scopeEntry.overrides.note = trimmed.slice(0, 500);
    // NOT an edit for 3B (finding 3, 2026-11-14): a note never touches the
    // money, so a reopened estimate keeps replaying its saved numbers. The
    // note is still saved — _savedRowsOf reads it from state.scope.
    return true;
  }

  // What a flat-price line costs the company. Blank takes it off again.
  function applyLineCost(code, input) {
    const line = _customLine(code);
    if (!line) return true;
    const blank = !String(input == null ? '' : input).trim();
    const cents = _customCents(input);
    if (!blank && cents == null) {
      if (_rowEdit) _rowEdit.error = 'Type your cost like 300 or 300.00, or leave it blank.';
      return false;
    }
    if (blank) delete line.cost; else line.cost = cents / 100;
    // NOT an edit for 3B, like a note: a cost never moves the price, so a reopened
    // estimate keeps its saved numbers (effectiveEstimate reads the new cost).
    return true;
  }

  // The rep's own words on a flat-price line (2026-12-31). They price nothing, so a
  // reopened estimate keeps its saved numbers (_wordsAsTyped puts the new words on it).
  function applyLineDesc(code, input) {
    const line = _flatLine(code);
    if (!line) return true;
    const desc = _flatDesc(input);
    if (!desc) {
      if (_rowEdit) _rowEdit.error = 'Type what the line is. To take the line off, use ×.';
      return false;
    }
    line.desc = desc;
    return true;
  }

  // Row-editor buttons + Enter/Escape. `mode` is 'apply' | 'auto' | 'clear'.
  function commitRowEditor(mode) {
    if (!_rowEdit) return;
    const input = document.getElementById('v2RowEditInput');
    const value = (mode === 'auto' || mode === 'clear') ? '' : (input ? input.value : '');
    const bad = mode === 'apply' && !!(input && input.validity && input.validity.badInput);
    const ok = _rowEdit.kind === 'qty'
      ? applyQtyOverride(_rowEdit.code, value, bad)
      : ({ cost: applyLineCost, desc: applyLineDesc }[_rowEdit.kind] || applyNote)(_rowEdit.code, value);
    if (!ok) { renderScope(); _paintCustomLines(); return; }
    _rowEdit = null;
    render();
  }

  function clearScope() {
    state.scope = [];
    delete state.measurements.qtyRules;   // a new scope counts by today's rules
    delete state.measurements.minSqRule;
    delete state.measurements.deckRule;
    state._valleyMetalOff = null;
    state.presetExtras = null;
    state._reopenedClean = false;   // 3B
    render();
  }

  // Sync state.measurements back into the DOM inputs. Used when a
  // preset carries its own measurement defaults so the user actually
  // sees the new rawSqft / eaveLf / etc. numbers reflected in the
  // left pane, not just in the total.
  // ═════════════════════════════════════════════════════════
  // AUTO-MEASURE — Instant Roofer (default) / HOVER / EagleView / Nearmap
  // via NBDIntegrations
  //
  // 1. POST the address (+ the lead's stored lat/lng when we have them —
  //    Instant Roofer locates the roof from a point) → returns a jobId.
  //    Synchronous providers answer with the measurements already ready
  //    and we apply them on the spot.
  // 2. Otherwise poll Firestore measurements/{jobId} every 4s for up to 10 min.
  // 3. When status flips to 'ready', spread the returned fields into
  //    state.measurements and re-render.
  //
  // If the provider isn't configured (no secret), NBDIntegrations
  // surfaces a toast — we still update the status line for clarity.
  // ═════════════════════════════════════════════════════════
  let _measurePollTimer = null;
  async function autoMeasure() {
    const addrEl = document.getElementById('v2measureAddr');
    const btn    = document.getElementById('v2measureBtn');
    const statusEl = document.getElementById('v2measureStatus');
    const setStatus = (msg, color) => {
      if (statusEl) {
        statusEl.textContent = msg || '';
        statusEl.style.color = color || 'var(--m,#8b8e96)';
      }
    };

    if (!window.NBDIntegrations || typeof window.NBDIntegrations.requestMeasurement !== 'function') {
      setStatus('Integrations client not loaded yet — try again.', 'var(--red,#ff6b6b)');
      return;
    }
    const address = (addrEl && addrEl.value || state.customer.address || '').trim();
    if (!address || address.length < 5) {
      setStatus('Enter a property address first.', 'var(--red,#ff6b6b)');
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = '📐 Requesting...'; }
    setStatus('Requesting roof measurement...');

    // Send the leadId, NOT the lead's lat/lng. The server reads the same
    // coordinates itself and tags them `lead` / `geocoded`, which is the truth:
    // they come from a Nominatim `limit=1` forward geocode at save time, not
    // from a pin someone placed on the roof. Passing them here would have
    // labelled them `client` — indistinguishable from a real D2D knock pin —
    // and suppressed the confirm-the-pin warning on exactly the leads most
    // likely to be sitting on the neighbour's roof.
    const leadId = (state.customer && state.customer.leadId) || state.leadId || null;
    const result = await window.NBDIntegrations.requestMeasurement({ address, leadId });

    if (btn) { btn.disabled = false; btn.textContent = '📐 Auto-measure'; }

    if (!result || !result.ok) {
      setStatus(result && result.error ? result.error : 'Auto-measure failed.', 'var(--red,#ff6b6b)');
      return;
    }

    // Synchronous providers (Instant Roofer AI, Nearmap) hand the numbers
    // back in the callable response — apply them now, no polling needed.
    if (result.status === 'ready' && result.measurements) {
      clearInterval(_measurePollTimer);
      applyMeasurementResult(result.measurements, result);
      setStatus(measurementStatusLine(result), 'var(--green, #2ecc8a)');
      return;
    }
    // Async providers: poll the jobId's Firestore doc until the vendor
    // callback flips it to 'ready'.
    const jobId = result.jobId;
    setStatus('Job ' + jobId.slice(0, 8) + '... (~' + (result.estimatedMinutes || 30) + ' min to ready)', 'var(--orange,#BD5728)');

    clearInterval(_measurePollTimer);
    let tries = 0;
    const POLL_MS = 4000;
    const MAX_TRIES = Math.ceil((10 * 60 * 1000) / POLL_MS); // 10 min cap
    _measurePollTimer = setInterval(async () => {
      tries++;
      if (tries > MAX_TRIES) {
        clearInterval(_measurePollTimer);
        setStatus('Still processing — refresh later to pick up the result.', 'var(--m,#8b8e96)');
        return;
      }
      if (!window.db || !window.doc || !window.getDoc) return; // SDK not ready
      try {
        const snap = await window.getDoc(window.doc(window.db, 'measurements', jobId));
        if (!snap.exists()) return;
        const d = snap.data();
        if (d.status === 'ready' && d.measurements) {
          clearInterval(_measurePollTimer);
          applyMeasurementResult(d.measurements, d);
          setStatus(measurementStatusLine(d), 'var(--green, #2ecc8a)');
        } else if (d.status === 'failed') {
          clearInterval(_measurePollTimer);
          setStatus('Provider reported failure. Measure manually.', 'var(--red,#ff6b6b)');
        }
      } catch (e) { /* transient — keep polling */ }
    }, POLL_MS);
  }

  // Status line after a measurement lands: provider, confidence when the
  // vendor scored it, and a nudge when the point came from a street-
  // interpolated geocode (it may be sitting on the neighbour's roof).
  function measurementStatusLine(meta) {
    meta = meta || {};
    const m = meta.measurements || {};
    const provider = meta.provider === 'instantroofer'
      ? (meta.reportType === 'human' ? 'Instant Roofer · human certified' : 'Instant Roofer · AI')
      : (meta.provider || 'provider');
    let line = '✓ Measurements loaded (' + provider
      + (m.confidence && m.confidence.label ? ', ' + m.confidence.label.toLowerCase() + ' confidence' : '')
      + (meta.cached ? ', reused recent report' : '') + ')';
    // Warn unless the point is known to sit on the building. 'geocoded' (a
    // lead's stored Nominatim result) and 'interpolated' both mean the address
    // was resolved along a street and may land on the neighbour's roof — which
    // Instant Roofer would measure, and bill for, without complaint.
    var TRUSTED_PRECISION = ['rooftop', 'building', 'parcel-centroid', 'client'];
    if (meta.coordPrecision && TRUSTED_PRECISION.indexOf(meta.coordPrecision) === -1) {
      line += ' — the address was resolved by geocode, not a rooftop pin; check the outline is this house before pricing.';
    }

    // Everything below here is data the vendor returns on EVERY measure, that
    // we already pay for, that is already written to Firestore — and that no
    // line of code rendered anywhere. Reading it meant opening the raw doc.
    const facts = [];
    if (m.stories != null)      facts.push(m.stories + (Number(m.stories) === 1 ? ' storey' : ' storeys'));
    if (m.perimeterLf != null)  facts.push(Math.round(m.perimeterLf) + ' lf perimeter');
    if (m.facets != null)       facts.push(m.facets + ' facets');
    if (m.complexityLabel)      facts.push(String(m.complexityLabel).toLowerCase() + ' complexity');
    if (m.wastePct != null)     facts.push(m.wastePct + '% vendor waste');
    // Instant Roofer v3 line lengths that filled the LF inputs above. Built
    // from numbers only (Math.round) so nothing vendor-shaped reaches the line.
    var lfParts = [];
    [['eaveLf', 'eave'], ['rakeLf', 'rake'], ['ridgeLf', 'ridge'], ['hipLf', 'hip'], ['valleyLf', 'valley']].forEach(function (p) {
      var v = Number(m[p[0]]);
      if (m[p[0]] != null && isFinite(v)) lfParts.push(p[1] + ' ' + Math.round(v));
    });
    if (lfParts.length) facts.push(lfParts.join(', ') + ' lf');
    if (facts.length) line += ' · ' + facts.join(' · ');
    // Lengths the vendor rated low confidence are NOT filled in. Say which, so
    // a blank LF box reads as "measure this one" rather than "none there".
    var HELD = { eaves: 'eave', rakes: 'rake', ridges: 'ridge', hips: 'hip', valleys: 'valley' };
    var held = Array.isArray(m.edgesHeldLow) ? m.edgesHeldLow.map(function (k) { return HELD[k]; }).filter(Boolean) : [];
    if (held.length) line += ' — ' + held.join(', ') + ' length' + (held.length === 1 ? '' : 's') + ' left for you to enter (low vendor confidence).';

    // Scope signals, not trivia. A commercial or attached-row building is a
    // different job from the single-family reroof this builder prices, and both
    // were being detected, paid for, stored, and silently discarded.
    if (m.isCommercial === true) {
      line += ' — ⚠ the vendor classes this building as COMMERCIAL; confirm the scope before pricing it as a house.';
    } else if (m.isTownhome === true) {
      line += ' — ⚠ classed as a townhome / attached row; check where this roof actually ends.';
    }
    return line;
  }

  // meta (optional) is the measurements doc / callable response: provider,
  // reportType, passThruEligible, passThruHasDocument, coordPrecision, cached.
  function applyMeasurementResult(m, meta) {
    meta = meta || {};
    // Each vendor uses slightly different field names — normalize.
    const next = {
      rawSqft:  numOr(m.rawSqft, state.measurements.rawSqft),
      reportSqft: numOr(m.rawSqft, 0),   // the measure's own area, for "(measured)": any measure counts (Joe, 2026-12-15), and it prints only while rawSqft still equals it
      ridgeLf:  numOr(m.ridge  || m.ridgeLf,  state.measurements.ridgeLf),
      eaveLf:   numOr(m.eave   || m.eaveLf,   state.measurements.eaveLf),
      hipLf:    numOr(m.hip    || m.hipLf,    state.measurements.hipLf),
      valleyLf: numOr(m.valley || m.valleyLf, state.measurements.valleyLf),
      rakeLf:   numOr(m.rake   || m.rakeLf,   state.measurements.rakeLf)
    };
    // Pitch arrives as '8/12', '8:12', or a bare number. parseInt('0/12') is 0
    // and parseInt('2/12') is 2 — neither is an option in #v2pitch (3–16), so
    // the <select> would go blank and the estimate would price off a rise the
    // rep never chose. Parse the same grammar the server does, normalise a
    // non-12 run, then clamp into the range the control actually offers.
    const rise = parsePitchRise(m.pitch);
    if (rise !== null) next.pitch = Math.min(16, Math.max(3, Math.round(rise)));
    function parsePitchRise(p) {
      if (p === null || p === undefined) return null;
      const mm = /^(\d+(?:\.\d+)?)\s*(?:[/:]\s*(\d+(?:\.\d+)?))?/.exec(String(p).trim());
      if (!mm) return null;
      const r = Number(mm[1]), run = mm[2] ? Number(mm[2]) : 12;
      if (!isFinite(r) || !isFinite(run) || run <= 0) return null;
      return run === 12 ? r : (r / run) * 12;
    }
    // Storey count is returned by EVERY AI measure and it PRICES: calculatePerSq
    // charges twoStoryPerSq ($15/SQ) at 2 and threeStoryPerSq ($30/SQ) at 3+
    // (estimate-builder-v2.js:921-923). state.measurements.stories defaults to 1
    // and this mapper never set it, so an auto-measured two-storey house was
    // quoted as one-storey — ~$600 silently missing on a 40 SQ roof, with the
    // right answer sitting in the response. The homeowner's own web wizard has
    // been told the storey count all along (public-measure.js publicSummary);
    // only the rep's estimate was blind to it.
    //
    // Filled ONLY while the control is still at its untouched default of 1.
    // The vendor marks this field beta/estimated, so it must never overwrite a
    // storey count a rep deliberately chose — that would invert this very bug
    // and drop $600 off a hand-corrected quote. Clamped to 1–3 because
    // #v2stories offers exactly those ("3+ Story"), and syncMeasurementInputs
    // would blank the select on any value not in the list.
    const vendorStories = numOr(m.stories, null);
    if (vendorStories !== null && Number(state.measurements.stories || 1) === 1) {
      next.stories = Math.min(3, Math.max(1, Math.round(vendorStories)));
    }

    // A new measure replaces a QuickMeasure report, its waste included.
    const size = _dumpsterSize();
    state.measurements = Object.assign({}, state.measurements, next, { reportWaste: 0 });
    _syncWaste();

    // A measurement change has to re-resolve the document live, exactly as
    // updateMeasurement (:1202) and applyImportedMeasurements (:3741) already
    // do. Without this the vendor path was the ONE measurement path that left
    // the flag set, so on a reopened estimate effectiveEstimate() kept replaying
    // the saved rows: the builder pane showed the new numbers while Preview,
    // the presentation view, Save and the deal room all kept the old ones — and
    // a save afterwards wrote the NEW pitch beside the OLD square footage.
    state._reopenedClean = false;
    _syncDumpster(size);

    // Margin opportunity: auto-add a pass-through line for the aerial
    // measurement, billed to the homeowner at retail on the quote. Price
    // configurable via window.NBD_MEASUREMENT_PASSTHRU_PRICE; default $75.
    //
    // THE WORDING IS NOT COSMETIC. A HOVER/EagleView PDF or an Instant Roofer
    // Human Certified Report is a document the homeowner can be sent, so
    // "Aerial measurement report" is a true description of what they bought.
    // An Instant Roofer AI measure produces NO document — billing it as a
    // "report" would put a line on an invoice for something that does not
    // exist and cannot be produced if they ask for it. Same price, honest
    // description: the measurement is work performed either way.
    //
    // Skip if a pass-through for this job already exists (idempotent on retry
    // — matched by code as well, because rehydrateFromSaved resets `source`).
    const passThruPrice = Number(window.NBD_MEASUREMENT_PASSTHRU_PRICE) || 75;
    if (passThruPrice > 0 && meta.passThruEligible !== false) {
      const alreadyAdded = (state.passThru || []).some(p => p.source === 'measurement' || p.code === 'SVC MEASURE-RPT');
      if (!alreadyAdded) {
        state.passThru = state.passThru || [];
        state.passThru.push({
          code:   'SVC MEASURE-RPT',
          desc:   meta.passThruHasDocument === false
            ? 'Aerial roof measurement'
            : 'Aerial measurement report',
          amount: passThruPrice,
          source: 'measurement'
        });
      }
    }

    syncMeasurementInputs();
    render();
  }
  function numOr(v, fallback) {
    const n = Number(v);
    return isFinite(n) && n > 0 ? n : fallback;
  }

  function syncMeasurementInputs() {
    // Legacy drafts (saved before the access tier existed) lack accessLevel;
    // normalize to 'standard' so the select renders correctly (pricing is already
    // safe — undefined matches neither tier → $0 access).
    if (!state.measurements.accessLevel) state.measurements.accessLevel = 'standard';
    const map = {
      rawSqft: 'v2rawSqft', pitch: 'v2pitch', eaveLf: 'v2eaveLf',
      rakeLf: 'v2rakeLf', ridgeLf: 'v2ridgeLf', hipLf: 'v2hipLf',
      valleyLf: 'v2valleyLf', wallLf: 'v2wallLf', eaveOverhangIn: 'v2eaveOverhangIn', pipes: 'v2pipes', chimneys: 'v2chimneys',
      skylights: 'v2skylights', tearOffLayers: 'v2layers', stories: 'v2stories',
      accessLevel: 'v2access'
    };
    Object.keys(map).forEach(key => {
      const el = document.getElementById(map[key]);
      if (!el) return;
      const v = state.measurements[key];
      el.value = (v == null ? '' : String(v));
    });
    const cutupEl = document.getElementById('v2cutup');
    if (cutupEl) cutupEl.checked = !!state.measurements.cutUpRoof;
    // The Wave 143 add-ons were never synced here (2026-09-25, found beside
    // estimate#3): a reopened estimate WITH chimney flashing showed the box
    // unchecked, and the LF fields showed the previous session's numbers.
    const chimEl = document.getElementById('v2chimneyFlash');
    if (chimEl) chimEl.checked = !!state.measurements.hasChimneyFlash;
    _refreshCompanyBoxes();
    const bigEl = document.getElementById('v2chimneyLarge');
    if (bigEl) bigEl.checked = !!state.measurements.chimneyLarge;
    const smallEl = document.getElementById('v2smallBuilding');
    if (smallEl) smallEl.checked = !!state.measurements.smallBuilding;
    const skyEl = document.getElementById('v2skylightFlash');
    if (skyEl) skyEl.checked = !!state.measurements.hasSkylightFlash;
    [['valleyMetalLf', 'v2valleyMetalLf'], ['guttersLf', 'v2guttersLf']].forEach(([key, id]) => {
      const el = document.getElementById(id);
      if (!el) return;
      const v = state.measurements[key];
      el.value = (v == null ? '' : String(v));
    });
  }

  // Presets are objects, not bare code lists. Each preset declares:
  //   codes        — the line items to add
  //   measurements — optional measurement defaults to load (null =
  //                  keep whatever the user already typed)
  //
  // Full-roof presets (Standard Reroof, Storm Claim, Full Redeck,
  // Hail Insurance) keep measurements:null because those ARE full-
  // roof jobs and the user should type their real measurements first.
  //
  // Repair presets (Small Repair, Shingle Patch) ship with baked-in
  // small-job defaults so the line items scale to the repair size
  // instead of inheriting whatever the user had typed before.
  //
  // Disposal line choice: full-roof presets use DSP 30YD / DSP 40YD
  // (formula-gated by sq). Repair presets use DSP HAUL which is
  // manual-entry so user types their actual disposal cost.
  // Two-story, 8/12+ and 12/12+ labor. One that does not apply to the roof is
  // left off the estimate (autoCharge, estimate-logic-engine.js).
  const HEIGHT_PITCH = ['LAB ADR-2S', 'LAB ADR-SS', 'LAB ADR-VS'];
  // Every size: the roof picks the one it needs and the rest stay at zero.
  const DUMPSTERS = ['DSP 10YD', 'DSP 20YD', 'DSP 30YD', 'DSP 40YD'];
  // Work only some houses need. A hail preset offers each one and adds none
  // (Joe, 2026-12-28): the rep adds it when the work will be done.
  const HAIL_EXTRAS = [
    { code: 'RFG CHIM-SAD', label: 'Chimney cricket' },
    { code: 'CUP HC', label: 'Hurricane clips' }
  ];
  const PRESETS = {
    // Standard Reroof: bread-and-butter cash/insurance reroof with
    // all the finish flashing most houses actually need. Adds
    // chimney + step flashing which the prior preset was missing,
    // so the quote doesn't short the field crew on flashing labor.
    //
    // Dumpster sizes: we include every sq-gated size so the
    // engine's self-selecting formulas pick exactly one based on
    // the actual roof size. A 22-sq roof gets 20YD, a 33-sq roof
    // gets 30YD, a 45-sq roof gets 40YD. The builder then keeps
    // that one line (_syncDumpster).
    'standard-reroof': {
      codes: [
        'LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS', 'RFG STRT',
        'RFG DRPE-AL', 'RFG RIDG-ARC', 'RFG VLY-W', 'RFG PIPE-LD',
        'RFG CHIM-STD', 'RFG STPF-AL',
        'RFG RIDG-VNT', 'RFG NAIL-C', ...HEIGHT_PITCH,
        ...DUMPSTERS,
        'PRM RES-OH', 'LAB MOB', 'LAB DEMOB', 'LAB CLN-M'
      ],
      measurements: null
    },
    // Storm Claim: Standard Reroof + insurance documentation lines
    // (LAB PHOTO, LAB WALK for adjuster walk, CUP KICK). The eaves' ice & water
    // is RFG IWS alone: CUP IWS-E billed the same eaves again (Joe, 2026-12-25).
    // Adds step flashing.
    'storm-claim': {
      codes: [
        'LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS', 'RFG STRT',
        'RFG DRPE-AL', 'RFG RIDG-ARC', 'RFG VLY-W', 'RFG PIPE-LD',
        'RFG CHIM-STD', 'RFG STPF-AL',
        'RFG RIDG-VNT', 'RFG NAIL-C', ...HEIGHT_PITCH,
        ...DUMPSTERS,
        'PRM RES-OH', 'LAB MOB', 'LAB DEMOB', 'LAB CLN-M', 'LAB PHOTO',
        'LAB WALK', 'CUP KICK'
      ],
      measurements: null
    },
    // Small Repair: 2 squares, ~20 LF of eave. Uses DSP HAUL (manual)
    // so a 10-yd dumpster doesn't get auto-zero'd by its sq-gate.
    // User can tweak rawSqft/eaveLf for their specific repair area.
    // The floor is the company's own Repair Minimum (Settings, Estimates) when it set one: Joe, 2026-12-29. The $2,500
    // here is what a company that left that box at 0 keeps, as before.
    'small-repair': {
      codes: [
        'LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG STRT', 'RFG DRPE-AL',
        'DSP HAUL', 'LAB MOB', 'LAB CLN-M'
      ],
      measurements: {
        rawSqft: 200, pitch: 8, waste: 1.15,
        ridgeLf: 0, eaveLf: 20, rakeLf: 0, hipLf: 0, valleyLf: 0, wallLf: 0,
        pipes: 0, chimneys: 0, skylights: 0, stories: 1,
        tearOffLayers: 1, deckReplacePct: 0, cutUpRoof: false
      },
      minJobCharge: 2500,
      useRepairMinimum: true
    },
    // Shingle Patch: truly tiny — 10 SF / ~1 square foot of repair.
    // Barebones scope: tear-off labor, shingles, detail hourly,
    // haul-it disposal. User fills in DSP HAUL + LAB DTL-HR with
    // real numbers via the qty-override pencil.
    // The floor is the company's own Repair Minimum when it set one, as on Small Repair (Joe, 2026-12-29). The $500
    // here is what a company that left that box at 0 keeps.
    'shingle-patch': {
      codes: [
        'LAB TO1', 'RFG 240-GAF-HDZ', 'RFG NAIL-C',
        'LAB DTL-HR', 'DSP HAUL'
      ],
      measurements: {
        rawSqft: 10, pitch: 8, waste: 1.10,
        ridgeLf: 0, eaveLf: 0, rakeLf: 0, hipLf: 0, valleyLf: 0, wallLf: 0,
        pipes: 0, chimneys: 0, skylights: 0, stories: 1,
        tearOffLayers: 1, deckReplacePct: 0, cutUpRoof: false
      },
      minJobCharge: 500,
      useRepairMinimum: true
    },
    // Full Redeck: 100% deck replacement. Without this override the
    // engine used deckReplacePct=0.15 (15%) from the default — a
    // critical bug that made Full Redeck quotes read like Standard
    // Reroof quotes with an extra OSB line at 15% coverage. Now we
    // force deckReplacePct=1.0 so all decking lines scale to full
    // adjustedSqft. Also adds step flashing for completeness.
    'full-redeck': {
      codes: [
        'LAB TO1', 'RFG OSB716', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS',
        'RFG STRT', 'RFG DRPE-AL', 'RFG RIDG-ARC', 'RFG VLY-W', 'RFG PIPE-LD',
        'RFG CHIM-STD', 'RFG STPF-AL',
        'RFG RIDG-VNT', 'RFG NAIL-C', ...HEIGHT_PITCH,
        ...DUMPSTERS,
        'PRM RES-OH', 'LAB MOB', 'LAB DEMOB', 'LAB CLN-M'
      ],
      // Partial measurement override — only the keys listed get
      // merged in, preserving whatever the user typed for rawSqft
      // / ridge / eave / etc. from their real measurements.
      measurements: {
        deckReplacePct: 1.0
      }
    },
    // Hail Damage Insurance: impact-rated shingles, code upgrades,
    // step flashing, full insurance doc package. The chimney
    // cricket and hurricane clips are offered, not added. This is the premium claim scope.
    'hail-damage-insurance': {
      codes: [
        'LAB TO1', 'RFG 240-GAF-UHDZ', 'RFG SYN-P', 'RFG IWS', 'RFG STRT-PS',
        'RFG DRPE-AL', 'RFG RIDG-IMP', 'RFG VLY-W', 'RFG PIPE-LD',
        'RFG CHIM-STD', 'RFG STPF-AL',
        'RFG RIDG-VNT-PR', 'RFG NAIL-LUMA', ...HEIGHT_PITCH,
        ...DUMPSTERS, 'PRM RES-OH', 'LAB MOB', 'LAB DEMOB', 'LAB CLN-M',
        'LAB PHOTO', 'LAB WALK', 'CUP KICK'
      ],
      extras: HAIL_EXTRAS,
      measurements: null
    },
    // TAMKO HailGuard: Class 4 (tested beyond) + the first
    // asphalt shingle with a hail warranty. Bundles the TAMKO warranty-required
    // accessories — Synthetic Guard + Moisture Guard (HailGuard hail warranty)
    // and TAMKO starter + hip&ridge (160mph wind warranty). Vents/boots stay
    // GAF/Roofivent. Modeled on hail-damage-insurance with only the 5 TAMKO
    // codes swapped, so every other code is guaranteed valid.
    'tamko-storm-hailguard': {
      codes: [
        'LAB TO1', 'RFG 240-TAMKO-HAIL', 'RFG SYN-TAMKO-PLUS', 'RFG IWS-TAMKO-FC', 'RFG STRT-TAMKO',
        'RFG DRPE-AL', 'RFG RIDG-TAMKO-PL', 'RFG VLY-W', 'RFG PIPE-LD',
        'RFG CHIM-STD', 'RFG STPF-AL',
        'RFG RIDG-VNT-PR', 'RFG NAIL-LUMA', ...HEIGHT_PITCH,
        ...DUMPSTERS, 'PRM RES-OH', 'LAB MOB', 'LAB DEMOB', 'LAB CLN-M',
        'LAB PHOTO', 'LAB WALK', 'CUP KICK'
      ],
      extras: HAIL_EXTRAS,
      measurements: null
    }
  };

  function loadPreset(presetKey) {
    clearScope();
    const preset = PRESETS[presetKey];
    if (!preset) return;
    // If the preset ships its own measurements, overwrite state +
    // sync the DOM so the user sees the change. Otherwise leave the
    // user's typed measurements alone.
    if (preset.measurements) {
      state.measurements = Object.assign({}, state.measurements, preset.measurements);
      syncMeasurementInputs();
    }
    // The preset's own minimum charge, or none. The two repair buttons charge the company's own Repair Minimum when
    // there is one, set on the estimate as its floor so a saved quote keeps the number it was priced on.
    state.minJobCharge = (preset.useRepairMinimum && shopRepairMinimum()) || (preset.minJobCharge != null ? preset.minJobCharge : null);
    // The two repair presets are repair work; every other preset is a roof.
    state.workKind = REPAIR_PRESET_KEYS.indexOf(presetKey) !== -1 ? 'repair' : 'replacement';
    state.presetExtras = preset.extras || null;
    (preset.codes || []).forEach(c => state.scope.push(HEIGHT_PITCH.indexOf(c) !== -1 ? { code: c, overrides: {}, auto: true } : { code: c, overrides: {} }));
    // A roof preset loads in the picked maker's system for the tier (Joe,
    // 2026-12-22). Hail is the Class 4 line whatever the tier says; the
    // HailGuard preset is TAMKO already; a repair keeps the shingle listed.
    const _rs = window.NBDRoofSystems;
    if (_rs && _rs.isPlatform() && state.workKind === 'replacement' && presetKey !== 'tamko-storm-hailguard') {
      state.scope = _rs.applyToScope(state.scope, presetKey === 'hail-damage-insurance' && state.tier !== 'beyond' ? 'best' : state.tier, state.roofBrand || 'gaf');
    }
    if (_rs && state.workKind === 'replacement' && state.jobMode !== 'insurance') state.scope = _rs.ventPlan(state.scope, state.tier, { seed: true });
    _syncValleyMetal();
    state._reopenedClean = false;   // 3B: loading a preset is an edit
    render();
  }

  // Additive scope insertion for the job-template picker (job-templates.js
  // insertIntoV2). Unlike loadPreset this does NOT clearScope. Measurements
  // and the min-job floor only apply when the scope was empty — inserting a
  // repair template into a mid-build full-roof estimate must not clobber the
  // rep's typed measurements or lower the job floor.
  function addScopeEntries(entries, measurements, opts) {
    opts = opts || {};
    const wasEmpty = !(state.scope && state.scope.length);
    const existing = {};
    (state.scope || []).forEach(s => { existing[s.code] = true; });
    const EL = window.EstimateLogic, sizes = (EL && EL.DUMPSTERS) || [];
    const typedQty = (e) => !!(e.overrides && e.overrides.qty != null);
    const hadDumpster = (state.scope || []).some(s => sizes.indexOf(s.code) !== -1);
    const before = (state.scope || []).slice(), X = window.NBD_XACT_CATALOG;
    const one = (c) => (X && X.ONE_LINE && X.ONE_LINE[c]) || c;   // the line that does the same job
    let added = 0, skipped = 0;
    (entries || []).forEach(e => {
      if (!e || !e.code) return;
      if (existing[e.code]) { skipped++; return; }   // no double LAB MOB etc.
      if (before.some(s => one(s.code) === one(e.code))) { skipped++; return; }   // the same job under its other line
      if (hadDumpster && typedQty(e) && sizes.indexOf(e.code) !== -1) { skipped++; return; }   // one dumpster on the job
      existing[e.code] = true;
      state.scope.push(Object.assign({ code: e.code, overrides: Object.assign({}, e.overrides) }, e.auto ? { auto: true } : {}, e.savedCost ? { savedCost: e.savedCost } : {}));
      added++;
    });
    if (wasEmpty) {
      if (measurements) {
        state.measurements = Object.assign({}, state.measurements, measurements);
        syncMeasurementInputs();
      }
      if (opts.minJobCharge != null) state.minJobCharge = opts.minJobCharge;
    }
    // Roof Care Plan: replacement work anywhere in the job makes it a
    // replacement (no member discount); repair work marks an unmarked job.
    if (typeof opts.permit === 'boolean') {
      state.permitNeeded = opts.permit;
      if (!opts.permit) state.scope = state.scope.filter((s) => !/^PRM RES-/.test(s.code));
    }
    if (opts.workKind === 'replacement') state.workKind = 'replacement';
    else if (opts.workKind === 'repair' && (wasEmpty || !state.workKind)) state.workKind = 'repair';
    if (added || skipped) {
      _syncValleyMetal();
      state._reopenedClean = false;
      render();
    }
    return { added: added, skipped: skipped };
  }

  // ═════════════════════════════════════════════════════════
  // Rendering
  // ═════════════════════════════════════════════════════════

  // Shared per-SQ engine input. Used both for the retail-quote tier
  // cards (finalize) and for the canonical customer total in
  // getCurrentEstimate (V2-2/V2-pkb fix). Single source so the headline,
  // the highlighted card, and the saved grandTotal can never disagree.
  // NOTE: state.measurements.pitch is the RISE integer (e.g. 8 for 8/12);
  // parsePitch reads a bare number as the rise/run RATIO, so we pass
  // "<rise>/12" (see V2-1 fix).
  function buildPerSqInput() {
    const m = state.measurements || {};
    const deck = _deckingExtra();
    return {
      deckingExtra:     deck.retail,
      deckingCost:      deck.cost,
      rawSqft:          m.rawSqft,
      pitch:            (Number(m.pitch) || 6) + '/12',   // unknown pitch → 6/12 (non-steep), never auto-charge steep
      cutUpRoof:        m.cutUpRoof,
      // Set only when the report's waste is the higher one; the engine adds the cut-up 3% itself.
      wasteFactorOverride: (Number(m.reportWaste) > 0 && Number(m.reportWaste) > _pitchWaste()) ? Number(m.reportWaste) - (m.cutUpRoof ? 0.03 : 0) : undefined,
      ridgeLf:          m.ridgeLf,
      eaveLf:           m.eaveLf,
      hipLf:            m.hipLf,
      pipes:            m.pipes,
      tearOffLayers:    m.tearOffLayers,
      hasChimneyFlash:  m.hasChimneyFlash,
      chimneyLarge:     m.chimneyLarge === true,
      // Repair work is billed at its own size too (Joe, 2026-12-27).
      smallBuilding:    m.smallBuilding === true || state.workKind === 'repair',
      minSqRule:        m.minSqRule === 0 ? 0 : 1,
      hasSkylightFlash: m.hasSkylightFlash,
      valleyMetalLf:    m.valleyMetalLf,
      guttersLf:        m.guttersLf,
      stories:          m.stories,        // Phase 1: two-story / three-story+ adders
      accessLevel:      m.accessLevel,    // Phase 1: moderate / difficult access tier
      county:           state.county,
      city:             state.county,   // permit lookup uses city or county
      mode:             state.jobMode,
      tier:             state.tier,
      // The preset / job template's own floor wins over the per-SQ roof
      // minimum (calculatePerSq precedence). null = none set → the engine
      // uses the shop's per-SQ minimum. Before 2026-10-05 (bug #5) this was
      // never sent, so a $500 preset still quoted the $2,500 roof floor.
      minJobCharge:     state.minJobCharge,
      // Margin floor: this estimate's own per-square raise, by tier (or none).
      rateAddPerSq:     _floorRateAdd(),
      // This estimate's "No sales tax" choice (2026-12-17; false = as before).
      noSalesTax:       state.noSalesTax === true,
      noPermit:         state.permitNeeded === false
    };
  }

  // ── What a package (per-square) price does not cover (2026-12-28) ───────
  // The scope as engine items: saved costs and typed quantities on.
  function _scopeItems(entries) {
    const cat = window.NBD_XACT_CATALOG;
    return (entries || []).map(s => {
      const found = cat && _itemFor(cat, s);
      if (!found) return null;
      const base = _v2QuoteNamed(withSavedCost(found, s));
      const ov = s.overrides && s.overrides.qty;
      return (ov !== undefined && ov !== null && ov !== '') ? Object.assign({}, base, { _qtyOverride: Number(ov) }) : base;
    }).filter(Boolean);
  }
  // Decking is billed on top of the package at its own line price, as Job
  // Templates does (Joe, 2026-12-21, J-052). The builder listed it with a price
  // and left it out of the total. An estimate saved before this (deckRule 0)
  // keeps its total, and the note below says the decking is not in it.
  function _priceOnTop(items) {
    const set = Object.assign(tierSettings(state.tier), { mode: 'cash', minJobCharge: 0 });
    return window.EstimateLogic.resolveEstimate(items, state.measurements, set);
  }
  function _deckingExtra() {
    const none = { retail: 0, sf: 0 };
    if ((state.measurements || {}).deckRule === 0 || !window.EstimateLogic) return none;
    const items = _scopeItems(state.scope).filter((i) => (i.sub || i.subcategory) === 'decking');
    if (!items.length) return none;
    const r = _priceOnTop(items);
    if (!(Number(r.subtotal) > 0)) return none;
    return { retail: Number(r.subtotal), cost: Number(r.hardCost) || 0,
      sf: Math.round((r.lines || []).reduce((n, l) => n + (l.unit === 'SF' ? Number(l.quantity) || 0 : 0), 0)) };
  }
  // Is this priced scope line outside the package? Roofing, its labor, haul-off,
  // permit and delivery are inside it. Chimney and skylight flashing are inside
  // only when their charge is ticked, gutters only when their feet are typed.
  const PACKAGE_CATS = ['roofing', 'labor', 'disposal', 'permits', 'materials', 'protection', 'warranty', 'code-upgrade'];
  const NOT_IN_PACKAGE = ['LAB CARP', 'LAB STR', 'LAB DTL-HR', 'LAB BND-M', 'LAB WATR-D', 'CUP HC', 'CUP DCK-R', 'CUP RB', 'CUP FNR'];
  function _outsidePackage(line) {
    const code = String((line && line.code) || ''), m = state.measurements || {};
    if (!line || line.upgrade === true || line.source === 'passthru' || line.source === 'custom' || /^(SVC|JT PKG-)/.test(code) || !(Number(line.quantity) > 0) || !(lineRetail(line) > 0)) return false;
    if (line.subcategory === 'decking') return m.deckRule === 0;
    if (/^(RFG CHIM-|LAB CHM-D)/.test(code)) return !m.hasChimneyFlash;
    if (/^(RFG SKY-|LAB SKY-D)/.test(code)) return !m.hasSkylightFlash;
    if (line.subcategory === 'gutters' || line.subcategory === 'downspout' || /^GTR (HNG-H|EC|MITR)$/.test(code)) return !(Number(m.guttersLf) > 0);
    return NOT_IN_PACKAGE.indexOf(code) !== -1 || PACKAGE_CATS.indexOf(line.category) === -1;
  }
  // What the loaded preset leaves for the rep to decide, one tap each.
  function _presetExtrasHtml() {
    const left = (state.presetExtras || []).filter((x) => !state.scope.some((s) => s.code === x.code));
    if (!left.length) return '';
    return '<div class="v2-upg-off" data-preset-extras>Not on this quote. Add only if the work will be done: ' + left.map((x) =>
      '<button type="button" class="v2-custom-add" data-action="add-to-scope" data-code="' + x.code + '">+ ' + x.label + '</button>').join(' ') + '</div>';
  }
  // An outside line with no box of its own to tick can be charged in one tap: it
  // becomes a flat-price line at the price it has by line.
  function _chargeable(line) {
    return _outsidePackage(line) && !/^(RFG (CHIM|SKY)-|LAB (CHM|SKY)-D)/.test(line.code)
      && line.subcategory !== 'gutters' && line.subcategory !== 'downspout' && !/^GTR (HNG-H|EC|MITR)$/.test(line.code);
  }
  function _chargeOf(code) {
    const row = (state.scope || []).filter((s) => s.code === code);
    if (row.length !== 1 || !window.EstimateLogic) return null;
    const r = _priceOnTop(_scopeItems(row)), l = r && r.lines && r.lines[0];
    if (!l || !(Number(r.subtotal) > 0)) return null;
    return { amount: Math.round(Number(r.subtotal) * 100) / 100, cost: Math.round((Number(r.hardCost) || 0) * 100) / 100,
      desc: String(l.name || code) + ' (' + fmtQty(l.quantity, l.unit) + ' ' + l.unit + ')' };
  }
  function _chargeOutside(code) {
    const c = _chargeOf(code);
    if (!c || !addCustomLine(c.cost > 0 ? c : { amount: c.amount, desc: c.desc })) return false;
    state.scope = state.scope.filter((s) => s.code !== code);
    render();
    return true;
  }
  function _outsidePackageHtml(estimate) {
    if (!estimate || estimate.priceMode !== 'per-sq') return '';
    const m = state.measurements || {};
    const names = (estimate.lines || []).filter(_outsidePackage).map((l) => String(l.name || l.code));
    if (Number(m.chimneys) > 0 && !m.hasChimneyFlash && !names.some((n) => /chimney/i.test(n))) names.push('Chimney flashing');
    if (Number(m.skylights) > 0 && !m.hasSkylightFlash && !names.some((n) => /skylight/i.test(n))) names.push('Skylight flashing');
    if (!names.length) return '';
    const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const shown = names.slice(0, 5).map(esc).join(', ') + (names.length > 5 ? ' and ' + (names.length - 5) + ' more' : '');
    const taps = (estimate.lines || []).filter(_chargeable).map((l) => ({ l, c: _chargeOf(l.code) })).filter((x) => x.c)
      .map((x) => ' <button type="button" class="v2-custom-add" data-action="charge-outside" data-code="' + esc(String(x.l.code)) + '">Charge ' + _fmtTotal(x.c.amount) + ' for ' + esc(String(x.l.name || x.l.code)) + '</button>').join('');
    return '<div class="v2-upg-off" role="status" data-outside-package>⚠ Not in this package price: ' + shown +
      '. To charge for ' + (names.length === 1 ? 'it' : 'them') + ', add a flat-price line. For chimney or skylight flashing, tick its box; for gutters, type their feet.' + taps + '</div>';
  }

  // Overlay a reopened line's SAVED cost basis onto the live catalog item.
  // resolveLineItem takes explicit item.materialCost / item.laborCost ahead of
  // any catalog or inferred value (estimate-logic-engine.js:787, :806), so this
  // pins a reopened line to what it was quoted at. Non-destructive: always a
  // fresh object, never a mutation of the shared catalog entry. Used by every
  // path that feeds resolveEstimate — keep them in sync.
  // A job template's own line, reopened from a saved estimate, is the line that
  // was saved (2026-12-25): its name, unit and price. The template may have been
  // edited, shared, undone or deleted since, and none of that moves a quote.
  function _itemFor(cat, s) {
    return s.savedItem || cat.find(s.code);
  }
  function _savedJtItem(r) {
    const pkg = /^JT PKG-/.test(r.code), mat = parseFloat(r.materialCostPerUnit), lab = parseFloat(r.laborCostPerUnit);
    // A row from before the per-unit costs were saved still reads the template.
    if (!pkg && (!/^JT /.test(r.code) || !Number.isFinite(mat) || !Number.isFinite(lab))) return null;
    const cat = window.NBD_XACT_CATALOG, live = (!pkg && cat && cat.find(r.code)) || {};
    return Object.assign({}, live, { code: r.code, name: r.desc || r.name || r.code, category: r.category || live.category || (pkg ? 'roofing' : 'custom'),
      unit: r.unit || live.unit || (pkg ? 'JOB' : 'EA'), materialCost: mat || 0, laborCost: lab || 0, tier: 'any' },
      pkg ? { qtyOverride: 1, source: 'job-template-package', tags: ['roof-package'] } : { fixedRetail: null, source: 'job-template' });
  }

  function withSavedCost(base, s) {
    return (s && (s.savedCost || s.auto)) ? Object.assign({}, base, s.savedCost, s.auto ? { autoCharge: true } : {}) : base;
  }

  // A reopened row's saved fixed customer price (2026-12-14: company prices),
  // merged into its savedCost so withSavedCost pins the line to it.
  function _withSavedRetail(row, savedCost) {
    const tag = _fixedRetailTagOf(row);
    return tag.fixedRetail != null ? Object.assign({}, savedCost || {}, tag) : savedCost;
  }

  // Quantity label for the scope panels.
  //
  // NEVER round a fractional quantity to a whole number. The old rule was
  // "one decimal for SQ and LF, whole numbers for everything else", so a
  // 1.5-hour detail line rendered as "2 HR" beside its correct $127.50
  // total — and $85/hr x 2 HR = $170, so the line read as arithmetic that
  // was 25% short. The math was right; the label was lying.
  //
  // SQ and LF keep the one-decimal house format (23 reads "23.0") but gain a
  // hundredths place when one carries information: job templates ship 0.35
  // and 0.7 SQ scopes, and "0.4 SQ" is the same lie in a different unit.
  // Every other unit prints whole when whole, fractional when not.
  function fmtQty(q, unit) {
    const n = Math.round((Number(q) || 0) * 100) / 100;
    const u = String(unit || '').toUpperCase();
    if (u === 'SQ' || u === 'LF') {
      return (Math.round(n * 10) / 10 === n) ? n.toFixed(1) : n.toFixed(2);
    }
    return String(n);
  }

  // The number to SHOW for one line.
  //
  // resolveEstimate stamps two figures on every line: lineTotal (the
  // contractor's COST basis) and retailTotal (what the customer is
  // charged — material at markup, labor as-is). Every customer document
  // prints retailTotal. The builder's own scope panels printed lineTotal,
  // so the same drip-edge line read $52 on screen and $61.75 on the PDF,
  // the per-line numbers never footed to the headline total, and the panel
  // that a rep quotes from was the one showing cost.
  //
  // Show retail here too. The cost basis and margin still have a home —
  // the internal rollup under the scope list — where it is labelled.
  function lineRetail(line, markupPct) {
    if (!line) return 0;
    const r = Number(line.retailTotal);
    if (Number.isFinite(r)) return r;
    const mat = Number(line.materialTotal) || 0;
    const lab = Number(line.laborTotal) || 0;
    if (mat === 0 && lab === 0) {
      return Number(line.lineTotal || line.total || ((line.quantity || 1) * (line.unitPrice || 0))) || 0;
    }
    const mkp = Number(markupPct);
    return mat * (1 + (Number.isFinite(mkp) ? mkp : 0.25)) + lab;
  }

  // Shop-wide line-item settings, read back from the Settings > Estimates
  // panel (localStorage nbd_est_settings_v3, via EstimateBuilderV2).
  //
  // The panel headed "V2 Engine · Line-Item Mode — these percentages apply
  // to every line-item estimate" was not reaching the engine: this file sent
  // resolveEstimate only { tier, mode, county }, so it fell through to its
  // own 25 / 10 / 10 defaults and a tenant who edited any of the three saw
  // no change on any estimate. Same story for the minimum charge. Forward
  // them, and only forward values that are actually numbers so a blank or
  // corrupted field can never zero out a price.
  function shopSettings() {
    try {
      if (window.EstimateBuilderV2 && typeof window.EstimateBuilderV2.loadSettings === 'function') {
        return window.EstimateBuilderV2.loadSettings() || {};
      }
    } catch (_) { /* settings are optional — the engine has its own defaults */ }
    return {};
  }

  // Markup / overhead / profit and, since 2026-11-17 (repo sweep M5), the
  // shop's "Round to": line-item totals were always rounded to $25 here.
  // estimate-builder-v2.js lineItemSettings is the one reader (Job Templates
  // uses it too); the loop below is only reached if that file is not loaded.
  function shopLineItemRates() {
    try {
      if (window.EstimateBuilderV2 && typeof window.EstimateBuilderV2.lineItemSettings === 'function') {
        return window.EstimateBuilderV2.lineItemSettings() || {};
      }
    } catch (_) { /* fall through to the local read */ }
    const s = shopSettings();
    const out = {};
    ['materialMarkupPct', 'overheadPct', 'profitPct'].forEach(function (k) {
      const raw = s[k];
      // Number(null) and Number('') are both 0, and a forwarded 0 would zero
      // out a real overhead or markup. Only an actual number counts.
      if (raw === null || raw === undefined || raw === '') return;
      const v = Number(raw);
      if (Number.isFinite(v) && v >= 0) out[k] = v;
    });
    const r = (s.roundTo === null || s.roundTo === undefined || s.roundTo === '') ? NaN : Number(s.roundTo);
    if (Number.isFinite(r) && r > 0) out.roundTo = r;
    return out;
  }

  // This estimate's tax / O&P line choices (2026-12-17) as engine settings.
  // Only a choice that is ON is sent, so an estimate with both off hands
  // resolveEstimate exactly the settings it got before.
  function _lineChoiceSettings() {
    const out = {};
    if (state.ohpInPrices === true) out.ohpInPrices = true;
    if (state.noSalesTax === true) out.noSalesTax = true;
    return out;
  }

  // 0 means "no floor", which is the default and the honest one for a
  // hand-built repair. Only a positive number a human set is a floor.
  function shopRepairMinimum() {
    const v = Number(shopSettings().minRepairCharge);
    return (Number.isFinite(v) && v > 0) ? v : 0;
  }

  // The settings object every resolveEstimate call in this file should use,
  // so the tier cards, the headline and the saved estimate all price on the
  // same rules. Keep in sync with getCurrentEstimate.
  function tierSettings(tier) {
    const out = Object.assign({
      tier: tier,
      mode: state.jobMode,
      county: state.county
    }, shopLineItemRates(), _lineChoiceSettings());
    const floor = (state.minJobCharge != null) ? Number(state.minJobCharge) : shopRepairMinimum();
    if (Number.isFinite(floor) && floor > 0) out.minJobCharge = floor;
    return _applyOptIns(out);
  }

  // This estimate's O&P opt-out (J-021): only an explicit false changes
  // anything, so every estimate built before (null) prices exactly as it did.
  // The engine already takes both as settings — no engine default moves.
  function _applyOptIns(settings) {
    if (state.ohpOn === false) { settings.overheadPct = 0; settings.profitPct = 0; }
    return settings;
  }

  // Does the per-SQ customer-total overlay in getCurrentEstimate apply? The
  // SAME condition it runs on, so the upgrade rule and the price cannot drift.
  function _perSqOverlayApplies() {
    return state.mode === 'per-sq'
      && state.jobMode !== 'insurance'
      && !!window.EstimateBuilderV2
      && typeof window.EstimateBuilderV2.calculateAllTiers === 'function'
      && !!state.measurements && Number(state.measurements.rawSqft) > 0;
  }

  // Why this estimate's per-square price must not go out, or '' (Joe, 2026-12-29;
  // the rule is EstimateBuilderV2.ratesStop). Only a price worked out now counts:
  // a reopened, unchanged estimate replays its saved numbers and has no
  // perSqTiers, and a line-item or insurance price uses no package rate.
  function _ratesStop(estimate, retry) {
    const B = window.EstimateBuilderV2;
    if (!estimate || !estimate.perSqTiers || !B || typeof B.ratesStop !== 'function') return '';
    return B.ratesStop({ retry: retry === true });
  }
  // The company's settings landed while the builder is open: price the screen
  // again, and say so when a stopped quote can go on.
  function _onRatesLanded() {
    const modal = document.getElementById('estV2Modal');
    if (!modal || !modal.classList || !modal.classList.contains('open')) return;
    const was = _ratesWereOff;
    render();
    if (was && !_ratesWereOff) _toast('Your saved roof prices loaded. Check the price, then go on.', 'success');
  }
  let _ratesWereOff = false;   // the last paint showed a stopped quote

  // Why this estimate's upgrade rows are NOT in the price right now, or null
  // when they are (review of #1763, 2026-09-25). They stay in state.upgrades
  // either way, so undoing the cause brings them back; while a reason holds,
  // the scope list and the Selected list say so and a save logs them
  // "removed" instead of leaving the log claiming "chosen" for a line the
  // saved estimate no longer has.
  function _upgradesOffReason(itemsCount) {
    if (!(state.upgrades || []).length) return null;
    if (state.jobMode === 'insurance') return 'upgrades are never part of an insurance claim';
    if (_perSqOverlayApplies()) return state.upgrades.every(_isPackageAddOn) ? null : 'a per-SQ quote prints no line items — switch to line-item to include them';
    if (!itemsCount) return 'upgrades add onto the job’s scope, and the scope is empty';
    return null;
  }

  // An add-on the homeowner accepted on the deal page, while the price is a
  // per-square package: it is in the price, on top of the package, and the paper
  // prints it (customer-estimate-rows.js packageAddOns, 2026-12-29).
  function _isPackageAddOn(r) {
    return !!r && r.pickedOnline === true && _perSqOverlayApplies();
  }

  // The scope list's warning while upgrades are out of the price ('' when
  // they are in it, or there are none).
  function _upgradesOffHtml(reason) {
    const n = (state.upgrades || []).filter((r) => !_isPackageAddOn(r)).length;
    if (!n || !reason) return '';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return '<div class="v2-upg-off" role="status" data-upg-off>⚠ ' + n + ' upgrade' + (n === 1 ? '' : 's') +
      ' the homeowner chose ' + (n === 1 ? 'is' : 'are') + ' not in this price: ' + esc(reason) + '. Saving now leaves ' +
      (n === 1 ? 'it' : 'them') + ' off this estimate.</div>';
  }

  // A total prints its cents when it has any (review of #1763, 2026-09-25:
  // upgrades add exact tax on top of the $25-rounded engine total, so a
  // whole-dollar display disagreed with the saved grandTotal).
  function _fmtTotal(n) {
    const c = Math.round((Number(n) || 0) * 100);
    const d = (c % 100 === 0) ? 0 : 2;
    return '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  // Re-add a reopened estimate's upgrade rows to a live re-resolve (stage 2,
  // 2026-09-25). Each at its FROZEN face value — the quoted price never moves
  // with today's library — and taxed at the estimate's CURRENT rate with the
  // same integer rounding NBDUpgrades.price() used, so an unchanged county
  // reproduces the saved tax to the cent and a new county re-taxes exactly.
  // The engine's nearest-$25 total is kept; the upgrades add on top of it
  // (NBDUpgrades.totalsWithUpgrades, which also re-applies a job minimum to
  // the whole job instead of billing the floor gap on top).
  //
  // Not on an insurance claim and not on a per-SQ quote: upgrades never go
  // inside a claim, and a per-SQ customer paper prints no lines. The rows
  // stay in state.upgrades (switching back restores them) but price nothing.
  // One kind does go on a per-SQ package, after its price is set: the add-ons
  // the homeowner accepted online (_applyPackageAddOns).
  //
  // Review of #1763 (2026-09-25): whether upgrades price is decided by
  // _upgradesOffReason — ONE rule for the price, the scope list's warning,
  // the Selected list and the saved log — and the per-SQ half reads whether
  // the per-SQ overlay REALLY applies (_perSqOverlayApplies), not the mode
  // toggle alone: a per-SQ toggle the overlay cannot honour (no roof area)
  // prices line-item, so the upgrades stay in that price.
  function _applyUpgradeLines(estimate, itemsCount) {
    const ups = state.upgrades || [];
    if (!ups.length || !estimate) return;
    if (_perSqOverlayApplies() || _upgradesOffReason(itemsCount)) return;
    const U = window.NBDUpgrades;
    const { cents: upgCents, taxCents } = _upgradeMoney(ups, estimate.taxRate);
    if (U && typeof U.totalsWithUpgrades === 'function') {
      const t = U.totalsWithUpgrades({
        subtotal: estimate.subtotal, tax: estimate.tax, grandTotal: estimate.total,
        minJobApplied: estimate.minJobApplied, minJobCharge: estimate.minJobCharge, roundTo: shopLineItemRates().roundTo || 25,
      }, { upgradeCents: upgCents, taxCents: taxCents, errors: [] });
      estimate.subtotal = t.subtotal;
      estimate.tax = t.tax;
      estimate.total = t.grandTotal;
      estimate.minJobApplied = t.minJobApplied;
    } else {
      estimate.subtotal = (Math.round((Number(estimate.subtotal) || 0) * 100) + upgCents) / 100;
      estimate.tax = (Math.round((Number(estimate.tax) || 0) * 100) + taxCents) / 100;
      estimate.total = (Math.round((Number(estimate.total) || 0) * 100) + upgCents + taxCents) / 100;
    }
    _pushUpgradeLines(estimate, ups, upgCents, taxCents);
  }
  // What a list of upgrade rows adds: their cents, and the tax on all of them, rounded once.
  function _upgradeMoney(ups, taxRate) {
    const U = window.NBDUpgrades;
    const rate = Number(taxRate) || 0;
    const cents = ups.reduce((s, r) => s + _upgradeRowCents(r), 0);
    return { cents, taxCents: (U && typeof U.taxCentsAt === 'function')
      ? U.taxCentsAt(cents, rate)
      // Same half-up integer rounding as upgrade-pricing.js taxOn — only
      // reached if the upgrade files failed to load with this bundle.
      : Math.floor((cents * Math.round(rate * 1e6) + 500000) / 1e6) };
  }
  // The add-ons a homeowner accepted online, on top of the per-SQ package price
  // just set: the same cents functions/deal-choices.js wrote when they accepted,
  // so a reopen that changes nothing keeps the total. Every package's price goes
  // up alike, as it does for a pass-through fee. The job minimum is the
  // package's own and never takes an accepted add-on in.
  function _applyPackageAddOns(estimate, tiers) {
    const ups = (state.upgrades || []).filter(_isPackageAddOn);
    if (!ups.length) return;
    const { cents, taxCents } = _upgradeMoney(ups, estimate.taxRate);
    const plus = (n, c) => (Math.round((Number(n) || 0) * 100) + c) / 100;
    estimate.subtotal = plus(estimate.subtotal, cents);
    estimate.tax = plus(estimate.tax, taxCents);
    estimate.total = plus(estimate.total, cents + taxCents);
    _v2Tiers().forEach((k) => { if (tiers[k]) tiers[k].total = plus(tiers[k].total, cents + taxCents); });
    _pushUpgradeLines(estimate, ups, cents, taxCents);
  }
  function _pushUpgradeLines(estimate, ups, upgCents, taxCents) {
    estimate.lines = estimate.lines || [];
    ups.forEach((r) => {
      const cents = _upgradeRowCents(r);
      const qty = Number(r.quantity) || 1;
      const unit = Number.isFinite(Number(r.unitPrice)) ? Number(r.unitPrice) : (cents / 100) / qty;
      estimate.lines.push(Object.assign({
        code: r.code,
        name: r.desc,
        quantity: qty,
        unit: r.unit || 'EA',
        unitPrice: unit,
        // Face value, no cost basis: lineTotal == retail, like a pass-through
        // fee (finalization's lineRetailTotal and every saved-row reader take
        // retailTotal / face as-is).
        lineTotal: cents / 100,
        retailPerUnit: unit,
        retailTotal: cents / 100,
        category: r.category || 'Upgrades',
        source: 'upgrade',
        qtyOverridden: false,
      }, _upgradeTagsOf(Object.assign({}, r, { upgrade: true }))));
    });
    estimate.upgradeCents = upgCents;
    estimate.upgradeTaxCents = taxCents;
  }

  // ── Roof Care Plan member discount (2026-10-05) ─────────────────────
  // Repair work for a member: a visible "Roof Care Plan member — 10% off
  // repairs" line (care-plan-discount.js). Never on a replacement (per-SQ
  // pricing or a replacement preset/template) and never on an insurance claim.
  const REPAIR_PRESET_KEYS = ['small-repair', 'shingle-patch'];
  const _CPD = () => window.NBDCarePlanDiscount || null;
  function _isMemberDiscountLine(line) {
    const D = _CPD();
    return !!(D && D.isDiscountLine(line));
  }
  function _memberDiscountDecision() {
    const D = _CPD();
    if (!D) return null;
    return D.decide({
      lead: _linkedLeadForDeposit(),
      workKind: state.workKind,
      jobMode: state.jobMode,
      priceMode: _perSqOverlayApplies() ? 'per-sq' : 'line-item',
    });
  }
  function _applyMemberDiscount(estimate) {
    const D = _CPD();
    const d = _memberDiscountDecision();
    estimate.memberDiscountReason = d ? d.reason : null;   // read by renderScope, never persisted
    if (D && d && d.applies) D.apply(estimate);
  }
  function setWorkKind(kind) {
    const k = (kind === 'repair' || kind === 'replacement') ? kind : null;
    if (state.workKind === k) return;
    state.workKind = k;
    state._reopenedClean = false;   // it changes the price — an edit
    render();
  }
  function _fmtSignedTotal(n) {
    const c = Math.round((Number(n) || 0) * 100);
    return (c < 0 ? '−' : '') + _fmtTotal(Math.abs(c) / 100);
  }
  // A saved discount row keeps its tag and reads −$X.XX, not $-X.XX.
  function _memberDiscountTagOf(line) {
    if (!_isMemberDiscountLine(line)) return {};
    const c = Math.round((Number(line.retailPerUnit) || 0) * 100);
    return { source: 'care_plan_discount', rate: (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toFixed(2) };
  }
  // The note above the scope list on a member's estimate ('' otherwise).
  function _memberDiscountHtml(estimate) {
    const D = _CPD();
    const reason = estimate && estimate.memberDiscountReason;
    if (!D || !reason || reason === 'not_member') return '';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let btn = '';
    if (reason === 'applied') btn = '<button type="button" class="ui-btn-quiet cp-note-btn" data-action="cp-work-kind" data-arg="replacement">Not repair work</button>';
    else if (reason === 'not_repair' || (reason === 'replacement' && state.mode !== 'per-sq')) btn = '<button type="button" class="ui-btn-quiet cp-note-btn" data-action="cp-work-kind" data-arg="repair">This is repair work</button>';
    const amt = reason === 'applied' && estimate.memberDiscount
      ? ' <strong class="ui-money">' + esc('−' + _fmtTotal(estimate.memberDiscount.cents / 100)) + '</strong>' : '';
    return '<div class="cp-note' + (reason === 'applied' ? ' is-on' : '') + '" role="status" data-cp-note="' + esc(reason) + '">' +
      '<span class="cp-note-text">🛡 ' + esc(D.reasonText(reason)) + amt + '</span>' + btn + '</div>';
  }

  // Economy names no shingle line on the quote (roof-systems.js customerName).
  // The permit line reads for the job's state (estimate-catalog-xactimate.js permitLine).
  function _v2QuoteNamed(item) {
    const rs = window.NBDRoofSystems;
    const permit = _v2PermitLine(item.code);
    const name = permit ? (permit.code === item.code ? permit.name : 'Residential Building Permit')
      : rs ? rs.customerName(item.code, state.tier, item.name) : item.name;
    return name === item.name ? item : Object.assign({}, item, { name });
  }
  function _v2PermitLine(code) {
    const cat = window.NBD_XACT_CATALOG;
    return (cat && typeof cat.permitLine === 'function') ? cat.permitLine(code, state.customer && state.customer.address) : null;
  }
  // A Kentucky job carries Kentucky's permit line, an Ohio job Ohio's (Joe, 2026-12-25). A saved
  // estimate's own line keeps the cost it was quoted at (savedCost), so it is not swapped.
  function _v2SyncPermit() {
    if (state._reopenedClean) return;
    let changed = false;
    const seen = {};
    const next = (state.scope || []).map((x) => {
      const p = (x && !x.savedCost) ? _v2PermitLine(x.code) : null;
      if (!p || p.code === x.code) return x;
      changed = true;
      return Object.assign({}, x, { code: p.code });
    }).filter((x) => { const c = x && x.code; if (/^PRM RES-/.test(c)) { if (seen[c]) return false; seen[c] = true; } return true; });
    if (changed) state.scope = next;
  }
  function getCurrentEstimate() {
    const cat = window.NBD_XACT_CATALOG;
    if (!cat) return null;
    _v2SyncPermit();
    _v2SyncLayers();
    _syncDumpster();
    // Merge each scope entry's override.qty onto the catalog item
    // so resolveLineItem() can skip the formula. Non-destructive —
    // we spread a fresh object so the catalog's original item stays
    // untouched and other consumers see clean data.
    const items = _scopeItems(state.scope);
    // Even if the catalog scope is empty, a pass-through line alone
    // can constitute a mini-estimate (e.g. a standalone measurement-
    // report invoice). When both are empty there's nothing to show.
    const hasPassThru = (state.passThru || []).length > 0;
    if (!items.length && !hasPassThru) return null;
    if (!window.EstimateLogic) return null;
    const settings = Object.assign({
      tier: state.tier,
      mode: state.jobMode,
      county: state.county
    }, shopLineItemRates(), _lineChoiceSettings());
    // Minimum charge, in precedence order:
    //   1. the preset or job template's own floor (state.minJobCharge)
    //   2. the shop's opt-in repair minimum from Settings > Estimates
    // There is deliberately NO third fallback. #1470 removed the hidden
    // $2,500 engine default that quoted a $555 pipe-boot repair at $2,500;
    // a floor now exists only because somebody set one.
    if (state.minJobCharge != null) {
      settings.minJobCharge = state.minJobCharge;
    } else {
      const shopMin = shopRepairMinimum();
      if (shopMin > 0) settings.minJobCharge = shopMin;
    }
    _applyOptIns(settings);   // J-021: O&P / tax off only when the rep turned them off
    // "Use this price": this estimate's own raise to the margin floor, over
    // the shop's rates. Never on an insurance scope (exempt from the floor).
    if (state.jobMode !== 'insurance') {
      const fm = _floorPctOrNull(state.floorMarkupPct), fp = _floorPctOrNull(state.floorProfitPct);
      if (fm !== null) settings.materialMarkupPct = fm;
      if (fp !== null) settings.profitPct = fp;
    }
    // Resolve catalog scope first. If there are no catalog items,
    // start with an empty shell so the pass-through lines can
    // produce a valid { lines, subtotal, total } structure.
    const estimate = items.length
      ? window.EstimateLogic.resolveEstimate(items, state.measurements, settings)
      // null, not 0 and not missing: these lines have no cost behind them. A missing
      // figure read as $NaN on the review step and stopped the save (2026-12-26).
      : { lines: [], materialCost: null, laborCost: null, materialRetail: 0, overhead: 0, profit: 0,
          subtotal: 0, tax: 0, taxRate: null, total: 0 };

    // Upgrades BEFORE pass-through fees: the job-minimum unwind in
    // _applyUpgradeLines must see the engine's own totals only (a Services
    // fee added after the floor would otherwise be pulled under it).
    _applyUpgradeLines(estimate, items.length);
    // Roof Care Plan member — 10% off repairs (2026-10-05): on the job's own
    // price (engine + upgrades), BEFORE pass-through fees, which are never
    // discounted. care-plan-discount.js decides and does the math.
    _applyMemberDiscount(estimate);
    // Read by renderScope / the Selected list (never persisted:
    // buildSavePayload names its fields).
    estimate.upgradesOffReason = _upgradesOffReason(items.length);

    // Append every pass-through line. These are flat-fee charges
    // (measurement report, e-sign fee, permit upcharge) that don't
    // scale with roof size — the engine formulas don't apply. Field
    // shape matches what resolveEstimate produces so renderScope /
    // finalizers read them uniformly.
    for (const p of (state.passThru || [])) {
      const amt = Number(p.amount) || 0;
      estimate.lines = estimate.lines || [];
      estimate.lines.push({
        code:      p.code || 'SVC CUSTOM',
        name:      _flatName(p),
        quantity:  1,
        unit:      'ea',
        unitPrice: amt,
        lineTotal: amt,
        // Pass-through fees are charged at FACE — no markup, no O&P — so
        // retail == cost here. Set explicitly so retail-reading consumers
        // (invoice items, server quote, saved rows) don't re-derive it.
        retailPerUnit: amt,
        retailTotal:   amt,
        category:  'Services',
        source:    p.source || 'passthru',
        qtyOverridden: false
      });
      // In cents (repo sweep 2026-11-17, L7): float dollars left residue in the
      // saved money fields ($325 + $0.10 + $0.10 = 325.20000000000005).
      const amtCents = Math.round(amt * 100);
      estimate.subtotal = (Math.round((Number(estimate.subtotal) || 0) * 100) + amtCents) / 100;
      estimate.total    = (Math.round((Number(estimate.total)    || 0) * 100) + amtCents) / 100;
      estimate.materialRetail = estimate.materialRetail || 0;
      // Margin floor: what was passed through at face is cost, not margin,
      // unless the rep said what this line really costs.
      const costCents = p.cost > 0 ? Math.round(p.cost * 100) : amtCents;
      estimate.passThroughCost = (Math.round((Number(estimate.passThroughCost) || 0) * 100) + costCents) / 100;
    }

    // ── V2-2 / V2-pkb (estimate-qa-2026-06-08): canonical customer total ──
    // For PER-SQ CASH (retail Good-Better-Best) estimates, the customer total is
    // the SELECTED tier's per-SQ price (locked spec; matches classic estimates.js
    // :522-528). The line-item resolveEstimate sum is the INTERNAL cost basis
    // (kept as internalLineItemTotal). LINE-ITEM and INSURANCE estimates keep the
    // scope total — insurance prices off the approved scope, never a retail tier,
    // so we gate on jobMode too. priceMode reflects what actually set grandTotal.
    const passThruSum = (state.passThru || [])
      .reduce((s, p) => s + Math.round((Number(p.amount) || 0) * 100), 0) / 100;
    estimate.priceMode = 'line-item';   // flipped to 'per-sq' only when the overlay applies
    if (_perSqOverlayApplies()) {
      const tiers = window.EstimateBuilderV2.calculateAllTiers(buildPerSqInput());
      const deck = _deckingExtra();
      // Fold flat pass-through fees (e.g. the $75 aerial-measurement report that
      // applyMeasurementResult auto-adds) into EACH tier's customer total, so the
      // tier cards, the "Your Investment" headline, prices{}, and the saved
      // grandTotal all show the SAME number — else they disagree by passThruSum
      // (a smaller resurrection of the V2-2 bug this fix exists to kill).
      if (passThruSum) {
        _v2Tiers().forEach(k => {
          if (tiers[k]) tiers[k].total = (Math.round((Number(tiers[k].total) || 0) * 100) + Math.round(passThruSum * 100)) / 100;
        });
      }
      const chosen = tiers[state.tier] || tiers.better;
      if (chosen) {
        estimate.internalLineItemTotal = estimate.total;   // cost basis (Internal View)
        estimate.total    = chosen.total;                  // tier price + passThru (all-in)
        estimate.subtotal = (Math.round((Number(chosen.subtotal) || 0) * 100) + Math.round(passThruSum * 100)) / 100;
        estimate.taxRate  = chosen.taxRate;
        estimate.tax      = chosen.tax;
        // The chosen tier's floor, not the line-item basis's (2026-10-05
        // bug #3): without these a floored per-SQ quote printed the floor gap
        // as "Rounding" and the Internal View said "Min job applied: No".
        estimate.minJobApplied = !!chosen.minJobApplied;
        estimate.minJobCharge  = Number(chosen.minJobCharge) || 0;   // floor in force, like resolveEstimate
        _applyPackageAddOns(estimate, tiers);
        // The deposit is stamped on the ALL-IN customer total at the end of
        // getCurrentEstimate (_stampDeposit → deposit-rule.js). This line used
        // to be its own "cash 50% / insurance 0%" copy (2026-09-25).
        estimate.tier     = (tiers[state.tier] ? state.tier : 'better');
        // Every tier's price (five since 2026-10-02) — the deal room, portal
        // and quote read this map.
        estimate.prices   = {};
        _v2Tiers().forEach(k => { if (tiers[k]) estimate.prices[k] = tiers[k].total; });
        estimate.perSqTiers = tiers;        // .total now passThru-inclusive; reused in finalize
        estimate.priceMode  = 'per-sq';
        // For the customer's paper: the squares billed and the roof's own size.
        estimate.roofMin = chosen.minSqApplied ? { sq: Math.round(chosen.sq * 100) / 100, sqft: Math.round(chosen.rawSqft) } : null;
        // ...and the new decking inside the price.
        estimate.deckIn = deck.retail > 0 ? { sf: deck.sf } : null;
        // Reconcile the Internal View margin to the per-SQ customer total (it was
        // computed against the line-item cost basis → understated true margin).
        const hardCost = (estimate.hardCost != null)
          ? estimate.hardCost
          : ((estimate.internal && estimate.internal.hardCost) || 0);
        estimate.internal = Object.assign({}, estimate.internal, {
          margin: estimate.total - hardCost,
          marginPct: estimate.total > 0 ? ((estimate.total - hardCost) / estimate.total) * 100 : 0
        });
      }
    }
    // A reopened Job Template estimate stays one after an edit, so its
    // documents keep the job type's workmanship warranty (see _jobTypeFieldsOf).
    // Per-SQ still wins downstream: estimateWarranty() treats a per-SQ quote
    // as roofing with a real tier.
    if (state.jobType) Object.assign(estimate, JSON.parse(JSON.stringify(state.jobType)));
    // The kind of work rides on the estimate too (2026-10-07, audit H4), so
    // estimateWarranty() gives a repair the repair warranty in every document
    // and the deal room, not roofing's tier sentence.
    if (state.workKind === 'repair' || state.workKind === 'replacement') estimate.workKind = state.workKind;
    // Only flat-price lines, and every one has its cost: the margin is known.
    // With one left blank it stays "unknown", never a guess.
    if (!items.length && estimate.priceMode !== 'per-sq') {
      const flat = (state.passThru || []).filter((p) => p && p.source === 'custom' && p.amount > 0);
      if (flat.length && flat.every((p) => p.cost > 0)) estimate.hardCost = 0;   // it is all in passThroughCost
    }
    _applyCustomLineTotals(estimate, settings);
    return _stampDeposit(estimate);
  }

  // Custom lines (J-021, 2026-12-14). The base lines are already in the total
  // at face (the passThru loop above). Here: sales tax on them whenever this
  // estimate charges tax ("No sales tax" not ticked) on a cash, line-item estimate, at the rate the engine
  // resolves for this job; and the optional add-ons,
  // listed with their price and a "total with option", never in the total.
  // Cents throughout; the deposit is stamped on the base total after this.
  function _applyCustomLineTotals(estimate, settings) {
    const customCents = (state.passThru || []).filter((p) => p && p.source === 'custom')
      .reduce((s, p) => s + Math.round((Number(p.amount) || 0) * 100), 0);
    let rate = 0;
    if (state.noSalesTax !== true && customCents > 0 && state.jobMode !== 'insurance' && estimate.priceMode !== 'per-sq') {
      if (estimate.taxRate != null) rate = Number(estimate.taxRate) || 0;
      else if (window.EstimateLogic) {
        // No catalog lines: ask the engine for this job's rate (an empty scope
        // prices $0, and no floor is passed, so nothing else comes back).
        const probe = window.EstimateLogic.resolveEstimate([], state.measurements, Object.assign({}, settings, { minJobCharge: 0 }));
        rate = Number(probe && probe.taxRate) || 0;
        estimate.taxRate = rate;
      }
      if (rate > 0 && customCents > 0) {
        const t = Math.round(customCents * rate);
        estimate.tax = (Math.round((Number(estimate.tax) || 0) * 100) + t) / 100;
        estimate.total = (Math.round((Number(estimate.total) || 0) * 100) + t) / 100;
      }
    }
    // The options, each with the whole total it would make. The minimum charge and
    // the $25 rounding are on the catalog part, so swapping one flat line for
    // another moves the total by the difference and its tax.
    const pick = _optionLines();
    if (pick.picked && pick.others.length) {
      const cents = (p) => Math.round((Number(p.amount) || 0) * 100);
      const base = Math.round((Number(estimate.total) || 0) * 100), was = cents(pick.picked);
      const taxNow = Math.round(customCents * rate);
      estimate.quoteOptions = pick.all.map((p, i) => {
        const diff = cents(p) - was;
        const total = base + diff + Math.round((customCents + diff) * rate) - taxNow;
        return { n: i + 1, label: p.optionName || null, name: p.desc || '', picked: p === pick.picked, totalCents: total, diffCents: total - base };
      });
    }
    const opts = (state.optionalLines || []).filter((o) => o && !o.option && Math.round((Number(o.amount) || 0) * 100) > 0);
    if (!opts.length) return;
    let oc = 0;
    estimate.optionalLines = opts.map((o) => {
      const c = Math.round(Number(o.amount) * 100);
      oc += c;
      return { code: o.code, name: o.desc, amount: c / 100, cents: c };
    });
    estimate.optionalCents = oc;
    const ot = rate > 0 ? Math.round(oc * rate) : 0;
    estimate.optionalTaxCents = ot;
    estimate.totalWithOptions = (Math.round((Number(estimate.total) || 0) * 100) + oc + ot) / 100;
  }

  // ── Custom lines + opt-ins: the builder's own actions (J-021) ──────────
  // Dollars as typed ("$1,250.50") → cents, or null for blank / bad / ≤ 0.
  function _customCents(v) {
    const s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const c = Math.round(Number(s) * 100);
    return (c > 0 && c < 100000000) ? c : null;
  }
  function _nextCustomCode() {
    const used = {};
    (state.passThru || []).concat(state.optionalLines || []).forEach((p) => { if (p && p.code) used[p.code] = true; });
    let n = 1;
    while (used['SVC CUSTOM-' + n]) n++;
    return 'SVC CUSTOM-' + n;
  }
  function _customLine(code) {
    return (state.passThru || []).find((p) => p && p.source === 'custom' && p.code === code) || null;
  }
  // The same, with the options and add-ons that are not in the total.
  function _flatLine(code) {
    return _customLine(code) || (state.optionalLines || []).find((o) => o && o.code === code) || null;
  }
  function _flatDesc(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, CUSTOM_DESC_MAX); }
  function _escText(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // A reopened estimate replays its saved rows. Words edited since go on them here, with no re-pricing.
  function _wordsAsTyped(est) {
    const all = _optionLines().all;
    est.lines = (est.lines || []).map((l) => { const p = l && _customLine(l.code); return p ? Object.assign({}, l, { name: _flatName(p) }) : l; });
    if (Array.isArray(est.quoteOptions) && est.quoteOptions.length === all.length) {
      est.quoteOptions = est.quoteOptions.map((o, i) => Object.assign({}, o, { label: all[i].optionName || null, name: all[i].desc || '' }));
    }
    return est;
  }
  // Every option in the order it was added: the picked one and the rest.
  function _optionLines() {
    const picked = (state.passThru || []).find((p) => p && p.option) || null;
    const others = (state.optionalLines || []).filter((o) => o && o.option).sort((a, b) => a.option - b.option);
    return { picked: picked, others: others, all: (picked ? [picked] : []).concat(others).sort((a, b) => a.option - b.option) };
  }
  // A flat line as it prints. "Option 1: " leads the picked option only while
  // there is another one to pick, so a lone line reads like any other.
  function _flatName(p) {
    const name = p.desc || 'Service';
    if (!p.option) return name;
    const o = _optionLines();
    return o.others.length ? _optionLabel(p, o.all) + ': ' + name : name;
  }
  // "Option 2", or the rep's own name for it ("Wood windows").
  const OPTION_NAME_MAX = 60;
  function _optionLabel(p, all) { return p.optionName || 'Option ' + (all.indexOf(p) + 1); }
  /** Name an option; blank goes back to "Option 1". True when changed. */
  function setOptionName(code, name) {
    const p = _optionLines().all.find((o) => o.code === code);
    const next = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, OPTION_NAME_MAX);
    if (!p || next === (p.optionName || '')) return false;
    if (next) p.optionName = next; else delete p.optionName;   // words, like a description: no re-pricing
    render();
    return true;
  }
  /** Put another option in the total; the one that was in steps out. True when changed. */
  function pickOption(code) {
    const next = (state.optionalLines || []).find((o) => o && o.option && o.code === code);
    if (!next) return false;
    const was = _optionLines().picked;
    const line = Object.assign({}, next, { source: 'custom' });
    const rest = state.optionalLines.filter((o) => o !== next);
    if (was) {
      const out = Object.assign({}, was);
      delete out.source;
      state.passThru = state.passThru.map((p) => (p === was ? line : p));
      state.optionalLines = rest.concat([out]);
    } else {
      state.passThru = (state.passThru || []).concat([line]);
      state.optionalLines = rest;
    }
    if (_rowEdit && _rowEdit.kind === 'cost') _rowEdit = null;
    state._reopenedClean = false;
    render();
    return true;
  }
  // Room for a whole scope sentence or two: 120 cut a real description off mid-word (2026-12-26).
  const CUSTOM_DESC_MAX = 600;
  /** Add one custom line: { desc, amount, optional, pick, cost }. True when added. */
  function addCustomLine(opts) {
    opts = opts || {};
    const desc = _flatDesc(opts.desc);
    // $0 is a line that is included ("Haul away: included"). An option or an add-on has a price.
    const free = opts.pick !== true && opts.optional !== true && /^\$?\s*0+(\.0{1,2})?$/.test(String(opts.amount == null ? '' : opts.amount).trim());
    const cents = free ? 0 : _customCents(opts.amount);
    if (!desc || cents == null) return false;
    // A new estimate built from custom lines starts with no O&P. Sales tax stays on, as on
    // every new estimate (Joe, 2026-12-31: "Start with tax on"; J-021 used to turn it off).
    // An estimate that already has catalog lines (or was reopened) keeps
    // whatever it priced with.
    const isNew = !(state.scope || []).length && !_stateFromSavedDoc
      && !(state.passThru || []).some((p) => p && p.source === 'custom') && !(state.optionalLines || []).length;
    if (isNew && state.ohpOn == null) state.ohpOn = false;
    const line = { code: _nextCustomCode(), desc: desc, amount: cents / 100 };
    const costCents = _customCents(opts.cost);
    if (costCents != null) line.cost = costCents / 100;
    const have = opts.pick === true ? _optionLines() : null;
    if (have) line.option = have.all.length ? have.all[have.all.length - 1].option + 1 : 1;
    if (have ? !!have.picked : opts.optional === true) {
      state.optionalLines = (state.optionalLines || []).concat([line]);
    } else {
      state.passThru = (state.passThru || []).concat([Object.assign(line, { source: 'custom' })]);
    }
    state._reopenedClean = false;
    render();
    return true;
  }
  /** Remove one optional add-on by its code. True when removed. */
  function removeOptionalLine(code) {
    const before = (state.optionalLines || []).length;
    state.optionalLines = (state.optionalLines || []).filter((o) => o && o.code !== code);
    if (state.optionalLines.length === before) return false;
    state._reopenedClean = false;
    render();
    return true;
  }
  /** Turn this estimate's O&P ('ohpOn') on or off. */
  function setOptIn(key, on) {
    if (key !== 'ohpOn') return false;
    state[key] = on === true;
    state._reopenedClean = false;
    render();
    return true;
  }
  /**
   * The workmanship warranty the rep sets: { years, text }, for the estimate, or for one
   * option by its line's code. Blank years = the job type's own (an option: the estimate's),
   * 0 = none; blank words = the standard sentence. It prices nothing, so a clean reopen
   * keeps its saved numbers. True when changed.
   */
  let _badYears = '';   // what was typed in a years box that is no length
  function setWorkmanship(o, code) {
    const R = window.NBDCustomerEstimateRows;
    const on = code ? _optionLines().all.find((l) => l.code === code) : state;
    if (!R || !on || !o) return false;
    const was = JSON.stringify([on.workmanshipYears, on.workmanshipText]), bad = _badYears;
    if ('years' in o) {
      const s = String(o.years == null ? '' : o.years).trim(), y = R.pickedYears(s);
      _badYears = s && y == null ? s : '';
      if (!_badYears) on.workmanshipYears = y;
    }
    if ('text' in o) on.workmanshipText = String(o.text == null ? '' : o.text).replace(/\s+/g, ' ').trim().slice(0, R.WORKMANSHIP_WORDS_MAX);
    const changed = JSON.stringify([on.workmanshipYears, on.workmanshipText]) !== was;
    if (!changed && bad === _badYears) return false;
    render();
    if (changed) saveDraftDebounced();
    return changed;
  }
  function setWorkmanshipYears(v) { return setWorkmanship({ years: v }); }
  // An option's own boxes, as they are kept on its line and saved with it; {} when both are blank.
  function _ownWarranty(o) {
    const out = {};
    if (o && o.workmanshipYears != null) out.workmanshipYears = Number(o.workmanshipYears);
    if (o && o.workmanshipText) out.workmanshipText = String(o.workmanshipText);
    return out;
  }
  // What the papers read: the option in the total answers for itself, else the estimate's boxes do.
  // With more than one length on the page, every option says its own.
  function _putWarranty(est) {
    if (!est) return est;
    const R = window.NBDCustomerEstimateRows, all = _optionLines().all, base = _ownWarranty(state);
    const of = (l) => { const own = _ownWarranty(l); return Object.keys(own).length ? own : base; };
    const put = (e, w) => { delete e.workmanshipYears; delete e.workmanshipText; return Object.assign(e, w); };
    const picked = all.length > 1 ? _optionLines().picked : null;
    if (R && Array.isArray(est.quoteOptions) && est.quoteOptions.length === all.length) {
      const text = all.map((l) => { const w = R.estimateWarranty(put(Object.assign({}, est), of(l))); return w && typeof w.text === 'string' ? w.text || 'No workmanship warranty.' : null; });
      const own = R.canSetWarranty(est) && all.some((l) => Object.keys(_ownWarranty(l)).length);
      est.quoteOptions = est.quoteOptions.map((o, i) => Object.assign({}, o, { warranty: own ? text[i] : null }));
    }
    return put(est, picked ? of(picked) : base);
  }
  // The warranty boxes show for work that has no roof or siding package, say what the blank
  // box means, and say when words anywhere promise another length than the one that prints.
  function _paintWarranty() {
    const box = document.getElementById('v2warranty'), R = window.NBDCustomerEstimateRows;
    if (!box) return;
    const est = effectiveEstimate();
    const own = est && R ? R.estimateWarranty(Object.assign({}, est, { workmanshipYears: null, workmanshipText: '' })) : null;
    box.hidden = !own || !R.canSetWarranty(est);
    if (box.hidden) return;
    const at = (id) => document.getElementById(id), yrs = at('v2workmanshipYears'), words = at('v2workmanshipText'), def = at('v2warrantyDefault'), hint = at('v2warrantyHint');
    if (def) def.textContent = 'Blank = ' + (own.text ? 'as the job says: ' + own.text : 'none stated.') + ' 0 = no workmanship warranty.';
    if (yrs) yrs.value = state.workmanshipYears != null ? String(state.workmanshipYears) : '';
    if (words) words.value = state.workmanshipText || '';
    if (hint) hint.textContent = _warrantyNotes(R, est);
  }
  function _warrantyNotes(R, est) {
    const yearsOf = (y) => y + (y === 1 ? ' year' : ' years'), all = _optionLines().all, base = _ownWarranty(state), out = [];
    if (_badYears) out.push('"' + _badYears.slice(0, 20) + '" is not a length. Type a whole number from 0 to ' + R.WORKMANSHIP_YEARS_MAX + '.');
    const seen = {};
    const check = (who, set, desc) => {
      const w = R.estimateWarranty(Object.assign({}, est, { workmanshipYears: null, workmanshipText: '' }, set)), text = (w && w.text) || '';
      const prints = text ? 'prints "' + text.replace(/\.$/, '') + '"' : 'prints no workmanship warranty';
      const say = (s) => { if (!seen[s]) { seen[s] = true; out.push(s); } };
      const words = String(set.workmanshipText || ''), off = set.workmanshipYears != null && words ? R.warrantyConflict(set.workmanshipYears, words) : null;
      if (words && set.workmanshipYears === 0) say(who + 'years is 0, so your warranty words do not print.');
      else if (off != null) say(who + 'your warranty words say ' + yearsOf(off) + ', but the years box says ' + set.workmanshipYears + '. Until they match, every paper ' + prints + '.');
      if (/life[\s-]*time/i.test(words)) say(who + 'your words say "lifetime". The company rule is a written number of years.');
      const said = [];
      String(desc || '').replace(/\b(\d{1,2})[\s-]*(?:year|yr)s?\b[^.;]{0,40}\b(?:workmanship|labor)\b|\b(?:workmanship|labor)\b[^.;]{0,40}?\b(\d{1,2})[\s-]*(?:year|yr)s?\b/gi, (m, a, b) => { said.push(Number(a || b)); return m; });
      const other = said.filter((y) => !w || y !== w.years)[0];
      if (other != null) say('A description you typed says ' + yearsOf(other) + ' of workmanship, but ' + (who ? 'that option' : 'the Warranty section') + ' ' + prints + '. Make them match.');
    };
    const own = (l) => { const o = _ownWarranty(l); return Object.keys(o).length ? o : base; };
    const flat = (state.passThru || []).concat(state.optionalLines || []).filter(Boolean);
    if (all.length > 1) all.forEach((l) => check(_optionLabel(l, all) + ': ', own(l), l.desc));
    flat.filter((l) => all.length < 2 || !l.option).forEach((l) => check('', own(all.length > 1 ? _optionLines().picked : null), l.desc));
    out.push('Prints in the Warranty section, the printed contract and the certificate. The maker\'s own warranty on its products is separate.');
    return out.join(' ');
  }
  // A first flat-price line ticks "No overhead & profit" by itself (J-021), and a rep can
  // tick "No sales tax". Say so beside the lines, for as long as it is so (2026-12-31).
  function _flatOffNote() {
    if (state.jobMode === 'insurance' || !(state.passThru || []).concat(state.optionalLines || []).some((p) => p && (p.source === 'custom' || /^SVC CUSTOM-/.test(p.code)))) return '';
    return [state.noSalesTax === true ? 'Sales tax is off on this estimate, so flat prices go out as typed. To add it, untick "No sales tax" below.' : '',
      state.ohpOn === false ? 'Overhead & profit is off too. It is only ever added to catalog items, never to a flat price.' : ''].filter(Boolean).join(' ').replace(/^(Overhead & profit is off) too/, '$1');
  }
  // The custom-lines block under the scope list: the optional add-ons (built
  // as DOM nodes, the rep's words as textContent) and the two opt-in boxes.
  function _paintCustomLines() { renderCustomLines((state.optionalLines || []).length ? getCurrentEstimate() : null); }
  function renderCustomLines(estimate) {
    const list = document.getElementById('v2optionalList');
    if (list && typeof list.replaceChildren === 'function') {
      list.replaceChildren();
      const pick = _optionLines(), RW = window.NBDCustomerEstimateRows, warranted = !!(RW && RW.canSetWarranty(estimate));
      if (pick.picked) {
        const head = document.createElement('div');
        head.className = 'v2-opt-total';
        head.textContent = pick.others.length
          ? _optionLabel(pick.picked, pick.all) + ' is in the total. The quote lists every option with its own total, deposit and balance.'
          : 'Option 1 is in the total. Add the next option the same way.';
        list.appendChild(head);
        // Each option can carry the rep's own name; blank prints "Option 1", "Option 2".
        if (pick.others.length) pick.all.forEach((o, i) => {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.className = 'v2-opt-label';
          inp.maxLength = OPTION_NAME_MAX;
          inp.value = o.optionName || '';
          inp.placeholder = 'Name for option ' + (i + 1) + ' (blank = Option ' + (i + 1) + ')';
          inp.dataset.optionname = o.code;
          inp.setAttribute('aria-label', 'Name for option ' + (i + 1));
          list.appendChild(inp);
          // Its own workmanship warranty; blank follows the boxes under Review.
          if (!warranted) return;
          const two = document.createElement('div');
          two.className = 'v2-opt-war';
          [['years', 'Warranty years', o.workmanshipYears != null ? String(o.workmanshipYears) : ''], ['text', 'Warranty words (blank = same as the estimate)', o.workmanshipText || '']].forEach(([part, hint, value]) => {
            const f = document.createElement('input');
            f.type = part === 'years' ? 'number' : 'text';
            if (part === 'years') { f.min = '0'; f.max = '50'; f.step = '1'; } else f.maxLength = 400;
            f.value = value;
            f.placeholder = hint;
            f.dataset.optionwarranty = o.code;
            f.dataset.part = part;
            f.setAttribute('aria-label', hint.replace(/ \(.*/, '') + ' for option ' + (i + 1));
            two.appendChild(f);
          });
          list.appendChild(two);
        });
      }
      pick.others.concat((state.optionalLines || []).filter((o) => o && !o.option)).forEach((o) => {
        const row = document.createElement('div');
        row.className = 'v2-opt-row';
        const name = document.createElement('span');
        name.className = 'v2-opt-name';
        name.textContent = (o.option ? _optionLabel(o, pick.all) : 'Optional') + ': ' + (o.desc || '');
        const amt = document.createElement('span');
        amt.className = 'v2-opt-amt';
        amt.textContent = _fmtTotal(Number(o.amount) || 0);
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'v2-opt-rm';
        rm.dataset.action = 'remove-optional';
        rm.dataset.code = o.code;
        rm.setAttribute('aria-label', 'Remove optional line');
        rm.textContent = '×';
        const ed = document.createElement('button');
        ed.type = 'button';
        ed.className = 'v2-opt-rm';
        ed.dataset.action = 'edit-desc';
        ed.dataset.code = o.code;
        ed.setAttribute('aria-label', 'Edit the words');
        ed.textContent = '✎';
        row.appendChild(name); row.appendChild(amt); row.appendChild(ed);
        if (o.option) {
          const use = document.createElement('button');
          use.type = 'button';
          use.className = 'v2-opt-use';
          use.dataset.action = 'use-option';
          use.dataset.code = o.code;
          use.textContent = 'Use this one';
          row.appendChild(use);
        }
        row.appendChild(rm);
        list.appendChild(row);
        if (_rowEdit && _rowEdit.kind === 'desc' && _rowEdit.code === o.code) {
          const box = document.createElement('div');
          box.innerHTML = _rowEditorHtml({ code: o.code }, null, _escText);
          list.appendChild(box);
        }
      });
      if (estimate && estimate.totalWithOptions != null) {
        const tot = document.createElement('div');
        tot.className = 'v2-opt-total';
        tot.textContent = 'Total with options: ' + _fmtTotal(estimate.totalWithOptions) + ' (not in the grand total)';
        list.appendChild(tot);
      }
    }
    const off = document.getElementById('v2customOff');
    if (off) { off.textContent = _flatOffNote(); off.hidden = !off.textContent; }
    const costRow = document.getElementById('v2customCostRow');
    if (costRow) costRow.hidden = !_canSeeCosts();
    const noOhp = document.getElementById('v2noOhp');
    if (noOhp) noOhp.checked = state.ohpOn === false;
    const noTax = document.getElementById('v2noSalesTax');
    if (noTax) noTax.checked = state.noSalesTax === true;
  }

  // ═════════════════════════════════════════════════════════
  // Deposit (2026-09-25) — deposit-rule.js is the ONE answer. Every V2
  // surface (the builder's deposit line, the on-screen Retail / Single Quote,
  // the server Retail Quote PDF, the signed contract PDF, the saved doc the invoice
  // and portal read) takes it from here, computed on the estimate's all-in
  // customer total with the live claim fields. Before: an on-screen 50/50
  // fallback, a hard-coded 25% on the server PDF and a $0 insurance deposit.
  // ═════════════════════════════════════════════════════════
  function _depositPlanFor(estimate, claim, jobMode) {
    const R = window.NBDDepositRule;
    if (!R || !estimate) return null;
    const c = claim || {};
    return R.compute({
      total: estimate.total,
      mode: jobMode || estimate.mode || 'cash',
      deductible: c.deductible,
      acv: c.acv,
      // Kentucky hold (2026-09-27): the job's address decides; an insurance
      // quote with no readable state is held, like the contract (fail closed).
      address: (state.customer && state.customer.address) || '',
      // Ohio ORC 4722.04 (2026-10-11): the special-order amount and the
      // construction-loan flag the rep entered on this estimate.
      specialOrder: state.specialOrderAmount,
      constructionLoan: state.constructionLoan === true,
      priorInsuranceTerms: _keepsPriorTerms(R.keepsPriorInsuranceTerms),
      priorCashTerms: _keepsPriorTerms(R.keepsPriorCashTerms),
      stamp: _keepsPriorTerms((d) => !!d.depositPlan) ? state._reopenedDoc.depositPlan : null,
      // The linked lead's claim number / carrier / jobType make it an
      // insurance job for the KY hold even when priced in cash or per-square
      // mode — the same test that puts the KY notices on the contract
      // (2026-10-03). null (no linked lead) = the rule as before.
      lead: _linkedLeadForDeposit()
    });
  }
  // "New documents only" (Joe, 2026-12-27): an estimate reopened as saved keeps
  // the payment terms it went out with. The first edit moves it to the
  // contract's schedule (a signed one can then only be saved as a copy).
  function _keepsPriorTerms(test) {
    const doc = state._reopenedDoc;
    return !!(doc && state._reopenedClean === true && typeof test === 'function' && test(doc));
  }
  function _linkedLeadForDeposit() {
    const id = state.leadId || (state.customer && state.customer.leadId) || null;
    if (!id) return null;
    try {
      const cur = window._leadDoc;
      if (cur && cur.id === id) return cur;
      return (Array.isArray(window._leads) && window._leads.find((l) => l && l.id === id)) || null;
    } catch (_) { return null; }
  }
  function _stampDeposit(estimate) {
    if (!estimate) return estimate;
    _putWarranty(estimate);
    const plan = _depositPlanFor(estimate, state.claim, state.jobMode);
    estimate.depositPlan = plan;
    estimate.deposit = plan ? plan.depositCents / 100 : null;
    // Every option says its own deposit and balance, from the same rule: a homeowner
    // weighing two prices read only the picked one's terms (2026-12-31).
    if (Array.isArray(estimate.quoteOptions)) {
      estimate.quoteOptions = estimate.quoteOptions.map((o) => {
        const own = !o ? null : o.picked ? plan : _depositPlanFor({ total: o.totalCents / 100, mode: estimate.mode }, state.claim, state.jobMode);
        return Object.assign({}, o, { terms: (own && own.totalCents > 0 && own.summary) || null });
      });
    }
    return estimate;
  }
  // The builder's own deposit line, under the grand total: what the homeowner
  // will read, plus the rep-only notes (no deductible entered, override).
  // ── What a discount costs (2026-12-17) ────────────────────────────
  // The internal line under the total: what the member discount on this
  // estimate, and a discount the rep types in to think about, take out of
  // gross profit, with the margin before and after (js/margin-floor.js
  // discountView) and one hint to add a costed upgrade instead. Shown to
  // whoever sees the margin line; it adds no cost dollars (the gross profit
  // cost IS the discount). Never on an insurance scope. It reads only: the
  // what-if never changes the price and is never saved, so no customer
  // document, PDF, portal or share view can carry it.
  function _discountInputCents(v) {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    const c = Math.round(n * 100);
    return Number.isSafeInteger(c) ? c : null;
  }
  function _discountImpactHtml(estimate) {
    const MF = window.NBDMarginFloor;
    if (!MF || typeof MF.discountView !== 'function' || !estimate || state.jobMode === 'insurance') return '';
    const e = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const lines = [];
    const md = estimate.memberDiscount;
    const mdc = (md && typeof md === 'object') ? Number(md.preTaxCents) : NaN;
    if (Number.isSafeInteger(mdc) && mdc > 0) lines.push(MF.discountText(MF.discountView(estimate, mdc, { applied: true }), 'member discount'));
    const w = state.discountWhatIfCents;
    if (Number.isSafeInteger(w) && w > 0) lines.push(MF.discountText(MF.discountView(estimate, w, { applied: false }), 'discount'));
    if (!lines.length) return '';
    return lines.map((t) => '<div class="v2-disc-line">' + e(t) + '</div>').join('')
      + '<div class="v2-disc-hint">' + e(MF.DISCOUNT_HINT) + '</div>';
  }
  function renderDiscountImpact(estimate) {
    const field = document.getElementById('v2discountField');
    const el = document.getElementById('v2discountImpact');
    if (!field || !el) return;
    const insurance = state.jobMode === 'insurance';
    field.hidden = insurance;
    const input = document.getElementById('v2discountWhatIf');
    if (input && state.discountWhatIfCents === null && document.activeElement !== input) input.value = '';
    const hasLines = state.scope.length || (state.passThru && state.passThru.length);
    const est = estimate !== undefined ? estimate : (hasLines ? getCurrentEstimate() : null);
    el.innerHTML = insurance ? '' : _discountImpactHtml(est);
  }

  function renderDepositLine(estimate) {
    const el = document.getElementById('v2deposit');
    if (!el) return;
    const est = estimate || ((state.scope.length || (state.passThru && state.passThru.length)) ? getCurrentEstimate() : null);
    const plan = est && est.depositPlan;
    if (!plan || !(plan.totalCents > 0)) { el.innerHTML = ''; return; }
    const e = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    el.innerHTML =
      '<div class="v2-deposit-head"><span>' + e(plan.label) + '</span><strong>' + e(plan.valueText) + '</strong></div>' +
      '<div class="v2-deposit-sum">' + e(plan.summary) + '</div>' +
      (plan.repNote ? '<div class="v2-deposit-note">' + e(plan.repNote) + '</div>' : '');
  }

  // ═════════════════════════════════════════════════════════
  // Photo embeds — pick the linked lead's photos onto the estimate.
  //
  // The pick-from set is the lead's /photos docs (team-visible since the
  // 2026-07 dual-scope work). Selection lives in state.photos [{id,url}]
  // and persists through drafts + the saved doc, so it rides everywhere:
  // presentation mode, retail/insurance doc formats, the preview sheet,
  // and the homeowner share view.
  // ═════════════════════════════════════════════════════════
  // CRM audit 2026-11-06 (DT-F03): a leadId-only /photos read is provable only
  // for a company reader (docLeadInMyCompany); a rep or solo owner was denied
  // and saw an empty picker. Same rule as customer-bootstrap _photoQueryScopes.
  async function loadLeadPhotos(force) {
    const leadId = state.leadId || (state.customer && state.customer.leadId) || null;
    if (!leadId) { state._leadPhotos = null; renderPhotos(); return; }
    if (state._leadPhotos && state._leadPhotos._leadId === leadId && !force) return;
    if (!window.db || !window.getDocs || !window.query || !window.collection || !window.where) return;
    try {
      const _cl = window._userClaims || {};
      const _uid = (window._user && window._user.uid) || (window.auth && window.auth.currentUser && window.auth.currentUser.uid) || null;
      // Platform admin (role 'admin') passes a leadId-only read via isAdmin().
      const _reader = _cl.role === 'admin' || (['company_admin', 'manager', 'viewer'].indexOf(_cl.role || '') !== -1 && !!_cl.companyId);
      const _scope = _reader || !_uid ? [window.where('leadId', '==', leadId)] : [window.where('leadId', '==', leadId), window.where('userId', '==', _uid)];
      const snap = await window.getDocs(window.query.apply(null, [window.collection(window.db, 'photos')].concat(_scope)));
      const list = [];
      snap.forEach(d => {
        const p = d.data() || {};
        // userId / category / phase / damageType / tags rank the deal packet's
        // inspection photos (deal-packet.js candidates); url is the rep's own
        // thumbnail here and never goes to the homeowner.
        // The stripped copy when there is one: the original file can carry the
        // house's GPS position, and this link prints on paper that leaves the office.
        const link = (p.urls && (p.urls.full || p.urls.med)) || p.url;
        if (link && !p.deleted) list.push({ id: d.id, url: link, userId: p.userId || null, category: p.category || '', phase: p.phase || '', damageType: p.damageType || '', tags: Array.isArray(p.tags) ? p.tags : [], _ms: (p.createdAt && p.createdAt.toMillis) ? p.createdAt.toMillis() : 0 });
      });
      list.sort((a, b) => b._ms - a._ms);
      state._leadPhotos = { _leadId: leadId, list: list.slice(0, 60) };
      renderPhotos();
    } catch (e) {
      console.warn('[estimate-v2] loadLeadPhotos failed:', e);
    }
  }

  // The company's own pages (estimate-pages.js) are fetched only where flag templateBuilder is on, so
  // the scripts every page boots with don't grow for a switched-off feature. null = switched off.
  async function _loadOwnPages() {
    if (window.NBDEstimatePages) return window.NBDEstimatePages;
    if (!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('templateBuilder'))) return null;
    await window.ScriptLoader.load('/pro/js/estimate-pages-core.js?v=1');
    await window.ScriptLoader.load('/pro/js/estimate-pages.js?v=2');
    return window.NBDEstimatePages;
  }

  // One job, two scopes (J-092), both shipped off: the plain-name scope for the insurer and the build scope for the
  // crew. Same rule as the pages above: files are fetched only where the flag is on, and only when the button is pressed.
  const SCOPE_PAGES = {
    'plain-scope': { flag: 'plainInsuranceScope', btn: 'v2plainScopeBtn', name: 'plain scope', api: () => window.NBDPlainScope, files: ['/pro/js/plain-scope.js?v=3'] },
    'build-scope': { flag: 'buildScope', btn: 'v2buildScopeBtn', name: 'build scope', api: () => window.NBDBuildScope, files: ['/pro/js/plain-scope.js?v=3', '/pro/js/build-scope.js?v=7'] },
  };
  function _scopePageOn(p) {
    return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled(p.flag));
  }
  function _paintScopePages() {
    Object.keys(SCOPE_PAGES).forEach((k) => {
      const btn = document.getElementById(SCOPE_PAGES[k].btn);
      if (btn) btn.hidden = !_scopePageOn(SCOPE_PAGES[k]);
    });
  }
  // The roof's measurements as saved on an estimate: the builder's reopen and the build scope read the same ones.
  function _measurementsOf(doc) {
    return {
      rawSqft: Number(doc.raw) || 0,
      reportSqft: Number(doc.reportSqft) || 0,
      pitch: _parsePitchRise(doc.pl),
      waste: Number(doc.wf) || 1.15,
      ridgeLf: Number(doc.ridge) || 0,
      eaveLf: Number(doc.eave) || 0,
      hipLf: Number(doc.hip) || 0,
      pipes: Number(doc.pipes) || 0,
      // Restore the complexity + add-on inputs from the saved doc (now persisted
      // by _buildSavePayload). A still-fresh object (no spread of prior state) so
      // a previous session's values can't bleed in; docs that predate this
      // persistence simply lack the keys and fall back to the SAME neutral
      // defaults as before — but new saves now round-trip faithfully, so a
      // reopen+edit no longer drops the 2-story/access/cut-up adders, flashing,
      // or the LF-driven line quantities, and county no longer reverts.
      rakeLf:          Number(doc.rakeLf) || 0,
      valleyLf:        Number(doc.valleyLf) || 0,
      wallLf:          Number(doc.wallLf) || 0,
      eaveOverhangIn:  Number(doc.eaveOverhangIn) || 0,
      reportWaste:     Number(doc.reportWaste) || 0,
      chimneys:        Number(doc.chimneys) || 0,
      skylights:       Number(doc.skylights) || 0,
      stories:         Number(doc.stories) || 1,
      tearOffLayers:   Number(doc.tearOffLayers) || 1,
      deckReplacePct:  (doc.deckReplacePct != null ? Number(doc.deckReplacePct) : 0.15),
      cutUpRoof:       !!doc.cutUpRoof,
      hasChimneyFlash: !!doc.hasChimneyFlash,
      chimneyLarge:    doc.chimneyLarge === true,
      smallBuilding:   doc.smallBuilding === true,
      minSqRule:       doc.minSqRule === 1 ? 1 : 0,
      deckRule:        doc.deckRule === 1 ? 1 : 0,
      hasSkylightFlash: !!doc.hasSkylightFlash,
      valleyMetalLf:   Number(doc.valleyMetalLf) || 0,
      guttersLf:       Number(doc.guttersLf) || 0,
      accessLevel:     doc.accessLevel || 'standard',
      // Saved before the 2026-12-25 counting rules (no stamp): it keeps the
      // counts it was quoted with (estimate-logic-engine.js QTY_RULES).
      qtyRules:        Number(doc.qtyRules) || 1,
    };
  }

  // What the build scope prints from: the estimate AS SIGNED once it is signed (the crew sheet's own source,
  // signed-paperwork.js), else `live`, the one on screen; and what the job already holds, so the two crew papers agree.
  function _buildScopeSource(doc, lead, live, edited) {
    const R = window.NBDCustomerEstimateRows, cat = window.NBD_XACT_CATALOG;
    const view = doc && R && R.hasSignedPrice && R.hasSignedPrice(doc) ? R.signedView(doc) : null;
    // Read straight from the signed rows: this page needs no price, so an old estimate that can't replay its prices still
    // prints what was signed, never the version on screen.
    const signedEst = view ? { mode: view.mode, tier: view.tier, priceMode: view.priceMode, total: view.grandTotal,
      lines: (view.rows || []).filter((r) => r && r.code).map((r) => ({ code: r.code, name: r.desc || r.code, category: r.category || '', unit: r.unit || '',
        quantity: Number(r.quantity), upgrade: _isUpgradeRow(r), repNote: r.note || '', codeRefs: ((cat && cat.byCode && cat.byCode[r.code]) || {}).codeRefs || {} })) } : null;
    const cs = lead.crewSheet && (lead.crewSheet.jobId || 'j1') === (lead.activeJobId || 'j1') ? lead.crewSheet : null;
    const mine = cs && doc && cs.estimateId === doc.id ? cs : null;
    const g = doc && doc.garageRoof && Number(doc.garageRoof.sq) > 0 ? doc.garageRoof : null;
    return {
      estimate: signedEst || live,
      build: {
        estimateId: doc ? doc.id : null, signedAt: signedEst ? Number(doc.signedPrice.at) : null,
        changed: !!signedEst && (!!edited || R.hasUnsignedChanges(doc)),
        crewSheet: mine, color: (mine && mine.color) || lead.jobColorChoice || lead.shingleColor || '', access: lead.accessNotes || '', notes: (mine && mine.notes) || '',
        roofDetails: (view ? view.roofDetails : state.roofDetails) || null,   // valley, pipe boot and drip edge picks, once the builder has them
        garage: g ? 'Garage roof too: ' + Number(g.sq) + ' SQ with waste, ' + Number(g.pitch) + '/12 pitch.' : '',
      },
    };
  }

  // The same page from the customer page, beside the crew sheet (signed-paperwork.js). Reads the signed estimate it is
  // given and nothing in the builder. Returns '' or what went wrong, in words. opts.fallback: job-pdfs.js opens it when
  // the server can't make the crew sheet PDF, on that button's own switch.
  async function openBuildScope(doc, lead, opts) {
    const page = SCOPE_PAGES['build-scope'], l = lead || {};
    if (!(opts && opts.fallback) && !_scopePageOn(page)) return 'The build scope is switched off.';
    await _awaitBrandHydration();
    try { if (!page.api()) for (const f of page.files) await window.ScriptLoader.load(f); } catch (_) { /* said below */ }
    if (!page.api() || !window.EstimateFinalization || !window.NBDDocViewer) return 'The build scope did not load. Check your connection and try again.';
    const src = _buildScopeSource(doc, l, null, false);
    if (!src.estimate) return 'This estimate is not signed yet. Open it in the builder for its build scope.';
    const address = (doc && doc.addr) || l.address || '';
    const out = page.api().format(src.estimate, { customer: { address }, claim: (doc && doc.claim) || null, build: src.build,
      measurements: src.build.changed ? null : _measurementsOf(doc), estimate: { number: _numberOfDoc(doc) || await _v2EstNumber(Date.now()), date: _nbdTenantTodayYmd() } });
    const base = 'Build-Scope-' + _nbdTenantTodayYmd() + '.pdf';
    window.NBDDocViewer.open({ html: out.html, title: 'Build Scope' + (address ? ' — ' + address : ''), filename: window._tenantFileName ? await window._tenantFileName(base) : base });
    return '';
  }

  function renderPhotos() {
    renderPacket();
    // The company's own pages around the estimate (flag templateBuilder).
    _loadOwnPages().then((own) => {
      if (own) own.mount(document.getElementById('v2ownPages'), { photos: state.photos, leadId: state.leadId || (state.customer && state.customer.leadId) || null });
    }).catch(() => {});                                // the download asks again and says so
    const grid = document.getElementById('v2photosGrid');
    const hint = document.getElementById('v2photosHint');
    if (!grid) return;
    const leadId = state.leadId || (state.customer && state.customer.leadId) || null;
    const escP = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    if (!leadId) {
      grid.innerHTML = '';
      if (hint) hint.textContent = 'Attach a customer to pull in their photos.';
      return;
    }
    const photos = (state._leadPhotos && state._leadPhotos.list) || [];
    if (!photos.length) {
      grid.innerHTML = '';
      if (hint) hint.textContent = state._leadPhotos
        ? 'No photos on this customer yet. Add some in Step mode (📷 Add photos) or from their customer page.'
        : 'Loading customer photos…';
      return;
    }
    const selected = new Set((state.photos || []).map(p => p.id || p.url));
    if (hint) hint.textContent = (state.photos || []).length
      ? (state.photos.length + ' photo' + (state.photos.length === 1 ? '' : 's') + ' will ride this estimate — presentation and printed quote, and the shared link for each photo you’ve shared with the customer.')
      : 'Tap photos to include them on this estimate — they show in the homeowner presentation and the printed quote, and in the shared link once the photo is shared with the customer.';
    grid.innerHTML = photos.map(p => {
      const on = selected.has(p.id) || selected.has(p.url);
      return '<button type="button" data-action="toggle-photo" data-arg="' + escP(p.id) + '"' +
        ' style="position:relative;padding:0;border-radius:8px;overflow:hidden;cursor:pointer;aspect-ratio:1;' +
        'border:2px solid ' + (on ? 'var(--orange,#BD5728)' : 'var(--br,#2a2f35)') + ';background:var(--s,#111418);">' +
        '<img src="' + escP(p.url) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block;' + (on ? '' : 'opacity:.75;') + '">' +
        (on ? '<span style="position:absolute;top:4px;right:4px;background:var(--orange,#BD5728);color:#fff;border-radius:50%;width:20px;height:20px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;">✓</span>' : '') +
        '</button>';
    }).join('');
  }

  function togglePhoto(photoId) {
    const all = (state._leadPhotos && state._leadPhotos.list) || [];
    const photo = all.find(p => p.id === photoId);
    if (!photo) return;
    const cur = state.photos || [];
    const idx = cur.findIndex(p => (p.id || p.url) === photoId || p.url === photo.url);
    if (idx >= 0) cur.splice(idx, 1);
    else cur.push({ id: photo.id, url: photo.url });
    state.photos = cur;
    // Not a price edit (finding 3, 2026-11-14): leave _reopenedClean alone so a
    // reopened estimate keeps its saved numbers. The save reads state.photos.
    renderPhotos();
    saveDraftDebounced();
  }

  // W142 tier change, extracted from the dispatcher so the Phase-3
  // presentation tier cards drive the exact same path as the Setup tabs.
  // opts.keepParts: a call brief's tier pick (callPrefill) leaves the rep's
  // lines exactly as they are; only a tier the rep picks swaps the parts.
  function setTierChoice(arg, opts) {
    if (_v2Tiers().indexOf(arg) === -1) return;
    const _rs = window.NBDRoofSystems;
    const _brand = _rs ? _v2RoofBrand() : null;   // read before the locks below swap the shingle
    const _from = state.tier;
    state.tier = arg;
    state._reopenedClean = false;   // 3B: tier change → re-resolve
    if (_brand) state.roofBrand = _brand;
    const _keep = !!(opts && opts.keepParts);
    // The maker's own line for the new tier, then its parts. Insurance prices
    // by line, so there a tier change moves nothing but the locks.
    if (_rs && !_keep && state.jobMode !== 'insurance' && _rs.isPlatform() && _rs.shingleOf(state.scope)) {
      const own = _rs.shingleOf(state.scope);
      if (_rs.inLineup(own) || !_rs.offered(own)) state.scope = _rs.applyToScope(state.scope, arg, _brand);
    }
    const _was = _rs && _rs.shingleOf(state.scope);
    _v2EnforceTierShingles(arg);    // Beyond → HailGuard, Economy → no 3-tab
    // A lock that changed the shingle's maker brings that maker's own parts, on an
    // insurance scope too: Beyond and back left TAMKO parts under a GAF shingle.
    if (_rs && !_keep && state.jobMode === 'insurance' && _rs.isPlatform()) {
      const now = _rs.shingleOf(state.scope), maker = _rs.brandOf(state.scope);
      if (now !== _was && maker) {
        const mixed = state.scope.some((x) => { const m = _rs.makerOf(x.code); return m && m !== maker; });
        if (mixed) state.scope = _rs.applyToScope(state.scope, arg, maker, { shingle: false });
        _syncMakerWarranty();
      }
    }
    if (_v2TierPartsApply() && !_keep) state.scope = _v2TierScope(state.scope, arg);  // each tier's own parts
    if (!_keep) state.scope = _v2VentScope(state.scope, arg, _from);
    _v2Tiers().forEach(t => {
      const b = document.getElementById(_v2TierBtnId(t));
      if (b) b.classList.toggle('active', t === arg);
    });
    render();
    saveDraftDebounced();
  }

  // ═════════════════════════════════════════════════════════
  // Phase 3 — homeowner presentation mode
  //
  // Good/Better/Best side-by-side for the kitchen table: the rep hands
  // the phone over instead of reading numbers aloud. Tapping a tier IS
  // a real tier change (setTierChoice — same path as the Setup tabs),
  // and "Sign Now" opens the in-house signing page on this device. Homeowner-
  // clean: no margins, costs, or internal numbers anywhere.
  // ═════════════════════════════════════════════════════════

  // Three tier totals for the compare cards. Per-SQ mode already carries
  // estimate.prices {good,better,best}. Line-item mode computes the other
  // two tiers with a temporary state.tier swap through getCurrentEstimate
  // (pure compute — no render, no _reopenedClean flip). The CURRENT tier
  // shows the truthful replay-aware number from effectiveEstimate ONLY when
  // it agrees with the like-for-like figure; on disagreement, or when all
  // three price the same, this returns a single tier so the caller renders
  // one honest total instead of a comparison it cannot stand behind.
  // Work with one price: a repair, or a job with no packages (gutters, siding).
  // The same rule as layouts/present-logic.js onePrice.
  function _onePrice(est) {
    const e = est || {}, jt = state.jobType || {};
    if (e.priceMode === 'per-sq') return false;
    return (e.workKind || state.workKind) === 'repair' || (e.tierApplies !== undefined ? e.tierApplies : jt.tierApplies) === false;
  }
  function triTierTotals(current) {
    const _none = () => { const o = {}; _v2Tiers().forEach(t => { o[t] = null; }); return o; };
    // The same repair re-priced with a dearer shingle is not a second package.
    if (_onePrice(current)) return Object.assign(_none(), { [state.tier]: current.total });
    // An insurance job is one package: its scope doesn't change with the cards, so Economy's
    // lighter ice and water must not read as a second price (nor every card the same one).
    if (state.jobMode === 'insurance' && current.priceMode !== 'per-sq') return Object.assign(_none(), { [state.tier]: current.total });
    if (current.prices && current.prices.good != null) {
      const o = _none();
      _v2Tiers().forEach(t => { if (current.prices[t] != null) o[t] = current.prices[t]; });
      return o;
    }
    // Compute ALL THREE from the SAME source, including the current tier.
    //
    // This used to take the current tier from effectiveEstimate() and its two
    // siblings from getCurrentEstimate(). Those are different code paths, so
    // the three cards could disagree for reasons that have nothing to do with
    // tier. Joe hit exactly that: a homeowner was shown GOOD $2,500 /
    // BETTER $725 / BEST $2,500 — "Better" cheaper than "Good", "Good" equal
    // to "Best". Three prices from two engines is not a comparison.
    const orig = state.tier;
    const origScope = state.scope;
    const out = _none();
    _v2Tiers().forEach(t => {
      try {
        state.scope = _v2ScopeForTier(origScope, t);
        state.tier = t;
        const e = getCurrentEstimate();
        out[t] = e ? e.total : null;
      } catch (err) {
        out[t] = null;
      } finally {
        state.tier = orig;
        state.scope = origScope;
      }
    });
    state.tier = orig;

    // The selected tier's truthful, replay-aware number still wins on its own
    // card — but only when it AGREES with the like-for-like figure. If the two
    // sources disagree, the comparison cannot be trusted, so show no
    // comparison: returning just the current tier drops openPresentation into
    // its existing single-total card ("fewer than 2 priced tiers → no fake
    // compare"), which is the honest output.
    const same = out[orig];
    const truth = current.total;
    const bothNumbers = typeof same === 'number' && typeof truth === 'number';
    if (bothNumbers && Math.round(same) !== Math.round(truth)) {
      return Object.assign(_none(), { [orig]: truth });
    }
    if (bothNumbers) out[orig] = truth;

    // Tiers that all price identically are not tiers. A line-item repair
    // scope prices off the scope, so all three come out equal — and three
    // cards reading the same figure under "fits the budget" /
    // "most popular" / "top-of-the-line" promises the homeowner a choice
    // that does not exist. Collapse to the single total card.
    const vals = _v2Tiers()
      .map(t => out[t]).filter(v => typeof v === 'number').map(v => Math.round(v));
    if (vals.length >= 2 && vals.every(v => v === vals[0])) {
      return Object.assign(_none(), { [orig]: out[orig] });
    }
    return out;
  }

  function openPresentation() {
    const modal = document.getElementById('estV2Modal');
    if (!modal) return;
    const estimate = effectiveEstimate();
    if (!estimate) {
      if (window.showToast) window.showToast('Add line items to the scope first', 'info');
      return;
    }
    const ratesOff = _ratesStop(estimate, true);
    if (ratesOff) { _toast(ratesOff, 'error'); return; }
    const escP = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = (n) => (n == null || !isFinite(Number(n)))
      ? null : '$' + Math.round(Number(n)).toLocaleString('en-US');

    const tiers = triTierTotals(estimate);
    const BLURB = {
      economy: (window.NBDTenantRules && window.NBDTenantRules.isPlatformTenant() === false) ? 'A new roof for less.' : 'A new roof for less — ' + ((typeof window !== 'undefined' && window.NBD_ESTIMATE_CONFIG && window.NBD_ESTIMATE_CONFIG.TIER_LABOR_YEARS && window.NBD_ESTIMATE_CONFIG.TIER_LABOR_YEARS.economy) || 1) + '-year labor warranty.',
      good: 'Solid protection that fits the budget.',
      better: 'Our most popular package — the sweet spot.',
      best: 'Top-of-the-line materials and warranty.',
      beyond: 'TAMKO HailGuard — the only shingle with a hail warranty.'
    };
    const LABEL = {};
    _v2Tiers().forEach(t => { LABEL[t] = _v2TierLabel(t); });
    const cardOrder = _v2Tiers().filter(t => fmt(tiers[t]) !== null);

    const cards = cardOrder.length >= 2
      ? cardOrder.map(t =>
          '<button type="button" class="vp-card' + (state.tier === t ? ' active' : '') + '" data-action="pres-tier" data-arg="' + t + '">' +
            '<div class="vp-tier">' + LABEL[t] + '</div>' +
            '<div class="vp-price">' + fmt(tiers[t]) + '</div>' +
            '<div class="vp-blurb">' + BLURB[t] + '</div>' +
            '<div class="vp-pick">' + (state.tier === t ? '✓ Selected' : 'Tap to select') + '</div>' +
          '</button>').join('')
      // Fewer than 2 priced tiers → a single clean total card, no fake compare.
      : '<div class="vp-card active" style="cursor:default;">' +
          '<div class="vp-tier">Your Project</div>' +
          '<div class="vp-price">' + (fmt(estimate.total) || '$0') + '</div>' +
          '<div class="vp-blurb">Full scope as reviewed with your estimator.</div>' +
        '</div>';

    let pres = document.getElementById('v2Present');
    if (!pres) {
      pres = document.createElement('div');
      pres.id = 'v2Present';
      pres.className = 'v2-present';
      modal.appendChild(pres);
    }
    // Photo strip — the selected photos, homeowner-facing ("here's YOUR
    // roof"). Horizontal scroll keeps any count tidy on a phone.
    const photoStrip = (state.photos && state.photos.length)
      ? '<div style="display:flex;gap:8px;overflow-x:auto;padding:4px 22px 0;-webkit-overflow-scrolling:touch;">' +
          state.photos.map(p =>
            '<img src="' + escP(p.url) + '" alt="" loading="lazy" ' +
            'style="height:110px;border-radius:10px;flex:none;border:1px solid var(--br,#2a2f35);">'
          ).join('') +
        '</div>'
      : '';

    pres.innerHTML =
      '<div class="vp-hdr">' +
        '<div class="vp-name">' + (escP(state.customer.name) || 'Your Roofing Estimate') + '</div>' +
        (state.customer.address ? '<div class="vp-addr">' + escP(state.customer.address) + '</div>' : '') +
      '</div>' +
      photoStrip +
      '<div class="vp-cards">' + cards + '</div>' +
      '<div class="vp-foot">' +
        '<div class="vp-total">' + (fmt(estimate.total) || '$0') + '</div>' +
        '<button type="button" class="vp-sign" data-action="pres-sign">✍ Sign Now</button>' +
        '<button type="button" class="vp-done" data-action="pres-close">Done</button>' +
      '</div>';
    pres.classList.add('open');
  }

  function closePresentation() {
    const pres = document.getElementById('v2Present');
    if (pres) pres.classList.remove('open');
  }

  // Phase 1b: switch the mobile step (no-op visually on desktop — the
  // CSS only hides panes inside the ≤1000px media query). Scrolls the
  // newly shown pane to its top so each step starts at its beginning.
  function setMobileStep(n) {
    const modal = document.getElementById('estV2Modal');
    if (!modal) return;
    const step = String(n);
    modal.dataset.mstep = step;
    modal.querySelectorAll('.v2-mstep-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.arg === step);
    });
    const pane = modal.querySelector(step === '1' ? '.pane-setup' : step === '2' ? '.pane-items' : '.pane-review');
    if (pane) pane.scrollTop = 0;
    const body = modal.querySelector('.v2-body');
    if (body) body.scrollTop = 0;
  }

  function renderCatalog() {
    const catDiv = document.getElementById('v2items');
    const catTabs = document.getElementById('v2cats');
    if (!catDiv || !catTabs) return;

    const cat = window.NBD_XACT_CATALOG;
    if (!cat) {
      catDiv.innerHTML = '<div class="v2-empty">Catalog still loading...</div>';
      return;
    }

    // Category chips — use data-action + data-arg so the
    // delegated click handler dispatches them, keeping this
    // file CSP-strict (no inline onclick attributes).
    const escAttr = (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    // "✓ Selected (N)" chip — collapses the 278-item catalog down to just
    // what's actually on this estimate. Step ② shows a selection COUNT but
    // never said WHICH items, so checking your picks meant leaving the
    // catalog for the Review step and coming back. Only rendered when
    // something is selected, so a fresh estimate isn't cluttered.
    const selectedCount = (state.scope || []).length + ((state.passThru || []).length) + ((state.upgrades || []).length);
    // If the last selection was removed while viewing it, fall back to All.
    if (state.categoryFilter === 'selected' && selectedCount === 0) state.categoryFilter = 'all';

    // NBD's list starts short: the package's own roof parts and the lines its jobs use.
    const pkg = { tier: state.tier, brand: _v2RoofBrand() };
    const pickable = cat.picks('', true, pkg), inCat = (c) => pickable.filter(i => i.category === c).length;
    const cats = Object.keys(cat.byCategory || {}).filter(inCat).sort();
    catTabs.innerHTML = [
      selectedCount
        ? `<button type="button" class="${state.categoryFilter === 'selected' ? 'active' : ''}" data-action="set-category" data-arg="selected" style="${state.categoryFilter === 'selected' ? '' : 'border-color:var(--green,#2ecc8a);color:var(--green,#2ecc8a);'}">✓ Selected (${selectedCount})</button>`
        : '',
      `<button type="button" class="${state.categoryFilter === 'all' ? 'active' : ''}" data-action="set-category" data-arg="all">All</button>`,
      ...cats.map(c =>
        `<button type="button" class="${state.categoryFilter === c ? 'active' : ''}" data-action="set-category" data-arg="${escAttr(c)}">${escAttr(c)} (${inCat(c)})</button>`
      )
    ].join('');

    // Selected view renders its own card shape (qty + line total + remove),
    // so it short-circuits the catalog filtering below entirely.
    if (state.categoryFilter === 'selected') {
      renderSelectedList(catDiv, cat);
      return;
    }

    // Filter items
    // Lines this company no longer sells, and folded ones, stay readable, never pickable.
    const items = cat.picks(state.searchFilter, true, pkg).filter(i => state.categoryFilter === 'all' || i.category === state.categoryFilter);
    // A sized line shows the price of the size this roof takes.
    const EL = window.EstimateLogic;
    const sizedTo = (code) => (EL && code === 'DSP 10YD' ? EL.dumpsterCode(state.measurements) : EL && code === 'LAB TO1' ? EL.tearOffCode(code, state.measurements.tearOffLayers) : code);

    // Limit to first 50 for performance; user can refine with search
    const limited = items.slice(0, 50);
    const totalCount = items.length;

    // Simple HTML escape for attributes + text nodes. Catalog codes
    // are alphanumeric today but this guards against any future
    // catalog entry containing quotes or HTML special characters
    // that would break out of an attribute and become an XSS sink.
    const esc = (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    catDiv.innerHTML = limited.map(item => {
      const inScope = !!_sameJob(item.code), other = inScope ? null : _samePart(item.code);
      const priced = cat.byCode[sizedTo(item.code)] || item, name = cat.pickName(item);
      const mat = Number(priced.materialCost) || 0;
      const lab = Number(priced.laborCost) || 0;
      const unitCost = mat + lab;
      // data-code is read by the delegated click handler installed
      // on #v2items in ensureModal(). No inline onclick attribute so
      // this stays clean under the Report-Only CSP (script-src-attr 'none').
      return `
        <div class="v2-item" data-action="add-to-scope" data-code="${esc(item.code)}" ${inScope ? 'style="border-color:var(--green,#065f46);background:color-mix(in srgb, var(--green,#065f46) 12%, var(--bg,#0a0c0f));"' : ''}>
          <div style="flex:1;min-width:0;">
            <div class="code">${esc(item.code)} ${_v2TierBadgeHtml(item.tier)}</div>
            <div class="name">${esc((name || '').substring(0, 60))}${(name || '').length > 60 ? '…' : ''}</div>
          </div>
          <div class="cost">
            <div style="color:var(--t,#e8eaf0);font-weight:700;">$${unitCost.toFixed(0)}</div>
            <div style="font-size:9px;">/${esc(item.unit)}</div>
            ${inScope ? '<div style="color:var(--green,#065f46);font-size:9px;margin-top:2px;">✓ IN SCOPE</div>' : other ? '<div style="font-size:9px;margin-top:2px;">Swaps ' + esc(other.code) + '</div>' : ''}
          </div>
        </div>
      `;
    }).join('');

    if (totalCount > limited.length) {
      catDiv.innerHTML += `<div class="v2-empty">Showing ${limited.length} of ${totalCount}. Type to refine search.</div>`;
    }
    if (!state.searchFilter && pickable.length < cat.picks('', true).length) {
      catDiv.innerHTML += '<div class="v2-empty">These are the lines most jobs use. Search finds every other line and brand.</div>';
    }
    if (!items.length) {
      catDiv.innerHTML = '<div class="nbd-empty" style="padding:24px 8px;"><div class="ne-icon">🔍</div><div class="ne-msg">No items match your search</div><div class="ne-sub">Try a different code, name, or tag.</div></div>';
    }
  }

  // "✓ Selected" view for the Items step — the picked items with their
  // RESOLVED quantity and line total (not catalog list price), so it reads
  // as a real mini scope list rather than a filtered catalog. Each row
  // removes with ×; tapping the row itself does nothing here (addToScope
  // no-ops on an item already in scope, which would feel broken).
  function renderSelectedList(catDiv, cat) {
    const esc = (s) => String(s || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // Resolved lines give the real qty/total. Best-effort: if the engine
    // isn't ready we still list the picks with their catalog identity.
    let byCode = {};
    let markupPct = null;
    // Upgrades out of the price: the estimate's own reason, or (no estimate:
    // nothing in the scope) the empty-scope one.
    let upOffReason = _upgradesOffReason(0);
    try {
      const est = getCurrentEstimate();
      const lines = (est && est.lines) || [], lk = _lineKeys(lines);
      lines.forEach((l, i) => { byCode[lk[i]] = l; });
      if (est && est.materialMarkupPct != null) markupPct = est.materialMarkupPct;
      if (est) upOffReason = est.upgradesOffReason || null;
    } catch (e) { byCode = {}; }

    const rows = [], keys = _lineKeys(state.scope);
    (state.scope || []).forEach((s, i) => {
      const item = (cat && typeof cat.find === 'function' && cat.find(s.code)) || null;
      const line = byCode[keys[i]];
      rows.push({
        code: s.code, key: keys[i],
        name: (line && line.name) || (item && item.name) || s.code,
        qty: line ? (Number(line.quantity) || 0) : null,
        unit: (line && line.unit) || (item && item.unit) || '',
        total: line ? lineRetail(line, markupPct) : null,
        overridden: !!(line && line.qtyOverridden),
        tier: (line && line.tier) || (item && item.tier) || null
      });
    });
    (state.passThru || []).forEach(p => {
      rows.push({
        code: p.code, name: _flatName(p), qty: 1, unit: 'ea',
        total: Number(p.amount) || 0, overridden: false, passThru: true,
        custom: p.source === 'custom'   // J-021: the rep's own flat line
      });
    });
    // Upgrade rows at their quoted face value (stage 2, 2026-09-25) — or,
    // while they are out of the price, no amount and the reason (review of
    // #1763: they used to list at full price beside a total without them).
    const upOff = upOffReason;
    (state.upgrades || []).forEach(r => {
      rows.push({
        code: r.code, name: r.desc || 'Upgrade', qty: Number(r.quantity) || 1, unit: r.unit || '',
        total: upOff && !_isPackageAddOn(r) ? null : _upgradeRowCents(r) / 100, overridden: false, upgradeOff: _isPackageAddOn(r) ? null : upOff
      });
    });

    if (!rows.length) {
      catDiv.innerHTML = '<div class="nbd-empty" style="padding:24px 8px;"><div class="ne-icon">🧾</div><div class="ne-msg">Nothing selected yet</div><div class="ne-sub">Pick items from All or a category.</div></div>';
      return;
    }

    const sum = rows.reduce((s, r) => s + (r.total || 0), 0);
    catDiv.innerHTML =
      rows.map(r => {
        const qtyStr = r.qty != null
          ? fmtQty(r.qty, r.unit) + ' ' + esc(r.unit)
          : '—';
        return `
        <div class="v2-item" data-code="${esc(r.code)}" style="border-color:var(--green,#2ecc8a);background:color-mix(in srgb, var(--green,#2ecc8a) 10%, var(--bg,#0a0c0f));">
          <div style="flex:1;min-width:0;">
            <div class="code">${esc(r.code)}${r.passThru ? (r.custom ? ' · CUSTOM' : ' · PASS-THRU') : ''} ${_v2TierBadgeHtml(r.tier)}</div>
            <div class="name">${esc((r.name || '').substring(0, 60))}${(r.name || '').length > 60 ? '…' : ''}</div>
            <div style="font-size:10px;color:var(--m,#98a0ab);margin-top:2px;">${qtyStr}${r.overridden ? ' · <span style="color:var(--blue,#22d3ee);">manual</span>' : ''}</div>
            ${_v2TierMismatch(r.tier) ? '<div class="tier-warn">⚠ ' + esc(r.tier) + '-tier item on a ' + esc(state.tier) + '-tier job</div>' : ''}
            ${r.upgradeOff ? '<div class="tier-warn">⚠ Not in this price: ' + esc(r.upgradeOff) + '</div>' : ''}
          </div>
          <div class="cost" style="display:flex;align-items:center;gap:8px;">
            <div style="text-align:right;">
              <div style="color:var(--t,#e8eaf0);font-weight:700;">${r.total != null ? '$' + Math.round(r.total).toLocaleString() : '—'}</div>
            </div>
            <button type="button" data-action="remove-selected" data-code="${esc(r.key || r.code)}" title="Remove from estimate"
              style="background:none;border:1px solid var(--br,#2a2f35);color:var(--m,#98a0ab);border-radius:6px;width:30px;height:30px;font-size:15px;line-height:1;cursor:pointer;flex:none;">×</button>
          </div>
        </div>`;
      }).join('') +
      `<div style="display:flex;justify-content:space-between;align-items:baseline;padding:12px 4px 4px;border-top:1px solid var(--br,#2a2f35);margin-top:8px;">
         <span style="font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--m,#98a0ab);">${rows.length} item${rows.length === 1 ? '' : 's'}</span>
         <span style="font-family:'Barlow Condensed',sans-serif;font-size:18px;font-weight:800;color:var(--green,#2ecc8a);">$${Math.round(sum).toLocaleString()}</span>
       </div>`;
  }

  // Markup for the inline row editor (estimate#6). Every interpolated value
  // goes through the caller's escaper — the note is rep-typed text.
  function _rowEditorHtml(line, scopeEntry, esc) {
    const kind = _rowEdit.kind;
    const ov = (scopeEntry && scopeEntry.overrides) || {};
    const err = _rowEdit.error ? `<div class="v2-row-edit-err" role="alert">${esc(_rowEdit.error)}</div>` : '';
    const common = `id="v2RowEditInput" data-code="${esc(_rowEdit.code)}" data-kind="${kind}" enterkeyhint="done"`;
    if (kind === 'qty') {
      const unit = line.unit || '';
      const now = fmtQty(line.quantity, unit);
      const manual = ov.qty != null;
      return `
          <div class="v2-row-edit">
            <label class="v2-row-edit-lbl" for="v2RowEditInput">Quantity${unit ? ' (' + esc(unit) + ')' : ''} — now ${esc(now)}${manual ? ' manual' : ' auto'}. Leave blank for auto.</label>
            <div class="v2-row-edit-ctl">
              <input ${common} type="number" inputmode="decimal" min="0" step="any" value="${manual ? esc(String(ov.qty)) : ''}">
              <button type="button" class="primary" data-action="row-edit-apply">Set</button>
              ${manual ? '<button type="button" data-action="row-edit-auto">Auto</button>' : ''}
              <button type="button" data-action="row-edit-cancel">Cancel</button>
            </div>
            ${err}
          </div>`;
    }
    if (kind === 'cost') {
      const cost = (_customLine(line.code) || {}).cost;
      return `
          <div class="v2-row-edit">
            <label class="v2-row-edit-lbl" for="v2RowEditInput">What this line costs you. Internal: it sets the margin and is never on the quote.</label>
            <div class="v2-row-edit-ctl">
              <input ${common} type="text" inputmode="decimal" value="${cost > 0 ? esc(String(cost)) : ''}">
              <button type="button" class="primary" data-action="row-edit-apply">Save</button>
              <button type="button" data-action="row-edit-cancel">Cancel</button>
            </div>
            ${err}
          </div>`;
    }
    if (kind === 'desc') {
      return `
          <div class="v2-row-edit">
            <label class="v2-row-edit-lbl" for="v2RowEditInput">What this line says on the quote.</label>
            <div class="v2-row-edit-ctl">
              <textarea ${common} rows="4" maxlength="${CUSTOM_DESC_MAX}">${esc((_flatLine(_rowEdit.code) || {}).desc || '')}</textarea>
              <button type="button" class="primary" data-action="row-edit-apply">Save</button>
              <button type="button" data-action="row-edit-cancel">Cancel</button>
            </div>
            ${err}
          </div>`;
    }
    const note = ov.note || '';
    return `
          <div class="v2-row-edit">
            <label class="v2-row-edit-lbl" for="v2RowEditInput">Note — prints under this line on the estimate documents.</label>
            <div class="v2-row-edit-ctl">
              <input ${common} type="text" maxlength="500" value="${esc(note)}">
              <button type="button" class="primary" data-action="row-edit-apply">Save</button>
              ${note ? '<button type="button" data-action="row-edit-clear">Remove</button>' : ''}
              <button type="button" data-action="row-edit-cancel">Cancel</button>
            </div>
            ${err}
          </div>`;
  }

  // How much attic the vent count covers, on the rep's own row only.
  function _v2VentNoteHtml(line, escFn) {
    const RS = window.NBDRoofSystems;
    const t = RS && RS.ventCovers(line.code, line.quantity);
    return t ? '<div class="line-note" style="font-size:11px;color:var(--m,#9ca3af);margin-top:2px;">' + escFn(t) + '</div>' : '';
  }

  function _eaveIceHtml(line, escFn) {
    if (state.jobMode !== 'insurance' || !/iceCourses/.test(line.qtyFormula || '')) return '';
    const EL = window.EstimateLogic, ky = _kyClassification();
    const t = EL && EL.eaveIceNote && EL.eaveIceNote([line], state.measurements, { insurance: true, kentucky: !!(ky && ky.kentucky) });
    return t ? '<div class="tier-warn" role="status">⚠ ' + escFn(t) + '</div>' : '';
  }

  function renderScope() {
    const listDiv = document.getElementById('v2scopeList');
    const totalEl = document.getElementById('v2total');
    const rollupEl = document.getElementById('v2rollup');
    if (!listDiv) return;

    // Only show the empty state when BOTH the catalog scope and
    // the pass-through list are empty. A standalone "$75 measurement
    // report" quote is valid.
    if (!state.scope.length && !(state.passThru && state.passThru.length)) {
      listDiv.innerHTML = '<div class="nbd-empty" style="padding:24px 8px;"><div class="ne-icon">🧾</div><div class="ne-msg">No items selected yet</div><div class="ne-sub">Pick from the catalog or load a preset.</div></div>' +
        _upgradesOffHtml(_upgradesOffReason(0));
      totalEl.textContent = '$0';
      const mT0 = document.getElementById('v2mTotal');
      if (mT0) mT0.textContent = '$0';
      rollupEl.innerHTML = '';
      renderDepositLine(null);
      renderDiscountImpact(null);
      _renderCrew(null);
      return;
    }

    const estimate = getCurrentEstimate();
    if (!estimate) {
      listDiv.innerHTML = '<div class="v2-empty">Engine loading...</div>';
      return;
    }

    // Escape every interpolated value so catalog data (today trusted,
    // tomorrow possibly user-editable) can never smuggle markup into
    // the scope list. Consistent with the data-code pattern introduced
    // in the CRITICAL-1 fix for the catalog renderer above.
    const escLocal = (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    // Hide the zero-qty dumpster sizes an estimate saved before
    // 2026-12-28 carries (_syncDumpster keeps one line on a new one).
    // Only dumpster codes are filtered — every other zero-qty line
    // (e.g. step flashing with wallLf=0) still shows so the user
    // can see what's in scope and pencil a quantity in.
    const lineKeys = _lineKeys(estimate.lines);
    const visibleLines = estimate.lines.filter(line => {
      if (line.quantity > 0) return true;
      // Filter zero-qty auto-gated dumpsters
      if (/^DSP\s+\d+YD$/.test(line.code)) return false;
      return true;
    });

    // An open row editor survives a re-render with what the rep has typed so
    // far (and its focus), so a background render can't eat a half-typed
    // quantity.
    const prevEditEl = _rowEdit ? document.getElementById('v2RowEditInput') : null;
    const prevEdit = (prevEditEl && prevEditEl.dataset.code === _rowEdit.code
        && prevEditEl.dataset.kind === _rowEdit.kind)
      ? { value: prevEditEl.value, focused: document.activeElement === prevEditEl }
      : null;

    // Rates not read: no price on screen, and why. A reopened, unchanged
    // estimate still shows (and saves, and prints) the price it was saved at.
    const rateStop = _ratesStop(estimate);
    const replay = rateStop && state._reopenedClean ? effectiveEstimate() : null;
    const ratesOff = replay && !replay.perSqTiers ? '' : rateStop;
    _ratesWereOff = !!ratesOff;

    listDiv.innerHTML = (ratesOff ? '<div class="v2-upg-off" role="alert" data-rates-off>⚠ ' + escLocal(ratesOff) + '</div>' : '') + _presetExtrasHtml() + _upgradesOffHtml(estimate.upgradesOffReason) + _outsidePackageHtml(estimate) + _memberDiscountHtml(estimate) + visibleLines.map(line => {
      const key = lineKeys[estimate.lines.indexOf(line)];
      const safeQty = fmtQty(line.quantity, line.unit);
      const overridden = !!line.qtyOverridden;
      // Per-line rep note (overrides.note) — annotation only, shown here
      // and printed under the line on the finalized documents.
      const noteEntry = _entryOf(key);
      const lineNote = (noteEntry && noteEntry.overrides && noteEntry.overrides.note) || '';
      // A flat-price line: its cost, for whoever may see costs. No note, no quantity.
      const flat = line.source === 'custom' ? _customLine(line.code) : null;
      const costs = !!flat && _canSeeCosts();
      const editing = !!(_rowEdit && (noteEntry || costs || (flat && _rowEdit.kind === 'desc')) && _rowEdit.code === key);
      // data-action + data-code get picked up by the delegated click
      // handler on #v2scopeList installed in ensureModal(). Clean under
      // Report-Only CSP (script-src-attr 'none') — zero inline onclicks.
      // The pencil (edit-qty) lets the user set a manual quantity that
      // bypasses the measurement-based formula.
      // An upgrade row is a quoted, frozen price the homeowner picked: it can
      // be removed (with undo) but not re-quantified or annotated here.
      const isUpg = line.upgrade === true;
      // The Roof Care Plan member line: shown, never edited or removed here
      // (the note above the list says why it is on and how to change it).
      if (_isMemberDiscountLine(line)) {
        return '<div class="v2-scope-item cp-discount-row" data-code="' + escLocal(line.code) + '">' +
          '<div class="total">' + escLocal(_fmtSignedTotal(line.retailTotal)) + '</div>' +
          '<div class="name">' + escLocal(line.name || '') + '</div>' +
          '<div class="qty">Roof Care Plan member price</div></div>';
      }
      return `
        <div class="v2-scope-item${overridden ? ' overridden' : ''}${isUpg ? ' upgrade' : ''}" data-code="${escLocal(key)}">
          <div class="actions">
            ${flat ? (costs ? '<button class="edit-qty" type="button" data-action="edit-cost" title="Your cost" aria-label="Your cost">$</button>' : '') + '<button class="edit-qty" type="button" data-action="edit-desc" title="Edit the words" aria-label="Edit the words">✎</button>' : isUpg ? '<span class="edit-note v2-act-ph" aria-hidden="true"></span><span class="edit-qty v2-act-ph" aria-hidden="true"></span>' : `<button class="edit-note" type="button" data-action="edit-note" title="${lineNote ? 'Edit note' : 'Add note'}" style="${lineNote ? 'color:var(--orange,#BD5728);' : ''}">📝</button>
            <button class="edit-qty" type="button" data-action="override-qty" title="Edit quantity">✎</button>`}
            <button class="rm" type="button" data-action="remove-from-scope" title="Remove">×</button>
          </div>
          <div class="total">${_fmtTotal(lineRetail(line, estimate.materialMarkupPct))}</div>
          <div class="name">${escLocal(isUpg || line.source === 'custom' ? (line.name || '') : (line.name || '').substring(0, 38))}</div>
          <div class="qty">${safeQty} ${escLocal(line.unit)} · ${escLocal(line.code)}${overridden ? ' · <span style="color:var(--blue,#22d3ee);">manual</span>' : !(line.quantity > 0) && !isUpg ? ' · <span class="v2-needs-qty" style="color:var(--orange,#BD5728);">not priced yet: tap ✎ to type how many</span>' : ''}${isUpg ? ' · <span style="color:var(--orange,#BD5728);">upgrade · quoted price</span>' : ''}</div>
          ${costs ? '<div class="qty">' + (flat.cost > 0 ? 'Your cost: ' + escLocal(_fmtTotal(flat.cost)) + ' (internal)' : flat.amount > 0 ? 'No cost entered. Tap $ to add it.' : 'Included: no price on the quote.') + '</div>' : ''}
          ${lineNote ? `<div class="line-note" style="font-size:11px;color:var(--m,#9ca3af);font-style:italic;margin-top:2px;">📝 ${escLocal(lineNote)}</div>` : ''}
          ${_v2VentNoteHtml(line, escLocal)}${_eaveIceHtml(line, escLocal)}${_v2TierMismatch(line.tier) ? `<div class="tier-warn">⚠ ${escLocal(line.tier)}-tier item on a ${escLocal(state.tier)}-tier job</div>` : ''}
          ${editing ? _rowEditorHtml(line, noteEntry, escLocal) : ''}
        </div>
      `;
    }).join('');

    if (prevEdit) {
      const el = document.getElementById('v2RowEditInput');
      if (el) {
        el.value = prevEdit.value;
        if (prevEdit.focused) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }
      }
    }

    const totalText = ratesOff ? '—' : _fmtTotal((rateStop ? replay : estimate).total);
    totalEl.textContent = totalText;
    // Phase 1b: mirror into the mobile step bar's always-visible total.
    const mT = document.getElementById('v2mTotal');
    if (mT) mT.textContent = totalText;
    if (ratesOff) {
      rollupEl.innerHTML = '';
      renderDepositLine({});
      renderDiscountImpact(null);
      _renderCrew(null);
      return;
    }
    renderDepositLine(estimate);
    renderDiscountImpact(estimate);

    const taxDisplay = estimate.taxRate > 0
      ? `<br>Tax: <strong>${_fmtTotal(estimate.tax)}</strong> (${(estimate.taxRate * 100).toFixed(2)}%)`
      : state.jobMode !== 'insurance'   // "No sales tax on this estimate" ticked, or no rate for this company or county
        ? '<br>Tax: <strong>' + (state.noSalesTax === true ? 'Off' : '$0.00') + '</strong>' + (state.noSalesTax === true ? '' : ' (0.00%)')
        : '<br>Tax: <strong>Insurance mode (no tax)</strong>';

    // Reps see the tax and the margin percentage, not the cost breakdown (Jo, 2026-11-17).
    const ivBtn = document.querySelector ? document.querySelector('[data-action="finalize"][data-arg="internal-view"]') : null;
    if (ivBtn) ivBtn.hidden = !_canSeeCosts();
    if (!_canSeeCosts()) {
      rollupEl.innerHTML = taxDisplay.replace(/^<br>/, '') + '<br>' + _marginLineHtml(estimate);
      _renderCrew(null);
      return;
    }
    // Only flat-price lines: there is no material / labor split to show, so say what the price is made of.
    const _whole = (v) => '$' + Math.round(Number(v) || 0).toLocaleString();
    const split = estimate.laborCost == null && estimate.materialCost == null
      ? `Flat-price lines: <strong>${_whole(estimate.subtotal)}</strong>`
      : `Material: <strong>${_whole(estimate.materialRetail)}</strong><br>
      Labor: <strong>${_whole(estimate.laborCost)}</strong><br>
      OH+Profit: <strong>${_whole((Number(estimate.overhead) || 0) + (Number(estimate.profit) || 0))}</strong>`;
    rollupEl.innerHTML = `
      ${split}
      ${taxDisplay}
      <br>${_marginLineHtml(estimate)}
      <div id="v2crewLine"></div>
      ${_marginBuildupHtml(estimate)}
    `;
    _renderCrew(estimate);
  }

  // The cost build-up (2026-12-16, js/margin-floor.js quoteView): every cost
  // the job carries by kind, the margin, the price that reaches the company's
  // target and what a discount takes out of gross profit. The owner and a
  // company admin only (this function is reached from their branch of the
  // rollup), only once the company has set a floor, never on an insurance
  // scope. A warning: it reads the estimate and changes no price. Internal:
  // this is the builder screen; no customer document calls it.
  function _marginBuildupHtml(estimate) {
    const MF = window.NBDMarginFloor;
    if (!MF || typeof MF.quoteView !== 'function' || !estimate) return '';
    try { return MF.quotePanelHtml(MF.quoteView(estimate)); } catch (_) { return ''; }
  }

  // Profit after the crew (2026-12-25, js/margin-floor.js crewView): the line
  // under the margin and the boxes under the total. The owner and a company
  // admin only: it draws from their branch of the rollup, and _renderCrew(null)
  // empties it for anyone else.
  let _crewEst = null;
  function _crewView(estimate) {
    const m = state.measurements, ctx = (estimate && estimate.context) || {};
    return window.NBDMarginFloor.crewView(estimate, state.crewPlan, {
      sq: Number(ctx.sq) || (Number(m.rawSqft) || 0) * (Number(m.waste) || 1) / 100, pitch: m.pitch, stories: m.stories,
      layers: m.tearOffLayers, cutUp: m.cutUpRoof, pipes: m.pipes, chimneys: m.chimneys,
    });
  }
  function _renderCrew(estimate) {
    const MF = window.NBDMarginFloor, box = document.getElementById('v2crew');
    _crewEst = (estimate && MF && typeof MF.crewView === 'function' && _canSeeCosts()) ? estimate : null;
    if (!box) return;
    box.hidden = !_crewEst;
    if (!_crewEst) { box.innerHTML = ''; return; }
    if (!box.contains(document.activeElement)) box.innerHTML = MF.crewPanelHtml(_crewView(_crewEst));
    _paintCrew();
  }
  // The figures only, so a box being typed in keeps its focus.
  function _paintCrew() {
    const v = _crewView(_crewEst), line = document.getElementById('v2crewLine');
    if (line) line.innerHTML = window.NBDMarginFloor.crewLineHtml(v);
    if (v.sub) v.sub.rows.forEach((r) => {
      const amt = document.querySelector('[data-crew-amt="' + r.key + '"]'), q = document.getElementById('v2crewQ_' + r.key);
      if (amt) amt.textContent = '$' + (r.cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (q) q.placeholder = r.auto;
    });
  }
  function _crewTyped(key, value) {
    if (!_crewEst) return;
    const p = Object.assign({}, state.crewPlan, { qty: Object.assign({}, state.crewPlan.qty) });
    if (key.indexOf('qty.') === 0) { if (value === '') delete p.qty[key.slice(4)]; else p.qty[key.slice(4)] = value; } else p[key] = value;
    state.crewPlan = p;
    if (key === 'kind') document.getElementById('v2crew').innerHTML = window.NBDMarginFloor.crewPanelHtml(_crewView(_crewEst));
    _paintCrew();
    saveDraftDebounced();
  }

  // The rollup's margin line (2026-11-17). Margin is measured BEFORE sales tax
  // on the price the customer pays (js/margin-floor.js): tax is money passed
  // through, and counting it read a few points high. A job with an uncosted
  // line says so instead of showing a margin. The band shows only when the
  // company has set a floor; with none set there is just the figure.
  function _marginLineHtml(estimate) {
    const MF = window.NBDMarginFloor;
    if (!MF) {
      const i = (estimate && estimate.internal) || {};
      return (typeof i.marginPct === 'number' && Number.isFinite(i.marginPct))
        ? 'Margin: <strong>' + i.marginPct.toFixed(1) + '%</strong>' : 'Margin: <strong>—</strong>';
    }
    const v = MF.view(estimate);
    if (!v.known) return 'Margin: <strong>unknown</strong> (a line has no cost) ' + MF.badgeHtml(v);
    return 'Margin before tax: <strong>' + v.marginPct.toFixed(1) + '%</strong>'
      + (_canSeeCosts() ? ' ($' + Math.round(v.marginCents / 100).toLocaleString() + ')' : '') + ' ' + MF.badgeHtml(v);
  }

  // ── Margin floor gate (2026-11-17, part two) ───────────────────────────
  // Called before a price reaches a customer: send for signature, the deal
  // link (send to homeowner, sign on this phone) and a customer-facing PDF.
  // Saving a draft and the Internal View are never gated.
  //   not under the company's floor (or no floor set, an insurance scope, an
  //   uncosted job)                          -> true, nothing shown
  //   under it, a rep or a manager           -> false, with the margin, the
  //                                             floor and the price that reaches it
  //   under it, the owner or a company admin -> asks; yes keeps a private note
  //                                             on the estimate and returns true
  // A confirm stands while the margin holds: it asks again only when the
  // margin has dropped below what was confirmed.
  // SCREEN-LEVEL ONLY: the server does not know an estimate's margin, so this
  // is not a security boundary (a follow-up moves it server-side).
  // opts.allPackages (the deal link): judge every package the link offers, not
  // only the chosen one, and ask once for all of those under the floor.
  async function _floorGate(estimate, say, opts) {
    const MF = window.NBDMarginFloor;
    if (!MF || !estimate) return true;
    const all = !!(opts && opts.allPackages);
    const judge = (e) => (all ? _offeredPackageViews(e) : [{ tier: null, view: MF.view(e) }]).filter((p) => p.view.state === 'under');
    let under = judge(estimate);
    if (!under.length) return true;
    const worst = (l) => Math.min.apply(null, l.map((p) => p.view.marginPct));
    const prev = state.floorConfirm;
    if (prev && typeof prev.marginPct === 'number' && worst(under) >= prev.marginPct - 0.05) return true;
    const v = MF.view(estimate);                       // the chosen package
    const floor = under[0].view.check.floorPct;
    const role = MF.callerRole();
    const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    const tell = (msg) => {
      if (typeof say === 'function') say(msg, 'error', true);
      if (typeof window.showToast === 'function') window.showToast(msg, 'warning');
    };
    const chosen = String(estimate.tier || state.tier || '');
    const factsOf = (x) => 'This job is at ' + x.marginPct.toFixed(1) + '% margin before tax. Your company floor is ' + floor + '%.'
      + (x.check.neededPreTaxCents ? ' A price of $' + Math.ceil(x.check.neededPreTaxCents / 100).toLocaleString() + ' before tax reaches it.' : '');
    const factsFor = (list) => (list.length === 1 && (list[0].tier === null || list[0].tier === chosen))
      ? factsOf(list[0].view)
      : 'These packages are under your company floor of ' + floor + '%: ' + list.map((p) => _tierWord(p.tier) + ' at ' + p.view.marginPct.toFixed(1) + '%'
        + (p.view.check.neededPreTaxCents ? ' (a price of $' + Math.ceil(p.view.check.neededPreTaxCents / 100).toLocaleString() + ' before tax reaches it)' : '')).join('; ') + '.';

    // 1. Offer the raise on the chosen package when it is under (anyone; it only ever raises this estimate).
    let plan = { ok: false, reason: 'not_under' };
    if (v.state === 'under') {
      plan = _floorRaisePlan();
      if (plan.ok) {
        const how = plan.kind === 'per_sq'
          ? ' This package goes up $' + plan.perSq.toLocaleString() + ' a square, and so does every package above it, so the order stays the same. The ones below do not change.'
          : plan.kind === 'profit'
            ? ' This job has no material to mark up, so the raise goes on the profit percentage, which the customer document prints (' + Math.round(plan.pct * 100) + '%).'
            : ' The line prices rise; the profit percentage on the customer document stays as it is.';
        const use = await ask(factsOf(v) + ' Raise this estimate to $' + Math.round(plan.preTaxCents / 100).toLocaleString() + ' before tax ($' + Math.round(plan.totalCents / 100).toLocaleString() + ' with tax)?' + how);
        if (use) {
          _floorRaiseApply(plan);
          if (typeof window.showToast === 'function') window.showToast('Price raised to reach your floor. This estimate only; your Settings are unchanged.', 'ok');
          under = judge(getCurrentEstimate());
          if (!under.length) return true;
          plan = { ok: false, reason: 'not_under' };
        }
      }
    }
    const noRaise = (plan.ok || !_FLOOR_NO_RAISE[plan.reason]) ? '' : ' ' + _FLOOR_NO_RAISE[plan.reason];

    // 2. Not raised. A rep or a manager stops here; a draft still saves.
    if (!MF.canFinalizeUnder(role)) {
      tell(factsFor(under) + noRaise + ' Raise the price, or save it as a draft for an owner or admin to send.');
      return false;
    }

    // 3. The owner or a company admin may send it as it is, with a private note.
    const yes = await ask(factsFor(under) + noRaise + ' Send it at this price anyway?');
    if (!yes) return false;
    let reason = '';
    if (typeof window.nbdPrompt === 'function') {
      try { reason = String((await window.nbdPrompt('Reason for going under your floor (optional, kept private):', '')) || '').replace(/\s+/g, ' ').trim().slice(0, 200); } catch (_) { reason = ''; }
    }
    const note = MF.confirmNote({ uid: (window._user && window._user.uid) || '', role: role, marginPct: worst(under), floorPct: floor, atMs: Date.now() });
    if (note && reason) note.reason = reason;
    if (note && all && under.some((p) => p.tier)) note.packages = under.map((p) => ({ tier: p.tier, marginPct: Math.round(p.view.marginPct * 10) / 10 }));
    state.floorConfirm = note;
    return true;
  }

  // Every package a deal link offers, judged: [{ tier, view }], the chosen one
  // first. The others are priced by switching the tier and resolving, as
  // _tierBuildsFor does, then switching back.
  function _offeredPackageViews(estimate) {
    const MF = window.NBDMarginFloor;
    const chosen = String(estimate.tier || state.tier || '');
    const out = [{ tier: chosen, view: MF.view(estimate) }];
    if (state.jobMode === 'insurance') return out;
    const prices = _dealPricesFor(estimate) || {};
    const others = Object.keys(prices).filter((t) => t !== chosen);
    if (!others.length) return out;
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const scopeItems = _v2ScopeItems();
    const keepTier = state.tier, keepClean = state._reopenedClean, keepScope = state.scope;
    try {
      state._reopenedClean = false;
      others.forEach((t) => {
        if (cfg && typeof cfg.checkTierShingles === 'function' && !cfg.checkTierShingles(t, scopeItems).ok) return;
        state.scope = _v2ScopeForTier(keepScope, t);
        state.tier = t;
        const e = getCurrentEstimate();
        state.tier = keepTier;
        state.scope = keepScope;
        if (e) out.push({ tier: t, view: MF.view(e) });
      });
    } finally { state.tier = keepTier; state._reopenedClean = keepClean; state.scope = keepScope; }
    return out;
  }
  function _tierWord(t) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const lbl = cfg && cfg.TIER_LABELS && cfg.TIER_LABELS[t];
    return lbl ? String(lbl) : (t ? t.charAt(0).toUpperCase() + t.slice(1) : 'This package');
  }
  // The fees passed through at face on a saved estimate, in dollars (the same
  // rows rehydrateFromSaved restores as state.passThru).
  // `costs` is the doc's lineCosts: a flat line with its cost entered counts at that.
  function _passThroughDollarsOfRows(rows, costs) {
    const known = _lineCostMap(costs);
    const cents = (rows || []).filter((r) => r && r.code && (/^SVC /.test(r.code) || r.source === 'passthru') && !_isUpgradeRow(r) && !_isMemberDiscountLine(r))
      .reduce((s, r) => s + Math.round((known[r.code] || Number(r.total) || Number(r.unitPrice) || 0) * 100), 0);
    return cents / 100;
  }
  function _lineCostMap(list) {
    const out = {};
    (Array.isArray(list) ? list : []).forEach((c) => { if (c && c.code && Number(c.cost) > 0) out[c.code] = Number(c.cost); });
    return out;
  }

  // A stored per-estimate rate: a finite number from 0 up to 10 (1000%), else null.
  function _floorPctOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return (Number.isFinite(n) && n >= 0 && n <= 10) ? n : null;
  }
  // A stored per-square raise: { fromTier: a package id, perSq: whole dollars 1 to 100,000 }, else null.
  function _floorPerSqOrNull(v) {
    if (!v || typeof v !== 'object') return null;
    const n = Number(v.perSq);
    if (_v2Tiers().indexOf(v.fromTier) === -1 || !Number.isSafeInteger(n) || n < 1 || n > 100000) return null;
    return { fromTier: v.fromTier, perSq: n };
  }
  // The per-square raise as the engine reads it: { tier: dollars } for the
  // chosen package and every package above it. None on an insurance scope.
  function _floorRateAdd() {
    const f = _floorPerSqOrNull(state.floorPerSq);
    if (!f || state.jobMode === 'insurance') return null;
    const tiers = _v2Tiers(), out = {};
    tiers.slice(tiers.indexOf(f.fromTier)).forEach((t) => { out[t] = f.perSq; });
    return out;
  }
  // The owner and a company admin see the dollar breakdown and the Internal
  // View; a rep or a manager sees the margin percentage and its band.
  function _canSeeCosts() {
    const MF = window.NBDMarginFloor;
    return !MF || typeof MF.canSeeCosts !== 'function' || MF.canSeeCosts();
  }
  const _FLOOR_NO_RAISE = {
    per_sq: 'This is a per-square price, so it is raised with the price per square, not here.',
    no_cost: 'There is no cost on this job to work a price from.',
    no_reach: 'No raise on this estimate reaches the floor.',
    not_under: '',
  };

  // What "Use this price" would do to THIS estimate, without doing it:
  //   { ok, kind: 'markup' | 'profit', pct, preTaxCents, totalCents }
  // or { ok: false, reason }. It tries the real engine with a trial rate and
  // keeps the smallest rate (to a tenth of a percent) at which the job is no
  // longer under the floor, so rounding, a minimum charge, upgrades, fees and
  // a discount are all accounted for by the same code that prices the job.
  // State is restored before it returns.
  function _floorRaisePlan() {
    const MF = window.NBDMarginFloor;
    const fail = (reason) => ({ ok: false, reason: reason });
    if (!MF) return fail('not_under');
    if (state.jobMode === 'insurance') return fail('not_under');
    const keepClean = state._reopenedClean, keepM = state.floorMarkupPct, keepP = state.floorProfitPct, keepS = state.floorPerSq;
    const restore = () => { state._reopenedClean = keepClean; state.floorMarkupPct = keepM; state.floorProfitPct = keepP; state.floorPerSq = keepS; };
    try {
      state._reopenedClean = false;
      const before = getCurrentEstimate();
      if (!before) return fail('no_cost');
      const v0 = MF.view(before);
      if (v0.state !== 'under') return fail(v0.known ? 'not_under' : 'no_cost');
      if (_perSqOverlayApplies()) {
        // Per-square: the smallest whole dollars per square on this package
        // (and the ones above it) that clears the floor, priced by the engine.
        const tier = state.tier;
        const start = (keepS && keepS.fromTier === tier) ? keepS.perSq : 0;
        const clearsSq = (n) => { state.floorPerSq = { fromTier: tier, perSq: n }; const e = getCurrentEstimate(); return (e && MF.view(e).state !== 'under') ? e : null; };
        let lo = start, hi = start + 2000;
        if (!clearsSq(hi)) return fail('no_reach');
        while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (clearsSq(mid)) hi = mid; else lo = mid; }
        const afterSq = clearsSq(hi);
        if (!afterSq) return fail('no_reach');
        const js = MF.jobFromEstimate(afterSq);
        return { ok: true, kind: 'per_sq', tier: tier, perSq: hi, preTaxCents: js.preTaxCents, totalCents: Math.round(Number(afterSq.total) * 100) };
      }
      const kind = (Number(before.materialCost) > 0) ? 'markup' : 'profit';
      const key = kind === 'markup' ? 'floorMarkupPct' : 'floorProfitPct';
      const base = Number(kind === 'markup' ? before.materialMarkupPct : before.profitPct);
      const lo0 = Number.isFinite(base) && base >= 0 ? base : 0;
      const clears = (pct) => { state[key] = pct; const e = getCurrentEstimate(); return (e && MF.view(e).state !== 'under') ? e : null; };
      // Whole tenths of a percent, so the stored rate is short and exact enough.
      let lo = Math.round(lo0 * 1000), hi = lo + 5000;          // up to +500 points
      if (!clears(hi / 1000)) return fail('no_reach');
      while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (clears(mid / 1000)) hi = mid; else lo = mid; }
      const after = clears(hi / 1000);
      if (!after) return fail('no_reach');
      const j = MF.jobFromEstimate(after);
      return { ok: true, kind: kind, pct: hi / 1000, preTaxCents: j.preTaxCents, totalCents: Math.round(Number(after.total) * 100) };
    } catch (e) {
      return fail('no_reach');
    } finally { restore(); }
  }

  // Apply a plan from _floorRaisePlan to this estimate (never to Settings).
  function _floorRaiseApply(plan) {
    if (!plan || plan.ok !== true) return false;
    if (plan.kind === 'per_sq') state.floorPerSq = { fromTier: plan.tier, perSq: plan.perSq };
    else if (plan.kind === 'markup') state.floorMarkupPct = plan.pct;
    else state.floorProfitPct = plan.pct;
    state._reopenedClean = false;   // re-resolve live, stop replaying the saved numbers
    state.floorConfirm = null;      // the job is no longer under the floor
    try { if (typeof render === 'function') render(); } catch (_) { /* nothing to draw in a test or a closed builder */ }
    return true;
  }

  function render() {
    // Tier shingle lock on EVERY scope path (V3 E2E 2026-10-02).
    if (_v2EnforceTierShingles(state.tier)) state._reopenedClean = false;
    _syncCashRoof();
    renderCatalog();
    renderScope();
    _paintCustomLines();
    _paintWarranty();
    renderPhotos();
    _paintModeHint();
    _applyKySigningGate();
    _applySaveCopyGate();
    _paintCustLink();
    // F7: debounced autosave on every render, to localStorage. The Firestore
    // backup fires on a slower cadence.
    saveDraftDebounced();
    _v2PaintRoofBrand();
    _paintRoofDetails();
    _paintCoverNote();
    _paintAreaNote();
    _paintScopePages();
    _paintLineView();
    // V3 step layer (estimate-v3-wizard.js) repaints its bar + cards.
    if (window.EstimateV3 && typeof window.EstimateV3.onRender === 'function') {
      try { window.EstimateV3.onRender(); } catch (e) { console.warn('[v3] onRender failed:', e); }
    }
    _refreshAddonPriceLabels();   // the gutter price follows the stories (2026-12-26)
  }

  // ═════════════════════════════════════════════════════════
  // AUTOSAVE DRAFTS (F7)
  //
  // Writes state to localStorage on every render, and syncs to
  // Firestore estimate_drafts/{uid} at most once every 10s so
  // reloads + device switches can pick up where the rep left off.
  // The draft says whether it holds UNSAVED WORK (`dirty`, 2026-12-10):
  // only that is ever offered back, and only by asking (see open()).
  // Draft is cleared on a successful save(), and when the rep starts
  // new (the work is then kept under "Unsaved drafts").
  // ═════════════════════════════════════════════════════════
  const DRAFT_KEY_LOCAL = 'nbd_v2_draft_v1';
  let _draftLocalTimer = null;
  let _draftRemoteTimer = null;
  let _lastDraftRemotePush = 0;

  function collectDraft() {
    return {
      mode: state.mode,
      tier: state.tier,
      jobMode: state.jobMode,
      county: state.county,
      measurements: state.measurements,
      scope: state.scope,
      customer: state.customer,
      claim: state.claim,
      passThru: state.passThru,
      photos: state.photos,
      minJobCharge: state.minJobCharge,
      // An edited Job Template estimate restored from this draft must still
      // print its job type's warranty, not roofing's (2026-09-25).
      jobType: state.jobType,
      specialOrderAmount: state.specialOrderAmount,
      constructionLoan: state.constructionLoan,
      validThrough: state.validThrough,
      roofDetails: state.roofDetails,
      coverNote: state.coverNote || null,
      lineView: state.lineView,
      _valleyMetalOff: state._valleyMetalOff || null,
      ohpInPrices: state.ohpInPrices === true,
      noSalesTax: state.noSalesTax === true,
      permitNeeded: state.permitNeeded,
      workKind: state.workKind,
      modeForced: state.modeForced === true,
      cashByLine: state.cashByLine === true,
      crewPlan: state.crewPlan,
      // …and still carry the homeowner's upgrades (stage 2, 2026-09-25).
      upgrades: state.upgrades,
      upgradeLog: state.upgradeLog,
      // J-021: custom add-ons and the O&P opt-out.
      optionalLines: state.optionalLines,
      ohpOn: state.ohpOn,
      estimateNumber: state.estimateNumber || '',
      workmanshipYears: state.workmanshipYears != null ? state.workmanshipYears : null,
      workmanshipText: state.workmanshipText || '',
      // Whose estimate this draft is, so a fresh open never restores another
      // customer's or another saved estimate's work (J-021, 2026-12-14).
      leadId: state.leadId || (state.customer && state.customer.leadId) || null,
      estimateId: _stateFromSavedDoc || null,
      savedAt: Date.now()
    };
  }

  // Audit #21: both catch blocks were fully silent — if localStorage quota
  // blew up OR the Firestore push kept failing (offline/permissions), the
  // user had no idea their draft wasn't saving. We now log both errors and
  // surface a one-shot toast the first time a Firestore push fails in a
  // session so reps don't think "I saved it" when they didn't.
  let _draftRemoteErrorNotified = false;

  function saveDraftDebounced() {
    // 3B: a freshly-reopened (unedited) estimate must not overwrite the rep's
    // in-progress new-estimate draft. Once they actually edit (_reopenedClean
    // flips false) autosave resumes normally.
    if (state._reopenedClean) return;
    // Call to Close P1: the call's choices are never saved by themselves.
    if (state._callPrefillClean) return;
    if (_slotAsked) return;
    clearTimeout(_draftLocalTimer);
    _draftLocalTimer = setTimeout(() => {
      _draftLocalTimer = null;   // "pending" is observable (_flushDraftNow)
      if (_slotAsked) return;    // scheduled before the question went up
      if (state._callPrefillClean) return;   // the call's choices are never saved by themselves
      try {
        // _draftPayload: the draft plus who wrote it and whether it holds
        // unsaved work. An estimate exactly as opened or last saved is
        // written too, marked dirty:false, and is never offered back (V-07:
        // a reload after a save used to bring the saved estimate back as a
        // second, unpinned copy).
        localStorage.setItem(DRAFT_KEY_LOCAL, JSON.stringify(_draftPayload()));
      } catch (e) {
        // QuotaExceededError means old drafts need clearing; tell the user.
        console.warn('[estimate-v2] localStorage draft save failed:', e);
        window.showToast?.('Could not auto-save draft locally — browser storage is full. Clear old drafts or save manually.', 'warning', 6000);
      }
      // Firestore push at most every 10s. Not while the cross-device copy is
      // still being read (_offerRemoteDraft): this write would replace it.
      const now = Date.now();
      if (!_remoteLooking && now - _lastDraftRemotePush > 10_000) {
        _lastDraftRemotePush = now;
        pushDraftToFirestore().catch(err => {
          console.warn('[estimate-v2] draft push to Firestore failed:', err);
          if (!_draftRemoteErrorNotified) {
            _draftRemoteErrorNotified = true;
            window.showToast?.('Cloud auto-save hit an error. Your draft is saved locally — click Save to retry syncing.', 'warning', 7000);
          }
        });
      }
    }, 400);
  }

  // Write a still-pending debounced local draft NOW, from the state it was
  // scheduled for: a call brief's choices are about to be applied on top of
  // the rep's own edit, and the pending save must hold the rep's state.
  function _flushDraftNow() {
    if (!_draftLocalTimer) return;
    clearTimeout(_draftLocalTimer);
    _draftLocalTimer = null;
    if (state._reopenedClean || state._callPrefillClean) return;
    try { localStorage.setItem(DRAFT_KEY_LOCAL, JSON.stringify(_draftPayload())); } catch (e) { /* best effort */ }
  }

  async function pushDraftToFirestore() {
    if (!window.db || !window.doc || !window.setDoc || !window._user) return;
    await window.setDoc(
      window.doc(window.db, 'estimate_drafts', window._user.uid),
      {
        userId: window._user.uid,
        updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
        draft: _draftPayload()
      },
      { merge: true }
    );
    // Caller's .catch() will report failures now — no silent catch here.
    _draftRemoteErrorNotified = false;
  }

  // The cross-device copy, or null: only the fetch half is left. Nothing is
  // restored without a question, at any age (owner decision D4, 2026-12-10).
  // The "restore silently under ten minutes" rule and the native "Resume your
  // draft?" confirm that lived here opened a NEW estimate on top of old work.
  async function restoreDraft() {
    try {
      if (window.db && window.doc && window.getDoc && window._user) {
        const snap = await window.getDoc(window.doc(window.db, 'estimate_drafts', window._user.uid));
        if (snap.exists()) return snap.data().draft || null;
      }
    } catch (e) {}
    return null;
  }

  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY_LOCAL); } catch (e) {}
    _clearRemoteDraft();
  }
  function _clearRemoteDraft() {
    if (window.db && window.doc && window.deleteDoc && window._user) {
      try {
        window.deleteDoc(window.doc(window.db, 'estimate_drafts', window._user.uid));
      } catch (e) {}
    }
  }

  // ═════════════════════════════════════════════════════════
  // A NEW ESTIMATE IS NEW (2026-12-10; owner decisions D3 + D4)
  //
  // `state` outlives close(), and "New Estimate" used to reset it only in two
  // narrow cases. So a new estimate opened on top of the last one: its
  // customer, its lines and its saved id, and Save or Send rewrote the
  // previous customer's estimate. Now every open is one of two paths:
  //
  //   REOPEN  open({ estimateId }): the Estimates list, the customer page.
  //   NEW     everything else. ALWAYS a blank, separate estimate (D3), also
  //           for the same customer.
  //
  // Unsaved work is never dropped and never brought back without a question
  // (D4): "Continue it, or start new?". Start new keeps it as a draft on this
  // device, reachable from New Estimate > Unsaved drafts. "Unsaved" means the
  // estimate differs from how it was opened or last saved (_isDirty).
  // ═════════════════════════════════════════════════════════
  // Kept through the sign-in purge (nbd-auth.js KEEP), so a rep's drafts are there when that same person signs
  // in again; every read, delete and write below goes by the signed-in person's uid, so nobody else lists or opens them.
  const KEPT_KEY = 'nbd_v2_kept_drafts_v1';
  const KEPT_MAX = 20;
  const DRAW_TICKET_KEY = 'nbd_est_draw_return';
  const DRAW_TICKET_TTL_MS = 2 * 60 * 60 * 1000;
  const MSG_KEPT = 'Kept as a draft. Find it under New Estimate, Unsaved drafts.';
  const MSG_KEPT_ON_REOPEN = 'Your unsaved estimate was kept as a draft. Find it under New Estimate, Unsaved drafts.';
  const MSG_KEEP_FAILED = 'This estimate could not be kept as a draft on this device, so it is still open. Save it first.';
  const MSG_KEEP_FAILED_REOPEN = 'Your unsaved estimate could not be kept as a draft, so the other estimate was not opened. Save this one first.';
  const MSG_DRAFTS_FULL = 'You have ' + KEPT_MAX + ' drafts on this device. Delete one under New Estimate, Unsaved drafts, then try again.';
  // What a draft may put back into `state` (the keys collectDraft() writes).
  const DRAFT_KEYS = ['mode', 'tier', 'jobMode', 'county', 'measurements', 'scope', 'customer', 'claim', 'passThru', 'optionalLines', 'ohpOn',
    'photos', 'crewPlan', 'minJobCharge', 'jobType', 'specialOrderAmount', 'constructionLoan', 'roofDetails', 'coverNote', 'lineView', '_valleyMetalOff', 'ohpInPrices', 'noSalesTax', 'permitNeeded', 'workKind', 'modeForced', 'cashByLine', 'upgrades', 'upgradeLog', 'estimateNumber', 'workmanshipYears', 'workmanshipText'];
  let _baseline = null;       // _print() of the estimate as opened / last saved
  let _slotChecked = false;   // a draft left by an earlier page load is asked about once
  let _asking = false;        // the "Continue it, or start new?" question is on screen
  // The question is about a STORED draft, whose only copy is the slot autosave
  // writes. Nothing is written until it is answered: the blank builder painted
  // under the question used to replace it, so a reload there lost the draft
  // (2026-12-27).
  let _slotAsked = false;
  let _openGen = 0;           // bumped by every open() and close()
  let _drawTrip = null;       // "Draw it on the map" left from the estimate in memory: { uid, at }
  let _remoteLooking = false; // the cross-device copy is being read: no push yet

  function _userId() { return (window._user && window._user.uid) || ''; }
  function _toast(msg, kind) { if (typeof window.showToast === 'function') window.showToast(msg, kind || 'info'); }
  // One save, one toast (2026-12-14). A save or a send that also attaches the
  // customer and writes their email raised three toasts in a row ("Attached to
  // X", "Saved this email on X's customer record", "Estimate saved"), and with the
  // rest the pile covered the Send button for ~4 s. The first two are held until
  // the save lands: when all three happened they are one sentence, otherwise each
  // is told in its own words, in its own order, as it always was. The outermost
  // save or send opens the hold and ends it, so nothing held is ever lost.
  let _held = null;   // { attach: { name, text, ded }, notes: [ { text, kind, part, what } ] }
  function _holdOpen() { if (_held) return false; _held = { attach: null, notes: [] }; return true; }
  function _tellHeld(h) {
    if (!h) return;
    const attach = h.attach, notes = h.notes;
    h.attach = null; h.notes = [];
    if (attach) _toast(attach.text, 'success');
    notes.forEach((n) => _toast(n.text, n.kind));
  }
  function _holdFlush() { _tellHeld(_held); }
  // The hold ends BEFORE its toasts are told, and a toast that throws is not the save's or the send's problem:
  // a hold left open would swallow the toasts of every later send (and a caller that never got to its
  // "button enabled again" line would leave Send disabled for good).
  function _holdClose(mine) {
    if (!mine) return;
    const h = _held;
    _held = null;
    try { _tellHeld(h); } catch (e) { console.warn('[EstimateV2UI] held toasts not shown:', e && e.name); }
  }
  // The estimate saved: one sentence when it was also attached and the customer's
  // email or number was written; else the old toasts.
  function _toastSaved() {
    const h = _held;
    const contact = h ? h.notes.filter((n) => n.part === 'contact') : [];
    if (h && h.attach && contact.length) {
      const a = h.attach;
      const what = contact.map((n) => n.what).filter((w, i, all) => all.indexOf(w) === i).join(' and ');
      h.attach = null; h.notes = h.notes.filter((n) => contact.indexOf(n) === -1);
      _toast('Estimate saved and attached to ' + a.name + '; ' + what + ' added to their record.' + a.ded, 'success');
      _holdFlush();
      return;
    }
    _holdFlush();
    _toast('✓ Estimate saved', 'success');
  }
  function _linkMod() { return window.NBDEstimateCustomerLink || null; }
  // What autosave writes: the draft, who wrote it, and whether it is unsaved work.
  function _draftPayload() { return Object.assign(collectDraft(), { uid: _userId(), dirty: _isDirty() }); }
  function _print() {
    const d = collectDraft();
    delete d.savedAt; delete d.estimateNumber;   // a preview that makes the number is not unsaved work
    try { return JSON.stringify(d); } catch (e) { return ''; }
  }
  function _markClean() { _baseline = _print(); }
  function _isDirty() { return _baseline !== null && !state._callPrefillClean && _print() !== _baseline; }

  // Would closing a preview lose anything? Not when what is on screen is what was last saved.
  function _unsavedNow() { return !window._v2SavedEstimateId || _isDirty(); }

  // Who an unsaved estimate is for: the name, else the address, else ''.
  function _unsavedLabel(d) {
    const L = _linkMod();
    if (L && typeof L.unsavedLabel === 'function') return L.unsavedLabel(d);
    const c = (d && d.customer) || {};
    return String(c.name || '').trim() || String(c.address || '').trim();
  }
  // A stored draft with nothing to offer: no unsaved work in it (dirty:false;
  // drafts from before 2026-12-10 carry no flag and are asked about), or blank.
  function _draftIsEmpty(d) {
    if (!d || typeof d !== 'object' || d.dirty === false) return true;
    const c = d.customer || {};
    return !(_unsavedLabel(d) || String(c.phone || '').trim() || String(c.email || '').trim() || c.leadId
      || (Array.isArray(d.scope) && d.scope.length) || (Array.isArray(d.passThru) && d.passThru.length)
      || Number(d.measurements && d.measurements.rawSqft) > 0);
  }

  // The unsaved work a new open must not lose: what is in memory, else (once
  // per page load) the draft an earlier page load left in the autosave slot.
  // A draft stamped with another user's id is never offered.
  function _unsavedWork() {
    const first = !_slotChecked;
    _slotChecked = true;
    if (_isDirty()) return { kind: 'memory', draft: _draftPayload(), wasSaved: !!window._v2SavedEstimateId };
    if (!first) return null;
    let slot = null;
    try { slot = JSON.parse(localStorage.getItem(DRAFT_KEY_LOCAL) || 'null'); } catch (e) { slot = null; }
    if (_draftIsEmpty(slot) || (slot.uid && slot.uid !== _userId())) return null;
    return { kind: 'stored', draft: slot, wasSaved: false };
  }

  // ── Kept drafts: localStorage, this device, this user ──────────────────
  function _keptAll() {
    try {
      const a = JSON.parse(localStorage.getItem(KEPT_KEY) || '[]');
      return Array.isArray(a) ? a.filter((k) => k && typeof k.id === 'string' && k.draft && typeof k.draft === 'object') : [];
    } catch (e) { return []; }
  }
  function keptDrafts() {
    const u = _userId();
    return _keptAll().filter((k) => u && k.uid === u)
      .map((k) => ({ id: k.id, keptAt: Number(k.keptAt) || 0, label: String(k.label || ''), wasSaved: k.wasSaved === true }));
  }
  // → 'ok' | 'full' | 'failed'. Never the saved-estimate pin: a kept draft
  // saves as a NEW estimate (D3). `replacing` = the kept draft being opened
  // in exchange, which does not count toward the cap.
  function _keepDraft(work, replacing) {
    const all = _keptAll();
    const u = _userId();
    if (!u) return 'failed';   // a draft with no owner would belong to nobody
    if (all.filter((k) => k.uid === u && k.id !== replacing).length >= KEPT_MAX) return 'full';
    const entry = {
      id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      uid: u, keptAt: Date.now(), label: _unsavedLabel(work.draft), wasSaved: work.wasSaved === true, draft: work.draft,
    };
    try { localStorage.setItem(KEPT_KEY, JSON.stringify([entry].concat(all))); }
    catch (e) { console.warn('[estimate-v2] could not keep the draft:', e && e.name); return 'failed'; }
    return 'ok';
  }
  function _dropKept(id) {
    const u = _userId();   // only this person's own entry: another person's draft on this phone is never touched
    try { localStorage.setItem(KEPT_KEY, JSON.stringify(_keptAll().filter((k) => !(u && k.id === id && k.uid === u)))); } catch (e) { /* it stays listed */ }
  }
  function _takeKept(id) {
    const u = _userId();
    const hit = _keptAll().find((k) => u && k.id === id && k.uid === u) || null;
    if (hit) _dropKept(id);
    return hit;
  }
  function _when(ms) {
    try { return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return ''; }
  }
  // New Estimate > Unsaved drafts: Open or Delete, one row each.
  async function showKeptDrafts() {
    const L = _linkMod();
    if (!L || typeof L.ask !== 'function') return;
    for (;;) {
      const list = keptDrafts();
      if (!list.length) return;
      const pick = await L.ask({
        title: 'Unsaved drafts',
        rows: list.map((k) => {
          const title = k.label || 'No customer yet';
          return {
            id: k.id,
            title,
            sub: 'Kept ' + _when(k.keptAt) + (k.wasSaved ? '. Saves as a new estimate.' : ''),
            // A screen reader reads the aria text, so each Open and Delete says which draft it is for.
            acts: [{ id: 'open:' + k.id, label: 'Open', aria: 'Open draft: ' + title }, { id: 'del:' + k.id, label: 'Delete', aria: 'Delete draft: ' + title }],
          };
        }),
        note: 'Drafts stay on this phone, for you only.',
        buttons: [{ id: 'close', label: 'Close' }],
        escId: 'close',
      });
      if (typeof pick !== 'string') return;
      if (pick.indexOf('open:') === 0) { open({ keptDraftId: pick.slice(5) }); return; }
      if (pick.indexOf('del:') !== 0) return;
      const sure = await L.ask({
        title: 'Unsaved drafts',
        body: 'Delete this draft? It cannot be brought back.',
        buttons: [{ id: 'delete', label: 'Delete' }, { id: 'keep', label: 'Keep', primary: true }],
        escId: 'keep',
      });
      if (sure === 'delete') _dropKept(pick.slice(4));
    }
  }

  // Put a draft into a freshly reset `state`. Only the keys a draft holds.
  function _applyDraft(d) {
    DRAFT_KEYS.forEach((k) => {
      if (d[k] == null) return;
      state[k] = (k === 'measurements' || k === 'customer' || k === 'claim') ? Object.assign({}, state[k], d[k]) : d[k];
    });
    _syncModeToggles();
    syncMeasurementInputs();
    syncCustomerInputs();
    if (state.customer && state.customer.leadId) loadLeadPhotos();
  }

  // The caller's customer, when the unsaved work is for nobody at all (no name,
  // address, phone, email or link). A typed person is never swapped for another.
  function _adoptLead(work, opts) {
    const c = (work.draft && work.draft.customer) || {};
    const typed = ['name', 'address', 'phone', 'email', 'leadId'].some((k) => String(c[k] || '').trim());
    return (opts.leadId && !typed && !work.wasSaved) ? opts.leadId : null;
  }
  // The unsaved work names a customer, and it is not the one this open is for
  // (J-135 A8, 2026-12-30). A typed name or address that fits the caller's
  // customer is not somebody else's. Without the caller's record: only a link says so.
  function _isSomeoneElses(work, opts) {
    const c = (work.draft && work.draft.customer) || {};
    if (!opts.leadId || opts.keptDraftId || !_unsavedLabel(work.draft)) return false;
    if (c.leadId) return c.leadId !== opts.leadId;
    const L = _custMod();
    const lead = L && (window._leads || []).find((l) => l && l.id === opts.leadId);
    if (!lead) return false;
    const same = (a, b) => { const n = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); return !!n(a) && n(a) === n(b); };
    return !(same(c.name, L.displayName(lead)) || same(c.address, L.displayAddress(lead)));
  }
  function _leadWords(id) {
    const L = _custMod();
    const lead = (window._leads || []).find((l) => l && l.id === id);
    return (lead && L && (L.displayName(lead) || L.displayAddress(lead))) || 'this customer';
  }
  function _unsavedBody(work, opts) {
    const who = _unsavedLabel(work.draft);
    const adopt = _adoptLead(work, opts);
    if (adopt) return 'You have an unsaved estimate with no customer yet. Continue it for ' + _leadWords(adopt) + ', or start new?';
    if (work.wasSaved) return 'You have unsaved changes to the estimate for ' + (who || 'this customer') + '. Continue it, or start new?';
    return who ? 'You have an unsaved estimate for ' + who + '. Continue it, or start new?'
      : 'You have an unsaved estimate with no customer yet. Continue it, or start new?';
  }
  // → 'continue' | 'new'. No answer (Esc, a tap outside) = continue.
  function _askUnsaved(work, opts) {
    const L = _linkMod();
    let p;
    try {
      p = L.ask({
        title: 'Unsaved estimate',
        body: _unsavedBody(work, opts),
        note: 'Start new keeps this one as a draft on this device.',
        buttons: [{ id: 'continue', label: 'Continue it', primary: true }, { id: 'new', label: 'Start new' }],
        escId: 'continue',
      });
    } catch (e) { return Promise.resolve('continue'); }
    return Promise.resolve(p).then((c) => (c === 'new' ? 'new' : 'continue'), () => 'continue');
  }
  // "Continue it": in-memory work stays exactly as it is (its saved-estimate
  // pin included); a stored draft is loaded onto a blank estimate and is
  // unsaved work from then on. Of what the caller asked for, two things still
  // land on it: a drawing being sent in, and a call brief for the customer
  // this estimate is already for (its choices are marked "from call" and are
  // undone if the builder is closed untouched, as before).
  function _continueWork(work, opts, reopenV3) {
    const adopt = _adoptLead(work, opts);
    if (work.kind !== 'memory') {
      _resetEstimateState();
      _markClean();
      _applyDraft(work.draft);
      if (reopenV3) _v3Open(false);
    }
    if (adopt) prefillFromLead(adopt);
    const lead = work.kind === 'memory' ? ((state.customer && state.customer.leadId) || state.leadId || null) : null;
    const callSrc = (lead && opts.leadId === lead) ? _callPrefillSource(lead, opts) : null;
    if (callSrc) {
      _flushDraftNow();   // a save still pending from the rep's last edit keeps the rep's state
      state._callPrefillClean = true;
    }
    if (opts.importMeasurements) {
      applyImportedMeasurements(opts.importMeasurements);
      _toast('Drawing measurements imported into V2 Builder', 'success');
    }
    syncCustomerInputs();
    render();
    if (callSrc) _callPrefillStart(lead, callSrc);
  }
  // One answer about `work`. startNew() runs only once the work is safely
  // kept: a draft that cannot be kept is never dropped, the work stays open
  // and the rep is told why.
  function _settleWork(work, opts, choice, startNew, reopenV3) {
    if (choice === 'new') {
      const kept = _keepDraft(work, opts.keptDraftId);
      if (kept === 'ok') {
        clearDraft();
        _toast(MSG_KEPT, 'info');
        startNew();
        return;
      }
      _toast(kept === 'full' ? MSG_DRAFTS_FULL : MSG_KEEP_FAILED, 'warning');
    }
    _continueWork(work, opts, reopenV3);
  }
  // Ask about `work`, then settle it. With no dialog to ask with (the module
  // did not load) nothing is asked and nothing is lost: unsaved work in memory
  // for this same customer, or with no customer named, stays open; anything
  // else is kept as a draft and the new estimate starts.
  function _askAboutWork(work, opts, startNew) {
    // Opened for one customer: another customer's unsaved estimate is put away
    // as a draft and said so, never offered to carry on with. (Until 2026-12-30
    // the question came up over a blank builder: no customer, Insurance on.)
    if (_isSomeoneElses(work, opts)) {
      _settleWork(work, opts, 'new', () => startNew(false), work.kind === 'stored');
      return;
    }
    const L = _linkMod();
    if (!L || typeof L.ask !== 'function') {
      const lead = (state.customer && state.customer.leadId) || state.leadId || null;
      const stay = work.kind === 'memory' && !opts.keptDraftId && (!opts.leadId || opts.leadId === lead);
      _settleWork(work, opts, stay ? 'continue' : 'new', () => startNew(false), false);
      return;
    }
    // What is in memory shows under the question (for a stored draft: a blank
    // builder, never the draft itself before the answer).
    _asking = true;
    _slotAsked = work.kind === 'stored';
    syncCustomerInputs();
    render();
    _askUnsaved(work, opts).then((choice) => {
      _asking = false;
      _slotAsked = false;
      // (true: that render used up the step layer's "customer already filled" skip.)
      _settleWork(work, opts, choice, () => startNew(true), true);
    });
  }

  // NEW: a blank estimate, then what the caller asked for.
  function _startNew(opts, first) {
    _resetEstimateState();
    const kept = opts.keptDraftId ? _takeKept(opts.keptDraftId) : null;
    // The customer: the caller's, else the card that is OPEN right now. Never
    // the last card looked at (window._cardDetailLeadId outlives its sheet).
    const L = _linkMod();
    const leadId = kept ? null : (opts.leadId || (L && typeof L.openCardLeadId === 'function' ? L.openCardLeadId() : null) || null);
    // Call to Close P1: a call brief's choices (the sheet's Start estimate,
    // or the customer page's ?lead=<id>&callBrief=<callId> deep link).
    const callSrc = leadId ? _callPrefillSource(leadId, opts) : null;
    if (callSrc) state._callPrefillClean = true;
    if (leadId) prefillFromLead(leadId);
    // The Draw tool's address (never a customer: none until one is picked).
    if (!kept && opts.address && !state.customer.address) state.customer.address = String(opts.address).trim().slice(0, 300);
    if (opts.importMeasurements) {
      applyImportedMeasurements(opts.importMeasurements);
      _toast('Drawing measurements imported into V2 Builder', 'success');
    }
    syncCustomerInputs();
    render();
    _markClean();
    if (kept) {
      _applyDraft(kept.draft);
      render();
      _toast('Draft opened. Save it to keep it.', 'info');
    }
    if (callSrc) _callPrefillStart(leadId, callSrc);
    else if (first && !leadId && !kept) _offerRemoteDraft(opts);
    // A bot's draft from the Agent inbox puts its roof facts in now (estimate-agent-draft.js).
    if (typeof opts.onStarted === 'function') opts.onStarted();
  }

  // The cross-device copy (estimate_drafts/{uid}), looked at on the first new
  // open of a page load that has no customer and no local draft. Asked about
  // like any other unsaved work; if the rep has already started typing, it is
  // kept as a draft instead, so the next autosave cannot overwrite it.
  function _offerRemoteDraft(opts) {
    const gen = _openGen;
    _remoteLooking = true;
    restoreDraft().then((remote) => {
      _remoteLooking = false;
      if (_draftIsEmpty(remote)) return;
      const work = { kind: 'stored', draft: remote, wasSaved: false };
      if (gen === _openGen && !_asking && !_isDirty() && _linkMod()) {
        _askAboutWork(work, { importMeasurements: opts.importMeasurements }, () => {});
      } else if (_keepDraft(work) === 'ok') {
        _clearRemoteDraft();
        _toast(MSG_KEPT_ON_REOPEN, 'info');
      }
    });
  }

  // REOPEN a saved estimate. → false when there is no such estimate (a new
  // open follows, as before). Unsaved work is kept as a draft first.
  function _reopen(opts) {
    const id = opts.estimateId;
    if (!(window._estimates || []).some((e) => e && e.id === id)) { rehydrateFromSaved(id); return false; }
    const work = _unsavedWork();
    if (work) {
      const kept = _keepDraft(work);
      if (kept !== 'ok') {
        _toast(kept === 'full' ? MSG_DRAFTS_FULL : MSG_KEEP_FAILED_REOPEN, 'warning');
        _continueWork(work, {}, false);
        return true;
      }
      clearDraft();
      _toast(MSG_KEPT_ON_REOPEN, 'info');
    }
    clearTimeout(_draftLocalTimer);
    _draftLocalTimer = null;
    _clearSendUi();
    _clearDrawTrip();
    rehydrateFromSaved(id);
    _toast('Estimate loaded — review, regenerate docs, or edit', 'info');
    render();
    _markClean();
    // Back from the Draw tool after a page reload: the drawing is a change.
    if (opts.importMeasurements) {
      applyImportedMeasurements(opts.importMeasurements);
      _toast('Drawing measurements imported into V2 Builder', 'success');
      render();
    }
    return true;
  }

  // ── Draw round trip (V-06, V-08, NC-11) ────────────────────────────────
  // "Draw it on the map" (estimate-v3-wizard.js drawIt) closes the builder and
  // sends a drawing back through open({ importMeasurements }). The flag covers
  // the same page; the ticket covers a page reload on the way (two hours).
  function markDrawTrip() {
    _drawTrip = { uid: _userId(), at: Date.now() };
    const c = state.customer || {};
    try {
      sessionStorage.setItem(DRAW_TICKET_KEY, JSON.stringify({
        uid: _userId(),
        estimateId: window._v2SavedEstimateId || null,
        leadId: state.leadId || c.leadId || null,
        address: String(c.address || '').slice(0, 300),
        at: Date.now(),
      }));
    } catch (e) { /* storage blocked: the flag still covers this page */ }
  }
  function _clearDrawTrip() {
    _drawTrip = null;
    try { sessionStorage.removeItem(DRAW_TICKET_KEY); } catch (e) {}
  }
  // → { here: true } (the estimate is still in memory), { estimateId, leadId,
  // address } from a fresh ticket, or null. One use.
  function _takeDrawTrip() {
    const here = !!_drawTrip && _drawTrip.uid === _userId() && Date.now() - _drawTrip.at < DRAW_TICKET_TTL_MS;
    let t = null;
    try { t = JSON.parse(sessionStorage.getItem(DRAW_TICKET_KEY) || 'null'); } catch (e) { t = null; }
    _clearDrawTrip();
    if (here) return { here: true };
    if (!t || typeof t !== 'object' || t.uid !== _userId() || !(Date.now() - (Number(t.at) || 0) < DRAW_TICKET_TTL_MS)) return null;
    const text = (v) => (typeof v === 'string' ? v : '');
    return { estimateId: text(t.estimateId), leadId: text(t.leadId), address: text(t.address) };
  }

  // What one estimate's send leaves on screen: the link box, the status lines,
  // the co-owner fields. None of it may ride onto another estimate.
  function _clearSendUi() {
    _lastShare = null;
    _lastSignLink = '';
    const byId = (id) => ((typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null);
    const box = byId('v2shareBox');
    if (box) { box.innerHTML = ''; box.hidden = true; }
    ['v2shareStatus', 'v2saveStatus', 'v2signStatus', 'v2measureStatus'].forEach((id) => {
      const el = byId(id);
      if (!el) return;
      el.textContent = '';
      if (el.classList) el.classList.remove('v2-status-err');
    });
    ['v2coName', 'v2coEmail'].forEach((id) => { const el = byId(id); if (el) el.value = ''; });
    state._typed = null;
    state._noCustomerOk = false;
    state._modePicked = false;
    state._cust = null;
    state._custGone = false;
  }

  // ═════════════════════════════════════════════════════════
  // THE ESTIMATE'S CUSTOMER (2026-12-10)
  //
  // Reported live: estimates not linking to customers. A blank estimate could
  // only be saved "unattached"; a customer this page had not loaded was
  // silently not attached; an email typed here never reached the customer, so
  // the server refused the signature request.
  //
  //   D1  No customer at save or send: the card (estimate-customer-link.js)
  //       shows the customer with the same phone, email or address, a search,
  //       and "New customer" from what was typed. Never attached without a tap.
  //   D2  A typed email / phone goes onto the customer: saved when the record
  //       has none, asked about when it has a different one (the old one is
  //       kept as a second email / number). A signature request needs the
  //       email there: the server only sends to an email on the record.
  //
  // The customer is found even when this page's list does not hold it (still
  // loading, archived, a teammate's): the list, then one read.
  //
  //   state._cust          { id, status, customer, p } for the attached customer;
  //                        status: looking | live | archived | deleted |
  //                        missing | unknown (could not be read)
  //   state._custGone      the customer a NEW estimate was opened for is not there
  //   state._typed         { email, phone } typed in this session
  //   state._noCustomerOk  "without a customer" was chosen for this estimate
  // None of them is part of a draft (collectDraft). Without the module (it is
  // in the same bundle) every path below falls back to what it did before.
  // ═════════════════════════════════════════════════════════
  const MSG_DELETED_SEND = 'This estimate\'s customer was deleted, so it cannot be sent. Attach it to a customer from the Estimates list first.';
  const MSG_SIGN_PICK = 'Choose the customer who is signing first.';
  const MSG_SEND_PICK = 'Nothing was sent. Choose a customer, or send without one.';
  const MSG_CUSTOMER_NOT_ADDED = 'The customer was not added, so the estimate is not attached yet.';
  const MSG_ADDING_CUSTOMER = 'Adding the customer…';
  const MSG_SIGN_EMAIL_NOT_SAVED = 'This email could not be saved on the customer record, so nothing was sent. Check your connection and try again.';
  const MSG_SIGN_EMAIL_DECLINED = 'Nothing was sent. The signer\'s email has to be saved on the customer first.';
  const MSG_SAVE_OK_CUSTOMER_FAILED = 'The estimate was saved, but the customer record could not be updated. Try again when you have signal.';
  // The line under the button already says "✓ Saved", so it carries the same warning from the second clause on (the toast keeps the whole sentence).
  const MSG_CUSTOMER_NOT_UPDATED = 'The customer record could not be updated. Try again when you have signal.';
  const MSG_STEP_UNFINISHED = 'The customer step did not finish - check the customer link.';
  const MSG_SAVE_OK_STEP_UNFINISHED = 'Saved. ' + MSG_STEP_UNFINISHED;
  const MSG_SEND_NO_CONNECTION = 'No connection, so nothing was sent. Try again when you have signal.';
  const MSG_SEND_FAILED = 'Could not send for signature — try again.';
  // The rules refuse an update to an estimate that is a teammate's, to a rep (owner and managers can edit any).
  const MSG_TEAMMATE_ESTIMATE = 'This estimate belongs to a teammate. Ask them to send it, or ask a manager.';
  function _isPermissionDenied(e) {
    return /permission-denied/i.test(String((e && e.code) || '')) || /insufficient permissions/i.test(String((e && e.message) || ''));
  }
  // The email in the Customer panel when it is not an email (the server refuses it as "Signer 1 has an invalid email",
  // but only after a customer had been made carrying it). '' when there is none or it is fine.
  function _badTypedEmail() {
    const L = _custMod();
    const e = String((state.customer && state.customer.email) || '').trim();
    return (e && L && typeof L.normEmail === 'function' && !L.normEmail(e)) ? e : '';
  }
  // The email the saved estimate keeps: what was typed (trimmed), or '' when it is text that is not an email. A plain Save has
  // always saved; what it must not do is store text the server refuses at the next send. On a page without the module it cannot judge.
  function _emailForSave(raw) {
    const e = String(raw || '').trim();
    const L = _custMod();
    return (e && L && typeof L.normEmail === 'function' && !L.normEmail(e)) ? '' : e;
  }
  const _msgBadEmail = (e) => 'That email does not look right: ' + e + ' - fix it or clear it.';
  // Is this an email the server will take? The module's normEmail has the server's pattern (functions/esign-logic.js
  // EMAIL_RE); on a page without the module only an "@" is asked for, as before.
  function _emailLooksRight(e) {
    const L = _custMod();
    return (L && typeof L.normEmail === 'function') ? !!L.normEmail(e) : String(e || '').indexOf('@') !== -1;
  }
  // What a failed sendEstimateEnvelope call says. On a status-0 network failure
  // the Firebase client throws code "functions/internal" with the message
  // "internal" (a timeout: "deadline-exceeded"): its own word for "no signal",
  // not a sentence a rep can read. A sentence the server wrote is kept.
  // "Nothing was sent" is claimed only where it is true. The function emails
  // the homeowner BEFORE it saves (timeoutSeconds 60), so a timeout, or a
  // server that answered "INTERNAL" after the email, may have sent it; the
  // client tells those apart from its own status-0 failure only by the case of
  // the message ("internal" is the client's, a server body is "INTERNAL"). A
  // rep who is told "nothing was sent" sends again: a second signing email.
  const _CLIENT_WORDS = ['internal', 'unavailable', 'deadline-exceeded'];
  const MSG_SEND_UNCONFIRMED = 'We could not confirm it was sent. Check the estimate\'s status before sending again.';
  function _sendErrorLine(e) {
    const msg = String((e && e.message) || '').trim();
    const word = msg.replace(/^functions\//i, '');   // the case of the word is kept: it says who wrote it
    const bare = word.toLowerCase().replace(/_/g, '-');
    const code = String((e && e.code) || '').toLowerCase().replace(/^functions\//, '');
    if (msg && _CLIENT_WORDS.indexOf(bare) === -1) return msg;
    if (_CLIENT_WORDS.indexOf(bare) === -1 && _CLIENT_WORDS.indexOf(code) === -1) return MSG_SEND_FAILED;
    const said = msg ? bare : code;
    // No answer at all: the request never ran.
    if (said === 'unavailable') return MSG_SEND_NO_CONNECTION;
    // The client's own status-0 failure: the exact lowercase "internal", under no other code.
    if (word === 'internal' && (code === '' || code === 'internal')) return MSG_SEND_NO_CONNECTION;
    return MSG_SEND_UNCONFIRMED;
  }
  const _CUST_ASK = {
    save: { title: 'Who is this estimate for?', skip: 'Save without a customer' },
    send: { title: 'Who is this estimate for?', skip: 'Send without a customer' },
    sign: { title: 'Who is signing?' },
    attach: { title: 'Who is this estimate for?' },
  };
  let _openCount = 0;    // builder opens on this page (see _custHint)
  let _ensureP = null;   // the customer card is on screen

  function _leadIdNow() { return state.leadId || (state.customer && state.customer.leadId) || null; }
  function _custMod() { const L = _linkMod(); return (L && typeof L.resolveCustomer === 'function') ? L : null; }
  function _isSavedEstimate() { return !!(window._v2SavedEstimateId || _stateFromSavedDoc); }

  // What is known about the attached customer; looked up on first sight.
  function _custSync() {
    const id = _leadIdNow();
    const L = _custMod();
    if (!id || !L) { state._cust = null; return null; }
    if (state._cust && state._cust.id === id) return state._cust;
    const hit = L.peekCustomer(id);
    if (hit) { state._cust = { id, status: hit.status, customer: hit.customer, p: null }; return state._cust; }
    const cu = state._cust = { id, status: 'looking', customer: null, p: null, fill: false };
    cu.p = L.resolveCustomer(id).then((r) => {
      if (state._cust !== cu) return;   // another customer, or another estimate, since
      const clean = !_isDirty();
      cu.p = null;
      cu.status = r.status;
      cu.customer = r.customer || null;
      if (r.status === 'live' || r.status === 'archived') {
        if (cu.fill) _fillFromCustomer(id, r.customer);   // prefillFromLead was waiting for it
      } else if ((r.status === 'deleted' || r.status === 'missing') && !_isSavedEstimate()) {
        // A NEW estimate is not attached to a customer that is not there. (A
        // saved one keeps its link: never dropped silently.)
        if (state.customer) state.customer.leadId = null;
        state._cust = null;
        state._custGone = true;
      }
      if (clean) _markClean();   // the lookup is not the rep's edit
      syncCustomerInputs();
      try { render(); } catch (_) { /* a closed builder has nothing to draw */ }
    });
    return cu;
  }

  // The line under the header: who this estimate is attached to.
  function _paintCustLink() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const box = document.getElementById('v2custLink');
    const text = document.getElementById('v2custLinkText');
    const add = document.getElementById('v2custLinkAdd');
    if (!box || !text || !add) return;
    const L = _custMod();
    if (!L) { box.hidden = true; return; }
    const cu = _custSync();
    let msg;
    if (!cu) msg = state._custGone ? 'Could not find that customer. This estimate is not attached to anyone.' : 'No customer yet.';
    else if (cu.status === 'looking') msg = 'Finding the customer…';
    else if (cu.status === 'live' || cu.status === 'archived') {
      msg = 'Attached to ' + (L.displayName(cu.customer) || L.displayAddress(cu.customer) || 'this customer') + (cu.status === 'archived' ? ' (archived)' : '');
    } else if (cu.status === 'unknown') msg = 'Attached to a customer this page could not load.';
    else msg = 'This estimate\'s customer was deleted.';
    // role=status: a rewrite of the same words is told again, and render() runs on every change.
    if (text.textContent !== msg) text.textContent = msg;
    add.hidden = !!cu;
    box.hidden = false;
  }

  // The customer whose link reopened this unattached estimate (the dashboard's
  // ?edit=<customer>&est=<estimate>, which sets window._estLinkedLeadId right
  // after the reopen): offered first on the card, never attached by itself.
  // Only for the first builder open of the page: other screens write that
  // global too.
  function _custHint() {
    return (_openCount === 1 && _stateFromSavedDoc && window._estLinkedLeadId) ? String(window._estLinkedLeadId) : null;
  }

  // The work goes into the autosave slot NOW: the customer form's duplicate
  // prompt can leave this page ("open the existing customer"), and the
  // estimate is then offered back on return.
  function _keepWorkNow() {
    clearTimeout(_draftLocalTimer);
    _draftLocalTimer = null;
    if (state._reopenedClean || state._callPrefillClean) return;
    try { localStorage.setItem(DRAFT_KEY_LOCAL, JSON.stringify(_draftPayload())); } catch (e) { /* best effort */ }
  }

  // A customer added to an estimate already started sets Cash or Insurance the
  // way opening from the customer does (estimate-v3-wizard.js maybeSkipJob).
  // Never over a choice the rep made, a saved estimate, or lines already priced:
  // those only get a sentence. Returns what to add to the "Attached to" toast.
  function _modeFromCustomer(customer) {
    const V3 = window.EstimateV3;
    const mode = (customer && V3 && typeof V3.modeOf === 'function') ? V3.modeOf(customer) : '';
    if (!mode || mode === state.jobMode || state._modePicked || _isSavedEstimate()) return '';
    const priced = ['scope', 'passThru', 'optionalLines'].some((k) => (state[k] || []).length);
    if (!priced) { setJobMode(mode); return mode === 'cash' ? ' Set to Cash.' : ' Set to Insurance.'; }
    return mode === 'cash' ? ' Still set to Insurance: switch it to Cash if this isn\'t a claim.'
      : ' Still set to Cash: switch it to Insurance if this is a claim.';
  }

  function _attachCustomer(id, customer, created, droppedEmail) {
    state.customer = state.customer || {};
    state.customer.leadId = id;
    state._custGone = false;
    state._cust = { id, status: (customer && customer.archived === true) ? 'archived' : 'live', customer: customer || null, p: null };
    const dedBefore = state.claim ? state.claim.deductible : null;
    if (customer) _fillFromCustomer(id, customer);
    const modeSaid = created ? '' : _modeFromCustomer(customer);
    try { render(); } catch (_) { /* a closed builder has nothing to draw */ }
    const L = _custMod();
    const name = (L && customer && (L.displayName(customer) || L.displayAddress(customer))) || 'this customer';
    // The record's deductible moves the deposit, so say when it was filled in.
    const dedNow = state.claim ? state.claim.deductible : null;
    const ded = ((dedNow !== dedBefore && dedNow > 0) ? ' Deductible set to $' + Number(dedNow).toLocaleString('en-US') + ' from the customer record.' : '') + modeSaid;
    const left = (created && droppedEmail) ? ' The email was left off: ' + droppedEmail + ' does not look right.' : '';
    const text = created ? 'New customer ' + name + ' added and attached.' + ded + left : 'Attached to ' + name + '.' + ded;
    // A new customer was made from what is typed: nothing is written to them after.
    if (_held && !created) _held.attach = { name, text, ded };
    else _toast(text, 'success');
  }

  // D1. → 'ok' (there is a customer) | 'skip' ("without a customer", only
  // where the purpose allows it; asked once per estimate) | 'cancel' |
  // 'none' (the card is not on this page: the caller's older path decides).
  // `say` (optional): the line under the caller's button, told while a new customer is being made.
  // _ensureFailed: the last card ended because the create failed (not because it was cancelled).
  let _ensureFailed = false;
  function _ensureCustomer(purpose, say) {
    if (!_ensureP) _ensureP = _ensureCustomerInner(purpose, say).finally(() => { _ensureP = null; });
    return _ensureP;
  }
  async function _ensureCustomerInner(purpose, say) {
    _ensureFailed = false;
    const L = _custMod();
    if (!L || typeof L.suggest !== 'function') return _leadIdNow() ? 'ok' : 'none';
    const cu = _custSync();
    if (cu && cu.p) await cu.p;   // a fast Save cannot beat the lookup
    if (_leadIdNow()) return 'ok';
    const cfg = _CUST_ASK[purpose] || _CUST_ASK.attach;
    if (cfg.skip && state._noCustomerOk) return 'skip';
    const c = state.customer || {};
    const gen = _openGen;
    const r = await L.suggest({
      typed: { name: c.name, address: c.address, phone: c.phone, email: c.email },
      hintId: _custHint(), allowSkip: !!cfg.skip, skipLabel: cfg.skip, title: cfg.title,
      beforeCreate: () => { _keepWorkNow(); if (typeof say === 'function') say(MSG_ADDING_CUSTOMER); },
    });
    if (gen !== _openGen) {   // the builder was closed or reopened under the card
      if (r.action === 'create') _toast('The customer was added, but this estimate was closed first. Find them in your customers.', 'warning');
      return 'cancel';
    }
    if (r.action === 'skip') { state._noCustomerOk = true; return 'skip'; }
    if (r.action === 'attach' || r.action === 'create') { _attachCustomer(r.id, r.customer, r.action === 'create', r.droppedEmail); return 'ok'; }
    if (r.createFailed) { _ensureFailed = true; _toast(MSG_CUSTOMER_NOT_ADDED, 'warning'); }
    return 'cancel';
  }
  // "Add customer" on the line; the step layer's photos step. → 'ok' | 'cancel'.
  async function pickCustomer() {
    return (await _ensureCustomer('attach')) === 'ok' ? 'ok' : 'cancel';
  }

  // D2. → the module's answer ({ ok, failed, … }), or null when there is
  // nothing to do (no customer, or the module is not on this page).
  async function _syncContact(must, coEmail) {
    const L = _custMod();
    const id = _leadIdNow();
    if (!L || typeof L.syncContact !== 'function' || !id) return null;
    const c = state.customer || {};
    // A signature request also puts the typed address on a customer that has none:
    // the server judges the Kentucky rule by the customer's address.
    const typed = { email: c.email, phone: c.phone };
    if (must) typed.address = c.address;
    const r = await L.syncContact({ leadId: id, typed, touched: state._typed || {}, coEmail: coEmail || '', must: !!must });
    if (String(c.email || '').trim() !== r.email) c.email = r.email;
    if (String(c.phone || '').trim() !== r.phone) c.phone = r.phone;
    if (r.customer && state._cust && state._cust.id === id) state._cust.customer = r.customer;
    syncCustomerInputs();
    (r.notes || []).forEach((n) => { if (_held && n.part === 'contact' && n.kind === 'success') _held.notes.push(n); else _toast(n.text, n.kind); });
    return r;
  }

  // The estimate's customer is gone (deleted, or no such record). Awaits a
  // lookup in flight.
  async function _customerGone() {
    let cu = _custSync();
    if (cu && cu.p) { await cu.p; cu = _custSync(); }
    return !!cu && (cu.status === 'deleted' || cu.status === 'missing');
  }

  // A guess, made inside the tap: a question about the customer is about to be
  // asked. A signing tab opened now would cover it, so it opens from the link.
  function _customerQuestionDue(purpose) {
    const L = _custMod();
    if (!L || typeof L.suggest !== 'function') return false;
    if (!_leadIdNow()) return !((_CUST_ASK[purpose] || {}).skip && state._noCustomerOk);
    const cu = _custSync();
    if (!cu || cu.status === 'looking') return true;
    if (!cu.customer || typeof L.contactPlan !== 'function') return false;
    const c = state.customer || {};
    const plan = L.contactPlan({ email: c.email, phone: c.phone }, cu.customer, state._typed || {});
    return Object.keys(plan.askFill).length + Object.keys(plan.askReplace).length > 0;
  }

  // ═════════════════════════════════════════════════════════
  // D-3: Server-side estimate render (Puppeteer + new template)
  // ═════════════════════════════════════════════════════════
  //
  // Tries the renderPdf callable first. Returns true on success so
  // the legacy formatter path can short-circuit. Throws on real
  // errors (which the caller catches and falls back from).
  // The estimate check (J-104, estimate-check.js): true = open the PDF. It warns; it never changes the estimate.
  async function _estimateCheck(paper, estimate, html, server) {
    // Loaded on first use: the bundle lists are boot bytes on every page load.
    if (!window.NBDEstimateCheck && window.ScriptLoader) try { await window.ScriptLoader.load('/pro/js/estimate-check.js?v=1'); } catch (e) {}   // said below
    if (!window.NBDEstimateCheck) {
      if (typeof window.showToast === 'function') window.showToast('This estimate was not checked. Read it through before it goes out.', 'warning');
      return true;
    }
    return window.NBDEstimateCheck.clear({ paper, html, server, estimate, permitNeeded: state.permitNeeded, rateAdd: _floorRateAdd() });
  }

  async function _tryServerRenderEstimate(format, estimate, meta, previewHtml) {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = mod.getFunctions();
      window._httpsCallable = mod.httpsCallable;
    }
    const payload = _buildEstimatePayload(format, estimate, meta);
    if (!payload) return false;

    if (typeof window.showToast === 'function') window.showToast('Rendering estimate…', 'info');

    const fn = window._httpsCallable(window._functions, 'renderPdf');
    const slug = (payload.preparedFor && payload.preparedFor.name || 'estimate')
      .replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40);
    // Tenant-resolved prefix. This is the PRIMARY estimate PDF — the server
    // render the homeowner receives; finalize() returns on its success and only
    // falls through to the html2canvas path below when it fails.
    const _base = 'Estimate-' + slug + '-' + (meta.estimate && meta.estimate.number || Date.now()) + '.pdf';
    const filename = window._tenantFileName ? await window._tenantFileName(_base) : _base;

    // The company's own pages (flag templateBuilder). They wrap the same estimate, from the same payload; if they
    // can't be added, the rep is told why and gets the estimate without them. Never on the Internal View.
    let own = null;
    if (format !== 'internal-view') {
      try {
        const pages = await _loadOwnPages();
        own = pages && await pages.forRender({
          photos: meta.photos, customer: state.customer, userName: meta.estimate && meta.estimate.preparedBy, today: meta.estimate && meta.estimate.date,
        });
      } catch (e) {
        console.warn('[estimate-v2] own pages did not load', e && e.message);
        if (typeof window.showToast === 'function') window.showToast('Your own pages couldn’t be loaded. This copy is the estimate without them.', 'warning');
      }
    }
    let r;
    try {
      r = await fn(Object.assign({ template: 'estimate', payload, filename }, own ? { pages: own } : {}));
    } catch (e) {
      if (!own) throw e;
      if (typeof window.showToast === 'function') window.showToast(window.NBDEstimatePages.why(e), 'warning');
      own = null;
      r = await fn({ template: 'estimate', payload, filename });
    }
    const data = r && r.data;
    if (!data || !data.ok || !data.url) throw new Error('Render returned no URL');
    if (!(await _estimateCheck('server', estimate, previewHtml, data.printed))) return true; // back to the builder

    if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
      window.NBDDocViewer.open({
        // Same-origin HTML drives the PREVIEW (renders, never blocked); the
        // server PDF `url` becomes the high-fidelity Download. Without html the
        // viewer would embed the cross-origin Storage PDF and get blocked.
        // With the company's own pages in it, only the PDF is the whole
        // document, so the viewer offers that and no estimate-only preview.
        html:     (!own && previewHtml) || undefined,
        url:      data.url,
        title:    'Project Estimate' + (payload.preparedFor && payload.preparedFor.name ? ' — ' + payload.preparedFor.name : ''),
        filename: data.filename || filename,
        onSave:   async () => { await save(); },
        unsaved:  _unsavedNow(),
      });
    } else {
      window.open(data.url, '_blank', 'noopener');
    }

    const ms = data.timing && data.timing.totalMs;
    if (typeof window.showToast === 'function') {
      window.showToast(ms ? `✓ Estimate rendered in ${ms}ms` : '✓ Estimate rendered', 'success');
    }
    return true;
  }

  // Maps the estimate builder's internal data to the new estimate.hbs
  // payload shape. Centralized so the template stays the only place
  // that knows the doc structure.
  // The roof-covering line's name, for the PDF's Material tile (J-006 SWP-001).
  // Same test as estimate-finalization.js _roofCovering: the catalog
  // subcategory says which line is the roof covering; a reopened line with no
  // subcategory is looked up by its code. The catalog's trailing note in
  // brackets is dropped: "TAMKO HailGuard (Class 4, tested beyond)" prints
  // "TAMKO HailGuard". '' when no line is a roof covering.
  function _v2MaterialName(estimate) {
    const cat = window.NBD_XACT_CATALOG, byCode = (cat && cat.byCode) || {};
    const line = ((estimate && estimate.lines) || []).find((l) => {
      const sub = String((l && (l.subcategory || (byCode[l.code] && byCode[l.code].sub))) || '');
      return /^shingles/.test(sub) || /^(metal|low-slope|wood|tile|slate)$/.test(sub);
    });
    if (!line) return '';
    const name = line.name || (byCode[line.code] && byCode[line.code].name) || '';
    return String(name).replace(/\s*\([^)]*\)\s*$/, '').trim();
  }

  function _buildEstimatePayload(format, estimate, meta) {
    const _words = window.EstimateFinalization;
    if (format !== 'internal-view' && _words && _words.claimText) estimate = _words.claimText(estimate, meta);   // insurance paper
    // Which job the monthly line is asked about: never an insurance one (estimate-finalization.js financeFor).
    const _payEst = Object.assign({}, estimate, { mode: estimate.mode || state.jobMode || null });
    const customer = meta.customer || {};
    const fullName = ((customer.firstName || '') + ' ' + (customer.lastName || '')).trim()
      || customer.name
      || 'Homeowner';

    // Look up the lead by address (closest match) to pick up customerId
    // for the cover's PREPARED FOR block. Tolerant of misses.
    const lead = (window._leads || []).find(l =>
      (l.address && customer.address && l.address.trim() === String(customer.address).trim()) ||
      (l.firstName && customer.firstName && l.firstName === customer.firstName && l.lastName === customer.lastName)
    );

    const estNum = (meta.estimate && meta.estimate.number) || 'EST-' + Date.now().toString().slice(-6);
    // The rep's LOCAL date — the UTC date dated evening estimates tomorrow.
    const dateStr = (meta.estimate && meta.estimate.date) || _nbdTenantTodayYmd();
    const dateFmt = (function () {
      try {
        return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US',
          { month: 'long', day: 'numeric', year: 'numeric' });
      } catch (_) { return dateStr; }
    })();

    const preparedFor = {
      name:        fullName,
      address:     customer.address || '',
      customerId:  (lead && lead.customerId) || null,
      projectLine: (function () {
        const parts = [];
        if (estimate.materialType || customer.material) parts.push(estimate.materialType || customer.material);
        if (meta && meta.tiers) parts.push(_v2Tiers().filter(t => meta.tiers[t]).map(_v2TierLabel).join(' / ') + ' comparison');
        return parts.length ? parts.join(' · ') : null;
      })(),
    };
    // Server-PDF payload. coverPage.hbs has a {{else}} branch that falls back
    // to the resolved COMPANY block — but it only fires when these fields are
    // OMITTED. Sending them populated bypassed the tenant fallback entirely and
    // stamped the owner's role, cell and email onto a tenant's cover page.
    //
    // So for a tenant we send the rep name only, and leave role/phone/email off
    // the payload so the Handlebars fallback does its job. NBD keeps the exact
    // literals it had.
    const _pb = _v2Brand();
    const preparedBy = _pb.isNbd
      ? {
          name:  (meta.estimate && meta.estimate.preparedBy) || (window._user && window._user.displayName) || 'Joe Deal',
          role:  'Project Owner · No Big Deal Home Solutions',
          phone: '(859) 420-7382',
          email: 'info@nobigdealwithjoedeal.com',
        }
      : (() => {
          const name = (meta.estimate && meta.estimate.preparedBy)
            || (window._user && (window._user.displayName || window._user.email)) || '';
          return name ? { name } : {};
        })();
    // CRM-046: validity from the one valid-through value (blank = 30 days).
    const _vt = (meta.estimate && meta.estimate.validThrough && typeof meta.estimate.validThrough === 'object')
      ? meta.estimate.validThrough
      : _v2ValidThrough(state.validThrough, meta.estimate && meta.estimate.date);
    const projectMeta = [
      { label: 'Estimate Date',  value: dateFmt },
      { label: 'Estimate No.',   value: estNum },
      { label: 'Valid For',      value: _vt.days + ' days' },
    ];

    // 2f: a Single Quote is one all-in number, no Good/Better/Best and no
    // itemized table. Defined here (before the tier block) so it can also
    // force-suppress tiers even if a caller somehow passed meta.tiers — the
    // single-quote payload is always one consistent number.
    const isSingleQuote = format === 'single-quote';

    // Tier comparison block — only when meta.tiers is populated by
    // the retail-quote path. Marks the middle tier (Better) as
    // recommended unless a different one is flagged.
    let tierList = null;
    if (!isSingleQuote && meta.tiers && _v2Tiers().some(t => meta.tiers[t])) {
      const recommended = meta.tiers.recommended || 'better';
      // Tier taglines (Joe, 2026-12-21: "Use all five"): one short line under each package name on the
      // proposal. NBD marketing copy, so it prints for the platform tenant only, like the System Plus bullet below.
      const _TAGLINES = { economy: 'A solid, honest roof that does the job.', good: 'The roof most homes need, done right.',
        better: 'Extra protection where Ohio Valley weather hits hardest.', best: 'Our top roof package, built for lasting peace of mind.',
        beyond: 'Every upgrade we offer, nothing held back.' };
      const _trTl = window.NBDTenantRules;
      const _tlOn = !_trTl || typeof _trTl.isPlatformTenant !== 'function' || _trTl.isPlatformTenant();
      const _tagline = (k) => (_tlOn && _TAGLINES[k]) || null;
      const buildTier = (key, name, subtitle, features) => {
        const src = meta.tiers[key];
        if (!src) return null;
        const tierTotal = Number(src.total || src.grandTotal || 0);
        // Each card states ITS OWN deposit (deposit-rule.js, 2026-09-25): the
        // Terms section's deposit is the selected tier's, so a homeowner
        // weighing Good against Best otherwise saw a dollar deposit for a
        // price they were not choosing.
        const tierPlan = _depositPlanFor({ total: tierTotal, mode: estimate.mode },
          meta.claim || state.claim, estimate.mode || state.jobMode || null);
        return {
          name,
          subtitle,
          tagline: _tagline(key),
          total: tierTotal,
          features,
          priceNote: (tierPlan && tierPlan.totalCents > 0) ? (tierPlan.label + ': ' + tierPlan.valueText) : null,
          // Per-tier monthly payment (off unless the company turns it on and sets a real APR); same helper as the on-screen cards.
          payLine: (window.EstimateFinalization && window.EstimateFinalization.financeFor) ? (window.EstimateFinalization.financeFor(tierTotal, _payEst, meta) || null) : null,
          isRecommended: key === recommended,
        };
      };
      // GBB audit, 2026-09-09: "Labor warranty: 10 years"/"15 years" were two
      // MORE independent durations that never matched the 5/10/20 scheme
      // elsewhere, let alone each other. Jo, 2026-10-06 (final): each package
      // states its WRITTEN labor years from estimate-config.js
      // TIER_LABOR_YEARS (the one map; the literal below only covers a page
      // without the config), never "lifetime".
      // Economy / Beyond (2026-10-02, Jo): Economy is Jo's pick of an
      // economy-grade architectural (never 3-tab) with a 1-YEAR labor
      // warranty + the manufacturer's limited warranty, NO system warranty.
      // Beyond is TAMKO HailGuard only — the one shingle with a hail warranty.
      const _LY = (typeof window !== 'undefined' && window.NBD_ESTIMATE_CONFIG && window.NBD_ESTIMATE_CONFIG.TIER_LABOR_YEARS)
        || { economy: 1, good: 5, better: 10, best: 20, beyond: 20 };
      const _ly = (k) => _LY[k] + (_LY[k] === 1 ? ' year' : ' years') + ' (written)';
      // NBD's labor years and yearly inspection are NBD's. Another company's cards
      // print its own warranty words, or no labor line (2026-12-26).
      const _trOwn = window.NBDTenantRules;
      const _notNbd = !!_trOwn && _trOwn.isPlatformTenant() === false;
      const _labor = (k, note) => (_notNbd ? [_trOwn.ownWarrantyText && _trOwn.ownWarrantyText(k)].filter(Boolean) : ['Labor warranty: ' + _ly(k) + note]);
      const _visit = _notNbd ? [] : ['Annual courtesy inspection'];
      // GAF System Plus (Jo, 2026-10-05: "System Plus is Standard and up"):
      // included in Standard/Preferred/Elite, never a separate line. A GAF
      // certification is NBD's, so the bullet prints for the platform tenant
      // only — another company's quote never claims it.
      // The shingle, parts and maker's warranty on each card come from the one
      // lineup (roof-systems.js) and follow the shingle on the job: these cards
      // named GAF lines and System Plus on TAMKO quotes (Joe, 2026-12-22).
      const _rsc = window.NBDRoofSystems;
      const _onJob = String(estimate.tier || meta.tiers.recommended || '');
      const _shLine = _rsc && (estimate.lines || []).find((l) => l && _rsc.isShingleCode(l.code));
      const _card = (key, laborNote, last) => {
        const c = (_rsc && _rsc.tierCard({ tier: key, lines: estimate.lines, selected: key === _onJob, shingleName: _shLine && _shLine.name, brand: _v2OtherCardsBrand(_onJob) }))
          || { subtitle: 'Architectural shingle', before: ['Shingles as listed in the scope'], after: [] };
        return buildTier(key, _v2TierLabel(key), c.subtitle, c.before.concat(_labor(key, laborNote), c.after, last));
      };
      const _eco = _rsc && _rsc.isPlatform();   // NBD names no line on Economy (roof-systems.js)
      tierList = [
        buildTier('economy', _v2TierLabel('economy'), (_eco ? 'Economy shingles' : 'Economy-grade architectural shingle') + ' · standard install',
          [_eco ? _rsc.ECONOMY_NAME : 'Economy-grade architectural shingle (never a 3-tab)', _rsc ? _rsc.ventText('economy', estimate.lines, _onJob === 'economy') : 'Standard ridge vent + flashing'].concat(_labor('economy', ''), ["Shingle manufacturer's standard limited warranty — no system warranty", 'Full tear-off included'])),
        _card('good', ', non-transferable', 'Full tear-off included'),
        _card('better', ', transferable to 1 subsequent owner', 'Full tear-off included'),
        _card('best', ', fully transferable', _visit),
        buildTier('beyond', _v2TierLabel('beyond'), 'TAMKO HailGuard Class 4 · hail warranty',
          ['TAMKO HailGuard — the only shingle with a manufacturer hail warranty'].concat(_rsc ? _rsc.beyondParts(estimate.lines).concat(_rsc.isPlatform() ? _rsc.ventText('beyond', estimate.lines, _onJob === 'beyond') : []) : [], _labor('beyond', ', fully transferable'), _visit)),
      ].filter(Boolean);
      // "Packages to show" and the order (Settings, tenant-rules.js presentTiers): the
      // same cards as the on-screen quote. The PDF used to print all five (2026-12-22).
      const _priced = ['economy', 'good', 'better', 'best', 'beyond'].filter((k) => meta.tiers[k]); // tierList's own order
      const _keepTier = meta.tiers.recommended || _priced.find((k) => meta.tiers[k].total === estimate.total) || null;
      const _trSp = window.NBDTenantRules;
      const _shownKeys = (_trSp && typeof _trSp.presentTiers === 'function') ? _trSp.presentTiers(_priced, { keep: _keepTier }) : _priced;
      tierList = _shownKeys.map((k) => tierList[_priced.indexOf(k)]);
    }

    // Line items mapped to the template shape — priced at RETAIL. The old map
    // read l.unitPrice/l.price (absent on engine lines → $0.00) and l.lineTotal
    // (the INTERNAL cost basis), so the rendered proposal printed the
    // contractor's cost under a retail subtotal and leaked the margin
    // (money-math sweep 2026-07-18). retailTotal comes from resolveEstimate /
    // _reconstructEstimateFromSaved; derive from the material/labor split for
    // docs that predate it. Pass-throughs (no cost basis) stay at face.
    const _mkp = Number(estimate.materialMarkupPct);
    const _lineRetail = (l) => lineRetail(l, _mkp);
    const lines = (estimate.lines || []).map((l) => {
      const qty = Number(l.quantity || l.qty || 1) || 1;
      const retail = Math.round(_lineRetail(l) * 100) / 100;
      return {
        code:        l.code || '',
        description: l.name || l.description || '',
        category:    l.category || '',
        quantity:    l.quantity || l.qty || 1,
        unit:        l.unit || 'ea',
        unitPrice:   Math.round((retail / qty) * 100) / 100,
        lineTotal:   retail,
      };
    });
    // Which copy is this (Joe, 2026-12-09)? Only the itemized formats carry a price on each line. The Customer
    // Total copy (retail-quote) lists the work by name: no unit price, no line total, no quantity, no O&P row.
    // estimate.hbs is the second lock: it prints a price only when linePricing is true.
    const linePricing = format === 'insurance-scope' || format === 'internal-view';
    // The numbers the rep chose to show on each line (estimate-line-view.js), on the Customer Total copy only. With no
    // number on any line this is the same list of names as below.
    const picked = (format === 'retail-quote' && meta.customerLines && meta.customerLines.numbers) ? meta.customerLines : null;
    // The same no-price list the on-screen Customer Total copy prints: each line named once. A line at quantity 0
    // with no price (EstimateFinalization.isZeroLine) is not work included: it is not named and not counted.
    const scopeNames = [];
    const _ef = window.EstimateFinalization;
    let workLineCount = 0;
    (estimate.lines || []).forEach((l) => {
      if (_ef && typeof _ef.isZeroLine === 'function' && _ef.isZeroLine(l)) return;
      workLineCount++;
      const description = (_ef && _ef.scopeLineName) ? _ef.scopeLineName(estimate, l.name || l.description) : l.name || l.description || '';
      const category = l.category || '';
      if (description && !scopeNames.some((n) => n.description === description && n.category === category)) scopeNames.push({ description, category });
    });
    // Overhead & Profit is internal (Joe 2026-12-14): it is spread into the
    // line prices, so the visible lines still foot to the subtotal
    // (Σ retail lines == retailBeforeOHP by identity, + O&P) and no O&P row
    // prints. A pass-through (fee, report) and a picked upgrade carry no O&P,
    // so they keep their face value. Flat rate, never hourly: an hours line
    // prints as one JOB at its price. The Internal View (owner and admin
    // only, never a customer) keeps O&P as its own row, as before.
    const scopeLineCount = lines.length;   // stats card counts SCOPE lines, not the O&P row
    const _ohp = (Number(estimate.overhead) || 0) + (Number(estimate.profit) || 0);
    const _cer = (typeof window !== 'undefined') ? window.NBDCustomerEstimateRows : null;
    const _srcLines = estimate.lines || [];
    if (lines.length && _ohp > 0 && format === 'internal-view') {
      const _ohpPct = Math.round(((Number(estimate.overheadPct) || 0) + (Number(estimate.profitPct) || 0)) * 100);
      lines.push({
        code: '', category: '',
        description: 'Overhead & Profit' + (_ohpPct ? ' (' + _ohpPct + '%)' : ''),
        quantity: 1, unit: 'ea',
        unitPrice: Math.round(_ohp * 100) / 100,
        lineTotal: Math.round(_ohp * 100) / 100,
      });
    } else if (lines.length && _ohp > 0) {
      const _isFace = (l) => (_cer && typeof _cer.isFaceValueRow === 'function')
        ? _cer.isFaceValueRow(l) : !!(l && (l.upgrade === true || l.source === 'passthru' || /^SVC /.test(String(l.code || ''))));
      let _take = lines.map((ln, i) => i).filter((i) => !_isFace(_srcLines[i]));
      if (!_take.length) _take = lines.map((ln, i) => i);
      const _base = _take.map((i) => Math.round(lines[i].lineTotal * 100));
      const _add = Math.round(_ohp * 100);
      let _spread;
      if (_cer && typeof _cer.spreadCents === 'function') _spread = _cer.spreadCents(_base, _add);
      else { // customer-estimate-rows.js not loaded: fold it into the largest line
        _spread = _base.slice();
        let big = 0; _spread.forEach((c, k) => { if (c > _spread[big]) big = k; });
        _spread[big] += _add;
      }
      _take.forEach((i, k) => {
        const qty = Number(lines[i].quantity) || 1;
        lines[i].lineTotal = _spread[k] / 100;
        lines[i].unitPrice = Math.round((lines[i].lineTotal / qty) * 100) / 100;
      });
    }
    const _hourlyRe = /^(hr|hrs|hour|hours|man ?hours?|labou?r ?hours?)$/i;
    lines.forEach((ln) => {
      const hourly = (_cer && typeof _cer.isHourlyUnit === 'function')
        ? _cer.isHourlyUnit(ln.unit) : _hourlyRe.test(String(ln.unit || '').trim());
      if (hourly) { ln.quantity = 1; ln.unit = 'JOB'; ln.unitPrice = ln.lineTotal; }
    });

    // Job-type workmanship warranty (review 2026-09-25): a string for a Job
    // Template estimate that is not roofing ('' = the job carries none), null
    // for everything else, which keeps this payload exactly as it was.
    const _rowsApi = window.NBDCustomerEstimateRows;
    const _jw = (_rowsApi && typeof _rowsApi.estimateWarranty === 'function')
      ? _rowsApi.estimateWarranty(estimate) : null;
    // Set to 0 by the rep: the PDF says there is none, as the on-screen quote does (2026-12-31).
    const jobWarranty = (_jw && typeof _jw.text === 'string') ? _jw.text || (_jw.picked ? 'No workmanship warranty.' : '') : null;

    // Stats card row — surface the headline numbers above the table. The
    // Material tile names the roof-covering line on the estimate (J-006
    // SWP-001: it used to print a fixed 'GAF Timberline', even on a TAMKO
    // HailGuard Beyond scope). No covering line, no tile: blank beats wrong.
    // A gutter or repair job (jobWarranty is a string) never gets one.
    const _material = estimate.materialType || meta.materialType || (jobWarranty === null ? _v2MaterialName(estimate) : '');
    const stats = [
      { label: 'Line Items',  value: String(linePricing ? scopeLineCount : workLineCount),  sub: 'in scope' },
      _material ? { label: 'Material', value: _material, sub: '' } : null,
      // Pre-formatted here, so the server's money helper never sees it: the
      // same cents rule as the on-screen total (review of #1763).
      { label: 'Estimate',    value: _fmtTotal(estimate.total), sub: Number(estimate.tax) > 0 ? 'incl. tax' : 'no sales tax added' },
    ].filter(Boolean);

    // (isSingleQuote defined above, before the tier block.) Zeroing the lines
    // below makes estimate.hbs suppress the Scope & Pricing section
    // ({{#if lines.length}}) and render just the headline total. Same for
    // per-SQ estimates: their line items are the internal cost basis while
    // subtotal/total are the selected TIER price, so no per-line rendering
    // (retail or otherwise) can foot to the headline — the tier cards carry
    // the pricing instead.
    // Counted, not written: a five-package quote said "three" (Joe's sample quotes, 2026-12-25).
    const _ways = (tierList && ['', '', 'Two', 'Three', 'Four', 'Five'][tierList.length]) || '';
    const summary = {
      headline: _ways
        ? _ways + ' ways to do this. Same crew, same workmanship.'
        : isSingleQuote
          ? 'Your all-in price for the proposed work.'
          : 'Scope and pricing for the proposed work.',
      body: tierList
        ? 'Pick the level that fits your budget and how long you want the roof to last. Our recommendation is flagged.'
        : isSingleQuote
          ? 'One clear number for the full scope we discussed — materials and labor included. No tiers, no upsell pressure, no fine-print surprises.'
          : linePricing
            ? 'Itemized breakdown below covers materials and labor. Subtotal and final total at the foot of the table.'
            : picked && !picked.amounts
              ? 'The work included is listed below, with the total under it.'
              : 'The work included is listed below. Subtotal and final total are at the foot of the list.',
    };

    const validUntilFmt = _vt.label;

    // Deposit terms (2026-09-25): the SAME plan the on-screen quote prints
    // (deposit-rule.js). Was a hard-coded `depositPct: 25` → "25% at contract
    // signing" on every server-rendered Retail Quote, whatever the screen said.
    // Pre-formatted client-side (valueText / summary) like the Estimate tile,
    // so the server's money helper and the screen cannot disagree.
    const _dp = estimate.depositPlan
      || _depositPlanFor(estimate, meta.claim, estimate.mode || null);
    const depositTerms = (_dp && _dp.totalCents > 0) ? {
      label:     _dp.label,
      valueText: _dp.valueText,
      summary:   _dp.summary,
      amount:    _dp.depositCents / 100,
      balance:   _dp.balanceCents / 100,
    } : null;

    // "As low as" monthly line (off unless the company turns it on, 2026-12-17): on each package card above
    // (payLine), or under the Project Total when there are no cards. The note prints once, only with a line.
    const _EF = window.EstimateFinalization;
    const totalPayLine = (!tierList && _EF && _EF.financeFor) ? (_EF.financeFor(Number(estimate.total || 0), _payEst, meta) || null) : null;
    const _payShown = tierList ? tierList.some(t => t && t.payLine) : !!totalPayLine;

    return {
      // Cover (shared partial)
      preparedFor,
      preparedBy,
      signerLine: (_EF && _EF.signerLine && _EF.signerLine()) || null,
      projectMeta,
      coverTagline: 'Built to last.<br>Priced to fit.',
      // No package count on a job-type estimate: no package applies to it.
      coverSub:     isSingleQuote
        ? 'A clear, all-in price for the work we discussed — no upsell pressure, no fine-print surprises.'
        : _ways && jobWarranty === null
          ? 'A clear estimate with ' + _ways.toLowerCase() + ' packages to choose from — no upsell pressure, no fine-print surprises.'
          : 'A clear estimate with itemized scope — no upsell pressure, no fine-print surprises.',
      // The lead's rep-chosen cover photo (RoofLink "Set Cover") fronts the
      // PDF when present — previously hardcoded null so the cover page never
      // carried an image.
      coverPhoto:   (() => {
        try {
          const lid = state.customer && state.customer.leadId;
          const lead = lid ? (window._leads || []).find(l => l.id === lid) : null;
          const u = lead && lead.coverPhotoUrl;
          return (u && /^https?:/i.test(String(u))) ? u : null;
        } catch (_) { return null; }
      })(),
      coverCaption: null,
      // The photos the rep tapped onto this estimate. The screen, the printed quote and the shared link already
      // carried them; the downloaded PDF left them out (2026-12-22).
      photos: (Array.isArray(meta.photos) ? meta.photos : []).filter((p) => p && /^https:/i.test(String(p.url || ''))).map((p) => ({ url: p.url })),
      // Body content
      summary,
      stats,
      ...(picked ? { lineTable: { qty: picked.show.qty, unit: picked.show.unit, amount: picked.amounts,
        rows: picked.rows.map((r) => ({ desc: (_ef && _ef.scopeLineName) ? _ef.scopeLineName(estimate, r.desc) : r.desc, qty: r.qty || '', rate: r.rate || '', amount: r.amount || '', sum: r.k !== 'line' })) } } : {}),
      tierList,
      totalPayLine,
      financeNote: (_payShown && _EF && _EF.financeNote) ? (_EF.financeNote() || null) : null,
      tiers: tierList ? true : false, // template gates on truthy
      linePricing,
      lines: (isSingleQuote || estimate.priceMode === 'per-sq') ? [] : (linePricing ? lines : scopeNames),
      subtotal: Number(estimate.subtotal || 0),
      tax:      Number(estimate.tax || 0),
      total:    Number(estimate.total || 0),
      // "Option 1 or Option 2": the same rows the on-screen quote prints.
      options: (_EF && _EF.optionRows && !linePricing) ? _EF.optionRows(estimate, !!tierList) : null,
      // Add-ons accepted online with a per-square package: the same rows the on-screen quote prints.
      ...((_EF && _EF.packagePriceRows && _EF.packagePriceRows(estimate)) ? { priceRows: _EF.packagePriceRows(estimate), priceNote: tierList ? _EF.PACKAGE_PRICE_NOTE : null } : {}),
      // Subtotal + Tax never foots to Total by itself: the engine rounds the
      // total to the nearest $25 (either way) and lifts it to the shop
      // minimum. Print the difference as its own row so the ladder adds up.
      ...(() => {
        // In cents from the printed (cent-rounded) figures, so the rows foot as shown.
        const diff = (Math.round((Number(estimate.total || 0)) * 100) - Math.round((Number(estimate.subtotal || 0)) * 100) - Math.round((Number(estimate.tax || 0)) * 100)) / 100;
        if (!diff) return { rounding: 0 };
        return {
          rounding: diff,
          roundingLabel: (estimate.minJobApplied && diff > 0) ? 'Minimum job charge adjustment' : 'Rounding',
          roundingSign: diff < 0 ? '−' : '',
          roundingAbs: Math.abs(diff),
        };
      })(),
      terms: {
        validityDays: _vt.days,
        validUntil:   validUntilFmt,
        deposit:      depositTerms,
        scheduleNote: 'Typical start: 2-4 weeks from signed contract.',
        // GBB audit, 2026-09-09: was '10 years labor minimum' — did not match
        // this same document's own tier-list bullets above (which said 10/15/
        // Lifetime). Each tier states its own written labor years, stated
        // per-tier in tierList above.
        // A job-type estimate prints its own sentence instead, or nothing at
        // all when the job carries no workmanship warranty (estimate.hbs
        // drops the row on a falsy value) — 2026-09-25.
        // The NBD Pledge line is Joe's Dec 25 2026 sentence (ESTIMATE_WARRANTY,
        // never a "lifetime warranty"); the written labor warranty is by
        // package (1–20 years, TIER_LABOR_YEARS). Another company's estimate
        // never prints the Pledge: its own per-option sentences
        // (shown above) or no row; the manufacturer warranty follows the
        // package chosen plus any extended manufacturer warranty sold.
        warranty:     jobWarranty === null
          ? (function () {
            var TR = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
            if (TR && typeof TR.isPlatformTenant === 'function' && TR.isPlatformTenant() === false) {
              var own = (typeof TR.ownWarrantyText === 'function' && typeof TR.tierOrder === 'function')
                && TR.tierOrder().some(function (t) { return !!TR.ownWarrantyText(t); });
              return own ? 'Workmanship warranty as stated for each option above; manufacturer warranty per the package you choose' : null;
            }
            var _pc = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
            return 'NBD Pledge: ' + ((_pc && _pc.ESTIMATE_WARRANTY) || 'Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate.')
              + ' Written labor warranty by package — 1 to 20 years; length and transferability for each option above. Manufacturer warranty: per the package you choose, plus any extended manufacturer warranty sold on this job';
          })()
          : (jobWarranty || null),
      },
      // Scope standard (TAMKO summit, 2026-12-09): one-line scope + Customer Total,
      // what is / is not included, change orders. The SAME data the on-screen
      // formatters print (EstimateFinalization.scopeData), so the PDF cannot drift
      // from the preview. null for a Job Template estimate or without the module.
      scope: (function () {
        const ef = window.EstimateFinalization;
        const d = (ef && typeof ef.scopeData === 'function') ? ef.scopeData(estimate, meta) : null;
        return d ? Object.assign({}, d, { customerTotal: _fmtTotal(estimate.total) }) : null;
      })(),
      notes: null,
      ...(meta.coverNote ? { coverNote: meta.coverNote } : {}),   // the approved cover note; no note, no key
    };
  }

  // The saved rows for an estimate (classic row shape + the B-8 split). Shared
  // by _buildSavePayload and _tierBuildsFor, so a tier's stored build carries
  // rows exactly as a save at that tier would write them. PURE on (estimate,
  // state): `state` is the builder state passed in (it shadows the module's,
  // as in _buildSavePayload) — its scope holds the per-line overrides.
  // The fixed customer price a row was quoted at (2026-12-14: company prices).
  // Written only for a line that had one, so other rows keep their shape; the
  // rehydrate below pins the reopened line to it. Mirrors job-templates.js
  // fixedRetailTagOf.
  function _fixedRetailTagOf(line) {
    const v = line ? line.fixedRetail : null;
    return (v != null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0) ? Object.assign({ fixedRetail: Number(v) }, line.inRepair ? { inRepair: line.inRepair } : {}) : {};
  }

  function _savedRowsOf(estimate, state) {
    const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
    const keys = _lineKeys(estimate.lines);
    return (estimate.lines || []).map((line, i) => {
      const own = _entryOf(keys[i], state.scope);
      const mk = (num(estimate.materialMarkupPct) != null ? num(estimate.materialMarkupPct) : 0.25);
      const matT = Number(line.materialTotal) || 0;
      const labT = Number(line.laborTotal) || 0;
      const retailTotal = Math.round(((line.retailTotal != null)
        ? Number(line.retailTotal)
        : ((matT === 0 && labT === 0)
            ? (Number(line.lineTotal) || 0)              // pass-through: face value
            : matT * (1 + mk) + labT)) * 100) / 100;
      const retailPerUnit = (line.retailPerUnit != null)
        ? Number(line.retailPerUnit)
        : (Number(line.materialCostPerUnit) || 0) * (1 + mk) + (Number(line.laborCostPerUnit) || 0);
      // An upgrade row keeps its tag (stage 2, 2026-09-25) so the next
      // reopen restores it as an upgrade, not as an unknown catalog code.
      return Object.assign({
      code:   line.code,
      desc:   line.name,
      qty:    (line.quantity || 0).toFixed(2) + (line.unit || ''),
      rate:   '$' + retailPerUnit.toFixed(2),
      total:  retailTotal,
      retailTotal: retailTotal,
      // B-8 reconstruction fields:
      quantity:            num(line.quantity),
      unit:                line.unit || '',
      category:            line.category || '',
      materialTotal:       num(line.materialTotal),
      laborTotal:          num(line.laborTotal),
      materialCostPerUnit: num(line.materialCostPerUnit),
      laborCostPerUnit:    num(line.laborCostPerUnit),
      unitPrice:           num(line.unitPrice),
      // Persist a manual per-line qty override so reopen doesn't wipe it (the
      // override lives in state.scope[].overrides.qty; without this the saved
      // qty re-resolves from measurements on the first post-reopen edit).
      qtyOverride:         (own?.overrides?.qty ?? null),
      // Per-line rep note — annotation printed under the line on documents.
      note:                (own?.overrides?.note ?? null),
      }, _upgradeTagsOf(line), _memberDiscountTagOf(line), _fixedRetailTagOf(line));
    });
  }

  // Per-tier rows for a LINE-ITEM estimate (review R6-2-3 / R6-2-4, Jo
  // 2026-10-07). A line-item estimate's rows are priced at the rep's tier, so
  // a homeowner who accepts another tier in the deal room can only be billed
  // that tier if the rows can be REBUILT at it. At save, each other tier the
  // deal room could offer (triTierTotals — the same numbers the cards show) is
  // built here by the same engine and stored as estimates/{id}.tierRows:
  //   { v: 1, basis: { tier, totalCents, rowsKey }, tiers: { <tier>: build } }
  // The server reads them (functions/deal-accepted-tier.js tier-build block):
  // the deal room offers only the built tiers, and the customer page's "Use
  // it" rebuilds from one. basis ties the builds to THIS save: any later edit
  // of the rows or total leaves them stale. Not stored (null) for per-SQ
  // (prices{} already prices every tier), insurance (one package), a scope
  // that prices the same at every tier, or a tier the shingle lock forbids
  // for this scope (Beyond = TAMKO HailGuard only; Economy never a 3-tab).
  function _tierRowsKey(rows) {
    return (Array.isArray(rows) ? rows : []).map(function (r) {
      var v = r && (r.retailTotal != null ? r.retailTotal : r.total);
      return String((r && r.code) || '') + ':' + Math.round(Number(v || 0) * 100);
    }).join('|');
  }
  // Is this the live builder state? (_buildSavePayload is pure on its state
  // argument; the tier builds re-price the LIVE builder, so a test seam's
  // detached state gets none.)
  function _isLiveState(st) { return st === state; }
  function _tierBuildsFor(estimate) {
    if (!estimate) return null;
    if (estimate.priceMode === 'per-sq') return null;
    if (estimate.prices && Object.keys(estimate.prices).some((k) => Number(estimate.prices[k]) > 0)) return null;
    if (state.jobMode === 'insurance') return null;
    const cur = String(estimate.tier || state.tier || '').toLowerCase();
    if (!cur || !(Number(estimate.total) > 0)) return null;
    const offered = triTierTotals(estimate);
    if (typeof offered[cur] !== 'number') return null;
    const others = _v2Tiers().filter((t) => t !== cur && typeof offered[t] === 'number' && offered[t] > 0);
    if (!others.length) return null;
    const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const scopeItems = _v2ScopeItems();
    const tiers = {};
    const orig = state.tier;
    const origScope = state.scope;
    try {
      others.forEach((t) => {
        if (cfg && typeof cfg.checkTierShingles === 'function' && !cfg.checkTierShingles(t, scopeItems).ok) return;
        const tierScope = _v2ScopeForTier(origScope, t);
        state.scope = tierScope;
        state.tier = t;
        const e = getCurrentEstimate();
        state.tier = orig;
        state.scope = origScope;
        if (!e || Math.round(Number(e.total) * 100) !== Math.round(Number(offered[t]) * 100)) return;
        const rows = _savedRowsOf(e, tierScope === origScope ? state : Object.assign({}, state, { scope: tierScope }));
        if (!rows.length) return;
        tiers[t] = {
          rows,
          grandTotal:        e.total,
          subtotal:          num(e.subtotal),
          tax:               num(e.tax),
          taxRate:           num(e.taxRate),
          minJobApplied:     !!e.minJobApplied,
          materialMarkupPct: num(e.materialMarkupPct),
          retailBeforeOHP:   num(e.retailBeforeOHP),
          overhead:          num(e.overhead),
          overheadPct:       num(e.overheadPct),
          profit:            num(e.profit),
          profitPct:         num(e.profitPct),
          materialCost:      num(e.materialCost),
          laborCost:         num(e.laborCost),
          internal:          e.internal || null,
          memberDiscount:    e.memberDiscount ? Object.assign({}, e.memberDiscount) : null,
        };
      });
    } finally {
      state.tier = orig;
      state.scope = origScope;
    }
    if (!Object.keys(tiers).length) return null;
    return {
      v: 1,
      basis: { tier: cur, totalCents: Math.round(Number(estimate.total) * 100), rowsKey: _tierRowsKey(_savedRowsOf(estimate, state)) },
      tiers,
    };
  }

  // ─── Firestore save payload (extracted so it can be unit-tested) ───
  // Matches the classic builder's data shape so the estimates list + customer
  // timeline pick up V2 estimates. PURE: depends only on (estimate, state).
  function _buildSavePayload(estimate, state) {
    const ctx = estimate.context || {};
    // Estimate name: typed name if any, else synthesize from customer + tier.
    const existingName = (state.estimateName || '').trim();
    const fallbackName = (state.customer.address || '').trim()
      || (state.customer.name ? state.customer.name.trim() + ' estimate' : '')
      || 'V2 Estimate ' + new Date().toLocaleDateString();
    const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
    const out = Object.assign({
      // Identity
      name:             existingName || fallbackName,
      estimateNumber:   state.estimateNumber || null,
      builder:          'v2',
      estimateVersion:  'v2',
      method:           estimate.method || 'line-item',
      tier:             estimate.tier || state.tier,
      mode:             estimate.mode || state.jobMode,
      // Customer association. state.leadId is set only on the REOPEN path
      // (loading an existing doc); a brand-new estimate opened from a customer
      // card links via prefillFromLead → state.customer.leadId. Fall back to it
      // so a fresh estimate isn't saved orphaned (leadId:null) — which would
      // hide it from the customer page and skip the lead jobValue/primaryEstimate
      // stamp-back (that block is gated on data.leadId).
      leadId:           state.leadId || (state.customer && state.customer.leadId) || null,
      addr:             state.customer.address || '',
      owner:            state.customer.name || '',
      // What the papers read. When the option in the total has a warranty of its own, the
      // estimate's boxes are kept beside it, for the other options and a reopen.
      workmanshipYears: estimate.workmanshipYears != null ? Number(estimate.workmanshipYears) : null,
      workmanshipText:  estimate.workmanshipText || null,
      workmanshipBase:  Object.keys(_ownWarranty(_optionLines().picked)).length ? _ownWarranty(state) : null,
      // Contact the estimate was written for (phone audit 2026-09-25,
      // estimate#8). Only name + address were persisted, so a reopen blanked
      // email + phone: the regenerated Retail Quote printed "—" for both and
      // Send for Signature refused ("Customer name + email required") on an
      // estimate already linked to a lead with an email. Same key names
      // invoice-pipeline.js already reads off an estimate (est.customerEmail /
      // est.customerPhone, with the lead as fallback).
      customerEmail:    _emailForSave(state.customer.email),
      customerPhone:    String(state.customer.phone || '').trim(),
      // Photo embeds: the selected photos ride the saved doc so every
      // downstream surface (preview sheet, homeowner share view, doc
      // regeneration on reopen) sees the same set.
      photos:           (state.photos || []).map(p => ({ id: p.id || null, url: p.url })),
      // FU-1: persist insurance claim info (carrier/deductible/adjuster/…) so a
      // reopened insurance estimate restores its claim header instead of "—".
      // Sanitized to plain values; undefined → null (Firestore-safe).
      claim: (state.claim && (state.claim.carrier || state.claim.number || state.claim.adjuster
        || state.claim.dateOfLoss || state.claim.deductible != null || state.claim.acv != null))
        ? {
            carrier:             state.claim.carrier || '',
            number:              state.claim.number || '',
            adjuster:            state.claim.adjuster || '',
            dateOfLoss:          state.claim.dateOfLoss || '',
            deductible:          num(state.claim.deductible),   // num() → null on non-finite (never NaN)
            acv:                 num(state.claim.acv),
            recoverableDepreciation: num(state.claim.recoverableDepreciation),
            policyNumber:        state.claim.policyNumber || '',
          }
        : null,
      // Measurements (echoed so the estimate list can show them)
      raw:              Math.round(ctx.rawSqft || 0),
      reportSqft:       Math.round(Number(state.measurements.reportSqft) || 0),
      adj:              Math.round(ctx.adjustedSqft || 0),
      sq:               Number((ctx.sq || 0).toFixed(2)),
      wf:               ctx.waste || 1.17,
      // `|| 6`, the default buildPerSqInput PRICES a blank pitch at (finding 12,
      // 2026-11-14). `|| 8` saved a blank as 8/12, and the reopen's first edit
      // added the steep adder to a roof never priced steep. The line-item
      // engine prices 0 and 6 alike (its only pitch rule is the >= 8 adder).
      pl:               String(state.measurements.pitch || 6) + '/12',
      ridge:            ctx.ridgeLf || 0,
      eave:             ctx.eaveLf || 0,
      hip:              ctx.hipLf || 0,
      pipes:            ctx.pipes || 0,
      // Complexity + add-on measurement inputs (sourced from state.measurements,
      // NOT echoed in ctx). These drive the per-SQ adders (stories/access/cut-up),
      // formula-driven line quantities (rake/valley/wall LF, chimneys/skylights),
      // tear-off layers, deck-replace %, flashing, and the tax/permit jurisdiction.
      // Persisting them was MISSING → reopen reset them to defaults and the first
      // edit silently dropped the adders, corrupting the saved customer price (the
      // V2 recurrence of the classic 'Edit-on-Classic corrupted totals' bug; see
      // estimates.js:800-826 where the classic builder was fixed for this).
      county:           state.county || null,
      stories:          num(state.measurements.stories),
      accessLevel:      state.measurements.accessLevel || 'standard',
      cutUpRoof:        !!state.measurements.cutUpRoof,
      tearOffLayers:    num(state.measurements.tearOffLayers),
      deckReplacePct:   num(state.measurements.deckReplacePct),
      rakeLf:           num(state.measurements.rakeLf),
      valleyLf:         num(state.measurements.valleyLf),
      wallLf:           num(state.measurements.wallLf),
      eaveOverhangIn:   num(state.measurements.eaveOverhangIn),
      reportWaste:      Number(state.measurements.reportWaste) || 0,
      chimneys:         num(state.measurements.chimneys),
      skylights:        num(state.measurements.skylights),
      hasChimneyFlash:  !!state.measurements.hasChimneyFlash,
      chimneyLarge:     state.measurements.chimneyLarge === true,
      smallBuilding:    state.measurements.smallBuilding === true,
      // 0 = saved before the house minimum (2026-12-27): it stays at its own squares.
      minSqRule:        state.measurements.minSqRule === 0 ? 0 : 1,
      // 0 = a package saved before decking was billed on top (2026-12-28).
      deckRule:         state.measurements.deckRule === 0 ? 0 : 1,
      hasSkylightFlash: !!state.measurements.hasSkylightFlash,
      valleyMetalLf:    num(state.measurements.valleyMetalLf),
      guttersLf:        num(state.measurements.guttersLf),
      qtyRules:         Number(state.measurements.qtyRules) || window.EstimateLogic.QTY_RULES,
      // Height and pitch labor this roof does not need today: kept so a pitch
      // changed after a reopen still brings the charge in.
      autoCodes:        (state.scope || []).filter(s => s.auto).map(s => s.code),
      // Line items in the classic builder's shape (code/desc/qty/rate/total),
      // PLUS the per-line material/labor split + units so a reopened estimate
      // can reconstruct B-8 retail line pricing without re-resolving the
      // catalog. The extra fields are additive — classic reopen ignores them.
      // rate/total carry the RETAIL price — the classic-row contract is
      // customer-facing (portal, classic views, and invoice items all print
      // these verbatim). Writing the raw cost basis here leaked the margin to
      // the homeowner/adjuster (money-math sweep 2026-07-18); the cost lives
      // only in the *CostPerUnit/*Total split fields below.
      rows: _savedRowsOf(estimate, state),
      // Totals — grandTotal is the canonical customer total: the selected
      // per-SQ tier price for per-SQ estimates, the scope total for line-item.
      grandTotal:       estimate.total,
      // Persisted so a reopen (_reconstructEstimateFromSaved) knows whether
      // the job-minimum floor produced this total — without it, reopening a
      // floored small-repair estimate hardcoded minJobApplied:false and
      // estimate-finalization.js's "Minimum Job Charge Adjustment" summary
      // row (gated on this flag) silently disappeared, so the regenerated
      // scope's subtotal + tax no longer summed to the printed total.
      minJobApplied:    !!estimate.minJobApplied,
      // The estimate's own minimum job charge (state.minJobCharge: a preset /
      // job template floor, null = none set), so a reopen re-prices with THIS
      // floor, not whatever the last session left in memory (finding 2,
      // 2026-11-14). With none set but a floor APPLIED (the shop's Settings
      // repair minimum, or the per-SQ roof minimum), the applied floor is
      // saved, so a later Settings change can't move this price. null is
      // written, not omitted: a missing key marks a doc saved before this
      // field (see _savedMinJobCharge).
      minJobCharge:     (state.minJobCharge != null) ? num(state.minJobCharge)
        : ((estimate.minJobApplied && Number(estimate.minJobCharge) > 0) ? Number(estimate.minJobCharge) : null),
      prices:           estimate.prices || null,           // {good,better,best} per-SQ tier prices (classic shape, close-board.js reads this)
      // Always written: null clears it, because the edit save merges top-level keys.
      roofMin:          (estimate.priceMode === 'per-sq' && estimate.roofMin) || null,
      deckIn:           (estimate.priceMode === 'per-sq' && estimate.deckIn) || null,
      selectedTier:     estimate.tier || state.tier,
      priceMode:        estimate.priceMode || state.mode,   // 'per-sq' | 'line-item' — tells consumers which model set grandTotal
      // The other tiers' rows, so the deal room may offer them and "Use it"
      // can rebuild at one (R6-2-3 / R6-2-4). Always written: null clears a
      // stale set, because the edit save merges top-level keys.
      tierRows:         _isLiveState(state) ? _tierBuildsFor(estimate) : null,
      internalLineItemTotal: (estimate.internalLineItemTotal != null ? estimate.internalLineItemTotal : null), // cost basis for per-SQ estimates
      // Deposit (2026-09-25): deposit-rule.js's answer on the saved total.
      // `deposit` stays numeric for legacy readers; `depositPlan` is the
      // display plan the homeowner portal prints (the server cannot run the
      // rule). The invoice recomputes from the rule rather than trusting
      // either, so a doc saved under the old logic can't carry it forward.
      ...(() => {
        const plan = estimate.depositPlan || _depositPlanFor(estimate, state.claim, state.jobMode);
        const R = window.NBDDepositRule;
        return {
          deposit:     plan ? plan.depositCents / 100 : (estimate.deposit != null ? Number(estimate.deposit) : null),
          depositPlan: (plan && R) ? R.toStored(plan) : null,
        };
      })(),
      // Ohio ORC 4722.04 inputs (2026-10-11) — deposit-rule.js fromEstimate
      // re-reads these off the saved doc (invoice, contract, portal, deal).
      specialOrderAmount: (state.specialOrderAmount > 0) ? Number(state.specialOrderAmount) : null,
      constructionLoan:   state.constructionLoan === true,
      // CRM-046: the structured valid-through date the record shows and the
      // PDF prints (blank = 30 days from the save day, the PDF's own default).
      validThrough:       _v2ValidThrough(state && state.validThrough).ymd,
      // The picked roof details, or null: saved only where the quote prints them, because the signed contract prints
      // what is saved here (functions/esign-envelope.js, doc-preflight.js). Always written, because the edit save
      // merges top-level keys and a cleared pick has to clear.
      roofDetails:        _roofDetailsPrint(estimate) ? _roofDetailsOf(state) : null,
      // What the homeowner sees on each line, or null: every paper as it always printed. Kept only on an estimate
      // whose lines print (never a package price or an insurance job). Always written, so clearing it clears it.
      lineView:           _lineViewPicks(state) ? window.NBDEstimateLineView.viewOf(_withLineView(estimate, state)) : null,
      // num(): Firestore refuses the whole save over one undefined field. null = no cost behind this estimate.
      materialCost:     num(estimate.materialCost),
      laborCost:        num(estimate.laborCost),
      subtotal:         num(estimate.subtotal),
      tax:              num(estimate.tax),
      taxRate:          num(estimate.taxRate),
      // B-8 retail-scope reconstruction: persist the markup + the O&P ladder
      // inputs so a round-tripped insurance estimate's formatInsuranceScope
      // reconciles instead of silently defaulting materialMarkupPct to 0.25.
      materialMarkupPct: num(estimate.materialMarkupPct),
      retailBeforeOHP:   num(estimate.retailBeforeOHP),
      overhead:          num(estimate.overhead),
      overheadPct:       num(estimate.overheadPct),
      profit:            num(estimate.profit),
      profitPct:         num(estimate.profitPct),
      // The tax / O&P line choices (2026-12-17). Always written, false
      // included, because the edit save merges top-level keys.
      ohpInPrices:       state.ohpInPrices === true,
      ohpInPricesAmount: (estimate.ohpInPrices === true) ? num(estimate.ohpInPricesAmount) : null,
      noSalesTax:        state.noSalesTax === true,
      ...(typeof state.permitNeeded === 'boolean' ? { permitNeeded: state.permitNeeded } : {}),
      // Internal margin view
      internal:         estimate.internal || null,
      // Timestamp handled by _saveEstimate (serverTimestamp)
    }, _savedJobTypeFields(estimate), _savedUpgradeFields(estimate, state), {
      // Roof Care Plan (2026-10-05): the kind of work, and the member discount
      // in cents when it is on this estimate (null = not applied).
      workKind:       state.workKind || null,
      memberDiscount: estimate.memberDiscount ? Object.assign({}, estimate.memberDiscount) : null,
      // Margin floor: the private under-floor confirm, or null. Internal only.
      floorConfirm: (state.floorConfirm && typeof state.floorConfirm === 'object') ? Object.assign({}, state.floorConfirm) : null,
      // Who does the work (internal): null until the owner has picked.
      crewPlan: (state.crewPlan && state.crewPlan.kind && window.NBDMarginFloor && window.NBDMarginFloor.crewPlan) ? window.NBDMarginFloor.crewPlan(state.crewPlan) : null,
      floorMarkupPct: _floorPctOrNull(state.floorMarkupPct),
      floorProfitPct: _floorPctOrNull(state.floorProfitPct),
      floorPerSq: _floorPerSqOrNull(state.floorPerSq),
      // J-021 (2026-12-14): optional add-ons (not in grandTotal) and this
      // estimate's O&P opt-out (null = the shop's usual pricing).
      optionalLines: (state.optionalLines || []).filter((o) => o && o.code)
        .map((o) => Object.assign({ code: String(o.code), desc: String(o.desc || ''), amount: Number(o.amount) || 0 }, o.option ? { option: o.option } : {}, o.optionName ? { optionName: String(o.optionName) } : {}, o.option ? _ownWarranty(o) : {})),
      // Options (2026-12-26): which line is the picked one, and every option with
      // the total it makes, for the papers. Always written: null clears old ones.
      optionPicked: (() => { const p = _optionLines().picked; return p ? Object.assign({ code: String(p.code), option: p.option, desc: String(p.desc || '') }, p.optionName ? { optionName: String(p.optionName) } : {}, _ownWarranty(p)) : null; })(),
      quoteOptions: estimate.quoteOptions || null,
      // What the flat-price lines cost the company. Internal, like the cost split
      // on the rows: kept off the rows themselves, so nothing that prints a line has it.
      lineCosts: (state.passThru || []).concat(state.optionalLines || []).filter((p) => p && p.code && p.cost > 0)
        .map((p) => ({ code: String(p.code), cost: Number(p.cost) })),
      optionalCents: Number.isSafeInteger(estimate.optionalCents) ? estimate.optionalCents : 0,
      ohpOn: state.ohpOn === true ? true : (state.ohpOn === false ? false : null),
    });
    // The approved cover note, tied to this price and scope (`v`, so the shared estimate page shows it on no other).
    // The key is written only for a note, or to take a saved one off; one that went out is left as it went.
    if (_isLiveState(state) && !state._coverSent) {
      const text = _coverNoteText(estimate), R = window.NBDCustomerEstimateRows;
      if (text) out.coverNote = Object.assign({}, state.coverNote, { v: (R && R.pricedFingerprint) ? R.pricedFingerprint(out) : '' });
      else if (state._coverSaved) out.coverNote = null;
    }
    return out;
  }

  // The estimate-level upgrade fields a re-save must carry (stage 2,
  // 2026-09-25), in the shape NBDUpgrades.applyToEstimate first wrote them.
  // Written whenever this estimate has or HAD upgrades: updateDoc merges
  // top-level keys, so removing the last upgrade here must write
  // upgradeCents 0 / upgrades [] rather than leave the old figures behind.
  // The offered / chosen / declined log is history and rides unchanged.
  function _savedUpgradeFields(estimate, state) {
    const lines = (estimate.lines || []).filter((l) => l && l.upgrade === true);
    if (!lines.length && !(state.upgrades && state.upgrades.length) && !state.upgradeLog) return {};
    const logged = {};
    ((state.upgradeLog && state.upgradeLog.items) || []).forEach((it) => { if (it && it.id) logged[it.id] = it; });
    const out = {
      upgradeCents: lines.reduce((s, l) => s + _upgradeRowCents(l), 0),
      upgradeTaxCents: lines.length
        ? (Number.isSafeInteger(estimate.upgradeTaxCents) ? estimate.upgradeTaxCents : null)
        : 0,
      upgrades: lines.map((l) => ({
        id: l.upgradeId || null,
        qty: Number(l.quantity) || null,
        unit: l.unit || null,
        unitCents: Number.isFinite(Number(l.unitPrice)) ? Math.round(Number(l.unitPrice) * 100) : null,
        retailCents: _upgradeRowCents(l),
        priceSource: (logged[l.upgradeId] && logged[l.upgradeId].priceSource) || null,
      })),
      upgradeLibraryVersion: (lines[0] && lines[0].upgradeVersion) || null,
    };
    if (state.upgradeLog) {
      out.upgradeLog = JSON.parse(JSON.stringify(state.upgradeLog));
      // A chosen / required item this save does NOT carry (the rep removed
      // it, or it is out of the price — insurance, per-SQ, empty scope) is
      // logged "removed", keeping what it was, so the saved log never claims
      // a line the estimate lacks (review of #1763, 2026-09-25). Derived per
      // save from the untouched state.upgradeLog: bring the line back and the
      // next save logs it as it was.
      const onSave = {};
      lines.forEach((l) => { if (l.upgradeId) onSave[l.upgradeId] = true; });
      (out.upgradeLog.items || []).forEach((it) => {
        if (it && (it.status === 'chosen' || it.status === 'required') && !onSave[it.id]) {
          it.removedFrom = it.status;
          it.status = 'removed';
        }
      });
    }
    return out;
  }

  // The job-type fields a Job Template estimate edited here must keep on
  // re-save (2026-09-25). An update would merge-keep them anyway, but
  // "Save as copy" creates a NEW doc (until 2026-11-14 the second "Save
  // Again?" of a session did too), and that copy printed
  // roofing's lifetime warranty on a gutter job. `builder` stays 'v2' — this
  // builder did write it; sourceTemplates is what marks it a template job.
  function _savedJobTypeFields(estimate) {
    const f = _jobTypeFieldsOf(estimate);
    if (!f) return {};
    delete f.builder;
    return f;
  }

  // ─── 3B: reopen a saved V2 estimate ───────────────────────────────
  // Reconstruct a resolveEstimate-shaped object from a SAVED estimate doc, so
  // doc regeneration replays the exact saved numbers (B-8 retail honored).
  // Returns null for a pre-3A doc that lacks materialMarkupPct + per-line splits
  // — the caller then falls back to a live re-resolve from the rehydrated scope.
  function _reconstructEstimateFromSaved(doc) {
    if (!doc || !Array.isArray(doc.rows) || doc.materialMarkupPct == null) return null;
    const n = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
    const lines = doc.rows.filter((r) => r && r.code).map((r) => Object.assign({
      code: r.code, name: r.desc, category: r.category || '',
      quantity: n(r.quantity), unit: r.unit || '',
      materialCostPerUnit: Number(r.materialCostPerUnit) || 0,
      laborCostPerUnit: Number(r.laborCostPerUnit) || 0,
      materialTotal: n(r.materialTotal), laborTotal: n(r.laborTotal),
      unitPrice: n(r.unitPrice),
      // lineTotal is the engine's COST basis. Rebuild it from the persisted
      // split — post-sweep docs store the RETAIL price in r.total (customer-
      // facing classic-row contract), so reading r.total here would inflate
      // the cost on new docs. Pass-through rows (no split) keep face value.
      lineTotal: (r.materialTotal != null || r.laborTotal != null)
        ? (Number(r.materialTotal) || 0) + (Number(r.laborTotal) || 0)
        : Number(r.total) || 0,
      retailTotal: n(r.retailTotal),
      codeRefs: {},
      // A whole-job repair and the parts in it keep their price through a save with no edit (repair-prices.js).
    }, r.inRepair || /^JT .*-9001$/.test(r.code) ? _fixedRetailTagOf(r) : {}, _isUpgradeRow(r) ? Object.assign({
      // An upgrade row replays at its face unit price (a re-save would
      // otherwise rebuild its rate from the null cost split as $0.00) and
      // keeps its tag, so the re-saved row is still an upgrade on the next
      // reopen.
      retailPerUnit: n(r.unitPrice), source: 'upgrade',
    }, _upgradeTagsOf(Object.assign({}, r, { upgrade: true }))) : {}));
    // Job Template estimates: the replay carries the saved job type, so a
    // clean reopen's regenerated Retail Quote / PDF prints its workmanship
    // warranty (review 2026-09-25). Nothing is added for a V2/classic doc.
    return Object.assign({
      method: doc.method || 'line-item',
      mode: doc.mode || 'insurance',
      tier: doc.tier || 'better',
      // Echo the saved measurements so a re-save (_buildSavePayload reads
      // estimate.context) doesn't zero them out.
      context: {
        rawSqft: n(doc.raw), adjustedSqft: n(doc.adj), sq: n(doc.sq), waste: n(doc.wf),
        ridgeLf: n(doc.ridge), eaveLf: n(doc.eave), hipLf: n(doc.hip), pipes: n(doc.pipes),
      },
      lines,
      materialCost: n(doc.materialCost), laborCost: n(doc.laborCost),
      // hardCost = material + labor (cost basis). The internal-view format reads
      // estimate.hardCost directly; without it the reopened doc shows $0 there.
      hardCost: (doc.internal && doc.internal.hardCost != null)
        ? Number(doc.internal.hardCost)
        : ((doc.materialCost != null && doc.laborCost != null)
            ? Number(doc.materialCost) + Number(doc.laborCost) : null),
      // Margin floor: the fees passed through at face, from the saved rows.
      passThroughCost: _passThroughDollarsOfRows(doc.rows, doc.lineCosts),
      // materialRetail = materialCost × (1+markup); the internal-view format
      // reads it. Prefer deriving from retailBeforeOHP − laborCost when present.
      materialRetail: (doc.retailBeforeOHP != null && doc.laborCost != null)
        ? (Number(doc.retailBeforeOHP) - Number(doc.laborCost))
        : (doc.materialCost != null ? Number(doc.materialCost) * (1 + Number(doc.materialMarkupPct)) : null),
      materialMarkupPct: Number(doc.materialMarkupPct),
      retailBeforeOHP: n(doc.retailBeforeOHP),
      overhead: n(doc.overhead), overheadPct: n(doc.overheadPct),
      profit: n(doc.profit), profitPct: n(doc.profitPct),
      subtotal: n(doc.subtotal), tax: n(doc.tax), taxRate: n(doc.taxRate),
      // The O&P a doc carried in its line prices (Internal View; 2026-12-17).
      ohpInPrices: doc.ohpInPrices === true, ohpInPricesAmount: n(doc.ohpInPricesAmount),
      // Read the persisted flag rather than hardcoding false — a saved
      // estimate floored to the job minimum must reopen still knowing it,
      // or the "Minimum Job Charge Adjustment" row silently vanishes and
      // the regenerated scope stops summing to the stated total. Docs
      // saved before this field existed read undefined -> !! -> false,
      // which is the same behavior they always had (no regression).
      total: n(doc.grandTotal), minJobApplied: !!doc.minJobApplied,
      prices: doc.prices || null, selectedTier: doc.selectedTier || doc.tier,
      priceMode: doc.priceMode || 'line-item',
      roofMin: doc.roofMin || null,
      deckIn: doc.deckIn || null,
      deposit: n(doc.deposit),
      // Normalize the internal block so the formatter's marginPct.toFixed(1)
      // can't throw on a partial/legacy block (live 3A docs always carry it).
      internal: doc.internal
        ? Object.assign({ margin: null, marginPct: 0 }, doc.internal,
            { marginPct: Number((doc.internal || {}).marginPct) || 0 })
        : null,
    }, _jobTypeFieldsOf(doc) || {}, Array.isArray(doc.quoteOptions) ? { quoteOptions: doc.quoteOptions } : {},
    // The saved upgrade figures replay as saved (a clean re-save keeps them).
    doc.rows.some(_isUpgradeRow)
      ? { upgradeCents: n(doc.upgradeCents), upgradeTaxCents: n(doc.upgradeTaxCents) }
      : {});
  }

  // The minimum job charge a reopened estimate re-prices with (finding 2,
  // 2026-11-14). A doc that carries minJobCharge (saved since this fix, or
  // re-totalled by doc-preflight.js) gets it back, null included (= none set).
  // An older doc never stored it, so infer the conservative value — the one
  // that keeps the SAVED price from moving on an edit that changes nothing:
  //   • floored (minJobApplied) → its floor, which is the saved total less the
  //     pass-through fees that ride on top of the floor, plus a Roof Care Plan
  //     member discount taken off after it (doc-preflight.js reads a floored
  //     doc's total as its floor the same way). The floor is the all-in total
  //     (tax included: resolveEstimate floors total = subtotal + tax). Upgrade
  //     cents are NOT taken off: NBDUpgrades.totalsWithUpgrades re-applies
  //     the minimum to the whole job, so a still-floored total holds them;
  //   • not floored → null, a fresh builder's "none set" (its old floor, if
  //     any, is unknowable). One edge stays: an old PER-SQ doc priced under
  //     the shop's per-SQ roof minimum by a lower preset floor re-floors at
  //     that roof minimum on its first edit (the conservative choice, decided
  //     2026-11-14).
  // Never left as is: that would keep the previous session's value.
  function _savedMinJobCharge(doc, passThru) {
    if (doc.minJobCharge !== undefined) {
      const v = Number(doc.minJobCharge);
      return (doc.minJobCharge !== null && Number.isFinite(v)) ? v : null;
    }
    if (!doc.minJobApplied) return null;
    let cents = Math.round((Number(doc.grandTotal) || 0) * 100);
    (passThru || []).forEach((p) => { cents -= Math.round((Number(p.amount) || 0) * 100); });
    const off = doc.memberDiscount && Number(doc.memberDiscount.cents);
    if (Number.isSafeInteger(off) && off > 0) cents += off;
    return cents > 0 ? cents / 100 : null;
  }

  // Parse a saved pitch label ("8/12") back to the numeric rise (8).
  function _parsePitchRise(pl) {
    const m = /^(\d+(?:\.\d+)?)/.exec(String(pl || ''));
    return m ? Number(m[1]) : 6;
  }

  // Rehydrate the builder `state` from a saved V2 estimate doc (already loaded
  // into window._estimates by the list). Repopulates customer + measurements +
  // scope (catalog codes from rows) + mode/tier/county, and stashes the doc for
  // faithful replay. window._editingEstimateId is set so a re-save UPDATES the
  // same doc (via _saveEstimate) instead of creating a duplicate.
  function rehydrateFromSaved(estimateId) {
    const doc = (window._estimates || []).find((e) => e.id === estimateId);
    if (!doc) {
      if (typeof window.showToast === 'function') window.showToast('Estimate not found', 'error');
      return false;
    }
    state.discountWhatIfCents = null;   // a what-if belongs to the estimate being left
    state.estimateNumber = _numberOfDoc(doc);
    const _war = doc.workmanshipBase || doc;
    state.workmanshipYears = _war.workmanshipYears != null && _war.workmanshipYears !== '' ? Number(_war.workmanshipYears) : null;
    state.workmanshipText = String(_war.workmanshipText || '');
    _badYears = '';
    // Phone audit 2026-09-25 (estimate#8): phone + email were hard-coded ''
    // here, so every reopen blanked them — the Retail Quote printed "—" and
    // Send for Signature's lead-prefill fallback never ran (it keys on
    // state.customer.leadId, which this never set). Restore what the estimate
    // was saved with; a doc saved before customerEmail/customerPhone were
    // persisted falls back to its linked lead's contact on file.
    const lead = doc.leadId ? (window._leads || []).find(l => l && l.id === doc.leadId) : null;
    state.customer = {
      name: doc.owner || '', address: doc.addr || '',
      phone: doc.customerPhone || (lead && lead.phone) || '',
      email: doc.customerEmail || (lead && lead.email) || '',
      leadId: doc.leadId || null,
    };
    // FU-1: restore the persisted insurance claim (else the reopened scope's
    // claim header shows "—"). Fall back to the neutral default for old docs.
    state.claim = doc.claim
      ? {
          carrier: doc.claim.carrier || '', number: doc.claim.number || '',
          adjuster: doc.claim.adjuster || '', dateOfLoss: doc.claim.dateOfLoss || '',
          // null = not entered (no $2,500 placeholder since the deposit rule,
          // 2026-09-25 — see the state default). A doc saved BEFORE the rule
          // with exactly 2500 carries that placeholder, not a deductible
          // anyone entered (deposit-rule.js hasLegacyPlaceholderDeductible):
          // reopen it as not entered — prefillFromLead fills the lead's, and
          // the deposit line says it is missing — so a re-save can't launder
          // the placeholder into a confirmed "$2,500 deductible".
          deductible: (doc.claim.deductible == null ||
            (window.NBDDepositRule && window.NBDDepositRule.hasLegacyPlaceholderDeductible(doc)))
            ? null : Number(doc.claim.deductible),
          acv: (doc.claim.acv != null ? Number(doc.claim.acv) : null),
          recoverableDepreciation: (doc.claim.recoverableDepreciation != null ? Number(doc.claim.recoverableDepreciation) : null),
          policyNumber: doc.claim.policyNumber || '',
        }
      : { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' };
    state.estimateName = doc.name || '';
    state.specialOrderAmount = (Number(doc.specialOrderAmount) > 0) ? Number(doc.specialOrderAmount) : null;
    state.constructionLoan = doc.constructionLoan === true;
    state.validThrough = /^\d{4}-\d{2}-\d{2}$/.test(doc.validThrough || '') ? doc.validThrough : '';
    // An estimate saved before roof details reopens with none picked.
    state.roofDetails = _roofDetailsOf(doc) || { valley: '', boot: '', drip: '' };
    state._valleyMetalOff = null;
    state.coverNote = _cleanCoverNote(doc.coverNote);
    _coverNoteFromSaved(doc);
    // Saved without picks: its papers stay as they are, whatever the company starts new estimates with.
    state.lineView = (window.NBDEstimateLineView && window.NBDEstimateLineView.clean(doc.lineView)) || false;
    // The doc's tax / O&P line choices; a doc saved before them reopens off.
    state.ohpInPrices = doc.ohpInPrices === true;
    state.noSalesTax = doc.noSalesTax === true;
    state.permitNeeded = typeof doc.permitNeeded === 'boolean' ? doc.permitNeeded : null;
    state.leadId = doc.leadId || null;
    // Photo embeds: restore the saved selection + refresh the pick-from
    // grid for the linked lead.
    state.photos = Array.isArray(doc.photos) ? doc.photos.map(p => ({ id: p.id || null, url: p.url })) : [];
    loadLeadPhotos(true);
    state.jobMode = doc.mode || 'insurance';
    state.mode = (doc.priceMode === 'per-sq') ? 'per-sq' : 'line-item';
    state.modeForced = false;
    state.cashByLine = state.jobMode === 'cash' && state.mode === 'line-item';
    state.tier = doc.tier || doc.selectedTier || 'better';
    state.roofBrand = null;   // read off the saved shingle
    // A Job Template estimate keeps its job type (and so its workmanship
    // warranty) through this builder; null for a V2/classic doc.
    state.jobType = _jobTypeFieldsOf(doc);
    // Roof Care Plan: an estimate saved with the member discount was repair
    // work; otherwise whatever it was saved as.
    state.workKind = (doc.workKind === 'repair' || doc.workKind === 'replacement') ? doc.workKind
      : (doc.memberDiscount ? 'repair' : null);
    if (doc.county) state.county = doc.county;
    // Fully reset measurements to defaults + the doc's saved values, so a field
    // a PREVIOUS reopen/session set (stories, accessLevel, chimney flags, …)
    // that this doc doesn't carry can't bleed into the reopened estimate.
    state.measurements = _measurementsOf(doc);
    // Rebuild the scope from the saved catalog codes (skip pass-through/service
    // rows, which aren't catalog items). Quantities re-resolve from measurements.
    //
    // savedCost (2026-08-18): carry the cost basis the row was SAVED at. Without
    // it, reopening re-resolves every line from the LIVE catalog
    // (getCurrentEstimate → cat.find(code)), and because _reopenedClean flips
    // false on any measurement/county/tier edit while _editingEstimateId still
    // points at the same doc, the next save rewrites signed work at today's
    // catalog price. The catalog is a source of defaults for NEW lines, not a
    // re-pricer of work already quoted. Same failure this file already fixes for
    // pass-through fees immediately below — this is that fix applied to cost.
    // Only trusted when BOTH halves are finite: a partially-written legacy row
    // must fall through to the catalog rather than resolve at half its cost.
    state.presetExtras = null;
    state.scope = (doc.rows || [])
      .filter((r) => r && r.code && !/^SVC /.test(r.code) && r.source !== 'passthru' && !_isUpgradeRow(r) && !_isMemberDiscountLine(r))
      .map((r) => ({
        code: r.code,
        // A row saved with a fixed customer price (2026-12-14) keeps it too,
        // so a company price changed after the save never re-prices it.
        savedCost: _withSavedRetail(r, (Number.isFinite(Number(r.materialCostPerUnit))
                 && Number.isFinite(Number(r.laborCostPerUnit)))
          ? Object.assign({ materialCost: Number(r.materialCostPerUnit),
              laborCost:    Number(r.laborCostPerUnit) },
            // A garage's line (job-templates.js) shares its code with the house's: keep its name.
            / \(garage\)$/.test(String(r.desc || '')) ? { name: String(r.desc) } : {})
          : null),
        overrides: Object.assign(
          (r.qtyOverride != null ? { qty: Number(r.qtyOverride) } : {}),
          (r.note ? { note: String(r.note) } : {})
        ),
        // A job template's roof package line (JT PKG-<TIER>, #3543) is in no
        // catalog: getCurrentEstimate rebuilds it from the saved row at its
        // saved package price, or the first edit after reopening dropped it
        // and the estimate fell to $0 (its scope rows are included at $0).
        savedItem: _savedJtItem(r)
      }));
    (Array.isArray(doc.autoCodes) ? doc.autoCodes : []).forEach((c) => {
      const on = state.scope.find((s) => s.code === c);
      if (on) on.auto = true; else state.scope.push({ code: String(c), overrides: {}, auto: true });
    });
    // Repopulate pass-through fees (measurement report, e-sign, permit upcharge)
    // from the saved SVC/passthru rows — else the FIRST edit after reopen drops
    // them from the live re-resolve (getCurrentEstimate reads state.passThru)
    // and the next save loses the fee + understates grandTotal/deposit.
    const lineCosts = _lineCostMap(doc.lineCosts), picked = doc.optionPicked || {};
    const extras = (code) => (lineCosts[code] ? { cost: lineCosts[code] } : {});
    const _optionNameOf = (o) => Object.assign(o.optionName ? { optionName: String(o.optionName) } : {}, _ownWarranty(o));
    state.passThru = (doc.rows || [])
      .filter((r) => r && r.code && (/^SVC /.test(r.code) || r.source === 'passthru') && !_isUpgradeRow(r) && !_isMemberDiscountLine(r))
      .map((r) => Object.assign({ code: r.code, desc: r.desc,
        amount: Number(r.total) || Number(r.unitPrice) || 0,
        source: r.source || (/^SVC CUSTOM-\d+$/.test(r.code) ? 'custom' : 'passthru') }, extras(r.code),
      // The row says "Option 1: …"; the line itself keeps the rep's own words.
      picked.code === r.code && picked.option > 0 ? Object.assign({ option: picked.option, desc: picked.desc }, _optionNameOf(picked)) : {}));
    // J-021: optional add-ons and this estimate's O&P opt-out.
    state.optionalLines = (Array.isArray(doc.optionalLines) ? doc.optionalLines : [])
      .filter((o) => o && o.code && Number(o.amount) > 0)
      .map((o) => Object.assign({ code: String(o.code), desc: String(o.desc || ''), amount: Number(o.amount) }, o.option > 0 ? Object.assign({ option: o.option }, _optionNameOf(o)) : {}, extras(o.code)));
    state.ohpOn = (doc.ohpOn === true || doc.ohpOn === false) ? doc.ohpOn : null;
    // A doc that carries the older taxOn:false (a job template's quote) reopens with no tax.
    if (doc.taxOn === false && doc.noSalesTax !== true) state.noSalesTax = true;
    // The doc's own minimum job charge — never the previous session's
    // (finding 2, 2026-11-14). Read after state.passThru: an older doc infers
    // its floor from the saved total less those fees.
    state.minJobCharge = _savedMinJobCharge(doc, state.passThru);
    // The under-floor confirm belongs to the doc, never to the previous session.
    state.floorConfirm = (doc.floorConfirm && typeof doc.floorConfirm === 'object') ? Object.assign({}, doc.floorConfirm) : null;
    state.crewPlan = (doc.crewPlan && typeof doc.crewPlan === 'object') ? JSON.parse(JSON.stringify(doc.crewPlan)) : {};
    // The per-estimate floor raise, so an edit after reopening keeps it.
    state.floorMarkupPct = _floorPctOrNull(doc.floorMarkupPct);
    state.floorProfitPct = _floorPctOrNull(doc.floorProfitPct);
    state.floorPerSq = _floorPerSqOrNull(doc.floorPerSq);
    // Upgrade rows (stage 2, 2026-09-25): kept whole, out of the catalog
    // scope, and re-added after the engine by _applyUpgradeLines — the same
    // "restore it or the first edit drops it" fix as the fees above, plus tax.
    state.upgrades = (doc.rows || [])
      .filter(_isUpgradeRow)
      .map((r) => Object.assign(JSON.parse(JSON.stringify(r)), { upgrade: true }));
    state.upgradeLog = doc.upgradeLog ? JSON.parse(JSON.stringify(doc.upgradeLog)) : null;
    state._reopenedDoc = doc;
    state._reopenedClean = true;
    _stateFromSavedDoc = estimateId;           // next fresh open resets (see open())
    // Baseline for save()'s checks: signed / sent / changed elsewhere SINCE
    // this reopen (a reopen may re-price a signed estimate, R6-2-2).
    _lastSavedStamp = { id: estimateId, ms: _estimateStampMs(doc), lock: _lockOf(doc), leadId: doc.leadId || null };
    window._editingEstimateId = estimateId;   // _saveEstimate updates this doc
    window._v2SavedEstimateId = estimateId;    // sendForSignature scopes to it
    if (typeof syncCustomerInputs === 'function') syncCustomerInputs();
    // Push the rehydrated measurements into their DOM inputs too — otherwise the
    // left pane shows the PRIOR session's values and the rep's first edit writes
    // one key over a stale-DOM baseline (the rest stays wrong).
    if (typeof syncMeasurementInputs === 'function') syncMeasurementInputs();
    _lockUi(doc);
    return true;
  }

  // A signed estimate opens read only (flag estimateRecord, estimate-record.js); anything else opens as always.
  function _lockUi(doc) {
    const paint = () => { const r = window.NBDEstimateRecord; if (r && (!doc || window._v2SavedEstimateId === doc.id)) r.lockBuilder(doc); };
    const f = window.NBDFlags;
    if (window.NBDEstimateRecord || !doc || !f || !f.enabled || !f.enabled('estimateRecord') || !window.ScriptLoader) { paint(); return; }
    window.ScriptLoader.loadBundle('estimaterecord').then(paint);
  }

  // "Make a copy to change": what is on screen is a new, unsaved estimate from here, for the same customer.
  function startCopy() {
    window._editingEstimateId = null;
    window._v2SavedEstimateId = null;
    _lastSavedStamp = null;
    state.validThrough = '';
    state.floorConfirm = null;
    state.estimateNumber = '';
    if (state.estimateName) state.estimateName = String(state.estimateName).slice(0, 80) + ' (copy)';
    _clearSendUi();
    _applySaveCopyGate();
    syncCustomerInputs();
    render();
  }

  // Stamp per-line rep notes (state.scope[].overrides.note) onto resolved
  // lines as line.repNote so the document formatters can print them. Also
  // honors notes carried on replayed saved rows (line.note) when the scope
  // entry lacks one (belt-and-braces for reconstructed docs).
  function _stampLineNotes(estimate) {
    if (!estimate || !Array.isArray(estimate.lines)) return;
    const keys = _lineKeys(estimate.lines);
    estimate.lines.forEach((line, i) => {
      const e = _entryOf(keys[i]);
      const n = (e && e.overrides && e.overrides.note) || line.note || null;
      if (n) line.repNote = String(n);
    });
  }

  // The estimate to render/save RIGHT NOW: on a clean reopen of a 3A-capable
  // doc, replay the saved numbers faithfully; otherwise re-resolve live.
  function effectiveEstimate() {
    if (state._reopenedClean && state._reopenedDoc) {
      const replay = _reconstructEstimateFromSaved(state._reopenedDoc);
      // The replay carries the doc's SAVED deposit, which may predate the
      // deposit rule (2026-09-25) — re-stamp it from the rule + live claim.
      if (replay) {
        // The flat lines' costs as they stand now, so one typed since shows in the margin.
        replay.passThroughCost = _passThroughDollarsOfRows(state._reopenedDoc.rows, state.passThru);
        return _stampDeposit(_wordsAsTyped(replay));
      }
    }
    return getCurrentEstimate();
  }

  // Claim version (2026-12-17, game plan row 21): the like-kind scope priced
  // by line item, for insurance documentation — no upgrade rows and no
  // per-square package price. When the estimate already is that (a line-item
  // estimate with no upgrades, a clean reopen included) it is used as it is.
  // Otherwise the scope is re-resolved with the upgrades and the per-SQ
  // overlay set aside for this one call, and the builder is put back exactly
  // as it was: nothing is saved and the estimate on screen does not change.
  function claimVersionEstimate() {
    const eff = effectiveEstimate();
    if (eff && eff.priceMode !== 'per-sq' && !(eff.lines || []).some((l) => l && l.upgrade === true)) return eff;
    const keep = { mode: state.mode, upgrades: state.upgrades, clean: state._reopenedClean };
    try {
      state.mode = 'line-item';
      state.upgrades = [];
      state._reopenedClean = false;
      const est = getCurrentEstimate();
      return est ? _stampDeposit(est) : est;
    } finally {
      state.mode = keep.mode;
      state.upgrades = keep.upgrades;
      state._reopenedClean = keep.clean;
    }
  }

  // ═════════════════════════════════════════════════════════
  // Finalization — opens formatted estimate in new window
  // ═════════════════════════════════════════════════════════

  async function finalize(format) {
    // ── HYDRATION GATE (2026-09-06) ──────────────────────────────────────
    // EstimateFinalization's formatters are synchronous and derive the doc
    // prefix / seal from window._brand(), which company-profile.js:276 seeds
    // with the NBD DEFAULTS at parse time. Rendering before hydration stamps
    // the platform identity onto another tenant's estimate.
    //
    // Hydration did already happen on this path — but only as a side effect of
    // `await _v2EstNumber(...)` sitting inside the argument list, i.e. by
    // argument-evaluation order. That is an accident, not a guarantee: reorder
    // the object literal and the leak comes back silently. Gate explicitly.
    await _awaitBrandHydration();
    // Normalize format defensively — buttons pass 'insurance-scope' |
    // 'retail-quote' | 'internal-view', but older call sites also use
    // 'internal'. Map legacy aliases so the formatter + titleMap both
    // resolve correctly.
    const FORMAT_ALIASES = { internal: 'internal-view', retail: 'retail-quote', insurance: 'insurance-scope', single: 'single-quote', claim: 'claim-version' };
    format = FORMAT_ALIASES[format] || format;

    const toast = (msg, kind) => (typeof window.showToast === 'function')
      ? window.showToast(msg, kind || 'error')
      : console.warn('[V2 preview]', kind || 'info', msg);

    // The Internal View shows costs: the owner and a company admin only.
    if (format === 'internal-view' && !_canSeeCosts()) {
      toast('Only the owner or a company admin can open the Internal View.', 'warning');
      return;
    }
    const page = SCOPE_PAGES[format];
    if (page) {
      if (!_scopePageOn(page)) return;
      try { if (!page.api()) for (const f of page.files) await window.ScriptLoader.load(f); } catch (_) { /* said below */ }
      if (!page.api()) { toast('The ' + page.name + ' did not load. Check your connection and try again.', 'error'); return; }
    }
    // The company's own copies: no price reaches a customer on them.
    const inHouse = format === 'internal-view' || format === 'build-scope';
    // Margin floor: a customer-facing document is a price reaching a customer.
    // The Internal View and the build scope are not gated.
    if (!inHouse && !(await _floorGate(effectiveEstimate()))) return;

    // 3B: on a clean reopen of a 3A-capable doc this replays the saved numbers
    // (B-8 retail honored); otherwise it re-resolves live. The claim version
    // prints the like-kind scope instead (claimVersionEstimate, 2026-12-17);
    // the floor above is still checked on the estimate as priced.
    const parts = (window.EstimateFinalization || {}).docParts;
    const src = format === 'build-scope'
      ? _buildScopeSource(state._reopenedDoc, (parts && parts.quoteLead({ leadId: state.leadId, customer: state.customer })) || {}, effectiveEstimate(), !state._reopenedClean) : null;
    const estimate = src ? src.estimate : (format === 'claim-version' || format === 'plain-scope') ? claimVersionEstimate() : effectiveEstimate();
    if (!estimate) {
      toast('Add line items to the scope before generating a preview.', 'error');
      return;
    }
    // The build scope carries no price. A clean reopen saved without its
    // package prices builds the retail quote's cards live, so that stops too.
    const liveCards = format === 'retail-quote' && state.mode === 'per-sq' && state.jobMode !== 'insurance' && !estimate.prices;
    const ratesOff = format === 'build-scope' ? '' : _ratesStop(liveCards ? { perSqTiers: true } : estimate, true);
    if (ratesOff) { toast(ratesOff, 'error'); return; }
    if (!window.EstimateFinalization) {
      toast('Preview engine still loading — try again in a moment.', 'error');
      return;
    }
    // A Single Quote prints one price, so a note that names the packages would not fit it.
    const _noteOff = format === 'single-quote' && !!_coverNoteText(estimate) && _coverNoteFacts(estimate).packages.length > 1;
    if (_noteOff) toast('The cover note names your packages, so it is left off the Single Quote.', 'info');
    const meta = {
      customer: state.customer,
      claim: state.claim,
      // For each option card's own deposit (Ohio's 10% limit), as _depositPlanFor reads them.
      specialOrder: state.specialOrderAmount, constructionLoan: state.constructionLoan === true,
      // Measured roof area (rawSqft) for the scope standard's quantity line.
      measurements: state.measurements,
      // Roof details picked on this estimate (null = none, no lines).
      roofDetails: _roofDetailsOf(state),
      // The note a person approved for this estimate, or nothing at all (the customer copies print it).
      ...(_noteOff ? {} : _coverNoteText(estimate) ? { coverNote: _coverNoteText(estimate) } : {}),
      // Photo embeds: the selected photos render as a Photo Documentation
      // section in the customer-facing formats (estimate-finalization.js).
      photos: (state.photos || []).slice(),
      estimate: {
        number: await _estimateNumber(),
        date: _nbdTenantTodayYmd(), // the company's day, not UTC (evening = tomorrow) or the device's zone
        preparedBy: _v2PreparedBy()
      }
    };
    // CRM-046: one valid-through value for this print. A customer document
    // whose date has already passed is not sent out.
    meta.estimate.validThrough = _v2ValidThrough(state.validThrough, meta.estimate.date);
    // A signed estimate changed since keeps no roof size on the crew's copy (the crew sheet's rule).
    if (src) { meta.build = src.build; if (src.build.changed) meta.measurements = null; }
    const termProblem = inHouse ? '' : _v2TermProblem(meta.estimate.validThrough);
    if (termProblem) {
      toast(termProblem, 'warning');
      const vtEl = document.getElementById('v2validThrough');
      if (vtEl && typeof vtEl.focus === 'function') vtEl.focus();
      return;
    }
    // For retail quote, also pass tier comparison.
    // Line-item mode produces identical totals across tiers because
    // the scope items are fixed. To show real tier differentiation,
    // we use the EstimateBuilderV2 per-SQ calculator which applies
    // the flat $545/$595/$660 rates from locked spec — giving the
    // customer a meaningful good/better/best choice on the quote.
    // Per-SQ Good/Better/Best tier cards are shown ONLY for per-SQ
    // (cash / retail) estimates. Line-item / insurance estimates price off
    // the scope total, so showing per-SQ tier cards there would contradict
    // the headline (the V2-2 bug). Reuse the tiers getCurrentEstimate already
    // computed so the highlighted card == headline == saved grandTotal.
    if (format === 'retail-quote' && state.mode === 'per-sq' && state.jobMode !== 'insurance') {
      if (estimate.perSqTiers) {
        // Copy: `.recommended` is stamped below, and perSqTiers is the
        // estimate's cached object reused by later renders.
        meta.tiers = Object.assign({}, estimate.perSqTiers);
      } else if (state._reopenedClean && estimate.prices
                 && _v2Tiers().some(k => estimate.prices[k] != null && Number(estimate.prices[k]) > 0)) {
        // A clean reopen replays the saved doc, which keeps prices{} but not
        // perSqTiers. Rebuilding the cards live dropped the saved pass-through
        // fees and today's settings moved them, so the cards disagreed with the
        // saved headline (finding 11, 2026-11-14). The formatter reads only
        // .total per card.
        meta.tiers = {};
        _v2Tiers().forEach(k => {
          const v = Number(estimate.prices[k]);
          if (estimate.prices[k] != null && v > 0) meta.tiers[k] = { total: v };
        });
      } else if (window.EstimateBuilderV2 && typeof window.EstimateBuilderV2.calculateAllTiers === 'function') {
        meta.tiers = window.EstimateBuilderV2.calculateAllTiers(buildPerSqInput());
      } else {
        // Fallback to the (identical-per-tier) line-item calc if
        // the per-SQ engine is unavailable for some reason
        const cat = window.NBD_XACT_CATALOG;
        // Same saved-cost pin as getCurrentEstimate — this fallback also feeds
        // resolveEstimate, so without it the non-selected tier cards would price
        // a reopened estimate off today's catalog.
        const items = state.scope
          .map(s => { const f = _itemFor(cat, s); return f ? withSavedCost(f, s) : null; })
          .filter(Boolean);
        meta.tiers = {};
        _v2Tiers().forEach(t => { meta.tiers[t] = window.EstimateLogic.resolveEstimate(items, state.measurements, tierSettings(t)); });
      }
      // The lines as the homeowner sees them, when the rep picked (null: as always).
    if (format === 'retail-quote') meta.customerLines = _customerLinesOf(estimate);
    // Mark the rep's selected tier so the formatter highlights the matching
      // card by KEY (not float-equality on totals — see estimate-finalization.js).
      if (meta.tiers) meta.tiers.recommended = state.tier;
    }
    // Per-line rep notes ride to the formatters as line.repNote — the
    // resolver doesn't carry annotations, so stamp them from state here
    // (and from saved rows on a clean reopen, where state mirrors them).
    _stampLineNotes(estimate);
    // formatEstimate can throw if a required field in the catalog item
    // is malformed. Wrap so the user gets a real error instead of a
    // silent nothing — the single biggest reason "previews not showing"
    // is the call threw and the exception bubbled unnoticed.
    let result;
    try {
      result = page ? page.api().format(estimate, meta)
        : window.EstimateFinalization.formatEstimate(estimate, format, meta);
    } catch (e) {
      console.error('[V2 finalize] formatEstimate threw:', e);
      toast('Preview failed to render: ' + (e.message || 'unknown error'), 'error');
      return;
    }
    if (!result || typeof result.html !== 'string' || !result.html.length) {
      console.error('[V2 finalize] formatter returned no html', { format, result });
      toast('Preview formatter returned no document. Check console for details.', 'error');
      return;
    }

    // ─── D-3: try server-side Puppeteer render first ───
    // Routes through the new renderPdf callable so the estimate
    // comes out as a real vector PDF with the shared design system
    // (cover, brand band, social rail, tier comparison, etc.). The
    // legacy html2canvas path stays as a fallback for any case the
    // server rejects (transient error, missing template, etc.).
    // Not the Internal View (2026-12-22): the server template is the
    // homeowner's proposal, so its download carried an acceptance signature and
    // an Overhead & Profit row and no INTERNAL banner. It opens on-screen only.
    if (format === 'retail-quote' || format === 'single-quote') {
      try {
        // Pass the client HTML so the viewer previews it same-origin (renders,
        // never blocked); the server PDF becomes the Download. See nbd-doc-viewer.
        const ok = await _tryServerRenderEstimate(format, estimate, meta, result && result.html);
        if (ok) return;
      } catch (e) {
        console.warn('[V2 finalize] server render failed, falling back:', e && e.message || e);
      }
    }

    if (!inHouse) {
      const paper = format === 'insurance-scope' ? 'itemized' : (format === 'claim-version' || format === 'plain-scope') ? 'scope' : 'quote';
      if (!(await _estimateCheck(paper, estimate, result.html))) return;
    }

    // Route through the Universal Document Viewer so the user
    // can Save, Email, Print, or Download PDF without being
    // dumped into a blank popup with no way back.
    if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
      const titleMap = {
        'insurance-scope': 'Insurance Scope',
        'claim-version': 'Claim Version',
        // The Customer Total copy. Same title as the server path above; the button has not said "Retail Quote" since 2026-12-09.
        'retail-quote': 'Project Estimate',
        'single-quote': 'Quote',
        'internal-view': 'Internal Estimate View'
      };
      const titleSuffix = state.customer && state.customer.address
        ? ' — ' + state.customer.address
        : '';
      // Tenant-resolved prefix (fallback render path; the server path above is
      // the primary one and is prefixed the same way).
      // The formatter names the Itemized copy: an insurance scope only on an insurance job.
      const _docTitle = (result && result.title) || titleMap[format] || 'Estimate';
      const _estBase = _docTitle.replace(/\s+/g, '-')
        + '-' + new Date().toISOString().split('T')[0] + '.pdf';
      const _estName = window._tenantFileName ? await window._tenantFileName(_estBase) : _estBase;
      window.NBDDocViewer.open({
        html: result.html,
        title: _docTitle + titleSuffix,
        emailSubject: _insurerSubject(format, estimate, meta),
        filename: _estName,
        onSave: async () => {
          // Wire the doc viewer's "Save to Customer" button to
          // the same Firestore write the Save button in the
          // bottom-left corner of the builder uses.
          await save();
        },
        unsaved: _unsavedNow()
      });
    } else {
      // Fallback: original popup behavior if the viewer isn't loaded.
      // window.open returns null when blocked by a popup blocker —
      // tell the user explicitly instead of letting the click vanish.
      const w = window.EstimateFinalization.openInNewWindow(result);
      if (!w) {
        toast('Popup blocked by browser. Allow popups for this site to view previews.', 'error');
      }
    }
  }

  // ═════════════════════════════════════════════════════════
  // Save estimate to Firestore — wires to window._saveEstimate
  // (same function the classic builder uses, so V2 estimates
  // appear in the existing Estimates list + customer records)
  // ═════════════════════════════════════════════════════════

  // The three scopes written for the insurer carry the claim in their email's subject (claim-core.js), on an insurance
  // job only: the itemized copy of a cash job goes to the homeowner.
  function _insurerSubject(format, estimate, meta) {
    const parts = (window.EstimateFinalization || {}).docParts;
    if (['insurance-scope', 'claim-version', 'plain-scope'].indexOf(format) === -1 || !window.ClaimCore
        || !parts || !parts.isInsuranceJob(estimate, meta)) return '';
    const lead = parts.quoteLead({ leadId: state.leadId, customer: state.customer }) || {};
    return window.ClaimCore.emailSubject({ claimNumber: (state.claim && state.claim.number) || lead.claimNumber,
      address: (state.customer && state.customer.address) || lead.address }, 'scope of work');
  }

  // Resolves to the saved estimate id, or null when nothing was saved
  // (Send to homeowner / Sign on this phone need the id; the Save button
  // ignores it).
  //
  // Save Again UPDATES (Jo, 2026-11-14). _saveEstimate clears
  // _editingEstimateId after an update and a fresh estimate never had one, so
  // every save after the first used to CREATE another estimate on the
  // customer (and ask "Use this new estimate's $X instead?"). Now a save with
  // no edit id pins the estimate this builder last saved, the way Send for
  // Signature / Send to homeowner already did — unless it was signed or sent
  // for signature since (refused: Save as copy is the way to a new version),
  // changed on another device (asks first), or is gone (archived elsewhere:
  // saved as a new estimate, never onto the archived one). The checks read the
  // estimate FRESH (one getDoc), never the window._estimates cache, and a
  // failed read refuses. opts.resend: Send for Signature, which replaces the
  // envelope, may update an estimate that is out for signature.
  // opts.contactDone: the caller already put the typed contact on the customer.
  // A second tap while one save is running (a slow signal: the customer
  // question and write come before the estimate's own write) joins that save
  // and gets its estimate, never a second one (repair F1, 2026-12-11).
  let _saveRun = null;
  function save(opts) {
    if (_saveRun) return _saveRun;
    if (_copyBusy) return Promise.resolve(null);
    const btn = document.getElementById('v2saveBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    _saveRun = _saveOnce(opts || {}).finally(() => {
      _saveRun = null;
      // Nothing saved: the button is usable again. A saved one is left to
      // _saveInner, which shows "Saved" and frees it after two seconds.
      if (btn && !_savedIdOut) { btn.disabled = false; btn.textContent = '💾 Save Estimate to Customer'; }
    });
    return _saveRun;
  }
  // Why the last save was refused, in the words the rep was already shown. The
  // line under Send / Sign says it too (F7); cleared at the start of every save.
  let _saveWhy = '';
  function _notSaved(say) {
    if (_saveWhy) say(_saveWhy + ' Nothing was sent.', 'error', true);   // the toast came with the refusal
    else say('The estimate did not save — nothing was sent.', 'error');
  }
  // The refusal for an estimate with a line that has no price ('' = none), the
  // same test as the one Save makes (2026-12-13 gutter review, bug 4). Send for
  // Signature and the two deal-room buttons ask it before the customer card, so
  // a send that cannot be saved makes no customer and writes nothing to one.
  function _unpricedRefusal(estimate) {
    // The same three buttons stop when the company's rates were not read (2026-12-29).
    const ratesOff = _ratesStop(estimate, true);
    if (ratesOff) return ratesOff;
    const noPrice = ((estimate && estimate.lines) || []).filter(l => l && l.costUnset && !(Number(l.unitCost) > 0) && l.fixedRetail == null && Number(l.quantity != null ? l.quantity : l.qty) > 0);
    if (!noPrice.length) return '';
    return 'Not saved — ' + noPrice.length + ' item' + (noPrice.length === 1 ? ' has' : 's have') + ' no price: '
      + noPrice.map(l => l.name || l.code).join(', ') + '. Set it in your cost book or remove the line.';
  }
  async function _saveOnce(opts) {
    _savedIdOut = null;
    _saveWhy = '';
    _savedOwner = '';
    const pinned = await _pinSavedEstimate(opts);
    if (pinned === false) return null;
    try { await _saveInner(opts); }
    finally { if (pinned && window._editingEstimateId === pinned) window._editingEstimateId = null; }
    return _savedIdOut;
  }
  let _savedIdOut = null;
  // Whose the saved estimate is (its userId, read by _pinSavedEstimate at the start of the save); '' = not known.
  let _savedOwner = '';
  // The rules refuse a rep an update to a TEAMMATE's estimate; the same refusal on the rep's own estimate is a
  // session, role or App Check problem. Only a known, different owner is called a teammate's.
  function _isTeammatesEstimate() {
    const me = _userId();
    return typeof _savedOwner === 'string' && !!_savedOwner && !!me && _savedOwner !== me;
  }
  let _saveAsCopyOn = false;
  // { id, ms, lock, leadId }: the estimate this builder last saved, its
  // updatedAt, signing state (_lockOf) and customer then.
  let _lastSavedStamp = null;

  function _estimateStampMs(est) {
    if (!est) return null;
    // updatedAt present but null = a pending serverTimestamp: unknown, never
    // the older createdAt (which would read as "unchanged").
    const t = Object.prototype.hasOwnProperty.call(est, 'updatedAt') ? est.updatedAt : est.createdAt;
    if (t && typeof t.toMillis === 'function') return t.toMillis();
    if (t && Number.isFinite(Number(t.seconds))) return Number(t.seconds) * 1000;
    return null;
  }
  // 'signed' | 'out' (out for signature) | null.
  function _lockOf(est) {
    if (!est) return null;
    if (est.signatureStatus === 'signed' || (est.signedPrice && typeof est.signedPrice === 'object')) return 'signed';
    if (est.signatureStatus === 'sent' || est.signatureStatus === 'viewed') return 'out';
    return null;
  }
  // The estimate read fresh: { ok: true, est } (est null = no such estimate,
  // or archived) or { ok: false } (the read failed / Firestore not loaded).
  async function _readSavedEstimate(id) {
    if (!window.db || typeof window.doc !== 'function' || typeof window.getDoc !== 'function') return { ok: false };
    try {
      const snap = await window.getDoc(window.doc(window.db, 'estimates', id));
      if (!snap || !snap.exists()) return { ok: true, est: null };
      const est = Object.assign({ id }, snap.data());
      return { ok: true, est: est.deleted === true ? null : est };
    } catch (e) {
      console.warn('[EstimateV2UI] saved-estimate read failed:', e && (e.code || e.message));
      return { ok: false };
    }
  }
  async function _rememberSaved(id) {
    const r = await _readSavedEstimate(id);
    const est = (r.ok && r.est) || null;
    if (est) _coverNoteFromSaved(est);
    // Unread: ms null, so the next Save again asks rather than assume unchanged
    // (and leadId undefined: the moved-customer check has nothing to compare).
    _lastSavedStamp = { id, ms: est ? _estimateStampMs(est) : null, lock: _lockOf(est), leadId: est ? (est.leadId || null) : undefined };
  }
  const SAVE_AGAIN_SIGNED = 'The homeowner signed this estimate, so Save again won\'t change it. ' +
    'Use Save as copy to keep these changes as a new estimate.';
  const SAVE_AGAIN_OUT = 'This estimate is out for signature, so Save again won\'t change it: the homeowner is ' +
    'signing the version you sent. Tap Send for Signature to send this version, or Save as copy to keep it separate.';

  // → the pinned id (the caller clears it after the save), null (nothing to
  // pin: save as before), or false (refused; nothing written).
  const SAVE_AGAIN_UNREAD = 'Couldn\'t check the saved estimate just now (offline?), so nothing was saved. ' +
    'Try again in a moment, or use Save as copy.';
  const SAVE_AGAIN_MOVED = 'This estimate was moved to a different customer since you opened it, so nothing was saved. ' +
    'Open it again from the Estimates list, or use Save as copy.';
  const OUT_HOMEOWNER = 'This estimate is out for signature, so a homeowner link cannot be made for it. ' +
    'Use Send for Signature to send the signing request again.';
  const OUT_PHONE = 'This estimate is out for signature, so it cannot be signed here. ' +
    'Use Send for Signature to send the signing request again.';
  async function _pinSavedEstimate(opts) {
    const id = window._v2SavedEstimateId || null;
    const editing = window._editingEstimateId || null;
    // Nothing this builder saved or reopened: a new estimate. (Another flow's
    // edit id no longer skips these checks: _saveInner sets it aside.)
    if (!id) return null;
    const refuse = (msg) => {
      _saveWhy = msg;
      const el = document.getElementById('v2saveStatus');
      if (el) { el.textContent = msg; el.style.color = 'var(--red,#c53030)'; }
      if (typeof window.showToast === 'function') window.showToast(msg, 'warning');
      return false;
    };
    const read = await _readSavedEstimate(id);
    if (!read.ok) return refuse(SAVE_AGAIN_UNREAD);
    const est = read.est;
    _savedOwner = (est && typeof est.userId === 'string') ? est.userId : '';
    if (!est) {
      window._v2SavedEstimateId = null;
      if (editing === id) window._editingEstimateId = null;
      if (typeof window.showToast === 'function') {
        window.showToast('The estimate you saved is no longer there (archived?), so this was saved as a new estimate.', 'warning');
      }
      return null;
    }
    _coverNoteFromSaved(est);
    // Signed / sent for signature SINCE this builder saved it. An estimate that
    // already was when it was saved here came through a reopen, whose re-price
    // of a signed estimate is allowed (bills keep the signed price, R6-2-2) —
    // Save again keeps doing what that first save did.
    const lock = _lockOf(est);
    const mine = _lastSavedStamp && _lastSavedStamp.id === id ? _lastSavedStamp : null;
    // Assigned to a different customer (Estimates list, another device) since
    // this builder read it: saving the copy on screen would move it back, with
    // the old customer's name and contact on it (NC-05, 2026-12-10).
    if (mine && mine.leadId !== undefined && (est.leadId || null) !== mine.leadId) return refuse(SAVE_AGAIN_MOVED);
    if (lock && !(mine && mine.lock === lock) && !(lock === 'out' && opts.resend)) {
      // The Save button says "Save again"; the two buttons that save first say what to do instead.
      return refuse(lock === 'signed' ? SAVE_AGAIN_SIGNED : (_dealFrom === 'homeowner' ? OUT_HOMEOWNER : (_dealFrom === 'phone' ? OUT_PHONE : SAVE_AGAIN_OUT)));
    }
    const nowMs = _estimateStampMs(est);
    const changed = !!(mine && mine.ms != null && nowMs != null && nowMs > mine.ms);
    const unknown = !mine || mine.ms == null || nowMs == null;
    if (changed || unknown) {
      const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
      const go = await ask((changed
        ? 'This estimate was changed on another device since you saved it here.'
        : 'Couldn\'t confirm this estimate is unchanged since you saved it here.') +
        '\n\nSave over it? (Cancel, then use Save as copy to keep both.)');
      if (!go) {
        return refuse(changed
          ? 'Not saved: the estimate changed on another device. Use Save as copy to keep both.'
          : 'Not saved. Use Save as copy to keep both versions.');
      }
    }
    return id;
  }

  // "Save as copy" (Jo, 2026-11-14): a NEW estimate from what is on screen,
  // the original left as it is. After it, Save updates the copy.
  let _copyBusy = false;
  async function saveAsCopy() {
    if (_copyBusy || _saveRun) return null; // a double tap makes ONE copy; a save in flight is not raced
    _copyBusy = true;
    const copyBtn = document.getElementById('v2saveCopyBtn');
    if (copyBtn) copyBtn.disabled = true;
    try { return await _saveAsCopyInner(); }
    finally { _copyBusy = false; if (copyBtn) copyBtn.disabled = false; }
  }
  async function _saveAsCopyInner() {
    const prevEdit = window._editingEstimateId || null;
    const prevSaved = window._v2SavedEstimateId || null;
    window._editingEstimateId = null;
    window._v2SavedEstimateId = null;
    _savedIdOut = null;
    _saveAsCopyOn = true;
    // A copy never went out: its note is its own.
    const sentNote = state._coverSent, savedNote = state._coverSaved;
    state._coverSent = state._coverSaved = false;
    const number = state.estimateNumber;
    state.estimateNumber = '';
    try { await _saveInner(); }
    finally { _saveAsCopyOn = false; if (!_savedIdOut) { state._coverSent = sentNote; state._coverSaved = savedNote; state.estimateNumber = number; } }
    if (!_savedIdOut) {
      // Nothing saved: Save still means the estimate it meant before.
      window._editingEstimateId = prevEdit;
      window._v2SavedEstimateId = prevSaved;
      _applySaveCopyGate();
      return null;
    }
    // Another builder's edit id is theirs to keep.
    if (prevEdit && prevEdit !== prevSaved) window._editingEstimateId = prevEdit;
    return _savedIdOut;
  }

  // The copy button shows once there is a saved estimate to copy.
  function _applySaveCopyGate() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const b = document.getElementById('v2saveCopyBtn');
    if (b) b.hidden = !(window._v2SavedEstimateId || window._editingEstimateId);
  }
  async function _saveInner(opts) {
    const mine = _holdOpen();
    try { return await _saveInnerRun(opts); }
    finally { _holdClose(mine); }
  }
  async function _saveInnerRun(opts) {
    opts = opts || {};
    const statusEl = document.getElementById('v2saveStatus');
    const btn = document.getElementById('v2saveBtn');
    const setStatus = (msg, color, toasted) => {
      if (statusEl) { statusEl.textContent = msg; statusEl.style.color = color || 'var(--m,#888)'; }
      // A red line is an error: also a toast, and the line scrolled into view.
      if (color === 'var(--red,#c53030)' && msg) { if (!toasted) _toast(msg, 'error'); _lineIntoView(statusEl); }
    };

    // Guard: no scope. 3B: a clean reopen re-saves the faithful replay so the
    // persisted numbers (and markup) survive a reopen→save round-trip.
    let estimate = effectiveEstimate();
    if (!estimate) {
      setStatus('Add line items to the scope first.', 'var(--red,#c53030)');
      return;
    }
    // Tier shingle lock, re-checked at save (a stale page or a reopened
    // estimate must not slip a wrong shingle onto Beyond / a 3-tab onto
    // Economy). Jo, 2026-10-02.
    const _cfgS = window.NBD_ESTIMATE_CONFIG;
    if (_cfgS && typeof _cfgS.checkTierShingles === 'function') {
      const chk = _cfgS.checkTierShingles(state.tier, _v2ScopeItems());
      if (!chk.ok) {
        setStatus(chk.problems[0], 'var(--red,#c53030)', true);
        if (window.showToast) window.showToast(chk.problems[0], 'error');
        return;
      }
    }

    // Guard: a line with no cost basis prices at $0 and reads "10 EA = $0"
    // on the customer's estimate (Dec 10 Glencross Ave; 2026-12-13 gutter
    // review, bug 4). Name the lines and stop; the rep sets the cost book.
    // setStatus makes the one error toast; _saveWhy lets the line under a
    // send carry the reason too. The sends ask first (_unpricedRefusal), so
    // no customer is made for a save that cannot happen.
    const _msg = _unpricedRefusal(estimate);
    if (_msg) {
      _saveWhy = _msg;
      setStatus(_msg, 'var(--red,#c53030)');
      return;
    }

    // Guard: save function missing (e.g., dashboard not loaded)
    if (typeof window._saveEstimate !== 'function') {
      setStatus('Save failed: _saveEstimate not loaded.', 'var(--red,#c53030)');
      return;
    }

    // Guard: user not signed in
    if (!window._user?.uid) {
      setStatus('Save failed: not signed in.', 'var(--red,#c53030)');
      return;
    }

    // The customer (2026-12-10, "THE ESTIMATE'S CUSTOMER" above). None yet:
    // the card, which attaches only on a tap (D1). Then what was typed here
    // goes onto the customer (D2); a customer write that fails never stops a
    // plain save.
    let who = 'none';
    let custNote = '';
    try {
      who = await _ensureCustomer('save');
      if (who === 'cancel') { setStatus('Not saved. Choose a customer, or save without one.', 'var(--m,#888)'); return; }
      if (who === 'ok' && !opts.contactDone) {
        const sc = await _syncContact(false);
        if (sc && sc.failed) custNote = MSG_SAVE_OK_CUSTOMER_FAILED;
      }
      // The customer's claim details may have filled in: price what is there now.
      estimate = effectiveEstimate() || estimate;
    } catch (e) {
      console.warn('[EstimateV2UI] customer step failed:', e && e.name);
      // The save goes on, but the rep must not read "Saved" as "the customer
      // link and contact were handled": say it on the line under the button.
      if (!custNote) custNote = MSG_SAVE_OK_STEP_UNFINISHED;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    setStatus('Saving to Firestore…', 'var(--m,#888)');

    let updatingExisting = false;   // the save goes onto an estimate that already exists
    try {
      await _estimateNumber();
      const payload = _buildSavePayload(estimate, state);

      // Linkage invariant (CRM audit 2026-07): an unattached estimate is
      // invisible on every customer page and Activity tab (both query by
      // leadId) and never reaches the pipeline. The button literally says
      // "Save Estimate to Customer" — if there's no customer, say so and
      // make the rep choose, never silently orphan the save. This is the
      // save-time guard that keeps the migration-005 backlog from refilling.
      if (!payload.leadId) {
        // The customer card above has already asked ('skip'); this question is
        // for a page where the card is not loaded.
        const ask = who === 'skip' ? (() => Promise.resolve(true))
          : (window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m))));
        const proceed = await ask(
          'This estimate isn\'t attached to a customer — it won\'t appear on ' +
          'any customer page or count toward your pipeline.\n\n' +
          'Save it unattached anyway? (You can attach it later with the ' +
          'Assign button on the Estimates list.)'
        );
        if (!proceed) {
          setStatus('Save cancelled — attach a customer first.', 'var(--m,#888)');
          if (btn) { btn.disabled = false; btn.textContent = '💾 Save Estimate to Customer'; }
          return;
        }
      }

      // window._editingEstimateId is shared with the older builder. This save
      // goes onto this builder's own estimate or makes a new one, never onto
      // an id another builder left there (2026-12-10); theirs is put back.
      const own = _saveAsCopyOn ? null : (window._v2SavedEstimateId || null);
      updatingExisting = !!own;
      const theirs = (window._editingEstimateId && window._editingEstimateId !== own) ? window._editingEstimateId : null;
      window._editingEstimateId = own;
      let savedId = null;
      try { savedId = await window._saveEstimate(payload); }
      finally { if (theirs) window._editingEstimateId = theirs; }

      if (savedId) {
        // Expose the id so sendForSignature() can send THIS estimate (the
        // server builds the contract from the saved doc).
        window._v2SavedEstimateId = savedId;
        _savedIdOut = savedId;
        await _rememberSaved(savedId);
        _applySaveCopyGate();
        // F7: saved estimate → draft is obsolete.
        clearDraft();
        _markClean();   // from here "unsaved" means changed since this save
        setStatus((_saveAsCopyOn ? '✓ Saved as a new copy — estimate #' : '✓ Saved — estimate #')
          + savedId.substring(0, 8) + '…'
          // _saveEstimate's lead stamp-back failed (best-effort): say so here too.
          + (window._saveEstimateWarning ? ' ' + window._saveEstimateWarning : '')
          // The line already says "Saved"; the toast sentence's own "Saved." (or "The estimate was saved, but") is left off here.
          + (custNote ? ' ' + (custNote === MSG_SAVE_OK_STEP_UNFINISHED ? MSG_STEP_UNFINISHED : custNote === MSG_SAVE_OK_CUSTOMER_FAILED ? MSG_CUSTOMER_NOT_UPDATED : custNote) : ''),
          (window._saveEstimateWarning || custNote) ? 'var(--orange,#BD5728)' : 'var(--green,#2ECC8A)');
        _toastSaved();
        if (custNote) _toast(custNote, 'warning');
        if (btn) { btn.textContent = '✓ Saved — Save Again?'; }
        // Re-enable after 2 seconds so user can save again after changes
        setTimeout(() => {
          if (btn) { btn.disabled = false; btn.textContent = '💾 Save Estimate to Customer'; }
        }, 2000);
      } else {
        setStatus('Save failed — check console.', 'var(--red,#c53030)');
        if (btn) { btn.disabled = false; btn.textContent = '💾 Save Estimate to Customer'; }
      }
    } catch (e) {
      console.error('[EstimateV2UI] Save failed:', e);
      // The rules refuse a rep an update to a teammate's estimate: say whose it is (the line under a send says it too),
      // but only for an estimate that is a teammate's (F2): the rep's own refused for another reason keeps its own words.
      const teammates = updatingExisting && _isPermissionDenied(e) && _isTeammatesEstimate();
      if (teammates) _saveWhy = MSG_TEAMMATE_ESTIMATE;
      setStatus(teammates ? MSG_TEAMMATE_ESTIMATE : 'Save error: ' + e.message, 'var(--red,#c53030)');
      if (btn) { btn.disabled = false; btn.textContent = '💾 Save Estimate to Customer'; }
    }
  }

  // ═════════════════════════════════════════════════════════
  // SEND FOR SIGNATURE — in-house e-sign (BoldSign retired 2026-10-04).
  //
  // Flow:
  //   1. Save the estimate (a second tap UPDATES the same doc), because the
  //      server builds the contract from the SAVED estimate — what is signed
  //      is what the rep just built.
  //   2. sendEstimateEnvelope (functions/esign-envelope.js) builds the
  //      contract PDF with each signer's boxes placed, emails the homeowner
  //      a single-use link (unless in person), and returns the link.
  //   3. In person (Present → Sign Now): the signing page opens on THIS
  //      device; the tab is opened inside the tap (Safari blocks it after an
  //      await). Otherwise the link shows under the button to copy or open.
  // The homeowner gets the signed PDF by email; the rep gets a bell, the
  // estimate flips to signed, and the PDF files on the customer.
  // ═════════════════════════════════════════════════════════
  // How long the quote is good for (Joe, 2026-12-28; send-term.js): asked when it is
  // sent, and otherwise only when its own last day has passed. The save that follows
  // puts the day on the quote, and its link ends that same day. false = the rep backed out.
  async function _askLastDay(say, sending) {
    const term = _v2ValidThrough(state.validThrough);
    if (!sending && term.days >= 0 && term.days <= V2_MAX_TERM_DAYS) return true;
    if (!window.NBDSendTerm && window.ScriptLoader) {
      await window.ScriptLoader.load('js/send-term.js?v=1');
      if (!window.NBDSendTerm) { say('Could not load the next step. Check your connection and try again. Nothing was sent.', 'error'); return false; }
    }
    if (!window.NBDSendTerm) return true;
    const pick = await window.NBDSendTerm.ask({ lastDay: term.ymd, quote: true, send: sending ? 'Send' : 'Continue' });
    if (!pick) { say('Nothing was sent.'); return false; }
    if (pick.validThrough) {
      state.validThrough = pick.validThrough;
      const box = document.getElementById('v2validThrough');
      if (box) box.value = pick.validThrough;
    }
    return true;
  }

  let _signBusy = false;
  let _lastSignLink = '';
  async function sendForSignature(opts) {
    const inPerson = !!(opts && opts.inPerson);
    if (_signBusy) return 'busy';
    const say = _statusSetter('v2signStatus');
    const btn = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('v2signBtn') : null;
    const closeTab = (w) => { if (w) { try { w.close(); } catch (_) {} } };

    // Kentucky insurance job (2026-10-03): the e-sign contract carries no
    // KRS 367.624 notices or KY cancellation form. Same test the contract
    // notices use (ky-insurance-law.js classifyLead); the button is hidden
    // for these jobs, this refuses if reached anyway, and the server refuses
    // too (sendEstimateEnvelope).
    if (_kySigningBlocked()) {
      const why = _kyRefusal();
      say(why, 'error', true);
      if (typeof window.showToast === 'function') window.showToast(why, 'warning');
      return 'ky';
    }

    // A line with no price cannot be saved, so nothing can be sent: say so
    // before the customer card makes or writes to a customer.
    const _unpriced = _unpricedRefusal(effectiveEstimate());
    if (_unpriced) { say(_unpriced + ' Nothing was sent.', 'error'); return 'failed'; }

    // An email that is not an email is refused before the card makes a customer for it.
    const _badEmail = _badTypedEmail();
    if (_badEmail) { say(_msgBadEmail(_badEmail), 'error'); return 'failed'; }

    // Busy from the first await: a second tap while the margin question or the
    // customer card is up must not start a second request (repair F1).
    _signBusy = true;
    if (btn) btn.disabled = true;
    if (!(await _askLastDay(say, !inPerson))) { _signBusy = false; if (btn) btn.disabled = false; return 'cancel'; }
    let w = null;
    const heldHere = _holdOpen();   // "Attached to" and "Saved this email" wait for the save: one toast
    try {
      // Margin floor: an under-floor job needs an owner's or admin's confirm first.
      if (!(await _floorGate(effectiveEstimate(), say))) return 'floor';

      // The signing tab opens INSIDE the tap (Safari blocks window.open after an
      // await), unless a question about the customer is about to be asked: the
      // tab would cover it, and "Sign on this device" below opens the page.
      if (inPerson && !_customerQuestionDue('sign')) { try { w = (typeof window.open === 'function') ? window.open('', '_blank') : null; } catch (_) { w = null; } }
      // The customer comes first (2026-12-10): a deleted one cannot be sent
      // for; with none, the card asks who is signing (no way round it: the
      // signed contract is filed on the customer).
      if (await _customerGone()) { closeTab(w); say(MSG_DELETED_SEND, 'error'); return 'failed'; }
      const who = await _ensureCustomer('sign', say);
      if (who === 'cancel' || who === 'skip') {
        closeTab(w);
        if (_ensureFailed) {
          // The reason was toasted when the create failed; the line keeps it after the toast is gone.
          say(MSG_CUSTOMER_NOT_ADDED + ' Nothing was sent.', 'error', true);
        } else {
          say(MSG_SIGN_PICK, 'error', true);
          if (typeof window.showToast === 'function') window.showToast(MSG_SIGN_PICK, 'warning');
        }
        return 'failed';
      }
      // The customer just chosen may make this a Kentucky insurance job.
      if (_kySigningBlocked()) {
        closeTab(w);
        const why = _kyRefusal();
        say(why, 'error', true);
        if (typeof window.showToast === 'function') window.showToast(why, 'warning');
        return 'ky';
      }

      // B2: if name/email missing and we have a linked lead, try to
      // auto-fill before complaining.
      if ((!state.customer.name || !state.customer.email) && state.customer.leadId) {
        const hadEmail = !!state.customer.email;
        prefillFromLead(state.customer.leadId);
        // F8: this auto-fill must not put back text that is not an email into a box the rep left (or cleared) empty:
        // "fix it or clear it" would have no way out. Opening the builder and the card still show what is on record.
        if (!hadEmail && state.customer.email && !_emailLooksRight(state.customer.email)) { state.customer.email = ''; syncCustomerInputs(); }
      }
      const customer = state.customer || {};
      const signerName  = (customer.name || '').trim();
      let signerEmail = (customer.email || '').trim().toLowerCase();
      if (!signerName) { closeTab(w); say('Add the customer name (Customer step) first.', 'error'); return 'failed'; }
      // The check at the top ran before the card: the customer just chosen may have brought a malformed email of
      // their own into the panel. Ask again before anything is saved, so the stage does not move for a send that fails.
      const _badChosen = _badTypedEmail();
      if (_badChosen) { closeTab(w); say(_msgBadEmail(_badChosen), 'error'); return 'failed'; }
      if (!inPerson && !_emailLooksRight(signerEmail)) {
        closeTab(w);
        say('Customer email required to send the link — add it in the Customer panel, or use "Present" and Sign Now in person.', 'error');
        return 'failed';
      }
      const leadId = state.leadId || customer.leadId || null;
      if (!leadId) { closeTab(w); say('Link this estimate to a customer first — the signed contract is filed on the customer.', 'error'); return 'failed'; }
      if (!effectiveEstimate()) { closeTab(w); say('Add line items to the scope first.', 'error'); return 'failed'; }

      // Optional co-owner (signs after the homeowner, on their own link).
      const coEl = (id) => (typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null;
      const coName = ((coEl('v2coName') || {}).value || '').trim();
      const coEmail = ((coEl('v2coEmail') || {}).value || '').trim().toLowerCase();
      // The server refuses a co-owner email it does not take ("Signer 2 has an invalid email"), in person too.
      if ((coName || coEmail) && (!coName || (coEmail ? !_emailLooksRight(coEmail) : !inPerson))) {
        closeTab(w);
        say('Co-owner needs a name and an email (or clear both).', 'error');
        return 'failed';
      }

      // D2: the server only sends to an email on the customer's record, so the
      // signer's and the co-owner's go onto it first. Not there → nothing is
      // saved or sent.
      let sc = null;
      try { sc = await _syncContact(true, coEmail); }
      catch (e) {
        // The step threw (it did not answer "no"): nothing is saved or sent. Same guard as the Save path; the console gets the name only.
        console.warn('[EstimateV2UI] customer step failed:', e && e.name);
        closeTab(w);
        say(MSG_STEP_UNFINISHED + ' Nothing was sent.', 'error');
        return 'failed';
      }
      if (sc && !sc.ok) {
        closeTab(w);
        say(sc.failed ? MSG_SIGN_EMAIL_NOT_SAVED : MSG_SIGN_EMAIL_DECLINED, 'error');
        return 'failed';
      }
      signerEmail = ((state.customer || {}).email || '').trim().toLowerCase();   // "Keep the one on record" changes it
      // ...and the one on record may be the malformed one: refused here, before the save, like the first check.
      const _badKept = _badTypedEmail();
      if (_badKept) { closeTab(w); say(_msgBadEmail(_badKept), 'error'); return 'failed'; }
      if (!inPerson && !_emailLooksRight(signerEmail)) {
        closeTab(w);
        say('Customer email required to send the link — add it in the Customer panel, or use "Present" and Sign Now in person.', 'error');
        return 'failed';
      }
      const signers = [{ name: signerName, email: signerEmail }];
      if (coName || coEmail) signers.push({ name: coName, email: coEmail });

      // 1. Save — re-sending the same estimate updates it instead of adding a
      // copy. save() pins it and runs the signed / changed-elsewhere checks;
      // re-sending replaces the envelope, so "out for signature" is allowed.
      say('Saving the estimate…');
      // The save may move a New customer to Contacted, and that stage toast says
      // "Nothing was sent" beside "Contract sent for signature": held for this save only.
      const drip = (window.EmailDrip && typeof window.EmailDrip.hold === 'function') ? window.EmailDrip : null;
      if (drip) drip.hold(true);
      let estimateId = null;
      try { estimateId = await save({ resend: true, contactDone: true }); }
      finally { if (drip) drip.hold(false); }
      if (!estimateId) { closeTab(w); _notSaved(say); return 'failed'; }

      // 2. Send.
      say(inPerson ? 'Preparing the contract…' : 'Sending the contract…');
      if (!window._functions || !window._httpsCallable) {
        const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        window._functions = mod.getFunctions();
        window._httpsCallable = mod.httpsCallable;
      }
      let data = null;
      try {
        const fn = window._httpsCallable(window._functions, 'sendEstimateEnvelope');
        const ask = { estimateId, signers, sendEmail: !inPerson };
        const r = window.NBDSendTerm ? await window.NBDSendTerm.sending(fn, ask) : await fn(ask);
        data = (r && r.data) || null;
      } catch (e) {
        closeTab(w);
        say(_sendErrorLine(e), 'error');
        return 'failed';
      }
      if (!data || !data.ok || !data.link) { closeTab(w); say('Could not send for signature — try again.', 'error'); return 'failed'; }
      _lastSignLink = data.link;
      _renderSignBox(data.link);

      // 3. Hand-off.
      if (inPerson) {
        if (w && !w.closed) {
          try { w.location.href = data.link; say('Signing page open — hand the phone to the homeowner.', 'ok'); return 'opened'; }
          catch (_) { /* fall through to the link below */ }
        }
        say('Tap "Sign on this device", then hand the phone to the homeowner.', 'ok');
        return 'link';
      }
      // The customer page says "Estimate sent" (SP-07): only now, and only when the email really went out.
      if (data.emailed === true) _stampSent(estimateId);
      say(data.emailed ? '✓ Sent to ' + signerEmail + ' — you will get a bell when it is signed.'
        : 'Link ready — the email did not go out. Copy the link below and text it.', data.emailed ? 'ok' : 'error');
      if (typeof window.showToast === 'function') window.showToast(data.emailed ? 'Contract sent for signature' : 'Signing link ready', data.emailed ? 'success' : 'warning');
      return data.emailed ? 'sent' : 'link';
    } finally {
      _signBusy = false;
      if (btn) btn.disabled = false;
      _holdClose(heldHere);
    }
  }

  // The date and the amount of the estimate just emailed for signature, so the customer page can say
  // "Estimate sent" without the owner opening Estimates (SP-07). The amount is the SAVED total in whole cents
  // (the one the contract was just made from, read the way the server reads it), never a typed or cost figure.
  // Not awaited by the caller: a slow or offline write must not hold the send up. A write that fails only loses
  // the line, so the page never says "sent" for something that was not.
  async function _stampSent(estimateId) {
    try {
      const r = await _readSavedEstimate(estimateId);
      const est = r && r.ok ? r.est : null;
      if (!est) return;
      const cents = Math.round(Number(est.grandTotal != null ? est.grandTotal : est.total) * 100);
      if (!Number.isFinite(cents) || cents <= 0) return;
      if (!window.db || typeof window.doc !== 'function' || typeof window.updateDoc !== 'function' || typeof window.serverTimestamp !== 'function') return;
      await window.updateDoc(window.doc(window.db, 'estimates', estimateId), { signatureSentAt: window.serverTimestamp(), signatureSentCents: cents });
      if (window.NBDEstimateRecord) window.NBDEstimateRecord.sent(estimateId, est.leadId, cents);
    } catch (e) {
      console.warn('[EstimateV2UI] estimate-sent stamp failed:', e && (e.code || e.name));
    }
  }

  // The signing link under the E-Signature button: open it here (in person)
  // or copy it to text. Plain controls — each tap is a fresh user gesture.
  function _renderSignBox(link) {
    const box = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('v2shareBox') : null;
    if (!box || !link) return;
    box.innerHTML =
      '<a class="v2-share-act" target="_blank" rel="noopener" href="' + _escAttr(link) + '">📱 Sign on this device</a>' +
      '<button type="button" class="v2-share-act" data-action="sign-copy">📋 Copy signing link</button>' +
      '<div class="v2-share-url">' + _escAttr(link) + '</div>';
    box.hidden = false;
  }
  async function _copySignLink() {
    if (!_lastSignLink) return;
    let okCopy = false;
    try { await navigator.clipboard.writeText(_lastSignLink); okCopy = true; } catch (_) { okCopy = false; }
    if (window.showToast) window.showToast(okCopy ? 'Signing link copied' : 'Link ready — copy it from below', okCopy ? 'success' : 'info');
  }

  // ═════════════════════════════════════════════════════════
  // Public API
  // ═════════════════════════════════════════════════════════

  // B2: auto-populate the Customer panel from a linked lead. Called
  // by open() if the caller passes { leadId }. Also called internally
  // when sendForSignature discovers a lead link but blank customer
  // data, so the "Send for Signature" flow doesn't fail for an
  // estimate that was started from a lead detail page.
  function prefillFromLead(leadId) {
    if (!leadId) return false;
    const lead = (window._leads || []).find(l => l.id === leadId);
    if (lead) return _fillFromCustomer(leadId, lead);
    // Not in this page's list (2026-12-10): still loading, archived, or a
    // teammate's. The link is kept and the customer is looked up (_custSync);
    // the fields fill when the record is in hand.
    if (!_custMod()) return false;
    state.customer.leadId = leadId;
    const cu = _custSync();
    if (cu && cu.customer) return _fillFromCustomer(leadId, cu.customer);
    if (cu) cu.fill = true;
    return true;
  }
  // Fills the EMPTY customer and claim fields from the customer record.
  function _fillFromCustomer(leadId, lead) {
    const L = _custMod();
    const name = L ? L.displayName(lead) : ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim();
    const address = L ? L.displayAddress(lead) : (lead.address || '');
    // Only overwrite empty fields so we don't clobber a rep who
    // already started typing.
    if (!state.customer.name    && name)          state.customer.name    = name;
    const email = (L && L.emailOn) ? L.emailOn(lead) : lead.email;   // the main email, else the first usable second email (as phone falls back through phoneOf)
    if (!state.customer.email   && email)         state.customer.email   = email;
    const phone = L ? L.phoneOf(lead) : lead.phone;
    if (!state.customer.phone   && phone)         state.customer.phone   = phone;
    if (!state.customer.address && address)       state.customer.address = address;
    state.customer.leadId = leadId;
    // Claim fields too — insurance mode gets filled in if the lead
    // has any carrier/number on file.
    if (lead.insCarrier && !state.claim.carrier)      state.claim.carrier = lead.insCarrier;
    if (lead.claimNumber && !state.claim.number)      state.claim.number  = lead.claimNumber;
    if (lead.policyNumber && !state.claim.policyNumber) state.claim.policyNumber = lead.policyNumber;
    if (lead.dateOfLoss && !state.claim.dateOfLoss)   state.claim.dateOfLoss = lead.dateOfLoss;
    if (lead.adjusterName && !state.claim.adjuster)   state.claim.adjuster = lead.adjusterName;
    // Deductible: unset (null / a cleared 0) takes the lead's recorded
    // deductible — never over a value the rep typed. 2500 is the retired
    // placeholder (2026-09-25), still treated as unset for drafts saved with it.
    if (lead.deductibleOrOwedByHO != null && lead.deductibleOrOwedByHO !== ''
        && (state.claim.deductible == null || state.claim.deductible === 0 || state.claim.deductible === 2500)) {
      state.claim.deductible = Number(lead.deductibleOrOwedByHO) || 0;
    }
    // Photo embeds: a NEW lead context starts with a clean selection and
    // pulls that lead's photo grid (guarded no-op if it's the same lead).
    if (!state._leadPhotos || state._leadPhotos._leadId !== leadId) {
      state.photos = [];
      loadLeadPhotos(true);
    }
    // Sync inputs if the modal is open. If not, the next render does it.
    syncCustomerInputs();
    return true;
  }
  function syncCustomerInputs() {
    // W142: sync ALL of state.customer + state.claim + state.tier
    // + state.county to their inputs. Previously only the four
    // customer fields were synced, AND those DOM IDs didn't exist
    // anywhere in the modal (the inputs were never rendered).
    // Wave 142 added all the missing inputs; this function now
    // populates the full set on prefillFromLead / restoreDraft /
    // any external state mutation.
    const fields = {
      v2custName:        state.customer && state.customer.name,
      v2custEmail:       state.customer && state.customer.email,
      v2custPhone:       state.customer && state.customer.phone,
      v2custAddress:     state.customer && state.customer.address,
      v2claimCarrier:      state.claim && state.claim.carrier,
      v2claimNumber:       state.claim && state.claim.number,
      v2claimAdjuster:     state.claim && state.claim.adjuster,
      v2claimDeductible:   state.claim && state.claim.deductible,
      v2claimAcv:          state.claim && state.claim.acv,
      v2claimDateOfLoss:   state.claim && state.claim.dateOfLoss,
      v2claimPolicyNumber: state.claim && state.claim.policyNumber,
      v2county:            state.county
    };
    for (const id of Object.keys(fields)) {
      const el = document.getElementById(id);
      if (el && fields[id] != null) el.value = fields[id];
    }
    // A blank deductible / ACV is a real state ("not entered" / "not known
    // yet"), so a previous estimate's figure must not linger in the input
    // while the deposit ignores it (deposit rule, 2026-09-25).
    ['deductible', 'acv'].forEach((k) => {
      const el = document.getElementById(k === 'acv' ? 'v2claimAcv' : 'v2claimDeductible');
      if (el && !(state.claim && state.claim[k] != null)) el.value = '';
    });
    // Ohio payment-terms inputs (2026-10-11): a previous estimate's special-
    // order amount / loan flag must not linger in the controls.
    const soEl = document.getElementById('v2specialOrder');
    if (soEl) soEl.value = (state.specialOrderAmount > 0) ? state.specialOrderAmount : '';
    const loanEl = document.getElementById('v2constructionLoan');
    if (loanEl) loanEl.checked = state.constructionLoan === true;
    const vtEl = document.getElementById('v2validThrough');
    if (vtEl) vtEl.value = state.validThrough || '';
    const rd = state.roofDetails || {};
    [['v2rdValley', rd.valley], ['v2rdBoot', rd.boot], ['v2rdDrip', rd.drip]].forEach(([id, v]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.value = v || '';
    });
    const ohpEl = document.getElementById('v2ohpInPrices');
    if (ohpEl) ohpEl.checked = state.ohpInPrices === true;
    const ntEl = document.getElementById('v2noSalesTax');
    if (ntEl) ntEl.checked = state.noSalesTax === true;
    // Tier — buttons, not an input. Toggle .active class.
    const tier = state.tier || 'better';
    _v2Tiers().forEach(t => {
      const b = document.getElementById(_v2TierBtnId(t));
      if (b) b.classList.toggle('active', t === tier);
    });
    // Mirror the customer address into the auto-measure input when
    // the rep hasn't typed there yet — saves typing the address twice.
    const addrEl = document.getElementById('v2measureAddr');
    if (addrEl && !addrEl.value && state.customer && state.customer.address) {
      addrEl.value = state.customer.address;
    }
  }

  // Drawing-tool import (maps-routing importToEstimate). The drawing's
  // measurements are authoritative — they must override whatever a
  // restored draft holds, so open() applies them AFTER restoreDraft()/
  // prefillFromLead() resolve. The old caller-side setTimeout(300) lost
  // that race two ways (lazy 'estimates' bundle still mounting; async
  // draft restore re-syncing inputs afterwards) and the restored draft
  // silently won while the success toast still fired (NEW-D39, d8 sweep).
  function applyImportedMeasurements(imp) {
    const size = _dumpsterSize();
    if (imp.rawSqft != null && window.NBDRoofArea) window.NBDRoofArea.clear(state.measurements);   // a measured area, slope included
    Object.keys(imp).forEach(k => {
      if (imp[k] == null) return;
      state.measurements[k] = Number(imp[k]) || 0;
    });
    // Same pitch→waste rule as updateMeasurement so the imported pitch
    // doesn't leave a stale waste factor behind. A drawing brings no
    // recommended waste, so an earlier report's goes with the report.
    if (imp.reportWaste == null) state.measurements.reportWaste = 0;
    _syncWaste();
    state._reopenedClean = false;
    _syncDumpster(size);
    syncMeasurementInputs();
  }

  // "Import a QuickMeasure PDF" (quickmeasure-import.js, loaded on first tap).
  // The report belongs to the estimate the rep tapped it on: if another one
  // opened while the PDF was being read, nothing is applied.
  async function importQuickMeasure() {
    const say = (msg) => { const el = document.getElementById('v2measureStatus'); if (el) el.textContent = msg; };
    const gen = _openGen;
    if (window.ScriptLoader) await window.ScriptLoader.load('js/quickmeasure-import.js?v=1');
    const QM = window.NBDQuickMeasure;
    if (!QM) { say('The QuickMeasure import could not load. Try again in a moment.'); return; }
    QM.open({ onApply: (meas) => {
      if (gen !== _openGen) return;
      applyImportedMeasurements(meas);
      render();
      say('QuickMeasure report in. ' + QM.wasteNote(meas.reportWaste, state.measurements.waste) + ' Check stories and layers.');
    } });
  }

  // Put the builder back to a NEW estimate (2026-09-25, estimate#8 sibling).
  // `state` outlives close() by design — an accidental close + reopen for the
  // same customer keeps the rep's work — but nothing ever cleared it when the
  // context CHANGED. Reopening saved estimate A (Mark Deluca), closing, then
  // starting a new estimate for customer B showed A's name, address and whole
  // scope under B; prefillFromLead only fills EMPTY fields, and state.leadId
  // (set only by a reopen) still pointed at A, so Save filed B's estimate
  // under A and loadLeadPhotos pulled A's photos. With estimate#8 restoring
  // a reopen's email/phone, the bleed would have reached the signature email
  // too. window._v2SavedEstimateId is estimate-scoped as well: left set,
  // Send for Signature skipped the save and scoped B's envelope to A's id.
  function _syncModeToggles() {
    const toggle = (id, on) => { const b = document.getElementById(id); if (b) b.classList.toggle('active', on); };
    toggle('v2modePerSq', state.mode === 'per-sq');
    toggle('v2modeLine', state.mode === 'line-item');
    toggle('v2jobInsurance', state.jobMode === 'insurance');
    toggle('v2jobCash', state.jobMode === 'cash');
  }
  function _resetEstimateState() {
    // Same guard close() applies: a new estimate must never Save as an UPDATE
    // of the saved one this state was loaded from, or of the one this builder
    // saved. (Another builder's edit id is not ours to clear.)
    const ed = window._editingEstimateId || null;
    if (ed && (ed === _stateFromSavedDoc || ed === window._v2SavedEstimateId)) window._editingEstimateId = null;
    clearTimeout(_draftLocalTimer);   // an autosave still pending belongs to the estimate being left
    _draftLocalTimer = null;
    Object.assign(state, JSON.parse(_FRESH_ESTIMATE));
    state._valleyMetalOff = null;
    state._coverSent = state._coverSaved = false;
    state.estimateName = '';
    state.leadId = null;
    state._leadPhotos = null;
    state._reopenedDoc = null;
    state._reopenedClean = false;
    _stateFromSavedDoc = null;
    _lockUi(null);
    _rowEdit = null;
    _dismissUndo();
    window._v2SavedEstimateId = null;
    // Repaint the controls from the fresh state, the same way a reopen does.
    _syncModeToggles();
    syncMeasurementInputs();
    // A fresh page shows empty measurement boxes (their "e.g." hints), not 0s.
    document.querySelectorAll('#estV2Modal input[type=number][data-field]').forEach(el => {
      if (el.value === '0') el.value = '';
    });
    syncCustomerInputs();
    ['v2measureAddr'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    const ms = document.getElementById('v2measureStatus');
    if (ms) ms.textContent = '';   // it speaks of the last estimate's measure
    // The last estimate's link box, status lines and co-owner fields, and a
    // Draw trip that started from it.
    _clearSendUi();
    _clearDrawTrip();
  }

  function _v3Open(reopened) {
    if (window.EstimateV3 && typeof window.EstimateV3.onOpen === 'function') {
      try { window.EstimateV3.onOpen({ reopened: reopened }); } catch (e) { console.warn('[v3] onOpen failed:', e); }
    }
  }

  // Two paths (2026-12-10, see "A NEW ESTIMATE IS NEW" above):
  //   opts.estimateId → REOPEN that saved estimate.
  //   anything else   → NEW: always a blank estimate, then opts.leadId /
  //                     address / importMeasurements / callPrefill /
  //                     keptDraftId. Unsaved work is asked about first.
  function open(opts) {
    opts = opts || {};
    ensureModal();
    _refreshTenantCountyOptions();
    _refreshAddonPriceLabels();
    document.getElementById('estV2Modal').classList.add('open');
    // Phase 1b: pick the mobile starting step — a REOPENED estimate lands
    // on Review (scope + total + save/export, the "look at it" step); a
    // fresh estimate starts at Setup. Desktop ignores the attribute.
    setMobileStep(opts.estimateId ? 3 : 1);
    // V3 (2026-10-02): the step-by-step layer opens by default on top of
    // this modal; "Full editor" in the header drops back to this layout.
    if (window.EstimateV3 && typeof window.EstimateV3.onOpen === 'function') {
      try { window.EstimateV3.onOpen({ reopened: !!opts.estimateId }); } catch (e) { console.warn('[v3] onOpen failed:', e); }
    }
    // "Continue it, or start new?" is on screen: that answer decides, not a
    // second open. (Checked here, below the V3 hand-off, on purpose: a source
    // pin in tests/estimate-v3-wizard-2026-10-02.test.js measures the distance
    // from the top of open() to that hand-off.)
    if (_asking) return;
    // A Draw trip waits for its own drawing and nothing else. The Draw tool
    // (maps-routing.js _sendToV2) says so with { fromDraw: true }: a Quick
    // Measure import is also open({ importMeasurements }) and is not that way
    // back. Any other way into the builder ends the trip, so a later import is
    // asked about like any other and never lands, unasked, on the estimate
    // that was left behind.
    const drawReturn = opts.fromDraw === true && !!opts.importMeasurements && !opts.estimateId && !opts.keptDraftId;
    if (!drawReturn) _clearDrawTrip();
    _openGen++;
    _openCount++;
    _callPrefillReset();   // Call to Close P1: an untouched earlier prefill is undone
    // A previous session's pending undo / open row editor belong to it.
    _dismissUndo();
    _rowEdit = null;
    // Full packet / Paperwork only (2026-10-04): the rep's remembered choice.
    _packetChoice = null; // the rep's remembered choice, re-read below
    if (_DP() && typeof _DP().load === 'function') {
      _DP().load().then(() => { if (!_packetChoice) renderPacket(); }).catch(() => {});
    }
    // A drawing coming back from "Draw it on the map" goes onto the estimate
    // the trip started from: the one in memory, or (after a page reload) the
    // saved estimate / the customer on the trip's ticket.
    if (drawReturn) {
      const trip = _takeDrawTrip();
      if (trip && trip.here) {
        // No question, no reset: the estimate in memory, its customer and its
        // saved-estimate pin exactly as the rep left them.
        applyImportedMeasurements(opts.importMeasurements);
        _toast('Drawing measurements imported into V2 Builder', 'success');
        syncCustomerInputs();
        render();
        return;
      }
      if (trip) opts = Object.assign({}, opts, { estimateId: trip.estimateId || undefined, leadId: trip.leadId || opts.leadId, address: trip.address || opts.address });
    }
    // 3B: reopen a saved V2 estimate (routed here from the estimates list).
    // A doc that is not there falls through to a normal new open.
    if (opts.estimateId && _reopen(opts)) return;
    const first = !_slotChecked;
    const work = _unsavedWork();
    // Nothing unsaved: synchronous, so a caller can read the builder right
    // after open(). Saved-and-unchanged is not unsaved work (D3).
    if (!work) { _startNew(opts, first); return; }
    _askAboutWork(work, opts, (again) => { if (again) _v3Open(false); _startNew(opts, false); });
  }

  function close() {
    _openGen++;
    const m = document.getElementById('estV2Modal');
    if (m) m.classList.remove('open');
    closePresentation(); // Phase 3: never leave the overlay armed for next open
    _callPrefillReset();   // Call to Close P1: closed untouched → every old value back
    _dismissUndo();      // a removal is committed once the builder closes
    _rowEdit = null;
    // 3B: closing a reopened estimate clears the replay + editing state so a
    // stale window._editingEstimateId can't bleed into the Classic builder's
    // next save (the two builders share that global).
    if (state._reopenedDoc) {
      if (window._editingEstimateId === state._reopenedDoc.id) window._editingEstimateId = null;
      state._reopenedDoc = null;
      state._reopenedClean = false;
    }
  }

  // ═════════════════════════════════════════════════════════
  // CALL TO CLOSE P1 (2026-11-09): estimate prefill from a call brief
  //
  // Design: documentation/projects/CALL-TO-CLOSE-DESIGN-2026-11-09.md §5.1.
  // open({ leadId, callPrefill: { callId, brief } }) from the Call Brief
  // sheet (call-brief-ui.js) on the dashboard, or the customer page's deep
  // link /pro/dashboard.html?lead=<id>&callBrief=<callId>. The dashboard's
  // ?lead= branch (dashboard-bootstrap.module.js) opens this builder for the
  // lead and cleans its URL, usually before this lazy bundle has loaded, so
  // the customer page hands the brief over in sessionStorage (one use, five
  // minutes, same customer and call only). The builder never reads the
  // stored brief itself: every brief it uses came from the callBrief
  // callable, so the callBriefDisabled kill switch covers this path too.
  //
  // The call sets CHOICES only (estimate-call-prefill.js: job mode, work
  // kind, tier, stories, layers, chimney / skylight flashing), each through
  // the builder's own setter and each shown as a "from call" chip whose ×
  // puts the old value back. A said square count is shown as words beside
  // the area input, never typed in. No measurement, price, rate, total,
  // deductible, ACV, warranty or signed tier comes from the call; templates
  // go in only on the rep's tap, through JobTemplates.insertIntoV2, so the
  // engine prices them. Autosave (estimate_drafts/{uid} + the local draft)
  // holds back until the rep acts; closing untouched undoes every choice.
  // ═════════════════════════════════════════════════════════
  const CALL_PREFILL_JS = '/pro/js/estimate-call-prefill.js?v=2';
  const CALL_LINK_KEY = 'nbd.callBriefLink';
  const CALL_LINK_TTL_MS = 5 * 60 * 1000;
  const CALL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
  // Taps that move around the builder without changing the estimate.
  const CALL_NAV_ACTS = ['close', 'mstep', 'next', 'back', 'jump', 'jump-open', 'sheet-close', 'more', 'toggle',
    'search', 'present', 'pres-close', 'set-packet', 'toggle-packet-photo', 'set-category'];
  let _callPrefill = null;   // { leadId, callId, applied:[{key,from,to,quote,name,label}], hints, templates }
  let _callToken = 0;

  function _callEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Where this open's call comes from: the sheet's brief in hand, else the
  // customer page's sessionStorage hand-off (its brief, for this customer,
  // and for the call in the URL when the URL still names one). null = none.
  function _callPrefillSource(leadId, opts) {
    const c = opts && opts.callPrefill;
    if (c && typeof c === 'object') {
      const callId = CALL_ID_RE.test(String(c.callId || '')) ? String(c.callId) : '';
      const brief = c.brief && typeof c.brief === 'object' ? c.brief : null;
      return brief ? { callId, brief } : null;
    }
    let urlCallId = '';
    try {
      const p = new URLSearchParams((window.location && window.location.search) || '');
      if (p.get('lead') === leadId) urlCallId = p.get('callBrief') || '';
    } catch (_) { urlCallId = ''; }
    let h = null;
    try {
      const ss = window.sessionStorage;
      const raw = ss && ss.getItem(CALL_LINK_KEY);
      if (raw) {
        ss.removeItem(CALL_LINK_KEY);
        h = JSON.parse(raw);
      }
    } catch (_) { h = null; /* storage blocked: no prefill, a plain open */ }
    if (!h || h.leadId !== leadId || !(Date.now() - (Number(h.at) || 0) < CALL_LINK_TTL_MS)) return null;
    const callId = String(h.callId || '');
    if (!CALL_ID_RE.test(callId) || (urlCallId && urlCallId !== callId)) return null;
    return h.brief && typeof h.brief === 'object' ? { callId, brief: h.brief } : null;
  }

  function _loadCallPrefillLib() {
    if (window.NBDEstimateCallPrefill) return Promise.resolve();
    if (window.ScriptLoader && typeof window.ScriptLoader.load === 'function') return window.ScriptLoader.load(CALL_PREFILL_JS);
    return Promise.reject(new Error('ScriptLoader is missing'));
  }

  async function _callPrefillStart(leadId, src) {
    const token = ++_callToken;
    let brief = src.brief || null;
    try {
      await _loadCallPrefillLib();
    } catch (e) {
      console.warn('[EstimateV2UI] call prefill failed:', e);
      brief = null;
    }
    if (token !== _callToken) return;   // closed or reopened meanwhile
    const P = window.NBDEstimateCallPrefill;
    if (!brief || !P) {
      // Nothing to fill in: the open behaves as a plain open, autosave included.
      state._callPrefillClean = false;
      saveDraftDebounced();
      if (typeof window.showToast === 'function') window.showToast('Could not read that call’s brief. The estimate opened without it.', 'warning');
      return;
    }
    const pre = P.fromBrief(brief, { visit: /^visit_/.test(String(src.callId || '')) });
    const lead = (Array.isArray(window._leads) && window._leads.find((l) => l && l.id === leadId))
      || (window._leadDoc && window._leadDoc.id === leadId ? window._leadDoc : null);
    const plan = P.plan(pre, { state, leadJobType: lead && lead.jobType, tiers: _v2Tiers() });
    const applied = [];
    const suggested = [];
    // The rep tapped or typed while the brief was on its way: they have
    // started their own estimate, so the call's choices are only offered
    // (applying them now would autosave choices the rep never tapped, and
    // closing would no longer undo them).
    const late = !state._callPrefillClean;
    plan.forEach((it) => {
      if (late) suggested.push(Object.assign({}, it, { why: 'you had already started' }));
      // Beyond / Economy swap the scope's shingle line, and putting the old
      // tier back would not swap it back: the call never sets the scope.
      else if (it.key === 'tier' && _v2TierWouldSwap(it.to)) suggested.push(Object.assign({}, it, { why: 'it would switch the shingle line in your scope' }));
      else if (_callSet(it.key, it.to)) applied.push(it);
    });
    _callPrefill = { leadId, callId: src.callId || '', applied, suggested, hints: pre.hints || {}, templates: P.templateMatches(window.JobTemplates, pre, 5) };
    _callSyncInputs();
    render();
    _callPaint();
    // V3 picks Repair or Full roof once per open: a call that set the work
    // kind re-runs its open so a repair call lands on the repair steps.
    if (applied.some((a) => a.key === 'workKind') && window.EstimateV3 && typeof window.EstimateV3.onOpen === 'function') {
      try { window.EstimateV3.onOpen({ reopened: false }); } catch (e) { console.warn('[v3] onOpen failed:', e); }
      render();
    }
  }

  // One choice, through the builder's own setter. Refuses anything off the list.
  function _callSet(key, value) {
    const P = window.NBDEstimateCallPrefill;
    if (!P || P.KEYS.indexOf(key) === -1) return false;
    switch (key) {
      case 'jobMode':
        if (value !== 'insurance' && value !== 'cash') return false;
        setJobMode(value);
        return true;
      case 'workKind':
        if (value !== null && value !== 'repair' && value !== 'replacement') return false;
        setWorkKind(value);
        return true;
      case 'tier':
        if (_v2Tiers().indexOf(value) === -1) return false;
        setTierChoice(value, { keepParts: true });
        return true;
      case 'stories':
      case 'tearOffLayers':
        if ([1, 2, 3].indexOf(value) === -1) return false;
        state.measurements[key] = value;
        if (key === 'tearOffLayers') _layersChanged();
        state._reopenedClean = false;
        return true;
      case 'hasChimneyFlash':
      case 'hasSkylightFlash':
        state.measurements[key] = value === true;
        state._reopenedClean = false;
        return true;
      default:
        return false;
    }
  }
  // Only the controls a call can change (syncMeasurementInputs would also put
  // a 0 back into every blank measurement box).
  function _callSyncInputs() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const m = state.measurements;
    const sel = [['v2stories', m.stories], ['v2layers', m.tearOffLayers]];
    sel.forEach(([id, v]) => { const el = document.getElementById(id); if (el && v != null) el.value = String(v); });
    const chk = [['v2chimneyFlash', m.hasChimneyFlash], ['v2skylightFlash', m.hasSkylightFlash]];
    chk.forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.checked = !!v; });
  }
  function _callRevertOne(it) {
    let v = it.from;
    if (it.key === 'stories' || it.key === 'tearOffLayers') v = [1, 2, 3].indexOf(v) === -1 ? 1 : v;
    else if (it.key === 'hasChimneyFlash' || it.key === 'hasSkylightFlash') v = v === true;
    else if (it.key === 'workKind') v = (v === 'repair' || v === 'replacement') ? v : null;
    _callSet(it.key, v);
  }

  function _callUserActed() { state._callPrefillClean = false; }
  // Does this trusted tap or keystroke change the estimate? A click needs an
  // action that is not navigation; typing counts, except the catalog search.
  function _callIsAct(ev) {
    if (!ev || ev.isTrusted === false) return false;
    const tg = ev.target;
    if (ev.type === 'click') {
      const t = tg && tg.closest ? tg.closest('[data-action],[data-v3-act]') : null;
      const act = t ? (t.getAttribute('data-action') || t.getAttribute('data-v3-act') || '') : '';
      return !!act && CALL_NAV_ACTS.indexOf(act) === -1;
    }
    return !(tg && typeof tg.getAttribute === 'function' && tg.getAttribute('data-action') === 'search');
  }

  // Every open and close: an untouched prefill is undone, the strip goes.
  function _callPrefillReset() {
    _callToken++;
    if (_callPrefill && state._callPrefillClean) {
      _callPrefill.applied.slice().reverse().forEach(_callRevertOne);
      _callSyncInputs();
    }
    _callPrefill = null;
    state._callPrefillClean = false;
    _callPaint();
  }

  // × on a chip: the old value back (the rep acted, so autosave resumes).
  function _callPrefillClear(key) {
    if (!_callPrefill) return;
    const i = _callPrefill.applied.findIndex((a) => a.key === key);
    if (i === -1) return;
    _callUserActed();
    _callRevertOne(_callPrefill.applied[i]);
    _callPrefill.applied.splice(i, 1);
    _callSyncInputs();
    render();
    _callPaint();
  }

  // A template tap: in through the Job Templates engine, priced like any insert.
  function _callPrefillTemplate(id) {
    if (!_callPrefill || !_callPrefill.templates.some((t) => t.id === id)) return null;
    const JT = window.JobTemplates;
    if (!JT || typeof JT.insertIntoV2 !== 'function') {
      if (typeof window.showToast === 'function') window.showToast('Templates are still loading. Try again in a moment.', 'warning');
      return null;
    }
    _callUserActed();
    let r = null;
    try { r = JT.insertIntoV2([{ templateId: id }]) || {}; } catch (e) { console.warn('[EstimateV2UI] template insert failed:', e); }
    if (r && typeof window.showToast === 'function') {
      const n = Number(r.added) || 0;
      const off = Number(r.optionalLeftOff) || 0;
      window.showToast(n ? n + ' line' + (n === 1 ? '' : 's') + ' added from the template' +
        (off ? '. ' + off + ' optional extra' + (off === 1 ? '' : 's') + ' left off' : '') : 'Already in this estimate', n ? 'success' : 'info');
    }
    _callPaint();
    return r;
  }

  function _callPanelHtml(open) {
    const c = _callPrefill;
    if (!c) return '';
    const h = c.hints || {};
    // P2: a walkthrough's brief (visit_<visitId>) is worded for the walkthrough.
    const where = _callWhere();
    const chips = c.applied.map((a) => '<span class="v2-call-chip" title="' + _callEsc(a.quote ? '“' + a.quote + '”' : 'Mentioned ' + where + '; no exact words kept') + '">' +
      '<span class="v2-call-k">' + _callEsc(a.name) + '</span> ' + _callEsc(a.label) +
      '<button type="button" class="v2-call-x" data-action="call-clear" data-arg="' + _callEsc(a.key) + '" aria-label="' + _callEsc('Undo ' + a.name + (where === 'on the call' ? ' from the call' : ' from the walkthrough')) + '">×</button></span>').join('');
    const notes = (c.suggested || []).map((a) => a.name + ': ' + a.label + (a.quote ? ' (“' + a.quote + '”)' : '') + ', said ' + where + ', not filled in (' + a.why + ')')
      .concat((h.mentions || []).map((m) => m + ' mentioned ' + where)).concat((h.said || []).map((q) => 'Said: “' + q + '”')).concat(h.unsure || []);
    const repair = c.applied.some((a) => a.key === 'workKind' && a.to === 'repair') || (state.workKind === 'repair');
    const tpls = c.templates.length
      ? '<div class="v2-call-sub">' + (repair ? 'Repair quick quote: tap a repair template, priced from your price book' : 'Templates for this job, priced from your price book') + '</div>' +
        '<div class="v2-call-tpls">' + c.templates.map((t) => '<button type="button" class="v2-call-tpl" data-action="call-template" data-arg="' + _callEsc(t.id) + '">' + _callEsc(t.name) + '</button>').join('') + '</div>'
      : '';
    const n = c.applied.length;
    if (!n && !notes.length && !tpls && !(h.sqft || []).length) return '';
    return '<details class="v2-call"' + (open === false ? '' : ' open') + '><summary>' + (where === 'on the call' ? 'From the call' : 'From the walkthrough') + ' <span class="v2-call-n">' + n + ' choice' + (n === 1 ? '' : 's') + ' filled in</span></summary>' +
      (chips ? '<div class="v2-call-chips">' + chips + '</div>' : '') +
      (notes.length ? '<ul class="v2-call-notes">' + notes.map((x) => '<li>' + _callEsc(x) + '</li>').join('') + '</ul>' : '') +
      tpls +
      '<div class="v2-call-meta">Choices only, each marked ' + (where === 'on the call' ? 'from call' : 'from the walkthrough') + ': × undoes one. Measurements and prices come from you and your price book. Nothing is saved until you press Save.</div></details>';
  }
  function _callWhere() { return _callPrefill && /^visit_/.test(String(_callPrefill.callId || '')) ? 'at the walkthrough' : 'on the call'; }
  const CALL_STRIP_SEEN_KEY = 'nbd.callStripSeen';
  function _callStripStartsOpen() {
    let phone = false;
    try { phone = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 600px)').matches; } catch (_) { phone = false; }
    if (!phone || !_callPrefill) return true;
    let seen = false;
    try { seen = window.localStorage.getItem(CALL_STRIP_SEEN_KEY) === '1'; window.localStorage.setItem(CALL_STRIP_SEEN_KEY, '1'); } catch (_) { seen = false; }
    return !seen;
  }
  function _callSqftHintHtml() {
    const q = (_callPrefill && _callPrefill.hints && _callPrefill.hints.sqft) || [];
    return q.length ? 'Said ' + _callWhere() + ': ' + q.map((x) => '“' + _callEsc(x) + '”').join(', ') + '. Measure the roof; this is not typed in.' : '';
  }
  function _callPaint() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const modal = document.getElementById('estV2Modal');
    if (!modal || typeof modal.querySelector !== 'function') return;
    let panel = modal.querySelector('#v2callPanel');
    // A repaint keeps the strip as the rep left it; a new strip opens, except
    // on a phone once the rep has seen one (it takes up to a third of the screen).
    const shown = panel && typeof panel.querySelector === 'function' ? panel.querySelector('details') : null;
    const html = _callPanelHtml(shown ? !!shown.open : _callStripStartsOpen());
    if (!html) {
      if (panel) panel.remove();
    } else {
      const hdr = modal.querySelector('.v2-hdr');
      if (!panel && hdr) {
        panel = document.createElement('div');
        panel.id = 'v2callPanel';
        panel.className = 'v2-call-wrap';
        hdr.after(panel);
      }
      if (panel) panel.innerHTML = html;
    }
    const hintHtml = _callSqftHintHtml();
    let hint = modal.querySelector('#v2callSqftHint');
    const input = document.getElementById('v2rawSqft');
    if (!hintHtml) {
      if (hint) hint.remove();
      _callDescribedBy(input, false);
    } else if (input && input.parentNode) {
      if (!hint) {
        hint = document.createElement('div');
        hint.id = 'v2callSqftHint';
        hint.className = 'v2-call-hint';
        input.parentNode.appendChild(hint);
      }
      hint.innerHTML = hintHtml;
      _callDescribedBy(input, true);
    }
  }
  // The area input names the said-square-count hint, so a screen reader reads it at the field.
  function _callDescribedBy(input, on) {
    if (!input || typeof input.getAttribute !== 'function') return;
    const ids = String(input.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== 'v2callSqftHint');
    if (on) ids.push('v2callSqftHint');
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  }

  // ═════════════════════════════════════════════════════════
  // KENTUCKY SIGNING GATE (2026-10-03)
  //
  // "Send for Signature" (in-house e-sign since 2026-10-04; BoldSign before)
  // sends a "Roofing Contract" PDF with none of the KRS 367.624 insurance-job
  // notices or the KY cancellation form — those live only on the deal page
  // and the generated contract. On a Kentucky insurance job (the SAME test the contract notices
  // use: ky-insurance-law.js classifyLead — Kentucky address/ZIP, or an
  // insurance job whose state can't be read; fail closed) the e-sign button
  // is hidden and refuses (the server refuses too), and the rep is routed to "Sign on this phone" (the
  // deal page) or the generated contract, which both carry the notices.
  // ═════════════════════════════════════════════════════════
  const KY_SIGN_MSG = 'Kentucky insurance job: e-mail e-signature does not include the KRS 367.624 notices. ' +
    'Use "Sign on this phone" or "Generate contract" — both carry the notices and the cancellation form.';

  // The linked lead record (the open customer, else the loaded lead list).
  function _linkedLeadForSigning() {
    const id = state.leadId || (state.customer && state.customer.leadId) || null;
    if (!id) return null;
    try {
      const cur = window._leadDoc;
      if (cur && cur.id === id) return cur;
      return (Array.isArray(window._leads) && window._leads.find((l) => l && l.id === id))
        || (state._cust && state._cust.id === id && state._cust.customer)   // archived, or read on its own
        || null;
    } catch (_) { return null; }
  }
  // The address saved on a customer record ('' when it has none).
  function _savedAddressOf(lead) {
    if (!lead) return '';
    const L = _custMod();
    return String(lead.address || lead.propertyAddress || '').trim()
      || ((L && typeof L.displayAddress === 'function') ? L.displayAddress(lead) : '');
  }
  // The lead as the builder currently has it. The server judges by the address
  // saved on the customer, so that one counts when there is one; the typed
  // address counts where the customer has none (it is saved there before a
  // signature request). The claim fields are the rep's.
  function _kySigningLead() {
    const saved = _linkedLeadForSigning();
    const lead = Object.assign({}, saved || {});
    const c = state.customer || {};
    const cl = state.claim || {};
    if (c.address && !_savedAddressOf(saved)) lead.address = c.address;
    if (cl.number) lead.claimNumber = cl.number;
    if (cl.carrier) lead.insCarrier = cl.carrier;
    return lead;
  }
  // classifyLead → { kyInsurance, insurance, … }, or null if the law module
  // is missing (the callers fail closed on null).
  function _kyClassification() {
    const J = window.NBDJurisdiction;
    if (!J || typeof J.classifyLead !== 'function') return null;
    try {
      const lead = _kySigningLead();
      const j = J.classifyLead(lead, { jobMode: state.jobMode });
      // The saved address decides, as on the server. An address typed here that
      // is in Kentucky still holds an insurance job back: it may be the real one.
      const typed = String((state.customer || {}).address || '').trim();
      if (j && j.insurance && !j.kentucky && typed && typed !== String(lead.address || '').trim()) {
        const jt = J.classifyLead(Object.assign({}, lead, { address: typed }), { jobMode: state.jobMode });
        if (jt && jt.kentucky) return jt;
      }
      return j;
    } catch (_) { return null; }
  }
  function _kySigningBlocked() {
    const j = _kyClassification();
    return !j || j.kyInsurance === true;
  }

  // Why e-mail signing is off, in words that name the real reason:
  //   'ky'          a Kentucky insurance job
  //   'unknown'     an insurance job whose state cannot be read (fail closed)
  //   'not-loaded'  the signing rules did not load (fail closed)
  //   'ok'          not blocked
  const KY_NOTE = 'Kentucky insurance job: sign on this phone or with the generated contract — both carry the ' +
    'KRS 367.624 notices and the cancellation form. E-mail e-signature is off for this job.';
  const KY_UNKNOWN_TYPED = 'We cannot tell which state this job is in, so e-mail signing is off. ' +
    'Add the city, state and ZIP to the address.';
  const KY_NOT_LOADED = 'The signing rules did not load. Reload the page and try again.';
  function _kyCase() {
    const j = _kyClassification();
    if (!j) return 'not-loaded';
    if (j.kyInsurance !== true) return 'ok';
    return j.kentucky ? 'ky' : 'unknown';
  }
  // The sentence for the note under the buttons.
  function _kyNoteText(kind) {
    if (kind === 'not-loaded') return KY_NOT_LOADED;
    if (kind === 'unknown') {
      const saved = _linkedLeadForSigning();
      if (!_savedAddressOf(saved)) return KY_UNKNOWN_TYPED;
      const L = _custMod();
      const who = (L && typeof L.displayName === 'function' && L.displayName(saved)) || 'this customer';
      return 'The address saved on ' + who + '\'s record has no state or ZIP, so e-mail signing is off. ' +
        'Fix the address on the customer, then try again.';
    }
    return KY_NOTE;
  }
  // The sentence for a refused Send for Signature.
  function _kyRefusal() {
    const kind = _kyCase();
    return kind === 'ky' || kind === 'ok' ? KY_SIGN_MSG : _kyNoteText(kind);
  }
  function _applyKySigningGate() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const kind = _kyCase();
    const blocked = kind !== 'ok';
    const sign = document.getElementById('v2signBtn');
    if (sign && sign.classList) sign.classList.toggle('v2-ky-off', blocked);
    const co = document.getElementById('v2cosign');
    if (co && co.classList) co.classList.toggle('v2-ky-off', blocked);
    const note = document.getElementById('v2kyNote');
    if (note) { note.hidden = !blocked; if (blocked) note.textContent = _kyNoteText(kind); }
    // The contract carries the Kentucky notices: only a Kentucky job can have it.
    const kc = document.getElementById('v2kyContractBtn');
    if (kc) kc.hidden = kind !== 'ky';
  }

  // The generated contract (document-generator.js) — it prints the Kentucky
  // notices + cancellation form for this job. Saves the estimate first so the
  // contract reads the current numbers, then hands off to the same
  // prerequisites + pre-flight chain the customer page's Contract chip uses.
  async function openKyContract() {
    const toast = (m, t) => { if (window.showToast) window.showToast(m, t); };
    // No customer: the card asks who is signing (2026-12-10); without the card
    // on the page, the older message.
    const who = await _ensureCustomer('sign');
    if (who === 'cancel' || who === 'skip') { toast(MSG_SIGN_PICK, 'warning'); return; }
    const leadId = state.leadId || (state.customer && state.customer.leadId) || null;
    if (!leadId) { toast('Link this estimate to a customer first — the contract is generated from the customer file.', 'error'); return; }
    if (!window._v2SavedEstimateId) {
      const id = await save();
      if (!id) { toast('Save the estimate first — the contract reads it.', 'error'); return; }
    }
    close();
    const reg = window.__NBD_CALL_REGISTRY;
    if (reg && typeof reg._generateDocWithPreflight === 'function') { reg._generateDocWithPreflight('contract', leadId); return; }
    const run = () => {
      if (window.DocPreflight && typeof window.DocPreflight.open === 'function') window.DocPreflight.open('contract', leadId);
      else toast('Document generator is still loading — open the customer and tap Contract.', 'warning');
    };
    if (!window.DocPreflight && window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') {
      window.ScriptLoader.loadBundle('docgen').then(run, run);
    } else run();
  }

  // ═════════════════════════════════════════════════════════
  // SEND TO HOMEOWNER / SIGN ON THIS PHONE (2026-10-03)
  //
  // "Create Deal Room" never called save(): the estimate the homeowner was
  // shown was never stored (no primary estimate, no job value on the lead),
  // then the builder closed and jumped to the Close Board. Now one flow:
  //   1. save the estimate (save() — _saveEstimate stamps primaryEstimateId +
  //      jobValue on the lead; a second tap UPDATES the same estimate)
  //   2. create the deal (or refresh this estimate's open deal)
  //   3. mint the /deal/<token> accept link
  //   4a. Send: the phone's share sheet (navigator.share), else Messages /
  //       Mail (sms: / mailto:) — the rep's own phone sends; nothing is sent
  //       from the server. The builder stays open.
  //   4b. Sign on this phone: open the accept page in-app (signature pad +
  //       the Kentucky notices); acceptance runs through submitDealAcceptance
  //       like any homeowner link — no e-mail needed.
  // ═════════════════════════════════════════════════════════

  // Tier prices for the deal: the per-SQ map when there is one; an insurance
  // estimate offers only the package it was priced on; a cash line-item
  // estimate offers its own tier plus each tier whose rows were built for the
  // save (_tierBuildsFor — R6-2-3, Jo 2026-10-07: a tier the estimate can't be
  // rebuilt at is never offered; the server refuses it too).
  function _dealPricesFor(estimate) {
    if (!estimate) return null;
    let src;
    if (estimate.prices && Object.keys(estimate.prices).some((k) => Number(estimate.prices[k]) > 0)) src = estimate.prices;
    else if (state.jobMode === 'insurance') src = { [state.tier]: estimate.total };
    else {
      src = { [String(estimate.tier || state.tier)]: estimate.total };
      const builds = _tierBuildsFor(estimate);
      if (builds) Object.keys(builds.tiers).forEach((t) => { src[t] = builds.tiers[t].grandTotal; });
    }
    const out = {};
    _v2Tiers().forEach((t) => { const v = Number(src && src[t]); if (v > 0) out[t] = v; });
    return Object.keys(out).length ? out : null;
  }

  // The line under a button. An error on it is also a toast and the line is
  // scrolled into view: on a phone the line is small and the "saved" toast sat
  // on top of it (2026-12-10). `toasted`: the caller raises its own toast.
  // The result of a send, good or bad, goes to the MIDDLE of the scrolling area
  // (2026-12-14): at 390x844 the line sat in the last 85px, under the bar with
  // Back and Total, and "Sent to ..." was there but out of sight.
  function _lineIntoView(el) {
    try { if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' }); } catch (_) { /* a closed builder */ }
  }
  function _statusSetter(id) {
    return (msg, kind, toasted) => {
      const el = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null;
      if (kind === 'error' && msg && !toasted) _toast(msg, 'error');
      if (!el) return;
      el.textContent = msg || '';
      if (el.classList) el.classList.toggle('v2-status-err', kind === 'error');
      if ((kind === 'error' || kind === 'ok') && msg) _lineIntoView(el);
    };
  }

  // ── Full packet / Paperwork only (2026-10-04) ──────────────────────────
  // The rep's choice, remembered per user (deal-packet.js → userSettings).
  // Kept OUT of state: a new estimate must not reset it to the default.
  let _packetChoice = null;
  // Photos Jo deselected, for the lead they belong to.
  let _packetOff = { leadId: null, ids: [] };
  function _DP() { return window.NBDDealPacket || null; }
  function packetChoice() {
    if (_packetChoice) return _packetChoice;
    const DP = _DP();
    return DP ? DP.current() : 'full';
  }
  function _packetLeadId() { return state.leadId || (state.customer && state.customer.leadId) || null; }
  function _packetExcluded() {
    const lid = _packetLeadId();
    if (_packetOff.leadId !== lid) _packetOff = { leadId: lid, ids: [] };
    return _packetOff.ids;
  }
  // The lead's photos the full packet offers (up to 6, best first).
  function _packetCandidates() {
    const DP = _DP();
    const list = (state._leadPhotos && state._leadPhotos.list) || [];
    if (!DP) return [];
    return DP.candidates(list, {
      uid: (window._user && window._user.uid) || null,
      estimatePhotoIds: (state.photos || []).map((p) => p.id).filter(Boolean),
    });
  }
  // The IDs that go on the deal — none on a paperwork packet.
  function packetPhotoIds() {
    if (packetChoice() !== 'full') return [];
    const off = _packetExcluded();
    return _packetCandidates().map((p) => p.id).filter((id) => off.indexOf(id) === -1);
  }
  function setPacket(v) {
    const DP = _DP();
    _packetChoice = DP ? DP.normalize(v) : (v === 'paperwork' ? 'paperwork' : 'full');
    if (DP) DP.remember(_packetChoice);
    renderPacket();
    return _packetChoice;
  }
  function togglePacketPhoto(id) {
    const off = _packetExcluded();
    const i = off.indexOf(id);
    if (i >= 0) off.splice(i, 1); else off.push(id);
    renderPacket();
  }
  function renderPacket() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const pk = packetChoice();
    const full = document.getElementById('v2packetFull');
    const paper = document.getElementById('v2packetPaper');
    if (full && full.classList) { full.classList.toggle('active', pk === 'full'); if (full.setAttribute) full.setAttribute('aria-pressed', String(pk === 'full')); }
    if (paper && paper.classList) { paper.classList.toggle('active', pk === 'paperwork'); if (paper.setAttribute) paper.setAttribute('aria-pressed', String(pk === 'paperwork')); }
    const hint = document.getElementById('v2packetHint');
    const grid = document.getElementById('v2packetPhotos');
    const e = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    if (pk !== 'full') {
      if (hint) hint.textContent = 'Estimate, terms and signature — no photos.';
      if (grid) { grid.innerHTML = ''; grid.hidden = true; }
      return;
    }
    const cands = _packetCandidates();
    const off = _packetExcluded();
    const on = cands.filter((p) => off.indexOf(p.id) === -1).length;
    if (hint) {
      hint.textContent = 'Estimate, ' + (on ? on + ' inspection photo' + (on === 1 ? '' : 's') : 'no photos') +
        ', scope, warranty and reviews.' + (cands.length ? ' Tap a photo to leave it out.' : '');
    }
    if (!grid) return;
    grid.innerHTML = cands.map((p) => {
      const isOff = off.indexOf(p.id) !== -1;
      return '<button type="button" class="v2-packet-ph' + (isOff ? ' off' : '') + '" data-action="toggle-packet-photo" data-arg="' + e(p.id) + '"' +
        ' aria-pressed="' + (!isOff) + '" aria-label="' + (isOff ? 'Add' : 'Leave out') + ' this photo">' +
        '<img src="' + e(p.url) + '" alt="" loading="lazy"><span class="v2-packet-check">✓</span></button>';
    }).join('');
    grid.hidden = !cands.length;
  }
  // Line names only — the deal page's "What's included" (no cost, no qty).
  // `several`: more than one package is offered, so a part that changes with the
  // package is not named: the list read one shingle under every price.
  const _SLOT_WORDS = { shingle: 'Shingles', underlayment: 'Underlayment', iceWater: 'Ice and water shield', starter: 'Starter shingles', ridge: 'Hip and ridge cap', nails: 'Roofing nails', vent: 'Roof vents' };
  function _scopeNames(estimate, several) {
    const out = [], rs = window.NBDRoofSystems;
    ((estimate && estimate.lines) || []).forEach((l) => {
      if (!l || (l.quantity != null && !(Number(l.quantity) > 0))) return;   // a line at 0 is not work we do
      let n = String(l.name || l.description || '').replace(/ — Garage roof\. Roof size used .*$/, ', garage roof').split(' — Roof size used for this estimate')[0].trim();
      const slot = (several && rs && rs.slotOf) ? (rs.slotOf(l.code) || (/^RFG VNT-(FLOW|ROTO)$/.test(l.code) ? 'vent' : null)) : null;
      if (slot) n = _SLOT_WORDS[slot] + ' for the package you choose' + (/, garage roof$/.test(n) ? ', garage roof' : '');
      else if (several && /^JT PKG-/.test(String(l.code || ''))) n = 'Roof system for the package you choose' + (/, garage roof$/.test(n) ? ', garage roof' : '');
      if (n && out.indexOf(n) === -1 && out.length < 40) out.push(n);
    });
    // The roof details the rep picked, in the same list (2026-12-28).
    out.push(..._roofDetailNamesOf(estimate));
    return out;
  }
  // What the deal page lists as included. One price on the page: its lines with the numbers the rep picked. Several
  // packages: names only, because line prices belong to one package.
  function _dealScopeOf(estimate, prices) {
    const p = Object.values(prices), picked = (p.length === 1 && Math.round(p[0] * 100) === Math.round(estimate.total * 100)) ? _customerLinesOf(estimate) : null;
    if (picked && picked.numbers) return { scopeLines: picked.rows, scopeSummary: _roofDetailNamesOf(estimate) };
    return { scopeLines: null, scopeSummary: _scopeNames(estimate, p.length > 1) };
  }
  function _roofDetailNamesOf(estimate) {
    const S = window.NBDEstimateScope;
    return (S && S.roofDetailNames && _roofDetailsPrint(estimate)) ? S.roofDetailNames(state.roofDetails) : [];
  }

  // { good: 'GAF Timberline NS', ... } for the packages offered, so the page still says
  // which shingle each price buys. NBD's lineup only; {} when the maker is unknown.
  function _packageShingles(estimate, prices) {
    const rs = window.NBDRoofSystems, out = {}, keys = Object.keys(prices || {});
    if (!rs || !rs.isPlatform() || keys.length < 2) return out;
    const lines = (estimate && estimate.lines) || [], tier = estimate.tier || state.tier;
    const own = rs.shingleOf(lines), brand = _v2OtherCardsBrand(tier) || rs.makerOf(own);
    if (!own || !rs.SYSTEMS[brand]) return out;
    const line = lines.find((l) => l && l.code === own);
    keys.forEach((t) => {
      const c = /^(good|better|best)$/.test(t) && rs.tierCard({ tier: t, lines, selected: t === tier, shingleName: line && line.name, brand });
      if (c) out[t] = c.subtitle.split(' · ')[0];
    });
    return out;
  }

  // The house-minimum words for the deal page: a per-square estimate's own, or a
  // Job Template roof line's, which carries them in its name.
  function _roofMinNoteOf(estimate) {
    const R = window.NBDCustomerEstimateRows;
    const own = (R && typeof R.minRoofNote === 'function') ? R.minRoofNote(estimate) : '';
    if (own) return own;
    const said = ((estimate && estimate.lines) || []).filter((x) => x && / — (Garage roof\. )?Roof size used for this estimate/.test(String(x.name || '')))
      .map((l) => String(l.name).split(' — ').slice(1).join(' — '));
    const unit = ' One roofing square = 100 square feet.';   // said once, at the end
    return said.length > 1 ? said.map((t) => t.replace(unit, '')).join(' ') + unit : (said[0] || '');
  }

  let _dealBusy = false;
  let _dealFrom = '';   // which button is saving first: 'homeowner' | 'phone' ('' = the Save button)
  let _lastShare = null;

  // Steps 1–3. Resolves { deal, url } or null (the reason is on `say`).
  async function _prepareDealLink(say, sending) {
    let estimate = effectiveEstimate();
    if (!estimate) { say('Add line items to the scope first.', 'error'); return null; }
    // Before the customer card, as in sendForSignature: no customer for a send that cannot be saved.
    const _unpriced = _unpricedRefusal(estimate);
    if (_unpriced) { say(_unpriced + ' Nothing was sent.', 'error'); return null; }
    const c = state.customer || {};
    const name = (c.name || '').trim();
    if (!name) { say('Add the customer name (Customer step) first.', 'error'); return null; }
    // The customer comes first (2026-12-10): a deleted one cannot be sent for;
    // with none, the card asks, worded for a send. "Send without a customer"
    // is asked once per estimate, and the save below does not ask again.
    if (await _customerGone()) { say(MSG_DELETED_SEND, 'error'); return null; }
    if ((await _ensureCustomer('send')) === 'cancel') { say(MSG_SEND_PICK, 'error'); return null; }
    estimate = effectiveEstimate() || estimate;   // the customer's claim details may have filled in
    let prices = _dealPricesFor(estimate);
    if (!prices) { say('Price the estimate first — no package has a total yet.', 'error'); return null; }
    // Margin floor: every package this link offers (Jo, 2026-11-17), before the
    // save, so a confirm's private note is saved with it.
    if (!(await _floorGate(estimate, say, { allPackages: true }))) return null;
    // "Use this price" may have raised the estimate: re-read it, so the link
    // carries the prices the homeowner is quoted, not the ones from before.
    estimate = effectiveEstimate();
    prices = _dealPricesFor(estimate);
    if (!estimate || !prices) { say('Price the estimate first — no package has a total yet.', 'error'); return null; }

    if (!(await _askLastDay(say, sending))) return null;

    // 1. Save. Re-sending the same estimate updates it instead of adding a
    //    copy; save() pins it, runs the signed / changed-elsewhere checks and
    //    clears the edit id afterwards so it can't leak into the next session.
    say('Saving the estimate…');
    const estimateId = await save();
    if (!estimateId) { _notSaved(say); return null; }

    // 2. The Close Board engine loads with its view; load it here if needed.
    if ((!window.CloseBoard || typeof window.CloseBoard.getAcceptLink !== 'function')
        && window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') {
      try { await window.ScriptLoader.loadBundle('closeboard'); } catch (_) { /* checked below */ }
    }
    const CB = window.CloseBoard;
    if (!CB || typeof CB.createFromEstimate !== 'function' || typeof CB.getAcceptLink !== 'function') {
      say('The deal page did not load — check signal and try again.', 'error');
      return null;
    }
    const cl = state.claim || {};
    const j = _kyClassification();
    const leadData = {
      id: c.leadId || state.leadId || null,
      estimateId,
      name,
      email: (c.email || '').trim(),
      phone: c.phone || '',
      address: c.address || '',
      insCarrier: cl.carrier || '',
      claimNumber: cl.number || '',
      deductible: Number(cl.deductible) || 0,
      // Insurance by the same test the builder's Kentucky gate uses, so the
      // deal page prints the KY notices for exactly the jobs gated here.
      insuranceClaim: !!(j && j.insurance) || state.jobMode === 'insurance'
    };
    let deal;
    // The packet chosen above (2026-10-04): photo IDs only, never URLs.
    const packet = packetChoice();
    // The deposit inputs the saved estimate carries (review R2-2-5): the deal
    // page prices each tier through deposit-rule.js fromEstimate on these —
    // the same mode / claim / address the estimate, contract and invoice use.
    const _ov = estimate.depositPlan && estimate.depositPlan.override;
    const _DR = window.NBDDepositRule;
    const depositBasis = {
      mode: estimate.mode || state.jobMode,
      claim: { deductible: cl.deductible, acv: cl.acv },
      addr: c.address || '',
      depositPlan: _ov ? { override: _ov } : null,
      payTerms: (_DR && _DR.payTermsOf) ? _DR.payTermsOf(estimate) : null,
      // Ohio ORC 4722.04 inputs (2026-10-11): the deal page's tier deposits
      // must apply the same special-order / construction-loan the estimate did.
      specialOrderAmount: (state.specialOrderAmount > 0) ? Number(state.specialOrderAmount) : null,
      constructionLoan: state.constructionLoan === true,
      depositStamp: estimate.depositPlan || null,
    };
    // The fields estimateWarranty() reads (2026-10-07, audit H4): the deal
    // room prints a repair's or Job Template job's own warranty on its cards,
    // never a roofing tier's. `prices` stays out — it would read as per-SQ.
    const jobType = Object.assign({}, _jobTypeFieldsOf(estimate) || {}, {
      workKind: estimate.workKind || state.workKind || null,
      priceMode: estimate.priceMode || state.mode || null,
      ..._ownWarranty(estimate),
      // Flat prices only: no package, so the deal page never prints a roof package's warranty.
      ...(window.NBDCustomerEstimateRows?.tierApplies(estimate) === false ? { tierApplies: false } : {}),
    });
    const dealEst = { id: estimateId, prices, packet, packetPhotoIds: packetPhotoIds(), ..._dealScopeOf(estimate, prices), shingleNames: _packageShingles(estimate, prices), roofMinNote: _roofMinNoteOf(estimate), depositBasis, jobType,
      ...(_coverNoteText(estimate) ? { coverNote: _coverNoteText(estimate) } : {}),
      roofMaker: (function () {   // whose warranty the deal cards may name
        const rs = window.NBDRoofSystems, own = rs && rs.shingleOf(estimate.lines);
        return own ? (_v2OtherCardsBrand(estimate.tier || state.tier) || rs.makerOf(own) || 'other') : null;
      })() };
    try { deal = CB.createFromEstimate(dealEst, leadData); }
    catch (e) {
      console.error('[v2] deal create failed:', e);
      say('Could not create the deal — try again.', 'error');
      return null;
    }
    if (!deal || !deal.id) { say('Could not create the deal — try again.', 'error'); return null; }

    // 3. Upload the page + mint the single-use accept link.
    say('Creating the homeowner link…');
    let url = null;
    try { url = await CB.getAcceptLink(deal); } catch (e) { url = null; }
    if (!url) {
      // A refusal that asking again cannot change (a teammate's estimate, no permission, already accepted)
      // keeps its own words on the line, with no "try again"; the toast is gone in 4 s.
      const why = (typeof CB.linkRefusal === 'function') ? CB.linkRefusal(deal.id) : null;
      if (why && why.retry === false && why.text) say(why.text, 'error', true);
      else say('Could not create the link — see the message and try again.', 'error');
      return null;
    }
    if (state.coverNote) { state._coverSent = true; _paintCoverNote(); }   // the server locked it with the link
    return { deal, url };
  }

  function _brandName() {
    try {
      const b = (typeof window._brand === 'function') ? window._brand() : null;
      return (b && (b.legalName || b.name)) || '';
    } catch (_) { return ''; }
  }
  function _shareMessage(name, url) {
    const first = String(name || '').trim().split(/\s+/)[0] || 'there';
    // One trailing period comes off: the sentence adds its own ("Sample Roofing Co." read "Co..").
    const brand = String(_brandName() || '').trim().replace(/\.$/, '');
    return 'Hi ' + first + '! Here\'s your roof estimate' + (brand ? ' from ' + brand : '') +
      '. Compare the options and sign here: ' + url;
  }
  function _escAttr(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function _smsHref(phone, body) {
    const digits = String(phone || '').replace(/[^\d+]/g, '');
    return digits.replace(/\D/g, '').length >= 7 ? 'sms:' + digits + '?&body=' + encodeURIComponent(body) : '';
  }
  function _mailHref(email, body) {
    if (!email || email.indexOf('@') === -1) return '';
    const brand = _brandName();
    return 'mailto:' + encodeURIComponent(email) + '?subject=' + encodeURIComponent('Your roof estimate' + (brand ? ' — ' + brand : '')) +
      '&body=' + encodeURIComponent(body);
  }
  // The rep's fallback controls under the button: Share / Text / Email / Copy.
  // Plain links, so each tap is a fresh user gesture (iOS won't open a share
  // sheet or a sms: link after a long await).
  function _renderShareBox() {
    const box = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('v2shareBox') : null;
    if (!box || !_lastShare) return;
    const s = _lastShare;
    const sms = _smsHref(s.phone, s.text);
    const mail = _mailHref(s.email, s.text);
    const canShare = typeof navigator !== 'undefined' && navigator && typeof navigator.share === 'function';
    box.innerHTML =
      (canShare ? '<button type="button" class="v2-share-act" data-action="share-native">📤 Share…</button>' : '') +
      (sms ? '<a class="v2-share-act" data-action="share-mark" data-arg="sms" href="' + _escAttr(sms) + '">💬 Text</a>' : '') +
      (mail ? '<a class="v2-share-act" data-action="share-mark" data-arg="email" href="' + _escAttr(mail) + '">✉️ Email</a>' : '') +
      '<button type="button" class="v2-share-act" data-action="share-copy">📋 Copy link</button>' +
      '<div class="v2-share-url">' + _escAttr(s.url) + '</div>';
    box.hidden = false;
  }
  // R6-3-2 (2026-10-07): Messages with the estimate link written in used to
  // open with no STOP / Do Not Text / texting-hours check — from the 💬 Text
  // link AND from the automatic hand-off after the link mints. Both now ask
  // the server's "ok to text?" (phone-share.js checkText → phoneTextAction)
  // first. → { ok:true } or { ok:false, reason } (reason already toasted).
  async function _okToTextShare(s) {
    const PS = (typeof window !== 'undefined') ? window.NBDPhoneShare : null;
    const leadId = state.leadId || (state.customer && state.customer.leadId) || '';
    let chk = null;
    try {
      // No customer yet (a typed name and number): ask about the number alone.
      // An empty customer id is refused before the server is asked.
      chk = (PS && typeof PS.checkText === 'function') ? await PS.checkText(leadId ? { phone: s.phone, leadId } : { phone: s.phone, recipient: 'number' }) : null;
    } catch (_) { chk = null; }
    if (chk && chk.ok === true) return { ok: true };
    const reason = (chk && chk.reason) || 'Couldn’t check whether this customer can be texted — nothing was sent. Reload and try again.';
    if (window.showToast) window.showToast(reason + ' Use Email or Copy link instead.', 'error');
    return { ok: false, reason };
  }
  async function _textShare() {
    const s = _lastShare;
    if (!s) return 'none';
    const href = _smsHref(s.phone, s.text);
    if (!href) return 'none';
    const chk = await _okToTextShare(s);
    if (!chk.ok) return 'blocked';
    _markShared('sms');
    try { window.location.href = href; } catch (_) {}
    return 'sms';
  }
  function _markShared(via) {
    if (!_lastShare) return;
    try { if (window.CloseBoard && typeof window.CloseBoard.markShared === 'function') window.CloseBoard.markShared(_lastShare.dealId, via); } catch (_) {}
  }
  // navigator.share, else Messages (phone on file), else Mail (email on file).
  // `auto` = called right after the link was minted (not from a tap).
  async function _shareNative(auto) {
    const s = _lastShare;
    if (!s) return 'none';
    const nav = (typeof navigator !== 'undefined') ? navigator : null;
    if (nav && typeof nav.share === 'function') {
      try {
        await nav.share({ title: 'Your roof estimate', text: s.text.replace(s.url, '').trim(), url: s.url });
        _markShared('link');
        if (window.showToast) window.showToast('✓ Shared', 'success');
        return 'shared';
      } catch (e) {
        // AbortError = the rep closed the sheet. NotAllowedError = the tap's
        // activation expired during the save — the Share button below works.
        return (e && e.name === 'AbortError') ? 'cancelled' : 'blocked';
      }
    }
    if (!auto) return 'none';
    // A phone on file → Messages, but only after the "ok to text?" (R6-3-2).
    if (_smsHref(s.phone, s.text)) return _textShare();
    const href = _mailHref(s.email, s.text);
    if (!href) return 'none';
    _markShared(href.indexOf('sms:') === 0 ? 'sms' : 'email');
    try { window.location.href = href; } catch (_) {}
    return href.indexOf('sms:') === 0 ? 'sms' : 'email';
  }
  async function _copyShareLink() {
    if (!_lastShare) return;
    let okCopy = false;
    try { await navigator.clipboard.writeText(_lastShare.url); okCopy = true; } catch (_) { okCopy = false; }
    _markShared('link');
    if (window.showToast) window.showToast(okCopy ? 'Link copied' : 'Link ready — copy it from below', okCopy ? 'success' : 'info');
  }

  async function sendToHomeowner() {
    if (_dealBusy) return 'busy';
    _dealBusy = true;
    _dealFrom = 'homeowner';
    const btn = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('v2sendHoBtn') : null;
    const say = _statusSetter('v2shareStatus');
    if (btn) btn.disabled = true;
    try {
      const r = await _prepareDealLink(say, true);
      if (!r) return 'failed';
      const c = state.customer || {};
      _lastShare = {
        dealId: r.deal.id, url: r.url,
        name: c.name || '', phone: c.phone || '', email: (c.email || '').trim(),
        text: _shareMessage(c.name, r.url)
      };
      _renderShareBox();
      say('✓ Link ready — send it from your phone.', 'ok');
      return await _shareNative(true);
    } finally {
      _dealBusy = false;
      _dealFrom = '';
      if (btn) btn.disabled = false;
    }
  }

  async function signOnThisPhone() {
    if (_dealBusy) return 'busy';
    _dealBusy = true;
    _dealFrom = 'phone';
    const say = _statusSetter('v2signStatus');
    // Open the tab INSIDE the tap — Safari blocks window.open after an await.
    // Not when a question about the customer comes first (the tab would cover
    // it): "Open the signing page" below opens it on the next tap.
    let w = null;
    if (!_customerQuestionDue('send')) { try { w = (typeof window.open === 'function') ? window.open('', '_blank') : null; } catch (_) { w = null; } }
    try {
      const r = await _prepareDealLink(say);
      if (!r) { if (w) { try { w.close(); } catch (_) {} } return 'failed'; }
      if (w && !w.closed) {
        try { w.location.href = r.url; say('Signing page open — hand the phone to the homeowner.', 'ok'); return 'opened'; }
        catch (_) { /* fall through to the link */ }
      }
      // Popup blocked: a plain link opens it on the next tap.
      const box = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('v2shareBox') : null;
      if (box) {
        box.innerHTML = '<a class="v2-share-act" target="_blank" rel="noopener" href="' + _escAttr(r.url) + '">📱 Open the signing page</a>';
        box.hidden = false;
      }
      say('Tap "Open the signing page", then hand the phone to the homeowner.', 'ok');
      return 'link';
    } finally {
      _dealBusy = false;
      _dealFrom = '';
    }
  }

  if (typeof window.addEventListener === 'function') window.addEventListener('nbd:company-profile-loaded', () => { try { _onRatesLanded(); } catch (e) { console.warn('[EstimateV2UI] repaint after settings loaded:', e); } });

  window.EstimateV2UI = {
    open,
    openBuildScope,
    startCopy,
    close,
    setMode,
    setJobMode,
    updateMeasurement,
    setSearch,
    setCategory,
    addToScope,
    removeFromScope,
    clearScope,
    loadPreset,
    // GAF or TAMKO on this estimate (roof-systems.js); null = another maker's shingle.
    roofBrand: () => _v2RoofBrand(),
    setRoofBrand,
    addScopeEntries,
    // Roof Care Plan (2026-10-05): V3's Repair-or-roof choice lands here.
    setWorkKind,
    // J-021 (2026-12-14): custom flat lines, optional add-ons, O&P / tax opt-in.
    addCustomLine,
    removeOptionalLine,
    pickOption,
    setOptionName,
    setWorkmanshipYears, setWorkmanship,
    setOptIn,
    finalize,
    save,
    saveAsCopy,
    // A new estimate is new (2026-12-10): the kept drafts (estimate-entry.js
    // chooser) and the Draw round trip (estimate-v3-wizard.js drawIt).
    keptDrafts,
    showKeptDrafts,
    markDrawTrip,
    // 2026-10-03: the one homeowner flow (V3's Finish primary calls it too).
    sendToHomeowner,
    signOnThisPhone,
    // The customer card (2026-12-10): the step layer's photos step asks for a
    // customer through it.
    pickCustomer,
    // The signing lock (Assign refuses a signed or out-for-signature estimate).
    lockOf: _lockOf,
    // Quick Measure import (tools.js applyQMData) pushes measurements into
    // an ALREADY-OPEN builder through here — open({importMeasurements})
    // only covers the not-yet-open case. Re-renders so the imported
    // numbers (and the recomputed total) show immediately.
    applyImportedMeasurements: (imp) => { applyImportedMeasurements(imp || {}); render(); },
    getState: () => state,
    // Per-tier totals for the V3 Package cards — the same numbers the
    // homeowner presentation compares (an absent tier reads null).
    tierTotals: () => triTierTotals(effectiveEstimate()),
    // Why this estimate's price is stopped, or '' (the Package cards read it).
    ratesStop: () => _ratesStop(effectiveEstimate()),
    // V3 Photos step: photos taken from inside the estimate (PhotoEngine
    // upload to the linked customer) refresh the pick grid and ride the
    // estimate — a photo shot here is one the rep wants on the quote.
    reloadLeadPhotos: () => loadLeadPhotos(true),
    includePhoto: (photoId) => {
      const on = (state.photos || []).some((p) => p.id === photoId);
      if (!on) togglePhoto(photoId);
    },
    // CRM-046 follow-up (2026-12-14): the one valid-through rule, for the
    // Job Templates proposal and the document generator's proposal terms.
    validThrough: _v2ValidThrough,
    // Test seam — pure builders + reopen helpers, exercised by
    // tests/estimate-v2-payload.test.js.
    _test: {
      chargeOutside: _chargeOutside,   // tests/cash-roof-packages-2026-12-28.test.js
      outsidePackageHtml: _outsidePackageHtml,   // tests/package-decking-2026-12-28.test.js
      presetExtrasHtml: _presetExtrasHtml,   // tests/hail-extras-off-2026-12-28.test.js
      buildEstimatePayload: _buildEstimatePayload,
      buildSavePayload: _buildSavePayload,
      coverNoteFacts: _coverNoteFacts, coverNoteKey: _coverNoteKey, coverNoteText: _coverNoteText, coverNoteFromSaved: _coverNoteFromSaved,   // tests/estimate-cover-note-2026-12-29.test.js
      typedDay: _v2TypedDay, termProblem: _v2TermProblem,   // tests/send-term-2026-12-28.test.js
      validThrough: _v2ValidThrough,   // tests/crm-ui-g6-2026-12-14.test.js (CRM-046)
      reconstructEstimateFromSaved: _reconstructEstimateFromSaved,
      rehydrateFromSaved: rehydrateFromSaved,
      effectiveEstimate: effectiveEstimate,
      paintRoofDetails: _paintRoofDetails,   // tests/valley-maker-reminder-2026-12-28.test.js
      setLineView: _setLineView, customerLinesOf: _customerLinesOf, dealScopeOf: _dealScopeOf,   // tests/quote-line-switches-2026-12-29.test.js
      setRoofDetail: _setRoofDetail, addScopeEntries: addScopeEntries, loadPreset: loadPreset, setJobMode: setJobMode,   // tests/valley-metal-charge-2026-12-28.test.js
      dealPricesFor: _dealPricesFor, scopeNames: _scopeNames, packageShingles: _packageShingles,
      roofMinNoteOf: _roofMinNoteOf,   // tests/garage-roof-beside-house-2026-12-27.test.js
      claimVersionEstimate: claimVersionEstimate,   // tests/estimate-claim-version-2026-12-17.test.js
      applyNote: applyNote,   // tests/estimate-reopen-min-job-2026-11-14.test.js
      enforceTierShingles: _v2EnforceTierShingles, lineKeys: _lineKeys, applyQtyOverride: applyQtyOverride,   // tests/repeated-lines-2026-12-28.test.js
      applyLineCost: applyLineCost,   // tests/estimate-leftovers-2026-12-26.test.js
      importQuickMeasure: importQuickMeasure,   // tests/quickmeasure-import-2026-12-25.test.js
      applyMeasurementResult: applyMeasurementResult,   // the one place a vendor report enters the builder; tests/estimate-two-copies-2026-12-10.test.js
      marginLineHtml: _marginLineHtml,   // tests/margin-floor-display-2026-11-17.test.js
      crewView: _crewView, renderCrew: _renderCrew, crewTyped: _crewTyped,   // tests/crew-profit-2026-12-25.test.js
      marginBuildupHtml: _marginBuildupHtml,   // tests/margin-check-quote-2026-12-16.test.js
      discountImpactHtml: _discountImpactHtml,   // tests/discount-impact-2026-12-17.test.js
      discountInputCents: _discountInputCents,
      floorGate: _floorGate,             // tests/margin-floor-gate-2026-11-17.test.js
      floorRaisePlan: _floorRaisePlan,   // tests/margin-floor-use-price-2026-11-17.test.js
      floorRaiseApply: _floorRaiseApply,
      floorRateAdd: _floorRateAdd,       // tests/margin-floor-part3-2026-11-17.test.js
      offeredPackageViews: _offeredPackageViews,   // tests/margin-floor-finish-2026-11-17.test.js
      marginLineFor: function (est) { return _marginLineHtml(est); },
      setTierChoice: setTierChoice,   // tests/roof-systems-2026-12-22.test.js
      floorConfirm: function (v) { if (arguments.length) state.floorConfirm = v; return state.floorConfirm; },
      collectDraft: collectDraft,
      getState: () => state,
      // Display helpers. Pure, and the two that decide whether the scope
      // panel tells the rep the truth about quantity and price —
      // tests/estimate-scope-display.test.js.
      fmtQty: fmtQty,
      lineRetail: lineRetail,
      shopRepairMinimum: shopRepairMinimum,
      shopLineItemRates: shopLineItemRates,
      // Close flow (2026-10-03) — tests/close-flow-2026-10-03.test.js.
      kySigningBlocked: _kySigningBlocked,
      applyKySigningGate: _applyKySigningGate,
      // Save Again / Save as copy — tests/estimate-save-again-2026-11-14.test.js.
      applySaveCopyGate: _applySaveCopyGate,
      dealPricesFor: _dealPricesFor,
      tierBuildsFor: _tierBuildsFor,
      sendForSignature: sendForSignature,
      sendToHomeowner: sendToHomeowner,
      signOnThisPhone: signOnThisPhone,
      lastShare: () => _lastShare,
      // tests/estimate-new-is-new-2026-12-10.test.js
      lastSignLink: () => _lastSignLink,
      isDirty: _isDirty, openRowEditor: _openRowEditor, closeRowEditor: _closeRowEditor, commitRowEditor,
      // R6-3-2 (2026-10-07): the 💬 Text link's "ok to text?" gate.
      _textShare: _textShare,
      // Deal packet (2026-10-04) — tests/deal-packet-2026-10-04.test.js.
      setPacket: setPacket,
      packetChoice: packetChoice,
      packetPhotoIds: packetPhotoIds,
      togglePacketPhoto: togglePacketPhoto,
      renderPacket: renderPacket,
      // Call to Close P1 — tests/call-to-close-estimate-prefill-2026-11-09.test.js.
      callPrefill: {
        applied: () => (_callPrefill ? _callPrefill.applied.slice() : []),
        templates: () => (_callPrefill ? _callPrefill.templates.slice() : []),
        clear: _callPrefillClear,
        acted: _callUserActed,
        isAct: _callIsAct,
        suggested: () => (_callPrefill && _callPrefill.suggested ? _callPrefill.suggested.slice() : []),
        template: _callPrefillTemplate,
        panelHtml: _callPanelHtml,
        sqftHintHtml: _callSqftHintHtml,
      },
    },
  };

  // Global launchers matched in dashboard.html
  window.openEstimateV2Builder = open;
  window.closeEstimateV2Builder = close;

  console.log('[EstimateV2UI] Modal builder ready. Trigger: openEstimateV2Builder()');
})();
