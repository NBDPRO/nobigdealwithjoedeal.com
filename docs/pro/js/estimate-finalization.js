// ============================================================
// NBD Pro — Estimate Finalization / Output Formatters
//
// Takes a resolved estimate from EstimateLogic.resolveEstimate()
// and renders it in one of three formats:
//
//   1. INSURANCE SCOPE — Full Xactimate-style line-item scope
//      with OH/KY code references, reasoning text, photo flags,
//      and material/labor split. For adjuster negotiation.
//
//   2. RETAIL QUOTE — Clean per-tier summary with single grand
//      total, scope bullets, and signature block. For cash /
//      finance customers.
//
//   3. INTERNAL — All of the above plus margin calc, cost basis,
//      order quantities. Joe's eyes only.
//
// All three are self-contained HTML with inline CSS, safe to
// print, PDF-export, or embed in email.
//
// Exposes window.EstimateFinalization.
// ============================================================

(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  // ═════════════════════════════════════════════════════════
  // Shared helpers
  // ═════════════════════════════════════════════════════════

  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Customer-facing tier name (GBB audit, 2026-09-09). Internal good/better/
  // best keys never change — this is display-only for the retail-quote tier
  // cards a customer actually reads. Single source: estimate-config.js.
  function _tierLabel(key) {
    const cfg = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
    if (cfg && typeof cfg.tierLabel === 'function') return cfg.tierLabel(key).toUpperCase();
    return ({ economy: 'ECONOMY', good: 'STANDARD', better: 'PREFERRED', best: 'ELITE', beyond: 'BEYOND' })[key] || String(key).toUpperCase();
  }

  // Every tier, cheapest first (five since 2026-10-02). Read from the config;
  // the inline copy only serves a page that didn't load estimate-config.js.
  function _tierOrder() {
    const cfg = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
    if (cfg && Array.isArray(cfg.TIER_ORDER)) return cfg.TIER_ORDER.slice();
    return ['economy', 'good', 'better', 'best', 'beyond'];
  }

  // Tier-card subtitle: material differentiator + warranty phrase: the
  // package's WRITTEN labor years (Jo, 2026-10-06 — estimate-config
  // TIER_LABOR_YEARS; never "lifetime"); Beyond adds TAMKO's hail warranty.
  // The warranty half comes from TIER_DISPLAY when loaded.
  const _TIER_MATERIAL = {
    economy: 'Economy Architectural',
    good:    'Standard Materials',
    better:  'Upgraded Materials',
    best:    'Impact-Rated',
    beyond:  'TAMKO HailGuard'
  };
  function _tierCardSub(key, lines) {
    // Another company: its own warranty words, or none. NBD's labor years
    // printed on every company's cards (2026-12-26).
    const own = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
    if (own && typeof own.isPlatformTenant === 'function' && !own.isPlatformTenant()) {
      return [_TIER_MATERIAL[key] || 'Custom Scope', own.warrantyBlurbOverride(key)].filter(Boolean).join(' · ');
    }
    const cfg = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
    const disp = cfg && cfg.TIER_DISPLAY && cfg.TIER_DISPLAY[key];
    const w = disp ? disp.warranty : ({
      economy: { workmanshipYears: 1 },
      good:    { workmanshipYears: 5, systemPlus: true },
      better:  { workmanshipYears: 10, systemPlus: true },
      best:    { workmanshipYears: 20, systemPlus: true },
      beyond:  { workmanshipYears: 20, hailWarranty: true }
    })[key] || {};
    let warranty = (w.workmanshipYears ? w.workmanshipYears + '-Year Labor Warranty' : 'Labor Warranty per Package')
      + (w.hailWarranty ? ' + Hail Warranty' : '');
    // GAF System Plus is included on Standard/Preferred/Elite (2026-10-05) —
    // NBD's GAF certification, so the platform tenant only.
    const tr = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
    if (w.systemPlus && (!tr || typeof tr.isPlatformTenant !== 'function' || tr.isPlatformTenant())) {
      // On another maker's shingle: TAMKO Shield where the job carries it, else nothing.
      const rs = window.NBDRoofSystems;
      const other = rs && rs.shingleOf(lines) && rs.brandOf(lines) !== 'gaf';
      warranty += !other ? ' + GAF System Plus' : (rs.brandOf(lines) === 'tamko' && key !== 'good') ? ' + TAMKO Shield' : '';
    }
    return (_TIER_MATERIAL[key] || 'Custom Scope') + ' · ' + warranty;
  }

  // Job-type workmanship warranty of the estimate being formatted
  // (2026-09-25). A Job Template estimate edited in the V2 builder carries its
  // saved warrantyKind here (estimate-v2-ui.js _jobTypeFieldsOf), and its
  // warranty is its JOB TYPE's, not roofing's lifetime tier ladder. Returns the
  // plain-text sentence ('' = no workmanship warranty), or null when the
  // existing roofing wording applies: any non-template estimate, per-SQ, a
  // roofing template, or a page that did not load customer-estimate-rows.js.
  function jobWarrantyText(estimate) {
    const rows = (typeof window !== 'undefined') ? window.NBDCustomerEstimateRows : null;
    if (!rows || typeof rows.estimateWarranty !== 'function') return null;
    const w = rows.estimateWarranty(estimate);
    return (w && typeof w.text === 'string') ? w.text : null;
  }

  function fmtMoney(n, showZero) {
    const v = Number(n) || 0;
    if (v === 0 && !showZero) return '—';
    // −$51.40, never $-51.40 — the Roof Care Plan member line (2026-10-05)
    // is a negative row on the customer's paper.
    return (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // Whole dollars print as they always did ("$7,464"); an amount with cents
  // prints its cents ("$7,213.62"). Review of #1763 (2026-09-25): this
  // rounded to the dollar, which lost nothing while V2 totals were always
  // $25-rounded — but an upgraded Job Template estimate adds its upgrades
  // and their exact tax on top, so the Retail Quote's PROJECT TOTAL / Balance
  // printed $7,214 for a saved $7,213.62 that the proposal, contract,
  // portal and invoice all print to the cent.
  function fmtMoneyBig(n) {
    const c = Math.round((Number(n) || 0) * 100);
    const digits = (c % 100 === 0) ? 0 : 2;
    return '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  // ── Deposit plan for a quote (Kentucky hold, 2026-10-03) ────────────────
  // The lead this quote is for: meta.lead, else the linked lead
  // (meta.leadId / meta.customer.leadId) in the loaded pipeline. Its claim
  // number / carrier / jobType make a Kentucky job priced in cash or
  // per-square mode an insurance job for deposit-rule.js — the same test that
  // puts the KRS 367.624 notices on the contract — so the quote cannot ask
  // for a deposit at signing that KRS 367.626 forbids.
  function _quoteLead(meta) {
    if (meta && meta.lead && typeof meta.lead === 'object') return meta.lead;
    const c = (meta && meta.customer) || {};
    const id = (meta && meta.leadId) || c.leadId || null;
    if (!id || typeof window === 'undefined') return null;
    try {
      const cur = window._leadDoc;
      if (cur && cur.id === id) return cur;
      return (Array.isArray(window._leads) && window._leads.find((l) => l && l.id === id)) || null;
    } catch (_) { return null; }
  }
  function _isKyPlan(p) { return !!(p && (p.kyHold === true || p.rule === 'insurance-ky')); }
  // A stamped plan (the builder's) is printed as-is UNLESS the lead makes this
  // a Kentucky insurance job the stamp did not hold — e.g. stamped before the
  // claim was entered on the lead. Then the fresh, held plan wins.
  function _quoteDepositPlan(rule, estimate, meta, total, stamped) {
    const lead = _quoteLead(meta);
    // The address typed on the quote decides the state even with no lead linked
    // (Ohio's 10% limit, the Kentucky hold), as in the builder's own plan.
    const address = (meta.customer && meta.customer.address) || undefined;
    const fresh = rule ? rule.fromEstimate(estimate, { claim: meta.claim || null, total: total, lead: lead, address: address,
      specialOrder: meta.specialOrder, constructionLoan: meta.constructionLoan }) : null;
    if (stamped && !(lead && _isKyPlan(fresh) && !_isKyPlan(stamped))) return stamped;
    return fresh;
  }

  // A quantity label must never round a fraction to a whole number. This
  // printed 0 decimals for every unit except SQ / LF / SF, so a 1.5-hour
  // line went out to the homeowner AND the adjuster reading "2 HR — $127.50"
  // — $85/hr x 2 HR is $170, so the document contradicted its own arithmetic
  // and invited a scope challenge on a line that was priced correctly.
  //
  // SQ, LF and SF keep the two-decimal house format. Every other unit prints
  // whole when the quantity is whole, and to as many places as it takes (up
  // to two) when it is not.
  function fmtQty(qty, unit) {
    const v = Math.round((Number(qty) || 0) * 100) / 100;
    const area = (unit === 'SQ' || unit === 'LF' || unit === 'SF');
    const decimals = area ? 2 : (Number.isInteger(v) ? 0 : (Math.round(v * 10) / 10 === v ? 1 : 2));
    return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  // A bare 'YYYY-MM-DD' (what the V2 builder hands over) is a calendar day:
  // new Date('2026-12-22') is midnight UTC, still Dec 21 in the US, so build
  // it from its parts (close-board.js fmtDate does the same).
  function fmtDate(d) {
    const ymd = typeof d === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
    const date = ymd ? new Date(+ymd[1], +ymd[2] - 1, +ymd[3]) : (d ? new Date(d) : new Date());
    return date.toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric'
    });
  }

  // CRM-046 follow-up (2026-12-14): the terms state the valid-through date
  // the V2 builder computed (meta.estimate.validThrough, from
  // estimate-v2-ui.js _v2ValidThrough) instead of a fixed "30 days". A caller
  // that passes none keeps the old wording (fallback).
  function validityText(est, fallback) {
    const vt = est && est.validThrough;
    return (vt && typeof vt === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(vt.ymd || '')) && vt.label)
      ? 'valid through ' + escapeHtml(vt.label) : fallback;
  }

  // Photo Documentation block — shared by the customer-facing formats.
  // Renders the photos the rep selected onto the estimate (meta.photos,
  // [{id,url}]). Print-safe: photos keep their colors on paper and never
  // split across a page break. Empty selection → empty string (section
  // disappears entirely).
  function photoBlock(photos, accent) {
    if (!Array.isArray(photos) || !photos.length) return '';
    const acc = accent || '#BD5728';
    const cells = photos.map(p =>
      `<div style="break-inside:avoid;page-break-inside:avoid;">
        <img src="${escapeHtml(p.url)}" alt="Job site photo"
          style="width:100%;border-radius:8px;border:1px solid #d8dbe0;display:block;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
      </div>`).join('');
    return `
      <div style="margin:26px 0;break-inside:avoid-page;">
        <div style="font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;font-weight:800;
          text-transform:uppercase;letter-spacing:.1em;color:${escapeHtml(acc)};
          border-bottom:2px solid ${escapeHtml(acc)};padding-bottom:6px;margin-bottom:14px;">
          Photo Documentation
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;">
          ${cells}
        </div>
      </div>`;
  }

  // `state` is the house's: an Ohio or Kentucky scope cites that state's code
  // and no other. With no state read, no code section prints until it is known.
  function fmtCodeRefs(refs, state) {
    if (!refs || !Object.keys(refs).length) return '';
    const parts = [];
    if (refs.oh && state === 'OH') parts.push(`OH ${refs.oh}`);
    if (refs.ky && state === 'KY') parts.push(`KY ${refs.ky}`);
    if (refs.nrca) parts.push(`NRCA`);
    if (refs.ul)   parts.push(`UL ${refs.ul}`);
    if (refs.osha) parts.push(`OSHA ${refs.osha}`);
    return parts.join(' · ');
  }

  // Group line items by category for display
  function groupByCategory(lines) {
    const groups = {};
    lines.forEach(line => {
      const cat = line.category || 'other';
      groups[cat] = groups[cat] || [];
      groups[cat].push(line);
    });
    return groups;
  }

  // Category display order + labels
  const CAT_ORDER = [
    { key: 'labor',        label: 'Labor — Removal & Installation' },
    { key: 'roofing',      label: 'Roofing Materials' },
    { key: 'gutters',      label: 'Gutters & Drainage' },
    { key: 'exterior',     label: 'Exterior — Fascia & Soffit' },
    { key: 'code-upgrade', label: 'Code Upgrades' },
    { key: 'specialty',    label: 'Specialty Items' },
    { key: 'disposal',     label: 'Disposal' },
    { key: 'permits',      label: 'Permits & Inspection' },
    { key: 'protection',   label: 'Jobsite Protection' },
    { key: 'equipment',    label: 'Equipment & Staging' },
    { key: 'emergency',    label: 'Emergency Services' },
    { key: 'interior',     label: 'Interior Repair' },
    { key: 'warranty',     label: 'Warranty & Documentation' },
    { key: 'other',        label: 'Other' }
  ];
  const CAT_KEYS = new Set(CAT_ORDER.map(c => c.key));

  // Titleize a raw category key for display: 'code-upgrade' → 'Code Upgrade'.
  function titleizeCat(key) {
    return String(key || 'other').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  // Ordered category sections to render: every CAT_ORDER category that has
  // lines (in canonical order), THEN any line whose category isn't in
  // CAT_ORDER — a custom or future-catalog line — under a derived label. This
  // guarantees a scope table NEVER silently drops a line that still counts
  // toward the rolled-up total, so the visible line totals always reconcile to
  // RCV. For a normal estimate (all categories in CAT_ORDER) the leftover loop
  // adds nothing, so output is byte-identical.
  function categorySections(groups) {
    const sections = [];
    CAT_ORDER.forEach(catDef => {
      const lines = groups[catDef.key];
      if (lines && lines.length) sections.push({ key: catDef.key, label: catDef.label, lines: lines });
    });
    Object.keys(groups).forEach(key => {
      if (CAT_KEYS.has(key)) return;
      const lines = groups[key];
      if (lines && lines.length) sections.push({ key: key, label: titleizeCat(key), lines: lines });
    });
    return sections;
  }

  // Who signs an estimate for the company (2026-12-31): the signer, title and legal name
  // that its contract and change order print, from Company Profile. NBD signs "Jonathan
  // Deal, Managing Member, No Big Deal Solutions LLC". '' until another company has set
  // all three: its paper then keeps the line it had, and never NBD's.
  function signerLine() {
    let b = {};
    try { b = (typeof window._brand === 'function' && window._brand()) || {}; } catch (_) { b = {}; }
    const s = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const own = resolveBrand().isNbd ? ['Jonathan Deal', 'Managing Member', 'No Big Deal Solutions LLC'] : ['', '', ''];
    const parts = [s(b.signerName) || own[0], s(b.signerTitle) || own[1], s(b.entityName) || own[2]];
    return parts.every(Boolean) ? parts.join(', ') : '';
  }
  function _signerHtml(est, _b, company) {
    const line = signerLine();
    return line ? escapeHtml(line) : `${escapeHtml(est.preparedBy || _b.seal)}<br>
               ${escapeHtml(company.name)}`;
  }

  // ── Per-line RETAIL pricing for the Xactimate scope (B-8 / V2-6, Jo-approved
  //    2026-06-08). The line-item scope must show each line at its RETAIL price
  //    so the line totals sum to the pre-O&P retail and reconcile with the
  //    Financial Summary (Line Item Total → +O&P → +Tax → RCV). Material carries
  //    the shop markup (materialMarkupPct, default 25%); labor is shown as-is —
  //    its margin comes through O&P, matching the engine's rollup
  //    (retailBeforeOHP = materialCost×(1+markup) + laborCost). Falls back to
  //    qty × per-unit when the engine didn't pre-compute the *Total fields. ──
  function lineMatTotal(l) {
    return l.materialTotal != null ? Number(l.materialTotal) : (Number(l.quantity) || 0) * (Number(l.materialCostPerUnit) || 0);
  }
  function lineLabTotal(l) {
    return l.laborTotal != null ? Number(l.laborTotal) : (Number(l.quantity) || 0) * (Number(l.laborCostPerUnit) || 0);
  }
  // A row the engine did not price as cost plus markup: a fixed customer price
  // (catalog 'MAT DEL', $150 a job with O&P in it, so a $125 row at 10% + 10%).
  // The engine puts that row price on the line as retailTotal and builds the
  // Financial Summary on it, so the row has to print it. Cost plus markup put
  // $343.75 on that row and the scope stopped adding up to its Subtotal. This
  // reads the figures, not the fixedRetail flag: a reopened estimate replays
  // its saved rows, and they do not carry the flag. null = a cost-plus row.
  function lineRowPrice(l, markup) {
    const row = l.retailTotal != null ? Number(l.retailTotal) : NaN;
    const mat = lineMatTotal(l);
    const lab = lineLabTotal(l);
    if (!isFinite(row) || (mat === 0 && lab === 0)) return null;
    return Math.abs(row - (mat * (1 + markup) + lab)) >= 0.01 ? row : null;
  }
  function lineMatRetailPerUnit(l, markup) {
    const row = lineRowPrice(l, markup);
    const qty = Number(l.quantity) || 0;
    // Labor prints as-is beside it, so the material column holds the rest of the row price.
    if (row != null && qty > 0) return (row - lineLabTotal(l)) / qty;
    return (Number(l.materialCostPerUnit) || 0) * (1 + markup);
  }
  // Overhead and profit are the company's own figures (Joe, 2026-12-14). A homeowner's
  // itemized copy carries them in the line prices, as the PDF payload does, so the
  // lines still add up to the same Subtotal (2026-12-31). A flat price stays as typed.
  function _ohpInLines(estimate, markup) {
    const R = window.NBDCustomerEstimateRows;
    if (!R || !R.spreadCents) return null;   // cannot spread it: the caller keeps the two rows, so the page still adds up
    const c = (v) => Math.round((Number(v) || 0) * 100);
    const lines = estimate.lines || [], base = lines.map(l => c(lineRetailTotal(l, markup)));
    const open = lines.map((l, i) => i).filter(i => !isIncludedRow(lines[i], markup));
    const own = open.filter(i => !R.isFaceValueRow(lines[i]));
    const take = own.length ? own : open;
    const ohp = c(estimate.overhead) + c(estimate.profit), left = c(estimate.subtotal) - base.reduce((a, b) => a + b, 0);
    // The figures are rounded one by one, so the last cents come from the Subtotal.
    const spread = R.spreadCents(take.map(i => base[i]), Math.abs(left - ohp) <= lines.length + 2 ? left : ohp);
    const out = lines.slice();
    take.forEach((i, k) => { out[i] = Object.assign({}, lines[i], { retailTotal: spread[k] / 100, lineTotal: spread[k] / 100 }); });
    return Object.assign({}, estimate, { lines: out });
  }
  // A scope row included in a package price (a job template roof system, 2026-12-19): it has a cost, and its row
  // price is 0 because the package row carries it. It prints "Included", never a negative or empty price.
  function isIncludedRow(l, markup) {
    // The rep's own line typed at $0 ("Haul away"): included, not a missing price (2026-12-31).
    if (/^SVC CUSTOM-/.test(l.code || '') && Number(l.quantity) > 0 && lineRetailTotal(l, markup) === 0) return true;
    return lineRowPrice(l, markup) === 0 && (lineMatTotal(l) > 0 || lineLabTotal(l) > 0);
  }
  function lineRetailTotal(l, markup) {
    const row = lineRowPrice(l, markup);
    if (row != null) return row;
    const mat = lineMatTotal(l);
    const lab = lineLabTotal(l);
    // Pass-through / pre-priced line (e.g. the $75 aerial-measurement report, an
    // e-sign or permit upcharge): no material or labor cost basis, but a flat
    // lineTotal / unitPrice was set directly. Show it at FACE — markup and O&P
    // don't apply to a pass-through fee — and keep it in the Line Item Total so
    // the scope still sums to RCV. (getCurrentEstimate adds the same face amount
    // straight onto subtotal+total, so Line Item Total + O&P still == Subtotal.)
    if (mat === 0 && lab === 0) {
      if (Number(l.lineTotal) > 0) return Number(l.lineTotal);
      if (l.unitPrice != null) return (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0);
      // A package row (a job template's roof system, 2026-12-19): no cost of its
      // own and a lineTotal of 0; its price is the engine's row price.
      if (l.retailTotal != null) return Number(l.retailTotal) || 0;
      if (l.lineTotal != null) return 0;
    }
    return mat * (1 + markup) + lab;
  }
  // A line the estimate carries at nothing: quantity 0 and no price (a dumpster size the job does not use, step
  // flashing on a roof with no wall). The Itemized copy prints it with its "0 EA". The Customer Total copy names
  // the work with no quantity beside it, so a name alone would read as work included: it leaves this line out.
  function isZeroLine(l) {
    const q = l ? l.quantity : null;
    if (q == null || q === '' || Number(q) !== 0) return false;
    return !Number(l.retailTotal) && !Number(l.lineTotal) && !Number(l.total) && !Number(l.materialTotal) && !Number(l.laborTotal);
  }

  // ═════════════════════════════════════════════════════════
  // Per-tenant brand resolution (TenantContext — see company-profile.js)
  //
  // resolveBrand() returns { isNbd, accent, name, displayName, tagline,
  // phone, email, website, address, docPrefix, seal } for the active
  // tenant. For NBD (or no tenant loaded) every field resolves to the
  // EXACT literal this file shipped with, so NBD output stays
  // byte-identical. A non-NBD tenant gets its own brand values.
  //
  // The accent (#BD5728 for NBD) is the single color this file themes;
  // it is threaded into buildBaseCss() so the inline <style> picks up the
  // tenant's accent. NBD → '#BD5728' (byte-identical CSS text).
  // ═════════════════════════════════════════════════════════
  const NBD_ACCENT = '#BD5728';

  // Tenant doc-number prefix, from the same source the customer IDs use, so a
  // tenant's estimate numbers match their customer IDs instead of falling back
  // to 'NBD'. Returns '' if unavailable — callers must not substitute 'NBD'.
  function _tenantPrefix() {
    try {
      if (typeof window !== 'undefined' && typeof window._custIdPrefix === 'function') {
        const p = window._custIdPrefix();
        return (p && p !== 'NBD') ? p : '';
      }
    } catch (_) { /* fall through */ }
    return '';
  }

  function resolveBrand() {
    let b = {};
    try {
      b = (typeof window !== 'undefined' && window._brand) ? (window._brand() || {}) : {};
    } catch (_) { b = {}; }
    const isNbd = (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions';
    const colors  = b.colors  || {};
    const contact = b.contact || {};
    return {
      isNbd,
      // Accent: NBD keeps its exact lowercase literal; tenant uses its accent.
      accent:      isNbd ? NBD_ACCENT : (colors.accent || NBD_ACCENT),
      // Legal / display names (callers gate the NBD-specific header literal).
      name:        isNbd ? 'No Big Deal Home Solutions' : (b.legalName),
      displayName: isNbd ? 'No Big Deal' : (b.displayName || b.legalName || (b.notPlatform ? '' : 'No Big Deal')),
      tagline:     b.tagline || '',
      // Contact — only used when a caller falls back to brand contact.
      phone:       contact.phone   || '',
      email:       contact.email   || '',
      website:     contact.website || '',
      address:     contact.address || '',
      // Doc-number prefix + signature seal.
      //
      // The `|| 'NBD'` on the non-NBD arms defeated the isNbd gate immediately
      // above it: _resolveBrand() blanks an unset docPrefix/seal to '', so a
      // tenant who never reserved a prefix got 'NBD' back anyway. That is how a
      // Summit Ridge estimate ended up promising a "10-year NBD labor warranty"
      // under a header carrying Summit Ridge's own name — the document
      // contradicted itself.
      //
      // Fall back within the TENANT's own identity instead (same ladder
      // estimate-supplement.js:441 already uses), never to the platform owner's.
      // _custIdPrefix() already returns 'NBD' only for the platform tenant and
      // a derived/reserved prefix for everyone else — reuse it rather than
      // re-deriving, so document numbers match the customer IDs.
      // UNCHANGED, deliberately (2026-09-06). This is a pure function of the
      // brand it is handed, and estimate-render.test.js pins it: NBD→'NBD-',
      // Oaks→'OAK-'. A first attempt gated it on _companyProfileLoaded and
      // broke five of those assertions — the same mistake as the
      // document-generator work: the derivation is faithful, the *brand* was
      // stale. The fix lives at the async boundary instead, where
      // estimate-v2-ui.js awaits company-profile hydration before calling any
      // formatter (finalize / sendForSignature).
      docPrefix:   isNbd ? 'NBD' : (b.docPrefix || _tenantPrefix() || ''),
      seal:        isNbd ? 'NBD' : (b.seal || b.displayName || b.legalName || ''),
      // Pass the raw brand through for any caller that needs more.
      _raw: b
    };
  }

  // Render the brand header block for a CUSTOMER-FACING document.
  //
  // "PRO" is the name of the SaaS PRODUCT, not of the contracting company that
  // is quoting the work. It used to be appended here in BOTH branches — the
  // comment above this function claimed tenants dropped it, but the code never
  // did — so every tenant's estimates and insurance scopes went out reading
  // "<Their Company> PRO", putting the platform's name on their customer
  // paper. Homeowners and adjusters know the contractor, not the software.
  //
  // Now: the company's own name, and its logo when it has one. The logo is
  // optional by design — _brandLogoSrc() returns '' rather than a placeholder,
  // and a document with no logo is fine while a document wearing someone
  // else's logo is not.
  function brandHeaderHtml(brand) {
    const name = brand.isNbd
      ? 'No Big Deal Home Solutions'
      : escapeHtml(brand.displayName || brand.legalName || '');
    let logo = '';
    try {
      const src = (typeof window !== 'undefined' && window._brandLogoSrc)
        ? window._brandLogoSrc() : '';
      if (src) {
        logo = '<img class="brand-logo-img" src="' + escapeHtml(src) + '" alt="' +
               name + '"/>';
      }
    } catch (_) { /* a missing logo must never break the document */ }
    return logo + '<span class="brand-name">' + name + '</span>';
  }

  // Shared CSS for all outputs. `acc` is the brand accent color; for NBD
  // it is '#BD5728', so buildBaseCss('#BD5728') returns the EXACT string
  // this file shipped with (byte-identical). A tenant passes its accent.
  // (2026-09-25: plus the phone-preview @media block below, identical for
  // every tenant — it carries no accent.)
  function buildBaseCss(acc) {
    acc = acc || NBD_ACCENT;
    return `
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family: 'Lato','Segoe UI',Helvetica,Arial,sans-serif;
           color:#111; background:#fff; padding:36px;
           max-width:880px; margin:0 auto; line-height:1.4; }
    .hdr { display:flex; justify-content:space-between; align-items:flex-start;
           padding-bottom:22px; border-bottom:3px solid ${acc}; margin-bottom:28px; }
    .brand { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;
             font-size:24px; font-weight:800; text-transform:uppercase;
             letter-spacing:.03em; display:flex; align-items:center; gap:12px; }
    .brand-logo-img { display:block; width:150px; height:auto; flex-shrink:0; }
    .brand-name { line-height:1.15; }
    .brand .pro { color:${acc}; }
    .sub { font-size:13px; color:#666; margin-top:2px; }
    .badge { display:inline-block; font-size:9px; font-weight:700;
             letter-spacing:.18em; text-transform:uppercase; color:${acc};
             border:1px solid ${acc}; padding:3px 10px; border-radius:2px;
             margin-top:6px; }
    .doc-hdr { text-align:right; }
    .doc-title { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:28px;
                 font-weight:800; text-transform:uppercase; letter-spacing:.06em; }
    .doc-date { font-size:12px; color:#666; }
    .doc-total-lbl { font-size:9px; font-weight:700; letter-spacing:.15em;
                     text-transform:uppercase; color:${acc}; margin-top:12px; }
    .doc-total-val { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:38px;
                     font-weight:800; color:${acc}; line-height:1; }
    h2 { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:13px;
         font-weight:700; text-transform:uppercase; letter-spacing:.18em;
         margin:26px 0 12px; padding-bottom:4px; border-bottom:2px solid ${acc}; }
    h3 { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:11px;
         font-weight:700; text-transform:uppercase; letter-spacing:.12em;
         color:#555; margin:18px 0 8px; }
    .field-grid { display:grid; grid-template-columns:1fr 1fr; gap:18px;
                  margin-bottom:16px; }
    .field { font-size:12px; }
    .field label { display:block; font-size:9px; font-weight:700;
                   letter-spacing:.12em; text-transform:uppercase; color:#999; }
    .field .v { font-size:14px; font-weight:600; color:#111; }
    table { width:100%; border-collapse:collapse; margin:4px 0 14px; }
    thead tr { border-bottom:2px solid #111; background:#faf7f3; }
    th { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:10px;
         font-weight:700; text-transform:uppercase; letter-spacing:.08em;
         padding:8px 10px; text-align:left; color:#111; }
    td { padding:8px 10px; border-bottom:1px solid #eee; font-size:12px;
         vertical-align:top; }
    td.num { text-align:right; font-variant-numeric:tabular-nums; }
    td.code { color:${acc}; font-weight:700; font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;
              font-size:12px; }
    .reason { font-size:10px; color:#666; font-style:italic; margin-top:4px;
              padding-left:4px; border-left:2px solid ${acc}; }
    .code-refs { font-size:9px; color:#a0601f; font-weight:600; margin-top:3px;
                 letter-spacing:.04em; text-transform:uppercase; }
    .photo-req { display:inline-block; font-size:8px; font-weight:700;
                 color:#c53030; background:#fff5f5; padding:2px 6px;
                 border-radius:2px; letter-spacing:.08em; margin-left:6px; }
    .code-req { display:inline-block; font-size:8px; font-weight:700;
                color:#065f46; background:#ecfdf5; padding:2px 6px;
                border-radius:2px; letter-spacing:.08em; margin-left:6px; }
    .cat-hdr { background:#f8f4ef; padding:10px; border-left:4px solid ${acc};
               font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-weight:700;
               font-size:13px; text-transform:uppercase; letter-spacing:.1em;
               margin-top:20px; margin-bottom:0; }
    .cat-subtotal { background:#faf7f3; font-weight:700; }
    .grand-row td { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:16px;
                    font-weight:700; color:${acc}; border-top:3px solid #111;
                    background:#fff8f5; padding:12px 10px; }
    .footer { margin-top:40px; padding-top:16px; border-top:2px solid ${acc};
              font-size:10px; color:#555; }
    .terms { font-size:10px; color:#666; margin-top:16px; line-height:1.5; }
    .sig-block { display:grid; grid-template-columns:1fr 1fr; gap:30px;
                 margin-top:40px; page-break-inside:avoid; }
    .sig-line { border-top:1px solid #111; padding-top:6px; font-size:10px;
                color:#555; }
    /* Phone preview (phone audit 2026-09-25, estimate#7). These documents open
       in the in-app viewer's iframe, which on a phone is the phone's width —
       and nothing here was written for that: 36px body padding, fixed header
       widths (Code 100px, Line Total 90px, ...) and 6-7 columns. At 412px the
       Insurance Scope was 476px wide and the Internal view 522px, so LINE
       TOTAL / TOTAL and every category subtotal sat past the right edge, and
       panning to them hid the CODE column. Scoped three ways so the documents
       themselves are unchanged everywhere else: screen only (print and the
       server PDF render as before), <=600px only (desktop viewer as before),
       and html.nbd-est-doc only — the viewer's Download PDF copies just the
       BODY into the dashboard page for html2pdf, where this root class is
       absent, so a PDF saved from a phone keeps the letter-size layout too. */
    @media screen and (max-width:600px) {
      html.nbd-est-doc body { padding:16px 10px; }
      /* The brand block and the title/total block sit side by side; with the
         display faces missing (fallback font) that row alone ran 15-19px past
         a 360px screen. Let it wrap and scale the headline type down. */
      html.nbd-est-doc .hdr { flex-wrap:wrap; gap:10px 16px; }
      html.nbd-est-doc .brand { font-size:18px; }
      html.nbd-est-doc .brand-logo-img { width:110px; }
      html.nbd-est-doc .doc-title { font-size:20px; }
      html.nbd-est-doc .doc-total-val { font-size:28px; }
      html.nbd-est-doc th, html.nbd-est-doc td { padding:6px 3px; }
      html.nbd-est-doc th { font-size:8px; letter-spacing:.02em; width:auto !important; }
      html.nbd-est-doc td { font-size:11px; }
      /* Money cells never wrap, so the text cells must be able to: a five-
         figure line total on a 97-SQ job would otherwise push the 7-column
         Internal table past a 360px screen by a few px. Breaks mid-word only
         when the numbers leave no other way to fit. */
      html.nbd-est-doc td:not(.num) { overflow-wrap:anywhere; }
      html.nbd-est-doc td.code { font-size:10px; }
      html.nbd-est-doc .grand-row td { font-size:13px; padding:10px 4px; }
    }
    @page { margin:1.5cm; size:letter; }
    @media print { body { padding:20px; } }
  `;
  }

  // Back-compat: the public API still exposes BASE_CSS as the NBD string
  // (byte-identical to the original module const).
  const BASE_CSS = buildBaseCss(NBD_ACCENT);

  // ═════════════════════════════════════════════════════════
  // Scope standard blocks (Dec 9, 2026 — estimate template rebuild).
  // Pure data comes from estimate-scope-standard.js (window.NBDEstimateScope);
  // when that file is not loaded every block is '' and no scope block prints.
  // One change does not depend on that file: the Customer Total copy prints
  // Warranty before Payment Terms (it was the other way round), so it is not
  // byte-identical to the old Retail Quote even then.
  // ═════════════════════════════════════════════════════════

  function _scopeProfile() {
    try {
      return (typeof window._legal === 'function' ? window._legal() : window.NBD_COMPANY_PROFILE_DEFAULTS) || {};
    } catch (_) { return {}; }
  }

  // Is the signed-in company the NBD platform tenant? Asked of company-profile.js (_isNbdPlatformTenant: the
  // company key, never the brand). resolveBrand().isNbd is also true for any tenant that has not set a legal
  // name yet, so it cannot gate something that is NBD's alone. Unknown is false.
  function _isNbdPlatform() {
    try { return typeof window._isNbdPlatformTenant === 'function' && window._isNbdPlatformTenant() === true; } catch (_) { return false; }
  }

  // Classes for the scope-standard blocks, emitted with the blocks themselves (not
  // in buildBaseCss) so documents without them stay byte-identical, and with no
  // inline style attributes (the inline-style ratchet only goes down).
  function _scopeCss(acc) {
    return '<style>.scope-cover{margin:14px 0 6px;padding:12px 14px;background:#F6F7F8;border-left:4px solid ' + acc + ';}' +
      '.scope-cover .sc-line{font-size:14px;font-weight:700;}' +
      '.scope-cover .sc-total{font-size:12px;color:#4C4C4D;margin-top:2px;}' +
      '.scope-cover .sc-fine{font-size:10px;color:#4C4C4D;margin-top:8px;border-top:1px solid #DFE2E7;padding-top:6px;}' +
      '.scope-list{padding-left:18px;font-size:12px;line-height:1.5;}' +
      '.scope-note{font-size:12px;color:#4C4C4D;}</style>';
  }

  // What covers the roof on this estimate: 'shingle', 'other' (metal, a low-slope membrane, wood, tile, slate),
  // or null when no line says. Read from the roof-covering line itself, by its catalog subcategory: a live line
  // carries it, a reopened line is looked up by its code. A roof with any shingle line reads as shingle.
  function _roofCovering(estimate) {
    const cat = window.NBD_XACT_CATALOG, byCode = (cat && cat.byCode) || {};
    let shingle = false, other = false;
    ((estimate && estimate.lines) || []).forEach(l => {
      const sub = String((l && (l.subcategory || (byCode[l.code] && byCode[l.code].sub))) || '');
      if (/^shingles/.test(sub)) shingle = true;
      else if (/^(metal|low-slope|wood|tile|slate)$/.test(sub)) other = true;
    });
    return shingle ? 'shingle' : (other ? 'other' : null);
  }

  // Is this quote counted with no underlayment under the ice and water at the eaves and valleys? The engine's own rule
  // (iceUnderSq): NBD's new quotes, never one saved before, never a whole-deck membrane.
  function _iceAlone(estimate, m) {
    const EL = window.EstimateLogic;
    if (!EL || typeof EL.iceUnderSq !== 'function' || !m) return false;
    return EL.iceUnderSq((estimate && estimate.lines) || [], EL.buildContext(m), (l) => Number(l.quantity) || 0) > 0;
  }
  // Economy prices ice and water at the eaves and in the valleys only (resolveEstimate). Said so from counting rules 6 on:
  // a quote saved before keeps its sentence.
  function _eavesAndValleysOnly(estimate, m) {
    return !!(estimate && estimate.tier === 'economy' && m) && window.EstimateLogic.buildContext(m).qtyRules >= 6;
  }

  // The packages this quote shows side by side, in order. The selected one always prints, whatever Settings hides.
  function _packagesShown(estimate, tiers) {
    const TR = window.NBDTenantRules, priced = _tierOrder().filter(k => tiers[k]);
    const keep = tiers.recommended || priced.find(k => tiers[k].total === estimate.total) || null;
    return (TR && typeof TR.presentTiers === 'function') ? TR.presentTiers(priced, { keep: keep }) : priced;
  }
  // Economy offered beside other packages on one of NBD's new quotes: the packages, for a sentence that is true of each.
  function _packagesWithEconomy(estimate, meta) {
    const m = meta && meta.measurements, R = window.NBDRoofSystems;
    if (!meta || !meta.tiers || !m || !(R && R.isPlatform && R.isPlatform()) || window.EstimateLogic.buildContext(m).qtyRules < 6) return null;
    if (!_iceAlone(estimate, m) && estimate.tier !== 'beyond') return null;
    const keys = _packagesShown(estimate, meta.tiers);
    return keys.length > 1 && keys.indexOf('economy') !== -1 ? keys.map(k => ({ key: k, label: window.NBD_ESTIMATE_CONFIG.tierLabel(k) })) : null;
  }

  // Do the roof details (how the valleys are done, pipe boot and drip edge color) belong on this estimate? Only on a
  // shingle roof replacement: a shingle line, a per-square roof price or a roof template, never a repair, a gutter
  // job or another roof type. The builder shows its fields, and this file prints the lines, by this one answer.
  const SHINGLE_ROOF_TEMPLATE_RE = /^jt_fr_|^jt_sp_designer_shingle_full$/;
  function roofDetailsApply(estimate) {
    if (!estimate || estimate.workKind === 'repair' || _isNonRoofingJob(estimate)) return false;
    const covering = _roofCovering(estimate);
    if (covering !== null) return covering === 'shingle';
    return estimate.priceMode === 'per-sq' || (Array.isArray(estimate.sourceTemplates) && estimate.sourceTemplates.some(id => SHINGLE_ROOF_TEMPLATE_RE.test(String(id))));
  }

  // A job-template or repair estimate (it carries a job warranty) that is not a roof-replacement template.
  function _isNonRoofingJob(estimate) {
    if (jobWarrantyText(estimate) === null) return false;
    const R = window.NBDCustomerEstimateRows, src = (estimate && estimate.sourceTemplates) || [];
    return !(R && R.ROOFING_TEMPLATE_ID_RE && Array.isArray(src) && src.some(id => R.ROOFING_TEMPLATE_ID_RE.test(String(id))));
  }

  // The scope-standard CONTENT, as data. One source for the client HTML below and
  // for the server-PDF payload (estimate-v2-ui.js _buildEstimatePayload), so the
  // two cannot drift. null when it does not apply: the module is not loaded, or
  // this is a Job Template estimate (gutters, repair, inspection), which has its
  // own scope and warranty. Roofing estimates only.
  function scopeData(estimate, meta) {
    const D = _scopeDataOf(estimate, meta), R = window.NBDCustomerEstimateRows;
    // A house billed at the company's minimum squares says so under the total.
    if (D) D.minimumNote = (R && typeof R.minRoofNote === 'function') ? R.minRoofNote(estimate) : '';
    return D;
  }
  function _scopeDataOf(estimate, meta) {
    const S = window.NBDEstimateScope;
    if (!S) return null;
    // A job-template or repair estimate (it carries a job warranty): a roof-replacement template gets the full
    // standard; any other (repair, gutters, vents, inspection) gets the short block. Joe's decision 2026-12-09.
    if (_isNonRoofingJob(estimate)) {
      const R = window.NBDCustomerEstimateRows, c = (meta && meta.customer) || {};
      const nm = (R && typeof R.estimateName === 'function') ? R.estimateName(estimate) : '';
      return {
        oneLine: (nm && nm !== 'Estimate' ? nm : 'The work described in this estimate') + (c.address ? ' at ' + String(c.address).trim() : ''),
        subjectToConfirmation: S.SHORT_SUBJECT_TO_CONFIRMATION_TEXT,
        included: [],
        notIncluded: S.SHORT_NOT_INCLUDED.slice(),
        changeOrders: S.SHORT_CHANGE_ORDER_TEXT,
      };
    }
    const cp = _scopeProfile();
    const squares = S.squaresFromMeasurements(meta && meta.measurements);
    const customer = (meta && meta.customer) || {};
    // A metal, flat, wood, tile or slate roof gets the same block without the shingle sentences.
    const covering = _roofCovering(estimate);
    // "(measured)" only when a measurement report supplied the squares (the builder stamps the report's own area).
    const measured = S.isReportMeasured(meta && meta.measurements);
    return {
      oneLine: S.oneLineScope({ squares: squares, address: customer.address }),
      subjectToConfirmation: covering === 'other' ? S.NON_SHINGLE_SUBJECT_TO_CONFIRMATION_TEXT : S.SUBJECT_TO_CONFIRMATION_TEXT,
      included: S.resolveScopeLines(cp, { squares: squares, covering: covering, measured: measured, iceAlone: _iceAlone(estimate, meta && meta.measurements),
        eavesAndValleysOnly: _eavesAndValleysOnly(estimate, meta && meta.measurements), packages: _packagesWithEconomy(estimate, meta),
        // What the rep picked on this estimate (2026-12-28); nothing picked, no line.
        roofDetails: roofDetailsApply(estimate) ? (meta && meta.roofDetails) : null }).map(l => ({ label: l.label, text: l.text })),
      notIncluded: S.resolveNotIncluded(cp),
      changeOrders: S.changeOrderClause(cp),
    };
  }

  function _scopeBlocks(estimate, meta, acc) {
    const none = { cover: '', included: '', changeOrders: '', formNumber: '' };
    const D = scopeData(estimate, meta);
    if (!D) return none;
    const lines = D.included, notIncluded = D.notIncluded;
    const cover = _scopeCss(acc) + `
      <div class="scope-cover">
        <div class="sc-line">${escapeHtml(D.oneLine)}</div>
        <div class="sc-total">Customer Total: <strong>${fmtMoneyBig(estimate.total)}</strong></div>${D.minimumNote ? `
        <div class="sc-fine">${escapeHtml(D.minimumNote)}</div>` : ''}
        <div class="sc-fine">${escapeHtml(D.subjectToConfirmation)}</div>
      </div>`;
    const included = (lines.length || notIncluded.length) ? `
      ${lines.length ? `<h2>What Is Included</h2>
      <ul class="scope-list">
        ${lines.map(l => `<li><strong>${escapeHtml(l.label)}:</strong> ${escapeHtml(l.text)}</li>`).join('')}
      </ul>` : ''}
      ${notIncluded.length ? `<h2>What Is Not Included</h2>
      <ul class="scope-list">
        ${notIncluded.map(t => `<li>${escapeHtml(t)}</li>`).join('')}
      </ul>` : ''}` : '';
    // Form number: No Big Deal's own documents only (the registry is NBD's), and only once Jo has confirmed
    // the number order: stampFor() answers '' until form-numbers.js ORDER_CONFIRMED is on.
    const FN = window.NBDFormNumbers, fmLabel = (FN && resolveBrand().isNbd && _isNbdPlatform()) ? FN.stampFor('estimate_scope') : '';
    const changeOrders = `
      <h2>Change Orders</h2>
      <p class="scope-note">${escapeHtml(D.changeOrders)}</p>${fmLabel ? `
      <p class="scope-note">${escapeHtml(fmLabel)}</p>` : ''}`;
    return { cover: cover, included: included, changeOrders: changeOrders };
  }

  // The deposit plan of the job this estimate is for: the one the builder stamped, or the deposit rule's own for
  // the estimate and its linked lead. Both copies read this one answer: Payment Terms on Customer Total, the
  // insurance or cash wording on Itemized. Without the rule (not loaded) it is the stamp, or null.
  function _jobDepositPlan(estimate, meta) {
    const rule = (typeof window !== 'undefined') ? window.NBDDepositRule : null;
    return _quoteDepositPlan(rule, estimate, meta || {}, estimate.total, (meta && meta.depositPlan) || estimate.depositPlan || null);
  }

  // Is this estimate an insurance job? Its own mode (the builder's Insurance / Cash switch, same test as
  // deposit-rule.js isInsuranceMode), or the job's deposit plan holds it for Kentucky: deposit-rule.js also counts a
  // linked lead with a claim on file as insurance (the Kentucky hold, 2026-10-03). A Kentucky claim lead priced in
  // Cash is an insurance job for the wording of BOTH copies (Joe, 2026-12-15): Payment Terms already said nothing
  // is due at signing, and the Itemized copy is now an insurance scope. The wording follows the job; the price does
  // not. The estimate keeps its Cash price (tax, rounding, job minimum, per square).
  function _isInsuranceJob(estimate, meta) {
    if (String((estimate && estimate.mode) == null ? '' : estimate.mode).trim().toLowerCase() === 'insurance') return true;
    return _isKyPlan(_jobDepositPlan(estimate, meta));
  }

  // Insurance additions for the itemized copy of an insurance job (the caller checks the job, not a claim
  // field): the "repair estimate" wording, plus what the linked lead really has, its Damage Type and its roof
  // age. A fact the lead does not have prints no row.
  function _insuranceAdditionsBlock(meta) {
    const S = window.NBDEstimateScope;
    const lead = _quoteLead(meta) || {};
    const add = S ? S.insuranceAdditions({ damageType: lead.damageType, roofAge: lead.roofAge }) : null;
    if (!add) return '';
    return _scopeCss(NBD_ACCENT) + `
      <h2>${escapeHtml(add.title)}</h2>
      <p class="scope-note">${escapeHtml(add.intro)}</p>${add.rows.length ? `
      <div class="field-grid">
        ${add.rows.map(r => `<div class="field"><label>${escapeHtml(r.label)}</label><div class="v">${escapeHtml(r.value)}</div></div>`).join('')}
      </div>` : ''}`;
  }

  // ═════════════════════════════════════════════════════════
  // 1. INSURANCE SCOPE FORMATTER (and its claim version)
  // ═════════════════════════════════════════════════════════

  // The one line the claim version adds under "Scope of Work" (customer-facing;
  // documentation only: no packages, no upgrades, no payment terms).
  const CLAIM_VERSION_NOTE = 'Like-kind replacement scope: the work and materials to replace what is on the property now, with their quantities. Optional items are not included.';

  function formatClaimVersion(estimate, meta) {
    return formatInsuranceScope(estimate, meta, { claimVersion: true });
  }

  function formatInsuranceScope(estimate, meta, opts) {
    meta = meta || {};
    // Claim version (2026-12-17, game plan row 21): the like-kind replacement
    // scope only, for insurance documentation. It is this same document with
    // the agreement parts left off: no packages (it refuses a per-square
    // package price and any upgrade row; the builder prices it without them,
    // estimate-v2-ui.js claimVersionEstimate), no signatures. Every other
    // copy is unchanged when opts is absent.
    const claimVersion = !!(opts && opts.claimVersion);
    if (claimVersion) {
      if (estimate && estimate.priceMode === 'per-sq') {
        throw new Error('The claim version lists the like-kind scope, not a per-square package price. Price it by line item.');
      }
      if ((estimate && estimate.lines || []).some(l => l && l.upgrade === true)) {
        throw new Error('The claim version leaves upgrade rows out. Build it without the upgrades.');
      }
    }
    const customer = meta.customer || {};
    const claim    = meta.claim || {};
    const est      = meta.estimate || {};
    const _b   = resolveBrand();
    const _acc = _b.accent;
    const company  = meta.company || (_b.isNbd ? {
      name: 'No Big Deal Home Solutions',
      tagline: 'Roofing · Siding · Storm Restoration',
      phone: '(859) 420-7382',
      email: 'info@nobigdealwithjoedeal.com',
      address: '', // no public street address
      // No licence claim (Jo, 2026-10-05): NBD has no OH/KY registration
      // number behind it. Another company gets the neutral line.
      license: 'Fully insured'
    } : {
      name: _b.name,
      tagline: _b.tagline || 'Roofing · Siding · Storm Restoration',
      phone: _b.phone,
      email: _b.email,
      address: _b.address,
      license: 'Insured'
    });

    // The Itemized copy is made for every estimate (Joe, 2026-12-09). Only an insurance job is titled and worded
    // as an insurance scope. A cash job gets the same lines and the same math under plain estimate wording: no
    // claim box, no RCV, no deductible, even when the linked lead left claim details in the builder. The one
    // exception is the job the deposit rule holds for Kentucky (a claim lead): see _isInsuranceJob.
    const insurance = _isInsuranceJob(estimate, meta);
    // A per-square price is the price of the package. The lines are the work it takes, not what the price is
    // built from, so line prices and an overhead and profit ladder cannot add up to it. That copy lists every
    // line with its quantity and prices the job once: Subtotal, tax, rounding, total.
    const byPackage = estimate.priceMode === 'per-sq';
    // The Overhead and Profit rows are for an insurance scope (2026-12-31). A homeowner's copy carries them in the
    // line prices, and an estimate of flat prices only has none: it printed "Overhead (10%)" beside a dash.
    const hasOhp = estimate.overhead != null || estimate.profit != null;
    let ohpCarried = !insurance && !claimVersion;
    if (!insurance && !claimVersion && !byPackage && (Number(estimate.overhead) || 0) + (Number(estimate.profit) || 0) > 0) {
      const carried = _ohpInLines(estimate, Number(estimate.materialMarkupPct != null ? estimate.materialMarkupPct : 0.25));
      ohpCarried = !!carried;
      estimate = carried || estimate;
    }
    const groups = groupByCategory(estimate.lines || []);
    // No forced Overhead & Profit line (2026-12-17): an estimate that carries
    // its O&P in the line prices (ohpInPrices), or a company whose overhead
    // and profit rates are both 0%, prints no Overhead / Profit rows, no
    // "(before O&P)" and no "calculated at" sentence. Every other estimate
    // prints them exactly as before (an unset rate still reads 10%).
    const _ohPct = Number(estimate.overheadPct ?? 0.10), _prPct = Number(estimate.profitPct ?? 0.10);
    const showOhp = !ohpCarried && hasOhp && !byPackage && estimate.ohpInPrices !== true && !(_ohPct === 0 && _prPct === 0);
    // The quantities on this copy are order quantities. Say what was measured and what the waste factor adds.
    const _S = window.NBDEstimateScope;
    const qtyNote = (_S && _S.itemizedQuantityNote) ? _S.itemizedQuantityNote({ squares: _S.squaresFromMeasurements(meta.measurements), measured: _S.isReportMeasured(meta.measurements),
      laborMeasured: insurance && _S.laborOnMeasured(estimate.lines, meta.measurements),
      waste: (estimate.context && estimate.context.waste) || (meta.measurements && meta.measurements.waste) }) : '';

    // Header block
    const header = `
      <div class="hdr">
        <div>
          <div class="brand">${brandHeaderHtml(_b)}</div>
          <div class="sub">${escapeHtml(company.tagline)}</div>
          <div class="badge">${claimVersion ? 'Like-Kind Replacement Scope' : (insurance ? 'Insurance Restoration Scope' : 'Itemized Estimate')}</div>
        </div>
        <div class="doc-hdr">
          <div class="doc-title">${claimVersion ? 'Claim Version' : (insurance ? 'Insurance Scope' : 'Estimate')}</div>
          <div class="doc-date">${fmtDate(est.date)}</div>
          <div class="doc-date">Estimate #${escapeHtml(est.number || (_b.docPrefix ? _b.docPrefix + '-' : '') + Date.now())}</div>
          ${est.revision ? `<div class="doc-date">Revision ${escapeHtml(est.revision)}</div>` : ''}
          <div class="doc-total-lbl">${insurance ? 'Scope Total (RCV)' : 'Estimate Total'}</div>
          <div class="doc-total-val">${fmtMoneyBig(estimate.total)}</div>
        </div>
      </div>
    `;

    // Claim & property info
    const claimBlock = !insurance ? `
      <h2>Property & Customer</h2>
      <div class="field-grid">
        <div class="field"><label>Customer</label><div class="v">${escapeHtml(customer.name || '—')}</div></div>
        <div class="field"><label>Property Address</label><div class="v">${escapeHtml(customer.address || '—')}</div></div>
        <div class="field"><label>Prepared By</label><div class="v">${escapeHtml(est.preparedBy || (_b.isNbd ? 'Joe Deal — NBD' : _b.seal))}</div></div>
      </div>
    ` : `
      <h2>Claim Information</h2>
      <div class="field-grid">
        <div class="field"><label>Insured</label><div class="v">${escapeHtml(customer.name || '—')}</div></div>
        <div class="field"><label>Property Address</label><div class="v">${escapeHtml(customer.address || '—')}</div></div>
        <div class="field"><label>Carrier</label><div class="v">${escapeHtml(claim.carrier || '—')}</div></div>
        <div class="field"><label>Claim Number</label><div class="v">${escapeHtml(claim.number || '—')}</div></div>
        <div class="field"><label>Adjuster</label><div class="v">${escapeHtml(claim.adjuster || '—')}</div></div>
        <div class="field"><label>Date of Loss</label><div class="v">${escapeHtml(/^\d{4}-\d{2}-\d{2}$/.test(claim.dateOfLoss) ? fmtDate(claim.dateOfLoss) : claim.dateOfLoss || '—')}</div></div>
        <div class="field"><label>Deductible</label><div class="v">${claim.deductible ? fmtMoneyBig(claim.deductible) : '—'}</div></div>
        <div class="field"><label>Scope Prepared By</label><div class="v">${escapeHtml(est.preparedBy || (_b.isNbd ? 'Joe Deal — NBD' : _b.seal))}</div></div>
      </div>
    `;

    // Build scope tables grouped by category. Lines are priced at RETAIL
    // (B-8): material × (1+markup), labor as-is, so category subtotals sum to
    // the pre-O&P retail (scopeGrand) shown as "Line Item Total" below — which
    // reconciles with the Financial Summary's O&P → RCV ladder.
    const markup = Number(estimate.materialMarkupPct != null ? estimate.materialMarkupPct : 0.25);
    let scopeTables = '';
    let scopeGrand = 0;
    const J = window.NBDJurisdiction;
    const houseState = (J && J.stateFromAddress && J.stateFromAddress(customer.address)) || '';
    const inKentucky = houseState === 'KY';
    // The eave ice & water items say Ohio's code requires them. Kentucky's does
    // not (Formal Interpretation 2021-1), so any scope but an Ohio one says what
    // the item is.
    const reasonOf = (line) => (houseState !== 'OH' && /^Required at the eaves by Ohio's residential code/.test(line.reason || ''))
      ? 'Ice and water shield at the eaves and valleys.' : line.reason;
    categorySections(groups).forEach(catDef => {
      const lines = catDef.lines;

      let catSubtotal = 0;
      const rows = lines.map(line => {
        catSubtotal += lineRetailTotal(line, markup);
        const reason = line.reason
          ? `<div class="reason">${escapeHtml(reasonOf(line))}</div>`
          : '';
        // Per-line rep note (V2 builder overrides.note → line.repNote).
        // Distinct styling from the catalog reason so the adjuster can
        // tell the field observation from the boilerplate justification.
        // On an insurance scope the note reaches the insurer, so it passes the
        // claim-wording filter first (2026-12-29). No filter, no paper.
        let noteText = String(line.repNote || '');
        if (insurance && noteText.trim()) {
          const CW = window.NBDClaimWording;
          if (!CW || typeof CW.cleanPaperText !== 'function') throw new Error('Claim-wording filter not loaded; insurance scope not generated');
          noteText = CW.cleanPaperText(noteText, 'the note on ' + (line.name || 'a line'));
        }
        const repNote = noteText
          ? `<div style="font-size:10px;color:#92400e;background:#fffbeb;border-left:2px solid #f59e0b;padding:3px 6px;margin-top:3px;">📝 ${escapeHtml(noteText)}</div>`
          : '';
        const codeRefs = fmtCodeRefs(line.codeRefs, houseState);
        const codeRefsHtml = codeRefs
          ? `<div class="code-refs">${escapeHtml(codeRefs)}</div>`
          : '';
        const photoFlag = line.requiresPhoto
          ? `<span class="photo-req">PHOTO REQ</span>`
          : '';
        const codeFlag = (line.codeRefs && (houseState === 'OH' || houseState === 'KY') && line.codeRefs[inKentucky ? 'ky' : 'oh'] && /required/i.test(line.reason || ''))
          ? `<span class="code-req">CODE</span>`
          : '';

        return `
          <tr>
            <td class="code">${escapeHtml(line.code || '')}</td>
            <td>
              <strong>${escapeHtml(line.name || '')}</strong>${codeFlag}${photoFlag}
              ${reason}
              ${repNote}
              ${codeRefsHtml}
            </td>
            <td class="num">${fmtQty(line.quantity, line.unit)} ${escapeHtml(line.unit || '')}</td>${byPackage ? '' : isIncludedRow(line, markup) ? `
            <td class="num">—</td>
            <td class="num">—</td>
            <td class="num"><strong>Included</strong></td>` : `
            <td class="num">${fmtMoney(lineMatRetailPerUnit(line, markup))}</td>
            <td class="num">${fmtMoney(line.laborCostPerUnit)}</td>
            <td class="num"><strong>${fmtMoney(lineRetailTotal(line, markup))}</strong></td>`}
          </tr>
        `;
      }).join('');

      scopeGrand += catSubtotal;
      scopeTables += `
        <div class="cat-hdr">${escapeHtml(catDef.label)}</div>
        <table>
          <thead>
            <tr>
              <th style="width:100px;">Code</th>
              <th>Description</th>
              <th class="num" style="width:70px;">Qty</th>${byPackage ? '' : `
              <th class="num" style="width:75px;">Material</th>
              <th class="num" style="width:75px;">Labor</th>
              <th class="num" style="width:90px;">Line Total</th>`}
            </tr>
          </thead>
          <tbody>
            ${rows}${byPackage ? '' : `
            <tr class="cat-subtotal">
              <td></td>
              <td><strong>${escapeHtml(catDef.label)} Subtotal</strong></td>
              <td colspan="3"></td>
              <td class="num"><strong>${fmtMoney(catSubtotal)}</strong></td>
            </tr>`}
          </tbody>
        </table>
      `;
    });

    // Grand "Line Item Total" — the sum of every category subtotal (retail,
    // pre-O&P). This is the anchor the Financial Summary's O&P ladder builds on,
    // so the visible scope always adds up to the RCV.
    if (!byPackage) scopeTables += `
      <table>
        <tbody>
          <tr class="cat-subtotal grand-row">
            <td></td>
            <td><strong>${showOhp ? 'Line Item Total (before O&amp;P)' : 'Line Item Total'}</strong></td>
            <td colspan="3"></td>
            <td class="num"><strong>${fmtMoney(scopeGrand)}</strong></td>
          </tr>
        </tbody>
      </table>
    `;

    // Financial summary
    const ohp = (estimate.overhead || 0) + (estimate.profit || 0);
    const acv = claim.acv || null;
    const rcv = estimate.total;
    const depreciation = claim.recoverableDepreciation || null;
    const deductible = claim.deductible || 0;

    // Line items are shown at RETAIL, so they sum to scopeGrand (= the engine's
    // retailBeforeOHP). The summary then layers O&P → Subtotal → Tax → RCV on
    // top, so a reader who adds the scope lines lands exactly on Line Item Total
    // and can follow the math to RCV. (B-8: replaces the old Material/Labor
    // aggregate rows, which showed retailed material yet didn't match the
    // cost-basis line totals.)
    // Add-ons accepted online are priced on their own, before the tax and rounding below.
    const _R = window.NBDCustomerEstimateRows;
    const _added = byPackage && _R && typeof _R.packageAddOns === 'function' ? _R.packageAddOns(estimate) : null;
    const summaryRows = byPackage ? (_added ? [
      [_added.name + (_added.taxed ? ' (before sales tax)' : ''), fmtMoney((Math.round((Number(estimate.subtotal) || 0) * 100) - _added.cents) / 100)]
    ].concat(_added.items.map(i => [i.desc, fmtMoney(i.cents / 100)])) : []).concat([
      ['Subtotal', fmtMoney(estimate.subtotal)]
    ]) : showOhp ? [
      ['Line Item Total (before O&P)', fmtMoney(scopeGrand)],
      ['Overhead (' + Math.round((estimate.overheadPct ?? 0.10) * 100) + '%)', fmtMoney(estimate.overhead)],
      ['Profit (' + Math.round((estimate.profitPct ?? 0.10) * 100) + '%)', fmtMoney(estimate.profit)],
      ['Subtotal', fmtMoney(estimate.subtotal)]
    ] : [
      ['Line Item Total', fmtMoney(scopeGrand)],
      ['Subtotal', fmtMoney(estimate.subtotal)]
    ];
    if (estimate.taxRate && estimate.taxRate > 0) {
      summaryRows.push(['Sales Tax (' + (estimate.taxRate * 100).toFixed(2) + '%)', fmtMoney(estimate.tax)]);
    }
    // RCV is Subtotal + Tax rounded to the nearest $25 (either way), then
    // lifted to the shop minimum. Show that difference so Subtotal → RCV
    // reads as an honest ladder instead of an unexplained jump.
    // In cents from the printed (cent-rounded) figures, so the rows foot as shown.
    const adj = (Math.round((Number(rcv) || 0) * 100) - Math.round((Number(estimate.subtotal) || 0) * 100) - Math.round((Number(estimate.tax) || 0) * 100)) / 100;
    if (adj) {
      const label = (estimate.minJobApplied && adj > 0) ? 'Minimum Job Charge Adjustment' : 'Rounding';
      summaryRows.push([label, (adj < 0 ? '−' : '') + fmtMoney(Math.abs(adj))]);
    }
    summaryRows.push([insurance ? 'REPLACEMENT COST VALUE (RCV)' : 'ESTIMATE TOTAL', fmtMoneyBig(rcv), 'grand']);
    if (insurance && acv) {
      summaryRows.push(['Actual Cash Value (ACV)', fmtMoneyBig(acv)]);
      summaryRows.push(['Recoverable Depreciation', fmtMoneyBig(depreciation || (rcv - acv))]);
    }
    // A loss smaller than the deductible is not a negative claim, it is NO
    // claim. rcv - deductible printed raw put "NET CLAIM ($1,300.00)" on
    // paper going to a homeowner and an adjuster, which reads as though the
    // carrier is owed money. Floor it at zero and say plainly what happened —
    // the RCV above is still the price, the homeowner just pays all of it.
    if (insurance && deductible) {
      const netClaim = Math.max(0, rcv - deductible);
      summaryRows.push(['Less: Deductible', '(' + fmtMoneyBig(deductible) + ')']);
      summaryRows.push(['NET CLAIM', fmtMoneyBig(netClaim), 'grand']);
      if (rcv <= deductible) {
        summaryRows.push([
          'This loss falls below the ' + fmtMoney(deductible) + ' deductible, so there is no recoverable claim. ' +
          'The Replacement Cost Value above is the price of the work, payable by the homeowner.',
          '', 'note'
        ]);
      }
    }

    const summaryTable = `
      <h2>Financial Summary</h2>
      <table>
        <tbody>
          ${summaryRows.map(r => {
            if (r[2] === 'note') {
              return `<tr><td colspan="6" style="font-size:11px;line-height:1.45;color:#4C4C4D;font-style:italic;">${escapeHtml(r[0])}</td></tr>`;
            }
            const cls = r[2] === 'grand' ? 'grand-row' : '';
            return `<tr class="${cls}"><td colspan="5"><strong>${escapeHtml(r[0])}</strong></td><td class="num"><strong>${r[1]}</strong></td></tr>`;
          }).join('')}
        </tbody>
      </table>
    `;

    // Code-required items summary (if any)
    // Only lines the house's own state has a section for.
    const codeRequired = (estimate.lines || []).filter(l => l.codeRefs && Object.keys(l.codeRefs).length &&
      (houseState === 'OH' ? l.codeRefs.oh : inKentucky && l.codeRefs.ky));
    const codeSummary = codeRequired.length ? `
      <h2>Building Code Justification Summary</h2>
      <table>
        <thead><tr><th style="width:120px;">Code Ref</th><th>Item</th><th>Basis</th></tr></thead>
        <tbody>
          ${codeRequired.map(l => `
            <tr>
              <td class="code">${escapeHtml(fmtCodeRefs(l.codeRefs, houseState))}</td>
              <td>${escapeHtml(l.name || '')}</td>
              <td style="font-size:10px;color:#555;">${escapeHtml(reasonOf(l) || '')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    ` : '';

    // Photo documentation items
    const photoItems = (estimate.lines || []).filter(l => l.requiresPhoto);
    const photoSummary = photoItems.length ? `
      <h2>Photo Documentation Required</h2>
      <p style="font-size:11px;color:#555;margin-bottom:10px;">The following scope items require photographic documentation per code${insurance ? ' or adjuster review' : ''}:</p>
      <ul style="font-size:11px;color:#555;margin-left:20px;">
        ${photoItems.map(l => `<li>${escapeHtml(l.name || '')} — ${escapeHtml(fmtCodeRefs(l.codeRefs, houseState) || 'documentation')}</li>`).join('')}
      </ul>
    ` : '';

    // Footer / signatures / terms. The claim version is documentation, not an
    // agreement: no signature block.
    const signatures = claimVersion ? '' : `
      <h2>Signatures</h2>
      <div class="sig-block">
        <div>
          <div style="height:40px;"></div>
          <div class="sig-line">Contractor — ${_signerHtml(est, _b, company)}<br>
               Date: ${fmtDate(est.date)}</div>
        </div>
        <div>
          <div style="height:40px;"></div>
          <div class="sig-line">${insurance ? 'Insured' : 'Customer'} / Property Owner<br>
               ${escapeHtml(customer.name || '')}<br>
               Date: ____________________</div>
        </div>
      </div>
`;
    // The terms name the house's own code. Ohio houses fall under the Residential
    // Code (RCO), commercial work under the Building Code (OBC). A line saved
    // before 2026-12-26 says "OBC R...", so its paper keeps the sentence it had.
    const ohCites = (re) => (estimate.lines || []).some(l => re.test((l.codeRefs && l.codeRefs.oh) || ''));
    const codeTerms = inKentucky ? 'Code-required items cite the Kentucky Residential Code (KRC) where applicable.'
      : houseState !== 'OH' ? ''
      : ohCites(/^OBC R/) ? `Code-required items cite Ohio Residential Code (OBC), Kentucky Residential Code (KRC),
        and International Residential Code (IRC) where applicable.`
      : ohCites(/^OBC \d/) ? (ohCites(/^RCO /)
        ? 'Code-required items cite the Residential Code of Ohio (RCO) and the Ohio Building Code (OBC) where applicable.'
        : 'Code-required items cite the Ohio Building Code (OBC) where applicable.')
      : 'Code-required items cite the Residential Code of Ohio (RCO) where applicable.';
    const footer = `${signatures}
      <div class="terms">
        ${!insurance ? `<strong>Estimate Terms:</strong> This estimate is dated ${fmtDate(est.date)} and is ${validityText(est, 'valid for 30 days')}.
        Items required by building code cite the code that applies.` : `<strong>Scope Terms:</strong> This scope of work is prepared based on damage
        observed on ${fmtDate(est.inspectionDate || est.date)} and is ${validityText(est, 'valid for 30 days')}.
        ${_b.isNbd
          ? `All line items reference industry-standard pricing (RSMeans / Xactimate equivalent)
        for the Cincinnati / Northern Kentucky market.
        ${codeTerms}`
          : `All line items reference industry-standard pricing (RSMeans / Xactimate equivalent)
        for the local market.
        Code-required items cite applicable state and local residential codes and the
        International Residential Code (IRC) where applicable.`}`}
        ${!showOhp ? '' : `Overhead and profit calculated at ${Math.round((estimate.overheadPct ?? 0.10) * 100)}% +
        ${Math.round((estimate.profitPct ?? 0.10) * 100)}% per industry standard.`}
      </div>

      <div class="footer">
        <div style="display:flex;justify-content:space-between;">
          <span>${escapeHtml(company.name)} · ${escapeHtml(company.phone)} · ${escapeHtml(company.email)}</span>
          <span>${fmtDate(est.date)}</span>
        </div>
      </div>
    `;

    const html = `<!DOCTYPE html>
<html class="nbd-est-doc"><head><meta charset="UTF-8">
<title>${claimVersion ? 'Claim Version' : (insurance ? 'Insurance Scope' : 'Itemized Estimate')} — ${escapeHtml(customer.name || _b.seal)} — ${fmtDate(est.date)}</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>${buildBaseCss(_acc)}</style>
</head><body>
${header}
${claimBlock}
${insurance ? _insuranceAdditionsBlock(meta) : ''}
<h2>Scope of Work</h2>${(byPackage || qtyNote || claimVersion) ? _scopeCss(_acc) : ''}${claimVersion ? `
<p class="scope-note">${escapeHtml(CLAIM_VERSION_NOTE)}</p>` : ''}${byPackage ? `
<p class="scope-note">This job is priced by the package, at one price per square of roof. The lines below are the work and materials it includes, with their quantities. The price is in the summary that follows.</p>` : ''}${qtyNote ? `
<p class="scope-note">${escapeHtml(qtyNote)}</p>` : ''}
${scopeTables}
${summaryTable}
${codeSummary}
${photoSummary}
${photoBlock(meta.photos, _acc)}
${footer}
</body></html>`;

    return {
      format: claimVersion ? 'claim-version' : 'insurance-scope',
      // What to call this copy on screen and in the file name.
      title: claimVersion ? 'Claim Version' : (insurance ? 'Insurance Scope' : 'Itemized Estimate'),
      html,
      lineCount: (estimate.lines || []).length,
      codeRefCount: codeRequired.length,
      photoReqCount: photoItems.length,
      total: estimate.total,
      rcv: estimate.total,
      acv: acv,
      deductible: deductible,
      netClaim: deductible ? Math.max(0, rcv - deductible) : rcv,
      belowDeductible: !!(deductible && rcv <= deductible)
    };
  }

  // ═════════════════════════════════════════════════════════
  // 2. RETAIL QUOTE FORMATTER
  // ═════════════════════════════════════════════════════════

  // "Option 1 or Option 2" on a quote (2026-12-26). Each option with the whole
  // total it makes, so the no-line-prices copy stays that way; beside package
  // cards, where each package has its own total, the difference instead. null
  // when there is nothing to choose, so every other quote prints as it did.
  // The itemized insurance copy never calls this.
  function optionLabel(o) { return o.label || 'Option ' + o.n; }
  // The picked option's words are under Your Options, so the scope list above
  // points there instead of printing a long description twice (2026-12-31).
  function scopeLineName(estimate, name) {
    const list = estimate && Array.isArray(estimate.quoteOptions) ? estimate.quoteOptions : [];
    const on = list.length > 1 && list.find(o => o && o.picked);
    return on && name === optionLabel(on) + ': ' + on.name ? optionLabel(on) + ' (described under Your Options)' : (name || '');
  }
  function optionRows(estimate, withPackages) {
    const list = estimate && Array.isArray(estimate.quoteOptions) ? estimate.quoteOptions : [];
    const on = list.find(o => o && o.picked);
    if (!on || list.length < 2) return null;
    const abs = (c) => fmtMoneyBig(Math.abs(c) / 100);
    // Beside package cards each option is a difference, and each card says its own deposit.
    const terms = (o) => (!withPackages && o.terms) || '', own = !withPackages && list.some(o => o.warranty);
    return {
      note: 'This estimate is priced with ' + optionLabel(on) + '. If you want another option, tell us before you sign and we will send an updated estimate.'
        + (list.every(terms) || own ? ' The ' + [list.every(terms) ? 'payment terms' : '', own ? 'warranty' : ''].filter(Boolean).join(' and ') + ' below ' + (list.every(terms) ? 'are' : 'is') + ' for ' + optionLabel(on) + '. Each option above has its own.' : ''),
      rows: list.map(o => ({
        name: optionLabel(o) + ': ' + o.name,
        terms: terms(o),
        warranty: own && o.warranty ? 'Warranty: ' + o.warranty : '',
        value: !withPackages ? 'Total ' + abs(o.totalCents)
          : o.picked ? 'In this estimate' : o.diffCents === 0 ? 'Same price' : abs(o.diffCents) + (o.diffCents > 0 ? ' more' : ' less'),
        picked: !!o.picked,
        // Beside package cards the value already says "In this estimate".
        tag: !!o.picked && !withPackages
      }))
    };
  }
  function _optionsHtml(estimate, withPackages) {
    const o = optionRows(estimate, withPackages);
    if (!o) return '';
    return `
      <h2>Your Options</h2>
      <table>
        <tbody>
          ${o.rows.map(r => `
          <tr>
            <td>${r.picked ? '<strong>' + escapeHtml(r.name) + '</strong>' + (r.tag ? ' (in this estimate)' : '') : escapeHtml(r.name)}${r.terms ? `<div class="opt-terms">${escapeHtml(r.terms)}</div>` : ''}${r.warranty ? `<div class="opt-terms">${escapeHtml(r.warranty)}</div>` : ''}</td>
            <td class="num opt-total"><strong>${escapeHtml(r.value)}</strong></td>
          </tr>`).join('')}
        </tbody>
      </table>
      <style>.opt-total{white-space:nowrap;}.opt-terms{font-size:12px;color:#444;margin-top:4px;}.opt-note{font-size:12px;color:#444;margin-top:8px;}</style><p class="opt-note">${escapeHtml(o.note)}</p>
    `;
  }

  // The cover note a person approved for this estimate (2026-12-29); no note, no bytes. Never on an insurance job.
  function _coverNoteHtml(estimate, meta) {
    const note = String((meta && meta.coverNote) || '').trim();
    return note && !_isInsuranceJob(estimate, meta) ? `
<style>.cover-note{font-size:14px;line-height:1.6;color:#333;margin:16px 0;overflow-wrap:anywhere;}</style><p class="cover-note">${escapeHtml(note)}</p>` : '';
  }

  // Add-ons the homeowner accepted online with a per-square package (2026-12-29):
  // the package at its own price, each add-on and the add-ons' tax, adding up to
  // the total. null (nothing prints) on every other estimate.
  const PACKAGE_PRICE_NOTE = 'The package prices above include the upgrades listed here, and the breakdown below shows the package, each upgrade, and the sales tax on the upgrades.';
  function packagePriceRows(estimate) {
    const R = window.NBDCustomerEstimateRows;
    const p = R && typeof R.packageAddOns === 'function' ? R.packageAddOns(estimate) : null;
    return p ? R.packageRows(p).map(r => ({ name: r.desc, value: fmtMoneyBig(r.total) })) : null;
  }
  function _packagePriceHtml(estimate, withPackages) {
    const rows = packagePriceRows(estimate);
    return rows ? `
      <h2>Your Price</h2>${withPackages ? `
      <p>${escapeHtml(PACKAGE_PRICE_NOTE)}</p>` : ''}
      <table>
        <tbody>
          ${rows.map(r => `
          <tr>
            <td>${escapeHtml(r.name)}</td>
            <td class="num"><strong>${escapeHtml(r.value)}</strong></td>
          </tr>`).join('')}
          <tr class="grand-row">
            <td><strong>PROJECT TOTAL</strong></td>
            <td class="num"><strong>${fmtMoneyBig(estimate.total)}</strong></td>
          </tr>
        </tbody>
      </table>
    ` : '';
  }

  // The lines with the numbers the rep chose to show (meta.customerLines, estimate-line-view.js). A number that is
  // off is not in the rows, so its column is not here either. '' when no line carries a number: the list of names
  // below is that paper.
  function lineTableHtml(picked, estimate) {
    if (!picked || !picked.numbers) return '';
    const s = picked.show, col = (on, v) => on ? `<td class="num">${escapeHtml(v || '')}</td>` : '';
    const amt = picked.amounts;
    return `
      <table class="line-pick">
        <thead><tr><th>Work included</th>${s.qty ? '<th class="num">Qty</th>' : ''}${s.unit ? '<th class="num">Unit Price</th>' : ''}${amt ? '<th class="num">Amount</th>' : ''}</tr></thead>
        <tbody>
          ${picked.rows.map(r => `
          <tr${r.k === 'line' ? '' : ' class="cat-subtotal"'}>
            <td>${escapeHtml(scopeLineName(estimate, r.desc))}${r.note ? `<div class="reason">${escapeHtml(r.note)}</div>` : ''}</td>${col(s.qty, r.qty)}${col(s.unit, r.rate)}${col(amt, r.amount)}
          </tr>`).join('')}
        </tbody>
      </table>
      <style>.line-pick th.num{text-align:right;}</style>`;
  }

  function formatRetailQuote(estimate, meta) {
    meta = meta || {};
    const customer = meta.customer || {};
    const est      = meta.estimate || {};
    const _b   = resolveBrand();
    const _acc = _b.accent;
    const company  = meta.company || (_b.isNbd ? {
      name: 'No Big Deal Home Solutions',
      tagline: 'Contractor-Built · Contractor-Priced',
      phone: '(859) 420-7382',
      email: 'info@nobigdealwithjoedeal.com',
      address: '' // no public street address
    } : {
      name: _b.name,
      tagline: _b.tagline || 'Contractor-Built · Contractor-Priced',
      phone: _b.phone,
      email: _b.email,
      address: _b.address
    });
    const tiers = meta.tiers || null;  // Optional: { good, better, best } per-tier totals
    const _scope = _scopeBlocks(estimate, meta, _acc);
    const _fmEstimate = (window.NBDFormNumbers && _b.isNbd && _isNbdPlatform()) ? window.NBDFormNumbers.stampFor('proposal') : '';

    // Bullet-style scope summary (by category, no prices)
    const groups = groupByCategory(estimate.lines || []);
    const bullets = [];
    categorySections(groups).forEach(catDef => {
      const lines = catDef.lines;
      // Deduplicate by name
      const seen = new Set();
      lines.forEach(l => {
        if (!l.name || seen.has(l.name) || isZeroLine(l)) return;
        seen.add(l.name);
        bullets.push({ cat: catDef.label, name: scopeLineName(estimate, l.name), note: l.repNote || '' });
      });
    });
    // Two narrow columns suit product names, not the rep's own sentences.
    const scopeCols = bullets.some(b => b.name.length > 90) ? '1fr' : '1fr 1fr';

    const bulletHtml = bullets.map(b =>
      `<li><span style="font-size:10px;color:#999;text-transform:uppercase;letter-spacing:.1em;">${escapeHtml(b.cat)}</span><br>
           <strong>${escapeHtml(b.name)}</strong>${b.note ? `<br><span style="font-size:10px;color:#92400e;font-style:italic;">📝 ${escapeHtml(b.note)}</span>` : ''}</li>`
    ).join('');

    // Tier card HTML (if tiers passed)
    let tierCards = '';
    if (tiers) {
      // GBB audit, 2026-09-09: "Impact + 20yr Warranty" was one of eight
      // independent warranty-duration schemes found live at once; the other
      // two subs didn't even state a duration. Each tier states its written
      // labor years (estimate-config.js TIER_DISPLAY) — the material
      // differentiator half matches TIER_RATES' own comments there.
      // Five tiers since 2026-10-02: every tier in TIER_ORDER that the data
      // carries gets a card; Economy says 1-year labor, Beyond says HailGuard.
      // The grid wraps (auto-fit) so five cards print 3 + 2 on a letter page
      // instead of squeezing five big prices into one row.
      // "As low as" line: the company's own switch, partner and APR (estimate-scope-standard.js monthlyLine), off by default.
      const _fin = window.NBDEstimateScope && typeof window.NBDEstimateScope.monthlyLine === 'function' ? window.NBDEstimateScope : null;
      const _finPay = (total) => financeFor(total, estimate, meta);
      const _tierColors = { economy: '#57534e', good: '#6b7280', better: '#3b82f6', best: _acc, beyond: '#7c3aed' };
      // Then the company's proposal order / package choice (2026-12-16, Joe;
      // tenant-rules.js presentTiers). The selected package always prints —
      // the Payment Terms below are its terms. Prices are untouched.
      const _TRp = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
      const _keepTier = tiers.recommended || _tierOrder().find(k => tiers[k] && tiers[k].total === estimate.total) || null;
      const _shownKeys = (_TRp && typeof _TRp.presentTiers === 'function')
        ? _TRp.presentTiers(_tierOrder().filter(k => tiers[k]), { keep: _keepTier }) : _tierOrder();
      const tierDefs = _shownKeys.map(key => ({
        key,
        label: _tierLabel(key),
        // Economy's shingle is unnamed, so it says nothing about the other cards.
        sub: _tierCardSub(key, estimate.tier === 'economy' ? null : estimate.lines),
        color: _tierColors[key] || '#6b7280'
      }));
      tierCards = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px;margin:24px 0;">
          ${tierDefs.map(t => {
            const tierEst = tiers[t.key];
            if (!tierEst) return '';
            // Highlight by tier KEY when the builder marked the selected tier
            // (per-SQ estimates set tiers.recommended = the rep's chosen tier).
            // V2-2 fix: float-equality of a per-SQ tier total against the
            // line-item estimate.total could never match, so the badge never fired.
            const selected = tiers.recommended ? (t.key === tiers.recommended) : (tierEst.total === estimate.total);
            // Each card states its own deposit (deposit-rule.js, 2026-09-25):
            // the Payment Terms below are the SELECTED tier's, so without this
            // a homeowner comparing tiers read one tier's deposit under all.
            const _tr = (typeof window !== 'undefined') ? window.NBDDepositRule : null;
            const _stamped = meta.depositPlan || estimate.depositPlan || null;
            // The stamp is the plan the Payment Terms print, for the tier they are for.
            const _tierStamp = (_stamped && _stamped.totalCents === Math.round(Number(tierEst.total) * 100)) ? _stamped : null;
            const _tp = (_tierStamp || Number(tierEst.total) > 0)
              ? _quoteDepositPlan(_tr, estimate, meta, Number(tierEst.total), _tierStamp) : null;
            const tierDep = (_tp && _tp.totalCents > 0)
              ? `<div class="tier-deposit" style="font-size:11px;color:#555;margin-top:8px;">${escapeHtml(_tp.label)}: ${escapeHtml(_tp.valueText)}</div>` : '';
            return `
              <div style="border:${selected ? '3' : '1'}px solid ${t.color};
                          border-radius:8px; padding:20px; text-align:center;
                          background:${selected ? '#fff8f5' : '#fff'};
                          ${selected ? 'box-shadow:0 4px 12px color-mix(in srgb, var(--orange) 15%, transparent);' : ''}">
                <div style="font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;
                            font-weight:700;letter-spacing:.2em;color:${t.color};">
                  ${escapeHtml(t.label)}
                </div>
                <div style="font-size:11px;color:#666;margin-top:2px;">${escapeHtml(t.sub)}</div>
                <div style="font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:36px;
                            font-weight:800;color:${t.color};margin-top:12px;line-height:1;">
                  ${fmtMoneyBig(tierEst.total)}
                </div>
                ${tierDep}
                ${_fin ? (() => { const fl = _finPay(tierEst.total); return fl ? `<div class="tier-pay">${escapeHtml(fl)}</div>` : ''; })() : ''}
                ${selected ? `<div style="font-size:9px;font-weight:700;letter-spacing:.15em;
                                          text-transform:uppercase;color:${t.color};margin-top:8px;">
                              ✓ Selected</div>` : ''}
              </div>
            `;
          }).join('')}
        </div>
        ${(_fin && tierDefs.some(t => tiers[t.key] && _finPay(tiers[t.key].total))) ? `<style>.tier-pay{font-size:11px;color:#555;margin-top:8px;}.tier-pay-note{font-size:10px;color:#666;margin:-12px 0 16px;}</style><p class="tier-pay-note">${escapeHtml(_fin.monthlyNote(_scopeProfile()))}</p>` : ''}
      `;
    }

    // Payment terms — deposit-rule.js (2026-09-25), the one answer every quote,
    // contract, invoice and portal view prints. The V2 builder hands over the
    // plan it already stamped (estimate.depositPlan: live claim fields, the
    // all-in total); anything else is computed from the estimate + meta.claim.
    // This block used to fall back to its own 50/50 split, which is how the
    // on-screen quote and the server PDF ("25%") came to disagree.
    const depositPlan = _jobDepositPlan(estimate, meta);
    const deposit = depositPlan ? depositPlan.depositCents / 100 : null;
    const balance = depositPlan ? depositPlan.balanceCents / 100 : null;
    const _planOk = !!(depositPlan && depositPlan.totalCents > 0);
    const depositTerms = _packagePriceHtml(estimate, !!tiers) + `
      <h2>Payment Terms</h2>
      <table>
        <tbody>
          ${_planOk ? depositPlan.rows.map(r => `
          <tr>
            <td><strong>${escapeHtml(r.label)} — ${escapeHtml(r.due)}</strong></td>
            <td class="num"><strong>${r.amountCents != null ? fmtMoneyBig(r.amountCents / 100) : escapeHtml(r.amountText)}</strong></td>
          </tr>`).join('') : ''}
          <tr class="grand-row">
            <td><strong>PROJECT TOTAL</strong></td>
            <td class="num"><strong>${fmtMoneyBig(estimate.total)}</strong></td>
          </tr>
        </tbody>
      </table>
      ${_planOk && depositPlan.summary ? `<p class="deposit-terms" style="font-size:12px;color:#444;margin-top:8px;">${escapeHtml(depositPlan.summary)}</p>` : ''}${_totalPayHtml(tiers ? '' : financeFor(estimate.total, estimate, meta))}
    `;

    // Warranty blurb. A Job Template estimate's workmanship warranty is set by
    // its job type (review 2026-09-25): this blurb promised a LIFETIME labor
    // warranty and "Better/Best tier upgrades" on template gutter, repair and
    // inspection quotes, and it is the only warranty text their V2 Retail /
    // Single Quote prints. Job type → its sentence, or no Workmanship line at
    // all when the job carries none; no tier sentence either way (no tier
    // applies). Roofing and every other estimate print exactly what they did.
    const _jobW = jobWarrantyText(estimate);
    const warranty = (_jobW === null) ? `
      <h2>Warranty</h2>
      <p style="font-size:12px;color:#444;">
        <strong>Materials:</strong> Manufacturer warranty per product (see scope details).<br>
        ${_b.isNbd ? `<strong>NBD Pledge:</strong> Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate.<br>
        <strong>Workmanship:</strong> Written labor warranty by package — 1 to 20 years; length and transferability are listed on each option above.<br>` : `<strong>Workmanship:</strong> Workmanship warranty terms as stated in your written agreement.<br>`}
        <strong>System Warranty:</strong> Available with ${escapeHtml(((estimate.lines || []).find(l => /warranty/i.test(l.name)) || {}).name || 'Better/Best tier upgrades')}.
      </p>
    ` : `
      <h2>Warranty</h2>
      <p style="font-size:12px;color:#444;">
        <strong>Materials:</strong> Manufacturer warranty per product (see scope details).${_jobW ? `<br>
        <strong>Workmanship:</strong> ${escapeHtml(_jobW)}` : ''}
      </p>
    `;

    const header = `
      <div class="hdr">
        <div>
          <div class="brand">${brandHeaderHtml(_b)}</div>
          <div class="sub">${escapeHtml(company.tagline)}</div>
          <div class="badge">Project Estimate</div>
        </div>
        <div class="doc-hdr">
          <div class="doc-title">Estimate</div>
          <div class="doc-date">${fmtDate(est.date)}</div>
          <div class="doc-date">Estimate #${escapeHtml(est.number || (_b.docPrefix ? _b.docPrefix + '-' : '') + Date.now())}</div>
          <div class="doc-total-lbl">Your Investment</div>
          <div class="doc-total-val">${fmtMoneyBig(estimate.total)}</div>
        </div>
      </div>
    `;

    const propertyBlock = `
      <h2>Property & Customer</h2>
      <div class="field-grid">
        <div class="field"><label>Customer</label><div class="v">${escapeHtml(customer.name || '—')}</div></div>
        <div class="field"><label>Property Address</label><div class="v">${escapeHtml(customer.address || '—')}</div></div>
        <div class="field"><label>Phone</label><div class="v">${escapeHtml(customer.phone || '—')}</div></div>
        <div class="field"><label>Email</label><div class="v">${escapeHtml(customer.email || '—')}</div></div>
      </div>
    `;

    // Scope summary (bulleted, no prices shown)
    const scopeBlock = `
      <h2>Scope of Work Included</h2>
      <p style="font-size:11px;color:#666;margin-bottom:12px;">
        This estimate includes everything listed below — no hidden charges.
      </p>
      ${lineTableHtml(meta.customerLines, estimate) || `<ul style="list-style:none;padding:0;display:grid;grid-template-columns:${scopeCols};gap:10px;">
        ${bulletHtml}
      </ul>`}
    ` + _optionsHtml(estimate, !!tiers);

    const footer = `
      <h2>Acceptance</h2>
      <div class="sig-block">
        <div>
          <div style="height:40px;"></div>
          <div class="sig-line">Customer Signature<br>
               ${escapeHtml(customer.name || '')}<br>
               Date: ____________________</div>
        </div>
        <div>
          <div style="height:40px;"></div>
          <div class="sig-line">Contractor — ${_signerHtml(est, _b, company)}<br>
               Date: ${fmtDate(est.date)}</div>
        </div>
      </div>

      <div class="terms">
        <strong>Terms:</strong> This estimate is ${validityText(est, 'valid for 30 days from the date above')}.
        Scope is based on visible conditions; hidden damage (rot, structural issues) may
        incur additional charges with prior authorization. Permits included where required.
        Warranty effective upon final payment.
      </div>

      <div class="footer">
        <div style="display:flex;justify-content:space-between;">
          <span>${escapeHtml(company.name)} · ${escapeHtml(company.phone)}</span>
          <span>${escapeHtml(company.email)}${company.address ? ' · ' + escapeHtml(company.address) : ''}</span>
        </div>${_fmEstimate ? `
        <div>${escapeHtml(_fmEstimate)}</div>` : ''}
      </div>
    `;

    const html = `<!DOCTYPE html>
<html class="nbd-est-doc"><head><meta charset="UTF-8">
<title>Estimate — ${escapeHtml(customer.name || _b.seal)} — ${fmtDate(est.date)}</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>${buildBaseCss(_acc)}</style>
</head><body>
${header}${_coverNoteHtml(estimate, meta)}
${_scope.cover}
${propertyBlock}
${tierCards}
${scopeBlock}
${photoBlock(meta.photos, _acc)}
${_scope.included}
${warranty}
${depositTerms}
${_scope.changeOrders}
${footer}
</body></html>`;

    return {
      format: 'retail-quote',
      html,
      lineCount: (estimate.lines || []).length,
      scopeItemCount: bullets.length,
      total: estimate.total,
      deposit: deposit,
      balance: balance,
      depositPlan: depositPlan
    };
  }

  // ═════════════════════════════════════════════════════════
  // 3. INTERNAL VIEW FORMATTER (Joe's eyes only)
  // ═════════════════════════════════════════════════════════

  // The Internal View's margin (2026-11-17): measured before sales tax on the
  // price the customer pays, and labelled against the company's floor when one
  // is set (js/margin-floor.js). Without that file it is the builder's own
  // figure, as before. { money, pct, note }: nulls mean "no margin to show".
  function _ivMargin(estimate) {
    const MF = (typeof window !== 'undefined') ? window.NBDMarginFloor : null;
    const i = (estimate && estimate.internal) || {};
    if (!MF) return { money: i.margin == null ? null : i.margin, pct: i.marginPct == null ? null : i.marginPct, note: '' };
    const v = MF.view(estimate);
    if (!v.known) return { money: null, pct: null, note: '' };
    return { money: v.marginCents / 100, pct: v.marginPct, note: 'Before sales tax' + (v.text ? ' · ' + v.text : '') };
  }

  function formatInternalView(estimate, meta) {
    meta = meta || {};
    const customer = meta.customer || {};
    const est      = meta.estimate || {};
    const _b   = resolveBrand();
    const _acc = _b.accent;

    // Order quantities (if LumaNails or other packaging)
    let orderLines = '';
    if (window.EstimateLogic && window.EstimateLogic.convertToOrderingUnit) {
      const orders = [];
      (estimate.lines || []).forEach(line => {
        // Look up original catalog item for packaging info
        const cat = window.NBD_XACT_CATALOG;
        if (!cat) return;
        const orig = cat.find(line.code);
        if (orig && orig.packaging) {
          const converted = window.EstimateLogic.convertToOrderingUnit(orig, line.quantity);
          if (converted.converted) {
            orders.push({
              line: line.name,
              sellQty: line.quantity,
              sellUnit: line.unit,
              orderQty: converted.qty,
              orderUnit: converted.unit,
              orderCost: converted.totalCost
            });
          }
        }
      });
      if (orders.length) {
        orderLines = `
          <h2>Purchase Order Quantities</h2>
          <table>
            <thead><tr><th>Item</th><th class="num">Scope Qty</th><th class="num">Order Qty</th><th class="num">Order Cost</th></tr></thead>
            <tbody>
              ${orders.map(o => `
                <tr>
                  <td>${escapeHtml(o.line)}</td>
                  <td class="num">${fmtQty(o.sellQty, o.sellUnit)} ${escapeHtml(o.sellUnit)}</td>
                  <td class="num"><strong>${o.orderQty} ${escapeHtml(o.orderUnit)}</strong></td>
                  <td class="num">${o.orderCost ? fmtMoneyBig(o.orderCost) : '—'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    }

    const html = `<!DOCTYPE html>
<html class="nbd-est-doc"><head><meta charset="UTF-8">
<title>Internal Estimate View — ${escapeHtml(customer.name || _b.seal)}</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>${buildBaseCss(_acc)}
.internal-banner { background:#c53030; color:#fff; padding:10px 16px; font-size:11px;
                    font-weight:700; letter-spacing:.15em; text-transform:uppercase;
                    text-align:center; margin-bottom:20px; border-radius:4px; }
.margin-card { background:#ecfdf5; border:2px solid #065f46; border-radius:8px;
               padding:16px; text-align:center; }
.margin-big { font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif; font-size:32px;
              font-weight:800; color:#065f46; }
.cost-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin:12px 0; }
.cost-card { background:#f8f4ef; padding:12px; border-radius:4px; text-align:center; }
.cost-card .lbl { font-size:9px; color:#666; text-transform:uppercase; letter-spacing:.1em; }
.cost-card .val { font-size:18px; font-weight:700; color:#111; margin-top:4px; }
/* Phone preview (2026-09-25, estimate#7): four cost cards across overflowed a
   360px viewer; two per row fit. Same html.nbd-est-doc scoping as the base. */
@media screen and (max-width:600px) {
  html.nbd-est-doc .cost-grid { grid-template-columns:repeat(2,1fr); }
}
</style>
</head><body>
<div class="internal-banner">🔒 INTERNAL VIEW — NOT FOR CUSTOMER — ${_b.isNbd ? "Joe's Eyes Only" : 'Internal Use Only'}</div>

<div class="hdr">
  <div>
    <div class="brand">${brandHeaderHtml(_b)}</div>
    <div class="sub">Internal Cost / Margin Breakdown</div>
  </div>
  <div class="doc-hdr">
    <div class="doc-date">${fmtDate(est.date)}</div>
    <div class="doc-date">${escapeHtml(customer.name || '')}</div>
  </div>
</div>

<h2>Margin Analysis</h2>
<div class="cost-grid">
  <div class="cost-card">
    <div class="lbl">Customer Total</div>
    <div class="val">${fmtMoneyBig(estimate.total)}</div>
  </div>
  <div class="cost-card">
    <div class="lbl">Hard Cost (Material + Labor)</div>
    <div class="val">${fmtMoneyBig(estimate.hardCost)}</div>
  </div>
  <div class="cost-card">
    <div class="lbl">OH + Profit</div>
    <div class="val">${fmtMoneyBig((estimate.overhead || 0) + (estimate.profit || 0) + (Number(estimate.ohpInPricesAmount) || 0))}</div>
  </div>
  <div class="cost-card">
    <div class="lbl">Net Margin</div>
    <div class="val" style="color:#065f46;">${_ivMargin(estimate).money == null ? '—' : fmtMoneyBig(_ivMargin(estimate).money)}</div>
  </div>
</div>

<div class="margin-card" style="margin-top:16px;">
  <div style="font-size:10px;color:#065f46;text-transform:uppercase;letter-spacing:.15em;font-weight:700;">
    MARGIN PERCENTAGE
  </div>
  <!-- null marginPct = no tenant cost basis configured (EBv2 ships zeros;
       real costs are tenant data, set in Estimate Settings) -->
  <div class="margin-big">${_ivMargin(estimate).pct == null ? (estimate.internal.marginPct == null ? '— set cost basis in Settings' : '— a line has no cost') : _ivMargin(estimate).pct.toFixed(1) + '%'}</div>
  ${_ivMargin(estimate).note ? '<div class="lbl">' + escapeHtml(_ivMargin(estimate).note) + '</div>' : ''}
</div>

<h2>Cost Breakdown</h2>
<div class="cost-grid">
  <div class="cost-card">
    <div class="lbl">Raw Material Cost</div>
    <div class="val">${fmtMoneyBig(estimate.internal && estimate.internal.materialCost != null ? estimate.internal.materialCost : estimate.materialCost)}</div>
  </div>
  <div class="cost-card">
    <div class="lbl">Material Retail (+markup)</div>
    <div class="val">${fmtMoneyBig(estimate.materialRetail)}</div>
  </div>
  <div class="cost-card">
    <div class="lbl">Labor Cost</div>
    <div class="val">${fmtMoneyBig(estimate.laborCost)}</div>
  </div>
  <div class="cost-card">
    <div class="lbl">Hard Cost</div>
    <div class="val">${fmtMoneyBig(estimate.hardCost)}</div>
  </div>
</div>

${orderLines}

<h2>Resolved Line Items (with sources)</h2>
<table>
  <thead>
    <tr>
      <th style="width:90px;">Code</th>
      <th>Item</th>
      <th class="num" style="width:60px;">Qty</th>
      <th class="num" style="width:70px;">Mat $/u</th>
      <th class="num" style="width:70px;">Lab $/u</th>
      <th class="num" style="width:80px;">Total</th>
      <th style="width:100px;font-size:9px;">Source</th>
    </tr>
  </thead>
  <tbody>
    ${(estimate.lines || []).map(l => `
      <tr>
        <td class="code">${escapeHtml(l.code || '')}</td>
        <td>${escapeHtml(l.name || '')}</td>
        <td class="num">${fmtQty(l.quantity, l.unit)} ${escapeHtml(l.unit || '')}</td>
        <td class="num">${fmtMoney(l.buyCostPerUnit != null ? l.buyCostPerUnit : l.materialCostPerUnit)}</td>
        <td class="num">${fmtMoney(l.laborCostPerUnit)}</td>
        <td class="num"><strong>${fmtMoney(l.buyCostPerUnit != null ? l.quantity * (l.buyCostPerUnit + l.laborCostPerUnit) : l.lineTotal)}</strong></td>
        <td style="font-size:8px;color:#666;">
          M: ${escapeHtml((l.matSource || 'n/a').substring(0, 20))}<br>
          L: ${escapeHtml((l.labSource || 'n/a').substring(0, 20))}
        </td>
      </tr>
    `).join('')}
  </tbody>
</table>

<div class="footer">
  <strong>Min job applied:</strong> ${estimate.minJobApplied
    ? ('YES (' + fmtMoney(estimate.minJobCharge || estimate.total) + ' floor)')
    : 'No'} ·
  <strong>Tax rate:</strong> ${((estimate.taxRate || 0) * 100).toFixed(2)}% ·
  <strong>Tier:</strong> ${escapeHtml(estimate.tier || 'n/a')} ·
  <strong>Mode:</strong> ${escapeHtml(estimate.mode || 'n/a')}
</div>
</body></html>`;

    return {
      format: 'internal-view',
      html,
      margin: estimate.internal.margin,
      marginPct: estimate.internal.marginPct,
      total: estimate.total
    };
  }

  // Single-number quote = the retail quote WITHOUT the Good/Better/Best cards.
  // formatRetailQuote renders the tier cards only when meta.tiers is present, so we
  // strip it: same layout + "Your Investment" = the selected per-SQ tier total
  // (set in getCurrentEstimate), no comparison. finalize() already omits meta.tiers
  // for single-quote, so this is belt-and-suspenders.
  function formatSingleQuote(estimate, meta) {
    // One number and the work by name: the picks for each line do not apply here.
    const metaNoTiers = Object.assign({}, meta || {}, { tiers: null, customerLines: null });
    const out = formatRetailQuote(estimate, metaNoTiers);
    return Object.assign({}, out, { format: 'single-quote' });
  }

  // ═════════════════════════════════════════════════════════
  // Unified dispatcher
  // ═════════════════════════════════════════════════════════

  function formatEstimate(estimate, format, meta) {
    format = format || 'retail-quote';
    switch (format) {
      case 'insurance-scope':
      case 'insurance':
        return formatInsuranceScope(estimate, meta);
      case 'claim-version':
      case 'claim':
        return formatClaimVersion(estimate, meta);
      case 'retail-quote':
      case 'retail':
      case 'cash':
        return formatRetailQuote(estimate, meta);
      case 'internal-view':
      case 'internal':
        return formatInternalView(estimate, meta);
      case 'single-quote':
      case 'single':
        return formatSingleQuote(estimate, meta);
      default:
        return formatRetailQuote(estimate, meta);
    }
  }

  // Open a formatted estimate in a new window for print/PDF
  function openInNewWindow(formattedResult) {
    if (!formattedResult || !formattedResult.html) return null;
    const w = window.open('', '_blank');
    if (!w) return null;
    w.document.write(formattedResult.html);
    w.document.close();
    return w;
  }

  // ═════════════════════════════════════════════════════════
  // Public API
  // ═════════════════════════════════════════════════════════
  // One estimate, two documents (Dec 9, 2026): the Customer Total copy (scope,
  // total and packages, no minor line pricing) and the full itemized copy (every
  // line with its quantity, for the insurer and the file). Same estimate
  // and meta in, so the two can never disagree on the total.
  function formatEstimatePair(estimate, meta) {
    return {
      customerTotal: formatRetailQuote(estimate, meta),
      itemized: formatInsuranceScope(estimate, meta)
    };
  }

  // The monthly-payment line for one tier and the one-time disclaimer, for the server PDF payload
  // (estimate-v2-ui.js _buildEstimatePayload). Same helpers the on-screen tier cards use; '' when
  // the tenant has no real APR set (the line is off by default).
  // Off by default (Joe, 2026-12-17): '' unless the company ticked "Show an as-low-as monthly payment",
  // names its finance partner and has a real APR and term (estimate-scope-standard.js monthlyLine).
  // Cash quotes only (Joe, 2026-12-29): an insurance job, or a Kentucky claim priced in Cash, never prints it.
  function financeFor(totalDollars, estimate, meta) {
    const S = window.NBDEstimateScope;
    if (estimate && _isInsuranceJob(estimate, meta)) return '';
    if (!S || typeof S.monthlyLine !== 'function') return '';
    return S.monthlyLine(_scopeProfile(), totalDollars) || '';
  }
  function financeNote() {
    const S = window.NBDEstimateScope;
    return (S && typeof S.monthlyNote === 'function') ? (S.monthlyNote(_scopeProfile()) || '') : '';
  }
  // A quote with no package cards (a single price): the line and its note under PROJECT TOTAL. '' prints nothing,
  // so a quote with the switch off is byte-identical. Classes, not style attributes (the inline-style ratchet).
  function _totalPayHtml(line) {
    if (!line) return '';
    return '<style>.total-pay{font-size:12px;color:#444;margin-top:8px;}.total-pay-note{font-size:10px;color:#666;margin-top:4px;}</style>' +
      '<p class="total-pay">' + escapeHtml(line) + '</p><p class="total-pay-note">' + escapeHtml(financeNote()) + '</p>';
  }

  window.EstimateFinalization = {
    formatEstimate,
    financeFor,
    financeNote,
    formatEstimatePair,
    scopeData,
    roofDetailsApply,
    isZeroLine,
    formatInsuranceScope,
    formatClaimVersion,
    formatRetailQuote,
    formatSingleQuote,
    formatInternalView,
    optionRows, optionLabel, scopeLineName, signerLine,
    packagePriceRows,
    PACKAGE_PRICE_NOTE,
    openInNewWindow,

    // Helpers (exposed for reuse)
    escapeHtml,
    fmtMoney,
    fmtMoneyBig,
    fmtQty,
    fmtDate,
    fmtCodeRefs,
    groupByCategory,
    // The parts plain-scope.js and build-scope.js build their pages from (2026-12-28).
    docParts: { quoteLead: _quoteLead, resolveBrand, brandHeaderHtml, buildBaseCss, categorySections, photoBlock, validityText, isInsuranceJob: _isInsuranceJob },
    BASE_CSS
  };

  console.log('[EstimateFinalization] 4 output formatters ready: insurance-scope, retail-quote, single-quote, internal-view');
})();
