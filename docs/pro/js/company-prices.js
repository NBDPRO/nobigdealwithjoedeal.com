/**
 * NBD Pro — company prices for job-template lines (2026-12-14).
 *
 * Jo: "company / tenant specific with a preset default or set your own
 * defaults, on set up". A job-template line can ship with a PRESET customer
 * price (custom.fixedRetail in job-templates-data.js, e.g. the gutter reseal
 * spot). Each company can keep the preset or set its own price per line.
 *
 * Where the company's prices live, and why there:
 *   catalogCosts/{companyId}.jtRetail — { 'jt-<slug>-<index>': dollars }.
 *   The same tenant-scoped document as the company's cost book, so the same
 *   firestore.rules already guard it: only that company's members can read
 *   it, and only its owner / company admins can change it. One read, already
 *   made and cached per tenant by catalog-costs.js on every estimate page, so
 *   pricing a line never costs a read of its own.
 *   A template marked ownMin also keeps its smallest total there, as line MIN_SLOT.
 *   catalogCosts/{companyId}.priceSetup — { mode: 'preset' | 'own', at }.
 *
 * How a line is priced (job-templates.js customLineItem):
 *   the company's price, else the preset, else cost-plus (or "set a price").
 *   A price typed on one estimate still wins over both.
 *
 * This file holds the pieces both screens share: the onboarding wizard's
 * "Your prices" choice (docs/pro/js/pages/onboarding.js) and the Job
 * Templates "Company prices" editor (openEditor below, loaded on first tap
 * by job-templates-ui.js). No inline handlers, no inline styles: the look is
 * docs/pro/css/company-prices.css.
 */
