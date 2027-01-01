/**
 * NBD Pro — Job Templates Library UI (v1)
 *
 * Renders the Job Templates view (#jobTemplatesContainer) and drives the
 * pick → configure (preconfirm) → preview → create-estimate flow on top of
 * the window.JobTemplates engine (job-templates.js, same lazy bundle).
 *
 * Contract (job-template-spec.md, "Runtime architecture" item 3):
 *   window.JobTemplatesUI = { render, reRender, openPicker,
 *                             openPickerForScope, openPreconfirm, closeModal,
 *                             clearBandCache }
 *   __NBD_CALL_REGISTRY.renderJobTemplatesLibrary = render  (registry-only
 *     since Globals Tranche 3 T3-C, 2026-09-18 — no longer a window alias)
 *
 * "COST NOT SET" IS A REAL STATE (2026-08-18). Job-template custom-item costs
 * are tenant-owned now (catalogCosts/{companyId}.jtCosts — they used to ship
 * in the public data file). A tenant with no cost book gets a complete scope
 * of work with NO price on those lines: no card price band, '—' in the
 * proposal's rate/total columns, a "Cost not set" chip, and a banner saying
 * how many items are excluded from the total. Never $0.00, never a fabricated
 * margin.
 *
 * THE COST EDITOR (PR-C, 2026-08-19). Entering costs in-product is now
 * possible: the per-item editor row carries Material and Labor $/unit fields.
 * Three properties hold them together and none is optional —
 *
 *   GATED. Rendered only behind canEditCosts(), which mirrors firestore.rules
 *   for catalogCosts/{companyId}. A viewer or sales_rep sees no cost field at
 *   all, because the rule would refuse their write and they would discover
 *   that at quote time rather than at edit time. The gate is an affordance,
 *   not the boundary — the rule is the boundary, and the write path reports a
 *   refusal honestly regardless, since claims can be stale.
 *
 *   STAGED. Edits sit in edState.costEdits until Save. These are COMPANY-wide
 *   values shared by every rep, so Cancel must mean cancel and a half-typed
 *   "4" must never briefly become everyone's cost.
 *
 *   NEVER ON THE TEMPLATE. Costs are keyed jt-<slug(templateId)>-<index> and
 *   written to the company cost book directly — never onto item.custom, which
 *   is uid-scoped and re-embedding them there is precisely the leak this
 *   migration removed. It also means setting a cost on a DEFAULT template does
 *   not force a fork.
 *
 * The per-line $ / unit override on the insert modal remains how anyone quotes
 * an item whose cost is still unset.
 *
 * UPGRADES & ADD-ONS (stage 2, 2026-09-25). The build screen carries an
 * Upgrades card (about three slots, the rest behind "More"; leaf protection
 * is one pick-one block starting on None) and a full-screen "Show homeowner"
 * page. Both are UI over JobTemplates.upgradeOffers / applyUpgrades and
 * window.NBDUpgrades; the rules and the WHY are at the UPGRADES section
 * below and in documentation/projects/UPGRADES-ADDONS-DESIGN-2026-09-25.md.
 *
 * Repo rules honored here:
 *  - CSP: ZERO inline handlers anywhere (incl. JS-generated markup). ONE
 *    delegated click listener + one input/change handler, bound once behind
 *    window._NBD_JT_DELEGATE_BOUND (product-library.js pattern), dispatching
 *    on data-jt-action attributes.
 *  - Every interpolated string goes through the local escapeHtml (template
 *    names/descriptions are user-editable → stored-XSS surface).
 *  - Customer-facing money = RETAIL ONLY (retailTotal / retailPerUnit /
 *    resolved total). lineTotal / materialTotal / laborTotal never render
 *    in the preview pane (2026-07-18 money-sweep rule).
 *  - Styles injected once, keyed off the same CSS vars as estimate-v2-ui.js
 *    (var(--s,#111418), var(--orange,#BD5728), ...), mobile responsive.
 */
