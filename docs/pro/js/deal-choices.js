/**
 * deal-choices.js — "Add-ons & color" on a Close Board deal (2026-12-25).
 *
 * The rep picks which optional add-ons and which shingle colors the homeowner
 * may choose on the deal page. Saved on the deal (deal_rooms/{id}.choices); the
 * server cleans it, prices every combination and freezes it on the next accept
 * link (functions/deal-choices.js). Nothing here changes an estimate, and
 * nothing is ticked for the homeowner.
 *
 * Add-ons come from the company's own upgrade list with its saved prices
 * (NBDUpgrades, quantities from the estimate), or the rep types one with a price.
 *
 * Loaded by the closeboard bundle. Pure parts are exported for tests.
 */
(function (root) {
  'use strict';

  const TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
  const TIER_LABEL = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
  const MAX_ADD_ONS = 4;      // functions/deal-choices.js
  const MAX_CENTS = 5000000;  // functions/deal-choices.js
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /** Why the page can't show add-ons, in the rep's words (server reason keys). */
  const WHY = {
    insurance: 'Add-ons can’t go on an insurance job. Quote them on their own estimate.',
    per_sq: 'Add-ons need a line-by-line estimate. This one is priced per square.',
    no_estimate: 'Add-ons need a saved estimate behind the deal.',
    not_on_customer: 'Add-ons need the deal and its estimate on the same customer.',
    no_lines: 'This estimate has no saved lines, so add-ons can’t be added to it.',
    no_package: 'Add-ons need a package picked on the estimate.',
    no_tax_rate: 'This estimate has no tax rate saved. Open it in the builder, save it, then send the link again.',
    job_minimum: 'This job is at your minimum price, so add-ons can’t be priced online. Add them in the builder.',
    already_on_estimate: 'This estimate already has those add-ons.',
    error: 'The add-ons and colors could not be put on the link. Save them again, then make a new link.',
  };
  const why = (key) => (Object.prototype.hasOwnProperty.call(WHY, key) ? WHY[key] : '');

  /** '1,250.5' → 125050; null when it is not a price. */
  function centsOf(v) {
    const s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const c = Math.round(Number(s) * 100);
    return c > 0 && c <= MAX_CENTS ? c : null;
  }

  function pricedTiers(deal) { return TIERS.filter((t) => Number(deal && deal.tiers && deal.tiers[t] && deal.tiers[t].price) > 0); }

  /** What the client can already tell; the server decides (a reason key or null). */
  function blockedFor(deal, est) {
    if (!est) return 'no_estimate';
    if ((deal && deal.insuranceClaim === true) || est.mode === 'insurance' || est.jobMode === 'insurance') return 'insurance';
    if (est.priceMode === 'per-sq' || est.prices != null) return 'per_sq';
    return null;
  }

  function upgradeCtx(est, quantities) {
    return {
      templateIds: (est && est.sourceTemplates) || [], lines: (est && est.rows) || [], quantities: quantities || {},
      mode: (est && (est.mode || est.jobMode)) || 'cash', priceMode: (est && est.priceMode) || 'line-item',
      taxRate: est && est.taxRate != null ? Number(est.taxRate) : 0,
    };
  }
  /** The company's own upgrades this estimate can take, with a price saved. */
  function libraryOffers(est, U) {
    if (!est || !U || typeof U.offeredFor !== 'function') return [];
    try { return U.offeredFor((est.sourceTemplates || []), upgradeCtx(est)).filter((o) => o.state === 'available' && o.unitCents > 0); }
    catch (_) { return []; }
  }
  /** One library upgrade at a quantity → an add-on, or null when it can't be priced. */
  function libraryAddOn(est, offer, qty, U) {
    try {
      const q = qty == null || qty === '' ? offer.qty : Number(qty);
      if (!(q > 0)) return null;
      const p = U.price([{ id: offer.id, qty: q }], upgradeCtx(est, { [offer.id]: q }));
      const r = p && !p.errors.length && p.rows[0];
      if (!r) return null;
      return {
        id: offer.id, code: r.code, name: offer.name, detail: offer.benefit || null, installer: offer.installerLine || null,
        notCovered: offer.notCovered || null, warranty: offer.warrantyLine || null, group: offer.group || null,
        qty: r.quantity, unit: r.unit, unitCents: Math.round(r.unitPrice * 100), cents: r.upgradeCents,
      };
    } catch (_) { return null; }
  }

  /** The shingle whose colors a package starts on: the estimate's own, else the roof lineup's. */
  function lineFor(tier, est, RS, SC) {
    if (tier === 'economy' || !SC) return '';   // Economy names no shingle line
    const rows = (est && est.rows) || [];
    const own = rows.map((r) => String((r && r.code) || '')).find((c) => SC.has(c)) || '';
    if (own && String((est.selectedTier || est.tier) || '').toLowerCase() === tier) return own;
    if (RS && typeof RS.codeFor === 'function') {
      const code = RS.codeFor('shingle', tier, (typeof RS.brandOf === 'function' && RS.brandOf(rows)) || 'gaf');
      if (code && SC.has(code)) return code;
    }
    return '';
  }

  /** Typed colors: 'Slate, Charcoal' → ['Slate','Charcoal'], no repeats. */
  function splitColors(v) {
    const out = [];
    String(v || '').split(/[,\n]/).forEach((s) => {
      const c = s.replace(/\s+/g, ' ').trim().slice(0, 60);
      if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
    });
    return out;
  }

  /** The form's answers → { choices, error }. Nothing picked → choices null. */
  function build(form) {
    const addOns = [];
    for (const a of form.addOns || []) {
      if (!a) return { choices: null, error: 'Type a quantity for each add-on you ticked.' };
      addOns.push(a);
    }
    for (const c of form.custom || []) {
      const name = String(c.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const typed = String(c.price == null ? '' : c.price).trim();
      if (!name && !typed) continue;
      const cents = centsOf(typed);
      if (!name || cents == null) return { choices: null, error: 'Each add-on you type needs a name and a price above $0.' };
      const detail = String(c.detail || '').replace(/\s+/g, ' ').trim().slice(0, 240);
      addOns.push({ id: c.id, name, detail: detail || null, qty: 1, unit: 'EA', unitCents: cents, cents });
    }
    if (addOns.length > MAX_ADD_ONS) return { choices: null, error: 'Offer up to ' + MAX_ADD_ONS + ' add-ons on one page.' };
    const colors = {};
    const colorLine = {};
    Object.keys(form.colors || {}).forEach((t) => {
      const list = splitColors((form.colors[t].names || []).join(',')).slice(0, 30);
      if (!list.length) return;
      colors[t] = list;
      if (form.colors[t].line) colorLine[t] = form.colors[t].line;
    });
    if (!addOns.length && !Object.keys(colors).length) return { choices: null, error: null };
    return { choices: { v: 1, addOns, colors, colorLine }, error: null };
  }

  /** What a signed deal's customer picked, one line ('' when nothing). */
  function pickedLine(deal) {
    const a = Array.isArray(deal && deal.acceptedAddOns) ? deal.acceptedAddOns : [];
    return [a.length ? 'Add-ons: ' + a.map((x) => x.name).join(', ') : '', deal && deal.acceptedColor ? 'Color: ' + deal.acceptedColor : ''].filter(Boolean).join(' · ');
  }

  // ═══ the sheet ═════════════════════════════════════════════════════════
  const S = { deal: null, est: null, offers: [], onSave: null };
  const newId = () => 'own_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function customRowHtml(a, i) {
    return '<fieldset class="dc-own" data-dc-own="' + esc((a && a.id) || newId()) + '"><legend>Your own add-on ' + (i + 1) + '</legend>' +
      '<label class="dc-lab">Name<input class="dc-in" data-f="name" maxlength="80" value="' + esc(a && a.name) + '"></label>' +
      '<label class="dc-lab">What it is (optional)<input class="dc-in" data-f="detail" maxlength="240" value="' + esc(a && a.detail) + '"></label>' +
      '<label class="dc-lab">Price before sales tax<input class="dc-in" data-f="price" inputmode="decimal" value="' + (a ? esc((a.cents / 100).toFixed(2)) : '') + '"></label></fieldset>';
  }
  function colorBoxHtml(t, code, picked) {
    const SC = root.NBDShingleColors;
    const list = SC ? SC.colors(code) : [];
    const known = list.map((c) => c.name.toLowerCase());
    const has = (n) => picked.some((p) => p.toLowerCase() === n.toLowerCase());
    return list.map((c) => '<label class="dc-chip"><input type="checkbox" data-dc-color="' + esc(c.name) + '"' + (has(c.name) ? ' checked' : '') + '><span>' +
        esc(c.name) + (c.regional ? ' <small>some regions</small>' : '') + '</span></label>').join('') +
      '<label class="dc-lab dc-wide">' + (list.length ? 'Other colors' : 'Colors') + ', separated by commas<input class="dc-in" data-dc-other value="' +
        esc(picked.filter((p) => known.indexOf(p.toLowerCase()) === -1).join(', ')) + '"></label>';
  }
  function tierHtml(t, saved) {
    const SC = root.NBDShingleColors;
    const picked = (saved.colors && saved.colors[t]) || [];
    const line = saved.colorLine && saved.colorLine[t];
    const code = (line && SC && SC.codes.find((c) => SC.label(c) === line)) || lineFor(t, S.est, root.NBDRoofSystems, SC);
    return '<fieldset class="dc-tier" data-dc-tier="' + t + '"><legend>' + esc(TIER_LABEL[t]) + '</legend>' +
      '<label class="dc-lab">Shingle<select class="dc-in" data-dc-line><option value="">' + (t === 'economy' ? 'Economy shingle, type the colors' : 'Another shingle, type the colors') + '</option>' +
        (SC && t !== 'economy' ? SC.codes.map((c) => '<option value="' + esc(c) + '"' + (c === code ? ' selected' : '') + '>' + esc(SC.label(c)) + '</option>').join('') : '') +
      '</select></label><div class="dc-colors">' + colorBoxHtml(t, code, picked) + '</div></fieldset>';
  }
  function html() {
    const saved = S.deal.choices || {};
    const savedAdd = Array.isArray(saved.addOns) ? saved.addOns : [];
    const block = blockedFor(S.deal, S.est);
    const own = savedAdd.filter((a) => /^own_/.test(a.id));
    const lib = S.offers.map((o) => {
      const on = savedAdd.find((a) => a.id === o.id);
      const q = on ? on.qty : (o.qty != null ? o.qty : '');
      return '<div class="dc-offer"><label class="dc-check"><input type="checkbox" data-dc-offer="' + esc(o.id) + '"' + (on ? ' checked' : '') + '><span>' + esc(o.name) +
        ' <small>' + esc(money(o.unitCents)) + ' per ' + esc(o.unit) + '</small></span></label>' +
        '<label class="dc-lab dc-qty">Quantity (' + esc(o.unit) + ')<input class="dc-in" data-dc-qty inputmode="decimal" value="' + esc(q) + '"' +
          (o.suggestedQty ? ' placeholder="about ' + esc(o.suggestedQty) + '"' : '') + '></label></div>';
    }).join('');
    return '<form class="dc-form" method="dialog">' +
      '<div class="dc-head"><h2 id="dcTitle">Add-ons & color</h2><button type="button" class="dc-x" data-dc="close" aria-label="Close">✕</button></div>' +
      '<p class="dc-note">' + esc(S.deal.customerName || 'The customer') + ' can pick from these on the deal page. Nothing is ticked for them.</p>' +
      '<h3>Add-ons</h3>' +
      (block ? '<p class="dc-note">' + esc(why(block)) + '</p>'
        : lib + '<div data-dc-owns>' + (own.length ? own : [null]).map(customRowHtml).join('') + '</div>' +
          '<button type="button" class="dc-btn" data-dc="more">+ Another add-on</button>') +
      '<h3>Colors</h3><p class="dc-note">Tick only the colors your supplier has here.</p>' +
      pricedTiers(S.deal).map((t) => tierHtml(t, saved)).join('') +
      '<p class="dc-err" role="alert" data-dc-err></p>' +
      '<div class="dc-actions"><button type="button" class="dc-btn" data-dc="close">Cancel</button>' +
      '<button type="button" class="dc-btn dc-save" data-dc="save">Save</button></div></form>';
  }
  function read(dlg) {
    const all = (sel, el) => Array.prototype.slice.call((el || dlg).querySelectorAll(sel));
    const colors = {};
    all('[data-dc-tier]').forEach((box) => {
      const code = box.querySelector('[data-dc-line]').value;
      colors[box.dataset.dcTier] = {
        line: root.NBDShingleColors ? root.NBDShingleColors.label(code) : '',
        names: all('[data-dc-color]:checked', box).map((i) => i.dataset.dcColor).concat(splitColors(box.querySelector('[data-dc-other]').value)),
      };
    });
    return {
      addOns: all('[data-dc-offer]:checked').map((i) => libraryAddOn(S.est, S.offers.find((o) => o.id === i.dataset.dcOffer), i.closest('.dc-offer').querySelector('[data-dc-qty]').value, root.NBDUpgrades)),
      custom: all('[data-dc-own]').map((f) => ({ id: f.dataset.dcOwn, name: f.querySelector('[data-f="name"]').value, detail: f.querySelector('[data-f="detail"]').value, price: f.querySelector('[data-f="price"]').value })),
      colors,
    };
  }
  function dialog() {
    let dlg = document.getElementById('dealChoicesDialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'dealChoicesDialog';
    dlg.className = 'dc-dialog';
    dlg.setAttribute('aria-labelledby', 'dcTitle');
    dlg.addEventListener('submit', (ev) => ev.preventDefault());   // Enter in a box never closes the sheet
    dlg.addEventListener('change', (ev) => {
      const sel = ev.target.closest('[data-dc-line]');
      if (!sel) return;
      const box = sel.closest('[data-dc-tier]');
      box.querySelector('.dc-colors').innerHTML = colorBoxHtml(box.dataset.dcTier, sel.value, []);
    });
    dlg.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-dc]');
      if (!b) return;
      if (b.dataset.dc === 'close') { dlg.close(); return; }
      if (b.dataset.dc === 'more') {
        const host = dlg.querySelector('[data-dc-owns]');
        if (host.children.length >= MAX_ADD_ONS) return;
        host.insertAdjacentHTML('beforeend', customRowHtml(null, host.children.length));
        host.lastElementChild.querySelector('input').focus();
        return;
      }
      const r = build(read(dlg));
      dlg.querySelector('[data-dc-err]').textContent = r.error || '';
      if (r.error) return;
      dlg.close();
      if (S.onSave) S.onSave(r.choices);
    });
    document.body.appendChild(dlg);
    return dlg;
  }
  /** Open the sheet for a deal. onSave gets the choices, or null when none. */
  function open(deal, onSave) {
    if (!deal || typeof document === 'undefined') return;
    S.deal = deal;
    S.onSave = onSave || null;
    S.est = (Array.isArray(root._estimates) ? root._estimates : []).find((e) => e && e.id === deal.estimateId) || null;
    S.offers = blockedFor(deal, S.est) ? [] : libraryOffers(S.est, root.NBDUpgrades);
    const dlg = dialog();
    dlg.innerHTML = html();
    dlg.showModal();
  }

  const API = { MAX_ADD_ONS, why, centsOf, pricedTiers, blockedFor, libraryOffers, libraryAddOn, lineFor, splitColors, build, pickedLine, open };
  if (root) root.NBDDealChoices = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