(function () {
  'use strict';
  if (window.NBDCompanyPrices && window.NBDCompanyPrices.__v === 1) return;

  const MAX_PRICE = 100000; // matches catalog-costs.js MAX_RETAIL
  const MIN_SLOT = 9000;    // MUST equal job-templates.js

  // MUST equal job-templates.js jtCostKey and functions/job-template-cost-logic.js
  // jtKey (tests/company-prices-2026-12-14.test.js checks every default line).
  function slugify(name) {
    return String(name || '').toLowerCase().trim()
      .replace(/\s+/g, '-').replace(/[^a-z0-9\-]/g, '').replace(/\-+/g, '-');
  }
  function jtKey(templateId, index) { return 'jt-' + slugify(templateId) + '-' + index; }
  // MUST equal job-templates.js itemSlot: the item's own number once the editor
  // stamped one, else its position.
  function itemSlot(item, index) {
    const s = item && item.slot;
    return (typeof s === 'number' && s >= 0 && s % 1 === 0) ? s : index;
  }

  function presetOf(custom) {
    const v = custom && custom.fixedRetail;
    if (v == null || v === '') return null;
    const n = Number(v);
    return (isFinite(n) && n >= 0) ? n : null;
  }

  /**
   * Every job-template line a company can price: the `custom` items of the
   * given templates. opts.presetOnly keeps just the lines that ship with a
   * preset price (the short list setup asks about).
   */
  function linesFrom(templates, opts) {
    const presetOnly = !!(opts && opts.presetOnly);
    const out = [];
    (Array.isArray(templates) ? templates : []).forEach(function (t) {
      if (!t || !t.id || !Array.isArray(t.items)) return;
      t.items.forEach(function (it, i) {
        const c = it && it.custom;
        if (!c || !c.name || it.gsp) return;   // a full gutter job's own line has its own private price (gutter-sub-plus.js)
        const preset = presetOf(c);
        if (presetOnly && preset == null) return;
        out.push({
          key: jtKey(t.id, itemSlot(it, i)),
          templateId: t.id,
          templateName: t.name || t.id,
          name: c.name,
          unit: c.unit || 'EA',
          preset: preset,
          ownPrice: c.ownPrice === true,
          adder: !!it.adder
        });
      });
      // The smallest total for the whole job, where the template lets the company set it.
      if (t.ownMin && !presetOnly) {
        out.push({ key: jtKey(t.id, MIN_SLOT), templateId: t.id, templateName: t.name || t.id,
          name: 'Smallest total for this job', unit: 'JOB', preset: null, floor: Number(t.minJobCharge) || 0, ownPrice: true, adder: false });
      }
      // A repair that can be sold at one price for the whole job (repair-prices.js), while its switch is on.
      const R = window.NBDRepairPrices;
      if (R && !presetOnly && R.on() && R.JOBS[t.id]) {
        out.push({ key: jtKey(t.id, R.SLOT), templateId: t.id, templateName: t.name || t.id,
          name: R.JOBS[t.id].free ? 'Price when a third party pays, such as an investor (free for everyone else)' : 'Price for the whole job', unit: 'JOB', preset: null, ownPrice: true, adder: false });
        if (R.JOBS[t.id].unit != null) out.push({ key: jtKey(t.id, R.RATE), templateId: t.id, templateName: t.name || t.id,
          name: 'Added for each $1 the ' + R.JOBS[t.id].one + ' costs you', unit: 'EA', preset: null, ownPrice: true, adder: false });
        if (!R.JOBS[t.id].once) out.push({ key: jtKey(t.id, R.MORE), templateId: t.id, templateName: t.name || t.id,
          name: 'Each extra ' + R.JOBS[t.id].one + ' on a bigger job', unit: 'EA', preset: null, ownPrice: true, adder: false });
      }
    });
    return out;
  }

  /** { key: preset } for every line with a preset: what "use the presets" saves. */
  function presetSnapshot(templates) {
    const out = {};
    linesFrom(templates, { presetOnly: true }).forEach(function (l) { out[l.key] = l.preset; });
    return out;
  }

  /** Preset lines the company has not priced yet: what "Copy preset prices" fills. */
  function unsetPresets(templates, values) {
    const snap = presetSnapshot(templates);
    const vals = values || {};
    const out = {};
    Object.keys(snap).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(vals, k)) out[k] = snap[k]; });
    return out;
  }

  /**
   * Copy today's preset prices into the company's own prices (2026-12-14,
   * Joe: "Copy after merge"), so a later change to the shared presets does not
   * move what the company charges. It reads the company's prices fresh from the
   * server first, fills ONLY the preset lines with no company price, keeps
   * every price the company set, records priceSetup 'preset' when setup never
   * asked, then reads them back from the server and checks each value landed.
   * Touches no cost. Resolves { ok, filled, kept, reason }; never throws.
   */
  async function copyPresets(cc, templates) {
    if (!cc || typeof cc.hydrate !== 'function' || typeof cc.recordJobRetails !== 'function' ||
        typeof cc.jobRetails !== 'function' || typeof cc.readCount !== 'function') return { ok: false, reason: 'loading' };
    const freshRead = async function () {
      const n0 = cc.readCount();
      try { await cc.hydrate({ force: true }); } catch (e) { return false; }
      return cc.readCount() > n0;
    };
    if (!(await freshRead())) return { ok: false, reason: 'read' };
    const fill = unsetPresets(templates, cc.jobRetails());
    const keys = Object.keys(fill);
    const kept = Object.keys(presetSnapshot(templates)).length - keys.length;
    if (!keys.length) return { ok: true, filled: 0, kept: kept };
    const setup = typeof cc.priceSetup === 'function' ? cc.priceSetup() : null;
    let saved = false;
    try { saved = await cc.recordJobRetails(fill, setup ? null : { setupMode: 'preset' }); } catch (e) { saved = false; }
    if (!saved) return { ok: false, reason: 'write' };
    if (!(await freshRead())) return { ok: false, reason: 'verify' };
    const now = cc.jobRetails();
    const missed = keys.filter(function (k) { return now[k] !== fill[k]; });
    if (missed.length) return { ok: false, reason: 'verify', filled: keys.length - missed.length };
    return { ok: true, filled: keys.length, kept: kept };
  }

  /**
   * Read one typed price. Returns { ok: true, value: dollars | null } (null =
   * blank, no company price) or { ok: false } for anything that is not a
   * price from $0 to $100,000. "$1,250.50" reads as 1250.5.
   */
  function parsePrice(raw) {
    const s = String(raw == null ? '' : raw).trim().replace(/[$,\s]/g, '');
    if (s === '') return { ok: true, value: null };
    if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return { ok: false };
    const n = Number(s);
    if (!isFinite(n) || n < 0 || n > MAX_PRICE) return { ok: false };
    return { ok: true, value: Math.round(n * 100) / 100 };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    const v = Number(n);
    return '$' + (Math.round(v) === v ? String(v) : v.toFixed(2));
  }
  function unitLabel(u) {
    const k = String(u || '').toUpperCase();
    return k === 'LF' ? 'per foot' : (k === 'EA' ? 'each' : 'per ' + k.toLowerCase());
  }

  /**
   * The price list as HTML, grouped by template. `values` maps key to the
   * price to show in the box (the company's price, or the preset at setup).
   * A read-only list (a rep) shows the price that applies, with no inputs.
   */
  function listHtml(lines, values, opts) {
    const editable = !(opts && opts.editable === false);
    const vals = values || {};
    let html = '';
    let lastTpl = null;
    lines.forEach(function (l) {
      if (l.templateId !== lastTpl) {
        if (lastTpl !== null) html += '</div>';
        html += '<div class="cp-group"><div class="cp-group-name">' + esc(l.templateName) + '</div>';
        lastTpl = l.templateId;
      }
      const has = Object.prototype.hasOwnProperty.call(vals, l.key) && vals[l.key] != null;
      const shown = has ? vals[l.key] : null;
      const hint = l.floor ? money(l.floor) + ' if you leave it blank' : l.preset != null ? 'Preset ' + money(l.preset) + ' ' + unitLabel(l.unit) : 'No preset price';
      html += '<div class="cp-row">' +
        '<div class="cp-name">' + esc(l.name) + (l.adder ? ' <span class="cp-tag">add-on</span>' : '') +
          '<div class="cp-hint">' + esc(hint) + '</div></div>';
      if (editable) {
        const id = 'cp-' + l.key;
        html += '<div class="cp-field"><label class="cp-sr" for="' + esc(id) + '">' + esc(l.name) + ' price ' + esc(unitLabel(l.unit)) + '</label>' +
          '<span class="cp-dollar" aria-hidden="true">$</span>' +
          '<input class="cp-input" id="' + esc(id) + '" type="text" inputmode="decimal" autocomplete="off"' +
          ' data-cp-key="' + esc(l.key) + '" data-cp-initial="' + esc(shown != null ? String(shown) : '') + '"' +
          ' placeholder="' + esc(l.floor ? String(l.floor) : l.preset != null ? String(l.preset) : 'Set a price') + '"' +
          ' value="' + esc(shown != null ? String(shown) : '') + '">' +
          '<span class="cp-unit">' + esc(unitLabel(l.unit)) + '</span></div>';
      } else {
        const applies = shown != null ? shown : (l.floor || l.preset);
        html += '<div class="cp-field cp-read">' + (applies != null ? esc(money(applies) + ' ' + unitLabel(l.unit)) : 'Not set') + '</div>';
      }
      html += '</div>';
    });
    if (lastTpl !== null) html += '</div>';
    return html;
  }

  /**
   * Read the boxes under `root`. Returns { ok, values, changed, bad }:
   *   values  — every box: key -> dollars | null (blank)
   *   changed — only the boxes whose value differs from what was shown
   *   bad     — the names of boxes that do not hold a price
   */
  function readList(root) {
    const values = {}, changed = {}, bad = [];
    const inputs = root && root.querySelectorAll ? root.querySelectorAll('input[data-cp-key]') : [];
    Array.prototype.forEach.call(inputs, function (inp) {
      const key = inp.getAttribute('data-cp-key');
      const p = parsePrice(inp.value);
      if (!p.ok) {
        bad.push(inp.id || key);
        if (inp.setAttribute) inp.setAttribute('aria-invalid', 'true');
        return;
      }
      if (inp.removeAttribute) inp.removeAttribute('aria-invalid');
      values[key] = p.value;
      const init = parsePrice(inp.getAttribute('data-cp-initial'));
      if (!init.ok || init.value !== p.value) changed[key] = p.value;
    });
    return { ok: bad.length === 0, values: values, changed: changed, bad: bad };
  }

  // ── Job Templates → Company prices (dashboard) ─────────────────────────

  // Mirrors firestore.rules catalogCosts write: platform admin, the owner, a
  // company admin, or a solo operator whose company key is their own uid. An
  // affordance only: the rule is the boundary, and a refused save says so.
  function canEdit() {
    try {
      const claims = window._userClaims;
      if (!claims) return false;
      if (claims.admin === true || claims.owner === true) return true;
      if (claims.role === 'company_admin') return true;
      if (claims.role === 'viewer') return false;
      const uid = (window.auth && window.auth.currentUser && window.auth.currentUser.uid) ||
                  (window._user && window._user.uid) || null;
      if (uid && claims.companyId && String(claims.companyId) === String(uid)) return true;
      if (uid && !claims.companyId) return true;
      return false;
    } catch (e) { return false; }
  }

  const ui = { showAll: false, busy: false, msg: '', msgKind: '' };

  function templates() {
    const JT = window.JobTemplates;
    try { return (JT && typeof JT.list === 'function') ? JT.list() : (window.NBD_JOB_TEMPLATES || []); }
    catch (e) { return window.NBD_JOB_TEMPLATES || []; }
  }

  function companyValues() {
    const cc = window.NBDCatalogCosts;
    return (cc && typeof cc.jobRetails === 'function') ? cc.jobRetails() : {};
  }

  function editorBodyHtml() {
    const editable = canEdit();
    const lines = linesFrom(templates(), { presetOnly: !ui.showAll });
    const vals = companyValues();
    // Lines the company already priced always show, even under "preset lines only".
    // So do the jobs sold at one all-in price (custom.ownPrice, 2026-12-26): no
    // preset ships with them, and a blank box is how the owner finds them.
    if (!ui.showAll) {
      const keys = {};
      lines.forEach(function (l) { keys[l.key] = 1; });
      linesFrom(templates()).forEach(function (l) {
        if (!keys[l.key] && (l.ownPrice || Object.prototype.hasOwnProperty.call(vals, l.key))) lines.push(l);
      });
      lines.sort(function (a, b) { return a.templateName < b.templateName ? -1 : (a.templateName > b.templateName ? 1 : 0); });
    }
    const toCopy = editable ? Object.keys(unsetPresets(window.NBD_JOB_TEMPLATES || [], vals)).length : 0;
    const intro = editable
      ? 'Your price per unit for each line, with overhead and profit included. Leave a box blank to use the preset. Saved prices are used on new estimates; estimates you already saved keep their prices.'
      : 'The prices your company uses on new estimates. Your company owner or admin can change them.';
    return '<p class="cp-intro">' + esc(intro) + '</p>' +
      '<label class="cp-toggle"><input type="checkbox" data-cp-action="toggle-all"' + (ui.showAll ? ' checked' : '') + '> Show every line, not just the ones with a preset price</label>' +
      '<div class="cp-list" id="cpList">' + (lines.length ? listHtml(lines, vals, { editable: editable }) : '<div class="cp-empty">No lines to price yet.</div>') + '</div>' +
      '<div class="cp-msg' + (ui.msgKind ? ' cp-msg-' + ui.msgKind : '') + '" id="cpMsg" role="status">' + esc(ui.msg) + '</div>' +
      '<div class="cp-actions">' +
        '<button type="button" class="cp-btn" data-cp-action="close">Close</button>' +
        (editable && gutterJobs() ? '<button type="button" class="cp-btn" data-cp-action="gutter-jobs">Full gutter jobs</button>' : '') +
        (toCopy ? '<button type="button" class="cp-btn" data-cp-action="copy-presets"' + (ui.busy ? ' disabled' : '') + '>Copy preset prices (' + toCopy + ')</button>' : '') +
        (editable ? '<button type="button" class="cp-btn cp-btn-primary" data-cp-action="save"' + (ui.busy ? ' disabled' : '') + '>' + (ui.busy ? 'Saving…' : 'Save prices') + '</button>' : '') +
      '</div>';
  }

  // Full gutter jobs (J-133) have their own private list. Offered once their switch is on, and to
  // the company that runs the app before that, so its prices are in when the switch goes on.
  function gutterJobs() {
    const G = window.NBDGutterSubPlus, T = window.NBDTenantRules;
    return !!G && (G.on() || !!(T && typeof T.isPlatformTenant === 'function' && T.isPlatformTenant()));
  }
  function openGutterJobs() {
    const SL = window.ScriptLoader;
    if (window.NBDGutterSubPlusSettings) { closeEditor(); window.NBDGutterSubPlusSettings.open(); return; }
    if (!SL || typeof SL.load !== 'function') return;
    Promise.resolve(SL.load('/pro/js/gutter-sub-plus-settings.js?v=1'))
      .then(function () { closeEditor(); window.NBDGutterSubPlusSettings.open(); })
      .catch(function () { setMsg('That list did not load. Check your connection and tap again.', 'err'); });
  }

  function overlay() { return document.getElementById('cpOverlay'); }

  function paint() {
    const o = overlay();
    if (!o) return;
    const body = o.querySelector('.cp-body');
    if (body) body.innerHTML = editorBodyHtml();
  }

  function setMsg(text, kind) {
    ui.msg = text || '';
    ui.msgKind = kind || '';
    const m = document.getElementById('cpMsg');
    if (m) { m.textContent = ui.msg; m.className = 'cp-msg' + (ui.msgKind ? ' cp-msg-' + ui.msgKind : ''); }
  }

  function closeEditor() {
    const o = overlay();
    if (o) o.classList.remove('open');
    ui.msg = ''; ui.msgKind = ''; ui.busy = false;
  }

  async function save() {
    if (ui.busy) return;
    const list = document.getElementById('cpList');
    const r = readList(list);
    if (!r.ok) { setMsg('Fix the highlighted prices. Use a number from 0 to 100,000, like 75 or 12.50.', 'err'); return; }
    const keys = Object.keys(r.changed);
    if (!keys.length) { setMsg('Nothing changed.', ''); return; }
    const cc = window.NBDCatalogCosts;
    if (!cc || typeof cc.recordJobRetails !== 'function') { setMsg('Prices are still loading. Try again in a moment.', 'err'); return; }
    ui.busy = true; paint();
    let saved = false;
    try { saved = await cc.recordJobRetails(r.changed); } catch (e) { saved = false; }
    ui.busy = false;
    if (saved) {
      ui.msg = 'Saved ' + keys.length + (keys.length === 1 ? ' price.' : ' prices.'); ui.msgKind = 'ok';
      try { const U = window.JobTemplatesUI; if (U && typeof U.reRender === 'function') U.reRender({ background: true }); } catch (e) { /* the library repaints on its next open */ }
    } else {
      ui.msg = 'Could not save. Only your company owner or an admin can change prices, and you need to be online.'; ui.msgKind = 'err';
    }
    paint();
  }

  async function copyNow() {
    if (ui.busy) return;
    ui.busy = true; ui.msg = 'Copying…'; ui.msgKind = ''; paint();
    const r = await copyPresets(window.NBDCatalogCosts, window.NBD_JOB_TEMPLATES || []);
    ui.busy = false;
    if (r.ok && r.filled) {
      ui.msg = 'Copied ' + r.filled + (r.filled === 1 ? ' preset price' : ' preset prices') + ' into your company prices and checked them.' +
        (r.kept ? ' ' + r.kept + (r.kept === 1 ? ' price you set stayed as it was.' : ' prices you set stayed as they were.') : '');
      ui.msgKind = 'ok';
      try { const U = window.JobTemplatesUI; if (U && typeof U.reRender === 'function') U.reRender({ background: true }); } catch (e) { /* the library repaints on its next open */ }
    } else if (r.ok) {
      ui.msg = 'Every preset line already has a company price.'; ui.msgKind = 'ok';
    } else if (r.reason === 'write') {
      ui.msg = 'Could not copy. Only your company owner or an admin can change prices, and you need to be online.'; ui.msgKind = 'err';
    } else if (r.reason === 'verify') {
      ui.msg = 'The copy was sent, but I could not confirm every price. Check your connection and tap Copy again; it only fills prices that are still missing.'; ui.msgKind = 'err';
    } else {
      ui.msg = 'Could not read your current prices, so nothing was copied. Check your connection and try again.'; ui.msgKind = 'err';
    }
    paint();
  }

  function onClick(e) {
    const t = e.target && e.target.closest && e.target.closest('[data-cp-action]');
    if (!t) { if (e.target === overlay()) closeEditor(); return; }
    const a = t.getAttribute('data-cp-action');
    if (a === 'close') closeEditor();
    else if (a === 'save') save();
    else if (a === 'copy-presets') copyNow();
    else if (a === 'gutter-jobs') openGutterJobs();
  }
  function onChange(e) {
    const t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-cp-action') === 'toggle-all') {
      ui.showAll = !!t.checked; ui.msg = ''; ui.msgKind = ''; paint();
    }
  }
  function onKey(e) {
    if (e.key === 'Escape' && overlay() && overlay().classList.contains('open')) closeEditor();
  }

  function openEditor() {
    let o = overlay();
    if (!o) {
      o = document.createElement('div');
      o.id = 'cpOverlay';
      o.className = 'cp-overlay';
      o.setAttribute('role', 'dialog');
      o.setAttribute('aria-modal', 'true');
      o.setAttribute('aria-labelledby', 'cpTitle');
      o.innerHTML = '<div class="cp-card"><div class="cp-head"><h2 class="cp-title" id="cpTitle">Company prices</h2></div><div class="cp-body"></div></div>';
      o.addEventListener('click', onClick);
      o.addEventListener('change', onChange);
      document.addEventListener('keydown', onKey);
      document.body.appendChild(o);
    }
    ui.msg = ''; ui.msgKind = ''; ui.busy = false;
    paint();
    o.classList.add('open');
    try { const h = document.getElementById('cpTitle'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } } catch (e) { /* focus is best-effort */ }
    // A cold device may not have the company's prices yet: show them once they land.
    try {
      const cc = window.NBDCatalogCosts;
      if (cc && typeof cc.hydrate === 'function' && !(typeof cc.isLoaded === 'function' && cc.isLoaded())) {
        Promise.resolve(cc.hydrate()).then(function () { if (overlay() && overlay().classList.contains('open') && !ui.busy) paint(); });
      }
    } catch (e) { /* the list shows what this device has */ }
  }

  window.NBDCompanyPrices = {
    __v: 1,
    MAX_PRICE: MAX_PRICE,
    jtKey: jtKey,
    linesFrom: linesFrom,
    presetSnapshot: presetSnapshot,
    unsetPresets: unsetPresets,
    copyPresets: copyPresets,
    parsePrice: parsePrice,
    listHtml: listHtml,
    readList: readList,
    canEdit: canEdit,
    openEditor: openEditor,
    closeEditor: closeEditor
  };
})();