(function () {
  'use strict';

  // Browser guard — this file is UI-only.
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ══════════════════════════════════════════════════════════════════════
  // Constants
  // ══════════════════════════════════════════════════════════════════════

  // Fallback taxonomy (mirrors job-templates-data.js NBD_JOB_TEMPLATE_CATEGORIES;
  // used only if the engine/data file hasn't populated categories yet).
  var FALLBACK_CATS = {
    roof_repair:      { label: 'Roof Repairs',                 icon: '🔨' },
    leak_flashing:    { label: 'Leak & Flashing',              icon: '💧' },
    gutters_repair:   { label: 'Gutter Repair & Maintenance',  icon: '🧹' },
    gutters_install:  { label: 'Gutter Systems',               icon: '🌧️' },
    soffit_fascia:    { label: 'Soffit & Fascia',              icon: '🪚' },
    ventilation:      { label: 'Ventilation & Energy',         icon: '🌀' },
    roof_replacement: { label: 'Full Roof Replacement',        icon: '🏠' },
    specialty_roofing:{ label: 'Specialty Roofing',            icon: '⭐' },
    storm_emergency:  { label: 'Storm / Emergency / Insurance',icon: '⛈️' },
    exterior:         { label: 'Siding, Windows & Exterior',   icon: '🧱' },
    maintenance:      { label: 'Maintenance & Inspection',     icon: '🔍' }
  };

  // Category accent colors (cards' left border + chips). Distinct hues per key.
  var CAT_COLORS = {
    roof_repair: '#ef4444',  leak_flashing: '#f59e0b',  gutters_repair: '#06b6d4',
    gutters_install: '#0284c7', soffit_fascia: '#8b5cf6', ventilation: '#10b981',
    roof_replacement: '#BD5728', specialty_roofing: '#64748b',
    storm_emergency: '#be123c', exterior: '#3b82f6', maintenance: '#84cc16'
  };

  var JOB_TYPES = {
    repair: 'Repair', replacement: 'Replacement', install: 'Install',
    maintenance: 'Maintenance', inspection: 'Inspection', emergency: 'Emergency'
  };

  var TIERS = ['good', 'better', 'best'];
  var TIER_LABELS = (function () {
    // Joe, 2026-12-22 (J-006 SWP-016): one set of tier names everywhere, the names the homeowner reads
    // (Standard / Preferred / Elite for NBD; another company's own labels). Read live, since
    // the estimate config and company rules can load after this file. Keys stay good/better/best.
    var NBD = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
    var o = {};
    ['economy','good','better','best','beyond'].forEach(function (k) {
      Object.defineProperty(o, k, { enumerable: true, get: function () {
        var c = window.NBD_ESTIMATE_CONFIG;
        return (c && typeof c.tierLabel === 'function' && c.tierLabel(k)) || NBD[k];
      } });
    });
    return o;
  })();
  // The tiers the picker offers: Good/Better/Best; with a roof package
  // template selected, Economy first (Joe, 2026-12-21, J-052) and the
  // template's own tier when it sits outside them (HailGuard is Beyond).
  function tierChoices() {
    var out = TIERS.slice();
    state.selected.forEach(function (id) {
      var t = getTpl(id);
      if (!t || t.pricing !== 'tierRates') return;
      if (out.indexOf('economy') === -1) out.unshift('economy');
      if (TIER_LABELS[t.defaultTier] && out.indexOf(t.defaultTier) === -1) out.push(t.defaultTier);
    });
    return out;
  }

  // Default measurements used to seed the editable panel when every selected
  // template is measurement-driven (measurements: null in the schema).
  var MEAS_DEFAULTS = {
    rawSqft: 2000, pitch: 6, waste: 1.15, ridgeLf: 0, eaveLf: 0, rakeLf: 0,
    hipLf: 0, valleyLf: 0, wallLf: 0, eaveOverhangIn: 0, pipes: 0, chimneys: 0, skylights: 0,
    stories: 1, tearOffLayers: 1, deckReplacePct: 0, cutUpRoof: false, chimneyLarge: false,
    garageSqft: null, garagePitch: 6
  };
  var MEAS_LABELS = {
    rawSqft: 'Roof area (sqft, slope included)', pitch: 'Pitch (/12)', waste: 'Waste factor',
    ridgeLf: 'Ridge (LF)', eaveLf: 'Eave (LF)', rakeLf: 'Rake (LF)',
    hipLf: 'Hip (LF)', valleyLf: 'Valley (LF)', wallLf: 'Wall (LF)', eaveOverhangIn: 'Eave overhang (in)',
    pipes: 'Pipe boots', chimneys: 'Chimneys', skylights: 'Skylights',
    stories: 'Stories', tearOffLayers: 'Tear-off layers',
    deckReplacePct: 'Deck replace %', cutUpRoof: 'Cut-up roof', chimneyLarge: 'Large chimney',
    garageSqft: 'Garage roof area (sqft, slope included)', garagePitch: 'Garage pitch (/12)'
  };

  // ══════════════════════════════════════════════════════════════════════
  // State
  // ══════════════════════════════════════════════════════════════════════

  var state = {
    search: '',
    category: 'all',
    jobType: 'all',
    selected: [],            // ordered template ids
    choices: {},             // templateId -> [{included, qty, qtyTyped, brandCode, unitPriceOverride}]
    collapsed: {},           // templateId -> bool (preconfirm sections)
    tier: 'better',          // used only when a selected template is tierPriced (see tiersApply)
    permit: null,            // "Does this job's town need a permit?" true / false / null = not answered
    ownPrice: null,          // { key, amount }: the price typed for a roof NBD Pro does not price (job-templates.js ownPriceFor)
    repairWarranty: false,   // per-estimate "1-year workmanship warranty" box — repair-kind jobs only, off by default
    warrantyPackage: 'standard', // siding replacement's package (5/10/20-yr labor warranty) — siding jobs only; prices nothing
    jobMode: 'cash',
    workFor: '',             // whose job is on the screen (startWork): '' = no customer
    workLead: null,          // the customer it was last aimed at when it closed unsaved
    taxOn: false,            // "Charge sales tax" — off by default, per estimate (2026-12-14, J-021)
    county: '',              // tax jurisdiction — neutral "Other / My county" default (estimate-v2-ui.js parity; engines fail safe at $150 permit / 7% tax)
    measurements: Object.assign({}, MEAS_DEFAULTS),
    measTyped: {},           // the boxes the rep typed in: kept when a template is added (seedMeasurements)
    areaBasis: { rawSqft: {}, garageSqft: {} }, // how each typed roof area came about (roof-area-basis.js)
    measSeedKey: '',
    measSrc: null, wasteLog: [], wasteFrom: {},   // measure-format.js (switch measureOneFormat)
    measOpen: false,
    step: 'library',         // library | preconfirm | preview | success
    host: 'view',            // 'view' (dashboard container) | 'modal' (picker)
    forScope: false,
    scopeCb: null,
    leadId: null,            // lead-context entry (openPicker({leadId})) — pre-selects the lead in the create step
    createdId: null,
    createdLeadId: null,     // lead the created estimate was attributed to — powers "Send to customer" on the success step
    createdName: '',
    lastResolved: null,
    creating: false,
    asking: false,           // the "who is this for?" card or the attach card is open
    attachMsg: '',           // why Attach a customer did not work (a toast sits under this screen)
    pickedCustomer: null,    // the customer he chose from the card, or looked up (may not be in window._leads)
    // The Create estimate refusal, shown on the preview beside the button
    // (review of #1763, 2026-09-25: a toast sits under #jtModal, unseen).
    createErr: '',
    // Upgrades & Add-ons (stage 2, 2026-09-25) — the build screen's Upgrades
    // card + Show homeowner page. Per estimate: closeModal() resets it, so a
    // pick, a star or a "No thanks" never rides into the next customer's quote.
    upg: freshUpg()
  };

  // picks:    id → true            chosen (a "Make required" item is picked too)
  // qty:      key → typed string   key = 'group:<group>' (one footage for a
  //                                pick-one group) or the upgrade id; blank =
  //                                follow the gutter footage
  // required: id → true            "Make required": base scope, not a choice
  // stars:    id → reason          present = starred; counts only with a reason
  // declined: id → true            the homeowner tapped "No thanks"
  // more:     "More" expanded; homeowner: the Show homeowner page is open;
  // shown:    it was opened at least once for this estimate (saved in the log)
  // notice:   { id, msg } an inline refusal on the card ('*' = the card's
  //           top line), cleared by the next upgrade tap. Inline, not a
  //           toast: the toast layer sits under #jtModal, so a refusal
  //           toasted here was never seen (review of #1763, 2026-09-25).
  function freshUpg() {
    return { picks: {}, qty: {}, required: {}, stars: {}, declined: {}, more: false, homeowner: false, shown: false, notice: null };
  }

  // ── One customer's job at a time (2026-12-22) ──
  // The picks, prices, measurements, mode, county and tier used to stay on the
  // screen after a saved quote and showed up on the next customer's. Now a
  // finished job (saved, sent, inserted, or cleared) leaves a clean screen, and
  // an unsaved one is set aside under its customer and comes back only when that
  // customer opens again. In memory only: a reload starts clean, as before.
  function freshWork() {
    return { selected: [], choices: {}, collapsed: {}, tier: 'better', jobMode: 'cash', county: '', permit: null, ownPrice: null,
      measurements: Object.assign({}, MEAS_DEFAULTS), measTyped: {}, areaBasis: { rawSqft: {}, garageSqft: {} }, measSeedKey: '', measOpen: false, qmNote: '', measSrc: null, wasteLog: [], wasteFrom: {},
      lastPaper: null, lastResolved: null, workLead: null };
  }
  var setAside = {};
  function startWork(who) {
    var key = String(who || '');
    if (key === state.workFor) return;
    // Built with no customer, then aimed at this one: it is this customer's.
    if (key && !setAside[key] && !state.workFor && state.workLead === key) { state.workFor = key; return; }
    var mine = {};
    Object.keys(freshWork()).forEach(function (k) { mine[k] = state[k]; });
    if (state.selected.length) setAside[state.workFor] = mine;
    Object.assign(state, setAside[key] || freshWork());
    delete setAside[key];
    state.workFor = key;
  }
  function finishWork(who) {
    if (who === undefined || who === state.workFor) Object.assign(state, freshWork());
    else delete setAside[who];
    state.floorNote = null; // a yes to going under the margin floor was for that one estimate
  }

  // costEdits: jt-cost-book key → {materialCost, laborCost}, staged while the
  // editor is open and flushed on Save. Staged rather than written on keystroke
  // because these are COMPANY-WIDE values — Cancel must mean cancel, and a
  // half-typed "4" must not briefly become every rep's cost for that item.
  var edState = { tpl: null, isFork: false, costEdits: {} };
  var bandCache = {};        // templateId -> 'price band' html-safe string
  var _codeMap = null;
  var _resolveTimer = null;

  // ══════════════════════════════════════════════════════════════════════
  // Helpers
  // ══════════════════════════════════════════════════════════════════════

  // Local HTML escape — EVERY interpolated string passes through this
  // (template names/descriptions are user-editable → stored-XSS surface).
  function escapeHtml(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  var esc = escapeHtml;

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function money(n) {
    var v = Number(n) || 0;
    return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // −$51.40, never $-51.40 (the Roof Care Plan member line is the one negative).
  function signedMoney(n) {
    var v = Number(n) || 0;
    return (v < 0 ? '−' : '') + money(Math.abs(v));
  }
  // The payload Create estimate would save, with the member discount applied
  // (null when there is none, or the engine is not loaded).
  function memberDiscountPreview(res, upPay) {
    var JT = engine();
    if (!JT || typeof JT.applyMemberDiscount !== 'function' || !res || !res.totals) return null;
    try {
      var base = upPay || (typeof JT.buildEstimatePayload === 'function' ? JT.buildEstimatePayload(res, resolveOpts()) : null);
      return base ? JT.applyMemberDiscount(base, res, resolveOpts()) : null;
    } catch (e) { console.warn('[job-templates-ui] member discount preview failed:', e); return null; }
  }
  function money0(n) {
    var v = Number(n) || 0;
    return '$' + Math.round(v).toLocaleString('en-US');
  }
  function moneyShort(n) {
    var v = Number(n) || 0;
    if (v >= 10000) return '$' + (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    if (v >= 1000) return '$' + (v / 1000).toFixed(1) + 'k';
    return '$' + Math.round(v);
  }

  function toast(msg, type) {
    // window.showToast is guaranteed on the only page this bundle loads on
    // (dashboard-ui-prefs-boot.js defines it before the lazy bundles). The
    // old `window._showToast` reference was assigned NOWHERE — every toast
    // here was console-only (audit 2026-08-02, silent-failure class).
    if (typeof window.showToast === 'function') { window.showToast(msg, type); return; }
    try { console.log('[job-templates-ui] ' + (type || 'info') + ': ' + msg); } catch (e) {}
  }

  function engine() {
    var jt = window.JobTemplates;
    return (jt && typeof jt === 'object') ? jt : null;
  }

  function categoryMeta() {
    var JT = engine();
    if (JT && typeof JT.categories === 'function') {
      try {
        var c = JT.categories();
        if (c && typeof c === 'object' && Object.keys(c).length) return c;
      } catch (e) { /* fall through */ }
    }
    return (window.NBD_JOB_TEMPLATE_CATEGORIES && Object.keys(window.NBD_JOB_TEMPLATE_CATEGORIES).length)
      ? window.NBD_JOB_TEMPLATE_CATEGORIES : FALLBACK_CATS;
  }

  function catLabel(key) {
    var m = categoryMeta()[key];
    return m && m.label ? m.label : String(key || '').replace(/_/g, ' ');
  }
  function catIcon(key) {
    var m = categoryMeta()[key];
    return m && m.icon ? m.icon : '📋';
  }
  function catColor(key) { return CAT_COLORS[key] || '#6b7280'; }

  function isCustom(t) {
    return !!(t && (t.isCustom || t.custom === true || t.basedOn ||
      /^(jt_custom_|custom_)/.test(String(t.id || ''))));
  }

  function allTemplates() {
    var JT = engine();
    if (!JT || typeof JT.list !== 'function') return [];
    try { return JT.list() || []; } catch (e) { console.error('[job-templates-ui] list() failed:', e); return []; }
  }

  function getTpl(id) {
    var JT = engine();
    if (JT && typeof JT.get === 'function') {
      try { var t = JT.get(id); if (t) return t; } catch (e) { /* fall through */ }
    }
    var list = allTemplates();
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  function getFiltered() {
    var JT = engine();
    var cat = state.category === 'all' ? null : state.category;
    var jtF = state.jobType === 'all' ? null : state.jobType;
    if (JT && typeof JT.search === 'function') {
      try { return JT.search(state.search || '', { category: cat, jobType: jtF }) || []; }
      catch (e) { console.error('[job-templates-ui] search() failed:', e); }
    }
    // Manual fallback over list()
    var q = (state.search || '').toLowerCase();
    return allTemplates().filter(function (t) {
      if (!t) return false;
      if (cat && t.category !== cat) return false;
      if (jtF && t.jobType !== jtF) return false;
      if (!q) return true;
      var hay = [t.name, t.description, t.category, (t.tags || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }

  // Code → {name, unit} lookup (NBD_XACT_CATALOG in array or map shape,
  // plus the V2 builder catalog when present). Rebuilt if still empty.
  function codeMap() {
    if (_codeMap && Object.keys(_codeMap).length) return _codeMap;
    var m = {};
    function push(it) {
      if (it && it.code) m[String(it.code)] = { name: it.name || it.desc || '', unit: it.unit || '' };
    }
    var cat = window.NBD_XACT_CATALOG;
    if (Array.isArray(cat)) cat.forEach(push);
    else if (cat && Array.isArray(cat.items)) cat.items.forEach(push);
    else if (cat && typeof cat === 'object') {
      Object.keys(cat).forEach(function (k) {
        var v = cat[k];
        if (v && typeof v === 'object') push(v.code ? v : Object.assign({ code: k }, v));
        else m[k] = { name: String(v || ''), unit: '' };
      });
    }
    var v2 = window.EstimateBuilderV2 && window.EstimateBuilderV2.CATALOG;
    if (v2 && typeof v2 === 'object') {
      Object.keys(v2).forEach(function (k) { push(v2[k]); });
    }
    _codeMap = m;
    return m;
  }

  function catalogCodes() {
    var RS = roofSys(), folded = (window.NBD_XACT_CATALOG && window.NBD_XACT_CATALOG.ONE_LINE) || {};
    return Object.keys(codeMap()).filter(function (c) { return !(c in folded) && (!RS || RS.offered(c)); }).sort();
  }

  function itemLabel(it) {
    if (!it) return '';
    if (it.custom) return it.custom.name || 'Custom item';
    var info = codeMap()[it.code];
    return (info && info.name) ? info.name : (it.code || 'Item');
  }
  function itemDesc(it) {
    if (!it) return '';
    if (it.custom) return it.custom.desc || '';
    return it.code || '';
  }
  function itemUnit(it, choice) {
    if (it && it.custom) return it.custom.unit || 'EA';
    var code = (choice && choice.brandCode) || (it && it.code);
    var info = codeMap()[code];
    return (info && info.unit) ? info.unit : '';
  }

  // County options for the preconfirm tax selector. A neutral "Other / My
  // county" ('' — engine fallbacks fire: default permit, 7% tax) leads every
  // branch so off-list tenants aren't forced onto an OH/KY county.
  //
  // County-jurisdiction settings (2026-07-29): the canonical 7 come from
  // EstimateBuilderV2.PERMIT_COSTS (exported, carries display names, and is
  // present on customer.html via the engine's inline fallbacks — fixing the
  // old customer.html no-config branch that offered only Other + one county),
  // with the config-derived derivation kept as a defensive fallback. The
  // tenant's custom jurisdictions are appended with their STORED display
  // names — never parsed out of the slug. Labels are escaped at the render
  // site (renderPreconfirm's esc()).
  function countyOptions() {
    var other = { value: '', label: 'Other / My county' };
    var opts = [other];
    var eb2 = window.EstimateBuilderV2;
    var permits = eb2 && eb2.PERMIT_COSTS;
    if (permits && typeof permits === 'object' && Object.keys(permits).length) {
      opts = opts.concat(Object.keys(permits).map(function (slug) {
        var entry = permits[slug] || {};
        return { value: slug, label: entry.name || slug };
      }));
    } else {
      var cfg = window.NBD_ESTIMATE_CONFIG;
      var map = cfg && cfg.COUNTY_TAX;
      if (map && typeof map === 'object' && Object.keys(map).length) {
        opts = opts.concat(Object.keys(map).map(function (slug) {
          var entry = map[slug] || {};
          var st = String(slug).split('-').pop();
          var label = entry.name
            ? entry.name + ' County, ' + String(st || '').toUpperCase()
            : slug;
          return { value: slug, label: label };
        }));
      }
    }
    var cj = window._companyProfile
      && window._companyProfile.pricing
      && window._companyProfile.pricing.customJurisdictions;
    if (cj && typeof cj === 'object') {
      Object.keys(cj).forEach(function (slug) {
        var e = cj[slug];
        if (!slug || !e || typeof e.name !== 'string' || !e.name.trim()) return;
        opts.push({ value: slug, label: e.name.trim() });
      });
    }
    return opts;
  }

  // ══════════════════════════════════════════════════════════════════════
  // Selection / choices / engine bridge
  // ══════════════════════════════════════════════════════════════════════

  function isSelected(id) { return state.selected.indexOf(id) !== -1; }

  function toggleSelect(id, on) {
    var idx = state.selected.indexOf(id);
    if (on && idx === -1) {
      // The first roof package template sets the tier to its own (Good, Best,
      // HailGuard's Beyond): the picker's 'better' default priced them all at Better.
      var t = getTpl(id);
      var pkgAlready = state.selected.some(function (o) { var ot = getTpl(o); return ot && ot.pricing === 'tierRates'; });
      if (t && t.pricing === 'tierRates' && !pkgAlready) state.tier = t.defaultTier || 'better';
      state.selected.push(id);
    }
    if (!on && idx !== -1) {
      state.selected.splice(idx, 1);
      // Removing HailGuard must not leave the rest priced at Beyond.
      if (tierChoices().indexOf(state.tier) === -1) state.tier = 'better';
      if (!state.selected.length) state.permit = null; // the next pick is another job: ask again
    }
  }

  // Is this line ticked when a quote opens? (job-templates.js startsIncluded)
  function startsOn(t, it) {
    var JT = engine();
    return !(JT && typeof JT.startsIncluded === 'function') || JT.startsIncluded(t, it);
  }

  // ── GAF / TAMKO on a roof package template (Joe, 2026-12-22) ──
  // The lineup lives in roof-systems.js. The maker is read off the picked
  // shingle, never kept beside it, so the two can't disagree.
  function roofSys() { return window.NBDRoofSystems || null; }
  // HailGuard is Beyond by rule: its TAMKO parts are never swapped.
  function takesRoofSystem(tid) {
    var t = getTpl(tid);
    return !!(roofSys() && t && t.pricing === 'tierRates' && t.defaultTier !== 'beyond' &&
      (t.items || []).some(function (it) { return it && it.code && roofSys().slotOf(it.code) === 'shingle'; }));
  }
  function roofLines() {
    var out = [];
    state.selected.forEach(function (tid) {
      if (!takesRoofSystem(tid)) return;
      (getTpl(tid).items || []).forEach(function (it, i) {
        var c = (state.choices[tid] || [])[i];
        if (it && it.code && c) out.push({ code: c.brandCode || it.code });
      });
    });
    return out;
  }
  // Put one maker's shingle and parts for the tier on the selected package
  // templates. Another maker (null) keeps its shingle and takes plain parts.
  function applyRoofSystem(brand, only) {
    var RS = roofSys();
    if (!RS) return;
    if (state.tier !== 'economy') state.roofBrand = brand;      // read only when a tier change leaves Economy, whose shingle is one maker's
    state.selected.forEach(function (tid) {
      if ((only && only !== tid) || !takesRoofSystem(tid)) return;
      (getTpl(tid).items || []).forEach(function (it, i) {
        var c = (state.choices[tid] || [])[i];
        var slot = it && it.code && c ? RS.slotOf(c.brandCode || it.code) : null;
        if (!slot || (slot === 'shingle' && !brand)) return;
        c.brandCode = RS.codeFor(slot, state.tier, brand) || c.brandCode;
      });
    });
  }
  // A tier change moves the parts too. Another company's template stays as it
  // set it until someone there presses a maker's button.
  function retierRoofSystem(from) {
    var RS = roofSys(), lines = roofLines();
    if (!RS || !lines.length) return;
    var branded = lines.some(function (l) { return RS.makerOf(l.code) && RS.slotOf(l.code) !== 'shingle'; });
    if (RS.isPlatform() || branded) applyRoofSystem(from === 'economy' ? state.roofBrand || 'gaf' : RS.brandOf(lines));
  }

  // Joe's vents for the tier (roof-systems.js) on a cash roof package. ch.planVent
  // marks a vent this plan set; one the rep picks (a ridge vent on a home that
  // has one) loses the mark and stays. Insurance keeps the template's own vent.
  function applyVentPlan(seedTid) {
    var RS = roofSys();
    if (!RS || !RS.isPlatform()) return;
    var want = state.jobMode === 'insurance' ? undefined : RS.ventFor(state.tier);
    state.selected.forEach(function (tid) {
      var t = getTpl(tid);
      if (!t || t.pricing !== 'tierRates') return;
      (t.items || []).forEach(function (it, i) {
        var c = (state.choices[tid] || [])[i];
        // The intake strip is for a ridge vent. The plan's own vents replace that
        // on a cash roof, so the strip starts off there; a rep can tick it back.
        if (c && it && it.optional && it.code === 'RFG SMT') {
          if (tid === seedTid) c.planVent = true;
          if (c.planVent && !!c.intakeOff !== (want !== undefined)) {
            if (want === undefined) c.included = true;
            else if (!c.included) return;
            else c.included = false;
            c.intakeOff = want !== undefined;
          }
          return;
        }
        if (!c || !it || !RS.isRidgeVent(it.code)) return;
        if (tid === seedTid) c.planVent = true;
        if (!c.planVent) return;
        if (want === null) { if (c.included) { c.included = false; c.ventsStay = true; } return; }
        var code = want || it.code;
        if (c.brandCode !== code) { c.brandCode = code; c.qty = null; }
        if (c.ventsStay) { c.included = true; c.ventsStay = false; }
      });
    });
  }

  function seedChoices(tid) {
    var t = getTpl(tid);
    if (!t) return;
    var RS = roofSys();
    var before = RS ? RS.shingleOf(roofLines()) : null;
    state.choices[tid] = (t.items || []).map(function (it) {
      var q = null;
      if (it && it.qty != null) q = it.qty;
      else if (it && it.custom && it.custom.qty != null) q = it.custom.qty;
      return {
        included: startsOn(t, it),
        qty: q,                              // null → engine measurement formula
        brandCode: (it && it.code) || null,  // brand choice (defaults to own code)
        unitPriceOverride: null              // rep-typed customer retail $/unit
      };
    });
    if (!RS) return;
    // A default this company does not sell opens on the first line it does.
    (t.items || []).forEach(function (it, i) {
      if (!it || !it.code || RS.offered(it.code)) return;
      var sold = (it.brandOptions || []).find(function (o) { return RS.offered(o.code); });
      if (sold) state.choices[tid][i].brandCode = sold.code;
    });
    // A second roof template joins the maker already picked; the first opens
    // on its own shingle's maker, with that maker's parts.
    if (RS.isPlatform() && takesRoofSystem(tid)) {
      applyRoofSystem(before === RS.CHOICE ? state.roofBrand || 'gaf' : before ? RS.makerOf(before) : RS.brandOf((t.items || [])), tid);
    }
    applyVentPlan(tid);
  }

  function ensureChoices() {
    state.selected.forEach(function (tid) {
      var t = getTpl(tid);
      var want = t ? (t.items || []).length : 0;
      if (!state.choices[tid] || state.choices[tid].length !== want) seedChoices(tid);
    });
    // prune stale
    Object.keys(state.choices).forEach(function (tid) {
      if (!isSelected(tid)) delete state.choices[tid];
    });
  }

  // Seed the editable measurements panel from the selected templates:
  // field-wise max across templates that carry baked measurements, OR the
  // generic defaults when everything is measurement-driven (null).
  function seedMeasurements() {
    var key = state.selected.slice().sort().join(',');
    if (key === state.measSeedKey) return;
    state.measSeedKey = key;
    var seeded = null, two = houseAndGarage();
    state.selected.forEach(function (tid) {
      var t = getTpl(tid);
      if (!t || !t.measurements) return;
      if (two && engine().isGarage(t)) return;   // the garage has its own boxes: it never sizes the house
      var tm = Object.assign({}, t.measurements);
      var JT = engine();
      if (tm.deckReplacePct != null && JT && typeof JT.deckShare === 'function') tm.deckReplacePct = JT.deckShare(tm.deckReplacePct);
      if (!seeded) seeded = Object.assign({}, MEAS_DEFAULTS, tm);
      else {
        Object.keys(MEAS_DEFAULTS).forEach(function (k) {
          var v = tm[k];
          if (typeof MEAS_DEFAULTS[k] === 'boolean') seeded[k] = seeded[k] || !!v;
          else if (num(v) != null) seeded[k] = Math.max(Number(seeded[k]) || 0, Number(v));
        });
      }
    });
    // A number the rep typed is this house's: it wins over every template's.
    state.measurements = Object.assign(seeded || Object.assign({}, MEAS_DEFAULTS), state.measTyped);
    // Measurement-driven selections need real numbers → open the panel.
    state.measOpen = anyMeasurementDriven();
  }

  // One measurement shape (switch measureOneFormat, off, 2026-12-29): js/measure-format.js
  // says where the numbers came from and keeps who changed a waste percent. It also
  // shows the garage's own waste box. Off, none of it runs.
  function mfOn() { return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('measureOneFormat')); }
  function mf() { return (mfOn() && window.NBDMeasureFormat) || null; }
  function mfLoad() { if (mfOn() && !window.NBDMeasureFormat && window.ScriptLoader) window.ScriptLoader.load('js/measure-format.js?v=1'); }
  function wastePct(mk) {
    var v = Number(state.measurements[mk]);
    if (mk === 'garageWastePct') return v > 0 ? v : null;
    return v > 0 ? Math.round((v - 1) * 10000) / 100 : null;
  }
  function logWaste(mk, was) {
    var u = window._user || {};
    state.wasteLog = mf().addWaste(state.wasteLog, { which: mk === 'waste' ? 'house' : 'garage', from: was, to: wastePct(mk), by: u.displayName || u.email || '' });
  }
  // One entry per change, when the box is left (typing fires on every key).
  function noteMeasTyped(mk, was, done) {
    var F = mf();
    if (!F) return;
    if (!state.measSrc && /Lf$|^rawSqft$|^pitch$/.test(mk)) state.measSrc = F.from('hand');
    if (mk !== 'waste' && mk !== 'garageWastePct') return;
    if (!(mk in state.wasteFrom)) state.wasteFrom[mk] = was;
    if (!done) return;
    logWaste(mk, state.wasteFrom[mk]);
    delete state.wasteFrom[mk];
    var box = document.getElementById('jtWasteLog');
    if (box) box.innerHTML = wasteLogHtml();
  }
  function wasteLogHtml() {
    var F = mf();
    return F ? state.wasteLog.map(function (e) { return '<div class="jt-row-desc">' + esc(F.wasteLine(e)) + '</div>'; }).join('') : '';
  }

  // A QuickMeasure PDF fills the panel as if the rep had typed it, so a template
  // added later keeps these numbers. Waste: the report's, never below the pitch's.
  async function importQuickMeasure() {
    var seedKey = state.measSeedKey;
    if (window.ScriptLoader) await window.ScriptLoader.load('js/quickmeasure-import.js?v=1');
    var QM = window.NBDQuickMeasure;
    if (!QM) { toast('The QuickMeasure import could not load. Try again in a moment.', 'error'); return; }
    QM.open({ walls: true, onApply: function (meas, report) {
      if (state.measSeedKey !== seedKey) return;   // the picks changed while the PDF was read
      var wallNote = report && report.hasWalls ? fillWalls(report) : '';
      if (report && report.hasRoof === false) { state.qmNote = QM.reportName(report) + ' report in. ' + wallNote; paintModal(); return; }
      var F = mf();
      if (F) { state.measSrc = F.from('import', meas); meas = F.toBuilder(state.measSrc); }
      var m = Object.assign({}, state.measurements, meas), v2 = window.EstimateBuilderV2;
      var wasteWas = wastePct('waste');
      var own = (v2 && v2.wasteFactorForPitch) ? v2.wasteFactorForPitch((Number(m.pitch) || 6) / 12) : 1.15;
      m.waste = Math.max(own, Number(meas.reportWaste) || 0);
      Object.keys(MEAS_DEFAULTS).forEach(function (k) {
        if (meas[k] != null || k === 'waste') state.measurements[k] = state.measTyped[k] = m[k];
      });
      if (F) logWaste('waste', wasteWas);
      if (meas.rawSqft != null) state.areaBasis.rawSqft = {};   // the report's area has the slope in it
      state.qmNote = QM.reportName(report) + ' report in. ' + QM.wasteNote(meas.reportWaste, m.waste) + ' Check stories and layers.' + (wallNote ? ' ' + wallNote : '');
      paintModal();
    } });
  }

  // A wall report sizes the whole-house siding lines, as if the rep had typed them.
  function fillWalls(report) {
    var P = window.NBDMeasurePdf, n = 0;
    state.selected.forEach(function (tid) {
      var items = (getTpl(tid) || {}).items || [];
      items.forEach(function (it, i) {
        var c = (state.choices[tid] || [])[i], q = P && c ? P.wallQty(items, it, report) : null;
        if (q != null) { c.qty = q; c.qtyTyped = true; n++; }
      });
    });
    return n ? 'Wall numbers went on ' + n + ' siding line' + (n === 1 ? '' : 's') + (report.wallGross ? '. They count the windows and doors.' : '.') + ' Check them.'
      : 'No whole-house siding line in this job takes the wall numbers.';
  }

  // A house roof and a garage roof on one job: the garage gets its own size box.
  function houseAndGarage() {
    var JT = engine();
    return !!(JT && typeof JT.garageBesideHouse === 'function' && JT.garageBesideHouse(state.selected.map(getTpl).filter(Boolean)));
  }

  function anyMeasurementDriven() {
    if (houseAndGarage()) return true;
    return state.selected.some(function (tid) {
      var t = getTpl(tid);
      // A roof template that sets one field (redeck, two-layer, steep) still has
      // no roof size of its own: it quoted 2,000 sq ft without asking.
      return t && (!t.measurements || num(t.measurements.rawSqft) == null);
    });
  }

  function buildSelection() {
    ensureChoices();
    return state.selected.map(function (tid) {
      var ch = state.choices[tid] || [];
      var its = (getTpl(tid) || {}).items || [];
      return {
        templateId: tid,
        itemChoices: ch.map(function (c, i) {
          // Canonical UI↔engine contract: brandCode + unitPriceOverride —
          // the engine reads EXACTLY these keys (never the legacy names).
          return {
            index: i,
            include: c.included !== false,
            // A line that follows a measurement sends only a quantity the rep
            // typed: null lets the engine use the measurement, or its own size.
            qty: (c.qty === null || c.qty === undefined || c.qty === '' || (its[i] && its[i].follows && !c.qtyTyped)) ? null : Number(c.qty),
            brandCode: c.brandCode || null,
            unitPriceOverride: (c.unitPriceOverride === null || c.unitPriceOverride === undefined || c.unitPriceOverride === '') ? null : Number(c.unitPriceOverride),
            flatPrice: c.flatPrice == null ? null : c.flatPrice
          };
        })
      };
    });
  }

  function resolveOpts() {
    return {
      // The customer (2026-10-05): a Roof Care Plan member's repair work
      // carries the 10% member line — job-templates.js applyMemberDiscount.
      leadId: state.leadId || null,
      // Their address picks the permit line (Ohio's or Kentucky's).
      addr: state.quickAddr || leadAddress(tiedLead()),
      tier: state.tier,
      repairWarranty: state.repairWarranty === true,
      warrantyPackage: state.warrantyPackage,
      jobMode: state.jobMode,
      county: state.county || '',
      permit: state.permit,
      taxOn: state.taxOn === true,
      minJobCharge: state.minJob || null,
      ownPrice: state.ownPrice,
      measurements: Object.assign({}, state.measurements),
      measTyped: Object.assign({}, state.measTyped),
      measureSource: mfOn() ? state.measSrc : null,
      wasteLog: mfOn() ? state.wasteLog : null
    };
  }

  // The template's own words for the paper, with a measured size in place of
  // its starting one ("(50 LF)" → "(180 LF)"), as this resolve prints them.
  function printedTpl(tid, res) {
    var t = getTpl(tid);
    var p = res && res.printed && res.printed[tid];
    return (t && p) ? Object.assign({}, t, p) : t;
  }

  // The quantity a line's box shows: the rep's, else the measured one.
  function shownQty(tid, idx) {
    var c = (state.choices[tid] || [])[idx] || {};
    var t = getTpl(tid);
    var it = t && t.items && t.items[idx];
    var JT = engine();
    var q = (it && it.follows && !c.qtyTyped && JT && typeof JT.measuredQty === 'function')
      ? JT.measuredQty(it, t.measurements, resolveOpts()) : null;
    if (q == null) q = c.qty == null && it && it.follows ? (it.custom ? it.custom.qty : it.qty) : c.qty;
    return (q === null || q === undefined) ? '' : q;
  }

  // Which measurement sizes a line, for the note under its name. '' = none.
  function followNote(tid, idx) {
    var c = (state.choices[tid] || [])[idx] || {};
    var t = getTpl(tid);
    var it = t && t.items && t.items[idx];
    var JT = engine();
    if (!it || !JT || typeof JT.followsOf !== 'function') return '';
    var keys = JT.followsOf(it, c.brandCode);
    if (!keys.length) return '';
    var what = keys.map(function (k) { return String(MEAS_LABELS[k] || k).replace(/ \(.*/, ''); }).join(' + ');
    if (c.qtyTyped) return 'Your quantity. Clear it to follow ' + what + '.';
    if (!it.follows || keys.some(function (k) { return num(state.measTyped[k]) != null; })) return 'Follows ' + what + '.';
    return 'Follows ' + what + ' once you type it in Measurements.';
  }

  function resolveCurrent() {
    var JT = engine();
    if (!JT || typeof JT.resolveSelection !== 'function') return null;
    try { return JT.resolveSelection(buildSelection(), resolveOpts()); }
    catch (e) { console.error('[job-templates-ui] resolveSelection failed:', e); return null; }
  }

  // Does Good/Better/Best price anything for this selection? Only a template
  // flagged tierPriced says yes (none today), so the row is hidden and nothing
  // tier-related prints. 2026-09-25 — see job-templates.js tiersApply.
  function tiersApplyNow() {
    var JT = engine();
    return !!(JT && typeof JT.tiersApply === 'function' && JT.tiersApply(state.selected));
  }

  // The "1-year workmanship warranty" box shows only when a selected template
  // is a repair: repairs are warranted case by case (Jo, 2026-09-25 — "some
  // repairs won't get any depending on severity"), so it starts unticked.
  // Not beside a roofing template: the roofing wording then covers the whole
  // estimate, so the box would change nothing (review 2026-09-25).
  function selectionHasRepair() {
    var JT = engine();
    if (!JT || typeof JT.warrantyKindOf !== 'function') return false;
    var kinds = state.selected.map(function (tid) { return JT.warrantyKindOf(getTpl(tid)); });
    return kinds.indexOf('repair') !== -1 && kinds.indexOf('roof') === -1;
  }

  // The siding-replacement Package row (Jo, 2026-10-15): Standard / Preferred /
  // Elite sets the labor warranty (5 / 10 / 20 years, the roof tiers' transfer
  // terms) and prices nothing. Shown only when a selected template is siding
  // replacement and no roofing template is (roofing wording then covers all).
  var WARRANTY_PACKAGES = ['standard', 'preferred', 'elite'];
  var WARRANTY_PACKAGE_LABELS = { standard: 'Standard · 5 yr', preferred: 'Preferred · 10 yr', elite: 'Elite · 20 yr' };
  function selectionHasSiding() {
    var JT = engine();
    // The packages are NBD's own years: another company's paper does not print them (2026-12-22).
    var TR = window.NBDTenantRules;
    if (TR && typeof TR.isPlatformTenant === 'function' && TR.isPlatformTenant() === false) return false;
    if (!JT || typeof JT.warrantyKindOf !== 'function') return false;
    var kinds = state.selected.map(function (tid) { return JT.warrantyKindOf(getTpl(tid)); });
    return kinds.indexOf('siding') !== -1 && kinds.indexOf('roof') === -1;
  }

  // The warranty choices the payload builder reads, for the preview paths.
  function warrantyOpts() {
    return { repairWarranty: state.repairWarranty === true, warrantyPackage: state.warrantyPackage };
  }

  // The workmanship-warranty sentence this estimate's paperwork will print.
  // Built from the SAME payload createEstimate saves and read through the SAME
  // helper the proposal/contract/portal paths use, so the preview cannot say
  // something the paper does not. Roofing returns the existing tier wording.
  function warrantySentence(res) {
    var JT = engine();
    var rows = window.NBDCustomerEstimateRows;
    if (!res || !res.totals || !JT || typeof JT.buildEstimatePayload !== 'function'
        || !rows || typeof rows.estimateWarranty !== 'function') return '';
    try {
      var payload = JT.buildEstimatePayload(res, warrantyOpts());
      var w = rows.estimateWarranty(payload);
      if (!w) return '';
      if (w.text !== null) return w.text;
      var cfg = window.NBD_ESTIMATE_CONFIG;
      var tierText = (cfg && typeof cfg.tierWarrantyText === 'function') ? cfg.tierWarrantyText(w.wordingTier) : '';
      if (roofSys()) tierText = roofSys().warrantySentence(tierText, res.lines);
      var TR = window.NBDTenantRules;   // no GAF System Plus on a metal, flat or cedar roof either
      return (TR && typeof TR.gafSystemPlusFits === 'function' && !TR.gafSystemPlusFits(payload.rows)) ? TR.withoutSystemPlus(tierText) : tierText;
    } catch (e) { return ''; }
  }

  // The customer paper names no warranty LENGTH (Joe 2026-12-14): the
  // "Workmanship warranty:" line keeps its terms but drops every "N-year" /
  // "N years". A sentence left with nothing but "workmanship warranty" reads
  // "Included."
  var WARRANTY_YEARS_RE = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|twenty-five|thirty|fifty)(?:\s*-\s*|\s+)(?:years?|yrs?)\b(?:\s+of)?\s*/gi;
  function warrantyNoYears(s) {
    var t = String(s == null ? '' : s).replace(WARRANTY_YEARS_RE, '')
      .replace(/\s{2,}/g, ' ').replace(/\s+([.,;)])/g, '$1').trim();
    if (!t) return '';
    if (/^(?:written\s+)?workmanship(?:\s*\(labor\))?\s+warranty\.?$/i.test(t)) return 'Included.';
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  // Defensive totals reader — the engine returns {lines, totals} with retail
  // stamped; tolerate a few key spellings but only ever surface RETAIL fields.
  function readTotals(res) {
    if (!res) return null;
    var t = res.totals || res;
    var total = num(t.total); if (total == null) total = num(t.grandTotal);
    var sub = num(t.subtotal); if (sub == null) sub = num(t.retailSubtotal);
    var tax = num(t.tax); if (tax == null) tax = num(t.taxAmount); if (tax == null) tax = num(t.salesTax);
    // Engine flag is minJobApplied (estimate-logic-engine.js resolveEstimate).
    var minApplied = !!t.minJobApplied;
    // O&P bridge (customer-estimate-rows house pattern): lines sum to
    // retailBeforeOHP; the O&P row makes them foot to Subtotal.
    var ohp = (Number(t.overhead) || 0) + (Number(t.profit) || 0);
    var ohpPct = Math.round(((Number(t.overheadPct) || 0) + (Number(t.profitPct) || 0)) * 100);
    return { total: total, subtotal: sub, tax: tax, minApplied: minApplied, ohp: ohp, ohpPct: ohpPct };
  }

  function readLines(res) {
    if (!res) return [];
    if (Array.isArray(res.lines)) return res.lines;
    if (res.estimate && Array.isArray(res.estimate.lines)) return res.estimate.lines;
    return [];
  }

  // A line the tenant has no cost basis for (job-template custom item with no
  // catalogCosts/{companyId}.jtCosts entry). It resolves at an EXPLICIT 0 —
  // see job-templates.js:customLineItem for why omitting the key would be
  // worse — so the numeric fields are all present and all meaningless. This
  // flag is the only way to tell that apart from a genuine zero-cost line.
  //
  // A line with a fixed customer price (fixedRetail, 2026-12-13: the gutter
  // reseal and guard reset items) is priced even with no cost basis, so it
  // shows its price and is not counted as unpriced here.
  function isCostUnset(line) { return !!(line && line.costUnset && line.fixedRetail == null); }

  /**
   * May this user edit the COMPANY's job-template cost book?
   *
   * Mirrors firestore.rules for catalogCosts/{companyId}: platform admin, the
   * solo operator whose companyId IS their uid, or a company_admin of that
   * company. A viewer or sales_rep gets no cost inputs at all.
   *
   * THIS IS AN AFFORDANCE, NOT A SECURITY BOUNDARY. The boundary is the rule;
   * this only decides whether showing the field would be an invitation to fail.
   * The write path handles a refusal honestly regardless, because claims can be
   * stale and a client check can always be wrong.
   *
   * Deliberately conservative: unknown claims mean no inputs. Better to show a
   * rep nothing than to show them a field whose Save silently does not stick.
   */
  function canEditCosts() {
    try {
      var claims = window._userClaims;
      if (!claims) return false;
      if (claims.admin === true || claims.owner === true) return true;
      if (claims.role === 'company_admin') return true;
      // Solo operator: the tenant key IS the uid, which the rule allows.
      var uid = (window.auth && window.auth.currentUser && window.auth.currentUser.uid) ||
                (window._user && window._user.uid) || null;
      if (uid && claims.companyId && String(claims.companyId) === String(uid)) return true;
      if (uid && !claims.companyId) return true;   // no company yet ⇒ solo, keyed by uid
      return false;
    } catch (e) { return false; }
  }

  /** The cost-book key for one template item — the engine owns the definition. */
  function costKeyFor(templateId, item, index) {
    var JT = engine();
    return (JT && typeof JT.jtCostKey === 'function') ? JT.jtCostKey(templateId, JT.itemSlot(item, index)) : null;
  }

  /** This item's current company cost, or null when unset. */
  function bookCostFor(templateId, item, index) {
    try {
      var cc = window.NBDCatalogCosts;
      var key = costKeyFor(templateId, item, index);
      if (!cc || !key || typeof cc.jobItem !== 'function') return null;
      return cc.jobItem(key);
    } catch (e) { return null; }
  }

  // Prefer the engine's own tally; fall back to counting lines for a stub or
  // an older cached result that predates costUnsetCount.
  function unpricedCount(res) {
    // Count lines first: the engine's costUnsetCount also counts lines with a
    // fixed customer price, which have no cost basis but do have a price.
    var lines = readLines(res);
    if (lines.length) return lines.filter(isCostUnset).length;
    var t = res && res.totals;
    if (t && typeof t.costUnsetCount === 'number') return t.costUnsetCount;
    return 0;
  }

  function lineRetailTotal(line) {
    var r = num(line && line.retailTotal);
    if (r != null) return r;
    var per = num(line && line.retailPerUnit);
    var q = num(line && (line.quantity != null ? line.quantity : line.qty));
    if (per != null && q != null) return per * q;
    return null;
  }
  function lineRetailPerUnit(line) {
    var per = num(line && line.retailPerUnit);
    if (per != null) return per;
    var r = num(line && line.retailTotal);
    var q = num(line && (line.quantity != null ? line.quantity : line.qty));
    if (r != null && q) return r / q;
    return null;
  }
  // A scope line the per-square roof package price covers (job-templates.js tags it).
  function inRoofPackage(line) {
    return !!(line && Array.isArray(line.tags) && line.tags.indexOf('in-roof-package') !== -1 && !((num(line.retailTotal) || 0) > 0));
  }
  function isRoofPackage(line) {
    return !!(line && Array.isArray(line.tags) && line.tags.indexOf('roof-package') !== -1);
  }
  function lineQty(line) {
    var q = num(line && (line.quantity != null ? line.quantity : line.qty));
    return q == null ? 0 : q;
  }

  // code → resolved line (also keyed by lowercased name for custom items)
  function lineMapFrom(res) {
    var map = {};
    readLines(res).forEach(function (l) {
      if (!l) return;
      // A garage's lines share codes with the house's and have their own quantities.
      var g = Array.isArray(l.tags) && l.tags.indexOf('garage-roof') !== -1 ? 'garage:' : '';
      if (l.code) map[g + String(l.code)] = l;
      var nm = String(l.name || l.desc || l.description || '').trim().toLowerCase();
      if (nm) map['name:' + nm] = l;
    });
    return map;
  }

  function findLineForItem(it, choice, map, garage) {
    if (!it) return null;
    if (it.wholeJob) return map[it.wholeJob] || null;   // its line says the size of this job (repair-prices.js)
    if (it.custom) {
      var nm = String(it.custom.name || '').trim().toLowerCase();
      return map['name:' + nm] || null;
    }
    var code = (choice && choice.brandCode) || it.code;
    return (garage && map['garage:' + String(code)]) || map[String(code)] || null;
  }

  // Card price band: single-template resolve at good & best tier, cached.
  //
  // Returns '' — NO BAND AT ALL — for a template with any unpriced custom item
  // (2026-08-18). Cost data is tenant-owned now, so a tenant with no cost book
  // resolves those lines at an explicit 0. Printing the resulting total would
  // be a real-looking number computed from a missing cost basis, which is the
  // single most misleading thing this screen could show a rep about to quote.
  // Absent is honest; "$0" and "$1,240 (but actually missing three items)" are
  // not. Post-import for a seeded tenant, the band comes straight back.
  function priceBand(tpl) {
    if (!tpl || !tpl.id) return '';
    if (bandCache[tpl.id] !== undefined) return bandCache[tpl.id];
    var JT = engine();
    if (!JT || typeof JT.resolveSelection !== 'function') return (bandCache[tpl.id] = '');
    var out = '';
    try {
      var meas = Object.assign({}, MEAS_DEFAULTS, tpl.measurements || {});
      var sel = [{ templateId: tpl.id, itemChoices: (tpl.items || []).map(function (it, i) {
        return { index: i, include: startsOn(tpl, it), qty: (it && it.qty != null) ? it.qty : null, brandCode: (it && it.code) || null, unitPriceOverride: null };
      }) }];
      var loRes = JT.resolveSelection(sel, { tier: 'good', jobMode: 'cash', measurements: meas, taxOn: false });
      var hiRes = JT.resolveSelection(sel, { tier: 'best', jobMode: 'cash', measurements: meas, taxOn: false });
      if (unpricedCount(loRes) > 0) { bandCache[tpl.id] = ''; return ''; }
      var lo = readTotals(loRes);
      var hi = readTotals(hiRes);
      if (lo && hi && lo.total != null && hi.total != null) {
        out = (Math.round(lo.total) === Math.round(hi.total))
          ? moneyShort(lo.total)
          : moneyShort(Math.min(lo.total, hi.total)) + ' – ' + moneyShort(Math.max(lo.total, hi.total));
      }
    } catch (e) { out = ''; }
    bandCache[tpl.id] = out;
    return out;
  }

  function clearBandCache() { bandCache = {}; }

  // ══════════════════════════════════════════════════════════════════════
  // Styles (injected once into <head>)
  // ══════════════════════════════════════════════════════════════════════

  function ensureStyles() {
    if (document.getElementById('jtUIStyles')) return;
    var st = document.createElement('style');
    st.id = 'jtUIStyles';
    st.textContent = [
      '.jt-wrap{padding:20px;font-family:"Barlow","Helvetica Neue",-apple-system,sans-serif;color:var(--t,#e8eaf0);}',
      '.jt-hdr{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:18px;}',
      '.jt-hdr h1{margin:0;font-size:26px;font-weight:800;color:var(--t,#e8eaf0);}',
      '.jt-hdr p{margin:5px 0 0;font-size:13px;color:var(--m,#9aa3ad);}',
      '.jt-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-bottom:16px;}',
      '.jt-stat{background:var(--s,#111418);padding:13px 14px;border-radius:8px;border:1px solid var(--br,#2a2f35);border-left-width:4px;}',
      '.jt-stat .k{font-size:11px;color:var(--m,#9aa3ad);font-weight:600;}',
      '.jt-stat .v{font-size:22px;font-weight:800;color:var(--t,#e8eaf0);margin-top:2px;}',
      '.jt-controls{background:var(--s,#111418);border:1px solid var(--br,#2a2f35);padding:14px;border-radius:10px;margin-bottom:16px;}',
      '.jt-search{width:100%;padding:10px 14px;background:var(--s2,#181c22);border:1px solid var(--br,#2a2f35);border-radius:8px;font-size:14px;color:var(--t,#e8eaf0);box-sizing:border-box;}',
      '.jt-search:focus{outline:none;border-color:var(--orange,#BD5728);}',
      '.jt-pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;}',
      '.jt-pill{padding:6px 12px;border-radius:20px;border:2px solid var(--br,#2a2f35);background:transparent;color:var(--t,#e8eaf0);cursor:pointer;font-size:12px;font-weight:500;font-family:inherit;white-space:nowrap;-webkit-tap-highlight-color:transparent;}',
      '.jt-pill .ct{background:var(--br,#2a2f35);color:var(--t,#e8eaf0);border-radius:10px;padding:1px 7px;font-size:11px;margin-left:4px;}',
      '.jt-pill.on{font-weight:700;}',
      // ── Recently-used strip (compact horizontal cards above the grid) ──
      '.jt-recent{margin-bottom:16px;}',
      '.jt-recent-hdr{font-size:11px;font-weight:700;color:var(--m,#9aa3ad);text-transform:uppercase;letter-spacing:.12em;margin-bottom:8px;}',
      '.jt-recent-row{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;-webkit-overflow-scrolling:touch;}',
      '.jt-recent-card{flex:0 0 auto;display:flex;align-items:center;gap:9px;background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-left-width:3px;border-radius:8px;padding:8px 12px;cursor:pointer;color:var(--t,#e8eaf0);font-family:inherit;text-align:left;max-width:240px;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}',
      '.jt-recent-card:hover{border-color:var(--orange,#BD5728);}',
      '.jt-recent-card.sel{outline:2px solid var(--orange,#BD5728);outline-offset:-1px;}',
      '.jt-recent-ic{font-size:16px;}',
      '.jt-recent-name{display:block;font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:170px;}',
      '.jt-recent-meta{display:block;font-size:10px;color:var(--m,#9aa3ad);margin-top:1px;}',
      '.jt-recent-check{color:var(--ui-accent-text,var(--orange,#BD5728));font-weight:800;font-size:13px;}',
      '.jt-used-chip{opacity:.85;}',
      '.jt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;padding-bottom:96px;}',
      '@media (max-width:640px){.jt-grid{grid-template-columns:1fr;}.jt-wrap{padding:12px;}}',
      '.jt-card{position:relative;background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-left-width:4px;border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:8px;transition:box-shadow .15s;}',
      '.jt-card:hover{box-shadow:0 4px 14px rgba(0,0,0,.28);}',
      '.jt-card.sel{outline:2px solid var(--orange,#BD5728);outline-offset:-1px;}',
      '.jt-card-top{display:flex;gap:10px;align-items:flex-start;}',
      '.jt-check{width:20px;height:20px;min-width:20px;accent-color:var(--orange,#BD5728);cursor:pointer;margin-top:2px;}',
      '.jt-card-name{font-weight:700;font-size:14.5px;color:var(--t,#e8eaf0);line-height:1.25;}',
      '.jt-card-desc{font-size:12px;color:var(--m,#9aa3ad);line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
      '.jt-chip{display:inline-block;font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:10px;background:var(--s2,#181c22);color:var(--m,#9aa3ad);border:1px solid var(--br,#2a2f35);white-space:nowrap;}',
      '.jt-chips{display:flex;flex-wrap:wrap;gap:5px;align-items:center;}',
      // "Cost not set" — a job-template custom item with no entry in this
      // tenant's cost book (catalogCosts/{companyId}.jtCosts). Amber, not red:
      // it is a setup step, not an error.
      '.jt-chip-warn{color:#f0a92e;border-color:#f0a92e55;background:#f0a92e14;}',
      '.jt-unpriced-note{margin-top:8px;font-size:12px;color:#f0a92e;line-height:1.45;}',
      '.jt-cost-scope-note{margin-top:14px;padding:9px 12px;border-radius:8px;background:#f0a92e14;border:1px solid #f0a92e33;font-size:12px;color:var(--m,#9aa3ad);line-height:1.5;}',
      '.jt-band{font-size:13px;font-weight:800;color:var(--ui-accent-text,var(--orange,#BD5728));}',
      // Bottom action block: primary "Use" CTA over the band + edit/dupe row.
      // margin-top:auto pins it to the card bottom (grid cards stretch equal).
      '.jt-card-actions{margin-top:auto;display:flex;flex-direction:column;gap:9px;border-top:1px solid var(--br,#2a2f35);padding-top:10px;}',
      '.jt-card-use{width:100%;}',
      '.jt-card-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;}',
      '.jt-btn{padding:8px 14px;border-radius:8px;border:1px solid var(--br,#2a2f35);background:var(--s2,#181c22);color:var(--t,#e8eaf0);cursor:pointer;font-size:12px;font-weight:600;font-family:inherit;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}',
      // Hover only where a pointer can hover: on iOS a :hover rule makes the first
      // tap "stick" as hover and the second one click (the double tap on Configure
      // & Preview). touch-action keeps the 300ms double-tap-zoom delay off buttons.
      '@media (hover:hover){.jt-btn:hover{border-color:var(--orange,#BD5728);}}',
      '.jt-btn-sm{padding:5px 10px;font-size:11px;border-radius:6px;}',
      '.jt-btn-primary{background:var(--orange,#BD5728);border-color:var(--orange,#BD5728);color:#fff;font-weight:700;}',
      '@media (hover:hover){.jt-btn-primary:hover{background:#A14A22;border-color:#A14A22;}}',
      '.jt-btn-primary:disabled{opacity:.55;cursor:default;}',
      '.jt-btn-danger{color:#ef4444;border-color:#7f1d1d;background:transparent;}',
      '.jt-empty{text-align:center;padding:56px 20px;color:var(--m,#9aa3ad);font-size:14px;}',
      '.jt-stickybar{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:900;background:var(--s,#111418);border:1px solid var(--orange,#BD5728);border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.5);padding:10px 14px;display:flex;gap:12px;align-items:center;max-width:calc(100vw - 24px);flex-wrap:wrap;justify-content:center;}',
      '.jt-stickybar .n{font-size:13px;font-weight:700;color:var(--t,#e8eaf0);white-space:nowrap;}',
      // Ride above bottom strips (Free-plan banner, z 9999) and, on phones, the
      // 62px #mobile-nav (z 1900): both covered this bar, so the checkboxes'
      // "Configure & Preview (N)" action was unreachable (QA 2026-09-27).
      '.jt-stickybar{margin-bottom:var(--nbd-bottom-chrome,0px);}',
      '@media (max-width:768px){.jt-stickybar{bottom:calc(62px + 12px + env(safe-area-inset-bottom,0px));z-index:1950;}}',
      // Inside the full-screen modal (z 10500) the 62px #mobile-nav is covered,
      // so that offset only made the bar float mid-screen over the filter chips.
      // Dock it to the real bottom edge; on phones span the width (no
      // left:50% + translate, which centred on a shrink-wrapped, wrapping box)
      // with the primary action full-width and 44px+ touch targets.
      '#jtModal .jt-stickybar{bottom:calc(12px + env(safe-area-inset-bottom,0px));margin-bottom:0;}',
      '.jt-stickybar,.jt-stickybar .jt-btn{touch-action:manipulation;-webkit-tap-highlight-color:transparent;}',
      '.jt-stickybar .jt-btn{min-height:44px;}',
      '@media (max-width:640px){.jt-stickybar,#jtModal .jt-stickybar{left:12px;right:12px;transform:none;max-width:none;display:grid;grid-template-columns:1fr auto;gap:10px 12px;padding:12px;}.jt-stickybar .n{align-self:center;}.jt-stickybar .jt-btn-primary{grid-column:1 / -1;min-height:48px;font-size:14px;}}',
      // ── Modal shell ──
      // Phone audit 2026-09-25 (estimate#12): the body had no background, so
      // the full-screen modal was the .96 overlay over the live dashboard —
      // the library intro drew on top of a ghosted "WELCOME BACK" and
      // "+ NEW ESTIMATE", and in the light theme the navy h1 sat on the near-
      // black overlay (1.02:1). The title was hard-coded #fff on a header that
      // is var(--s) — cream in the light theme — so "JOB" vanished (1.06:1).
      // Both now follow the theme tokens, like V2's own .v2-title does.
      '#jtModal{position:fixed;inset:0;z-index:10500;background:rgba(10,12,15,.96);display:none;font-family:"Barlow","Helvetica Neue",sans-serif;padding-top:env(safe-area-inset-top,0);padding-bottom:env(safe-area-inset-bottom,0);}',
      '#jtModal.open{display:flex;flex-direction:column;}',
      '.jt-m-hdr{background:var(--s,#111418);border-bottom:2px solid var(--orange,#BD5728);padding:12px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-shrink:0;}',
      '.jt-m-title{font-family:"Barlow Condensed",sans-serif;font-size:20px;font-weight:800;color:var(--t,#fff);text-transform:uppercase;letter-spacing:.06em;}',
      '.jt-m-title .pro{color:var(--ui-accent-text,var(--orange,#BD5728));}',
      '.jt-m-step{font-size:11px;color:var(--m,#9aa3ad);letter-spacing:.12em;text-transform:uppercase;font-weight:700;}',
      '.jt-m-step b{color:var(--ui-accent-text,var(--orange,#BD5728));}',
      '.jt-m-close{background:var(--orange,#BD5728);border:1px solid var(--orange,#BD5728);color:#fff;padding:10px 18px;cursor:pointer;font-weight:700;border-radius:6px;font-size:13px;min-height:44px;min-width:44px;font-family:inherit;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}',
      '@media (hover:hover){.jt-m-close:hover{background:#A14A22;}}',
      '.jt-m-body{flex:1;overflow-y:auto;min-height:0;padding:18px;color:var(--t,#e8eaf0);background:var(--bg,#0a0c0f);}',
      '.jt-m-body>.jt-col{max-width:960px;margin:0 auto;}',
      '.jt-m-foot{flex-shrink:0;background:var(--s,#111418);border-top:1px solid var(--br,#2a2f35);padding:12px 18px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;}',
      '.jt-run{font-size:13px;color:var(--m,#9aa3ad);}',
      '.jt-run b{font-size:20px;color:var(--t,#e8eaf0);font-weight:800;margin-left:6px;}',
      '@media (max-width:640px){.jt-m-hdr{padding:10px 12px;}.jt-m-title{font-size:15px;}.jt-m-body{padding:10px;}.jt-m-foot{padding:10px 12px;}.jt-m-step{display:none;}}',
      // ── Preconfirm ──
      '.jt-topctl{display:flex;gap:14px;flex-wrap:wrap;align-items:center;background:var(--s2,#181c22);border:1px solid var(--br,#2a2f35);border-radius:10px;padding:12px 14px;margin-bottom:14px;}',
      '.jt-seg{display:inline-flex;border:1px solid var(--br,#2a2f35);border-radius:8px;overflow:hidden;}',
      '.jt-seg button{background:transparent;color:var(--m,#9aa3ad);border:none;padding:8px 14px;cursor:pointer;font-weight:700;font-size:12px;text-transform:uppercase;letter-spacing:.04em;font-family:inherit;-webkit-tap-highlight-color:transparent;}',
      '.jt-seg button.on{background:var(--orange,#BD5728);color:#fff;}',
      '.jt-ctl-lbl{font-size:10.5px;color:var(--m,#9aa3ad);font-weight:700;text-transform:uppercase;letter-spacing:.1em;display:block;margin-bottom:4px;}',
      '.jt-sec{border:1px solid var(--br,#2a2f35);border-radius:10px;margin-bottom:12px;overflow:hidden;background:var(--s,#111418);}',
      '.jt-sec-hdr{display:flex;align-items:center;gap:10px;padding:11px 14px;cursor:pointer;-webkit-user-select:none;user-select:none;background:var(--s2,#181c22);-webkit-tap-highlight-color:transparent;}',
      '.jt-sec-hdr .nm{font-weight:700;font-size:14px;color:var(--t,#e8eaf0);flex:1;min-width:0;}',
      '.jt-sec-hdr .meta{font-size:11px;color:var(--m,#9aa3ad);white-space:nowrap;}',
      '.jt-sec-hdr .chev{color:var(--ui-accent-text,var(--orange,#BD5728));font-size:15px;font-weight:800;width:14px;text-align:center;}',
      '.jt-sec-body{padding:10px 12px;display:flex;flex-direction:column;gap:8px;}',
      '.jt-sec.closed .jt-sec-body{display:none;}',
      '.jt-scopenotes{font-size:11.5px;color:var(--m,#9aa3ad);border-left:3px solid var(--br,#2a2f35);padding:4px 10px;margin:2px 0 4px;line-height:1.45;}',
      '.jt-row{display:flex;gap:10px;align-items:flex-start;padding:9px 10px;border:1px solid var(--br,#2a2f35);border-radius:8px;background:var(--s2,#181c22);}',
      '.jt-row.off{opacity:.45;}',
      '.jt-row.off.jt-extra{opacity:.8;}',
      '.jt-extras-note{font-size:12.5px;font-weight:600;color:var(--t,#e8eaf0);}',
      '.jt-extras-note:empty{display:none;}',
      '.jt-row-main{flex:1;min-width:0;}',
      '.jt-row-name{font-size:13px;font-weight:600;color:var(--t,#e8eaf0);line-height:1.3;}',
      '.jt-row-desc{font-size:11px;color:var(--m,#9aa3ad);margin-top:1px;}',
      '.jt-opt{display:inline-block;font-size:9.5px;font-weight:800;letter-spacing:.08em;color:#eab308;border:1px solid #713f12;border-radius:4px;padding:1px 6px;margin-left:6px;text-transform:uppercase;vertical-align:1px;}',
      '.jt-row-ctrls{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;}',
      '.jt-in{background:var(--s,#111418);border:1px solid var(--br,#2a2f35);color:var(--t,#e8eaf0);border-radius:6px;padding:7px 8px;font-size:13px;font-family:inherit;box-sizing:border-box;}',
      '.jt-in:focus{outline:none;border-color:var(--orange,#BD5728);}',
      '.jt-in-qty{width:76px;text-align:right;}',
      '.jt-in-price{width:92px;text-align:right;}',
      '.jt-mini-lbl{font-size:9.5px;color:var(--m,#9aa3ad);font-weight:700;text-transform:uppercase;letter-spacing:.06em;display:block;margin-bottom:2px;}',
      '.jt-unit{font-size:11px;color:var(--m,#9aa3ad);min-width:24px;}',
      '.jt-lineretail{font-size:12px;font-weight:700;color:var(--ui-accent-text,var(--orange,#BD5728));min-width:90px;text-align:right;white-space:nowrap;}',
      '.jt-brand{max-width:230px;font-size:12px;}',
      '@media (max-width:640px){.jt-row{flex-wrap:wrap;}.jt-row-ctrls{width:100%;justify-content:flex-start;}.jt-lineretail{margin-left:auto;}}',
      '.jt-meas{border:1px dashed var(--br,#2a2f35);border-radius:10px;padding:12px 14px;margin-bottom:14px;background:var(--s,#111418);}',
      '.jt-meas-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-top:10px;}',
      '.jt-area-note{font-size:12px;line-height:1.45;color:var(--m,#9aa3ad);}.jt-area-note:not(:empty){margin:10px 0;}.jt-area-note .jt-btn{min-height:44px;margin-top:4px;}',
      // ── Proposal (customer-facing paper — deliberately light-on-white) ──
      '.jt-prop{max-width:820px;margin:0 auto;background:#fff;color:#1a202c;font-family:Lato,"Helvetica Neue",Arial,sans-serif;border-radius:10px;padding:34px 38px;box-shadow:0 10px 40px rgba(0,0,0,.5);}',
      '.jt-prop-co{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:22px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:#1a202c;}',
      // Compact legal-name line shown UNDER the logo (letterhead), so the name
      // doesn\'t read as a second giant wordmark beside the logo mark.
      '.jt-prop-co-sm{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;margin-top:10px;line-height:1.2;}',
      '.jt-prop-kind{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;color:var(--ui-accent-text,var(--orange,#BD5728));margin-top:3px;}',
      '.jt-prop-meta{font-size:12px;line-height:1.5;color:#4b5a6e;margin-top:6px;white-space:nowrap;}',
      '.jt-prop hr{border:none;border-top:2px solid #1a202c;margin:18px 0 20px;}',
      '.jt-prop-scope h3{margin:0 0 6px;font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:17px;line-height:1.25;font-weight:800;color:#12223D;}',
      '.jt-prop-scope p{margin:0 0 4px;font-size:13px;color:#3b4a5e;line-height:1.6;}',
      '.jt-prop-for{margin:0 0 14px;font-size:13px;color:#14181F;line-height:1.5;}',
      '.jt-prop-for-k{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:#4C4C4D;}',
      '.jt-prop table{width:100%;border-collapse:collapse;font-size:13px;margin-top:16px;}',
      '.jt-prop th{text-align:left;border-bottom:2px solid #1a202c;padding:8px 6px;font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#334155;}',
      '.jt-prop td{padding:10px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top;line-height:1.35;}',
      '.jt-prop .num{text-align:right;white-space:nowrap;}',
      '.jt-prop-grp td{background:#f1f4f8;font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-weight:800;font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:#12223D;padding:8px 6px;border-bottom:1px solid #dfe2e7;}',
      '.jt-prop-tots{margin-top:18px;margin-left:auto;max-width:320px;font-size:14px;}',
      '.jt-prop-tots .r{display:flex;justify-content:space-between;padding:5px 0;color:#334155;}',
      '.jt-prop-tots .g{border-top:2px solid #1a202c;margin-top:6px;padding-top:10px;font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;font-size:18px;font-weight:800;color:#12223D;}',
      '.jt-prop-note{margin-top:22px;font-size:11px;color:#5b6b80;line-height:1.5;}',
      '.jt-prop-warranty{margin-top:16px;font-size:12.5px;color:#334155;line-height:1.5;}',
      // Repair-job "1-year workmanship warranty" box: the whole label is the
      // tap target, 44px tall on touch.
      '.jt-warr{display:flex;align-items:center;gap:8px;min-height:36px;font-size:13px;font-weight:600;color:var(--t,#e8eaf0);cursor:pointer;-webkit-tap-highlight-color:transparent;}',
      '@media (pointer:coarse){.jt-warr{min-height:44px;}}',
      '@media (max-width:640px){.jt-prop{padding:20px 14px;}.jt-prop table{font-size:12.5px;}.jt-prop th,.jt-prop td{padding-left:4px;padding-right:4px;}.jt-prop th:nth-child(3),.jt-prop td:nth-child(3){width:1%;white-space:nowrap;padding-left:0;padding-right:8px;}.jt-prop td:nth-child(3){color:#5b6b80;font-size:11px;}.jt-prop th:nth-child(2),.jt-prop td:nth-child(2){padding-right:3px;}.jt-prop td:first-child{padding-right:8px;}.jt-prop-scope h3{font-size:16px;}}',
      // Under 360px the paper is under 340 wide and the five columns' minimum (Qty, Unit,
      // Unit Price and Total never wrap) is wider than what is left inside its padding, so
      // the Total column ran past the paper (320px: 15-21px with web fonts, 22-31px with
      // fallback fonts). Let the header "Unit Price" wrap, break an over-long Item word only when it
      // has to, and take a pixel or two from the cell padding. The Unit column has its own
      // padding above (nth-child out-ranks the general rule), so it is trimmed on its own: every
      // pixel it gives back keeps one more Item word whole. The paper's own side padding goes 14 -> 10:
      // a phone that hints its text (Android; the CI runner's Chromium) rounds every letter up to a
      // whole pixel, which made "Demobilization", "Documentation" and "Underlayment" break at 320px
      // where an unhinted render (iPhone) kept them whole; 8px more room keeps all three whole either way.
      '@media (max-width:359px){.jt-prop{padding-left:10px;padding-right:10px;}.jt-prop th,.jt-prop td{padding-left:3px;padding-right:3px;}.jt-prop th:nth-child(3),.jt-prop td:nth-child(3){padding-right:4px;}.jt-prop td:first-child{padding-right:6px;overflow-wrap:anywhere;}.jt-prop th.num{white-space:normal;}}',
      // 72px, not 56: NBD's print logo is a three-line lockup and its two small
      // lines were not readable at 56px on a 1x screen.
      '.jt-prop-logo{display:block;max-height:72px;max-width:min(240px,100%);width:auto;height:auto;object-fit:contain;}',
      // Letterhead: the date stays top-right beside the logo (or the masthead
      // name) at every width; the compact legal name and the proposal kind run
      // the full width under it. As a wrapping flex row, a name wider than the
      // space beside the date pushed the date onto its own left-aligned line
      // (NBD on phones up to 390px wide; wider screens for a long company name).
      '.jt-prop-head{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:14px;align-items:start;}',
      '.jt-prop-head .jt-prop-co{min-width:0;overflow-wrap:anywhere;}',
      '.jt-prop-head .jt-prop-co-sm,.jt-prop-head .jt-prop-kind{grid-column:1/-1;}',
      '.jt-prop-head .jt-prop-meta{grid-column:2;grid-row:1;}',
      // Phones, company with no logo: the masthead name takes the full width
      // under the date (beside it, a long word had to break mid-word).
      '@media (max-width:640px){.jt-prop-head .jt-prop-co{grid-column:1/-1;grid-row:2;}}',
      '.jt-createbar{max-width:820px;margin:16px auto 0;background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-radius:10px;padding:14px;display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;}',
      '.jt-createbar .fld{flex:1;min-width:200px;}',
      '.jt-create-err{flex-basis:100%;font-size:13px;font-weight:700;color:var(--red,#ef4444);line-height:1.4;}',
      '.jt-create-err:empty{display:none;}',
      // ── Lead picker (EntityResolver) ──
      '.er-picker{position:relative;}',
      // Two-choice chooser — same flex:1 primary/secondary pair pattern as
      // D2D's Hot Lead "Convert Now" / "Edit First" prompt, for consistency.
      '.er-choice{display:flex;gap:10px;}',
      '.er-choice button{flex:1;}',
      '.er-search-wrap{position:relative;}',
      '.er-search{width:100%;}',
      '.er-back{margin-top:8px;}',
      '.er-selected{display:flex;align-items:center;gap:8px;background:var(--s2,#181c22);border:1px solid var(--br,#2a2f35);border-radius:6px;padding:7px 8px;}',
      '.er-selected-name{font-size:13px;font-weight:700;color:var(--t,#e8eaf0);}',
      '.er-selected-sub{font-size:11px;color:var(--m,#9aa3ad);flex:1;}',
      '.er-results{position:absolute;left:0;right:0;top:100%;margin-top:4px;background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.4);max-height:240px;overflow-y:auto;z-index:5;}',
      '.er-row{padding:8px 10px;cursor:pointer;border-bottom:1px solid var(--br,#2a2f35);}',
      '.er-row:last-child{border-bottom:none;}',
      '.er-row:hover{background:var(--s2,#181c22);}',
      '.er-row-name{display:block;font-size:12.5px;font-weight:600;color:var(--t,#e8eaf0);}',
      '.er-row-sub{display:block;font-size:11px;color:var(--m,#9aa3ad);}',
      '.er-row-empty{cursor:default;font-size:11.5px;color:var(--m,#9aa3ad);}',
      '.er-row-empty:hover{background:transparent;}',
      // ── Success ──
      '.jt-success{max-width:520px;margin:8vh auto 0;text-align:center;background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-radius:14px;padding:38px 26px;}',
      '.jt-success .ic{width:64px;height:64px;border-radius:50%;background:rgba(16,185,129,.12);border:2px solid #10b981;color:#10b981;font-size:30px;line-height:60px;margin:0 auto 14px;}',
      '.jt-success h2{margin:0 0 6px;font-size:20px;color:var(--t,#e8eaf0);}',
      '.jt-success p{margin:0 0 20px;font-size:13px;color:var(--m,#9aa3ad);}',
      '.jt-success .btns{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;}',
      // ── Editor overlay ──
      '#jtEditModal{position:fixed;inset:0;z-index:10600;background:rgba(0,0,0,.65);display:none;align-items:center;justify-content:center;padding:18px;font-family:"Barlow","Helvetica Neue",sans-serif;}',
      '#jtEditModal.open{display:flex;}',
      '.jt-ed-card{background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-radius:12px;width:min(880px,100%);max-height:92vh;display:flex;flex-direction:column;overflow:hidden;color:var(--t,#e8eaf0);box-shadow:0 14px 50px rgba(0,0,0,.6);}',
      '.jt-ed-hdr{padding:14px 18px;border-bottom:2px solid var(--orange,#BD5728);display:flex;justify-content:space-between;align-items:center;gap:10px;}',
      '.jt-ed-hdr .t{font-weight:800;font-size:16px;color:#fff;}',
      '.jt-ed-body{flex:1;overflow-y:auto;min-height:0;padding:16px 18px;}',
      '.jt-ed-foot{padding:12px 18px;border-top:1px solid var(--br,#2a2f35);display:flex;justify-content:flex-end;gap:10px;}',
      '.jt-ed-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}',
      '@media (max-width:640px){.jt-ed-grid{grid-template-columns:1fr;}}',
      '.jt-ed-item{display:flex;gap:8px;align-items:center;padding:8px;border:1px solid var(--br,#2a2f35);border-radius:8px;background:var(--s2,#181c22);flex-wrap:wrap;}',
      '.jt-ed-item .code{flex:1;min-width:160px;}',
      '.jt-ed-price{min-width:70px;font-weight:700;}',
      '.jt-ed-total{margin-top:10px;text-align:right;font-size:13px;}',
      '.jt-fork-note{font-size:11.5px;color:#eab308;border:1px solid #713f12;background:rgba(234,179,8,.06);border-radius:8px;padding:8px 12px;margin-bottom:12px;line-height:1.45;}',
      // ── Upgrades card (stage 2, 2026-09-25) ──
      // Thumb-first: every pick is a 56px row, every tool a 48px button, and
      // number boxes are 16px text (iOS zooms the page on a smaller input).
      // The price sits on its own line so "150 ft × $18 = $2,700" never
      // squeezes the name at 360px.
      '#jtUpgCard:empty,#jtPermit:empty{display:none;}',
      '.jt-upg{border:1px solid var(--br,#2a2f35);border-left:4px solid var(--orange,#BD5728);border-radius:10px;background:var(--s,#111418);margin-bottom:14px;overflow:hidden;}',
      '.jt-upg-hdr{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;background:var(--s2,#181c22);}',
      '.jt-upg-t{font-weight:800;font-size:15px;color:var(--t,#e8eaf0);}',
      '.jt-upg-sum{flex:1;min-width:150px;font-size:13px;font-weight:700;color:var(--ui-accent-text,var(--orange,#BD5728));}',
      '.jt-upg-show{min-height:48px;padding:10px 16px;font-size:14px;}',
      '.jt-upg-body{padding:10px;display:flex;flex-direction:column;gap:10px;}',
      '.jt-upg-note{font-size:12.5px;color:var(--m,#9aa3ad);line-height:1.45;}',
      // Status colours follow the theme tokens, so a light theme's darker
      // --green / --gold / --red apply (a fixed #10b981 on the "paper" theme's
      // white reads at about 2.5:1).
      '.jt-upg-gerr{font-size:12.5px;color:var(--red,#ef4444);line-height:1.45;}',
      '.jt-upg-gerr:empty{display:none;}',
      '.jt-upg-grp{border:1px solid var(--br,#2a2f35);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px;}',
      '.jt-upg-grp-hd{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;}',
      '.jt-upg-grp-t{font-size:14px;font-weight:800;color:var(--t,#e8eaf0);}',
      '.jt-upg-grp-t small{font-size:12px;font-weight:600;color:var(--m,#9aa3ad);margin-left:6px;}',
      '.jt-upg-qty{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--m,#9aa3ad);}',
      '.jt-upg-qty input{width:92px;min-height:48px;text-align:right;font-size:16px;}',
      '.jt-upg-hint{font-size:11.5px;color:var(--m,#9aa3ad);flex-basis:100%;}',
      '.jt-upg-opt{border:1px solid var(--br,#2a2f35);border-radius:10px;background:var(--s2,#181c22);}',
      '.jt-upg-opt.on{border-color:var(--orange,#BD5728);box-shadow:inset 0 0 0 1px var(--orange,#BD5728);}',
      '.jt-upg-pick{display:flex;align-items:flex-start;gap:12px;width:100%;min-height:56px;padding:12px;background:transparent;border:0;color:inherit;text-align:left;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;box-sizing:border-box;}',
      '.jt-upg-pick:disabled{cursor:default;}',
      '.jt-upg-ind{flex:none;width:24px;height:24px;border:2px solid var(--m,#9aa3ad);border-radius:6px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;line-height:1;color:#fff;}',
      '.jt-upg-ind.r{border-radius:50%;}',
      '.on>.jt-upg-pick .jt-upg-ind,.jt-upg-none.on .jt-upg-ind{background:var(--orange,#BD5728);border-color:var(--orange,#BD5728);}',
      '.jt-upg-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;}',
      '.jt-upg-nm{font-size:14.5px;font-weight:700;color:var(--t,#e8eaf0);line-height:1.3;}',
      '.jt-upg-ben{font-size:12.5px;color:var(--m,#9aa3ad);line-height:1.4;}',
      '.jt-upg-war{font-size:12px;color:var(--green,#10b981);line-height:1.4;}',
      '.jt-upg-nc,.jt-upg-inst{font-size:12px;color:var(--m,#9aa3ad);line-height:1.4;}',
      '.jt-upg-px{font-size:14px;font-weight:800;color:var(--ui-accent-text,var(--orange,#BD5728));margin-top:2px;}',
      '.jt-upg-badge{display:inline-block;font-size:10.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;border-radius:4px;padding:2px 6px;margin-left:6px;vertical-align:1px;border:1px solid currentColor;}',
      '.jt-upg-badge.req{color:var(--blue,#3b82f6);}',
      '.jt-upg-badge.star{color:var(--gold,#eab308);}',
      '.jt-upg-badge.no{color:var(--m,#9aa3ad);}',
      '.jt-upg-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:0 12px 12px 48px;}',
      '.jt-upg-tool{min-height:48px;padding:8px 12px;font-size:13px;}',
      '.jt-upg-tool[aria-pressed="true"]{border-color:var(--orange,#BD5728);color:var(--ui-accent-text,var(--orange,#BD5728));}',
      '.jt-upg-why{display:flex;flex-direction:column;gap:4px;padding:0 12px 12px 48px;font-size:12px;color:var(--m,#9aa3ad);}',
      '.jt-upg-why input{width:100%;min-height:48px;font-size:16px;}',
      '.jt-upg-err{font-size:12.5px;color:var(--red,#ef4444);padding:0 12px 12px 48px;line-height:1.4;}',
      '.jt-upg-err:empty{display:none;}',
      '.jt-upg-none{display:flex;align-items:center;gap:12px;width:100%;min-height:48px;padding:10px 12px;border:1px solid var(--br,#2a2f35);border-radius:10px;background:var(--s2,#181c22);color:var(--t,#e8eaf0);font:inherit;font-size:14px;font-weight:700;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}',
      '.jt-upg-none.on{border-color:var(--orange,#BD5728);}',
      '.jt-upg-np{opacity:.62;}',
      '.jt-upg-np .jt-upg-px{color:var(--m,#9aa3ad);font-weight:700;}',
      '.jt-upg-more{min-height:48px;width:100%;font-size:13px;}',
      '@media (max-width:640px){.jt-upg-tools,.jt-upg-why,.jt-upg-err{padding-left:12px;}}',
      // ── Show homeowner page ──
      // Its own layer over the build screen (the rep's controls are gone),
      // light paper like the proposal, safe-area padded for the installed
      // iPhone app, and Add / No thanks the same size on purpose.
      '#jtHomeowner{position:fixed;inset:0;z-index:10560;display:none;flex-direction:column;background:#f8fafc;color:#1a202c;font-family:"Barlow","Helvetica Neue",-apple-system,sans-serif;padding-top:env(safe-area-inset-top,0);padding-bottom:env(safe-area-inset-bottom,0);}',
      '#jtHomeowner.open{display:flex;}',
      '.jt-ho-hdr{flex-shrink:0;background:#fff;border-bottom:1px solid #e2e8f0;padding:14px 18px;}',
      '.jt-ho-co{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#64748b;}',
      '.jt-ho-hdr h2{margin:4px 0 2px;font-size:22px;font-weight:800;color:#1a202c;}',
      '.jt-ho-hdr h2:focus{outline:none;}',
      '.jt-ho-hdr p{margin:0;font-size:14px;color:#475569;line-height:1.45;}',
      '.jt-ho-body{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:14px 16px 24px;}',
      '.jt-ho-col{max-width:720px;margin:0 auto;display:flex;flex-direction:column;gap:14px;}',
      '.jt-ho-min{margin:0;background:#fff7ed;border:1px solid #fed7aa;color:#7c2d12;border-radius:12px;padding:10px 14px;font-size:14px;line-height:1.45;}',
      '.jt-ho-incl{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:0 14px;}',
      '.jt-ho-incl summary{min-height:48px;display:flex;align-items:center;font-size:15px;font-weight:700;cursor:pointer;color:#1a202c;}',
      '.jt-ho-incl ul{margin:0 0 12px;padding-left:20px;font-size:14px;color:#334155;line-height:1.6;}',
      '.jt-ho-grp h3{margin:0 0 8px;font-size:15px;font-weight:800;color:#1a202c;}',
      '.jt-ho-grp h3 small{font-weight:600;color:#64748b;margin-left:6px;font-size:13px;}',
      '.jt-ho-card{background:#fff;border:2px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:10px;}',
      '.jt-ho-card.added{border-color:#10b981;box-shadow:0 0 0 1px #10b981 inset;}',
      '.jt-ho-rec{font-size:13px;font-weight:700;color:#92400e;background:#fef3c7;border-radius:8px;padding:6px 10px;margin-bottom:8px;line-height:1.4;}',
      '.jt-ho-card h4{margin:0 0 4px;font-size:17px;font-weight:800;color:#1a202c;}',
      '.jt-ho-card p{margin:0 0 4px;font-size:14px;color:#475569;line-height:1.45;}',
      '.jt-ho-card .war{color:#065f46;}',
      '.jt-ho-px{font-size:16px;color:#1a202c;margin:8px 0 10px;}',
      '.jt-ho-px b{font-size:19px;}',
      '.jt-ho-btns{display:grid;grid-template-columns:1fr 1fr;gap:10px;}',
      '.jt-ho-btn{min-height:52px;border-radius:10px;border:2px solid #cbd5e1;background:#fff;color:#1a202c;font:inherit;font-size:16px;font-weight:800;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}',
      '.jt-ho-btn[aria-pressed="true"].add{background:#10b981;border-color:#10b981;color:#fff;}',
      '.jt-ho-btn[aria-pressed="true"].no{background:#e2e8f0;border-color:#94a3b8;}',
      '.jt-ho-foot{flex-shrink:0;background:#fff;border-top:1px solid #e2e8f0;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}',
      '.jt-ho-tot{font-size:14px;color:#475569;}',
      '.jt-ho-tot b{display:block;font-size:24px;color:#1a202c;}',
      '.jt-ho-done{min-height:52px;padding:10px 20px;border-radius:10px;border:0;background:var(--orange,#BD5728);color:#fff;font:inherit;font-size:16px;font-weight:800;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  // ══════════════════════════════════════════════════════════════════════
  // Modal shell (injected once — estimate-v2-ui ensureModal pattern)
  // ══════════════════════════════════════════════════════════════════════

  function ensureModal() {
    ensureStyles();
    if (document.getElementById('jtModal')) return;

    var modal = document.createElement('div');
    modal.id = 'jtModal';
    modal.innerHTML =
      '<div class="jt-m-hdr">' +
        '<div class="jtx-dflex-aibaseline-gap14px">' +
          '<span class="jt-m-title">Job <span class="pro">Templates</span></span>' +
          '<span class="jt-m-step" id="jtStepLbl"></span>' +
        '</div>' +
        '<button type="button" class="jt-m-close" data-jt-action="close-modal">✕ Close</button>' +
      '</div>' +
      '<div class="jt-m-body" id="jtModalBody"></div>' +
      '<div class="jt-m-foot" id="jtModalFoot" style="display:none;"></div>';
    document.body.appendChild(modal);

    var ed = document.createElement('div');
    ed.id = 'jtEditModal';
    ed.innerHTML = '<div class="jt-ed-card" id="jtEditCard"></div>';
    document.body.appendChild(ed);
  }

  function modalOpen() {
    var m = document.getElementById('jtModal');
    return !!(m && m.classList.contains('open'));
  }

  function showModal() {
    ensureModal();
    document.getElementById('jtModal').classList.add('open');
  }

  function closeModal() {
    var m = document.getElementById('jtModal');
    if (m) m.classList.remove('open');
    var e = document.getElementById('jtEditModal');
    if (e) e.classList.remove('open');
    state.step = 'library';
    state.creating = false;
    state.createErr = '';
    state.workLead = state.leadId || state.workLead;
    state.leadId = null; // lead context is per-open, never sticky
    startWork('');       // a customer's unsaved job waits for that customer
    state.pickedCustomer = null;
    state.attachMsg = '';
    state.repairWarranty = false; // a warranty is chosen per estimate — never carried into the next one
    state.taxOn = false;          // so is sales tax
    state.warrantyPackage = 'standard'; // so is the siding package
    state.upg = freshUpg();       // so are upgrade picks, stars and "No thanks" answers
    var ho = document.getElementById('jtHomeowner');
    if (ho) { ho.classList.remove('open'); ho.innerHTML = ''; }
    if (state.host === 'modal') {
      state.host = 'view';
      state.forScope = false;
      state.scopeCb = null;
    }
    reRender(); // refresh the dashboard view (selection state may have changed)
  }

  // ══════════════════════════════════════════════════════════════════════
  // LIBRARY view
  // ══════════════════════════════════════════════════════════════════════

  function renderStats(list) {
    var all = allTemplates();
    var customs = all.filter(isCustom).length;
    var cats = {};
    all.forEach(function (t) { if (t && t.category) cats[t.category] = 1; });
    function tile(k, v, color) {
      return '<div class="jt-stat" style="border-left-color:' + esc(color) + ';">' +
        '<div class="k">' + esc(k) + '</div><div class="v"' + (k === 'Showing' ? ' data-jt-showing' : '') + '>' + esc(v) + '</div></div>';
    }
    return '<div class="jt-stats">' +
      tile('Templates', all.length, '#3b82f6') +
      tile('Custom', customs, '#8b5cf6') +
      tile('Categories', Object.keys(cats).length, '#10b981') +
      tile('Showing', list.length, '#f59e0b') +
      tile('Selected', state.selected.length, 'var(--orange,#BD5728)') +
      '</div>';
  }

  function renderPills() {
    var meta = categoryMeta();
    var all = allTemplates();
    var counts = {};
    all.forEach(function (t) { if (t) counts[t.category] = (counts[t.category] || 0) + 1; });

    var catPills = '<button type="button" class="jt-pill' + (state.category === 'all' ? ' on' : '') + '" ' +
      'data-jt-action="set-category" data-id="all" style="' +
      (state.category === 'all' ? 'border-color:var(--orange,#BD5728);color:var(--ui-accent-text,var(--orange,#BD5728));background:rgba(189,87,40,.09);' : '') +
      '">All <span class="ct">' + all.length + '</span></button>';
    Object.keys(meta).forEach(function (key) {
      var c = counts[key] || 0;
      if (!c) return;
      var on = state.category === key;
      var col = catColor(key);
      catPills += '<button type="button" class="jt-pill' + (on ? ' on' : '') + '" data-jt-action="set-category" data-id="' + esc(key) + '"' +
        (on ? ' style="border-color:' + esc(col) + ';color:' + esc(col) + ';background:' + esc(col) + '18;"' : '') + '>' +
        esc(catIcon(key)) + ' ' + esc(catLabel(key)) + ' <span class="ct">' + c + '</span></button>';
    });

    var typePills = '<button type="button" class="jt-pill' + (state.jobType === 'all' ? ' on' : '') + '" data-jt-action="set-jobtype" data-id="all"' +
      (state.jobType === 'all' ? ' style="border-color:var(--orange,#BD5728);color:var(--ui-accent-text,var(--orange,#BD5728));background:rgba(189,87,40,.09);"' : '') +
      '>All types</button>';
    Object.keys(JOB_TYPES).forEach(function (key) {
      var on = state.jobType === key;
      typePills += '<button type="button" class="jt-pill' + (on ? ' on' : '') + '" data-jt-action="set-jobtype" data-id="' + esc(key) + '"' +
        (on ? ' style="border-color:var(--orange,#BD5728);color:var(--ui-accent-text,var(--orange,#BD5728));background:rgba(189,87,40,.09);"' : '') + '>' +
        esc(JOB_TYPES[key]) + '</button>';
    });

    return '<div class="jt-controls">' +
      '<input type="text" class="jt-search" id="jtSearch" aria-label="Search templates" data-jt-action="search" ' +
        'placeholder="Search templates by name, tag, or description..." value="' + esc(state.search) + '">' +
      '<div class="jt-pills">' + typePills + '</div>' +
      '<div class="jt-pills">' + catPills + '</div>' +
      '</div>';
  }

  // The company's shared templates (job-templates-shared.js, 2026-12-25): who
  // sees this template, and the owner's Share / Undo / Stop sharing.
  function shareState(t) {
    var SH = window.NBDSharedTemplates, JT = engine();
    var on = !!(SH && SH.get(t.id)), owner = !!(SH && SH.isOwner());
    return { on: on, owner: owner, mine: !!(JT && JT.mine && JT.mine(t.id)), undo: owner && SH.canUndo(t.id) };
  }
  function shareChip(t, s) {
    var chip = function (txt) { return ' <span class="jt-chip">' + txt + '</span>'; };
    if (!s.on) return s.owner && s.mine ? chip('Only you see this') : '';
    if (!s.mine) return chip(s.owner ? 'Shared with your team' : 'Your company\'s template');
    return chip(s.owner ? 'Shared, with changes only you see' : 'Your company\'s template. Your own older copy is set aside');
  }
  function shareButtons(t, s) {
    if (!s.owner) return '';
    var b = function (act, label) { return '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="' + act + '" data-id="' + esc(t.id) + '">' + label + '</button>'; };
    var out = (s.mine ? b('share-template', s.on ? 'Share changes' : 'Share with team') : '') +
      (s.undo && (s.on || !s.mine) ? b('undo-template', s.on ? 'Undo last change' : 'Share it again') : '') + (s.on ? b('stop-template', 'Stop sharing') : '');
    return out ? '<div class="jt-chips">' + out + '</div>' : '';
  }

  function renderCard(t) {
    var share = shareState(t);
    var col = catColor(t.category);
    var sel = isSelected(t.id);
    var custom = isCustom(t);
    var items = (t.items || []).length;
    var band = priceBand(t);
    var tags = (t.tags || []).slice(0, 3).map(function (tg) {
      return '<span class="jt-chip">#' + esc(tg) + '</span>';
    }).join('');
    // Primary card CTA — the always-visible entry into the use flow, so the
    // rep never has to discover the checkbox + sticky bar to apply a
    // template. In scope mode it inserts into the open estimate; otherwise
    // it runs configure → preview → attribute-to-customer → create.
    var useLabel = state.forScope ? 'Insert into estimate →' : 'Use this template →';
    var useTitle = state.forScope
      ? 'Add this template to the open estimate'
      : 'Configure this template, then apply it to a customer, lead, or prospect';

    return '<div class="jt-card' + (sel ? ' sel' : '') + '" style="border-left-color:' + esc(col) + ';">' +
      '<div class="jt-card-top">' +
        '<input type="checkbox" class="jt-check" data-jt-action="toggle-select" data-id="' + esc(t.id) + '"' + (sel ? ' checked' : '') + ' aria-label="Select ' + esc(t.name) + '">' +
        '<div class="jtx-fx1-minw0">' +
          '<div class="jt-card-name">' + esc(t.name) +
            (custom ? ' <span class="jt-chip jtx-c8b5cf6-bor8b5cf6">Custom</span>' : '') + shareChip(t, share) +
          '</div>' +
          '<div class="jt-chips jtx-mt4px">' +
            '<span class="jt-chip" style="color:color-mix(in srgb,' + esc(col) + ' 50%, var(--t, #e8eaf0));border-color:' + esc(col) + '55;">' + esc(catIcon(t.category)) + ' ' + esc(catLabel(t.category)) + '</span>' +
            (t.jobType ? '<span class="jt-chip">' + esc(JOB_TYPES[t.jobType] || t.jobType) + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="jt-card-desc">' + esc(t.description || '') + '</div>' +
      '<div class="jt-chips">' +
        '<span class="jt-chip">' + items + ' item' + (items === 1 ? '' : 's') + '</span>' +
        (t.durationHint ? '<span class="jt-chip">⏱ ' + esc(t.durationHint) + '</span>' : '') +
        // Subtle stickiness signal — list() stamps useCount from the usage map.
        (Number(t.useCount) > 0 ? '<span class="jt-chip jt-used-chip">used ' + Number(t.useCount) + '×</span>' : '') +
        tags +
      '</div>' +
      '<div class="jt-card-actions">' +
        '<button type="button" class="jt-btn jt-btn-primary jt-card-use" data-jt-action="quick-use" data-id="' + esc(t.id) + '" title="' + esc(useTitle) + '">' + useLabel + '</button>' +
        '<div class="jt-card-foot">' +
          '<span class="jt-band">' + (band ? esc(band) : '&nbsp;') + '</span>' +
          '<div class="jtx-dflex-gap6px">' +
            (share.on && !share.owner ? '' : '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="edit-template" data-id="' + esc(t.id) + '">Edit</button>') +
            '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="duplicate-template" data-id="' + esc(t.id) + '">Duplicate</button>' +
            (custom && (!share.on || (share.owner && share.mine)) ? '<button type="button" class="jt-btn jt-btn-sm jt-btn-danger" data-jt-action="delete-template" data-id="' + esc(t.id) + '">' + (share.on ? 'Drop my changes' : 'Delete') + '</button>' : '') +
          '</div>' +
        '</div>' +
        shareButtons(t, share) +
      '</div>' +
      '</div>';
  }

  // "Recently used" strip — top 6 by lastUsedAt (list() overlays the usage
  // map), compact cards, hidden entirely when nothing has been used yet.
  // Tapping a card toggles selection (same effect as the grid checkbox).
  function renderRecentStrip() {
    var recent = allTemplates()
      .filter(function (t) { return t && Number(t.useCount) > 0 && t.lastUsedAt != null; })
      .sort(function (a, b) { return Number(b.lastUsedAt || 0) - Number(a.lastUsedAt || 0); })
      .slice(0, 6);
    if (!recent.length) return '';
    var cards = recent.map(function (t) {
      var col = catColor(t.category);
      var sel = isSelected(t.id);
      return '<button type="button" class="jt-recent-card' + (sel ? ' sel' : '') + '" ' +
        'data-jt-action="quick-select" data-id="' + esc(t.id) + '" ' +
        'style="border-left-color:' + esc(col) + ';" aria-label="Select ' + esc(t.name) + '">' +
        '<span class="jt-recent-ic">' + esc(catIcon(t.category)) + '</span>' +
        '<span class="jtx-minw0">' +
          '<span class="jt-recent-name">' + esc(t.name) + '</span>' +
          '<span class="jt-recent-meta">used ' + Number(t.useCount) + '×</span>' +
        '</span>' +
        (sel ? '<span class="jt-recent-check">✓</span>' : '') +
        '</button>';
    }).join('');
    return '<div class="jt-recent">' +
      '<div class="jt-recent-hdr">🕘 Recently used</div>' +
      '<div class="jt-recent-row">' + cards + '</div>' +
      '</div>';
  }

  function renderStickyBar() {
    var n = state.selected.length;
    if (!n) return '';
    var label = state.forScope ? 'Insert setup (' + n + ')' : 'Configure &amp; Preview (' + n + ')';
    return '<div class="jt-stickybar">' +
      '<span class="n">' + n + ' template' + (n === 1 ? '' : 's') + ' selected</span>' +
      '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="clear-selection">Clear</button>' +
      '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="open-preconfirm">' + label + '</button>' +
      '</div>';
  }

  function renderLibrary() {
    ensureStyles();
    if (window.NBDSharedTemplates) window.NBDSharedTemplates.refresh();   // at most every two minutes; repaints only on a change
    var JT = engine();
    if (!JT) {
      return '<div class="jt-wrap"><div class="jt-empty">' +
        '<div class="jtx-fs34px-mb10px">📋</div>' +
        'Job templates are still loading.<br>' +
        '<button type="button" class="jt-btn jtx-mt14px" data-jt-action="rerender">Retry</button>' +
        '</div></div>';
    }
    var list = getFiltered();
    var hdrBtns =
      '<div class="jtx-dflex-gap8px">' +
        '<button type="button" class="jt-btn" data-jt-action="company-prices">Company prices</button>' +
        '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="new-template">+ New Template</button>' +
      '</div>';
    // In modal (picker) mode the dashboard page header isn't around us,
    // so include a compact heading either way.
    return '<div class="jt-wrap">' +
      '<div class="jt-hdr"><div>' +
        '<h1>Job Templates</h1>' +
        '<p>Pre-built quotes — select one or more, customize, and generate a retail estimate.</p>' +
      '</div>' + hdrBtns + '</div>' +
      renderStats(list) +
      renderPills() +
      renderRecentStrip() +
      '<div class="jt-results">' + renderResults(list) + '</div>' +
      renderStickyBar() +
      '</div>';
  }

  // The card grid alone. A search keystroke repaints only this (and the
  // Showing count), never the search box: rebuilding the focused input
  // closed the phone keyboard after one letter and, with the picker open
  // over the dashboard view, moved the caret to the hidden view's box.
  function renderResults(list) {
    var cards = list.map(renderCard).join('');
    return cards ? '<div class="jt-grid">' + cards + '</div>'
                 : '<div class="jt-empty">No templates match your filters.</div>';
  }

  // Search repaint in place. Returns false when the box's library is not
  // found (the caller then repaints the whole library as before).
  function paintSearchResults(input) {
    var host = input && typeof input.closest === 'function'
      ? (input.closest('#jtModalBody') || input.closest('#jobTemplatesContainer')) : null;
    var box = host && typeof host.querySelector === 'function' ? host.querySelector('.jt-results') : null;
    if (!box) return false;
    var list = getFiltered();
    box.innerHTML = renderResults(list);
    var showing = host.querySelector('[data-jt-showing]');
    if (showing) showing.textContent = String(list.length);
    // The other library (the dashboard view behind an open picker) repaints
    // whole: its box is not the one being typed in.
    if (host.id === 'jtModalBody') paintView();
    else if (modalOpen() && state.step === 'library') {
      var mb = document.getElementById('jtModalBody');
      if (mb) mb.innerHTML = renderLibrary();
    }
    return true;
  }

  // Public: render() → HTML string (same contract as _productLib.render()).
  function render() {
    return renderLibrary();
  }

  function viewHost() { return document.getElementById('jobTemplatesContainer'); }

  function paintView() {
    var host = viewHost();
    if (host) host.innerHTML = renderLibrary();
  }

  function paintModal() {
    ensureModal();
    var body = document.getElementById('jtModalBody');
    var foot = document.getElementById('jtModalFoot');
    var stepLbl = document.getElementById('jtStepLbl');
    if (!body || !foot) return;

    var stepNames = state.host === 'modal'
      ? ['library', 'preconfirm'].concat(state.forScope ? [] : ['preview'])
      : ['preconfirm'].concat(state.forScope ? [] : ['preview']);
    if (stepLbl) {
      stepLbl.innerHTML = stepNames.map(function (s) {
        var lbl = s === 'library' ? 'Pick' : (s === 'preconfirm' ? 'Configure' : 'Preview');
        return (s === state.step) ? '<b>' + lbl + '</b>' : lbl;
      }).join(' › ');
      // Opened for a customer (the customer page's Job Templates button, the
      // card's Template Quote): say who, on every step (J-021, 2026-12-14).
      var forLead = state.leadId && Array.isArray(window._leads)
        ? window._leads.filter(function (l) { return l && String(l.id) === String(state.leadId); })[0] : null;
      var forName = forLead ? ((forLead.firstName || '') + ' ' + (forLead.lastName || '')).trim() || String(forLead.name || '') : '';
      if (forName) stepLbl.innerHTML = 'For ' + esc(forName) + ' · ' + stepLbl.innerHTML;
    }

    if (state.step === 'library') {
      body.innerHTML = renderLibrary();
      foot.style.display = 'none';
    } else if (state.step === 'preconfirm') {
      body.innerHTML = renderPreconfirm();
      foot.innerHTML = renderPreconfirmFoot();
      foot.style.display = 'flex';
      refreshTotals(); // populate running total + per-line retail
    } else if (state.step === 'preview') {
      var res = resolveCurrent();
      state.lastResolved = res;
      var model = upgModel(res);
      ensurePaperFonts();
      body.innerHTML = ratesNoteHtml(res) + renderPreview(res, model);
      _jtWireLeadPicker();
      foot.innerHTML =
        '<button type="button" class="jt-btn" data-jt-action="back-to-preconfirm">← Back to edit</button>' +
        '<span class="jt-run" id="jtRunTotal">' + runTotalHtml(res, model) + '</span>';
      foot.style.display = 'flex';
    } else if (state.step === 'success') {
      body.innerHTML = renderSuccess();
      foot.style.display = 'none';
    }
    body.scrollTop = 0;
  }

  // Public: reRender — repaints whichever host is live.
  // opts.background (the engine's one-time cloud pull, 2026-10-06): data
  // changed under the rep, not because they did something. Never rebuild an
  // open Configure/Preview/Success screen (paintModal resets scrollTop and
  // the inputs); those steps re-read the templates on their next paint. An
  // open library repaints in place, keeping its scroll position.
  function reRender(opts) {
    if (opts && opts.background) {
      if (modalOpen()) {
        if (state.step !== 'library') { paintView(); return; }
        var mb = document.getElementById('jtModalBody');
        var keep = mb ? mb.scrollTop : 0;
        if (state.host === 'modal') paintModal();
        if (mb) mb.scrollTop = keep;
      }
      paintView();
      return;
    }
    if (modalOpen() && state.step !== 'library') { paintModal(); return; }
    if (modalOpen() && state.host === 'modal') { paintModal(); }
    paintView();
  }

  // ══════════════════════════════════════════════════════════════════════
  // PRECONFIRM step
  // ══════════════════════════════════════════════════════════════════════

  function renderPreconfirm() {
    ensureChoices();
    seedMeasurements();

    // Tier row only where the tier prices something (a tierPriced template —
    // none today). On every current template it changed no number and only
    // printed "Preferred" on the paperwork (2026-09-25).
    var tierSeg = tiersApplyNow()
      ? '<div><span class="jt-ctl-lbl">Tier</span><div class="jt-seg">' +
        tierChoices().map(function (t) {
          return '<button type="button" class="' + (state.tier === t ? 'on' : '') + '" data-jt-action="set-tier" data-id="' + t + '">' + TIER_LABELS[t] + '</button>';
        }).join('') + '</div></div>'
      : '';

    var RS = roofSys();
    var roofRows = roofLines();
    var brandSeg = RS && roofRows.length && state.tier !== 'economy'
      ? '<div><span class="jt-ctl-lbl">Shingle maker</span><div class="jt-seg">' +
        RS.brandList().map(function (b) {
          return '<button type="button" class="' + (RS.brandOf(roofRows) === b.key ? 'on' : '') + '" data-jt-action="set-roof-brand" data-id="' + esc(b.key) + '" aria-pressed="' + (RS.brandOf(roofRows) === b.key) + '">' + esc(b.label) + '</button>';
        }).join('') + '</div></div>'
      : '';

    var repairBox = selectionHasRepair()
      ? '<div><span class="jt-ctl-lbl">Warranty</span>' +
        '<label class="jt-warr"><input type="checkbox" class="jt-check" data-jt-action="set-repair-warranty"' +
        (state.repairWarranty ? ' checked' : '') + '> 1-year workmanship warranty</label></div>'
      : '';

    var packageSeg = selectionHasSiding()
      ? '<div><span class="jt-ctl-lbl">Siding package (labor warranty)</span><div class="jt-seg">' +
        WARRANTY_PACKAGES.map(function (p) {
          return '<button type="button" class="' + (state.warrantyPackage === p ? 'on' : '') + '" data-jt-action="set-warranty-package" data-id="' + p + '">' + WARRANTY_PACKAGE_LABELS[p] + '</button>';
        }).join('') + '</div></div>'
      : '';

    var modeSeg ='<div><span class="jt-ctl-lbl">Job mode</span><div class="jt-seg">' +
      ['cash', 'insurance'].map(function (m) {
        return '<button type="button" class="' + (state.jobMode === m ? 'on' : '') + '" data-jt-action="set-jobmode" data-id="' + m + '">' + (m === 'cash' ? 'Cash' : 'Insurance') + '</button>';
      }).join('') + '</div></div>';

    // County/tax jurisdiction — same tax map + neutral default as the V2
    // builder, so preview tax == saved tax == V2 tax ("Other / My county"
    // = '' rides the engines' 7% fallback by design).
    var countySel = '<div><span class="jt-ctl-lbl">County / Tax</span>' +
      '<select class="jt-in jtx-minw180px" data-jt-action="set-county">' +
      countyOptions().map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (state.county === o.value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('') + '</select></div>' +
      '<div><span class="jt-ctl-lbl">Sales tax</span>' +
      '<label class="jt-warr"><input type="checkbox" class="jt-check" data-jt-action="set-tax-on"' +
      (state.taxOn ? ' checked' : '') + '> Charge sales tax</label></div>';

    var measBtn = '<div class="jtx-mlauto"><span class="jt-ctl-lbl">&nbsp;</span>' +
      '<button type="button" class="jt-btn" data-jt-action="toggle-meas">📐 Measurements ' + (state.measOpen ? '▾' : '▸') + '</button></div>';

    // The Upgrades card sits right under the job's controls, above the line
    // items. It is painted by refreshTotals() (it needs the resolved lines —
    // offers and footage follow the scope), so this is only its slot.
    var html = '<div class="jt-col">' +
      '<div class="jt-topctl">' + tierSeg + brandSeg + modeSeg + countySel + repairBox + packageSeg + measBtn + '</div>' +
      (state.measOpen ? renderMeasPanel() : '') +
      '<div id="jtGarage" role="status"></div>' +
      '<div id="jtOwnPrice" role="status"></div>' +
      '<div id="jtPermit" class="jt-topctl"></div>' +
      '<div id="jtUpgCard"></div>';

    state.selected.forEach(function (tid) {
      html += renderTplSection(tid);
    });

    html += '</div>';
    return html;
  }

  // A roof area typed by hand may be the flat footprint: the note under the boxes offers
  // the pitch's slope, once, and Undo (roof-area-basis.js). Only a tap changes the area.
  var AREA_PITCH = { rawSqft: 'pitch', garageSqft: 'garagePitch' };
  function areaCtx(k) {
    return { area: state.measurements[k], rise: state.measurements[AREA_PITCH[k]], basis: state.areaBasis[k],
      lead: k === 'rawSqft' ? tiedLead() : null };
  }
  function areaNote(k) {
    var A = window.NBDRoofArea;
    var html = A ? A.html(A.view(areaCtx(k)), function (act, label) {
      return '<button type="button" class="jt-btn" data-jt-action="area-slope" data-id="' + k + ':' + act + '">' + esc(label) + '</button> ';
    }) : '';
    return html && k === 'garageSqft' ? 'Garage: ' + html : html;
  }
  function paintAreaNotes() {
    Object.keys(AREA_PITCH).forEach(function (k) {
      var host = document.getElementById('jtArea-' + k), html = host ? areaNote(k) : '';
      // Left alone when nothing changed, so a press on its button is never lost to a repaint.
      if (host && host._html !== html) { host.innerHTML = html; host._html = html; }
    });
  }
  function areaSlope(id) {
    var k = String(id || '').split(':')[0], back = /:undo$/.test(id), A = window.NBDRoofArea;
    var next = A && AREA_PITCH[k] ? A[back ? 'undo' : 'apply'](areaCtx(k)) : null;
    if (next === null) return;
    state.measurements[k] = state.measTyped[k] = next;
    var box = document.querySelector('[data-jt-meas="' + k + '"]');
    if (box) box.value = String(next);
    paintAreaNotes();
    var btn = document.querySelector('#jtArea-' + k + ' button');   // the tapped button is gone
    if (btn) btn.focus();
    scheduleResolve();
  }

  function renderMeasPanel() {
    var driven = anyMeasurementDriven();
    // Only the boxes a line in this job reads, plus any the rep already typed.
    var JT = engine();
    var used = JT && typeof JT.measurementsUsed === 'function' ? JT.measurementsUsed(buildSelection()) : null;
    var fields = Object.keys(MEAS_DEFAULTS).filter(function (k) {
      return !used || used[k] || (state.measTyped[k] !== undefined && !/^garage/.test(k));
    }).map(function (k) {
      var v = state.measurements[k];
      if (typeof MEAS_DEFAULTS[k] === 'boolean') {
        return '<label class="jtx-dflex-aicenter-gap8px">' +
          '<input type="checkbox" class="jt-check jtx-wd17px-hei17px-minw17px" data-jt-meas="' + esc(k) + '"' + (v ? ' checked' : '') + '>' +
          esc(MEAS_LABELS[k] || k) + '</label>';
      }
      // Held as a share of the deck (0.15), shown and typed as a percent (15).
      if (k === 'deckReplacePct') v = Math.round((Number(v) || 0) * 10000) / 100;
      return '<div><span class="jt-mini-lbl">' + esc(MEAS_LABELS[k] || k) + '</span>' +
        '<input type="number" step="any" class="jt-in jtx-wd100" data-jt-meas="' + esc(k) + '" value="' + esc(v == null ? '' : v) + '"></div>';
    }).join('');
    if (mfOn()) {
      mfLoad();
      if (houseAndGarage()) fields += '<div><span class="jt-mini-lbl">Garage waste (%), blank uses its pitch’s own</span>' +
        '<input type="number" step="any" min="0" max="100" class="jt-in jtx-wd100" data-jt-meas="garageWastePct" value="' + esc(wastePct('garageWastePct') == null ? '' : wastePct('garageWastePct')) + '"></div>';
    }
    return '<div class="jt-meas">' +
      '<div class="jtx-fs12px-w700-corange">Measurements' +
      (driven && fields ? ' <span class="jtx-ceab308-w600-ttnone">— required: a selected template scales to real measurements</span>' : '') +
      '</div>' +
      (fields ? '<div class="jt-meas-grid">' + fields + '</div>' +
        '<div class="jt-area-note" id="jtArea-rawSqft" role="status">' + areaNote('rawSqft') + '</div>' +
        '<div class="jt-area-note" id="jtArea-garageSqft" role="status">' + areaNote('garageSqft') + '</div>' +
        '<button type="button" class="jt-btn" data-jt-action="import-qm">📎 ' + (window.NBDFlags && window.NBDFlags.enabled('measurePdfImport') ? 'Import a measurement PDF' : 'Import a QuickMeasure PDF') + '</button>' +
        '<div role="status">' + esc(state.qmNote || '') + '</div>' + (mfOn() ? '<div id="jtWasteLog">' + wasteLogHtml() + '</div>' : '')
        : '<div class="jt-row-desc">No line in this job follows a measurement. Set the quantities on the lines.</div>') +
      '</div>';
  }

  function renderTplSection(tid) {
    var t = getTpl(tid);
    if (!t) return '';
    var ch = state.choices[tid] || [];
    var closed = !!state.collapsed[tid];
    var included = ch.filter(function (c) { return c.included !== false; }).length;
    var col = catColor(t.category);

    var rows = (t.items || []).map(function (it, i) {
      return renderItemRow(tid, it, ch[i] || {}, i);
    }).join('');

    return '<div class="jt-sec' + (closed ? ' closed' : '') + '" style="border-left:4px solid ' + esc(col) + ';">' +
      '<div class="jt-sec-hdr" data-jt-action="toggle-section" data-id="' + esc(tid) + '">' +
        '<span class="chev">' + (closed ? '+' : '−') + '</span>' +
        '<span class="nm">' + esc(catIcon(t.category)) + ' ' + esc(t.name) + '</span>' +
        '<span class="meta">' + included + '/' + (t.items || []).length + ' items' +
          (t.durationHint ? ' · ' + esc(t.durationHint) : '') + '</span>' +
      '</div>' +
      '<div class="jt-sec-body">' +
        (t.scopeNotes ? '<div class="jt-scopenotes">' + esc(t.scopeNotes) + '</div>' : '') +
        '<div class="jt-extras-note" data-jt-extras="' + esc(tid) + '">' + esc(extrasNote(tid)) + '</div>' +
        rows +
      '</div>' +
      '</div>';
  }

  // The line above a template's rows that says extras are there to add.
  function extrasNote(tid) {
    var t = getTpl(tid);
    var ch = state.choices[tid] || [];
    var n = ((t && t.items) || []).filter(function (it, i) { return it && it.optional && ch[i] && ch[i].included === false; }).length;
    if (!n) return '';
    return n === 1 ? '1 optional extra is not on this quote. Tick it to add it.'
      : n + ' optional extras are not on this quote. Tick one to add it.';
  }

  // The line's own options, less what this company no longer sells, plus the
  // roof lineup's parts for the tier (roof package templates).
  function brandOptionsFor(tid, it, choice) {
    var RS = roofSys();
    var own = Array.isArray(it.brandOptions) ? it.brandOptions : [];
    if (!RS || it.custom) return own;
    var out = own.filter(function (o) { return RS.offered(o.code) || o.code === choice.brandCode; });
    if (!takesRoofSystem(tid)) return out;
    var slot = RS.slotOf(it.code);
    if (!slot || slot === 'nails') return out;
    var add = slot === 'shingle' ? [] : [RS.codeFor(slot, state.tier, null)];
    RS.brandList().forEach(function (b) { add.push(RS.codeFor(slot, state.tier, b.key)); });
    add.concat(choice.brandCode || it.code).forEach(function (code) {
      if (code && !out.some(function (o) { return o.code === code; })) out.push({ code: code, label: itemLabel({ code: code }) });
    });
    // Economy offers no TAMKO and no 3-tab. The line's current pick stays in view; economyShingleProblem stops the save.
    if (slot === 'shingle' && state.tier === 'economy') out = out.filter(function (o) { return o.code === choice.brandCode || !RS.economyProblem(o.code); });
    return out;
  }
  function economyShingleProblem() {
    var RS = roofSys(), bad = '';
    if (state.tier !== 'economy' || !RS) return '';
    state.selected.forEach(function (tid) {
      var t = getTpl(tid);
      // New roofs only, HailGuard's template included: a repair uses what is on the roof.
      if (!t || (t.jobType !== 'replacement' && t.pricing !== 'tierRates')) return;
      (t.items || []).forEach(function (it, i) {
        var c = (state.choices[tid] || [])[i];
        if (!bad && it && it.code && !(c && c.included === false)) bad = RS.economyProblem((c && c.brandCode) || it.code);
      });
    });
    return bad;
  }

  function renderItemRow(tid, it, choice, idx) {
    var incl = choice.included !== false;
    var unit = itemUnit(it, choice);
    // The picked line's own name, not the template default's.
    var name = itemLabel(!it.custom && choice.brandCode ? { code: choice.brandCode } : it);
    var desc = itemDesc(it);
    // On a TAMKO roof this line is quoted as plain jobsite protection (roof-systems.js): show what the quote will say.
    if (it.code === 'LAB JSP-SYS' && roofSys()) {
      var tp = getTpl(tid), roof = tp.items.map(function (x, i) { return { code: ((state.choices[tid] || [])[i] || {}).brandCode || (x && x.code) }; });
      if (state.jobMode === 'insurance') {
        desc = roofSys().insuranceLineCode(it.code, roof, tp.tierPriced === true ? state.tier : null);
        name = itemLabel({ code: desc });
      } else if (tp.pricing === 'tierRates') name = roofSys().packageLineName(it.code, name, roof);
    }
    var qtyVal = shownQty(tid, idx);
    var note = followNote(tid, idx);
    var ventNote = window.NBDRoofSystems ? window.NBDRoofSystems.ventCovers(choice.brandCode || it.code) : '';
    var priceVal = (choice.unitPriceOverride === null || choice.unitPriceOverride === undefined) ? '' : choice.unitPriceOverride;

    var brandSel = '';
    var brandOpts = brandOptionsFor(tid, it, choice);
    if (brandOpts.length) {
      brandSel = '<select class="jt-in jt-brand" data-jt-action="item-brand" data-tid="' + esc(tid) + '" data-idx="' + idx + '">' +
        brandOpts.map(function (o) {
          var on = (choice.brandCode || it.code) === o.code;
          return '<option value="' + esc(o.code) + '"' + (on ? ' selected' : '') + '>' + esc(o.label) + '</option>';
        }).join('') + '</select>';
    }

    return '<div class="jt-row' + (it.optional ? ' jt-extra' : '') + (incl ? '' : ' off') + '">' +
      '<input type="checkbox" class="jt-check" data-jt-action="item-include" data-tid="' + esc(tid) + '" data-idx="' + idx + '"' + (incl ? ' checked' : '') + ' aria-label="Include ' + esc(name) + '">' +
      '<div class="jt-row-main">' +
        '<div class="jt-row-name">' + esc(name) +
          (it.optional ? '<span class="jt-opt">Optional</span>' : '') +
        '</div>' +
        (desc ? '<div class="jt-row-desc">' + esc(desc) + '</div>' : '') +
        (note ? '<div class="jt-row-desc" data-jt-follow="' + esc(tid) + '|' + idx + '">📐 ' + esc(note) + '</div>' : '') +
        (ventNote ? '<div class="jt-row-desc">' + esc(ventNote) + '</div>' : '') +
        (brandSel ? '<div class="jtx-mt6px">' + brandSel + '</div>' : '') +
      '</div>' +
      '<div class="jt-row-ctrls">' +
        '<div><span class="jt-mini-lbl">Qty</span>' +
          '<input type="number" step="any" min="0" class="jt-in jt-in-qty" placeholder="auto" data-jt-action="item-qty" data-tid="' + esc(tid) + '" data-idx="' + idx + '" value="' + esc(qtyVal) + '">' +
        '</div>' +
        '<span class="jt-unit">' + esc(unit) + '</span>' +
        '<div><span class="jt-mini-lbl">$ / unit</span>' +
          '<input type="number" step="any" min="0" class="jt-in jt-in-price" placeholder="auto" data-jt-action="item-price" data-tid="' + esc(tid) + '" data-idx="' + idx + '" value="' + esc(priceVal) + '">' +
        '</div>' +
        '<span class="jt-lineretail" data-jt-lineref="' + esc(tid) + '|' + idx + '">…</span>' +
      '</div>' +
      '</div>';
  }

  function renderPreconfirmFoot() {
    var back = '<button type="button" class="jt-btn" data-jt-action="' +
      (state.host === 'modal' ? 'back-to-library' : 'close-modal') + '">← Back</button>';
    var primary = state.forScope
      ? '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="insert-into-v2">Insert into estimate →</button>'
      : '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="go-preview">Preview proposal →</button>';
    return back +
      '<span class="jt-run" id="jtRunTotal">…</span>' +
      primary;
  }

  // The foot's running total. With upgrades picked it is the total the saved
  // estimate will carry (the same applyUpgrades payload), to the cent — the
  // engine's own total is rounded to $25 and the upgrades add exactly on top.
  function runTotalHtml(res, model) {
    var t = readTotals(res);
    if (!t || t.total == null) return 'Total (retail): <b>—</b>';
    var up = model && model.pv && model.pv.applied ? model.pv.payload : null;
    var bits = 'Total (retail): <b>' + esc(up ? moneyCents(Math.round(Number(up.grandTotal) * 100)) : money0(t.total)) + '</b>';
    var extra = [];
    if (up) {
      extra.push('upgrades +' + moneyCents(up.upgradeCents));
      if (Number(up.tax) > 0) extra.push('tax ' + moneyCents(Math.round(Number(up.tax) * 100)));
      if (up.minJobApplied) extra.push('min charge applied');
    } else {
      if (t.subtotal != null) extra.push('subtotal ' + money0(t.subtotal));
      if (t.tax != null && t.tax > 0) extra.push('tax ' + money0(t.tax));
      if (t.minApplied) extra.push('min charge applied');
    }
    if (model && model.errors.length) extra.push('upgrades not added — see the Upgrades card');
    if (extra.length) bits += ' <span class="jtx-fs11px">(' + esc(extra.join(' · ')) + ')</span>';
    return bits;
  }

  // Debounced live re-resolve → running total + per-line retail chips only
  // (never a full repaint, so typing in qty/price inputs keeps focus).
  function scheduleResolve() {
    if (_resolveTimer) clearTimeout(_resolveTimer);
    _resolveTimer = setTimeout(refreshTotals, 250);
  }

  // What ticking one unticked extra would put on the quote, before overhead &
  // profit like every line price here: the same quote priced with it and
  // without it. null when it has no price, or adds nothing (a once-per-job line
  // another template already carries).
  function extraAdds(tid, idx, res) {
    var JT = engine();
    var sel = buildSelection();
    var entry = sel.filter(function (s) { return s.templateId === tid; })[0];
    if (!res || !entry || !entry.itemChoices[idx]) return null;
    entry.itemChoices[idx].include = true;
    var withIt;
    try { withIt = JT.resolveSelection(sel, resolveOpts()); } catch (e) { return null; }
    var sum = function (r) { return readLines(r).reduce(function (s, l) { return s + (lineRetailTotal(l) || 0); }, 0); };
    var add = sum(withIt) - sum(res);
    return add > 0.005 ? add : null;
  }

  function refreshTotals() {
    _resolveTimer = null;
    if (!modalOpen() || state.step !== 'preconfirm') return;
    var res = resolveCurrent();
    state.lastResolved = res;
    paintPermit(res);
    paintGarage(res);
    paintOwnPrice(res);
    // Offers and their footage follow the scope (a gutter-run qty edit moves
    // the guard's feet), so the card re-reads the same resolve as the total.
    var model = upgModel(res);
    paintUpgCard(model);
    if (state.upg.homeowner) paintHomeowner(model);
    var footTotal = document.getElementById('jtRunTotal');
    if (footTotal) footTotal.innerHTML = runTotalHtml(res, model);
    var map = lineMapFrom(res), two = houseAndGarage();
    var spans = document.querySelectorAll('[data-jt-lineref]');
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      var parts = String(sp.getAttribute('data-jt-lineref') || '').split('|');
      var tid = parts[0], idx = Number(parts[1]);
      var t = getTpl(tid);
      var it = t && t.items && t.items[idx];
      var ch = (state.choices[tid] || [])[idx] || {};
      if (it && it.optional && ch.included === false) {
        var adds = extraAdds(tid, idx, res);
        sp.textContent = adds == null ? '—' : 'adds ' + money0(adds);
        continue;
      }
      if (!it || ch.included === false) { sp.textContent = '—'; continue; }
      var line = findLineForItem(it, ch, map, two && engine().isGarage(t));
      if (!line) { sp.textContent = res ? '—' : '…'; continue; }
      var q = lineQty(line);
      var unit = line.unit || itemUnit(it, ch);
      var rt = lineRetailTotal(line);
      sp.textContent = (q ? (q % 1 ? q.toFixed(1) : q) + (unit ? ' ' + unit : '') + ' · ' : '') +
        (rt != null ? money0(rt) : '—');
    }
    refreshFollowed();
  }

  // Not every town needs a permit, so the quote asks (Joe, 2026-12-26). Shown
  // when a picked template carries one; charged only on Yes.
  var PERMIT_ASK = 'Does this job\'s town need a permit?';
  function paintPermit(res) {
    var host = document.getElementById('jtPermit');
    if (!host) return;
    var html = !(res && res.permitAsk) ? '' : '<div role="group" aria-label="' + esc(PERMIT_ASK) + '"><span class="jt-ctl-lbl">' + esc(PERMIT_ASK) + '</span><div class="jt-seg">' +
      [['yes', 'Yes, charge it', true], ['no', 'No permit', false]].map(function (o) {
        var on = state.permit === o[2];
        return '<button type="button" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '" data-jt-action="set-permit" data-id="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div>' +
      (state.permit === null ? '<div class="jt-unpriced-note">Pick one before you go on. The total below has no permit in it yet.</div>' : '') + '</div>';
    if (host.innerHTML !== html) host.innerHTML = html;
  }
  // The garage's size is missing: its roof is in no price until it is typed (Joe, 2026-12-27).
  var GARAGE_ASK = 'Type the garage roof area in Measurements, or take the garage off this job.';
  function paintGarage(res) {
    var host = document.getElementById('jtGarage');
    if (!host) return;
    var low = res && res.garageWasteLow;
    var html = low ? '<div class="jt-unpriced-note">This garage’s pitch takes at least ' + esc(low.priced) + '% waste, so ' + esc(low.priced) + '% is priced, not ' + esc(low.typed) + '%.</div>' : res && res.garageOpen ? '<div class="jt-unpriced-note">⚠ The garage roof is not in this price yet. ' + esc(GARAGE_ASK) + '</div>' : '';
    if (host.innerHTML !== html) host.innerHTML = html;
  }
  // A roof Joe prices himself (Joe, 2026-12-31): why it stopped, and the box for his price.
  // Drawn again only when the roof or its size changes, so the box keeps what is being typed.
  function paintOwnPrice(res) {
    var host = document.getElementById('jtOwnPrice'), own = res && res.ownPrice, key = own ? own.key : '';
    if (!host || host.dataset.key === key) return;
    var F = window.NBDMarginFloor, may = !!F && F.canFinalizeUnder(F.callerRole()), words = own && own.kind === 'low' ? 'the low-slope roof' : 'the main roof';
    host.dataset.key = key;
    host.innerHTML = !own ? '' : '<div class="jt-unpriced-note">⚠ ' + (own.kind === 'low'
      ? 'This low-slope roof is on its own and under your small-roof minimum.' : 'This roof is under your small-roof minimum, on a job over 25 squares.') + ' '
      + (may ? 'Type your own price for ' + words + ', before tax. Until then the quote cannot be saved or sent.' : 'An owner or admin has to price it before the quote can be saved or sent.') + '</div>'
      + (may ? '<label class="jt-mini-lbl" for="jtOwnPriceBox">Your price for ' + words + ' ($)</label><input type="number" id="jtOwnPriceBox" class="jt-in" min="0" step="any" inputmode="decimal" data-jt-action="own-price" data-id="' + esc(key) + '" value="' + esc(own.amount == null ? '' : own.amount) + '">' : '');
  }
  function garageOpen() {
    var res = houseAndGarage() ? resolveCurrent() : null;
    if (!res || !res.garageOpen) return false;
    state.measOpen = true;
    state.step = 'preconfirm';
    paintModal();
    toast(GARAGE_ASK, 'error');
    var box = document.querySelector('[data-jt-meas="garageSqft"]');
    if (box) { if (box.scrollIntoView) box.scrollIntoView({ block: 'center' }); box.focus(); }
    return true;
  }
  // The question is open: say so and go back to it. true = stop here.
  function permitOpen() {
    if (garageOpen()) return true;
    var res = state.permit === null ? resolveCurrent() : null;
    if (!res || !res.permitAsk) return false;
    if (state.step !== 'preconfirm') { state.step = 'preconfirm'; paintModal(); }
    toast(PERMIT_ASK + ' Pick Yes or No first.', 'error');
    var host = document.getElementById('jtPermit');
    if (host && host.scrollIntoView) host.scrollIntoView({ block: 'center' });
    return true;
  }

  // A measurement or a line quantity changed: bring the quantity boxes and the
  // notes of the lines that follow one up to date (never the box being typed in).
  function refreshFollowed() {
    var notes = document.querySelectorAll('[data-jt-follow]');
    for (var i = 0; i < notes.length; i++) {
      var parts = String(notes[i].getAttribute('data-jt-follow') || '').split('|');
      var idx = Number(parts[1]);
      notes[i].textContent = '📐 ' + followNote(parts[0], idx);
      var row = notes[i].closest('.jt-row');
      var box = row && row.querySelector('.jt-in-qty');
      if (box && box !== document.activeElement) box.value = shownQty(parts[0], idx);
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  // UPGRADES & ADD-ONS — the Upgrades card and the Show homeowner page
  // ══════════════════════════════════════════════════════════════════════
  //
  // WHY (stage 2, 2026-09-25 — documentation/projects/
  // UPGRADES-ADDONS-DESIGN-2026-09-25.md). Tiers priced nothing on any Job
  // Template, and the real extras a homeowner can choose (leaf protection
  // first) had no priced home at all. Upgrades are their OWN feature, never
  // the Good/Better/Best buttons. The rules this UI keeps:
  //  - Nothing is pre-ticked. Leaf protection is one pick-one block that
  //    starts on "None".
  //  - At most two "Recommended" stars, and a star shows only with a reason
  //    typed for THIS house.
  //  - A row with no saved price says "Needs a price in Settings", can't be
  //    picked, and never reaches the homeowner page — no research-guess
  //    price ever reaches a homeowner. Neither does a row with no measured
  //    quantity (a template default is not this house's footage).
  //  - Every price shown is the one NBDUpgrades.price() will save, and every
  //    total comes from the SAME JobTemplates.applyUpgrades() payload
  //    createEstimate saves: card price = printed line = change in total.
  //  - No "free", "today only" or "limited time" copy, and the installer is
  //    named from tenant data or not at all.
  // Offers come from the resolved selection (upgModel), so they follow the
  // scope: edit the gutter run and the guard's footage follows unless the
  // rep typed one.

  var UPG_VISIBLE_SLOTS = 3;
  var UPG_MAX_STARS = 2;

  function upgLib() {
    var L = window.NBD_UPGRADE_LIBRARY;
    return (L && Array.isArray(L.items)) ? L : null;
  }

  // "$2,700" for whole dollars, "$407.22" otherwise — always exact cents.
  function moneyCents(c) {
    var n = Math.round(Number(c) || 0);
    return '$' + (n / 100).toLocaleString('en-US', { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
  }
  function unitWord(unit) { return unit === 'LF' ? 'ft' : (unit === 'EA' ? 'ea' : String(unit || '').toLowerCase()); }
  function hasOwn(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }

  // Rep-typed quantities keyed by upgrade id, the shape NBDUpgrades reads.
  // One typed footage covers every option of a pick-one group.
  function upgQuantities() {
    var L = upgLib();
    var out = {};
    if (!L) return out;
    L.items.forEach(function (it) {
      var v = state.upg.qty[it.group ? 'group:' + it.group : it.id];
      if (v !== undefined && v !== null && String(v).trim() !== '') out[it.id] = String(v).trim();
    });
    return out;
  }

  function upgStarCount() { return Object.keys(state.upg.stars).length; }

  // The selection JobTemplates.applyUpgrades() takes. Only live offers can be
  // picked: a pick left over from another template set, or from before the
  // job went to insurance, is not sent (and not shown).
  function upgSelection(offers) {
    var u = state.upg;
    var avail = {};
    (offers || []).forEach(function (o) { if (o.state === 'available') avail[o.id] = true; });
    var picks = Object.keys(u.picks).filter(function (id) { return u.picks[id] && avail[id]; });
    var required = {};
    picks.forEach(function (id) { if (u.required[id]) required[id] = true; });
    var recommended = {};
    Object.keys(u.stars).forEach(function (id) {
      var why = String(u.stars[id] || '').trim();
      if (why && avail[id]) recommended[id] = why;
    });
    var declined = {};
    Object.keys(u.declined).forEach(function (id) { if (u.declined[id] && avail[id]) declined[id] = true; });
    return { picks: picks, quantities: upgQuantities(), required: required, recommended: recommended,
      declined: declined, shownToHomeowner: !!u.shown };
  }

  // Offers → card slots. A pick-one group is ONE slot. Slots the rep can
  // act on come first; "Needs a price" next; ineligible last. Offers hidden
  // by the scope (a guard already in the base, an item already in scope) are
  // not slots at all.
  function upgSlots(offers) {
    var slots = [];
    var groups = {};
    offers.forEach(function (o) {
      if (o.state === 'hidden') return;
      if (o.group) {
        var g = groups[o.group];
        if (!g) {
          g = groups[o.group] = { key: 'group:' + o.group, group: o.group, label: o.groupLabel || o.group, items: [] };
          slots.push(g);
        }
        g.items.push(o);
      } else {
        slots.push({ key: o.id, group: null, label: o.name, items: [o] });
      }
    });
    function rank(list) {
      if (list.some(function (o) { return o.state === 'available'; })) return 0;
      if (list.some(function (o) { return o.state === 'needs_price'; })) return 1;
      return 2;
    }
    function byRank(arr, rk) {
      return arr.map(function (x, i) { return { x: x, i: i }; })
        .sort(function (a, b) { return (rk(a.x) - rk(b.x)) || (a.i - b.i); })
        .map(function (y) { return y.x; });
    }
    slots.forEach(function (s) { s.items = byRank(s.items, function (o) { return rank([o]); }); });
    return byRank(slots, function (s) { return rank(s.items); });
  }

  /**
   * Everything the card, the homeowner page, the foot total and the preview
   * read, from ONE resolve: offers, slots, the selection, and the payload
   * createEstimate would save right now (pv). null when nothing is offered.
   */
  function upgModel(res) {
    var JT = engine();
    if (!JT || typeof JT.upgradeOffers !== 'function' || typeof JT.applyUpgrades !== 'function' || !res || !res.totals) return null;
    // "Insert into estimate" (scope mode) hands V2 catalog codes only —
    // insertIntoV2 has no upgrade path yet, so a card there would take
    // picks that silently never reach the estimate. No card, no picks.
    if (state.forScope) return null;
    var offers;
    try { offers = JT.upgradeOffers(res, { quantities: upgQuantities() }) || []; }
    catch (e) { console.error('[job-templates-ui] upgrade offers failed:', e); return null; }
    if (!offers.length) return null;
    var byId = {};
    offers.forEach(function (o) { byId[o.id] = o; });
    // Upgrades stay out of insurance claims entirely: every offer comes back
    // hidden with that one reason, and the card says so instead of vanishing.
    var blocked = (state.jobMode === 'insurance' && offers.every(function (o) { return o.state === 'hidden'; }))
      ? offers[0].reason : null;
    var sel = upgSelection(offers);
    var pv = null;
    var errors = [];
    try {
      var base = JT.buildEstimatePayload(res, warrantyOpts());
      if (base) {
        var r = JT.applyUpgrades(base, res, sel);
        errors = r.errors || [];
        pv = { base: base, payload: errors.length ? base : r.payload, priced: r.priced,
          applied: !errors.length && !!(r.priced && r.priced.rows && r.priced.rows.length) };
      }
    } catch (e) {
      errors = [{ id: null, code: 'apply', message: String((e && e.message) || e) }];
    }
    var errById = {};
    var general = [];
    errors.forEach(function (e) {
      if (e && e.id && byId[e.id]) errById[e.id] = (errById[e.id] ? errById[e.id] + ' ' : '') + e.message;
      else if (e) general.push(e.message);
    });
    return { offers: offers, byId: byId, slots: upgSlots(offers), blocked: blocked, sel: sel, pv: pv,
      errors: errors, errById: errById, general: general,
      minJobCharge: res.minJobCharge != null ? res.minJobCharge : null };
  }

  // The pick-one group's "Make required" pick, or null.
  //
  // Review of #1763 (2026-09-25): a group holding a required pick IS base
  // scope — the job gets that guard — so none of the group's options is a
  // homeowner choice any more. That is the rule NBDUpgrades.offeredFor
  // already applies when a template's own scope carries a guard
  // (groupInScope). The homeowner page used to hide only the required item
  // and still offer its siblings; "Add" on one ran upgPickOn, which swapped
  // the rep's required guard OUT of the base scope, so the total moved by the
  // price DIFFERENCE, not by the price on the card, and the log lost the
  // rep's "required".
  function upgGroupRequiredId(group) {
    if (!group) return null;
    var L = upgLib();
    var u = state.upg;
    var items = L ? L.items : [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].group === group && u.required[items[i].id] && u.picks[items[i].id]) return items[i].id;
    }
    return null;
  }

  // The required pick that holds an option in place, or null: the option
  // itself when it is required, else its group's required pick.
  function upgRequiredHolding(o) {
    if (!o) return null;
    if (state.upg.required[o.id] && state.upg.picks[o.id]) return o.id;
    return upgGroupRequiredId(o.group);
  }

  // What the homeowner page may show: a saved price, eligible, a measured
  // quantity, and not already in the base scope — neither moved there by
  // "Make required" itself nor in a pick-one group whose guard was.
  function upgShowable(o) {
    return !!o && o.state === 'available' && o.unitCents != null && o.qty != null && !upgRequiredHolding(o);
  }

  // Why "Show homeowner" has nothing to show.
  function upgNothingToShowText(m) {
    var heldOnly = m && m.offers.some(function (o) {
      return o.state === 'available' && o.unitCents != null && o.qty != null && !!upgRequiredHolding(o);
    });
    return heldOnly
      ? 'Nothing left to offer: the priced options are already in the price as required.'
      : 'Nothing priced and measured to show yet.';
  }

  // The rep's inline refusal for a row ('*' = the card's top line).
  function upgNoticeFor(id) {
    var n = state.upg.notice;
    return (n && n.id === id) ? n.msg : '';
  }

  // A job minimum absorbs part of an option's price (review of #1763,
  // 2026-09-25): the pricing core re-applies the floor to the WHOLE job
  // (NBDUpgrades.totalsWithUpgrades), so on a floored job an option first
  // fills the gap up to the minimum and the total rises by less than its
  // price. The card and the homeowner page say so instead of letting the
  // quoted price and the total silently disagree. '' when no floor applies.
  function upgMinJobText(m) {
    var base = m && m.pv && m.pv.base;
    if (!base || !base.minJobApplied) return '';
    var floor = Number(m.minJobCharge) > 0 ? Math.round(Number(m.minJobCharge) * 100) : null;
    var at = floor != null ? moneyCents(floor) : moneyCents(Math.round(Number(base.grandTotal) * 100));
    return 'This job is priced at its ' + at + ' minimum charge. An option counts toward that minimum first, ' +
      'so the total goes up by less than the option’s price until the job passes ' + at + '.';
  }

  function upgLineCents(o) {
    return (o && o.qty != null && o.unitCents != null) ? o.qty * o.unitCents : null;
  }

  // "150 ft × $18 = $2,700" — the same integers NBDUpgrades.price() saves.
  function upgPriceText(o) {
    if (!o) return '';
    if (o.state === 'needs_price') return 'Needs a price in Settings';
    if (o.state === 'ineligible') return o.reason || 'Not available on this job';
    if (o.unitCents == null) return '';
    var per = moneyCents(o.unitCents);
    var u = unitWord(o.unit);
    if (o.qty == null) return per + ' per ' + u + ' — type the ' + (o.unit === 'LF' ? 'footage' : 'quantity') + ' to price it';
    return o.qty + ' ' + u + ' × ' + per + ' = ' + moneyCents(upgLineCents(o));
  }

  function upgSummary(m) {
    var n = m.sel.picks.length;
    if (m.errors.length) return '· ' + n + ' picked · fix ' + (m.errors.length === 1 ? 'the upgrade' : m.errors.length + ' upgrades') + ' below';
    if (!n) return '· none picked';
    var cents = (m.pv && m.pv.applied) ? m.pv.payload.upgradeCents : 0;
    return '· ' + n + ' picked · +' + moneyCents(cents);
  }

  function upgQtyHint(o) {
    if (!o) return '';
    if (o.qtySource === 'rep') return 'Your measurement.';
    if (o.qty != null) return 'From the gutter footage on this estimate — type to change.';
    if (o.suggestedQty != null) return 'Measure the gutters: the template assumes about ' + o.suggestedQty + ' ' + unitWord(o.unit) + ', which is not this house.';
    return 'Type the measured ' + (o.unit === 'LF' ? 'feet' : 'quantity') + '.';
  }

  function upgQtyField(key, o, label) {
    var typed = state.upg.qty[key];
    var val = (typed !== undefined && typed !== null) ? typed : (o && o.qty != null ? o.qty : '');
    return '<label class="jt-upg-qty">' + esc(label) +
      ' <input type="number" inputmode="decimal" min="0" step="any" class="jt-in" data-jt-action="upg-qty" data-id="' + esc(key) + '" value="' + esc(val) + '"> ' +
      esc(unitWord(o && o.unit)) + '</label>' +
      '<span class="jt-upg-hint" data-upg-hint="' + esc(key) + '">' + esc(upgQtyHint(o)) + '</span>';
  }

  function upgOptionHtml(o, m, inGroup) {
    var avail = o.state === 'available';
    var picked = avail && !!state.upg.picks[o.id];
    var req = picked && !!state.upg.required[o.id];
    var starred = hasOwn(state.upg.stars, o.id);
    var why = starred ? String(state.upg.stars[o.id] || '') : '';
    var declined = !picked && !!state.upg.declined[o.id];
    var badges = (req ? '<span class="jt-upg-badge req">Required</span>' : '') +
      (starred && why.trim() ? '<span class="jt-upg-badge star">★ Recommended</span>' : '') +
      (declined ? '<span class="jt-upg-badge no">Homeowner: no thanks</span>' : '');
    var info =
      '<span class="jt-upg-nm">' + esc(o.name) + badges + '</span>' +
      (o.benefit ? '<span class="jt-upg-ben">' + esc(o.benefit) + '</span>' : '') +
      // A warranty line only where the manufacturer really warrants it (the
      // library carries null otherwise), and what it does NOT cover beside it.
      (avail && o.warrantyLine ? '<span class="jt-upg-war">' + esc(o.warrantyLine) + '</span>' : '') +
      (avail && o.notCovered ? '<span class="jt-upg-nc">' + esc(o.notCovered) + '</span>' : '') +
      (avail && o.installerLine ? '<span class="jt-upg-inst">' + esc(o.installerLine) + '</span>' : '') +
      (avail && o.check ? '<span class="jt-upg-nc">' + esc(o.check) + '</span>' : '') +
      '<span class="jt-upg-px" data-upg-px="' + esc(o.id) + '">' + esc(upgPriceText(o)) + '</span>';
    var pick = '<button type="button" class="jt-upg-pick" data-jt-action="upg-pick" data-id="' + esc(o.id) + '" aria-pressed="' + (picked ? 'true' : 'false') + '"' +
      (avail ? '' : ' disabled aria-disabled="true"') + '>' +
      '<span class="jt-upg-ind' + (inGroup ? ' r' : '') + '" aria-hidden="true">' + (picked ? '✓' : '') + '</span>' +
      '<span class="jt-upg-main">' + info + '</span></button>';
    if (!avail) return '<div class="jt-upg-opt jt-upg-np" data-upg-row="' + esc(o.id) + '">' + pick + '</div>';
    var tools =
      (inGroup ? '' : upgQtyField(o.id, o, 'Qty')) +
      '<button type="button" class="jt-btn jt-upg-tool" data-jt-action="upg-star" data-id="' + esc(o.id) + '" aria-pressed="' + (starred ? 'true' : 'false') + '">' +
        (starred ? '★ Recommended' : '☆ Recommend') + '</button>' +
      '<button type="button" class="jt-btn jt-upg-tool" data-jt-action="upg-require" data-id="' + esc(o.id) + '" aria-pressed="' + (req ? 'true' : 'false') + '">' +
        (req ? '✓ Required' : 'Make required') + '</button>';
    var whyField = starred
      ? '<label class="jt-upg-why">Why this house needs it — the star shows only with a reason' +
        '<input type="text" class="jt-in" maxlength="140" enterkeyhint="done" data-jt-action="upg-reason" data-id="' + esc(o.id) + '" value="' + esc(why) + '"></label>'
      : '';
    return '<div class="jt-upg-opt' + (picked ? ' on' : '') + '" data-upg-row="' + esc(o.id) + '">' + pick +
      '<div class="jt-upg-tools">' + tools + '</div>' + whyField +
      '<div class="jt-upg-err" data-upg-err="' + esc(o.id) + '" role="alert">' + esc(m.errById[o.id] || upgNoticeFor(o.id)) + '</div>' +
      '</div>';
  }

  // The ★ Recommended badge follows the reason as it is typed (review of
  // #1763, 2026-09-25: it appeared only on the next repaint, so the rep saw
  // a pressed "★ Recommended" tool and no badge). Patched in place — a
  // repaint would take the phone's keyboard away mid-word.
  function upgPatchStarBadge(id) {
    var host = document.getElementById('jtUpgCard');
    var nm = host && typeof host.querySelector === 'function' ? host.querySelector('[data-upg-row="' + id + '"] .jt-upg-nm') : null;
    if (!nm) return;
    var want = hasOwn(state.upg.stars, id) && !!String(state.upg.stars[id] || '').trim();
    var badge = nm.querySelector('.jt-upg-badge.star');
    if (want && !badge) {
      badge = document.createElement('span');
      badge.className = 'jt-upg-badge star';
      badge.textContent = '★ Recommended';
      var after = nm.querySelector('.jt-upg-badge.no');
      if (after) nm.insertBefore(badge, after); else nm.appendChild(badge);
    } else if (!want && badge && badge.parentNode) {
      badge.parentNode.removeChild(badge);
    }
  }

  function upgSlotHtml(s, m) {
    if (!s.group) return upgOptionHtml(s.items[0], m, false);
    var live = s.items.filter(function (o) { return o.state === 'available'; });
    var noneOn = !s.items.some(function (o) { return o.state === 'available' && state.upg.picks[o.id]; });
    var footage = live.length && live[0].unit ? upgQtyField(s.key, live[0], live[0].unit === 'LF' ? 'Footage' : 'Qty') : '';
    // A required pick makes the whole group base scope (upgGroupRequiredId):
    // say so here, since the homeowner page will not show this group at all.
    var reqId = upgGroupRequiredId(s.group);
    var reqItem = reqId ? s.items.filter(function (o) { return o.id === reqId; })[0] : null;
    var reqNote = reqItem
      ? '<div class="jt-upg-note" data-upg-grp-req="' + esc(s.group) + '">' + esc(reqItem.name) +
        ' is required, so this job’s ' + esc(String(s.label).toLowerCase()) + ' is in the price and the homeowner is not offered another option. ' +
        'To change it, tap “✓ Required” to release it first.</div>'
      : '';
    return '<div class="jt-upg-grp" data-upg-slot="' + esc(s.key) + '">' +
      '<div class="jt-upg-grp-hd"><span class="jt-upg-grp-t">' + esc(s.label) + '<small>pick one</small></span>' + footage + '</div>' +
      reqNote +
      (live.length
        ? '<button type="button" class="jt-upg-none' + (noneOn ? ' on' : '') + '" data-jt-action="upg-pick-none" data-id="' + esc(s.group) + '" aria-pressed="' + (noneOn ? 'true' : 'false') + '">' +
          '<span class="jt-upg-ind r" aria-hidden="true">' + (noneOn ? '✓' : '') + '</span>None</button>'
        : '') +
      s.items.map(function (o) { return upgOptionHtml(o, m, true); }).join('') +
      '</div>';
  }

  function upgCardHtml(m) {
    if (!m || (!m.blocked && !m.slots.length)) return '';
    var canShow = !m.blocked && m.offers.some(upgShowable);
    var hdr = '<div class="jt-upg-hdr">' +
      '<span class="jt-upg-t">Upgrades</span>' +
      '<span class="jt-upg-sum" data-upg-sum>' + esc(m.blocked ? '· not on insurance jobs' : upgSummary(m)) + '</span>' +
      (m.blocked ? '' : '<button type="button" class="jt-btn jt-btn-primary jt-upg-show" data-jt-action="upg-show-homeowner"' +
        (canShow ? '' : ' disabled title="' + esc(upgNothingToShowText(m)) + '"') + '>Show homeowner</button>') +
      '</div>';
    if (m.blocked) {
      return '<div class="jt-upg" data-upg-card>' + hdr + '<div class="jt-upg-body"><div class="jt-upg-note">' + esc(m.blocked) + '</div></div></div>';
    }
    var vis = m.slots.slice(0, UPG_VISIBLE_SLOTS);
    var more = m.slots.slice(UPG_VISIBLE_SLOTS);
    var minTxt = upgMinJobText(m);
    var body = (m.general.length ? '<div class="jt-upg-gerr" role="alert">' + esc(m.general.join(' ')) + '</div>' : '') +
      '<div class="jt-upg-gerr" data-upg-err="*" role="alert">' + esc(upgNoticeFor('*')) + '</div>' +
      (minTxt ? '<div class="jt-upg-note" data-upg-min>' + esc(minTxt) + '</div>' : '') +
      vis.map(function (s) { return upgSlotHtml(s, m); }).join('');
    if (more.length) {
      body += state.upg.more
        ? more.map(function (s) { return upgSlotHtml(s, m); }).join('') +
          '<button type="button" class="jt-btn jt-upg-more" data-jt-action="upg-more">Show fewer</button>'
        : '<button type="button" class="jt-btn jt-upg-more" data-jt-action="upg-more">More (' + more.length + ')</button>';
    }
    return '<div class="jt-upg" data-upg-card>' + hdr + '<div class="jt-upg-body">' + body + '</div></div>';
  }

  // Full repaint, except while the rep is typing in one of the card's boxes:
  // then only the numbers change, so the box keeps focus (and the phone
  // keeps its keyboard up).
  function paintUpgCard(m) {
    var host = document.getElementById('jtUpgCard');
    if (!host) return;
    var act = document.activeElement;
    var typing = !!(act && act.tagName === 'INPUT' && typeof host.contains === 'function' && host.contains(act));
    if (typing && m && !m.blocked && host.querySelector('[data-upg-card]')) { patchUpgCard(host, m); return; }
    host.innerHTML = upgCardHtml(m);
  }

  function patchUpgCard(host, m) {
    function setText(sel, txt) { var e = host.querySelector(sel); if (e) e.textContent = txt; }
    setText('[data-upg-sum]', upgSummary(m));
    m.offers.forEach(function (o) {
      setText('[data-upg-px="' + o.id + '"]', upgPriceText(o));
      setText('[data-upg-err="' + o.id + '"]', m.errById[o.id] || upgNoticeFor(o.id));
    });
    setText('[data-upg-err="*"]', upgNoticeFor('*'));
    m.slots.forEach(function (s) {
      var o = s.items.filter(function (x) { return x.state === 'available'; })[0];
      if (o) setText('[data-upg-hint="' + s.key + '"]', upgQtyHint(o));
    });
    var show = host.querySelector('[data-jt-action="upg-show-homeowner"]');
    if (show) show.disabled = !m.offers.some(upgShowable);
  }

  // ── Show homeowner ────────────────────────────────────────────────────

  // The base scope, by name — what the price already covers — plus anything
  // the rep moved into it with "Make required".
  function upgIncludedNames(m) {
    var seen = {};
    var out = [];
    var rows = (m.pv && m.pv.payload && m.pv.payload.rows) || [];
    rows.forEach(function (r) {
      if (!r) return;
      var base = r.upgrade !== true;
      if (!(base ? Number(r.retailTotal != null ? r.retailTotal : r.total) > 0 : r.upgradeRequired === true)) return;
      var nm = String(r.desc || '').trim();
      if (!nm || seen[nm]) return;
      seen[nm] = true;
      out.push(nm);
    });
    return out;
  }

  function homeownerHtml(m) {
    var groupsHtml = '';
    var singles = '';
    m.slots.forEach(function (s) {
      var show = s.items.filter(upgShowable);
      if (!show.length) return;
      var cards = show.map(function (o) {
        var added = !!state.upg.picks[o.id];
        var declined = !added && !!state.upg.declined[o.id];
        var why = m.sel.recommended[o.id];
        return '<article class="jt-ho-card' + (added ? ' added' : '') + '" data-ho-id="' + esc(o.id) + '">' +
          (why ? '<div class="jt-ho-rec">★ Recommended for your home: ' + esc(why) + '</div>' : '') +
          '<h4>' + esc(o.name) + '</h4>' +
          (o.benefit ? '<p>' + esc(o.benefit) + '</p>' : '') +
          (o.warrantyLine ? '<p class="war">' + esc(o.warrantyLine) + '</p>' : '') +
          (o.notCovered ? '<p>' + esc(o.notCovered) + '</p>' : '') +
          (o.installerLine ? '<p>' + esc(o.installerLine) + '</p>' : '') +
          '<div class="jt-ho-px" data-ho-px="' + esc(o.id) + '">' + esc(o.qty + ' ' + unitWord(o.unit) + ' × ' + moneyCents(o.unitCents) + ' = ') +
            '<b>' + esc(moneyCents(upgLineCents(o))) + '</b></div>' +
          '<div class="jt-ho-btns">' +
            '<button type="button" class="jt-ho-btn add" data-jt-action="upg-ho-add" data-id="' + esc(o.id) + '" aria-pressed="' + (added ? 'true' : 'false') + '">' + (added ? '✓ Added' : 'Add') + '</button>' +
            '<button type="button" class="jt-ho-btn no" data-jt-action="upg-ho-no" data-id="' + esc(o.id) + '" aria-pressed="' + (declined ? 'true' : 'false') + '">No thanks</button>' +
          '</div>' +
          '</article>';
      }).join('');
      if (s.group) {
        groupsHtml += '<section class="jt-ho-grp"><h3>' + esc(s.label) + '<small>choose one, or none</small></h3>' + cards + '</section>';
      } else {
        singles += cards;
      }
    });
    if (singles) groupsHtml += '<section class="jt-ho-grp"><h3>More options</h3>' + singles + '</section>';
    var incl = upgIncludedNames(m);
    var minTxt = upgMinJobText(m);
    var pay = m.pv && m.pv.payload;
    var totalC = pay ? Math.round(Number(pay.grandTotal) * 100) : null;
    var taxC = pay ? Math.round(Number(pay.tax) * 100) : 0;
    return '<div class="jt-ho-hdr">' +
        '<div class="jt-ho-co">' + esc(companyName()) + '</div>' +
        '<h2 tabindex="-1">Options for your home</h2>' +
        '<p>Your price already covers everything under “Already included”. Add an option only if you want it.</p>' +
      '</div>' +
      '<div class="jt-ho-body"><div class="jt-ho-col">' +
        (minTxt ? '<p class="jt-ho-min" data-ho-min>' + esc(minTxt) + '</p>' : '') +
        (incl.length ? '<details class="jt-ho-incl"><summary>Already included (' + incl.length + ')</summary><ul>' +
          incl.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></details>' : '') +
        groupsHtml +
      '</div></div>' +
      '<div class="jt-ho-foot">' +
        '<div class="jt-ho-tot" data-ho-total>Total with your choices<b>' + esc(totalC != null ? moneyCents(totalC) : '—') + '</b>' +
          (taxC > 0 ? 'includes ' + esc(moneyCents(taxC)) + ' sales tax' : '') + '</div>' +
        '<button type="button" class="jt-ho-done" data-jt-action="upg-ho-done">Done — hand back</button>' +
      '</div>';
  }

  // The Show homeowner page: its own full-screen layer above the build
  // screen, so handing the phone over hides every rep control. Created on
  // first use (not in ensureModal, which returns early once #jtModal exists).
  function homeownerEl(create) {
    var el = document.getElementById('jtHomeowner');
    if (el || !create) return el;
    ensureStyles();
    el = document.createElement('div');
    el.id = 'jtHomeowner';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Options for your home');
    document.body.appendChild(el);
    return el;
  }

  function paintHomeowner(m) {
    var want = !!(state.upg.homeowner && m && !m.blocked);
    var el = homeownerEl(want);
    if (!el) return;
    if (!want) {
      el.classList.remove('open');
      el.innerHTML = '';
      return;
    }
    // Keep the homeowner's place: Add / No thanks repaint the page.
    var oldBody = el.querySelector && el.querySelector('.jt-ho-body');
    var top = oldBody ? oldBody.scrollTop : 0;
    el.innerHTML = homeownerHtml(m);
    el.classList.add('open');
    var nb = el.querySelector && el.querySelector('.jt-ho-body');
    if (nb) nb.scrollTop = top;
  }

  // ── Actions ───────────────────────────────────────────────────────────

  function upgPickOn(o) {
    if (!o || o.state !== 'available') return;
    var u = state.upg;
    if (o.group) {
      // Pick one: choosing an option replaces the group's other pick.
      var L = upgLib();
      (L ? L.items : []).forEach(function (it) {
        if (it.group === o.group && it.id !== o.id) { delete u.picks[it.id]; delete u.required[it.id]; }
      });
    }
    u.picks[o.id] = true;
    delete u.declined[o.id];
  }
  function upgPickOff(id) {
    delete state.upg.picks[id];
    delete state.upg.required[id];
  }

  function upgRepaint() {
    var res = state.lastResolved || resolveCurrent();
    state.lastResolved = res;
    var m = upgModel(res);
    paintUpgCard(m);
    paintHomeowner(m);
    var footTotal = document.getElementById('jtRunTotal');
    if (footTotal && state.step === 'preconfirm') footTotal.innerHTML = runTotalHtml(res, m);
    return m;
  }

  // A fresh resolve, not lastResolved: a tap can land inside the 250ms
  // debounce of a line-qty edit, and the offer's footage must be today's.
  function upgCurrentModel() {
    if (_resolveTimer) { clearTimeout(_resolveTimer); _resolveTimer = null; }
    var res = resolveCurrent();
    state.lastResolved = res;
    return upgModel(res);
  }

  // The refusal when a tap would drop a required pick (review of #1763,
  // 2026-09-25). "Make required" is the rep's call that the job needs this
  // item; only its own "✓ Required" button releases it. A sibling tap or
  // None used to swap it out silently.
  function upgRequiredNotice(atId, reqId, m) {
    var req = m && m.byId[reqId];
    var name = req ? req.name : 'This item';
    return { id: atId, msg: (atId === reqId ? 'Required on this job.' : name + ' is required on this job.') +
      ' Tap its “✓ Required” to release it first.' };
  }

  function onUpgradeAction(action, id) {
    var m = upgCurrentModel();
    if (!m) return;
    var o = id ? m.byId[id] : null;
    var u = state.upg;
    // An inline refusal for this tap; the next upgrade tap clears it.
    var notice = null;
    var reqId;
    switch (action) {
      case 'upg-pick':
        if (!o || o.state !== 'available') return;
        reqId = upgRequiredHolding(o);
        if (reqId) { notice = upgRequiredNotice(id, reqId, m); break; }
        if (u.picks[id]) upgPickOff(id); else upgPickOn(o);
        break;
      case 'upg-pick-none':
        reqId = upgGroupRequiredId(id);
        if (reqId) { notice = upgRequiredNotice(reqId, reqId, m); break; }
        m.offers.forEach(function (x) { if (x.group === id) upgPickOff(x.id); });
        break;
      case 'upg-star':
        if (!o || o.state !== 'available') return;
        if (hasOwn(u.stars, id)) { delete u.stars[id]; break; }
        if (upgStarCount() >= UPG_MAX_STARS) {
          notice = { id: id, msg: 'Up to ' + UPG_MAX_STARS + ' recommendations. Unstar one first.' };
          break;
        }
        u.stars[id] = '';
        break;
      case 'upg-require':
        if (!o || o.state !== 'available') return;
        if (u.required[id]) { delete u.required[id]; break; }
        // "Make required" on a sibling of the group's required pick ran
        // upgPickOn, which clears the group's other picks AND their required
        // flags — the rep's guard was swapped out and the total moved with no
        // word (second review of #1763, 2026-09-25). Refused like a row tap.
        reqId = upgGroupRequiredId(o.group);
        if (reqId && reqId !== id) { notice = upgRequiredNotice(id, reqId, m); break; }
        upgPickOn(o);
        u.required[id] = true;
        break;
      case 'upg-more':
        u.more = !u.more;
        break;
      case 'upg-show-homeowner':
        if (m.errors.length) { notice = { id: '*', msg: 'Fix the upgrade first: ' + m.errors[0].message }; break; }
        if (!m.offers.some(upgShowable)) { notice = { id: '*', msg: upgNothingToShowText(m) }; break; }
        u.homeowner = true;
        u.shown = true;
        break;
      // The homeowner can only act on what the page offers (upgShowable):
      // a required item, or any option of a group holding one, is base
      // scope and never replaced or declined from here.
      case 'upg-ho-add':
        if (!upgShowable(o)) return;
        upgPickOn(o);
        break;
      case 'upg-ho-no':
        if (!upgShowable(o)) return;
        upgPickOff(id);
        u.declined[id] = true;
        break;
      case 'upg-ho-done':
        u.homeowner = false;
        break;
      default:
        return;
    }
    u.notice = notice;
    upgRepaint();
    // Focus follows the hand-over: into the homeowner page when it opens
    // (a screen reader or keyboard starts on its title, not on the rep
    // controls underneath), back to "Show homeowner" when it is handed back.
    try {
      var focusEl = null;
      if (action === 'upg-show-homeowner') {
        var ho = document.getElementById('jtHomeowner');
        focusEl = ho && ho.querySelector && ho.querySelector('.jt-ho-hdr h2');
      } else if (action === 'upg-ho-done') {
        var cardEl = document.getElementById('jtUpgCard');
        focusEl = cardEl && cardEl.querySelector && cardEl.querySelector('[data-jt-action="upg-show-homeowner"]');
      }
      if (focusEl && typeof focusEl.focus === 'function') focusEl.focus({ preventScroll: action === 'upg-ho-done' ? false : true });
    } catch (e) { /* focus is a courtesy, never a blocker */ }
  }

  // ══════════════════════════════════════════════════════════════════════
  // PREVIEW step (customer-facing — RETAIL ONLY)
  // ══════════════════════════════════════════════════════════════════════

  // Active-tenant brand — the same source every other brand-bearing surface
  // reads (company-profile.js window._brand(): NBD defaults deep-merged with
  // this tenant's companyProfile.brand). Never null once company-profile.js
  // is loaded; falls back to _companyProfile.brand, then null.
  function brandCtx() {
    try {
      if (typeof window._brand === 'function') {
        var b = window._brand();
        if (b && typeof b === 'object') return b;
      }
    } catch (e) { /* fall through */ }
    var cp = window._companyProfile;
    return (cp && cp.brand && typeof cp.brand === 'object') ? cp.brand : null;
  }

  // Company name on the paper — the tenant's legal entity (brand.entityName:
  // "No Big Deal Solutions LLC" for NBD, 2026-12-14 J-021), then its legal or
  // display name for a tenant that has not set one. Legacy
  // _companyProfile.companyName/name still win if a page set them.
  function companyName() {
    var b = brandCtx();
    if (b && (b.entityName || b.legalName || b.displayName)) return b.entityName || b.legalName || b.displayName;
    var cp = window._companyProfile;
    // Another company that has not named itself gets no name, never NBD's (Lincoln, 2026-12-26).
    return (cp && (cp.companyName || cp.name)) || ((b && b.notPlatform) ? '' : 'No Big Deal Solutions LLC');
  }

  // Logo src for the proposal letterhead (white paper). Same rule as
  // document-generator.js _logoSrc, and NBD is decided FIRST: company-profile.js
  // always hands NBD a default brand.logoUrl, and that file (nbd-logo.png, the
  // site lockup) has WHITE lettering for dark headers, so a "logoUrl first"
  // check printed only "DEAL" on paper (PR 3423 review, 2026-12-10).
  //   NBD (no legalName, or the canonical one): the navy print logo that
  //     nbd-logo-asset.js inlines (first in the estimates bundle), or the navy
  //     light-background file if that script did not load.
  //   Any other company: its own logo as supplied, or none. Never NBD's.
  function paperLogo() {
    var b = brandCtx();
    var isNbd = !b || (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions';
    if (!isNbd) return b.logoUrl ? String(b.logoUrl) : '';
    if (typeof window.NBD_LOGO_DATA_URI === 'string' && window.NBD_LOGO_DATA_URI) return window.NBD_LOGO_DATA_URI;
    return '/assets/images/nbd-logo-light-bg.png';
  }

  // The paper's faces: Montserrat headings over Lato body, as on a generated
  // customer document. dashboard.html and customer.html do not load either, so
  // the first proposal painted asks for the same Google Fonts sheet
  // document-generator.js links (one cached download for both). The /pro CSP
  // allows fonts.googleapis.com and fonts.gstatic.com; offline, the fallback
  // stack in the .jt-prop rules paints instead.
  function ensurePaperFonts() {
    if (document.getElementById('jtPaperFonts')) return;
    var link = document.createElement('link');
    link.id = 'jtPaperFonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap';
    document.head.appendChild(link);
  }

  // Brand colors for the customer-facing proposal — primary (navy) titles the
  // company, accent (orange) tags the proposal kind. Falls back to the
  // canonical NBD palette so the paper is never unstyled.
  function brandColors() {
    var b = brandCtx();
    var c = (b && b.colors && typeof b.colors === 'object') ? b.colors : {};
    return {
      primary: c.primary || '#1A3057',
      accent:  c.accent  || '#BD5728',
      ink:     c.ink     || '#14181F'
    };
  }

  function defaultEstimateName() {
    var first = printedTpl(state.selected[0], state.lastResolved);
    var base = first ? first.name : 'Job Template Estimate';
    var extra = state.selected.length > 1 ? ' + ' + (state.selected.length - 1) + ' more' : '';
    var d = new Date();
    return base + extra + ' — ' + (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
  }

  // Total = Subtotal + Tax rounded to the nearest $25 (either way), then
  // lifted to the shop minimum. Print the difference as its own row so the
  // proposal's rows foot to its Total.
  function totalsAdjustmentRow(totals) {
    if (!totals || totals.total == null || totals.subtotal == null) return '';
    // In cents from the printed (cent-rounded) figures, so the rows foot as shown.
    var adj = (Math.round((totals.total) * 100) - Math.round((totals.subtotal) * 100) - Math.round((totals.tax || 0) * 100)) / 100;
    if (!adj) return '';
    return '<div class="r"><span>' + ((totals.minApplied && adj > 0) ? 'Minimum job charge adjustment' : 'Rounding') +
      '</span><span>' + (adj < 0 ? '−' : '') + esc(money(Math.abs(adj))) + '</span></div>';
  }

  // The one-time "Now using your Settings rates" line (2026-11-17): for the
  // rep, above the proposal paper (never on it). Taken once per device by
  // JobTemplates.takeRatesNote, then kept for this modal so a repaint of the
  // same preview does not drop it.
  function ratesNoteHtml(res) {
    var JT = engine();
    if (!state.ratesNote && JT && typeof JT.takeRatesNote === 'function') state.ratesNote = JT.takeRatesNote(res);
    if (!state.ratesNote) return '';
    return '<div class="jt-ratesnote" role="note">' +
      esc(state.ratesNote) + '</div>';
  }

  // ── Customer paper rows (2026-12-14, J-021) ──
  // The paper is what the homeowner reads. An hourly line prints as one flat
  // line (qty 1, JOB, its total) with the hour wording taken out of its name,
  // and the O&P rides in the line prices instead of a row of its own: spread
  // by each priced line's share, the leftover cents on the biggest line, so
  // the lines still foot to the Subtotal. The build screen keeps its hours.
  var HOURLY_UNIT_RE = /^(hr|hrs|hour|hours)$/i;
  function isHourlyLine(l) { return HOURLY_UNIT_RE.test(String((l && l.unit) || '').trim()); }
  function customerLineName(nm) {
    return String(nm || '')
      .replace(/\s*\((?:per\s+)?(?:hr|hrs|hour|hours|hourly)\)/ig, ' ')
      .replace(/\s*[-–—,]?\s*\b(?:per\s+hour|hourly)\b/ig, ' ')
      .replace(/\s{2,}/g, ' ').trim();
  }
  function paperRows(lines, ohp) {
    var rows = lines.map(function (l) {
      var unset = isCostUnset(l);
      var rt = unset ? null : lineRetailTotal(l);
      var hourly = isHourlyLine(l);
      return {
        name: customerLineName(l.name || l.desc || l.description || l.code || 'Item') || 'Item',
        qty: hourly ? 1 : lineQty(l),
        unit: hourly ? 'JOB' : (l.unit || ''),
        per: unset ? null : (hourly ? rt : lineRetailPerUnit(l)),
        total: rt,
        unset: unset,
        category: l.category,
        // The roof package tags (2026-12-19): the paper prints an included
        // scope line as "Included" and the package price in Total only.
        tags: Array.isArray(l.tags) ? l.tags : undefined,
        base: !unset && !l.upgrade && !l.memberDiscount && rt != null && rt > 0
      };
    });
    var ohpC = Math.round((Number(ohp) || 0) * 100);
    var base = rows.filter(function (r) { return r.base; });
    var sumC = base.reduce(function (s, r) { return s + Math.round(r.total * 100); }, 0);
    if (ohpC <= 0 || sumC <= 0) return { rows: rows, ohpSpread: false };
    var given = 0, big = base[0];
    base.forEach(function (r) {
      var c = Math.round(r.total * 100);
      var share = Math.floor(ohpC * c / sumC);
      r._c = c + share; given += share;
      if (c > Math.round(big.total * 100)) big = r;
    });
    big._c += ohpC - given;
    base.forEach(function (r) {
      r.total = r._c / 100;
      r.per = r.qty ? Math.round(r._c / r.qty) / 100 : r.total;
      delete r._c;
    });
    return { rows: rows, ohpSpread: true };
  }

  // The lead this quote is for: the one the picker was opened with
  // (openPicker / openPreconfirm {leadId} — the customer page's Job Templates
  // hand-off lands here) or the one picked on this screen.
  function tiedLead() {
    if (!state.leadId) return null;
    var leads = Array.isArray(window._leads) ? window._leads : [];
    for (var i = 0; i < leads.length; i++) {
      if (leads[i] && String(leads[i].id) === String(state.leadId)) return leads[i];
    }
    return null;
  }
  function leadAddress(lead) { return lead ? String(lead.address || lead.addr || '') : ''; }
  function leadDisplayName(lead) {
    if (!lead) return '';
    return String(lead.name || lead.customerName ||
      ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || '');
  }

  // The eave overhang reminder (estimate-logic-engine.js eaveIceNote), beside
  // the Create button: for the rep, never on the paper.
  function eaveIceHtml(lines, address) {
    var EL = window.EstimateLogic, J = window.NBDJurisdiction;
    var t = EL && EL.eaveIceNote && EL.eaveIceNote(lines, state.measurements, {
      insurance: state.jobMode === 'insurance', kentucky: !!(J && J.stateFromAddress && J.stateFromAddress(address) === 'KY')
    });
    return t ? '<div class="jt-unpriced-note" role="status">⚠ ' + esc(t) + '</div>' : '';
  }

  function renderPreview(res, model) {
    var totals = readTotals(res);
    var lines = readLines(res).filter(function (l) {
      // Customer preview: only lines that actually bill. Hides zero-qty
      // formula lines (incl. the self-selecting dumpster trio). A scope line
      // included in a roof package price (2026-12-19) stays, as "Included".
      // A line with no price stays too: the chip, the note under the total and
      // Send's check all count it here (2026-12-27).
      return lineQty(l) > 0 && ((lineRetailTotal(l) || 0) > 0 || inRoofPackage(l) || isCostUnset(l));
    });

    // Upgrades (stage 2, 2026-09-25): the rows and totals of the payload
    // Create estimate will save (upgModel → JobTemplates.applyUpgrades), so
    // this paper shows exactly the saved line and total. Face value: the
    // O&P row above them is untouched.
    var upPay = model && model.pv && model.pv.applied ? model.pv.payload : null;
    if (upPay) {
      upPay.rows.forEach(function (r) {
        if (!r || r.upgrade !== true) return;
        lines.push({ name: r.desc, quantity: r.quantity, unit: r.unit, category: r.category || 'Upgrades',
          retailPerUnit: r.unitPrice, retailTotal: r.retailTotal, upgrade: true });
      });
      totals = Object.assign({}, totals || {}, {
        subtotal: Number(upPay.subtotal), tax: Number(upPay.tax), total: Number(upPay.grandTotal),
        minApplied: !!upPay.minJobApplied
      });
    }

    // Roof Care Plan member — 10% off repairs (2026-10-05): the SAME
    // applyMemberDiscount Create estimate runs, on the same payload (upgrades
    // included), so this paper shows the saved line and total.
    var mdPay = memberDiscountPreview(res, upPay);
    if (mdPay && mdPay.memberDiscount) {
      var mdc = mdPay.memberDiscount;
      lines.push({ name: mdc.label, quantity: 1, unit: 'ea', category: 'Discounts',
        retailPerUnit: -mdc.preTaxCents / 100, retailTotal: -mdc.preTaxCents / 100, memberDiscount: true });
      totals = Object.assign({}, totals || {}, {
        subtotal: Number(mdPay.subtotal), tax: Number(mdPay.tax), total: Number(mdPay.grandTotal)
      });
    }

    // Scope descriptions — template.description is the customer-facing text
    // (scopeNotes is rep-internal and deliberately NOT shown here).
    var scopes = state.selected.map(function (tid) {
      var t = printedTpl(tid, res);
      if (!t) return '';
      return '<div class="jt-prop-scope"><h3>' + esc(t.name) + '</h3>' +
        (t.description ? '<p>' + esc(t.description) + '</p>' : '') + '</div>';
    }).join('');

    var paper = paperRows(lines, totals ? totals.ohp : 0);
    // Group lines by resolved category when present, else one section.
    var groups = {};
    var order = [];
    paper.rows.forEach(function (l) {
      var g = String(l.category || 'Scope of Work');
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(l);
    });

    var rowsHtml = '';
    order.forEach(function (g) {
      if (order.length > 1) {
        rowsHtml += '<tr class="jt-prop-grp"><td colspan="5">' + esc(g.replace(/_/g, ' ')) + '</td></tr>';
      }
      groups[g].forEach(function (l) {
        var q = l.qty;
        // An unpriced line resolves at 0, and money(0) is "$0.00" — a number
        // the rep would read as "this is free". Render '—' regardless of the
        // numeric, exactly as a missing value is rendered (paperRows).
        var unset = l.unset;
        var per = l.per;
        var rt = l.total;
        var nm = l.name;
        rowsHtml += '<tr>' +
          '<td>' + esc(nm) + (unset ? ' <span class="jt-chip jt-chip-warn">Cost not set</span>' : '') + '</td>' +
          '<td class="num">' + esc(q % 1 ? q.toFixed(1) : q) + '</td>' +
          '<td>' + esc(l.unit || '') + '</td>' +
          // The roof package is one job at one price: its Total carries it, so the
          // Unit Price column stays narrow and the Item words keep their room on a phone.
          '<td class="num">' + (inRoofPackage(l) || isRoofPackage(l) ? '—' : per != null ? esc(signedMoney(per)) : '—') + '</td>' +
          '<td class="num">' + (inRoofPackage(l) ? 'Included' : rt != null ? esc(signedMoney(rt)) : '—') + '</td>' +
          '</tr>';
      });
    });

    var totsHtml = '';
    if (totals) {
      // O&P never prints on customer paper (Joe 2026-12-14). paperRows
      // carries it in the line prices; when it can't (no priced base line)
      // it sits inside the Subtotal, which already includes it.
      if (totals.subtotal != null) totsHtml += '<div class="r"><span>Subtotal</span><span>' + esc(money(totals.subtotal)) + '</span></div>';
      if (totals.tax != null && totals.tax > 0) totsHtml += '<div class="r"><span>Tax</span><span>' + esc(money(totals.tax)) + '</span></div>';
      totsHtml += totalsAdjustmentRow(totals);
      totsHtml += '<div class="r g"><span>Total</span><span>' + esc(totals.total != null ? money(totals.total) : '—') + '</span></div>';
    } else {
      totsHtml = '<div class="r g"><span>Total</span><span>—</span></div>';
    }

    // The total above EXCLUDES every unpriced line (they resolve at 0). Say so
    // where the number is, not somewhere else on the page — a rep who reads
    // this total as complete will quote low. Cost data is tenant-owned
    // (2026-08-18); until this company's book is filled in, the per-line
    // $/unit field is how these get priced.
    var nUnset = lines.filter(isCostUnset).length;
    if (nUnset > 0) {
      totsHtml += '<div class="jt-unpriced-note">⚠ ' + nUnset + ' of ' + lines.length +
        ' item' + (nUnset === 1 ? '' : 's') + ' ha' + (nUnset === 1 ? 's' : 've') +
        ' no cost set and ' + (nUnset === 1 ? 'is' : 'are') +
        ' excluded from this total — type a $ / unit on each, or fill in your company\'s cost book.</div>';
    }

    // Internal only (the owner and company admins): this job is under the
    // company's margin floor against its own crew day rates. Never shown to a
    // rep, never on customer paper.
    var MFv = window.NBDMarginFloor, JTv = engine();
    if (MFv && typeof MFv.canSeeCosts === 'function' && MFv.canSeeCosts() && JTv && typeof JTv.dayRateFloor === 'function') {
      var fl = null;
      try { fl = JTv.dayRateFloor(res); } catch (_) { fl = null; }
      if (fl && fl.on && fl.below) totsHtml += '<div class="jt-unpriced-note" data-jt-crew-floor="1">⚠ Internal: ' + esc(belowFloorFacts(fl)) + '</div>';
    }

    var d = new Date();
    var dateStr = d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    // '' for an unticked repair or an inspection — then no warranty line.
    var warranty = warrantyNoYears(warrantySentence(res));
    // CRM-046 follow-up (2026-12-14): the note states the valid-through date
    // from the V2 builder's one rule (30 days from today, the date printed
    // above); without that helper it keeps the old "for 30 days" wording.
    var V2 = window.EstimateV2UI;
    var vt = (V2 && typeof V2.validThrough === 'function') ? V2.validThrough('', '') : null;
    var validity = (vt && vt.label) ? 'valid through ' + vt.label : 'valid for 30 days';

    // Lead-context flow: openPicker/openPreconfirm({leadId}) staged the
    // lead — _jtWireLeadPicker() (called from paintModal right after this
    // HTML is inserted) preselects it. #jtLeadSel is the load-bearing
    // contract: doCreateEstimate() reads its .value unchanged regardless
    // of whether the lead came from search, quick-create, or pre-staging.
    var leadField =
      '<div class="fld"><span class="jt-mini-lbl">Apply to customer / lead (optional)</span>' +
      '<input type="hidden" id="jtLeadSel" value="' + (state.leadId ? esc(state.leadId) : '') + '">' +
      '<div id="jtLeadPickerRoot"></div>' +
      '</div>';

    // Kept for Send (sendViaQuickQuote): the rows and totals this paper shows.
    state.lastPaper = { rows: paper.rows, totals: totals };
    var lead = tiedLead();
    var leadName = leadDisplayName(lead);
    var leadAddr = leadAddress(lead);
    var forBlock = (leadName || leadAddr)
      ? '<div class="jt-prop-for"><span class="jt-prop-for-k">Prepared for</span> ' + esc(leadName) +
        (leadAddr ? '<br>' + esc(leadAddr) : '') + '</div>'
      : '';
    var saveLabel = state.leadId ? 'Save to customer' : 'Create estimate';

    var colors = brandColors();
    var logo = paperLogo();
    var coName = companyName();
    // One title for every job mode: customer paper carries no insurance wording.
    var kind = 'Project Proposal';
    // Letterhead. When a logo is present it is the hero brand mark and the
    // legal name renders as a COMPACT line beneath it (a proposal becomes a
    // contract — the legal entity name must still appear, but not as a second
    // giant wordmark competing with the logo). With no logo (e.g. a white-label
    // tenant that hasn't uploaded one) the legal name IS the masthead.
    // No inline onerror — CSP sets script-src-attr 'none'; the NBD logo src is
    // a data: URI or same-origin (see paperLogo), both allowed by img-src.
    var brandBlock = logo
      ? '<img src="' + esc(logo) + '" alt="' + esc(coName) + '" ' +
          'class="jt-prop-logo">' +
        '<div class="jt-prop-co-sm" style="color:' + esc(colors.primary) + ';">' + esc(coName) + '</div>'
      : '<div class="jt-prop-co" style="color:' + esc(colors.primary) + ';">' + esc(coName) + '</div>';

    return '<div class="jt-prop">' +
      '<div class="jt-prop-head">' +
        brandBlock +
        '<div class="jt-prop-kind" style="color:' + esc(colors.accent) + ';">' + kind + '</div>' +
        '<div class="jt-prop-meta jtx-taright">' +
          esc(dateStr) +
          (tiersApplyNow() ? '<br>' + esc(TIER_LABELS[state.tier] || state.tier) + ' tier' : '') +
        '</div>' +
      '</div>' +
      '<hr>' +
      forBlock +
      scopes +
      '<table><thead><tr>' +
        '<th>Item</th><th class="num">Qty</th><th>Unit</th><th class="num">Unit Price</th><th class="num">Total</th>' +
      '</tr></thead><tbody>' +
        (rowsHtml || '<tr><td colspan="5" class="jtx-c94a3b8">No billable line items — adjust quantities or measurements.</td></tr>') +
      '</tbody></table>' +
      '<div class="jt-prop-tots">' + totsHtml + '</div>' +
      (warranty ? '<div class="jt-prop-warranty"><b>Workmanship warranty:</b> ' + esc(warranty) + '</div>' : '') +
      '<div class="jt-prop-note">' + (companyName() ? 'Prepared with ' + esc(companyName().replace(/\.$/, '')) + '. ' : '') + 'Pricing reflects the selected scope and is ' + esc(validity) + '. Final invoice follows the signed agreement.</div>' +
      '</div>' +
      // Create bar (rep-facing, below the paper)
      '<div class="jt-createbar">' +
        '<div class="fld"><span class="jt-mini-lbl">Estimate name</span>' +
          '<input type="text" class="jt-in jtx-wd100" id="jtEstName" value="' + esc(defaultEstimateName()) + '"></div>' +
        leadField +
        eaveIceHtml(lines, leadAddr) +
        '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="create-estimate"' + (state.creating ? ' disabled' : '') + '>' +
          (state.creating ? 'Creating…' : saveLabel) + '</button>' +
        '<button type="button" class="jt-btn" data-jt-action="send-quick-quote"' + (state.creating ? ' disabled' : '') +
          ' title="Opens Quick Quote for this customer with these lines, to check and email">Send</button>' +
        '<div class="jt-create-err" id="jtCreateErr" role="alert">' + esc(state.createErr || '') + '</div>' +
      '</div>';
  }

  // Wires the real search/quick-create widget into the #jtLeadPickerRoot
  // container renderPreview() just emitted. Called from paintModal AFTER
  // body.innerHTML is set, since the container must be live in the DOM.
  var _wireTurn = 0;
  function _jtWireLeadPicker() {
    var root = document.getElementById('jtLeadPickerRoot');
    var hidden = document.getElementById('jtLeadSel');
    if (!root || !hidden || !window.EntityResolver) return;
    var leads = Array.isArray(window._leads) ? window._leads : [];
    var initialLead = state.leadId
      ? leads.filter(function (l) { return l && String(l.id) === String(state.leadId); })[0] || _jtPicked(state.leadId)
      : null;
    window.EntityResolver.mountLeadPicker(root, {
      hiddenInput: hidden,
      initialLead: initialLead,
      // Mirror the pick into state.leadId so IT is the source of truth — not
      // just the #jtLeadSel input. Any reRender()/paintModal() while the create
      // step is open (an external engine callback — see job-templates.js's
      // reRender hook — a live snapshot, or the input/change delegate) rebuilds
      // renderPreview() from state.leadId and re-mounts this picker. Before this
      // sync, state.leadId stayed null after a pick, so a repaint silently
      // dropped the chosen customer and the estimate saved with leadId:null —
      // "created but not attached to the customer". onSelect(null) fires on
      // the picker's Change/clear, keeping state.leadId honest.
      onSelect: function (lead) {
        state.leadId = (lead && lead.id != null) ? String(lead.id) : null;
      }
    });
    if (state.leadId && !initialLead) _jtLookUpLead(String(state.leadId));
  }

  // The customer he chose from the card, or looked up, when it is the one asked for.
  function _jtPicked(id) {
    return state.pickedCustomer && String(state.pickedCustomer.id) === String(id) ? state.pickedCustomer : null;
  }

  // A customer who is not in this page's list (archived, or the list has not
  // loaded). Until they are found no customer rides with the estimate; found,
  // they are shown as the chosen one; not found, he is told (V-7).
  function _jtLookUpLead(wanted) {
    var turn = ++_wireTurn;
    var Link = window.NBDEstimateCustomerLink;
    Promise.resolve(Link && typeof Link.resolveCustomer === 'function' ? Link.resolveCustomer(wanted) : null).then(function (r) {
      // The screen moved on, or he picked someone else meanwhile: leave it.
      if (turn !== _wireTurn || String(state.leadId || '') !== wanted) return;
      var c = r && r.customer && (r.status === 'live' || r.status === 'archived') ? r.customer : null;
      if (c) { state.pickedCustomer = c; _jtWireLeadPicker(); return; }
      state.leadId = null;
      toast('Could not find that customer, so this estimate will not be attached. Pick a customer below.', 'error');
    }, function () { /* the picker stays as it is */ });
  }

  // ══════════════════════════════════════════════════════════════════════
  // SUCCESS step
  // ══════════════════════════════════════════════════════════════════════

  function renderSuccess() {
    // "Send to customer" only when the estimate was attributed to a lead —
    // the shared estimate-view link mints a portal token whose leadId must
    // match the estimate's leadId (getEstimateForView enforces it). When a
    // lead is attached Send is the primary action (the payoff of quoting a
    // customer); otherwise "Attach a customer" is (2026-12-10).
    var hasLead = !!state.createdLeadId;
    var sendBtn = hasLead
      ? '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="send-to-customer">📤 Send to customer</button>'
      : '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="attach-customer">Attach a customer</button>';
    return '<div class="jt-success">' +
      '<div class="ic">✓</div>' +
      '<h2>Estimate created</h2>' +
      '<p>' + esc(state.createdName || 'Your estimate') + ' has been saved to your estimates.' +
        (hasLead ? ' Send the customer a private link to view it.' : ' Not attached to a customer yet.') + '</p>' +
      '<div class="jt-create-err" role="alert">' + esc(state.attachMsg || '') + '</div>' +
      '<div class="btns">' +
        sendBtn +
        '<button type="button" class="jt-btn" data-jt-action="open-in-v2">Open in Estimate Builder</button>' +
        '<button type="button" class="jt-btn" data-jt-action="done">Done</button>' +
      '</div>' +
      '</div>';
  }

  // ══════════════════════════════════════════════════════════════════════
  // Template editor (fork-on-edit; JSON-backed form)
  // ══════════════════════════════════════════════════════════════════════

  function blankTemplate() {
    return {
      id: '', name: '', category: 'roof_repair', jobType: 'repair',
      description: '', scopeNotes: '', tags: [], durationHint: '',
      minJobCharge: null, measurements: null, items: []
    };
  }

  function openEditor(id) {
    var t = id ? getTpl(id) : null;
    if (t && window.NBDSharedTemplates && !window.NBDSharedTemplates.canEdit(id)) { toast('Only the company owner can edit this template. Duplicate it to make your own.', 'info'); return; }
    edState.tpl = t ? JSON.parse(JSON.stringify(t)) : blankTemplate();
    // Each custom item takes its own number before any row can move, so its
    // cost and company price stay with it (job-templates.js itemSlot).
    var JT = engine();
    if (JT && typeof JT.itemSlot === 'function') {
      (edState.tpl.items || []).forEach(function (it, i) { if (it && it.custom) it.slot = JT.itemSlot(it, i); });
    }
    edState.isFork = !!(t && !isCustom(t));
    // Reset staged cost edits. Without this, opening template B after typing a
    // cost into template A would carry A's pending COMPANY-WIDE change along
    // and write it when B is saved.
    edState.costEdits = {};
    ensureModal();
    paintEditor();
    document.getElementById('jtEditModal').classList.add('open');
  }

  function closeEditor() {
    var e = document.getElementById('jtEditModal');
    if (e) e.classList.remove('open');
    edState.tpl = null;
    edState.costEdits = {};   // Cancel means cancel, for costs too.
  }

  function editorPreview(t) {
    var JT = engine();
    if (!JT || typeof JT.resolveSelection !== 'function' || !t || !(t.items || []).length) return null;
    var id = t.id || '__jt_draft__';
    var res, all;
    var opts = { tier: t.defaultTier || 'better', jobMode: 'cash', draftTemplate: Object.assign({}, t, { id: id }) };
    var extrasOff = (t.items || []).some(function (it) { return !startsOn(t, it); });
    try {
      res = JT.resolveSelection([{ templateId: id }], opts);
      // An extra that starts unticked still shows its price here; it is not in the total.
      all = extrasOff ? JT.resolveSelection([{ templateId: id, itemChoices: t.items.map(function () { return { include: true }; }) }], opts) : res;
    } catch (e) { return null; }
    if (!res || !res.totals) return null;
    var tt = res.totals;
    // Lines print before overhead & profit (as the build screen's do); the
    // total is the subtotal, which adds O&P. Tax and the job minimum are left
    // to the build screen, where the county and the selection are known.
    var total = num(tt.subtotal);
    return { map: lineMapFrom(all), unpriced: unpricedCount(res), total: total == null ? 0 : total, extrasOff: extrasOff };
  }

  function paintEditor() {
    var card = document.getElementById('jtEditCard');
    var t = edState.tpl;
    if (!card || !t) return;

    var meta = categoryMeta();
    var catOpts = Object.keys(meta).map(function (k) {
      return '<option value="' + esc(k) + '"' + (t.category === k ? ' selected' : '') + '>' + esc(catLabel(k)) + '</option>';
    }).join('');
    var typeOpts = Object.keys(JOB_TYPES).map(function (k) {
      return '<option value="' + esc(k) + '"' + (t.jobType === k ? ' selected' : '') + '>' + esc(JOB_TYPES[k]) + '</option>';
    }).join('');

    var dl = '<datalist id="jtCodeList">' + catalogCodes().map(function (c) {
      return '<option value="' + esc(c) + '"></option>';
    }).join('') + '</datalist>';

    // Customer prices for the draft (2026-12-13 gutter review, bug 5): the
    // editor showed codes and quantities only. Priced like the build screen
    // (Better, cash, typical-house measurements), from the SAVED cost book —
    // costs typed here show once the template is saved.
    var edPrev = editorPreview(t);
    var itemsHtml = (t.items || []).map(function (it, i) {
      var isCustomItem = !!it.custom;
      var edLine = edPrev ? findLineForItem(it, null, edPrev.map) : null;
      var edPrice = '';
      if (edPrev) {
        var edAmt = edLine && !isCostUnset(edLine) ? lineRetailTotal(edLine) : null;
        edPrice = '<div class="jt-ed-price"><span class="jt-mini-lbl">Price</span><span>' +
          (edAmt != null ? esc(money0(edAmt)) : '—') + '</span></div>';
      }
      var codeField = isCustomItem
        ? '<input type="text" class="jt-in code" data-jt-edi="customName" data-idx="' + i + '" value="' + esc(it.custom.name || '') + '" placeholder="Custom item name">'
        : '<input type="text" class="jt-in code" list="jtCodeList" data-jt-edi="code" data-idx="' + i + '" value="' + esc(it.code || '') + '" placeholder="Catalog code">';
      var q = (isCustomItem ? it.custom.qty : it.qty);

      // ── cost state for this item ────────────────────────────────────────
      // Costs are COMPANY-scoped and keyed by jt-<slug(templateId)>-<index>,
      // independent of the template document. So the inputs below read and
      // write the cost book directly rather than riding item.custom — which
      // also means setting a cost on a DEFAULT template does not force a fork.
      var unsetBadge = '';
      var costFields = '';
      if (isCustomItem) {
        var key = costKeyFor(t.id, it, i);
        var staged = key && edState.costEdits[key];
        var booked = bookCostFor(t.id, it, i);
        var priced = !!(staged || booked);
        // A pre-strip fork still carries its own embedded costs; that counts
        // as priced (customLineItem's legacy branch reads them).
        if (!priced && (it.custom.materialCost != null || it.custom.laborCost != null)) priced = true;
        if (!priced) unsetBadge = ' <span class="jt-chip jt-chip-warn">Cost not set</span>';

        if (key && canEditCosts()) {
          var cur = staged || booked ||
            ((it.custom.materialCost != null || it.custom.laborCost != null)
              ? { materialCost: Number(it.custom.materialCost) || 0, laborCost: Number(it.custom.laborCost) || 0 }
              : null);
          var unitLbl = esc(it.custom.unit || 'EA');
          costFields =
            '<div><span class="jt-mini-lbl">Material $/' + unitLbl + '</span>' +
              '<input type="number" step="any" min="0" class="jt-in jt-in-qty" placeholder="—" ' +
              'data-jt-edi="materialCost" data-idx="' + i + '" value="' +
              esc(cur && cur.materialCost != null ? cur.materialCost : '') + '"></div>' +
            '<div><span class="jt-mini-lbl">Labor $/' + unitLbl + '</span>' +
              '<input type="number" step="any" min="0" class="jt-in jt-in-qty" placeholder="—" ' +
              'data-jt-edi="laborCost" data-idx="' + i + '" value="' +
              esc(cur && cur.laborCost != null ? cur.laborCost : '') + '"></div>';
        }
      }
      return '<div class="jt-ed-item">' +
        '<span class="jt-chip jtx-minw52px-tacenter">' + (isCustomItem ? 'CUSTOM' : 'CODE') + '</span>' +
        unsetBadge +
        codeField +
        '<div><span class="jt-mini-lbl">Qty</span>' +
          '<input type="number" step="any" min="0" class="jt-in jt-in-qty" placeholder="auto" data-jt-edi="qty" data-idx="' + i + '" value="' + esc(q == null ? '' : q) + '"></div>' +
        costFields +
        edPrice +
        '<label class="jtx-dflex-aicenter-gap6px">' +
          '<input type="checkbox" data-jt-edi="optional" data-idx="' + i + '"' + (it.optional ? ' checked' : '') + '> optional</label>' +
        '<label class="jtx-dflex-aicenter-gap6px"' + (it.optional ? '' : ' hidden') + '>' +
          '<input type="checkbox" data-jt-edi="startsTicked" data-idx="' + i + '"' + (startsOn(t, it) ? ' checked' : '') + '> starts ticked</label>' +
        '<div class="jtx-dflex-gap4px-mlauto">' +
          '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="ed-move-up" data-idx="' + i + '" title="Move up">↑</button>' +
          '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="ed-move-down" data-idx="' + i + '" title="Move down">↓</button>' +
          '<button type="button" class="jt-btn jt-btn-sm jt-btn-danger" data-jt-action="ed-remove-item" data-idx="' + i + '">✕</button>' +
        '</div>' +
        '</div>';
    }).join('');

    card.innerHTML =
      '<div class="jt-ed-hdr">' +
        '<span class="t">' + (t.id ? 'Edit Template' : 'New Template') + '</span>' +
        '<button type="button" class="jt-m-close jtx-min38px-p8px14px" data-jt-action="ed-cancel">✕</button>' +
      '</div>' +
      '<div class="jt-ed-body">' + dl +
        (edState.isFork
          ? '<div class="jt-fork-note">This is a built-in template. Saving your changes creates your own editable copy — the original stays untouched.</div>'
          : '') +
        (window.NBDSharedTemplates && window.NBDSharedTemplates.isOwner()
          ? '<div class="jt-fork-note">Only you see what you save here until you press Share on its card. Item costs are the one exception: they are your company\'s cost book, and count right away.</div>'
          : '') +
        '<div class="jt-ed-grid">' +
          '<div><span class="jt-mini-lbl">Name</span>' +
            '<input type="text" class="jt-in jtx-wd100" data-jt-ed="name" value="' + esc(t.name) + '"></div>' +
          '<div><span class="jt-mini-lbl">Duration hint</span>' +
            '<input type="text" class="jt-in jtx-wd100" data-jt-ed="durationHint" value="' + esc(t.durationHint || '') + '" placeholder="e.g. 2-3 hours"></div>' +
          '<div><span class="jt-mini-lbl">Category</span>' +
            '<select class="jt-in jtx-wd100" data-jt-ed="category">' + catOpts + '</select></div>' +
          '<div><span class="jt-mini-lbl">Job type</span>' +
            '<select class="jt-in jtx-wd100" data-jt-ed="jobType">' + typeOpts + '</select></div>' +
          '<div><span class="jt-mini-lbl">Tags (comma-separated)</span>' +
            '<input type="text" class="jt-in jtx-wd100" data-jt-ed="tags" value="' + esc((t.tags || []).join(', ')) + '"></div>' +
          '<div><span class="jt-mini-lbl">Minimum job charge ($, blank = engine default)</span>' +
            '<input type="number" step="any" min="0" class="jt-in jtx-wd100" data-jt-ed="minJobCharge" value="' + esc(t.minJobCharge == null ? '' : t.minJobCharge) + '"></div>' +
        '</div>' +
        '<div class="jtx-mt12px"><span class="jt-mini-lbl">Customer description (shown on proposals)</span>' +
          '<textarea class="jt-in jtx-wd100-min56px-resvertical" data-jt-ed="description">' + esc(t.description || '') + '</textarea></div>' +
        '<div class="jtx-mt10px"><span class="jt-mini-lbl">Scope notes (internal, rep-facing)</span>' +
          '<textarea class="jt-in jtx-wd100-min56px-resvertical" data-jt-ed="scopeNotes">' + esc(t.scopeNotes || '') + '</textarea></div>' +
        // The cost fields below are COMPANY-WIDE, while the template itself is
        // this user's own copy. That asymmetry is invisible unless it is said,
        // and a rep who assumes "my template, my numbers" would be wrong in a
        // way that changes other people's quotes.
        (canEditCosts()
          ? '<div class="jt-cost-scope-note">💰 Item costs are your <strong>company\'s</strong> cost book — shared by every rep, and used to price these lines on every estimate. The template itself stays your own copy.</div>'
          : '') +
        '<div class="jtx-m16px08px-dflex-jcspacebet">' +
          '<span class="jtx-fs12px-w800-corange">Line items (' + (t.items || []).length + ')</span>' +
          '<button type="button" class="jt-btn jt-btn-sm" data-jt-action="ed-add-item">+ Add item</button>' +
        '</div>' +
        '<div class="jtx-dflex-flecolumn-gap8px">' +
          (itemsHtml || '<div class="jt-empty jtx-p22px">No items yet — add catalog codes above.</div>') +
        '</div>' +
        (edPrev && (t.items || []).length
          ? '<div class="jt-ed-total">' + (edPrev.unpriced
              ? esc(edPrev.unpriced + ' item' + (edPrev.unpriced === 1 ? ' has' : 's have') + ' no price yet, so no total')
              : 'Lines before overhead &amp; profit. Total with O&amp;P, before tax (Better, typical house' + (edPrev.extrasOff ? ', unticked extras left out' : '') + '): <b>' + esc(money0(edPrev.total)) + '</b>') + '</div>'
          : '') +
      '</div>' +
      '<div class="jt-ed-foot">' +
        '<button type="button" class="jt-btn" data-jt-action="ed-cancel">Cancel</button>' +
        '<button type="button" class="jt-btn jt-btn-primary" data-jt-action="ed-save">' + (edState.isFork ? 'Save as my copy' : 'Save template') + '</button>' +
      '</div>';
  }

  function editorSave() {
    var t = edState.tpl;
    if (!t) return;
    if (!String(t.name || '').trim()) { toast('Template needs a name', 'error'); return; }
    // Drop empty item rows (no code and no custom name)
    t.items = (t.items || []).filter(function (it) {
      if (it.custom) return String(it.custom.name || '').trim() !== '';
      return String(it.code || '').trim() !== '';
    });
    var JT = engine();
    if (!JT || typeof JT.saveCustom !== 'function') { toast('Template engine not ready', 'error'); return; }
    // Snapshot before closeEditor() clears edState.
    var costEdits = edState.costEdits;
    var nCosts = Object.keys(costEdits).length;
    try {
      JT.saveCustom(t); // engine handles fork semantics (basedOn) for defaults
      toast(edState.isFork ? 'Saved as your custom copy' : 'Template saved', 'success');
      closeEditor();
      clearBandCache();
      reRender();
    } catch (e) {
      console.error('[job-templates-ui] saveCustom failed:', e);
      toast('Could not save template', 'error');
      return;
    }
    if (nCosts) flushCostEdits(costEdits, nCosts);
  }

  /**
   * Write staged cost edits to the COMPANY book, then re-price.
   *
   * Separate from the template save on purpose: the two land in different
   * documents with different scoping and different write rules. A template
   * save that succeeds must not be reported as a failure because the cost
   * write was refused — and vice versa. Runs after the template save so a
   * newly-forked template's keys already exist.
   */
  function flushCostEdits(costEdits, nCosts) {
    var cc = window.NBDCatalogCosts;
    if (!cc || typeof cc.recordJobItems !== 'function') {
      toast('Costs could not be saved — cost book unavailable', 'error');
      return;
    }
    var p;
    try { p = cc.recordJobItems(costEdits); }
    catch (e) { console.error('[job-templates-ui] recordJobItems threw:', e); toast('Costs could not be saved', 'error'); return; }
    if (!p || typeof p.then !== 'function') return;
    p.then(function (wrote) {
      if (!wrote) {
        // The affordance check said yes and the rule said no — stale claims,
        // or a role changed mid-session. Say so plainly rather than leaving a
        // rep to discover the numbers did not stick.
        toast('Costs were not saved — company cost settings are owner/admin only', 'error');
        return;
      }
      // Re-register every JT line at the new figures and drop the band cache,
      // so the library repaints from "Cost not set" to a real price band
      // without a reload.
      try {
        var JT2 = engine();
        if (JT2 && typeof JT2.applyJtCostSeed === 'function') JT2.applyJtCostSeed();
      } catch (e) { /* the repaint below still runs */ }
      clearBandCache();
      reRender();
      toast(nCosts + ' item cost' + (nCosts === 1 ? '' : 's') + ' saved for your company', 'success');
    }, function (e) {
      console.error('[job-templates-ui] cost write failed:', e);
      toast('Costs could not be saved', 'error');
    });
  }

  // ══════════════════════════════════════════════════════════════════════
  // Flow actions
  // ══════════════════════════════════════════════════════════════════════

  // Both entries accept an optional { leadId } (lead-context flow — the
  // dashboard card-detail "Template Quote" action): the create step's lead
  // select pre-selects that lead. Plain calls (no opts) keep any leadId
  // already staged by openPicker.
  function openPreconfirm(opts) {
    if (opts && opts.leadId) state.leadId = String(opts.leadId);
    if (!state.selected.length) { toast('Select at least one template first', 'error'); return; }
    ensureChoices();
    seedMeasurements();
    state.step = 'preconfirm';
    showModal();
    paintModal();
  }

  function openPicker(opts) {
    state.host = 'modal';
    state.forScope = false;
    state.scopeCb = null;
    state.leadId = (opts && opts.leadId) ? String(opts.leadId) : null;
    startWork(state.leadId);
    state.step = 'library';
    showModal();
    paintModal();
  }

  // One-tap "Use this template" — the per-card primary CTA. Ensures the
  // template is in the selection (additive, never clobbers an in-progress
  // multi-select) and jumps straight into the configure step, from which
  // the rep previews and attributes the quote to a customer/lead. Honors
  // scope mode (openPickerForScope) via openPreconfirm's Insert primary.
  function quickUse(id) {
    if (!id) return;
    toggleSelect(id, true);
    openPreconfirm();
  }

  function openPickerForScope(cb) {
    state.host = 'modal';
    state.forScope = true;
    state.scopeCb = (typeof cb === 'function') ? cb : null;
    // The open builder's own estimate or customer; with neither, start clean.
    var V2 = window.EstimateV2UI;
    var est = (V2 && typeof V2.getState === 'function' && V2.getState()) || {};
    var who = est.leadId || (est.customer && est.customer.leadId) || '';
    startWork('builder:' + who);
    if (!who) finishWork();
    state.step = 'library';
    showModal();
    paintModal();
  }

  // Why the roof package on screen must not go out, or '' (the company's own
  // rates were not read, 2026-12-29). Asked before the proposal is previewed,
  // sent or saved.
  function ratesOffNow() {
    var JT = engine();
    return JT && typeof JT.ratesStop === 'function' ? JT.ratesStop(resolveCurrent(), true) : '';
  }
  function goPreview() {
    if (permitOpen()) return;
    var ratesOff = ratesOffNow();
    if (ratesOff) { toast(ratesOff, 'error'); return; }
    state.step = 'preview';
    state.createErr = '';
    paintModal();
  }

  function doInsertIntoV2() {
    var JT = engine();
    if (!JT || typeof JT.insertIntoV2 !== 'function') { toast('Template engine not ready', 'error'); return; }
    if (permitOpen()) return;
    try {
      var sel = buildSelection();
      var result = JT.insertIntoV2(sel, resolveOpts()) || {};
      // Surface added/skipped counts + engine warnings (truncated ~3 lines).
      var msgs = [];
      if (typeof result.added === 'number' || typeof result.skipped === 'number') {
        var added = Number(result.added) || 0;
        var skipped = Number(result.skipped) || 0;
        msgs.push(added + ' line' + (added === 1 ? '' : 's') + ' added' +
          (skipped ? ', ' + skipped + ' skipped (already in scope)' : ''));
      } else {
        msgs.push('Templates inserted into estimate scope');
      }
      var warns = Array.isArray(result.warnings) ? result.warnings : [];
      var room = Math.max(0, 3 - msgs.length);
      warns.slice(0, room).forEach(function (w) { msgs.push(String(w)); });
      if (warns.length > room) msgs.push('+' + (warns.length - room) + ' more warning' + (warns.length - room === 1 ? '' : 's'));
      toast(msgs.slice(0, 4).join('\n'), warns.length ? 'info' : 'success');
      var cb = state.scopeCb;
      finishWork();
      closeModal();
      if (typeof cb === 'function') { try { cb(sel); } catch (e) { /* caller's problem */ } }
    } catch (e) {
      console.error('[job-templates-ui] insertIntoV2 failed:', e);
      toast('Could not insert into the estimate', 'error');
    }
  }

  // The refusal beside Create estimate, patched in place so the typed
  // estimate name survives; the toast is kept for any page where it shows.
  // A double tap on Create refuses twice with the same words: the toast is raised once.
  var _createErrAt = 0;
  function showCreateErr(msg) {
    var again = !!msg && msg === state.createErr && Date.now() - _createErrAt < 1500;
    state.createErr = msg || '';
    var el = document.getElementById('jtCreateErr');
    if (el) el.textContent = state.createErr;
    if (msg && !again) { _createErrAt = Date.now(); toast(msg, 'error'); }
  }

  // The lines createEstimate would refuse as unpriced (the engine's own test, isUnpriced),
  // named as it names them, and the one sentence both the check and the refusal show.
  function unpricedNames(res) {
    var JT = engine();
    var isBare = (JT && typeof JT.isUnpriced === 'function') ? JT.isUnpriced : isCostUnset;
    return readLines(res).filter(isBare).map(function (l) { return l.name || l.code || 'item'; });
  }
  function unpricedSentence(names) {
    return 'Not saved — ' + names.length + ' item' + (names.length === 1 ? ' has' : 's have') + ' no price: ' + names.join(', ') + '. Type a $/unit on the line or set it in your cost book.';
  }

  var _askedForCustomer = false;   // the customer card was answered for this tap of Create
  var _floorOkOnce = false;        // the owner said yes to this one job under the crew floor

  // The job came in under the company's margin floor against its own crew day
  // rates (job-templates.js dayRateFloor). Internal wording only: a rep is told
  // to raise the price; the owner or a company admin may confirm and go on.
  function belowFloorFacts(f) {
    var crew = f.crew === 2 ? 'a two-person crew' : 'a one-person crew';
    var span = f.short ? 'a short day' : (f.days + ' day' + (f.days === 1 ? '' : 's'));
    var need = Math.ceil(Number(f.neededPreTaxCents || 0) / 100);
    return 'This job is under your ' + f.floorPct + '% margin floor for ' + crew + ' for ' + span + '.'
      + (need > 0 ? ' A price of $' + need.toLocaleString() + ' before tax reaches it.' : '');
  }
  // go: what a yes does; act: 'create' (the default) or 'send' words.
  function belowFloorRefused(f, go, act) {
    var refused = act === 'send' ? 'Not sent — ' : 'Not saved — ';
    var MF = window.NBDMarginFloor;
    var canOverride = !!(MF && typeof MF.canFinalizeUnder === 'function' && typeof MF.callerRole === 'function'
      && MF.canFinalizeUnder(MF.callerRole()));
    var facts = belowFloorFacts(f);
    if (!canOverride) {
      state.createErr = refused + facts + ' Raise the price, or ask an owner or admin to ' + (act || 'create') + ' it.';
      toast(state.createErr, 'error');
      paintModal();
      return;
    }
    var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
    Promise.resolve(ask(facts + (act === 'send' ? ' Send' : ' Create') + ' it at this price anyway?')).then(function (yes) {
      if (!yes) { state.createErr = refused + facts; paintModal(); return; }
      if (go) { go(); return; }
      _floorOkOnce = true;
      paintModal();
      // The customer card was already answered for this tap; do not ask again.
      _askedForCustomer = true;
      try { doCreateEstimate(); } finally { _askedForCustomer = false; }
    }, function () { paintModal(); });
  }
  function doCreateEstimate() {
    if (state.creating) return;
    var JT = engine();
    if (!JT || typeof JT.createEstimate !== 'function') { toast('Template engine not ready', 'error'); return; }
    var nameEl = document.getElementById('jtEstName');
    var leadEl = document.getElementById('jtLeadSel');
    var name = (nameEl && nameEl.value.trim()) || defaultEstimateName();
    var leadId = (leadEl && leadEl.value) ? leadEl.value : null;

    if (permitOpen()) return;
    // Upgrades ride the save through the same applyUpgrades the preview
    // rendered. A pick that cannot be priced (no measured footage, …) stops
    // the save here: an estimate missing a line the homeowner said yes to is
    // worse than no estimate.
    var upgModelNow = upgModel(resolveCurrent());
    if (upgModelNow && upgModelNow.errors.length) {
      showCreateErr('Not saved — fix the upgrade first: ' + upgModelNow.errors[0].message);
      return;
    }
    // A line nobody has priced cannot be saved (createEstimate refuses it), so say so
    // before the customer card asks who the estimate is for: no answer there can change it.
    var ratesOff = ratesOffNow();
    if (ratesOff) { showCreateErr(ratesOff); return; }
    var ecoOff = economyShingleProblem();
    if (ecoOff) { showCreateErr(ecoOff + ' Pick another shingle on its line, or another package.'); return; }
    var unpricedNow = unpricedNames(resolveCurrent());
    if (unpricedNow.length) { showCreateErr(unpricedSentence(unpricedNow)); return; }
    showCreateErr('');

    // No customer: ask once before saving (D1). Choosing one goes on with that
    // customer; "Create without a customer" saves it unattached, and the success
    // screen offers Attach. Never attached without a tap.
    var Link = window.NBDEstimateCustomerLink;
    if (!leadId && !_askedForCustomer && Link && typeof Link.suggest === 'function') {
      state.creating = true;   // a second tap on Create waits for the card
      Link.suggest({ typed: {}, noNew: true, browse: 100, allowSkip: true, skipLabel: 'Create without a customer' }).then(function (pick) {
        state.creating = false;
        if (!pick || pick.action === 'cancel') return;
        if (pick.id) {
          state.leadId = String(pick.id);
          state.pickedCustomer = pick.customer || null;
          var sel = document.getElementById('jtLeadSel');
          if (sel) sel.value = String(pick.id);
        }
        _askedForCustomer = true;
        try { doCreateEstimate(); } finally { _askedForCustomer = false; }
      }, function () { state.creating = false; });
      return;
    }

    state.creating = true;
    var work = state.workFor;
    var btn = document.querySelector('[data-jt-action="create-estimate"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }

    var opts = resolveOpts();
    opts.name = name;
    // The owner's / company admin's yes to going under the crew day-rate floor,
    // asked in the catch below, holds for this one tap only.
    if (_floorOkOnce) { opts.allowBelowFloor = true; _floorOkOnce = false; }
    // The customer is the one in the picker (the same id as state.leadId unless
    // that customer could not be found), never one it does not show.
    opts.leadId = leadId;
    // Sent whenever upgrades were offered — even with nothing picked, the
    // offered / declined record (prices frozen) is saved on the estimate.
    if (upgModelNow && !upgModelNow.blocked) opts.upgrades = upgModelNow.sel;
    if (leadId) {
      opts.leadId = leadId;
      // Stamp owner/addr from the selected lead so the saved payload carries
      // the customer block (V2 prefillFromLead parity — reopen shows customer).
      var leads = Array.isArray(window._leads) ? window._leads : [];
      var lead = null;
      for (var li = 0; li < leads.length; li++) {
        if (leads[li] && String(leads[li].id) === String(leadId)) { lead = leads[li]; break; }
      }
      // A customer who is not in window._leads (archived, or chosen from the card).
      if (!lead && state.pickedCustomer && String(state.pickedCustomer.id) === String(leadId)) lead = state.pickedCustomer;
      if (lead) {
        var ownerName = lead.name || lead.customerName ||
          ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim();
        if (ownerName) opts.owner = ownerName;
        var leadAddr = lead.address || lead.addr || '';
        if (leadAddr) opts.addr = leadAddr;
        // The lead's recorded deductible (2026-09-25): an insurance template
        // estimate's saved deposit plan names it, as the invoice does.
        var leadDed = (lead.deductibleOrOwedByHO != null && lead.deductibleOrOwedByHO !== '')
          ? lead.deductibleOrOwedByHO : lead.deductible;
        if (leadDed != null && leadDed !== '' && Number(leadDed) > 0) opts.deductible = Number(leadDed);
      }
    }

    Promise.resolve()
      .then(function () { return JT.createEstimate(buildSelection(), opts); })
      .then(function (res) {
        state.creating = false;
        state.createdId = (res && typeof res === 'object') ? (res.id || res.estimateId || null) : (res || null);
        // Capture the attributed lead now — #jtLeadSel is destroyed on the
        // transition to the success step, and "Send to customer" needs it to
        // mint a portal token whose leadId matches the estimate's leadId.
        state.createdLeadId = leadId || null;
        state.createdName = name;
        finishWork(work); // saved: the next quote starts clean
        state.attachMsg = '';
        state.step = 'success';
        paintModal();
        toast('Estimate created', 'success');
      })
      .catch(function (e) {
        console.error('[job-templates-ui] createEstimate failed:', e);
        state.creating = false;
        var upErr = e && Array.isArray(e.upgradeErrors) && e.upgradeErrors[0];
        var noPrice = e && Array.isArray(e.unpricedLines) && e.unpricedLines.length ? e.unpricedLines : null;
        if (!upErr && !noPrice && e && e.belowCrewFloor) { belowFloorRefused(e.belowCrewFloor); return; }
        state.createErr = upErr ? 'Not saved — fix the upgrade first: ' + upErr.message
          : e && e.ratesOff ? e.ratesOff
          : noPrice ? unpricedSentence(noPrice)
          : 'Could not create the estimate. Try again.';
        toast(state.createErr, 'error');
        paintModal(); // re-enable the button (and show createErr beside it)
      });
  }

  // The success screen of an estimate saved with no customer: the same card,
  // then the dashboard's own assign, then Send is offered.
  async function attachCustomer() {
    var estId = state.createdId;
    var Link = window.NBDEstimateCustomerLink;
    if (!estId || state.asking) return;
    if (!Link || typeof Link.pickAndAssign !== 'function') { toast('Reload the page and try again.', 'error'); return; }
    state.asking = true;
    try {
      var est = (Array.isArray(window._estimates) ? window._estimates : []).filter(function (e) { return e && e.id === estId; })[0] || { id: estId };
      var r = await Link.pickAndAssign(estId, est);
      if (!r) return;
      toast(r.message, r.ok ? (r.kind || 'success') : 'error');
      state.attachMsg = (!r.ok || r.kind === 'error') ? r.message : '';
      if (r.ok && r.leadId) state.createdLeadId = String(r.leadId);
      paintModal();
    } finally { state.asking = false; }
  }

  function openInV2() {
    var id = state.createdId;
    closeModal();
    if (!id) { toast('Estimate saved — open it from the Estimates view', 'info'); return; }
    // Canonical reopen entry (dashboard-widgets.js viewEstimate pattern):
    // window.openEstimateV2Builder({ estimateId }) — estimate-v2-ui.js open().
    if (typeof window.openEstimateV2Builder === 'function') {
      window.openEstimateV2Builder({ estimateId: id });
      return;
    }
    toast('Estimate saved — open it from the Estimates view', 'info');
  }

  // "Send to customer" — share a private, revocable link to THIS estimate's
  // customer view. Reuses the proven token path: CustomerPortal.mintUrl mints
  // a createPortalToken bound to the lead (loaded on both dashboard + customer
  // pages, unlike the customer-only shareEstimateViewLink), then we point it at
  // /pro/estimate-view.html?token=&estimateId= — the same viewer + server guard
  // (getEstimateForView) the customer page's 🔗 button uses. Web Share on mobile,
  // else clipboard, else prompt() so the rep always walks away with the link.
  async function sendToCustomer() {
    var estId = state.createdId;
    var leadId = state.createdLeadId;
    if (!estId) { toast('Estimate not saved yet', 'error'); return; }
    if (!leadId) { toast('Attach a customer to this estimate to send it', 'info'); return; }
    // Margin floor (2026-11-17): an estimate under the company's floor needs the
    // owner's or a company admin's confirm. A raise is made in the estimate
    // builder (open the estimate there), not on this screen.
    var MF = window.NBDMarginFloor;
    var JTe = (typeof engine === 'function') ? engine() : null;
    var last = (JTe && typeof JTe.lastCreated === 'function') ? JTe.lastCreated() : null;
    if (MF && last && last.id === estId && last.payload) {
      var v = MF.view(Object.assign({}, last.payload, { costUnsetCount: last.costUnsetCount }));
      var r = await MF.confirmUnder(v, { prev: state.floorNote || null, extra: 'Open it in the estimate builder to raise the price.' });
      if (!r.ok) return;
      if (r.note && r.note !== state.floorNote) {
        state.floorNote = r.note;
        try { if (window.updateDoc && window.doc && window.db) await window.updateDoc(window.doc(window.db, 'estimates', estId), { floorConfirm: r.note }); }
        catch (e) { console.warn('[job-templates] floor note not saved', e && e.code); }
      }
    }
    // customer.html has CustomerPortal; the dashboard has its own _mintPortalUrl.
    var hasPortal = !!window.CustomerPortal && typeof window.CustomerPortal.mintUrl === 'function';
    if (!hasPortal && typeof window._mintPortalUrl !== 'function') {
      toast('Portal module not loaded — open the estimate and share from there', 'error');
      return;
    }
    var btn = document.querySelector('[data-jt-action="send-to-customer"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Creating link…'; }
    try {
      var portalUrl = await (hasPortal ? window.CustomerPortal.mintUrl(leadId) : window._mintPortalUrl(leadId));
      var token = '';
      try { token = new URL(portalUrl).searchParams.get('token') || ''; } catch (e) { token = ''; }
      if (!token) throw new Error('No token');
      var url = location.origin + '/pro/estimate-view.html?token=' +
        encodeURIComponent(token) + '&estimateId=' + encodeURIComponent(estId);

      // The link opens only an estimate the rep SHARED (getEstimateForView,
      // 2026-11-14 review M2) — mark it shared before handing the link out,
      // or the customer would get "Estimate not available".
      try {
        await window.updateDoc(window.doc(window.db, 'estimates', estId), { sharedWithHomeowner: true, customerHidden: false, sharedAt: window.serverTimestamp() });
      } catch (e) { toast('Could not share the estimate — try again', 'error'); return; }

      var shared = false;
      // iPadOS reports itself as a Mac: a Mac with touch points is an iPad (2026-11-25).
      if (navigator.share && (/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '') || (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1))) {
        try { await navigator.share({ title: 'Your estimate', text: 'Here’s your estimate:', url: url }); shared = true; }
        catch (e) {
          // iPhone Safari refuses the sheet once the link mint + save outlived
          // the tap (2026-11-25 parity); one more tap gives it a fresh gesture.
          var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
          if (e && e.name === 'NotAllowedError' && await ask('Your estimate link is ready. Share it now?')) {
            try { await navigator.share({ title: 'Your estimate', text: 'Here’s your estimate:', url: url }); shared = true; }
            catch (e2) { /* cancelled: fall through to copy */ }
          }
        }
      }
      if (!shared && navigator.clipboard && navigator.clipboard.writeText) {
        try { await navigator.clipboard.writeText(url); shared = true; toast('Customer estimate link copied ✓', 'success'); }
        catch (e) { /* clipboard blocked — fall through to prompt */ }
      }
      if (!shared) { window.nbdPrompt('Copy this link to send to your customer:', url); }

      // Feed the existing share-tracking widgets (last-shared chip, freshness).
      if (window.PortalLinkHelpers && typeof window.PortalLinkHelpers.recordShare === 'function') {
        try { window.PortalLinkHelpers.recordShare(leadId, 'copy'); } catch (e) { /* non-fatal */ }
      }
    } catch (e) {
      console.error('[job-templates-ui] sendToCustomer failed:', e);
      toast('Could not create the customer link — try again', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📤 Send to customer'; }
    }
  }

  // "Send" on the preview (2026-12-14, J-021). Quick Quote is the CRM's one
  // quote-by-email path (quick-quote.js + functions/quick-quote.js) and it
  // lives on the customer page, so Send hands it the lines this paper shows as
  // a NEW, unsaved quick quote: on the customer page it opens at once; from
  // the dashboard the rep lands on that customer's page and quick-quote.js
  // opens it from the sessionStorage hand-off below. Quick Quote saves the
  // quote when the rep saves or sends it there; nothing is saved here.
  var QQ_PREFILL_SLOT = 'nbd_qq_prefill_v1';
  // How much of it, as the paper's Qty and Unit columns say; a one-job line says nothing.
  function qtyWords(r) {
    if (!r.qty || (r.qty === 1 && /^job$/i.test(r.unit))) return '';
    return ', ' + (r.qty % 1 ? r.qty.toFixed(1) : r.qty) + (r.unit ? ' ' + r.unit : '');
  }
  function quickQuoteRecord() {
    var paper = state.lastPaper;
    if (!paper || !paper.totals || paper.totals.total == null) return null;
    var t = paper.totals;
    var taxC = Math.round((Number(t.tax) || 0) * 100);
    var targetC = Math.round(Number(t.total) * 100) - taxC;
    var lines = paper.rows
      .filter(function (r) { return !r.unset && r.total != null && Math.round(r.total * 100) > 0; })
      .map(function (r) { return { text: r.name + qtyWords(r), cents: Math.round(r.total * 100) }; });
    if (!lines.length) return null;
    // A quick quote's lines must foot to its price, and it takes no negative
    // line: the Rounding / minimum job charge row and a member discount ride
    // in the biggest line, so the quote's total is this paper's total.
    var sum = lines.reduce(function (s2, l) { return s2 + l.cents; }, 0);
    var big = lines.reduce(function (b, l) { return l.cents > b.cents ? l : b; }, lines[0]);
    big.cents += targetC - sum;
    if (big.cents <= 0) return null;
    var rt = state.lastResolved && state.lastResolved.totals ? Number(state.lastResolved.totals.taxRate) : 0;
    var intro = state.selected.map(function (tid) {
      var tpl = printedTpl(tid, state.lastResolved);
      return tpl && tpl.description ? String(tpl.description) : '';
    }).filter(Boolean).join(' ');
    // The scope lines a roof package price includes have no price of their own,
    // so they go in the note above the lines, never as $0.00 rows.
    var included = paper.rows.filter(inRoofPackage).map(function (r) { return '• ' + r.name + qtyWords(r); });
    if (included.length) intro += (intro ? '\n\n' : '') + 'Included:\n' + included.join('\n');
    return {
      type: 'quick_quote',
      quickQuote: {
        lines: lines,
        options: [],
        taxOn: taxC > 0,
        taxPct: taxC > 0 && rt > 0 ? Math.round(rt * 100000) / 1000 : 0,
        intro: intro
      }
    };
  }

  // ── The proposal paper as data (quick proposal, 2026-12-26) ──
  // Same picks, prices and paper rows as the build and preview screens, worked
  // out without opening them. o = { picks: [{ id, qty: {slot: n}, flat: {slot: price}, sized }],
  // measurements, tier, brand, jobMode, leadId, address, permit, minJobCharge }. Whatever job is
  // on this screen is put back untouched.
  var QUICK_KEYS = ['leadId', 'taxOn', 'repairWarranty', 'warrantyPackage', 'roofBrand', 'minJob', 'quickAddr'];
  function quickPaper(o) {
    var keep = {};
    Object.keys(freshWork()).concat(QUICK_KEYS).forEach(function (k) { keep[k] = state[k]; });
    try {
      Object.assign(state, freshWork(), { leadId: o.leadId || null, taxOn: false, repairWarranty: false, warrantyPackage: 'standard',
        roofBrand: null, minJob: o.minJobCharge || null, quickAddr: o.address || '',
        permit: typeof o.permit === 'boolean' ? o.permit : null, jobMode: o.jobMode === 'insurance' ? 'insurance' : 'cash' });
      o.picks.forEach(function (p) { toggleSelect(p.id, true); });
      ensureChoices();
      if (o.tier && tierChoices().indexOf(o.tier) !== -1 && o.tier !== state.tier) { var was = state.tier; state.tier = o.tier; retierRoofSystem(was); }
      if (o.brand && roofSys() && roofSys().SYSTEMS[o.brand]) applyRoofSystem(o.brand);
      applyVentPlan();
      seedMeasurements();
      Object.assign(state.measurements, o.measurements || {});
      state.measTyped = Object.assign({}, o.measurements);
      o.picks.forEach(function (p) {
        var ch = state.choices[p.id] || [], its = (getTpl(p.id) || {}).items || [];
        // A line that can follow a measurement follows only the roof this job was
        // sized as (p.sized). Any other keeps the answer's quantity, or its own.
        ch.forEach(function (c, i) {
          var it = its[i];
          if (p.qty && p.qty[i] != null) c.qty = p.qty[i];
          else if (p.sized || !it || !it.follows) return;
          else if (c.qty == null) c.qty = it.custom ? it.custom.qty : it.qty;
          c.qtyTyped = c.qty != null;
        });
        if (p.flat) ch.forEach(function (c, i) { c.flatPrice = p.flat[i] || 0; });
      });
      var res = resolveCurrent(), totals = readTotals(res);
      if (!totals || totals.total == null || res.garageOpen) return null;
      var lines = readLines(res).filter(function (l) { return lineQty(l) > 0 && (isCostUnset(l) || (lineRetailTotal(l) || 0) > 0 || inRoofPackage(l)); });
      // The hourly labor lines, in the order the picked templates list them, so
      // each can be named for its job.
      var laborOf = [], isLabor = function (l) { return l && l.code === 'LAB DTL-HR'; };
      state.selected.forEach(function (tid) { ((getTpl(tid) || {}).items || []).filter(isLabor).forEach(function () { laborOf.push(tid); }); });
      var labor = lines.filter(isLabor);
      if (labor.length !== laborOf.length) laborOf = [];
      var md = memberDiscountPreview(res, null);
      if (md && md.memberDiscount) {
        lines.push({ name: md.memberDiscount.label, quantity: 1, unit: 'ea', category: 'Discounts', memberDiscount: true,
          retailPerUnit: -md.memberDiscount.preTaxCents / 100, retailTotal: -md.memberDiscount.preTaxCents / 100 });
        totals = Object.assign({}, totals, { subtotal: Number(md.subtotal), total: Number(md.grandTotal) });
      }
      var JT = engine(), MF = window.NBDMarginFloor, floor = null;
      try { floor = JT.dayRateFloor(res); } catch (e) { floor = null; }
      return {
        rows: paperRows(lines, totals.ohp).rows.map(function (r, i) {
          var inc = inRoofPackage(r), li = labor.indexOf(lines[i]);
          return { laborFor: (li !== -1 && laborOf[li]) || '', name: r.name, qty: r.qty, unit: r.unit, included: inc, unset: r.unset === true, cents: inc || r.total == null ? 0 : Math.round(r.total * 100) };
        }),
        totalCents: Math.round(totals.total * 100),
        scopes: state.selected.map(function (tid) { var t = getTpl(tid) || {}; return { id: tid, name: t.name || '', text: t.description || '' }; }),
        tier: tiersApplyNow() ? (TIER_LABELS[state.tier] || state.tier) : '',
        warranty: warrantyNoYears(warrantySentence(res)),
        floorNote: floor && floor.on && floor.below && MF && typeof MF.canSeeCosts === 'function' && MF.canSeeCosts() ? belowFloorFacts(floor) : '',
        belowFloor: !!(floor && floor.on && floor.below),
        // Why this price must not be shown to a customer, or '' (company rates not read).
        ratesOff: JT && typeof JT.ratesStop === 'function' ? JT.ratesStop(res) : '',
        // The squares a house was billed at when the company's minimum applied, so the paper says so.
        minSq: res.perSq && res.perSq.minSqApplied ? Math.round(res.perSq.sq * 100) / 100 : 0,
        // A garage billed beside its house: the squares it was billed at and its own price.
        garage: res.garageRetail > 0 ? { sq: res.garageBilledSq, sqft: res.garageRoof.sqft, cents: Math.round(res.garageRetail * 100) } : null,
        permitAsk: !!res.permitAsk
      };
    } finally { Object.assign(state, keep); }
  }

  function sendViaQuickQuote(floorOk) {
    if (permitOpen()) return;
    var leadEl = document.getElementById('jtLeadSel');
    var leadId = (leadEl && leadEl.value) ? String(leadEl.value) : (state.leadId ? String(state.leadId) : '');
    if (!leadId) { showCreateErr('Pick the customer first. Send opens their Quick Quote.'); return; }
    var ratesOff = ratesOffNow();
    if (ratesOff) { showCreateErr(ratesOff); return; }
    var ecoOff = economyShingleProblem();
    if (ecoOff) { showCreateErr(ecoOff + ' Pick another shingle on its line, or another package.'); return; }
    var upgNow = upgModel(resolveCurrent());
    if (upgNow && upgNow.errors.length) { showCreateErr('Not sent — fix the upgrade first: ' + upgNow.errors[0].message); return; }
    var paper = state.lastPaper;
    var nUnset = paper ? paper.rows.filter(function (r) { return r.unset; }).length : 0;
    if (nUnset) { showCreateErr('Not sent — ' + nUnset + ' item' + (nUnset === 1 ? ' has' : 's have') + ' no price. Type a $/unit on the line or set it in your cost book.'); return; }
    // The crew day-rate floor Create estimate keeps (job-templates.js dayRateFloor).
    var JT = engine();
    var floor = JT && typeof JT.dayRateFloor === 'function' ? JT.dayRateFloor(state.lastResolved) : null;
    if (floorOk !== true && floor && floor.on && floor.below) {
      belowFloorRefused(floor, function () { sendViaQuickQuote(true); }, 'send');
      return;
    }
    var rec = quickQuoteRecord();
    if (!rec) { showCreateErr('Nothing to send yet — this quote has no priced lines.'); return; }
    showCreateErr('');
    if (typeof window.openQuickQuote === 'function' && String(window._customerId || '') === leadId) {
      finishWork();
      closeModal();
      window.openQuickQuote(rec);
      return;
    }
    try {
      window.sessionStorage.setItem(QQ_PREFILL_SLOT, JSON.stringify({ leadId: leadId, at: Date.now(), rec: rec }));
    } catch (e) {
      showCreateErr('Could not open Quick Quote from here. Save this estimate instead.');
      return;
    }
    finishWork();
    window.location.href = '/pro/customer.html?id=' + encodeURIComponent(leadId);
  }

  function duplicateTemplate(id) {
    var JT = engine();
    if (!JT || typeof JT.duplicate !== 'function') { toast('Template engine not ready', 'error'); return; }
    try {
      JT.duplicate(id);
      toast('Template duplicated', 'success');
      clearBandCache();
      reRender();
    } catch (e) {
      console.error('[job-templates-ui] duplicate failed:', e);
      toast('Could not duplicate template', 'error');
    }
  }

  var shareBusy = false;
  async function shareAction(act, id) {
    var SH = window.NBDSharedTemplates, t = getTpl(id) || {};
    if (!SH || shareBusy) return;
    var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
    if (act === 'stop-template' && !(await ask('Stop sharing "' + (t.name || id) + '"? Your team goes back to the built-in version, or loses it if there is none. You keep your copy. Saved estimates do not change.'))) return;
    shareBusy = true;
    try {
      if (act === 'share-template') { await SH.share(id); toast('Shared. Your team uses this version on new estimates.', 'success'); }
      else if (act === 'undo-template') { await SH.undo(id); toast('Undone. Press Undo again to bring it back.', 'success'); }
      else { await SH.stop(id); toast('Your team no longer sees this template', 'success'); }
    } catch (e) {
      console.error('[job-templates-ui] ' + act + ' failed:', e);
      toast('Not changed: ' + ((e && e.message) || 'try again'), 'error');
    } finally { shareBusy = false; }
    clearBandCache();
    reRender();
  }

  async function deleteTemplate(id) {
    var t = getTpl(id);
    if (!t) return;
    // Native confirm() is patched to always return true in PWA standalone
    // mode (standalone-compat.js), which would delete the template with no
    // question asked on the phone. nbdConfirm gives a real Promise<boolean>
    // via a modal there, and falls back to native confirm on desktop.
    var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
    var sharedOn = !!(window.NBDSharedTemplates && window.NBDSharedTemplates.get(id));
    if (!(await ask(sharedOn ? 'Drop your changes to "' + (t.name || id) + '"? The version your team uses stays.' : 'Delete "' + (t.name || id) + '"? This cannot be undone.'))) return;
    var JT = engine();
    if (!JT || typeof JT.remove !== 'function') { toast('Template engine not ready', 'error'); return; }
    try {
      JT.remove(id);
      toggleSelect(id, false);
      delete state.choices[id];
      toast(sharedOn ? 'Your changes are gone. The shared version stays.' : 'Template deleted', 'success');
      clearBandCache();
      reRender();
    } catch (e) {
      console.error('[job-templates-ui] remove failed:', e);
      toast('Could not delete template', 'error');
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  // Delegated events — bound ONCE at document scope behind a window flag
  // (product-library.js _NBD_PL_DELEGATE_BOUND pattern). ZERO inline
  // handlers anywhere; everything dispatches on data-jt-action.
  // ══════════════════════════════════════════════════════════════════════

  // Company prices (2026-12-14): the company's own price for each template
  // line, over the preset it ships with. The editor lives in its own file,
  // loaded on first tap so the dashboard boot stays lean.
  function openCompanyPrices() {
    var open = function () {
      if (window.NBDCompanyPrices && typeof window.NBDCompanyPrices.openEditor === 'function') {
        window.NBDCompanyPrices.openEditor();
        return true;
      }
      return false;
    };
    if (open()) return;
    var SL = window.ScriptLoader;
    if (!SL || typeof SL.load !== 'function') return;
    // A .css entry loads as a stylesheet and never rejects (script-loader.js loadCss).
    Promise.resolve(SL.load('/pro/css/company-prices.css?v=1'))
      .then(function () { return SL.load('/pro/js/company-prices.js?v=3'); })
      .then(open).catch(function (e) {
      console.warn('[JobTemplatesUI] company prices failed to load:', e && e.message);
    });
  }

  function onDelegatedClick(ev) {
    var t = ev.target.closest && ev.target.closest('[data-jt-action]');
    if (!t) return;
    // Inputs/selects are handled by the input/change delegate below.
    if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;

    var action = t.dataset.jtAction;
    var id = t.dataset.id;
    var idx = t.dataset.idx !== undefined ? Number(t.dataset.idx) : null;

    try {
      switch (action) {
        case 'rerender': reRender(); break;

        // ── Library ──
        case 'set-category': state.category = id || 'all'; reRender(); break;
        case 'set-jobtype': state.jobType = id || 'all'; reRender(); break;
        case 'clear-selection':
          Object.assign(state, freshWork());
          state.upg = freshUpg();
          reRender();
          break;
        // Recently-used compact card — toggles selection like the checkbox.
        case 'quick-select':
          if (id) { toggleSelect(id, !isSelected(id)); reRender(); }
          break;
        case 'open-preconfirm': openPreconfirm(); break;
        case 'quick-use': if (id) quickUse(id); break;
        case 'new-template': openEditor(null); break;
        case 'company-prices': openCompanyPrices(); break;
        case 'edit-template': if (id) openEditor(id); break;
        case 'duplicate-template': if (id) duplicateTemplate(id); break;
        case 'delete-template': if (id) deleteTemplate(id); break;
        case 'share-template': case 'undo-template': case 'stop-template': if (id) shareAction(action, id); break;

        // ── Modal nav ──
        case 'close-modal': closeModal(); break;
        case 'back-to-library': state.step = 'library'; paintModal(); break;
        case 'back-to-preconfirm': state.step = 'preconfirm'; paintModal(); break;
        case 'go-preview': goPreview(); break;
        case 'toggle-section':
          if (id) { state.collapsed[id] = !state.collapsed[id]; paintModal(); }
          break;
        case 'set-tier':
          if (id && tierChoices().indexOf(id) !== -1) { var fromTier = state.tier; state.tier = id; retierRoofSystem(fromTier); applyVentPlan(); paintModal(); }
          break;
        case 'set-roof-brand':
          if (id && roofSys() && roofSys().SYSTEMS[id]) { applyRoofSystem(id); paintModal(); }
          break;
        case 'set-warranty-package':
          // Warranty terms only — no price change, so no re-resolve.
          if (id && WARRANTY_PACKAGES.indexOf(id) !== -1) { state.warrantyPackage = id; paintModal(); }
          break;
        case 'set-permit': state.permit = id === 'yes'; refreshTotals(); var on = document.querySelector('#jtPermit .on'); if (on) on.focus(); break;
        case 'set-jobmode':
          if (id === 'cash' || id === 'insurance') { state.jobMode = id; applyVentPlan(); paintModal(); }
          break;
        case 'toggle-meas': state.measOpen = !state.measOpen; paintModal(); break;
        case 'import-qm': importQuickMeasure(); break;
        case 'area-slope': areaSlope(id); break;

        // ── Upgrades card + Show homeowner ──
        case 'upg-pick':
        case 'upg-pick-none':
        case 'upg-star':
        case 'upg-require':
        case 'upg-more':
        case 'upg-show-homeowner':
        case 'upg-ho-add':
        case 'upg-ho-no':
        case 'upg-ho-done':
          onUpgradeAction(action, id);
          break;

        // ── Terminal actions ──
        case 'insert-into-v2': doInsertIntoV2(); break;
        case 'create-estimate': doCreateEstimate(); break;
        case 'send-to-customer': sendToCustomer(); break;
        case 'send-quick-quote': sendViaQuickQuote(); break;
        case 'attach-customer': attachCustomer(); break;
        case 'open-in-v2': openInV2(); break;
        case 'done': closeModal(); break;

        // ── Editor ──
        case 'ed-add-item':
          if (edState.tpl) {
            edState.tpl.items = edState.tpl.items || [];
            edState.tpl.items.push({ code: '' });
            paintEditor();
          }
          break;
        case 'ed-remove-item':
          if (edState.tpl && idx !== null && edState.tpl.items && edState.tpl.items[idx] !== undefined) {
            edState.tpl.items.splice(idx, 1);
            paintEditor();
          }
          break;
        case 'ed-move-up':
        case 'ed-move-down':
          if (edState.tpl && idx !== null && edState.tpl.items) {
            var to = action === 'ed-move-up' ? idx - 1 : idx + 1;
            if (to >= 0 && to < edState.tpl.items.length) {
              var tmp = edState.tpl.items[idx];
              edState.tpl.items[idx] = edState.tpl.items[to];
              edState.tpl.items[to] = tmp;
              paintEditor();
            }
          }
          break;
        case 'ed-save': editorSave(); break;
        case 'ed-cancel': closeEditor(); break;
      }
    } catch (e) {
      console.error('[job-templates-ui] dispatch ' + action + ' failed:', e);
    }
  }

  function onDelegatedInput(ev) {
    var el = ev.target;
    if (!el || !el.dataset) return;

    try {
      // ── Measurements panel ──
      if (el.dataset.jtMeas !== undefined) {
        var mk = el.dataset.jtMeas, wasteWas = wastePct(mk);
        if (el.type === 'checkbox') state.measurements[mk] = !!el.checked;
        else {
          var mv = num(el.value);
          // A percent: 1 is 1% of the deck, 100 all of it. Under 1 is a share
          // (.15 = 15%), the way this box had to be typed until 2026-12-22.
          if (mk === 'deckReplacePct' && mv != null) mv = Math.max(0, Math.min(1, mv >= 1 ? mv / 100 : mv));
          if (AREA_PITCH[mk] && window.NBDRoofArea) window.NBDRoofArea.typed(state.areaBasis[mk], mv, state.measurements[mk]);
          state.measurements[mk] = mv == null ? 0 : mv;
        }
        // An emptied box is no longer a measurement (0 typed is).
        if (el.type !== 'checkbox' && (String(el.value).trim() === '' || num(el.value) == null)) delete state.measTyped[mk];
        else state.measTyped[mk] = state.measurements[mk];
        if (mfOn()) noteMeasTyped(mk, wasteWas, ev.type === 'change');
        paintAreaNotes();
        scheduleResolve();
        return;
      }

      // ── Editor: template-level fields (update working copy only —
      //    no re-render so typing keeps focus) ──
      if (el.dataset.jtEd !== undefined && edState.tpl) {
        var f = el.dataset.jtEd;
        if (f === 'tags') {
          edState.tpl.tags = String(el.value || '').split(',')
            .map(function (s) { return s.trim(); }).filter(Boolean);
        } else if (f === 'minJobCharge') {
          edState.tpl.minJobCharge = (el.value === '') ? null : (num(el.value) || 0);
        } else {
          edState.tpl[f] = el.value;
        }
        return;
      }

      // ── Editor: per-item fields ──
      if (el.dataset.jtEdi !== undefined && edState.tpl) {
        var ii = Number(el.dataset.idx);
        var item = edState.tpl.items && edState.tpl.items[ii];
        if (!item) return;
        var fld = el.dataset.jtEdi;
        if (fld === 'code') {
          // Another item: what the old one followed says nothing about it.
          if (item.code !== el.value.trim()) delete item.follows;
          item.code = el.value.trim();
        }
        else if (fld === 'customName') { item.custom = item.custom || {}; item.custom.name = el.value; }
        else if (fld === 'qty') {
          var qv = (el.value === '') ? null : num(el.value);
          if (item.custom) item.custom.qty = (qv == null ? 1 : qv);
          else if (qv == null) delete item.qty;
          else item.qty = qv;
        }
        else if (fld === 'optional') {
          if (el.checked) { item.optional = true; item.startsOff = true; }
          else { delete item.optional; delete item.startsOff; }
          // Shown or hidden in place: a repaint would scroll the editor to the top.
          var startBox = document.querySelector('[data-jt-edi="startsTicked"][data-idx="' + ii + '"]');
          if (startBox) { startBox.checked = !el.checked; startBox.parentNode.hidden = !el.checked; }
        }
        else if (fld === 'startsTicked') item.startsOff = !el.checked;
        else if (fld === 'materialCost' || fld === 'laborCost') {
          // STAGED, not written. These are company-wide values; they reach
          // Firestore only on Save, so Cancel means cancel and a half-typed
          // number never becomes every rep's cost. Never written onto
          // item.custom either — that would re-embed cost data into the
          // uid-scoped template document, which is the leak this migration
          // removed.
          var ckey = costKeyFor(edState.tpl.id, item, ii);
          if (!ckey || !item.custom) return;
          // Built field-by-field rather than from a `{materialCost: 0,
          // laborCost: 0}` literal — that shape is a published cost pair as far
          // as tests/catalog-cost-privacy.test.js is concerned, and it flagged
          // this line on the first run. The guard is right to be shape-based:
          // it cannot tell a placeholder from a real figure, and it should not
          // have to learn exceptions for one file's convenience.
          var base = edState.costEdits[ckey] || bookCostFor(edState.tpl.id, item, ii) || null;
          var next = {
            materialCost: Number(base && base.materialCost) || 0,
            laborCost: Number(base && base.laborCost) || 0
          };
          var cv = (el.value === '') ? 0 : num(el.value);
          next[fld] = (cv == null || cv < 0) ? 0 : cv;
          edState.costEdits[ckey] = next;
        }
        return;
      }

      var action = el.dataset.jtAction;
      if (!action) return;

      // ── Library search (re-render + restore caret, PL pattern) ──
      if (action === 'search') {
        // Leaving the box fires "change" with the same words, between a press on a card
        // and its release. A redraw there takes the pressed button away and the tap is lost.
        if (ev.type === 'change' && (el.value || '') === state.search) return;
        state.search = el.value || '';
        if (paintSearchResults(el)) return;
        reRender();
        var fresh = document.getElementById('jtSearch');
        if (fresh && fresh !== el) {
          fresh.focus();
          fresh.setSelectionRange(fresh.value.length, fresh.value.length);
        }
        return;
      }

      // ── Card multi-select ──
      if (action === 'toggle-select') {
        toggleSelect(el.dataset.id, !!el.checked);
        reRender();
        return;
      }

      // ── Preconfirm global county/tax jurisdiction ──
      if (action === 'set-county') {
        state.county = el.value || '';
        scheduleResolve();
        return;
      }
      if (action === 'set-tax-on') {
        state.taxOn = !!el.checked;
        scheduleResolve();
        return;
      }

      // ── Repair job: per-estimate 1-year workmanship warranty (no price
      //    change, so no re-resolve; it is saved by createEstimate) ──
      if (action === 'set-repair-warranty') {
        state.repairWarranty = !!el.checked;
        return;
      }

      // ── Upgrades card: typed footage re-prices (debounced, focus kept);
      //    a star's reason changes no price, so it only updates the state ──
      if (action === 'upg-qty') {
        if (el.dataset.id) state.upg.qty[el.dataset.id] = String(el.value == null ? '' : el.value);
        scheduleResolve();
        return;
      }
      if (action === 'upg-reason') {
        var sid = el.dataset.id;
        if (sid && hasOwn(state.upg.stars, sid)) {
          state.upg.stars[sid] = String(el.value == null ? '' : el.value).slice(0, 140);
          upgPatchStarBadge(sid);
        }
        return;
      }

      if (action === 'own-price') {
        state.ownPrice = { key: el.dataset.id || '', amount: num(el.value) };
        scheduleResolve();
        return;
      }

      // ── Preconfirm per-item edits ──
      var tid = el.dataset.tid;
      var idx = Number(el.dataset.idx);
      if (!tid || !state.choices[tid] || !state.choices[tid][idx]) return;
      var ch = state.choices[tid][idx];

      if (action === 'item-include') {
        ch.included = !!el.checked;
        var row = el.closest('.jt-row');
        if (row) row.classList.toggle('off', !el.checked);
        var note = document.querySelector('[data-jt-extras="' + tid + '"]');
        if (note) note.textContent = extrasNote(tid);
        scheduleResolve();
      } else if (action === 'item-qty') {
        ch.qty = (el.value === '') ? null : num(el.value);
        ch.qtyTyped = ch.qty != null;
        scheduleResolve();
      } else if (action === 'item-price') {
        ch.unitPriceOverride = (el.value === '') ? null : num(el.value);
        scheduleResolve();
      } else if (action === 'item-brand') {
        var RSb = roofSys(), was = ch.brandCode;
        ch.brandCode = el.value || null;
        ch.planVent = false;
        // Another maker's shingle takes that maker's parts with it.
        if (RSb && RSb.isPlatform() && was !== ch.brandCode && takesRoofSystem(el.getAttribute('data-tid')) &&
            RSb.slotOf(ch.brandCode) === 'shingle' && RSb.makerOf(was) !== RSb.makerOf(ch.brandCode)) {
          var picked = ch.brandCode;
          applyRoofSystem(RSb.makerOf(picked), el.getAttribute('data-tid'));
          ch.brandCode = picked;
          paintModal();
        } else scheduleResolve();
      }
    } catch (e) {
      console.error('[job-templates-ui] input dispatch failed:', e);
    }
  }

  if (!window._NBD_JT_DELEGATE_BOUND) {
    window._NBD_JT_DELEGATE_BOUND = true;
    document.addEventListener('click', onDelegatedClick);
    // One handler wired to both events: text/number fields fire 'input',
    // selects/checkboxes fire 'change'. The handler is idempotent, so the
    // occasional double fire (checkboxes emit both) is harmless.
    document.addEventListener('input', onDelegatedInput);
    document.addEventListener('change', onDelegatedInput);
  }

  // ══════════════════════════════════════════════════════════════════════
  // Public API
  // ══════════════════════════════════════════════════════════════════════

  window.JobTemplatesUI = {
    render: render,
    reRender: reRender,
    openPicker: openPicker,
    openPickerForScope: openPickerForScope,
    openPreconfirm: openPreconfirm,
    quickPaper: quickPaper,
    closeModal: closeModal,
    // Exported for catalog-costs.js → JobTemplates.applyJtCostSeed(): when a
    // cold device's cost book lands AFTER the library has painted, every
    // cached price band was computed against an empty book and is wrong (an
    // empty band where there should be a range). Dropping the cache is what
    // makes the cards repaint at the tenant's real numbers.
    clearBandCache: clearBandCache,
    // Test hook (tests/estimate-rounding-line-2026-09-28.test.js).
    _totalsAdjustmentRow: totalsAdjustmentRow,
    // tests/roof-systems-2026-12-22.test.js: the resolve the screen is showing.
    _economyShingleProblem: economyShingleProblem,
    _resolved: resolveCurrent
  };

  // Globals Tranche 3 T3-C (2026-09-18): renderJobTemplatesLibrary is
  // registry-only (was a window alias of render). Its sole reader is
  // dashboard-actions.js goTo('job-templates'), which prefers
  // JobTemplatesUI.render() above and reads this entry only after the lazy
  // 'estimates' bundle has loaded.
  window.__NBD_CALL_REGISTRY = window.__NBD_CALL_REGISTRY || Object.create(null);
  Object.assign(window.__NBD_CALL_REGISTRY, { renderJobTemplatesLibrary: render });

})();
