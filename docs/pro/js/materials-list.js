/**
 * materials-list.js — the recommended materials list for a job (Jo,
 * 2026-10-02: "every single job … generates me a recommended materials list
 * with guessed or assumed pricing, material quantities, and where to buy
 * them"). Phase 3 of documentation/projects/STORE-PRICE-BOOK-PLAN-2026-10-02.md.
 *
 * Built from a SAVED estimate's rows (code, quantity, unit, materialTotal):
 *   - only material lines (materialTotal > 0) — labor, dumpsters, permits out;
 *   - the estimate quantity converted to what you BUY (bundles, rolls,
 *     10-ft pieces, sheets) by the catalog line's own `buy` (brand by brand,
 *     estimate-catalog-xactimate.js), always rounded UP — estimate quantities already
 *     carry waste, so none is added on top;
 *   - assumed cost = the estimate's own material cost for that line
 *     (a cost figure: internal only, never on a customer document);
 *   - where to buy = a suggested store per kind of material (roofing
 *     distributor for the roof system, Home Depot for metal and sundries).
 *
 * Pure core (buildList) is unit-tested; the modal is a thin shell.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  // No supplier by name (2026-12-25): each company buys roofing where it buys
  // it. Same label as price-materials.js, which puts the real supplier in.
  const DISTRIBUTOR = 'Your roofing distributor';
  const HOME_DEPOT = 'Home Depot';
  const SKIP_CODE = /^(LAB|DSP|PRM|EQP|INS|ADM|OH)\b|^JT HAUL$/;   // JT HAUL: job-templates.js lowSlopeAllIn

  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  function subOf(code) {
    const cat = window.NBD_XACT_CATALOG;
    return (cat && typeof cat.find === 'function' && cat.find(code)) || {};
  }

  /**
   * rows → { groups: [{ store, items:[{ name, code, estQty, estUnit, buyQty,
   * buyUnit, note, cost }], cost }], total, skipped }  (pure, given subOf)
   */
  function buildList(rows, lookup) {
    const find = lookup || subOf;
    const byStore = {};
    let total = 0, skipped = 0;
    (rows || []).forEach((r) => {
      if (!r) return;
      const code = String(r.code || '');
      const cost = num(r.materialTotal);
      const qty = num(r.quantity);
      if (!code || SKIP_CODE.test(code) || !(cost > 0) || !(qty > 0)) { if (code && cost > 0) skipped++; return; }
      const meta = find(code) || {};
      const unit = String(r.unit || '').toUpperCase();
      const buy = meta.buy || {};
      const store = meta.store || (buy.roofing ? DISTRIBUTOR : HOME_DEPOT);
      const pack = unit === meta.unit && buy.per;
      const buyQty = pack ? Math.ceil(qty / pack - 1e-9) : Math.ceil(qty * 100) / 100;
      const item = {
        // Economy names no line to the customer; the supplier needs the real one.
        name: meta.orderName || (!/^(Economy sh|Architectural shingles selected by the contractor;)/.test(r.desc) && r.desc) || meta.name || code, code,
        estQty: Math.round(qty * 100) / 100, estUnit: unit,
        buyQty, buyUnit: pack ? buy.unit : unit,
        note: (pack && buy.note) || '',
        cost: Math.round(cost * 100) / 100,
      };
      (byStore[store] = byStore[store] || []).push(item);
      total += item.cost;
    });
    const order = [DISTRIBUTOR, HOME_DEPOT];
    const groups = Object.keys(byStore).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((store) => ({
      store, items: byStore[store], cost: Math.round(byStore[store].reduce((s, i) => s + i.cost, 0) * 100) / 100,
    }));
    return { groups, total: Math.round(total * 100) / 100, skipped };
  }

  /** Plain text to paste into a text to the supplier (no prices). */
  function toText(list, title) {
    const lines = [title || 'Materials list'];
    list.groups.forEach((g) => {
      lines.push('', g.store + ':');
      g.items.forEach((i) => lines.push('- ' + i.buyQty + ' ' + i.buyUnit + ' — ' + i.name));
    });
    return lines.join('\n');
  }

  // ── modal ─────────────────────────────────────────────────────────────
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let _last = null;

  // The catalog loads with the estimate tools, on first use. Without it every
  // line would read "SQ, Home Depot", so the list waits for it.
  async function ready() {
    if (!window.NBD_XACT_CATALOG && window.ScriptLoader) await window.ScriptLoader.loadBundle('estimates');
    if (window.NBD_XACT_CATALOG) return true;
    if (window.showToast) window.showToast('The materials list could not load. Try again in a moment.', 'error');
    return false;
  }

  function open(est, lead) {
    if (!window.NBD_XACT_CATALOG) return ready().then((ok) => { if (ok) open(est, lead); });
    close();
    const rows = (est && Array.isArray(est.rows)) ? est.rows : [];
    const list = buildList(rows);
    const who = lead ? (((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || lead.address || '') : '';
    const title = 'Materials — ' + (who || 'job') + (lead && lead.address ? ' (' + lead.address + ')' : '');
    _last = { list, title };
    const body = list.groups.length ? list.groups.map((g) =>
      '<div class="ml-group"><div class="ml-store">' + esc(g.store) + '<span class="ml-store-cost">' + esc(money(g.cost)) + '</span></div>' +
      g.items.map((i) => '<div class="ml-row"><div class="ml-buy">' + esc(i.buyQty) + ' <span>' + esc(i.buyUnit) + '</span></div>' +
        '<div class="ml-name">' + esc(i.name) + '<div class="ml-meta">' + esc(i.estQty + ' ' + i.estUnit + ' on the estimate' + (i.note ? ' · ' + i.note : '')) + '</div></div>' +
        '<div class="ml-cost">' + esc(money(i.cost)) + '</div></div>').join('') + '</div>').join('')
      : '<div class="ml-empty">No material lines on this estimate. A per-square quote with no roof system loaded has none — open it in the builder and load the roof system (Shingle &amp; add-ons).</div>';
    const ov = document.createElement('div');
    ov.className = 'ml-overlay'; ov.id = 'mlOverlay';
    ov.innerHTML = '<div class="ml-modal" role="dialog" aria-modal="true" aria-labelledby="mlTitle">' +
      '<div class="ml-head"><h2 class="ml-title" id="mlTitle">🧾 ' + esc(title) + '</h2><button type="button" class="ml-close" data-ml-action="close" aria-label="Close">✕</button></div>' +
      '<p class="ml-sub">Recommended buy list from this estimate. Quantities are rounded up to what you buy; costs are the estimate’s assumed material costs — internal only. Stores are suggestions.</p>' +
      body +
      (list.groups.length ? '<div class="ml-total">Assumed materials total <strong>' + esc(money(list.total)) + '</strong></div>' +
        '<div class="ml-actions"><button type="button" class="ml-btn" data-ml-action="copy">Copy list (no prices)</button><button type="button" class="ml-btn" data-ml-action="print">Print</button></div>' : '') +
      '</div>';
    document.body.appendChild(ov);
  }
  function close() { const o = document.getElementById('mlOverlay'); if (o) o.remove(); }

  async function copy() {
    if (!_last) return;
    const text = toText(_last.list, _last.title);
    try { await navigator.clipboard.writeText(text); if (window.showToast) window.showToast('Materials list copied', 'success'); }
    catch (e) { if (window.showToast) window.showToast('Could not copy — select and copy by hand', 'error'); }
  }

  if (!window._NBD_ML_DELEGATE) {
    window._NBD_ML_DELEGATE = true;
    document.addEventListener('click', (ev) => {
      const t = ev.target.closest && ev.target.closest('[data-ml-action]');
      if (t) {
        const a = t.dataset.mlAction;
        if (a === 'close') close(); else if (a === 'copy') copy(); else if (a === 'print') window.print();
        return;
      }
      if (ev.target && ev.target.id === 'mlOverlay') close();
    });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.getElementById('mlOverlay')) close(); });
  }

  window.NBDMaterials = { open, close, ready, buildList, toText, DISTRIBUTOR, HOME_DEPOT };
})();
