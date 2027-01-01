/**
 * gutter-sub-plus-settings.js — Company prices → Full gutter jobs (J-133,
 * 2026-12-30): what the company charges for a full gutter job and what its
 * hired gutter crew charges it, one box each. Private to the company
 * (catalogCosts/{companyId}.gutterSubPlus): its members can read it, only its
 * owner or an admin can change it, and no figure ships in this file.
 *
 * Kept apart from the repair prices on purpose. Saving here writes only the
 * boxes that changed here, and the repair editor (company-prices.js) never
 * writes these. Loaded on the first tap by company-prices.js, whose styles
 * (company-prices.css) it uses.
 */
(function () {
  'use strict';
  if (window.NBDGutterSubPlusSettings) return;

  var GROUPS = [
    ['Priced sizes', ['gutter5Lf', 'downspout23Lf', 'elbow23Each', 'gutter6Lf', 'downspout34Lf', 'elbow34Each', 'trexLf', 'doubleProLf']],
    ['Small jobs', ['jobMin']],
    ['No price = the estimate stops and asks', ['drainAdapterEach']],
    ['Kept for reference, on no template yet', ['gutter7Lf', 'downspout45Lf', 'elbow45Each', 'fasciaUnprimedLf', 'fasciaPrimedLf', 'metalWrapLaborLf', 'soffitLaborLf']]
  ];
  var RULES = [['lfPerDrop1', 'Feet of downspout on a one-story house'], ['lfPerDrop2', 'Feet of downspout on a two-story house'], ['elbowsPerDrop', 'Elbows on each downspout'], ['ownRunLf', 'Longest partial run your own crew is priced for, in feet']];
  var TARGETS = [['netPct', 'Profit you want to keep, %'], ['leadPct', 'Lead cost, %'], ['overheadPct', 'Office and overhead, %']];
  var NOTES = [['source', 'Where the crew\'s rates come from'], ['asOf', 'Date of those rates'], ['review', 'Check them again by']];
  var busy = false, msg = '', kind = '';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return '$' + (Math.round(n) === n ? n : n.toFixed(2)); }
  function overlay() { return document.getElementById('gspOverlay'); }
  function saved() { var c = window.NBDCatalogCosts; return c && c.gutterSubPlus ? c.gutterSubPlus() : { sell: {}, cost: {}, rules: {}, targets: {}, notes: {} }; }
  function canEdit() { var P = window.NBDCompanyPrices; return !!(P && P.canEdit()); }

  /** The lowest whole-dollar price that keeps the profit asked for, or null until every % is in. */
  function floorFor(pays, t) {
    var keep = t.netPct > 0 && t.leadPct > 0 && t.overheadPct > 0 ? 1 - (t.netPct + t.leadPct + t.overheadPct) / 100 : 0;
    return pays > 0 && keep > 0 ? Math.ceil(Math.round(pays / keep * 1e4) / 1e4) : null;
  }
  function box(part, id, label, value, wide) {
    var bid = 'gsp-' + part + '-' + id;
    return '<label class="cp-sr" for="' + bid + '">' + esc(label) + '</label><input class="cp-input" id="' + bid + '" type="text"' + (wide ? '' : ' inputmode="decimal"') +
      ' autocomplete="off" data-gsp="' + part + '|' + id + '" data-was="' + esc(value == null ? '' : value) + '" value="' + esc(value == null ? '' : value) + '">';
  }
  function bodyHtml() {
    var v = saved(), edit = canEdit(), lines = {}, h = '';
    if (!edit) return '<p class="cp-intro">Only your company owner or an admin can see and change these.</p><div class="cp-actions"><button type="button" class="cp-btn" data-gsp-do="close">Close</button></div>';
    ((window.NBDCatalogCosts || {}).GUTTER_LINES || []).forEach(function (l) { lines[l[0]] = l; });
    h += '<p class="cp-intro">For full gutter jobs hung by your gutter crew. First box: what you charge, with everything in it. Second box: what the crew charges you. Jobs your own crew hangs, repairs, downspout-only jobs and the screens you hang yourself keep their own prices. Estimates you already saved keep theirs.</p><div class="cp-list" id="gspList">';
    GROUPS.forEach(function (g) {
      h += '<div class="cp-group"><div class="cp-group-name">' + esc(g[0]) + '</div>';
      g[1].forEach(function (id) {
        var l = lines[id];
        if (!l) return;
        var per = l[2] === 'LF' ? 'per foot' : l[2] === 'JOB' ? 'per job' : 'each', low = l[3] ? null : floorFor(v.cost[id], v.targets), sells = v.sell[id];
        h += '<div class="cp-row"><div class="cp-name">' + esc(l[1]) + '<div class="cp-hint">' + esc(per) + (l[3] ? ', plus your own material' : '') +
          (low ? '. Lowest price for your profit: ' + money(low) + (sells > 0 && sells < low ? ' (yours is under it)' : '') : '') + '</div></div>' +
          '<div class="cp-field"><span class="cp-dollar" aria-hidden="true">$</span>' + box('sell', id, l[1] + ', what you charge ' + per, v.sell[id]) +
          '<span class="cp-dollar" aria-hidden="true">$</span>' + box('cost', id, l[1] + ', what the crew charges you ' + per, v.cost[id]) + '</div></div>';
      });
      h += '</div>';
    });
    [['Quantities', 'rules', RULES], ['Lowest price check (all three, or none)', 'targets', TARGETS], ['About the crew\'s rates', 'notes', NOTES]].forEach(function (g) {
      h += '<div class="cp-group"><div class="cp-group-name">' + esc(g[0]) + '</div>';
      g[2].forEach(function (r) {
        var now = v[g[1]][r[0]], start = g[1] === 'rules' && window.NBDGutterSubPlus ? window.NBDGutterSubPlus.RULES[r[0]] : null;
        h += '<div class="cp-row"><div class="cp-name">' + esc(r[1]) + (start ? '<div class="cp-hint">' + start + ' if you leave it blank</div>' : '') + '</div><div class="cp-field">' + box(g[1], r[0], r[1], now, g[1] === 'notes') + '</div></div>';
      });
      h += '</div>';
    });
    return h + '</div><div class="cp-msg' + (kind ? ' cp-msg-' + kind : '') + '" role="status">' + esc(msg) + '</div><div class="cp-actions"><button type="button" class="cp-btn" data-gsp-do="close">Close</button>' +
      '<button type="button" class="cp-btn cp-btn-primary" data-gsp-do="save"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Saving…' : 'Save') + '</button></div>';
  }
  function paint() { var o = overlay(); if (o) o.querySelector('.cp-body').innerHTML = bodyHtml(); }

  /** Only the boxes that changed: { ok, patch, bad }. */
  function read(rootEl) {
    var patch = {}, bad = 0, n = 0, P = window.NBDCompanyPrices;
    Array.prototype.forEach.call(rootEl.querySelectorAll('input[data-gsp]'), function (i) {
      var at = i.getAttribute('data-gsp').split('|'), now = String(i.value).trim();
      if (now === i.getAttribute('data-was')) return;
      var p = at[0] === 'notes' ? { ok: true, value: now } : P.parsePrice(now);
      if (!p.ok || (at[0] === 'targets' && p.value > 90)) { bad++; i.setAttribute('aria-invalid', 'true'); return; }
      i.removeAttribute('aria-invalid');
      (patch[at[0]] = patch[at[0]] || {})[at[1]] = p.value; n++;
    });
    return { ok: !bad, count: n, patch: patch };
  }
  async function save() {
    if (busy) return;
    var r = read(overlay()), c = window.NBDCatalogCosts, m = overlay().querySelector('.cp-msg');
    if (!r.ok) { m.textContent = 'Fix the highlighted boxes. Use a number like 12 or 12.50.'; m.className = 'cp-msg cp-msg-err'; return; }
    if (!r.count) { m.textContent = 'Nothing changed.'; return; }
    busy = true;
    var done = false;
    try { done = !!c && await c.recordGutterSubPlus(r.patch); } catch (e) { done = false; }
    busy = false;
    if (!done) { m.textContent = 'Could not save. Only your company owner or an admin can change these, and you need to be online.'; m.className = 'cp-msg cp-msg-err'; return; }
    msg = 'Saved.'; kind = 'ok'; paint();
    try { window.JobTemplatesUI.reRender({ background: true }); } catch (e) { /* the library repaints on its next open */ }
  }
  function close() { var o = overlay(); if (o) o.classList.remove('open'); msg = ''; kind = ''; }
  function open() {
    var o = overlay();
    if (!o) {
      o = document.createElement('div');
      o.id = 'gspOverlay'; o.className = 'cp-overlay';
      o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'gspTitle');
      o.innerHTML = '<div class="cp-card"><h2 class="cp-title" id="gspTitle" tabindex="-1">Full gutter jobs</h2><div class="cp-body"></div></div>';
      o.addEventListener('click', function (e) {
        var t = e.target.closest && e.target.closest('[data-gsp-do]'), a = t && t.getAttribute('data-gsp-do');
        if (a === 'save') save(); else if (a === 'close') close();
      });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && overlay().classList.contains('open')) close(); });
      document.body.appendChild(o);
    }
    msg = ''; kind = ''; paint();
    o.classList.add('open');
    try { document.getElementById('gspTitle').focus({ preventScroll: true }); } catch (e) { /* focus is best-effort */ }
  }

  window.NBDGutterSubPlusSettings = { open: open, close: close, floorFor: floorFor, bodyHtml: bodyHtml, read: read };
})();
